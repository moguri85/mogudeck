// Pantalla del sorteo de sobres, al estilo de las ruletas de nombres: colores vivos, flecha a la derecha, se gira tocando la ruleta.
// La ruleta gira despacio cuando espera; al girar coge impulso, la lengüeta salta en cada clavo con su «tic», el trozo ganador se ilumina
// y sale la ventana con el ganador y confeti. El ganador lo decide el servidor; aquí solo se anima.
(function () {
  const el = document.getElementById('rf');
  const id = el.dataset.id, staff = el.dataset.staff === '1', B = window.__BASE || '';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cap = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
  const COLORS = ['#3369e8', '#d50f25', '#eeb211', '#009925'];
  const TAU = Math.PI * 2;
  // Fuentes de la ruleta: las mismas que el resto de la pantalla (variables CSS)
  const fv = (k, d) => (getComputedStyle(document.body).getPropertyValue(k) || '').trim() || d;
  const FONT = fv('--rf-f', 'sans-serif'), DISP = fv('--rf-d', 'serif'), DW = fv('--rf-dw', '700');
  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let v = null, seen = -1, rot = -Math.PI / 2, wheelNow = [], modal = null, audio = null;
  let spin = null, glow = null, flap = 0, lastSeg = -1, lastT = performance.now();
  const colorOf = (i, n) => COLORS[(n % COLORS.length === 1 && i === n - 1 ? i + 1 : i) % COLORS.length]; // que no queden dos iguales juntos al cerrar el círculo
  const textOn = c => (c === '#eeb211' ? '#1d1d1d' : '#fff');
  const left = () => (v ? v.packs - v.draws.length : 0);
  const busy = () => !!(spin || glow || modal);

  // ---------- Dibujo ----------
  function fitText(x, text, maxW, maxH, weight) {
    let fs = maxH;
    x.font = `${weight} ${fs}px ${FONT}`;
    const w = x.measureText(text).width;
    if (w > maxW) fs = Math.max(9, fs * maxW / w);
    return fs;
  }
  function draw() {
    const c = el.querySelector('canvas'); if (!c) return;
    const wheel = wheelNow, dpr = window.devicePixelRatio || 1, size = c.clientWidth;
    if (!size) return;
    if (c.width !== Math.round(size * dpr)) { c.width = Math.round(size * dpr); c.height = Math.round(size * dpr); }
    const x = c.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = size / 2, R = r * 0.955, hub = r * 0.15, total = wheel.reduce((n, w) => n + w.t, 0) || 1;
    x.clearRect(0, 0, size, size);
    // Aro blanco
    x.beginPath(); x.arc(r, r, r - 1, 0, TAU); x.fillStyle = '#fff'; x.fill();
    if (!wheel.length) { x.beginPath(); x.arc(r, r, R, 0, TAU); x.fillStyle = '#ddd'; x.fill(); return; }
    const win = glow ? glow.i : -1, dim = glow ? Math.min(1, glow.t / 350) : 0;
    let a = rot;
    const segs = wheel.map((w, i) => { const s = { a, sweep: (w.t / total) * TAU, w, col: colorOf(i, wheel.length) }; a += s.sweep; return s; });
    segs.forEach((s, i) => {
      const pop = i === win ? R * 0.025 * dim : 0;
      x.beginPath(); x.moveTo(r, r); x.arc(r, r, R + pop, s.a, s.a + s.sweep); x.closePath(); x.fillStyle = s.col; x.fill();
    });
    // Relieve suave: más claro al centro, más oscuro al borde
    const g = x.createRadialGradient(r, r, hub, r, r, R);
    g.addColorStop(0, 'rgba(255,255,255,.16)'); g.addColorStop(.55, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(0,0,0,.14)');
    x.beginPath(); x.arc(r, r, R, 0, TAU); x.fillStyle = g; x.fill();
    // Separadores finos
    if (segs.length > 1) { x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = Math.max(1, r * 0.004); segs.forEach(s => { x.beginPath(); x.moveTo(r, r); x.lineTo(r + Math.cos(s.a) * R, r + Math.sin(s.a) * R); x.stroke(); }); }
    // Nombres
    segs.forEach(s => {
      if (s.sweep < 0.035) return;
      x.save(); x.translate(r, r); x.rotate(s.a + s.sweep / 2);
      const maxW = R * 0.93 - hub * 1.35, chord = Math.min(R * 0.5 * s.sweep * 1.15, r * 0.1);
      const name = s.w.n.length > 22 ? s.w.n.slice(0, 21) + '…' : s.w.n, extra = s.w.t > 1 ? `  ×${s.w.t}` : '';
      const fs = fitText(x, name + extra, maxW, chord, 700);
      x.textAlign = 'right'; x.textBaseline = 'middle'; x.fillStyle = textOn(s.col);
      if (textOn(s.col) === '#fff') { x.shadowColor = 'rgba(0,0,0,.28)'; x.shadowBlur = fs * 0.12; x.shadowOffsetY = fs * 0.05; }
      const xr = R * 0.93;
      if (extra) {
        x.font = `600 ${fs * 0.78}px ${FONT}`; const ew = x.measureText(extra).width; x.globalAlpha = 0.85; x.fillText(extra, xr, fs * 0.04); x.globalAlpha = 1;
        x.font = `700 ${fs}px ${FONT}`; x.fillText(name, xr - ew, 0);
      } else { x.font = `700 ${fs}px ${FONT}`; x.fillText(name, xr, 0); }
      x.restore();
    });
    // Oscurece los demás cuando sale el ganador
    if (win >= 0 && dim > 0) {
      segs.forEach((s, i) => { if (i === win) return; x.beginPath(); x.moveTo(r, r); x.arc(r, r, R, s.a, s.a + s.sweep); x.closePath(); x.fillStyle = `rgba(0,0,0,${0.5 * dim})`; x.fill(); });
      const s = segs[win], p = 0.5 + 0.5 * Math.sin(glow.t / 90);
      x.save(); x.beginPath(); x.moveTo(r, r); x.arc(r, r, R * 1.025, s.a, s.a + s.sweep); x.closePath(); x.lineWidth = r * 0.018; x.strokeStyle = `rgba(255,255,255,${0.6 + 0.4 * p})`; x.stroke(); x.restore();
    }
    // Clavos del borde
    if (segs.length <= 72) segs.forEach(s => {
      const px = r + Math.cos(s.a) * (R + (r - R) * 0.45), py = r + Math.sin(s.a) * (R + (r - R) * 0.45);
      x.beginPath(); x.arc(px, py, Math.max(2, r * 0.012), 0, TAU); x.fillStyle = '#c9c9c9'; x.fill();
    });
    // Centro
    const hg = x.createRadialGradient(r - hub * 0.3, r - hub * 0.3, hub * 0.1, r, r, hub);
    hg.addColorStop(0, '#fff'); hg.addColorStop(1, '#e6e6e6');
    x.save(); x.shadowColor = 'rgba(0,0,0,.3)'; x.shadowBlur = r * 0.05; x.shadowOffsetY = r * 0.01;
    x.beginPath(); x.arc(r, r, hub, 0, TAU); x.fillStyle = hg; x.fill(); x.restore();
    x.beginPath(); x.arc(r, r, hub * 0.86, 0, TAU); x.lineWidth = Math.max(1, r * 0.006); x.strokeStyle = 'rgba(244,119,0,.9)'; x.stroke();
    if (staff && !busy() && left() > 0) {
      const k = calm ? 1 : 1 + 0.06 * Math.sin(performance.now() / 260);
      x.save(); x.translate(r, r); x.scale(k, k); x.fillStyle = '#f47700'; x.font = `${DW} ${hub * 0.36}px ${DISP}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('GIRA', 0, hub * 0.03); x.restore();
    } else if (v) {
      const n = Math.max(0, left() + (spin || glow ? 1 : 0));
      x.fillStyle = '#333'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.font = `${DW} ${hub * 0.6}px ${DISP}`; x.fillText(String(n), r, r - hub * 0.12);
      x.font = `600 ${hub * 0.22}px ${FONT}`; x.fillStyle = '#888'; x.fillText(n === 1 ? 'QUEDA' : 'QUEDAN', r, r + hub * 0.42);
    }
  }
  // Trozo bajo la flecha (a la derecha, ángulo 0)
  function under(angle) {
    const w = wheelNow, total = w.reduce((n, e) => n + e.t, 0) || 1;
    let rel = ((-angle) % TAU + TAU) % TAU, acc = 0;
    for (let i = 0; i < w.length; i++) { acc += (w[i].t / total) * TAU; if (rel < acc) return i; }
    return w.length - 1;
  }

  // ---------- Sonido ----------
  function ensureAudio() { if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audio = null; } } if (audio && audio.state === 'suspended') audio.resume(); }
  function tick(speed) {
    if (!audio) return;
    try {
      const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain(), f = audio.createBiquadFilter();
      o.type = 'triangle'; o.frequency.setValueAtTime(1500 + Math.random() * 200, t); o.frequency.exponentialRampToValueAtTime(600, t + 0.03);
      f.type = 'highpass'; f.frequency.value = 500;
      g.gain.setValueAtTime(0.05 + 0.08 * Math.min(1, speed), t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      o.connect(f).connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.05);
    } catch (e) { /* sin sonido */ }
  }
  function fanfare() {
    if (!audio) return;
    try {
      const t0 = audio.currentTime;
      const note = (f, t, d, vol, type) => { const o = audio.createOscillator(), g = audio.createGain(); o.type = type || 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t0 + t); g.gain.exponentialRampToValueAtTime(vol, t0 + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t0 + t + d); o.connect(g).connect(audio.destination); o.start(t0 + t); o.stop(t0 + t + d + 0.05); };
      [523.25, 659.25, 783.99].forEach((f, i) => note(f, i * 0.11, 0.25, 0.12));
      [523.25, 659.25, 783.99, 1046.5].forEach(f => note(f, 0.36, 1.1, 0.07));
      note(1567.98, 0.36, 0.9, 0.025, 'sine');
    } catch (e) { /* sin sonido */ }
  }

  // ---------- Giro ----------
  function targetFor(key) {
    const w = wheelNow, total = w.reduce((n, e) => n + e.t, 0); let acc = 0;
    for (const e of w) { const s = (e.t / total) * TAU; if (e.k === key) return -(acc + s * (0.18 + Math.random() * 0.64)); acc += s; }
    return 0;
  }
  function startSpin(d) {
    wheelNow = d.wheel;
    const base = targetFor(d.k), from = rot, back = calm ? 0 : 0.22;
    const turns = calm ? 2 : 8 + Math.random() * 2;
    const end = base + TAU * Math.ceil((from - back + turns * TAU - base) / TAU);
    spin = { d, from, back, end, t: 0, wind: calm ? 0 : 450, dur: calm ? 2500 : 8200 };
    lastSeg = under(rot); paint();
  }
  // Coge impulso hacia atrás, sale disparada y frena poco a poco, con un último arrastre lento como una ruleta de verdad
  const easeOut = u => 1 - Math.pow(1 - u, 4.2);
  function stepSpin(dt) {
    const s = spin; s.t += dt;
    const prev = rot;
    if (s.t < s.wind) { const u = s.t / s.wind; rot = s.from - s.back * (0.5 - 0.5 * Math.cos(Math.PI * u)); }
    else { const u = Math.min(1, (s.t - s.wind) / s.dur); rot = s.from - s.back + (s.end - s.from + s.back) * easeOut(u); if (u >= 1) { rot = s.end; spin = null; land(s.d); } }
    const seg = under(rot);
    if (seg !== lastSeg) { lastSeg = seg; const sp = Math.abs(rot - prev) / Math.max(1, dt) * 60; flap = Math.min(28, 10 + sp * 40); tick(sp * 3); }
  }
  function land(d) { glow = { i: wheelNow.findIndex(w => w.k === d.k), t: 0, d }; paint(); }

  // ---------- Bucle de animación ----------
  function frame(now) {
    const dt = Math.min(64, now - lastT); lastT = now;
    if (spin) stepSpin(dt);
    else if (!glow && !modal && !calm && wheelNow.length) rot += dt * 0.00012; // gira muy despacio mientras espera
    if (glow) { glow.t += dt; if (glow.t > (calm ? 300 : 1300) && !modal) showWinner(glow.d); }
    flap *= Math.pow(0.86, dt / 16);
    const arrow = el.querySelector('.rf-arrow'); if (arrow) arrow.style.transform = `translateY(-50%) rotate(${-flap}deg)`;
    draw();
    requestAnimationFrame(frame);
  }

  // ---------- Ventana del ganador con confeti ----------
  function showWinner(d) {
    const i = Math.max(0, wheelNow.findIndex(w => w.k === d.k)), col = colorOf(i, wheelNow.length);
    fanfare();
    const letters = [...d.name].map((ch, n) => `<span style="animation-delay:${280 + n * 45}ms">${ch === ' ' ? '&nbsp;' : esc(ch)}</span>`).join('');
    modal = document.createElement('div'); modal.className = 'rfm';
    modal.innerHTML = `<canvas class="rfm-conf"></canvas><div class="rfm-box" role="dialog" aria-live="assertive" aria-label="Ganador: ${esc(d.name)}">
      <div class="rfm-h" style="background:${col};color:${textOn(col)}">¡Tenemos ganador!</div>
      <div class="rfm-b"><small>${esc(cap(v.prize))} ${d.n} de ${v.packs}</small><b class="rfm-name">${letters}</b>
      <p>${v.mode === 'remove' ? 'Sale de la ruleta.' : 'Se queda con 1 ticket y sigue en la ruleta.'}</p>
      <button class="rfm-ok">${left() > 0 ? 'Seguir' : 'Cerrar'}</button></div></div>`;
    document.body.appendChild(modal);
    modal.querySelector('.rfm-ok').onclick = closeModal;
    modal.onclick = e => { if (e.target === modal) closeModal(); };
    confetti(modal.querySelector('.rfm-conf'), col);
    if (!staff) modal._t = setTimeout(closeModal, 10000);
    paint();
  }
  function closeModal() {
    if (!modal) return;
    const m = modal; clearTimeout(m._t); m.classList.add('out'); modal = null; glow = null;
    setTimeout(() => m.remove(), 260);
    wheelNow = v.pool.length ? v.pool : wheelNow; paint(true);
  }
  function confetti(c, main) {
    const ctx = c.getContext('2d'), dpr = window.devicePixelRatio || 1, W = innerWidth, H = innerHeight;
    c.width = W * dpr; c.height = H * dpr; ctx.scale(dpr, dpr);
    const cols = [...COLORS, '#f47700', '#ffffff', main];
    const ps = [];
    const add = (x, y, ang, spd) => ps.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, s: 7 + Math.random() * 9, r: Math.random() * TAU, vr: (Math.random() - 0.5) * 0.35,
      tilt: Math.random() * TAU, vt: 0.08 + Math.random() * 0.12, shape: Math.random() < 0.6 ? 0 : Math.random() < 0.5 ? 1 : 2, col: cols[Math.floor(Math.random() * cols.length)] });
    const n = calm ? 40 : 150;
    for (let k = 0; k < n; k++) {
      add(-10, H * 0.9, -Math.PI / 2 + 0.35 + Math.random() * 0.5, 13 + Math.random() * 11);    // cañón izquierdo
      add(W + 10, H * 0.9, -Math.PI / 2 - 0.35 - Math.random() * 0.5, 13 + Math.random() * 11); // cañón derecho
    }
    let rain = calm ? 0 : 90;
    const t0 = performance.now();
    const step = now => {
      if (!c.isConnected) return;
      if (rain > 0 && now - t0 > 500) { for (let k = 0; k < 3 && rain > 0; k++, rain--) add(Math.random() * W, -20, Math.PI / 2, 1 + Math.random() * 2); }
      ctx.clearRect(0, 0, W, H);
      for (const p of ps) {
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.22; p.x += p.vx + Math.sin(p.tilt) * 0.6; p.y += p.vy; p.r += p.vr; p.tilt += p.vt;
        if (p.y > H + 40) continue;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.scale(1, Math.cos(p.tilt)); ctx.fillStyle = p.col;
        if (p.shape === 0) ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        else if (p.shape === 1) { ctx.beginPath(); ctx.arc(0, 0, p.s / 3, 0, TAU); ctx.fill(); }
        else { ctx.beginPath(); ctx.moveTo(-p.s * 0.7, 0); ctx.quadraticCurveTo(0, -p.s * 0.6, p.s * 0.7, 0); ctx.lineWidth = 2.5; ctx.strokeStyle = p.col; ctx.stroke(); }
        ctx.restore();
      }
      if (now - t0 < 7000) requestAnimationFrame(step); else ctx.clearRect(0, 0, W, H);
    };
    requestAnimationFrame(step);
  }

  // ---------- Panel y datos ----------
  async function go() {
    if (!staff || busy() || left() <= 0) return;
    ensureAudio();
    const b = el.querySelector('.rf-go'); if (b) b.disabled = true;
    try { const r = await fetch(`${B}/admin/sorteo/${id}/girar`, { method: 'POST', headers: { Accept: 'application/json' } }); if (!r.ok) { const j = await r.json().catch(() => ({})); alert(j.error || 'No se pudo girar'); } }
    catch (e) { /* se reintenta al refrescar */ }
    load();
  }
  function paint(fresh) {
    const side = el.querySelector('.rf-side'); if (!side) return;
    const hide = busy(), pool = hide ? wheelNow : v.pool, total = pool.reduce((n, p) => n + p.t, 0);
    const shown = v.draws.length - (spin || glow ? 1 : 0);
    const dots = el.querySelector('.rf-dots');
    if (dots) dots.innerHTML = Array.from({ length: v.packs }, (_, i) => `<i class="${i < shown ? 'on' : ''}${fresh && i === shown - 1 ? ' new' : ''}" title="${esc(cap(v.prize))} ${i + 1}"></i>`).join('');
    side.innerHTML = `<div class="rf-card"><div class="rf-tabs"><b>Participantes <em>${pool.length}</em></b><span>${shown} de ${v.packs} ${esc(v.prize)}s</span></div>
      ${staff && (left() > 0 || hide) ? `<button class="rf-go" ${hide ? 'disabled' : ''}>${spin ? 'Girando…' : hide ? '¡Ganador!' : 'Girar la ruleta'}</button>` : left() <= 0 && !hide ? '<p class="rf-done">¡Sorteo terminado!</p>' : ''}
      <ol class="rf-entries">${pool.map(p => `<li><span>${esc(p.n)}</span><b>${p.t} ${p.t === 1 ? 'ticket' : 'tickets'}</b></li>`).join('')}</ol>
      <p class="rf-tot">${total} ${total === 1 ? 'ticket' : 'tickets'} en la ruleta · ${v.mode === 'remove' ? 'el que gana sale' : 'el que gana se queda con 1'}</p></div>
      ${shown > 0 ? `<div class="rf-card"><b>Ganadores</b><ol class="rf-results">${v.draws.slice(0, shown).reverse().map((d, i) => `<li class="${fresh && i === 0 ? 'new' : ''}"><span>${esc(cap(v.prize))} ${d.n}</span><b>${esc(d.name)}</b></li>`).join('')}</ol></div>` : ''}`;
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
        el.innerHTML = `<header class="rf-h"><div><small>${esc(v.event)}</small><h1>Sorteo de ${esc(v.prize)}s</h1></div><div class="rf-dots" aria-label="Premios"></div></header>
          <div class="rf-main"><div class="rf-wheel ${staff ? 'can' : ''}"><canvas></canvas>
          <svg class="rf-arrow" viewBox="0 0 60 40" aria-hidden="true"><path d="M4 20 L50 4 Q58 2 58 10 L58 30 Q58 38 50 36 Z" fill="#f47700" stroke="#fff" stroke-width="3" stroke-linejoin="round"/><circle cx="48" cy="20" r="5" fill="#fff"/></svg></div>
          <aside class="rf-side"></aside></div>`;
        el.querySelector('.rf-wheel').onclick = go;
        seen = v.draws.length; wheelNow = v.pool; paint();
        requestAnimationFrame(t => { lastT = t; frame(t); });
        return;
      }
      if (v.draws.length > seen && !busy()) { seen = v.draws.length; startSpin(v.draws[v.draws.length - 1]); return; }
      if (v.draws.length < seen) seen = v.draws.length;
      if (!busy()) { wheelNow = v.pool; paint(); }
    } catch (e) { /* sin conexión: se reintenta */ }
  }
  load(); setInterval(load, 1500);
  document.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { if (modal) closeModal(); else go(); e.preventDefault(); } });
  document.addEventListener('pointerdown', ensureAudio, { once: true });
})();
