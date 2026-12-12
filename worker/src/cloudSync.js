import fs from 'node:fs';
import path from 'node:path';
import { listVideos } from './directus.js';

const SUPABASE_KEY =
  process.env.SUPABASE_SECRET_KEY || '';
const BUCKET = process.env.CLOUD_S3_BUCKET || 'vod-public';
const BASE_OBJECT_URL = `https://sgpsitwjrlfdpmdnugal.supabase.co/storage/v1/object/${BUCKET}`;
const PUBLIC_CDN_URL = (
  process.env.CLOUD_PUBLIC_URL ||
  `https://sgpsitwjrlfdpmdnugal.supabase.co/storage/v1/object/public/${BUCKET}`
).replace(/\/+$/, '');

function contentType(file) {
  if (file.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (file.endsWith('.mpd')) return 'application/dash+xml';
  if (file.endsWith('.m4s') || file.endsWith('.mp4')) return 'video/iso.segment';
  if (file.endsWith('.jpg')) return 'image/jpeg';
  if (file.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

function walkFiles(dir) {
  let list = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) list = list.concat(walkFiles(full));
    else list.push(full);
  }
  return list;
}

export async function uploadBufferToCloud(key, buffer, type, cacheControl = '3600') {
  const encodedKey = key.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`${BASE_OBJECT_URL}/${encodedKey}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${SUPABASE_KEY}`,
      apikey: SUPABASE_KEY,
      'Content-Type': type,
      'Cache-Control': String(cacheControl),
      'x-upsert': 'true',
    },
    body: buffer,
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(`Supabase upload ${key} failed (${res.status}): ${await res.text()}`);
  }
}

export async function publishCloudCatalog() {
  const all = await listVideos();
  const published = all
    .filter((v) => v.status === 'published')
    .map((v) => ({
      ...v,
      hls_url: `${PUBLIC_CDN_URL}/${v.id}/master.m3u8`,
      dash_url: `${PUBLIC_CDN_URL}/${v.id}/manifest.mpd`,
      thumbnail_url: `${PUBLIC_CDN_URL}/${v.id}/thumb.jpg`,
    }));

  await uploadBufferToCloud(
    'catalog.json',
    Buffer.from(JSON.stringify(published, null, 2), 'utf8'),
    'application/json',
    '0'
  );
  console.log(`[CloudSync] Catalogue public mis à jour (${published.length} vidéo(s)).`);
}

export async function syncVideoToCloud(videoId, packagedDir) {
  console.log(`[CloudSync] Envoi de ${videoId} vers Supabase Storage...`);
  if (packagedDir && fs.existsSync(packagedDir)) {
    for (const file of walkFiles(packagedDir)) {
      const rel = path.relative(packagedDir, file).split(path.sep).join('/');
      await uploadBufferToCloud(
        `${videoId}/${rel}`,
        fs.readFileSync(file),
        contentType(file),
        rel.endsWith('.m4s') ? '31536000' : '60'
      );
    }
  }
  await publishCloudCatalog();
}