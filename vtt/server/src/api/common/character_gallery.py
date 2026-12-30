"""Validacao e normalizacao puras da galeria de imagens do personagem.

Sem dependencia do app: da para testar isolado. A imagem escolhida
entra como ela e, sem corte circular nem borda imposta.
"""

import io
from typing import Any
from uuid import uuid4

from PIL import Image

GALLERY_KEY = "dndchanGallery"
MAX_GALLERY_IMAGES = 30
MAX_IMAGE_PIXELS = 40_000_000
MAX_IMAGE_SIDE = 8192
IMAGE_FORMATS = {
    "PNG": ("png", {"png"}),
    "JPEG": ("jpg", {"jpg", "jpeg"}),
    "WEBP": ("webp", {"webp"}),
    "GIF": ("gif", {"gif"}),
}


def validate_image_bytes(data: bytes, filename: str) -> tuple[str, int, int] | None:
    """Imagem de verdade ou None. Devolve (extensao, largura, altura).

    O formato vem dos bytes, nao do nome: arquivo disfarcado com
    extensao de imagem nao passa, e imagem com extensao trocada
    tambem nao.
    """
    if not data:
        return None
    try:
        from PIL import Image

        with Image.open(io.BytesIO(data)) as image:
            image.verify()
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            formato = image.format
            largura, altura = image.size
    except Exception:
        return None
    if formato not in IMAGE_FORMATS:
        return None
    extensao, aceitas = IMAGE_FORMATS[formato]
    nome = (filename or "").rsplit(".", 1)
    if len(nome) != 2 or nome[1].lower() not in aceitas:
        return None
    if largura < 1 or altura < 1 or largura > MAX_IMAGE_SIDE or altura > MAX_IMAGE_SIDE:
        return None
    if largura * altura > MAX_IMAGE_PIXELS:
        return None
    return extensao, largura, altura


def normalize_gallery(raw: Any) -> dict[str, Any]:
    """Galeria valida a partir do que estiver salvo, sem inventar nada."""
    images: list[dict[str, Any]] = []
    active_id = None
    if isinstance(raw, dict):
        active_id = raw.get("activeId") if isinstance(raw.get("activeId"), str) else None
        raw_images = raw.get("images") if isinstance(raw.get("images"), list) else []
        seen: set[str] = set()
        for item in raw_images[:MAX_GALLERY_IMAGES]:
            if not isinstance(item, dict):
                continue
            image_id = item.get("id")
            asset_id = item.get("assetId")
            file_hash = item.get("hash")
            if (
                not isinstance(image_id, str)
                or not image_id
                or image_id in seen
                or not isinstance(asset_id, int)
                or isinstance(asset_id, bool)
                or not isinstance(file_hash, str)
                or not file_hash
            ):
                continue
            seen.add(image_id)
            images.append(
                {
                    "id": image_id,
                    "assetId": asset_id,
                    "hash": file_hash,
                    "name": item.get("name") if isinstance(item.get("name"), str) else "",
                    "width": item.get("width") if isinstance(item.get("width"), int) else 0,
                    "height": item.get("height") if isinstance(item.get("height"), int) else 0,
                }
            )
    if active_id not in {image["id"] for image in images}:
        active_id = None
    return {"activeId": active_id, "images": images}


def new_image_id() -> str:
    return str(uuid4())




def move_gallery_image(gallery: dict[str, Any], image_id: Any, direction: Any) -> dict[str, Any] | None:
    """Galeria com a imagem movida uma posicao, ou None se invalido.

    A ordem e a ordem do array persistido: reordenar aqui muda os
    numeros 1 a 0 de todo token do personagem. Direcao so -1 (esquerda)
    ou 1 (direita); imagem na ponta devolve a galeria como esta, sem
    inventar posicao. A imagem ativa nao muda.
    """
    if not isinstance(image_id, str) or not image_id:
        return None
    if isinstance(direction, bool) or direction not in (-1, 1):
        return None
    normalized = normalize_gallery(gallery)
    images = normalized["images"]
    index = next((i for i, image in enumerate(images) if image["id"] == image_id), None)
    if index is None:
        return None
    target = index + direction
    if target < 0 or target >= len(images):
        return normalized
    images[index], images[target] = images[target], images[index]
    return normalized
