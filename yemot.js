// ============================================================
//  yemot.js — הקו הטלפוני להורים (שלוחת API של ימות המשיח)
//
//  ext.ini:   type=api
//             api_link=https://smti.uk/asifa/api/yemot/<מזהה מוסד>
//  (אין פרמטרים בקישור — המזהה בנתיב. חלופה: api_add_0=tenant=<מזהה>, או מספר החיוג שהוגדר למוסד)
//
//  מהלך השיחה:
//    שלום + שם האב ושם המשפחה  ->  בחירת ילד (כשיש יותר מאחד)  ->  המצב של הילד
//    ("לאלחנן מכיתה אלף עדיין לא נקבעה פגישה אצל המלמד ...")  ->  קביעה / שינוי / ביטול / לא נוכל להגיע
//    קביעה: אורך הפגישה (אם יש בחירה)  ->  "מיד אחרי הפגישה של האח" או הקשת שעה מועדפת
//           ->  השעה הפנויה הקרובה  ->  אישור / השעה הבאה / שעה אחרת
//    סיום: הקראת כל הפגישות וניתוק.
//  פתיחת ההרשמה: לפי מועד הפתיחה באסיפה; משפחות עם early_min_kids ילדים ומעלה — ממועד הפתיחה המוקדם.
//  הזמן הפתוח בכל כיתה נקבע לפי הביקוש (bookings.js -> windowEnd).
//
//  פרוטוקול ימות: כל שאלה (read) נשמרת בפרמטר חדש וייחודי — a{מספר}_{שלב}_{ילד}_{אורך}_{נוסף}_{ילד-לפי-ת"ז};
//  ימות שולח בכל בקשה את כל מה שנאסף, וקוראים רק את האחרון. read לא משורשר לפעולות אחרות.
//  טקסט (t-) בלי נקודה ומקף. ניתוק: hangup=yes — עונים ריק.
//
//  שלבים:  id ת"ז · sv שמירת מספר · ks בחירת ילד · kc מסך ילד · du אורך · aj מיד אחרי האח
//          tc הפנויה הקרובה / שעה מועדפת · tm הקשת שעה · of הצעת שעה · ab אישור "לא נוכל להגיע" · cx אישור ביטול
//          aa אישור "לא נוכל להגיע" לכל הילדים
// ============================================================
import { getLocalTime } from './time.js';
import { tables, ensureTenantSchema } from './tenant_schema.js';
import { phoneSettings, normalizeDid } from './phone.js';
import { normalizePhone } from './students.js';
import { classSetup, setupFromRow, availableStarts, book, cancelBooking, markAbsent, windowEnd, refineStarts, takenSlots } from './bookings.js';
import { logError } from './errors.js';

const text = body => new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const TIMEOUT = 10;

// ---------- תשובות לימות ----------
const clean = s => String(s || '').replace(/[.\-=&"'`:;()\[\]{}\n\r_׳״|]/g, ' ').replace(/\s+/g, ' ').trim();
const prompt = parts => parts.flat().filter(Boolean)
    .map(p => (typeof p === 'object' ? p.raw : (clean(p) ? `t-${clean(p)}` : ''))).filter(Boolean).join('.');

// שדות read להקשה: שם, ערך קיים, מקס, מינ, זמן המתנה, השמעה, חסימת *, חסימת 0, החלפה, מקשים מותרים, חזרות, ריק, ערך ריק, מקלדת, אישור
function ask(n, stage, c, parts, { max = 1, min = '', allowed = '', play = 'NO', confirm = false } = {}) {
    const name = `a${n}_${stage}_${c.s || 0}_${c.d || 0}_${c.x || 0}_${c.u || 0}`;
    return text(`read=${prompt(parts)}=${name},,${max || ''},${min},${TIMEOUT},${play},,,,${allowed},2,,,,${confirm ? '' : 'no'}`);
}
// חזרה: כוכבית (וגם 0, למי שרגיל)
const isBack = v => v === '*' || v === '0' || /^\*+$/.test(v);
// הקשת תעודת זהות: ההורה שומע את הספרות שהקיש ומאשר
const askId = (n, parts, tries = 0) => ask(n, 'id', { x: tries }, parts, { max: 9, min: 5, play: 'Digits', confirm: true });
const bye = (...parts) => text(`id_list_message=${prompt(parts)}&go_to_folder=hangup`);

function lastStep(url) {
    let best = null;
    for (const [key, value] of url.searchParams.entries()) {
        const m = /^a(\d+)_([a-z]{2})_(\d+)_(\d+)_(\d+)_(\d+)$/.exec(key);
        if (m && (!best || +m[1] > best.n)) best = { n: +m[1], stage: m[2], s: +m[3], d: +m[4], x: +m[5], u: +m[6], value: String(value || '').trim() };
    }
    return best;
}

// ---------- הקראה ----------
const HOURS = ['שתים עשרה', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע', 'עשר', 'אחת עשרה'];
const UNITS = ['', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];
const TEENS = ['עשר', 'אחת עשרה', 'שתים עשרה', 'שלוש עשרה', 'ארבע עשרה', 'חמש עשרה', 'שש עשרה', 'שבע עשרה', 'שמונה עשרה', 'תשע עשרה'];
const TENS = ['', '', 'עשרים', 'שלושים', 'ארבעים', 'חמישים'];
const minWords = n => (n < 10 ? UNITS[n] : n < 20 ? TEENS[n - 10] : (n % 10 ? `${TENS[Math.floor(n / 10)]} ו${UNITS[n % 10]}` : TENS[n / 10]));
function speakTime(min) {
    const h = Math.floor(min / 60) % 12, m = min % 60, hour = HOURS[h];
    if (m === 0) return hour;
    if (m === 15) return `${hour} ורבע`;
    if (m === 30) return `${hour} וחצי`;
    if (m === 45) return `רבע ל${HOURS[(h + 1) % 12]}`;
    return `${hour} ו${minWords(m)} דקות`;
}
const speakMinutes = d => (d === 1 ? 'דקה אחת' : d === 2 ? 'שתי דקות' : `${d <= 10 ? ['', '', '', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע', 'עשר'][d] : minWords(d)} דקות`);
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];
function dateParts(dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return [];
    const [y, mo, d] = dateStr.split('-');
    return [`ביום ${DAYS[new Date(`${dateStr}T12:00:00Z`).getUTCDay()]}`, { raw: `dateH-${d}/${mo}/${y}` }];
}
// "YYYY-MM-DD HH:MM" -> ["ביום שני", dateH, "בשעה שמונה"]
const dateTimeParts = s => [...dateParts(s.slice(0, 10)), `בשעה ${speakTime(+s.slice(11, 13) * 60 + +s.slice(14, 16))}`];

// "כיתה ד׳" -> "כיתה דלת"
// "לאלחנן מכיתה ז" — שם הכיתה כפי שהוא (הגרש מוסר בהקראה)
// "מכיתה ז" — גם כשהכיתה שמורה רק כאות (ז, ז׳, י"א); שם אחר (פעוטון) -> "מהפעוטון"
const fromClass = n => {
    n = String(n || '').trim();
    if (!n) return '';
    if (/^כיתה/.test(n)) return ` מ${n}`;
    if (/^[א-ת]{1,2}['׳"״]?[א-ת]?$/.test(n) && n.replace(/['׳"״]/g, '').length <= 2) return ` מכיתה ${n}`;
    return ` מה${n}`;
};
const kidLabel = k => `${k.first_name}${fromClass(k.class_name)}`;
const teacherOf = k => (k.teacher_name ? `אצל המלמד ${k.teacher_name}` : '');

// ---------- נתונים ----------
export async function findTenant(env, url, pathId) {
    const byId = async id => (id ? env.DB.prepare('SELECT * FROM tenants WHERE id = ? AND active = 1').bind(id).first() : null);
    let t = await byId(parseInt(pathId, 10)) || await byId(parseInt(url.searchParams.get('tenant') || '', 10));
    for (const k of ['ApiRealDID', 'ApiDID']) {
        if (t) break;
        const did = normalizeDid(url.searchParams.get(k));
        if (did) t = await env.DB.prepare('SELECT t.* FROM tenant_dids d JOIN tenants t ON t.id = d.tenant_id WHERE d.did = ? AND t.active = 1').bind(did).first();
    }
    return t;
}

// ילדי המשפחה שמשתתפים באסיפה, עם הכיתה, הפגישה וההודעה — בשאילתה אחת, נשמר לשאר הבקשה (c.fam = null אחרי שינוי)
async function loadFamily(env, c, extraId) {
    if (c.fam && c.fam.key === (extraId || 0)) return c.fam.kids;
    if (!c.phone && !extraId) return [];
    const t = c.t;
    const { results } = await env.DB.prepare(`SELECT s.*, cl.name class_name, cl.teacher_name, cl.sort_order,
            mc.start_time, mc.end_time, mc.durations mc_durations, mc.overflow_end,
            (SELECT group_concat(r.block_from || '-' || r.block_to) FROM ${t.rules} r WHERE r.meeting_id = ?1 AND r.student_id = s.id AND r.before_end IS NULL) rule_blocks,
            (SELECT MAX(r.before_end) FROM ${t.rules} r WHERE r.meeting_id = ?1 AND r.student_id = s.id) rule_before_end,
            b.id b_id, b.start_min b_start, b.duration b_duration, a.id a_id
        FROM ${t.students} s
        JOIN ${t.classes} cl ON cl.id = s.class_id
        JOIN ${t.meetingClasses} mc ON mc.class_id = s.class_id AND mc.meeting_id = ?1
        LEFT JOIN ${t.bookings} b ON b.meeting_id = ?1 AND b.student_id = s.id
        LEFT JOIN ${t.absences} a ON a.meeting_id = ?1 AND a.student_id = s.id
        WHERE s.id IN (SELECT student_id FROM ${t.phones} WHERE phone = ?2) OR s.id = ?3
           OR s.id IN (SELECT student_id FROM ${t.phones} WHERE phone IN (SELECT phone FROM ${t.phones} WHERE student_id = ?3))
        ORDER BY cl.sort_order, cl.name, s.first_name`).bind(c.meeting.id, c.phone || '-', extraId || 0).all();
    const toMin = x => +x.slice(0, 2) * 60 + +x.slice(3, 5);
    const kids = results.map(r => ({ ...r, setup: setupFromRow(r), blocks: r.rule_blocks ? r.rule_blocks.split(',').map(x => x.split('-').map(toMin)) : [], booking: r.b_id ? { id: r.b_id, start_min: r.b_start, duration: r.b_duration } : null, absent: !!r.a_id }));
    c.fam = { key: extraId || 0, kids };
    return kids;
}

// זמנים תפוסים לילד: פגישות האחים + שעות שהמלמד חסם לו (rules.js)
const siblingsBusy = (kids, kidId) => [...kids.filter(k => k.id !== kidId && k.booking).map(k => [k.booking.start_min, k.booking.start_min + k.booking.duration]),
    ...((kids.find(k => k.id === kidId) || {}).blocks || [])];

// מצב ההרשמה עבור המשפחה: open / notyet (opens) / locked / closed
function regState(meeting, kidsCount) {
    if (meeting.phone_status === 'closed') return { state: 'closed' };
    const now = getLocalTime().slice(0, 16);
    if (meeting.phone_status === 'locked' || (meeting.booking_closes_at && meeting.booking_closes_at <= now)) return { state: 'locked' };
    let opens = meeting.open_at || null;
    if (meeting.early_open_at && kidsCount >= (meeting.early_min_kids || 2) && (!opens || meeting.early_open_at < opens)) opens = meeting.early_open_at;
    if (opens && now < opens) return { state: 'notyet', opens };
    return { state: 'open' };
}

// בעיה בשיחה -> יומן השגיאות שבממשק (עם הטלפון והשלב)
async function warn(env, c, message, details = '') {
    await logError(env, { level: 'warning', source: 'yemot', tenantId: c.tenant.id, message, details: `טלפון: ${c.phone || 'חסוי'} · שיחה: ${c.callId || ''}${details ? ` · ${details}` : ''}` });
}

async function log(env, c, action, studentId = null, details = null) {
    try {
        await env.DB.prepare(`INSERT INTO ${c.t.calls} (phone, call_id, action, student_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
            .bind(c.phone || null, c.callId, action, studentId, details, getLocalTime()).run();
    } catch (e) { /* היומן לא מפיל שיחה */ }
}

function greeting(kids) {
    const k = kids.find(x => x.father_name) || kids[0];
    if (!k) return '';
    return k.father_name ? `שלום ${k.father_name} ${k.last_name || ''}` : `שלום למשפחת ${k.last_name || ''}`;
}

function kidStatus(c, k) {
    if (k.booking) return [`ל${kidLabel(k)} נקבעה פגישה ${teacherOf(k)}`, `בשעה ${speakTime(k.booking.start_min)}`, `למשך ${speakMinutes(k.booking.duration)}`];
    if (k.absent) return [`לגבי ${kidLabel(k)} עדכנתם שלא תוכלו להשתתף באסיפה, ותיצרו קשר עם המלמד אחרי האסיפה`];
    return [`ל${kidLabel(k)} עדיין לא נקבעה פגישה ${teacherOf(k)}`];
}

const finish = (c, kids) => bye(kids.flatMap(k => kidStatus(c, k)), 'תודה ולהתראות');

// ---------- מסכים ----------
// "לא נוכל להגיע" לכל הילדים בבת אחת (מקש 0) — כשמותר וכשיש ילד שעוד לא דווח עליו
const canAbsentAll = (c, kids) => c.settings.allow_absence && kids.length > 1 && kids.some(k => !k.absent);

function kidsMenu(n, c, kids, prefix = []) {
    if (kids.length === 1) return kidScreen(n, c, kids, kids[0], prefix);
    const all = canAbsentAll(c, kids);
    return ask(n, 'ks', { u: c.u }, [...prefix, ...kids.map((k, i) => `לבחירת ${kidLabel(k)} הקישו ${i + 1}`),
        all ? 'אם לא תוכלו להשתתף באסיפה עם אף אחד מהילדים הקישו 0' : '', 'לשמיעת כל הפגישות ולסיום השיחה הקישו 9'],
        { allowed: kids.map((_, i) => i + 1).join('') + (all ? '0' : '') + '9' });
}

// הפעולות האפשריות לילד, לפי מצב ההרשמה וההגדרות
function kidActions(c, k) {
    const s = c.settings, open = c.reg.state === 'open', acts = [];
    if (open && !k.booking) acts.push(['book', k.absent ? 'לקביעת פגישה בכל זאת הקישו' : 'לקביעת פגישה הקישו']);
    if (open && k.booking) acts.push(['book', 'לשינוי שעת הפגישה הקישו']);
    if (open && k.booking && s.allow_cancel) acts.push(['cancel', 'לביטול הפגישה הקישו']);
    if (!k.absent && s.allow_absence) acts.push(['absent', 'אם לא תוכלו להשתתף באסיפה ותיצרו קשר עם המלמד אחרי האסיפה הקישו']);
    return acts.map(([act, label], i) => ({ key: String(i + 1), act, label: `${label} ${i + 1}` }));
}

function kidScreen(n, c, kids, k, prefix = []) {
    const acts = kidActions(c, k);
    const parts = [...prefix, ...(c.announced ? [] : kidStatus(c, k))];
    c.announced = false;
    if (c.reg.state === 'locked') parts.push(c.settings.locked_text, c.settings.locked_note);
    parts.push(...acts.map(a => a.label));
    let allowed = acts.map(a => a.key).join('');
    if (kids.length > 1) { parts.push('לחזרה לבחירת ילד הקישו כוכבית'); allowed += '*'; }
    parts.push('לסיום הקישו 9');
    allowed += '9';
    return ask(n, 'kc', { u: c.u, s: k.id }, parts, { allowed });
}

// ברירת המחדל (האורך הראשון, נבחר בממשק) — ישר לבחירת שעה; האורך האחר מוצע בתפריט השעה
async function startBooking(env, n, c, kids, k, prefix = []) {
    return timeChoice(env, n, c, kids, k, k.setup.durations[0], prefix);
}

async function freeStarts(env, c, kids, k, duration) {
    const limit = await windowEnd(env, c.tenant.id, c.meeting, k.setup);
    let starts = await availableStarts(env, c.tenant.id, c.meeting.id, k.setup, duration, k.id, siblingsBusy(kids, k.id), k.booking, limit);
    // חסימה לפני סוף הפגישות (תלמיד מוחרג) ו"בלי חורים" (הגדרת האסיפה)
    if (k.rule_before_end || c.meeting.no_gaps) {
        const taken = c.meeting.no_gaps ? await takenSlots(env, c.tenant.id, c.meeting.id, k.setup.class_id, k.booking && k.booking.id) : null;
        starts = refineStarts(starts, { setup: k.setup, duration, limit, beforeEnd: k.rule_before_end || 0, noGaps: !!c.meeting.no_gaps, taken });
    }
    return { starts, limit };
}

// אם לאח כבר יש פגישה — מציעים קודם את השעה שמיד אחריה (או לפניה). אחרת — הקשת שעה מועדפת
async function timeChoice(env, n, c, kids, k, duration, prefix = []) {
    const { starts, limit } = await freeStarts(env, c, kids, k, duration);
    if (!starts.length) return kidScreen(n, c, kids, k, [...prefix, `אין כרגע שעות פנויות ${teacherOf(k)}${k.setup.durations.length > 1 ? ' לפגישה באורך הזה' : ''}`]);
    for (const sib of kids.filter(x => x.id !== k.id && x.booking)) {
        const after = sib.booking.start_min + sib.booking.duration, before = sib.booking.start_min - duration;
        const pick = starts.includes(after) ? after : starts.includes(before) ? before : null;
        if (pick !== null) {
            // משריינים אוטומטית ליד הפגישה של האח — ההורה רק מאשר (או מבקש שעה אחרת)
            return offer(n, c, k, duration, pick, [...prefix, `הפגישה הוצעה ${pick === after ? 'מיד אחרי' : 'מיד לפני'} הפגישה של ${sib.first_name}`]);
        }
    }
    // "פגישה של חמש דקות, נא בחרו את השעה ... לבחירה בפגישה של עשר דקות הקישו 3"
    const others = k.setup.durations.filter(d => d !== duration);
    return ask(n, 'tc', { u: c.u, s: k.id, d: duration }, [...prefix,
        others.length ? `פגישה של ${speakMinutes(duration)}, נא בחרו את השעה` : '',
        'לשעה הפנויה הקרובה ביותר הקישו 1', 'להקשת שעה מועדפת הקישו 2',
        ...others.map((d, i) => `לבחירה בפגישה של ${speakMinutes(d)} הקישו ${i + 3}`), 'לחזרה הקישו כוכבית'],
        { allowed: '12*' + others.map((_, i) => i + 3).join('') });
}

// השעה הפנויה הראשונה (המוקדמת ביותר) בזמן הפתוח
async function nearest(env, n, c, kids, k, duration) {
    const { starts } = await freeStarts(env, c, kids, k, duration);
    if (!starts.length) return kidScreen(n, c, kids, k, [`אין כרגע שעות פנויות ${teacherOf(k)}`]);
    return offer(n, c, k, duration, starts[0], ['השעה הפנויה הקרובה ביותר']);
}

// הקשת שעה חכמה: 7 = שבע · 730 = שבע וחצי · 1930 / 0730 — כמו שנוח; מסיימים בסולמית
function askTime(n, c, k, duration, limit, prefix = []) {
    return ask(n, 'tm', { u: c.u, s: k.id, d: duration }, [...prefix,
        `הפגישות ${teacherOf(k)} מתקיימות משעה ${speakTime(k.setup.start)} עד שעה ${speakTime(limit)}`,
        'הקישו את השעה המועדפת עליכם ובסיום סולמית', 'לדוגמה לשבע הקישו שבע וסולמית, לשבע וחצי הקישו שבע שלוש אפס וסולמית', 'לחזרה הקישו כוכבית'],
        { max: 4, min: 1 });
}

// "7" -> 7:00 · "730" -> 7:30 · "1930" / "19:30" -> 19:30. ערב לפי שעות הכיתה (7 בכיתה של 19:00-21:00 = 19:00)
function parseTime(v, setup) {
    const d = String(v || '').replace(/\D/g, '');
    let h, m;
    if (d.length === 1 || d.length === 2) { h = +d; m = 0; }
    else if (d.length === 3) { h = +d[0]; m = +d.slice(1); }
    else if (d.length === 4) { h = +d.slice(0, 2); m = +d.slice(2); }
    else return null;
    if (h > 23 || m > 59) return null;
    let t = h * 60 + m;
    if (t < setup.start && t + 720 <= Math.max(setup.end, setup.overflow || 0)) t += 720;
    return t;
}

function offer(n, c, k, duration, start, prefix = []) {
    return ask(n, 'of', { u: c.u, s: k.id, d: duration, x: start }, [...prefix,
        `ל${k.first_name} ${teacherOf(k)}`, ...dateParts(c.meeting.meeting_date), `בשעה ${speakTime(start)}`, `למשך ${speakMinutes(duration)}`,
        'לאישור הפגישה הקישו 1', 'לשעה הפנויה הבאה הקישו 2', 'להקשת שעה אחרת הקישו 3', 'לחזרה הקישו כוכבית'], { allowed: '123*' });
}

async function studentByIdNumber(env, t, idNumber) {
    const v = String(idNumber || '').replace(/\D/g, '').replace(/^0+/, '');
    if (!v) return null;
    return env.DB.prepare(`SELECT * FROM ${t.students} WHERE ltrim(id_number, '0') = ?`).bind(v).first();
}

async function linkPhone(env, t, studentId, phone) {
    const exists = await env.DB.prepare(`SELECT id FROM ${t.phones} WHERE student_id = ? AND phone = ?`).bind(studentId, phone).first();
    if (!exists) await env.DB.prepare(`INSERT INTO ${t.phones} (student_id, phone, label, sort_order) VALUES (?, ?, 'נשמר בטלפון', 99)`).bind(studentId, phone).run();
}

// אחרי פעולה: חוזרים לבחירת ילד (או למסך הילד כשיש רק אחד)
async function backToKids(env, n, c, prefix) {
    c.fam = null;
    const kids = await loadFamily(env, c, c.u);
    return kidsMenu(n, c, kids, prefix);
}

// ---------- השיחה ----------
export async function handleYemot(url, env, pathId) {
    if (url.searchParams.get('hangup') === 'yes') return text('');

    const tenant = await findTenant(env, url, pathId);
    if (!tenant) return bye('המערכת אינה מוגדרת עבור שלוחה זו');
    await ensureTenantSchema(env, tenant);
    const settings = phoneSettings(tenant);
    const t = tables(tenant.id);
    const phone = normalizePhone(url.searchParams.get('ApiPhone'));
    const c = { tenant, t, settings, phone: /^0\d{8,9}$/.test(phone) ? phone : '', callId: url.searchParams.get('ApiCallId') || null, meeting: null, u: 0, fam: null };
    if (!settings.enabled) return bye(settings.closed_text);

    c.meeting = await env.DB.prepare(`SELECT * FROM ${t.meetings} WHERE phone_status != 'closed' ORDER BY id DESC LIMIT 1`).first();
    const step = lastStep(url);
    const n = step ? step.n + 1 : 1;
    if (!c.meeting) {
        if (!step) await log(env, c, 'call', null, 'אין אסיפה פעילה');
        return bye(settings.closed_text, 'להתראות');
    }
    c.u = step ? step.u : 0;
    const v = step ? step.value : '';

    // ---------- תחילת השיחה ----------
    if (!step) {
        await log(env, c, 'call');
        const welcome = settings.welcome_text.replace(/\{מוסד\}/g, tenant.name);
        const kids = await loadFamily(env, c, 0);
        if (!kids.length) {
            // המספר רשום, אבל רק לילדים בכיתות שלא משתתפות באסיפה (למשל פעוטון / גן)
            const known = c.phone ? await env.DB.prepare(`SELECT 1 FROM ${t.phones} WHERE phone = ? LIMIT 1`).bind(c.phone).first() : null;
            if (known) return bye(welcome, 'לא נמצאו פגישות לקביעה עבור ילדיכם', 'לפרטים נוספים נא לפנות למזכירות המוסד', 'להתראות');
            if (!settings.allow_id_login) return bye(welcome, settings.unknown_text, 'נא לפנות למזכירות המוסד');
            return askId(n, [welcome, c.phone ? settings.unknown_text : 'המספר שלכם חסוי ולכן לא ניתן לזהות אתכם לפי הטלפון',
                'כדי להמשיך נא הקישו את מספר תעודת הזהות של אחד מילדיכם הלומדים במוסד ובסיומו סולמית']);
        }
        // ההרשמה נסגרה — בלי הודעת הפתיחה, ישר "שלום ... לעדכונכם"
        if (regState(c.meeting, kids.length).state === 'locked') return enter(env, n, c, kids, [greeting(kids)]);
        return enter(env, n, c, kids, [welcome, greeting(kids)]);
    }

    const kids = await loadFamily(env, c, c.u);
    c.reg = regState(c.meeting, kids.length);
    const kid = kids.find(k => k.id === step.s);

    switch (step.stage) {
        case 'id': {
            const s = await studentByIdNumber(env, t, v);
            const setup = s && s.class_id ? await classSetup(env, tenant.id, c.meeting.id, s.class_id) : null;
            if (!s) {
                await log(env, c, 'bad_id', null, v);
                await warn(env, c, 'תעודת זהות לא נמצאה', `הוקש: ${v}`);
                if (step.x >= 2) return bye('מספר תעודת הזהות לא נמצא', 'נא לפנות למזכירות המוסד', 'להתראות');
                return askId(n, ['מספר תעודת הזהות שהוקש אינו רשום במערכת', 'נא הקישו שוב את מספר תעודת הזהות של התלמיד, כולל ספרת הביקורת, ובסיומו סולמית'], step.x + 1);
            }
            if (!setup) return bye(`לא נמצאו פגישות לקביעה עבור ${s.first_name}`, 'לפרטים נוספים נא לפנות למזכירות המוסד', 'להתראות');
            await log(env, c, 'id_login', s.id);
            if (c.phone && settings.allow_save_phone) {
                return ask(n, 'sv', { u: s.id }, [`זוהה התלמיד ${s.first_name} ${s.last_name}`,
                    'כדי שבשיחות הבאות תזוהו אוטומטית, לשמירת מספר הטלפון שממנו אתם מתקשרים כטלפון של ההורים הקישו 1', 'להמשך בלי לשמור הקישו 2'], { allowed: '12' });
            }
            c.u = s.id;
            c.fam = null;
            return enter(env, n, c, await loadFamily(env, c, s.id), []);
        }

        case 'sv': {
            if (v === '1' && c.phone) {
                for (const k of kids) await linkPhone(env, t, k.id, c.phone);   // לכל הילדים במשפחה
                await log(env, c, 'link_phone', step.u, kids.map(k => k.first_name).join(', '));
                c.u = 0;
                c.fam = null;
                const fam = await loadFamily(env, c, 0);
                return enter(env, n, c, fam, ['מספר הטלפון נשמר בהצלחה, מעתה תזוהו אוטומטית', greeting(fam)]);
            }
            return enter(env, n, c, kids, [greeting(kids)]);
        }

        case 'ks': {
            if (v === '9') return finish(c, kids);
            if (v === '0' && canAbsentAll(c, kids)) {
                return ask(n, 'aa', { u: c.u }, [kids.some(k => k.booking) ? 'שימו לב, כל הפגישות שנקבעו יבוטלו' : '',
                    'לאישור שלא תוכלו להשתתף באסיפה עם אף אחד מהילדים, ותיצרו קשר עם המלמדים אחרי האסיפה, הקישו 1', 'לחזרה הקישו כוכבית'], { allowed: '1*' });
            }
            const k = kids[(parseInt(v, 10) || 0) - 1];
            if (!k) { await warn(env, c, 'בחירה לא תקינה בבחירת ילד', `הוקש: ${v}`); return kidsMenu(n, c, kids, ['בחירה לא תקינה']); }
            return kidScreen(n, c, kids, k);
        }

        case 'kc': {
            if (!kid) return kidsMenu(n, c, kids);
            if (v === '9') return finish(c, kids);
            if (isBack(v)) return kidsMenu(n, c, kids);
            const act = kidActions(c, kid).find(a => a.key === v);
            if (!act) { await warn(env, c, 'בחירה לא תקינה במסך הילד', `הוקש: ${v}`); return kidScreen(n, c, kids, kid, ['בחירה לא תקינה']); }
            if (act.act === 'book') return startBooking(env, n, c, kids, kid);
            if (act.act === 'cancel') return ask(n, 'cx', { u: c.u, s: kid.id }, [`לאישור ביטול הפגישה של ${kid.first_name} בשעה ${speakTime(kid.booking.start_min)} הקישו 1`, 'לחזרה הקישו כוכבית'], { allowed: '1*' });
            return ask(n, 'ab', { u: c.u, s: kid.id }, [kid.booking ? `שימו לב, הפגישה של ${kid.first_name} תבוטל` : '',
                `לאישור שלא תוכלו להשתתף באסיפה לגבי ${kid.first_name}, ותיצרו קשר עם המלמד אחרי האסיפה, הקישו 1`, 'לחזרה הקישו כוכבית'], { allowed: '1*' });
        }

        case 'du': {
            if (!kid || isBack(v)) return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            const d = kid.setup.durations[(parseInt(v, 10) || 0) - 1];
            if (!d) return startBooking(env, n, c, kids, kid, ['בחירה לא תקינה']);
            return timeChoice(env, n, c, kids, kid, d);
        }

        case 'aj': {
            if (!kid || isBack(v)) return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            if (v === '1') return confirmBooking(env, n, c, kids, kid, step.d, step.x);
            if (v === '2') return nearest(env, n, c, kids, kid, step.d);
            const { limit } = await freeStarts(env, c, kids, kid, step.d);
            return askTime(n, c, kid, step.d, limit);
        }

        case 'tc': {
            if (!kid || isBack(v)) return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            if (v === '1') return nearest(env, n, c, kids, kid, step.d);
            if (v !== '2') {   // מעבר לאורך אחר — ואז שוב בחירת שעה
                const d = kid.setup.durations.filter(x => x !== step.d)[(parseInt(v, 10) || 0) - 3];
                if (d) return timeChoice(env, n, c, kids, kid, d);
            }
            const { limit } = await freeStarts(env, c, kids, kid, step.d);
            return askTime(n, c, kid, step.d, limit);
        }

        case 'tm': {
            if (!kid) return kidsMenu(n, c, kids);
            if (isBack(v)) return kidScreen(n, c, kids, kid);
            const pref = parseTime(v, kid.setup);
            const { starts, limit } = await freeStarts(env, c, kids, kid, step.d);
            if (pref === null) {
                await warn(env, c, 'שעה לא תקינה בהקשה', `הוקש: ${v}`);
                return askTime(n, c, kid, step.d, limit, ['השעה שהוקשה אינה תקינה']);
            }
            if (!starts.length) {
                await warn(env, c, `אין שעות פנויות ב${kid.class_name}`, `תלמיד: ${kid.first_name} ${kid.last_name}`);
                return kidScreen(n, c, kids, kid, [`אין כרגע שעות פנויות ${teacherOf(kid)}`]);
            }
            const exact = starts.includes(pref);
            const pick = exact ? pref : (starts.find(s => s >= pref) ?? starts[starts.length - 1]);
            return offer(n, c, kid, step.d, pick, [exact ? 'השעה שביקשתם פנויה' : 'השעה שביקשתם אינה פנויה, השעה הפנויה הקרובה אליה היא']);
        }

        case 'of': {
            if (!kid || isBack(v)) return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            if (v === '1') return confirmBooking(env, n, c, kids, kid, step.d, step.x);
            const { starts, limit } = await freeStarts(env, c, kids, kid, step.d);
            if (v === '3') return askTime(n, c, kid, step.d, limit);
            if (!starts.length) return kidScreen(n, c, kids, kid, [`אין כרגע שעות פנויות ${teacherOf(kid)}`]);
            const next = starts.find(s => s > step.x);
            return offer(n, c, kid, step.d, next ?? starts[0], next === undefined ? ['אין שעות פנויות מאוחרות יותר, חוזרים לשעה הפנויה הראשונה'] : ['השעה הפנויה הבאה']);
        }

        case 'lr':
            return v === '1' ? lockedScreen(n, c, kids) : bye('תודה ולהתראות');

        case 'aa': {
            if (v !== '1' || !canAbsentAll(c, kids)) return kidsMenu(n, c, kids);
            for (const k of kids) if (!k.absent) await markAbsent(env, tenant.id, c.meeting.id, k.id, { phone: c.phone || null, source: 'phone', note: 'כל המשפחה' });
            await log(env, c, 'absent_all', null, kids.map(k => k.first_name).join(', '));
            return bye('העדכון נקלט, נא ליצור קשר עם המלמדים אחרי האסיפה', 'תודה ולהתראות');
        }

        case 'ab': {
            if (!kid || v !== '1') return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            await markAbsent(env, tenant.id, c.meeting.id, kid.id, { phone: c.phone || null, source: 'phone' });
            await log(env, c, 'absent', kid.id);
            return backToKids(env, n, c, ['העדכון נקלט, נא ליצור קשר עם המלמד אחרי האסיפה']);
        }

        case 'cx': {
            if (!kid || v !== '1' || c.reg.state !== 'open') return kid ? kidScreen(n, c, kids, kid) : kidsMenu(n, c, kids);
            await cancelBooking(env, tenant.id, c.meeting.id, kid.id);
            await log(env, c, 'cancel', kid.id);
            return backToKids(env, n, c, [`הפגישה של ${kid.first_name} בוטלה`]);
        }
    }
    return kidsMenu(n, c, kids);
}

// כניסה אחרי זיהוי: בודקים אם ההרשמה פתוחה למשפחה, ואז בחירת ילד
async function enter(env, n, c, kids, prefix) {
    if (!kids.length) return bye('לא נמצאו ילדים המשתתפים באסיפה', 'להתראות');
    c.reg = regState(c.meeting, kids.length);
    if (c.reg.state === 'notyet') {
        return bye(...prefix, 'ההרשמה לאסיפת ההורים עדיין לא נפתחה', 'ההרשמה עבורכם תיפתח', ...dateTimeParts(c.reg.opens), 'תודה ולהתראות');
    }
    // ההרשמה נסגרה: משמיעים מיד את כל הפגישות של המשפחה — "לעדכונכם נקבעה פגישה עבור ... וכן עבור ..."
    if (c.reg.state === 'locked') return lockedScreen(n, c, kids, prefix);
    return kidsMenu(n, c, kids, prefix);
}

// רק שמיעה חוזרת (1) — כל הקשה אחרת מסיימת
const lockedScreen = (n, c, kids, prefix = []) => ask(n, 'lr', { u: c.u }, [...prefix, ...lockedSummary(kids), 'לשמיעה חוזרת הקישו 1'], { allowed: '1' });

function lockedSummary(kids) {
    const out = [];
    let first = true;
    for (const k of kids.filter(x => x.booking)) {
        out.push(`${first ? 'לעדכונכם נקבעה פגישה עבור' : 'וכן עבור'} ${kidLabel(k)} ${teacherOf(k)}`, `בשעה ${speakTime(k.booking.start_min)}`);
        first = false;
    }
    for (const k of kids.filter(x => !x.booking)) out.push(...kidStatus(null, k));
    return out;
}

async function confirmBooking(env, n, c, kids, kid, duration, start) {
    if (c.reg.state !== 'open') return kidScreen(n, c, kids, kid, ['ההרשמה סגורה כרגע']);
    const limit = await windowEnd(env, c.tenant.id, c.meeting, kid.setup);
    try {
        await book(env, c.tenant.id, { meetingId: c.meeting.id, setup: kid.setup, studentId: kid.id, start, duration, source: 'phone', phone: c.phone || null, busy: siblingsBusy(kids, kid.id), limit });
    } catch (e) {
        if (e.code !== 'slot_taken') throw e;
        const { starts } = await freeStarts(env, c, kids, kid, duration);
        if (!starts.length) return kidScreen(n, c, kids, kid, ['השעה נתפסה הרגע ואין כרגע שעות פנויות נוספות']);
        return offer(n, c, kid, duration, starts.find(s => s >= start) ?? starts[0], ['השעה נתפסה הרגע, השעה הפנויה הקרובה היא']);
    }
    await log(env, c, 'book', kid.id, `${Math.floor(start / 60)}:${String(start % 60).padStart(2, '0')} · ${duration} דק׳`);
    return backToKids(env, n, c, ['הפגישה נקבעה בהצלחה', `ל${kid.first_name} ${teacherOf(kid)}`, `בשעה ${speakTime(start)}`]);
}
