// Leitura e validacao da configuracao, so por variaveis de ambiente.
//
// Regras:
// - Nada de segredo no codigo nem no repositorio: token e segredo vem do
//   ambiente (arquivo .env local, fora do git).
// - Erro de configuracao e claro, em portugues, e nunca imprime o valor
//   do token nem do segredo, so o nome da variavel que falta ou esta torta.
// - Sem DISCORD_BRIDGE_SECRET a ponte nao roda: e o mesmo segredo que o
//   servidor do VTT espera no header X-Bridge-Secret.

const ID_RE = /^\d{5,25}$/;

export class ConfigError extends Error {
    constructor(problemas) {
        super(
            "Configuracao da ponte incompleta ou invalida:\n" +
                problemas.map((p) => `  - ${p}`).join("\n") +
                "\nConfira o arquivo .env desta pasta (modelo em .env.example).",
        );
        this.name = "ConfigError";
        this.problemas = problemas;
    }
}

function texto(env, nome) {
    const valor = env[nome];
    if (typeof valor !== "string") return "";
    return valor.trim();
}

function inteiroOpcional(env, nome, padrao, min, max, problemas) {
    const bruto = texto(env, nome);
    if (bruto === "") return padrao;
    const numero = Number(bruto);
    if (!Number.isInteger(numero) || numero < min || numero > max) {
        problemas.push(
            `${nome} precisa ser um numero inteiro entre ${min} e ${max} (milissegundos), ou ficar vazio para usar ${padrao}.`,
        );
        return padrao;
    }
    return numero;
}

// Recebe um objeto tipo process.env e devolve a configuracao pronta.
// Lanca ConfigError listando TODOS os problemas de uma vez, para nao
// precisar rodar, corrigir um, rodar de novo, corrigir outro.
export function loadConfig(env = process.env) {
    const problemas = [];
    const avisos = [];

    const token = texto(env, "DISCORD_BOT_TOKEN");
    if (token === "") {
        problemas.push("DISCORD_BOT_TOKEN esta vazio: cole o token do bot (aba Bot no portal de desenvolvedores do Discord).");
    }

    const guildId = texto(env, "DISCORD_GUILD_ID");
    if (!ID_RE.test(guildId)) {
        problemas.push("DISCORD_GUILD_ID precisa ser o ID numerico do servidor do Discord (so digitos).");
    }

    const voiceChannelId = texto(env, "DISCORD_VOICE_CHANNEL_ID");
    if (!ID_RE.test(voiceChannelId)) {
        problemas.push("DISCORD_VOICE_CHANNEL_ID precisa ser o ID numerico do canal de voz (so digitos).");
    }

    let vttBaseUrl = texto(env, "VTT_BASE_URL").replace(/\/+$/, "");
    if (vttBaseUrl === "") {
        problemas.push("VTT_BASE_URL esta vazio: informe o endereco do servidor do VTT, por exemplo http://localhost:8000.");
    } else {
        try {
            const url = new URL(vttBaseUrl);
            if (url.protocol !== "http:" && url.protocol !== "https:") {
                problemas.push("VTT_BASE_URL precisa comecar com http:// ou https://.");
            }
            // Normaliza sem barra final e sem query/fragmento.
            vttBaseUrl = (url.origin + url.pathname).replace(/\/+$/, "");
        } catch {
            problemas.push("VTT_BASE_URL nao e um endereco valido, por exemplo http://localhost:8000.");
        }
    }

    const room = texto(env, "VTT_ROOM").replace(/^\/+|\/+$/g, "");
    const partes = room.split("/");
    if (partes.length !== 2 || partes[0].trim() === "" || partes[1].trim() === "" || /\s/.test(room)) {
        problemas.push(
            "VTT_ROOM precisa estar no formato criador/nome-da-sala, o mesmo trecho de /game/<criador>/<sala>, sem espacos.",
        );
    }

    const secret = texto(env, "DISCORD_BRIDGE_SECRET");
    if (secret === "") {
        problemas.push(
            "DISCORD_BRIDGE_SECRET esta vazio: a ponte nao roda sem segredo. Use o mesmo valor configurado no servidor do VTT.",
        );
    } else if (secret.length < 16) {
        avisos.push(
            "DISCORD_BRIDGE_SECRET esta curto (menos de 16 caracteres). Gere um valor longo e aleatorio e use o mesmo nos dois lados.",
        );
    }

    // Heartbeat: o VTT expira o "falando" em 5 s sem repeticao, entao o
    // intervalo precisa ficar bem abaixo disso. Padrao 2 s.
    const heartbeatMs = inteiroOpcional(env, "DISCORD_BRIDGE_HEARTBEAT_MS", 2000, 500, 4000, problemas);
    const endDebounceMs = inteiroOpcional(env, "DISCORD_BRIDGE_END_DEBOUNCE_MS", 350, 0, 2000, problemas);

    if (problemas.length > 0) {
        throw new ConfigError(problemas);
    }

    return {
        token,
        guildId,
        voiceChannelId,
        vttBaseUrl,
        // Endpoint exato do contrato com o servidor do VTT.
        speakingUrl: `${vttBaseUrl}/api/discord-speaking`,
        room,
        secret,
        heartbeatMs,
        endDebounceMs,
        avisos,
    };
}
