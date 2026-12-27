// ============================================================
//  migrate.js — טבלאות המערכת המשותפות נוצרות/מתעדכנות אוטומטית
//  (טבלאות של כל מוסד — ב-tenant_schema.js)
// ============================================================
import m0001 from './migrations/0001_platform.sql';
import m0002 from './migrations/0002_access_email.sql';
import m0003 from './migrations/0003_settings.sql';
import m0004 from './migrations/0004_phone.sql';
import m0005 from './migrations/0005_registration.sql';
import m0006 from './migrations/0006_mcp_keys.sql';
import m0007 from './migrations/0007_mcp_oauth.sql';
import m0008 from './migrations/0008_error_log.sql';
import m0009 from './migrations/0009_yemot_conn.sql';

const MIGRATIONS = [
    { version: 1, name: '0001_platform', sql: m0001 },
    { version: 2, name: '0002_access_email', sql: m0002 },
    { version: 3, name: '0003_settings', sql: m0003 },
    { version: 4, name: '0004_phone', sql: m0004 },
    { version: 5, name: '0005_registration', sql: m0005 },
    { version: 6, name: '0006_mcp_keys', sql: m0006 },
    { version: 7, name: '0007_mcp_oauth', sql: m0007 },
    { version: 8, name: '0008_error_log', sql: m0008 },
    { version: 9, name: '0009_yemot_conn', sql: m0009 }
];
let ready = null;

const statements = sql => sql.split('\n').filter(l => !l.trim().startsWith('--')).join('\n')
    .split(/;\s*(?:\n|$)/).map(s => s.trim()).filter(Boolean);

async function run(env) {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)').run();
    const { results } = await env.DB.prepare('SELECT version FROM schema_migrations').all();
    const done = new Set(results.map(r => r.version));
    for (const m of MIGRATIONS) {
        if (done.has(m.version)) continue;
        await env.DB.batch([
            ...statements(m.sql).map(s => env.DB.prepare(s)),
            env.DB.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').bind(m.version, m.name, new Date().toISOString())
        ]);
    }
}

export function ensureSchema(env) {
    if (!ready) ready = run(env).catch(e => { ready = null; throw e; });
    return ready;
}
