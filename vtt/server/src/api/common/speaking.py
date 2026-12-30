"""Logica pura do "personagem pulando ao falar" via Discord.

Sem banco, sem aiohttp, sem socket: so validacao e estado efemero.
Assim da para testar sem Discord real e sem subir o servidor.

Contrato da ponte (bot que escuta a voz no Discord):

    POST /api/discord-speaking
    Headers:
        Content-Type: application/json
        X-Bridge-Secret: <segredo>     (ou Authorization: Bearer <segredo>)
    Corpo JSON:
        {
            "room": "criador/nome-da-sala",
            "discordUserId": "123456789012345678",
            "discordUsername": "pedro.mestre",   (opcional)
            "discordRoleIds": ["234567890123456789"],  (opcional, cargos)
            "discordRoleColors": {"234567890123456789": "#a855f7"},  (opcional)
            "speaking": true
        }

    - "room" e o caminho da sala, o mesmo de /game/<criador>/<sala>.
    - Precisa de discordUserId ou discordUsername (o ID manda).
    - discordRoleIds traz os cargos da pessoa no servidor, so IDs.
      Resolucao: mapeamento direto da pessoa manda primeiro; sem ele,
      vale o cargo mapeado, na ordem configurada pelo mestre.
    - speaking=true ao comecar a falar e REPETIDO a cada ~2 segundos
      enquanto a pessoa fala (heartbeat). Sem heartbeat, o falando
      expira sozinho em SPEAKING_TTL_SECONDS, mesmo sem o "parou".
    - speaking=false ao parar.
    - Sucesso: 200 {"ok": true}. Qualquer falha (segredo errado, sala
      errada, sem mapeamento, corpo invalido, ponte desligada):
      404 {"ok": false}, sem dizer o que falhou.
    - O segredo vem da variavel de ambiente DISCORD_BRIDGE_SECRET do
      servidor do VTT. Sem ela, o endpoint fica desligado. O segredo
      nunca entra no repositorio.
"""

import hmac
import re
from dataclasses import dataclass

BRIDGE_SECRET_ENV = "DISCORD_BRIDGE_SECRET"
SPEAKING_TTL_SECONDS = 5.0
SPEAKING_TTL_MS = int(SPEAKING_TTL_SECONDS * 1000)
REACTION_TTL_MS = 2600
REACTION_KINDS = (
    "exclamation",
    "heart",
    "question",
    "skull",
    "sleep",
    "star",
    "laugh",
    "anger",
)
REACTION_MIN_INTERVAL_SECONDS = 0.8


class ReactionRateLimiter:
    """Limite simples contra spam de reacao: uma a cada intervalo."""

    def __init__(self, min_interval: float = REACTION_MIN_INTERVAL_SECONDS):
        self.min_interval = min_interval
        self._last: dict[str, float] = {}

    def allow(self, key: str, now: float) -> bool:
        previous = self._last.get(key)
        if previous is not None and now - previous < self.min_interval:
            return False
        self._last[key] = now
        return True

_DISCORD_ID_RE = re.compile(r"^\d{5,25}$")
# Nome de usuario atual do Discord: minusculas, numeros, ponto e
# sublinhado, 2 a 32 caracteres. Aceita tambem o formato antigo com
# discriminador (nome#1234) para mapeamento manual nao travar.
_USERNAME_RE = re.compile(r"^[a-z0-9._]{2,32}(#\d{4})?$")


def normalize_discord_user_id(value: object) -> str | None:
    """ID do Discord como texto de digitos, ou None se invalido/ausente."""
    if isinstance(value, int) and not isinstance(value, bool):
        value = str(value)
    if not isinstance(value, str):
        return None
    value = value.strip()
    if value == "":
        return None
    return value if _DISCORD_ID_RE.match(value) else None


def normalize_discord_username(value: object) -> str | None:
    """Nome de usuario normalizado (minusculas, sem @), ou None."""
    if not isinstance(value, str):
        return None
    value = value.strip().lstrip("@").lower()
    if value == "":
        return None
    return value if _USERNAME_RE.match(value) else None


_ROLE_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
MAX_ROLE_IDS = 50


def normalize_discord_role_id(value: object) -> str | None:
    """ID de cargo do Discord: mesmo formato de ID de usuario."""
    return normalize_discord_user_id(value)


def normalize_role_ids(value: object) -> tuple[str, ...] | None:
    """Lista de cargos validada e sem repetidos, ou None se invalida.

    Ausente (None) vira lista vazia. Presente mas torta rejeita tudo,
    igual aos outros campos, para a ponte nao achar que funcionou.
    """
    if value is None:
        return ()
    if not isinstance(value, list) or len(value) > MAX_ROLE_IDS:
        return None
    seen: list[str] = []
    for item in value:
        role_id = normalize_discord_role_id(item)
        if role_id is None:
            return None
        if role_id not in seen:
            seen.append(role_id)
    return tuple(seen)


def normalize_role_colors(value: object, role_ids: tuple[str, ...]) -> dict[str, str] | None:
    """Cor de cargo opcional, so para cargo que veio na lista."""
    if value is None:
        return {}
    if not isinstance(value, dict) or len(value) > MAX_ROLE_IDS:
        return None
    colors: dict[str, str] = {}
    for raw_id, raw_color in value.items():
        role_id = normalize_discord_role_id(raw_id)
        if role_id is None or role_id not in role_ids:
            return None
        if not isinstance(raw_color, str) or not _ROLE_COLOR_RE.match(raw_color.strip()):
            return None
        colors[role_id] = raw_color.strip().lower()
    return colors


def secret_matches(provided: str | None, expected: str | None) -> bool:
    """Comparacao em tempo constante. Sem segredo configurado, nunca casa."""
    if not expected or not provided:
        return False
    return hmac.compare_digest(provided, expected)


def extract_secret(headers: dict) -> str | None:
    """Le o segredo de X-Bridge-Secret ou Authorization: Bearer."""
    direct = headers.get("X-Bridge-Secret")
    if isinstance(direct, str) and direct.strip() != "":
        return direct.strip()
    auth = headers.get("Authorization")
    if isinstance(auth, str) and auth.startswith("Bearer "):
        token = auth[len("Bearer ") :].strip()
        return token or None
    return None


@dataclass(frozen=True)
class BridgeEvent:
    room_path: str
    discord_user_id: str | None
    discord_username: str | None
    speaking: bool
    discord_role_ids: tuple[str, ...] = ()
    discord_role_colors: dict[str, str] | None = None


def parse_bridge_event(payload: object) -> BridgeEvent | None:
    """Valida o corpo da ponte. Qualquer problema vira None (generico)."""
    if not isinstance(payload, dict):
        return None
    room = payload.get("room")
    if not isinstance(room, str):
        return None
    room = room.strip().strip("/")
    creator, sep, name = room.partition("/")
    if sep == "" or creator.strip() == "" or name.strip() == "" or "/" in name:
        return None
    speaking = payload.get("speaking")
    if not isinstance(speaking, bool):
        return None
    raw_id = payload.get("discordUserId")
    raw_username = payload.get("discordUsername")
    user_id = normalize_discord_user_id(raw_id)
    username = normalize_discord_username(raw_username)
    # Campo presente mas invalido nao vira "ausente": rejeita tudo,
    # para a ponte nao achar que funcionou com dado torto.
    if raw_id not in (None, "") and user_id is None:
        return None
    if raw_username not in (None, "") and username is None:
        return None
    if user_id is None and username is None:
        return None
    role_ids = normalize_role_ids(payload.get("discordRoleIds"))
    if role_ids is None:
        return None
    role_colors = normalize_role_colors(payload.get("discordRoleColors"), role_ids)
    if role_colors is None:
        return None
    return BridgeEvent(
        room_path=f"{creator.strip()}/{name.strip()}",
        discord_user_id=user_id,
        discord_username=username,
        speaking=speaking,
        discord_role_ids=role_ids,
        discord_role_colors=role_colors,
    )


@dataclass(frozen=True)
class Resolution:
    """Resultado da resolucao pessoa/cargo. mapping e o escolhido."""

    mapping: object | None
    via_role: bool
    # Cargos mapeados que casaram, na ordem configurada. Mais de um
    # com alvos diferentes e conflito para avisar o mestre.
    matched_role_mappings: tuple = ()


def _target_key(mapping: object) -> tuple:
    return (getattr(mapping, "character_id", None), getattr(mapping, "shape_id", None))


def resolve_speaking_mapping(direct, role_mappings_in_order, role_ids) -> Resolution:
    """Pessoa direta manda primeiro; senao, primeiro cargo mapeado.

    role_mappings_in_order ja vem na ordem configurada pelo mestre.
    """
    if direct is not None:
        return Resolution(mapping=direct, via_role=False)
    wanted = set(role_ids or ())
    matched = tuple(
        m for m in role_mappings_in_order if getattr(m, "discord_role_id", None) in wanted
    )
    if not matched:
        return Resolution(mapping=None, via_role=False)
    return Resolution(mapping=matched[0], via_role=True, matched_role_mappings=matched)


def has_role_conflict(resolution: Resolution) -> bool:
    """Varios cargos mapeados apontando para alvos diferentes."""
    targets = {_target_key(m) for m in resolution.matched_role_mappings}
    return len(targets) > 1


class SpeakingSourceTracker:
    """Tokens pulando por fonte (sala, pessoa do Discord).

    Trocar de cargo no meio da fala troca o personagem: o token
    anterior precisa parar, nao ficar pulando ate expirar.
    """

    def __init__(self):
        self._by_source: dict[tuple[int, str], set[str]] = {}

    def update(self, room_id: int, source: str, shape_uuids, speaking: bool):
        """Devolve (ligar, desligar) para este evento."""
        key = (room_id, source)
        previous = self._by_source.get(key, set())
        if not speaking:
            self._by_source.pop(key, None)
            return [], sorted(previous | set(shape_uuids))
        current = set(shape_uuids)
        self._by_source[key] = current
        return sorted(current), sorted(previous - current)


@dataclass(frozen=True)
class MappingInput:
    discord_user_id: str | None
    discord_username: str | None
    character_id: str | None
    shape_uuid: str | None
    discord_role_id: str | None = None
    discord_role_name: str | None = None


def parse_mapping_input(payload: object) -> tuple[MappingInput | None, str | None]:
    """Valida o cadastro do mestre. Devolve (entrada, erro) com erro nomeado,
    porque aqui quem chama e o mestre logado, nao a ponte."""
    if not isinstance(payload, dict):
        return None, "invalid_request"
    raw_id = payload.get("discordUserId")
    raw_username = payload.get("discordUsername")
    user_id = normalize_discord_user_id(raw_id)
    username = normalize_discord_username(raw_username)
    if raw_id not in (None, "") and user_id is None:
        return None, "invalid_discord_id"
    if raw_username not in (None, "") and username is None:
        return None, "invalid_username"
    raw_role_id = payload.get("discordRoleId")
    role_id = normalize_discord_role_id(raw_role_id)
    if raw_role_id not in (None, "") and role_id is None:
        return None, "invalid_discord_role_id"
    role_name = payload.get("discordRoleName")
    if role_name is not None:
        if not isinstance(role_name, str) or len(role_name.strip()) > 64:
            return None, "invalid_request"
        role_name = role_name.strip() or None
    # Ou pessoa, ou cargo: os dois juntos confundem a prioridade.
    if role_id is not None and (user_id is not None or username is not None):
        return None, "invalid_request"
    if user_id is None and username is None and role_id is None:
        return None, "invalid_request"

    character_id = payload.get("characterId")
    shape_uuid = payload.get("shape")
    if character_id is not None:
        if not isinstance(character_id, str) or character_id.strip() == "" or len(character_id) > 64:
            return None, "invalid_request"
        character_id = character_id.strip()
    if shape_uuid is not None:
        if not isinstance(shape_uuid, str) or shape_uuid.strip() == "" or len(shape_uuid) > 128:
            return None, "invalid_request"
        shape_uuid = shape_uuid.strip()
    # Um alvo so: personagem da ficha ou token especifico.
    if (character_id is None) == (shape_uuid is None):
        return None, "invalid_request"
    return (
        MappingInput(
            discord_user_id=user_id,
            discord_username=username,
            character_id=character_id,
            shape_uuid=shape_uuid,
            discord_role_id=role_id,
            discord_role_name=role_name,
        ),
        None,
    )


class SpeakingState:
    """Estado efemero falando por (sala, token), com expiracao.

    Nada e gravado: reiniciou o servidor, ninguem esta falando.
    A geracao separa um heartbeat do seguinte, para o temporizador
    de expiracao antigo nao desligar um falando renovado.
    """

    def __init__(self, ttl_seconds: float = SPEAKING_TTL_SECONDS):
        self.ttl = ttl_seconds
        self._entries: dict[tuple[int, str], tuple[float, int]] = {}
        self._generation = 0

    def set_speaking(self, room_id: int, shape_uuid: str, speaking: bool, now: float) -> int | None:
        """Liga/renova ou desliga. Devolve a geracao ao ligar, None ao desligar."""
        key = (room_id, shape_uuid)
        if not speaking:
            self._entries.pop(key, None)
            return None
        self._generation += 1
        self._entries[key] = (now + self.ttl, self._generation)
        return self._generation

    def is_speaking(self, room_id: int, shape_uuid: str, now: float) -> bool:
        entry = self._entries.get((room_id, shape_uuid))
        return entry is not None and now < entry[0]

    def expire(self, room_id: int, shape_uuid: str, generation: int, now: float) -> bool:
        """Expira se esta geracao venceu sem heartbeat. True se desligou agora."""
        key = (room_id, shape_uuid)
        entry = self._entries.get(key)
        if entry is None or entry[1] != generation or now < entry[0]:
            return False
        del self._entries[key]
        return True

    def clear_room(self, room_id: int) -> None:
        self._entries = {k: v for k, v in self._entries.items() if k[0] != room_id}


@dataclass(frozen=True)
class DmIdentityInput:
    discord_user_id: str | None
    discord_username: str | None
    initiative_suggestion: bool


def parse_dm_identity_input(payload: object) -> tuple[DmIdentityInput | None, str | None]:
    """Cadastro do Discord do mestre. ID ou nome, e o interruptor da
    sugestao pela iniciativa."""
    if not isinstance(payload, dict):
        return None, "invalid_request"
    raw_id = payload.get("discordUserId")
    raw_username = payload.get("discordUsername")
    user_id = normalize_discord_user_id(raw_id)
    username = normalize_discord_username(raw_username)
    if raw_id not in (None, "") and user_id is None:
        return None, "invalid_discord_id"
    if raw_username not in (None, "") and username is None:
        return None, "invalid_username"
    if user_id is None and username is None:
        return None, "invalid_request"
    suggestion = payload.get("initiativeSuggestion", True)
    if not isinstance(suggestion, bool):
        return None, "invalid_request"
    return DmIdentityInput(user_id, username, suggestion), None


def is_dm_identity(dm_user_id, dm_username, event_user_id, event_username) -> bool:
    """A fala e do mestre? ID manda; nome so vale sem ID cadastrado
    ou sem ID no evento."""
    if dm_user_id and event_user_id:
        return dm_user_id == event_user_id
    if dm_username and event_username:
        return dm_username == event_username
    return False


def resolve_dm_target(hold, pin, initiative, initiative_enabled):
    """Prioridade do mestre falando como NPC.

    Segurar manda sobre o fixado, fixado manda sobre a sugestao da
    iniciativa, e qualquer um deles manda sobre cargo e mapeamento
    direto do mestre. Sem nenhum, None: vale cargo ou direto.
    """
    if hold:
        return hold
    if pin:
        return pin
    if initiative_enabled and initiative:
        return initiative
    return None


class SpeakingAsState:
    """Token falando-como do mestre, efemero por sala.

    Pin e o fixado, hold e o segurado temporario, initiative e a
    sugestao da vez. Nada gravado: reiniciou, limpou. Token removido
    ou fora da sala limpa o que apontava para ele.
    """

    def __init__(self):
        self._rooms: dict[int, dict[str, str | None]] = {}

    def _room(self, room_id: int) -> dict[str, str | None]:
        return self._rooms.setdefault(
            room_id, {"pin": None, "hold": None, "initiative": None}
        )

    def set_pin(self, room_id: int, shape_uuid: str | None) -> None:
        self._room(room_id)["pin"] = shape_uuid

    def set_hold(self, room_id: int, shape_uuid: str | None) -> None:
        self._room(room_id)["hold"] = shape_uuid

    def set_initiative(self, room_id: int, shape_uuid: str | None) -> None:
        self._room(room_id)["initiative"] = shape_uuid

    def get(self, room_id: int) -> dict[str, str | None]:
        return dict(self._room(room_id))

    def target(self, room_id: int, initiative_enabled: bool) -> str | None:
        state = self._room(room_id)
        return resolve_dm_target(
            state["hold"], state["pin"], state["initiative"], initiative_enabled
        )

    def clear_shape(self, room_id: int, shape_uuid: str) -> None:
        state = self._room(room_id)
        for key in state:
            if state[key] == shape_uuid:
                state[key] = None

    def clear_room(self, room_id: int) -> None:
        self._rooms.pop(room_id, None)
