-- ============================================================
--  0007_mcp_oauth.sql — חיבור OAuth לשרת ה-MCP (Gemini ואפליקציות AI)
--  לקוחות (רישום אוטומטי או ידני), קודי אישור חד-פעמיים, ואסימון רענון למפתחות
-- ============================================================
CREATE TABLE IF NOT EXISTS oauth_clients (
    client_id TEXT PRIMARY KEY,
    secret_hash TEXT,
    name TEXT NOT NULL,
    redirect_uris TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS oauth_codes (
    code_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    rule_id INTEGER NOT NULL,
    redirect_uri TEXT NOT NULL,
    challenge TEXT NOT NULL,
    expires_at TEXT NOT NULL
);
ALTER TABLE mcp_keys ADD COLUMN client_id TEXT;
ALTER TABLE mcp_keys ADD COLUMN refresh_hash TEXT;
