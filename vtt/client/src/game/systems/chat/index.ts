import { registerSystem } from "../../../core/systems";
import type { System, SystemClearReason } from "../../../core/systems/models";

import { sendChatMessage } from "./emits";
import { chatMarkDown } from "./md";
import { chatState } from "./state";

const { mutableReactive: $ } = chatState;

// Teto de mensagens guardadas e renderizadas: sessao longa nao pode
// crescer sem limite nem travar a tela. O historico visivel recente
// continua inteiro.
export const MAX_CHAT_MESSAGES = 300;

class ChatSystem implements System {
    clear(reason: SystemClearReason): void {
        if (reason === "full-loading") $.messages = [];
    }

    addMessage(id: string, author: string, data: string[], sync: boolean, to?: string): void {
        const message = {
            id,
            author,
            content: chatMarkDown.render(data.join("")),
            ...(to ? { to } : {}),
        };

        if (sync) sendChatMessage({ id, author, data, ...(to ? { to } : {}) });

        $.messages.push(message);
        if ($.messages.length > MAX_CHAT_MESSAGES) {
            $.messages.splice(0, $.messages.length - MAX_CHAT_MESSAGES);
        }
    }

    addSystemMessage(text: string): void {
        this.addMessage(`sistema-${Date.now()}`, "Sistema", [text], false);
    }

    updateImage(id: string, content: string): void {
        const message = $.messages.findLast((m) => m.id === id);
        if (message) {
            message.content = chatMarkDown.render(content);
        }
    }
}

export const chatSystem = new ChatSystem();
registerSystem("chat", chatSystem, false, chatState);
