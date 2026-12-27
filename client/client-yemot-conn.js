// ============================================================
//  client-yemot-conn.js — חיבור המוסד למערכת ימות המשיח שלו (חלון אחד, פעם אחת)
//  connBar(conn) — שורת מצב + כפתור · bindConnBar(el, onChange) — מחבר את הכפתורים
// ============================================================
import { put, del, esc, $, ok, fail, modal, confirmDialog } from './client-app.js';

export const connBar = conn => `<div class="toolbar" style="align-items:center">
    ${conn.connected
        ? `<span class="badge badge-success"><i class="fas fa-check-circle"></i> מחובר למערכת ימות ${esc(conn.system)}</span>
           <button class="btn btn-sm btn-outline" data-conn="open">החלפה</button><button class="btn btn-sm btn-outline" data-conn="off">ניתוק</button>`
        : `<span class="badge badge-warning"><i class="fas fa-plug"></i> המוסד עדיין לא מחובר לימות</span>
           <button class="btn btn-sm btn-primary" data-conn="open"><i class="fas fa-plug"></i> חיבור לימות</button>`}</div>`;

// החלון: מספר מערכת + סיסמה. השדות לא נשמרים ולא מתמלאים ע"י הדפדפן
export function openConnect(onDone) {
    const off = 'autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" data-lpignore="true" data-1p-ignore="true" data-form-type="other"';
    modal({
        title: 'חיבור למערכת ימות המשיח', icon: 'fa-plug',
        body: `<p class="text-muted" style="margin-top:0">מתחברים פעם אחת. ההקלטות וקבצי קו הרישום יעלו למערכת הזו</p>
            <div class="form-grid">
                <label class="field full"><span>מספר המערכת</span><input class="input ltr-input" id="ycSys" name="yc-n-${Date.now()}" inputmode="numeric" ${off} placeholder="למשל 0771234567"></label>
                <label class="field full"><span>סיסמת הניהול של המערכת (או מפתח API)</span><input class="input ltr-input" id="ycPass" name="yc-k-${Date.now()}" type="text" style="-webkit-text-security:disc" ${off}></label>
            </div>`,
        buttons: [
            { label: 'ביטול' },
            { label: 'חיבור', cls: 'btn-primary', icon: 'fa-plug', action: async back => {
                const r = await put('/yemot-conn', { system: $('#ycSys', back).value, password: $('#ycPass', back).value });
                ok(`מחובר למערכת ${r.system}`);
                onDone && onDone(r);
            } }
        ]
    });
}

export function bindConnBar(el, onChange) {
    el.querySelectorAll('[data-conn="open"]').forEach(b => { b.onclick = () => openConnect(onChange); });
    el.querySelectorAll('[data-conn="off"]').forEach(b => {
        b.onclick = async () => {
            if (!await confirmDialog('ניתוק מימות', 'ההקלטות שכבר עלו נשארות בימות, אבל לא ניתן יהיה להעלות חדשות עד לחיבור מחדש. להמשיך?', { okLabel: 'ניתוק', danger: true })) return;
            try { await del('/yemot-conn'); ok('נותק'); onChange && onChange(); } catch (e) { fail(e); }
        };
    });
}
