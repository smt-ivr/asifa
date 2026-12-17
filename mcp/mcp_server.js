// ============================================================
//  mcp/mcp_server.js — שרת MCP (Model Context Protocol) לחיבור עוזר AI (Gemini, Claude ...)
//  POST /asifa/mcp   JSON-RPC 2.0 ב-Streamable HTTP (ללא מצב). אימות: Authorization: Bearer <מפתח מנהל-על>
//  הכלים משתמשים באותן פונקציות של ה-API של האתר — אותן בדיקות ואותן הרשאות של מנהל-על.
// ============================================================
import { ApiError, CORS } from '../http.js';
import { ensureSchema } from '../migrate.js';
import { ensureTenantSchema } from '../tenant_schema.js';
import { authenticateMcp } from './mcp_keys.js';
import { listRegistrations, createRegistration, updateRegistration, deleteRegistration, listParents, createParent, deleteParent, importParents, regCalls } from '../registration/reg_api.js';
import { getRegSettings, updateRegSettings } from '../registration/reg_settings.js';
import { listStudents } from '../students.js';
import { listClasses } from '../classes.js';
import { listMeetings } from '../meetings.js';

const SERVER = { name: 'asifa', title: 'אסיפת הורים ורישום לפעוטון / גן', version: '1.0.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS = 'Management of a Talmud Torah (cheder) system: phone registration for nursery (pre) / gan, authorized parents, settings, students and parent meetings. ' +
    'Most tools need tenant_id (institution) — call list_tenants first. Texts are in Hebrew. Deleting a registration frees its ID number for re-registration. ' +
    'Ask the user before deleting or changing settings.';

const TENANT = { tenant_id: { type: 'integer', description: 'מזהה המוסד (מ-list_tenants). אפשר להשמיט כשיש מוסד אחד בלבד' } };
const REG_FIELDS = {
    status: { type: 'string', enum: ['registered', 'not_needed'], description: 'registered = נרשם, not_needed = לא נדרש רישום' },
    parent_name: { type: 'string' }, phone: { type: 'string', description: 'טלפון ההורה' },
    track: { type: 'string', enum: ['pre', 'gan'], description: 'pre = פעוטון, gan = גן' },
    track_year: { type: 'string', description: 'שנת לימודים, למשל תשפ"ח. ריק = לפי ההגדרות' },
    id_number: { type: 'string', description: 'ת"ז הילד (נבדקת ספרת ביקורת)' },
    heb_year: { type: 'string', description: 'שנת לידה עברית: 5784 או תשפ"ד' },
    heb_month: { type: 'integer', description: '1 תשרי ... 6 אדר ... 12 אלול; בשנה מעוברת 61 אדר א, 62 אדר ב' },
    heb_day: { type: 'integer', minimum: 1, maximum: 30 },
    greg_date: { type: 'string', description: 'YYYY-MM-DD' },
    child_name: { type: 'string' }, notes: { type: 'string' }
};
const obj = (props, required = []) => ({ type: 'object', properties: props, required, additionalProperties: false });
const RO = { readOnlyHint: true, openWorldHint: false };
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DEL = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

// [שם, תיאור, סכמה, הערות, פעולה(env, ctx, args)]
const TOOLS = [
    ['list_tenants', 'רשימת המוסדות במערכת (מזהה, שם, פעיל)', obj({}), RO,
        async env => (await env.DB.prepare('SELECT id, name, active, created_at FROM tenants ORDER BY name').all()).results],

    ['registration_stats', 'סיכום הרישום: כמה נרשמו לכל מסלול, כמה "לא נדרש", ומצב ההרשמה (פתוחה/סגורה)', obj(TENANT), RO,
        async (env, ctx) => {
            const { rows } = await listRegistrations(env, ctx);
            const s = (await getRegSettings(env, ctx)).settings;
            const reg = rows.filter(r => r.needed);
            return { open: s.enabled, total_registered: reg.length, not_needed: rows.length - reg.length,
                by_track: Object.fromEntries(['pre', 'gan'].map(k => [`${s.tracks[k].name} ${s.tracks[k].year}`, reg.filter(r => r.track === k).length])) };
        }],

    ['registration_list', 'רשימת הרישומים (עם תאריך עברי מפורמט ומסלול). אפשר לסנן', obj({
        ...TENANT, track: { type: 'string', enum: ['pre', 'gan'] }, status: { type: 'string', enum: ['registered', 'not_needed'] },
        query: { type: 'string', description: 'חיפוש בשם, טלפון או ת"ז' }, limit: { type: 'integer', minimum: 1, maximum: 2000 }
    }), RO, async (env, ctx, a) => {
        let { rows } = await listRegistrations(env, ctx);
        if (a.track) rows = rows.filter(r => r.track === a.track);
        if (a.status) rows = rows.filter(r => r.status === a.status);
        if (a.query) {
            const q = String(a.query).trim(), d = q.replace(/\D/g, '');
            rows = rows.filter(r => [r.parent_name, r.child_name].some(x => (x || '').includes(q)) || (d.length >= 3 && [r.phone, r.id_number].some(x => (x || '').includes(d))));
        }
        const pick = r => ({ id: r.id, created_at: r.created_at, status: r.status, parent_name: r.parent_name, phone: r.phone, track: r.track_label,
            id_number: r.id_number, hebrew_birth_date: r.heb_text, birth_date: r.greg_date, child_name: r.child_name, source: r.source, notes: r.notes, date_mismatch: r.mismatch });
        return { count: rows.length, rows: rows.slice(0, a.limit || 500).map(pick) };
    }],

    ['registration_create', 'הוספת רישום ידני', obj({ ...TENANT, ...REG_FIELDS }), WRITE, (env, ctx, a) => createRegistration(req(a), env, ctx)],
    ['registration_update', 'עדכון רישום קיים (רק השדות שנשלחו משתנים)', obj({ ...TENANT, id: { type: 'integer' }, ...REG_FIELDS }, ['id']), WRITE,
        (env, ctx, a) => updateRegistration(req(a), env, ctx, a.id)],
    ['registration_delete', 'מחיקת רישום (משחררת את הת"ז לרישום מחדש). לשאול את המשתמש לפני', obj({ ...TENANT, id: { type: 'integer' } }, ['id']), DEL,
        (env, ctx, a) => deleteRegistration(env, ctx, a.id)],

    ['registration_settings_get', 'הגדרות הרישום: אילו הקלטות הועלו (audio), שלבים, מסלולים, שנות לידה, הגבלות, שלוחת יציאה, מיילים', obj(TENANT), RO,
        async (env, ctx) => { const d = await getRegSettings(env, ctx); return { settings: d.settings, files: d.files, steps: d.steps, ext_ini: d.ext_ini }; }],
    ['registration_settings_update', 'עדכון הגדרות הרישום. שולחים רק את מה שמשתנה, באותו מבנה שמחזיר registration_settings_get (למשל {"enabled": true}). קבצי השמע מועלים מהממשק בלבד',
        { type: 'object', properties: { ...TENANT, changes: { type: 'object', description: 'השדות לשינוי', additionalProperties: true } }, required: ['changes'] }, WRITE,
        async (env, ctx, a) => { const d = await updateRegSettings(req(a.changes || {}), env, ctx); return d.settings; }],

    ['parents_list', 'המשפחות המורשות להירשם: לכל משפחה שם, הטלפונים שלה ומספר הרישומים', obj(TENANT), RO, (env, ctx) => listParents(env, ctx)],
    ['parents_add', 'הוספת משפחה מורשית עם הטלפונים שלה', obj({ ...TENANT, name: { type: 'string' }, notes: { type: 'string' },
        phones: { type: 'array', items: obj({ phone: { type: 'string' }, label: { type: 'string', description: 'למשל אב / אם / בית' } }, ['phone']) } }, ['phones']), WRITE,
        (env, ctx, a) => createParent(req(a), env, ctx)],
    ['parents_import', 'ייבוא משפחות מורשות (כל שורה = משפחה עם כמה טלפונים). replace = מחיקת כל הרשימה הקודמת — לשאול את המשתמש לפני', obj({
        ...TENANT, rows: { type: 'array', items: obj({ name: { type: 'string' }, notes: { type: 'string' },
            phones: { type: 'array', items: obj({ phone: { type: 'string' }, label: { type: 'string' } }, ['phone']) } }, ['phones']) },
        replace: { type: 'boolean' }, area_code: { type: 'string', description: 'קידומת למספרים בני 7 ספרות, למשל 02' } }, ['rows']), WRITE, (env, ctx, a) => importParents(req(a), env, ctx)],
    ['parents_delete', 'הסרת משפחה (וכל הטלפונים שלה) מרשימת המורשים', obj({ ...TENANT, id: { type: 'integer' } }, ['id']), DEL, (env, ctx, a) => deleteParent(env, ctx, a.id)],

    ['registration_call_log', 'יומן שיחות קו הרישום (300 האחרונות)', obj(TENANT), RO, (env, ctx) => regCalls(env, ctx)],

    ['students_list', 'תלמידי המוסד (אסיפת ההורים) עם טלפונים', obj(TENANT), RO,
        (env, ctx) => listStudents(env, ctx, new URL('https://x/students'))],
    ['classes_list', 'כיתות ומלמדים', obj(TENANT), RO, (env, ctx) => listClasses(env, ctx)],
    ['meetings_list', 'אסיפות ההורים', obj(TENANT), RO, (env, ctx) => listMeetings(env, ctx)]
];

const req = body => new Request('https://mcp.local/', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

async function tenantCtx(env, rule, args) {
    let id = parseInt(args.tenant_id, 10);
    if (!id) {
        const { results } = await env.DB.prepare('SELECT id FROM tenants WHERE active = 1').all();
        if (results.length !== 1) throw new ApiError(400, 'tenant_required', 'יש לציין tenant_id (ראו list_tenants)');
        id = results[0].id;
    }
    const tenant = await env.DB.prepare('SELECT * FROM tenants WHERE id = ?').bind(id).first();
    if (!tenant) throw new ApiError(404, 'not_found', 'המוסד לא נמצא');
    await ensureTenantSchema(env, tenant);
    return { rule, role: 'super', tenant, user: { role: 'super', name: rule.description || rule.username } };
}

async function callTool(env, rule, params) {
    const t = TOOLS.find(x => x[0] === params.name);
    if (!t) return { error: { code: -32602, message: `Unknown tool: ${params.name}` } };
    const args = params.arguments || {};
    try {
        const ctx = t[0] === 'list_tenants' ? { rule, role: 'super' } : await tenantCtx(env, rule, args);
        const out = await t[4](env, ctx, args);
        return { result: { content: [{ type: 'text', text: JSON.stringify(out ?? null, null, 1) }], structuredContent: Array.isArray(out) ? { items: out } : (out && typeof out === 'object' ? out : { value: out }) } };
    } catch (e) {
        if (!(e instanceof ApiError)) console.error('mcp tool', t[0], e && e.stack || e);
        return { result: { content: [{ type: 'text', text: e instanceof ApiError ? e.message : 'אירעה תקלה בשרת' }], isError: true } };
    }
}

async function handleMessage(env, rule, msg) {
    const { id, method, params = {} } = msg || {};
    const reply = body => (id === undefined || id === null ? null : { jsonrpc: '2.0', id, ...body });
    if (!method) return reply({ error: { code: -32600, message: 'Invalid Request' } });
    if (method.startsWith('notifications/')) return null;
    switch (method) {
        case 'initialize':
            return reply({ result: {
                protocolVersion: PROTOCOLS.includes(params.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
                capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS
            } });
        case 'ping': return reply({ result: {} });
        case 'tools/list':
            return reply({ result: { tools: TOOLS.map(([name, description, inputSchema, annotations]) => ({ name, description, inputSchema, annotations })) } });
        case 'tools/call': return reply(await callTool(env, rule, params));
        default: return reply({ error: { code: -32601, message: `Method not found: ${method}` } });
    }
}

const HEADERS = { ...CORS, 'Access-Control-Allow-Headers': 'Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version', 'Access-Control-Expose-Headers': 'Mcp-Session-Id, WWW-Authenticate' };
const jsonOut = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, 'Content-Type': 'application/json', ...extra } });

export async function handleMcp(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: HEADERS });
    await ensureSchema(env);
    let rule;
    try {
        rule = await authenticateMcp(request, env);
    } catch (e) {
        // גם GET בלי אימות מקבל 401 עם כתובת המטא-דאטה — כך אפליקציות מזהות שנדרש OAuth
        return jsonOut({ jsonrpc: '2.0', id: null, error: { code: -32001, message: e.message } }, 401, { 'WWW-Authenticate': `Bearer realm="asifa-mcp", resource_metadata="${new URL(request.url).origin}/.well-known/oauth-protected-resource/asifa/mcp"` });
    }
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { ...HEADERS, Allow: 'POST, OPTIONS' } });
    let body;
    try { body = await request.json(); } catch (e) { return jsonOut({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400); }
    if (Array.isArray(body)) {
        const out = (await Promise.all(body.map(m => handleMessage(env, rule, m)))).filter(Boolean);
        return out.length ? jsonOut(out) : new Response(null, { status: 202, headers: HEADERS });
    }
    const out = await handleMessage(env, rule, body);
    return out ? jsonOut(out) : new Response(null, { status: 202, headers: HEADERS });
}
