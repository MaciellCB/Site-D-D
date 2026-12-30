import { wrapSocketWithAck, wrapSocketWithDataAck } from "../../api/socket";

import type { FocusAck } from "./models";

/** Estado atual do foco em quem fala, ao entrar ou reconectar. */
export const sendFocusStateRequest = wrapSocketWithAck<FocusAck>("Focus.State.Request");

/** Mestre liga ou desliga o foco em quem fala para a sala toda. */
export const sendSpeakerFocusSet = wrapSocketWithDataAck<{ enabled: boolean }, FocusAck>("Focus.Speaker.Set");

/** Mestre puxa a atencao de todo mundo para um ponto do mapa. */
export const sendFocusPoint = wrapSocketWithDataAck<{ x: number; y: number; floor: string | null }, FocusAck>(
    "Focus.Point",
);
