import { socket } from "../../api/socket";
import { SPEAKING_TTL_MS } from "../speaking/logic";
import type { SpeakingSetEvent } from "../speaking/models";

import { sendFocusStateRequest } from "./emits";
import type { FocusPointSetEvent, SpeakerFocusSetEvent } from "./models";

import { focusSystem } from ".";

// Mesmo evento do personagem pulando: sem mapeamento no Discord nao
// ha evento, e sem evento nao ha foco em quem fala.
socket.on("Speaking.Set", (data: SpeakingSetEvent) => {
    if (typeof data?.shape !== "string" || typeof data.speaking !== "boolean") return;
    focusSystem.onSpeaking(data.shape, data.speaking, data.ttlMs ?? SPEAKING_TTL_MS);
});

socket.on("Focus.Speaker.Set", (data: SpeakerFocusSetEvent) => {
    if (typeof data?.enabled !== "boolean") return;
    focusSystem.setSpeakerFocusEnabled(data.enabled);
});

socket.on("Focus.Point.Set", (data: FocusPointSetEvent) => {
    if (typeof data?.x !== "number" || typeof data.y !== "number") return;
    if (data.floor !== null && typeof data.floor !== "string") return;
    if (typeof data.locationId !== "number") return;
    focusSystem.onFocusPoint(data);
});

// Entrou ou reconectou: pergunta o estado da sala, para quem chega
// depois tambem ver o foco em quem fala ligado e poder pausar.
socket.on("connect", () => {
    void sendFocusStateRequest()
        .then((result) => {
            if (result.ok && typeof result.enabled === "boolean") {
                focusSystem.setSpeakerFocusEnabled(result.enabled);
            }
        })
        .catch(() => {
            // Servidor antigo sem foco: segue desligado, sem quebrar.
        });
});

socket.on("disconnect", () => {
    focusSystem.setSpeakerFocusEnabled(false);
    focusSystem.cancelPicking();
    focusSystem.cancelGlideForUser();
});

// Pegou o mapa ou deu zoom no meio do deslize: a mao do jogador
// vence e a camera para onde ele mandou.
function cancelOnCanvasInput(event: Event): void {
    if (event.target instanceof HTMLElement && event.target.tagName === "CANVAS") {
        focusSystem.cancelGlideForUser();
    }
}
window.addEventListener("pointerdown", cancelOnCanvasInput, true);
window.addEventListener("wheel", cancelOnCanvasInput, { capture: true, passive: true });
