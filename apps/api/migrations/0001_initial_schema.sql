-- UniConnect initial schema.
-- Forward-only migration: never edit after it has been applied; add a new file instead.

CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------------------------
-- Identity and access
-- ---------------------------------------------------------------------------------------------
CREATE TABLE roles (
  id          smallserial PRIMARY KEY,
  name        text NOT NULL UNIQUE CHECK (name ~ '^[a-z][a-z_]{1,30}$'),
  description text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE role_permissions (
  role_id    smallint NOT NULL REFERENCES roles (id) ON DELETE CASCADE,
  permission text NOT NULL CHECK (permission ~ '^[a-z_-]+:[a-z_-]+$'),
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  display_name  text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  password_hash text NOT NULL,
  role_id       smallint NOT NULL REFERENCES roles (id),
  is_active     boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Only the SHA-256 of the session token is stored.
CREATE TABLE sessions (
  token_hash   char(64) PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  ip           text,
  user_agent   text
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

-- ---------------------------------------------------------------------------------------------
-- Source systems and their integration settings
-- ---------------------------------------------------------------------------------------------
CREATE TABLE source_systems (
  id                     smallserial PRIMARY KEY,
  key                    text NOT NULL UNIQUE CHECK (key ~ '^[a-z][a-z0-9_]{1,30}$'),
  name                   text NOT NULL,
  description            text NOT NULL DEFAULT '',
  entity_type            text NOT NULL CHECK (entity_type IN ('student', 'staff')),
  base_url               text NOT NULL,
  enabled                boolean NOT NULL DEFAULT true,
  timeout_ms             integer NOT NULL DEFAULT 5000 CHECK (timeout_ms BETWEEN 500 AND 60000),
  max_retries            integer NOT NULL DEFAULT 3 CHECK (max_retries BETWEEN 0 AND 10),
  retry_base_delay_ms    integer NOT NULL DEFAULT 500 CHECK (retry_base_delay_ms BETWEEN 10 AND 30000),
  page_size              integer NOT NULL DEFAULT 50 CHECK (page_size BETWEEN 1 AND 200),
  health_status          text NOT NULL DEFAULT 'unknown'
                         CHECK (health_status IN ('unknown', 'healthy', 'degraded', 'down')),
  health_checked_at      timestamptz,
  health_latency_ms      integer,
  health_error           text,
  last_successful_sync_at timestamptz,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER source_systems_updated_at BEFORE UPDATE ON source_systems
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Synchronised records
-- ---------------------------------------------------------------------------------------------
CREATE TABLE students (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system_id  smallint NOT NULL REFERENCES source_systems (id),
  external_id       text NOT NULL,
  student_number    text NOT NULL UNIQUE,
  first_name        text NOT NULL,
  last_name         text NOT NULL,
  email             text NOT NULL CHECK (email = lower(email)),
  program_code      text NOT NULL,
  program_name      text NOT NULL,
  enrollment_status text NOT NULL
                    CHECK (enrollment_status IN ('enrolled', 'leave_of_absence', 'graduated', 'withdrawn')),
  intake_year       smallint NOT NULL CHECK (intake_year BETWEEN 1990 AND 2100),
  source_updated_at timestamptz,
  content_hash      char(64) NOT NULL,
  first_synced_at   timestamptz NOT NULL DEFAULT now(),
  last_changed_at   timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_system_id, external_id)
);
CREATE TRIGGER students_updated_at BEFORE UPDATE ON students FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX students_last_name_idx ON students (lower(last_name), lower(first_name));
CREATE INDEX students_status_idx ON students (enrollment_status);
CREATE INDEX students_program_idx ON students (program_code);
CREATE INDEX students_email_idx ON students (email);

CREATE TABLE staff (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system_id  smallint NOT NULL REFERENCES source_systems (id),
  external_id       text NOT NULL,
  employee_number   text NOT NULL UNIQUE,
  first_name        text NOT NULL,
  last_name         text NOT NULL,
  email             text NOT NULL CHECK (email = lower(email)),
  department_code   text NOT NULL,
  department_name   text NOT NULL,
  job_title         text NOT NULL,
  staff_category    text NOT NULL CHECK (staff_category IN ('academic', 'professional')),
  employment_status text NOT NULL CHECK (employment_status IN ('active', 'on_leave', 'terminated')),
  start_date        date NOT NULL,
  source_updated_at timestamptz,
  content_hash      char(64) NOT NULL,
  first_synced_at   timestamptz NOT NULL DEFAULT now(),
  last_changed_at   timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_system_id, external_id)
);
CREATE TRIGGER staff_updated_at BEFORE UPDATE ON staff FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX staff_last_name_idx ON staff (lower(last_name), lower(first_name));
CREATE INDEX staff_department_idx ON staff (department_code);
CREATE INDEX staff_status_idx ON staff (employment_status);

-- ---------------------------------------------------------------------------------------------
-- Synchronisation runs, per-record results and the failure inbox
-- ---------------------------------------------------------------------------------------------
CREATE TABLE sync_runs (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system_id   smallint NOT NULL REFERENCES source_systems (id),
  status             text NOT NULL DEFAULT 'queued'
                     CHECK (status IN ('queued', 'running', 'succeeded', 'partially_failed', 'failed')),
  trigger            text NOT NULL CHECK (trigger IN ('manual', 'retry')),
  scope_external_ids text[],
  parent_run_id      uuid REFERENCES sync_runs (id),
  triggered_by       uuid REFERENCES users (id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  started_at         timestamptz,
  finished_at        timestamptz,
  duration_ms        integer,
  records_fetched    integer NOT NULL DEFAULT 0,
  created_count      integer NOT NULL DEFAULT 0,
  updated_count      integer NOT NULL DEFAULT 0,
  unchanged_count    integer NOT NULL DEFAULT 0,
  skipped_count      integer NOT NULL DEFAULT 0,
  failed_count       integer NOT NULL DEFAULT 0,
  fetch_requests     integer NOT NULL DEFAULT 0,
  fetch_retries      integer NOT NULL DEFAULT 0,
  error_summary      text,
  CHECK ((status IN ('queued', 'running')) = (finished_at IS NULL)),
  CHECK (trigger <> 'retry' OR scope_external_ids IS NOT NULL)
);
-- At most one active run per source system: the database enforces it, not just the application.
CREATE UNIQUE INDEX sync_runs_one_active_per_source ON sync_runs (source_system_id)
  WHERE status IN ('queued', 'running');
CREATE INDEX sync_runs_source_created_idx ON sync_runs (source_system_id, created_at DESC);
CREATE INDEX sync_runs_created_idx ON sync_runs (created_at DESC);
CREATE INDEX sync_runs_status_idx ON sync_runs (status);

CREATE TABLE sync_run_items (
  id          bigserial PRIMARY KEY,
  run_id      uuid NOT NULL REFERENCES sync_runs (id) ON DELETE CASCADE,
  external_id text NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('created', 'updated', 'skipped', 'failed')),
  record_id   uuid,
  reason_code text,
  message     text,
  details     jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sync_run_items_run_idx ON sync_run_items (run_id, outcome, id);

CREATE TABLE sync_failures (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_system_id   smallint NOT NULL REFERENCES source_systems (id),
  external_id        text NOT NULL,
  status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  category           text NOT NULL CHECK (category IN ('validation', 'conflict', 'transient')),
  error_code         text NOT NULL,
  message            text NOT NULL,
  details            jsonb,
  payload            jsonb,
  attempts           integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  first_run_id       uuid NOT NULL REFERENCES sync_runs (id),
  last_run_id        uuid NOT NULL REFERENCES sync_runs (id),
  first_seen_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at        timestamptz,
  resolved_by_run_id uuid REFERENCES sync_runs (id),
  dismissed_by       uuid REFERENCES users (id),
  dismiss_reason     text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'open') = (resolved_at IS NULL))
);
CREATE TRIGGER sync_failures_updated_at BEFORE UPDATE ON sync_failures
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE UNIQUE INDEX sync_failures_one_open_per_record ON sync_failures (source_system_id, external_id)
  WHERE status = 'open';
CREATE INDEX sync_failures_status_idx ON sync_failures (status, last_seen_at DESC);

-- ---------------------------------------------------------------------------------------------
-- Audit log (append-only)
-- ---------------------------------------------------------------------------------------------
CREATE TABLE audit_events (
  id            bigserial PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  actor_user_id uuid REFERENCES users (id),
  actor_email   text,
  action        text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  target_type   text,
  target_id     text,
  outcome       text NOT NULL CHECK (outcome IN ('success', 'failure', 'denied')),
  ip            text,
  request_id    text,
  details       jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX audit_events_occurred_idx ON audit_events (occurred_at DESC, id DESC);
CREATE INDEX audit_events_action_idx ON audit_events (action);

CREATE FUNCTION audit_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION audit_events_append_only();
