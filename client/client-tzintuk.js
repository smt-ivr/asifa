// ============================================================
//  client-tzintuk.js — צינתוק להורים לפי מצב ההרשמה באסיפה
//  סינון חכם (מי לא קבע / חלק / כולם, לפי כיתות), סימון מי לא יקבל,
//  החרגות קבועות, ובחירת זיהוי חובה — כדי שההורים יחזרו לקו הנכון.
// ============================================================
import { get, put, post, esc, $, $$, ok, fail, confirmDialog, go } from './client-app.js';
import { connBar, bindConnBar } from './client-yemot-conn.js';

const ST = { booked: ['badge-success', 'קבע'], absent: ['badge-warning', 'לא ישתתף'], none: ['', 'לא קבע'] };
const TYPES = [['father', 'אב'], ['mother', 'אם'], ['home', 'בית']];
const WHO = [
    ['some', 'יש ילד שעוד לא קבע', 'משפחה שקבעה לילד אחד ועוד לא לשני — מקבלת'],
    ['none', 'לא קבעו לאף ילד', 'רק משפחות שעוד לא קבעו כלום'],
    ['booked', 'כל מי שקבע פגישה', 'משפחות שיש להן לפחות פגישה אחת שנקבעה — למשל לתזכורת לשמוע את השעות'],
    ['all', 'כל ההורים', 'כולל מי שכבר קבע']
];

export const TzintukView = {
    async render(el, params = {}) {
        let d;
        try { d = await get(`/tzintuk${params.meeting ? `?meeting_id=${params.meeting}` : ''}`); }
        catch (e) { el.innerHTML = `<div class="notice warning">${esc(e.message)}</div>`; return; }

        const st = { who: 'some', classes: new Set(d.classes.map(c => c.id)), q: '', off: new Set(), exclude: new Set(d.exclude), caller: d.locked_caller || d.last_caller };
        // כל משפחה: האם יש ילד פתוח (לא קבע ולא דיווח), האם כולם פתוחים
        const fams = d.families.map(f => ({ ...f, open: f.kids.some(k => k.st === 'none'), allOpen: f.kids.every(k => k.st === 'none') }));
        st.types = new Set(TYPES.map(t => t[0]));
        st.fallback = true;
        // משפחה = כל המספרים של אותם ילדים
        const byKid = new Map();
        fams.forEach(f => f.kids.forEach(k => { if (!byKid.has(k.id)) byKid.set(k.id, []); byKid.get(k.id).push(f); }));
        fams.forEach(f => { f.family = [...new Set(f.kids.flatMap(k => byKid.get(k.id)))]; });
        const typeCount = t => fams.filter(f => f.type === t).length;

        const callers = d.callers.list;
        if (st.caller && !callers.some(c => c.n === st.caller)) callers.push({ n: st.caller, label: 'נשלח ממנו בפעם הקודמת' });

        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-bell"></i> צינתוק להורים</h2>
                <p>שליחת צינתוק למספרים של ההורים לפי מצב ההרשמה — כדי שיתקשרו לקבוע פגישה</p></div>
                <div class="actions">${d.meetings.length > 1 ? `<select class="input" id="tzMeeting">${d.meetings.map(m => `<option value="${m.id}" ${m.id === d.meeting_id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>` : ''}</div></div>
            ${d.conn.connected ? '' : `<div class="card">${connBar(d.conn)}</div>`}
            <div class="card">
                <div class="form-grid">
                    <div class="field full"><span>למי לשלוח</span><div class="chips" id="tzWho">${WHO.map(([v, t, h]) => `<label class="chip ${v === st.who ? 'on' : ''}" title="${esc(h)}"><input type="radio" name="who" value="${v}">${esc(t)}</label>`).join('')}</div></div>
                    <div class="field full"><span>לאיזה מספר</span><div class="chips" id="tzType">${TYPES.map(([v, t]) => `<label class="chip on"><input type="checkbox" value="${v}" checked>${t} <small class="text-muted">${typeCount(v)}</small></label>`).join('')}</div>
                        <label class="check" style="margin-top:6px"><input type="checkbox" id="tzFallback" checked> משפחה שאין לה מספר מהסוג שנבחר — לשלוח למספר אחר שלה</label>
                        <small class="text-muted">לפי מה שמעודכן אצל התלמיד: תווית אב / אם / בית; בלי תווית — נייד נחשב אב וקווי נחשב בית</small></div>
                    <div class="field full"><span>כיתות <button class="btn btn-sm btn-outline" id="tzAllCls" type="button" style="padding:1px 8px;margin-right:6px">הכול / כלום</button></span><div class="chips" id="tzCls">${d.classes.map(c => `<label class="chip on" title="${esc(c.teacher_name || '')}"><input type="checkbox" value="${c.id}" checked>${esc(c.name)}</label>`).join('')}</div></div>
                </div>
                <p class="text-muted" style="margin-top:6px">מי שדיווח "לא נוכל להשתתף" נחשב כמי שסיים. מספר ששייך לכמה ילדים מקבל צינתוק אחד.</p>
            </div>
            <div class="card">
                ${d.locked_caller ? `<div class="field"><span><b>הצינתוק יוצא מהזיהוי</b></span>
                    <div style="margin-top:6px"><span class="badge badge-primary" style="font-size:1rem" dir="ltr"><i class="fas fa-lock"></i> ${esc(d.locked_caller)}</span>
                    <small class="text-muted" style="margin-right:8px">נעול — משנים בהגדרות הטלפון</small></div></div>` : `<div class="field"><span><b>מאיזה זיהוי לשלוח</b> — ההורים יחזרו למספר הזה, ודאו שהוא מוביל לקו של האסיפה</span>
                    ${d.callers.error ? `<div class="notice warning">לא ניתן לטעון את הזיהויים מימות: ${esc(d.callers.error)}</div>` : ''}
                    <div class="chips" id="tzCaller" style="margin-top:6px">${callers.map(c => `<label class="chip ${c.n === st.caller ? 'on' : ''}"><input type="radio" name="cid" value="${esc(c.n)}" ${c.n === st.caller ? 'checked' : ''}><span dir="ltr">${esc(c.n)}</span> <small class="text-muted">${esc(c.label)}</small></label>`).join('')}
                        <label class="chip"><input type="radio" name="cid" value="__other">אחר...</label></div>
                    <input class="input ltr-input" id="tzOther" placeholder="מספר זיהוי מאושר" style="display:none;max-width:220px;margin-top:6px">
                </div>`}
            </div>
            <div class="card flush">
                <div class="card-head" style="padding-bottom:10px"><h3 id="tzCount"></h3>
                    <div class="toolbar"><input class="input" id="tzQ" placeholder="חיפוש שם או מספר" style="max-width:200px">
                        <button class="btn btn-sm btn-outline" id="tzCopy"><i class="fas fa-copy"></i> העתקת המספרים</button>
                        <button class="btn btn-primary" id="tzSend"><i class="fas fa-paper-plane"></i> שליחת צינתוק</button></div></div>
                <div class="table-container"><table class="modern-table"><thead><tr><th style="width:36px"><input type="checkbox" id="tzAll" checked title="סימון הכול"></th><th>טלפון</th><th>ילדים</th><th style="width:150px"></th></tr></thead><tbody id="tzRows"></tbody></table></div>
            </div>
            ${d.history.length ? `<div class="card flush"><div class="card-head"><h3><i class="fas fa-clock-rotate-left"></i> צינתוקים שנשלחו</h3></div>
                <div class="table-container"><table class="modern-table"><thead><tr><th>מתי</th><th>מספרים</th><th>מזיהוי</th></tr></thead><tbody>
                ${d.history.map(h => `<tr><td class="num">${esc(h.at)}</td><td class="num">${h.count}</td><td dir="ltr" style="text-align:right">${esc(h.caller)}</td></tr>`).join('')}</tbody></table></div></div>` : ''}`;

        bindConnBar(el, () => TzintukView.render(el, params));
        const sel = $('#tzMeeting', el);
        if (sel) sel.onchange = () => go('tzintuk', { meeting: sel.value });

        const matches = f => {
            if (st.who === 'some' && !f.open) return false;
            if (st.who === 'none' && !f.allOpen) return false;
            if (st.who === 'booked' && !f.kids.some(k => k.st === 'booked')) return false;
            const kids = st.who === 'all' ? f.kids : f.kids.filter(k => k.st === (st.who === 'booked' ? 'booked' : 'none'));
            if (!kids.some(k => st.classes.has(k.class_id))) return false;
            if (st.q && !(f.phone + ' ' + f.kids.map(k => k.name).join(' ')).includes(st.q)) return false;
            if (st.types.has(f.type)) return true;
            // אין למשפחה אף מספר מהסוגים שנבחרו — שולחים למספר אחר שלה
            return st.fallback && st.types.size > 0 && !f.family.some(x => st.types.has(x.type) && !st.exclude.has(x.phone));
        };
        const targets = () => fams.filter(f => matches(f) && !st.off.has(f.phone) && !st.exclude.has(f.phone)).map(f => f.phone);

        function draw() {
            const list = fams.filter(matches);
            $('#tzRows', el).innerHTML = list.map(f => {
                const ex = st.exclude.has(f.phone), on = !ex && !st.off.has(f.phone);
                return `<tr data-p="${esc(f.phone)}" style="${on ? '' : 'opacity:.5'}">
                    <td><input type="checkbox" data-on ${on ? 'checked' : ''} ${ex ? 'disabled' : ''}></td>
                    <td style="white-space:nowrap"><span dir="ltr" class="num">${esc(f.phone)}</span> <span class="badge">${(TYPES.find(t => t[0] === f.type) || [, ''])[1]}</span>${st.types.has(f.type) ? '' : ' <small class="text-muted" title="אין למשפחה מספר מהסוג שנבחר">במקום</small>'}</td>
                    <td>${f.kids.map(k => `<span class="badge ${ST[k.st][0]}" title="${ST[k.st][1]}">${esc(k.name)} · ${esc(k.class_name)} · ${ST[k.st][1]}</span>`).join(' ')}</td>
                    <td><button class="btn btn-sm ${ex ? 'btn-primary' : 'btn-outline'}" data-ex title="${ex ? 'להחזיר לקבלת צינתוקים' : 'המספר לא יקבל צינתוקים אף פעם (נשמר)'}"><i class="fas ${ex ? 'fa-undo' : 'fa-ban'}"></i> ${ex ? 'מוחרג — להחזיר' : 'לא לשלוח אף פעם'}</button></td></tr>`;
            }).join('') || '<tr><td colspan="4" class="text-muted" style="text-align:center;padding:20px">אין מספרים שמתאימים לסינון</td></tr>';
            const n = targets().length;
            $('#tzCount', el).innerHTML = `<i class="fas fa-phone"></i> ${n} מספרים יקבלו צינתוק <small class="text-muted">· עלות כ־${(n * 0.1).toFixed(1)} יחידות${st.exclude.size ? ` · ${st.exclude.size} מוחרגים קבוע` : ''}</small>`;
            $$('#tzRows [data-on]', el).forEach(c => c.onchange = () => { const p = c.closest('tr').dataset.p; c.checked ? st.off.delete(p) : st.off.add(p); draw(); });
            $$('#tzRows [data-ex]', el).forEach(b => b.onclick = async () => {
                const p = b.closest('tr').dataset.p;
                const next = new Set(st.exclude);
                next.has(p) ? next.delete(p) : next.add(p);
                try { await put('/tzintuk/exclude', { phones: [...next] }); st.exclude = next; draw(); } catch (e) { fail(e); }
            });
        }

        $$('#tzWho input', el).forEach(i => i.onchange = () => { st.who = i.value; $$('#tzWho .chip', el).forEach(c => c.classList.toggle('on', c.contains(i))); draw(); });
        $$('#tzType input', el).forEach(i => i.onchange = () => { i.checked ? st.types.add(i.value) : st.types.delete(i.value); i.parentElement.classList.toggle('on', i.checked); draw(); });
        $('#tzFallback', el).onchange = e => { st.fallback = e.target.checked; draw(); };
        $$('#tzCls input', el).forEach(i => i.onchange = () => { const id = +i.value; i.checked ? st.classes.add(id) : st.classes.delete(id); i.parentElement.classList.toggle('on', i.checked); draw(); });
        $('#tzAllCls', el).onclick = () => { const on = st.classes.size !== d.classes.length; $$('#tzCls input', el).forEach(i => { i.checked = on; i.parentElement.classList.toggle('on', on); }); st.classes = new Set(on ? d.classes.map(c => c.id) : []); draw(); };
        $$('#tzCaller input', el).forEach(i => i.onchange = () => {
            $$('#tzCaller .chip', el).forEach(c => c.classList.toggle('on', c.contains(i)));
            $('#tzOther', el).style.display = i.value === '__other' ? '' : 'none';
            st.caller = i.value === '__other' ? '' : i.value;
            if (i.value === '__other') $('#tzOther', el).focus();
        });
        if ($('#tzOther', el)) $('#tzOther', el).oninput = e => { st.caller = e.target.value.replace(/\D/g, ''); };
        $('#tzQ', el).oninput = e => { st.q = e.target.value.trim(); draw(); };
        $('#tzAll', el).onchange = e => { fams.filter(matches).forEach(f => e.target.checked ? st.off.delete(f.phone) : st.off.add(f.phone)); draw(); };
        $('#tzCopy', el).onclick = () => { const l = targets(); navigator.clipboard.writeText(l.join('\n')).then(() => ok(`הועתקו ${l.length} מספרים`), () => fail(new Error('ההעתקה נכשלה'))); };
        $('#tzSend', el).onclick = async () => {
            const phones = targets();
            if (!st.caller) return fail(new Error('בחרו מאיזה זיהוי לשלוח — ההורים יחזרו למספר הזה'));
            if (!phones.length) return fail(new Error('אין מספרים לשליחה'));
            if (!await confirmDialog('שליחת צינתוק', `לשלוח צינתוק ל־${phones.length} מספרים מהזיהוי ${st.caller}? (עלות כ־${(phones.length * 0.1).toFixed(1)} יחידות)`, { okLabel: 'שליחה' })) return;
            const btn = $('#tzSend', el);
            btn.disabled = true;
            try {
                const r = await post('/tzintuk/send', { meeting_id: d.meeting_id, phones, caller: st.caller });
                ok(`הצינתוק נשלח ל־${r.sent} מספרים מהזיהוי ${r.caller}${r.errors ? ` (${r.errors} לא נשלחו)` : ''}`);
                TzintukView.render(el, params);
            } catch (e) { fail(e); btn.disabled = false; }
        };
        draw();
    }
};
