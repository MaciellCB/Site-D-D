import { socket } from "../../api/socket";

import type { ReactionSetEvent, SpeakingSetEvent } from "./models";

import { REACTION_KINDS } from "./logic";

import { speakingSystem } from ".";
import { clearSpeakingAs, stopSpeakingAsHold } from "./as";

socket.on("Speaking.Set", (data: SpeakingSetEvent) => {
    if (typeof data?.shape !== "string" || typeof data.speaking !== "boolean") return;
    speakingSystem.setSpeaking(data.shape, data.speaking, data.ttlMs);
});

socket.on("Token.Reaction.Set", (data: ReactionSetEvent) => {
    if (typeof data?.shape !== "string") return;
    if (!REACTION_KINDS.includes(data.kind)) return;
    speakingSystem.setReaction(data.shape, data.kind, data.ttlMs);
});

// Desconectou, limpou: ao voltar, ninguem esta falando ate o proximo evento.
socket.on("disconnect", () => {
    speakingSystem.clear();
    stopSpeakingAsHold();
});

// Troca de cena limpa o falando-como, sem fantasma fixado.
socket.on("Location.Set", () => {
    clearSpeakingAs();
});
