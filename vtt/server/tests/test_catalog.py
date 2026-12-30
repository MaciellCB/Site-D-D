"""Teste do filtro de Itens Magicos por papel no compendio do VTT.

Roda sem aiohttp e sem banco: importa so as funcoes puras de catalog.py
e confere contra o catalogo real do site (backend/data/*.json).

    python3 vtt/server/tests/test_catalog.py
"""

import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location(
    "catalog", ROOT / "vtt/server/src/api/http/catalog.py"
)
catalog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(catalog)


def load(name):
    with open(ROOT / f"backend/data/{name}.json", encoding="utf-8") as file:
        return json.load(file)


def check(condition, message):
    if not condition:
        raise AssertionError(message)
    print(f"ok: {message}")


spells = load("spells")
items = load("items")
check(len(spells) == 524, f"catalogo tem 524 magias ({len(spells)})")
check(len(items) == 846, f"catalogo tem 846 itens ({len(items)})")

master = catalog.build_payload(spells, items, is_master=True, role_verified=True)
player = catalog.build_payload(spells, items, is_master=False, role_verified=True)

check(master["counts"]["spells"] == 524, "mestre recebe as 524 magias")
check(player["counts"]["spells"] == 524, "player recebe as 524 magias")

disabled = [item for item in items if item.get("disabled") is True]
magic = [item for item in items if catalog.is_magic_item(item) and item.get("disabled") is not True]
check(len(magic) == 388, f"388 itens magicos no catalogo ({len(magic)})")
check(
    master["counts"]["items"] == len(items) - len(disabled),
    f"mestre recebe tudo menos desativados ({master['counts']['items']})",
)
check(
    player["counts"]["items"] == len(items) - len(disabled) - len(magic),
    f"player recebe sem magicos e sem desativados ({player['counts']['items']})",
)

player_names = {item["name"] for item in player["items"]}
leaked = [item["name"] for item in magic if item["name"] in player_names]
check(not leaked, f"nenhum item magico no payload do player (vazou: {leaked[:5]})")
check(
    not any(catalog.is_magic_item(item) for item in player["items"]),
    "nenhum item do payload do player e magico pela regra do filtro",
)

focos = [item for item in items if item.get("subcategory") == "Focos Mágicos"]
check(len(focos) == 4, f"4 focos no catalogo ({len(focos)})")
check(
    all(foco["name"] in player_names for foco in focos),
    "player ve os Focos Magicos",
)
check(
    all(item["name"] in {entry["name"] for entry in master["items"]} for item in magic),
    "mestre ve os itens magicos",
)
check(
    not any("image" in entry for entry in player["items"] + player["spells"]),
    "payload sem caminho de imagem do site",
)

# Casos de borda da regra, fora do catalogo atual.
check(catalog.is_magic_item({"category": "Armas", "rarity": "Raro"}), "raridade Raro fora da categoria conta como magico")
check(not catalog.is_magic_item({"category": "Armas", "rarity": "Mundano"}), "raridade Mundano nao e magico")
check(not catalog.is_magic_item({"category": "Utensílios", "subcategory": "Focos Mágicos"}), "foco nao e item magico")
check(catalog.filter_items([{"name": "X", "disabled": True}], True) == [], "desativado sai ate para o mestre")

print("todos os testes do filtro passaram")
sys.exit(0)
