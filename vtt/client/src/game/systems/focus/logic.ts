/**
 * Logica pura do foco do mestre: foco em quem fala e ponto de foco.
 *
 * Nada aqui conhece canvas, socket ou posicao real: so decide QUEM
 * ganha o foco e QUANDO, e faz a matematica do deslize da camera.
 * Quem aplica na camera de verdade e o sistema em index.ts.
 *
 * Regras do foco em quem fala (fixas, documentadas para a mesa):
 * - So ganha o foco quem sustentar a fala por SPEAKER_SUSTAIN_MS.
 *   Interjeicao curta ("aham", tosse, clique de microfone) nao move
 *   a camera de ninguem.
 * - Entre duas trocas de foco vale SPEAKER_MIN_INTERVAL_MS. Duas
 *   pessoas conversando nao fazem a camera pular de um para outro a
 *   cada frase.
 * - Varios falando ao mesmo tempo: quem esta com o foco mantem o foco
 *   enquanto continuar falando. Sem foco atual falando, ganha quem
 *   comecou a falar primeiro entre os que sustentaram a fala.
 * - Quem parou e voltou a falar pode ganhar o foco de novo (a camera
 *   volta para ele), respeitando sustentacao e intervalo minimo. Se
 *   ele ja estiver perto do centro da tela, o sistema nem desliza.
 */

/** Tempo minimo falando para poder ganhar o foco. */
export const SPEAKER_SUSTAIN_MS = 600;
/** Intervalo minimo entre duas trocas de foco. */
export const SPEAKER_MIN_INTERVAL_MS = 3000;
/** Quanto tempo o anel do ponto de foco do mestre fica na tela. */
export const FOCUS_POINT_TTL_MS = 4000;
/** Alvo a menos que isto do centro (px de tela) nao merece deslize. */
export const FOCUS_DEADZONE_PX = 48;

interface SpeakingEntry {
    /** Quando esta fala comecou (heartbeat nao reinicia). */
    since: number;
    /** Sem heartbeat nem "parou", a fala expira aqui. */
    expiresAt: number;
}

export class SpeakerFocusArbiter {
    private speaking = new Map<string, SpeakingEntry>();
    private currentId: string | null = null;
    private lastSwitchAt: number | null = null;
    /** O dono do foco parou de falar desde o ultimo deslize para ele. */
    private currentStopped = false;

    clear(): void {
        this.speaking.clear();
        this.currentId = null;
        this.lastSwitchAt = null;
        this.currentStopped = false;
    }

    get current(): string | null {
        return this.currentId;
    }

    get speakingCount(): number {
        return this.speaking.size;
    }

    isSpeaking(shapeId: string, now: number): boolean {
        const entry = this.speaking.get(shapeId);
        return entry !== undefined && now < entry.expiresAt;
    }

    /**
     * Liga, renova (heartbeat) ou desliga o falando de um token.
     * So tokens da cena e do andar atuais devem entrar aqui: quem
     * filtra e o sistema, que conhece a cena. Sem mapeamento no
     * Discord nao ha evento, logo nao ha foco.
     */
    setSpeaking(shapeId: string, speaking: boolean, now: number, ttlMs: number): void {
        if (!speaking) {
            this.speaking.delete(shapeId);
            if (shapeId === this.currentId) this.currentStopped = true;
            return;
        }
        const ttl = Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 5000;
        const existing = this.speaking.get(shapeId);
        if (existing !== undefined && now < existing.expiresAt) {
            // Heartbeat: estica o prazo sem reiniciar a sustentacao.
            existing.expiresAt = now + ttl;
        } else {
            this.speaking.set(shapeId, { since: now, expiresAt: now + ttl });
        }
    }

    /** Token removido da cena sai da disputa na hora. */
    drop(shapeId: string): void {
        this.setSpeaking(shapeId, false, 0, 0);
        if (shapeId === this.currentId) {
            this.currentId = null;
            this.currentStopped = false;
        }
    }

    /**
     * Decide se a camera deve ir para alguem agora. Devolve o id do
     * token que ganhou o foco neste instante, ou null para nao mexer.
     * Chamado em intervalos curtos pelo sistema enquanto houver fala.
     */
    tick(now: number): string | null {
        // Fala expirada sem "parou" conta como parada.
        for (const [shapeId, entry] of this.speaking) {
            if (now >= entry.expiresAt) {
                this.speaking.delete(shapeId);
                if (shapeId === this.currentId) this.currentStopped = true;
            }
        }

        const eligible = [...this.speaking.entries()]
            .filter(([, entry]) => now - entry.since >= SPEAKER_SUSTAIN_MS)
            .sort((a, b) => a[1].since - b[1].since || (a[0] < b[0] ? -1 : 1));
        if (eligible.length === 0) return null;

        const intervalOk = this.lastSwitchAt === null || now - this.lastSwitchAt >= SPEAKER_MIN_INTERVAL_MS;
        if (!intervalOk) return null;

        // Quem esta com o foco e esta falando segura o foco, mesmo
        // que outro tambem tenha sustentado a fala. Se ele acabou de
        // voltar a falar, espera a sustentacao dele antes de decidir:
        // ninguem rouba o foco no meio da retomada.
        if (this.currentId !== null && this.speaking.has(this.currentId)) {
            if (!eligible.some(([shapeId]) => shapeId === this.currentId)) return null;
            if (!this.currentStopped) return null;
            // Parou e voltou: a camera volta para ele.
            this.currentStopped = false;
            this.lastSwitchAt = now;
            return this.currentId;
        }

        const winner = eligible[0]![0];
        this.currentId = winner;
        this.currentStopped = false;
        this.lastSwitchAt = now;
        return winner;
    }
}

export interface CameraMoveContext {
    /** Foco pausado so nesta tela, por escolha do jogador. */
    localPaused: boolean;
    /** Usuario local arrastando o mapa agora (pan). */
    panning: boolean;
}

/**
 * A camera local pode ser movida pelo foco? Pausa local e pan em
 * andamento sempre vencem: o foco nunca briga com a mao do jogador.
 * Quem chamou decide se tenta de novo depois (no foco em quem fala,
 * a proxima fala ou troca reavalia; no ponto do mestre, o anel
 * aparece onde estiver e a camera fica).
 */
export function canMoveCamera(context: CameraMoveContext): boolean {
    return !context.localPaused && !context.panning;
}

/** Deslize suave: comeca e termina devagar, sem tranco nas pontas. */
export function easeInOutCubic(t: number): number {
    const clamped = Math.min(1, Math.max(0, t));
    return clamped < 0.5 ? 4 * clamped * clamped * clamped : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

/**
 * Duracao do deslize pela distancia em pixels de tela: perto e
 * rapido, longe demora um pouco mais, nunca brusco nem arrastado.
 */
export function glideDurationMs(distancePx: number): number {
    if (!Number.isFinite(distancePx) || distancePx <= 0) return 0;
    return Math.round(Math.min(1100, Math.max(420, 320 + distancePx * 0.45)));
}

/** Ponto interpolado do deslize, em coordenadas do mapa. */
export function glidePoint(
    from: { x: number; y: number },
    to: { x: number; y: number },
    progress: number,
): { x: number; y: number } {
    const eased = easeInOutCubic(progress);
    return {
        x: from.x + (to.x - from.x) * eased,
        y: from.y + (to.y - from.y) * eased,
    };
}

/** Alvo ja esta perto o bastante do centro para nao deslizar. */
export function withinDeadzone(distancePx: number): boolean {
    return Number.isFinite(distancePx) && distancePx <= FOCUS_DEADZONE_PX;
}
