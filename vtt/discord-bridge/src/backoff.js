// Espera crescente para reconexao (backoff exponencial com variacao).
// Funcao pura: recebe a tentativa e devolve quantos ms esperar.
// A variacao (jitter) evita que tudo tente reconectar no mesmo instante
// depois de uma queda do Discord ou da rede.

export function backoffDelayMs(attempt, options = {}) {
    const {
        baseMs = 1000,
        maxMs = 60000,
        factor = 2,
        jitterRatio = 0.2,
        random = Math.random,
    } = options;

    const tentativa = Number.isInteger(attempt) && attempt > 0 ? attempt : 0;
    const semVariacao = Math.min(maxMs, baseMs * factor ** tentativa);
    if (jitterRatio <= 0) return Math.round(semVariacao);

    const variacao = semVariacao * jitterRatio;
    const comVariacao = semVariacao - variacao + random() * variacao * 2;
    return Math.max(0, Math.round(comVariacao));
}
