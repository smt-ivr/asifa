// ============================================================
//  client-reg-settings.js — מסך הגדרות הרישום. כל מה שהקו הטלפוני עושה נקבע כאן:
//  פתיחה/סגירה, חיבור לימות, שלבים פעילים, מסלולים, שנות לידה, הגבלות, התראות וקבצי השמע
// ============================================================
import { get, put, esc, $, $$, ok, fail } from './client-reg-app.js';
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
                        ${sw('nnBlocks', s.not_needed_blocks, '"אין ילד לרשום" נספר כרישום', 'הורה שהקיש 2 לא יוכל להתקשר שוב ולהירשם')}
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
                    <div class="card-head"><h3><i class="fas fa-file-audio"></i> קבצי השמע</h3>
                        <button class="btn btn-sm btn-outline" id="fReset"><i class="fas fa-undo"></i> שחזור ברירות המחדל</button></div>
                    <p class="card-desc">שם הקובץ בלי סיומת (למשל 5 עבור 5.wav). ריק = לא מושמע כלום בשלב הזה. ערך עם קידומת (m-1000) נשלח לימות כפי שהוא</p>
                    <div class="files-grid">
                        ${d.files.map(fl => `<label class="field"><span>${esc(fl.label)}</span>
                            <input class="input f-file" data-key="${fl.key}" value="${esc(s.files[fl.key] || '')}" placeholder="${esc(fl.def || '—')}">
                            ${fl.hint ? `<small>${esc(fl.hint)}</small>` : ''}</label>`).join('')}
                    </div>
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
        $('#fReset', el).onclick = () => {
            $$('.f-file', el).forEach(inp => { inp.value = d.defaults.files[inp.dataset.key] || ''; });
            ok('ברירות המחדל הוחזרו — לחצו "שמירה"');
        };

        $('#sSave', el).onclick = async () => {
            const btn = $('#sSave', el);
            const mode = $('#maxMode', el).value;
            const body = {
                enabled: $('#sEnabled', el).checked,
                exit_folder: $('#sExit', el).value,
                files_base: $('#sBase', el).value,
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
                also_student_phones: $('#alsoStudents', el).checked,
                notify_emails: $('#emails', el).value,
                voice_max: $('#vMax', el).value,
                voice_silence: $('#vSilence', el).value,
                voice_lang: $('#vLang', el).value,
                files: Object.fromEntries($$('.f-file', el).map(inp => [inp.dataset.key, inp.value]))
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
