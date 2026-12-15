// ============================================================
//  client-reg-ai.js — חיבור עוזר AI (Gemini / Claude) דרך MCP — מנהל-על בלבד
//  יצירת מפתח גישה אישי (מוצג פעם אחת), רשימת מפתחות וביטול
// ============================================================
import { get, post, del, esc, $, $$, ok, fail, modal, confirmDialog, emptyState, dateTimeFmt } from './client-reg-app.js';

const geminiConfig = (url, key) => JSON.stringify({ mcpServers: { asifa: { httpUrl: url, headers: { Authorization: `Bearer ${key}` } } } }, null, 2);

function showKey(r) {
    modal({
        title: 'המפתח נוצר', icon: 'fa-key', wide: true,
        body: `<div class="notice warning"><i class="fas fa-exclamation-triangle"></i><span>זו הפעם היחידה שהמפתח מוצג. העתיקו אותו עכשיו ושמרו במקום בטוח — מי שמחזיק בו שולט במערכת בשמכם.</span></div>
            <label class="field"><span>מפתח הגישה</span><div class="code-box" id="kVal">${esc(r.key)}</div></label>
            <button class="btn btn-sm btn-outline" id="kCopy" style="margin:6px 0 14px"><i class="fas fa-copy"></i> העתקת המפתח</button>
            <label class="field"><span>Gemini CLI — להדביק בקובץ ‎~/.gemini/settings.json</span><div class="code-box">${esc(geminiConfig(r.url, r.key))}</div></label>
            <button class="btn btn-sm btn-outline" id="kCopyCfg" style="margin-top:6px"><i class="fas fa-copy"></i> העתקת ההגדרה</button>`,
        buttons: [{ label: 'סגירה', cls: 'btn-primary' }],
        onOpen(m) {
            const copy = async t => { try { await navigator.clipboard.writeText(t); ok('הועתק'); } catch (e) { fail(new Error('ההעתקה נכשלה')); } };
            $('#kCopy', m).onclick = () => copy(r.key);
            $('#kCopyCfg', m).onclick = () => copy(geminiConfig(r.url, r.key));
        }
    });
}

export const AiView = {
    async render(el) {
        const d = await get('/admin/mcp-keys');
        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-robot"></i> חיבור עוזר AI</h2>
                <p>חיבור Gemini, Claude או כל עוזר שתומך ב-MCP — עם מפתח אישי של מנהל-העל בלבד</p></div>
                <div class="actions"><button class="btn btn-primary" id="kNew"><i class="fas fa-key"></i> מפתח חדש</button></div></div>
            <div class="settings-grid">
                <div class="card">
                    <h3><i class="fas fa-plug"></i> חיבור מ-Gemini (באתר / באפליקציה)</h3>
                    <p class="card-desc">בהוספת שרת MCP מדביקים את הכתובת הזו, משאירים את מזהה הלקוח והסוד ריקים ולוחצים "הבא".
                        ייפתח דף כניסה — נכנסים עם המשתמש של מנהל-העל ומאשרים.</p>
                    <div class="code-box">${esc(d.url)}</div>
                    <button class="btn btn-sm btn-outline" id="cCopy" style="margin-top:6px"><i class="fas fa-copy"></i> העתקת הכתובת</button>
                    <p class="card-desc" style="margin-top:12px">אם האפליקציה דורשת מזהה לקוח וסוד: <a href="#" id="cNew">יצירת מזהה לקוח</a>.
                        ב-Gemini CLI אפשר גם עם מפתח קבוע (כפתור "מפתח חדש").</p>
                </div>
                <div class="card">
                    <h3><i class="fas fa-shield-alt"></i> אבטחה</h3>
                    <p class="card-desc">המפתח שייך לחשבון מנהל-העל שלכם ונשמר בשרת כגיבוב בלבד. אם החשבון מושבת — כל המפתחות שלו מפסיקים לעבוד מיד.
                        העוזר יכול לקרוא ולשנות רישומים, הורים מורשים והגדרות, ולקרוא תלמידים ואסיפות. מפתח שדלף — מבטלים כאן.</p>
                </div>
            </div>
            <div class="card flush" style="margin-top:14px">
                <div class="card-head"><h3><i class="fas fa-key"></i> חיבורים ומפתחות פעילים</h3></div>
                <div class="table-container">${d.keys.length ? `<table class="modern-table reg-table"><thead><tr><th>שם</th><th>מסתיים ב-</th><th>נוצר</th><th>שימוש אחרון</th><th></th></tr></thead><tbody>
                    ${d.keys.map(k => `<tr data-id="${k.id}"><td>${esc(k.name)}</td><td class="num"><span class="ltr">…${esc(k.key_hint)}</span></td><td class="num">${esc(dateTimeFmt(k.created_at))}</td>
                        <td class="num">${k.last_used_at ? esc(dateTimeFmt(k.last_used_at)) : '<span class="text-muted">עדיין לא</span>'}</td>
                        <td class="td-actions"><button class="btn btn-sm btn-danger" data-del="${k.id}"><i class="fas fa-ban"></i> ביטול</button></td></tr>`).join('')}
                    </tbody></table>` : emptyState('fa-key', 'אין מפתחות', 'צרו מפתח כדי לחבר עוזר AI')}</div>
            </div>`;
        $('#kNew', el).onclick = () => modal({
            title: 'מפתח גישה חדש', icon: 'fa-key',
            body: '<form><label class="field"><span>שם (לזיהוי)</span><input class="input" name="name" value="Gemini"></label></form>',
            buttons: [{
                label: 'יצירה', cls: 'btn-primary', icon: 'fa-check', action: async m => {
                    const r = await post('/admin/mcp-keys', { name: $('[name=name]', m).value });
                    await AiView.render(el);
                    showKey(r);
                }
            }, { label: 'ביטול' }]
        });
        $('#cCopy', el).onclick = async () => { try { await navigator.clipboard.writeText(d.url); ok('הועתק'); } catch (e) { fail(new Error('ההעתקה נכשלה')); } };
        $('#cNew', el).onclick = async e => {
            e.preventDefault();
            try {
                const r = await post('/admin/oauth-clients', { name: 'Gemini' });
                modal({
                    title: 'מזהה לקוח OAuth', icon: 'fa-id-card', wide: true,
                    body: `<div class="notice warning"><i class="fas fa-exclamation-triangle"></i><span>הסוד מוצג פעם אחת בלבד. מדביקים את שניהם בהגדרות הנוספות של החיבור.</span></div>
                        <label class="field"><span>מזהה לקוח (Client ID)</span><div class="code-box">${esc(r.client_id)}</div></label>
                        <label class="field"><span>סוד הלקוח (Client Secret)</span><div class="code-box">${esc(r.client_secret)}</div></label>`,
                    buttons: [{ label: 'סגירה', cls: 'btn-primary' }]
                });
            } catch (er) { fail(er); }
        };
        $$('[data-del]', el).forEach(b => {
            b.onclick = async () => {
                if (!await confirmDialog('ביטול מפתח', 'העוזר שמשתמש במפתח הזה ינותק מיד. להמשיך?', { okLabel: 'ביטול המפתח', danger: true })) return;
                try { await del(`/admin/mcp-keys/${b.dataset.del}`); ok('המפתח בוטל'); await AiView.render(el); } catch (e) { fail(e); }
            };
        });
    }
};
