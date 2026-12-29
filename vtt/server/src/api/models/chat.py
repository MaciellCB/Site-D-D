from pydantic import BaseModel


class ApiChatMessage(BaseModel):
    id: str
    author: str
    data: list[str]
    # Sussurro: nome do jogador destinatario. Vazio ou ausente e
    # mensagem publica da sala.
    to: str | None = None


class ApiChatMessageUpdate(BaseModel):
    id: str
    message: str
