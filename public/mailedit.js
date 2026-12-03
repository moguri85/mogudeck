// Editor visual de correos del admin (sin librerías): barra con negrita, cursiva, listas, citas, enlaces y respuestas rápidas.
// <div data-mail-editor data-name="html"> … <div class="me-area" contenteditable> … <input type="hidden" name="html"> </div>
(function () {
  function mount(ed) {
    if (ed.__me) return; ed.__me = true;
    const area = ed.querySelector('.me-area'), hid = ed.querySelector('input[type=hidden]'), form = ed.closest('form');
    try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } catch (e) { /* navegadores viejos */ }
    const sync = () => { hid.value = area.innerHTML; ed.classList.toggle('empty', !area.textContent.trim() && !area.querySelector('li,img')); };
    const exec = (cmd, arg) => { area.focus(); document.execCommand(cmd, false, arg || null); sync(); state(); };
    function link() {
      const sel = window.getSelection(); const txt = sel && sel.toString();
      let url = prompt('Dirección del enlace', 'https://'); if (!url || url === 'https://') return;
      if (!/^(https?:|mailto:)/i.test(url)) url = (/@/.test(url) ? 'mailto:' : 'https://') + url;
      area.focus();
      if (txt) document.execCommand('createLink', false, url);
      else document.execCommand('insertHTML', false, `<a href="${url.replace(/"/g, '&quot;')}">${url.replace(/</g, '&lt;')}</a>&nbsp;`);
      sync();
    }
    function state() {
      ed.querySelectorAll('[data-cmd]').forEach(b => { let on = false; try { on = ['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList'].includes(b.dataset.cmd) && document.queryCommandState(b.dataset.cmd); } catch (e) { /* nada */ } b.classList.toggle('on', on); });
    }
    ed.querySelectorAll('[data-cmd]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); exec(b.dataset.cmd, b.dataset.arg); }));
    ed.querySelectorAll('[data-link]').forEach(b => b.addEventListener('mousedown', e => { e.preventDefault(); link(); }));
    area.addEventListener('input', sync);
    area.addEventListener('keyup', state); area.addEventListener('mouseup', state);
    area.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); link(); } });
    // Pegar: el texto, sin los estilos de Word o de otras webs (mantiene saltos de línea)
    area.addEventListener('paste', e => {
      const t = e.clipboardData && e.clipboardData.getData('text/plain'); if (t == null) return;
      e.preventDefault();
      const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const h = t.split(/\r?\n\r?\n/).map(p => esc(p).replace(/\r?\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')).join('</p><p>');
      document.execCommand('insertHTML', false, t.includes('\n') ? `<p>${h}</p>` : h); sync();
    });
    // Respuestas rápidas: {nombre} = nombre de quien escribió
    const qsel = ed.querySelector('.me-quick'), qdata = ed.querySelector('.me-quick-data');
    if (qsel && qdata) {
      const list = JSON.parse(qdata.textContent || '[]');
      qsel.addEventListener('change', () => {
        const h = list[Number(qsel.value)]; qsel.value = ''; if (!h) return;
        const name = ed.dataset.first || '';
        area.focus(); document.execCommand('insertHTML', false, h.replace(/\{nombre\}/g, name.replace(/</g, '&lt;') || '')); sync();
      });
    }
    if (form) form.addEventListener('submit', e => {
      sync();
      if (!area.textContent.trim()) { e.preventDefault(); area.focus(); ed.classList.add('err'); return; }
      const btn = form.querySelector('.bx-send'); if (btn) { btn.disabled = true; btn.textContent = 'Enviando…'; }
    });
    sync();
  }
  document.querySelectorAll('[data-mail-editor]').forEach(mount);

  // Responder / Responder a todos / Reenviar: rellena Para, Copia y Asunto
  document.querySelectorAll('[data-compose]').forEach(f => {
    f.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', () => {
      f.querySelectorAll('.bx-modes label').forEach(l => l.classList.toggle('on', l.contains(r)));
      f.to.value = r.dataset.to || ''; f.cc.value = r.dataset.cc || ''; f.subject.value = r.dataset.subject || '';
      (r.value === 'fwd' ? f.to : f.querySelector('.me-area')).focus();
    }));
    const fi = f.querySelector('input[type=file]'), fl = f.querySelector('.bx-filelist');
    const kb = n => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
    if (fi && fl) fi.addEventListener('change', () => {
      fl.innerHTML = ''; for (const x of fi.files) { const c = document.createElement('span'); c.className = 'bx-chip'; c.textContent = `${x.name} · ${kb(x.size)}`; fl.appendChild(c); }
    });
  });
  // «Responder» arriba: baja al editor y pone el cursor
  document.querySelectorAll('[data-open-reply]').forEach(a => a.addEventListener('click', e => {
    const box = document.getElementById('responder'); if (!box) return; e.preventDefault();
    const r = a.dataset.openReply && box.querySelector(`input[name=mode][value="${a.dataset.openReply}"]`);
    if (r && !r.checked) { r.checked = true; r.dispatchEvent(new Event('change')); }
    box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    const ar = box.querySelector('.me-area'); if (ar) setTimeout(() => ar.focus(), 300);
  }));
})();
