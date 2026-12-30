import { describe, expect, it } from "vitest";

import {
    FOCUS_DEADZONE_PX,
    SPEAKER_MIN_INTERVAL_MS,
    SPEAKER_SUSTAIN_MS,
    SpeakerFocusArbiter,
    canMoveCamera,
    easeInOutCubic,
    glideDurationMs,
    glidePoint,
    withinDeadzone,
} from "../../../../src/game/systems/focus/logic";

const TTL = 5000;

describe("SpeakerFocusArbiter", () => {
    it("interjeicao curta nao ganha foco, fala sustentada ganha", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS - 1)).toBeNull();
        arbiter.setSpeaking("ana", false, SPEAKER_SUSTAIN_MS - 1, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + 1000)).toBeNull();

        arbiter.setSpeaking("ana", true, 2000, TTL);
        expect(arbiter.tick(2000 + SPEAKER_SUSTAIN_MS)).toBe("ana");
        // Ja esta com o foco e continua falando: nao emite de novo.
        expect(arbiter.tick(2000 + SPEAKER_SUSTAIN_MS + 500)).toBeNull();
    });

    it("respeita o intervalo minimo entre trocas na conversa", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS)).toBe("ana");
        arbiter.setSpeaking("ana", false, 1000, TTL);
        arbiter.setSpeaking("bia", true, 1100, TTL);
        // Bia sustentou, mas o intervalo desde a troca nao venceu.
        expect(arbiter.tick(1100 + SPEAKER_SUSTAIN_MS)).toBeNull();
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + SPEAKER_MIN_INTERVAL_MS - 1)).toBeNull();
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + SPEAKER_MIN_INTERVAL_MS)).toBe("bia");
    });

    it("varios falando: quem tem o foco segura ate parar", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS)).toBe("ana");
        arbiter.setSpeaking("bia", true, 700, TTL);
        // Bia sustentou e o intervalo venceu, mas Ana continua falando.
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + SPEAKER_MIN_INTERVAL_MS + 1000)).toBeNull();
        expect(arbiter.current).toBe("ana");
        // Ana parou: Bia, que ja sustentou e segue falando, ganha.
        arbiter.setSpeaking("bia", true, 4500, TTL);
        arbiter.setSpeaking("ana", false, 5000, TTL);
        expect(arbiter.tick(5000)).toBe("bia");
    });

    it("sem foco atual falando, ganha quem comecou primeiro", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("bia", true, 100, TTL);
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + 100)).toBe("ana");
    });

    it("parou e voltou a falar: foco volta, com sustentacao e intervalo", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS)).toBe("ana");
        arbiter.setSpeaking("ana", false, 4000, TTL);
        arbiter.setSpeaking("ana", true, 4500, TTL);
        expect(arbiter.tick(4500 + SPEAKER_SUSTAIN_MS - 1)).toBeNull();
        expect(arbiter.tick(4500 + SPEAKER_SUSTAIN_MS)).toBe("ana");
    });

    it("heartbeat renova sem reiniciar a sustentacao e expira sem parar", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS)).toBe("ana");
        arbiter.setSpeaking("ana", true, 4000, TTL);
        expect(arbiter.isSpeaking("ana", TTL + 1000)).toBe(true);
        // Sem heartbeat novo, expira: nao emite foco fantasma depois.
        const other = new SpeakerFocusArbiter();
        other.setSpeaking("bia", true, 0, 300);
        expect(other.tick(1000)).toBeNull();
        expect(other.isSpeaking("bia", 1000)).toBe(false);
        expect(other.speakingCount).toBe(0);
    });

    it("token removido sai da disputa e perde o foco", () => {
        const arbiter = new SpeakerFocusArbiter();
        arbiter.setSpeaking("ana", true, 0, TTL);
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS)).toBe("ana");
        arbiter.drop("ana");
        expect(arbiter.current).toBeNull();
        arbiter.setSpeaking("bia", true, 1000, TTL);
        expect(arbiter.tick(1000 + SPEAKER_SUSTAIN_MS)).toBeNull();
        expect(arbiter.tick(SPEAKER_SUSTAIN_MS + SPEAKER_MIN_INTERVAL_MS)).toBe("bia");
    });
});

describe("canMoveCamera", () => {
    it("pausa local e pan em andamento sempre vencem o foco", () => {
        expect(canMoveCamera({ localPaused: false, panning: false })).toBe(true);
        expect(canMoveCamera({ localPaused: true, panning: false })).toBe(false);
        expect(canMoveCamera({ localPaused: false, panning: true })).toBe(false);
        expect(canMoveCamera({ localPaused: true, panning: true })).toBe(false);
    });
});

describe("deslize da camera", () => {
    it("comeca e termina devagar, no ponto certo", () => {
        expect(easeInOutCubic(0)).toBe(0);
        expect(easeInOutCubic(1)).toBe(1);
        expect(easeInOutCubic(0.5)).toBeCloseTo(0.5);
        expect(glidePoint({ x: 0, y: 0 }, { x: 100, y: 50 }, 0)).toEqual({ x: 0, y: 0 });
        expect(glidePoint({ x: 0, y: 0 }, { x: 100, y: 50 }, 1)).toEqual({ x: 100, y: 50 });
        const meio = glidePoint({ x: 0, y: 0 }, { x: 100, y: 50 }, 0.5);
        expect(meio.x).toBeCloseTo(50);
        expect(meio.y).toBeCloseTo(25);
    });

    it("duracao cresce com a distancia, com piso e teto", () => {
        expect(glideDurationMs(0)).toBe(0);
        expect(glideDurationMs(10)).toBeGreaterThanOrEqual(420);
        expect(glideDurationMs(500)).toBeGreaterThan(glideDurationMs(100));
        expect(glideDurationMs(100000)).toBe(1100);
    });

    it("alvo perto do centro nao merece deslize", () => {
        expect(withinDeadzone(FOCUS_DEADZONE_PX)).toBe(true);
        expect(withinDeadzone(FOCUS_DEADZONE_PX + 1)).toBe(false);
        expect(withinDeadzone(Number.NaN)).toBe(false);
    });
});
