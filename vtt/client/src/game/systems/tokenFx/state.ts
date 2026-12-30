import { reactive } from "vue";

import { prefersReducedMotion } from "../speaking/state";

import {
    FallenTracker,
    HpFxTracker,
    HpMemory,
    ReactionRateLimiter,
    TurnFxTracker,
    type FallenStyle,
    type HealthBand,
} from "./logic";

/**
 * Estado efemero dos efeitos visuais do token e preferencias locais.
 * Fica separado do sistema para a shape ler no desenho sem ciclo de
 * import. As preferencias sao so deste aparelho: o estilo do caido e
 * a troca de imagem por vida moram no servidor, por token, porque
 * dono e mestre escolhem e a sala inteira ve o resultado.
 */

export const hpFxTracker = new HpFxTracker();
export const hpMemory = new HpMemory();
export const fallenTracker = new FallenTracker();
export const turnFxTracker = new TurnFxTracker();
export const reactionLimiter = new ReactionRateLimiter();

const HP_FX_KEY = "tokenFx.hpFx";
const CONDITION_FX_KEY = "tokenFx.conditionFx";

function readFlag(key: string): boolean {
    try {
        return window.localStorage.getItem(key) !== "0";
    } catch {
        return true;
    }
}

export const tokenFxSettings = reactive({
    /** Numero flutuante, anel e tremida de dano, brilho de cura. */
    hpFx: readFlag(HP_FX_KEY),
    /** Efeito no corpo das condicoes, sem mexer nos icones. */
    conditionFx: readFlag(CONDITION_FX_KEY),
});

function writeFlag(key: string, value: boolean): void {
    try {
        window.localStorage.setItem(key, value ? "1" : "0");
    } catch {
        // preferencia nao persistiu, mas vale nesta sessao
    }
}

export function setHpFxEnabled(enabled: boolean): void {
    tokenFxSettings.hpFx = enabled;
    writeFlag(HP_FX_KEY, enabled);
}

export function setConditionFxEnabled(enabled: boolean): void {
    tokenFxSettings.conditionFx = enabled;
    writeFlag(CONDITION_FX_KEY, enabled);
}

/** Movimento reduzido desliga tremida, pulo e giro, mantendo numeros e aneis. */
export function tokenFxAnimationEnabled(): boolean {
    return !prefersReducedMotion();
}

/**
 * Estado publico de vida que o servidor carimba no token: faixa,
 * reserva visual e estilo do caido. E o que os outros jogadores
 * recebem para ver o resultado, sem a configuracao privada.
 */
export interface PublicHealthState {
    band: HealthBand;
    fallback: boolean;
    desaturate: boolean;
    fallenStyle: FallenStyle;
}

export function publicHealthState(options: {
    dndchanHealthState?: Partial<PublicHealthState> | undefined;
}): PublicHealthState {
    const raw = options.dndchanHealthState;
    const band = raw?.band;
    return {
        band: band === "normal" || band === "wounded" || band === "severe" || band === "down" ? band : "unknown",
        fallback: raw?.fallback === true,
        desaturate: raw?.desaturate === true,
        fallenStyle:
            raw?.fallenStyle === "tombado-cinza" || raw?.fallenStyle === "cinza" || raw?.fallenStyle === "icone"
                ? raw.fallenStyle
                : "tombado",
    };
}

/** Roda de reacoes aberta sobre um token, em coordenadas da tela. */
export const reactionWheelState = reactive({
    shape: undefined as string | undefined,
    x: 0,
    y: 0,
});

export function closeReactionWheel(): void {
    reactionWheelState.shape = undefined;
}
