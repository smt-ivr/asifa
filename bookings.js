// ============================================================
//  bookings.js — מנוע התורים (בטבלאות של המוסד)
//  משמש גם את האתר וגם את הקו הטלפוני — אותם כללים בדיוק.
//
//  שעות כל כיתה מחולקות לפרקים לפי המחלק המשותף של אורכי הפגישה בכיתה
//  (5 ו-10 -> פרקים של 5 דקות; 15 -> פרקים של 15). תור תופס כמה פרקים צמודים.
//  כל פרק תפוס נרשם ב-booking_slots עם מפתח (אסיפה, כיתה, פרק) — שני הורים
//  לא יכולים לקבל אותה שעה גם בלחיצה בו-זמנית.
//  הורה לכמה ילדים: אין תורים חופפים, וההצעה הראשונה קרובה לתורים של האחים.
//
//  חלון פתוח לפי הביקוש (capacity_mode = 'auto'):
//    הזמן הפתוח בכל כיתה = מה שכבר נקבע + (תלמידים שעוד לא קבעו ולא הודיעו שלא יגיעו × האורך הקצר) + מרווח.
//    כך "לא נוכל להגיע" מקצר את הזמן של המלמד מהסוף, ותורים בסוף נפתחים רק כשמתמלא
//    (למשל כשבוחרים 10 דקות). לעולם לא נחתך תור שכבר נקבע. 'all' = כל השעות פתוחות.
//  פרק שחסם מנהל: booking_slots עם booking_id = 0.
// ============================================================
import { ApiError } from './http.js';
import { getLocalTime, toMinutes } from './time.js';
import { tables } from './tenant_schema.js';

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const parse = s => { try { const v = JSON.parse(s); return Array.isArray(v) ? v : []; } catch (e) { return []; } };

// הגדרת כיתה מתוך שורה שכבר נשלפה (start_time, end_time, durations / mc_durations)
export function setupFromRow(r) {
    const durations = parse(r.mc_durations ?? r.durations).filter(d => d > 0).sort((a, b) => a - b);
    const end = toMinutes(r.end_time), over = r.overflow_end ? toMinutes(r.overflow_end) : null;
    return { class_id: r.class_id, class_name: r.class_name, teacher_name: r.teacher_name, start: toMinutes(r.start_time), end,
        overflow: over && over > end ? over : null, durations, step: durations.reduce(gcd, durations[0] || 5) };
}

// הסוף המוחלט של הכיתה: ההרחבה אם הוגדרה, אחרת סוף השעות (למנהל באתר)
export const hardEnd = setup => Math.max(setup.end, setup.overflow || 0);

// הגדרת כיתה באסיפה: { class_id, start, end, durations, step, class_name, teacher_name }
export async function classSetup(env, tenantId, meetingId, classId) {
    const t = tables(tenantId);
    const r = await env.DB.prepare(`SELECT mc.*, c.name class_name, c.teacher_name FROM ${t.meetingClasses} mc JOIN ${t.classes} c ON c.id = mc.class_id
        WHERE mc.meeting_id = ? AND mc.class_id = ?`).bind(meetingId, classId).first();
    return r ? setupFromRow(r) : null;
}

export async function bookingOf(env, tenantId, meetingId, studentId) {
    return env.DB.prepare(`SELECT * FROM ${tables(tenantId).bookings} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, studentId).first();
}

// תורים של אחים באותה אסיפה: [[מ, עד], ...]
export async function familyBusy(env, tenantId, meetingId, familyIds, exceptStudentId) {
    const ids = familyIds.filter(id => id !== exceptStudentId);
    if (!ids.length) return [];
    const { results } = await env.DB.prepare(`SELECT start_min, duration FROM ${tables(tenantId).bookings}
        WHERE meeting_id = ? AND student_id IN (${ids.map(() => '?').join(',')})`).bind(meetingId, ...ids).all();
    return results.map(b => [b.start_min, b.start_min + b.duration]);
}

// סוף הזמן הפתוח להרשמה בכיתה (בדקות). meeting: שורת האסיפה (capacity_mode, capacity_margin)
// מרווח ביטחון: הדקות האחרונות בכיתה סגורות להורים, ונפתחות רק כשאין יותר שום שעה פנויה לפניהן
// (כיתה: reserve_minutes; ריק = של האסיפה; ברירת מחדל 15). המנהל באתר קובע בכל השעות.
export async function windowEnd(env, tenantId, meeting, setup) {
    const t = tables(tenantId);
    const min0 = setup.durations[0] || 5;
    const mc = await env.DB.prepare(`SELECT reserve_minutes, overflow_end FROM ${t.meetingClasses} WHERE meeting_id = ? AND class_id = ?`).bind(meeting.id, setup.class_id).first();
    const reserve = Math.max(0, mc && mc.reserve_minutes !== null && mc.reserve_minutes !== undefined ? mc.reserve_minutes : (meeting.reserve_minutes ?? 15));
    const cap = Math.max(setup.start, setup.end - reserve);
    const over = mc && mc.overflow_end ? toMinutes(mc.overflow_end) : 0;
    // יש עוד מקום לפגישה הקצרה לפני "until"?
    let taken = null;
    const hasFree = async until => {
        if (!taken) {
            const { results } = await env.DB.prepare(`SELECT slot_min FROM ${t.slots} WHERE meeting_id = ? AND class_id = ?`).bind(meeting.id, setup.class_id).all();
            taken = new Set(results.map(r => r.slot_min));
        }
        for (let s = setup.start; s + min0 <= until; s += setup.step) {
            let free = true;
            for (let x = s; x < s + min0; x += setup.step) if (taken.has(x)) { free = false; break; }
            if (free) return true;
        }
        return false;
    };
    // 1. עד המרווח · 2. כשמלא — עד סוף השעות · 3. כשגם זה מלא — ההרחבה (אם הוגדרה)
    let limitEnd = reserve === 0 || cap <= setup.start || !(await hasFree(cap)) ? setup.end : cap;
    if (limitEnd === setup.end && over > setup.end && !(await hasFree(setup.end))) limitEnd = over;
    if (meeting.capacity_mode === 'all') return limitEnd;
    const r = await env.DB.prepare(`SELECT
            (SELECT COUNT(*) FROM ${t.students} WHERE class_id = ?2) students,
            (SELECT COUNT(*) FROM ${t.absences} a JOIN ${t.students} s ON s.id = a.student_id WHERE a.meeting_id = ?1 AND s.class_id = ?2) absent,
            (SELECT COUNT(*) FROM ${t.bookings} WHERE meeting_id = ?1 AND class_id = ?2) booked,
            (SELECT COALESCE(SUM(duration), 0) FROM ${t.bookings} WHERE meeting_id = ?1 AND class_id = ?2) booked_minutes,
            (SELECT COALESCE(MAX(start_min + duration), 0) FROM ${t.bookings} WHERE meeting_id = ?1 AND class_id = ?2) last_end`)
        .bind(meeting.id, setup.class_id).first();
    const min = setup.durations[0] || 5;
    const waiting = Math.max(0, r.students - r.booked - r.absent);
    const need = r.booked_minutes + waiting * min + Math.max(0, meeting.capacity_margin ?? 1) * min;
    const end = setup.start + Math.ceil(need / setup.step) * setup.step;
    return Math.min(limitEnd, Math.max(end, Math.min(r.last_end, limitEnd)));
}

// כל שעות ההתחלה הפנויות לתור באורך duration, כרונולוגי
// own: הפגישה הנוכחית של התלמיד אם כבר ידועה (חוסך שאילתה); undefined = לשלוף
// limit: סוף הזמן הפתוח (windowEnd); ברירת מחדל — סוף שעות הכיתה
export async function availableStarts(env, tenantId, meetingId, setup, duration, studentId, busy = [], own, limit) {
    const t = tables(tenantId);
    if (own === undefined) own = await bookingOf(env, tenantId, meetingId, studentId);
    const { results } = await env.DB.prepare(`SELECT slot_min, booking_id FROM ${t.slots} WHERE meeting_id = ? AND class_id = ?`).bind(meetingId, setup.class_id).all();
    const taken = new Set(results.filter(r => !own || r.booking_id !== own.id).map(r => r.slot_min));
    // (מי שכבר קבע ומשנה — הפגישה שלו כבר נספרת בחלון)
    const end = limit ?? setup.end;   // limit יכול לעבור את סוף השעות רק בהרחבה (windowEnd / hardEnd)
    const out = [];
    for (let s = setup.start; s + duration <= end; s += setup.step) {
        let ok = true;
        for (let x = s; x < s + duration; x += setup.step) if (taken.has(x)) { ok = false; break; }
        if (ok && busy.some(([a, b]) => s < b && s + duration > a)) ok = false;
        if (ok) out.push(s);
    }
    return out;
}

// סדר הצעה: קרוב לתורי האחים קודם; אחרת כרונולוגי
export function preferredOrder(starts, busy, duration) {
    if (!busy.length) return starts;
    const dist = s => Math.min(...busy.map(([a, b]) => (s >= b ? s - b : s + duration <= a ? a - (s + duration) : 0)));
    return [...starts].sort((x, y) => dist(x) - dist(y) || x - y);
}

// limit: סוף הזמן הפתוח (מהקו הטלפוני); undefined = כל שעות הכיתה (מנהל באתר)
export async function book(env, tenantId, { meetingId, setup, studentId, start, duration, source, phone = null, busy = [], limit }) {
    if (!setup.durations.includes(duration)) throw new ApiError(400, 'bad_duration', 'אורך הפגישה אינו מותר בכיתה זו');
    const starts = await availableStarts(env, tenantId, meetingId, setup, duration, studentId, busy, undefined, limit);
    if (!starts.includes(start)) throw new ApiError(409, 'slot_taken', 'השעה שנבחרה כבר אינה פנויה');
    const t = tables(tenantId);
    const now = getLocalTime();
    const old = await bookingOf(env, tenantId, meetingId, studentId);
    const sub = `(SELECT id FROM ${t.bookings} WHERE meeting_id = ? AND student_id = ?)`;
    const stmts = [
        env.DB.prepare(`DELETE FROM ${t.slots} WHERE booking_id IN ${sub}`).bind(meetingId, studentId),
        env.DB.prepare(`DELETE FROM ${t.bookings} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, studentId),
        env.DB.prepare(`INSERT INTO ${t.bookings} (meeting_id, class_id, student_id, start_min, duration, source, phone, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .bind(meetingId, setup.class_id, studentId, start, duration, source, phone, old ? old.created_at : now, now)
    ];
    for (let x = start; x < start + duration; x += setup.step) {
        stmts.push(env.DB.prepare(`INSERT INTO ${t.slots} (meeting_id, class_id, slot_min, booking_id) VALUES (?, ?, ?, ${sub})`).bind(meetingId, setup.class_id, x, meetingId, studentId));
    }
    stmts.push(env.DB.prepare(`DELETE FROM ${t.absences} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, studentId));
    try {
        await env.DB.batch(stmts);
    } catch (e) {
        if (/UNIQUE|PRIMARY KEY|constraint/i.test(e.message)) throw new ApiError(409, 'slot_taken', 'השעה נתפסה הרגע על ידי הורה אחר');
        throw e;
    }
    return bookingOf(env, tenantId, meetingId, studentId);
}

export async function cancelBooking(env, tenantId, meetingId, studentId) {
    const t = tables(tenantId);
    const b = await bookingOf(env, tenantId, meetingId, studentId);
    if (!b) return false;
    await env.DB.batch([
        env.DB.prepare(`DELETE FROM ${t.slots} WHERE booking_id = ?`).bind(b.id),
        env.DB.prepare(`DELETE FROM ${t.bookings} WHERE id = ?`).bind(b.id)
    ]);
    return true;
}

export async function markAbsent(env, tenantId, meetingId, studentId, { phone = null, source, note = null }) {
    await cancelBooking(env, tenantId, meetingId, studentId);
    await env.DB.prepare(`INSERT INTO ${tables(tenantId).absences} (meeting_id, student_id, phone, source, note, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (meeting_id, student_id) DO UPDATE SET phone = excluded.phone, source = excluded.source, handled = 0, created_at = excluded.created_at`)
        .bind(meetingId, studentId, phone, source, note, getLocalTime()).run();
}

// משפחה = כל התלמידים שחולקים טלפון עם התלמיד
export async function familyOf(env, tenantId, studentId) {
    const t = tables(tenantId);
    const { results } = await env.DB.prepare(`SELECT DISTINCT p2.student_id id FROM ${t.phones} p1 JOIN ${t.phones} p2 ON p2.phone = p1.phone WHERE p1.student_id = ?`).bind(studentId).all();
    const ids = results.map(r => r.id);
    if (!ids.includes(studentId)) ids.push(studentId);
    return ids;
}

// ---------- חסימת שעה ע"י מנהל ----------
export async function blockSlot(env, tenantId, meetingId, setup, slotMin) {
    if (slotMin < setup.start || slotMin >= hardEnd(setup) || (slotMin - setup.start) % setup.step) throw new ApiError(400, 'bad_slot', 'שעה לא תקינה לכיתה זו');
    try {
        await env.DB.prepare(`INSERT INTO ${tables(tenantId).slots} (meeting_id, class_id, slot_min, booking_id) VALUES (?, ?, ?, 0)`).bind(meetingId, setup.class_id, slotMin).run();
    } catch (e) {
        if (/UNIQUE|PRIMARY KEY|constraint/i.test(e.message)) throw new ApiError(409, 'slot_taken', 'השעה תפוסה');
        throw e;
    }
}

export async function unblockSlot(env, tenantId, meetingId, classId, slotMin) {
    await env.DB.prepare(`DELETE FROM ${tables(tenantId).slots} WHERE meeting_id = ? AND class_id = ? AND slot_min = ? AND booking_id = 0`).bind(meetingId, classId, slotMin).run();
}

// ============================================================
//  בחירה חכמה של שעות (טלפון + שיבוץ אוטומטי)
//  beforeEnd: התלמיד לא יקבל את X הדקות האחרונות לפני סוף הפגישות (limit) — אם אין אחרת, מקבל את הקרובה
//  noGaps:    רק שעה שצמודה לפגישה קיימת / לתחילת הכיתה — כדי שלא ייווצרו חורים (אם אין כזו — הכול)
// ============================================================
export async function takenSlots(env, tenantId, meetingId, classId, ownId) {
    const { results } = await env.DB.prepare(`SELECT slot_min, booking_id FROM ${tables(tenantId).slots} WHERE meeting_id = ? AND class_id = ?`).bind(meetingId, classId).all();
    return new Set(results.filter(r => !ownId || r.booking_id !== ownId).map(r => r.slot_min));
}

export function refineStarts(starts, { setup, duration, limit, beforeEnd = 0, noGaps = false, taken = null }) {
    let out = starts;
    if (beforeEnd > 0 && limit) {
        const f = out.filter(s => s + duration <= limit - beforeEnd);
        if (f.length) out = f;
    }
    if (noGaps && taken) {
        const f = out.filter(s => s === setup.start || taken.has(s - setup.step) || taken.has(s + duration));
        if (f.length) out = f;
    }
    return out;
}
