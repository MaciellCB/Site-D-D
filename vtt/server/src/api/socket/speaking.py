"""Personagem pulando ao falar (Discord) e reacoes rapidas.

Estado efemero: nada de posicao gravada, nada no banco alem do
mapeamento Discord para personagem, que so o mestre ve e mexe.
"""

import asyncio
import time
from typing import Any

from peewee import IntegrityError

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...db.models.discord_speaking_dm import DiscordSpeakingDm
from ...db.models.discord_speaking_map import DiscordSpeakingMap
from ...db.models.floor import Floor
from ...db.models.layer import Layer
from ...db.models.location import Location
from ...db.models.player_room import PlayerRoom
from ...db.models.room import Room
from ...db.models.shape import Shape
from ...logs import logger
from ...models.access import is_owner_or_dm
from ...models.role import Role
from ...state.game import game_state
from ..common.speaking import (
    REACTION_KINDS,
    ReactionRateLimiter,
    REACTION_TTL_MS,
    SPEAKING_TTL_MS,
    SPEAKING_TTL_SECONDS,
    SpeakingAsState,
    SpeakingSourceTracker,
    SpeakingState,
    parse_dm_identity_input,
    parse_mapping_input,
)
from ..helpers import _send_game

_state = SpeakingState()
_sources = SpeakingSourceTracker()
_speaking_as = SpeakingAsState()
# Avisos de conflito de cargos por sala, so para o mestre ver na aba
# de configuracao. Efemero: reiniciou o servidor, limpa.
_role_conflicts: dict[int, list[dict[str, Any]]] = {}
_reaction_limiter = ReactionRateLimiter()
_expiry_tasks: set[asyncio.Task] = set()


def shape_in_room(shape: Shape | None, room: Room) -> bool:
    if shape is None or shape.layer is None:
        return False
    return shape.layer.floor.location.room_id == room.id


def shapes_in_room(room: Room):
    return (
        Shape.select()
        .join(Layer)
        .join(Floor)
        .join(Location)
        .where(Location.room == room)
    )


def find_character_shapes(room: Room, character_id: str) -> list[Shape]:
    """Tokens da sala ligados a ficha. Normalmente um; copias pulam juntas."""
    found: list[Shape] = []
    for shape in shapes_in_room(room):
        try:
            options = shape.get_options()
        except (TypeError, ValueError):
            continue
        if options.get("dndchanCharacterId") == character_id:
            found.append(shape)
            if len(found) >= 8:
                break
    return found


def resolve_mapping_shapes(room: Room, mapping: DiscordSpeakingMap) -> list[str]:
    """Uuids dos tokens que pulam para este mapeamento, agora."""
    if mapping.shape_id is not None:
        shape = Shape.get_or_none(Shape.uuid == mapping.shape_id)
        return [shape.uuid] if shape_in_room(shape, room) else []
    if mapping.character_id:
        return [shape.uuid for shape in find_character_shapes(room, mapping.character_id)]
    return []


async def broadcast_speaking(
    room: Room, shape_uuids: list[str], speaking: bool, source: str | None = None
) -> None:
    if source is not None:
        # Trocar de cargo no meio da fala troca o personagem: desliga
        # o token anterior na hora, sem esperar expirar.
        ligar, desligar = _sources.update(room.id, source, shape_uuids, speaking)
        for shape_uuid in desligar:
            _state.set_speaking(room.id, shape_uuid, False, time.monotonic())
            await _send_game(
                "Speaking.Set",
                {"shape": shape_uuid, "speaking": False, "ttlMs": SPEAKING_TTL_MS},
                room=room.get_path(),
            )
        shape_uuids = ligar
        speaking = True if ligar else speaking
        if not ligar:
            return
    for shape_uuid in shape_uuids:
        generation = _state.set_speaking(room.id, shape_uuid, speaking, time.monotonic())
        await _send_game(
            "Speaking.Set",
            {"shape": shape_uuid, "speaking": speaking, "ttlMs": SPEAKING_TTL_MS},
            room=room.get_path(),
        )
        if generation is not None:
            task = asyncio.create_task(_expire_speaking(room, shape_uuid, generation))
            _expiry_tasks.add(task)
            task.add_done_callback(_expiry_tasks.discard)


async def _expire_speaking(room: Room, shape_uuid: str, generation: int) -> None:
    # Sem heartbeat e sem "parou", desliga sozinho em poucos segundos.
    await asyncio.sleep(SPEAKING_TTL_SECONDS + 0.05)
    if not _state.expire(room.id, shape_uuid, generation, time.monotonic()):
        return
    try:
        room_path = room.get_path()
    except Exception:  # sala apagada no meio tempo
        return
    await _send_game(
        "Speaking.Set",
        {"shape": shape_uuid, "speaking": False, "ttlMs": SPEAKING_TTL_MS},
        room=room_path,
    )


def record_role_conflict(room: Room, warning: dict[str, Any]) -> None:
    """Guarda o aviso de varios cargos mapeados, para a aba do mestre."""
    avisos = _role_conflicts.setdefault(room.id, [])
    chave = (warning.get("discordUserId"), warning.get("discordUsername"))
    avisos[:] = [
        a for a in avisos if (a.get("discordUserId"), a.get("discordUsername")) != chave
    ]
    avisos.append(warning)
    del avisos[:-5]


def _serialize_mapping(room: Room, mapping: DiscordSpeakingMap) -> dict[str, Any]:
    target_name: str | None = None
    if mapping.shape_id is not None:
        shape = Shape.get_or_none(Shape.uuid == mapping.shape_id)
        target_name = shape.name if shape is not None else None
    elif mapping.character_id:
        shapes = find_character_shapes(room, mapping.character_id)
        target_name = shapes[0].name if shapes else None
    return {
        "id": mapping.id,
        "discordUserId": mapping.discord_user_id,
        "discordUsername": mapping.discord_username,
        "discordRoleId": mapping.discord_role_id,
        "discordRoleName": mapping.discord_role_name,
        "discordRoleColor": mapping.discord_role_color,
        "characterId": mapping.character_id,
        "shape": mapping.shape_id,
        "targetName": target_name,
    }


def _room_targets(room: Room) -> list[dict[str, Any]]:
    """Personagens e tokens de todas as cenas da sala, para o seletor do mestre."""
    targets: list[dict[str, Any]] = []
    seen_characters: set[str] = set()
    for shape in shapes_in_room(room):
        if shape.layer is None or shape.layer.name not in ("tokens", "dm"):
            continue
        try:
            character_id = shape.get_options().get("dndchanCharacterId")
        except (TypeError, ValueError):
            character_id = None
        if isinstance(character_id, str) and character_id:
            if character_id in seen_characters:
                continue
            seen_characters.add(character_id)
            targets.append({"name": shape.name, "characterId": character_id, "shape": None})
        elif shape.type_ in ("assetrect", "circulartoken"):
            targets.append({"name": shape.name, "characterId": None, "shape": shape.uuid})
    targets.sort(key=lambda t: (t["name"] or "").lower())
    return targets


def _ordered_mappings(room: Room) -> list[DiscordSpeakingMap]:
    mappings = list(
        DiscordSpeakingMap.select().where(DiscordSpeakingMap.room == room).order_by(DiscordSpeakingMap.id)
    )
    pessoas = [m for m in mappings if m.discord_role_id is None]
    cargos = sorted(
        (m for m in mappings if m.discord_role_id is not None),
        key=lambda m: (m.sort_order, m.id),
    )
    return pessoas + cargos


def _serialize_dm(room: Room) -> dict[str, Any] | None:
    dm = DiscordSpeakingDm.get_or_none(DiscordSpeakingDm.room == room)
    if dm is None:
        return None
    return {
        "discordUserId": dm.discord_user_id,
        "discordUsername": dm.discord_username,
        "initiativeSuggestion": dm.initiative_suggestion,
    }


def speaking_as_target(room: Room) -> str | None:
    """Token que recebe a fala do mestre agora, ou None.

    Segurar manda sobre fixado, fixado sobre sugestao da iniciativa.
    Token removido ou fora da sala limpa e devolve None.
    """
    dm = DiscordSpeakingDm.get_or_none(DiscordSpeakingDm.room == room)
    enabled = dm.initiative_suggestion if dm is not None else True
    target = _speaking_as.target(room.id, enabled)
    if target is None:
        return None
    shape = Shape.get_or_none(Shape.uuid == target)
    if not shape_in_room(shape, room):
        _speaking_as.clear_shape(room.id, target)
        return None
    return target


def _list_mappings(room: Room) -> dict[str, Any]:
    return {
        "ok": True,
        "mappings": [_serialize_mapping(room, m) for m in _ordered_mappings(room)],
        "targets": _room_targets(room),
        "warnings": _role_conflicts.get(room.id, []),
        "dm": _serialize_dm(room),
        "speakingAs": _speaking_as.get(room.id),
    }


def _dm_room(sid: str) -> tuple[PlayerRoom, Room] | None:
    pr: PlayerRoom = game_state.get(sid)
    if pr.role != Role.DM:
        logger.warning(f"{pr.player.name} tentou mexer no mapeamento do Discord sem ser mestre.")
        return None
    return pr, pr.room


@sio.on("Speaking.Mappings.List", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def list_mappings(sid: str):
    dm = _dm_room(sid)
    if dm is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm
    return _list_mappings(room)


@sio.on("Speaking.Mappings.Add", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def add_mapping(sid: str, raw_data: Any):
    dm = _dm_room(sid)
    if dm is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm

    data, error = parse_mapping_input(raw_data)
    if data is None:
        return {"ok": False, "error": error}

    # Alvo precisa existir nesta sala, para nao cadastrar ligacao morta.
    if data.shape_uuid is not None:
        shape = Shape.get_or_none(Shape.uuid == data.shape_uuid)
        if not shape_in_room(shape, room):
            return {"ok": False, "error": "target_not_found"}
    elif data.character_id is not None and not find_character_shapes(room, data.character_id):
        return {"ok": False, "error": "target_not_found"}

    # Um Discord so aponta para um personagem por sala.
    duplicate = DiscordSpeakingMap.select().where(DiscordSpeakingMap.room == room)
    if data.discord_user_id is not None:
        if duplicate.where(DiscordSpeakingMap.discord_user_id == data.discord_user_id).exists():
            return {"ok": False, "error": "duplicate"}
    if data.discord_username is not None:
        if duplicate.where(DiscordSpeakingMap.discord_username == data.discord_username).exists():
            return {"ok": False, "error": "duplicate"}
    if data.discord_role_id is not None:
        if duplicate.where(DiscordSpeakingMap.discord_role_id == data.discord_role_id).exists():
            return {"ok": False, "error": "duplicate"}

    sort_order = 0
    if data.discord_role_id is not None:
        # Cargo novo entra no fim da ordem configurada.
        existentes = [
            m.sort_order for m in _ordered_mappings(room) if m.discord_role_id is not None
        ]
        sort_order = (max(existentes) + 1) if existentes else 1
    try:
        DiscordSpeakingMap.create(
            room=room,
            discord_user_id=data.discord_user_id,
            discord_username=data.discord_username,
            discord_role_id=data.discord_role_id,
            discord_role_name=data.discord_role_name,
            sort_order=sort_order,
            character_id=data.character_id,
            shape=data.shape_uuid,
        )
    except IntegrityError:
        return {"ok": False, "error": "duplicate"}
    return _list_mappings(room)


@sio.on("Speaking.Mappings.Remove", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def remove_mapping(sid: str, raw_data: Any):
    dm = _dm_room(sid)
    if dm is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm
    mapping_id = raw_data.get("id") if isinstance(raw_data, dict) else None
    if not isinstance(mapping_id, int) or isinstance(mapping_id, bool):
        return {"ok": False, "error": "invalid_request"}
    mapping = DiscordSpeakingMap.get_or_none(
        DiscordSpeakingMap.id == mapping_id,
        DiscordSpeakingMap.room == room,
    )
    if mapping is not None:
        mapping.delete_instance()
    return _list_mappings(room)


@sio.on("Speaking.Mappings.Move", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def move_mapping(sid: str, raw_data: Any):
    """Sobe ou desce um cargo na ordem de prioridade. So mestre."""
    dm = _dm_room(sid)
    if dm is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm
    if not isinstance(raw_data, dict):
        return {"ok": False, "error": "invalid_request"}
    mapping_id = raw_data.get("id")
    direction = raw_data.get("direction")
    if not isinstance(mapping_id, int) or isinstance(mapping_id, bool):
        return {"ok": False, "error": "invalid_request"}
    if direction not in ("up", "down"):
        return {"ok": False, "error": "invalid_request"}
    cargos = [m for m in _ordered_mappings(room) if m.discord_role_id is not None]
    indice = next((i for i, m in enumerate(cargos) if m.id == mapping_id), None)
    if indice is None:
        return _list_mappings(room)
    vizinho = indice - 1 if direction == "up" else indice + 1
    if 0 <= vizinho < len(cargos):
        # Renumera tudo na ordem nova, sem empate de sort_order.
        cargos[indice], cargos[vizinho] = cargos[vizinho], cargos[indice]
        for posicao, mapping in enumerate(cargos, start=1):
            if mapping.sort_order != posicao:
                mapping.sort_order = posicao
                mapping.save()
    return _list_mappings(room)


@sio.on("Speaking.DmIdentity.Set", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def set_dm_identity(sid: str, raw_data: Any):
    """Discord do mestre para falar como NPC. So mestre."""
    dm_room = _dm_room(sid)
    if dm_room is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm_room
    data, error = parse_dm_identity_input(raw_data)
    if data is None:
        return {"ok": False, "error": error}
    dm, _created = DiscordSpeakingDm.get_or_create(room=room)
    dm.discord_user_id = data.discord_user_id
    dm.discord_username = data.discord_username
    dm.initiative_suggestion = data.initiative_suggestion
    dm.save()
    return _list_mappings(room)


def _speaking_as_shape(room: Room, raw_data: Any) -> str | None | bool:
    """Uuid valido nesta sala, None para soltar, False se invalido."""
    if not isinstance(raw_data, dict):
        return False
    shape_uuid = raw_data.get("shape")
    if shape_uuid is None:
        return None
    if not isinstance(shape_uuid, str):
        return False
    shape = Shape.get_or_none(Shape.uuid == shape_uuid)
    return shape_uuid if shape_in_room(shape, room) else False


@sio.on("Speaking.As.Pin", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def speaking_as_pin(sid: str, raw_data: Any):
    """Fixa o token falando-como do mestre. So mestre."""
    dm_room = _dm_room(sid)
    if dm_room is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm_room
    shape_uuid = _speaking_as_shape(room, raw_data)
    if shape_uuid is False:
        return {"ok": False, "error": "target_not_found"}
    _speaking_as.set_pin(room.id, shape_uuid)
    return {"ok": True, "speakingAs": _speaking_as.get(room.id)}


@sio.on("Speaking.As.Hold", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def speaking_as_hold(sid: str, raw_data: Any):
    """Segurar: falando-como temporario, manda sobre o fixado."""
    dm_room = _dm_room(sid)
    if dm_room is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm_room
    shape_uuid = _speaking_as_shape(room, raw_data)
    if shape_uuid is False:
        return {"ok": False, "error": "target_not_found"}
    _speaking_as.set_hold(room.id, shape_uuid)
    return {"ok": True, "speakingAs": _speaking_as.get(room.id)}


@sio.on("Speaking.As.Initiative", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def speaking_as_initiative(sid: str, raw_data: Any):
    """Sugestao da iniciativa: token da vez de NPC. So mestre."""
    dm_room = _dm_room(sid)
    if dm_room is None:
        return {"ok": False, "error": "forbidden"}
    _, room = dm_room
    shape_uuid = _speaking_as_shape(room, raw_data)
    if shape_uuid is False:
        return {"ok": False, "error": "target_not_found"}
    _speaking_as.set_initiative(room.id, shape_uuid)
    return {"ok": True, "speakingAs": _speaking_as.get(room.id)}


@sio.on("Speaking.Test", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def speaking_test(sid: str, raw_data: Any):
    """Botao de teste do mestre: simula falando sem Discord."""
    dm = _dm_room(sid)
    if dm is None or not isinstance(raw_data, dict):
        return
    _, room = dm
    shape_uuid = raw_data.get("shape")
    speaking = raw_data.get("speaking")
    if not isinstance(shape_uuid, str) or not isinstance(speaking, bool):
        return
    shape = Shape.get_or_none(Shape.uuid == shape_uuid)
    if not shape_in_room(shape, room):
        return
    await broadcast_speaking(room, [shape_uuid], speaking)


@sio.on("Token.Reaction", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def token_reaction(sid: str, raw_data: Any):
    """Reacao rapida sobre o token: dono de verdade ou mestre."""
    if not isinstance(raw_data, dict):
        return
    pr: PlayerRoom = game_state.get(sid)
    shape_uuid = raw_data.get("shape")
    kind = raw_data.get("kind")
    if not isinstance(shape_uuid, str) or kind not in REACTION_KINDS:
        return
    shape = Shape.get_or_none(Shape.uuid == shape_uuid)
    if not shape_in_room(shape, pr.room) or not is_owner_or_dm(shape, pr):
        return
    # Limite simples contra spam, por jogador e token.
    if not _reaction_limiter.allow(f"{pr.room.id}:{pr.player.name}:{shape_uuid}", time.monotonic()):
        return
    await _send_game(
        "Token.Reaction.Set",
        {"shape": shape_uuid, "kind": kind, "ttlMs": REACTION_TTL_MS},
        room=pr.room.get_path(),
    )
