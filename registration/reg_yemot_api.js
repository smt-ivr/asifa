// ============================================================
//  registration/reg_yemot_api.js — גישה לקבצים במערכת ימות המשיח (עם הטוקן מההגדרות)
//  GetIVR2Dir · UploadFile (convertAudio — כל פורמט שמע מומר ל-wav) · DownloadFile
//
//  GET  /registration/audio              מצב קבצי השמע של הרישום (קיים / חסר, אורך)
//  POST /registration/audio/upload       { key, data: base64, filename }  העלאה ישירה לימות
//  GET  /registration/audio/play?path=   השמעה (proxy, רק מתיקיית הקבצים / תיקיית ההקלטות)
//  GET  /registration/recordings         ההקלטות של שם הילד (תיקיית ההקלטות שבהגדרות)
// ============================================================
import { ApiError, badRequest, readJson, str } from '../http.js';
import { requireTenant } from '../auth.js';
import { regSettings, FILES } from './reg_settings.js';

const YM = 'https://www.call2all.co.il/ym/api/';
const MAX_UPLOAD = 15 * 1024 * 1024;

function tokenOf(ctx) {
    requireTenant(ctx);
    const s = regSettings(ctx.tenant);
    if (!s.yemot_token) throw new ApiError(409, 'no_token', 'לא הוגדר טוקן של ימות המשיח — הגדירו אותו במסך ההגדרות');
    return { s, token: s.yemot_token };
}

async function ym(method, params, init) {
    let res;
    try {
        res = await fetch(`${YM}${method}?${new URLSearchParams(params)}`, init);
    } catch (e) {
        throw new ApiError(502, 'yemot_down', 'אין חיבור לשרת של ימות המשיח');
    }
    const data = await res.json().catch(() => null);
    if (!data) throw new ApiError(502, 'yemot_bad', 'תשובה לא תקינה מימות המשיח');
    if (data.responseStatus !== 'OK') {
        const msg = String(data.message || data.exceptionMessage || '');
        if (/token|login|password|session/i.test(msg)) throw new ApiError(400, 'yemot_token', 'הטוקן של ימות המשיח אינו תקין או שפג תוקפו');
        throw new ApiError(502, 'yemot_error', `ימות המשיח: ${msg || data.responseStatus}`);
    }
    return data;
}

// "/9/1" -> "ivr2:/9/1" · "Trash/ApiVoice" -> "ivr2:/Trash/ApiVoice"
const ivr = folder => `ivr2:/${String(folder || '').replace(/^\/+|\/+$/g, '')}`;

// התיקייה שבה נמצאים קבצי השמע: תיקיית הבסיס, ואם אין — שלוחת הרישום
export function audioFolder(s) {
    return (s.files_base || s.ext_path || '').replace(/\/+$/, '');
}

async function listDir(token, folder) {
    const d = await ym('GetIVR2Dir', { token, path: ivr(folder), filesLimit: 2000 });
    return (d.files || []).filter(f => f && f.exists !== false);
}

// מצב הקבצים: לכל קובץ שמוגדר בהגדרות — קיים בימות או חסר
export async function audioStatus(env, ctx) {
    const { s, token } = tokenOf(ctx);
    const folder = audioFolder(s);
    if (!folder) throw badRequest('יש להגדיר את נתיב שלוחת הרישום בימות (או תיקיית קבצים) במסך ההגדרות');
    let files = [];
    try { files = await listDir(token, folder); } catch (e) { if (e.code !== 'yemot_error') throw e; }
    const byName = new Map(files.map(f => [String(f.name).replace(/\.[^.]+$/, '').toLowerCase(), f]));
    return {
        folder,
        files: FILES.map(([key, , label]) => {
            const name = s.files[key] || '';
            const external = /^[a-z]+-/i.test(name);   // m-1000 וכד' — לא קובץ בתיקייה
            const f = name && !external ? byName.get(name.toLowerCase()) : null;
            return { key, label, name, external, exists: !!f, duration: f ? f.durationStr || null : null, mtime: f ? f.mtime || null : null, what: f ? f.what : null };
        })
    };
}

export async function uploadAudio(request, env, ctx) {
    const { s, token } = tokenOf(ctx);
    const folder = audioFolder(s);
    if (!folder) throw badRequest('יש להגדיר את נתיב שלוחת הרישום בימות (או תיקיית קבצים) במסך ההגדרות');
    const body = await readJson(request);
    const key = str(body.key, 40);
    if (!FILES.some(([k]) => k === key)) throw badRequest('קובץ לא מוכר');
    const name = s.files[key];
    if (!name) throw badRequest('לא הוגדר שם קובץ לשלב הזה — הזינו שם ושמרו את ההגדרות לפני ההעלאה');
    if (/^[a-z]+-/i.test(name)) throw badRequest('לשלב הזה מוגדרת הודעת מערכת, לא קובץ להעלאה');
    let bytes;
    try { bytes = Uint8Array.from(atob(String(body.data || '')), c => c.charCodeAt(0)); } catch (e) { throw badRequest('הקובץ לא התקבל כראוי'); }
    if (!bytes.length) throw badRequest('הקובץ ריק');
    if (bytes.length > MAX_UPLOAD) throw badRequest('הקובץ גדול מדי (עד 15MB)');
    const ext = (/\.([a-z0-9]{2,4})$/i.exec(str(body.filename, 120)) || [])[1] || 'wav';
    const form = new FormData();
    form.append('token', token);
    form.append('path', `${ivr(folder)}/${name}.wav`);
    form.append('convertAudio', '1');
    form.append('file', new Blob([bytes]), `${name}.${ext.toLowerCase()}`);
    const d = await ym('UploadFile', {}, { method: 'POST', body: form });
    return { uploaded: true, key, path: d.path || `${folder}/${name}.wav` };
}

// השמעה דרך השרת (הטוקן לא יוצא לדפדפן). רק קבצים מתיקיית הקבצים או מתיקיית ההקלטות
export async function playAudio(env, ctx, url) {
    const { s, token } = tokenOf(ctx);
    const path = String(url.searchParams.get('path') || '');
    const allowed = [audioFolder(s), s.voice_folder].filter(Boolean).map(ivr);
    const norm = path.replace(/^ivr2:(?!\/)/, 'ivr2:/');
    if (!allowed.some(a => norm.startsWith(`${a}/`)) || norm.includes('..')) throw badRequest('נתיב לא מורשה');
    const res = await fetch(`${YM}DownloadFile?${new URLSearchParams({ token, path: norm })}`);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || /json|html/.test(type)) throw new ApiError(404, 'not_found', 'הקובץ לא נמצא בימות המשיח');
    return new Response(res.body, { headers: { 'Content-Type': type || 'audio/wav', 'Cache-Control': 'private, max-age=3600' } });
}

// ההקלטות שבתיקיית ההקלטות — עם הטלפון והשעה, להתאמה לרישומים בממשק
export async function listRecordings(env, ctx) {
    const { s, token } = tokenOf(ctx);
    if (!s.voice_folder) return { folder: '', files: [] };
    let files = [];
    try { files = await listDir(token, s.voice_folder); } catch (e) { if (e.code !== 'yemot_error') throw e; }
    return {
        folder: s.voice_folder,
        files: files.filter(f => f.fileType === 'AUDIO' || /\.(wav|mp3|ogg)$/i.test(f.name || ''))
            .map(f => ({ name: f.name, what: f.what, mtime: f.mtime || null, date: f.date || null, phone: f.phone || null, duration: f.durationStr || null }))
    };
}
