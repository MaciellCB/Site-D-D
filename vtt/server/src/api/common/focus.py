"""Logica pura do foco do mestre.

Sem banco, sem aiohttp, sem socket: so validacao, estado da sala e
limite contra spam. Assim da para testar sem subir o servidor.

Contrato (socket do jogo):
    Focus.State.Request {} -> {ok, enabled}
        Qualquer jogador pergunta se o foco em quem fala esta ligado
        na sala, ao entrar ou reconectar.
    Focus.Speaker.Set {enabled: bool} -> {ok, enabled}
        So o mestre liga ou desliga para a sala. O servidor distribui
        Focus.Speaker.Set {enabled} para a sala toda.
    Focus.Point {x, y, floor} -> {ok}
        So o mestre puxa a atencao para um ponto do mapa. O servidor
        distribui Focus.Point.Set {x, y, floor, locationId, ttlMs}
        para a cena atual do mestre. Nenhum token muda de posicao.

O estado e da sala e efemero: reiniciou o servidor, o foco em quem
fala volta desligado. Nada e gravado no banco.
"""

import math
from dataclasses import dataclass

FOCUS_POINT_TTL_MS = 4000
# Um ponto de foco a cada intervalo, por mestre e sala: suficiente
# para apontar de novo, sem virar metralhadora de camera.
FOCUS_POINT_MIN_INTERVAL_SECONDS = 1.5
# Coordenada absurda nao entra: mapa nenhum tem um bilhao de pixels.
FOCUS_MAX_COORDINATE = 1_000_000_000
FOCUS_MAX_FLOOR_NAME = 200


def focus_permission_error(is_dm: bool) -> str | None:
    """So o mestre dispara foco. Jogador comum recebe forbidden."""
    return None if is_dm else "forbidden"


class FocusRoomState:
    """Foco em quem fala ligado ou desligado, por sala."""

    def __init__(self):
        self._enabled: dict[int, bool] = {}

    def is_enabled(self, room_id: int) -> bool:
        return self._enabled.get(room_id, False)

    def set_enabled(self, room_id: int, enabled: bool) -> bool:
        self._enabled[room_id] = enabled
        return enabled

    def clear_room(self, room_id: int) -> None:
        self._enabled.pop(room_id, None)


class FocusRateLimiter:
    """Limite simples contra spam de ponto de foco."""

    def __init__(self, min_interval: float = FOCUS_POINT_MIN_INTERVAL_SECONDS):
        self.min_interval = min_interval
        self._last: dict[str, float] = {}

    def allow(self, key: str, now: float) -> bool:
        previous = self._last.get(key)
        if previous is not None and now - previous < self.min_interval:
            return False
        self._last[key] = now
        return True


def parse_speaker_focus_toggle(raw_data: object) -> bool | None:
    """{enabled: bool} estrito. Qualquer outra coisa vira None."""
    if not isinstance(raw_data, dict):
        return None
    enabled = raw_data.get("enabled")
    return enabled if isinstance(enabled, bool) else None


@dataclass(frozen=True)
class FocusPoint:
    x: float
    y: float
    floor: str | None


def _valid_coordinate(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    if not math.isfinite(number) or abs(number) > FOCUS_MAX_COORDINATE:
        return None
    return number


def parse_focus_point(raw_data: object) -> FocusPoint | None:
    """Ponto do mapa validado, ou None para pedido invalido."""
    if not isinstance(raw_data, dict):
        return None
    x = _valid_coordinate(raw_data.get("x"))
    y = _valid_coordinate(raw_data.get("y"))
    if x is None or y is None:
        return None
    floor = raw_data.get("floor")
    if floor is not None:
        if not isinstance(floor, str) or len(floor) > FOCUS_MAX_FLOOR_NAME:
            return None
        floor = floor.strip() or None
    return FocusPoint(x=x, y=y, floor=floor)
