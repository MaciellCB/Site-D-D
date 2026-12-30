"""Imagens por estado de vida e estilo do caido, logica pura.

Sem banco e sem socket: so normalizacao e decisao a partir de vida e
configuracao. A mesma regra vive no cliente em
systems/tokenFx/logic.ts; aqui ela decide a imagem que o servidor
aplica no token para a sala inteira ver o resultado.

A configuracao e privada (so dono e mestre veem e mexem) e acompanha
o personagem entre cenas junto da galeria. O resultado publico
(faixa, reserva visual, estilo do caido) vai carimbado no token.
"""

from typing import Any

HEALTH_CONFIG_KEY = "dndchanHealthImages"
HEALTH_STATE_KEY = "dndchanHealthState"

FALLEN_STYLES = ("tombado", "tombado-cinza", "cinza", "icone")
BANDS = ("unknown", "normal", "wounded", "severe", "down")

DEFAULT_CONFIG: dict[str, Any] = {
    "enabled": True,
    "woundedPct": 50,
    "severePct": 25,
    "woundedId": None,
    "severeId": None,
    "desaturateLow": True,
    "fallenStyle": "tombado",
    "manualHoldBand": None,
}


def _pct(value: Any, fallback: int) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return fallback
    if value != value or value in (float("inf"), float("-inf")):
        return fallback
    return min(99, max(1, round(value)))


def _image_id(value: Any) -> str | None:
    return value if isinstance(value, str) and value else None


def normalize_health_config(raw: Any) -> dict[str, Any]:
    """Configuracao valida a partir do que estiver salvo, sem inventar."""
    if not isinstance(raw, dict):
        return dict(DEFAULT_CONFIG)
    wounded_pct = _pct(raw.get("woundedPct"), DEFAULT_CONFIG["woundedPct"])
    severe_pct = _pct(raw.get("severePct"), DEFAULT_CONFIG["severePct"])
    # Grave sempre abaixo de machucado, senao a faixa machucada some.
    if severe_pct >= wounded_pct:
        severe_pct = max(1, wounded_pct - 1)
    hold = raw.get("manualHoldBand")
    style = raw.get("fallenStyle")
    return {
        "enabled": raw.get("enabled") is not False,
        "woundedPct": wounded_pct,
        "severePct": severe_pct,
        "woundedId": _image_id(raw.get("woundedId")),
        "severeId": _image_id(raw.get("severeId")),
        "desaturateLow": raw.get("desaturateLow") is not False,
        "fallenStyle": style if style in FALLEN_STYLES else "tombado",
        "manualHoldBand": hold if hold in ("wounded", "severe", "down") else None,
    }


def health_band(hp: Any, max_hp: Any, config: dict[str, Any]) -> str:
    """Faixa de vida. So atual e maxima: temporaria nem entra aqui.

    Sem maxima conhecida, ou sem vida conhecida, a faixa e
    desconhecida e nada dispara.
    """
    if isinstance(hp, bool) or not isinstance(hp, (int, float)):
        return "unknown"
    if isinstance(max_hp, bool) or not isinstance(max_hp, (int, float)) or max_hp <= 0:
        return "unknown"
    if hp <= 0:
        return "down"
    fraction = hp / max_hp
    if fraction <= config["severePct"] / 100:
        return "severe"
    if fraction <= config["woundedPct"] / 100:
        return "wounded"
    return "normal"


def effective_health_image(
    band: str, active_id: str | None, config: dict[str, Any]
) -> dict[str, Any]:
    """Imagem efetiva, reserva visual e dessaturacao do grave.

    Acima do limiar, a ativa dos numeros 1 a 0. Machucado e grave
    trocam para a escolhida; zero usa a grave, e sem grave cai para a
    machucada. Sem imagem escolhida, mantem a ativa e marca a reserva
    visual. Troca manual segurando na faixa mantem a escolha na mao.
    """
    desaturate = bool(
        config["enabled"] and config["desaturateLow"] and band in ("severe", "down")
    )
    if not config["enabled"] or band in ("normal", "unknown"):
        return {"imageId": active_id, "fallback": False, "desaturate": False}
    if config["manualHoldBand"] == band:
        return {"imageId": active_id, "fallback": False, "desaturate": desaturate}
    chosen = config["woundedId"] if band == "wounded" else (config["severeId"] or config["woundedId"])
    if chosen is not None:
        return {"imageId": chosen, "fallback": False, "desaturate": desaturate}
    return {"imageId": active_id, "fallback": True, "desaturate": desaturate}


def manual_hold_for(band: str, chosen_id: str | None, config: dict[str, Any]) -> str | None:
    """Trava da troca manual: segura ate a vida cruzar outra faixa.

    Escolher justamente a imagem automatica da faixa solta a trava.
    Na faixa normal, a escolha e a nova base e nao trava.
    """
    if not config["enabled"] or band in ("normal", "unknown"):
        return None
    auto = effective_health_image(band, None, {**config, "manualHoldBand": None})
    if chosen_id is not None and chosen_id == auto["imageId"]:
        return None
    return band


def hold_after_band_change(config: dict[str, Any], new_band: str) -> str | None:
    """Cruzou para outra faixa: a trava cai e a automatica volta."""
    hold = config["manualHoldBand"]
    if hold is None:
        return None
    return hold if hold == new_band else None


def public_health_state(band: str, effective: dict[str, Any], config: dict[str, Any]) -> dict[str, Any]:
    """Resultado publico para a sala, sem a configuracao privada."""
    return {
        "band": band if band in BANDS else "unknown",
        "fallback": bool(effective["fallback"]),
        "desaturate": bool(effective["desaturate"]),
        "fallenStyle": config["fallenStyle"],
        # Imagem efetiva aplicada, para o servidor saber se algo
        # mudou antes de retransmitir o token para a sala.
        "imageId": effective["imageId"],
    }
