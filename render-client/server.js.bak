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
  crypto.createHash('sha256').update(PUBLIC_CDN_URL + ':tnvod-2026').digest('hex');

const USERS = {
  sadreddine: {
    pass: process.env.SADREDDINE_PASS || 'VodSadreddine2026!',
    name: 'Sadreddine',
  },
  soumaya: {
    pass: process.env.SOUMAYA_PASS || 'VodSoumaya2026!',
    name: 'Soumaya',
  },
};

const EXTRA_VIDEOS = [
  {
    id: 'tn-theme-patrimoine-sfax',
    title: 'Mémoires de la Médina de Sfax & Littoral Sud',
    description: 'Patrimoine vivant, savoir-faire artisanal et horizons maritimes entre Sfax, Kerkennah et le Sud tunisien.',
    category: 'Patrimoine & Terroirs',
    duration: 1680,
    thumbnail_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/manifest.mpd`,
  },
  {
    id: 'tn-theme-scene-musicale',
    title: 'Nouvelle Scène Tunisienne — Voix & Création',
    description: 'Rencontres musicales et créations contemporaines portées par les talents et collectifs de Tunisie.',
    category: 'Musique & Création',
    duration: 1420,
    thumbnail_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/manifest.mpd`,
  },
  {
    id: 'tn-theme-ecosys-med',
    title: 'Cap sur la Méditerranée — Mer & Avenir',
    description: 'Découverte des milieux marins, des métiers de la mer et des initiatives durables sur les côtes tunisiennes.',
    category: 'Documentaires & Mer',
    duration: 1920,
    thumbnail_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/manifest.mpd`,
  },
  {
    id: 'tn-theme-jeunesse-contes',
    title: 'Récits du Littoral — Jeunesse & Découverte',
    description: 'Programmes éducatifs et récits d’aventure pensés pour inspirer les jeunes générations en Tunisie.',
    category: 'Jeunesse & Avenir',
    duration: 960,
    thumbnail_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/manifest.mpd`,
  },
];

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
    return { username: data.u, name: USERS[data.u].name };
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
  return verifyToken(parseCookies(req).vod_session);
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

function normalizeTheme(video) {
  const raw = String(video.category || '').trim();
  const titleLower = String(video.title || '').toLowerCase();
  if (!raw || raw.toLowerCase() === 'clip' || raw.toLowerCase() === 'musique') {
    if (titleLower.includes('enti essout') || titleLower.includes('jradi') || titleLower.includes('musique')) {
      return 'Musique & Création';
    }
  }
  if (raw.toLowerCase() === 'documentaire') {
    if (titleLower.includes('بحّار') || titleLower.includes('حوت') || titleLower.includes('mer')) {
      return 'Documentaires & Mer';
    }
  }
  return raw || 'Sélection Tunisie';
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
      return sendJson(res, 200, { authenticated: true, user: { username: u, name: USERS[u].name } }, { 'Set-Cookie': cookie });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (urlPath === '/api/auth/logout' && req.method === 'POST') {
    const isHttps = req.headers['x-forwarded-proto'] === 'https';
    const clearCookie = `vod_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${isHttps ? '; Secure' : ''}`;
    return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': clearCookie });
  }

  if (urlPath === '/api/auth/me' && req.method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 200, { authenticated: false, user: null });
    return sendJson(res, 200, { authenticated: true, user });
  }

  if (urlPath === '/api/videos' && req.method === 'GET') {
    const sessionUser = getSessionUser(req);
    try {
      let baseList = [];
      const r = await fetch(`${PUBLIC_CDN_URL}/catalog.json?t=${Date.now()}`);
      if (r.ok) {
        const parsed = await r.json();
        if (Array.isArray(parsed)) baseList = parsed;
      }

      const seenIds = new Set(baseList.map((v) => String(v.id)));
      const merged = [
        ...baseList.map((v) => ({ ...v, id: String(v.id), category: normalizeTheme(v) })),
        ...EXTRA_VIDEOS.filter((v) => !seenIds.has(String(v.id))),
      ];

      if (sessionUser) {
        return sendJson(res, 200, { authenticated: true, totalCount: merged.length, data: merged });
      }

      // Mode déconnecté : 1 avant-première visible par thème, les autres programmes sont masqués en cartes mystères
      const seenThemes = new Set();
      const teaserItems = merged.map((v, idx) => {
        const theme = v.category || 'Sélection Tunisie';
        const isPreview = !seenThemes.has(theme);
        if (isPreview) seenThemes.add(theme);

        if (isPreview) {
          return {
            id: v.id,
            title: v.title,
            description: v.description,
            category: theme,
            duration: v.duration,
            thumbnail_url: v.thumbnail_url,
            hls_url: v.hls_url,
            dash_url: v.dash_url,
            isPreview: true,
            previewLimit: 30,
            locked: false,
            mystery: false,
          };
        }

        return {
          id: `mystery-${idx}`,
          title: 'Programme exclusif TN•VOD',
          description: 'Connectez-vous pour dévoiler ce programme et accéder à l’intégralité de la grille HD.',
          category: theme,
          duration: null,
          thumbnail_url: v.thumbnail_url,
          locked: true,
          mystery: true,
        };
      });

      return sendJson(res, 200, {
        authenticated: false,
        totalCount: merged.length,
        data: teaserItems,
      });
    } catch {
      return sendJson(res, 200, { authenticated: Boolean(sessionUser), totalCount: 0, data: [] });
    }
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
  console.log(`[TN•VOD] Serveur actif sur le port ${PORT}`);
});