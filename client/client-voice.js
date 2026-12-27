// ============================================================
//  client-voice.js — הקלטות לקו הטלפוני (למשל באידיש)
//  כל קטע שהקו אומר: הקלטה בדפדפן או העלאת קובץ -> נשמר במערכת ימות של המוסד.
//  קטע שלא הוקלט (ושמות ילדים ומלמדים) — ממשיך בהקראה ממוחשבת.
// ============================================================
import { get, put, post, del, esc, $, $$, ok, fail, confirmDialog, getToken, state } from './client-app.js';

// ---------- שמע ----------
// כל הקלטה / קובץ -> WAV מונו 8000Hz 16bit (הפורמט של ימות)
async function toWav(blob) {
    const buf = await blob.arrayBuffer();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    let audio;
    try { audio = await ctx.decodeAudioData(buf); } catch (e) { throw new Error('לא ניתן לקרוא את קובץ השמע'); } finally { ctx.close(); }
    const rate = 8000, len = Math.max(1, Math.ceil(audio.duration * rate));
    const off = new OfflineAudioContext(1, len, rate);
    const src = off.createBufferSource();
    src.buffer = audio;
    src.connect(off.destination);
    src.start();
    const pcm = (await off.startRendering()).getChannelData(0);
    const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
    out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
    w(36, 'data'); out.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
    return { blob: new Blob([out], { type: 'audio/wav' }), seconds: audio.duration };
}
const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => rej(new Error('לא ניתן לקרוא את הקובץ')); fr.readAsDataURL(blob); });

let player = null;
function stopPlayer() { if (player) { player.pause(); player = null; } }
function playBlob(blob) { stopPlayer(); const u = URL.createObjectURL(blob); player = new Audio(u); player.onended = () => URL.revokeObjectURL(u); player.play(); }

async function fetchRecording(key) {
    const headers = { Authorization: `Bearer ${getToken()}` };
    if (state.tenantOverride) headers['X-Tenant'] = String(state.tenantOverride);
    const res = await fetch(`/asifa/api/voice/play/${key}`, { headers });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || type.includes('json')) {
        const d = await res.json().catch(() => null);
        throw new Error(d && d.error ? d.error.message : 'לא ניתן להשמיע');
    }
    return res.blob();
}

// ---------- הקלטה ----------
let rec = null;
async function startRec() {
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { throw new Error('אין גישה למיקרופון — אשרו גישה בדפדפן'); }
    const mr = new MediaRecorder(stream);
    const chunks = [];
    mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    const done = new Promise(res => { mr.onstop = () => { stream.getTracks().forEach(t => t.stop()); res(new Blob(chunks, { type: mr.mimeType })); }; });
    mr.start();
    rec = { mr, done };
}
async function stopRec() { if (!rec) return null; const r = rec; rec = null; r.mr.stop(); return r.done; }

// ---------- מסך ----------
export const VoiceView = {
    async render(el) {
        let d;
        try { d = await get('/voice'); } catch (e) { el.innerHTML = `<div class="notice warning">${esc(e.message)}</div>`; return; }
        const done = d.rows.filter(r => r.recorded && !r.stale && !r.empty).length, total = d.rows.filter(r => !r.empty).length;
        const row = r => `<tr data-key="${r.key}">
            <td>${esc(r.text) || '<span class="text-muted">(ריק)</span>'}<div class="text-muted" style="font-size:12px">${esc(r.where)}</div></td>
            <td class="v-state">${r.empty ? '' : r.stale ? '<span class="badge badge-warning">הטקסט השתנה — להקליט מחדש</span>' : r.recorded ? '<span class="badge badge-success">הוקלט</span>' : '<span class="badge">הקראה ממוחשבת</span>'}</td>
            <td style="white-space:nowrap">${r.empty ? '' : `
                <button class="btn btn-sm btn-primary" data-rec title="הקלטה במיקרופון"><i class="fas fa-microphone"></i> הקלטה</button>
                <label class="btn btn-sm btn-outline" title="העלאת קובץ שמע (wav / mp3)"><i class="fas fa-upload"></i><input type="file" accept="audio/*" data-file hidden></label>
                ${r.recorded ? `<button class="btn btn-sm btn-outline" data-play title="השמעה"><i class="fas fa-play"></i></button>
                <button class="btn btn-sm btn-outline" data-off title="הפסקת השמעה — חזרה להקראה"><i class="fas fa-times"></i></button>` : ''}`}</td></tr>`;
        el.innerHTML = `
            <div class="page-head"><div><h2><i class="fas fa-microphone-alt"></i> הקלטות לקו הטלפוני</h2>
                <p>מקליטים כל קטע בשפה שרוצים (למשל אידיש). קטע שלא הוקלט, ושמות הילדים והמלמדים, ממשיכים בהקראה ממוחשבת</p></div>
                <div class="actions"><button class="btn btn-outline" id="vPrint"><i class="fas fa-print"></i> רשימת כל הטקסטים להדפסה</button></div></div>
            <div class="card">
                <div class="form-grid">
                    <label class="field"><span>תיקייה במערכת ימות לשמירת ההקלטות</span><input class="input ltr-input" id="vFolder" value="${esc(d.folder)}" placeholder="7/voice"></label>
                    <label class="field"><span>טוקן של ימות המשיח ${d.token_set ? `<span class="text-muted">(שמור ${esc(d.token_hint)})</span>` : ''}</span><input class="input ltr-input" id="vToken" type="password" autocomplete="off" placeholder="${d.token_set ? 'להחלפה — הדביקו טוקן חדש' : 'מספר מערכת:סיסמה או טוקן'}"></label>
                    <label class="check full"><input type="checkbox" id="vOn" ${d.enabled ? 'checked' : ''}> להשמיע את ההקלטות בקו (כשכבוי — הכול בהקראה ממוחשבת, ואפשר להקליט בינתיים)</label>
                </div>
                <div class="toolbar" style="margin-top:12px">
                    <button class="btn btn-primary" id="vSave"><i class="fas fa-save"></i> שמירה</button>
                    <button class="btn btn-outline" id="vSync"><i class="fas fa-sync"></i> בדיקה מול ימות</button>
                    <span class="text-muted">הוקלטו ${done} מתוך ${total} קטעים</span></div>
                <p class="text-muted" style="margin-top:8px">ההקלטות נשמרות כקבצים בתיקייה שבחרתם (asifa_....wav). הקטעים מושמעים לפי הסדר — כמו בעברית, כך שכל קטע צריך להתחבר לשם / לשעה שאחריו</p>
            </div>
            ${d.groups.map(g => {
                const rows = d.rows.filter(r => r.group === g);
                return `<div class="card flush" style="margin-top:16px"><div class="card-head" style="padding-bottom:10px"><h3>${esc(g)}</h3>
                    <span class="text-muted">${rows.filter(r => r.recorded && !r.stale).length}/${rows.filter(r => !r.empty).length}</span></div>
                    <div class="table-container"><table class="modern-table"><thead><tr><th>מה נאמר</th><th style="width:170px">מצב</th><th style="width:260px"></th></tr></thead>
                    <tbody>${rows.map(row).join('')}</tbody></table></div></div>`;
            }).join('')}`;

        const send = async (key, blob) => {
            const st = $(`tr[data-key="${key}"] .v-state`, el);
            st.innerHTML = '<span class="text-muted">מעלה לימות...</span>';
            try {
                const { blob: wav, seconds } = await toWav(blob);
                if (seconds < 0.3) throw new Error('ההקלטה קצרה מדי');
                await post('/voice/upload', { key, data: await b64(wav) });
                ok('ההקלטה נשמרה');
                await VoiceView.render(el);
            } catch (e) { fail(e); await VoiceView.render(el); }
        };

        $$('[data-rec]', el).forEach(b => {
            b.onclick = async () => {
                const key = b.closest('tr').dataset.key;
                if (!rec) {
                    try { await startRec(); } catch (e) { return fail(e); }
                    $$('[data-rec]', el).forEach(x => { if (x !== b) x.disabled = true; });
                    b.classList.replace('btn-primary', 'btn-danger');
                    b.innerHTML = '<i class="fas fa-stop"></i> סיום';
                    return;
                }
                const blob = await stopRec();
                $$('[data-rec]', el).forEach(x => { x.disabled = false; });
                b.classList.replace('btn-danger', 'btn-primary');
                b.innerHTML = '<i class="fas fa-microphone"></i> הקלטה';
                if (!blob || !blob.size) return fail(new Error('לא הוקלט כלום'));
                // שמיעה לפני שמירה
                const tr = b.closest('tr');
                const box = document.createElement('div');
                box.className = 'toolbar';
                box.style.marginTop = '6px';
                box.innerHTML = `<button class="btn btn-sm btn-outline" data-a="play"><i class="fas fa-play"></i> שמיעה</button>
                    <button class="btn btn-sm btn-primary" data-a="save"><i class="fas fa-check"></i> שמירה</button>
                    <button class="btn btn-sm btn-outline" data-a="no"><i class="fas fa-redo"></i> ביטול</button>`;
                tr.querySelector('td').appendChild(box);
                $('[data-a="play"]', box).onclick = () => playBlob(blob);
                $('[data-a="save"]', box).onclick = () => send(key, blob);
                $('[data-a="no"]', box).onclick = () => box.remove();
            };
        });
        $$('[data-file]', el).forEach(inp => {
            inp.onchange = () => { const f = inp.files[0]; inp.value = ''; if (f) send(inp.closest('tr').dataset.key, f); };
        });
        $$('[data-play]', el).forEach(b => {
            b.onclick = async () => { try { playBlob(await fetchRecording(b.closest('tr').dataset.key)); } catch (e) { fail(e); } };
        });
        $$('[data-off]', el).forEach(b => {
            b.onclick = async () => {
                if (!await confirmDialog('הפסקת השמעה', 'הקטע יחזור להקראה ממוחשבת (הקובץ נשאר בימות). להמשיך?', { okLabel: 'הפסקה' })) return;
                try { await del(`/voice/${b.closest('tr').dataset.key}`); await VoiceView.render(el); } catch (e) { fail(e); }
            };
        });
        $('#vSave', el).onclick = async () => {
            try {
                await put('/voice', { enabled: $('#vOn', el).checked, folder: $('#vFolder', el).value, yemot_token: $('#vToken', el).value.trim() || undefined });
                ok('נשמר');
                await VoiceView.render(el);
            } catch (e) { fail(e); }
        };
        $('#vSync', el).onclick = async () => {
            try { await post('/voice/sync'); ok('עודכן לפי הקבצים שבימות'); await VoiceView.render(el); } catch (e) { fail(e); }
        };
        $('#vPrint', el).onclick = () => printList(d);
    }
};

// רשימה להדפסה / PDF: כל הטקסטים, עם מקום לכתוב את הנוסח באידיש
function printList(d) {
    const w = window.open('', '_blank');
    if (!w) return fail(new Error('הדפדפן חסם את החלון — אפשרו חלונות קופצים'));
    let n = 0;
    w.document.write(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>טקסטים לקו הטלפוני</title>
        <style>body{font-family:Arial,sans-serif;margin:24px;color:#111}h1{font-size:20px}h2{font-size:15px;margin:18px 0 6px;background:#eef2ff;padding:6px}
        table{width:100%;border-collapse:collapse;font-size:13px}td,th{border:1px solid #bbb;padding:6px;vertical-align:top}th{background:#f3f4f6}
        .n{width:30px;text-align:center}.y{width:40%}.w{color:#666;font-size:11px}</style></head><body>
        <h1>כל הטקסטים של הקו הטלפוני — להקלטה</h1>
        <p>כל שורה היא קטע אחד שמוקלט בנפרד. שמות הילדים, הכיתות והמלמדים והתאריך העברי מוקראים אוטומטית בין הקטעים.</p>
        ${d.groups.map(g => `<h2>${esc(g)}</h2><table><tr><th class="n">#</th><th>הנוסח בעברית</th><th class="y">הנוסח להקלטה</th></tr>
            ${d.rows.filter(r => r.group === g && !r.empty).map(r => `<tr><td class="n">${++n}</td><td>${esc(r.text)}<div class="w">${esc(r.where)}</div></td><td></td></tr>`).join('')}</table>`).join('')}
        <script>onload=()=>print()<\/script></body></html>`);
    w.document.close();
}
