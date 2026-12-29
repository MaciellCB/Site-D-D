import asyncio
import os
import random
import secrets
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

import aiohttp
import jwt
from aiohttp import web
from aiohttp_security import authorized_userid, forget, remember

from ... import stats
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
from ...models.access import has_ownership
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
    """Sids conectados que podem editar o token (dono e DM)."""
    location = shape.layer.floor.location if shape.layer is not None else None
    sids = []
    for psid, pr in game_state.get_t():
        if location is not None and pr.active_location.id != location.id:
            continue
        if has_ownership(shape, pr, edit=True):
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


async def sync_ficha(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    if not isinstance(data, dict):
        return web.HTTPBadRequest(text="Dados da ficha invalidos")
    personagem = data.get("personagem") or data.get("nome")
    if not personagem:
        return web.HTTPBadRequest(text="Nome do personagem ausente")

    character_id = data.get("characterId")
    conditions = data.get("conditions", [])
    notes = normalize_character_notes(data.get("anotacoesTopicos"), data.get("anotacoes", ""))
    armor_class = data.get("classeArmadura")
    quick_inventory = data.get("inventarioRapido", [])
    if (
        (character_id is not None and (not isinstance(character_id, str) or not character_id.strip()))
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
    ):
        return web.HTTPBadRequest(text="Dados da ficha invalidos")

    conditions = list(dict.fromkeys(conditions))
    vida_atual = int(data.get("vidaAtual", 0))
    vida_max = int(data.get("vidaTotalCalculada", 10))
    vida_temp = int(data.get("vidaTempAtual", 0))

    # So tokens ja carimbados com esta ficha. Sem carimbo, nao adivinha
    # por nome varrendo o banco inteiro: o vinculo nasce no painel do
    # mestre, que carimba o token existente.
    shapes = [
        shape
        for shape in Shape.select()
        if character_id and shape.get_options().get("dndchanCharacterId") == character_id
    ]
    updated_count = 0

    for shape in shapes:
        if shape.name != personagem:
            shape.name = personagem
            shape.save()
            await _send_game(
                "Shape.Options.Name.Set",
                {"shape": shape.uuid, "value": personagem},
                room=shape.layer.floor.location.get_path(),
            )
        location_room = shape.layer.floor.location.get_path()
        if character_id:
            shape_options = shape.get_options()
            shape_options["dndchanCharacterId"] = character_id
            shape_options["dndchanConditions"] = conditions
            base_note = next((topic["text"] for topic in notes if topic["id"] == "base"), "")
            shape_options["dndchanFicha"] = {
                "vidaAtual": vida_atual,
                "vidaTotalCalculada": vida_max,
                "vidaTempAtual": vida_temp,
                "classeArmadura": armor_class,
                "inventarioRapido": quick_inventory,
                "anotacoes": base_note,
                "anotacoesTopicos": notes,
            }
            shape.set_options(shape_options)
            shape.save()
            if shape.layer is not None:
                await _send_game(
                    "Character.Condition.Sync",
                    {
                        "shape": shape.uuid,
                        "characterId": character_id,
                        "conditions": conditions,
                    },
                    room=location_room,
                )
                # Ficha resumida e privada: so dono do token e DM.
                await send_to_shape_owners(
                    shape,
                    "Character.Ficha.Sync",
                    {
                        "shape": shape.uuid,
                        "characterId": character_id,
                        "ficha": shape_options["dndchanFicha"],
                    },
                )

        hp_tracker, created = Tracker.get_or_create(
            shape=shape,
            name="HP",
            defaults={
                "uuid": secrets.token_hex(16),
                "visible": True,
                "value": vida_atual,
                "maxvalue": vida_max,
                "draw": True,
                "primary_color": "#e53935",
                "secondary_color": "#4a1515",
                "index": 0,
            },
        )
        if not created:
            hp_tracker.value = vida_atual
            hp_tracker.maxvalue = vida_max
            hp_tracker.save()

        await send_tracker_update(shape, hp_tracker, created)

        temp_tracker = Tracker.get_or_none(shape=shape, name="HP Temp")
        if temp_tracker or vida_temp > 0:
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

            await send_tracker_update(shape, temp_tracker, temp_created)

        updated_count += 1

    return web.json_response({"ok": True, "tokens_atualizados": updated_count})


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
    if (
        not isinstance(character_id, str)
        or not character_id.strip()
        or not isinstance(token_id, str)
        or not token_id.strip()
        or not isinstance(condition, str)
        or condition not in CONDITION_IDS
        or len(token_id) > 128
        or not isinstance(active, bool)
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

    shape_options["dndchanConditions"] = updated_conditions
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
            },
            room=shape.layer.floor.location.get_path(),
        )

    site_synced = await sync_condition_to_site({
        "characterId": character_id,
        "condition": condition,
        "active": active,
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
    matching_shapes = [
        shape
        for shape in Shape.select().where(Shape.name ** personagem)
        if shape.name == personagem
        and shape.layer
        and shape.layer.floor.location.id == target_loc.id
    ]
    if not matching_shapes and create_token and personagem:
        token_layer = Layer.get_or_none(floor=target_loc.floors[0], name="tokens")
        if token_layer is None:
            return web.HTTPConflict(text="Localizacao sem camada de tokens")
        shape = Shape.create(
            uuid=str(uuid4()),
            layer=token_layer,
            type_="circular_token",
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

    for shape in matching_shapes:
        # Token existente tambem recebe o carimbo da ficha, sem apagar
        # as outras opcoes que ele ja tinha.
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

        # Quem ja esta na sala aprende o dono novo na hora, e o proprio
        # jogador recebe o token ja com a ficha privada liberada.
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
        tokens_vinculados += 1

    return web.json_response({
        "ok": True,
        "redirect_path": f"/game/{room.creator.name}/{room.name}",
        "location": target_loc.name,
        "tokens_vinculados": tokens_vinculados,
        "token_created": bool(matching_shapes and create_token),
    })


async def revogar_acesso_mapa(request: web.Request) -> web.Response:
    auth_header = request.headers.get("Authorization", "")
    if auth_header != f"Bearer {SSO_SECRET}":
        return web.HTTPUnauthorized(text="Nao autorizado")

    data = await request.json()
    username = data.get("username")
    personagem = data.get("personagem")
    creator = data.get("creator")
    room_name = data.get("room_name")
    location_id = data.get("location_id")
    scope = data.get("scope", "room")
    preserve_location_ids = data.get("preserve_location_ids", [])

    if not all(isinstance(value, str) and value.strip() for value in (username, personagem, creator, room_name)):
        return web.HTTPBadRequest(text="username, personagem, creator e room_name sao obrigatorios")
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
    for shape in Shape.select().where(Shape.name ** personagem.strip()):
        if shape.name != personagem.strip() or not shape.layer:
            continue
        shape_location = shape.layer.floor.location
        if shape_location.room_id != room.id:
            continue
        if shape_location.id in preserve_locations:
            continue
        if scope == "location" and shape_location.id != target_loc.id:
            continue

        owner = ShapeOwner.get_or_none(shape=shape, user=player)
        if owner is None:
            continue

        ShapeOwner.delete().where((ShapeOwner.shape == shape) & (ShapeOwner.user == player)).execute()
        await _send_game(
            "Shape.Owner.Delete",
            {"shape": shape.uuid, "user": player.name},
            room=shape_location.get_path(),
        )
        tokens_revogados += 1

    return web.json_response({"ok": True, "tokens_revogados": tokens_revogados})
