const Minio = require('minio');
const fs = require('fs');
const path = require('path');

const minioClient = new Minio.Client({
  endPoint: process.env.MINIO_ENDPOINT || 'minio',
  port: parseInt(process.env.MINIO_PORT || '9000', 10),
  useSSL: process.env.MINIO_USE_SSL === 'true',
  accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
  secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin_secret_password',
});

const REQUIRED_BUCKETS = ['raw-ingest', 'proxies', 'vod-public'];

async function ensureBuckets(maxRetries = 20) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      for (const bucket of REQUIRED_BUCKETS) {
        const exists = await minioClient.bucketExists(bucket);
        if (!exists) {
          await minioClient.makeBucket(bucket);
          console.log(`[S3] Bucket "${bucket}" créé.`);
        }
      }
      console.log('[S3] Tous les buckets sont prêts.');
      return;
    } catch (err) {
      console.log(`[S3] En attente du stockage objet (${i + 1}/${maxRetries})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error('Stockage objet S3 inaccessible après le délai imparti.');
}

const CONTENT_TYPES = {
  '.m3u8': 'application/vnd.apple.mpegurl',
  '.mpd': 'application/dash+xml',
  '.m4s': 'video/iso.segment',
  '.cmfv': 'video/mp4',
  '.cmfa': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.vtt': 'text/vtt',
};

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

async function uploadDirectory(bucket, localDir, prefix) {
  const entries = fs.readdirSync(localDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(localDir, entry.name);
    const objectKey = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await uploadDirectory(bucket, fullPath, objectKey);
    } else {
      await minioClient.fPutObject(bucket, objectKey, fullPath, {
        'Content-Type': getContentType(fullPath),
      });
    }
  }
}

module.exports = {
  minioClient,
  ensureBuckets,
  uploadDirectory,
  getContentType,
};