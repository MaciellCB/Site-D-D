import { describe, expect, it } from "vitest";

import {
    conditionFx,
    CONDITIONS_WITHOUT_BODY_FX,
    DEFAULT_HEALTH_CONFIG,
    effectiveHealthImage,
    facingForKey,
    FallenTracker,
    fallenVisual,
    healthBand,
    holdAfterBandChange,
    HpFxTracker,
    HpMemory,
    isHpTrackerName,
    manualHoldFor,
    mirroredForFacing,
    normalizeHealthConfig,
    ReactionRateLimiter,
    TurnFxTracker,
    type HealthImageConfig,
} from "../../../../src/game/systems/tokenFx/logic";

const config: HealthImageConfig = {
    ...DEFAULT_HEALTH_CONFIG,
    woundedId: "machucada",
    severeId: "grave",
};

describe("virar token", () => {
    it("[ e virgula viram para a esquerda, ] e ponto para a direita", () => {
        expect(facingForKey({ code: "BracketLeft" })).toBe("left");
        expect(facingForKey({ code: "Comma" })).toBe("left");
        expect(facingForKey({ code: "BracketRight" })).toBe("right");
        expect(facingForKey({ code: "Period" })).toBe("right");
        expect(facingForKey({ key: "[" })).toBe("left");
        expect(facingForKey({ key: "." })).toBe("right");
    });

    it("modificador, tecla segurada e outras teclas nao viram", () => {
        expect(facingForKey({ code: "BracketLeft", ctrlKey: true })).toBeNull();
        expect(facingForKey({ code: "BracketRight", altKey: true })).toBeNull();
        expect(facingForKey({ code: "Comma", repeat: true })).toBeNull();
        expect(facingForKey({ code: "Digit1", key: "1" })).toBeNull();
        expect(facingForKey({ code: "Numpad1", key: "1" })).toBeNull();
    });

    it("esquerda e o espelho persistido, direita e sem espelho", () => {
        expect(mirroredForFacing("left")).toBe(true);
        expect(mirroredForFacing("right")).toBe(false);
    });
});

describe("limiares de vida", () => {
    it("faixas pelos padroes 50 e 25, zero e desconhecido", () => {
        expect(healthBand(100, 100, config)).toBe("normal");
        expect(healthBand(51, 100, config)).toBe("normal");
        expect(healthBand(50, 100, config)).toBe("wounded");
        expect(healthBand(26, 100, config)).toBe("wounded");
        expect(healthBand(25, 100, config)).toBe("severe");
        expect(healthBand(1, 100, config)).toBe("severe");
        expect(healthBand(0, 100, config)).toBe("down");
        expect(healthBand(10, 0, config)).toBe("unknown");
        expect(healthBand(10, undefined, config)).toBe("unknown");
        expect(healthBand(undefined, 100, config)).toBe("unknown");
    });

    it("cruzar para baixo troca, curar para cima restaura a ativa", () => {
        const ativa = "ativa";
        expect(effectiveHealthImage("normal", ativa, config).imageId).toBe(ativa);
        expect(effectiveHealthImage("wounded", ativa, config).imageId).toBe("machucada");
        expect(effectiveHealthImage("severe", ativa, config).imageId).toBe("grave");
        // Curou acima dos limiares: volta a imagem dos numeros 1 a 0.
        expect(effectiveHealthImage(healthBand(80, 100, config), ativa, config).imageId).toBe(ativa);
        expect(effectiveHealthImage(healthBand(40, 100, config), ativa, config).imageId).toBe("machucada");
    });

    it("zero tomba usando a grave, e sem grave usa a machucada", () => {
        expect(effectiveHealthImage("down", "ativa", config).imageId).toBe("grave");
        const semGrave = { ...config, severeId: null };
        expect(effectiveHealthImage("down", "ativa", semGrave).imageId).toBe("machucada");
        expect(effectiveHealthImage("severe", "ativa", semGrave).imageId).toBe("machucada");
    });

    it("sem imagem escolhida usa a reserva visual, sem inventar imagem", () => {
        const semImagens = { ...config, woundedId: null, severeId: null };
        const machucado = effectiveHealthImage("wounded", "ativa", semImagens);
        expect(machucado).toEqual({ imageId: "ativa", fallback: true, desaturate: false });
        const grave = effectiveHealthImage("severe", "ativa", semImagens);
        expect(grave.fallback).toBe(true);
        expect(grave.desaturate).toBe(true);
    });

    it("dessatura leve no grave mesmo com imagem, se a opcao estiver ligada", () => {
        expect(effectiveHealthImage("severe", "ativa", config).desaturate).toBe(true);
        expect(effectiveHealthImage("wounded", "ativa", config).desaturate).toBe(false);
        const desligado = { ...config, desaturateLow: false };
        expect(effectiveHealthImage("severe", "ativa", desligado).desaturate).toBe(false);
    });

    it("interruptor desligado mantem a ativa e nao usa reserva", () => {
        const desligado = { ...config, enabled: false };
        expect(effectiveHealthImage("severe", "ativa", desligado)).toEqual({
            imageId: "ativa",
            fallback: false,
            desaturate: false,
        });
    });

    it("manual nos numeros segura ate a vida cruzar outro limiar", () => {
        // Machucado, trocou na mao para outra imagem: segura.
        const hold = manualHoldFor("wounded", "posando", config);
        expect(hold).toBe("wounded");
        const segurando = { ...config, manualHoldBand: hold };
        expect(effectiveHealthImage("wounded", "posando", segurando).imageId).toBe("posando");
        // Vida continua machucada: trava fica. Cruzou para grave ou
        // curou para normal: trava cai e a automatica volta.
        expect(holdAfterBandChange(segurando, "wounded")).toBe("wounded");
        expect(holdAfterBandChange(segurando, "severe")).toBeNull();
        expect(holdAfterBandChange(segurando, "normal")).toBeNull();
        const liberado = { ...segurando, manualHoldBand: holdAfterBandChange(segurando, "severe") };
        expect(effectiveHealthImage("severe", "posando", liberado).imageId).toBe("grave");
    });

    it("escolher a propria imagem automatica nao trava, normal nao trava", () => {
        expect(manualHoldFor("wounded", "machucada", config)).toBeNull();
        expect(manualHoldFor("normal", "posando", config)).toBeNull();
        expect(manualHoldFor("unknown", "posando", config)).toBeNull();
    });

    it("configuracao normaliza porcentagens e estilo", () => {
        const normalized = normalizeHealthConfig({
            woundedPct: 30,
            severePct: 40,
            fallenStyle: "inventado",
            woundedId: "",
        });
        expect(normalized.woundedPct).toBe(30);
        expect(normalized.severePct).toBe(29);
        expect(normalized.fallenStyle).toBe("tombado");
        expect(normalized.woundedId).toBeNull();
        expect(normalizeHealthConfig(undefined)).toEqual(DEFAULT_HEALTH_CONFIG);
    });
});

describe("dano, cura e memoria de vida", () => {
    it("carga inicial semeia sem disparar, mudanca dispara a diferenca", () => {
        const memory = new HpMemory();
        memory.seed("token", 40);
        expect(memory.observe("token", 40)).toBeNull();
        expect(memory.observe("token", 32)).toBe(-8);
        // Sincronizacao repetida com o mesmo valor nao dispara.
        expect(memory.observe("token", 32)).toBeNull();
        expect(memory.observe("token", 45)).toBe(13);
    });

    it("primeira observacao sem semente nao dispara", () => {
        const memory = new HpMemory();
        expect(memory.observe("token", 10)).toBeNull();
        expect(memory.observe("token", 0)).toBe(-10);
    });

    it("numero sobe e some, dano treme e cura nao", () => {
        const tracker = new HpFxTracker();
        tracker.add("token", -8, 0);
        const dano = tracker.views("token", 150, true)[0]!;
        expect(dano.delta).toBe(-8);
        expect(dano.risePx).toBeLessThan(0);
        expect(dano.pulse).toBeGreaterThan(0);
        expect(tracker.views("token", 100, true)[0]!.shakePx).not.toBe(0);
        expect(tracker.views("token", 100, false)[0]!.shakePx).toBe(0);
        expect(tracker.views("token", 2000, true)).toEqual([]);
        tracker.add("token", 5, 3000);
        expect(tracker.views("token", 3100, true)[0]!.shakePx).toBe(0);
    });

    it("rajada do mesmo sinal soma no numero vivo", () => {
        const tracker = new HpFxTracker();
        tracker.add("token", -3, 0);
        tracker.add("token", -4, 200);
        expect(tracker.views("token", 250, true)).toHaveLength(1);
        expect(tracker.views("token", 250, true)[0]!.delta).toBe(-7);
    });

    it("tracker temporario nao conta como vida", () => {
        expect(isHpTrackerName("HP")).toBe(true);
        expect(isHpTrackerName("Vida")).toBe(true);
        expect(isHpTrackerName("HP Temp")).toBe(false);
        expect(isHpTrackerName("Temporario")).toBe(false);
        expect(isHpTrackerName("Escudo")).toBe(false);
    });
});

describe("cair a zero e levantar", () => {
    it("tomba girando 90 graus e levanta girando de volta", () => {
        const tracker = new FallenTracker();
        expect(tracker.angle("token", false, 0, true)).toBe(0);
        expect(tracker.angle("token", true, 0, true)).toBe(0);
        const meio = tracker.angle("token", true, 225, true);
        expect(meio).toBeGreaterThan(0);
        expect(meio).toBeLessThan(Math.PI / 2);
        expect(tracker.angle("token", true, 1000, true)).toBeCloseTo(Math.PI / 2);
        tracker.angle("token", false, 1000, true);
        expect(tracker.angle("token", false, 2000, true)).toBe(0);
    });

    it("nasce caido sem girar na carga e movimento reduzido nao gira", () => {
        const tracker = new FallenTracker();
        expect(tracker.angle("token", true, 0, true)).toBeCloseTo(Math.PI / 2);
        const outro = new FallenTracker();
        outro.angle("token", false, 0, false);
        expect(outro.angle("token", true, 10, false)).toBeCloseTo(Math.PI / 2);
    });

    it("estilos do caido", () => {
        expect(fallenVisual("tombado")).toEqual({ rotate: true, gray: false, icon: false });
        expect(fallenVisual("tombado-cinza")).toEqual({ rotate: true, gray: true, icon: false });
        expect(fallenVisual("cinza")).toEqual({ rotate: false, gray: true, icon: false });
        expect(fallenVisual("icone")).toEqual({ rotate: false, gray: false, icon: true });
    });
});

describe("condicao no corpo", () => {
    it("mapeia as condicoes com efeito", () => {
        expect(conditionFx(["prone"]).fallen).toBe(true);
        expect(conditionFx(["unconscious"]).fallen).toBe(true);
        expect(conditionFx(["concentrating"]).concentrating).toBe(true);
        expect(conditionFx(["invisible"]).invisible).toBe(true);
        expect(conditionFx(["poisoned"]).poisoned).toBe(true);
        expect(conditionFx(["paralyzed"]).frozen).toBe(true);
        expect(conditionFx(["stunned"]).frozen).toBe(true);
        expect(conditionFx(["frightened"]).frightened).toBe(true);
        expect(conditionFx(["blinded"]).blinded).toBe(true);
    });

    it("as demais ficam so com o icone existente", () => {
        for (const condition of CONDITIONS_WITHOUT_BODY_FX) {
            expect(Object.values(conditionFx([condition])).every((value) => !value)).toBe(true);
        }
        expect(CONDITIONS_WITHOUT_BODY_FX).toHaveLength(7);
    });
});

describe("vez na iniciativa e limite de reacao", () => {
    it("pulinho e varredura uma vez, depois some", () => {
        const tracker = new TurnFxTracker();
        tracker.start("token", 0);
        const view = tracker.view("token", 300, true)!;
        expect(view.hopPx).toBeLessThan(0);
        expect(view.sweep).toBeGreaterThan(0);
        expect(tracker.view("token", 300, false)!.hopPx).toBe(0);
        expect(tracker.view("token", 2000, true)).toBeUndefined();
    });

    it("limite simples contra spam", () => {
        const limiter = new ReactionRateLimiter();
        expect(limiter.allow("token", 0)).toBe(true);
        expect(limiter.allow("token", 400)).toBe(false);
        expect(limiter.allow("outro", 400)).toBe(true);
        expect(limiter.allow("token", 900)).toBe(true);
    });
});
