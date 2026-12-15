// ============================================================
//  client-reg-form.js — חלון הוספה / עריכה של רישום
//  החודש העברי תלוי בשנה: בשנה מעוברת אדר א' (61) ואדר ב' (62) במקום אדר (6)
// ============================================================
import { esc, modal, post, put, ok, formData, $ } from './client-reg-app.js';

const ONES = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
const TENS = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
const HUNDREDS = ['', 'ק', 'ר', 'ש', 'ת', 'תק', 'תר', 'תש', 'תת', 'תתק'];
export function gematria(n) {
    n = Number(n) % 1000;
    let s = HUNDREDS[Math.floor(n / 100)];
    const r = n % 100;
    s += r === 15 ? 'טו' : r === 16 ? 'טז' : TENS[Math.floor(r / 10)] + ONES[r % 10];
    if (!s) return '';
    return s.length === 1 ? `${s}'` : `${s.slice(0, -1)}"${s.slice(-1)}`;
}
export const isLeapYear = y => (7 * Number(y) + 1) % 19 < 7;
const MONTHS = { 1: 'תשרי', 2: 'חשון', 3: 'כסלו', 4: 'טבת', 5: 'שבט', 6: 'אדר', 7: 'ניסן', 8: 'אייר', 9: 'סיון', 10: 'תמוז', 11: 'אב', 12: 'אלול', 61: "אדר א'", 62: "אדר ב'" };
const monthCodes = leap => (leap ? [1, 2, 3, 4, 5, 61, 62, 7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const SHORT = new Set([4, 6, 8, 10, 12, 62]);

// row = null להוספה. settings = הגדרות הרישום (מסלולים, שנות לידה)
export function openRegForm(row, settings, onSaved) {
    const r = row || { status: 'registered', track: 'pre' };
    // השנים לבחירה: טבלת המיפוי, או (במצב 4 ספרות) כל הטווח המותר
    const years = settings.year_mode === 'four'
        ? Array.from({ length: Math.max(0, settings.year4_to - settings.year4_from + 1) }, (_, i) => ({ year: settings.year4_from + i, leap: isLeapYear(settings.year4_from + i) }))
        : [...settings.birth_years];
    if (r.heb_year && !years.some(y => y.year === r.heb_year)) years.push({ year: r.heb_year, leap: isLeapYear(r.heb_year) });
    const leapOf = y => { const c = years.find(b => b.year === +y); return c ? !!c.leap : isLeapYear(y); };
    const tracks = settings.tracks;

    const body = `<form class="form-grid" autocomplete="off">
        <div class="field full"><span>נדרש רישום</span>
            <div class="seg"><label><input type="radio" name="status" value="registered" ${r.status !== 'not_needed' ? 'checked' : ''}>כן — נרשם</label>
            <label><input type="radio" name="status" value="not_needed" ${r.status === 'not_needed' ? 'checked' : ''}>לא נדרש רישום</label></div></div>
        <label class="field"><span>שם ההורה</span><input class="input" name="parent_name" value="${esc(r.parent_name || '')}"></label>
        <label class="field"><span>טלפון</span><input class="input ltr-input" name="phone" value="${esc(r.phone || '')}" inputmode="tel"></label>
        <div class="reg-only full form-grid" style="gap:12px 14px">
            <label class="field"><span>מסלול</span><select class="input" name="track">
                ${['pre', 'gan'].map(k => `<option value="${k}" ${r.track === k ? 'selected' : ''}>${esc(tracks[k].name)}</option>`).join('')}</select></label>
            <label class="field"><span>שנת לימודים</span><input class="input" name="track_year" value="${esc(r.track_year ?? '')}" placeholder="${esc(tracks[r.track || 'pre'].year || '')}">
                <small>ריק = לפי המסלול בהגדרות</small></label>
            <label class="field"><span>מספר זהות של הילד</span><input class="input ltr-input" name="id_number" value="${esc(r.id_number || '')}" inputmode="numeric" maxlength="9"></label>
            <label class="field"><span>שם התלמיד</span><input class="input" name="child_name" value="${esc(r.child_name || '')}"></label>
            <div class="field full"><span>תאריך לידה עברי</span>
                <div class="heb-date-row">
                    <select class="input" name="heb_year"><option value="">שנה</option>
                        ${years.map(y => `<option value="${y.year}" ${r.heb_year === y.year ? 'selected' : ''}>${gematria(y.year)}${y.leap ? ' (מעוברת)' : ''}</option>`).join('')}</select>
                    <select class="input" name="heb_month"></select>
                    <select class="input" name="heb_day"></select>
                </div>
                <div class="preview-line" id="hebPreview"></div></div>
            <label class="field"><span>תאריך לידה לועזי</span><input class="input" type="date" name="greg_date" value="${esc(r.greg_date || '')}"></label>
        </div>
        <label class="field full"><span>הערות</span><textarea class="input" name="notes" rows="2">${esc(r.notes || '')}</textarea></label>
    </form>`;

    modal({
        title: row ? 'עריכת רישום' : 'הוספת רישום ידני', icon: row ? 'fa-pen' : 'fa-plus', body, wide: true,
        onOpen(m) {
            const f = $('form', m);
            const sync = () => {
                const needed = f.querySelector('[name=status]:checked').value !== 'not_needed';
                $('.reg-only', m).style.display = needed ? '' : 'none';
            };
            const fillMonths = () => {
                const y = f.heb_year.value, cur = f.heb_month.value || String(r.heb_month || '');
                const codes = monthCodes(y ? leapOf(y) : false);
                f.heb_month.innerHTML = `<option value="">חודש</option>${codes.map(c => `<option value="${c}">${MONTHS[c]}</option>`).join('')}`;
                // מעבר בין שנה רגילה למעוברת: אדר <-> אדר ב'
                const want = cur === '6' && !codes.includes(6) ? '62' : (cur === '61' || cur === '62') && !codes.includes(61) ? '6' : cur;
                f.heb_month.value = codes.includes(+want) ? want : '';
                fillDays();
            };
            const fillDays = () => {
                const cur = f.heb_day.value || String(r.heb_day || '');
                const max = SHORT.has(+f.heb_month.value) ? 29 : 30;
                f.heb_day.innerHTML = `<option value="">יום</option>${Array.from({ length: max }, (_, i) => `<option value="${i + 1}">${gematria(i + 1)}</option>`).join('')}`;
                f.heb_day.value = +cur <= max ? cur : '';
                preview();
            };
            const preview = () => {
                const y = f.heb_year.value, mo = f.heb_month.value, d = f.heb_day.value;
                $('#hebPreview', m).textContent = y && mo && d ? `${gematria(d)} ${MONTHS[mo]} ${gematria(y)}` : '';
            };
            f.querySelectorAll('[name=status]').forEach(x => { x.onchange = sync; });
            f.heb_year.onchange = fillMonths;
            f.heb_month.onchange = fillDays;
            f.heb_day.onchange = preview;
            sync();
            fillMonths();
        },
        buttons: [
            {
                label: 'שמירה', cls: 'btn-primary', icon: 'fa-save', action: async m => {
                    const d = formData($('form', m));
                    const saved = row ? await put(`/registration/${row.id}`, d) : await post('/registration', d);
                    ok(row ? 'הרישום עודכן' : 'הרישום נוסף');
                    onSaved(saved);
                }
            },
            { label: 'ביטול' }
        ]
    });
}
