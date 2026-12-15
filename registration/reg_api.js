// ============================================================
//  registration/reg_api.js — ה-API של ממשק הרישום (/asifa/registration/)
//  GET    /registration                     כל הרישומים (עם תאריך עברי מפורמט ומסלול)
//  POST   /registration                     הוספה ידנית
//  PUT    /registration/:id                 עריכה
//  DELETE /registration/:id                 מחיקה (משחררת את הת"ז לרישום חוזר)
//  GET    /registration/parents             רשימת הטלפונים המורשים
//  POST   /registration/parents             { phone, name, notes }
//  POST   /registration/parents/import      { rows: [{ phone, name, notes }], replace }
//  POST   /registration/parents/delete      { ids: [...] }
//  PUT    /registration/parents/:id · DELETE /registration/parents/:id
//  GET    /registration/calls               יומן שיחות הרישום
// ============================================================
import { readJson, str, badRequest, notFound, conflict } from '../http.js';
import { requireTenant } from '../auth.js';
import { getLocalTime } from '../time.js';
import { tables } from '../tenant_schema.js';
import { normalizePhone } from '../students.js';
import { regSettings } from './reg_settings.js';
import { insertRegistration, idTaken, REG_FIELDS } from './reg_db.js';
import { trackLabel } from './reg_mail.js';
import { formatHebDate, formatGreg, hebrewOf, validIsraeliId, normalizeId, validMonth, maxDay, isLeapYear, parseHebYear } from './reg_hebrew.js';

const validPhone = p => /^0\d{8,9}$/.test(p);

function describe(row, s) {
    const heb = formatHebDate(row.heb_day, row.heb_month, row.heb_year);
    // בדיקת התאמה בין התאריך העברי ללועזי (רק להצגת אזהרה — לא חוסם)
    let mismatch = false;
    if (heb && row.greg_date) {
        const h = hebrewOf(row.greg_date);
        mismatch = !!h && !(h.day === row.heb_day && h.year === row.heb_year && (h.month === row.heb_month || (h.month === 6 && row.heb_month === 62) || (h.month === 62 && row.heb_month === 6)));
    }
    return { ...row, needed: row.status !== 'not_needed', track_label: trackLabel(row, s), heb_text: heb, greg_text: formatGreg(row.greg_date), mismatch };
}

export async function listRegistrations(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const s = regSettings(ctx.tenant);
    const { results } = await env.DB.prepare(`SELECT * FROM ${t.registrations} ORDER BY created_at DESC, id DESC`).all();
    return { rows: results.map(r => describe(r, s)), tracks: s.tracks };
}

// בדיקה וניקוי של גוף בקשה מהממשק
async function clean(env, ctx, body, exceptId = 0) {
    const status = body.status === 'not_needed' ? 'not_needed' : 'registered';
    const phone = normalizePhone(body.phone);
    if (phone && !validPhone(phone)) throw badRequest('מספר הטלפון אינו תקין');
    const out = { status, phone: phone || null, parent_name: str(body.parent_name, 80) || null, notes: str(body.notes, 500) || null };
    if (status === 'not_needed') return { ...out, track: null, track_year: null, id_number: null, heb_year: null, heb_month: null, heb_day: null, greg_date: null, child_name: null };

    const s = regSettings(ctx.tenant);
    const track = body.track === 'gan' ? 'gan' : body.track === 'pre' ? 'pre' : null;
    if (!track) throw badRequest('יש לבחור מסלול');
    let idNumber = String(body.id_number || '').replace(/\D/g, '');
    if (idNumber) {
        if (!validIsraeliId(idNumber)) throw badRequest('מספר הזהות אינו תקין (ספרת ביקורת)');
        idNumber = normalizeId(idNumber);
        if (s.block_dup_id && await idTaken(env, ctx.tenant.id, idNumber, exceptId)) throw conflict('מספר הזהות כבר רשום במערכת', 'dup_id');
    }
    const year = body.heb_year ? parseHebYear(body.heb_year) : null;
    const month = parseInt(body.heb_month, 10) || null;
    const day = parseInt(body.heb_day, 10) || null;
    if (body.heb_year && !year) throw badRequest('שנת הלידה העברית אינה תקינה');
    if (year && month) {
        const conf = s.birth_years.find(b => b.year === year);
        const leap = conf ? !!conf.leap : isLeapYear(year);
        if (!validMonth(month, leap)) throw badRequest(leap ? 'בשנה מעוברת יש לבחור אדר א\' או אדר ב\'' : 'בשנה רגילה אין אדר א\' / ב\'');
    }
    if (day && (day < 1 || day > (month ? maxDay(month) : 30))) throw badRequest('היום בחודש אינו תקין');
    const greg = str(body.greg_date, 10);
    if (greg && (!/^\d{4}-\d{2}-\d{2}$/.test(greg) || isNaN(Date.parse(greg)))) throw badRequest('התאריך הלועזי אינו תקין');
    return {
        ...out, track, track_year: str(body.track_year, 20) || s.tracks[track].year || null,   // ריק = לפי המסלול בהגדרות
        id_number: idNumber || null, heb_year: year, heb_month: month, heb_day: day, greg_date: greg || null,
        child_name: str(body.child_name, 120) || null
    };
}

export async function createRegistration(request, env, ctx) {
    requireTenant(ctx);
    const data = await clean(env, ctx, await readJson(request));
    const id = await insertRegistration(env, ctx.tenant.id, { ...data, source: 'admin' });
    const t = tables(ctx.tenant.id);
    return describe(await env.DB.prepare(`SELECT * FROM ${t.registrations} WHERE id = ?`).bind(id).first(), regSettings(ctx.tenant));
}

export async function updateRegistration(request, env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const cur = await env.DB.prepare(`SELECT * FROM ${t.registrations} WHERE id = ?`).bind(id).first();
    if (!cur) throw notFound('הרישום לא נמצא');
    const body = await readJson(request);
    const data = await clean(env, ctx, { ...cur, ...body }, id);
    const keys = REG_FIELDS.filter(k => data[k] !== undefined);
    await env.DB.prepare(`UPDATE ${t.registrations} SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .bind(...keys.map(k => data[k]), getLocalTime(), id).run();
    return describe(await env.DB.prepare(`SELECT * FROM ${t.registrations} WHERE id = ?`).bind(id).first(), regSettings(ctx.tenant));
}

export async function deleteRegistration(env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const r = await env.DB.prepare(`DELETE FROM ${t.registrations} WHERE id = ?`).bind(id).run();
    if (!r.meta.changes) throw notFound('הרישום לא נמצא');
    return { deleted: id };
}

// ---------- רשימת המורשים ----------
export async function listParents(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const { results } = await env.DB.prepare(`SELECT p.*, (SELECT COUNT(*) FROM ${t.registrations} r WHERE r.phone = p.phone) reg_count
        FROM ${t.regParents} p ORDER BY p.name, p.phone`).all();
    return results;
}

function cleanParent(body) {
    const phone = normalizePhone(body.phone);
    if (!validPhone(phone)) throw badRequest(`מספר טלפון לא תקין: ${body.phone ?? ''}`, 'bad_phone');
    return { phone, name: str(body.name, 80) || null, notes: str(body.notes, 300) || null };
}

export async function createParent(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const p = cleanParent(await readJson(request));
    if (await env.DB.prepare(`SELECT id FROM ${t.regParents} WHERE phone = ?`).bind(p.phone).first()) throw conflict('המספר כבר נמצא ברשימה');
    const r = await env.DB.prepare(`INSERT INTO ${t.regParents} (phone, name, notes, created_at) VALUES (?, ?, ?, ?)`).bind(p.phone, p.name, p.notes, getLocalTime()).run();
    return { id: r.meta.last_row_id, ...p };
}

export async function updateParent(request, env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const p = cleanParent(await readJson(request));
    if (await env.DB.prepare(`SELECT id FROM ${t.regParents} WHERE phone = ? AND id != ?`).bind(p.phone, id).first()) throw conflict('המספר כבר נמצא ברשימה');
    const r = await env.DB.prepare(`UPDATE ${t.regParents} SET phone = ?, name = ?, notes = ? WHERE id = ?`).bind(p.phone, p.name, p.notes, id).run();
    if (!r.meta.changes) throw notFound();
    return { id, ...p };
}

export async function deleteParent(env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    await env.DB.prepare(`DELETE FROM ${t.regParents} WHERE id = ?`).bind(id).run();
    return { deleted: id };
}

export async function deleteParents(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const body = await readJson(request);
    if (body.all) {
        await env.DB.prepare(`DELETE FROM ${t.regParents}`).run();
        return { deleted: 'all' };
    }
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 5000);
    if (ids.length) await env.DB.batch(ids.map(id => env.DB.prepare(`DELETE FROM ${t.regParents} WHERE id = ?`).bind(id)));
    return { deleted: ids.length };
}

// ייבוא מאקסל: מספר קיים -> השם וההערה מתעדכנים. replace = מחיקת הרשימה הקודמת לפני הייבוא
export async function importParents(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const body = await readJson(request);
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 10000) : [];
    if (!rows.length) throw badRequest('לא נמצאו שורות לייבוא');
    const now = getLocalTime();
    const out = { added: 0, updated: 0, errors: [] };
    const seen = new Map();
    rows.forEach((row, i) => {
        // תא יכול להכיל כמה מספרים (אב / אם) — מופרדים בפסיק / רווח / קו נטוי
        const phones = String(row.phone ?? '').split(/[,;/|\n]+|\s{2,}/).map(x => x.trim()).filter(Boolean);
        if (!phones.length) return out.errors.push({ row: i + 1, message: 'חסר מספר טלפון' });
        for (const ph of phones) {
            try {
                const p = cleanParent({ ...row, phone: ph });
                seen.set(p.phone, p);
            } catch (e) {
                out.errors.push({ row: i + 1, message: e.message });
            }
        }
    });
    const existing = new Set((await env.DB.prepare(`SELECT phone FROM ${t.regParents}`).all()).results.map(r => r.phone));
    const stmts = body.replace ? [env.DB.prepare(`DELETE FROM ${t.regParents}`)] : [];
    for (const p of seen.values()) {
        if (existing.has(p.phone) && !body.replace) out.updated++; else out.added++;
        stmts.push(env.DB.prepare(`INSERT INTO ${t.regParents} (phone, name, notes, created_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(phone) DO UPDATE SET name = COALESCE(excluded.name, name), notes = COALESCE(excluded.notes, notes)`).bind(p.phone, p.name, p.notes, now));
    }
    for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
    return out;
}

// ---------- יומן שיחות הרישום ----------
export async function regCalls(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const { results } = await env.DB.prepare(`SELECT phone, call_id, action, details, created_at FROM ${t.calls} WHERE action LIKE 'reg_%' ORDER BY id DESC LIMIT 300`).all();
    return results;
}
