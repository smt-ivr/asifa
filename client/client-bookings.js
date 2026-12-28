// ============================================================
//  client-bookings.js — שליטה בזמן אמת על הפגישות
//  לכל כיתה: השעות, הזמן הפתוח כרגע להרשמה (לפי הביקוש), הפגישות לפי שעה, מי לא קבע,
//  שעות שנחסמו. פעולות: קביעה/הזזה בשם הורה, ביטול, חסימת שעה ושחרורה, טיפול ב"חזרו אליי".
//  מתרענן לבד כל 20 שניות.
// ============================================================
import { get, post, put, del, esc, $, $$, ok, fail, phoneFmt, emptyState, confirmDialog, modal, go } from './client-app.js';
import { hebrewDate } from './client-hebdate.js';

const SOURCE = { phone: 'טלפון', web: 'מזכירות', auto: 'אוטומטי' };
const STATUS = { closed: ['סגורה בטלפון', ''], open: ['פתוחה להרשמה בטלפון', 'badge-success'], locked: ['ההרשמה נסגרה (שמיעה בלבד)', 'badge-warning'] };
let timer = null;

// "לא ישתתף" מהאתר — המזכירות מעדכנת בשם ההורה
function absentDialog(meetingId, students, { studentId = null, onDone }) {
    const list = students.filter(s => s.status !== 'absent');
    if (!list.length) return fail(new Error('כל התלמידים כבר דווחו'));
    const label = s => `${s.first_name} ${s.last_name}${s.father_name ? ` · אבא: ${s.father_name}` : ''} · ${s.class_name}${s.time ? ` · פגישה ב־${s.time} תבוטל` : ''}`;
    const pre = list.find(s => s.student_id === studentId);
    modal({
        title: 'הוספה: לא ישתתף באסיפה', icon: 'fa-user-slash',
        body: `<form class="form-grid">
            <label class="field full"><span>שם התלמיד או שם האבא</span><input class="input" id="aQ" list="aList" autocomplete="off" placeholder="התחילו להקליד..." value="${pre ? esc(label(pre)) : ''}">
                <datalist id="aList">${list.map(s => `<option value="${esc(label(s))}"></option>`).join('')}</datalist></label>
            <label class="check full"><input type="checkbox" id="aPerm"> קבוע — לא משתתף בשום אסיפה (גם באסיפות הבאות)</label>
            <label class="field full"><span>הערה (לא חובה)</span><input class="input" id="aNote" placeholder="למשל: האב התקשר למזכירות"></label></form>`,
        buttons: [{ label: 'הוספה', cls: 'btn-primary', icon: 'fa-check', action: async m => {
            const v = $('#aQ', m).value.trim();
            const st = list.find(s => label(s) === v);
            if (!st) throw new Error('בחרו תלמיד מהרשימה');
            await post(`/meetings/${meetingId}/absences`, { student_id: st.student_id, note: $('#aNote', m).value, permanent: $('#aPerm', m).checked });
            ok('עודכן שלא ישתתף');
            onDone();
        } }, { label: 'ביטול' }]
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
    async render(el, params) {
        clearInterval(timer);
        const meetings = await get('/meetings');
        if (!meetings.length) { el.innerHTML = `<div class="card">${emptyState('fa-calendar-plus', 'אין אסיפות', '', '<a class="btn btn-primary" href="#meetings?new=1">אסיפה חדשה</a>')}</div>`; return; }
        const m = meetings.find(x => x.id === +params.meeting) || meetings.find(x => x.phone_status !== 'closed') || meetings[0];
        const data = await get(`/meetings/${m.id}/bookings`);
        const byClass = new Map();
        for (const r of data.rows) {
            if (!byClass.has(r.class_id)) byClass.set(r.class_id, { name: r.class_name, teacher: r.teacher_name, rows: [] });
            byClass.get(r.class_id).rows.push(r);
        }
        const classFilter = params.class ? +params.class : null;
        const absents = data.rows.filter(r => r.status === 'absent' && (!classFilter || r.class_id === classFilter));
        const st = STATUS[m.phone_status] || STATUS.closed;
        const phones = r => (r.status === 'absent' && r.absence_phone ? [r.absence_phone] : r.phones).map(p => `<span class="ltr">${phoneFmt(p)}</span>`).join('<br>');
        const reload = () => BookingsView.render(el, params);

        el.innerHTML = `
            <div class="page-head">
                <div><h2><i class="fas fa-clock"></i> פגישות — שליטה בזמן אמת</h2><p>${esc(m.name)}${m.meeting_date ? ` · ${esc(hebrewDate(m.meeting_date))}` : ''} · <span class="badge ${st[1]}">${st[0]}</span>
                    · ${data.capacity_mode === 'all' ? 'כל השעות פתוחות' : 'זמן פתוח לפי הביקוש'} · <span class="text-muted" id="bUpdated"></span></p></div>
                <div class="toolbar">
                    <select class="input" id="bMeeting" style="width:auto">${meetings.map(x => `<option value="${x.id}" ${x.id === m.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
                    <select class="input" id="bClass" style="width:auto"><option value="">כל הכיתות</option>${[...byClass].map(([id, c]) => `<option value="${id}" ${classFilter === id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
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
            <div class="card flush"><div class="card-head" style="padding-bottom:10px"><h3><i class="fas fa-phone-volume"></i> לא ישתתפו באסיפה — ייצרו קשר עם המלמד אחרי האסיפה</h3>
                <button class="btn btn-sm btn-primary" id="absAdd"><i class="fas fa-plus"></i> הוספה</button></div>
            ${absents.length ? `<div class="table-container"><table class="modern-table"><thead><tr><th>תלמיד</th><th>כיתה</th><th>טלפון</th><th>מתי</th><th>הערה</th><th>טופל</th><th></th></tr></thead>
                <tbody>${absents.map(r => `<tr><td><b>${esc(r.first_name)} ${esc(r.last_name)}</b>${r.permanent ? ' <span class="badge badge-warning">קבוע</span>' : ''}${r.father_name ? `<div class="text-muted" style="font-size:12px">אבא: ${esc(r.father_name)}</div>` : ''}</td><td>${esc(r.class_name)}</td><td>${phones(r)}</td>
                    <td class="num text-muted">${esc(r.absent_at || '')}</td><td class="text-muted">${r.absence_source === 'web' ? '<span class="badge">מזכירות</span> ' : ''}${esc(r.absence_note || '')}</td><td><label class="check"><input type="checkbox" data-handled="${r.student_id}" ${r.handled ? 'checked' : ''}> טופל</label></td>
                    <td><button class="icon-btn" data-unabsent="${r.student_id}" data-name="${esc(r.first_name)}" title="ביטול הדיווח — יחזור לרשימת מי שלא קבע"><i class="fas fa-undo"></i></button></td></tr>`).join('')}</tbody></table></div>` : '<p class="text-muted" style="padding:0 16px 14px">אין עדיין דיווחים</p>'}</div>
            ${[...byClass].filter(([id]) => !classFilter || id === classFilter).map(([id, c]) => {
                const info = data.classes[id] || {};
                const booked = c.rows.filter(r => r.status === 'booked'), missing = c.rows.filter(r => r.status === 'missing');
                return `<div class="card flush" data-class="${id}">
                    <div class="card-head" style="padding-bottom:10px">
                        <h3><i class="fas fa-chalkboard-teacher"></i> ${esc(c.name)}${c.teacher ? ` <span class="text-muted" style="font-weight:400">· ${esc(c.teacher)}</span>` : ''}</h3>
                        <div class="toolbar">
                            <span class="badge" title="שעות הכיתה">${info.start || ''}–${info.end || ''}</span>${info.overflow ? `<span class="badge" title="נפתח רק כשהכול מלא">הרחבה עד ${info.overflow}</span>` : ''}
                            <span class="badge badge-primary" title="עד מתי אפשר לקבוע כרגע בטלפון">פתוח בטלפון עד ${info.open_until || ''}</span>
                            <span class="text-muted">${booked.length} קבעו · ${missing.length} לא קבעו</span>
                            <button class="btn btn-sm btn-secondary" data-book-class="${id}"><i class="fas fa-plus"></i> קביעה</button>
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
        $('#bClass', el).onchange = e => go('bookings', e.target.value ? { meeting: m.id, class: e.target.value } : { meeting: m.id });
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
            if (!document.querySelector('.modal')) reload();
        }, 20000);
    }
};
