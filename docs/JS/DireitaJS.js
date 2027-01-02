/* =============================================================
   JS/DireitaJS.js - INTEGRAÇÃO E LÓGICA PRINCIPAL
============================================================= */
window.invSaveTimer = null;
/* Item 1: se o CDN do socket.io cair, o script inline nao pode morrer
   antes de registrar login/registro, e formulario com senha nunca
   pode cair no GET padrao do navegador (senha na URL/historico). */
(function protegerSocketEFormularios() {
  if (typeof window.io !== 'function') {
    window.io = function ioIndisponivel() {
      const ouvintes = {};
      return {
        connected: false, id: undefined, auth: {},
        on(evento, fn) { (ouvintes[evento] = ouvintes[evento] || []).push(fn); return this; },
        off() { return this; },
        emit() { return this; },
        disconnect() { this.connected = false; return this; },
        connect() { return this; }
      };
    };
    window.__socketCdnIndisponivel = true;
  }
  const proteger = () => {
    document.querySelectorAll('form').forEach(form => {
      if (!form.querySelector('input[type="password"]')) return;
      form.method = 'post';
      form.setAttribute('method', 'post');
      form.removeAttribute('action');
      if (!form.dataset.senhaProtegida) {
        form.dataset.senhaProtegida = '1';
        form.addEventListener('submit', event => { event.preventDefault(); }, true);
      }
    });
  };
  proteger();
  document.addEventListener('DOMContentLoaded', proteger);
})();
function textoSemAcentoBusca(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function textoSemHtml(valor) {
  const bruto = String(valor || '');
  if (!bruto) return '';
  const doc = new DOMParser().parseFromString(bruto, 'text/html');
  return (doc.body.textContent || '')
    .replace(/\s*\((?:The|A|An)\s+[A-Z][^)]*\)/g, '')
    .replace(/\s+/g, ' ').trim();
}
function nomeSemFonteInglesa(valor) {
  return String(valor || '')
    .replace(/\s*\((?:The|A|An)\s+[A-Z][^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function classeIconeBranco(src) {
  return /^(img\/img-|img\/icon-escolas|img\/imagem-no-site\/dado)/.test(String(src || '')) ? ' is-icon-white' : '';
}
function precoPesoDoItem(item) {
  let preco = item?.price || item?.preco || '';
  let peso = item?.weight || item?.peso || '';
  const desc = String(item?.description || '');
  if (!preco) {
    const m = desc.match(/◈\s*Preço(?: Sugerido)?:<\/strong>\s*([^<]+)/i) || desc.match(/◈\s*Preço(?: Sugerido)?:\s*([^<\n]+)/i);
    if (m) preco = m[1].trim();
  }
  if (!peso) {
    const m = desc.match(/◈\s*Peso:<\/strong>\s*([^<]+)/i) || desc.match(/◈\s*Peso:\s*([^<\n]+)/i);
    if (m) peso = m[1].trim();
  }
  return { preco: String(preco || '').trim(), peso: String(peso || '').replace(/\s*kg$/i, '').trim() };
}
window.textoSemAcentoBusca = textoSemAcentoBusca;
window.textoSemHtml = textoSemHtml;
function nomeExibicaoClasse(nome) {
  const texto = String(nome || '');
  if (textoSemAcentoBusca(texto).trim() === 'blood hunter') return 'Caçador de Sangue';
  return texto.replace(/^BH\b/, 'Caçador de Sangue').replace(/Blood Hunter/g, 'Caçador de Sangue');
}
window.nomeExibicaoClasse = nomeExibicaoClasse;
const API_URL = window.APP_CONFIG.apiUrl;
function normalizarTipoDano(tipo) {
  return String(tipo || '').split('/').map(parte => {
    const nome = parte.trim();
    const chave = nome.toLocaleLowerCase('pt-BR');
    return { fogo: 'Ígneo', 'trovão': 'Trovejante' }[chave] || nome;
  }).join('/');
}

function abreviarTipoDano(tipo) {
  const abbreviations = {
    contundente: 'CD',
    cortante: 'CT',
    perfurante: 'PF',
    ácido: 'AC',
    elétrico: 'EL',
    gélido: 'GL',
    ígneo: 'IG',
    trovejante: 'TR',
    energético: 'EN',
    necrótico: 'NC',
    psíquico: 'PS',
    radiante: 'RD',
    venenoso: 'V',
    veneno: 'V'
  };

  return String(tipo || '')
    .split('/')
    .map(parte => abbreviations[parte.trim().toLocaleLowerCase('pt-BR')] || parte.trim().slice(0, 2).toUpperCase())
    .join('/');
}

// --- VARIÁVEIS GLOBAIS DE CATÁLOGO ---
let spellCatalog = [];
let abilityCatalog = [];
let itemCatalog = [];

function normalizeBloodCurseName(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^\(maldi[cç][aã]o(?:,\s*[^\)]*)?\)\s*/i, '')
    .replace(/^maldi[cç][aã]o(?:\s+de\s+sangue)?\s*(?:da|dos|do)?\s*/i, '')
    .trim();
}

function getBloodCurseDefinition(value) {
  if (typeof BLOOD_CURSES_DB === 'undefined') return null;
  const normalized = normalizeBloodCurseName(value);
  return BLOOD_CURSES_DB.find(curse => normalizeBloodCurseName(curse.name) === normalized) || null;
}

function isBloodCurseAbility(ability) {
  if (ability?.isBloodCurse) return true;
  const subclass = String(ability?.subclass || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (subclass.includes('maldicoes de sangue') || subclass.includes('maldições de sangue')) return true;
  return !!getBloodCurseDefinition(ability?.title);
}

function getBloodHunterLevel() {
  const levels = state?.niveisClasses || {};
  return Object.entries(levels).reduce((highest, [className, level]) => {
    const normalized = String(className).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return normalized === 'blood hunter' || normalized === 'cacador de sangue'
      ? Math.max(highest, parseInt(level) || 0)
      : highest;
  }, 0);
}

function getHemomancyDie() {
  const level = getBloodHunterLevel();
  if (level >= 17) return '1d10';
  if (level >= 11) return '1d8';
  if (level >= 5) return '1d6';
  return '1d4';
}

/* Hemomancia so aparece onde a maldicao causa esse dano: Marcados soma
   o dado de Hemomancia e Sem Olhos subtrai o dado do ataque. As outras
   nao ganham dano inventado; Corrosao e Exorcista so causam dano ao
   Ampliar, e isso fica no texto da maldicao. */
function getBloodCurseDamage(curse) {
  const name = normalizeBloodCurseName(curse?.name);
  if (name.includes('agonia inchada')) return { damage: '1d8', damageType: 'Necrótico' };
  if (name.includes('marcados')) return { damage: getHemomancyDie(), damageType: 'Hemomancia' };
  if (name.includes('sem olhos')) return { damage: `-${getHemomancyDie()}`, damageType: 'no ataque' };
  return { damage: '', damageType: '' };
}

function getBloodCurseSpellViews() {
  return (state?.abilities || [])
    .filter(isBloodCurseAbility)
    .map(ability => {
      const curse = getBloodCurseDefinition(ability.title);
      const damage = getBloodCurseDamage(curse);
      return {
        ...ability,
        id: `blood-curse-${ability.id}`,
        sourceAbilityId: ability.id,
        isBloodCurse: true,
        active: true,
        name: ability.title,
        school: 'Maldição de Sangue',
        spellClass: 'Blood Hunter',
        levelNumber: 0,
        damage: damage.damage,
        damageType: damage.damageType,
        attrs: { execucao: curse?.action || 'Ação Bônus ou Reação', alcance: curse?.range || '9 metros' },
        description: ability.description || curse?.desc || ''
      };
    });
}

function getSpellCatalogEntries() {
  if (typeof BLOOD_CURSES_DB === 'undefined') return spellCatalog;
  const curseEntries = BLOOD_CURSES_DB.map((curse, index) => {
    const damage = getBloodCurseDamage(curse);
    return {
      id: `blood-curse-catalog-${index}`,
      name: curse.name,
      description: curse.desc,
      school: 'Maldição de Sangue',
      spellClass: 'Blood Hunter',
      levelNumber: 0,
      damage: damage.damage,
      damageType: damage.damageType,
      attrs: { execucao: curse.action || 'Ação Bônus ou Reação', alcance: curse.range || '9 metros' },
      isBloodCurse: true
    };
  });
  return [...curseEntries, ...spellCatalog];
}

function addBloodCurseAbility(curse) {
  if (!curse) return null;
  if (!state.abilities) state.abilities = [];

  const existing = state.abilities.find(ability => isBloodCurseAbility(ability) && getBloodCurseDefinition(ability.title)?.name === curse.name);
  if (existing) return existing;

  const damage = getBloodCurseDamage(curse);
  const ability = {
    id: uid(),
    title: curse.name,
    description: curse.desc,
    expanded: false,
    active: true,
    category: 'Classe',
    class: 'Blood Hunter',
    subclass: 'Maldições de Sangue',
    isBloodCurse: true,
    damage: damage.damage,
    damageType: damage.damageType,
    damageAttribute: '',
    attackBonus: '',
    attackAttribute: '',
    useStandardAttack: false
  };

  state.abilities.unshift(ability);
  return ability;
}

function consumeBloodCurseUse() {
  initSpellSlotsState();
  const resource = calcularRecursosTotais(state.niveisClasses, state.abilities, state.atributos, state.subclasses);
  const max = resource.blood_curse || 0;
  const status = state.spellSlots.blood_curse.status;

  while (status.length < max) status.push(false);
  if (status.length > max) state.spellSlots.blood_curse.status = status.slice(0, max);
  const availableIndex = state.spellSlots.blood_curse.status.findIndex(spent => !spent);
  if (availableIndex < 0) {
    const message = 'Nenhum uso de Maldição disponível.';
    if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(message);
    else alert(message);
    return false;
  }

  state.spellSlots.blood_curse.status[availableIndex] = true;
  const pip = document.querySelector(`.slot-pip[data-key="blood_curse"][data-idx="${availableIndex}"]`);
  if (pip) {
    pip.classList.remove('available');
    pip.classList.add('used');
  }
  saveStateToServer();
  return true;
}

/* Usar maldicao consome um uso. Ampliar cobra vida: dano necrotico
   igual a uma rolagem do dado de Hemomancia, sem reducao, descontado
   da vida atual e avisado. O dano da maldicao em si e rolado a parte
   pelo botao de dado quando ela causa dano. */
function usarMaldicaoSangue(curseView, ampliar) {
  if (!consumeBloodCurseUse()) return false;
  let texto = `${curseView?.name || 'Maldição'} usada.`;
  if (ampliar) {
    const faces = parseInt(getHemomancyDie().match(/d(\d+)/)?.[1], 10) || 4;
    const custo = Math.floor(Math.random() * faces) + 1;
    const anterior = Math.max(0, parseInt(state.vidaAtual, 10) || 0);
    state.vidaAtual = Math.max(0, anterior - custo);
    texto += ` Ampliar cobrou ${custo} de vida (${getHemomancyDie()} necrótico, sem redução). Vida atual: ${state.vidaAtual}.`;
    if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
    if (state.vidaAtual <= 0 && anterior > 0 && typeof window.encerrarConcentracao === 'function') {
      window.encerrarConcentracao('caiu a 0 pontos de vida');
    } else if (typeof window.avisarDanoConcentracao === 'function') {
      window.avisarDanoConcentracao(custo);
    }
    saveStateToServer();
  }
  if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(texto);
  return true;
}
window.usarMaldicaoSangue = usarMaldicaoSangue;


/* =============================================================
   ITENS: BONUS SEPARADOS, SINTONIZACAO E ALCANCE
   Acerto (attackBonus), dano (damageBonus) e critico
   (criticalBonus) sao campos diferentes. Item que pede
   sintonizacao so aplica bonus magico com sintonizado=true,
   no maximo 3 por personagem. Ficha antiga sem o campo
   sintonizado e com item equipado conta como sintonizada na
   migracao, para nao perder bonus de uma hora para outra.
============================================================= */
const LIMITE_SINTONIZADOS = 3;
const SUBCLASSE_ALIASES = {
  'Juramento de Vingança': 'Juramento da Vingança',
  'Juramento de Redenção': 'Juramento da Redenção'
};

function itemRequerSintonizacao(item) {
  return /^sim\b/i.test(String(item?.attunement || '').trim());
}
function itensSintonizadosAtivos(inventario = state?.inventory) {
  // Ficha antiga pode vir com mais de 3 sintonizados: os 3 primeiros
  // na ordem do inventario valem, os excedentes ficam com o efeito
  // desligado (sem apagar nem dessintonizar o item).
  const ativos = new Set();
  (inventario || []).forEach(item => {
    if (!itemRequerSintonizacao(item)) return;
    const sintonizado = item.sintonizado === true ||
      (item.sintonizado === undefined && item.equip === true);
    if (sintonizado && ativos.size < LIMITE_SINTONIZADOS) ativos.add(item);
  });
  return ativos;
}
function itemSintonizacaoExcedente(item, inventario = state?.inventory) {
  if (!itemRequerSintonizacao(item)) return false;
  // Copia fora do inventario (catalogo/editor) nao e excedente.
  if (!(inventario || []).includes(item)) return false;
  const sintonizado = item.sintonizado === true ||
    (item.sintonizado === undefined && item.equip === true);
  return sintonizado && !itensSintonizadosAtivos(inventario).has(item);
}
function itemEfeitoAtivo(item, inventario = state?.inventory) {
  if (!itemRequerSintonizacao(item)) return true;
  const sintonizado = item.sintonizado === true ||
    (item.sintonizado === undefined && item.equip === true);
  if (!sintonizado) return false;
  // Fora do inventario nao ha ordem dos 3 para aplicar.
  if (!(inventario || []).includes(item)) return true;
  return itensSintonizadosAtivos(inventario).has(item);
}
window.itensSintonizadosAtivos = itensSintonizadosAtivos;
window.itemSintonizacaoExcedente = itemSintonizacaoExcedente;

/* Armadura modelo com base nomeada: CA, tipo e teto de Destreza vem
   da base do catalogo na hora de calcular, sem copiar a CA para o
   item. Base achada por id quando houver, senao pelo nome (com ou
   sem o parenteses em ingles das fichas antigas). */
function normalizarNomeCatalogo(valor) {
  return String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').trim();
}
window.normalizarNomeCatalogo = normalizarNomeCatalogo;
function baseArmaduraCatalogo(item) {
  if (!item?.armaduraBase && !item?.armaduraBaseId) return null;
  const catalogo = itemCatalog || [];
  if (item.armaduraBaseId) {
    const porId = catalogo.find(entry => String(entry.id) === String(item.armaduraBaseId));
    if (porId) return porId;
  }
  const alvo = normalizarNomeCatalogo(item.armaduraBase);
  if (!alvo || alvo.startsWith('base antiga')) return null;
  return catalogo.find(entry =>
    normalizarNomeCatalogo(entry.name) === alvo && entry.defense) || null;
}
window.baseArmaduraCatalogo = baseArmaduraCatalogo;
function defesaDerivadaItem(item) {
  const base = baseArmaduraCatalogo(item);
  if (base) return parseInt(base.defense, 10);
  const propria = parseInt(item?.defense, 10);
  return Number.isNaN(propria) ? null : propria;
}
window.defesaDerivadaItem = defesaDerivadaItem;
function bonusNumericoItem(valor) {
  const numero = parseInt(String(valor ?? '').trim(), 10);
  return Number.isNaN(numero) ? 0 : numero;
}
function bonusDanoItem(item) {
  if (!itemEfeitoAtivo(item)) return 0;
  // Legado: attackBonus valia para acerto e dano ao mesmo tempo.
  const bruto = item.damageBonus !== undefined && item.damageBonus !== null && item.damageBonus !== ''
    ? item.damageBonus
    : (item.type === 'Arma' ? item.attackBonus : '');
  return bonusNumericoItem(bruto);
}
function bonusAcertoItem(item) {
  if (!itemEfeitoAtivo(item)) return 0;
  return bonusNumericoItem(item.attackBonus ?? item.acertoBonus);
}
// Bônus em todas as salvaguardas (Anel e Manto da Proteção): só com o
// item equipado e o efeito ativo, igual ao bônus de CA.
function bonusSalvaguardaItens(inventario = state.inventory) {
  return (inventario || []).reduce((total, item) => {
    if (!item?.equip || !item.saveBonus || !itemEfeitoAtivo(item)) return total;
    return total + bonusNumericoItem(item.saveBonus);
  }, 0);
}
window.bonusSalvaguardaItens = bonusSalvaguardaItens;
function contarSintonizados(inventario) {
  return (inventario || []).filter(item =>
    itemRequerSintonizacao(item) && item.sintonizado === true).length;
}
function itemEhDistancia(item) {
  const tipo = String(item?.tipoArma || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return tipo.includes('distancia');
}
function alcanceExibicaoItem(item) {
  const alcance = String(item?.alcance || '').trim();
  if (alcance) return alcance;
  if (item?.type !== 'Arma') return '';
  if (itemEhDistancia(item)) return 'Alcance não definido';
  const carac = (item.caracteristicas || []).join(' ');
  return /alcance/i.test(carac) ? '3m' : '1,5m';
}
function bonusCriticoExpressao(item, dadoNatural, foiCritico) {
  if (!itemEfeitoAtivo(item) || !foiCritico) return '';
  const bruto = String(item.criticalBonus || '').trim();
  if (!bruto) return '';
  if (item.criticalBonusSomente20 && dadoNatural !== 20) return '';
  return bruto.replace(/^\+/, '');
}
function aplicarBonusCriticoItem(damageRes, item, dadoNatural, foiCritico) {
  const expressao = bonusCriticoExpressao(item, dadoNatural, foiCritico);
  if (!expressao) return damageRes;
  const rolado = rollDiceExpression(expressao);
  if (!damageRes) {
    return {
      total: rolado.total, text: String(rolado.total),
      detail: `${rolado.total}(${expressao} bônus de crítico)`,
      components: [{ total: rolado.total, formula: expressao, type: 'Crítico' }],
      isCrit: false, label: 'DANO'
    };
  }
  damageRes.total = (damageRes.total || 0) + rolado.total;
  damageRes.text = String(damageRes.total);
  damageRes.detail = `${damageRes.detail || ''} + ${rolado.total}(${expressao} bônus de crítico)`;
  if (Array.isArray(damageRes.components)) {
    damageRes.components.push({ total: rolado.total, formula: expressao, type: 'Crítico' });
  }
  return damageRes;
}

/* Migracao leve da ficha: completa campo que falta a partir do
   catalogo pelo nome, separa bonus de dano do de acerto, marca
   sintonizado legado e corrige alcance inventado de arma a
   distancia. Nao sobrescreve escolha gravada na ficha. */
function normalizarItensFicha(target) {
  if (!target || !Array.isArray(target.inventory)) return false;
  let mudou = false;
  const porNome = new Map((itemCatalog || []).map(item => [item.name, item]));
  const porNomeLimpo = new Map((itemCatalog || []).map(item =>
    [normalizarNomeCatalogo(item.name), item]));
  const porId = new Map((itemCatalog || []).map(item => [String(item.id), item]));
  target.inventory.forEach(item => {
    if (!item || typeof item !== 'object') return;
    const catalogo = (item.catalogId && porId.get(String(item.catalogId))) ||
      porNome.get(item.name) ||
      porNomeLimpo.get(normalizarNomeCatalogo(item.name));
    if (catalogo) {
      if (!item.catalogId) { item.catalogId = catalogo.id; mudou = true; }
      // Nome antigo com parenteses em ingles migra para o nome atual
      // do catalogo, achado pelo id. Nome personalizado fica.
      if (item.name !== catalogo.name &&
          normalizarNomeCatalogo(item.name) === normalizarNomeCatalogo(catalogo.name)) {
        item.name = catalogo.name; mudou = true;
      }
    }
    if (catalogo) {
      ['category', 'subcategory', 'rarity', 'source', 'defenseBonus', 'saveBonus',
        'defenseBonusCondicao', 'criticalBonus', 'criticalBonusSomente20',
        'armaBaseTipo', 'requerArmaBase', 'semDanoProprio', 'estadoItem',
        'armaduraBaseTipo', 'armaduraBaseCategorias', 'armaduraBaseExclui', 'requerArmaduraBase'].forEach(campo => {
        if (item[campo] === undefined && catalogo[campo] !== undefined) {
          item[campo] = catalogo[campo]; mudou = true;
        }
      });
      if (item.attunement === undefined && catalogo.attunement !== undefined) {
        item.attunement = catalogo.attunement; mudou = true;
      }
      if (item.damageBonus === undefined && catalogo.damageBonus !== undefined) {
        item.damageBonus = catalogo.damageBonus; mudou = true;
      }
      if (item.attackBonus === undefined && catalogo.attackBonus !== undefined) {
        item.attackBonus = catalogo.attackBonus; mudou = true;
      }
    }
    if (item.type === 'Arma' && item.damageBonus === undefined && item.attackBonus) {
      item.damageBonus = item.attackBonus; mudou = true;
    }
    if (itemRequerSintonizacao(item) && item.sintonizado === undefined) {
      item.sintonizado = item.equip === true; mudou = true;
    }
  if (item.type === 'Arma' && itemEhDistancia(item)) {
      const alcance = String(item.alcance || '').trim().replace('.', ',');
      if (!alcance || alcance === '1,5m') {
        const real = catalogo && String(catalogo.alcance || '').trim();
        item.alcance = real || ''; mudou = true;
      }
    }
    if (item.requerArmaduraBase && item.armaduraBase) {
      const base = baseArmaduraCatalogo(item);
      if (base) {
        if (!item.armaduraBaseId) { item.armaduraBaseId = base.id; mudou = true; }
        if (item.armaduraBase !== base.name &&
            normalizarNomeCatalogo(item.armaduraBase) === normalizarNomeCatalogo(base.name)) {
          item.armaduraBase = base.name; mudou = true;
        }
        // CA copiada da base sai do item: a conta deriva da base.
        if (String(item.defense ?? '') === String(base.defense ?? '')) {
          item.defense = ''; mudou = true;
        }
      }
    }
    if (item.requerArmaduraBase && item.armaduraBase === undefined) {
      // Ficha antiga ja tinha CA assumida gravada: preserva como base
      // legada, sem quebrar a CA nem inventar uma base nova.
      item.armaduraBase = item.defense ? 'Base antiga (CA gravada)' : '';
      mudou = true;
    }
    if (item.type === 'Arma' && item.requerArmaBase && !item.armaBase
        && String(item.damage || '').trim() === '1d4') {
      // 1d4 era o padrao silencioso do catalogo para arma generica.
      item.damage = ''; mudou = true;
    }
  });
  if (target.subclasses && typeof target.subclasses === 'object') {
    Object.entries(target.subclasses).forEach(([classe, sub]) => {
      if (SUBCLASSE_ALIASES[sub]) { target.subclasses[classe] = SUBCLASSE_ALIASES[sub]; mudou = true; }
    });
  }
  (target.abilities || []).forEach(hab => {
    if (hab && SUBCLASSE_ALIASES[hab.subclass]) { hab.subclass = SUBCLASSE_ALIASES[hab.subclass]; mudou = true; }
  });
  // Magias e habilidades antigas: nome migra pelo catalogId quando
  // houver; sem id, casa pelo nome sem o parenteses em ingles.
  const migrarNome = (entrada, catalogo, campoNome) => {
    if (!entrada || !catalogo?.length) return;
    const porIdCat = new Map(catalogo.map(e => [String(e.id), e]));
    const porNomeLimpoCat = new Map(catalogo.map(e => [normalizarNomeCatalogo(e.name), e]));
    const achado = (entrada.catalogId && porIdCat.get(String(entrada.catalogId))) ||
      porNomeLimpoCat.get(normalizarNomeCatalogo(entrada[campoNome]));
    if (!achado) return;
    if (!entrada.catalogId) { entrada.catalogId = achado.id; mudou = true; }
    if (entrada[campoNome] !== achado.name &&
        normalizarNomeCatalogo(entrada[campoNome]) === normalizarNomeCatalogo(achado.name)) {
      entrada[campoNome] = achado.name; mudou = true;
    }
  };
  (target.spells || []).forEach(spell => migrarNome(spell, spellCatalog, 'name'));
  (target.abilities || []).forEach(hab => migrarNome(hab, abilityCatalog, 'title'));
  return mudou;
}
window.itemRequerSintonizacao = itemRequerSintonizacao;
window.itemEfeitoAtivo = itemEfeitoAtivo;
window.bonusDanoItem = bonusDanoItem;
window.bonusAcertoItem = bonusAcertoItem;
window.contarSintonizados = contarSintonizados;
window.alcanceExibicaoItem = alcanceExibicaoItem;
window.normalizarItensFicha = normalizarItensFicha;
window.LIMITE_SINTONIZADOS = LIMITE_SINTONIZADOS;

// --- CATALOGOS COMPARTILHADOS: uma promessa por catalogo, sem baixar em duplicidade ---
const catalogPromises = {};
window.catalogosEstado = 'idle'; // idle | carregando | pronto | erro
window.carregarCatalogoCompartilhado = function (nome) {
  const token = localStorage.getItem('authToken') || '';
  // Catalogo so baixa depois do login, nunca na tela de entrada.
  if (!token) return Promise.reject(new Error('CATALOGO_SEM_LOGIN'));
  const chave = nome === 'items' ? `items:${token}` : nome;
  if (!catalogPromises[chave]) {
    catalogPromises[chave] = (async () => {
      const headers = token ? { 'Authorization': 'Bearer ' + token } : {};
      const response = await fetch(`${API_URL}/catalog/${nome}`, { headers });
      if (!response.ok) throw new Error(`Catalogo ${nome}: HTTP ${response.status}`);
      const dados = await response.json();
      return nome === 'items' && Array.isArray(dados)
        ? dados.filter(item => item.disabled !== true)
        : dados;
    })().catch(error => {
      delete catalogPromises[chave];
      throw error;
    });
  }
  return catalogPromises[chave];
};

async function carregarCatalogosDireita() {
  if (!localStorage.getItem('authToken')) return false;
  if (window.catalogosEstado === 'pronto') return true;
  window.catalogosEstado = 'carregando';
  window.dispatchEvent(new CustomEvent('catalogos-estado'));
  try {
    const [spells, abilities, items] = await Promise.all([
      window.carregarCatalogoCompartilhado('spells'),
      window.carregarCatalogoCompartilhado('abilities'),
      window.carregarCatalogoCompartilhado('items')
    ]);
    spellCatalog = spells;
    abilityCatalog = abilities;
    itemCatalog = items;
    window.catalogosEstado = 'pronto';
    window.dispatchEvent(new CustomEvent('catalogos-estado'));
    if (typeof state !== 'undefined' && state.nome &&
        normalizarItensFicha(state) && typeof saveStateToServer === 'function') {
      saveStateToServer();
    }
    if (typeof renderActiveTab === 'function' && state?.nome) renderActiveTab();
    return true;
  } catch (e) {
    window.catalogosEstado = 'erro';
    window.dispatchEvent(new CustomEvent('catalogos-estado'));
    console.error("Erro ao carregar catálogos da Direita:", e);
    if (typeof exibirAvisoTemporario === 'function') {
      exibirAvisoTemporario('Não foi possível carregar Itens/Magias/Habilidades. Verifique se o servidor está rodando.');
    }
    return false;
  }
}
window.carregarCatalogosDireita = carregarCatalogosDireita;
/* Abre catalogo esperando o download: enquanto baixa mostra estado
   de carregando, nunca "nenhum encontrado". */
async function abrirCatalogoAposCarregar(abrir) {
  if (window.catalogosEstado === 'pronto') { abrir(); return; }
  const overlay = document.createElement('div');
  overlay.className = 'catalog-loading-overlay';
  overlay.style.cssText = 'position:fixed; inset:0; z-index:20000; background:rgba(0,0,0,.85); display:flex; align-items:center; justify-content:center;';
  overlay.innerHTML = `<div role="dialog" aria-modal="true" aria-label="Carregando catálogo"
    style="background:#1a1a1a; border:2px solid #9c27b0; border-radius:12px; padding:28px 36px; color:#fff; text-align:center;">
    <p style="margin:0 0 14px; font-size:16px;">Carregando catálogo...</p>
    <button type="button" class="btn-add catalog-loading-cancel" style="min-height:44px; padding:10px 22px;">Cancelar</button></div>`;
  document.body.appendChild(overlay);
  let cancelado = false;
  overlay.querySelector('.catalog-loading-cancel').onclick = () => { cancelado = true; overlay.remove(); };
  overlay.querySelector('.catalog-loading-cancel').focus();
  const ok = await carregarCatalogosDireita();
  overlay.remove();
  if (cancelado) return;
  if (ok) abrir();
}

/* --- FUNÇÃO AUXILIAR: CALCULA NÍVEL TOTAL DO PERSONAGEM --- */
function getTotalCharacterLevel() {
  if (!state.niveisClasses) return 1;
  const total = Object.values(state.niveisClasses).reduce((acc, val) => acc + (parseInt(val) || 0), 0);
  return Math.max(1, total); // Garante no mínimo nível 1
}

/* =============================================================
   MAGIAS: ORIGEM, CONTAGEM, RITUAL, CD POR CLASSE E CONCENTRACAO
   Origem gravada na magia: classe, raca, antecedente, habilidade ou
   fora-da-classe. Checks gravados: contaPreparadas e contaConhecidas.
   Magia concedida que diz nao contar fica com os checks desligados e
   nao entra em limite nenhum. Aviso de limite nunca trava a ficha.
============================================================= */
const CLASSES_MAGIA_INFO = {
  mago: { nome: 'Mago', atributo: 'int', tipo: 'preparadas', ritual: 'grimorio' },
  clerigo: { nome: 'Clérigo', atributo: 'sab', tipo: 'preparadas', ritual: 'preparada' },
  druida: { nome: 'Druida', atributo: 'sab', tipo: 'preparadas', ritual: 'preparada' },
  paladino: { nome: 'Paladino', atributo: 'car', tipo: 'preparadas', ritual: '' },
  artifice: { nome: 'Artífice', atributo: 'int', tipo: 'preparadas', ritual: 'preparada' },
  bardo: { nome: 'Bardo', atributo: 'car', tipo: 'conhecidas', ritual: 'conhecida' },
  feiticeiro: { nome: 'Feiticeiro', atributo: 'car', tipo: 'conhecidas', ritual: '' },
  bruxo: { nome: 'Bruxo', atributo: 'car', tipo: 'conhecidas', ritual: '' },
  patrulheiro: { nome: 'Patrulheiro', atributo: 'sab', tipo: 'conhecidas', ritual: '' },
  'blood hunter': { nome: 'Caçador de Sangue', atributo: 'int', tipo: 'conhecidas', ritual: '' },
  guerreiro: { nome: 'Guerreiro', atributo: 'int', tipo: 'conhecidas', ritual: '' },
  ladino: { nome: 'Ladino', atributo: 'int', tipo: 'conhecidas', ritual: '' }
};
const ORIGENS_MAGIA = {
  classe: 'Classe',
  raca: 'Raça',
  antecedente: 'Antecedente',
  habilidade: 'Habilidade',
  'fora-da-classe': 'Fora da classe'
};

function normalizarChaveMagia(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/* Classe jogavel de um texto do catalogo. Subclasse ou origem de cenario
   nao vira classe: Dunamancia, Cronurgia e Graviturgia sao do Mago;
   Dread Necromancer e Necromante sao origem, nao classe jogavel. */
function chaveClasseMagia(nome) {
  const bruto = normalizarChaveMagia(nome);
  if (!bruto) return '';
  if (bruto === 'cacador de sangue') return 'blood hunter';
  if (bruto.includes('dread necromancer') || bruto === 'necromante') return '';
  const base = bruto.replace(/\(.*\)/, '').trim();
  if (CLASSES_MAGIA_INFO[base]) return base;
  if (bruto.includes('cavaleiro arcano')) return 'guerreiro';
  if (bruto.includes('trapaceiro arcano')) return 'ladino';
  return '';
}

function classesMagiaDoCatalogo(spell) {
  return String(spell?.spellClass || '')
    .split(',')
    .map(parte => chaveClasseMagia(parte))
    .filter((chave, indice, lista) => chave && lista.indexOf(chave) === indice);
}

/* Classes do personagem que podem receber a magia. Cavaleiro e
   Trapaceiro Arcano usam a lista do Mago; Alma Profana, a do Bruxo. */
function classesMagiaDoPersonagem() {
  const niveis = state?.niveisClasses || {};
  const chaves = Object.entries(niveis)
    .filter(([, nivel]) => (parseInt(nivel, 10) || 0) > 0)
    .map(([chave]) => normalizarChaveMagia(chave));
  const resultado = new Set(chaves.filter(chave => CLASSES_MAGIA_INFO[chave]));
  const subclasses = state?.subclasses || {};
  const textosSubclasse = Object.values(subclasses).map(normalizarChaveMagia).join(' ');
  const textosHabilidade = (state?.abilities || [])
    .map(h => `${normalizarChaveMagia(h.class)} ${normalizarChaveMagia(h.subclass)}`)
    .join(' ');
  if ((resultado.has('guerreiro') && (textosSubclasse.includes('cavaleiro arcano') || textosHabilidade.includes('cavaleiro arcano'))) ||
      (resultado.has('ladino') && (textosSubclasse.includes('trapaceiro arcano') || textosHabilidade.includes('trapaceiro arcano')))) {
    resultado.add('mago');
  }
  if (resultado.has('blood hunter') &&
      (textosSubclasse.includes('alma profana') || textosHabilidade.includes('alma profana'))) {
    resultado.add('bruxo');
  }
  return resultado;
}

function tipoConjuracaoDaMagia(spell) {
  const chave = chaveClasseMagia(spell?.spellClass);
  return CLASSES_MAGIA_INFO[chave]?.tipo || '';
}

function origemDaMagia(spell) {
  if (spell?.origem && ORIGENS_MAGIA[spell.origem]) return spell.origem;
  return 'classe';
}

/* Leitura de concessao: habilidade, raca ou antecedente gravados na
   ficha que citam a magia dizendo que ela nao conta ou esta sempre
   preparada. Vale para o check nascer desligado ao adicionar. */
function concessaoSemContagem(nomeMagia) {
  const alvo = normalizarChaveMagia(nomeMagia);
  if (!alvo) return null;
  const textos = [];
  (state?.abilities || []).forEach(h => {
    textos.push({
      origem: normalizarChaveMagia(h.category).includes('raca') ? 'raca'
        : normalizarChaveMagia(h.category).includes('antecedente') ? 'antecedente'
        : 'habilidade',
      texto: normalizarChaveMagia(`${h.title || ''} ${String(h.description || '').replace(/<[^>]*>/g, ' ')}`)
    });
  });
  const achado = textos.find(item =>
    item.texto.includes(alvo) &&
    /(nao conta|nao contam|sempre preparad|sem contar)/.test(item.texto));
  return achado ? achado.origem : null;
}

/* Defaults de contagem ao adicionar ou criar a magia. */
function defaultsContagemMagia(spell, origem) {
  const tipo = tipoConjuracaoDaMagia(spell);
  const concedida = origem !== 'classe';
  return {
    contaPreparadas: !concedida && tipo === 'preparadas',
    contaConhecidas: !concedida && tipo !== 'preparadas'
  };
}

function magiaContaPreparadas(spell) {
  if (!spell || (parseInt(spell.levelNumber, 10) || 0) <= 0) return false;
  if (spell.alwaysPrepared) return false;
  if (typeof spell.contaPreparadas === 'boolean') return spell.contaPreparadas;
  if (origemDaMagia(spell) !== 'classe') return false;
  return tipoConjuracaoDaMagia(spell) === 'preparadas';
}

function magiaContaConhecidas(spell) {
  if (!spell) return false;
  if (typeof spell.contaConhecidas === 'boolean') return spell.contaConhecidas;
  if (spell.alwaysPrepared) return false;
  if (origemDaMagia(spell) !== 'classe') return false;
  return tipoConjuracaoDaMagia(spell) !== 'preparadas';
}

/* Contagem sem duplicata: a mesma magia duas vezes conta uma so. */
function contarMagiasUnicas(spells, filtro) {
  const vistas = new Set();
  (spells || []).forEach(spell => {
    if (!filtro(spell)) return;
    const chave = `${normalizarChaveMagia(spell.name)}|${chaveClasseMagia(spell.spellClass)}|${parseInt(spell.levelNumber, 10) || 0}`;
    vistas.add(chave);
  });
  return vistas.size;
}

function contarPreparadasContaveis(spells = state?.spells || []) {
  return contarMagiasUnicas(spells, spell => spell.active && magiaContaPreparadas(spell));
}

function recursosMagiaAtuais() {
  try {
    return calcularRecursosTotais(state?.niveisClasses || {}, state?.abilities || [],
      state?.atributos || {}, state?.subclasses || {});
  } catch (e) {
    return { slots: [0, 0, 0, 0, 0, 0, 0, 0, 0], pacts: { bruxo: { qtd: 0, nivel: 0 }, almaProfana: { qtd: 0, nivel: 0 } }, infoConjuracao: [] };
  }
}

function limitePreparadasAtual() {
  return recursosMagiaAtuais().infoConjuracao
    .filter(info => info.tipo === 'preparadas')
    .reduce((acc, info) => acc + (parseInt(info.preparadas, 10) || 0), 0);
}

/* Aviso unico de limites: preparadas, conhecidas e truques por classe.
   Nunca trava; so avisa para ajustar quando puder. */
function avisarLimitesMagias() {
  if (typeof exibirAvisoTemporario !== 'function') return;
  const avisos = [];
  const limitePrep = limitePreparadasAtual();
  const preparadas = contarPreparadasContaveis();
  if (limitePrep > 0 && preparadas > limitePrep) {
    avisos.push(`Preparadas acima do limite: ${preparadas} de ${limitePrep}`);
  }
  recursosMagiaAtuais().infoConjuracao.forEach(info => {
    if (!info.chave) return;
    const daClasse = spell => chaveClasseMagia(spell.spellClass) === info.chave &&
      origemDaMagia(spell) === 'classe' && magiaContaConhecidas(spell);
    if (info.tipo === 'conhecidas' && (parseInt(info.conhecidas, 10) || 0) >= 0) {
      const conhecidas = contarMagiasUnicas(state?.spells || [],
        spell => (parseInt(spell.levelNumber, 10) || 0) > 0 && daClasse(spell));
      const limite = parseInt(info.conhecidas, 10) || 0;
      if (conhecidas > limite) avisos.push(`${info.classe}: conhecidas ${conhecidas} de ${limite}`);
    }
    if (info.truques !== undefined) {
      const truques = contarMagiasUnicas(state?.spells || [],
        spell => (parseInt(spell.levelNumber, 10) || 0) === 0 && daClasse(spell));
      const limiteTruques = parseInt(info.truques, 10) || 0;
      if (truques > limiteTruques) avisos.push(`${info.classe}: truques ${truques} de ${limiteTruques}`);
    }
  });
  const infoBH = recursosMagiaAtuais().infoConjuracao.find(info => info.maldicoes !== undefined);
  if (infoBH) {
    const conhecidas = (state?.abilities || []).filter(isBloodCurseAbility).length;
    if (conhecidas > infoBH.maldicoes) {
      avisos.push(`${nomeExibicaoClasse(infoBH.classe)}: maldições conhecidas ${conhecidas} de ${infoBH.maldicoes}`);
    }
  }
  if (avisos.length) {
    exibirAvisoTemporario(`${avisos.join('<br>')}.<br>Nada foi travado, ajuste quando puder.`);
  }
}
window.avisarLimitesMagias = avisarLimitesMagias;
window.avisarLimitePreparadas = avisarLimitesMagias;

/* Ritual pela regra padrao: Mago usa o grimorio sem preparar; Clerigo,
   Druida e Artifice precisam da magia preparada; Bardo, conhecida.
   Paladino, Patrulheiro, Feiticeiro, Bruxo e terco nao tem ritual de
   classe. Magia concedida por raca, antecedente ou habilidade pode ser
   ritual se a concessao disser; aqui o check da magia manda. */
/* Correcao de Pedro: magia concedida por raca, antecedente ou
   habilidade com ritual=true libera ritual SEMPRE, sem gastar
   espaco e mesmo sem preparar. A origem gravada na magia manda;
   habilidade da ficha citando a magia tambem marca a concessao. */
const ORIGENS_RITUAL_CONCEDIDO = new Set(['raca', 'antecedente', 'habilidade']);
function concessaoRitual(nomeMagia) {
  const alvo = normalizarChaveMagia(nomeMagia);
  if (!alvo) return null;
  const achada = (state?.abilities || []).find(h => {
    const texto = normalizarChaveMagia(
      `${h.title || ''} ${String(h.description || '').replace(/<[^>]*>/g, ' ')}`);
    return texto.includes(alvo);
  });
  if (!achada) return null;
  const categoria = normalizarChaveMagia(achada.category);
  return categoria.includes('raca') ? 'raca'
    : categoria.includes('antecedente') ? 'antecedente' : 'habilidade';
}
window.concessaoRitual = concessaoRitual;
function regraRitualDaMagia(spell) {
  if (!spell?.ritual) return '';
  if (spell.ritualConcedido) return 'concedido';
  if (ORIGENS_RITUAL_CONCEDIDO.has(origemDaMagia(spell))) return 'concedido';
  const chave = chaveClasseMagia(spell.spellClass);
  return CLASSES_MAGIA_INFO[chave]?.ritual || '';
}

function podeConjurarComoRitual(spell) {
  const regra = regraRitualDaMagia(spell);
  if (!regra) return false;
  if (regra === 'preparada') return !!(spell.active || spell.alwaysPrepared);
  return true;
}

/* Disponibilidade sem olhar espaco: conhecida nao precisa do check de
   preparada; preparada precisa estar ativa, salvo sempre preparada ou
   concedida fora da contagem. Truque conhecido esta sempre disponivel. */
function magiaDisponivelParaConjurar(spell) {
  if (!spell) return false;
  if ((parseInt(spell.levelNumber, 10) || 0) <= 0) return true;
  if (spell.active || spell.alwaysPrepared) return true;
  if (origemDaMagia(spell) !== 'classe') return true;
  if (tipoConjuracaoDaMagia(spell) === 'conhecidas') return true;
  return false;
}

/* Atributo, CD e ataque pela classe gravada na magia, nao pela
   configuracao global. A configuracao global so entra no extra e
   quando a magia nao tem classe reconhecida. */
function atributoConjuracaoDaMagia(spell) {
  if (spell?.atributoConjuracao) return spell.atributoConjuracao;
  const chave = chaveClasseMagia(spell?.spellClass);
  if (CLASSES_MAGIA_INFO[chave]) return CLASSES_MAGIA_INFO[chave].atributo;
  return state?.spellDCConfig?.selectedAttr || '';
}

function proficienciaAtualMagia() {
  const profEl = document.getElementById('proficienciaValor');
  const doDom = profEl ? parseInt(String(profEl.textContent).replace('+', ''), 10) : NaN;
  if (!Number.isNaN(doDom) && doDom > 0) return doDom;
  const total = Object.values(state?.niveisClasses || {})
    .reduce((acc, nivel) => acc + (parseInt(nivel, 10) || 0), 0);
  return Math.floor((Math.max(1, total) - 1) / 4) + 2;
}

function modificadorAtributoMagia(attrKey) {
  const mapaEstado = { con: 'n1', dex: 'n2', sab: 'n3', car: 'n4', int: 'n5', for: 'n6' };
  const bruto = state?.atributos?.[mapaEstado[attrKey]];
  if (bruto !== undefined && bruto !== null && bruto !== '') {
    const valor = parseInt(bruto, 10);
    if (!Number.isNaN(valor)) return Math.floor((valor - 10) / 2);
  }
  return typeof getAttributeMod === 'function' ? getAttributeMod(attrKey) : 0;
}

function valoresConjuracaoDaMagia(spell) {
  const attrKey = atributoConjuracaoDaMagia(spell);
  if (!attrKey || attrKey === 'none') return null;
  const prof = proficienciaAtualMagia();
  const mod = modificadorAtributoMagia(attrKey);
  const extra = parseInt(state?.spellDCConfig?.extraMod, 10) || 0;
  return { attrKey, prof, mod, extra, ataque: prof + mod + extra, cd: 8 + prof + mod + extra };
}

/* Como a magia resolve: ataque magico, resistencia, cura ou automatica.
   Cura e buff nao ganham ataque magico indevido e critico nao dobra cura. */
const MAGIAS_ATAQUE_ARMA = ['lamina estrondosa', 'lamina da chama esverdeada', 'golpe de zefiro', 'lamina das sombras', 'bordao mistico'];
const MAGIAS_CURA_COM_MOD = ['curar ferimentos', 'palavra curativa', 'oracao curativa', 'palavra curativa em massa', 'curar ferimentos em massa'];
function tipoResolucaoMagia(spell) {
  if (spell?.resolucao) return spell.resolucao;
  const nome = normalizarChaveMagia(spell?.name);
  if (MAGIAS_ATAQUE_ARMA.includes(nome)) return 'arma';
  const resistencia = String(spell?.attrs?.resistencia || '').trim();
  if (resistencia && resistencia !== '-') return 'resistencia';
  const descricao = normalizarChaveMagia(String(spell?.description || '').replace(/<[^>]*>/g, ' '));
  if (nome === 'pedra magica' ||
      /ataque magico|ataque (a distancia|corpo a corpo|corpo-a-corpo) com magia|faca um ataque/.test(descricao)) {
    return 'ataque';
  }
  if (MAGIAS_CURA_COM_MOD.includes(nome) ||
      /recupera(m)? pontos de vida|pontos de vida temporarios|cura igual/.test(descricao)) {
    return 'cura';
  }
  return 'automatica';
}

function formulaMagiaValida(formula) {
  const texto = String(formula || '').trim();
  return !!texto && texto !== '-' && texto !== '0';
}

/* Formula exibida e rolada no circulo escolhido, com escala de truque
   por nivel do personagem e casos especiais. */
function tierTruque() {
  const nivel = getTotalCharacterLevel();
  if (nivel >= 17) return 4;
  if (nivel >= 11) return 3;
  if (nivel >= 5) return 2;
  return 1;
}

function formulaExibicaoMagia(spell, circuloEscolhido) {
  const base = parseInt(spell?.levelNumber, 10) || 0;
  const circulo = Math.max(base, parseInt(circuloEscolhido, 10) || base);
  const nome = normalizarChaveMagia(spell?.name);
  const tier = tierTruque();

  if (nome === 'lamina estrondosa') {
    return tier > 1 ? `Arma + ${tier - 1}d8` : 'Arma';
  }
  if (nome === 'lamina da chama esverdeada') {
    return tier > 1 ? `Arma + ${tier - 1}d8` : 'Arma';
  }
  if (nome === 'pedagio dos mortos') {
    return `${tier}d8 ou ${tier}d12`;
  }
  if (nome === 'pedra magica') {
    const mod = valoresConjuracaoDaMagia(spell)?.mod || 0;
    return `1d6${mod >= 0 ? '+' : ''}${mod}`;
  }
  if (nome === 'rajada mistica') {
    return `${spell.damage || '1d10'} (${tier}x)`;
  }
  if (base === 0) {
    const scaling = String(spell?.scaling || '');
    const match = scaling.match(/^(\d*)d(\d+)/i);
    if (match && tier > 1 && formulaMagiaValida(spell.damage)) {
      const qtd = (match[1] === '' ? 1 : parseInt(match[1], 10)) * tier;
      return `${qtd}d${match[2]}`;
    }
    return spell?.damage || '';
  }
  let formula = spell?.damage || '';
  if (circulo > base && spell?.scaling && spell.scaling !== '-') {
    formula = calculateNewDamage(formula, spell.scaling, base, circulo);
  }
  if (tipoResolucaoMagia(spell) === 'cura' && MAGIAS_CURA_COM_MOD.includes(nome) &&
      formulaMagiaValida(formula) && !/[+-]\s*\d+\s*$/.test(String(formula).trim())) {
    const mod = valoresConjuracaoDaMagia(spell)?.mod || 0;
    if (mod !== 0) formula = `${formula}${mod > 0 ? '+' : ''}${mod}`;
  }
  return formula;
}

/* Texto do upcast que nao e dado: alvos, projeteis, duracao e alcance
   conforme os dados da magia, no circulo escolhido manualmente. */
function textoUpcastMagia(spell, circuloEscolhido) {
  const base = parseInt(spell?.levelNumber, 10) || 0;
  const circulo = Math.max(base, parseInt(circuloEscolhido, 10) || base);
  if (base <= 0 || circulo <= base) return '';
  const nome = normalizarChaveMagia(spell?.name);
  const acima = circulo - base;
  const scaling = String(spell?.scaling || '');

  if (nome.includes('misseis magicos de jim')) return `${3 + acima} dardos, um ataque por dardo`;
  if (nome === 'misseis magicos') return `${3 + acima} projéteis`;
  if (nome === 'raio ardente') return `${3 + acima} raios, um ataque por raio`;
  if (nome === 'corrente de relampagos') return `1 alvo + ${3 + acima} secundários`;
  if (nome === 'pequenos meteoros de melf') return `${6 + 2 * acima} meteoros`;
  if (nome === 'ossos da terra') return `${acima * 2} pilares a mais`;
  if (nome === 'coroa de estrelas') return `${7 + 2 * acima} estrelas`;
  if (nome === 'mortalha espiritual') return `dano ${1 + Math.floor(acima / 2)}d8`;
  if (nome.includes('murchar e florescer')) return `+${acima}d6 de dano e +${acima} Dado de Vida de cura`;
  if (nome.includes('distorcao de vortice')) return `alcance ${9 + 9 * acima}m`;
  if (scaling.includes('alvo por circulo') || scaling.includes('alvo por círculo')) {
    return `${1 + acima} alvos`;
  }
  if (scaling.includes('pv temp')) return `+${5 * acima} PV temporários a mais`;
  if (scaling.toLowerCase().includes('estatisticas') || scaling.toLowerCase().includes('estatísticas')) {
    return `estatísticas do ${circulo}º círculo`;
  }

  const duracoes = {
    'bruxaria': [[5, '24 horas'], [3, '8 horas']],
    "marca do cacador": [[5, '24 horas'], [3, '8 horas']],
    'rogar maldicao': [[9, 'permanente'], [7, '24 horas'], [5, '8 horas'], [4, '10 minutos']],
    'dominar besta': [[7, '8 horas'], [6, '1 hora'], [5, '10 minutos']],
    'dominar pessoa': [[8, '8 horas'], [7, '1 hora'], [6, '10 minutos']],
    'ancora planar': [[9, '1 ano e 1 dia'], [8, '180 dias'], [7, '30 dias'], [6, '10 dias']],
    'missao (geas)': [[9, 'permanente'], [7, '1 ano']],
    'sugestao em massa': [[9, '1 ano e 1 dia'], [8, '30 dias'], [7, '10 dias']],
    'dominar monstro': [[9, '8 horas']],
    'imagem maior': [[6, 'permanente, sem concentração']]
  };
  if (duracoes[nome]) {
    const faixa = duracoes[nome].find(([minimo]) => circulo >= minimo);
    if (faixa) return `duração ${faixa[1]}`;
  }
  if (nome === 'mensageiro animal') return `duração +${48 * acima} horas`;
  if (nome === 'circulo magico') return `duração +${acima} hora${acima > 1 ? 's' : ''}`;

  const descricao = String(spell?.description || '').replace(/<[^>]*>/g, ' ');
  const trecho = descricao.match(/(?:em n[ií]veis superiores|n[ií]veis superiores)\s*:?\s*([^.]*\.)/i);
  if (trecho) {
    const texto = trecho[1].trim();
    if (/criatura adicional|alvo adicional/i.test(texto)) {
      const alvoBase = parseInt(String(spell?.attrs?.alvo || '').match(/\d+/)?.[0], 10);
      return Number.isNaN(alvoBase) ? `+${acima} alvo${acima > 1 ? 's' : ''}` : `${alvoBase + acima} alvos`;
    }
    if (scaling === '-' || !/^\d+d\d+/.test(scaling)) return texto;
  }
  return '';
}

function alvoExibicaoMagia(spell, circuloEscolhido) {
  const texto = textoUpcastMagia(spell, circuloEscolhido);
  if (/alvos?$|secundários$/.test(texto)) return texto;
  return spell?.attrs?.alvo || '';
}

function duracaoExibicaoMagia(spell, circuloEscolhido) {
  const texto = textoUpcastMagia(spell, circuloEscolhido);
  if (texto.startsWith('duração ')) return texto.replace(/^duração /, '');
  return spell?.attrs?.duracao || '';
}

/* Concentracao: uma magia por vez, com nome gravado. Trocar avisa qual
   estava ativa; dano avisa para rolar Constituicao, sem rolar sozinha;
   incapacitado e descanso longo encerram. */
function concentracaoAtual() {
  return state?.concentracaoMagia?.name || '';
}

function sincronizarCondicaoConcentracao(ativa) {
  const conditions = new Set(Array.isArray(state.conditions) ? state.conditions : []);
  if (ativa) conditions.add('concentrating'); else conditions.delete('concentrating');
  state.conditions = [...conditions];
  if (typeof renderizarCondicoesFicha === 'function') renderizarCondicoesFicha();
  if (state._id && window.socket?.connected) {
    window.socket.emit('character:condition_toggle', {
      characterId: String(state._id),
      condition: 'concentrating',
      active: ativa
    });
  }
}

function encerrarConcentracao(motivo = '') {
  if (danoConcentracaoTimer) { clearTimeout(danoConcentracaoTimer); danoConcentracaoTimer = null; }
  danoConcentracaoPendente = 0;
  const anterior = concentracaoAtual();
  const tinhaCondicao = Array.isArray(state.conditions) && state.conditions.includes('concentrating');
  if (!anterior && !tinhaCondicao) return false;
  state.concentracaoMagia = null;
  sincronizarCondicaoConcentracao(false);
  if (motivo && typeof exibirAvisoTemporario === 'function') {
    exibirAvisoTemporario(`Concentração${anterior ? ` em ${anterior}` : ''} encerrada: ${motivo}.`);
  }
  return true;
}
window.encerrarConcentracao = encerrarConcentracao;

let danoConcentracaoPendente = 0;
let danoConcentracaoTimer = null;
function avisarDanoConcentracao(dano) {
  const valor = Math.max(0, parseInt(dano, 10) || 0);
  const ativa = concentracaoAtual();
  const concentrando = ativa || (Array.isArray(state?.conditions) && state.conditions.includes('concentrating'));
  if (!valor || !concentrando) return;
  // Dano dividido entre vida temporaria e atual, editado em duas
  // caixas seguidas, soma num aviso so, com a CD da soma.
  danoConcentracaoPendente += valor;
  if (danoConcentracaoTimer) clearTimeout(danoConcentracaoTimer);
  danoConcentracaoTimer = setTimeout(() => {
    const total = danoConcentracaoPendente;
    danoConcentracaoPendente = 0;
    danoConcentracaoTimer = null;
    const nomeAtual = concentracaoAtual();
    const ainda = nomeAtual ||
      (Array.isArray(state?.conditions) && state.conditions.includes('concentrating'));
    if (!total || !ainda) return;
    const cd = Math.max(10, Math.floor(total / 2));
    if (typeof exibirAvisoTemporario === 'function') {
      exibirAvisoTemporario(
        `Você sofreu ${total} de dano concentrando${nomeAtual ? ` em ${nomeAtual}` : ''}. ` +
        `Role uma salvaguarda de Constituição CD ${cd} para manter a concentração. Nada foi rolado automaticamente.`);
    }
  }, 700);
}
window.avisarDanoConcentracao = avisarDanoConcentracao;

// --- NO TOPO DO ARQUIVO DireitaJS.js ---
window.isUserInteracting = false;
window.interactionTimer = null;

window.travarTelaParaClique = function () {
  window.isUserInteracting = true;
  if (window.interactionTimer) clearTimeout(window.interactionTimer);
  window.interactionTimer = setTimeout(() => {
    window.isUserInteracting = false;
  }, 2000); // 2 segundos de blindagem total
};


// Catalogos so depois do login: o index chama ao entrar na conta.
window.carregarCatalogosAposLogin = function () {
  carregarCatalogosDireita();
  if (typeof carregarDadosHeader === 'function') carregarDadosHeader();
};


let saveTimer = null;
let saveQueue = Promise.resolve();
let saveGeneration = 0;
let isUserInteracting = false; // NOVA VARIÁVEL: O "Escudo"
const LOCAL_UI_PREFIX = 'dnd-sheet-ui:';

function getLocalUiState(nome = state.nome) {
  if (!nome) return {};
  try {
    return JSON.parse(localStorage.getItem(`${LOCAL_UI_PREFIX}${nome}`) || '{}');
  } catch (e) {
    return {};
  }
}

function saveLocalUiState() {
  if (!state.nome) return;
  const uiState = {
    collapsedSections: state.collapsedSections || {},
    inventoryExpanded: Object.fromEntries((state.inventory || []).map(item => [String(item.id), !!item.expanded])),
    spellsExpanded: Object.fromEntries((state.spells || []).map(spell => [String(spell.id), !!spell.expanded])),
    abilitiesExpanded: Object.fromEntries((state.abilities || []).map(ability => [String(ability.id), !!ability.expanded])),
    listFilters: getLocalUiState().listFilters || {},
    minimizedPreparedSpells: !!state.minimizedPreparedSpells,
    minimizedPreparedAbilities: !!state.minimizedPreparedAbilities,
    organization: getLocalUiState().organization || {},
    // Favoritos antigos do navegador ficam guardados ate o servidor
    // confirmar a migracao; apagar antes perdia o favorito se o
    // salvamento falhasse.
    ...(getLocalUiState().favorites ? { favorites: getLocalUiState().favorites } : {})
  };
  localStorage.setItem(`${LOCAL_UI_PREFIX}${state.nome}`, JSON.stringify(uiState));
}

function toggleFavorite(collection, id) {
  const item = (state[collection] || []).find(entry => String(entry.id) === String(id));
  if (!item) return;
  item.favorite = !item.favorite;
  saveStateToServer();
  renderActiveTab();
}

function isFavorite(item) {
  return !!item?.favorite;
}

const ITEM_IMAGE_ALIASES = {
  'Pistola de Pederneira': 'Pistola',
  'Mosquete de Pederneira': 'Mosquete'
};

const ITEM_IMAGE_FOLDERS = {
  'Armas|Corpo-a-corpo': 'armas/corpo-a-corpo',
  'Armas|A distancia': 'armas/a-distancia',
  'Armas|Munição': 'armas/municao',
  'Armas|Fora de epoca': 'armas/fora-de-epoca',
  'Armaduras|Armaduras': 'armaduras/armaduras',
  'Armaduras|Escudos': 'armaduras/escudos',
  'Utensílios|Utensílios gerais': 'utensilios/utensilios-gerais',
  'Utensílios|Focos Mágicos': 'utensilios/focos-magicos',
  'Conjuntos|Kits': 'conjuntos/kits',
  'Conjuntos|Pacotes': 'conjuntos/pacotes',
  'Conjuntos|Ferramentas': 'conjuntos/ferramentas',
  'Provisão|Comida': 'provisao/comida',
  'Provisão|Transporte/Animais': 'provisao/transporte-animais',
  'Provisão|Hospedagem': 'provisao/hospedagem'
};

const ITEM_NAMES_WITHOUT_IMAGE = new Set([
  'Arcabuz',
  'Bacamarte',
  'Canhão de Mão'
]);

const SPELL_IMAGE_PRESETS = {
  Abjuração: 'img/icon-escolas/abjuracao.svg',
  Conjuração: 'img/icon-escolas/conjuracao.svg',
  Adivinhação: 'img/icon-escolas/adivinhacao.svg',
  Encantamento: 'img/icon-escolas/encantamento.svg',
  Evocação: 'img/icon-escolas/evocacao.svg',
  Ilusão: 'img/icon-escolas/ilusao.svg',
  Necromancia: 'img/icon-escolas/necromancia.svg',
  Transmutação: 'img/icon-escolas/transmutacao.svg'
};

const SPELL_D20_ICON = `
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <polygon points="12,2 21,7.2 21,16.8 12,22 3,16.8 3,7.2" fill="#ffffff" stroke="#18181b" stroke-width="1.3" stroke-linejoin="round"/>
    <polygon points="12,6.2 17.6,15.5 6.4,15.5" fill="none" stroke="#18181b" stroke-width="1.25" stroke-linejoin="round"/>
    <line x1="12" y1="2" x2="12" y2="6.2" stroke="#18181b" stroke-width="1.2"/>
    <line x1="21" y1="7.2" x2="17.6" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
    <line x1="3" y1="7.2" x2="6.4" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
    <line x1="21" y1="16.8" x2="17.6" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
    <line x1="3" y1="16.8" x2="6.4" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
    <line x1="12" y1="22" x2="17.6" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
    <line x1="12" y1="22" x2="6.4" y2="15.5" stroke="#18181b" stroke-width="1.2"/>
  </svg>
`;

function getItemImage(item) {
  if (item?.image && /^data:image\/|^(?:\.?\/)?img\//i.test(item.image)) return item.image;
  return getDefaultItemImage(item);
}

const ITEM_GENERIC_IMAGE = 'img/imagem-no-site/dado.png';

function getDefaultItemImage(item) {
  const name = item?.name?.trim();
  if (!name || ITEM_NAMES_WITHOUT_IMAGE.has(name)) return ITEM_GENERIC_IMAGE;
  const catalogItem = itemCatalog.find(catalogEntry =>
    (item.id && String(catalogEntry.id) === String(item.id)) || catalogEntry.name === name);
  if (catalogItem?.image) return catalogItem.image;
  return ITEM_GENERIC_IMAGE;
}

function bindEntityImageEditor(root, entity, defaultImage, type) {
  const editor = root.querySelector('[data-image-editor]');
  if (!editor) return;
  const preview = editor.querySelector('.entity-image-preview');
  const fileInput = editor.querySelector('input[type="file"]');
  let imageClickArmed = false;

  preview.addEventListener('error', () => {
    if (preview.src.endsWith(defaultImage)) return;
    preview.src = defaultImage;
  });

  const setImage = source => {
    if (!source) return;
    editor.dataset.customImage = source;
    delete editor.dataset.imageCleared;
    preview.src = source;
  };

  const openCropEditor = source => {
    if (typeof window.iniciarCorteImagem === 'function') {
      window.iniciarCorteImagem(source, setImage);
    } else {
      setImage(source);
    }
  };

  const readFile = file => {
    if (!file?.type?.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => openCropEditor(reader.result);
    reader.readAsDataURL(file);
  };

  editor.setAttribute('tabindex', '0');
  editor.setAttribute('role', 'button');
  editor.setAttribute('aria-label', 'Selecionar ou colar imagem');

  const activateEditorFocus = () => {
    editor.classList.add('is-focused');
    editor.style.borderColor = '#b455e6';
    editor.style.background = 'rgba(180, 85, 230, .08)';
    editor.style.boxShadow = '0 0 0 2px rgba(180, 85, 230, .18)';
  };
  const deactivateEditorFocus = () => {
    editor.classList.remove('is-focused');
    editor.style.removeProperty('border-color');
    editor.style.removeProperty('background');
    editor.style.removeProperty('box-shadow');
  };

  editor.addEventListener('focus', () => {
    activateEditorFocus();
  });
  editor.addEventListener('blur', () => {
    deactivateEditorFocus();
    imageClickArmed = false;
  });
  editor.addEventListener('keydown', event => {
    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
    event.preventDefault();
    delete editor.dataset.customImage;
    editor.dataset.imageCleared = '1';
    fileInput.value = '';
    preview.src = defaultImage;
  });
  editor.addEventListener('pointerdown', () => {
    const wasFocused = document.activeElement === editor;
    if (!wasFocused) {
      activateEditorFocus();
      editor.focus({ preventScroll: true });
      imageClickArmed = true;
      return;
    }

    if (imageClickArmed) {
      fileInput.click();
      imageClickArmed = false;
    }
  });
  editor.addEventListener('click', () => {
    if (document.activeElement !== editor) {
      editor.focus({ preventScroll: true });
      imageClickArmed = true;
    }
  });

  fileInput.onchange = () => readFile(fileInput.files?.[0]);

  const pasteHandler = event => {
    const image = [...(event.clipboardData?.items || [])].find(item => item.type.startsWith('image/'))?.getAsFile();
    if (!image) return;
    event.preventDefault();
    readFile(image);
  };
  editor.addEventListener('paste', pasteHandler);
}

function getSpellImage(spell) {
  const spellSchoolFolders = {
    'Abjuração': 'abjuracao',
    'Adivinhação': 'adivinhacao',
    'Conjuração': 'conjuracao',
    'Encantamento': 'encantamento',
    'Evocação': 'evocacao',
    'Ilusão': 'ilusao',
    'Necromancia': 'necromancia',
    'Transmutação': 'transmutacao'
  };

  if (spell?.id && spellCatalog.length) {
    const catalogSpell = spellCatalog.find(entry => String(entry.id) === String(spell.id));
    if (catalogSpell?.image) return catalogSpell.image;
  }

  const normalizedSchool = String(spell?.school || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const folder = spellSchoolFolders[normalizedSchool];
  if (folder && spell?.name) {
    if (!spell.image || /^img\/(?:spells\/|magia-icon\/)/i.test(spell.image)) {
      return `img/img-magias/${folder}/${spell.name}.png`;
    }
  }

  if (spell?.image) {
    if (/^data:image\/|^(?:\.?\/)?img\//i.test(spell.image)) return spell.image;
    if (/\.(png|jpe?g|webp|gif|svg)$/i.test(spell.image)) return `img/spells/${spell.image}`;
  }
  return getDefaultSpellImage(spell);
}

function getDefaultSpellImage(spell) {
  return SPELL_IMAGE_PRESETS[spell?.school] || 'img/icon-escolas/magia.svg';
}

function renderItemImage(item, className = 'item-card-image') {
  const fallback = escapeHtml(getDefaultItemImage(item));
  const srcItem = getItemImage(item);
  const icone = classeIconeBranco(srcItem);
  return `<img class="${className}${icone}" src="${escapeHtml(srcItem)}" alt="${escapeHtml(item?.name || item?.title || '')}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${fallback}';" />`;
}

function renderSpellImage(spell, className = 'spell-card-image') {
  const fallback = escapeHtml(getDefaultSpellImage(spell));
  const srcMagia = getSpellImage(spell);
  const icone = classeIconeBranco(srcMagia);
  return `<img class="${className}${icone}" src="${escapeHtml(srcMagia)}" alt="${escapeHtml(spell?.name || spell?.title || '')}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${fallback}';" />`;
}

function renderSpellSchoolIcon(spell) {
  const image = SPELL_IMAGE_PRESETS[spell?.school] || SPELL_IMAGE_PRESETS[spell?.school?.trim()] || 'img/icon-escolas/magia.svg';
  return `<img class="spell-school-icon${classeIconeBranco(image)}" src="${escapeHtml(image)}" alt="" aria-hidden="true" loading="lazy" decoding="async" />`;
}

function favoriteButtonHtml(item, collection) {
  const favorite = isFavorite(item, collection);
  return `<button type="button" class="favorite-toggle ${favorite ? 'is-favorite' : ''}" data-collection="${collection}" data-id="${item.id}" aria-pressed="${favorite}" aria-label="${favorite ? 'Remover dos favoritos' : 'Favoritar'}" title="${favorite ? 'Remover dos favoritos' : 'Favoritar'}">${favorite ? '★' : '☆'}</button>`;
}

function bindFavoriteButtons(root = conteudoEl) {
  root.querySelectorAll('.favorite-toggle').forEach(button => {
    button.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      toggleFavorite(button.dataset.collection, button.dataset.id);
    };
  });
}

const TALENT_ATTRIBUTE_KEYS = {
  'Força': 'n6',
  'Destreza': 'n2',
  'Constituição': 'n1',
  'Inteligência': 'n5',
  'Sabedoria': 'n3',
  'Carisma': 'n4'
};

function normalizeAbilityMechanicText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function getAbilityMechanicText(ability) {
  const description = new DOMParser().parseFromString(ability.description || '', 'text/html').body.textContent || '';
  const traits = (Array.isArray(ability.traits) ? ability.traits : [])
    .map(trait => typeof trait === 'string' ? trait : `${trait.label || ''} ${trait.text || ''}`);
  return [ability.summary, description, ...traits].filter(Boolean).join(' ');
}

function getAbilityMechanicTextSections(ability) {
  const descriptionDocument = new DOMParser().parseFromString(ability.description || '', 'text/html');
  const descriptionSections = Array.from(descriptionDocument.querySelectorAll('p'))
    .map(paragraph => paragraph.textContent.trim())
    .filter(Boolean);
  const listSections = Array.from(descriptionDocument.querySelectorAll('li'))
    .map(item => item.textContent.trim())
    .filter(Boolean);
  const traitSections = (Array.isArray(ability.traits) ? ability.traits : [])
    .map(trait => typeof trait === 'string' ? trait : trait.text || '')
    .filter(Boolean);
  const paragraphSections = [ability.summary, ...descriptionSections, ...listSections]
    .filter(Boolean)
    .flatMap(section => String(section).split(/(?:[.!?]\s+)(?=[A-ZÀ-Ú])/));
  const sections = [...paragraphSections, ...traitSections];
  const seen = new Set();
  return sections.filter(section => {
    const key = normalizeAbilityMechanicText(section).trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function getAllSkillNames() {
  if (typeof ALL_SKILLS_LIST !== 'undefined' && Array.isArray(ALL_SKILLS_LIST)) return ALL_SKILLS_LIST;
  return [
    'Acrobacia', 'Lidar com animais', 'Arcanismo', 'Atletismo', 'Atuação', 'Enganação',
    'Furtividade', 'História', 'Intimidação', 'Intuição', 'Investigação', 'Medicina',
    'Natureza', 'Percepção', 'Persuasão', 'Prestidigitação', 'Religião', 'Sobrevivência'
  ];
}

const SKILL_NAME_ALIASES = {
  'Lidar com animais': ['Adestrar Animais'],
  'Atuação': ['Performance']
};

function getNormalizedSkillNames(skill) {
  return [skill, ...(SKILL_NAME_ALIASES[skill] || [])].map(normalizeAbilityMechanicText);
}

function skillNameAppearsInText(text, skill) {
  return getNormalizedSkillNames(skill).some(name => new RegExp(`\\b${name}\\b`).test(text));
}

function valorAtributoSeguro(chave) {
  const valor = parseInt(state.atributos?.[chave], 10);
  return Number.isNaN(valor) ? 10 : valor;
}

function getAbilityScoreIncreaseConfig(ability) {
  const text = normalizeAbilityMechanicText(`${ability.title || ''} ${getAbilityMechanicText(ability)}`);
  if (!text.includes('aumento no valor de atributo') ||
      !/aumentar um valor de atributo.*em 2.*dois valores.*em 1/.test(text)) return null;
  return { max: 99 };
}

function getAbilityAttributeChoiceConfig(ability) {
  const text = normalizeAbilityMechanicText(getAbilityMechanicText(ability));
  if (getAbilityScoreIncreaseConfig(ability)) return null;

  const allAttributes = Object.keys(TALENT_ATTRIBUTE_KEYS);
  const isResilientChoice = /escolha um valor de atributo/.test(text) &&
    /(?:ganha|recebe|aumenta).{0,50}\+?1.{0,30}nesse atributo/.test(text);
  const isAnyAttributeChoice = /aumente um atributo.{0,40}\+?1/.test(text) ||
    /aumente um valor de atributo.{0,40}\+?1/.test(text);
  const attributeList = allAttributes.filter(attribute =>
    new RegExp(`\\b${normalizeAbilityMechanicText(attribute)}\\b`).test(text)
  );
  const isListedAttributeChoice = attributeList.length > 1 &&
    /(?:\+\s*1|aumente|aumentar|aumenta)/.test(text) &&
    /(?:,|\bou\b|\/)/.test(text);

  if (!isResilientChoice && !isAnyAttributeChoice && !isListedAttributeChoice) return null;

  return {
    options: (isAnyAttributeChoice || isResilientChoice ? allAttributes : attributeList)
      .map(label => ({ label, text: '' })),
    count: 1,
    mechanic: 'attribute-increase',
    amount: 1,
    max: 99,
    grantsSavingThrow: isResilientChoice
  };
}

function getConditionalSkillChoiceBaseline(ability) {
  const fullText = normalizeAbilityMechanicText(getAbilityMechanicText(ability));
  const conditional = fullText.match(/se ja (?:for proficiente|tiver)[^.!?]*/);
  if (!conditional) return null;

  const conditionalIndex = fullText.indexOf(conditional[0]);
  const baseSkill = getAllSkillNames()
    .map(label => ({
      label,
      index: fullText.slice(0, conditionalIndex).lastIndexOf(normalizeAbilityMechanicText(label))
    }))
    .filter(skill => skill.index >= 0)
    .sort((left, right) => left.index - right.index)
    .pop();
  return baseSkill
    ? { skill: baseSkill.label, trained: Boolean(state.pericias?.[baseSkill.label]?.treinado) }
    : null;
}

function getSkillChoiceConfigs(ability) {
  const skillNames = getAllSkillNames();
  const normalizedSkills = skillNames.map(label => ({ label }));
  const countWords = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3 };
  const configs = [];
  const fullText = normalizeAbilityMechanicText(`${ability.title || ''} ${getAbilityMechanicText(ability)}`);
  const linkedExpertise = /dobr|especializacao/.test(fullText) &&
    /essas pericias|qualquer uma (?:das|dessas) pericias|pericias escolhidas/.test(fullText);
  const conditionalAlternate = fullText.match(/se ja for proficiente[^.!?]*/);

  if (conditionalAlternate) {
    const conditionalIndex = fullText.indexOf(conditionalAlternate[0]);
    const baseSkill = normalizedSkills
      .map(skill => ({
        ...skill,
        index: Math.max(...getNormalizedSkillNames(skill.label).map(name =>
          fullText.slice(0, conditionalIndex).lastIndexOf(name)
        ))
      }))
      .filter(skill => skill.index >= 0)
      .sort((left, right) => left.index - right.index)
      .pop();
    const wasTrained = ability.conditionalSkillChoiceBaseline?.skill === baseSkill?.label
      ? ability.conditionalSkillChoiceBaseline.trained
      : Boolean(state.pericias?.[baseSkill?.label]?.treinado);
    if (baseSkill && wasTrained) {
      const options = normalizedSkills
        .filter(skill => skillNameAppearsInText(conditionalAlternate[0], skill.label))
        .map(skill => ({ label: skill.label, text: '' }));
      if (options.length) {
        configs.push({
          key: `skill-proficiency:conditional:${normalizeAbilityMechanicText(baseSkill.label)}`,
          options,
          count: 1,
          mechanic: 'skill-proficiency'
        });
      }
    }
  }

  getAbilityMechanicTextSections(ability).forEach(section => {
    const normalizedText = normalizeAbilityMechanicText(section);
    if ((!normalizedText.includes('pericia') || !normalizedText.includes('proficien')) &&
        !/se ja for proficiente/.test(normalizedText)) return;
    if (/dura por \d+ minutos?|durante \d+ minutos?|por 10 minutos?|dura ate o proximo descanso|ate o proximo descanso/.test(normalizedText)) return;

    const conditionalMatch = normalizedText.match(/se ja (?:for proficiente|tiver)[^.!?]*/);
    const conditionalSkill = conditionalMatch && normalizedSkills.find(skill =>
      skillNameAppearsInText(normalizedText.slice(0, normalizedText.indexOf(conditionalMatch[0])), skill.label)
    );
    if (conditionalMatch && conditionalSkill) {
      const wasTrained = ability.conditionalSkillChoiceBaseline?.skill === conditionalSkill.label
        ? ability.conditionalSkillChoiceBaseline.trained
        : Boolean(state.pericias?.[conditionalSkill.label]?.treinado);
      if (!wasTrained) return;
      const options = normalizedSkills
        .filter(skill => skillNameAppearsInText(conditionalMatch[0], skill.label))
        .map(skill => ({ label: skill.label, text: '' }));
      if (!options.length) return;
      const mechanic = /dobr|especializacao/.test(conditionalMatch[0])
        ? 'skill-expertise'
        : 'skill-proficiency';
      configs.push({
        key: `${mechanic}:${normalizeAbilityMechanicText(section).slice(0, 60)}`,
        options,
        count: 1,
        mechanic
      });
      return;
    }

    const existingExpertiseChoice = /escolha\s+(?:um|uma|dois|duas|\d+)\s+de suas? proficiencias em pericias/.test(normalizedText) ||
      /escolha uma pericia na qual voce tenha proficiencia/.test(normalizedText);
    const combinedExpertise = linkedExpertise && !existingExpertiseChoice;
    const isExpertise = /dobr|especializacao/.test(normalizedText) || existingExpertiseChoice ||
      (/especializacao/.test(normalizeAbilityMechanicText(ability.title)) &&
        /escolh.*(?:proficiencia|pericia)/.test(normalizedText));
    const hasChoiceCue = /\b(?:escolha|escolher|escolhe)\b|a sua escolha|qualquer combinacao|pericia adicional|lista de classe|da lista de|entre:|proficiencia em (?:uma )?pericia/.test(normalizedText);
    if (!hasChoiceCue) return;

    let options;
    if (isExpertise && !combinedExpertise) {
      options = normalizedSkills
        .filter(skill => state.pericias?.[skill.label]?.treinado)
        .map(skill => ({ label: skill.label, text: '' }));
    } else {
      const classListMatch = normalizedText.match(/lista de classe (?:de|do|da) ([a-z ]+?)(?:\s+(?:e |a |para |que )|,|\.|:|$)/);
      if (classListMatch && typeof CLASSES_DB !== 'undefined') {
        const className = classListMatch[1].trim();
        const cls = CLASSES_DB.find(item => normalizeAbilityMechanicText(item.name) === className) ||
          CLASSES_DB.find(item => normalizeAbilityMechanicText(item.name) === normalizeAbilityMechanicText(ability.class));
        const classSkills = cls?.skills_list || [];
        options = classSkills.some(skill => /qualquer|escolha/.test(normalizeAbilityMechanicText(skill)))
          ? normalizedSkills.map(skill => ({ label: skill.label, text: '' }))
          : classSkills.map(skill => skillNames.find(name => normalizeAbilityMechanicText(name) === normalizeAbilityMechanicText(skill)))
            .filter(Boolean)
            .map(label => ({ label, text: '' }));
        if (!options.length) options = normalizedSkills.map(skill => ({ label: skill.label, text: '' }));
      } else {
        const betweenIndex = normalizedText.lastIndexOf('entre');
        const colonIndex = normalizedText.lastIndexOf(':');
        const listStart = Math.max(betweenIndex, colonIndex);
        const listedText = listStart >= 0 ? normalizedText.slice(listStart) : '';
        const listedSkills = normalizedSkills
          .filter(skill => skillNameAppearsInText(listedText, skill.label))
          .map(skill => ({ label: skill.label, text: '' }));
        options = listedSkills.length ? listedSkills : normalizedSkills.map(skill => ({ label: skill.label, text: '' }));
      }
    }

    const countMatch = normalizedText.match(/\b(um|uma|dois|duas|tres|\d+)\s+(?:de suas? )?(?:proficiencias em )?pericias?\b/);
    const requestedCount = countMatch
      ? (countWords[countMatch[1]] || Number(countMatch[1]) || 1)
      : 1;
    if (options.length < requestedCount) return;

    configs.push({
      key: `${isExpertise && !combinedExpertise ? 'skill-expertise' : combinedExpertise ? 'skill-proficiency-expertise' : 'skill-proficiency'}:${normalizeAbilityMechanicText(section).slice(0, 60)}`,
      options,
      count: requestedCount,
      mechanic: isExpertise && !combinedExpertise
        ? 'skill-expertise'
        : combinedExpertise
          ? 'skill-proficiency-expertise'
          : 'skill-proficiency'
    });
  });

  return configs.filter((config, index) => configs.findIndex(item => item.key === config.key) === index);
}

/* abilityBonuses estruturado (frente de dados): aceita mapa
   {for:2, con:1}, {strength:2}, {FOR:2} ou lista
   [{attribute:'for', amount:2}]. Sem o campo, vale o texto. */
function bonusAtributoEstruturado(ability) {
  const bruto = ability?.abilityBonuses;
  if (!bruto) return null;
  const apelidos = {
    for: 'Força', forca: 'Força', strength: 'Força', str: 'Força',
    des: 'Destreza', dex: 'Destreza', destreza: 'Destreza', dexterity: 'Destreza',
    con: 'Constituição', constituicao: 'Constituição', constitution: 'Constituição',
    int: 'Inteligência', inteligencia: 'Inteligência', intelligence: 'Inteligência',
    sab: 'Sabedoria', wis: 'Sabedoria', sabedoria: 'Sabedoria', wisdom: 'Sabedoria',
    car: 'Carisma', cha: 'Carisma', carisma: 'Carisma', charisma: 'Carisma'
  };
  const entradas = Array.isArray(bruto)
    ? bruto.map(item => [item?.attribute || item?.attr || item?.name,
        item?.amount ?? item?.bonus ?? item?.value])
    : Object.entries(bruto);
  const bonuses = [];
  entradas.forEach(([chave, valor]) => {
    const label = apelidos[String(chave || '').normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()];
    const amount = parseInt(valor && typeof valor === 'object'
      ? (valor.amount ?? valor.bonus ?? valor.value) : valor, 10);
    if (label && amount) {
      bonuses.push({ label, attributeKey: TALENT_ATTRIBUTE_KEYS[label], amount, max: 20 });
    }
  });
  return bonuses.length ? bonuses : null;
}
window.bonusAtributoEstruturado = bonusAtributoEstruturado;

/* abilityBonusesFlexivel da raca: escolha do jogador. Formatos reais
   do catalogo: padrao "+2 em um atributo e +1 em outro, ou +1 em
   tres atributos diferentes"; {quantidade, valor, atributos};
   {opcoes: {nome: {atributo: valor}}} de sub-raca. "Sem bonus
   proprio" (Oco) retorna null e nao pede escolha. */
function bonusFlexivelRaca(ability) {
  const flex = ability?.abilityBonusesFlexivel;
  if (!flex || typeof flex !== 'object') return null;
  const todos = Object.keys(TALENT_ATTRIBUTE_KEYS);
  const atributos = (Array.isArray(flex.atributos) && flex.atributos.length
    ? flex.atributos.filter(label => TALENT_ATTRIBUTE_KEYS[label]) : todos);
  if (!atributos.length) return null;
  const paraBonus = mapa => Object.entries(mapa || {})
    .filter(([label, valor]) => TALENT_ATTRIBUTE_KEYS[label] && parseInt(valor, 10))
    .map(([label, valor]) => ({
      label, attributeKey: TALENT_ATTRIBUTE_KEYS[label],
      amount: parseInt(valor, 10), max: 20
    }));
  if (flex.opcoes && typeof flex.opcoes === 'object') {
    const opcoes = Object.entries(flex.opcoes)
      .map(([nome, mapa]) => ({ nome, bonuses: paraBonus(mapa) }))
      .filter(opcao => opcao.bonuses.length);
    if (opcoes.length) return { tipo: 'opcoes', padrao: flex.padrao || '', atributos, opcoes };
  }
  const quantidade = parseInt(flex.quantidade, 10);
  const valor = parseInt(flex.valor, 10);
  if (quantidade > 0 && valor) {
    return { tipo: 'quantidade', padrao: flex.padrao || '', atributos, quantidade, valor };
  }
  const padrao = String(flex.padrao || '');
  if (/\+2/.test(padrao) && /tr[eê]s/i.test(padrao)) {
    return { tipo: 'padrao21', padrao, atributos };
  }
  return null;
}
window.bonusFlexivelRaca = bonusFlexivelRaca;

function bonusFlexivelRacaPendente(ability) {
  if (!bonusFlexivelRaca(ability) || ability.raceFlexPending === false) return false;
  return !(ability.attributeBonusApplications || [])
    .some(application => application.source === 'race-flex');
}

function getFixedAttributeBonuses(ability) {
  if (getAbilityScoreIncreaseConfig(ability) || getAbilityAttributeChoiceConfig(ability)) return [];
  const estruturado = bonusAtributoEstruturado(ability);
  if (estruturado) return estruturado;
  if (bonusFlexivelRaca(ability)) return [];
  if (ability?.suppressAttributeText) return [];

  const text = normalizeAbilityMechanicText(getAbilityMechanicText(ability));
  const maxMatch = text.match(/maximo(?: para esses atributos)?(?: agora)?(?: (?:e|de))?\s*(\d+)/);
  const max = maxMatch ? Number(maxMatch[1]) : 20;
  const bonuses = [];
  const groupedIncrease = text.match(/valores? de ([^.!?]+?) aumentam em \+?(\d+)/);

  if (groupedIncrease) {
    const groupText = groupedIncrease[1];
    Object.keys(TALENT_ATTRIBUTE_KEYS).forEach(label => {
      if (new RegExp(`\\b${normalizeAbilityMechanicText(label)}\\b`).test(groupText)) {
        bonuses.push({ label, attributeKey: TALENT_ATTRIBUTE_KEYS[label], amount: Number(groupedIncrease[2]), max });
      }
    });
  }

  Object.keys(TALENT_ATTRIBUTE_KEYS).forEach(label => {
    if (bonuses.some(bonus => bonus.label === label)) return;
    const normalizedLabel = normalizeAbilityMechanicText(label);
    const patterns = [
      new RegExp(`(?:aumente|aumentar|aumenta|aumentam|aumentou)\\s+(?:(?:seu|sua|seus|suas)\\s+)?(?:valor de atributo de\\s+|valor de\\s+|atributo de\\s+)?${normalizedLabel}\\s+(?:em\\s*)?\\+?(\\d+)`),
      new RegExp(`\\+\\s*(\\d+)\\s+em\\s+${normalizedLabel}\\b`)
    ];
    const match = patterns.map(pattern => text.match(pattern)).find(Boolean);
    if (match) bonuses.push({ label, attributeKey: TALENT_ATTRIBUTE_KEYS[label], amount: Number(match[1]), max });
  });

  return bonuses;
}

function getTalentAttributeBonus(ability) {
  const isTalent = String(ability.category || '').toLocaleLowerCase('pt-BR').includes('talento') ||
    String(ability.class || '').toLocaleLowerCase('pt-BR') === 'talentos';
  if (!isTalent) return null;

  const bonuses = getFixedAttributeBonuses(ability);
  return bonuses.length === 1 ? bonuses[0] : null;
}

function syncTalentAttributeBonus(ability, previousAbility = null) {
  const previousBonus = previousAbility?.attributeBonusApplied;
  if (previousBonus && state.atributos) {
    const previousValue = valorAtributoSeguro(previousBonus.attributeKey);
    state.atributos[previousBonus.attributeKey] = previousValue - previousBonus.amount;
  }

  const bonus = getTalentAttributeBonus(ability);
  ability.attributeBonusApplied = bonus;
  if (bonus) {
    if (!state.atributos) state.atributos = { n1: 10, n2: 10, n3: 10, n4: 10, n5: 10, n6: 10 };
    state.atributos[bonus.attributeKey] = valorAtributoSeguro(bonus.attributeKey) + bonus.amount;
    ability.acquisitionEffects = [
      ...(ability.acquisitionEffects || []).filter(effect => effect.source !== 'legacy-talent'),
      {
        kind: 'attribute',
        label: bonus.label,
        attributeKey: bonus.attributeKey,
        requestedAmount: bonus.amount,
        appliedAmount: bonus.amount,
        source: 'legacy-talent'
      }
    ];
  }
}

function removeTalentAttributeBonus(ability) {
  if (!ability) return;
  if (typeof removeAbilityChoiceEffects === 'function') removeAbilityChoiceEffects(ability);

  const bonuses = [
    ...(ability.attributeBonusApplications || []),
    ...(ability.attributeBonusApplied ? [{
      attributeKey: ability.attributeBonusApplied.attributeKey,
      appliedAmount: ability.attributeBonusApplied.amount
    }] : [])
  ];
  bonuses.forEach(bonus => {
    if (!state.atributos || !bonus.attributeKey) return;
    const currentValue = valorAtributoSeguro(bonus.attributeKey);
    state.atributos[bonus.attributeKey] = currentValue - (Number(bonus.appliedAmount) || 0);
  });

  (ability.fixedSkillApplications || []).forEach(application => {
    const skillState = state.pericias?.[application.skill];
    if (!skillState) return;
    if (application.granted && !hasOtherAbilityGrant(ability, 'fixedSkillApplications', application.skill) &&
        !hasOtherAbilityGrant(ability, 'choiceSkillApplications', application.skill)) {
      skillState.treinado = false;
    }
    if (application.expertiseGranted && !hasOtherAbilityGrant(ability, 'fixedSkillApplications', application.skill) &&
        !hasOtherAbilityGrant(ability, 'choiceSkillApplications', application.skill)) {
      skillState.especializacao = false;
    }
  });
}

const ORGANIZATION_OPTIONS = {
  inventory: [
    { value: 'name', label: 'Nome' },
    { value: 'damage', label: 'Dano' },
    { value: 'type', label: 'Tipo' },
    { value: 'custom', label: 'Personalizado' }
  ],
  spells: [
    { value: 'name', label: 'Nome' },
    { value: 'damage', label: 'Dano' },
    { value: 'school', label: 'Escola' },
    { value: 'custom', label: 'Personalizado' }
  ],
  combat: [
    { value: 'name', label: 'Nome' },
    { value: 'damage', label: 'Dano' },
    { value: 'type', label: 'Tipo' },
    { value: 'custom', label: 'Personalizado' }
  ],
  abilities: [
    { value: 'name', label: 'Nome' },
    { value: 'type', label: 'Tipo' },
    { value: 'custom', label: 'Personalizado' }
  ],
  prepared: [
    { value: 'name', label: 'Nome' },
    { value: 'damage', label: 'Dano' },
    { value: 'school', label: 'Escola' },
    { value: 'custom', label: 'Personalizado' }
  ]
};

function getOrganizationConfig(listKey) {
  const saved = state.organization?.[listKey] || getLocalUiState().organization?.[listKey] || {};
  const validSort = ORGANIZATION_OPTIONS[listKey].some(option => option.value === saved.sort);
  const defaultSort = validSort ? saved.sort : ORGANIZATION_OPTIONS[listKey][0].value;
  return {
    sort: defaultSort,
    direction: saved.direction === 'desc' || (!saved.direction && defaultSort === 'damage') ? 'desc' : 'asc'
  };
}

function saveOrganizationConfig(listKey, config) {
  const anterior = state.organization?.[listKey] || getLocalUiState().organization?.[listKey] || {};
  const merged = { ...anterior, ...config };
  if (!merged.customOrder && anterior.customOrder) merged.customOrder = anterior.customOrder;
  state.organization = { ...(state.organization || {}), [listKey]: merged };
  const uiState = getLocalUiState();
  uiState.organization = { ...(uiState.organization || {}), [listKey]: merged };
  if (state.nome) localStorage.setItem(`${LOCAL_UI_PREFIX}${state.nome}`, JSON.stringify(uiState));
  if (typeof saveStateToServer === 'function') saveStateToServer();
}

function renderOrganizationControls(listKey) {
  return `
    <div class="organization-controls" data-organization="${listKey}" title="Organizar lista">
      <button type="button" class="organization-expand" title="Abrir opções de organização">⚙ Organizar</button>
    </div>
  `;
}

const QUICK_FILTER_OPTIONS = {
  inventory: [
    { key: 'favorites', label: 'Favoritos' },
    { key: 'equipped', label: 'Equipados' }
  ],
  combat: [
    { key: 'favorites', label: 'Favoritos' },
    { key: 'weapons', label: 'Armas' },
    { key: 'defenses', label: 'Defesas' },
    { key: 'accessories', label: 'Acessórios e outros' },
    { key: 'abilities', label: 'Habilidades ativas' },
    { key: 'spells', label: 'Magias prontas' }
  ],
  spells: [
    { key: 'favorites', label: 'Favoritos' },
    { key: 'prepared', label: 'Preparadas' }
  ],
  abilities: [
    { key: 'favorites', label: 'Favoritos' },
    { key: 'active', label: 'Ativas' }
  ]
};

function getQuickListFilters(listKey) {
  return getLocalUiState().listFilters?.[listKey] || {};
}

function saveQuickListFilters(listKey, filters) {
  const uiState = getLocalUiState();
  uiState.listFilters = { ...(uiState.listFilters || {}), [listKey]: filters };
  if (state.nome) localStorage.setItem(`${LOCAL_UI_PREFIX}${state.nome}`, JSON.stringify(uiState));
}

function matchesQuickListFilters(item, listKey) {
  const filters = getQuickListFilters(listKey);
  const collection = listKey === 'combat'
    ? (item.title ? 'abilities' : (item.levelNumber !== undefined ? 'spells' : 'inventory'))
    : (listKey === 'prepared' ? 'spells' : listKey);
  if (filters.favorites && !isFavorite(item, collection)) return false;
  if (filters.equipped && !item.equip) return false;
  if (filters.active && !item.active) return false;
  if (filters.prepared && !item.active) return false;
  if (listKey === 'combat') {
    // Categorias do Rapido sao as secoes que a tela ja mostra.
    // Marcar mais de uma soma as secoes; Favoritos filtra por cima.
    const categorias = ['weapons', 'defenses', 'accessories', 'abilities', 'spells']
      .filter(key => filters[key]);
    if (categorias.length) {
      const categoria = item.title ? 'abilities'
        : item.levelNumber !== undefined ? 'spells'
        : item.type === 'Arma' ? 'weapons'
        : (item.type === 'Proteção' || item.type === 'protecao') ? 'defenses'
        : 'accessories';
      if (!categorias.includes(categoria)) return false;
    }
  }
  return true;
}

function renderListToolbar(listKey, searchId, placeholder, searchValue, addButtonHtml = '') {
  const filters = getQuickListFilters(listKey);
  const options = QUICK_FILTER_OPTIONS[listKey] || [];
  const activeCount = options.filter(option => filters[option.key]).length;

  return `
    <div class="list-toolbar" data-list-toolbar="${listKey}">
      <label class="list-search">
        <span aria-hidden="true">⌕</span>
        <input id="${searchId}" type="search" placeholder="${placeholder}" value="${escapeHtml(searchValue || '')}" aria-label="${placeholder}" />
      </label>
      ${addButtonHtml}
      <button type="button" class="list-filter-toggle" aria-expanded="${window.__listFilterOpen?.[listKey] ? 'true' : 'false'}" aria-label="Filtros rápidos">Filtros${activeCount ? ` <span>${activeCount}</span>` : ''}</button>
      ${renderOrganizationControls(listKey)}
    </div>
    <div class="list-filter-popover" data-list-filter-panel="${listKey}" ${window.__listFilterOpen?.[listKey] ? '' : 'hidden'}>
      <strong>Mostrar apenas</strong>
      ${listKey === 'combat' ? '<p class="list-filter-hint">Categorias marcadas somam entre si. Favoritos filtra por cima.</p>' : ''}
      ${options.map(option => `
        <label>
          <input type="checkbox" data-filter-key="${option.key}" ${filters[option.key] ? 'checked' : ''} />
          <span>${option.label}</span>
        </label>
      `).join('')}
      ${listKey === 'spells' ? '<button type="button" class="list-filter-advanced">Escolas e classes</button>' : ''}
      ${activeCount ? '<button type="button" class="list-filter-clear">Limpar filtros</button>' : ''}
    </div>
  `;
}

function bindListToolbar(listKey, rerender) {
  const toolbar = document.querySelector(`[data-list-toolbar="${listKey}"]`);
  if (!toolbar) return;

  const panel = document.querySelector(`[data-list-filter-panel="${listKey}"]`);
  const toggle = toolbar.querySelector('.list-filter-toggle');
  toggle?.addEventListener('click', () => {
    const abrir = panel ? panel.hidden : !window.__listFilterOpen?.[listKey];
    window.__listFilterOpen = { ...(window.__listFilterOpen || {}), [listKey]: abrir };
    if (panel) panel.hidden = !abrir;
    toggle.setAttribute('aria-expanded', abrir ? 'true' : 'false');
  });

  panel?.querySelectorAll('[data-filter-key]').forEach(input => {
    input.onchange = () => {
      const filters = getQuickListFilters(listKey);
      filters[input.dataset.filterKey] = input.checked;
      saveQuickListFilters(listKey, filters);
      rerender();
    };
  });

  panel?.querySelector('.list-filter-clear')?.addEventListener('click', () => {
    saveQuickListFilters(listKey, {});
    rerender();
  });

  panel?.querySelector('.list-filter-advanced')?.addEventListener('click', () => {
    state.spellFilters.isExpanded = !state.spellFilters.isExpanded;
    const panel = document.getElementById('painelFiltrosMagias');
    if (panel) panel.style.display = state.spellFilters.isExpanded ? 'block' : 'none';
  });
}

function bindOrganizationControls(listKey, rerender) {
  const controls = document.querySelector(`[data-organization="${listKey}"]`);
  if (!controls) return;

  controls.addEventListener('click', event => event.stopPropagation());
  controls.querySelector('.organization-expand').onclick = () => openOrganizationOverlay(listKey);
}

function sortOrganizedList(items, listKey) {
  const config = getOrganizationConfig(listKey);
  const result = [...items];
  const customOrder = state.organization?.[listKey]?.customOrder || getLocalUiState().organization?.[listKey]?.customOrder || [];
  const favorite = item => !!item.favorite;
  const text = value => String(value || '').toLowerCase();
  const damageScore = value => {
    const expression = String(value || '').replace(/,/g, '.');
    let score = 0;
    let foundDice = false;

    expression.replace(/(\d*)d(\d+)/gi, (_, quantityText, facesText) => {
      const quantity = parseInt(quantityText, 10) || 1;
      const faces = parseInt(facesText, 10) || 0;
      score += quantity * ((faces + 1) / 2);
      foundDice = true;
      return '';
    });

    const flatNumbers = expression.replace(/\d*d\d+/gi, '').match(/[-+]?\d+(?:\.\d+)?/g) || [];
    score += flatNumbers.reduce((total, numberText) => total + (parseFloat(numberText) || 0), 0);
    return foundDice || flatNumbers.length ? score : 0;
  };

  result.sort((a, b) => {
    if (config.sort !== 'custom' && favorite(a) !== favorite(b)) return favorite(a) ? -1 : 1;

    let comparison = 0;
    if (config.sort === 'custom') {
      const indexA = customOrder.indexOf(String(a.id));
      const indexB = customOrder.indexOf(String(b.id));
      comparison = (indexA < 0 ? Number.MAX_SAFE_INTEGER : indexA) - (indexB < 0 ? Number.MAX_SAFE_INTEGER : indexB);
    }
    if (config.sort === 'damage') {
      const damageA = a.type ? getItemDamageDetails(a).expression : a.damage;
      const damageB = b.type ? getItemDamageDetails(b).expression : b.damage;
      comparison = damageScore(damageA) - damageScore(damageB);
    }
    if (config.sort === 'type') {
      const typeA = a.type || a.category || a.class;
      const typeB = b.type || b.category || b.class;
      comparison = text(typeA).localeCompare(text(typeB));
    }
    if (config.sort === 'school') comparison = text(a.school).localeCompare(text(b.school));
    if (config.sort === 'name') comparison = text(a.name || a.title).localeCompare(text(b.name || b.title));
    if (config.sort !== 'custom' && config.direction === 'desc') comparison *= -1;
    return comparison || text(a.name || a.title).localeCompare(text(b.name || b.title));
  });
  return result;
}

function formatRichDescription(value, fallback = '') {
  if (!value) return fallback;
  const source = String(value).replace(/<li[^>]*>\s*<strong[^>]*>\s*(?:◈\s*)?(?:Preço(?: Sugerido)?|Peso|Custo):<\/strong>[^<]*<\/li>/gi, '');
  const documentFragment = new DOMParser().parseFromString(source, 'text/html').body;
  const allowedTags = new Set(['P', 'BR', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'U']);
  const renderNode = node => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.nodeValue);
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const children = Array.from(node.childNodes).map(renderNode).join('');
    return allowedTags.has(node.tagName) ? `<${node.tagName.toLowerCase()}>${children}</${node.tagName.toLowerCase()}>` : children;
  };
  return Array.from(documentFragment.childNodes).map(renderNode).join('') || escapeHtml(source);
}

function openOrganizationOverlay(listKey) {
  const collections = {
    inventory: state.inventory || [],
    combat: (state.inventory || []).filter(item => item.equip),
    spells: state.spells || [],
    prepared: (state.spells || []).filter(spell => spell.active),
    abilities: state.abilities || []
  };
  let items = sortOrganizedList(collections[listKey], listKey);
  const ordemInicial = items.map(entry => String(entry.id));
  const configInicial = JSON.parse(JSON.stringify(state.organization?.[listKey] || getLocalUiState().organization?.[listKey] || {}));
  const isInventory = listKey === 'inventory';
  const overlay = document.createElement('div');
  overlay.className = 'organization-overlay catalog-overlay-large item-catalog-prototype';
  overlay.innerHTML = `
    <div class="organization-modal organization-modal-wide item-catalog-modal">
      <div class="item-catalog-topbar organization-modal-header">
        <div class="item-catalog-title-area">
          <h3>Organizar ${listKey === 'combat' ? 'Inventário Rápido' : listKey === 'inventory' ? 'Inventário' : listKey === 'abilities' ? 'Habilidades' : 'Magias'}</h3>
          <span class="item-catalog-count organization-summary"></span>
        </div>
        <div class="item-catalog-header-actions">
          <button type="button" class="catalog-large-close organization-close" aria-label="Fechar">✖</button>
        </div>
      </div>
      <div class="item-catalog-tabs organization-toolbar">
        ${isInventory ? `
          <div class="item-catalog-subfilters inventory-category-tabs" role="group" aria-label="Filtrar inventário">
            <button type="button" class="active" data-inventory-filter="all">Todos</button>
            <button type="button" data-inventory-filter="equipment">Equipamento</button>
            <button type="button" data-inventory-filter="items">Itens</button>
            <button type="button" data-inventory-filter="favorites">Favoritos</button>
          </div>
        ` : `
          <select class="organization-filter" aria-label="Filtrar categoria"><option value="all">Todas as categorias</option></select>
        `}
        <span class="organization-sort-caption">Ordenar por</span>
        <select class="organization-sort" aria-label="Ordenar itens"></select>
        <div class="organization-sort-chips" role="group" aria-label="Ordenar por"></div>
      </div>
      <div class="item-catalog-filterbar">
        <div class="item-catalog-subfilters">
          <span class="organization-modal-help"><span class="organization-help-desktop">Arraste os itens para definir uma ordem personalizada.</span><span class="organization-help-mobile">Toque num item para ver os detalhes e mover na ordem.</span></span>
        </div>
        <div class="item-catalog-search">
          <span aria-hidden="true">⌕</span>
          <input class="organization-search" type="search" placeholder="Buscar por nome, tipo ou descrição..." aria-label="Buscar itens">
        </div>
      </div>
      <div class="organization-workspace item-catalog-workspace ${isInventory ? 'inventory-game-workspace' : ''}">
        <div class="item-catalog-grid-pane">
          <div class="organization-modal-list item-catalog-grid"></div>
        </div>
        <aside class="organization-details item-catalog-inspector"><span class="organization-details-empty">${isInventory ? 'Selecione um item para ver seus detalhes.' : 'Selecione um item para ver os detalhes.'}</span></aside>
      </div>
      <div class="organization-modal-actions item-catalog-inspector-actions">
        <button type="button" class="organization-cancel">Cancelar</button>
        <button type="button" class="item-catalog-add-sheet organization-use-custom organization-close-action">Concluir</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const listElement = overlay.querySelector('.organization-modal-list');
  const detailsElement = overlay.querySelector('.organization-details');
  const searchElement = overlay.querySelector('.organization-search');
  const filterElement = overlay.querySelector('.organization-filter');
  const sortElement = overlay.querySelector('.organization-sort');
  const sortConfig = getOrganizationConfig(listKey);
  let inventoryFilter = 'all';
  let selectedItemId = null;
  sortElement.innerHTML = ORGANIZATION_OPTIONS[listKey].map(option =>
    `<option value="${option.value}" ${option.value === sortConfig.sort ? 'selected' : ''}>Ordenar: ${option.label}</option>`
  ).join('');
  const sortChipsElement = overlay.querySelector('.organization-sort-chips');
  const renderSortChips = () => {
    if (!sortChipsElement) return;
    sortChipsElement.innerHTML = ORGANIZATION_OPTIONS[listKey].map(option =>
      `<button type="button" class="organization-sort-chip ${option.value === sortElement.value ? 'active' : ''}" data-sort="${option.value}" aria-pressed="${option.value === sortElement.value}">${option.label}</button>`
    ).join('');
    sortChipsElement.querySelectorAll('.organization-sort-chip').forEach(chip => {
      chip.onclick = () => {
        if (sortElement.value === chip.dataset.sort) return;
        sortElement.value = chip.dataset.sort;
        updateOrganization();
      };
    });
  };
  let dropPlaceholder = null;
  const clearDropPlaceholder = () => {
    dropPlaceholder?.remove();
    dropPlaceholder = null;
  };
  const itemName = item => item.name || item.title || 'Sem nome';
  const category = item => {
    if (listKey === 'spells' || listKey === 'prepared') {
      if (item.isBloodCurse) return 'Maldições de Sangue';
      const nivel = parseInt(item.levelNumber, 10) || 0;
      return nivel === 0 ? 'Truques' : `${nivel}º Círculo`;
    }
    if (listKey === 'abilities') return item.category || nomeExibicaoClasse(item.class) || 'Habilidades';
    return item.type === 'Proteção' || item.type === 'protecao' ? 'Proteção' : (item.type || item.category || item.class || 'Itens');
  };
  const detailValue = (label, value) => value !== undefined && value !== null && String(value) !== '' ? `<div><span>${label}</span><strong>${escapeHtml(String(value))}</strong></div>` : '';
  const renderDetails = item => {
    if (!item) { detailsElement.innerHTML = '<span class="organization-details-empty">Selecione um item para ver os detalhes.</span>'; return; }
    selectedItemId = String(item.id);
    const damage = item.type === 'Arma' ? getItemDamageDetails(item) : null;
    const isSpell = listKey === 'spells' || listKey === 'prepared';
    const spellAttrs = item.attrs || {};
    const details = isSpell ? [
      detailValue('Nível', item.levelNumber === 0 ? 'Truque' : item.levelNumber), detailValue('Escola', item.school),
      detailValue('Execução', spellAttrs.execucao), detailValue('Alcance', spellAttrs.alcance),
      detailValue('Duração', spellAttrs.duracao), detailValue('Área', spellAttrs.area), detailValue('Alvo', spellAttrs.alvo),
      detailValue('Resistência', spellAttrs.resistencia), detailValue('Dano', item.damage),
      detailValue('Componentes', [item.components?.V && 'V', item.components?.S && 'S', item.components?.M && 'M'].filter(Boolean).join(' · ')),
      detailValue('Material', item.material)
    ].join('') : [
      detailValue('Dano', damage?.display), detailValue('Dano detalhado', damage?.explanation), detailValue('Tipo de dano', item.damageTypes?.map(normalizarTipoDano).join(', ') || normalizarTipoDano(item.damageType)),
      detailValue('Defesa', item.defense ? `CA ${item.defense}` : (item.requerArmaduraBase ? `da base (${item.armaduraBaseTipo || 'escolher'})` : '')), detailValue('Armadura base', item.armaduraBase), detailValue('Bônus de acerto', item.acertoBonus || item.attackBonus),
      detailValue('Atributo de ataque', item.attackAttribute), detailValue('Atributo de dano', item.damageAttribute), detailValue('Crítico', item.crit), detailValue('Multiplicador', item.multiplicador),
      detailValue('Alcance', item.alcance), detailValue('Empunhadura', item.empunhadura), detailValue('Proficiência', item.proficiency), detailValue('Requisito', item.minStrength ? `FOR ${item.minStrength}` : ''),
      detailValue('Características', item.caracteristicas?.join(', ')), detailValue('Vantagens', item.advantageSkill?.join(', ')), detailValue('Desvantagens', item.disadvantageSkill?.join(', '))
    ].join('');
    const detailEntries = [];
    if (isSpell) {
      if (item.levelNumber !== undefined) detailEntries.push(['Nível', item.levelNumber === 0 ? 'Truque' : item.levelNumber]);
      if (item.school) detailEntries.push(['Escola', item.school]);
      if (item.damage) detailEntries.push(['Dano', item.damage]);
    } else {
      if (damage?.display) detailEntries.push(['Dano', damage.display]);
      if (item.defense) detailEntries.push(['Defesa', `CA ${item.defense}`]);
      else if (item.requerArmaduraBase) detailEntries.push(['Defesa', `da base (${item.armaduraBaseTipo || 'escolher'})`]);
      if (item.armaduraBase) detailEntries.push(['Armadura base', item.armaduraBase]);
      if (item.damageTypes?.length) detailEntries.push(['Tipo', item.damageTypes.map(normalizarTipoDano).join(', ')]);
      else if (item.damageType) detailEntries.push(['Tipo', normalizarTipoDano(item.damageType)]);
      if (item.empunhadura) detailEntries.push(['Empunhadura', item.empunhadura]);
      if (item.type === 'Arma') detailEntries.push(['Alcance', alcanceExibicaoItem(item)]);
      if (item.attackBonus || item.acertoBonus) detailEntries.push(['Bônus de acerto', item.acertoBonus || item.attackBonus]);
      if (item.damageBonus) detailEntries.push(['Bônus de dano', item.damageBonus]);
      if (item.criticalBonus) detailEntries.push(['Bônus de crítico', `${item.criticalBonus}${item.criticalBonusSomente20 ? ' (20 natural)' : ''}`]);
      if (item.defenseBonus) detailEntries.push(['Bônus de CA', `${item.defenseBonus}${item.defenseBonusCondicao ? ` (${item.defenseBonusCondicao})` : ''}`]);
      if (item.armaBase) detailEntries.push(['Arma base', item.armaBase]);
      if (itemRequerSintonizacao(item)) {
        detailEntries.push(['Sintonização', `${item.attunement}, ${item.sintonizado ? 'sintonizado' : 'não sintonizado'}`]);
      }
      const ppOrganizar = precoPesoDoItem(item);
      if (ppOrganizar.preco) detailEntries.push(['◈ Preço', ppOrganizar.preco]);
      if (ppOrganizar.peso) detailEntries.push(['◈ Peso', `${ppOrganizar.peso} kg`]);
    }
    const statsHtml = detailEntries.map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`).join('');
    const visualImage = isSpell ? getSpellImage(item) : getItemImage(item);
    detailsElement.innerHTML = `
      <div class="item-catalog-inspector-scroll">
        <div class="item-catalog-showcase">
          <span>${escapeHtml(category(item))}</span>
          <img class="item-catalog-inspector-image${classeIconeBranco(visualImage)}" src="${escapeHtml(visualImage)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='img/imagem-no-site/dado.png'" />
        </div>
        <div class="item-catalog-inspector-title">
          <h4>${escapeHtml(itemName(item))}</h4>
          <p>${escapeHtml(category(item))}${item.equip ? ' · Equipado' : ''}</p>
        </div>
        ${statsHtml ? `<div class="item-catalog-stats">${statsHtml}</div>` : ''}
        ${item.description ? `<div class="item-catalog-description">${formatRichDescription(item.description)}</div>` : '<p class="item-catalog-description muted">Sem descrição cadastrada.</p>'}
        <div class="organization-move-actions">
          <button type="button" class="btn-add organization-move-up">↑ Mover para cima</button>
          <button type="button" class="btn-add organization-move-down">↓ Mover para baixo</button>
        </div>
        ${isInventory ? `<div class="inventory-detail-actions">
          <button type="button" class="btn-add organization-detail-equip">${item.equip ? 'Desequipar' : 'Equipar'}</button>
          <button type="button" class="btn-add organization-detail-edit">Editar item</button>
        </div>` : ''}
      </div>
    `;
    const moveItem = direction => {
      const index = items.findIndex(entry => String(entry.id) === String(item.id));
      const target = index + direction;
      if (index < 0 || target < 0 || target >= items.length) return;
      [items[index], items[target]] = [items[target], items[index]];
      const uiState = getLocalUiState();
      uiState.organization = {
        ...(uiState.organization || {}),
        [listKey]: {
          ...getOrganizationConfig(listKey),
          sort: 'custom',
          customOrder: items.map(entry => String(entry.id))
        }
      };
      if (state.nome) localStorage.setItem(`${LOCAL_UI_PREFIX}${state.nome}`, JSON.stringify(uiState));
      saveOrganizationConfig(listKey, { ...getOrganizationConfig(listKey), sort: 'custom', customOrder: items.map(entry => String(entry.id)) });
      sortElement.value = 'custom';
      renderSortChips();
      renderItems();
      renderDetails(item);
    };
    const voltar = document.createElement('button');
    voltar.type = 'button';
    voltar.className = 'catalog-inspector-back';
    voltar.textContent = '← Voltar para a lista';
    voltar.onclick = () => overlay.classList.remove('inspector-open');
    detailsElement.prepend(voltar);
    detailsElement.querySelector('.organization-move-up').onclick = () => moveItem(-1);
    detailsElement.querySelector('.organization-move-down').onclick = () => moveItem(1);
    if (isInventory) {
      detailsElement.querySelector('.organization-detail-equip').onclick = () => {
        setInventoryItemEquipped(item, !item.equip);
        renderDetails(item);
        renderItems();
      };
      detailsElement.querySelector('.organization-detail-edit').onclick = () => {
        overlay.remove();
        openItemModal(item);
      };
    }
  };
  const renderItems = () => {
    const query = textoSemAcentoBusca(searchElement.value.trim());
    const chosenCategory = filterElement?.value || 'all';
    const visibleItems = items.filter(item => {
      const matchesQuery = textoSemAcentoBusca(`${itemName(item)} ${category(item)} ${textoSemHtml(item.description || '')}`).includes(query);
      const itemType = category(item).toLowerCase();
      const matchesInventoryTab = !isInventory || inventoryFilter === 'all' ||
        (inventoryFilter === 'equipment' && (item.type === 'Arma' || itemType === 'proteção')) ||
        (inventoryFilter === 'items' && item.type !== 'Arma' && itemType !== 'proteção') ||
        (inventoryFilter === 'favorites' && isFavorite(item, 'inventory'));
      return matchesQuery && matchesInventoryTab && (isInventory || chosenCategory === 'all' || category(item) === chosenCategory);
    });
    const rotuloLista = listKey === 'spells' || listKey === 'prepared' ? 'magias' : listKey === 'abilities' ? 'habilidades' : 'itens';
    const extraResumo = listKey === 'inventory' || listKey === 'combat'
      ? ` <span>· ${items.filter(item => item.equip).length} equipados</span>`
      : (listKey === 'spells' || listKey === 'prepared')
        ? ` <span>· ${items.filter(item => item.active).length} preparadas</span>`
        : ` <span>· ${items.filter(item => item.active).length} ativas</span>`;
    overlay.querySelector('.organization-summary').innerHTML = `<strong>${visibleItems.length}</strong> de ${items.length} ${rotuloLista}${extraResumo}`;
    listElement.innerHTML = visibleItems.length ? visibleItems.map(item => {
      const secondary = item.type === 'Arma' ? getItemDamageDetails(item).display : (item.type === 'Proteção' || item.type === 'protecao' ? `CA ${item.defense || (item.requerArmaduraBase ? 'base' : '-')}` : category(item));
      const quantity = item.quantity || item.qty;
      const visualImage = listKey === 'spells' || listKey === 'prepared'
        ? getSpellImage(item)
        : getItemImage(item);
      return `
        <div class="organization-modal-item item-catalog-slot ${item.equip ? 'is-equipped' : ''} ${String(item.id) === selectedItemId ? 'selected is-selected' : ''}" data-id="${item.id}" draggable="false">
          <div class="item-catalog-slot-top organization-item-top">
            <button type="button" class="organization-drag-handle" aria-label="Arrastar item" title="Arrastar para reorganizar">⠿</button>
            <span>${escapeHtml(itemName(item))}</span>
            ${isInventory ? favoriteButtonHtml(item, 'inventory') : ''}
          </div>
          <button type="button" class="organization-item-main item-catalog-slot-art" aria-label="Ver detalhes de ${escapeHtml(itemName(item))}">
            <img class="catalog-card-image${classeIconeBranco(visualImage)}" src="${escapeHtml(visualImage)}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='img/imagem-no-site/dado.png'" />
          </button>
          <div class="item-catalog-slot-bottom organization-item-bottom">
            <small>${escapeHtml(category(item))}</small>
            <strong>${escapeHtml(String(secondary || '-'))}${quantity ? ` · x${escapeHtml(quantity)}` : ''}</strong>
          </div>
          ${item.equip ? '<span class="inventory-equipped-mark" title="Equipado">✓</span>' : ''}
        </div>`;
    }).join('') : (items.length === 0
      ? (isInventory
        ? '<div class="organization-empty inventory-empty-state"><strong>Seu inventário está vazio</strong><span>Adicione equipamentos e itens para montar sua grade.</span><button type="button" class="btn-add inventory-empty-add">Adicionar itens</button></div>'
        : `<div class="organization-empty"><strong>Nada para organizar aqui ainda</strong><span>${listKey === 'combat' ? 'Equipe um item do inventário para ele aparecer no Rápido.' : listKey === 'abilities' ? 'Adicione uma habilidade para organizar.' : 'Adicione uma magia para organizar.'}</span></div>`)
      : `<div class="organization-empty">${query ? 'Nenhum resultado para essa busca.' : 'Nenhum item nesta categoria.'}</div>`);
    listElement.querySelector('.inventory-empty-add')?.addEventListener('click', () => {
      overlay.remove();
      openItemCatalogOverlay();
    });
    listElement.querySelectorAll('.organization-modal-item').forEach(row => {
      const item = items.find(entry => String(entry.id) === String(row.dataset.id));
      const dragHandle = row.querySelector('.organization-drag-handle');
      if (dragHandle) {
        dragHandle.draggable = true;
        dragHandle.addEventListener('dragstart', event => {
          event.stopPropagation();
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(item.id));
          row.classList.add('is-dragging');
        });
        dragHandle.addEventListener('dragend', () => {
          row.classList.remove('is-dragging');
          clearDropPlaceholder();
        });
      }
      const abrirDetalhe = () => {
        selectedItemId = String(item.id);
        renderItems();
        renderDetails(item);
        if (window.innerWidth <= 768) overlay.classList.add('inspector-open');
      };
      row.querySelector('.organization-item-main')?.addEventListener('click', abrirDetalhe);
      row.addEventListener('click', event => {
        if (event.target.closest('button, a, input, select, label')) return;
        abrirDetalhe();
      });
      row.querySelector('.favorite-toggle')?.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        item.favorite = !isFavorite(item, 'inventory');
        saveStateToServer();
        items = sortOrganizedList(items, listKey);
        renderItems();
        if (selectedItemId === String(item.id)) renderDetails(item);
      });
      row.addEventListener('dragover', event => {
        event.preventDefault();
        const bounds = row.getBoundingClientRect();
        const insertAfter = event.clientX > bounds.left + bounds.width / 2;
        const nextAnchor = insertAfter ? row.nextElementSibling : row.previousElementSibling;
        const placeholderIsInPosition = dropPlaceholder && (
          (insertAfter && nextAnchor === dropPlaceholder) ||
          (!insertAfter && nextAnchor === dropPlaceholder)
        );
        if (!placeholderIsInPosition) {
          clearDropPlaceholder();
          dropPlaceholder = document.createElement('div');
          dropPlaceholder.className = 'organization-drop-placeholder';
          dropPlaceholder.innerHTML = '<span>Soltar aqui</span>';
          dropPlaceholder.addEventListener('dragover', ev => {
            ev.preventDefault();
            ev.dataTransfer.dropEffect = 'move';
          });
          dropPlaceholder.addEventListener('drop', ev => {
            ev.preventDefault();
            ev.stopPropagation();
            clearDropPlaceholder();
            const sourceId = ev.dataTransfer.getData('text/plain');
            const sourceIndex = items.findIndex(entry => String(entry.id) === sourceId);
            const targetIndex = items.findIndex(entry => String(entry.id) === String(item.id));
            if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
            const [moved] = items.splice(sourceIndex, 1);
            const adjustedTargetIndex = items.indexOf(item) + (insertAfter ? 1 : 0);
            items.splice(adjustedTargetIndex, 0, moved);
            saveOrganizationConfig(listKey, { ...getOrganizationConfig(listKey), sort: 'custom', customOrder: items.map(entry => String(entry.id)) });
            sortElement.value = 'custom'; renderSortChips();
            renderItems();
          });
          if (insertAfter) row.after(dropPlaceholder);
          else row.before(dropPlaceholder);
        }
        event.dataTransfer.dropEffect = 'move';
      });
      row.addEventListener('drop', event => {
        event.preventDefault();
        clearDropPlaceholder();
        const sourceId = event.dataTransfer.getData('text/plain');
        const sourceIndex = items.findIndex(entry => String(entry.id) === sourceId);
        const bounds = row.getBoundingClientRect();
        const insertAfter = event.clientX > bounds.left + bounds.width / 2;
        const targetIndex = items.findIndex(entry => String(entry.id) === String(item.id));
        if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
        const [moved] = items.splice(sourceIndex, 1);
        const adjustedTargetIndex = items.indexOf(item) + (insertAfter ? 1 : 0);
        items.splice(adjustedTargetIndex, 0, moved);
        saveOrganizationConfig(listKey, { ...getOrganizationConfig(listKey), sort: 'custom', customOrder: items.map(entry => String(entry.id)) });
        sortElement.value = 'custom'; renderSortChips();
        renderItems();
      });
    });
  };
  if (filterElement) [...new Set(items.map(category))].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })).forEach(value => filterElement.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(value)}">${escapeHtml(value)}</option>`));
  searchElement.oninput = renderItems;
  if (filterElement) filterElement.onchange = renderItems;
  if (isInventory) {
    overlay.querySelectorAll('[data-inventory-filter]').forEach(button => {
      button.onclick = () => {
        inventoryFilter = button.dataset.inventoryFilter;
        overlay.querySelectorAll('[data-inventory-filter]').forEach(tab => tab.classList.toggle('active', tab === button));
        renderItems();
      };
    });
  }
  const updateOrganization = () => {
    const current = getOrganizationConfig(listKey);
    saveOrganizationConfig(listKey, {
      ...current,
      sort: sortElement.value,
      direction: sortElement.value === 'damage' ? 'desc' : (sortElement.value === 'custom' ? current.direction : 'asc')
    });
    items = sortOrganizedList(items, listKey);
    renderSortChips();
    renderItems();
  };
  sortElement.onchange = updateOrganization;
  renderSortChips();
  renderItems();

  const close = () => overlay.remove();
  const persistirOrdem = () => saveOrganizationConfig(listKey, {
    ...getOrganizationConfig(listKey), sort: 'custom',
    customOrder: items.map(item => String(item.id))
  });
  overlay.querySelector('.organization-close').onclick = close;
  overlay.querySelector('.organization-cancel').onclick = () => {
    saveOrganizationConfig(listKey, { ...configInicial, customOrder: configInicial.customOrder || ordemInicial });
    close(); renderActiveTab();
  };
  overlay.querySelector('.organization-close-action').onclick = () => { persistirOrdem(); close(); renderActiveTab(); };
}

function renderSpellLevelGroups(spells, listKey) {
  const spellsByLevel = new Map();
  sortOrganizedList(spells, listKey).forEach(spell => {
    if (spell.isBloodCurse || isBloodCurseAbility(spell)) {
      if (!spellsByLevel.has('blood-curses')) spellsByLevel.set('blood-curses', []);
      spellsByLevel.get('blood-curses').push(spell);
      return;
    }

    const level = parseInt(spell.levelNumber) || 0;
    if (!spellsByLevel.has(level)) spellsByLevel.set(level, []);
    spellsByLevel.get(level).push(spell);
  });

  return [...spellsByLevel.entries()].sort((a, b) => {
    if (a[0] === 'blood-curses') return 1;
    if (b[0] === 'blood-curses') return -1;
    return a[0] - b[0];
  }).map(([level, levelSpells]) => {
    const key = `${listKey}-spells-level-${level}`;
    const collapsed = !!state.collapsedSections?.[key];
    const title = level === 'blood-curses'
      ? 'Maldições de Sangue'
      : (level === 0 ? 'Truques' : `${level}º Círculo`);
    return `
      <div class="prepared-level-group spell-level-group">
        <button type="button" class="spell-level-header" data-key="${key}" aria-expanded="${!collapsed}">
          <span class="prepared-level-arrow" aria-hidden="true">${collapsed ? '▸' : '▾'}</span>
          <span class="spell-level-title">${escapeHtml(title)}</span>
          <span class="spell-level-count">${levelSpells.length}</span>
        </button>
        <div class="prepared-level-content spell-level-content" style="${collapsed ? 'display:none;' : ''}">
          ${levelSpells.map(formatMySpellCard).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function bindSpellLevelHeaders() {
  conteudoEl.querySelectorAll('.spell-level-header').forEach(header => {
    header.addEventListener('click', (event) => {
      event.stopPropagation();
      const key = header.getAttribute('data-key');
      state.collapsedSections = state.collapsedSections || {};
      state.collapsedSections[key] = !state.collapsedSections[key];
      saveLocalUiState();
      const content = header.nextElementSibling;
      const arrow = header.querySelector('.prepared-level-arrow');
      if (content) content.style.display = state.collapsedSections[key] ? 'none' : 'block';
      if (arrow) arrow.textContent = state.collapsedSections[key] ? '▸' : '▾';
      header.setAttribute('aria-expanded', String(!state.collapsedSections[key]));
    });
  });
}

window.aplicarEstadoVisualLocal = function (target = state) {
  if (!target || !target.nome) return;
  const uiState = getLocalUiState(target.nome);
  target.collapsedSections = uiState.collapsedSections || {};
  target.minimizedPreparedSpells = !!uiState.minimizedPreparedSpells;
  target.minimizedPreparedAbilities = !!uiState.minimizedPreparedAbilities;

  let favoritosMigrados = 0;
  const applyLocalItemState = (collection, expandedKey, favoriteKey) => {
    const expanded = uiState[expandedKey] || {};
    const favorites = uiState.favorites?.[favoriteKey] || {};
    (target[collection] || []).forEach(item => {
      item.expanded = expanded[String(item.id)] === true;
      // So migra quem nunca teve o campo. favorite=false gravado e
      // desfavoritado de proposito (talvez em outro aparelho) e o
      // favorito velho deste navegador nao ressuscita.
      if (item.favorite === undefined && favorites[String(item.id)] === true) {
        item.favorite = true;
        favoritosMigrados++;
      }
    });
  };
  applyLocalItemState('inventory', 'inventoryExpanded', 'inventory');
  applyLocalItemState('spells', 'spellsExpanded', 'spells');
  applyLocalItemState('abilities', 'abilitiesExpanded', 'abilities');
  return favoritosMigrados;
};

function rememberExpanded(collection, id, value) {
  const item = (state[collection] || []).find(entry => String(entry.id) === String(id));
  if (item) item.expanded = !!value;
  saveLocalUiState();
}

/* =============================================================
   SALVAMENTO COM REVISAO E MESCLA POR CAMPO
   Cliente guarda _rev e snapshot do ultimo estado salvo, manda
   _baseRev e _changedFields. Servidor responde {ok, rev, merged}.
============================================================= */
let lastSavedRev = null;
let lastSavedSnapshot = null;
let favoritosMigracaoPendente = false;
let saveFailed = false;
let saveInFlight = false;

function limparFichaParaSnapshot(ficha) {
  const copia = JSON.parse(JSON.stringify(ficha || {}));
  delete copia.collapsedSections;
  delete copia.vidaMaximaSemNecro;
  delete copia.hpRev;
  delete copia._rev;
  delete copia._baseRev;
  delete copia._changedFields;
  ['inventory', 'spells', 'abilities'].forEach(collection => {
    if (Array.isArray(copia[collection])) {
      copia[collection].forEach(item => { delete item.expanded; });
    }
  });
  return copia;
}

function montarFichaParaSalvar() {
  const ficha = limparFichaParaSnapshot(state);
  // hpRev vai no corpo como relogio do HP do grid, fora do snapshot:
  // aba sem ele e aba velha e nao sobrescreve o HP do token.
  if (Number.isInteger(state.hpRev)) ficha.hpRev = state.hpRev;
  const classeArmadura = Number(calculateArmorClass());
  if (Number.isFinite(classeArmadura)) ficha.classeArmadura = classeArmadura;
  if (typeof sincronizarExaustaoNaFicha === 'function') {
    sincronizarExaustaoNaFicha();
    ficha.exhaustionLevel = state.exhaustionLevel;
    ficha.conditions = [...(state.conditions || [])];
  }
  // Nivel do pacto gravado junto do gasto, para o consumo nao depender de recalculo.
  try {
    const recursos = calcularRecursosTotais(state.niveisClasses || {}, state.abilities || [], state.atributos || {}, state.subclasses || {});
    if (!ficha.spellSlots) ficha.spellSlots = {};
    [['pact', recursos.pacts.bruxo], ['pact_alma', recursos.pacts.almaProfana]].forEach(([chave, pacto]) => {
      if (pacto.qtd > 0) {
        if (!ficha.spellSlots[chave]) ficha.spellSlots[chave] = { status: [] };
        ficha.spellSlots[chave].level = pacto.nivel;
        ficha.spellSlots[chave].max = pacto.qtd;
      }
    });
  } catch (e) { /* sem recursos calculados, mantem o que ja estava gravado */ }
  return ficha;
}

function camposAlterados(atual, snapshot) {
  if (!snapshot) return Object.keys(atual);
  const chaves = new Set([...Object.keys(atual), ...Object.keys(snapshot)]);
  return [...chaves].filter(chave =>
    JSON.stringify(atual[chave]) !== JSON.stringify(snapshot[chave]));
}

function atualizarSeloSalvamento(estadoSelo) {
  let selo = document.querySelector('.save-status');
  if (!selo) {
    selo = document.createElement('div');
    selo.className = 'save-status';
    selo.setAttribute('role', 'status');
    selo.setAttribute('aria-live', 'polite');
    (document.getElementById('save-status-bar') || document.querySelector('.navbar .nav-links') || document.body).appendChild(selo);
  }
  selo.classList.remove('is-saving', 'is-saved', 'is-error');
  if (estadoSelo === 'saving') {
    selo.classList.add('is-saving');
    selo.textContent = 'Salvando...';
  } else if (estadoSelo === 'error') {
    selo.classList.add('is-error');
    selo.innerHTML = '<span>Erro ao salvar</span>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Tentar de novo';
    btn.onclick = () => saveStateToServer();
    selo.appendChild(btn);
  } else {
    selo.classList.add('is-saved');
    selo.textContent = 'Salvo';
  }
}
window.atualizarSeloSalvamento = atualizarSeloSalvamento;

function temEdicaoPendente() {
  if (saveTimer || saveInFlight || saveFailed) return true;
  if (!state.nome || !lastSavedSnapshot) return false;
  return camposAlterados(montarFichaParaSalvar(), lastSavedSnapshot).length > 0;
}
window.temEdicaoPendente = temEdicaoPendente;

window.addEventListener('beforeunload', (event) => {
  if (temEdicaoPendente()) {
    event.preventDefault();
    event.returnValue = '';
  }
});

const PERICIAS_CANONICAS = [
  ['Acrobacia', 'DEX'], ['Lidar com animais', 'SAB'], ['Arcanismo', 'INT'],
  ['Atletismo', 'FOR'], ['Atuação', 'CAR'], ['Enganação', 'CAR'],
  ['Furtividade', 'DEX'], ['História', 'INT'], ['Intimidação', 'CAR'],
  ['Intuição', 'SAB'], ['Investigação', 'INT'], ['Medicina', 'SAB'],
  ['Natureza', 'INT'], ['Percepção', 'SAB'], ['Persuasão', 'CAR'],
  ['Prestidigitação', 'DEX'], ['Religião', 'INT'], ['Sobrevivência', 'SAB']
];
const PERICIA_ALIASES = {
  'Performance': 'Atuação',
  'LidarComAnimais': 'Lidar com animais',
  'Adestrar Animais': 'Lidar com animais',
  'Ladinagem': 'Prestidigitação'
};

function normalizarPericiasFicha(target = state) {
  const antes = JSON.stringify(target.pericias || null);
  const origem = (target.pericias && typeof target.pericias === 'object') ? target.pericias : {};
  const resultado = {};
  const converter = (valor, atributoPadrao) => {
    if (valor && typeof valor === 'object') {
      const atributoBruto = String(valor.atributo || '').trim().toUpperCase();
      return {
        atributo: /^N[1-6]$/.test(atributoBruto) ? atributoPadrao
          : (atributoBruto === 'DES' ? 'DEX' : (valor.atributo || atributoPadrao)),
        treinado: !!valor.treinado,
        ...(valor.especializacao ? { especializacao: true } : {}),
        outros: parseInt(valor.outros, 10) || 0
      };
    }
    const numero = parseInt(valor, 10) || 0;
    return { atributo: atributoPadrao, treinado: false, outros: numero };
  };
  PERICIAS_CANONICAS.forEach(([nome, atributo]) => {
    let valor = origem[nome];
    if (valor === undefined) {
      const alias = Object.keys(PERICIA_ALIASES).find(a => PERICIA_ALIASES[a] === nome && origem[a] !== undefined);
      if (alias) valor = origem[alias];
    }
    resultado[nome] = converter(valor, atributo);
  });
  // Mantem entradas extras (ex.: salvaguardas) que nao sao alias nem canonicas.
  Object.entries(origem).forEach(([nome, valor]) => {
    if (resultado[nome] || PERICIA_ALIASES[nome]) return;
    resultado[nome] = valor && typeof valor === 'object'
      ? { ...valor, atributo: String(valor.atributo || '').trim().toUpperCase() === 'DES' ? 'DEX' : valor.atributo }
      : converter(valor, 'DEX');
  });
  target.pericias = resultado;
  return JSON.stringify(resultado) !== antes;
}
window.normalizarPericiasFicha = normalizarPericiasFicha;

window.aoCarregarFicha = function (dados, opcoes = {}) {
  if (!dados || !dados.nome) return;
  lastSavedRev = dados._rev ?? null;
  lastSavedSnapshot = limparFichaParaSnapshot(dados);
  saveFailed = false;
  if (opcoes.somenteSnapshot) {
    normalizarPericiasFicha(state);
    normalizarItensFicha(state);
    atualizarSeloSalvamento('saved');
    return;
  }
  const periciasMudaram = normalizarPericiasFicha(state);
  const itensMudaram = normalizarItensFicha(state);
  if (typeof sincronizarExaustaoNaFicha === 'function') sincronizarExaustaoNaFicha();
  const favoritosMigrados = typeof window.aplicarEstadoVisualLocal === 'function'
    ? (window.aplicarEstadoVisualLocal(state) || 0)
    : 0;
  if (favoritosMigrados > 0) favoritosMigracaoPendente = true;
  atualizarSeloSalvamento('saved');
  if (periciasMudaram || itensMudaram || favoritosMigrados > 0) saveStateToServer();
};

async function buscarEstadoAtualServidor() {
  const token = localStorage.getItem('authToken');
  if (!token || !state.nome) return null;
  try {
    const response = await fetch(`${API_URL}/load-ficha-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
      body: JSON.stringify({ nome: state.nome })
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (e) {
    return null;
  }
}

function aplicarEstadoServidorSemApagarPendente(fichaServidor, rev) {
  if (!fichaServidor) return;
  const pendentes = new Set(camposAlterados(montarFichaParaSalvar(), lastSavedSnapshot));
  const focado = campoFocadoAtual();
  if (focado) pendentes.add(focado);
  Object.entries(fichaServidor).forEach(([chave, valor]) => {
    if (chave === '_rev' || pendentes.has(chave)) return;
    state[chave] = JSON.parse(JSON.stringify(valor));
  });
  lastSavedSnapshot = limparFichaParaSnapshot(fichaServidor);
  if (rev !== undefined && rev !== null) lastSavedRev = rev;
  else if (fichaServidor._rev !== undefined) lastSavedRev = fichaServidor._rev;
  normalizarPericiasFicha(state);
  normalizarItensFicha(state);
  if (typeof window.aplicarEstadoVisualLocal === 'function') window.aplicarEstadoVisualLocal(state);
}

function campoFocadoAtual() {
  const el = document.activeElement;
  if (!el || el === document.body) return null;
  const id = el.id || '';
  if (id.startsWith('desc-') || el.closest?.('.desc-grid')) return 'description';
  if (id === 'vida-atual') return 'vidaAtual';
  if (id === 'vida-temp-atual') return 'vidaTempAtual';
  if (id === 'dano-necro-atual') return 'danoNecroAtual';
  const mapa = {
    'input-personagem': 'personagem', 'input-jogador': 'jogador',
    'input-raca': 'raca', 'input-antecedente': 'antecedente',
    'xpAtual': 'xp', 'marcoAtual': 'marco', 'metros': 'metros',
    'quadrados': 'metros', 'iniciativaBonus': 'iniciativaBonus'
  };
  if (mapa[id]) return mapa[id];
  if (id.startsWith('input-money-')) return 'money';
  if (id === 'input-estresse' || id === 'input-vazio') return 'sanidade';
  if (el.closest?.('.pericias')) return 'pericias';
  if (el.closest?.('.hexagrama')) return 'atributos';
  return null;
}
window.campoFocadoAtual = campoFocadoAtual;

async function saveStateToServer() {
  if (!state.nome) return;

  const generation = ++saveGeneration;
  window.isUserInteracting = true;
  isUserInteracting = true;
  atualizarSeloSalvamento('saving');

  if (saveTimer) clearTimeout(saveTimer);

  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveQueue = saveQueue.catch(error => {
      console.error("Erro em salvamento anterior da ficha:", error);
    }).then(async () => {
      const fichaParaSalvar = montarFichaParaSalvar();
      const changedFields = camposAlterados(fichaParaSalvar, lastSavedSnapshot);
      if (lastSavedSnapshot && changedFields.length === 0) {
        saveFailed = false;
        atualizarSeloSalvamento('saved');
        if (generation === saveGeneration) {
          window.isUserInteracting = false;
          isUserInteracting = false;
        }
        return;
      }
      saveInFlight = true;
      try {
        const token = localStorage.getItem('authToken');
        const headers = { 'Content-Type': 'application/json' };
        if (token) headers['Authorization'] = 'Bearer ' + token;
        const response = await fetch(`${API_URL}/save-ficha`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            ...fichaParaSalvar,
            _baseRev: lastSavedRev,
            _changedFields: changedFields
          })
        });
        if (!response.ok) {
          const erro = await response.json().catch(() => ({}));
          if (response.status === 401) {
            // Sessao invalida derruba; 403 comum nao.
            if (typeof window.triggerSessionExpired === 'function') {
              window.triggerSessionExpired('Sua sessão expirou ou foi encerrada em outra aba.');
            }
            throw new Error('AUTH_EXPIRED');
          }
          if (response.status === 403 && erro.code === 'pending') {
            throw new Error('AUTH_PENDING');
          }
          throw new Error(erro.error || `HTTP ${response.status}`);
        }
        const resultado = await response.json().catch(() => ({}));
        saveFailed = false;
        if (favoritosMigracaoPendente) {
          // Servidor confirmou: agora sim o favorito local pode sair.
          favoritosMigracaoPendente = false;
          const uiState = getLocalUiState();
          delete uiState.favorites;
          if (state.nome) localStorage.setItem(`${LOCAL_UI_PREFIX}${state.nome}`, JSON.stringify(uiState));
        }
        if (resultado.hpIgnorado) {
          // Snapshot acompanha o HP que valeu, senao fica pendencia
          // fantasma comparando o digitado com o do grid para sempre.
          if (Number.isFinite(Number(resultado.vidaAtual))) fichaParaSalvar.vidaAtual = Number(resultado.vidaAtual);
          if (Number.isFinite(Number(resultado.vidaTempAtual))) fichaParaSalvar.vidaTempAtual = Number(resultado.vidaTempAtual);
          // Aba velha: o HP do token venceu e o valor digitado aqui nao
          // entrou. Avisa e mostra o valor que vale, em vez de sumir.
          if (Number.isFinite(Number(resultado.vidaAtual))) state.vidaAtual = Number(resultado.vidaAtual);
          if (Number.isFinite(Number(resultado.vidaTempAtual))) state.vidaTempAtual = Number(resultado.vidaTempAtual);
          if (Number.isInteger(resultado.hpRev)) state.hpRev = resultado.hpRev;
          if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
          if (typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario('O HP mudou no grid e esta aba estava desatualizada: vale o HP do grid, o valor digitado aqui não foi aplicado.');
          }
        } else if (Number.isInteger(resultado.hpRev)) {
          state.hpRev = resultado.hpRev;
        }
        if (resultado.merged) {
          const atual = await buscarEstadoAtualServidor();
          if (atual) aplicarEstadoServidorSemApagarPendente(atual, resultado.rev);
          else {
            lastSavedSnapshot = fichaParaSalvar;
            if (resultado.rev !== undefined) lastSavedRev = resultado.rev;
          }
        } else {
          lastSavedSnapshot = fichaParaSalvar;
          if (resultado.rev !== undefined && resultado.rev !== null) lastSavedRev = resultado.rev;
        }
        atualizarSeloSalvamento('saved');
      } catch (error) {
        console.error("Erro ao salvar a ficha:", error);
        if (error.message === 'AUTH_PENDING') {
          saveFailed = false;
          atualizarSeloSalvamento('error');
          if (typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario('Sua conta ainda aguarda aprovação do mestre.');
          }
          return;
        }
        saveFailed = true;
        atualizarSeloSalvamento('error');
        if (typeof exibirAvisoTemporario === 'function') {
          exibirAvisoTemporario('Erro ao salvar a ficha. Use o botão Tentar de novo.');
        }
      } finally {
        saveInFlight = false;
        if (generation === saveGeneration && !saveTimer) {
          setTimeout(() => {
            if (generation !== saveGeneration || saveTimer) return;
            window.isUserInteracting = false;
            isUserInteracting = false;
          }, 500);
        }
      }
    });
  }, 100);
}

async function carregarDadosIniciais(nome, senha) {
  try {
    const response = await fetch(`${API_URL}/load-ficha`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nome, senha })
    });

    if (response.ok) {
      const data = await response.json();
      // If ficha is not linked to an account, offer to link/create
      if (!data.accountUsername) {
        const wants = confirm('Esta ficha não está vinculada a uma conta. Deseja vincular a uma conta existente agora? Se ainda não tem conta, peça uma ao mestre.');
        if (wants) {
          const user = prompt('Nome de usuário da conta:', nome);
          const pass = prompt('Senha para a conta:');
          if (user && pass) {
            try {
              // Try to register; if exists, try to login
              const r = await fetch(`${API_URL}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: pass }) });
              const d = await r.json().catch(() => ({}));
              if (r.ok && d.token) {
                localStorage.setItem('authToken', d.token);
              } else if (r.ok && d.status === 'pending') {
                alert('Conta criada e aguardando aprovação do mestre. A ficha vincula depois da aprovação.');
              } else {
                // try login
                const r2 = await fetch(`${API_URL}/accounts/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password: pass }) });
                if (r2.ok) { const d = await r2.json(); localStorage.setItem('authToken', d.token); }
                else { alert('Não foi possível criar ou logar na conta.'); }
              }
              // Now update ficha to set accountUsername
              const token = localStorage.getItem('authToken');
              if (token) {
                const save = Object.assign({}, data, { accountUsername: user });
                await fetch(`${API_URL}/save-ficha`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token }, body: JSON.stringify(save) });
                data.accountUsername = user;
              }
            } catch (e) { console.warn(e); }
          }
        }
      }
      Object.assign(state, data);
      window.aoCarregarFicha(data);
      if (typeof window.normalizePassiveAbilityActivation === 'function') {
        window.normalizePassiveAbilityActivation();
      }

      if (localStorage.getItem('authToken')) {
        if (typeof window.aposLoginCatalogos === 'function') window.aposLoginCatalogos();
        else await carregarCatalogosDireita();
      }
      if (typeof window.hideLoginOverlay === 'function') window.hideLoginOverlay();
      else document.getElementById('login-overlay').style.display = 'none';
      setActiveTab(state.activeTab || 'Combate');

      // Atualiza tudo
      if (typeof inicializarDadosEsquerda === 'function') inicializarDadosEsquerda();
      if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
      if (typeof atualizarHeader === 'function') atualizarHeader();
      window.dispatchEvent(new CustomEvent('sheet-updated'));

    } else {
      alert("Nome ou senha incorretos.");
    }
  } catch (e) {
    alert("Erro de conexão com o servidor.");
  }
}

// ... (Mantenha o restante do código original a partir daqui: const CLASS_SPELL_ATTR, DOM_SELECTORS, let state, etc...)


/* =============================================================
   SEU CÓDIGO ORIGINAL (LÓGICA + DADOS + RENDERIZAÇÃO)
============================================================= */

// Mapeamento de Classes para Atributos
const CLASS_SPELL_ATTR = {
  'mago': 'int',
  'artifice': 'int',
  'blood hunter': 'int',
  'guerreiro': 'int', // Assumindo Cavaleiro Arcano
  'ladino': 'int',    // Assumindo Trapaceiro Arcano
  'clerigo': 'sab',
  'druida': 'sab',
  'patrulheiro': 'sab',
  'monge': 'sab',
  'bardo': 'car',
  'feiticeiro': 'car',
  'bruxo': 'car',
  'paladino': 'car'
};

// Mapeamento dos seletores do Hexagrama (ATUALIZADO)
const DOM_SELECTORS = {
  'int': '.hexagrama .n5', // Inteligência
  'sab': '.hexagrama .n3', // Sabedoria
  'car': '.hexagrama .n4', // Carisma
  'con': '.hexagrama .n1', // Constituição
  'dex': '.hexagrama .n2', // Destreza
  'for': '.hexagrama .n6'  // Força
};

function calculateSpellDC(spell = null) {
  // Com magia, a CD sai da classe gravada nela. Sem magia, vale a
  // configuracao global da aba.
  if (spell) {
    const valores = valoresConjuracaoDaMagia(spell);
    return valores ? valores.cd : 'Selecione';
  }
  const attrKey = state.spellDCConfig.selectedAttr;

  // Se não tiver atributo selecionado, retorna o texto "Selecione"
  if (!attrKey || attrKey === 'none') {
    return "Selecione";
  }

  // 2. Base Fixa
  const base = 8;

  // 3. Extra (do state)
  const extra = Number(state.spellDCConfig.extraMod) || 0;

  // 4. Proficiência (Lê direto do HTML #proficienciaValor)
  let prof = 2;
  const profEl = document.getElementById('proficienciaValor');
  if (profEl) {
    const val = parseInt(profEl.textContent, 10);
    if (!isNaN(val)) prof = val;
  }

  // 5. Modificador (Lê direto da bolinha do Hexagrama na Esquerda)
  let mod = 0;
  const selector = DOM_SELECTORS[attrKey];
  const hexEl = document.querySelector(selector);

  if (hexEl) {
    // Tenta pegar o valor salvo no dataset ou o texto visível
    let rawVal = hexEl.dataset.attrValue;
    if (rawVal === undefined || rawVal === null) {
      rawVal = hexEl.textContent;
    }
    const score = parseInt(rawVal, 10); // Valor do atributo (ex: 8, 10, 20)

    // Se o score for válido, calcula o modificador
    if (!isNaN(score)) {
      // Fórmula D&D 5e: (Score - 10) / 2, arredondado para baixo
      mod = Math.floor((score - 10) / 2);
    }
  }

  // 6. Cálculo Final
  return base + prof + mod + extra;
}



// ALTERADO: 'const' para 'let' para permitir sobrescrita no login
let state = {
  nome: '', // Adicionado para controle do backend
  senha: '', // Adicionado para controle do backend
  activeTab: 'Combate',
  // Configuração da DT de Magia
  spellDCConfig: {
    selectedAttr: '',
    extraMod: 0,
    lastKnownLevel: 0
  },

  // Inicializa com o texto placeholder
  dtMagias: 'Selecione',

  inventory: [],
  inventarioRapido: [],
  abilities: [],

  description: { anotacoes: '', anotacoesTopicos: [], aparencia: '', personalidade: '', objetivo: '', ideais: '', vinculos: '', fraquezas: '', historia: '' }
};

const CLASSES_WITH_SUBCLASSES = {
  'Artífice': ['Alquimista', 'Armeiro', 'Artilheiro', 'Ferreiro de Batalha', 'Arquivista', 'Infusão'],
  'Bárbaro': ['Caminho do Berserker', 'Caminho do Guerreiro Totêmico', 'Caminho do Guardião Ancestral', 'Caminho da Alma Selvagem', 'Caminho do Arauto da Tempestade', 'Caminho do Fanático', 'Caminho da Besta', 'Caminho da Magia Selvagem'],
  'Bardo': ['Colégio do Conhecimento', 'Colégio da Criação', 'Colégio da Bravura', 'Colégio do Glamour', 'Colégio das Espadas', 'Colégio dos Sussurros', 'Colégio da Criação', 'Colégio da Eloquência', 'Colégio dos Espíritos'],
  'Bruxo': ['O Arquifada', 'O Corruptor', 'O Grande Antigo', 'O Celestial', 'Hexblade', 'O Insondável', 'O Gênio', 'A Luz Imortal', 'O Morto-Vivo', 'Servo da Rainha dos Corvos', 'Fantasma do Maquinario', 'O Buscador', 'Invocações Místicas'],
  'Blood Hunter': ['Ordem do Caça-Fantasmas', 'Ordem do Licantropo', 'Ordem do Mutante', 'Ordem da Alma Profana', 'Maldições de Sangue'],
  'Clérigo': ['Domínio do Conhecimento', 'Domínio da Vida', 'Domínio da Luz', 'Domínio do Zelo', 'Domínio da Natureza', 'Domínio do Destino', 'Domínio da Solidariedade', 'Domínio da Tempestade', 'Domínio da Cidade ', 'Domínio da Força', 'Domínio da Unidade', 'Domínio da Ambição', 'Domínio da Enganação', 'Domínio de Proteção', 'Domínio da Guerra', 'Domínio do Crepúsculo', 'Domínio da Forja', 'Domínio da Sepultura', 'Domínio da Ordem', 'Domínio da Paz', 'Domínio do Crepúsculo', 'Domínio Arcano', 'Domínio da Morte'],
  'Druida': ['Círculo da Terra', 'Círculo da Lua', 'Círculo dos Sonhos', 'Círculo do Pastor', 'Círculo dos Esporos', 'Círculo das Estrelas', 'Círculo do Fogo Selvagem', 'Círculo do Primordial', 'Círculo do Crepúsculo'],
  'Feiticeiro': ['Linhagem Dracônica', 'Magia Selvagem', 'Alma Divina', 'Magia das Sombras', 'Mente Sombria', 'Feitiçaria da Tempestade', 'Mente Marinha', 'Feitiçaria de Pedra', 'Feitiçaria da Fênix', 'Alma Gigante', 'Alma Piromantica', 'Mente Aberrante', 'Alma Psiônica', 'Alma Lunar', 'Alma Favorecida', 'Alma do Relógio', 'Alma Mecânica',],
  'Guerreiro': ['Campeão', 'Mestre de Batalha', 'Cavaleiro Arcano', 'Porta-Estandarte', 'Arqueiro Arcano', 'Brutamontes', 'Cavaleiro', 'Samurai', 'Guerreiro Psiônico', 'Cavaleiro Rúnico', 'Cavaleiro do Eco', 'Atirador de Elite'],
  'Ladino': ['Ladrão', 'Assassino', 'Trapaceiro Arcano', 'Inquisitivo', 'Mestre do Crime', 'Espadachim', 'Batedor', 'Revivido', 'Fantasma', 'Lâmina da Alma'],
  'Mago': ['Abjuração', 'Conjuração', 'Adivinhação', 'Encantamento', 'Evocação', 'Ilusão', 'Cronurgia', 'Necromancia', 'Criador de Runas', 'Tecnomancia', 'Teurgia', 'Transmutação', 'Graviturgia', 'Mago de Guerra', 'Cantor da Lâmina', 'Ordem dos Escribas'],
  'Monge': ['Caminho da Mão Aberta', 'Caminho das Sombras', , 'Caminho da Tranquilidade', 'Caminho dos Quatro Elementos', 'Longa Morte', 'Kensei', 'Mestre Bêbado', 'Alma Solar', 'Misericórdia', 'Forma Astral', 'Dragão Ascendente'],
  'Paladino': ['Juramento dos Anciões', 'Juramento da Conquista', 'Juramento da Coroa', 'Juramento de Devoção', 'Juramento de Glória', 'Juramento da Redenção', 'Juramento da Vingança', 'Juramento dos Observadores', 'Quebrador de Juramento', 'Juramento da Traição', 'Juramento de Heroísmo',],
  'Patrulheiro': ['Conclave da Fera', 'Conclave do Caçador', 'Espreitador das Profundezas', 'Conclave do Guardião Primordial', 'Conclave do Horizonte', 'Conclave do Matador', 'Conclave Feérico', 'Conclave do Enxame', 'Guardião do Draco'],

  'Talentos': []
};

const CLASSES_AVAILABLE = Object.keys(CLASSES_WITH_SUBCLASSES);
const conteudoEl = document.querySelector('.lado-direito .conteudo');
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).substr(2, 5);
}

/* --- FUNÇÃO AUXILIAR PARA TRAVAR/LIBERAR SCROLL (CORRIGIDA) --- */
function checkScrollLock() {
  const seletores = [
    '.spell-modal-overlay', '.catalog-overlay-large', '.ajuda-modal-overlay',
    '.historico-modal-overlay', '.race-modal-overlay', '.lightbox-overlay',
    '.organization-overlay', '.ability-choice-overlay', '#modal-crop-overlay',
    '#map-picker-overlay'
  ].join(', ');
  const temModalAberto = [...document.querySelectorAll(seletores)].some(modal =>
    window.getComputedStyle(modal).display !== 'none');
  document.body.classList.toggle('no-scroll', temModalAberto);
  document.body.style.overflow = temModalAberto ? 'hidden' : '';
}
window.checkScrollLock = checkScrollLock;


function setActiveTab(tabName) {
  if (tabName === 'Mag. Preparadas') {
    state.spellFilters = { ...(state.spellFilters || {}), scope: 'prepared' };
    tabName = 'Magias';
  }
  state.activeTab = tabName;

  // Salva apenas no navegador deste usuário
  if (state.nome) {
    localStorage.setItem(`activeTab_${state.nome}`, tabName);
  }

  document.querySelectorAll('.lado-direito .abas button').forEach(b => {
    b.classList.toggle('ativa', (b.dataset.tab || b.textContent.trim()) === tabName);
  });
  const moreMenu = document.querySelector('.abas-more');
  if (moreMenu) moreMenu.open = false;
  renderActiveTab();

  // REMOVIDO: saveStateToServer(); <--- O ERRO ESTAVA AQUI
}

/* ---------------- INVENTÁRIO (VISUAL LIMPO: APENAS DADO BASE) ---------------- */
function getItemDamageDetails(item) {
  const baseDamage = item.empunhadura === 'Versátil' && item.useTwoHands
    ? (item.damage2Hands || item.damage)
    : item.damage;
  const terms = [];
  if (baseDamage) terms.push({ value: baseDamage, source: 'Base' });

  if (itemEfeitoAtivo(item)) {
    (item.moreDmgList || []).forEach(extra => {
      if (extra.dano) terms.push({ value: extra.dano, source: 'Extra' });
    });
  }

  const bonusDano = bonusDanoItem(item);
  if (item.type === 'Arma' && bonusDano !== 0) {
    terms.push({ value: bonusDano, source: 'Bônus de dano' });
  }

  let damageAttribute = item.damageAttribute;
  if (!damageAttribute || damageAttribute === 'Nenhum') {
    damageAttribute = item.type === 'Arma' ? item.attackAttribute : 'Nenhum';
  }
  if (damageAttribute && damageAttribute !== 'Nenhum') {
    const modifier = typeof getAttributeMod === 'function' ? getAttributeMod(damageAttribute) : 0;
    if (modifier !== 0) {
      terms.push({
        value: modifier,
        source: damageAttribute.substring(0, 3).toUpperCase(),
        isAttribute: true
      });
    }
  }

  const expression = terms.map((term, index) => {
    if (index === 0) return term.value;
    const prefix = typeof term.value === 'number' && term.value < 0 ? '' : '+';
    return `${prefix}${term.value}`;
  }).join('') || '-';
  const displayTerms = terms.filter(term => !term.isAttribute);
  const display = displayTerms.map((term, index) => {
    if (index === 0) return `${term.value}`;
    const prefix = typeof term.value === 'number' && term.value < 0 ? '' : '+';
    return `${prefix}${term.value}`;
  }).join(' ') || '-';

  const explanation = terms.map((term, index) => {
    const prefix = index === 0 ? '' : (typeof term.value === 'number' && term.value < 0 ? '' : '+');
    return `${prefix}${term.value} (${term.source})`;
  }).join(' ') || '-';

  return { expression, display, explanation, terms };
}

function formatItemDamageRollDetail(rollResult, item, criticalMultiplier = 1) {
  const details = getItemDamageDetails(item);
  if (!details.terms.length) return rollResult.detail;

  const cleanDetail = String(rollResult.detail || '')
    .replace(/<span[^>]*>(.*?)<\/span>/g, '$1')
    .replace(/<[^>]+>/g, '');
  const rolledParts = cleanDetail.split(/\s+\+\s+/);
  let rollIndex = 0;

  const components = [];
  const formattedTerms = details.terms.map((term, index) => {
    const expression = String(term.value);
    const tokenRegex = /([+-]?)(\s*)(?:(\d*)d(\d+)|(\d+))/gi;
    let diceCount = 0;
    let fixedModifier = 0;
    let cursor = 0;

    for (const match of expression.matchAll(tokenRegex)) {
      if (expression.slice(cursor, match.index).trim()) return `${rollResult.total}(${expression})`;
      const sign = match[1] === '-' ? -1 : 1;
      if (match[4]) {
        diceCount += (parseInt(match[3]) || 1);
      } else {
        fixedModifier += sign * parseInt(match[5]);
      }
      cursor = match.index + match[0].length;
    }

    if (expression.slice(cursor).trim()) return `${rollResult.total}(${expression})`;

    let termTotal = fixedModifier;
    const repeatedDiceCount = diceCount * criticalMultiplier;
    for (let i = 0; i < repeatedDiceCount; i++) {
      termTotal += parseInt(rolledParts[rollIndex++]) || 0;
    }

    const formula = multiplyDiceExpression(expression, criticalMultiplier);
    let typeLabel = '';
    if (index === 0) {
      const types = Array.isArray(item.damageTypes) ? item.damageTypes : (item.damageType ? [item.damageType] : []);
      typeLabel = types.map(normalizarTipoDano).filter(Boolean).join(' / ');
    } else if (term.source === 'Extra') {
      const extra = (item.moreDmgList || [])[index - 1];
      const types = Array.isArray(extra?.types) ? extra.types : [];
      typeLabel = types.map(normalizarTipoDano).filter(Boolean).join(' / ');
    }

    const label = typeLabel ? ` ${typeLabel}` : '';
    components.push({ total: termTotal, formula, type: typeLabel.trim() });
    return `${termTotal}(${formula}${label})`;
  });

  rollResult.components = components;
  return formattedTerms.join(' + ');
}

function formatInventoryItem(item) {
  let subTitle = '';
  let rightSideHtml = '';
  const caretSymbol = item.expanded ? '▾' : '▸';
  const itemName = item.name || item.title || item.nome || 'Sem nome';

  // --- CABEÇALHO (Lado Direito) ---
  if (item.type === 'Arma') {
    subTitle = [item.proficiency, item.tipoArma,
      personagemProficienteArma(item) ? '' : 'sem proficiência']
      .filter(Boolean).join(' • ');

    // Lógica Versátil
    const damageDetails = getItemDamageDetails(item);
    const finalDamageDisplay = damageDetails.display;

    let dmgFontSize = 18;
    if (finalDamageDisplay.length > 5) {
      dmgFontSize = Math.max(11, 18 - (finalDamageDisplay.length - 5) * 0.6);
    }

    rightSideHtml = `
       <div class="card-meta spell-damage item-damage-inline">
         <span class="item-damage-summary">${escapeHtml(finalDamageDisplay)}</span>
         <img class="dice-img" src="img/imagem-no-site/dado.png" alt="dado" style="width: 20px; height: 20px;" title="Rolar Dano: ${damageDetails.explanation}" />
       </div>
    `;

  } else if (item.type === 'Proteção' || item.type === 'protecao') {
    subTitle = [item.tipoItem, item.proficiency].filter(Boolean).join(' • ');
    const defDerivada = defesaDerivadaItem(item);
    const def = defDerivada !== null ? defDerivada : (item.requerArmaduraBase ? 'base' : '-');
    rightSideHtml = `
       <div class="card-meta spell-damage" style="font-weight: 800; color: #9c27b0; font-size: 16px; flex-shrink: 0; margin-top: -2px;">
          CA ${def}
       </div>
    `;

  } else {
    subTitle = item.type || 'Item Geral';
    rightSideHtml = '';
  }

  const checked = item.equip ? 'checked' : '';

  // --- FUNÇÕES AUXILIARES DE RENDERIZAÇÃO ---
  const createSimpleStat = (label, value) => {
    if (!value || value === '0' || value === '-') return '';
    return `<div class="stat-item" style="margin-right: 12px;"><span class="purple-label">${label}:</span> <span class="white-val">${value}</span></div>`;
  };

  const createBadgeRow = (label, list) => {
    if (!list || list.length === 0) return '';
    const badges = list.map(x => `<span style="background:#333; padding:2px 6px; border-radius:4px; font-size:11px; margin-right:4px; border:1px solid #444; color:#ddd;">${x}</span>`).join('');
    return `<div style="margin-top:4px; display:flex; align-items:center; flex-wrap:wrap;"><span class="purple-label" style="margin-right:6px;">${label}:</span> ${badges}</div>`;
  };

  let bodyContent = '';

  // 1. DADOS ESPECÍFICOS DE TIPO (ARMA / ARMADURA)
  if (item.type === 'Arma') {
    const damageDetails = getItemDamageDetails(item);
    const empHTML = `<div class="item-empunhadura">
        <span class="purple-label">Empunhadura:</span>
        <span class="white-val">${item.empunhadura}</span>
        ${item.empunhadura === 'Versátil' ? `
          <label class="versatile-check-inline" title="Alternar para 2 mãos">
            <input type="checkbox" class="toggle-versatile" data-id="${item.id}" ${item.useTwoHands ? 'checked' : ''} />
            <span class="v-box">2 Mãos</span>
          </label>
        ` : ''}
      </div>`;

    const baseDamage = item.empunhadura === 'Versátil' && item.useTwoHands
      ? (item.damage2Hands || item.damage)
      : item.damage;
    const baseTypes = Array.isArray(item.damageTypes)
      ? item.damageTypes.map(normalizarTipoDano).join(', ')
      : normalizarTipoDano(item.damageType);

    const statItems = [
      createSimpleStat('Critico', item.crit),
      createSimpleStat('Mult', item.multiplicador),
      createSimpleStat('Alcance', alcanceExibicaoItem(item))
    ].filter(Boolean);
    const statRow = statItems.map((stat, index) =>
      `${index > 0 ? '<span class="stat-bullet" aria-hidden="true">•</span>' : ''}${stat}`
    ).join('');

    bodyContent += `
      <div class="item-data-row">
        <span class="purple-label">Dano Base:</span>
        <span class="white-val bold">${baseDamage || '-'}${baseTypes ? ` (${baseTypes})` : ''}</span>
      </div>
      ${(item.moreDmgList || []).map(extra => `
        <div class="item-data-row">
          <span class="purple-label">Adicional:</span>
          <span class="white-val bold">${extra.dano}${extra.types?.length ? ` (${extra.types.join(', ')})` : ''}</span>
        </div>
      `).join('')}
      <div class="item-stats-row" style="margin-bottom:0;">${statRow}</div>
      <div style="margin-bottom:0;">${empHTML}</div>
      ${item.caracteristicas?.length ? `<div class="item-data-row item-caracteristicas" style="margin-top:4px;"><span class="purple-label">Carac.:</span> <span class="white-val bold">${item.caracteristicas.join(', ')}</span></div>` : ''}
    `;
  } else if (item.type === 'Proteção' || item.type === 'protecao') {
    bodyContent += `
       <div class="item-stats-row">
          ${defesaDerivadaItem(item) !== null ? createSimpleStat('Defesa', defesaDerivadaItem(item)) : ''}
          ${item.minStrength ? createSimpleStat('Mín. FOR', item.minStrength) : ''}
          ${item.minReqAttrs && item.minReqAttrs.length ? createSimpleStat('Requisitos', item.minReqAttrs.join(', ')) : ''}
       </div>
    `;
  }

  // 2. BÔNUS GERAIS E EFEITOS MÁGICOS
  let bonusHTML = '';

  // Grupo Ofensivo
  let attributeGroup = '';
  // Mostra qual atributo está sendo usado, se houver
  if (item.attackAttribute && item.attackAttribute !== 'Nenhum') attributeGroup += createSimpleStat('Attr Acerto', item.attackAttribute.substring(0, 3));
  if (item.damageAttribute && item.damageAttribute !== 'Nenhum') attributeGroup += createSimpleStat('Attr Dano', item.damageAttribute.substring(0, 3));

  let bonusGroup = createSimpleStat('Bônus de acerto', item.acertoBonus || item.attackBonus);
  bonusGroup += createSimpleStat('Bônus de dano', item.damageBonus);
  bonusGroup += createSimpleStat('Bônus de crítico', item.criticalBonus
    ? `${item.criticalBonus}${item.criticalBonusSomente20 ? ' (20 natural)' : ''}` : '');
  bonusGroup += createSimpleStat('Armadura base', item.armaduraBase || (item.requerArmaduraBase ? `escolher: ${item.armaduraBaseTipo || 'armadura'}` : ''));
  bonusGroup += createSimpleStat('Arma base', item.armaBase || (item.requerArmaBase ? `escolher: ${item.armaBaseTipo || 'arma'}` : ''));
  bonusGroup += createSimpleStat('Sintonização', item.attunement);
  // Grupo Defensivo
  let defenseGroup = '';
  defenseGroup += createSimpleStat('Bônus de CA', item.defenseBonus
    ? `${item.defenseBonus}${item.defenseBonusCondicao ? ` (${item.defenseBonusCondicao})` : ''}` : '');
  defenseGroup += createSimpleStat('Bônus de resistência', item.saveBonus);
  defenseGroup += createSimpleStat('Tipo Defesa', item.defenseType);

  // 3. GRUPO PERÍCIAS
  let skillGroup = '';
  const disList = Array.isArray(item.disadvantageSkill) ? item.disadvantageSkill : (item.disadvantageSkill ? [item.disadvantageSkill] : []);
  const advList = Array.isArray(item.advantageSkill) ? item.advantageSkill : (item.advantageSkill ? [item.advantageSkill] : []);

  skillGroup += createBadgeRow('Desvantagem', disList);
  skillGroup += createBadgeRow('Vantagem', advList);

  if (attributeGroup || bonusGroup || defenseGroup || skillGroup) {
    bonusHTML += `<hr class="card-divider"><div class="attr-grid">`;
    if (attributeGroup) bonusHTML += `<div class="attr-row">${attributeGroup}</div>`;
    if (bonusGroup) bonusHTML += `<div class="attr-row">${bonusGroup}</div>`;
    if (defenseGroup) bonusHTML += `<div class="attr-row">${defenseGroup}</div>`;
    if (skillGroup) bonusHTML += `<div class="attr-row">${skillGroup}</div>`;
    bonusHTML += `</div><hr class="card-divider">`;
  }

  const avisosItem = [];
  if (item.type === 'Arma' && !item.damage && !item.semDanoProprio) {
    avisosItem.push(item.requerArmaBase && !item.armaBase
      ? 'Sem arma base escolhida: edite o item e escolha a arma base para herdar dado, tipo e alcance.'
      : 'Sem dado de dano definido: edite o item e preencha o dano ou marque sem dano próprio.');
  }
  if (item.type === 'Arma' && itemEhDistancia(item) && !String(item.alcance || '').trim()) {
    avisosItem.push('Alcance não definido para arma a distância: edite o item e preencha o alcance.');
  }
  if (itemSintonizacaoExcedente(item)) {
    avisosItem.push(`Sintonização acima do limite de ${LIMITE_SINTONIZADOS}: o efeito mágico e os bônus deste item estão inativos. Dessintonize outro item para este voltar a valer.`);
  } else if (itemRequerSintonizacao(item) && !itemEfeitoAtivo(item)) {
    avisosItem.push('Não sintonizado: o efeito mágico e os bônus deste item estão inativos.');
  }
  if (item.requerArmaduraBase && !item.armaduraBase && defesaDerivadaItem(item) === null) {
    avisosItem.push('Sem armadura base escolhida: edite o item e escolha a base para herdar CA, tipo, teto de Destreza, furtividade e força mínima.');
  }
  const sintonizacaoHtml = itemRequerSintonizacao(item) ? `
    <label class="item-sintonizado-check" style="display:flex;gap:6px;align-items:center;margin:6px 0;">
      <input type="checkbox" class="item-sintonizado-checkbox" data-id="${item.id}" ${item.sintonizado ? 'checked' : ''} />
      <span>Sintonizado (${contarSintonizados(state.inventory)}/${LIMITE_SINTONIZADOS})</span>
    </label>` : '';
  const avisosHtml = avisosItem.length
    ? `<div class="item-avisos" role="alert" style="color:#ffb74d;font-size:12px;margin:6px 0;">${avisosItem.map(aviso => `<div>${escapeHtml(aviso)}</div>`).join('')}</div>`
    : '';

  const precoPesoHtml = (item.price || item.weight) ? `<div class="item-price-weight">${item.price ? `<span><strong>◈ Preço:</strong> ${escapeHtml(item.price)}</span>` : ''}${item.weight ? `<span><strong>◈ Peso:</strong> ${escapeHtml(String(item.weight).replace(/\s*kg$/i, ''))} kg</span>` : ''}</div>` : '';
  const descHtml = (item.description || precoPesoHtml) ? `<div class="item-description item-description-text">${formatRichDescription(item.description)}${precoPesoHtml}</div>` : '';

  return `
    <div class="card item-card ${item.expanded ? 'expanded' : ''}" data-id="${item.id}">
      <div class="card-header card-header-compact item-card-header">
        <div class="card-toggle item-title-group">
          <span class="caret item-expand-btn" aria-hidden="true">${renderItemImage(item, 'card-caret-icon')}<span class="chevron">${caretSymbol}</span></span>
          <div class="card-title-group">
            <div class="card-title-row item-title-row">
              <div class="card-title spell-title item-title">${escapeHtml(itemName)}</div>
              ${rightSideHtml}
            </div>
            ${subTitle ? `<div class="card-sub item-subtitle">${subTitle}</div>` : ''}
          </div>
        </div>

        <div class="card-actions item-actions">
          ${favoriteButtonHtml(item, 'inventory')}
          <label class="card-state header-equip item-action-btn equipped ${item.equip ? 'active' : ''}" title="${item.equip ? 'Remover do equipamento' : 'Equipar item'}" aria-label="${item.equip ? 'Remover do equipamento' : 'Equipar item'}">
            <input class="item-equip-checkbox" type="checkbox" data-id="${item.id}" ${checked}/>
            <span class="card-state-label" aria-hidden="true">${item.equip ? '✓' : '+'}</span>
          </label>
        </div>
      </div>
      
      <div class="card-body item-card-body" style="${item.expanded ? '' : 'display:none;'}">
        <div class="item-card-layout">
          <div class="item-card-details">${bodyContent}</div>
          <div class="item-card-art">${renderItemImage(item, 'item-card-art-image')}</div>
        </div>
        ${bonusHTML}
        ${sintonizacaoHtml}
        ${avisosHtml}
        ${descHtml}
        <div class="item-actions-footer item-card-footer">
          <button type="button" class="remover-item" data-id="${item.id}">Remover</button>
          <button type="button" class="editar-item" data-id="${item.id}">Editar</button>
        </div>
      </div>
    </div>
  `;
}


/* ---------------- INVENTÁRIO (CORRIGIDO: NÃO FOCA SE ESTIVER VAZIO) ---------------- */
function renderInventory() {
  const inputAntigo = document.getElementById('filterItens');
  // Pega o valor antes de destruir o HTML
  const termo = (inputAntigo?.value || '').toLowerCase();

  if (!Array.isArray(state.inventory)) state.inventory = [];

  // 1. Filtra itens
  const itensFiltrados = state.inventory.filter(i => {
    if (!i || typeof i !== 'object') return false;
    const text = `${i.name || i.title || i.nome || ''} ${i.description || ''} ${i.type || ''}`.toLowerCase();
    return text.includes(termo) && matchesQuickListFilters(i, 'inventory');
  });

  // 2. Separa em Grupos
  const armas = sortOrganizedList(itensFiltrados.filter(i => i.type === 'Arma'), 'inventory');
  const armaduras = sortOrganizedList(itensFiltrados.filter(i => i.type === 'Proteção' || i.type === 'protecao'), 'inventory');
  const gerais = sortOrganizedList(itensFiltrados.filter(i => i.type !== 'Arma' && i.type !== 'Proteção' && i.type !== 'protecao'), 'inventory');

  // Se tem texto, expande. Se não, recolhe.
  const forceExpand = termo.length > 0;

  // 3. Monta o HTML
  let listaHTML = '';
  if (armas.length > 0) listaHTML += renderItemGroup('Armas', armas, 'inv-armas', forceExpand, false);
  if (armaduras.length > 0) listaHTML += renderItemGroup('Armaduras & Proteção', armaduras, 'inv-armaduras', forceExpand, false);
  if (gerais.length > 0) listaHTML += renderItemGroup('Itens Gerais', gerais, 'inv-gerais', forceExpand, false);

  if (!listaHTML) {
    listaHTML = state.inventory.length === 0
      ? `<div class="empty-tip inventory-empty-state"><strong>Seu inventário está vazio</strong><span>Use o botão + para adicionar itens.</span></div>`
      : `<div class="empty-tip">Nenhum item encontrado.</div>`;
  }

  const html = `
        ${renderListToolbar(
          'inventory',
          'filterItens',
          'Pesquisar itens...',
          termo,
          '<button id="botAddItem" class="list-toolbar-add" title="Adicionar item" aria-label="Adicionar item">+</button>'
        )}
        <div style="display: flex; justify-content: center; width: 100%; margin-bottom: 12px; margin-top: -4px;">
            ${getHeaderDiceHtml('Dados Puros')}
        </div>
        <div class="inventory-list-wrapper">
            ${listaHTML}
        </div>
    `;

  conteudoEl.innerHTML = html;

  document.getElementById('botAddItem')?.addEventListener('click', () => openItemCatalogOverlay());
  bindOrganizationControls('inventory', renderInventory);
  bindListToolbar('inventory', renderInventory);

  bindInventoryCardEvents();
  bindInventorySectionEvents();
  bindFavoriteButtons();
  aplicarEnterNosInputs(conteudoEl);
  bindHeaderDiceEvents();

  // --- CORREÇÃO DO FOCO AUTOMÁTICO ---
  const inputFiltro = document.getElementById('filterItens');
  if (inputFiltro) {
    // Só foca se houver texto digitado (usuário pesquisando)
    // Se estiver vazio (mudança de aba), não foca.
    if (inputFiltro.value.length > 0) {
      inputFiltro.focus();
      const len = inputFiltro.value.length;
      inputFiltro.setSelectionRange(len, len);
    }
    inputFiltro.oninput = renderInventory;
  }
}


function setInventoryItemEquipped(item, isEquipped) {
  if (!item) return;
  window.travarTelaParaClique();

  if (isEquipped && (item.type === 'Proteção' || item.type === 'protecao')) {
    const isShield = item.tipoItem?.toLowerCase() === 'escudo' || item.proficiency?.toLowerCase() === 'escudo';
    (state.inventory || []).forEach(other => {
      if (String(other.id) === String(item.id) || (other.type !== 'Proteção' && other.type !== 'protecao')) return;
      const otherIsShield = other.tipoItem?.toLowerCase() === 'escudo' || other.proficiency?.toLowerCase() === 'escudo';
      if (isShield === otherIsShield) {
        other.equip = false;
        const otherCheckbox = document.querySelector(`.item-equip-checkbox[data-id="${other.id}"]`);
        if (otherCheckbox) otherCheckbox.checked = false;
      }
    });
  }

  item.equip = isEquipped;
  if (isEquipped && itemRequerSintonizacao(item) && !itemEfeitoAtivo(item)
      && typeof exibirAvisoTemporario === 'function') {
    exibirAvisoTemporario(`${item.name || 'Item'} equipado sem sintonização: bônus e efeito mágico inativos até sintonizar (limite ${LIMITE_SINTONIZADOS}).`);
  }
  saveStateToServer();
  if (state.activeTab === 'Inventário') renderInventory();
  if (state.activeTab === 'Combate') renderCombat();
  if (typeof atualizarAC === 'function') atualizarAC();
  if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
}


/* Rolagem unica de item: acerto com bonus de acerto, dano com bonus
   de dano, dados dobrados no critico (fixos nao dobram) e bonus de
   critico somado depois, sem dobrar. Sem dado de dano, avisa em vez
   de inventar 1d4. */
function rolarItemInventario(item, vantagem = 0, desvantagem = 0, opcoesDisJaIncluiAutomatica = false) {
  if (!item) return;
  const margemCritico = parseInt(String(item.crit || '20').match(/\d+/)?.[0], 10) || 20;
  const temAtributoDefinido = item.attackAttribute && item.attackAttribute !== 'Nenhum';
  let attackRes = null;
  let dadoNatural = null;
  if (item.type === 'Arma' || temAtributoDefinido) {
    const { modAttr, profBonus, itemBonus, attrUsed } = getItemAttackValues(item);
    const totalBonus = modAttr + profBonus + itemBonus;
    attackRes = rollDiceWithAdvantage(`1d20 + ${totalBonus}`, vantagem,
      desvantagem + (opcoesDisJaIncluiAutomatica ? 0 : desvantagemAutomatica('ataque').qtd));
    dadoNatural = attackRes.total - totalBonus;
    attackRes.dado = dadoNatural;
    attackRes.isCrit = dadoNatural >= margemCritico;
    attackRes.isFumble = dadoNatural === 1;
    const partes = [attackRes.detail];
    if (modAttr !== 0) partes.push(`${modAttr} (${(attrUsed || 'Força').substring(0, 3)})`);
    if (profBonus !== 0) partes.push(`${profBonus} (Prof)`);
    else if (item.type === 'Arma') partes.push('sem proficiência (sem bônus)');
    const autoDis = desvantagemAutomatica('ataque');
    if (autoDis.qtd) partes.push(`desvantagem: ${autoDis.motivos.join(', ')}`);
    if (itemBonus !== 0) partes.push(`${itemBonus} (Bônus de acerto)`);
    attackRes.detail = partes.join(' + ');
  }

  let damageRes = null;
  const expressaoDano = getItemDamageDetails(item).expression;
  const semDano = !expressaoDano || expressaoDano === '-' || expressaoDano === '0';
  if (!semDano) {
    let expressao = expressaoDano;
    let multiplicador = 1;
    if (attackRes?.isCrit) {
      const partesMult = String(item.multiplicador || '2').split('+');
      multiplicador = parseInt(partesMult[0], 10) || 2;
      expressao = multiplyDiceExpression(expressaoDano, multiplicador);
      const extraMult = partesMult.length > 1 ? (parseInt(partesMult[1], 10) || 0) : 0;
      if (extraMult) expressao += `+${extraMult}`;
    }
    damageRes = rollDiceExpression(expressao);
    damageRes.isCrit = false;
    damageRes.label = 'DANO';
    damageRes.detail = formatItemDamageRollDetail(damageRes, item, multiplicador);
    damageRes = aplicarBonusCriticoItem(damageRes, item, dadoNatural, !!attackRes?.isCrit);
  } else if (attackRes?.isCrit) {
    damageRes = aplicarBonusCriticoItem(null, item, dadoNatural, true);
  }

  if (!damageRes && item.type === 'Arma' && !item.semDanoProprio) {
    const msg = `${item.name || 'Arma'} sem dado de dano definido. Edite o item e preencha o dano${item.requerArmaBase ? ' escolhendo a arma base' : ''}.`;
    if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(msg); else alert(msg);
  }
  if (attackRes || damageRes) showCombatResults(item.name, attackRes, damageRes);
}
window.rolarItemInventario = rolarItemInventario;

/* =============================================================
   CORREÇÃO 1: "2 Mãos" Blindado (Funciona em múltiplos itens)
   Substitua a função bindInventoryCardEvents inteira:
============================================================= */
function bindInventoryCardEvents() {
  const findItemById = (rawId) => state.inventory.find(x => String(x.id) === String(rawId));

  // ITERAÇÃO DOS CARDS DE ITEM
  document.querySelectorAll('.item-card').forEach(card => {
    const rawId = card.getAttribute('data-id');

    // A. EXPANDIR/RECOLHER
    const header = card.querySelector('.card-header');
    if (header) {
      header.onclick = (ev) => {
        // Lista de coisas que NÃO devem disparar o expandir
        if (ev.target.closest('.header-equip') ||
          ev.target.closest('.favorite-toggle') ||
          ev.target.closest('.item-actions-footer') ||
          ev.target.closest('.dice-img') ||
          ev.target.closest('.spell-damage') ||
          ev.target.closest('.versatile-check-inline') ||
          ev.target.closest('input') ||
          ev.target.tagName === 'INPUT') {
          return;
        }

        const it = state.inventory.find(x => String(x.id) === String(rawId));
        if (!it) return;

        it.expanded = !it.expanded;

        // Atualiza DOM localmente
        const body = card.querySelector('.card-body');
        const caret = card.querySelector('.caret');

        if (it.expanded) {
          body.style.display = 'block';
          if (caret) (caret.querySelector('.chevron') || caret).textContent = '▾';
          card.classList.add('expanded');
        } else {
          body.style.display = 'none';
          if (caret) (caret.querySelector('.chevron') || caret).textContent = '▸';
          card.classList.remove('expanded');
        }

        rememberExpanded('inventory', rawId, it.expanded);
      };
    }

    // B. EVENTO HIBRIDO (ITEM): clique rola pela funcao unica e
    // clique direito/segurar abre vantagem/desvantagem nela.
    const diceImg = card.querySelector('.dice-img');
    if (diceImg) {
      diceImg.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const item = state.inventory.find(i => String(i.id) === String(rawId));
        if (item) rolarItemInventario(item);
      });
      if (typeof window.addLongPressListener === 'function') {
        window.addLongPressListener(diceImg, (e) => {
          const item = state.inventory.find(i => String(i.id) === String(rawId));
          if (!item) return;
          window.abrirMenuRolagem(e, item.name, '1d20', null,
            (adv, dis) => rolarItemInventario(item, adv, dis, true));
        });
      }
    }
  });

  document.querySelectorAll('.item-sintonizado-checkbox').forEach(ch => {
    ch.addEventListener('click', ev => ev.stopPropagation());
    ch.onchange = (ev) => {
      const item = findItemById(ev.target.getAttribute('data-id'));
      if (!item) return;
      if (ev.target.checked && contarSintonizados(state.inventory) >= LIMITE_SINTONIZADOS
          && item.sintonizado !== true) {
        ev.target.checked = false;
        const msg = `Limite de ${LIMITE_SINTONIZADOS} itens sintonizados atingido. Dessintonize outro item antes.`;
        if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(msg); else alert(msg);
        return;
      }
      item.sintonizado = ev.target.checked;
      saveStateToServer();
      if (state.activeTab === 'Inventário') renderInventory();
      if (state.activeTab === 'Combate') renderCombat();
      if (typeof atualizarAC === 'function') atualizarAC();
      if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
      window.dispatchEvent(new CustomEvent('sheet-updated'));
    };
  });

  // --- 2. CHECKBOX EQUIPAR ---
  document.querySelectorAll('.item-equip-checkbox').forEach(ch => {
    ch.onchange = (ev) => {
      const rawId = ev.target.getAttribute('data-id');
      const item = findItemById(rawId);
      setInventoryItemEquipped(item, ev.target.checked);
    };
  });

  // --- 3. ALTERNAR 2 MÃOS (CORREÇÃO DE MÚLTIPLOS CLIQUES) ---
  document.querySelectorAll('.toggle-versatile').forEach(ch => {
    ch.onchange = (ev) => {
      window.travarTelaParaClique();
      const rawId = ev.target.getAttribute('data-id');
      const item = findItemById(rawId);

      if (item) {
        // A. Ativa ESCUDO GLOBAL imediatamente
        // Isso impede que o socket.io redesenhe a tela se chegar algo do servidor agora
        window.isUserInteracting = true;

        // B. Atualiza a memória local
        item.useTwoHands = ev.target.checked;

        // C. Atualiza o visual do Dano (DOM) instantaneamente
        const card = ev.target.closest('.item-card');
        const damageSpan = card.querySelector('.spell-damage span');
        const valueSpanBody = card.querySelector('.item-data-row .white-val.bold');

        let baseDamage = item.damage;
        if (item.useTwoHands && item.damage2Hands) {
          baseDamage = item.damage2Hands;
        }

        let dmgParts = [baseDamage];
        if (item.moreDmgList) {
          item.moreDmgList.forEach(m => { if (m.dano) dmgParts.push(m.dano); });
        }
        const finalDisplay = dmgParts.join(' + ') || '-';

        if (damageSpan) damageSpan.textContent = finalDisplay;
        if (valueSpanBody) valueSpanBody.textContent = finalDisplay;

        // D. DEBOUNCE GLOBAL: Só salva quando você parar de clicar em TUDO
        if (window.globalSaveTimer) clearTimeout(window.globalSaveTimer);

        window.globalSaveTimer = setTimeout(() => {
          console.log("Salvando alterações acumuladas do inventário...");
          saveStateToServer();

          // Só abaixa o escudo um pouco depois de salvar
          setTimeout(() => { window.isUserInteracting = false; }, 500);
        }, 800); // 0.8s de espera
      }
    };
  });

  // --- 4. REMOVER ITEM ---
  document.querySelectorAll('.remover-item').forEach(el => {
    el.onclick = (ev) => {
      ev.preventDefault();
      const rawId = el.getAttribute('data-id');

      // Remove do state
      state.inventory = state.inventory.filter(i => String(i.id) !== String(rawId));
      saveStateToServer();

      // Animação visual de remoção
      const card = el.closest('.item-card');
      if (card) {
        card.style.transition = "all 0.3s ease";
        card.style.opacity = "0";
        card.style.height = "0";
        card.style.margin = "0";
        card.style.padding = "0";
        setTimeout(() => card.remove(), 300);
      }

      if (typeof atualizarAC === 'function') atualizarAC();
    };
  });

  document.querySelectorAll('.editar-item').forEach(el => {
    el.onclick = (ev) => {
      ev.preventDefault();
      const rawId = el.getAttribute('data-id');
      const item = findItemById(rawId);
      if (item) openItemModal(item);
    };
  });
}
function bindInventorySectionEvents() {
  document.querySelectorAll('.toggle-inv-header').forEach(header => {
    header.addEventListener('click', (e) => {
      e.preventDefault();

      const key = header.getAttribute('data-key');
      state.collapsedSections[key] = !state.collapsedSections[key];
      saveLocalUiState();

      // REMOVIDO: saveStateToServer(); <-- NÃO SALVAR NO SERVER
      // A função mesclarEstadoVisual já cuida de manter isso salvo localmente quando atualiza

      // Atualiza DOM direto para não perder foco/scroll
      const contentDiv = header.nextElementSibling;
      const arrowSpan = header.querySelector('span');

      if (contentDiv) {
        if (contentDiv.style.display === 'none') {
          contentDiv.style.display = 'block';
          if (arrowSpan) arrowSpan.textContent = '▾';
        } else {
          contentDiv.style.display = 'none';
          if (arrowSpan) arrowSpan.textContent = '▸';
        }
      }
    });
  });
}

/* ---------------- COMBATE (CORRIGIDO: NÃO FOCA SE ESTIVER VAZIO) ---------------- */
function renderCombat() {
  const inputAntigo = document.getElementById('filterCombat');
  const termo = (inputAntigo?.value || '').toLowerCase();

  // 1. Filtra apenas equipamento equipado e conteúdo pronto para usar.
  const equipados = (state.inventory || []).filter(i =>
    i.equip &&
    (i.name + (i.description || "")).toLowerCase().includes(termo) &&
    matchesQuickListFilters(i, 'combat')
  );
  const habilidadesProntas = sortOrganizedList(
    (state.abilities || []).filter(ability =>
      ability.active &&
      `${ability.title} ${ability.description || ''}`.toLowerCase().includes(termo) &&
      matchesQuickListFilters(ability, 'combat')
    ),
    'abilities'
  );
  const magiasProntas = sortOrganizedList(
    (state.spells || []).filter(spell =>
      magiaDisponivelParaConjurar(spell) &&
      `${spell.name} ${spell.description || ''}`.toLowerCase().includes(termo) &&
      matchesQuickListFilters(spell, 'combat')
    ),
    'prepared'
  );

  // 2. Agrupa
  const armas = sortOrganizedList(equipados.filter(i => i.type === 'Arma'), 'combat');
  const defesas = sortOrganizedList(equipados.filter(i => i.type === 'Proteção' || i.type === 'protecao'), 'combat');
  const outros = sortOrganizedList(equipados.filter(i => i.type !== 'Arma' && i.type !== 'Proteção' && i.type !== 'protecao'), 'combat');

  // 3. Monta HTML
  let listaHTML = '';

  // Expande se estiver buscando
  const forceExpand = termo.length > 0;

  if (armas.length > 0) listaHTML += renderItemGroup('Ataques Disponíveis', armas, 'cmb-ataques', forceExpand, false);
  if (defesas.length > 0) listaHTML += renderItemGroup('Equipamento Defensivo', defesas, 'cmb-defesa', forceExpand, false);
  if (outros.length > 0) listaHTML += renderItemGroup('Acessórios & Outros', outros, 'cmb-outros', forceExpand, false);

  const filtrosRapido = getQuickListFilters('combat');
  const categoriasRapido = ['weapons', 'defenses', 'accessories', 'abilities', 'spells']
    .filter(key => filtrosRapido[key]);
  const mostraEquipamento = !categoriasRapido.length
    || categoriasRapido.some(key => ['weapons', 'defenses', 'accessories'].includes(key));
  if (!equipados.length && mostraEquipamento) {
    listaHTML += `<div class="quick-empty">
      <span class="quick-empty-icon" aria-hidden="true">⚔</span>
      <div><strong>Nenhum equipamento pronto</strong><p>Equipe armas e armaduras no inventário para vê-las aqui.</p></div>
      <button type="button" class="btn-add" id="quickOpenInventory">Abrir inventário</button>
    </div>`;
  }
  if (habilidadesProntas.length) {
    listaHTML += renderAbilitySection('Habilidades ativas', habilidadesProntas, 'quick-active-abilities', termo.length > 0, false);
  }
  if (magiasProntas.length) {
    listaHTML += `<div class="quick-ready-spells"><div class="quick-ready-title">Magias prontas para conjurar</div>${renderSpellLevelGroups(magiasProntas, 'prepared')}</div>`;
  }

  const html = `
        <div class="list-main-controls">
        </div>
        ${renderListToolbar('combat', 'filterCombat', 'Pesquisar no rápido...', termo)}
        <div style="display: flex; justify-content: center; width: 100%; margin-bottom: 12px; margin-top: -4px;">
            ${getHeaderDiceHtml('Dados Puros')}
        </div>
        <div class="inventory-list-wrapper">
            ${listaHTML}
        </div>
    `;

  conteudoEl.innerHTML = html;
  document.getElementById('quickOpenInventory')?.addEventListener('click', () => setActiveTab('Inventário'));
  bindOrganizationControls('combat', renderCombat);
  bindListToolbar('combat', renderCombat);

  bindInventoryCardEvents();
  bindInventorySectionEvents();
  bindAbilityEvents();
  bindAbilitySectionEvents();
  bindSpellEvents();
  bindSpellLevelHeaders();
  conteudoEl.querySelectorAll('.hab-activate').forEach(check => {
    check.addEventListener('change', () => renderCombat());
  });
  bindHeaderDiceEvents();

  // --- CORREÇÃO DO FOCO AUTOMÁTICO ---
  const inputFiltro = document.getElementById('filterCombat');
  if (inputFiltro) {
    // Só foca se o usuário já estiver digitando algo
    if (inputFiltro.value.length > 0) {
      inputFiltro.focus();
      const len = inputFiltro.value.length;
      inputFiltro.setSelectionRange(len, len);
    }
    inputFiltro.oninput = renderCombat;
  }
}

/* ---------------- MODAL UNIFICADO (Item, Arma, Armadura) ---------------- */

const PROFICIENCIAS_ARMA = ['Armas Simples', 'Armas Marciais', 'Armas de Fogo'];
const TIPOS_ARMA = ['Corpo a Corpo', 'A Distancia', 'Misto'];
const EMPUNHADURAS = ['Uma mao', 'Duas Maos', 'Versátil'];
const CARACTERISTICAS_ARMA = ['Agil', 'Alcance', 'Arremesso', 'Acuidade', 'Automática', 'Distância', 'Especial', 'Leve', 'Munição', 'Pesada', 'Recarga', 'Montaria', 'Rede', 'Versátil'];
const TIPOS_DANO = ['Contundente', 'Cortante', 'Perfurante', 'Ácido', 'Elétrico', 'Gélido', 'Ígneo', 'Trovejante', 'Energético', 'Necrótico', 'Psíquico', 'Radiante', 'Venenoso'];

const PROFICIENCIAS_ARMADURA = ['Leve', 'Media', 'Pesada'];
const TIPOS_ARMADURA = ['Armadura', 'Escudo'];
const ATRIBUTOS_DND = ['Força', 'Destreza', 'Constituição', 'Inteligência', 'Sabedoria', 'Carisma'];
const PERICIAS_LISTA = [
  'Furtividade', 'Acrobacia', 'Prestidigitação',
  'Atuação', 'Enganação', 'Intimidação', 'Persuasão',
  'Atletismo',
  'Arcanismo', 'História', 'Investigação', 'Natureza', 'Religião',
  'Adestrar Animais', 'Intuição', 'Medicina', 'Percepção', 'Sobrevivência'
];


/* ---------------- MODAL UNIFICADO (COM CORREÇÃO DE ATRIBUTO PADRÃO) ---------------- */
function openItemModal(existingItem = null) {
  const existingOverlay = document.querySelector('.spell-modal-overlay');
  if (existingOverlay) existingOverlay.remove();

  let currentTab = 'Item';
  // Modelo do catalogo (Personalizar ou arma generica) nao esta no
  // inventario: salva como item novo, nao como edicao perdida.
  const itemNoInventario = existingItem
    ? state.inventory.find(item => String(item.id) === String(existingItem.id))
    : null;
  const isEditMode = !!itemNoInventario;
  const ehModeloCatalogo = !!existingItem && !itemNoInventario;

  if (existingItem) {
    if (existingItem.type === 'Arma') currentTab = 'Arma';
    else if (existingItem.type === 'Proteção') currentTab = 'Armadura';
    else currentTab = 'Item';
  }

  const modal = document.createElement('div');
  modal.className = 'spell-modal-overlay item-editor-prototype';
  modal.style.zIndex = '11000';

  const pre = existingItem || {};

  // --- CORREÇÃO: Padrão agora é 'Nenhum' para itens gerais ---
  let defaultAttackAttr = pre.attackAttribute || 'Nenhum';
  let defaultDamageAttr = pre.damageAttribute || 'Nenhum';
  const bonusEditor = valor => valor !== undefined && valor !== null && valor !== ''
    ? (parseInt(valor, 10) || 0) : '';
  const defaultAttackBonus = bonusEditor(pre.attackBonus);
  const defaultDamageBonus = bonusEditor(pre.damageBonus);
  const defaultCriticalBonus = pre.criticalBonus || '';
  const requerSintonizacaoPre = itemRequerSintonizacao(pre);
  const armasBaseCatalogo = itensCatalogoVisiveis()
    .filter(item => item.category === 'Armas' && item.type === 'Arma' && item.damage)
    .map(item => item.name);
  const armadurasBaseCatalogo = itensCatalogoVisiveis()
    .filter(item => item.category === 'Armaduras' && item.defense
      && (pre.tipoItem ? item.tipoItem === pre.tipoItem : true)
      && (!pre.armaduraBaseCategorias?.length || pre.armaduraBaseCategorias.includes(item.proficiency))
      && !(pre.armaduraBaseExclui || []).includes(item.name))
    .map(item => item.name);

  // Colocamos 'Nenhum' no início da lista
  const ATTR_OPTIONS = ['Nenhum', 'Força', 'Destreza', 'Constituição', 'Inteligência', 'Sabedoria', 'Carisma'];
  const renderAttrOptions = (selected) => ATTR_OPTIONS.map(a => `<option value="${a}" ${a === selected ? 'selected' : ''}>${a}</option>`).join('');

  let headerContentHTML = '';
  if (isEditMode) {
    headerContentHTML = `<h2 class="modal-title">Editar ${currentTab}</h2>`;
  } else if (ehModeloCatalogo) {
    headerContentHTML = `<h2 class="modal-title">Adicionar ${currentTab} do catálogo</h2>`;
  } else {
    headerContentHTML = `
        <div class="modal-tabs-header">
           <button class="modal-tab-btn" data-tab="Item">Item</button>
           <button class="modal-tab-btn" data-tab="Arma">Arma</button>
           <button class="modal-tab-btn" data-tab="Armadura">Armadura</button>
        </div>
      `;
  }

  modal.innerHTML = `
    <div class="spell-modal item-editor-modal" style="width:920px; max-width:calc(100% - 40px);">
      <div class="modal-header" style="align-items:center; border-bottom:none; padding-bottom:0;">
        ${headerContentHTML}
        <div class="modal-header-actions">
          <button id="btnListaPadrao" class="btn-preset-list">Lista Padrão de Itens</button>
          <button class="modal-close btn-modal-close" aria-label="Fechar">✕</button>
        </div>
      </div>
      <div id="modal-content-body" class="modal-body" style="display:block; padding-top:12px;"></div>
      <div class="modal-actions" style="display:flex;gap:8px;justify-content:flex-end;padding:12px;">
        <button class="btn-add btn-save-item">${isEditMode ? 'Salvar' : 'Adicionar'}</button>
        <button class="btn-add btn-cancel">Cancelar</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  const btnLista = modal.querySelector('#btnListaPadrao');
  if (btnLista) {
    btnLista.addEventListener('click', (ev) => {
      ev.preventDefault(); modal.remove(); checkScrollLock(); openItemCatalogOverlay();
    });
  }
  checkScrollLock();

  const contentBody = modal.querySelector('#modal-content-body');
  const btns = modal.querySelectorAll('.modal-tab-btn');

  const renderPericiaMulti = (id, selectedList) => `
      <div id="${id}" class="multi-select-field" style="margin-top:0;">
         <div class="display"><span>${selectedList.length ? selectedList.join(', ') : 'Selecione...'}</span> <span style="color:#9c27b0;">▾</span></div>
         <div class="panel" style="display:none; position:absolute; z-index:12000; width:100%;">
            ${PERICIAS_LISTA.map(p => `
               <label style="display:block;padding:6px;cursor:pointer;">
                  <input type="checkbox" value="${p}" ${selectedList.includes(p) ? 'checked' : ''} /> ${p}
               </label>
            `).join('')}
         </div>
      </div>
   `;

  function renderBody(tab) {
    currentTab = tab;
    if (btns.length > 0) btns.forEach(b => b.classList.toggle('active', b.getAttribute('data-tab') === tab));

    // --- CORREÇÃO: Se mudar para ARMA e for novo, sugere Força. Se for ITEM, sugere Nenhum. ---
    if (!existingItem) {
      if (tab === 'Arma') {
        defaultAttackAttr = 'Força';
        defaultDamageAttr = 'Força';
      } else if (tab === 'Item') {
        defaultAttackAttr = 'Nenhum';
        defaultDamageAttr = 'Nenhum';
      }
    }

    const descBruta = pre.description || '';
    if (!pre.price) { const m = descBruta.match(/◈ Preço(?: Sugerido)?:<\/strong>\s*([^<]+)/) || descBruta.match(/<strong>Custo:<\/strong>\s*([^<]+)/); if (m) pre.price = m[1].trim(); }
    if (!pre.weight) { const m = descBruta.match(/◈ Peso:<\/strong>\s*([^<]+)/); if (m) pre.weight = m[1].trim().replace(/\s*kg$/i, ''); }
    const descContent = descBruta.replace(/<li[^>]*>\s*<strong[^>]*>\s*(?:◈\s*)?(?:Preço(?: Sugerido)?|Peso|Custo):<\/strong>[^<]*<\/li>/gi, '');
    const editorHTML = createRichEditorHTML(descContent, 'item-editor-content');
    const imageEditorHTML = `
      <div class="entity-image-editor" data-image-editor="item">
        <img class="entity-image-preview" src="${escapeHtml(getItemImage(pre))}" alt="Prévia do item" />
        <input type="file" accept="image/*" hidden />
      </div>
    `;
    const normalizeCompare = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const matchesValue = (a, b) => normalizeCompare(a) === normalizeCompare(b);
    const renderPills = (id, options, selectedValue) => `
      <div class="pills-container manual-editor-pills" id="${id}">
        ${options.map(option => `<button type="button" class="pill single-select ${matchesValue(option, selectedValue) ? 'active' : ''}" data-val="${escapeHtml(option)}">${escapeHtml(option)}</button>`).join('')}
      </div>
    `;
    const renderPericiaOptions = selected => `
      <option value="">Nenhuma</option>
      ${PERICIAS_LISTA.map(pericia => `<option value="${escapeHtml(pericia)}" ${matchesValue(pericia, selected) ? 'selected' : ''}>${escapeHtml(pericia)}</option>`).join('')}
    `;
    let html = '';

    if (tab === 'Item') {
      const disadv = Array.isArray(pre.disadvantageSkill) ? pre.disadvantageSkill[0] : (pre.disadvantageSkill || '');
      const adv = Array.isArray(pre.advantageSkill) ? pre.advantageSkill[0] : (pre.advantageSkill || '');
      const itemCategories = ['Utensílio Geral', 'Munição', 'Conjunto / Kit', 'Provisão / Consumível', 'Foco Mágico'];
      const itemCategory = pre.itemCategory || 'Utensílio Geral';

      html = `
        <div class="manual-editor-form">
          <div class="manual-editor-card">
            <div class="manual-editor-top-grid">
              <div class="manual-editor-icon">
                ${imageEditorHTML}
                <span class="manual-editor-footer-note">Imagem</span>
              </div>
              <div class="manual-editor-fields">
                <div class="manual-editor-grid" style="grid-template-columns:minmax(0,3fr) minmax(90px,1fr);">
                  <div class="manual-editor-field">
                    <label>Nome do Item <span style="color:#ff5555">*</span></label>
                    <input id="item-name" type="text" value="${escapeHtml(pre.name || '')}" placeholder="Nome do item (Obrigatório)" />
                  </div>
                  <div class="manual-editor-field">
                    <label>Quantidade Padrão</label>
                    <input id="item-quantity" type="number" min="1" value="${escapeHtml(pre.quantity || 1)}" />
                  </div>
                </div>
                <div class="manual-editor-field">
                  <label>Categoria</label>
                  ${renderPills('item-category-pills', itemCategories, itemCategory)}
                </div>
              </div>
            </div>
          </div>

          <div class="manual-editor-card">
            <button type="button" id="item-effects-toggle" class="manual-editor-accordion" aria-expanded="false">
              <span class="manual-editor-accordion-copy">
                <span class="manual-editor-card-title">EFEITOS DE COMBATE &amp; DEFESA (OPCIONAL)</span>
                <small>Clique para expandir caso o item conceda bônus de ataque, dano, CA ou testes</small>
              </span>
              <span id="item-effects-chevron" class="manual-editor-accordion-chevron">▼</span>
            </button>
            <div id="item-effects-body" class="manual-editor-accordion-body" hidden>
              <div class="manual-editor-grid four">
                <div class="manual-editor-field"><label>Atributo Acerto</label><select id="item-attack-attr" class="dark-select">${renderAttrOptions(pre.attackAttribute || defaultAttackAttr)}</select></div>
                <div class="manual-editor-field"><label>Atributo Dano</label><select id="item-damage-attr" class="dark-select">${renderAttrOptions(pre.damageAttribute || defaultDamageAttr)}</select></div>
                <div class="manual-editor-field"><label>Bônus de Acerto</label><input id="item-attack-bonus" type="number" value="${defaultAttackBonus}" placeholder="+1, +2..." /></div>
                <div class="manual-editor-field"><label>Bônus de CA</label><input id="item-defense" type="text" value="${escapeHtml(pre.defenseBonus || '')}" placeholder="Ex: +1" /></div>
              </div>
              <div class="manual-editor-grid four" style="margin-top:12px;">
                <div class="manual-editor-field"><label>Bônus de Dano</label><input id="item-damage-bonus" type="number" value="${defaultDamageBonus}" placeholder="+1, +2..." /></div>
                <div class="manual-editor-field"><label>Bônus de Crítico</label><input id="item-critical-bonus" type="text" value="${escapeHtml(defaultCriticalBonus)}" placeholder="Ex: +7 ou +1d6" /></div>
                <div class="manual-editor-field"><label>Sintonização</label><select id="item-attune" class="dark-select"><option value="Não" ${requerSintonizacaoPre ? '' : 'selected'}>Não</option><option value="Sim" ${requerSintonizacaoPre ? 'selected' : ''}>Sim</option></select></div>
                <div class="manual-editor-field"><label>Sintonizado</label><label style="display:flex;gap:6px;align-items:center;"><input id="item-sintonizado" type="checkbox" ${pre.sintonizado ? 'checked' : ''} /> Personagem sintonizado</label></div>
              </div>
              <div class="manual-editor-grid two" style="margin-top:12px;">
                <div class="manual-editor-field"><label>Condição do Bônus de CA</label><input id="item-defense-condicao" type="text" value="${escapeHtml(pre.defenseBonusCondicao || '')}" placeholder="Ex: sem armadura e sem escudo" /></div>
                <div class="manual-editor-field"><label>Arma Base${pre.armaBaseTipo ? ` (${escapeHtml(pre.armaBaseTipo)})` : ''}</label><input id="item-arma-base" type="text" list="armas-base-lista" value="${escapeHtml(pre.armaBase || '')}" placeholder="Ex: Arco Longo" /></div>
              </div>
              <datalist id="armas-base-lista">${armasBaseCatalogo.map(nome => `<option value="${escapeHtml(nome)}"></option>`).join('')}</datalist>
              <div class="manual-editor-grid three" style="margin-top:12px;">
                <div class="manual-editor-field"><label>Tipo de Dano/Defesa</label><input id="item-dmgtype" type="text" value="${escapeHtml(normalizarTipoDano(pre.damageType))}" placeholder="Ex: 1d4 Ígneo" /></div>
                <div class="manual-editor-field"><label>Desvantagem</label><select id="item-disadvantage" class="dark-select">${renderPericiaOptions(disadv)}</select></div>
                <div class="manual-editor-field"><label>Vantagem</label><select id="item-advantage" class="dark-select">${renderPericiaOptions(adv)}</select></div>
              </div>
              <div class="manual-editor-field" style="margin-top:12px;">
                <label>Tipo de Defesa</label>
                <input id="item-defensetype" type="text" value="${escapeHtml(pre.defenseType || '')}" placeholder="Ex: Mágico, Escudo..." />
              </div>
            </div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">DESCRIÇÃO &amp; VALORES</h3>
            <div class="manual-editor-description">${editorHTML}</div>
            <div class="manual-editor-grid two" style="margin-top:14px;">
              <div class="manual-editor-field"><label>Preço</label><input id="item-price" type="text" value="${escapeHtml(pre.price || '')}" placeholder="Ex: 10 po" /></div>
              <div class="manual-editor-field"><label>Peso (kg)</label><input id="item-weight" type="text" value="${escapeHtml(pre.weight || '')}" placeholder="Ex: 0,5" /></div>
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'Arma') {
      const profSelected = pre.proficiency || 'Armas Simples';
      const tipoSelected = pre.tipoArma || 'Corpo a Corpo';
      const empSelected = pre.empunhadura || 'Uma mao';
      const carSelected = pre.caracteristicas || [];
      const dmgTypesSelected = pre.damageTypes || [];

      html = `
        <div class="manual-editor-form">
          <div class="manual-editor-card">
            <div class="manual-editor-top-grid">
              <div class="manual-editor-icon">
                ${imageEditorHTML}
                <span class="manual-editor-footer-note">Imagem</span>
              </div>
              <div class="manual-editor-fields">
                <div class="manual-editor-field">
                  <label>Nome da Arma <span style="color:#ff5555">*</span></label>
                  <input id="item-name" type="text" value="${escapeHtml(pre.name || '')}" placeholder="Nome da Arma (Obrigatório)" />
                </div>
                <div class="manual-editor-field">
                  <label>Arma Base${pre.armaBaseTipo ? ` (${escapeHtml(pre.armaBaseTipo)})` : ''}</label>
                  <input id="item-arma-base" type="text" list="armas-base-lista" value="${escapeHtml(pre.armaBase || '')}" placeholder="Escolha a arma base para herdar dado, tipo e alcance" />
                  <datalist id="armas-base-lista">${armasBaseCatalogo.map(nome => `<option value="${escapeHtml(nome)}"></option>`).join('')}</datalist>
                </div>
                <div class="manual-editor-grid three">
                  <div class="manual-editor-field"><label>Proficiência</label>${renderPills('prof-pills', PROFICIENCIAS_ARMA, profSelected)}</div>
                  <div class="manual-editor-field"><label>Tipo</label>${renderPills('tipo-pills', TIPOS_ARMA, tipoSelected)}</div>
                  <div class="manual-editor-field"><label>Empunhadura</label>${renderPills('emp-pills', EMPUNHADURAS, empSelected)}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="manual-editor-card">
            <div class="manual-editor-card-title-row">
              <h3 class="manual-editor-card-title">CARACTERÍSTICAS DA ARMA</h3>
              <span class="manual-editor-footer-note">Multi-seleção</span>
            </div>
            <div id="weapon-characteristics" class="manual-editor-chips">
              ${CARACTERISTICAS_ARMA.map(characteristic => `
                <button type="button" class="manual-editor-chip ${carSelected.some(value => matchesValue(value, characteristic)) ? 'active' : ''}" data-prop="${escapeHtml(characteristic)}">${escapeHtml(characteristic)}</button>
              `).join('')}
            </div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">ATRIBUTOS &amp; SINTONIZAÇÃO</h3>
            <div class="manual-editor-grid four">
              <div class="manual-editor-field"><label>Atributo Acerto</label><select id="item-attack-attr" class="dark-select">${renderAttrOptions(defaultAttackAttr)}</select></div>
              <div class="manual-editor-field"><label>Atributo Dano</label><select id="item-damage-attr" class="dark-select">${renderAttrOptions(defaultDamageAttr)}</select></div>
              <div class="manual-editor-field"><label>Bônus de Acerto</label><input id="item-attack-bonus" type="number" value="${defaultAttackBonus}" placeholder="+0" /></div>
              <div class="manual-editor-field"><label>Sintonização</label><select id="item-attune-weapon" class="dark-select"><option value="Não" ${requerSintonizacaoPre ? '' : 'selected'}>Não</option><option value="Sim" ${requerSintonizacaoPre ? 'selected' : ''}>Sim</option></select></div>
            </div>
            <div class="manual-editor-grid four" style="margin-top:12px;">
              <div class="manual-editor-field"><label>Bônus de Dano</label><input id="item-damage-bonus" type="number" value="${defaultDamageBonus}" placeholder="+0" /></div>
              <div class="manual-editor-field"><label>Bônus de Crítico</label><input id="item-critical-bonus" type="text" value="${escapeHtml(defaultCriticalBonus)}" placeholder="Ex: +7 ou +1d6" /></div>
              <div class="manual-editor-field"><label>Só em 20 Natural</label><label style="display:flex;gap:6px;align-items:center;"><input id="item-critical-somente20" type="checkbox" ${pre.criticalBonusSomente20 ? 'checked' : ''} /> Bônus de crítico</label></div>
              <div class="manual-editor-field"><label>Sintonizado</label><label style="display:flex;gap:6px;align-items:center;"><input id="item-sintonizado" type="checkbox" ${pre.sintonizado ? 'checked' : ''} /> Personagem sintonizado</label></div>
            </div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">DANOS &amp; COMBATE</h3>
            <div class="weapon-editor-combat-grid ${empSelected === 'Versátil' ? 'has-two-hand' : ''}">
              <div id="layout-standard" style="display:${empSelected === 'Versátil' ? 'none' : 'contents'};">
                <div class="weapon-editor-field"><label>Dano</label><input id="item-damage" type="text" value="${escapeHtml(pre.damage || '')}" placeholder="Ex: 1d8" /></div>
                <div id="dmg-type-container-std"></div>
              </div>
              <div id="layout-versatile" style="display:${empSelected === 'Versátil' ? 'contents' : 'none'};">
                <div class="weapon-editor-field"><label>Dano (1 mão / Base)</label><input id="item-damage-1hand" type="text" value="${escapeHtml(pre.damage || '')}" placeholder="Ex: 1d8" /></div>
                <div class="weapon-editor-field"><label>Dano (2 mãos)</label><input id="item-damage-2hands" type="text" value="${escapeHtml(pre.damage2Hands || '')}" placeholder="Ex: 1d10" /></div>
                <div id="dmg-type-container-ver"></div>
              </div>
            </div>
            <div id="dmg-field-wrapper" style="display:none;">
              <div class="weapon-editor-field">
                <label>Tipo de Dano Principal</label>
                <div id="dmg-field" class="multi-select-field" style="position:relative;">
                  <div class="display"><span>${dmgTypesSelected.length ? dmgTypesSelected.join(', ') : 'Selecione...'}</span> <span style="color:#9c27b0;">▾</span></div>
                  <div id="dmg-panel" class="panel" style="display:none; position:absolute; z-index:12000; width:100%;">
                    ${TIPOS_DANO.map(type => `<label style="display:block;padding:6px;"><input type="checkbox" value="${escapeHtml(type)}" ${dmgTypesSelected.includes(type) ? 'checked' : ''} /> ${escapeHtml(type)}</label>`).join('')}
                  </div>
                </div>
              </div>
            </div>
            <div class="weapon-editor-crit-grid">
              <div class="weapon-editor-field"><label>Crítico</label><input id="item-crit" type="text" value="${escapeHtml(pre.crit || '20')}" /></div>
              <div class="weapon-editor-field"><label>Multiplicador</label><input id="item-mult" type="text" value="${escapeHtml(pre.multiplicador || '2')}" /></div>
              <div class="weapon-editor-field"><label>Alcance</label><input id="item-range" type="text" value="${escapeHtml(pre.alcance || '')}" placeholder="Ex: 1,5m ou 45m/180m" /></div>
            </div>
            <label style="display:flex;gap:6px;align-items:center;margin-top:10px;">
              <input id="item-sem-dano" type="checkbox" ${pre.semDanoProprio ? 'checked' : ''} />
              <span>Sem dano próprio (munição ou efeito sem dado de dano)</span>
            </label>
            <div class="manual-editor-extra-header" style="margin-top:14px;">
              <label>Danos Adicionais</label>
              <button type="button" id="btn-add-dmg">+ Adicionar Dano Adicional</button>
            </div>
            <div id="extra-dmg-list" style="margin-top:8px;"></div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">DESCRIÇÃO &amp; VALORES</h3>
            <div class="manual-editor-description">${editorHTML}</div>
            <div class="manual-editor-grid two" style="margin-top:14px;">
              <div class="manual-editor-field"><label>Preço</label><input id="item-price" type="text" value="${escapeHtml(pre.price || '')}" placeholder="Ex: 15 po" /></div>
              <div class="manual-editor-field"><label>Peso (kg)</label><input id="item-weight" type="text" value="${escapeHtml(pre.weight || '')}" placeholder="Ex: 1,5" /></div>
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'Armadura') {
      const profSelected = pre.proficiency || 'Leve';
      const tipoSelected = pre.tipoItem || 'Armadura';
      const reqAttrSelected = pre.minReqAttrs?.[0] || 'Nenhum';
      const disadv = Array.isArray(pre.disadvantageSkill) ? pre.disadvantageSkill[0] : (pre.disadvantageSkill || '');
      const adv = Array.isArray(pre.advantageSkill) ? pre.advantageSkill[0] : (pre.advantageSkill || '');
      const dexMode = pre.dexMode || 'full';

      html = `
        <div class="manual-editor-form">
          <div class="manual-editor-card">
            <div class="manual-editor-top-grid">
              <div class="manual-editor-icon">
                ${imageEditorHTML}
                <span class="manual-editor-footer-note">Imagem</span>
              </div>
              <div class="manual-editor-fields">
                <div class="manual-editor-field">
                  <label>Nome da Armadura ou Escudo <span style="color:#ff5555">*</span></label>
                  <input id="item-name" type="text" value="${escapeHtml(pre.name || '')}" placeholder="Nome da Armadura (Obrigatório)" />
                </div>
                <div class="manual-editor-grid two">
                  <div class="manual-editor-field"><label>Tipo</label>${renderPills('arm-tipo-pills', TIPOS_ARMADURA, tipoSelected)}</div>
                  <div id="arm-prof-container" class="manual-editor-field"><label>Proficiência</label>${renderPills('arm-prof-pills', PROFICIENCIAS_ARMADURA, profSelected)}</div>
                </div>
              </div>
            </div>
          </div>

          <div class="manual-editor-card">
            <div class="manual-editor-card-title-row">
              <h3 class="manual-editor-card-title">DEFESA &amp; REQUISITOS</h3>
              <span id="arm-ca-preview" class="manual-editor-preview">Prévia: CA ${escapeHtml(pre.defense || '11')} + Des</span>
            </div>
            ${pre.requerArmaduraBase ? `
            <div class="manual-editor-grid two" style="margin-bottom:12px;">
              <div class="manual-editor-field"><label>Armadura Base (${escapeHtml(pre.armaduraBaseTipo || 'escolher')})</label><input id="item-armadura-base" type="text" list="armaduras-base-lista" value="${escapeHtml(pre.armaduraBase || '')}" placeholder="Escolha a base para herdar CA, tipo e requisitos" /></div>
              <datalist id="armaduras-base-lista">${armadurasBaseCatalogo.map(nome => `<option value="${escapeHtml(nome)}"></option>`).join('')}</datalist>
            </div>` : ''}
            <div class="manual-editor-grid four">
              <div class="manual-editor-field"><label id="arm-defense-label">Defesa (CA)</label><input id="item-defense" type="text" value="${escapeHtml(pre.defense || (pre.requerArmaduraBase ? '' : '11'))}" placeholder="${pre.requerArmaduraBase ? 'vem da base' : '11 a 18'}" /></div>
              <div class="manual-editor-field">
                <label>Requisito Mínimo</label>
                <select id="arm-req-attr" class="dark-select">
                  <option value="Nenhum" ${reqAttrSelected === 'Nenhum' ? 'selected' : ''}>Nenhum</option>
                  ${ATRIBUTOS_DND.map(attribute => `<option value="${escapeHtml(attribute)}" ${matchesValue(attribute, reqAttrSelected) ? 'selected' : ''}>${escapeHtml(attribute)}</option>`).join('')}
                </select>
                <input id="item-minstr" type="number" min="0" max="30" value="${escapeHtml(pre.minStrength || 0)}" ${reqAttrSelected === 'Nenhum' ? 'disabled' : ''} />
              </div>
              <div class="manual-editor-field">
                <label>Mod. Destreza</label>
                <select id="arm-dex-mode" class="dark-select">
                  <option value="full" ${dexMode === 'full' ? 'selected' : ''}>Completo</option>
                  <option value="max2" ${dexMode === 'max2' ? 'selected' : ''}>Máx +2</option>
                  <option value="none" ${dexMode === 'none' ? 'selected' : ''}>Nenhum</option>
                </select>
              </div>
              <div class="manual-editor-field">
                <label>Sintonização</label>
                <select id="item-attune" class="dark-select"><option value="Não" ${requerSintonizacaoPre ? '' : 'selected'}>Não</option><option value="Sim" ${requerSintonizacaoPre ? 'selected' : ''}>Sim</option></select>
              </div>
            </div>
            <div class="manual-editor-grid three" style="margin-top:12px;">
              <div class="manual-editor-field"><label>Bônus Extra de CA</label><input id="item-defense-bonus" type="text" value="${escapeHtml(pre.defenseBonus || '')}" placeholder="Ex: +1 além da defesa base" /></div>
              <div class="manual-editor-field"><label>Condição do Bônus de CA</label><input id="item-defense-condicao" type="text" value="${escapeHtml(pre.defenseBonusCondicao || '')}" placeholder="Ex: sem armadura e sem escudo" /></div>
              <div class="manual-editor-field"><label>Sintonizado</label><label style="display:flex;gap:6px;align-items:center;"><input id="item-sintonizado" type="checkbox" ${pre.sintonizado ? 'checked' : ''} /> Personagem sintonizado</label></div>
            </div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">PROPRIEDADES &amp; TESTES</h3>
            <div class="manual-editor-grid two">
              <div class="manual-editor-field"><label>Desvantagem em Perícia</label><select id="arm-disadvantage" class="dark-select">${renderPericiaOptions(disadv)}</select></div>
              <div class="manual-editor-field"><label>Vantagem em Teste/Perícia</label><select id="arm-advantage" class="dark-select">${renderPericiaOptions(adv)}</select></div>
            </div>
          </div>

          <div class="manual-editor-card">
            <h3 class="manual-editor-card-title">DESCRIÇÃO &amp; VALORES</h3>
            <div class="manual-editor-description">${editorHTML}</div>
            <div class="manual-editor-grid two" style="margin-top:14px;">
              <div class="manual-editor-field"><label>Preço</label><input id="arm-price" type="text" value="${escapeHtml(pre.price || '')}" placeholder="Ex: 35 po" /></div>
              <div class="manual-editor-field"><label>Peso (kg)</label><input id="arm-weight" type="text" value="${escapeHtml(pre.weight || '')}" placeholder="Ex: 25" /></div>
            </div>
          </div>
        </div>
      `;
    }

    contentBody.innerHTML = html;
    modal.querySelector('.spell-modal').classList.toggle('weapon-editor-modal', tab === 'Arma');
    modal.classList.toggle('weapon-editor-overlay', tab === 'Arma');
    bindEntityImageEditor(contentBody, pre, getDefaultItemImage(pre), 'item');
    bindTabEvents(tab);
    initRichEditorEvents('item-editor-content');
    const iName = contentBody.querySelector('#item-name');
    if (iName) iName.focus();
  }

  function createDamageRow(danoVal = '', typesVal = []) {
    const row = document.createElement('div');
    row.className = 'extra-dmg-row';
    row.style.display = 'grid';
    row.style.gridTemplateColumns = '1fr 1fr 1fr 1fr';
    row.style.gap = '12px';
    row.style.alignItems = 'start';
    const html = `<div style="grid-column:1/span 2;"><input type="text" class="extra-dmg-input" value="${escapeHtml(danoVal)}" placeholder="Ex: +1d6"/></div><div style="grid-column:3/span 2;position:relative;" class="extra-dmg-select-container"><div class="multi-select-field"><div class="display"><span>${typesVal.length ? typesVal.join(', ') : 'Tipo'}</span> <span style="color:#9c27b0;">▾</span></div><div class="panel" style="display:none;position:absolute;z-index:12000;width:100%;">${TIPOS_DANO.map(c => `<label style="display:block;padding:6px;"><input type="checkbox" value="${c}" ${typesVal.includes(c) ? 'checked' : ''} /> ${c}</label>`).join('')}</div></div><button type="button" class="remove-dmg-row" style="position:absolute;right:-25px;top:5px;background:none;border:none;color:#d88;font-weight:bold;cursor:pointer;">✖</button></div>`;
    row.innerHTML = html;
    const field = row.querySelector('.multi-select-field'); const display = field.querySelector('.display'); const panel = field.querySelector('.panel');
    display.addEventListener('click', (e) => { e.stopPropagation(); const isOpen = panel.style.display === 'block'; document.querySelectorAll('.panel').forEach(p => p.style.display = 'none'); panel.style.display = isOpen ? 'none' : 'block'; });
    panel.querySelectorAll('input').forEach(chk => { chk.addEventListener('change', () => { const vals = Array.from(panel.querySelectorAll('input:checked')).map(x => x.value); display.querySelector('span').textContent = vals.length ? vals.join(', ') : 'Tipo'; }); });
    row.querySelector('.remove-dmg-row').addEventListener('click', () => row.remove());
    return row;
  }

  function bindTabEvents(tab) {
    modal.querySelectorAll('.pill.single-select').forEach(p => {
      p.addEventListener('click', () => {
        p.parentElement.querySelectorAll('.pill').forEach(x => x.classList.remove('active'));
        p.classList.add('active');

        // === LÓGICA DE AUTO-SELEÇÃO DE ATRIBUTOS (CORRIGIDO) ===
        if (p.parentElement.id === 'tipo-pills') {
          const val = p.getAttribute('data-val');
          const attackSelect = document.getElementById('item-attack-attr');
          const damageSelect = document.getElementById('item-damage-attr');

          if (attackSelect && damageSelect) {
            if (val === 'Corpo a Corpo') {
              attackSelect.value = 'Força';
              damageSelect.value = 'Força';
            } else if (val === 'A Distancia') {
              attackSelect.value = 'Destreza';
              damageSelect.value = 'Destreza';
            }
          }
        }

        if (p.parentElement.id === 'item-category-pills' && p.getAttribute('data-val') === 'Munição') {
          const quantity = modal.querySelector('#item-quantity');
          if (quantity && Number(quantity.value) === 1) quantity.value = '20';
        }
      });
    });

    modal.querySelectorAll('.multi-select-field').forEach(field => { if (field.id === 'dmg-field' || field.closest('.extra-dmg-row')) return; let trigger = field.querySelector('.label-dropdown-trigger') || field.querySelector('.display'); const panel = field.querySelector('.panel'); trigger.onclick = (e) => { e.stopPropagation(); const isOpen = panel.style.display === 'block'; document.querySelectorAll('.panel').forEach(p => p.style.display = 'none'); panel.style.display = isOpen ? 'none' : 'block'; }; panel.querySelectorAll('input[type="checkbox"]').forEach(chk => { chk.onchange = () => { const vals = Array.from(panel.querySelectorAll('input:checked')).map(x => x.value); const span = trigger.querySelector('span:first-child') || modal.querySelector('#min-req-label-text'); if (span) span.textContent = vals.length ? vals.join(', ') : (field.id === 'min-req-container' ? '' : 'Selecione...'); }; }); });

    if (tab === 'Item') {
      const toggle = modal.querySelector('#item-effects-toggle');
      const body = modal.querySelector('#item-effects-body');
      const chevron = modal.querySelector('#item-effects-chevron');
      if (toggle && body && chevron) {
        toggle.addEventListener('click', () => {
          const isHidden = body.hidden;
          body.hidden = !isHidden;
          chevron.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
          toggle.setAttribute('aria-expanded', String(isHidden));
        });
      }
    }

    if (tab === 'Armadura') {
      const itemDefense = modal.querySelector('#item-defense');
      const defenseLabel = modal.querySelector('#arm-defense-label');
      const preview = modal.querySelector('#arm-ca-preview');
      const dexMode = modal.querySelector('#arm-dex-mode');
      const profContainer = modal.querySelector('#arm-prof-container');
      const reqAttr = modal.querySelector('#arm-req-attr');
      const reqValue = modal.querySelector('#item-minstr');

      const updatePreview = () => {
        const defense = itemDefense.value.trim() || '10';
        if (defense.startsWith('+')) {
          preview.textContent = `Prévia: ${defense} na CA`;
          return;
        }
        const labels = { full: '+ Des', max2: '+ Des (máx 2)', none: '(fixa)' };
        preview.textContent = `Prévia: CA ${defense} ${labels[dexMode.value] || ''}`;
      };

      const updateReqInput = () => {
        const isNone = reqAttr.value === 'Nenhum';
        reqValue.disabled = isNone;
        reqValue.style.opacity = isNone ? '.45' : '1';
        if (isNone) reqValue.value = '0';
        else if (Number(reqValue.value) === 0) reqValue.value = '13';
      };

      const updateArmorType = (type, inicial = false) => {
        const isShield = type === 'Escudo';
        profContainer.style.opacity = isShield ? '.35' : '1';
        profContainer.style.pointerEvents = isShield ? 'none' : 'auto';
        defenseLabel.textContent = isShield ? 'Bônus de CA' : 'Defesa (CA)';
        if (inicial && pre.requerArmaduraBase && !itemDefense.value.trim()) {
          dexMode.value = isShield ? 'none' : dexMode.value;
        } else if (isShield) {
          itemDefense.value = '+2';
          dexMode.value = 'none';
        } else if (itemDefense.value.trim().startsWith('+')) {
          itemDefense.value = '11';
          dexMode.value = 'full';
        }
        updatePreview();
      };
      const inputArmaduraBase = modal.querySelector('#item-armadura-base');
      if (inputArmaduraBase) {
        inputArmaduraBase.addEventListener('change', () => {
          const base = itensCatalogoVisiveis().find(item =>
            item.category === 'Armaduras'
            && item.name.toLowerCase() === inputArmaduraBase.value.trim().toLowerCase());
          if (!base) return;
          inputArmaduraBase.value = base.name;
          inputArmaduraBase.dataset.baseId = base.id;
          // CA nao copia para o item: deriva da base ao calcular.
          itemDefense.value = '';
          itemDefense.placeholder = `vem da base (CA ${base.defense || '-'})`;
          modal.querySelectorAll('#arm-prof-pills .pill').forEach(pill => {
            pill.classList.toggle('active', pill.getAttribute('data-val') === base.proficiency);
          });
          dexMode.value = base.proficiency === 'Pesada' || base.tipoItem === 'Escudo' ? 'none'
            : base.proficiency === 'Media' ? 'max2' : 'full';
          const mitral = /mitral|mithral/i.test(pre.name || '');
          const desvantagemBase = mitral ? '' : (Array.isArray(base.disadvantageSkill) ? base.disadvantageSkill[0] : base.disadvantageSkill);
          const campoDesvantagem = modal.querySelector('#arm-disadvantage');
          if (campoDesvantagem) campoDesvantagem.value = desvantagemBase || '';
          if (mitral) {
            reqAttr.value = 'Nenhum'; reqValue.value = '0';
          } else if (base.minStrength) {
            reqAttr.value = 'Força'; reqValue.value = base.minStrength;
          } else {
            reqAttr.value = 'Nenhum'; reqValue.value = '0';
          }
          updateReqInput();
          if (reqValue.value === '0' && reqAttr.value !== 'Nenhum') reqValue.value = base.minStrength || '13';
          updatePreview();
        });
      }

      const applyProfSuggestion = (prof) => {
        if (prof === 'Leve') {
          itemDefense.value = '11';
          dexMode.value = 'full';
        } else if (prof === 'Media') {
          itemDefense.value = '14';
          dexMode.value = 'max2';
        } else if (prof === 'Pesada') {
          itemDefense.value = '16';
          dexMode.value = 'none';
        }
        updatePreview();
      };

      modal.querySelectorAll('#arm-tipo-pills .pill').forEach(p => {
        p.addEventListener('click', () => updateArmorType(p.getAttribute('data-val')));
      });
      modal.querySelectorAll('#arm-prof-pills .pill').forEach(p => {
        p.addEventListener('click', () => applyProfSuggestion(p.getAttribute('data-val')));
      });
      reqAttr.addEventListener('change', updateReqInput);
      itemDefense.addEventListener('input', updatePreview);
      dexMode.addEventListener('change', updatePreview);
      updateReqInput();
      updatePreview();
      const activeType = modal.querySelector('#arm-tipo-pills .pill.active')?.getAttribute('data-val');
      if (activeType) updateArmorType(activeType, true);
    }

    if (tab === 'Arma') {
      const empPills = modal.querySelectorAll('#emp-pills .pill');
      const inputDanoPrincipal = modal.querySelector('#item-damage');
      const inputDano1Mao = modal.querySelector('#item-damage-1hand');
      const dmgWrapper = modal.querySelector('#dmg-field-wrapper');
      const layoutStd = modal.querySelector('#layout-standard');
      const layoutVer = modal.querySelector('#layout-versatile');
      const containerStd = modal.querySelector('#dmg-type-container-std');
      const containerVer = modal.querySelector('#dmg-type-container-ver');
      const organizarLayoutDano = (isVersatil) => {
        modal.querySelector('.weapon-editor-combat-grid')?.classList.toggle('has-two-hand', isVersatil);
        dmgWrapper.style.display = 'block';
        if (isVersatil) { layoutStd.style.display = 'none'; layoutVer.style.display = 'contents'; if (containerVer) containerVer.appendChild(dmgWrapper); if (inputDanoPrincipal.value) inputDano1Mao.value = inputDanoPrincipal.value; }
        else { layoutStd.style.display = 'contents'; layoutVer.style.display = 'none'; if (containerStd) containerStd.appendChild(dmgWrapper); if (inputDano1Mao.value) inputDanoPrincipal.value = inputDano1Mao.value; }
      };
      inputDano1Mao.oninput = () => { inputDanoPrincipal.value = inputDano1Mao.value; };
      empPills.forEach(p => {
        p.addEventListener('click', () => {
          const isVersatile = p.getAttribute('data-val') === 'Versátil';
          const versatileChip = modal.querySelector('#weapon-characteristics .manual-editor-chip[data-prop="Versátil"]');
          if (versatileChip) versatileChip.classList.toggle('active', isVersatile);
          organizarLayoutDano(isVersatile);
        });
      });
      const empInicial = modal.querySelector('#emp-pills .pill.active')?.getAttribute('data-val');
      const versatileChip = modal.querySelector('#weapon-characteristics .manual-editor-chip[data-prop="Versátil"]');
      const shouldUseVersatile = empInicial === 'Versátil' || versatileChip?.classList.contains('active');
      if (shouldUseVersatile) {
        empPills.forEach(p => p.classList.toggle('active', p.getAttribute('data-val') === 'Versátil'));
        if (versatileChip) versatileChip.classList.add('active');
      }
      organizarLayoutDano(shouldUseVersatile);
      modal.querySelectorAll('#weapon-characteristics .manual-editor-chip').forEach(chip => {
        chip.addEventListener('click', () => {
          chip.classList.toggle('active');
          if (chip.dataset.prop !== 'Versátil') return;
          const isVersatile = chip.classList.contains('active');
          empPills.forEach(p => {
            const value = p.getAttribute('data-val');
            p.classList.toggle('active', isVersatile ? value === 'Versátil' : value === 'Uma mao');
          });
          organizarLayoutDano(isVersatile);
        });
      });
      const dmgField = dmgWrapper.querySelector('.multi-select-field'); const dmgDisplay = dmgField.querySelector('.display'); const dmgPanel = dmgField.querySelector('.panel');
      dmgDisplay.onclick = (e) => { e.stopPropagation(); const isNowOpen = dmgPanel.style.display === 'block'; document.querySelectorAll('.panel').forEach(p => p.style.display = 'none'); dmgPanel.style.display = isNowOpen ? 'none' : 'block'; };
      dmgPanel.querySelectorAll('input').forEach(chk => { chk.onchange = () => { const vals = Array.from(dmgPanel.querySelectorAll('input:checked')).map(x => x.value); dmgDisplay.querySelector('span').textContent = vals.length ? vals.join(', ') : 'Selecione...'; }; });
      const inputArmaBase = modal.querySelector('#item-arma-base');
      if (inputArmaBase) {
        inputArmaBase.addEventListener('change', () => {
          const base = itensCatalogoVisiveis().find(item =>
            item.category === 'Armas' && item.type === 'Arma'
            && item.name.toLowerCase() === inputArmaBase.value.trim().toLowerCase());
          if (!base) return;
          inputArmaBase.value = base.name;
          const setValor = (seletor, valor) => {
            const campo = modal.querySelector(seletor);
            if (campo && valor !== undefined) campo.value = valor;
          };
          setValor('#item-damage', base.damage || '');
          setValor('#item-damage-1hand', base.damage || '');
          setValor('#item-damage-2hands', base.damage2Hands || '');
          setValor('#item-range', base.alcance || '');
          const ativarPill = (grupo, valor) => {
            modal.querySelectorAll(`${grupo} .pill`).forEach(pill => {
              const igual = pill.getAttribute('data-val').toLowerCase() === String(valor || '').toLowerCase();
              pill.classList.toggle('active', igual);
            });
          };
          ativarPill('#prof-pills', base.proficiency);
          ativarPill('#tipo-pills', base.tipoArma);
          ativarPill('#emp-pills', base.empunhadura);
          const caracBase = (base.caracteristicas || []).map(c => c.toLowerCase());
          modal.querySelectorAll('#weapon-characteristics .manual-editor-chip').forEach(chip => {
            chip.classList.toggle('active', caracBase.includes(chip.dataset.prop.toLowerCase()));
          });
          const tiposBase = (base.damageTypes || (base.damageType ? [base.damageType] : []))
            .map(tipo => normalizarTipoDano(tipo));
          modal.querySelectorAll('#dmg-panel input').forEach(chk => {
            chk.checked = tiposBase.includes(normalizarTipoDano(chk.value));
          });
          const displayTipos = modal.querySelector('#dmg-field .display span');
          if (displayTipos) displayTipos.textContent = tiposBase.length ? tiposBase.join(', ') : 'Selecione...';
          const versatil = String(base.empunhadura || '').toLowerCase().includes('vers');
          organizarLayoutDano(versatil);
          const atributo = itemEhDistancia(base) ? 'Destreza'
            : /ágil|agil|acuidade/.test(caracBase.join(' '))
              ? (getAttributeMod('dex') > getAttributeMod('for') ? 'Destreza' : 'Força')
              : 'Força';
          setValor('#item-attack-attr', atributo);
          setValor('#item-damage-attr', atributo);
        });
      }
      const extraDmgContainer = modal.querySelector('#extra-dmg-list'); const btnAddExtra = modal.querySelector('#btn-add-dmg');
      if (pre.moreDmgList?.length && extraDmgContainer.children.length === 0) { pre.moreDmgList.forEach(item => extraDmgContainer.appendChild(createDamageRow(item.dano, item.types))); }
      btnAddExtra.onclick = (ev) => { ev.preventDefault(); extraDmgContainer.appendChild(createDamageRow()); };
    }
  }

  renderBody(currentTab);
  if (btns.length > 0) btns.forEach(b => b.addEventListener('click', () => renderBody(b.getAttribute('data-tab'))));
  if (!window.__fecharPaineisMultiSelectBound) {
    window.__fecharPaineisMultiSelectBound = true;
    document.addEventListener('click', (e) => { if (!e.target.closest('.multi-select-field')) document.querySelectorAll('.panel').forEach(p => p.style.display = 'none'); });
  }

  const closeMe = () => { modal.remove(); checkScrollLock(); };
  modal.querySelector('.modal-close').addEventListener('click', closeMe);
  modal.querySelector('.btn-cancel').addEventListener('click', (ev) => { ev.preventDefault(); closeMe(); });

  modal.querySelector('.btn-save-item').addEventListener('click', (ev) => {
    ev.preventDefault();
    const nameInput = modal.querySelector('#item-name');
    const name = nameInput.value.trim();
    if (!name) { alert("O nome do item é obrigatório!"); nameInput.style.borderColor = "#ff5555"; nameInput.focus(); return; }
    const desc = document.getElementById('item-editor-content').innerHTML;
    const valorCampo = seletor => modal.querySelector(seletor)?.value ?? '';
    const marcado = seletor => modal.querySelector(seletor)?.checked === true;
    const bonusFormatado = valor => {
      const texto = String(valor ?? '').trim();
      if (!texto) return '';
      const numero = parseInt(texto, 10);
      return Number.isNaN(numero) ? texto : (numero > 0 ? `+${numero}` : String(numero));
    };
    const sintonizacaoDoEditor = seletor => {
      const escolha = valorCampo(seletor) || 'Não';
      // Requisito detalhado do catalogo nao se perde no select Sim/Nao.
      return escolha === 'Sim' && requerSintonizacaoPre && pre.attunement !== 'Sim'
        ? pre.attunement : escolha;
    };

    // Preserva campo do catalogo/ficha que o editor nao edita:
    // categoria, raridade, fonte, condicao, estado e afins.
    let newItem = {
      ...pre,
      id: isEditMode ? itemNoInventario.id : uid(),
      catalogId: ehModeloCatalogo ? pre.id : (pre.catalogId || ''),
      name: name,
      description: desc,
      expanded: true,
      favorite: isEditMode ? !!itemNoInventario.favorite : false,
      equip: isEditMode ? !!itemNoInventario.equip : false,
      image: contentBody.querySelector('[data-image-editor]')?.dataset.imageCleared
        ? ''
        : contentBody.querySelector('[data-image-editor]')?.dataset.customImage || pre.image || ''
    };
    delete newItem.disabled;

    if (currentTab === 'Item') {
      newItem.type = 'Geral'; newItem.isEquipable = true;
      newItem.quantity = valorCampo('#item-quantity') || '1';
      newItem.itemCategory = modal.querySelector('#item-category-pills .active')?.getAttribute('data-val') || 'Utensílio Geral';
      newItem.damageType = normalizarTipoDano(valorCampo('#item-dmgtype'));
      newItem.defenseBonus = valorCampo('#item-defense');
      newItem.defenseBonusCondicao = valorCampo('#item-defense-condicao').trim();
      newItem.defenseType = valorCampo('#item-defensetype');
      const disadvantage = valorCampo('#item-disadvantage');
      const advantage = valorCampo('#item-advantage');
      newItem.disadvantageSkill = disadvantage ? [disadvantage] : [];
      newItem.advantageSkill = advantage ? [advantage] : [];
      newItem.attackAttribute = valorCampo('#item-attack-attr');
      newItem.damageAttribute = valorCampo('#item-damage-attr');
      newItem.attackBonus = bonusFormatado(valorCampo('#item-attack-bonus'));
      newItem.acertoBonus = newItem.attackBonus;
      newItem.damageBonus = bonusFormatado(valorCampo('#item-damage-bonus'));
      newItem.criticalBonus = valorCampo('#item-critical-bonus').trim();
      newItem.attunement = sintonizacaoDoEditor('#item-attune');
      newItem.sintonizado = marcado('#item-sintonizado');
      newItem.armaBase = valorCampo('#item-arma-base').trim();
      newItem.price = valorCampo('#item-price').trim();
      newItem.weight = valorCampo('#item-weight').trim();
    }
    else if (currentTab === 'Arma') {
      newItem.type = 'Arma'; newItem.isEquipable = true;
      newItem.proficiency = modal.querySelector('#prof-pills .active')?.getAttribute('data-val') || '';
      newItem.tipoArma = modal.querySelector('#tipo-pills .active')?.getAttribute('data-val') || '';
      newItem.empunhadura = modal.querySelector('#emp-pills .active')?.getAttribute('data-val') || '';
      newItem.armaBase = valorCampo('#item-arma-base').trim();
      newItem.crit = valorCampo('#item-crit') || '20';
      newItem.multiplicador = valorCampo('#item-mult') || '2';
      newItem.alcance = valorCampo('#item-range').trim();
      newItem.attunement = sintonizacaoDoEditor('#item-attune-weapon');
      newItem.sintonizado = marcado('#item-sintonizado');
      newItem.semDanoProprio = marcado('#item-sem-dano');
      newItem.damage = valorCampo('#item-damage').trim();
      newItem.damage2Hands = valorCampo('#item-damage-2hands').trim();
      newItem.useTwoHands = isEditMode ? !!itemNoInventario.useTwoHands : false;
      newItem.caracteristicas = Array.from(modal.querySelectorAll('#weapon-characteristics .manual-editor-chip.active')).map(chip => chip.dataset.prop);
      const dmgPanel = modal.querySelector('#dmg-panel');
      if (dmgPanel) newItem.damageTypes = Array.from(dmgPanel.querySelectorAll('input:checked')).map(x => x.value);
      newItem.moreDmgList = [];
      modal.querySelectorAll('.extra-dmg-row').forEach(row => {
        const d = row.querySelector('.extra-dmg-input').value;
        const t = Array.from(row.querySelectorAll('.panel input:checked')).map(x => x.value);
        if (d || t.length) newItem.moreDmgList.push({ dano: d, types: t });
      });
      newItem.attackAttribute = valorCampo('#item-attack-attr');
      newItem.damageAttribute = valorCampo('#item-damage-attr');
      newItem.attackBonus = bonusFormatado(valorCampo('#item-attack-bonus'));
      newItem.acertoBonus = newItem.attackBonus;
      newItem.damageBonus = bonusFormatado(valorCampo('#item-damage-bonus'));
      newItem.criticalBonus = valorCampo('#item-critical-bonus').trim();
      newItem.criticalBonusSomente20 = marcado('#item-critical-somente20');
      newItem.price = valorCampo('#item-price').trim();
      newItem.weight = valorCampo('#item-weight').trim();

      if (!newItem.damage && !newItem.semDanoProprio) {
        alert(newItem.requerArmaBase
          ? 'Escolha a arma base para herdar o dado de dano, ou preencha o dano manualmente. Nada foi salvo com dado inventado.'
          : 'Preencha o dano da arma ou marque "Sem dano próprio". Nada foi salvo com dado inventado.');
        modal.querySelector('#item-arma-base')?.focus();
        return;
      }
      if (itemEhDistancia(newItem) && !newItem.alcance
          && !confirm('Arma a distância sem alcance definido. Salvar assim mesmo, com aviso no cartão?')) {
        modal.querySelector('#item-range')?.focus();
        return;
      }
    }
    else if (currentTab === 'Armadura') {
      newItem.type = 'Proteção'; newItem.isEquipable = true;
      newItem.proficiency = modal.querySelector('#arm-prof-pills .active')?.getAttribute('data-val') || '';
      newItem.tipoItem = modal.querySelector('#arm-tipo-pills .active')?.getAttribute('data-val') || 'Armadura';
      newItem.minStrength = valorCampo('#item-minstr');
      newItem.attunement = sintonizacaoDoEditor('#item-attune');
      newItem.sintonizado = marcado('#item-sintonizado');
      newItem.defenseBonus = valorCampo('#item-defense-bonus').trim();
      newItem.defenseBonusCondicao = valorCampo('#item-defense-condicao').trim();
      const reqAttr = valorCampo('#arm-req-attr') || 'Nenhum';
      newItem.minReqAttrs = reqAttr === 'Nenhum' ? [] : [reqAttr];
      newItem.dexMode = valorCampo('#arm-dex-mode') || 'full';
      const disadvantage = valorCampo('#arm-disadvantage');
      const advantage = valorCampo('#arm-advantage');
      newItem.disadvantageSkill = disadvantage ? [disadvantage] : [];
      newItem.advantageSkill = advantage ? [advantage] : [];
      newItem.armaduraBase = valorCampo('#item-armadura-base').trim() || pre.armaduraBase || '';
      newItem.armaduraBaseId = modal.querySelector('#item-armadura-base')?.dataset.baseId
        || pre.armaduraBaseId || '';
      // Com base nomeada a CA deriva do catalogo, sem copia gravada.
      newItem.defense = newItem.requerArmaduraBase && newItem.armaduraBase
        ? '' : valorCampo('#item-defense').trim();
      if (newItem.requerArmaduraBase && !newItem.armaduraBase && !newItem.defense) {
        alert('Escolha a armadura base para herdar a CA, ou preencha a defesa manualmente. Nada foi salvo com CA inventada.');
        modal.querySelector('#item-armadura-base')?.focus();
        return;
      }
      newItem.price = valorCampo('#arm-price').trim();
      newItem.weight = valorCampo('#arm-weight').trim();
    }

    if (newItem.sintonizado && itemRequerSintonizacao(newItem)) {
      const outros = state.inventory.filter(item =>
        String(item.id) !== String(newItem.id)
        && itemRequerSintonizacao(item) && item.sintonizado === true).length;
      if (outros >= LIMITE_SINTONIZADOS) {
        alert(`Limite de ${LIMITE_SINTONIZADOS} itens sintonizados atingido. Dessintonize outro item antes de salvar este como sintonizado.`);
        return;
      }
    }

    if (isEditMode) {
      state.inventory = state.inventory.map(i => String(i.id) === String(newItem.id) ? newItem : i);
    } else {
      state.inventory.unshift(newItem);
    }

    closeMe();
    renderInventory();
    saveStateToServer();
    if (typeof atualizarAC === 'function') atualizarAC();
    if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
    window.dispatchEvent(new CustomEvent('sheet-updated'));
  });
}


/* ---------------- HABILIDADES (DIREITA) - ATUALIZADO COM EXCLUSIVIDADE ---------------- */
/* =============================================================
   LÓGICA DE HABILIDADES (RENDERIZAÇÃO, EVENTOS E CATÁLOGO)
   Substitua este bloco inteiro no seu arquivo.
============================================================= */

// Lista de classes padrão para garantir o agrupamento mesmo se a categoria estiver vazia
const LISTA_CLASSES_RPG = [
  'Artífice', 'Bárbaro', 'Bardo', 'Blood Hunter', 'Bruxo', 'Clérigo',
  'Druida', 'Feiticeiro', 'Guerreiro', 'Ladino', 'Mago', 'Monge',
  'Paladino', 'Patrulheiro'
];

function isInfusionAbility(ability) {
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return normalize(ability.subclass) === 'infusao' || normalize(ability.title).startsWith('(infusao');
}

function splitAbilityChoiceOptions(text) {
  const options = [];
  let current = '';
  let parentheses = 0;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '(') parentheses += 1;
    if (character === ')') parentheses = Math.max(0, parentheses - 1);

    const isComma = character === ',' && parentheses === 0;
    const isOu = parentheses === 0 && /^\s+ou\s+/i.test(text.slice(index));
    if (isComma || isOu) {
      if (current.trim()) options.push(current.trim());
      current = '';
      if (isOu) index += text.slice(index).match(/^\s+ou\s+/i)[0].length - 1;
    } else {
      current += character;
    }
  }
  if (current.trim()) options.push(current.trim());

  return options.map(option => {
    const match = option.match(/^(.+?)\s*\((.*)\)$/);
    return {
      label: (match ? match[1] : option).replace(/^[\s:]+|[.]$/g, '').trim(),
      text: match ? match[2].trim() : ''
    };
  }).filter(option => option.label);
}

function getRaceAbilityChoiceOptions(ability) {
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (normalize(ability.subclass).includes('draconato')) return [];

  const description = new DOMParser().parseFromString(ability.description || '', 'text/html').body.textContent || '';
  const marker = description.match(/\bescolha\s+(?:um|uma)(?:\s+novo)?(?:\s+ou)?\b/i);
  if (!marker) return [];

  const remainder = description.slice(marker.index + marker[0].length);
  const parentheticalOptions = Array.from(remainder.matchAll(/\(([^()]*)\)/g))
    .map(match => match[1])
    .find(value => /,|\bou\b/i.test(value));
  if (parentheticalOptions) return splitAbilityChoiceOptions(parentheticalOptions);

  const colon = remainder.match(/^\s*:\s*([\s\S]*?)(?:\.\s|\.?$)/);
  return colon ? splitAbilityChoiceOptions(colon[1]) : [];
}

function getAbilityMechanicChoiceConfigs(ability) {
  if (bonusFlexivelRaca(ability)) return [];
  const mechanicChoices = [];
  const attributeChoice = getAbilityAttributeChoiceConfig(ability);
  if (attributeChoice) mechanicChoices.push({ key: 'attribute-increase', ...attributeChoice });
  mechanicChoices.push(...getSkillChoiceConfigs(ability));
  return mechanicChoices;
}

function getAbilityChoiceConfig(ability) {
  if (bonusFlexivelRaca(ability)) return null;
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const category = normalize(ability.category);
  const explicitOptions = Array.isArray(ability.choiceOptions) ? ability.choiceOptions : [];
  const mechanicChoices = getAbilityMechanicChoiceConfigs(ability);

  if (mechanicChoices.length) {
    const savedSelections = Array.isArray(ability.choiceSelections) ? ability.choiceSelections : [];
    const nextChoice = mechanicChoices.find(choice => {
      const saved = savedSelections.find(selection => selection.key === choice.key);
      if (saved) return false;
      const legacySelection = ability.selectedChoices || [];
      return !legacySelection.some(label => choice.options.some(option => option.label === label));
    });
    return nextChoice || null;
  }

  if (explicitOptions.length >= 2) {
    return {
      options: explicitOptions.map(option => typeof option === 'string' ? { label: option, text: '' } : option),
      count: Math.max(1, Number(ability.choiceCount) || 1)
    };
  }

  if (category === 'raca') {
    const raceOptions = getRaceAbilityChoiceOptions(ability);
    return raceOptions.length >= 2 ? { options: raceOptions, count: 1 } : null;
  }

  let descriptionDocument = null;
  const getDescriptionDocument = () => {
    if (!descriptionDocument) descriptionDocument = new DOMParser().parseFromString(ability.description || '', 'text/html');
    return descriptionDocument;
  };
  const descriptionPrompt = Array.from(getDescriptionDocument().querySelectorAll('p'))
    .map(paragraph => paragraph.textContent.trim())
    .find(text => /\b(?:escolha|escolhe)\b/i.test(text));
  const summary = String(ability.summary || getDescriptionDocument().querySelector('.hab-summary')?.textContent || descriptionPrompt || '').trim();
  const normalizedSummary = normalize(summary);
  const isRepeatedChoice = /a cada turno|cada vez|no inicio de cada|ao terminar um descanso|sempre que|quando voce|ao usar|ao acertar/.test(normalizedSummary);
  const hasSelectionCue = /\b(?:escolha|escolhe)\b/.test(normalizedSummary) &&
    /\b(?:opcoes?|especialidade|estilo|espirito|constelacao|beneficio|modelo|transformacao|tipo(?: de dano)?|elemento|manobra|invocacao|classe)\b/.test(normalizedSummary);
  if (isRepeatedChoice || !hasSelectionCue) return null;

  let options = (Array.isArray(ability.traits) ? ability.traits : [])
    .map(trait => typeof trait === 'string'
      ? { label: trait.trim(), text: '' }
      : { label: String(trait.label || '').trim(), text: String(trait.text || '').trim() })
    .filter(option => option.label);

  if (options.length < 2) {
    options = Array.from(getDescriptionDocument().querySelectorAll('.hab-traits li')).map(item => ({
      label: (item.querySelector('.hab-highlight')?.textContent || '').replace(/^◈\s*/, '').replace(/:\s*$/, '').trim(),
      text: item.querySelector('.hab-trait-text')?.textContent.trim() || ''
    })).filter(option => option.label);
  }

  if (options.length < 2) {
    options = Array.from(getDescriptionDocument().querySelectorAll('ul > li, ol > li')).map(item => {
      const labelElement = item.querySelector('.hab-highlight, strong, b');
      const itemText = item.textContent.trim();
      const labelText = labelElement?.textContent.trim() || '';
      const colonMatch = itemText.match(/^([^:]+):\s*([\s\S]*)$/);
      const label = (labelText || colonMatch?.[1] || '')
        .replace(/^◈\s*/, '')
        .replace(/:\s*$/, '')
        .trim();
      const text = labelText
        ? itemText.replace(labelText, '').trim()
        : (colonMatch?.[2] || '');
      return { label, text };
    }).filter(option => option.label);
  }

  if (options.length < 2) {
    const parentheticalOptions = Array.from(summary.matchAll(/\(([^()]*)\)/g))
      .map(match => match[1])
      .find(value => /,|\bou\b/i.test(value));
    const colonOptions = summary.match(/:\s*([\s\S]*?)(?:\.\s|\.?$)/);
    const optionText = parentheticalOptions || colonOptions?.[1];
    if (optionText) options = splitAbilityChoiceOptions(optionText);
  }

  if (options.length < 2) return null;

  const countMatch = normalizedSummary.match(/\b(?:escolha|escolhe)\s+(um|uma|dois|duas|tres|\d+)\s+opcoes?\b/);
  const countWords = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3 };
  const count = countMatch ? (countWords[countMatch[1]] || Number(countMatch[1]) || 1) : 1;
  return { options, count: Math.min(count, options.length) };
}

function formatSelectedAbilityChoice(ability) {
  const choice = getAbilityChoiceConfig(ability);
  const selectedChoices = Array.isArray(ability.selectedChoices) ? ability.selectedChoices : [];
  if (!choice || !selectedChoices.length) return ability.description || 'Sem descrição.';
  if (choice.mechanic) return ability.description || 'Sem descrição.';

  const selectedOptions = choice.options.filter(option => selectedChoices.includes(option.label));
  if (!selectedOptions.length) return ability.description || 'Sem descrição.';

  return `<ul class="hab-traits hab-selected-choice">${selectedOptions.map(option => `<li><strong class="hab-highlight">◈ ${escapeHtml(option.label)}:</strong>${option.text ? ` <span class="hab-trait-text">${escapeHtml(option.text)}</span>` : ''}</li>`).join('')}</ul>`;
}

function getFixedSkillProficiencies(ability) {
  const allSkills = getAllSkillNames();
  const normalizedSkills = allSkills.map(label => ({ label }));
  const sentences = normalizeAbilityMechanicText(getAbilityMechanicText(ability)).split(/[.!?]/);
  const skills = new Set();

  sentences.forEach(sentence => {
    if (!sentence.includes('proficien') ||
        /se ja for proficiente/.test(sentence) ||
        /escolh|a sua escolha|qualquer combinacao|pericia adicional|entre:/.test(sentence)) return;
    normalizedSkills.forEach(skill => {
      if (skillNameAppearsInText(sentence, skill.label)) skills.add(skill.label);
    });
  });
  return Array.from(skills);
}

function getFixedExpertiseSkills(ability, fixedSkills) {
  const text = normalizeAbilityMechanicText(getAbilityMechanicText(ability));
  if (!/dobr|especializacao/.test(text)) return [];
  const conditional = text.match(/se ja tiver[^.!?]*/);
  const conditionalIndex = conditional ? text.indexOf(conditional[0]) : -1;
  const conditionalSkill = conditional
    ? getAllSkillNames()
      .map(skill => ({
        skill,
        index: Math.max(...getNormalizedSkillNames(skill).map(name => text.slice(0, conditionalIndex).lastIndexOf(name)))
      }))
      .filter(item => item.index >= 0)
      .sort((left, right) => left.index - right.index)
      .pop()?.skill
    : null;

  return fixedSkills.filter(skill => {
    if (!skillNameAppearsInText(text, skill)) return false;
    if (conditional && /dobr|especializacao/.test(conditional[0]) && conditionalSkill === skill) {
      const wasTrained = ability.conditionalSkillChoiceBaseline?.skill === skill
        ? ability.conditionalSkillChoiceBaseline.trained
        : Boolean(state.pericias?.[skill]?.treinado);
      return wasTrained;
    }
    return true;
  });
}

function getAttributeForSkill(skill) {
  const normalized = normalizeAbilityMechanicText(skill);
  if (['atletismo'].includes(normalized)) return 'FOR';
  if (['acrobacia', 'prestidigitacao', 'furtividade'].includes(normalized)) return 'DEX';
  if (['arcanismo', 'historia', 'investigacao', 'natureza', 'religiao'].includes(normalized)) return 'INT';
  if (['lidar com animais', 'intuicao', 'medicina', 'percepcao', 'sobrevivencia'].includes(normalized)) return 'SAB';
  return 'CAR';
}

function getAbilityAcquisitionEffectText(effect) {
  if (effect.kind === 'attribute') {
    return effect.appliedAmount > 0
      ? `+${effect.appliedAmount} em ${effect.label} (já adicionado à ficha)`
      : `${effect.label} já está no limite e não recebeu aumento`;
  }
  if (effect.kind === 'skill') return `Proficiência em ${effect.label} (já adicionada à ficha)`;
  if (effect.kind === 'expertise') return `Especialização em ${effect.label} (já aplicada à ficha)`;
  return effect.label;
}

function showAbilityAcquisitionNotice(ability, effects, onClose, zIndex) {
  if (!effects.length) {
    if (typeof onClose === 'function') onClose();
    return;
  }

  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay ability-choice-overlay';
  if (zIndex) overlay.style.zIndex = String(zIndex);
  overlay.innerHTML = `
    <section class="spell-modal ability-choice-modal" role="dialog" aria-modal="true" aria-labelledby="ability-gain-title">
      <div class="modal-header">
        <div>
          <h3 id="ability-gain-title">Habilidade aplicada</h3>
          <p>${escapeHtml(ability.title || 'Habilidade')}</p>
        </div>
        <button type="button" class="modal-close" aria-label="Fechar">✖</button>
      </div>
      <div class="modal-body">
        <p>Você ganhou:</p>
        <ul class="ability-acquisition-notice-list">
          ${effects.map(effect => `<li>${escapeHtml(getAbilityAcquisitionEffectText(effect))}</li>`).join('')}
        </ul>
      </div>
      <div class="modal-actions">
        <button type="button" class="btn-add btn-save-modal ability-acquisition-continue">Continuar</button>
      </div>
    </section>
  `;
  document.body.appendChild(overlay);
  if (typeof checkScrollLock === 'function') checkScrollLock();

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (typeof checkScrollLock === 'function') checkScrollLock();
    if (typeof onClose === 'function') onClose();
  };
  overlay.querySelector('.modal-close').onclick = close;
  overlay.querySelector('.ability-acquisition-continue').onclick = close;
  overlay.addEventListener('click', event => {
    if (event.target === overlay) close();
  });
}

function getSkillState(skill) {
  if (!state.pericias) state.pericias = {};
  if (!state.pericias[skill]) {
    const saveAttribute = String(skill).match(/^Salvaguarda \(([^)]+)\)$/i)?.[1];
    const attribute = saveAttribute
      ? ({ 'força': 'FOR', 'destreza': 'DEX', 'constituição': 'CON', 'inteligência': 'INT', 'sabedoria': 'SAB', 'carisma': 'CAR' })[normalizeAbilityMechanicText(saveAttribute)]
      : getAttributeForSkill(skill);
    state.pericias[skill] = { atributo: attribute || 'DEX', treinado: false, outros: 0 };
  }
  return state.pericias[skill];
}

function addAbilityAttributeBonus(ability, bonus, source) {
  if (!state.atributos) state.atributos = { n1: 10, n2: 10, n3: 10, n4: 10, n5: 10, n6: 10 };
  const currentValue = valorAtributoSeguro(bonus.attributeKey);
  const teto = Number(bonus.max) > 20 ? Number(bonus.max) : Infinity;
  const appliedAmount = Math.max(0, Math.min(bonus.amount, teto - currentValue));
  if (appliedAmount > 0) state.atributos[bonus.attributeKey] = currentValue + appliedAmount;

  const application = {
    attributeKey: bonus.attributeKey,
    label: bonus.label,
    requestedAmount: bonus.amount,
    appliedAmount,
    source
  };
  ability.attributeBonusApplications = [...(ability.attributeBonusApplications || []), application];
  const effect = { kind: 'attribute', ...application };
  ability.acquisitionEffects = [...(ability.acquisitionEffects || []), effect];
  return effect;
}

function applyAbilityFixedMechanics(ability) {
  const effects = [];
  if (!ability.conditionalSkillChoiceBaseline) {
    ability.conditionalSkillChoiceBaseline = getConditionalSkillChoiceBaseline(ability);
  }
  getFixedAttributeBonuses(ability).forEach(bonus => effects.push(addAbilityAttributeBonus(ability, bonus, 'fixed')));

  const fixedSkills = getFixedSkillProficiencies(ability);
  const expertiseSkills = new Set(getFixedExpertiseSkills(ability, fixedSkills));
  fixedSkills.forEach(skill => {
    const skillState = getSkillState(skill);
    const granted = !skillState.treinado;
    const expertiseGranted = expertiseSkills.has(skill) && !skillState.especializacao;
    if (!granted && !expertiseGranted) return;
    if (granted) skillState.treinado = true;
    if (expertiseGranted) skillState.especializacao = true;
    const application = { skill, granted, expertiseGranted };
    ability.fixedSkillApplications = [...(ability.fixedSkillApplications || []), application];
    if (granted) {
      const effect = { kind: 'skill', label: skill, source: 'fixed', ...application };
      ability.acquisitionEffects = [...(ability.acquisitionEffects || []), effect];
      effects.push(effect);
    }
    if (expertiseGranted) {
      const effect = { kind: 'expertise', label: skill, source: 'fixed', ...application };
      ability.acquisitionEffects = [...(ability.acquisitionEffects || []), effect];
      effects.push(effect);
    }
  });

  return effects;
}

function hasOtherAbilityGrant(ability, field, value) {
  return (state.abilities || []).some(other =>
    String(other.id) !== String(ability.id) &&
    (other[field] || []).some(application =>
      application.skill === value || application.attribute === value || application.key === value
    )
  );
}

function removeAbilityChoiceEffects(ability, choiceKey = null) {
  const attributesToRemove = (ability.choiceAttributeApplications || [])
    .filter(application => !choiceKey || application.choiceKey === choiceKey);
  attributesToRemove.forEach(application => {
    const currentValue = valorAtributoSeguro(application.attributeKey);
    state.atributos[application.attributeKey] = currentValue - application.appliedAmount;
  });
  const skillsToRemove = (ability.choiceSkillApplications || [])
    .filter(application => !choiceKey || application.choiceKey === choiceKey);
  skillsToRemove.forEach(application => {
    const skillState = getSkillState(application.skill);
    if (application.granted && !hasOtherAbilityGrant(ability, 'choiceSkillApplications', application.skill) &&
        !hasOtherAbilityGrant(ability, 'fixedSkillApplications', application.skill)) {
      skillState.treinado = false;
    }
    if (application.expertiseGranted && !hasOtherAbilityGrant(ability, 'choiceSkillApplications', application.skill)) {
      skillState.especializacao = false;
    }
  });
  const savesToRemove = (ability.choiceSaveApplications || [])
    .filter(application => !choiceKey || application.choiceKey === choiceKey);
  savesToRemove.forEach(application => {
    const saveState = state.pericias?.[application.key];
    if (saveState && application.granted && !hasOtherAbilityGrant(ability, 'choiceSaveApplications', application.key)) {
      saveState.treinado = false;
    }
  });
  ability.attributeBonusApplications = (ability.attributeBonusApplications || []).filter(application =>
    application.source !== 'choice' || (choiceKey && application.choiceKey !== choiceKey)
  );
  ability.acquisitionEffects = (ability.acquisitionEffects || []).filter(effect =>
    effect.source !== 'choice' || (choiceKey && effect.choiceKey !== choiceKey)
  );
  ability.choiceAttributeApplications = (ability.choiceAttributeApplications || [])
    .filter(application => choiceKey && application.choiceKey !== choiceKey);
  ability.choiceSkillApplications = (ability.choiceSkillApplications || [])
    .filter(application => choiceKey && application.choiceKey !== choiceKey);
  ability.choiceSaveApplications = (ability.choiceSaveApplications || [])
    .filter(application => choiceKey && application.choiceKey !== choiceKey);
}

function applyAbilityChoiceMechanics(ability, selectedChoices, choice) {
  if (!choice.mechanic) return [];
  removeAbilityChoiceEffects(ability, choice.key);
  const effects = [];

  if (choice.mechanic === 'attribute-increase') {
    const label = selectedChoices[0];
    const attributeKey = TALENT_ATTRIBUTE_KEYS[label];
    if (attributeKey) {
      const effect = addAbilityAttributeBonus(ability, {
        label,
        attributeKey,
        amount: choice.amount || 1,
        max: choice.max || 99
      }, 'choice');
      effect.choiceKey = choice.key;
      const application = ability.attributeBonusApplications[ability.attributeBonusApplications.length - 1];
      if (application) application.choiceKey = choice.key;
      const savedEffect = ability.acquisitionEffects[ability.acquisitionEffects.length - 1];
      if (savedEffect) savedEffect.choiceKey = choice.key;
      ability.choiceAttributeApplications = [...(ability.choiceAttributeApplications || []), effect];
      effects.push(effect);

      if (choice.grantsSavingThrow) {
        const key = `Salvaguarda (${label})`;
        const saveState = getSkillState(key);
        const granted = !saveState.treinado;
        if (granted) saveState.treinado = true;
        const application = { key, granted, choiceKey: choice.key };
        ability.choiceSaveApplications = [...(ability.choiceSaveApplications || []), application];
        if (granted) {
          const saveEffect = { kind: 'skill', label: `teste de resistência de ${label}`, source: 'choice', choiceKey: choice.key };
          ability.acquisitionEffects.push(saveEffect);
          effects.push(saveEffect);
        }
      }
    }
  }

  if (['skill-proficiency', 'skill-expertise', 'skill-proficiency-expertise'].includes(choice.mechanic)) {
    selectedChoices.forEach(skill => {
      const skillState = getSkillState(skill);
      const application = { skill, granted: false, expertiseGranted: false, choiceKey: choice.key };
      if (choice.mechanic !== 'skill-expertise' && !skillState.treinado) {
        skillState.treinado = true;
        application.granted = true;
        const effect = { kind: 'skill', label: skill, source: 'choice', ...application };
        ability.acquisitionEffects.push(effect);
        effects.push(effect);
      }
      if (choice.mechanic !== 'skill-proficiency' && !skillState.especializacao) {
        skillState.especializacao = true;
        application.expertiseGranted = true;
        const effect = { kind: 'expertise', label: skill, source: 'choice', ...application };
        ability.acquisitionEffects.push(effect);
        effects.push(effect);
      }
      ability.choiceSkillApplications = [...(ability.choiceSkillApplications || []), application];
    });
  }

  return effects;
}


function openRaceFlexBonusModal(ability, onComplete, options = {}) {
  const config = bonusFlexivelRaca(ability);
  if (!config) {
    if (typeof onComplete === 'function') onComplete();
    return;
  }
  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay ability-choice-overlay';
  if (options.zIndex) overlay.style.zIndex = String(options.zIndex);
  const selectHtml = (classe, rotulo, selecionado = 0) => `
    <label style="display:block;margin-top:10px;">${escapeHtml(rotulo)}
      <select class="${classe}" style="display:block;width:100%;margin-top:4px;">
        ${config.atributos.map((label, index) => `<option value="${escapeHtml(label)}" ${index === selecionado ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}
      </select>
    </label>`;
  let corpoHtml = '';
  if (config.tipo === 'opcoes') {
    corpoHtml = `<div class="ability-choice-options">${config.opcoes.map((opcao, index) => `
      <label class="ability-choice-option">
        <input type="radio" name="race-flex-opcao" value="${index}" ${index === 0 ? 'checked' : ''}>
        <span class="ability-choice-option-content"><strong>${escapeHtml(opcao.nome)}</strong>
          <span>${escapeHtml(opcao.bonuses.map(b => `${b.amount > 0 ? '+' : ''}${b.amount} em ${b.label}`).join(', '))}</span>
        </span>
      </label>`).join('')}</div>`;
  } else if (config.tipo === 'quantidade') {
    corpoHtml = Array.from({ length: config.quantidade }, (_, index) =>
      selectHtml(`race-flex-attr race-flex-attr-${index}`,
        `${config.valor > 0 ? '+' : ''}${config.valor} em${config.quantidade > 1 ? ` (atributo ${index + 1} de ${config.quantidade}, diferentes)` : ''}:`, index)
    ).join('');
  } else {
    corpoHtml = `
      <div class="ability-choice-options">
        <label class="ability-choice-option">
          <input type="radio" name="race-flex-mode" value="doisUm" checked>
          <span class="ability-choice-option-content"><strong>+2 em um atributo e +1 em outro</strong></span>
        </label>
        <label class="ability-choice-option">
          <input type="radio" name="race-flex-mode" value="tresUm">
          <span class="ability-choice-option-content"><strong>+1 em três atributos diferentes</strong></span>
        </label>
      </div>
      <div class="race-flex-dois-um">
        ${selectHtml('race-flex-attr race-flex-mais-dois', '+2 em:')}
        ${selectHtml('race-flex-attr race-flex-mais-um', '+1 em (outro atributo):', 1)}
      </div>
      <div class="race-flex-tres-um" hidden>
        ${selectHtml('race-flex-attr race-flex-tres-0', '+1 em (primeiro atributo):')}
        ${selectHtml('race-flex-attr race-flex-tres-1', '+1 em (segundo atributo):', 1)}
        ${selectHtml('race-flex-attr race-flex-tres-2', '+1 em (terceiro atributo):', 2)}
      </div>`;
  }
  overlay.innerHTML = `
    <section class="spell-modal ability-choice-modal" role="dialog" aria-modal="true" aria-labelledby="race-flex-title">
      <div class="modal-header">
        <div>
          <h3 id="race-flex-title">Bônus de atributo da raça</h3>
          <p>${escapeHtml(ability.subclass || ability.title || 'Raça')}</p>
        </div>
        <button type="button" class="modal-close" aria-label="Fechar">✖</button>
      </div>
      <div class="modal-body">
        <p class="ability-choice-instructions">${escapeHtml(config.padrao || 'Escolha onde aplicar o bônus da raça.')}</p>
        ${corpoHtml}
        <p class="race-flex-aviso" aria-live="polite"></p>
      </div>
      <div class="modal-actions">
        <button type="button" class="ability-choice-later">Escolher depois</button>
        <button type="button" class="btn-add btn-save-modal race-flex-confirm">Confirmar</button>
      </div>
    </section>`;
  document.body.appendChild(overlay);
  if (typeof checkScrollLock === 'function') checkScrollLock();

  const confirmButton = overlay.querySelector('.race-flex-confirm');
  const aviso = overlay.querySelector('.race-flex-aviso');
  const close = () => {
    overlay.remove();
    if (typeof checkScrollLock === 'function') checkScrollLock();
  };
  // Cancelar nao trava a raca: fica pendente no botao do traco.
  const defer = () => {
    ability.raceFlexPending = true;
    ability.raceFlexDeferred = true;
    saveStateToServer();
    close();
    renderActiveTab();
    if (typeof onComplete === 'function') onComplete();
  };
  const lerEscolha = () => {
    if (config.tipo === 'opcoes') {
      const indice = Number(overlay.querySelector('input[name="race-flex-opcao"]:checked')?.value);
      const opcao = config.opcoes[indice];
      return opcao ? { rotulo: opcao.nome, bonuses: opcao.bonuses } : null;
    }
    const bonusDe = (label, amount) => ({
      label, attributeKey: TALENT_ATTRIBUTE_KEYS[label], amount, max: 20
    });
    if (config.tipo === 'quantidade') {
      const labels = Array.from(overlay.querySelectorAll('.race-flex-attr')).map(sel => sel.value);
      if (new Set(labels).size !== labels.length) return null;
      return { rotulo: labels.join(', '), bonuses: labels.map(label => bonusDe(label, config.valor)) };
    }
    const mode = overlay.querySelector('input[name="race-flex-mode"]:checked')?.value || 'doisUm';
    if (mode === 'tresUm') {
      const labels = [0, 1, 2].map(i => overlay.querySelector(`.race-flex-tres-${i}`).value);
      if (new Set(labels).size !== labels.length) return null;
      return { rotulo: '+1 em três atributos', bonuses: labels.map(label => bonusDe(label, 1)) };
    }
    const maisDois = overlay.querySelector('.race-flex-mais-dois').value;
    const maisUm = overlay.querySelector('.race-flex-mais-um').value;
    if (maisDois === maisUm) return null;
    return { rotulo: '+2 e +1', bonuses: [bonusDe(maisDois, 2), bonusDe(maisUm, 1)] };
  };
  const updateState = () => {
    if (config.tipo === 'padrao21') {
      const mode = overlay.querySelector('input[name="race-flex-mode"]:checked')?.value || 'doisUm';
      overlay.querySelector('.race-flex-dois-um').hidden = mode !== 'doisUm';
      overlay.querySelector('.race-flex-tres-um').hidden = mode !== 'tresUm';
    }
    const escolha = lerEscolha();
    confirmButton.disabled = !escolha;
    aviso.textContent = escolha ? '' : 'Escolha atributos diferentes para continuar.';
  };
  overlay.querySelectorAll('input, select').forEach(input =>
    input.addEventListener('change', updateState));
  updateState();
  overlay.querySelector('.modal-close').onclick = defer;
  overlay.querySelector('.ability-choice-later').onclick = defer;
  overlay.addEventListener('click', event => {
    if (event.target === overlay) defer();
  });
  confirmButton.onclick = () => {
    const escolha = lerEscolha();
    if (!escolha) return;
    // Reescolher nao dobra: desfaz a parcela anterior antes de somar.
    (ability.attributeBonusApplications || [])
      .filter(application => application.source === 'race-flex')
      .forEach(application => {
        if (!state.atributos || !application.attributeKey) return;
        state.atributos[application.attributeKey] =
          valorAtributoSeguro(application.attributeKey) - (Number(application.appliedAmount) || 0);
      });
    ability.attributeBonusApplications = (ability.attributeBonusApplications || [])
      .filter(application => application.source !== 'race-flex');
    ability.acquisitionEffects = (ability.acquisitionEffects || [])
      .filter(effect => effect.source !== 'race-flex');
    const effects = escolha.bonuses.map(bonus => addAbilityAttributeBonus(ability, bonus, 'race-flex'));
    ability.raceFlexChoice = {
      rotulo: escolha.rotulo,
      bonuses: escolha.bonuses.map(bonus => ({ label: bonus.label, amount: bonus.amount }))
    };
    ability.raceFlexPending = false;
    ability.raceFlexDeferred = false;
    saveStateToServer();
    close();
    renderActiveTab();
    window.dispatchEvent(new CustomEvent('sheet-updated'));
    showAbilityAcquisitionNotice(ability, effects, onComplete,
      options.zIndex ? Number(options.zIndex) + 1 : undefined);
  };
}
window.openRaceFlexBonusModal = openRaceFlexBonusModal;

function processAbilityAcquisition(ability, onComplete, options = {}) {
  if (!ability) {
    if (typeof onComplete === 'function') onComplete();
    return;
  }
  const tasks = [];
  if (!ability.acquisitionMechanicsProcessed) {
    const fixedEffects = applyAbilityFixedMechanics(ability);
    ability.acquisitionMechanicsProcessed = true;
    if (fixedEffects.length) {
      saveStateToServer();
      renderActiveTab();
      window.dispatchEvent(new CustomEvent('sheet-updated'));
      tasks.push(next => showAbilityAcquisitionNotice(ability, fixedEffects, next));
    }
  }

  if (options.skipSkillChoices) {
    const skillChoices = getAbilityMechanicChoiceConfigs(ability)
      .filter(choice => ['skill-proficiency', 'skill-expertise', 'skill-proficiency-expertise'].includes(choice.mechanic));
    ability.choiceSelections = [
      ...(ability.choiceSelections || []).filter(selection => !skillChoices.some(choice => choice.key === selection.key)),
      ...skillChoices.map(choice => ({ key: choice.key, labels: [] }))
    ];
  }

  if (bonusFlexivelRacaPendente(ability) && !ability.raceFlexDeferred) {
    tasks.push(next => openRaceFlexBonusModal(ability, next));
  } else if (getAbilityScoreIncreaseConfig(ability) && ability.asiPending) {
    tasks.push(next => openAbilityASIChoiceModal(ability, next));
  } else {
    const choice = getAbilityChoiceConfig(ability);
    const skipSkillChoice = options.skipSkillChoices &&
      ['skill-proficiency', 'skill-expertise', 'skill-proficiency-expertise'].includes(choice?.mechanic);
    if (choice && !skipSkillChoice && !(ability.selectedChoices || []).length && !ability.choiceDeferred) {
      tasks.push(next => openAbilityChoiceModal(ability, {
        onComplete: () => processAbilityAcquisition(ability, next, options)
      }));
    }
  }

  const runNext = () => {
    const task = tasks.shift();
    if (task) task(runNext);
    else if (typeof onComplete === 'function') onComplete();
  };
  runNext();
}

function openAbilityASIChoiceModal(ability, onComplete) {
  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay ability-choice-overlay';
  const attributeOptions = Object.keys(TALENT_ATTRIBUTE_KEYS)
    .map(label => `<option value="${escapeHtml(label)}">${escapeHtml(label)}</option>`)
    .join('');
  overlay.innerHTML = `
    <section class="spell-modal ability-choice-modal" role="dialog" aria-modal="true" aria-labelledby="ability-asi-title">
      <div class="modal-header">
        <div>
          <h3 id="ability-asi-title">Aumento no Valor de Atributo</h3>
          <p>${escapeHtml(ability.title || 'Habilidade')}</p>
        </div>
        <button type="button" class="modal-close" aria-label="Fechar">✖</button>
      </div>
      <div class="modal-body">
        <div class="ability-choice-options">
          <label class="ability-choice-option">
            <input type="radio" name="asi-mode" value="single" checked>
            <span class="ability-choice-option-content"><strong>+2 em um atributo</strong></span>
          </label>
          <label class="ability-choice-option">
            <input type="radio" name="asi-mode" value="split">
            <span class="ability-choice-option-content"><strong>+1 em dois atributos diferentes</strong></span>
          </label>
          <label class="ability-choice-option">
            <input type="radio" name="asi-mode" value="talent">
            <span class="ability-choice-option-content"><strong>Escolher um talento</strong></span>
          </label>
        </div>
        <div class="ability-asi-attributes">
          <select class="ability-asi-first">${attributeOptions}</select>
          <select class="ability-asi-second" hidden>${attributeOptions}</select>
        </div>
      </div>
      <div class="modal-actions">
        <button type="button" class="ability-choice-later">Escolher depois</button>
        <button type="button" class="btn-add btn-save-modal ability-asi-confirm">Confirmar</button>
      </div>
    </section>
  `;
  document.body.appendChild(overlay);
  if (typeof checkScrollLock === 'function') checkScrollLock();

  const modeInputs = overlay.querySelectorAll('input[name="asi-mode"]');
  const firstSelect = overlay.querySelector('.ability-asi-first');
  const secondSelect = overlay.querySelector('.ability-asi-second');
  const confirmButton = overlay.querySelector('.ability-asi-confirm');
  const close = () => {
    overlay.remove();
    if (typeof checkScrollLock === 'function') checkScrollLock();
  };
  const defer = () => {
    ability.asiPending = true;
    saveStateToServer();
    close();
    if (typeof onComplete === 'function') onComplete();
  };
  const updateMode = () => {
    const mode = overlay.querySelector('input[name="asi-mode"]:checked')?.value || 'single';
    const selects = overlay.querySelector('.ability-asi-attributes');
    selects.hidden = mode === 'talent';
    secondSelect.hidden = mode !== 'split';
    confirmButton.disabled = mode === 'split' && firstSelect.value === secondSelect.value;
  };
  modeInputs.forEach(input => input.addEventListener('change', updateMode));
  firstSelect.addEventListener('change', updateMode);
  secondSelect.addEventListener('change', updateMode);
  overlay.querySelector('.modal-close').onclick = defer;
  overlay.querySelector('.ability-choice-later').onclick = defer;
  overlay.addEventListener('click', event => {
    if (event.target === overlay) defer();
  });
  updateMode();

  confirmButton.onclick = () => {
    const mode = overlay.querySelector('input[name="asi-mode"]:checked')?.value || 'single';
    if (mode === 'talent') {
      ability.asiPending = true;
      window.pendingASIAbilityId = ability.id;
      window.pendingASICompletionCallback = onComplete;
      saveStateToServer();
      close();
      setTimeout(() => openAbilityCatalogOverlay(), 0);
      return;
    }

    const selections = mode === 'split'
      ? [firstSelect.value, secondSelect.value]
      : [firstSelect.value];
    if (mode === 'split' && selections[0] === selections[1]) return;

    const bonuses = selections.map(label => ({
      label,
      attributeKey: TALENT_ATTRIBUTE_KEYS[label],
      amount: mode === 'split' ? 1 : 2,
      max: 99
    }));
    const applicationId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const effects = bonuses.map(bonus => addAbilityAttributeBonus(ability, bonus, 'asi'));
    ability.asiApplications = [...(ability.asiApplications || []), { id: applicationId, mode, bonuses }];
    ability.asiPending = false;
    ability.acquisitionEffects = (ability.acquisitionEffects || []).map(effect =>
      effect.source === 'asi' && effects.includes(effect) ? { ...effect, applicationId } : effect
    );
    saveStateToServer();
    close();
    renderActiveTab();
    window.dispatchEvent(new CustomEvent('sheet-updated'));
    showAbilityAcquisitionNotice(ability, effects, onComplete);
  };
}

function completePendingASIWithFeat(feat, runCallback = true) {
  const ability = (state.abilities || []).find(item => String(item.id) === String(window.pendingASIAbilityId));
  if (!ability) return false;
  ability.asiPending = false;
  ability.acquisitionEffects = [...(ability.acquisitionEffects || []), {
    kind: 'talent',
    label: `Talento escolhido: ${feat.title}`,
    source: 'asi'
  }];
  window.pendingASIAbilityId = null;
  const callback = window.pendingASICompletionCallback;
  window.pendingASICompletionCallback = null;
  saveStateToServer();
  if (runCallback && typeof callback === 'function') callback();
  return runCallback ? true : callback;
}

function cancelPendingASISelection() {
  if (!window.pendingASIAbilityId) return;
  const callback = window.pendingASICompletionCallback;
  window.pendingASIAbilityId = null;
  window.pendingASICompletionCallback = null;
  if (typeof callback === 'function') callback();
}

window.processAbilityAcquisition = processAbilityAcquisition;
window.openAbilityASIChoiceModal = openAbilityASIChoiceModal;

function openAbilityChoiceModal(ability, options = {}) {
  const choice = options.choiceKey
    ? getAbilityMechanicChoiceConfigs(ability).find(item => item.key === options.choiceKey)
    : getAbilityChoiceConfig(ability);
  if (!choice) return;

  const savedChoice = choice.key && (ability.choiceSelections || []).find(selection => selection.key === choice.key);
  const legacyChoices = Array.isArray(ability.selectedChoices) ? ability.selectedChoices : [];
  const currentChoices = savedChoice
    ? savedChoice.labels
    : legacyChoices.filter(label => choice.options.some(option => option.label === label));
  const selectableOptions = choice.options.filter(option => {
    if (currentChoices.includes(option.label)) return true;
    const skillState = state.pericias?.[option.label];
    if (choice.mechanic === 'skill-proficiency' && skillState?.treinado) return false;
    if (choice.mechanic === 'skill-expertise' && skillState?.especializacao) return false;
    return true;
  });
  const requiredCount = Math.min(choice.count, selectableOptions.length);
  if (requiredCount < 1) {
    const effect = { kind: 'info', label: 'Todas as opções de perícia já estão aplicadas à ficha.' };
    if (choice.key) {
      ability.choiceSelections = [
        ...(ability.choiceSelections || []).filter(selection => selection.key !== choice.key),
        { key: choice.key, labels: [] }
      ];
    }
    ability.choiceDeferred = false;
    ability.acquisitionEffects = [...(ability.acquisitionEffects || []), { ...effect, source: 'choice' }];
    saveStateToServer();
    renderActiveTab();
    showAbilityAcquisitionNotice(ability, [effect], options.onComplete);
    return;
  }

  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay ability-choice-overlay';
  if (options.zIndex) overlay.style.zIndex = String(options.zIndex);
  overlay.innerHTML = `
    <section class="spell-modal ability-choice-modal" role="dialog" aria-modal="true" aria-labelledby="ability-choice-title">
      <div class="modal-header">
        <div>
          <h3 id="ability-choice-title">${requiredCount > 1 ? `Escolha ${requiredCount} opções` : 'Escolha uma opção'}</h3>
          <p>${escapeHtml(ability.title || 'Habilidade')}</p>
        </div>
        <button type="button" class="modal-close" aria-label="Fechar">✖</button>
      </div>
      <div class="modal-body">
        <p class="ability-choice-instructions">Selecione ${requiredCount > 1 ? `${requiredCount} opções` : 'uma opção'} para esta habilidade.</p>
        <div class="ability-choice-options">
          ${selectableOptions.map((option, index) => {
            const checked = currentChoices.includes(option.label);
            return `
              <label class="ability-choice-option">
                <input type="${requiredCount > 1 ? 'checkbox' : 'radio'}" name="ability-choice" value="${index}" ${checked ? 'checked' : ''}>
                <span class="ability-choice-option-content">
                  <strong>${escapeHtml(option.label)}</strong>
                  ${option.text ? `<span>${escapeHtml(option.text)}</span>` : ''}
                </span>
              </label>
            `;
          }).join('')}
        </div>
        ${requiredCount > 1 ? '<div class="ability-choice-counter" aria-live="polite"></div>' : ''}
      </div>
      <div class="modal-actions">
        <button type="button" class="ability-choice-later">Escolher depois</button>
        <button type="button" class="btn-add btn-save-modal ability-choice-confirm">Confirmar</button>
      </div>
    </section>
  `;
  document.body.appendChild(overlay);
  if (typeof checkScrollLock === 'function') checkScrollLock();

  const close = () => {
    overlay.remove();
    if (typeof checkScrollLock === 'function') checkScrollLock();
  };
  const later = () => {
    ability.choiceDeferred = true;
    saveStateToServer();
    close();
    if (typeof options.onComplete === 'function') options.onComplete();
  };
  const inputs = overlay.querySelectorAll('input[name="ability-choice"]');
  const confirmButton = overlay.querySelector('.ability-choice-confirm');
  const updateSelectionState = () => {
    const selectedCount = overlay.querySelectorAll('input[name="ability-choice"]:checked').length;
    inputs.forEach(input => {
      input.disabled = requiredCount > 1 && !input.checked && selectedCount >= requiredCount;
    });
    confirmButton.disabled = selectedCount !== requiredCount;
    const counter = overlay.querySelector('.ability-choice-counter');
    if (counter) counter.textContent = `Selecionadas: ${selectedCount}/${requiredCount}`;
  };

  inputs.forEach(input => input.addEventListener('change', updateSelectionState));
  updateSelectionState();
  overlay.querySelector('.modal-close').onclick = later;
  overlay.querySelector('.ability-choice-later').onclick = later;
  overlay.addEventListener('click', event => {
    if (event.target === overlay) later();
  });
  confirmButton.onclick = () => {
    const selectedChoices = Array.from(overlay.querySelectorAll('input[name="ability-choice"]:checked'))
      .map(input => selectableOptions[Number(input.value)].label);
    if (selectedChoices.length !== requiredCount) return;
    const effects = applyAbilityChoiceMechanics(ability, selectedChoices, choice);
    if (choice.key) {
      ability.choiceSelections = [
        ...(ability.choiceSelections || []).filter(selection => selection.key !== choice.key),
        { key: choice.key, labels: selectedChoices }
      ];
    } else {
      ability.selectedChoices = selectedChoices;
    }
    ability.choiceDeferred = false;
    saveStateToServer();
    close();
    renderActiveTab();
    if (typeof options.onChoiceChanged === 'function') options.onChoiceChanged(selectedChoices);
    window.dispatchEvent(new CustomEvent('sheet-updated'));
    if (effects.length) {
      showAbilityAcquisitionNotice(ability, effects, () => {
        if (typeof options.onComplete === 'function') options.onComplete();
        else processAbilityAcquisition(ability);
      }, options.zIndex ? Number(options.zIndex) + 1 : undefined);
    } else if (typeof options.onComplete === 'function') {
      options.onComplete();
    } else {
      processAbilityAcquisition(ability);
    }
  };
}

/* ---------------- HABILIDADES (CORRIGIDO: NÃO FOCA SE ESTIVER VAZIO) ---------------- */
function renderAbilities() {
  const inputAntigo = document.getElementById('filterHabs');
  const termoBusca = (inputAntigo?.value || '').toLowerCase();
  const abilityFilters = getQuickListFilters('abilities');
  const abilityCount = state.abilities.length;
  const activeAbilityCount = state.abilities.filter(ability => ability.active).length;

  // 1. Filtra
  const habilidadesFiltradas = state.abilities.filter(a => {
    const text = [a.title, a.description, a.category, a.class, a.subclass].join(' ').toLowerCase();
    return text.includes(termoBusca) && matchesQuickListFilters(a, 'abilities');
  });

  // 2. Agrupamento
  const grupos = { classes: {}, talentos: [], origem: [], outros: [], infusoes: [] };

  habilidadesFiltradas.forEach(hab => {
    if (isInfusionAbility(hab)) {
      grupos.infusoes.push(hab);
      return;
    }

    const cat = (hab.category || "").toLowerCase().trim();
    const classeOriginal = (hab.class || "").trim();
    const classeLower = classeOriginal.toLowerCase();

    if (cat === 'classe' || LISTA_CLASSES_RPG.includes(classeOriginal)) {
      const nomeGrupo = classeOriginal || "Classe Indefinida";
      if (!grupos.classes[nomeGrupo]) grupos.classes[nomeGrupo] = [];
      grupos.classes[nomeGrupo].push(hab);
    } else if (cat.includes('talento') || classeLower === 'talentos') {
      grupos.talentos.push(hab);
    } else if (cat.includes('antecedente') || cat.includes('raça')) {
      grupos.origem.push(hab);
    } else {
      grupos.outros.push(hab);
    }
  });

  let htmlFinal = `
    <div class="abilities-view">
      <div class="ability-status-filters" role="group" aria-label="Filtrar habilidades">
        <button type="button" class="ability-status-filter ${abilityFilters.active ? '' : 'selected'}" data-ability-status-filter="all" aria-pressed="${!abilityFilters.active}">
          <span>Todas</span><span class="ability-status-count">${abilityCount}</span>
        </button>
        <button type="button" class="ability-status-filter ${abilityFilters.active ? 'selected' : ''}" data-ability-status-filter="active" aria-pressed="${Boolean(abilityFilters.active)}">
          <span>Ativas</span><span class="ability-status-count">${activeAbilityCount}</span>
        </button>
      </div>

      <div class="abilities-heading-row">
        <h2>Minhas Habilidades</h2>
        <span class="ability-active-filter-label ${abilityFilters.active ? '' : 'hidden'}">Filtrando: Ativas</span>
      </div>

      ${renderListToolbar(
        'abilities',
        'filterHabs',
        'Pesquisar habilidades...',
        termoBusca,
        '<button id="botOpenCatalogHab" class="list-toolbar-add" title="Adicionar habilidade" aria-label="Adicionar habilidade">+</button>'
      )}
      <div class="ability-dice-tools">${getHeaderDiceHtml('Dados Puros')}</div>
      <div class="abilities-list">
  `;

  // Se tem busca, força expandir. Se não, força fechar.
  const forceExpand = termoBusca.length > 0;

  let temConteudo = false;
  Object.keys(grupos.classes).sort().forEach(nomeClasse => {
    const lista = sortOrganizedList(grupos.classes[nomeClasse], 'abilities');
    if (lista.length > 0) {
      htmlFinal += renderAbilitySection(`Habilidades de ${nomeClasse}`, lista, `class-${nomeClasse}`, forceExpand, false);
      temConteudo = true;
    }
  });

  if (grupos.infusoes.length > 0) {
    htmlFinal += renderAbilitySection("Infusões", sortOrganizedList(grupos.infusoes, 'abilities'), "infusoes", forceExpand, false);
    temConteudo = true;
  }

  if (grupos.talentos.length > 0) { htmlFinal += renderAbilitySection("Talentos", sortOrganizedList(grupos.talentos, 'abilities'), "talentos", forceExpand); temConteudo = true; }
  if (grupos.origem.length > 0) { htmlFinal += renderAbilitySection("Traços Raciais & Origem", sortOrganizedList(grupos.origem, 'abilities'), "origem", forceExpand, false); temConteudo = true; }
  if (grupos.outros.length > 0) { htmlFinal += renderAbilitySection("Outras Habilidades", sortOrganizedList(grupos.outros, 'abilities'), "outros", forceExpand); temConteudo = true; }

  if (!temConteudo) {
    htmlFinal += `
      <div class="ability-empty-state">
        <strong>Nenhuma habilidade encontrada</strong>
        <p>Nenhuma habilidade corresponde aos filtros ou à pesquisa.</p>
        <button type="button" data-ability-status-filter="all">Mostrar Todas</button>
      </div>
    `;
  }
  htmlFinal += `</div></div>`;

  conteudoEl.innerHTML = htmlFinal;

  document.getElementById('botOpenCatalogHab').addEventListener('click', () => openAbilityCatalogOverlay());
  conteudoEl.querySelectorAll('[data-ability-status-filter]').forEach(button => {
    button.addEventListener('click', () => {
      const filters = getQuickListFilters('abilities');
      filters.active = button.dataset.abilityStatusFilter === 'active';
      saveQuickListFilters('abilities', filters);
      renderAbilities();
    });
  });

  bindAbilityEvents();
  bindAbilitySectionEvents();
  bindOrganizationControls('abilities', renderAbilities);
  bindListToolbar('abilities', renderAbilities);
  bindHeaderDiceEvents();

  // --- CORREÇÃO DO FOCO AUTOMÁTICO ---
  const novoInput = document.getElementById('filterHabs');
  if (novoInput) {
    // Só foca se o usuário já estiver digitando algo
    if (novoInput.value.length > 0) {
      novoInput.focus();
      const len = novoInput.value.length;
      novoInput.setSelectionRange(len, len);
    }
    novoInput.oninput = renderAbilities;
  }
}

function bindAbilitySectionEvents() {
  document.querySelectorAll('.toggle-section-header').forEach(header => {
    header.addEventListener('click', (e) => {
      e.preventDefault();

      const key = header.getAttribute('data-key');
      const current = header.getAttribute('aria-expanded') !== 'true';
      state.collapsedSections[key] = !current;
      saveLocalUiState();

      // REMOVIDO: saveStateToServer(); <-- NÃO SALVAR NO SERVER

      // Atualiza DOM direto
      const contentDiv = header.nextElementSibling;

      if (contentDiv) {
        if (state.collapsedSections[key]) {
          contentDiv.classList.add('hidden');
          header.closest('.hab-section-group')?.classList.remove('open');
          header.setAttribute('aria-expanded', 'false');
        } else {
          contentDiv.classList.remove('hidden');
          header.closest('.hab-section-group')?.classList.add('open');
          header.setAttribute('aria-expanded', 'true');
        }
      }
    });
  });
}





/* =============================================================
   CORREÇÃO: Eventos de Habilidades (Fix ID String)
============================================================= */
function bindAbilityEvents() {
  // Itera sobre todos os cards de habilidade renderizados
  document.querySelectorAll('.hab-card').forEach(card => {
    // CORREÇÃO: Removemos o Number() pois o ID gerado por uid() é String
    const habId = card.getAttribute('data-id');

    // Função auxiliar para achar a habilidade garantindo comparação de String
    const findHab = () => state.abilities.find(h => String(h.id) === String(habId));

    // =================================================================
    // 1. EXPANDIR / COLAPSAR CARD
    // =================================================================
    const header = card.querySelector('.card-header');
    if (header) {
      header.onclick = (ev) => {
        // Impede que o card feche se clicar no checkbox, no dado ou nos botões de ação
        if (ev.target.closest('.check-ativar') ||
          ev.target.closest('.card-state') ||
          ev.target.closest('.favorite-toggle') ||
          ev.target.closest('.dice-img') ||
          ev.target.closest('a')) {
          return;
        }

        const hab = findHab();
        if (hab) {
          hab.expanded = !hab.expanded;
          rememberExpanded('abilities', habId, hab.expanded);

          // Atualização DOM direta para performance
          const body = card.querySelector('.card-body');
          const caret = card.querySelector('.caret');

          if (hab.expanded) {
            body.classList.remove('hidden');
            card.classList.add('expanded');
            if (caret) (caret.querySelector('.chevron') || caret).textContent = '▾';
          } else {
            body.classList.add('hidden');
            card.classList.remove('expanded');
            if (caret) (caret.querySelector('.chevron') || caret).textContent = '▸';
          }

          // saveStateToServer(); 
        }
      };
    }

    // =================================================================
    // 2. CHECKBOX DE ATIVAÇÃO
    // =================================================================
    const chk = card.querySelector('.hab-activate');
    if (chk) {
      chk.onchange = (ev) => {
        window.travarTelaParaClique();
        const hab = findHab();
        if (hab) {
          hab.active = ev.target.checked;
          saveStateToServer();

          // Defesa sem Armadura de Barbaro e Monge nao somam: a CA usa a maior.
          if (typeof atualizarAC === 'function') atualizarAC();
          if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
          if (state.activeTab === 'Mag. Preparadas') renderActiveTab();
          if (state.activeTab === 'Habilidades' && getQuickListFilters('abilities').active) renderAbilities();
        }
      };
      chk.onclick = (e) => e.stopPropagation();
    }

    // =================================================================
    // 3. REMOVER HABILIDADE
    // =================================================================
    const btnRemover = card.querySelector('.remover-hab');
    if (btnRemover) {
      btnRemover.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();

        // Remove do array comparando string
        removeTalentAttributeBonus(findHab());
        state.abilities = state.abilities.filter(h => String(h.id) !== String(habId));

        card.style.transition = 'opacity 0.2s';
        card.style.opacity = '0';
        setTimeout(() => card.remove(), 200);

        saveStateToServer();

        if (typeof atualizarAC === 'function') atualizarAC();
        window.dispatchEvent(new CustomEvent('sheet-updated'));
      };
    }

    // =================================================================
    // 4. EDITAR HABILIDADE (CORREÇÃO APLICADA AQUI TAMBÉM)
    // =================================================================
    const btnEditar = card.querySelector('.editar-hab');
    if (btnEditar) {
      btnEditar.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const hab = findHab();
        if (hab) openNewAbilityModal(hab);
      };
    }

    const btnEscolha = card.querySelector('.ability-choice-button');
    if (btnEscolha) {
      btnEscolha.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const hab = findHab();
        if (!hab) return;
        if (bonusFlexivelRacaPendente(hab)) openRaceFlexBonusModal(hab);
        else if (getAbilityScoreIncreaseConfig(hab)) openAbilityASIChoiceModal(hab);
        else openAbilityChoiceModal(hab);
      };
    }

    // 5. EVENTO HÍBRIDO (DADO)
    const diceImg = card.querySelector('.dice-img');
    if (diceImg) {
      // Clique Esquerdo
      diceImg.addEventListener('click', (e) => {
        const hab = findHab();
        if (!hab) return;

        let exprAtk = null;
        if (hab.useStandardAttack) {
          const prof = parseInt(document.getElementById('proficienciaValor')?.textContent || 2);
          const mod = typeof getAttributeMod === 'function' ? getAttributeMod(hab.attackAttribute || 'Força') : 0;
          const extra = parseInt(hab.attackBonus) || 0;
          exprAtk = `1d20 + ${prof + mod + extra}`;
        } else if (hab.attackBonus && hab.attackBonus.trim() !== '') {
          exprAtk = `1d20 + ${parseInt(hab.attackBonus)}`;
        }
        const spanDano = card.querySelector('.spell-damage span');
        const exprDano = spanDano ? spanDano.textContent : hab.damage;

        const atkRes = exprAtk ? rollDiceWithAdvantage(exprAtk, 0, desvantagemAutomatica('ataque').qtd) : null;
        const dmgRes = rollDiceExpression(exprDano);
        showCombatResults(hab.title, atkRes, dmgRes);
      });

      // Clique Direito
      if (typeof window.addLongPressListener === 'function') {
        window.addLongPressListener(diceImg, (e) => {
          const hab = findHab();
          if (!hab) return;

          let exprAtk = null;
          if (hab.useStandardAttack) {
            const prof = parseInt(document.getElementById('proficienciaValor')?.textContent || 2);
            const mod = typeof getAttributeMod === 'function' ? getAttributeMod(hab.attackAttribute || 'Força') : 0;
            const extra = parseInt(hab.attackBonus) || 0;
            exprAtk = `1d20 + ${prof + mod + extra}`;
          } else if (hab.attackBonus && hab.attackBonus.trim() !== '') {
            const bonusLimpo = hab.attackBonus.replace('+', '').trim();
            exprAtk = `1d20 + ${parseInt(bonusLimpo)}`;
          }

          const spanDano = card.querySelector('.spell-damage span');
          const exprDano = spanDano ? spanDano.textContent : hab.damage;

          window.abrirMenuRolagem(e, hab.title, exprAtk, exprDano);
        });
      }
    }
  });
}

// --- FUNÇÃO DE ABERTURA DO CATÁLOGO DE HABILIDADES (CORRIGIDA PARA SALVAR CATEGORIA) ---
/* ---------------- FORMATAR CARD DE MAGIA (COM SUPORTE A RAJADA MÍSTICA) ---------------- */
function formatMySpellCard(s) {
  const isBloodCurse = s.isBloodCurse || isBloodCurseAbility(s);
  const baseLevel = parseInt(s.levelNumber, 10) || 0;
  const selectedCircle = Math.max(baseLevel, parseInt(s.selectedCircle, 10) || baseLevel);
  const levelText = isBloodCurse ? 'Maldição' : (baseLevel === 0 ? 'Truque' : `${selectedCircle}º Círculo`);
  const levelTag = `<span class="spell-tag tag-level">${escapeHtml(levelText)}</span>`;
  const concTag = s.concentration ? '<span class="spell-tag tag-conc" title="Requer concentração">C</span>' : '';
  const ritTag = s.ritual ? '<span class="spell-tag tag-ritual" title="Pode ser feita como ritual">R</span>' : '';
  const caretSymbol = '▸';
  const origem = origemDaMagia(s);
  const valores = isBloodCurse ? null : valoresConjuracaoDaMagia(s);
  const resolucao = isBloodCurse ? '' : tipoResolucaoMagia(s);
  const formula = isBloodCurse ? (s.damage || '') : formulaExibicaoMagia(s, selectedCircle);
  const temFormula = formulaMagiaValida(formula);
  const textoUpcast = isBloodCurse ? '' : textoUpcastMagia(s, selectedCircle);
  const regraRitual = isBloodCurse ? '' : regraRitualDaMagia(s);

  let levelOptions = '';
  if (baseLevel > 0) {
    for (let i = baseLevel; i <= 9; i++) {
      const label = i === baseLevel ? `${i}º (Base)` : `${i}º Círculo`;
      levelOptions += `<option value="${i}" ${i === selectedCircle ? 'selected' : ''}>${label}</option>`;
    }
  }

  const castControlsHTML = isBloodCurse ? `
      <div class="cast-controls curse-controls">
          <label class="cast-label" for="curse-amplify-${s.id}">
            <input type="checkbox" id="curse-amplify-${s.id}" class="curse-amplify-toggle" data-id="${s.id}">
            Ampliar (cobra vida: dado de Hemomancia necrótico)
          </label>
          <button type="button" class="btn-add curse-use-button" data-id="${s.id}">Usar maldição</button>
      </div>
  ` : `
      <div class="cast-controls upcast-bar">
          ${baseLevel > 0 ? `
          <label class="cast-label upcast-label" for="spell-slot-${s.id}">Círculo:</label>
          <select id="spell-slot-${s.id}" class="slot-select upcast-select spell-slot-selector" data-id="${s.id}" aria-label="Círculo para conjurar ${escapeHtml(s.name || 'magia')}">
              ${levelOptions}
          </select>` : ''}
          ${s.concentration ? '<span class="spell-tag tag-conc" title="Requer concentração">Concentração</span>' : ''}
          ${s.ritual && regraRitual ? `<label class="cast-label" for="spell-ritual-${s.id}"><input type="checkbox" id="spell-ritual-${s.id}" class="spell-ritual-toggle" data-id="${s.id}"> Ritual (sem espaço${regraRitual === 'grimorio' ? ', pelo grimório' : regraRitual === 'concedido' ? `, pela origem: ${ORIGENS_MAGIA[origem] || 'concedida'}` : ''})</label>` : ''}
          ${s.ritual && !regraRitual ? '<span class="cast-label" title="A classe gravada nesta magia não conjura ritual. Se ela veio de raça, antecedente ou habilidade, marque a origem no editor.">Ritual não disponível para esta classe</span>' : ''}
          <button type="button" class="btn-add spell-cast-button" data-id="${s.id}">Conjurar</button>
      </div>
      ${textoUpcast ? `<div class="spell-upcast-note" data-upcast-note>Em ${selectedCircle}º círculo: ${escapeHtml(textoUpcast)}</div>` : '<div class="spell-upcast-note" data-upcast-note style="display:none;"></div>'}
  `;

  const createSpec = (label, val, isHighlight = false, specKey = '') => {
    if (val === undefined || val === null || String(val).trim() === '') return '';
    const valClass = ['spec-val', String(val) === '-' ? 'muted' : '', isHighlight ? 'highlight' : ''].filter(Boolean).join(' ');
    return `<div class="spec-box"><span class="spec-label">${label}</span><span class="${valClass}"${specKey ? ` data-spec="${specKey}"` : ''} title="${escapeHtml(String(val))}">${escapeHtml(String(val))}</span></div>`;
  };

  const cdTexto = valores && resolucao === 'resistencia'
    ? `${s.attrs?.resistencia || ''} CD ${valores.cd}`.trim()
    : (s.attrs?.resistencia || '');
  const specsGridHTML = `
    <div class="spell-specs-grid">
      ${createSpec('Tempo', s.attrs?.execucao)}
      ${createSpec('Alcance', s.attrs?.alcance)}
      ${createSpec('Duração', isBloodCurse ? s.attrs?.duracao : duracaoExibicaoMagia(s, selectedCircle), false, 'duracao')}
      ${createSpec('Área', s.attrs?.area)}
      ${createSpec('Alvo', isBloodCurse ? s.attrs?.alvo : alvoExibicaoMagia(s, selectedCircle), false, 'alvo')}
      ${createSpec('Resistência', cdTexto, true)}
      ${valores && (resolucao === 'ataque' || resolucao === 'arma') ? createSpec('Ataque', `${valores.ataque >= 0 ? '+' : ''}${valores.ataque}`, true) : ''}
    </div>
  `;

  const temComponentes = s.components?.V || s.components?.S || s.components?.M;
  const compHTML = `
    <div class="comp-card">
      <span class="spec-label">Componentes</span>
      <div class="comp-letters">
        ${s.components?.V ? '<span class="comp-badge-letter" title="Verbal">V</span>' : ''}
        ${s.components?.S ? '<span class="comp-badge-letter" title="Somático">S</span>' : ''}
        ${s.components?.M ? '<span class="comp-badge-letter" title="Material">M</span>' : ''}
        ${!temComponentes ? '<span class="comp-empty">Não informado</span>' : ''}
      </div>
      <div class="comp-material-text">${s.material ? escapeHtml(s.material) : 'Sem componente material.'}</div>
    </div>
  `;

  const tipo = tipoConjuracaoDaMagia(s);
  const contaCheckHTML = isBloodCurse ? '' : `
      <div class="spell-count-controls">
        <label class="cast-label" for="spell-origin-${s.id}">Origem
          <select id="spell-origin-${s.id}" class="spell-origin-select" data-id="${s.id}" aria-label="Origem de ${escapeHtml(s.name || 'magia')}">
            ${Object.entries(ORIGENS_MAGIA).map(([valor, rotulo]) =>
              `<option value="${valor}" ${valor === origem ? 'selected' : ''}>${rotulo}</option>`).join('')}
          </select>
        </label>
        ${tipo === 'preparadas' || baseLevel > 0 ? `
        <label class="cast-label" for="spell-count-prepared-${s.id}">
          <input type="checkbox" id="spell-count-prepared-${s.id}" class="spell-count-toggle" data-id="${s.id}" data-field="contaPreparadas" ${magiaContaPreparadas(s) ? 'checked' : ''}>
          Conta no limite de preparadas
        </label>` : ''}
        ${tipo !== 'preparadas' || baseLevel === 0 ? `
        <label class="cast-label" for="spell-count-known-${s.id}">
          <input type="checkbox" id="spell-count-known-${s.id}" class="spell-count-toggle" data-id="${s.id}" data-field="contaConhecidas" ${magiaContaConhecidas(s) ? 'checked' : ''}>
          Conta no limite de conhecidas/truques
        </label>` : ''}
      </div>
  `;

  const subtituloClasse = s.spellClass
    ? `${escapeHtml(String(s.spellClass).split(',').map(parte => nomeExibicaoClasse(parte.trim())).join(', '))}${origem === 'fora-da-classe' ? ' (fora da classe)' : ''}`
    : (s.origemCatalogo ? escapeHtml(nomeSemFonteInglesa(s.origemCatalogo)) : '');

  return `
      <div class="card spell-card ${s.expanded ? 'expanded' : ''} ${isBloodCurse ? 'blood-curse-card' : ''}" data-id="${s.id}">
        <div class="card-header card-header-compact spell-header">
          <div class="card-toggle spell-left" data-id="${s.id}">
            <span class="spell-caret-btn" aria-hidden="true">${renderSpellImage(s, 'card-caret-icon')}<span class="chevron">${caretSymbol}</span></span>
            <div class="card-title-group">
              <div class="card-title-row">
                <div class="card-title spell-title">${escapeHtml(s.name || 'Magia sem nome')}</div>
                <div class="spell-tags">${levelTag}${concTag}${ritTag}</div>
              </div>
              <div class="card-sub spell-subtitle">
                ${renderSpellSchoolIcon(s)}
                <span class="spell-subtitle-text">${escapeHtml(nomeSemFonteInglesa(s.school) || 'Escola não informada')}${subtituloClasse ? ` • ${subtituloClasse}` : ''}</span>
              </div>
            </div>
          </div>

          <div class="card-actions spell-right">
            ${favoriteButtonHtml(s, 'spells')}
            ${temFormula ? `
            <div class="roll-inline-group">
              <span class="dynamic-damage-text roll-dice-text">${escapeHtml(formula)}</span>
              <button type="button" class="roll-dice-btn spell-roll-button" aria-label="Conjurar e rolar ${escapeHtml(formula)} para ${escapeHtml(s.name || 'magia')}" title="Conjurar e rolar ${escapeHtml(formula)}">
                ${SPELL_D20_ICON}
              </button>
            </div>` : isBloodCurse ? `
            <button type="button" class="btn-add curse-use-button" data-id="${s.id}" aria-label="Usar ${escapeHtml(s.name || 'maldição')}">Usar</button>` : `
            <button type="button" class="btn-add spell-cast-button spell-cast-header" data-id="${s.id}" aria-label="Conjurar ${escapeHtml(s.name || 'magia')}">Conjurar</button>`}
            <label class="card-state" title="${s.active ? 'Remover das preparadas' : 'Preparar magia'}" aria-label="${s.active ? 'Remover das preparadas' : 'Preparar magia'}">
              <input class="spell-activate" type="checkbox" data-id="${s.id}" ${s.active ? 'checked' : ''}/>
              <span class="card-state-label" aria-hidden="true">${s.active ? '✓' : '+'}</span>
            </label>
          </div>
        </div>

        <div class="card-body" style="${s.expanded ? '' : 'display:none;'}">
            ${specsGridHTML}
            <div class="comp-art-row">
              ${compHTML}
              <div class="spell-art-frame" title="Ilustração: ${escapeHtml(s.name || 'magia')}">${renderSpellImage(s, 'spell-card-art-image')}</div>
            </div>
            <div class="spell-desc-box">
              ${s.description ? formatRichDescription(s.description) : '<em style="color:#666;">Sem descrição.</em>'}
              ${s.higherLevels ? `<div class="higher-levels-note"><strong>Em Níveis Superiores.</strong> ${formatRichDescription(s.higherLevels)}</div>` : ''}
            </div>
            ${castControlsHTML}
            ${contaCheckHTML}
            <div class="spell-card-footer">
                <button type="button" class="footer-action-link remover-spell" data-id="${s.id}">Remover</button>
                <button type="button" class="footer-action-link editar-spell" data-id="${s.id}">Editar</button>
            </div>
        </div>
      </div>
  `;
}

/* ---------------- PARTE 1: RENDERIZAR LISTA DE MAGIAS ---------------- */



/* =============================================================
   CORREÇÃO CRÍTICA: Evento de Atualização com "Guarda de Foco"
   (Evita que a tela pisque ou trave enquanto você digita)
============================================================= */
window.addEventListener('sheet-updated', () => {
  // Mantém as atualizações da Esquerda e da DT...
  if (typeof calculateSpellDC === 'function') {
    state.dtMagias = calculateSpellDC();
    const inputDT = document.getElementById('dtMagiasInput');
    if (inputDT) inputDT.value = state.dtMagias;
  }
  if (typeof atualizarAC === 'function') atualizarAC();
  if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();

  // =================================================================
  // O BLOQUEIO ABSOLUTO: Se estiver clicando, NADA redesenha a direita.
  // =================================================================
  if (window.isUserInteracting) {
    console.log("Servidor tentou atualizar, mas o usuário está clicando. Ignorado.");
    return;
  }

  // Se a trava estiver desligada, atualiza normalmente:
  if (['Magias', 'Mag. Preparadas', 'Habilidades', 'Combate', 'Inventário', 'Descrição'].includes(state.activeTab)) {
    const activeElement = document.activeElement;
    const isTyping = activeElement && (activeElement.tagName === 'INPUT' || activeElement.tagName === 'TEXTAREA');
    const isInsideContent = document.querySelector('.lado-direito').contains(activeElement);

    if (isTyping && isInsideContent) return;

    const scrollContainer = document.querySelector('.lado-direito .conteudo') || document.querySelector('.lado-direito');
    const savedScroll = scrollContainer ? scrollContainer.scrollTop : 0;

    renderActiveTab();

    if (scrollContainer) scrollContainer.scrollTop = savedScroll;
  }
});

/* =============================================================
   RENDERIZAÇÃO DE SLOTS (ATUALIZADA)
============================================================= */

function initSpellSlotsState() {
  if (!state.spellSlots) state.spellSlots = {};
  if (!state.customResources) state.customResources = [];
  if (!state.classResources || typeof state.classResources !== 'object') state.classResources = {};

  // Chaves padrão do sistema
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'pact', 'pact_alma', 'ki', 'furia', 'sorcery', 'mutagen', 'blood_curse', 'infusions'];

  // Adiciona chaves para recursos customizados usando prefixo seguro "custom_"
  // Isso impede que um botão chamado "1 slot" afete a chave "1"
  state.customResources.forEach((res, idx) => {
    keys.push(`custom_${idx}`);
  });

  keys.forEach(k => {
    if (!state.spellSlots[k]) state.spellSlots[k] = { status: [], max: 0, used: 0 };
    if (!Array.isArray(state.spellSlots[k].status)) state.spellSlots[k].status = [];
  });
}


/* Recursos de classe gerados pela classe/subclasse da ficha.
   O gasto fica em state.classResources; os customizados nao sao tocados. */
function gerarRecursosClasse() {
  const niveis = state.niveisClasses || {};
  const nivelDe = chave => parseInt(niveis[chave], 10) || 0;
  const nivelTotal = Object.values(niveis).reduce((acc, n) => acc + (parseInt(n, 10) || 0), 0);
  const proficiencia = typeof window.calcularProficiencia === 'function'
    ? window.calcularProficiencia(nivelTotal || 1)
    : Math.floor(((nivelTotal || 1) - 1) / 4) + 2;
  const mod = chave => {
    const bruto = parseInt(state.atributos?.[chave], 10);
    return Math.floor(((Number.isNaN(bruto) ? 10 : bruto) - 10) / 2);
  };
  const recursos = [];
  const adicionar = (key, nome, max, recarga, origem) => {
    if (max > 0 && !recursos.some(r => r.key === key)) {
      recursos.push({ key, nome, max, recarga, origem });
    }
  };

  if (nivelDe('bardo') >= 1) {
    adicionar('bardo-inspiracao', 'Inspiração de Bardo', Math.max(1, mod('n4')),
      nivelDe('bardo') >= 5 ? 'curto' : 'longo', 'Bardo');
  }
  if (nivelDe('clerigo') >= 2) {
    const n = nivelDe('clerigo');
    adicionar('clerigo-canalizar', 'Canalizar Divindade', n >= 18 ? 3 : (n >= 6 ? 2 : 1), 'curto', 'Clérigo');
  }
  if (nivelDe('druida') >= 2) {
    adicionar('druida-forma-selvagem', 'Forma Selvagem',
      nivelDe('druida') >= 20 ? 99 : 2, 'curto', 'Druida');
  }
  if (nivelDe('guerreiro') >= 1) {
    adicionar('guerreiro-retomar-folego', 'Retomar o Fôlego', 1, 'curto', 'Guerreiro');
  }
  if (nivelDe('guerreiro') >= 2) {
    adicionar('guerreiro-surto', 'Surto de Ação', nivelDe('guerreiro') >= 17 ? 2 : 1, 'curto', 'Guerreiro');
  }
  if (nivelDe('guerreiro') >= 9) {
    const n = nivelDe('guerreiro');
    adicionar('guerreiro-indomavel', 'Indomável', n >= 17 ? 3 : (n >= 13 ? 2 : 1), 'longo', 'Guerreiro');
  }
  if (nivelDe('paladino') >= 1) {
    adicionar('paladino-sentido-divino', 'Sentido Divino', 1 + Math.max(0, mod('n4')), 'longo', 'Paladino');
  }
  if (nivelDe('paladino') >= 2) {
    adicionar('paladino-cura-pelas-maos', 'Cura pelas Mãos (PV)', nivelDe('paladino') * 5, 'longo', 'Paladino');
  }
  if (nivelDe('paladino') >= 3) {
    adicionar('paladino-canalizar', 'Canalizar Divindade', 1, 'curto', 'Paladino');
  }
  if (nivelDe('artifice') >= 7) {
    adicionar('artifice-lampejo', 'Lampejo de Genialidade', Math.max(1, mod('n5')), 'longo', 'Artífice');
  }
  if (nivelDe('ladino') >= 20) {
    adicionar('ladino-golpe-de-sorte', 'Golpe de Sorte', 1, 'curto', 'Ladino');
  }

  // Habilidades de classe/subclasse com recarga escrita na ficha.
  const normalizar = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const jaContados = ['canalizar divindade', 'forma selvagem', 'inspiracao de bardo',
    'retomar o folego', 'surto de acao', 'indomavel', 'sentido divino',
    'cura pelas maos', 'lampejo de genialidade', 'golpe de sorte', 'furia',
    'pontos de ki', 'pontos de feiticaria', 'magia de pacto', 'infusoes conhecidas',
    'inspiracao bardica', 'fonte de inspiracao', 'inspiracao superior', 'imposicao de maos', 'cantico de descanso',
    'magia do pacto', 'fonte de magia', 'restauracao magica',
    'modelo de armadura', 'segundo folego', 'maldicao de sangue'];
  (state.abilities || []).forEach(hab => {
    let recargaTexto = normalizar(hab.recharge);
    if (!recargaTexto.includes('descanso')) {
      // Caracteristica vinda do modal de classe nao tem campo de recarga:
      // le do texto quando ele diz uso unico ou usos por descanso.
      const descricao = normalizar(String(hab.description || '').replace(/<[^>]*>/g, ' '));
      const usoPorDescanso = /(uma vez|1 vez|usos iguais|nao pode usar[^.]*novamente|recupera[^.]*descanso|usos?[^.]*por descanso)/.test(descricao);
      if (!descricao.includes('descanso') || !usoPorDescanso) return;
      recargaTexto = descricao;
    }
    const titulo = normalizar(hab.title).replace(/^\[nivel \d+\]\s*/, '');
    if (jaContados.some(nome => titulo.includes(nome))) return;
    const classeChave = normalizar(hab.class);
    const categoriaChave = normalizar(hab.category);
    const semClasse = ['raca', 'antecedente', 'talento', 'talentos', 'geral'].includes(classeChave)
      || ['raca', 'antecedente', 'talento', 'geral'].includes(categoriaChave);
    if (classeChave && !semClasse && nivelDe(classeChave) <= 0) return;
    const usosProficiencia = recargaTexto.includes('bonus de proficiencia') || normalizar(hab.recharge).includes('proficiencia');
    const nivelClasse = nivelDe(classeChave);
    let usos = usosProficiencia ? proficiencia : 1;
    const usosEscritos = normalizar(hab.recharge).match(/(\d+)\s*(?:usos?\s*)?(?:por|\/)\s*descanso/);
    if (usosEscritos) usos = Math.max(1, parseInt(usosEscritos[1], 10) || 1);
    if (titulo.includes('superioridade em combate')) {
      usos = nivelClasse >= 15 ? 6 : nivelClasse >= 7 ? 5 : 4;
    } else if (titulo.includes('tiro arcano')) usos = 2;
    else if (titulo.includes('espirito de luta')) usos = 3;
    else if (titulo.includes('manobra de protecao')) usos = Math.max(1, mod('n1'));
    const key = `hab-${classeChave}-${normalizar(hab.subclass)}-${titulo}`.replace(/[^a-z0-9]+/g, '-');
    const origemRecurso = categoriaChave === 'raca' || classeChave === 'raca'
      ? (hab.subclass || state.raca || 'Raça')
      : [nomeExibicaoClasse(hab.class), hab.subclass].filter(Boolean).join(' · ');
    adicionar(key, hab.title.replace(/^\[Nível \d+\]\s*/i, ''),
      usos,
      recargaTexto.includes('curto') ? 'curto' : 'longo',
      origemRecurso);
  });

  return recursos;
}
window.gerarRecursosClasse = gerarRecursosClasse;

function contadorRecursoHabilidadeHtml(a) {
  const norm = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^\[nivel \d+\]\s*/, '').trim();
  const titulo = norm(a?.title);
  const aliases = { 'inspiracao bardica': 'inspiracao de bardo', 'fonte de inspiracao': 'inspiracao de bardo', 'inspiracao superior': 'inspiracao de bardo', 'segundo folego': 'retomar o folego', 'imposicao de maos': 'cura pelas maos (pv)' };
  const alvo = aliases[titulo] || titulo;
  const recursos = gerarRecursosClasse();
  const daMesmaOrigem = r => {
    const origem = norm(String(r.origem || '').split('·')[0]);
    return origem && (origem === norm(nomeExibicaoClasse(a?.class)) || origem === norm(a?.class)
      || origem === norm(a?.subclass) || origem === norm(state?.raca));
  };
  const recurso = recursos.find(r => norm(r.nome) === alvo && daMesmaOrigem(r))
    || recursos.find(r => norm(r.nome) === alvo)
    || recursos.find(r => (alvo.includes(norm(r.nome)) || norm(r.nome).includes(alvo)) && daMesmaOrigem(r))
    || recursos.find(r => alvo.includes(norm(r.nome)) || norm(r.nome).includes(alvo));
  if (!recurso) return '';
  const gasto = Math.min(recurso.max, Math.max(0, parseInt(state.classResources?.[recurso.key]?.used, 10) || 0));
  const restantes = recurso.max >= 99 ? 'Ilimitado' : `${recurso.max - gasto} / ${recurso.max}`;
  return `<div class="ability-resource-counter"><span>Usos: <strong>${restantes}</strong></span><span style="color:#999;font-size:12px">recarga em descanso ${recurso.recarga}</span><button type="button" class="mini-btn-res class-resource-btn" data-class-resource="${escapeHtml(recurso.key)}" data-delta="1" ${gasto >= recurso.max ? 'disabled' : ''}>Gastar</button><button type="button" class="mini-btn-res class-resource-btn" data-class-resource="${escapeHtml(recurso.key)}" data-delta="-1" ${gasto <= 0 ? 'disabled' : ''} aria-label="Recuperar 1 uso">+1</button></div>`;
}
document.addEventListener('click', event => {
  const btn = event.target.closest?.('.ability-resource-counter .class-resource-btn');
  if (!btn || btn.disabled) return;
  event.preventDefault(); event.stopPropagation();
  const recurso = gerarRecursosClasse().find(r => r.key === btn.dataset.classResource);
  if (!recurso) return;
  if (!state.classResources) state.classResources = {};
  const atual = parseInt(state.classResources[recurso.key]?.used, 10) || 0;
  state.classResources[recurso.key] = { used: Math.max(0, Math.min(recurso.max, atual + (parseInt(btn.dataset.delta, 10) || 0))) };
  saveStateToServer(); renderActiveTab();
});

function renderSpellSlotsHTML() {
  initSpellSlotsState();

  // Calcula Recursos Totais das classes (não afeta customizados)
  const recursosTotais = calcularRecursosTotais(state.niveisClasses, state.abilities, state.atributos, state.subclasses);

  // Estado do Accordion
  if (typeof state.isSlotsCollapsed === 'undefined') state.isSlotsCollapsed = false;
  const isCollapsed = state.isSlotsCollapsed;
  const arrowIcon = isCollapsed ? '▸' : '▾';
  const containerClass = isCollapsed ? 'slots-container collapsed' : 'slots-container';

  let html = `<div class="${containerClass}" style="border: 1px solid rgba(156, 39, 176, 0.3); background: #121212;">`;

  html += `
        <div class="slots-header-actions" id="headerSlotsToggle" style="cursor:pointer; user-select:none;">
            <div style="display:flex; align-items:center; gap:8px;">
                <span style="color:#9c27b0; font-size:18px; width:15px;">${arrowIcon}</span>
                <span class="slots-title">Recursos de Classe</span>
            </div>
            <div style="display:flex; gap: 5px; align-items:center;">
                <span class="rest-buttons" style="display:flex; gap:5px;">
                    <button type="button" id="btnShortRestSlots" class="mini-btn-res" title="Descanso curto: pacto, Ki e recursos de descanso curto" style="padding:4px 8px; width:auto; font-size:11px;">Curto</button>
                    <button type="button" id="btnRestSlots" class="mini-btn-res" title="Descanso longo completo" style="padding:4px 8px; width:auto; font-size:11px;">🌙 Longo</button>
                </span>
                <button type="button" id="btnConfigRes" class="btn-config-gear" title="Adicionar/Editar Slots Extras" aria-label="Configurar recursos extras">⚙️</button>
            </div>
        </div>
        
        <div class="slots-body-content">
            <div class="slots-grid">
    `;

  let hasAnySlot = false;

  const renderPips = (key, maxVal, label, colorClass) => {
    if (maxVal > 0) {
      hasAnySlot = true;
      const slotState = state.spellSlots[key];

      // Garante tamanho do array de status
      while (slotState.status.length < maxVal) slotState.status.push(false);
      // Remove excessos se o max diminuiu
      if (slotState.status.length > maxVal) slotState.status = slotState.status.slice(0, maxVal);

      let contentHtml = '';
      if (maxVal >= 99) {
        contentHtml = `<div class="slot-pips"><span style="color:#fff; font-weight:bold; font-size:12px;">ILIMITADO</span></div>`;
      } else {
        let pips = '';
        for (let i = 0; i < maxVal; i++) {
          const isSpent = slotState.status[i];
          // DATA-KEY AQUI É CRUCIAL PARA A SEPARAÇÃO
          pips += `<button type="button" class="slot-pip ${colorClass} ${isSpent ? 'used' : 'available'}" data-key="${key}" data-idx="${i}" aria-pressed="${isSpent}" aria-label="${label}, espaço ${i + 1} de ${maxVal}, ${isSpent ? 'gasto' : 'disponível'}" style="min-width:28px; min-height:28px; padding:6px; background-clip:content-box;"></button>`;
        }
        contentHtml = `<div class="slot-pips" style="flex-wrap: wrap;">${pips}</div>`;
      }

      html += `
                <div class="slot-group ${key === 'pact' ? 'pact-group' : ''}">
                    <div class="slot-label" style="${key === 'pact' ? 'color:#e0aaff;' : ''}">${label}</div>
                    ${contentHtml}
                </div>
            `;
    }
  };

  // 1. Slots Normais (Chaves "1" a "9")
  for (let i = 1; i <= 9; i++) renderPips(String(i), recursosTotais.slots[i - 1], `${i}º Círculo`, '');

  // 2. Pactos separados: Bruxo e Alma Profana nao se misturam.
  // Ficha antiga com gasto so em 'pact' e sem Bruxo: o gasto era da
  // Alma Profana, entao ele migra para a reserva certa.
  if (recursosTotais.pacts.bruxo.qtd === 0 && recursosTotais.pacts.almaProfana.qtd > 0 &&
      (state.spellSlots.pact.status || []).some(Boolean) &&
      !(state.spellSlots.pact_alma.status || []).some(Boolean)) {
    state.spellSlots.pact_alma.status = [...state.spellSlots.pact.status];
    state.spellSlots.pact.status = [];
  }
  if (recursosTotais.pacts.bruxo.qtd > 0) {
    state.spellSlots.pact.level = recursosTotais.pacts.bruxo.nivel;
    state.spellSlots.pact.max = recursosTotais.pacts.bruxo.qtd;
    renderPips('pact', recursosTotais.pacts.bruxo.qtd, `Pacto do Bruxo (${recursosTotais.pacts.bruxo.nivel}º)`, 'pact');
  }
  if (recursosTotais.pacts.almaProfana.qtd > 0) {
    state.spellSlots.pact_alma.level = recursosTotais.pacts.almaProfana.nivel;
    state.spellSlots.pact_alma.max = recursosTotais.pacts.almaProfana.qtd;
    renderPips('pact_alma', recursosTotais.pacts.almaProfana.qtd, `Pacto da Alma Profana (${recursosTotais.pacts.almaProfana.nivel}º)`, 'pact');
  }
  renderPips('ki', recursosTotais.ki, 'Ki', 'ki-pip');
  renderPips('furia', recursosTotais.furia, 'Fúria', 'rage-pip');
  renderPips('sorcery', recursosTotais.sorcery, 'Feitiçaria', 'sorc-pip');
  renderPips('mutagen', recursosTotais.mutagen, 'Mutagênicos', 'mut-pip');
  renderPips('infusions', recursosTotais.infusions, 'Itens Infundidos', 'infusion-pip');
  renderPips('blood_curse', recursosTotais.blood_curse, 'Maldições', 'curse-pip');

  // 3. Recursos Customizados (Chaves "custom_X")
  // Independente do NOME que o usuário der, a chave interna será custom_0, custom_1, etc.
  if (state.customResources && state.customResources.length > 0) {
    state.customResources.forEach((res, idx) => {
      renderPips(`custom_${idx}`, parseInt(res.max), res.name, 'custom-pip');
    });
  }

  const recursosClasse = gerarRecursosClasse();
  if (recursosClasse.length) {
    hasAnySlot = true;
    html += `<div class="class-resources" style="grid-column:1/-1; margin-top:8px;">`;
    recursosClasse.forEach(recurso => {
      const gasto = Math.min(recurso.max, Math.max(0, parseInt(state.classResources?.[recurso.key]?.used, 10) || 0));
      const restantes = recurso.max >= 99 ? 'Ilimitado' : `${recurso.max - gasto} / ${recurso.max}`;
      html += `
        <div class="class-resource-row" style="display:flex; align-items:center; gap:8px; padding:4px 0; border-top:1px solid rgba(255,255,255,0.06);">
          <span style="flex:1; font-size:12px; color:#ddd;">${escapeHtml(recurso.nome)}
            <span style="color:#888;">${escapeHtml(recurso.origem || '')} · recarga em descanso ${recurso.recarga}</span>
          </span>
          <strong style="font-size:12px; color:#fff;">${restantes}</strong>
          <button type="button" class="mini-btn-res class-resource-btn" data-class-resource="${escapeHtml(recurso.key)}" data-delta="1" ${gasto >= recurso.max ? 'disabled' : ''} style="padding:4px 8px; width:auto; font-size:11px;">Gastar</button>
          <button type="button" class="mini-btn-res class-resource-btn" data-class-resource="${escapeHtml(recurso.key)}" data-delta="-1" ${gasto <= 0 ? 'disabled' : ''} aria-label="Recuperar 1 uso de ${escapeHtml(recurso.nome)}" style="padding:4px 8px; width:auto; font-size:11px;">+1</button>
        </div>`;
    });
    html += `</div>`;
  }

  html += `</div>`; // Fecha grid

  // Info Footer
  if (recursosTotais.infoConjuracao.length > 0) {
    html += `<div class="spell-info-footer" style="margin-top:15px; border-top:1px solid rgba(255,255,255,0.1); padding-top:10px;">`;
    const infosUnicas = recursosTotais.infoConjuracao.filter((v, i, a) => a.findIndex(t => (t.classe === v.classe)) === i);
    infosUnicas.forEach(info => {
      let texto = `<strong style="color:#9c27b0;">${escapeHtml(nomeExibicaoClasse(info.classe))}</strong>: `;
      let partes = [];
      const daClasse = spell => info.chave && chaveClasseMagia(spell.spellClass) === info.chave &&
        origemDaMagia(spell) === 'classe' && magiaContaConhecidas(spell);
      if (info.truques !== undefined) {
        const atuais = contarMagiasUnicas(state.spells || [],
          spell => (parseInt(spell.levelNumber, 10) || 0) === 0 && daClasse(spell));
        const acima = atuais > info.truques;
        partes.push(`<span${acima ? ' style="color:#ffb74d;"' : ''}>${atuais} de ${info.truques} Truques</span>`);
      }
      if (info.tipo === 'preparadas') partes.push(`${info.preparadas} Preparadas`);
      else if (info.tipo === 'conhecidas') {
        const atuais = contarMagiasUnicas(state.spells || [],
          spell => (parseInt(spell.levelNumber, 10) || 0) > 0 && daClasse(spell));
        const acima = atuais > (info.conhecidas || 0);
        partes.push(`<span${acima ? ' style="color:#ffb74d;"' : ''}>${atuais} de ${info.conhecidas || 0} Conhecidas</span>`);
      }
      if (info.maldicoes !== undefined) partes.push(`${info.maldicoes} Maldições Conhecidas`);
      if (info.extra) partes.push(info.extra);
      texto += partes.join(' • ');
      html += `<div style="font-size:12px; color:#ccc; margin-bottom:4px;">${texto}</div>`;
    });
    html += `</div>`;
  }

  const limitePreparadas = recursosTotais.infoConjuracao
    .filter(info => info.tipo === 'preparadas')
    .reduce((acc, info) => acc + (parseInt(info.preparadas, 10) || 0), 0);
  if (limitePreparadas > 0) {
    const preparadas = contarPreparadasContaveis();
    if (preparadas > limitePreparadas) {
      html += `<div class="prepared-limit-warning" role="alert" style="font-size:12px; color:#ffb74d; margin-top:8px;">Preparadas acima do limite: ${preparadas} de ${limitePreparadas}. A ficha antiga não foi travada, ajuste quando puder.</div>`;
    }
  }

  html += `</div></div>`;

  if (!hasAnySlot && (!state.customResources || state.customResources.length === 0) && recursosTotais.infoConjuracao.length === 0) return '';
  return html;
}

/* =============================================================
   CORREÇÃO 3: EVENTOS DE SLOTS (ANTI-CLIQUE DUPLO)
============================================================= */
window.aplicarDescansoRecursos = function (tipo) {
  initSpellSlotsState();
  const linhas = [];
  const limpar = (key, rotulo) => {
    const slot = state.spellSlots[key];
    if (!slot) return;
    const gastos = (slot.status || []).filter(Boolean).length;
    slot.status = (slot.status || []).map(() => false);
    if (slot.used) slot.used = 0;
    if (gastos > 0) linhas.push(`${rotulo} restaurado (${gastos})`);
  };
  gerarRecursosClasse().forEach(recurso => {
    if (tipo !== 'longo' && recurso.recarga !== 'curto') return;
    const registro = state.classResources?.[recurso.key];
    const gastos = parseInt(registro?.used, 10) || 0;
    if (registro) registro.used = 0;
    if (gastos > 0) linhas.push(`${recurso.nome} restaurado (${gastos})`);
  });
  if (tipo === 'longo') {
    for (let i = 1; i <= 9; i++) limpar(String(i), `Espaços de ${i}º círculo`);
    limpar('pact', 'Pacto do Bruxo');
    limpar('pact_alma', 'Pacto da Alma Profana');
    limpar('ki', 'Ki');
    limpar('furia', 'Fúria');
    limpar('sorcery', 'Feitiçaria');
    limpar('mutagen', 'Mutagênicos');
    limpar('infusions', 'Itens Infundidos');
    limpar('blood_curse', 'Maldições');
    (state.customResources || []).forEach((res, idx) => limpar(`custom_${idx}`, res.name || 'Recurso'));
  } else {
    limpar('pact', 'Pacto do Bruxo');
    limpar('pact_alma', 'Pacto da Alma Profana');
    limpar('ki', 'Ki');
    limpar('blood_curse', 'Maldições');
    (state.customResources || []).forEach((res, idx) => {
      if (res.rest === 'curto') limpar(`custom_${idx}`, res.name || 'Recurso');
    });
  }
  return linhas;
};

function bindSlotEvents() {
  // 1. Toggle Minimizar
  const headerToggle = document.getElementById('headerSlotsToggle');
  if (headerToggle) {
    // Removemos listener antigo clonando o elemento (truque de limpeza)
    const newHeader = headerToggle.cloneNode(true);
    headerToggle.parentNode.replaceChild(newHeader, headerToggle);

    newHeader.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      state.isSlotsCollapsed = !state.isSlotsCollapsed;
      renderActiveTab(); // Renderiza localmente rápido
      // Não precisa salvar no server apenas por colapsar visualmente
    });
  }

  // 2. Botão Configurar
  const btnConfig = document.getElementById('btnConfigRes');
  if (btnConfig) {
    const newBtn = btnConfig.cloneNode(true);
    btnConfig.parentNode.replaceChild(newBtn, btnConfig);
    newBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openResourceConfigModal();
    });
  }

  // 3. Descansos: longo completo e curto com botão próprio
  const ligarBotaoDescanso = (id, acao) => {
    const btn = document.getElementById(id);
    if (!btn) return;
    const novo = btn.cloneNode(true);
    btn.parentNode.replaceChild(novo, btn);
    novo.onclick = (e) => {
      e.stopPropagation();
      if (typeof acao === 'function') acao();
    };
  };
  ligarBotaoDescanso('btnRestSlots', () => window.realizarDescansoLongo?.());
  ligarBotaoDescanso('btnShortRestSlots', () => window.realizarDescansoCurto?.());

  document.querySelectorAll('.class-resource-btn').forEach(btn => {
    btn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const recurso = gerarRecursosClasse().find(r => r.key === btn.dataset.classResource);
      if (!recurso) return;
      if (!state.classResources) state.classResources = {};
      const atual = parseInt(state.classResources[recurso.key]?.used, 10) || 0;
      const delta = parseInt(btn.dataset.delta, 10) || 0;
      state.classResources[recurso.key] = {
        used: Math.max(0, Math.min(recurso.max, atual + delta))
      };
      saveStateToServer();
      renderActiveTab();
    };
  });

  // 4. CLIQUE NAS BOLINHAS (CORREÇÃO PRINCIPAL)
  document.querySelectorAll('.slot-pip').forEach(pip => {
    pip.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation(); // Impede disparo duplo

      // Ativa o escudo para que o servidor não reverta essa mudança
      window.travarTelaParaClique();

      const key = pip.dataset.key;
      const idx = parseInt(pip.dataset.idx);

      // Garante estrutura
      if (!state.spellSlots[key]) state.spellSlots[key] = { status: [] };
      if (!state.spellSlots[key].status) state.spellSlots[key].status = [];

      // Inverte valor
      const currentVal = !!state.spellSlots[key].status[idx];
      state.spellSlots[key].status[idx] = !currentVal;

      // Feedback Visual INSTANTÂNEO (Antes de salvar)
      if (!currentVal) { // Se estava false, virou true (gastou)
        pip.classList.remove('available');
        pip.classList.add('used');
      } else { // Recuperou
        pip.classList.remove('used');
        pip.classList.add('available');
      }
      pip.setAttribute('aria-pressed', String(!currentVal));

      saveStateToServer();
    };
  });
}

/* ---------------- MODAL CONFIGURAR RECURSOS EXTRAS ---------------- */
function openResourceConfigModal() {
  const existing = document.querySelector('.config-res-modal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay config-res-modal';
  overlay.style.zIndex = '13000';

  // Garante que o array existe
  if (!state.customResources) state.customResources = [];

  const renderList = () => {
    return state.customResources.map((res, idx) => `
            <div class="custom-res-item">
                <div style="flex:1;">
                    <strong style="color:#e0e0e0; font-size:13px;">${escapeHtml(res.name)}</strong>
                    <div style="color:#999; font-size:11px;">Máximo: ${res.max}</div>
                </div>
                <button class="remove-res-btn" data-idx="${idx}" style="background:#b71c1c; border:none; color:white; border-radius:4px; padding:4px 8px; cursor:pointer; font-size:11px;">Remover</button>
            </div>
        `).join('');
  };

  overlay.innerHTML = `
        <div class="spell-modal" style="width:360px;">
            <div class="modal-header">
                <h3>Recursos Extras</h3>
                <button class="modal-close">✖</button>
            </div>
            <div class="modal-body">
                <div style="background:#151515; padding:10px; border-radius:6px; margin-bottom:10px;">
                    <label style="margin-top:0;">Novo Recurso</label>
                    <div style="display:flex; gap:8px; margin-top:5px;">
                        <input id="new-res-name" type="text" placeholder="Nome (ex: Varinha)" style="flex:2;">
                        <input id="new-res-max" type="number" placeholder="Qtd" min="1" style="flex:1;">
                    <label for="new-res-rest" style="align-self:center;">Descanso</label>
                    <select id="new-res-rest" style="flex:1;">
                        <option value="longo">Longo</option>
                        <option value="curto">Curto</option>
                    </select>
                    </div>
                    <button id="btn-add-res" class="btn-add" style="width:100%; margin-top:8px; background:#2e7d32;">+ Adicionar</button>
                </div>
                
                <label>Lista Atual</label>
                <div id="custom-res-list" style="max-height:200px; overflow-y:auto;">
                    ${renderList()}
                </div>
            </div>
        </div>
    `;

  document.body.appendChild(overlay);
  checkScrollLock();

  // Eventos
  overlay.querySelector('.modal-close').onclick = () => { overlay.remove(); checkScrollLock(); };

  // Adicionar
  overlay.querySelector('#btn-add-res').onclick = () => {
    const name = document.getElementById('new-res-name').value.trim();
    const max = parseInt(document.getElementById('new-res-max').value);

    if (name && max > 0) {
      state.customResources.push({ name, max, rest: document.getElementById('new-res-rest')?.value || 'longo' });
      saveStateToServer();
      renderSpells(); // Atualiza a tela de trás

      // Atualiza a lista do modal
      document.getElementById('custom-res-list').innerHTML = renderList();
      document.getElementById('new-res-name').value = '';
      document.getElementById('new-res-max').value = '';

      // Re-bind dos botões de remover
      bindRemoveBtns();
    }
  };

  function bindRemoveBtns() {
    overlay.querySelectorAll('.remove-res-btn').forEach(btn => {
      btn.onclick = (e) => {
        const idx = parseInt(e.target.dataset.idx, 10);
        // Preserva o uso dos outros recursos remapeando as chaves custom_N.
        const usos = (state.customResources || []).map((res, i) =>
          JSON.parse(JSON.stringify(state.spellSlots?.[`custom_${i}`] || { status: [] })));
        state.customResources.splice(idx, 1);
        usos.splice(idx, 1);
        Object.keys(state.spellSlots || {}).forEach(k => {
          if (k.startsWith('custom_')) delete state.spellSlots[k];
        });
        usos.forEach((uso, i) => { state.spellSlots[`custom_${i}`] = uso; });

        saveStateToServer();
        renderSpells();
        document.getElementById('custom-res-list').innerHTML = renderList();
        bindRemoveBtns();
      };
    });
  }

  bindRemoveBtns();
}

// Função global para botões numéricos (+/-) de recursos altos
window.changeResource = (key, delta, max) => {
  if (!state.spellSlots[key]) state.spellSlots[key] = { used: 0 };

  let newUsed = (state.spellSlots[key].used || 0) + delta;

  if (max !== 99 && newUsed > max) newUsed = max;
  if (newUsed < 0) newUsed = 0;

  state.spellSlots[key].used = newUsed;
  saveStateToServer();

  // ATUALIZADO: Renderiza a aba atual
  renderActiveTab();
};

// --- MODAL DE CONFIGURAÇÃO DE SLOTS ---
/* Upcast numerico: dado a mais, numero fixo a mais e termos mistos.
   Scaling textual (alvo, raio, estatisticas) nao muda o dado; quem
   mostra esse efeito e textoUpcastMagia. */
function calculateNewDamage(baseDamage, scalingDamage, baseLevel, targetLevel) {
  const base = String(baseDamage || '').trim();
  const scaling = String(scalingDamage || '').trim();
  if (!scaling || scaling === '-' || targetLevel <= baseLevel || baseLevel === 0) return base;
  const acima = targetLevel - baseLevel;

  // Invocacoes: a formula traz a palavra circulo.
  if (/c[ií]rculo/i.test(base)) {
    return base.replace(/c[ií]rculo/gi, String(targetLevel));
  }
  // Mortalha Espiritual: +1d8 a cada 2 circulos acima do 3o.
  if (/a cada 2 c[ií]rculos/i.test(scaling)) {
    const dado = scaling.match(/(\d*)d(\d+)/i);
    if (dado) {
      const qtdBase = parseInt(base.match(/(\d*)d\d+/i)?.[1], 10) || 1;
      return `${qtdBase + Math.floor(acima / 2)}d${dado[2]}`;
    }
    return base;
  }
  // Numero fixo por circulo (Armadura de Agathys, Ajuda, Cura Completa,
  // Vitalidade Falsa soma no fixo da formula).
  if (/^\d+$/.test(scaling)) {
    const extra = parseInt(scaling, 10) * acima;
    if (/^\d+$/.test(base)) return String(parseInt(base, 10) + extra);
    const fixo = base.match(/^(.*?)([+-]\d+)\s*$/);
    if (fixo && /d\d+/i.test(fixo[1])) {
      return `${fixo[1].trim()}${parseInt(fixo[2], 10) + extra >= 0 ? '+' : ''}${parseInt(fixo[2], 10) + extra}`;
    }
    if (/d\d+/i.test(base)) return `${base}+${extra}`;
    return base;
  }
  // Dado por circulo, somando e juntando termos do mesmo dado.
  const dadoScaling = scaling.match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (dadoScaling && base && base !== '-') {
    const termos = new Map();
    let fixoTotal = 0;
    let leuAlgo = false;
    const somarTermo = (sinal, qtd, faces) => {
      termos.set(faces, (termos.get(faces) || 0) + sinal * qtd);
      leuAlgo = true;
    };
    const resto = base.replace(/([+-]?)\s*(\d*)d(\d+)/gi, (_, sinal, qtd, faces) => {
      somarTermo(sinal === '-' ? -1 : 1, qtd === '' ? 1 : parseInt(qtd, 10), faces);
      return ' ';
    });
    resto.split('+').forEach(parte => {
      const numero = parseInt(parte.trim(), 10);
      if (!Number.isNaN(numero)) { fixoTotal += numero; leuAlgo = true; }
    });
    if (!leuAlgo) return base;
    somarTermo(1, (dadoScaling[1] === '' ? 1 : parseInt(dadoScaling[1], 10)) * acima, dadoScaling[2]);
    if (dadoScaling[3]) fixoTotal += parseInt(dadoScaling[3], 10) * acima;
    const partes = [...termos.entries()]
      .filter(([, qtd]) => qtd !== 0)
      .sort((a, b) => parseInt(b[0], 10) - parseInt(a[0], 10))
      .map(([faces, qtd]) => `${qtd}d${faces}`);
    if (fixoTotal !== 0) partes.push(fixoTotal > 0 ? `+${fixoTotal}` : String(fixoTotal));
    return partes.join('+').replace(/\+\+/g, '+').replace(/\+-/g, '-');
  }
  return base;
}
/* ---------------- EVENTOS DAS MAGIAS (LIMPO) ---------------- */

/* =============================================================
   NOVA FUNÇÃO DE FILTRAGEM MULTIPLA DE MAGIAS
============================================================= */
function aplicarFiltrosMagias() {
  if (!state.spellFilters) return;
  const { classes, schools, text } = state.spellFilters;
  const normalize = value => String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const q = normalize(text);

  document.querySelectorAll('.spell-card').forEach(card => {
    const id = card.getAttribute('data-id');
    const s = [...(state.spells || []), ...getBloodCurseSpellViews()].find(x => String(x.id) === String(id));
    if (!s) return;

    let show = true;

    if (state.spellFilters.scope === 'prepared' && !magiaDisponivelParaConjurar(s)) show = false;

    // Busca também nos detalhes mais consultados da magia.
    const searchableText = normalize([
      s.name, s.school, s.spellClass, s.damage, s.material,
      s.description, s.attrs?.execucao, s.attrs?.alcance, s.attrs?.duracao,
      s.attrs?.area, s.attrs?.alvo, s.attrs?.resistencia
    ].join(' '));
    if (q && !searchableText.includes(q)) show = false;

    // 2. Filtro de Escola
    if (show && schools.length > 0 && !schools.includes(s.school)) show = false;

    // 3. Filtro de Classe
    if (show && classes.length > 0) {
      const spellClasses = classesMagiaDoCatalogo(s)
        .map(chave => CLASSES_MAGIA_INFO[chave].nome);
      const temClasse = classes.some(c => spellClasses.includes(c));
      if (!temClasse) show = false;
    }

    // A CORREÇÃO MÁGICA AQUI: Bate de frente com o !important do CSS mobile
    if (show) {
      card.style.removeProperty('display'); // Deixa o CSS normal assumir
    } else {
      card.style.setProperty('display', 'none', 'important'); // Força ocultar no mobile
    }
  });
}

/* --- SUBSTITUA A FUNÇÃO renderSpells INTEIRA POR ESTA --- */
function renderSpells() {
  state.dtMagias = calculateSpellDC();
  const slotsHTML = renderSpellSlotsHTML();
  const spells = [...(state.spells || []), ...getBloodCurseSpellViews()];

  state.spellFilters = {
    classes: [],
    schools: [],
    text: '',
    scope: 'all',
    ...(state.spellFilters || {})
  };
  if (!Array.isArray(state.spellFilters.classes)) state.spellFilters.classes = [];
  if (!Array.isArray(state.spellFilters.schools)) state.spellFilters.schools = [];
  if (!state.spellFilters.scope) state.spellFilters.scope = 'all';
  const magiasVisiveis = (state.spellFilters.scope === 'prepared'
    ? spells.filter(spell => magiaDisponivelParaConjurar(spell))
    : spells).filter(spell => matchesQuickListFilters(spell, 'spells'));

  if (typeof window.isMagiasFiltroExpanded === 'undefined') {
    window.isMagiasFiltroExpanded = false;
  }

  const escolasUnicas = [...new Set(spells.map(s => s.school).filter(Boolean))].sort();

  const classesUnicas = [...new Set(spells.flatMap(s =>
    classesMagiaDoCatalogo(s).map(chave => CLASSES_MAGIA_INFO[chave].nome)))].sort();
  const scopeButtons = [
    `<button type="button" class="${state.spellFilters.scope === 'all' ? 'active' : ''}" data-spell-scope="all" aria-pressed="${state.spellFilters.scope === 'all'}">Todas <span>${spells.length}</span></button>`,
    `<button type="button" class="${state.spellFilters.scope === 'prepared' ? 'active' : ''}" data-spell-scope="prepared" aria-pressed="${state.spellFilters.scope === 'prepared'}">Preparadas <span>${spells.filter(spell => spell.active).length}</span></button>`
  ];

  const renderPills = (list, selectedList, type) => {
    if (list.length === 0) return '<em style="color:#666; font-size:12px;">Nenhuma disponível</em>';
    return list.map(item => `
          <button class="filter-pill ${selectedList.includes(item) ? 'active' : ''}" data-type="${type}" data-val="${item}">
              ${item}
          </button>
      `).join('');
  };

  const html = `
    <div class="spells-wrapper" style="position:relative;">
      ${slotsHTML}
      ${slotsHTML ? '<hr style="border:0; border-top:1px solid rgba(255,255,255,0.1); margin: 15px 0;">' : ''}

    <div class="spell-scope-switch" role="group" aria-label="Filtrar magias">
    ${scopeButtons.join('')}
    </div>
    <div class="spell-magic-tools">
      <div class="spell-magic-dice">${getHeaderDiceHtml('Ataque Mágico')}</div>
      <button type="button" class="spell-help-button" aria-label="Ajuda sobre magias" title="Ajuda sobre magias">?</button>
      <div class="dt-magias" id="btnOpenDTConfig" title="Clique para configurar">
        <label for="dtMagiasInput">DT e Atributo usado</label>
        <input id="dtMagiasInput" type="text" value="${state.dtMagias}" readonly />
      </div>
    </div>
      </div>

      <div id="painelFiltrosMagias" style="${state.spellFilters.isExpanded ? 'display:block;' : 'display:none;'} background:#121212; padding:12px; border-radius:6px; border:1px solid rgba(156, 39, 176, 0.3); margin-bottom:12px;">
         <div style="margin-bottom: 8px;"><strong style="color:#9c27b0; font-size:11px; text-transform:uppercase;">Filtrar por Escola</strong></div>
         <div class="filter-container-scroll" id="containerFiltrosEscola">
            ${renderPills(escolasUnicas, state.spellFilters.schools, 'school')}
         </div>
         
         <div style="margin-bottom: 8px;"><strong style="color:#9c27b0; font-size:11px; text-transform:uppercase;">Filtrar por Classe</strong></div>
         <div class="filter-container-scroll" id="containerFiltrosClasse" style="margin-bottom:0;">
            ${renderPills(classesUnicas, state.spellFilters.classes, 'class')}
         </div>
      </div>

      <div class="list-section-title">
        <h4 style="margin:0; color:#ddd; font-size:16px;">Minhas Magias</h4>
      </div>
      ${renderListToolbar(
        'spells',
        'filterMagias',
        'Pesquisar magias...',
        state.spellFilters.text || '',
        '<button id="botAddSpell" class="list-toolbar-add" title="Adicionar magia" aria-label="Adicionar magia">+</button>'
      )}

      <div class="spells-list">
        ${magiasVisiveis.length
          ? renderSpellLevelGroups(magiasVisiveis, 'spells')
          : `<div class="spell-empty"><strong>${spells.length ? 'Nenhuma magia encontrada' : 'Sua lista de magias está vazia'}</strong><p>${spells.length ? 'Altere os filtros ou a pesquisa para ver outras magias.' : 'Adicione uma magia pelo catálogo para começar.'}</p>${spells.length ? '' : '<button type="button" class="list-toolbar-add spell-empty-add" aria-label="Adicionar magia">Adicionar magia</button>'}</div>`}
      </div>
    </div>
  `;

  conteudoEl.innerHTML = html;
  bindSpellEvents();
  bindSlotEvents();
  bindOrganizationControls('spells', renderSpells);
  bindListToolbar('spells', renderSpells);
  bindSpellLevelHeaders();
  aplicarFiltrosMagias();
  bindHeaderDiceEvents();

  const inputFiltro = document.getElementById('filterMagias');
  if (inputFiltro && state.spellFilters.text.length > 0) {
    inputFiltro.focus();
    inputFiltro.setSelectionRange(inputFiltro.value.length, inputFiltro.value.length);
  }
}

/* --- SUBSTITUA A FUNÇÃO bindSpellEvents INTEIRA POR ESTA --- */

function bindSpellEvents() {
  // 1. Botões do topo
  const botAdd = document.getElementById('botAddSpell');
  const btnDT = document.getElementById('btnOpenDTConfig');
  if (botAdd) botAdd.onclick = () => openSpellCatalogOverlay();
  conteudoEl.querySelector('.spell-empty-add')?.addEventListener('click', () => openSpellCatalogOverlay());
  if (btnDT) btnDT.onclick = openDTConfigModal;
  conteudoEl.querySelector('.spell-help-button')?.addEventListener('click', event => {
    event.stopPropagation();
    abrirAjudaSistema('', 'magia_guia_essencial');
  });
  conteudoEl.querySelectorAll('[data-spell-scope]').forEach(button => {
    button.onclick = () => {
      state.spellFilters.scope = button.dataset.spellScope;
      renderSpells();
    };
  });

  const filtro = document.getElementById('filterMagias');
  if (filtro) {
    filtro.oninput = (e) => {
      state.spellFilters.text = e.target.value;
      aplicarFiltrosMagias();
    };
  }

  // Clique nas Pills de Classe/Escola
  document.querySelectorAll('.filter-pill').forEach(btn => {
    btn.onclick = () => {
      const type = btn.dataset.type; // 'school' ou 'class'
      const val = btn.dataset.val;
      const list = type === 'school' ? state.spellFilters.schools : state.spellFilters.classes;

      // Adiciona ou remove o valor da lista selecionada
      if (list.includes(val)) {
        list.splice(list.indexOf(val), 1);
        btn.classList.remove('active');
      } else {
        list.push(val);
        btn.classList.add('active');
      }

      aplicarFiltrosMagias();
    };
  });

  // 3. Upcast manual: circulo escolhido muda formula, alvo, duracao e nota
  document.querySelectorAll('.spell-slot-selector').forEach(sel => {
    sel.onclick = (ev) => ev.stopPropagation();
    sel.onchange = (ev) => {
      ev.stopPropagation();
      const targetLvl = parseInt(ev.target.value, 10);
      const card = ev.target.closest('.spell-card');
      const spell = (state.spells || []).find(entry => String(entry.id) === String(ev.target.dataset.id));
      if (!spell) return;
      spell.selectedCircle = targetLvl;
      saveStateToServer();
      const formula = formulaExibicaoMagia(spell, targetLvl);
      const damageTextEl = card.querySelector('.dynamic-damage-text');
      if (damageTextEl && formulaMagiaValida(formula)) {
        damageTextEl.textContent = formula;
        damageTextEl.style.color = targetLvl > (parseInt(spell.levelNumber, 10) || 0) ? '#e040fb' : '';
      }
      const levelTag = card.querySelector('.tag-level');
      if (levelTag) levelTag.textContent = `${targetLvl}º Círculo`;
      const alvoEl = card.querySelector('[data-spec="alvo"]');
      if (alvoEl) alvoEl.textContent = alvoExibicaoMagia(spell, targetLvl);
      const duracaoEl = card.querySelector('[data-spec="duracao"]');
      if (duracaoEl) duracaoEl.textContent = duracaoExibicaoMagia(spell, targetLvl);
      const notaEl = card.querySelector('[data-upcast-note]');
      if (notaEl) {
        const texto = textoUpcastMagia(spell, targetLvl);
        notaEl.textContent = texto ? `Em ${targetLvl}º círculo: ${texto}` : '';
        notaEl.style.display = texto ? '' : 'none';
      }
      const rollButton = card.querySelector('.spell-roll-button');
      if (rollButton) {
        rollButton.setAttribute('aria-label', `Conjurar e rolar ${formula} para ${spell.name || 'magia'}`);
        rollButton.title = `Conjurar e rolar ${formula}`;
      }
    };
  });

  // 4. EVENTOS DOS CARDS (MAGIAS)
  document.querySelectorAll('.spell-card').forEach(card => {
    const rawId = card.getAttribute('data-id');
    const findSpellEntry = () => [...(state.spells || []), ...getBloodCurseSpellViews()]
      .find(entry => String(entry.id) === String(rawId));

    // A. EXPANDIR / COLAPSAR
    const header = card.querySelector('.card-header');
    if (header) {
      header.onclick = (ev) => {
        if ((ev.target.closest('.spell-right') && !ev.target.closest('.spell-title')) ||
          ev.target.closest('.check-ativar') ||
          ev.target.closest('.cast-controls') ||
          ev.target.closest('.dice-img') ||
          ev.target.closest('a') ||
          ev.target.tagName === 'SELECT' ||
          ev.target.tagName === 'INPUT') {
          return;
        }

        const s = findSpellEntry();
        if (s) {
          const source = s.sourceAbilityId
            ? state.abilities.find(ability => String(ability.id) === String(s.sourceAbilityId))
            : s;
          source.expanded = !source.expanded;
          const body = card.querySelector('.card-body');
          const caret = card.querySelector('.spell-caret-btn');

          if (source.expanded) {
            body.style.display = 'block';
            card.classList.add('expanded');
            if (caret) (caret.querySelector('.chevron') || caret).textContent = '▸';
          } else {
            body.style.display = 'none';
            card.classList.remove('expanded');
            if (caret) (caret.querySelector('.chevron') || caret).textContent = '▸';
          }
          rememberExpanded(s.isBloodCurse ? 'abilities' : 'spells', rawId, source.expanded);
        }
      };
    }

    // B. Checkbox Preparar
    const ch = card.querySelector('.spell-activate');
    if (ch) {
      ch.onchange = (ev) => {
        window.travarTelaParaClique();
        const s = findSpellEntry();
        if (s) {
          const source = s.sourceAbilityId
            ? state.abilities.find(ability => String(ability.id) === String(s.sourceAbilityId))
            : s;
          source.active = ev.target.checked;
          saveStateToServer();
          renderActiveTab();
          if (ev.target.checked) avisarLimitesMagias();
        }
      };
      ch.onclick = ev => ev.stopPropagation();
    }

    // C. REMOVER (Eventos dentro do card body)
    const btnRemove = card.querySelector('.remover-spell');
    if (btnRemove) {
      btnRemove.onclick = (ev) => {
        ev.preventDefault();
        const s = findSpellEntry();
        if (s?.sourceAbilityId) {
          state.abilities = state.abilities.filter(ability => String(ability.id) !== String(s.sourceAbilityId));
        } else {
          state.spells = state.spells.filter(spell => String(spell.id) !== String(rawId));
        }
        saveStateToServer();
        renderActiveTab();
      }
    }

    // D. EDITAR
    const btnEdit = card.querySelector('.editar-spell');
    if (btnEdit) {
      btnEdit.onclick = (ev) => {
        ev.preventDefault();
        const s = findSpellEntry();
        if (s?.sourceAbilityId) openNewAbilityModal(state.abilities.find(ability => String(ability.id) === String(s.sourceAbilityId)));
        else if (s) openSpellModal(s);
      }
    }

    // E. CONJURAR: botao Conjurar (com ou sem dano) e dado do cabecalho
    card.querySelectorAll('.spell-cast-button').forEach(btn => {
      btn.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const s = findSpellEntry();
        if (s && !s.isBloodCurse) conjurarMagia(s, card);
      };
      if (typeof window.addLongPressListener === 'function') {
        window.addLongPressListener(btn, (e) => {
          const s = findSpellEntry();
          if (!s || s.isBloodCurse) return;
          const valores = valoresConjuracaoDaMagia(s);
          const resolucao = tipoResolucaoMagia(s);
          const exprAtk = valores && (resolucao === 'ataque' || resolucao === 'arma')
            ? `1d20 + ${valores.ataque}` : null;
          window.abrirMenuRolagem(e, s.name, exprAtk, null, (adv, dis) => {
            conjurarMagia(s, card, { vantagem: adv, desvantagem: dis, desvantagemJaIncluiAutomatica: true });
          });
        });
      }
    });

    // F. ORIGEM E CHECKS DE CONTAGEM
    const origemSelect = card.querySelector('.spell-origin-select');
    if (origemSelect) {
      origemSelect.onclick = ev => ev.stopPropagation();
      origemSelect.onchange = (ev) => {
        ev.stopPropagation();
        const s = findSpellEntry();
        if (!s || s.isBloodCurse) return;
        s.origem = ev.target.value;
        const defaults = defaultsContagemMagia(s, s.origem);
        s.contaPreparadas = defaults.contaPreparadas;
        s.contaConhecidas = defaults.contaConhecidas;
        saveStateToServer();
        renderActiveTab();
        avisarLimitesMagias();
      };
    }
    card.querySelectorAll('.spell-count-toggle').forEach(check => {
      check.onclick = ev => ev.stopPropagation();
      check.onchange = (ev) => {
        ev.stopPropagation();
        const s = findSpellEntry();
        if (!s || s.isBloodCurse) return;
        s[ev.target.dataset.field] = ev.target.checked;
        saveStateToServer();
        avisarLimitesMagias();
      };
    });

    // G. MALDICAO: usar consome o uso; Ampliar cobra vida
    card.querySelectorAll('.curse-use-button').forEach(curseUse => {
      curseUse.onclick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const s = findSpellEntry();
        if (!s?.isBloodCurse) return;
        const ampliar = !!card.querySelector('.curse-amplify-toggle')?.checked;
        if (usarMaldicaoSangue(s, ampliar)) renderActiveTab();
      };
    });

    // H. DADO: maldicao rola o dano sem consumir de novo (quem consome
    // e o botao Usar maldicao); magia conjura pelo fluxo completo.
    const rollButton = card.querySelector('.spell-roll-button');
    if (rollButton) {
      rollButton.addEventListener('click', (e) => {
        const s = findSpellEntry();
        if (!s?.isBloodCurse) return;
        e.stopPropagation();
        const damageTextElement = card.querySelector('.dynamic-damage-text');
        const exprDano = damageTextElement ? damageTextElement.textContent : s.damage;
        if (!formulaMagiaValida(exprDano)) return;
        const dmgRes = rollDiceExpression(exprDano);
        dmgRes.label = normalizarChaveMagia(s.name).includes('sem olhos') ? 'SUBTRAIR DO ATAQUE' : 'DANO DA MALDIÇÃO';
        showCombatResults(s.name, null, dmgRes);
      });

      if (typeof window.addLongPressListener === 'function') {
        window.addLongPressListener(rollButton, (e) => {
          const s = findSpellEntry();
          if (!s) return;
          if (s.isBloodCurse) {
            const damageTextElement = card.querySelector('.dynamic-damage-text');
            const exprDano = damageTextElement ? damageTextElement.textContent : s.damage;
            window.abrirMenuRolagem(e, s.name, null, formulaMagiaValida(exprDano) ? exprDano : null);
            return;
          }
          const valores = valoresConjuracaoDaMagia(s);
          const resolucao = tipoResolucaoMagia(s);
          const exprAtk = valores && (resolucao === 'ataque' || resolucao === 'arma')
            ? `1d20 + ${valores.ataque}` : null;
          window.abrirMenuRolagem(e, s.name, exprAtk, null, (adv, dis) => {
            conjurarMagia(s, card, { vantagem: adv, desvantagem: dis, desvantagemJaIncluiAutomatica: true });
          });
        });
      }
    }
  });
}

/* =============================================================
   CORREÇÃO 3: Modal de DT com Margem de Crítico e Multiplicador
   Substitua a função openDTConfigModal inteira por esta:
============================================================= */
function openDTConfigModal() {
  const existing = document.querySelector('.dt-modal-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'spell-modal-overlay dt-modal-overlay';
  overlay.style.zIndex = '12000';

  const cfg = state.spellDCConfig;
  // Valores padrão se não existirem
  const critVal = cfg.critRange || 20;
  const multVal = cfg.critMult || 2;

  overlay.innerHTML = `
    <div class="spell-modal" style="width: 400px; max-width:90%;">
      <div class="modal-header">
        <h3>Configurar Magia Global</h3>
        <button class="modal-close">✖</button>
      </div>
      <div class="modal-body" style="gap:15px;">
        <div style="background:#151515; padding:10px; border-radius:6px; border:1px solid #333;">
            <p style="font-size:13px; color:#aaa; margin:0; text-align:center;">
              Fórmula DT: <strong style="color:#fff;">8 + Prof + Mod + Extra</strong><br><span style="font-size:11px;">Cada magia usa o atributo da classe gravada nela. Esta configuração vale o extra e o atributo de reserva.</span>
            </p>
        </div>
        
        <div style="display:flex; gap:10px;">
            <div style="flex:1;">
                <label>Atributo Chave</label>
                <select id="dt-attr-select" class="dark-select">
                    <option value="none" ${!cfg.selectedAttr ? 'selected' : ''}>Selecione...</option>
                    <option value="int" ${cfg.selectedAttr === 'int' ? 'selected' : ''}>Inteligência</option>
                    <option value="sab" ${cfg.selectedAttr === 'sab' ? 'selected' : ''}>Sabedoria</option>
                    <option value="car" ${cfg.selectedAttr === 'car' ? 'selected' : ''}>Carisma</option>
                    <option value="con" ${cfg.selectedAttr === 'con' ? 'selected' : ''}>Constituição</option>
                    <option value="dex" ${cfg.selectedAttr === 'dex' ? 'selected' : ''}>Destreza</option>
                    <option value="for" ${cfg.selectedAttr === 'for' ? 'selected' : ''}>Força</option>
                </select>
            </div>
            <div style="width:100px;">
                <label>Mod. Extra</label>
                <input id="dt-extra-val" type="number" value="${cfg.extraMod || 0}">
            </div>
        </div>

        <hr style="border:0; border-top:1px dashed #444; margin:5px 0;">

        <div style="display:flex; gap:10px;">
            <div style="flex:1;">
                <label>Margem Crítico</label>
                <input id="dt-crit-range" type="number" min="1" max="20" value="${critVal}" placeholder="20">
                <span style="font-size:10px; color:#777;">(Ex: 19 ou 20)</span>
            </div>
            <div style="flex:1;">
                <label>Multiplicador</label>
                <input id="dt-crit-mult" type="number" min="1" value="${multVal}" placeholder="2">
                <span style="font-size:10px; color:#777;">(Quantos dados rola)</span>
            </div>
        </div>

        <div class="modal-actions">
          <button class="btn-add btn-save-dt">Salvar</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  checkScrollLock();

  overlay.querySelector('.modal-close').onclick = () => { overlay.remove(); checkScrollLock(); };

  overlay.querySelector('.btn-save-dt').onclick = () => {
    // Salva DT
    state.spellDCConfig.selectedAttr = document.getElementById('dt-attr-select').value;
    state.spellDCConfig.extraMod = parseInt(document.getElementById('dt-extra-val').value) || 0;

    // Salva Crítico
    state.spellDCConfig.critRange = parseInt(document.getElementById('dt-crit-range').value) || 20;
    state.spellDCConfig.critMult = parseInt(document.getElementById('dt-crit-mult').value) || 2;

    state.dtMagias = calculateSpellDC();
    renderSpells();
    saveStateToServer();
    overlay.remove();
    checkScrollLock();
  };
}

/* ---------------- MODAL MAGIA (COM CONCENTRAÇÃO, RITUAL E RESISTÊNCIA) ---------------- */
function openSpellModal(existingSpell = null, options = {}) {
  const isCatalogCopy = options.createCopy === true;
  const modal = document.createElement('div');
  modal.className = 'spell-modal-overlay';
  modal.style.zIndex = '11000';

  const descContent = existingSpell ? existingSpell.description : '';
  const editorHTML = createRichEditorHTML(descContent, 'spell-editor-content');
  const imageEditorHTML = `
    <div class="entity-image-editor" data-image-editor="spell">
      <img class="entity-image-preview" src="${escapeHtml(getSpellImage(existingSpell || {}))}" alt="Prévia da magia" />
      <input type="file" accept="image/*" hidden />
    </div>
  `;

  // Verifica estados das tags
  const isConc = existingSpell && existingSpell.concentration ? 'checked' : '';
  const isRit = existingSpell && existingSpell.ritual ? 'checked' : '';

  modal.innerHTML = `
      <div class="spell-modal">
        <div class="modal-header">
          <h3>${isCatalogCopy ? 'Personalizar Magia' : existingSpell ? 'Editar Magia' : 'Nova Magia'}</h3>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="modal-close">✖</button>
          </div>
        </div>
        
        <div class="modal-body">
          ${imageEditorHTML}
          <div style="flex-shrink:0;">
              <div style="display: flex; gap: 10px; align-items: flex-end;">
                  <div style="flex: 1;">
                      <label>Nome*</label>
                      <input id="modal-name" type="text" value="${existingSpell ? escapeHtml(existingSpell.name) : 'Nova Magia'}" />
                  </div>
                  <div style="display: flex; gap: 8px; padding-bottom: 6px;">
                      <label class="check-inline-tag"><input id="modal-conc" type="checkbox" ${isConc} /> <span class="tag-box conc">Concentração</span></label>
                      <label class="check-inline-tag"><input id="modal-rit" type="checkbox" ${isRit} /> <span class="tag-box rit">Ritual</span></label>
                  </div>
              </div>
              
              <div class="modal-row" style="margin-top:10px;">
                <div>
                  <label>Escola</label>
                  <select id="modal-school">
                    <option>Abjuração</option><option>Conjuração</option><option>Adivinhação</option><option>Encantamento</option>
                    <option>Evocação</option><option>Ilusão</option><option>Necromancia</option><option>Transmutação</option>
                  </select>
                </div>
                <div style="width:84px;">
                  <label>Nível</label>
                  <input id="modal-level" type="number" min="0" value="${existingSpell && typeof existingSpell.levelNumber !== 'undefined' ? existingSpell.levelNumber : 1}" />
                </div>
                <div style="flex:0 0 160px;">
                  <label>Classe</label>
                  <div class="class-select-root" id="class-select-root">
                    <div class="class-select-toggle" id="class-select-toggle">
                      <span id="class-select-value">${existingSpell && existingSpell.spellClass ? escapeHtml(existingSpell.spellClass) : 'Selecione'}</span>
                      <span class="caret-small">▾</span>
                    </div>
                    <div class="class-select-options" id="class-select-options" style="display:none;">
                      ${CLASSES_AVAILABLE.filter(c => c !== 'Talentos').map(c => `<button class="class-option" data-val="${c}">${c}</button>`).join('')}
                    </div>
                  </div>
                </div>
                <div><label>Execução</label><input id="modal-exec" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.execucao ? escapeHtml(existingSpell.attrs.execucao) : '1 ação'}" /></div>
                <div><label>Alcance</label><input id="modal-alc" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.alcance ? escapeHtml(existingSpell.attrs.alcance) : ''}" /></div>
              </div>

              <div class="modal-row">
                <div><label>Área</label><input id="modal-area" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.area ? escapeHtml(existingSpell.attrs.area) : ''}" /></div>
                <div><label>Alvo</label><input id="modal-alvo" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.alvo ? escapeHtml(existingSpell.attrs.alvo) : ''}" /></div>
                <div><label>Duração</label><input id="modal-dur" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.duracao ? escapeHtml(existingSpell.attrs.duracao) : ''}" /></div>
                <div><label>Resistência (Salva)</label><input id="modal-res" type="text" value="${existingSpell && existingSpell.attrs && existingSpell.attrs.resistencia ? escapeHtml(existingSpell.attrs.resistencia) : ''}" placeholder="Ex: DEX" /></div>
              </div>

              <div class="modal-row">
                <div>
                  <label>Componentes</label>
                  <div style="display:flex;gap:8px;margin-top:6px;">
                    <label><input id="comp-v" type="checkbox" /> V</label>
                    <label><input id="comp-s" type="checkbox" /> S</label>
                    <label><input id="comp-m" type="checkbox" /> M</label>
                  </div>
                </div>
                <div style="flex:1"><label>Material</label><input id="modal-material" type="text" value="${existingSpell && existingSpell.material ? escapeHtml(existingSpell.material) : ''}" /></div>
                <div style="flex:1"><label>Damage / Cura (Ex: 1d8)</label><input id="modal-damage" type="text" value="${existingSpell && existingSpell.damage ? escapeHtml(existingSpell.damage) : ''}" /></div>
                <div style="flex:1"><label>Escala por círculo (scaling)</label><input id="modal-scaling" type="text" value="${existingSpell && existingSpell.scaling ? escapeHtml(existingSpell.scaling) : ''}" placeholder="Ex: 1d6" /></div>
              </div>

              <div class="modal-row">
                <div>
                  <label>Origem</label>
                  <select id="modal-origin">
                    ${Object.entries(ORIGENS_MAGIA).map(([valor, rotulo]) =>
                      `<option value="${valor}" ${valor === origemDaMagia(existingSpell || {}) ? 'selected' : ''}>${rotulo}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label>Atributo de conjuração</label>
                  <select id="modal-cast-attr">
                    <option value="">Pela classe</option>
                    ${[['int','Inteligência'],['sab','Sabedoria'],['car','Carisma'],['con','Constituição'],['dex','Destreza'],['for','Força']]
                      .map(([valor, rotulo]) => `<option value="${valor}" ${existingSpell?.atributoConjuracao === valor ? 'selected' : ''}>${rotulo}</option>`).join('')}
                  </select>
                </div>
                <div>
                  <label>Resolução</label>
                  <select id="modal-resolution">
                    <option value="">Automática pelos dados</option>
                    ${[['ataque','Ataque mágico'],['resistencia','Resistência (CD)'],['cura','Cura'],['automatica','Automática'],['arma','Ataque com arma']]
                      .map(([valor, rotulo]) => `<option value="${valor}" ${existingSpell?.resolucao === valor ? 'selected' : ''}>${rotulo}</option>`).join('')}
                  </select>
                </div>
                <div style="display:flex; flex-direction:column; gap:6px; justify-content:flex-end; padding-bottom:6px;">
                  <label><input id="modal-count-prepared" type="checkbox" ${existingSpell && magiaContaPreparadas(existingSpell) ? 'checked' : ''} /> Conta no limite de preparadas</label>
                  <label><input id="modal-count-known" type="checkbox" ${existingSpell && magiaContaConhecidas(existingSpell) ? 'checked' : ''} /> Conta no limite de conhecidas/truques</label>
                  <label><input id="modal-always-prepared" type="checkbox" ${existingSpell?.alwaysPrepared ? 'checked' : ''} /> Sempre preparada</label>
                  <label><input id="modal-ritual-concedido" type="checkbox" ${existingSpell?.ritualConcedido ? 'checked' : ''} /> Ritual concedido pela origem (raça, antecedente ou habilidade libera sempre, sem preparar)</label>
                </div>
              </div>
          </div>

          <div style="flex:1; display:flex; flex-direction:column; min-height:200px; margin-top:10px;">
              <label>Descrição</label>
              ${editorHTML}
          </div>
        </div>

        <div class="modal-actions">
          <button class="btn-add btn-save-modal">${isCatalogCopy ? 'Adicionar Cópia' : existingSpell ? 'Salvar' : 'Adicionar'}</button>
          <button class="btn-add btn-cancel">Cancelar</button>
        </div>
      </div>
    `;
  document.body.appendChild(modal);
  checkScrollLock();
  bindEntityImageEditor(modal, existingSpell || {}, getDefaultSpellImage(existingSpell || {}), 'spell');

  setTimeout(() => initRichEditorEvents('spell-editor-content'), 50);

  // Seleciona a escola atual
  const schoolSel = modal.querySelector('#modal-school');
  if (existingSpell && existingSpell.school) {
    for (let i = 0; i < schoolSel.options.length; i++) {
      if (schoolSel.options[i].text === existingSpell.school) { schoolSel.selectedIndex = i; break; }
    }
  }

  // Checkboxes de Componentes
  if (existingSpell && existingSpell.components) {
    modal.querySelector('#comp-v').checked = !!existingSpell.components.V;
    modal.querySelector('#comp-s').checked = !!existingSpell.components.S;
    modal.querySelector('#comp-m').checked = !!existingSpell.components.M;
  }

  // Lógica do Dropdown de Classe
  const classToggle = modal.querySelector('#class-select-toggle');
  const classOptions = modal.querySelector('#class-select-options');
  const classValueEl = modal.querySelector('#class-select-value');
  function closeClassOptions() { classOptions.style.display = 'none'; }
  function openClassOptions() { classOptions.style.display = 'block'; }
  classToggle.addEventListener('click', (ev) => {
    ev.stopPropagation();
    if (classOptions.style.display === 'block') closeClassOptions(); else openClassOptions();
  });
  modal.querySelectorAll('.class-option').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      const val = btn.getAttribute('data-val');
      classValueEl.textContent = val;
      closeClassOptions();
    });
  });
  function onDocClick(e) { if (!modal.contains(e.target)) closeClassOptions(); }
  document.addEventListener('click', onDocClick);

  const closeModalClean = () => {
    document.removeEventListener('click', onDocClick);
    modal.remove();
    checkScrollLock();
  };
  modal.querySelector('.modal-close').addEventListener('click', closeModalClean);
  modal.querySelector('.btn-cancel').addEventListener('click', (ev) => { ev.preventDefault(); closeModalClean(); });

  // === SALVAR MAGIA ===
  const saveBtn = modal.querySelector('.btn-save-modal');
  if (saveBtn) {
    saveBtn.addEventListener('click', (ev) => {
      ev.preventDefault();

      const descElement = document.getElementById('spell-editor-content');
      const desc = descElement ? descElement.innerHTML : '';

      const novo = {
        ...(existingSpell || {}),
        id: existingSpell && !isCatalogCopy ? existingSpell.id : uid(),
        name: modal.querySelector('#modal-name').value.trim() || 'Sem nome',
        levelNumber: Number(modal.querySelector('#modal-level').value) || 0,
        damage: modal.querySelector('#modal-damage').value.trim(),

        expanded: existingSpell && !isCatalogCopy ? existingSpell.expanded : false,
        active: existingSpell && !isCatalogCopy ? existingSpell.active : false,
        favorite: existingSpell && !isCatalogCopy ? !!existingSpell.favorite : false,
        image: modal.querySelector('[data-image-editor]')?.dataset.imageCleared
          ? ''
          : modal.querySelector('[data-image-editor]')?.dataset.customImage
            || (isCatalogCopy ? getSpellImage(existingSpell || {}) : existingSpell?.image || ''),

        // --- NOVAS TAGS ---
        concentration: modal.querySelector('#modal-conc').checked,
        ritual: modal.querySelector('#modal-rit').checked,

        components: {
          V: modal.querySelector('#comp-v').checked,
          S: modal.querySelector('#comp-s').checked,
          M: modal.querySelector('#comp-m').checked
        },
        material: modal.querySelector('#modal-material').value.trim(),
        attrs: {
          execucao: modal.querySelector('#modal-exec').value.trim(),
          alcance: modal.querySelector('#modal-alc').value.trim(),
          area: modal.querySelector('#modal-area').value.trim(),
          alvo: modal.querySelector('#modal-alvo').value.trim(),
          duracao: modal.querySelector('#modal-dur').value.trim(),
          resistencia: modal.querySelector('#modal-res').value.trim() // Salva Resistência
        },
        school: modal.querySelector('#modal-school').value,
        spellClass: modal.querySelector('#class-select-value').textContent === 'Selecione' ? '' : modal.querySelector('#class-select-value').textContent,
        description: desc,
        scaling: modal.querySelector('#modal-scaling').value.trim() || existingSpell?.scaling || '-',
        origem: modal.querySelector('#modal-origin').value,
        atributoConjuracao: modal.querySelector('#modal-cast-attr').value,
        resolucao: modal.querySelector('#modal-resolution').value,
        contaPreparadas: modal.querySelector('#modal-count-prepared').checked,
        contaConhecidas: modal.querySelector('#modal-count-known').checked,
        alwaysPrepared: modal.querySelector('#modal-always-prepared').checked,
        ritualConcedido: modal.querySelector('#modal-ritual-concedido').checked ||
          ORIGENS_RITUAL_CONCEDIDO.has(modal.querySelector('#modal-origin').value)
      };
      if (!novo.atributoConjuracao) delete novo.atributoConjuracao;
      if (!novo.resolucao) delete novo.resolucao;

      if (!Array.isArray(state.spells)) state.spells = [];
      if (existingSpell && !isCatalogCopy) {
        state.spells = state.spells.map(s => s.id === novo.id ? novo : s);
      } else {
        state.spells.unshift(novo);
      }
      document.removeEventListener('click', onDocClick);
      modal.remove();
      checkScrollLock();
      renderSpells();
      saveStateToServer();
      avisarLimitesMagias();
    });
  }
}


/* --- SUBSTITUA A FUNÇÃO openSpellCatalogOverlay INTEIRA POR ESTA --- */
function openSpellCatalogOverlay(parentModal = null) {
  if (window.catalogosEstado !== 'pronto') {
    abrirCatalogoAposCarregar(() => openSpellCatalogOverlay(parentModal));
    return;
  }
  const existing = document.querySelector('.catalog-overlay-large');
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement('div');
  overlay.className = 'catalog-overlay-large catalog-overlay-large-spells item-catalog-prototype catalogs-text-first';
  const classesDoPersonagem = classesMagiaDoPersonagem();
  const catalogEntries = [...getSpellCatalogEntries()].sort((a, b) => {
    const daClasse = entry => classesMagiaDoCatalogo(entry).some(chave => classesDoPersonagem.has(chave)) ? 0 : 1;
    return (a.isBloodCurse ? 1 : 0) - (b.isBloodCurse ? 1 : 0)
      || daClasse(a) - daClasse(b)
      || (parseInt(a.levelNumber, 10) || 0) - (parseInt(b.levelNumber, 10) || 0)
      || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
  });
  const catalogById = new Map(catalogEntries.map(entry => [String(entry.id), entry]));

  // --- 1. EXTRAIR ESCOLAS E CLASSES ÚNICAS DO JSON ---
  const escolasUnicas = [...new Set(catalogEntries.map(s => s.school).filter(Boolean))].sort();

  const classesUnicas = [...new Set(catalogEntries.flatMap(s =>
    classesMagiaDoCatalogo(s).map(chave => CLASSES_MAGIA_INFO[chave].nome)))].sort();

  // --- 2. ESTADO LOCAL DOS FILTROS ---
  let selectedSchools = [];
  let selectedClasses = [...classesDoPersonagem]
    .map(chave => CLASSES_MAGIA_INFO[chave]?.nome).filter(Boolean);
  let isFiltersExpanded = false;

  const renderCatalogPills = (list, type) => {
    if (list.length === 0) return '<em style="color:#666; font-size:12px;">Nenhuma disponível</em>';
    return list.map(item => `
          <button type="button" class="filter-pill catalog-filter-pill ${(type === 'class' && selectedClasses.includes(item)) ? 'active' : ''}" data-type="${type}" data-val="${escapeHtml(item)}" aria-pressed="${type === 'class' && selectedClasses.includes(item)}">
              ${escapeHtml(item)}
          </button>
      `).join('');
  };

  const filters = [
    { label: 'Todos', val: 'all' },
    { label: 'Truque (0º)', val: '0' }
  ];
  for (let i = 1; i <= 9; i++) {
    filters.push({ label: `${i}º Círculo`, val: String(i) });
  }
  filters.push({ label: 'Maldições de Sangue', val: 'blood-curses' });

  const circuloInicial = selectedClasses.length ? '0' : 'all';
  const circlesHtml = filters.map(f => {
    return `<button type="button" class="circle-filter ${f.val === circuloInicial ? 'active' : ''}" data-filter="${f.val}">${f.label}</button>`;
  }).join('');
  let selectedSpellId = catalogEntries.find(entry =>
    !entry.isBloodCurse && (parseInt(entry.levelNumber, 10) || 0) === 0 &&
    classesMagiaDoCatalogo(entry).some(chave => classesDoPersonagem.has(chave)))?.id
    || catalogEntries.find(entry => !entry.isBloodCurse)?.id || catalogEntries[0]?.id || null;

  overlay.innerHTML = `
      <div class="catalog-large item-catalog-modal" role="dialog" aria-modal="true" aria-labelledby="spellCatalogTitle">
        <div class="item-catalog-topbar">
          <div class="item-catalog-title-area">
            <h3 id="spellCatalogTitle">Adicionar Magias</h3>
          </div>
          <div class="item-catalog-header-actions">
            <button type="button" id="catalog-new-spell" class="btn-add">Criar<span class="catalog-create-long"> Magia</span></button>
            <button type="button" class="catalog-large-close" title="Fechar" aria-label="Fechar">✖</button>
          </div>
        </div>
        
        <div class="catalog-large-filters item-catalog-tabs">
          ${circlesHtml}
        </div>
        
        <div class="item-catalog-filterbar">
          <div class="item-catalog-search">
            <input id="catalogLargeSearch" type="search" placeholder="Ex: ataque, cura, magia..." />
          </div>
          <span class="item-catalog-results" id="spellsCatalogResults">0 magias</span>
          <button type="button" id="btnToggleCatalogFiltros">Filtros ▾</button>
        </div>

        <div id="painelFiltrosCatalog" class="catalog-advanced-filters" style="display:none;">
          <div>
            <div class="filter-group-title">Filtrar por Escola</div>
            <div class="filter-container-scroll" id="catFiltrosEscola">
              ${renderCatalogPills(escolasUnicas, 'school')}
            </div>
          </div>

          <div>
            <div class="filter-group-title">Filtrar por Classe</div>
            <div class="filter-container-scroll" id="catFiltrosClasse">
              ${renderCatalogPills(classesUnicas, 'class')}
            </div>
          </div>
        </div>

        <div class="item-catalog-workspace">
          <div class="item-catalog-grid-pane">
            <div class="catalog-large-list">
              <div class="catalog-text-cards">
                ${catalogEntries.map(c => formatCatalogSpellTextCard(c, c.id === selectedSpellId)).join('')}
              </div>
              <div class="item-catalog-empty" id="spellCatalogEmpty" style="display:none;">
                Nenhuma magia encontrada com os filtros selecionados.
              </div>
            </div>
          </div>
          <aside class="item-catalog-inspector" id="spellCatalogInspector" aria-live="polite"></aside>
        </div>
      </div>
    `;

  // TRAVA O SCROLL DO FUNDO
  document.body.classList.add('modal-open-lock');
  document.body.appendChild(overlay);
  // Não precisamos chamar checkScrollLock aqui pois ele gerenciava outros modais, vamos usar o nosso lock robusto

  // FUNÇÃO DE FECHAR CORRIGIDA
  const fecharCatalogo = () => {
    overlay.remove();
    document.body.classList.remove('modal-open-lock');
    checkScrollLock(); // Chama o antigo por garantia
  };

  overlay.querySelector('.catalog-large-close').onclick = fecharCatalogo;

  // Fecha clicando fora da caixa (no overlay escuro)
  overlay.onclick = (e) => {
    if (e.target === overlay) fecharCatalogo();
  };

  // BOTÃO CRIAR MAGIA MANUAL
  overlay.querySelector('#catalog-new-spell').onclick = () => {
    fecharCatalogo();
    openSpellModal(null);
  };

  // FILTROS DE CÍRCULO (Visual)
  overlay.querySelectorAll('.circle-filter').forEach(btn => {
    btn.onclick = () => {
      overlay.querySelectorAll('.circle-filter').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      triggerSearch();
    };
  });

  // --- EVENTOS DOS FILTROS (Toggle Painel) ---
  const btnToggleFiltros = overlay.querySelector('#btnToggleCatalogFiltros');
  const painelFiltros = overlay.querySelector('#painelFiltrosCatalog');
  const containerLarge = overlay.querySelector('.catalog-large');

  // Usando evento para mobile (touchstart) e desktop (click) de forma segura
  const toggleFiltroAction = (e) => {
    isFiltersExpanded = !isFiltersExpanded;
    painelFiltros.style.display = isFiltersExpanded ? 'flex' : 'none';
    btnToggleFiltros.innerHTML = `Filtros ${isFiltersExpanded ? '▴' : '▾'}`;
    btnToggleFiltros.classList.toggle('has-filters', isFiltersExpanded);

    if (isFiltersExpanded) {
      containerLarge.classList.add('filters-open');
    } else {
      containerLarge.classList.remove('filters-open');
    }
  };
  btnToggleFiltros.addEventListener('click', toggleFiltroAction);

  // --- EVENTOS DOS FILTROS (Clique nas Pills CORRIGIDO PARA MOBILE) ---
  // A abordagem com delegação de eventos na div pai é mais segura no mobile
  painelFiltros.addEventListener('click', (e) => {
    const btn = e.target.closest('.catalog-filter-pill');
    if (!btn) return; // Se não clicou num botão, ignora

    const type = btn.dataset.type; // 'school' ou 'class'
    const val = btn.dataset.val;
    const list = type === 'school' ? selectedSchools : selectedClasses;

    if (list.includes(val)) {
      list.splice(list.indexOf(val), 1);
      btn.classList.remove('active');
    } else {
      list.push(val);
      btn.classList.add('active');
    }
    triggerSearch();
  });


  // BUSCA (Texto)
  const inputSearch = overlay.querySelector('#catalogLargeSearch');
  let searchDebounce = null;
  inputSearch.oninput = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(triggerSearch, 180);
  };

  function renderSpellInspector(spell) {
    const inspector = overlay.querySelector('#spellCatalogInspector');
    if (!spell) {
      inspector.innerHTML = '';
      inspector.classList.add('is-empty-hidden');
      return;
    }
    inspector.classList.remove('is-empty-hidden');

    inspector.innerHTML = formatCatalogSpellInspector(spell);
    inspector.querySelector('.catalog-add-btn')?.addEventListener('click', event => {
      addCatalogSpell(spell.id, event.currentTarget);
    });
    inspector.querySelector('.catalog-customize-spell-btn')?.addEventListener('click', () => {
      if (spell.isBloodCurse) {
        const abilityCopy = createAbilityFromCatalog({
          name: spell.name,
          category: 'Classe',
          class: 'Blood Hunter',
          subclass: 'Maldições de Sangue',
          action: spell.attrs?.execucao,
          range: spell.attrs?.alcance,
          summary: spell.description,
          damage: spell.damage,
          damageType: spell.damageType
        });
        openNewAbilityModal(abilityCopy, { createCopy: true });
        return;
      }
      openSpellModal(spell, { createCopy: true });
    });
  }

  function addCatalogSpell(id, button) {
    const spell = catalogById.get(String(id));
    if (!spell) return;
    const originalLabel = button.textContent;
    const showAddedFeedback = () => {
      button.textContent = '✓';
      setTimeout(() => button.textContent = originalLabel, 1000);
    };

    if (spell.isBloodCurse) {
      const curse = getBloodCurseDefinition(spell.name);
      addBloodCurseAbility(curse);
      renderSpells();
      saveStateToServer();
      window.dispatchEvent(new CustomEvent('sheet-updated'));
      showAddedFeedback();
      return;
    }

    // Adicionar pede selecionar a classe entre as do personagem que tem
    // a magia na lista. Se nao e de nenhuma classe dele, entra marcada
    // como fora da classe.
    const doPersonagem = classesMagiaDoPersonagem();
    const opcoes = classesMagiaDoCatalogo(spell).filter(chave => doPersonagem.has(chave));
    if (opcoes.length > 1) {
      abrirPopupSelecaoClasse(opcoes.map(chave => CLASSES_MAGIA_INFO[chave].nome), className => {
        adicionarMagiaAoState(spell, className, 'classe');
        showAddedFeedback();
      });
    } else if (opcoes.length === 1) {
      adicionarMagiaAoState(spell, CLASSES_MAGIA_INFO[opcoes[0]].nome, 'classe');
      showAddedFeedback();
    } else {
      const primeira = classesMagiaDoCatalogo(spell)[0];
      adicionarMagiaAoState(spell,
        primeira ? CLASSES_MAGIA_INFO[primeira].nome : (spell.spellClass || ''),
        'fora-da-classe');
      showAddedFeedback();
    }
  }

  // LÓGICA PRINCIPAL DE FILTRAGEM
  function triggerSearch() {
    const q = textoSemAcentoBusca(inputSearch.value);
    const searchTerms = q.split(',').map(t => t.trim()).filter(t => t);

    const activeCircleBtn = overlay.querySelector('.circle-filter.active');
    const circleFilter = activeCircleBtn ? activeCircleBtn.dataset.filter : 'all';

    const cards = [...overlay.querySelectorAll('.catalog-card-item')];
    cards.forEach(card => {
      const id = card.dataset.id;
      const spell = catalogById.get(String(id));

      let show = true;

      // 1. Filtro de Círculo (busca textual procura no catalogo todo)
      const itemLevel = card.dataset.level;
      if (!searchTerms.length && circleFilter !== 'all' && itemLevel !== circleFilter) show = false;

      if (spell && show) {
        // 2. Filtro de Escola
        if (selectedSchools.length > 0 && !selectedSchools.includes(spell.school)) {
          show = false;
        }

        // 3. Filtro de Classe (idem: busca textual e global)
        if (show && !searchTerms.length && selectedClasses.length > 0) {
          const spellClasses = classesMagiaDoCatalogo(spell)
            .map(chave => CLASSES_MAGIA_INFO[chave].nome);
          const temClasse = selectedClasses.some(c => spellClasses.includes(c));
          if (!temClasse) show = false;
        }

        // 4. Filtro de Texto
        if (show && searchTerms.length > 0) {
          const aliasBusca = textoSemAcentoBusca(spell.name) === 'zombaria viciosa'
            ? 'zombaria cruel vicious mockery' : '';
          const fullText = textoSemAcentoBusca([
            spell.name, aliasBusca,
            ...(Array.isArray(spell.aliases) ? spell.aliases : []),
            ...(Array.isArray(spell.searchTags) ? spell.searchTags : []),
            nomeSemFonteInglesa(spell.school), spell.spellClass,
            nomeExibicaoClasse(spell.spellClass), String(spell.levelNumber ?? ''),
            spell.damage, textoSemHtml(spell.description), spell.material,
            (spell.components?.V ? 'verbal' : ''),
            (spell.components?.S ? 'somatico' : ''),
            (spell.components?.M ? 'material' : '')
          ].filter(Boolean).join(' '));

          const passText = searchTerms.every(term => fullText.includes(term));
          if (!passText) show = false;
        }
      } else if (!spell && show && searchTerms.length > 0) {
        show = textoSemAcentoBusca(card.textContent).includes(searchTerms[0]);
      }

      // A CORREÇÃO MÁGICA AQUI TAMBÉM:
      if (show) {
        card.style.removeProperty('display');
      } else {
        card.style.setProperty('display', 'none', 'important');
      }
    });

    const visibleCards = cards.filter(card => card.style.display !== 'none');
    overlay.querySelector('#spellsCatalogResults').textContent =
      `${visibleCards.length} ${visibleCards.length === 1 ? 'magia' : 'magias'}`;
    overlay.querySelector('#spellCatalogEmpty').style.display = visibleCards.length ? 'none' : 'block';
    if (!visibleCards.some(card => card.dataset.id === selectedSpellId)) {
      selectedSpellId = visibleCards[0]?.dataset.id || null;
    }
    cards.forEach(card => card.classList.toggle('selected', card.dataset.id === selectedSpellId));
    renderSpellInspector(catalogById.get(String(selectedSpellId)));
  }
  // BOTÃO ADICIONAR (+)
  overlay.querySelectorAll('.catalog-add-btn').forEach(btn => {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      addCatalogSpell(btn.dataset.id, btn);
    };
  });

  overlay.querySelectorAll('.catalog-card-item').forEach(card => {
    const selectSpell = () => {
      selectedSpellId = card.dataset.id;
      triggerSearch();
    };
    card.onclick = event => {
      if (event.target.closest('.catalog-add-btn')) return;
      selectSpell();
    };
    card.onkeydown = event => {
      if (event.target.closest('.catalog-add-btn')) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectSpell();
      }
    };
  });

  function adicionarMagiaAoState(c, classeFinal, origem = 'classe') {
    if (!state.spells) state.spells = [];
    const chave = chaveClasseMagia(classeFinal);
    const nomeClasse = chave ? CLASSES_MAGIA_INFO[chave].nome : (classeFinal || '');
    const concessao = concessaoSemContagem(c.name);
    const concessaoDeRitual = c.ritual ? concessaoRitual(c.name) : null;
    const origemFinal = concessao || concessaoDeRitual || origem;
    const nova = {
      ...c,
      id: uid(),
      catalogId: c.id,
      expanded: false,
      active: true,
      spellClass: nomeClasse,
      origem: origemFinal,
      image: c.image || ''
    };
    Object.assign(nova, defaultsContagemMagia(nova, origemFinal));
    if (concessaoDeRitual) nova.ritualConcedido = true;
    if (concessao) {
      nova.contaPreparadas = false;
      nova.contaConhecidas = false;
      nova.alwaysPrepared = true;
    }
    const duplicata = state.spells.some(spell =>
      normalizarChaveMagia(spell.name) === normalizarChaveMagia(nova.name) &&
      chaveClasseMagia(spell.spellClass) === chave);
    state.spells.unshift(nova);
    renderSpells();
    saveStateToServer();
    window.dispatchEvent(new CustomEvent('sheet-updated'));
    if (duplicata && typeof exibirAvisoTemporario === 'function') {
      exibirAvisoTemporario(`${nova.name} já estava na ficha. A duplicata não conta duas vezes no limite.`);
    } else {
      avisarLimitesMagias();
    }
  }

  triggerSearch();
}

function formatCatalogSpellTextCard(spell, selected = false) {
    const level = Number(spell.levelNumber) || 0;
    const levelLabel = spell.isBloodCurse ? 'Maldição de Sangue' : (level === 0 ? 'Truque' : `${level}º círculo`);
    const components = ['V', 'S', 'M'].filter(component => spell.components?.[component]).join(' ') || 'Componentes não informados';
    const meta = [spell.attrs?.execucao, spell.attrs?.alcance, spell.damage].filter(Boolean);

    return `
      <article
        class="catalog-card-item catalog-text-card ${selected ? 'selected' : ''}"
        data-id="${escapeHtml(spell.id)}"
        data-level="${spell.isBloodCurse ? 'blood-curses' : level}"
        tabindex="0"
        aria-label="Selecionar ${escapeHtml(spell.name || 'magia')}"
        aria-current="${selected ? 'true' : 'false'}"
      >
        <div class="catalog-text-card-header">
          <div class="catalog-text-card-heading">
            <h4 class="catalog-text-card-title">${escapeHtml(spell.name || 'Magia sem nome')}</h4>
            <div class="catalog-text-card-subtitle">${escapeHtml([levelLabel, nomeSemFonteInglesa(spell.school)].filter(Boolean).join(' · '))}</div>
          </div>
          ${renderSpellImage(spell, 'catalog-text-card-icon')}
          <button
            type="button"
            class="catalog-add-btn catalog-text-card-add"
            data-id="${escapeHtml(spell.id)}"
            title="Adicionar à ficha"
            aria-label="Adicionar ${escapeHtml(spell.name || 'magia')} à ficha"
          >+</button>
        </div>
        <p class="catalog-text-card-excerpt">${escapeHtml(textoSemHtml(spell.description) || 'Sem descrição.')}</p>
        <div class="catalog-text-card-meta">
          ${meta.map(value => `<span class="catalog-text-badge">${escapeHtml(value)}</span>`).join('')}
          <span class="catalog-text-badge">${escapeHtml(components)}</span>
        </div>
      </article>
    `;
}

function formatCatalogSpellInspector(spell) {
    const level = Number(spell.levelNumber) || 0;
    const levelLabel = spell.isBloodCurse ? 'Maldição de Sangue' : (level === 0 ? 'Truque' : `${level}º círculo`);
    const components = ['V', 'S', 'M'].filter(component => spell.components?.[component]).join(', ') || 'Não informado';
    const stats = [
      ['Círculo', levelLabel],
      ['Escola', nomeSemFonteInglesa(spell.school)],
      ['Classe', String(spell.spellClass || '').split(',').map(parte => nomeExibicaoClasse(parte.trim())).join(', ')],
      ['Origem', nomeSemFonteInglesa(spell.origemCatalogo)],
      ['Execução', spell.attrs?.execucao],
      ['Alcance', spell.attrs?.alcance],
      ['Duração', spell.attrs?.duracao],
      ['Área', spell.attrs?.area],
      ['Alvo', spell.attrs?.alvo],
      ['Resistência', spell.attrs?.resistencia],
      ['Componentes', components],
      ['Dano', spell.damage],
      ['Material', spell.material]
    ].filter(([, value]) => value !== '' && value !== null && value !== undefined);
    const statsHtml = stats
      .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`)
      .join('');

    return `
      <div class="item-catalog-inspector-scroll">
        <div class="inspector-header-row">
          <div class="inspector-header-info">
            <div class="inspector-top-tags">
              <span class="inspector-pill-tag accent">${escapeHtml(levelLabel)}</span>
              <span class="inspector-pill-tag">${escapeHtml(nomeSemFonteInglesa(spell.school) || 'Escola não informada')}</span>
            </div>
            <div class="catalog-inspector-title">
              <h4>${escapeHtml(spell.name || 'Magia sem nome')}</h4>
              <p>${escapeHtml(String(spell.spellClass || '').split(',').map(parte => nomeExibicaoClasse(parte.trim())).filter(Boolean).join(', ') || nomeSemFonteInglesa(spell.origemCatalogo) || 'Magia')}</p>
            </div>
          </div>
          <div class="inspector-emblem-slot" title="Ícone da magia">
            ${renderSpellImage(spell, 'inspector-spell-image')}
          </div>
        </div>
        <div class="catalog-inspector-stats">${statsHtml}</div>
        <div>
          <div class="catalog-inspector-section-label">Efeito da Magia</div>
          <div class="catalog-inspector-description">${formatRichDescription(spell.description) || 'Sem descrição.'}</div>
        </div>
      </div>
      <div class="item-catalog-inspector-actions catalog-inspector-actions">
        <button type="button" class="catalog-add-btn btn-inspector-primary" data-id="${escapeHtml(spell.id)}">
          ${!spell.isBloodCurse && !classesMagiaDoCatalogo(spell).some(chave => classesMagiaDoPersonagem().has(chave))
            ? 'Adicionar fora da classe'
            : '+ Adicionar à Ficha'}
        </button>
        <button type="button" class="catalog-customize-spell-btn btn-inspector-secondary">
          Personalizar
        </button>
      </div>
    `;
}

/* --- FUNÇÃO CORRIGIDA: MAGIAS PREPARADAS --- */
function renderPreparedSpells() {
  state.dtMagias = calculateSpellDC();
  const slotsHTML = renderSpellSlotsHTML();

  const habilidadesPreparadas = sortOrganizedList(
    state.abilities.filter(h => h.active && !isInfusionAbility(h)),
    'abilities'
  );
  const infusoesPreparadas = sortOrganizedList(
    state.abilities.filter(h => h.active && isInfusionAbility(h)),
    'abilities'
  );
  const magiasPreparadas = state.spells.filter(s => s.active);

  // Estados iniciais (Minimizar seções)
  const isMagiasMin = !!state.minimizedPreparedSpells;
  const isHabsMin = !!state.minimizedPreparedAbilities;

  const arrowMagias = isMagiasMin ? '▸' : '▾';
  const arrowHabs = isHabsMin ? '▸' : '▾';
  const styleMagias = isMagiasMin ? 'display:none;' : '';
  const styleHabs = isHabsMin ? 'display:none;' : '';
  const infusionsCollapsed = state.collapsedSections?.['prepared-infusions'] !== false;

  const renderPreparedAbilityCards = abilities => abilities.map(a => `
      <div class="card hab-card ${a.expanded ? 'expanded' : ''}" data-id="${a.id}" data-type="hab">
          <div class="card-header card-header-compact">
              <div class="card-toggle left" data-id="${a.id}">
                  <span class="caret" aria-hidden="true">${a.expanded ? '▾' : '▸'}</span>
                  <div class="card-title-group">
                      <div class="card-title" style="color:#b39cff;">${a.title}</div>
                  </div>
              </div>
              <div class="card-actions right">
                  ${favoriteButtonHtml(a, 'abilities')}
                  <label class="card-state" title="Remover dos preparados" aria-label="Remover dos preparados">
                      <input class="hab-activate" type="checkbox" data-id="${a.id}" checked />
                      <span class="card-state-label" aria-hidden="true">✓</span>
                  </label>
              </div>
          </div>
          <div class="card-body" style="${a.expanded ? '' : 'display:none;'}">
              <div>${a.description || 'Sem descrição.'}</div>
              ${contadorRecursoHabilidadeHtml(a)}
              <div style="margin-top:8px;">
                  <button type="button" class="remover-hab" data-id="${a.id}">Remover</button>
                  <button type="button" class="editar-hab" data-id="${a.id}">Editar</button>
              </div>
          </div>
      </div>
  `).join('');

  // HTML Magias: grupos por nível, com organização configurável dentro de cada grupo.
  let magiasHTML = '';
  if (magiasPreparadas.length > 0) {
    magiasHTML = `
            <div id="toggle-magias" class="toggle-section-header" style="margin: 10px 0 6px 4px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 6px; cursor:pointer; display:flex; align-items:center;">
                <span style="font-size:16px; color:#9c27b0; width:15px;">${arrowMagias}</span> 
                <span style="color: #ddd; text-transform: uppercase; font-size: 14px; font-weight:700;">Magias Preparadas</span>
            </div>
            <div class="list-organization-row prepared-organization-row">${renderOrganizationControls('prepared')}</div>

            <div id="content-magias" class="section-content" style="${styleMagias}">
                ${renderSpellLevelGroups(magiasPreparadas, 'prepared')}
            </div>
        `;
  }

  // HTML Habilidades
  let habilidadesHTML = '';
  if (habilidadesPreparadas.length > 0 || infusoesPreparadas.length > 0) {
    habilidadesHTML = `
            <h4 id="toggle-habs" class="toggle-section-header" style="margin: 20px 0 6px 4px; color: #b39cff; text-transform: uppercase; font-size: 12px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 4px; cursor:pointer;">
                <span style="font-size:14px; color:#9c27b0; width:12px;">${arrowHabs}</span> Habilidades Ativas
            </h4>
            <div id="content-habs" class="section-content" style="${styleHabs}">
                ${renderPreparedAbilityCards(habilidadesPreparadas)}
                ${infusoesPreparadas.length ? `
                    <div class="spell-level-header" data-key="prepared-infusions" style="cursor:pointer; display:flex; align-items:center; gap:6px; background:rgba(255,255,255,0.03); padding:7px 8px; border-radius:4px; border:1px solid rgba(255,255,255,0.05); margin:8px 0;">
                        <span class="prepared-level-arrow" style="color:#9c27b0; width:14px;">${infusionsCollapsed ? '▸' : '▾'}</span>
                        <span style="font-weight:700; font-size:12px; color:#ccc; text-transform:uppercase;">Infusões</span>
                        <span style="margin-left:auto; font-size:10px; color:#666; background:#111; padding:2px 6px; border-radius:4px;">${infusoesPreparadas.length}</span>
                    </div>
                    <div class="prepared-level-content" style="${infusionsCollapsed ? 'display:none;' : ''}">
                        ${renderPreparedAbilityCards(infusoesPreparadas)}
                    </div>
                ` : ''}
            </div>
        `;
  }

  let listaContent = `${magiasHTML}${habilidadesHTML}`;
  if (!habilidadesPreparadas.length && !infusoesPreparadas.length && !magiasPreparadas.length) {
    listaContent = `<div class="empty-tip">Nenhuma habilidade ou magia preparada/ativa.</div>`;
  }

  conteudoEl.innerHTML = `
        <div class="spells-wrapper">
            ${slotsHTML}
            ${slotsHTML ? '<hr style="border:0; border-top:1px solid rgba(255,255,255,0.1); margin: 15px 0;">' : ''}

           <div class="controls-row">
                <input id="filterPrepared" placeholder="Filtrar..." />
                <div class="right-controls" style="display:flex; align-items:center;">
                    <div class="dt-magias" id="btnOpenDTConfig_Prep" style="cursor:pointer;" title="Clique para configurar">
                        <label style="cursor:pointer; color:#9c27b0;">DT DE MAGIAS ⚙️</label>
                        <input id="dtMagiasInput_Prep" type="text" value="${state.dtMagias}" readonly 
                               style="cursor:pointer; font-weight:bold; color:#fff; text-align:center; min-width:80px;" />
                    </div>
                </div>
            </div>
            <div style="display: flex; justify-content: center; width: 100%; margin-bottom: 12px; margin-top: -4px;">
                ${getHeaderDiceHtml('Ataque Mágico')}
            </div>
              ${listaContent}
        </div>
    `;

  // --- EVENTOS DA PÁGINA ---

  // 1. Configurar DT e Slots
  const btnDTPrep = document.getElementById('btnOpenDTConfig_Prep');
  if (btnDTPrep) btnDTPrep.addEventListener('click', openDTConfigModal);
  bindSlotEvents();

  // REMOVIDO: bindSpellAttackEvents(); -> Essa função não existe e estava travando o código.

  // 2. Filtro Rápido (Corrigido para Mobile)
  const filterInput = document.getElementById('filterPrepared');
  if (filterInput) {
    filterInput.addEventListener('input', (e) => {
      const val = e.target.value.toLowerCase();
      conteudoEl.querySelectorAll('.card').forEach(c => {
        const txt = c.textContent.toLowerCase();

        if (txt.includes(val)) {
          c.style.removeProperty('display');
        } else {
          c.style.setProperty('display', 'none', 'important');
        }
      });
    });
  }

  // 3. Toggles de Seção
  const btnToggleMagias = document.getElementById('toggle-magias');
  if (btnToggleMagias) {
    btnToggleMagias.addEventListener('click', (e) => {
      if (e.target.closest('#btnRollSpellAttack_PrepHeader')) return;
      state.minimizedPreparedSpells = !state.minimizedPreparedSpells;
      saveLocalUiState();
      // saveStateToServer(); <--- REMOVA ISSO
      renderActiveTab();
    });
  }

  bindSpellLevelHeaders();
  bindOrganizationControls('prepared', renderPreparedSpells);
  const btnToggleHabs = document.getElementById('toggle-habs');
  if (btnToggleHabs) {
    btnToggleHabs.addEventListener('click', () => {
      state.minimizedPreparedAbilities = !state.minimizedPreparedAbilities;
      saveLocalUiState();
      // saveStateToServer(); <--- REMOVA ISSO
      renderActiveTab();
    });
  }

  // =================================================================
  // 4. EVENTOS DE CARDS (CORRIGIDOS)
  // =================================================================

  bindSpellEvents();

  // --- HABILIDADES ---

  // A. Expandir (Habilidades)
  conteudoEl.querySelectorAll('.hab-card .card-header').forEach(h => {
    h.addEventListener('click', (ev) => {
      if (ev.target.closest('.check-ativar')) return;
      const id = h.closest('.card').dataset.id;
      const hab = state.abilities.find(a => String(a.id) === String(id));
      if (hab) {
        hab.expanded = !hab.expanded;
          rememberExpanded('abilities', id, hab.expanded);
        renderActiveTab();
      }
    });
  });

  // B. Checkbox (Desativar)
  conteudoEl.querySelectorAll('.hab-activate').forEach(ch => {
    ch.addEventListener('change', (ev) => {
      window.travarTelaParaClique();
      const id = ev.target.dataset.id;
      const hab = state.abilities.find(a => String(a.id) === String(id));
      if (hab) {
        hab.active = ev.target.checked;
        saveStateToServer();
        renderActiveTab();
      }
    });
    ch.addEventListener('click', e => e.stopPropagation());
  });

  // C. REMOVER Habilidade
  conteudoEl.querySelectorAll('.remover-hab').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      const id = btn.dataset.id;
      removeTalentAttributeBonus(state.abilities.find(a => String(a.id) === String(id)));
      state.abilities = state.abilities.filter(a => String(a.id) !== String(id));
      saveStateToServer();
      renderActiveTab();
      window.dispatchEvent(new CustomEvent('sheet-updated'));

    });
  });

  // D. EDITAR Habilidade
  conteudoEl.querySelectorAll('.editar-hab').forEach(btn => {
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      const id = btn.dataset.id;
      const hab = state.abilities.find(a => String(a.id) === String(id));
      if (hab) openNewAbilityModal(hab);
    });
  });
  bindHeaderDiceEvents();
}

/* ---------------- CATALOGO DE ITENS (DESIGN UNIFICADO) ---------------- */

const ITEM_CATEGORIES = ['Armas', 'Armaduras', 'Utensílios', 'Conjuntos', 'Provisão'];
const ITEM_CATEGORIA_MESTRE = 'Itens Mágicos';

const ITEM_SUBCATEGORIES = {
  'Armas': ['Corpo-a-corpo', 'A distancia', 'Munição'/*, 'Fora de epoca'*/],
  'Armaduras': ['Armaduras', 'Escudos'],
  'Utensílios': ['Utensílios gerais', 'Focos Mágicos'],
  'Conjuntos': ['Kits', 'Pacotes', 'Ferramentas'],
  'Provisão': ['Comida', 'Transporte/Animais', 'Hospedagem'],
  'Itens Mágicos': ['Armas Mágicas', 'Armaduras e Escudos Mágicos', 'Anéis', 'Bastões',
    'Cajados', 'Varinhas', 'Poções e Óleos', 'Itens Maravilhosos',
    'Tatuagens Mágicas', 'Artefatos e Relíquias']
};

/* Itens Magicos so aparecem para o mestre, em aba separada. O
   servidor ja filtra a resposta; aqui a busca e as abas respeitam
   a mesma permissao mesmo com catalogo antigo em memoria. */
function usuarioEhMestreCatalogo() {
  return window.currentAccount?.isMaster === true;
}
function itensCatalogoVisiveis() {
  const itens = itemCatalog || [];
  return usuarioEhMestreCatalogo()
    ? itens
    : itens.filter(item => item.category !== ITEM_CATEGORIA_MESTRE);
}
window.usuarioEhMestreCatalogo = usuarioEhMestreCatalogo;
window.itensCatalogoVisiveis = itensCatalogoVisiveis;

/* ---------------- CATALOGO DE ITENS (DESIGN RESTAURADO + BOTÃO MANUAL) ---------------- */
window.openItemCatalogOverlay = () => {
  if (window.catalogosEstado !== 'pronto') {
    abrirCatalogoAposCarregar(() => window.openItemCatalogOverlay());
    return;
  }
  const existing = document.querySelector('.catalog-overlay-large-items');
  if (existing) existing.remove();

  let activeCat = 'Armas';
  let activeSub = 'Corpo-a-corpo';
  let addedCount = 0;

  const overlay = document.createElement('div');
  overlay.className = 'catalog-overlay-large catalog-overlay-large-items item-catalog-prototype';

  const categoriasVisiveis = usuarioEhMestreCatalogo()
    ? [...ITEM_CATEGORIES, ITEM_CATEGORIA_MESTRE]
    : ITEM_CATEGORIES;
  const catsHtml = categoriasVisiveis.map((c, i) =>
    `<button class="ability-class-btn ${i === 0 ? 'active' : ''}" data-cat="${c}">${c}</button>`
  ).join('');

  overlay.innerHTML = `
      <div class="catalog-large item-catalog-modal" role="dialog" aria-modal="true">
        <div class="item-catalog-topbar">
          <div class="item-catalog-title-area">
            <h3>Lista Padrão de Itens</h3>
            <span class="item-catalog-count" id="itemCatalogCount">0 no catálogo · 0 adicionados</span>
          </div>
          <div class="item-catalog-header-actions">
            <button id="btnCriarManual" class="item-catalog-create">Criar<span class="catalog-create-long"> Manualmente</span></button>
            <button class="catalog-large-close" title="Fechar" aria-label="Fechar">✕</button>
          </div>
        </div>
        <div class="item-catalog-tabs" id="item-cats-row">${catsHtml}</div>
        <div class="item-catalog-filterbar">
          <div class="item-catalog-subfilters" id="item-subs-row"></div>
          <span class="item-catalog-results" id="itemCatalogResults"></span>
          <div class="item-catalog-search">
            <span aria-hidden="true">⌕</span>
            <input id="catalogItemSearch" placeholder="Ex: espada, dano cortante, escudo..." />
          </div>
        </div>
        <div class="item-catalog-workspace">
          <div class="item-catalog-grid-pane">
            <div class="item-catalog-grid" id="itemCatalogGrid"></div>
          </div>
          <aside class="item-catalog-inspector" id="itemCatalogInspector" aria-live="polite"></aside>
        </div>
      </div>
    `;

  document.body.appendChild(overlay);
  checkScrollLock();

  // --- EVENTO DO BOTÃO CRIAR MANUAL ---
  const btnManual = overlay.querySelector('#btnCriarManual');
  const atualizarContadorCatalogo = () => {
    const count = overlay.querySelector('#itemCatalogCount');
    if (!count) return;
    const total = itensCatalogoVisiveis().length;
    count.textContent = `${total} ${total === 1 ? 'item' : 'itens'} no catálogo · ${addedCount} ${addedCount === 1 ? 'adicionado' : 'adicionados'} agora`;
  };
  const incrementCatalogCount = () => {
    addedCount += 1;
    atualizarContadorCatalogo();
  };

  btnManual.onclick = () => {
    overlay.remove(); // Fecha o catálogo
    openItemModal(null); // Abre o modal manual (função existente)
  };
  // ------------------------------------

  overlay.querySelector('.catalog-large-close').onclick = () => { overlay.remove(); checkScrollLock(); };

  function renderSubs() {
    const row = overlay.querySelector('#item-subs-row');
    const subs = ITEM_SUBCATEGORIES[activeCat] || [];
    if (subs.length === 0) { row.style.display = 'none'; }
    else {
      row.style.display = 'flex';
      row.innerHTML = subs.map(s => `<button class="ability-sub-btn ${s === activeSub ? 'active' : ''}" data-sub="${s}">${s}</button>`).join('');
    }
    row.querySelectorAll('.ability-sub-btn').forEach(btn => {
      btn.onclick = () => { activeSub = btn.dataset.sub; renderSubs(); renderList(); };
    });
  }

  function renderList() {
    const container = overlay.querySelector('#itemCatalogGrid');
    const inspector = overlay.querySelector('#itemCatalogInspector');
    const results = overlay.querySelector('#itemCatalogResults');
    const searchInput = textoSemAcentoBusca(overlay.querySelector('#catalogItemSearch').value);
    const searchTerms = searchInput.split(',').map(t => t.trim()).filter(t => t);

    const visiveis = itensCatalogoVisiveis();
    let items = searchTerms.length > 0
      ? visiveis
      : visiveis.filter(i => i.category === activeCat);

    if (searchTerms.length === 0 && ITEM_SUBCATEGORIES[activeCat]?.length > 0) {
      items = items.filter(i => i.subcategory === activeSub);
    }

    let gruposBusca = null;
    if (searchTerms.length > 0) {
      const termoPrincipal = searchTerms.join(' ');
      const aliasesDe = item => (Array.isArray(item.aliases) ? item.aliases : [])
        .map(alias => textoSemAcentoBusca(alias)).filter(Boolean);
      const tagsDe = item => (Array.isArray(item.searchTags) ? item.searchTags : [])
        .map(tag => textoSemAcentoBusca(tag)).filter(Boolean);
      items = items.filter(item => {
        const searchableText = textoSemAcentoBusca([
          item.name, ...(Array.isArray(item.aliases) ? item.aliases : []),
          ...(Array.isArray(item.searchTags) ? item.searchTags : []),
          textoSemHtml(item.description), item.type, item.tipoArma,
          item.proficiency, item.damageType,
          Array.isArray(item.damageTypes) ? item.damageTypes.join(' ') : '',
          item.caracteristicas ? item.caracteristicas.join(' ') : '',
          item.category, item.subcategory, item.rarity, item.armaBase, item.armaBaseTipo, item.armaduraBase, item.armaduraBaseTipo,
          item.empunhadura, item.defense ? `CA ${item.defense}` : '',
          item.defenseBonus ? `CA ${item.defenseBonus}` : ''
        ].filter(Boolean).join(' '));
        return searchTerms.every(term => searchableText.includes(term));
      });
      // Relevancia: nome ou alias exato primeiro, depois nome, alias e
      // tag; mencao so na descricao fica por ultimo. Dentro do mesmo
      // nivel, searchPriority dos dados desempata (maior primeiro).
      const relevancia = item => {
        const nome = textoSemAcentoBusca(item.name);
        const aliases = aliasesDe(item);
        if (nome === termoPrincipal || aliases.includes(termoPrincipal)) return 0;
        if (nome.startsWith(termoPrincipal)) return 1;
        if (nome.includes(termoPrincipal)) return 2;
        if (aliases.some(alias => alias.includes(termoPrincipal))) return 3;
        if (tagsDe(item).some(tag => tag === termoPrincipal)) return 4;
        if (searchTerms.every(term => nome.includes(term))) return 5;
        if (tagsDe(item).some(tag => searchTerms.every(term => tag.includes(term)))) return 6;
        return 7;
      };
      const ehKitOuPacote = item => item.category === 'Conjuntos'
        || item.subcategory === 'Kits' || item.subcategory === 'Pacotes';
      const grupoDe = item => relevancia(item) === 0 ? 0
        : ehKitOuPacote(item) ? 2 : 1;
      items = [...items].sort((a, b) => grupoDe(a) - grupoDe(b)
        || relevancia(a) - relevancia(b)
        || (Number(b.searchPriority) || 0) - (Number(a.searchPriority) || 0)
        || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
      // Com resultado exato, separa principal, relacionados e kits ou
      // pacotes que contem o item, em vez de misturar tudo na grade.
      if (items.some(item => grupoDe(item) === 0) && items.length > 1) {
        gruposBusca = new Map(items.map(item => [item.id, grupoDe(item)]));
      }
    }

    results.textContent = `${items.length} ${items.length === 1 ? 'item' : 'itens'}`;

    if (items.length === 0) {
      container.innerHTML = `<div class="item-catalog-empty">Nenhum item encontrado.</div>`;
      inspector.innerHTML = `<div class="item-catalog-inspector-empty">Selecione um item para ver os detalhes.</div>`;
      return;
    }

    let selectedId = container.dataset.selectedId;
    if (!items.some(item => item.id === selectedId)) selectedId = items[0].id;
    container.dataset.selectedId = selectedId;

    const rotulosGrupo = ['Resultado principal', 'Relacionados', 'Kits e pacotes'];
    let grupoAnterior = -1;
    container.innerHTML = items.map(item => {
      const grupo = gruposBusca ? gruposBusca.get(item.id) : -1;
      const cabecalhoGrupo = gruposBusca && grupo !== grupoAnterior
        ? `<div class="item-catalog-group-title">${rotulosGrupo[grupo]}</div>` : '';
      grupoAnterior = grupo;
      const dano2M = item.damage2Hands ? ` / ${item.damage2Hands}` : '';
      const highlightVal = item.type === 'Arma'
        ? (item.damage ? `${item.damage}${dano2M}` : (item.requerArmaBase ? 'arma base' : 'sem dano'))
        : item.defense ? `CA ${item.defense}`
          : item.requerArmaduraBase ? 'armadura base'
          : item.defenseBonus ? `CA ${item.defenseBonus}` : item.subcategory || item.type || 'Item';
      const metaInfo = item.type === 'Arma'
        ? `${item.tipoArma || ''} • ${item.proficiency || ''}`
        : item.type === 'Proteção'
          ? `${item.tipoItem || ''} • ${item.proficiency || ''}`
          : `${item.category || ''} • ${item.subcategory || item.type || 'Item'}`;

      return cabecalhoGrupo + `
        <div class="item-catalog-slot ${item.id === selectedId ? 'selected' : ''}" data-id="${item.id}" role="button" tabindex="0">
          <div class="item-catalog-slot-top">
            <span>${item.name}</span>
            <button class="item-catalog-add" data-id="${item.id}" title="Adicionar">+</button>
          </div>
          <div class="item-catalog-slot-art">${renderItemImage(item, 'catalog-card-image')}</div>
          <div class="item-catalog-slot-bottom">
            <small>${metaInfo}</small>
            <strong>${highlightVal}</strong>
          </div>
        </div>`;
    }).join('');

    const selectedItem = items.find(item => item.id === selectedId) || items[0];
    const selectedType = Array.isArray(selectedItem.damageTypes)
      ? selectedItem.damageTypes.map(normalizarTipoDano).join(', ')
      : normalizarTipoDano(selectedItem.damageType);
    const stats = [
      selectedItem.damage ? ['Dano', selectedItem.damage]
        : selectedItem.requerArmaBase ? ['Dano', `da arma base (${selectedItem.armaBaseTipo || 'escolher'})`]
        : selectedItem.semDanoProprio ? ['Dano', 'sem dano próprio'] : null,
      selectedItem.damage2Hands ? ['Dano (2 mãos)', selectedItem.damage2Hands] : null,
      selectedType ? ['Tipo', selectedType] : null,
      selectedItem.attackBonus ? ['Bônus de acerto', selectedItem.attackBonus] : null,
      selectedItem.damageBonus ? ['Bônus de dano', selectedItem.damageBonus] : null,
      selectedItem.criticalBonus ? ['Bônus de crítico', `${selectedItem.criticalBonus}${selectedItem.criticalBonusSomente20 ? ' (20 natural)' : ''}`] : null,
      selectedItem.empunhadura ? ['Empunhadura', selectedItem.empunhadura] : null,
      selectedItem.type === 'Arma' ? ['Alcance', alcanceExibicaoItem(selectedItem)] : null,
      selectedItem.caracteristicas?.length ? ['Características', selectedItem.caracteristicas.join(', ')] : null,
      selectedItem.defense ? ['Defesa', `CA ${selectedItem.defense}`]
        : selectedItem.requerArmaduraBase ? ['Defesa', `da base (${selectedItem.armaduraBaseTipo || 'escolher'})`] : null,
      selectedItem.defenseBonus ? ['Bônus de CA', `${selectedItem.defenseBonus}${selectedItem.defenseBonusCondicao ? ` (${selectedItem.defenseBonusCondicao})` : ''}`] : null,
      selectedItem.saveBonus ? ['Bônus de resistência', selectedItem.saveBonus] : null,
      selectedItem.rarity ? ['Raridade', selectedItem.rarity] : null,
      selectedItem.attunement ? ['Sintonização', selectedItem.attunement] : null,
      precoPesoDoItem(selectedItem).preco ? ['◈ Preço', precoPesoDoItem(selectedItem).preco] : null,
      precoPesoDoItem(selectedItem).peso ? ['◈ Peso', `${precoPesoDoItem(selectedItem).peso} kg`] : null
    ].filter(Boolean);
    const statsHtml = stats.map(([label, value]) => `<div><span>${label}</span><strong>${value}</strong></div>`).join('');

    inspector.innerHTML = `
      <div class="item-catalog-inspector-scroll">
        <div class="item-catalog-showcase">
          <span>${selectedItem.subcategory || selectedItem.type || 'Item'}</span>
          ${renderItemImage(selectedItem, 'item-catalog-inspector-image')}
        </div>
        <div class="item-catalog-inspector-title">
          <h4>${selectedItem.name}</h4>
          <p>${selectedItem.proficiency || selectedItem.tipoItem || selectedItem.subcategory || ''}</p>
        </div>
        ${statsHtml ? `<div class="item-catalog-stats">${statsHtml}</div>` : ''}
        <div class="item-catalog-description">${selectedItem.description || 'Sem descrição.'}</div>
      </div>
      <div class="item-catalog-inspector-actions">
        <button class="item-catalog-add-sheet" data-id="${selectedItem.id}">+ Adicionar à Ficha</button>
        <button class="item-catalog-customize" data-id="${selectedItem.id}">Personalizar</button>
      </div>`;

    container.querySelectorAll('.item-catalog-slot').forEach(slot => {
      const select = () => {
        container.dataset.selectedId = slot.dataset.id;
        renderList();
      };
      slot.onclick = select;
      slot.onkeydown = (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          select();
        }
      };
    });

    container.querySelectorAll('.item-catalog-add').forEach(btn => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        if (adicionarItemDoCatalogo(btn.dataset.id)) incrementCatalogCount();
        btn.textContent = '✓';
        setTimeout(() => { if (btn.isConnected) btn.textContent = '+'; }, 1000);
      };
    });

    inspector.querySelector('.item-catalog-add-sheet')?.addEventListener('click', (ev) => {
      const btnAdicionar = ev.currentTarget;
      if (adicionarItemDoCatalogo(btnAdicionar.dataset.id)) incrementCatalogCount();
      btnAdicionar.textContent = '✓ Adicionado';
      setTimeout(() => { if (btnAdicionar.isConnected) btnAdicionar.textContent = '+ Adicionar à Ficha'; }, 1000);
    });
    inspector.querySelector('.item-catalog-customize')?.addEventListener('click', (ev) => {
      const item = itensCatalogoVisiveis().find(x => x.id === ev.currentTarget.dataset.id);
      if (!item) return;
      overlay.remove();
      checkScrollLock();
      openItemModal(item);
    });
  }

  overlay.querySelectorAll('.ability-class-btn').forEach(btn => {
    btn.onclick = () => {
      overlay.querySelectorAll('.ability-class-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeCat = btn.dataset.cat;
      activeSub = ITEM_SUBCATEGORIES[activeCat] ? ITEM_SUBCATEGORIES[activeCat][0] : '';
      renderSubs(); renderList();
    };
  });

  overlay.querySelector('#catalogItemSearch').oninput = renderList;
  atualizarContadorCatalogo();
  renderSubs();
  renderList();
};


window.toggleCatalogItemDetails = (el) => {
  const body = el.parentElement.parentElement.querySelector('.catalog-body-detail');
  const btn = el.querySelector('.catalog-card-toggle');
  const isHidden = body.style.display === 'none';
  body.style.display = isHidden ? 'block' : 'none';
  btn.textContent = isHidden ? '▾' : '▸';
};

// Função chamada pelo botão "+" do catálogo
window.adicionarItemDoCatalogo = (id) => {
  const i = itensCatalogoVisiveis().find(x => x.id === id);
  if (!i) {
    if (typeof exibirAvisoTemporario === 'function') {
      exibirAvisoTemporario('Item fora do catálogo permitido para esta conta.');
    }
    return false;
  }

  // Arma generica sem base e arma sem dado nao entram com 1d4
  // silencioso: abre o editor para escolher a base/preencher.
  if ((i.requerArmaBase && !i.armaBase) || (i.requerArmaduraBase && !i.armaduraBase)
      || (i.type === 'Arma' && !i.damage && !i.semDanoProprio)) {
    const msg = i.requerArmaBase
      ? `${i.name} é uma propriedade sobre ${i.armaBaseTipo || 'uma arma'}: escolha a arma base para herdar dado, tipo, propriedades e alcance.`
      : i.requerArmaduraBase
        ? `${i.name} é um modelo sobre ${i.armaduraBaseTipo || 'uma armadura'}: escolha a armadura base para herdar CA, tipo, teto de Destreza, furtividade e força mínima.`
        : `${i.name} está sem dado de dano no catálogo: preencha o dano ou marque sem dano próprio.`;
    if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(msg);
    document.querySelector('.catalog-overlay-large-items')?.remove();
    checkScrollLock();
    openItemModal({ ...i });
    return false;
  }

  let defaultAttr = 'Nenhum';
  if (i.type === 'Arma') {
    const carac = (i.caracteristicas || []).join(' ').toLowerCase();
    if (itemEhDistancia(i)) defaultAttr = 'Destreza';
    else if (/ágil|agil|acuidade/.test(carac)) {
      defaultAttr = getAttributeMod('dex') > getAttributeMod('for') ? 'Destreza' : 'Força';
    } else defaultAttr = 'Força';
  }

  const novoItem = {
    ...i,
    id: uid(),
    catalogId: i.id,
    expanded: false,
    favorite: false,
    equip: false,
    sintonizado: false,
    isEquipable: true,
    attackAttribute: i.attackAttribute || defaultAttr,
    damageAttribute: i.damageAttribute || defaultAttr,
    attackBonus: i.attackBonus || '',
    damageBonus: i.damageBonus || '',
    criticalBonus: i.criticalBonus || '',
    defenseBonus: i.defenseBonus || '',
    attunement: i.attunement || 'Não',
    crit: i.crit || '20',
    multiplicador: i.multiplicador || '2',
    alcance: i.type === 'Arma'
      ? (String(i.alcance || '').trim() || (itemEhDistancia(i) ? '' : alcanceExibicaoItem(i)))
      : (i.alcance || ''),
    damage: i.damage || '',
    damage2Hands: i.damage2Hands || '',
    useTwoHands: false,
    damageTypes: Array.isArray(i.damageTypes) ? [...i.damageTypes]
      : (Array.isArray(i.damageType) ? [...i.damageType] : (i.damageType ? [i.damageType] : [])),
    moreDmgList: Array.isArray(i.moreDmgList) ? i.moreDmgList.map(extra => ({ ...extra })) : [],
    caracteristicas: Array.isArray(i.caracteristicas) ? [...i.caracteristicas] : []
  };
  delete novoItem.disabled;

  state.inventory.unshift(novoItem);
  renderInventory();
  saveStateToServer();
  if (typeof atualizarAC === 'function') atualizarAC();
  window.dispatchEvent(new CustomEvent('sheet-updated'));
  if (itemRequerSintonizacao(novoItem) && typeof exibirAvisoTemporario === 'function') {
    exibirAvisoTemporario(`${novoItem.name} adicionado. Sintonize no cartão para ativar o efeito (limite ${LIMITE_SINTONIZADOS}).`);
  }
  return true;
};

/* ---------------- HABILIDADES CATALOG / NOVA HABILIDADE ---------------- */
function openAbilityCatalogOverlay() {
  if (window.catalogosEstado !== 'pronto') {
    abrirCatalogoAposCarregar(() => openAbilityCatalogOverlay());
    return;
  }
  const existing = document.querySelector('.catalog-overlay-large-abilities');
  if (existing) { existing.remove(); checkScrollLock(); cancelPendingASISelection(); return; }

  const classesDoCatalogo = {};
  (abilityCatalog || []).forEach(entry => {
    const classe = String(entry.class || '').trim();
    if (!classe) return;
    if (!classesDoCatalogo[classe]) classesDoCatalogo[classe] = new Set();
    const sub = String(entry.subclass || '').trim();
    if (sub) classesDoCatalogo[classe].add(sub);
  });
  const mapaSubclasses = Object.keys(classesDoCatalogo).length
    ? Object.fromEntries(Object.entries(classesDoCatalogo).map(([classe, subs]) => [classe, [...subs].sort()]))
    : Object.fromEntries(Object.entries(CLASSES_WITH_SUBCLASSES).map(([classe, subs]) => [
        classe, [...new Set((subs || []).map(sub => String(sub || '').trim()).filter(Boolean))]
      ]));
  const classesDisponiveis = Object.keys(mapaSubclasses).filter(classe => classe.trim());
  let activeClass = classesDisponiveis.includes('Talentos') ? 'Talentos' : classesDisponiveis[0];
  let activeClassHabilitySelected = true;
  let activeSubclass = null;

  // Controle de Expansão (false = Recluso/Scroll, true = Expandido)
  let isSubclassesExpanded = false;

  const overlay = document.createElement('div');
  overlay.className = 'catalog-overlay-large catalog-overlay-large-abilities item-catalog-prototype catalogs-text-first';

  // Botões das classes (topo)
  const classesHtml = classesDisponiveis.map(c =>
    `<button type="button" class="ability-class-btn ${c === activeClass ? 'active' : ''}" data-class="${escapeHtml(c)}">${escapeHtml(c)}</button>`
  ).join('');

  overlay.innerHTML = `
      <div class="catalog-large item-catalog-modal" role="dialog" aria-modal="true" aria-labelledby="abilityCatalogTitle">
        <div class="item-catalog-topbar">
          <div class="item-catalog-title-area">
            <h3 id="abilityCatalogTitle">Adicionar Habilidades</h3>
          </div>
          <div class="item-catalog-header-actions">
            <button id="catalog-new-hab" class="btn-add" type="button">Nova<span class="catalog-create-long"> Habilidade</span></button>
            <button type="button" class="catalog-large-close" title="Fechar" aria-label="Fechar">✖</button>
          </div>
        </div>

        <div class="catalog-large-classes item-catalog-tabs">
          ${classesHtml}
        </div>

        <div id="catalog-class-habilities-row" class="item-catalog-subfilters"></div>
        <div id="catalog-subclasses-row" class="item-catalog-subfilters"></div>

        <div class="item-catalog-filterbar">
          <div class="item-catalog-search">
            <input id="catalogAbilitySearch" type="search" placeholder="Ex: ataque, guerreiro (separa por vírgula)..." />
          </div>
          <span class="item-catalog-results" id="abilitiesCatalogResults">0 habilidades</span>
        </div>

        <div class="item-catalog-workspace">
          <div class="item-catalog-grid-pane">
            <div class="catalog-large-list abilities-list-large"></div>
          </div>
          <aside class="item-catalog-inspector" id="abilityCatalogInspector" aria-live="polite"></aside>
        </div>
      </div>
    `;

  document.body.appendChild(overlay);
  checkScrollLock();

  overlay.querySelector('.catalog-large-close').onclick = () => {
    overlay.remove();
    checkScrollLock();
    cancelPendingASISelection();
  };

  overlay.querySelector('#catalog-new-hab').onclick = () => {
    overlay.remove();
    checkScrollLock();
    cancelPendingASISelection();
    openNewAbilityModal(null);
  };

  overlay.querySelectorAll('.ability-class-btn').forEach(btn => {
    btn.onclick = () => {
      overlay.querySelectorAll('.ability-class-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeClass = btn.dataset.class;


      activeClassHabilitySelected = true;
      activeSubclass = null;

      renderClassHabilitiesRow();
      renderSubclassesRow();
      renderCatalogList();
      btn.scrollIntoView({ inline: 'center', behavior: 'smooth' });
    };
  });

  function renderClassHabilitiesRow() {
    const row = overlay.querySelector('#catalog-class-habilities-row');
    if (!activeClass) { row.style.display = 'none'; return; }

    const subs = mapaSubclasses[activeClass] || [];
    const hasSubclasses = subs.length > 0;

    row.style.display = 'flex';
    row.style.alignItems = 'center';

    let html = '';

    // --- ALTERAÇÃO AQUI: Remove o botão se for Antecedentes ---
    if (activeClass !== 'Antecedentes') {
      html += `<button class="catalog-class-hability-pill ${activeClassHabilitySelected ? 'active' : ''}">Habilidades de ${activeClass}</button>`;
    }

    if (hasSubclasses) {
      // Ícone ⊞ para expandir (grid) e ⇄ para recluso (scroll)
      html += `<button id="toggle-sub-expansion" class="toggle-expansion-btn" title="Alternar visualização">
                ${isSubclassesExpanded ? '⇄' : '⊞'}
               </button>`;
    }

    row.innerHTML = html;

    // Só adiciona o evento de clique se o botão existir (não for Antecedentes)
    const pillBtn = row.querySelector('.catalog-class-hability-pill');
    if (pillBtn) {
      pillBtn.onclick = function () {
        activeClassHabilitySelected = true;
        activeSubclass = null;
        renderClassHabilitiesRow();
        overlay.querySelectorAll('.ability-sub-btn').forEach(b => b.classList.remove('active'));
        renderCatalogList();
      };
    }

    if (hasSubclasses) {
      row.querySelector('#toggle-sub-expansion').onclick = () => {
        isSubclassesExpanded = !isSubclassesExpanded;
        renderClassHabilitiesRow();
        renderSubclassesRow();
      };
    }
  }

  function renderSubclassesRow() {
    const row = overlay.querySelector('#catalog-subclasses-row');
    const subs = mapaSubclasses[activeClass] || [];

    if (!subs.length) { row.style.display = 'none'; return; }

    row.style.display = 'flex';

    // Ajuste dinâmico do estilo baseado no botão de toggle
    if (isSubclassesExpanded) {
      row.style.flexWrap = 'wrap';
      row.style.overflowX = 'visible';
    } else {
      row.style.flexWrap = 'nowrap';
      row.style.overflowX = 'auto';
    }

    row.innerHTML = subs.filter(sub => String(sub || '').trim()).map(s => `<button type="button" class="ability-sub-btn ${s === activeSubclass ? 'active' : ''}" data-sub="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join('');

    row.querySelectorAll('.ability-sub-btn').forEach(b => {
      b.onclick = () => {
        overlay.querySelectorAll('.ability-sub-btn').forEach(x => x.classList.remove('active'));
        overlay.querySelector('.catalog-class-hability-pill')?.classList.remove('active');
        b.classList.add('active');
        activeClassHabilitySelected = false;
        activeSubclass = b.dataset.sub;
        renderCatalogList();
      };
    });
  }

  /* =============================================================
   CORREÇÃO: IMPORTAR STATUS DO CATÁLOGO (DireitaJS.js)
   Substitua a função renderCatalogList DENTRO de openAbilityCatalogOverlay:
============================================================= */
  function renderCatalogList() {
    const container = overlay.querySelector('.abilities-list-large');
    const searchInput = overlay.querySelector('#catalogAbilitySearch').value.toLowerCase();
    const searchTerms = searchInput.split(',').map(t => t.trim()).filter(t => t);
    const inspector = overlay.querySelector('#abilityCatalogInspector');
    const results = overlay.querySelector('#abilitiesCatalogResults');

    let items = abilityCatalog.filter(it => {
      if (activeClass) {
        if (activeClassHabilitySelected) {
          if (it.class !== activeClass || (it.subclass && it.subclass !== '')) return false;
        } else if (activeSubclass) {
          if (it.class !== activeClass || it.subclass !== activeSubclass) return false;
        }
      }
      if (searchTerms.length > 0) {
        const fullText = [
          it.name, it.description, it.summary, it.class, it.subclass, it.category,
          it.action, it.range, it.duration, it.recharge, it.prerequisites, it.item,
          it.level, ...(Array.isArray(it.levels) ? it.levels : []),
          ...(Array.isArray(it.traits) ? it.traits.flatMap(trait => [trait.label, trait.text]) : [])
        ].filter(Boolean).join(' ').toLowerCase();
        return searchTerms.every(term => fullText.includes(term));
      }
      return true;
    });

    results.textContent = `${items.length} ${items.length === 1 ? 'habilidade' : 'habilidades'}`;
    if (!items.length) {
      container.innerHTML = `<div class="item-catalog-empty">Nenhuma habilidade encontrada.</div>`;
      inspector.innerHTML = `<div class="item-catalog-inspector-empty">Selecione uma habilidade para ver os detalhes.</div>`;
      return;
    }

    let selectedId = container.dataset.selectedId;
    if (!items.some(item => item.id === selectedId)) selectedId = items[0].id;
    container.dataset.selectedId = selectedId;
    container.innerHTML = `
      <div class="catalog-text-cards">
        ${items.map(c => formatCatalogAbilityTextCard(c, c.id === selectedId)).join('')}
      </div>
    `;

    const selectedAbility = items.find(item => item.id === selectedId);
    inspector.innerHTML = formatCatalogAbilityInspector(selectedAbility);
    inspector.querySelector('.catalog-customize-ability-btn').onclick = () => {
      const source = abilityCatalog.find(item => item.id === selectedId);
      if (source) openNewAbilityModal(createAbilityFromCatalog(source), { createCopy: true });
    };

    // --- CORREÇÃO AQUI: Adicionar Habilidade com Status ---
    overlay.querySelectorAll('.catalog-add-ability-btn').forEach(btn => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const originalLabel = btn.textContent;
        const id = btn.dataset.id;
        const c = abilityCatalog.find(x => x.id === id);
        if (!c) return;

        const novo = createAbilityFromCatalog(c);
        state.abilities.unshift(novo);
        const chosenForASI = Boolean(
          window.pendingASIAbilityId &&
          String(novo.category || '').toLocaleLowerCase('pt-BR').includes('talento')
        );
        let asiCompletion = null;
        if (chosenForASI) {
          overlay.remove();
          checkScrollLock();
          asiCompletion = completePendingASIWithFeat(novo, false);
        }
        renderAbilities();
        saveStateToServer();
        setTimeout(() => processAbilityAcquisition(
          novo,
          typeof asiCompletion === 'function' ? asiCompletion : undefined
        ), 0);

        // Força a Esquerda a recalcular (caso a habilidade dê bônus passivo e você a ative depois)
        window.dispatchEvent(new CustomEvent('sheet-updated'));

        btn.textContent = '✓';
        setTimeout(() => btn.textContent = originalLabel, 1000);
      };
    });

    container.querySelectorAll('.catalog-card-ability').forEach(card => {
      const selectAbility = () => {
        container.dataset.selectedId = card.dataset.id;
        renderCatalogList();
      };
      card.onclick = event => {
        if (event.target.closest('.catalog-add-ability-btn')) return;
        selectAbility();
      };
      card.onkeydown = event => {
        if (event.target.closest('.catalog-add-ability-btn')) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          selectAbility();
        }
      };
    });
  }

  overlay.querySelector('#catalogAbilitySearch').oninput = renderCatalogList;

  renderClassHabilitiesRow();
  renderSubclassesRow();
  renderCatalogList();
}


/* CA unica: tela, salvamento (classeArmadura) e VTT usam esta conta.
   Mapa do hexagrama: n1 CON, n2 DES, n3 SAB, n4 CAR, n5 INT, n6 FOR. */
function bonusCADeTexto(texto, mods, proficiencia) {
  const bruto = String(texto || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!bruto) return 0;
  // Dado (ex.: +1d8 de reacao) nao e bonus permanente.
  if (/D\d/.test(bruto)) return 0;
  const atributo = bruto.match(/^\+?(FOR|DES|DEX|CON|SAB|INT|CAR)$/);
  if (atributo) return mods[atributo[1] === 'DEX' ? 'DES' : atributo[1]] || 0;
  if (/^\+?PROF/.test(bruto)) return proficiencia;
  const numero = bruto.match(/^([+-]?\d+)$/);
  return numero ? parseInt(numero[1], 10) : 0;
}
window.bonusCADeTexto = bonusCADeTexto;

function calculateArmorClassDetails() {
  const modDoEstado = (chave, apelido) => {
    const bruto = state.atributos?.[chave];
    if (bruto !== undefined && bruto !== null && bruto !== '') {
      const valor = parseInt(bruto, 10);
      if (!Number.isNaN(valor)) return Math.floor((valor - 10) / 2);
    }
    return typeof getAttributeMod === 'function' ? getAttributeMod(apelido) : 0;
  };
  const mods = {
    CON: modDoEstado('n1', 'con'),
    DES: modDoEstado('n2', 'dex'),
    SAB: modDoEstado('n3', 'sab'),
    CAR: modDoEstado('n4', 'car'),
    INT: modDoEstado('n5', 'int'),
    FOR: modDoEstado('n6', 'for')
  };
  const nivelTotal = Object.values(state.niveisClasses || {})
    .reduce((acc, nivel) => acc + (parseInt(nivel, 10) || 0), 0);
  const proficiencia = typeof window.calcularProficiencia === 'function'
    ? window.calcularProficiencia(nivelTotal || 1)
    : Math.floor(((nivelTotal || 1) - 1) / 4) + 2;
  const inventario = state.inventory || [];
  const habilidades = state.abilities || [];
  const normalizar = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const armadura = inventario.find(i =>
    i.equip && (i.type === 'Proteção' || i.type === 'protecao') &&
    (i.tipoItem || '').toLowerCase() === 'armadura' &&
    defesaDerivadaItem(i) !== null);
  const escudo = inventario.find(i =>
    i.equip && (i.type === 'Proteção' || i.type === 'protecao') &&
    (i.tipoItem || '').toLowerCase() === 'escudo' &&
    defesaDerivadaItem(i) !== null);

  const temDefesaSemArmadura = (classe) => habilidades.some(a =>
    a.active && normalizar(a.title).includes('defesa sem armadura') &&
    (normalizar(a.class) === classe || normalizar(a.title).includes(classe)));

  // Formulas de base sem armadura vestida. Vale a maior, elas nao somam.
  const candidatas = [];
  if (!armadura) {
    candidatas.push({
      total: 10 + mods.DES, valorBase: 10, labelBase: 'BASE',
      valorAttr1: mods.DES, labelAttr1: 'DES', valorAttr2: 0, labelAttr2: '',
      tipoVisual: 'SEM ARMADURA', classeCss: 'nenhuma'
    });
    if (temDefesaSemArmadura('barbaro')) {
      candidatas.push({
        total: 10 + mods.DES + mods.CON, valorBase: 10, labelBase: 'BASE',
        valorAttr1: mods.DES, labelAttr1: 'DES', valorAttr2: mods.CON, labelAttr2: 'CON',
        tipoVisual: 'DEF. BÁRBARO', classeCss: 'barbaro'
      });
    }
    if (temDefesaSemArmadura('monge') && !escudo) {
      candidatas.push({
        total: 10 + mods.DES + mods.SAB, valorBase: 10, labelBase: 'BASE',
        valorAttr1: mods.DES, labelAttr1: 'DES', valorAttr2: mods.SAB, labelAttr2: 'SAB',
        tipoVisual: 'DEF. MONGE', classeCss: 'monge'
      });
    }
    // Armadura natural de raca (Autogonomo, Locathah, Loxodonte, Reptante,
    // Thri-Krin, Tortuga) e Resiliencia Draconica: formula gravada no
    // defenseBonus ("13+DES", "12+CON", "17") ou conhecida pelo titulo.
    habilidades.forEach(hab => {
      if (!hab.active) return;
      const titulo = normalizar(hab.title);
      let formula = String(hab.defenseBonus || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!/^\d{2}(\+(FOR|DES|DEX|CON|SAB|INT|CAR))?$/.test(formula)) {
        if (titulo.includes('resiliencia draconica')) formula = '13+DES';
        else return;
      }
      const partes = formula.match(/^(\d{2})(?:\+(FOR|DES|DEX|CON|SAB|INT|CAR))?$/);
      const base = parseInt(partes[1], 10);
      const attr = partes[2] === 'DEX' ? 'DES' : partes[2];
      candidatas.push({
        total: base + (attr ? mods[attr] : 0), valorBase: base, labelBase: 'NATURAL',
        valorAttr1: attr ? mods[attr] : null, labelAttr1: attr || '',
        valorAttr2: 0, labelAttr2: '',
        tipoVisual: 'ARMADURA NATURAL', classeCss: 'natural'
      });
    });
  }

  let escolhida;
  if (armadura) {
    let baseArmor = defesaDerivadaItem(armadura);
    if (baseArmor === null || Number.isNaN(baseArmor)) baseArmor = 10;
    if (baseArmor < 5) baseArmor = 10 + baseArmor;
    const baseCatalogo = baseArmaduraCatalogo(armadura);
    const prof = normalizar(baseCatalogo?.proficiency || armadura.proficiency);
    const dexMode = normalizar(baseCatalogo?.dexMode || armadura.dexMode);
    escolhida = {
      valorBase: baseArmor, labelBase: 'ARMADURA',
      valorAttr1: mods.DES, labelAttr1: 'DES', valorAttr2: 0, labelAttr2: '',
      tipoVisual: 'LEVE', classeCss: 'leve'
    };
    if (prof.includes('pesada') || dexMode === 'none') {
      escolhida.valorAttr1 = null;
      escolhida.tipoVisual = 'PESADA';
      escolhida.classeCss = 'pesado';
    } else if (prof.includes('media') || dexMode === 'max2') {
      escolhida.valorAttr1 = Math.min(mods.DES, 2);
      escolhida.tipoVisual = 'MÉDIA';
      escolhida.classeCss = 'media';
    }
    escolhida.total = escolhida.valorBase + (escolhida.valorAttr1 || 0);
  } else {
    escolhida = candidatas.reduce((melhor, atual) => (atual.total > melhor.total ? atual : melhor));
  }

  let bonusItens = 0;
  if (escudo) bonusItens += defesaDerivadaItem(escudo) || 0;
  inventario.forEach(i => {
    if (!i.equip || !i.defenseBonus || !itemEfeitoAtivo(i)) return;
    const condicao = normalizar(i.defenseBonusCondicao || '');
    const braceletes = normalizar(i.name).includes('braceletes de defesa');
    if ((condicao.includes('sem armadura') || braceletes) && (armadura || escudo)) return;
    bonusItens += bonusCADeTexto(i.defenseBonus, mods, proficiencia);
  });

  let bonusHabs = 0;
  habilidades.forEach(hab => {
    if (!hab.active || !hab.defenseBonus) return;
    const formula = String(hab.defenseBonus).trim().toUpperCase().replace(/\s+/g, '');
    // Formula de armadura natural ja entrou como base, nao soma de novo.
    if (/^\d{2}(\+(FOR|DES|DEX|CON|SAB|INT|CAR))?$/.test(formula)) return;
    const titulo = normalizar(hab.title);
    const texto = normalizar(`${hab.action || ''} ${hab.summary || ''} ${hab.description || ''}`);
    // Bonus de reacao ou contra um ataque so nao e CA permanente.
    if (normalizar(hab.action).includes('reacao')) return;
    if (/usar sua reacao|como reacao|contra aquele ataque|contra esse ataque/.test(texto)) return;
    // Aura de Protecao soma em teste de resistencia, nao em CA.
    if (titulo.includes('aura de protecao') && !texto.includes('classe de armadura')) return;
    // Alma da Forja so vale de armadura pesada.
    if (titulo.includes('alma da forja')) {
      const pesada = armadura && normalizar(armadura.proficiency).includes('pesada');
      if (!pesada) return;
    }
    bonusHabs += bonusCADeTexto(hab.defenseBonus, mods, proficiencia);
  });

  const bonusManual = parseInt(state.acOutros, 10) || 0;
  const total = escolhida.total + bonusItens + bonusHabs + bonusManual;

  return {
    total,
    valorBase: escolhida.valorBase, labelBase: escolhida.labelBase,
    valorAttr1: escolhida.valorAttr1, labelAttr1: escolhida.labelAttr1,
    valorAttr2: escolhida.valorAttr2, labelAttr2: escolhida.labelAttr2,
    bonusItens, bonusHabs, bonusManual,
    tipoVisual: escolhida.tipoVisual, classeCss: escolhida.classeCss
  };
}
window.calculateArmorClassDetails = calculateArmorClassDetails;

function calculateArmorClass() {
  return calculateArmorClassDetails().total;
}
window.calculateArmorClass = calculateArmorClass;



/* ---------------- FORMATAR CARD DE HABILIDADE (DESIGN IGUAL MAGIA) ---------------- */
function formatCatalogAbilityDescription(ability) {
  if (!ability.summary && ability.description) return ability.description;
  if (!ability.summary && !Array.isArray(ability.traits)) return '';

  const specs = [
    ['Nível', Number.isFinite(ability.level) ? ability.level : ''],
    ['Níveis', Array.isArray(ability.levels) ? ability.levels.join(', ') : ''],
    ['Ação', ability.action],
    ['Alcance', ability.range],
    ['Duração', ability.duration],
    ['Recarga', ability.recharge],
    ['Pré-requisitos', ability.prerequisites],
    ['Item', ability.item],
    ['Tempo de execução', ability.castingTime]
  ].filter(([, value]) => value !== '' && value !== null && value !== undefined);
  const specsHtml = specs.length
    ? `<div class="hab-specs-grid">${specs.map(([label, value]) => `<div class="hab-spec-item"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</div>`).join('')}</div>`
    : '';
  const summaryHtml = ability.summary
    ? `<p class="hab-summary">${escapeHtml(ability.summary)}</p>`
    : '';
  const traits = Array.isArray(ability.traits) ? ability.traits : [];
  const traitsHtml = traits.length
    ? `<ul class="hab-traits">${traits.map(trait => `<li>${trait.label ? `<strong class="hab-highlight">◈ ${escapeHtml(trait.label)}:</strong> ` : ''}<span class="hab-trait-text">${escapeHtml(trait.text)}</span></li>`).join('')}</ul>`
    : '';

  return `${specsHtml}${summaryHtml}${traitsHtml}`;
}

function createAbilityFromCatalog(entry) {
  const ability = {
    id: uid(),
    catalogId: entry.id,
    title: entry.name,
    description: formatCatalogAbilityDescription(entry),
    expanded: false,
    class: entry.class || '',
    subclass: entry.subclass || '',
    category: entry.category || 'Geral',
    active: typeof window.shouldAbilityBeActiveOnAcquire === 'function'
      ? window.shouldAbilityBeActiveOnAcquire(entry)
      : false,
    level: entry.level,
    levels: entry.levels || [],
    action: entry.action || '',
    range: entry.range || '',
    duration: entry.duration || '',
    recharge: entry.recharge || '',
    prerequisites: entry.prerequisites || '',
    item: entry.item || '',
    castingTime: entry.castingTime || '',
    summary: entry.summary || '',
    traits: entry.traits || [],
    damage: entry.damage || '',
    damageType: normalizarTipoDano(entry.damageType),
    damageAttribute: entry.damageAttribute || '',
    attackBonus: entry.attackBonus || '',
    attackAttribute: entry.attackAttribute || '',
    useStandardAttack: !!entry.useStandardAttack,
    defenseBonus: entry.defenseBonus || '',
    speedBonus: entry.speedBonus || '',
    saveDC: entry.saveDC || ''
  };
  if (getAbilityChoiceConfig(ability)) ability.expanded = true;
  return ability;
}

function formatCatalogAbilityTextCard(ability, selected) {
  const levelLabel = Number.isFinite(ability.level)
    ? `Nível ${ability.level}`
    : Array.isArray(ability.levels) && ability.levels.length
      ? `Níveis ${ability.levels.join(', ')}`
      : '';
  const origin = [ability.category || 'Habilidade', ability.class, ability.subclass, levelLabel]
    .filter(Boolean)
    .join(' · ');
  const excerpt = ability.summary || ability.description ||
    (Array.isArray(ability.traits) ? ability.traits.map(trait => trait.text).filter(Boolean).join(' ') : '');
  const meta = [ability.action, ability.recharge].filter(Boolean);

  return `
    <article
      class="catalog-card-ability catalog-text-card ${selected ? 'selected' : ''}"
      data-id="${escapeHtml(ability.id)}"
      tabindex="0"
      aria-label="Selecionar ${escapeHtml(ability.name || 'habilidade')}"
      aria-current="${selected ? 'true' : 'false'}"
    >
      <div class="catalog-text-card-header">
        <div class="catalog-text-card-heading">
          <h4 class="catalog-text-card-title">${escapeHtml(ability.name || 'Habilidade sem nome')}</h4>
          <div class="catalog-text-card-subtitle">${escapeHtml(origin)}</div>
        </div>
        <div class="catalog-text-card-icon" aria-hidden="true">${renderAbilityCatalogIcon(ability)}</div>
        <button
          type="button"
          class="catalog-add-ability-btn catalog-text-card-add"
          data-id="${escapeHtml(ability.id)}"
          title="Adicionar à ficha"
          aria-label="Adicionar ${escapeHtml(ability.name || 'habilidade')} à ficha"
        >+</button>
      </div>
      <p class="catalog-text-card-excerpt">${escapeHtml(excerpt || 'Sem descrição.')}</p>
      <div class="catalog-text-card-meta">
        ${meta.map(value => `<span class="catalog-text-badge">${escapeHtml(value)}</span>`).join('')}
      </div>
    </article>
  `;
}

function formatCatalogAbilityInspector(ability) {
  const levelLabel = Number.isFinite(Number(ability.level)) && String(ability.level).trim() !== ''
    ? `Nível ${ability.level}`
    : Array.isArray(ability.levels) && ability.levels.length
      ? `Níveis ${ability.levels.join(', ')}`
      : String(ability.level || '').trim();
  const tags = [ability.class || ability.category, levelLabel, ability.subclass].filter(Boolean);
  const duracaoTexto = ability.duration ||
    (String(ability.description || '').match(/Dura(?:ç|c)ão:\s*<\/strong>\s*([^<]+)/i)?.[1] || '').trim();
  const stats = [
    ['Ação / Custo', ability.action],
    ['Duração', duracaoTexto],
    ['Recarga', ability.recharge],
    ['Alcance / Alvo', ability.range],
    ['Requisito', ability.prerequisites]
  ];
  const statsHtml = stats
    .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value || '-'))}</strong></div>`)
    .join('');
  const description = ability.summary || ability.description || 'Sem descrição.';
  const traits = Array.isArray(ability.traits) && ability.traits.length
    ? `<ul class="hab-traits">${ability.traits.map(trait => `<li>${trait.label ? `<strong class="hab-highlight">◈ ${escapeHtml(trait.label)}:</strong> ` : ''}${escapeHtml(trait.text || '')}</li>`).join('')}</ul>`
    : '';
  const kindLabel = ability.category === 'Classe'
    ? (ability.subclass ? 'Habilidade de Subclasse' : 'Habilidade de Classe')
    : (ability.category || 'Habilidade');

  return `
    <div class="item-catalog-inspector-scroll">
      <div class="inspector-header-row">
        <div class="inspector-header-info">
          <div class="inspector-top-tags">
            ${tags.map((tag, index) => `<span class="inspector-pill-tag ${index === 0 ? 'accent' : ''}">${escapeHtml(tag)}</span>`).join('')}
          </div>
          <div class="catalog-inspector-title">
            <h4>${escapeHtml(ability.name || 'Habilidade sem nome')}</h4>
            <p>${escapeHtml([kindLabel, ability.class].filter(Boolean).join(' • '))}</p>
          </div>
        </div>
        <div class="inspector-emblem-slot" title="Ícone da habilidade">${renderAbilityCatalogIcon(ability)}</div>
      </div>
      <div class="catalog-inspector-stats">${statsHtml}</div>
      <div>
        <div class="catalog-inspector-section-label">Descrição e Efeito</div>
        <div class="catalog-inspector-description">${escapeHtml(description)}${traits}</div>
      </div>
    </div>
    <div class="item-catalog-inspector-actions catalog-inspector-actions">
      <button type="button" class="catalog-add-ability-btn btn-inspector-primary" data-id="${escapeHtml(ability.id)}">
        + Adicionar à Ficha
      </button>
      <button type="button" class="catalog-customize-ability-btn btn-inspector-secondary" data-id="${escapeHtml(ability.id)}">
        Personalizar
      </button>
    </div>
  `;
}

function renderAbilityCatalogIcon(ability) {
  const name = String(ability.name || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const icons = {
    secondWind: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/><path d="M12 8v5M9.5 10.5h5"/></svg>',
    actionSurge: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 3L4 14h7l-1 7 9-11h-7l1-7z"/></svg>',
    stealth: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 4L6 16"/><path d="M5 13l6 6"/><path d="M3 21l3-3"/></svg>',
    bardMusic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l10-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>',
    wildShape: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="14" r="4"/><circle cx="7" cy="9" r="1.5"/><circle cx="10.5" cy="6.5" r="1.5"/><circle cx="13.5" cy="6.5" r="1.5"/><circle cx="17" cy="9" r="1.5"/></svg>',
    smite: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M5 9h14"/><path d="M8 5l8 14M16 5L8 19"/></svg>',
    bookArcane: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    rage: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3c3 3.5 6 6.5 6 10.5a6 6 0 0 1-12 0C6 9.5 9 6.5 12 3z"/></svg>',
    elemental: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 4 7v10l8 5 8-5V7z"/><path d="m8 14 4-7 4 7z"/><circle cx="12" cy="15" r="1"/></svg>',
    wish: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.6 6.4L21 11l-6.4 2.6L12 20l-2.6-6.4L3 11l6.4-2.6L12 2z"/></svg>'
  };
  let icon = 'wish';
  if (name.includes('retomar folego')) icon = 'secondWind';
  else if (name.includes('surto de acao')) icon = 'actionSurge';
  else if (name.includes('inspiracao de bardo')) icon = 'bardMusic';
  else if (name.includes('forma selvagem')) icon = 'wildShape';
  else if (name.includes('destruicao divina')) icon = 'smite';
  else if (name.includes('recuperacao arcana')) icon = 'bookArcane';
  else if (name.includes('ataque furtivo') || name.includes('assassinar') || name.includes('acao ardilosa')) icon = 'stealth';
  else if (name.includes('furia')) icon = 'rage';
  else if (name.includes('elemental')) icon = 'elemental';
  else if (name.includes('invocacao mistica')) icon = 'actionSurge';
  return icons[icon];
}

function openNewAbilityModal(existingAbility = null, options = {}) {
  const isCatalogCopy = options.createCopy === true;
  const modal = document.createElement('div');
  modal.className = 'spell-modal-overlay';
  modal.style.zIndex = '11000';

  const descContent = existingAbility ? existingAbility.description : '';
  const editorHTML = createRichEditorHTML(descContent, 'hab-editor-content');
  const choiceConfig = existingAbility ? getAbilityChoiceConfig(existingAbility) : null;
  const mechanicChoiceConfigs = existingAbility ? getAbilityMechanicChoiceConfigs(existingAbility) : [];
  const raceFlexConfig = existingAbility ? bonusFlexivelRaca(existingAbility) : null;
  const raceFlexEditorHTML = raceFlexConfig ? `
      <div class="ability-choice-editor">
        <label>Bônus flexível da raça</label>
        <p>${existingAbility.raceFlexChoice?.bonuses?.length
          ? `Selecionado: ${escapeHtml(existingAbility.raceFlexChoice.bonuses.map(b => `${b.amount > 0 ? '+' : ''}${b.amount} em ${b.label}`).join(', '))}`
          : 'Nenhum bônus escolhido ainda.'}</p>
        <button type="button" class="btn-add ability-race-flex-edit-trigger">
          ${existingAbility.raceFlexChoice?.bonuses?.length ? 'Alterar bônus' : 'Escolher bônus'}
        </button>
      </div>
    ` : '';
  const choiceEditorHTML = raceFlexEditorHTML + (mechanicChoiceConfigs.length
    ? mechanicChoiceConfigs.map(choice => {
      const saved = (existingAbility.choiceSelections || []).find(selection => selection.key === choice.key);
      const selected = saved?.labels || (existingAbility.selectedChoices || [])
        .filter(label => choice.options.some(option => option.label === label));
      return `
        <div class="ability-choice-editor">
          <label>Escolha da habilidade</label>
          <p>${selected.length ? `Selecionado: ${escapeHtml(selected.join(', '))}` : 'Nenhuma opção selecionada.'}</p>
          <button type="button" class="btn-add ability-choice-edit-trigger" data-choice-key="${escapeHtml(choice.key)}">
            ${selected.length ? 'Alterar escolha' : 'Escolher opção'}
          </button>
        </div>
      `;
    }).join('')
    : choiceConfig ? `
      <div class="ability-choice-editor">
        <label>Escolha da habilidade</label>
        <p>${(existingAbility.selectedChoices || []).length ? `Selecionado: ${escapeHtml(existingAbility.selectedChoices.join(', '))}` : 'Nenhuma opção selecionada.'}</p>
        <button type="button" class="btn-add ability-choice-edit-trigger">Alterar escolha</button>
      </div>
    ` : '');

  // Valores iniciais seguros
  const vals = {
    title: existingAbility ? existingAbility.title : '',

    // DANO E ATRIBUTO SOMADO
    damage: existingAbility ? existingAbility.damage : '',
    damageAttribute: existingAbility ? existingAbility.damageAttribute : '', // <--- NOVO
    damageType: existingAbility ? normalizarTipoDano(existingAbility.damageType) : '',

    // CAMPOS DE ATAQUE E EFEITOS
    attackBonus: existingAbility ? existingAbility.attackBonus : '',
    useStandardAttack: existingAbility ? !!existingAbility.useStandardAttack : false,
    attackAttribute: existingAbility ? existingAbility.attackAttribute : 'Força',

    defenseBonus: existingAbility ? existingAbility.defenseBonus : '',
    speedBonus: existingAbility ? existingAbility.speedBonus : '',
    saveDC: existingAbility ? existingAbility.saveDC : '',

    category: existingAbility ? existingAbility.category : 'Geral',
    class: existingAbility ? existingAbility.class : '',
    subclass: existingAbility ? existingAbility.subclass : ''
  };

  const CATEGORIAS = ['Geral', 'Raça', 'Talento', 'Antecedente', 'Classe'];
  const typeCheckboxesHTML = CATEGORIAS.map(cat => `
      <label class="radio-box">
          <input type="radio" name="hab-type" value="${cat}" ${vals.category === cat ? 'checked' : ''}>
          <span class="radio-label">${cat}</span>
      </label>
  `).join('');

  // Opções de Atributos
  const ATTRS = ['Força', 'Destreza', 'Constituição', 'Inteligência', 'Sabedoria', 'Carisma'];
  const attrOptions = ATTRS.map(a => `<option value="${a}" ${vals.attackAttribute === a ? 'selected' : ''}>${a}</option>`).join('');

  // Opções para o Dano (Inclui 'Nenhum')
  const damageAttrOptions = `<option value="">Nenhum</option>` + ATTRS.map(a => `<option value="${a}" ${vals.damageAttribute === a ? 'selected' : ''}>${a}</option>`).join('');

  const classDropdownStyle = vals.category === 'Classe' ? 'display:block;' : 'display:none;';

  // HTML DO MODAL
  modal.innerHTML = `
      <div class="spell-modal" style="width:800px; max-width:calc(100% - 40px);">
        <div class="modal-header">
          <h3>${isCatalogCopy ? 'Personalizar Habilidade' : existingAbility ? 'Editar Habilidade' : 'Nova Habilidade'}</h3>
          <button class="modal-close">✖</button>
        </div>

        <div class="modal-body">
          <div>
              <label>Nome da Habilidade <span style="color:#ff5555">*</span></label>
              <input id="hab-name" type="text" value="${escapeHtml(vals.title)}" placeholder="Ex: Fúria, Ataque Furtivo..." />
          </div>

          <div style="display:grid; grid-template-columns: 1fr 1fr 1fr; gap:10px; margin-top:5px; background:#151515; padding:10px; border-radius:6px; border:1px solid rgba(255,255,255,0.05);">
              
              <div>
                  <label>Dano Base</label>
                  <input id="hab-damage" type="text" value="${escapeHtml(vals.damage)}" placeholder="Ex: 2d6" />
              </div>
              <div>
                  <label>add Status ao Dano?</label>
                  <select id="hab-damage-attr" class="dark-select" style="height:38px;">
                      ${damageAttrOptions}
                  </select>
              </div>
              <div>
                  <label>Tipo de Dano</label>
                  <input id="hab-dmg-type" type="text" value="${escapeHtml(vals.damageType)}" placeholder="Ex: Ígneo" />
              </div>

              <div style="background:#222; padding:5px; border-radius:4px; border:1px solid #333; grid-column: span 3; display:grid; grid-template-columns: 1fr 1fr 1fr; gap:10px; align-items:end;">
                  <div style="display:flex; flex-direction:column;">
                    <div style="display:flex; justify-content:space-between; margin-bottom:2px;">
                        <label style="margin:0; font-size:12px;">Acerto / Ataque</label>
                        <label style="font-size:11px; cursor:pointer; display:flex; align-items:center; gap:4px; color:#e0aaff;">
                            <input type="checkbox" id="hab-std-attack" ${vals.useStandardAttack ? 'checked' : ''}> Padrão?
                        </label>
                    </div>
                    <input id="hab-attack" type="text" value="${escapeHtml(vals.attackBonus)}" placeholder="${vals.useStandardAttack ? 'Bônus Extra (ex: +1)' : 'Bônus Fixo (ex: +5)'}" style="font-size:12px;" />
                  </div>
                  
                  <div id="wrapper-attack-attr" style="display:${vals.useStandardAttack ? 'block' : 'none'};">
                      <label style="font-size:12px;">Atributo do Ataque</label>
                      <select id="hab-attack-attr" class="dark-select" style="padding:4px; font-size:12px; height:30px;">
                          ${attrOptions}
                      </select>
                  </div>
                  
                  <div style="display:${vals.useStandardAttack ? 'none' : 'block'};"></div> 
              </div>

              <div>
                  <label>Bônus de CA</label>
                  <input id="hab-defense" type="text" value="${escapeHtml(vals.defenseBonus)}" placeholder="Ex: +1" />
              </div>
              <div>
                  <label>Deslocamento</label>
                  <input id="hab-speed" type="text" value="${escapeHtml(vals.speedBonus)}" placeholder="Ex: +3" />
              </div>
              <div>
                  <label>CD (Salva)</label>
                  <input id="hab-dc" type="text" value="${escapeHtml(vals.saveDC)}" placeholder="Ex: 15 ou FOR" />
              </div>
          </div>

          <div style="margin-top:10px;">
              <label style="margin-bottom:8px;">Tipo de Habilidade</label>
              <div class="radio-group-container">
                  ${typeCheckboxesHTML}
              </div>
          </div>

          <div id="hab-class-selector" style="${classDropdownStyle} margin-top:12px; background:#151515; padding:10px; border-radius:6px;">
              <label>Classe (Opcional)</label>
              <input id="hab-class-text" type="text" value="${escapeHtml(vals.class)}" placeholder="Nome da classe..." />
          </div>

          ${choiceEditorHTML}

          <div style="margin-top:15px;">
              <label>Descrição</label>
              ${editorHTML}
          </div>
        </div>

        <div class="modal-actions">
          <button class="btn-add btn-save-hab">${isCatalogCopy ? 'Adicionar Cópia' : existingAbility ? 'Salvar' : 'Adicionar'}</button>
          <button class="btn-add btn-cancel-hab">Cancelar</button>
        </div>
      </div>
  `;

  document.body.appendChild(modal);
  checkScrollLock();
  initRichEditorEvents('hab-editor-content');

  // Lógica Visual do Checkbox de Ataque
  const chkStd = modal.querySelector('#hab-std-attack');
  const wrapperAttr = modal.querySelector('#wrapper-attack-attr');
  const inpBonus = modal.querySelector('#hab-attack');

  chkStd.addEventListener('change', () => {
    if (chkStd.checked) {
      wrapperAttr.style.display = 'block';
      inpBonus.placeholder = 'Bônus Extra (ex: +1)';
    } else {
      wrapperAttr.style.display = 'none';
      inpBonus.placeholder = 'Bônus Fixo (ex: +5)';
    }
  });

  // Evento Tipo Classe
  const radios = modal.querySelectorAll('input[name="hab-type"]');
  const classDiv = modal.querySelector('#hab-class-selector');
  radios.forEach(r => r.addEventListener('change', e => {
    classDiv.style.display = e.target.value === 'Classe' ? 'block' : 'none';
  }));

  // Fechar
  const closeAll = () => { modal.remove(); checkScrollLock(); };
  modal.querySelector('.modal-close').addEventListener('click', closeAll);
  modal.querySelector('.btn-cancel-hab').addEventListener('click', (ev) => { ev.preventDefault(); closeAll(); });
  const raceFlexEditButton = modal.querySelector('.ability-race-flex-edit-trigger');
  if (raceFlexEditButton && existingAbility) {
    raceFlexEditButton.addEventListener('click', () => {
      openRaceFlexBonusModal(existingAbility, () => {
        const status = raceFlexEditButton.closest('.ability-choice-editor')?.querySelector('p');
        if (status && existingAbility.raceFlexChoice?.bonuses?.length) {
          status.textContent = `Selecionado: ${existingAbility.raceFlexChoice.bonuses.map(b => `${b.amount > 0 ? '+' : ''}${b.amount} em ${b.label}`).join(', ')}`;
          raceFlexEditButton.textContent = 'Alterar bônus';
        }
      }, { zIndex: Number(modal.style.zIndex) + 1 });
    });
  }
  const editChoiceButtons = modal.querySelectorAll('.ability-choice-edit-trigger');
  if (editChoiceButtons.length && existingAbility) {
    editChoiceButtons.forEach(editChoiceButton => editChoiceButton.addEventListener('click', () => {
      openAbilityChoiceModal(existingAbility, {
        zIndex: Number(modal.style.zIndex) + 1,
        choiceKey: editChoiceButton.dataset.choiceKey || undefined,
        onChoiceChanged: selectedChoices => {
          const status = editChoiceButton.closest('.ability-choice-editor')?.querySelector('p');
          if (status) status.textContent = `Selecionado: ${selectedChoices.join(', ')}`;
          editChoiceButton.textContent = 'Alterar escolha';
        }
      });
    }));
  }

  // === SALVAR ===
  modal.querySelector('.btn-save-hab').addEventListener('click', (ev) => {
    ev.preventDefault();
    const nome = modal.querySelector('#hab-name').value.trim();
    if (!nome) { alert("Nome é obrigatório!"); return; }

    const desc = document.getElementById('hab-editor-content').innerHTML;
    const cat = modal.querySelector('input[name="hab-type"]:checked')?.value || 'Geral';
    const cls = cat === 'Classe' ? modal.querySelector('#hab-class-text').value : '';

    const newHab = {
      ...(existingAbility || {}),
      id: existingAbility && !isCatalogCopy ? existingAbility.id : uid(),
      title: nome,
      description: desc,
      category: cat,
      class: cls,
      active: existingAbility && !isCatalogCopy ? existingAbility.active : false,
      expanded: existingAbility && !isCatalogCopy ? existingAbility.expanded : false,
      favorite: existingAbility && !isCatalogCopy ? !!existingAbility.favorite : false,

      // SALVANDO DANO E ATRIBUTO SOMADO
      damage: modal.querySelector('#hab-damage').value.trim(),
      damageAttribute: modal.querySelector('#hab-damage-attr').value, // Salva "Força", "Destreza", etc.
      damageType: normalizarTipoDano(modal.querySelector('#hab-dmg-type').value.trim()),

      useStandardAttack: chkStd.checked,
      attackAttribute: modal.querySelector('#hab-attack-attr').value,
      attackBonus: inpBonus.value.trim(),

      defenseBonus: modal.querySelector('#hab-defense').value.trim(),
      speedBonus: modal.querySelector('#hab-speed').value.trim(),
      saveDC: modal.querySelector('#hab-dc').value.trim()
    };

    if (existingAbility?.attributeBonusApplied) {
      syncTalentAttributeBonus(newHab, existingAbility);
      newHab.acquisitionMechanicsProcessed = true;
    }
    if (existingAbility && !isCatalogCopy) {
      state.abilities = state.abilities.map(h => h.id === newHab.id ? newHab : h);
    } else {
      state.abilities.unshift(newHab);
    }

    closeAll();
    renderAbilities();
    saveStateToServer();
    window.dispatchEvent(new CustomEvent('sheet-updated'));
    if (!existingAbility || isCatalogCopy || !existingAbility.acquisitionMechanicsProcessed) {
      setTimeout(() => processAbilityAcquisition(newHab), 0);
    }
  });
}



/* ---------------- DESCRIÇÃO ---------------- */
/* =============================================================
   CORREÇÃO 2: renderDescription Otimizada (Debounce)
============================================================= */
let descSaveTimer = null;

function showDescriptionConfirm(topicTitle, onConfirm, returnFocusElement) {
  const overlay = document.createElement('div');
  overlay.className = 'desc-confirm-overlay';
  overlay.innerHTML = `
    <section class="desc-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="desc-confirm-title" aria-describedby="desc-confirm-message">
      <span class="organization-kicker">ANOTAÇÕES</span>
      <h2 id="desc-confirm-title">Remover tópico?</h2>
      <p id="desc-confirm-message">O tópico <strong>${escapeHtml(topicTitle)}</strong> e o texto salvo nele serão removidos.</p>
      <div class="desc-confirm-actions">
        <button type="button" class="desc-confirm-cancel">Cancelar</button>
        <button type="button" class="desc-confirm-remove">Remover tópico</button>
      </div>
    </section>
  `;
  document.body.appendChild(overlay);

  const cancelButton = overlay.querySelector('.desc-confirm-cancel');
  const removeButton = overlay.querySelector('.desc-confirm-remove');
  const close = restoreFocus => {
    overlay.remove();
    if (restoreFocus && returnFocusElement?.isConnected) returnFocusElement.focus();
  };

  cancelButton.onclick = () => close(true);
  removeButton.onclick = () => {
    close(false);
    onConfirm();
  };
  overlay.addEventListener('click', event => {
    if (event.target === overlay) close(true);
  });
  overlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    } else if (event.key === 'Tab') {
      const buttons = [cancelButton, removeButton];
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  cancelButton.focus();
}

function renderDescription() {
  const d = state.description;
  const topicIds = new Set();
  const validTopics = (Array.isArray(d.anotacoesTopicos) ? d.anotacoesTopicos : []).filter(topic => {
    if (!topic || typeof topic.id !== 'string' || typeof topic.title !== 'string' || typeof topic.text !== 'string' || topicIds.has(topic.id)) return false;
    topicIds.add(topic.id);
    return true;
  });
  const baseTopic = validTopics.find(topic => topic.id === 'base') || { id: 'base', title: 'Base', text: d.anotacoes || '' };
  const topics = [{ ...baseTopic, id: 'base', title: 'Base' }, ...validTopics.filter(topic => topic.id !== 'base')];
  d.anotacoesTopicos = topics;
  let activeTopicId = 'base';

  // HTML (sem botão salvar, pois é automático)
  conteudoEl.innerHTML = `
        <div class="desc-grid">
            <section class="desc-annotations desc-long-field">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
                    <label style="font-weight:700;">Anotações</label>
                    <button id="desc-add-topic" type="button">+ Novo tópico</button>
                </div>
                <div id="desc-topic-tabs" style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0;">
                    ${topics.map(topic => `
                        <div class="desc-topic-tab ${topic.id === 'base' ? 'is-selected' : ''}">
                            <button class="desc-topic-select" type="button" data-topic-id="${escapeHtml(topic.id)}" aria-pressed="${topic.id === 'base'}">
                                ${escapeHtml(topic.title)}
                            </button>
                            ${topic.id === 'base' ? '' : `<button class="desc-topic-remove" type="button" data-remove-topic="${escapeHtml(topic.id)}" aria-label="Remover tópico ${escapeHtml(topic.title)}" title="Remover tópico">×</button>`}
                        </div>
                    `).join('')}
                </div>
                <textarea id="desc-topic-content" class="desc-long-text" maxlength="20000" placeholder="Anotações pessoais...">${escapeHtml(topics.find(topic => topic.id === 'base')?.text || '')}</textarea>
            </section>
            <div><label>Aparência</label><textarea id="desc-aparencia" placeholder="Descrição física...">${d.aparencia}</textarea></div>
            <div><label>Personalidade</label><textarea id="desc-personalidade" placeholder="Traços e personalidade...">${d.personalidade}</textarea></div>
            <div><label>Ideais</label><textarea id="desc-ideais" placeholder="Ideais...">${d.ideais}</textarea></div>
            <div><label>Vínculos</label><textarea id="desc-vinculos" placeholder="Vínculos...">${d.vinculos}</textarea></div>
            <div><label>Fraquezas</label><textarea id="desc-fraquezas" placeholder="Fraquezas...">${d.fraquezas}</textarea></div>
            <div class="desc-long-field"><label>História</label><textarea id="desc-historia" class="desc-long-text" placeholder="História do personagem...">${d.historia}</textarea></div>
        </div>
    `;

  const topicTextarea = conteudoEl.querySelector('#desc-topic-content');
  const topicTabs = conteudoEl.querySelector('#desc-topic-tabs');

  function activateTopic(topicId) {
    const topic = topics.find(entry => entry.id === topicId);
    if (!topic || !topicTextarea) return;
    activeTopicId = topicId;
    topicTextarea.value = topic.text;
    topicTabs.querySelectorAll('.desc-topic-tab').forEach(tab => {
      tab.classList.toggle('is-selected', tab.querySelector('[data-topic-id]')?.dataset.topicId === topicId);
    });
    topicTabs.querySelectorAll('[data-topic-id]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.topicId === topicId));
    });
  }

  topicTabs.addEventListener('click', event => {
    const removeButton = event.target.closest('[data-remove-topic]');
    if (removeButton) {
      const topicId = removeButton.dataset.removeTopic;
      const topic = topics.find(entry => entry.id === topicId);
      if (!topicId || !topic) return;
      showDescriptionConfirm(topic.title, () => {
        const index = topics.findIndex(entry => entry.id === topicId);
        if (index >= 0) topics.splice(index, 1);
        state.description.anotacoesTopicos = topics;
        if (activeTopicId === topicId) activateTopic('base');
        saveStateToServer();
        renderDescription();
      }, removeButton);
      return;
    }

    const topicButton = event.target.closest('[data-topic-id]');
    if (topicButton) activateTopic(topicButton.dataset.topicId);
  });

  conteudoEl.querySelector('#desc-add-topic').addEventListener('click', () => {
    const title = prompt('Nome do tópico:')?.trim();
    if (!title) return;
    if (title.length > 80 || topics.length >= 50) {
      alert('O nome deve ter até 80 caracteres e a ficha pode ter no máximo 50 tópicos.');
      return;
    }
    if (topics.some(topic => topic.title.toLocaleLowerCase() === title.toLocaleLowerCase())) {
      alert('Já existe um tópico com esse nome.');
      return;
    }
    const topic = { id: uid(), title, text: '' };
    topics.push(topic);
    state.description.anotacoesTopicos = topics;
    const wrapper = document.createElement('div');
    wrapper.className = 'desc-topic-tab';
    wrapper.innerHTML = `<button class="desc-topic-select" type="button" data-topic-id="${escapeHtml(topic.id)}" aria-pressed="false"></button><button class="desc-topic-remove" type="button" data-remove-topic="${escapeHtml(topic.id)}" aria-label="Remover tópico ${escapeHtml(topic.title)}" title="Remover tópico">×</button>`;
    wrapper.querySelector('[data-topic-id]').textContent = title;
    topicTabs.appendChild(wrapper);
    activateTopic(topic.id);
    saveStateToServer();
  });

  const textareas = conteudoEl.querySelectorAll('textarea');

  textareas.forEach(tx => {
    // Ajusta altura inicial
    tx.style.height = 'auto';
    tx.style.height = (tx.scrollHeight + 2) + 'px';

    tx.addEventListener('input', () => {
      // 1. Ajusta altura visualmente
      tx.style.height = 'auto';
      tx.style.height = (tx.scrollHeight + 2) + 'px';

      // 2. Atualiza memória LOCAL instantaneamente
      const key = tx.id.replace('desc-', '');
      if (tx.id === 'desc-topic-content') {
        const topic = topics.find(entry => entry.id === activeTopicId);
        if (topic) {
          topic.text = tx.value;
          if (activeTopicId === 'base') state.description.anotacoes = tx.value;
          state.description.anotacoesTopicos = topics;
          if (descSaveTimer) clearTimeout(descSaveTimer);
          descSaveTimer = setTimeout(() => saveStateToServer(), 1500);
        }
        return;
      }
      if (state.description.hasOwnProperty(key)) {
        state.description[key] = tx.value;

        // 3. Cancela salvamento anterior se ainda estiver digitando
        if (descSaveTimer) clearTimeout(descSaveTimer);

        // 4. Agenda novo salvamento para 1.5 segundos depois de PARAR de digitar
        descSaveTimer = setTimeout(() => {
          saveStateToServer();
        }, 1500);
      }
    });
  });
}



/* --- ATUALIZADO: RENDERIZA GRUPO DE ITENS (COM LÓGICA DE FECHADO POR PADRÃO) --- */
function renderItemGroup(titulo, listaItens, chaveUnica, forceExpand = false, defaultCollapsed = true) {
  if (!listaItens || listaItens.length === 0) return '';

  if (!state.collapsedSections) state.collapsedSections = {};

  let isCollapsed;
  if (forceExpand) {
    isCollapsed = false;
  } else {
    isCollapsed = state.collapsedSections[chaveUnica] !== undefined ? state.collapsedSections[chaveUnica] : defaultCollapsed;
  }

  const arrow = isCollapsed ? '▸' : '▾';
  const displayStyle = isCollapsed ? 'display:none;' : 'display:block;';
  const cardsHtml = listaItens.map(item => formatInventoryItem(item)).join('');

  return `
        <div class="inv-section-group" style="margin-bottom:12px;">
            <div class="toggle-inv-header" data-key="${chaveUnica}" style="cursor:pointer; display:flex; align-items:center; background:rgba(255,255,255,0.03); padding:8px; border-radius:4px; margin-bottom:5px; border: 1px solid rgba(255,255,255,0.05);">
                <span style="font-size:14px; color:#9c27b0; width:15px;">${arrow}</span> 
                <span style="font-weight:700; font-size:12px; color:#ccc; text-transform:uppercase;">${titulo}</span>
                <span style="margin-left:auto; font-size:10px; color:#666; background:#111; padding:2px 6px; border-radius:4px;">${listaItens.length}</span>
            </div>
            <div class="inv-section-content" style="${displayStyle}">
                ${cardsHtml}
            </div>
        </div>
    `;
}

/* --- ATUALIZADO: RENDERIZA GRUPO DE HABILIDADES (CORRIGIDO HTML CORTADO) --- */
function renderAbilitySection(titulo, listaCards, chaveUnica, forceExpand = false, defaultCollapsed = true) {
  if (!state.collapsedSections) state.collapsedSections = {};

  let isCollapsed;
  if (forceExpand) {
    isCollapsed = false;
  } else {
    isCollapsed = state.collapsedSections[chaveUnica] !== undefined ? state.collapsedSections[chaveUnica] : defaultCollapsed;
  }

  // Mapeamento para pegar o modificador correto
  const attrMap = {
    'Força': 'for', 'Destreza': 'dex', 'Constituição': 'con',
    'Inteligência': 'int', 'Sabedoria': 'sab', 'Carisma': 'car'
  };

  const cardsHtml = listaCards.map(a => {
    // --- CÁLCULO DE DANO COM STATUS SOMADO ---
    let finalDamageDisplay = a.damage || '';

    if (a.damage && a.damage !== '-' && a.damageAttribute && a.damageAttribute !== '') {
      const key = attrMap[a.damageAttribute];
      if (key) {
        // Usa a função getAttributeMod que já existe no EsquerdaJS/DireitaJS
        const mod = typeof getAttributeMod === 'function' ? getAttributeMod(key) : 0;

        // Adiciona o modificador ao texto (Ex: "1d8 + 3" ou "1d8 - 1")
        if (mod !== 0) {
          const sinal = mod > 0 ? '+' : '';
          finalDamageDisplay = `${a.damage} ${sinal} ${mod}`;
        }
      }
    }

    // --- HTML DO HEADER DO DANO ---
    let rightHeaderHtml = '';
    if (finalDamageDisplay && finalDamageDisplay !== '-' && finalDamageDisplay.trim() !== '') {
      rightHeaderHtml = `
            <div class="card-meta spell-damage roll-inline-group">
                <span class="roll-dice-text">${escapeHtml(finalDamageDisplay)}</span>
                <img class="dice-img" src="img/imagem-no-site/dado.png" alt="Rolar dano" title="Rolar ${escapeHtml(finalDamageDisplay)}" />
            </div>
        `;
    }

    // --- LÓGICA DE DETALHES NO CORPO ---
    let statsHtml = '';
    const parts = [];

    if (a.attackBonus) parts.push(`<span class="purple">Ataque:</span> <span class="white-val">${a.attackBonus}</span>`);
    if (a.defenseBonus) parts.push(`<span class="purple">CA/Defesa:</span> <span class="white-val">${a.defenseBonus}</span>`);
    if (a.speedBonus) parts.push(`<span class="purple">Deslocamento:</span> <span class="white-val">${a.speedBonus}</span>`);
    if (a.damageType) parts.push(`<span class="purple">Tipo:</span> <span class="white-val">${normalizarTipoDano(a.damageType)}</span>`);
    if (a.saveDC) parts.push(`<span class="purple">CD:</span> <span class="white-val">${a.saveDC}</span>`);

    if (parts.length > 0) {
      statsHtml = `
            <div style="margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px solid rgba(255,255,255,0.05); font-size: 13px; display: flex; flex-wrap: wrap; gap: 12px;">
                ${parts.join('<span class="separator"></span>')}
            </div>
        `;
    }

    const choiceConfig = getAbilityChoiceConfig(a);
    const selectedChoices = Array.isArray(a.selectedChoices) ? a.selectedChoices : [];
    const hasSelectedChoice = Boolean(choiceConfig && choiceConfig.options.some(option => selectedChoices.includes(option.label)));
    const abilityDescription = hasSelectedChoice ? formatSelectedAbilityChoice(a) : (a.description || 'Sem descrição.');
    const hasPendingASI = Boolean(getAbilityScoreIncreaseConfig(a) && a.asiPending);
    const hasPendingRaceFlex = bonusFlexivelRacaPendente(a);
    const choiceControlHtml = (choiceConfig && !hasSelectedChoice || hasPendingASI || hasPendingRaceFlex) ? `
      <div class="ability-choice-control">
        <button type="button" class="ability-choice-button" data-id="${escapeHtml(a.id)}">
          ${hasPendingRaceFlex ? 'Escolher bônus da raça' : 'Escolher'}
        </button>
      </div>
    ` : '';
    const acquisitionEffects = (a.acquisitionEffects || []).filter(effect => effect && effect.kind);
    const acquisitionEffectsHtml = acquisitionEffects.length ? `
      <ul class="ability-acquisition-effects">
        ${acquisitionEffects.map(effect => `<li>${escapeHtml(getAbilityAcquisitionEffectText(effect))}</li>`).join('')}
      </ul>
    ` : '';

    return `
        <div class="card hab-card ${a.expanded ? 'expanded' : ''}" data-id="${a.id}">
          <div class="card-header card-header-compact">
            <div class="card-toggle left" data-id="${a.id}">
              <span class="caret" aria-hidden="true">${a.expanded ? '▾' : '▸'}</span>
              <div class="card-title-group">
                <div class="card-title-row">
                  <div class="card-title">${escapeHtml(a.title)}</div>
                  ${rightHeaderHtml}
                </div>
                <div class="card-sub">${escapeHtml([nomeExibicaoClasse(a.class), a.subclass].filter(Boolean).join(' • ') || a.category || '')}</div>
              </div>
            </div>

            <div class="card-actions right">
               ${favoriteButtonHtml(a, 'abilities')}
               <label class="card-state" title="${a.active ? 'Desativar habilidade' : 'Ativar habilidade'}" aria-label="${a.active ? 'Desativar habilidade' : 'Ativar habilidade'}">
                  <input class="hab-activate" type="checkbox" data-id="${a.id}" ${a.active ? 'checked' : ''}/>
                  <span class="card-state-label" aria-hidden="true">${a.active ? '✓' : '+'}</span>
               </label>
            </div>
          </div>

          <div class="card-body ${a.expanded ? '' : 'hidden'}">
            ${statsHtml}
            <div class="hab-specs-grid">
              ${a.action ? `<div class="spec-box"><span class="spec-label">Ação</span><span class="spec-val" title="${escapeHtml(a.action)}">${escapeHtml(a.action)}</span></div>` : ''}
              ${(() => { const dur = a.duration || (String(a.description || '').match(/Dura(?:ç|c)ão:\s*<\/strong>\s*([^<]+)/i)?.[1] || '').trim(); return dur ? `<div class="spec-box"><span class="spec-label">Duração</span><span class="spec-val" title="${escapeHtml(dur)}">${escapeHtml(dur)}</span></div>` : ''; })()}
              ${a.recharge ? `<div class="spec-box"><span class="spec-label">Recarga</span><span class="spec-val" title="${escapeHtml(a.recharge)}">${escapeHtml(a.recharge)}</span></div>` : ''}
              ${a.range ? `<div class="spec-box"><span class="spec-label">Alcance</span><span class="spec-val" title="${escapeHtml(a.range)}">${escapeHtml(a.range)}</span></div>` : ''}
              <div class="spec-box"><span class="spec-label">Categoria</span><span class="spec-val" title="${escapeHtml(a.category || '-')}">${escapeHtml(a.category || '-')}</span></div>
              <div class="spec-box"><span class="spec-label">Classe</span><span class="spec-val" title="${escapeHtml(nomeExibicaoClasse(a.class) || '-')}">${escapeHtml(nomeExibicaoClasse(a.class) || '-')}</span></div>
              <div class="spec-box"><span class="spec-label">Subclasse</span><span class="spec-val" title="${escapeHtml(a.subclass || a.damageType || '-')}">${escapeHtml(a.subclass || a.damageType || '-')}</span></div>
            </div>
            <div class="hab-desc-text">${abilityDescription}</div>
            ${contadorRecursoHabilidadeHtml(a)}
            ${acquisitionEffectsHtml}
            
            <div class="hab-card-footer">
              <button type="button" class="footer-action-link remover-hab" data-id="${a.id}">Remover</button>
              ${choiceControlHtml}
              <button type="button" class="footer-action-link editar-hab" data-id="${a.id}">Editar</button>
            </div>
          </div>
        </div>
    `;
  }).join('');

  // AQUI ERA ONDE O CÓDIGO TINHA SIDO CORTADO:
  return `
        <div class="hab-section-group ${isCollapsed ? '' : 'open'}">
            <div class="toggle-section-header" data-key="${chaveUnica}" aria-expanded="${!isCollapsed}">
              <span class="section-header-left">
                <span class="section-caret" aria-hidden="true">▸</span>
                <span>${escapeHtml(titulo)}</span>
              </span>
              <span class="section-count-badge">${listaCards.length}</span>
            </div>
            <div class="section-content ${isCollapsed ? 'hidden' : ''}">
                ${cardsHtml}
            </div>
        </div>
    `;
}

function renderActiveTab() {
  switch (state.activeTab) {
    case 'Combate': renderCombat(); break;
    case 'Mag. Preparadas': renderPreparedSpells(); break; // <--- NOVA LINHA
    case 'Habilidades': renderAbilities(); break;
    case 'Magias': renderSpells(); break;
    case 'Inventário': renderInventory(); break;
    case 'Descrição': renderDescription(); break;
    default: conteudoEl.innerHTML = '<p>Conteúdo não definido.</p>';
  }
  bindFavoriteButtons();
}

function initAbas() {
  document.querySelectorAll('.lado-direito .abas button').forEach(b => {
    b.addEventListener('click', () => setActiveTab(b.dataset.tab || b.textContent.trim()));
  });
  renderActiveTab();
}


/* ---------------- POPUP DE SELEÇÃO DE CLASSE (CORRIGIDO + BOTÃO X) ---------------- */
function abrirPopupSelecaoClasse(classes, callback) {
  // 1. Cria o Overlay (Fundo Escuro)
  const overlay = document.createElement('div');
  overlay.className = 'class-selection-overlay';
  overlay.style = `
        position: fixed; inset: 0; background: rgba(0,0,0,0.85); 
        display: flex; align-items: center; justify-content: center; 
        z-index: 20000; font-family: sans-serif;
    `;

  // 2. Cria a Caixa de Conteúdo
  const content = document.createElement('div');
  content.style = `
        background: #1a1a1a; padding: 25px; border-radius: 8px; 
        border: 2px solid #9c27b0; text-align: center; width: 300px;
        box-shadow: 0 0 20px rgba(156,39,176,0.4);
        position: relative; /* Necessário para posicionar o X */
    `;

  // 3. HTML Interno (Com o botão de fechar X)
  content.innerHTML = `
        <button id="btn-close-popup" title="Fechar" style="
            position: absolute; top: 8px; right: 10px;
            background: transparent; border: none; color: #888;
            font-size: 18px; font-weight: bold; cursor: pointer;
            transition: color 0.2s;
        ">✖</button>

        <h4 style="color: #fff; margin-bottom: 15px; margin-top: 5px;">Escolha a Classe</h4>
        <p style="color: #bbb; font-size: 13px; margin-bottom: 20px;">Esta magia pertence a múltiplas classes. Qual você deseja usar?</p>
        <div id="class-buttons-container" style="display: flex; flex-direction: column; gap: 10px;"></div>
    `;

  overlay.appendChild(content);
  document.body.appendChild(overlay);

  // 4. Lógica para fechar o Popup (Remove do DOM)
  const fecharPopup = () => {
    if (overlay && overlay.parentElement) {
      overlay.remove();
    }
  };

  // Ação do Botão X
  const btnClose = content.querySelector('#btn-close-popup');
  btnClose.onmouseover = () => btnClose.style.color = '#fff';
  btnClose.onmouseout = () => btnClose.style.color = '#888';
  btnClose.onclick = fecharPopup;

  // Também fecha se clicar fora da caixa (no fundo escuro) - Opcional, melhora usabilidade
  overlay.onclick = (e) => {
    if (e.target === overlay) fecharPopup();
  };

  // 5. Gera os botões das Classes
  const container = content.querySelector('#class-buttons-container');

  classes.forEach(cls => {
    const btn = document.createElement('button');
    btn.textContent = cls;
    btn.style = `
            background: #222; color: #fff; border: 1px solid #444; 
            padding: 10px; border-radius: 4px; cursor: pointer; 
            font-weight: bold; transition: 0.2s;
        `;

    btn.onmouseover = () => btn.style.borderColor = '#9c27b0';
    btn.onmouseout = () => btn.style.borderColor = '#444';

    btn.onclick = () => {
      // Executa a ação de adicionar a magia
      try {
        callback(cls);
      } catch (error) {
        console.error("Erro ao adicionar magia:", error);
      }
      // Fecha o popup DEPOIS de tentar adicionar (mesmo se der erro no callback, ele fecha)
      fecharPopup();
    };
    container.appendChild(btn);
  });
}
/* =============================================================
   OBSERVADORES: Atualiza a DT assim que a Esquerda muda
   (ATUALIZADO COM TODOS OS ATRIBUTOS)
============================================================= */
/* =============================================================
   OBSERVADORES: Atualiza a DT assim que a Esquerda muda
   (ATUALIZADO COM TODOS OS ATRIBUTOS E AMBOS OS INPUTS)
============================================================= */
document.addEventListener("DOMContentLoaded", () => {

  const atualizarDTVisual = () => {
    // 1. Recalcula o valor
    state.dtMagias = calculateSpellDC();

    // 2. Atualiza input da aba "Magias"
    const inputMain = document.getElementById('dtMagiasInput');
    if (inputMain) inputMain.value = state.dtMagias;

    // 3. Atualiza input da aba "Mag. Preparadas"
    const inputPrep = document.getElementById('dtMagiasInput_Prep');
    if (inputPrep) inputPrep.value = state.dtMagias;
  };

  // 1. Observa mudança na Proficiência
  const profEl = document.getElementById("proficienciaValor");
  if (profEl) {
    new MutationObserver(atualizarDTVisual).observe(profEl, {
      characterData: true, childList: true, subtree: true
    });
  }

  // 2. Observa mudança em TODAS as bolinhas dos atributos
  const targets = [
    document.querySelector('.hexagrama .n1'), // CON
    document.querySelector('.hexagrama .n2'), // DEX
    document.querySelector('.hexagrama .n3'), // SAB
    document.querySelector('.hexagrama .n4'), // CAR
    document.querySelector('.hexagrama .n5'), // INT
    document.querySelector('.hexagrama .n6')  // FOR
  ];

  const hexObserver = new MutationObserver(atualizarDTVisual);
  targets.forEach(el => {
    if (el) {
      hexObserver.observe(el, {
        attributes: true, childList: true, characterData: true
      });
    }
  });

  // 3. Inicializa listeners das abas
  initAbas();

  // 4. Inicializa estado se houver login
  if (state && state.niveisClasses) {
    renderActiveTab();
  }

  // 5. Atualiza DT ao carregar e ao ganhar foco
  setTimeout(atualizarDTVisual, 500);
  window.addEventListener("focus", atualizarDTVisual);
  window.addEventListener('sheet-updated', atualizarDTVisual);
});

// Função auxiliar para aplicar o comportamento do Enter
function aplicarEnterNosInputs(container) {
  const inputs = container.querySelectorAll('input, select');
  inputs.forEach(el => {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        el.blur(); // Tira o foco, disparando eventos de salvar/fechar teclado
      }
    });
  });
}


/* ---------------- FUNÇÕES DO EDITOR DE TEXTO RICO ---------------- */

// Função para gerar o HTML do editor
/* ---------------- FUNÇÃO DO EDITOR DE TEXTO RICO (COM PLACEHOLDER) ---------------- */
function createRichEditorHTML(content, idContainer) {
  // Se content for exatamente o texto padrão antigo, limpa para mostrar o placeholder
  if (content === 'Minha nova habilidade' || content === 'Sem descrição.') content = '';

  return `
      <div class="rich-editor-wrapper" id="${idContainer}-wrapper">
        <div class="rich-toolbar">
          <button type="button" class="rich-btn" data-cmd="bold" title="Negrito (Roxo)">B</button>
          <button type="button" class="rich-btn" data-cmd="italic" title="Itálico">I</button>
          <button type="button" class="rich-btn" data-cmd="underline" title="Sublinhado">U</button>
          <div style="width:1px; background:#444; margin:0 4px;"></div>
          <button type="button" class="rich-btn" data-cmd="insertUnorderedList" title="Lista">≣</button>
        </div>
        <div class="rich-content" id="${idContainer}" contenteditable="true" placeholder="Digite a descrição ou detalhes aqui...">${content}</div>
      </div>
    `;
}

// Função para ativar os botões do editor
function initRichEditorEvents(idContainer) {
  const wrapper = document.getElementById(idContainer + '-wrapper');
  if (!wrapper) return;

  const btns = wrapper.querySelectorAll('.rich-btn');
  btns.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const cmd = btn.getAttribute('data-cmd');
      document.execCommand(cmd, false, null);
      // Mantém o foco na área de edição
      document.getElementById(idContainer).focus();
    });
  });
}

/* ==========================================================================
   SISTEMA DE DADOS V5 (FINAL: BRILHO VERMELHO NA FALHA APENAS NO ACERTO)
   ========================================================================== */

/* =============================================================
   CORREÇÃO: CSS E FUNÇÃO DE RESULTADOS DE DADOS
   Substitua os blocos correspondentes no seu arquivo DireitaJS.js
============================================================= */

/* 1. CSS ATUALIZADO DA JANELA DE RESULTADOS (Com Inspiração na Esquerda e sem GIF) */
const diceStyles = document.createElement('style');
diceStyles.textContent = `
    #dice-results-container {
        position: fixed; 
        bottom: 20px;
        right: -350px; 
        min-width: 280px; max-width: min(400px, calc(100vw - 24px));
        background: #0f0f0f; border: 1px solid #9c27b0; border-radius: 8px;
        box-shadow: 0 5px 20px rgba(0, 0, 0, 0.9);
        color: #fff; 
        z-index: 2147483647; 
        transition: right 0.3s cubic-bezier(0.18, 0.89, 0.32, 1.28); 
        font-family: 'Segoe UI', sans-serif;
        display: flex; flex-direction: row; 
    }
    #dice-results-container.active { right: 20px; }

    .inspiration-container {
        width: 70px; flex-shrink: 0; 
        background-color: rgba(0, 0, 0, 0.5);
        background-image: radial-gradient(circle at center, rgba(0,0,0,0.7) 0%, rgba(0,0,0,0.4) 70%, transparent 100%);
        border-right: 1px solid rgba(156, 39, 176, 0.5); 
        border-top-left-radius: 7px; border-bottom-left-radius: 7px;
        display: flex; align-items: center; justify-content: center;
    }
    .inspiration-icon {
        font-size: 36px; color: #FFD700; 
        text-shadow: 0 0 15px rgba(255, 215, 0, 0.8), 0 0 5px #fff; cursor: help;
    }

    .dice-content-wrapper {
        flex-grow: 1; padding: 15px; padding-right: 25px;
        display: flex; flex-direction: column; justify-content: center;
    }
    .dice-header {
        font-size: 12px; color: #e1bee7; margin-bottom: 10px;
        font-weight: 700; text-transform: uppercase; letter-spacing: 1px;
        border-bottom: 1px solid #333; padding-bottom: 5px;
    }
    .dice-row {
        display: flex; justify-content: space-between; align-items: flex-start; /* Alinhamento topo para permitir quebra de linha */
        margin-bottom: 8px; padding: 4px 0; position: relative;
    }
    .dice-label { font-size: 13px; color: #bbb; font-weight: 600; margin-top: 4px; }
    
    .dice-value-wrapper {
        position: relative; text-align: right; max-width: 220px;
    }
    
    .dice-value { 
        font-size: 24px; font-weight: 800; color: #fff; cursor: help; 
        /* Configurações para quebrar linha se for muito grande */
        white-space: pre-wrap; 
        word-break: break-word;
        line-height: 1.1;
        display: block;
    }
    .dice-components {
        display: flex; justify-content: flex-end; flex-wrap: wrap;
        gap: 2px 10px; margin-top: 2px; color: #a8a8a8;
        font-size: 9px; line-height: 1;
    }
    .dice-component {
        display: inline-flex; flex-direction: column; align-items: center;
        white-space: nowrap;
    }
    .dice-component strong { color: #e0a6e8; font-size: 13px; font-weight: 700; line-height: 1; }
    .dice-component small { color: #a8a8a8; font-size: 8px; line-height: 1.2; }
    
    /* Reduz fonte se tiver quebra de linha */
    .dice-value:has(br), .dice-value span + span { font-size: 20px; }

    .dice-tooltip {
        visibility: hidden; opacity: 0;
        position: absolute; bottom: 100%; right: 0;
        background: #2a1a35; border: 1px solid #9c27b0; 
        padding: 8px 12px; border-radius: 6px;
        font-size: 14px; font-weight: 500; 
        z-index: 100; box-shadow: 0 4px 10px rgba(0,0,0,0.8); color: #ddd;
        margin-bottom: 5px; transition: opacity 0.2s;
        text-align: left;
        min-width: 150px; width: max-content; max-width: 280px;
        max-height: 200px; overflow-y: auto; pointer-events: auto; 
    }
    .dice-tooltip::-webkit-scrollbar { width: 4px; }
    .dice-tooltip::-webkit-scrollbar-thumb { background: #9c27b0; border-radius: 10px; }

    .dice-value-wrapper:hover .dice-tooltip,
    .dice-value-wrapper:active .dice-tooltip,
    .dice-value-wrapper:focus-within .dice-tooltip {
        visibility: visible; opacity: 1;
    }

    .dice-roll-max { color: #e040fb; font-weight: bold; text-shadow: 0 0 5px #e040fb; } 
    .dice-roll-min { color: #ff3333; font-weight: bold; text-shadow: 0 0 5px #ff3333; }
    .crit-total { color: #e040fb; text-shadow: 0 0 10px rgba(224, 64, 251, 0.8); }
    .fumble-total { color: #ff3333; text-shadow: 0 0 10px rgba(255, 51, 51, 0.8); }
`;
document.head.appendChild(diceStyles);


/* =============================================================
   ATUALIZAÇÃO: showCombatResults (Com botão X e mais tempo)
============================================================= */
let diceTimer = null;

// CSS para o botão X (Adicione isso se não quiser poluir o arquivo CSS)
const closeBtnStyle = document.createElement('style');
closeBtnStyle.textContent = `
    .dice-close {
        position: absolute;
        top: 5px;
        right: 8px;
        font-size: 16px;
        color: #777;
        cursor: pointer;
        z-index: 10;
        line-height: 1;
        transition: color 0.2s;
    }
    .dice-close:hover {
        color: #fff;
    }
    /* Ajuste para o conteúdo não ficar por cima do X */
    .dice-content-wrapper {
        padding-right: 25px ; 
    }
`;
document.head.appendChild(closeBtnStyle);


/* =============================================================
   ATUALIZAÇÃO: showCombatResults (ACEITA LABELS PERSONALIZADOS)
============================================================= */
function showCombatResults(title, attackResult, damageResult, isRemote = false) {

  // 1. Criação/Busca do Container Visual
  let container = document.getElementById('dice-results-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'dice-results-container';
    document.body.appendChild(container);
  }

  // 2. Limpa timer anterior se houver
  if (diceTimer) clearTimeout(diceTimer);

  // --- MONTAGEM DO HTML (ATUALIZADA) ---
  // Adicionamos ontouchstart para garantir resposta imediata no toque
  let contentHtml = `
      <div class="dice-close" onclick="fecharDiceResult()" ontouchstart="event.preventDefault(); fecharDiceResult()">✖</div>
      <div class="dice-content-wrapper">
  `;

  const tituloDado = String(title || '').trim();
  const tituloSeguro = (!tituloDado || /^(undefined|null)$/i.test(tituloDado)) ? 'Rolagem' : tituloDado;
  contentHtml += `<div class="dice-header">${escapeHtml(tituloSeguro)}</div>`;

  if (attackResult) {
    let totalClass = "";
    if (attackResult.isCrit) totalClass = "crit-total";
    else if (attackResult.isFumble) totalClass = "fumble-total";

    // AQUI ESTÁ A MUDANÇA: Usa attackResult.label ou o padrão "ACERTO"
    const labelTexto = attackResult.label || "ACERTO";

    contentHtml += `
            <div class="dice-row">
                <div class="dice-label">${labelTexto}</div>
                <div class="dice-value-wrapper">
                    <div class="dice-value ${totalClass}">${attackResult.text}</div>
                    <div class="dice-tooltip">${attackResult.detail || ''}</div>
                </div>
            </div>
        `;
  }

  if (damageResult) {
    // Dano nunca recebe destaque de crítico/máximo; apenas o acerto é colorido.
    const damageDetail = String(damageResult.detail || '')
      .replace(/<span class="dice-roll-max"(?:\s+[^>]*)?>(.*?)<\/span>/g, '$1')
      .replace(/<span class="dice-roll-min"(?:\s+[^>]*)?>(.*?)<\/span>/g, '$1');

    // AQUI ESTÁ A MUDANÇA: Usa damageResult.label ou o padrão "DANO"
    const labelTexto = damageResult.label || "DANO";
    const componentsHtml = Array.isArray(damageResult.components) && damageResult.components.length > 1
      ? `<div class="dice-components">${damageResult.components.map(component =>
          `<span class="dice-component"><strong>${escapeHtml(String(component.total))}</strong>${component.type ? `<small>${escapeHtml(abreviarTipoDano(component.type))}</small>` : ''}</span>`
        ).join('')}</div>`
      : '';

    contentHtml += `
            <div class="dice-row">
                <div class="dice-label">${labelTexto}</div>
                <div class="dice-value-wrapper">
                  <div class="dice-value">${damageResult.text}</div>
                  ${componentsHtml}
                  <div class="dice-tooltip">${damageDetail}</div>
                </div>
            </div>
        `;
  }
  contentHtml += `</div>`; // Fecha wrapper

  // --- HTML INSPIRAÇÃO ---
  let inspirationHtml = '';
  const isInspirado = isRemote ? (attackResult?.inspiracao || damageResult?.inspiracao) : (typeof state !== 'undefined' && state.inspiration);

  if (isInspirado) {
    inspirationHtml = `
            <div class="inspiration-container">
                <div class="inspiration-icon" title="Personagem Inspirado!">⭐</div>
            </div>
        `;
  }

  // ... (dentro de showCombatResults, logo após definir o innerHTML)
  container.innerHTML = inspirationHtml + contentHtml;

  // --- CORREÇÃO: FORÇAR O FUNCIONAMENTO DO BOTÃO FECHAR ---
  const btnFechar = container.querySelector('.dice-close');
  if (btnFechar) {
    // Remove clones de eventos anteriores para não bugar
    const novoBtn = btnFechar.cloneNode(true);
    btnFechar.parentNode.replaceChild(novoBtn, btnFechar);

    // Adiciona evento de clique e toque
    novoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.fecharDiceResult();
    });
    novoBtn.addEventListener('touchstart', (e) => {
      e.preventDefault(); // Evita duplo clique em alguns celulares
      e.stopPropagation();
      window.fecharDiceResult();
    });
  }
  // -------------------------------------------------------




  // Mostra o container e fecha sozinho: nao fica cobrindo botoes.
  requestAnimationFrame(() => { container.classList.add('active'); });
  diceTimer = setTimeout(() => window.fecharDiceResult(), 4000);

  // --- LÓGICA DE HISTÓRICO LOCAL (CORRIGIDA) ---
  if (!isRemote && typeof window.adicionarAoHistorico === 'function') {
    // Agora mandamos tudo de uma vez para a função:
    window.adicionarAoHistorico(tituloSeguro, attackResult, damageResult);
  }

  // --- LÓGICA DE SOCKET (Mantenha o seu código original aqui) ---
  if (!isRemote && window.socket && typeof window.socket.emit === 'function' && window.socket.connected) {
    const payload = {
      socketId: window.socket.id,
      personagem: state.nome || state.personagem || "Desconhecido",
      tipo: tituloSeguro.startsWith('Cura') ? 'cura' : 'rolagem',
      titulo: tituloSeguro,
      ataque: null,
      dano: null,
      inspiracao: state.inspiration || false
    };

    if (attackResult) {
      payload.ataque = {
        total: attackResult.total,
        text: attackResult.text,
        detail: attackResult.detail,
        isCrit: attackResult.isCrit,
        isFumble: attackResult.isFumble,
        label: attackResult.label, // Envia o label customizado
        inspiracao: state.inspiration
      };
    }

    if (damageResult) {
      payload.dano = {
        total: damageResult.total,
        text: damageResult.text,
        detail: damageResult.detail,
        isCrit: damageResult.isCrit,
        label: damageResult.label, // Envia o label customizado
        inspiracao: state.inspiration
      };
    }

    window.socket.emit('dados_rolados', payload);
  }
}

// Função global para fechar manualmente
window.fecharDiceResult = function () {
  const container = document.getElementById('dice-results-container');
  if (container) {
    container.classList.remove('active');
    // Remove do DOM após a animação para garantir reset limpo na próxima rolagem
    setTimeout(() => {
      if (!container.classList.contains('active')) container.remove();
    }, 300);
  }
};

/* 2. FUNÇÕES DE CÁLCULO E EXIBIÇÃO */

// Usada principalmente para rolar DANO
function rollDiceExpression(expression) {
  const cleanExpr = expression.toLowerCase().trim();
  const tokenRegex = /([+-]?)(\s*)(?:(\d*)d(\d+)|(\d+))/gi;
  let total = 0;
  let parts = [];
  let tokenCount = 0;
  let isMaxRoll = false;
  let cursor = 0;

  for (const match of cleanExpr.matchAll(tokenRegex)) {
    const gap = cleanExpr.slice(cursor, match.index);
    if (gap.trim() || (tokenCount > 0 && gap && !match[1])) {
      return { total: 0, text: "Erro", detail: "Erro" };
    }

    const sign = match[1] === '-' ? -1 : 1;
    if (match[4]) {
      const count = parseInt(match[3]) || 1;
      const sides = parseInt(match[4]);
      if (count < 1 || sides < 1) return { total: 0, text: "Erro", detail: "Erro" };

      for (let i = 0; i < count; i++) {
        const roll = Math.floor(Math.random() * sides) + 1;
        total += sign * roll;
        if (roll === sides) {
          isMaxRoll = true;
          parts.push(`<span class="dice-roll-max">${sign < 0 ? '-' : ''}${roll}</span>`);
        } else {
          parts.push(sign < 0 ? -roll : roll);
        }
      }
    } else {
      const number = parseInt(match[5]);
      total += sign * number;
      if (number !== 0) parts.push(sign < 0 ? -number : `+${number}`);
    }

    tokenCount++;
    cursor = match.index + match[0].length;
  }

  if (!tokenCount || cleanExpr.slice(cursor).trim()) {
    return { total: 0, text: "Erro", detail: "Erro" };
  }

  let detailText = parts.join(' + ').replace(/\+ \+/g, '+ ').replace(/\+ -/g, '- ');

  return {
    total: total,
    text: total.toString(),
    detail: detailText,
    isCrit: isMaxRoll,
    isFumble: false // Dano nunca gera falha crítica visual no total
  };
}

function multiplyDiceExpression(expression, multiplier) {
  if (multiplier <= 1) return expression;

  return String(expression).replace(/(^|[+-]\s*)(\d*)d(\d+)/gi, (_, prefix, countText, sides) => {
    const count = (parseInt(countText) || 1) * multiplier;
    return `${prefix}${count}d${sides}`;
  });
}



/* =============================================================
   3. FUNÇÕES AUXILIARES DE CÁLCULO E MODIFICADORES
   (Cole isso LOGO APÓS a função rollDiceExpression e ANTES do click listener)
============================================================= */

// Função segura para pegar modificador do Hexagrama (Esquerda)
function getAttributeMod(attrKey) {
  if (!attrKey) return 0;

  // Mapeia nomes completos para as classes do DOM, se necessário
  const mapKeys = {
    'força': 'for', 'destreza': 'dex', 'constituição': 'con',
    'inteligência': 'int', 'sabedoria': 'sab', 'carisma': 'car',
    'for': 'for', 'dex': 'dex', 'con': 'con', 'int': 'int', 'sab': 'sab', 'car': 'car'
  };

  const cleanKey = attrKey.toLowerCase().trim();
  const finalKey = mapKeys[cleanKey] || cleanKey;

  // Tenta pegar o seletor. Se DOM_SELECTORS não existir, usa fallback manual
  const selector = (typeof DOM_SELECTORS !== 'undefined' && DOM_SELECTORS[finalKey])
    ? DOM_SELECTORS[finalKey]
    : `.hexagrama .n${getFieldNum(finalKey)}`;

  const el = document.querySelector(selector);

  if (el) {
    let rawVal = el.dataset.attrValue;
    if (rawVal === undefined || rawVal === null || rawVal === "") {
      rawVal = el.textContent;
    }
    const score = parseInt(rawVal);
    if (!isNaN(score)) {
      return Math.floor((score - 10) / 2);
    }
  }
  return 0;
}

// Helper para descobrir o número da classe n1..n6 caso o mapa falhe
function getFieldNum(k) {
  if (k.includes('con')) return 1;
  if (k.includes('dex')) return 2;
  if (k.includes('sab')) return 3;
  if (k.includes('car')) return 4;
  if (k.includes('int')) return 5;
  return 6; // for
}

const PROFICIENCIAS_ARMA_CLASSE = {
  barbaro: ['armas simples', 'armas marciais'],
  bardo: ['armas simples', 'besta de mao', 'espada longa', 'rapieira', 'espada curta'],
  bruxo: ['armas simples'],
  clerigo: ['armas simples'],
  druida: ['clava', 'adaga', 'dardo', 'azagaia', 'maca', 'bordao', 'cimitarra', 'foice', 'funda', 'lanca'],
  feiticeiro: ['adaga', 'dardo', 'funda', 'bordao', 'besta leve'],
  guerreiro: ['armas simples', 'armas marciais'],
  ladino: ['armas simples', 'besta de mao', 'espada longa', 'rapieira', 'espada curta'],
  mago: ['adaga', 'dardo', 'funda', 'bordao', 'besta leve'],
  monge: ['armas simples', 'espada curta'],
  paladino: ['armas simples', 'armas marciais'],
  patrulheiro: ['armas simples', 'armas marciais'],
  artifice: ['armas simples'],
  'blood hunter': ['armas simples', 'armas marciais']
};
function personagemProficienteArma(item) {
  if (!item || item.type !== 'Arma') return false;
  const categoria = normalizarNomeCatalogo(item.proficiency);
  if (!categoria || categoria === 'nenhuma' || categoria === 'nao') return false;
  const nomesArma = [item.name, item.armaBase]
    .map(normalizarNomeCatalogo).filter(Boolean);
  const lista = (state?.proficienciasList || []).map(normalizarNomeCatalogo);
  const MAPA_CATEGORIA_ARMA = {
    simples: 'armas simples', marcial: 'armas marciais',
    marciais: 'armas marciais', fogo: 'armas de fogo',
    'arma simples': 'armas simples', 'arma marcial': 'armas marciais',
    'arma de fogo': 'armas de fogo'
  };
  const categoriaNorm = MAPA_CATEGORIA_ARMA[categoria] || categoria;
  if (lista.includes(categoria) || lista.includes(categoriaNorm)) return true;
  if (nomesArma.some(nome => lista.includes(nome))) return true;
  // Arma de pacto do Bruxo: proficiente enquanto empunhar.
  if (/arma de pacto/i.test(String(item.name || '')) &&
      (state?.abilities || []).some(a => /pacto da lamina/i.test(
        String(a.title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')))) return true;
  const niveis = state?.niveisClasses || {};
  return Object.entries(niveis).some(([classe, nivel]) => {
    if ((parseInt(nivel, 10) || 0) <= 0) return false;
    const profs = PROFICIENCIAS_ARMA_CLASSE[normalizarNomeCatalogo(classe)] || [];
    return profs.includes(categoria) || profs.includes(categoriaNorm) ||
      nomesArma.some(nome => profs.includes(nome));
  });
}
window.personagemProficienteArma = personagemProficienteArma;

// Calcula ataque do Item (Arma/Geral)
function getItemAttackValues(item) {
  let modAttr = 0;
  let attrName = item.attackAttribute ? item.attackAttribute.trim() : '';
  let attrUsed = attrName;

  // 1. Se for "Nenhum", zera o mod
  if (attrName === 'Nenhum') {
    modAttr = 0;
  }
  // 2. Se estiver vazio (item antigo), tenta deduzir
  else if (!attrName || attrName === '') {
    if (item.type === 'Arma') {
      const tipo = (item.tipoArma || '').toLowerCase();
      // Armas a distância usam DEX, o resto usa FOR
      const key = (tipo.includes('distancia') || tipo.includes('distância')) ? 'dex' : 'for';
      modAttr = getAttributeMod(key);
      attrUsed = key === 'dex' ? 'Destreza' : 'Força';
    }
  }
  // 3. Caso normal: tem atributo definido (ex: "Força", "Inteligência")
  else {
    modAttr = getAttributeMod(attrName);
  }

  // Proficiencia so soma se o personagem for proficiente com a arma:
  // pela categoria, pelo nome da arma/base na lista de proficiencias
  // ou pela proficiencia padrao da classe (ficha antiga sem a lista).
  const proficiente = personagemProficienteArma(item);
  let profBonus = 0;
  if (proficiente) {
    const profEl = document.getElementById('proficienciaValor');
    profBonus = profEl
      ? (parseInt(profEl.textContent.replace('+', ''), 10) || 2)
      : proficienciaAtualMagia();
  }

  // Bonus de acerto e campo proprio, separado do bonus de dano.
  const itemBonus = bonusAcertoItem(item);

  return { modAttr, profBonus, itemBonus, attrUsed, proficiente, damageBonus: bonusDanoItem(item) };
}

// Calcula ataque de Magia (Spell)
function getSpellAttackValues(spell = null) {
  if (spell) {
    const valores = valoresConjuracaoDaMagia(spell);
    return valores ? { prof: valores.prof, mod: valores.mod, extra: valores.extra } : null;
  }
  const key = state.spellDCConfig.selectedAttr;
  if (!key || key === 'none') return null;
  return {
    prof: proficienciaAtualMagia(),
    mod: modificadorAtributoMagia(key),
    extra: parseInt(state.spellDCConfig.extraMod, 10) || 0
  };
}


/* =============================================================
   4. ESCUTADOR GLOBAL DE CLIQUES (ATUALIZADO: ACERTO COM VÍRGULA + TOOLTIP LIMPO)
============================================================= */
document.addEventListener('click', function (e) {

  // CASO 1: CLIQUE NO BOTÃO DO D20
  const rollButton = e.target.closest('.spell-roll-button');
  if (e.target.classList.contains('dice-img') || rollButton) {
    e.preventDefault();
    e.stopPropagation();

    const spellCard = (rollButton || e.target).closest('.spell-card');
    if (spellCard) {
      const spellId = spellCard.getAttribute('data-id');
      const s = (state.spells || []).find(x => String(x.id) === String(spellId));
      if (!s) return;
      conjurarMagia(s, spellCard);
      return;
    }

    // B. ITEM: mesma rolagem unica do cartao, sem duplicar.
    const itemCard = e.target.closest('.item-card');
    if (itemCard) {
      const itemId = itemCard.getAttribute('data-id');
      const item = state.inventory.find(i => String(i.id) === String(itemId));
      if (item) rolarItemInventario(item);
      return;
    }

    // -------------------------------------------------------------
    // C. VERIFICA SE É HABILIDADE (MANTIDO IGUAL)
    // -------------------------------------------------------------
    const habCard = e.target.closest('.hab-card');
    if (habCard) {
      const habId = Number(habCard.getAttribute('data-id'));
      const hab = state.abilities.find(h => h.id === habId);

      if (hab) {
        let damageRes = null;
        if (hab.damage && hab.damage !== '-' && hab.damage.trim() !== '') {
          damageRes = rollDiceExpression(hab.damage);
        }

        let attackRes = null;
        if (hab.useStandardAttack) {
          let prof = 2;
          const profEl = document.getElementById('proficienciaValor');
          if (profEl) prof = parseInt(profEl.textContent) || 2;

          const attrKeyMap = { 'Força': 'for', 'Destreza': 'dex', 'Constituição': 'con', 'Inteligência': 'int', 'Sabedoria': 'sab', 'Carisma': 'car' };
          const attrKey = attrKeyMap[hab.attackAttribute || 'Força'];
          const mod = getAttributeMod(attrKey);
          const extraBonus = parseInt(hab.attackBonus) || 0;

          const d20 = Math.floor(Math.random() * 20) + 1;
          const total = d20 + prof + mod + extraBonus;

          const isCrit = (d20 === 20);
          const isFumble = (d20 === 1);
          const d20Html = isCrit ? `<span class="dice-roll-max">20</span>` : (isFumble ? `<span class="dice-roll-min">1</span>` : d20);

          const detailParts = [d20Html];
          if (prof !== 0) detailParts.push(`${prof} (Prof)`);
          if (mod !== 0) detailParts.push(`${mod} (${hab.attackAttribute.substr(0, 3)})`);
          if (extraBonus !== 0) detailParts.push(extraBonus);

          attackRes = {
            total: total,
            text: total.toString(),
            detail: detailParts.join(' + '),
            isCrit: isCrit,
            isFumble: isFumble
          };
        }
        else if (hab.attackBonus && hab.attackBonus.trim() !== '') {
          const bonusStr = hab.attackBonus.replace('+', '').trim();
          const bonus = parseInt(bonusStr) || 0;
          const d20 = Math.floor(Math.random() * 20) + 1;
          const total = d20 + bonus;
          const isCrit = (d20 === 20);
          const isFumble = (d20 === 1);
          const d20Html = isCrit ? `<span class="dice-roll-max">20</span>` : (isFumble ? `<span class="dice-roll-min">1</span>` : d20);

          attackRes = {
            total: total,
            text: total.toString(),
            detail: `${d20Html} + ${bonus}`,
            isCrit: isCrit,
            isFumble: isFumble
          };
        }

        if (damageRes || attackRes) {
          showCombatResults(hab.title, attackRes, damageRes);
        }
      }
      return;
    }
  }
});

/* =============================================================
   CORREÇÃO 2: MESCLAGEM INTELIGENTE (PROTEGE SLOTS)
============================================================= */
window.mesclarEstadoVisual = function (estadoAntigo, estadoNovo) {
  if (!estadoNovo) return estadoAntigo;

  // Campos com edicao local pendente ou focados em digitacao nao sao
  // sobrescritos pela atualizacao externa.
  const pendentes = new Set(
    lastSavedSnapshot ? camposAlterados(montarFichaParaSalvar(), lastSavedSnapshot) : []
  );
  const focado = campoFocadoAtual();
  if (focado) pendentes.add(focado);
  if (window.isUserInteracting) {
    ['spellSlots', 'inventory', 'abilities', 'spells'].forEach(campo => pendentes.add(campo));
  }
  const protegidos = [
    'vidaAtual', 'vidaTempAtual', 'danoNecroAtual', 'atributos',
    'pericias', 'money', 'sanidade', 'description', 'deathSaves'
  ];
  protegidos.forEach(campo => {
    if (pendentes.has(campo) || focado === campo) {
      if (estadoAntigo[campo] !== undefined) {
        estadoNovo[campo] = JSON.parse(JSON.stringify(estadoAntigo[campo]));
      }
    }
  });
  pendentes.forEach(campo => {
    if (estadoAntigo[campo] !== undefined) {
      estadoNovo[campo] = JSON.parse(JSON.stringify(estadoAntigo[campo]));
    }
  });

  // Snapshot e revisao avancam nos campos que vieram do servidor.
  if (lastSavedSnapshot) {
    Object.entries(limparFichaParaSnapshot(estadoNovo)).forEach(([chave, valor]) => {
      if (!pendentes.has(chave)) lastSavedSnapshot[chave] = valor;
    });
  } else {
    lastSavedSnapshot = limparFichaParaSnapshot(estadoNovo);
  }
  if (estadoNovo._rev !== undefined && estadoNovo._rev !== null) {
    lastSavedRev = estadoNovo._rev;
  }

  if (estadoAntigo.nome) {
    const savedTab = localStorage.getItem(`activeTab_${estadoAntigo.nome}`);
    if (savedTab) estadoNovo.activeTab = savedTab;
    else if (estadoAntigo.activeTab) estadoNovo.activeTab = estadoAntigo.activeTab;
  }
  if (estadoAntigo.collapsedSections) {
    estadoNovo.collapsedSections = { ...estadoAntigo.collapsedSections };
  }
  ['inventory', 'spells', 'abilities'].forEach(collection => {
    if (Array.isArray(estadoAntigo[collection]) && Array.isArray(estadoNovo[collection])) {
      estadoNovo[collection].forEach(item => {
        const antigo = estadoAntigo[collection].find(entry => String(entry.id) === String(item.id));
        item.expanded = antigo ? !!antigo.expanded : false;
      });
    }
  });

  normalizarPericiasFicha(estadoNovo);
  normalizarItensFicha(estadoNovo);
  if (typeof window.normalizePassiveAbilityActivation === 'function') {
    estadoNovo.abilities = Array.isArray(estadoNovo.abilities) ? estadoNovo.abilities : [];
    window.normalizePassiveAbilityActivation(estadoNovo.abilities);
  }
  return estadoNovo;
};

/* =============================================================
   CORREÇÃO 1: CONSUMO DE SLOT BLINDADO (SEM GASTO DUPLO)
============================================================= */
/* =============================================================
   CONJURAR: ESPACO COMUM OU DE PACTO, RITUAL E CONCENTRACAO
   O circulo e escolha manual no cartao. Se houver mais de uma reserva
   possivel (comum, pacto do Bruxo, pacto da Alma Profana), um prompt
   pequeno pergunta qual gastar. Pacto conjura no circulo do pacto.
============================================================= */
window.isConsumingSlot = false;

function sincronizarStatusEspaco(chave, maximo) {
  initSpellSlotsState();
  if (!state.spellSlots[chave]) state.spellSlots[chave] = { status: [] };
  if (!Array.isArray(state.spellSlots[chave].status)) state.spellSlots[chave].status = [];
  const status = state.spellSlots[chave].status;
  while (status.length < maximo) status.push(false);
  if (status.length > maximo) state.spellSlots[chave].status = status.slice(0, maximo);
  return state.spellSlots[chave].status;
}

/* Reservas que podem pagar a magia. O maximo vem do calculo atual, nao
   do tamanho do array gravado: circulo novo nao bloqueia e descer de
   nivel nao deixa espaco fantasma. */
function opcoesEspacoMagia(spell, circuloEscolhido) {
  const base = parseInt(spell?.levelNumber, 10) || 0;
  const recursos = recursosMagiaAtuais();
  const opcoes = [];
  const disponiveis = (chave, maximo) => {
    if (maximo <= 0) return 0;
    const status = sincronizarStatusEspaco(chave, maximo);
    return status.filter(gasto => !gasto).length;
  };

  const maxComum = recursos.slots[circuloEscolhido - 1] || 0;
  const dispComum = disponiveis(String(circuloEscolhido), maxComum);
  if (dispComum > 0) {
    opcoes.push({
      tipo: 'normal',
      chave: String(circuloEscolhido),
      circulo: circuloEscolhido,
      rotulo: `Espaço comum de ${circuloEscolhido}º círculo (${dispComum} disponíve${dispComum > 1 ? 'is' : 'l'})`
    });
  }
  [['pacto-bruxo', 'pact', recursos.pacts.bruxo, 'pacto do Bruxo'],
   ['pacto-alma', 'pact_alma', recursos.pacts.almaProfana, 'pacto da Alma Profana']].forEach(([tipo, chave, pacto, nome]) => {
    if (pacto.qtd <= 0 || pacto.nivel < Math.max(base, circuloEscolhido || base)) return;
    const disp = disponiveis(chave, pacto.qtd);
    if (disp <= 0) return;
    opcoes.push({
      tipo,
      chave,
      circulo: pacto.nivel,
      rotulo: `Espaço de ${nome} de ${pacto.nivel}º círculo (${disp} disponíve${disp > 1 ? 'is' : 'l'})`
    });
  });
  return opcoes;
}

function espacoDisponivel(selectedLevel) {
  const opcoes = opcoesEspacoMagia({ levelNumber: selectedLevel }, selectedLevel);
  return opcoes.length ? opcoes[0].tipo : null;
}

function avisoMagia(texto) {
  if (typeof exibirAvisoTemporario === 'function') exibirAvisoTemporario(texto);
  else alert(texto.replace(/<br>/g, '\n'));
}

/* Confere preparo, ritual e espaco antes de rolar ou gastar. */
function podeConjurarMagia(spell, selectedLevel, comoRitual = false) {
  if (!spell) return false;
  const base = parseInt(spell.levelNumber, 10) || 0;
  if (base <= 0) return true;
  if (comoRitual) {
    if (!spell.ritual) {
      avisoMagia(`${spell.name || 'Magia'} não pode ser conjurada como ritual.`);
      return false;
    }
    const regra = regraRitualDaMagia(spell);
    if (!regra) {
      avisoMagia(`${spell.name || 'Magia'} é ritual, mas a classe gravada nela não conjura ritual.`);
      return false;
    }
    if (regra === 'preparada' && !(spell.active || spell.alwaysPrepared)) {
      avisoMagia(`${spell.name || 'Magia'} precisa estar preparada para o ritual desta classe.`);
      return false;
    }
    return true;
  }
  if (!magiaDisponivelParaConjurar(spell)) {
    avisoMagia(`${spell.name || 'Magia'} não está preparada. Prepare a magia antes de conjurar.`);
    return false;
  }
  if (!opcoesEspacoMagia(spell, selectedLevel).length) {
    avisoMagia(`Sem espaços disponíveis para conjurar ${spell.name || 'a magia'} em ${selectedLevel}º círculo.`);
    return false;
  }
  return true;
}
window.podeConjurarMagia = podeConjurarMagia;

/* Prompt pequeno de escolha, no mesmo visual da selecao de classe. */
function promptEscolhaMagia(titulo, texto, opcoes, callback) {
  const overlay = document.createElement('div');
  overlay.className = 'class-selection-overlay';
  overlay.style = 'position:fixed; inset:0; background:rgba(0,0,0,0.85); display:flex; align-items:center; justify-content:center; z-index:20000; font-family:sans-serif;';
  const content = document.createElement('div');
  content.setAttribute('role', 'dialog');
  content.setAttribute('aria-modal', 'true');
  content.setAttribute('aria-label', titulo);
  content.style = 'background:#1a1a1a; padding:25px; border-radius:8px; border:2px solid #9c27b0; text-align:center; width:320px; max-width:92vw; box-shadow:0 0 20px rgba(156,39,176,0.4); position:relative;';
  content.innerHTML = `
    <button type="button" title="Cancelar" aria-label="Cancelar" style="position:absolute; top:4px; right:4px; width:44px; height:44px; min-width:44px; min-height:44px; background:transparent; border:none; color:#bbb; font-size:18px; font-weight:bold; cursor:pointer;">✖</button>
    <h4 style="color:#fff; margin:5px 0 12px;">${escapeHtml(titulo)}</h4>
    <p style="color:#bbb; font-size:13px; margin-bottom:18px;">${escapeHtml(texto)}</p>
    <div style="display:flex; flex-direction:column; gap:10px;"></div>`;
  overlay.appendChild(content);
  document.body.appendChild(overlay);
  const fechar = () => overlay.remove();
  content.querySelector('button').onclick = fechar;
  overlay.onclick = (e) => { if (e.target === overlay) fechar(); };
  const container = content.querySelector('div');
  opcoes.forEach(opcao => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = opcao.rotulo;
    btn.style = 'background:#222; color:#fff; border:1px solid #444; padding:10px; border-radius:4px; cursor:pointer; font-weight:bold;';
    btn.onmouseover = () => btn.style.borderColor = '#9c27b0';
    btn.onmouseout = () => btn.style.borderColor = '#444';
    btn.onclick = () => { fechar(); callback(opcao); };
    container.appendChild(btn);
  });
}

function ligarConcentracaoSePreciso(spell) {
  if (!spell?.concentration) return;
  const anterior = concentracaoAtual();
  state.concentracaoMagia = { id: spell.id, name: spell.name || 'Magia' };
  sincronizarCondicaoConcentracao(true);
  if (anterior && normalizarChaveMagia(anterior) !== normalizarChaveMagia(spell.name)) {
    avisoMagia(`Concentração trocada: ${anterior} encerrada, agora concentrando em ${spell.name}.`);
  }
}

function gastarEspacoEscolhido(escolha) {
  if (!escolha?.chave) return true;
  if (window.isConsumingSlot) return false;
  window.isConsumingSlot = true;
  const recursos = recursosMagiaAtuais();
  const maximo = escolha.tipo === 'normal'
    ? (recursos.slots[escolha.circulo - 1] || 0)
    : escolha.tipo === 'pacto-bruxo' ? recursos.pacts.bruxo.qtd : recursos.pacts.almaProfana.qtd;
  try {
    const status = sincronizarStatusEspaco(escolha.chave, maximo);
    const idx = status.indexOf(false);
    if (idx === -1) return false;
    status[idx] = true;
    if (escolha.tipo !== 'normal') state.spellSlots[escolha.chave].level = escolha.circulo;
    return true;
  } finally {
    window.isConsumingSlot = false;
  }
}

/* Compatibilidade: gasto direto sem prompt, na ordem comum e depois pacto. */
function consumirSlotSeNecessario(selectedLevel, spell = null, comoRitual = false) {
  if (!selectedLevel || selectedLevel <= 0 || comoRitual) {
    ligarConcentracaoSePreciso(spell);
    if (comoRitual) { saveStateToServer(); avisoMagia('Conjurada como ritual, sem gastar espaço.'); }
    return true;
  }
  const opcoes = opcoesEspacoMagia(spell || { levelNumber: selectedLevel }, selectedLevel);
  if (!opcoes.length || !gastarEspacoEscolhido(opcoes[0])) {
    avisoMagia(`Sem espaços de ${selectedLevel}º círculo disponíveis.`);
    return false;
  }
  ligarConcentracaoSePreciso(spell);
  saveStateToServer();
  renderActiveTab();
  avisoMagia(`Gasto: ${opcoes[0].rotulo.replace(/ \(\d+ dispon.*\)$/, '')}`);
  return true;
}

function rolarAtaqueMagia(spell, opcoes = {}) {
  const valores = valoresConjuracaoDaMagia(spell);
  if (!valores) return null;
  const critRange = parseInt(state.spellDCConfig?.critRange, 10) || 20;
  const adv = opcoes.vantagem || 0;
  const dis = (opcoes.desvantagem || 0) +
    (opcoes.desvantagemJaIncluiAutomatica ? 0 : desvantagemAutomatica('ataque').qtd);
  const resultado = rollDiceWithAdvantage(`1d20 + ${valores.ataque}`, adv, dis);
  const dadoEscolhido = resultado.total - valores.ataque;
  resultado.isCrit = dadoEscolhido >= critRange;
  resultado.isFumble = dadoEscolhido === 1;
  resultado.dado = dadoEscolhido;
  resultado.label = 'ACERTO';
  resultado.detail = `${resultado.detail} · ataque ${valores.ataque >= 0 ? '+' : ''}${valores.ataque} (${spell.spellClass || 'classe da magia'})`;
  return resultado;
}

function rolarFormulaMagia(formula, critico, rotulo) {
  if (!formulaMagiaValida(formula)) return null;
  if (!/^[+-]?\s*(\d*d\d+|\d+)(\s*[+-]\s*(\d*d\d+|\d+))*$/i.test(String(formula).trim())) {
    return { total: 0, text: String(formula), detail: 'Valor conforme a descrição da magia.', label: rotulo, isCrit: false };
  }
  let expr = String(formula).trim();
  if (critico) expr = multiplyDiceExpression(expr, parseInt(state.spellDCConfig?.critMult, 10) || 2);
  const resultado = rollDiceExpression(expr);
  resultado.isCrit = false;
  resultado.label = rotulo;
  return resultado;
}

function armaCorpoACorpoEquipada() {
  return (state.inventory || []).find(item =>
    item.equip && item.type === 'Arma' &&
    !normalizarChaveMagia(item.tipoArma).includes('distancia')) || null;
}

function executarConjuracao(spell, escolha, opcoes = {}) {
  const base = parseInt(spell.levelNumber, 10) || 0;
  const circulo = Math.max(base, escolha?.circulo || base);
  const nome = normalizarChaveMagia(spell.name);
  const valores = valoresConjuracaoDaMagia(spell);
  const resolucao = tipoResolucaoMagia(spell);
  const formula = formulaExibicaoMagia(spell, circulo);
  const textoUpcast = textoUpcastMagia(spell, circulo);

  if (escolha?.chave && !gastarEspacoEscolhido(escolha)) {
    avisoMagia('O espaço escolhido não está mais disponível. Nada foi gasto.');
    return false;
  }
  ligarConcentracaoSePreciso(spell);

  let attackRes = null;
  let damageRes = null;

  const multiAtaque = (quantidade, formulaDano, rotuloDano, criticoEspecial) => {
    const acertos = [];
    const detalhes = [];
    let total = 0;
    let teveCritico = false;
    let teveFalha = false;
    for (let i = 1; i <= quantidade; i++) {
      const atk = rolarAtaqueMagia(spell, opcoes);
      if (!atk) break;
      if (atk.isCrit) teveCritico = true;
      if (atk.isFumble) teveFalha = true;
      acertos.push(atk.isCrit
        ? `<span class="dice-roll-max" title="Crítico">${atk.total}</span>`
        : atk.isFumble ? `<span class="dice-roll-min" title="Falha">${atk.dado}</span>` : atk.total);
      const expr = atk.isCrit && criticoEspecial ? criticoEspecial : formulaDano;
      const dano = rolarFormulaMagia(expr, atk.isCrit && !criticoEspecial, rotuloDano);
      total += dano?.total || 0;
      detalhes.push(`<strong>P${i}:</strong> ${dano?.total ?? 0}`);
    }
    attackRes = {
      total: 0, text: acertos.join(', '), detail: 'Valores individuais de ataque',
      isCrit: teveCritico, isFumble: teveFalha, label: 'ACERTOS'
    };
    damageRes = { total, text: String(total), detail: detalhes.join('<br>'), label: rotuloDano, isCrit: false };
    return { teveFalha };
  };

  if (nome === 'rajada mistica') {
    multiAtaque(tierTruque(), spell.damage || '1d10', 'DANO TOTAL');
  } else if (nome === 'raio ardente') {
    multiAtaque(3 + Math.max(0, circulo - 2), spell.damage || '2d6', 'DANO TOTAL');
  } else if (nome.includes('misseis magicos de jim')) {
    const quantidade = 3 + Math.max(0, circulo - 1);
    const { teveFalha } = multiAtaque(quantidade, spell.damage || '2d4', 'DANO TOTAL', '5d4');
    if (teveFalha) {
      damageRes.detail += `<br>Um dardo rolou 1: todos erram e explodem em você, ${quantidade} de dano.`;
    }
  } else if (nome === 'misseis magicos') {
    const quantidade = 3 + Math.max(0, circulo - 1);
    let total = 0;
    const detalhes = [];
    for (let i = 1; i <= quantidade; i++) {
      const dano = rolarFormulaMagia(spell.damage || '1d4+1', false, 'PROJÉTIL');
      total += dano?.total || 0;
      detalhes.push(`P${i}: ${dano?.total ?? 0}`);
    }
    damageRes = { total, text: String(total), detail: detalhes.join('<br>'), label: `${quantidade} PROJÉTEIS`, isCrit: false };
  } else if (nome === 'pedra magica') {
    const restantes = parseInt(state.pedrasMagicas, 10) || 0;
    if (restantes <= 0) {
      state.pedrasMagicas = 3;
      damageRes = {
        total: 0, text: '3 pedras',
        detail: `Pedras imbuídas por 1 minuto. Arremesse com ataque mágico ${valores ? (valores.ataque >= 0 ? '+' : '') + valores.ataque : ''}, dano ${formula}. Clique de novo para arremessar.`,
        label: 'CONJURADA', isCrit: false
      };
    } else {
      state.pedrasMagicas = restantes - 1;
      attackRes = rolarAtaqueMagia(spell, opcoes);
      damageRes = rolarFormulaMagia(formula, attackRes?.isCrit, 'DANO');
      if (damageRes) damageRes.detail += `<br>Pedras restantes: ${state.pedrasMagicas}`;
    }
  } else if (nome === 'lamina estrondosa' || nome === 'lamina da chama esverdeada') {
    const arma = armaCorpoACorpoEquipada();
    const tier = tierTruque();
    const extraDados = tier - 1;
    if (arma) {
      const { modAttr, profBonus, itemBonus, attrUsed } = getItemAttackValues(arma);
      const bonus = modAttr + profBonus + itemBonus;
      const resultado = rollDiceWithAdvantage(`1d20 + ${bonus}`,
        opcoes.vantagem || 0, (opcoes.desvantagem || 0) + (opcoes.desvantagemJaIncluiAutomatica ? 0 : desvantagemAutomatica('ataque').qtd));
      const dado = resultado.total - bonus;
      attackRes = {
        ...resultado, dado,
        isCrit: dado >= (parseInt(state.spellDCConfig?.critRange, 10) || 20),
        isFumble: dado === 1, label: 'ACERTO (ARMA)',
        detail: `${resultado.detail} · ${arma.name} (${attrUsed || 'arma'})`
      };
      let expr = getItemDamageDetails(arma).expression;
      if (extraDados > 0) expr = `${expr}+${extraDados}d8`;
      damageRes = rolarFormulaMagia(expr, attackRes.isCrit, 'DANO');
      damageRes = aplicarBonusCriticoItem(damageRes, arma, dado, attackRes.isCrit);
    } else {
      avisoMagia('Nenhuma arma corpo a corpo equipada. Rolando ataque com o maior entre Força e Destreza, sem dano de arma.');
      const bonus = Math.max(modificadorAtributoMagia('for'), modificadorAtributoMagia('dex')) + proficienciaAtualMagia();
      const resultado = rollDiceWithAdvantage(`1d20 + ${bonus}`,
        opcoes.vantagem || 0, (opcoes.desvantagem || 0) + (opcoes.desvantagemJaIncluiAutomatica ? 0 : desvantagemAutomatica('ataque').qtd));
      const dado = resultado.total - bonus;
      attackRes = { ...resultado, dado, isCrit: dado === 20, isFumble: dado === 1, label: 'ACERTO (ARMA)' };
      damageRes = extraDados > 0 ? rolarFormulaMagia(`${extraDados}d8`, attackRes.isCrit, 'DANO EXTRA') : null;
    }
    if (damageRes) {
      if (nome === 'lamina estrondosa') {
        damageRes.detail += `<br>Se o alvo se mover voluntariamente: ${tier}d8 trovejante.`;
      } else {
        const mod = valores?.mod || 0;
        const secundario = extraDados > 0 ? `${extraDados}d8${mod >= 0 ? '+' : ''}${mod}` : String(mod);
        damageRes.detail += `<br>Criatura secundária a até 1,5m: ${secundario} ígneo.`;
      }
    }
  } else if (nome === 'pedagio dos mortos') {
    const tier = tierTruque();
    const expr = opcoes.alvoFerido ? `${tier}d12` : `${tier}d8`;
    attackRes = valores ? {
      total: valores.cd, text: `CD ${valores.cd}`,
      detail: `Sabedoria CD ${valores.cd} (${spell.spellClass || 'classe da magia'})`,
      isCrit: false, isFumble: false, label: 'RESISTÊNCIA'
    } : null;
    damageRes = rolarFormulaMagia(expr, false, 'DANO');
  } else if (resolucao === 'ataque' || resolucao === 'arma') {
    attackRes = rolarAtaqueMagia(spell, opcoes);
    damageRes = rolarFormulaMagia(formula, attackRes?.isCrit, 'DANO');
  } else if (resolucao === 'resistencia') {
    attackRes = valores ? {
      total: valores.cd, text: `CD ${valores.cd}`,
      detail: `${spell.attrs?.resistencia || 'Resistência'} CD ${valores.cd} (${spell.spellClass || 'classe da magia'})`,
      isCrit: false, isFumble: false, label: 'RESISTÊNCIA'
    } : null;
    damageRes = rolarFormulaMagia(formula, false, 'DANO');
  } else if (resolucao === 'cura') {
    damageRes = rolarFormulaMagia(formula, false, 'CURA');
  } else {
    damageRes = rolarFormulaMagia(formula, false, 'EFEITO');
  }

  if (!damageRes) {
    damageRes = {
      total: 0, text: 'Conjurada',
      detail: [textoUpcast, spell.attrs?.duracao ? `Duração: ${duracaoExibicaoMagia(spell, circulo)}` : '',
        spell.attrs?.alvo ? `Alvo: ${alvoExibicaoMagia(spell, circulo)}` : '']
        .filter(Boolean).join('<br>') || 'Efeito aplicado conforme a descrição.',
      label: 'EFEITO', isCrit: false
    };
  } else if (textoUpcast) {
    damageRes.detail = `${damageRes.detail || ''}<br>${textoUpcast}`;
  }

  showCombatResults(spell.name || 'Magia', attackRes, damageRes);
  saveStateToServer();
  renderActiveTab();
  if (escolha?.tipo === 'ritual') {
    avisoMagia(`${spell.name} conjurada como ritual em ${base}º círculo, sem gastar espaço.`);
  } else if (escolha?.chave) {
    avisoMagia(`Gasto: ${escolha.rotulo.replace(/ \(\d+ dispon.*\)$/, '')}.`);
  }
  return true;
}

function conjurarMagia(spell, card = null, opcoes = {}) {
  if (!spell || spell.isBloodCurse) return false;
  const base = parseInt(spell.levelNumber, 10) || 0;
  const select = card?.querySelector('.spell-slot-selector');
  const circuloEscolhido = Math.max(base,
    parseInt(select?.value, 10) || parseInt(spell.selectedCircle, 10) || base);
  const comoRitual = !!card?.querySelector('.spell-ritual-toggle')?.checked;

  if (!podeConjurarMagia(spell, circuloEscolhido, comoRitual)) return false;

  if (spell.concentration) {
    const ativa = concentracaoAtual();
    if (ativa && normalizarChaveMagia(ativa) !== normalizarChaveMagia(spell.name)) {
      if (!confirm(`Você está concentrando em ${ativa}. Conjurar ${spell.name} encerra ${ativa}. Continuar?`)) {
        return false;
      }
    }
  }

  const seguir = (opcoesFinais) => {
    if (base <= 0) return executarConjuracao(spell, { tipo: 'truque', circulo: 0 }, opcoesFinais);
    if (comoRitual) return executarConjuracao(spell, { tipo: 'ritual', circulo: base }, opcoesFinais);
    const reservas = opcoesEspacoMagia(spell, circuloEscolhido);
    if (!reservas.length) {
      avisoMagia(`Sem espaços disponíveis para conjurar ${spell.name} em ${circuloEscolhido}º círculo.`);
      return false;
    }
    if (reservas.length === 1) return executarConjuracao(spell, reservas[0], opcoesFinais);
    const pactoEleva = reservas.some(r => r.tipo !== 'normal' && r.circulo > circuloEscolhido);
    promptEscolhaMagia('Qual espaço gastar?',
      `${spell.name} em ${circuloEscolhido}º círculo pode usar mais de uma reserva.${pactoEleva ? ' Espaço de pacto conjura no círculo do pacto, acima do escolhido.' : ''}`,
      reservas,
      escolha => executarConjuracao(spell, escolha, opcoesFinais));
    return true;
  };

  if (normalizarChaveMagia(spell.name) === 'pedagio dos mortos' && opcoes.alvoFerido === undefined) {
    const tier = tierTruque();
    promptEscolhaMagia('Pedágio dos Mortos', 'O alvo já está ferido?',
      [
        { rotulo: `Alvo ferido (${tier}d12)`, valor: true },
        { rotulo: `Alvo íntegro (${tier}d8)`, valor: false }
      ],
      escolha => seguir({ ...opcoes, alvoFerido: escolha.valor }));
    return true;
  }
  return seguir(opcoes);
}
window.conjurarMagia = conjurarMagia;

/* =============================================================
   SISTEMA AVANÇADO DE ROLAGEM (POPUP ARRASTÁVEL + MOBILE)
============================================================= */

// 1. Função Matemática Atualizada (Suporta N dados)

/* =============================================================
   CONDICOES E DESVANTAGEM AUTOMATICA
   Envenenado e Amedrontado: desvantagem em ataques e testes de
   atributo. Cego, Caido e Impedido: desvantagem nos ataques
   proprios. Impedido tambem em salvaguarda de Destreza.
   Paralisado, Atordoado, Petrificado e Inconsciente falham
   automaticamente em salvaguarda de Forca e Destreza (nao e
   desvantagem). Exaustao entra junto. O menu de rolagem mostra
   os motivos e o ajuste manual continua possivel nele.
============================================================= */
const CONDICOES_DESVANTAGEM = {
  poisoned: { nome: 'Envenenado', tipos: ['ataque', 'habilidade'] },
  frightened: { nome: 'Amedrontado', tipos: ['ataque', 'habilidade'] },
  blinded: { nome: 'Cego', tipos: ['ataque'] },
  prone: { nome: 'Caído', tipos: ['ataque'] },
  restrained: { nome: 'Impedido', tipos: ['ataque'], salvaguardaAttr: ['DEX', 'DES'] }
};
const CONDICOES_FALHA_AUTOMATICA = {
  paralyzed: 'Paralisado', stunned: 'Atordoado',
  petrified: 'Petrificado', unconscious: 'Inconsciente'
};
function condicoesAtivasFicha() {
  return new Set(Array.isArray(state?.conditions) ? state.conditions : []);
}
function desvantagemAutomatica(tipo, atributo = '') {
  const motivos = [];
  const ativas = condicoesAtivasFicha();
  Object.entries(CONDICOES_DESVANTAGEM).forEach(([id, regra]) => {
    if (!ativas.has(id)) return;
    if (regra.tipos.includes(tipo)) motivos.push(regra.nome);
    else if (tipo === 'resistencia' && regra.salvaguardaAttr &&
        regra.salvaguardaAttr.includes(String(atributo || '').toUpperCase())) {
      motivos.push(regra.nome);
    }
  });
  if (desvantagemPorExaustao(tipo)) motivos.push('Exaustão');
  // Varias fontes nao empilham: desvantagem e uma so.
  return { qtd: motivos.length ? 1 : 0, motivos };
}
window.desvantagemAutomatica = desvantagemAutomatica;
function falhaAutomaticaSalvaguarda(atributo = '') {
  const attr = String(atributo || '').toUpperCase();
  if (!['FOR', 'DEX', 'DES'].includes(attr)) return '';
  const ativas = condicoesAtivasFicha();
  const achada = Object.entries(CONDICOES_FALHA_AUTOMATICA)
    .find(([id]) => ativas.has(id));
  return achada ? achada[1] : '';
}
window.falhaAutomaticaSalvaguarda = falhaAutomaticaSalvaguarda;

/* Faz-Tudo do Bardo (nivel 2+): metade da proficiencia, para baixo,
   em teste de atributo sem proficiencia, na passiva e na iniciativa.
   Nao vale em salvaguarda nem onde ja ha proficiencia. */
function temFazTudoBardo() {
  const nivelBardo = parseInt(state?.niveisClasses?.bardo, 10) || 0;
  if (nivelBardo >= 2) return true;
  return (state?.abilities || []).some(a =>
    /faz[-\s]?tudo|jack of all trades/i.test(String(a.title || '')));
}
function bonusFazTudoBardo(proficiencia) {
  if (!temFazTudoBardo()) return 0;
  const prof = Number.isFinite(proficiencia) ? proficiencia : proficienciaAtualMagia();
  return Math.floor(prof / 2);
}
window.temFazTudoBardo = temFazTudoBardo;
window.bonusFazTudoBardo = bonusFazTudoBardo;

/* Exaustao: nivel 1 desvantagem em testes de habilidade;
   nivel 3 tambem em ataques e testes de resistencia. */
function desvantagemPorExaustao(tipo) {
  const nivel = typeof nivelExaustaoAtual === 'function'
    ? nivelExaustaoAtual()
    : Math.max(0, Math.min(6, parseInt(state?.exhaustionLevel, 10) || 0));
  if (tipo === 'habilidade') return nivel >= 1 ? 1 : 0;
  if (tipo === 'ataque' || tipo === 'resistencia') return nivel >= 3 ? 1 : 0;
  return 0;
}
window.desvantagemPorExaustao = desvantagemPorExaustao;

function rollDiceWithAdvantage(expression, advCount, disCount) {
  const cleanExpr = expression.toLowerCase().trim();

  // Extrai modificador (Ex: "1d20+5" -> 5)
  let modifier = 0;
  let modStr = cleanExpr.replace(/1?d20/g, '').replace(/\s/g, '');
  if (modStr) modifier = parseInt(modStr) || 0;

  // Lógica do Saldo de Dados
  // Saldo = Vantagens - Desvantagens
  const net = advCount - disCount;

  let rolls = [];
  let numDice = 1 + Math.abs(net); // Se net for 0, rola 1. Se 2, rola 3.

  // Rola os dados
  for (let i = 0; i < numDice; i++) {
    rolls.push(Math.floor(Math.random() * 20) + 1);
  }

  let chosenDie = 0;
  let label = "ACERTO";

  if (net > 0) {
    // Vantagem: Pega o maior
    chosenDie = Math.max(...rolls);
    label = `VANTAGEM (${net})`;
  } else if (net < 0) {
    // Desvantagem: Pega o menor
    chosenDie = Math.min(...rolls);
    label = `DESVANTAGEM (${Math.abs(net)})`;
  } else {
    // Normal
    chosenDie = rolls[0];
    label = "NORMAL";
  }

  const total = chosenDie + modifier;
  const isCrit = (chosenDie === 20);
  const isFumble = (chosenDie === 1);

  // Formatação do Tooltip: Mostra todos, destaca o escolhido
  // Ex: [15, 4, 2] + 5
  let dieVisual = rolls.map(r => {
    if (r === chosenDie) {
      // Se houver empates, destaca o primeiro encontrado ou todos (aqui todos iguais ganham cor)
      return `<span class="${isCrit ? 'dice-roll-max' : (isFumble ? 'dice-roll-min' : '')}" style="font-weight:bold;text-decoration:underline;">${r}</span>`;
    }
    return `<span style="color:#777;">${r}</span>`;
  }).join(', ');

  const detailText = `[${dieVisual}] ${modifier >= 0 ? '+' : ''} ${modifier}`;

  return {
    total: total,
    text: total.toString(),
    detail: detailText,
    isCrit: isCrit,
    isFumble: isFumble,
    label: label
  };
}

// 2. Variáveis Globais de Estado do Menu
let menuState = { adv: 0, dis: 0 };

// 3. Criar Popup Arrastável (DESIGN FINAL: SEM BOTÃO NORMAL EM CIMA)
window.abrirMenuRolagem = function (e, titulo, expressionAttack, expressionDamage = null, onExecute = null) {
  if (e.preventDefault) e.preventDefault();
  if (e.stopPropagation) e.stopPropagation();

  const old = document.querySelector('.roll-context-menu');
  if (old) old.remove();

  const tituloNorm = String(titulo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ehPura = tituloNorm.startsWith('rolagem pura') || tituloNorm.startsWith('dados puros');
  const ehSalvaguarda = tituloNorm.includes('salvaguarda');
  const tipoRolagem = ehPura ? ''
    : ehSalvaguarda ? 'resistencia'
    : (tituloNorm.startsWith('pericia') || tituloNorm === 'iniciativa' ? 'habilidade' : 'ataque');
  const attrSalvaguarda = ehSalvaguarda
    ? ({ forca: 'FOR', destreza: 'DEX', constituicao: 'CON', inteligencia: 'INT', sabedoria: 'SAB', carisma: 'CAR' }[
        (tituloNorm.match(/\(([^)]+)\)/) || [])[1] || ''] || '')
    : '';
  const autoDis = tipoRolagem ? desvantagemAutomatica(tipoRolagem, attrSalvaguarda)
    : { qtd: 0, motivos: [] };
  const falhaAuto = ehSalvaguarda ? falhaAutomaticaSalvaguarda(attrSalvaguarda) : '';
  menuState = { adv: 0, dis: autoDis.qtd };

  const menu = document.createElement('div');
  menu.className = 'roll-context-menu';

  let posX = e.clientX || (e.touches && e.touches[0].clientX);
  let posY = e.clientY || (e.touches && e.touches[0].clientY);

  if (posX + 180 > window.innerWidth) posX = window.innerWidth - 190;
  if (posY + 280 > window.innerHeight) posY = window.innerHeight - 290;

  menu.style.left = `${posX}px`;
  menu.style.top = `${posY}px`;

  // Imagem do dado para o botão
  const imgDado = `<img src="img/imagem-no-site/dado.png" alt="dado" style="width:18px; height:18px; vertical-align:middle; margin-bottom:2px;" />`;

  menu.innerHTML = `
        <div class="roll-ctx-header" id="roll-drag-handle">ROLAR ${titulo}</div>
        <div class="roll-ctx-body">
            
            <div class="roll-row">
                <div class="roll-label" style="color:#4caf50;">VANTAGEM</div>
                <div class="roll-controls">
                    <button class="tri-btn arrow-up-adv" onclick="alterarRolagem('adv', 1)">▲</button>
                    <span id="val-adv" class="roll-val">0</span>
                    <button class="tri-btn arrow-down-adv" onclick="alterarRolagem('adv', -1)">▼</button>
                </div>
            </div>

            ${autoDis.qtd ? `<div style="font-size:12px; color:#ffb74d; text-align:center;">Desvantagem automática: ${autoDis.motivos.join(', ')}. Ajuste abaixo se não valer.</div>` : ''}
            ${falhaAuto ? `<div style="font-size:12px; color:#ff8a80; text-align:center;">${falhaAuto}: falha automática nesta salvaguarda.</div>` : ''}
            <div class="roll-row">
                <div class="roll-label" style="color:#f44336;">DESVANTAGEM</div>
                <div class="roll-controls">
                    <button class="tri-btn arrow-up-dis" onclick="alterarRolagem('dis', 1)">▲</button>
                    <span id="val-dis" class="roll-val">${menuState.dis}</span>
                    <button class="tri-btn arrow-down-dis" onclick="alterarRolagem('dis', -1)">▼</button>
                </div>
            </div>

            <button class="btn-rodar-final" id="btn-executar-rolagem">
                Rodar ${imgDado}
            </button>
        </div>
    `;

  document.body.appendChild(menu);

  window.alterarRolagem = (type, delta) => {
    if (type === 'adv') {
      menuState.adv = Math.max(0, menuState.adv + delta);
      document.getElementById('val-adv').textContent = menuState.adv;
    } else {
      menuState.dis = Math.max(0, menuState.dis + delta);
      document.getElementById('val-dis').textContent = menuState.dis;
    }
  };

  const executar = () => {
    let adv = menuState.adv;
    let dis = menuState.dis;
    if (typeof onExecute === 'function') {
      menu.remove();
      document.removeEventListener('mousedown', closeMenuOutside);
      onExecute(adv, dis);
      return;
    }
    let attackRes = null;
    let damageRes = null;

    if (expressionAttack) {
      attackRes = rollDiceWithAdvantage(expressionAttack, adv, dis);
    }

    if (expressionDamage) {
      let formulaDano = expressionDamage;
      if (attackRes && attackRes.isCrit) {
        const regexDice = /^(\d*)d(\d+)(.*)$/i;
        const match = formulaDano.match(regexDice);
        if (match) {
          const qtd = (match[1] === "" ? 1 : parseInt(match[1])) * 2;
          formulaDano = `${qtd}d${match[2]}${match[3] || ''}`;
        }
        damageRes = rollDiceExpression(formulaDano);
        damageRes.isCrit = false;
        damageRes.label = "DANO";
      } else {
        damageRes = rollDiceExpression(formulaDano);
      }
    }

    showCombatResults(titulo, attackRes, damageRes);

    // SE FOR INICIATIVA, SALVA NA FICHA E MANDA PRO TRACKER
    if (titulo === "Iniciativa" && attackRes) {
      // Salva na ficha
      if (typeof state !== 'undefined') {
        state.iniciativaAtual = attackRes.total;
        if (typeof saveStateToServer === 'function') saveStateToServer();
      }

      // Manda pro tracker
      if (typeof window.adicionarAoTrackerExterno === 'function') {
        window.adicionarAoTrackerExterno(attackRes.total);
      }
    }
    // -------------------------

    menu.remove();
    document.removeEventListener('mousedown', closeMenuOutside);
  };

  document.getElementById('btn-executar-rolagem').onclick = executar;

  tornarArrastavel(menu, document.getElementById('roll-drag-handle'));

  setTimeout(() => { document.addEventListener('mousedown', closeMenuOutside); }, 100);

  function closeMenuOutside(ev) {
    if (!menu.contains(ev.target)) {
      menu.remove();
      document.removeEventListener('mousedown', closeMenuOutside);
    }
  }
};

// 4. Função Utilitária para Arrastar
function tornarArrastavel(element, handle) {
  let pos1 = 0, pos2 = 0, pos3 = 0, pos4 = 0;

  handle.onmousedown = dragMouseDown;
  handle.ontouchstart = dragTouchStart; // Suporte Mobile

  function dragMouseDown(e) {
    e.preventDefault();
    pos3 = e.clientX;
    pos4 = e.clientY;
    document.onmouseup = closeDragElement;
    document.onmousemove = elementDrag;
  }

  function elementDrag(e) {
    e.preventDefault();
    pos1 = pos3 - e.clientX;
    pos2 = pos4 - e.clientY;
    pos3 = e.clientX;
    pos4 = e.clientY;
    element.style.top = (element.offsetTop - pos2) + "px";
    element.style.left = (element.offsetLeft - pos1) + "px";
  }

  function closeDragElement() {
    document.onmouseup = null;
    document.onmousemove = null;
  }

  // Mobile Touch Drag
  function dragTouchStart(e) {
    const touch = e.touches[0];
    pos3 = touch.clientX;
    pos4 = touch.clientY;
    document.ontouchend = closeDragElement;
    document.ontouchmove = elementTouchDrag;
  }

  function elementTouchDrag(e) {
    const touch = e.touches[0];
    pos1 = pos3 - touch.clientX;
    pos2 = pos4 - touch.clientY;
    pos3 = touch.clientX;
    pos4 = touch.clientY;
    element.style.top = (element.offsetTop - pos2) + "px";
    element.style.left = (element.offsetLeft - pos1) + "px";
  }
}

// 5. Função Utilitária para Long Press (Segurar botão) - VERSÃO MOBILE CORRIGIDA
window.addLongPressListener = function (element, callback) {
  let timer;
  const delay = 500; // Tempo para ativar (ms)

  // BLOQUEIA O MENU NATIVO (DIREITO E SEGURAR)
  element.oncontextmenu = function (e) {
    e.preventDefault();
    e.stopPropagation();
    callback(e); // No desktop, abre imediatamente com botão direito
    return false;
  };

  // TOUCH START
  element.addEventListener('touchstart', (e) => {
    // Se a gente der preventDefault aqui, o scroll para de funcionar na imagem
    // Então deixamos passar, MAS...
    timer = setTimeout(() => {
      // Se segurou tempo suficiente, abrimos nosso menu
      callback(e);
    }, delay);
  }, { passive: true });

  // Se mover o dedo (tentando dar scroll), cancela o timer
  element.addEventListener('touchmove', () => {
    if (timer) clearTimeout(timer);
  });

  // Se soltar o dedo antes do tempo, cancela
  element.addEventListener('touchend', () => {
    if (timer) clearTimeout(timer);
  });

  // Se o sistema cancelar (ex: receber ligação), cancela
  element.addEventListener('touchcancel', () => {
    if (timer) clearTimeout(timer);
  });
};

/* =============================================================
   SISTEMA DE GAVETA DE DADOS PUROS (HEADER)
============================================================= */
function getHeaderDiceHtml(titleForAttack) {
  return `
        <div class="header-dice-wrapper" onclick="event.stopPropagation();">
            <div class="main-header-dice" data-title="${titleForAttack}" title="Esquerdo: Dados Puros | Direito/Segurar: Vantagem">
                <img src="img/imagem-no-site/dado.png" alt="Rolar" style="width:24px; height:24px; display:block; filter: drop-shadow(0 0 2px rgba(156, 39, 176, 0.5));" />
            </div>
            <div class="raw-dice-drawer">
                <div class="raw-dice-btn" data-dice="1d2" title="Rolar 1d2"><span>d2</span></div>
                <div class="raw-dice-btn" data-dice="1d4" title="Rolar 1d4"><span>d4</span></div>
                <div class="raw-dice-btn" data-dice="1d6" title="Rolar 1d6"><span>d6</span></div>
                <div class="raw-dice-btn" data-dice="1d8" title="Rolar 1d8"><span>d8</span></div>
                <div class="raw-dice-btn" data-dice="1d10" title="Rolar 1d10"><span>d10</span></div>
                <div class="raw-dice-btn" data-dice="1d12" title="Rolar 1d12"><span>d12</span></div>
                <div class="raw-dice-btn" data-dice="1d20" title="Rolar 1d20"><span>d20</span></div>
            </div>
        </div>
    `;
}
function bindHeaderDiceEvents() {
  document.querySelectorAll('.header-dice-wrapper').forEach(wrapper => {
    const mainDice = wrapper.querySelector('.main-header-dice');
    const drawer = wrapper.querySelector('.raw-dice-drawer');

    if (!mainDice || !drawer) return;

    // Limpa eventos antigos clonando
    const newMain = mainDice.cloneNode(true);
    mainDice.parentNode.replaceChild(newMain, mainDice);

    // Clique Esquerdo: Abre a gaveta de dados puros
    newMain.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const isOpen = drawer.classList.contains('open');
      document.querySelectorAll('.raw-dice-drawer').forEach(d => d.classList.remove('open'));
      if (!isOpen) drawer.classList.add('open');
    });

    // Clique Direito / Segurar: Rola o Ataque da Seção com Vantagem Menu
    if (typeof window.addLongPressListener === 'function') {
      window.addLongPressListener(newMain, (e) => {
        const title = newMain.getAttribute('data-title') || "Ataque";
        // Deduz ataque básico (Modificador de Magia + Proficiência)
        const vals = typeof getSpellAttackValues === 'function' ? getSpellAttackValues() : { prof: 2, mod: 0, extra: 0 };
        const expr = vals ? `1d20 + ${vals.prof + vals.mod + vals.extra}` : "1d20";
        window.abrirMenuRolagem(e, title, expr, null);
      });
    }
  });

  // Eventos dos Dados Puros
  document.querySelectorAll('.raw-dice-btn').forEach(btn => {
    const newBtn = btn.cloneNode(true);
    btn.parentNode.replaceChild(newBtn, btn);

    newBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const diceType = newBtn.getAttribute('data-dice');
      const res = rollDiceExpression(diceType);
      showCombatResults(`Rolagem Pura (${diceType})`, null, { ...res, label: "RESULTADO" });
    });

    // Botão direito no dado puro também abre o menu de vantagem para ele
    if (typeof window.addLongPressListener === 'function') {
      window.addLongPressListener(newBtn, (e) => {
        const diceType = newBtn.getAttribute('data-dice');
        window.abrirMenuRolagem(e, `Rolagem Pura (${diceType})`, diceType, null);
      });
    }
  });
}
/* Celular: tocar num cartao de catalogo abre o detalhe como folha
   por cima da grade, com botao de voltar. No PC nao muda nada. */
document.addEventListener('click', event => {
  if (window.innerWidth > 768) return;
  const back = event.target.closest('.catalog-inspector-back');
  if (back) {
    back.closest('.catalog-overlay-large, .organization-overlay')?.classList.remove('inspector-open');
    return;
  }
  if (event.target.closest('button, a, input, select, label') && !event.target.closest('.organization-item-main')) return;
  const card = event.target.closest('.item-catalog-slot, .catalog-text-card, .organization-modal-item');
  if (!card) return;
  const overlay = card.closest('.catalog-overlay-large, .organization-overlay');
  const inspector = overlay?.querySelector('.item-catalog-inspector');
  if (!overlay || !inspector) return;
  if (!inspector.querySelector('.catalog-inspector-back')) {
    const backButton = document.createElement('button');
    backButton.type = 'button';
    backButton.className = 'catalog-inspector-back';
    backButton.textContent = '← Voltar para a lista';
    inspector.prepend(backButton);
  }
  overlay.classList.add('inspector-open');
});

/* =============================================================
   ACESSIBILIDADE DE MODAIS E CARTOES DA FICHA
   Todo overlay de modal que entra no DOM ganha role=dialog,
   aria-modal, Esc para fechar, foco preso dentro e devolvido ao
   fechar. Cartao de item, magia e habilidade expande por teclado
   (Enter ou Espaco no cabecalho, com aria-expanded).
============================================================= */
(function acessibilidadeFicha() {
  const SELETOR_OVERLAY = [
    '.spell-modal-overlay', '.catalog-overlay-large', '.organization-overlay',
    '.ability-choice-overlay', '.desc-confirm-overlay', '.class-selection-overlay',
    '.race-modal-overlay', '.dt-modal-overlay', '.catalog-loading-overlay',
    '.ajuda-modal-overlay', '.lightbox-overlay'
  ].join(', ');
  const SELETOR_FOCAVEL = 'button:not([disabled]), [href], input:not([disabled]), ' +
    'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focoAnterior = new WeakMap();

  function dialogoDoOverlay(overlay) {
    return overlay.querySelector('[role="dialog"], .spell-modal, .catalog-large, ' +
      '.organization-modal, .item-catalog-modal, .desc-confirm-dialog') || overlay;
  }
  function focaveis(overlay) {
    return [...overlay.querySelectorAll(SELETOR_FOCAVEL)]
      .filter(el => el.offsetParent !== null || el === document.activeElement);
  }
  function fecharOverlay(overlay) {
    const botaoFechar = overlay.querySelector(
      '.modal-close, .catalog-large-close, .organization-close, .desc-confirm-cancel');
    if (botaoFechar) { botaoFechar.click(); return; }
    overlay.remove();
    if (typeof checkScrollLock === 'function') checkScrollLock();
  }
  function melhorarOverlay(overlay) {
    if (overlay.dataset.a11yModal) return;
    overlay.dataset.a11yModal = '1';
    const dialogo = dialogoDoOverlay(overlay);
    if (!dialogo.getAttribute('role')) dialogo.setAttribute('role', 'dialog');
    dialogo.setAttribute('aria-modal', 'true');
    if (!dialogo.getAttribute('aria-label') && !dialogo.getAttribute('aria-labelledby')) {
      const titulo = dialogo.querySelector('h2, h3, h4');
      if (titulo) {
        if (!titulo.id) titulo.id = 'dialogo-titulo-' + Math.random().toString(36).slice(2, 8);
        dialogo.setAttribute('aria-labelledby', titulo.id);
      } else {
        dialogo.setAttribute('aria-label', 'Janela da ficha');
      }
    }
    focoAnterior.set(overlay, document.activeElement);
    overlay.addEventListener('keydown', event => {
      // So o modal do topo responde: outro overlay aberto depois manda.
      const overlays = [...document.querySelectorAll(SELETOR_OVERLAY)]
        .filter(el => el.offsetParent !== null || el.style.display === 'flex');
      if (overlays.length && overlays[overlays.length - 1] !== overlay) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        fecharOverlay(overlay);
        return;
      }
      if (event.key !== 'Tab') return;
      const lista = focaveis(overlay);
      if (!lista.length) { event.preventDefault(); return; }
      const primeiro = lista[0];
      const ultimo = lista[lista.length - 1];
      if (event.shiftKey && document.activeElement === primeiro) {
        event.preventDefault(); ultimo.focus();
      } else if (!event.shiftKey && document.activeElement === ultimo) {
        event.preventDefault(); primeiro.focus();
      } else if (!overlay.contains(document.activeElement)) {
        event.preventDefault(); primeiro.focus();
      }
    });
    // Foco inicial dentro do modal, sem roubar de campo ja focado nele.
    requestAnimationFrame(() => {
      if (!overlay.isConnected || overlay.contains(document.activeElement)) return;
      const alvo = overlay.querySelector(
        'input[type="search"], input[type="text"], .modal-close, .catalog-large-close') ||
        focaveis(overlay)[0];
      if (alvo) alvo.focus();
    });
  }
  function devolverFoco(overlay) {
    const anterior = focoAnterior.get(overlay);
    if (anterior && anterior.isConnected &&
        (!document.activeElement || document.activeElement === document.body ||
         overlay.contains(document.activeElement))) {
      anterior.focus();
    }
  }
  function melhorarCartao(card) {
    const header = card.querySelector(':scope > .card-header');
    if (!header || header.dataset.a11yCard) return;
    header.dataset.a11yCard = '1';
    header.setAttribute('tabindex', '0');
    header.setAttribute('role', 'button');
    const nome = card.querySelector('.card-title')?.textContent?.trim() || 'cartão';
    header.setAttribute('aria-label', `Expandir ou recolher ${nome}`);
    const sincronizar = () => header.setAttribute('aria-expanded',
      String(card.classList.contains('expanded')));
    sincronizar();
    header.addEventListener('click', () => setTimeout(sincronizar, 0));
    header.addEventListener('keydown', event => {
      if (event.target !== header) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        header.click();
        setTimeout(sincronizar, 0);
      }
    });
  }
  function varrer(raiz) {
    if (!raiz || raiz.nodeType !== 1) return;
    if (raiz.matches?.(SELETOR_OVERLAY)) melhorarOverlay(raiz);
    raiz.querySelectorAll?.(SELETOR_OVERLAY).forEach(melhorarOverlay);
    if (raiz.matches?.('.item-card, .spell-card, .hab-card')) melhorarCartao(raiz);
    raiz.querySelectorAll?.('.item-card, .spell-card, .hab-card').forEach(melhorarCartao);
  }
  const observer = new MutationObserver(mutations => {
    mutations.forEach(mutation => {
      mutation.addedNodes.forEach(varrer);
      mutation.removedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.matches?.(SELETOR_OVERLAY)) devolverFoco(node);
        node.querySelectorAll?.(SELETOR_OVERLAY).forEach(devolverFoco);
      });
    });
  });
  observer.observe(document.body, { childList: true, subtree: true });
  varrer(document.body);
})();
