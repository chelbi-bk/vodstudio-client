import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Busboy from 'busboy';
import { createStore } from './lib/store.js';
import { createStorage } from './lib/storage.js';
import { createPipeline } from './lib/pipeline.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STORAGE_DIR = path.join(__dirname, 'storage');
const TMP_DIR = path.join(STORAGE_DIR, 'tmp');
const MASTERS_DIR = path.join(STORAGE_DIR, 'masters');
const MEDIA_DIR = path.join(PUBLIC_DIR, 'media');

const PORT = Number(process.env.PORT || 3000);
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'ttv1966admin';
const RESEND_API_KEY = (process.env.RESEND_API_KEY || '').trim();
const MAIL_FROM = (process.env.MAIL_FROM || 'Archives TV Tunisienne <onboarding@resend.dev>').trim();
const APP_URL = (process.env.APP_URL || '').replace(/\/+$/, '');
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB || 500);

const BLOCKED_COUNTRIES = new Set(
  (process.env.BLOCKED_COUNTRIES || 'IL')
    .split(',')
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean)
);

const USAGE_MULTIPLIER = { editorial: 1.0, institutional: 0.85, digital: 1.25, broadcast: 2.0, cinema: 2.5 };
const TERRITORY_MULTIPLIER = { tunisia: 0.7, mena: 1.0, europe: 1.2, world: 1.6 };

const store = createStore({ dataDir: DATA_DIR, schemaPath: path.join(__dirname, 'sql', 'schema.sql') });
const storage = createStorage({ publicMediaDir: MEDIA_DIR, privateMastersDir: MASTERS_DIR });
const pipeline = createPipeline({ store, storage, tmpDir: TMP_DIR });

const SESSIONS = new Map();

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
  return derived.length === keyBuf.length && crypto.timingSafeEqual(derived, keyBuf);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || '').trim());
}

function getBaseUrl(req) {
  if (APP_URL) return APP_URL;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
  return `${proto}://${host}`;
}

async function sendEmail({ to, subject, html, devTag }) {
  if (!RESEND_API_KEY) {
    console.log(`[${devTag || 'MAIL-DEV'}] To: ${to} | Subject: ${subject}`);
    return { sent: false, mode: 'log' };
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: MAIL_FROM, to: [to], subject, html })
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Resend HTTP ${res.status}: ${txt}`);
  }
  return { sent: true, mode: 'resend' };
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  raw.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  });
  return out;
}

function getSessionUser(req) {
  const sid = parseCookies(req).tnvod_sid;
  return sid ? SESSIONS.get(sid) || null : null;
}

function getClientCountry(req) {
  for (const k of ['cf-ipcountry', 'x-vercel-ip-country', 'x-country-code', 'x-geo-country', 'cloudfront-viewer-country']) {
    if (req.headers[k] && typeof req.headers[k] === 'string') return req.headers[k].trim().toUpperCase();
  }
  return '';
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) { reject(new Error('PAYLOAD_TOO_LARGE')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('INVALID_JSON')); }
    });
    req.on('error', reject);
  });
}

function computeLicensePrice(archive, { inSec, outSec, usageType, territory }) {
  const dur = Math.max(5, Number(outSec) - Number(inSec));
  const rate = Number(archive.price_per_sec_eur || 5);
  const minPrice = Number(archive.min_license_eur || 150);
  const uMult = USAGE_MULTIPLIER[usageType] || 1.0;
  const tMult = TERRITORY_MULTIPLIER[territory] || 1.0;
  const raw = Math.max(minPrice, dur * rate) * uMult * tMult;
  return { clipDuration: Math.round(dur * 100) / 100, priceEur: Math.round(raw) };
}

function sanitizeArchiveForPublic(a, isAuthenticated) {
  return {
    id: a.id,
    title: a.title,
    description: a.description,
    category: a.category,
    year: a.archive_year,
    color_mode: a.color_mode,
    duration: Number(a.duration_sec || 0),
    width: a.width,
    height: a.height,
    aspect_ratio: a.aspect_ratio,
    fps: a.fps,
    codec: a.codec,
    thumbnail_url: a.thumbnail_url,
    preview_30s_url: a.preview_30s_url,
    // Le proxy HLS complet (watermarké + timecodé) n'est exposé qu'aux comptes email vérifiés
    proxy_hls_url: isAuthenticated ? a.proxy_hls_url : null,
    price_per_sec_eur: Number(a.price_per_sec_eur || 5),
    min_license_eur: Number(a.min_license_eur || 150)
  };
}

function mimeType(filePath) {
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.mp4': 'video/mp4',
    '.m3u8': 'application/vnd.apple.mpegurl',
    '.ts': 'video/mp2t',
    '.vtt': 'text/vtt; charset=utf-8'
  };
  return map[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

function serveStaticWithRange(req, res, fullPath) {
  const stat = fs.statSync(fullPath);
  const ct = mimeType(fullPath);
  const range = req.headers.range;

  if (range && ct.startsWith('video/')) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (start >= stat.size || end >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': ct
    });
    return fs.createReadStream(fullPath, { start, end }).pipe(res);
  }

  res.writeHead(200, { 'Content-Type': ct, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  fs.createReadStream(fullPath).pipe(res);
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

  // Politique ZÉRO-SUPPRESSION au niveau HTTP
  if (req.method === 'DELETE') {
    return sendJson(res, 405, { error: 'Suppression interdite par politique patrimoniale. Utilisez la suspension avec motif.' });
  }

  // 2. Authentification (Inscription, Vérification Email, Login, Logout, Me)
  if (urlPath === '/api/auth/register' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim().toLowerCase();
      const organization = String(body.organization || '').trim();
      const password = String(body.password || '');

      if (!name || !isValidEmail(email)) return sendJson(res, 400, { ok: false, error: 'Nom complet et adresse email valide requis.' });
      if (password.length < 8) return sendJson(res, 400, { ok: false, error: 'Le mot de passe doit contenir au moins 8 caractères.' });
      if (await store.findUserByEmail(email)) return sendJson(res, 409, { ok: false, error: 'Un compte existe déjà avec cette adresse email.' });

      const user = {
        id: 'USR-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
        name, email, organization, role: 'client',
        password_hash: hashPassword(password),
        verified: false,
        verify_token: crypto.randomBytes(32).toString('hex'),
        created_at: new Date().toISOString()
      };
      await store.createUser(user);

      const verifyLink = `${getBaseUrl(req)}/api/auth/verify?token=${encodeURIComponent(user.verify_token)}`;
      console.log(`[VERIFY-LINK] ${user.email} -> ${verifyLink}`);
      await sendEmail({
        to: user.email,
        subject: 'Confirmez votre compte — Archives TV Tunisienne (1966)',
        devTag: 'VERIFY-EMAIL-DEV',
        html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;padding:24px;background:#f5f1ea;color:#1b221f;border-radius:12px;"><h2 style="color:#2b6354;margin:0 0 12px;">Archives TV Tunisienne (1966)</h2><p>Bonjour ${user.name},</p><p>Confirmez votre adresse email pour accéder aux proxies complets, au repérage Timecode IN/OUT et à l'acquisition de licences :</p><p style="margin:22px 0;"><a href="${verifyLink}" style="background:#c4572d;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700;">Confirmer mon adresse email</a></p><p style="font-size:12px;color:#57625d;">${verifyLink}</p></div>`
      });

      return sendJson(res, 201, { ok: true, message: 'Compte créé. Cliquez sur le lien de confirmation envoyé à votre adresse email pour activer votre accès.' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err?.message || 'Erreur lors de la création du compte.' });
    }
  }

  if (urlPath === '/api/auth/verify' && req.method === 'GET') {
    const token = reqUrl.searchParams.get('token') || '';
    const user = await store.findUserByVerifyToken(token);
    if (!user) {
      res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Lien invalide</title><style>body{font-family:system-ui,sans-serif;background:#f5f1ea;color:#1b221f;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;background:#fff;border:1px solid #ddd5c7;border-radius:14px;padding:2rem;text-align:center}a{display:inline-block;margin-top:1rem;background:#c4572d;color:#fff;text-decoration:none;padding:.6rem 1.2rem;border-radius:9px;font-weight:700}</style></head><body><main><h1>Lien invalide ou expiré</h1><a href="/">Retour à la vitrine</a></main></body></html>`);
    }
    await store.markUserVerified(user.id);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(`<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Compte confirmé</title><style>body{font-family:system-ui,sans-serif;background:#f5f1ea;color:#1b221f;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:460px;background:#fff;border:1px solid #ddd5c7;border-radius:14px;padding:2rem;text-align:center}h1{color:#2b6354}a{display:inline-block;margin-top:1rem;background:#c4572d;color:#fff;text-decoration:none;padding:.6rem 1.2rem;border-radius:9px;font-weight:700}</style></head><body><main><h1>Compte confirmé</h1><p>Votre adresse email est validée. Vous pouvez maintenant vous connecter.</p><a href="/">Accéder à la vitrine</a></main></body></html>`);
  }

  if (urlPath === '/api/auth/resend-verification' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const user = await store.findUserByEmail(body.email);
      if (user && !user.verified) {
        const token = crypto.randomBytes(32).toString('hex');
        await store.updateUserVerifyToken(user.id, token);
        const verifyLink = `${getBaseUrl(req)}/api/auth/verify?token=${encodeURIComponent(token)}`;
        console.log(`[VERIFY-LINK-RESEND] ${user.email} -> ${verifyLink}`);
        await sendEmail({
          to: user.email,
          subject: 'Nouveau lien de confirmation — Archives TV Tunisienne (1966)',
          devTag: 'VERIFY-RESEND',
          html: `<p>Cliquez ici pour confirmer votre compte : <a href="${verifyLink}">${verifyLink}</a></p>`
        });
      }
      return sendJson(res, 200, { ok: true, message: 'Si ce compte attend validation, un nouvel email a été envoyé.' });
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Requête invalide' });
    }
  }

  if (urlPath === '/api/auth/login' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const identifier = String(body.email || body.username || '').trim().toLowerCase();
      const pwd = String(body.password || '');
      const isHttps = req.headers['x-forwarded-proto'] === 'https';
      const cookieFlags = `HttpOnly; Path=/; SameSite=Lax${isHttps ? '; Secure' : ''}`;

      if (identifier === 'admin') {
        if (pwd !== ADMIN_PASSWORD) return sendJson(res, 401, { authenticated: false, error: 'Identifiants administrateur invalides.' });
        const sid = crypto.randomBytes(24).toString('hex');
        const user = { username: 'admin', name: 'Administrateur Archives', role: 'admin' };
        SESSIONS.set(sid, user);
        await store.logAudit('admin', 'ADMIN_LOGIN', 'session', sid.slice(0, 8), {});
        return sendJson(res, 200, { authenticated: true, user }, { 'Set-Cookie': `tnvod_sid=${encodeURIComponent(sid)}; ${cookieFlags}` });
      }

      const found = await store.findUserByEmail(identifier);
      if (!found || !verifyPassword(pwd, found.password_hash)) {
        return sendJson(res, 401, { authenticated: false, error: 'Email ou mot de passe incorrect.' });
      }
      if (!found.verified) {
        return sendJson(res, 403, { authenticated: false, code: 'EMAIL_NOT_VERIFIED', error: 'Adresse email non confirmée. Vérifiez votre boîte mail.' });
      }

      const sid = crypto.randomBytes(24).toString('hex');
      const user = { username: found.email, email: found.email, name: found.name, organization: found.organization || '', role: 'client' };
      SESSIONS.set(sid, user);
      return sendJson(res, 200, { authenticated: true, user }, { 'Set-Cookie': `tnvod_sid=${encodeURIComponent(sid)}; ${cookieFlags}` });
    } catch {
      return sendJson(res, 400, { authenticated: false, error: 'Requête invalide' });
    }
  }

  if (urlPath === '/api/auth/logout' && req.method === 'POST') {
    const sid = parseCookies(req).tnvod_sid;
    if (sid) SESSIONS.delete(sid);
    return sendJson(res, 200, { authenticated: false }, { 'Set-Cookie': 'tnvod_sid=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax' });
  }

  if (urlPath === '/api/auth/me' && req.method === 'GET') {
    const user = getSessionUser(req);
    return sendJson(res, 200, { authenticated: Boolean(user), user });
  }

  // 3. Catalogue & Thèmes (Vitrine)
  if (urlPath === '/api/themes' && req.method === 'GET') {
    return sendJson(res, 200, { themes: await store.listThemes() });
  }

  if (urlPath === '/api/videos' && req.method === 'GET') {
    const user = getSessionUser(req);
    const published = await store.listArchives({ onlyPublished: true });
    const data = published.map((a) => sanitizeArchiveForPublic(a, Boolean(user)));
    return sendJson(res, 200, { authenticated: Boolean(user), totalCount: data.length, data });
  }

  // 4. Commandes de licences (calcul serveur anti-fraude) & Espace Client
  if (urlPath === '/api/orders' && req.method === 'POST') {
    try {
      const user = getSessionUser(req);
      if (!user) return sendJson(res, 401, { error: 'Connectez-vous avec un compte vérifié pour commander une licence.' });

      const body = await readJsonBody(req);
      const archive = await store.getArchive(String(body.archiveId || ''));
      if (!archive || archive.status !== 'PUBLISHED') {
        return sendJson(res, 404, { error: 'Archive indisponible à la vente.' });
      }

      const maxDur = Number(archive.duration_sec || 30);
      const inSec = Math.max(0, Math.min(Number(body.inSec || 0), maxDur));
      const outSec = Math.max(inSec + 1, Math.min(Number(body.outSec || maxDur), maxDur));
      const usageType = USAGE_MULTIPLIER[body.usageType] ? body.usageType : 'editorial';
      const territory = TERRITORY_MULTIPLIER[body.territory] ? body.territory : 'world';
      const { clipDuration, priceEur } = computeLicensePrice(archive, { inSec, outSec, usageType, territory });

      const order = {
        id: 'LIC-' + Date.now().toString(36).toUpperCase(),
        archive_id: archive.id,
        archive_title: archive.title,
        buyer_name: String(body.buyerName || user.name || '').trim(),
        buyer_email: (user.email || String(body.buyerEmail || '')).trim().toLowerCase(),
        organization: String(body.organization || user.organization || '').trim(),
        usage_type: usageType,
        territory,
        in_sec: Math.round(inSec * 100) / 100,
        out_sec: Math.round(outSec * 100) / 100,
        clip_duration_sec: clipDuration,
        price_eur: priceEur,
        status: 'pending',
        decision_note: '',
        download_count: 0,
        max_downloads: 3,
        created_at: new Date().toISOString()
      };

      await store.createOrder(order);
      return sendJson(res, 201, { ok: true, order });
    } catch (err) {
      return sendJson(res, 400, { error: err?.message || 'Commande invalide' });
    }
  }

  if (urlPath === '/api/my-orders' && req.method === 'GET') {
    const user = getSessionUser(req);
    if (!user) return sendJson(res, 401, { error: 'Authentification requise' });
    const orders = await store.listOrders({ email: user.email || user.username });
    return sendJson(res, 200, { orders });
  }

  // 5. Livraison sécurisée du Master (URL signée + compteur + expiration + audit)
  if (urlPath.startsWith('/api/downloads/') && req.method === 'GET') {
    const token = decodeURIComponent(urlPath.replace('/api/downloads/', ''));
    const order = await store.getOrderByDownloadToken(token);
    if (!order || order.status !== 'approved') return sendJson(res, 403, { error: 'Lien de livraison invalide.' });
    if (order.download_expires && new Date(order.download_expires).getTime() < Date.now()) {
      return sendJson(res, 410, { error: 'Ce lien de téléchargement a expiré.' });
    }
    if (Number(order.download_count || 0) >= Number(order.max_downloads || 3)) {
      return sendJson(res, 403, { error: 'Nombre maximal de téléchargements atteint.' });
    }

    const archive = await store.getArchive(order.archive_id);
    if (!archive || !archive.master_key) return sendJson(res, 404, { error: 'Fichier Master introuvable.' });

    await store.updateOrder(order.id, { download_count: Number(order.download_count || 0) + 1 }, order.buyer_email, 'MASTER_DOWNLOAD');

    const signedSupabaseUrl = await storage.getSignedMasterUrl(archive.master_key, 900);
    if (signedSupabaseUrl) {
      res.writeHead(302, { Location: signedSupabaseUrl });
      return res.end();
    }

    const localPath = storage.resolveLocalMasterPath(archive.master_key);
    if (!localPath) return sendJson(res, 404, { error: 'Fichier Master local absent.' });

    const filename = `${archive.id}_MASTER${path.extname(localPath)}`;
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': fs.statSync(localPath).size
    });
    return fs.createReadStream(localPath).pipe(res);
  }

  // 6. Back-Office MAM API (strictement role === 'admin', ZÉRO suppression)
  if (urlPath.startsWith('/api/admin/')) {
    const user = getSessionUser(req);
    if (!user || user.role !== 'admin') return sendJson(res, 403, { error: 'Accès réservé aux administrateurs.' });

    if (urlPath === '/api/admin/overview' && req.method === 'GET') {
      return sendJson(res, 200, {
        system: {
          dbMode: store.mode,
          storageMode: storage.mode,
          ffmpegBin: Boolean(pipeline.ffmpegBin),
          blockedCountries: Array.from(BLOCKED_COUNTRIES),
          deletePolicy: 'ZERO_DELETE_ENFORCED'
        },
        archives: await store.listArchives({ onlyPublished: false }),
        jobs: await store.listJobs(50),
        themes: await store.listThemes(),
        orders: await store.listOrders(),
        users: await store.listUsersSafe(),
        audit: await store.listAudit(80)
      });
    }

    // Ingestion réelle (streaming multipart Busboy + SHA-256 + file FFmpeg)
    if (urlPath === '/api/admin/ingest' && req.method === 'POST') {
      try {
        const fields = {};
        let uploadedTemp = null;
        let uploadedExt = '.mp4';
        let fileSize = 0;
        const hash = crypto.createHash('sha256');
        let fileSavedPromise = null;

        await new Promise((resolve, reject) => {
          const bb = Busboy({ headers: req.headers, limits: { files: 1, fileSize: MAX_UPLOAD_MB * 1024 * 1024 } });
          bb.on('field', (name, val) => { fields[name] = val; });
          bb.on('file', (name, stream, info) => {
            uploadedExt = path.extname(info.filename || '.mp4').toLowerCase() || '.mp4';
            if (!['.mp4', '.mov', '.mkv', '.mxf', '.webm', '.avi'].includes(uploadedExt)) {
              stream.resume();
              reject(new Error('Format vidéo non supporté (MP4, MOV, MKV, MXF, WEBM, AVI).'));
              return;
            }
            uploadedTemp = path.join(TMP_DIR, `up_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${uploadedExt}`);
            const out = fs.createWriteStream(uploadedTemp);
            stream.on('data', (chunk) => { fileSize += chunk.length; hash.update(chunk); });
            stream.on('limit', () => reject(new Error(`Fichier trop volumineux (max ${MAX_UPLOAD_MB} Mo).`)));
            fileSavedPromise = new Promise((resF, rejF) => {
              out.on('finish', resF);
              out.on('error', rejF);
            });
            stream.pipe(out);
          });
          bb.on('error', reject);
          bb.on('finish', async () => {
            try {
              if (fileSavedPromise) await fileSavedPromise;
              resolve();
            } catch (e) { reject(e); }
          });
          req.pipe(bb);
        });

        if (!uploadedTemp || fileSize === 0) {
          return sendJson(res, 400, { error: 'Un fichier vidéo réel est obligatoire pour créer une archive.' });
        }

        const sha256 = hash.digest('hex');
        const duplicate = await store.findArchiveBySha256(sha256);
        if (duplicate && duplicate.status !== 'FAILED') {
          fs.rmSync(uploadedTemp, { force: true });
          return sendJson(res, 409, { error: `Doublon détecté : ce fichier Master existe déjà sous la référence ${duplicate.id} (statut : ${duplicate.status}).` });
        }

        const year = Math.max(1966, Math.min(2035, Number(fields.archive_year || 1966)));
        const category = String(fields.category || 'Patrimoine & Histoire (1966–1990)').trim();
        const isRetry = Boolean(duplicate && duplicate.status === 'FAILED');
        const archiveId = isRetry ? duplicate.id : `TTV-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const jobId = `JOB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

        const metaPatch = {
          title: String(fields.title || '').trim() || `Archive ${archiveId}`,
          description: String(fields.description || '').trim(),
          category,
          archive_year: year,
          color_mode: fields.color_mode === 'bw' ? 'bw' : 'color',
          status: 'INGESTING',
          file_size_bytes: fileSize,
          price_per_sec_eur: Math.max(1, Number(fields.price_per_sec_eur || 5)),
          min_license_eur: Math.max(20, Number(fields.min_license_eur || 150))
        };

        let archive;
        if (isRetry) {
          if (category) await store.addTheme(category, user.username);
          archive = await store.updateArchive(archiveId, metaPatch, user.username, 'ARCHIVE_REINGEST');
        } else {
          archive = await store.createArchive({
            id: archiveId,
            ...metaPatch,
            master_sha256: sha256,
            created_by: user.username,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
          }, user.username);
        }

        await store.createJob({
          id: jobId,
          archive_id: archiveId,
          stage: 'QUEUED',
          progress: 5,
          log_output: `${isRetry ? 'Reprise après échec — ' : ''}Master reçu (${(fileSize / (1024 * 1024)).toFixed(1)} Mo) — SHA-256: ${sha256.slice(0, 12)}...`,
          created_at: new Date().toISOString()
        });

        pipeline.enqueue({ jobId, archiveId, tempFile: uploadedTemp, ext: uploadedExt });
        return sendJson(res, 202, { ok: true, archive, jobId, resumed: isRetry });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Erreur lors de l’ingestion vidéo.' });
      }
    }

    // Édition métadonnées éditoriales & tarifs (sans jamais toucher au Master ni publier sans QC)
    if (urlPath.startsWith('/api/admin/archives/') && req.method === 'PATCH') {
      try {
        const id = decodeURIComponent(urlPath.replace('/api/admin/archives/', ''));
        const body = await readJsonBody(req);
        const updated = await store.updateArchive(id, {
          title: body.title !== undefined ? String(body.title).trim() : undefined,
          description: body.description !== undefined ? String(body.description).trim() : undefined,
          category: body.category !== undefined ? String(body.category).trim() : undefined,
          archive_year: body.archive_year !== undefined ? Math.max(1966, Number(body.archive_year)) : undefined,
          color_mode: body.color_mode === 'bw' ? 'bw' : body.color_mode === 'color' ? 'color' : undefined,
          price_per_sec_eur: body.price_per_sec_eur !== undefined ? Math.max(1, Number(body.price_per_sec_eur)) : undefined,
          min_license_eur: body.min_license_eur !== undefined ? Math.max(20, Number(body.min_license_eur)) : undefined
        }, user.username, 'ARCHIVE_EDIT');
        return sendJson(res, 200, { ok: true, archive: updated });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Édition impossible.' });
      }
    }

    // Gate de publication stricte (impossible sans média traité)
    if (urlPath.match(/^\/api\/admin\/archives\/[^/]+\/publish$/) && req.method === 'POST') {
      try {
        const id = decodeURIComponent(urlPath.split('/')[4]);
        const current = await store.getArchive(id);
        if (!current) return sendJson(res, 404, { error: 'Archive introuvable.' });
        if (!['QC_PENDING', 'SUSPENDED'].includes(current.status)) {
          return sendJson(res, 422, { error: `Impossible de publier depuis le statut ${current.status}. Attendez la fin du transcodage (QC_PENDING).` });
        }
        const updated = await store.updateArchive(id, { status: 'PUBLISHED', suspension_reason: null }, user.username, 'ARCHIVE_PUBLISH');
        return sendJson(res, 200, { ok: true, archive: updated });
      } catch (err) {
        return sendJson(res, 422, { error: err?.message || 'Publication bloquée.' });
      }
    }

    // Suspension (remplace toute suppression — motif obligatoire)
    if (urlPath.match(/^\/api\/admin\/archives\/[^/]+\/suspend$/) && req.method === 'POST') {
      try {
        const id = decodeURIComponent(urlPath.split('/')[4]);
        const body = await readJsonBody(req);
        const reason = String(body.reason || '').trim();
        if (reason.length < 5) return sendJson(res, 400, { error: 'Un motif de suspension détaillé (5 caractères min.) est obligatoire.' });
        const updated = await store.updateArchive(id, { status: 'SUSPENDED', suspension_reason: reason }, user.username, 'ARCHIVE_SUSPEND');
        return sendJson(res, 200, { ok: true, archive: updated });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Suspension impossible.' });
      }
    }

    // Thèmes dynamiques
    if (urlPath === '/api/admin/themes' && req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const themes = await store.addTheme(body.name, user.username);
        return sendJson(res, 200, { ok: true, themes });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Thème invalide' });
      }
    }

    // Approbation commande & génération du lien de livraison Master temporaire (48h)
    if (urlPath.match(/^\/api\/admin\/orders\/[^/]+\/approve$/) && req.method === 'POST') {
      try {
        const id = decodeURIComponent(urlPath.split('/')[4]);
        const order = await store.getOrder(id);
        if (!order) return sendJson(res, 404, { error: 'Commande introuvable.' });

        const token = crypto.randomBytes(32).toString('hex');
        const expires = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
        const updated = await store.updateOrder(id, {
          status: 'approved',
          decision_note: 'Licence validée — Master prêt au téléchargement (48h, 3 essais).',
          download_token: token,
          download_expires: expires
        }, user.username, 'ORDER_APPROVE');

        const dlLink = `${getBaseUrl(req)}/api/downloads/${encodeURIComponent(token)}`;
        await sendEmail({
          to: order.buyer_email,
          subject: `Votre Master est prêt (${order.id}) — Archives TV Tunisienne (1966)`,
          devTag: 'MASTER-DELIVERY',
          html: `<div style="font-family:system-ui,sans-serif;max-width:540px;margin:0 auto;padding:24px;background:#f5f1ea;color:#1b221f;border-radius:12px;"><h2 style="color:#2b6354;margin:0 0 12px;">Livraison Master — ${order.id}</h2><p>Archive : <strong>${order.archive_title}</strong> (${order.in_sec}s → ${order.out_sec}s)</p><p>Montant validé : <strong>${order.price_eur} €</strong></p><p style="margin:20px 0;"><a href="${dlLink}" style="background:#2b6354;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:700;">Télécharger le fichier Master</a></p><p style="font-size:12px;color:#57625d;">Lien valable 48 heures (maximum 3 téléchargements).</p></div>`
        }).catch(() => {});

        return sendJson(res, 200, { ok: true, order: updated, downloadUrl: dlLink });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Erreur approbation.' });
      }
    }

    if (urlPath.match(/^\/api\/admin\/orders\/[^/]+\/reject$/) && req.method === 'POST') {
      try {
        const id = decodeURIComponent(urlPath.split('/')[4]);
        const body = await readJsonBody(req);
        const updated = await store.updateOrder(id, {
          status: 'rejected',
          decision_note: String(body.reason || 'Demande refusée').trim(),
          download_token: null
        }, user.username, 'ORDER_REJECT');
        return sendJson(res, 200, { ok: true, order: updated });
      } catch (err) {
        return sendJson(res, 400, { error: err?.message || 'Erreur refus.' });
      }
    }

    return sendJson(res, 404, { error: 'Endpoint admin introuvable' });
  }

  // 7. Fichiers statiques + support Range HTTP 206 pour lecture vidéo fluide
  const relPath = urlPath === '/' ? 'index.html' : urlPath === '/admin' ? 'admin.html' : urlPath.replace(/^\/+/, '');
  const fullPath = path.normalize(path.join(PUBLIC_DIR, relPath));
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Not Found');
  }
  return serveStaticWithRange(req, res, fullPath);
});

await store.init();
await store.recoverStalledJobs();
await storage.ensureSupabaseBuckets();

server.listen(PORT, () => {
  console.log(`Archives TV Tunisienne (1966) V2 | Port ${PORT} | DB: ${store.mode} | Storage: ${storage.mode} | GeoBlock: ${Array.from(BLOCKED_COUNTRIES).join(',')}`);
});