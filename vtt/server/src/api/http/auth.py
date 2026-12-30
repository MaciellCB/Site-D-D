import asyncio
import json
import math
import os
import random
import re
import secrets
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

import aiohttp
import jwt
from aiohttp import web
from aiohttp_security import authorized_userid, forget, remember

from ... import stats
from ...api.common.character_images import (
    apply_active_image,
    broadcast_gallery,
    character_shapes,
    gallery_of,
    refresh_health_image,
    save_gallery,
)
from ...api.helpers import _send_game
from ...api.common.rooms.create import create_room
from ...api.models.character import CONDITION_IDS
from ...logs import logger
from ...auth import get_authorized_user
from ...config import cfg
from ...db.db import db
from ...db.models.layer import Layer
from ...db.models.circular_token import CircularToken
from ...db.models.location import Location
from ...db.models.location_user_option import LocationUserOption
from ...db.models.player_room import PlayerRoom
from ...db.models.room import Room
from ...db.models.shape import Shape
from ...db.models.shape_owner import ShapeOwner
from ...db.models.tracker import Tracker
from ...db.models.user import User
from ...mail import send_mail
from ...api.models.shape import ApiShapeWithLayer
from ...models.access import is_owner_or_dm
from ...models.role import Role
from ...state.auth import auth_state
from ...state.game import game_state
from ...transform.to_api.shape import transform_shape


def ensure_master_room_access(user: User, redirect_to: str) -> None:
    parsed_redirect = urlsplit(redirect_to)
    path_parts = [unquote(part) for part in parsed_redirect.path.strip("/").split("/") if part]
    if len(path_parts) != 3 or path_parts[0] != "game":
        return

    creator = User.by_name(path_parts[1])
    if creator is None:
        raise web.HTTPNotFound(text="Criador do mapa nao encontrado")

    room = Room.get_or_none(creator=creator, name=path_parts[2])
    if room is None:
        raise web.HTTPNotFound(text="Mapa nao encontrado")

    location_ids = parse_qs(parsed_redirect.query, keep_blank_values=True).get("locationId", [])
    if len(location_ids) > 1:
        raise web.HTTPBadRequest(text="Localizacao do mapa invalida")

    player_room = PlayerRoom.get_or_none(player=user, room=room)
    if location_ids:
        try:
            location_id = int(location_ids[0])
        except ValueError:
            raise web.HTTPBadRequest(text="Localizacao do mapa invalida")
        location = Location.get_or_none(id=location_id, room=room)
        if location is None:
            raise web.HTTPNotFound(text="Localizacao do mapa nao encontrada")
    elif player_room is not None:
        location = player_room.active_location
    else:
        location = Location.select().where(Location.room == room).order_by(Location.index).first()

    if location is None:
        raise web.HTTPNotFound(text="Mapa sem localizacao")

    try:
        floor = location.floors[0]
    except IndexError:
        raise web.HTTPNotFound(text="Mapa sem andar")
    try:
        default_layer = Layer.get_or_none(floor=floor, name="tokens") or floor.layers[0]
    except IndexError:
        raise web.HTTPNotFound(text="Andar sem camada")

    with db.atomic():
        if player_room is None:
            PlayerRoom.create(player=user, room=room, role=Role.DM, active_location=location)
        else:
            player_room.role = Role.DM
            player_room.active_location = location
            player_room.save()

        user_option, _ = LocationUserOption.get_or_create(
            user=user,
            location=location,
            defaults={"active_layer": default_layer},
        )
        if user_option.active_layer is None:
            user_option.active_layer = default_layer
            user_option.save()


async def is_authed(request):
    user = await get_authorized_user(request)

    if user is None:
        data = {"auth": False, "username": ""}
    else:
        data = {"auth": True, "username": user.name, "email": user.email}
        user.update_last_login()
    return web.json_response(data)


async def login(request):
    try:
        user = await get_authorized_user(request)
    except web.HTTPUnauthorized:
        pass
    else:
        return web.json_response({"email": user.email})

    data = await request.json()
    username = data["username"]
    password = data["password"]
    u = User.by_name(username)
    if u is None or not u.check_password(password):
        return web.HTTPUnauthorized(reason="Username and/or Password do not match")
    response = web.json_response({"email": u.email})
    u.update_last_login()
    await remember(request, response, username)
    return response


async def register(request):
    if not cfg().general.allow_signups:
        return web.HTTPForbidden()

    if await authorized_userid(request) is not None:
        return web.HTTPOk()

    data = await request.json()
    username = data["username"]
    password = data["password"]
    email = data.get("email", None)
    if User.by_name(username):
        return web.HTTPConflict(reason="Username already taken")
    elif not username:
        return web.HTTPBadRequest(reason="Please provide a username")
    elif not password:
        return web.HTTPBadRequest(reason="Please provide a password")
    else:
        try:
            with db.atomic():
                user = User.create_new(username, password, email)
                stats.events.user_created(user.id)
        except:
            return web.HTTPServerError(
                reason="An unexpected error occured on the server during account creation.  Operation reverted."
            )
        response = web.HTTPOk()
        user.update_last_login()
        await remember(request, response, username)
        return response


async def logout(request):
    response = web.HTTPOk()
    await forget(request, response)
    return response


async def forgot_password(request):
    data = await request.json()
    email = data["email"]
    user = User.by_email(email)

    # If the email is not found,
    # we just return a 200 to avoid leaking information
    if user is None:
        await asyncio.sleep(random.randint(1, 5))
        return web.HTTPOk()

    reset_token = auth_state.add_reset_token(user.id)

    reset_url = f"{cfg().general.client_url}/auth/login?resetToken={reset_token}"

    # Send the email
    if not send_mail(
        "Password reset request",
        f"A password reset for the PlanarAlly account associated with this email address was requested. Visit {reset_url} to reset your password. If you did not do this, please ignore this email.",
        f"A password reset for the PlanarAlly account associated with this email address was requested. Visit <a href='{reset_url}'>{reset_url}</a> to reset your password.<br><br>If you did not do this, please ignore this email.",
        [email],
    ):
        return web.HTTPInternalServerError(reason="Failed to send email - check with your administrator")

    return web.HTTPOk()


async def reset_password(request):
    data = await request.json()
    token = data["token"]
    password = data["password"]

    uid = auth_state.get_uid_from_token(token)
    if uid is None:
        return web.HTTPNotFound()

    user = User.get_by_id(uid)
    user.set_password(password)
    user.save()

    return web.HTTPOk()


SSO_SECRET = os.getenv("SSO_SECRET", "chave_secreta_dndchan_2026")
DNDCHAN_INTERNAL_URL = os.getenv("DNDCHAN_INTERNAL_URL", "").rstrip("/")


def normalize_character_notes(raw_topics: Any, legacy_notes: Any = "") -> list[dict[str, str]] | None:
    if raw_topics is None:
        raw_topics = []
    if not isinstance(raw_topics, list) or len(raw_topics) > 50:
        return None
    if not isinstance(legacy_notes, str) or len(legacy_notes) > 20000:
        return None

    topics: list[dict[str, str]] = []
    topic_ids: set[str] = set()
    for topic in raw_topics:
        if not isinstance(topic, dict):
            return None
        topic_id = topic.get("id")
        title = topic.get("title")
        text = topic.get("text")
        if (
            not isinstance(topic_id, str)
            or not topic_id
            or len(topic_id) > 64
            or not isinstance(title, str)
            or not title.strip()
            or len(title) > 80
            or not isinstance(text, str)
            or len(text) > 20000
            or topic_id in topic_ids
        ):
            return None
        topic_ids.add(topic_id)
        topics.append({
            "id": topic_id,
            "title": "Base" if topic_id == "base" else title.strip(),
            "text": text,
        })

    if "base" not in topic_ids:
        topics.insert(0, {"id": "base", "title": "Base", "text": legacy_notes})
    return topics


async def sync_condition_to_site(data: dict) -> bool:
    if not DNDCHAN_INTERNAL_URL:
        logger.warning("DNDCHAN_INTERNAL_URL nao configurada; condicao nao sincronizada com a ficha.")
        return False

    try:
        timeout = aiohttp.ClientTimeout(total=5)
        async with aiohttp.ClientSession(timeout=timeout) as client:
            async with client.post(
                f"{DNDCHAN_INTERNAL_URL}/api/sync-condition",
                json=data,
                headers={"Authorization": f"Bearer {SSO_SECRET}"},
            ) as response:
                if not response.ok:
                    logger.warning(
                        f"Site rejeitou a sincronizacao da condicao (HTTP {response.status}): "
                        f"{await response.text()}"
                    )
                    return False
        return True
    except (aiohttp.ClientError, asyncio.TimeoutError):
        logger.exception("Falha ao sincronizar condicao com o site.")
        return False


async def sync_notes_to_site(data: dict) -> bool:
    if not DNDCHAN_INTERNAL_URL:
        logger.warning("DNDCHAN_INTERNAL_URL nao configurada; anotacoes nao sincronizadas com a ficha.")
        return False

    try:
        timeout = aiohttp.ClientTimeout(total=5)
        async with aiohttp.ClientSession(timeout=timeout) as client:
            async with client.post(
                f"{DNDCHAN_INTERNAL_URL}/api/sync-notes",
                json=data,
                headers={"Authorization": f"Bearer {SSO_SECRET}"},
            ) as response:
                if not response.ok:
                    logger.warning(
                        f"Site rejeitou a sincronizacao das anotacoes (HTTP {response.status}): "
                        f"{await response.text()}"
                    )
                    return False
        return True
    except (aiohttp.ClientError, asyncio.TimeoutError):
        logger.exception("Falha ao sincronizar as anotacoes com o site.")
        return False


async def sync_hp_to_site(data: dict) -> bool:
    if not DNDCHAN_INTERNAL_URL:
        logger.warning("DNDCHAN_INTERNAL_URL nao configurada; HP nao sincronizado com a ficha.")
        return False

    try:
        timeout = aiohttp.ClientTimeout(total=5)
        async with aiohttp.ClientSession(timeout=timeout) as client:
            async with client.post(
                f"{DNDCHAN_INTERNAL_URL}/api/sync-hp",
                json=data,
                headers={"Authorization": f"Bearer {SSO_SECRET}"},
            ) as response:
                if not response.ok:
                    logger.warning(
                        f"Site rejeitou a sincronizacao do HP (HTTP {response.status}): "
                        f"{await response.text()}"
                    )
                    return False
        return True
    except (aiohttp.ClientError, asyncio.TimeoutError):
        logger.exception("Falha ao sincronizar o HP com o site.")
        return False


def owner_sids_for_shape(shape: Shape) -> list[str]:
    """Sids conectados do dono de verdade e do DM.

    Quem so pode editar pelo acesso padrao nao entra: ficha, anotacoes
    e tracker invisivel sao privados.
    """
    location = shape.layer.floor.location if shape.layer is not None else None
    sids = []
    for psid, pr in game_state.get_t():
        if location is not None and pr.active_location.id != location.id:
            continue
        if is_owner_or_dm(shape, pr):
            sids.append(psid)
    return sids


async def send_to_shape_owners(shape: Shape, event: str, data: Any) -> None:
    for psid in owner_sids_for_shape(shape):
        await _send_game(event, data, room=psid)


async def send_tracker_update(shape: Shape, tracker: Tracker, created: bool) -> None:
    # Tracker visivel vai para a localizacao; invisivel, so dono e DM.
    event = "Shape.Options.Tracker.Create" if created else "Shape.Options.Tracker.Update"
    if tracker.visible:
        if shape.layer is not None:
            await _send_game(event, tracker.as_pydantic(), room=shape.layer.floor.location.get_path())
    else:
        await send_to_shape_owners(shape, event, tracker.as_pydantic())


def hp_values_from_shape(shape: Shape) -> tuple[int, int, int] | None:
    """(vidaAtual, vidaMax, vidaTemp) dos trackers HP e HP Temp."""
    hp = Tracker.get_or_none(shape=shape, name="HP")
    if hp is None:
        return None
    temp = Tracker.get_or_none(shape=shape, name="HP Temp")
    return hp.value, hp.maxvalue, temp.value if temp is not None else 0


def apply_hp_adjust(
    vida_atual: int, vida_max: int, vida_temp: int, kind: str, amount: int
) -> tuple[int, int]:
    """Dano consome o temporario primeiro, cura respeita o teto e
    temporario novo fica com o maior valor. Retorna (vida, temp)."""
    amount = max(0, int(amount))
    vida = max(0, int(vida_atual))
    temp = max(0, int(vida_temp))
    if kind == "damage":
        absorbed = min(temp, amount)
        temp -= absorbed
        vida = max(0, vida - (amount - absorbed))
    elif kind == "heal":
        vida = vida + amount
        if vida_max and vida_max > 0:
            vida = min(vida, int(vida_max))
    elif kind == "temp":
        temp = max(temp, amount)
    return vida, temp


async def set_shape_hp(
    shape: Shape, vida_atual: int, vida_temp: int, *, sync_site: bool = True
) -> bool:
    """Grava HP e HP Temp nos trackers, avisa a sala e volta para a ficha.

    Retorna se a ficha do site confirmou a sincronizacao.
    """
    location_room = shape.layer.floor.location.get_path() if shape.layer is not None else None

    hp_tracker, hp_created = Tracker.get_or_create(
        shape=shape,
        name="HP",
        defaults={
            "uuid": secrets.token_hex(16),
            "visible": True,
            "value": vida_atual,
            "maxvalue": max(vida_atual, 1),
            "draw": True,
            "primary_color": "#e53935",
            "secondary_color": "#4a1515",
            "index": 0,
        },
    )
    if not hp_created and hp_tracker.value != vida_atual:
        hp_tracker.value = vida_atual
        hp_tracker.save()
    if location_room is not None:
        await send_tracker_update(shape, hp_tracker, hp_created)

    temp_tracker = Tracker.get_or_none(shape=shape, name="HP Temp")
    if temp_tracker is not None or vida_temp > 0:
        temp_created = False
        if temp_tracker is None:
            temp_created = True
            temp_tracker = Tracker.create(
                uuid=secrets.token_hex(16),
                shape=shape,
                visible=True,
                name="HP Temp",
                value=vida_temp,
                maxvalue=max(vida_temp, 1),
                draw=True,
                primary_color="#00acc1",
                secondary_color="#004d40",
                index=1,
            )
        else:
            temp_tracker.value = vida_temp
            if vida_temp > temp_tracker.maxvalue:
                temp_tracker.maxvalue = vida_temp
            temp_tracker.save()
        if location_room is not None:
            await send_tracker_update(shape, temp_tracker, temp_created)

    # A ficha resumida dentro do token acompanha, so para dono e DM.
    try:
        options = shape.get_options()
    except (TypeError, ValueError):
        options = {}
    character_id = options.get("dndchanCharacterId")
    ficha = options.get("dndchanFicha")
    if isinstance(ficha, dict):
        ficha["vidaAtual"] = vida_atual
        ficha["vidaTempAtual"] = vida_temp
        options["dndchanFicha"] = ficha
        shape.set_options(options)
        shape.save()
        if character_id:
            await send_to_shape_owners(
                shape,
                "Character.Ficha.Sync",
                {"shape": shape.uuid, "characterId": character_id, "ficha": ficha},
            )

    # Limiar de vida, imagem machucada ou grave e tombo do zero.
    await refresh_health_image(shape)

    if sync_site and isinstance(character_id, str) and character_id:
        return await sync_hp_to_site({
            "characterId": character_id,
            "vidaAtual": vida_atual,
            "vidaTempAtual": vida_temp,
        })
    return True


async def sso_login(request: web.Request) -> web.Response:
    token = request.query.get("token")
    redirect_to = request.query.get("redirect", "/")
    if not token:
        return web.HTTPBadRequest(text="Token SSO ausente")
    parsed_redirect = urlsplit(redirect_to)
    if (
        not redirect_to.startswith("/")
        or redirect_to.startswith("//")
        or parsed_redirect.scheme
        or parsed_redirect.netloc
        or "\\" in parsed_redirect.path
        or unquote(parsed_redirect.path).startswith("//")
    ):
        return web.HTTPBadRequest(text="Redirecionamento SSO invalido")

    try:
        payload = jwt.decode(token, SSO_SECRET, algorithms=["HS256"])
        username = payload.get("username")
    except jwt.InvalidTokenError:
        return web.HTTPUnauthorized(text="Token SSO invalido ou expirado")
    if not isinstance(username, str) or not username:
        return web.HTTPUnauthorized(text="Token SSO invalido")

    u = User.by_name(username)
    if u is None:
        with db.atomic():
            u = User.create_new(username, secrets.token_urlsafe(32), f"{username}@dndchan.local")
            stats.events.user_created(u.id)

    if payload.get("isMaster") is True:
        ensure_master_room_access(u, redirect_to)

    response = web.HTTPFound(redirect_to)
    u.update_last_login()
    await remember(request, response, username)
    return response


def safe_int(value: Any, default: int) -> int:
    """Inteiro da ficha sem quebrar com nulo, texto ou lixo."""
    if value is None or isinstance(value, bool):
        return default
    try:
        return int(float(value)) if isinstance(value, str) else int(value)
    except (TypeError, ValueError, OverflowError):
        return default


def shapes_stamped_with(character_id: str) -> list[Shape]:
    """Shapes carimbados com esta ficha, sem varrer o banco no Python.

    O carimbo mora no JSON de opcoes; a consulta filtra no banco pelo
    id entre aspas e a conferencia exata roda so nos candidatos.
    """
    import json as _json

    from peewee import fn

    needle = _json.dumps(character_id)
    candidates = Shape.select().where(fn.INSTR(Shape.options, needle) > 0)
    stamped = []
    for shape in candidates:
        try:
            options = shape.get_options()
        except (TypeError, ValueError):
            continue
        if options.get("dndchanCharacterId") == character_id:
            stamped.append(shape)
    return stamped



def normalize_deslocamento(raw: Any) -> str | None:
    """Deslocamento da ficha normalizado com unidade ("9m", "30ft").

    Numero puro e texto sem unidade contam em metros, que e a unidade
    do campo da ficha. Ausente ou ilegivel devolve None: quem chama
    distingue os dois pelo valor bruto, para ficha antiga sem o campo
    nao apagar o deslocamento ja sincronizado e valor quebrado nao
    entrar no token. A unidade vai junto porque o cliente converte
    para a unidade da cena; numero puro la contaria na cena e 9 viraria
    9 pes numa cena em pes.
    """
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        if not math.isfinite(raw) or raw < 0 or raw > 300:
            return None
        return f"{round(float(raw), 2):g}m"
    if not isinstance(raw, str) or len(raw) > 20:
        return None
    match = re.fullmatch(r"\s*(\d+(?:[.,]\d+)?)\s*(m|metros?|ft|pes|pés|feet|foot)?\s*", raw, re.IGNORECASE)
    if match is None:
        return None
    valor = float(match.group(1).replace(",", "."))
    unidade = (match.group(2) or "m").lower()
    if unidade.startswith("m"):
        if valor > 300:
            return None
        return f"{round(valor, 2):g}m"
    if valor > 1000:
        return None
    return f"{round(valor, 2):g}ft"


def parse_ficha_payload(data: Any) -> dict | None:
    """Retrato da ficha validado, ou None se o corpo nao serve.

    Imagem do token nao vem da ficha: quem escolhe e a galeria de
    imagens do personagem dentro do VTT. Foto, tamanho e visao no
    escuro no corpo sao ignorados, sem automatismo no token.
    """
    if not isinstance(data, dict):
        return None
    personagem = data.get("personagem") or data.get("nome")
    character_id = data.get("characterId") or data.get("character_id")
    conditions = data.get("conditions", [])
    notes = normalize_character_notes(data.get("anotacoesTopicos"), data.get("anotacoes", ""))
    armor_class = data.get("classeArmadura")
    quick_inventory = data.get("inventarioRapido", [])
    nivel_bruto = data.get("exhaustionLevel")
    deslocamento_bruto = data.get("deslocamento")
    deslocamento = normalize_deslocamento(deslocamento_bruto)
    if (
        not isinstance(personagem, str)
        or not personagem.strip()
        or (character_id is not None and (not isinstance(character_id, str) or not character_id.strip()))
        or not isinstance(conditions, list)
        or any(not isinstance(condition, str) or condition not in CONDITION_IDS for condition in conditions)
        or notes is None
        or (
            armor_class is not None
            and (
                isinstance(armor_class, bool)
                or not isinstance(armor_class, (int, float, str))
                or len(str(armor_class)) > 20
            )
        )
        or not isinstance(quick_inventory, list)
        or len(quick_inventory) > 30
        or any(not isinstance(item, str) or len(item) > 120 for item in quick_inventory)
        or (
            nivel_bruto is not None
            and (isinstance(nivel_bruto, bool) or not isinstance(nivel_bruto, (int, float)))
        )
        or (deslocamento_bruto is not None and deslocamento is None)
    ):
        return None

    conditions = list(dict.fromkeys(conditions))
    # Nivel e condicao andam juntos, igual ao backend da ficha: nivel
    # maior que zero liga a condicao, condicao sem nivel vale 1.
    nivel = max(0, min(6, int(nivel_bruto))) if nivel_bruto is not None else 0
    if nivel > 0 and "exhaustion" not in conditions:
        conditions.append("exhaustion")
    if nivel == 0 and "exhaustion" in conditions:
        nivel = 1

    return {
        "personagem": personagem.strip(),
        "character_id": character_id.strip() if isinstance(character_id, str) else None,
        "conditions": conditions,
        "exhaustion_level": nivel,
        "notes": notes,
        "armor_class": armor_class,
        "quick_inventory": quick_inventory,
        "vida_atual": safe_int(data.get("vidaAtual"), 0),
        "vida_max": safe_int(data.get("vidaTotalCalculada"), 10),
        "vida_temp": safe_int(data.get("vidaTempAtual"), 0),
        "deslocamento": deslocamento,
    }


async def apply_hp_trackers(shape: Shape, ficha: dict) -> None:
    hp_tracker, created = Tracker.get_or_create(
        shape=shape,
        name="HP",
        defaults={
            "uuid": secrets.token_hex(16),
            "visible": True,
            "value": ficha["vida_atual"],
            "maxvalue": ficha["vida_max"],
            "draw": True,
            "primary_color": "#e53935",
            "secondary_color": "#4a1515",
            "index": 0,
        },
    )
    if not created:
        hp_tracker.value = ficha["vida_atual"]
        hp_tracker.maxvalue = ficha["vida_max"]
        hp_tracker.save()
    await send_tracker_update(shape, hp_tracker, created)

    temp_tracker = Tracker.get_or_none(shape=shape, name="HP Temp")
    if temp_tracker or ficha["vida_temp"] > 0:
        temp_created = False
        if temp_tracker is None:
            temp_created = True
            temp_tracker = Tracker.create(
                uuid=secrets.token_hex(16),
                shape=shape,
                visible=True,
                name="HP Temp",
                value=ficha["vida_temp"],
                maxvalue=max(ficha["vida_temp"], 1),
                draw=True,
                primary_color="#00acc1",
                secondary_color="#004d40",
                index=1,
            )
        else:
            temp_tracker.value = ficha["vida_temp"]
            if ficha["vida_temp"] > temp_tracker.maxvalue:
                temp_tracker.maxvalue = ficha["vida_temp"]
            temp_tracker.save()
        await send_tracker_update(shape, temp_tracker, temp_created)

    # Vida vinda da ficha tambem cruza limiar e tomba no zero.
    await refresh_health_image(shape)


async def apply_ficha_to_shape(
    shape: Shape, ficha: dict, *, apply_hp: bool, created: bool = False
) -> None:
    """Aplica o retrato da ficha num token ja carimbado.

    So o que ja sincronizava: nome, vida, CA, condicoes, exaustao,
    deslocamento, inventario rapido e anotacoes. Imagem, tamanho e
    visao do token sao escolha de quem joga no VTT, nao da ficha.
    """
    character_id = ficha["character_id"]
    if shape.type_ == "circular_token":
        shape.type_ = "circulartoken"
        shape.save()
    location_room = shape.layer.floor.location.get_path() if shape.layer is not None else None
    try:
        options = shape.get_options()
    except (TypeError, ValueError):
        options = {}
    ficha_antiga = options.get("dndchanFicha") if isinstance(options.get("dndchanFicha"), dict) else {}

    if shape.name != ficha["personagem"]:
        shape.name = ficha["personagem"]
        shape.save()
        if location_room is not None:
            await _send_game(
                "Shape.Options.Name.Set",
                {"shape": shape.uuid, "value": ficha["personagem"]},
                room=location_room,
            )

    options["dndchanCharacterId"] = character_id
    options["dndchanConditions"] = ficha["conditions"]
    options["dndchanExhaustionLevel"] = ficha["exhaustion_level"]
    base_note = next((topic["text"] for topic in ficha["notes"] if topic["id"] == "base"), "")
    options["dndchanFicha"] = {
        "vidaAtual": ficha["vida_atual"],
        "vidaTotalCalculada": ficha["vida_max"],
        "vidaTempAtual": ficha["vida_temp"],
        "classeArmadura": ficha["armor_class"],
        "exhaustionLevel": ficha["exhaustion_level"],
        # Deslocamento com unidade, para o custo de movimento saber o
        # orcamento do turno. Ficha antiga sem o campo nao apaga o que
        # ja estava sincronizado.
        "deslocamento": (
            ficha["deslocamento"] if ficha["deslocamento"] is not None else ficha_antiga.get("deslocamento")
        ),
        "inventarioRapido": ficha["quick_inventory"],
        "anotacoes": base_note,
        "anotacoesTopicos": ficha["notes"],
    }
    if not apply_hp:
        # Vida do tracker manda no resumo quando o retrato nao
        # sobrescreve a vida, senao o painel mostra vida velha.
        valores_hp = hp_values_from_shape(shape)
        if valores_hp is not None:
            options["dndchanFicha"]["vidaAtual"] = valores_hp[0]
            options["dndchanFicha"]["vidaTotalCalculada"] = valores_hp[1]
            options["dndchanFicha"]["vidaTempAtual"] = valores_hp[2]
    shape.set_options(options)
    shape.save()

    if location_room is not None:
        await _send_game(
            "Character.Condition.Sync",
            {
                "shape": shape.uuid,
                "characterId": character_id,
                "conditions": ficha["conditions"],
                "exhaustionLevel": ficha["exhaustion_level"],
            },
            room=location_room,
        )
        # Ficha resumida e privada: so dono do token e DM.
        await send_to_shape_owners(
            shape,
            "Character.Ficha.Sync",
            {"shape": shape.uuid, "characterId": character_id, "ficha": options["dndchanFicha"]},
        )
    if apply_hp:
        await apply_hp_trackers(shape, ficha)

async def sync_ficha(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    ficha = parse_ficha_payload(await request.json())
    if ficha is None:
        return web.HTTPBadRequest(text="Dados da ficha invalidos")

    # So tokens ja carimbados com esta ficha. Sem carimbo, nao adivinha
    # por nome: o vinculo nasce no painel do mestre, que carimba o
    # token existente ou cria um novo.
    shapes = shapes_stamped_with(ficha["character_id"]) if ficha["character_id"] else []
    for shape in shapes:
        await apply_ficha_to_shape(shape, ficha, apply_hp=True)

    return web.json_response({"ok": True, "tokens_atualizados": len(shapes)})


async def sync_condition(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    if not isinstance(data, dict):
        return web.HTTPBadRequest(text="Dados de condicao invalidos")
    character_id = data.get("characterId")
    token_id = data.get("tokenId")
    condition = data.get("condition")
    active = data.get("active")
    nivel_bruto = data.get("exhaustionLevel")
    if (
        not isinstance(character_id, str)
        or not character_id.strip()
        or not isinstance(token_id, str)
        or not token_id.strip()
        or not isinstance(condition, str)
        or condition not in CONDITION_IDS
        or len(token_id) > 128
        or not isinstance(active, bool)
        or (nivel_bruto is not None and (isinstance(nivel_bruto, bool) or not isinstance(nivel_bruto, (int, float))))
    ):
        return web.HTTPBadRequest(text="Dados de condicao invalidos")

    shape = Shape.get_or_none(Shape.uuid == token_id)
    if shape is None:
        return web.HTTPNotFound(text="Token nao encontrado")

    shape_options = shape.get_options()
    if shape_options.get("dndchanCharacterId") != character_id:
        return web.HTTPForbidden(text="Token nao associado a esta ficha")

    conditions = shape_options.get("dndchanConditions", [])
    if not isinstance(conditions, list):
        conditions = []
    current_conditions = {
        condition_id for condition_id in conditions
        if isinstance(condition_id, str) and condition_id in CONDITION_IDS
    }
    if active:
        current_conditions.add(condition)
    else:
        current_conditions.discard(condition)
    updated_conditions = sorted(current_conditions)

    nivel_atual = shape_options.get("dndchanExhaustionLevel")
    nivel = nivel_atual if isinstance(nivel_atual, int) else (1 if "exhaustion" in updated_conditions else 0)
    if nivel_bruto is not None:
        nivel = max(0, min(6, int(nivel_bruto)))
    if condition == "exhaustion" and not active:
        nivel = 0
    elif "exhaustion" in updated_conditions and nivel == 0:
        nivel = 1
    elif "exhaustion" not in updated_conditions:
        nivel = 0

    shape_options["dndchanConditions"] = updated_conditions
    shape_options["dndchanExhaustionLevel"] = nivel
    ficha_resumo = shape_options.get("dndchanFicha")
    if isinstance(ficha_resumo, dict):
        ficha_resumo["exhaustionLevel"] = nivel
        shape_options["dndchanFicha"] = ficha_resumo
    shape.set_options(shape_options)
    shape.save()

    if shape.layer is not None:
        await _send_game(
            "Character.Condition.Toggle",
            {
                "shape": shape.uuid,
                "characterId": character_id,
                "condition": condition,
                "active": active,
                "exhaustionLevel": nivel,
            },
            room=shape.layer.floor.location.get_path(),
        )

    site_synced = await sync_condition_to_site({
        "characterId": character_id,
        "condition": condition,
        "active": active,
        "exhaustionLevel": nivel,
        "tokenId": token_id,
    })
    return web.json_response({"ok": True, "site_synced": site_synced})


async def list_mapas(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    resultado = []
    for room in Room.select():
        locations = []
        for loc in Location.select().where(Location.room == room):
            tokens = []
            for floor in loc.floors:
                for layer in floor.layers:
                    for shape in layer.shapes:
                        if shape.name:
                            tokens.append({"uuid": shape.uuid, "name": shape.name})
            locations.append({
                "id": loc.id,
                "name": loc.name,
                "tokens": tokens,
            })

        resultado.append({
            "room_id": room.id,
            "creator": room.creator.name,
            "room_name": room.name,
            "redirect_path": f"/game/{room.creator.name}/{room.name}",
            "locations": locations,
        })

    return web.json_response({"mapas": resultado})


async def create_mapa(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    room_name = data.get("room_name")
    creator_name = data.get("creator")
    if not isinstance(room_name, str) or not room_name.strip():
        return web.HTTPBadRequest(text="Nome do grid obrigatorio")
    if not isinstance(creator_name, str) or not creator_name.strip():
        return web.HTTPBadRequest(text="Criador do grid obrigatorio")

    creator = User.by_name(creator_name.strip())
    if creator is None:
        with db.atomic():
            creator = User.create_new(
                creator_name.strip(),
                secrets.token_urlsafe(32),
                f"{creator_name.strip()}@dndchan.local",
            )
            stats.events.user_created(creator.id)

    room = create_room(room_name.strip(), creator, -1)
    if room is None:
        return web.HTTPConflict(text="Ja existe um grid com esse nome")

    return web.json_response(
        {
            "ok": True,
            "mapa": {
                "room_id": room.id,
                "creator": creator.name,
                "room_name": room.name,
                "redirect_path": f"/game/{creator.name}/{room.name}",
                "locations": [],
            },
        }
    )


async def associar_personagem_mapa(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    username = data.get("username")
    personagem = data.get("personagem")
    creator = data.get("creator")
    room_name = data.get("room_name")
    location_id = data.get("location_id")
    create_token = data.get("create_token") is True
    character_id = data.get("character_id")
    # Token existente escolhido pelo mestre no painel, por uuid. E o
    # unico caminho para carimbar token que ainda nao tem carimbo:
    # escolha explicita do mestre (o backend do site confere isMaster
    # e esta rota exige o segredo), nunca casamento por nome.
    token_uuid = data.get("token_uuid") or data.get("tokenUuid")
    if token_uuid is not None and (not isinstance(token_uuid, str) or not token_uuid.strip() or len(token_uuid) > 128):
        return web.HTTPBadRequest(text="token_uuid invalido")
    if token_uuid is not None:
        token_uuid = token_uuid.strip()
        if not (isinstance(character_id, str) and character_id.strip()):
            return web.HTTPBadRequest(text="Vinculo de token escolhido exige character_id")
    if character_id is not None and not (isinstance(character_id, str) and character_id.strip()):
        return web.HTTPBadRequest(text="character_id invalido")
    if isinstance(character_id, str):
        character_id = character_id.strip()
    # Retrato da ficha para vida, CA e condicoes entrarem no vinculo.
    # So vale se for da
    # mesma ficha do vinculo: retrato de outra ficha nao carimba nada.
    ficha_snapshot = parse_ficha_payload(data.get("ficha")) if isinstance(data.get("ficha"), dict) else None
    if ficha_snapshot is not None and ficha_snapshot["character_id"] != character_id:
        ficha_snapshot = None

    if not username or not creator or not room_name:
        return web.HTTPBadRequest(text="username, creator e room_name sao obrigatorios")

    creator_user = User.by_name(creator)
    if not creator_user:
        return web.HTTPNotFound(text="Criador da sala nao encontrado")

    room = Room.get_or_none(creator=creator_user, name=room_name)
    if not room:
        return web.HTTPNotFound(text="Sala nao encontrada")

    player = User.by_name(username)
    if not player:
        with db.atomic():
            player = User.create_new(username, secrets.token_urlsafe(32), f"{username}@dndchan.local")
            stats.events.user_created(player.id)

    target_loc = Location.get_or_none(id=location_id, room=room) if location_id else Location.get_or_none(room=room)
    if not target_loc:
        return web.HTTPNotFound(text="Grid/Location nao encontrado")

    # Token escolhido: precisa existir, estar nesta localizacao, ser
    # token de verdade (camada tokens ou dm) e nao estar carimbado
    # para outra ficha. Carimbo de outra ficha nao se rouba em
    # silencio: revoga o vinculo dela primeiro, que limpa o carimbo
    # quando nao resta dono, e ai escolhe o token de novo.
    chosen_shape = None
    if token_uuid is not None:
        chosen_shape = Shape.get_or_none(Shape.uuid == token_uuid)
        if chosen_shape is None:
            return web.HTTPNotFound(text="Token escolhido nao encontrado")
        if (
            chosen_shape.layer is None
            or chosen_shape.layer.floor.location.id != target_loc.id
            or chosen_shape.layer.name not in ("tokens", "dm")
        ):
            return web.HTTPBadRequest(text="Token escolhido nao esta nesta localizacao")
        try:
            chosen_options = chosen_shape.get_options()
        except (TypeError, ValueError):
            chosen_options = {}
        stamped_for = chosen_options.get("dndchanCharacterId")
        if stamped_for and stamped_for != character_id:
            return web.HTTPConflict(
                text="Token escolhido ja esta vinculado a outra ficha. Revogue aquele vinculo antes."
            )

    from ...db.models.layer import Layer
    from ...db.models.location_user_option import LocationUserOption
    from ...db.models.user_options import UserOptions

    pr = PlayerRoom.get_or_none(player=player, room=room)
    if pr is None:
        u_opt = UserOptions.create()
        pr = PlayerRoom.create(player=player, room=room, role=0, active_location=target_loc, user_options=u_opt)
    elif pr.active_location != target_loc:
        pr.active_location = target_loc
        pr.save()

    default_layer = Layer.get_or_none(floor=target_loc.floors[0], name="tokens") or target_loc.floors[0].layers[0]
    LocationUserOption.get_or_create(
        user=player,
        location=target_loc,
        defaults={"active_layer": default_layer},
    )

    tokens_vinculados = 0
    # Vinculo so por identidade: token ja carimbado com o characterId
    # desta ficha, nesta localizacao. Nome igual nao carimba nada,
    # senao copia de NPC com nome do personagem ganha dono e ficha.
    # Sem token carimbado, so nasce token novo se create_token pedir.
    matching_shapes = []
    if isinstance(character_id, str) and character_id.strip():
        matching_shapes = [
            shape
            for shape in shapes_stamped_with(character_id.strip())
            if shape.layer and shape.layer.floor.location.id == target_loc.id
        ]
    if chosen_shape is not None and all(shape.uuid != chosen_shape.uuid for shape in matching_shapes):
        matching_shapes.append(chosen_shape)
    created_uuids: set[str] = set()
    if not matching_shapes and create_token and personagem:
        token_layer = Layer.get_or_none(floor=target_loc.floors[0], name="tokens")
        if token_layer is None:
            return web.HTTPConflict(text="Localizacao sem camada de tokens")
        # Token novo como antes da leva: texto, na origem, tamanho
        # padrao. Imagem e tamanho sao escolha no VTT, depois.
        shape = Shape.create(
            uuid=str(uuid4()),
            layer=token_layer,
            type_="circulartoken",
            x=0,
            y=0,
            name=personagem,
            name_visible=True,
            fill_colour="#6a1b9a",
            stroke_colour="#e0aaff",
            vision_obstruction=0,
            movement_obstruction=False,
            draw_operator="source-over",
            index=token_layer.shapes.count(),
            badge=1,
            show_badge=False,
            default_edit_access=False,
            default_vision_access=False,
            is_invisible=False,
            is_defeated=False,
            default_movement_access=False,
            is_locked=False,
            angle=0,
            stroke_width=2,
            ignore_zoom_size=False,
        )
        shape.set_options({"dndchanCharacterId": character_id} if character_id else {})
        shape.save()
        CircularToken.create(
            shape=shape,
            radius=50,
            viewing_angle=None,
            text=personagem,
            font="Arial",
        )
        matching_shapes = [shape]
        created_uuids = {shape.uuid}

    for shape in matching_shapes:
        # O carimbo ja veio da identidade (token carimbado ou recem
        # criado para esta ficha). Aqui so garante, sem apagar opcoes.
        if character_id:
            try:
                shape_options = shape.get_options()
            except (TypeError, ValueError):
                shape_options = {}
            if shape_options.get("dndchanCharacterId") != character_id:
                shape_options["dndchanCharacterId"] = character_id
                shape.set_options(shape_options)
                shape.save()

        owner, owner_created = ShapeOwner.get_or_create(
            shape=shape,
            user=player,
            defaults={"edit_access": True, "movement_access": True, "vision_access": True},
        )
        if not owner_created and not (
            owner.edit_access and owner.movement_access and owner.vision_access
        ):
            owner.edit_access = True
            owner.movement_access = True
            owner.vision_access = True
            owner.save()

        # Quem ja esta na sala aprende o dono novo na hora. Token novo
        # entra na tela de todos com Shape.Add; token existente, o
        # jogador recebe de novo ja com a ficha privada liberada.
        location_path = shape.layer.floor.location.get_path() if shape.layer is not None else None
        if location_path is not None:
            await _send_game(
                "Shape.Owner.Add" if owner_created else "Shape.Owner.Update",
                {
                    "shape": shape.uuid,
                    "user": player.name,
                    "edit_access": True,
                    "movement_access": True,
                    "vision_access": True,
                },
                room=location_path,
            )
            if shape.uuid in created_uuids:
                for psid, tpr in game_state.get_t():
                    if tpr.active_location.id != shape.layer.floor.location.id:
                        continue
                    await _send_game(
                        "Shape.Add",
                        ApiShapeWithLayer(
                            shape=transform_shape(shape, tpr),
                            floor=shape.layer.floor.name,
                            layer=shape.layer.name,
                        ),
                        room=psid,
                    )
            else:
                for psid, tpr in game_state.get_t(player=player):
                    if tpr.active_location.id != shape.layer.floor.location.id:
                        continue
                    await _send_game(
                        "Shape.Set",
                        ApiShapeWithLayer(
                            shape=transform_shape(shape, tpr),
                            floor=shape.layer.floor.name,
                            layer=shape.layer.name,
                        ),
                        room=psid,
                    )

        # Galeria de imagens escolhida no VTT acompanha o personagem:
        # token novo ou escolhido enxerga a mesma galeria e a imagem
        # ativa que ja foi escolhida, sem foto automatica da ficha.
        if character_id:
            gallery = gallery_of(shape)
            if gallery["images"]:
                todos = character_shapes(shape)
                save_gallery(todos, gallery)
                if gallery["activeId"] is not None:
                    apply_active_image(shape, gallery)
                    await broadcast_gallery([shape], gallery, shape_changed=True)

        # Retrato da ficha no token: vida, CA e condicoes com nivel
        # de exaustao. Token que ja
        # existia nao tem a vida sobrescrita aqui, para nao desfazer
        # dano recente do VTT com retrato velho; o sync normal cuida.
        if ficha_snapshot is not None:
            await apply_ficha_to_shape(
                shape,
                ficha_snapshot,
                apply_hp=shape.uuid in created_uuids,
                created=shape.uuid in created_uuids,
            )
        tokens_vinculados += 1

    # Token principal do vinculo: o escolhido pelo mestre, o recem
    # criado ou o primeiro ja carimbado. O backend salva o uuid para o
    # painel reconhecer o token por identidade, nao pelo nome.
    principal = chosen_shape
    if principal is None and matching_shapes:
        principal = next(
            (shape for shape in matching_shapes if shape.uuid in created_uuids),
            matching_shapes[0],
        )
    return web.json_response({
        "ok": True,
        "redirect_path": f"/game/{room.creator.name}/{room.name}",
        "location": target_loc.name,
        "tokens_vinculados": tokens_vinculados,
        "token_created": bool(created_uuids),
        "token_uuid": principal.uuid if principal is not None else None,
        "personagem": principal.name if principal is not None else personagem,
        "tokens": [{"uuid": shape.uuid, "name": shape.name} for shape in matching_shapes],
    })


async def revogar_acesso_mapa(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    username = data.get("username")
    personagem = data.get("personagem")
    character_id = data.get("character_id") or data.get("characterId")
    creator = data.get("creator")
    room_name = data.get("room_name")
    location_id = data.get("location_id")
    scope = data.get("scope", "room")
    preserve_location_ids = data.get("preserve_location_ids", [])

    if not all(isinstance(value, str) and value.strip() for value in (username, creator, room_name)):
        return web.HTTPBadRequest(text="username, creator e room_name sao obrigatorios")
    if personagem is not None and not isinstance(personagem, str):
        return web.HTTPBadRequest(text="personagem invalido")
    if character_id is not None and not (isinstance(character_id, str) and character_id.strip()):
        return web.HTTPBadRequest(text="character_id invalido")
    if not isinstance(location_id, int) or isinstance(location_id, bool):
        return web.HTTPBadRequest(text="location_id invalido")
    if scope not in ("location", "room"):
        return web.HTTPBadRequest(text="scope invalido")
    if not isinstance(preserve_location_ids, list) or any(
        not isinstance(value, int) or isinstance(value, bool) for value in preserve_location_ids
    ):
        return web.HTTPBadRequest(text="preserve_location_ids invalido")

    player = User.by_name(username.strip())
    if not player:
        return web.HTTPNotFound(text="Usuario do PlanarAlly nao encontrado")

    creator_user = User.by_name(creator.strip())
    if not creator_user:
        return web.HTTPNotFound(text="Criador da sala nao encontrado")

    room = Room.get_or_none(creator=creator_user, name=room_name.strip())
    if not room:
        return web.HTTPNotFound(text="Sala nao encontrada")

    target_loc = Location.get_or_none(id=location_id, room=room)
    if not target_loc:
        return web.HTTPNotFound(text="Grid/Location nao encontrado")

    preserve_locations = set(preserve_location_ids)
    tokens_revogados = 0
    # Revoga por identidade: token carimbado com a ficha (quando o
    # character_id vem) ou token de que o jogador e dono. Nome igual
    # nao revoga token de ninguem.
    if character_id:
        candidate_shapes = shapes_stamped_with(character_id.strip())
    else:
        candidate_shapes = [
            owner.shape
            for owner in ShapeOwner.select().where(ShapeOwner.user == player)
        ]
    for shape in candidate_shapes:
        if not shape.layer:
            continue
        shape_location = shape.layer.floor.location
        if shape_location.room_id != room.id:
            continue
        if shape_location.id in preserve_locations:
            continue
        if scope == "location" and shape_location.id != target_loc.id:
            continue

        owner = ShapeOwner.get_or_none(shape=shape, user=player)
        if owner is None and not character_id:
            continue

        if owner is not None:
            ShapeOwner.delete().where((ShapeOwner.shape == shape) & (ShapeOwner.user == player)).execute()
        # Sem nenhum dono restante, o carimbo sai junto: token revogado
        # nao continua recebendo sync da ficha nem fica preso a ela
        # quando o mestre quiser vincular outra ficha nele. Se outro
        # dono resta (reassociar cria o novo antes de revogar o
        # antigo), carimbo e resumo ficam.
        if character_id and not ShapeOwner.select().where(ShapeOwner.shape == shape).exists():
            try:
                shape_options = shape.get_options()
            except (TypeError, ValueError):
                shape_options = {}
            if shape_options.get("dndchanCharacterId") == character_id.strip():
                for key in ("dndchanCharacterId", "dndchanFicha", "dndchanConditions", "dndchanExhaustionLevel", "dndchanGallery", "dndchanHealthImages", "dndchanHealthState"):
                    shape_options.pop(key, None)
                shape.set_options(shape_options)
                shape.save()
        await _send_game(
            "Shape.Owner.Delete",
            {"shape": shape.uuid, "user": player.name},
            room=shape_location.get_path(),
        )
        # Jogador conectado perde os dados privados da tela na hora:
        # Shape.Set e reset duro no cliente, ja sem a ficha.
        for psid, tpr in game_state.get_t(player=player):
            if tpr.active_location.id != shape_location.id:
                continue
            await _send_game(
                "Shape.Set",
                ApiShapeWithLayer(
                    shape=transform_shape(shape, tpr),
                    floor=shape.layer.floor.name,
                    layer=shape.layer.name,
                ),
                room=psid,
            )
        tokens_revogados += 1

    return web.json_response({"ok": True, "tokens_revogados": tokens_revogados})
