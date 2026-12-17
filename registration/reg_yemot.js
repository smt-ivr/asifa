// ============================================================
//  registration/reg_yemot.js — רישום טלפוני לפעוטון / גן (שלוחת API של ימות המשיח)
//
//  ext.ini:   type=api
//             api_link=https://smti.uk/asifa/api/reg-yemot/<מזהה מוסד>
//             api_say_tts=no  (לא להקריא את התמלול) · api_save_file=yes  (שמירת הקלטת השם ב-Trash/ApiVoice) · api_wait_answer_music_on_hold=yes
//
//  כל ההנחיות מושמעות מקבצי שמע מוקלטים — אין הקראה ממוחשבת בשום שלב.
//  קבצים, שלבים פעילים, מסלולים, שנים, הגבלות ושלוחת היציאה — הכל ממסך ההגדרות.
//
//  מהלך (בסוגריים — ברירת המחדל של הקבצים):
//    זיהוי לפי ApiPhone ברשימת המורשים (לא רשום: 15 · כבר נרשם: 13 · סגור)
//    [זכאות] 1: 1 = יש ילד, 2 = אין -> נשמר "לא נדרש", 2 -> יציאה
//    [הקדמה] 4  ->  מסלול 3  ->  ת"ז 5 (כפולה: M1859)
//    שנת לידה: ספרה לפי טבלה 14 / ארבע ספרות 6  ->  חודש 9 (רגילה) / 8 (מעוברת)  ->  יום 7
//    [לועזי] 10  ->  [שם הילד] 11 (הקלטה + תמלול)  ->  [אישור]  ->  שמירה + מייל  ->  12  ->  יציאה
//
//  פרוטוקול: כל שאלה (read) נשמרת בפרמטר חדש r{מספר}_{שלב}_{ניסיון}; ימות שולח בכל בקשה את כל
//  מה שנאסף, ולכן אין צורך לשמור טיוטה בשרת — הרישום נשמר רק בסוף.
//  שלבים: el זכאות · tr מסלול · id ת"ז · yr שנה (ספרה) · y4 שנה (4 ספרות) · mo חודש · dy יום
//         gd לועזי · nm שם · cf אישור
// ============================================================
import { ensureTenantSchema } from '../tenant_schema.js';
import { normalizePhone } from '../students.js';
import { findTenant } from '../yemot.js';
import { getLocalTime } from '../time.js';
import { regSettings, playable } from './reg_settings.js';
import { findParent, parentRegCount, idTaken, insertRegistration, logCall, familyHasRecord, clearNotNeeded } from './reg_db.js';
import { sendRegMail } from './reg_mail.js';
import { isLeapYear, validMonth, monthCodes, maxDay, validIsraeliId, normalizeId, parseDDMMYYYY } from './reg_hebrew.js';

const text = body => new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const TIMEOUT = 10;

// קובץ מההגדרות -> פקודת השמעה. "5" -> f-5 (או f-/9/5 עם תיקיית בסיס) ; ערך עם קידומת (m-1000) נשלח כפי שהוא ; ריק -> כלום
const player = base => v => (!v ? '' : /^[a-z]+-/i.test(v) ? v : `f-${base ? `${base}/` : ''}${v}`);   // t-טקסט / m-1000 נשלחים כפי שהם

// יציאה לשלוחה שבהגדרות (בסיום, בחסימה ובתקלה)
export const exitTo = (folder, files = '') => text(`${files ? `id_list_message=${files}&` : ''}go_to_folder=${folder || '/3'}`);

function parseSteps(url) {
    const steps = [];
    for (const [key, value] of url.searchParams.entries()) {
        const m = /^r(\d+)_([a-z0-9]{2})_(\d+)$/.exec(key);
        if (m) steps.push({ n: +m[1], stage: m[2], tries: +m[3], value: String(value ?? '').trim() });
    }
    steps.sort((a, b) => a.n - b.n);
    return steps;
}

// התשובות של הסבב הנוכחי — מהשאלה הראשונה האחרונה (אחרי "התחלה מחדש" מתעלמים מהקודמות)
function answers(steps, first) {
    let from = 0;
    for (const s of steps) if (s.stage === first) from = s.n;
    const a = {};
    for (const s of steps) if (s.n >= from) a[s.stage] = s.value;
    return a;
}


export async function handleRegYemot(url, env, pathId, ctx) {
    if (url.searchParams.get('hangup') === 'yes') return text('');

    const tenant = await findTenant(env, url, pathId);
    if (!tenant) return text('go_to_folder=hangup');
    await ensureTenantSchema(env, tenant);
    const s = regSettings(tenant);
    const f = playable(s);
    const play = player(s.files_base);
    const playAll = list => list.map(play).filter(Boolean).join('.');
    const out = (...files) => exitTo(s.exit_folder, playAll(files));
    const raw = normalizePhone(url.searchParams.get('ApiPhone'));
    const phone = /^0\d{8,9}$/.test(raw) ? raw : '';
    const callId = url.searchParams.get('ApiCallId') || null;
    const log = (action, details) => logCall(env, tenant.id, { phone, callId, action, details });

    const steps = parseSteps(url);
    const last = steps[steps.length - 1] || null;
    const n = last ? last.n + 1 : 1;

    // ---------- שאלות ----------
    // read להקשה: שם, ערך קיים, מקס, מינ, המתנה, השמעה, חסימת *, חסימת 0, החלפה, מקשים מותרים, חזרות, ריק, ערך ריק, מקלדת, אישור
    const keys = (stage, tries, files, { max = 1, min = 1, allowed = '' } = {}) =>
        text(`read=${playAll(files)}=r${n}_${stage}_${tries},,${max},${min},${TIMEOUT},${s.confirm_each ? 'Digits' : 'No'},yes,,,${allowed},2,,,,${s.confirm_each ? '' : 'no'}`);   // אישור: ימות משמיעה את ההקשה ושואלת 1 לאישור / 2 להקשה מחדש
    // שם הילד — הקלטה רגילה (בלי תמלול ובלי אישור בטלפון). השרת קובע את שם הקובץ, כדי שהממשק ישמיע בדיוק אותו:
    // read=...=שם,,record,<תיקייה>,<שם קובץ>,no (סולמית = סיום מיידי),yes (שמירה גם בניתוק),no,1 (מינימום שניות),<מקסימום>
    const recFolder = '/' + String(s.files_base || s.ext_path || '').replace(/^\/+|\/+$/g, '');
    const recFile = stepN => `child${String(callId || phone || 'x').replace(/[^a-z0-9]/gi, '').slice(0, 12)}n${stepN}`;
    const voice = (tries, files) =>
        text(`read=${playAll(files)}=r${n}_nm_${tries},,record,${recFolder === '/' ? '' : recFolder},${recFolder === '/' ? '' : recFile(n)},no,yes,no,1,${s.voice_max || 30}`);

    const tries = last ? last.tries + 1 : 0;
    const tooMany = () => tries >= s.max_tries;
    const ONE_TWO = { allowed: '12' };
    const ID = { max: 9, min: 8 };
    const digitYears = { allowed: s.birth_years.map((_, i) => i).join('') };
    const FOUR = { max: 4, min: 4 };
    const DAY = { max: 2, min: 1 };
    const GREG = { max: 8, min: 8 };
    const monthOpts = leap => ({ max: 2, min: 1, allowed: monthCodes(leap).join('.') });

    const firstStage = s.steps.eligible ? 'el' : 'tr';
    const askTrack = (t = 0, prefix = []) => keys('tr', t, [...prefix, t === 0 && s.steps.intro ? f.intro : '', f.q_track], ONE_TWO);
    const askFirst = (prefix = []) => (s.steps.eligible ? keys('el', 0, [...prefix, f.q_eligible], ONE_TWO) : askTrack(0, prefix));
    const askYear = (t = 0, prefix = []) => (s.year_mode === 'four' ? keys('y4', t, [...prefix, f.q_year4], FOUR) : keys('yr', t, [...prefix, f.q_year], digitYears));
    const askMonth = (t, y, prefix = []) => keys('mo', t, [...prefix, y.leap ? f.q_month_leap : f.q_month], monthOpts(y.leap));
    const askName = (t = 0, prefix = []) => voice(t, [...prefix, f.q_name]);
    // חזרה על אותה שאלה אחרי הקשה לא תקינה (עד max_tries ואז יציאה)
    const again = (stage, file, opts) => (tooMany() ? out(f.invalid) : keys(stage, tries, [f.invalid, file], opts));

    // השלבים האופציונליים בסוף: לועזי -> שם -> אישור -> שמירה
    const afterDay = () => (s.steps.greg ? keys('gd', 0, [f.q_greg], GREG) : afterGreg());
    const afterGreg = () => (s.steps.name ? askName() : afterName());
    const afterName = () => (s.steps.confirm && f.confirm ? keys('cf', 0, [f.confirm], ONE_TWO) : save());

    // ---------- זיהוי ----------
    if (!s.enabled) {
        if (!last) await log('reg_closed');
        return out(f.welcome, f.closed);
    }
    const parent = await findParent(env, tenant.id, phone, s);
    if (!parent) {
        if (!last) await log('reg_unknown');
        return out(f.welcome, f.not_listed);
    }
    if (!last) {
        await log('reg_call');
        if (s.max_per_parent > 0 && await parentRegCount(env, tenant.id, phone, s) >= s.max_per_parent) return out(f.welcome, f.already);
        return askFirst([f.welcome]);
    }

    const a = answers(steps, firstStage);
    const v = last.value;
    const yearOf = () => {
        if (s.year_mode === 'four' || (a.y4 && !a.yr)) {
            const y = parseInt(a.y4, 10);
            return y >= s.year4_from && y <= s.year4_to ? { year: y, leap: isLeapYear(y) } : null;
        }
        return s.birth_years[parseInt(a.yr, 10)] || null;
    };

    // נתיב ההקלטה של השם בסבב הנוכחי (השאלה האחרונה מסוג nm)
    function recordingPath() {
        const st = [...steps].reverse().find(x => x.stage === 'nm');
        if (!st || recFolder === '/' || !st.value || st.value === 'None') return null;
        return `ivr2:${recFolder}/${recFile(st.n)}.wav`;
    }

    async function save() {
        const y = yearOf();
        const track = a.tr === '2' ? 'gan' : 'pre';
        const row = {
            status: 'registered', phone, parent_name: parent.name || null,
            track, track_year: s.tracks[track].year || null,
            id_number: normalizeId(a.id),
            heb_year: y ? y.year : null, heb_month: parseInt(a.mo, 10) || null, heb_day: parseInt(a.dy, 10) || null,
            greg_date: s.steps.greg ? parseDDMMYYYY(a.gd) : null, child_name: null, recording: s.steps.name ? recordingPath() : null,
            source: 'phone', call_id: callId, created_at: getLocalTime()
        };
        // בדיקה אחרונה (כל השלבים כבר נבדקו, אבל הבקשה מגיעה מבחוץ)
        if (!validIsraeliId(a.id) || !y || !validMonth(row.heb_month, y.leap) || (s.steps.greg && !row.greg_date)) return out(f.invalid);
        if (s.block_dup_id && await idTaken(env, tenant.id, row.id_number)) return out(f.dup_id);
        await insertRegistration(env, tenant.id, row);
        await clearNotNeeded(env, tenant.id, phone);
        await log('reg_saved', `${row.id_number} · ${track}`);
        if (ctx) ctx.waitUntil(sendRegMail(env, tenant, s, row));
        return out(f.success);
    }

    switch (last.stage) {
        case 'el': {
            if (v === '2') {
                // נשמר פעם אחת בלבד למשפחה: הקשה חוזרת (או משפחה שכבר נרשמה) לא יוצרת שורה נוספת
                if (await familyHasRecord(env, tenant.id, phone)) {
                    await log('reg_not_needed', 'כבר קיים');
                    return out(f.not_needed);
                }
                const row = { status: 'not_needed', phone, parent_name: parent.name || null, source: 'phone', call_id: callId, created_at: getLocalTime() };
                await insertRegistration(env, tenant.id, row);
                await log('reg_not_needed');
                if (ctx) ctx.waitUntil(sendRegMail(env, tenant, s, row));
                return out(f.not_needed);
            }
            if (v !== '1') return tooMany() ? out() : keys('el', tries, [f.q_eligible], ONE_TWO);
            return askTrack();
        }

        case 'tr':
            if (v !== '1' && v !== '2') return tooMany() ? out() : askTrack(tries);
            return keys('id', 0, [f.q_id], ID);

        case 'id': {
            if (!/^\d{8,9}$/.test(v) || !validIsraeliId(v)) return again('id', f.q_id, ID);
            if (s.block_dup_id && await idTaken(env, tenant.id, normalizeId(v))) {
                await log('reg_dup_id', normalizeId(v));
                if (s.dup_action === 'exit' || tooMany()) return out(f.dup_id);
                return keys('id', tries, [f.dup_id, f.q_id], ID);
            }
            return askYear();
        }

        case 'yr':
        case 'y4': {
            const y = yearOf();
            if (!y) return tooMany() ? out(f.invalid) : askYear(tries, [f.invalid]);
            return askMonth(0, y);
        }

        case 'mo': {
            const y = yearOf();
            if (!y) return askYear();
            if (!validMonth(v, y.leap)) return tooMany() ? out(f.invalid) : askMonth(tries, y, [f.invalid]);
            return keys('dy', 0, [f.q_day], DAY);
        }

        case 'dy': {
            const d = parseInt(v, 10);
            if (!(String(d) === v.replace(/^0+/, '') && d >= 1 && d <= maxDay(a.mo))) return again('dy', f.q_day, DAY);
            return afterDay();
        }

        case 'gd': {
            const iso = parseDDMMYYYY(v);
            if (!iso || iso < s.greg_from || iso > s.greg_to) return again('gd', f.q_greg, GREG);
            return afterGreg();
        }

        case 'nm':
            if ((!v || v === 'None') && !tooMany()) return askName(tries, [f.invalid]);
            return afterName();

        case 'cf':
            if (v === '2') return askFirst();
            if (v !== '1') return tooMany() ? out() : keys('cf', tries, [f.confirm], ONE_TWO);
            return save();
    }
    return out();
}
