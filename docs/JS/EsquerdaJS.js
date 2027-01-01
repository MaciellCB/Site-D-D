/* =============================================================
   LÓGICA DA ESQUERDA (ATRIBUTOS, VIDA, XP, CLASSES, CA E STATUS)
   ARQUIVO: EsquerdaJS.js (CORREÇÃO FINAL: MEMÓRIA SOBERANA)
============================================================= */

// ======================================
// 1. Configurações e Tabelas
// ======================================
const xpPorNivel = {
    1: { max: 300, marco: 0 }, 2: { max: 900, marco: 0 }, 3: { max: 2700, marco: 1 },
    4: { max: 6500, marco: 1 }, 5: { max: 14000, marco: 1 }, 6: { max: 23000, marco: 2 },
    7: { max: 34000, marco: 2 }, 8: { max: 48000, marco: 2 }, 9: { max: 64000, marco: 2 },
    10: { max: 85000, marco: 2 }, 11: { max: 100000, marco: 3 }, 12: { max: 120000, marco: 3 },
    13: { max: 140000, marco: 3 }, 14: { max: 165000, marco: 3 }, 15: { max: 195000, marco: 3 },
    16: { max: 225000, marco: 4 }, 17: { max: 265000, marco: 4 }, 18: { max: 305000, marco: 4 },
    19: { max: 355000, marco: 5 }, 20: { max: 999999, marco: 99 }
};

const classesPadrao = [
    { key: 'artifice', nome: 'Artífice', dado: 'd8' },
    { key: 'barbaro', nome: 'Bárbaro', dado: 'd12' },
    { key: 'bardo', nome: 'Bardo', dado: 'd8' },
    { key: 'blood hunter', nome: 'Caçador de Sangue', dado: 'd10' },
    { key: 'bruxo', nome: 'Bruxo', dado: 'd8' },
    { key: 'clerigo', nome: 'Clérigo', dado: 'd8' },
    { key: 'druida', nome: 'Druida', dado: 'd8' },
    { key: 'feiticeiro', nome: 'Feiticeiro', dado: 'd6' },
    { key: 'guerreiro', nome: 'Guerreiro', dado: 'd10' },
    { key: 'ladino', nome: 'Ladino', dado: 'd8' },
    { key: 'mago', nome: 'Mago', dado: 'd6' },
    { key: 'monge', nome: 'Monge', dado: 'd8' },
    { key: 'paladino', nome: 'Paladino', dado: 'd10' },
    { key: 'patrulheiro', nome: 'Patrulheiro', dado: 'd10' }
];

const DADOS_VALORES = {
    'd12': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    'd10': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    'd8': [1, 2, 3, 4, 5, 6, 7, 8],
    'd6': [1, 2, 3, 4, 5, 6]
};

// --- LISTAS DE SELEÇÃO ---
const TIPOS_DANO_LISTA = [
    'Ácido', 'Contundente','Doenças', 'Cortante', 'Perfurante', 'Ígneo', 'Frio',
    'Elétrico', 'Trovejante', 'Veneno', 'Radiante', 'Necrótico', 'Psíquico', 'Energético'
];

const PROFICIENCIAS_LISTA_ESQUERDA = [
    'Armaduras leves', 'Armaduras médias', 'Armaduras pesadas', 'Escudos',
    'Armas simples', 'Armas marciais', 'Armas de fogo',
    'Ferramentas de Alquimista', 'Ferramentas de Calígrafo', 'Ferramentas de Carpinteiro',
    'Ferramentas de Cartógrafo', 'Ferramentas de Coureiro', 'Ferramentas de Ferreiro',
    'Ferramentas de Joalheiro', 'Ferramentas de Oleiro', 'Ferramentas de Pedreiro',
    'Ferramentas de Sapateiro', 'Ferramentas de Tecelão', 'Ferramentas de Vidreiro',
    'Ferramentas de Pintor', 'Ferramentas de Ladrão', 'Suprimentos de Alquimista','Ferramentas de Funileiro',
    'Kit de Disfarce', 'Kit de Falsificação', 'Kit de Herborismo', 'Kit de Venenos',
    'Instrumento Musical (Genérico)',
    'Alaúde', 'Bateria', 'Charamela', 'Citara', 'Flauta', 'Flauta de Pã', 
    'Gaita de Foles', 'Lira', 'Tambor', 'Trombeta', 'Trompa', 'Viola', 
    'Violino', 'Xilofone',
    'Veículos (terrestres)', 'Veículos (aquáticos)'
];

const IDIOMAS_LISTA = [
    'Comum', 'Anão', 'Élfico', 'Gigante', 'Gnômico', 'Goblin', 'Halfling', 'Orc',
    'Abissal', 'Celestial', 'Dialeto Subterrâneo', 'Dracônico', 'Infernal',
    'Primordial', 'Silvestre', 'Druídico', 'Gíria de Ladrões',
    'Auran', 'Aquan', 'Ignan', 'Terrano',
    'Qualith', 'Loross', 'Roussar', 'Aquan Antigo'
];

// Variáveis Globais de Controle
let mostrandoAtributos = true;
let editMode = false;
let rotateInterval = null;
const numerosHex = Array.from(document.querySelectorAll('.hexagrama .num'));
const hexOverlay = document.querySelector('.hex-overlay');

// --- SISTEMA DE MEMÓRIA SOBERANA (BLINDAGEM CONTRA ECO) ---
window.localMemory = {
    active: false,
    timestamp: 0,
    nome: null,
    deathSaves: null, // Guarda estado local das bolinhas
    vidaAtual: null,  // Guarda estado local da vida
    vidaTempAtual: null,
    danoNecroAtual: null,
    vidaDadosSalvos: null,
    dadosVidaGastos: null
};

// Função: Registra o que o usuário acabou de fazer e diz "Isso é verdade absoluta pelos próximos 3s"
function registrarInteracaoLocal() {
    window.localMemory.active = true;
    window.localMemory.timestamp = Date.now();
    window.localMemory.nome = state.nome;
    
    // Clona o estado atual das deathSaves para a memória
    if (state.deathSaves) {
        window.localMemory.deathSaves = JSON.parse(JSON.stringify(state.deathSaves));
    }
    window.localMemory.vidaAtual = state.vidaAtual;
    window.localMemory.vidaTempAtual = state.vidaTempAtual;
    window.localMemory.danoNecroAtual = state.danoNecroAtual;
    window.localMemory.vidaDadosSalvos = { ...(state.vidaDadosSalvos || {}) };
    window.localMemory.dadosVidaGastos = { ...(state.dadosVidaGastos || {}) };
}

var uiLock = false;
var uiUnlockTimer = null;
var dsSaveTimer = null;

function ativarBloqueioUI() {
    window.uiLock = true;
    if (window.uiUnlockTimer) clearTimeout(window.uiUnlockTimer);
    window.uiUnlockTimer = setTimeout(() => {
        window.uiLock = false;
    }, 180);
}

// ======================================
// 2. Inicialização e Listeners
// ======================================

window.addEventListener('sheet-updated', () => {
    // Se estiver bloqueado rigidamente, nem processa
    if (window.uiLock) return;

    inicializarDadosEsquerda();
    atualizarTudoVisual();
    vincularEventosInputs();
});

const CONDICOES_FICHA = [
    ['blinded', 'Cego', 'Não consegue enxergar e falha em testes que dependem da visão.'],
    ['charmed', 'Enfeitiçado', 'Não pode atacar nem prejudicar quem o enfeitiçou.'],
    ['deafened', 'Surdo', 'Não consegue ouvir e falha em testes que dependem da audição.'],
    ['frightened', 'Amedrontado', 'Tem desvantagem enquanto vê a fonte do medo e não pode se aproximar dela voluntariamente.'],
    ['grappled', 'Agarrado', 'Seu deslocamento fica 0 até escapar ou o agarrão terminar.'],
    ['incapacitated', 'Incapacitado', 'Não pode realizar ações nem reações.'],
    ['invisible', 'Invisível', 'Não pode ser visto normalmente; seus ataques têm vantagem e ataques contra você têm desvantagem.'],
    ['paralyzed', 'Paralisado', 'Não pode se mover ou agir e falha em testes de resistência de Força e Destreza.'],
    ['petrified', 'Petrificado', 'É transformado em pedra ou material semelhante e não pode se mover nem agir.'],
    ['poisoned', 'Envenenado', 'Tem desvantagem em jogadas de ataque e testes de atributo.'],
    ['prone', 'Caído', 'Precisa se levantar para não rastejar; ataques corpo a corpo próximos têm vantagem contra você.'],
    ['restrained', 'Impedido', 'Seu deslocamento fica 0; tem desvantagem em ataques e testes de resistência de Destreza.'],
    ['stunned', 'Atordoado', 'Não pode se mover e falha em testes de resistência de Força e Destreza.'],
    ['unconscious', 'Inconsciente', 'Não pode agir, cai no chão e não percebe o que acontece ao redor.'],
    ['exhaustion', 'Exaustão', 'Nível 1: desvantagem em testes de habilidade. 2: deslocamento pela metade. 3: desvantagem em ataques e testes de resistência. 4: vida máxima pela metade. 5: deslocamento 0. 6: morte.'],
    ['concentrating', 'Concentrando', 'Mantém uma magia; sofrer dano pode exigir um teste para não perdê-la.']
];

const EFEITOS_EXAUSTAO = [
    '',
    'Desvantagem em testes de habilidade',
    'Deslocamento reduzido pela metade',
    'Desvantagem em jogadas de ataque e testes de resistência',
    'Pontos de vida máximos reduzidos pela metade',
    'Deslocamento reduzido a 0',
    'Morte'
];
window.EFEITOS_EXAUSTAO = EFEITOS_EXAUSTAO;

function nivelExaustaoAtual() {
    const bruto = parseInt(state?.exhaustionLevel, 10);
    if (!Number.isNaN(bruto)) return Math.max(0, Math.min(6, bruto));
    return Array.isArray(state?.conditions) && state.conditions.includes('exhaustion') ? 1 : 0;
}
window.nivelExaustaoAtual = nivelExaustaoAtual;

function sincronizarExaustaoNaFicha() {
    const nivel = nivelExaustaoAtual();
    state.exhaustionLevel = nivel;
    const conditions = new Set(Array.isArray(state.conditions) ? state.conditions : []);
    if (nivel > 0) conditions.add('exhaustion'); else conditions.delete('exhaustion');
    state.conditions = [...conditions];
    return nivel;
}
window.sincronizarExaustaoNaFicha = sincronizarExaustaoNaFicha;

function definirNivelExaustao(nivel, opcoes = {}) {
    state.exhaustionLevel = Math.max(0, Math.min(6, parseInt(nivel, 10) || 0));
    sincronizarExaustaoNaFicha();
    renderizarCondicoesFicha();
    if (typeof atualizarTudoVisual === 'function') atualizarTudoVisual();
    // Mesmo caminho das outras condicoes: socket avisa ficha e token.
    if (!opcoes.semSocket && state._id && window.socket?.connected) {
        window.socket.emit('character:condition_toggle', {
            characterId: String(state._id),
            condition: 'exhaustion',
            active: state.exhaustionLevel > 0,
            exhaustionLevel: state.exhaustionLevel
        }, (result) => {
            if (result && !result.ok && typeof exibirAvisoTemporario === 'function') {
                exibirAvisoTemporario('Exaustão salva na ficha, mas não sincronizou com o grid.');
            }
        });
    }
    if (!opcoes.semSalvar && typeof saveStateToServer === 'function') saveStateToServer();
}
window.definirNivelExaustao = definirNivelExaustao;

function renderizarCondicoesFicha() {
    const container = document.getElementById('conditions-list');
    if (!container || typeof state === 'undefined') return;

    const activeConditions = new Set(Array.isArray(state.conditions) ? state.conditions : []);
    const canEdit = !!state._id && !!localStorage.getItem('authToken') && !!window.socket?.connected;
    const nivelExaustao = nivelExaustaoAtual();
    container.innerHTML = CONDICOES_FICHA.map(([id, label]) => {
        const active = id === 'exhaustion' ? nivelExaustao > 0 : activeConditions.has(id);
        const texto = id === 'exhaustion' && nivelExaustao > 0 ? `${label} ${nivelExaustao}` : label;
        return `<button type="button" class="condition-chip${active ? ' is-active' : ''}" data-condition="${id}" aria-pressed="${active}" ${canEdit ? '' : 'disabled'}>${texto}</button>`;
    }).join('') + `
        <div class="exhaustion-level" data-level="${nivelExaustao}" role="group" aria-label="Nível de exaustão">
            <span>Exaustão</span>
            <button type="button" data-exhaustion-delta="-1" aria-label="Diminuir exaustão" ${nivelExaustao <= 0 ? 'disabled' : ''}>−</button>
            <strong>${nivelExaustao}</strong>
            <button type="button" data-exhaustion-delta="1" aria-label="Aumentar exaustão" ${nivelExaustao >= 6 ? 'disabled' : ''}>+</button>
            ${nivelExaustao > 0 ? `<span class="exhaustion-effects">${EFEITOS_EXAUSTAO.slice(1, nivelExaustao + 1).join('; ')}</span>` : ''}
        </div>`;
    container.querySelectorAll('[data-exhaustion-delta]').forEach(btn => {
        btn.onclick = () => definirNivelExaustao(nivelExaustaoAtual() + parseInt(btn.dataset.exhaustionDelta, 10));
    });
}

document.addEventListener('contextmenu', (event) => {
    const button = event.target.closest('#conditions-list [data-condition]');
    if (!button) return;

    event.preventDefault();
    const condition = CONDICOES_FICHA.find(([id]) => id === button.dataset.condition);
    if (condition && typeof exibirAvisoTemporario === 'function') {
        exibirAvisoTemporario(`${condition[1]}: ${condition[2]}`);
    }
});

document.addEventListener('click', (event) => {
    const button = event.target.closest('#conditions-list [data-condition]');
    if (!button || button.disabled || typeof state === 'undefined' || !state._id) return;

    const condition = button.dataset.condition;
    if (condition === 'exhaustion') {
        definirNivelExaustao(Math.min(6, nivelExaustaoAtual() + 1));
        return;
    }
    const conditions = new Set(Array.isArray(state.conditions) ? state.conditions : []);
    const active = !conditions.has(condition);
    if (active) conditions.add(condition);
    else conditions.delete(condition);

    state.conditions = [...conditions];
    // Incapacitado, inconsciente, paralisado, atordoado ou petrificado
    // encerra a concentracao na hora.
    if (active && ['incapacitated', 'unconscious', 'paralyzed', 'stunned', 'petrified'].includes(condition) &&
        typeof window.encerrarConcentracao === 'function') {
        window.encerrarConcentracao('condição que incapacita');
    }
    if (condition === 'concentrating' && !active) state.concentracaoMagia = null;
    renderizarCondicoesFicha();
    if (typeof atualizarDeslocamento === 'function') atualizarDeslocamento();
    window.socket.emit('character:condition_toggle', {
        characterId: String(state._id),
        condition,
        active
    }, (result) => {
        if (!result || !result.ok) {
            if (active) conditions.delete(condition);
            else conditions.add(condition);
            state.conditions = [...conditions];
            renderizarCondicoesFicha();
            if (typeof atualizarDeslocamento === 'function') atualizarDeslocamento();
            if (typeof exibirAvisoTemporario === 'function') {
                exibirAvisoTemporario('Não foi possível sincronizar a condição. Verifique sua sessão.');
            }
            return;
        }
        if (result.planarAllySyncFailed && typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario('Condição salva na ficha, mas o grid ainda não foi atualizado.');
        }
    });
});

window.addEventListener('sheet-updated', renderizarCondicoesFicha);
window.addEventListener('conditions-updated', renderizarCondicoesFicha);
renderizarCondicoesFicha();

// ======================================
// 3. Sistema de Multi-Select (Dropdowns)
// ======================================
// ... (Código do Multi-Select permanece igual para economizar espaço se necessário, 
// mas vou manter aqui para garantir integridade do arquivo)

function renderMultiSelect(elementId, optionsList, currentSelection, stateKey) {
    const container = document.getElementById(elementId);
    if (!container) return;

    if (!Array.isArray(currentSelection)) currentSelection = [];
    if (['fraquezasList', 'resistenciasList', 'imunidadesList'].includes(stateKey)) {
        const nomesCanonicos = { fogo: 'Ígneo', 'trovão': 'Trovejante' };
        currentSelection = currentSelection.map(tipo =>
            nomesCanonicos[String(tipo).toLocaleLowerCase('pt-BR')] || tipo
        );
        state[stateKey] = currentSelection;
    }

    const updateDisplay = () => {
        const display = container.querySelector('.multi-select-display');
        if (display) {
            display.textContent = state[stateKey].length > 0 ? state[stateKey].join(', ') : 'Selecionar...';
        }
    };

    let display = container.querySelector('.multi-select-display');
    
    if (!display) {
        container.innerHTML = `
            <div class="multi-select-box" tabindex="0">
                <div class="multi-select-display">Selecionar...</div>
                <div class="multi-select-options" style="display:none;">
                    <div class="options-list-container"></div>
                    <div class="extra-option-container" style="padding: 8px; border-top: 1px solid #333; margin-top: 5px; background: #1a1a1a;">
                        <input type="text" placeholder="+ Add Outro (Enter)" class="extra-input" style="width: 100%; background: #000; border: 1px solid #444; color: #fff; padding: 6px; border-radius: 4px; font-size: 12px;">
                    </div>
                </div>
            </div>
        `;
        
        display = container.querySelector('.multi-select-display');
        const box = container.querySelector('.multi-select-box');
        const optsContainer = container.querySelector('.multi-select-options');
        const listContainer = container.querySelector('.options-list-container');
        const extraInput = container.querySelector('.extra-input');

        box.addEventListener('click', (e) => {
            if (optsContainer.contains(e.target)) return;
            const isVisible = optsContainer.style.display === 'block';
            document.querySelectorAll('.multi-select-options').forEach(el => el.style.display = 'none'); 
            
            if (!isVisible) {
                optsContainer.style.display = 'block';
                renderCheckboxes(listContainer, optionsList, state[stateKey], stateKey, display);
            } else {
                optsContainer.style.display = 'none';
            }
        });

        document.addEventListener('click', (e) => {
            if (!container.contains(e.target)) {
                optsContainer.style.display = 'none';
            }
        });

        extraInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const val = extraInput.value.trim();
                if (val && !state[stateKey].includes(val)) {
                    state[stateKey].push(val);
                    saveStateToServer();
                    updateDisplay();
                    renderCheckboxes(listContainer, optionsList, state[stateKey], stateKey, display);
                    extraInput.value = ''; 
                    extraInput.focus();
                }
            }
        });

        renderCheckboxes(listContainer, optionsList, state[stateKey], stateKey, display);
    } else {
        updateDisplay();
        const optsContainer = container.querySelector('.multi-select-options');
        if (optsContainer.style.display === 'block') {
            const listContainer = container.querySelector('.options-list-container');
            renderCheckboxes(listContainer, optionsList, state[stateKey], stateKey, display);
        }
    }
}

function renderCheckboxes(container, defaultOptions, currentSelection, stateKey, displayElement) {
    if (!Array.isArray(currentSelection)) currentSelection = [];
    const menuSelection = stateKey === 'idiomasList'
        ? currentSelection.filter(opt => opt !== 'Comum')
        : currentSelection;
    const allItems = [...new Set([...defaultOptions, ...menuSelection])].sort();

    container.innerHTML = allItems.map(opt => {
        const isChecked = menuSelection.includes(opt);
        const isCustom = !defaultOptions.includes(opt);
        const styleColor = isCustom ? '#e0aaff' : '#fff';
        
        return `
            <label style="display:flex; align-items:center; padding: 4px 8px; cursor:pointer; user-select: none;">
                <input type="checkbox" value="${opt}" ${isChecked ? 'checked' : ''} style="margin-right: 8px;">
                <span style="color:${styleColor}; font-size:13px;">${opt}</span>
            </label>
        `;
    }).join('');

    const inputs = container.querySelectorAll('input[type="checkbox"]');
    inputs.forEach(input => {
        input.addEventListener('change', () => {
            const val = input.value;
            if (input.checked) {
                if (!state[stateKey].includes(val)) state[stateKey].push(val);
            } else {
                state[stateKey] = state[stateKey].filter(item => item !== val);
            }
            if (displayElement) {
                displayElement.textContent = state[stateKey].length > 0 ? state[stateKey].join(', ') : 'Selecionar...';
            }
            saveStateToServer();
        });
    });
}

// ======================================
// 4. Lógica do Hexagrama e Atributos
// ======================================

if (hexOverlay) {
    hexOverlay.onclick = () => {
        if (editMode) toggleEditMode();
        mostrandoAtributos = !mostrandoAtributos;
        hexOverlay.src = mostrandoAtributos ? 'img/imagem-no-site/atributos.png' : 'img/imagem-no-site/modificador.png';
        numerosHex.forEach(n => {
            const val = n.dataset.attrValue;
            n.textContent = mostrandoAtributos ? val : formatMod(calcularModificador(val));
        });
    };
}

const btnEditarHex = document.querySelector('.editar-hex');
if (btnEditarHex) {
    btnEditarHex.onclick = () => {
        if (!mostrandoAtributos) {
            mostrandoAtributos = true;
            hexOverlay.src = 'img/imagem-no-site/atributos.png';
            numerosHex.forEach(n => n.textContent = n.dataset.attrValue);
        }
        toggleEditMode();
    };
}

function toggleEditMode() {
    editMode = !editMode;
    numerosHex.forEach(n => {
        n.setAttribute('contenteditable', editMode);
        if (!editMode) {
            const id = n.classList[1];
            const bruto = parseInt(n.textContent, 10);
            const val = Number.isNaN(bruto) ? 10 : bruto;
            state.atributos[id] = val;
            n.dataset.attrValue = val;
        }
    });
    if (!editMode) {
        saveStateToServer();
        window.dispatchEvent(new CustomEvent('sheet-updated'));
    }
}

function calcularModificador(n) { return Math.floor((parseInt(n, 10) - 10) / 2); }
function formatMod(m) { return m >= 0 ? `+${m}` : m; }

// ======================================
// 5. Classes e Dados de Vida
// ======================================

window.tornarPainelArrastavel = function(elemento) {
    const header = elemento.querySelector('.painel-header');
    if (!header) return;
    let isDragging = false;
    let startX, startY, startLeft, startTop;

    const onMouseDown = (e) => {
        if (e.target.tagName === 'BUTTON') return; 
        e.preventDefault();
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        const style = window.getComputedStyle(elemento);
        startLeft = parseInt(style.left) || 0;
        startTop = parseInt(style.top) || 0;

        if (style.transform !== 'none') {
            const rect = elemento.getBoundingClientRect();
            elemento.style.transform = 'none';
            elemento.style.left = rect.left + 'px';
            elemento.style.top = rect.top + 'px';
            startLeft = rect.left;
            startTop = rect.top;
        }
        header.style.cursor = 'grabbing';
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    };

    const onMouseMove = (e) => {
        if (!isDragging) return;
        e.preventDefault();
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        elemento.style.left = `${startLeft + dx}px`;
        elemento.style.top = `${startTop + dy}px`;
    };

    const onMouseUp = () => {
        if (isDragging) {
            isDragging = false;
            header.style.cursor = 'move';
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        }
    };
    header.removeEventListener('mousedown', onMouseDown); 
    header.addEventListener('mousedown', onMouseDown);
};

const btnAbrirDV = document.getElementById('btn-abrir-dv');
if (btnAbrirDV) {
    btnAbrirDV.addEventListener('click', (e) => {
        const painel = document.getElementById('painelDadosVida');
        const lista = document.getElementById('listaDadosVida');
        renderizarPainelDadosVida(lista);
        painel.style.display = 'block';
        if (!painel.style.left) {
            const rect = e.currentTarget.getBoundingClientRect();
            let leftPos = rect.left;
            if (leftPos + 300 > window.innerWidth) leftPos = window.innerWidth - 310;
            painel.style.left = `${leftPos}px`;
            painel.style.top = `${rect.bottom + 10}px`;
        }
        tornarPainelArrastavel(painel);
    });
}

function renderizarPainelDadosVida(container) {
    container.innerHTML = '';
    if (typeof syncOrdemClasses === 'function') syncOrdemClasses();
    const ordem = state.ordemClasses || Object.keys(state.niveisClasses);
    let totalClasses = 0;

    ordem.forEach(key => {
        const nivel = parseInt(state.niveisClasses[key]) || 0;
        if (nivel <= 0) return;
        totalClasses++;
        const classeRef = classesPadrao.find(c => c.key === key);
        if (!classeRef) return;
        const gastos = state.dadosVidaGastos[key] || 0;
        const restantes = Math.max(0, nivel - gastos);
        const dadoTipo = classeRef.dado;
        const div = document.createElement('div');
        div.className = 'item-dv';
        const emDescansoCurto = state.descansoCurtoAtivo === true;
        const disabledAttr = restantes <= 0 || !emDescansoCurto ? 'disabled' : '';
        const textoBotao = restantes <= 0 ? 'Esgotado' : (emDescansoCurto ? `Rolar ${dadoTipo}` : 'Descanso curto');
        div.innerHTML = `
            <div class="dv-info">
                <span class="dv-class-name">${classeRef.nome}</span>
                <span class="dv-count">Disponível: <strong style="color:${restantes > 0 ? '#fff' : '#d32f2f'}">${restantes}</strong> / ${nivel}</span>
            </div>
            <button class="btn-rolar-dv" ${disabledAttr} onclick="usarDadoVida('${key}', '${dadoTipo}')">
                <img src="img/imagem-no-site/dado.png" alt="" style="width:14px;"> ${textoBotao}
            </button>
        `;
        container.appendChild(div);
    });

    if (totalClasses === 0) {
        container.innerHTML = '<div style="color:#888; text-align:center; padding:10px;">Nenhuma classe definida.</div>';
    }
    
    const divReset = document.createElement('div');
    divReset.style.marginTop = '10px';
    divReset.style.paddingTop = '10px';
    divReset.style.borderTop = '1px solid #333';
    divReset.innerHTML = `
        <div class="rest-buttons" style="display:flex; gap:8px;">
            <button type="button" onclick="realizarDescansoCurto()" style="flex:1; background:#111; color:#aaa; border:1px solid #444; padding:8px; border-radius:4px; cursor:pointer; font-size:12px;">
                ${state.descansoCurtoAtivo ? 'Concluir Descanso Curto' : 'Descanso Curto'}
            </button>
            <button type="button" onclick="realizarDescansoLongo()" style="flex:1; background:#111; color:#aaa; border:1px solid #444; padding:8px; border-radius:4px; cursor:pointer; font-size:12px;">
                Descanso Longo
            </button>
        </div>
        <div style="color:#777; font-size:11px; margin-top:6px;">${state.descansoCurtoAtivo ? 'Descanso curto em andamento: gaste dados de vida pelos botões acima e conclua quando terminar.' : 'Dados de vida só se gastam durante o descanso curto.'}</div>
    `;
    container.appendChild(divReset);
}

window.usarDadoVida = function(classKey, dadoTipo) {
    // Dado de vida so durante o descanso curto.
    if (state.descansoCurtoAtivo !== true) {
        if (typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario('Dados de vida só se gastam durante o descanso curto. Comece o descanso curto primeiro.');
        }
        return;
    }
    const nivel = parseInt(state.niveisClasses[classKey]) || 0;
    const gastos = state.dadosVidaGastos[classKey] || 0;
    if (gastos >= nivel) return;

    const vidaAtual = parseInt(state.vidaAtual) || 0;
    atualizarVidaCalculada();
    const vidaMax = state.vidaTotalCalculada || 100;
    // Sem curar nao gasta: vida cheia nao consome dado.
    if (vidaAtual >= vidaMax) {
        if (typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario('Vida já está cheia: o dado de vida não foi gasto.');
        }
        return;
    }
    const nomeClasse = classesPadrao.find(c => c.key === classKey)?.nome || classKey;
    if (!confirm(`Gastar 1 dado de vida de ${nomeClasse} (${dadoTipo} + CON) para se curar no descanso curto? Restam ${nivel - gastos}.`)) return;

    const faces = parseInt(dadoTipo.replace('d', ''));
    const resultadoDado = Math.floor(Math.random() * faces) + 1;
    const conScore = state.atributos?.n1 ?? 10;
    const modCon = Math.floor((parseInt(conScore) - 10) / 2);
    const curaTotal = Math.max(0, resultadoDado + modCon);
    const novaVida = Math.min(vidaMax, vidaAtual + curaTotal);
    // Rolagem que nao cura nada tambem nao gasta o dado.
    if (novaVida <= vidaAtual) {
        if (typeof exibirAvisoTemporario === 'function') {
            exibirAvisoTemporario(`Rolou ${resultadoDado} + ${modCon} = ${curaTotal} de cura: nada curou, o dado de vida não foi gasto.`);
        }
        return;
    }

    if (window.dsSaveTimer) { clearTimeout(window.dsSaveTimer); window.dsSaveTimer = null; }
    ativarBloqueioUI();

    state.vidaAtual = novaVida;
    state.dadosVidaGastos[classKey] = gastos + 1;
    // Curar a partir de 0 limpa as bolinhas de morte e o inconsciente.
    if (vidaAtual <= 0 && novaVida > 0) {
        state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
        if (Array.isArray(state.conditions) && state.conditions.includes('unconscious')) {
            state.conditions = state.conditions.filter(id => id !== 'unconscious');
            renderizarCondicoesFicha();
            if (state._id && window.socket?.connected) {
                window.socket.emit('character:condition_toggle', {
                    characterId: String(state._id),
                    condition: 'unconscious',
                    active: false
                });
            }
        }
        if (typeof atualizarBolinhasVisualmente === 'function') atualizarBolinhasVisualmente(true);
    }
    registrarInteracaoLocal();

    saveStateToServer();
    atualizarTudoVisual();
    const container = document.getElementById('listaDadosVida');
    if(container) renderizarPainelDadosVida(container);

    if (typeof showCombatResults === 'function') {
        const resultadoObj = {
            total: curaTotal,
            text: curaTotal.toString(),
            detail: `${resultadoDado} (d${faces}) + ${modCon} (CON)`,
            isCrit: resultadoDado === faces,
            isFumble: resultadoDado === 1,
            label: "CURA"
        };
        showCombatResults(`Cura (${nomeClasse})`, null, resultadoObj);
    } else {
        alert(`Rolou ${resultadoDado} + ${modCon} = ${curaTotal} de cura.`);
    }
};

function recuperarDadosDeVidaDescansoLongo() {
    const ordem = state.ordemClasses || Object.keys(state.niveisClasses || {});
    const nivelTotal = ordem.reduce((acc, key) => acc + (parseInt(state.niveisClasses[key]) || 0), 0);
    let recuperar = Math.max(1, Math.floor(nivelTotal / 2));
    let recuperados = 0;
    ordem.forEach(key => {
        if (recuperar <= 0) return;
        const gastos = parseInt(state.dadosVidaGastos[key]) || 0;
        const volta = Math.min(gastos, recuperar);
        if (volta > 0) {
            state.dadosVidaGastos[key] = gastos - volta;
            recuperar -= volta;
            recuperados += volta;
        }
    });
    return recuperados;
}

window.realizarDescansoCurto = function() {
    const concluindo = state.descansoCurtoAtivo === true;
    if (!concluindo && (parseInt(state.descansosCurtosDesdeLongo, 10) || 0) > 0) {
        // Trava contra farm de pacto e recursos: repetir descanso
        // curto desde o ultimo longo pede confirmacao consciente.
        if (!confirm('Já houve descanso curto desde o último descanso longo.\n\n' +
            'Começar outro só vale se passou pelo menos 1 hora de descanso no jogo. Continuar?')) return;
    }
    if (window.dsSaveTimer) { clearTimeout(window.dsSaveTimer); window.dsSaveTimer = null; }
    ativarBloqueioUI();
    state.descansoCurtoAtivo = !concluindo;
    // Pacto e recursos voltam ao concluir, nao ao comecar: ligar e
    // desligar o descanso nao recupera nada.
    const linhas = concluindo && typeof window.aplicarDescansoRecursos === 'function'
        ? window.aplicarDescansoRecursos('curto')
        : [];
    if (concluindo) {
        state.descansosCurtosDesdeLongo =
            (parseInt(state.descansosCurtosDesdeLongo, 10) || 0) + 1;
    }
    registrarInteracaoLocal();
    saveStateToServer();
    atualizarTudoVisual();
    const container = document.getElementById('listaDadosVida');
    if (container) renderizarPainelDadosVida(container);
    if (typeof renderActiveTab === 'function') renderActiveTab();
    if (typeof exibirAvisoTemporario === 'function') {
        exibirAvisoTemporario(concluindo
            ? 'Descanso curto concluído.' + (linhas.length ? '<br>' + linhas.join('<br>') : '')
            : 'Descanso curto iniciado. Gaste dados de vida pelos botões e conclua quando terminar: pacto e recursos voltam na conclusão.');
    }
};

window.realizarDescansoLongo = function() {
    const nivelExaustao = nivelExaustaoAtual();
    const mortoPorExaustao = nivelExaustao >= 6;
    const estresseAtual = Math.max(0, parseInt(state.sanidade?.estresse, 10) || 0);
    const resumo = mortoPorExaustao ? [
        'Exaustão 6 é morte: o descanso não ressuscita nem reduz a exaustão',
        'Recursos e dados de vida são restaurados mesmo assim'
    ] : [
        'Vida restaurada por completo',
        'Metade dos dados de vida recuperada (mínimo 1)',
        'Espaços de magia, pacto, Ki e recursos restaurados',
        'Vida temporária e dano necrótico zerados',
        'Concentração encerrada',
        estresseAtual > 0 ? `Estresse reduzido pela metade (${estresseAtual} para ${Math.floor(estresseAtual / 2)})` : 'Sem estresse para recuperar',
        nivelExaustao > 0 ? `Exaustão reduzida de ${nivelExaustao} para ${nivelExaustao - 1}` : 'Sem exaustão para reduzir'
    ];
    if (!confirm('Realizar descanso longo?\n\n' + resumo.join('\n'))) return;

    if (window.dsSaveTimer) { clearTimeout(window.dsSaveTimer); window.dsSaveTimer = null; }
    ativarBloqueioUI();
    state.descansoCurtoAtivo = false;

    state.descansosCurtosDesdeLongo = 0;
    state.vidaTempAtual = 0;
    state.danoNecroAtual = 0;
    // Exaustao reduz antes de encher a vida: com exaustao 4 caindo
    // para 3, o descanso restaura a vida cheia do maximo novo.
    if (nivelExaustao > 0 && nivelExaustao < 6) {
        definirNivelExaustao(nivelExaustao - 1, { semSalvar: true });
    }
    atualizarVidaCalculada();
    if (!mortoPorExaustao) {
        state.vidaAtual = state.vidaTotalCalculada;
        state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
        if (state.sanidade) state.sanidade.estresse = Math.floor(estresseAtual / 2);
    }
    // Descanso longo encerra a concentracao, na ficha e no grid.
    state.concentracaoMagia = null;
    if (Array.isArray(state.conditions) && state.conditions.includes('concentrating')) {
        state.conditions = state.conditions.filter(id => id !== 'concentrating');
        renderizarCondicoesFicha();
        if (state._id && window.socket?.connected) {
            window.socket.emit('character:condition_toggle', {
                characterId: String(state._id),
                condition: 'concentrating',
                active: false
            });
        }
    }
    const dadosRecuperados = recuperarDadosDeVidaDescansoLongo();
    const linhas = typeof window.aplicarDescansoRecursos === 'function'
        ? window.aplicarDescansoRecursos('longo')
        : [];
    registrarInteracaoLocal();
    saveStateToServer();
    atualizarTudoVisual();
    const container = document.getElementById('listaDadosVida');
    if (container) renderizarPainelDadosVida(container);
    if (typeof renderActiveTab === 'function') renderActiveTab();
    if (typeof exibirAvisoTemporario === 'function') {
        exibirAvisoTemporario(
            (mortoPorExaustao ? 'Descanso longo concluído, mas exaustão 6 é morte e não foi revertida.<br>' : 'Descanso longo concluído.<br>') +
            `Dados de vida recuperados: ${dadosRecuperados}.` +
            (linhas.length ? '<br>' + linhas.join('<br>') : '')
        );
    }
};

const elClasseFocus = document.getElementById('classeFocus');
const painelClasses = document.getElementById('painelClasses');

window.abrirPainelClasses = function(elementoAlvo) {
    const painelClasses = document.getElementById('painelClasses');
    const lista = document.getElementById('listaClasses');
    if (!painelClasses || !lista) return;

    lista.innerHTML = '';
    classesPadrao.forEach(c => {
        const nivel = state.niveisClasses[c.key] || 0;
        const div = document.createElement('div');
        div.className = 'item-classe';
        div.innerHTML = `
            <span>${c.nome}</span>
            <input type="number" min="0" value="${nivel}" onchange="salvarNivelClasse('${c.key}', this.value)">
        `;
        lista.appendChild(div);
    });

    painelClasses.style.display = 'block';
    if (elementoAlvo) {
        const rect = elementoAlvo.getBoundingClientRect();
        let leftPos = rect.left;
        if (leftPos + 300 > window.innerWidth) leftPos = window.innerWidth - 310;
        painelClasses.style.left = `${leftPos}px`;
        painelClasses.style.top = `${rect.bottom + 5}px`;
        painelClasses.style.transform = 'none';
    } else {
        painelClasses.style.left = '50%';
        painelClasses.style.top = '50%';
        painelClasses.style.transform = 'translate(-50%, -50%)';
    }
    tornarPainelArrastavel(painelClasses);
};

if (elClasseFocus && painelClasses) {
    elClasseFocus.onclick = (e) => {
        window.abrirPainelClasses(e.currentTarget);
    };
}

const btnFecharPainel = document.getElementById('fecharPainel');
if (btnFecharPainel) btnFecharPainel.onclick = () => document.getElementById('painelClasses').style.display = 'none';

window.salvarNivelClasse = (key, val) => {
    if (!state.niveisClasses) state.niveisClasses = {};
    const nivelAnterior = Math.max(0, parseInt(state.niveisClasses[key], 10) || 0);
    const nivelNumerico = Math.max(0, parseInt(val, 10) || 0);
    const classeRef = classesPadrao.find(c => c.key === key);

    if (nivelNumerico < nivelAnterior) {
        const nomeClasse = classeRef?.nome || key;
        const concedidas = (state.abilities || []).filter(a =>
            String(a.class || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase() === key &&
            (nivelNumerico === 0 || (parseInt(a.level, 10) || 0) > nivelNumerico));
        const aviso = `Diminuir ${nomeClasse} de ${nivelAnterior} para ${nivelNumerico}?\n\n` +
            (concedidas.length
                ? `${concedidas.length} habilidade(s) concedida(s) acima do novo nível serão removidas. `
                : 'Nenhuma habilidade concedida acima do novo nível foi encontrada. ') +
            'Proficiências e salvaguardas já concedidas ficam para ajuste manual.\n\n' +
            'OK: diminuir e remover. Cancelar: manter o nível.';
        if (!confirm(aviso)) {
            if (typeof window.abrirPainelClasses === 'function') window.abrirPainelClasses();
            return;
        }
        concedidas.forEach(ability => {
            if (typeof removeTalentAttributeBonus === 'function') removeTalentAttributeBonus(ability);
        });
        const idsRemover = new Set(concedidas.map(a => String(a.id)));
        state.abilities = (state.abilities || []).filter(a => !idsRemover.has(String(a.id)));
        if (nivelNumerico === 0 && state.subclasses) delete state.subclasses[key];
    }

    state.niveisClasses[key] = nivelNumerico;
    if (!state.vidaDadosSalvos) state.vidaDadosSalvos = {};
    if (!state.ordemClasses) state.ordemClasses = [];
    if (nivelNumerico > 0 && !state.ordemClasses.includes(key)) state.ordemClasses.push(key);
    if (typeof syncOrdemClasses === 'function') syncOrdemClasses();

    // Subir de nivel cria o dado de vida (media, ou maximo no 1o nivel do personagem).
    if (classeRef && nivelNumerico > nivelAnterior) {
        const faces = parseInt(classeRef.dado.replace('d', ''), 10);
        const primeiraClasse = (state.ordemClasses || [])[0] === key;
        for (let i = nivelAnterior + 1; i <= nivelNumerico; i++) {
            const chaveDado = `${key}:${i}`;
            if (!state.vidaDadosSalvos[chaveDado]) {
                state.vidaDadosSalvos[chaveDado] = (primeiraClasse && i === 1) ? faces : Math.floor(faces / 2) + 1;
            }
        }
    }

    Object.keys(state.vidaDadosSalvos).forEach(k => {
        const [classeChave, nivelChave] = k.split(':');
        if (nivelChave !== undefined) {
            const nivelDaClasse = parseInt(state.niveisClasses[classeChave], 10) || 0;
            if ((parseInt(nivelChave, 10) || 0) > nivelDaClasse) delete state.vidaDadosSalvos[k];
        }
    });
    if (state.dadosVidaGastos && (parseInt(state.dadosVidaGastos[key], 10) || 0) > nivelNumerico) {
        state.dadosVidaGastos[key] = nivelNumerico;
    }

    saveStateToServer();
    atualizarTudoVisual();

    const containerVida = document.querySelector('.classes-lista-container');
    if (containerVida && containerVida.style.display === 'block') {
        renderizarDadosVida();
    }
    setTimeout(() => {
        window.dispatchEvent(new CustomEvent('sheet-updated'));
        if (typeof atualizarTextoClassesHeader === 'function') atualizarTextoClassesHeader();
    }, 10);
};

const btnVida = document.getElementById('btnVida');
if (btnVida) {
    btnVida.onclick = () => {
        const container = document.querySelector('.classes-lista-container');
        container.style.display = container.style.display === 'none' ? 'block' : 'none';
        renderizarDadosVida();
    };
}

function migrarChavesDadosVida() {
    if (!state.vidaDadosSalvos) state.vidaDadosSalvos = {};
    const temNova = Object.keys(state.vidaDadosSalvos).some(k => k.includes(':'));
    const temAntiga = Object.keys(state.vidaDadosSalvos).some(k => /^v\d+$/.test(k));
    if (temNova || !temAntiga) return;
    if (typeof syncOrdemClasses === 'function') syncOrdemClasses();
    const ordem = state.ordemClasses || Object.keys(state.niveisClasses || {});
    let counter = 1;
    ordem.forEach(key => {
        const nivel = parseInt(state.niveisClasses[key]) || 0;
        for (let i = 1; i <= nivel; i++) {
            const antiga = `v${counter}`;
            if (state.vidaDadosSalvos[antiga] !== undefined) {
                state.vidaDadosSalvos[`${key}:${i}`] = state.vidaDadosSalvos[antiga];
            }
            counter++;
        }
    });
    Object.keys(state.vidaDadosSalvos).forEach(k => {
        if (/^v\d+$/.test(k)) delete state.vidaDadosSalvos[k];
    });
}
window.migrarChavesDadosVida = migrarChavesDadosVida;

function renderizarDadosVida() {
    migrarChavesDadosVida();
    const lista = document.getElementById('classesLista');
    if (!lista) return;
    lista.innerHTML = '';
    
    if (typeof syncOrdemClasses === 'function') syncOrdemClasses();
    else if (state.niveisClasses && !state.ordemClasses) state.ordemClasses = Object.keys(state.niveisClasses);

    let counter = 1;
    state.ordemClasses.forEach(key => {
        const nivel = parseInt(state.niveisClasses[key]) || 0;
        const classeRef = classesPadrao.find(c => c.key === key);
        if (!classeRef || nivel <= 0) return;

        for (let i = 1; i <= nivel; i++) {
            const vidId = `${key}:${i}`;
            const faces = parseInt(classeRef.dado.replace('d', ''));
            if (counter === 1 && (!state.vidaDadosSalvos[vidId])) state.vidaDadosSalvos[vidId] = faces;

            const valorSalvo = state.vidaDadosSalvos[vidId] || 0;
            const opcoes = DADOS_VALORES[classeRef.dado] || [];

            const li = document.createElement('li');
            li.style.cssText = "display: flex; align-items: center; gap: 10px; padding: 4px 0;";
            li.innerHTML = `
                <span style="min-width:90px; font-size:12px; font-weight:bold;">${classeRef.nome}</span>
                <img src="img/imagem-no-site/dado.png" alt="Rolar dado de vida" style="width:18px; cursor:pointer" onclick="rolarDadoVida('${vidId}', '${classeRef.dado}')">
                <select onchange="salvarDadoVida('${vidId}', this.value)" style="background:#000; color:#fff; border:1px solid #9c27b0; border-radius:4px; font-size:12px; width:50px;">
                    <option value="0" ${valorSalvo == 0 ? 'selected' : ''}>-</option>
                    ${opcoes.map(n => `<option value="${n}" ${valorSalvo == n ? 'selected' : ''}>${n}</option>`).join('')}
                </select>
                ${counter === 1 ? '<span style="color:#9c27b0; font-size:10px; font-weight:bold;">MÁX</span>' : ''}
            `;
            lista.appendChild(li);
            counter++;
        }
    });
    atualizarVidaCalculada();
}

window.rolarDadoVida = (id, dado) => {
    const faces = parseInt(dado.replace('d', ''));
    state.vidaDadosSalvos[id] = Math.floor(Math.random() * faces) + 1;
    registrarInteracaoLocal();
    renderizarDadosVida();
    atualizarTudoVisual();
    saveStateToServer();
};

window.salvarDadoVida = (id, val) => {
    state.vidaDadosSalvos[id] = parseInt(val) || 0;
    registrarInteracaoLocal();
    atualizarVidaCalculada();
    saveStateToServer();
};

function bonusVidaAnaoColina(nivelTotal) {
    // Campo estruturado da raca (hpBonusPerLevel) manda; sem ele,
    // vale a leitura atual do Anao da Colina pelo nome ou habilidade.
    const estruturado = Number(state.hpBonusPerLevelRaca ??
        (state.abilities || []).find(a => Number(a.hpBonusPerLevel) > 0)?.hpBonusPerLevel);
    if (Number.isFinite(estruturado) && estruturado > 0) {
        return estruturado * nivelTotal;
    }
    const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const racaTexto = normalizar(`${state.raca || ''} ${state.subRaca || ''}`);
    const temTenacidade = (state.abilities || []).some(a => normalizar(a.title).includes('tenacidade ana'));
    return (racaTexto.includes('colina') || temTenacidade) ? nivelTotal : 0;
}

function atualizarVidaCalculada() {
    migrarChavesDadosVida();
    if (typeof syncOrdemClasses === 'function') syncOrdemClasses();
    const ordem = (state.ordemClasses && state.ordemClasses.length)
        ? state.ordemClasses
        : Object.keys(state.niveisClasses || {});
    let somaDados = 0;
    let primeiroDado = true;
    ordem.forEach(key => {
        const nivel = Math.max(0, parseInt(state.niveisClasses?.[key], 10) || 0);
        const classeRef = classesPadrao.find(c => c.key === key);
        const faces = classeRef ? parseInt(classeRef.dado.replace('d', ''), 10) : 8;
        for (let i = 1; i <= nivel; i++) {
            const salvo = parseInt(state.vidaDadosSalvos?.[`${key}:${i}`], 10) || 0;
            if (primeiroDado) somaDados += salvo > 0 ? salvo : faces;
            else somaDados += salvo > 0 ? salvo : Math.floor(faces / 2) + 1;
            primeiroDado = false;
        }
    });
    const conBruto = state.atributos?.n1;
    const conScore = conBruto === undefined || conBruto === null || conBruto === '' ? 10 : parseInt(conBruto, 10);
    const modCon = Math.floor(((Number.isNaN(conScore) ? 10 : conScore) - 10) / 2);
    const nivelTotal = Object.values(state.niveisClasses || {}).reduce((a, b) => a + (parseInt(b, 10) || 0), 0);
    const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const temResistente = (state.abilities || []).some(a =>
        normalizar(a.title).startsWith('resistente'));
    const temResilienciaDraconica = (state.abilities || []).some(a =>
        a.active && normalizar(a.title).includes('resiliencia draconica'));
    const nivelFeiticeiro = Math.max(0, parseInt(state.niveisClasses?.feiticeiro, 10) || 0);
    let vidaMax = somaDados + (modCon * nivelTotal) + bonusVidaAnaoColina(nivelTotal)
        + (temResistente ? nivelTotal * 2 : 0)
        + (temResilienciaDraconica ? nivelFeiticeiro : 0);
    if (nivelExaustaoAtual() >= 4) vidaMax = Math.floor(vidaMax / 2);
    // Dano necrotico reduz a vida maxima efetiva em todo lugar:
    // total exibido, teto da vida atual, cura e descanso usam este valor.
    const danoNecro = Math.max(0, parseInt(state.danoNecroAtual, 10) || 0);
    state.vidaMaximaSemNecro = Math.max(1, vidaMax);
    vidaMax = Math.max(1, vidaMax - danoNecro);
    state.vidaTotalCalculada = vidaMax;
    state.vidaAtual = Math.max(0, Math.min(vidaMax, parseInt(state.vidaAtual, 10) || 0));
    const elVidaTotal = document.getElementById('vida-total');
    if (elVidaTotal) {
        elVidaTotal.textContent = vidaMax;
        const motivosMax = [];
        if (nivelExaustaoAtual() >= 4) motivosMax.push('exaustão 4 ou mais: metade');
        if ((parseInt(state.danoNecroAtual, 10) || 0) > 0) {
            motivosMax.push(`dano necrótico: -${parseInt(state.danoNecroAtual, 10)} no máximo`);
        }
        elVidaTotal.title = motivosMax.length
            ? `Vida máxima efetiva ${vidaMax} de ${state.vidaMaximaSemNecro} (${motivosMax.join('; ')})`
            : '';
    }

    atualizarBarraUI('vida', state.vidaAtual, vidaMax);
    atualizarBarraUI('vida-temp', state.vidaTempAtual, 100);
    atualizarBarraUI('dano-necro', state.danoNecroAtual, 100);
}

// ======================================
// 6. Death Saves e Barras de UI (BLINDAGEM TOTAL)
// ======================================

// FUNÇÃO ROBUSTA PARA CLIQUE NAS BOLINHAS
window.toggleDeathSave = function(type, idx) {
    if (!state.deathSaves) state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
    
    // 1. ALTERA O VALOR
    let novoArray = [...(state.deathSaves[type] || [false, false, false])];
    novoArray[idx] = !novoArray[idx];
    state.deathSaves[type] = novoArray;

    // 2. REGISTRA NA MEMÓRIA LOCAL (Isso impede que o servidor desfaça)
    registrarInteracaoLocal();

    // 3. ATUALIZA VISUAL
    atualizarBolinhasVisualmente(true);
    ativarBloqueioUI(); // Liga o bloqueio rígido por precaução

    // 4. SALVA
    if (window.dsSaveTimer) clearTimeout(window.dsSaveTimer);
    window.dsSaveTimer = setTimeout(() => {
        if ((parseInt(state.vidaAtual) || 0) > 0) return; 
        saveStateToServer();
    }, 500);
};

// FUNÇÃO REVIVER
window.voltarVidaUm = function() {
    if (window.dsSaveTimer) { clearTimeout(window.dsSaveTimer); window.dsSaveTimer = null; }
    
    // 1. APLICA AS MUDANÇAS
    state.vidaAtual = 1;
    state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
    
    // 2. REGISTRA NA MEMÓRIA LOCAL (CRUCIAL: Isso força o valor 1 contra o eco de valor 0 do servidor)
    registrarInteracaoLocal();

    // 3. ATIVA O BLOQUEIO
    ativarBloqueioUI();
    
    // 4. ATUALIZA TELA E SALVA
    atualizarBarraUI('vida', 1, state.vidaTotalCalculada);
    saveStateToServer();
};

// ATUALIZADOR VISUAL
function atualizarBolinhasVisualmente(force = false) {
    if (window.uiLock && !force) return;

    if (!state.deathSaves) return;
    
    const sArr = Array.isArray(state.deathSaves.successes) ? state.deathSaves.successes : [false,false,false];
    const fArr = Array.isArray(state.deathSaves.failures) ? state.deathSaves.failures : [false,false,false];

    for(let i=0; i<3; i++) {
        const elS = document.getElementById(`btn-ds-s-${i}`);
        const elF = document.getElementById(`btn-ds-f-${i}`);

        if (elS) {
            elS.classList.remove('active');
            if (sArr[i]) elS.classList.add('active');
        }
        if (elF) {
            elF.classList.remove('active');
            if (fArr[i]) elF.classList.add('active');
        }
    }
}

function atualizarBarraUI(prefixo, atual, total) {
    if (prefixo !== 'vida') {
        const fill = document.getElementById(`${prefixo}-fill`);
        const texto = document.getElementById(`${prefixo}-atual`);
        if (fill && texto) {
            const valAtual = parseInt(atual) || 0;
            const valTotal = parseInt(total) || 1;
            fill.style.width = Math.min(100, (valAtual / valTotal) * 100) + "%";
            texto.textContent = valAtual;
        }
        return;
    }

    const valAtual = parseInt(atual) || 0;
    const valTotal = parseInt(total) || 1;
    
    const containerBarra = document.querySelector('.vida-bar'); 
    let containerDS = document.getElementById('death-saves-ui'); 

    if (!containerDS && containerBarra) {
        containerDS = document.createElement('div');
        containerDS.id = 'death-saves-ui';
        containerDS.className = 'death-saves-container';
        containerDS.innerHTML = `
            <div class="ds-content">
                <div class="ds-row success-row">
                    <span class="ds-label">Sucesso</span>
                    <div class="ds-group">
                        <div class="ds-circle success" id="btn-ds-s-0" onclick="toggleDeathSave('successes', 0)"></div>
                        <div class="ds-circle success" id="btn-ds-s-1" onclick="toggleDeathSave('successes', 1)"></div>
                        <div class="ds-circle success" id="btn-ds-s-2" onclick="toggleDeathSave('successes', 2)"></div>
                    </div>
                </div>
                <div class="ds-row failure-row">
                    <span class="ds-label">Falha</span>
                    <div class="ds-group">
                        <div class="ds-circle failure" id="btn-ds-f-0" onclick="toggleDeathSave('failures', 0)"></div>
                        <div class="ds-circle failure" id="btn-ds-f-1" onclick="toggleDeathSave('failures', 1)"></div>
                        <div class="ds-circle failure" id="btn-ds-f-2" onclick="toggleDeathSave('failures', 2)"></div>
                    </div>
                </div>
            </div>
            <button class="btn-reviver" onclick="voltarVidaUm()">
                <img src="img/imagem-no-site/coracao.png" alt=""> LEVANTAR (1 PV)
            </button>
        `;
        containerBarra.parentNode.insertBefore(containerDS, containerBarra.nextSibling);
    }

    // LÓGICA DE EXIBIÇÃO: VIDA VS MORTE
    if (valAtual <= 0) {
        if (containerBarra) containerBarra.style.display = 'none';
        if (containerDS) {
            containerDS.style.display = 'flex';
            atualizarBolinhasVisualmente(); 
        }
    } else {
        if (containerBarra) containerBarra.style.display = 'block';
        if (containerDS) containerDS.style.display = 'none';

        const fill = document.getElementById(`vida-fill`);
        const texto = document.getElementById(`vida-atual`);
        if (fill && texto) {
            fill.style.width = Math.min(100, (valAtual / valTotal) * 100) + "%";
            texto.textContent = valAtual;
        }
    }
}

// ======================================
// 7. Funções de Atualização Visual e Cálculos
// ======================================

function sentidosDaFicha() {
    const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const sentidos = Array.isArray(state.sentidos) ? [...state.sentidos] : [];
    const rotulos = {
        darkvision: 'Visão no escuro', 'visao no escuro': 'Visão no escuro',
        blindsight: 'Percepção às cegas', 'percepcao as cegas': 'Percepção às cegas',
        tremorsense: 'Sentido sísmico', 'sentido sismico': 'Sentido sísmico',
        truesight: 'Visão verdadeira', 'visao verdadeira': 'Visão verdadeira'
    };
    const adicionar = (chave, valor) => {
        const base = rotulos[normalizar(chave).trim()];
        if (!base) return;
        const alcance = parseInt(String(valor ?? '').match(/\d+/)?.[0], 10) || 0;
        const rotulo = alcance ? `${base} ${alcance}m` : base;
        const idx = sentidos.findIndex(item => item.startsWith(base));
        if (idx < 0) sentidos.push(rotulo);
        else {
            const atual = parseInt(sentidos[idx].match(/(\d+)m/)?.[1], 10) || 0;
            if (alcance > atual) sentidos[idx] = rotulo;
        }
    };
    (state.abilities || []).forEach(a => {
        // Estruturado primeiro: senses.darkvision e afins.
        if (a.darkvision !== undefined) adicionar('darkvision', a.darkvision);
        if (Array.isArray(a.senses)) {
            a.senses.forEach(item => {
                if (typeof item === 'string') {
                    const m = item.match(/^(.+?)(?:\s+(\d+)\s*m?)?$/);
                    adicionar(m?.[1] || item, m?.[2] || '');
                } else if (item && typeof item === 'object') {
                    Object.entries(item).forEach(([k, v]) => adicionar(k, v));
                }
            });
        } else if (a.senses && typeof a.senses === 'object') {
            Object.entries(a.senses).forEach(([k, v]) => adicionar(k, v));
        }
        // Fallback de texto para ficha antiga sem campo estruturado.
        const titulo = normalizar(a.title);
        const texto = String(a.description || '').replace(/<[^>]*>/g, ' ');
        const alcance = texto.match(/(\d+)\s*(?:metros|m\b)/i)?.[1] || '';
        if (titulo.includes('visao no escuro')) adicionar('darkvision', alcance);
        else if (titulo.includes('percepcao as cegas') || titulo.includes('visao as cegas')) adicionar('blindsight', alcance);
        else if (titulo.includes('sentido sismico') || titulo.includes('tremor')) adicionar('tremorsense', alcance);
        else if (titulo.includes('visao verdadeira')) adicionar('truesight', alcance);
    });
    return sentidos;
}
window.sentidosDaFicha = sentidosDaFicha;

function atualizarPassiva() {
    const el = document.getElementById('passivaValor');
    const dados = state.pericias?.["Percepção"] || {};
    // Percepcao passiva usa Sabedoria (n3), nao o atributo editado da pericia.
    const atributoValor = parseInt(state.atributos?.n3 ?? 10, 10);
    const modAtributo = Math.floor(((Number.isNaN(atributoValor) ? 10 : atributoValor) - 10) / 2);
    const nivelTotalPassiva = Object.values(state.niveisClasses || {}).reduce((a, b) => a + (parseInt(b, 10) || 0), 0) || 1;
    const profPassiva = Math.floor((nivelTotalPassiva - 1) / 4) + 2;
    let bonusProf = 0;
    if (dados.treinado) {
        bonusProf = profPassiva * (dados.especializacao ? 2 : 1);
    } else if (typeof window.bonusFazTudoBardo === 'function') {
        bonusProf = window.bonusFazTudoBardo(profPassiva);
    }
    const outros = parseInt(dados.outros, 10) || 0;
    const autoDisPassiva = typeof window.desvantagemAutomatica === 'function'
        ? window.desvantagemAutomatica('habilidade') : { qtd: 0, motivos: [] };
    const desvantagem = autoDisPassiva.qtd ? 5 : 0;
    const valorPassiva = 10 + modAtributo + bonusProf + outros - desvantagem;
    if (el) {
        el.textContent = valorPassiva;
        el.title = desvantagem
            ? `Desvantagem em testes de habilidade (${autoDisPassiva.motivos.join(', ')}): -5 na passiva`
            : '10 + Sabedoria + proficiência (se treinado) ou metade dela (Faz-Tudo)';
    }
    const elSentidos = document.getElementById('sentidosFicha');
    if (elSentidos) {
        const sentidos = sentidosDaFicha();
        elSentidos.textContent = sentidos.length ? sentidos.join(' · ') : '';
        elSentidos.style.display = sentidos.length ? '' : 'none';
    }
}

window.abrirPortraitOBS = function() {
    if (!state.nome) {
        alert("Defina um nome para o personagem antes de abrir o Portrait.");
        return;
    }
    const windowId = "Portrait_" + state.nome.replace(/\s+/g, '_');
    const url = `portrait.html?nome=${encodeURIComponent(state.nome)}`;
    window.open(url, windowId);
};

function inicializarDadosEsquerda() {
    if (typeof window.aplicarEstadoVisualLocal === 'function') window.aplicarEstadoVisualLocal(state);
    if (!state.atributos) state.atributos = { n1: 10, n2: 10, n3: 10, n4: 10, n5: 10, n6: 10 };
    if (!state.niveisClasses) state.niveisClasses = {};
    if (!state.vidaDadosSalvos) state.vidaDadosSalvos = {};
    if (!state.dadosVidaGastos) state.dadosVidaGastos = {};

    // =========================================================
    // A MÁGICA: SOBRESCREVENDO O SERVIDOR COM A MEMÓRIA LOCAL
    // Se a última interação foi há menos de 4 segundos...
    if (window.localMemory.active &&
        window.localMemory.nome === state.nome &&
        Date.now() - window.localMemory.timestamp < 4000) {
        // ...RESTAURA a vida e as bolinhas locais, ignorando o que veio do servidor
        if (window.localMemory.deathSaves) {
            state.deathSaves = JSON.parse(JSON.stringify(window.localMemory.deathSaves));
        }
        if (window.localMemory.vidaAtual !== null) {
            state.vidaAtual = window.localMemory.vidaAtual;
        }
        if (window.localMemory.vidaTempAtual !== null) {
            state.vidaTempAtual = window.localMemory.vidaTempAtual;
        }
        if (window.localMemory.danoNecroAtual !== null) {
            state.danoNecroAtual = window.localMemory.danoNecroAtual;
        }
        if (window.localMemory.vidaDadosSalvos) {
            state.vidaDadosSalvos = { ...window.localMemory.vidaDadosSalvos };
        }
        if (window.localMemory.dadosVidaGastos) {
            state.dadosVidaGastos = { ...window.localMemory.dadosVidaGastos };
        }
    }
    // =========================================================

    if (!state.deathSaves) {
        state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
    } else {
        const oldS = Array.isArray(state.deathSaves.successes) ? [...state.deathSaves.successes] : [false, false, false];
        const oldF = Array.isArray(state.deathSaves.failures) ? [...state.deathSaves.failures] : [false, false, false];
        state.deathSaves = { successes: oldS, failures: oldF };
    }

    if (!state.fraquezasList) state.fraquezasList = [];
    if (!state.resistenciasList) state.resistenciasList = [];
    if (!state.imunidadesList) state.imunidadesList = [];
    if (!state.proficienciasList) state.proficienciasList = [];
    if (!Array.isArray(state.idiomasList)) state.idiomasList = [];
    if (!state.idiomasList.includes('Comum')) state.idiomasList.unshift('Comum');

    state.acOutros = parseInt(state.acOutros) || 0;
    state.iniciativaBonus = parseInt(state.iniciativaBonus) || 0;
    state.vidaAtual = parseInt(state.vidaAtual) || 0;
    state.vidaTempAtual = parseInt(state.vidaTempAtual) || 0;
    state.danoNecroAtual = parseInt(state.danoNecroAtual) || 0;
    state.xp = state.xp || "0";
    state.marco = parseInt(state.marco) || 0;
    state.inspiracao = Math.max(0, Math.min(1, parseInt(state.inspiracao, 10) || 0));
    state.metros = parseFloat(state.metros) || 0;
    state.deslocamentoVoo = parseFloat(state.deslocamentoVoo) || 0;
    state.deslocamentoNado = parseFloat(state.deslocamentoNado) || 0;
    state.deslocamentoEscalada = parseFloat(state.deslocamentoEscalada ?? state.climbSpeed) || 0;

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setVal('xpAtual', state.xp);
    setVal('marcoAtual', state.marco);
    setText('inspiraValor', state.inspiracao);

    const elMetros = document.getElementById('metros');
    const elQuadrados = document.getElementById('quadrados');
    if (elMetros && elQuadrados) {
        elMetros.value = state.metros; 
        elQuadrados.value = (state.metros / 1.5).toFixed(1);
        
        const oldLabel = document.getElementById('voo-label-display');
        if (oldLabel) oldLabel.remove();
        
        let containerVooM = document.getElementById('container-voo-m');
        let containerVooQ = document.getElementById('container-voo-q');
        let containerNadoM = document.getElementById('container-nado-m');
        let containerNadoQ = document.getElementById('container-nado-q');
        let containerEscaladaM = document.getElementById('container-escalada-m');
        let containerEscaladaQ = document.getElementById('container-escalada-q');
        
        if (!containerVooM) {
            const linhaPai = elQuadrados.parentNode.parentNode; 
            
            containerVooM = document.createElement('div');
            containerVooM.id = 'container-voo-m';
            containerVooM.className = 'metros-box';
            containerVooM.innerHTML = `<label for="voo-metros" style="color:#4fc3f7;">Voo (m)</label><input id="voo-metros" type="number" style="border-color:#4fc3f7; color:#4fc3f7;">`;
            
            containerVooQ = document.createElement('div');
            containerVooQ.id = 'container-voo-q';
            containerVooQ.className = 'quadrados-box';
            containerVooQ.innerHTML = `<label for="voo-quadrados" style="color:#4fc3f7;">Voo (q)</label><input id="voo-quadrados" type="number" style="border-color:#4fc3f7; color:#4fc3f7;">`;

            containerNadoM = document.createElement('div');
            containerNadoM.id = 'container-nado-m';
            containerNadoM.className = 'metros-box';
            containerNadoM.innerHTML = `<label for="nado-metros" style="color:#5dd0d6;">Nado (m)</label><input id="nado-metros" type="number" style="border-color:#5dd0d6; color:#5dd0d6;">`;

            containerNadoQ = document.createElement('div');
            containerNadoQ.id = 'container-nado-q';
            containerNadoQ.className = 'quadrados-box';
            containerNadoQ.innerHTML = `<label for="nado-quadrados" style="color:#5dd0d6;">Nado (q)</label><input id="nado-quadrados" type="number" style="border-color:#5dd0d6; color:#5dd0d6;">`;
            
            linhaPai.appendChild(containerVooM);
            linhaPai.appendChild(containerVooQ);
            linhaPai.appendChild(containerNadoM);
            linhaPai.appendChild(containerNadoQ);
        }
        if (!containerEscaladaM) {
            const linhaPai = elQuadrados.parentNode.parentNode;
            containerEscaladaM = document.createElement('div');
            containerEscaladaM.id = 'container-escalada-m';
            containerEscaladaM.className = 'metros-box';
            containerEscaladaM.innerHTML = `<label for="escalada-metros" style="color:#a5d6a7;">Escalada (m)</label><input id="escalada-metros" type="number" style="border-color:#a5d6a7; color:#a5d6a7;">`;
            containerEscaladaQ = document.createElement('div');
            containerEscaladaQ.id = 'container-escalada-q';
            containerEscaladaQ.className = 'quadrados-box';
            containerEscaladaQ.innerHTML = `<label for="escalada-quadrados" style="color:#a5d6a7;">Escalada (q)</label><input id="escalada-quadrados" type="number" style="border-color:#a5d6a7; color:#a5d6a7;">`;
            linhaPai.appendChild(containerEscaladaM);
            linhaPai.appendChild(containerEscaladaQ);
        }

        const inputVooM = document.getElementById('voo-metros');
        const inputVooQ = document.getElementById('voo-quadrados');
        const inputNadoM = document.getElementById('nado-metros');
        const inputNadoQ = document.getElementById('nado-quadrados');
        const inputEscaladaM = document.getElementById('escalada-metros');
        const inputEscaladaQ = document.getElementById('escalada-quadrados');
        if (state.deslocamentoEscalada > 0) {
            inputEscaladaM.value = state.deslocamentoEscalada;
            inputEscaladaQ.value = (state.deslocamentoEscalada / 1.5).toFixed(1);
            containerEscaladaM.style.display = 'flex';
            containerEscaladaQ.style.display = 'flex';
        } else {
            inputEscaladaM.value = '';
            inputEscaladaQ.value = '';
            containerEscaladaM.style.display = 'none';
            containerEscaladaQ.style.display = 'none';
        }
        inputEscaladaM.oninput = (e) => {
            const val = parseFloat(e.target.value) || 0;
            state.deslocamentoEscalada = val;
            state.climbSpeed = val;
            inputEscaladaQ.value = (val / 1.5).toFixed(1);
            saveStateToServer();
        };
        inputEscaladaQ.oninput = (e) => {
            const metros = (parseFloat(e.target.value) || 0) * 1.5;
            state.deslocamentoEscalada = metros;
            state.climbSpeed = metros;
            inputEscaladaM.value = metros;
            saveStateToServer();
        };
        if (state.deslocamentoVoo > 0) {
            inputVooM.value = state.deslocamentoVoo;
            inputVooQ.value = (state.deslocamentoVoo / 1.5).toFixed(1);
            containerVooM.style.display = 'flex';
            containerVooQ.style.display = 'flex';
        } else {
            inputVooM.value = '';
            inputVooQ.value = '';
            containerVooM.style.display = 'none';
            containerVooQ.style.display = 'none';
        }
        if (state.deslocamentoNado > 0) {
            inputNadoM.value = state.deslocamentoNado;
            inputNadoQ.value = (state.deslocamentoNado / 1.5).toFixed(1);
            containerNadoM.style.display = 'flex';
            containerNadoQ.style.display = 'flex';
        } else {
            inputNadoM.value = '';
            inputNadoQ.value = '';
            containerNadoM.style.display = 'none';
            containerNadoQ.style.display = 'none';
        }
        inputVooM.oninput = (e) => {
            const val = parseFloat(e.target.value) || 0;
            state.deslocamentoVoo = val;
            inputVooQ.value = (val / 1.5).toFixed(1);
            saveStateToServer();
        };
        inputVooQ.oninput = (e) => {
            const val = parseFloat(e.target.value) || 0;
            const metros = val * 1.5;
            state.deslocamentoVoo = metros;
            inputVooM.value = metros; 
            saveStateToServer();
        };
        inputNadoM.oninput = (e) => {
            const val = parseFloat(e.target.value) || 0;
            state.deslocamentoNado = val;
            inputNadoQ.value = (val / 1.5).toFixed(1);
            saveStateToServer();
        };
        inputNadoQ.oninput = (e) => {
            const val = parseFloat(e.target.value) || 0;
            const metros = val * 1.5;
            state.deslocamentoNado = metros;
            inputNadoM.value = metros; 
            saveStateToServer();
        };
    }

    setVal('iniciativaBonus', state.iniciativaBonus);
    renderMultiSelect('sel-fraquezas', TIPOS_DANO_LISTA, state.fraquezasList, 'fraquezasList');
    renderMultiSelect('sel-resistencias', TIPOS_DANO_LISTA, state.resistenciasList, 'resistenciasList');
    renderMultiSelect('sel-imunidades', TIPOS_DANO_LISTA, state.imunidadesList, 'imunidadesList');
    renderMultiSelect('sel-proficiencias', PROFICIENCIAS_LISTA_ESQUERDA, state.proficienciasList, 'proficienciasList');
    renderMultiSelect('sel-idiomas', IDIOMAS_LISTA, state.idiomasList, 'idiomasList');

    numerosHex.forEach(n => {
        const id = n.classList[1];
        const val = state.atributos[id] ?? 10;
        n.dataset.attrValue = val;
        n.textContent = mostrandoAtributos ? val : formatMod(calcularModificador(val));
        n.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (editMode) toggleEditMode();
            }
        });
    });
}

function atualizarMarcosEXP() {
    const nivelTotal = Object.values(state.niveisClasses || {}).reduce((a, b) => a + (parseInt(b) || 0), 0) || 1;
    const tabela = xpPorNivel[Math.min(20, Math.max(1, nivelTotal))];
    const travado = nivelTotal >= 20;
    const xpInput = document.getElementById('xpAtual');
    const marcoInput = document.getElementById('marcoAtual');
    if (xpInput) {
        xpInput.disabled = travado;
        xpInput.title = travado ? 'XP travado no nível 20. Subir além disso é manual, no painel de classes.' : '';
    }
    if (marcoInput) {
        marcoInput.disabled = travado;
        marcoInput.title = travado ? 'Pontos de marco travados no nível 20. Subir além disso é manual, no painel de classes.' : '';
    }
    const elXPText = document.getElementById('xpTotalText');
    if (elXPText) elXPText.textContent = `/ ${tabela.max}`;
    const elXPBar = document.getElementById('xpBar');
    if (elXPBar) {
        // Progresso dentro do nivel atual, nao desde o zero.
        const xpMinimoNivel = nivelTotal <= 1 ? 0 : xpPorNivel[nivelTotal - 1].max;
        const faixa = Math.max(1, tabela.max - xpMinimoNivel);
        const dentro = Math.max(0, Math.min(faixa, (parseInt(state.xp, 10) || 0) - xpMinimoNivel));
        elXPBar.style.width = (nivelTotal >= 20 ? 100 : (dentro / faixa) * 100) + "%";
        elXPBar.parentElement?.setAttribute('role', 'progressbar');
        elXPBar.parentElement?.setAttribute('aria-label',
            `Progresso de XP no nível ${nivelTotal}: ${dentro} de ${faixa}`);
        elXPBar.parentElement?.setAttribute('aria-valuenow',
            String(nivelTotal >= 20 ? 100 : Math.round((dentro / faixa) * 100)));
        elXPBar.parentElement?.setAttribute('aria-valuemin', '0');
        elXPBar.parentElement?.setAttribute('aria-valuemax', '100');
    }
    const marcoMax = tabela.marco;
    const elMarcoMax = document.getElementById('marcoMax');
    if (elMarcoMax) elMarcoMax.value = marcoMax;
    const elMarcoBar = document.getElementById('marcoBar');
    if (elMarcoBar) elMarcoBar.style.width = nivelTotal >= 20 ? "100%" : (marcoMax > 0 ? Math.min(100, (parseInt(state.marco || 0) / marcoMax) * 100) + "%" : "0%");
}

function atualizarFocoClasseRotativo() {
    const ativas = classesPadrao.filter(c => state.niveisClasses[c.key] > 0);
    const elNome = document.getElementById('classeFocusNome');
    const elNivel = document.getElementById('classeFocusNivel');

    if (!ativas.length) {
        if (elNome) elNome.textContent = "Sem Classe";
        if (elNivel) elNivel.textContent = "0";
        return;
    }
    let i = 0;
    if (rotateInterval) clearInterval(rotateInterval);
    const mudar = () => {
        const c = ativas[i % ativas.length];
        if (elNome) elNome.textContent = c.nome;
        if (elNivel) elNivel.textContent = state.niveisClasses[c.key];
        i++;
    };
    mudar();
    if (ativas.length > 1) rotateInterval = setInterval(mudar, 5000);
}

function bonusFazTudoIniciativa() {
    if (typeof window.bonusFazTudoBardo !== 'function') return 0;
    const nivelTotal = Object.values(state.niveisClasses || {})
        .reduce((a, b) => a + (parseInt(b, 10) || 0), 0) || 1;
    return window.bonusFazTudoBardo(Math.floor((nivelTotal - 1) / 4) + 2);
}
function atualizarIniciativaTotal() {
    const dexScore = state.atributos?.n2 ?? 10;
    const dexMod = Math.floor((dexScore - 10) / 2);
    const bonus = parseInt(state.iniciativaBonus) || 0;
    const total = dexMod + bonus + bonusFazTudoIniciativa();
    const sinal = total >= 0 ? "+" : "";
    const elIni = document.getElementById('iniciativaValor');
    if (elIni) elIni.textContent = `${sinal}${total}`;
}

/* =============================================================
   CORREÇÃO: ATUALIZAR AC (SEPARANDO ITENS DE HABILIDADES)
   Arquivo: EsquerdaJS.js
============================================================= */
function atualizarAC() {
    if (!state || !state.atributos) return;
    if (typeof window.calculateArmorClassDetails === 'function') {
        const detalhe = window.calculateArmorClassDetails();
        const elValorUnico = document.getElementById('armaduraValor');
        if (elValorUnico) elValorUnico.textContent = detalhe.total;
        const elTipoUnico = document.querySelector('.armadura-tag');
        if (elTipoUnico) {
            elTipoUnico.textContent = detalhe.tipoVisual;
            elTipoUnico.className = 'armadura-tag ' + detalhe.classeCss;
        }
        const formulaUnica = document.querySelector('.inline-formula');
        if (formulaUnica) {
            const bloco = (val, lbl) => `<div class="zero-pair"><span class="zero-num">${val}</span><div class="zero-divider"></div><span class="zero-label">${lbl}</span></div>`;
            let html = bloco(detalhe.valorBase, detalhe.labelBase);
            if (detalhe.valorAttr1 !== null) html += `<span class="formula-plus">+</span>` + bloco(detalhe.valorAttr1, detalhe.labelAttr1);
            if (detalhe.valorAttr2 !== 0) html += `<span class="formula-plus">+</span>` + bloco(detalhe.valorAttr2, detalhe.labelAttr2);
            if (detalhe.bonusItens !== 0) html += `<span class="formula-plus">+</span>` + bloco(detalhe.bonusItens, 'ITENS');
            if (detalhe.bonusHabs !== 0) html += `<span class="formula-plus">+</span>` + bloco(detalhe.bonusHabs, 'HABIL.');
            html += `<span class="formula-plus plus-extra">+</span><div class="zero-pair"><input type="number" class="zero-input" value="${detalhe.bonusManual}" aria-label="Bônus extra de CA" onchange="window.updateACManual(this.value)" onclick="this.select()"><div class="zero-divider"></div><span class="zero-label">EXTRA</span></div>`;
            formulaUnica.innerHTML = html;
        }
        return;
    }

    // 1. Preparação dos Modificadores
    const getMod = (n) => Math.floor((parseInt(state.atributos?.[n] ?? 10) - 10) / 2);
    const modDex = getMod('n2');
    const modCon = getMod('n1');
    const modSab = getMod('n3');
    
    const inventario = state.inventory || [];
    const habilidades = state.abilities || [];

    // 2. Identificação de Equipamentos Principais
    const armadura = inventario.find(i => i.equip && (i.type === 'Proteção' || i.type === 'protecao') && (i.tipoItem || '').toLowerCase() === 'armadura' && !Number.isNaN(parseInt(i.defense, 10)));
    const escudo = inventario.find(i => i.equip && (i.type === 'Proteção' || i.type === 'protecao') && (i.tipoItem || '').toLowerCase() === 'escudo' && !Number.isNaN(parseInt(i.defense, 10)));
    
    // Identificação de Habilidades de "Defesa sem Armadura"
    const barbDef = habilidades.some(a => a.active && a.title.toLowerCase().includes("bárbaro") && a.title.toLowerCase().includes("defesa"));
    const monkDef = habilidades.some(a => a.active && a.title.toLowerCase().includes("monge") && a.title.toLowerCase().includes("defesa"));

    // 3. Lógica Base (Cálculo da CA Base)
    let valorBase = 10;
    let valorAttr1 = modDex; 
    let labelAttr1 = "DES";
    let valorAttr2 = 0;      
    let labelAttr2 = "";
    let labelBase = "BASE";
    let tipoArmaduraVisual = "SEM ARMADURA";
    let classeCss = "nenhuma"; 

    if (armadura) {
        let baseArmor = parseInt(armadura.defense) || 10;
        if (baseArmor < 5) baseArmor = 10 + baseArmor; 
        valorBase = baseArmor;
        labelBase = "ARMADURA";
        const prof = (armadura.proficiency || '').toLowerCase();
        
        if (prof.includes('pesada')) {
            valorAttr1 = null; // Pesada não usa Des
            tipoArmaduraVisual = "PESADA";
            classeCss = "pesado";
        } 
        else if (prof.includes('media') || prof.includes('média')) {
            valorAttr1 = Math.min(modDex, 2); // Média limita Des em +2
            tipoArmaduraVisual = "MÉDIA";
            classeCss = "media";
        } 
        else {
            tipoArmaduraVisual = "LEVE";
            classeCss = "leve";
        }
    } 
    else {
        if (barbDef) {
            valorAttr2 = modCon;
            labelAttr2 = "CON";
            tipoArmaduraVisual = "DEF. BÁRBARO";
            classeCss = "barbaro";
        } 
        else if (monkDef) {
            if (escudo) {
                tipoArmaduraVisual = "SEM ARMADURA"; // Monge perde bônus com escudo
                classeCss = "nenhuma";
            } else {
                valorAttr2 = modSab;
                labelAttr2 = "SAB";
                tipoArmaduraVisual = "DEF. MONGE";
                classeCss = "monge";
            }
        } 
        else {
            tipoArmaduraVisual = "SEM ARMADURA";
            classeCss = "nenhuma";
        }
    }

    // 4. CORREÇÃO: Separação de Bônus (Itens vs Habilidades)
    let bonusItens = 0;
    let bonusHabs = 0;

    // A) Soma Escudo (Item)
    if (escudo) bonusItens += (parseInt(escudo.defense) || 0);

    // B) Soma bonus de CA de item equipado com efeito ativo.
    // Braceletes de Defesa so valem sem armadura e sem escudo.
    inventario.forEach(i => {
        if (!i.equip || !i.defenseBonus) return;
        if (typeof window.itemEfeitoAtivo === 'function' && !window.itemEfeitoAtivo(i)) return;
        const nome = String(i.name || '').toLowerCase();
        const condicao = String(i.defenseBonusCondicao || '').toLowerCase();
        if ((condicao.includes('sem armadura') || nome.includes('braceletes de defesa'))
            && (armadura || escudo)) return;
        bonusItens += parseInt(i.defenseBonus) || 0;
    });

    // C) Soma Habilidades Ativas (Separado!)
    habilidades.forEach(hab => {
        if (hab.active && hab.defenseBonus) {
            // Remove textos e pega o número (ex: "+1" vira 1)
            const textoBonus = String(hab.defenseBonus).trim();
            if (!/d\d/i.test(textoBonus)) bonusHabs += parseInt(textoBonus, 10) || 0;
        }
    });

    if (state.acOutros === undefined) state.acOutros = 0;
    let bonusManual = parseInt(state.acOutros) || 0;

    // 5. Cálculo Final
    const acFinal = valorBase + (valorAttr1 !== null ? valorAttr1 : 0) + valorAttr2 + bonusItens + bonusHabs + bonusManual;

    // 6. Atualização do DOM (Número Principal)
    const elValor = document.getElementById('armaduraValor');
    if (elValor) elValor.textContent = acFinal;

    const elTextoTipo = document.querySelector('.armadura-tag');
    if (elTextoTipo) {
        elTextoTipo.textContent = tipoArmaduraVisual;
        elTextoTipo.className = 'armadura-tag ' + classeCss;
    }

    // 7. Atualização da Fórmula Visual (Separada)
    const formulaContainer = document.querySelector('.inline-formula');
    if (formulaContainer) {
        const createBlock = (val, lbl) => `
            <div class="zero-pair">
                <span class="zero-num">${val}</span>
                <div class="zero-divider"></div>
                <span class="zero-label">${lbl}</span>
            </div>
        `;
        const createInputBlock = (val, lbl) => `
            <div class="zero-pair">
                <input type="number" class="zero-input" value="${val}" onchange="window.updateACManual(this.value)" onclick="this.select()">
                <div class="zero-divider"></div>
                <span class="zero-label">${lbl}</span>
            </div>
        `;

        const plusSign = `<span class="formula-plus">+</span>`; 
        const plusSignExtra = `<span class="formula-plus plus-extra">+</span>`; 

        let htmlFormula = ``;
        
        // Base
        htmlFormula += createBlock(valorBase, labelBase);

        // Atributo 1 (Geralmente DEX)
        if (valorAttr1 !== null) {
            htmlFormula += plusSign;
            htmlFormula += createBlock(valorAttr1 >= 0 ? valorAttr1 : valorAttr1, labelAttr1);
        }
        
        // Atributo 2 (CON ou SAB para Monge/Barbaro)
        if (valorAttr2 !== 0) {
            htmlFormula += plusSign;
            htmlFormula += createBlock(valorAttr2, labelAttr2);
        }
        
        // CORREÇÃO: Bloco de Itens (Escudos/Magicos)
        if (bonusItens !== 0) {
            htmlFormula += plusSign;
            htmlFormula += createBlock(bonusItens, "ITENS");
        }

        // CORREÇÃO: Bloco de Habilidades (Novo!)
        if (bonusHabs !== 0) {
            htmlFormula += plusSign;
            htmlFormula += createBlock(bonusHabs, "HABIL.");
        }

        // Bônus Manual (Extra)
        htmlFormula += plusSignExtra;
        htmlFormula += createInputBlock(bonusManual, "EXTRA");

        formulaContainer.innerHTML = htmlFormula;
    }
}

window.updateACManual = function(val) {
    state.acOutros = parseInt(val) || 0;
    saveStateToServer(); 
    atualizarAC();        
}

/* Bonus de deslocamento das habilidades ativas, so quando a condicao vale.
   Monge escala ate +9m no nivel 18; Barbaro perde com armadura pesada;
   Monge perde com armadura ou escudo; Espirito Totemico e Floreio sao
   momentaneos/escolha e nao entram no numero permanente. */
function bonusDeslocamentoHabilidades() {
    const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const inventario = state.inventory || [];
    const armadura = inventario.find(i =>
        i.equip && (i.type === 'Proteção' || i.type === 'protecao') &&
        (i.tipoItem || '').toLowerCase() === 'armadura');
    const escudo = inventario.find(i =>
        i.equip && (i.type === 'Proteção' || i.type === 'protecao') &&
        (i.tipoItem || '').toLowerCase() === 'escudo');
    const armaduraPesada = armadura && normalizar(armadura.proficiency).includes('pesada');
    const nivelMonge = Math.max(0, parseInt(state.niveisClasses?.monge, 10) || 0);

    let bonus = 0;
    (state.abilities || []).forEach(hab => {
        if (!hab.active || !hab.speedBonus) return;
        const titulo = normalizar(hab.title);
        if (titulo.includes('espirito totemico') || titulo.includes('floreio')) return;
        if (titulo.includes('movimento sem armadura')) {
            if (armadura || escudo) return;
            bonus += nivelMonge >= 18 ? 9 : nivelMonge >= 14 ? 7.5
                : nivelMonge >= 10 ? 6 : nivelMonge >= 6 ? 4.5 : 3;
            return;
        }
        if (titulo.includes('movimento rapido') && normalizar(hab.class) === 'barbaro') {
            if (!armaduraPesada) bonus += 3;
            return;
        }
        const texto = String(hab.speedBonus).trim().replace(',', '.');
        if (/d\d/i.test(texto)) return;
        const valor = parseFloat(texto.replace(/[^0-9.+-]/g, ''));
        if (!Number.isNaN(valor)) bonus += valor;
    });
    return bonus;
}
window.bonusDeslocamentoHabilidades = bonusDeslocamentoHabilidades;

/* Fator do deslocamento: condicoes que zeram e exaustao 2 (metade) e 5 (zero). */
function fatorDeslocamento() {
    const condicoes = new Set(Array.isArray(state.conditions) ? state.conditions : []);
    const zeram = ['grappled', 'restrained', 'paralyzed', 'petrified', 'stunned', 'unconscious'];
    if (zeram.some(id => condicoes.has(id))) return 0;
    const nivel = nivelExaustaoAtual();
    if (nivel >= 5) return 0;
    if (nivel >= 2) return 0.5;
    return 1;
}
window.fatorDeslocamento = fatorDeslocamento;

function atualizarDeslocamento() {
    const baseMetros = Math.max(0, parseFloat(state.metros) || 0);
    const bonusMetros = bonusDeslocamentoHabilidades();
    const fator = fatorDeslocamento();
    const totalMetros = (baseMetros + bonusMetros) * fator;
    const totalQuadrados = totalMetros / 1.5;

    const elMetros = document.getElementById('metros');
    const elQuadrados = document.getElementById('quadrados');
    const motivos = [];
    if (fator === 0) motivos.push('deslocamento 0 por condição ou exaustão 5');
    else if (fator === 0.5) motivos.push('deslocamento pela metade (exaustão 2 ou mais)');
    if (bonusMetros !== 0) motivos.push(`base ${baseMetros}m + bônus ${bonusMetros}m`);
    if (elMetros) {
        if (document.activeElement !== elMetros) elMetros.value = totalMetros;
        elMetros.style.color = fator !== 1 ? '#ffb74d' : (bonusMetros > 0 ? '#4fc3f7' : '#fff');
        elMetros.title = motivos.join('; ');
    }
    if (elQuadrados) {
        if (document.activeElement !== elQuadrados) elQuadrados.value = totalQuadrados.toFixed(1);
        elQuadrados.title = motivos.join('; ');
    }
    return totalMetros;
}
window.atualizarDeslocamento = atualizarDeslocamento;

function atualizarTudoVisual() {
    atualizarFocoClasseRotativo();
    atualizarMarcosEXP();
    atualizarVidaCalculada();
    atualizarProficiencia();
    atualizarIniciativaTotal();
    atualizarAC(); 
    atualizarPassiva();
    atualizarDeslocamento(); 
    const nivelTotal = Object.values(state.niveisClasses || {}).reduce((a, b) => a + (parseInt(b) || 0), 0);
    const elNivel = document.getElementById('nivelFoco');
    if (elNivel) {
        elNivel.textContent = nivelTotal;
        // Ficha nova nasce sem classe de proposito: o nivel e a soma
        // das classes e vira 1 ao escolher a primeira, com a vida
        // cheia do dado da classe. Nivel 1 sem classe seria inventado.
        elNivel.title = nivelTotal === 0
            ? 'Sem classe ainda. Escolha uma classe para comecar no nivel 1.'
            : `Nivel total ${nivelTotal}`;
    }
}

function calcularProficiencia(nivel) {
    const n = parseInt(nivel, 10) || 0;
    if (n <= 0) return 2;
    return Math.floor((n - 1) / 4) + 2;
}
window.calcularProficiencia = calcularProficiencia;

function atualizarProficiencia() {
    const nivelTotal = Object.values(state.niveisClasses || {}).reduce((a, b) => a + (parseInt(b) || 0), 0) || 1;
    const prof = calcularProficiencia(nivelTotal);
    const profEl = document.getElementById('proficienciaValor');
    if (profEl) profEl.textContent = `+${prof}`;
}

function vincularEventosInputs() {
    if (window.__vincularEventosInputsBound) return;
    window.__vincularEventosInputsBound = true;

    const addEnterBlur = (el, stateKey) => {
        if (!el) return;
        if (document.activeElement !== el) {
            el.value = state[stateKey] || "";
        }
        el.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); state[stateKey] = el.value; saveStateToServer(); el.blur(); }
        });
        el.onchange = () => { state[stateKey] = el.value; saveStateToServer(); };
    };

    addEnterBlur(document.getElementById('input-personagem'), 'personagem');
    addEnterBlur(document.getElementById('input-jogador'), 'jogador');
    addEnterBlur(document.getElementById('input-antecedente'), 'antecedente');
    addEnterBlur(document.getElementById('input-classesHeader'), 'classesHeader');
    addEnterBlur(document.getElementById('input-raca'), 'raca');

    const xpInput = document.getElementById('xpAtual');
    if (xpInput) {
        xpInput.oninput = (e) => { state.xp = e.target.value; atualizarMarcosEXP(); saveStateToServer(); };
        xpInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') xpInput.blur(); });
    }
    const marcoInput = document.getElementById('marcoAtual');
    if (marcoInput) {
        marcoInput.oninput = (e) => { state.marco = parseInt(e.target.value) || 0; atualizarMarcosEXP(); saveStateToServer(); };
        marcoInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') marcoInput.blur(); });
    }
    
    const metrosInput = document.getElementById('metros');
    const quadradosInput = document.getElementById('quadrados');
    if (metrosInput && quadradosInput) {
        const gravarDeslocamentoEditado = (totalEditado) => {
            const fator = fatorDeslocamento();
            const semFator = fator > 0 ? totalEditado / fator : totalEditado;
            state.metros = Math.max(0, semFator - bonusDeslocamentoHabilidades());
            saveStateToServer();
        };
        metrosInput.oninput = (e) => {
            const total = Math.max(0, parseFloat(e.target.value) || 0);
            gravarDeslocamentoEditado(total);
            quadradosInput.value = (total / 1.5).toFixed(1);
        };
        metrosInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') metrosInput.blur(); });
        metrosInput.addEventListener('blur', () => atualizarDeslocamento());
        quadradosInput.oninput = (e) => {
            const total = Math.max(0, (parseFloat(e.target.value) || 0) * 1.5);
            gravarDeslocamentoEditado(total);
            metrosInput.value = total;
        };
        quadradosInput.addEventListener('blur', () => atualizarDeslocamento());
        quadradosInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') quadradosInput.blur(); });
    }

    const iniBonus = document.getElementById('iniciativaBonus');
    if (iniBonus) {
        iniBonus.oninput = (e) => {
            state.iniciativaBonus = parseInt(e.target.value) || 0;
            atualizarIniciativaTotal();
        };
        iniBonus.onblur = () => saveStateToServer();
        iniBonus.addEventListener('keydown', (e) => { if (e.key === 'Enter') iniBonus.blur(); });
    }

    const outrosInput = document.getElementById('ac-outros');
    if (outrosInput) {
        outrosInput.value = state.acOutros || 0; 
        outrosInput.oninput = () => { 
            state.acOutros = parseInt(outrosInput.value) || 0; 
            atualizarAC(); 
        };
        outrosInput.onblur = () => { 
            state.acOutros = parseInt(outrosInput.value) || 0; 
            saveStateToServer(); 
        };
        outrosInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); outrosInput.blur(); } });
    }

    ['vida-atual', 'vida-temp-atual', 'dano-necro-atual'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.oninput = () => {
                if (dsSaveTimer) { clearTimeout(dsSaveTimer); dsSaveTimer = null; }
                ativarBloqueioUI();

                const key = id.includes('temp') ? 'vidaTempAtual' : (id.includes('necro') ? 'danoNecroAtual' : 'vidaAtual');
                let val = Math.max(0, parseInt(el.textContent, 10) || 0);
                if (key === 'vidaAtual') {
                    atualizarVidaCalculada();
                    val = Math.min(val, state.vidaTotalCalculada || val);
                }
                
                if (key === 'vidaAtual') {
                     const anterior = state[key] || 0;
                     if (val <= 0 && anterior > 0) {
                         state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
                         atualizarBolinhasVisualmente(true);
                     }
                }
                
                state[key] = val;
                registrarInteracaoLocal();
                atualizarVidaCalculada();
            };
            el.addEventListener('focus', () => {
                const key = id.includes('temp') ? 'vidaTempAtual' : (id.includes('necro') ? 'danoNecroAtual' : 'vidaAtual');
                el.dataset.valorAnterior = String(parseInt(state[key], 10) || 0);
            });
            el.onblur = () => {
                const key = id.includes('temp') ? 'vidaTempAtual' : (id.includes('necro') ? 'danoNecroAtual' : 'vidaAtual');
                const anterior = parseInt(el.dataset.valorAnterior, 10);
                const atual = parseInt(state[key], 10) || 0;
                if ((key === 'vidaAtual' || key === 'vidaTempAtual') &&
                    !Number.isNaN(anterior) && atual < anterior) {
                    if (key === 'vidaAtual' && atual <= 0 && typeof window.encerrarConcentracao === 'function') {
                        window.encerrarConcentracao('caiu a 0 pontos de vida');
                    } else if (typeof window.avisarDanoConcentracao === 'function') {
                        window.avisarDanoConcentracao(anterior - atual);
                    }
                }
                saveStateToServer();
            };
            el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
        }
    });
}

if (!window.__vidaButtonsBound) {
    window.__vidaButtonsBound = true;
    document.querySelectorAll('.lado-esquerdo button').forEach(btn => {
        if (!btn.closest('.vida-bar') && !btn.closest('.barra-secundaria')) return;

        btn.addEventListener('click', () => {
            if (dsSaveTimer) { clearTimeout(dsSaveTimer); dsSaveTimer = null; }
            ativarBloqueioUI();

            let key = 'vidaAtual';
            const barraSecundaria = btn.closest('.barra-secundaria');
            if (barraSecundaria) {
                const titulo = barraSecundaria.querySelector('h3')?.textContent || '';
                key = titulo.toLowerCase().includes('dano') ? 'danoNecroAtual' : 'vidaTempAtual';
            }

            let step = btn.classList.contains('menos5') ? -5 : (btn.classList.contains('menos1') ? -1 : (btn.classList.contains('mais1') ? 1 : 5));
            let max = key === 'vidaAtual' ? parseInt(document.getElementById('vida-total').textContent) : 9999;

            const anterior = parseInt(state[key]) || 0;
            let novo = Math.max(0, Math.min(max, anterior + step));

            if (key === 'vidaAtual' && novo <= 0 && anterior > 0) {
                state.deathSaves = { successes: [false, false, false], failures: [false, false, false] };
                atualizarBolinhasVisualmente(true);
            }

            state[key] = novo;
            // Dano sofrido avisa para rolar Constituicao da concentracao,
            // sem rolar sozinha. Cair a 0 encerra a concentracao.
            if ((key === 'vidaAtual' || key === 'vidaTempAtual') && novo < anterior) {
                if (key === 'vidaAtual' && novo <= 0 && typeof window.encerrarConcentracao === 'function') {
                    window.encerrarConcentracao('caiu a 0 pontos de vida');
                } else if (typeof window.avisarDanoConcentracao === 'function') {
                    window.avisarDanoConcentracao(anterior - novo);
                }
            }
            registrarInteracaoLocal();
            atualizarVidaCalculada();
            saveStateToServer();
        }, { passive: true });
    });
}

document.getElementById('inspiraLeft').onclick = () => { state.inspiracao = Math.max(0, (parseInt(state.inspiracao) || 0) - 1); document.getElementById('inspiraValor').textContent = state.inspiracao; saveStateToServer(); };
document.getElementById('inspiraRight').onclick = () => { state.inspiracao = Math.min(1, (parseInt(state.inspiracao, 10) || 0) + 1); document.getElementById('inspiraValor').textContent = state.inspiracao; saveStateToServer(); };

/* =============================================================
   LÓGICA DO BOTÃO DE INICIATIVA (ESQUERDA)
============================================================= */
document.addEventListener('DOMContentLoaded', () => {
    const btnIni = document.getElementById('btn-roll-ini');
    if (btnIni) {
        
        const getExpr = () => {
            const bonus = parseInt(document.getElementById('iniciativaBonus').value) || 0;
            const dexScore = state.atributos?.n2 ?? 10;
            const dexMod = Math.floor((parseInt(dexScore) - 10) / 2);
            const totalBonus = dexMod + bonus + bonusFazTudoIniciativa();
            const sinal = totalBonus >= 0 ? "+" : "";
            return `1d20 ${sinal} ${totalBonus}`;
        };

        // 1. CLIQUE ESQUERDO: Rola Normal + Salva + Adiciona ao Tracker Local + Abre Popup
        btnIni.addEventListener('click', (e) => {
            e.preventDefault();
            // Animação visual de clique
            btnIni.style.transform = "scale(0.95)";
            setTimeout(() => btnIni.style.transform = "scale(1)", 100);

            const expressao = getExpr();

            // Rola direto se as funções existirem
            if (typeof rollDiceExpression === 'function' && typeof showCombatResults === 'function') {
                const autoDis = typeof window.desvantagemAutomatica === 'function'
                    ? window.desvantagemAutomatica('habilidade') : { qtd: 0, motivos: [] };
                const res = typeof rollDiceWithAdvantage === 'function'
                    ? rollDiceWithAdvantage(expressao, 0, autoDis.qtd)
                    : rollDiceExpression(expressao);
                if (autoDis.qtd) res.detail += ` · desvantagem: ${autoDis.motivos.join(', ')}`;
                
                showCombatResults("Iniciativa", res, null);

                // --- SALVA NA FICHA ---
                state.iniciativaAtual = res.total;
                if (typeof saveStateToServer === 'function') saveStateToServer();

                // --- ADICIONA AO TRACKER E ABRE O POPUP NA TELA ---
                // Esta função está no HeaderJS.js e cuida de enviar o socket e abrir a div
                if (typeof window.adicionarAoTrackerExterno === 'function') {
                    window.adicionarAoTrackerExterno(res.total);
                }
            }
        });

        // 2. BOTÃO DIREITO / SEGURAR: Abre Menu de Vantagem/Desvantagem
        // Usa a função auxiliar se existir (para mobile), senão usa o padrão
        if (typeof window.addLongPressListener === 'function') {
            window.addLongPressListener(btnIni, (e) => {
                const expressao = getExpr();
                if (typeof window.abrirMenuRolagem === 'function') {
                    window.abrirMenuRolagem(e, "Iniciativa", expressao, null);
                }
            });
        } else {
            // Fallback Desktop
            btnIni.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                const expressao = getExpr();
                if (typeof window.abrirMenuRolagem === 'function') {
                    window.abrirMenuRolagem(e, "Iniciativa", expressao, null);
                }
            });
        }
    }
});


function escapeHtml(str) {
  if (str === 0) return '0';
  if (!str) return '';
  return String(str).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}
