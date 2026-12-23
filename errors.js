// ============================================================
//  errors.js — יומן שגיאות ותקלות, כדי שיהיה אפשר לראות ולטפל בהן מהממשק
//  logError(env, { level, source, tenantId, message, details })
//    level: 'error' (תקלה בשרת) | 'warning' (בעיה בשיחה)   source: 'yemot' | 'api' | 'reg-yemot' ...
//  GET    /admin/errors?tenant_id=&level=     מנהל-על: כל המוסדות
//  DELETE /admin/errors?tenant_id=            מנהל-על: ניקוי
//  GET    /errors?level=                      מוסד: רק שלו
// ============================================================
import { int } from './http.js';
import { requireSuper, requireTenant } from './auth.js';
import { getLocalTime } from './time.js';

const KEEP = 3000;

export async function logError(env, { level = 'error', source = 'api', tenantId = null, message = '', details = null }) {
    try {
        await env.DB.prepare('INSERT INTO error_log (created_at, level, source, tenant_id, message, details) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(getLocalTime(), level, source, tenantId || null, String(message || '').slice(0, 500), details ? String(details).slice(0, 4000) : null).run();
        if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM error_log WHERE id < (SELECT MAX(id) FROM error_log) - ?').bind(KEEP).run();
    } catch (e) { /* היומן לא מפיל בקשה */ }
}

// tenantId: סינון למוסד (null = הכול) · level: error / warning / הכול
async function list(env, tenantId, level) {
    const where = [], binds = [];
    if (tenantId) { where.push('e.tenant_id = ?'); binds.push(tenantId); }
    const base = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const lv = level === 'error' || level === 'warning' ? `${base ? `${base} AND` : 'WHERE'} e.level = ?` : base;
    const { results } = await env.DB.prepare(`SELECT e.*, t.name tenant_name FROM error_log e LEFT JOIN tenants t ON t.id = e.tenant_id
        ${lv} ORDER BY e.id DESC LIMIT 300`).bind(...binds, ...(lv !== base ? [level] : [])).all();
    const { results: c } = await env.DB.prepare(`SELECT e.level, COUNT(*) n FROM error_log e ${base} GROUP BY e.level`).bind(...binds).all();
    return { rows: results, counts: Object.fromEntries(c.map(r => [r.level, r.n])) };
}

export async function adminErrors(env, ctx, url) {
    requireSuper(ctx);
    return list(env, int(url.searchParams.get('tenant_id')), url.searchParams.get('level'));
}

export async function clearErrors(env, ctx, url) {
    requireSuper(ctx);
    const tid = int(url.searchParams.get('tenant_id'));
    const r = tid ? await env.DB.prepare('DELETE FROM error_log WHERE tenant_id = ?').bind(tid).run() : await env.DB.prepare('DELETE FROM error_log').run();
    return { deleted: r.meta.changes };
}

export async function tenantErrors(env, ctx, url) {
    requireTenant(ctx);
    return list(env, ctx.tenant.id, url.searchParams.get('level'));
}
