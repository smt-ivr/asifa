// ============================================================
//  worker.js — נקודת הכניסה
//    /asifa/            אתר הניהול (קבצי client/)
//    /asifa/api/...     API (JSON, Authorization: Bearer <token>)
//    /asifa/registration/   ממשק הרישום לפעוטון / גן (קבצי registration/client/)
//    /asifa/mcp             שרת MCP לעוזר AI (Gemini / Claude) — מפתח של מנהל-על
//    /asifa/api/yemot/<id>      קו אסיפת ההורים · /asifa/api/reg-yemot/<id>  קו הרישום
// ============================================================
import indexHtml from './client/index.html';
import stylesCss from './client/styles.css';
import loginCss from './client/login.css';
import mobileCss from './client/mobile.css';
import clientAppJs from './client/client-app.js';
import clientLoginJs from './client/client-login.js';
import clientHebdateJs from './client/client-hebdate.js';
import clientDashboardJs from './client/client-dashboard.js';
import clientStudentsJs from './client/client-students.js';
import clientClassesJs from './client/client-classes.js';
import clientMeetingsJs from './client/client-meetings.js';
import clientAdminJs from './client/client-admin.js';
import clientBookingsJs from './client/client-bookings.js';
import clientPhoneJs from './client/client-phone.js';
import clientVoiceJs from './client/client-voice.js';
import clientTzintukJs from './client/client-tzintuk.js';
import clientYemotConnJs from './client/client-yemot-conn.js';
import regIndexHtml from './registration/client/index.html';
import regCss from './registration/client/reg.css';
import regAppJs from './registration/client/client-reg-app.js';
import regListJs from './registration/client/client-reg-list.js';
import regFormJs from './registration/client/client-reg-form.js';
import regParentsJs from './registration/client/client-reg-parents.js';
import regSettingsJs from './registration/client/client-reg-settings.js';
import regAiJs from './registration/client/client-reg-ai.js';
import regOauthJs from './registration/client/client-oauth.js';
import oauthHtml from './registration/client/oauth.html';

import { CORS, json, errorResponse, notFound, ApiError } from './http.js';
import { logError, adminErrors, clearErrors, tenantErrors } from './errors.js';
import { ensureSchema } from './migrate.js';
import { login, loginGoogle, loginOptions, logout, authenticate, requireSuper } from './auth.js';
import { listTenants, createTenant, updateTenant, deleteTenant, listAccess, createAccess, updateAccess, deleteAccess, loginLog, welcomeEmail, previewTemplate, testMail } from './admin.js';
import { getSettings, updateSettings } from './settings.js';
import { listClasses, createClass, updateClass, deleteClass } from './classes.js';
import { listStudents, createStudent, updateStudent, deleteStudent, deleteStudents, importStudents } from './students.js';
import { listMeetings, createMeeting, meetingDetails, updateMeeting, deleteMeeting } from './meetings.js';
import { listRules, addRule, deleteRule } from './rules.js';
import { dashboard } from './dashboard.js';
import { getPhoneSettings, updatePhoneSettings, meetingBookings, deleteBooking, updateAbsence, addAbsence, removeAbsence, autofill, getCompact, applyCompact, undoOp, callLog, addBlock, removeBlock, freeTimes, adminBook } from './phone.js';
import { handleYemot, findTenant } from './yemot.js';
import { getConn, setConn, clearConn } from './yemot_conn.js';
import { getTzintuk, setExclude, sendTzintuk } from './tzintuk.js';
import { applyVoice, getVoice, updateVoice, uploadVoice, deleteVoice, playVoice, syncVoice } from './voice.js';
import { handleRegYemot, exitTo } from './registration/reg_yemot.js';
import { getRegSettings, updateRegSettings, regSettings } from './registration/reg_settings.js';
import { audioStatus, uploadAudio, disableAudio, playAudio, listRecordings } from './registration/reg_yemot_api.js';
import { handleMcp } from './mcp/mcp_server.js';
import { listMcpKeys, createMcpKey, deleteMcpKey } from './mcp/mcp_keys.js';
import { handleOauthPublic, authServer, protectedResource, register as oauthRegister, token as oauthToken, checkAuthorize, approve as oauthApprove, createManualClient } from './mcp/mcp_oauth.js';
import { listRegistrations, createRegistration, updateRegistration, deleteRegistration, listParents, createParent, updateParent, deleteParent, deleteParents, importParents, regCalls } from './registration/reg_api.js';

const API_VERSION = '2.0.0';
const BASE = '/asifa';

const JS = 'application/javascript', CSS = 'text/css';
const FILES = {
    '/styles.css': [stylesCss, CSS],
    '/login.css': [loginCss, CSS],
    '/mobile.css': [mobileCss, CSS],
    '/client-app.js': [clientAppJs, JS],
    '/client-login.js': [clientLoginJs, JS],
    '/client-hebdate.js': [clientHebdateJs, JS],
    '/client-dashboard.js': [clientDashboardJs, JS],
    '/client-students.js': [clientStudentsJs, JS],
    '/client-classes.js': [clientClassesJs, JS],
    '/client-meetings.js': [clientMeetingsJs, JS],
    '/client-admin.js': [clientAdminJs, JS],
    '/client-bookings.js': [clientBookingsJs, JS],
    '/client-phone.js': [clientPhoneJs, JS],
    '/client-voice.js': [clientVoiceJs, JS],
    '/client-tzintuk.js': [clientTzintukJs, JS],
    '/client-yemot-conn.js': [clientYemotConnJs, JS]
};
// גרסת המערכת — כל עדכון (קטן או גדול) מעלה את הספרה האחרונה באחת: 1.0.3 -> 1.0.4 -> 1.0.5 ...
// הדף בודק אותה כל 30 שניות ומציע לרענן כשהיא השתנתה.
const APP_VERSION = '1.0.9';
const clientVersion = () => APP_VERSION;
const REG_FILES = {
    '/reg.css': [regCss, CSS],
    '/client-reg-app.js': [regAppJs, JS],
    '/client-reg-list.js': [regListJs, JS],
    '/client-reg-form.js': [regFormJs, JS],
    '/client-reg-parents.js': [regParentsJs, JS],
    '/client-reg-settings.js': [regSettingsJs, JS],
    '/client-reg-ai.js': [regAiJs, JS],
    '/client-oauth.js': [regOauthJs, JS]
};

// [שיטה, נתיב, פעולה(request, env, ctx, params, url)] — כולם דורשים כניסה
const ROUTES = [
    ['GET', /^\/admin\/errors$/, (r, e, c, p, u) => adminErrors(e, c, u)],
    ['DELETE', /^\/admin\/errors$/, (r, e, c, p, u) => clearErrors(e, c, u)],
    ['GET', /^\/errors$/, (r, e, c, p, u) => tenantErrors(e, c, u)],
    ['GET', /^\/auth\/me$/, (r, e, c) => c.user],
    ['POST', /^\/auth\/logout$/, (r, e) => logout(r, e)],

    ['GET', /^\/admin\/tenants$/, (r, e, c) => listTenants(e, c)],
    ['POST', /^\/admin\/tenants$/, (r, e, c) => createTenant(r, e, c)],
    ['PUT', /^\/admin\/tenants\/(\d+)$/, (r, e, c, p) => updateTenant(r, e, c, +p[1])],
    ['DELETE', /^\/admin\/tenants\/(\d+)$/, (r, e, c, p) => deleteTenant(r, e, c, +p[1])],
    ['GET', /^\/admin\/access$/, (r, e, c, p, u) => listAccess(e, c, u)],
    ['POST', /^\/admin\/access$/, (r, e, c) => createAccess(r, e, c)],
    ['PUT', /^\/admin\/access\/(\d+)$/, (r, e, c, p) => updateAccess(r, e, c, +p[1])],
    ['DELETE', /^\/admin\/access\/(\d+)$/, (r, e, c, p) => deleteAccess(e, c, +p[1])],
    ['POST', /^\/admin\/access\/(\d+)\/welcome$/, (r, e, c, p) => welcomeEmail(r, e, c, +p[1])],
    ['GET', /^\/admin\/settings$/, (r, e, c) => getSettings(e, c)],
    ['PUT', /^\/admin\/settings$/, (r, e, c) => updateSettings(r, e, c)],
    ['POST', /^\/admin\/settings\/preview$/, (r, e, c) => previewTemplate(r, e, c)],
    ['POST', /^\/admin\/settings\/test-mail$/, (r, e, c) => testMail(r, e, c)],
    ['GET', /^\/admin\/mcp-keys$/, (r, e, c) => listMcpKeys(e, c)],
    ['POST', /^\/admin\/mcp-keys$/, (r, e, c) => createMcpKey(r, e, c)],
    ['DELETE', /^\/admin\/mcp-keys\/(\d+)$/, (r, e, c, p) => deleteMcpKey(e, c, +p[1])],
    ['POST', /^\/admin\/oauth-clients$/, (r, e, c) => createManualClient(r, e, c)],
    ['POST', /^\/oauth\/approve$/, (r, e, c) => oauthApprove(r, e, c)],
    ['GET', /^\/admin\/login-log$/, (r, e, c) => loginLog(e, c)],
    ['GET', /^\/admin\/my-ip$/, (r, e, c) => { requireSuper(c); return { ip: r.headers.get('cf-connecting-ip') || '' }; }],

    ['GET', /^\/dashboard$/, (r, e, c) => dashboard(e, c)],

    ['GET', /^\/classes$/, (r, e, c) => listClasses(e, c)],
    ['POST', /^\/classes$/, (r, e, c) => createClass(r, e, c)],
    ['PUT', /^\/classes\/(\d+)$/, (r, e, c, p) => updateClass(r, e, c, +p[1])],
    ['DELETE', /^\/classes\/(\d+)$/, (r, e, c, p) => deleteClass(e, c, +p[1])],

    ['GET', /^\/students$/, (r, e, c, p, u) => listStudents(e, c, u)],
    ['POST', /^\/students$/, (r, e, c) => createStudent(r, e, c)],
    ['POST', /^\/students\/import$/, (r, e, c) => importStudents(r, e, c)],
    ['POST', /^\/students\/delete$/, (r, e, c) => deleteStudents(r, e, c)],
    ['PUT', /^\/students\/(\d+)$/, (r, e, c, p) => updateStudent(r, e, c, +p[1])],
    ['DELETE', /^\/students\/(\d+)$/, (r, e, c, p) => deleteStudent(e, c, +p[1])],

    ['GET', /^\/meetings$/, (r, e, c) => listMeetings(e, c)],
    ['POST', /^\/meetings$/, (r, e, c) => createMeeting(r, e, c)],
    ['GET', /^\/meetings\/(\d+)$/, (r, e, c, p) => meetingDetails(e, c, +p[1])],
    ['PUT', /^\/meetings\/(\d+)$/, (r, e, c, p) => updateMeeting(r, e, c, +p[1])],
    ['DELETE', /^\/meetings\/(\d+)$/, (r, e, c, p) => deleteMeeting(e, c, +p[1])],
    ['GET', /^\/meetings\/(\d+)\/rules$/, (r, e, c, p) => listRules(e, c, +p[1])],
    ['POST', /^\/meetings\/(\d+)\/rules$/, (r, e, c, p) => addRule(r, e, c, +p[1])],
    ['DELETE', /^\/meetings\/(\d+)\/rules\/(\d+)$/, (r, e, c, p) => deleteRule(e, c, +p[1], +p[2])],
    ['GET', /^\/meetings\/(\d+)\/bookings$/, (r, e, c, p) => meetingBookings(e, c, +p[1])],
    ['DELETE', /^\/meetings\/(\d+)\/bookings\/(\d+)$/, (r, e, c, p) => deleteBooking(e, c, +p[1], +p[2])],
    ['POST', /^\/meetings\/(\d+)\/bookings$/, (r, e, c, p) => adminBook(r, e, c, +p[1])],
    ['GET', /^\/meetings\/(\d+)\/free$/, (r, e, c, p, u) => freeTimes(e, c, +p[1], u)],
    ['POST', /^\/meetings\/(\d+)\/blocks$/, (r, e, c, p) => addBlock(r, e, c, +p[1])],
    ['DELETE', /^\/meetings\/(\d+)\/blocks$/, (r, e, c, p) => removeBlock(r, e, c, +p[1])],
    ['POST', /^\/meetings\/(\d+)\/ops\/(\d+)\/undo$/, (r, e, c, p) => undoOp(e, c, +p[1], +p[2])],
    ['POST', /^\/meetings\/(\d+)\/autofill$/, (r, e, c, p) => autofill(r, e, c, +p[1])],
    ['GET', /^\/meetings\/(\d+)\/compact$/, (r, e, c, p, u) => getCompact(e, c, +p[1], u)],
    ['POST', /^\/meetings\/(\d+)\/compact$/, (r, e, c, p) => applyCompact(r, e, c, +p[1])],
    ['POST', /^\/meetings\/(\d+)\/absences$/, (r, e, c, p) => addAbsence(r, e, c, +p[1])],
    ['DELETE', /^\/meetings\/(\d+)\/absences\/(\d+)$/, (r, e, c, p) => removeAbsence(e, c, +p[1], +p[2])],
    ['PUT', /^\/meetings\/(\d+)\/absences\/(\d+)$/, (r, e, c, p) => updateAbsence(r, e, c, +p[1], +p[2])],

    ['GET', /^\/phone-settings$/, (r, e, c) => getPhoneSettings(e, c)],
    ['GET', /^\/yemot-conn$/, (r, e, c) => getConn(e, c)],
    ['PUT', /^\/yemot-conn$/, (r, e, c) => setConn(r, e, c)],
    ['DELETE', /^\/yemot-conn$/, (r, e, c) => clearConn(e, c)],
    ['GET', /^\/tzintuk$/, (r, e, c, p, u) => getTzintuk(e, c, u)],
    ['PUT', /^\/tzintuk\/exclude$/, (r, e, c) => setExclude(r, e, c)],
    ['POST', /^\/tzintuk\/send$/, (r, e, c) => sendTzintuk(r, e, c)],
    ['GET', /^\/voice$/, (r, e, c) => getVoice(e, c)],
    ['PUT', /^\/voice$/, (r, e, c) => updateVoice(r, e, c)],
    ['POST', /^\/voice\/upload$/, (r, e, c) => uploadVoice(r, e, c)],
    ['POST', /^\/voice\/sync$/, (r, e, c) => syncVoice(e, c)],
    ['GET', /^\/voice\/play\/(\w+)$/, (r, e, c, m) => playVoice(e, c, m[1])],
    ['DELETE', /^\/voice\/(\w+)$/, (r, e, c, m) => deleteVoice(e, c, m[1])],
    ['PUT', /^\/phone-settings$/, (r, e, c) => updatePhoneSettings(r, e, c)],
    ['GET', /^\/calls$/, (r, e, c) => callLog(e, c)],

    // רישום לפעוטון / גן (registration/)
    ['GET', /^\/registration$/, (r, e, c) => listRegistrations(e, c)],
    ['POST', /^\/registration$/, (r, e, c) => createRegistration(r, e, c)],
    ['GET', /^\/registration\/settings$/, (r, e, c) => getRegSettings(e, c)],
    ['PUT', /^\/registration\/settings$/, (r, e, c) => updateRegSettings(r, e, c)],
    ['GET', /^\/registration\/calls$/, (r, e, c) => regCalls(e, c)],
    ['GET', /^\/registration\/audio$/, (r, e, c) => audioStatus(e, c)],
    ['POST', /^\/registration\/audio\/upload$/, (r, e, c) => uploadAudio(r, e, c)],
    ['DELETE', /^\/registration\/audio\/(\w+)$/, (r, e, c, p) => disableAudio(e, c, p[1])],
    ['GET', /^\/registration\/audio\/play$/, (r, e, c, p, u) => playAudio(e, c, u)],
    ['GET', /^\/registration\/recordings$/, (r, e, c) => listRecordings(e, c)],
    ['GET', /^\/registration\/parents$/, (r, e, c) => listParents(e, c)],
    ['POST', /^\/registration\/parents$/, (r, e, c) => createParent(r, e, c)],
    ['POST', /^\/registration\/parents\/import$/, (r, e, c) => importParents(r, e, c)],
    ['POST', /^\/registration\/parents\/delete$/, (r, e, c) => deleteParents(r, e, c)],
    ['PUT', /^\/registration\/parents\/(\d+)$/, (r, e, c, p) => updateParent(r, e, c, +p[1])],
    ['DELETE', /^\/registration\/parents\/(\d+)$/, (r, e, c, p) => deleteParent(e, c, +p[1])],
    ['PUT', /^\/registration\/(\d+)$/, (r, e, c, p) => updateRegistration(r, e, c, +p[1])],
    ['DELETE', /^\/registration\/(\d+)$/, (r, e, c, p) => deleteRegistration(e, c, +p[1])]
];

async function handleApi(request, env, path, url) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    await ensureSchema(env);
    if (path === '' || path === '/') return json({ name: 'asifa', version: API_VERSION });
    if (path === '/auth/login' && request.method === 'POST') return json(await login(request, env));
    if (path === '/auth/google' && request.method === 'POST') return json(await loginGoogle(request, env));
    if (path === '/auth/options' && request.method === 'GET') return json(await loginOptions(env));
    if (path === '/oauth/check' && request.method === 'GET') return json(await checkAuthorize(env, url));
    for (const [method, re, handler] of ROUTES) {
        if (method !== request.method) continue;
        const p = re.exec(path);
        if (!p) continue;
        const ctx = await authenticate(request, env);
        const out = await handler(request, env, ctx, p, url);
        return out instanceof Response ? out : json(out);   // קובץ (השמעת שמע) עובר כפי שהוא
    }
    throw notFound('הנתיב לא נמצא');
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        let path = url.pathname;
        if (path === BASE) return Response.redirect(`${url.origin}${BASE}/`, 301);
        // מטא-דאטה של OAuth בשורש הדומיין (RFC 8414 / 9728): /.well-known/<סוג>/asifa...
        const wk = /^\/\.well-known\/(oauth-authorization-server|openid-configuration|oauth-protected-resource)\/asifa(\/mcp)?\/?$/.exec(path);
        if (wk) return wk[1] === 'oauth-protected-resource' ? protectedResource(url.origin) : authServer(url.origin);
        if (!path.startsWith(`${BASE}/`)) return new Response('Not found', { status: 404 });
        path = path.slice(BASE.length);

        // שלוחות ימות המשיח (טקסט, בלי כניסה):
        //   /asifa/api/yemot/<מזהה מוסד>      קו אסיפת ההורים
        //   /asifa/api/reg-yemot/<מזהה מוסד>  קו הרישום לפעוטון / גן
        const ym = /^\/api\/(yemot|reg-yemot)(?:\/(\d+))?\/?$/.exec(path);
        if (ym) {
            const reg = ym[1] === 'reg-yemot';
            try {
                await ensureSchema(env);
                if (request.method === 'POST') {
                    try {
                        const form = await request.formData();
                        for (const [k, v] of form.entries()) if (!url.searchParams.has(k)) url.searchParams.append(k, String(v));
                    } catch (e) { /* גוף ריק */ }
                }
                return reg ? await handleRegYemot(url, env, ym[2], ctx) : await applyVoice(await handleYemot(url, env, ym[2]), await findTenant(env, url, ym[2]));
            } catch (e) {
                console.error(ym[1], e && e.stack || e);
                const params = [...url.searchParams.entries()].filter(([k]) => !/token|password/i.test(k)).map(([k, v]) => `${k}=${v}`).join('&');
                await logError(env, { level: 'error', source: ym[1], tenantId: parseInt(ym[2], 10) || null, message: `תקלה בשיחה: ${e && e.message || e}`, details: `${params}\n\n${e && e.stack || ''}` });
                if (reg) {
                    // בקו הרישום אין הקראה ממוחשבת — בתקלה עוברים לשלוחת היציאה
                    let folder = '/3';
                    try { const t = await findTenant(env, url, ym[2]); if (t) folder = regSettings(t).exit_folder; } catch (er) { /* ignore */ }
                    return exitTo(folder);
                }
                return new Response('id_list_message=t-אירעה תקלה זמנית במערכת נסו שוב מאוחר יותר&go_to_folder=hangup', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
            }
        }

        // OAuth לחיבור אפליקציות AI (Gemini): מטא-דאטה, דף האישור, רישום לקוח והחלפת קוד במפתח
        if (path.startsWith('/.well-known/') || path.startsWith('/oauth/')) {
            try {
                const pub = await handleOauthPublic(request, path, url.origin, oauthHtml);
                if (pub) return pub;
                if (request.method === 'POST' && (path === '/oauth/register' || path === '/oauth/token')) {
                    await ensureSchema(env);
                    return path === '/oauth/register' ? await oauthRegister(request, env) : await oauthToken(request, env);
                }
            } catch (e) { return errorResponse(e); }
        }

        // שרת MCP לחיבור עוזר AI (מפתח של מנהל-על): /asifa/mcp
        if (path === '/mcp' || path === '/mcp/') {
            try { return await handleMcp(request, env); } catch (e) { return errorResponse(e); }
        }

        // ממשק הרישום: /asifa/registration/
        if (path === '/registration') return Response.redirect(`${url.origin}${BASE}/registration/`, 301);
        if (path.startsWith('/registration/')) {
            const f = REG_FILES[path.slice('/registration'.length)];
            const body = f ? f[0] : regIndexHtml;
            const type = f ? f[1] : 'text/html';
            return new Response(body, { headers: { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' } });
        }

        if (path === '/api' || path.startsWith('/api/')) {
            try {
                return await handleApi(request, env, path.slice(4), url);
            } catch (e) {
                // תקלות שרת (לא שגיאות קלט רגילות) נרשמות ביומן השגיאות שבממשק
                if (!(e instanceof ApiError)) {
                    const t = parseInt(request.headers.get('X-Tenant') || '', 10) || null;
                    await logError(env, { level: 'error', source: 'api', tenantId: t, message: `תקלה באתר: ${e && e.message || e}`, details: `${request.method} ${url.pathname}\n\n${e && e.stack || ''}` });
                }
                return errorResponse(e);
            }
        }
        if (path === '/version') return new Response(JSON.stringify({ v: clientVersion() }), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
        const file = FILES[path];
        if (file) return new Response(file[0], { headers: { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' } });
        return new Response(indexHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' } });
    }
};
