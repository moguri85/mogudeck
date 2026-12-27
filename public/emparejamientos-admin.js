// Editor de mesas a mano: «nick vs nick» por fila, con añadir y quitar; se pasa al texto al publicar
(function () {
  'use strict';
  const ed = document.getElementById('emp-ed'), rows = document.getElementById('emp-rows'), ta = document.querySelector('textarea[name=pairs]');
  if (!ed || !ta) return;
  ed.hidden = false;
  const form = ta.closest('form');
  const parse = t => t.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => {
    l = l.replace(/^(?:mesa\s*)?\d{1,3}\s*[.:)]?\s+/i, '');
    const p = l.split(/\s+(?:vs\.?|contra|-|–|—|\/)\s+/i);
    return [p[0] || '', /^bye$/i.test(p[1] || '') ? '' : (p[1] || '')];
  });
  const sync = () => { ta.value = [...rows.children].map((li, i) => { const [a, b] = li.querySelectorAll('input'); return a.value.trim() ? `${i + 1}. ${a.value.trim()}${b.value.trim() ? ` vs ${b.value.trim()}` : ''}` : ''; }).filter(Boolean).join('\n'); };
  function row(a = '', b = '', focus = false) {
    const li = document.createElement('li');
    li.innerHTML = '<input placeholder="Nick" maxlength="60" autocomplete="off" aria-label="Jugador 1"><span>vs</span><input placeholder="Nick (vacío = BYE)" maxlength="60" autocomplete="off" aria-label="Jugador 2"><button type="button" aria-label="Quitar mesa">✕</button>';
    const [x, y] = li.querySelectorAll('input'); x.value = a; y.value = b;
    li.querySelector('button').onclick = () => { li.remove(); sync(); };
    // Enter en el segundo nick: mesa nueva
    y.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); if (li === rows.lastElementChild) row('', '', true); else li.nextElementSibling.querySelector('input').focus(); } });
    x.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); y.focus(); } });
    li.addEventListener('input', sync);
    rows.appendChild(li);
    if (focus) x.focus();
  }
  const load = () => { rows.innerHTML = ''; const p = parse(ta.value); (p.length ? p : [['', '']]).forEach(([a, b]) => row(a, b)); };
  load();
  document.getElementById('emp-add').onclick = () => row('', '', true);
  // Si se edita el texto, se rehacen las filas
  ta.addEventListener('change', load);
  form.addEventListener('submit', () => { if (!document.getElementById('emp-txt').open) sync(); });
}());
