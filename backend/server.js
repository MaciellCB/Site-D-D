require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const zlib = require('zlib');
const crypto = require('crypto');
const net = require('net');
const tls = require('tls');

// Sem JWT_SECRET forte no ambiente, o segredo e aleatorio e efemero:
// nasce neste boot, morre com o processo e as sessoes caem ao reiniciar.
// Nunca existe um valor fixo conhecido de reserva.
const JWT_SECRET_BRUTO = typeof process.env.JWT_SECRET === 'string' ? process.env.JWT_SECRET.trim() : '';
const JWT_SECRET_FRACO = !JWT_SECRET_BRUTO || JWT_SECRET_BRUTO.length < 16
    || /change[_-]?me|troque|example|exemplo|dev[_-]?secret|chave-local|apenas-para-desenvolvimento|replace-with/i.test(JWT_SECRET_BRUTO);
const JWT_SECRET = JWT_SECRET_FRACO ? crypto.randomBytes(48).toString('hex') : JWT_SECRET_BRUTO;
if (JWT_SECRET_FRACO) {
    console.warn('AVISO: JWT_SECRET ausente ou fraco. Usando segredo aleatorio efemero deste boot; as sessoes vao cair ao reiniciar o servidor. Configure JWT_SECRET com pelo menos 32 caracteres aleatorios no ambiente.');
}
const PLANARALLY_URL = (process.env.PLANARALLY_URL || 'http://localhost:8000').replace(/\/+$/, '');
const PLANARALLY_INTERNAL_URL = (process.env.PLANARALLY_INTERNAL_URL || PLANARALLY_URL).replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET;

if (!SSO_SECRET) {
    console.warn('⚠️ Integração PlanarAlly desativada: SSO_SECRET não configurado.');
}

// --- HELPERS DE SEGURANCA ---
// Nome de ficha/usuario entra em busca exata sem virar padrao de regex
// (sem isso, um nome como ".*" casaria com o primeiro registro).
function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function exactRegex(value) {
    return new RegExp(`^${escapeRegExp(value)}$`, 'i');
}
// Nome de conta e de ficha gravam na forma composta (NFC) e sem espacos
// nas pontas. A unicidade sem caixa e do banco, nos indices com collation
// abaixo: checagem no codigo sozinha perde a corrida entre dois pedidos.
function normalizarNomeUnico(value) {
    return typeof value === 'string' ? value.normalize('NFC').trim() : '';
}
function erroDuplicado(error) {
    return !!error && error.code === 11000;
}

// Erro com codigo estavel para o front decidir sem derrubar a sessao:
// 401 usa code 'unauthorized', 403 comum usa 'forbidden' e conta
// aguardando aprovacao usa 'pending'.
function responderErro(res, status, error, code) {
    return res.status(status).json(code ? { error, code } : { error });
}
function responderForbidden(res, error = 'Forbidden') {
    return responderErro(res, 403, error, 'forbidden');
}
function responderUnauthorized(res, error = 'Unauthorized') {
    return responderErro(res, 401, error, 'unauthorized');
}

// Nome de ficha novo ou renomeado: ate 80 caracteres, sem < > nem
// controle. Acento e pontuacao comum continuam valendo.
const NOME_FICHA_MAX = 80;
function validarNomeFicha(nome) {
    const limpo = typeof nome === 'string' ? nome.trim() : '';
    if (!limpo) throw new ValidationError('Nome da ficha e obrigatorio.');
    if (limpo.length > NOME_FICHA_MAX) {
        throw new ValidationError(`Nome da ficha longo demais (maximo ${NOME_FICHA_MAX} caracteres).`);
    }
    if (/[<>\u0000-\u001f\u007f]/.test(limpo)) {
        throw new ValidationError('Nome da ficha nao pode conter <, > ou caracteres de controle.');
    }
    return limpo;
}

// Origens que podem chamar a API pelo navegador. Hospedagem nova entra
// pela variavel CORS_ORIGINS (lista separada por virgula), sem mexer no codigo.
const ALLOWED_ORIGINS = new Set(
    (process.env.CORS_ORIGINS || 'https://maciellcb.github.io')
        .split(',').map(o => o.trim()).filter(Boolean)
);
function isAllowedOrigin(origin) {
    if (!origin) return true; // curl, OBS e outros clientes sem Origin
    if (ALLOWED_ORIGINS.has(origin)) return true;
    return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}
const corsOptions = {
    origin(origin, callback) {
        callback(null, isAllowedOrigin(origin));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE']
};

// Limite de tentativas em memoria, por IP e rota (login, registro, ficha legada).
const rateLimitBuckets = new Map();
function rateLimit({ windowMs = 15 * 60 * 1000, max = 20 } = {}) {
    return (req, res, next) => {
        const key = `${req.ip}:${req.path}`;
        const now = Date.now();
        const bucket = (rateLimitBuckets.get(key) || []).filter(t => now - t < windowMs);
        if (bucket.length >= max) {
            return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
        }
        bucket.push(now);
        rateLimitBuckets.set(key, bucket);
        next();
    };
}
const authRateLimit = rateLimit({ max: 30 });

// Nunca devolve credencial de ficha para o cliente.
function sanitizeFicha(ficha) {
    if (!ficha) return ficha;
    const obj = typeof ficha.toObject === 'function' ? ficha.toObject() : { ...ficha };
    delete obj.senha;
    delete obj.senhaHash;
    delete obj.passwordHash;
    delete obj._baseRev;
    delete obj._changedFields;
    // Inspiracao legada booleana vira 0/1 na leitura, formato atual.
    if (typeof obj.inspiracao === 'boolean') obj.inspiracao = obj.inspiracao ? 1 : 0;
    if (typeof obj.inspiration === 'boolean') obj.inspiration = obj.inspiration ? 1 : 0;
    obj._rev = Number.isFinite(Number(obj._rev)) ? Number(obj._rev) : 0;
    if (!Number.isFinite(Number(obj.exhaustionLevel))) {
        obj.exhaustionLevel = Array.isArray(obj.conditions) && obj.conditions.includes('exhaustion') ? 1 : 0;
    } else {
        obj.exhaustionLevel = Math.min(6, Math.max(0, Math.trunc(Number(obj.exhaustionLevel))));
    }
    return obj;
}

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
// Valida os campos conhecidos sem fechar o schema livre: campo customizado
// e regra da casa passam, tipo errado em campo conhecido vira 400 claro.
function validateFichaData(data) {
    if (!isPlainObject(data)) throw new ValidationError('Ficha invalida: corpo deve ser um objeto.');
    const out = { ...data };
    if (out.nome !== undefined) {
        if (typeof out.nome !== 'string' || !out.nome.trim()) throw new ValidationError('Campo nome deve ser texto nao vazio.');
        out.nome = out.nome.trim();
        if (/[<>\u0000-\u001f\u007f]/.test(out.nome)) {
            throw new ValidationError('Campo nome nao pode conter <, > ou caracteres de controle.');
        }
    }
    ['personagem', 'accountUsername', 'activeTab', 'fotoPerfil'].forEach(field => {
        if (out[field] !== undefined && out[field] !== null && typeof out[field] !== 'string') {
            throw new ValidationError(`Campo ${field} deve ser texto.`);
        }
        if (typeof out[field] === 'string' && field !== 'fotoPerfil') out[field] = out[field].trim();
    });
    if (out.atributos !== undefined) {
        if (!isPlainObject(out.atributos)) throw new ValidationError('Campo atributos deve ser um objeto.');
        const atributos = { ...out.atributos };
        Object.entries(atributos).forEach(([key, value]) => {
            const parsed = toFiniteNumber(value);
            if (parsed === null || parsed <= 0 || parsed > 50) {
                throw new ValidationError(`Atributo ${key} invalido: deve ser numero entre 1 e 50.`);
            }
            atributos[key] = parsed;
        });
        out.atributos = atributos;
    }
    if (out.niveisClasses !== undefined) {
        if (!isPlainObject(out.niveisClasses)) throw new ValidationError('Campo niveisClasses deve ser um objeto.');
        const niveis = { ...out.niveisClasses };
        Object.entries(niveis).forEach(([key, value]) => {
            const parsed = toFiniteNumber(value);
            if (parsed === null || parsed < 0 || parsed > 100) {
                throw new ValidationError(`Nivel de ${key} invalido: deve ser numero entre 0 e 100.`);
            }
            niveis[key] = parsed;
        });
        out.niveisClasses = niveis;
    }
    ['vidaAtual', 'vidaTempAtual', 'danoNecroAtual', 'vidaTotalCalculada', 'classeArmadura', 'iniciativaBonus'].forEach(field => {
        if (out[field] === undefined || out[field] === null) return;
        const parsed = toFiniteNumber(out[field]);
        if (parsed === null) throw new ValidationError(`Campo ${field} deve ser numero.`);
        if (field !== 'iniciativaBonus' && parsed < 0) throw new ValidationError(`Campo ${field} nao pode ser negativo.`);
        if (field === 'classeArmadura' && parsed > 60) throw new ValidationError('Campo classeArmadura fora da faixa esperada.');
        out[field] = parsed;
    });
    if (out.iniciativaAtual !== undefined && out.iniciativaAtual !== null) {
        const parsed = toFiniteNumber(out.iniciativaAtual);
        if (parsed === null) throw new ValidationError('Campo iniciativaAtual deve ser numero ou nulo.');
        out.iniciativaAtual = parsed;
    }
    if (out.exhaustionLevel !== undefined && out.exhaustionLevel !== null) {
        const parsed = toFiniteNumber(out.exhaustionLevel);
        if (parsed === null || !Number.isInteger(parsed) || parsed < 0 || parsed > 6) {
            throw new ValidationError('Campo exhaustionLevel deve ser inteiro entre 0 e 6.');
        }
        out.exhaustionLevel = parsed;
    }
    ['inventory', 'spells', 'abilities', 'inventarioRapido', 'conditions', 'idiomasList', 'ordemClasses'].forEach(field => {
        if (out[field] !== undefined && !Array.isArray(out[field])) {
            throw new ValidationError(`Campo ${field} deve ser uma lista.`);
        }
    });
    if (Array.isArray(out.conditions)) {
        const invalid = out.conditions.find(condition => !CONDITION_IDS.includes(condition));
        if (invalid !== undefined) throw new ValidationError(`Condicao desconhecida: ${String(invalid)}.`);
        out.conditions = [...new Set(out.conditions)];
    }
    if (out.description !== undefined && out.description !== null && !isPlainObject(out.description)) {
        throw new ValidationError('Campo description deve ser um objeto.');
    }
    if (out.pericias !== undefined) {
        if (!isPlainObject(out.pericias)) throw new ValidationError('Campo pericias deve ser um objeto.');
        const pericias = { ...out.pericias };
        Object.entries(pericias).forEach(([key, value]) => {
            // Formato atual e objeto {atributo, treinado, outros};
            // numero puro e o formato antigo e continua aceito.
            if (isPlainObject(value)) {
                const outros = value.outros === undefined ? 0 : toFiniteNumber(value.outros);
                if (outros === null || Math.abs(outros) > 100
                    || (value.atributo !== undefined && typeof value.atributo !== 'string')
                    || (value.treinado !== undefined && typeof value.treinado !== 'boolean')
                    || (value.especializacao !== undefined && typeof value.especializacao !== 'boolean')) {
                    throw new ValidationError(`Pericia ${key} invalida.`);
                }
                pericias[key] = { ...value, outros };
                return;
            }
            const parsed = toFiniteNumber(value);
            if (parsed === null || parsed < 0 || parsed > 4) {
                throw new ValidationError(`Pericia ${key} invalida: deve ser numero entre 0 e 4.`);
            }
            pericias[key] = parsed;
        });
        out.pericias = pericias;
    }
    // Limites de edicao: tetos generosos de sanidade, para texto ou lista
    // gigante nao travar a ficha nem o banco. Nao sao regras de jogo.
    ['nome', 'personagem', 'jogador', 'raca', 'antecedente', 'accountUsername'].forEach(field => {
        if (typeof out[field] === 'string' && out[field].length > 120) {
            throw new ValidationError(`Campo ${field} longo demais (maximo 120 caracteres).`);
        }
    });
    [['inventory', 1000], ['spells', 1000], ['abilities', 1000],
     ['inventarioRapido', 100], ['idiomasList', 100], ['ordemClasses', 50],
     ['historicoRolls', 100]].forEach(([field, maximo]) => {
        if (Array.isArray(out[field]) && out[field].length > maximo) {
            throw new ValidationError(`Campo ${field} com itens demais (maximo ${maximo}).`);
        }
    });
    if (isPlainObject(out.description)) {
        Object.entries(out.description).forEach(([key, value]) => {
            if (typeof value === 'string' && value.length > 20000) {
                throw new ValidationError(`Descricao ${key} longa demais (maximo 20000 caracteres).`);
            }
        });
        const topicos = out.description.anotacoesTopicos;
        if (topicos !== undefined && (!Array.isArray(topicos) || topicos.length > 50
            || topicos.some(topico => !isPlainObject(topico)
                || typeof topico.title !== 'string' || topico.title.length > 80
                || typeof topico.text !== 'string' || topico.text.length > 20000))) {
            throw new ValidationError('Topicos de anotacao invalidos ou longos demais.');
        }
    }
    // Inspiracao legada era booleana; o formato atual e numero 0/1.
    // Aceita os dois e grava numero, sem rejeitar ficha antiga.
    ['inspiracao', 'inspiration'].forEach(field => {
        if (typeof out[field] === 'boolean') out[field] = out[field] ? 1 : 0;
    });
    ['xp', 'marco', 'metros', 'inspiracao', 'inspiration', 'acOutros'].forEach(field => {
        if (out[field] === undefined || out[field] === null) return;
        const parsed = toFiniteNumber(out[field]);
        if (parsed === null || Math.abs(parsed) > 1000000000) {
            throw new ValidationError(`Campo ${field} deve ser numero dentro da faixa esperada.`);
        }
        out[field] = parsed;
    });
    if (out.money !== undefined && out.money !== null) {
        if (!isPlainObject(out.money)) throw new ValidationError('Campo money deve ser um objeto.');
        Object.entries(out.money).forEach(([key, value]) => {
            const parsed = toFiniteNumber(value);
            if (parsed === null || Math.abs(parsed) > 1000000000) {
                throw new ValidationError(`Moeda ${key} invalida.`);
            }
        });
    }
    return out;
}
// Exaustao: nivel e condicao andam juntos, venha a mudanca da ficha ou do VTT.
function syncExhaustion(data, changedFields) {
    const out = { ...data };
    const conditions = new Set(Array.isArray(out.conditions) ? out.conditions : []);
    const levelKnown = out.exhaustionLevel !== undefined && out.exhaustionLevel !== null && Number.isFinite(Number(out.exhaustionLevel));
    const levelChanged = !changedFields || changedFields.includes('exhaustionLevel');
    const conditionsChanged = !changedFields || changedFields.includes('conditions');
    if (levelKnown && levelChanged) {
        const level = Math.min(6, Math.max(0, Math.trunc(Number(out.exhaustionLevel))));
        out.exhaustionLevel = level;
        if (level > 0) conditions.add('exhaustion'); else conditions.delete('exhaustion');
    } else if (conditionsChanged) {
        if (conditions.has('exhaustion')) {
            // Ligar a condicao no token nao reduz um nivel ja gravado.
            if (!levelKnown || Number(out.exhaustionLevel) === 0) out.exhaustionLevel = 1;
        } else if (levelKnown && Number(out.exhaustionLevel) > 0) {
            // Desligar a condicao no token nao zera o nivel da ficha:
            // o nivel e a fonte da verdade e a condicao volta a acompanhar.
            conditions.add('exhaustion');
        } else {
            out.exhaustionLevel = 0;
        }
    } else if (!levelKnown) {
        out.exhaustionLevel = conditions.has('exhaustion') ? 1 : 0;
    }
    out.conditions = [...conditions];
    return out;
}
const PROTECTED_FICHA_FIELDS = ['conditions', 'description'];
// Campo interno da ficha e do servidor: cliente nao cria, nao altera e
// nao apaga, nem listando o nome em _changedFields sem mandar o valor.
// Sem esta trava, _changedFields: ['senhaHash'] apagava a senha legada
// e ['hpRev'] zerava o relogio de HP do VTT.
const CAMPOS_INTERNOS_FICHA = new Set([
    '_id', '__v', '_rev', '_baseRev', '_changedFields', 'senha', 'senhaHash',
    'passwordHash', 'hpRev', 'isMaster', 'createdAt', 'updatedAt',
    'planarAllyMap', 'planarAllyMaps', 'collapsedSections',
    '__proto__', 'constructor', 'prototype'
]);
function campoInternoFicha(field) {
    if (typeof field !== 'string' || !field) return true;
    const raiz = field.split('.')[0];
    return CAMPOS_INTERNOS_FICHA.has(field) || CAMPOS_INTERNOS_FICHA.has(raiz)
        || raiz.startsWith('_') || raiz.startsWith('$')
        || /^vtt/i.test(raiz) || /^planarally/i.test(raiz);
}
// Mescla por revisao. Sem _baseRev (cliente antigo) preserva condicoes e
// anotacoes do servidor. Com revisao velha aplica so os campos alterados.
function mergeFichaData(existing, incoming, baseRev, changedFields) {
    const currentRev = existing && Number.isFinite(Number(existing._rev)) ? Number(existing._rev) : 0;
    const changed = Array.isArray(changedFields)
        ? changedFields.filter(field => typeof field === 'string' && field && !campoInternoFicha(field))
        : null;
    const hasBaseRev = baseRev !== undefined && baseRev !== null && Number.isFinite(Number(baseRev));
    let merged = false;
    let result;
    if (!existing) {
        result = { ...incoming };
    } else if (hasBaseRev && Number(baseRev) === currentRev) {
        result = { ...incoming };
    } else if (changed) {
        merged = true;
        result = { ...existing };
        changed.forEach(field => {
            if (field === 'nome' || field === 'accountUsername') return;
            if (Object.prototype.hasOwnProperty.call(incoming, field)) result[field] = incoming[field];
            else delete result[field];
        });
    } else {
        merged = true;
        result = { ...incoming };
    }
    if (existing) {
        PROTECTED_FICHA_FIELDS.forEach(field => {
            const allowed = changed && (changed.includes(field)
                || (field === 'description' && changed.includes('description.anotacoesTopicos')));
            if (!allowed && existing[field] !== undefined) result[field] = existing[field];
        });
        if (!(changed && changed.includes('exhaustionLevel')) && existing.exhaustionLevel !== undefined) {
            result.exhaustionLevel = existing.exhaustionLevel;
        }
        if (existing.topics !== undefined && !(changed && changed.includes('topics'))) {
            result.topics = existing.topics;
        }
        if (existing.nome !== undefined) result.nome = existing.nome;
    }
    // Cliente antigo sem lista de campos nao desfaz exaustao vinda do VTT:
    // o nivel deriva das condicoes preservadas do servidor.
    result = syncExhaustion(result, existing && !changed ? [] : changed);
    result._rev = currentRev + 1;
    delete result._baseRev;
    delete result._changedFields;
    return { data: result, rev: result._rev, merged };
}
function mergePreferences(current, incoming) {
    const base = isPlainObject(current) ? current : {};
    const out = { ...base };
    Object.entries(incoming || {}).forEach(([key, value]) => {
        if (isPlainObject(value) && isPlainObject(base[key])) out[key] = { ...base[key], ...value };
        else out[key] = value;
    });
    return out;
}
function pruneLayoutData(layout, validNames) {
    const valid = new Map((validNames || []).map(name => [String(name).toLowerCase(), name]));
    const seen = new Set();
    const cleanList = (list) => (Array.isArray(list) ? list : [])
        .filter(name => typeof name === 'string' && valid.has(name.trim().toLowerCase()))
        .map(name => valid.get(name.trim().toLowerCase()))
        .filter(name => {
            const key = name.toLowerCase();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
    const folders = (Array.isArray(layout?.folders) ? layout.folders : []).map(folder => ({
        id: typeof folder?.id === 'string' ? folder.id : String(folder?.id || ''),
        name: typeof folder?.name === 'string' ? folder.name : '',
        items: cleanList(folder?.items)
    }));
    const uncategorized = cleanList(layout?.uncategorized);
    const listed = new Set([...folders.flatMap(folder => folder.items), ...uncategorized].map(name => name.toLowerCase()));
    const missing = (validNames || []).filter(name => !listed.has(String(name).toLowerCase()));
    return { folders, uncategorized: [...uncategorized, ...missing] };
}

// Campos que o overlay publico (portrait) pode ver, e nada alem disso.
function publicFichaSummary(ficha) {
    const obj = sanitizeFicha(ficha) || {};
    return {
        nome: obj.nome,
        personagem: obj.personagem,
        fotoPerfil: obj.fotoPerfil,
        vidaAtual: obj.vidaAtual,
        vidaTotalCalculada: obj.vidaTotalCalculada,
        vidaTempAtual: obj.vidaTempAtual,
        danoNecroAtual: obj.danoNecroAtual,
        deathSaves: obj.deathSaves,
        inspiracao: obj.inspiracao
    };
}

// --- RESUMO FICHAS MESTRE INICIO ---
// Resumo enxuto para a tela do mestre: monta campo a campo e nunca
// espalha a ficha inteira, entao senha, inventario, descricao e
// anotacoes ficam fora por construcao.
const CAMPOS_RESUMO_FICHAS_MESTRE = 'nome personagem jogador accountUsername fotoPerfil '
    + 'raca subRaca niveisClasses subclasses ordemClasses vidaAtual vidaTotalCalculada '
    + 'vidaTempAtual danoNecroAtual classeArmadura atributos iniciativaBonus metros '
    + 'velocidade conditions exhaustionLevel inspiracao inspiration deathSaves '
    + 'spellSlots customResources classResources spells updatedAt';
const NOMES_CLASSES_RESUMO = Object.freeze({
    'artifice': 'Artífice',
    'barbaro': 'Bárbaro',
    'bardo': 'Bardo',
    'blood hunter': 'Caçador de Sangue',
    'bruxo': 'Bruxo',
    'clerigo': 'Clérigo',
    'druida': 'Druida',
    'feiticeiro': 'Feiticeiro',
    'guerreiro': 'Guerreiro',
    'ladino': 'Ladino',
    'mago': 'Mago',
    'monge': 'Monge',
    'paladino': 'Paladino',
    'patrulheiro': 'Patrulheiro'
});
function textoResumo(valor, maximo = 120) {
    return typeof valor === 'string' ? valor.trim().slice(0, maximo) : '';
}
function numeroResumo(valor, padrao = 0) {
    const numero = toFiniteNumber(valor);
    return numero === null ? padrao : numero;
}
function inteiroResumo(valor, padrao = 0) {
    return Math.trunc(numeroResumo(valor, padrao));
}
function verdadeResumo(valor) {
    return valor === true || valor === 1 || valor === 'true';
}
function chaveClasseResumo(id) {
    return String(id || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function classesResumo(ficha) {
    const niveis = isPlainObject(ficha.niveisClasses) ? ficha.niveisClasses : {};
    const subclasses = isPlainObject(ficha.subclasses) ? ficha.subclasses : {};
    const ids = [];
    const vistos = new Set();
    const adicionarId = (id) => {
        if (typeof id !== 'string' || !id.trim() || vistos.has(id)) return;
        if (!Object.prototype.hasOwnProperty.call(niveis, id)) return;
        vistos.add(id);
        ids.push(id);
    };
    if (Array.isArray(ficha.ordemClasses)) ficha.ordemClasses.forEach(adicionarId);
    Object.keys(niveis).forEach(adicionarId);
    return ids.map(id => {
        const nivel = inteiroResumo(niveis[id]);
        let subclasseBruta = subclasses[id];
        if (subclasseBruta === undefined) {
            const chave = chaveClasseResumo(id);
            const chaveSub = Object.keys(subclasses)
                .find(candidata => chaveClasseResumo(candidata) === chave);
            if (chaveSub) subclasseBruta = subclasses[chaveSub];
        }
        const subclasse = isPlainObject(subclasseBruta)
            ? textoResumo(subclasseBruta.nome || subclasseBruta.name)
            : textoResumo(subclasseBruta);
        const idLimpo = textoResumo(id, 80);
        return {
            id: idLimpo,
            nome: NOMES_CLASSES_RESUMO[chaveClasseResumo(id)] || idLimpo,
            nivel,
            subclasse
        };
    }).filter(classe => classe.id && classe.nivel > 0);
}
function condicoesResumo(valor) {
    const nomes = [];
    const vistos = new Set();
    const adicionar = (nome) => {
        const limpo = textoResumo(nome, 80);
        if (!limpo || vistos.has(limpo.toLowerCase())) return;
        vistos.add(limpo.toLowerCase());
        nomes.push(limpo);
    };
    if (Array.isArray(valor)) {
        valor.forEach(item => {
            if (typeof item === 'string') { adicionar(item); return; }
            if (!isPlainObject(item) || item.active === false || item.ativo === false) return;
            adicionar(item.name || item.nome || item.id || item.key
                || item.condicao || item.condition);
        });
    } else if (isPlainObject(valor)) {
        if (typeof valor.name === 'string' || typeof valor.nome === 'string'
            || typeof valor.id === 'string') {
            if (valor.active !== false && valor.ativo !== false) {
                adicionar(valor.name || valor.nome || valor.id);
            }
        } else {
            Object.entries(valor).forEach(([nome, ativo]) => {
                if (!ativo) return;
                if (isPlainObject(ativo) && (ativo.active === false || ativo.ativo === false)) return;
                adicionar(nome);
            });
        }
    } else if (typeof valor === 'string') {
        adicionar(valor);
    }
    return nomes.slice(0, 50);
}
function deathSavesResumo(valor) {
    const base = isPlainObject(valor) ? valor : {};
    const ler = (campo, alternativo) => {
        const bruto = base[campo] !== undefined ? base[campo] : base[alternativo];
        if (Array.isArray(bruto)) {
            const lista = bruto.slice(0, 3).map(item => verdadeResumo(item));
            while (lista.length < 3) lista.push(false);
            return lista;
        }
        const quantidade = Math.min(3, Math.max(0, inteiroResumo(bruto)));
        return [0, 1, 2].map(indice => indice < quantidade);
    };
    const successesList = ler('successes', 'sucessos');
    const failuresList = ler('failures', 'falhas');
    const successes = successesList.filter(Boolean).length;
    const failures = failuresList.filter(Boolean).length;
    // A ficha grava listas de booleanos; o painel le contagens. Os dois
    // formatos vao juntos para nenhum consumidor precisar adivinhar.
    return {
        successes,
        failures,
        sucessos: successes,
        falhas: failures,
        successesList,
        failuresList
    };
}
// Restantes de um espaco ou recurso: status gravado manda (false e
// disponivel, vaga sem status tambem); sem status, total menos used.
function restantesSlotResumo(slot, total) {
    if (isPlainObject(slot) && Array.isArray(slot.status) && slot.status.length > 0) {
        const disponiveis = slot.status.slice(0, total).filter(item => !item).length;
        const semStatus = Math.max(0, total - slot.status.length);
        return Math.min(total, disponiveis + semStatus);
    }
    const usados = isPlainObject(slot)
        ? inteiroResumo(slot.used !== undefined ? slot.used : slot.gasto)
        : 0;
    return Math.min(total, Math.max(0, total - usados));
}
function espacosResumo(spellSlots) {
    if (!isPlainObject(spellSlots)) return [];
    const espacos = [];
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 'pact', 'pact_alma'].forEach(circulo => {
        const bruto = spellSlots[String(circulo)];
        if (bruto === undefined || bruto === null) return;
        const slot = Array.isArray(bruto) ? { status: bruto }
            : isPlainObject(bruto) ? bruto
            : toFiniteNumber(bruto) !== null ? { max: bruto } : null;
        if (!slot) return;
        // Circulo comum grava o total no tamanho de status (max fica 0);
        // pacto grava max. Max positivo manda, senao vale o status.
        const maxGravado = inteiroResumo(
            slot.max !== undefined ? slot.max
                : slot.total !== undefined ? slot.total
                : slot.maximo !== undefined ? slot.maximo : slot.qtd);
        const tamanhoStatus = Array.isArray(slot.status) ? slot.status.length : 0;
        const total = Math.min(999, Math.max(0, maxGravado > 0 ? maxGravado : tamanhoStatus));
        if (total <= 0) return;
        const restantes = restantesSlotResumo(slot, total);
        if (circulo === 'pact' || circulo === 'pact_alma') {
            // Pacto nao e circulo comum: rotulo pronto evita texto como
            // "pact" seguido de ordinal no painel. Bruxo e Alma Profana
            // sao reservas separadas e vao em entradas separadas.
            const nivelBruto = inteiroResumo(
                slot.level !== undefined ? slot.level
                    : slot.nivel !== undefined ? slot.nivel : slot.circulo);
            const nivel = nivelBruto >= 1 && nivelBruto <= 9 ? nivelBruto : null;
            const fonte = circulo === 'pact' ? 'Pacto do Bruxo' : 'Pacto da Alma Profana';
            espacos.push({
                circulo,
                tipo: circulo,
                fonte,
                nivel,
                rotulo: nivel ? `${fonte} (${nivel}\u00ba c\u00edrculo)` : fonte,
                total,
                restantes
            });
            return;
        }
        espacos.push({
            circulo,
            tipo: 'comum',
            nivel: circulo,
            rotulo: `${circulo}\u00ba c\u00edrculo`,
            total,
            restantes
        });
    });
    return espacos;
}
function recursosResumo(ficha) {
    const recursos = [];
    const spellSlots = isPlainObject(ficha.spellSlots) ? ficha.spellSlots : {};
    const adicionar = (nome, restantes, maximo) => {
        const nomeLimpo = textoResumo(nome);
        const maximoLimpo = Math.min(99999, inteiroResumo(maximo));
        if (!nomeLimpo || maximoLimpo <= 0 || recursos.length >= 50) return;
        recursos.push({
            nome: nomeLimpo,
            restantes: Math.min(maximoLimpo, Math.max(0, inteiroResumo(restantes))),
            maximo: maximoLimpo
        });
    };
    if (Array.isArray(ficha.customResources)) {
        ficha.customResources.forEach((recurso, indice) => {
            if (!isPlainObject(recurso)) return;
            const maximo = recurso.max !== undefined ? recurso.max
                : recurso.maximo !== undefined ? recurso.maximo : recurso.total;
            const maximoNumero = inteiroResumo(maximo);
            if (maximoNumero <= 0) return;
            let restantes;
            const direto = recurso.restantes !== undefined ? recurso.restantes
                : recurso.current !== undefined ? recurso.current : recurso.atual;
            if (toFiniteNumber(direto) !== null) {
                restantes = inteiroResumo(direto);
            } else {
                const slotBruto = spellSlots[`custom_${indice}`];
                const slot = Array.isArray(slotBruto) ? { status: slotBruto }
                    : isPlainObject(slotBruto) ? slotBruto : null;
                restantes = slot
                    ? restantesSlotResumo(slot, maximoNumero)
                    : maximoNumero - inteiroResumo(
                        recurso.used !== undefined ? recurso.used : recurso.gasto);
            }
            adicionar(recurso.name || recurso.nome, restantes, maximoNumero);
        });
    }
    // Recursos nomeados gravados em spellSlots (Ki, Furia e afins): o
    // total e o max gravado ou o tamanho da lista de status.
    const recursosSpellSlots = {
        ki: 'Ki',
        furia: 'F\u00faria',
        sorcery: 'Pontos de Feiti\u00e7aria',
        mutagen: 'Mutag\u00eanicos',
        blood_curse: 'Maldi\u00e7\u00f5es de Sangue',
        infusions: 'Itens Infundidos'
    };
    Object.entries(recursosSpellSlots).forEach(([chave, nome]) => {
        const bruto = spellSlots[chave];
        if (bruto === undefined || bruto === null) return;
        const slot = Array.isArray(bruto) ? { status: bruto }
            : isPlainObject(bruto) ? bruto
            : toFiniteNumber(bruto) !== null ? { max: bruto } : null;
        if (!slot) return;
        const maxGravado = inteiroResumo(
            slot.max !== undefined ? slot.max
                : slot.total !== undefined ? slot.total
                : slot.maximo !== undefined ? slot.maximo : slot.qtd);
        const tamanhoStatus = Array.isArray(slot.status) ? slot.status.length : 0;
        const total = Math.min(999, Math.max(0, maxGravado > 0 ? maxGravado : tamanhoStatus));
        if (total <= 0) return;
        adicionar(nome, restantesSlotResumo(slot, total), total);
    });
    // Recursos de classe com maximo derivavel do nivel e do atributo.
    // O gasto vem de classResources[chave].used, como na ficha.
    const niveis = isPlainObject(ficha.niveisClasses) ? ficha.niveisClasses : {};
    const atributos = isPlainObject(ficha.atributos) ? ficha.atributos : {};
    const nivelDe = (chave) => Math.max(0, inteiroResumo(niveis[chave]));
    const modDe = (chave) => Math.floor((numeroResumo(atributos[chave], 10) - 10) / 2);
    const gastoClasse = (chave) => {
        const registro = isPlainObject(ficha.classResources) ? ficha.classResources[chave] : null;
        return isPlainObject(registro) ? Math.max(0, inteiroResumo(registro.used)) : 0;
    };
    const derivados = [];
    if (nivelDe('bardo') >= 1) derivados.push(['bardo-inspiracao', 'Inspira\u00e7\u00e3o de Bardo', Math.max(1, modDe('n4'))]);
    if (nivelDe('clerigo') >= 2) derivados.push(['clerigo-canalizar', 'Canalizar Divindade', nivelDe('clerigo') >= 18 ? 3 : nivelDe('clerigo') >= 6 ? 2 : 1]);
    if (nivelDe('druida') >= 2 && nivelDe('druida') < 20) derivados.push(['druida-forma-selvagem', 'Forma Selvagem', 2]);
    if (nivelDe('guerreiro') >= 1) derivados.push(['guerreiro-retomar-folego', 'Retomar o F\u00f4lego', 1]);
    if (nivelDe('guerreiro') >= 2) derivados.push(['guerreiro-surto', 'Surto de A\u00e7\u00e3o', nivelDe('guerreiro') >= 17 ? 2 : 1]);
    if (nivelDe('guerreiro') >= 9) derivados.push(['guerreiro-indomavel', 'Indom\u00e1vel', nivelDe('guerreiro') >= 17 ? 3 : nivelDe('guerreiro') >= 13 ? 2 : 1]);
    if (nivelDe('paladino') >= 1) derivados.push(['paladino-sentido-divino', 'Sentido Divino', 1 + Math.max(0, modDe('n4'))]);
    if (nivelDe('paladino') >= 2) derivados.push(['paladino-cura-pelas-maos', 'Cura pelas M\u00e3os (PV)', nivelDe('paladino') * 5]);
    if (nivelDe('paladino') >= 3) derivados.push(['paladino-canalizar', 'Canalizar Divindade (Paladino)', 1]);
    if (nivelDe('artifice') >= 7) derivados.push(['artifice-lampejo', 'Lampejo de Genialidade', Math.max(1, modDe('n5'))]);
    if (nivelDe('ladino') >= 20) derivados.push(['ladino-golpe-de-sorte', 'Golpe de Sorte', 1]);
    derivados.forEach(([chave, nome, maximo]) => {
        adicionar(nome, maximo - gastoClasse(chave), maximo);
    });
    // classResources da ficha atual guarda so o gasto (used), sem nome
    // nem maximo: so entra quando der para ler os dois com seguranca.
    const entradasClasse = Array.isArray(ficha.classResources)
        ? ficha.classResources.map(recurso => [null, recurso])
        : isPlainObject(ficha.classResources) ? Object.entries(ficha.classResources) : [];
    entradasClasse.forEach(([chave, recurso]) => {
        if (!isPlainObject(recurso)) return;
        const maximo = recurso.max !== undefined ? recurso.max
            : recurso.maximo !== undefined ? recurso.maximo : recurso.total;
        const maximoNumero = inteiroResumo(maximo);
        if (maximoNumero <= 0) return;
        const direto = recurso.restantes !== undefined ? recurso.restantes
            : recurso.current !== undefined ? recurso.current : recurso.atual;
        const restantes = toFiniteNumber(direto) !== null
            ? inteiroResumo(direto)
            : maximoNumero - inteiroResumo(
                recurso.used !== undefined ? recurso.used : recurso.gasto);
        adicionar(recurso.nome || recurso.name || chave, restantes, maximoNumero);
    });
    return recursos.slice(0, 50);
}
function magiasPreparadasResumo(spells) {
    if (!Array.isArray(spells)) return [];
    return spells
        .filter(magia => isPlainObject(magia)
            && (verdadeResumo(magia.active) || verdadeResumo(magia.alwaysPrepared)))
        .map(magia => ({
            nome: textoResumo(magia.name || magia.nome),
            circulo: Math.min(9, Math.max(0, inteiroResumo(
                magia.levelNumber !== undefined ? magia.levelNumber
                    : magia.level !== undefined ? magia.level
                    : magia.circulo !== undefined ? magia.circulo : magia.nivel))),
            classe: textoResumo(magia.spellClass || magia.classe || magia.class, 80)
        }))
        .filter(magia => magia.nome)
        .slice(0, 200);
}
function montarResumoFichaMestre(fichaBruta) {
    const ficha = fichaBruta && typeof fichaBruta.toObject === 'function'
        ? fichaBruta.toObject()
        : isPlainObject(fichaBruta) ? fichaBruta : {};
    const classes = classesResumo(ficha);
    const condicoes = condicoesResumo(ficha.conditions);
    const atributos = isPlainObject(ficha.atributos) ? ficha.atributos : {};
    const destreza = numeroResumo(atributos.n2, 10);
    const iniciativa = Math.floor((destreza - 10) / 2) + inteiroResumo(ficha.iniciativaBonus);
    const exaustaoBruta = toFiniteNumber(ficha.exhaustionLevel);
    const exaustao = exaustaoBruta === null
        ? (condicoes.includes('exhaustion') ? 1 : 0)
        : Math.min(6, Math.max(0, Math.trunc(exaustaoBruta)));
    const inspiracaoBruta = ficha.inspiracao !== undefined ? ficha.inspiracao : ficha.inspiration;
    const inspiracao = typeof inspiracaoBruta === 'boolean' ? inspiracaoBruta
        : toFiniteNumber(inspiracaoBruta) !== null ? numeroResumo(inspiracaoBruta) : false;
    const metros = toFiniteNumber(ficha.metros);
    const velocidadeBruta = metros === null ? toFiniteNumber(ficha.velocidade) : metros;
    let atualizadoEm = null;
    if (ficha.updatedAt instanceof Date || typeof ficha.updatedAt === 'string'
        || typeof ficha.updatedAt === 'number') {
        const data = new Date(ficha.updatedAt);
        if (!Number.isNaN(data.getTime())) atualizadoEm = data.toISOString();
    }
    return {
        nome: textoResumo(ficha.nome),
        personagem: textoResumo(ficha.personagem),
        jogador: textoResumo(ficha.jogador),
        accountUsername: textoResumo(ficha.accountUsername),
        fotoPerfil: typeof ficha.fotoPerfil === 'string' && ficha.fotoPerfil.length <= 300000
            ? ficha.fotoPerfil : '',
        raca: textoResumo(ficha.raca),
        subRaca: textoResumo(ficha.subRaca),
        classes,
        nivelTotal: classes.reduce((total, classe) => total + classe.nivel, 0),
        vidaAtual: numeroResumo(ficha.vidaAtual),
        vidaMaxima: numeroResumo(ficha.vidaTotalCalculada),
        vidaTemp: numeroResumo(ficha.vidaTempAtual),
        danoNecro: numeroResumo(ficha.danoNecroAtual),
        ca: numeroResumo(ficha.classeArmadura),
        iniciativa,
        velocidade: Math.max(0, velocidadeBruta === null ? 0 : velocidadeBruta),
        condicoes,
        exaustao,
        inspiracao,
        deathSaves: deathSavesResumo(ficha.deathSaves),
        espacos: espacosResumo(ficha.spellSlots),
        recursos: recursosResumo(ficha),
        magiasPreparadas: magiasPreparadasResumo(ficha.spells),
        atualizadoEm
    };
}
async function responderResumoFichasMestre(req, res, buscarFichas) {
    if (!req.account || !req.account.isMaster) {
        return responderForbidden(res);
    }
    try {
        const fichas = await buscarFichas();
        const resumos = (Array.isArray(fichas) ? fichas : [])
            .map(montarResumoFichaMestre)
            .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
        return res.json({ fichas: resumos });
    } catch (error) {
        console.error('Erro ao buscar resumo das fichas:', error.message);
        return res.status(500).json({ error: 'Erro ao buscar resumo das fichas.' });
    }
}
// --- RESUMO FICHAS MESTRE FIM ---

function portraitRoom(nome) {
    return `portrait:${String(nome || '').toLowerCase()}`;
}

// Ficha completa so para o dono (sala do personagem) e mestres;
// o overlay publico recebe apenas o resumo.
function emitFichaAtualizada(ficha) {
    const obj = sanitizeFicha(ficha);
    if (!obj) return;
    if (obj._id) io.to(characterRoom(String(obj._id))).emit('ficha_atualizada', obj);
    io.to('masters').emit('ficha_atualizada', obj);
    io.to(portraitRoom(obj.nome)).emit('ficha_atualizada', publicFichaSummary(obj));
}

// --- CONFIGURAÇÃO DO APP ---
const app = express();
const server = http.createServer(app);
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
});

const io = new Server(server, { cors: corsOptions });
app.use(cors(corsOptions));
// O backend nao serve arquivos estaticos (o front e hospedado fora).
// Resposta de API nao fica em cache compartilhado: conta, ficha e
// painel sempre frescos. Catalogo define o cache dele na rota.
app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/catalog/')) {
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('Vary', 'Authorization');
    }
    next();
});

// Compressao gzip com o zlib do proprio Node, sem dependencia nova.
app.use((req, res, next) => {
    const originalSend = res.send.bind(res);
    res.send = (body) => {
        const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
        const isText = typeof body === 'string' || Buffer.isBuffer(body);
        const type = String(res.getHeader('Content-Type') || '');
        if (!acceptsGzip || !isText || res.getHeader('Content-Encoding')
            || (type && !/(json|text|javascript|xml)/i.test(type))) {
            return originalSend(body);
        }
        const buffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
        if (buffer.length < 1024) return originalSend(body);
        const compressed = zlib.gzipSync(buffer);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.removeHeader('Content-Length');
        return originalSend(compressed);
    };
    next();
});

// Corpo grande so onde foto/galeria em base64 realmente vai (ficha e pins).
const LARGE_BODY_PATHS = new Set(['/api/save-ficha', '/api/criar-ficha', '/api/mapa-pins']);
app.use((req, res, next) => {
    const limit = LARGE_BODY_PATHS.has(req.path) ? '25mb' : '1mb';
    express.json({ limit })(req, res, (err) => {
        if (err) return next(err);
        express.urlencoded({ limit: '1mb', extended: true })(req, res, next);
    });
});
app.use((err, req, res, next) => {
    if (err && err.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Corpo da requisicao grande demais.' });
    }
    if (err && err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'JSON invalido.' });
    }
    next(err);
});

// --- CONEXÃO COM O MONGODB ---
const mongoURI = process.env.MONGO_URI; 

if (!mongoURI) {
    console.log("⚠️ AVISO: Rodando sem Banco de Dados (MONGO_URI não encontrado).");
} else {
    mongoose.connect(mongoURI)
        .then(() => console.log("✅ Conectado ao MongoDB com sucesso!"))
        .catch(err => console.error("❌ Erro ao conectar no MongoDB:", err));
}

// --- MODELOS ---
// Account model: users who own one or more fichas (characters)
const AccountSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true },
    isMaster: { type: Boolean, default: false },
    // Conta antiga sem status e ativa. Conta nova com o banco ja povoado
    // nasce 'pending' e so entra depois que o mestre aprova no painel.
    status: { type: String, enum: ['active', 'pending'], default: 'active' },
    email: { type: String, default: '' },
    // Troca de senha incrementa: token antigo (tv menor, ou sem tv depois
    // da primeira troca) deixa de valer. Token sem tv vale como tv 0.
    tokenVersion: { type: Number, default: 0 },
    preferences: { type: mongoose.Schema.Types.Mixed, default: {} },
    characters: [{ type: String }],
    // So a primeira conta do banco carrega true. O indice parcial unico
    // abaixo e a trava da corrida de registro: dois pedidos simultaneos
    // num banco vazio nao viram dois mestres, o segundo perde no banco
    // e entra como pendente. Conta comum nao grava o campo.
    primeiraConta: { type: Boolean }
}, { timestamps: true });
// Unicidade sem caixa no banco (collation strength 2: caixa nao
// distingue, acento distingue). Sem isso, "Pedro" e "pedro" coexistiam
// quando os dois registros passavam pela checagem ao mesmo tempo.
AccountSchema.index({ username: 1 }, {
    unique: true,
    collation: { locale: 'pt', strength: 2 },
    name: 'username_sem_caixa_unico'
});
AccountSchema.index({ primeiraConta: 1 }, {
    unique: true,
    partialFilterExpression: { primeiraConta: true },
    name: 'primeira_conta_unica'
});
const Account = mongoose.model('Account', AccountSchema);

const CONDITION_IDS = Object.freeze([
    'blinded', 'charmed', 'deafened', 'frightened', 'grappled', 'incapacitated',
    'invisible', 'paralyzed', 'petrified', 'poisoned', 'prone', 'restrained',
    'stunned', 'unconscious', 'exhaustion', 'concentrating'
]);

// Ficha (character) may be linked to an account via `accountUsername` field
const FichaSchema = new mongoose.Schema({
    nome: { type: String, required: true, unique: true },
    senha: { type: String },
    senhaHash: { type: String },
    accountUsername: { type: String },
    conditions: {
        type: [{ type: String, enum: CONDITION_IDS }],
        default: []
    },
    _rev: { type: Number, default: 0 },
    exhaustionLevel: { type: Number, default: 0, min: 0, max: 6 },
}, { strict: false });
// Mesmo cuidado da conta: nome de ficha unico sem caixa no banco,
// para "Ana" e "ana" nao nascerem juntas numa corrida de criacao.
FichaSchema.index({ nome: 1 }, {
    unique: true,
    collation: { locale: 'pt', strength: 2 },
    name: 'nome_ficha_sem_caixa_unico'
});
const Ficha = mongoose.model('Ficha', FichaSchema);
// Banco antigo com duplicata por caixa faz o indice novo falhar na
// criacao. Isso nao pode derrubar o servidor: avisa no log e a limpeza
// das duplicatas e manual, com o indice valendo no proximo boot.
[Account, Ficha].forEach(modelo => {
    modelo.on('index', error => {
        if (error) {
            console.warn(`AVISO: indice de ${modelo.modelName} nao criado (${error.message}). `
                + 'Se houver nome duplicado mudando so a caixa, limpe a duplicata e reinicie.');
        }
    });
});

// Audit log schema to record important actions
const AuditSchema = new mongoose.Schema({
    actorId: String,
    actorUsername: String,
    ip: String,
    action: String,
    targetName: String,
    details: mongoose.Schema.Types.Mixed
}, { timestamps: true });
const Audit = mongoose.model('Audit', AuditSchema);

async function auditLog(reqAccount, reqObj, action, targetName, details) {
    try {
        const entry = new Audit({
            actorId: reqAccount ? reqAccount.id : null,
            actorUsername: reqAccount ? reqAccount.username : (reqObj && reqObj.username) || null,
            ip: (reqObj && reqObj.ip) || null,
            action,
            targetName,
            details: details || {}
        });
        await entry.save();
    } catch (e) { console.warn('Falha ao gravar audit log', e.message); }
}

function canEditFicha(account, ficha) {
    // Ficha orfa (sem accountUsername) nao e de todo mundo: so o mestre
    // mexe nela e decide o dono. Player nao reivindica nem sobrescreve.
    return !!account && !!ficha && (
        account.isMaster ||
        (!!ficha.accountUsername
            && ficha.accountUsername.toLowerCase() === String(account.username || '').toLowerCase())
    );
}

function characterRoom(characterId) {
    return `character:${characterId}`;
}

// Inventario rapido do VTT derivado da ficha: itens equipados e magias
// preparadas (mesmos filtros da aba Combate), com teto de 30 nomes de
// ate 120 caracteres, que e o limite aceito pelo servidor do VTT.
function derivarInventarioRapido(ficha) {
    const nomes = [];
    const vistos = new Set();
    const adicionar = (valor) => {
        if (typeof valor !== 'string') return;
        const nome = valor.trim().slice(0, 120);
        if (!nome) return;
        const chave = nome.toLowerCase();
        if (vistos.has(chave)) return;
        vistos.add(chave);
        nomes.push(nome);
    };
    if (Array.isArray(ficha.inventory)) {
        ficha.inventory.filter(item => item && item.equip === true)
            .forEach(item => adicionar(item.name));
    }
    if (Array.isArray(ficha.spells)) {
        ficha.spells.filter(spell => spell && spell.active === true)
            .forEach(spell => adicionar(spell.name));
    }
    if (!nomes.length && Array.isArray(ficha.inventarioRapido)) {
        ficha.inventarioRapido.forEach(adicionar);
    }
    return nomes.slice(0, 30);
}

// HP vindo do VTT sempre dentro dos limites da ficha.
function clampHpFicha(ficha, vidaAtual, vidaTempAtual) {
    const maximoBruto = Number(ficha.vidaTotalCalculada);
    const maximo = Number.isFinite(maximoBruto) && maximoBruto > 0
        ? Math.floor(maximoBruto) : null;
    let vida = Math.floor(Number(vidaAtual));
    if (!Number.isFinite(vida)) vida = 0;
    vida = Math.max(0, vida);
    if (maximo !== null) vida = Math.min(vida, maximo);
    let temp = Math.floor(Number(vidaTempAtual));
    if (!Number.isFinite(temp)) temp = 0;
    temp = Math.max(0, temp);
    return { vidaAtual: vida, vidaTempAtual: temp };
}

// Deslocamento de caminhada da ficha, com unidade, para o custo de
// movimento do VTT. Campo real da ficha e `metros` (base em metros,
// vindo da raca ou digitado), mais o bonus das habilidades ativas com
// speedBonus, mesma conta que a ficha mostra em atualizarDeslocamento.
// Vai como texto com unidade ("9m") porque numero puro no cliente do
// VTT conta na unidade da cena e viraria 9 pes numa cena em pes.
// Ficha antiga sem metros nem bonus devolve null e o VTT mantem o
// deslocamento que ja tinha, sem inventar valor.
function deslocamentoDaFicha(ficha) {
    const base = parseFloat(String(ficha.metros ?? '').replace(',', '.'));
    let bonus = 0;
    const habilidades = Array.isArray(ficha.abilities) ? ficha.abilities : [];
    for (const habilidade of habilidades) {
        if (!habilidade || !habilidade.active || !habilidade.speedBonus) continue;
        const limpo = String(habilidade.speedBonus).replace(',', '.').replace(/[^0-9.-]/g, '');
        const valor = parseFloat(limpo);
        if (Number.isFinite(valor)) bonus += valor;
    }
    if (!Number.isFinite(base) && bonus === 0) return null;
    const total = (Number.isFinite(base) ? base : 0) + bonus;
    if (!Number.isFinite(total) || total <= 0) return null;
    const limitado = Math.min(300, Math.round(total * 100) / 100);
    return `${limitado}m`;
}

// Retrato da ficha que o VTT usa no token: nome, vida, CA, condicoes,
// nivel de exaustao, deslocamento,
// inventario rapido e anotacoes. Um so lugar monta, para o sync e o
// associar nao divergirem.
function payloadFichaVtt(ficha) {
    return {
        characterId: String(ficha._id),
        nome: ficha.nome,
        personagem: ficha.personagem || ficha.nome,
        vidaAtual: ficha.vidaAtual,
        vidaTotalCalculada: ficha.vidaTotalCalculada,
        vidaTempAtual: ficha.vidaTempAtual,
        conditions: Array.isArray(ficha.conditions) ? ficha.conditions : [],
        exhaustionLevel: Math.min(6, Math.max(0, Math.trunc(Number(ficha.exhaustionLevel) || 0))),
        classeArmadura: ficha.classeArmadura,
        deslocamento: deslocamentoDaFicha(ficha),
        inventarioRapido: derivarInventarioRapido(ficha),
        anotacoes: ficha.description?.anotacoes || '',
        anotacoesTopicos: Array.isArray(ficha.description?.anotacoesTopicos)
            ? ficha.description.anotacoesTopicos
            : []
    };
}

// Payload ficha -> token enriquecido: mantem tudo do payloadFichaVtt
// (incluindo deslocamento) e soma foto, velocidade, iniciativa, death
// saves, inspiracao, recursos, espacos e dano necrotico, no formato do
// resumo do mestre. Campo desconhecido e ignorado por VTT antigo.
function montarPayloadSyncFicha(fichaBruta) {
    const ficha = fichaBruta && typeof fichaBruta.toObject === 'function'
        ? fichaBruta.toObject() : (fichaBruta || {});
    const resumo = montarResumoFichaMestre(ficha);
    const foto = typeof ficha.fotoPerfil === 'string' && ficha.fotoPerfil.length <= 2000000
        ? ficha.fotoPerfil : '';
    const iniciativaAtual = toFiniteNumber(ficha.iniciativaAtual);
    return {
        ...payloadFichaVtt(ficha),
        fotoPerfil: foto,
        foto: foto,
        danoNecroAtual: ficha.danoNecroAtual,
        exhaustionLevel: resumo.exaustao,
        velocidade: resumo.velocidade,
        metros: resumo.velocidade,
        iniciativa: iniciativaAtual === null ? resumo.iniciativa : iniciativaAtual,
        iniciativaAtual,
        iniciativaBonus: inteiroResumo(ficha.iniciativaBonus),
        deathSaves: resumo.deathSaves,
        inspiracao: resumo.inspiracao,
        espacos: resumo.espacos,
        recursos: resumo.recursos
    };
}

async function syncFichaToPlanarAlly(ficha) {
    if (!SSO_SECRET) return false;
    try {
        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/sync-ficha`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify(montarPayloadSyncFicha(ficha)),
            signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) {
            console.warn(`PlanarAlly rejeitou a sincronização da ficha (HTTP ${response.status}).`);
            return false;
        }
        const personagemNome = ficha.personagem || ficha.nome;
        const fichaSalva = await Ficha.findById(ficha._id);
        if (fichaSalva) {
            const links = [
                ...(Array.isArray(fichaSalva.planarAllyMaps) ? fichaSalva.planarAllyMaps : []),
                fichaSalva.planarAllyMap
            ].filter(Boolean);
            let changed = false;
            links.forEach(link => {
                if (link.personagem !== personagemNome) {
                    link.personagem = personagemNome;
                    changed = true;
                }
            });
            if (changed) {
                const linksByKey = new Map();
                links.forEach(link => {
                    const key = [link.creator, link.room_name, String(link.location_id)].join('\u0000');
                    linksByKey.set(key, link);
                });
                const savedLinks = Array.from(linksByKey.values());
                const savedMap = savedLinks.length
                    ? savedLinks[savedLinks.length - 1]
                    : undefined;
                await Ficha.findByIdAndUpdate(
                    ficha._id,
                    { $set: { planarAllyMaps: savedLinks, planarAllyMap: savedMap } },
                    { runValidators: false }
                );
            }
        }
        return true;
    } catch (error) {
        console.warn('Falha ao sincronizar ficha com PlanarAlly:', error.message);
        return false;
    }
}

// Sincronizacao com o VTT nunca trava o salvamento: fila por ficha,
// novas tentativas com espera crescente e registro de falha no log e na auditoria.
const planarAllySyncQueue = new Map();
function schedulePlanarAllySync(ficha, reqAccount, ip) {
    if (!SSO_SECRET || !ficha || !ficha._id) return false;
    const key = String(ficha._id);
    const snapshot = typeof ficha.toObject === 'function' ? ficha.toObject() : { ...ficha };
    const previous = planarAllySyncQueue.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(async () => {
        const delays = [0, 500, 1500];
        for (let attempt = 0; attempt < delays.length; attempt++) {
            if (delays[attempt]) await new Promise(resolve => setTimeout(resolve, delays[attempt]));
            const ok = await syncFichaToPlanarAlly(snapshot);
            if (ok) return;
            console.warn(`Falha na sincronizacao com o VTT (tentativa ${attempt + 1} de ${delays.length}) da ficha ${snapshot.nome || key}.`);
        }
        await auditLog(reqAccount || null, { ip: ip || null }, 'planarally_sync_failed', snapshot.nome || key, { attempts: delays.length });
    });
    planarAllySyncQueue.set(key, run);
    run.finally(() => {
        if (planarAllySyncQueue.get(key) === run) planarAllySyncQueue.delete(key);
    });
    return true;
}

// Vinculo com o VTT mora na ficha em planarAllyMap e planarAllyMaps
// (e qualquer campo vtt* que venha a existir). Renomear, desvincular,
// apagar a ficha ou apagar a conta revoga no VTT e limpa esses campos,
// para acesso antigo nao continuar valendo com nome ou dono trocado.
function vinculosVTTDaFicha(ficha) {
    if (!ficha) return [];
    const obj = typeof ficha.toObject === 'function' ? ficha.toObject() : ficha;
    const porChave = new Map();
    [...(Array.isArray(obj.planarAllyMaps) ? obj.planarAllyMaps : []), obj.planarAllyMap]
        .filter(Boolean)
        .forEach(link => {
            const chave = [link.creator, link.room_name, String(link.location_id),
                String(link.username || '').toLowerCase(),
                String(link.personagem || '').toLowerCase()].join('\u0000');
            porChave.set(chave, link);
        });
    return [...porChave.values()];
}
function unsetVinculoVTT(ficha) {
    const unset = { planarAllyMap: 1, planarAllyMaps: 1 };
    const lista = Array.isArray(ficha) ? ficha : [ficha];
    lista.forEach(item => {
        const obj = item && typeof item.toObject === 'function' ? item.toObject() : item;
        if (obj && typeof obj === 'object') {
            Object.keys(obj).forEach(chave => {
                if (/^vtt/i.test(chave) || /^planarally/i.test(chave)) unset[chave] = 1;
            });
        }
    });
    return unset;
}
// Melhor esforco: falha do VTT nao trava a operacao no site, mas fica
// registrada no log e na contagem devolvida. O campo local e limpo pelo
// chamador na mesma escrita, entao o site nao aponta mais para o token.
async function revogarVinculosVTT(ficha, opcoes = {}) {
    const links = vinculosVTTDaFicha(ficha);
    const resultado = { vinculos: links.length, revogados: 0, falhas: 0 };
    if (!links.length) return resultado;
    if (!SSO_SECRET) {
        resultado.falhas = links.length;
        console.warn('Vinculo VTT nao revogado no servidor do grid: SSO_SECRET nao configurado. Campos locais serao limpos.');
        return resultado;
    }
    let outrasFichas = [];
    try {
        outrasFichas = await Ficha.find({}, 'nome planarAllyMap planarAllyMaps').lean();
    } catch {
        outrasFichas = [];
    }
    const idProprio = ficha && ficha._id ? String(ficha._id) : null;
    for (const link of links) {
        if (!link.username || !link.personagem || !link.creator || !link.room_name
            || !Number.isSafeInteger(Number(link.location_id))) {
            resultado.falhas += 1;
            continue;
        }
        // Outra ficha com o mesmo acesso mantem as localizacoes dela.
        const preservar = new Set();
        outrasFichas.forEach(outra => {
            if (idProprio && String(outra._id) === idProprio) return;
            if (!idProprio && opcoes.nomeProprio && outra.nome === opcoes.nomeProprio) return;
            vinculosVTTDaFicha(outra).forEach(outroLink => {
                const mesmoAcesso = String(outroLink.username || '').toLowerCase() === String(link.username).toLowerCase()
                    && String(outroLink.personagem || '').toLowerCase() === String(link.personagem).toLowerCase()
                    && outroLink.creator === link.creator
                    && outroLink.room_name === link.room_name;
                if (mesmoAcesso && Number.isSafeInteger(Number(outroLink.location_id))) {
                    preservar.add(Number(outroLink.location_id));
                }
            });
        });
        try {
            const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/revogar-mapa`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${SSO_SECRET}`
                },
                body: JSON.stringify({
                    username: link.username,
                    personagem: link.personagem,
                    creator: link.creator,
                    room_name: link.room_name,
                    location_id: Number(link.location_id),
                    scope: link.scope === 'location' ? 'location' : 'room',
                    preserve_location_ids: [...preservar]
                }),
                signal: AbortSignal.timeout(5000)
            });
            const data = await response.json().catch(() => ({}));
            if (response.ok && data.ok) resultado.revogados += 1;
            else {
                resultado.falhas += 1;
                console.warn(`VTT nao confirmou revogacao de vinculo (HTTP ${response.status}).`);
            }
        } catch (error) {
            resultado.falhas += 1;
            console.warn('Falha ao revogar vinculo no VTT:', error.message);
        }
    }
    return resultado;
}

const LayoutSchema = new mongoose.Schema({
    id: { type: String, default: "master_layout" },
    folders: [{ id: String, name: String, items: [String] }],
    uncategorized: [String]
});
const Layout = mongoose.model('Layout', LayoutSchema);

const PinSchema = new mongoose.Schema({
    id: { type: Number, required: true, unique: true },
    lat: Number,
    lng: Number,
    nome: String,
    desc: String,
    icon: String,
    gallery: [String]
    }, { strict: false });
const Pin = mongoose.model('Pin', PinSchema);

const TrackerSchema = new mongoose.Schema({
    id: { type: String, default: 'initiative', unique: true },
    list: { type: [mongoose.Schema.Types.Mixed], default: [] },
    turnIndex: { type: Number, default: 0 },
    turnId: { type: String, default: null },
    round: { type: Number, default: 1 }
}, { timestamps: true });
const TrackerState = mongoose.model('TrackerState', TrackerSchema);

// Encontro montado pelo mestre, guardado no servidor para sincronizar
// entre aparelhos. Um documento so, como o layout e o tracker.
const EncontroMestreSchema = new mongoose.Schema({
    id: { type: String, default: 'master_encounter', unique: true },
    items: { type: [mongoose.Schema.Types.Mixed], default: [] }
}, { timestamps: true });
const EncontroMestre = mongoose.model('EncontroMestre', EncontroMestreSchema);

function validarItensEncontro(bruto) {
    const items = Array.isArray(bruto) ? bruto
        : isPlainObject(bruto) && Array.isArray(bruto.items) ? bruto.items
        : isPlainObject(bruto) && Array.isArray(bruto.encontro) ? bruto.encontro
        : null;
    if (!items) throw new ValidationError('Encontro deve ser uma lista de itens ou um objeto com items.');
    if (items.length > 200) throw new ValidationError('Encontro com itens demais (maximo 200).');
    const limpos = items.map((item, indice) => {
        if (!isPlainObject(item)) throw new ValidationError(`Item ${indice + 1} do encontro invalido: deve ser um objeto.`);
        const chaves = Object.keys(item);
        if (chaves.length > 30) throw new ValidationError(`Item ${indice + 1} do encontro com campos demais.`);
        const limpo = {};
        chaves.forEach(chave => {
            if (chave === '__proto__' || chave === 'constructor' || chave === 'prototype') return;
            const valor = item[chave];
            if (typeof valor === 'string') limpo[chave] = valor.trim().slice(0, 500);
            else if (typeof valor === 'number' && Number.isFinite(valor)) limpo[chave] = valor;
            else if (typeof valor === 'boolean' || valor === null) limpo[chave] = valor;
            else if (Array.isArray(valor) && valor.length <= 20
                && valor.every(v => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
                limpo[chave] = valor.map(v => typeof v === 'string' ? v.slice(0, 200) : v);
            } else if (isPlainObject(valor) && JSON.stringify(valor).length <= 2000) {
                limpo[chave] = JSON.parse(JSON.stringify(valor));
            } else {
                throw new ValidationError(`Item ${indice + 1} do encontro: campo ${chave} invalido ou grande demais.`);
            }
        });
        const nome = limpo.nome || limpo.name || limpo.monsterId || limpo.id;
        if (nome === undefined || nome === null || String(nome).trim() === '') {
            throw new ValidationError(`Item ${indice + 1} do encontro sem nome nem id.`);
        }
        const qtdBruta = limpo.qty !== undefined ? limpo.qty
            : limpo.quantidade !== undefined ? limpo.quantidade : limpo.qtd;
        if (qtdBruta !== undefined) {
            const qtd = Math.trunc(Number(qtdBruta));
            if (!Number.isFinite(qtd) || qtd < 1 || qtd > 999) {
                throw new ValidationError(`Item ${indice + 1} do encontro: quantidade invalida.`);
            }
            limpo.qty = qtd;
            limpo.quantidade = qtd;
        }
        return limpo;
    });
    if (JSON.stringify(limpos).length > 200000) {
        throw new ValidationError('Encontro grande demais (maximo 200 mil caracteres).');
    }
    return limpos;
}

// --- EMAIL AO MESTRE (SMTP nativo, sem dependencia nova) ---
// Configuracao por ambiente: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS,
// SMTP_FROM e MASTER_EMAIL. Porta 465 usa TLS direto; nas outras, usa
// STARTTLS quando o servidor anuncia. Sem configuracao, so loga aviso:
// cadastro pendente nunca trava por causa de email, e a aprovacao no
// painel do mestre e o caminho principal.
function enderecoEmailSimples(valor) {
    if (typeof valor !== 'string') return '';
    const texto = valor.trim();
    const entreSinais = texto.match(/<([^<>\s]+@[^<>\s]+)>/);
    const endereco = entreSinais ? entreSinais[1] : texto;
    return /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(endereco) && endereco.length <= 254
        ? endereco : '';
}
function smtpEnviar({ host, port, user, pass, from, to, subject, text }) {
    return new Promise((resolve, reject) => {
        const secureDireto = port === 465 || String(process.env.SMTP_SECURE || '').toLowerCase() === 'true';
        let socket = null;
        let buffer = '';
        let esperando = null;
        let encerrado = false;
        const timer = setTimeout(() => falhar(new Error('tempo esgotado no SMTP')), 10000);
        function falhar(erro) {
            if (encerrado) return;
            encerrado = true;
            clearTimeout(timer);
            if (socket) socket.destroy();
            reject(erro);
        }
        function concluir() {
            if (encerrado) return;
            encerrado = true;
            clearTimeout(timer);
            if (socket) socket.end();
            resolve(true);
        }
        function aoReceber(dados) {
            buffer += dados.toString('utf8');
            let indice;
            while ((indice = buffer.indexOf('\n')) >= 0) {
                const linha = buffer.slice(0, indice).replace(/\r$/, '');
                buffer = buffer.slice(indice + 1);
                if (!esperando) continue;
                esperando.linhas.push(linha);
                // Resposta SMTP termina em linha "NNN texto" (espaco apos o codigo).
                if (/^\d{3}( |$)/.test(linha)) {
                    const { resolve: resolver } = esperando;
                    const linhas = esperando.linhas;
                    esperando = null;
                    resolver({ code: Number(linha.slice(0, 3)), linhas });
                }
            }
        }
        function lerResposta() {
            return new Promise(resolver => { esperando = { linhas: [], resolve: resolver }; });
        }
        async function comando(linha, codigosAceitos) {
            if (linha !== null) socket.write(`${linha}\r\n`);
            const resposta = await lerResposta();
            if (codigosAceitos && !codigosAceitos.includes(resposta.code)) {
                throw new Error(`SMTP respondeu ${resposta.code} para ${String(linha || 'saudacao').split(' ')[0]}`);
            }
            return resposta;
        }
        function ligarSocket(novoSocket) {
            socket = novoSocket;
            socket.setEncoding('utf8');
            socket.on('data', aoReceber);
            socket.on('error', falhar);
        }
        (async () => {
            const conectar = () => new Promise((resolver, rejeitar) => {
                const opcoes = { host, port, servername: host };
                const bruto = secureDireto ? tls.connect(opcoes) : net.connect(opcoes);
                bruto.once(secureDireto ? 'secureConnect' : 'connect', () => resolver(bruto));
                bruto.once('error', rejeitar);
            });
            ligarSocket(await conectar());
            await comando(null, [220]);
            let ehlo = await comando(`EHLO ${host}`, [250]);
            const anunciaStartTls = ehlo.linhas.some(linha => /STARTTLS/i.test(linha));
            if (!secureDireto && anunciaStartTls) {
                await comando('STARTTLS', [220]);
                const socketPlano = socket;
                socketPlano.removeAllListeners('data');
                socketPlano.removeAllListeners('error');
                const seguro = tls.connect({ socket: socketPlano, servername: host });
                await new Promise((resolver, rejeitar) => {
                    seguro.once('secureConnect', resolver);
                    seguro.once('error', rejeitar);
                });
                buffer = '';
                ligarSocket(seguro);
                ehlo = await comando(`EHLO ${host}`, [250]);
            }
            if (user && pass) {
                await comando('AUTH LOGIN', [334]);
                await comando(Buffer.from(user, 'utf8').toString('base64'), [334]);
                await comando(Buffer.from(pass, 'utf8').toString('base64'), [235]);
            }
            await comando(`MAIL FROM:<${from}>`, [250]);
            await comando(`RCPT TO:<${to}>`, [250, 251]);
            await comando('DATA', [354]);
            const assunto = `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;
            const corpo = String(text).replace(/\r\n|\r|\n/g, '\r\n')
                .split('\r\n').map(linha => linha.startsWith('.') ? `.${linha}` : linha).join('\r\n');
            socket.write([
                `From: ${from}`,
                `To: ${to}`,
                `Subject: ${assunto}`,
                'MIME-Version: 1.0',
                'Content-Type: text/plain; charset=UTF-8',
                '',
                corpo,
                '.',
                ''
            ].join('\r\n'));
            await comando(null, [250]);
            try { await comando('QUIT', [221]); } catch { /* email ja aceito */ }
            concluir();
        })().catch(falhar);
    });
}
async function enviarEmailContaPendente(conta) {
    try {
        const host = String(process.env.SMTP_HOST || '').trim();
        const port = Number(process.env.SMTP_PORT) || 587;
        const user = String(process.env.SMTP_USER || '').trim();
        const pass = String(process.env.SMTP_PASS || '');
        let destino = enderecoEmailSimples(process.env.MASTER_EMAIL || '');
        if (!destino) {
            const mestres = await Account.find({
                isMaster: true, status: { $ne: 'pending' }, email: { $exists: true, $ne: '' }
            }).select('email').lean().catch(() => []);
            destino = mestres.map(mestre => enderecoEmailSimples(mestre.email)).find(Boolean) || '';
        }
        const remetente = enderecoEmailSimples(process.env.SMTP_FROM || '') || enderecoEmailSimples(user) || destino;
        if (!host || !destino || !remetente) {
            console.warn('Conta pendente criada sem email ao mestre: configure SMTP_HOST, SMTP_FROM e MASTER_EMAIL no ambiente. A aprovacao segue disponivel no painel do mestre.');
            return false;
        }
        if ((user && !pass) || (!user && pass)) {
            console.warn('SMTP com usuario ou senha faltando: tentando enviar sem autenticacao.');
        }
        await smtpEnviar({
            host,
            port,
            user: user && pass ? user : '',
            pass: user && pass ? pass : '',
            from: remetente,
            to: destino,
            subject: `Conta pendente para aprovar: ${conta.username}`,
            text: [
                'Uma conta nova pediu acesso ao Herdeiros do Caos e esta aguardando aprovacao.',
                '',
                `Usuario: ${conta.username}`,
                conta.email ? `Email informado: ${conta.email}` : 'Email informado: nenhum',
                '',
                'Para aprovar ou recusar, abra o painel do mestre, na area de contas pendentes.'
            ].join('\n')
        });
        return true;
    } catch (error) {
        console.warn('Falha ao enviar email de conta pendente ao mestre:', error.message);
        return false;
    }
}

let trackerState = { list: [], turnIndex: -1, turnId: null, round: 1 };
let trackerLoaded = false;
let trackerLoadPromise = null;
// Ordem da iniciativa: valor, empate por Destreza (dex) e, persistindo o
// empate, quem entrou primeiro (seq). A vez e da pessoa (turnId estavel),
// nao da posicao: entrar, sair ou rerolar no meio do combate nao pula
// nem repete a vez de quem esta agindo.
function compareTrackerItems(a, b) {
    if (b.val !== a.val) return b.val - a.val;
    if ((b.dex || 0) !== (a.dex || 0)) return (b.dex || 0) - (a.dex || 0);
    return (a.seq || 0) - (b.seq || 0);
}
function normalizeTrackerState(raw) {
    const seen = new Set();
    const list = (Array.isArray(raw?.list) ? raw.list : [])
        .slice(0, 100).map(sanitizeTrackerItem).filter(Boolean)
        .filter(item => {
            if (seen.has(item.id)) return false;
            seen.add(item.id);
            return true;
        })
        .sort(compareTrackerItems);
    let turnId = raw?.turnId !== undefined && raw?.turnId !== null ? String(raw.turnId) : null;
    if (!list.some(item => item.id === turnId)) {
        // Estado antigo so tinha turnIndex: a vez era quem estava na posicao.
        const legacyIndex = Number.isFinite(Number(raw?.turnIndex)) ? Math.trunc(Number(raw.turnIndex)) : -1;
        turnId = list[legacyIndex]?.id || list[0]?.id || null;
    }
    const turnIndex = list.findIndex(item => item.id === turnId);
    const round = Number.isFinite(Number(raw?.round)) && Number(raw.round) >= 1 ? Math.trunc(Number(raw.round)) : 1;
    return { list, turnIndex, turnId, round: list.length ? round : 1 };
}
async function ensureTrackerLoaded() {
    if (trackerLoaded) return trackerState;
    if (!trackerLoadPromise) {
        trackerLoadPromise = (async () => {
            try {
                if (mongoose.connection.readyState === 2) {
                    await Promise.race([
                        new Promise(resolve => mongoose.connection.once('connected', resolve)),
                        new Promise(resolve => setTimeout(resolve, 5000))
                    ]);
                }
                if (mongoose.connection.readyState === 1) {
                    const saved = await TrackerState.findOne({ id: 'initiative' }).lean();
                    if (saved) trackerState = normalizeTrackerState(saved);
                }
            } catch (error) {
                console.warn('Falha ao carregar tracker salvo:', error.message);
            } finally {
                trackerLoaded = true;
            }
            return trackerState;
        })();
    }
    return trackerLoadPromise;
}
async function persistTracker() {
    try {
        if (mongoose.connection.readyState !== 1) return false;
        await TrackerState.findOneAndUpdate(
            { id: 'initiative' },
            { $set: { list: trackerState.list, turnIndex: trackerState.turnIndex, turnId: trackerState.turnId, round: trackerState.round } },
            { upsert: true }
        );
        return true;
    } catch (error) {
        console.warn('Falha ao persistir tracker:', error.message);
        return false;
    }
}
function emitTracker() {
    // Evento antigo continua mandando a lista, para iniciativa.html e ficha
    // antiga seguirem funcionando. O estado completo vai no evento novo.
    io.emit('sync_tracker_update', trackerState.list);
    io.emit('sync_tracker_state', trackerState);
}
function trackerNameKey(name) {
    return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}
// Quem age depois de quem saiu: o proximo na ordem antiga que continua na
// lista; se era o ultimo, volta para o primeiro e a rodada avanca.
function successorAfterRemoval(current, remainingIds) {
    const list = current.list || [];
    const start = list.findIndex(item => item.id === current.turnId);
    if (start < 0) return { turnId: null, round: current.round || 1 };
    for (let step = 1; step <= list.length; step++) {
        const candidate = list[(start + step) % list.length];
        if (remainingIds.has(candidate.id)) {
            return {
                turnId: candidate.id,
                round: (current.round || 1) + (start + step >= list.length ? 1 : 0)
            };
        }
    }
    return { turnId: null, round: 1 };
}
// Aplica payload antigo (lista) ou novo (objeto). Todo mundo logado pode
// mexer no tracker: limpar ou substituir tudo so exige confirmacao
// explicita no protocolo (ou ser mestre), para lista vazia de reconexao
// nao apagar a iniciativa salva. Sem confirmacao, o payload so adiciona
// e atualiza por id estavel, sem apagar os outros nem trocar a vez.
function applyTrackerUpdate(current, payload, account) {
    const isObjectPayload = isPlainObject(payload);
    const rawList = Array.isArray(payload) ? payload : (isObjectPayload ? payload.list : null);
    if (!Array.isArray(rawList)) return { state: current, changed: false, rejected: true };
    const incoming = rawList.slice(0, 100).map(sanitizeTrackerItem).filter(Boolean);
    const confirmed = isObjectPayload && (payload.confirmClear === true || payload.confirmReplace === true);
    const isMaster = !!account?.isMaster;
    if (incoming.length === 0 && current.list.length > 0 && !isMaster && !confirmed) {
        return { state: current, changed: false, rejected: true };
    }
    if (isMaster || confirmed) {
        const remainingIds = new Set(incoming.map(item => item.id));
        let turnId = isObjectPayload && payload.turnId !== undefined && payload.turnId !== null
            ? String(payload.turnId) : null;
        let round = isObjectPayload && payload.round !== undefined ? payload.round : current.round;
        if (!remainingIds.has(turnId)) {
            if (remainingIds.has(current.turnId)) {
                turnId = current.turnId;
            } else if (current.turnId && incoming.length) {
                const successor = successorAfterRemoval(current, remainingIds);
                turnId = successor.turnId;
                if (!(isObjectPayload && payload.round !== undefined)) round = successor.round;
            } else {
                turnId = null;
            }
        }
        const next = normalizeTrackerState({ list: incoming, turnId, round: incoming.length ? round : 1 });
        return { state: next, changed: true };
    }
    const byId = new Map(current.list.map(item => [item.id, item]));
    incoming.forEach(item => {
        const existing = byId.get(item.id)
            || (item.ficha ? [...byId.values()].find(entry => entry.ficha && trackerNameKey(entry.ficha) === trackerNameKey(item.ficha)) : null);
        if (existing) {
            byId.set(existing.id, { ...existing, ...item, id: existing.id, seq: existing.seq });
        } else {
            byId.set(item.id, item);
        }
    });
    const next = normalizeTrackerState({
        list: [...byId.values()],
        turnId: current.turnId,
        round: current.round
    });
    return { state: next, changed: true };
}
function advanceTrackerTurn(current) {
    const state = normalizeTrackerState(current);
    if (!state.list.length) return { ...state, turnIndex: -1, turnId: null, round: 1 };
    const nextIndex = state.turnIndex + 1;
    if (nextIndex >= state.list.length) {
        return { ...state, turnIndex: 0, turnId: state.list[0].id, round: state.round + 1 };
    }
    return { ...state, turnIndex: nextIndex, turnId: state.list[nextIndex].id };
}
// Remove por id (preferido) ou nome, passando a vez para o proximo se
// quem saiu era quem estava agindo.
function removeFromTrackerState(current, payload) {
    const state = normalizeTrackerState(current);
    const id = payload && typeof payload === 'object' ? payload.id : payload;
    const name = payload && typeof payload === 'object' ? payload.name : null;
    const list = state.list.filter(item =>
        !(id !== undefined && id !== null && String(item.id) === String(id))
        && !(name && trackerNameKey(item.name) === trackerNameKey(name)));
    if (list.length === state.list.length) return { state, changed: false };
    const remainingIds = new Set(list.map(item => item.id));
    let turnId = state.turnId;
    let round = state.round;
    if (!remainingIds.has(turnId)) {
        const successor = successorAfterRemoval(state, remainingIds);
        turnId = successor.turnId;
        round = successor.round;
    }
    return { state: normalizeTrackerState({ list, turnId, round }), changed: true };
}
// Adiciona ou atualiza (rerolar) mantendo id e seq de quem ja estava.
function addToTrackerState(current, rawItem) {
    const state = normalizeTrackerState(current);
    const item = sanitizeTrackerItem(rawItem);
    if (!item) return { state, changed: false };
    const existing = state.list.find(entry => entry.id === item.id)
        || (item.ficha ? state.list.find(entry => entry.ficha && trackerNameKey(entry.ficha) === trackerNameKey(item.ficha)) : null);
    let list;
    if (existing) {
        list = state.list.map(entry => entry.id === existing.id
            ? { ...entry, ...item, id: existing.id, seq: entry.seq }
            : entry);
    } else {
        if (state.list.length >= 100) return { state, changed: false };
        const seq = state.list.reduce((max, entry) => Math.max(max, entry.seq || 0), 0) + 1;
        list = [...state.list, { ...item, seq: item.seq || seq }];
    }
    return {
        state: normalizeTrackerState({ list, turnId: state.turnId, round: state.round }),
        changed: true
    };
}

// --- SESSAO: status da conta e versao do token ---
function contaEstaAtiva(conta) {
    return !!conta && conta.status !== 'pending';
}
function tokenVersionDaConta(conta) {
    const tv = Number(conta && conta.tokenVersion);
    return Number.isFinite(tv) && tv > 0 ? Math.trunc(tv) : 0;
}
function assinarTokenConta(conta) {
    return jwt.sign(
        { id: conta._id, username: conta.username, isMaster: !!conta.isMaster, tv: tokenVersionDaConta(conta) },
        JWT_SECRET,
        { expiresIn: '7d' }
    );
}
// Token antigo sem tv vale como tv 0: o deploy nao derruba ninguem, mas
// depois da primeira troca de senha (tv sobe) o token sem tv cai junto.
async function resolverContaDoToken(token) {
    let payload;
    try {
        payload = jwt.verify(token, JWT_SECRET);
    } catch {
        return { erro: 'unauthorized' };
    }
    if (!payload || !mongoose.Types.ObjectId.isValid(payload.id)) {
        return { erro: 'unauthorized' };
    }
    const conta = await Account.findById(payload.id)
        .select('username isMaster status tokenVersion email').lean();
    if (!conta) return { erro: 'unauthorized' };
    if (!contaEstaAtiva(conta)) return { erro: 'pending' };
    const tvToken = payload.tv === undefined || payload.tv === null ? 0 : Math.trunc(Number(payload.tv));
    if (!Number.isFinite(tvToken) || tvToken !== tokenVersionDaConta(conta)) {
        return { erro: 'unauthorized' };
    }
    return {
        account: {
            id: conta._id,
            username: conta.username,
            isMaster: !!conta.isMaster,
            status: 'active',
            email: conta.email || ''
        }
    };
}
async function contaDaRequisicao(req) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return null;
    try {
        const resolvido = await resolverContaDoToken(auth.substring(7));
        return resolvido.account || null;
    } catch {
        return null;
    }
}

// Socket anonimo so escuta (overlays de iniciativa e portrait).
// Escrever (dados, tracker, condicoes) exige conta logada e valida no banco.
io.use(async (socket, next) => {
    socket.data.account = null;
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (typeof token === 'string' && token.length > 0) {
        try {
            const resolvido = await resolverContaDoToken(token);
            socket.data.account = resolvido.account || null;
            socket.data.authError = resolvido.erro || null;
        } catch {
            socket.data.account = null;
        }
    }
    next();
});

function sanitizeTrackerItem(item) {
    if (!item || typeof item !== 'object') return null;
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
    if (!name) return null;
    const fotoBruta = typeof item.img === 'string' && item.img ? item.img
        : typeof item.fotoPerfil === 'string' ? item.fotoPerfil
        : typeof item.foto === 'string' ? item.foto : '';
    const img = fotoBruta.length <= 2_000_000
        && (/^data:image\//i.test(fotoBruta) || /^(?:\.?\/)?img\//i.test(fotoBruta)
            || /^https:\/\//i.test(fotoBruta)) ? fotoBruta : '';
    const ficha = typeof item.ficha === 'string' ? item.ficha.trim().slice(0, 80) : '';
    const characterIdBruto = item.characterId !== undefined ? item.characterId : item.fichaId;
    const characterId = typeof characterIdBruto === 'string'
        && mongoose.Types.ObjectId.isValid(characterIdBruto) ? characterIdBruto : '';
    const velocidadeBruta = toFiniteNumber(item.velocidade !== undefined ? item.velocidade : item.metros);
    const velocidade = velocidadeBruta === null ? null
        : Math.min(999, Math.max(0, velocidadeBruta));
    const iniciativaBonusBruto = toFiniteNumber(item.iniciativaBonus);
    const iniciativaAtualBruta = toFiniteNumber(
        item.iniciativaAtual !== undefined ? item.iniciativaAtual : item.iniciativa);
    // Id estavel: ficha manda o dela; item antigo sem id deriva do nome,
    // para normalizar de novo nao trocar a identidade da pessoa.
    let id = typeof item.id === 'number' || typeof item.id === 'string' ? String(item.id).trim().slice(0, 120) : '';
    if (!id) id = ficha ? `ficha:${trackerNameKey(ficha)}` : `nome:${trackerNameKey(name)}`;
    const dex = Number.isFinite(Number(item.dex)) ? Math.max(-10, Math.min(30, Math.trunc(Number(item.dex)))) : 0;
    const seq = Number.isFinite(Number(item.seq)) && Number(item.seq) > 0 ? Math.trunc(Number(item.seq)) : 0;
    return {
        id,
        name,
        val: Number.isFinite(Number(item.val)) ? Number(item.val) : 0,
        dex,
        seq,
        ...(ficha ? { ficha } : {}),
        ...(characterId ? { characterId } : {}),
        img,
        fotoPerfil: img,
        velocidade,
        metros: velocidade,
        iniciativaBonus: iniciativaBonusBruto === null ? 0
            : Math.min(99, Math.max(-99, Math.trunc(iniciativaBonusBruto))),
        iniciativaAtual: iniciativaAtualBruta
    };
}

function sanitizeDicePayload(data) {
    if (!data || typeof data !== 'object') return null;
    const personagem = typeof data.personagem === 'string' ? data.personagem.trim().slice(0, 80) : '';
    if (!personagem) return null;
    const part = (value) => {
        if (!value || typeof value !== 'object') return undefined;
        return {
            total: Number.isFinite(Number(value.total)) ? Number(value.total) : 0,
            text: typeof value.text === 'string' ? value.text.slice(0, 200) : '',
            detail: typeof value.detail === 'string' ? value.detail.slice(0, 500) : '',
            isCrit: !!value.isCrit,
            isFumble: !!value.isFumble,
            label: typeof value.label === 'string' ? value.label.slice(0, 120) : '',
            inspiracao: !!value.inspiracao
        };
    };
    return { personagem, inspiracao: !!data.inspiracao, ataque: part(data.ataque), dano: part(data.dano) };
}

// Ligacao iniciativa/grid pela ficha: jogador logado que entra recebe
// as fichas dele (id, nome, foto, velocidade e iniciativa) junto do
// estado completo do tracker (lista, turno e rodada), para o front e o
// grid casarem token com ficha sem adivinhar por nome.
async function montarVinculoIniciativa(account) {
    const base = {
        username: account ? account.username : null,
        isMaster: !!(account && account.isMaster),
        fichas: [],
        tracker: trackerState
    };
    if (!account) return base;
    try {
        const filtro = account.isMaster
            ? {}
            : { accountUsername: { $regex: exactRegex(account.username) } };
        const fichas = await Ficha.find(filtro,
            'nome personagem fotoPerfil metros velocidade iniciativaAtual iniciativaBonus atributos accountUsername')
            .limit(account.isMaster ? 200 : 50).lean();
        base.fichas = fichas.map(ficha => {
            const foto = typeof ficha.fotoPerfil === 'string' && ficha.fotoPerfil.length <= 300000
                ? ficha.fotoPerfil : '';
            const velocidade = toFiniteNumber(ficha.metros !== undefined ? ficha.metros : ficha.velocidade);
            return {
                characterId: String(ficha._id),
                nome: ficha.nome,
                ficha: ficha.nome,
                personagem: ficha.personagem || ficha.nome,
                accountUsername: ficha.accountUsername || '',
                fotoPerfil: foto,
                img: foto,
                velocidade,
                metros: velocidade,
                iniciativaAtual: toFiniteNumber(ficha.iniciativaAtual),
                iniciativaBonus: inteiroResumo(ficha.iniciativaBonus),
                dex: inteiroResumo(isPlainObject(ficha.atributos) ? ficha.atributos.n2 : 10, 10)
            };
        });
    } catch (error) {
        console.warn('Falha ao montar vinculo de iniciativa:', error.message);
    }
    return base;
}
// Item do tracker que aponta para ficha so ganha characterId, foto,
// velocidade e iniciativa conferidos no banco se a conta pode editar a
// ficha (dono ou mestre). Sem isso, o vinculo e removido do item.
async function enriquecerItensTracker(items, account) {
    const lista = Array.isArray(items) ? items : [];
    if (!account || !lista.length) {
        return lista.map(item => {
            const limpo = { ...item };
            delete limpo.characterId;
            return limpo;
        });
    }
    const nomes = [...new Set(lista.map(item => item.ficha).filter(Boolean))];
    const ids = [...new Set(lista.map(item => item.characterId)
        .filter(id => id && mongoose.Types.ObjectId.isValid(id)))];
    if (!nomes.length && !ids.length) return lista;
    let fichas = [];
    try {
        const condicoes = [];
        if (nomes.length) condicoes.push({ nome: { $in: nomes } });
        if (ids.length) condicoes.push({ _id: { $in: ids } });
        fichas = await Ficha.find({ $or: condicoes },
            'nome personagem fotoPerfil metros velocidade iniciativaAtual iniciativaBonus atributos accountUsername')
            .lean();
    } catch (error) {
        console.warn('Falha ao enriquecer itens do tracker:', error.message);
        return lista;
    }
    const porNome = new Map(fichas.map(ficha => [String(ficha.nome).toLowerCase(), ficha]));
    const porId = new Map(fichas.map(ficha => [String(ficha._id), ficha]));
    return lista.map(item => {
        const ficha = (item.characterId && porId.get(item.characterId))
            || (item.ficha && porNome.get(String(item.ficha).toLowerCase()));
        if (!ficha || !canEditFicha(account, ficha)) {
            const limpo = { ...item };
            delete limpo.characterId;
            return limpo;
        }
        const foto = typeof ficha.fotoPerfil === 'string' && ficha.fotoPerfil.length <= 2000000
            ? ficha.fotoPerfil : '';
        const velocidade = toFiniteNumber(ficha.metros !== undefined ? ficha.metros : ficha.velocidade);
        const iniciativaAtual = toFiniteNumber(ficha.iniciativaAtual);
        const imgUtil = item.img && !/dado\.png$/i.test(item.img) ? item.img : (foto || item.img || '');
        return {
            ...item,
            ficha: ficha.nome,
            characterId: String(ficha._id),
            name: item.name || ficha.personagem || ficha.nome,
            img: imgUtil,
            fotoPerfil: foto || imgUtil,
            dex: item.dex ? item.dex : inteiroResumo(isPlainObject(ficha.atributos) ? ficha.atributos.n2 : 10, 10),
            val: item.val ? item.val : (iniciativaAtual === null ? item.val : iniciativaAtual),
            velocidade: item.velocidade !== null && item.velocidade !== undefined ? item.velocidade : velocidade,
            metros: item.metros !== null && item.metros !== undefined ? item.metros : velocidade,
            iniciativaBonus: item.iniciativaBonus || inteiroResumo(ficha.iniciativaBonus),
            iniciativaAtual: item.iniciativaAtual !== null && item.iniciativaAtual !== undefined
                ? item.iniciativaAtual : iniciativaAtual
        };
    });
}

io.on('connection', async (socket) => {
    if (socket.data.account?.isMaster) socket.join('masters');
    // Limite de ritmo por socket e evento, janela de 1 segundo. Tetos
    // folgados para o uso normal (encontro grande manda dezenas de
    // add_to_tracker de uma vez), apertados para inundacao.
    const limitesSocket = {
        dados_rolados: 60,
        update_tracker: 60,
        tracker_next_turn: 30,
        remove_from_tracker: 120,
        add_to_tracker: 240,
        'character:subscribe': 60,
        'character:unsubscribe': 60,
        'character:condition_toggle': 120,
        'portrait:subscribe': 60,
        'iniciativa:entrar': 30,
        'tracker:join': 30,
        'iniciativa:subscribe': 30
    };
    socket.data.rateBuckets = {};
    socket.use((packet, next) => {
        const evento = packet && packet[0];
        const limite = limitesSocket[evento] || 120;
        const agora = Date.now();
        const bucket = (socket.data.rateBuckets[evento] || [])
            .filter(t => agora - t < 1000);
        if (bucket.length >= limite) {
            const ack = packet[packet.length - 1];
            if (typeof ack === 'function') {
                ack({ ok: false, error: 'rate_limited', code: 'rate_limited' });
            }
            return;
        }
        bucket.push(agora);
        socket.data.rateBuckets[evento] = bucket;
        next();
    });
    await ensureTrackerLoaded();
    socket.emit('sync_tracker_update', trackerState.list);
    socket.emit('sync_tracker_state', trackerState);
    if (socket.data.account) {
        montarVinculoIniciativa(socket.data.account)
            .then(vinculo => socket.emit('iniciativa:vinculo', vinculo))
            .catch(() => {});
    }
    const responderVinculo = async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge
            : typeof payload === 'function' ? payload : () => {};
        await ensureTrackerLoaded();
        const vinculo = await montarVinculoIniciativa(socket.data.account);
        socket.emit('sync_tracker_update', trackerState.list);
        socket.emit('sync_tracker_state', trackerState);
        socket.emit('iniciativa:vinculo', vinculo);
        respond({ ok: true, ...vinculo });
    };
    socket.on('iniciativa:entrar', responderVinculo);
    socket.on('tracker:join', responderVinculo);
    socket.on('iniciativa:subscribe', responderVinculo);

    socket.on('portrait:subscribe', async (payload) => {
        const nome = payload && typeof payload.nome === 'string' ? payload.nome.trim().slice(0, 80) : '';
        if (!nome) return;
        socket.join(portraitRoom(nome));
        // Resumo inicial para o overlay anonimo carregar na hora, sem
        // esperar a proxima atualizacao da ficha. So campos publicos.
        try {
            const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } }).lean();
            if (ficha) socket.emit('ficha_atualizada', publicFichaSummary(ficha));
        } catch (error) {
            console.warn('Falha ao enviar resumo inicial do portrait:', error.message);
        }
    });

    socket.on('dados_rolados', (data) => {
        if (!socket.data.account) return;
        const payload = sanitizeDicePayload(data);
        if (payload) io.emit('dados_rolados', payload);
    });

    socket.on('update_tracker', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        if (!socket.data.account) { respond({ ok: false, error: 'unauthorized', code: 'unauthorized' }); return; }
        await ensureTrackerLoaded();
        let payloadFinal = payload;
        const listaBruta = Array.isArray(payload) ? payload
            : isPlainObject(payload) && Array.isArray(payload.list) ? payload.list : null;
        if (listaBruta) {
            const sanitizados = listaBruta.slice(0, 100).map(sanitizeTrackerItem).filter(Boolean);
            const enriquecidos = await enriquecerItensTracker(sanitizados, socket.data.account);
            payloadFinal = Array.isArray(payload) ? enriquecidos : { ...payload, list: enriquecidos };
        }
        const result = applyTrackerUpdate(trackerState, payloadFinal, socket.data.account);
        if (!result.changed) {
            socket.emit('sync_tracker_update', trackerState.list);
            socket.emit('sync_tracker_state', trackerState);
            respond({ ok: false, error: 'rejected', tracker: trackerState });
            return;
        }
        trackerState = result.state;
        await persistTracker();
        emitTracker();
        respond({ ok: true, tracker: trackerState });
    });

    socket.on('tracker_next_turn', async (acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        if (!socket.data.account) { respond({ ok: false, error: 'unauthorized', code: 'unauthorized' }); return; }
        await ensureTrackerLoaded();
        trackerState = advanceTrackerTurn(trackerState);
        await persistTracker();
        emitTracker();
        respond({ ok: true, tracker: trackerState });
    });

    socket.on('remove_from_tracker', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        if (!socket.data.account) { respond({ ok: false, error: 'unauthorized', code: 'unauthorized' }); return; }
        await ensureTrackerLoaded();
        const result = removeFromTrackerState(trackerState, payload);
        if (result.changed) {
            trackerState = result.state;
            await persistTracker();
            emitTracker();
        }
        respond({ ok: true, changed: result.changed, tracker: trackerState });
    });

    socket.on('add_to_tracker', async (rawItem, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        if (!socket.data.account) { respond({ ok: false, error: 'unauthorized', code: 'unauthorized' }); return; }
        await ensureTrackerLoaded();
        const sanitizado = sanitizeTrackerItem(rawItem);
        const [enriquecido] = sanitizado
            ? await enriquecerItensTracker([sanitizado], socket.data.account) : [];
        const result = addToTrackerState(trackerState, enriquecido || rawItem);
        if (result.changed) {
            trackerState = result.state;
            await persistTracker();
            emitTracker();
        }
        respond({ ok: result.changed, tracker: trackerState });
    });

    socket.on('character:unsubscribe', () => {
        if (socket.data.characterRoom) socket.leave(socket.data.characterRoom);
        socket.data.characterRoom = null;
    });

    socket.on('character:subscribe', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const characterId = payload && String(payload.characterId || '');
        if (!mongoose.Types.ObjectId.isValid(characterId) || !socket.data.account) {
            respond({ ok: false, error: 'unauthorized' });
            return;
        }

        try {
            const ficha = await Ficha.findById(characterId).select('accountUsername');
            if (!ficha || !canEditFicha(socket.data.account, ficha)) {
                respond({ ok: false, error: 'forbidden' });
                return;
            }

            if (socket.data.characterRoom) socket.leave(socket.data.characterRoom);
            socket.data.characterRoom = characterRoom(characterId);
            await socket.join(socket.data.characterRoom);
            await ensureTrackerLoaded();
            respond({ ok: true, characterId, tracker: trackerState });
        } catch (error) {
            console.error('Falha ao assinar atualizacoes de condicoes:', error.message);
            respond({ ok: false, error: 'server_error' });
        }
    });

    socket.on('character:condition_toggle', async (payload, acknowledge) => {
        const respond = typeof acknowledge === 'function' ? acknowledge : () => {};
        const characterId = payload && String(payload.characterId || '');
        const condition = payload && payload.condition;
        const active = payload && payload.active;
        const exhaustionLevel = payload && payload.exhaustionLevel;
        if (
            !mongoose.Types.ObjectId.isValid(characterId) ||
            !CONDITION_IDS.includes(condition) ||
            typeof active !== 'boolean' ||
            (exhaustionLevel !== undefined
                && (!Number.isInteger(exhaustionLevel) || exhaustionLevel < 0 || exhaustionLevel > 6)) ||
            !socket.data.account
        ) {
            respond({ ok: false, error: 'invalid_request' });
            return;
        }

        try {
            const ficha = await Ficha.findById(characterId);
            if (!ficha || !canEditFicha(socket.data.account, ficha)) {
                respond({ ok: false, error: 'forbidden' });
                return;
            }

            const conditions = new Set(Array.isArray(ficha.conditions) ? ficha.conditions : []);
            if (active) conditions.add(condition);
            else conditions.delete(condition);
            // Nivel explicito (ficha) manda; sem nivel, ligar nao reduz e
            // desligar nao zera o nivel gravado.
            const synced = condition === 'exhaustion' && exhaustionLevel !== undefined
                ? syncExhaustion({ conditions: [...conditions], exhaustionLevel }, ['exhaustionLevel'])
                : syncExhaustion(
                    { conditions: [...conditions], exhaustionLevel: ficha.exhaustionLevel },
                    ['conditions']
                );
            ficha.conditions = synced.conditions;
            ficha.exhaustionLevel = synced.exhaustionLevel;
            ficha._rev = (Number.isFinite(Number(ficha._rev)) ? Number(ficha._rev) : 0) + 1;
            await ficha.save();

            const update = { characterId, condition, active: ficha.conditions.includes(condition), _rev: ficha._rev, exhaustionLevel: ficha.exhaustionLevel };
            io.to(characterRoom(characterId)).emit('character:condition_toggle', update);
            io.to('masters').emit('character:condition_toggle', update);
            const planarAllySyncScheduled = schedulePlanarAllySync(ficha, socket.data.account, socket.handshake.address);
            respond({
                ok: true, _rev: ficha._rev, exhaustionLevel: ficha.exhaustionLevel,
                planarAllySyncScheduled,
                planarAllySyncFailed: false
            });
        } catch (error) {
            console.error('Falha ao atualizar condicao da ficha:', error.message);
            respond({ ok: false, error: 'server_error' });
        }
    });
});

app.get('/api/health', (req, res) => {
    const states = ['desconectado', 'conectado', 'conectando', 'desconectando'];
    const dbState = mongoose.connection.readyState;
    res.json({
        ok: true,
        db: states[dbState] || 'desconhecido',
        dbConnected: dbState === 1,
        uptimeSeconds: Math.round(process.uptime())
    });
});

const CATALOG_TYPES = new Set([
    'abilities', 'ajuda', 'ajuda_db', 'backgrounds', 'backgrounds_db',
    'classes', 'classes_db', 'items', 'monsters', 'monsters_db',
    'races', 'races_db', 'spells'
]);
// Cache do catalogo: le e processa o JSON uma vez e so relê se o arquivo
// mudar no disco, conferindo a data de modificacao a cada pedido.
const catalogCache = new Map();
/* Catalogo sem login, decisao parcial registrada: a regra do Pedro e
   sem entrada sem login, com Itens Magicos so para o mestre e Focos
   visiveis para players. O site ja so busca catalogo logado, com
   token. A excecao sao spells e items: quem busca esses dois para o
   compendio do VTT e o servidor do VTT, falando com este backend sem
   credencial nenhuma, depois de autenticar o usuario no VTT. Fechar
   spells e items aqui quebraria o compendio de quem esta logado no
   VTT. Por isso esses dois continuam sem token por enquanto, com
   items filtrado sem Itens Magicos para quem nao e mestre, e o resto
   do catalogo exige conta logada. Parcial registrado: o segredo
   compartilhado sozinho nao e papel de mestre. Monstros e Itens
   Magicos so saem para conta mestre logada ou para o servidor do VTT
   com o segredo mais o cabecalho x-vtt-catalog-username nomeando uma
   conta mestre ativa, conferida aqui no banco. O VTT atual ainda nao
   manda esse cabecalho na busca do catalogo, entao o compendio do
   mestre no VTT segue sem Itens Magicos, como ja estava, e o do
   player nao muda. Quando o VTT mandar o cabecalho, spells e items
   podem fechar tambem e esta excecao sai. */
// Monstros sao material do mestre, sem tela para player: o catalogo
// exige conta mestre logada. Uso interno nenhum depende dele aberto.
function catalogoExigeMestre(tipo) {
    return tipo === 'monsters' || tipo === 'monsters_db';
}
function catalogoSemLoginPermitido(tipo) {
    return tipo === 'spells' || tipo === 'items';
}
function acessoCatalogoPermitido(tipo, ehMestre) {
    return !catalogoExigeMestre(tipo) || !!ehMestre;
}
function requisicaoEhServidorVtt(req) {
    return !!SSO_SECRET && req.headers.authorization === `Bearer ${SSO_SECRET}`;
}
// Papel de mestre explicito vindo do servidor do VTT: segredo mais o
// nome da conta no cabecalho, conferido no banco sem caixa e com a
// conta ativa. Segredo sozinho nao entrega monstros nem Itens Magicos.
async function mestreExplicitoDoVtt(req) {
    if (!requisicaoEhServidorVtt(req)) return false;
    const username = normalizarNomeUnico(req.headers['x-vtt-catalog-username']);
    if (!username || username.length > 60) return false;
    const conta = await Account.findOne({ username: { $regex: exactRegex(username) } })
        .select('isMaster status').lean().catch(() => null);
    return !!conta && !!conta.isMaster && contaEstaAtiva(conta);
}
function semCachePrivado(res) {
    res.set('Cache-Control', 'private, no-store');
    res.set('Vary', 'Authorization');
}
// Item magico pela categoria, pelo tipo ou pela raridade, mesma regra
// do filtro do compendio no VTT. Foco sem raridade passa para player.
function itemMagicoCatalogo(item) {
    if (!isPlainObject(item)) return false;
    if (item.category === 'Itens Mágicos' || item.type === 'Item Mágico') return true;
    return typeof item.rarity === 'string'
        && item.rarity.trim() !== '' && item.rarity.trim() !== 'Mundano';
}
// Fontes chegam em portugues. Campo com Original no nome (nomeOriginal,
// fonteOriginal, sourceOriginal) e rastreio interno em ingles e nao vai
// na resposta do catalogo, em nenhum tipo.
const FONTES_MONSTROS_PT = Object.freeze({
    "Mordenkainen's Tome of Foes": 'Tomo dos Inimigos de Mordenkainen',
    'Mordenkainen Tome of Foes': 'Tomo dos Inimigos de Mordenkainen',
    'Mordenkainen Tome of Foes CR': 'Tomo dos Inimigos de Mordenkainen',
    'Bigby Presents: Glory of the Giants': 'Bigby Apresenta: Glória dos Gigantes',
    'Bigby Glory of the Giants CR': 'Bigby Apresenta: Glória dos Gigantes',
    'Strixhaven: A Curriculum of Chaos': 'Strixhaven: Um Currículo do Caos',
    'Strixhaven Creatures CR': 'Strixhaven: Um Currículo do Caos',
    'The Book of Many Things': 'O Livro de Muitas Coisas',
    'The Book of Many Things CR': 'O Livro de Muitas Coisas',
    'Icewind Dale: Rime of the Frostmaiden': 'Icewind Dale: Geada da Donzela do Gelo',
    'Icewind Dale Rime of the Frostmaiden': 'Icewind Dale: Geada da Donzela do Gelo',
    'Dragonlance: Shadow of the Dragon Queen': 'Dragonlance: Sombra da Rainha Dragão',
    'Dragonlance Shadow of the Dragon Queen': 'Dragonlance: Sombra da Rainha Dragão',
    "Explorer's Guide to Wildemount": 'Guia do Explorador de Wildemount',
    "Planescape: Morte's Planar Parade": 'Planescape: Parada Planar de Morte',
    'Eberron: Rising from the Last War': 'Eberron: Ascensão da Última Guerra',
    'Acquisitions Incorporated': 'Aquisições Incorporadas',
    'The Book of the Dead': 'O Livro dos Mortos',
    "Fizban's Treasury of Dragons": 'Tesouro dos Dragões de Fizban'
});
function normalizarFonteCatalogo(fonte) {
    const limpa = typeof fonte === 'string' ? fonte.replace(/_/g, ' ').trim() : '';
    return FONTES_MONSTROS_PT[limpa] || limpa;
}
function normalizarFonteMonstro(fonte) {
    return normalizarFonteCatalogo(fonte);
}
function removerCamposOriginal(valor) {
    if (Array.isArray(valor)) return valor.map(removerCamposOriginal);
    if (!isPlainObject(valor)) return valor;
    const limpo = {};
    Object.entries(valor).forEach(([chave, item]) => {
        if (/original/i.test(chave)) return;
        limpo[chave] = removerCamposOriginal(item);
    });
    return limpo;
}
function entradaCatalogoParaResposta(entrada) {
    if (!isPlainObject(entrada)) return removerCamposOriginal(entrada);
    const limpa = removerCamposOriginal(entrada);
    // Source conhecida em ingles vira portugues. Sigla entre parenteses
    // (DMG, XGE, TCE) e id nao mudam.
    if (typeof limpa.source === 'string') limpa.source = normalizarFonteCatalogo(limpa.source);
    return limpa;
}
function monstroCatalogoParaResposta(monstro) {
    return entradaCatalogoParaResposta(monstro);
}
// O arquivo guarda tambem um indice incompleto por fonte, so com nomes e
// as vezes ND ou tipo. Ele e referencia de curadoria e fica fora da
// resposta do catalogo: misturar os dois fazia a tela somar as
// estatisticas completas com os nomes de indice e mostrar o dobro.
function catalogoParaResposta(tipo, dados) {
    if (tipo === 'monsters' || tipo === 'monsters_db') {
        if (Array.isArray(dados)) return dados.map(monstroCatalogoParaResposta);
        if (!isPlainObject(dados)) return removerCamposOriginal(dados);
        const resposta = { ...dados };
        [
            'indice', 'indice_completo', 'indice_completo_por_fonte',
            'indice_incompleto_por_fonte_referencia', 'monstros_indice',
            'indice_monstros'
        ].forEach(chave => { delete resposta[chave]; });
        ['estatisticas_completas', 'monstros', 'items'].forEach(chave => {
            if (Array.isArray(resposta[chave])) {
                resposta[chave] = resposta[chave].map(monstroCatalogoParaResposta);
            }
        });
        if (typeof resposta.observacao === 'string') {
            resposta.observacao = 'Catálogo do mestre com estatísticas completas. '
                + 'O índice incompleto por fonte fica separado no arquivo de dados '
                + 'como referência e não entra nesta resposta.';
        }
        return removerCamposOriginal(resposta);
    }
    if ((tipo === 'classes' || tipo === 'classes_db') && Array.isArray(dados)) {
        return dados.map(classe => {
            const limpa = entradaCatalogoParaResposta(classe);
            if (!isPlainObject(limpa) || limpa.name !== 'Blood Hunter') return limpa;
            return {
                ...limpa,
                displayName: limpa.displayName || 'Caçador de Sangue',
                nomeExibicao: limpa.nomeExibicao || 'Caçador de Sangue'
            };
        });
    }
    if (Array.isArray(dados)) return dados.map(entradaCatalogoParaResposta);
    return removerCamposOriginal(dados);
}
app.get('/api/catalog/:tipo', async (req, res) => {
    const tipo = req.params.tipo;
    if (!CATALOG_TYPES.has(tipo)) {
        semCachePrivado(res);
        return res.status(404).json({ error: 'Catalogo nao encontrado.' });
    }
    const servidorVtt = requisicaoEhServidorVtt(req);
    const contaCatalogo = servidorVtt ? null : await contaDaRequisicao(req);
    const ehMestre = !!(contaCatalogo && contaCatalogo.isMaster)
        || (servidorVtt && (catalogoExigeMestre(tipo) || tipo === 'items')
            ? await mestreExplicitoDoVtt(req) : false);
    if (!catalogoSemLoginPermitido(tipo)) {
        // Catalogo fechado: conta logada ou servidor do VTT com segredo.
        // Monstros pedem mestre de verdade, o segredo sozinho nao basta.
        if (!contaCatalogo && !servidorVtt) {
            semCachePrivado(res);
            return responderUnauthorized(res, 'Catalogo so para conta logada.');
        }
        if (!acessoCatalogoPermitido(tipo, ehMestre)) {
            semCachePrivado(res);
            return responderForbidden(res, 'Catalogo de monstros e so para o mestre logado.');
        }
        res.set('Cache-Control', 'private, no-cache');
        res.set('Vary', 'Authorization');
    }
    const possiblePaths = [ path.join(__dirname, 'data', `${tipo}.json`), path.join(__dirname, 'data', `${tipo}_db.json`) ];
    let foundFile = false;
    let lastError = null;
    for (const filePath of possiblePaths) {
        let stat;
        try { stat = fs.statSync(filePath); } catch { continue; }
        foundFile = true;
        const cached = catalogCache.get(tipo);
        if (!cached || cached.path !== filePath || cached.mtimeMs !== stat.mtimeMs) {
            try {
                const fileData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
                const data = catalogoParaResposta(tipo, fileData);
                catalogCache.set(tipo, { path: filePath, mtimeMs: stat.mtimeMs, data, body: JSON.stringify(data) });
            } catch (e) {
                lastError = e;
                console.error(`Erro arquivo ${filePath}:`, e.message);
                if (cached && cached.path === filePath) {
                    // Arquivo quebrou depois de uma leitura boa: serve o cache
                    // bom e avisa no cabecalho, em vez de lista vazia silenciosa.
                    res.set('X-Catalog-Stale', '1');
                    res.set('Cache-Control', 'private, no-cache');
                    res.set('Vary', 'Authorization');
                    // Cache velho de items tambem passa pelo filtro:
                    // o corpo guardado tem Itens Magicos e nao vai
                    // inteiro para quem nao e mestre.
                    if (tipo === 'items' && Array.isArray(cached.data) && !ehMestre) {
                        return res.type('application/json').send(JSON.stringify(
                            cached.data.filter(item => !itemMagicoCatalogo(item))));
                    }
                    return res.type('application/json').send(cached.body);
                }
                continue;
            }
        }
        const entry = catalogCache.get(tipo);
        if (tipo === 'items' && Array.isArray(entry.data)) {
            // Segredo do VTT sozinho nao e mestre: sem papel explicito
            // conferido, a resposta sai sem Itens Magicos.
            const visiveis = ehMestre
                ? entry.data
                : entry.data.filter(item => !itemMagicoCatalogo(item));
            const etag = `"items-${entry.mtimeMs}-${ehMestre ? 'mestre' : 'player'}-v3"`;
            res.set('Cache-Control', 'private, no-cache');
            res.set('Vary', 'Authorization');
            res.set('ETag', etag);
            if (req.headers['if-none-match'] === etag) return res.status(304).end();
            return res.type('application/json').send(JSON.stringify(visiveis));
        }
        const etag = `"${tipo}-${entry.mtimeMs}-v3"`;
        if (catalogoSemLoginPermitido(tipo) && !servidorVtt) {
            res.set('Cache-Control', 'public, max-age=300');
        } else {
            res.set('Cache-Control', 'private, no-cache');
            res.set('Vary', 'Authorization');
        }
        res.set('ETag', etag);
        if (req.headers['if-none-match'] === etag) return res.status(304).end();
        return res.type('application/json').send(entry.body);
    }
    semCachePrivado(res);
    if (foundFile) {
        return res.status(500).json({ error: `Catalogo ${tipo} quebrado no servidor.`, detail: lastError ? lastError.message : undefined });
    }
    return res.status(500).json({ error: `Catalogo ${tipo} nao encontrado no servidor.` });
});

async function loadCleanLayout() {
    const fichas = await Ficha.find({}, 'nome').lean();
    const validNames = fichas.map(ficha => ficha.nome).filter(Boolean);
    let layout = await Layout.findOne({ id: 'master_layout' }).lean();
    if (!layout) layout = { folders: [], uncategorized: [] };
    const clean = pruneLayoutData(layout, validNames);
    const changed = JSON.stringify({ folders: layout.folders || [], uncategorized: layout.uncategorized || [] })
        !== JSON.stringify(clean);
    if (changed) {
        await Layout.findOneAndUpdate({ id: 'master_layout' }, { $set: clean }, { upsert: true });
    }
    return { id: 'master_layout', ...clean, total: validNames.length };
}
async function removeFromLayout(nome, novoNome) {
    const layout = await Layout.findOne({ id: 'master_layout' }).lean();
    if (!layout) return;
    const mapList = (list) => (Array.isArray(list) ? list : [])
        .map(name => (String(name).toLowerCase() === String(nome).toLowerCase() ? novoNome : name))
        .filter(Boolean);
    const folders = (layout.folders || []).map(folder => ({ ...folder, items: mapList(folder.items) }));
    const uncategorized = mapList(layout.uncategorized);
    await Layout.findOneAndUpdate({ id: 'master_layout' }, { $set: { folders, uncategorized } }, { upsert: true });
}

// Layout lista o nome de todas as fichas: sem login nao entra.
// Qualquer conta ativa le (mapa e iniciativa usam os grupos);
// salvar continua so para o mestre, na rota abaixo.
app.get('/api/layout', authenticateToken, async (req, res) => {
    try {
        res.json(await loadCleanLayout());
    } catch (error) { res.status(500).json({ error: 'Erro ao carregar layout' }); }
});

app.post('/api/save-layout', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        if (!isPlainObject(req.body) || !Array.isArray(req.body.folders) || !Array.isArray(req.body.uncategorized)) {
            return res.status(400).json({ error: 'Invalid layout' });
        }
        if (req.body.folders.length > 100 || req.body.uncategorized.length > 500
            || req.body.folders.some(folder => !isPlainObject(folder) || !Array.isArray(folder.items)
                || folder.items.some(name => typeof name !== 'string'))
            || req.body.uncategorized.some(name => typeof name !== 'string')) {
            return res.status(400).json({ error: 'Invalid layout' });
        }
        const fichas = await Ficha.find({}, 'nome').lean();
        const clean = pruneLayoutData(req.body, fichas.map(ficha => ficha.nome).filter(Boolean));
        await Layout.findOneAndUpdate({ id: 'master_layout' }, { $set: clean }, { upsert: true, new: true });
        res.json({ ok: true, ...clean });
    } catch (error) { res.status(500).json({ error: 'Erro ao salvar layout' }); }
});

app.get('/api/lista-personagens', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const fichas = await Ficha.find({}, 'nome');
        res.json(fichas.map(f => f.nome));
    } catch (error) { res.status(500).json({ error: 'Erro ao buscar lista' }); }
});

// Tela do mestre: resumo de todas as fichas, so para conta mestre.
// A projecao busca so os campos do resumo, sem senha nem inventario.
app.get('/api/mestre/resumo-fichas', authenticateToken, (req, res) => {
    return responderResumoFichasMestre(req, res,
        () => Ficha.find({}, CAMPOS_RESUMO_FICHAS_MESTRE).lean());
});

app.post('/api/criar-ficha', authenticateToken, async (req, res) => {
    try {
        if (!isPlainObject(req.body)) return res.status(400).json({ error: 'Corpo invalido.' });
        const nome = normalizarNomeUnico(req.body.nome);
        const senha = req.body.senha;
        const accountUsername = typeof req.body.accountUsername === 'string'
            ? normalizarNomeUnico(req.body.accountUsername) : req.body.accountUsername;
        if (!nome) return res.status(400).json({ error: 'Nome é obrigatório' });
        try {
            validarNomeFicha(nome);
        } catch (error) {
            if (error instanceof ValidationError) return res.status(400).json({ error: error.message });
            throw error;
        }
        if (accountUsername !== undefined && accountUsername !== null && typeof accountUsername !== 'string') {
            return res.status(400).json({ error: 'accountUsername deve ser texto.' });
        }
        if (senha !== undefined && senha !== null && typeof senha !== 'string') {
            return res.status(400).json({ error: 'senha deve ser texto.' });
        }
        // If creating for an account, ensure requestor owns that account or is master
        if (accountUsername && accountUsername.toLowerCase() !== req.account.username.toLowerCase() && !req.account.isMaster) {
            return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        }
        const existe = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (existe) return res.status(400).json({ error: "Já existe!" });
        const dadosBrutos = { ...req.body };
        delete dadosBrutos.accountUsername;
        Object.keys(dadosBrutos).forEach(campo => {
            if (campoInternoFicha(campo)) delete dadosBrutos[campo];
        });
        let dados;
        try {
            dados = syncExhaustion(validateFichaData(dadosBrutos), null);
        } catch (error) {
            if (error instanceof ValidationError) return res.status(400).json({ error: error.message });
            throw error;
        }
        dados._rev = 1;
        dados.hpRev = 0;
        const novaFicha = new Ficha(dados);
        novaFicha.nome = nome;
        if (typeof senha === 'string' && senha.length > 0) {
            novaFicha.senhaHash = await bcrypt.hash(senha, 10);
        }
        novaFicha.accountUsername = accountUsername || req.account.username;
        // JOGADOR nasce com a conta dona da ficha, ja na criacao.
        if (!String(novaFicha.jogador || '').trim()) {
            novaFicha.jogador = novaFicha.accountUsername;
        }
        await novaFicha.save();
        // if linked to account, add to account.characters
        if (novaFicha.accountUsername) {
            await Account.findOneAndUpdate({ username: { $regex: exactRegex(novaFicha.accountUsername) } }, { $addToSet: { characters: nome } });
        }
        // audit
        await auditLog(req.account, { ip: req.ip }, 'create_ficha', nome, { accountUsername });
        res.json({ ok: true, rev: 1 });
    } catch (error) {
        // Corrida de criacao com caixa diferente cai no indice unico.
        if (erroDuplicado(error)) return res.status(400).json({ error: 'Já existe!' });
        res.status(500).json({ error: 'Erro ao criar.' });
    }
});

// --- AUTH: registration, login, profile ---
async function authenticateToken(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return responderUnauthorized(res);
    try {
        const resolvido = await resolverContaDoToken(auth.substring(7));
        if (resolvido.erro === 'pending') {
            return responderErro(res, 403,
                'Conta aguardando aprovacao do mestre.', 'pending');
        }
        if (!resolvido.account) return responderUnauthorized(res, 'Invalid token');
        req.account = resolvido.account;
        next();
    } catch (error) {
        console.error('Failed to validate account session:', error.message);
        return res.status(500).json({ error: 'Error' });
    }
}
function exigirMestre(req, res) {
    if (req.account && req.account.isMaster) return true;
    responderForbidden(res);
    return false;
}

function nomeContaValido(username) {
    return !!username && username.length <= 60
        && !/[<>\u0000-\u001f\u007f]/.test(username);
}

// Registro: a primeira conta do banco nasce mestre ativa e ja entra
// (token na resposta, como antes). Com contas existentes, o cadastro
// cria conta pendente, sem token, e o mestre aprova no painel. Email
// ao mestre e aviso extra, nunca condicao para o cadastro valer.
// A corrida de banco vazio e decidida no banco: so um documento pode
// ter primeiraConta true (indice parcial unico). Quem perde a corrida
// nao vira mestre, entra como pendente igual a cadastro comum.
async function registrarContaPublica(req, res) {
    try {
        const username = normalizarNomeUnico(req.body?.username);
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const emailBruto = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
        if (!username || password.length < 6) {
            return res.status(400).json({ error: 'Informe usuario e senha com pelo menos 6 caracteres.' });
        }
        if (!nomeContaValido(username)) {
            return res.status(400).json({ error: 'Nome de usuario invalido.' });
        }
        if (emailBruto && !enderecoEmailSimples(emailBruto)) {
            return res.status(400).json({ error: 'Email invalido.' });
        }
        const exists = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (exists) {
            return res.status(409).json({
                error: exists.status === 'pending'
                    ? 'Ja existe um cadastro pendente com esse usuario. Aguarde a aprovacao do mestre.'
                    : 'Ja existe uma conta com esse usuario.',
                code: 'username_taken'
            });
        }
        let isFirstAccount = (await Account.countDocuments()) === 0;
        const hash = await bcrypt.hash(password, 10);
        const montarConta = (primeira) => new Account({
            username,
            passwordHash: hash,
            isMaster: primeira,
            status: primeira ? 'active' : 'pending',
            email: emailBruto,
            tokenVersion: 0,
            ...(primeira ? { primeiraConta: true } : {})
        });
        let acc = montarConta(isFirstAccount);
        try {
            await acc.save();
        } catch (error) {
            const perdeuPrimeiraConta = isFirstAccount && erroDuplicado(error)
                && error.keyPattern && error.keyPattern.primeiraConta;
            if (!perdeuPrimeiraConta) throw error;
            // Outro registro virou a primeira conta no meio do caminho.
            // Este cadastro segue como pendente, sem papel de mestre.
            isFirstAccount = false;
            acc = montarConta(false);
            await acc.save();
        }
        await auditLog(null, { ip: req.ip, username },
            isFirstAccount ? 'register_first_master' : 'register_pending', username, {});
        if (isFirstAccount) {
            return res.json({
                ok: true,
                status: 'active',
                username: acc.username,
                isMaster: true,
                token: assinarTokenConta(acc)
            });
        }
        void enviarEmailContaPendente({ username: acc.username, email: acc.email });
        return res.status(201).json({
            ok: true,
            status: 'pending',
            message: 'Cadastro recebido. Aguarde a aprovacao do mestre para entrar.'
        });
    } catch (e) {
        if (e && e.code === 11000) {
            return res.status(409).json({ error: 'Ja existe uma conta com esse usuario.', code: 'username_taken' });
        }
        return res.status(500).json({ error: 'Error' });
    }
}
app.post('/api/register', authRateLimit, registrarContaPublica);
app.post('/api/accounts/register', authRateLimit, registrarContaPublica);

app.post('/api/accounts/admin/register', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const username = normalizarNomeUnico(req.body?.username);
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
        const isMaster = req.body?.isMaster;
        // Mesma validacao do registro publico. isMaster so vale booleano
        // de verdade: texto "false" nao pode virar mestre por truthy.
        if (!username || password.length < 6) {
            return res.status(400).json({ error: 'Informe usuario e senha com pelo menos 6 caracteres.' });
        }
        if (!nomeContaValido(username)) {
            return res.status(400).json({ error: 'Nome de usuario invalido.' });
        }
        if (isMaster !== undefined && typeof isMaster !== 'boolean') {
            return res.status(400).json({ error: 'isMaster deve ser booleano.' });
        }
        if (req.body?.email !== undefined && req.body?.email !== null
            && typeof req.body.email !== 'string') {
            return res.status(400).json({ error: 'Email invalido.' });
        }
        if (email && !enderecoEmailSimples(email)) return res.status(400).json({ error: 'Email invalido.' });
        const exists = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (exists) {
            return res.status(409).json({
                error: exists.status === 'pending'
                    ? 'Ja existe um cadastro pendente com esse usuario. Aprove ou recuse no painel.'
                    : 'Ja existe uma conta com esse usuario.',
                code: 'username_taken'
            });
        }
        const hash = await bcrypt.hash(password, 10);
        const account = new Account({
            username, passwordHash: hash, isMaster: isMaster === true,
            status: 'active', email, tokenVersion: 0
        });
        await account.save();
        res.json({ ok: true });
    } catch (error) {
        if (erroDuplicado(error)) {
            return res.status(409).json({ error: 'Ja existe uma conta com esse usuario.', code: 'username_taken' });
        }
        res.status(500).json({ error: 'Error' });
    }
});

async function loginConta(req, res) {
    try {
        const username = normalizarNomeUnico(req.body?.username);
        const password = typeof req.body?.password === 'string' ? req.body.password : '';
        if (!username || !password) return res.status(400).json({ error: 'Missing' });
        const acc = await Account.findOne({ username: { $regex: exactRegex(username) } });
        // Compara mesmo sem conta, para o tempo de resposta nao revelar usuario.
        const ok = await bcrypt.compare(password, acc ? acc.passwordHash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
        if (!acc || !ok) {
            return res.status(401).json({ error: 'Invalid', code: 'unauthorized' });
        }
        if (!contaEstaAtiva(acc)) {
            return responderErro(res, 403,
                'Conta aguardando aprovacao do mestre.', 'pending');
        }
        res.json({ ok: true, status: 'active', username: acc.username, isMaster: !!acc.isMaster, token: assinarTokenConta(acc) });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
}
app.post('/api/login', authRateLimit, loginConta);
app.post('/api/accounts/login', authRateLimit, loginConta);

// Contas pendentes: so o mestre lista, aprova (ativa) ou recusa (apaga).
app.get('/api/mestre/contas-pendentes', authenticateToken, async (req, res) => {
    if (!exigirMestre(req, res)) return;
    try {
        const pendentes = await Account.find({ status: 'pending' })
            .select('username email createdAt').sort({ createdAt: 1 }).lean();
        res.json(pendentes.map(conta => ({
            username: conta.username,
            email: conta.email || '',
            createdAt: conta.createdAt ? new Date(conta.createdAt).toISOString() : null,
            status: 'pending'
        })));
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});
async function decidirContaPendente(req, res, aprovar) {
    if (!exigirMestre(req, res)) return;
    try {
        const username = typeof req.params.username === 'string' ? req.params.username.trim() : '';
        if (!username) return res.status(400).json({ error: 'Missing username' });
        const conta = await Account.findOne({
            username: { $regex: exactRegex(username) }, status: 'pending'
        });
        if (!conta) return res.status(404).json({ error: 'Conta pendente nao encontrada.' });
        if (aprovar) {
            conta.status = 'active';
            conta.isMaster = false;
            await conta.save();
            await auditLog(req.account, { ip: req.ip }, 'approve_pending_account', conta.username, {});
            return res.json({ ok: true, status: 'active', username: conta.username });
        }
        await Account.findByIdAndDelete(conta._id);
        await auditLog(req.account, { ip: req.ip }, 'reject_pending_account', conta.username, {});
        return res.json({ ok: true, status: 'rejected', username: conta.username });
    } catch (e) { return res.status(500).json({ error: 'Error' }); }
}
app.post('/api/mestre/contas-pendentes/:username/aprovar', authenticateToken,
    (req, res) => decidirContaPendente(req, res, true));
app.post('/api/mestre/contas-pendentes/:username/recusar', authenticateToken,
    (req, res) => decidirContaPendente(req, res, false));

// Encontro do mestre sincronizado entre aparelhos: so mestre le e grava.
app.get('/api/mestre/encontro', authenticateToken, async (req, res) => {
    if (!exigirMestre(req, res)) return;
    try {
        const encontro = await EncontroMestre.findOne({ id: 'master_encounter' }).lean();
        res.json({
            items: encontro && Array.isArray(encontro.items) ? encontro.items : [],
            updatedAt: encontro && encontro.updatedAt
                ? new Date(encontro.updatedAt).toISOString() : null
        });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});
app.put('/api/mestre/encontro', authenticateToken, async (req, res) => {
    if (!exigirMestre(req, res)) return;
    try {
        const items = validarItensEncontro(req.body);
        const encontro = await EncontroMestre.findOneAndUpdate(
            { id: 'master_encounter' },
            { $set: { items } },
            { upsert: true, new: true }
        ).lean();
        res.json({
            ok: true,
            items: encontro.items,
            updatedAt: encontro.updatedAt ? new Date(encontro.updatedAt).toISOString() : null
        });
    } catch (e) {
        if (e instanceof ValidationError) return res.status(400).json({ error: e.message });
        return res.status(500).json({ error: 'Error' });
    }
});

// Troca da propria senha: encerra as outras sessoes (tv sobe) e devolve
// token novo para a sessao atual continuar.
app.post('/api/accounts/change-password', authenticateToken, authRateLimit, async (req, res) => {
    try {
        const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
        if (!currentPassword || newPassword.length < 6) {
            return res.status(400).json({ error: 'Informe a senha atual e a nova senha com pelo menos 6 caracteres.' });
        }
        const conta = await Account.findById(req.account.id);
        if (!conta) return responderUnauthorized(res, 'Invalid token');
        const ok = await bcrypt.compare(currentPassword, conta.passwordHash);
        if (!ok) return responderUnauthorized(res, 'Senha atual incorreta.');
        conta.passwordHash = await bcrypt.hash(newPassword, 10);
        conta.tokenVersion = tokenVersionDaConta(conta) + 1;
        await conta.save();
        await auditLog(req.account, { ip: req.ip }, 'change_own_password', conta.username, {});
        res.json({ ok: true, token: assinarTokenConta(conta) });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.get('/api/accounts/me', authenticateToken, async (req, res) => {
    try {
        const acc = await Account.findById(req.account.id).lean();
        if (!acc) return res.status(404).json({ error: 'Not found' });

        const chars = await Ficha.find({ accountUsername: { $regex: exactRegex(acc.username) } }, 'nome fotoPerfil').lean();
        const linkedCharacters = [...new Set(chars.map(c => c.nome))].sort((a, b) => a.localeCompare(b));

        if (!acc.characters || acc.characters.length !== linkedCharacters.length || !linkedCharacters.every((nome, index) => acc.characters[index] === nome)) {
            await Account.findByIdAndUpdate(acc._id, { $set: { characters: linkedCharacters } });
            acc.characters = linkedCharacters;
        }

        delete acc.passwordHash;
        delete acc.tokenVersion;
        delete acc.primeiraConta;
        acc.status = contaEstaAtiva(acc) ? 'active' : 'pending';
        acc.characterProfiles = chars.map(({ nome, fotoPerfil }) => ({ nome, fotoPerfil: fotoPerfil || '' }));
        res.json(acc);
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.put('/api/accounts/preferences', authenticateToken, async (req, res) => {
    try {
        const prefs = req.body.preferences;
        if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
            return res.status(400).json({ error: 'Invalid preferences' });
        }
        const account = await Account.findById(req.account.id).select('preferences').lean();
        if (!account) return res.status(404).json({ error: 'Not found' });
        const merged = mergePreferences(account.preferences, prefs);
        await Account.findByIdAndUpdate(req.account.id, { $set: { preferences: merged } });
        res.json({ ok: true, preferences: merged });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

// --- Admin account management (minimal) ---
app.get('/api/accounts/list', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const accounts = await Account.find({ status: { $ne: 'pending' } }, '-passwordHash -tokenVersion -primeiraConta').lean();
        const fichas = await Ficha.find({ accountUsername: { $exists: true, $ne: '' } }, 'nome accountUsername').lean();
        const linkedByAccount = new Map();
        fichas.forEach(ficha => {
            const key = String(ficha.accountUsername || '').toLowerCase();
            if (!linkedByAccount.has(key)) linkedByAccount.set(key, []);
            linkedByAccount.get(key).push(ficha.nome);
        });
        res.json(accounts.map(account => ({
            ...account,
            status: 'active',
            characters: linkedByAccount.get(account.username.toLowerCase()) || []
        })));
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

async function ehUltimoMestreAtivo(conta) {
    if (!conta || !conta.isMaster || !contaEstaAtiva(conta)) return false;
    const total = await Account.countDocuments({ isMaster: true, status: { $ne: 'pending' } });
    return total <= 1;
}

app.post('/api/accounts/admin/update', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const username = normalizarNomeUnico(req.body?.username);
        const isMaster = req.body?.isMaster;
        if (!username) return res.status(400).json({ error: 'Missing' });
        if (typeof isMaster !== 'boolean') {
            return res.status(400).json({ error: 'isMaster deve ser booleano.' });
        }
        const alvo = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (!alvo) return res.status(404).json({ error: 'Account not found' });
        if (!isMaster && await ehUltimoMestreAtivo(alvo)) {
            return res.status(409).json({
                error: 'Nao e possivel rebaixar o unico mestre. Promova outra conta a mestre antes.',
                code: 'last_master'
            });
        }
        alvo.isMaster = isMaster;
        await alvo.save();
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

// Edit account credentials (username and/or password) - master only
app.post('/api/accounts/admin/edit', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const username = normalizarNomeUnico(req.body?.username);
        const newUsername = typeof req.body?.newUsername === 'string'
            ? normalizarNomeUnico(req.body.newUsername) : req.body?.newUsername;
        const newPassword = req.body.newPassword;
        if (!username) return res.status(400).json({ error: 'Missing username' });
        if (newUsername !== undefined && newUsername !== null && (typeof newUsername !== 'string' || !newUsername)) {
            return res.status(400).json({ error: 'newUsername deve ser texto nao vazio.' });
        }
        if (newPassword !== undefined && newPassword !== null && typeof newPassword !== 'string') {
            return res.status(400).json({ error: 'newPassword deve ser texto.' });
        }
        if (newUsername && (newUsername.length > 60 || /[<>\u0000-\u001f\u007f]/.test(newUsername))) {
            return res.status(400).json({ error: 'newUsername invalido.' });
        }
        if (newPassword && newPassword.length < 6) {
            return res.status(400).json({ error: 'newPassword deve ter pelo menos 6 caracteres.' });
        }
        const acc = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (!acc) return res.status(404).json({ error: 'Account not found' });
        // If changing username, ensure uniqueness
        if (newUsername && newUsername.toLowerCase() !== acc.username.toLowerCase()) {
            const exists = await Account.findOne({ username: { $regex: exactRegex(newUsername) } });
            if (exists) return res.status(400).json({ error: 'Username already exists' });
        }
        const prevUsername = acc.username;
        const renomeando = !!(newUsername && newUsername.toLowerCase() !== prevUsername.toLowerCase());
        let fichasRenomeadas = [];
        if (renomeando) {
            // Conta renomeada: vinculo do VTT aponta para o usuario antigo,
            // entao revoga e limpa antes de trocar o nome.
            fichasRenomeadas = await Ficha.find(
                { accountUsername: { $regex: exactRegex(prevUsername) } }).lean();
            for (const ficha of fichasRenomeadas) {
                await revogarVinculosVTT(ficha);
            }
        }
        if (newPassword) {
            const hash = await bcrypt.hash(newPassword, 10);
            acc.passwordHash = hash;
            // Troca de senha encerra as sessoes antigas da conta.
            acc.tokenVersion = tokenVersionDaConta(acc) + 1;
        }
        if (newUsername) acc.username = newUsername;
        await acc.save();
        if (renomeando && fichasRenomeadas.length) {
            await Ficha.updateMany(
                { _id: { $in: fichasRenomeadas.map(ficha => ficha._id) } },
                { $unset: unsetVinculoVTT(fichasRenomeadas) }
            );
        }
        // If username changed, update all fichas.accountUsername and account.characters sets
        if (newUsername && newUsername.toLowerCase() !== prevUsername.toLowerCase()) {
            await Ficha.updateMany({ accountUsername: { $regex: exactRegex(prevUsername) } }, { $set: { accountUsername: newUsername } });
            // Move characters array if needed
            await Account.updateMany({ username: { $regex: exactRegex(prevUsername) } }, { $unset: { characters: 1 } });
            // Ensure target account has character refs (recompute from fichas)
            const chars = await Ficha.find({ accountUsername: newUsername }, 'nome').lean();
            await Account.findOneAndUpdate({ username: newUsername }, { $set: { characters: chars.map(c => c.nome) } });
        }
        await auditLog(req.account, { ip: req.ip }, 'edit_account', acc.username, { previous: prevUsername });
        const ehPropriaConta = String(acc._id) === String(req.account.id);
        res.json({
            ok: true,
            // Se o mestre trocou a propria senha, a sessao atual continua
            // com token novo; as outras caem pela versao antiga.
            ...(ehPropriaConta && newPassword ? { token: assinarTokenConta(acc) } : {})
        });
    } catch (e) {
        if (erroDuplicado(e)) {
            return res.status(409).json({ error: 'Ja existe uma conta com esse usuario.', code: 'username_taken' });
        }
        res.status(500).json({ error: 'Error' });
    }
});

app.post('/api/accounts/admin/delete', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
        if (!username) return res.status(400).json({ error: 'Missing' });
        const alvo = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (!alvo) return res.status(404).json({ error: 'Account not found' });
        if (await ehUltimoMestreAtivo(alvo)) {
            return res.status(409).json({
                error: 'Nao e possivel apagar o unico mestre. Promova outra conta a mestre antes.',
                code: 'last_master'
            });
        }
        const fichasDaConta = await Ficha.find(
            { accountUsername: { $regex: exactRegex(alvo.username) } }).lean();
        let revogacao = { vinculos: 0, revogados: 0, falhas: 0 };
        for (const ficha of fichasDaConta) {
            const parcial = await revogarVinculosVTT(ficha);
            revogacao = {
                vinculos: revogacao.vinculos + parcial.vinculos,
                revogados: revogacao.revogados + parcial.revogados,
                falhas: revogacao.falhas + parcial.falhas
            };
        }
        await Account.findByIdAndDelete(alvo._id);
        // Fichas ficam orfas e sem vinculo com o VTT.
        await Ficha.updateMany(
            { accountUsername: { $regex: exactRegex(alvo.username) } },
            { $unset: { accountUsername: 1, ...unsetVinculoVTT(fichasDaConta) } }
        );
        await auditLog(req.account, { ip: req.ip }, 'delete_account', alvo.username, { revogacaoVTT: revogacao });
        res.json({ ok: true, revogacaoVTT: revogacao });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/load-ficha-mestre', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (!ficha) return res.status(404).json({ error: "Não encontrado" });
        res.json(sanitizeFicha(ficha));
    } catch (error) { res.status(500).json({ error: "Erro interno" }); }
});

// Acesso legado por nome e senha da ficha. Sem senha definida, nao abre:
// ficha assim so entra pela conta vinculada ou pelo mestre.
app.post('/api/load-ficha', authRateLimit, async (req, res) => {
    try {
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
        const senha = typeof req.body.senha === 'string' ? req.body.senha : '';
        if (!nome || !senha) return res.status(401).send();
        const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (!ficha) return res.status(404).send();

        let ok = false;
        if (typeof ficha.senhaHash === 'string' && ficha.senhaHash) {
            ok = await bcrypt.compare(senha, ficha.senhaHash);
        } else if (typeof ficha.senha === 'string' && ficha.senha) {
            ok = ficha.senha === senha;
            if (ok) {
                // Migra a senha antiga em texto puro para hash, uma unica vez.
                ficha.senhaHash = await bcrypt.hash(senha, 10);
                ficha.senha = undefined;
                await ficha.save();
            }
        }
        if (!ok) return res.status(401).send();
        res.json(sanitizeFicha(ficha));
    } catch (error) { res.status(500).send(); }
});

// Load ficha by account (authenticated)
app.post('/api/load-ficha-account', authenticateToken, async (req, res) => {
    try {
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const ficha = await Ficha.findOne({
            nome: { $regex: exactRegex(nome) },
            accountUsername: { $regex: exactRegex(req.account.username) }
        });
        if (!ficha) return res.status(404).json({ error: 'Not found' });
        res.json(sanitizeFicha(ficha));
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/save-ficha', authenticateToken, async (req, res) => {
    try {
        if (!isPlainObject(req.body)) return res.status(400).json({ error: 'Corpo invalido.' });
        const nome = normalizarNomeUnico(req.body.nome);
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const baseRev = req.body._baseRev;
        const changedFields = req.body._changedFields;
        if (baseRev !== undefined && baseRev !== null && !Number.isFinite(Number(baseRev))) {
            return res.status(400).json({ error: '_baseRev deve ser numero.' });
        }
        if (changedFields !== undefined && (!Array.isArray(changedFields)
            || changedFields.some(field => typeof field !== 'string'))) {
            return res.status(400).json({ error: '_changedFields deve ser uma lista de textos.' });
        }
        const fichaDataBruta = { ...req.body };
        delete fichaDataBruta.collapsedSections;
        // hpRev e o relogio do HP do VTT: so o /api/sync-hp incrementa.
        // Cliente com revisao velha nao sobrescreve o HP do banco.
        const clientHpRev = Number.isInteger(req.body.hpRev) ? req.body.hpRev : undefined;
        const requestedAccount = typeof fichaDataBruta.accountUsername === 'string'
            ? normalizarNomeUnico(fichaDataBruta.accountUsername) : undefined;
        if (fichaDataBruta.accountUsername !== undefined && fichaDataBruta.accountUsername !== null
            && typeof fichaDataBruta.accountUsername !== 'string') {
            return res.status(400).json({ error: 'accountUsername deve ser texto.' });
        }
        delete fichaDataBruta.accountUsername;
        // Campo interno e vinculo com o VTT sao do servidor: cliente nao
        // cria, nao altera e nao ressuscita vinculo revogado mandando o
        // campo de volta no salvamento.
        Object.keys(fichaDataBruta).forEach(campo => {
            if (campoInternoFicha(campo)) delete fichaDataBruta[campo];
        });
        ['inventory', 'spells', 'abilities'].forEach(collection => {
            if (Array.isArray(fichaDataBruta[collection])) {
                fichaDataBruta[collection] = fichaDataBruta[collection].map(item => {
                    if (!isPlainObject(item)) return item;
                    const cleanItem = { ...item };
                    delete cleanItem.expanded;
                    return cleanItem;
                });
            }
        });
        let fichaData;
        try {
            fichaData = validateFichaData(fichaDataBruta);
        } catch (error) {
            if (error instanceof ValidationError) return res.status(400).json({ error: error.message });
            throw error;
        }
        fichaData.nome = nome;

        let savedFicha = null;
        let mergeResult = null;
        let hpIgnorado = false;
        for (let attempt = 0; attempt < 3 && !savedFicha; attempt++) {
            const existingDoc = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } }).lean();
            const existing = existingDoc ? sanitizeFicha(existingDoc) : null;
            // Ficha existente so salva pelo dono ou pelo mestre. Orfa
            // tambem: player nao reivindica nem sobrescreve ficha sem
            // dono, quem atribui dono a ela e o mestre.
            if (existing && !canEditFicha(req.account, existing)) {
                return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
            }
            let accountUsername;
            if (existing && req.account.isMaster && requestedAccount !== undefined) {
                accountUsername = requestedAccount;
            } else if (existing) {
                accountUsername = existing.accountUsername;
            } else {
                accountUsername = req.account.isMaster && requestedAccount
                    ? requestedAccount : req.account.username;
            }
            if (!existing) {
                try {
                    validarNomeFicha(nome);
                } catch (error) {
                    if (error instanceof ValidationError) {
                        return res.status(400).json({ error: error.message });
                    }
                    throw error;
                }
            }
            mergeResult = mergeFichaData(existing, fichaData, baseRev, changedFields);
            const toSave = { ...mergeResult.data, nome: existing ? existing.nome : nome, accountUsername };
            delete toSave.planarAllyMap;
            delete toSave.planarAllyMaps;
            Object.keys(toSave).forEach(campo => {
                if (/^vtt/i.test(campo)) delete toSave[campo];
            });
            if (existing) {
                if (existing.planarAllyMap !== undefined) toSave.planarAllyMap = existing.planarAllyMap;
                if (existing.planarAllyMaps !== undefined) toSave.planarAllyMaps = existing.planarAllyMaps;
                Object.keys(existing).forEach(campo => {
                    if (/^vtt/i.test(campo)) toSave[campo] = existing[campo];
                });
                const donoAntigo = String(existing.accountUsername || '').toLowerCase();
                const donoNovo = String(accountUsername || '').toLowerCase();
                if (donoAntigo !== donoNovo && vinculosVTTDaFicha(existing).length) {
                    // Ficha trocou de dono: acesso do dono antigo no grid cai.
                    await revogarVinculosVTT(existing);
                    Object.keys(unsetVinculoVTT(existing)).forEach(campo => delete toSave[campo]);
                    toSave._limparVinculoVTT = true;
                }
            }
            if (existing) {
                const dbHpRev = Number.isInteger(existing.hpRev) ? existing.hpRev : 0;
                // Sem hpRev e aba velha: se o token ja mexeu no HP
                // (dbHpRev > 0), o valor velho nao sobrescreve o do grid.
                const hpVelho = clientHpRev === undefined ? dbHpRev > 0 : clientHpRev !== dbHpRev;
                if (hpVelho) {
                    hpIgnorado = Number(toSave.vidaAtual) !== Number(existing.vidaAtual)
                        || Number(toSave.vidaTempAtual) !== Number(existing.vidaTempAtual);
                    toSave.vidaAtual = existing.vidaAtual;
                    toSave.vidaTempAtual = existing.vidaTempAtual;
                }
                toSave.hpRev = dbHpRev;
            } else {
                toSave.hpRev = 0;
            }
            const limparVinculoVTT = toSave._limparVinculoVTT === true;
            delete toSave._limparVinculoVTT;
            delete toSave._id;
            delete toSave.__v;
            delete toSave.createdAt;
            delete toSave.updatedAt;
            if (!existing) {
                try {
                    savedFicha = await Ficha.create(toSave);
                    savedFicha = savedFicha.toObject();
                } catch (error) {
                    if (error && error.code === 11000) continue;
                    throw error;
                }
            } else {
                const currentRev = Number.isFinite(Number(existing._rev)) ? Number(existing._rev) : 0;
                const revFilter = existingDoc._rev === undefined || existingDoc._rev === null
                    ? { $or: [{ _rev: { $exists: false } }, { _rev: null }, { _rev: 0 }] }
                    : { _rev: currentRev };
                savedFicha = await Ficha.findOneAndUpdate(
                    { _id: existingDoc._id, ...revFilter },
                    limparVinculoVTT
                        ? { $set: toSave, $unset: unsetVinculoVTT(existing) }
                        : { $set: toSave },
                    { new: true, lean: true, runValidators: true }
                );
                // findOneAndUpdate com $set nao apaga campo removido na mescla.
                // Campo interno nunca entra na remocao: listar senhaHash ou
                // hpRev em _changedFields sem mandar o valor nao apaga nada
                // do servidor.
                if (savedFicha && Array.isArray(changedFields)) {
                    const removals = changedFields.filter(field =>
                        !Object.prototype.hasOwnProperty.call(fichaData, field)
                        && !campoInternoFicha(field)
                        && !['nome', 'accountUsername', 'conditions', 'description']
                            .includes(field.split('.')[0]));
                    if (removals.length) {
                        const unset = Object.fromEntries(removals.map(field => [field, 1]));
                        savedFicha = await Ficha.findByIdAndUpdate(
                            savedFicha._id, { $unset: unset }, { new: true, lean: true }
                        ) || savedFicha;
                    }
                }
            }
        }
        if (!savedFicha) {
            return res.status(409).json({ error: 'A ficha mudou durante o salvamento. Recarregue e tente de novo.' });
        }
        emitFichaAtualizada({ ...savedFicha, conditions: undefined });
        schedulePlanarAllySync(savedFicha, req.account, req.ip);
        await auditLog(req.account, { ip: req.ip }, 'save_ficha', nome, {
            size: JSON.stringify(req.body).length, rev: mergeResult.rev, merged: mergeResult.merged
        });
        res.json({
            ok: true, rev: mergeResult.rev, merged: mergeResult.merged,
            hpIgnorado,
            vidaAtual: savedFicha.vidaAtual,
            vidaTempAtual: savedFicha.vidaTempAtual,
            hpRev: savedFicha.hpRev
        });
    } catch (error) {
        console.error('Erro ao salvar ficha:', error.message);
        res.status(500).json({ error: 'Erro ao salvar' });
    }
});

app.post('/api/sync-condition', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized', code: 'unauthorized' });
    }

    const { characterId, condition, active, tokenId, exhaustionLevel } = req.body || {};
    if (
        !mongoose.Types.ObjectId.isValid(characterId) ||
        typeof condition !== 'string' ||
        !CONDITION_IDS.includes(condition) ||
        typeof active !== 'boolean' ||
        (tokenId !== undefined && (typeof tokenId !== 'string' || tokenId.length > 128)) ||
        (exhaustionLevel !== undefined
            && (!Number.isInteger(exhaustionLevel) || exhaustionLevel < 0 || exhaustionLevel > 6))
    ) {
        return res.status(400).json({ error: 'Invalid condition update' });
    }

    try {
        const ficha = await Ficha.findById(characterId);
        if (!ficha) return res.status(404).json({ error: 'Character not found' });

        const conditions = new Set(Array.isArray(ficha.conditions) ? ficha.conditions : []);
        if (active) conditions.add(condition);
        else conditions.delete(condition);
        // Nivel explicito do VTT manda na exaustao. Mexer em outra
        // condicao nao rebaixa nem zera o nivel ja gravado na ficha.
        const temNivelVtt = exhaustionLevel !== undefined && exhaustionLevel !== null
            && Number.isFinite(Number(exhaustionLevel));
        const synced = condition === 'exhaustion' && temNivelVtt
            ? syncExhaustion(
                { conditions: [...conditions], exhaustionLevel: Number(exhaustionLevel) },
                ['exhaustionLevel']
            )
            : syncExhaustion(
                { conditions: [...conditions], exhaustionLevel: ficha.exhaustionLevel },
                ['conditions']
            );
        ficha.conditions = synced.conditions;
        ficha.exhaustionLevel = synced.exhaustionLevel;
        ficha._rev = (Number.isFinite(Number(ficha._rev)) ? Number(ficha._rev) : 0) + 1;
        await ficha.save();

        const update = {
            characterId: String(ficha._id),
            condition,
            active: ficha.conditions.includes(condition),
            _rev: ficha._rev,
            exhaustionLevel: ficha.exhaustionLevel,
            ...(tokenId !== undefined ? { tokenId } : {})
        };
        io.to(characterRoom(update.characterId)).emit('character:condition_toggle', update);
        io.to('masters').emit('character:condition_toggle', update);
        schedulePlanarAllySync(ficha, null, req.ip);
        res.json({ ok: true, conditions: ficha.conditions, _rev: ficha._rev, exhaustionLevel: ficha.exhaustionLevel });
    } catch (error) {
        console.error('Falha ao sincronizar condição do PlanarAlly:', error.message);
        res.status(500).json({ error: 'Failed to sync condition' });
    }
});

app.post('/api/sync-notes', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized', code: 'unauthorized' });
    }

    const { characterId, topics } = req.body || {};
    if (
        !mongoose.Types.ObjectId.isValid(characterId) ||
        !Array.isArray(topics) ||
        topics.length > 50
    ) {
        return res.status(400).json({ error: 'Invalid notes update' });
    }

    const normalizedTopics = [];
    const topicIds = new Set();
    for (const topic of topics) {
        if (
            !topic ||
            typeof topic.id !== 'string' ||
            topic.id.length > 64 ||
            typeof topic.title !== 'string' ||
            topic.title.trim().length === 0 ||
            topic.title.length > 80 ||
            typeof topic.text !== 'string' ||
            topic.text.length > 20000 ||
            topicIds.has(topic.id)
        ) {
            return res.status(400).json({ error: 'Invalid note topic' });
        }
        topicIds.add(topic.id);
        normalizedTopics.push({
            id: topic.id,
            title: topic.id === 'base' ? 'Base' : topic.title.trim(),
            text: topic.text
        });
    }

    if (!topicIds.has('base')) {
        normalizedTopics.unshift({ id: 'base', title: 'Base', text: '' });
    }

    try {
        const ficha = await Ficha.findById(characterId);
        if (!ficha) return res.status(404).json({ error: 'Character not found' });

        const description = ficha.description && typeof ficha.description === 'object'
            ? ficha.description.toObject?.() || ficha.description
            : {};
        description.anotacoes = normalizedTopics.find((topic) => topic.id === 'base').text;
        description.anotacoesTopicos = normalizedTopics;
        ficha.description = description;
        ficha._rev = (Number.isFinite(Number(ficha._rev)) ? Number(ficha._rev) : 0) + 1;
        await ficha.save();

        const updatedFicha = ficha.toObject();
        emitFichaAtualizada({ ...updatedFicha, conditions: undefined });
        res.json({ ok: true, rev: ficha._rev });
    } catch (error) {
        console.error('Falha ao sincronizar anotações do PlanarAlly:', error.message);
        res.status(500).json({ error: 'Failed to sync notes' });
    }
});

// HP editado no VTT volta para a ficha. Grava so vidaAtual,
// vidaTempAtual e hpRev (incrementado), sem tocar no resto da ficha.
app.post('/api/sync-hp', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized', code: 'unauthorized' });
    }

    const { characterId, vidaAtual, vidaTempAtual } = req.body || {};
    // Null nao e zero: Number(null) vale 0 e apagava o HP da ficha.
    // So numero ou texto numerico entra.
    if (
        !mongoose.Types.ObjectId.isValid(characterId) ||
        toFiniteNumber(vidaAtual) === null ||
        toFiniteNumber(vidaTempAtual) === null
    ) {
        return res.status(400).json({ error: 'Invalid hp update' });
    }

    try {
        const ficha = await Ficha.findById(characterId);
        if (!ficha) return res.status(404).json({ error: 'Character not found' });

        const clamped = clampHpFicha(ficha, vidaAtual, vidaTempAtual);
        const updatedFicha = await Ficha.findByIdAndUpdate(
            characterId,
            { $set: clamped, $inc: { hpRev: 1 } },
            { new: true, lean: true, runValidators: false }
        );
        emitFichaAtualizada({ ...updatedFicha, conditions: undefined });
        res.json({
            ok: true,
            vidaAtual: updatedFicha.vidaAtual,
            vidaTempAtual: updatedFicha.vidaTempAtual,
            hpRev: updatedFicha.hpRev
        });
    } catch (error) {
        console.error('Falha ao sincronizar HP do PlanarAlly:', error.message);
        res.status(500).json({ error: 'Failed to sync hp' });
    }
});

// O compendio do VTT pergunta quem e mestre para filtrar os Itens
// Magicos no servidor do VTT antes de entregar o catalogo. So o servidor
// do VTT, com o segredo compartilhado, pode perguntar.
app.post('/api/vtt-catalog-role', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const username = normalizarNomeUnico(req.body && req.body.username);
    if (!username || username.length > 60) {
        return res.status(400).json({ error: 'Invalid username' });
    }

    try {
        // Caixa nao distingue conta, e conta pendente nao e mestre para
        // o compendio, mesmo com isMaster gravado.
        const account = await Account.findOne({ username: { $regex: exactRegex(username) } })
            .select('isMaster status').lean();
        res.json({ isMaster: !!account && !!account.isMaster && contaEstaAtiva(account) });
    } catch (error) {
        console.error('Falha ao confirmar papel para o compendio do VTT:', error.message);
        res.status(500).json({ error: 'Failed to confirm role' });
    }
});

app.get('/api/mapa-sso', authenticateToken, (req, res) => {
    if (!SSO_SECRET) {
        return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });
    }

    const requestedRedirect = req.query.redirect;
    const redirect = typeof requestedRedirect === 'string'
        && requestedRedirect.startsWith('/')
        && !requestedRedirect.startsWith('//')
        ? requestedRedirect
        : '/';
    const ssoToken = jwt.sign(
        { username: req.account.username, isMaster: req.account.isMaster },
        SSO_SECRET,
        { expiresIn: '2m' }
    );
    const ssoUrl = new URL(`${PLANARALLY_URL}/api/sso`);
    ssoUrl.searchParams.set('token', ssoToken);
    ssoUrl.searchParams.set('redirect', redirect);

    res.json({ url: ssoUrl.toString() });
});

app.get('/api/mapas', authenticateToken, async (req, res) => {
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    try {
        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/mapas`, {
            headers: { 'Authorization': `Bearer ${SSO_SECRET}` },
            signal: AbortSignal.timeout(10000)
        });
        if (!response.ok) {
            console.warn(`PlanarAlly rejeitou a listagem de mapas (HTTP ${response.status}).`);
            return res.status(502).json({ error: 'Não foi possível carregar os mapas do PlanarAlly.' });
        }

        const data = await response.json();
        if (!data || !Array.isArray(data.mapas)) {
            return res.status(502).json({ error: 'Resposta inválida ao carregar mapas do PlanarAlly.' });
        }

        const [accounts, fichas] = await Promise.all([
            Account.find({}, 'username isMaster').lean(),
            Ficha.find({}, 'nome personagem accountUsername planarAllyMap planarAllyMaps').lean()
        ]);
        const linkedByAccount = new Map();
        const associationsByKey = new Map();
        fichas.forEach(ficha => {
            const key = String(ficha.accountUsername || '').toLowerCase();
            if (!linkedByAccount.has(key)) linkedByAccount.set(key, []);
            linkedByAccount.get(key).push(ficha.nome);

            const links = [
                ...(Array.isArray(ficha.planarAllyMaps) ? ficha.planarAllyMaps : []),
                ficha.planarAllyMap
            ].filter(Boolean);
            links.forEach(link => {
                const associationKey = [
                    ficha.nome,
                    link.creator,
                    link.room_name,
                    String(link.location_id)
                ].join('\u0000');
                associationsByKey.set(associationKey, {
                    ficha: ficha.nome,
                    accountUsername: ficha.accountUsername || '',
                    ...link
                });
            });
        });
        res.json({
            mapas: data.mapas,
            contas: accounts.filter(account => !account.isMaster).map(account => ({
                username: account.username,
                isMaster: account.isMaster,
                characters: linkedByAccount.get(account.username.toLowerCase()) || [],
                characterDetails: fichas
                    .filter(ficha => String(ficha.accountUsername || '').toLowerCase() === account.username.toLowerCase())
                    .map(ficha => ({ ficha: ficha.nome, personagem: ficha.personagem || ficha.nome }))
            })),
            associacoes: Array.from(associationsByKey.values())
        });
    } catch (error) {
        console.error('Erro ao carregar mapas do PlanarAlly:', error.message);
        res.status(502).json({ error: 'Erro de conexão ao carregar mapas do PlanarAlly.' });
    }
});

app.post('/api/mapas/criar', authenticateToken, async (req, res) => {
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    const roomName = req.body && req.body.room_name;
    if (typeof roomName !== 'string' || !roomName.trim()) {
        return res.status(400).json({ error: 'Informe o nome do grid.' });
    }

    try {
        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/mapas`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify({
                room_name: roomName.trim(),
                creator: req.account.username
            }),
            signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
            return res.status(response.status === 409 ? 409 : 502).json({
                error: data.error || 'Não foi possível criar o grid.'
            });
        }
        res.json(data);
    } catch (error) {
        console.error('Erro ao criar grid:', error.message);
        res.status(502).json({ error: 'Erro de conexão ao criar o grid.' });
    }
});

app.post('/api/mapas/associar', authenticateToken, async (req, res) => {
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    // O usuario no VTT e sempre a conta do site (SSO entra com ela).
    // Qualquer username no corpo e ignorado de proposito.
    const { ficha: fichaNome, accountUsername, personagem, creator, room_name: roomName, location_id: locationId, create_token: createToken, token_uuid: tokenUuid } = req.body;
    if (![fichaNome, accountUsername, personagem, creator, roomName].every(value => typeof value === 'string' && value.trim())
        || (typeof locationId !== 'string' && typeof locationId !== 'number')) {
        return res.status(400).json({ error: 'Informe ficha, conta, personagem, campanha e localização.' });
    }
    // Token existente escolhido pelo mestre vai por uuid, nunca por
    // nome solto. Criar token novo e escolher um existente sao
    // caminhos excludentes.
    const tokenEscolhido = typeof tokenUuid === 'string' && tokenUuid.trim() ? tokenUuid.trim() : null;
    if ((tokenUuid !== undefined && tokenUuid !== null && !tokenEscolhido)
        || (tokenEscolhido && tokenEscolhido.length > 128)
        || (tokenEscolhido && createToken === true)) {
        return res.status(400).json({ error: 'Informe um token válido ou peça para criar um novo, não os dois.' });
    }

    try {
        const account = await Account.findOne({ username: { $regex: exactRegex(accountUsername.trim()) } });
        if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });

        const ficha = await Ficha.findOne({
            nome: fichaNome.trim(),
            accountUsername: { $regex: exactRegex(account.username) }
        });
        if (!ficha) return res.status(404).json({ error: 'Ficha não pertence à conta selecionada.' });

        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/associar-mapa`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify({
                username: account.username,
                personagem: personagem.trim(),
                creator: creator.trim(),
                room_name: roomName.trim(),
                location_id: locationId,
                create_token: createToken === true,
                token_uuid: tokenEscolhido || undefined,
                character_id: String(ficha._id),
                ficha: montarPayloadSyncFicha(ficha)
            }),
            signal: AbortSignal.timeout(10000)
        });
        const corpo = await response.text().catch(() => '');
        let data = {};
        try { data = JSON.parse(corpo); } catch { data = { error: corpo.trim() }; }
        if (!response.ok || !data.ok || typeof data.redirect_path !== 'string') {
            console.warn(`PlanarAlly rejeitou o vínculo de mapa (HTTP ${response.status}).`);
            const status = [400, 404, 409].includes(response.status) ? response.status : 502;
            return res.status(status).json({ error: data.error || 'PlanarAlly não confirmou o vínculo do mapa. Confira o token escolhido e tente de novo.' });
        }
        if (!Number(data.tokens_vinculados)) {
            return res.status(409).json({
                error: 'Nenhum token foi vinculado nesta localização. Selecione um token existente ou peça para criar um novo.'
            });
        }

        const planarAllyMap = {
            username: account.username,
            personagem: typeof data.personagem === 'string' && data.personagem.trim()
                ? data.personagem.trim()
                : personagem.trim(),
            token_uuid: typeof data.token_uuid === 'string' && data.token_uuid
                ? data.token_uuid
                : tokenEscolhido || undefined,
            creator: creator.trim(),
            room_name: roomName.trim(),
            location_id: locationId,
            redirect_path: data.redirect_path,
            location: data.location,
            accountUsername: account.username,
            scope: 'location'
        };
        const existingLinks = [
            ...(Array.isArray(ficha.planarAllyMaps) ? ficha.planarAllyMaps : []),
            ficha.planarAllyMap
        ].filter(Boolean);
        const linksByKey = new Map();
        existingLinks.forEach(link => {
            const key = [link.creator, link.room_name, String(link.location_id)].join('\u0000');
            linksByKey.set(key, link);
        });
        const currentKey = [planarAllyMap.creator, planarAllyMap.room_name, String(planarAllyMap.location_id)].join('\u0000');
        linksByKey.set(currentKey, planarAllyMap);
        const savedLinks = Array.from(linksByKey.values());
        await Ficha.findOneAndUpdate(
            { _id: ficha._id },
            { $set: { planarAllyMaps: savedLinks, planarAllyMap } },
            { runValidators: false }
        );

        res.json({
            ok: true,
            ficha: ficha.nome,
            tokens_vinculados: Number(data.tokens_vinculados) || 0,
            ...planarAllyMap
        });
    } catch (error) {
        console.error('Erro ao associar ficha a mapa do PlanarAlly:', error.message);
        res.status(502).json({ error: 'Erro de conexão ao associar ficha ao mapa.' });
    }
});

// Migracao de vinculo antigo: o token pertencia a um usuario do VTT com
// nome de personagem, mas o SSO entra com a conta do site. Cria primeiro
// o vinculo novo (conta do jogador) e so depois remove o antigo. Se
// qualquer etapa falhar, o vinculo salvo nao muda e da para tentar de
// novo pelo painel, sem o jogador perder o acesso no meio do caminho.
app.post('/api/mapas/reassociar', authenticateToken, async (req, res) => {
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    const {
        ficha: fichaNome,
        accountUsername,
        creator,
        room_name: roomName,
        location_id: locationId
    } = req.body;
    if (![fichaNome, accountUsername, creator, roomName].every(value => typeof value === 'string' && value.trim())
        || (typeof locationId !== 'string' && typeof locationId !== 'number')
        || !Number.isSafeInteger(Number(locationId)) || Number(locationId) < 1) {
        return res.status(400).json({ error: 'Informe ficha, conta, campanha e localização.' });
    }

    try {
        const account = await Account.findOne({ username: { $regex: exactRegex(accountUsername.trim()) } });
        if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });

        const ficha = await Ficha.findOne({
            nome: fichaNome.trim(),
            accountUsername: { $regex: exactRegex(account.username) }
        });
        if (!ficha) return res.status(404).json({ error: 'Ficha não pertence à conta selecionada.' });

        const linksByKey = new Map();
        [
            ...(Array.isArray(ficha.planarAllyMaps) ? ficha.planarAllyMaps : []),
            ficha.planarAllyMap
        ].filter(Boolean).forEach(link => {
            const key = [link.creator, link.room_name, String(link.location_id)].join('\u0000');
            linksByKey.set(key, link);
        });
        const currentKey = [creator.trim(), roomName.trim(), String(locationId)].join('\u0000');
        const link = linksByKey.get(currentKey);
        if (!link) {
            return res.status(404).json({ error: 'Este vínculo não está salvo para a ficha selecionada.' });
        }

        // Conflito: outra ficha aponta para o mesmo token nesta
        // localizacao. Nao mexe em nada e lista quem e, para o mestre
        // resolver antes.
        const otherFichas = await Ficha.find({}, 'nome planarAllyMap planarAllyMaps').lean();
        const conflitos = [];
        otherFichas.forEach(otherFicha => {
            if (otherFicha.nome === ficha.nome) return;
            const otherLinks = [
                ...(Array.isArray(otherFicha.planarAllyMaps) ? otherFicha.planarAllyMaps : []),
                otherFicha.planarAllyMap
            ].filter(Boolean);
            otherLinks.forEach(otherLink => {
                if (otherLink.creator === link.creator
                    && otherLink.room_name === link.room_name
                    && String(otherLink.location_id) === String(link.location_id)
                    && ((link.token_uuid && otherLink.token_uuid === link.token_uuid)
                        || String(otherLink.personagem || '').toLowerCase() === String(link.personagem || '').toLowerCase())) {
                    conflitos.push(otherFicha.nome);
                }
            });
        });
        if (conflitos.length) {
            return res.status(409).json({
                error: `Outra ficha também aponta para o token "${link.personagem}" nesta localização: ${conflitos.join(', ')}. Resolva esse vínculo antes de reassociar.`,
                conflitos
            });
        }

        // 1. Vinculo novo primeiro, com a conta do jogador.
        const assocResponse = await fetch(`${PLANARALLY_INTERNAL_URL}/api/associar-mapa`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify({
                username: account.username,
                personagem: link.personagem,
                creator: link.creator,
                room_name: link.room_name,
                location_id: Number(link.location_id),
                create_token: false,
                // Reparo pelo token salvo, por uuid, quando o vinculo
                // ja tem um. Vinculo antigo sem uuid segue pelo
                // carimbo da ficha, nunca pelo nome.
                token_uuid: typeof link.token_uuid === 'string' && link.token_uuid ? link.token_uuid : undefined,
                character_id: String(ficha._id),
                ficha: montarPayloadSyncFicha(ficha)
            }),
            signal: AbortSignal.timeout(10000)
        });
        const assocData = await assocResponse.json().catch(() => ({}));
        if (!assocResponse.ok || !assocData.ok) {
            return res.status(502).json({
                error: assocData.error || 'PlanarAlly não confirmou o vínculo novo. Nada foi removido.'
            });
        }
        if (!Number(assocData.tokens_vinculados)) {
            return res.status(409).json({
                error: `O token "${link.personagem}" não existe mais nesta localização. Recrie o token ou revogue o vínculo antigo antes de reassociar. Nada foi removido.`
            });
        }

        // 2. So com o novo de pe, remove o usuario antigo, preservando
        // outras localizacoes onde o mesmo acesso antigo ainda vale.
        const jaCorreto = String(link.username || '').toLowerCase() === account.username.toLowerCase();
        if (!jaCorreto) {
            const preserveLocationIds = new Set();
            otherFichas.forEach(otherFicha => {
                const otherLinks = [
                    ...(Array.isArray(otherFicha.planarAllyMaps) ? otherFicha.planarAllyMaps : []),
                    otherFicha.planarAllyMap
                ].filter(Boolean);
                otherLinks.forEach(otherLink => {
                    const isSameOldAccess = String(otherLink.username || '').toLowerCase() === String(link.username || '').toLowerCase()
                        && String(otherLink.personagem || '').toLowerCase() === String(link.personagem || '').toLowerCase()
                        && otherLink.creator === link.creator
                        && otherLink.room_name === link.room_name;
                    const isCurrentLink = otherFicha.nome === ficha.nome
                        && String(otherLink.location_id) === String(link.location_id);
                    if (isSameOldAccess && !isCurrentLink) {
                        const preserveLocationId = Number(otherLink.location_id);
                        if (Number.isSafeInteger(preserveLocationId)) preserveLocationIds.add(preserveLocationId);
                    }
                });
            });

            const revokeResponse = await fetch(`${PLANARALLY_INTERNAL_URL}/api/revogar-mapa`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${SSO_SECRET}`
                },
                body: JSON.stringify({
                    username: link.username,
                    personagem: link.personagem,
                    character_id: String(ficha._id),
                    creator: link.creator,
                    room_name: link.room_name,
                    location_id: Number(link.location_id),
                    scope: link.scope === 'location' ? 'location' : 'room',
                    preserve_location_ids: Array.from(preserveLocationIds)
                }),
                signal: AbortSignal.timeout(10000)
            });
            const revokeData = await revokeResponse.json().catch(() => ({}));
            if (!revokeResponse.ok || !revokeData.ok) {
                return res.status(502).json({
                    error: 'O vínculo novo foi criado, mas o antigo não foi removido. O jogador já entra com a conta dele; tente reassociar de novo para limpar o antigo.'
                });
            }
        }

        // 3. Atualiza o vinculo salvo para a conta do jogador.
        const updatedLink = {
            ...link,
            username: account.username,
            accountUsername: account.username,
            personagem: typeof assocData.personagem === 'string' && assocData.personagem.trim()
                ? assocData.personagem.trim()
                : link.personagem,
            token_uuid: typeof assocData.token_uuid === 'string' && assocData.token_uuid
                ? assocData.token_uuid
                : link.token_uuid,
            redirect_path: assocData.redirect_path || link.redirect_path,
            location: assocData.location || link.location,
            scope: 'location'
        };
        linksByKey.set(currentKey, updatedLink);
        const savedLinks = Array.from(linksByKey.values());
        await Ficha.findOneAndUpdate(
            { _id: ficha._id },
            { $set: { planarAllyMaps: savedLinks, planarAllyMap: updatedLink } },
            { runValidators: false }
        );

        await auditLog(req.account, { ip: req.ip }, 'reassociate_map_access', ficha.nome, {
            usernameAntigo: link.username,
            usernameNovo: account.username,
            personagem: link.personagem,
            creator: link.creator,
            room_name: link.room_name,
            location_id: link.location_id,
            tokens_vinculados: Number(assocData.tokens_vinculados) || 0
        });
        res.json({
            ok: true,
            ficha: ficha.nome,
            jaCorreto,
            usernameAntigo: link.username,
            username: account.username,
            tokens_vinculados: Number(assocData.tokens_vinculados) || 0
        });
    } catch (error) {
        console.error('Erro ao reassociar acesso ao mapa:', error.message);
        res.status(502).json({ error: 'Erro de conexão ao reassociar acesso no PlanarAlly.' });
    }
});

app.post('/api/mapas/revogar', authenticateToken, async (req, res) => {
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    const {
        ficha: fichaNome,
        accountUsername,
        creator,
        room_name: roomName,
        location_id: locationId
    } = req.body;
    if (![fichaNome, accountUsername, creator, roomName].every(value => typeof value === 'string' && value.trim())
        || (typeof locationId !== 'string' && typeof locationId !== 'number')
        || !Number.isSafeInteger(Number(locationId)) || Number(locationId) < 1) {
        return res.status(400).json({ error: 'Informe ficha, conta, campanha e localização.' });
    }

    let remoteRevoked = false;
    try {
        const account = await Account.findOne({ username: { $regex: exactRegex(accountUsername.trim()) } });
        if (!account) return res.status(404).json({ error: 'Conta não encontrada.' });

        const ficha = await Ficha.findOne({
            nome: fichaNome.trim(),
            accountUsername: { $regex: exactRegex(account.username) }
        });
        if (!ficha) return res.status(404).json({ error: 'Ficha não pertence à conta selecionada.' });

        const linksByKey = new Map();
        [
            ...(Array.isArray(ficha.planarAllyMaps) ? ficha.planarAllyMaps : []),
            ficha.planarAllyMap
        ].filter(Boolean).forEach(link => {
            const key = [link.creator, link.room_name, String(link.location_id)].join('\u0000');
            linksByKey.set(key, link);
        });
        const currentKey = [creator.trim(), roomName.trim(), String(locationId)].join('\u0000');
        // A verdade e o vinculo salvo: username e personagem revogados
        // sao os dele, nunca os que vierem no corpo do pedido.
        const link = linksByKey.get(currentKey);
        if (!link) {
            return res.status(404).json({ error: 'Este vínculo não está salvo para a ficha selecionada.' });
        }

        const otherFichas = await Ficha.find({}, 'nome planarAllyMap planarAllyMaps').lean();
        const preserveLocationIds = new Set();
        otherFichas.forEach(otherFicha => {
            const otherLinks = [
                ...(Array.isArray(otherFicha.planarAllyMaps) ? otherFicha.planarAllyMaps : []),
                otherFicha.planarAllyMap
            ].filter(Boolean);
            otherLinks.forEach(otherLink => {
                const isSamePlanarAllyAccess = String(otherLink.username || '').toLowerCase() === link.username.toLowerCase()
                    && String(otherLink.personagem || '').toLowerCase() === String(link.personagem || '').toLowerCase()
                    && otherLink.creator === link.creator
                    && otherLink.room_name === link.room_name;
                const isCurrentLink = otherFicha.nome === ficha.nome
                    && otherLink.creator === link.creator
                    && otherLink.room_name === link.room_name
                    && String(otherLink.location_id) === String(link.location_id)
                    && String(otherLink.username).toLowerCase() === link.username.toLowerCase()
                    && String(otherLink.personagem).toLowerCase() === link.personagem.toLowerCase();
                if (isSamePlanarAllyAccess && !isCurrentLink) {
                    const preserveLocationId = Number(otherLink.location_id);
                    if (Number.isSafeInteger(preserveLocationId)) preserveLocationIds.add(preserveLocationId);
                }
            });
        });

        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/revogar-mapa`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify({
                username: link.username,
                personagem: link.personagem,
                character_id: String(ficha._id),
                creator: link.creator,
                room_name: link.room_name,
                location_id: Number(link.location_id),
                scope: link.scope === 'location' ? 'location' : 'room',
                preserve_location_ids: Array.from(preserveLocationIds)
            }),
            signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok) {
            console.warn(`PlanarAlly rejeitou a revogação do vínculo (HTTP ${response.status}).`);
            return res.status(502).json({ error: data.error || 'PlanarAlly não confirmou a revogação.' });
        }
        remoteRevoked = true;

        const remainingLinks = Array.from(linksByKey.entries())
            .filter(([key, savedLink]) => key !== currentKey || savedLink !== link)
            .map(([, savedLink]) => savedLink);
        ficha.planarAllyMaps = remainingLinks;
        ficha.planarAllyMap = remainingLinks.length ? remainingLinks[remainingLinks.length - 1] : undefined;
        await ficha.save();

        await auditLog(req.account, { ip: req.ip }, 'revoke_map_access', ficha.nome, {
            username: link.username,
            personagem: link.personagem,
            creator: link.creator,
            room_name: link.room_name,
            location_id: link.location_id,
            tokens_revogados: Number(data.tokens_revogados) || 0
        });
        res.json({
            ok: true,
            ficha: ficha.nome,
            tokens_revogados: Number(data.tokens_revogados) || 0
        });
    } catch (error) {
        console.error('Erro ao revogar acesso ao mapa:', error.message);
        res.status(remoteRevoked ? 500 : 502).json({
            error: remoteRevoked
                ? 'Acesso revogado no PlanarAlly, mas não foi possível atualizar o vínculo salvo. Atualize os mapas e tente novamente.'
                : 'Erro de conexão ao revogar acesso no PlanarAlly.'
        });
    }
});

app.post('/api/deletar-ficha', authenticateToken, async (req, res) => {
    try {
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const existing = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (!existing) return res.status(404).json({ error: 'Not found' });
        if (!req.account.isMaster && (!existing.accountUsername || existing.accountUsername.toLowerCase() !== req.account.username.toLowerCase())) {
            return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        }
        const revogacao = await revogarVinculosVTT(existing);
        await Ficha.findOneAndDelete({ nome: { $regex: exactRegex(nome) } });
        await removeFromLayout(existing.nome, null);
        if (existing.accountUsername) {
            await Account.findOneAndUpdate(
                { username: { $regex: exactRegex(existing.accountUsername) } },
                { $pull: { characters: existing.nome } }
            );
        }
        await auditLog(req.account, { ip: req.ip }, 'delete_ficha', nome, { revogacaoVTT: revogacao });
        res.json({ ok: true, revogacaoVTT: revogacao });
    } catch (error) { res.status(500).json({ error: "Erro ao deletar" }); }
});

app.post('/api/editar-credenciais', authenticateToken, async (req, res) => {
    try {
        const nomeAntigo = normalizarNomeUnico(req.body?.nomeAntigo);
        const novoNome = typeof req.body?.novoNome === 'string'
            ? normalizarNomeUnico(req.body.novoNome) : req.body?.novoNome;
        const novaSenha = req.body.novaSenha;
        if (!nomeAntigo) return res.status(400).json({ error: 'Missing name' });
        if (novaSenha !== undefined && novaSenha !== null && typeof novaSenha !== 'string') {
            return res.status(400).json({ error: 'novaSenha deve ser texto.' });
        }
        const existing = await Ficha.findOne({ nome: { $regex: exactRegex(nomeAntigo) } });
        if (!existing) return res.status(404).json({ error: 'Not found' });
        // Only owner or master can change credentials
        if (!req.account.isMaster && (!existing.accountUsername || existing.accountUsername.toLowerCase() !== req.account.username.toLowerCase())) {
            return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        }
        if (!novoNome || typeof novoNome !== 'string') return res.status(400).json({ error: 'Missing name' });
        try {
            validarNomeFicha(novoNome);
        } catch (error) {
            if (error instanceof ValidationError) return res.status(400).json({ error: error.message });
            throw error;
        }
        if (nomeAntigo.toLowerCase() !== novoNome.toLowerCase()) {
            const existe = await Ficha.findOne({ nome: { $regex: exactRegex(novoNome) } });
            if (existe) return res.status(400).json({ error: "Nome já existe!" });
        }
        const renomeandoFicha = nomeAntigo.toLowerCase() !== novoNome.toLowerCase();
        const revogacao = renomeandoFicha
            ? await revogarVinculosVTT(existing) : { vinculos: 0, revogados: 0, falhas: 0 };
        const update = { $set: { nome: novoNome } };
        if (renomeandoFicha) update.$unset = { ...unsetVinculoVTT(existing) };
        if (typeof novaSenha === 'string' && novaSenha.length > 0) {
            update.$set.senhaHash = await bcrypt.hash(novaSenha, 10);
            update.$unset = { ...(update.$unset || {}), senha: 1 };
        }
        await Ficha.findOneAndUpdate({ nome: { $regex: exactRegex(nomeAntigo) } }, update);
        if (existing.nome !== novoNome) {
            await removeFromLayout(existing.nome, novoNome);
            if (existing.accountUsername) {
                await Account.findOneAndUpdate(
                    { username: { $regex: exactRegex(existing.accountUsername) } },
                    { $pull: { characters: existing.nome } }
                );
                await Account.findOneAndUpdate(
                    { username: { $regex: exactRegex(existing.accountUsername) } },
                    { $addToSet: { characters: novoNome } }
                );
            }
        }
        await auditLog(req.account, { ip: req.ip }, 'edit_credentials', novoNome,
            { previous: nomeAntigo, revogacaoVTT: revogacao });
        res.json({ ok: true, revogacaoVTT: revogacao });
    } catch (error) {
        if (erroDuplicado(error)) return res.status(400).json({ error: 'Nome já existe!' });
        res.status(500).json({ error: "Erro ao editar." });
    }
});

// Remove character from account linkage (master only)
app.post('/api/ficha/unlink-account', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden', code: 'forbidden' });
        const nome = typeof req.body.nome === 'string' ? req.body.nome.trim() : '';
        const accountUsername = typeof req.body.accountUsername === 'string' ? req.body.accountUsername.trim() : '';
        if (!nome || !accountUsername) return res.status(400).json({ error: 'Missing name or account' });
        
        const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (!ficha) return res.status(404).json({ error: 'Not found' });
        const revogacao = await revogarVinculosVTT(ficha);
        await Ficha.findOneAndUpdate(
            { _id: ficha._id },
            { $unset: { accountUsername: 1, ...unsetVinculoVTT(ficha) } }
        );
        await Account.findOneAndUpdate(
            { username: { $regex: exactRegex(accountUsername) } },
            { $pull: { characters: ficha.nome } }
        );
        await auditLog(req.account, { ip: req.ip }, 'unlink_character', ficha.nome,
            { account: accountUsername, revogacaoVTT: revogacao });
        res.json({ ok: true, revogacaoVTT: revogacao });
    } catch (error) { res.status(500).json({ error: "Erro ao desvincular." }); }
});

const MAX_SUBMAP_VIDEO_CHARS = 10_000_000;
function validatePins(pins, existingPins) {
    if (!Array.isArray(pins)) throw new ValidationError('Pins devem ser uma lista.');
    if (pins.length > 500) throw new ValidationError('Pins demais: limite de 500.');
    // Tetos de sanidade, generosos para o uso real do mapa: galeria,
    // descricao, subpins e tamanho total nao crescem sem limite a ponto
    // de travar o mapa ou estourar o documento no banco. Valor antigo
    // ja gravado e reenviado igual continua aceito, como o video.
    const LIMITE_NOME = 120;
    const LIMITE_DESC = 20000;
    const LIMITE_IMAGEM = 3_000_000;
    const LIMITE_GALERIA_ITENS = 30;
    const LIMITE_GALERIA_TOTAL = 12_000_000;
    const LIMITE_SUBPINS = 200;
    const LIMITE_PROFUNDIDADE = 3;
    const LIMITE_TOTAL_PINS = 2000;
    const LIMITE_PIN_TOTAL = 14_000_000;
    const existingById = new Map((existingPins || []).map(pin => [String(pin.id), pin]));
    const seen = new Set();
    let totalPins = 0;
    const igualAoExistente = (valor, existente) => {
        if (valor === existente) return true;
        if (Array.isArray(valor) && Array.isArray(existente)) {
            return JSON.stringify(valor) === JSON.stringify(existente);
        }
        return false;
    };
    const validarTexto = (pin, existing, field, limite, rotulo) => {
        const valor = pin[field];
        if (valor === undefined || valor === null) return;
        if (typeof valor !== 'string') {
            throw new ValidationError(`Pin ${pin.id}: ${field} deve ser texto.`);
        }
        if (valor.length > limite && !igualAoExistente(valor, existing && existing[field])) {
            throw new ValidationError(
                `Pin "${pin.nome || pin.id}": ${rotulo} longo demais (maximo ${limite} caracteres). Nada foi salvo.`);
        }
    };
    const validarPin = (pin, existing, profundidade) => {
        totalPins += 1;
        if (totalPins > LIMITE_TOTAL_PINS) {
            throw new ValidationError(`Pins e subpins demais: limite de ${LIMITE_TOTAL_PINS} no total. Nada foi salvo.`);
        }
        if (profundidade > LIMITE_PROFUNDIDADE) {
            throw new ValidationError(`Pin "${pin.nome || pin.id}": subpins aninhados demais. Nada foi salvo.`);
        }
        ['lat', 'lng'].forEach(field => {
            if (pin[field] === undefined || pin[field] === null) return;
            const numero = toFiniteNumber(pin[field]);
            if (numero === null || Math.abs(numero) > 1_000_000) {
                throw new ValidationError(`Pin ${pin.nome || pin.id}: ${field} deve ser numero dentro da faixa do mapa.`);
            }
        });
        validarTexto(pin, existing, 'nome', LIMITE_NOME, 'nome');
        validarTexto(pin, existing, 'desc', LIMITE_DESC, 'descricao');
        validarTexto(pin, existing, 'descricao', LIMITE_DESC, 'descricao');
        validarTexto(pin, existing, 'icon', LIMITE_IMAGEM, 'icone');
        validarTexto(pin, existing, 'subMapMediaType', 20, 'tipo do submapa');
        if (pin.gallery !== undefined && pin.gallery !== null) {
            if (!Array.isArray(pin.gallery)
                || pin.gallery.some(item => typeof item !== 'string')) {
                throw new ValidationError(`Pin ${pin.nome || pin.id}: gallery deve ser lista de textos.`);
            }
            const galeriaAntiga = existing && existing.gallery;
            if (!igualAoExistente(pin.gallery, galeriaAntiga)) {
                if (pin.gallery.length > LIMITE_GALERIA_ITENS) {
                    throw new ValidationError(
                        `Pin "${pin.nome || pin.id}": galeria com imagens demais (maximo ${LIMITE_GALERIA_ITENS}). Nada foi salvo.`);
                }
                let totalGaleria = 0;
                pin.gallery.forEach(item => {
                    if (item.length > LIMITE_IMAGEM) {
                        throw new ValidationError(
                            `Pin "${pin.nome || pin.id}": imagem da galeria grande demais. Use uma imagem menor. Nada foi salvo.`);
                    }
                    totalGaleria += item.length;
                });
                if (totalGaleria > LIMITE_GALERIA_TOTAL) {
                    throw new ValidationError(
                        `Pin "${pin.nome || pin.id}": galeria grande demais no total. Nada foi salvo.`);
                }
            }
        }
        // Pins sao todos publicos. Campo visibility de front antigo
        // e aceito e ignorado, sem gravar e sem erro.
        delete pin.visibility;
        const isVideo = pin.subMapMediaType === 'video'
            || (typeof pin.subMapUrl === 'string' && pin.subMapUrl.startsWith('data:video/'));
        if (pin.subMapUrl !== undefined && pin.subMapUrl !== null
            && typeof pin.subMapUrl !== 'string') {
            throw new ValidationError(`Pin ${pin.id}: subMapUrl deve ser texto.`);
        }
        if (typeof pin.subMapUrl === 'string'
            && pin.subMapUrl.length > MAX_SUBMAP_VIDEO_CHARS
            && !igualAoExistente(pin.subMapUrl, existing && existing.subMapUrl)) {
            if (isVideo) {
                const fileMb = ((pin.subMapUrl.length * 3) / 4 / 1_000_000).toFixed(1);
                const error = new ValidationError(
                    `Video do submapa do pin "${pin.nome || pin.id}" tem cerca de ${fileMb} MB e passa do limite de 7 MB de arquivo `
                    + '(10 milhoes de caracteres em base64 no servidor). '
                    + 'Use um video menor ou um link externo. Nada foi salvo.'
                );
                error.statusCode = 413;
                throw error;
            }
            throw new ValidationError(
                `Pin "${pin.nome || pin.id}": submapa grande demais. Use uma imagem menor ou um link externo. Nada foi salvo.`);
        }
        if (pin.subPins !== undefined && pin.subPins !== null) {
            if (!Array.isArray(pin.subPins)
                || pin.subPins.some(sub => !isPlainObject(sub))) {
                throw new ValidationError(`Pin ${pin.nome || pin.id}: subPins deve ser lista de objetos.`);
            }
            if (pin.subPins.length > LIMITE_SUBPINS) {
                throw new ValidationError(
                    `Pin "${pin.nome || pin.id}": subpins demais (maximo ${LIMITE_SUBPINS}). Nada foi salvo.`);
            }
            const subExistentes = new Map(
                (existing && Array.isArray(existing.subPins) ? existing.subPins : [])
                    .map(sub => [String(sub && sub.id), sub]));
            const subVistos = new Set();
            pin.subPins.forEach(sub => {
                if (sub.id !== undefined && sub.id !== null) {
                    if (toFiniteNumber(sub.id) === null) {
                        throw new ValidationError(`Subpin do pin "${pin.nome || pin.id}" sem id numerico.`);
                    }
                    const chave = String(Number(sub.id));
                    if (subVistos.has(chave)) {
                        throw new ValidationError(`Subpin duplicado no pin "${pin.nome || pin.id}": id ${sub.id}.`);
                    }
                    subVistos.add(chave);
                }
                validarPin(sub, subExistentes.get(String(sub.id)), profundidade + 1);
            });
        }
    };
    pins.forEach((pin, index) => {
        if (!isPlainObject(pin)) throw new ValidationError(`Pin ${index + 1} invalido: deve ser um objeto.`);
        if (toFiniteNumber(pin.id) === null
            || Math.abs(Number(pin.id)) > Number.MAX_SAFE_INTEGER) {
            throw new ValidationError(`Pin ${index + 1} sem id numerico.`);
        }
        const idKey = String(Number(pin.id));
        if (seen.has(idKey)) throw new ValidationError(`Pin duplicado: id ${pin.id}.`);
        seen.add(idKey);
        const existing = existingById.get(String(pin.id));
        validarPin(pin, existing, 0);
        const tamanhoTotal = JSON.stringify(pin).length;
        if (tamanhoTotal > LIMITE_PIN_TOTAL
            && !(existing && JSON.stringify(existing).length >= tamanhoTotal)) {
            throw new ValidationError(
                `Pin "${pin.nome || pin.id}" grande demais no total. Reduza galeria ou submapa. Nada foi salvo.`);
        }
    });
    return pins;
}
// Troca segura: valida tudo antes, grava os novos por cima e so depois
// remove os que sairam. Em falha no meio, o mapa fica com sobra, nunca
// vazio nem parcial. Transacao quando o Mongo aceita.
async function replacePins(pins, pinModel) {
    const model = pinModel || Pin;
    const ids = pins.map(pin => Number(pin.id));
    const writeAll = async (session) => {
        if (pins.length) {
            await model.bulkWrite(
                pins.map(pin => ({
                    replaceOne: {
                        filter: { id: Number(pin.id) },
                        replacement: { ...pin, id: Number(pin.id) },
                        upsert: true
                    }
                })),
                session ? { session } : {}
            );
        }
        await model.deleteMany({ id: { $nin: ids } }, session ? { session } : {});
    };
    if (!pinModel && mongoose.connection.readyState === 1) {
        let session = null;
        try {
            session = await mongoose.startSession();
            await session.withTransaction(async () => writeAll(session));
            return;
        } catch (error) {
            const unsupported = /transaction|replica set|mongos/i.test(String(error.message || ''));
            if (!unsupported) throw error;
            console.warn('Mongo sem transacao para pins, usando troca em duas etapas:', error.message);
        } finally {
            if (session) await session.endSession().catch(() => {});
        }
    }
    await writeAll(null);
}

app.get('/api/mapa-pins', authenticateToken, async (req, res) => {
    try {
        const pins = await Pin.find({}).lean();
        // Todos os pins sao publicos para qualquer conta logada, sem
        // filtro por papel. Sem login nao entra. Pin antigo com
        // visibility no banco aparece para todos os logados, com o
        // campo removido na leitura. Criar, substituir e apagar pins
        // continua so para o mestre nas rotas POST e DELETE abaixo.
        res.json(pins.map(pin => {
            const { visibility, ...limpo } = pin;
            if (Array.isArray(limpo.subPins)) {
                limpo.subPins = limpo.subPins.map(sub => {
                    if (!isPlainObject(sub)) return sub;
                    const { visibility: _subVisibility, ...subLimpo } = sub;
                    return subLimpo;
                });
            }
            return limpo;
        }));
    } catch (error) { res.status(500).json({ error: 'Erro ao buscar pins' }); }
});

app.post('/api/mapa-pins', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) {
            return res.status(403).json({ error: 'So o mestre substitui os pins do mapa.', code: 'forbidden' });
        }
        const existingPins = await Pin.find({}).lean();
        if (Array.isArray(req.body)) {
            const pins = validatePins(req.body, existingPins);
            await replacePins(pins);
        } else if (isPlainObject(req.body)) {
            const [pin] = validatePins([req.body], existingPins);
            await Pin.findOneAndUpdate(
                { id: Number(pin.id) },
                { $set: { ...pin, id: Number(pin.id) }, $unset: { visibility: '' } },
                { upsert: true, new: true }
            );
        } else {
            return res.status(400).json({ error: 'Pins devem ser uma lista ou um objeto.' });
        }
        res.json({ ok: true });
    } catch (error) {
        if (error instanceof ValidationError) {
            return res.status(error.statusCode || 400).json({ error: error.message });
        }
        console.error('Erro ao salvar pins:', error.message);
        res.status(500).json({ error: 'Erro ao salvar pins. Nada foi apagado do mapa.' });
    }
});

app.delete('/api/mapa-pins/:id', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) {
            return res.status(403).json({ error: 'So o mestre apaga pins do mapa.', code: 'forbidden' });
        }
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Id de pin invalido.' });
        await Pin.findOneAndDelete({ id });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: 'Erro ao deletar pin' }); }
});

// 404 em JSON para a API e erro final sem vazar pilha.
app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Rota nao encontrada.' });
});
app.use((err, req, res, next) => {
    console.error('Erro nao tratado:', err.message);
    if (res.headersSent) return next(err);
    res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Erro interno.' });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
    server.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));
    ensureTrackerLoaded().catch(() => {});
}
module.exports = {
    app,
    server,
    io,
    sanitizeFicha,
    publicFichaSummary,
    validateFichaData,
    mergeFichaData,
    syncExhaustion,
    mergePreferences,
    pruneLayoutData,
    applyTrackerUpdate,
    advanceTrackerTurn,
    normalizeTrackerState,
    sanitizeTrackerItem,
    removeFromTrackerState,
    addToTrackerState,
    catalogoExigeMestre,
    catalogoSemLoginPermitido,
    acessoCatalogoPermitido,
    normalizarFonteMonstro,
    normalizarFonteCatalogo,
    removerCamposOriginal,
    itemMagicoCatalogo,
    campoInternoFicha,
    catalogoParaResposta,
    validatePins,
    replacePins,
    validarNomeFicha,
    validarItensEncontro,
    montarResumoFichaMestre,
    montarPayloadSyncFicha,
    vinculosVTTDaFicha,
    unsetVinculoVTT,
    ValidationError,
    CONDITION_IDS
};

