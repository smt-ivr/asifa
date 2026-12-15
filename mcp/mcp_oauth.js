// ============================================================
//  mcp/mcp_oauth.js — חיבור OAuth 2.1 לשרת ה-MCP (נדרש ב-Gemini ובאפליקציות AI בדפדפן)
//  זרימה: האפליקציה פונה ל-/mcp ומקבלת 401 עם כתובת המטא-דאטה → נרשמת (/oauth/register)
//  → פותחת את דף האישור (/oauth/authorize) → המנהל נכנס עם המשתמש שלו ומאשר
//  → האפליקציה מקבלת קוד ומחליפה אותו במפתח (/oauth/token, עם PKCE S256).
//  רק מנהל-על יכול לאשר. המפתח שנוצר מופיע בלשונית "חיבור AI" ואפשר לבטל אותו שם.
// ============================================================
import { CORS, badRequest, forbidden, readJson, str } from '../http.js';
import { requireSuper } from '../auth.js';
import { getLocalTime } from '../time.js';
import { hashKey, newMcpKey } from './mcp_keys.js';

const CODE_MINUTES = 10;
const HEADERS = { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const out = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const oauthError = (error, description, status = 400) => out({ error, error_description: description }, status);
const random = (n = 32) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n)))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));

export const issuerOf = origin => `${origin}/asifa`;

// ---------- מטא-דאטה (RFC 9728 / RFC 8414) ----------
export function protectedResource(origin) {
    return out({
        resource: `${issuerOf(origin)}/mcp`,
        authorization_servers: [issuerOf(origin)],
        bearer_methods_supported: ['header'],
        scopes_supported: ['mcp'],
        resource_name: 'אסיפת הורים ורישום לפעוטון / גן'
    });
}

export function authServer(origin) {
    const iss = issuerOf(origin);
    return out({
        issuer: iss,
        authorization_endpoint: `${iss}/oauth/authorize`,
        token_endpoint: `${iss}/oauth/token`,
        registration_endpoint: `${iss}/oauth/register`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        scopes_supported: ['mcp'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256']
    });
}

// כתובת חזרה מותרת: https, או http רק למחשב המקומי (Gemini CLI וכד')
function validRedirect(u) {
    try {
        const x = new URL(u);
        if (x.hash) return false;
        return x.protocol === 'https:' || (x.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(x.hostname));
    } catch (e) { return false; }
}

// ---------- רישום לקוח (RFC 7591) — פתוח: הגישה עצמה דורשת אישור של מנהל-על ----------
export async function register(request, env) {
    let b;
    try { b = await request.json(); } catch (e) { return oauthError('invalid_client_metadata', 'JSON לא תקין'); }
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String) : [];
    if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) return oauthError('invalid_redirect_uri', 'כתובות החזרה אינן תקינות');
    const method = b.token_endpoint_auth_method || 'none';
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(method)) return oauthError('invalid_client_metadata', 'שיטת אימות לא נתמכת');
    const client_id = 'asifa_' + random(18);
    const secret = method === 'none' ? null : random(32);
    const name = str(b.client_name, 80) || 'אפליקציית AI';
    await env.DB.prepare('INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(client_id, secret ? await hashKey(secret) : null, name, JSON.stringify(uris), getLocalTime()).run();
    return out({
        client_id, ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris,
        token_endpoint_auth_method: method, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code']
    }, 201);
}

// לקוח ידני (מהלשונית "חיבור AI") — לאפליקציה שמבקשת מזהה וסוד. כתובות חזרה: כל https
export async function createManualClient(request, env, ctx) {
    requireSuper(ctx);
    const b = await readJson(request).catch(() => ({}));
    const client_id = 'asifa_' + random(18), secret = random(32);
    const name = str(b.name, 80) || 'Gemini';
    await env.DB.prepare('INSERT INTO oauth_clients (client_id, secret_hash, name, redirect_uris, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(client_id, await hashKey(secret), name, '[]', getLocalTime()).run();
    return { client_id, client_secret: secret, name };
}

async function loadClient(env, id, redirectUri) {
    const c = id ? await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(String(id)).first() : null;
    if (!c) throw badRequest('האפליקציה אינה רשומה (client_id לא מוכר)', 'invalid_client');
    const uris = JSON.parse(c.redirect_uris || '[]');
    const ok = uris.length ? uris.includes(redirectUri) : validRedirect(redirectUri) && redirectUri.startsWith('https:');
    if (!ok) throw badRequest('כתובת החזרה אינה מורשית לאפליקציה הזו', 'invalid_redirect_uri');
    return c;
}

// GET /api/oauth/check — לדף האישור: שם האפליקציה ובדיקת הפרמטרים (לפני הכניסה)
export async function checkAuthorize(env, url) {
    const q = url.searchParams;
    if (q.get('response_type') !== 'code') throw badRequest('response_type חייב להיות code');
    if (!q.get('code_challenge') || (q.get('code_challenge_method') || 'plain') !== 'S256') throw badRequest('נדרש PKCE (code_challenge_method=S256)');
    const c = await loadClient(env, q.get('client_id'), q.get('redirect_uri') || '');
    return { client_name: c.name, redirect_host: new URL(q.get('redirect_uri')).host };
}

// POST /api/oauth/approve — המנהל המחובר מאשר (או דוחה). מחזיר את כתובת החזרה לאפליקציה
export async function approve(request, env, ctx) {
    const b = await readJson(request);
    const q = new URLSearchParams(String(b.query || ''));
    const redirectUri = q.get('redirect_uri') || '';
    await checkAuthorize(env, new URL('https://x/?' + q.toString()));
    const back = new URL(redirectUri);
    if (q.get('state') != null) back.searchParams.set('state', q.get('state'));
    back.searchParams.set('iss', issuerOf(new URL(request.url).origin));
    if (b.deny) {
        back.searchParams.set('error', 'access_denied');
        return { redirect: back.toString() };
    }
    if (ctx.role !== 'super') throw forbidden('רק מנהל-על יכול לחבר אפליקציית AI');
    requireSuper(ctx);
    if (ctx.rule.rule_type !== 'user') throw forbidden('יש להיכנס עם שם משתמש או Google (לא לפי IP)');
    const code = random(32);
    const now = new Date();
    await env.DB.batch([
        env.DB.prepare('DELETE FROM oauth_codes WHERE expires_at < ?').bind(now.toISOString()),
        env.DB.prepare('INSERT INTO oauth_codes (code_hash, client_id, rule_id, redirect_uri, challenge, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
            .bind(await hashKey(code), q.get('client_id'), ctx.rule.id, redirectUri, q.get('code_challenge'), new Date(now.getTime() + CODE_MINUTES * 60000).toISOString())
    ]);
    back.searchParams.set('code', code);
    return { redirect: back.toString() };
}

// ---------- החלפת קוד / רענון (POST /oauth/token) ----------
async function readForm(request) {
    const type = request.headers.get('content-type') || '';
    if (type.includes('application/json')) return new URLSearchParams(Object.entries(await request.json().catch(() => ({}))).map(([k, v]) => [k, String(v)]));
    return new URLSearchParams(await request.text());
}

export async function token(request, env) {
    const f = await readForm(request);
    let clientId = f.get('client_id'), secret = f.get('client_secret');
    const basic = (request.headers.get('Authorization') || '').match(/^Basic\s+(.+)$/i);
    if (basic) {
        try {
            const [id, s] = atob(basic[1]).split(':').map(decodeURIComponent);
            clientId = clientId || id; secret = s;
        } catch (e) { return oauthError('invalid_client', 'אימות לקוח שגוי', 401); }
    }
    const client = clientId ? await env.DB.prepare('SELECT * FROM oauth_clients WHERE client_id = ?').bind(clientId).first() : null;
    if (!client) return oauthError('invalid_client', 'לקוח לא מוכר', 401);
    if (client.secret_hash && (!secret || await hashKey(secret) !== client.secret_hash)) return oauthError('invalid_client', 'סוד הלקוח שגוי', 401);

    const grant = f.get('grant_type');
    if (grant === 'authorization_code') {
        const code = f.get('code') || '';
        const row = await env.DB.prepare('SELECT * FROM oauth_codes WHERE code_hash = ?').bind(await hashKey(code)).first();
        if (row) await env.DB.prepare('DELETE FROM oauth_codes WHERE code_hash = ?').bind(row.code_hash).run();   // חד-פעמי
        if (!row || row.expires_at < new Date().toISOString() || row.client_id !== clientId) return oauthError('invalid_grant', 'הקוד אינו תקף או שפג תוקפו');
        if (f.get('redirect_uri') && f.get('redirect_uri') !== row.redirect_uri) return oauthError('invalid_grant', 'כתובת החזרה אינה תואמת');
        const verifier = f.get('code_verifier') || '';
        const calc = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
        if (!verifier || calc !== row.challenge) return oauthError('invalid_grant', 'אימות PKCE נכשל');
        const rule = await env.DB.prepare('SELECT * FROM access_rules WHERE id = ? AND active = 1 AND tenant_id IS NULL').bind(row.rule_id).first();
        if (!rule) return oauthError('invalid_grant', 'המשתמש המאשר אינו מנהל-על פעיל');
        const refresh = random(32);
        const { key } = await newMcpKey(env, rule.id, `${client.name} (OAuth)`, { client_id: clientId, refresh_hash: await hashKey(refresh) });
        return out({ access_token: key, token_type: 'Bearer', refresh_token: refresh, scope: 'mcp' });
    }
    if (grant === 'refresh_token') {
        const h = await hashKey(f.get('refresh_token') || '');
        const row = await env.DB.prepare(`SELECT k.id FROM mcp_keys k JOIN access_rules r ON r.id = k.rule_id
            WHERE k.refresh_hash = ? AND k.client_id = ? AND k.active = 1 AND r.active = 1 AND r.tenant_id IS NULL`).bind(h, clientId).first();
        if (!row) return oauthError('invalid_grant', 'אסימון הרענון אינו תקף');
        const refresh = random(32);
        const key = 'asifa_mcp_' + random(32);
        await env.DB.prepare('UPDATE mcp_keys SET key_hash = ?, key_hint = ?, refresh_hash = ? WHERE id = ?')
            .bind(await hashKey(key), key.slice(-4), await hashKey(refresh), row.id).run();
        return out({ access_token: key, token_type: 'Bearer', refresh_token: refresh, scope: 'mcp' });
    }
    return oauthError('unsupported_grant_type', 'סוג בקשה לא נתמך');
}

// נקודות הקצה הציבוריות של OAuth (בלי כניסה). מחזיר null אם הנתיב לא שייך לכאן
export async function handleOauthPublic(request, path, origin, pageHtml) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    if (/^\/\.well-known\/oauth-protected-resource(\/.*)?$/.test(path)) return protectedResource(origin);
    if (/^\/\.well-known\/(oauth-authorization-server|openid-configuration)$/.test(path)) return authServer(origin);
    if (path === '/oauth/authorize') return new Response(pageHtml, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });
    return null;
}
