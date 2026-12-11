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

const USERS = {
  sadreddine: process.env.SADREDDINE_PASS || 'VodSadreddine2026!',
  soumaya: process.env.SOUMAYA_PASS || 'VodSoumaya2026!',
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

function isAuthorized(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const idx = decoded.indexOf(':');
  if (idx === -1) return false;
  const user = decoded.slice(0, idx);
  const pass = decoded.slice(idx + 1);
  return Object.hasOwn(USERS, user) && safeEqual(pass, USERS[user]);
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }

  const urlPath = req.url.split('?')[0];

  // Redirection directe des segments HLS/DASH et miniatures vers Supabase Storage
  if (urlPath.startsWith('/vod/')) {
    const assetPath = urlPath.slice('/vod/'.length);
    res.writeHead(302, {
      Location: `${PUBLIC_CDN_URL}/${assetPath}`,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=300',
    });
    return res.end();
  }

  if (!isAuthorized(req)) {
    res.writeHead(401, {
      'WWW-Authenticate': 'Basic realm="VODStudio Streaming"',
      'Content-Type': 'text/plain; charset=utf-8',
    });
    return res.end('Authentification requise');
  }

  if (urlPath === '/api/videos' && req.method === 'GET') {
    try {
      const r = await fetch(`${PUBLIC_CDN_URL}/catalog.json?t=${Date.now()}`);
      if (!r.ok) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ data: [] }));
      }
      const videos = await r.json();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      return res.end(JSON.stringify({ data: Array.isArray(videos) ? videos : [] }));
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: err.message }));
    }
  }

  if (urlPath.startsWith('/api/')) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Lecture seule' }));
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
  console.log(`[Client Portal] Actif sur le port ${PORT}`);
});