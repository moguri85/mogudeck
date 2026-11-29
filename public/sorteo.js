// Pantalla del sorteo de sobres: ruleta con un trozo por jugador según sus tickets. Gira cuando hay una tirada nueva
(function () {
  const el = document.getElementById('rf');
  const id = el.dataset.id, staff = el.dataset.staff === '1', B = window.__BASE || '';
  const cap = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLORS = ['#f47700', '#1f1f1f', '#e8a33d', '#3a3a3a', '#c95f00', '#575757', '#ffb35c', '#2b2b2b'];
  let v = null, seen = -1, rot = 0, spinning = false, shown = null;
  const cv = () => el.querySelector('canvas');

  function draw(wheel, angle, hi) {
    const c = cv(); if (!c) return;
    const dpr = window.devicePixelRatio || 1, size = c.clientWidth;
    c.width = size * dpr; c.height = size * dpr;
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = size / 2, total = wheel.reduce((n, w) => n + w.t, 0) || 1;
    x.clearRect(0, 0, size, size);
    let a = angle - Math.PI / 2;
    wheel.forEach((w, i) => {
      const sweep = (w.t / total) * Math.PI * 2;
      x.beginPath(); x.moveTo(r, r); x.arc(r, r, r - 4, a, a + sweep); x.closePath();
      x.fillStyle = hi && hi === w.k ? '#ffffff' : COLORS[i % COLORS.length]; x.fill();
      x.strokeStyle = '#0d0d0d'; x.lineWidth = 2; x.stroke();
      if (sweep > 0.09) { // nombre a lo largo del trozo
        x.save(); x.translate(r, r); x.rotate(a + sweep / 2); x.textAlign = 'right'; x.textBaseline = 'middle';
        const fs = Math.max(11, Math.min(r * 0.075, sweep * r * 0.42));
        x.font = `600 ${fs}px "Roboto Flex", system-ui, sans-serif`;
        x.fillStyle = hi && hi === w.k ? '#000' : (i % 2 ? '#fff' : '#111');
        const name = w.n.length > 18 ? w.n.slice(0, 17) + '…' : w.n;
        x.fillText(`${name}${w.t > 1 ? ` ×${w.t}` : ''}`, r - 18, 0); x.restore();
      }
      a += sweep;
    });
    x.beginPath(); x.arc(r, r, r * 0.12, 0, Math.PI * 2); x.fillStyle = '#0d0d0d'; x.fill();
    x.lineWidth = 4; x.strokeStyle = '#f47700'; x.stroke();
  }
  // Ángulo para que el trozo del ganador quede bajo la flecha de arriba
  function targetFor(wheel, key) {
    const total = wheel.reduce((n, w) => n + w.t, 0); let acc = 0;
    for (const w of wheel) { const s = (w.t / total) * Math.PI * 2; if (w.k === key) { const mid = acc + s * (0.2 + Math.random() * 0.6); return -mid; } acc += s; }
    return 0;
  }
  function spinTo(d) {
    spinning = true;
    const wheel = d.wheel, base = targetFor(wheel, d.k);
    const turns = 6 + Math.floor(Math.random() * 3);
    const from = rot, TAU = Math.PI * 2;
    const end = base + TAU * Math.ceil((from + turns * TAU - base) / TAU); // varias vueltas y para en el ganador
    const t0 = performance.now(), dur = 6500;
    const ease = t => 1 - Math.pow(1 - t, 4);
    const step = now => {
      const t = Math.min(1, (now - t0) / dur);
      rot = from + (end - from) * ease(t); draw(wheel, rot);
      if (t < 1) requestAnimationFrame(step);
      else { spinning = false; shown = d; draw(wheel, rot, d.k); paint(); }
    };
    requestAnimationFrame(step);
  }
  function paint() {
    const left = v.packs - v.draws.length;
    const last = shown || v.draws[v.draws.length - 1];
    el.querySelector('.rf-side').innerHTML = `
      ${last ? `<div class="rf-win ${spinning ? '' : 'on'}"><small>${esc(cap(v.prize))} ${last.n}</small><b>${spinning ? '…' : esc(last.name)}</b></div>` : '<div class="rf-win"><small>¿A quién le tocará?</small><b>Preparados</b></div>'}
      <p class="rf-left">${left > 0 ? `Quedan <b>${left}</b> de ${v.packs}` : '¡Sorteo terminado!'}</p>
      ${staff && left > 0 ? `<button class="rf-go" ${spinning ? 'disabled' : ''}>Girar la ruleta</button>` : ''}
      <ol class="rf-list">${v.draws.slice().reverse().map(d => `<li><span>${esc(cap(v.prize))} ${d.n}</span><b>${esc(spinning && d === v.draws[v.draws.length - 1] ? '…' : d.name)}</b></li>`).join('')}</ol>`;
    const go = el.querySelector('.rf-go');
    if (go) go.onclick = async () => {
      go.disabled = true;
      try { const r = await fetch(`${B}/admin/sorteo/${id}/girar`, { method: 'POST', headers: { Accept: 'application/json' } }); if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error || 'No se pudo girar'); } }
      catch (e) { /* se reintenta al refrescar */ }
      load();
    };
  }
  async function load() {
    try {
      const j = await (await fetch(`${B}/sorteo/${id}.json`, { cache: 'no-store' })).json();
      const first = !v; v = j;
      if (first) {
        el.innerHTML = `<header class="rf-h"><small>${esc(v.event)}</small><h1>Sorteo de ${esc(v.prize)}s</h1></header><div class="rf-main"><div class="rf-wheel"><i class="rf-arrow"></i><canvas></canvas></div><aside class="rf-side"></aside></div>`;
        seen = v.draws.length; shown = v.draws[v.draws.length - 1] || null;
        draw(shown ? shown.wheel : v.pool, rot, shown && shown.k); paint(); return;
      }
      if (v.draws.length > seen && !spinning) { seen = v.draws.length; const d = v.draws[v.draws.length - 1]; paint(); spinTo(d); return; }
      if (v.draws.length < seen) { seen = v.draws.length; shown = v.draws[v.draws.length - 1] || null; }
      if (!spinning) { draw(shown && v.draws.length ? shown.wheel : v.pool, rot, shown && v.draws.length ? shown.k : null); paint(); }
    } catch (e) { /* sin conexión: se reintenta */ }
  }
  load(); setInterval(load, 1500);
  window.addEventListener('resize', () => { if (v && !spinning) draw(shown ? shown.wheel : v.pool, rot, shown && shown.k); });
})();
