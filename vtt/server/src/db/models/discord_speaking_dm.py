from typing import cast

from peewee import BooleanField, ForeignKeyField, TextField

from ..base import BaseDbModel
from .room import Room


class DiscordSpeakingDm(BaseDbModel):
    """Discord do mestre, por sala, para ele falar como NPC.

    So o mestre ve e mexe. Com a identidade cadastrada, a fala dele
    no Discord pode ir para o token fixado ou segurado (falando
    como), mandando sobre cargo e mapeamento direto dele. O token
    fixado em si e efemero e nao mora aqui.
    """

    id: int

    room = cast(Room, ForeignKeyField(Room, backref="discord_speaking_dm", on_delete="CASCADE", unique=True))
    discord_user_id = cast(str | None, TextField(null=True, default=None))
    discord_username = cast(str | None, TextField(null=True, default=None))
    # Sugestao pela iniciativa: vez de NPC sem nada fixado recebe a
    # fala do mestre. Interruptor do mestre, padrao ligado.
    initiative_suggestion = cast(bool, BooleanField(default=True))
