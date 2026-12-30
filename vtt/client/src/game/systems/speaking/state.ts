import { reactive } from "vue";

import { ReactionTracker, SpeakingTracker } from "./logic";

/**
 * Estado efemero do falando e das reacoes, mais as preferencias locais
 * do cliente. Fica separado do sistema para a shape poder ler o
 * deslocamento no desenho sem criar ciclo de import.
 *
 * As preferencias sao so deste aparelho (localStorage): nao vao para o
 * servidor nem para os outros jogadores.
 */

export const speakingTracker = new SpeakingTracker();
export const reactionTracker = new ReactionTracker();

const ANIMATE_KEY = "speaking.animate";
const INTENSITY_KEY = "speaking.intensity";

function readAnimate(): boolean {
    try {
        return window.localStorage.getItem(ANIMATE_KEY) !== "0";
    } catch {
        return true;
    }
}

function readIntensity(): number {
    try {
        const raw = Number(window.localStorage.getItem(INTENSITY_KEY));
        if (Number.isFinite(raw) && raw >= 0.25 && raw <= 2) return raw;
    } catch {
        // sem localStorage, vale o padrao
    }
    return 1;
}

export const speakingSettings = reactive({
    /** Pulo ligado. Desligado mantem so o anel de falando. */
    animate: readAnimate(),
    /** 1 = bem pouco (4% da altura). Faixa aceita: 0.25 a 2. */
    intensity: readIntensity(),
});

export function setSpeakingAnimate(animate: boolean): void {
    speakingSettings.animate = animate;
    try {
        window.localStorage.setItem(ANIMATE_KEY, animate ? "1" : "0");
    } catch {
        // preferencia nao persistiu, mas vale nesta sessao
    }
}

export function setSpeakingIntensity(intensity: number): void {
    const clamped = Math.min(2, Math.max(0.25, intensity));
    speakingSettings.intensity = clamped;
    try {
        window.localStorage.setItem(INTENSITY_KEY, String(clamped));
    } catch {
        // idem
    }
}

/** Movimento reduzido do sistema operacional desliga o pulo, mantendo o anel. */
export function prefersReducedMotion(): boolean {
    try {
        return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
        return false;
    }
}

export function speakingAnimationEnabled(): boolean {
    return speakingSettings.animate && !prefersReducedMotion();
}
