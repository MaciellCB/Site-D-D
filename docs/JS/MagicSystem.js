/* =============================================================
   MAGIC SYSTEM: TABELAS E REGRAS DE PROGRESSÃO (D&D 5e)
   Versão Final: Multiclasse, Subclasses e Recursos Especiais
============================================================= */

const normalizeKey = (str) => {
    if (!str) return "";
    return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
};

// Tabela de Slots Padrão (1º ao 9º)
const TABELA_SLOTS_PADRAO = {
    1: [2, 0, 0, 0, 0, 0, 0, 0, 0], 2: [3, 0, 0, 0, 0, 0, 0, 0, 0], 3: [4, 2, 0, 0, 0, 0, 0, 0, 0],
    4: [4, 3, 0, 0, 0, 0, 0, 0, 0], 5: [4, 3, 2, 0, 0, 0, 0, 0, 0], 6: [4, 3, 3, 0, 0, 0, 0, 0, 0],
    7: [4, 3, 3, 1, 0, 0, 0, 0, 0], 8: [4, 3, 3, 2, 0, 0, 0, 0, 0], 9: [4, 3, 3, 3, 1, 0, 0, 0, 0],
    10: [4, 3, 3, 3, 2, 0, 0, 0, 0], 11: [4, 3, 3, 3, 2, 1, 0, 0, 0], 12: [4, 3, 3, 3, 2, 1, 0, 0, 0],
    13: [4, 3, 3, 3, 2, 1, 1, 0, 0], 14: [4, 3, 3, 3, 2, 1, 1, 0, 0], 15: [4, 3, 3, 3, 2, 1, 1, 1, 0],
    16: [4, 3, 3, 3, 2, 1, 1, 1, 0], 17: [4, 3, 3, 3, 2, 1, 1, 1, 1], 18: [4, 3, 3, 3, 3, 1, 1, 1, 1],
    19: [4, 3, 3, 3, 3, 2, 1, 1, 1], 20: [4, 3, 3, 3, 3, 2, 2, 1, 1]
};

const TIPO_CONJURADOR = {
    'bardo': 'full', 'clerigo': 'full', 'druida': 'full', 'feiticeiro': 'full', 'mago': 'full',
    'paladino': 'half', 'patrulheiro': 'half', 'artifice': 'half_up'
};

/* --- TABELAS ESPECÍFICAS --- */

// Blood Hunter: Maldições (Usos / Conhecidas)
const BH_MALDICOES = {
    usos: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 2, 7: 2, 8: 2, 9: 2, 10: 2, 11: 2, 12: 2, 13: 3, 14: 3, 15: 3, 16: 3, 17: 4, 18: 4, 19: 4, 20: 4 },
    conhecidas: [1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5]
};

// --- SUBSTITUA NO SEU CÓDIGO (Área: TABELAS ESPECÍFICAS) ---

// Blood Hunter: Alma Profana (Slots de Pacto: Quantidade e Nível)
const BH_ALMA_PROFANA = {
    3: { q: 1, n: 1 }, 4: { q: 1, n: 1 }, 5: { q: 1, n: 1 },
    6: { q: 2, n: 1 }, 
    7: { q: 2, n: 2 }, 8: { q: 2, n: 2 }, 9: { q: 2, n: 2 }, 10: { q: 2, n: 2 }, 11: { q: 2, n: 2 }, 12: { q: 2, n: 2 },
    13: { q: 2, n: 3 }, 14: { q: 2, n: 3 }, 15: { q: 2, n: 3 }, 16: { q: 2, n: 3 }, 17: { q: 2, n: 3 }, 18: { q: 2, n: 3 },
    19: { q: 2, n: 4 }, 20: { q: 2, n: 4 }
};

// Blood Hunter: Alma Profana (Magias Conhecidas)
const BH_ALMA_KNOWN = {
    3: 2, 4: 2, 5: 3, 6: 3, 7: 4, 8: 4, 9: 5, 10: 5, 
    11: 6, 12: 6, 13: 7, 14: 7, 15: 8, 16: 8, 17: 9, 18: 9, 19: 10, 20: 11
};

// Blood Hunter: Alma Profana (Truques Conhecidos - NOVO)
const BH_ALMA_TRUQUES = {
    3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2,
    10: 3, 11: 3, 12: 3, 13: 3, 14: 3, 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3
};

// Blood Hunter: Mutante
const BH_MUTANTE = {
    criados: { 3: 1, 4: 1, 5: 1, 6: 1, 7: 2, 8: 2, 9: 2, 10: 2, 11: 2, 12: 2, 13: 2, 14: 2, 15: 3, 16: 3, 17: 3, 18: 3, 19: 3, 20: 3 },
    conhecidos: { 3: 4, 7: 5, 11: 6, 15: 7, 18: 8 }
};

// Artífice: Infusões
const ARTIFICE_INFUSOES = {
    itens_ativos: { 2: 2, 3: 2, 4: 2, 5: 2, 6: 3, 7: 3, 8: 3, 9: 3, 10: 4, 11: 4, 12: 4, 13: 4, 14: 5, 15: 5, 16: 5, 17: 5, 18: 6, 19: 6, 20: 6 },
    conhecidas: { 2: 4, 3: 4, 4: 4, 5: 4, 6: 6, 7: 6, 8: 6, 9: 6, 10: 8, 11: 8, 12: 8, 13: 8, 14: 10, 15: 10, 16: 10, 17: 10, 18: 12, 19: 12, 20: 12 }
};

const RECURSOS_EXTRAS = {
    'barbaro_furia': { 1: 2, 2: 2, 3: 3, 4: 3, 5: 3, 6: 4, 7: 4, 8: 4, 9: 4, 10: 4, 11: 4, 12: 5, 13: 5, 14: 5, 15: 5, 16: 5, 17: 6, 18: 6, 19: 6, 20: 99 },
    'bruxo_pacto': { // Padrão Bruxo
        1: { q: 1, n: 1 }, 2: { q: 2, n: 1 }, 3: { q: 2, n: 2 }, 4: { q: 2, n: 2 }, 5: { q: 2, n: 3 },
        6: { q: 2, n: 3 }, 7: { q: 2, n: 4 }, 8: { q: 2, n: 4 }, 9: { q: 2, n: 5 }, 10: { q: 2, n: 5 },
        11: { q: 3, n: 5 }, 17: { q: 4, n: 5 }
    }
};

// Tabelas de Texto Informativo
const PROGRESSAO_CLASSES = {
    'bardo': { truques: [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4], conhecidas: [4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22] },
    'feiticeiro': { truques: [4, 4, 4, 5, 5, 5, 5, 5, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6], conhecidas: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15] },
    'bruxo': {
        truques: [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4],
        conhecidas: [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15]
    },
    'patrulheiro': { conhecidas: [0, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11] },
    'clerigo': { truques: [3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5] },
    'druida': { truques: [2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4] },
    'mago': { truques: [3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5] },
    'artifice': { truques: [2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4] },
    'trapaceiro_arcano': { truques: [3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4, 4], conhecidas: [0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13] },
    'cavaleiro_arcano': { truques: [2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3], conhecidas: [0, 0, 3, 4, 4, 4, 5, 6, 6, 7, 8, 8, 9, 10, 10, 11, 11, 11, 12, 13] }
};

// --- FUNÇÃO PRINCIPAL ---
/* Regras aplicadas (D&D 5e padrao, conferido com ajuda_db):
   - Paladino e Patrulheiro so conjuram a partir do 2o nivel.
   - Uma unica classe conjuradora (mesmo com classes nao conjuradoras ao
     lado) usa a tabela da propria classe: metade arredonda para cima,
     terco idem, Artifice metade para cima.
   - Multiclasse de conjuradores: nivel de conjurador = niveis cheios +
     metade de Paladino/Patrulheiro + terco de Cavaleiro/Trapaceiro
     Arcano, arredondando o total para baixo; Artifice entra com metade
     arredondada para cima, como na regra da classe.
   - Pacto do Bruxo e pacto da Alma Profana sao reservas separadas e nao
     entram na tabela comum.
   - Acima do nivel 20 as tabelas param na linha do 20, mas preparadas
     (formula por nivel) e recursos por nivel continuam subindo. */
function calcularRecursosTotais(niveisClasses, habilidades, atributos, subclasses) {
    const recursos = {
        slots: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        pact: { qtd: 0, nivel: 0 },
        pacts: {
            bruxo: { qtd: 0, nivel: 0 },
            almaProfana: { qtd: 0, nivel: 0 }
        },
        nivelConjurador: 0,
        ki: 0,
        furia: 0,
        sorcery: 0,
        mutagen: 0,
        infusions: 0,
        blood_curse: 0,
        infoConjuracao: []
    };

    const listaHabilidades = Array.isArray(habilidades) ? habilidades : [];
    const getMod = (n) => { const bruto = atributos?.[n]; const valor = bruto === undefined || bruto === null || bruto === '' ? 10 : parseInt(bruto, 10); return Math.floor(((Number.isNaN(valor) ? 10 : valor) - 10) / 2); };
    const subclasseDe = (cls) => normalizeKey(subclasses?.[cls] || '');
    const temHabilidade = (cls, trechoTitulo, trechoSubclasse) => listaHabilidades.some(h => {
        const classeHab = normalizeKey(h.class);
        if (classeHab && !classeHab.includes(cls)) return false;
        if (trechoSubclasse && normalizeKey(h.subclass).includes(trechoSubclasse)) return true;
        return !!trechoTitulo && normalizeKey(h.title).includes(trechoTitulo);
    });

    // Conjuradores da tabela comum, para decidir tabela propria ou soma.
    const conjuradores = [];
    for (const [classeOriginal, nivelBruto] of Object.entries(niveisClasses || {})) {
        const nivel = parseInt(nivelBruto, 10) || 0;
        if (nivel <= 0) continue;
        const cls = normalizeKey(classeOriginal);
        if (TIPO_CONJURADOR[cls]) {
            conjuradores.push({ cls, nivel, tipo: TIPO_CONJURADOR[cls] });
        } else if (cls === 'guerreiro' || cls === 'ladino') {
            const subclasseMagica = cls === 'guerreiro' ? 'cavaleiro arcano' : 'trapaceiro arcano';
            const temMagia = subclasseDe(cls).includes(subclasseMagica) ||
                temHabilidade(cls, 'lancamento de feiticos', subclasseMagica);
            if (temMagia && nivel >= 3) conjuradores.push({ cls, nivel, tipo: 'third' });
        }
    }

    if (conjuradores.length === 1) {
        const unico = conjuradores[0];
        let nivelTabela = 0;
        if (unico.tipo === 'full') nivelTabela = unico.nivel;
        else if (unico.tipo === 'half') nivelTabela = unico.nivel >= 2 ? Math.ceil(unico.nivel / 2) : 0;
        else if (unico.tipo === 'half_up') nivelTabela = Math.ceil(unico.nivel / 2);
        else if (unico.tipo === 'third') nivelTabela = Math.ceil(unico.nivel / 3);
        recursos.nivelConjurador = nivelTabela;
    } else if (conjuradores.length > 1) {
        let soma = 0;
        conjuradores.forEach(c => {
            if (c.tipo === 'full') soma += c.nivel;
            else if (c.tipo === 'half') soma += c.nivel / 2;
            else if (c.tipo === 'half_up') soma += Math.ceil(c.nivel / 2);
            else if (c.tipo === 'third') soma += c.nivel / 3;
        });
        recursos.nivelConjurador = Math.floor(soma);
    }
    if (recursos.nivelConjurador > 0) {
        const slots = TABELA_SLOTS_PADRAO[Math.min(recursos.nivelConjurador, 20)];
        if (slots) for (let i = 0; i < 9; i++) recursos.slots[i] = slots[i];
    }

    for (const [classeOriginal, nivelBruto] of Object.entries(niveisClasses || {})) {
        const nivel = parseInt(nivelBruto, 10) || 0;
        if (nivel <= 0) continue;
        const nivelTabela = Math.min(nivel, 20);
        const cls = normalizeKey(classeOriginal);

        // SUBCLASSES 1/3 (Guerreiro/Ladino)
        if (cls === 'guerreiro' || cls === 'ladino') {
            const subclasseMagica = cls === 'guerreiro' ? 'cavaleiro arcano' : 'trapaceiro arcano';
            const temMagia = subclasseDe(cls).includes(subclasseMagica) ||
                temHabilidade(cls, 'lancamento de feiticos', subclasseMagica);
            if (temMagia) {
                const subKey = cls === 'guerreiro' ? 'cavaleiro_arcano' : 'trapaceiro_arcano';
                const dados = PROGRESSAO_CLASSES[subKey];
                recursos.infoConjuracao.push({
                    classe: cls === 'guerreiro' ? 'Cavaleiro Arcano' : 'Trapaceiro Arcano',
                    chave: cls,
                    atributo: 'n5',
                    truques: nivel >= 3 ? (dados.truques[nivelTabela - 1] || 0) : 0,
                    conhecidas: dados.conhecidas[nivelTabela - 1] || 0,
                    tipo: 'conhecidas'
                });
            }
        }

        // ARTIFICE: preparadas = metade do nivel arredondada para cima + INT
        if (cls === 'artifice') {
            recursos.infusions += ARTIFICE_INFUSOES.itens_ativos[nivelTabela] || 0;
            const known = ARTIFICE_INFUSOES.conhecidas[nivelTabela] || 0;
            const prep = Math.ceil(nivel / 2) + getMod('n5');
            recursos.infoConjuracao.push({
                classe: 'Artífice',
                chave: 'artifice',
                atributo: 'n5',
                truques: PROGRESSAO_CLASSES.artifice.truques[nivelTabela - 1] || 0,
                preparadas: Math.max(1, prep),
                tipo: 'preparadas',
                extra: known > 0 ? `${known} Infusões Conhecidas` : ''
            });
        }

        // BLOOD HUNTER
        if (cls === 'blood hunter' || cls === 'cacador de sangue') {
            recursos.blood_curse += BH_MALDICOES.usos[nivelTabela] || 0;
            // Especialista em Maldicoes (Caca-Fantasmas, 3o): +1 uso.
            if (temHabilidade('blood hunter', 'especialista em maldicoes', '')) {
                recursos.blood_curse += 1;
            }

            const ehMutante = subclasseDe('blood hunter').includes('mutante') ||
                temHabilidade('blood hunter', 'mutagen', 'mutante');
            if (ehMutante && nivel >= 3) {
                recursos.mutagen += BH_MUTANTE.criados[nivelTabela] || 0;
                let formulas = 4;
                if (nivel >= 7) formulas = 5; if (nivel >= 11) formulas = 6;
                if (nivel >= 15) formulas = 7; if (nivel >= 18) formulas = 8;
                recursos.infoConjuracao.push({ classe: 'BH (Mutante)', chave: 'blood hunter', extra: `${formulas} Fórmulas Conhecidas`, tipo: 'especial' });
            }

            // Alma Profana: detectada pela subclasse, nunca por qualquer
            // titulo com "pacto" (Pacto do Tomo do Bruxo nao conta aqui).
            const ehAlmaProfana = nivel >= 3 && (
                subclasseDe('blood hunter').includes('alma profana') ||
                listaHabilidades.some(h =>
                    normalizeKey(h.subclass).includes('alma profana') ||
                    (normalizeKey(h.class).includes('blood hunter') &&
                        (normalizeKey(h.title).includes('alma profana') ||
                         normalizeKey(h.title) === 'magia do pacto'))));
            if (ehAlmaProfana) {
                const p = BH_ALMA_PROFANA[nivelTabela];
                if (p) recursos.pacts.almaProfana = { qtd: p.q, nivel: p.n };
                recursos.infoConjuracao.push({
                    classe: 'BH (Alma Profana)',
                    chave: 'blood hunter',
                    atributo: 'n5',
                    truques: BH_ALMA_TRUQUES[nivelTabela] || 0,
                    conhecidas: BH_ALMA_KNOWN[nivelTabela] || 0,
                    tipo: 'conhecidas'
                });
            }

            recursos.infoConjuracao.push({ classe: 'Blood Hunter', chave: 'blood hunter', maldicoes: BH_MALDICOES.conhecidas[nivelTabela - 1], tipo: 'especial' });
        }

        // BRUXO: pacto proprio, separado do pacto da Alma Profana
        if (cls === 'bruxo') {
            let q = 1, n = 1;
            if (nivel >= 17) { q = 4; n = 5; }
            else if (nivel >= 11) { q = 3; n = 5; }
            else if (nivel >= 9) { q = 2; n = 5; }
            else if (nivel >= 7) { q = 2; n = 4; }
            else if (nivel >= 5) { q = 2; n = 3; }
            else if (nivel >= 3) { q = 2; n = 2; }
            else if (nivel >= 2) { q = 2; n = 1; }
            recursos.pacts.bruxo = { qtd: q, nivel: n };
            const d = PROGRESSAO_CLASSES.bruxo;
            recursos.infoConjuracao.push({
                classe: 'Bruxo',
                chave: 'bruxo',
                atributo: 'n4',
                truques: d.truques[nivelTabela - 1] || 0,
                conhecidas: d.conhecidas[nivelTabela - 1] || 0,
                tipo: 'conhecidas'
            });
        }

        if (cls === 'monge' && nivel >= 2) recursos.ki += nivel;
        if (cls === 'feiticeiro' && nivel >= 2) recursos.sorcery += nivel;
        if (cls === 'barbaro') recursos.furia += RECURSOS_EXTRAS.barbaro_furia[nivelTabela] || 0;

        if (cls === 'bardo') {
            const d = PROGRESSAO_CLASSES.bardo;
            recursos.infoConjuracao.push({ classe: 'Bardo', chave: 'bardo', atributo: 'n4', truques: d.truques[nivelTabela - 1], conhecidas: d.conhecidas[nivelTabela - 1], tipo: 'conhecidas' });
        }
        if (cls === 'feiticeiro') {
            const d = PROGRESSAO_CLASSES.feiticeiro;
            recursos.infoConjuracao.push({ classe: 'Feiticeiro', chave: 'feiticeiro', atributo: 'n4', truques: d.truques[nivelTabela - 1], conhecidas: d.conhecidas[nivelTabela - 1], tipo: 'conhecidas' });
        }
        if (cls === 'patrulheiro') {
            // Regra classica: conhece magias, sem truques, a partir do 2o.
            const d = PROGRESSAO_CLASSES.patrulheiro;
            recursos.infoConjuracao.push({
                classe: 'Patrulheiro',
                chave: 'patrulheiro',
                atributo: 'n3',
                truques: 0,
                conhecidas: d.conhecidas[nivelTabela - 1] || 0,
                tipo: 'conhecidas',
                extra: nivel < 2 ? 'Conjuração a partir do 2º nível, sem truques' : 'Sem truques'
            });
        }
        if (cls === 'clerigo') {
            const d = PROGRESSAO_CLASSES.clerigo;
            recursos.infoConjuracao.push({ classe: 'Clérigo', chave: 'clerigo', atributo: 'n3', truques: d.truques[nivelTabela - 1], preparadas: Math.max(1, nivel + getMod('n3')), tipo: 'preparadas' });
        }
        if (cls === 'druida') {
            const d = PROGRESSAO_CLASSES.druida;
            recursos.infoConjuracao.push({ classe: 'Druida', chave: 'druida', atributo: 'n3', truques: d.truques[nivelTabela - 1], preparadas: Math.max(1, nivel + getMod('n3')), tipo: 'preparadas' });
        }
        if (cls === 'mago') {
            const d = PROGRESSAO_CLASSES.mago;
            recursos.infoConjuracao.push({ classe: 'Mago', chave: 'mago', atributo: 'n5', truques: d.truques[nivelTabela - 1], preparadas: Math.max(1, nivel + getMod('n5')), tipo: 'preparadas' });
        }
        if (cls === 'paladino') {
            recursos.infoConjuracao.push({
                classe: 'Paladino',
                chave: 'paladino',
                atributo: 'n4',
                preparadas: nivel >= 2 ? Math.max(1, Math.floor(nivel / 2) + getMod('n4')) : 0,
                tipo: 'preparadas',
                extra: nivel < 2 ? 'Conjuração a partir do 2º nível' : ''
            });
        }
    }

    // Visao combinada antiga, so para leitores legados. O gasto real usa
    // recursos.pacts.bruxo e recursos.pacts.almaProfana, separados.
    recursos.pact = {
        qtd: recursos.pacts.bruxo.qtd + recursos.pacts.almaProfana.qtd,
        nivel: Math.max(recursos.pacts.bruxo.nivel, recursos.pacts.almaProfana.nivel)
    };

    return recursos;
}

/* =============================================================
   NOTAS 30/12, ITENS 9, 10 E 11 (UI)
   O login e a lista de fichas vivem no script inline do index;
   aqui so ajustamos o comportamento por fora, sem tocar no HTML.
   Avisos menores e mais curtos, sem cobrir o topo da ficha.
   Lista de fichas com titulo e caixa no tamanho do conteudo.
   Criar ficha abre a ficha criada. JOGADOR vem da conta e o
   rotulo vira CLASSES em portugues.
============================================================= */
(function ajustesNotas3012() {
  let avisoTimer = null;
  function exibirAvisoCurto(mensagem) {
    document.querySelectorAll('.custom-toast-warning').forEach(el => el.remove());
    const toast = document.createElement('div');
    toast.className = 'custom-toast-warning aviso-curto';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    const content = document.createElement('div');
    content.className = 'toast-content';
    content.innerHTML = String(mensagem || '').split('\n').join('<br>');
    const fechar = document.createElement('button');
    fechar.type = 'button';
    fechar.className = 'aviso-curto-fechar';
    fechar.setAttribute('aria-label', 'Fechar aviso');
    fechar.textContent = '✖';
    fechar.onclick = () => toast.remove();
    toast.appendChild(content);
    toast.appendChild(fechar);
    document.body.appendChild(toast);
    clearTimeout(avisoTimer);
    const texto = content.textContent || '';
    avisoTimer = setTimeout(() => toast.remove(), texto.length > 110 ? 4500 : 2800);
  }

  function ajustarRotulosEJogados() {
    const campoClasses = document.getElementById('input-classesHeader');
    const rotulo = campoClasses?.closest('.campo')?.querySelector('label');
    if (rotulo && rotulo.textContent.trim() !== 'CLASSES') rotulo.textContent = 'CLASSES';
    const conta = window.currentAccount?.username || '';
    const campoJogador = document.getElementById('input-jogador');
    if (conta && campoJogador && !campoJogador.value.trim()
        && typeof state !== 'undefined' && state && !String(state.jogador || '').trim()) {
      state.jogador = conta;
      campoJogador.value = conta;
    }
  }

  function ajustarListaFichas() {
    const titulo = document.getElementById('login-titulo');
    const caixa = document.getElementById('login-box');
    const lista = document.getElementById('chars-list');
    const qtd = window.currentAccount?.characters?.length || 0;
    if (titulo) titulo.textContent = 'SUAS FICHAS';
    if (caixa) {
      caixa.style.width = qtd > 2 ? '760px' : 'min(460px, 92vw)';
      caixa.style.maxWidth = '92vw';
    }
    if (lista) {
      lista.style.maxHeight = qtd > 4 ? 'min(52vh, 420px)' : 'none';
      lista.style.overflowY = qtd > 4 ? 'auto' : 'visible';
      lista.style.overflowX = 'hidden';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    window.exibirAvisoTemporario = exibirAvisoCurto;
    window.alert = exibirAvisoCurto;
    ajustarRotulosEJogados();
    window.addEventListener('sheet-updated', ajustarRotulosEJogados);

    const mostrarOriginal = window.showAccountCharacters;
    if (typeof mostrarOriginal === 'function' && !mostrarOriginal.__notas3012) {
      const mostrar = function (acc) {
        const resultado = mostrarOriginal.apply(this, arguments);
        ajustarListaFichas();
        ajustarRotulosEJogados();
        return resultado;
      };
      mostrar.__notas3012 = true;
      window.showAccountCharacters = mostrar;
    }

    const criarOriginal = window.criarPersonagem;
    if (typeof criarOriginal === 'function' && !criarOriginal.__notas3012) {
      const criar = async function (nome) {
        const resultado = await criarOriginal.apply(this, arguments);
        const existe = (window.currentAccount?.characters || []).includes(nome);
        if (existe && typeof window.selectCharacter === 'function') {
          await window.selectCharacter(nome);
          ajustarRotulosEJogados();
        } else {
          ajustarListaFichas();
        }
        return resultado;
      };
      criar.__notas3012 = true;
      window.criarPersonagem = criar;
    }

    const sairOriginal = window.logoutAccount;
    if (typeof sairOriginal === 'function' && !sairOriginal.__notas3012) {
      const sair = function () {
        const resultado = sairOriginal.apply(this, arguments);
        const titulo = document.getElementById('login-titulo');
        if (titulo) titulo.textContent = 'LOGIN DE CONTA';
        return resultado;
      };
      sair.__notas3012 = true;
      window.logoutAccount = sair;
    }
  });
})();
