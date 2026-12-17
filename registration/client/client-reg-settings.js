// ============================================================
//  client-reg-settings.js — מסך הגדרות הרישום. כל מה שהקו הטלפוני עושה נקבע כאן:
//  פתיחה/סגירה, חיבור לימות, שלבים פעילים, מסלולים, שנות לידה, הגבלות, התראות וקבצי השמע
// ============================================================
import { get, put, post, del, esc, $, $$, ok, fail, playPath, confirmDialog } from './client-reg-app.js';
import { gematria, isLeapYear } from './client-reg-form.js';

const HEB = { 'א': 1, 'ב': 2, 'ג': 3, 'ד': 4, 'ה': 5, 'ו': 6, 'ז': 7, 'ח': 8, 'ט': 9, 'י': 10, 'כ': 20, 'ך': 20, 'ל': 30, 'מ': 40, 'ם': 40, 'נ': 50, 'ן': 50, 'ס': 60, 'ע': 70, 'פ': 80, 'ף': 80, 'צ': 90, 'ץ': 90, 'ק': 100, 'ר': 200, 'ש': 300, 'ת': 400 };
// "תשפ"ד" / "5784" / "784" -> 5784
function parseYear(v) {
    const t = String(v ?? '').trim();
    if (/^\d+$/.test(t)) { const n = +t; return n >= 5000 && n < 6000 ? n : n > 0 && n < 1000 ? 5000 + n : null; }
    let sum = 0;
    for (const ch of t.replace(/^ה['׳]?/, '')) sum += HEB[ch] || 0;
    return sum > 0 && sum < 1000 ? 5000 + sum : null;
}

const sw = (id, checked, label, hint = '') => `<div class="switch-row"><div class="txt"><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</div>
    <label class="switch"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><span></span></label></div>`;

function yearBox(y, i) {
    return `<div class="year-box" data-i="${i}">
        <div class="year-key"><b>${i}</b>מקש</div>
        <input class="input y-year" value="${esc(y.year ? gematria(y.year) : '')}" placeholder='תשפ"ד'>
        <div class="auto"></div>
        <label class="check"><input type="checkbox" class="y-leap" ${y.leap ? 'checked' : ''}> מעוברת</label>
    </div>`;
}

export const SettingsView = {
    async render(el) {
        const d = await get('/registration/settings');
        const s = d.settings;
        let years = s.birth_years.map(y => ({ ...y }));
        const maxMode = s.max_per_parent === 0 ? 'none' : s.max_per_parent === 1 ? 'one' : 'custom';

        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-sliders-h"></i> הגדרות רישום</h2><p>כל מה שההורים שומעים ויכולים לעשות בטלפון נקבע כאן — בלי שינוי בקוד</p></div>
                <div class="actions"><span class="reg-state ${s.enabled ? 'open' : 'closed'}" id="stateBadge">ההרשמה ${s.enabled ? 'פתוחה' : 'סגורה'}</span></div></div>

            <div class="settings-grid">
                <div class="card">
                    <h3><i class="fas fa-power-off"></i> סטטוס ההרשמה</h3>
                    <p class="card-desc">כשההרשמה סגורה המתקשרים שומעים את קובץ "ההרשמה סגורה" ועוברים לשלוחת היציאה</p>
                    ${sw('sEnabled', s.enabled, 'ההרשמה פתוחה')}
                    <div class="form-grid" style="margin-top:10px">
                        <label class="field"><span>שלוחת יציאה</span><input class="input ltr-input" id="sExit" value="${esc(s.exit_folder)}" placeholder="/3">
                            <small>לכאן עוברים בסיום, בשגיאה ובכל חסימה</small></label>
                        <label class="field"><span>תיקיית קבצי השמע</span><input class="input ltr-input" id="sBase" value="${esc(s.files_base)}" placeholder="(השלוחה עצמה)">
                            <small>ריק = הקבצים בשלוחת הרישום. למשל /9/1</small></label>
                    </div>
                </div>

                <div class="card">
                    <h3><i class="fas fa-plug"></i> חיבור לימות המשיח</h3>
                    <p class="card-desc">להדביק בהגדרות שלוחת הרישום (ext.ini):</p>
                    <div class="code-box">${esc(d.ext_ini)}</div>
                    <button class="btn btn-sm btn-outline" id="sCopy" style="margin-top:8px"><i class="fas fa-copy"></i> העתקה</button>
                    <label class="field" style="margin-top:14px"><span>טוקן של ימות המשיח</span>
                        <div class="token-line"><input class="input ltr-input masked" id="sToken" type="text" name="ym-key-field" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder="${s.token_set ? `מוגדר ${esc(s.token_hint)} — להחלפה הקלידו חדש` : 'מספר מערכת:סיסמה, או מפתח API'}">
                            ${s.token_set ? '<button class="btn btn-sm btn-danger" id="sTokenClear" type="button">מחיקה</button>' : ''}</div>
                        <small>לצורך העלאת קבצי השמע והשמעת הקלטות השמות. נשמר בשרת בלבד ולא מוצג שוב</small></label>
                    <div class="form-grid" style="margin-top:10px">
                        <label class="field"><span>נתיב שלוחת הרישום בימות</span><input class="input ltr-input" id="sExtPath" value="${esc(s.ext_path)}" placeholder="/5">
                            <small>לשם יועלו הקבצים (אם לא הוגדרה תיקיית קבצים)</small></label>
                        <label class="field"><span>תיקיית הקלטות התמלול</span><input class="input ltr-input" id="sVoice" value="${esc(s.voice_folder)}" placeholder="Trash/ApiVoice">
                            <small>היכן ימות שומרת את הקלטות שם הילד</small></label>
                    </div>
                </div>

                <div class="card">
                    <h3><i class="fas fa-route"></i> שלבי השיחה</h3>
                    <p class="card-desc">שלבים שאפשר לכבות. ת"ז, שנה, חודש ויום — תמיד פעילים</p>
                    ${d.steps.map(st => sw(`step_${st.key}`, s.steps[st.key], st.label, st.hint)).join('')}
                </div>

                <div class="card">
                    <h3><i class="fas fa-school"></i> מסלולים ושנות לימוד</h3>
                    <p class="card-desc">כך יופיעו בטבלה, בייצוא ובמייל. מקש 1 / מקש 2 בשאלת המסלול</p>
                    <div class="form-grid">
                        <label class="field"><span>מקש 1 — שם המסלול</span><input class="input" id="tPreName" value="${esc(s.tracks.pre.name)}"></label>
                        <label class="field"><span>שנת לימודים</span><input class="input" id="tPreYear" value="${esc(s.tracks.pre.year)}" placeholder='תשפ"ח'></label>
                        <label class="field"><span>מקש 2 — שם המסלול</span><input class="input" id="tGanName" value="${esc(s.tracks.gan.name)}"></label>
                        <label class="field"><span>שנת לימודים</span><input class="input" id="tGanYear" value="${esc(s.tracks.gan.year)}" placeholder='תשפ"ט'></label>
                    </div>
                </div>

                <div class="card span-2">
                    <h3><i class="fas fa-calendar-alt"></i> שנת לידה עברית</h3>
                    <div class="seg" style="margin:6px 0 12px">
                        <label><input type="radio" name="ymode" value="digit" ${s.year_mode !== 'four' ? 'checked' : ''}>ספרה אחת לפי טבלה</label>
                        <label><input type="radio" name="ymode" value="four" ${s.year_mode === 'four' ? 'checked' : ''}>4 ספרות (למשל 5784)</label>
                    </div>
                    <div id="yDigit">
                        <p class="card-desc">איזו שנה מתאימה לכל מקש. "מעוברת" קובע אם תושמע שאלת החודש של שנה מעוברת (מסומן אוטומטית לפי החישוב, אפשר לשנות)</p>
                        <div class="years-grid" id="yGrid"></div>
                        <div class="actions" style="margin-top:10px">
                            <button class="btn btn-sm btn-outline" id="yAdd"><i class="fas fa-plus"></i> שנה נוספת</button>
                            <button class="btn btn-sm btn-outline" id="yDel"><i class="fas fa-minus"></i> הסרת האחרונה</button>
                        </div>
                    </div>
                    <div id="yFour" class="form-grid">
                        <label class="field"><span>משנה</span><input class="input" id="y4From" value="${esc(gematria(s.year4_from))}"><small class="auto4"></small></label>
                        <label class="field"><span>עד שנה</span><input class="input" id="y4To" value="${esc(gematria(s.year4_to))}"><small class="auto4"></small></label>
                        <p class="text-muted full">ההורה מקיש 4 ספרות וסולמית. שנה מעוברת מזוהה אוטומטית בשרת</p>
                    </div>
                </div>

                <div class="card">
                    <h3><i class="fas fa-shield-alt"></i> בדיקות והגבלות</h3>
                    <div class="form-grid" style="margin-top:8px">
                        <label class="field"><span>תאריך לועזי מותר — מ-</span><input class="input" type="date" id="gFrom" value="${esc(s.greg_from)}"></label>
                        <label class="field"><span>עד</span><input class="input" type="date" id="gTo" value="${esc(s.greg_to)}"></label>
                        <label class="field"><span>רישומים מותרים להורה</span><select class="input" id="maxMode">
                            <option value="one" ${maxMode === 'one' ? 'selected' : ''}>רישום אחד בלבד</option>
                            <option value="custom" ${maxMode === 'custom' ? 'selected' : ''}>מספר מוגדר</option>
                            <option value="none" ${maxMode === 'none' ? 'selected' : ''}>ללא הגבלה (תאומים / אחים)</option></select></label>
                        <label class="field" id="maxWrap"><span>מספר רישומים</span><input class="input" type="number" min="1" max="50" id="maxNum" value="${s.max_per_parent > 1 ? s.max_per_parent : 2}"></label>
                        <label class="field"><span>ת"ז כבר רשומה</span><select class="input" id="dupAction">
                            <option value="retry" ${s.dup_action !== 'exit' ? 'selected' : ''}>הודעה והקשה מחדש</option>
                            <option value="exit" ${s.dup_action === 'exit' ? 'selected' : ''}>הודעה ויציאה</option></select></label>
                        <label class="field"><span>ניסיונות להקשה שגויה</span><input class="input" type="number" min="1" max="9" id="maxTries" value="${s.max_tries}">
                            <small>אחר כך — יציאה</small></label>
                    </div>
                    <div style="margin-top:6px">
                        ${sw('blockDup', s.block_dup_id, 'חסימת ת"ז כפולה', 'ת"ז שכבר נרשמה לא תתקבל שוב (מחיקת הרישום משחררת אותה)')}
                        ${sw('confirmEach', s.confirm_each, 'אישור אחרי כל הקשה', 'ימות משמיעה את מה שהוקש ושואלת: לאישור 1, להקשה מחדש 2')}
                        ${sw('nnBlocks', s.not_needed_blocks, 'מי שהקיש "אין ילד לרשום" — לא יוכל להירשם אחר כך', 'דלוק = הקשה על 2 נחשבת כפעם האחת של המשפחה')}
                        ${sw('alsoStudents', s.also_student_phones, 'לזהות גם את הטלפונים של התלמידים הקיימים', 'בנוסף לרשימת ההורים המורשים')}
                    </div>
                </div>

                <div class="card">
                    <h3><i class="fas fa-bell"></i> התראות ותמלול</h3>
                    <label class="field" style="margin-top:8px"><span>מיילים לעדכון על כל רישום</span>
                        <textarea class="input ltr-input" id="emails" rows="2" placeholder="office@example.com">${esc((s.notify_emails || []).join(', '))}</textarea>
                        <small>אפשר כמה כתובות, מופרדות בפסיק. דורש הגדרת שליחת מיילים במערכת</small></label>
                    <div class="form-grid" style="margin-top:12px">
                        <label class="field"><span>אורך הקלטת השם (שניות)</span><input class="input" type="number" min="5" max="120" id="vMax" value="${s.voice_max}"></label>
                        <label class="field"><span>שקט לסיום ההקלטה (שניות)</span><input class="input" type="number" min="1" max="15" id="vSilence" value="${s.voice_silence}"></label>
                        <label class="field"><span>שפת התמלול</span><input class="input ltr-input" id="vLang" value="${esc(s.voice_lang)}" placeholder="ברירת המחדל של המערכת">
                            <small>למשל he-IL, yi</small></label>
                    </div>
                </div>

                <div class="card span-2">
                    <div class="card-head"><h3><i class="fas fa-file-audio"></i> הקלטות</h3>
                        <div class="actions"><button class="btn btn-sm btn-outline" id="fRefresh"><i class="fas fa-sync"></i> בדיקה מול ימות</button></div></div>
                    <p class="card-desc">לכל שלב מעלים הקלטה (wav / mp3 / כל קובץ שמע — ימות ממירה אוטומטית). ההקלטה נשמרת בימות בשם קבוע, אין צורך לבחור שם.</p>
                    ${sw('ttsFb', s.tts_fallback, 'שלב בלי הקלטה — הקראת טקסט של ימות', 'זמני, עד שמעלים הקלטות. כבוי = בשלב בלי הקלטה לא מושמע כלום')}
                    <div id="fStatusNote"></div>
                    ${d.files.map(fl => `<div class="file-row" data-key="${fl.key}">
                        <div class="lbl"><b>${esc(fl.label)}</b>${fl.hint ? `<small>${esc(fl.hint)}</small>` : ''}</div>
                        <span class="f-state ${s.audio[fl.key] ? 'ok' : 'ext'}" data-state="${fl.key}">${s.audio[fl.key] ? '✓ הועלה' : '— אין הקלטה'}</span>
                        <input class="input f-text${s.audio[fl.key] ? ' hidden' : ''}" data-text="${fl.key}" value="${esc(s.texts[fl.key] || '')}" placeholder="${esc(d.default_texts[fl.key] || 'ללא טקסט')}" title="הטקסט שיוקרא כשאין הקלטה">
                        <div class="acts">
                            <button class="icon-btn" data-play="${fl.key}" title="השמעה" disabled><i class="fas fa-play"></i></button>
                            <label class="btn btn-sm btn-secondary" title="העלאת הקלטה"><i class="fas fa-upload"></i> ${s.audio[fl.key] ? 'החלפה' : 'העלאה'}<input type="file" accept="audio/*,.wav,.mp3,.ogg,.m4a" data-up="${fl.key}" hidden></label>
                            <button class="icon-btn" data-off="${fl.key}" title="הפסקת השמעה בשלב הזה" ${s.audio[fl.key] ? '' : 'hidden'}><i class="fas fa-volume-mute"></i></button>
                        </div></div>`).join('')}
                </div>
            </div>
            <div class="save-bar"><button class="btn btn-primary" id="sSave"><i class="fas fa-save"></i> שמירת ההגדרות</button></div>`;

        // ---------- שנות לידה ----------
        const drawYears = () => {
            $('#yGrid', el).innerHTML = years.map(yearBox).join('');
            $$('.year-box', el).forEach(box => {
                const i = +box.dataset.i, inp = $('.y-year', box), leap = $('.y-leap', box), auto = $('.auto', box);
                const show = () => {
                    const y = parseYear(inp.value);
                    auto.textContent = y ? `${y}${isLeapYear(y) ? ' · מעוברת' : ''}` : (inp.value ? 'לא תקין' : '');
                };
                inp.oninput = () => {
                    const y = parseYear(inp.value);
                    years[i].year = y;
                    if (y) { years[i].leap = isLeapYear(y); leap.checked = years[i].leap; }
                    show();
                };
                leap.onchange = () => { years[i].leap = leap.checked; };
                show();
            });
            $('#yDel', el).disabled = years.length <= 1;
            $('#yAdd', el).disabled = years.length >= 10;
        };
        $('#yAdd', el).onclick = () => { const last = years[years.length - 1]; const y = last && last.year ? last.year + 1 : null; years.push({ year: y, leap: y ? isLeapYear(y) : false }); drawYears(); };
        $('#yDel', el).onclick = () => { years.pop(); drawYears(); };
        drawYears();
        const syncMode = () => {
            const four = $('input[name=ymode]:checked', el).value === 'four';
            $('#yDigit', el).classList.toggle('hidden', four);
            $('#yFour', el).classList.toggle('hidden', !four);
        };
        $$('input[name=ymode]', el).forEach(r => { r.onchange = syncMode; });
        syncMode();
        [['#y4From'], ['#y4To']].forEach(([id]) => {
            const inp = $(id, el), small = inp.parentElement.querySelector('.auto4');
            const show = () => { const y = parseYear(inp.value); small.textContent = y ? String(y) : 'לא תקין'; };
            inp.oninput = show;
            show();
        });

        // ---------- שאר ----------
        const syncMax = () => { $('#maxWrap', el).style.visibility = $('#maxMode', el).value === 'custom' ? 'visible' : 'hidden'; };
        $('#maxMode', el).onchange = syncMax;
        syncMax();
        $('#sEnabled', el).onchange = e => {
            const b = $('#stateBadge', el);
            b.className = `reg-state ${e.target.checked ? 'open' : 'closed'}`;
            b.textContent = `ההרשמה ${e.target.checked ? 'פתוחה' : 'סגורה'} (לא נשמר)`;
        };
        $('#sCopy', el).onclick = async () => {
            try { await navigator.clipboard.writeText(d.ext_ini); ok('הועתק'); } catch (e) { fail(new Error('ההעתקה נכשלה')); }
        };
        // ---------- קבצי השמע מול ימות ----------
        let audio = null;
        const loadAudio = async () => {
            const note = $('#fStatusNote', el);
            if (!s.token_set) { note.innerHTML = '<div class="notice"><i class="fas fa-info-circle"></i><span>להעלאה ישירה ולבדיקה אילו קבצים קיימים — הגדירו טוקן של ימות המשיח ונתיב שלוחה, ושמרו</span></div>'; return; }
            note.innerHTML = '<p class="text-muted"><i class="fas fa-spinner fa-spin"></i> בודק מול ימות...</p>';
            try {
                audio = await get('/registration/audio');
                note.innerHTML = `<p class="text-muted" style="margin-bottom:6px">תיקייה בימות: <span class="ltr">${esc(audio.folder)}</span></p>`;
                for (const f of audio.files) {
                    const st = $(`[data-state="${f.key}"]`, el), pl = $(`[data-play="${f.key}"]`, el);
                    if (f.exists) { st.textContent = `✓ קיים${f.duration ? ` · ${f.duration}` : ''}`; st.className = 'f-state ok'; }
                    else { st.textContent = '— אין הקלטה'; st.className = 'f-state ext'; }
                    $(`[data-text="${f.key}"]`, el).classList.toggle('hidden', f.exists);
                    $(`[data-off="${f.key}"]`, el).hidden = !f.exists;
                    pl.disabled = !f.exists;
                    pl.onclick = () => f.what && playPath(f.what, pl);
                }
            } catch (e) {
                note.innerHTML = `<div class="notice warning"><i class="fas fa-exclamation-triangle"></i><span>${esc(e.message)}</span></div>`;
            }
        };
        $('#fRefresh', el).onclick = loadAudio;
        $$('input[data-up]', el).forEach(inp => {
            inp.onchange = async () => {
                const file = inp.files[0];
                inp.value = '';
                if (!file) return;
                const key = inp.dataset.up;
                if (!s.token_set) return fail(new Error('להעלאה צריך קודם להגדיר טוקן של ימות ונתיב שלוחה, ולשמור'));
                if (file.size > 15 * 1024 * 1024) return fail(new Error('הקובץ גדול מדי (עד 15MB)'));
                const st = $(`[data-state="${key}"]`, el);
                st.textContent = 'מעלה...';
                st.className = 'f-state ext';
                try {
                    const data = await new Promise((res, rej) => {
                        const fr = new FileReader();
                        fr.onload = () => res(String(fr.result).split(',')[1] || '');
                        fr.onerror = () => rej(new Error('לא ניתן לקרוא את הקובץ'));
                        fr.readAsDataURL(file);
                    });
                    await post('/registration/audio/upload', { key, data, filename: file.name });
                    ok('ההקלטה הועלתה לימות');
                    await loadAudio();
                } catch (e) {
                    st.textContent = '';
                    fail(e);
                }
            };
        });
        $$('[data-off]', el).forEach(b => {
            b.onclick = async () => {
                if (!await confirmDialog('הפסקת השמעה', 'בשלב הזה לא יושמע כלום (הקובץ נשאר בימות). להמשיך?', { okLabel: 'הפסקה' })) return;
                try { await del(`/registration/audio/${b.dataset.off}`); ok('הופסק'); await SettingsView.render(el); } catch (e) { fail(e); }
            };
        });
        loadAudio();
        // הדפדפן לא ימלא כאן שם משתמש / סיסמה שמורים
        $$('input, select, textarea', el).forEach(i => { i.setAttribute('autocomplete', 'off'); i.setAttribute('data-lpignore', 'true'); i.setAttribute('data-1p-ignore', 'true'); });
        const tClear = $('#sTokenClear', el);
        if (tClear) tClear.onclick = async () => {
            try { await put('/registration/settings', { clear_token: true }); ok('הטוקן נמחק'); await SettingsView.render(el); } catch (e) { fail(e); }
        };

        $('#sSave', el).onclick = async () => {
            const btn = $('#sSave', el);
            const mode = $('#maxMode', el).value;
            const body = {
                enabled: $('#sEnabled', el).checked,
                exit_folder: $('#sExit', el).value,
                files_base: $('#sBase', el).value,
                tts_fallback: $('#ttsFb', el).checked,
                texts: Object.fromEntries($$('.f-text', el).map(i => [i.dataset.text, i.value])),
                ext_path: $('#sExtPath', el).value,
                voice_folder: $('#sVoice', el).value,
                yemot_token: $('#sToken', el).value.trim() || undefined,
                steps: Object.fromEntries(d.steps.map(st => [st.key, $(`#step_${st.key}`, el).checked])),
                tracks: {
                    pre: { name: $('#tPreName', el).value, year: $('#tPreYear', el).value },
                    gan: { name: $('#tGanName', el).value, year: $('#tGanYear', el).value }
                },
                year_mode: $('input[name=ymode]:checked', el).value,
                birth_years: years.map(y => ({ year: y.year, leap: y.leap })),
                year4_from: $('#y4From', el).value,
                year4_to: $('#y4To', el).value,
                greg_from: $('#gFrom', el).value,
                greg_to: $('#gTo', el).value,
                max_per_parent: mode === 'none' ? 0 : mode === 'one' ? 1 : +$('#maxNum', el).value,
                dup_action: $('#dupAction', el).value,
                max_tries: $('#maxTries', el).value,
                block_dup_id: $('#blockDup', el).checked,
                not_needed_blocks: $('#nnBlocks', el).checked,
                confirm_each: $('#confirmEach', el).checked,
                also_student_phones: $('#alsoStudents', el).checked,
                notify_emails: $('#emails', el).value,
                voice_max: $('#vMax', el).value,
                voice_silence: $('#vSilence', el).value,
                voice_lang: $('#vLang', el).value,

            };
            if (body.birth_years.some(y => !y.year)) return fail(new Error('יש שנת לידה לא תקינה בטבלה'));
            btn.disabled = true;
            try {
                await put('/registration/settings', body);
                ok('ההגדרות נשמרו');
                await SettingsView.render(el);
            } catch (e) {
                fail(e);
            } finally {
                btn.disabled = false;
            }
        };
    }
};
