// Relogio falso para os testes: avanca o tempo na mao, sem esperar
// de verdade. Compativel com as assinaturas de setTimeout/setInterval.

export function createFakeTimers() {
    let agora = 0;
    let proximoId = 1;
    const timers = new Map(); // id -> { fn, disparaEm, intervalo|null }

    function setTimeoutImpl(fn, ms) {
        const id = proximoId++;
        timers.set(id, { fn, disparaEm: agora + ms, intervalo: null });
        return id;
    }

    function setIntervalImpl(fn, ms) {
        const id = proximoId++;
        timers.set(id, { fn, disparaEm: agora + ms, intervalo: ms });
        return id;
    }

    function clearImpl(id) {
        timers.delete(id);
    }

    // Avanca o relogio disparando tudo que vencer no caminho, em ordem.
    function advance(ms) {
        const alvo = agora + ms;
        for (;;) {
            let escolhido = null;
            for (const [id, timer] of timers) {
                if (timer.disparaEm <= alvo && (!escolhido || timer.disparaEm < escolhido.timer.disparaEm)) {
                    escolhido = { id, timer };
                }
            }
            if (!escolhido) break;
            agora = escolhido.timer.disparaEm;
            if (escolhido.timer.intervalo === null) {
                timers.delete(escolhido.id);
            } else {
                escolhido.timer.disparaEm = agora + escolhido.timer.intervalo;
            }
            escolhido.timer.fn();
        }
        agora = alvo;
    }

    return {
        setTimeoutImpl,
        setIntervalImpl,
        clearTimeoutImpl: clearImpl,
        clearIntervalImpl: clearImpl,
        advance,
        pendingCount: () => timers.size,
    };
}
