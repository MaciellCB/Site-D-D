import { g2l, l2g } from "../../../core/conversions";
import { toLP } from "../../../core/geometry";
import type { GlobalId, LocalId } from "../../../core/id";
import { getGlobalId, getShape } from "../../id";
import { accessSystem } from "../access";
import { floorState } from "../floors/state";
import { gameState } from "../game/state";
import { playerSystem } from "../players";
import { sendTokenReaction } from "../speaking/emits";
import type { ReactionKind } from "../speaking/logic";

import { reactionLimiter, reactionWheelState } from "./state";

/**
 * Abertura da roda de reacoes e envio com limite contra spam.
 * So dono de verdade ou mestre reage, igual a reacao rapida que ja
 * existia; o servidor confere a permissao e o limite de novo.
 */

export function canReactTo(shapeId: LocalId): boolean {
    if (gameState.raw.isDm) return true;
    const username = playerSystem.getCurrentPlayer()?.name;
    return username !== undefined && accessSystem.getAccess(shapeId, username)?.edit === true;
}

/** Abre a roda sobre o token. Devolve false sem permissao ou sem token. */
export function openReactionWheel(shapeId: LocalId): boolean {
    const shape = getShape(shapeId);
    const globalId = getGlobalId(shapeId);
    if (shape === undefined || globalId === undefined || !canReactTo(shapeId)) return false;
    const center = g2l(shape.center);
    reactionWheelState.shape = globalId;
    // Roda inteira na tela, mesmo com o token colado na borda.
    reactionWheelState.x = Math.min(Math.max(center.x, 96), Math.max(96, window.innerWidth - 96));
    reactionWheelState.y = Math.min(Math.max(center.y, 96), Math.max(96, window.innerHeight - 96));
    return true;
}

/**
 * Toque longo no token: acha o token de cima naquele ponto da tela e
 * abre a roda nele. Sem token ou sem permissao, nao faz nada.
 */
export function openReactionWheelAt(clientX: number, clientY: number): boolean {
    const layer = floorState.currentLayer.value;
    if (layer === undefined) return false;
    const point = l2g(toLP(clientX, clientY));
    const shapes = layer.getShapes({ onlyInView: true }).filter((sh) => !(sh.options.skipDraw ?? false));
    for (let i = shapes.length - 1; i >= 0; i--) {
        const shape = shapes[i]!;
        if (shape.contains(point)) return openReactionWheel(shape.id);
    }
    return false;
}

/**
 * Envia a reacao respeitando o limite simples do cliente (uma a cada
 * 800 ms por token). Devolve false quando o limite segurou.
 */
export function sendReactionLimited(shape: GlobalId, kind: ReactionKind): boolean {
    if (!reactionLimiter.allow(shape, performance.now())) return false;
    sendTokenReaction({ shape, kind });
    return true;
}
