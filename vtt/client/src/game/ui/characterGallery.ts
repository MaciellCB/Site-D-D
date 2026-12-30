export interface CharacterImage {
    id: string;
    assetId: number;
    hash: string;
    name: string;
    width: number;
    height: number;
}

export interface CharacterGallery {
    activeId: string | null;
    images: CharacterImage[];
}

/** Galeria valida a partir da resposta do servidor, sem inventar imagem. */
export function normalizeGallery(raw: unknown): CharacterGallery {
    if (typeof raw !== "object" || raw === null) return { activeId: null, images: [] };
    const data = raw as { activeId?: unknown; images?: unknown };
    const images: CharacterImage[] = [];
    const seen = new Set<string>();
    if (Array.isArray(data.images)) {
        for (const item of data.images) {
            if (typeof item !== "object" || item === null) continue;
            const image = item as Partial<CharacterImage>;
            if (
                typeof image.id !== "string" ||
                image.id === "" ||
                seen.has(image.id) ||
                typeof image.assetId !== "number" ||
                typeof image.hash !== "string" ||
                image.hash === ""
            ) {
                continue;
            }
            seen.add(image.id);
            images.push({
                id: image.id,
                assetId: image.assetId,
                hash: image.hash,
                name: typeof image.name === "string" ? image.name : "",
                width: typeof image.width === "number" ? image.width : 0,
                height: typeof image.height === "number" ? image.height : 0,
            });
        }
    }
    const activeId =
        typeof data.activeId === "string" && images.some((image) => image.id === data.activeId) ? data.activeId : null;
    return { activeId, images };
}

/**
 * Numero mostrado na miniatura: 1 a 9 nas nove primeiras, 0 na decima
 * (a tecla dela) e a posicao (11, 12...) da decima primeira em diante.
 */
export function galleryShortcutLabel(index: number): string {
    if (index >= 0 && index <= 8) return String(index + 1);
    if (index === 9) return "0";
    return String(index + 1);
}

export interface GalleryShortcutEvent {
    key?: string;
    code?: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
    repeat?: boolean;
    target?: unknown;
}

/** Campo onde a pessoa esta digitando: o atalho nao pode roubar a tecla. */
export function isTypingTarget(target: unknown): boolean {
    if (typeof target !== "object" || target === null) return false;
    const element = target as {
        tagName?: unknown;
        isContentEditable?: unknown;
        contentEditable?: unknown;
        closest?: unknown;
    };
    if (typeof element.tagName === "string") {
        const tag = element.tagName.toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    }
    if (element.isContentEditable === true) return true;
    if (element.contentEditable === "true" || element.contentEditable === "") return true;
    // Filho de um contenteditable (ex.: trecho dentro do campo de dados).
    if (typeof element.closest === "function") {
        try {
            return (element.closest as (selector: string) => unknown).call(target, "[contenteditable]") !== null;
        } catch {
            return false;
        }
    }
    return false;
}

/**
 * Tecla 1 a 0 da fileira de cima vira indice da galeria (0 a 9), ou
 * null quando nao e atalho da galeria.
 *
 * O teclado numerico fica de fora de proposito: Numpad1 a 4 e 6 a 9 ja
 * movem a selecao ou a camera, Numpad5 centraliza e Numpad0 circula
 * pelos tokens proprios (input/keyboard). Por isso o codigo fisico
 * (Digit1..Digit0) manda, e nao o caractere, que o numerico tambem
 * produz. Ctrl/Meta/Alt ficam para os atalhos existentes (Ctrl+0
 * recentra a tela), Shift e tecla segurada (repeat) tambem nao trocam.
 */
export function galleryShortcutIndex(event: GalleryShortcutEvent): number | null {
    if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return null;
    if (event.shiftKey === true || event.repeat === true) return null;
    if (isTypingTarget(event.target)) return null;
    const code = event.code ?? "";
    if (code !== "") {
        const match = /^Digit([0-9])$/.exec(code);
        if (match === null) return null;
        const digit = Number(match[1]);
        return digit === 0 ? 9 : digit - 1;
    }
    // Sem codigo fisico (teclado virtual antigo): usa o caractere.
    if (event.key !== undefined && /^[0-9]$/.test(event.key)) {
        const digit = Number(event.key);
        return digit === 0 ? 9 : digit - 1;
    }
    return null;
}

/**
 * Galeria com a imagem movida uma posicao (-1 esquerda, 1 direita),
 * sem mexer na ativa. Devolve null se a imagem nao existe ou ja esta
 * na ponta para onde iria.
 */
export function movedGallery(gallery: CharacterGallery, imageId: string, direction: -1 | 1): CharacterGallery | null {
    const index = gallery.images.findIndex((image) => image.id === imageId);
    const target = index + direction;
    if (index === -1 || target < 0 || target >= gallery.images.length) return null;
    const images = [...gallery.images];
    const [image] = images.splice(index, 1);
    images.splice(target, 0, image!);
    return { activeId: gallery.activeId, images };
}
