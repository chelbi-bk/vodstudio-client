import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

const DEFAULT_THEMES = [
  'Patrimoine & Histoire (1966–1990)',
  'Musique & Création',
  'Documentaires & Mer',
  'Sport & Mémoire',
  'Culture & Société',
  'Journaux & Événements'
];

export function createStore({ dataDir, schemaPath }) {
  fs.mkdirSync(dataDir, { recursive: true });
  const files = {
    themes: path.join(dataDir, 'themes.json'),
    users: path.join(dataDir, 'users.json'),
    archives: path.join(dataDir, 'archives.json'),
    jobs: path.join(dataDir, 'jobs.json'),
    orders: path.join(dataDir, 'orders.json'),
    audit: path.join(dataDir, 'audit.json')
  };

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  const usePg = Boolean(databaseUrl);
  let pool = null;

  function readLocal(key, fallback) {
    try {
      if (!fs.existsSync(files[key])) return fallback;
      return JSON.parse(fs.readFileSync(files[key], 'utf8'));
    } catch {
      return fallback;
    }
  }

  function writeLocal(key, val) {
    fs.writeFileSync(files[key], JSON.stringify(val, null, 2), 'utf8');
  }

  async function init() {
    if (usePg) {
      pool = new Pool({
        connectionString: databaseUrl,
        ssl: databaseUrl.includes('localhost') ? false : { rejectUnauthorized: false }
      });
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await pool.query(sql);
      for (const name of DEFAULT_THEMES) {
        await pool.query('INSERT INTO themes(name) VALUES ($1) ON CONFLICT DO NOTHING', [name]);
      }
      return;
    }

    if (!fs.existsSync(files.themes)) writeLocal('themes', DEFAULT_THEMES);
    if (!fs.existsSync(files.users)) writeLocal('users', []);
    if (!fs.existsSync(files.archives)) writeLocal('archives', []);
    if (!fs.existsSync(files.jobs)) writeLocal('jobs', []);
    if (!fs.existsSync(files.orders)) writeLocal('orders', []);
    if (!fs.existsSync(files.audit)) writeLocal('audit', []);
  }

  async function logAudit(actor, action, entityType, entityId, details = {}) {
    if (usePg) {
      await pool.query(
        'INSERT INTO audit_logs(actor, action, entity_type, entity_id, details) VALUES ($1,$2,$3,$4,$5)',
        [actor, action, entityType, String(entityId), JSON.stringify(details)]
      );
      return;
    }
    const list = readLocal('audit', []);
    list.unshift({
      id: list.length + 1,
      actor,
      action,
      entity_type: entityType,
      entity_id: String(entityId),
      details,
      created_at: new Date().toISOString()
    });
    writeLocal('audit', list.slice(0, 1000));
  }

  async function listAudit(limit = 100) {
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT $1', [limit]);
      return rows;
    }
    return readLocal('audit', []).slice(0, limit);
  }

  async function listThemes() {
    if (usePg) {
      const { rows } = await pool.query('SELECT name FROM themes ORDER BY name ASC');
      return rows.map((r) => r.name);
    }
    return readLocal('themes', DEFAULT_THEMES);
  }

  async function addTheme(name, actor = 'admin') {
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Nom du thème requis');
    if (usePg) {
      await pool.query('INSERT INTO themes(name) VALUES ($1) ON CONFLICT DO NOTHING', [clean]);
    } else {
      const list = readLocal('themes', DEFAULT_THEMES);
      if (!list.includes(clean)) {
        list.push(clean);
        writeLocal('themes', list);
      }
    }
    await logAudit(actor, 'THEME_ADD', 'theme', clean, {});
    return listThemes();
  }

  async function findUserByEmail(email) {
    const e = String(email || '').trim().toLowerCase();
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [e]);
      return rows[0] || null;
    }
    return readLocal('users', []).find((u) => u.email === e) || null;
  }

  async function findUserByVerifyToken(token) {
    if (!token) return null;
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM users WHERE verify_token = $1', [token]);
      return rows[0] || null;
    }
    return readLocal('users', []).find((u) => u.verify_token === token) || null;
  }

  async function createUser(user) {
    if (usePg) {
      await pool.query(
        `INSERT INTO users(id, name, email, organization, role, password_hash, verified, verify_token)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [user.id, user.name, user.email, user.organization, user.role, user.password_hash, false, user.verify_token]
      );
    } else {
      const list = readLocal('users', []);
      list.push(user);
      writeLocal('users', list);
    }
    await logAudit(user.email, 'USER_REGISTER', 'user', user.id, { organization: user.organization });
  }

  async function markUserVerified(id) {
    const now = new Date().toISOString();
    if (usePg) {
      await pool.query('UPDATE users SET verified = TRUE, verify_token = NULL, verified_at = $2 WHERE id = $1', [id, now]);
    } else {
      const list = readLocal('users', []);
      const u = list.find((x) => x.id === id);
      if (u) {
        u.verified = true;
        u.verify_token = null;
        u.verified_at = now;
        writeLocal('users', list);
      }
    }
    await logAudit(id, 'USER_VERIFY_EMAIL', 'user', id, {});
  }

  async function updateUserVerifyToken(id, token) {
    if (usePg) {
      await pool.query('UPDATE users SET verify_token = $2 WHERE id = $1', [id, token]);
    } else {
      const list = readLocal('users', []);
      const u = list.find((x) => x.id === id);
      if (u) {
        u.verify_token = token;
        writeLocal('users', list);
      }
    }
  }

  async function listUsersSafe() {
    if (usePg) {
      const { rows } = await pool.query(
        'SELECT id, name, email, organization, role, verified, verified_at, created_at FROM users ORDER BY created_at DESC'
      );
      return rows;
    }
    return readLocal('users', []).map(({ password_hash, verify_token, ...rest }) => rest);
  }

  async function findArchiveBySha256(sha) {
    if (!sha) return null;
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM archives WHERE master_sha256 = $1', [sha]);
      return rows[0] || null;
    }
    return readLocal('archives', []).find((a) => a.master_sha256 === sha) || null;
  }

  async function getArchive(id) {
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM archives WHERE id = $1', [id]);
      return rows[0] || null;
    }
    return readLocal('archives', []).find((a) => a.id === id) || null;
  }

  async function listArchives({ onlyPublished = false } = {}) {
    if (usePg) {
      const q = onlyPublished
        ? "SELECT * FROM archives WHERE status = 'PUBLISHED' ORDER BY created_at DESC"
        : 'SELECT * FROM archives ORDER BY created_at DESC';
      const { rows } = await pool.query(q);
      return rows;
    }
    const list = readLocal('archives', []);
    return onlyPublished ? list.filter((a) => a.status === 'PUBLISHED') : list;
  }

  async function createArchive(item, actor = 'admin') {
    if (item.category) await addTheme(item.category, actor);
    if (usePg) {
      await pool.query(
        `INSERT INTO archives(
          id, title, description, category, archive_year, color_mode, status,
          master_sha256, file_size_bytes, price_per_sec_eur, min_license_eur, created_by
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          item.id, item.title, item.description, item.category, item.archive_year, item.color_mode,
          item.status, item.master_sha256, item.file_size_bytes, item.price_per_sec_eur,
          item.min_license_eur, actor
        ]
      );
    } else {
      const list = readLocal('archives', []);
      list.unshift(item);
      writeLocal('archives', list);
    }
    await logAudit(actor, 'ARCHIVE_INGEST', 'archive', item.id, { title: item.title, sha256: item.master_sha256 });
    return getArchive(item.id);
  }

  async function updateArchive(id, patch, actor = 'system', auditAction = null) {
    const existing = await getArchive(id);
    if (!existing) throw new Error('Archive introuvable');
    const merged = { ...existing, ...patch, updated_at: new Date().toISOString() };

    // Verrou strict côté applicatif (miroir du verrou SQL chk_published_has_media)
    if (merged.status === 'PUBLISHED') {
      if (!merged.master_key || !merged.master_sha256 || !merged.preview_30s_url || Number(merged.duration_sec) <= 0) {
        throw new Error('Publication refusée : fichier master, SHA-256, extrait 30s et durée FFprobe obligatoires.');
      }
    }

    if (usePg) {
      await pool.query(
        `UPDATE archives SET
          title=$2, description=$3, category=$4, archive_year=$5, color_mode=$6, status=$7,
          suspension_reason=$8, master_key=$9, master_sha256=$10, file_size_bytes=$11,
          duration_sec=$12, width=$13, height=$14, aspect_ratio=$15, fps=$16, codec=$17,
          preview_30s_url=$18, proxy_hls_url=$19, thumbnail_url=$20,
          price_per_sec_eur=$21, min_license_eur=$22, updated_at=$23
         WHERE id=$1`,
        [
          id, merged.title, merged.description, merged.category, merged.archive_year, merged.color_mode,
          merged.status, merged.suspension_reason || null, merged.master_key || null, merged.master_sha256 || null,
          Number(merged.file_size_bytes || 0), Number(merged.duration_sec || 0),
          Number(merged.width || 0), Number(merged.height || 0), merged.aspect_ratio || '',
          merged.fps || '', merged.codec || '', merged.preview_30s_url || null,
          merged.proxy_hls_url || null, merged.thumbnail_url || null,
          Number(merged.price_per_sec_eur || 5), Number(merged.min_license_eur || 150), merged.updated_at
        ]
      );
    } else {
      const list = readLocal('archives', []);
      const idx = list.findIndex((a) => a.id === id);
      if (idx >= 0) {
        list[idx] = merged;
        writeLocal('archives', list);
      }
    }

    if (auditAction) {
      await logAudit(actor, auditAction, 'archive', id, { status: merged.status, reason: merged.suspension_reason || undefined });
    }
    return getArchive(id);
  }

  async function createJob(job) {
    if (usePg) {
      await pool.query(
        'INSERT INTO media_jobs(id, archive_id, stage, progress, log_output) VALUES ($1,$2,$3,$4,$5)',
        [job.id, job.archive_id, job.stage, job.progress, job.log_output || '']
      );
    } else {
      const list = readLocal('jobs', []);
      list.unshift(job);
      writeLocal('jobs', list.slice(0, 200));
    }
  }

  async function updateJob(id, patch) {
    const now = new Date().toISOString();
    if (usePg) {
      await pool.query(
        'UPDATE media_jobs SET stage = COALESCE($2, stage), progress = COALESCE($3, progress), log_output = COALESCE($4, log_output), error_msg = COALESCE($5, error_msg), updated_at = $6 WHERE id = $1',
        [id, patch.stage ?? null, patch.progress ?? null, patch.log_output ?? null, patch.error_msg ?? null, now]
      );
    } else {
      const list = readLocal('jobs', []);
      const j = list.find((x) => x.id === id);
      if (j) {
        Object.assign(j, patch, { updated_at: now });
        writeLocal('jobs', list);
      }
    }
  }

  async function listJobs(limit = 40) {
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM media_jobs ORDER BY created_at DESC LIMIT $1', [limit]);
      return rows;
    }
    return readLocal('jobs', []).slice(0, limit);
  }

  async function createOrder(order) {
    if (usePg) {
      await pool.query(
        `INSERT INTO orders(
          id, archive_id, archive_title, buyer_name, buyer_email, organization,
          usage_type, territory, in_sec, out_sec, clip_duration_sec, price_eur, status
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          order.id, order.archive_id, order.archive_title, order.buyer_name, order.buyer_email,
          order.organization, order.usage_type, order.territory, order.in_sec, order.out_sec,
          order.clip_duration_sec, order.price_eur, order.status
        ]
      );
    } else {
      const list = readLocal('orders', []);
      list.unshift(order);
      writeLocal('orders', list);
    }
    await logAudit(order.buyer_email, 'ORDER_CREATE', 'order', order.id, { archive_id: order.archive_id, price_eur: order.price_eur });
    return order;
  }

  async function getOrder(id) {
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM orders WHERE id = $1', [id]);
      return rows[0] || null;
    }
    return readLocal('orders', []).find((o) => o.id === id) || null;
  }

  async function getOrderByDownloadToken(token) {
    if (!token) return null;
    if (usePg) {
      const { rows } = await pool.query('SELECT * FROM orders WHERE download_token = $1', [token]);
      return rows[0] || null;
    }
    return readLocal('orders', []).find((o) => o.download_token === token) || null;
  }

  async function listOrders({ email = null } = {}) {
    if (usePg) {
      if (email) {
        const { rows } = await pool.query('SELECT * FROM orders WHERE buyer_email = $1 ORDER BY created_at DESC', [email.toLowerCase()]);
        return rows;
      }
      const { rows } = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
      return rows;
    }
    const list = readLocal('orders', []);
    return email ? list.filter((o) => o.buyer_email === email.toLowerCase()) : list;
  }

  async function updateOrder(id, patch, actor = 'admin', auditAction = null) {
    const existing = await getOrder(id);
    if (!existing) throw new Error('Commande introuvable');
    const merged = { ...existing, ...patch, updated_at: new Date().toISOString() };
    if (usePg) {
      await pool.query(
        `UPDATE orders SET status=$2, decision_note=$3, download_token=$4, download_expires=$5, download_count=$6, updated_at=$7 WHERE id=$1`,
        [
          id, merged.status, merged.decision_note || '', merged.download_token || null,
          merged.download_expires || null, Number(merged.download_count || 0), merged.updated_at
        ]
      );
    } else {
      const list = readLocal('orders', []);
      const idx = list.findIndex((o) => o.id === id);
      if (idx >= 0) {
        list[idx] = merged;
        writeLocal('orders', list);
      }
    }
    if (auditAction) {
      await logAudit(actor, auditAction, 'order', id, { status: merged.status, note: merged.decision_note || '' });
    }
    return getOrder(id);
  }

  async function recoverStalledJobs() {
    const now = new Date().toISOString();
    const msg = 'Interrompu par redémarrage serveur ou limite mémoire (OOM). Relancez l’ingestion du fichier.';
    if (usePg) {
      await pool.query(
        "UPDATE media_jobs SET stage = 'FAILED', error_msg = $1, log_output = $1, updated_at = $2 WHERE stage NOT IN ('DONE', 'FAILED')",
        [msg, now]
      );
      await pool.query(
        "UPDATE archives SET status = 'FAILED', updated_at = $1 WHERE status IN ('INGESTING', 'PROCESSING')",
        [now]
      );
      return;
    }
    const jobs = readLocal('jobs', []);
    let jChanged = false;
    for (const j of jobs) {
      if (!['DONE', 'FAILED'].includes(j.stage)) {
        j.stage = 'FAILED';
        j.error_msg = msg;
        j.log_output = msg;
        j.updated_at = now;
        jChanged = true;
      }
    }
    if (jChanged) writeLocal('jobs', jobs);

    const archives = readLocal('archives', []);
    let aChanged = false;
    for (const a of archives) {
      if (['INGESTING', 'PROCESSING'].includes(a.status)) {
        a.status = 'FAILED';
        a.updated_at = now;
        aChanged = true;
      }
    }
    if (aChanged) writeLocal('archives', archives);
  }

  return {
    mode: usePg ? 'postgresql' : 'local-json',
    init,
    recoverStalledJobs,
    logAudit,
    listAudit,
    listThemes,
    addTheme,
    findUserByEmail,
    findUserByVerifyToken,
    createUser,
    markUserVerified,
    updateUserVerifyToken,
    listUsersSafe,
    findArchiveBySha256,
    getArchive,
    listArchives,
    createArchive,
    updateArchive,
    createJob,
    updateJob,
    listJobs,
    createOrder,
    getOrder,
    getOrderByDownloadToken,
    listOrders,
    updateOrder
  };
}