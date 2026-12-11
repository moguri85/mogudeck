// Contador para Star Wars: Unlimited: daño en la base (sube hasta los PV de la base), Iniciativa, la Fuerza, acciones
// épicas (líder y base), rondas y el mejor de 3. También Twin Suns (3 o 4 jugadores, dos líderes, contadores de
// Iniciativa, Disparo y Plan, curar 5 al destruir una base y última ronda). Todo se guarda en este aparato.
(function () {
  const root = document.getElementById('swu');
  if (!root) return;
  const { esc, store } = window.UI;
  store.set('mt_counter_game', 'swu'); // al pulsar «Vidas» se abrirá este
  const KEY = 'mt_swu', CFG = 'mt_swu_cfg';
  const ASPECT = { blue: 'Vigilancia', green: 'Mando', red: 'Agresión', yellow: 'Astucia' };
  // Ficha de la Fuerza (glifo sacado del STL de la ficha de Gamegenic)
  const FORCE_SVG = '<svg viewBox="-12.9 -10.8 25.8 21.5" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M6.4 0.0L6.5 -0.7L6.9 -1.3L7.4 -1.7L8.1 -1.9L8.8 -1.8L9.1 -1.7L9.6 -1.3L10 -0.7L10.1 -0.0L10 0.7L9.6 1.3L9.1 1.7L8.4 1.9L7.8 1.8L7.4 1.7L6.9 1.3L6.5 0.7ZM-4.3 0.5L-4.3 -0.0L-4.2 -1.0L-3.9 -2.0L-3.3 -2.8L-2.6 -3.5L-1.7 -4.0L-1.2 -4.2L-0.2 -4.3L-0.2 4.3L-0.7 4.3L-1.7 4.0L-2.6 3.5L-2.9 3.2L-3.6 2.4L-3.9 2.0L-4.1 1.5ZM-12.6 0.0L-12.4 -1.0L-12.3 -1.5L-11.8 -2.3L-11.1 -3.1L-10.3 -3.6L-9.8 -3.8L-8.8 -4.0L-7.8 -3.9L-7.5 -4.5L-9.9 -7.3L-7.5 -6.3L-10.4 -10.5L-5.1 -7.1L-3.9 -7.8L-2.5 -8.4L-1.1 -8.7L-0.4 -8.7L1.1 -8.7L2.5 -8.4L3.9 -7.8L5.1 -7.1L10.4 -10.5L7.5 -6.3L9.9 -7.3L7.2 -4.2L8.2 -4.4L9.2 -4.3L9.7 -4.1L10.6 -3.7L11 -3.4L11.7 -2.6L12.3 -1.7L12.6 -0.8L12.6 0.3L12.4 1.3L12 2.2L11.4 3.0L10.6 3.7L9.7 4.1L8.7 4.3L8.2 4.4L7.2 4.2L9.9 7.3L7.5 6.3L10.4 10.5L5.1 7.1L3.9 7.8L2.5 8.4L1.1 8.7L0.4 8.7L-1.1 8.7L-2.5 8.4L-3.9 7.8L-5.1 7.1L-10.4 10.5L-7.5 6.3L-9.9 7.3L-7.5 4.5L-7.8 3.9L-8.8 4.0L-9.8 3.8L-10.7 3.4L-11.1 3.1L-11.8 2.3L-12.1 1.9L-12.4 1.0ZM-6.3 1.4L-5.9 2.6L-5.3 3.7L-4.5 4.6L-4 5.0L-3 5.7L-1.8 6.1L-0.6 6.4L0.6 6.4L1.8 6.2L3 5.7L3.5 5.4L4.5 4.6L4.9 4.2L5.6 3.1L5.9 2.6L6.6 3.1L7.1 3.3L8 3.5L8.9 3.5L9.8 3.2L10.2 3.0L10.9 2.4L11.4 1.6L11.7 0.7L11.8 -0.2L11.6 -1.2L11.2 -2.0L10.6 -2.7L9.8 -3.2L8.9 -3.5L8 -3.5L7.1 -3.3L6.6 -3.1L5.9 -2.6L5.3 -3.7L4.9 -4.2L4 -5.0L3.5 -5.4L2.4 -5.9L1.8 -6.2L0.6 -6.4L-0.6 -6.4L-1.8 -6.1L-2.4 -5.9L-3.5 -5.4L-4 -5.0L-4.9 -4.1L-5.6 -3.1L-5.9 -2.6L-6.3 -1.4L-6.8 -2.0L-7.1 -2.3L-7.9 -2.6L-8.7 -2.7L-9.1 -2.7L-9.9 -2.4L-10.3 -2.2L-10.8 -1.6L-11.2 -0.8L-11.3 -0.0L-11.3 0.4L-11.2 0.8L-10.8 1.6L-10.3 2.2L-9.5 2.6L-9.1 2.7L-8.7 2.7L-7.9 2.6L-7.1 2.3L-6.5 1.7Z"/></svg>';
  const TOKENS = { init: 'Iniciativa', blast: 'Disparo', plan: 'Plan' };
  const B = window.__BASE || '';
  let BASES = [];
  const bLabel = b => `${b.name}${b.sub ? ` (${b.sub})` : ''}`;
  const nrm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const baseByName = v => { const k = nrm(v); return k ? BASES.find(b => nrm(bLabel(b)) === k) || BASES.find(b => nrm(b.name) === k) || null : null; };
  // Lista de bases (se vuelve a pedir al escribir si la primera vez no llegó)
  let basesAt = 0;
  const loadBases = () => { if (BASES.length || Date.now() - basesAt < 5000) return; basesAt = Date.now(); fetch(`${B}/api/swu/bases`).then(r => (r.ok ? r.json() : [])).then(l => { if (Array.isArray(l) && l.length) BASES = l; }).catch(() => {}); };
  loadBases();
  // Líderes: solo para saber si su despliegue es acción épica (una vez) o se puede repetir (Admiral Trench, Poe Dameron…)
  let LEADERS = [], leadAt = 0;
  const loadLeaders = () => { if (LEADERS.length || Date.now() - leadAt < 5000) return; leadAt = Date.now(); fetch(`${B}/api/swu/leaders`).then(r => (r.ok ? r.json() : [])).then(l => { if (Array.isArray(l) && l.length) LEADERS = l; }).catch(() => {}); };
  loadLeaders();
  const leaderByName = v => { const k = nrm(v); return k ? LEADERS.find(b => nrm(bLabel(b)) === k) || LEADERS.find(b => nrm(b.name) === k) || null : null; };
  // Sugerencias al escribir: por nombre, planeta, colección o aspecto («rojo», «agresión»)
  const ASPW = { blue: 'azul vigilancia', green: 'verde mando', red: 'rojo agresion', yellow: 'amarillo astucia' };
  // Distancia de edición (para aceptar fallos al escribir: «scariff», «secutiry», «jeda»…)
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 2) return 9;
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // Cuánto se parece una palabra escrita a una de la base: 3 si la contiene, 2 si empieza igual con una letra mal, 1 si tiene 1-2 fallos
  function wordScore(x, words, all) {
    if (all.includes(x)) return 3;
    if (x.length < 3) return 0;
    const tol = x.length >= 7 ? 2 : 1;
    let best = 0;
    for (const t of words) {
      if (lev(x, t.slice(0, x.length)) <= tol) best = Math.max(best, 2);
      else if (lev(x, t) <= tol) best = Math.max(best, 1);
    }
    return best;
  }
  function suggest(q, LIST = BASES) {
    const w = nrm(q).split(' ').filter(Boolean); if (!w.length) return [];
    const scored = [];
    for (const b of LIST) {
      const all = nrm(`${b.name} ${b.sub || ''} ${b.set} ${b.setName || ''} ${ASPW[b.asp] || ''} ${b.hp || ''}`), words = all.split(' ');
      let s = 0, ok = true;
      const nAll = nrm(b.name), nWords = nAll.split(' ');
      for (const x of w) { const v = wordScore(x, words, all); if (!v) { ok = false; break; } s += v + (wordScore(x, nWords, nAll) ? 1 : 0); } // el nombre cuenta más que el planeta
      if (ok) scored.push([b, s + (nrm(b.name).startsWith(w[0]) ? 1 : 0)]);
    }
    return scored.sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name)).slice(0, 8).map(x => x[0]);
  }
  let st = null, undo = [], sheet = null, menu = false, wake = null;
  const bubbles = {};
  try { st = JSON.parse(store.get(KEY) || 'null'); } catch (e) { st = null; }
  // Una partida guardada rota o de una versión vieja no puede dejar la pantalla en blanco: se descarta
  if (!(st && typeof st === 'object' && Array.isArray(st.players) && st.players.length >= 2 && st.players.every(p => p && p.id != null && typeof p.hp === 'number'))) st = null;

  const TS = () => st && st.mode === 'ts';
  const alive = () => st.players.filter(p => !p.out);
  const byId = id => st.players.find(p => p.id === Number(id));
  const left = p => Math.max(0, p.hp - p.dmg);
  const save = () => store.set(KEY, st ? JSON.stringify(st) : null);
  // Deshacer: se guarda una copia antes de cada cambio (los toques seguidos en el mismo jugador cuentan como uno)
  function snap(group) {
    const now = Date.now();
    if (group && undo.length && undo[undo.length - 1].group === group && now - undo[undo.length - 1].at < 1500) { undo[undo.length - 1].at = now; return; }
    undo.push({ s: JSON.stringify(st), group: group || null, at: now }); if (undo.length > 80) undo.shift();
  }
  function doUndo() { const u = undo.pop(); if (!u) return; st = JSON.parse(u.s); sheet = null; save(); render(); }
  const buzz = ms => { if (navigator.vibrate) navigator.vibrate(ms); };

  // ---------- Preparar ----------
  function cfg() {
    let c = {}; try { c = JSON.parse(store.get(CFG) || '{}') || {}; } catch (e) { c = {}; }
    return { mode: c.mode === 'ts' ? 'ts' : 'premier', n: [3, 4].includes(c.n) ? c.n : 4, bo3: c.bo3 !== false, names: c.names || [], hp: c.hp || [], asp: c.asp || [], base: c.base || [], lead: c.lead || [] };
  }
  function setupView() {
    const c = cfg();
    const row = i => `<div class="sw-sp" data-i="${i}">
      <input name="p${i}" value="${esc(c.names[i] || '')}" placeholder="Jugador ${i + 1}" maxlength="22" aria-label="Nombre del jugador ${i + 1}">
      ${[0, 1].map(k => `<div class="sw-bwrap ${k ? 'sw-tsonly' : ''}"><input name="l${i}_${k}" value="${esc(((c.lead || [])[i] || [])[k] || '')}" placeholder="${k ? 'Segundo líder' : 'Líder'} (opcional)" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="${k ? 'Segundo líder' : 'Líder'} del jugador ${i + 1}" aria-autocomplete="list" data-leader="${i}_${k}"><div class="sw-sug" data-sug="l${i}_${k}" role="listbox" hidden></div></div>`).join('')}
      <div class="sw-bwrap"><input name="b${i}" value="${esc((c.base || [])[i] || '')}" placeholder="Base: escribe su nombre o planeta" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Base del jugador ${i + 1}" aria-autocomplete="list" data-base="${i}"><div class="sw-sug" data-sug="${i}" role="listbox" hidden></div></div>
      <div class="sw-asp" role="radiogroup" aria-label="Aspecto de la base">${Object.entries(ASPECT).map(([k, l]) => `<label class="${k}" title="${l}"><input type="radio" name="a${i}" value="${k}" ${(c.asp[i] || ['blue', 'red', 'green', 'yellow'][i]) === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <label class="sw-hp">PV de la base<select name="h${i}">${[35, 34, 33, 32, 31, 30, 29, 28, 27, 26, 25, 24, 23, 22, 21, 20].map(v => `<option ${(c.hp[i] || 30) === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>`;
    return `<div class="lf-pick lf-setup sw-setup"><nav class="lf-game" aria-label="Juego"><a href="vidas" onclick="try{localStorage.setItem('mt_counter_game','mtg')}catch(e){}">Magic</a><a href="swu" class="on" aria-current="page">Star Wars: Unlimited</a></nav><h1>Contador de Star Wars: Unlimited</h1>
      <p>Daño de cada base, Iniciativa, la Fuerza, acciones épicas y rondas. Se guarda solo en este aparato.</p>
      <form data-setup class="${c.mode === 'ts' ? 'ts' : ''}">
        <fieldset class="lf-seg"><legend>Formato</legend><label><input type="radio" name="mode" value="premier" ${c.mode !== 'ts' ? 'checked' : ''}><b>1 contra 1</b></label><label><input type="radio" name="mode" value="ts" ${c.mode === 'ts' ? 'checked' : ''}><b>Twin Suns</b></label></fieldset>
        <fieldset class="lf-seg sw-tsonly"><legend>Jugadores</legend>${[3, 4].map(n => `<label><input type="radio" name="n" value="${n}" ${c.n === n ? 'checked' : ''}><b>${n}</b></label>`).join('')}</fieldset>
        <div class="sw-names">${[0, 1, 2, 3].map(row).join('')}</div>
        <label class="lf-chk sw-pronly"><input type="checkbox" name="bo3" ${c.bo3 ? 'checked' : ''}><span>Al mejor de 3 partidas (como en los torneos)</span></label>
        <p class="lf-note sw-tsonly">Twin Suns: dos líderes cada uno. Cada ronda se coge un contador (Iniciativa, Disparo o Plan). Al destruir una base te curas 5 y empieza la última ronda: gana quien acabe con más PV.</p>
        <button class="jbtn big">Empezar</button>
      </form>
</div>`;
  }
  function bindSetup() {
    const f = root.querySelector('[data-setup]');
    const show = () => { const ts = f.mode.value === 'ts', n = ts ? Number((f.querySelector('input[name=n]:checked') || {}).value || 4) : 2; f.classList.toggle('ts', ts); f.querySelectorAll('.sw-sp').forEach(d => { d.hidden = Number(d.dataset.i) >= n; }); };
    f.querySelectorAll('input[name=mode], input[name=n]').forEach(r => { r.onchange = show; }); show();
    // Al elegir la base se ponen solos sus PV y su aspecto
    const apply = (i, b) => { f['h' + i].value = String(b.hp); if (b.asp) { const r = f.querySelector(`input[name=a${i}][value=${b.asp}]`); if (r) r.checked = true; } };
    f.querySelectorAll('[data-base], [data-leader]').forEach(inp => {
      const isL = 'leader' in inp.dataset, i = isL ? inp.dataset.leader : inp.dataset.base, box = f.querySelector(`[data-sug="${isL ? 'l' : ''}${i}"]`);
      const find = isL ? leaderByName : baseByName, load = isL ? loadLeaders : loadBases;
      let list = [];
      const draw = () => {
        list = suggest(inp.value, isL ? LEADERS : BASES); const exact = find(inp.value);
        box.hidden = !list.length || (exact && list.length === 1 && list[0] === exact);
        box.innerHTML = list.map((b, k) => `<button type="button" role="option" data-k="${k}">${b.img || b.art ? `<img src="${esc(b.img ? B + b.img : b.art)}" alt="" loading="lazy">` : ''}<i class="${b.asp || 'none'}"></i><span><b>${esc(b.name)}</b><small>${b.sub ? `${esc(b.sub)} · ` : ''}${isL ? (b.rep ? 'despliegue repetible · ' : '') : `${b.hp} PV${b.epic ? ' · acción épica' : ''} · `}${esc(b.setName || b.set)}</small></span></button>`).join('');
      };
      const pickB = b => { inp.value = bLabel(b); if (!isL) apply(i, b); box.hidden = true; };
      inp.oninput = () => { load(); draw(); const b = find(inp.value); if (b && !isL) apply(i, b); };
      inp.onfocus = () => { if (inp.value && !find(inp.value)) draw(); };
      // Enter elige la primera sugerencia (o la que ya coincide) y no envía el formulario
      inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const b = !box.hidden && list.length ? list[0] : find(inp.value); if (b) pickB(b); inp.blur(); } if (e.key === 'Escape') box.hidden = true; };
      inp.onblur = () => setTimeout(() => { box.hidden = true; }, 150);
      box.onpointerdown = e => e.preventDefault(); // que no se pierda el foco antes de elegir
      box.onclick = e => { const btn = e.target.closest('[data-k]'); if (btn) pickB(list[Number(btn.dataset.k)]); };
    });
    f.onsubmit = e => {
      e.preventDefault();
      const fd = new FormData(f), mode = fd.get('mode') === 'ts' ? 'ts' : 'premier', n = mode === 'ts' ? Number(fd.get('n')) || 4 : 2;
      const names = [0, 1, 2, 3].map(i => String(fd.get('p' + i) || '').trim()), hp = [0, 1, 2, 3].map(i => Number(fd.get('h' + i)) || 30), asp = [0, 1, 2, 3].map(i => String(fd.get('a' + i) || 'blue'));
      const base = [0, 1, 2, 3].map(i => String(fd.get('b' + i) || '').trim().slice(0, 60)), bobj = base.map(baseByName);
      const lead = [0, 1, 2, 3].map(i => [0, 1].map(k => String(fd.get(`l${i}_${k}`) || '').trim().slice(0, 60)));
      // Cada líder: nombre (si se ha puesto) y si su despliegue se puede repetir
      const leadersOf = i => (mode === 'ts' ? [0, 1] : [0]).map(k => { const t = lead[i][k], l = leaderByName(t); return { name: l ? l.name : t || null, rep: !!(l && l.rep) }; });
      store.set(CFG, JSON.stringify({ mode, n: mode === 'ts' ? n : cfg().n, bo3: !!fd.get('bo3'), names, hp, asp, base, lead }));
      st = { mode, bo3: mode === 'premier' && !!fd.get('bo3'), round: 1, game: 1, score: {}, init: null, tokens: { init: null, blast: null, plan: null }, final: false, done: null, startedAt: Date.now(),
        players: Array.from({ length: n }, (_, i) => ({ id: i + 1, name: names[i] || `Jugador ${i + 1}`, hp: hp[i], asp: asp[i], dmg: 0, force: false, lead: mode === 'ts' ? [false, false] : [false], epic: false, out: false, tok: {},
          leaders: leadersOf(i), base: bobj[i] ? bobj[i].name : base[i] || null, art: bobj[i] ? (bobj[i].img ? B + bobj[i].img : bobj[i].art || null) : null, baseEpic: bobj[i] ? bobj[i].epic : true })) };
      undo = []; save(); askFirst(); render(); keepAwake();
    };
  }
  // ¿Quién empieza con la Iniciativa? (en la 2ª y 3ª partida elige quien ha perdido la anterior)
  function askFirst(loser) { sheet = { kind: 'first', loser: loser || null }; }
  // ¿Está en la fila de arriba (panel girado)? Para girar hacia él lo que tiene que leer
  const isTop = p => { const n = st.players.length, i = st.players.indexOf(p); return n === 2 || n === 3 ? i === 0 : i < 2; };
  // Sorteo con animación: se van iluminando los paneles y se para en quien gana
  let raffling = false;
  function runRaffle() {
    if (raffling) return;
    const ps = alive(), win = ps[Math.floor(Math.random() * ps.length)], steps = ps.length * 4 + ps.indexOf(win);
    sheet = null; raffling = true; render();
    let i = 0;
    const tick = () => {
      root.querySelectorAll('.sw-p.raffle').forEach(e => e.classList.remove('raffle'));
      const el = root.querySelector(`.sw-p[data-pid="${ps[i % ps.length].id}"]`); if (el) el.classList.add('raffle');
      if (i >= steps) {
        buzz([30, 40, 60]);
        setTimeout(() => { raffling = false; sheet = { kind: 'first', loser: win.id, won: true }; render(); const w = root.querySelector(`.sw-p[data-pid="${win.id}"]`); if (w) w.classList.add('won'); }, 650);
        return;
      }
      i++; setTimeout(tick, 70 + Math.pow(i / steps, 3) * 380);
    };
    tick();
  }

  // ---------- Partida ----------
  function bump(pid, d) {
    const p = byId(pid); if (!p || p.out || st.done) return;
    snap('d' + pid);
    p.dmg = Math.max(0, Math.min(p.hp, p.dmg + d));
    const b = bubbles[pid] = bubbles[pid] || { v: 0, t: null }; b.v += d; clearTimeout(b.t); b.t = setTimeout(() => { delete bubbles[pid]; render(); }, 1400);
    buzz(6); check(p); save(); render();
  }
  // Base destruida
  function check(p) {
    if (p.out || p.dmg < p.hp || sheet) return;
    stop(false); // si estaba manteniendo pulsado, que no siga sumando
    if (TS()) { sheet = { kind: 'ko', pid: p.id }; return; }
    const w = st.players.find(q => q.id !== p.id);
    sheet = { kind: 'win', w: w.id, l: p.id };
  }
  function winGame(wid, lid) {
    snap();
    st.score[wid] = (st.score[wid] || 0) + 1;
    const need = st.bo3 ? 2 : 1;
    if (st.score[wid] >= need) { st.done = { winner: wid, at: Date.now() }; sheet = { kind: 'match' }; save(); render(); return; }
    st.game += 1; st.round = 1; st.init = null;
    for (const p of st.players) Object.assign(p, { dmg: 0, force: false, lead: p.lead.map(() => false), epic: false, tok: {} });
    askFirst(lid); save(); render();
  }
  function koTs(pid, by) {
    snap();
    const p = byId(pid); p.out = true; p.by = by ? Number(by) : null; p.outRound = st.round;
    if (p.by) { const k = byId(p.by); k.dmg = Math.max(0, k.dmg - 5); }
    for (const [k, v] of Object.entries(st.tokens)) if (v === p.id) st.tokens[k] = k === 'init' ? st.tokens[k] : null;
    if (!st.final) st.final = true;
    if (alive().length <= 1) finishTs();
    sheet = st.done ? { kind: 'results' } : null;
    // Si han caído varias bases a la vez (el Disparo), se pregunta por la siguiente
    if (!st.done) { const next = alive().find(q => q.dmg >= q.hp); if (next) check(next); }
    save(); render();
  }
  function finishTs() { st.done = { at: Date.now(), ts: true }; }
  // Ranking de Twin Suns: más PV restantes; los eliminados, detrás (los últimos en caer, antes)
  const ranking = () => st.players.slice().sort((a, b) => (a.out - b.out) || (a.out ? (b.outRound || 0) - (a.outRound || 0) : left(b) - left(a)));
  function newRound() {
    snap();
    if (TS() && st.final) { finishTs(); sheet = { kind: 'results' }; save(); render(); return; }
    st.round += 1;
    if (TS()) { st.tokens.blast = null; st.tokens.plan = null; }
    menu = false; save(); render();
  }
  function claim(tok, pid) {
    snap(); const p = byId(pid);
    if (sheet && sheet.kind === 'claim') sheet = null; // antes de dañar: si no, una base destruida por el Disparo no se detectaba
    st.tokens[tok] = p.id;
    if (tok === 'init') st.init = p.id;
    if (tok === 'blast') for (const q of alive()) if (q.id !== p.id) { q.dmg = Math.min(q.hp, q.dmg + 1); check(q); }
    buzz(12); save(); render();
  }

  // ---------- Pintar ----------
  function panel(p, rot) {
    const b = bubbles[p.id], pct = Math.min(100, Math.round(p.dmg * 100 / p.hp)), danger = left(p) <= 5;
    const toks = Object.entries(TS() ? st.tokens : { init: st.init }).filter(([, v]) => v === p.id).map(([k]) => `<span class="sw-tok ${k}">${TOKENS[k]}</span>`).join('');
    // Barra de estado: carta derecha = disponible; carta girada (agotada) = ya usada
    const cell = (attr, cls, label, state, title, pressed) => `<button class="sw-s ${cls}" ${attr} aria-pressed="${pressed}" title="${title}"><i aria-hidden="true"></i><b>${label}</b>${state ? `<small>${state}</small>` : ''}</button>`;
    return `<section class="sw-p ${p.asp} ${rot ? 'rot' : ''} ${p.out ? 'out' : ''} ${danger && !p.out ? 'danger' : ''} ${p.art ? 'art' : ''}" data-pid="${p.id}" ${p.art ? `style="--art:url('${String(p.art).replace(/'/g, '%27')}')"` : ''}><div class="sw-in">
      ${p.out ? '' : `<button class="sw-force ${p.force ? 'on' : ''}" data-force="${p.id}" aria-pressed="${p.force}" aria-label="${p.force ? `${esc(p.name)} tiene la Fuerza` : `${esc(p.name)} no tiene la Fuerza`}">${FORCE_SVG}<small>Fuerza</small></button>`}
      <header><b>${esc(p.name)}</b>${p.base ? `<small class="sw-bn">${esc(p.base)}</small>` : ''}${toks}${st.bo3 ? `<span class="sw-wins">${'●'.repeat(st.score[p.id] || 0)}${'○'.repeat(Math.max(0, 2 - (st.score[p.id] || 0)))}</span>` : ''}</header>
      ${p.out ? `<div class="sw-outm"><b>Base destruida</b>${p.by ? `<span>por ${esc(byId(p.by).name)}</span>` : ''}</div>`
      : `<div class="sw-dmg"><button class="sz minus" data-z="${p.id}" data-d="-1" aria-label="Quitar 1 de daño a ${esc(p.name)}"><span>−</span></button>
        <div class="sw-num"><b aria-live="polite">${p.dmg}</b><small>de daño · quedan ${left(p)} PV</small>${b ? `<em class="${b.v > 0 ? 'up' : 'down'}">${b.v > 0 ? '+' : ''}${b.v}</em>` : ''}</div>
        <button class="sz plus" data-z="${p.id}" data-d="1" aria-label="Sumar 1 de daño a ${esc(p.name)}"><span>+</span></button></div>
      <div class="sw-bar" aria-hidden="true"><i style="width:${pct}%"></i></div>
      <footer class="sw-st">${p.lead.map((on, k) => {
        const L = (p.leaders || [])[k] || {}, two = p.lead.length > 1, who = L.name ? `${L.name}: ` : '';
        const label = two ? `<span class="w">Despliegue ${k + 1}</span><span class="n">Líder ${k + 1}</span>` : '<span class="w">Despliegue líder</span><span class="n">Despliegue</span>';
        // Despliegue repetible (no es acción épica): solo dice dónde está el líder, nunca queda «usado»
        if (L.rep) return cell(`data-lead="${p.id}" data-k="${k}"`, `rep ${on ? 'dep' : ''}`, label, '', on ? `${who}desplegado (se puede volver a desplegar)` : `${who}en la base (se puede desplegar más de una vez)`, on);
        return cell(`data-lead="${p.id}" data-k="${k}"`, on ? 'used' : 'ok', label, on ? 'gastado' : 'listo', on ? `${who}líder desplegado: acción épica gastada ` : `${who}toca al desplegar el líder (acción épica, una vez por partida)`, on);
      }).join('')}${p.baseEpic === false ? '' : cell(`data-epic="${p.id}"`, p.epic ? 'used' : 'ok', 'Épica<span class="w"> base</span>', p.epic ? 'gastada' : 'lista', p.epic ? 'Acción épica de la base gastada' : 'Toca al usar la acción épica de la base (una vez por partida)', p.epic)}</footer>`}
    </div></section>`;
  }
  function midView() {
    const pi = st.init ? byId(st.init) : null;
    const tray = TS() ? Object.keys(TOKENS).map(k => { const h = st.tokens[k] ? byId(st.tokens[k]) : null; return `<button class="sw-ctok ${k} ${h ? 'taken' : ''}" data-claim="${k}">${TOKENS[k]}${h ? `<small>${esc(h.name)}</small>` : '<small>libre</small>'}</button>`; }).join('')
      : `<button class="sw-ctok init ${pi ? 'taken' : ''}" data-claim="init">Iniciativa<small>${pi ? esc(pi.name) : 'nadie'}</small></button>`;
    const u = `<button class="sw-ic" data-undo ${undo.length ? '' : 'disabled'} aria-label="Deshacer">↶</button>`, m = `<button class="sw-ic" data-menu aria-label="Opciones" aria-expanded="${menu}">☰</button>`;
    const r = `<button class="sw-round" data-round>${st.final ? 'Última ronda' : `Ronda ${st.round}`}<small>${TS() ? (st.final ? 'acabar' : 'nueva ronda') : st.bo3 ? `Partida ${st.game}` : 'siguiente'}</small></button>`;
    // Twin Suns: los tres contadores en su propia fila, debajo de deshacer · ronda · opciones
    return TS() ? `<div class="sw-mid ts"><div class="sw-mrow">${u}${r}${m}</div><div class="sw-tray">${tray}</div></div>` : `<div class="sw-mid">${u}${r}${tray}${m}</div>`;
  }
  function sheetView() {
    if (!sheet) return '';
    const wrap = (h, inner, cls = '') => `<div class="lf-sheet sw-sheet ${cls}" role="dialog"><div class="lf-sh-in"><h2>${h}</h2>${inner}</div></div>`;
    const pbtns = (attr, list, extra = '') => `<div class="sw-pick">${list.map(p => `<button ${attr}="${p.id}" class="${p.asp}">${esc(p.name)}</button>`).join('')}${extra}</div>`;
    if (sheet.kind === 'first') {
      const ch = sheet.loser ? byId(sheet.loser) : null;
      // Sin nadie que elija todavía (1ª partida): sorteo con animación; quien gana elige
      if (!ch) return wrap('¿Quién elige quién empieza?', `<p class="small">Quien gane el sorteo elige quién empieza con la Iniciativa.</p>
        <button class="jbtn big" data-raffle>Sortear</button>
        <details class="sw-hand"><summary>Ya lo hemos sorteado: empieza…</summary>${pbtns('data-first', st.players)}</details>`);
      const why = sheet.won ? 'Has ganado el sorteo' : `Perdiste la partida ${st.game - 1}`;
      const others = st.players.filter(p => p.id !== ch.id);
      return wrap(`${esc(ch.name)}, ¿quién empieza?`, `<p class="small">${why}: eliges quién empieza con la Iniciativa.</p>
        <div class="sw-pick"><button data-first="${ch.id}" class="${ch.asp}">Empiezo yo</button>${others.map(p => `<button data-first="${p.id}" class="${p.asp}">Empieza ${esc(p.name)}</button>`).join('')}</div>`, isTop(ch) ? 'rot' : '');
    }
    if (sheet.kind === 'claim') {
      return wrap(`¿Quién coge ${sheet.tok === 'init' ? 'la Iniciativa' : sheet.tok === 'blast' ? 'el Disparo' : 'el Plan'}?`, `${sheet.tok === 'blast' ? '<p class="small">Hace 1 de daño a la base de cada rival.</p>' : sheet.tok === 'plan' ? '<p class="small">Roba 1 carta y pon 1 de tu mano debajo del mazo.</p>' : ''}${pbtns('data-who', alive().filter(p => !(sheet.tok === 'init' && p.id === st.init)), st.tokens[sheet.tok] && sheet.tok !== 'init' ? '<button data-unclaim class="ghost">Devolverlo</button>' : '')}<button class="link" data-close-sw>Cancelar</button>`);
    }
    if (sheet.kind === 'win') {
      const w = byId(sheet.w), l = byId(sheet.l);
      return wrap(`Base de ${esc(l.name)} destruida`, `<p>${esc(w.name)} gana la partida ${st.game}${st.bo3 ? ` · irían ${(st.score[w.id] || 0) + 1}–${st.score[l.id] || 0}` : ''}.</p><div class="sw-pick"><button data-wingame class="${w.asp}">${st.bo3 && (st.score[w.id] || 0) + 1 < 2 ? 'Siguiente partida' : 'Terminar'}</button><button data-notyet class="ghost">Aún no (deshacer)</button></div>`);
    }
    if (sheet.kind === 'ko') {
      const p = byId(sheet.pid);
      return wrap(`Base de ${esc(p.name)} destruida`, `<p class="small">¿Quién la ha destruido? Se cura 5. ${st.final ? '' : 'Empieza la última ronda.'}</p>${pbtns('data-ko', alive().filter(q => q.id !== p.id), '<button data-ko="" class="ghost">Nadie / no lo sé</button>')}<button class="link" data-notyet>Aún no (deshacer)</button>`);
    }
    if (sheet.kind === 'match') {
      const w = byId(st.done.winner), l = st.players.find(p => p.id !== w.id);
      return wrap(`¡Gana ${esc(w.name)}!`, `<p class="sw-big">${st.score[w.id] || 0} – ${st.score[l.id] || 0}</p><div class="sw-pick"><button data-again>Revancha</button><button data-newp class="ghost">Cambiar jugadores</button></div><button class="link" data-close-sw>Ver la mesa</button>`);
    }
    if (sheet.kind === 'results') {
      const rk = ranking(), pos = p => 1 + rk.filter(q => (q.out ? 1 : 0) < (p.out ? 1 : 0) || (!q.out && !p.out && left(q) > left(p)) || (q.out && p.out && (q.outRound || 0) > (p.outRound || 0))).length;
      return wrap('Resultado de Twin Suns', `<ol class="sw-rank">${rk.map(p => `<li class="${p.asp}"><b>${pos(p)}. ${esc(p.name)}${rk.some(q => q !== p && pos(q) === pos(p)) ? ' <small>(empate)</small>' : ''}</b><span>${p.out ? 'base destruida' : `${left(p)} PV`}</span></li>`).join('')}</ol><div class="sw-pick"><button data-again>Otra partida</button><button data-newp class="ghost">Cambiar jugadores</button></div><button class="link" data-close-sw>Ver la mesa</button>`);
    }
    return '';
  }
  function menuView() {
    return `<div class="lf-sheet sw-sheet" role="dialog"><div class="lf-sh-in"><h2>Opciones</h2><div class="sw-menu">
      ${TS() ? '' : `<button data-round-dn ${st.round > 1 ? '' : 'disabled'}>Ronda anterior</button>`}
      ${!TS() && !st.done ? '<button data-endgame>Terminar esta partida…</button>' : ''}
      <button data-again>Reiniciar (mismos jugadores)</button><button data-newp>Cambiar jugadores</button>
      ${document.fullscreenEnabled ? '<button data-full>Pantalla completa</button>' : ''}</div>
      <button class="jbtn big" data-close-menu>Cerrar</button></div></div>`;
  }
  function render() {
    try { draw(); } catch (e) {
      if (!st) throw e;
      console.error('Partida guardada ilegible, se descarta', e);
      try { store.set(KEY + '_rota', store.get(KEY)); } catch (x) { /* nada */ }
      st = null; sheet = null; menu = false; undo = []; save(); draw();
    }
  }
  function draw() {
    const onSetup = !st;
    document.body.classList.toggle('public', onSetup); document.body.classList.toggle('lifep', !onSetup);
    if (onSetup) { root.innerHTML = setupView(); bindSetup(); return; }
    if (window.scrollY) window.scrollTo(0, 0); // venimos de la pantalla de preparar, que se desplaza
    const n = st.players.length, ps = st.players;
    // 1 contra 1: uno enfrente (girado). Twin Suns: la mitad de arriba girada
    const top = n === 2 ? [ps[0]] : n === 3 ? [ps[0]] : [ps[0], ps[1]], bot = n === 2 ? [ps[1]] : n === 3 ? [ps[2], ps[1]] : [ps[3], ps[2]];
    root.innerHTML = `<div class="sw n${n} ${st.final && !st.done ? 'final' : ''} ${menu || sheet ? 'ov' : ''}">
      <div class="sw-row top">${top.map(p => panel(p, true)).join('')}</div>${midView()}<div class="sw-row">${bot.map(p => panel(p, false)).join('')}</div>
      </div>${menu ? menuView() : ''}${sheetView()}`; // las hojas, fuera de la rejilla de paneles (Safari las pintaba debajo)
    bind();
  }
  // ---------- Arrastrar fichas ----------
  let tokDragged = 0;
  function tokDrag(e, el) {
    if (st.done || sheet || menu || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const tok = el.dataset.claim, x0 = e.clientX, y0 = e.clientY;
    let ghost = null, over = null;
    const target = (x, y) => { const t = document.elementFromPoint(x, y); const p = t && t.closest('.sw-p'); return p && !p.classList.contains('out') ? p : null; };
    const move = ev => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 10) return;
        ghost = document.createElement('div'); ghost.className = `sw-tokg ${tok}`; ghost.textContent = TOKENS[tok] || 'Iniciativa'; document.body.appendChild(ghost);
        el.classList.add('dragging'); buzz(8);
      }
      ev.preventDefault();
      ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px';
      const p = target(ev.clientX, ev.clientY);
      if (p !== over) { if (over) over.classList.remove('sw-drop'); over = p; if (over) { over.classList.add('sw-drop'); buzz(4); } }
    };
    const end = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      if (!ghost) return;
      ghost.remove(); el.classList.remove('dragging'); tokDragged = Date.now();
      if (over) over.classList.remove('sw-drop');
      if (ev.type === 'pointerup' && over) claim(tok, Number(over.dataset.pid));
    };
    window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  }
  // ---------- Toques ----------
  const step = { t: null, iv: null, fn: null, long: false };
  function stop(fire) { if (fire && step.fn && !step.long && step.t) step.fn(1); clearTimeout(step.t); clearInterval(step.iv); step.t = step.iv = step.fn = null; }
  window.addEventListener('pointerup', () => stop(true)); window.addEventListener('pointercancel', () => stop(false));
  function bind() {
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(el => { el.onclick = e => { e.preventDefault(); fn(el); }; });
    root.querySelectorAll('[data-z]').forEach(el => {
      el.addEventListener('pointerdown', e => {
        e.preventDefault(); stop(false);
        const fn = k => bump(Number(el.dataset.z), Number(el.dataset.d) * k);
        step.fn = fn; step.long = false;
        step.t = setTimeout(() => { step.t = null; step.long = true; fn(5); const t0 = Date.now(); step.iv = setInterval(() => { if (Date.now() - t0 > 8000) return stop(false); if (step.fn) step.fn(5); }, 600); }, 450);
      });
      el.addEventListener('contextmenu', e => e.preventDefault());
      // Teclado y lectores de pantalla (VoiceOver, TalkBack) activan el botón con un clic sin pulsación previa
      el.addEventListener('pointerdown', () => { window.__swPd = Date.now(); }, true);
      el.addEventListener('click', () => { if (Date.now() - (window.__swPd || 0) > 800) bump(Number(el.dataset.z), Number(el.dataset.d)); });
    });
    // Las acciones épicas se gastan una vez por partida: ya gastada no se puede desmarcar (si fue un error, ↶ deshacer).
    // Solo los líderes cuyo despliegue no es acción épica (Admiral Trench, Poe Dameron…) van y vuelven.
    on('[data-lead]', b => { const p = byId(b.dataset.lead), k = Number(b.dataset.k), rep = !!((p.leaders || [])[k] || {}).rep; if (p.lead[k] && !rep) return; snap(); p.lead[k] = !p.lead[k]; buzz(8); save(); render(); });
    on('[data-epic]', b => { const p = byId(b.dataset.epic); if (p.epic) return; snap(); p.epic = true; buzz(8); save(); render(); });
    on('[data-force]', b => { snap(); const p = byId(b.dataset.force); p.force = !p.force; buzz(8); save(); render(); });
    on('[data-undo]', () => doUndo());
    on('[data-round]', () => { if (st.done) return; if (TS() && st.final) { sheet = null; newRound(); } else newRound(); });
    on('[data-round-dn]', () => { snap(); st.round = Math.max(1, st.round - 1); menu = false; save(); render(); });
    // Las fichas (Iniciativa; en Twin Suns también Disparo y Plan) se arrastran hasta el jugador que las reclama
    root.querySelectorAll('[data-claim]').forEach(el => el.addEventListener('pointerdown', e => tokDrag(e, el)));
    on('[data-claim]', b => {
      if (Date.now() - tokDragged < 500) return; // acaba de soltarse arrastrando: no es un toque
      const k = b.dataset.claim;
      if (!TS()) { const o = st.players.find(p => p.id !== st.init); snap(); st.init = st.init ? o.id : null; if (!st.init) { sheet = { kind: 'claim', tok: 'init' }; } buzz(10); save(); render(); return; }
      sheet = { kind: 'claim', tok: k }; render();
    });
    on('[data-who]', b => claim(sheet.tok, Number(b.dataset.who)));
    on('[data-unclaim]', () => { snap(); st.tokens[sheet.tok] = null; sheet = null; save(); render(); });
    on('[data-raffle]', () => runRaffle());
    on('[data-first]', b => { snap(); const v = b.dataset.first; const p = v === 'rand' ? st.players[Math.floor(Math.random() * st.players.length)] : byId(v); st.init = p.id; if (TS()) st.tokens.init = p.id; sheet = null; buzz(15); save(); render(); });
    on('[data-wingame]', () => { const s = sheet; sheet = null; winGame(s.w, s.l); });
    on('[data-notyet]', () => { sheet = null; doUndo(); });
    on('[data-ko]', b => { const s = sheet; sheet = null; koTs(s.pid, b.dataset.ko); });
    on('[data-again]', () => { const c = st; st = { ...c, round: 1, game: 1, score: {}, init: null, tokens: { init: null, blast: null, plan: null }, final: false, done: null, startedAt: Date.now(),
      players: c.players.map(p => ({ ...p, dmg: 0, force: false, lead: p.lead.map(() => false), epic: false, out: false, by: null, outRound: null, tok: {} })) }; undo = []; menu = false; askFirst(); save(); render(); });
    on('[data-newp]', () => { st = null; undo = []; sheet = null; menu = false; save(); render(); });
    on('[data-endgame]', () => { menu = false; sheet = { kind: 'endpick' }; render(); });
    on('[data-menu]', () => { menu = !menu; render(); });
    on('[data-close-menu]', () => { menu = false; render(); });
    on('[data-close-sw]', () => { sheet = null; render(); });
    on('[data-full]', () => { menu = false; const el = document.documentElement; if (el.requestFullscreen) el.requestFullscreen().catch(() => {}); render(); });
    // Tocar fuera de la hoja la cierra (menos las que piden una decisión)
    root.querySelectorAll('.sw-sheet').forEach(s => { s.onclick = e => { if (e.target !== s) return; if (menu) { menu = false; render(); } else if (sheet && ['claim', 'match', 'results'].includes(sheet.kind)) { sheet = null; render(); } }; });
  }
  // Terminar a mano una partida de 1 contra 1 (alguien se rinde, se acaba el tiempo…)
  const baseSheet = sheetView;
  sheetView = function () { // eslint-disable-line no-func-assign
    if (sheet && sheet.kind === 'endpick') return `<div class="lf-sheet sw-sheet" role="dialog"><div class="lf-sh-in"><h2>¿Quién gana esta partida?</h2><div class="sw-pick">${st.players.map(p => `<button data-endw="${p.id}" class="${p.asp}">${esc(p.name)}</button>`).join('')}</div><button class="link" data-close-sw>Cancelar</button></div></div>`;
    return baseSheet();
  };
  root.addEventListener('click', e => { const b = e.target.closest('[data-endw]'); if (!b) return; const w = Number(b.dataset.endw), l = st.players.find(p => p.id !== w).id; sheet = null; winGame(w, l); });
  async function keepAwake() { try { if ('wakeLock' in navigator && !wake) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); } } catch (e) { /* no se puede */ } }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st) keepAwake(); });
  render(); if (st) keepAwake();
})();
