/**
 * Logica pura do "personagem pulando ao falar" e das reacoes rapidas.
 *
 * Nada aqui conhece canvas, socket ou posicao real do token: o estado e
 * efemero, chaveado pelo uuid da shape, e so produz um deslocamento
 * visual em pixels de tela. A posicao no grid nunca muda.
 */

export const SPEAKING_TTL_MS = 5000;
export const SPEAKING_FADE_IN_MS = 120;
export const SPEAKING_FADE_OUT_MS = 180;
export const SPEAKING_PERIOD_MS = 720;
/** Fracao da altura do token que o pulo sobe no padrao (4%). */
export const SPEAKING_HEIGHT_FRACTION = 0.04;
/** Teto do pulo em pixels de tela, para token gigante nao voar. */
export const SPEAKING_MAX_OFFSET_PX = 7;

export type ReactionKind =
    | "exclamation"
    | "heart"
    | "question"
    | "skull"
    | "sleep"
    | "star"
    | "laugh"
    | "anger";

export const REACTION_KINDS: readonly ReactionKind[] = [
    "exclamation",
    "heart",
    "question",
    "skull",
    "sleep",
    "star",
    "laugh",
    "anger",
];

/**
 * Simbolo de reserva em texto. O desenho no canvas e vetorial (coracao,
 * estrela, caveira e raiva desenhados a mao), sem depender de emoji do
 * sistema; este texto cobre sono, risada e os sinais simples.
 */
export const REACTION_GLYPHS: Record<ReactionKind, string> = {
    exclamation: "!",
    heart: "♥",
    question: "?",
    skull: "☠",
    sleep: "Zzz",
    star: "★",
    laugh: "XD",
    anger: "✕",
};

export const REACTION_TTL_MS = 2600;

interface SpeakingEntry {
    startedAt: number;
    expiresAt: number;
    stopAt: number | undefined;
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

export class SpeakingTracker {
    private entries = new Map<string, SpeakingEntry>();

    /**
     * Liga, renova (heartbeat) ou desliga o falando de uma shape.
     * Desligar nao apaga na hora: marca o fim para o pulo descer suave
     * e voltar exatamente ao lugar.
     */
    set(shapeId: string, speaking: boolean, now: number, ttlMs: number = SPEAKING_TTL_MS): void {
        if (speaking) {
            const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : SPEAKING_TTL_MS;
            const existing = this.entries.get(shapeId);
            if (existing !== undefined && existing.stopAt === undefined && now < existing.expiresAt) {
                // Heartbeat: so estica o prazo, sem reiniciar a fase do pulo.
                existing.expiresAt = now + ttl;
            } else {
                this.entries.set(shapeId, { startedAt: now, expiresAt: now + ttl, stopAt: undefined });
            }
            return;
        }
        const existing = this.entries.get(shapeId);
        if (existing !== undefined && existing.stopAt === undefined) {
            existing.stopAt = Math.min(now, existing.expiresAt);
        }
    }

    /** Instante em que a entrada some de vez (fim + fade out). */
    private endAt(entry: SpeakingEntry): number {
        return (entry.stopAt ?? entry.expiresAt) + SPEAKING_FADE_OUT_MS;
    }

    present(shapeId: string, now: number): boolean {
        const entry = this.entries.get(shapeId);
        return entry !== undefined && now < this.endAt(entry);
    }

    /** 0 a 1: quanto do efeito esta visivel (fade in, pleno, fade out). */
    envelope(shapeId: string, now: number): number {
        const entry = this.entries.get(shapeId);
        if (entry === undefined) return 0;
        const fadeIn = clamp01((now - entry.startedAt) / SPEAKING_FADE_IN_MS);
        const stopAt = entry.stopAt ?? entry.expiresAt;
        if (now <= stopAt) return fadeIn;
        return fadeIn * clamp01(1 - (now - stopAt) / SPEAKING_FADE_OUT_MS);
    }

    /**
     * Deslocamento visual vertical em pixels de tela (negativo = para cima).
     * Ciclo suave de cosseno elevado: sai do zero, sobe bem pouco e volta
     * ao zero a cada periodo, sem tranco nas pontas.
     */
    offsetPx(shapeId: string, now: number, tokenHeightPx: number, intensity: number, animate: boolean): number {
        if (!animate) return 0;
        const entry = this.entries.get(shapeId);
        if (entry === undefined) return 0;
        const envelope = this.envelope(shapeId, now);
        if (envelope <= 0) return 0;
        const safeIntensity = Number.isFinite(intensity) ? Math.min(2, Math.max(0, intensity)) : 1;
        const amplitude = Math.min(SPEAKING_MAX_OFFSET_PX, Math.max(0, tokenHeightPx) * SPEAKING_HEIGHT_FRACTION);
        const phase = ((now - entry.startedAt) % SPEAKING_PERIOD_MS) / SPEAKING_PERIOD_MS;
        const cycle = 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI);
        return -amplitude * safeIntensity * cycle * envelope;
    }

    /** Remove expirados e devolve os ids removidos, para redesenhar uma vez. */
    prune(now: number): string[] {
        const removed: string[] = [];
        for (const [shapeId, entry] of this.entries) {
            if (now >= this.endAt(entry)) {
                this.entries.delete(shapeId);
                removed.push(shapeId);
            }
        }
        return removed;
    }

    delete(shapeId: string): void {
        this.entries.delete(shapeId);
    }

    clear(): void {
        this.entries.clear();
    }

    ids(): string[] {
        return [...this.entries.keys()];
    }

    get size(): number {
        return this.entries.size;
    }
}

interface ReactionEntry {
    kind: ReactionKind;
    startedAt: number;
    expiresAt: number;
}

export class ReactionTracker {
    private entries = new Map<string, ReactionEntry>();

    set(shapeId: string, kind: ReactionKind, now: number, ttlMs: number = REACTION_TTL_MS): void {
        const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : REACTION_TTL_MS;
        this.entries.set(shapeId, { kind, startedAt: now, expiresAt: now + ttl });
    }

    get(shapeId: string, now: number): { kind: ReactionKind; alpha: number; scale: number } | undefined {
        const entry = this.entries.get(shapeId);
        if (entry === undefined || now >= entry.expiresAt) return undefined;
        const fadeOutMs = 400;
        const alpha = clamp01((entry.expiresAt - now) / fadeOutMs);
        // Entrada com um pulinho de escala nos primeiros 150 ms.
        const pop = clamp01((now - entry.startedAt) / 150);
        const scale = 0.6 + 0.4 * pop;
        return { kind: entry.kind, alpha, scale };
    }

    prune(now: number): string[] {
        const removed: string[] = [];
        for (const [shapeId, entry] of this.entries) {
            if (now >= entry.expiresAt) {
                this.entries.delete(shapeId);
                removed.push(shapeId);
            }
        }
        return removed;
    }

    delete(shapeId: string): void {
        this.entries.delete(shapeId);
    }

    clear(): void {
        this.entries.clear();
    }

    ids(): string[] {
        return [...this.entries.keys()];
    }

    get size(): number {
        return this.entries.size;
    }
}

/**
 * Alt+1 a Alt+8 disparam as reacoes da roda, na mesma ordem dela.
 * Alt nao briga com a galeria (1 a 0 sem modificador) nem com o
 * teclado numerico de movimento (codigo fisico Digit, nao Numpad).
 */
export function reactionForKey(event: {
    altKey?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    repeat?: boolean;
    code?: string;
}): ReactionKind | null {
    if (event.altKey !== true || event.ctrlKey === true || event.metaKey === true || event.repeat === true) {
        return null;
    }
    switch (event.code) {
        case "Digit1":
            return "exclamation";
        case "Digit2":
            return "heart";
        case "Digit3":
            return "question";
        case "Digit4":
            return "skull";
        case "Digit5":
            return "sleep";
        case "Digit6":
            return "star";
        case "Digit7":
            return "laugh";
        case "Digit8":
            return "anger";
        default:
            return null;
    }
}
