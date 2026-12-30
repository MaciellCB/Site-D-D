import type { GlobalId, LocalId } from "../../../core/id";
import { registerSystem } from "../../../core/systems";
import type { System } from "../../../core/systems/models";
import { getGlobalId, getLocalId, getShape } from "../../id";

import { SPEAKING_TTL_MS, type ReactionKind } from "./logic";
import { speakingAsShapeRemoved } from "./as";
import { reactionTracker, speakingAnimationEnabled, speakingTracker } from "./state";

/**
 * Sistema do falando/reacoes: guarda o estado efemero e mantem a camada
 * do token redesenhando enquanto houver animacao viva. O loop para
 * sozinho quando tudo expira, sem custo com a mesa parada.
 */
class SpeakingSystem implements System {
    private rafId = 0;
    private timerId: ReturnType<typeof setTimeout> | undefined;
    private running = false;

    clear(): void {
        // Troca de cena, saida da sala, relogin: nada de fantasma falando.
        speakingTracker.clear();
        reactionTracker.clear();
        this.stopLoop();
    }

    drop(id: LocalId): void {
        // Token removido some do falando e das reacoes na hora.
        const globalId = getGlobalId(id);
        if (globalId !== undefined) {
            speakingTracker.delete(globalId);
            reactionTracker.delete(globalId);
            speakingAsShapeRemoved(globalId);
        }
    }

    setSpeaking(shape: GlobalId, speaking: boolean, ttlMs: number = SPEAKING_TTL_MS): void {
        speakingTracker.set(shape, speaking, performance.now(), ttlMs);
        this.invalidateShape(shape);
        this.ensureLoop();
    }

    setReaction(shape: GlobalId, kind: ReactionKind, ttlMs?: number): void {
        reactionTracker.set(shape, kind, performance.now(), ttlMs);
        this.invalidateShape(shape);
        this.ensureLoop();
    }

    /** Chamado quando a preferencia local muda, para aplicar na hora. */
    refresh(): void {
        for (const shape of speakingTracker.ids()) this.invalidateShape(shape as GlobalId);
        this.ensureLoop();
    }

    private invalidateShape(shape: GlobalId): void {
        // Token em outra cena nao esta carregado aqui: nada a redesenhar,
        // e o estado expira sozinho sem aparecer depois.
        const localId = getLocalId(shape, false);
        if (localId !== undefined) getShape(localId)?.invalidate(true);
    }

    private ensureLoop(): void {
        if (this.running) return;
        if (speakingTracker.size === 0 && reactionTracker.size === 0) return;
        this.running = true;
        this.schedule();
    }

    private schedule(): void {
        // Com o pulo desligado (preferencia ou movimento reduzido) e sem
        // reacao, o anel e parado: basta conferir a expiracao de vez em
        // quando, sem redesenhar a camada a cada quadro.
        if (!speakingAnimationEnabled() && reactionTracker.size === 0) {
            this.timerId = setTimeout(this.tick, 300);
        } else {
            this.rafId = requestAnimationFrame(this.tick);
        }
    }

    private stopLoop(): void {
        this.running = false;
        cancelAnimationFrame(this.rafId);
        if (this.timerId !== undefined) clearTimeout(this.timerId);
        this.timerId = undefined;
    }

    private tick = (): void => {
        const now = performance.now();
        // Expira antes de desenhar: sem evento de parar, o falando some
        // em poucos segundos e o token volta exatamente ao lugar.
        const removed = [...speakingTracker.prune(now), ...reactionTracker.prune(now)];
        for (const shape of removed) this.invalidateShape(shape as GlobalId);
        if (speakingAnimationEnabled() || reactionTracker.size > 0) {
            for (const shape of speakingTracker.ids()) this.invalidateShape(shape as GlobalId);
            for (const shape of reactionTracker.ids()) this.invalidateShape(shape as GlobalId);
        }

        if (speakingTracker.size === 0 && reactionTracker.size === 0) {
            this.running = false;
            return;
        }
        this.schedule();
    };
}

export const speakingSystem = new SpeakingSystem();
registerSystem("speaking", speakingSystem, false);
