import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = process.env.PORT || 10000;
const PUBLIC_CDN_URL = (
  process.env.PUBLIC_CDN_URL ||
  'https://sgpsitwjrlfdpmdnugal.supabase.co/storage/v1/object/public/vod-public'
).replace(/\/+$/, '');

const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash('sha256').update(PUBLIC_CDN_URL + ':vodstudio-2026').digest('hex');

const USERS = {
  sadreddine: {
    pass: process.env.SADREDDINE_PASS || 'VodSadreddine2026!',
    name: 'Sadreddine',
    role: 'Membre VIP',
  },
  soumaya: {
    pass: process.env.SOUMAYA_PASS || 'VodSoumaya2026!',
    name: 'Soumaya',
    role: 'Membre VIP',
  },
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

function signToken(username) {
  const exp = Date.now() + 7 * 24 * 3600 * 1000;
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  if (!safeEqual(sig, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.exp || Date.now() > data.exp) return null;
    if (!Object.hasOwn(USERS, data.u)) return null;
    return { username: data.u, ...USERS[data.u] };
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  return verifyToken(cookies.vod_session);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 16384) reject(new Error('Payload trop volumineux'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('JSON invalide'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }

  const urlPath = req.url.split('?')[0];

  if (urlPath.startsWith('/vod/')) {
    const assetPath = urlPath.slice('/vod/'.length);
    res.writeHead(302, {
      Location: `${PUBLIC_CDN_URL}/${assetPath}`,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    });
    return res.end();
  }

  if (urlPath === '/api/auth/login' && req.method === 'POST') {
    try {
      const { username, password } = await readJsonBody(req);
      const u = String(username || '').trim().toLowerCase();
      const p = String(password || '');
      if (!Object.hasOwn(USERS, u) || !safeEqual(p, USERS[u].pass)) {
        return sendJson(res, 401, { error: 'Identifiant ou mot de passe incorrect.' });
      }
      const token = signToken(u);
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      const cookie = `vod_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}${isHttps ? '; Secure' : ''}`;
      return sendJson(res, 200, { user: { username: u, name: USERS[u].name, role: USERS[u].role } }, { 'Set-Cookie': cookie });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (urlPath === '/api/auth/logout' && req.method === 'POST') {
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': 'vod_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
    );
  }

  if (urlPath === '/api/auth/me' && req.method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 401, { authenticated: false });
    return sendJson(res, 200, {
      authenticated: true,
      user: { username: user.username, name: user.name, role: user.role },
    });
  }

  if (urlPath === '/api/videos' && req.method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 401, { error: 'Non authentifié' });
    try {
      const r = await fetch(`${PUBLIC_CDN_URL}/catalog.json?t=${Date.now()}`);
      if (!r.ok) return sendJson(res, 200, { data: [] });
      const videos = await r.json();
      return sendJson(res, 200, { data: Array.isArray(videos) ? videos : [] });
    } catch (err) {
      return sendJson(res, 502, { error: err.message });
    }
  }

  if (urlPath.startsWith('/api/')) {
    return sendJson(res, 403, { error: 'Accès non autorisé' });
  }

  let filePath = path.join(PUBLIC_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`[VODStudio Client] Actif sur le port ${PORT}`);
});