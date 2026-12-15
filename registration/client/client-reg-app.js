// ============================================================
//  client-reg-app.js — שלד ממשק הרישום: קריאות לשרת, לשוניות, הודעות וחלונות
//  הכניסה משותפת עם אתר אסיפת ההורים (אותו טוקן ב-localStorage, אותו client-login.js).
//  כל מסך הוא מודול עם render(el). הניווט לפי # בכתובת.
// ============================================================
import { setupLogin, clearSession } from '/asifa/client-login.js';
import { ListView } from './client-reg-list.js';
import { ParentsView } from './client-reg-parents.js';
import { SettingsView } from './client-reg-settings.js';
import { AiView } from './client-reg-ai.js';

const API_BASE = '/asifa/api';
const TOKEN_KEY = 'asifa_token';
const TENANT_KEY = 'asifa_tenant';

const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* ignore */ } }
};

export const state = { user: null, tenantOverride: null, tenantName: null };

// ---------- עזרים ----------
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export function phoneFmt(p) {
    const d = String(p || '');
    if (/^0[5-9]\d{8}$/.test(d)) return `${d.slice(0, 3)}-${d.slice(3)}`;
    if (/^0\d{8}$/.test(d)) return `${d.slice(0, 2)}-${d.slice(2)}`;
    return d;
}
export const emptyState = (icon, title, text = '', actions = '') =>
    `<div class="empty-state"><i class="fas ${icon}"></i><h4>${esc(title)}</h4>${text ? `<p>${text}</p>` : ''}${actions ? `<div class="actions">${actions}</div>` : ''}</div>`;
export const loading = () => '<div class="loading"><i class="fas fa-spinner fa-spin"></i> טוען...</div>';
// "2026-12-15 10:32:05" -> "15/12/2026 10:32"
export const dateTimeFmt = s => (/^\d{4}-\d{2}-\d{2}/.test(String(s || '')) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${s.length > 10 ? ` ${s.slice(11, 16)}` : ''}` : '');

// ---------- שרת ----------
export async function api(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    const token = store.get(TOKEN_KEY);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (state.tenantOverride) headers['X-Tenant'] = String(state.tenantOverride);
    let res;
    try {
        res = await fetch(API_BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
        throw new Error('אין חיבור לשרת. בדקו את החיבור לאינטרנט');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { /* ignore */ }
    if (res.status === 401) {
        clearSession();
        location.reload();
        throw new Error('נדרשת כניסה מחדש');
    }
    if (!data || !data.ok) {
        const err = new Error(data && data.error ? data.error.message : `שגיאה (${res.status})`);
        err.code = data && data.error ? data.error.code : null;
        throw err;
    }
    return data.data;
}
export const get = p => api('GET', p);

// קובץ (שמע) מהשרת עם הכניסה -> כתובת blob להשמעה
export async function apiBlob(path) {
    const headers = {};
    const token = store.get(TOKEN_KEY);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (state.tenantOverride) headers['X-Tenant'] = String(state.tenantOverride);
    const res = await fetch(API_BASE + path, { headers });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || type.includes('json')) {
        const d = await res.json().catch(() => null);
        throw new Error(d && d.error ? d.error.message : 'הקובץ לא נמצא');
    }
    return URL.createObjectURL(await res.blob());
}

// נגן יחיד לכל הממשק: לחיצה נוספת עוצרת
let player = null;
export async function playPath(path, btn) {
    if (player) { player.audio.pause(); const was = player.btn; player.btn.classList.remove('playing'); player = null; if (was === btn) return; }
    btn.classList.add('playing');
    try {
        const url = await apiBlob(`/registration/audio/play?path=${encodeURIComponent(path)}`);
        const audio = new Audio(url);
        player = { audio, btn };
        audio.onended = () => { btn.classList.remove('playing'); player = null; URL.revokeObjectURL(url); };
        await audio.play();
    } catch (e) {
        btn.classList.remove('playing');
        player = null;
        fail(e);
    }
}
export const post = (p, b) => api('POST', p, b || {});
export const put = (p, b) => api('PUT', p, b || {});
export const del = (p, b) => api('DELETE', p, b);

// ---------- הודעות ----------
const NTF_ICONS = { success: 'fa-check-circle', error: 'fa-exclamation-circle', warning: 'fa-exclamation-triangle', info: 'fa-info-circle' };
export function notify(message, type = 'info') {
    let stack = document.getElementById('ntfStack');
    if (!stack) { stack = document.createElement('div'); stack.id = 'ntfStack'; document.body.appendChild(stack); }
    const el = document.createElement('div');
    el.className = `ntf ${type}`;
    el.innerHTML = `<i class="fas ${NTF_ICONS[type] || NTF_ICONS.info}"></i><span></span>`;
    el.querySelector('span').textContent = message;
    stack.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 250); }, type === 'error' ? 6000 : 3500);
}
export const ok = m => notify(m, 'success');
export const fail = e => notify(e && e.message ? e.message : String(e), 'error');

// ---------- חלון ----------
// buttons: [{ label, cls, icon, action: async (modalEl) => false כדי להשאיר פתוח }]
export function modal({ title, icon = '', body, buttons = [], wide = false, onOpen }) {
    const back = document.createElement('div');
    back.className = 'modal';
    back.innerHTML = `<div class="modal-content ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-header"><h3>${icon ? `<i class="fas ${icon}"></i>` : ''}${esc(title)}</h3><button class="close-modal-btn" aria-label="סגירה">&times;</button></div>
        <div class="modal-body">${body}</div>
        ${buttons.length ? `<div class="modal-footer">${buttons.map((b, i) => `<button class="btn ${b.cls || 'btn-outline'}" data-i="${i}">${b.icon ? `<i class="fas ${b.icon}"></i>` : ''}${esc(b.label)}</button>`).join('')}</div>` : ''}
    </div>`;
    const close = () => back.remove();
    back.querySelector('.close-modal-btn').onclick = close;
    back.querySelectorAll('.modal-footer .btn').forEach(btn => {
        btn.onclick = async () => {
            const b = buttons[+btn.dataset.i];
            if (!b.action) return close();
            btn.disabled = true;
            try {
                if (await b.action(back) !== false) close();
            } catch (e) {
                fail(e);
            } finally {
                btn.disabled = false;
            }
        };
    });
    const form = back.querySelector('form');
    if (form) form.addEventListener('submit', e => { e.preventDefault(); const p = back.querySelector('.modal-footer .btn-primary'); if (p) p.click(); });
    document.body.appendChild(back);
    const first = back.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea');
    if (first) first.focus();
    if (onOpen) onOpen(back);
    return { el: back, close };
}

export function confirmDialog(title, text, { okLabel = 'אישור', danger = false } = {}) {
    return new Promise(resolve => {
        let answered = false;
        const done = v => { if (!answered) { answered = true; resolve(v); } };
        const m = modal({
            title, icon: danger ? 'fa-exclamation-triangle' : 'fa-question-circle', body: `<p>${text}</p>`,
            buttons: [{ label: okLabel, cls: danger ? 'btn-danger-solid' : 'btn-primary', action: () => done(true) }, { label: 'ביטול', action: () => done(false) }]
        });
        new MutationObserver((_, obs) => { if (!document.body.contains(m.el)) { obs.disconnect(); done(false); } }).observe(document.body, { childList: true });
    });
}

export function formData(form) {
    const out = {};
    for (const el of form.elements) {
        if (!el.name) continue;
        if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; continue; }
        out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    }
    return out;
}

// ---------- ניווט ----------
const VIEWS = {
    list: { title: 'נרשמים', icon: 'fa-list-ul', view: ListView },
    parents: { title: 'הורים מורשים', icon: 'fa-user-check', view: ParentsView },
    settings: { title: 'הגדרות רישום', icon: 'fa-sliders-h', view: SettingsView },
    ai: { title: 'חיבור AI', icon: 'fa-robot', view: AiView, superOnly: true }
};
const allowedView = k => VIEWS[k] && (!VIEWS[k].superOnly || (state.user && state.user.role === 'super'));

const currentPage = () => {
    const p = location.hash.replace(/^#\/?/, '').split('?')[0];
    return allowedView(p) ? p : 'list';
};

export function go(page) {
    if (location.hash === `#${page}`) render(); else location.hash = `#${page}`;
}

const inTenant = () => !!(state.user.tenant || state.tenantOverride);

function buildShell() {
    const u = state.user;
    const isSuper = u.role === 'super';
    $('#tenantName').textContent = (u.tenant ? u.tenant.name : state.tenantName) || (isSuper ? 'ניהול-על' : '');
    $('#tabs').innerHTML = Object.entries(VIEWS).filter(([k, v]) => allowedView(k) && (inTenant() || v.superOnly)).map(([k, v]) => `<a href="#${k}" class="reg-tab" data-page="${k}"><i class="fas ${v.icon}"></i> ${v.title}</a>`).join('');
    $('#userBox').innerHTML = `<a class="reg-link" href="/asifa/"><i class="fas fa-arrow-right"></i> אסיפת הורים</a>`
        + (isSuper && state.tenantOverride ? `<span class="topbar-badge tenant-badge"><i class="fas fa-school"></i> ${esc(state.tenantName)} <button id="leaveTenant">החלפה</button></span>` : '')
        + `<span class="topbar-badge"><i class="fas fa-user"></i> ${esc(u.name)}</span>`
        + `<button class="btn btn-sm btn-danger" id="logoutBtn" title="התנתקות"><i class="fas fa-sign-out-alt"></i></button>`;
    $('#logoutBtn').onclick = async () => {
        try { await post('/auth/logout'); } catch (e) { /* ignore */ }
        clearSession();
        location.reload();
    };
    const leave = $('#leaveTenant');
    if (leave) leave.onclick = () => setTenant(null);
}

function setTenant(t) {
    state.tenantOverride = t ? t.id : null;
    state.tenantName = t ? t.name : null;
    store.set(TENANT_KEY, t ? JSON.stringify({ id: t.id, name: t.name }) : null);
    buildShell();
    render();
}

// מנהל-על בלי מוסד נבחר: בחירת מוסד (נשמר גם לאתר אסיפת ההורים)
async function tenantPicker(el) {
    const list = await get('/admin/tenants');
    el.innerHTML = `<div class="card flush tenant-pick"><div class="card-head"><h3><i class="fas fa-school"></i> בחירת מוסד</h3></div>
        ${list.length ? list.map(t => `<div class="tenant-item" data-id="${t.id}"><b>${esc(t.name)}</b>${t.active ? '' : '<span class="badge badge-danger">לא פעיל</span>'}</div>`).join('') : emptyState('fa-school', 'אין מוסדות')}
    </div>`;
    $$('.tenant-item', el).forEach(item => { item.onclick = () => setTenant(list.find(t => t.id === +item.dataset.id)); });
}

export async function render() {
    if (!state.user) return;
    const el = $('#view');
    el.innerHTML = loading();
    try {
        if (!inTenant() && !(currentPage() === 'ai' && location.hash.includes('ai'))) {
            if (state.user.role !== 'super') throw new Error('אין מוסד משויך למשתמש');
            document.title = 'בחירת מוסד · רישום';
            return await tenantPicker(el);
        }
        const page = currentPage();
        $$('.reg-tab').forEach(a => a.classList.toggle('active', a.dataset.page === page));
        document.title = `${VIEWS[page].title} · רישום לפעוטון ולגן`;
        await VIEWS[page].view.render(el);
    } catch (e) {
        el.innerHTML = `<div class="notice warning"><i class="fas fa-exclamation-triangle"></i><span>${esc(e.message)}</span></div>`;
    }
}

// ---------- הפעלה ----------
function start(user) {
    state.user = user;
    if (user.role === 'super') {
        try {
            const t = JSON.parse(store.get(TENANT_KEY) || 'null');
            if (t && t.id) { state.tenantOverride = t.id; state.tenantName = t.name; }
        } catch (e) { /* ignore */ }
    }
    $('#auth-overlay').style.display = 'none';
    $('#mainContainer').classList.remove('hidden');
    buildShell();
    window.addEventListener('hashchange', render);
    render();
}

setupLogin(start);
