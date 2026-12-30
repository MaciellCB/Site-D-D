import { describe, expect, it } from "vitest";

import { EscapeOrder, type ShellSurface } from "../../../../src/game/systems/ui/escapeOrder";
import { DEFAULT_ZOOM_DISPLAY, zoomPercent } from "../../../../src/game/systems/ui/zoomPercent";

describe("ordem do Esc da casca", () => {
    it("fecha só a camada mais recente, uma por vez", () => {
        const order = new EscapeOrder();
        const open = new Set<ShellSurface>(["drawer", "diceResult"]);
        order.markOpen("drawer");
        order.markOpen("diceResult");

        // Um Esc: resultado de dado, que abriu por último. Drawer fica.
        expect(order.mostRecent((surface) => open.has(surface))).toBe("diceResult");
        open.delete("diceResult");
        order.markClosed("diceResult");

        // Outro Esc: agora o drawer.
        expect(order.mostRecent((surface) => open.has(surface))).toBe("drawer");
    });

    it("reabrir uma superfície a torna a mais recente", () => {
        const order = new EscapeOrder();
        order.markOpen("tool");
        order.markOpen("chat");
        order.markOpen("tool");
        expect(order.mostRecent(() => true)).toBe("tool");
    });

    it("ignora superfície já fechada e retorna undefined sem nada aberto", () => {
        const order = new EscapeOrder();
        order.markOpen("scenes");
        expect(order.mostRecent(() => false)).toBeUndefined();
        order.clear();
        expect(order.mostRecent(() => true)).toBeUndefined();
    });
});

describe("porcentagem de zoom", () => {
    it("mostra 100% no enquadramento padrão", () => {
        expect(zoomPercent(DEFAULT_ZOOM_DISPLAY)).toBe(100);
    });

    it("aproximar passa de 100% e afastar fica abaixo", () => {
        expect(zoomPercent(0.42)).toBeGreaterThan(100);
        expect(zoomPercent(0.58)).toBeLessThan(100);
        expect(zoomPercent(0)).toBeGreaterThan(zoomPercent(0.42));
        expect(zoomPercent(1)).toBeLessThan(zoomPercent(0.58));
    });
});
