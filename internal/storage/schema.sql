CREATE TABLE IF NOT EXISTS channels (
    id          TEXT PRIMARY KEY,
    name        TEXT NOT NULL,
    is_active   INTEGER NOT NULL DEFAULT 1,
    config_json TEXT,
    created_at  INTEGER NOT NULL,
    updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    id              TEXT PRIMARY KEY,
    channel_id      TEXT NOT NULL,
    name            TEXT NOT NULL,
    credential_enc  TEXT NOT NULL,
    priority        INTEGER NOT NULL DEFAULT 50,
    rpm_limit       INTEGER,
    quota_total     INTEGER,
    quota_period    TEXT,
    quota_used      INTEGER NOT NULL DEFAULT 0,
    quota_period_start INTEGER,
    is_active       INTEGER NOT NULL DEFAULT 1,
    metadata_json   TEXT,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_accounts_channel ON accounts(channel_id, is_active);

CREATE TABLE IF NOT EXISTS request_logs (
    id              TEXT PRIMARY KEY,
    channel_id      TEXT NOT NULL,
    account_id      TEXT,
    session_id      TEXT,
    method          TEXT NOT NULL,
    path            TEXT NOT NULL,
    stream          INTEGER NOT NULL DEFAULT 0,
    selection_key   TEXT,
    model           TEXT,
    status          INTEGER NOT NULL,
    response_class  TEXT NOT NULL,
    latency_ms      INTEGER NOT NULL,
    tokens_in       INTEGER,
    tokens_out      INTEGER,
    error           TEXT,
    created_at      INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_logs_channel_time ON request_logs(channel_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_account_time ON request_logs(account_id, created_at DESC);
