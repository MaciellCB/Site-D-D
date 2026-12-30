import type { GlobalId } from "../../../core/id";
import { wrapSocket, wrapSocketWithAck, wrapSocketWithDataAck } from "../../api/socket";

import type { ReactionKind } from "./logic";
import type { DiscordSpeakingDm, DiscordSpeakingMappingInput, MappingResult, SpeakingAsResult } from "./models";

/** Teste do mestre: simula falando num token, sem Discord. */
export const sendSpeakingTest = wrapSocket<{ shape: GlobalId; speaking: boolean }>("Speaking.Test");

/** Reacao rapida sobre o token selecionado (dono ou mestre, servidor confere). */
export const sendTokenReaction = wrapSocket<{ shape: GlobalId; kind: ReactionKind }>("Token.Reaction");

export const sendListDiscordMappings = wrapSocketWithAck<MappingResult>("Speaking.Mappings.List");
export const sendAddDiscordMapping = wrapSocketWithDataAck<DiscordSpeakingMappingInput, MappingResult>(
    "Speaking.Mappings.Add",
);
export const sendRemoveDiscordMapping = wrapSocketWithDataAck<{ id: number }, MappingResult>(
    "Speaking.Mappings.Remove",
);

export const sendMoveDiscordMapping = wrapSocketWithDataAck<{ id: number; direction: "up" | "down" }, MappingResult>(
    "Speaking.Mappings.Move",
);
export const sendSetDiscordDm = wrapSocketWithDataAck<DiscordSpeakingDm, MappingResult>("Speaking.DmIdentity.Set");

/** Mestre falando como NPC: fixar, segurar e sugestao da iniciativa. */
export const sendSpeakingAsPin = wrapSocketWithDataAck<{ shape: GlobalId | null }, SpeakingAsResult>(
    "Speaking.As.Pin",
);
export const sendSpeakingAsHold = wrapSocketWithDataAck<{ shape: GlobalId | null }, SpeakingAsResult>(
    "Speaking.As.Hold",
);
export const sendSpeakingAsInitiative = wrapSocketWithDataAck<{ shape: GlobalId | null }, SpeakingAsResult>(
    "Speaking.As.Initiative",
);
