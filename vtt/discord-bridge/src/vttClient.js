// Envio do estado falando/parou para o servidor do VTT.
//
// Contrato (ja implementado no servidor do VTT, usar exatamente assim):
//   POST /api/discord-speaking
//   Headers: Content-Type: application/json
//            X-Bridge-Secret: <DISCORD_BRIDGE_SECRET>
//   Corpo:   {"room":"criador/nome-da-sala","discordUserId":"...",
//             "discordUsername":"...","discordRoleIds":["..."],
//             "discordRoleColors":{"...":"#a855f7"},"speaking":true}
//   Sucesso: 200 {"ok":true}
//   Falha:   404 {"ok":false} generico, sem dizer o motivo (segredo
//            errado, sala errada e pessoa sem mapeamento sao iguais).
//
// O fetch e injetavel para testar sem rede. Esta funcao nunca lanca:
// devolve { ok, status } e quem chama decide o que logar. O segredo vai
// so no header, nunca no log.

export function createVttClient(options = {}) {
    const {
        speakingUrl,
        room,
        secret,
        fetchImpl = globalThis.fetch,
        timeoutMs = 3000,
    } = options;

    if (!speakingUrl || !room || !secret) {
        throw new TypeError("createVttClient precisa de speakingUrl, room e secret.");
    }
    if (typeof fetchImpl !== "function") {
        throw new TypeError("createVttClient precisa de um fetch (Node 22 ja traz um).");
    }

    async function sendSpeaking(evento) {
        const corpo = {
            room,
            discordUserId: evento.discordUserId,
            speaking: evento.speaking === true,
        };
        if (evento.discordUsername) corpo.discordUsername = evento.discordUsername;
        if (Array.isArray(evento.discordRoleIds) && evento.discordRoleIds.length > 0) {
            corpo.discordRoleIds = evento.discordRoleIds;
            if (evento.discordRoleColors && Object.keys(evento.discordRoleColors).length > 0) {
                corpo.discordRoleColors = evento.discordRoleColors;
            }
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        if (typeof timer.unref === "function") timer.unref();

        try {
            const resposta = await fetchImpl(speakingUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "X-Bridge-Secret": secret,
                },
                body: JSON.stringify(corpo),
                signal: controller.signal,
            });
            // Consome o corpo para liberar a conexao, sem usar o conteudo.
            if (resposta && typeof resposta.text === "function") {
                await resposta.text().catch(() => {});
            }
            return { ok: resposta.status === 200, status: resposta.status };
        } catch (erro) {
            // Rede fora, VTT desligado, timeout: tudo vira status 0.
            // A mensagem do erro nao carrega o segredo (ele vai no header).
            return { ok: false, status: 0, erro: erro && erro.name ? erro.name : "erro" };
        } finally {
            clearTimeout(timer);
        }
    }

    return { sendSpeaking };
}
