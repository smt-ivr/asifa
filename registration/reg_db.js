// ============================================================
//  registration/reg_db.js — גישה לטבלאות הרישום (משותף לטלפון ולממשק)
// ============================================================
import { tables } from '../tenant_schema.js';
import { getLocalTime } from '../time.js';

// הורה מורשה לפי טלפון: קודם רשימת המורשים (אקסל), ואם הוגדר — גם הטלפונים של התלמידים הקיימים
export async function findParent(env, tenantId, phone, settings) {
    if (!phone) return null;
    const t = tables(tenantId);
    const p = await env.DB.prepare(`SELECT id, phone, name FROM ${t.regParents} WHERE phone = ?`).bind(phone).first();
    if (p) return p;
    if (!settings.also_student_phones) return null;
    const s = await env.DB.prepare(`SELECT s.father_name, s.last_name FROM ${t.phones} ph JOIN ${t.students} s ON s.id = ph.student_id WHERE ph.phone = ? LIMIT 1`).bind(phone).first();
    return s ? { id: null, phone, name: `${s.father_name || ''} ${s.last_name || ''}`.trim() } : null;
}

// כמה רישומים כבר יש להורה (לבדיקת "רישום אחד בלבד")
export async function parentRegCount(env, tenantId, phone, settings) {
    const t = tables(tenantId);
    const statuses = settings.not_needed_blocks ? "'registered', 'not_needed'" : "'registered'";
    // ההגבלה היא למשפחה: נספרים הרישומים מכל הטלפונים של אותה משפחה
    const r = await env.DB.prepare(`SELECT COUNT(*) n FROM ${t.registrations} WHERE status IN (${statuses}) AND (phone = ?1 OR phone IN (
        SELECT p2.phone FROM ${t.regParents} p1 JOIN ${t.regParents} p2 ON p2.family_id = p1.family_id WHERE p1.phone = ?1 AND p1.family_id IS NOT NULL))`).bind(phone).first();
    return r ? r.n : 0;
}

export async function idTaken(env, tenantId, idNumber, exceptId = 0) {
    const t = tables(tenantId);
    return !!(await env.DB.prepare(`SELECT id FROM ${t.registrations} WHERE id_number = ? AND id != ?`).bind(idNumber, exceptId).first());
}

export const REG_FIELDS = ['status', 'phone', 'parent_name', 'track', 'track_year', 'id_number', 'heb_year', 'heb_month', 'heb_day', 'greg_date', 'child_name', 'recording', 'source', 'call_id', 'notes'];

// הוספת רישום (בדיקת ת"ז כפולה — אצל הקורא, לפי ההגדרה block_dup_id)
// כל הטלפונים של המשפחה של המספר הזה (כולל המספר עצמו)
const FAMILY_PHONES = t => `SELECT ?1 UNION SELECT p2.phone FROM ${t.regParents} p1 JOIN ${t.regParents} p2 ON p2.family_id = p1.family_id WHERE p1.phone = ?1 AND p1.family_id IS NOT NULL`;

// האם למשפחה כבר יש רשומה כלשהי (נרשם / "אין ילד לרשום") — כדי לא לשמור "אין ילד לרשום" כפול
export async function familyHasRecord(env, tenantId, phone) {
    const t = tables(tenantId);
    const r = await env.DB.prepare(`SELECT COUNT(*) n FROM ${t.registrations} WHERE phone IN (${FAMILY_PHONES(t)})`).bind(phone).first();
    return !!(r && r.n);
}

// אחרי רישום בפועל — רשומות "אין ילד לרשום" קודמות של המשפחה כבר לא נכונות
export async function clearNotNeeded(env, tenantId, phone) {
    const t = tables(tenantId);
    await env.DB.prepare(`DELETE FROM ${t.registrations} WHERE status = 'not_needed' AND phone IN (${FAMILY_PHONES(t)})`).bind(phone).run();
}

export async function insertRegistration(env, tenantId, data) {
    const t = tables(tenantId);
    const now = getLocalTime();
    const vals = REG_FIELDS.map(k => (data[k] === undefined || data[k] === '' ? null : data[k]));
    const r = await env.DB.prepare(`INSERT INTO ${t.registrations} (${REG_FIELDS.join(', ')}, created_at, updated_at) VALUES (${REG_FIELDS.map(() => '?').join(', ')}, ?, ?)`)
        .bind(...vals, data.created_at || now, now).run();
    return r.meta.last_row_id;
}

export async function logCall(env, tenantId, { phone, callId, action, details }) {
    try {
        const t = tables(tenantId);
        await env.DB.prepare(`INSERT INTO ${t.calls} (phone, call_id, action, student_id, details, created_at) VALUES (?, ?, ?, NULL, ?, ?)`)
            .bind(phone || null, callId || null, action, details || null, getLocalTime()).run();
    } catch (e) { /* היומן לא מפיל שיחה */ }
}
