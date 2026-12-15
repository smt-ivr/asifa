// ============================================================
//  client-oauth.js — דף אישור החיבור של אפליקציית AI (Gemini וכד') לשרת ה-MCP
//  כניסה רגילה (אותו מסך כניסה של האתר) → המנהל רואה איזו אפליקציה מבקשת גישה → מאשר / דוחה.
// ============================================================
import { setupLogin, clearSession } from '/asifa/client-login.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const query = location.search.slice(1);

async function call(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem('asifa_token');
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch('/asifa/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) {
        const e = new Error(data && data.error ? data.error.message : 'אין חיבור לשרת');
        e.status = res.status;
        throw e;
    }
    return data.data;
}

const show = html => { $('oauthBody').innerHTML = html; };
const fail = msg => show(`<div class="notice warning"><i class="fas fa-exclamation-triangle"></i><span>${esc(msg)}</span></div>`);

async function start(user) {
    $('auth-overlay').style.display = 'none';
    $('mainContainer').classList.remove('hidden');
    let info;
    try { info = await call('GET', '/oauth/check?' + query); } catch (e) { return fail(e.message); }
    if (user.role !== 'super') {
        show(`<div class="notice warning"><i class="fas fa-lock"></i><span>רק מנהל-על יכול לחבר אפליקציית AI. נכנסתם בתור ${esc(user.name)}.</span></div>
            <button class="btn btn-secondary" id="switchUser"><i class="fas fa-sign-out-alt"></i> כניסה עם משתמש אחר</button>`);
        $('switchUser').onclick = () => { clearSession(); location.reload(); };
        return;
    }
    show(`<p class="oauth-lead"><b>${esc(info.client_name)}</b> מבקשת גישה לניהול המערכת בשמכם:</p>
        <ul class="oauth-list">
            <li><i class="fas fa-list-check"></i> צפייה ועריכה של הנרשמים, ההורים המורשים וההגדרות</li>
            <li><i class="fas fa-users"></i> צפייה בתלמידים, בכיתות ובאסיפות</li>
        </ul>
        <p class="oauth-who">מחובר בתור <b>${esc(user.name)}</b> · החזרה אל <span dir="ltr">${esc(info.redirect_host)}</span></p>
        <div class="oauth-actions">
            <button class="btn btn-primary" id="allow"><i class="fas fa-check"></i> אישור החיבור</button>
            <button class="btn btn-secondary" id="deny">ביטול</button>
        </div>
        <p class="oauth-note">אפשר לבטל את החיבור בכל עת בלשונית "חיבור AI" בממשק הרישום.</p>`);
    const go = async deny => {
        $('allow').disabled = $('deny').disabled = true;
        try {
            const r = await call('POST', '/oauth/approve', { query, deny });
            show('<p><i class="fas fa-spinner fa-spin"></i> חוזרים לאפליקציה...</p>');
            location.href = r.redirect;
        } catch (e) {
            if (e.status === 401) { clearSession(); location.reload(); return; }
            fail(e.message);
        }
    };
    $('allow').onclick = () => go(false);
    $('deny').onclick = () => go(true);
}

setupLogin(start);
