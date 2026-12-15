// ============================================================
//  registration/reg_mail.js — מייל עדכון/גיבוי על כל רישום חדש (אם הוגדרה כתובת)
//  משתמש בתבנית ובשליחה הקיימות (mail.js) ובהגדרות Resend של המערכת
// ============================================================
import { getConfig } from '../settings.js';
import { mailReady, sendMail } from '../mail.js';
import { formatHebDate, formatGreg } from './reg_hebrew.js';

export const trackLabel = (row, settings) => {
    if (row.status === 'not_needed') return '';
    const t = settings.tracks[row.track];
    return t ? `${t.name}${row.track_year ? ` ${row.track_year}` : ''}` : '';
};

export async function sendRegMail(env, tenant, settings, row) {
    const to = settings.notify_emails || [];
    if (!to.length) return;
    try {
        const cfg = await getConfig(env);
        if (!mailReady(cfg)) return;
        const needed = row.status !== 'not_needed';
        const details = [
            ['תאריך רישום', row.created_at || ''],
            ['הורה', row.parent_name || ''],
            ['טלפון', row.phone || '', true],
            ['נדרש רישום', needed ? 'כן' : 'לא']
        ];
        if (needed) {
            details.push(
                ['מסלול', trackLabel(row, settings)],
                ['מספר זהות', row.id_number || '', true],
                ['תאריך לידה עברי', formatHebDate(row.heb_day, row.heb_month, row.heb_year)],
                ['תאריך לידה לועזי', formatGreg(row.greg_date), true],
                ['שם התלמיד', row.child_name || '']
            );
        }
        const mail = {
            subject: `${needed ? 'רישום חדש' : 'עדכון: לא נדרש רישום'} — ${row.parent_name || row.phone || ''}`,
            title: needed ? 'נקלט רישום חדש בטלפון' : 'הורה עדכן שאין צורך ברישום',
            preheader: `${tenant.name} · ${trackLabel(row, settings)}`,
            paragraphs: [`רישום ${tenant.name}`],
            details
        };
        for (const addr of to) {
            try { await sendMail(cfg, { ...mail, to: addr }); } catch (e) { console.error('[reg-mail]', addr, e && e.message); }
        }
    } catch (e) {
        console.error('[reg-mail]', e && e.message);
    }
}
