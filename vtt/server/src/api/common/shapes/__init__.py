import json

from ....db.db import db
from ....db.models.aura import Aura
from ....db.models.layer import Layer
from ....db.models.shape import Shape
from ....db.models.shape_owner import ShapeOwner
from ....db.models.user import User
from ....db.utils import get_table, reduce_data_to_model
from ....logs import logger
from ...models.shape import ApiShape
from ...socket.shape.utils import create_tracker_from_data


# Opcoes do vinculo com a ficha do site. Token novo (criado, colado ou
# vindo de template) nunca nasce sincronizando HP e anotacoes de um
# jogador: o vinculo so nasce pelo associar do mestre, no servidor.
DNDCHAN_OPTION_KEYS = (
    "dndchanCharacterId",
    "dndchanConditions",
    "dndchanExhaustionLevel",
    "dndchanFicha",
    "dndchanGallery",
    "dndchanHealthImages",
    "dndchanHealthState",
)
HP_TRACKER_NAMES = ("HP", "HP Temp")


def strip_dndchan_link(options_raw: str | None) -> tuple[str | None, bool]:
    """Remove o vinculo com a ficha das opcoes. Retorna (opcoes, tinha_vinculo)."""
    try:
        options = dict(json.loads(options_raw or "[]"))
    except (TypeError, ValueError):
        return options_raw, False
    had_link = any(key in options for key in DNDCHAN_OPTION_KEYS)
    if not had_link:
        return options_raw, False
    for key in DNDCHAN_OPTION_KEYS:
        options.pop(key, None)
    return json.dumps([[key, value] for key, value in options.items()]), True


def create_shape(data: ApiShape, *, layer: Layer | None):
    with db.atomic():
        # Shape itself
        data_dict = data.model_dump()
        cleaned_options, had_link = strip_dndchan_link(data_dict.get("options"))
        if had_link:
            data_dict["options"] = cleaned_options
            # Dono e tracker de HP herdados da copia/template tambem saem:
            # senao a copia nasce do jogador e com a vida da ficha dele.
            data_dict["owners"] = []
            data_dict["trackers"] = [
                tracker for tracker in data_dict["trackers"] if tracker.get("name") not in HP_TRACKER_NAMES
            ]
        if layer:
            index = layer.shapes.count()
        else:
            index = 0
        data_dict["layer"] = layer
        shape = Shape.create(index=index, **reduce_data_to_model(Shape, data_dict))
        # Subshape
        type_table = get_table(shape.type_)
        if type_table is None:
            logger.error("UNKNOWN SHAPE TYPE DETECTED")
            return

        subshape = type_table.create(
            shape=shape,
            **type_table.pre_create(data_dict, reduce_data_to_model(type_table, data_dict)),
        )
        type_table.post_create(subshape, **data_dict)
        # Owners
        for owner in data_dict["owners"]:
            owner_user = User.by_name(owner["user"])
            if owner_user is None:
                continue
            ShapeOwner.create(
                shape=shape,
                user=owner_user,
                edit_access=owner["edit_access"],
                movement_access=owner["movement_access"],
                vision_access=owner["vision_access"],
            )
        # Trackers
        for tracker in data.trackers:
            if had_link and tracker.name in HP_TRACKER_NAMES:
                continue
            create_tracker_from_data(tracker)
        # Auras
        for aura in data.auras:
            Aura.create(**reduce_data_to_model(Aura, aura.model_dump()))

        return shape
