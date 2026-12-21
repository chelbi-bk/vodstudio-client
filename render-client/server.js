import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const CATALOG_FILE = path.join(DATA_DIR, 'catalog.json');
const THEMES_FILE = path.join(DATA_DIR, 'themes.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

const PORT = Number(process.env.PORT || 3000);
const BLOCKED_COUNTRIES = new Set(
  (process.env.BLOCKED_COUNTRIES || 'IL')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
);

const USERS = {
  client: { password: process.env.CLIENT_PASSWORD || 'tnvod2026', name: 'Client Pro', role: 'client' },
  admin: { password: process.env.ADMIN_PASSWORD || 'ttv1966admin', name: 'Administrateur Archives', role: 'admin' }
};

const SESSIONS = new Map();

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

function initStore() {
  if (!fs.existsSync(THEMES_FILE)) {
    writeJson(THEMES_FILE, [
      'Patrimoine & Histoire (1966–1990)',
      'Musique & Création',
      'Documentaires & Mer',
      'Sport & Mémoire',
      'Culture & Société',
      'Journaux & Événements'
    ]);
  }
  if (!fs.existsSync(CATALOG_FILE)) {
    writeJson(CATALOG_FILE, []);
  }
  if (!fs.existsSync(ORDERS_FILE)) {
    writeJson(ORDERS_FILE, []);
  }
}
initStore();

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return out;
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  const sid = cookies.tnvod_sid;
  if (!sid) return null;
  return SESSIONS.get(sid) || null;
}

function getClientCountry(req) {
  const headerKeys = [
    'cf-ipcountry',
    'x-vercel-ip-country',
    'x-country-code',
    'x-geo-country',
    'cloudfront-viewer-country'
  ];
  for (const key of headerKeys) {
    const val = req.headers[key];
    if (val && typeof val === 'string') {
      return val.trim().toUpperCase();
    }
  }
  return '';
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function readBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function mimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.vtt': 'text/vtt; charset=utf-8',
    '.mp4': 'video/mp4',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.mpd': 'application/dash+xml'
  };
  return map[ext] || 'application/octet-stream';
}

const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const urlPath = reqUrl.pathname;

  // 1. Géo-blocage strict (IL -> 451)
  const country = getClientCountry(req);
  if (country && BLOCKED_COUNTRIES.has(country)) {
    if (urlPath.startsWith('/api/')) {
      return sendJson(res, 451, { error: 'Service indisponible dans votre région.', code: 'GEO_BLOCKED' });
    }
    res.writeHead(451, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Accès restreint</title><style>body{font-family:system-ui,sans-serif;background:#f5f1ea;color:#1b221f;display:grid;place-items:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:480px;background:#fff;border:1px solid #ddd5c7;border-radius:14px;padding:2rem;text-align:center}h1{margin:0 0 .5rem;font-size:1.35rem}p{color:#57625d;margin:0}</style></head><body><main><h1>Accès non disponible</h1><p>Le point de vente officiel des Archives de la Télévision Tunisienne n'est pas accessible depuis votre territoire.</p></main></body></html>`);
  }

  // 2. Authentification
  if (urlPath === '/api/auth/login' && req.method === 'POST') {
    try {
      const raw = (await readBody(req)).toString('utf8');
      const { username, password } = JSON.parse(raw || '{}');
      const u = String(username || '').trim().toLowerCase();
      const rec = USERS[u];
      if (!rec || rec.password !== String(password || '')) {
        return sendJson(res, 401, { authenticated: false, error: 'Identifiants invalides' });
      }
      const sid = crypto.randomBytes(24).toString('hex');
      const user = { username: u, name: rec.name, role: rec.role };
      SESSIONS.set(sid, user);
      const cookie = `tnvod_sid=${encodeURIComponent(sid)}; HttpOnly; Path=/; SameSite=Lax`;
      return sendJson(res, 200, { authenticated: true, user }, { 'Set-Cookie': cookie });
    } catch {
      return sendJson(res, 400, { authenticated: false, error: 'Requête invalide' });
    }
  }

  if (urlPath === '/api/auth/logout' && req.method === 'POST') {
    const cookies = parseCookies(req);
    if (cookies.tnvod_sid) SESSIONS.delete(cookies.tnvod_sid);
    return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': 'tnvod_sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
  }

  if (urlPath === '/api/auth/me' && req.method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 200, { authenticated: false, user: null });
    return sendJson(res, 200, { authenticated: true, user });
  }

  // 3. Thèmes dynamiques (public)
  if (urlPath === '/api/themes' && req.method === 'GET') {
    return sendJson(res, 200, { themes: readJson(THEMES_FILE, []) });
  }

  // 4. Catalogue public / membre
  if (urlPath === '/api/videos' && req.method === 'GET') {
    const user = getSessionUser(req);
    const catalog = readJson(CATALOG_FILE, []).filter((v) => v.status !== 'draft');

    if (user) {
      return sendJson(res, 200, { authenticated: true, totalCount: catalog.length, data: catalog });
    }

    const seenThemes = new Set();
    const guestList = catalog.map((v) => {
      const theme = v.category || 'Archives 1966';
      const isPreview = !seenThemes.has(theme);
      if (isPreview) seenThemes.add(theme);
      if (isPreview) {
        return { ...v, isPreview: true, previewLimit: Number(v.previewLimit || 30) };
      }
      return {
        id: v.id,
        title: v.title,
        category: v.category,
        year: v.year,
        duration: v.duration,
        price_eur: v.price_eur,
        thumbnail_url: v.thumbnail_url,
        description: v.description,
        isPreview: false
      };
    });

    return sendJson(res, 200, { authenticated: false, totalCount: guestList.length, data: guestList });
  }

  // 5. Commandes de licence (clients internationaux)
  if (urlPath === '/api/orders' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const orders = readJson(ORDERS_FILE, []);
      const order = {
        id: 'ORD-' + Date.now().toString(36).toUpperCase(),
        videoId: String(body.videoId || ''),
        videoTitle: String(body.videoTitle || ''),
        buyerName: String(body.buyerName || '').trim(),
        buyerEmail: String(body.buyerEmail || '').trim(),
        organization: String(body.organization || '').trim(),
        licenseType: String(body.licenseType || 'editorial'),
        price_eur: Number(body.price_eur || 0),
        status: 'pending',
        createdAt: new Date().toISOString()
      };
      if (!order.videoId || !order.buyerEmail) {
        return sendJson(res, 400, { error: 'Email et vidéo requis' });
      }
      orders.unshift(order);
      writeJson(ORDERS_FILE, orders);
      return sendJson(res, 201, { ok: true, order });
    } catch {
      return sendJson(res, 400, { error: 'Commande invalide' });
    }
  }

  // 6. Backoffice Admin API (protégé role === 'admin')
  if (urlPath.startsWith('/api/admin/')) {
    const user = getSessionUser(req);
    if (!user || user.role !== 'admin') {
      return sendJson(res, 403, { error: 'Accès réservé aux administrateurs' });
    }

    if (urlPath === '/api/admin/overview' && req.method === 'GET') {
      return sendJson(res, 200, {
        videos: readJson(CATALOG_FILE, []),
        themes: readJson(THEMES_FILE, []),
        orders: readJson(ORDERS_FILE, []),
        blockedCountries: Array.from(BLOCKED_COUNTRIES)
      });
    }

    if (urlPath === '/api/admin/videos' && req.method === 'POST') {
      try {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const catalog = readJson(CATALOG_FILE, []);
        const item = {
          id: body.id || 'TTV-' + crypto.randomBytes(4).toString('hex').toUpperCase(),
          title: String(body.title || '').trim(),
          category: String(body.category || 'Patrimoine & Histoire (1966–1990)').trim(),
          year: Number(body.year || 1966),
          duration: Number(body.duration || 0),
          price_eur: Number(body.price_eur || 150),
          description: String(body.description || '').trim(),
          thumbnail_url: String(body.thumbnail_url || '').trim(),
          hls_url: String(body.hls_url || '').trim(),
          dash_url: String(body.dash_url || '').trim(),
          previewLimit: Number(body.previewLimit || 30),
          status: body.status === 'draft' ? 'draft' : 'published',
          updatedAt: new Date().toISOString()
        };
        if (!item.title) return sendJson(res, 400, { error: 'Titre requis' });

        const idx = catalog.findIndex((v) => String(v.id) === String(item.id));
        if (idx >= 0) catalog[idx] = { ...catalog[idx], ...item };
        else catalog.unshift(item);

        writeJson(CATALOG_FILE, catalog);

        // Ajoute automatiquement le thème s'il est nouveau
        const themes = readJson(THEMES_FILE, []);
        if (item.category && !themes.includes(item.category)) {
          themes.push(item.category);
          writeJson(THEMES_FILE, themes);
        }
        return sendJson(res, 200, { ok: true, video: item });
      } catch {
        return sendJson(res, 400, { error: 'Données vidéo invalides' });
      }
    }

    if (urlPath.startsWith('/api/admin/videos/') && req.method === 'DELETE') {
      const id = decodeURIComponent(urlPath.replace('/api/admin/videos/', ''));
      const catalog = readJson(CATALOG_FILE, []).filter((v) => String(v.id) !== id);
      writeJson(CATALOG_FILE, catalog);
      return sendJson(res, 200, { ok: true });
    }

    if (urlPath === '/api/admin/themes' && req.method === 'POST') {
      try {
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const name = String(body.name || '').trim();
        if (!name) return sendJson(res, 400, { error: 'Nom du thème requis' });
        const themes = readJson(THEMES_FILE, []);
        if (!themes.includes(name)) {
          themes.push(name);
          writeJson(THEMES_FILE, themes);
        }
        return sendJson(res, 200, { ok: true, themes });
      } catch {
        return sendJson(res, 400, { error: 'Requête invalide' });
      }
    }

    if (urlPath.startsWith('/api/admin/orders/') && req.method === 'PATCH') {
      try {
        const id = decodeURIComponent(urlPath.replace('/api/admin/orders/', ''));
        const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
        const orders = readJson(ORDERS_FILE, []);
        const target = orders.find((o) => o.id === id);
        if (!target) return sendJson(res, 404, { error: 'Commande introuvable' });
        target.status = body.status || target.status;
        writeJson(ORDERS_FILE, orders);
        return sendJson(res, 200, { ok: true, order: target });
      } catch {
        return sendJson(res, 400, { error: 'Requête invalide' });
      }
    }

    return sendJson(res, 404, { error: 'Endpoint admin introuvable' });
  }

  // 7. Fichiers statiques (/admin -> admin.html)
  let relPath = urlPath === '/' ? 'index.html' : urlPath === '/admin' ? 'admin.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }

  res.writeHead(200, { 'Content-Type': mimeType(fullPath) });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Archives TV Tunisienne (1966) en ligne sur http://localhost:${PORT} (géo-blocage: ${Array.from(BLOCKED_COUNTRIES).join(',')})`);
});