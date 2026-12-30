"""Testes dos limiares de vida e do limite de reacao, logica pura.

    python3 vtt/server/tests/test_health_images.py
"""

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]


def load(name, relative):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


health = load("health_images", "vtt/server/src/api/common/health_images.py")
speaking = load("speaking", "vtt/server/src/api/common/speaking.py")


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"ok: {message}")


config = health.normalize_health_config({"woundedId": "machucada", "severeId": "grave"})
check(config["woundedPct"] == 50 and config["severePct"] == 25, "padroes 50 e 25")
check(config["fallenStyle"] == "tombado", "caido padrao tombado de lado")

# Faixas: cruzar para baixo, curar para cima, zero, sem maxima.
check(health.health_band(80, 100, config) == "normal", "acima do limiar e normal")
check(health.health_band(50, 100, config) == "wounded", "50 por cento machuca")
check(health.health_band(25, 100, config) == "severe", "25 por cento e grave")
check(health.health_band(0, 100, config) == "down", "zero e caido")
check(health.health_band(10, 0, config) == "unknown", "sem maxima nao dispara")
check(health.health_band(None, 100, config) == "unknown", "sem vida nao dispara")

check(
    health.effective_health_image("normal", "ativa", config)["imageId"] == "ativa",
    "normal usa a ativa dos numeros",
)
check(
    health.effective_health_image("wounded", "ativa", config)["imageId"] == "machucada",
    "machucado troca",
)
check(
    health.effective_health_image("severe", "ativa", config)["imageId"] == "grave",
    "grave troca",
)
check(
    health.effective_health_image("down", "ativa", config)["imageId"] == "grave",
    "zero usa a grave",
)
sem_grave = health.normalize_health_config({"woundedId": "machucada"})
check(
    health.effective_health_image("down", "ativa", sem_grave)["imageId"] == "machucada",
    "zero sem grave usa a machucada",
)

# Sem imagem escolhida: reserva visual, sem inventar imagem.
sem_imagens = health.normalize_health_config({})
machucado = health.effective_health_image("wounded", "ativa", sem_imagens)
check(machucado["imageId"] == "ativa" and machucado["fallback"], "sem imagem usa reserva")
grave = health.effective_health_image("severe", "ativa", sem_imagens)
check(grave["fallback"] and grave["desaturate"], "grave sem imagem dessatura")
check(
    health.effective_health_image("severe", "ativa", config)["desaturate"],
    "dessatura leve no grave mesmo com imagem",
)
desligado = health.normalize_health_config({"enabled": False, "woundedId": "machucada"})
check(
    health.effective_health_image("wounded", "ativa", desligado)
    == {"imageId": "ativa", "fallback": False, "desaturate": False},
    "interruptor desligado mantem a ativa",
)

# Manual segurando ate cruzar outro limiar.
hold = health.manual_hold_for("wounded", "posando", config)
check(hold == "wounded", "manual machucado segura")
segurando = {**config, "manualHoldBand": hold}
check(
    health.effective_health_image("wounded", "posando", segurando)["imageId"] == "posando",
    "escolha manual fica enquanto nao cruza",
)
check(health.hold_after_band_change(segurando, "wounded") == "wounded", "mesma faixa mantem")
check(health.hold_after_band_change(segurando, "severe") is None, "cruzou, automatica volta")
check(health.hold_after_band_change(segurando, "normal") is None, "curou, automatica volta")
check(health.manual_hold_for("wounded", "machucada", config) is None, "escolher a automatica nao trava")
check(health.manual_hold_for("normal", "posando", config) is None, "normal nao trava")

# Normalizacao defensiva.
torto = health.normalize_health_config(
    {"woundedPct": 30, "severePct": 40, "fallenStyle": "inventado", "woundedId": ""}
)
check(torto["severePct"] == 29, "grave sempre abaixo de machucado")
check(torto["fallenStyle"] == "tombado" and torto["woundedId"] is None, "valores tortos caem no padrao")
check(health.normalize_health_config(None) == health.DEFAULT_CONFIG, "sem config vale o padrao")

# Estado publico nao carrega a configuracao privada.
state = health.public_health_state(
    "severe", health.effective_health_image("severe", "ativa", config), config
)
check(state["band"] == "severe" and state["fallenStyle"] == "tombado", "estado publico da faixa")
check("woundedId" not in state and "severePct" not in state, "config privada nao vaza")

# Reacoes da roda e limite contra spam no servidor.
check(len(speaking.REACTION_KINDS) == 8, "oito reacoes na roda")
limiter = speaking.ReactionRateLimiter()
check(limiter.allow("sala:pedro:token", 0.0), "primeira reacao passa")
check(not limiter.allow("sala:pedro:token", 0.4), "spam segurado")
check(limiter.allow("sala:pedro:outro", 0.4), "outro token nao trava")
check(limiter.allow("sala:pedro:token", 0.9), "depois do intervalo passa")

print("todos os testes de limiar de vida passaram")
