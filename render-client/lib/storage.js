import fs from 'node:fs';
import path from 'node:path';

export function createStorage({ publicMediaDir, privateMastersDir }) {
  fs.mkdirSync(publicMediaDir, { recursive: true });
  fs.mkdirSync(privateMastersDir, { recursive: true });

  const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const publicBucket = (process.env.SUPABASE_PUBLIC_BUCKET || 'archives-public').trim();
  const masterBucket = (process.env.SUPABASE_MASTER_BUCKET || 'archives-masters').trim();
  const useSupabase = Boolean(supabaseUrl && serviceKey);

  async function ensureSupabaseBuckets() {
    if (!useSupabase) return;
    for (const [name, isPublic] of [[publicBucket, true], [masterBucket, false]]) {
      await fetch(`${supabaseUrl}/storage/v1/bucket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ id: name, name, public: isPublic })
      }).catch(() => {});
    }
  }

  async function uploadToSupabase(bucket, objectKey, localFilePath, contentType) {
    const buffer = fs.readFileSync(localFilePath);
    const res = await fetch(`${supabaseUrl}/storage/v1/object/${bucket}/${objectKey}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${serviceKey}`,
        apikey: serviceKey,
        'Content-Type': contentType,
        'x-upsert': 'true'
      },
      body: buffer
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Supabase Storage (${bucket}/${objectKey}) HTTP ${res.status}: ${txt}`);
    }
    return `${supabaseUrl}/storage/v1/object/public/${bucket}/${objectKey}`;
  }

  async function putPrivateMaster(objectKey, localFilePath, contentType = 'video/mp4') {
    if (useSupabase) {
      await uploadToSupabase(masterBucket, objectKey, localFilePath, contentType);
      return `supabase://${masterBucket}/${objectKey}`;
    }
    const dest = path.join(privateMastersDir, objectKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(localFilePath, dest);
    return `local://${objectKey}`;
  }

  async function putPublicFile(objectKey, localFilePath, contentType) {
    if (useSupabase) {
      return uploadToSupabase(publicBucket, objectKey, localFilePath, contentType);
    }
    const dest = path.join(publicMediaDir, objectKey);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(localFilePath, dest);
    return `/media/${objectKey.replace(/\\/g, '/')}`;
  }

  async function getSignedMasterUrl(masterKey, expiresInSec = 3600) {
    if (useSupabase && masterKey.startsWith('supabase://')) {
      const rel = masterKey.replace(`supabase://${masterBucket}/`, '');
      const res = await fetch(`${supabaseUrl}/storage/v1/object/sign/${masterBucket}/${rel}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          apikey: serviceKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ expiresIn: expiresInSec })
      });
      if (!res.ok) throw new Error(`Impossible de signer l'URL Master (${res.status})`);
      const data = await res.json();
      const signedPath = data.signedURL || data.signedUrl || '';
      return signedPath.startsWith('http') ? signedPath : `${supabaseUrl}/storage/v1${signedPath}`;
    }
    return null;
  }

  function resolveLocalMasterPath(masterKey) {
    if (!masterKey || !masterKey.startsWith('local://')) return null;
    const rel = masterKey.replace('local://', '');
    const full = path.normalize(path.join(privateMastersDir, rel));
    if (!full.startsWith(privateMastersDir) || !fs.existsSync(full)) return null;
    return full;
  }

  return {
    mode: useSupabase ? 'supabase-storage' : 'local-storage',
    ensureSupabaseBuckets,
    putPrivateMaster,
    putPublicFile,
    getSignedMasterUrl,
    resolveLocalMasterPath
  };
}