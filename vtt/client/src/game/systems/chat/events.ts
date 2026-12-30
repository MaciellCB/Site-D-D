import type { ApiChatMessageUpdate, ApiChatMessage } from "../../../apiTypes";
import { socket } from "../../api/socket";

import { chatSystem } from ".";

socket.on("Chat.Add", (data: ApiChatMessage) => {
    chatSystem.addMessage(data.id, data.author, data.data, false, data.to ?? undefined);
});

socket.on("Chat.Message.Update", (data: ApiChatMessageUpdate) => {
    chatSystem.updateImage(data.id, data.message);
});

socket.on("Chat.Whisper.Undelivered", (data: { id: string; to: string }) => {
    chatSystem.addSystemMessage(
        `Sussurro nao entregue: ${data.to} nao esta na sala agora. A mensagem nao foi enviada.`,
    );
});
