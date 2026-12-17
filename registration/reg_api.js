// ============================================================
//  registration/reg_api.js — ה-API של ממשק הרישום (/asifa/registration/)
//  GET    /registration                     כל הרישומים (עם תאריך עברי מפורמט ומסלול)
//  POST   /registration                     הוספה ידנית
//  PUT    /registration/:id                 עריכה
//  DELETE /registration/:id                 מחיקה (משחררת את הת"ז לרישום חוזר)
//  GET    /registration/parents             המשפחות המורשות, לכל אחת כמה טלפונים
//  POST   /registration/parents             { name, notes, phones: [{ phone, label }] }
//  POST   /registration/parents/import      { rows: [{ name, notes, phones }], replace, area_code }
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

// ---------- המשפחות המורשות (לכל משפחה כמה טלפונים) ----------
// משפחה: { id, name, notes, phones: [{ phone, label }], reg_count }
export async function listParents(env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const [fams, phones, regs] = await Promise.all([
        env.DB.prepare(`SELECT id, name, notes, created_at FROM ${t.regFamilies} ORDER BY name, id`).all(),
        env.DB.prepare(`SELECT phone, notes label, family_id FROM ${t.regParents} ORDER BY id`).all(),
        env.DB.prepare(`SELECT phone, COUNT(*) n FROM ${t.registrations} GROUP BY phone`).all()
    ]);
    const regBy = new Map(regs.results.map(r => [r.phone, r.n]));
    const byFam = new Map(fams.results.map(f => [f.id, { ...f, phones: [], reg_count: 0 }]));
    for (const ph of phones.results) {
        const f = byFam.get(ph.family_id);
        if (!f) continue;
        f.phones.push({ phone: ph.phone, label: ph.label || '' });
        f.reg_count += regBy.get(ph.phone) || 0;
    }
    return [...byFam.values()];
}

// מספר בן 7 ספרות (קווי בלי קידומת) — מקבל את הקידומת שנבחרה בייבוא
function cleanPhone(v, area = '') {
    let d = String(v ?? '').replace(/\D/g, '');
    if (d.length === 7 && area) d = area.replace(/\D/g, '') + d;
    const phone = normalizePhone(d);
    if (!validPhone(phone)) throw badRequest(`מספר טלפון לא תקין: ${v ?? ''}`, 'bad_phone');
    return phone;
}

// גוף: { name, notes, phones: ["050..."] או [{ phone, label }] }  (או phone: "050..., 052..." למען תאימות)
function cleanFamily(body, area = '') {
    let list = Array.isArray(body.phones) ? body.phones : String(body.phone ?? '').split(/[,;/|\n]+|\s{2,}/);
    list = list.map(x => (x && typeof x === 'object' ? { phone: x.phone, label: x.label } : { phone: x, label: '' })).filter(x => String(x.phone ?? '').trim());
    const phones = [], seen = new Set();
    for (const x of list) {
        const phone = cleanPhone(x.phone, area);
        if (seen.has(phone)) continue;
        seen.add(phone);
        phones.push({ phone, label: str(x.label, 40) || null });
    }
    if (!phones.length) throw badRequest('יש להזין לפחות מספר טלפון אחד', 'bad_phone');
    if (phones.length > 10) throw badRequest('עד 10 מספרים למשפחה');
    return { name: str(body.name, 80) || null, notes: str(body.notes, 300) || null, phones };
}

async function phonesTaken(env, t, phones, exceptFamily = 0) {
    const ph = phones.map(p => p.phone);
    const { results } = await env.DB.prepare(`SELECT p.phone, f.name FROM ${t.regParents} p LEFT JOIN ${t.regFamilies} f ON f.id = p.family_id
        WHERE p.phone IN (${ph.map(() => '?').join(',')}) AND IFNULL(p.family_id, 0) != ?`).bind(...ph, exceptFamily).all();
    if (results.length) throw conflict(`המספר ${results[0].phone} כבר שייך למשפחת ${results[0].name || 'אחרת'}`);
}

const phoneStmts = (env, t, familyId, f, now) => f.phones.map(p => env.DB.prepare(`INSERT INTO ${t.regParents} (phone, name, notes, family_id, created_at) VALUES (?, ?, ?, ?, ?)`)
    .bind(p.phone, f.name, p.label, familyId, now));

export async function createParent(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const f = cleanFamily(await readJson(request));
    await phonesTaken(env, t, f.phones);
    const now = getLocalTime();
    const r = await env.DB.prepare(`INSERT INTO ${t.regFamilies} (name, notes, created_at) VALUES (?, ?, ?)`).bind(f.name, f.notes, now).run();
    const id = r.meta.last_row_id;
    await env.DB.batch(phoneStmts(env, t, id, f, now));
    return { id, ...f };
}

export async function updateParent(request, env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const f = cleanFamily(await readJson(request));
    if (!await env.DB.prepare(`SELECT id FROM ${t.regFamilies} WHERE id = ?`).bind(id).first()) throw notFound('המשפחה לא נמצאה');
    await phonesTaken(env, t, f.phones, id);
    await env.DB.batch([
        env.DB.prepare(`UPDATE ${t.regFamilies} SET name = ?, notes = ? WHERE id = ?`).bind(f.name, f.notes, id),
        env.DB.prepare(`DELETE FROM ${t.regParents} WHERE family_id = ?`).bind(id),
        ...phoneStmts(env, t, id, f, getLocalTime())
    ]);
    return { id, ...f };
}

export async function deleteParent(env, ctx, id) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    await env.DB.batch([
        env.DB.prepare(`DELETE FROM ${t.regParents} WHERE family_id = ?`).bind(id),
        env.DB.prepare(`DELETE FROM ${t.regFamilies} WHERE id = ?`).bind(id)
    ]);
    return { deleted: id };
}

export async function deleteParents(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const body = await readJson(request);
    if (body.all) {
        await env.DB.batch([env.DB.prepare(`DELETE FROM ${t.regParents}`), env.DB.prepare(`DELETE FROM ${t.regFamilies}`)]);
        return { deleted: 'all' };
    }
    const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 5000);
    const stmts = ids.flatMap(id => [env.DB.prepare(`DELETE FROM ${t.regParents} WHERE family_id = ?`).bind(id), env.DB.prepare(`DELETE FROM ${t.regFamilies} WHERE id = ?`).bind(id)]);
    for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
    return { deleted: ids.length };
}

// ייבוא מאקסל: כל שורה = משפחה אחת עם כל הטלפונים שלה.
// { rows: [{ name, notes, phones: [{ phone, label }] }], replace, area_code }
// בלי replace: משפחה שאחד המספרים שלה כבר קיים — מתעדכנת (שם + מספרים חדשים); אחרת נוספת משפחה חדשה
export async function importParents(request, env, ctx) {
    requireTenant(ctx);
    const t = tables(ctx.tenant.id);
    const body = await readJson(request);
    const rows = Array.isArray(body.rows) ? body.rows.slice(0, 10000) : [];
    if (!rows.length) throw badRequest('לא נמצאו שורות לייבוא');
    const area = str(body.area_code, 4).replace(/\D/g, '');
    const now = getLocalTime();
    const out = { added: 0, updated: 0, phones: 0, errors: [] };

    const fams = [], seen = new Set();
    rows.forEach((row, i) => {
        const raw = Array.isArray(row.phones) ? row.phones : String(row.phone ?? '').split(/[,;/|\n]+|\s{2,}/).map(phone => ({ phone }));
        const phones = [];
        for (const x of raw) {
            const v = x && typeof x === 'object' ? x : { phone: x };
            if (!String(v.phone ?? '').replace(/\D/g, '')) continue;
            try {
                const phone = cleanPhone(v.phone, area);
                if (phones.some(x => x.phone === phone)) continue;   // אותו מספר פעמיים באותה משפחה (בית = אב) — פשוט מאחדים
                if (seen.has(phone)) { out.errors.push({ row: i + 1, message: `המספר ${phone} כבר שייך למשפחה אחרת בקובץ` }); continue; }
                seen.add(phone);
                phones.push({ phone, label: str(v.label, 40) || null });
            } catch (e) { out.errors.push({ row: i + 1, message: e.message }); }
        }
        if (!phones.length) return out.errors.push({ row: i + 1, message: `אין מספר טלפון תקין${row.name ? ` (${str(row.name, 40)})` : ''}` });
        fams.push({ name: str(row.name, 80) || null, notes: str(row.notes, 300) || null, phones });
    });

    if (body.replace) await env.DB.batch([env.DB.prepare(`DELETE FROM ${t.regParents}`), env.DB.prepare(`DELETE FROM ${t.regFamilies}`)]);
    const existing = body.replace ? new Map() : new Map((await env.DB.prepare(`SELECT phone, family_id FROM ${t.regParents}`).all()).results.map(r => [r.phone, r.family_id]));
    let nextId = ((await env.DB.prepare(`SELECT MAX(id) m FROM ${t.regFamilies}`).first()) || {}).m || 0;
    const stmts = [];
    for (const f of fams) {
        const famId = f.phones.map(p => existing.get(p.phone)).find(Boolean);
        if (famId) {
            out.updated++;
            if (f.name) stmts.push(env.DB.prepare(`UPDATE ${t.regFamilies} SET name = ? WHERE id = ?`).bind(f.name, famId));
            for (const p of f.phones) {
                if (existing.has(p.phone)) {
                    stmts.push(env.DB.prepare(`UPDATE ${t.regParents} SET family_id = ?, name = COALESCE(?, name), notes = COALESCE(?, notes) WHERE phone = ?`).bind(famId, f.name, p.label, p.phone));
                } else {
                    stmts.push(...phoneStmts(env, t, famId, { name: f.name, phones: [p] }, now));
                    out.phones++;
                }
            }
        } else {
            const id = ++nextId;
            out.added++;
            out.phones += f.phones.length;
            stmts.push(env.DB.prepare(`INSERT INTO ${t.regFamilies} (id, name, notes, created_at) VALUES (?, ?, ?, ?)`).bind(id, f.name, f.notes, now));
            stmts.push(...phoneStmts(env, t, id, f, now));
        }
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
