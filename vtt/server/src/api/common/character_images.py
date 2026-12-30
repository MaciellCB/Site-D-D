"""Galeria de imagens do personagem, escolhida dentro do VTT.

A galeria mora nas opcoes privadas de todos os tokens carimbados com
o mesmo character_id, replicada: token do personagem em outra cena
enxerga a mesma galeria e a mesma imagem ativa. Quem nao e dono nem
mestre nao recebe a galeria (transform_shape tira a chave), so ve a
imagem ativa no mapa, como qualquer token.

Nada aqui e automatico a partir da ficha: imagem entra porque alguem
adicionou na galeria e vira ativa porque alguem escolheu. A imagem
entra como ela e, sem corte circular e sem borda imposta.
"""

import io
import json
import re
from typing import Any
from uuid import uuid4

from peewee import fn

from ...db.db import db
from ...db.models.asset import Asset
from ...db.models.asset_rect import AssetRect
from ...db.models.circular_token import CircularToken
from ...db.models.shape import Shape
from ...db.models.tracker import Tracker
from ...models.access import is_owner_or_dm
from ...state.game import game_state
from ...transform.to_api.shape import transform_shape
from .character_gallery import GALLERY_KEY, normalize_gallery, validate_image_bytes  # noqa: F401
from .health_images import (
    HEALTH_CONFIG_KEY,
    HEALTH_STATE_KEY,
    effective_health_image,
    health_band,
    hold_after_band_change,
    normalize_health_config,
    public_health_state,
)
from ..helpers import _send_game
from ..models.shape import ApiShapeWithLayer

def new_image_id() -> str:
    return uuid4().hex[:16]


def shape_options(shape: Shape) -> dict[str, Any]:
    try:
        return shape.get_options()
    except (TypeError, ValueError):
        return {}


def character_id_of(shape: Shape) -> str | None:
    character_id = shape_options(shape).get("dndchanCharacterId")
    return character_id if isinstance(character_id, str) and character_id.strip() else None


def stamped_shapes(character_id: str) -> list[Shape]:
    needle = json.dumps(character_id)
    candidates = Shape.select().where(fn.INSTR(Shape.options, needle) > 0)
    return [shape for shape in candidates if shape_options(shape).get("dndchanCharacterId") == character_id]


def character_shapes(shape: Shape) -> list[Shape]:
    """Todos os tokens deste personagem; sem vinculo, so este token."""
    character_id = character_id_of(shape)
    if character_id is None:
        return [shape]
    shapes = stamped_shapes(character_id)
    if all(item.uuid != shape.uuid for item in shapes):
        shapes.append(shape)
    return shapes


def gallery_of(shape: Shape) -> dict[str, Any]:
    """Galeria do personagem, de qualquer token carimbado que a tenha."""
    for item in character_shapes(shape):
        gallery = normalize_gallery(shape_options(item).get(GALLERY_KEY))
        if gallery["images"]:
            return gallery
    return normalize_gallery(shape_options(shape).get(GALLERY_KEY))


def save_gallery(shapes: list[Shape], gallery: dict[str, Any]) -> None:
    for shape in shapes:
        options = shape_options(shape)
        options[GALLERY_KEY] = gallery
        shape.set_options(options)
        shape.save()


def health_config_of(shape: Shape) -> dict[str, Any]:
    """Configuracao das imagens por vida, de qualquer token do personagem."""
    for item in character_shapes(shape):
        raw = shape_options(item).get(HEALTH_CONFIG_KEY)
        if isinstance(raw, dict) and raw:
            return normalize_health_config(raw)
    return normalize_health_config(shape_options(shape).get(HEALTH_CONFIG_KEY))


def save_health_config(shapes: list[Shape], config: dict[str, Any]) -> None:
    """Replica a configuracao em todos os tokens, igual a galeria."""
    for shape in shapes:
        options = shape_options(shape)
        options[HEALTH_CONFIG_KEY] = config
        shape.set_options(options)
        shape.save()


_HP_NAME_RE = re.compile(r"\b(hp|vida|pv|health)\b", re.IGNORECASE)


def hp_of_shape(shape: Shape) -> tuple[Any, Any]:
    """(vida atual, vida maxima) do token, sem temporario.

    Token com ficha usa o tracker HP que a ficha sincroniza; token
    sem ficha usa a barra de vida dele quando houver. Sem tracker,
    cai para o resumo da ficha. Sem maxima conhecida, devolve None
    na maxima e nenhum limiar dispara.
    """
    trackers = list(Tracker.select().where(Tracker.shape == shape))
    hp_tracker = next((t for t in trackers if t.name == "HP"), None)
    if hp_tracker is None:
        hp_tracker = next(
            (
                t
                for t in trackers
                if "temp" not in t.name.lower() and _HP_NAME_RE.search(t.name)
            ),
            None,
        )
    if hp_tracker is not None:
        return hp_tracker.value, hp_tracker.maxvalue
    ficha = shape_options(shape).get("dndchanFicha")
    if isinstance(ficha, dict):
        return ficha.get("vidaAtual"), ficha.get("vidaTotalCalculada")
    return None, None


def _center(shape: Shape) -> tuple[float, float]:
    centro = shape.center
    return float(centro.x), float(centro.y)


def _set_center(shape: Shape, centro: tuple[float, float]) -> None:
    if shape.type_ == "assetrect":
        subtype = shape.subtype
        shape.x = centro[0] - subtype.width / 2
        shape.y = centro[1] - subtype.height / 2
    else:
        shape.x, shape.y = centro


def _footprint_width(shape: Shape) -> float | None:
    subtype = shape.subtype
    if shape.type_ == "assetrect" or hasattr(subtype, "width"):
        width = getattr(subtype, "width", None)
        return float(width) if width else None
    if shape.type_ in ("circulartoken", "circle"):
        return float(subtype.radius) * 2
    return None


def can_apply_image(shape: Shape) -> bool:
    return _footprint_width(shape) is not None


def apply_active_image(
    shape: Shape, gallery: dict[str, Any], image_id: Any = ...
) -> bool:
    """Aplica a imagem ativa escolhida, ou volta para token de texto.

    Com image_id, aplica aquela imagem da galeria (a efetiva do
    limiar de vida) sem mudar a ativa guardada. Proporcao preservada
    a partir da largura atual do token; tamanho continua ajustavel
    pelo usuario como qualquer shape. Devolve False se o tipo do
    token nao aceita imagem.
    """
    wanted = gallery["activeId"] if image_id is ... else image_id
    active = next((image for image in gallery["images"] if image["id"] == wanted), None)
    centro = _center(shape)
    if active is None:
        if shape.type_ != "assetrect":
            return True
        subtype = shape.subtype
        radius = max(float(subtype.width), float(subtype.height)) / 2
        with db.atomic():
            subtype.delete_instance()
            shape.type_ = "circulartoken"
            shape.save()
            CircularToken.create(
                shape=shape,
                radius=radius,
                viewing_angle=None,
                text=shape.name or "",
                font="Arial",
            )
        _set_center(shape, centro)
        shape.save()
        return True

    asset = Asset.get_or_none(Asset.id == active["assetId"])
    if asset is None or asset.file_hash != active["hash"]:
        return False
    width = _footprint_width(shape)
    if width is None:
        return False
    img_w = active["width"] if active["width"] > 0 else 1
    img_h = active["height"] if active["height"] > 0 else 1
    height = width * img_h / img_w
    if shape.type_ == "assetrect":
        subtype = shape.subtype
        subtype.asset = asset
        subtype.width = width
        subtype.height = height
        subtype.save()
    else:
        with db.atomic():
            shape.subtype.delete_instance()
            shape.type_ = "assetrect"
            shape.save()
            AssetRect.create(shape=shape, asset=asset, width=width, height=height)
    _set_center(shape, centro)
    shape.save()
    return True


async def broadcast_gallery(
    shapes: list[Shape],
    gallery: dict[str, Any],
    *,
    shape_changed: bool,
    health_config: dict[str, Any] | None = None,
) -> None:
    """Galeria so para dono e mestre; token novo para a sala inteira."""
    for shape in shapes:
        if shape.layer is None:
            continue
        room = shape.layer.floor.location.room
        character_id = character_id_of(shape)
        for psid, pr in game_state.get_t(room=room):
            if is_owner_or_dm(shape, pr):
                await _send_game(
                    "Character.Images.Sync",
                    {
                        "shape": shape.uuid,
                        "characterId": character_id,
                        "gallery": gallery,
                        "healthConfig": health_config,
                    },
                    room=psid,
                )
            if shape_changed and pr.active_location.id == shape.layer.floor.location.id:
                await _send_game(
                    "Shape.Set",
                    ApiShapeWithLayer(
                        shape=transform_shape(shape, pr),
                        floor=shape.layer.floor.name,
                        layer=shape.layer.name,
                    ),
                    room=psid,
                )


async def refresh_health_image(shape: Shape, *, force: bool = False) -> dict[str, Any]:
    """Reavalia limiar, trava manual e imagem efetiva do personagem.

    Chamado quando a vida muda de verdade, quando a configuracao muda
    e quando a imagem manual troca. Aplica a imagem efetiva em todos
    os tokens do personagem, carimba o estado publico (faixa, reserva,
    estilo do caido) e avisa a sala. Devolve a configuracao vigente.
    """
    shapes = character_shapes(shape)
    gallery = gallery_of(shape)
    config = health_config_of(shape)
    # Imagem removida da galeria nao continua escolhida no limiar.
    image_ids = {image["id"] for image in gallery["images"]}
    for key in ("woundedId", "severeId"):
        if config[key] is not None and config[key] not in image_ids:
            config[key] = None
    hp, max_hp = hp_of_shape(shape)
    band = health_band(hp, max_hp, config)
    config["manualHoldBand"] = hold_after_band_change(config, band)
    effective = effective_health_image(band, gallery["activeId"], config)
    state = public_health_state(band, effective, config)
    save_health_config(shapes, config)
    # Vida mudou dentro da mesma faixa e a imagem efetiva e a mesma:
    # nada para a sala ver de novo, sem retransmitir o token.
    if not force and all(shape_options(item).get(HEALTH_STATE_KEY) == state for item in shapes):
        return config
    for item in shapes:
        options = shape_options(item)
        options[HEALTH_STATE_KEY] = state
        item.set_options(options)
        item.save()
        apply_active_image(item, gallery, effective["imageId"])
    await broadcast_gallery(shapes, gallery, shape_changed=True, health_config=config)
    return config
