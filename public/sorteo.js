// Pantalla del sorteo de sobres, al estilo de las ruletas de nombres: colores vivos, flecha a la derecha, se gira tocando la ruleta,
// «tic» al pasar cada nombre y ventana con el ganador y confeti. El ganador lo decide el servidor; aquí solo se anima.
(function () {
  const el = document.getElementById('rf');
  const id = el.dataset.id, staff = el.dataset.staff === '1', B = window.__BASE || '';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cap = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const COLORS = ['#3369e8', '#d50f25', '#eeb211', '#009925'];
  const TAU = Math.PI * 2;
  let v = null, seen = -1, rot = 0, spinning = false, wheelNow = [], modal = null, audio = null, lastTick = -1;
  const colorOf = (i, n) => COLORS[(n % COLORS.length === 1 && i === n - 1 ? i + 1 : i) % COLORS.length]; // que no queden dos iguales juntos al cerrar el círculo
  const textOn = c => (c === '#eeb211' ? '#111' : '#fff');

  // ---------- Dibujo ----------
  function draw(wheel, angle) {
    const c = el.querySelector('canvas'); if (!c) return;
    const dpr = window.devicePixelRatio || 1, size = c.clientWidth;
    if (c.width !== Math.round(size * dpr)) { c.width = Math.round(size * dpr); c.height = Math.round(size * dpr); }
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = size / 2, total = wheel.reduce((n, w) => n + w.t, 0) || 1;
    x.clearRect(0, 0, size, size);
    if (!wheel.length) { x.beginPath(); x.arc(r, r, r - 2, 0, TAU); x.fillStyle = '#e5e5e5'; x.fill(); return; }
    let a = angle;
    wheel.forEach((w, i) => {
      const sweep = (w.t / total) * TAU, col = colorOf(i, wheel.length);
      x.beginPath(); x.moveTo(r, r); x.arc(r, r, r - 2, a, a + sweep); x.closePath(); x.fillStyle = col; x.fill();
      if (sweep > 0.05) {
        x.save(); x.translate(r, r); x.rotate(a + sweep / 2); x.textAlign = 'right'; x.textBaseline = 'middle';
        const fs = Math.max(12, Math.min(r * 0.085, sweep * r * 0.5));
        x.font = `700 ${fs}px "Roboto Flex", Arial, sans-serif`; x.fillStyle = textOn(col);
        const name = w.n.length > 20 ? w.n.slice(0, 19) + '…' : w.n;
        x.fillText(name + (w.t > 1 ? ` ×${w.t}` : ''), r - r * 0.06, 0); x.restore();
      }
      a += sweep;
    });
    // Centro blanco
    x.beginPath(); x.arc(r, r, r * 0.16, 0, TAU); x.fillStyle = '#fff'; x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowBlur = 12; x.fill(); x.shadowBlur = 0;
    if (staff && !spinning && left() > 0) { x.fillStyle = '#333'; x.font = `700 ${Math.max(11, r * 0.05)}px "Roboto Flex", Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('Gira', r, r); }
  }
  // Índice del trozo que hay bajo la flecha (a la derecha)
  function underPointer(wheel, angle) {
    const total = wheel.reduce((n, w) => n + w.t, 0) || 1;
    let rel = ((-angle) % TAU + TAU) % TAU, acc = 0;
    for (let i = 0; i < wheel.length; i++) { acc += (wheel[i].t / total) * TAU; if (rel < acc) return i; }
    return wheel.length - 1;
  }
  function tick() {
    if (!audio) return;
    try { const o = audio.createOscillator(), g = audio.createGain(); o.type = 'square'; o.frequency.value = 1400; g.gain.setValueAtTime(0.06, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.04); o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + 0.05); } catch (e) { /* sin sonido */ }
  }
  function fanfare() {
    if (!audio) return;
    try { [523, 659, 784, 1046].forEach((f, i) => { const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.12; o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35); o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.4); }); } catch (e) { /* sin sonido */ }
  }
  // ---------- Giro ----------
  function targetFor(wheel, key) {
    const total = wheel.reduce((n, w) => n + w.t, 0); let acc = 0;
    for (const w of wheel) { const s = (w.t / total) * TAU; if (w.k === key) return -(acc + s * (0.15 + Math.random() * 0.7)); acc += s; }
    return 0;
  }
  function spinTo(d) {
    spinning = true; wheelNow = d.wheel; paint();
    const base = targetFor(d.wheel, d.k), from = rot;
    const end = base + TAU * Math.ceil((from + (7 + Math.random() * 2) * TAU - base) / TAU);
    const t0 = performance.now(), dur = 7000, ease = t => 1 - Math.pow(1 - t, 3.2);
    lastTick = underPointer(d.wheel, rot);
    const step = now => {
      const t = Math.min(1, (now - t0) / dur);
      rot = from + (end - from) * ease(t); draw(d.wheel, rot);
      const u = underPointer(d.wheel, rot); if (u !== lastTick) { lastTick = u; tick(); }
      if (t < 1) requestAnimationFrame(step);
      else { spinning = false; paint(); showWinner(d); }
    };
    requestAnimationFrame(step);
  }
  // ---------- Ventana del ganador con confeti ----------
  function showWinner(d) {
    const i = d.wheel.findIndex(w => w.k === d.k), col = colorOf(Math.max(0, i), d.wheel.length);
    fanfare();
    modal = document.createElement('div'); modal.className = 'rfm';
    modal.innerHTML = `<canvas class="rfm-conf"></canvas><div class="rfm-box"><div class="rfm-h" style="background:${col};color:${textOn(col)}">¡Tenemos ganador!</div>
      <div class="rfm-b"><small>${esc(cap(v.prize))} ${d.n}</small><b>${esc(d.name)}</b><p>${v.mode === 'remove' ? 'Sale de la ruleta.' : 'Se queda con 1 ticket y sigue en la ruleta.'}</p>
      <button class="rfm-ok">Cerrar</button></div></div>`;
    document.body.appendChild(modal);
    modal.querySelector('.rfm-ok').onclick = closeModal;
    modal.onclick = e => { if (e.target === modal) closeModal(); };
    confetti(modal.querySelector('.rfm-conf'));
    if (!staff) setTimeout(closeModal, 9000);
    paint();
  }
  function closeModal() { if (modal) { modal.remove(); modal = null; wheelNow = v.pool.length ? v.pool : wheelNow; draw(wheelNow, rot); paint(); } }
  function confetti(c) {
    const ctx = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
    const ps = Array.from({ length: 220 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * 0.5, vx: (Math.random() - 0.5) * 4, vy: 2 + Math.random() * 4,
      s: 6 + Math.random() * 8, r: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.3, col: [...COLORS, '#f47700'][Math.floor(Math.random() * 5)] }));
    const t0 = performance.now();
    const step = now => {
      if (!c.isConnected) return;
      ctx.clearRect(0, 0, c.width, c.height);
      for (const p of ps) { p.x += p.vx; p.y += p.vy; p.vy += 0.05; p.r += p.vr; ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.col; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore(); }
      if (now - t0 < 5000) requestAnimationFrame(step); else ctx.clearRect(0, 0, c.width, c.height);
    };
    requestAnimationFrame(step);
  }
  // ---------- Panel y datos ----------
  const left = () => (v ? v.packs - v.draws.length : 0);
  async function go() {
    if (!staff || spinning || modal || left() <= 0) return;
    if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audio = null; } }
    const b = el.querySelector('.rf-go'); if (b) b.disabled = true;
    try { const r = await fetch(`${B}/admin/sorteo/${id}/girar`, { method: 'POST', headers: { Accept: 'application/json' } }); if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error || 'No se pudo girar'); } }
    catch (e) { /* se reintenta al refrescar */ }
    load();
  }
  function paint() {
    const side = el.querySelector('.rf-side'); if (!side) return;
    const hide = spinning || modal, pool = hide ? wheelNow : v.pool, total = pool.reduce((n, p) => n + p.t, 0);
    side.innerHTML = `<div class="rf-card"><div class="rf-tabs"><b>Participantes ${pool.length}</b><span>Premios ${v.draws.length - (spinning ? 1 : 0)}/${v.packs}</span></div>
      ${staff && (left() > 0 || hide) ? `<button class="rf-go" ${hide ? 'disabled' : ''}>${spinning ? 'Girando…' : 'Girar la ruleta'}</button>` : left() <= 0 && !hide ? '<p class="rf-done">¡Sorteo terminado!</p>' : ''}
      <ol class="rf-entries">${pool.map(p => `<li><span>${esc(p.n)}</span><b>${p.t} ${p.t === 1 ? 'ticket' : 'tickets'}</b></li>`).join('')}</ol>
      <p class="rf-tot">${total} tickets en la ruleta · ${v.mode === 'remove' ? 'el que gana sale' : 'el que gana se queda con 1'}</p></div>
      ${v.draws.length ? `<div class="rf-card"><b>Ganadores</b><ol class="rf-results">${v.draws.slice().reverse().map(d => `<li><span>${esc(cap(v.prize))} ${d.n}</span><b>${spinning && d === v.draws[v.draws.length - 1] ? '…' : esc(d.name)}</b></li>`).join('')}</ol></div>` : ''}`;
    const b = side.querySelector('.rf-go'); if (b) b.onclick = go;
  }
  let asked = 0, got = 0;
  async function load() {
    const me = ++asked;
    try {
      const j = await (await fetch(`${B}/sorteo/${id}.json`, { cache: 'no-store' })).json();
      if (me < got) return; got = me;
      const first = !v; v = j;
      if (first) {
        el.innerHTML = `<header class="rf-h"><div><small>${esc(v.event)}</small><h1>Sorteo de ${esc(v.prize)}s</h1></div></header>
          <div class="rf-main"><div class="rf-wheel ${staff ? 'can' : ''}"><canvas></canvas><i class="rf-arrow"></i></div><aside class="rf-side"></aside></div>`;
        el.querySelector('.rf-wheel').onclick = go;
        seen = v.draws.length; wheelNow = v.pool; draw(wheelNow, rot); paint(); return;
      }
      if (v.draws.length > seen && !spinning && !modal) { seen = v.draws.length; spinTo(v.draws[v.draws.length - 1]); return; }
      if (v.draws.length < seen) seen = v.draws.length;
      if (!spinning && !modal) { wheelNow = v.pool; draw(wheelNow, rot); paint(); }
    } catch (e) { /* sin conexión: se reintenta */ }
  }
  load(); setInterval(load, 1500);
  window.addEventListener('resize', () => { if (v && !spinning) draw(wheelNow, rot); });
  document.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { if (modal) closeModal(); else go(); e.preventDefault(); } });
})();
