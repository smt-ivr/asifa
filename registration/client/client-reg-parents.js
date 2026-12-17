// ============================================================
//  client-reg-parents.js — המשפחות המורשות להירשם (ייבוא מאקסל, הוספה, עריכה, מחיקה)
//  לכל משפחה כמה טלפונים (בית / אב / אם). מתקשר מכל אחד מהם מזוהה כמשפחה, וההגבלה היא למשפחה.
// ============================================================
import { get, post, put, del, esc, $, $$, ok, fail, phoneFmt, emptyState, modal, confirmDialog, formData } from './client-reg-app.js';

const view = { rows: [], q: '' };

function readSheet(file) {
    return new Promise((resolve, reject) => {
        if (!window.XLSX) return reject(new Error('רכיב האקסל עדיין נטען, נסו שוב בעוד רגע'));
        const fr = new FileReader();
        fr.onload = e => {
            try {
                const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
                const ws = wb.Sheets[wb.SheetNames[0]];
                resolve(XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }).filter(r => r.some(c => String(c).trim())));
            } catch (er) { reject(new Error('לא ניתן לקרוא את הקובץ')); }
        };
        fr.onerror = () => reject(new Error('לא ניתן לקרוא את הקובץ'));
        fr.readAsArrayBuffer(file);
    });
}

// זיהוי עמודות לפי הכותרת: כל העמודות שנראות כמו טלפון (טלפון / פלאפון אב / פלאפון אם ...) ועמודת השם
const looksPhone = v => /^\+?[\d\s\-()]{7,15}$/.test(String(v).trim());
function guessColumns(rows) {
    const head = rows[0].map(c => String(c).trim());
    const hasHead = head.some(h => /טלפון|נייד|פלא|מספר|שם|משפחה|הורה|phone|name/i.test(h)) && !head.some(looksPhone);
    const sample = rows.slice(hasHead ? 1 : 0, 40);
    const phones = head.map((h, i) => i).filter(i => (hasHead && /טלפון|נייד|פלא|phone|tel/i.test(head[i])) || sample.filter(r => looksPhone(r[i])).length >= Math.max(2, sample.length / 3));
    let name = hasHead ? head.findIndex((h, i) => !phones.includes(i) && /שם|משפחה|הורה|name/i.test(h)) : -1;
    if (name < 0) name = head.findIndex((_, i) => !phones.includes(i));
    const notes = hasHead ? head.findIndex(h => /הערה|הערות|notes/i.test(h)) : -1;
    return { hasHead, phones, name, notes, head };
}

function importDialog(el) {
    let rows = null, cols = null;
    const opts = () => cols.head.map((h, i) => !rows.some(r => String(r[i] ?? "").trim()) ? "" : `<option value="${i}">${esc(cols.hasHead ? h || `עמודה ${i + 1}` : `עמודה ${i + 1} (${String(rows[0][i]).slice(0, 18)})`)}</option>`).join('');
    const m = modal({
        title: 'ייבוא הורים מורשים מאקסל', icon: 'fa-file-import', wide: true,
        body: `<label class="import-drop" id="pDrop"><input type="file" id="pFile" accept=".xlsx,.xls,.csv" hidden>
                <i class="fas fa-file-excel drop-ico"></i><div class="drop-title">גררו לכאן קובץ אקסל או CSV</div>
                <small class="text-muted">כל שורה = משפחה. אפשר כמה עמודות טלפון (בית, אב, אם) — כולן נשמרות לאותה משפחה</small>
                <span class="btn btn-secondary drop-btn"><i class="fas fa-folder-open"></i> בחירת קובץ</span></label>
            <div id="pMap" class="hidden" style="margin-top:14px">
                <div class="form-grid">
                    <div class="field full"><span>עמודות הטלפון של המשפחה</span><div class="check-list" id="mPhones"></div></div>
                    <label class="field"><span>עמודת שם המשפחה</span><select class="input" id="mName"><option value="-1">— אין —</option></select></label>
                    <label class="field"><span>עמודת הערות</span><select class="input" id="mNotes"><option value="-1">— אין —</option></select></label>
                    <label class="field"><span>&nbsp;</span><label class="check"><input type="checkbox" id="mHead"> השורה הראשונה היא כותרת</label></label>
                    <label class="field"><span>קידומת למספר בן 7 ספרות</span><input class="input ltr-input" id="mArea" placeholder="למשל 02 (ריק = לדלג)" inputmode="tel">
                        <small>טלפון בית שנכתב בלי קידומת</small></label>
                    <label class="check full"><input type="checkbox" id="mReplace"> למחוק את כל הרשימה הקיימת ולטעון רק את הקובץ</label>
                </div>
                <p class="text-muted" id="pSummary" style="margin-top:10px"></p>
            </div>`,
        buttons: [
            {
                label: 'ייבוא', cls: 'btn-primary', icon: 'fa-check', action: async () => {
                    if (!rows) throw new Error('יש לבחור קובץ');
                    const ips = $$('#mPhones input:checked', m.el).map(x => +x.value);
                    if (!ips.length) throw new Error('יש לסמן לפחות עמודת טלפון אחת');
                    const inm = +$('#mName', m.el).value, ino = +$('#mNotes', m.el).value, hd = $('#mHead', m.el).checked;
                    const label = i => (hd ? String(rows[0][i]).trim() : '') || '';
                    const data = rows.slice(hd ? 1 : 0).map(r => ({ name: inm >= 0 ? r[inm] : '', notes: ino >= 0 ? r[ino] : '',
                        phones: ips.map(i => ({ phone: r[i], label: label(i) })) }));
                    const replace = $('#mReplace', m.el).checked;
                    if (replace && !await confirmDialog('החלפת הרשימה', 'כל הרשימה הקיימת תימחק ובמקומה ייטענו המשפחות מהקובץ. להמשיך?', { okLabel: 'החלפה', danger: true })) return false;
                    const r = await post('/registration/parents/import', { rows: data, replace, area_code: $('#mArea', m.el).value });
                    ok(`נוספו ${r.added} משפחות (${r.phones} טלפונים) · עודכנו ${r.updated}${r.errors.length ? ` · ${r.errors.length} הערות` : ''}`);
                    if (r.errors.length) fail(new Error(r.errors.slice(0, 6).map(e => `שורה ${e.row}: ${e.message}`).join(' · ') + (r.errors.length > 6 ? ' ...' : '')));
                    await ParentsView.render(el);
                }
            },
            { label: 'ביטול' }
        ]
    });
    const load = async file => {
        try {
            rows = await readSheet(file);
            if (!rows.length) throw new Error('הקובץ ריק');
            cols = guessColumns(rows);
            const used = i => rows.some(r => String(r[i] ?? '').trim());
            $('#mPhones', m.el).innerHTML = cols.head.map((h, i) => !used(i) ? '' : `<label class="check"><input type="checkbox" value="${i}" ${cols.phones.includes(i) ? 'checked' : ''}> ${esc(cols.hasHead ? h || `עמודה ${i + 1}` : `עמודה ${i + 1} (${String(rows[0][i]).slice(0, 14)})`)}</label>`).join('');
            $('#mName', m.el).innerHTML += opts();
            $('#mNotes', m.el).innerHTML += opts();
            $('#mName', m.el).value = cols.name;
            $('#mNotes', m.el).value = cols.notes;
            $('#mHead', m.el).checked = cols.hasHead;
            $('#pSummary', m.el).textContent = `${file.name} · ${rows.length - (cols.hasHead ? 1 : 0)} משפחות`;
            $('#pMap', m.el).classList.remove('hidden');
        } catch (e) { fail(e); }
    };
    const drop = $('#pDrop', m.el);
    $('#pFile', m.el).onchange = e => e.target.files[0] && load(e.target.files[0]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
}

const phoneRow = (ph = { phone: '', label: '' }) => `<div class="ph-row"><input class="input ltr-input ph-num" value="${esc(ph.phone)}" inputmode="tel" placeholder="טלפון">
    <input class="input ph-lbl" value="${esc(ph.label || '')}" placeholder="אב / אם / בית"><button type="button" class="icon-btn danger ph-del" title="הסרה"><i class="fas fa-times"></i></button></div>`;

function editDialog(el, f) {
    modal({
        title: f ? 'עריכת משפחה' : 'הוספת משפחה מורשית', icon: f ? 'fa-pen' : 'fa-user-plus',
        body: `<form class="form-grid">
            <label class="field"><span>שם המשפחה</span><input class="input" name="name" value="${esc(f ? f.name || '' : '')}"></label>
            <label class="field"><span>הערות</span><input class="input" name="notes" value="${esc(f ? f.notes || '' : '')}"></label>
            <div class="field full"><span>טלפונים</span><div id="phList">${(f ? f.phones : [{}, {}]).map(phoneRow).join('')}</div>
                <button type="button" class="btn btn-sm btn-outline" id="phAdd" style="margin-top:6px"><i class="fas fa-plus"></i> עוד מספר</button></div></form>`,
        onOpen(m) {
            const bind = () => $$('.ph-del', m).forEach(b => { b.onclick = () => b.closest('.ph-row').remove(); });
            $('#phAdd', m).onclick = () => { $('#phList', m).insertAdjacentHTML('beforeend', phoneRow()); bind(); };
            bind();
        },
        buttons: [{
            label: 'שמירה', cls: 'btn-primary', icon: 'fa-save', action: async m => {
                const d = { name: $('[name=name]', m).value, notes: $('[name=notes]', m).value,
                    phones: $$('.ph-row', m).map(r => ({ phone: $('.ph-num', r).value, label: $('.ph-lbl', r).value })).filter(x => x.phone.trim()) };
                if (f) await put(`/registration/parents/${f.id}`, d); else await post('/registration/parents', d);
                ok('נשמר');
                await ParentsView.render(el);
            }
        }, { label: 'ביטול' }]
    });
}

function draw(el) {
    const q = view.q.trim(), digits = q.replace(/\D/g, '');
    const rows = view.rows.filter(f => !q || (f.name || '').includes(q) || (f.notes || '').includes(q) || (digits.length >= 2 && f.phones.some(p => p.phone.includes(digits))));
    const total = view.rows.reduce((n, f) => n + f.phones.length, 0);
    $('#pCount', el).textContent = `${rows.length} מתוך ${view.rows.length} משפחות · ${total} טלפונים`;
    $('#pTable', el).innerHTML = rows.length ? `<table class="modern-table reg-table"><thead><tr><th>משפחה</th><th>טלפונים</th><th>הערות</th><th>רישומים</th><th></th></tr></thead><tbody>
        ${rows.map(f => `<tr data-id="${f.id}"><td><b>${esc(f.name || '—')}</b></td>
            <td class="wrap"><div class="ph-chips">${f.phones.map(p => `<span class="ph-chip"><span class="ltr">${esc(phoneFmt(p.phone))}</span>${p.label ? `<small>${esc(p.label)}</small>` : ''}</span>`).join('')}</div></td>
            <td class="wrap">${esc(f.notes || '')}</td>
            <td>${f.reg_count ? `<span class="badge badge-success">${f.reg_count}</span>` : '<span class="text-muted">—</span>'}</td>
            <td class="td-actions"><button class="icon-btn" data-act="edit" title="עריכה"><i class="fas fa-pen"></i></button>
                <button class="icon-btn danger" data-act="del" title="מחיקה"><i class="fas fa-trash-alt"></i></button></td></tr>`).join('')}
        </tbody></table>`
        : emptyState('fa-user-check', view.rows.length ? 'לא נמצאו תוצאות' : 'עדיין אין משפחות מורשות', view.rows.length ? '' : 'ייבאו קובץ אקסל: שורה לכל משפחה, עם עמודות הטלפון שלה');
    $$('tr[data-id]', el).forEach(tr => {
        const f = view.rows.find(x => x.id === +tr.dataset.id);
        tr.querySelector('[data-act=edit]').onclick = () => editDialog(el, f);
        tr.querySelector('[data-act=del]').onclick = async () => {
            if (!await confirmDialog('מחיקת משפחה', `להסיר את משפחת ${esc(f.name || '')} וכל ${f.phones.length} הטלפונים שלה מרשימת המורשים?`, { okLabel: 'מחיקה', danger: true })) return;
            try { await del(`/registration/parents/${f.id}`); ok('הוסר'); await ParentsView.render(el); } catch (e) { fail(e); }
        };
    });
}

export const ParentsView = {
    async render(el) {
        view.rows = await get('/registration/parents');
        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-user-check"></i> משפחות מורשות</h2>
                <p>רק מתקשר מאחד הטלפונים של משפחה ברשימה יכול להירשם. ההגבלה על מספר הרישומים היא למשפחה</p></div>
                <div class="actions">
                    ${view.rows.length ? '<button class="btn btn-danger" id="pClear"><i class="fas fa-trash-alt"></i> מחיקת כל הרשימה</button>' : ''}
                    <button class="btn btn-outline" id="pAdd"><i class="fas fa-user-plus"></i> הוספת משפחה</button>
                    <button class="btn btn-primary" id="pImport"><i class="fas fa-file-import"></i> ייבוא מאקסל</button>
                </div></div>
            <div class="card flush">
                <div class="reg-filters">
                    <div class="search-box"><i class="fas fa-search"></i><input class="input" id="pQ" placeholder="חיפוש שם או טלפון" value="${esc(view.q)}"></div>
                    <span class="reg-count" id="pCount"></span>
                </div>
                <div class="table-container" id="pTable"></div>
            </div>`;
        $('#pQ', el).oninput = e => { view.q = e.target.value; draw(el); };
        $('#pAdd', el).onclick = () => editDialog(el, null);
        $('#pImport', el).onclick = () => importDialog(el);
        const clear = $('#pClear', el);
        if (clear) clear.onclick = async () => {
            if (!await confirmDialog('מחיקת כל הרשימה', `למחוק את כל ${view.rows.length} המשפחות? הרישומים עצמם לא יימחקו.`, { okLabel: 'מחיקת הכל', danger: true })) return;
            try { await post('/registration/parents/delete', { all: true }); ok('הרשימה נמחקה'); await ParentsView.render(el); } catch (e) { fail(e); }
        };
        draw(el);
    }
};
