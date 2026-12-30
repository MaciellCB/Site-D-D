"""Catalogo do site (magias e itens) dentro do VTT.

O cliente do VTT nao tem o token do site, entao quem busca o catalogo e
este servidor, falando com o backend do site pela URL interna. A decisao
do Pedro: Itens Magicos sao so do mestre, Focos os players veem. O filtro
roda aqui, antes de montar a resposta: player nunca recebe item magico
no payload, nem escondido na tela.

Quem e mestre e a conta do site (isMaster), confirmada no backend com o
segredo compartilhado. Papel de DM numa sala do VTT nao serve como prova:
qualquer pessoa pode criar uma sala e ser DM dela. Se a confirmacao
falhar, a resposta sai filtrada como player (fail closed).

As funcoes puras (is_magic_item, filter_items, build_payload) nao dependem
de aiohttp nem do banco, para o teste do filtro rodar isolado. Os imports
pesados ficam dentro do handler.
"""

import json
import logging
import os
import time
from typing import Any

logger = logging.getLogger("PlanarAllyServer")

CATALOG_TTL_SECONDS = 300
ROLE_TTL_SECONDS = 30

# Cache do catalogo bruto (com itens magicos) so na memoria deste servidor.
# Nunca vai para o cliente sem passar pelo filtro por papel.
_catalog_cache: dict[str, dict[str, Any]] = {}
_role_cache: dict[str, tuple[float, bool]] = {}


def is_magic_item(item: dict[str, Any]) -> bool:
    """Item magico pela categoria, pelo tipo ou pela raridade.

    Focos Magicos ficam em Utensilios, sem raridade, e passam: player ve.
    Raridade "Mundano" tambem passa, e o que o site mostra para todos.
    """
    if item.get("category") == "Itens Mágicos":
        return True
    if item.get("type") == "Item Mágico":
        return True
    rarity = item.get("rarity")
    return isinstance(rarity, str) and rarity.strip() not in ("", "Mundano")


def filter_items(items: list[dict[str, Any]], is_master: bool) -> list[dict[str, Any]]:
    """Itens que o papel pode receber. Desativado sai para todo mundo,
    igual ao catalogo do site."""
    visible = []
    for item in items:
        if not isinstance(item, dict) or item.get("disabled") is True:
            continue
        if not is_master and is_magic_item(item):
            continue
        visible.append(_without_image(item))
    return visible


def _without_image(entry: dict[str, Any]) -> dict[str, Any]:
    # A imagem e caminho relativo do site (docs/img/...), o VTT nao serve
    # esse arquivo. Fora do payload para nao virar imagem quebrada.
    return {key: value for key, value in entry.items() if key != "image"}


def build_payload(
    spells: list[dict[str, Any]],
    items: list[dict[str, Any]],
    is_master: bool,
    role_verified: bool,
) -> dict[str, Any]:
    visible_items = filter_items(items, is_master)
    visible_spells = [_without_image(spell) for spell in spells if isinstance(spell, dict)]
    return {
        "spells": visible_spells,
        "items": visible_items,
        "isMaster": is_master,
        "roleVerified": role_verified,
        "counts": {"spells": len(visible_spells), "items": len(visible_items)},
    }


def _backend_url() -> str:
    return os.getenv("DNDCHAN_INTERNAL_URL", "").rstrip("/")


async def _fetch_catalog(kind: str) -> tuple[list[dict[str, Any]], str, bool]:
    """Busca spells/items no backend com cache e revalidacao por ETag.

    Devolve (dados, etag, veio_de_cache_velho). Levanta RuntimeError se o
    backend nao responder e nao houver cache.
    """
    import aiohttp

    base = _backend_url()
    if not base:
        raise RuntimeError("DNDCHAN_INTERNAL_URL nao configurada")
    cached = _catalog_cache.get(kind)
    now = time.monotonic()
    if cached is not None and now - cached["fetched_at"] < CATALOG_TTL_SECONDS:
        return cached["data"], cached["etag"], False

    headers = {}
    if cached is not None and cached["etag"]:
        headers["If-None-Match"] = cached["etag"]
    try:
        timeout = aiohttp.ClientTimeout(total=10)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.get(f"{base}/api/catalog/{kind}", headers=headers) as response:
                if response.status == 304 and cached is not None:
                    cached["fetched_at"] = now
                    return cached["data"], cached["etag"], False
                if response.status != 200:
                    raise RuntimeError(f"backend respondeu HTTP {response.status}")
                data = await response.json()
                etag = response.headers.get("ETag", "")
    except Exception as error:
        if cached is not None:
            logger.warning("Catalogo %s servido do cache velho: %s", kind, error)
            return cached["data"], cached["etag"], True
        raise RuntimeError(f"nao foi possivel buscar o catalogo {kind}: {error}") from error

    if not isinstance(data, list):
        raise RuntimeError(f"catalogo {kind} nao e uma lista")
    _catalog_cache[kind] = {"data": data, "etag": etag, "fetched_at": now}
    return data, etag, False


async def _confirm_master(username: str) -> tuple[bool, bool]:
    """(is_master, confirmado). Qualquer falha vira (False, False)."""
    base = _backend_url()
    secret = os.getenv("SSO_SECRET", "")
    if not base or not secret:
        return False, False
    cached = _role_cache.get(username)
    now = time.monotonic()
    if cached is not None and now - cached[0] < ROLE_TTL_SECONDS:
        return cached[1], True

    import aiohttp

    try:
        timeout = aiohttp.ClientTimeout(total=5)
        async with aiohttp.ClientSession(timeout=timeout) as session:
            async with session.post(
                f"{base}/api/vtt-catalog-role",
                json={"username": username},
                headers={"Authorization": f"Bearer {secret}"},
            ) as response:
                if response.status != 200:
                    logger.warning("Confirmacao de mestre respondeu HTTP %s", response.status)
                    return False, False
                data = await response.json()
    except Exception as error:
        logger.warning("Nao foi possivel confirmar o papel de %s: %s", username, error)
        return False, False

    is_master = isinstance(data, dict) and data.get("isMaster") is True
    _role_cache[username] = (now, is_master)
    return is_master, True


async def get_catalog(request):
    from aiohttp import web

    from ...auth import get_authorized_user

    user = await get_authorized_user(request)
    is_master, role_verified = await _confirm_master(user.name)
    try:
        spells, spells_etag, spells_stale = await _fetch_catalog("spells")
        items, items_etag, items_stale = await _fetch_catalog("items")
    except RuntimeError as error:
        logger.warning("Catalogo indisponivel: %s", error)
        return web.json_response(
            {"error": "Catalogo indisponivel no momento."},
            status=502,
            headers={"Cache-Control": "private, no-store"},
        )

    role = "master" if is_master else "player"
    etag = f'"{role}|{spells_etag}|{items_etag}"'
    headers = {
        # private + no-cache: o navegador pode guardar, mas sempre
        # revalida aqui, onde o papel e conferido de novo. Assim o
        # payload do mestre nunca e servido para um player no mesmo
        # navegador sem passar pelo servidor.
        "Cache-Control": "private, no-cache",
        "Vary": "Cookie",
        "ETag": etag,
    }
    if spells_stale or items_stale:
        headers["X-Catalog-Stale"] = "1"
    if request.headers.get("If-None-Match") == etag:
        return web.Response(status=304, headers=headers)

    payload = build_payload(spells, items, is_master, role_verified)
    return web.Response(
        body=json.dumps(payload, ensure_ascii=False),
        content_type="application/json",
        headers=headers,
    )
