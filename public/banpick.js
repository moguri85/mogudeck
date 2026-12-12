// Autocompletar en las listas de baneos (una carta por línea, con «— motivo» opcional).
// <textarea data-banpick="cards|cmd">: busca la línea en la que estás escribiendo y propone cartas (o solo comandantes);
// al elegir, deja el nombre exacto en inglés en esa línea (conservando el motivo) y salta a la siguiente.
(function () {
  if (window.__banpick) return; window.__banpick = true;
  const B = window.__BASE || '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PIP = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde' };
  const pips = ci => (ci ? ci.split('').map(c => `<i class="cp-pip p${c}" title="${PIP[c] || c}"></i>`).join('') : '<i class="cp-pip pC" title="Incoloro"></i>');
  const SEP = /\s+(?:[—–-]|:|#)\s+/;
  const cache = new Map();
  const search = (q, cmd) => {
    const k = `${cmd ? 1 : 0}|${q.toLowerCase()}`;
    if (!cache.has(k)) cache.set(k, fetch(`${B}/admin/commander/baneos/cartas.json?cmd=${cmd ? 1 : 0}&q=${encodeURIComponent(q)}`, { credentials: 'same-origin' }).then(r => r.json()).then(j => j.items || []).catch(() => []));
    return cache.get(k);
  };
  // Línea en la que está el cursor: [inicio, fin, texto]
  const lineAt = ta => { const v = ta.value, p = ta.selectionStart, a = v.lastIndexOf('\n', p - 1) + 1, e = v.indexOf('\n', p); return [a, e < 0 ? v.length : e, v.slice(a, e < 0 ? v.length : e)]; };

  function attach(ta) {
    if (ta.__bp) return; ta.__bp = true;
    const cmd = ta.dataset.banpick === 'cmd';
    const wrap = document.createElement('div'); wrap.className = 'bp-wrap';
    ta.parentNode.insertBefore(wrap, ta); wrap.appendChild(ta);
    const box = document.createElement('div'); box.className = 'bp-list'; box.setAttribute('role', 'listbox'); box.hidden = true; wrap.appendChild(box);
    ta.setAttribute('aria-autocomplete', 'list'); ta.setAttribute('autocomplete', 'off');
    let items = [], sel = 0, seq = 0, timer = null;
    const close = () => { box.hidden = true; items = []; };
    const draw = () => {
      if (!items.length) return close();
      box.innerHTML = items.map((c, i) => `<button type="button" role="option" class="bp-it ${i === sel ? 'on' : ''}" data-i="${i}" aria-selected="${i === sel}">
        <span class="bp-img" ${c.img ? `style="background-image:url('${esc(c.img).replace(/'/g, '%27')}')"` : ''}></span>
        <span class="bp-tx"><b>${esc(c.name)}</b><small>${[c.from ? `en otro idioma: «${esc(c.from)}»` : '', cmd || c.cmd ? `${pips(c.ci)}${cmd ? '' : ' puede ser comandante'}` : ''].filter(Boolean).join(' · ')}</small></span></button>`).join('');
      box.hidden = false;
      const on = box.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const pick = i => {
      const c = items[i]; if (!c) return;
      const [a, e, line] = lineAt(ta), m = line.match(SEP), why = m ? line.slice(line.search(SEP)) : '';
      const v = ta.value, atEnd = e >= v.length, nl = atEnd ? '\n' : '';
      ta.value = v.slice(0, a) + c.name + why + nl + v.slice(e);
      const pos = a + c.name.length + why.length + nl.length;
      ta.setSelectionRange(pos, pos); ta.focus(); close();
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const run = () => {
      const [, , line] = lineAt(ta), q = line.split(SEP)[0].replace(/^\s*\d+x?\s+/i, '').trim();
      // Solo mientras se escribe el nombre (no el motivo) y si aún no es un nombre exacto elegido
      if (q.length < 2 || SEP.test(line.slice(0, ta.selectionStart - lineAt(ta)[0]))) return close();
      const my = ++seq;
      search(q, cmd).then(list => { if (my !== seq || document.activeElement !== ta) return; items = list.filter(c => c.name.toLowerCase() !== q.toLowerCase() || list.length > 1); sel = 0; draw(); });
    };
    ta.addEventListener('input', e => { if (!e.isTrusted) return; clearTimeout(timer); timer = setTimeout(run, 140); });
    ta.addEventListener('keydown', e => {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % items.length; draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; draw(); }
      else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(sel); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    ta.addEventListener('blur', () => setTimeout(close, 180));
    box.addEventListener('mousedown', e => e.preventDefault()); // no perder el foco del cuadro de texto
    box.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b) pick(Number(b.dataset.i)); });
  }
  const init = () => document.querySelectorAll('textarea[data-banpick]').forEach(attach);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
