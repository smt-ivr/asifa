// ============================================================
//  phone.js — הגדרות הקו הטלפוני של מוסד, ותורים באתר
//  מי עורך את הגדרות הטלפון: tenants.phone_managed_by
//    'super'  — רק מנהל-על (המוסד לא רואה את המסך)
//    'tenant' — גם המוסד עצמו
//  GET/PUT  /phone-settings
//  GET      /meetings/:id/bookings                   תורים לפי כיתה + חסרים + "לא נוכל להגיע"
//  DELETE   /meetings/:id/bookings/:studentId
//  PUT      /meetings/:id/absences/:studentId        { handled, note }
// ============================================================
import { readJson, str, int, badRequest, notFound, forbidden, conflict } from './http.js';
import { requireTenant } from './auth.js';
import { getLocalTime } from './time.js';
import { tables } from './tenant_schema.js';
import { cancelBooking, classSetup, windowEnd, availableStarts, book, blockSlot, unblockSlot, familyOf, familyBusy, hardEnd, markAbsent } from './bookings.js';
import { getConfig } from './settings.js';

export const PHONE_DEFAULTS = {
    enabled: true,
    welcome_text: 'שלום וברוכים הבאים למערכת קביעת הפגישות לאסיפת ההורים של {מוסד}',
    closed_text: 'כרגע אין אסיפת הורים פתוחה להרשמה',
    locked_text: 'ההרשמה לאסיפה נסגרה',
    locked_note: '',
    unknown_text: 'המספר שממנו התקשרתם אינו רשום במערכת',
    allow_id_login: true,
    allow_save_phone: true,
    allow_absence: true,
    allow_cancel: true
};

const TEXTS = ['welcome_text', 'closed_text', 'locked_text', 'locked_note', 'unknown_text'];
const FLAGS = ['enabled', 'allow_id_login', 'allow_save_phone', 'allow_absence', 'allow_cancel'];

export function phoneSettings(tenant) {
    let s = {};
    try { s = JSON.parse(tenant.phone_settings || '{}'); } catch (e) { /* ignore */ }
    return { ...PHONE_DEFAULTS, ...s };
}

export const normalizeDid = d => {
    let x = String(d || '').replace(/\D/g, '');
    if (x.startsWith('972')) x = '0' + x.slice(3);
    return x;
};

function canEdit(ctx) {
    requireTenant(ctx);
    if (ctx.role !== 'super' && ctx.tenant.phone_managed_by !== 'tenant') throw forbidden('הגדרות הטלפון של המוסד מנוהלות ע"י מנהל המערכת');
}

async function phoneUrl(env, tenantId) {
    const site = (await getConfig(env)).site_url || 'https://smti.uk/asifa/';
    return `${site.replace(/\/$/, '')}/api/yemot/${tenantId}`;
}

export async function getPhoneSettings(env, ctx) {
    canEdit(ctx);
    const { results } = await env.DB.prepare('SELECT did FROM tenant_dids WHERE tenant_id = ? ORDER BY did').bind(ctx.tenant.id).all();
    const url = await phoneUrl(env, ctx.tenant.id);
    return { settings: phoneSettings(ctx.tenant), defaults: PHONE_DEFAULTS, dids: results.map(r => r.did), api_url: url,
        ext_ini: `type=api\napi_link=${url}`, managed_by: ctx.tenant.phone_managed_by, can_change_manager: ctx.role === 'super' };
}

export async function updatePhoneSettings(request, env, ctx) {
    canEdit(ctx);
    const body = await readJson(request);
    const cur = phoneSettings(ctx.tenant);
    const s = { ...cur };
    for (const k of TEXTS) if (body[k] !== undefined) s[k] = str(body[k], 300);
    for (const k of FLAGS) if (body[k] !== undefined) s[k] = !!body[k];
    // זיהוי קבוע לצינתוק להורים — משנים רק כאן (ריק = בוחרים בכל שליחה)
    if (body.tz_caller_locked !== undefined) s.tz_caller_locked = String(body.tz_caller_locked || '').replace(/\D/g, '').slice(0, 12);
    const stmts = [env.DB.prepare('UPDATE tenants SET phone_settings = ? WHERE id = ?').bind(JSON.stringify(s), ctx.tenant.id)];
    if (ctx.role === 'super' && (body.managed_by === 'tenant' || body.managed_by === 'super')) {
        stmts.push(env.DB.prepare('UPDATE tenants SET phone_managed_by = ? WHERE id = ?').bind(body.managed_by, ctx.tenant.id));
    }
    if (body.dids !== undefined) {
        const dids = [...new Set((Array.isArray(body.dids) ? body.dids : String(body.dids).split(/[\s,;]+/)).map(normalizeDid).filter(d => d.length >= 7))];
        for (const d of dids) {
            const other = await env.DB.prepare('SELECT tenant_id FROM tenant_dids WHERE did = ? AND tenant_id != ?').bind(d, ctx.tenant.id).first();
            if (other) throw conflict(`המספר ${d} כבר משויך למוסד אחר`);
        }
        stmts.push(env.DB.prepare('DELETE FROM tenant_dids WHERE tenant_id = ?').bind(ctx.tenant.id));
        for (const d of dids) stmts.push(env.DB.prepare('INSERT INTO tenant_dids (did, tenant_id) VALUES (?, ?)').bind(d, ctx.tenant.id));
    }
    await env.DB.batch(stmts);
    ctx.tenant = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?').bind(ctx.tenant.id).first();
    return getPhoneSettings(env, ctx);
}

// ---------- תורים באתר ----------
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export async function meetingBookings(env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    if (!await env.DB.prepare(`SELECT id FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first()) throw notFound('האסיפה לא נמצאה');
    await applyPermanent(env, ctx.tenant, meetingId);
    const perm = new Set(permOf(ctx.tenant).map(p => p.id));
    const { results } = await env.DB.prepare(`SELECT s.id student_id, s.first_name, s.last_name, s.father_name, c.id class_id, c.name class_name, c.teacher_name,
            b.start_min, b.duration, b.source, b.phone booked_phone, b.updated_at booked_at,
            a.id absence_id, a.handled, a.phone absence_phone, a.created_at absent_at, a.note absence_note, a.source absence_source,
            (SELECT group_concat(phone, ',') FROM ${t.phones} p WHERE p.student_id = s.id) phones
        FROM ${t.meetingClasses} mc JOIN ${t.classes} c ON c.id = mc.class_id
        JOIN ${t.students} s ON s.class_id = c.id
        LEFT JOIN ${t.bookings} b ON b.meeting_id = mc.meeting_id AND b.student_id = s.id
        LEFT JOIN ${t.absences} a ON a.meeting_id = mc.meeting_id AND a.student_id = s.id
        WHERE mc.meeting_id = ? ORDER BY c.sort_order, c.name, COALESCE(b.start_min, 99999), s.last_name, s.first_name`).bind(meetingId).all();
    const rows = results.map(r => ({ ...r, phones: r.phones ? r.phones.split(',') : [], handled: !!r.handled, permanent: perm.has(r.student_id),
        status: r.start_min !== null ? 'booked' : r.absence_id ? 'absent' : 'missing',
        time: r.start_min !== null ? hhmm(r.start_min) : null, end_time: r.start_min !== null ? hhmm(r.start_min + r.duration) : null }));
    const totals = { students: rows.length, booked: rows.filter(r => r.status === 'booked').length, absent: rows.filter(r => r.status === 'absent').length };
    totals.missing = totals.students - totals.booked - totals.absent;
    // לכל כיתה: שעות, הזמן הפתוח כרגע (לפי הביקוש) ושעות שנחסמו ע"י מנהל
    const meeting = await env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first();
    const { results: mcs } = await env.DB.prepare(`SELECT class_id FROM ${t.meetingClasses} WHERE meeting_id = ?`).bind(meetingId).all();
    const { results: blocked } = await env.DB.prepare(`SELECT class_id, slot_min FROM ${t.slots} WHERE meeting_id = ? AND booking_id = 0 ORDER BY slot_min`).bind(meetingId).all();
    const classes = {};
    for (const { class_id } of mcs) {
        const setup = await classSetup(env, ctx.tenant.id, meetingId, class_id);
        const open = await windowEnd(env, ctx.tenant.id, meeting, setup);
        classes[class_id] = { start: hhmm(setup.start), end: hhmm(setup.end), overflow: setup.overflow ? hhmm(setup.overflow) : null, open_until: hhmm(open), step: setup.step, durations: setup.durations,
            blocked: blocked.filter(b => b.class_id === class_id).map(b => hhmm(b.slot_min)) };
    }
    return { rows, totals, classes, capacity_mode: meeting.capacity_mode, phone_status: meeting.phone_status };
}

export async function deleteBooking(env, ctx, meetingId, studentId) {
    requireTenant(ctx);
    if (!await cancelBooking(env, ctx.tenant.id, meetingId, studentId)) throw notFound('לתלמיד אין תור');
    return { cancelled: true };
}

export async function updateAbsence(request, env, ctx, meetingId, studentId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const body = await readJson(request);
    const r = await env.DB.prepare(`UPDATE ${t.absences} SET handled = ?, note = COALESCE(?, note) WHERE meeting_id = ? AND student_id = ?`)
        .bind(body.handled ? 1 : 0, body.note !== undefined ? str(body.note, 300) : null, meetingId, studentId).run();
    if (!r.meta.changes) throw notFound('לא נמצאה הודעה');
    return { handled: !!body.handled };
}

// המזכירות מעדכנת באתר שתלמיד לא ישתתף (במקום ההורה בטלפון). פגישה קיימת מתבטלת
// "קבוע" = לא משתתף בשום אסיפה. נשמר בהגדרות המוסד (perm_absent) ונרשם לכל אסיפה (גם חדשה)
const permOf = tenant => { try { return JSON.parse(tenant.phone_settings || '{}').perm_absent || []; } catch (e) { return []; } };
async function savePerm(env, ctx, list) {
    let s = {};
    try { s = JSON.parse(ctx.tenant.phone_settings || '{}'); } catch (e) { /* ignore */ }
    s.perm_absent = list;
    await env.DB.prepare('UPDATE tenants SET phone_settings = ? WHERE id = ?').bind(JSON.stringify(s), ctx.tenant.id).run();
    ctx.tenant = { ...ctx.tenant, phone_settings: JSON.stringify(s) };
}

// רושם את הקבועים כ"לא ישתתף" באסיפה (רק מי שבכיתה שבאסיפה, בלי פגישה ובלי דיווח קיים)
export async function applyPermanent(env, tenant, meetingId) {
    const perm = permOf(tenant);
    if (!perm.length) return;
    const t = tables(tenant.id);
    for (const p of perm) {
        await env.DB.prepare(`INSERT INTO ${t.absences} (meeting_id, student_id, phone, source, note, created_at)
            SELECT ?1, s.id, NULL, 'web', ?3, ?4 FROM ${t.students} s JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ?1
            WHERE s.id = ?2 AND NOT EXISTS (SELECT 1 FROM ${t.bookings} b WHERE b.meeting_id = ?1 AND b.student_id = s.id)
            ON CONFLICT (meeting_id, student_id) DO NOTHING`).bind(meetingId, p.id, p.note ? `קבוע · ${p.note}` : 'קבוע', getLocalTime()).run();
    }
}

export async function addAbsence(request, env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const b = await readJson(request);
    const st = await env.DB.prepare(`SELECT s.id FROM ${t.students} s JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ? WHERE s.id = ?`).bind(meetingId, int(b.student_id)).first();
    if (!st) throw notFound('התלמיד לא משתתף באסיפה הזו');
    const note = str(b.note, 300) || null;
    await markAbsent(env, ctx.tenant.id, meetingId, st.id, { source: 'web', note: b.permanent ? (note ? `קבוע · ${note}` : 'קבוע') : note });
    if (b.permanent) {
        await savePerm(env, ctx, [...permOf(ctx.tenant).filter(p => p.id !== st.id), { id: st.id, note }]);
        const { results } = await env.DB.prepare(`SELECT id FROM ${t.meetings} WHERE id != ?`).bind(meetingId).all();
        for (const m of results) await applyPermanent(env, ctx.tenant, m.id);
    }
    return { ok: true };
}

export async function removeAbsence(env, ctx, meetingId, studentId) {
    requireTenant(ctx);
    await env.DB.prepare(`DELETE FROM ${tables(ctx.tenant.id).absences} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, studentId).run();
    // ביטול של קבוע — מוציא אותו מהקבועים (באסיפות האחרות הדיווח נשאר עד שמבטלים גם שם)
    const perm = permOf(ctx.tenant);
    if (perm.some(p => p.id === studentId)) await savePerm(env, ctx, perm.filter(p => p.id !== studentId));
    return { ok: true };
}

export async function callLog(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const { results } = await env.DB.prepare(`SELECT l.*, s.first_name, s.last_name FROM ${t.calls} l LEFT JOIN ${t.students} s ON s.id = l.student_id
        ORDER BY l.id DESC LIMIT 300`).all();
    return results;
}

export { int, badRequest, getLocalTime };

// ---------- שליטה תוך כדי תנועה (מנהל) ----------
const toMin = s => (/^\d{1,2}:\d{2}$/.test(String(s || '')) ? +s.split(':')[0] * 60 + +s.split(':')[1] : null);

async function setupFor(env, ctx, meetingId, classId) {
    requireTenant(ctx);
    const setup = await classSetup(env, ctx.tenant.id, meetingId, classId);
    if (!setup) throw notFound('הכיתה אינה משתתפת באסיפה');
    return setup;
}

// POST /meetings/:id/blocks { class_id, time }   ·   DELETE /meetings/:id/blocks { class_id, time }
export async function addBlock(request, env, ctx, meetingId) {
    const b = await readJson(request);
    const setup = await setupFor(env, ctx, meetingId, int(b.class_id));
    const m = toMin(b.time);
    if (m === null) throw badRequest('שעה לא תקינה');
    await blockSlot(env, ctx.tenant.id, meetingId, setup, m);
    return { blocked: true };
}
export async function removeBlock(request, env, ctx, meetingId) {
    const b = await readJson(request);
    requireTenant(ctx);
    const m = toMin(b.time);
    if (m === null) throw badRequest('שעה לא תקינה');
    await unblockSlot(env, ctx.tenant.id, meetingId, int(b.class_id), m);
    return { unblocked: true };
}

// GET /meetings/:id/free?student_id=&duration=   — שעות פנויות לקביעה ע"י מנהל (כל שעות הכיתה, לא רק הזמן הפתוח)
export async function freeTimes(env, ctx, meetingId, url) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const st = await env.DB.prepare(`SELECT * FROM ${t.students} WHERE id = ?`).bind(int(url.searchParams.get('student_id'))).first();
    if (!st) throw notFound('התלמיד לא נמצא');
    const setup = await setupFor(env, ctx, meetingId, st.class_id);
    const duration = int(url.searchParams.get('duration')) || setup.durations[0];
    const busy = await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, st.id), st.id);
    const starts = await availableStarts(env, ctx.tenant.id, meetingId, setup, duration, st.id, busy, undefined, hardEnd(setup));
    const meeting = await env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first();
    return { durations: setup.durations, duration, starts: starts.map(hhmm), open_until: hhmm(await windowEnd(env, ctx.tenant.id, meeting, setup)) };
}

// POST /meetings/:id/bookings { student_id, time, duration }  — קביעה/הזזה ע"י מנהל
export async function adminBook(request, env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const b = await readJson(request);
    const st = await env.DB.prepare(`SELECT * FROM ${t.students} WHERE id = ?`).bind(int(b.student_id)).first();
    if (!st) throw notFound('התלמיד לא נמצא');
    const setup = await setupFor(env, ctx, meetingId, st.class_id);
    const start = toMin(b.time);
    if (start === null) throw badRequest('שעה לא תקינה');
    const busy = await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, st.id), st.id);
    await book(env, ctx.tenant.id, { meetingId, setup, studentId: st.id, start, duration: int(b.duration) || setup.durations[0], source: 'web', busy, limit: hardEnd(setup) });
    return { booked: true };
}
