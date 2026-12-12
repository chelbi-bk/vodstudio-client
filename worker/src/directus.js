const DIRECTUS_URL = process.env.DIRECTUS_URL || 'http://directus:8055';
const ADMIN_EMAIL = process.env.DIRECTUS_ADMIN_EMAIL || 'admin@vodstudio.com';
const ADMIN_PASSWORD = process.env.DIRECTUS_ADMIN_PASSWORD || 'AdminVod2026!';

let cachedToken = null;
let tokenExpiresAt = 0;

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForDirectus(maxRetries = 40) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const res = await fetch(`${DIRECTUS_URL}/server/health`);
      if (res.ok) return true;
    } catch (_) {}
    console.log(`[Directus] En attente du dÃ©marrage (${i + 1}/${maxRetries})...`);
    await sleep(3000);
  }
  throw new Error('Directus inaccessible aprÃ¨s le dÃ©lai imparti.');
}

async function getAdminToken() {
  if (cachedToken && Date.now() < tokenExpiresAt - 30000) {
    return cachedToken;
  }
  const res = await fetch(`${DIRECTUS_URL}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!res.ok) {
    throw new Error(`Ã‰chec authentification Directus: ${res.status}`);
  }
  const json = await res.json();
  cachedToken = json.data.access_token;
  tokenExpiresAt = Date.now() + (json.data.expires || 900000);
  return cachedToken;
}

async function directusRequest(path, options = {}, attempt = 1) {
  const token = await getAdminToken();
  const res = await fetch(`${DIRECTUS_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  if (!res.ok && attempt < 3 && (res.status === 401 || res.status >= 500)) {
    cachedToken = null;
    await sleep(1000 * attempt);
    return directusRequest(path, options, attempt + 1);
  }
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = new Error(`Directus API error (${res.status}) on ${path}: ${text}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

async function bootstrapDirectus() {
  await waitForDirectus();
  console.log('[Directus] VÃ©rification de la collection "videos"...');

  let exists = true;
  try {
    await directusRequest('/collections/videos');
  } catch (err) {
    if (err.status === 403 || err.status === 404) {
      exists = false;
    } else {
      throw err;
    }
  }

  if (!exists) {
    console.log('[Directus] CrÃ©ation de la collection MAM/CMS "videos"...');
    await directusRequest('/collections', {
      method: 'POST',
      body: JSON.stringify({
        collection: 'videos',
        meta: {
          icon: 'movie',
          note: 'Catalogue VOD (MAM & CMS)',
          display_template: '{{title}} ({{status}})',
        },
        schema: {},
        fields: [
          {
            field: 'id',
            type: 'uuid',
            schema: { is_primary_key: true },
            meta: { hidden: true, interface: 'input', readonly: true },
          },
          {
            field: 'title',
            type: 'string',
            meta: { interface: 'input', required: true, width: 'half' },
          },
          {
            field: 'category',
            type: 'string',
            schema: { default_value: 'Documentaire' },
            meta: { interface: 'input', width: 'half' },
          },
          {
            field: 'description',
            type: 'text',
            meta: { interface: 'input-multiline' },
          },
          {
            field: 'status',
            type: 'string',
            schema: { default_value: 'processing' },
            meta: {
              interface: 'select-dropdown',
              options: {
                choices: [
                  { text: 'Brouillon', value: 'draft' },
                  { text: 'En traitement', value: 'processing' },
                  { text: 'PubliÃ©', value: 'published' },
                  { text: 'Erreur', value: 'error' },
                ],
              },
              width: 'half',
            },
          },
          {
            field: 'progress',
            type: 'integer',
            schema: { default_value: 0 },
            meta: { interface: 'input', width: 'half' },
          },
          {
            field: 'source_key',
            type: 'string',
            meta: { interface: 'input', readonly: true },
          },
          {
            field: 'hls_url',
            type: 'string',
            meta: { interface: 'input', readonly: true },
          },
          {
            field: 'dash_url',
            type: 'string',
            meta: { interface: 'input', readonly: true },
          },
          {
            field: 'proxy_url',
            type: 'string',
            meta: { interface: 'input', readonly: true },
          },
          {
            field: 'thumbnail_url',
            type: 'string',
            meta: { interface: 'input', readonly: true },
          },
          {
            field: 'duration',
            type: 'float',
            meta: { interface: 'input', readonly: true, width: 'third' },
          },
          {
            field: 'resolution',
            type: 'string',
            meta: { interface: 'input', readonly: true, width: 'third' },
          },
          {
            field: 'codec',
            type: 'string',
            meta: { interface: 'input', readonly: true, width: 'third' },
          },
          {
            field: 'renditions',
            type: 'json',
            meta: { interface: 'input-code', readonly: true },
          },
          {
            field: 'error_log',
            type: 'text',
            meta: { interface: 'input-multiline', readonly: true },
          },
          {
            field: 'date_created',
            type: 'timestamp',
            meta: { special: ['date-created'], interface: 'datetime', readonly: true },
          },
        ],
      }),
    });
    console.log('[Directus] Collection "videos" crÃ©Ã©e avec succÃ¨s.');
  } else {
    console.log('[Directus] Collection "videos" dÃ©jÃ  existante.');
  }
}

async function createVideoRecord(payload) {
  const res = await directusRequest('/items/videos', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.data;
}

async function updateVideoRecord(id, payload) {
  const res = await directusRequest(`/items/videos/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return res.data;
}

async function listVideos() {
  const res = await directusRequest('/items/videos?sort=-date_created&limit=100');
  return res.data || [];
}

async function deleteVideoRecord(id) {
  await directusRequest(`/items/videos/${id}`, { method: 'DELETE' });
}

module.exports = {
  bootstrapDirectus,
  createVideoRecord,
  updateVideoRecord,
  listVideos,
  deleteVideoRecord,
};
