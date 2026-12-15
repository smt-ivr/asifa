// ============================================================
//  registration/reg_hebrew.js — לוח עברי ובדיקות לרישום
//  גימטריה, שנה מעוברת, קודי החודשים שבטלפון, תאריך עברי מפורמט, ת"ז, תאריך לועזי
//
//  קודי חודש (כפי שמוקש בטלפון):
//    שנה רגילה:  1 תשרי ... 6 אדר ... 12 אלול
//    שנה מעוברת: 1–5, 61 אדר א', 62 אדר ב', 7–12
// ============================================================

const ONES = ['', 'א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ז', 'ח', 'ט'];
const TENS = ['', 'י', 'כ', 'ל', 'מ', 'נ', 'ס', 'ע', 'פ', 'צ'];
const HUNDREDS = ['', 'ק', 'ר', 'ש', 'ת', 'תק', 'תר', 'תש', 'תת', 'תתק'];

// 25 -> כ"ה · 15 -> ט"ו · 5784 -> תשפ"ד
export function gematria(n) {
    n = Number(n) % 1000;
    let s = HUNDREDS[Math.floor(n / 100)];
    const rest = n % 100;
    if (rest === 15) s += 'טו';
    else if (rest === 16) s += 'טז';
    else s += TENS[Math.floor(rest / 10)] + ONES[rest % 10];
    if (!s) return '';
    return s.length === 1 ? `${s}'` : `${s.slice(0, -1)}"${s.slice(-1)}`;
}

// "תשפ"ד" / "תשפד" / "5784" / "784" -> 5784
export function parseHebYear(v) {
    const t = String(v ?? '').trim();
    if (/^\d+$/.test(t)) {
        const n = +t;
        return n >= 5000 && n < 6000 ? n : n > 0 && n < 1000 ? 5000 + n : null;
    }
    const VAL = {};
    ONES.forEach((l, i) => { if (l) VAL[l] = i; });
    TENS.forEach((l, i) => { if (l) VAL[l] = i * 10; });
    Object.assign(VAL, { 'ק': 100, 'ר': 200, 'ש': 300, 'ת': 400, 'ך': 20, 'ם': 40, 'ן': 50, 'ף': 80, 'ץ': 90 });
    let sum = 0;
    for (const ch of t.replace(/^ה['׳]?/, '').replace(/[^א-ת]/g, '')) sum += VAL[ch] || 0;
    return sum > 0 && sum < 1000 ? 5000 + sum : null;
}

// מחזור 19 שנה: 3, 6, 8, 11, 14, 17, 19
export const isLeapYear = y => (7 * Number(y) + 1) % 19 < 7;

export const MONTHS = { 1: 'תשרי', 2: 'חשון', 3: 'כסלו', 4: 'טבת', 5: 'שבט', 6: 'אדר', 7: 'ניסן', 8: 'אייר', 9: 'סיון', 10: 'תמוז', 11: 'אב', 12: 'אלול', 61: "אדר א'", 62: "אדר ב'" };
// חודשים שתמיד 29 יום (חשון וכסלו משתנים — מתקבל עד 30)
const SHORT = new Set([4, 6, 8, 10, 12, 62]);

export const monthCodes = leap => (leap ? [1, 2, 3, 4, 5, 61, 62, 7, 8, 9, 10, 11, 12] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
export const validMonth = (code, leap) => monthCodes(leap).includes(Number(code));
export const maxDay = code => (SHORT.has(Number(code)) ? 29 : 30);

// כ"ה אדר א' תשפ"ד
export function formatHebDate(day, month, year) {
    if (!day || !month || !year) return '';
    return `${gematria(day)} ${MONTHS[month] || ''} ${gematria(year)}`.replace(/\s+/g, ' ').trim();
}

// תאריך לועזי -> { day, month (קוד), year } לפי הלוח העברי (לבדיקת התאמה בממשק)
const INTL_MONTHS = { Tishri: 1, Heshvan: 2, Kislev: 3, Tevet: 4, Shevat: 5, Adar: 6, 'Adar I': 61, 'Adar II': 62, Nisan: 7, Iyar: 8, Sivan: 9, Tamuz: 10, Av: 11, Elul: 12 };
export function hebrewOf(isoDate) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate || ''))) return null;
    try {
        const p = Object.fromEntries(new Intl.DateTimeFormat('en-u-ca-hebrew', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })
            .formatToParts(new Date(`${isoDate}T12:00:00Z`)).map(x => [x.type, x.value]));
        const month = INTL_MONTHS[p.month];
        return month ? { day: +p.day, month, year: +p.year } : null;
    } catch (e) {
        return null;
    }
}

// בדיקת ספרת ביקורת של ת"ז ישראלית (8–9 ספרות)
export function validIsraeliId(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length < 5 || d.length > 9 || /^0+$/.test(d)) return false;
    const s = d.padStart(9, '0');
    let sum = 0;
    for (let i = 0; i < 9; i++) {
        let x = +s[i] * (i % 2 ? 2 : 1);
        if (x > 9) x -= 9;
        sum += x;
    }
    return sum % 10 === 0;
}
export const normalizeId = v => String(v || '').replace(/\D/g, '').padStart(9, '0');

// "25032024" -> "2024-03-25" (או null אם לא תאריך אמיתי)
export function parseDDMMYYYY(v) {
    const m = /^(\d{2})(\d{2})(\d{4})$/.exec(String(v || '').trim());
    if (!m) return null;
    const iso = `${m[3]}-${m[2]}-${m[1]}`;
    const d = new Date(`${iso}T12:00:00Z`);
    if (isNaN(d) || d.getUTCDate() !== +m[1] || d.getUTCMonth() + 1 !== +m[2]) return null;
    return iso;
}

// "2024-03-25" -> "25/03/2024"
export const formatGreg = iso => (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || '')) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
