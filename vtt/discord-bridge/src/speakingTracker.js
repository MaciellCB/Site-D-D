// Maquina de estado "quem esta falando", uma entrada por pessoa.
//
// O que ela faz:
// - start(userId): a pessoa comecou a falar. Avisa na hora (speaking true)
//   e repete o aviso a cada heartbeatMs enquanto ela falar. O heartbeat e
//   obrigatorio no contrato com o VTT: sem repetir, o "falando" expira
//   sozinho em 5 segundos no servidor.
// - end(userId): a pessoa parou. Espera um debounce curto antes de avisar
//   speaking false, para o personagem nao piscar entre uma palavra e
//   outra. Se ela voltar a falar dentro da espera, nada e enviado.
// - stopAll(): manda speaking false de todo mundo que estava falando
//   (usado ao sair com SIGINT/SIGTERM e ao perder a conexao de voz).
//
// O que ela NAO faz: nao recebe, nao guarda e nao processa audio nenhum.
// So trabalha com ID, nome de usuario e o estado falando/parou.
//
// Timers sao injetaveis para os testes rodarem sem esperar tempo de verdade.

export function createSpeakingTracker(options = {}) {
    const {
        heartbeatMs = 2000,
        endDebounceMs = 350,
        onEvent,
        setIntervalImpl = setInterval,
        clearIntervalImpl = clearInterval,
        setTimeoutImpl = setTimeout,
        clearTimeoutImpl = clearTimeout,
    } = options;

    if (typeof onEvent !== "function") {
        throw new TypeError("createSpeakingTracker precisa de onEvent (funcao que recebe o evento).");
    }

    // userId -> { username, heartbeatTimer, endTimer }
    const falando = new Map();

    function emitir(userId, entrada, speaking) {
        const evento = { discordUserId: userId, speaking };
        if (entrada.username) evento.discordUsername = entrada.username;
        if (entrada.roles && entrada.roles.length > 0) {
            evento.discordRoleIds = entrada.roles.map((cargo) => cargo.id);
            const cores = {};
            for (const cargo of entrada.roles) {
                if (cargo.color) cores[cargo.id] = cargo.color;
            }
            if (Object.keys(cores).length > 0) evento.discordRoleColors = cores;
        }
        // onEvent pode ser assincrono; quem chama decide se espera.
        // Erro de envio nao pode derrubar a maquina de estado.
        try {
            return Promise.resolve(onEvent(evento)).catch(() => {});
        } catch {
            return Promise.resolve();
        }
    }

    function start(userId, username, roles) {
        if (!userId) return;
        const existente = falando.get(userId);
        if (existente) {
            // Ja estava falando: se havia um "parou" agendado, cancela.
            // O heartbeat continua, entao o VTT nao ve piscada nenhuma.
            if (existente.endTimer !== null) {
                clearTimeoutImpl(existente.endTimer);
                existente.endTimer = null;
            }
            if (username) existente.username = username;
            if (roles) existente.roles = roles;
            return;
        }

        const entrada = {
            username: username || null,
            roles: roles || null,
            heartbeatTimer: null,
            endTimer: null,
        };
        falando.set(userId, entrada);
        emitir(userId, entrada, true);
        entrada.heartbeatTimer = setIntervalImpl(() => {
            emitir(userId, entrada, true);
        }, heartbeatMs);
        // Nao segurar o processo vivo so por causa do heartbeat.
        if (entrada.heartbeatTimer && typeof entrada.heartbeatTimer.unref === "function") {
            entrada.heartbeatTimer.unref();
        }
    }

    function end(userId) {
        const entrada = falando.get(userId);
        if (!entrada || entrada.endTimer !== null) return;

        const confirmarParada = () => {
            // Pode ter voltado a falar ou sido removido no meio da espera.
            if (falando.get(userId) !== entrada) return;
            falando.delete(userId);
            if (entrada.heartbeatTimer !== null) clearIntervalImpl(entrada.heartbeatTimer);
            emitir(userId, entrada, false);
        };

        if (endDebounceMs <= 0) {
            confirmarParada();
            return;
        }
        entrada.endTimer = setTimeoutImpl(confirmarParada, endDebounceMs);
        if (entrada.endTimer && typeof entrada.endTimer.unref === "function") {
            entrada.endTimer.unref();
        }
    }

    // Nome de usuario pode chegar depois do start (busca assincrona).
    // Atualiza a entrada para os proximos heartbeats levarem o nome junto.
    // O ID manda no mapeamento do VTT, o nome e so um reforco.
    function setUsername(userId, username) {
        const entrada = falando.get(userId);
        if (entrada && username) entrada.username = username;
    }

    // Cargos podem chegar depois do start (busca do membro) ou mudar
    // no meio da fala. Atualiza e avisa na hora, para o personagem
    // trocar sem esperar o proximo heartbeat.
    function setRoles(userId, roles) {
        const entrada = falando.get(userId);
        if (!entrada || !roles) return;
        const antes = JSON.stringify(entrada.roles || []);
        entrada.roles = roles;
        if (JSON.stringify(roles) !== antes) emitir(userId, entrada, true);
    }

    function isSpeaking(userId) {
        return falando.has(userId);
    }

    function speakingUserIds() {
        return [...falando.keys()];
    }

    // Manda speaking false de todo mundo e limpa os timers.
    // Devolve uma promessa que resolve quando os envios terminam
    // (com sucesso ou nao), para a saida limpa poder esperar um pouco.
    function stopAll() {
        const envios = [];
        for (const [userId, entrada] of falando) {
            if (entrada.heartbeatTimer !== null) clearIntervalImpl(entrada.heartbeatTimer);
            if (entrada.endTimer !== null) clearTimeoutImpl(entrada.endTimer);
            envios.push(emitir(userId, entrada, false));
        }
        falando.clear();
        return Promise.allSettled(envios);
    }

    return { start, end, setUsername, setRoles, isSpeaking, speakingUserIds, stopAll };
}
