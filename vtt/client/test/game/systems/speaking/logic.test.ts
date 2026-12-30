import { describe, expect, it } from "vitest";

import {
    REACTION_TTL_MS,
    ReactionTracker,
    SPEAKING_FADE_OUT_MS,
    SPEAKING_MAX_OFFSET_PX,
    SPEAKING_PERIOD_MS,
    SPEAKING_TTL_MS,
    SpeakingTracker,
    reactionForKey,
} from "../../../../src/game/systems/speaking/logic";

describe("SpeakingTracker", () => {
    it("sobe bem pouco: 4% da altura do token, com teto em pixels", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 0);
        // Meio do ciclo e o topo do pulo.
        const top = tracker.offsetPx("token", SPEAKING_PERIOD_MS / 2, 100, 1, true);
        expect(top).toBeCloseTo(-4);
        // Token gigante nao voa: teto de poucos pixels.
        const huge = tracker.offsetPx("token", SPEAKING_PERIOD_MS / 2, 1000, 1, true);
        expect(huge).toBeCloseTo(-SPEAKING_MAX_OFFSET_PX);
        // Intensidade menor, pulo menor.
        const soft = tracker.offsetPx("token", SPEAKING_PERIOD_MS / 2, 100, 0.5, true);
        expect(soft).toBeCloseTo(-2);
    });

    it("comeca e termina no zero, sem tranco", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 1000);
        expect(tracker.offsetPx("token", 1000, 100, 1, true)).toBe(0);
        expect(tracker.offsetPx("token", 1000 + SPEAKING_PERIOD_MS, 100, 1, true)).toBeCloseTo(0);
    });

    it("parou de falar: desce suave e volta exatamente ao lugar", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 0);
        tracker.set("token", false, 2000);
        const during = tracker.offsetPx("token", 2000 + SPEAKING_FADE_OUT_MS / 2, 100, 1, true);
        expect(Math.abs(during)).toBeLessThan(4);
        expect(tracker.offsetPx("token", 2000 + SPEAKING_FADE_OUT_MS, 100, 1, true)).toBe(0);
        expect(tracker.present("token", 2000 + SPEAKING_FADE_OUT_MS)).toBe(false);
        expect(tracker.prune(2000 + SPEAKING_FADE_OUT_MS)).toEqual(["token"]);
        expect(tracker.size).toBe(0);
    });

    it("sem evento de parar, expira sozinho em poucos segundos", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 0);
        expect(tracker.envelope("token", SPEAKING_TTL_MS - 1)).toBeGreaterThan(0);
        expect(tracker.envelope("token", SPEAKING_TTL_MS + SPEAKING_FADE_OUT_MS)).toBe(0);
        expect(tracker.prune(SPEAKING_TTL_MS + SPEAKING_FADE_OUT_MS)).toEqual(["token"]);
    });

    it("heartbeat renova o prazo sem reiniciar a fase do pulo", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 0);
        tracker.set("token", true, 4000);
        // Passou do TTL original, mas o heartbeat segurou.
        expect(tracker.envelope("token", SPEAKING_TTL_MS + 1000)).toBeGreaterThan(0);
        expect(tracker.prune(4000 + SPEAKING_TTL_MS + SPEAKING_FADE_OUT_MS)).toEqual(["token"]);
    });

    it("animacao desligada: offset zero, mas o anel (envelope) continua", () => {
        const tracker = new SpeakingTracker();
        tracker.set("token", true, 0);
        expect(tracker.offsetPx("token", SPEAKING_PERIOD_MS / 2, 100, 1, false)).toBe(0);
        expect(tracker.envelope("token", SPEAKING_PERIOD_MS / 2)).toBe(1);
    });

    it("limpeza total e remocao de token nao deixam fantasma", () => {
        const tracker = new SpeakingTracker();
        tracker.set("a", true, 0);
        tracker.set("b", true, 0);
        tracker.delete("a");
        expect(tracker.present("a", 100)).toBe(false);
        tracker.clear();
        expect(tracker.size).toBe(0);
        expect(tracker.present("b", 100)).toBe(false);
    });
});

describe("ReactionTracker", () => {
    it("reacao aparece e some sozinha", () => {
        const tracker = new ReactionTracker();
        tracker.set("token", "heart", 0);
        expect(tracker.get("token", 100)?.kind).toBe("heart");
        expect(tracker.get("token", REACTION_TTL_MS)).toBeUndefined();
        expect(tracker.prune(REACTION_TTL_MS)).toEqual(["token"]);
    });

    it("atalhos Alt+1 a Alt+8, sem brigar com a galeria 1 a 0", () => {
        expect(reactionForKey({ altKey: true, code: "Digit1" })).toBe("exclamation");
        expect(reactionForKey({ altKey: true, code: "Digit2" })).toBe("heart");
        expect(reactionForKey({ altKey: true, code: "Digit3" })).toBe("question");
        expect(reactionForKey({ code: "Digit1" })).toBeNull();
        expect(reactionForKey({ altKey: true, ctrlKey: true, code: "Digit1" })).toBeNull();
        expect(reactionForKey({ altKey: true, code: "Digit4" })).toBe("skull");
        expect(reactionForKey({ altKey: true, code: "Digit5" })).toBe("sleep");
        expect(reactionForKey({ altKey: true, code: "Digit6" })).toBe("star");
        expect(reactionForKey({ altKey: true, code: "Digit7" })).toBe("laugh");
        expect(reactionForKey({ altKey: true, code: "Digit8" })).toBe("anger");
        expect(reactionForKey({ altKey: true, code: "Digit9" })).toBeNull();
        expect(reactionForKey({ altKey: true, code: "Numpad1" })).toBeNull();
        expect(reactionForKey({ altKey: true, code: "Digit1", repeat: true })).toBeNull();
    });
});
