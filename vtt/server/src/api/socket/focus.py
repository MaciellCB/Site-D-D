"""Foco do mestre: foco em quem fala e ponto de foco.

Estado da sala em memoria, sem banco. So o mestre liga o foco em
quem fala e so o mestre dispara ponto de foco; o servidor confere o
papel em todo pedido, nao confia no cliente. Jogador comum so
pergunta o estado ao entrar e pausa a propria tela no cliente.
"""

import time
from typing import Any

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...db.models.player_room import PlayerRoom
from ...logs import logger
from ...models.role import Role
from ...state.game import game_state
from ..common.focus import (
    FOCUS_POINT_TTL_MS,
    FocusRateLimiter,
    FocusRoomState,
    focus_permission_error,
    parse_focus_point,
    parse_speaker_focus_toggle,
)
from ..helpers import _send_game

_state = FocusRoomState()
_point_limiter = FocusRateLimiter()


@sio.on("Focus.State.Request", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def focus_state_request(sid: str):
    pr: PlayerRoom = game_state.get(sid)
    return {"ok": True, "enabled": _state.is_enabled(pr.room.id)}


@sio.on("Focus.Speaker.Set", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def speaker_focus_set(sid: str, raw_data: Any):
    pr: PlayerRoom = game_state.get(sid)
    error = focus_permission_error(pr.role == Role.DM)
    if error is not None:
        logger.warning(f"{pr.player.name} tentou mexer no foco em quem fala sem ser mestre.")
        return {"ok": False, "error": error}
    enabled = parse_speaker_focus_toggle(raw_data)
    if enabled is None:
        return {"ok": False, "error": "invalid_request"}
    _state.set_enabled(pr.room.id, enabled)
    await _send_game(
        "Focus.Speaker.Set",
        {"enabled": enabled},
        room=pr.room.get_path(),
    )
    return {"ok": True, "enabled": enabled}


@sio.on("Focus.Point", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def focus_point(sid: str, raw_data: Any):
    pr: PlayerRoom = game_state.get(sid)
    error = focus_permission_error(pr.role == Role.DM)
    if error is not None:
        logger.warning(f"{pr.player.name} tentou disparar ponto de foco sem ser mestre.")
        return {"ok": False, "error": error}
    point = parse_focus_point(raw_data)
    if point is None:
        return {"ok": False, "error": "invalid_request"}
    if not _point_limiter.allow(f"{pr.room.id}:{pr.player.name}", time.monotonic()):
        return {"ok": False, "error": "rate_limited"}
    # So para a cena atual do mestre: quem esta em outra cena nao
    # recebe camera puxada para um ponto que nao e da cena dele.
    # Nenhum token muda de posicao, e so camera e anel no cliente.
    await _send_game(
        "Focus.Point.Set",
        {
            "x": point.x,
            "y": point.y,
            "floor": point.floor,
            "locationId": pr.active_location.id,
            "ttlMs": FOCUS_POINT_TTL_MS,
        },
        room=pr.active_location.get_path(),
    )
    return {"ok": True}
