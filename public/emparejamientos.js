// Emparejamientos sueltos: lista de mesas, buscador por nombre (te marca tu mesa y la recuerda) y refresco cada 15 s
(function () {
  'use strict';
  const B = (document.querySelector('base') || {}).href ? '' : '';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  let st = window.__EMP || { tables: [] };
  let q = ''; try { q = localStorage.getItem('mt_emp_q') || ''; } catch (e) { /* sin almacenamiento */ }
  $('emp-q').value = q;
  const url = (location.pathname.replace(/\/+$/, '')) + '.json';
  function paint() {
    $('emp-t').textContent = st.title || 'Emparejamientos';
    $('emp-r').textContent = st.round ? `Ronda ${st.round}` : '';
    $('emp-note').textContent = st.note || '';
    const n = norm(q), t = st.tables || [];
    const hit = x => n.length >= 2 && (norm(x.a).includes(n) || norm(x.b).includes(n));
    const mine = t.filter(hit);
    $('emp-empty').hidden = t.length > 0;
    $('emp-me').hidden = !mine.length;
    $('emp-me').innerHTML = mine.slice(0, 3).map(x => {
      const me = norm(x.a).includes(n) ? x.a : x.b, rival = me === x.a ? x.b : x.a;
      return `<div class="emp-mine"><span class="emp-mn"><small>Mesa</small>${esc(x.n)}</span><div><b>${esc(me)}</b><span>${rival ? `contra <b>${esc(rival)}</b>` : '<b>BYE</b>: esta ronda no juegas'}</span></div></div>`;
    }).join('');
    $('emp-list').innerHTML = t.map(x => `<li class="${hit(x) ? 'me' : ''}${x.b ? '' : ' bye'}"><span class="emp-n">${esc(x.n)}</span><span class="emp-p">${esc(x.a)}</span><span class="emp-vs">${x.b ? 'vs' : ''}</span><span class="emp-p">${x.b ? esc(x.b) : '<i>BYE</i>'}</span></li>`).join('');
    $('emp-at').textContent = st.at ? `Actualizado a las ${new Date(st.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} · se actualiza solo` : '';
  }
  $('emp-q').addEventListener('input', e => { q = e.target.value; try { localStorage.setItem('mt_emp_q', q); } catch (x) { /* nada */ } paint(); });
  async function poll() {
    try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok) { const j = await r.json(); if (j.at !== st.at) { st = j; paint(); } } } catch (e) { /* sin red: se reintenta */ }
  }
  paint();
  setInterval(() => { if (!document.hidden) poll(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
}());
