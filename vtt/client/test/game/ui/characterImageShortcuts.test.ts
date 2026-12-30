import { describe, expect, it, vi } from "vitest";

import type { GlobalId } from "../../../src/core/id";
import {
    galleryShortcutIndex,
    galleryShortcutLabel,
    movedGallery,
    type CharacterGallery,
} from "../../../src/game/ui/characterGallery";
import { createGalleryShortcutHandler } from "../../../src/game/ui/characterImageShortcuts";

function galleryOf(ids: string[], activeId: string | null = null): CharacterGallery {
    return {
        activeId,
        images: ids.map((id, i) => ({ id, assetId: i + 1, hash: `hash-${id}`, name: id, width: 10, height: 10 })),
    };
}

describe("galleryShortcutIndex", () => {
    it("mapeia 1 a 9 e 0 para a decima imagem", () => {
        for (let digit = 1; digit <= 9; digit++) {
            expect(galleryShortcutIndex({ key: String(digit), code: `Digit${digit}` })).toBe(digit - 1);
        }
        expect(galleryShortcutIndex({ key: "0", code: "Digit0" })).toBe(9);
    });

    it("sem codigo fisico usa o caractere", () => {
        expect(galleryShortcutIndex({ key: "3" })).toBe(2);
        expect(galleryShortcutIndex({ key: "0", code: "" })).toBe(9);
        expect(galleryShortcutIndex({ key: "a" })).toBeNull();
    });

    it("ignora Ctrl, Meta, Alt, Shift e tecla segurada", () => {
        const base = { key: "1", code: "Digit1" };
        expect(galleryShortcutIndex({ ...base, ctrlKey: true })).toBeNull();
        expect(galleryShortcutIndex({ ...base, metaKey: true })).toBeNull();
        expect(galleryShortcutIndex({ ...base, altKey: true })).toBeNull();
        expect(galleryShortcutIndex({ ...base, shiftKey: true })).toBeNull();
        expect(galleryShortcutIndex({ ...base, repeat: true })).toBeNull();
        // Ctrl+0 continua recentrando a tela, nao vira decima imagem.
        expect(galleryShortcutIndex({ key: "0", code: "Digit0", ctrlKey: true })).toBeNull();
    });

    it("ignora o teclado numerico, que ja move a selecao e a camera", () => {
        for (let digit = 0; digit <= 9; digit++) {
            expect(galleryShortcutIndex({ key: String(digit), code: `Numpad${digit}` })).toBeNull();
        }
    });

    it("ignora digitando em campo de texto", () => {
        const base = { key: "1", code: "Digit1" };
        expect(galleryShortcutIndex({ ...base, target: { tagName: "INPUT" } })).toBeNull();
        expect(galleryShortcutIndex({ ...base, target: { tagName: "TEXTAREA" } })).toBeNull();
        expect(galleryShortcutIndex({ ...base, target: { tagName: "SELECT" } })).toBeNull();
        expect(galleryShortcutIndex({ ...base, target: { tagName: "DIV", isContentEditable: true } })).toBeNull();
        expect(
            galleryShortcutIndex({
                ...base,
                target: { tagName: "SPAN", closest: () => ({ tagName: "DIV" }) },
            }),
        ).toBeNull();
        expect(galleryShortcutIndex({ ...base, target: { tagName: "CANVAS" } })).toBe(0);
        expect(galleryShortcutIndex({ ...base, target: null })).toBe(0);
    });
});

describe("galleryShortcutLabel", () => {
    it("mostra 1 a 9, 0 na decima e a posicao depois dela", () => {
        expect([0, 1, 8, 9, 10, 11].map(galleryShortcutLabel)).toEqual(["1", "2", "9", "0", "11", "12"]);
    });
});

describe("movedGallery", () => {
    it("move uma posicao sem trocar a ativa nem mutar a original", () => {
        const gallery = galleryOf(["a", "b", "c"], "b");
        const moved = movedGallery(gallery, "a", 1);
        expect(moved?.images.map((image) => image.id)).toEqual(["b", "a", "c"]);
        expect(moved?.activeId).toBe("b");
        expect(gallery.images.map((image) => image.id)).toEqual(["a", "b", "c"]);
        expect(movedGallery(gallery, "c", -1)?.images.map((image) => image.id)).toEqual(["a", "c", "b"]);
    });

    it("na ponta ou sem a imagem, nao move", () => {
        const gallery = galleryOf(["a", "b"]);
        expect(movedGallery(gallery, "a", -1)).toBeNull();
        expect(movedGallery(gallery, "b", 1)).toBeNull();
        expect(movedGallery(gallery, "sumiu", 1)).toBeNull();
    });
});

function keyEvent(init: Partial<KeyboardEvent> = {}): KeyboardEvent {
    return {
        key: "2",
        code: "Digit2",
        target: { tagName: "CANVAS" },
        preventDefault: vi.fn(),
        ...init,
    } as unknown as KeyboardEvent;
}

describe("createGalleryShortcutHandler", () => {
    const shape = "token-1" as GlobalId;

    it("troca para a imagem do numero apertado", async () => {
        const setActive = vi.fn(() => Promise.resolve());
        const handler = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: true }),
            fetchGallery: () => Promise.resolve(galleryOf(["a", "b", "c"], "a")),
            setActive,
        });
        const preventDefault = vi.fn();
        const event = keyEvent({ preventDefault });
        await expect(handler(event)).resolves.toBe(true);
        expect(setActive).toHaveBeenCalledWith(shape, "b");
        expect(preventDefault).toHaveBeenCalled();
    });

    it("0 escolhe a decima e numero sem imagem nao faz nada", async () => {
        const setActive = vi.fn(() => Promise.resolve());
        const ids = Array.from({ length: 10 }, (_, i) => `img-${i + 1}`);
        const handler = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: true }),
            fetchGallery: () => Promise.resolve(galleryOf(ids)),
            setActive,
        });
        await handler(keyEvent({ key: "0", code: "Digit0" }));
        expect(setActive).toHaveBeenCalledWith(shape, "img-10");

        const short = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: true }),
            fetchGallery: () => Promise.resolve(galleryOf(["a"])),
            setActive,
        });
        setActive.mockClear();
        await short(keyEvent({ key: "5", code: "Digit5" }));
        expect(setActive).not.toHaveBeenCalled();
    });

    it("sem selecao, sem permissao ou ja ativa, nao pede nada ao servidor", async () => {
        const fetchGallery = vi.fn(() => Promise.resolve(galleryOf(["a", "b"], "b")));
        const setActive = vi.fn(() => Promise.resolve());
        const noSelection = createGalleryShortcutHandler({ getTarget: () => null, fetchGallery, setActive });
        await expect(noSelection(keyEvent())).resolves.toBe(false);
        const noPermission = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: false }),
            fetchGallery,
            setActive,
        });
        await expect(noPermission(keyEvent())).resolves.toBe(false);
        expect(fetchGallery).not.toHaveBeenCalled();

        const alreadyActive = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: true }),
            fetchGallery,
            setActive,
        });
        await alreadyActive(keyEvent());
        expect(setActive).not.toHaveBeenCalled();
    });

    it("modificador e campo de texto nao chegam na galeria", async () => {
        const fetchGallery = vi.fn(() => Promise.resolve(galleryOf(["a", "b"])));
        const handler = createGalleryShortcutHandler({
            getTarget: () => ({ shape, canManage: true }),
            fetchGallery,
            setActive: vi.fn(() => Promise.resolve()),
        });
        await expect(handler(keyEvent({ ctrlKey: true }))).resolves.toBe(false);
        await expect(handler(keyEvent({ target: { tagName: "INPUT" } as unknown as EventTarget }))).resolves.toBe(
            false,
        );
        expect(fetchGallery).not.toHaveBeenCalled();
    });
});
