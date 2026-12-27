// ============================================================
//  voice.js — הקלטות לקו הטלפוני (למשל באידיש) במקום הקראה ממוחשבת
//
//  איך זה עובד: כל משפט / קטע קבוע שהקו אומר נמצא ברשימה (PHRASES). המוסד מקליט קטעים בממשק,
//  והקבצים עולים למערכת ימות שלו (UploadFile, עם הטוקן). כשהקו עונה — כל קטע שיש לו הקלטה
//  מושמע מהקובץ (f-), ומה שאין לו הקלטה (שמות ילדים ומלמדים, קטעים שלא הוקלטו) — בהקראה רגילה.
//  השכבה הזו עובדת על התשובה המוכנה של yemot.js, כך ששינוי ניסוח שם לא שובר כלום (פשוט חוזר להקראה).
//
//  GET    /voice                 הרשימה + מה הוקלט + הגדרות
//  PUT    /voice                 { enabled, folder, yemot_token, clear_token }
//  POST   /voice/upload          { key, data: base64 wav }
//  DELETE /voice/:key            הפסקת השמעה (הקובץ נשאר בימות)
//  GET    /voice/play/:key       השמעה בממשק (דרך השרת, הטוקן לא יוצא לדפדפן)
//  POST   /voice/sync            בדיקה מול ימות: מה קיים בפועל בתיקייה
// ============================================================
import { ApiError, badRequest, forbidden, readJson, str } from './http.js';
import { requireTenant } from './auth.js';
import { phoneSettings, PHONE_DEFAULTS } from './phone.js';

const YM = 'https://www.call2all.co.il/ym/api/';
const MAX_UPLOAD = 8 * 1024 * 1024;

// ---------- רשימת הקטעים ----------
// [קבוצה, היכן נשמע, [קטעים]]  — קטע = מילים קבועות. משתנים (שמות, ספרות) לא כאן.
const HOUR_WORDS = ['אחת', 'שתיים', 'שלוש', 'ארבע', 'חמש', 'שש', 'שבע', 'שמונה', 'תשע', 'עשר', 'אחת עשרה', 'שתים עשרה'];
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
        'לחזרה לבחירת ילד הקישו כוכבית', 'לסיום הקישו 9', 'לחזרה הקישו כוכבית', 'בחירה לא תקינה'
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
        'לאישור שלא תוכלו להגיע לגבי', 'והמלמד ייצור עמכם קשר, הקישו 1',
        'העדכון נקלט, המלמד ייצור עמכם קשר', 'שימו לב, המספר שלכם חסוי ולכן נא לפנות גם למזכירות',
        'הפגישה של', 'בוטלה'
    ]],
    ['סיום', 'סוף השיחה', ['תודה ולהתראות', 'להתראות']],
    ['ימים ושעות', 'בכל הקראת תאריך ושעה', [
        'ביום', 'ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת', 'בשעה',
        ...HOUR_WORDS, ...HOUR_WORDS.map(h => `רבע ל${h}`), 'ורבע', 'וחצי',
        'וחמש', 'ועשר', 'ועשרים', 'ועשרים וחמש', 'ושלושים וחמש', 'וארבעים', 'וחמישים', 'וחמישים וחמש',
        'דקות', 'דקה אחת', 'שתי דקות', 'חמש עשרה', 'עשרים', 'עשרים וחמש', 'שלושים'
    ]],
    ['ספרות', 'במספרי מקשים ("הקישו 3")', ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']]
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
    return { enabled: !!v.enabled, folder: v.folder || '', token: v.token || '', have: v.have || {} };
}

// הטקסט הנוכחי של הגדרות המוסד (פתיחה עם שם המוסד וכו')
function settingText(tenant, key) {
    const s = phoneSettings(tenant);
    return String(s[key] || '').replace(/\{מוסד\}/g, tenant.name);
}

// כל הקטעים שהוקלטו (ובתוקף) למוסד: [מילים, קובץ]
function recordedPhrases(tenant) {
    const v = voiceOf(tenant), out = [];
    for (const e of ENTRIES) if (v.have[e.key]) out.push([words(e.text).split(' '), e.key]);
    for (const [k] of SETTING_TEXTS) {
        const t = settingText(tenant, k);
        if (t && v.have[k] && v.have[k] === hash(t)) out.push([words(t).split(' '), k]);
    }
    return out.sort((a, b) => b[0].length - a[0].length);
}

// "t-לבחירת אלחנן הקישו 1" -> f-/folder/asifa_pX . t-אלחנן . f-...הקישו . f-...1
function voiceItem(item, phrases, folder) {
    if (!item.startsWith('t-')) return [item];
    const toks = words(item.slice(2)).split(' ').filter(Boolean);
    const out = [];
    let tts = [];
    const flush = () => { if (tts.length) out.push(`t-${tts.join(' ')}`); tts = []; };
    for (let i = 0; i < toks.length;) {
        const hit = phrases.find(([w]) => w.length <= toks.length - i && w.every((x, j) => toks[i + j] === x));
        if (hit) { flush(); out.push(`f-/${folder}/${fileName(hit[1])}`); i += hit[0].length; }
        else tts.push(toks[i++]);
    }
    flush();
    return out;
}

// מקבל את התשובה של yemot.js ומחליף קטעים מוקלטים בקבצים
export async function applyVoice(res, tenant) {
    if (!tenant) return res;
    const v = voiceOf(tenant);
    if (!v.enabled || !v.folder) return res;
    const body = await res.text();
    const phrases = recordedPhrases(tenant);
    if (!phrases.length) return new Response(body, res);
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
    if (!v.token) throw new ApiError(409, 'no_token', 'לא הוגדר טוקן של ימות המשיח — הגדירו אותו למעלה ושמרו');
    if (!v.folder) throw badRequest('יש להגדיר את התיקייה בימות שבה יישמרו ההקלטות');
    return v;
}

async function saveVoice(env, ctx, voice) {
    const s = phoneSettings(ctx.tenant);
    s.voice = voice;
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
        enabled: v.enabled, folder: v.folder, token_set: !!v.token, token_hint: v.token ? `••••${v.token.slice(-4)}` : '',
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
    if (b.folder !== undefined) {
        const f = str(b.folder, 80).replace(/\\/g, '/').replace(/^ivr2:/, '').replace(/^\/+|\/+$/g, '');
        if (f && !/^[A-Za-z0-9_\/-]+$/.test(f)) throw badRequest('נתיב התיקייה יכול להכיל רק ספרות, אותיות באנגלית וסלש, למשל 7/voice');
        v.folder = f;
    }
    if (b.yemot_token) {
        const tk = str(b.yemot_token, 200).replace(/\s/g, '');
        if (tk.length < 8) throw badRequest('הטוקן קצר מדי');
        v.token = tk;
    }
    if (b.clear_token) v.token = '';
    if (v.enabled && !v.folder) throw badRequest('כדי להפעיל הקלטות יש להגדיר תיקייה בימות');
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
