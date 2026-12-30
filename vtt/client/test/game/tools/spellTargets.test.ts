import { describe, expect, it } from "vitest";

import { toGP } from "../../../src/core/geometry";
import { LayerName } from "../../../src/game/models/floor";
import type { Tracker, TrackerId } from "../../../src/game/systems/trackers/models";
import {
    applyHpToValue,
    isHpVisibleToViewer,
    isTokenVisibleToViewer,
    pickHpTracker,
    pointInSpellArea,
    tokenInSpellArea,
} from "../../../src/game/tools/variants/spellTargets";
import type { SpellAreaGeometry, TokenBounds } from "../../../src/game/tools/variants/spellTargets";

// Casa de 50px, token de uma casa centrado em (x, y).
function tokenAt(x: number, y: number, size = 50): TokenBounds {
    return { x: x - size / 2, y: y - size / 2, w: size, h: size };
}

describe("spell area geometry", () => {
    const circle: SpellAreaGeometry = { kind: "circle", center: toGP(0, 0), radius: 100 };

    it("pega token dentro do circulo e deixa fora o distante", () => {
        expect(tokenInSpellArea(circle, tokenAt(0, 0))).toBe(true);
        expect(tokenInSpellArea(circle, tokenAt(75, 0))).toBe(true);
        expect(tokenInSpellArea(circle, tokenAt(150, 0))).toBe(false);
        expect(tokenInSpellArea(circle, tokenAt(0, -200))).toBe(false);
    });

    it("borda do circulo conta como dentro, vizinho encostado nao", () => {
        expect(pointInSpellArea(circle, toGP(100, 0))).toBe(true);
        // Token com a borda esquerda encostada no circulo, centro fora.
        expect(tokenInSpellArea(circle, tokenAt(125, 0))).toBe(false);
    });

    it("token grande parcialmente coberto conta", () => {
        // Token de 4 casas com o canto dentro do circulo.
        expect(tokenInSpellArea(circle, tokenAt(150, 150, 200))).toBe(true);
        expect(tokenInSpellArea(circle, tokenAt(300, 300, 200))).toBe(false);
    });

    const cone: SpellAreaGeometry = {
        kind: "cone",
        center: toGP(0, 0),
        radius: 150,
        angle: 0,
        viewingAngle: Math.PI / 3,
    };

    it("cone pega na direcao dele e nao atras nem de lado", () => {
        expect(tokenInSpellArea(cone, tokenAt(100, 0))).toBe(true);
        expect(tokenInSpellArea(cone, tokenAt(-100, 0))).toBe(false);
        expect(tokenInSpellArea(cone, tokenAt(0, 100))).toBe(false);
        expect(tokenInSpellArea(cone, tokenAt(0, -100))).toBe(false);
        // Alem do alcance, mesmo na direcao certa.
        expect(tokenInSpellArea(cone, tokenAt(200, 0))).toBe(false);
    });

    it("cone girado aponta para a nova direcao", () => {
        const down: SpellAreaGeometry = { ...cone, angle: Math.PI / 2 };
        expect(tokenInSpellArea(down, tokenAt(0, 100))).toBe(true);
        expect(tokenInSpellArea(down, tokenAt(100, 0))).toBe(false);
    });

    const square: SpellAreaGeometry = { kind: "square", center: toGP(0, 0), width: 100, height: 100, angle: 0 };

    it("cubo pega dentro e deixa fora o vizinho", () => {
        expect(tokenInSpellArea(square, tokenAt(0, 0))).toBe(true);
        expect(tokenInSpellArea(square, tokenAt(25, 25))).toBe(true);
        // Centro na casa vizinha, base encostada na borda do cubo.
        expect(tokenInSpellArea(square, tokenAt(75, 0))).toBe(false);
        expect(tokenInSpellArea(square, tokenAt(0, 125))).toBe(false);
    });

    it("cubo girado usa a rotacao", () => {
        const diamond: SpellAreaGeometry = { ...square, angle: Math.PI / 4 };
        // Ponta do losango em x = 70,7: token centrado ali entra.
        expect(tokenInSpellArea(diamond, tokenAt(60, 0))).toBe(true);
        // Canto do quadrado sem giro fica fora do losango.
        expect(pointInSpellArea(diamond, toGP(49, 49))).toBe(false);
        expect(pointInSpellArea(square, toGP(49, 49))).toBe(true);
    });

    it("poligono do hex pega dentro e fora", () => {
        const hex: SpellAreaGeometry = {
            kind: "polygon",
            center: toGP(0, 0),
            angle: 0,
            vertices: [0, 1, 2, 3, 4, 5].map((i) =>
                toGP(100 * Math.cos((Math.PI * i) / 3), 100 * Math.sin((Math.PI * i) / 3)),
            ),
        };
        expect(tokenInSpellArea(hex, tokenAt(0, 0))).toBe(true);
        expect(tokenInSpellArea(hex, tokenAt(200, 0))).toBe(false);
    });
});

describe("spell target visibility", () => {
    const base = { layerName: LayerName.Tokens, isInvisible: false, hasVisionAccess: false };

    it("mestre de verdade ve camada do mestre e invisivel", () => {
        expect(isTokenVisibleToViewer({ ...base, layerName: LayerName.Dm, isDm: true, isFakePlayer: false })).toBe(
            true,
        );
        expect(isTokenVisibleToViewer({ ...base, isInvisible: true, isDm: true, isFakePlayer: false })).toBe(true);
    });

    it("player nao ve camada do mestre nem invisivel alheio", () => {
        expect(isTokenVisibleToViewer({ ...base, layerName: LayerName.Dm, isDm: false, isFakePlayer: false })).toBe(
            false,
        );
        expect(isTokenVisibleToViewer({ ...base, isInvisible: true, isDm: false, isFakePlayer: false })).toBe(false);
        expect(isTokenVisibleToViewer({ ...base, isDm: false, isFakePlayer: false })).toBe(true);
    });

    it("mestre fingindo ser player ve como player", () => {
        expect(isTokenVisibleToViewer({ ...base, layerName: LayerName.Dm, isDm: true, isFakePlayer: true })).toBe(
            false,
        );
        expect(isTokenVisibleToViewer({ ...base, isInvisible: true, isDm: true, isFakePlayer: true })).toBe(false);
    });

    it("invisivel aparece para quem tem acesso de visao ao token", () => {
        expect(
            isTokenVisibleToViewer({
                ...base,
                isInvisible: true,
                isDm: false,
                isFakePlayer: false,
                hasVisionAccess: true,
            }),
        ).toBe(true);
    });

    it("hp so aparece se visivel, mestre ou dono", () => {
        const hp = { trackerVisible: false, isDm: false, isFakePlayer: false, hasVisionAccess: false };
        expect(isHpVisibleToViewer(hp)).toBe(false);
        expect(isHpVisibleToViewer({ ...hp, trackerVisible: true })).toBe(true);
        expect(isHpVisibleToViewer({ ...hp, isDm: true })).toBe(true);
        expect(isHpVisibleToViewer({ ...hp, isDm: true, isFakePlayer: true })).toBe(false);
        expect(isHpVisibleToViewer({ ...hp, hasVisionAccess: true })).toBe(true);
    });
});

function tracker(name: string, value: number, maxvalue: number): Tracker {
    return {
        uuid: name as TrackerId,
        visible: true,
        name,
        value,
        maxvalue,
        draw: true,
        primaryColor: "#000",
        secondaryColor: "#fff",
    };
}

describe("spell target hp", () => {
    it("acha o tracker de hp pelo nome e nao chuta outro contador", () => {
        expect(pickHpTracker([tracker("Inspiração", 1, 1), tracker("HP", 10, 20)])?.name).toBe("HP");
        expect(pickHpTracker([tracker("Vida", 10, 20)])?.name).toBe("Vida");
        expect(pickHpTracker([tracker("Inspiração", 1, 1)])).toBeUndefined();
        expect(pickHpTracker([])).toBeUndefined();
    });

    it("dano nao passa de zero e cura nao passa do maximo", () => {
        expect(applyHpToValue(10, 20, "damage", 4)).toBe(6);
        expect(applyHpToValue(3, 20, "damage", 10)).toBe(0);
        expect(applyHpToValue(18, 20, "heal", 5)).toBe(20);
        expect(applyHpToValue(18, 0, "heal", 5)).toBe(23);
    });
});
