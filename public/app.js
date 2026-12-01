// Inicializadores de la página: se ejecutan al cargar y otra vez sobre lo que se actualiza sin recargar (ajax.js)
window.MT = window.MT || { fns: [], on(fn) { this.fns.push(fn); try { fn(document); } catch (e) { console.error(e); } }, init(root) { this.fns.forEach(f => { try { f(root || document); } catch (e) { console.error(e); } }); } };
// Cierra el menú lateral al navegar en móvil
document.addEventListener('click', e => {
  if (e.target.closest('.sidenav a')) document.body.classList.remove('navopen');
});
// Pestañas dentro de una página: [data-tabs] con bloques [data-tab="Nombre"] (varios bloques pueden ir en la misma pestaña).
// La pestaña va en la dirección (#t=nombre) para que al guardar se vuelva a ella; un #ancla de dentro abre su pestaña.
(function () {
  const slug = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/)[0];
  MT.on(root => root.querySelectorAll('[data-tabs]').forEach(box => {
    if (box.__nav) box.__nav.remove(); // al actualizar sin recargar se rehace (con la pestaña que estaba)
    const blocks = [...box.querySelectorAll('[data-tab]')].filter(b => b.closest('[data-tabs]') === box);
    const names = [...new Set(blocks.map(b => b.dataset.tab))];
    if (names.length < 2) return;
    const nav = document.createElement('nav'); nav.className = 'tabs ptabs'; nav.setAttribute('role', 'tablist'); box.__nav = nav;
    const badge = n => { const b = box.querySelector(`[data-tab="${n}"] [data-tab-badge]`); return b && b.dataset.tabBadge ? ` <span class="navbadge">${b.dataset.tabBadge}</span>` : ''; };
    nav.innerHTML = names.map(n => `<a href="#t=${slug(n)}" role="tab" data-t="${slug(n)}">${n}${badge(n)}</a>`).join('');
    box.prepend(nav);
    const show = t => {
      if (!names.some(n => slug(n) === t)) t = slug(names[0]);
      box.__cur = t;
      blocks.forEach(b => { b.hidden = slug(b.dataset.tab) !== t; });
      nav.querySelectorAll('a').forEach(a => { const on = a.dataset.t === t; a.classList.toggle('on', on); a.setAttribute('aria-selected', String(on)); });
    };
    const fromHash = () => {
      const h = decodeURIComponent(location.hash.slice(1));
      if (h.startsWith('t=')) return h.slice(2);
      const el = h && document.getElementById(h);
      const b = el && el.closest('[data-tab]');
      return b ? slug(b.dataset.tab) : '';
    };
    nav.addEventListener('click', e => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); history.replaceState(null, '', '#t=' + a.dataset.t); show(a.dataset.t); });
    if (!box.__hl) { box.__hl = 1; window.addEventListener('hashchange', () => box.__show && box.__show(fromHash())); }
    box.__show = show;
    show(box.__cur || fromHash());
  }));
})();
// Grupos del menú: recuerda cuáles has abierto o cerrado (el de la página actual siempre abierto)
(function () {
  let st = {}; try { st = JSON.parse(localStorage.getItem('navgrp') || '{}'); } catch (e) { /* sin almacenamiento */ }
  document.querySelectorAll('.navgrp').forEach(d => {
    const g = d.dataset.g;
    if (!d.hasAttribute('data-on')) d.open = st[g] !== 0;
    d.addEventListener('toggle', () => { st[g] = d.open ? 1 : 0; try { localStorage.setItem('navgrp', JSON.stringify(st)); } catch (e) { /* nada */ } });
  });
})();

// Buscador de jugadores (fichas) con sugerencias: rellena un campo oculto con la clave de la ficha elegida
(function () {
  const B = window.__BASE || '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const G = { StarWarsUnlimited: 'SWU', CyberpunkTCG: 'Cyberpunk', MagicTheGathering: 'Magic', Riftbound: 'Riftbound', commander: 'Commander' };
  MT.on(root => root.querySelectorAll('input.person-pick').forEach(inp => {
    if (inp.__mt) return; inp.__mt = 1;
    const box = inp.closest('.ppick');
    const hid = box.querySelector(`input[type=hidden][name="${inp.dataset.field}"]`);
    const free = inp.dataset.free === '1';
    let list = null, items = [], sel = -1, timer = null, seq = 0;
    const close = () => { if (list) list.remove(); list = null; sel = -1; };
    const choose = it => {
      hid.value = it.key; inp.value = it.name; inp.classList.add('picked'); close();
      inp.title = it.usernames.length ? it.usernames.map(u => '@' + u).join(' ') : '';
    };
    const paint = () => {
      if (!list) { list = document.createElement('ul'); list.className = 'ppick-list'; box.appendChild(list); }
      list.innerHTML = items.map((it, i) => `<li data-i="${i}" class="${i === sel ? 'on' : ''}"><span><b>${esc(it.name)}</b>${it.usernames.length ? ` <small>${it.usernames.map(u => '@' + esc(u)).join(' ')}</small>` : ''}</span>
        <small>${it.events} evento${it.events === 1 ? '' : 's'} · ${it.games.map(g => G[g] || g).join(', ')}${it.score >= 0.75 && it.score < 1 ? ' · ' + esc(it.why) : ''}</small></li>`).join('')
        + (free ? `<li data-i="-1" class="newp ${sel === items.length ? 'on' : ''}">＋ Añadir «${esc(inp.value.trim())}» como jugador nuevo</li>` : '');
      if (!items.length && !free) list.innerHTML = '<li class="newp">Sin resultados</li>';
    };
    inp.addEventListener('input', () => {
      hid.value = ''; inp.classList.remove('picked');
      clearTimeout(timer);
      const q = inp.value.trim();
      if (q.length < 2) { close(); return; }
      timer = setTimeout(async () => {
        const my = ++seq;
        const ex = inp.dataset.exclude ? '&excluir=' + encodeURIComponent(inp.dataset.exclude) : '';
        const r = await fetch(`${B}/admin/api/personas?q=${encodeURIComponent(q)}${ex}`).then(x => x.json()).catch(() => []);
        if (my !== seq) return;
        items = r; sel = -1;
        if (!items.length && free) { close(); return; }
        paint();
      }, 160);
    });
    inp.addEventListener('keydown', e => {
      if (!list) return;
      const max = items.length + (free ? 1 : 0);
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, max - 1); paint(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, -1); paint(); e.preventDefault(); }
      else if (e.key === 'Escape') close();
      else if (e.key === 'Enter' && sel >= 0) {
        e.preventDefault();
        if (sel < items.length) choose(items[sel]); else close();
      }
    });
    box.addEventListener('mousedown', e => {
      const li = e.target.closest('.ppick-list li[data-i]');
      if (!li) return;
      e.preventDefault();
      const i = Number(li.dataset.i);
      if (i >= 0) choose(items[i]); else close();
    });
    inp.addEventListener('blur', () => setTimeout(close, 150));
  }));
})();

// Autocompletar línea a línea en el «Añadir varios de golpe»
(function () {
  const B = window.__BASE || '';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const G = { StarWarsUnlimited: 'SWU', CyberpunkTCG: 'Cyberpunk', MagicTheGathering: 'Magic', Riftbound: 'Riftbound', commander: 'Commander' };
  MT.on(root => root.querySelectorAll('textarea.person-pick-multi').forEach(ta => {
    if (ta.__mt) return; ta.__mt = 1;
    const box = ta.closest('.ppick');
    const hid = box.querySelector('input[type=hidden][name=picks]');
    const picks = {};
    let list = null, items = [], sel = -1, timer = null, seq = 0;
    const save = () => {
      // Solo se guardan las elecciones de líneas que siguen igual
      const lines = new Set(ta.value.split('\n').map(s => s.trim().replace(/\s+/g, ' ')));
      for (const k of Object.keys(picks)) if (!lines.has(k)) delete picks[k];
      hid.value = JSON.stringify(picks);
    };
    const cur = () => {
      const pos = ta.selectionStart, v = ta.value;
      const start = v.lastIndexOf('\n', pos - 1) + 1;
      let end = v.indexOf('\n', pos); if (end < 0) end = v.length;
      return { start, end, text: v.slice(start, end), line: v.slice(0, start).split('\n').length - 1 };
    };
    const close = () => { if (list) list.remove(); list = null; sel = -1; };
    const place = line => {
      const cs = getComputedStyle(ta);
      const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.45;
      const top = ta.offsetTop + parseFloat(cs.paddingTop) + (line + 1) * lh - ta.scrollTop + 4;
      list.style.top = Math.min(Math.max(top, ta.offsetTop + lh), ta.offsetTop + ta.offsetHeight + 4) + 'px';
    };
    const paint = line => {
      if (!list) { list = document.createElement('ul'); list.className = 'ppick-list'; box.appendChild(list); }
      list.innerHTML = items.map((it, i) => `<li data-i="${i}" class="${i === sel ? 'on' : ''}"><span><b>${esc(it.name)}</b>${it.usernames.length ? ` <small>${it.usernames.map(u => '@' + esc(u)).join(' ')}</small>` : ''}</span>
        <small>${it.events} evento${it.events === 1 ? '' : 's'} · ${it.games.map(g => G[g] || g).join(', ')}${it.score >= 0.75 && it.score < 1 ? ' · ' + esc(it.why) : ''}</small></li>`).join('')
        + '<li class="newp" data-i="-1">Seguir escribiendo = jugador nuevo · Esc para cerrar</li>';
      place(line);
    };
    const choose = it => {
      const c = cur();
      const v = ta.value;
      const after = v.slice(c.end);
      const addNl = after === '' ? '\n' : '';
      ta.value = v.slice(0, c.start) + it.name + addNl + after;
      const caret = c.start + it.name.length + (addNl ? 1 : 0);
      ta.setSelectionRange(caret, caret);
      picks[it.name] = it.key;
      close(); save(); ta.focus();
    };
    ta.addEventListener('input', () => {
      save();
      clearTimeout(timer);
      const c = cur();
      const q = c.text.trim();
      if (q.length < 2) { close(); return; }
      timer = setTimeout(async () => {
        const my = ++seq;
        const r = await fetch(`${B}/admin/api/personas?q=${encodeURIComponent(q)}`).then(x => x.json()).catch(() => []);
        if (my !== seq) return;
        items = r; sel = r.length && r[0].score >= 0.95 ? 0 : -1;
        if (!items.length) { close(); return; }
        paint(cur().line);
      }, 160);
    });
    ta.addEventListener('keydown', e => {
      if (!list) return;
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, items.length - 1); paint(cur().line); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, -1); paint(cur().line); e.preventDefault(); }
      else if (e.key === 'Escape') { close(); e.preventDefault(); }
      else if (e.key === "Tab" && items.length) { e.preventDefault(); choose(items[Math.max(sel, 0)]); }
      else if (e.key === "Enter" && sel >= 0) { e.preventDefault(); choose(items[sel]); }
      else if (e.key === 'Enter') close();
    });
    box.addEventListener('mousedown', e => {
      const li = e.target.closest('.ppick-list li[data-i]');
      if (!li) return;
      e.preventDefault();
      const i = Number(li.dataset.i);
      if (i >= 0) choose(items[i]); else close();
    });
    ta.addEventListener('blur', () => setTimeout(close, 150));
    ta.addEventListener('scroll', () => { if (list) place(cur().line); });
  }));
})();

// Commander por puestos: tocar los nombres por orden de llegada asigna 1º, 2º, 3º…
MT.on(root => root.querySelectorAll('form[data-places]').forEach(f => {
  if (f.__mt) return; f.__mt = 1;
  const sels = [...f.querySelectorAll('select[name^="place_"]')];
  const mark = () => f.querySelectorAll('[data-seat]').forEach(s => { const v = s.querySelector('select').value; s.classList.toggle('placed', !!v); s.dataset.place = v ? v + 'º' : ''; });
  f.addEventListener('click', e => {
    const seat = e.target.closest('[data-seat]');
    if (!seat || e.target.closest('select') || seat.querySelector('select').disabled) return;
    const sel = seat.querySelector('select');
    if (sel.value) { sel.value = ''; mark(); return; }
    const used = new Set(sels.map(s => s.value).filter(Boolean).map(Number));
    let n = 1; while (used.has(n)) n++;
    if (n <= sels.length) sel.value = String(n);
    // Si solo falta uno, se le pone el último puesto
    const left = sels.filter(s => !s.value);
    if (left.length === 1) { const u = new Set(sels.map(s => s.value).filter(Boolean).map(Number)); let m = 1; while (u.has(m)) m++; left[0].value = String(m); }
    mark();
  });
  f.addEventListener('change', mark);
  mark();
}));

// Vista grande de una carta al pasar el ratón por su nombre o su foto
(function () {
  const tip = document.getElementById('cardtip');
  if (!tip || !window.matchMedia('(hover: hover)').matches) return;
  const img = tip.querySelector('img');
  let cur = null;
  const place = e => {
    const w = tip.offsetWidth || 280, h = tip.offsetHeight || 390;
    let x = e.clientX + 18, y = e.clientY - h / 2;
    if (x + w > window.innerWidth - 8) x = e.clientX - w - 18;
    y = Math.max(8, Math.min(y, window.innerHeight - h - 8));
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  };
  document.addEventListener('mouseover', e => {
    const el = e.target.closest('[data-card]');
    if (!el || !el.dataset.card) { if (cur && !e.target.closest('#cardtip')) { tip.hidden = true; cur = null; } return; }
    if (el === cur) return;
    cur = el;
    img.onload = () => { if (cur === el) { tip.hidden = false; place(e); } };
    img.onerror = () => { tip.hidden = true; };
    img.src = el.dataset.card;
    if (img.complete && img.naturalWidth) { tip.hidden = false; place(e); }
  });
  document.addEventListener('mousemove', e => { if (cur && !tip.hidden) place(e); });
  document.addEventListener('scroll', () => { tip.hidden = true; cur = null; }, { passive: true });
})();

// Marca la sección actual en el menú público
(function () {
  const B = window.__BASE || '';
  const here = location.pathname.replace(B, '') || '/';
  const q = location.search;
  const cmdPage = /^\/commander\//.test(here) || (here === '/' && /juego=commander/.test(q)); // en Meta o Mazo con ?juego=commander manda su propia pestaña
  document.querySelectorAll('.jnav a[data-nav], .tabbar a[data-nav]').forEach(a => {
    const [p, s] = a.dataset.nav.split('?');
    const match = s ? cmdPage
      : p === '/' ? !cmdPage && (here === '/' || /^\/(t|mesa|jugador)\//.test(here))
      : p === '/comunidad' ? /^\/(comunidad|logros|porra|recompensas|cambios|prestamos|vs|momentos)(\/|$)/.test(here)
      : here.startsWith(p);
    if (match) a.setAttribute('aria-current', 'page');
  });
})();

// El aviso de «Deshacer» va directamente en <body> para quedar por encima de todo
MT.on(root => root.querySelectorAll('.undo-toast').forEach(t => { if (t.parentNode === document.body) return; document.querySelectorAll('body > .undo-toast').forEach(o => o.remove()); document.body.appendChild(t); }));

// Menús ⋯ (details.pmenu): se abren flotando sobre la página para que no los corte una tabla con scroll
(function () {
  function place(d) {
    const box = d.querySelector(':scope > div'); if (!box) return;
    const r = d.querySelector('summary').getBoundingClientRect();
    box.style.position = 'fixed'; box.style.right = 'auto';
    const w = box.offsetWidth, h = box.offsetHeight;
    let left = Math.min(r.right - w, window.innerWidth - w - 8); left = Math.max(8, left);
    let top = r.bottom + 4; if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4);
    box.style.left = left + 'px'; box.style.top = top + 'px';
  }
  document.addEventListener('toggle', e => {
    const d = e.target;
    if (!d.classList || !d.classList.contains('pmenu') || !d.open) return;
    document.querySelectorAll('details.pmenu[open]').forEach(o => { if (o !== d) o.open = false; });
    place(d);
  }, true);
  const closeAll = () => document.querySelectorAll('details.pmenu[open]').forEach(o => { o.open = false; });
  const replace = () => document.querySelectorAll('details.pmenu[open]').forEach(place);
  window.addEventListener('scroll', replace, { passive: true, capture: true });
  window.addEventListener('resize', replace);
  document.addEventListener('click', e => { if (!e.target.closest('details.pmenu')) closeAll(); });
})();

// Filtros en pastillas: en el móvil deja visible la opción elegida
if (window.matchMedia('(max-width: 860px)').matches) document.querySelectorAll('.content .chips a.on').forEach(a => { const c = a.parentElement; c.scrollLeft = a.offsetLeft - (c.clientWidth - a.offsetWidth) / 2; });

// Portada: si los carteles de «Se busca» no caben, pasan solos despacio (se paran al tocarlos o pasar el ratón por encima)
(function () {
  const row = document.querySelector('.cs-posters');
  if (!row || (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)) return;
  let hold = 0, dir = 1, last = 0, wait = 0;
  const stop = () => { hold = Date.now() + 4000; };
  ['pointerdown', 'pointerenter', 'touchstart', 'wheel', 'focusin'].forEach(ev => row.addEventListener(ev, stop, { passive: true }));
  row.addEventListener('pointerleave', () => { hold = Date.now() + 1500; });
  function tick(t) {
    const dt = last ? Math.min(64, t - last) : 16; last = t;
    const max = row.scrollWidth - row.clientWidth;
    if (max > 4 && Date.now() > hold && Date.now() > wait && !document.hidden) {
      row.scrollLeft += dir * dt * 0.03; // ~30 px por segundo
      if (dir > 0 && row.scrollLeft >= max - 1) { dir = -1; wait = Date.now() + 1800; }
      else if (dir < 0 && row.scrollLeft <= 1) { dir = 1; wait = Date.now() + 1800; }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
