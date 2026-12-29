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

const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';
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
    return obj;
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
        deathSaves: obj.deathSaves,
        inspiracao: obj.inspiracao
    };
}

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
    preferences: { type: mongoose.Schema.Types.Mixed, default: {} },
    characters: [{ type: String }]
}, { timestamps: true });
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
}, { strict: false }); 
const Ficha = mongoose.model('Ficha', FichaSchema);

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
    return !!account && (
        account.isMaster ||
        !ficha.accountUsername ||
        ficha.accountUsername.toLowerCase() === String(account.username || '').toLowerCase()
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

async function syncFichaToPlanarAlly(ficha) {
    if (!SSO_SECRET) return false;
    try {
        const response = await fetch(`${PLANARALLY_INTERNAL_URL}/api/sync-ficha`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${SSO_SECRET}`
            },
            body: JSON.stringify({
                characterId: String(ficha._id),
                nome: ficha.nome,
                personagem: ficha.personagem || ficha.nome,
                vidaAtual: ficha.vidaAtual,
                vidaTotalCalculada: ficha.vidaTotalCalculada,
                vidaTempAtual: ficha.vidaTempAtual,
                conditions: Array.isArray(ficha.conditions) ? ficha.conditions : [],
                classeArmadura: ficha.classeArmadura,
                inventarioRapido: derivarInventarioRapido(ficha),
                anotacoes: ficha.description?.anotacoes || '',
                anotacoesTopicos: Array.isArray(ficha.description?.anotacoesTopicos)
                    ? ficha.description.anotacoesTopicos
                    : []
            }),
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

let serverTrackerList = []; 

// Socket anonimo so escuta (overlays de iniciativa e portrait).
// Escrever (dados, tracker, condicoes) exige conta logada e valida no banco.
io.use(async (socket, next) => {
    socket.data.account = null;
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (typeof token === 'string' && token.length > 0) {
        try {
            const payload = jwt.verify(token, JWT_SECRET);
            const account = await Account.findById(payload.id).select('username isMaster').lean();
            if (account) {
                socket.data.account = { id: payload.id, username: account.username, isMaster: !!account.isMaster };
            }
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
    const img = typeof item.img === 'string' && item.img.length <= 2_000_000 ? item.img : '';
    return {
        id: typeof item.id === 'number' || typeof item.id === 'string' ? item.id : Date.now(),
        name,
        val: Number.isFinite(Number(item.val)) ? Number(item.val) : 0,
        img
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

io.on('connection', (socket) => {
    if (socket.data.account?.isMaster) socket.join('masters');
    socket.emit('sync_tracker_update', serverTrackerList);

    socket.on('portrait:subscribe', (payload) => {
        const nome = payload && typeof payload.nome === 'string' ? payload.nome.trim().slice(0, 80) : '';
        if (nome) socket.join(portraitRoom(nome));
    });

    socket.on('dados_rolados', (data) => {
        if (!socket.data.account) return;
        const payload = sanitizeDicePayload(data);
        if (payload) io.emit('dados_rolados', payload);
    });

    socket.on('update_tracker', (lista) => {
        if (!socket.data.account || !Array.isArray(lista)) return;
        serverTrackerList = lista.slice(0, 100).map(sanitizeTrackerItem).filter(Boolean);
        io.emit('sync_tracker_update', serverTrackerList);
    });

    socket.on('add_to_tracker', (rawItem) => {
        if (!socket.data.account) return;
        const item = sanitizeTrackerItem(rawItem);
        if (!item) return;
        const normalizeName = (value = '') => String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const key = normalizeName(item.name);
        const idx = serverTrackerList.findIndex(x => normalizeName(x?.name) === key);
        if (idx >= 0) { serverTrackerList[idx] = item; }
        else if (serverTrackerList.length < 100) { serverTrackerList.push(item); }
        io.emit('sync_tracker_update', serverTrackerList);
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
            respond({ ok: true });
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
        if (
            !mongoose.Types.ObjectId.isValid(characterId) ||
            !CONDITION_IDS.includes(condition) ||
            typeof active !== 'boolean' ||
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
            ficha.conditions = [...conditions];
            await ficha.save();

            const update = { characterId, condition, active };
            io.to(characterRoom(characterId)).emit('character:condition_toggle', update);
            const planarAllySynced = await syncFichaToPlanarAlly(ficha);
            respond({ ok: true, planarAllySynced });
        } catch (error) {
            console.error('Falha ao atualizar condicao da ficha:', error.message);
            respond({ ok: false, error: 'server_error' });
        }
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
app.get('/api/catalog/:tipo', (req, res) => {
    const tipo = req.params.tipo;
    if (!CATALOG_TYPES.has(tipo)) return res.status(404).json([]);
    const possiblePaths = [ path.join(__dirname, 'data', `${tipo}.json`), path.join(__dirname, 'data', `${tipo}_db.json`) ];
    for (const p of possiblePaths) {
        let stat;
        try { stat = fs.statSync(p); } catch { continue; }
        const cached = catalogCache.get(tipo);
        if (!cached || cached.path !== p || cached.mtimeMs !== stat.mtimeMs) {
            try {
                const fileData = JSON.parse(fs.readFileSync(p, 'utf-8'));
                catalogCache.set(tipo, { path: p, mtimeMs: stat.mtimeMs, body: JSON.stringify(fileData) });
            } catch (e) {
                console.error(`Erro arquivo ${p}:`, e);
                continue;
            }
        }
        const entry = catalogCache.get(tipo);
        const etag = `"${tipo}-${entry.mtimeMs}"`;
        res.set('Cache-Control', 'public, max-age=300');
        res.set('ETag', etag);
        if (req.headers['if-none-match'] === etag) return res.status(304).end();
        return res.type('application/json').send(entry.body);
    }
    res.json([]);
});

app.get('/api/layout', async (req, res) => {
    try {
        let layout = await Layout.findOne({ id: "master_layout" });
        if (!layout) { layout = new Layout({ folders: [], uncategorized: [] }); await layout.save(); }
        res.json(layout);
    } catch (error) { res.status(500).json({ error: "Erro ao carregar layout" }); }
});

app.post('/api/save-layout', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const folders = Array.isArray(req.body.folders) ? req.body.folders.slice(0, 100) : null;
        const uncategorized = Array.isArray(req.body.uncategorized) ? req.body.uncategorized.slice(0, 500) : null;
        if (!folders || !uncategorized) return res.status(400).json({ error: 'Invalid layout' });
        await Layout.findOneAndUpdate({ id: "master_layout" }, { folders, uncategorized }, { upsert: true, new: true });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao salvar layout" }); }
});

app.get('/api/lista-personagens', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const fichas = await Ficha.find({}, 'nome');
        res.json(fichas.map(f => f.nome));
    } catch (error) { res.status(500).json({ error: 'Erro ao buscar lista' }); }
});

app.post('/api/criar-ficha', authenticateToken, async (req, res) => {
    try {
        const { nome, senha, accountUsername } = req.body;
        if (!nome) return res.status(400).json({ error: "Nome é obrigatório" });
        // If creating for an account, ensure requestor owns that account or is master
        if (accountUsername && accountUsername.toLowerCase() !== req.account.username.toLowerCase() && !req.account.isMaster) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        const existe = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (existe) return res.status(400).json({ error: "Já existe!" });
        const dados = { ...req.body };
        // Campos de controle nunca vem do cliente.
        ['_id', '__v', 'senha', 'senhaHash', 'passwordHash', 'accountUsername', 'isMaster', 'createdAt', 'updatedAt']
            .forEach(campo => delete dados[campo]);
        const novaFicha = new Ficha(dados);
        novaFicha.nome = nome;
        if (typeof senha === 'string' && senha.length > 0) {
            novaFicha.senhaHash = await bcrypt.hash(senha, 10);
        }
        novaFicha.accountUsername = accountUsername || req.account.username;
        await novaFicha.save();
        // if linked to account, add to account.characters
        if (novaFicha.accountUsername) {
            await Account.findOneAndUpdate({ username: novaFicha.accountUsername }, { $addToSet: { characters: nome } });
        }
        // audit
        await auditLog(req.account, { ip: req.ip }, 'create_ficha', nome, { accountUsername });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao criar." }); }
});

// --- AUTH: registration, login, profile ---
async function authenticateToken(req, res, next) {
    const auth = req.headers.authorization;
    if (!auth || !auth.startsWith('Bearer ')) return res.status(401).json({ error: 'Unauthorized' });
    const token = auth.substring(7);
    let payload;
    try {
        payload = jwt.verify(token, JWT_SECRET);
    } catch (error) {
        return res.status(401).json({ error: 'Invalid token' });
    }

    try {
        const account = await Account.findById(payload.id).select('username isMaster').lean();
        if (!account) return res.status(401).json({ error: 'Invalid token' });
        req.account = { ...payload, username: account.username, isMaster: !!account.isMaster };
        next();
    } catch (error) {
        console.error('Failed to validate account session:', error.message);
        return res.status(500).json({ error: 'Error' });
    }
}

// Registro publico fechado: conta nova quem cria e o mestre, pelo painel.
// A unica excecao e a primeira conta do banco, que nasce mestre.
app.post('/api/accounts/register', authRateLimit, async (req, res) => {
    try {
        const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        if (!username || password.length < 6) return res.status(400).json({ error: 'Missing' });
        const isFirstAccount = (await Account.countDocuments()) === 0;
        if (!isFirstAccount) {
            return res.status(403).json({ error: 'Registro desativado. Peca uma conta ao mestre.' });
        }
        const exists = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (exists) return res.status(400).json({ error: 'Username exists' });
        const hash = await bcrypt.hash(password, 10);
        const acc = new Account({ username, passwordHash: hash, isMaster: true });
        await acc.save();
        const token = jwt.sign({ id: acc._id, username: acc.username, isMaster: acc.isMaster }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ token });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/accounts/admin/register', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const { username, password, isMaster } = req.body;
        if (!username || !password) return res.status(400).json({ error: 'Missing' });
        const exists = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (exists) return res.status(400).json({ error: 'Username exists' });
        const hash = await bcrypt.hash(password, 10);
        const account = new Account({ username, passwordHash: hash, isMaster: !!isMaster });
        await account.save();
        res.json({ ok: true });
    } catch (error) {
        res.status(500).json({ error: 'Error' });
    }
});

app.post('/api/accounts/login', authRateLimit, async (req, res) => {
    try {
        const username = typeof req.body.username === 'string' ? req.body.username.trim() : '';
        const password = typeof req.body.password === 'string' ? req.body.password : '';
        if (!username || !password) return res.status(400).json({ error: 'Missing' });
        const acc = await Account.findOne({ username: { $regex: exactRegex(username) } });
        // Compara mesmo sem conta, para o tempo de resposta nao revelar usuario.
        const ok = await bcrypt.compare(password, acc ? acc.passwordHash : '$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
        if (!acc || !ok) return res.status(401).json({ error: 'Invalid' });
        const token = jwt.sign({ id: acc._id, username: acc.username, isMaster: acc.isMaster }, JWT_SECRET, { expiresIn: '7d' });
        res.json({ token });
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
        await Account.findByIdAndUpdate(req.account.id, { $set: { preferences: prefs } });
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

// --- Admin account management (minimal) ---
app.get('/api/accounts/list', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const accounts = await Account.find({}, '-passwordHash').lean();
        const fichas = await Ficha.find({ accountUsername: { $exists: true, $ne: '' } }, 'nome accountUsername').lean();
        const linkedByAccount = new Map();
        fichas.forEach(ficha => {
            const key = String(ficha.accountUsername || '').toLowerCase();
            if (!linkedByAccount.has(key)) linkedByAccount.set(key, []);
            linkedByAccount.get(key).push(ficha.nome);
        });
        res.json(accounts.map(account => ({
            ...account,
            characters: linkedByAccount.get(account.username.toLowerCase()) || []
        })));
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/accounts/admin/update', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const { username, isMaster } = req.body;
        if (!username) return res.status(400).json({ error: 'Missing' });
        await Account.findOneAndUpdate({ username: { $regex: exactRegex(username) } }, { $set: { isMaster: !!isMaster } });
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

// Edit account credentials (username and/or password) - master only
app.post('/api/accounts/admin/edit', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const { username, newUsername, newPassword } = req.body;
        if (!username) return res.status(400).json({ error: 'Missing username' });
        const acc = await Account.findOne({ username: { $regex: exactRegex(username) } });
        if (!acc) return res.status(404).json({ error: 'Account not found' });
        // If changing username, ensure uniqueness
        if (newUsername && newUsername.toLowerCase() !== acc.username.toLowerCase()) {
            const exists = await Account.findOne({ username: { $regex: exactRegex(newUsername) } });
            if (exists) return res.status(400).json({ error: 'Username already exists' });
        }
        const prevUsername = acc.username;
        if (newPassword) {
            const hash = await bcrypt.hash(newPassword, 10);
            acc.passwordHash = hash;
        }
        if (newUsername) acc.username = newUsername;
        await acc.save();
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
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/accounts/admin/delete', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const { username } = req.body;
        if (!username) return res.status(400).json({ error: 'Missing' });
        await Account.findOneAndDelete({ username: { $regex: exactRegex(username) } });
        // Optionally, you may also orphan linked fichas or remove accountUsername
        await Ficha.updateMany({ accountUsername: { $regex: exactRegex(username) } }, { $unset: { accountUsername: 1 } });
        res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/load-ficha-mestre', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(req.body.nome) } });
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
        const nome = req.body.nome;
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const ficha = await Ficha.findOne({ nome: { $regex: exactRegex(nome) }, accountUsername: req.account.username });
        if (!ficha) return res.status(404).json({ error: 'Not found' });
        res.json(sanitizeFicha(ficha));
    } catch (e) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/save-ficha', authenticateToken, async (req, res) => {
    try {
        const nome = req.body.nome;
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const fichaData = { ...req.body };
        delete fichaData.collapsedSections;
        // hpRev e o relogio do HP: so o /api/sync-hp incrementa. Se o
        // cliente salva com revisao velha, o HP do banco vence e o resto
        // da ficha salva normalmente.
        const clientHpRev = Number.isInteger(req.body.hpRev) ? req.body.hpRev : undefined;
        delete fichaData.hpRev;
        // Campos de controle nunca vem do cliente.
        ['_id', '__v', 'senha', 'senhaHash', 'passwordHash', 'isMaster', 'createdAt', 'updatedAt']
            .forEach(campo => delete fichaData[campo]);
        const requestedAccount = typeof fichaData.accountUsername === 'string'
            ? fichaData.accountUsername.trim() : undefined;
        delete fichaData.accountUsername;
        ['inventory', 'spells', 'abilities'].forEach(collection => {
            if (Array.isArray(fichaData[collection])) {
                fichaData[collection] = fichaData[collection].map(item => {
                    const cleanItem = { ...item };
                    delete cleanItem.expanded;
                    return cleanItem;
                });
            }
        });
        const existing = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (existing && existing.accountUsername && existing.accountUsername.toLowerCase() !== req.account.username.toLowerCase() && !req.account.isMaster) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (existing && !existing.accountUsername && !req.account.isMaster) {
            // Ficha sem dono: jogador so salva vinculando a propria conta.
            if (!requestedAccount || requestedAccount.toLowerCase() !== req.account.username.toLowerCase()) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            fichaData.accountUsername = req.account.username;
        } else if (existing && req.account.isMaster && requestedAccount !== undefined) {
            // Mestre pode vincular, trocar de dono ou desvincular ('' limpa).
            fichaData.accountUsername = requestedAccount;
        } else if (existing) {
            fichaData.accountUsername = existing.accountUsername;
        } else {
            // Ficha nova nasce vinculada a quem cria, ou a quem o mestre indicar.
            fichaData.accountUsername = req.account.isMaster && requestedAccount
                ? requestedAccount : req.account.username;
        }
        if (existing) {
            const dbHpRev = Number.isInteger(existing.hpRev) ? existing.hpRev : 0;
            if (clientHpRev !== undefined && clientHpRev !== dbHpRev) {
                fichaData.vidaAtual = existing.vidaAtual;
                fichaData.vidaTempAtual = existing.vidaTempAtual;
            }
            fichaData.hpRev = dbHpRev;
        } else {
            fichaData.hpRev = 0;
        }
        const savedFicha = await Ficha.findOneAndUpdate(
            { nome: { $regex: exactRegex(nome) } },
            fichaData,
            { upsert: true, new: true, lean: true, runValidators: true }
        );
        emitFichaAtualizada({ ...savedFicha, conditions: undefined });
        void syncFichaToPlanarAlly(savedFicha);
        await auditLog(req.account, { ip: req.ip }, 'save_ficha', nome, { size: JSON.stringify(req.body).length });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao salvar" }); }
});

app.post('/api/sync-condition', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { characterId, condition, active, tokenId } = req.body || {};
    if (
        !mongoose.Types.ObjectId.isValid(characterId) ||
        typeof condition !== 'string' ||
        !CONDITION_IDS.includes(condition) ||
        typeof active !== 'boolean' ||
        (tokenId !== undefined && (typeof tokenId !== 'string' || tokenId.length > 128))
    ) {
        return res.status(400).json({ error: 'Invalid condition update' });
    }

    try {
        const ficha = await Ficha.findById(characterId);
        if (!ficha) return res.status(404).json({ error: 'Character not found' });

        const conditions = new Set(Array.isArray(ficha.conditions) ? ficha.conditions : []);
        if (active) conditions.add(condition);
        else conditions.delete(condition);
        ficha.conditions = [...conditions];
        await ficha.save();

        const update = {
            characterId: String(ficha._id),
            condition,
            active,
            ...(tokenId !== undefined ? { tokenId } : {})
        };
        io.to(characterRoom(update.characterId)).emit('character:condition_toggle', update);
        res.json({ ok: true, conditions: ficha.conditions });
    } catch (error) {
        console.error('Falha ao sincronizar condição do PlanarAlly:', error.message);
        res.status(500).json({ error: 'Failed to sync condition' });
    }
});

app.post('/api/sync-notes', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized' });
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
        await ficha.save();

        const updatedFicha = ficha.toObject();
        emitFichaAtualizada({ ...updatedFicha, conditions: undefined });
        res.json({ ok: true });
    } catch (error) {
        console.error('Falha ao sincronizar anotações do PlanarAlly:', error.message);
        res.status(500).json({ error: 'Failed to sync notes' });
    }
});

// HP editado no VTT volta para a ficha. Grava so vidaAtual,
// vidaTempAtual e hpRev (incrementado), sem tocar no resto da ficha.
app.post('/api/sync-hp', async (req, res) => {
    if (!SSO_SECRET || req.headers.authorization !== `Bearer ${SSO_SECRET}`) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    const { characterId, vidaAtual, vidaTempAtual } = req.body || {};
    if (
        !mongoose.Types.ObjectId.isValid(characterId) ||
        !Number.isFinite(Number(vidaAtual)) ||
        !Number.isFinite(Number(vidaTempAtual))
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
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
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
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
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
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
    if (!SSO_SECRET) return res.status(503).json({ error: 'Integração PlanarAlly não configurada.' });

    // O usuario no VTT e sempre a conta do site (SSO entra com ela).
    // Qualquer username no corpo e ignorado de proposito.
    const { ficha: fichaNome, accountUsername, personagem, creator, room_name: roomName, location_id: locationId, create_token: createToken } = req.body;
    if (![fichaNome, accountUsername, personagem, creator, roomName].every(value => typeof value === 'string' && value.trim())
        || (typeof locationId !== 'string' && typeof locationId !== 'number')) {
        return res.status(400).json({ error: 'Informe ficha, conta, personagem, campanha e localização.' });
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
                character_id: String(ficha._id)
            }),
            signal: AbortSignal.timeout(10000)
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.ok || typeof data.redirect_path !== 'string') {
            console.warn(`PlanarAlly rejeitou o vínculo de mapa (HTTP ${response.status}).`);
            return res.status(502).json({ error: data.error || 'PlanarAlly não confirmou o vínculo do mapa.' });
        }

        const planarAllyMap = {
            username: account.username,
            personagem: personagem.trim(),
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
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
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
                    && String(otherLink.personagem || '').toLowerCase() === String(link.personagem || '').toLowerCase()) {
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
                character_id: String(ficha._id)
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
    if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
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
        const nome = req.body.nome;
        if (!nome) return res.status(400).json({ error: 'Missing name' });
        const existing = await Ficha.findOne({ nome: { $regex: exactRegex(nome) } });
        if (!existing) return res.status(404).json({ error: 'Not found' });
        if (!req.account.isMaster && (!existing.accountUsername || existing.accountUsername.toLowerCase() !== req.account.username.toLowerCase())) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        await Ficha.findOneAndDelete({ nome: { $regex: exactRegex(nome) } });
        await auditLog(req.account, { ip: req.ip }, 'delete_ficha', nome, {});
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao deletar" }); }
});

app.post('/api/editar-credenciais', authenticateToken, async (req, res) => {
    try {
        const { nomeAntigo, novoNome, novaSenha } = req.body;
        const existing = await Ficha.findOne({ nome: { $regex: exactRegex(nomeAntigo) } });
        if (!existing) return res.status(404).json({ error: 'Not found' });
        // Only owner or master can change credentials
        if (!req.account.isMaster && (!existing.accountUsername || existing.accountUsername.toLowerCase() !== req.account.username.toLowerCase())) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (!novoNome || typeof novoNome !== 'string') return res.status(400).json({ error: 'Missing name' });
        if (nomeAntigo.toLowerCase() !== novoNome.toLowerCase()) {
            const existe = await Ficha.findOne({ nome: { $regex: exactRegex(novoNome) } });
            if (existe) return res.status(400).json({ error: "Nome já existe!" });
        }
        const update = { $set: { nome: novoNome } };
        if (typeof novaSenha === 'string' && novaSenha.length > 0) {
            update.$set.senhaHash = await bcrypt.hash(novaSenha, 10);
            update.$unset = { senha: 1 };
        }
        await Ficha.findOneAndUpdate({ nome: { $regex: exactRegex(nomeAntigo) } }, update);
        await auditLog(req.account, { ip: req.ip }, 'edit_credentials', novoNome, { previous: nomeAntigo });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao editar." }); }
});

// Remove character from account linkage (master only)
app.post('/api/ficha/unlink-account', authenticateToken, async (req, res) => {
    try {
        if (!req.account.isMaster) return res.status(403).json({ error: 'Forbidden' });
        const { nome, accountUsername } = req.body;
        if (!nome || !accountUsername) return res.status(400).json({ error: 'Missing name or account' });
        
        await Ficha.findOneAndUpdate(
            { nome: { $regex: exactRegex(nome) } },
            { $unset: { accountUsername: 1 } }
        );
        
        await Account.findOneAndUpdate(
            { username: { $regex: exactRegex(accountUsername) } },
            { $pull: { characters: nome } }
        );
        
        await auditLog(req.account, { ip: req.ip }, 'unlink_character', nome, { account: accountUsername });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: "Erro ao desvincular." }); }
});

app.get('/api/mapa-pins', async (req, res) => {
    try {
        const pins = await Pin.find({});
        res.json(pins);
    } catch (error) { res.status(500).json({ error: 'Erro ao buscar pins' }); }
});

app.post('/api/mapa-pins', authenticateToken, async (req, res) => {
    try {
        // Verifica se o frontend está mandando uma lista completa (Array)
        if (Array.isArray(req.body)) {
            if (req.body.length > 500 || req.body.some(pin => !pin || typeof pin !== 'object' || !Number.isFinite(Number(pin.id)))) {
                return res.status(400).json({ error: 'Invalid pins' });
            }
            // Limpa o banco e reinsere os dados novos
            // Isso garante que os pins apagados no mapa também sumam do banco
            await Pin.deleteMany({});
            
            if (req.body.length > 0) {
                await Pin.insertMany(req.body);
            }
        } else {
            // Mantém o fallback caso envie apenas 1 objeto
            await Pin.findOneAndUpdate({ id: req.body.id }, req.body, { upsert: true, new: true });
        }
        res.json({ ok: true });
    } catch (error) { 
        console.error("Erro ao salvar no banco:", error.message);
        res.status(500).json({ error: 'Erro ao salvar pin. A imagem pode ser grande demais.' }); 
    }
});

app.delete('/api/mapa-pins/:id', authenticateToken, async (req, res) => {
    try {
        await Pin.findOneAndDelete({ id: req.params.id });
        res.json({ ok: true });
    } catch (error) { res.status(500).json({ error: 'Erro ao deletar pin' }); }
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));

