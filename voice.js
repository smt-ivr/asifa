// ============================================================
//  voice.js — הקלטות לקו הטלפוני (למשל באידיש) במקום הקראה ממוחשבת
//
//  איך זה עובד: כל משפט / קטע קבוע שהקו אומר נמצא ברשימה (PHRASES). המוסד מקליט קטעים בממשק,
//  והקבצים עולים למערכת ימות שלו (UploadFile, עם הטוקן). כשהקו עונה — כל קטע שיש לו הקלטה
//  מושמע מהקובץ (f-), ומה שאין לו הקלטה (שמות ילדים ומלמדים, קטעים שלא הוקלטו) — בהקראה רגילה.
//  השכבה הזו עובדת על התשובה המוכנה של yemot.js, כך ששינוי ניסוח שם לא שובר כלום (פשוט חוזר להקראה).
//
//  GET    /voice                 הרשימה + מה הוקלט + הגדרות
//  PUT    /voice                 { enabled }   (החיבור לימות — yemot_conn.js, פעם אחת למוסד)
//  POST   /voice/upload          { key, data: base64 wav }
//  DELETE /voice/:key            הפסקת השמעה (הקובץ נשאר בימות)
//  GET    /voice/play/:key       השמעה בממשק (דרך השרת, הטוקן לא יוצא לדפדפן)
//  POST   /voice/sync            בדיקה מול ימות: מה קיים בפועל בתיקייה
// ============================================================
import { ApiError, badRequest, forbidden, readJson, str } from './http.js';
import { requireTenant } from './auth.js';
import { phoneSettings, PHONE_DEFAULTS } from './phone.js';
import { tenantToken, connStatus } from './yemot_conn.js';

// התיקייה במערכת ימות של המוסד שבה נשמרות ההקלטות — קבועה, לא צריך להגדיר
const FOLDER = 'asifa_voice';

const YM = 'https://www.call2all.co.il/ym/api/';
const MAX_UPLOAD = 8 * 1024 * 1024;

// ---------- רשימת הקטעים ----------
// [קבוצה, היכן נשמע, [קטעים]]  — קטע = מילים קבועות. משתנים (שמות, ספרות) לא כאן.
export const GROUPS = [
    ['פתיחה וזיהוי', 'תחילת השיחה', [
        'שלום', 'שלום למשפחת',
        'המספר שלכם חסוי ולכן לא ניתן לזהות אתכם לפי הטלפון',
        'כדי להמשיך נא הקישו את מספר תעודת הזהות של אחד מילדיכם הלומדים במוסד ובסיומו סולמית',
        'מספר תעודת הזהות שהוקש אינו רשום במערכת',
        'נא הקישו שוב את מספר תעודת הזהות של התלמיד, כולל ספרת הביקורת, ובסיומו סולמית',
        'מספר תעודת הזהות לא נמצא',
        'זוהה התלמיד',
        'כדי שבשיחות הבאות תזוהו אוטומטית, לשמירת מספר הטלפון שממנו אתם מתקשרים כטלפון של ההורים הקישו 1',
        'להמשך בלי לשמור הקישו 2',
        'מספר הטלפון נשמר בהצלחה, מעתה תזוהו אוטומטית',
        'לא נמצאו פגישות לקביעה עבור ילדיכם', 'לא נמצאו פגישות לקביעה עבור',
        'לא נמצאו ילדים המשתתפים באסיפה',
        'לפרטים נוספים נא לפנות למזכירות המוסד', 'נא לפנות למזכירות המוסד',
        'ההרשמה לאסיפת ההורים עדיין לא נפתחה', 'ההרשמה עבורכם תיפתח',
        'המערכת אינה מוגדרת עבור שלוחה זו'
    ]],
    ['בחירת ילד ומצב הפגישה', 'אחרי הפתיחה', [
        'לבחירת', 'הקישו', 'לשמיעת כל הפגישות ולסיום השיחה הקישו 9',
        'נקבעה פגישה', 'עדיין לא נקבעה פגישה', 'אצל המלמד', 'למשך',
        'לגבי', 'עדכנתם שלא תוכלו להגיע, המלמד ייצור עמכם קשר',
        'לקביעת פגישה הקישו', 'לקביעת פגישה בכל זאת הקישו', 'לשינוי שעת הפגישה הקישו', 'לביטול הפגישה הקישו',
        'אם לא תוכלו להגיע לאסיפה והמלמד ייצור עמכם קשר הקישו',
        'לחזרה לבחירת ילד הקישו כוכבית', 'לסיום הקישו 9', 'לחזרה הקישו כוכבית', 'בחירה לא תקינה',
        'אם לא תוכלו להגיע לאסיפה עם אף אחד מהילדים הקישו 0'
    ]],
    ['קביעת שעה', 'בקביעת פגישה', [
        'פגישה של', 'נא בחרו את השעה', 'לאישור הקישו 1', 'לקביעת פגישה של', 'לבחירה בפגישה של',
        'לשעה הפנויה הקרובה ביותר הקישו 1', 'להקשת שעה מועדפת הקישו 2', 'השעה הפנויה הקרובה ביותר',
        'הפגישה הוצעה מיד אחרי הפגישה של', 'הפגישה הוצעה מיד לפני הפגישה של',
        'הפגישות', 'מתקיימות משעה', 'עד שעה',
        'הקישו את השעה המועדפת עליכם ובסיום סולמית',
        'לדוגמה לשבע הקישו שבע וסולמית, לשבע וחצי הקישו שבע שלוש אפס וסולמית',
        'השעה שהוקשה אינה תקינה', 'השעה שביקשתם פנויה', 'השעה שביקשתם אינה פנויה, השעה הפנויה הקרובה אליה היא',
        'לאישור הפגישה הקישו 1', 'לשעה הפנויה הבאה הקישו 2', 'להקשת שעה אחרת הקישו 3',
        'השעה הפנויה הבאה', 'אין שעות פנויות מאוחרות יותר, חוזרים לשעה הפנויה הראשונה',
        'אין כרגע שעות פנויות', 'לפגישה באורך הזה',
        'הפגישה נקבעה בהצלחה', 'ההרשמה סגורה כרגע',
        'השעה נתפסה הרגע ואין כרגע שעות פנויות נוספות', 'השעה נתפסה הרגע, השעה הפנויה הקרובה היא'
    ]],
    ['ביטול ולא נוכל להגיע', 'במסך הילד', [
        'לאישור ביטול הפגישה של', 'שימו לב, הפגישה של', 'תבוטל',
        'שימו לב, כל הפגישות שנקבעו יבוטלו', 'לאישור שלא תוכלו להגיע לאסיפה עם אף אחד מהילדים, והמלמדים ייצרו עמכם קשר, הקישו 1',
        'העדכון נקלט, לא תגיעו לאסיפה עם אף אחד מהילדים, המלמדים ייצרו עמכם קשר',
        'לאישור שלא תוכלו להגיע לגבי', 'והמלמד ייצור עמכם קשר, הקישו 1',
        'העדכון נקלט, המלמד ייצור עמכם קשר', 'שימו לב, המספר שלכם חסוי ולכן נא לפנות גם למזכירות',
        'הפגישה של', 'בוטלה'
    ]],
    ['סיום', 'סוף השיחה', ['תודה ולהתראות', 'להתראות']],
    // המספרים, השעות והספרות לא מוקלטים — ימות משמיעה אותם בשפת השלוחה (language=de = יידיש)
    ['ימים', 'בהקראת תאריך ושעה', ['ביום', 'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת', 'בשעה', 'דקות', 'דקה']]
];

// הטקסטים שהמוסד עורך במסך הטלפון — ההקלטה שלהם לפי הנוסח שהיה בזמן ההקלטה
export const SETTING_TEXTS = [
    ['welcome_text', 'פתיחה'], ['closed_text', 'כשאין אסיפה פעילה'], ['locked_text', 'כשההרשמה נסגרה'],
    ['locked_note', 'משפט נוסף כשההרשמה נסגרה'], ['unknown_text', 'מספר לא מוכר']
];

// ---------- עזר ----------
const words = s => String(s || '').replace(/[.,\-=&"'`:;()\[\]{}!?׳״|_]/g, ' ').replace(/\s+/g, ' ').trim();
// מזהה יציב לפי הטקסט (FNV-1a) — הקלטה שייכת לנוסח מסוים
function hash(s) {
    let h = 0x811c9dc5;
    for (const ch of words(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(36);
}
const ENTRIES = GROUPS.flatMap(([group, where, list]) => list.map(t => ({ key: `p${hash(t)}`, text: t, group, where })));
const fileName = key => `asifa_${key}`;
const ivr = folder => `ivr2:/${String(folder || '').replace(/^\/+|\/+$/g, '')}`;

function voiceOf(tenant) {
    const v = phoneSettings(tenant).voice || {};
    return { enabled: !!v.enabled, folder: FOLDER, token: tenantToken(tenant) || '', have: v.have || {} };
}

// הטקסט הנוכחי של הגדרות המוסד (פתיחה עם שם המוסד וכו')
function settingText(tenant, key) {
    const s = phoneSettings(tenant);
    return String(s[key] || '').replace(/\{מוסד\}/g, tenant.name);
}

// כל הקטעים (גם שלא הוקלטו): [מילים, קובץ או null] — הארוך קודם.
// קטע ארוך שלא הוקלט נשאר שלם בהקראה, ולא חותכים ממנו מילה מוקלטת ("לחזרה לבחירת ילד" לא נשמע עם "לבחירת" מוקלט באמצע)
function recordedPhrases(tenant) {
    const v = voiceOf(tenant), out = [];
    for (const e of ENTRIES) out.push([words(e.text).split(' '), v.have[e.key] ? e.key : null]);
    for (const [k] of SETTING_TEXTS) {
        const t = settingText(tenant, k);
        if (t) out.push([words(t).split(' '), v.have[k] && v.have[k] === hash(t) ? k : null]);
    }
    return out.sort((a, b) => b[0].length - a[0].length);
}

// ---------- מספרים: ימות משמיעה אותם בשפת השלוחה ----------
// yemot.js אומר שעות ומספרים במילים ("שבע ועשר דקות") — כאן הם חוזרים למספרים (n-7 . n-10)
const UNITS = ['', 'אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע'];
const TEENS = ['עשר', 'אחת עשרה', 'שתים עשרה', 'שלוש עשרה', 'ארבע עשרה', 'חמש עשרה', 'שש עשרה', 'שבע עשרה', 'שמונה עשרה', 'תשע עשרה'];
const TENS = ['', '', 'עשרים', 'שלושים', 'ארבעים', 'חמישים'];
const NUM = new Map();
for (let n = 1; n < 60; n++) NUM.set(n < 10 ? UNITS[n] : n < 20 ? TEENS[n - 10] : (n % 10 ? `${TENS[Math.floor(n / 10)]} ו${UNITS[n % 10]}` : TENS[n / 10]), n);
NUM.set('שתי', 2).set('שתים', 2);
const TIME_AFTER = new Set(['בשעה', 'משעה', 'שעה']);
const UNIT = new Set(['דקות', 'דקה']);

// מספר במילים שמתחיל ב-toks[i] ("עשרים וחמש", "ועשר" כשמותר ו בהתחלה) -> [ערך, כמה מילים]
function numAt(toks, i, vav = false) {
    for (let len = 3; len >= 1; len--) {
        if (i + len > toks.length) continue;
        const w = toks.slice(i, i + len);
        if (vav) { if (!w[0].startsWith('ו') || w[0].length < 2) continue; w[0] = w[0].slice(1); }
        const v = NUM.get(w.join(' '));
        if (v) return [v, len];
    }
    return null;
}

// שעה אחרי "בשעה": "שבע" · "שבע ורבע" · "שבע וחצי" · "שבע ועשר דקות" · "רבע לשמונה"
function timeAt(toks, i) {
    if (toks[i] === 'רבע' && toks[i + 1] && toks[i + 1].startsWith('ל')) {
        const t = [toks[i + 1].slice(1), ...toks.slice(i + 2)];
        const h = numAt(t, 0);
        if (h && h[0] <= 12) return [[h[0] === 1 ? 12 : h[0] - 1, 45], 1 + h[1]];
    }
    const h = numAt(toks, i);
    if (!h || h[0] > 12) return null;
    let j = i + h[1], m = 0;
    if (toks[j] === 'ורבע') { m = 15; j++; }
    else if (toks[j] === 'וחצי') { m = 30; j++; }
    else { const mm = numAt(toks, j, true); if (mm) { m = mm[0]; j += mm[1]; if (UNIT.has(toks[j])) j++; } }
    return [[h[0], m], j - i];
}

// "t-לבחירת אלחנן הקישו 1" -> f-...לבחירת . t-אלחנן . f-...הקישו . n-1
function voiceItem(item, phrases, folder) {
    if (!item.startsWith('t-')) return [item];
    const toks = words(item.slice(2)).split(' ').filter(Boolean);
    const out = [];
    let tts = [];
    const flush = () => { if (tts.length) out.push(`t-${tts.join(' ')}`); tts = []; };
    const rec = key => { flush(); out.push(`f-/${folder}/${fileName(key)}`); };
    const unit = w => { const hit = phrases.find(([p]) => p.length === 1 && p[0] === w); if (hit && hit[1]) rec(hit[1]); else tts.push(w); };
    for (let i = 0; i < toks.length;) {
        const hit = phrases.find(([w]) => w.length <= toks.length - i && w.every((x, j) => toks[i + j] === x));
        // שעה: אחרי "בשעה" / "משעה" / "עד שעה"
        if (i > 0 && TIME_AFTER.has(toks[i - 1]) && !hit) {
            const t = timeAt(toks, i);
            if (t) { flush(); out.push(`n-${t[0][0]}`); if (t[0][1]) out.push(`n-${t[0][1]}`); i += t[1]; continue; }
        }
        if (hit && hit[1]) { rec(hit[1]); i += hit[0].length; continue; }
        if (hit) {   // קטע שלא הוקלט — נשאר שלם בהקראה (רק ספרות בו עוברות להשמעת מספרים)
            for (const w of hit[0]) { if (/^\d+$/.test(w)) { flush(); out.push(`n-${w}`); } else tts.push(w); }
            i += hit[0].length; continue;
        }
        // ספרה / מספר מקש
        if (/^\d+$/.test(toks[i])) { flush(); out.push(`n-${toks[i]}`); i++; continue; }
        // "דקה אחת"
        if (toks[i] === 'דקה' && toks[i + 1] === 'אחת') { flush(); out.push('n-1'); unit('דקה'); i += 2; continue; }
        // משך: "חמש דקות"
        const n = numAt(toks, i);
        if (n && UNIT.has(toks[i + n[1]])) { flush(); out.push(`n-${n[0]}`); unit(toks[i + n[1]]); i += n[1] + 1; continue; }
        tts.push(toks[i++]);
    }
    flush();
    return out;
}

// מקבל את התשובה של yemot.js: קטעים מוקלטים -> קבצים, מספרים ושעות -> השמעת מספרים של ימות
export async function applyVoice(res, tenant) {
    if (!tenant) return res;
    const v = voiceOf(tenant);
    if (!v.enabled) return res;
    const body = await res.text();
    const phrases = recordedPhrases(tenant);
    const folder = v.folder.replace(/^\/+|\/+$/g, '');
    const conv = msg => msg.split('.').flatMap(it => voiceItem(it, phrases, folder)).join('.');
    let out = body;
    let m;
    if ((m = /^read=([^=]*)=(.*)$/s.exec(body))) out = `read=${conv(m[1])}=${m[2]}`;
    else if ((m = /^id_list_message=([^&]*)(&.*)?$/s.exec(body))) out = `id_list_message=${conv(m[1])}${m[2] || ''}`;
    return new Response(out, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

// ---------- ימות ----------
async function ym(method, params, init) {
    let res;
    try { res = await fetch(`${YM}${method}?${new URLSearchParams(params)}`, init); } catch (e) { throw new ApiError(502, 'yemot_down', 'אין חיבור לשרת של ימות המשיח'); }
    const data = await res.json().catch(() => null);
    if (!data) throw new ApiError(502, 'yemot_bad', 'תשובה לא תקינה מימות המשיח');
    if (data.responseStatus !== 'OK') {
        const msg = String(data.message || data.exceptionMessage || '');
        if (/token|login|password|session/i.test(msg)) throw new ApiError(400, 'yemot_token', 'הטוקן של ימות המשיח אינו תקין או שפג תוקפו');
        throw new ApiError(502, 'yemot_error', `ימות המשיח: ${msg || data.responseStatus}`);
    }
    return data;
}

function canEdit(ctx) {
    requireTenant(ctx);
    if (ctx.role !== 'super' && ctx.tenant.phone_managed_by !== 'tenant') throw forbidden('הגדרות הטלפון של המוסד מנוהלות ע"י מנהל המערכת');
}

function ready(ctx) {
    canEdit(ctx);
    const v = voiceOf(ctx.tenant);
    if (!v.token) throw new ApiError(409, 'no_conn', 'המוסד עדיין לא מחובר למערכת ימות — לחצו "חיבור לימות"');
    return v;
}

async function saveVoice(env, ctx, voice) {
    const s = phoneSettings(ctx.tenant);
    s.voice = { enabled: voice.enabled, have: voice.have };   // הטוקן בחיבור של המוסד, התיקייה קבועה
    await env.DB.prepare('UPDATE tenants SET phone_settings = ? WHERE id = ?').bind(JSON.stringify(s), ctx.tenant.id).run();
    ctx.tenant = { ...ctx.tenant, phone_settings: JSON.stringify(s) };
}

const allKeys = tenant => [...ENTRIES.map(e => e.key), ...SETTING_TEXTS.map(([k]) => k)];

// ---------- API ----------
export async function getVoice(env, ctx) {
    canEdit(ctx);
    const v = voiceOf(ctx.tenant);
    const s = phoneSettings(ctx.tenant);
    const settingsRows = SETTING_TEXTS.map(([key, label]) => {
        const text = settingText(ctx.tenant, key);
        return { key, text, group: 'טקסטים מהגדרות הטלפון', where: label, recorded: !!v.have[key], stale: !!v.have[key] && v.have[key] !== hash(text), empty: !text };
    });
    return {
        enabled: v.enabled, conn: connStatus(ctx.tenant),
        rows: [...settingsRows, ...ENTRIES.map(e => ({ ...e, recorded: !!v.have[e.key] }))],
        groups: ['טקסטים מהגדרות הטלפון', ...GROUPS.map(g => g[0])],
        custom_texts: SETTING_TEXTS.some(([k]) => s[k] !== PHONE_DEFAULTS[k])
    };
}

export async function updateVoice(request, env, ctx) {
    canEdit(ctx);
    const b = await readJson(request);
    const v = voiceOf(ctx.tenant);
    if (b.enabled !== undefined) v.enabled = !!b.enabled;
    await saveVoice(env, ctx, v);
    return getVoice(env, ctx);
}

export async function uploadVoice(request, env, ctx) {
    const v = ready(ctx);
    const b = await readJson(request);
    const key = str(b.key, 40);
    if (!allKeys(ctx.tenant).includes(key)) throw badRequest('קטע לא מוכר');
    let bytes;
    try { bytes = Uint8Array.from(atob(String(b.data || '')), c => c.charCodeAt(0)); } catch (e) { throw badRequest('הקובץ לא התקבל כראוי'); }
    if (bytes.length < 100) throw badRequest('ההקלטה ריקה');
    if (bytes.length > MAX_UPLOAD) throw badRequest('ההקלטה ארוכה מדי');
    const form = new FormData();
    form.append('token', v.token);
    form.append('path', `${ivr(v.folder)}/${fileName(key)}.wav`);
    form.append('convertAudio', '1');
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), `${fileName(key)}.wav`);
    await ym('UploadFile', {}, { method: 'POST', body: form });
    const isSetting = SETTING_TEXTS.some(([k]) => k === key);
    v.have = { ...v.have, [key]: isSetting ? hash(settingText(ctx.tenant, key)) : true };
    await saveVoice(env, ctx, v);
    return { uploaded: key };
}

export async function deleteVoice(env, ctx, key) {
    canEdit(ctx);
    const v = voiceOf(ctx.tenant);
    const have = { ...v.have };
    delete have[key];
    await saveVoice(env, ctx, { ...v, have });
    return { removed: key };
}

export async function playVoice(env, ctx, key) {
    const v = ready(ctx);
    if (!allKeys(ctx.tenant).includes(key)) throw badRequest('קטע לא מוכר');
    const res = await fetch(`${YM}DownloadFile?${new URLSearchParams({ token: v.token, path: `${ivr(v.folder)}/${fileName(key)}.wav` })}`);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || /json|html/.test(type)) throw new ApiError(404, 'not_found', 'הקובץ לא נמצא בימות המשיח');
    return new Response(res.body, { headers: { 'Content-Type': type || 'audio/wav', 'Cache-Control': 'private, no-store' } });
}

// בדיקה מול ימות: מה שקיים בתיקייה נחשב מוקלט, מה שנמחק משם — יוצא
export async function syncVoice(env, ctx) {
    const v = ready(ctx);
    let files = [];
    try {
        const d = await ym('GetIVR2Dir', { token: v.token, path: ivr(v.folder), filesLimit: 3000 });
        files = (d.files || []).filter(f => f && f.exists !== false).map(f => String(f.name || '').replace(/\.[^.]+$/, ''));
    } catch (e) { if (e.code !== 'yemot_error') throw e; }
    const names = new Set(files);
    const have = {};
    for (const key of allKeys(ctx.tenant)) {
        if (!names.has(fileName(key))) continue;
        const isSetting = SETTING_TEXTS.some(([k]) => k === key);
        have[key] = isSetting ? (v.have[key] || hash(settingText(ctx.tenant, key))) : true;
    }
    await saveVoice(env, ctx, { ...v, have });
    return getVoice(env, ctx);
}
