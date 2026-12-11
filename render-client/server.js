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

const EXTRA_VIDEOS = [
  {
    id: 'tn-theme-patrimoine-sfax',
    title: 'Mémoires de la Médina de Sfax & Littoral Sud',
    description: 'Exploration architecturale, artisanat et vie maritime entre la médina de Sfax, Kerkennah et le golfe de Gabès.',
    category: 'Patrimoine & Régions',
    duration: 1680,
    thumbnail_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/manifest.mpd`,
  },
  {
    id: 'tn-theme-scene-musicale',
    title: 'Scène Indépendante Tunisienne — Sessions & Voix',
    description: 'Rencontre avec des artistes, compositeurs et collectifs qui façonnent la création musicale contemporaine en Tunisie.',
    category: 'Musique & Scène',
    duration: 1420,
    thumbnail_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/fc556994-54f7-4d89-92dd-3aca86bfbb82/manifest.mpd`,
  },
  {
    id: 'tn-theme-ecosys-med',
    title: 'Biodiversité Méditerranéenne & Pêche Durable',
    description: 'Enquête de terrain sur les écosystèmes marins, les savoir-faire des marins et la préservation du littoral tunisien.',
    category: 'Documentaires & Mer',
    duration: 1920,
    thumbnail_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/thumb.jpg`,
    hls_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/master.m3u8`,
    dash_url: `${PUBLIC_CDN_URL}/414dda12-3a9b-4702-b31d-0ba9ac058f41/manifest.mpd`,
  },
  {
    id: 'tn-theme-jeunesse-contes',
    title: 'Contes du Littoral — Spécial Jeunesse & Famille',
    description: 'Histoires illustrées et récits d’aventure en mer conçus pour toute la famille sur TN•VOD.',
    category: 'Jeunesse & Récits',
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

function normalizeTheme(video) {
  const raw = String(video.category || '').trim();
  const titleLower = String(video.title || '').toLowerCase();
  if (!raw || raw.toLowerCase() === 'clip' || raw.toLowerCase() === 'musique') {
    if (titleLower.includes('enti essout') || titleLower.includes('jradi') || titleLower.includes('musique')) {
      return 'Musique & Scène';
    }
  }
  if (raw.toLowerCase() === 'documentaire') {
    if (titleLower.includes('بحّار') || titleLower.includes('حوت') || titleLower.includes('mer')) {
      return 'Documentaires & Mer';
    }
  }
  return raw || 'Sélection Tunisie';
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('ok');
  }

  const urlPath = req.url.split('?')[0];

  if (urlPath === '/api/auth/me') {
    return sendJson(res, 200, {
      authenticated: true,
      user: { username: 'public', name: 'Spectateur TN•VOD', role: 'Accès Public' },
    });
  }

  if (urlPath === '/api/videos' && req.method === 'GET') {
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

      return sendJson(res, 200, { data: merged });
    } catch (err) {
      return sendJson(res, 200, { data: EXTRA_VIDEOS });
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
  console.log(`[TN•VOD] Serveur public actif sur le port ${PORT}`);
});