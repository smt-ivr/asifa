// ============================================================
//  rules.js — תלמידים מוחרגים: שעות שבהן אסור לקבוע להם (בקשת המלמד)
//  לכל אסיפה בנפרד. חל על ההורים בטלפון; המנהל באתר יכול לקבוע בכל זאת.
//
//  GET    /meetings/:id/rules                 הרשימה
//  POST   /meetings/:id/rules                 { student_id | id_number, block_from: "20:25", block_to: "21:00", note }
//  DELETE /meetings/:id/rules/:ruleId
// ============================================================
import { readJson, str, int, badRequest, notFound } from './http.js';
import { requireTenant } from './auth.js';
import { getLocalTime, toMinutes } from './time.js';
import { tables } from './tenant_schema.js';

const validTime = v => /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(v || ''));

export async function listRules(env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const { results } = await env.DB.prepare(`SELECT r.*, s.first_name, s.last_name, s.id_number, c.name class_name, c.teacher_name
        FROM ${t.rules} r JOIN ${t.students} s ON s.id = r.student_id LEFT JOIN ${t.classes} c ON c.id = s.class_id
        WHERE r.meeting_id = ? ORDER BY c.sort_order, c.name, s.last_name, s.first_name`).bind(meetingId).all();
    return results;
}

export async function addRule(request, env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const b = await readJson(request);
    if (!await env.DB.prepare(`SELECT id FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first()) throw notFound('האסיפה לא נמצאה');
    let st = null;
    if (int(b.student_id)) st = await env.DB.prepare(`SELECT id FROM ${t.students} WHERE id = ?`).bind(int(b.student_id)).first();
    else if (b.id_number) st = await env.DB.prepare(`SELECT id FROM ${t.students} WHERE ltrim(id_number, '0') = ?`).bind(String(b.id_number).replace(/\D/g, '').replace(/^0+/, '')).first();
    if (!st) throw notFound('התלמיד לא נמצא');
    const be = int(b.before_end);
    if (be) {
        // חסימה יחסית: X דקות לפני סוף הפגישות של המלמד (לא לפי השעון)
        if (be < 5 || be > 180) throw badRequest('מספר הדקות לפני הסוף צריך להיות בין 5 ל-180');
        await env.DB.prepare(`INSERT INTO ${t.rules} (meeting_id, student_id, block_from, block_to, before_end, note, created_at) VALUES (?, ?, '', '', ?, ?, ?)`)
            .bind(meetingId, st.id, be, str(b.note, 200) || null, getLocalTime()).run();
        return listRules(env, ctx, meetingId);
    }
    if (!validTime(b.block_from) || !validTime(b.block_to)) throw badRequest('יש להזין שעת התחלה וסיום לחסימה');
    b.block_from = String(b.block_from).padStart(5, '0'); b.block_to = String(b.block_to).padStart(5, '0');
    if (toMinutes(b.block_to) <= toMinutes(b.block_from)) throw badRequest('שעת הסיום חייבת להיות אחרי שעת ההתחלה');
    await env.DB.prepare(`INSERT INTO ${t.rules} (meeting_id, student_id, block_from, block_to, note, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(meetingId, st.id, b.block_from, b.block_to, str(b.note, 200) || null, getLocalTime()).run();
    return listRules(env, ctx, meetingId);
}

export async function deleteRule(env, ctx, meetingId, ruleId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    await env.DB.prepare(`DELETE FROM ${t.rules} WHERE id = ? AND meeting_id = ?`).bind(ruleId, meetingId).run();
    return listRules(env, ctx, meetingId);
}
