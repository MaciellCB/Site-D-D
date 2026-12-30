"""Galeria de imagens do personagem: validacao pura e fim do automatico."""

import io
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from PIL import Image  # noqa: E402

from src.api.common.character_gallery import move_gallery_image, normalize_gallery, validate_image_bytes  # noqa: E402


def png_bytes(width=40, height=20):
    buffer = io.BytesIO()
    Image.new("RGBA", (width, height), (200, 30, 30, 255)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_imagem_real_passa_com_proporcao():
    assert validate_image_bytes(png_bytes(), "retrato.png") == ("png", 40, 20)


def test_arquivo_disfarcado_nao_entra():
    assert validate_image_bytes(b"<html>nao sou imagem</html>", "retrato.png") is None
    assert validate_image_bytes(png_bytes(), "retrato.jpg") is None
    assert validate_image_bytes(png_bytes(), "retrato") is None
    assert validate_image_bytes(b"", "retrato.png") is None


def test_normalize_tira_quebrada_duplicada_e_ativa_orfa():
    gallery = normalize_gallery(
        {
            "activeId": "sumiu",
            "images": [
                {"id": "a", "assetId": 1, "hash": "aaa", "name": "Normal", "width": 10, "height": 20},
                {"id": "a", "assetId": 2, "hash": "bbb", "name": "Dup", "width": 10, "height": 10},
                {"id": "", "assetId": 3, "hash": "ccc", "name": "", "width": 10, "height": 10},
                "lixo",
            ],
        }
    )
    assert gallery["activeId"] is None
    assert [image["id"] for image in gallery["images"]] == ["a"]


def test_sem_automatismo_da_ficha_no_servidor_e_backend():
    raiz = pathlib.Path(__file__).resolve().parents[3]
    auth = (raiz / "vtt/server/src/api/http/auth.py").read_text(encoding="utf-8")
    backend = (raiz / "backend/server.js").read_text(encoding="utf-8")
    for proibido in ("circular_foto_png", "ensure_foto_asset", "entry_point", "darkvision_aura", "cells_for_size"):
        assert proibido not in auth
    trecho_payload = backend.split("function payloadFichaVtt", 1)[1].split("\n}", 1)[0]
    for campo in ("fotoPerfil", "tamanho", "visaoNoEscuroMetros"):
        assert campo not in trecho_payload
    trecho_parse = auth.split("def parse_ficha_payload", 1)[1].split("\ndef ", 1)[0]
    for campo in ("fotoPerfil", "visaoNoEscuroMetros"):
        assert campo not in trecho_parse


def galeria(ids, ativa=None):
    return {
        "activeId": ativa,
        "images": [
            {"id": image_id, "assetId": i + 1, "hash": f"hash-{image_id}", "name": image_id, "width": 10, "height": 10}
            for i, image_id in enumerate(ids)
        ],
    }


def test_reordenar_move_uma_posicao_e_mantem_ativa():
    movida = move_gallery_image(galeria(["a", "b", "c"], ativa="b"), "a", 1)
    assert [image["id"] for image in movida["images"]] == ["b", "a", "c"]
    assert movida["activeId"] == "b"
    movida = move_gallery_image(galeria(["a", "b", "c"]), "c", -1)
    assert [image["id"] for image in movida["images"]] == ["a", "c", "b"]


def test_reordenar_na_ponta_devolve_como_esta():
    assert [image["id"] for image in move_gallery_image(galeria(["a", "b"]), "a", -1)["images"]] == ["a", "b"]
    assert [image["id"] for image in move_gallery_image(galeria(["a", "b"]), "b", 1)["images"]] == ["a", "b"]


def test_reordenar_invalido_nao_passa():
    base = galeria(["a", "b"])
    assert move_gallery_image(base, "sumiu", 1) is None
    assert move_gallery_image(base, "a", 0) is None
    assert move_gallery_image(base, "a", 2) is None
    assert move_gallery_image(base, "a", True) is None
    assert move_gallery_image(base, "a", "1") is None
    assert move_gallery_image(base, None, 1) is None
    assert move_gallery_image(base, 1, 1) is None
    assert move_gallery_image(None, "a", 1) is None


def test_reordenar_nao_muta_a_galeria_original():
    base = galeria(["a", "b", "c"])
    move_gallery_image(base, "a", 1)
    assert [image["id"] for image in base["images"]] == ["a", "b", "c"]
