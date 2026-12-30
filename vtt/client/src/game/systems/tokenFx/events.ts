import type { GlobalId } from "../../../core/id";
import { socket } from "../../api/socket";
import { getLocalId, getShape } from "../../id";

import { tokenFxSystem, wakeTokenFx } from ".";

/**
 * Vida vinda da ficha do site: observa a diferenca aplicada. O tracker
 * HP costuma chegar junto com o mesmo valor; a memoria de vida faz a
 * segunda chegada nao disparar de novo.
 */
socket.on("Character.Ficha.Sync", (data: { shape?: unknown; ficha?: { vidaAtual?: unknown } | undefined }) => {
    if (typeof data?.shape !== "string") return;
    const vida = data.ficha?.vidaAtual;
    if (typeof vida !== "number" || !Number.isFinite(vida)) return;
    tokenFxSystem.observeHp(data.shape as GlobalId, vida);
});

// Condicao mudou: redesenha o corpo e acorda o loop dos efeitos
// animados (amedrontado, concentrando, giro do caido).
function onConditionSync(data: { shape?: unknown }): void {
    if (typeof data?.shape !== "string") return;
    const localId = getLocalId(data.shape as GlobalId, false);
    if (localId !== undefined) getShape(localId)?.invalidate(true);
    wakeTokenFx();
}

socket.on("Character.Condition.Sync", onConditionSync);
socket.on("Character.Condition.Toggle", onConditionSync);

socket.on("disconnect", () => {
    tokenFxSystem.clear();
});
