// ============================================================
//  client-reg-parents.js — רשימת הטלפונים המורשים להירשם (ייבוא מאקסל, הוספה, עריכה, מחיקה)
//  רק מספר שנמצא כאן מזוהה בשיחה. תא עם כמה מספרים (אב / אם) מפוצל אוטומטית בשרת.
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

// זיהוי עמודות לפי הכותרת, ואם אין כותרת — העמודה שרוב התאים בה נראים כמו טלפון
const looksPhone = v => /^\+?[\d\s\-()]{9,15}$/.test(String(v).trim());
function guessColumns(rows) {
    const head = rows[0].map(c => String(c).trim());
    const find = re => head.findIndex(h => re.test(h));
    let phone = find(/טלפון|נייד|פלאפון|מספר|phone/i);
    const hasHead = phone >= 0 || head.some(h => /שם|הורה|הערות|name/i.test(h));
    if (phone < 0) {
        const sample = rows.slice(hasHead ? 1 : 0, 30);
        let best = -1, bestCount = 0;
        for (let i = 0; i < head.length; i++) {
            const c = sample.filter(r => looksPhone(r[i])).length;
            if (c > bestCount) { best = i; bestCount = c; }
        }
        phone = best;
    }
    let name = find(/שם|הורה|משפחה|name/i);
    if (name === phone) name = -1;
    if (name < 0) name = head.findIndex((_, i) => i !== phone);
    const notes = find(/הערה|הערות|notes/i);
    return { hasHead, phone, name, notes, head };
}

function importDialog(el) {
    let rows = null, cols = null;
    const opts = () => cols.head.map((h, i) => `<option value="${i}">${esc(cols.hasHead ? h || `עמודה ${i + 1}` : `עמודה ${i + 1} (${String(rows[0][i]).slice(0, 18)})`)}</option>`).join('');
    const m = modal({
        title: 'ייבוא הורים מורשים מאקסל', icon: 'fa-file-import', wide: true,
        body: `<label class="import-drop" id="pDrop"><input type="file" id="pFile" accept=".xlsx,.xls,.csv" hidden>
                <i class="fas fa-file-excel drop-ico"></i><div class="drop-title">גררו לכאן קובץ אקסל או CSV</div>
                <small class="text-muted">עמודת טלפון חובה; שם והערות — לא חובה. כמה מספרים בתא אחד מופרדים בפסיק</small>
                <span class="btn btn-secondary drop-btn"><i class="fas fa-folder-open"></i> בחירת קובץ</span></label>
            <div id="pMap" class="hidden" style="margin-top:14px">
                <div class="form-grid">
                    <label class="field"><span>עמודת טלפון</span><select class="input" id="mPhone"></select></label>
                    <label class="field"><span>עמודת שם ההורה</span><select class="input" id="mName"><option value="-1">— אין —</option></select></label>
                    <label class="field"><span>עמודת הערות</span><select class="input" id="mNotes"><option value="-1">— אין —</option></select></label>
                    <label class="field"><span>&nbsp;</span><label class="check"><input type="checkbox" id="mHead"> השורה הראשונה היא כותרת</label></label>
                    <label class="check full"><input type="checkbox" id="mReplace"> להחליף את כל הרשימה הקיימת (מחיקת המספרים שאינם בקובץ)</label>
                </div>
                <p class="text-muted" id="pSummary" style="margin-top:10px"></p>
            </div>`,
        buttons: [
            {
                label: 'ייבוא', cls: 'btn-primary', icon: 'fa-check', action: async () => {
                    if (!rows) throw new Error('יש לבחור קובץ');
                    const ip = +$('#mPhone', m.el).value, inm = +$('#mName', m.el).value, ino = +$('#mNotes', m.el).value;
                    const data = rows.slice($('#mHead', m.el).checked ? 1 : 0).map(r => ({ phone: r[ip], name: inm >= 0 ? r[inm] : '', notes: ino >= 0 ? r[ino] : '' }));
                    const replace = $('#mReplace', m.el).checked;
                    if (replace && !await confirmDialog('החלפת הרשימה', 'כל המספרים שאינם בקובץ יימחקו מרשימת המורשים. להמשיך?', { okLabel: 'החלפה', danger: true })) return false;
                    const r = await post('/registration/parents/import', { rows: data, replace });
                    ok(`נוספו ${r.added} · עודכנו ${r.updated}${r.errors.length ? ` · ${r.errors.length} שורות שגויות` : ''}`);
                    if (r.errors.length) fail(new Error(r.errors.slice(0, 5).map(e => `שורה ${e.row}: ${e.message}`).join(' · ')));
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
            $('#mPhone', m.el).innerHTML = opts();
            $('#mName', m.el).innerHTML += opts();
            $('#mNotes', m.el).innerHTML += opts();
            $('#mPhone', m.el).value = cols.phone;
            $('#mName', m.el).value = cols.name;
            $('#mNotes', m.el).value = cols.notes;
            $('#mHead', m.el).checked = cols.hasHead;
            $('#pSummary', m.el).textContent = `${file.name} · ${rows.length - (cols.hasHead ? 1 : 0)} שורות`;
            $('#pMap', m.el).classList.remove('hidden');
        } catch (e) { fail(e); }
    };
    const drop = $('#pDrop', m.el);
    $('#pFile', m.el).onchange = e => e.target.files[0] && load(e.target.files[0]);
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); };
}

function editDialog(el, p) {
    modal({
        title: p ? 'עריכת הורה' : 'הוספת הורה מורשה', icon: p ? 'fa-pen' : 'fa-user-plus',
        body: `<form class="form-grid">
            <label class="field"><span>טלפון</span><input class="input ltr-input" name="phone" value="${esc(p ? p.phone : '')}" inputmode="tel"></label>
            <label class="field"><span>שם ההורה</span><input class="input" name="name" value="${esc(p ? p.name || '' : '')}"></label>
            <label class="field full"><span>הערות</span><input class="input" name="notes" value="${esc(p ? p.notes || '' : '')}"></label></form>`,
        buttons: [{
            label: 'שמירה', cls: 'btn-primary', icon: 'fa-save', action: async m => {
                const d = formData($('form', m));
                if (p) await put(`/registration/parents/${p.id}`, d); else await post('/registration/parents', d);
                ok('נשמר');
                await ParentsView.render(el);
            }
        }, { label: 'ביטול' }]
    });
}

function draw(el) {
    const q = view.q.trim(), digits = q.replace(/\D/g, '');
    const rows = view.rows.filter(p => !q || (p.name || '').includes(q) || (p.notes || '').includes(q) || (digits.length >= 2 && p.phone.includes(digits)));
    $('#pCount', el).textContent = `${rows.length} מתוך ${view.rows.length}`;
    $('#pTable', el).innerHTML = rows.length ? `<table class="modern-table reg-table"><thead><tr><th>שם ההורה</th><th>טלפון</th><th>הערות</th><th>רישומים</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr data-id="${p.id}"><td>${esc(p.name || '—')}</td><td class="num"><span class="ltr">${esc(phoneFmt(p.phone))}</span></td><td class="wrap">${esc(p.notes || '')}</td>
            <td>${p.reg_count ? `<span class="badge badge-success">${p.reg_count}</span>` : '<span class="text-muted">—</span>'}</td>
            <td class="td-actions"><button class="icon-btn" data-act="edit" title="עריכה"><i class="fas fa-pen"></i></button>
                <button class="icon-btn danger" data-act="del" title="מחיקה"><i class="fas fa-trash-alt"></i></button></td></tr>`).join('')}
        </tbody></table>`
        : emptyState('fa-user-check', view.rows.length ? 'לא נמצאו תוצאות' : 'עדיין אין הורים מורשים', view.rows.length ? '' : 'ייבאו קובץ אקסל עם מספרי הטלפון של ההורים שמורשים להירשם');
    $$('tr[data-id]', el).forEach(tr => {
        const p = view.rows.find(x => x.id === +tr.dataset.id);
        tr.querySelector('[data-act=edit]').onclick = () => editDialog(el, p);
        tr.querySelector('[data-act=del]').onclick = async () => {
            if (!await confirmDialog('מחיקת הורה', `להסיר את ${esc(p.name || phoneFmt(p.phone))} מרשימת המורשים?`, { okLabel: 'מחיקה', danger: true })) return;
            try { await del(`/registration/parents/${p.id}`); ok('הוסר'); await ParentsView.render(el); } catch (e) { fail(e); }
        };
    });
}

export const ParentsView = {
    async render(el) {
        view.rows = await get('/registration/parents');
        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-user-check"></i> הורים מורשים</h2>
                <p>רק מתקשר שהמספר שלו ברשימה יכול להירשם. מתקשר אחר שומע את הודעת "לא רשומים במערכת"</p></div>
                <div class="actions">
                    ${view.rows.length ? '<button class="btn btn-danger" id="pClear"><i class="fas fa-trash-alt"></i> מחיקת כל הרשימה</button>' : ''}
                    <button class="btn btn-outline" id="pAdd"><i class="fas fa-user-plus"></i> הוספה</button>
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
            if (!await confirmDialog('מחיקת כל הרשימה', `למחוק את כל ${view.rows.length} המספרים? הרישומים עצמם לא יימחקו.`, { okLabel: 'מחיקת הכל', danger: true })) return;
            try { await post('/registration/parents/delete', { all: true }); ok('הרשימה נמחקה'); await ParentsView.render(el); } catch (e) { fail(e); }
        };
        draw(el);
    }
};
