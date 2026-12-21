CREATE TABLE IF NOT EXISTS themes (
  name       TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  organization  TEXT DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'client',
  password_hash TEXT NOT NULL,
  verified      BOOLEAN NOT NULL DEFAULT FALSE,
  verify_token  TEXT,
  verified_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS archives (
  id                TEXT PRIMARY KEY,
  title             TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  category          TEXT NOT NULL,
  archive_year      INTEGER NOT NULL CHECK (archive_year >= 1966),
  color_mode        TEXT NOT NULL DEFAULT 'color' CHECK (color_mode IN ('bw', 'color')),
  status            TEXT NOT NULL DEFAULT 'INGESTING'
                    CHECK (status IN ('INGESTING','PROCESSING','QC_PENDING','PUBLISHED','SUSPENDED','FAILED')),
  suspension_reason TEXT,
  master_key        TEXT,
  master_sha256     TEXT UNIQUE,
  file_size_bytes   BIGINT DEFAULT 0,
  duration_sec      NUMERIC(10,2) DEFAULT 0,
  width             INTEGER DEFAULT 0,
  height            INTEGER DEFAULT 0,
  aspect_ratio      TEXT DEFAULT '',
  fps               TEXT DEFAULT '',
  codec             TEXT DEFAULT '',
  preview_30s_url   TEXT,
  proxy_hls_url     TEXT,
  thumbnail_url     TEXT,
  price_per_sec_eur NUMERIC(10,2) NOT NULL DEFAULT 5.00,
  min_license_eur   NUMERIC(10,2) NOT NULL DEFAULT 150.00,
  created_by        TEXT NOT NULL DEFAULT 'admin',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_published_has_media CHECK (
    status <> 'PUBLISHED' OR (
      master_key IS NOT NULL AND
      master_sha256 IS NOT NULL AND
      preview_30s_url IS NOT NULL AND
      duration_sec > 0
    )
  )
);

CREATE TABLE IF NOT EXISTS media_jobs (
  id          TEXT PRIMARY KEY,
  archive_id  TEXT NOT NULL REFERENCES archives(id),
  stage       TEXT NOT NULL DEFAULT 'QUEUED',
  progress    INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  log_output  TEXT NOT NULL DEFAULT '',
  error_msg   TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id                 TEXT PRIMARY KEY,
  archive_id         TEXT NOT NULL REFERENCES archives(id),
  archive_title      TEXT NOT NULL,
  buyer_name         TEXT NOT NULL,
  buyer_email        TEXT NOT NULL,
  organization       TEXT DEFAULT '',
  usage_type         TEXT NOT NULL DEFAULT 'editorial',
  territory          TEXT NOT NULL DEFAULT 'world',
  in_sec             NUMERIC(10,2) NOT NULL DEFAULT 0,
  out_sec            NUMERIC(10,2) NOT NULL DEFAULT 30,
  clip_duration_sec  NUMERIC(10,2) NOT NULL DEFAULT 30,
  price_eur          NUMERIC(10,2) NOT NULL DEFAULT 150,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decision_note      TEXT DEFAULT '',
  download_token     TEXT,
  download_expires   TIMESTAMPTZ,
  download_count     INTEGER NOT NULL DEFAULT 0,
  max_downloads      INTEGER NOT NULL DEFAULT 3,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  actor       TEXT NOT NULL,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  details     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION enforce_no_delete()
RETURNS trigger AS $$
BEGIN
  IF current_setting('app.allow_dba_delete', true) IS DISTINCT FROM 'CONFIRM_DBA_DELETE' THEN
    RAISE EXCEPTION 'Suppression bloquée sur %. Utilisez SUSPENDED ou une session DBA explicite.', TG_TABLE_NAME;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_delete_archives ON archives;
CREATE TRIGGER trg_no_delete_archives BEFORE DELETE ON archives FOR EACH ROW EXECUTE FUNCTION enforce_no_delete();

DROP TRIGGER IF EXISTS trg_no_delete_orders ON orders;
CREATE TRIGGER trg_no_delete_orders BEFORE DELETE ON orders FOR EACH ROW EXECUTE FUNCTION enforce_no_delete();

DROP TRIGGER IF EXISTS trg_no_delete_users ON users;
CREATE TRIGGER trg_no_delete_users BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION enforce_no_delete();

DROP TRIGGER IF EXISTS trg_no_delete_audit ON audit_logs;
CREATE TRIGGER trg_no_delete_audit BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION enforce_no_delete();