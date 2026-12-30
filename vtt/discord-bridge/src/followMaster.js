// Modo seguir o mestre: decisao de em qual canal de voz o bot fica.
//
// A mesa pode jogar em mais de um canal de voz do mesmo servidor,
// mas um bot so nao fica em dois canais do mesmo servidor ao mesmo
// tempo. Entao a ponte segue o mestre: entra no canal permitido onde
// ele estiver, acompanha quando ele trocar entre os permitidos e
// sai quando ele sair de voz ou for para um canal fora da lista.
//
// Esta camada nao conhece o discord.js: recebe o canal atual do
// mestre (ou null) e chama entrar/sair, que quem implementa e o
// index.js. Assim a decisao e testavel com eventos falsos.
//
// Limite honesto: grupo dividido em dois canais ao mesmo tempo so
// tem um canal ouvido, o do mestre. Ouvir todos ao mesmo tempo
// pediria um bot e uma copia da ponte por canal.

export function createFollowMaster(options = {}) {
    const {
        allowedChannelIds = [],
        entrar,
        sair,
        logger = console,
    } = options;

    if (typeof entrar !== "function" || typeof sair !== "function") {
        throw new TypeError("createFollowMaster precisa de entrar(canalId, motivo) e sair(motivo).");
    }
    const permitidos = new Set(allowedChannelIds);

    // Canal onde o bot esta (ou esta entrando) e canal onde o mestre
    // esta agora, se for permitido.
    let canalAtual = null;
    let canalDesejado = null;
    // Fila para trocas rapidas nao se atropelarem: cada decisao roda
    // depois da anterior, sempre olhando o desejo mais recente.
    let fila = Promise.resolve();

    function log(mensagem) {
        if (logger && typeof logger.log === "function") logger.log(`[ponte] ${mensagem}`);
    }

    async function aplicar(motivoInicial) {
        // Repete ate o canal atual bater com o desejado, porque o
        // mestre pode trocar de novo enquanto o bot ainda entra.
        for (;;) {
            if (canalAtual === canalDesejado) return;
            if (canalDesejado === null) {
                canalAtual = null;
                await sair(motivoInicial || "mestre-saiu");
                log(
                    motivoInicial === "fora-da-lista"
                        ? "O mestre foi para um canal fora da lista permitida, saindo de voz e esperando ele voltar."
                        : "O mestre saiu de voz, saindo do canal e esperando ele entrar de novo.",
                );
                continue;
            }
            const destino = canalDesejado;
            const trocando = canalAtual !== null;
            canalAtual = destino;
            await entrar(destino, trocando ? "acompanhou" : motivoInicial || "mestre-entrou");
            // entrar() ja loga o nome do canal; aqui so o acompanhamento.
            if (trocando) log("Acompanhei o mestre para o novo canal.");
        }
    }

    // Chamado na subida da ponte e a cada mudanca de estado de voz do
    // mestre. canalId null ou fora da lista significa nao ficar em
    // canal nenhum.
    function mestreNoCanal(canalId, motivoInicial) {
        const desejado = canalId && permitidos.has(canalId) ? canalId : null;
        const motivo =
            motivoInicial ||
            (canalId && !permitidos.has(canalId) ? "fora-da-lista" : undefined);
        if (desejado === canalDesejado && canalAtual === desejado) {
            return fila;
        }
        canalDesejado = desejado;
        fila = fila.then(() => aplicar(motivo)).catch(() => {});
        return fila;
    }

    return {
        mestreNoCanal,
        canalAtual: () => canalAtual,
        canalDesejado: () => canalDesejado,
        // Para reconexao: so reconectar se o mestre continua num
        // canal permitido, e para esse canal.
        deveReconectar: () => canalDesejado !== null,
    };
}
