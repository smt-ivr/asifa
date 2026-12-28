// ============================================================
//  meetings.js — אסיפות (בטבלאות של המוסד)
//  GET    /meetings                רשימה
//  POST   /meetings                { name }  — יוצר אסיפה עם ברירות מחדל
//  GET    /meetings/:id            האסיפה + כל כיתות המוסד עם ההגדרות שלהן באסיפה
//  PUT    /meetings/:id            { name, meeting_date, durations: [5,10], notes,
//                                    classes: [{ class_id, start_time, end_time, durations: [5,10] }] }
//                                  classes מחליף את רשימת הכיתות המשתתפות
//  DELETE /meetings/:id
// ============================================================
import { applyPermanent } from './phone.js';
import { readJson, str, int, badRequest, notFound, conflict } from './http.js';
import { requireTenant } from './auth.js';
import { getLocalTime, validDate, validTime, toMinutes } from './time.js';
import { tables } from './tenant_schema.js';

const parse = s => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; } };

function cleanDurations(list, label) {
    // האורך הראשון הוא ברירת המחדל (נבחר בממשק); השאר ממוינים
    const all = [...new Set((Array.isArray(list) ? list : []).map(int).filter(n => n >= 1 && n <= 120))];
    const out = all.length ? [all[0], ...all.slice(1).sort((a, b) => a - b)] : [];
    if (!out.length) throw badRequest(`יש לבחור לפחות אורך פגישה אחד${label ? ` (${label})` : ''}`);
    return out.slice(0, 8);
}

const shape = m => ({ ...m, durations: parse(m.durations) });

async function getMeeting(env, t, id) {
    const m = await env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE id = ?`).bind(id).first();
    if (!m) throw notFound('האסיפה לא נמצאה');
    return m;
}

export async function listMeetings(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const { results } = await env.DB.prepare(`SELECT m.*, (SELECT COUNT(*) FROM ${t.meetingClasses} mc WHERE mc.meeting_id = m.id) classes_count,
            (SELECT COUNT(*) FROM ${t.bookings} b WHERE b.meeting_id = m.id) bookings_count
        FROM ${t.meetings} m ORDER BY COALESCE(m.meeting_date, '9999') DESC, m.id DESC`).all();
    return results.map(shape);
}

export async function createMeeting(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const name = str((await readJson(request)).name, 100);
    if (!name) throw badRequest('יש להזין שם לאסיפה');
    const now = getLocalTime();
    const r = await env.DB.prepare(`INSERT INTO ${t.meetings} (name, durations, created_at, updated_at) VALUES (?, '[5,10]', ?, ?)`).bind(name, now, now).run();
    return meetingDetails(env, ctx, r.meta.last_row_id);
}

export async function meetingDetails(env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const m = shape(await getMeeting(env, t, id));
    const { results } = await env.DB.prepare(`SELECT c.id class_id, c.name class_name, c.teacher_name,
            (SELECT COUNT(*) FROM ${t.students} s WHERE s.class_id = c.id) students,
            mc.start_time, mc.end_time, mc.durations, mc.reserve_minutes, mc.overflow_end
        FROM ${t.classes} c LEFT JOIN ${t.meetingClasses} mc ON mc.class_id = c.id AND mc.meeting_id = ?
        ORDER BY c.sort_order, c.name`).bind(id).all();
    m.classes = results.map(r => ({ ...r, included: !!r.start_time, durations: r.durations ? parse(r.durations) : [] }));
    return m;
}

export async function updateMeeting(request, env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const m = await getMeeting(env, t, id);
    const b = await readJson(request);
    const name = b.name !== undefined ? str(b.name, 100) : m.name;
    if (!name) throw badRequest('יש להזין שם לאסיפה');
    let date = b.meeting_date !== undefined ? (str(b.meeting_date, 10) || null) : m.meeting_date;
    if (date && !validDate(date)) throw badRequest('תאריך האסיפה לא תקין');
    const durations = b.durations !== undefined ? cleanDurations(b.durations) : parse(m.durations);
    // מצב ההרשמה בטלפון: closed / open / locked (שמיעה ו"לא נוכל להגיע" בלבד)
    const phoneStatus = ['closed', 'open', 'locked'].includes(b.phone_status) ? b.phone_status : m.phone_status;
    if (phoneStatus !== 'closed') {
        const other = await env.DB.prepare(`SELECT name FROM ${t.meetings} WHERE id != ? AND phone_status != 'closed'`).bind(id).first();
        if (other) throw conflict(`האסיפה "${other.name}" כבר פעילה בטלפון. סגרו אותה קודם`);
    }
    let closes = b.booking_closes_at !== undefined ? (str(b.booking_closes_at, 16).replace('T', ' ') || null) : m.booking_closes_at;
    if (closes && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(closes)) throw badRequest('מועד סגירת ההרשמה לא תקין');
    // פתיחת ההרשמה: מועד כללי, ומועד מוקדם למשפחות עם early_min_kids ילדים ומעלה
    const dt = (k, cur) => {
        if (b[k] === undefined) return cur;
        const v = str(b[k], 16).replace('T', ' ') || null;
        if (v && !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(v)) throw badRequest('מועד לא תקין');
        return v;
    };
    const openAt = dt('open_at', m.open_at), earlyAt = dt('early_open_at', m.early_open_at);
    const earlyKids = b.early_min_kids !== undefined ? Math.min(10, Math.max(2, int(b.early_min_kids) || 2)) : (m.early_min_kids || 2);
    // זמן פתוח בכל כיתה: auto = לפי הביקוש (לא נוכל להגיע מקצר מהסוף), all = כל השעות
    const capMode = b.capacity_mode === 'all' || b.capacity_mode === 'auto' ? b.capacity_mode : (m.capacity_mode || 'auto');
    const capMargin = b.capacity_margin !== undefined ? Math.min(20, Math.max(0, int(b.capacity_margin) || 0)) : (m.capacity_margin ?? 1);
    // מרווח ביטחון בסוף (דקות) — לכל הכיתות; כיתה יכולה לקבוע אחרת
    const reserve = b.reserve_minutes !== undefined ? Math.min(120, Math.max(0, int(b.reserve_minutes) || 0)) : (m.reserve_minutes ?? 15);
    const stmts = [env.DB.prepare(`UPDATE ${t.meetings} SET name = ?, meeting_date = ?, durations = ?, notes = ?, phone_status = ?, booking_closes_at = ?,
            open_at = ?, early_open_at = ?, early_min_kids = ?, capacity_mode = ?, capacity_margin = ?, reserve_minutes = ?, updated_at = ? WHERE id = ?`)
        .bind(name, date, JSON.stringify(durations), b.notes !== undefined ? (str(b.notes, 1000) || null) : m.notes, phoneStatus, closes,
            openAt, earlyAt, earlyKids, capMode, capMargin, reserve, getLocalTime(), id)];

    if (Array.isArray(b.classes)) {
        const { results: all } = await env.DB.prepare(`SELECT id, name FROM ${t.classes}`).all();
        const names = new Map(all.map(c => [c.id, c.name]));
        stmts.push(env.DB.prepare(`DELETE FROM ${t.meetingClasses} WHERE meeting_id = ?`).bind(id));
        const seen = new Set();
        for (const c of b.classes) {
            const classId = int(c.class_id);
            if (!names.has(classId) || seen.has(classId)) continue;
            seen.add(classId);
            const label = names.get(classId);
            if (!validTime(c.start_time) || !validTime(c.end_time)) throw badRequest(`יש להזין שעת התחלה וסיום ל${label}`);
            if (toMinutes(c.end_time) <= toMinutes(c.start_time)) throw badRequest(`בכיתה ${label} שעת הסיום חייבת להיות אחרי שעת ההתחלה`);
            const d = cleanDurations(c.durations, label);
            // הרחבה כשאין ברירה: שעה אחרי שעת הסיום, או ריק
            const over = validTime(c.overflow_end) && toMinutes(c.overflow_end) > toMinutes(c.end_time) ? c.overflow_end : null;
            if (c.overflow_end && !over) throw badRequest(`בכיתה ${label} שעת ההרחבה חייבת להיות אחרי שעת הסיום`);
            const booked = await env.DB.prepare(`SELECT COUNT(*) n FROM ${t.bookings} WHERE meeting_id = ? AND class_id = ? AND (start_min < ? OR start_min + duration > ?)`)
                .bind(id, classId, toMinutes(c.start_time), Math.max(toMinutes(c.end_time), over ? toMinutes(over) : 0)).first();
            if (booked.n) throw conflict(`בכיתה ${label} יש ${booked.n} תורים מחוץ לשעות החדשות. בטלו אותם קודם`);
            const cr = c.reserve_minutes === '' || c.reserve_minutes === null || c.reserve_minutes === undefined ? null : Math.min(120, Math.max(0, int(c.reserve_minutes) || 0));
            stmts.push(env.DB.prepare(`INSERT INTO ${t.meetingClasses} (meeting_id, class_id, start_time, end_time, durations, reserve_minutes, overflow_end) VALUES (?, ?, ?, ?, ?, ?, ?)`)
                .bind(id, classId, c.start_time, c.end_time, JSON.stringify(d), cr, over));
        }
        const { results: withBookings } = await env.DB.prepare(`SELECT DISTINCT class_id FROM ${t.bookings} WHERE meeting_id = ?`).bind(id).all();
        const dropped = withBookings.find(x => !seen.has(x.class_id));
        if (dropped) throw conflict(`אי אפשר להוציא מהאסיפה את ${names.get(dropped.class_id) || 'הכיתה'} — כבר נקבעו בה תורים`);
    }
    await env.DB.batch(stmts);
    await applyPermanent(env, ctx.tenant, id);   // תלמידים שלא משתתפים אף פעם
    return meetingDetails(env, ctx, id);
}

export async function deleteMeeting(env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    await getMeeting(env, t, id);
    await env.DB.batch([
        env.DB.prepare(`DELETE FROM ${t.slots} WHERE meeting_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM ${t.bookings} WHERE meeting_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM ${t.absences} WHERE meeting_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM ${t.meetingClasses} WHERE meeting_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM ${t.meetings} WHERE id = ?`).bind(id)
    ]);
    return { deleted: true };
}
