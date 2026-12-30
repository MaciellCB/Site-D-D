// Ponte entre o canal de voz do Discord e o VTT: ponto de entrada.
//
// O que a ponte faz, e so isso:
// - Entra no canal de voz configurado, mutada (selfMute) e sem se
//   ensurdecer (selfDeaf false), porque precisa perceber quem fala.
// - Escuta os eventos "comecou a falar" e "parou de falar" do receiver
//   de voz, por usuario, e avisa o VTT com heartbeat enquanto a pessoa
//   fala. O personagem dela pula um pouquinho e ganha um anel verde.
// - Junto vao os IDs dos cargos da pessoa naquele servidor, para o
//   VTT identificar o personagem pelo cargo, sem mapear pessoa por
//   pessoa. Os cargos vem da busca de um membro so (Get Guild Member),
//   que funciona sem a intent privilegiada Server Members Intent
//   (GuildMembers): ela so seria precisa para eventos de membro e
//   lista completa, que a ponte nao usa.
//
// O que a ponte NAO faz, de proposito:
// - Nao grava audio. Nao transcreve. Nao guarda voz de ninguem.
// - Nenhum stream de audio e aberto ou consumido: o codigo nunca chama
//   receiver.subscribe. So o evento de falando do receiver e usado,
//   que e o mesmo sinal que acende o anel verde no proprio Discord.
// - Todo mundo da mesa precisa saber que o bot esta no canal detectando
//   quem fala, mesmo sem gravar nada. Avise a mesa antes de usar.
//
// Configuracao so por variaveis de ambiente (veja .env.example).
// Sem DISCORD_BRIDGE_SECRET a ponte nao roda.

import { Client, Events, GatewayIntentBits } from "discord.js";
import { VoiceConnectionStatus, entersState, joinVoiceChannel } from "@discordjs/voice";

import { loadConfig, ConfigError } from "./config.js";
import { createBridge } from "./bridge.js";
import { createFollowMaster } from "./followMaster.js";
import { backoffDelayMs } from "./backoff.js";

function log(mensagem) {
    console.log(`[ponte] ${mensagem}`);
}

let config;
try {
    config = loadConfig();
} catch (erro) {
    if (erro instanceof ConfigError) {
        console.error(`[ponte] ${erro.message}`);
        process.exit(1);
    }
    throw erro;
}
for (const aviso of config.avisos) console.warn(`[ponte] Aviso: ${aviso}`);

const bridge = createBridge({ config });

// So as intencoes minimas: ver o servidor e os estados de voz.
// Nenhuma intencao privilegiada, nada de ler mensagens. Em especial,
// nao precisa ligar a Server Members Intent no portal: os cargos de
// quem fala vem da busca individual do membro, nao da lista completa.
const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});

let connection = null;
let generation = 0; // invalida handlers de conexoes antigas
let reconnectAttempt = 0;
let reconnectTimer = null;
let shuttingDown = false;

// Cache simples de nomes de usuario ja resolvidos (ID -> nome).
// O ID e o que manda no mapeamento do VTT; o nome vai junto como reforco.
const usernameCache = new Map();

function usernameConhecido(userId) {
    const emCache = usernameCache.get(userId);
    if (emCache) return emCache;
    const membro = client.guilds.cache.get(config.guildId)?.members.cache.get(userId);
    if (membro) {
        usernameCache.set(userId, membro.user.username);
        return membro.user.username;
    }
    return undefined;
}

// Cargos do membro em cache, sem o @everyone (que tem o ID do
// servidor). Cor vai junto quando o cargo tem cor, para o VTT guardar
// para o anel de falando. So ID e cor, nada de audio.
function cargosDoMembro(membro) {
    if (!membro) return undefined;
    const cargos = [];
    for (const cargo of membro.roles.cache.values()) {
        if (cargo.id === config.guildId) continue;
        const entrada = { id: cargo.id };
        if (cargo.hexColor && cargo.hexColor !== "#000000") entrada.color = cargo.hexColor;
        cargos.push(entrada);
    }
    return cargos;
}

function cargosConhecidos(userId) {
    const membro = client.guilds.cache.get(config.guildId)?.members.cache.get(userId);
    return cargosDoMembro(membro);
}

// Busca o membro de verdade ao comecar a falar, para cargo trocado
// valer sem remapear. Get Guild Member funciona sem a intent
// privilegiada Server Members Intent. Se a busca falhar, vale o cache.
function resolverMembroDepois(userId) {
    const guild = client.guilds.cache.get(config.guildId);
    if (!guild) return;
    guild.members
        .fetch({ user: userId, force: true })
        .then((membro) => {
            usernameCache.set(userId, membro.user.username);
            bridge.setUsername(userId, membro.user.username);
            bridge.setRoles(userId, cargosDoMembro(membro));
        })
        .catch(() => {
            // Sem busca, o ID e os cargos em cache ainda resolvem.
            if (!usernameCache.has(userId)) {
                client.users
                    .fetch(userId)
                    .then((usuario) => {
                        usernameCache.set(userId, usuario.username);
                        bridge.setUsername(userId, usuario.username);
                    })
                    .catch(() => {});
            }
        });
}

function ehBotConhecido(userId) {
    if (client.user && userId === client.user.id) return true;
    const membro = client.guilds.cache.get(config.guildId)?.members.cache.get(userId);
    return Boolean(membro && membro.user.bot);
}

function agendarReconectar(motivo) {
    if (shuttingDown || reconnectTimer !== null) return;
    // Seguindo o mestre, so reconecta se ele continua num canal
    // permitido. Se ele saiu, quem chama de volta e a entrada dele.
    if (config.seguirMestre && !follow.deveReconectar()) {
        log("O mestre nao esta em canal permitido, esperando ele entrar para acompanhar.");
        return;
    }
    const espera = backoffDelayMs(reconnectAttempt);
    reconnectAttempt += 1;
    log(`${motivo} Tentando de novo em ${Math.round(espera / 1000)} s.`);
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        const destino = config.seguirMestre ? follow.canalDesejado() : config.voiceChannelId;
        if (!destino) return;
        conectarVoz(destino).catch((erro) => agendarReconectar(`Falha ao reconectar (${erro.message}).`));
    }, espera);
}

async function conectarVoz(canalId = config.voiceChannelId) {
    if (shuttingDown) return;
    generation += 1;
    const minhaGeracao = generation;

    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    if (!guild) {
        agendarReconectar(
            "Nao achei o servidor do Discord (DISCORD_GUILD_ID). O bot ja foi convidado para esse servidor?",
        );
        return;
    }

    const canal = await guild.channels.fetch(canalId).catch(() => null);
    if (!canal || !canal.isVoiceBased()) {
        agendarReconectar(
            "Nao achei o canal de voz configurado, ou ele nao e um canal de voz. " +
                "Confira o ID (DISCORD_VOICE_CHANNEL_ID ou DISCORD_VOICE_CHANNEL_IDS) e se o bot tem permissao de ver o canal.",
        );
        return;
    }

    connection = joinVoiceChannel({
        channelId: canal.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        // selfDeaf false: precisa perceber quem fala.
        // selfMute true: o bot nunca fala, so escuta o sinal de falando.
        selfDeaf: false,
        selfMute: true,
    });
    const conn = connection;

    // So o evento de falando do receiver. Nenhum stream de audio e
    // aberto aqui, de proposito: nada de gravar, transcrever ou guardar.
    conn.receiver.speaking.on("start", (userId) => {
        if (minhaGeracao !== generation || ehBotConhecido(userId)) return;
        bridge.speakingStarted(userId, usernameConhecido(userId), cargosConhecidos(userId));
        resolverMembroDepois(userId);
    });
    conn.receiver.speaking.on("end", (userId) => {
        if (minhaGeracao !== generation) return;
        bridge.speakingEnded(userId);
    });

    conn.on("error", (erro) => {
        log(`Erro na conexao de voz: ${erro.message}`);
    });

    conn.on(VoiceConnectionStatus.Disconnected, async () => {
        if (minhaGeracao !== generation || shuttingDown) return;
        try {
            // Pode ser so uma troca de canal ou reconexao rapida do Discord.
            await Promise.race([
                entersState(conn, VoiceConnectionStatus.Signalling, 5000),
                entersState(conn, VoiceConnectionStatus.Connecting, 5000),
            ]);
        } catch {
            if (minhaGeracao !== generation || shuttingDown) return;
            // Caiu de verdade: avisa o VTT que todo mundo parou (para
            // ninguem ficar "falando" preso) e reconecta com espera
            // crescente.
            await bridge.stopAll().catch(() => {});
            try {
                conn.destroy();
            } catch {
                // Ja estava destruida.
            }
            if (connection === conn) connection = null;
            // Seguindo o mestre e ele ja saiu: nao reconectar para
            // canal vazio, esperar ele entrar de novo.
            if (config.seguirMestre && !follow.deveReconectar()) return;
            agendarReconectar("Conexao de voz caiu.");
        }
    });

    try {
        await entersState(conn, VoiceConnectionStatus.Ready, 20000);
        if (minhaGeracao !== generation) return;
        reconnectAttempt = 0;
        log(
            `No canal de voz "${canal.name}", mutada, so detectando quem fala (sem gravar audio). ` +
                `Avisando o VTT em ${config.vttBaseUrl}, sala ${config.room}.`,
        );
    } catch {
        if (minhaGeracao !== generation || shuttingDown) return;
        try {
            conn.destroy();
        } catch {
            // Ja estava destruida.
        }
        if (connection === conn) connection = null;
        agendarReconectar("A conexao de voz nao ficou pronta a tempo.");
    }
}

// Modo seguir o mestre: um bot so nao fica em dois canais do mesmo
// servidor ao mesmo tempo, entao ele acompanha o mestre entre os
// canais permitidos. Ao trocar ou sair, avisa o VTT que quem falava
// no canal anterior parou, para ninguem ficar pulando fantasma.
async function sairDoCanal() {
    if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
    }
    generation += 1;
    await bridge.stopAll().catch(() => {});
    try {
        if (connection) connection.destroy();
    } catch {
        // Ja estava destruida.
    }
    connection = null;
}

const follow = createFollowMaster({
    allowedChannelIds: config.voiceChannelIds,
    entrar: async (canalId) => {
        if (connection) await sairDoCanal();
        await conectarVoz(canalId);
    },
    sair: async () => {
        await sairDoCanal();
    },
});

// Quem esta falando tem o membro buscado de novo a cada 10 s, para
// trocar o cargo no meio da fala trocar o personagem sem remapear.
const cargosTimer = setInterval(() => {
    for (const userId of bridge.speakingUserIds()) resolverMembroDepois(userId);
}, 10000);
if (typeof cargosTimer.unref === "function") cargosTimer.unref();

client.once(Events.ClientReady, async (pronto) => {
    if (!config.seguirMestre) {
        log(`Bot conectado ao Discord como ${pronto.user.username}. Entrando no canal de voz...`);
        conectarVoz().catch((erro) => agendarReconectar(`Falha ao entrar no canal de voz (${erro.message}).`));
        return;
    }
    log(
        `Bot conectado ao Discord como ${pronto.user.username}. ` +
            `Seguindo o mestre entre ${config.voiceChannelIds.length} canal(is) permitido(s).`,
    );
    // Se o mestre ja estiver num canal permitido, entra direto nele.
    // Senao, espera ele entrar: o evento de estado de voz chama.
    const guild = await client.guilds.fetch(config.guildId).catch(() => null);
    const membro = guild
        ? await guild.members.fetch(config.masterUserId).catch(() => null)
        : null;
    const canalDoMestre = membro?.voice?.channelId || null;
    if (canalDoMestre && config.voiceChannelIds.includes(canalDoMestre)) {
        log("O mestre ja esta num canal permitido, entrando nele.");
        follow.mestreNoCanal(canalDoMestre, "inicial");
    } else {
        log("O mestre nao esta em canal permitido agora, esperando ele entrar para acompanhar.");
    }
});

// Acompanha o mestre trocando de canal, entrando e saindo de voz.
client.on(Events.VoiceStateUpdate, (_antes, depois) => {
    if (!config.seguirMestre || shuttingDown) return;
    const userId = depois.id || depois.member?.id;
    if (userId !== config.masterUserId) return;
    if (depois.guild && depois.guild.id !== config.guildId) return;
    follow.mestreNoCanal(depois.channelId || null);
});

client.on(Events.Error, (erro) => {
    log(`Erro no cliente do Discord: ${erro.message}`);
});

async function sairLimpo(sinal) {
    if (shuttingDown) {
        // Segundo sinal: sai na marra.
        process.exit(1);
    }
    shuttingDown = true;
    log(`Recebi ${sinal}, saindo. Avisando o VTT que quem falava parou...`);
    if (reconnectTimer !== null) clearTimeout(reconnectTimer);
    generation += 1;
    // Espera os "parou" sairem, mas sem travar a saida para sempre.
    await Promise.race([
        bridge.stopAll().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
    try {
        if (connection) connection.destroy();
    } catch {
        // Ja estava destruida.
    }
    client.destroy();
    log("Ponte desligada.");
    process.exit(0);
}

process.on("SIGINT", () => sairLimpo("SIGINT"));
process.on("SIGTERM", () => sairLimpo("SIGTERM"));

client.login(config.token).catch((erro) => {
    // Nao imprime o token, so a orientacao.
    console.error(
        `[ponte] Nao consegui entrar no Discord (${erro.message}). ` +
            "Confira o DISCORD_BOT_TOKEN no .env: e o token da aba Bot, nao o segredo do cliente nem a chave publica.",
    );
    process.exit(1);
});
