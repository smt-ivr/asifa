// ============================================================
//  registration/reg_settings.js — הגדרות הרישום של מוסד (הכל נערך במסך ההגדרות)
//  נשמרות כ-JSON בעמודה tenants.registration_settings (מיגרציה 0005)
//  GET /registration/settings · PUT /registration/settings
//  כאן רק ברירות המחדל; כל ערך שנשמר במסך גובר עליהן.
// ============================================================
import { readJson, str, badRequest } from '../http.js';
import { requireTenant } from '../auth.js';
import { getConfig } from '../settings.js';
import { validEmail, normalizeEmail } from '../mail.js';
import { isLeapYear, parseHebYear, gematria, MONTHS, monthCodes } from './reg_hebrew.js';

// קבצי השמע: [מפתח, שם קבוע בימות, תיאור, הסבר]. השם קבוע ואינו נבחר — מעלים את ההקלטה מהממשק.
// שלב מושמע רק אם הקובץ שלו הועלה (settings.audio[key] = true). השם נשמר בימות כ-<שם>.wav
export const FILES = [
    ['welcome', 'welcome', 'פתיחה נפרדת', 'לפני השאלה הראשונה. לא צריך כשהפתיחה כלולה בהקלטת הזכאות'],
    ['q_eligible', 'eligible', 'פתיחה + בדיקת זכאות', '1 = יש ילד לרשום, 2 = אין'],
    ['not_needed', 'noneed', 'אין ילד לרשום', 'אחרי הקשת 2 בזכאות, לפני היציאה'],
    ['intro', 'intro', 'הודעת הקדמה', 'לפני בחירת המסלול'],
    ['q_track', 'track', 'בחירת מסלול', '1 / 2'],
    ['q_id', 'idnum', 'ת"ז של הילד', '8–9 ספרות וסולמית'],
    ['q_year', 'year', 'שנת לידה — ספרה אחת', 'לפי טבלת המיפוי'],
    ['q_year4', 'yearfour', 'שנת לידה — 4 ספרות', 'למשל 5784 וסולמית'],
    ['q_month', 'month', 'חודש — שנה רגילה', '1–12'],
    ['q_month_leap', 'monthleap', 'חודש — שנה מעוברת', '1–5, 61, 62, 7–12'],
    ['q_day', 'day', 'יום בחודש העברי', '1–30 וסולמית'],
    ['q_greg', 'greg', 'תאריך לועזי', '8 ספרות'],
    ['q_name', 'childname', 'אמירת שם הילד', 'הקלטה + תמלול'],
    ['confirm', 'confirm', 'אישור סופי', '1 = אישור, 2 = התחלה מחדש'],
    ['success', 'success', 'נרשמתם בהצלחה', 'לפני היציאה'],
    ['already', 'already', 'כבר נרשמתם', 'כשההורה הגיע למספר הרישומים המותר'],
    ['not_listed', 'notlisted', 'לא רשומים במערכת', 'המספר אינו ברשימת המורשים'],
    ['dup_id', 'dupid', 'ת"ז כבר רשומה', ''],
    ['invalid', 'invalid', 'הקשה לא תקינה', 'לפני חזרה על שאלה (ת"ז / תאריך / יום ...)'],
    ['closed', 'closed', 'ההרשמה סגורה', 'כשההרשמה סגורה']
];

// טקסט זמני (הקראה של ימות) לשלב שעדיין אין לו הקלטה — עד שמעלים את ההקלטות.
// ימות מפרידה קבצים בנקודה ופרמטרים בפסיק / שווה — התווים האלה מוסרים מהטקסט
export const ttsSafe = v => String(v ?? '').replace(/["'״׳]/g, '').replace(/[.,=&\-_|\n\r]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
const yearName = y => gematria(y).replace(/["']/g, '');
export function defaultTexts(s) {
    const tr = s.tracks || {};
    const months = leap => monthCodes(leap).map(c => `${MONTHS[c].replace(/'/g, '')} ${c}`).join(' ');
    return {
        welcome: '',
        q_eligible: 'שלום וברוכים הבאים למערכת הרישום אם יש לכם ילד לרישום הקישו 1 אם לא הקישו 2',
        not_needed: 'תודה רבה אין צורך ברישום',
        intro: 'כעת נעבור לרישום הילד',
        q_track: `לרישום ל${tr.pre ? `${tr.pre.name} ${tr.pre.year}` : 'פעוטון'} הקישו 1 לרישום ל${tr.gan ? `${tr.gan.name} ${tr.gan.year}` : 'גן'} הקישו 2`,
        q_id: 'הקישו את מספר תעודת הזהות של הילד ובסיומו סולמית',
        q_year: `הקישו את שנת הלידה של הילד ${(s.birth_years || []).map((y, i) => `ל${yearName(y.year)} הקישו ${i}`).join(' ')}`,
        q_year4: 'הקישו את שנת הלידה העברית בארבע ספרות למשל 5784',
        q_month: `הקישו את מספר חודש הלידה העברי ובסיומו סולמית ${months(false)}`,
        q_month_leap: `הקישו את מספר חודש הלידה העברי ובסיומו סולמית ${months(true)}`,
        q_day: 'הקישו את יום הלידה בחודש העברי ובסיומו סולמית',
        q_greg: 'הקישו את תאריך הלידה הלועזי בשמונה ספרות יום חודש ושנה',
        q_name: 'אמרו כעת את השם המלא של הילד',
        confirm: 'לאישור הרישום הקישו 1 להתחלה מחדש הקישו 2',
        success: 'הרישום התקבל בהצלחה תודה רבה',
        already: 'כבר נרשמתם לא ניתן להירשם פעם נוספת',
        not_listed: 'מספר הטלפון שלכם אינו רשום במערכת',
        dup_id: 'מספר תעודת הזהות הזה כבר רשום במערכת',
        invalid: 'ההקשה אינה תקינה',
        closed: 'ההרשמה סגורה כעת'
    };
}

// מה מושמע בכל שלב: ההקלטה שהועלתה, ואם אין — הטקסט הזמני (כשההקראה מופעלת), אחרת כלום
export function playable(s) {
    const def = defaultTexts(s);
    return Object.fromEntries(FILES.map(([k, name]) => {
        if (s.audio && s.audio[k]) return [k, name];
        if (!s.tts_fallback) return [k, ''];
        const t = ttsSafe(s.texts && s.texts[k] != null && s.texts[k] !== '' ? s.texts[k] : def[k]);
        return [k, t ? `t-${t}` : ''];
    }));
}

// שלבים שאפשר לכבות
export const STEPS = [
    ['eligible', 'בדיקת זכאות גיל', 'כבוי = מתחילים ישר מבחירת המסלול'],
    ['intro', 'הודעת הקדמה לפני המסלול', ''],
    ['greg', 'תאריך לידה לועזי', ''],
    ['name', 'הקלטת שם הילד (תמלול)', ''],
    ['confirm', 'אישור סופי לפני השמירה', 'דורש קובץ "אישור סופי"']
];

export function defaultSettings() {
    return {
        enabled: false,
        exit_folder: '/3',
        files_base: '',
        ext_path: '',                                               // נתיב שלוחת הרישום בימות (להעלאת הקבצים מהממשק)
        voice_folder: 'Trash/ApiVoice',                             // היכן ימות שומרת את הקלטות התמלול
        yemot_token: '',                                            // סודי — לא חוזר לדפדפן
        steps: { eligible: true, intro: true, greg: true, name: true, confirm: false },
        tracks: { pre: { name: 'פעוטון', year: 'תשפ"ח' }, gan: { name: 'גן רבי וייס', year: 'תשפ"ט' } },
        year_mode: 'digit',                                         // digit = ספרה לפי טבלה · four = 4 ספרות (5784)
        birth_years: [5780, 5781, 5782, 5783, 5784, 5785, 5786].map(y => ({ year: y, leap: isLeapYear(y) })),
        year4_from: 5780,
        year4_to: 5786,
        greg_from: '2019-09-01',
        greg_to: '2026-09-30',
        max_per_parent: 1,                                          // 0 = ללא הגבלה
        not_needed_blocks: false,                                   // "אין ילד לרשום" נחשב רישום לעניין ההגבלה
        block_dup_id: true,
        dup_action: 'retry',                                        // retry = הקשה מחדש · exit = יציאה
        max_tries: 3,
        confirm_each: true,                                         // אחרי כל הקשה: השמעת מה שהוקש + 1 לאישור / 2 מחדש
        also_student_phones: false,
        voice_lang: '',
        voice_silence: 3,
        voice_max: 30,
        notify_emails: [],
        audio: {},                                                  // אילו קבצים הועלו: { key: true }
        tts_fallback: true,                                         // שלב בלי הקלטה — הקראה של ימות
        texts: {}                                                   // טקסט זמני לכל שלב (ריק = ברירת המחדל)
    };
}

export function regSettings(tenant) {
    let s = {};
    try { s = JSON.parse(tenant.registration_settings || '{}'); } catch (e) { /* ignore */ }
    const d = defaultSettings();
    const tr = s.tracks || {};
    return {
        ...d, ...s,
        steps: { ...d.steps, ...(s.steps || {}) },
        tracks: { pre: { ...d.tracks.pre, ...tr.pre }, gan: { ...d.tracks.gan, ...tr.gan } },
        audio: { ...(s.audio || {}) },
        texts: { ...(s.texts || {}) }
    };
}

export async function regApiUrl(env, tenantId) {
    const site = (await getConfig(env)).site_url || 'https://smti.uk/asifa/';
    return `${site.replace(/\/$/, '')}/api/reg-yemot/${tenantId}`;
}

export async function getRegSettings(env, ctx) {
    requireTenant(ctx);
    const url = await regApiUrl(env, ctx.tenant.id);
    const { yemot_token, files: _old, ...settings } = regSettings(ctx.tenant);
    return {
        settings: { ...settings, token_set: !!(yemot_token || ctx.tenant.yemot_token), conn: { connected: !!ctx.tenant.yemot_token, system: ctx.tenant.yemot_system || '' } },
        defaults: (({ yemot_token: _t, ...d }) => d)(defaultSettings()),
        files: FILES.map(([key, name, label, hint]) => ({ key, name, label, hint })),
        default_texts: defaultTexts(settings),
        steps: STEPS.map(([key, label, hint]) => ({ key, label, hint })),
        api_url: url, ext_ini: `type=api\napi_link=${url}\napi_wait_answer_music_on_hold=yes\napi_wait_answer_music_on_hold_continue_all_sends=yes`
    };
}

const validIso = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v));
const bool = v => v === true || v === 1 || v === '1' || v === 'true';
const clampInt = (v, min, max, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const folder = (v, label) => {
    const f = str(v, 80).replace(/\s/g, '');
    if (f && f !== 'hangup' && !/^\/[\w/.-]*$/.test(f)) throw badRequest(`${label} צריכה להתחיל ב-/ (למשל /3)`);
    return f.length > 1 ? f.replace(/\/$/, '') : f;
};

export async function updateRegSettings(request, env, ctx) {
    requireTenant(ctx);
    const body = await readJson(request);
    const s = regSettings(ctx.tenant);

    for (const k of ['enabled', 'not_needed_blocks', 'block_dup_id', 'also_student_phones', 'tts_fallback', 'confirm_each']) if (body[k] !== undefined) s[k] = bool(body[k]);
    if (body.texts && typeof body.texts === 'object') {
        for (const [k] of FILES) if (body.texts[k] !== undefined) s.texts[k] = ttsSafe(body.texts[k]);
    }
    if (body.exit_folder !== undefined) s.exit_folder = folder(body.exit_folder, 'שלוחת היציאה') || '/3';
    if (body.files_base !== undefined) s.files_base = folder(body.files_base, 'תיקיית הקבצים');
    if (body.ext_path !== undefined) s.ext_path = folder(body.ext_path, 'נתיב שלוחת הרישום');
    if (body.voice_folder !== undefined) s.voice_folder = folder('/' + str(body.voice_folder, 80).replace(/^\/+/, ''), 'תיקיית ההקלטות').replace(/^\/+/, '');
    // טוקן: ריק = ללא שינוי, clear_token = מחיקה
    if (body.yemot_token) {
        const tk = str(body.yemot_token, 200).replace(/\s/g, '');
        if (!/^[\w:.@-]{6,}$/.test(tk)) throw badRequest('הטוקן של ימות המשיח אינו תקין');
        s.yemot_token = tk;
    }
    if (body.clear_token) s.yemot_token = '';
    if (body.steps) for (const [k] of STEPS) if (body.steps[k] !== undefined) s.steps[k] = bool(body.steps[k]);
    if (body.tracks) {
        for (const k of ['pre', 'gan']) {
            const t = body.tracks[k] || {};
            if (t.name !== undefined) s.tracks[k].name = str(t.name, 60) || s.tracks[k].name;
            if (t.year !== undefined) s.tracks[k].year = str(t.year, 20);
        }
    }
    if (body.year_mode !== undefined) s.year_mode = body.year_mode === 'four' ? 'four' : 'digit';
    if (body.birth_years !== undefined) {
        if (!Array.isArray(body.birth_years) || !body.birth_years.length || body.birth_years.length > 10) throw badRequest('טבלת שנות הלידה צריכה להכיל בין 1 ל-10 שנים (מקשים 0–9)');
        s.birth_years = body.birth_years.map((b, i) => {
            const y = parseHebYear(b && b.year);
            if (!y) throw badRequest(`שנת הלידה במקש ${i} אינה תקינה`);
            return { year: y, leap: b.leap === undefined || b.leap === null ? isLeapYear(y) : bool(b.leap) };
        });
    }
    for (const k of ['year4_from', 'year4_to']) {
        if (body[k] === undefined) continue;
        const y = parseHebYear(body[k]);
        if (!y) throw badRequest('טווח השנים למצב 4 ספרות אינו תקין');
        s[k] = y;
    }
    if (s.year4_from > s.year4_to) throw badRequest('טווח השנים למצב 4 ספרות הפוך');
    for (const k of ['greg_from', 'greg_to']) {
        if (body[k] === undefined) continue;
        if (!validIso(body[k])) throw badRequest('טווח התאריכים הלועזי אינו תקין');
        s[k] = body[k];
    }
    if (s.greg_from > s.greg_to) throw badRequest('תאריך ההתחלה בטווח הלועזי מאוחר מתאריך הסיום');
    if (body.max_per_parent !== undefined) s.max_per_parent = clampInt(body.max_per_parent, 0, 50, 1);
    if (body.dup_action !== undefined) s.dup_action = body.dup_action === 'exit' ? 'exit' : 'retry';
    if (body.max_tries !== undefined) s.max_tries = clampInt(body.max_tries, 1, 9, 3);
    if (body.voice_lang !== undefined) s.voice_lang = str(body.voice_lang, 12).replace(/[^\w-]/g, '');
    if (body.voice_silence !== undefined) s.voice_silence = clampInt(body.voice_silence, 1, 15, 3);
    if (body.voice_max !== undefined) s.voice_max = clampInt(body.voice_max, 5, 120, 30);
    if (body.notify_emails !== undefined) {
        const list = (Array.isArray(body.notify_emails) ? body.notify_emails : String(body.notify_emails).split(/[\s,;]+/)).map(normalizeEmail).filter(Boolean);
        const bad = list.find(e => !validEmail(e));
        if (bad) throw badRequest(`כתובת מייל לא תקינה: ${bad}`);
        s.notify_emails = [...new Set(list)].slice(0, 10);
    }
    if (s.steps.confirm && !s.audio.confirm && !s.tts_fallback) throw badRequest('הופעל שלב "אישור סופי" — יש להעלות קודם את הקלטת האישור');
    await saveRegSettings(env, ctx.tenant, s);
    return getRegSettings(env, ctx);
}

export async function saveRegSettings(env, tenant, s) {
    const { files: _old, ...clean } = s;
    const json = JSON.stringify(clean);
    await env.DB.prepare('UPDATE tenants SET registration_settings = ? WHERE id = ?').bind(json, tenant.id).run();
    tenant.registration_settings = json;
}
