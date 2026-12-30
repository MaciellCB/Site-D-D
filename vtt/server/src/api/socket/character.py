from typing import Any, cast

from pydantic import ValidationError

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...db.models.asset_rect import AssetRect
from ...db.models.character import Character
from ...db.models.player_room import PlayerRoom
from ...db.models.shape import Shape
from ...logs import logger
from ...models.access import has_ownership, is_owner_or_dm
from ...state.game import game_state
from ..http.auth import (
    apply_hp_adjust,
    hp_values_from_shape,
    normalize_character_notes,
    send_to_shape_owners,
    set_shape_hp,
    sync_condition_to_site,
    sync_notes_to_site,
)
from ..helpers import _send_game
from ..models.character import CONDITION_IDS, CharacterConditionToggle, CharacterCreate


async def send_character_update(pr: PlayerRoom, character: Character):
    shape = character.shape
    data = character.as_pydantic()
    for psid, ppr in game_state.get_t(room=pr.room):
        if is_owner_or_dm(shape, ppr):
            await _send_game("Character.Updated", data, room=psid)


@sio.on("Character.Create", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def create_character(sid: str, raw_data: Any):
    data = CharacterCreate(**raw_data)

    pr = game_state.get(sid)

    shape = Shape.get_or_none(Shape.uuid == data.shape)

    if shape is None or shape.type_ != "assetrect":
        logger.error("Attempt to create character for incorrect shape")
        return
    ar = cast(AssetRect, shape.subtype)

    if ar is None or ar.asset is None:
        logger.error("Attempt to create character for incorrect asset")
        return
    if not has_ownership(shape, pr, edit=True):
        logger.warning("Attempt to create character without access")
        return
    elif shape.character is not None:
        logger.warning("Shape is already associated with a character")
        return

    try:
        char = Character.create(shape=shape, campaign=pr.room)
    except:
        logger.exception("Failed to create character")
        return

    for psid, ppr in game_state.get_t(room=pr.room):
        if is_owner_or_dm(shape, ppr):
            await _send_game(
                "Character.Created",
                char.as_pydantic(),
                room=psid,
            )


@sio.on("Character.Remove", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def remove_character(sid: str, char_id: int):
    pr = game_state.get(sid)

    character = Character.get_or_none(Character.id == char_id)

    if character is None:
        logger.error("Attempt to remove unknown character")
        return
    elif character.campaign != pr.room:
        logger.error("Attempt to remove character from other campaign")
        return

    shape = character.shape

    if not has_ownership(shape, pr, edit=True):
        logger.error("Attempt to remove character by player without access")
        return

    for psid, ppr in game_state.get_t(room=pr.room):
        if is_owner_or_dm(shape, ppr):
            await _send_game(
                "Character.Removed",
                char_id,
                room=psid,
            )

    character.delete_instance(True)

    # If the associated shape is not placed anywhere, remove it as well
    if shape.layer is None:
        shape.delete_instance(True)


@sio.on("Character.Condition.Toggle", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def toggle_character_condition(sid: str, raw_data: Any):
    try:
        data = CharacterConditionToggle.model_validate(raw_data)
    except ValidationError as error:
        logger.warning(f"Invalid condition toggle request: {error.errors()}")
        return {"ok": False, "error": "invalid_request"}

    pr: PlayerRoom = game_state.get(sid)
    shape = Shape.get_or_none(Shape.uuid == data.shape)
    if shape is None or shape.layer is None:
        return {"ok": False, "error": "token_not_found"}
    if not is_owner_or_dm(shape, pr):
        logger.warning("Attempt to toggle a character condition without being owner or DM")
        return {"ok": False, "error": "forbidden"}

    try:
        options = shape.get_options()
    except (TypeError, ValueError):
        logger.exception("Could not read token options for condition toggle")
        return {"ok": False, "error": "invalid_token_options"}

    if options.get("dndchanCharacterId") != data.characterId:
        return {"ok": False, "error": "character_mismatch"}

    conditions = options.get("dndchanConditions", [])
    if not isinstance(conditions, list):
        conditions = []
    current_conditions = {
        condition for condition in conditions
        if isinstance(condition, str) and condition in CONDITION_IDS
    }
    if data.active:
        current_conditions.add(data.condition)
    else:
        current_conditions.discard(data.condition)

    # Nivel de exaustao acompanha a condicao: desligar zera, ligar
    # sem nivel vale 1 e mexer em outra condicao nao rebaixa o nivel.
    nivel_atual = options.get("dndchanExhaustionLevel")
    nivel = nivel_atual if isinstance(nivel_atual, int) and not isinstance(nivel_atual, bool) else 0
    if data.condition == "exhaustion" and not data.active:
        nivel = 0
    elif "exhaustion" in current_conditions and nivel == 0:
        nivel = 1
    elif "exhaustion" not in current_conditions:
        nivel = 0
    nivel = max(0, min(6, nivel))

    options["dndchanConditions"] = sorted(current_conditions)
    options["dndchanExhaustionLevel"] = nivel
    ficha = options.get("dndchanFicha")
    if isinstance(ficha, dict):
        ficha["exhaustionLevel"] = nivel
        options["dndchanFicha"] = ficha
    shape.set_options(options)
    shape.save()

    update = {**data.model_dump(), "exhaustionLevel": nivel}
    await _send_game("Character.Condition.Toggle", update, room=shape.layer.floor.location.get_path())
    site_synced = await sync_condition_to_site({
        "characterId": data.characterId,
        "condition": data.condition,
        "active": data.active,
        "exhaustionLevel": nivel,
        "tokenId": data.shape,
    })
    return {"ok": True, "siteSynced": site_synced, "exhaustionLevel": nivel}


@sio.on("Character.Notes.Update", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def update_character_notes(sid: str, raw_data: Any):
    if not isinstance(raw_data, dict):
        return {"ok": False, "error": "invalid_request"}

    character_id = raw_data.get("characterId")
    shape_id = raw_data.get("shape")
    topics = normalize_character_notes(raw_data.get("topics"))
    if (
        not isinstance(character_id, str)
        or not character_id.strip()
        or len(character_id) > 64
        or not isinstance(shape_id, str)
        or not shape_id.strip()
        or len(shape_id) > 128
        or topics is None
    ):
        return {"ok": False, "error": "invalid_request"}

    pr: PlayerRoom = game_state.get(sid)
    shape = Shape.get_or_none(Shape.uuid == shape_id)
    if shape is None or shape.layer is None:
        return {"ok": False, "error": "token_not_found"}
    if not is_owner_or_dm(shape, pr):
        logger.warning("Attempt to update character notes without being owner or DM")
        return {"ok": False, "error": "forbidden"}

    try:
        options = shape.get_options()
    except (TypeError, ValueError):
        logger.exception("Could not read token options for character notes")
        return {"ok": False, "error": "invalid_token_options"}
    if options.get("dndchanCharacterId") != character_id:
        return {"ok": False, "error": "character_mismatch"}

    ficha = options.get("dndchanFicha")
    if not isinstance(ficha, dict):
        ficha = {}
    ficha["anotacoesTopicos"] = topics
    ficha["anotacoes"] = next((topic["text"] for topic in topics if topic["id"] == "base"), "")
    options["dndchanFicha"] = ficha
    shape.set_options(options)
    shape.save()

    update = {
        "shape": shape.uuid,
        "characterId": character_id,
        "topics": topics,
    }
    # Anotacoes sao privadas: so dono do token e DM recebem.
    await send_to_shape_owners(shape, "Character.Notes.Sync", update)
    site_synced = await sync_notes_to_site({
        "characterId": character_id,
        "topics": topics,
    })
    return {"ok": True, "siteSynced": site_synced}


@sio.on("Character.Hp.Adjust", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def adjust_character_hp(sid: str, raw_data: Any):
    """Dano, cura e HP temporario rapidos no token da ficha.

    Dano consome o temporario primeiro, cura respeita o teto do tracker
    HP e temporario novo fica com o maior valor. HP em 0 nao dispara
    death saves aqui: isso continua na ficha do site.
    """
    if not isinstance(raw_data, dict):
        return {"ok": False, "error": "invalid_request"}

    character_id = raw_data.get("characterId")
    shape_id = raw_data.get("shape")
    kind = raw_data.get("kind")
    amount = raw_data.get("amount")
    if (
        not isinstance(character_id, str)
        or not character_id.strip()
        or len(character_id) > 64
        or not isinstance(shape_id, str)
        or not shape_id.strip()
        or len(shape_id) > 128
        or kind not in ("damage", "heal", "temp")
        or isinstance(amount, bool)
        or not isinstance(amount, (int, float))
        or amount != amount
        or amount in (float("inf"), float("-inf"))
        or amount < 0
        or amount > 100000
    ):
        return {"ok": False, "error": "invalid_request"}

    pr: PlayerRoom = game_state.get(sid)
    shape = Shape.get_or_none(Shape.uuid == shape_id)
    if shape is None or shape.layer is None:
        return {"ok": False, "error": "token_not_found"}
    if not is_owner_or_dm(shape, pr):
        logger.warning("Attempt to adjust character HP without being owner or DM")
        return {"ok": False, "error": "forbidden"}

    try:
        options = shape.get_options()
    except (TypeError, ValueError):
        logger.exception("Could not read token options for HP adjust")
        return {"ok": False, "error": "invalid_token_options"}
    if options.get("dndchanCharacterId") != character_id:
        return {"ok": False, "error": "character_mismatch"}

    current = hp_values_from_shape(shape)
    if current is None:
        ficha = options.get("dndchanFicha")
        if not isinstance(ficha, dict):
            return {"ok": False, "error": "hp_not_found"}
        try:
            current = (
                int(ficha.get("vidaAtual") or 0),
                int(ficha.get("vidaTotalCalculada") or 0),
                int(ficha.get("vidaTempAtual") or 0),
            )
        except (TypeError, ValueError):
            return {"ok": False, "error": "hp_not_found"}

    vida_atual, vida_max, vida_temp = current
    new_vida, new_temp = apply_hp_adjust(vida_atual, vida_max, vida_temp, kind, int(amount))
    site_synced = await set_shape_hp(shape, new_vida, new_temp)
    return {
        "ok": True,
        "siteSynced": site_synced,
        "vidaAtual": new_vida,
        "vidaTotalCalculada": vida_max,
        "vidaTempAtual": new_temp,
    }
