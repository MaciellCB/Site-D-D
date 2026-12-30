"""Testes do foco do mestre: permissao, validacao, estado e spam.

Roda sem aiohttp, sem banco e sem socket real: importa so as funcoes
puras de src/api/common/focus.py. O handler em api/socket/focus.py e
fino e usa exatamente estas pecas: papel do jogador, parse do pedido,
estado da sala e limitador.

    python3 vtt/server/tests/test_focus.py
"""

import importlib.util
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location(
    "focus", ROOT / "vtt/server/src/api/common/focus.py"
)
focus = importlib.util.module_from_spec(spec)
spec.loader.exec_module(focus)


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"ok: {message}")


# Permissao: so mestre liga o foco na fala e dispara ponto de foco.
check(focus.focus_permission_error(True) is None, "mestre pode focar")
check(focus.focus_permission_error(False) == "forbidden", "jogador comum nao foca")

# Estado da sala: desligado por padrao, por sala, sem vazar entre salas.
state = focus.FocusRoomState()
check(state.is_enabled(1) is False, "foco na fala comeca desligado")
state.set_enabled(1, True)
check(state.is_enabled(1) is True, "mestre ligou na sala 1")
check(state.is_enabled(2) is False, "sala 2 continua desligada")
state.set_enabled(1, False)
check(state.is_enabled(1) is False, "mestre desligou")
state.set_enabled(1, True)
state.clear_room(1)
check(state.is_enabled(1) is False, "limpar a sala desliga")

# Liga e desliga: so bool estrito entra.
check(focus.parse_speaker_focus_toggle({"enabled": True}) is True, "ligar valido")
check(focus.parse_speaker_focus_toggle({"enabled": False}) is False, "desligar valido")
for payload in [None, "sim", {}, {"enabled": "sim"}, {"enabled": 1}, {"enabled": None}]:
    check(focus.parse_speaker_focus_toggle(payload) is None, f"toggle invalido: {payload!r:.40}")

# Ponto de foco valido, com e sem andar.
point = focus.parse_focus_point({"x": 120.5, "y": -40, "floor": "Terreo"})
check(point is not None and point.x == 120.5 and point.y == -40, "ponto valido")
check(point.floor == "Terreo", "andar do ponto")
point = focus.parse_focus_point({"x": 0, "y": 0, "floor": None})
check(point is not None and point.floor is None, "ponto sem andar")
point = focus.parse_focus_point({"x": 0, "y": 0})
check(point is not None and point.floor is None, "ponto sem campo de andar")

# Ponto invalido nao vira camera puxada para lugar errado.
invalidos = [
    None,
    "texto",
    {},
    {"x": 10},
    {"y": 10},
    {"x": "10", "y": 10},
    {"x": True, "y": 10},
    {"x": math.inf, "y": 10},
    {"x": math.nan, "y": 10},
    {"x": 10**12, "y": 10},
    {"x": 10, "y": 10, "floor": 3},
    {"x": 10, "y": 10, "floor": "a" * 201},
]
for payload in invalidos:
    check(focus.parse_focus_point(payload) is None, f"ponto invalido: {payload!r:.50}")

# Limite contra spam: um ponto por intervalo, por chave.
limiter = focus.FocusRateLimiter(min_interval=1.5)
check(limiter.allow("sala:mestre", 100.0), "primeiro ponto passa")
check(not limiter.allow("sala:mestre", 100.5), "segundo ponto rapido demais barra")
check(not limiter.allow("sala:mestre", 101.4), "ainda dentro do intervalo barra")
check(limiter.allow("sala:mestre", 101.5), "passou o intervalo, passa")
check(limiter.allow("outra:mestre", 101.6), "outra sala nao herda o limite")
check(focus.FOCUS_POINT_MIN_INTERVAL_SECONDS == 1.5, "intervalo padrao documentado")
check(focus.FOCUS_POINT_TTL_MS == 4000, "anel fica 4 segundos")

print("todos os testes do foco passaram")
