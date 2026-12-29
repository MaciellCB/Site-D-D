from typing import Any

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...db.models.asset_entry import AssetEntry
from ...db.models.player_room import PlayerRoom
from ...logs import logger
from ...models.role import Role
from ...state.game import game_state
from ..helpers import _send_game

IMAGE_EXTENSIONS = {"png", "jpg", "jpeg", "webp", "gif", "svg", "avif"}


@sio.on("Handout.Show", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def show_handout(sid: str, raw_data: Any):
    """Mostra uma imagem dos recursos do mestre para a localizacao atual.

    So DM, so asset do proprio servidor que o DM pode acessar. Nenhuma
    URL externa entra: o cliente manda o id do recurso e o servidor
    devolve o hash do arquivo. Sem persistencia: quem entra depois nao
    ve, e fechar e local para cada jogador.
    """
    if not isinstance(raw_data, dict):
        return {"ok": False, "error": "invalid_request"}
    entry_id = raw_data.get("entryId")
    if isinstance(entry_id, bool) or not isinstance(entry_id, int):
        return {"ok": False, "error": "invalid_request"}

    pr: PlayerRoom = game_state.get(sid)
    if pr.role != Role.DM:
        logger.warning(f"{pr.player.name} tentou mostrar handout sem ser DM")
        return {"ok": False, "error": "forbidden"}

    entry = AssetEntry.get_or_none(id=entry_id)
    if entry is None or entry.asset is None:
        return {"ok": False, "error": "asset_not_found"}
    if not entry.can_be_accessed_by(pr.player, right="all"):
        return {"ok": False, "error": "forbidden"}
    asset = entry.asset
    if asset.kind != "regular":
        return {"ok": False, "error": "not_an_image"}
    extension = (asset.extension or "").lower().lstrip(".")
    if extension and extension not in IMAGE_EXTENSIONS:
        return {"ok": False, "error": "not_an_image"}

    await _send_game(
        "Handout.Show",
        {"hash": asset.file_hash, "name": entry.name},
        room=pr.active_location.get_path(),
    )
    return {"ok": True}


@sio.on("Handout.Hide", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def hide_handout(sid: str, raw_data: Any = None):
    pr: PlayerRoom = game_state.get(sid)
    if pr.role != Role.DM:
        return {"ok": False, "error": "forbidden"}
    await _send_game(
        "Handout.Hide",
        None,
        room=pr.active_location.get_path(),
        skip_sid=sid,
    )
    return {"ok": True}
