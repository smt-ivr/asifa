-- ============================================================
--  0008_error_log.sql — יומן שגיאות ותקלות (מוצג בממשק)
--  level: error = תקלה בשרת · warning = בעיה בשיחה (בחירה לא תקינה, שעה לא תקינה, אין שעות פנויות...)
-- ============================================================
CREATE TABLE IF NOT EXISTS error_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    level TEXT NOT NULL,
    source TEXT NOT NULL,
    tenant_id INTEGER,
    message TEXT NOT NULL,
    details TEXT
);
CREATE INDEX IF NOT EXISTS error_log_tenant ON error_log(tenant_id, id);
