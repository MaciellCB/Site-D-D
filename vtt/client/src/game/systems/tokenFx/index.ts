import type { GlobalId, LocalId } from "../../../core/id";
import { registerSystem } from "../../../core/systems";
import type { System } from "../../../core/systems/models";
import { getGlobalId, getLocalId, getShape } from "../../id";
import { floorState } from "../floors/state";

import { fallenTracker, hpFxTracker, hpMemory, reactionLimiter, tokenFxSettings, turnFxTracker } from "./state";

/**
 * Sistema dos efeitos visuais do token: mantem a camada redesenhando
 * enquanto houver numero flutuante, pulinho de vez, giro do caido ou
 * condicao animada (amedrontado tremendo, concentrando pulsando).
 * Com a mesa parada, o loop para sozinho.
 */
class TokenFxSystem implements System {
    private rafId = 0;
    private running = false;

    clear(): void {
        // Troca de cena ou saida da sala: nada de efeito fantasma, e a
        // vida conhecida zera para a carga nova nao disparar dano.
        hpFxTracker.clear();
        hpMemory.clear();
        fallenTracker.clear();
        turnFxTracker.clear();
        reactionLimiter.clear();
        this.stopLoop();
    }

    drop(id: LocalId): void {
        const globalId = getGlobalId(id);
        if (globalId === undefined) return;
        hpFxTracker.delete(globalId);
        hpMemory.forget(globalId);
        fallenTracker.delete(globalId);
        turnFxTracker.delete(globalId);
    }

    /** Carga inicial ou troca de cena: registra a vida sem disparar. */
    seedHp(shape: GlobalId, hp: number): void {
        hpMemory.seed(shape, hp);
    }

    /**
     * Vida mudou de verdade (tracker ou ficha): numero flutuante com a
     * diferenca aplicada. Mesmo valor repetido nao dispara.
     */
    observeHp(shape: GlobalId, hp: number): void {
        const delta = hpMemory.observe(shape, hp);
        if (delta === null || !tokenFxSettings.hpFx) return;
        hpFxTracker.add(shape, delta, performance.now());
        this.invalidateShape(shape);
        this.ensureLoop();
    }

    /** Chegou a vez na iniciativa: pulinho e linha varrendo, uma vez. */
    startTurnFx(shape: GlobalId): void {
        turnFxTracker.start(shape, performance.now());
        this.invalidateShape(shape);
        this.ensureLoop();
    }

    /** Preferencia local mudou: redesenha quem tem efeito vivo. */
    refresh(): void {
        for (const shape of hpFxTracker.ids()) this.invalidateShape(shape as GlobalId);
        for (const shape of turnFxTracker.ids()) this.invalidateShape(shape as GlobalId);
        this.ensureLoop();
    }

    private invalidateShape(shape: GlobalId): void {
        const localId = getLocalId(shape, false);
        if (localId !== undefined) getShape(localId)?.invalidate(true);
    }

    /** Tokens com condicao animada ou girando ao cair e levantar. */
    private animatedShapeIds(now: number): GlobalId[] {
        const ids = new Set<GlobalId>();
        for (const shape of fallenTracker.ids()) {
            if (fallenTracker.animating(shape, now)) ids.add(shape as GlobalId);
        }
        if (tokenFxSettings.conditionFx) {
            for (const layer of floorState.raw.layers) {
                for (const shape of layer.shapesInSector) {
                    if (shape.hasAnimatedConditionFx()) {
                        const globalId = getGlobalId(shape.id);
                        if (globalId !== undefined) ids.add(globalId);
                    }
                }
            }
        }
        return [...ids];
    }

    private ensureLoop(): void {
        if (this.running) return;
        this.running = true;
        this.rafId = requestAnimationFrame(this.tick);
    }

    private stopLoop(): void {
        this.running = false;
        cancelAnimationFrame(this.rafId);
    }

    private tick = (): void => {
        const now = performance.now();
        const removed = [...hpFxTracker.prune(now), ...turnFxTracker.prune(now)];
        for (const shape of removed) this.invalidateShape(shape as GlobalId);
        for (const shape of hpFxTracker.ids()) this.invalidateShape(shape as GlobalId);
        for (const shape of turnFxTracker.ids()) this.invalidateShape(shape as GlobalId);
        const animated = this.animatedShapeIds(now);
        for (const shape of animated) this.invalidateShape(shape);

        if (hpFxTracker.size === 0 && turnFxTracker.size === 0 && animated.length === 0) {
            this.running = false;
            return;
        }
        this.rafId = requestAnimationFrame(this.tick);
    };
}

export const tokenFxSystem = new TokenFxSystem();
registerSystem("tokenFx", tokenFxSystem, false);

/**
 * Liga o loop quando um token com condicao animada entra ou muda.
 * Chamado na sincronizacao de condicoes e na carga da cena.
 */
export function wakeTokenFx(): void {
    tokenFxSystem.refresh();
}
