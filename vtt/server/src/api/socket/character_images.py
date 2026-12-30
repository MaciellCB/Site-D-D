"""Galeria de imagens do personagem dentro do VTT.

Dono do personagem e mestre adicionam, removem e trocam a imagem
ativa no token. Os outros jogadores veem so a imagem ativa no mapa:
a galeria inteira nunca e transmitida para eles.
"""

import hashlib
from typing import Any

from aiohttp import web

from ... import auth
from ...api.socket.constants import GAME_NS
from ...app import app, sio
from ...config import cfg
from ...db.models.asset import Asset
from ...db.models.asset_entry import AssetEntry
from ...db.models.player_room import PlayerRoom
from ...db.models.shape import Shape
from ...db.models.user import User
from ...logs import logger
from ...models.access import is_owner_or_dm
from ...state.game import game_state
from ...storage import get_storage
from ..common.character_gallery import MAX_GALLERY_IMAGES, move_gallery_image, normalize_gallery, validate_image_bytes
from ..common.character_images import (
    broadcast_gallery,
    can_apply_image,
    character_id_of,
    character_shapes,
    gallery_of,
    health_config_of,
    hp_of_shape,
    new_image_id,
    refresh_health_image,
    save_gallery,
    save_health_config,
)
from ..common.health_images import health_band, manual_hold_for, normalize_health_config

# Teto de seguranca quando a configuracao de assets nao limita (0).
FALLBACK_MAX_SINGLE = 25 * 1024 * 1024


def _shape_and_permission(pr: PlayerRoom, raw_data: Any) -> Shape | None:
    if not isinstance(raw_data, dict):
        return None
    shape_id = raw_data.get("shape")
    if not isinstance(shape_id, str) or not shape_id or len(shape_id) > 128:
        return None
    shape = Shape.get_or_none(Shape.uuid == shape_id)
    if shape is None or shape.layer is None:
        return None
    if shape.layer.floor.location.room_id != pr.room_id:
        return None
    if not is_owner_or_dm(shape, pr):
        logger.warning(f"{pr.player.name} tentou mexer na galeria de token que nao e dele")
        return None
    return shape


def _result(shape: Shape, gallery: dict[str, Any]) -> dict[str, Any]:
    return {
        "ok": True,
        "shape": shape.uuid,
        "characterId": character_id_of(shape),
        "gallery": gallery,
        "healthConfig": health_config_of(shape),
    }


@sio.on("Character.Images.Get", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def get_character_images(sid: str, raw_data: Any):
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    return _result(shape, gallery_of(shape))


@sio.on("Character.Images.AddExisting", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def add_existing_character_image(sid: str, raw_data: Any):
    """Adiciona imagem que ja esta na biblioteca de recursos de quem pede."""
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    entry_id = raw_data.get("entryId")
    if isinstance(entry_id, bool) or not isinstance(entry_id, int):
        return {"ok": False, "error": "invalid_request"}
    entry = AssetEntry.get_or_none(id=entry_id)
    if entry is None or entry.asset is None:
        return {"ok": False, "error": "asset_not_found"}
    if not entry.can_be_accessed_by(pr.player, right="all"):
        return {"ok": False, "error": "forbidden"}
    asset = entry.asset
    if asset.kind != "regular":
        return {"ok": False, "error": "not_an_image"}
    storage = get_storage()
    if not await storage.exists(asset.file_hash):
        return {"ok": False, "error": "asset_not_found"}
    data = await storage.retrieve(asset.file_hash)
    nome = f"{entry.name}.{asset.extension}" if asset.extension else entry.name
    validada = validate_image_bytes(data, nome)
    if validada is None:
        return {"ok": False, "error": "not_an_image"}
    _, largura, altura = validada

    shapes = character_shapes(shape)
    gallery = gallery_of(shape)
    if any(image["hash"] == asset.file_hash for image in gallery["images"]):
        return _result(shape, gallery)
    if len(gallery["images"]) >= MAX_GALLERY_IMAGES:
        return {"ok": False, "error": "gallery_full"}
    gallery["images"].append(
        {
            "id": new_image_id(),
            "assetId": asset.id,
            "hash": asset.file_hash,
            "name": entry.name,
            "width": largura,
            "height": altura,
        }
    )
    save_gallery(shapes, gallery)
    await broadcast_gallery(shapes, gallery, shape_changed=False)
    return _result(shape, gallery)


@sio.on("Character.Images.SetActive", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def set_active_character_image(sid: str, raw_data: Any):
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    image_id = raw_data.get("imageId")
    if image_id is not None and not isinstance(image_id, str):
        return {"ok": False, "error": "invalid_request"}
    shapes = character_shapes(shape)
    gallery = gallery_of(shape)
    if image_id is not None and image_id not in {image["id"] for image in gallery["images"]}:
        return {"ok": False, "error": "image_not_found"}
    if image_id is not None and not all(can_apply_image(item) for item in shapes):
        return {"ok": False, "error": "unsupported_token"}
    gallery["activeId"] = image_id
    save_gallery(shapes, gallery)
    # Troca manual com a vida machucada, grave ou zerada segura a
    # escolha ate a vida cruzar outra faixa; ai a automatica volta.
    config = health_config_of(shape)
    hp, max_hp = hp_of_shape(shape)
    config["manualHoldBand"] = manual_hold_for(health_band(hp, max_hp, config), image_id, config)
    save_health_config(shapes, config)
    await refresh_health_image(shape, force=True)
    return _result(shape, gallery)


@sio.on("Character.Images.Remove", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def remove_character_image(sid: str, raw_data: Any):
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    image_id = raw_data.get("imageId")
    if not isinstance(image_id, str):
        return {"ok": False, "error": "invalid_request"}
    shapes = character_shapes(shape)
    gallery = gallery_of(shape)
    if image_id not in {image["id"] for image in gallery["images"]}:
        return {"ok": False, "error": "image_not_found"}
    was_active = gallery["activeId"] == image_id
    gallery["images"] = [image for image in gallery["images"] if image["id"] != image_id]
    if was_active:
        gallery["activeId"] = None
    gallery = normalize_gallery(gallery)
    save_gallery(shapes, gallery)
    # Se a removida era a machucada ou a grave, a configuracao limpa
    # a referencia e a reserva visual assume.
    await refresh_health_image(shape, force=True)
    return _result(shape, gallery)


@sio.on("Character.Images.Move", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def move_character_image(sid: str, raw_data: Any):
    """Reordena a galeria: mesma permissao de dono ou mestre do resto.

    A ordem nova grava em todos os tokens do personagem e volta em
    tempo real para dono e mestre; a imagem ativa nao muda, entao o
    token no mapa nao e retransmitido.
    """
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    gallery = gallery_of(shape)
    moved = move_gallery_image(gallery, raw_data.get("imageId"), raw_data.get("direction"))
    if moved is None:
        direction = raw_data.get("direction")
        if not isinstance(raw_data.get("imageId"), str) or isinstance(direction, bool) or direction not in (-1, 1):
            return {"ok": False, "error": "invalid_request"}
        return {"ok": False, "error": "image_not_found"}
    if [image["id"] for image in moved["images"]] == [image["id"] for image in gallery["images"]]:
        return _result(shape, gallery)
    shapes = character_shapes(shape)
    save_gallery(shapes, moved)
    await broadcast_gallery(shapes, moved, shape_changed=False)
    return _result(shape, moved)


def _permission_for_user(user: User, shape: Shape) -> bool:
    if shape.layer is None:
        return False
    room = shape.layer.floor.location.room
    pr = PlayerRoom.get_or_none(player=user, room=room)
    return pr is not None and is_owner_or_dm(shape, pr)


async def upload_character_images(request: web.Request) -> web.Response:
    """Upload de uma ou varias imagens direto para a galeria.

    Valida os bytes de todas antes de guardar qualquer uma: arquivo
    disfarcado nao entra, e lote com uma imagem ruim nao entra pela
    metade. Limites sao os mesmos dos recursos do VTT.
    """
    try:
        user = await auth.get_authorized_user(request)
    except web.HTTPUnauthorized:
        return web.json_response({"ok": False, "error": "unauthorized"}, status=401)
    shape_id = request.query.get("shape", "")
    shape = Shape.get_or_none(Shape.uuid == shape_id) if shape_id else None
    if shape is None or not _permission_for_user(user, shape):
        return web.json_response({"ok": False, "error": "forbidden"}, status=403)

    config = cfg()
    max_single = config.assets.max_single_asset_size_in_bytes
    if max_single <= 0:
        max_single = FALLBACK_MAX_SINGLE
    max_total = config.assets.max_total_asset_size_in_bytes

    arquivos: list[tuple[str, bytes]] = []
    reader = await request.multipart()
    async for part in reader:
        if part.name != "files" or not part.filename:
            continue
        data = await part.read(decode=False)
        arquivos.append((part.filename, data))
    if not arquivos:
        return web.json_response({"ok": False, "error": "no_files"}, status=400)
    if len(arquivos) > MAX_GALLERY_IMAGES:
        return web.json_response({"ok": False, "error": "too_many_files"}, status=400)

    validados: list[tuple[str, bytes, str, int, int]] = []
    total_novo = 0
    for filename, data in arquivos:
        if len(data) > max_single:
            return web.json_response({"ok": False, "error": "file_too_large", "file": filename}, status=413)
        validada = validate_image_bytes(data, filename)
        if validada is None:
            return web.json_response({"ok": False, "error": "not_an_image", "file": filename}, status=400)
        extensao, largura, altura = validada
        validados.append((filename, data, extensao, largura, altura))
        total_novo += len(data)
    if max_total > 0 and user.get_total_asset_size() + total_novo > max_total:
        return web.json_response({"ok": False, "error": "total_too_large"}, status=413)

    shapes = character_shapes(shape)
    gallery = gallery_of(shape)
    hashes = {image["hash"] for image in gallery["images"]}
    novos = [item for item in validados if hashlib.sha1(item[1]).hexdigest() not in hashes]
    if len(gallery["images"]) + len(novos) > MAX_GALLERY_IMAGES:
        return web.json_response({"ok": False, "error": "gallery_full"}, status=400)

    storage = get_storage()
    root = AssetEntry.get_root_folder(user)
    for filename, data, extensao, largura, altura in novos:
        file_hash = hashlib.sha1(data).hexdigest()
        if not await storage.exists(file_hash):
            await storage.store(file_hash, data)
        asset, created = Asset.get_or_create(
            file_hash=file_hash,
            kind="regular",
            defaults={"extension": extensao, "file_size": len(data)},
        )
        if created:
            await asset.generate_thumbnails()
        nome = filename.rsplit(".", 1)[0].strip()[:80] or "Imagem do personagem"
        # Entrada na biblioteca de quem enviou: mantem o arquivo vivo
        # e conta no limite total, igual a qualquer recurso.
        if not AssetEntry.select().where(
            (AssetEntry.owner == user) & (AssetEntry.asset == asset) & (AssetEntry.parent == root)
        ).exists():
            AssetEntry.create(name=nome, asset=asset, owner=user, parent=root)
        gallery["images"].append(
            {
                "id": new_image_id(),
                "assetId": asset.id,
                "hash": file_hash,
                "name": nome,
                "width": largura,
                "height": altura,
            }
        )
    save_gallery(shapes, gallery)
    await broadcast_gallery(shapes, gallery, shape_changed=False)
    return web.json_response(_result(shape, gallery))


@sio.on("Character.HealthImages.Set", namespace=GAME_NS)
@auth.login_required(app, sio, "game")
async def set_health_images(sid: str, raw_data: Any):
    """Imagens por estado de vida e estilo do caido, dono ou mestre.

    A configuracao acompanha o personagem entre cenas junto da
    galeria. Mexer na configuracao solta a trava manual e reavalia a
    imagem efetiva na hora, para a sala inteira.
    """
    pr: PlayerRoom = game_state.get(sid)
    shape = _shape_and_permission(pr, raw_data)
    if shape is None:
        return {"ok": False, "error": "forbidden"}
    raw_config = raw_data.get("config")
    if not isinstance(raw_config, dict):
        return {"ok": False, "error": "invalid_request"}
    gallery = gallery_of(shape)
    image_ids = {image["id"] for image in gallery["images"]}
    config = normalize_health_config(raw_config)
    for key in ("woundedId", "severeId"):
        if config[key] is not None and config[key] not in image_ids:
            return {"ok": False, "error": "image_not_found"}
    config["manualHoldBand"] = None
    shapes = character_shapes(shape)
    save_health_config(shapes, config)
    await refresh_health_image(shape, force=True)
    return _result(shape, gallery)
