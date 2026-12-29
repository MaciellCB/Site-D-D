from datetime import UTC, datetime
from urllib.parse import unquote

from aiohttp import web

from ... import stats
from ...api.socket.constants import GAME_NS
from ...app import sio
from ...auth import get_authorized_user
from ...db.models.location import Location
from ...db.models.player_room import PlayerRoom
from ...db.models.room import Room
from ...db.models.shape_owner import ShapeOwner
from ...db.models.user import User
from ...logs import logger
from ...models.role import Role
from ...state.game import game_state
from ..helpers import _send_game
from ..models.client import ClientConnected, ClientDisconnected


@sio.on("connect", namespace=GAME_NS)
async def connect(sid, environ):
    try:
        user = await get_authorized_user(environ["aiohttp.request"])
    except web.HTTPUnauthorized:
        await _send_game("redirect", "/", room=sid)
        return

    # note: ensure that the & split happens before the unquote
    # or campaign names with & will not work
    query_elements = [unquote(k) for k in environ["QUERY_STRING"].strip().split("&")]
    ref = {k.split("=")[0]: k.split("=")[1] for k in query_elements}
    try:
        room = Room.select().join(User).where((Room.name == ref["room"]) & (User.name == ref["user"]))[0]
    except IndexError:
        return False
    else:
        for pr in room.players:
            if pr.player == user:
                if pr.role != Role.DM and room.is_locked:
                    return False
                break
        else:
            return False

    pr: PlayerRoom = PlayerRoom.get(room=room, player=user)
    if "locationId" in ref:
        # locationId do cliente nao e confiavel: DM entra onde quiser,
        # jogador so onde tem token proprio ou onde o mestre o deixou
        # (active_location, que o Location.Change atualiza ao mover o
        # grupo). Pedido invalido cai na localizacao gravada, sem
        # derrubar a conexao.
        try:
            location_id = int(ref["locationId"])
        except ValueError:
            location_id = None
        location = (
            Location.get_or_none(id=location_id, room=room) if location_id is not None else None
        )
        if location is not None and location.id != pr.active_location.id:
            if pr.role == Role.DM:
                pr.active_location = location
            else:
                owns_token_there = any(
                    owner.shape.layer is not None
                    and owner.shape.layer.floor.location.id == location.id
                    for owner in ShapeOwner.select().where(ShapeOwner.user == user)
                )
                if owns_token_there:
                    pr.active_location = location
                else:
                    logger.warning(
                        f"{user.name} tentou entrar na localizacao {location.id} sem token proprio; "
                        f"mantido em {pr.active_location.id}."
                    )
    pr.last_played = datetime.now(tz=UTC).date()
    pr.save()
    game_state.add_sid(sid, pr)

    logger.info(f"User {user.name} connected with identifier {sid}")

    await sio.enter_room(sid, pr.active_location.get_path(), namespace=GAME_NS)
    await sio.enter_room(sid, pr.room.get_path(), namespace=GAME_NS)

    await _send_game(
        "Client.Connected",
        ClientConnected(player=user.id, client=sid),
        room=pr.room.get_path(),
        skip_sid=sid,
    )

    stats.events.campaign_opened(pr.room.id, user.id, sid)


@sio.on("disconnect", namespace=GAME_NS)
async def disconnect(sid):
    if not game_state.has_sid(sid):
        return

    pr = game_state.get(sid)

    logger.info(f"User {pr.player.name} disconnected with identifier {sid}")
    try:
        await game_state.remove_sid(sid)
    except:
        logger.exception("Failed to remove client sid properly")

    await _send_game(
        "Client.Disconnected",
        ClientDisconnected(client=sid),
        room=pr.room.get_path(),
        skip_sid=sid,
    )

    stats.events.campaign_closed(sid)
