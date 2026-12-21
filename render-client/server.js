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
const USERS_FILE = path.join(DATA_DIR, 'users.json');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ttv1966admin';
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const MAIL_FROM = (process.env.MAIL_FROM || 'Archives TV Tunisienne <onboarding@resend.dev>').trim();
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');

const BLOCKED_COUNTRIES = new Set(
  (process.env.BLOCKED_COUNTRIES || 'IL')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
);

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
  if (!fs.existsSync(CATALOG_FILE)) writeJson(CATALOG_FILE, []);
  if (!fs.existsSync(ORDERS_FILE)) writeJson(ORDERS_FILE, []);
  if (!fs.existsSync(USERS_FILE)) writeJson(USERS_FILE, []);
}
initStore();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, key] = String(stored || '').split(':');
  if (!salt || !key) return false;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(key, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

async function sendVerificationEmail(user, baseUrl) {
  const verifyLink = `${baseUrl}/api/auth/verify?token=${encodeURIComponent(user.verifyToken)}`;
  const html = `
    <div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f5f1ea;color:#1b221f;border-radius:12px;">
      <h2 style="margin:0 0 12px;color:#2b6354;">Archives TV Tunisienne (1966)</h2>
      <p>Bonjour ${user.name || ''},</p>
      <p>Merci pour votre inscription sur le point de vente officiel des Archives de la Télévision Tunisienne.</p>
      <p>Pour activer votre compte client et accéder au catalogue, cliquez sur le bouton ci-dessous :</p>
      <p style="margin:24px 0;">
        <a href="${verifyLink}" style="background:#c4572d;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700;display:inline-block;">Confirmer mon adresse email</a>
      </p>
      <p style="font-size:12px;color:#57625d;">Si le bouton ne fonctionne pas, copiez ce lien : ${verifyLink}</p>
    </div>
  `;

  if (!RESEND_API_KEY) {
    console.log(`[VERIFY-EMAIL-DEV] Destinataire: ${user.email} | Lien: ${verifyLink}`);
    return { sent: false, mode: 'log' };
  }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: MAIL_FROM,
      to: [user.email],
      subject: 'Confirmez votre compte — Archives TV Tunisienne (1966)',
      html
    })
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Erreur envoi email (${res.status}): ${errText}`);
  }
  return { sent: true, mode: 'resend' };
}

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
    if (val && typeof val === 'string') return val.trim().toUpperCase();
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

function getBaseUrl(req) {
  if (APP_URL) return APP_URL;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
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

  // 2. Inscription client avec confirmation email obligatoire
  if (urlPath === '/api/auth/register' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const organization = String(body.organization || '').trim();
      const password = String(body.password || '');

      if (!name || !isValidEmail(email)) {
        return sendJson(res, 400, { ok: false, error: 'Nom complet et adresse email valide requis.' });
      }
      if (password.length < 8) {
        return sendJson(res, 400, { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' });
      }

      const users = readJson(USERS_FILE, []);
      if (users.some((u) => u.email === email)) {
        return sendJson(res, 409, { ok: false, error: 'Un compte existe déjà avec cette adresse email.' });
      }

      const newUser = {
        id: 'USR-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
        name,
        email,
        organization,
        role: 'client',
        passwordHash: hashPassword(password),
        verified: false,
        verifyToken: crypto.randomBytes(32).toString('hex'),
        createdAt: new Date().toISOString()
      };

      users.push(newUser);
      writeJson(USERS_FILE, users);

      await sendVerificationEmail(newUser, getBaseUrl(req));
      return sendJson(res, 201, {
        ok: true,
        message: 'Compte créé. Veuillez cliquer sur le lien de confirmation envoyé à votre adresse email pour activer votre accès.'
      });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'Impossible de créer le compte.' });
    }
  }

  // 3. Validation du lien email
  if (urlPath === '/api/auth/verify' && req.method === 'GET') {
    const token = reqUrl.searchParams.get('token') || '';
    const users = readJson(USERS_FILE, []);
    const user = users.find((u) => u.verifyToken && u.verifyToken === token);

    if (!user) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Lien invalide</title><style>body{font-family:system-ui,sans-serif;background:#f5f1ea;color:#1b221f;display:grid;place-items:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:460px;background:#fff;border:1px solid #ddd5c7;border-radius:14px;padding:2rem;text-align:center}a{display:inline-block;margin-top:1rem;background:#c4572d;color:#fff;text-decoration:none;padding:.6rem 1.2rem;border-radius:9px;font-weight:700}</style></head><body><main><h1>Lien invalide ou expiré</h1><p>Ce lien de confirmation n'est plus valide.</p><a href="/">Retour à la vitrine</a></main></body></html>`);
    }

    user.verified = true;
    user.verifyToken = null;
    user.verifiedAt = new Date().toISOString();
    writeJson(USERS_FILE, users);

    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Compte confirmé</title><style>body{font-family:system-ui,sans-serif;background:#f5f1ea;color:#1b221f;display:grid;place-items:center;min-height:100vh;margin:0;padding:1.5rem}main{max-width:460px;background:#fff;border:1px solid #ddd5c7;border-radius:14px;padding:2rem;text-align:center}h1{color:#2b6354;margin:0 0 .5rem}a{display:inline-block;margin-top:1.2rem;background:#c4572d;color:#fff;text-decoration:none;padding:.65rem 1.25rem;border-radius:9px;font-weight:700}</style></head><body><main><h1>Adresse email confirmée</h1><p>Votre compte client est maintenant actif. Vous pouvez vous connecter avec votre email et votre mot de passe.</p><a href="/">Se connecter sur la vitrine</a></main></body></html>`);
  }

  // 4. Renvoi de l'email de confirmation
  if (urlPath === '/api/auth/resend-verification' && req.method === 'POST') {
    try {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      const email = String(body.email || '').trim().toLowerCase();
      const users = readJson(USERS_FILE, []);
      const user = users.find((u) => u.email === email && !u.verified);
      if (user) {
        user.verifyToken = crypto.randomBytes(32).toString('hex');
        writeJson(USERS_FILE, users);
        await sendVerificationEmail(user, getBaseUrl(req));
      }
      return sendJson(res, 200, { ok: true, message: 'Si ce compte est en attente de validation, un nouvel email vient d’être envoyé.' });
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Requête invalide' });
    }
  }

  // 5. Connexion (Admin par identifiant "admin" | Clients par email vérifié uniquement)
  if (urlPath === '/api/auth/login' && req.method === 'POST') {
    try {
      const raw = (await readBody(req)).toString('utf8');
      const { username, email, password } = JSON.parse(raw || '{}');
      const identifier = String(email || username || '').trim().toLowerCase();
      const pwd = String(password || '');

      // Accès Backoffice Admin
      if (identifier === 'admin') {
        if (pwd !== ADMIN_PASSWORD) {
          return sendJson(res, 401, { authenticated: false, error: 'Identifiants administrateur invalides.' });
        }
        const sid = crypto.randomBytes(24).toString('hex');
        const user = { username: 'admin', name: 'Administrateur Archives', role: 'admin' };
        SESSIONS.set(sid, user);
        const cookie = `tnvod_sid=${encodeURIComponent(sid)}; HttpOnly; Path=/; SameSite=Lax`;
        return sendJson(res, 200, { authenticated: true, user }, { 'Set-Cookie': cookie });
      }

      // Accès Client (email obligatoire + email vérifié obligatoire)
      const users = readJson(USERS_FILE, []);
      const found = users.find((u) => u.email === identifier);
      if (!found || !verifyPassword(pwd, found.passwordHash)) {
        return sendJson(res, 401, { authenticated: false, error: 'Email ou mot de passe incorrect.' });
      }
      if (!found.verified) {
        return sendJson(res, 403, {
          authenticated: false,
          code: 'EMAIL_NOT_VERIFIED',
          error: 'Votre adresse email n’est pas encore confirmée. Vérifiez votre boîte de réception.'
        });
      }

      const sid = crypto.randomBytes(24).toString('hex');
      const user = { username: found.email, email: found.email, name: found.name, role: 'client' };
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

  // 6. Thèmes & Catalogue
  if (urlPath === '/api/themes' && req.method === 'GET') {
    return sendJson(res, 200, { themes: readJson(THEMES_FILE, []) });
  }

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

  // 7. Commandes de licence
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

  // 8. Backoffice Admin API
  if (urlPath.startsWith('/api/admin/')) {
    const user = getSessionUser(req);
    if (!user || user.role !== 'admin') {
      return sendJson(res, 403, { error: 'Accès réservé aux administrateurs' });
    }

    if (urlPath === '/api/admin/overview' && req.method === 'GET') {
      const safeUsers = readJson(USERS_FILE, []).map(({ passwordHash, verifyToken, ...rest }) => rest);
      return sendJson(res, 200, {
        videos: readJson(CATALOG_FILE, []),
        themes: readJson(THEMES_FILE, []),
        orders: readJson(ORDERS_FILE, []),
        users: safeUsers,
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

  // 9. Fichiers statiques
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
  console.log(`Archives TV Tunisienne (1966) prêt sur http://localhost:${PORT}`);
});