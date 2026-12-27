// ============================================================
//  yemot_conn.js — החיבור של המוסד למערכת ימות המשיח שלו (פעם אחת, לכל המערכת)
//  נשמר בטבלת tenants: yemot_system (מספר המערכת), yemot_token (סודי — לא חוזר לדפדפן)
//  משמש את ההקלטות לקו (voice.js), קו הרישום (registration) וכל גישה עתידית לקבצים בימות.
//
//  GET    /yemot-conn     { connected, system }
//  PUT    /yemot-conn     { system, password }   — בדיקה מול ימות ושמירה
//  DELETE /yemot-conn     ניתוק
// ============================================================
import { ApiError, badRequest, readJson, str } from './http.js';
import { requireTenant } from './auth.js';

const YM = 'https://www.call2all.co.il/ym/api/';

// הטוקן של המוסד (או null)
export const tenantToken = tenant => (tenant && tenant.yemot_token) || null;

export function connStatus(tenant) {
    return { connected: !!tenantToken(tenant), system: (tenant && tenant.yemot_system) || '' };
}

export async function getConn(env, ctx) {
    requireTenant(ctx);
    return connStatus(ctx.tenant);
}

export async function setConn(request, env, ctx) {
    requireTenant(ctx);
    const b = await readJson(request);
    const system = str(b.system, 20).replace(/\D/g, '');
    const password = str(b.password, 100).trim();
    if (!/^\d{9,10}$/.test(system)) throw badRequest('מספר המערכת צריך להיות 9 או 10 ספרות');
    if (!password) throw badRequest('יש להזין את הסיסמה של המערכת (או מפתח API)');
    const token = `${system}:${password}`;
    let data = null;
    try { data = await (await fetch(`${YM}GetSession?${new URLSearchParams({ token })}`)).json(); } catch (e) { throw new ApiError(502, 'yemot_down', 'אין חיבור לשרת של ימות המשיח, נסו שוב'); }
    if (!data || data.responseStatus !== 'OK') throw badRequest('ימות המשיח לא אישרו את מספר המערכת והסיסמה');
    await env.DB.prepare('UPDATE tenants SET yemot_system = ?, yemot_token = ? WHERE id = ?').bind(system, token, ctx.tenant.id).run();
    ctx.tenant = { ...ctx.tenant, yemot_system: system, yemot_token: token };
    return connStatus(ctx.tenant);
}

export async function clearConn(env, ctx) {
    requireTenant(ctx);
    await env.DB.prepare('UPDATE tenants SET yemot_system = NULL, yemot_token = NULL WHERE id = ?').bind(ctx.tenant.id).run();
    ctx.tenant = { ...ctx.tenant, yemot_system: null, yemot_token: null };
    return connStatus(ctx.tenant);
}
