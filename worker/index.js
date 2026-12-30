// Metas do Ano - Cloudflare Worker (free tier)
// Serves the built React frontend and the REST API on one origin.
// Persistence: Cloudflare KV (binding METAS_KV), key "db" holding the
// SQL-shaped { goals, checkins } document. Durable across deploys.
// Auth: Google Identity Services ID token verified server-side against
// GOOGLE_CLIENT_ID, e-mail allowlist, HMAC-SHA256 session (7 days).
// SESSION_SECRET is a Worker secret, never committed.

const ASSETS_GZ = '__ASSETS_GZ__';
let ASSETS = null;
async function loadAssets() {
  if (ASSETS) return ASSETS;
  const bytes = Uint8Array.from(atob(ASSETS_GZ), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  ASSETS = JSON.parse(await new Response(stream).text());
  return ASSETS;
}
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const b64url = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function hmac(secret, payload) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return b64url(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)),
  );
}

async function signSession(env, email) {
  const payload = b64url(
    new TextEncoder().encode(
      JSON.stringify({ email, exp: Date.now() + SESSION_TTL_MS }),
    ),
  );
  return `${payload}.${await hmac(env.SESSION_SECRET, payload)}`;
}

async function verifySession(env, token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if ((await hmac(env.SESSION_SECRET, payload)) !== sig) return null;
  try {
    const data = JSON.parse(
      atob(payload.replace(/-/g, '+').replace(/_/g, '/')),
    );
    if (data.exp < Date.now()) return null;
    const allowed = allowedEmails(env);
    if (!allowed.includes(String(data.email).toLowerCase())) return null;
    return data.email;
  } catch {
    return null;
  }
}

const allowedEmails = (env) =>
  (env.ALLOWED_EMAILS || 'hebling@gmail.com,diegoluizhebling1@gmail.com')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

const loadDb = async (env) =>
  (await env.METAS_KV.get('db', 'json')) || { goals: [], checkins: [] };
const saveDb = (env, db) => env.METAS_KV.put('db', JSON.stringify(db));
const num = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
// Amounts are stored as numbers, never strings. Accepts a JSON number or
// a pt-BR formatted string ("100.000,00" / "1.50"); returns null when
// invalid or negative so the caller can reject with 400.
const parseAmount = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : null;
  if (typeof v !== 'string') return null;
  const s = v.replace(/[^\d.,-]/g, '').trim();
  if (!s || s.startsWith('-')) return null;
  let normalized;
  if (/^\d{1,3}(\.\d{3})+(,\d*)?$/.test(s)) {
    normalized = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes(',') && s.includes('.')) {
    normalized =
      s.lastIndexOf(',') > s.lastIndexOf('.')
        ? s.replace(/\./g, '').replace(',', '.')
        : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    normalized = s.replace(',', '.');
  } else {
    normalized = s;
  }
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

// --- Daily exchange rates (same source as Bolso Claro) ---
// Primary: NBP table A (official daily mid rates, PLN per foreign unit).
// Backup: Frankfurter (ECB reference). Cached 15 min in memory and in KV
// so the quote shown is the day's rate with its date and source.
const RATE_CURRENCIES = ['BRL', 'USD', 'EUR'];
const FALLBACK_RATES = { BRL: 1.37, USD: 0.24, EUR: 0.23, PLN: 1.0 };
const RATES_CACHE_MS = 15 * 60 * 1000;
let ratesMemory = null; // { at, data }

const withPlnPerUnit = (data) => ({
  ...data,
  plnPerUnit: Object.fromEntries(
    Object.entries(data.rates).map(([c, r]) => [c, r ? 1 / r : null]),
  ),
});

async function fetchNbpRates() {
  const r = await fetch('https://api.nbp.pl/api/exchangerates/tables/A/?format=json');
  if (!r.ok) throw new Error(`NBP HTTP ${r.status}`);
  const table = (await r.json())[0];
  const mids = Object.fromEntries(table.rates.map((x) => [x.code, Number(x.mid)]));
  const rates = { PLN: 1.0 };
  for (const c of RATE_CURRENCIES) rates[c] = 1.0 / mids[c];
  return withPlnPerUnit({
    base: 'PLN',
    rates,
    date: table.effectiveDate || null,
    source: 'NBP (banco central da Polônia)',
    table: table.no || null,
    fetchedAt: new Date().toISOString(),
    fallback: false,
  });
}

async function fetchFrankfurterRates() {
  const r = await fetch(
    `https://api.frankfurter.dev/v1/latest?base=PLN&symbols=${RATE_CURRENCIES.join(',')}`,
  );
  if (!r.ok) throw new Error(`Frankfurter HTTP ${r.status}`);
  const payload = await r.json();
  const rates = { PLN: 1.0 };
  for (const c of RATE_CURRENCIES) rates[c] = Number(payload.rates[c]);
  return withPlnPerUnit({
    base: 'PLN',
    rates,
    date: payload.date || null,
    source: 'Frankfurter (BCE)',
    table: null,
    fetchedAt: new Date().toISOString(),
    fallback: false,
  });
}

async function getRates(env) {
  const now = Date.now();
  if (ratesMemory && now - ratesMemory.at < RATES_CACHE_MS) return ratesMemory.data;
  const cached = await env.METAS_KV.get('rates-cache', 'json').catch(() => null);
  if (cached && now - cached.at < RATES_CACHE_MS) {
    ratesMemory = cached;
    return cached.data;
  }
  for (const fetchRates of [fetchNbpRates, fetchFrankfurterRates]) {
    try {
      const data = await fetchRates();
      ratesMemory = { at: now, data };
      await env.METAS_KV.put('rates-cache', JSON.stringify(ratesMemory)).catch(() => {});
      return data;
    } catch {
      // try next source
    }
  }
  if (cached) return { ...cached.data, fallback: true };
  return withPlnPerUnit({
    base: 'PLN',
    rates: { ...FALLBACK_RATES },
    date: null,
    source: 'aproximada (fonte indisponível)',
    table: null,
    fetchedAt: new Date().toISOString(),
    fallback: true,
  });
}

async function api(request, env, url) {
  const path = url.pathname;
  const method = request.method;

  if (path === '/api/auth/config' && method === 'GET') {
    return json({ googleClientId: env.GOOGLE_CLIENT_ID });
  }

  if (path === '/api/auth/google' && method === 'POST') {
    const body = await request.json().catch(() => ({}));
    if (!body.credential) return json({ error: 'Missing credential' }, 400);
    const r = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential)}`,
    );
    if (!r.ok) return json({ error: 'Invalid Google token' }, 401);
    const info = await r.json();
    if (info.aud !== env.GOOGLE_CLIENT_ID) {
      return json({ error: 'Wrong audience' }, 401);
    }
    const email = String(info.email || '').toLowerCase();
    if (info.email_verified !== 'true' || !allowedEmails(env).includes(email)) {
      return json({ error: 'E-mail não autorizado' }, 403);
    }
    return json({
      token: await signSession(env, email),
      email,
      name: info.name || email,
    });
  }

  const email = await verifySession(
    env,
    (request.headers.get('Authorization') || '').replace('Bearer ', ''),
  );
  if (!email) return json({ error: 'Acesso protegido' }, 401);

  if (path === '/api/rates' && method === 'GET') {
    return json(await getRates(env));
  }

  const db = await loadDb(env);
  const body =
    method === 'POST' || method === 'PUT'
      ? await request.json().catch(() => ({}))
      : {};

  if (path === '/api/goals' && method === 'GET') {
    // Simplified shape: title, year, amount to save, currency.
    // Legacy KV records may still carry removed fields (category,
    // target, unit, cadence, notes, realized); they are stripped on
    // read, never deleted from storage.
    return json({
      goals: db.goals.map((g) => ({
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
          .map((c) => ({
            id: c.id,
            goalId: c.goalId,
            date: c.date,
            spent: parseAmount(c.spent) ?? 0,
          })),
      })),
    });
  }

  if (path === '/api/goals' && method === 'POST') {
    if (!body.title?.trim()) return json({ error: 'Title required' }, 400);
    const measure = body.measure === 'percent' ? 'percent' : 'money';
    const estimatedCost =
      body.estimatedCost === undefined ? 0 : parseAmount(body.estimatedCost);
    if (measure === 'money' && (estimatedCost === null || estimatedCost <= 0)) {
      return json({ error: 'Valor inválido: valor a guardar > 0' }, 400);
    }
    const goal = {
      id: crypto.randomUUID(),
      title: body.title.trim(),
      year: num(body.year, 2027),
      measure,
      estimatedCost: estimatedCost ?? 0,
      currency: ['BRL', 'PLN', 'EUR', 'USD'].includes(body.currency?.trim()?.toUpperCase())
        ? body.currency.trim().toUpperCase()
        : 'PLN',
      createdAt: new Date().toISOString(),
    };
    db.goals.push(goal);
    await saveDb(env, db);
    return json({ goal }, 201);
  }

  const goalMatch = path.match(/^\/api\/goals\/([^/]+)$/);
  if (goalMatch && method === 'PUT') {
    const goal = db.goals.find((g) => g.id === goalMatch[1]);
    if (!goal) return json({ error: 'Goal not found' }, 404);
    if (typeof body.title === 'string' && body.title.trim()) {
      goal.title = body.title.trim();
    }
    if (body.year !== undefined) goal.year = num(body.year, goal.year);
    if (body.measure === 'percent' || body.measure === 'money') {
      goal.measure = body.measure;
    }
    if (body.estimatedCost !== undefined) {
      const parsed = parseAmount(body.estimatedCost);
      if (parsed === null || (goal.measure !== 'percent' && parsed <= 0)) {
        return json({ error: 'Valor inválido: valor a guardar > 0' }, 400);
      }
      goal.estimatedCost = parsed;
    }
    if (goal.measure !== 'percent' && !(parseAmount(goal.estimatedCost) > 0)) {
      return json({ error: 'Valor inválido: valor a guardar > 0' }, 400);
    }
    if (['BRL', 'PLN', 'EUR', 'USD'].includes(body.currency?.trim()?.toUpperCase())) {
      goal.currency = body.currency.trim().toUpperCase();
    }
    await saveDb(env, db);
    return json({
      goal: {
        id: goal.id, title: goal.title, year: num(goal.year, 2027),
        measure: goal.measure === 'percent' ? 'percent' : 'money',
        estimatedCost: parseAmount(goal.estimatedCost) ?? 0,
        currency: goal.currency || 'PLN', createdAt: goal.createdAt,
      },
    });
  }
  if (goalMatch && method === 'DELETE') {
    db.goals = db.goals.filter((g) => g.id !== goalMatch[1]);
    db.checkins = db.checkins.filter((c) => c.goalId !== goalMatch[1]);
    await saveDb(env, db);
    return json({ ok: true });
  }

  const checkinMatch = path.match(/^\/api\/goals\/([^/]+)\/checkins$/);
  if (checkinMatch && method === 'POST') {
    const goal = db.goals.find((g) => g.id === checkinMatch[1]);
    if (!goal) return json({ error: 'Goal not found' }, 404);
    const spent = body.spent === undefined ? 0 : parseAmount(body.spent);
    if (spent === null || (goal.measure === 'percent' && spent > 100)) {
      return json({ error: 'Valor inválido: guardado >= 0 (avanço até 100%)' }, 400);
    }
    const checkin = {
      id: crypto.randomUUID(),
      goalId: goal.id,
      date: body.date || new Date().toISOString().slice(0, 10),
      spent,
    };
    db.checkins.push(checkin);
    await saveDb(env, db);
    return json({ checkin }, 201);
  }

  const delCheckin = path.match(/^\/api\/checkins\/([^/]+)$/);
  if (delCheckin && method === 'DELETE') {
    db.checkins = db.checkins.filter((c) => c.id !== delCheckin[1]);
    await saveDb(env, db);
    return json({ ok: true });
  }

  return json({ error: 'Not found' }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return api(request, env, url);
    const assets = await loadAssets();
    const found = assets[url.pathname];
    const asset = found || assets['/index.html'];
    return new Response(asset.body, {
      headers: {
        'Content-Type': asset.type,
        // Only real hashed assets are immutable; the SPA fallback must
        // never be cached under an asset URL during deploy propagation.
        'Cache-Control':
          found && url.pathname.startsWith('/assets/')
            ? 'public, max-age=31536000, immutable'
            : 'no-cache',
      },
    });
  },
};
