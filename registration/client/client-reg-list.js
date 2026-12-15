// ============================================================
//  client-reg-list.js — טבלת הנרשמים: חיפוש, סינון, מיון, עריכה, מחיקה, הוספה וייצוא
// ============================================================
import { get, del, esc, $, $$, ok, fail, phoneFmt, emptyState, confirmDialog, dateTimeFmt, playPath } from './client-reg-app.js';
import { openRegForm } from './client-reg-form.js';

const view = { rows: [], settings: null, q: '', track: '', year: '', status: '', sort: 'created_at', dir: -1, recs: [] };

// ---------- התאמת הקלטת השם לרישום ----------
// ימות שומרת לכל הקלטה את הטלפון והשעה. רישום = אותו טלפון, וההקלטה עד 15 דקות לפני השמירה (או 2 דקות אחריה)
const ymTime = t => { const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/.exec(String(t || '')); return m ? Date.UTC(+m[3], m[2] - 1, +m[1], +m[4], +m[5]) : null; };
const localTime = t => { const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/.exec(String(t || '')); return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) : null; };
const tail9 = p => String(p || '').replace(/\D/g, '').slice(-9);
function recordingOf(r) {
    if (r.recording) return r.recording;
    if (!r.needed || r.source !== 'phone' || !r.phone || !view.recs.length) return null;
    const at = localTime(r.created_at);
    let best = null, bestGap = Infinity;
    for (const f of view.recs) {
        if (tail9(f.phone) !== tail9(r.phone)) continue;
        const t = ymTime(f.mtime || f.date);
        if (t === null || at === null) continue;
        const gap = at - t;
        if (gap < -2 * 60000 || gap > 15 * 60000) continue;
        if (Math.abs(gap) < bestGap) { best = f; bestGap = Math.abs(gap); }
    }
    return best ? best.what : null;
}

// העמודות — משמשות גם לטבלה וגם לייצוא
const COLS = [
    ['created_at', 'תאריך ושעת רישום', r => dateTimeFmt(r.created_at)],
    ['parent_name', 'שם הורה', r => r.parent_name || ''],
    ['phone', 'טלפון', r => phoneFmt(r.phone)],
    ['needed', 'נדרש רישום', r => (r.needed ? 'כן' : 'לא')],
    ['track_label', 'מסלול', r => r.track_label || ''],
    ['id_number', 'מספר זהות', r => r.id_number || ''],
    ['heb_text', 'תאריך לידה עברי', r => r.heb_text || ''],
    ['greg_date', 'תאריך לידה לועזי', r => r.greg_text || ''],
    ['child_name', 'שם תלמיד', r => r.child_name || '']
];

function filtered() {
    const q = view.q.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    const rows = view.rows.filter(r => {
        if (view.status === 'registered' && !r.needed) return false;
        if (view.status === 'not_needed' && r.needed) return false;
        if (view.track && r.track !== view.track) return false;
        if (view.year && r.track_year !== view.year) return false;
        if (!q) return true;
        const hay = [r.parent_name, r.child_name, r.track_label, r.heb_text, r.greg_text, r.notes].join(' ').toLowerCase();
        return hay.includes(q) || (digits.length >= 3 && [r.phone, r.id_number].some(x => String(x || '').includes(digits)));
    });
    const k = view.sort;
    return rows.sort((a, b) => sortKey(a, k).localeCompare(sortKey(b, k), 'he', { numeric: true }) * view.dir);
}

// מפתח מיון: תאריכים ות"ז כפי שהם; תאריך עברי לפי שנה-חודש-יום (אדר א'/ב' בין שבט לניסן)
const MONTH_ORDER = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 61: 6, 62: 7, 7: 8, 8: 9, 9: 10, 10: 11, 11: 12, 12: 13 };
const pad = (n, l = 2) => String(n || 0).padStart(l, '0');
function sortKey(r, k) {
    if (k === 'created_at' || k === 'greg_date' || k === 'id_number') return String(r[k] || '');
    if (k === 'heb_text') return r.heb_year ? `${r.heb_year}${pad(MONTH_ORDER[r.heb_month])}${pad(r.heb_day)}` : '';
    if (k === 'parent_name') return `${r.parent_name || ''} ${r.phone || ''}`;
    if (k === 'needed') return r.needed ? '1' : '0';
    return String(r[k] || '');
}

const TABLE_HEAD = [['created_at', 'תאריך ושעת רישום'], ['parent_name', 'הורה וטלפון'], ['needed', 'נדרש רישום'], ['track_label', 'מסלול'],
    ['id_number', 'מספר זהות'], ['heb_text', 'תאריך לידה עברי'], ['greg_date', 'תאריך לידה לועזי'], ['child_name', 'שם תלמיד']];


function stats() {
    const reg = view.rows.filter(r => r.needed);
    const t = view.settings.tracks;
    const card = (ico, cls, label, value) => `<div class="stat-card"><div class="stat-ico ${cls}"><i class="fas ${ico}"></i></div><div><div class="stat-label">${esc(label)}</div><div class="stat-value">${value}</div></div></div>`;
    return `<div class="stats-row">
        ${card('fa-users', '', 'נרשמו', reg.length)}
        ${card('fa-baby', 'green', `${t.pre.name} ${t.pre.year}`, reg.filter(r => r.track === 'pre').length)}
        ${card('fa-shapes', 'violet', `${t.gan.name} ${t.gan.year}`, reg.filter(r => r.track === 'gan').length)}
        ${card('fa-user-slash', 'amber', 'לא נדרש רישום', view.rows.length - reg.length)}
    </div>`;
}

function rowHtml(r) {
    const warn = r.mismatch ? '<i class="fas fa-exclamation-triangle warn-ico" title="התאריך העברי והלועזי אינם תואמים"></i>' : '';
    const src = r.source === 'admin' ? '<i class="fas fa-keyboard src-ico" title="נוסף ידנית"></i>' : '<i class="fas fa-phone src-ico" title="נרשם בטלפון"></i>';
    const rec = recordingOf(r);
    const audio = rec ? ` <button class="icon-btn" data-rec="${esc(rec)}" title="האזנה להקלטת השם"><i class="fas fa-play-circle"></i></button>` : '';
    return `<tr data-id="${r.id}" class="${r.needed ? '' : 'not-needed'}">
        <td class="num">${src}${esc(dateTimeFmt(r.created_at))}</td>
        <td class="wrap">${esc(r.parent_name || '—')}<span class="sub ltr">${esc(phoneFmt(r.phone))}</span></td>
        <td>${r.needed ? '<span class="badge badge-success">כן</span>' : '<span class="badge">לא</span>'}</td>
        <td>${r.track_label ? `<span class="badge ${r.track === 'gan' ? 'badge-primary' : 'badge-warning'}">${esc(r.track_label)}</span>` : ''}</td>
        <td class="num"><span class="ltr">${esc(r.id_number || '')}</span></td>
        <td>${esc(r.heb_text || '')}${r.heb_text ? warn : ''}</td>
        <td class="num">${esc(r.greg_text || '')}</td>
        <td class="wrap">${esc(r.child_name || '')}${audio}${r.notes ? `<span class="sub">${esc(r.notes)}</span>` : ''}</td>
        <td class="td-actions">
            <button class="icon-btn" data-act="edit" title="עריכה"><i class="fas fa-pen"></i></button>
            <button class="icon-btn danger" data-act="del" title="מחיקה"><i class="fas fa-trash-alt"></i></button>
        </td></tr>`;
}

function drawTable(el) {
    const rows = filtered();
    $('#regCount', el).textContent = `${rows.length} מתוך ${view.rows.length}`;
    const head = TABLE_HEAD.map(([k, label]) => {
        const icon = view.sort === k ? (view.dir > 0 ? 'fa-sort-up' : 'fa-sort-down') : 'fa-sort';
        return `<th class="sortable" data-sort="${k}">${esc(label)} <i class="fas ${icon}" style="opacity:${view.sort === k ? 1 : .3}"></i></th>`;
    }).join('');
    $('#regTable', el).innerHTML = rows.length
        ? `<table class="modern-table reg-table"><thead><tr>${head}<th></th></tr></thead><tbody>${rows.map(rowHtml).join('')}</tbody></table>`
        : emptyState('fa-clipboard-list', view.rows.length ? 'אין רישומים שמתאימים לסינון' : 'עדיין אין רישומים', view.rows.length ? '' : 'רישומים מהטלפון יופיעו כאן אוטומטית');
    $$('th[data-sort]', el).forEach(th => {
        th.onclick = () => {
            if (view.sort === th.dataset.sort) view.dir *= -1; else { view.sort = th.dataset.sort; view.dir = 1; }
            drawTable(el);
        };
    });
    $$('tr[data-id]', el).forEach(tr => {
        const r = view.rows.find(x => x.id === +tr.dataset.id);
        const recBtn = tr.querySelector('[data-rec]');
        if (recBtn) recBtn.onclick = () => playPath(recBtn.dataset.rec, recBtn);
        tr.querySelector('[data-act=edit]').onclick = () => openRegForm(r, view.settings, saved => { Object.assign(r, saved); refresh(el); });
        tr.querySelector('[data-act=del]').onclick = async () => {
            const what = r.needed ? `הרישום של ${r.child_name || r.id_number || 'הילד'}` : `העדכון "לא נדרש רישום" של ${r.parent_name || phoneFmt(r.phone)}`;
            if (!await confirmDialog('מחיקת רישום', `למחוק את ${esc(what)}?${r.id_number ? '<br>מספר הזהות ישוחרר וניתן יהיה לרשום אותו מחדש.' : ''}`, { okLabel: 'מחיקה', danger: true })) return;
            try {
                await del(`/registration/${r.id}`);
                view.rows = view.rows.filter(x => x.id !== r.id);
                ok('הרישום נמחק');
                refresh(el);
            } catch (e) { fail(e); }
        };
    });
}

function refresh(el) {
    $('#regStats', el).innerHTML = stats();
    const years = [...new Set(view.rows.map(r => r.track_year).filter(Boolean))].sort();
    const sel = $('#fYear', el);
    sel.innerHTML = `<option value="">כל השנים</option>${years.map(y => `<option ${y === view.year ? 'selected' : ''}>${esc(y)}</option>`).join('')}`;
    drawTable(el);
}

// ---------- ייצוא ----------
function exportRows() {
    return filtered().map(r => [...COLS.map(c => c[2](r)), r.notes || '', r.source === 'admin' ? 'ידני' : 'טלפון']);
}
const exportHead = () => [...COLS.map(c => c[1]), 'הערות', 'מקור'];
const fileName = ext => `נרשמים ${new Date().toLocaleDateString('he-IL').replace(/\./g, '-')}.${ext}`;

function exportCsv() {
    const cell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = [exportHead(), ...exportRows()].map(r => r.map(cell).join(',')).join('\r\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });   // BOM — עברית תקינה באקסל
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName('csv');
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportXlsx() {
    if (!window.XLSX) return fail(new Error('רכיב האקסל עדיין נטען, נסו שוב בעוד רגע'));
    const ws = XLSX.utils.aoa_to_sheet([exportHead(), ...exportRows()]);
    ws['!cols'] = exportHead().map((h, i) => ({ wch: i === 6 || i === 8 ? 22 : 15 }));
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, 'נרשמים');
    XLSX.writeFile(wb, fileName('xlsx'));
}

export const ListView = {
    async render(el) {
        const [list, conf] = await Promise.all([get('/registration'), get('/registration/settings')]);
        view.rows = list.rows;
        view.settings = conf.settings;
        const s = conf.settings, t = s.tracks;
        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-list-ul"></i> נרשמים</h2>
                <p>כל הרישומים מהטלפון ומהממשק · <span class="reg-state ${s.enabled ? 'open' : 'closed'}">ההרשמה ${s.enabled ? 'פתוחה' : 'סגורה'}</span></p></div>
                <div class="actions">
                    <button class="btn btn-outline" id="xCsv"><i class="fas fa-file-csv"></i> CSV</button>
                    <button class="btn btn-outline" id="xXlsx"><i class="fas fa-file-excel"></i> Excel</button>
                    <button class="btn btn-primary" id="addReg"><i class="fas fa-plus"></i> הוספת רישום</button>
                </div></div>
            <div id="regStats"></div>
            <div class="card flush">
                <div class="reg-filters">
                    <div class="search-box"><i class="fas fa-search"></i><input class="input" id="fQ" placeholder="חיפוש: שם, טלפון, ת״ז..." value="${esc(view.q)}"></div>
                    <select class="input" id="fTrack"><option value="">כל המסלולים</option>
                        <option value="pre">${esc(t.pre.name)}</option><option value="gan">${esc(t.gan.name)}</option></select>
                    <select class="input" id="fYear"></select>
                    <select class="input" id="fStatus"><option value="">כל הסטטוסים</option><option value="registered">נדרש רישום</option><option value="not_needed">לא נדרש רישום</option></select>
                    <span class="reg-count" id="regCount"></span>
                </div>
                <div class="table-container" id="regTable"></div>
            </div>`;
        $('#fTrack', el).value = view.track;
        $('#fStatus', el).value = view.status;
        $('#fQ', el).oninput = e => { view.q = e.target.value; drawTable(el); };
        $('#fTrack', el).onchange = e => { view.track = e.target.value; drawTable(el); };
        $('#fYear', el).onchange = e => { view.year = e.target.value; drawTable(el); };
        $('#fStatus', el).onchange = e => { view.status = e.target.value; drawTable(el); };
        $('#xCsv', el).onclick = exportCsv;
        $('#xXlsx', el).onclick = exportXlsx;
        $('#addReg', el).onclick = () => openRegForm(null, view.settings, saved => { view.rows.unshift(saved); refresh(el); });
        refresh(el);
        // הקלטות השמות מימות — ברקע, לא מעכב את הטבלה
        if (s.token_set && s.voice_folder) {
            get('/registration/recordings').then(r => { view.recs = r.files || []; if (view.recs.length) drawTable(el); }).catch(() => {});
        }
    }
};
