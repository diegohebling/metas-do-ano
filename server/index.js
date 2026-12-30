// Metas do Ano - Node.js REST API (Express)
//
// Design notes
// ------------
// The API follows the same resource-oriented pattern used in Python/FastAPI
// services: typed request/response shapes, one router per resource, explicit
// validation at the boundary and SQL-shaped records (goals / checkins tables
// with primary keys and a foreign key), persisted here in a JSON file so the
// project runs anywhere with zero setup. Swapping the JSON store for SQLite
// or Postgres only touches load()/save().
//
// Security
// --------
// Sign-in uses Google Identity Services. The browser sends the Google ID
// token to POST /api/auth/google; the server verifies it with Google
// (audience must equal GOOGLE_CLIENT_ID), checks the e-mail against the
// ALLOWED_EMAILS allowlist and only then issues a signed, expiring session
// token (HMAC-SHA256, 7 days). No client secret is needed or stored.

import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_FILE = path.join(__dirname, '..', 'data.json');
const PORT = Number(process.env.PORT || 3001);
const GOOGLE_CLIENT_ID =
  process.env.GOOGLE_CLIENT_ID ||
  '32637085691-b7dvl4r2p68rnu710c9a26ukd4qlbhun.apps.googleusercontent.com';
const ALLOWED_EMAILS = (process.env.ALLOWED_EMAILS ||
  'hebling@gmail.com,diegoluizhebling1@gmail.com')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean);
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// ---------- persistence (SQL-shaped tables in a JSON file) ----------
function load() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch {
    return { goals: [], checkins: [] };
  }
}
function save(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}
let db = load();
const id = () => crypto.randomUUID();

// ---------- session tokens ----------
function signSession(email) {
  const payload = Buffer.from(
    JSON.stringify({ email, exp: Date.now() + SESSION_TTL_MS }),
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}
function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
  if (data.exp < Date.now()) return null;
  if (!ALLOWED_EMAILS.includes(String(data.email).toLowerCase())) return null;
  return data.email;
}

const app = express();
app.use(express.json());

function requireAuth(req, res, next) {
  const email = verifySession((req.headers.authorization || '').replace('Bearer ', ''));
  if (!email) return res.status(401).json({ error: 'Acesso protegido' });
  req.email = email;
  next();
}

// ---------- auth ----------
app.get('/api/auth/config', (_req, res) => {
  res.json({ googleClientId: GOOGLE_CLIENT_ID });
});

app.post('/api/auth/google', async (req, res) => {
  const credential = req.body?.credential;
  if (!credential) return res.status(400).json({ error: 'Missing credential' });
  const r = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
  );
  if (!r.ok) return res.status(401).json({ error: 'Invalid Google token' });
  const info = await r.json();
  if (info.aud !== GOOGLE_CLIENT_ID) {
    return res.status(401).json({ error: 'Wrong audience' });
  }
  const email = String(info.email || '').toLowerCase();
  if (info.email_verified !== 'true' || !ALLOWED_EMAILS.includes(email)) {
    return res.status(403).json({ error: 'E-mail não autorizado' });
  }
  res.json({ token: signSession(email), email, name: info.name || email });
});

// ---------- goals ----------
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
// Amounts are stored as numbers, never strings. Accepts a JSON number or
// a pt-BR formatted string ("100.000,00" / "1.50"); null when invalid/<0.
const parseAmount = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const str = v.replace(/[^\d.,-]/g, '').trim();
  if (!str || str.startsWith('-')) return null;
  let normalized;
  if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(str)) {
    normalized = str.replace(/\./g, '').replace(',', '.');
  } else if (str.includes(',') && str.includes('.')) {
    normalized = str.lastIndexOf(',') > str.lastIndexOf('.')
      ? str.replace(/\./g, '').replace(',', '.')
      : str.replace(/,/g, '');
  } else if (str.includes(',')) {
    normalized = str.replace(',', '.');
  } else {
    normalized = str;
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// Daily rates: NBP table A (same source as Bolso Claro), Frankfurter backup.
let ratesCache = null;
app.get('/api/rates', requireAuth, async (_req, res) => {
  if (ratesCache && Date.now() - ratesCache.at < 15 * 60 * 1000) return res.json(ratesCache.data);
  const finish = (data) => {
    data.plnPerUnit = Object.fromEntries(Object.entries(data.rates).map(([c, r]) => [c, r ? 1 / r : null]));
    ratesCache = { at: Date.now(), data };
    res.json(data);
  };
  try {
    const r = await fetch('https://api.nbp.pl/api/exchangerates/tables/A/?format=json');
    const table = (await r.json())[0];
    const mids = Object.fromEntries(table.rates.map((x) => [x.code, Number(x.mid)]));
    const rates = { PLN: 1.0 };
    for (const c of ['BRL', 'USD', 'EUR']) rates[c] = 1.0 / mids[c];
    return finish({ base: 'PLN', rates, date: table.effectiveDate || null,
      source: 'NBP (banco central da Polônia)', table: table.no || null,
      fetchedAt: new Date().toISOString(), fallback: false });
  } catch { /* fall through */ }
  try {
    const r = await fetch('https://api.frankfurter.dev/v1/latest?base=PLN&symbols=BRL,USD,EUR');
    const payload = await r.json();
    const rates = { PLN: 1.0 };
    for (const c of ['BRL', 'USD', 'EUR']) rates[c] = Number(payload.rates[c]);
    return finish({ base: 'PLN', rates, date: payload.date || null,
      source: 'Frankfurter (BCE)', table: null,
      fetchedAt: new Date().toISOString(), fallback: false });
  } catch { /* fall through */ }
  if (ratesCache) return res.json({ ...ratesCache.data, fallback: true });
  return finish({ base: 'PLN', rates: { BRL: 1.37, USD: 0.24, EUR: 0.23, PLN: 1.0 },
    date: null, source: 'aproximada (fonte indisponível)', table: null,
    fetchedAt: new Date().toISOString(), fallback: true });
});

app.get('/api/goals', requireAuth, (_req, res) => {
  // Simplified shape; legacy fields are stripped on read, not deleted.
  const goals = db.goals.map((g) => ({
    id: g.id,
    title: g.title,
    year: num(g.year, 2027),
    measure: g.measure === 'percent' ? 'percent' : 'money',
    estimatedCost: parseAmount(g.estimatedCost) ?? 0,
    currency: g.currency || 'PLN',
    createdAt: g.createdAt,
    checkins: db.checkins
      .filter((c) => c.goalId === g.id)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((c) => ({ id: c.id, goalId: c.goalId, date: c.date, spent: parseAmount(c.spent) ?? 0 })),
  }));
  res.json({ goals });
});

app.post('/api/goals', requireAuth, (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) return res.status(400).json({ error: 'Title required' });
  const measure = b.measure === 'percent' ? 'percent' : 'money';
  const estimatedCost = b.estimatedCost === undefined ? 0 : parseAmount(b.estimatedCost);
  if (measure === 'money' && (estimatedCost === null || estimatedCost <= 0)) {
    return res.status(400).json({ error: 'Valor inválido: valor a guardar > 0' });
  }
  const goal = {
    id: id(),
    title: b.title.trim(),
    year: num(b.year, 2027),
    measure,
    estimatedCost: estimatedCost ?? 0,
    currency: ['BRL', 'PLN', 'EUR', 'USD'].includes(b.currency?.trim()?.toUpperCase())
      ? b.currency.trim().toUpperCase()
      : 'PLN',
    createdAt: new Date().toISOString(),
  };
  db.goals.push(goal);
  save(db);
  res.status(201).json({ goal });
});

app.put('/api/goals/:id', requireAuth, (req, res) => {
  const goal = db.goals.find((g) => g.id === req.params.id);
  if (!goal) return res.status(404).json({ error: 'Goal not found' });
  const b = req.body || {};
  if (typeof b.title === 'string' && b.title.trim()) goal.title = b.title.trim();
  if (b.year !== undefined) goal.year = num(b.year, goal.year);
  const nextMeasure = b.measure === 'percent' || b.measure === 'money' ? b.measure : goal.measure;
  let nextCost = goal.estimatedCost;
  if (b.estimatedCost !== undefined) {
    const parsed = parseAmount(b.estimatedCost);
    if (parsed === null || (nextMeasure !== 'percent' && parsed <= 0)) {
      return res.status(400).json({ error: 'Valor inválido: valor a guardar > 0' });
    }
    nextCost = parsed;
  }
  if (nextMeasure !== 'percent' && !(parseAmount(nextCost) > 0)) {
    return res.status(400).json({ error: 'Valor inválido: valor a guardar > 0' });
  }
  goal.measure = nextMeasure;
  goal.estimatedCost = nextCost;
  if (['BRL', 'PLN', 'EUR', 'USD'].includes(b.currency?.trim()?.toUpperCase())) {
    goal.currency = b.currency.trim().toUpperCase();
  }
  save(db);
  res.json({
    goal: {
      id: goal.id, title: goal.title, year: num(goal.year, 2027),
      measure: goal.measure === 'percent' ? 'percent' : 'money',
      estimatedCost: parseAmount(goal.estimatedCost) ?? 0,
      currency: goal.currency || 'PLN', createdAt: goal.createdAt,
    },
  });
});

app.delete('/api/goals/:id', requireAuth, (req, res) => {
  db.goals = db.goals.filter((g) => g.id !== req.params.id);
  db.checkins = db.checkins.filter((c) => c.goalId !== req.params.id);
  save(db);
  res.json({ ok: true });
});

// ---------- check-ins ----------
app.post('/api/goals/:id/checkins', requireAuth, (req, res) => {
  const goal = db.goals.find((g) => g.id === req.params.id);
  if (!goal) return res.status(404).json({ error: 'Goal not found' });
  const b = req.body || {};
  const spent = b.spent === undefined ? 0 : parseAmount(b.spent);
  if (spent === null || (goal.measure === 'percent' && spent > 100)) {
    return res.status(400).json({ error: 'Valor inválido: guardado >= 0 (avanço até 100%)' });
  }
  const checkin = {
    id: id(),
    goalId: goal.id,
    date: b.date || new Date().toISOString().slice(0, 10),
    spent,
  };
  db.checkins.push(checkin);
  save(db);
  res.status(201).json({ checkin });
});

app.delete('/api/checkins/:id', requireAuth, (req, res) => {
  db.checkins = db.checkins.filter((c) => c.id !== req.params.id);
  save(db);
  res.json({ ok: true });
});

// ---------- static frontend (production build) ----------
const dist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`Metas do Ano API on http://localhost:${PORT}`);
});
