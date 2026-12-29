// ============================================================
//  client-bookings.js — שליטה בזמן אמת על הפגישות
//  לכל כיתה: השעות, הזמן הפתוח כרגע להרשמה (לפי הביקוש), הפגישות לפי שעה, מי לא קבע,
//  שעות שנחסמו. פעולות: קביעה/הזזה בשם הורה, ביטול, חסימת שעה ושחרורה, טיפול ב"חזרו אליי".
//  מתרענן לבד כל 20 שניות.
// ============================================================
import { get, post, put, del, esc, $, $$, ok, fail, phoneFmt, emptyState, confirmDialog, modal, go, pickerHtml, bindPicker } from './client-app.js';
import { hebrewDate } from './client-hebdate.js';

const SOURCE = { phone: 'טלפון', web: 'מזכירות', auto: 'אוטומטי' };
const STATUS = { closed: ['סגורה בטלפון', ''], open: ['פתוחה להרשמה בטלפון', 'badge-success'], locked: ['ההרשמה נסגרה (שמיעה בלבד)', 'badge-warning'] };
let timer = null;
// מצב הסינון נשמר בין רענונים (המסך מתרענן לבד כל 20 שניות)
const ui = { meeting: null, classes: null, status: 'all', q: '', view: 'classes', breakdown: true };
const STAT = { booked: ['קבעו', 'badge-success'], missing: ['לא קבעו', 'badge-warning'], absent: ['לא ישתתפו', 'badge-primary'] };
const norm = x => String(x || '').replace(/["'׳״\-\s]/g, '');

// הורדה לאקסל (CSV בעברית שנפתח ישר באקסל)
function downloadCsv(file, rows) {
    const csv = '\ufeff' + rows.map(r => r.map(c => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// "לא ישתתף" מהאתר — המזכירות מעדכנת בשם ההורה
function absentDialog(meetingId, students, { studentId = null, onDone }) {
    const list = students.filter(s => s.status !== 'absent');
    if (!list.length) return fail(new Error('כל התלמידים כבר דווחו'));
    const items = list.map(s => ({ s, title: `${s.first_name} ${s.last_name}`, sub: [s.father_name && `אבא: ${s.father_name}`, (/^כיתה/.test(s.class_name) ? s.class_name : `כיתה ${s.class_name}`), s.time && `פגישה ב־${s.time} — תבוטל`].filter(Boolean).join(' · '), search: s.father_name }));
    let chosen = () => null;
    modal({
        title: 'הוספה: לא ישתתף באסיפה', icon: 'fa-user-slash',
        body: `<form class="form-grid">
            ${pickerHtml('aPick', 'תלמיד', 'הקלידו שם תלמיד או שם האבא...')}
            <label class="field full"><span>הערה (לא חובה)</span><input class="input" id="aNote" placeholder="למשל: האב התקשר למזכירות"></label></form>`,
        buttons: [{ label: 'הוספה', cls: 'btn-primary', icon: 'fa-check', action: async m => {
            const it = chosen();
            if (!it) throw new Error('בחרו תלמיד מהרשימה');
            await post(`/meetings/${meetingId}/absences`, { student_id: it.s.student_id, note: $('#aNote', m).value });
            ok('עודכן שלא ישתתף');
            onDone();
        } }, { label: 'ביטול' }],
        onOpen: m => { chosen = bindPicker(m, 'aPick', items, { selected: items.find(it => it.s.student_id === studentId) }); }
    });
}

function bookDialog(meetingId, students, { studentId = null, onDone }) {
    modal({
        title: studentId ? 'הזזת פגישה' : 'קביעת פגישה בשם הורה', icon: 'fa-calendar-plus',
        body: `<form class="form-grid">
            <label class="field full"><span>תלמיד</span><select class="input" id="bStudent">${students.map(s => `<option value="${s.student_id}" ${s.student_id === studentId ? 'selected' : ''}>${esc(`${s.first_name} ${s.last_name}`)}${s.time ? ` (כרגע ${s.time})` : s.status === 'absent' ? ' (הודיע שלא יגיע)' : ''}</option>`).join('')}</select></label>
            <label class="field"><span>אורך</span><select class="input" id="bDur"></select></label>
            <label class="field"><span>שעה</span><select class="input ltr-input" id="bTime"></select></label>
            <p class="text-muted full" id="bHint"></p></form>`,
        buttons: [{ label: 'שמירה', cls: 'btn-primary', icon: 'fa-save', action: async m => {
            const time = $('#bTime', m).value;
            if (!time) throw new Error('אין שעה פנויה');
            await post(`/meetings/${meetingId}/bookings`, { student_id: +$('#bStudent', m).value, time, duration: +$('#bDur', m).value });
            ok('הפגישה נשמרה');
            onDone();
        } }, { label: 'ביטול' }],
        onOpen: m => {
            const load = async keepDur => {
                const sid = $('#bStudent', m).value, dur = keepDur ? $('#bDur', m).value : '';
                try {
                    const r = await get(`/meetings/${meetingId}/free?student_id=${sid}${dur ? `&duration=${dur}` : ''}`);
                    $('#bDur', m).innerHTML = r.durations.map(d => `<option value="${d}" ${d === r.duration ? 'selected' : ''}>${d} דקות</option>`).join('');
                    $('#bTime', m).innerHTML = r.starts.length ? r.starts.map(s => `<option>${s}</option>`).join('') : '<option value="">אין שעות פנויות</option>';
                    $('#bHint', m).textContent = `בטלפון פתוח כרגע עד ${r.open_until}. כאן אפשר לקבוע גם אחרי השעה הזו.`;
                } catch (e) { fail(e); }
            };
            $('#bStudent', m).onchange = () => load(false);
            $('#bDur', m).onchange = () => load(true);
            load(false);
        }
    });
}

export const BookingsView = {
    async render(el, params, cached = null) {
        clearInterval(timer);
        const meetings = cached ? cached.meetings : await get('/meetings');
        if (!meetings.length) { el.innerHTML = `<div class="card">${emptyState('fa-calendar-plus', 'אין אסיפות', '', '<a class="btn btn-primary" href="#meetings?new=1">אסיפה חדשה</a>')}</div>`; return; }
        const m = meetings.find(x => x.id === +params.meeting) || meetings.find(x => x.phone_status !== 'closed') || meetings[0];
        const data = cached && cached.m === m.id ? cached.data : await get(`/meetings/${m.id}/bookings`);
        const byClass = new Map();
        for (const r of data.rows) {
            if (!byClass.has(r.class_id)) byClass.set(r.class_id, { name: r.class_name, teacher: r.teacher_name, rows: [] });
            byClass.get(r.class_id).rows.push(r);
        }
        if (ui.meeting !== m.id) Object.assign(ui, { meeting: m.id, classes: null, status: 'all', q: '' });
        if (params.class) ui.classes = new Set([+params.class]);
        const clsOn = id => !ui.classes || ui.classes.has(id);
        const qOk = r => !ui.q || norm(`${r.first_name} ${r.last_name} ${r.father_name || ''} ${r.phones.join(' ')} ${r.absence_phone || ''}`).includes(norm(ui.q));
        const pass = r => clsOn(r.class_id) && (ui.status === 'all' || r.status === ui.status) && qOk(r);
        const shown = data.rows.filter(pass);
        const absents = shown.filter(r => r.status === 'absent');
        const filtered = !!ui.classes || ui.status !== 'all' || !!ui.q;
        // פילוח לפי כיתה (לפי הכיתות שנבחרו)
        const brk = [...byClass].filter(([id]) => clsOn(id)).map(([id, c]) => {
            const n = s => c.rows.filter(r => r.status === s).length;
            const info = data.classes[id] || {};
            const last = Math.max(0, ...c.rows.filter(r => r.status === 'booked').map(r => r.start_min + r.duration));
            return { id, name: c.name, teacher: c.teacher, total: c.rows.length, booked: n('booked'), missing: n('missing'), absent: n('absent'), last, info };
        });
        const hh = x => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
        const bookedRows = data.rows.filter(r => r.status === 'booked' && clsOn(r.class_id));
        const durs = [...new Set(bookedRows.map(r => r.duration))].sort((a, b) => a - b);
        const srcs = [...new Set(bookedRows.map(r => r.source))];
        const st = STATUS[m.phone_status] || STATUS.closed;
        const phones = r => (r.status === 'absent' && r.absence_phone ? [r.absence_phone] : r.phones).map(p => `<span class="ltr">${phoneFmt(p)}</span>`).join('<br>');
        const reload = () => BookingsView.render(el, params);

        el.innerHTML = `
            <div class="page-head">
                <div><h2><i class="fas fa-clock"></i> פגישות — שליטה בזמן אמת</h2><p>${esc(m.name)}${m.meeting_date ? ` · ${esc(hebrewDate(m.meeting_date))}` : ''} · <span class="badge ${st[1]}">${st[0]}</span>
                    · ${data.capacity_mode === 'all' ? 'כל השעות פתוחות' : 'זמן פתוח לפי הביקוש'} · <span class="text-muted" id="bUpdated"></span></p></div>
                <div class="toolbar">
                    <select class="input" id="bMeeting" style="width:auto">${meetings.map(x => `<option value="${x.id}" ${x.id === m.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
                    <button class="btn btn-primary" id="bAuto" title="קביעת שעה לכל מי שעוד לא קבע — בכיתות שמוצגות"><i class="fas fa-magic"></i> שיבוץ אוטומטי למי שלא קבע</button>
                    <button class="btn btn-outline" id="bExport" title="הורדה לאקסל — לפי הסינון"><i class="fas fa-file-excel"></i> הורדה לאקסל</button>
                    <button class="btn btn-outline" id="bRefresh"><i class="fas fa-sync"></i> רענון</button>
                    <a class="btn btn-outline" href="#meetings?id=${m.id}"><i class="fas fa-cog"></i> הגדרות האסיפה</a>
                </div>
            </div>
            <div class="stats-row">
                <div class="stat-card"><div class="stat-ico"><i class="fas fa-user-graduate"></i></div><div><div class="stat-label">תלמידים באסיפה</div><div class="stat-value num">${data.totals.students}</div></div></div>
                <div class="stat-card"><div class="stat-ico green"><i class="fas fa-check"></i></div><div><div class="stat-label">קבעו פגישה</div><div class="stat-value num">${data.totals.booked}</div></div></div>
                <div class="stat-card"><div class="stat-ico amber"><i class="fas fa-hourglass-half"></i></div><div><div class="stat-label">עדיין לא קבעו</div><div class="stat-value num">${data.totals.missing}</div></div></div>
                <div class="stat-card"><div class="stat-ico violet"><i class="fas fa-phone-volume"></i></div><div><div class="stat-label">לא ישתתפו — ייצרו קשר עם המלמד</div><div class="stat-value num">${data.totals.absent}</div></div></div>
            </div>
            <div class="card" style="padding:12px 16px">
                <div class="toolbar" style="justify-content:space-between;gap:10px">
                    <div class="chips" id="bStatus">${[['all', 'הכול', data.rows.length], ['booked', 'קבעו', data.totals.booked], ['missing', 'לא קבעו', data.totals.missing], ['absent', 'לא ישתתפו', data.totals.absent]].map(([v, t, n]) => `<label class="chip ${ui.status === v ? 'on' : ''}"><input type="radio" name="bst" value="${v}">${t} <small class="text-muted">${n}</small></label>`).join('')}</div>
                    <div class="toolbar"><input class="input" id="bQ" placeholder="חיפוש: תלמיד, אבא או טלפון" value="${esc(ui.q)}" style="width:230px">
                        <div class="chips"><label class="chip ${ui.view === 'classes' ? 'on' : ''}"><input type="radio" name="bview" value="classes"><i class="fas fa-th-large"></i> לפי כיתות</label><label class="chip ${ui.view === 'table' ? 'on' : ''}"><input type="radio" name="bview" value="table"><i class="fas fa-list"></i> טבלה אחת</label></div></div>
                </div>
                <div class="chips" id="bCls" style="margin-top:10px"><label class="chip ${!ui.classes ? 'on' : ''}"><input type="checkbox" value="all">כל הכיתות</label>${[...byClass].map(([id, c]) => `<label class="chip ${ui.classes && ui.classes.has(id) ? 'on' : ''}" title="${esc(c.teacher || '')}"><input type="checkbox" value="${id}">${esc(c.name)}</label>`).join('')}</div>
                ${filtered ? `<div class="text-muted" style="margin-top:8px">מוצגים ${shown.length} מתוך ${data.rows.length} תלמידים · <a href="#" id="bClear">ניקוי הסינון</a></div>` : ''}
            </div>
            <div class="card flush"><div class="card-head" style="padding-bottom:10px"><h3><i class="fas fa-chart-bar"></i> פילוח לפי כיתות</h3>
                <div class="toolbar">${durs.map(d => `<span class="badge">${d} דק׳: ${bookedRows.filter(r => r.duration === d).length}</span>`).join('')}${srcs.map(x => `<span class="badge">${SOURCE[x] || esc(x)}: ${bookedRows.filter(r => r.source === x).length}</span>`).join('')}
                    <button class="btn btn-sm btn-outline" id="bBrk">${ui.breakdown ? 'הסתרה' : 'הצגה'}</button></div></div>
                ${ui.breakdown ? `<div class="table-container"><table class="modern-table"><thead><tr><th>כיתה</th><th>מלמד</th><th>תלמידים</th><th>קבעו</th><th>לא קבעו</th><th>לא ישתתפו</th><th style="width:200px">התקדמות</th><th>פגישה אחרונה עד</th><th>פתוח בטלפון עד</th></tr></thead>
                <tbody>${brk.map(b => { const pct = b.total ? Math.round((b.booked + b.absent) * 100 / b.total) : 0; return `<tr data-brk="${b.id}" style="cursor:pointer" title="הצגת הכיתה בלבד"><td><b>${esc(b.name)}</b></td><td class="text-muted">${esc(b.teacher || '')}</td><td class="num">${b.total}</td><td class="num">${b.booked}</td><td class="num">${b.missing ? `<b>${b.missing}</b>` : 0}</td><td class="num">${b.absent}</td>
                    <td><div style="display:flex;align-items:center;gap:6px"><div style="flex:1;height:8px;border-radius:9px;background:#eef2f7;overflow:hidden"><div style="width:${pct}%;height:100%;background:${pct === 100 ? '#16a34a' : 'var(--primary-color)'}"></div></div><small class="num">${pct}%</small></div></td>
                    <td class="num">${b.last ? hh(b.last) : '—'}</td><td class="num">${esc(b.info.open_until || '')}${b.info.end && b.info.open_until !== b.info.end ? ` <small class="text-muted">/ ${esc(b.info.end)}</small>` : ''}</td></tr>`; }).join('')}
                ${brk.length > 1 ? `<tr style="font-weight:700;background:#f8fafc"><td>סה״כ</td><td></td>${['total', 'booked', 'missing', 'absent'].map(k => `<td class="num">${brk.reduce((a, b) => a + b[k], 0)}</td>`).join('')}<td></td><td></td><td></td></tr>` : ''}</tbody></table></div>` : ''}
            </div>
            ${(data.ops || []).length ? `<div class="card flush"><div class="card-head" style="padding-bottom:10px"><h3><i class="fas fa-history"></i> שינויים אוטומטיים — שיבוץ וצופף</h3></div>
                <div class="table-container"><table class="modern-table"><thead><tr><th>מתי</th><th>פעולה</th><th>ע״י</th><th>מצב</th><th></th></tr></thead>
                <tbody>${data.ops.map(o => `<tr><td class="num">${esc(String(o.at).slice(5, 16).replace('-', '/'))}</td><td><b>${esc(o.title)}</b></td><td>${esc(o.by || '')}</td>
                    <td>${o.undone_at ? `<span class="badge">שוחזר ${esc(String(o.undone_at).slice(11, 16))}</span>${o.undo_note ? `<div class="text-muted" style="font-size:12px">${esc(o.undo_note)}</div>` : ''}` : '<span class="badge badge-success">פעיל</span>'}</td>
                    <td style="white-space:nowrap"><button class="btn btn-sm btn-outline" data-op-view="${o.id}"><i class="fas fa-list"></i> פרטים</button>
                    ${o.undone_at ? '' : `<button class="btn btn-sm btn-outline" data-op-undo="${o.id}"><i class="fas fa-undo"></i> שחזור</button>`}</td></tr>`).join('')}</tbody></table></div></div>` : ''}
            ${ui.view === 'table' ? `<div class="card flush"><div class="card-head"><h3><i class="fas fa-list"></i> כל התלמידים (${shown.length})</h3></div>
                <div class="table-container"><table class="modern-table"><thead><tr><th>כיתה</th><th>תלמיד</th><th>שם האב</th><th>מצב</th><th>שעה</th><th>טלפונים</th><th>נקבע דרך</th></tr></thead>
                <tbody>${[...shown].sort((a, b) => (a.start_min ?? 99999) - (b.start_min ?? 99999)).map(r => `<tr><td>${esc(r.class_name)}</td><td><b>${esc(r.first_name)} ${esc(r.last_name)}</b></td><td>${esc(r.father_name || '')}</td>
                    <td><span class="badge ${STAT[r.status][1]}">${STAT[r.status][0]}</span></td><td class="num">${r.time ? `<b>${r.time}</b>–${r.end_time}` : ''}</td><td>${phones(r)}</td><td>${r.source ? `<span class="badge">${SOURCE[r.source] || esc(r.source)}</span>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="text-muted" style="text-align:center;padding:20px">אין תלמידים שמתאימים לסינון</td></tr>'}</tbody></table></div></div>` : ''}
            ${ui.view === 'classes' && (ui.status === 'all' || ui.status === 'absent') ? `<div class="card flush"><div class="card-head" style="padding-bottom:10px"><h3><i class="fas fa-phone-volume"></i> לא ישתתפו באסיפה — ייצרו קשר עם המלמד אחרי האסיפה</h3>
                <button class="btn btn-sm btn-primary" id="absAdd"><i class="fas fa-plus"></i> הוספה</button></div>
            ${absents.length ? `<div class="table-container"><table class="modern-table"><thead><tr><th>תלמיד</th><th>כיתה</th><th>טלפון</th><th>מתי</th><th>הערה</th><th>טופל</th><th></th></tr></thead>
                <tbody>${absents.map(r => `<tr><td><b>${esc(r.first_name)} ${esc(r.last_name)}</b>${r.father_name ? `<div class="text-muted" style="font-size:12px">אבא: ${esc(r.father_name)}</div>` : ''}</td><td>${esc(r.class_name)}</td><td>${phones(r)}</td>
                    <td class="num text-muted">${esc(r.absent_at || '')}</td><td class="text-muted">${r.absence_source === 'web' ? '<span class="badge">מזכירות</span> ' : ''}${esc(r.absence_note || '')}</td><td><label class="check"><input type="checkbox" data-handled="${r.student_id}" ${r.handled ? 'checked' : ''}> טופל</label></td>
                    <td><button class="icon-btn" data-unabsent="${r.student_id}" data-name="${esc(r.first_name)}" title="ביטול הדיווח — יחזור לרשימת מי שלא קבע"><i class="fas fa-undo"></i></button></td></tr>`).join('')}</tbody></table></div>` : '<p class="text-muted" style="padding:0 16px 14px">אין דיווחים</p>'}</div>` : ''}
            ${ui.view !== 'classes' || ui.status === 'absent' ? '' : [...byClass].filter(([id]) => clsOn(id)).map(([id, c]) => {
                const info = data.classes[id] || {};
                const rows = c.rows.filter(pass);
                if (filtered && !rows.length) return '';
                const booked = rows.filter(r => r.status === 'booked'), missing = rows.filter(r => r.status === 'missing');
                return `<div class="card flush" data-class="${id}">
                    <div class="card-head" style="padding-bottom:10px">
                        <h3><i class="fas fa-chalkboard-teacher"></i> ${esc(c.name)}${c.teacher ? ` <span class="text-muted" style="font-weight:400">· ${esc(c.teacher)}</span>` : ''}</h3>
                        <div class="toolbar">
                            <span class="badge" title="שעות הכיתה">${info.start || ''}–${info.end || ''}</span>${info.overflow ? `<span class="badge" title="נפתח רק כשהכול מלא">הרחבה עד ${info.overflow}</span>` : ''}
                            <span class="badge badge-primary" title="עד מתי אפשר לקבוע כרגע בטלפון">פתוח בטלפון עד ${info.open_until || ''}</span>
                            <span class="text-muted">${c.rows.filter(r => r.status === 'booked').length} קבעו · ${c.rows.filter(r => r.status === 'missing').length} לא קבעו</span>
                            <button class="btn btn-sm btn-secondary" data-book-class="${id}"><i class="fas fa-plus"></i> קביעה</button>
                            <button class="btn btn-sm btn-outline" data-compact="${id}" title="הצעה לסגור חורים — פגישות מהסוף עוברות קדימה"><i class="fas fa-compress-alt"></i> צופף</button>
                            <button class="btn btn-sm btn-outline" data-block-class="${id}"><i class="fas fa-ban"></i> חסימת שעה</button>
                        </div></div>
                    ${info.blocked && info.blocked.length ? `<div style="padding:0 16px 10px"><span class="text-muted">שעות חסומות:</span> ${info.blocked.map(b => `<span class="badge badge-danger">${b} <button class="icon-btn" style="width:18px;height:18px" data-unblock="${id}" data-time="${b}" title="שחרור"><i class="fas fa-times"></i></button></span>`).join(' ')}</div>` : ''}
                    ${booked.length ? `<div class="table-container"><table class="modern-table"><thead><tr><th style="width:110px">שעה</th><th>תלמיד</th><th>שם האב</th><th>טלפונים</th><th>נקבע דרך</th><th></th></tr></thead>
                        <tbody>${booked.map(r => `<tr><td class="num"><b>${r.time}</b>–${r.end_time}</td><td><b>${esc(r.first_name)} ${esc(r.last_name)}</b></td><td>${esc(r.father_name || '')}</td>
                            <td>${phones(r)}</td><td><span class="badge">${SOURCE[r.source] || esc(r.source)}</span></td>
                            <td class="td-actions"><button class="icon-btn" data-move="${r.student_id}" data-cls="${id}" title="הזזה"><i class="fas fa-arrows-alt-v"></i></button>
                                <button class="icon-btn" data-absent="${r.student_id}" data-cls="${id}" title="לא ישתתף"><i class="fas fa-user-slash"></i></button>
                                <button class="icon-btn danger" data-cancel="${r.student_id}" data-name="${esc(r.first_name)}" title="ביטול"><i class="fas fa-times"></i></button></td></tr>`).join('')}</tbody></table></div>`
                        : '<p class="text-muted" style="padding:0 16px 12px">עדיין לא נקבעו פגישות בכיתה</p>'}
                    ${missing.length ? `<div style="padding:8px 16px 14px;border-top:1px solid var(--border-color)"><span class="text-muted">לא קבעו:</span> ${missing.map(r => esc(`${r.first_name} ${r.last_name}`)).join(' · ')}</div>` : ''}
                </div>`;
            }).join('') || `<div class="card">${emptyState('fa-chalkboard', 'לא הוגדרו כיתות באסיפה', '', `<a class="btn btn-primary" href="#meetings?id=${m.id}">להגדרת האסיפה</a>`)}</div>`}`;

        $('#bUpdated', el).textContent = `עודכן ${new Date().toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
        $('#bMeeting', el).onchange = e => go('bookings', { meeting: e.target.value });
        const redraw = () => { if (params.class) { delete params.class; go('bookings', { meeting: m.id }); } else BookingsView.render(el, params, { meetings, m: m.id, data }); };
        $$('#bStatus input', el).forEach(i => i.onchange = () => { ui.status = i.value; redraw(); });
        $$('[name=bview]', el).forEach(i => i.onchange = () => { ui.view = i.value; redraw(); });
        $$('#bCls input', el).forEach(i => i.onchange = () => {
            if (i.value === 'all') ui.classes = null;
            else { const id = +i.value; const set = new Set(ui.classes || []); set.has(id) ? set.delete(id) : set.add(id); ui.classes = set.size ? set : null; }
            redraw();
        });
        $$('[data-brk]', el).forEach(tr => tr.onclick = () => { ui.classes = new Set([+tr.dataset.brk]); redraw(); });
        $('#bBrk', el).onclick = () => { ui.breakdown = !ui.breakdown; redraw(); };
        const clr = $('#bClear', el);
        if (clr) clr.onclick = e => { e.preventDefault(); Object.assign(ui, { classes: null, status: 'all', q: '' }); redraw(); };
        let qt = null;
        $('#bQ', el).oninput = e => { clearTimeout(qt); qt = setTimeout(() => { ui.q = e.target.value.trim(); redraw(); }, 350); };
        if (ui.q) { const q = $('#bQ', el); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
        $('#bAuto', el).onclick = async () => {
            const miss = data.rows.filter(r => r.status === 'missing' && clsOn(r.class_id));
            if (!miss.length) return ok('כולם כבר קבעו או הודיעו שלא ישתתפו');
            const btn = $('#bAuto', el), html = btn.innerHTML;
            btn.disabled = true; btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> מחשב שיבוץ...';
            let p;
            try { p = await post(`/meetings/${m.id}/autofill`, { class_ids: ui.classes ? [...ui.classes] : [] }); }
            catch (e) { return fail(e); }
            finally { btn.disabled = false; btn.innerHTML = html; }
            if (!p.plan.length) return fail(new Error('לא נמצאו שעות פנויות לשיבוץ'));
            modal({ title: `הצעת שיבוץ — ${p.plan.length} תלמידים`, icon: 'fa-magic', wide: true,
                body: `<p>זו הצעה בלבד — <b>עוד לא נשמר כלום</b>. אפשר לשנות שעה לכל תלמיד או להוריד את הסימון ממי שלא רוצים לשבץ.</p>
                    <div class="table-container"><table class="modern-table"><thead><tr><th></th><th>כיתה</th><th>תלמיד</th><th>שעה</th><th></th></tr></thead><tbody>
                    ${p.plan.map((x, i) => `<tr><td><input type="checkbox" class="af-on" data-i="${i}" checked></td><td>${esc(x.class_name)}</td><td><b>${esc(x.name)}</b></td>
                        <td><select class="input ltr-input af-time" data-i="${i}" style="width:110px">${x.options.map(o => `<option ${o === x.time ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
                        <td class="text-muted" style="font-size:12px">${esc(x.note || '')}</td></tr>`).join('')}</tbody></table></div>
                    ${p.failed.length ? `<div class="notice warning" style="margin-top:10px">לא נמצאה שעה עבור: ${p.failed.map(x => esc(`${x.name} (${x.class_name})`)).join(', ')}</div>` : ''}
                    <div class="notice" style="margin-top:10px"><i class="fas fa-info-circle"></i><span>ההורים לא מקבלים הודעה. אחרי השמירה הפעולה מופיעה ב"שינויים אוטומטיים" ואפשר לשחזר אותה.</span></div>`,
                buttons: [{ label: 'שמירת השיבוץ', cls: 'btn-primary', icon: 'fa-check', action: async back => {
                    const items = p.plan.map((x, i) => ({ ...x, on: back.querySelector(`.af-on[data-i="${i}"]`).checked, time: back.querySelector(`.af-time[data-i="${i}"]`).value }))
                        .filter(x => x.on).map(x => ({ student_id: x.student_id, time: x.time, duration: x.duration }));
                    const seen = new Set();
                    for (const x of items) { const k = `${p.plan.find(y => y.student_id === x.student_id).class_id}|${x.time}`; if (seen.has(k)) throw new Error(`השעה ${x.time} נבחרה פעמיים באותה כיתה`); seen.add(k); }
                    const r = await post(`/meetings/${m.id}/autofill`, { items });
                    ok(`שובצו ${r.done.length}${r.failed.length ? ` · לא שובצו: ${r.failed.map(x => `${x.name} (${x.why})`).join(', ')}` : ''}`);
                    reload();
                } }, { label: 'ביטול' }] });
        };
        $$('[data-compact]', el).forEach(b => b.onclick = async () => {
            let p;
            const html = b.innerHTML; b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> מחשב...';
            try { p = await get(`/meetings/${m.id}/compact?class_id=${b.dataset.compact}`); } catch (e) { return fail(e); }
            finally { b.disabled = false; b.innerHTML = html; }
            if (!p.moves.length) return ok('אין חורים שאפשר לסגור בכיתה הזו');
            modal({ title: 'הצעה לצופף את הפגישות', icon: 'fa-compress-alt', wide: true,
                body: `<p>הפגישות יסתיימו ב־<b>${p.new_end}</b> במקום ${p.old_end}. ${p.moves.length} הורים יעברו לשעה מוקדמת יותר:</p>
                    <div class="table-container"><table class="modern-table"><thead><tr><th>תלמיד</th><th>שעה עכשיו</th><th>שעה חדשה</th></tr></thead><tbody>${p.moves.map(x => `<tr><td>${esc(x.name)}</td><td class="num">${x.from}</td><td class="num"><b>${x.to}</b></td></tr>`).join('')}</tbody></table></div>
                    <div class="notice warning" style="margin-top:10px"><i class="fas fa-exclamation-triangle"></i><span>ההורים לא מקבלים הודעה על השינוי — צריך לעדכן אותם. תלמידים עם הגבלה (מוחרגים) לא מוזזים.</span></div>`,
                buttons: [{ label: 'ביצוע ההזזות', cls: 'btn-primary', icon: 'fa-check', action: async () => {
                    const r = await post(`/meetings/${m.id}/compact`, { class_id: +b.dataset.compact });
                    ok(`הוזזו ${r.moved} פגישות`); reload();
                } }, { label: 'ביטול' }] });
        });
        const opOf = id => (data.ops || []).find(o => o.id === +id);
        const slot = x => x ? `<b>${x.time}</b>–${x.end}` : '<span class="text-muted">לא היה קבוע</span>';
        $$('[data-op-view]', el).forEach(b => b.onclick = () => {
            const o = opOf(b.dataset.opView);
            modal({ title: o.title, icon: 'fa-history', wide: true,
                body: `<p class="text-muted">${esc(String(o.at).slice(0, 16))} · ${esc(o.by || '')}${o.undone_at ? ` · שוחזר ${esc(String(o.undone_at).slice(0, 16))} ע״י ${esc(o.undone_by || '')}` : ''}</p>
                    <div class="table-container"><table class="modern-table"><thead><tr><th>כיתה</th><th>תלמיד</th><th>לפני</th><th>אחרי</th></tr></thead>
                    <tbody>${o.items.map(i => `<tr><td>${esc(i.class_name)}</td><td>${esc(i.name)}</td><td class="num">${slot(i.before)}</td><td class="num">${slot(i.after)}</td></tr>`).join('')}</tbody></table></div>`,
                buttons: [{ label: 'סגירה', cls: 'btn-primary' }] });
        });
        $$('[data-op-undo]', el).forEach(b => b.onclick = async () => {
            const o = opOf(b.dataset.opUndo);
            if (!await confirmDialog('שחזור', `להחזיר את ${o.items.length} התלמידים של "${o.title}" למצב שלפני? ${o.kind === 'autofill' ? 'הפגישות שנקבעו אוטומטית יימחקו.' : 'כל אחד יחזור לשעה הקודמת שלו.'} מי שהפגישה שלו שונתה מאז — לא ייגעו בו.`, { okLabel: 'שחזור' })) return;
            b.disabled = true; b.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> משחזר...';
            try {
                const r = await post(`/meetings/${m.id}/ops/${o.id}/undo`, {});
                ok(`שוחזרו ${r.restored}${r.skipped.length ? ` · לא שוחזרו ${r.skipped.length}: ${r.skipped.join(', ')}` : ''}`);
                reload();
            } catch (e) { fail(e); b.disabled = false; b.innerHTML = '<i class="fas fa-undo"></i> שחזור'; }
        });
        $('#bExport', el).onclick = () => {
            const rows = [...shown].sort((a, b) => a.class_name.localeCompare(b.class_name, 'he') || (a.start_min ?? 99999) - (b.start_min ?? 99999));
            downloadCsv(`פגישות - ${m.name}.csv`, [['כיתה', 'מלמד', 'שעה', 'עד', 'אורך (דק׳)', 'תלמיד', 'שם האב', 'מצב', 'טלפונים', 'נקבע דרך', 'הערה'],
                ...rows.map(r => [r.class_name, r.teacher_name || '', r.time || '', r.end_time || '', r.duration || '', `${r.first_name} ${r.last_name}`, r.father_name || '', STAT[r.status][0],
                    (r.phones || []).join(' / '), r.source ? (SOURCE[r.source] || r.source) : '', r.absence_note || ''])]);
            ok(`הורדו ${rows.length} שורות`);
        };
        $('#bRefresh', el).onclick = reload;
        $$('[data-handled]', el).forEach(cb => cb.onchange = async () => {
            try { await put(`/meetings/${m.id}/absences/${cb.dataset.handled}`, { handled: cb.checked }); ok('עודכן'); } catch (e) { cb.checked = !cb.checked; fail(e); }
        });
        $$('[data-cancel]', el).forEach(b => b.onclick = async () => {
            if (!await confirmDialog('ביטול פגישה', `לבטל את הפגישה של ${esc(b.dataset.name)}?`, { okLabel: 'ביטול הפגישה', danger: true })) return;
            try { await del(`/meetings/${m.id}/bookings/${b.dataset.cancel}`); ok('הפגישה בוטלה'); reload(); } catch (e) { fail(e); }
        });
        const studentsOf = cls => byClass.get(cls).rows;
        const ab = $('#absAdd', el);
        if (ab) ab.onclick = () => absentDialog(m.id, data.rows, { onDone: reload });
        $$('[data-absent]', el).forEach(b => b.onclick = () => absentDialog(m.id, studentsOf(+b.dataset.cls), { studentId: +b.dataset.absent, onDone: reload }));
        $$('[data-unabsent]', el).forEach(b => b.onclick = async () => {
            if (!await confirmDialog('ביטול הדיווח', `${esc(b.dataset.name)} יחזור לרשימת מי שעוד לא קבע. להמשיך?`, { okLabel: 'ביטול הדיווח' })) return;
            try { await del(`/meetings/${m.id}/absences/${b.dataset.unabsent}`); ok('הדיווח בוטל'); reload(); } catch (e) { fail(e); }
        });
        $$('[data-book-class]', el).forEach(b => b.onclick = () => {
            const rows = studentsOf(+b.dataset.bookClass);
            const sorted = [...rows.filter(r => r.status !== 'booked'), ...rows.filter(r => r.status === 'booked')];
            bookDialog(m.id, sorted, { onDone: reload });
        });
        $$('[data-move]', el).forEach(b => b.onclick = () => bookDialog(m.id, studentsOf(+b.dataset.cls), { studentId: +b.dataset.move, onDone: reload }));
        $$('[data-block-class]', el).forEach(b => b.onclick = () => {
            const info = data.classes[b.dataset.blockClass] || {};
            modal({
                title: 'חסימת שעה', icon: 'fa-ban',
                body: `<form><label class="field"><span>שעה לחסימה (למשל הפסקה)</span><input class="input ltr-input" type="time" step="${(info.step || 5) * 60}" id="blTime" min="${info.start}" max="${info.overflow || info.end}"></label>
                    <small class="text-muted">פרק אחד של ${info.step || 5} דקות. אפשר לחסום כמה פעמים לחסימת זמן ארוך יותר.</small></form>`,
                buttons: [{ label: 'חסימה', cls: 'btn-primary', icon: 'fa-ban', action: async mm => {
                    await post(`/meetings/${m.id}/blocks`, { class_id: +b.dataset.blockClass, time: $('#blTime', mm).value }); ok('השעה נחסמה'); reload();
                } }, { label: 'ביטול' }]
            });
        });
        $$('[data-unblock]', el).forEach(b => b.onclick = async () => {
            try { await del(`/meetings/${m.id}/blocks`, { class_id: +b.dataset.unblock, time: b.dataset.time }); ok('השעה שוחררה'); reload(); } catch (e) { fail(e); }
        });

        // רענון אוטומטי כל 20 שניות כל עוד המסך פתוח ואין חלון פתוח
        timer = setInterval(() => {
            if (!el.isConnected || !location.hash.startsWith('#bookings')) return clearInterval(timer);
            if (!document.querySelector('.modal') && document.activeElement !== $('#bQ', el)) reload();
        }, 20000);
    }
};
