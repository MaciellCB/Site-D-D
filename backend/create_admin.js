const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');

// Usage:
// MONGO_URI must be set in env. Optionally set ADMIN_USERNAME and ADMIN_PASSWORD.
// Example:
// ADMIN_USERNAME=admin ADMIN_PASSWORD=YourPass node create_admin.js

const MONGO_URI = process.env.MONGO_URI;
const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').normalize('NFC').trim();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD; // if undefined, the script will generate and print one

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function generatePassword() {
  // 16 chars, mixed, sorteados com crypto (nada de Math.random em senha).
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()-_=+[]{}<>?';
  let out = '';
  for (let i = 0; i < 16; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

async function main() {
  if (!MONGO_URI) {
    console.error('MONGO_URI not set. Aborting.');
    process.exit(1);
  }
  if (!ADMIN_USERNAME || ADMIN_USERNAME.length > 60
    || /[<>\u0000-\u001f\u007f]/.test(ADMIN_USERNAME)) {
    console.error('ADMIN_USERNAME invalido. Aborting.');
    process.exit(1);
  }
  if (ADMIN_PASSWORD !== undefined && ADMIN_PASSWORD.length < 6) {
    console.error('ADMIN_PASSWORD deve ter pelo menos 6 caracteres. Aborting.');
    process.exit(1);
  }

  await mongoose.connect(MONGO_URI);
  console.log('Connected to MongoDB');

  // Mesmo schema e indices do server.js: username unico sem caixa e
  // marcador de primeira conta, para o script nao abrir brecha que o
  // registro publico nao tem.
  const AccountSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    passwordHash: String,
    isMaster: Boolean,
    status: { type: String, enum: ['active', 'pending'], default: 'active' },
    email: { type: String, default: '' },
    tokenVersion: { type: Number, default: 0 },
    preferences: mongoose.Schema.Types.Mixed,
    characters: [String],
    primeiraConta: { type: Boolean }
  }, { timestamps: true });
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
  await Account.init();

  const username = ADMIN_USERNAME;
  const senhaGerada = !ADMIN_PASSWORD;
  const password = ADMIN_PASSWORD || generatePassword();

  // Busca exata sem caixa, com o nome escapado: usuario chamado ".*"
  // nao casa com a primeira conta do banco.
  const existing = await Account.findOne({
    username: { $regex: new RegExp(`^${escapeRegExp(username)}$`, 'i') }
  });
  if (existing) {
    console.log('Account already exists:', existing.username);
    console.log('If you want to update the password, delete the user or change it manually in the DB.');
    await mongoose.disconnect();
    process.exit(0);
  }

  const hash = await bcrypt.hash(password, 10);
  const primeira = (await Account.countDocuments()) === 0;
  const acc = new Account({
    username,
    passwordHash: hash,
    isMaster: true,
    status: 'active',
    tokenVersion: 0,
    ...(primeira ? { primeiraConta: true } : {})
  });
  try {
    await acc.save();
  } catch (error) {
    if (error && error.code === 11000) {
      console.error('Conta ja existe ou a primeira conta ja foi criada por outro registro. Nada foi criado.');
      await mongoose.disconnect();
      process.exit(1);
    }
    throw error;
  }
  console.log('Created master account:', username);
  if (senhaGerada) {
    console.log('Password:', password);
    console.log('IMPORTANT: store this password securely and change it as needed.');
  }
  await mongoose.disconnect();
  process.exit(0);
}

main().catch(e => { console.error('Error:', e); process.exit(1); });
