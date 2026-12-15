-- ============================================================
--  0006_mcp_keys.sql — מפתחות גישה לחיבור עוזר AI (שרת MCP ב-/asifa/mcp)
--  רק מנהל-על יוצר מפתח; המפתח שייך להרשאה שלו (access_rules) ונשמר כגיבוב בלבד
-- ============================================================
CREATE TABLE IF NOT EXISTS mcp_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL REFERENCES access_rules(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    key_hash TEXT NOT NULL UNIQUE,
    key_hint TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    last_used_at TEXT,
    created_at TEXT NOT NULL
);
