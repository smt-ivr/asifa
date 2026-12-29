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
import { cancelBooking, classSetup, windowEnd, availableStarts, book, blockSlot, unblockSlot, familyOf, familyBusy, hardEnd, markAbsent, refineStarts, takenSlots } from './bookings.js';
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
    const { results } = await env.DB.prepare(`SELECT s.id student_id, s.first_name, s.last_name, s.father_name, c.id class_id, c.name class_name, c.teacher_name,
            b.start_min, b.duration, b.source, b.phone booked_phone, b.updated_at booked_at,
            a.id absence_id, a.handled, a.phone absence_phone, a.created_at absent_at, a.note absence_note, a.source absence_source,
            (SELECT group_concat(phone, ',') FROM ${t.phones} p WHERE p.student_id = s.id) phones
        FROM ${t.meetingClasses} mc JOIN ${t.classes} c ON c.id = mc.class_id
        JOIN ${t.students} s ON s.class_id = c.id
        LEFT JOIN ${t.bookings} b ON b.meeting_id = mc.meeting_id AND b.student_id = s.id
        LEFT JOIN ${t.absences} a ON a.meeting_id = mc.meeting_id AND a.student_id = s.id
        WHERE mc.meeting_id = ? ORDER BY c.sort_order, c.name, COALESCE(b.start_min, 99999), s.last_name, s.first_name`).bind(meetingId).all();
    const rows = results.map(r => ({ ...r, phones: r.phones ? r.phones.split(',') : [], handled: !!r.handled,
        status: r.start_min !== null ? 'booked' : r.absence_id ? 'absent' : 'missing',
        time: r.start_min !== null ? hhmm(r.start_min) : null, end_time: r.start_min !== null ? hhmm(r.start_min + r.duration) : null }));
    const totals = { students: rows.length, booked: rows.filter(r => r.status === 'booked').length, absent: rows.filter(r => r.status === 'absent').length };
    totals.missing = totals.students - totals.booked - totals.absent;
    // לכל כיתה: שעות, הזמן הפתוח כרגע (לפי הביקוש) ושעות שנחסמו ע"י מנהל
    const [meeting, { results: mcs }, { results: blocked }] = await Promise.all([
        env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first(),
        env.DB.prepare(`SELECT class_id FROM ${t.meetingClasses} WHERE meeting_id = ?`).bind(meetingId).all(),
        env.DB.prepare(`SELECT class_id, slot_min FROM ${t.slots} WHERE meeting_id = ? AND booking_id = 0 ORDER BY slot_min`).bind(meetingId).all()]);
    const classes = {};
    // כל הכיתות במקביל (במקום אחת אחרי השנייה) — הטעינה מהירה יותר
    await Promise.all(mcs.map(async ({ class_id }) => {
        const setup = await classSetup(env, ctx.tenant.id, meetingId, class_id);
        const open = await windowEnd(env, ctx.tenant.id, meeting, setup);
        classes[class_id] = { start: hhmm(setup.start), end: hhmm(setup.end), overflow: setup.overflow ? hhmm(setup.overflow) : null, open_until: hhmm(open), step: setup.step, durations: setup.durations,
            blocked: blocked.filter(b => b.class_id === class_id).map(b => hhmm(b.slot_min)) };
    }));
    const ops = await listOps(env, t, meetingId);
    return { rows, totals, classes, capacity_mode: meeting.capacity_mode, phone_status: meeting.phone_status, ops };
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
export async function addAbsence(request, env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const b = await readJson(request);
    const st = await env.DB.prepare(`SELECT s.id FROM ${t.students} s JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ? WHERE s.id = ?`).bind(meetingId, int(b.student_id)).first();
    if (!st) throw notFound('התלמיד לא משתתף באסיפה הזו');
    await markAbsent(env, ctx.tenant.id, meetingId, st.id, { source: 'web', note: str(b.note, 300) || null });
    return { ok: true };
}

export async function removeAbsence(env, ctx, meetingId, studentId) {
    requireTenant(ctx);
    await env.DB.prepare(`DELETE FROM ${tables(ctx.tenant.id).absences} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, studentId).run();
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

// ============================================================
//  שיבוץ אוטומטי למי שלא קבע  ·  הצעה לצופף פגישות (סגירת חורים)
// ============================================================
async function rulesOf(env, t, meetingId) {
    const { results } = await env.DB.prepare(`SELECT student_id, block_from, block_to, before_end FROM ${t.rules} WHERE meeting_id = ?`).bind(meetingId).all();
    const map = new Map();
    for (const r of results) {
        if (!map.has(r.student_id)) map.set(r.student_id, { blocks: [], beforeEnd: 0 });
        const x = map.get(r.student_id);
        if (r.before_end) x.beforeEnd = Math.max(x.beforeEnd, r.before_end);
        else if (toMin(r.block_from) !== null && toMin(r.block_to) !== null) x.blocks.push([toMin(r.block_from), toMin(r.block_to)]);
    }
    return map;
}

// POST /meetings/:id/autofill
//   { class_ids }                 → תכנית בלבד (לא נשמר כלום): לכל מי שלא קבע — השעה המוצעת + שעות אפשריות אחרות
//   { items: [{student_id, time}] } → שמירה של התכנית (אחרי שהמזכיר ראה ושינה), נרשם ביומן לשחזור
export async function autofill(request, env, ctx, meetingId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const b = await readJson(request);
    const meeting = await env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE id = ?`).bind(meetingId).first();
    if (!meeting) throw notFound('האסיפה לא נמצאה');
    if (Array.isArray(b.items)) return autofillApply(env, ctx, t, meetingId, b.items);
    const only = Array.isArray(b.class_ids) && b.class_ids.length ? new Set(b.class_ids.map(Number)) : null;
    const rules = await rulesOf(env, t, meetingId);
    const { results: kids } = await env.DB.prepare(`SELECT s.id, s.first_name, s.last_name, s.class_id, c.name class_name FROM ${t.students} s
        JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ?1 JOIN ${t.classes} c ON c.id = s.class_id
        WHERE NOT EXISTS (SELECT 1 FROM ${t.bookings} x WHERE x.meeting_id = ?1 AND x.student_id = s.id)
          AND NOT EXISTS (SELECT 1 FROM ${t.absences} a WHERE a.meeting_id = ?1 AND a.student_id = s.id)
        ORDER BY c.sort_order, c.name, s.last_name, s.first_name`).bind(meetingId).all();
    // מי שיש לו הגבלה — קודם, כדי שיקבל שעה טובה
    const list = kids.filter(k => !only || only.has(k.class_id)).sort((a, z) => (rules.has(z.id) ? 1 : 0) - (rules.has(a.id) ? 1 : 0));
    const setups = new Map(), taken = new Map(), planned = new Map(), plan = [], failed = [];
    for (const k of list) {
        if (!setups.has(k.class_id)) {
            setups.set(k.class_id, await classSetup(env, ctx.tenant.id, meetingId, k.class_id));
            taken.set(k.class_id, await takenSlots(env, ctx.tenant.id, meetingId, k.class_id));
        }
        const setup = setups.get(k.class_id), tk = taken.get(k.class_id);
        const rule = rules.get(k.id) || { blocks: [], beforeEnd: 0 };
        const duration = setup.durations[0];
        const fam = await familyOf(env, ctx.tenant.id, k.id);
        // מה שכבר תוכנן בסימולציה: שעות בכיתה הזו + שעות של האחים
        const sim = [...planned.entries()].filter(([id, p]) => p.class_id === k.class_id || fam.includes(id)).map(([, p]) => [p.start, p.start + p.duration]);
        const busy = [...await familyBusy(env, ctx.tenant.id, meetingId, fam, k.id), ...rule.blocks, ...sim];
        let limit = await windowEnd(env, ctx.tenant.id, meeting, setup);
        let starts = await availableStarts(env, ctx.tenant.id, meetingId, setup, duration, k.id, busy, null, limit);
        if (!starts.length) { limit = hardEnd(setup); starts = await availableStarts(env, ctx.tenant.id, meetingId, setup, duration, k.id, busy, null, limit); }
        const all = await availableStarts(env, ctx.tenant.id, meetingId, setup, duration, k.id, busy, null, hardEnd(setup));
        starts = refineStarts(starts, { setup, duration, limit, beforeEnd: rule.beforeEnd, noGaps: true, taken: tk });
        const name = `${k.first_name} ${k.last_name}`;
        if (!starts.length) { failed.push({ name, class_name: k.class_name }); continue; }
        const s0 = starts[0];
        planned.set(k.id, { class_id: k.class_id, start: s0, duration });
        for (let x = s0; x < s0 + duration; x += setup.step) tk.add(x);
        plan.push({ student_id: k.id, name, class_id: k.class_id, class_name: k.class_name, time: hhmm(s0), duration, note: rule.beforeEnd ? `לא ב־${rule.beforeEnd} הדקות האחרונות` : '', options: all.map(hhmm) });
    }
    return { plan, failed };
}

async function autofillApply(env, ctx, t, meetingId, items) {
    const done = [], failed = [];
    for (const it of items.slice(0, 500)) {
        const st = await env.DB.prepare(`SELECT s.id, s.first_name, s.last_name, s.class_id, c.name class_name FROM ${t.students} s JOIN ${t.classes} c ON c.id = s.class_id WHERE s.id = ?`).bind(int(it.student_id)).first();
        if (!st) continue;
        const name = `${st.first_name} ${st.last_name}`;
        if (await env.DB.prepare(`SELECT 1 FROM ${t.bookings} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, st.id).first()) { failed.push({ name, class_name: st.class_name, why: 'כבר קבע בינתיים' }); continue; }
        const setup = await classSetup(env, ctx.tenant.id, meetingId, st.class_id);
        const start = toMin(it.time);
        const duration = setup.durations.includes(int(it.duration)) ? int(it.duration) : setup.durations[0];
        const busy = await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, st.id), st.id);
        try {
            await book(env, ctx.tenant.id, { meetingId, setup, studentId: st.id, start, duration, source: 'auto', busy, limit: hardEnd(setup) });
            done.push({ student_id: st.id, name, class_name: st.class_name, time: hhmm(start), before: null, after: { start, duration, source: 'auto' } });
        } catch (e) { failed.push({ name, class_name: st.class_name, why: `${it.time} תפוסה` }); }
    }
    if (done.length) await recordOp(env, t, ctx, meetingId, 'autofill', `שיבוץ אוטומטי — ${done.length} תלמידים`, done);
    return { done, failed };
}

// תכנית צופף לכיתה: פגישות מהסוף עוברות לחורים שלפניהן (רק מי שאין לו הגבלה, בלי חפיפה עם אחים)
async function compactPlan(env, ctx, meetingId, classId) {
    const t = tables(ctx.tenant.id);
    const setup = await setupFor(env, ctx, meetingId, classId);
    const rules = await rulesOf(env, t, meetingId);
    const { results } = await env.DB.prepare(`SELECT b.student_id, b.start_min, b.duration, s.first_name, s.last_name FROM ${t.bookings} b JOIN ${t.students} s ON s.id = b.student_id
        WHERE b.meeting_id = ? AND b.class_id = ? ORDER BY b.start_min`).bind(meetingId, classId).all();
    const { results: blocked } = await env.DB.prepare(`SELECT slot_min FROM ${t.slots} WHERE meeting_id = ? AND class_id = ? AND booking_id = 0`).bind(meetingId, classId).all();
    const bks = results.map(r => ({ ...r, from: r.start_min }));
    const fixed = new Set(blocked.map(r => r.slot_min));
    const busyOf = new Map();
    for (const x of bks) busyOf.set(x.student_id, await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, x.student_id), x.student_id));
    const occupied = () => { const s = new Set(fixed); for (const x of bks) for (let m = x.start_min; m < x.start_min + x.duration; m += setup.step) s.add(m); return s; };
    const endOf = () => Math.max(setup.start, ...bks.map(x => x.start_min + x.duration));
    const oldEnd = endOf();
    for (let guard = 0; guard < 200; guard++) {
        const occ = occupied(), end = endOf();
        let moved = false;
        for (let h = setup.start; h < end && !moved; h += setup.step) {
            if (occ.has(h)) continue;
            let len = 0;
            while (h + len < end && !occ.has(h + len)) len += setup.step;
            // מועמד: הפגישה המאוחרת ביותר שנכנסת לחור
            const cands = bks.filter(x => x.start_min > h && x.duration <= len && !rules.has(x.student_id)).sort((a, z) => z.start_min - a.start_min);
            for (const x of cands) {
                const fam = busyOf.get(x.student_id) || [];
                if (fam.some(([a, z]) => h < z && h + x.duration > a)) continue;
                x.start_min = h;
                moved = true;
                break;
            }
            h += len - setup.step;
        }
        if (!moved) break;
    }
    const moves = bks.filter(x => x.start_min !== x.from).map(x => ({ student_id: x.student_id, name: `${x.first_name} ${x.last_name}`, from: hhmm(x.from), to: hhmm(x.start_min), to_min: x.start_min, duration: x.duration }));
    return { setup, moves, old_end: hhmm(oldEnd), new_end: hhmm(endOf()) };
}

export async function getCompact(env, ctx, meetingId, url) {
    const { moves, old_end, new_end } = await compactPlan(env, ctx, meetingId, int(url.searchParams.get('class_id')));
    return { moves: moves.map(({ to_min, ...m }) => m), old_end, new_end };
}

// ביצוע: לפי הסדר שבתכנית (כל יעד כבר פנוי כשמגיעים אליו)
export async function applyCompact(request, env, ctx, meetingId) {
    const b = await readJson(request);
    const { setup, moves } = await compactPlan(env, ctx, meetingId, int(b.class_id));
    const t = tables(ctx.tenant.id);
    const order = [...moves].sort((a, z) => a.to_min - z.to_min);
    const cls = await env.DB.prepare(`SELECT name FROM ${t.classes} WHERE id = ?`).bind(setup.class_id).first();
    const done = [];
    for (const m of order) {
        const cur = await env.DB.prepare(`SELECT start_min, duration, source FROM ${t.bookings} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, m.student_id).first();
        if (!cur) continue;
        const busy = await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, m.student_id), m.student_id);
        try {
            await book(env, ctx.tenant.id, { meetingId, setup, studentId: m.student_id, start: m.to_min, duration: m.duration, source: cur.source || 'web', busy, limit: hardEnd(setup) });
            done.push({ student_id: m.student_id, name: m.name, class_name: cls ? cls.name : '', before: { start: cur.start_min, duration: cur.duration, source: cur.source }, after: { start: m.to_min, duration: m.duration, source: cur.source } });
        } catch (e) { /* נתפס בינתיים — מדלגים */ }
    }
    if (done.length) await recordOp(env, t, ctx, meetingId, 'compact', `צופף ${cls ? cls.name : ''} — ${done.length} הזזות`, done);
    return { moved: done.length, planned: moves.length };
}

// ============================================================
//  יומן פעולות אוטומטיות + שחזור
// ============================================================
const byName = ctx => (ctx.user && (ctx.user.name || ctx.user.username)) || 'מזכירות';

async function recordOp(env, t, ctx, meetingId, kind, title, items) {
    await env.DB.prepare(`INSERT INTO ${t.ops} (meeting_id, kind, title, items, by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(meetingId, kind, title, JSON.stringify(items), byName(ctx), getLocalTime()).run();
}

async function listOps(env, t, meetingId) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${t.ops} WHERE meeting_id = ? ORDER BY id DESC LIMIT 30`).bind(meetingId).all();
    const fmt = x => x ? { time: hhmm(x.start), end: hhmm(x.start + x.duration) } : null;
    return results.map(o => ({ id: o.id, kind: o.kind, title: o.title, by: o.by_name, at: o.created_at, undone_at: o.undone_at, undone_by: o.undone_by, undo_note: o.undo_note,
        items: JSON.parse(o.items).map(i => ({ name: i.name, class_name: i.class_name, before: fmt(i.before), after: fmt(i.after) })) }));
}

// POST /meetings/:id/ops/:opId/undo — מחזיר כל תלמיד למצב שלפני, רק אם הפגישה שלו לא השתנתה מאז
export async function undoOp(env, ctx, meetingId, opId) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const op = await env.DB.prepare(`SELECT * FROM ${t.ops} WHERE id = ? AND meeting_id = ?`).bind(opId, meetingId).first();
    if (!op) throw notFound('הפעולה לא נמצאה');
    if (op.undone_at) throw badRequest('הפעולה כבר שוחזרה');
    const items = JSON.parse(op.items);
    let restored = 0;
    const skipped = [];
    // בסדר הפוך — כדי שהשעות הקודמות יתפנו לפני שמחזירים אליהן
    for (const i of [...items].reverse()) {
        const cur = await env.DB.prepare(`SELECT start_min, duration FROM ${t.bookings} WHERE meeting_id = ? AND student_id = ?`).bind(meetingId, i.student_id).first();
        if (!cur || cur.start_min !== i.after.start || cur.duration !== i.after.duration) { skipped.push(`${i.name} — הפגישה שונתה מאז`); continue; }
        if (!i.before) { await cancelBooking(env, ctx.tenant.id, meetingId, i.student_id); restored++; continue; }
        const st = await env.DB.prepare(`SELECT class_id FROM ${t.students} WHERE id = ?`).bind(i.student_id).first();
        const setup = await classSetup(env, ctx.tenant.id, meetingId, st.class_id);
        const busy = await familyBusy(env, ctx.tenant.id, meetingId, await familyOf(env, ctx.tenant.id, i.student_id), i.student_id);
        try {
            await book(env, ctx.tenant.id, { meetingId, setup, studentId: i.student_id, start: i.before.start, duration: i.before.duration, source: i.before.source || 'web', busy, limit: hardEnd(setup) });
            restored++;
        } catch (e) { skipped.push(`${i.name} — השעה הקודמת כבר תפוסה`); }
    }
    await env.DB.prepare(`UPDATE ${t.ops} SET undone_at = ?, undone_by = ?, undo_note = ? WHERE id = ?`)
        .bind(getLocalTime(), byName(ctx), skipped.length ? skipped.join(' · ') : null, opId).run();
    return { restored, skipped };
}
