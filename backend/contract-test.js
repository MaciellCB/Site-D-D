'use strict';
/*
 * Teste de contrato front x backend, sem banco e sem rede.
 *
 * 1. Extrai as rotas /api/... citadas no front (docs/) e confere que cada
 *    uma existe no backend/server.js.
 * 2. Confere as rotas combinadas entre front e backend, com metodo.
 * 3. Exercita o formato do resumo de fichas do mestre (death saves,
 *    pacto do Bruxo, pacto da Alma Profana e recursos) com ficha de
 *    exemplo, lendo o trecho marcado do server.js.
 * 4. Confere validacoes puras (encontro e pins) e codigos de erro.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const raiz = path.join(__dirname, '..');
const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

const falhas = [];
function conferir(condicao, mensagem) {
    if (!condicao) falhas.push(mensagem);
}

// ---------- rotas do servidor ----------
function normalizarRota(rota) {
    return rota
        .split('?')[0]
        .replace(/\$\{[^}]+\}/g, ':param')
        .replace(/:[A-Za-z0-9_]+/g, ':param')
        .replace(/\/+$/, '') || '/';
}
const rotasServidor = new Set();
const caminhosServidor = new Set();
for (const m of serverJs.matchAll(/app\.(get|post|put|patch|delete)\(\s*'([^']+)'/g)) {
    rotasServidor.add(`${m[1].toUpperCase()} ${normalizarRota(m[2])}`);
    caminhosServidor.add(normalizarRota(m[2]));
}
conferir(rotasServidor.size >= 20, `poucas rotas encontradas no server.js: ${rotasServidor.size}`);

// ---------- rotas citadas no front ----------
function arquivosDoFront(dir) {
    const saida = [];
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
        const caminho = path.join(dir, entrada.name);
        if (entrada.isDirectory()) saida.push(...arquivosDoFront(caminho));
        else if (/\.(js|html)$/.test(entrada.name)) saida.push(caminho);
    }
    return saida;
}
const rotasFront = new Map();
for (const arquivo of arquivosDoFront(path.join(raiz, 'docs'))) {
    const texto = fs.readFileSync(arquivo, 'utf8');
    const registrar = (bruto) => {
        const rota = normalizarRota(`/api/${bruto}`);
        if (!rotasFront.has(rota)) rotasFront.set(rota, path.relative(raiz, arquivo));
    };
    // `${API_URL}/accounts/me`, `${API_BASE}/catalog/${nome}` e afins.
    for (const m of texto.matchAll(/(?:API_URL|API_BASE|apiUrl)\}\/([A-Za-z0-9_\-/]+(?:\$\{[^}]+\}[A-Za-z0-9_\-/]*)*)/g)) {
        registrar(m[1]);
    }
    // API_URL + '/mestre/resumo-fichas'
    for (const m of texto.matchAll(/(?:API_URL|API_BASE)\s*\+\s*'\/([^']+)'/g)) {
        registrar(m[1]);
    }
    // Literal '/api/...' direto no front.
    for (const m of texto.matchAll(/['"`](\/api\/[A-Za-z0-9_\-/]+)['"`]/g)) {
        const rota = normalizarRota(m[1]);
        if (!rotasFront.has(rota)) rotasFront.set(rota, path.relative(raiz, arquivo));
    }
}
conferir(rotasFront.size >= 10, `poucas rotas encontradas no front: ${rotasFront.size}`);

// Excecoes justificadas: rota citada no front que nao e do backend do site.
// Vazio hoje; entrada nova precisa dizer o motivo ao lado.
const EXCECOES = new Map([
    // ['/api/exemplo', 'motivo: servico externo, nao o backend do site'],
]);
function rotaDoFrontExiste(rota) {
    if (caminhosServidor.has(rota)) return true;
    const partes = rota.split('/');
    for (const caminho of caminhosServidor) {
        const partesServidor = caminho.split('/');
        if (partesServidor.length !== partes.length) continue;
        if (partesServidor.every((parte, i) => parte === ':param' || parte === partes[i])) {
            return true;
        }
    }
    return false;
}
for (const [rota, arquivo] of rotasFront) {
    if (EXCECOES.has(rota)) continue;
    conferir(rotaDoFrontExiste(rota),
        `front cita ${rota} (${arquivo}), mas o backend nao define essa rota`);
}

// ---------- contratos combinados ----------
const CONTRATOS = [
    'POST /api/register',
    'POST /api/accounts/register',
    'POST /api/login',
    'POST /api/accounts/login',
    'GET /api/mestre/contas-pendentes',
    'POST /api/mestre/contas-pendentes/:param/aprovar',
    'POST /api/mestre/contas-pendentes/:param/recusar',
    'GET /api/mestre/encontro',
    'PUT /api/mestre/encontro',
    'GET /api/mestre/resumo-fichas',
    'GET /api/mapa-pins',
    'POST /api/mapa-pins',
    'DELETE /api/mapa-pins/:param',
    'POST /api/accounts/change-password'
];
for (const contrato of CONTRATOS) {
    conferir(rotasServidor.has(contrato), `contrato ausente no backend: ${contrato}`);
}

// Codigos de erro distintos e segredo sem reserva fraca.
for (const trecho of ["'pending'", "'forbidden'", "'unauthorized'", 'tokenVersion',
    'SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM', 'MASTER_EMAIL']) {
    conferir(serverJs.includes(trecho), `server.js sem ${trecho}`);
}
conferir(!serverJs.includes('dev_secret_change_me'),
    'server.js ainda tem segredo fixo conhecido de reserva');
if (serverJs.includes('express.static')) {
    conferir(serverJs.includes('Cache-Control'),
        'backend serve estatico sem cabecalho de cache');
}

// ---------- funcoes puras extraidas do server.js ----------
function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
function toFiniteNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value.trim().replace(',', '.'));
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}
class ValidationError extends Error {
    constructor(message) { super(message); this.statusCode = 400; }
}
function extrairFuncao(nome) {
    const inicio = serverJs.indexOf(`function ${nome}(`);
    conferir(inicio >= 0, `funcao ${nome} nao encontrada no server.js`);
    if (inicio < 0) return '';
    const fim = serverJs.indexOf('\n}\n', inicio);
    return serverJs.slice(inicio, fim + 2);
}
function avaliar(codigo, contextoExtra) {
    const contexto = vm.createContext({
        isPlainObject, toFiniteNumber, ValidationError, console,
        ...(contextoExtra || {})
    });
    return vm.runInContext(codigo, contexto);
}

// Resumo de fichas: trecho marcado inteiro, com dependencias puras.
const inicioResumo = serverJs.indexOf('// --- RESUMO FICHAS MESTRE INICIO ---');
const fimResumo = serverJs.indexOf('// --- RESUMO FICHAS MESTRE FIM ---');
conferir(inicioResumo >= 0 && fimResumo > inicioResumo, 'trecho do resumo nao encontrado');
const resumoApi = avaliar(
    `${serverJs.slice(inicioResumo, fimResumo)}\n`
    + ';({ montarResumoFichaMestre, espacosResumo, deathSavesResumo, recursosResumo })'
);
const fichaExemplo = {
    nome: 'Exemplo',
    personagem: 'Personagem Exemplo',
    niveisClasses: { bruxo: 9, 'blood hunter': 5 },
    subclasses: { 'blood hunter': 'Ordem da Alma Profana' },
    vidaAtual: 0,
    vidaTotalCalculada: 60,
    atributos: { n2: 14, n4: 16 },
    iniciativaBonus: 1,
    metros: 9,
    conditions: ['prone'],
    exhaustionLevel: 2,
    inspiracao: true,
    deathSaves: { successes: [true, true, false], failures: [true, false, false] },
    spellSlots: {
        '3': { status: [true, false, false] },
        pact: { max: 2, level: 5, status: [true, false] },
        pact_alma: { max: 1, level: 2, status: [false] },
        ki: { status: [true, false, false] }
    },
    customResources: [{ name: 'Sorte', max: 3 }],
    classResources: {},
    spells: [{ name: 'Magia Exemplo', levelNumber: 3, active: true, spellClass: 'bruxo' }]
};
const resumo = resumoApi.montarResumoFichaMestre(fichaExemplo);
conferir(resumo.deathSaves.successes === 2 && resumo.deathSaves.failures === 1,
    `death saves do resumo deveriam ser contagens 2/1, vieram ${JSON.stringify(resumo.deathSaves)}`);
conferir(Array.isArray(resumo.deathSaves.successesList)
    && resumo.deathSaves.successesList.filter(Boolean).length === 2,
    'death saves do resumo sem a lista de booleanos');
const pactoBruxo = resumo.espacos.find(e => e.circulo === 'pact');
const pactoAlma = resumo.espacos.find(e => e.circulo === 'pact_alma');
conferir(!!pactoBruxo && pactoBruxo.total === 2 && pactoBruxo.restantes === 1,
    `pacto do Bruxo errado no resumo: ${JSON.stringify(pactoBruxo)}`);
conferir(!!pactoAlma && pactoAlma.total === 1 && pactoAlma.restantes === 1,
    `pacto da Alma Profana ausente ou errado no resumo: ${JSON.stringify(pactoAlma)}`);
conferir(!!pactoBruxo && /Pacto do Bruxo/.test(pactoBruxo.rotulo || ''),
    'rotulo do pacto do Bruxo ausente no resumo');
conferir(!!pactoAlma && /Alma Profana/.test(pactoAlma.rotulo || ''),
    'rotulo do pacto da Alma Profana ausente no resumo');
conferir(!JSON.stringify(resumo).includes('pact\u00ba'),
    'resumo contem texto de pacto com ordinal colado no nome interno');
conferir(resumo.recursos.some(r => r.nome === 'Ki' && r.maximo === 3 && r.restantes === 2),
    `recurso Ki ausente ou errado no resumo: ${JSON.stringify(resumo.recursos)}`);
conferir(resumo.recursos.some(r => r.nome === 'Sorte'),
    'recurso customizado ausente no resumo');
conferir(resumo.magiasPreparadas.length === 1, 'magia preparada ausente no resumo');

// Encontro: payload flexivel validado.
const validarItensEncontro = avaliar(`${extrairFuncao('validarItensEncontro')}\n;validarItensEncontro`);
const itens = validarItensEncontro({ items: [{ id: 'goblin', name: 'Goblin', cr: '1/4', quantidade: 3 }] });
conferir(itens.length === 1 && itens[0].qty === 3 && itens[0].quantidade === 3,
    'encontro nao normalizou quantidade');
let encontroRejeitado = false;
try { validarItensEncontro({ items: [{ quantidade: 2 }] }); } catch { encontroRejeitado = true; }
conferir(encontroRejeitado, 'encontro aceitou item sem nome nem id');

// Pins: todos publicos. visibility de front antigo e ignorado,
// sem erro e sem gravar, no pin e no subpin.
const validatePins = avaliar(
    `const MAX_SUBMAP_VIDEO_CHARS = 10000000;\n${extrairFuncao('validatePins')}\n;validatePins`
);
const pins = validatePins(
    [{ id: 1, nome: 'Publico' },
     { id: 2, nome: 'Antigo', visibility: 'mestre', subPins: [{ id: 21, nome: 'Sub', visibility: 'mestre' }] },
     { id: 3, nome: 'Estranho', visibility: 'secreto' }],
    [{ id: 2, nome: 'Antigo', visibility: 'mestre' }]
);
conferir(pins.every(pin => !('visibility' in pin)), 'pin gravou visibility');
conferir(!('visibility' in pins[1].subPins[0]), 'subpin gravou visibility');
conferir(!serverJs.includes("pin.visibility !== 'mestre'"),
    'GET de pins ainda filtra por visibility');

// Catalogo sem login: so spells e items, por causa do servidor do
// VTT que busca esses dois sem credencial. O resto exige conta, e
// monstros exigem mestre. Decisao parcial registrada no server.js.
const catalogoSemLoginPermitido = avaliar(
    `${extrairFuncao('catalogoSemLoginPermitido')}\n;catalogoSemLoginPermitido`);
const catalogoExigeMestre = avaliar(
    `${extrairFuncao('catalogoExigeMestre')}\n;catalogoExigeMestre`);
conferir(catalogoSemLoginPermitido('spells') && catalogoSemLoginPermitido('items'),
    'spells e items deveriam seguir acessiveis para o servidor do VTT');
for (const tipo of ['abilities', 'ajuda', 'backgrounds_db', 'classes_db',
    'races_db', 'monsters', 'monsters_db']) {
    conferir(!catalogoSemLoginPermitido(tipo),
        `catalogo ${tipo} aberto sem login`);
}
conferir(catalogoExigeMestre('monsters') && !catalogoExigeMestre('items'),
    'monstros deveriam exigir mestre e items nao');
conferir(serverJs.includes("responderUnauthorized(res, 'Catalogo so para conta logada.')"),
    'rota de catalogo sem a trava de conta logada');
conferir(serverJs.includes("app.get('/api/mapa-pins', authenticateToken"),
    'pins sem authenticateToken na rota de leitura');

// Layout lista nome de ficha: exige login. Segredo do VTT sozinho nao
// e mestre no catalogo, e 401 de catalogo nao fica em cache.
conferir(serverJs.includes("app.get('/api/layout', authenticateToken"),
    'layout sem authenticateToken vazando nomes de fichas');
conferir(serverJs.includes('x-vtt-catalog-username'),
    'catalogo sem papel de mestre explicito do VTT');
conferir(!serverJs.includes('const mestre = servidorVtt'),
    'segredo do VTT ainda tratado como mestre no catalogo de items');
conferir(serverJs.includes("semCachePrivado(res);\n            return responderUnauthorized(res, 'Catalogo so para conta logada.')"),
    '401 de catalogo sem Cache-Control privado');
// Unicidade sem caixa e trava da primeira conta moram no banco.
for (const trecho of ['username_sem_caixa_unico', 'nome_ficha_sem_caixa_unico',
    'primeira_conta_unica', "collation: { locale: 'pt', strength: 2 }",
    'isMaster deve ser booleano', 'toFiniteNumber(vidaAtual) === null']) {
    conferir(serverJs.includes(trecho), `server.js sem ${trecho}`);
}

// Ficha orfa: player nao edita nem reivindica, dono e mestre sim.
const canEditFicha = avaliar(`${extrairFuncao('canEditFicha')}\n;canEditFicha`);
conferir(!canEditFicha({ username: 'player', isMaster: false }, { accountUsername: '' }),
    'player editando ficha orfa');
conferir(!canEditFicha({ username: 'player', isMaster: false }, { accountUsername: 'outro' }),
    'player editando ficha de outro');
conferir(canEditFicha({ username: 'Player', isMaster: false }, { accountUsername: 'player' }),
    'dono nao edita a propria ficha');
conferir(canEditFicha({ username: 'mestre', isMaster: true }, { accountUsername: '' }),
    'mestre nao edita ficha orfa');

// Campo interno nao sai por _changedFields.
const inicioInternos = serverJs.indexOf('const CAMPOS_INTERNOS_FICHA');
const campoInternoFicha = avaliar(
    `${serverJs.slice(inicioInternos, serverJs.indexOf('\n}\n', serverJs.indexOf('function campoInternoFicha(')) + 2)}\n;campoInternoFicha`);
for (const campo of ['senhaHash', 'hpRev', '_rev', 'senha', 'planarAllyMap', 'vttAlgo', '__proto__']) {
    conferir(campoInternoFicha(campo), `campo interno ${campo} nao reconhecido`);
}
conferir(!campoInternoFicha('vidaAtual'), 'vidaAtual marcado como campo interno');

// Inspiracao booleana legada aceita e normaliza para numero.
const validateFichaData = avaliar(
    `${extrairFuncao('validateFichaData')}\n;validateFichaData`,
    { CONDITION_IDS: ['prone', 'exhaustion'] });
conferir(validateFichaData({ nome: 'Teste', inspiracao: true }).inspiracao === 1,
    'inspiracao true nao normalizou para 1');
conferir(validateFichaData({ nome: 'Teste', inspiracao: false }).inspiracao === 0,
    'inspiracao false nao normalizou para 0');

// Catalogo: campo Original em ingles fora da resposta, source de item
// traduzida, id intacto.
const inicioFontes = serverJs.indexOf('const FONTES_MONSTROS_PT');
const fimCatalogo = serverJs.indexOf('\n}\n', serverJs.indexOf('function catalogoParaResposta(')) + 2;
const catalogoParaResposta = avaliar(
    `${serverJs.slice(inicioFontes, fimCatalogo)}\n;catalogoParaResposta`);
const itemResposta = catalogoParaResposta('items', [{
    id: 'i_teste', name: 'Item Teste',
    source: 'Bigby Presents: Glory of the Giants', nomeOriginal: 'Test Item'
}])[0];
conferir(itemResposta.id === 'i_teste', 'id do item mudou na resposta do catalogo');
conferir(itemResposta.source === 'Bigby Apresenta: Glória dos Gigantes',
    `source de item nao traduzida: ${itemResposta.source}`);
conferir(!('nomeOriginal' in itemResposta), 'nomeOriginal vazou no catalogo de items');
const magiaResposta = catalogoParaResposta('spells', [{
    id: 'm_teste', name: 'Magia Teste', fonteOriginal: 'The Book of Many Things'
}])[0];
conferir(!('fonteOriginal' in magiaResposta), 'fonteOriginal vazou no catalogo de spells');
const monstroResposta = catalogoParaResposta('monsters', {
    estatisticas_completas: [{
        id: 'm_teste', name: 'Monstro Teste',
        source: "Mordenkainen's Tome of Foes", nomeOriginal: 'Test Monster'
    }],
    indice_incompleto_por_fonte_referencia: { fonte: ['Test Monster'] }
});
conferir(monstroResposta.estatisticas_completas[0].source === 'Tomo dos Inimigos de Mordenkainen',
    'source de monstro nao traduzida');
conferir(!JSON.stringify(monstroResposta).includes('Original'),
    'campo Original vazou no catalogo de monstros');
conferir(!('indice_incompleto_por_fonte_referencia' in monstroResposta),
    'indice de referencia vazou no catalogo de monstros');

// Monstros: 398 completos, sem nome duplicado, Dilacerador Cinzento
// uma vez so, na ficha completa.
const monstrosDb = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'data', 'monsters_db.json'), 'utf8'));
const completos = monstrosDb.estatisticas_completas;
conferir(completos.length === 398, `monstros completos deveriam ser 398, sao ${completos.length}`);
const nomesMonstros = completos.map(monstro => monstro.name);
conferir(new Set(nomesMonstros).size === nomesMonstros.length,
    'monstro duplicado por nome nas estatisticas completas');
const dilaceradores = completos.filter(monstro => monstro.name === 'Dilacerador Cinzento');
conferir(dilaceradores.length === 1 && dilaceradores[0].id === 'm_dilacerador_cinzento',
    'Dilacerador Cinzento duplicado ou sem a ficha completa');

// Pins: limites de galeria, descricao e subpins.
function pinRejeitado(lista, existentes) {
    try { validatePins(lista, existentes || []); return false; } catch { return true; }
}
conferir(pinRejeitado([{ id: 1, nome: 'X', desc: 'a'.repeat(20001) }]),
    'pin aceitou descricao acima do limite');
conferir(pinRejeitado([{ id: 1, nome: 'X', gallery: Array(31).fill('img') }]),
    'pin aceitou galeria acima do limite de itens');
conferir(pinRejeitado([{ id: 1, nome: 'X', gallery: ['a'.repeat(3000001)] }]),
    'pin aceitou imagem de galeria acima do limite');
conferir(pinRejeitado([{ id: 1, nome: 'X', subPins: Array.from({ length: 201 }, (_, i) => ({ id: i + 1, nome: 'Sub' })) }]),
    'pin aceitou subpins acima do limite');
conferir(pinRejeitado([{ id: 1, nome: 'X', subPins: [{ id: 2, nome: 'Sub', desc: 'a'.repeat(20001) }] }]),
    'subpin aceitou descricao acima do limite');
conferir(!pinRejeitado([{ id: 1, nome: 'X', desc: 'a'.repeat(20001) }],
    [{ id: 1, nome: 'X', desc: 'a'.repeat(20001) }]),
    'pin antigo reenviado igual foi barrado pelo limite novo');

// Tracker: decisao do Pedro, todo mundo logado pode limpar com
// confirmacao explicita. Nao restringir a mestre.
const applyTrackerUpdate = avaliar([
    'compareTrackerItems', 'normalizeTrackerState', 'trackerNameKey',
    'successorAfterRemoval', 'sanitizeTrackerItem', 'applyTrackerUpdate'
].map(extrairFuncao).join('\n') + '\n;applyTrackerUpdate', {
    mongoose: { Types: { ObjectId: { isValid: () => false } } }
});
const trackerLimpo = applyTrackerUpdate(
    { list: [{ id: 'a', name: 'A', val: 10 }], turnId: 'a', round: 1 },
    { list: [], confirmClear: true },
    { username: 'player', isMaster: false });
conferir(trackerLimpo.changed && trackerLimpo.state.list.length === 0,
    'player com confirmacao nao conseguiu limpar o tracker');

if (falhas.length) {
    console.error(`Teste de contrato falhou (${falhas.length}):`);
    falhas.forEach(falha => console.error(`- ${falha}`));
    process.exit(1);
}
console.log(`contrato front-backend ok (${rotasFront.size} rotas do front, `
    + `${rotasServidor.size} rotas do servidor, resumo e validacoes conferidos)`);
