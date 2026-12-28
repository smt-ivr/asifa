// ============================================================
//  tzintuk.js — צינתוק להורים מתוך האסיפה (דרך החיבור של המוסד לימות)
//  רשימת הטלפונים לפי מצב ההרשמה באסיפה, סינון, החרגות קבועות, ובחירת זיהוי חובה.
//
//  GET  /tzintuk?meeting_id=      משפחות (טלפון + ילדים ומצבם), זיהויים מאושרים, החרגות
//  PUT  /tzintuk/exclude          { phones: [...] }  — מספרים שלא יקבלו צינתוק אף פעם
//  POST /tzintuk/send             { meeting_id, phones: [...], caller }
// ============================================================
import { ApiError, badRequest, readJson, int } from './http.js';
import { requireTenant } from './auth.js';
import { tables } from './tenant_schema.js';
import { phoneSettings } from './phone.js';
import { tenantToken, connStatus } from './yemot_conn.js';
import { getLocalTime } from './time.js';

const YM = 'https://www.call2all.co.il/ym/api/';
// סוג המספר לפי מה שמעודכן: תווית (אב / אם / בית), אחרת קווי = בית, נייד בלי תווית = אב
export function phoneType(phone, label) {
    const l = String(label || '');
    if (/אם|אמא/.test(l)) return 'mother';
    if (/אב|אבא/.test(l)) return 'father';
    if (/בית/.test(l)) return 'home';
    return /^05/.test(String(phone)) ? 'father' : 'home';
}
const localNum = n => { n = String(n || '').replace(/\D/g, ''); return n.startsWith('972') ? '0' + n.slice(3) : n; };

async function ym(token, method, params) {
    let d;
    try { d = await (await fetch(YM + method, { method: 'POST', body: new URLSearchParams({ token, ...params }) })).json(); }
    catch (e) { throw new ApiError(502, 'yemot_down', 'אין חיבור לשרת של ימות המשיח, נסו שוב'); }
    if (!d || d.responseStatus !== 'OK') throw new ApiError(502, 'yemot_error', `ימות המשיח: ${(d && d.message) || 'שגיאה'}`);
    return d;
}

function needConn(ctx) {
    requireTenant(ctx);
    const token = tenantToken(ctx.tenant);
    if (!token) throw new ApiError(409, 'no_conn', 'המוסד עדיין לא מחובר למערכת ימות — חברו בהגדרות הטלפון');
    return token;
}

async function saveSettings(env, ctx, patch) {
    const s = { ...phoneSettings(ctx.tenant), ...patch };
    await env.DB.prepare('UPDATE tenants SET phone_settings = ? WHERE id = ?').bind(JSON.stringify(s), ctx.tenant.id).run();
    ctx.tenant = { ...ctx.tenant, phone_settings: JSON.stringify(s) };
}

export async function getTzintuk(env, ctx, url) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const s = phoneSettings(ctx.tenant);
    const { results: meetings } = await env.DB.prepare(`SELECT id, name, meeting_date, phone_status FROM ${t.meetings} ORDER BY id DESC`).all();
    const meetingId = int(url.searchParams.get('meeting_id')) || (meetings.find(m => m.phone_status === 'open') || meetings[0] || {}).id;
    let families = [], classes = [];
    if (meetingId) {
        const { results } = await env.DB.prepare(`SELECT p.phone, p.label, s.id, s.first_name, s.last_name, c.id class_id, c.name class_name,
                CASE WHEN b.id IS NOT NULL THEN 'booked' WHEN a.student_id IS NOT NULL THEN 'absent' ELSE 'none' END st
            FROM ${t.students} s JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ?1
            JOIN ${t.classes} c ON c.id = s.class_id JOIN ${t.phones} p ON p.student_id = s.id
            LEFT JOIN ${t.bookings} b ON b.meeting_id = ?1 AND b.student_id = s.id
            LEFT JOIN ${t.absences} a ON a.meeting_id = ?1 AND a.student_id = s.id
            ORDER BY p.phone, c.sort_order, s.first_name`).bind(meetingId).all();
        const map = new Map();
        for (const r of results) {
            if (!map.has(r.phone)) map.set(r.phone, { phone: r.phone, type: phoneType(r.phone, r.label), kids: [] });
            else if (r.label && phoneType(r.phone, r.label) !== 'father') map.get(r.phone).type = phoneType(r.phone, r.label);
            map.get(r.phone).kids.push({ id: r.id, name: `${r.first_name} ${r.last_name}`, class_id: r.class_id, class_name: r.class_name, st: r.st });
        }
        families = [...map.values()];
        const { results: cl } = await env.DB.prepare(`SELECT c.id, c.name, c.teacher_name FROM ${t.meetingClasses} mc JOIN ${t.classes} c ON c.id = mc.class_id
            WHERE mc.meeting_id = ? ORDER BY c.sort_order, c.name`).bind(meetingId).all();
        classes = cl;
    }
    // זיהויים מאושרים במערכת של המוסד
    let callers = { main: '', list: [], error: null };
    const token = tenantToken(ctx.tenant);
    if (token) {
        try {
            const c = (await ym(token, 'GetApprovedCallerIDs', {})).call || {};
            const seen = new Set();
            callers.main = localNum(c.mainDid);
            if (callers.main) { seen.add(callers.main); callers.list.push({ n: callers.main, label: 'המספר הראשי' }); }
            const add = (n, label) => { n = localNum(n); if (n && !seen.has(n)) { seen.add(n); callers.list.push({ n, label }); } };
            (c.secondaryDids || []).forEach(n => add(n, 'מספר משני'));
            (c.callerIds || []).forEach(n => add(n, 'זיהוי מאושר'));
        } catch (e) { callers.error = e.message; }
    }
    return { conn: connStatus(ctx.tenant), meetings, meeting_id: meetingId || null, families, classes, callers,
        last_caller: s.tz_caller || '', locked_caller: s.tz_caller_locked || '', exclude: s.tz_exclude || [], history: (s.tz_history || []).slice(0, 10) };
}

export async function setExclude(request, env, ctx) {
    requireTenant(ctx);
    const b = await readJson(request);
    const phones = [...new Set((Array.isArray(b.phones) ? b.phones : []).map(p => String(p).replace(/\D/g, '')).filter(p => p.length >= 9))].slice(0, 2000);
    await saveSettings(env, ctx, { tz_exclude: phones });
    return { exclude: phones };
}

export async function sendTzintuk(request, env, ctx) {
    const token = needConn(ctx);
    const b = await readJson(request);
    const s = phoneSettings(ctx.tenant);
    const caller = s.tz_caller_locked || String(b.caller || '').replace(/\D/g, '');   // זיהוי נעול בהגדרות גובר
    if (!caller) throw badRequest('יש לבחור מאיזה זיהוי לשלוח את הצינתוק');
    const excl = new Set(s.tz_exclude || []);
    const phones = [...new Set((Array.isArray(b.phones) ? b.phones : []).map(p => String(p).replace(/\D/g, '')).filter(p => p.length >= 9 && !excl.has(p)))];
    if (!phones.length) throw badRequest('לא נבחרו מספרים');
    if (phones.length > 3000) throw badRequest('אפשר לשלוח לעד 3000 מספרים בבת אחת');
    const r = await ym(token, 'RunTzintuk', { phones: phones.join(':'), callerId: caller });
    const entry = { at: getLocalTime(), count: phones.length, caller, meeting_id: int(b.meeting_id) || null, calls: +r.callsCount || phones.length, note: String(b.note || '').slice(0, 60) };
    await saveSettings(env, ctx, { tz_caller: caller, tz_history: [entry, ...(s.tz_history || [])].slice(0, 20) });
    const errors = r.errors && typeof r.errors === 'object' ? Object.keys(r.errors).length : 0;
    return { sent: phones.length, calls: +r.callsCount || 0, errors, bill: r.bill ?? null, caller };
}
