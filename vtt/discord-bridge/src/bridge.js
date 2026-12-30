// Cola entre os eventos de "falando" do Discord e o envio para o VTT.
//
// Esta camada nao conhece o discord.js: recebe start/end por ID de
// usuario (quem chama e o index.js, a partir do receiver.speaking) e
// cuida de heartbeat, debounce e log curto em portugues.
//
// Privacidade: aqui so passa ID, nome de usuario, IDs de cargo e
// falando/parou.
// Nenhum audio entra, e gravado, transcrito ou guardado, em camada
// nenhuma da ponte. O log nunca mostra token, segredo nem voz.

import { createSpeakingTracker } from "./speakingTracker.js";
import { createVttClient } from "./vttClient.js";

export function createBridge(options = {}) {
    const {
        config,
        fetchImpl,
        logger = console,
        agora = Date.now,
        timers = {},
    } = options;

    if (!config) throw new TypeError("createBridge precisa da configuracao (loadConfig).");

    const vtt = createVttClient({
        speakingUrl: config.speakingUrl,
        room: config.room,
        secret: config.secret,
        fetchImpl,
    });

    // Aviso de falha no maximo uma vez a cada 30 s por tipo, para o log
    // nao virar enxurrada de heartbeat recusado. O VTT responde 404
    // generico para tudo, entao o aviso lista o que conferir.
    const ultimoAviso = new Map();
    function avisarComFreio(chave, mensagem) {
        const instante = agora();
        const anterior = ultimoAviso.get(chave);
        if (anterior !== undefined && instante - anterior < 30000) return;
        ultimoAviso.set(chave, instante);
        logger.warn(mensagem);
    }

    async function enviar(evento) {
        const resultado = await vtt.sendSpeaking(evento);
        if (resultado.ok) return resultado;
        if (resultado.status === 404) {
            avisarComFreio(
                "recusado",
                "[ponte] O VTT recusou o aviso (404). Confira: DISCORD_BRIDGE_SECRET igual nos dois lados, " +
                    "VTT_ROOM certo e a pessoa ou o cargo dela mapeado na aba Discord (falando) das configuracoes do mestre.",
            );
        } else {
            avisarComFreio(
                "rede",
                `[ponte] Nao consegui falar com o VTT em ${config.vttBaseUrl} (status ${resultado.status}). ` +
                    "Ele esta rodando? O aviso de falando expira sozinho no servidor, sem travar a mesa.",
            );
        }
        return resultado;
    }

    const tracker = createSpeakingTracker({
        heartbeatMs: config.heartbeatMs,
        endDebounceMs: config.endDebounceMs,
        onEvent: enviar,
        ...timers,
    });

    return {
        // Chamados pelo index.js a partir do receiver.speaking.
        speakingStarted(userId, username, roles) {
            tracker.start(userId, username, roles);
        },
        speakingEnded(userId) {
            tracker.end(userId);
        },
        setUsername(userId, username) {
            tracker.setUsername(userId, username);
        },
        setRoles(userId, roles) {
            tracker.setRoles(userId, roles);
        },
        speakingUserIds() {
            return tracker.speakingUserIds();
        },
        isSpeaking(userId) {
            return tracker.isSpeaking(userId);
        },
        // Saida limpa e perda de conexao: avisa que todo mundo parou.
        stopAll() {
            return tracker.stopAll();
        },
    };
}
