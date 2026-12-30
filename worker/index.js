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

  const db = await loadDb(env);
  const body =
    method === 'POST' || method === 'PUT'
      ? await request.json().catch(() => ({}))
      : {};

  if (path === '/api/goals' && method === 'GET') {
    return json({
      goals: db.goals.map((g) => ({
        ...g,
        checkins: db.checkins
          .filter((c) => c.goalId === g.id)
          .sort((a, b) => a.date.localeCompare(b.date)),
      })),
    });
  }

  if (path === '/api/goals' && method === 'POST') {
    if (!body.title?.trim()) return json({ error: 'Title required' }, 400);
    const goal = {
      id: crypto.randomUUID(),
      title: body.title.trim(),
      category: body.category?.trim() || 'Geral',
      year: num(body.year, 2027),
      target: num(body.target, 100),
      unit: body.unit === 'value' ? 'value' : 'percent',
      unitLabel: body.unitLabel?.trim() || (body.unit === 'value' ? '' : '%'),
      estimatedCost: num(body.estimatedCost),
      currency: body.currency?.trim() || 'PLN',
      cadence: body.cadence === 'weekly' ? 'weekly' : 'monthly',
      notes: body.notes?.trim() || '',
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
    for (const k of ['title', 'category', 'unitLabel', 'currency', 'notes']) {
      if (typeof body[k] === 'string') goal[k] = body[k].trim();
    }
    for (const k of ['year', 'target', 'estimatedCost']) {
      if (body[k] !== undefined) goal[k] = num(body[k], goal[k]);
    }
    if (body.unit === 'value' || body.unit === 'percent') goal.unit = body.unit;
    if (body.cadence === 'weekly' || body.cadence === 'monthly') {
      goal.cadence = body.cadence;
    }
    await saveDb(env, db);
    return json({ goal });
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
    const checkin = {
      id: crypto.randomUUID(),
      goalId: goal.id,
      date: body.date || new Date().toISOString().slice(0, 10),
      realized: num(body.realized),
      spent: num(body.spent),
      note: body.note?.trim() || '',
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
    const asset = assets[url.pathname] || assets['/index.html'];
    return new Response(asset.body, {
      headers: {
        'Content-Type': asset.type,
        'Cache-Control': url.pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      },
    });
  },
};
