from typing import Any

import aiohttp

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...db.models.player_room import PlayerRoom
from ...state.game import game_state
from ..helpers import _send_game
from ..models.chat import ApiChatMessage, ApiChatMessageUpdate


async def is_image(session: aiohttp.ClientSession, url: str) -> bool:
    async with session.head(url) as resp:
        if resp.status == 200:
            return resp.headers.get("Content-Type", "").startswith("image/")
    return False


@sio.on("Chat.Add", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def add_chat_message(sid: str, raw_data: Any):
    data = ApiChatMessage(**raw_data)

    pr: PlayerRoom = game_state.get(sid)

    # Autor vem da sessao, nunca do cliente.
    data.author = pr.player.name

    recipient = data.to.strip() if isinstance(data.to, str) else ""
    whisper_sids: list[str] | None = None
    if recipient and recipient != pr.player.name:
        # Sussurro so para o destinatario presente na sala. O remetente
        # ja ve a propria mensagem na tela; nao persiste em lugar nenhum.
        whisper_sids = [
            psid
            for psid, target_pr in game_state.get_t(room=pr.room, skip_sid=sid)
            if target_pr.player.name == recipient
        ]
        data.to = recipient
        if not whisper_sids:
            # Destinatario saiu da sala: o sussurro nao some em silencio,
            # o remetente recebe o aviso de nao entregue.
            await _send_game(
                "Chat.Whisper.Undelivered",
                {"id": data.id, "to": recipient},
                room=sid,
            )
            return
        for psid in whisper_sids:
            await _send_game("Chat.Add", data, room=psid)
    else:
        data.to = None
        await _send_game("Chat.Add", data, room=pr.room.get_path(), skip_sid=sid)

    # Check if any of the data parts are images

    image_found = False

    async with aiohttp.ClientSession() as session:
        content = ""
        for part in data.data:
            if content:
                content += " "

            if part.startswith("http") and await is_image(session, part):
                image_found = True
                content += f"![]({part})"
                continue
            content += part

    if image_found:
        update = ApiChatMessageUpdate(id=data.id, message=content)
        if whisper_sids is not None:
            for psid in [*whisper_sids, sid]:
                await _send_game("Chat.Message.Update", update, room=psid)
        else:
            await _send_game(
                "Chat.Message.Update",
                update,
                room=pr.room.get_path(),
            )
