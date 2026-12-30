from typing import cast

from peewee import ForeignKeyField, IntegerField, TextField

from ..base import BaseDbModel
from .room import Room
from .shape import Shape


class DiscordSpeakingMap(BaseDbModel):
    """Ligacao Discord para personagem/token, por sala.

    So o mestre ve e mexe. Um Discord aponta para um alvo por sala
    (indices unicos abaixo); um personagem pode ter varios Discord
    ligados nele. Alvo personagem (id da ficha do site) sobrevive a
    troca de token; alvo token some junto se o token for apagado.

    Linha de pessoa tem discord_user_id e/ou discord_username. Linha
    de cargo tem discord_role_id (e nome de exibicao opcional): quem
    tiver o cargo no Discord pula como aquele personagem, sem mapear
    pessoa por pessoa. Pessoa direta manda antes do cargo. Pessoa com
    varios cargos mapeados usa o primeiro na ordem configurada
    (sort_order, menor primeiro).
    """

    id: int

    room = cast(Room, ForeignKeyField(Room, backref="discord_speaking_maps", on_delete="CASCADE"))
    discord_user_id = cast(str | None, TextField(null=True, default=None))
    discord_username = cast(str | None, TextField(null=True, default=None))
    discord_role_id = cast(str | None, TextField(null=True, default=None))
    discord_role_name = cast(str | None, TextField(null=True, default=None))
    # Cor do cargo vista pela ponte, guardada para o anel de falando.
    discord_role_color = cast(str | None, TextField(null=True, default=None))
    sort_order = cast(int, IntegerField(default=0))
    character_id = cast(str | None, TextField(null=True, default=None))
    shape = cast(
        Shape | None,
        ForeignKeyField(Shape, backref="discord_speaking_maps", on_delete="CASCADE", null=True, default=None),
    )

    class Meta:  # pyright: ignore [reportIncompatibleVariableOverride]
        indexes = (
            (("room", "discord_user_id"), True),
            (("room", "discord_username"), True),
            (("room", "discord_role_id"), True),
        )
