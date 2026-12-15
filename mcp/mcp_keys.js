// ============================================================
//  mcp/mcp_keys.js — מפתחות הגישה לשרת ה-MCP (מנהל-על בלבד)
//  GET    /admin/mcp-keys          המפתחות של המנהל המחובר + כתובת השרת
//  POST   /admin/mcp-keys          { name }  יוצר מפתח — מוצג פעם אחת בלבד
//  DELETE /admin/mcp-keys/:id      ביטול מפתח
//  המפתח נשמר כגיבוב SHA-256; בכל קריאה נבדק שהמנהל שיצר אותו עדיין פעיל ומנהל-על.
// ============================================================
import { readJson, str, badRequest, notFound, unauthorized } from '../http.js';
import { requireSuper } from '../auth.js';
import { getLocalTime } from '../time.js';
import { getConfig } from '../settings.js';

const PREFIX = 'asifa_mcp_';
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const hashKey = async key => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)));

export async function mcpUrl(env) {
    const site = (await getConfig(env)).site_url || 'https://smti.uk/asifa/';
    return `${site.replace(/\/$/, '')}/mcp`;
}

export async function listMcpKeys(env, ctx) {
    requireSuper(ctx);
    const { results } = await env.DB.prepare('SELECT id, name, key_hint, active, last_used_at, created_at FROM mcp_keys WHERE rule_id = ? ORDER BY id DESC').bind(ctx.rule.id).all();
    return { url: await mcpUrl(env), keys: results };
}

// יצירת מפתח (גם מ-OAuth): מחזיר את המפתח הגלוי — נשמר רק הגיבוב
export async function newMcpKey(env, ruleId, name, extra = {}) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = PREFIX + btoa(String.fromCharCode(...raw)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' }[c]));
    await env.DB.prepare('INSERT INTO mcp_keys (rule_id, name, key_hash, key_hint, active, created_at, client_id, refresh_hash) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
        .bind(ruleId, name, await hashKey(key), key.slice(-4), getLocalTime(), extra.client_id || null, extra.refresh_hash || null).run();
    return { key };
}

export async function createMcpKey(request, env, ctx) {
    requireSuper(ctx);
    if (ctx.rule.rule_type !== 'user') throw badRequest('מפתח נוצר רק מכניסה עם שם משתמש (לא מכניסה לפי IP)');
    const body = await readJson(request);
    const name = str(body.name, 60) || 'עוזר AI';
    const { key } = await newMcpKey(env, ctx.rule.id, name);
    return { key, name, url: await mcpUrl(env) };
}

export async function deleteMcpKey(env, ctx, id) {
    requireSuper(ctx);
    const r = await env.DB.prepare('DELETE FROM mcp_keys WHERE id = ? AND rule_id = ?').bind(id, ctx.rule.id).run();
    if (!r.meta.changes) throw notFound('המפתח לא נמצא');
    return { deleted: id };
}

// אימות קריאה לשרת ה-MCP: מפתח פעיל של מנהל-על פעיל
export async function authenticateMcp(request, env) {
    const h = request.headers.get('Authorization') || '';
    const key = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!key.startsWith(PREFIX)) throw unauthorized('נדרש מפתח גישה (Authorization: Bearer asifa_mcp_...)');
    const row = await env.DB.prepare(`SELECT k.id key_id, r.* FROM mcp_keys k JOIN access_rules r ON r.id = k.rule_id
        WHERE k.key_hash = ? AND k.active = 1 AND r.active = 1 AND r.tenant_id IS NULL`).bind(await hashKey(key)).first();
    if (!row) throw unauthorized('מפתח הגישה אינו תקף');
    await env.DB.prepare('UPDATE mcp_keys SET last_used_at = ? WHERE id = ?').bind(getLocalTime(), row.key_id).run();
    return row;
}
