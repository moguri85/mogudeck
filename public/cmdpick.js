// Elegir comandante (y compañero) de forma visual: buscas, ves la ilustración, el nombre y sus colores, y al elegirlo
// aparece el hueco del segundo solo si el primero lo admite (Partner, «Partner with», Amigos para siempre, trasfondo, Doctor…),
// sugiriendo solo los que encajan. Se usa en la página del torneo, en el admin y en el contador casual.
// <div data-cmd-pick data-name="deck" data-value="A + B" [data-compact] [data-dark] [data-auto]></div>
//  · deja el valor «A + B» en un <input type=hidden name="deck"> dentro del propio bloque
//  · lanza «cmdchange» (con detail.value) al cambiar; con data-auto, además envía el formulario que lo contiene
(function () {
  const B = window.__BASE || '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cssUrl = u => `url('${String(u).replace(/'/g, '%27')}')`;
  const PIP = { W: 'Blanco', U: 'Azul', B: 'Negro', R: 'Rojo', G: 'Verde' };
  const pips = ci => (ci ? ci.split('').map(c => `<i class="cp-pip p${c}" title="${PIP[c] || c}"></i>`).join('') : '<i class="cp-pip pC" title="Incoloro"></i>');
  const cap = s => s.replace(/(^|[\s,-])(\w)/g, (m, a, b) => a + b.toUpperCase());
  // Qué admite el primero (texto del botón del segundo hueco) y cómo se llama su tipo
  function second(pt) {
    if (!pt) return null;
    if (pt === 'partner') return { add: 'Añadir compañero', short: 'Compañero', tag: 'Compañero (Partner)' };
    if (pt === 'friends') return { add: 'Añadir compañero', short: 'Compañero', tag: 'Amigos para siempre' };
    if (pt.startsWith('pt:')) return { add: 'Añadir compañero', short: 'Compañero', tag: `Compañero — ${cap(pt.slice(3))}` };
    if (pt.startsWith('pw:')) return { add: `Añadir ${cap(pt.slice(3))}`, short: cap(pt.slice(3)).split(',')[0], tag: `Va con ${cap(pt.slice(3))}`, one: true };
    if (pt === 'choosebg') return { add: 'Añadir trasfondo', short: 'Trasfondo', tag: 'Elige un trasfondo' };
    if (pt === 'background') return { add: 'Añadir el comandante', short: 'Comandante', tag: 'Trasfondo' };
    if (pt === 'doctor') return { add: 'Añadir acompañante', short: 'Acompañante', tag: 'Doctor' };
    if (pt === 'companion') return { add: 'Añadir un Doctor', short: 'Doctor', tag: 'Acompañante del Doctor' };
    return null;
  }
  const cache = new Map();
  async function api(qs) {
    if (cache.has(qs)) return cache.get(qs);
    const p = fetch(`${B}/vidas/comandantes.json?${qs}`).then(r => r.json()).then(j => j.items || []).catch(() => []);
    cache.set(qs, p); return p;
  }

  function mount(el) {
    if (el.__cp) return; el.__cp = true;
    const name = el.dataset.name || 'deck';
    const compact = el.hasAttribute('data-compact');
    let picks = String(el.dataset.value || '').split(/\s+\+\s+/).map(s => s.trim()).filter(Boolean).slice(0, 2).map(n => ({ name: n, ci: '', pt: '', art: null, loading: true }));
    let open = picks.length ? -1 : 0; // hueco que se está buscando (−1: ninguno)
    let q = '', items = [], sel = 0, seq = 0, timer = null;
    const hid = document.createElement('input'); hid.type = 'hidden'; hid.name = name;
    el.classList.add('cpick'); if (compact) el.classList.add('compact'); if (el.hasAttribute('data-dark')) el.classList.add('dark');
    const value = () => picks.map(p => p.name).join(' + ');
    function changed() {
      hid.value = value();
      el.dataset.value = hid.value;
      el.dispatchEvent(new CustomEvent('cmdchange', { bubbles: true, detail: { value: hid.value } }));
      hid.dispatchEvent(new Event('change', { bubbles: true }));
      if (el.hasAttribute('data-auto')) { const f = el.closest('form'); if (f) (f.requestSubmit ? f.requestSubmit() : f.submit()); }
    }
    const tile = (p, k, add) => `<div class="cp-card ${p.art ? 'art' : ''} ${add ? 'has-add' : ''}" ${p.art ? `style="--art:${cssUrl(p.art)}"` : ''}>
        ${add ? `<button type="button" class="cp-addin" data-add title="${esc(add.add)}">+ ${esc(add.short)}</button>` : ''}
        <div class="cp-info"><b>${esc(p.name)}</b><span class="cp-meta">${p.loading ? '' : pips(p.ci)}${second(p.pt) ? `<small>${esc(second(p.pt).tag)}</small>` : p.unknown ? '<small>escrito a mano</small>' : ''}</span></div>
        <button type="button" class="cp-x" data-x="${k}" aria-label="Quitar ${esc(p.name)}">×</button></div>`;
    const row = (it, i) => `<li role="option" data-i="${i}" class="${i === sel ? 'on' : ''}" aria-selected="${i === sel}">
        <span class="cp-th" ${it.art ? `style="background-image:${cssUrl(it.art)}"` : ''}>${it.art ? '' : '<i></i>'}</span>
        <span class="cp-nm"><b>${esc(it.name)}</b><span class="cp-meta">${pips(it.ci)}${second(it.pt) ? `<small>${esc(second(it.pt).tag)}</small>` : ''}</span></span></li>`;
    function render() {
      const first = picks[0], adm = first && !first.loading ? second(first.pt) : null;
      let h = '';
      if (first) h += tile(first, 0, !picks[1] && open !== 1 && adm ? adm : null);
      if (open === 0 && !first) h += search('Busca tu comandante…');
      if (first && picks[1]) h += `<span class="cp-plus" aria-hidden="true">+</span>${tile(picks[1], 1)}`;
      else if (first && open === 1) h += `<span class="cp-plus" aria-hidden="true">+</span>${search(adm ? adm.add.replace('Añadir', 'Busca') + '…' : 'Busca el segundo comandante…')}`;
      else if (first && first.unknown) h += '<button type="button" class="cp-add ghost" data-add>+ Segundo comandante</button>';
      el.innerHTML = h; el.appendChild(hid); hid.value = value();
      const inp = el.querySelector('.cp-q');
      if (inp) { inp.value = q; inp.oninput = () => { q = inp.value; sel = 0; find(); }; inp.onkeydown = key; }
    }
    const search = ph => `<div class="cp-search"><input class="cp-q" type="search" placeholder="${esc(ph)}" autocomplete="off" spellcheck="false" aria-label="${esc(ph)}" role="combobox" aria-expanded="${items.length ? 'true' : 'false'}">
        <ul class="cp-list" role="listbox">${items.map(row).join('')}${q.trim().length >= 2 && !items.some(i => i.name.toLowerCase() === q.trim().toLowerCase()) ? `<li class="cp-free" data-free>Usar «${esc(q.trim())}» tal cual</li>` : ''}</ul></div>`;
    function paintList() {
      const ul = el.querySelector('.cp-list'); if (!ul) return;
      ul.innerHTML = items.map(row).join('') + (q.trim().length >= 2 && !items.some(i => i.name.toLowerCase() === q.trim().toLowerCase()) ? `<li class="cp-free" data-free>Usar «${esc(q.trim())}» tal cual</li>` : '');
      const inp = el.querySelector('.cp-q'); if (inp) inp.setAttribute('aria-expanded', items.length ? 'true' : 'false');
    }
    function find() {
      clearTimeout(timer);
      const my = ++seq, pt = open === 1 && picks[0] ? picks[0].pt : '';
      const qs = pt ? `pt=${encodeURIComponent(pt)}&q=${encodeURIComponent(q.trim())}` : `q=${encodeURIComponent(q.trim())}`;
      if (!pt && q.trim().length < 2) { items = []; paintList(); return; }
      timer = setTimeout(async () => { const r = await api(qs); if (my !== seq) return; items = r.filter(it => !(open === 1 && picks[0] && it.name === picks[0].name)); sel = 0; paintList(); }, pt ? 0 : 140);
    }
    function choose(it) {
      picks[open] = it; open = -1; q = ''; items = [];
      render(); changed();
    }
    function key(e) {
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, items.length - 1); paintList(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); paintList(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) choose(items[sel]); else if (q.trim().length >= 2) choose({ name: q.trim(), ci: '', pt: '', art: null, unknown: true }); }
      else if (e.key === 'Escape') { if (picks[0]) { open = -1; q = ''; items = []; render(); } }
    }
    el.addEventListener('mousedown', e => { if (e.target.closest('.cp-list li')) e.preventDefault(); });
    el.addEventListener('click', e => {
      const li = e.target.closest('.cp-list li');
      if (li) { if (li.hasAttribute('data-free')) choose({ name: q.trim(), ci: '', pt: '', art: null, unknown: true }); else choose(items[Number(li.dataset.i)]); return; }
      const x = e.target.closest('[data-x]');
      if (x) {
        const k = Number(x.dataset.x);
        if (k === 0) { picks = []; open = 0; } else { picks = picks.slice(0, 1); open = -1; }
        q = ''; items = []; render(); changed();
        const inp = el.querySelector('.cp-q'); if (inp && !compact) inp.focus();
        return;
      }
      if (e.target.closest('[data-add]')) {
        const adm = picks[0] && second(picks[0].pt);
        // «Partner with»: su pareja es una sola carta, se añade directamente
        if (adm && adm.one) { api('pt=' + encodeURIComponent(picks[0].pt)).then(r => { if (r.length === 1) { open = 1; choose(r[0]); } else { open = 1; q = ''; items = r; render(); } }); return; }
        open = 1; q = ''; items = []; render(); find(); const inp = el.querySelector('.cp-q'); if (inp) inp.focus();
      }
    });
    render();
    // Datos (ilustración, colores, compañero) de lo que ya estaba elegido
    if (picks.length) api('n=' + encodeURIComponent(picks.map(p => p.name).join('|'))).then(r => { picks = picks.map((p, i) => ({ ...(r[i] || p), name: p.name, loading: false })); render(); });
  }
  const scan = (root = document) => root.querySelectorAll('[data-cmd-pick]').forEach(mount);
  window.CmdPick = { scan };
  if (window.MT) window.MT.on(scan);
  else if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => scan()); else scan();
})();
