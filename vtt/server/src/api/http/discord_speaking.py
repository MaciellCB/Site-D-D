"""Endpoint que a ponte do Discord chama quando alguem fala ou para.

Contrato completo em src/api/common/speaking.py. Resumo:
POST /api/discord-speaking, segredo em X-Bridge-Secret (ou Bearer),
corpo {"room": "criador/sala", "discordUserId": "...",
"discordRoleIds": ["..."], "speaking": true}. Pessoa direta manda
primeiro; sem ela, vale o cargo mapeado na ordem configurada.
com heartbeat a cada ~2s enquanto fala.

Segredo vem de DISCORD_BRIDGE_SECRET. Sem a variavel, desligado.
Toda falha responde igual: 404 {"ok": false}, sem vazar o motivo.
"""

import os

from aiohttp import web

from ...db.models.discord_speaking_dm import DiscordSpeakingDm
from ...db.models.discord_speaking_map import DiscordSpeakingMap
from ...db.models.room import Room
from ...db.models.user import User
from ..common.speaking import (
    BRIDGE_SECRET_ENV,
    extract_secret,
    has_role_conflict,
    is_dm_identity,
    parse_bridge_event,
    resolve_speaking_mapping,
    secret_matches,
)
from ..socket.speaking import (
    broadcast_speaking,
    record_role_conflict,
    resolve_mapping_shapes,
    speaking_as_target,
)

MAX_BODY_BYTES = 16384


def _generic_failure() -> web.Response:
    return web.json_response({"ok": False}, status=404)


async def discord_speaking(request: web.Request) -> web.Response:
    expected_secret = os.environ.get(BRIDGE_SECRET_ENV, "").strip()
    if not secret_matches(extract_secret(request.headers), expected_secret or None):
        return _generic_failure()
    if request.content_length is not None and request.content_length > MAX_BODY_BYTES:
        return _generic_failure()
    try:
        payload = await request.json()
    except Exception:
        return _generic_failure()

    event = parse_bridge_event(payload)
    if event is None:
        return _generic_failure()

    creator_name, _, room_name = event.room_path.partition("/")
    creator = User.by_name(creator_name)
    if creator is None:
        return _generic_failure()
    room = Room.get_or_none(creator=creator, name=room_name)
    if room is None:
        return _generic_failure()

    # Mestre falando como NPC: segurar manda sobre fixado, fixado
    # sobre sugestao da iniciativa, e isso manda sobre cargo e
    # mapeamento direto do mestre. Jogador comum nao muda.
    dm = DiscordSpeakingDm.get_or_none(DiscordSpeakingDm.room == room)
    if dm is not None and is_dm_identity(
        dm.discord_user_id, dm.discord_username, event.discord_user_id, event.discord_username
    ):
        target = speaking_as_target(room)
        if target is not None:
            source = event.discord_user_id or event.discord_username
            await broadcast_speaking(room, [target], event.speaking, source=source)
            return web.json_response({"ok": True})

    direct = None
    if event.discord_user_id is not None:
        direct = DiscordSpeakingMap.get_or_none(
            DiscordSpeakingMap.room == room,
            DiscordSpeakingMap.discord_user_id == event.discord_user_id,
        )
    if direct is None and event.discord_username is not None:
        direct = DiscordSpeakingMap.get_or_none(
            DiscordSpeakingMap.room == room,
            DiscordSpeakingMap.discord_username == event.discord_username,
        )

    role_mappings = []
    if direct is None and event.discord_role_ids:
        role_mappings = list(
            DiscordSpeakingMap.select()
            .where(
                DiscordSpeakingMap.room == room,
                DiscordSpeakingMap.discord_role_id.is_null(False),
            )
            .order_by(DiscordSpeakingMap.sort_order, DiscordSpeakingMap.id)
        )
    resolution = resolve_speaking_mapping(direct, role_mappings, event.discord_role_ids)
    mapping = resolution.mapping
    if mapping is None:
        return _generic_failure()

    if resolution.via_role:
        # Cor do cargo guardada para uso futuro no anel de falando.
        color = (event.discord_role_colors or {}).get(mapping.discord_role_id)
        if color and mapping.discord_role_color != color:
            mapping.discord_role_color = color
            mapping.save()
        if has_role_conflict(resolution):
            record_role_conflict(
                room,
                {
                    "discordUserId": event.discord_user_id,
                    "discordUsername": event.discord_username,
                    "roleIds": [m.discord_role_id for m in resolution.matched_role_mappings],
                    "roleNames": [m.discord_role_name for m in resolution.matched_role_mappings],
                    "chosenRoleId": mapping.discord_role_id,
                },
            )

    shape_uuids = resolve_mapping_shapes(room, mapping)
    if not shape_uuids:
        return _generic_failure()

    source = event.discord_user_id or event.discord_username
    await broadcast_speaking(room, shape_uuids, event.speaking, source=source)
    return web.json_response({"ok": True})
