(function () {
  const root = document.getElementById('life');
  if (!root) return;
  const { esc, norm, store } = window.UI;
  const B = window.__BASE || '';
  const S = window.__LSNAP;
  // Truco para la versión de pruebas: como el «modo desarrollador» de Android, 7 toques seguidos en el título.
  // Queda recordado en este aparato: al entrar en el contador normal te lleva al de pruebas (y al revés al desactivarlo)
  const BETA_ON = store.get('mt_life_beta') === '1';
  if (BETA_ON && !window.__LIFE_BETA && /\/vidas$/.test(location.pathname)) { location.replace(location.pathname + '-beta' + location.search + location.hash); return; }
  // Un solo botón «Vidas» para Magic y Star Wars: si en este aparato lo último fue Star Wars (y no hay partida de Magic a
  // medias ni sala compartida), se abre directamente el de Star Wars
  if (window.__LSNAP && window.__LSNAP.casual && store.get('mt_counter_game') === 'swu' && !store.get('mt_life_casual') && !store.get('mt_life_room') && !/[?&]code=/.test(location.search)) { location.replace(location.pathname.replace(/vidas(-beta)?$/, 'swu')); return; }
  const id = S.id;
  let me = null, pod = null, st = null, ver = 0, info = {}, busy = 0, err = '';
  let rot = store.get('mt_life_rot') !== '0';
  let signs = store.get('mt_life_signs') !== '0'; // ver los signos − y + (tocar a cada lado sigue funcionando)
  let turnPref = store.get('mt_life_turn') !== '0'; // apaisado aunque el móvil esté en vertical
  const dismissed = new Set();
  const bubbles = {};
  let menu = false, sheet = null, artSheet = null, hist = null, qcmd = null, pmenu = null, kp = null, tableRows = [], tipPid = null;
  let arts = {}; // pid → { name, def, all? }
  let arrange = false, pick = null, turnSheet = false, skew = 0, installEv = null;
  let tip10 = store.get('mt_life_tip5') !== '1';
  // Versión de pruebas (/vidas-beta): efectos con origen y destino arrastrando y resumen de la partida
  const BETA = !!window.__LIFE_BETA && !!window.LifeFx;
  // Golpes arrastrando de un jugador a otro, animaciones y resumen final: ya para todos (antes solo en pruebas)
  const HITS = !!window.LifeFx;
  let fx = null, summary = false, pendingFx = null;
  // Sitio de cada jugador en ESTE aparato (cada uno en su esquina) y giro de cada panel
  let lay = {};
  const LK = () => `mt_life_layout_${pod.id}`;
  function loadLay() { try { lay = JSON.parse(store.get(LK()) || '{}') || {}; } catch (e) { lay = {}; } lay.order = lay.order || []; lay.rot = lay.rot || {}; }
  const saveLay = () => store.set(LK(), JSON.stringify(lay));
  function ordered() {
    const idx = pid => { const i = lay.order.indexOf(pid); return i < 0 ? 1e3 : i; };
    return st.players.slice().sort((a, b) => idx(a.id) - idx(b.id) || a.seat - b.seat);
  }

  function resolveMe() {
    const acc = window.__ME;
    if (acc) { const m = S.roster.find(p => p.pkey && p.pkey === acc.key); if (m) return m; }
    const saved = store.get('mt_me_user');
    return saved ? S.roster.find(p => norm(p.username) === norm(saved) || norm(p.name) === norm(saved)) || null : null;
  }
  // Modo casual: partida suelta, sin torneo ni resultados; todo vive en este aparato
  const CAS = !!S.casual;
  if (CAS) { me = { id: 0 }; pod = { id: 'casual', table: 0, players: [] }; }
  else {
    me = resolveMe();
    pod = S.pods.find(p => p.id === S.pod) || (me && S.pods.find(p => p.players.some(x => x.id === me.id))) || null;
  }
  const mine = () => CAS || !!(me && pod && pod.players.some(x => x.id === me.id));
  const home = CAS ? `${B}/` : `${B}/commander/${id}`;
  const nm = pid => esc(((st && st.players.find(p => p.id === pid)) || {}).name || '—');
  // Límites: 21 de comandante y 10 de veneno; en Dos Cabezas, 31 por comandante a la pareja y 60 de veneno de la pareja (vidas compartidas)
  const LIM = () => (st && st.mode === '2hg' ? { ...(st.lim || {}), cmd: 31 } : (st && st.lim) || { cmd: 21, poison: 10 });
  const TWO = () => !!(st && st.mode === '2hg');
  const matesOf = p => (TWO() ? st.players.filter(q => q.team === p.team && q.id !== p.id) : []);
  const sameTeam = (a, b) => TWO() && a && b && a.team === b.team;
  const teamLabel = p => [p, ...matesOf(p)].map(q => q.name).join(' y ');
  const shareLocal = p => { for (const q of matesOf(p)) { q.life = p.life; q.poison = p.poison; q.cmd = { ...p.cmd }; } };
  const dead = p => !p.out && (p.life <= 0 || p.poison >= LIM().poison || Object.values(p.cmd).some(v => v >= LIM().cmd));
  const HOW = { dano: 'daño', comandante: 'daño de comandante', veneno: 'veneno', concede: 'se rindió', desempate: 'perdió el desempate', otro: 'otra forma' };
  const artOf = p => (p.artOff ? null : p.art || (arts[p.id] && arts[p.id].def) || null);

  async function post(body) {
    const tk = `mt_tok_${id}_${me.id}`;
    const t = store.get(tk);
    const r = await fetch(`${B}/commander/${id}/vidas/${pod.id}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...body, by: me.id, ...(t ? { tok: t } : {}) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se pudo guardar');
    if (j.tok) store.set(tk, j.tok);
    return j;
  }
  function take(j) { if (j && j.state && j.version >= ver) { st = j.state; ver = j.version; info = j; if (j.now) skew = j.now - Date.now(); } }
  async function act(body, optimistic) {
    if (blocked(body)) { load(true); return; }
    if (CAS) return casualAct(body, optimistic);
    if (!mine()) { err = 'Para anotar, di quién eres (arriba).'; render(); return; }
    if (optimistic) { optimistic(); render(); }
    busy++;
    try { take(await post(body)); err = ''; } catch (e) { err = e.message; await load(true); }
    busy--; render();
  }
  async function load(force) {
    if (CAS) {
      if (room) {
        try {
          const r = await fetch(`${B}/vidas/sala/${room}.json`, { cache: 'no-store' });
          if (r.status === 404) { leaveRoom('Esa sala ya no existe: sigues con la partida en este móvil.'); }
          else { const j = await r.json(); if (force || (!roomBusy && j.version > roomVer)) { st = j.state; roomVer = j.version; saveCas(); } }
        } catch (e) { /* sin conexión: seguimos con lo que hay */ }
      }
      if (!st || force) { try { st = (room && st) || JSON.parse(store.get('mt_life_casual') || 'null'); } catch (e) { st = null; } }
      info = casInfo();
      if (hist && st) hist = (st.hist || []).slice();
      render(); return;
    }
    if (!pod) return;
    try {
      const r = await fetch(`${B}/commander/${id}/vidas/${pod.id}.json`, { cache: 'no-store' });
      const j = await r.json();
      if (!r.ok) { err = j.error || 'Error'; render(); return; }
      if (j.now) skew = j.now - Date.now();
      if (force || (!busy && j.version !== ver)) { const changed = j.version !== ver; st = j.state; ver = j.version; info = j; render(); if (changed && hist) loadHist(); }
    } catch (e) { /* sin conexión: se reintenta */ }
  }
  async function loadArts(pid) {
    if (CAS) {
      if (!st) return;
      for (const p of pid ? st.players.filter(x => x.id === pid) : st.players) {
        if (!p.deck) continue;
        try { const j = await (await fetch(`${B}/vidas/artes.json?q=${encodeURIComponent(p.deck)}`)).json(); arts[p.id] = { name: j.name || p.deck, def: j.all && j.all[0] ? j.all[0].url : null, all: j.all || [] }; } catch (e) { /* sin fondos */ }
      }
      render(); return;
    }
    try {
      const j = await (await fetch(`${B}/commander/${id}/vidas/${pod.id}/artes.json${pid ? `?pid=${pid}` : ''}`, { cache: 'no-store' })).json();
      if (j.arts) { for (const k of Object.keys(j.arts)) arts[k] = { ...(arts[k] || {}), ...j.arts[k] }; render(); }
    } catch (e) { /* sin fondos */ }
  }

  // ---- Motor local del modo casual (mismas acciones que el servidor, guardadas en este aparato) ----
  const saveCas = () => store.set('mt_life_casual', st ? JSON.stringify(st) : null);
  const nameOf = pid => ((st.players.find(p => p.id === parseInt(pid, 10))) || {}).name || '—';
  const tTag = () => (st.turn ? `Vuelta ${st.turn.lap || 1} · turno de ${TWO() ? teamLabel(st.players.find(q => q.id === st.turn.pid) || {}) : nameOf(st.turn.pid)}` : '');
  function hpush(e) {
    st.hist = st.hist || [];
    const now = Date.now();
    st.hist.unshift({ at: now, updated: now, by: '', turn: '', canUndo: false, undone: false, ...e, id: (st.hseq = (st.hseq || 0) + 1) });
    st.hist = st.hist.slice(0, 400);
  }
  function htxt(h) {
    const sg = n => (n > 0 ? `+${n}` : `−${-n}`), n = nameOf(h.pid);
    if (h.kind === 'life') return `${n}: ${sg(h.d)} ${Math.abs(h.d) === 1 ? 'vida' : 'vidas'} (${h.before} → ${h.after})`;
    if (h.kind === 'poison') return `${n}: ${sg(h.d)} veneno (${h.before} → ${h.after})`;
    return `${n}: ${sg(h.d)} de comandante de ${nameOf(h.from)}${String(h.from).endsWith('b') ? ' (2º comandante)' : ''} (${h.before} → ${h.after})`;
  }
  function track(kind, p, from, d, after) {
    if (!d) return;
    const h = st.hist && st.hist[0], now = Date.now();
    if (h && h.kind === kind && h.pid === p.id && (h.from || 0) === (from || 0) && !h.undone && now - h.updated < 4000) {
      h.d += d; h.after = after; h.updated = now;
      if (!h.d) st.hist.shift(); else h.txt = htxt(h);
      return;
    }
    const e = { kind, pid: p.id, from: from || 0, d, before: after - d, after, canUndo: true, turn: tTag() };
    e.txt = htxt(e); hpush(e);
  }
  // Deshacer / rehacer en casual: cambios de vidas, veneno y comandante desde el último «pasar turno» (el historial va del más nuevo al más viejo)
  const CHGK = ['life', 'poison', 'cmd', 'fx'];
  // También se puede deshacer el último «pasar turno» (uno solo: ese es el límite)
  function casUndoable() { for (const h of (st && st.hist) || []) { if (h.kind === 'turn') return !h.undone && h.data ? h : null; if (CHGK.includes(h.kind) && !h.undone) return h; } return null; }
  function casRedoable() { let c = null; for (const h of (st && st.hist) || []) { if (h.kind === 'turn') { if (h.undone && h.data) c = h; break; } if (!CHGK.includes(h.kind)) continue; if (!h.undone) break; c = h; } return c; }
  const canUndo = () => (CAS ? !!casUndoable() : !!(info && info.canUndo));
  const canRedo = () => (CAS ? !!casRedoable() : !!(info && info.canRedo));
  function casualOp(b, prev) {
    const P = x => st.players.find(q => q.id === Number(x));
    const rd = b.rd != null ? Number(b.rd) : Number(b.d);
    switch (b.op) {
      case 'life': track('life', P(b.pid), 0, rd, P(b.pid).life); break;
      case 'poison': track('poison', P(b.pid), 0, rd, P(b.pid).poison); break;
      case 'cmd': { const k = Number(b.slot) === 1 ? `${b.from}b` : String(b.from); track('cmd', P(b.pid), k, rd, P(b.pid).cmd[k] || 0); break; }
      case 'pause': hpush({ kind: 'note', txt: st.paused ? 'Partida en pausa' : 'Se reanuda la partida' }); break;
      case 'altwin': hpush({ kind: 'kill', pid: Number(b.pid), turn: tTag(), txt: b.how === 'concede' ? `Todos se rinden ante ${nameOf(b.pid)}` : `${nameOf(b.pid)} gana con una victoria alternativa` }); break;
      case 'fx': if (pendingFx) hpush({ kind: 'fx', fx: pendingFx, pid: pendingFx.from, txt: pendingFx.text, canUndo: true, turn: tTag() }); pendingFx = null; break;
      case 'dual': hpush({ kind: 'note', txt: `${nameOf(b.pid)} juega con ${Number(b.on) ? 'dos comandantes' : 'un comandante'}` }); break;
      case 'undo': {
        const h = casUndoable();
        if (!h) break;
        if (h.kind === 'turn') {
          const dt = h.data;
          st.turn = dt.prevTurn ? { ...dt.prevTurn } : null;
          if (dt.stat) { const t = (st.tstats || {})[dt.stat.pid]; if (t) { t.n = Math.max(0, t.n - 1); t.ms = Math.max(0, t.ms - dt.stat.ms); } }
          h.undone = true; hpush({ kind: 'undo', txt: `Deshecho: ${h.txt}` });
          break;
        }
        if (h.kind === 'fx') { window.LifeFx.run(st, h.fx, -1); h.canUndo = false; h.undone = true; hpush({ kind: 'undo', txt: `Deshecho: ${h.txt}` }); break; }
        const p = P(h.pid);
        if (h.kind === 'life') p.life -= h.d;
        else if (h.kind === 'poison') p.poison -= h.d;
        else { p.cmd[h.from] = (p.cmd[h.from] || 0) - h.d; p.life += h.d; }
        shareLocal(p);
        h.canUndo = false; h.undone = true;
        hpush({ kind: 'undo', txt: `Deshecho: ${h.txt}` });
        break;
      }
      case 'redo': {
        const h = casRedoable();
        if (!h) break;
        if (h.kind === 'turn') {
          const dt = h.data;
          st.turn = { ...dt.nextTurn, at: Date.now() };
          if (dt.stat) { st.tstats = st.tstats || {}; const t = st.tstats[dt.stat.pid] = st.tstats[dt.stat.pid] || { n: 0, ms: 0, max: 0 }; t.n++; t.ms += dt.stat.ms; }
          h.undone = false; hpush({ kind: 'redo', txt: `Rehecho: ${h.txt}` });
          break;
        }
        if (h.kind === 'fx') { window.LifeFx.run(st, h.fx, 1); h.canUndo = true; h.undone = false; hpush({ kind: 'redo', txt: `Rehecho: ${h.txt}` }); break; }
        const p = P(h.pid);
        if (h.kind === 'life') p.life += h.d;
        else if (h.kind === 'poison') p.poison += h.d;
        else { p.cmd[h.from] = (p.cmd[h.from] || 0) + h.d; p.life -= h.d; }
        shareLocal(p);
        h.canUndo = true; h.undone = false;
        hpush({ kind: 'redo', txt: `Rehecho: ${h.txt}` });
        break;
      }
      case 'kill': { const v = P(b.pid), who = TWO() ? teamLabel(v) : v.name; hpush({ kind: 'kill', pid: v.id, turn: tTag(), txt: b.killer ? `${nameOf(b.killer)} elimina a ${who}` : `${who} se ${TWO() ? 'rinden' : 'rinde'}` }); break; }
      case 'revive': {
        const p = P(b.pid); if (!p.out) break;
        for (const q of [p, ...matesOf(p)]) { q.out = false; q.killer = null; q.how = null; q.ord = null; if (q.life <= 0) q.life = 1; }
        st.players.filter(q => q.out).sort((x, y) => x.ord - y.ord).forEach((q, i) => { q.ord = i + 1; });
        hpush({ kind: 'note', txt: `${p.name} vuelve a la partida` });
        break;
      }
      case 'reset':
        st.players.forEach(p => Object.assign(p, { life: st.start, poison: 0, cmd: {}, x: {}, out: false, killer: null, how: null, ord: null }));
        Object.assign(st, { turn: null, tstats: {}, sudden: false, hist: [], log: [], monarch: null, init: null, day: null, done: null, league: null, startedAt: Date.now(),
          dmg: {}, firstBlood: null, lastHit: {}, lifeline: [], paused: null, pausedMs: 0, rating: null });
        dismissed.clear();
        hpush({ kind: 'reset', txt: 'Partida nueva con los mismos jugadores' });
        break;
      case 'sudden': hpush({ kind: 'note', txt: st.sudden ? 'Muerte súbita activada' : 'Muerte súbita quitada' }); break;
      case 'turn': {
        let txt = '', stat = null;
        if (prev && !b.pid) {
          const ms = Date.now() - prev.at;
          stat = { pid: prev.pid, ms };
          st.tstats = st.tstats || {};
          const t = st.tstats[prev.pid] = st.tstats[prev.pid] || { n: 0, ms: 0, max: 0 };
          t.n++; t.ms += ms; t.max = Math.max(t.max, ms);
          txt = ` (${nameOf(prev.pid)} tardó ${mmss(ms)})`;
        }
        if (window.LifeFx) window.LifeFx.snap(st, `V${st.turn.lap || 1}`);
        if (b.extra) txt = ' (turno extra)' + txt;
        hpush({ kind: 'turn', txt: `Vuelta ${st.turn.lap || 1}: turno de ${TWO() ? teamLabel(P(st.turn.pid)) : nameOf(st.turn.pid)}${txt}`, data: { prevTurn: prev || null, stat, nextTurn: { ...st.turn } } });
        break;
      }
      case 'lap': hpush({ kind: 'note', txt: `Vuelta corregida: ${st.turn.lap}` }); break;
      case 'turnoff': hpush({ kind: 'note', txt: 'Sin turnos' }); break;
      case 'extra': { const p = P(b.pid), v = (p.x || {})[b.key] || 0; if (b.rd) hpush({ kind: 'extra', pid: p.id, turn: tTag(), txt: `${p.name}: ${exName(b.key).toLowerCase()} ${v - b.rd} → ${v}` }); break; }
      case 'holder': hpush({ kind: 'extra', txt: b.pid ? `${nameOf(b.pid)} tiene ${b.key === 'monarch' ? 'el Monarca' : 'la Iniciativa'}` : `Nadie tiene ${b.key === 'monarch' ? 'el Monarca' : 'la Iniciativa'}` }); break;
      case 'day': hpush({ kind: 'note', txt: st.day === 'night' ? 'Es de noche' : 'Es de día' }); break;
      default: break;
    }
  }
  // ---- Sala compartida: la partida casual se sincroniza entre varios móviles con un código ----
  let room = null, roomVer = 0, roomBusy = false, roomT = null, roomInfo = null, roomEs = null, league = null;
  if (CAS) {
    const q = new URLSearchParams(location.search).get('sala');
    room = (q || store.get('mt_life_room') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4) || null;
    if (q) { store.set('mt_life_room', room); history.replaceState(null, '', location.pathname); }
  }
  function pushRoom() {
    if (!room) return;
    clearTimeout(roomT);
    roomT = setTimeout(async () => {
      roomBusy = true;
      try {
        const r = await fetch(`${B}/vidas/sala/${room}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: st, base: roomVer }) });
        const j = await r.json();
        if (r.status === 409) { st = j.state; roomVer = j.version; saveCas(); err = 'Otro móvil cambió la partida a la vez: revisa el último cambio.'; render(); }
        else if (r.ok) { roomVer = j.version; if (err) { err = ''; render(); } }
        else if (r.status === 400 && /sala/.test(j.error || '')) leaveRoom(j.error);
      } catch (e) { /* sin conexión: se reintenta con el siguiente cambio */ }
      roomBusy = false;
    }, 150);
  }
  async function makeRoom() {
    try {
      const r = await fetch(`${B}/vidas/sala`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: st }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      room = j.code; roomVer = j.version; roomInfo = j; store.set('mt_life_room', room); liveRoom(); render();
    } catch (e) { err = e.message || 'No se pudo compartir'; render(); }
  }
  async function showRoom() { try { roomInfo = { ...(await (await fetch(`${B}/vidas/sala/${room}/qr`)).json()), code: room }; } catch (e) { roomInfo = { code: room }; } render(); }
  function leaveRoom(msg) { room = null; roomVer = 0; roomInfo = null; store.set('mt_life_room', null); try { roomEs && roomEs.close(); } catch (e) { /* nada */ } if (msg) err = msg; render(); }
  function liveRoom() {
    if (!room || !window.EventSource) return;
    try { roomEs && roomEs.close(); } catch (e) { /* nada */ }
    roomEs = new EventSource(`${B}/vidas/sala/${room}/stream`);
    roomEs.onmessage = e => { if (Number(e.data) > roomVer && !roomBusy) load(false); };
    roomEs.onopen = () => root.classList.add('pushing');
    roomEs.onerror = () => root.classList.remove('pushing');
  }
  const roomView = () => `<div class="lf-sheet" role="dialog" aria-label="Partida compartida"><div class="lf-sh-in lf-roomsh"><h2>Partida compartida</h2>
    <p>Desde otro móvil: abre <b>${esc((roomInfo && roomInfo.url) || '')}</b> o escanea el QR. Todos veis y cambiáis la misma partida.</p>
    <div class="lf-code">${esc(room || '')}</div>${roomInfo && roomInfo.qr ? `<img class="lf-qr" src="${esc(roomInfo.qr)}" alt="QR para unirse">` : ''}
    <div class="lf-endb"><button class="jbtn big" data-close-room>Hecho</button><button class="jbtn big ghost" data-leave-room>Salir de la sala</button></div></div></div>`;
  const leagueView = () => `<div class="lf-sheet" role="dialog" aria-label="Registrar para la liga"><div class="lf-sh-in lf-roomsh"><h2>Registrar para la liga</h2>
    ${league.error ? `<p class="lf-cerr">${esc(league.error)}</p>` : !league.url ? '<p>Registrando…</p>' : `<p>Cada jugador abre este enlace o escanea el QR, entra con su cuenta y pulsa «Soy yo». Cuenta cuando lo han confirmado todos.</p>
    <img class="lf-qr" src="${esc(league.qr)}" alt="QR para confirmar"><p class="small"><a href="${esc(league.url)}" target="_blank" rel="noopener">${esc(league.url)}</a></p>`}
    <button class="jbtn big" data-close-league>Hecho</button></div></div>`;
  async function registerLeague() {
    league = {}; render();
    try { const r = await fetch(`${B}/vidas/liga`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: st, room }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); league = j; st.league = j.url; saveCas(); pushRoom(); }
    catch (e) { league = { error: e.message || 'No se pudo registrar' }; }
    render();
  }
  function casualAct(body, optimistic) {
    const prev = st.turn ? { ...st.turn } : null;
    if (optimistic) optimistic();
    casualOp(body, prev);
    saveCas(); pushRoom();
    if (hist) hist = (st.hist || []).slice();
    render();
    return Promise.resolve();
  }
  const casInfo = () => ({ comboLap: (st && st.combo) || 0, comboSeat: st && st.mode === '2hg' ? 2 : 3, comboLabel: 'Combos de 3 o más cartas', turnWarn: 0, d6: st && st.d6 ? { crit: st.d6.crit } : null });
  function setupCfg() {
    let c = {}; try { c = JSON.parse(store.get('mt_life_casual_cfg') || '{}') || {}; } catch (e) { c = {}; }
    return { n: c.n || 4, start: c.start || 40, names: c.names || [], cmds: c.cmds || [], combo: !!c.combo, mode: c.mode === '2hg' ? '2hg' : 'ffa', rules: c.rules === 'd6' ? 'd6' : 'std' };
  }
  // Magic | Star Wars arriba de la pantalla de preparar (se recuerda en este aparato)
  const gameSwitch = g => `<nav class="lf-game" aria-label="Juego"><a href="vidas" class="${g === 'mtg' ? 'on' : ''}" ${g === 'mtg' ? 'aria-current="page"' : ''} onclick="try{localStorage.setItem('mt_counter_game','mtg')}catch(e){}">Magic</a><a href="swu" class="${g === 'swu' ? 'on' : ''}" ${g === 'swu' ? 'aria-current="page"' : ''} onclick="try{localStorage.setItem('mt_counter_game','swu')}catch(e){}">Star Wars: Unlimited</a></nav>`;
  function setupView() {
    const c = setupCfg();
    return `<div class="lf-pick lf-setup">${gameSwitch('mtg')}<h1 data-egg>Contador de vidas</h1>
      <p>Para partidas sueltas: no cuenta para ningún torneo y se guarda solo en este aparato.</p>
      <form data-setup class="${c.cmds.some(x => /\s\+\s/.test(x || '')) ? 'pairs' : ''} ${c.mode === '2hg' ? 'hg' : ''}">
        <fieldset class="lf-seg lf-mode"><legend>Modo</legend><label><input type="radio" name="mode" value="ffa" ${c.mode !== '2hg' ? 'checked' : ''}><b>Normal</b></label><label><input type="radio" name="mode" value="2hg" ${c.mode === '2hg' ? 'checked' : ''}><b>Dos Cabezas</b></label></fieldset>
        <p class="lf-note lf-hgnote">Gigante de Dos Cabezas: dos parejas (jugadores 1 y 2 contra 3 y 4), 60 vidas y veneno compartidos (60 elimina), 30 de daño de comandante a un jugador elimina a su pareja, y los turnos son por pareja. La pareja que empieza no roba en su primer turno.</p>
        <fieldset class="lf-seg lf-ffa"><legend>Jugadores</legend>${[2, 3, 4, 5, 6].map(n => `<label><input type="radio" name="n" value="${n}" ${c.n === n ? 'checked' : ''}><b>${n}</b></label>`).join('')}</fieldset>
        <fieldset class="lf-seg lf-ffa"><legend>Vidas</legend>${[20, 30, 40].map(n => `<label><input type="radio" name="start" value="${n}" ${c.start === n ? 'checked' : ''}><b>${n}</b></label>`).join('')}</fieldset>
        <div class="lf-names">${[0, 1, 2, 3, 4, 5].map(i => `<div class="lf-name" data-i="${i}" ${i >= c.n ? 'hidden' : ''}>
          <span class="lf-team" aria-hidden="true">${i < 2 ? 'Pareja 1' : 'Pareja 2'}</span><input name="p${i}" value="${esc(c.names[i] || '')}" placeholder="Jugador ${i + 1}" maxlength="24" aria-label="Nombre del jugador ${i + 1}">
          <div class="lf-cp" data-cmd-pick data-name="cmd${i}" data-value="${esc(c.cmds[i] || '')}"></div>
          <p class="lf-cerr" data-cerr="${i}" hidden></p></div>`).join('')}</div>
        <fieldset class="lf-seg lf-ffa lf-rules"><legend>Desempate</legend><label><input type="radio" name="rules" value="std" ${c.rules !== 'd6' ? 'checked' : ''}><b>Normal</b></label><label><input type="radio" name="rules" value="d6" ${c.rules === 'd6' ? 'checked' : ''}><b>1D6 (Budget)</b></label></fieldset>
        <p class="lf-note lf-d6note">Desempate 1D6: al empezar se tira un dado y ese criterio (turno, vidas, daño de comandante hecho o recibido, permanentes o fuentes de maná) ordena a los que caen a la vez o siguen vivos al acabar el tiempo.</p>
        <label class="lf-chk"><input type="checkbox" name="combo" ${c.combo ? 'checked' : ''}><span>Avisar de cuándo valen los combos de 3 o más cartas (desde el turno 5 del 3º jugador)</span></label>
        ${room ? `<p class="lf-note">Estás en la sala <b>${esc(room)}</b>: la partida nueva la verán todos los móviles de la sala.</p>` : `<label class="lf-chk"><input type="checkbox" name="share"><span>Compartir con otros móviles (te da un código para que cada uno lleve sus vidas en su móvil)</span></label>`}
        <button class="jbtn big">Empezar partida</button>
      </form>
      ${room ? '' : `<form class="lf-join" data-join><label>¿Te han pasado un código?<span><input name="code" maxlength="4" placeholder="ABCD" autocomplete="off" autocapitalize="characters"><button>Unirme</button></span></label></form>`}</div>`;
  }

  // Hasta que no se empiezan los turnos no se apunta nada (solo mulligans y preparar la mesa)
  const waiting = () => !!st && !st.turn && !st.done && !st.sudden;
  const PLAY = ['life', 'fx', 'cmd', 'poison', 'kill', 'holder', 'day', 'altwin', 'dual'];
  const blocked = b => waiting() && (PLAY.includes(b.op) || (b.op === 'extra' && b.key !== 'mull'));
  // Toques: un toque es ±1; si mantienes pulsado, ±5 y repite mientras sigas pulsando
  function bump(pid, d) {
    const p = st.players.find(x => x.id === pid);
    if (!p || p.out || st.done || waiting()) return;
    p.life += d; shareLocal(p);
    const b = bubbles[pid] = bubbles[pid] || { v: 0, t: null };
    b.v += d; clearTimeout(b.t); b.t = setTimeout(() => { delete bubbles[pid]; render(); }, 1400);
    if (navigator.vibrate) navigator.vibrate(6);
    if (p.life > 0) dismissed.delete(pid);
    act({ op: 'life', pid, d });
  }
  // El estado es global porque la pantalla se repinta con cada cambio y el botón pulsado puede ya no existir al soltar
  const step = { fn: null, t: null, iv: null, long: false };
  function stepStop(fire) {
    if (fire && step.fn && !step.long && step.t) step.fn(1);
    clearTimeout(step.t); clearInterval(step.iv); step.t = step.iv = null; step.fn = null;
  }
  function bindStep(el, fn) {
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); stepStop(false);
      step.fn = fn; step.long = false;
      step.t = setTimeout(() => {
        step.t = null; step.long = true; fn(5);
        if (tip10) { tip10 = false; store.set('mt_life_tip5', '1'); }
        const t0 = Date.now();
        step.iv = setInterval(() => { if (Date.now() - t0 > 8000) return stepStop(false); if (step.fn) step.fn(5); }, 600);
      }, 450);
    });
    el.addEventListener('contextmenu', e => e.preventDefault());
    // Teclado y lectores de pantalla (VoiceOver, TalkBack) activan el botón con un clic sin pulsación previa
    // (al pulsar se repinta y el clic cae en el botón nuevo: por eso la marca es global)
    el.addEventListener('pointerdown', () => { window.__lfPd = Date.now(); }, true);
    el.addEventListener('click', () => { if (Date.now() - (window.__lfPd || 0) > 800) fn(1); });
  }
  window.addEventListener('pointerup', () => stepStop(true));
  window.addEventListener('pointercancel', () => stepStop(false));
  window.addEventListener('blur', () => stepStop(false));
  document.addEventListener('visibilitychange', () => stepStop(false));

  function pickPodView() {
    return `<div class="lf-pick"><h1 data-egg>Contador de vidas</h1><p>${esc(S.name)} · ronda ${S.round || '—'}</p>
      ${S.status !== 'running' ? '<p class="lf-note">El contador se abre cuando el torneo está en juego.</p>' : ''}
      ${S.pods.length ? `<p>¿Qué mesa quieres ver?</p><div class="lf-pods">${S.pods.map(p => `<a href="?mesa=${p.id}" class="${p.reported ? 'done' : ''}"><b>Mesa ${p.table}</b><span>${p.players.map(x => esc(x.name)).join(' · ')}</span></a>`).join('')}</div>` : ''}
      <a class="lf-back" href="${B}/commander/${id}">← Volver al torneo</a></div>`;
  }
  function whoView() {
    return `<div class="lf-who"><span>¿Juegas aquí? Eres:</span>${pod.players.map(x => `<button data-me="${x.id}">${esc(x.name)}</button>`).join('')}</div>`;
  }
  const mmss = ms => { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const turnOn = () => !!(st.turn && !st.done);
  // Tiempo del turno en curso (parado mientras la partida está en pausa)
  const turnMs = () => (st && st.turn ? (st.paused ? st.paused.at : Date.now() + skew) - st.turn.at : 0);
  const slowT = () => !!(st && st.turn && info.turnWarn && turnMs() >= info.turnWarn * 60000);
  // Combos de 2 cartas: prohibidos antes de la vuelta que diga el torneo (normalmente la 6)
  // Ejemplo: turno 5 del 3º jugador → en la vuelta 5 el 1º y el 2º aún no, el 3º y siguientes ya sí; desde la vuelta 6, todos
  const comboRule = () => `${info.comboLabel || 'Combos'}: desde el turno ${info.comboLap}${(info.comboSeat || 1) > 1 ? (TWO() ? ` de la ${info.comboSeat}ª pareja` : ` del ${info.comboSeat}º jugador`) : ''}`;
  const comboTag = () => { const c = info.comboLap, k = info.comboSeat || 1; if (!c && D6() && st.turn) return '<span class="lf-combo" title="Cualquier combo se resuelve una sola vez">Combos: 1 iteración</span>'; if (!c || !st.turn) return '';
    const l = st.turn.lap || 1, pos = (st.turn.played || [st.turn.pid]).length;
    const ok = l > c || (l === c && pos >= k);
    return ok ? `<span class="lf-combo ok" title="${esc(comboRule())}">${esc(info.comboLabel || 'Combos')}: sí</span>` : `<span class="lf-combo no" title="${esc(comboRule())}">${esc(info.comboLabel || 'Combos')}: desde T${c}${k > 1 ? (TWO() ? ` de la ${k}ª` : ` del ${k}º`) : ''}</span>`; };
  // Reloj de la ronda del torneo (el que pone la tienda)
  function clockTxt() {
    if (!info.timerEnd) return null;
    const ms = new Date(info.timerEnd) - (Date.now() + skew);
    return ms >= 0 ? { t: mmss(ms + 999), over: false } : { t: `+${mmss(-ms)}`, over: true };
  }
  // Filas: arriba de izquierda a derecha y abajo de derecha a izquierda
  // Pantalla más alta que ancha tal como se pinta (en vertical sin girar a apaisado)
  const tall = () => { const w = window.innerWidth, h = window.innerHeight, turn = turnPref && h > w && !!st; return (turn ? w : h) > (turn ? h : w); };
  // Con 2 jugadores en vertical, la pantalla se parte en dos mitades (arriba y abajo), cada uno con la suya
  const topNOf = n => (n === 2 && tall() ? 1 : rot && n >= 3 ? Math.floor(n / 2) : 0);
  const ring = () => ordered(); // la fila de abajo se pinta al revés, así que la lista ya va en el sentido de las agujas del reloj
  function nextPid() {
    if (TWO()) { const cur = st.players.find(q => q.id === st.turn.pid); const o = st.players.filter(q => !q.out && cur && q.team !== cur.team).sort((a, b) => a.seat - b.seat)[0]; return o ? o.id : null; }
    const r = ring(), i = r.findIndex(q => q.id === st.turn.pid);
    const nx = [...r.slice(i + 1), ...r.slice(0, i + 1)].find(q => !q.out);
    return nx ? nx.id : null;
  }
  function nextTurn(to) {
    if (!to) return;
    let lap = st.turn.lap || 1, played = st.turn.played || [st.turn.pid];
    if (played.includes(to)) { lap++; played = [to]; } else played = [...played, to];
    st.turn = { ...st.turn, pid: to, n: st.turn.n + 1, lap, played, at: Date.now() + skew };
  }
  function arrangePanel(p, i, rotd) {
    return `<section class="lf-p c${i} ${rotd ? 'rot' : ''} arr ${pick === p.id ? 'picked' : ''}" data-swap="${p.id}">
      <div class="lf-in"><div class="lf-arr"><b>${esc(p.name)}</b>
        <span>${pick === p.id ? 'Ahora toca el sitio donde lo quieres' : pick ? 'Toca para cambiarlo de sitio' : 'Toca para moverlo'}</span>
        <button data-prot="${p.id}">Girar 180º</button></div></div></section>`;
  }
  // ---- Contadores extra (impuesto, energía, experiencia), Monarca/Iniciativa y día/noche ----
  const EXK = { tax: 'Impuesto de comandante', energy: 'Energía', exp: 'Experiencia', rad: 'Radiación', storm: 'Tormenta', ring: 'El Anillo te tienta', bless: 'Bendición de la ciudad', mull: 'Mulligans' };
  const exName = k => EXK[k] || String(k).replace(/^c:/, '');
  const COUNTERS = () => ['tax', 'energy', 'exp', 'rad', 'storm', 'ring', 'bless', ...((st && st.ex) || []).filter(k => /^c:/.test(k))];
  const HOLD = { monarch: 'Monarca', init: 'Iniciativa' };
  const exOn = k => (st.ex ? st.ex.includes(k) : k === 'tax'); // el impuesto de comandante viene puesto de serie
  // Mazos con dos comandantes (compañeros): daño de comandante por separado de cada uno
  const dualOf = o => !!(o.dual || /\s\+\s/.test(o.deck || ''));
  const cmdNames = o => { const n = String(o.deck || '').split(/\s+\+\s+/).map(x => x.trim()).filter(Boolean); return n.length === 2 ? n : ['1º comandante', '2º comandante']; };
  const taxBtn = p => (exOn('tax') && !p.out && !arrange && ((p.x || {}).tax || 0) > 0 ? `<button class="lf-tax" data-tax="${p.id}" aria-label="Sumar un lanzamiento del comandante de ${esc(p.name)}" title="Impuesto de comandante: toca cada vez que lo lances">Impuesto +${2 * ((p.x || {}).tax || 0)}</button>` : '');
  // Cambios locales (se ven al momento; el servidor o el motor casual hacen el resto)
  function mut(b) {
    if (blocked(b)) return;
    const P = x => st.players.find(q => q.id === Number(x));
    if (b.op === 'extra') { const p = P(b.pid); p.x = p.x || {}; p.x[b.key] = Math.max(0, (p.x[b.key] || 0) + Number(b.d)); }
    else if (b.op === 'holder') st[b.key] = b.pid ? Number(b.pid) : null;
    else if (b.op === 'day') st.day = b.v || null;
    else if (b.op === 'extras') st.ex = String(b.on || '').split(',').filter(Boolean);
    else if (b.op === 'dual') { const p = P(b.pid); p.dual = !!Number(b.on); }
  }
  // Monarca e Iniciativa como fichas: se arrastran de un jugador a otro (o desde la barra si no las tiene nadie)
  const TOK = { monarch: ['♛', 'Monarca'], init: ['⚑', 'Iniciativa'] };
  const tokBtn = (k, free) => `<button class="lf-tok ${k} ${free ? 'free' : ''}" data-tok="${k}" aria-label="${TOK[k][1]}: arrástrala a quien la tenga" title="${TOK[k][1]} · arrástrala">${TOK[k][0]}${free ? ` <span>${TOK[k][1]}</span>` : ''}</button>`;
  const tokensOf = p => (arrange ? '' : ['monarch', 'init'].filter(k => exOn(k) && st[k] === p.id).map(k => tokBtn(k, false)).join(''));
  const freeTokens = () => ['monarch', 'init'].filter(k => exOn(k) && !st[k]).map(k => tokBtn(k, true)).join('');
  let tok = null;
  root.addEventListener('pointerdown', e => {
    const b = e.target.closest && e.target.closest('[data-tok]'); if (!b || !st || !mine() || st.done) return;
    e.preventDefault(); e.stopPropagation();
    const g = document.createElement('div'); g.className = 'lf-tokg'; g.textContent = `${TOK[b.dataset.tok][0]} ${TOK[b.dataset.tok][1]}`;
    tok = { key: b.dataset.tok, x0: e.clientX, y0: e.clientY, moved: false, g, from: b.closest('.lf-p') };
    const move = ev => {
      if (!tok) return;
      if (!tok.moved && Math.hypot(ev.clientX - tok.x0, ev.clientY - tok.y0) > 8) { tok.moved = true; document.body.appendChild(tok.g); }
      if (!tok.moved) return;
      ev.preventDefault();
      tok.g.style.left = `${ev.clientX}px`; tok.g.style.top = `${ev.clientY}px`;
      const over = document.elementFromPoint(ev.clientX, ev.clientY), pe = over && over.closest('.lf-p[data-pid]');
      root.querySelectorAll('.lf-drop').forEach(x => x.classList.remove('lf-drop')); if (pe) pe.classList.add('lf-drop');
    };
    const up = ev => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      const t = tok; tok = null; t.g.remove(); root.querySelectorAll('.lf-drop').forEach(x => x.classList.remove('lf-drop'));
      if (!t.moved) { eggSay(`${TOK[t.key][1]}: arrástrala hasta quien la tenga`); return; }
      if (ev.type === 'pointercancel') return;
      const over = document.elementFromPoint(ev.clientX, ev.clientY), pe = over && over.closest('.lf-p[data-pid]');
      const pid = pe ? Number(pe.dataset.pid) : null;
      if (pid === st[t.key]) return;
      const x = { op: 'holder', key: t.key, pid: pid ? String(pid) : '' }; act(x, () => mut(x)); if (navigator.vibrate) navigator.vibrate(12);
    };
    window.addEventListener('pointermove', move, { passive: false }); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }, true);
  function tagsView(p, r = false) {
    const x = p.x || {}, t = [];
    if (p.poison) t.push(`<span class="${p.poison >= LIM().poison - 3 ? 'warn' : ''}" title="Veneno">☠ ${p.poison}</span>`);
    if (exOn('energy') && x.energy) t.push(`<span title="Energía">Energía ${x.energy}</span>`);
    if (exOn('exp') && x.exp) t.push(`<span title="Experiencia">Exp ${x.exp}</span>`);
    if (exOn('rad') && x.rad) t.push(`<span title="Radiación">☢ ${x.rad}</span>`);
    if (exOn('storm') && x.storm) t.push(`<span title="Tormenta">Tormenta ${x.storm}</span>`);
    if (exOn('ring') && x.ring) t.push(`<span title="El Anillo te tienta">Anillo ${x.ring}</span>`);
    if (exOn('bless') && x.bless) t.push('<span class="hold" title="Bendición de la ciudad">Bendición</span>');
    if (x.mull) t.push(`<span title="Mulligans">Mull ${x.mull}</span>`);
    for (const k of ((st && st.ex) || []).filter(k => /^c:/.test(k))) if (x[k]) t.push(`<span>${esc(exName(k))} ${x[k]}</span>`);
    return t.length ? `<button class="lf-tags" data-qcmd="${p.id}" data-qrot="${r ? 1 : 0}">${t.join('')}</button>` : '';
  }
  // Botón grande de «Pasar turno» en el centro de la mesa, girado hacia quien tiene el turno
  // Se coloca en una unión entre paneles, para no tapar el nombre ni las vidas de nadie
  function cpPos() {
    const n = st.players.length, topN = topNOf(n), rows = topN ? [topN, n - topN] : [n];
    const bounds = r => Array.from({ length: r - 1 }, (_, i) => (i + 1) / r);
    let pos = null;
    if (rows.length === 2) { const common = bounds(rows[0]).filter(x => bounds(rows[1]).some(y => Math.abs(x - y) < 1e-6)); if (common.length) pos = { x: common.sort((a, b) => Math.abs(a - 0.5) - Math.abs(b - 0.5))[0], y: 0.5 }; }
    if (!pos) {
      let best = null;
      rows.forEach((r, ri) => { for (const x of bounds(r)) { const d = Math.abs(x - 0.5); if (!best || d < best.d) best = { d, x, y: rows.length === 1 ? 0.5 : ri === 0 ? 0.25 : 0.75 }; } });
      pos = best || { x: 0.5, y: 0.5 };
    }
    return `left:${(pos.x * 100).toFixed(2)}%;top:${(pos.y * 100).toFixed(2)}%`;
  }
  // Botón grande en el centro de la mesa: «Pasar turno» (girado hacia quien tiene el turno) o, si aún no hay turnos, «Empezar turnos»
  // Deshacer y rehacer a los lados del botón del centro
  function centerUndo() {
    if (!mine() || arrange || raffle || st.done) return '';
    return `<button class="lf-cur undo" style="${cpPos()}" data-undo-last aria-label="Deshacer" title="Deshacer (como mucho, el último pasar turno)" ${canUndo() ? '' : 'disabled'}>↶</button>`
      + `<button class="lf-cur redo" style="${cpPos()}" data-redo aria-label="Rehacer" title="Rehacer" ${canRedo() ? '' : 'disabled'}>↷</button>`;
  }
  function centerPass(rotd) {
    if (!mine() || arrange || raffle || st.done) return '';
    if (!st.turn) return `<button class="lf-cpass start" style="${cpPos()}" data-turns aria-label="Empezar turnos"><b>Empezar turnos</b><small>quién empieza</small></button>`;
    const cur = st.players.find(p => p.id === st.turn.pid);
    if (!cur || cur.out || (dead(cur) && !dismissed.has(cur.id))) return '';
    const isTop = ordered().slice(0, topNOf(st.players.length)).some(p => p.id === cur.id);
    const flip = rotd(cur, isTop);
    const nx = nextPid();
    return `<button class="lf-cpass ${flip ? 'rot' : ''}" style="${cpPos()}" data-pass aria-label="Pasar turno${nx ? ` a ${esc(nameOfRaw(nx))}` : ''}"><b>Pasar turno</b>${nx ? `<small>a ${esc(nameOfRaw(nx))}</small>` : ''}</button>`;
  }
  function panel(p, i, rotd) {
    if (arrange) return arrangePanel(p, i, rotd);
    const isDead = dead(p) && !dismissed.has(p.id);
    const cmdMax = Math.max(0, ...Object.values(p.cmd));
    const bub = bubbles[p.id];
    const others = st.players.filter(x => x.id !== p.id && !sameTeam(x, p));
    const art = artOf(p);
    const own = CAS || (mine() && me.id === p.id);
    const myTurn = turnOn() && (st.turn.pid === p.id || matesOf(p).some(q => q.id === st.turn.pid)) && !p.out;
    const pass = ''; // «Pasar turno» va en grande en el centro de la mesa (centerPass)
    return `<section data-pid="${p.id}" class="lf-p c${i} ${TWO() ? `team t${p.team}` : ''} ${rotd ? 'rot' : ''} ${myTurn ? 'turn' : ''} ${p.out ? 'out' : ''} ${isDead ? 'dying' : ''} ${art ? 'art' : ''}" ${art ? `style="--art:url('${art.replace(/'/g, '%27')}')"` : ''}>
      <div class="lf-in">
        <header><span class="lf-nm"><button class="lf-nmb" data-pmenu="${p.id}" data-qrot="${rotd ? 1 : 0}" aria-label="Opciones de ${esc(p.name)}"><b>${esc(p.name)}</b><i class="lf-more" aria-hidden="true">⋯</i></button>${TWO() ? `<small class="lf-mate">con ${esc(matesOf(p).map(q => q.name).join(', '))}</small>` : ''}${taxBtn(p)}</span>${myTurn ? `<span class="lf-tts"><span class="lf-tt ${slowT() ? 'slow' : ''}">Vuelta ${st.turn.lap || 1} · <time data-tt>${mmss(turnMs())}</time></span>${comboTag()}${otTag()}</span>` : p.deck ? `<small>${esc(p.deck)}</small>` : ''}${tagsView(p, rotd)}${tokensOf(p)}</header>
        ${p.out ? `<div class="lf-out"><b>Eliminado</b><span>${p.killer ? `por ${nm(p.killer)}` : esc(HOW[p.how] || '')}</span>${!st.done && mine() ? `<button data-revive="${p.id}">Deshacer</button>` : ''}</div>`
        : isDead ? `<div class="lf-kill">${d6c() && mine() && pendingDead().length >= 2 ? `<button class="hot lf-tbsim" data-tbopen="sim">Han caído ${pendingDead().length} a la vez: desempate 1D6</button>` : ''}<b>¿Quién ha eliminado a ${esc(TWO() ? teamLabel(p) : p.name)}?</b><div>${(() => { const sug = st.lastHit && st.lastHit[p.id]; return [...others].sort((a, b) => (b.id === sug) - (a.id === sug)).map(o => `<button data-kill="${p.id}" data-by="${o.id}" class="${o.id === sug ? 'sug' : ''}">${esc(o.name)}${o.id === sug ? ' <small>último daño</small>' : ''}</button>`).join(''); })()}
            <button data-kill="${p.id}" data-by="" class="ghost">Se rinde</button></div><button data-alive="${p.id}" class="link">Aún sigue vivo</button></div>`
        : st.sudden ? `<div class="lf-sudden"><span>¿Quién le hace daño?</span><div>${others.filter(o => !o.out).map(o => `<button data-kill="${p.id}" data-by="${o.id}" data-how="dano">${esc(o.name)}</button>`).join('')}</div></div>`
        : `<div class="lf-life"><button class="lz minus" data-z="${p.id}" data-d="-1" aria-label="Quitar una vida a ${esc(p.name)}"><span>−</span></button>
            <b aria-live="polite">${p.life}</b>${bub ? `<em class="${bub.v > 0 ? 'up' : 'down'}">${bub.v > 0 ? '+' : ''}${bub.v}</em>` : waiting() && mine() ? '<small class="lf-tip">Empieza los turnos para apuntar</small>' : tip10 && mine() && !myTurn && p.id === tipPid ? '<small class="lf-tip">Mantén pulsado: ±5</small>' : ''}
            ${cmdGrid(p, rotd)}<button class="lz plus" data-z="${p.id}" data-d="1" aria-label="Sumar una vida a ${esc(p.name)}"><span>+</span></button></div>`}
        ${pass ? `<footer>${pass}</footer>` : ''}
      </div></section>`;
  }
  // Daño de comandante de un vistazo: una casilla por jugador, colocadas como en la mesa («yo» en mi sitio).
  // Al tocarla se abre una pantalla sencilla para apuntar quién te hace el daño
  // Las casillas van como está la mesa vista desde arriba; en un panel girado (o su pantalla) se dan la vuelta para que,
  // leyéndolas del revés, cada uno vea a los demás donde están sentados
  const rowsFor = r => (r ? tableRows.slice().reverse().map(x => x.slice().reverse()) : tableRows);
  const cmdOf = (p, o) => Math.max(p.cmd[o.id] || 0, p.cmd[`${o.id}b`] || 0);
  function cmdGrid(p, rotd) {
    if (st.players.length < 2 || arrange) return '';
    const lim = LIM().cmd;
    const cell = o => {
      const idx = st.players.indexOf(o);
      if (o.id === p.id) return `<span class="me">yo</span>`;
      if (sameTeam(o, p)) return `<span class="mate" title="Tu pareja">♥</span>`;
      const v = cmdOf(p, o);
      return `<span class="k${idx} ${v >= lim ? 'lethal' : v >= lim - 5 ? 'near' : ''} ${v ? '' : 'zero'}" title="De ${esc(o.name)}">${v}</span>`;
    };
    return `<button class="lf-cg" data-qcmd="${p.id}" data-qrot="${rotd ? 1 : 0}" aria-label="Daño de comandante que recibe ${esc(p.name)}">${rowsFor(rotd).map(r => `<span class="lf-cgr">${r.map(cell).join('')}</span>`).join('')}</button>`;
  }
  function qcmdView() {
    const p = st.players.find(x => x.id === qcmd.pid);
    if (!p) return '';
    const lim = LIM().cmd;
    const slot = (o, k) => { const key = k ? `${o.id}b` : o.id, v = p.cmd[key] || 0, ex = `data-pid="${p.id}" data-from="${o.id}" data-slot="${k}"`;
      return `<div class="lf-qs ${v >= lim ? 'lethal' : v >= lim - 5 ? 'near' : ''}">${dualOf(o) ? `<small>${esc(cmdNames(o)[k])}</small>` : ''}<button class="lf-qadd" data-op="cmd" ${ex} data-d="1" aria-label="Sumar 1 de ${esc(o.name)}"><b>${v}</b><small>+1</small></button><button class="lf-qsub" data-op="cmd" ${ex} data-d="-1" aria-label="Quitar 1 de ${esc(o.name)}">−</button></div>`; };
    const tile = o => {
      const idx = st.players.indexOf(o);
      if (o.id === p.id) return `<div class="lf-qt self"><b>${TWO() ? 'Vosotros' : 'Tú'}</b></div>`;
      if (sameTeam(o, p)) return `<div class="lf-qt self"><b>${esc(o.name)}</b><small>tu pareja</small></div>`;
      return `<div class="lf-qt k${idx}"><span class="lf-qn">${esc(o.name)}</span>${slot(o, 0)}${dualOf(o) ? slot(o, 1) : ''}</div>`;
    };
    // Veneno y contadores activados: mismos recuadros grandes (toca para sumar 1, «−» para quitar)
    const cnt = (label, op, ex, v, max, cls = '') => `<div class="lf-qt kx ${cls}"><span class="lf-qn">${label}</span><div class="lf-qs ${v >= max ? 'lethal' : v >= max - 3 && max < 999 ? 'near' : ''}"><button class="lf-qadd" data-op="${op}" ${ex} data-d="1"><b>${v}</b><small>+1</small></button><button class="lf-qsub" data-op="${op}" ${ex} data-d="-1" aria-label="Quitar 1">−</button></div></div>`;
    const xs = [cnt(`Veneno <small>(${LIM().poison} elimina)</small>`, 'poison', `data-pid="${p.id}"`, p.poison, LIM().poison, 'poi'),
      ...COUNTERS().filter(exOn).map(k => cnt(k === 'tax' ? `Impuesto <small>(cuesta +${2 * ((p.x || {}).tax || 0)})</small>` : esc(exName(k)), 'extra', `data-pid="${p.id}" data-key="${k}"`, (p.x || {})[k] || 0, 999))];
    const holds = ['monarch', 'init'].filter(exOn).map(k => st[k] === p.id ? `<button class="on" data-holder="${k}" data-hp="">${k === 'monarch' ? '♛ ' : ''}${HOLD[k]}: lo tiene · quitar</button>` : `<button data-holder="${k}" data-hp="${p.id}">${k === 'monarch' ? '♛ ' : ''}Darle ${k === 'monarch' ? 'el Monarca' : 'la Iniciativa'}</button>`).join('');
    return `<div class="lf-sheet lf-qc ${qcmd.rot ? 'rot' : ''}" role="dialog" aria-label="Daño y contadores de ${esc(p.name)}"><div class="lf-sh-in">
      <h2>Daño y contadores · ${esc(TWO() ? `pareja ${teamLabel(p)}` : p.name)}</h2>
      ${st.players.length > 1 ? `<h3>Comandante <small>· toca a quien te pega (${lim} de uno elimina${TWO() ? ' a la pareja' : ''}; también resta vida)</small></h3>
      <div class="lf-qg">${rowsFor(qcmd.rot).map(r => `<div class="lf-qrow">${r.map(tile).join('')}</div>`).join('')}</div>` : ''}
      <h3>Contadores</h3><div class="lf-qx">${xs.join('')}</div>
      ${holds ? `<div class="lf-turns lf-qh">${holds}</div>` : ''}
      <div class="lf-qfoot"><button class="link" data-sheet="${p.id}">De 5 en 5 y dos comandantes</button><button class="link" data-exsheet>Activar más contadores</button><button class="jbtn big" data-close-q>Hecho</button></div></div></div>`;
  }
  // Opciones en tres grupos: la partida, la mesa y la pantalla
  const installed = () => (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches)) || navigator.standalone;
  function menuView(canPlay) {
    const g = (t, items) => (items.filter(Boolean).length ? `<div class="lf-mg"><h4>${t}</h4><div>${items.filter(Boolean).join('')}</div></div>` : '');
    return `<div class="lf-menu">
      ${g('Partida', [
        HITS && '<button data-summary>Resumen de la partida</button>',
        '<button data-exsheet>Contadores extra</button>', '<button data-dice>Dados y moneda</button>',
        canPlay && `<button data-turns>${st.turn ? 'Corregir el turno' : 'Empezar turnos'}</button>`,
        canPlay && !st.sudden && !D6() && '<button data-sudden="1" class="hot">Muerte súbita</button>',
        D6() && canPlay && st.players.filter(p => !p.out).length > 1 && `<button data-tbopen="time" class="hot">Desempate 1D6 · se acabó el tiempo<small>${d6c() ? `Dado: ${d6c()} · ${esc(TB.CRIT[d6c()].name)}` : 'La tienda aún no ha tirado el dado'}</small></button>`,
        BETA && canPlay && `<button data-pause="${st.paused ? 0 : 1}">${st.paused ? 'Reanudar la partida' : 'Pausar la partida'}</button>`,
        BETA && canPlay && '<button data-endsheet>Terminar la partida…</button>',
        mine() && !st.done && `<button data-reset class="danger">${CAS ? 'Reiniciar' : 'Reiniciar contador'}</button>`,
        st.done && mine() && !info.reported && '<button data-reopen>Reabrir la mesa</button>'])}
      ${g('Mesa', [
        '<button data-arrange>Colocar jugadores</button>',
        CAS && '<button data-new>Cambiar jugadores</button>',
        CAS && (room ? '<button data-roomsh>Compartir partida (código)</button>' : '<button data-share-room>Compartir con otros móviles</button>'),
        !CAS && '<button data-whoami>Cambiar quién soy</button>'])}
      ${g('Pantalla', [
        `<button data-turn>${turnPref ? 'Usar en vertical' : 'Usar apaisado'}</button>`,
        document.fullscreenEnabled && '<button data-full>Pantalla completa</button>',
        `<button data-signs>${signs ? 'Ocultar − y +' : 'Mostrar − y +'}</button>`,
        `<button data-rot>${rot ? 'No girar los de enfrente' : 'Girar los de enfrente'}</button>`,
        installEv && '<button data-install>Instalar como app</button>',
        BETA && '<button data-beta-off>Salir de la versión de pruebas</button>'])}
      ${installed() ? '' : `<p class="small">Para que la pantalla no se apague y se vea a pantalla completa, instálalo: ${/iPhone|iPad|iPod/.test(navigator.userAgent) ? 'botón Compartir › «Añadir a pantalla de inicio» (no funciona en modo privado)' : 'menú del navegador › «Añadir a pantalla de inicio»'}.</p>`}</div>`;
  }
  // Menú de cada jugador (al tocar su nombre): todo lo que antes iba en botones debajo del panel
  function pmenuView() {
    const p = st.players.find(x => x.id === pmenu.pid);
    if (!p) return '';
    const own = CAS || (mine() && me.id === p.id), live = mine() && !p.out && !st.done, rq = `data-qrot="${pmenu.rot ? 1 : 0}"`;
    const items = [
      `<button data-qcmd="${p.id}" ${rq}><b>Daño y contadores</b><small>Comandante, veneno${(st.ex || []).length ? ' y extras' : ''}</small></button>`,
      live && !waiting() && `<button data-kp="${p.id}" ${rq}><b>Escribir vidas</b><small>Poner, sumar o restar un número</small></button>`,
      live && exOn('tax') && `<button data-tax="${p.id}"><b>Lanzar comandante</b><small>Impuesto: ahora cuesta +${2 * ((p.x || {}).tax || 0)}</small></button>`,
      live && BETA && !st.turn && `<button data-mull="${p.id}"><b>Mulligan</b><small>${(p.x || {}).mull || 0} hasta ahora</small></button>`,
      own && `<button data-art="${p.id}"><b>Fondo</b><small>Ilustración de una carta</small></button>`,
      live && !dead(p) && `<button data-kill-open="${p.id}" class="danger"><b>Eliminar o se rinde</b><small>Apunta quién lo ha eliminado</small></button>`];
    return `<div class="lf-sheet lf-qc lf-pm ${pmenu.rot ? 'rot' : ''}" role="dialog" aria-label="${esc(p.name)}"><div class="lf-sh-in">
      <h2>${esc(p.name)}</h2>${p.deck ? `<p class="small">${esc(p.deck)}</p>` : ''}
      <div class="lf-pmi">${items.filter(Boolean).join('')}</div>
      <button class="jbtn big" data-close-p>Cerrar</button></div></div>`;
  }
  // Teclado: escribir una cantidad y poner las vidas, sumarla o restarla
  function kpView() {
    const p = st.players.find(x => x.id === kp.pid);
    if (!p) return '';
    const n = Number(kp.v || 0), key = d => `<button data-kpd="${d}">${d}</button>`;
    return `<div class="lf-sheet lf-qc lf-kp ${kp.rot ? 'rot' : ''}" role="dialog" aria-label="Escribir vidas de ${esc(p.name)}"><div class="lf-sh-in">
      <h2>Vidas de ${esc(TWO() ? `la pareja ${teamLabel(p)}` : p.name)}: ${p.life}</h2>
      <output class="lf-kpo">${kp.v || '0'}</output>
      <div class="lf-kpk">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join('')}<button data-kpd="c" aria-label="Borrar">⌫</button>${key(0)}<button data-kpd="x" aria-label="Vaciar">C</button></div>
      <div class="lf-kpa"><button data-kpop="-" ${n ? '' : 'disabled'}>−${n}<small>Quedaría en ${p.life - n}</small></button><button data-kpop="=" ${kp.v ? '' : 'disabled'}>= ${n}<small>Poner en ${n}</small></button><button data-kpop="+" ${n ? '' : 'disabled'}>+${n}<small>Quedaría en ${p.life + n}</small></button></div>
      <button class="link lf-kpx" data-close-kp>Cancelar</button></div></div>`;
  }
  function sheetView() {
    const p = st.players.find(x => x.id === sheet);
    if (!p) return '';
    // Botones sueltos de 1 y de 5 (sin mantener pulsado: en algunos móviles se quedaba sumando solo)
    const bt = (op, extra, d) => `<button data-op="${op}" ${extra} data-d="${d}" aria-label="${d > 0 ? 'Sumar' : 'Restar'} ${Math.abs(d)}">${d > 0 ? '+' : '−'}${Math.abs(d)}</button>`;
    const row = (label, op, extra, val, max) => `<div class="lf-row"><span>${label}</span>${bt(op, extra, -5)}${bt(op, extra, -1)}<b class="${val >= max ? 'lethal' : ''}">${val}</b>${bt(op, extra, 1)}${bt(op, extra, 5)}</div>`;
    return `<div class="lf-sheet" role="dialog" aria-label="Daño a ${esc(p.name)}"><div class="lf-sh-in"><h2>Daño que recibe ${esc(TWO() ? `la pareja ${teamLabel(p)}` : p.name)}</h2>${TWO() ? '<p class="lf-shnote">En Dos Cabezas lo comparten: lo que recibe uno cuenta para los dos.</p>' : ''}
      <h3>Daño de comandante (${LIM().cmd} de un mismo comandante elimina${TWO() ? ' a la pareja' : ''})</h3>${st.players.filter(x => x.id !== p.id && !sameTeam(x, p)).map(o => dualOf(o)
        ? cmdNames(o).map((cn, k) => row(`de ${esc(o.name)} · ${esc(cn)}`, 'cmd', `data-pid="${p.id}" data-from="${o.id}" data-slot="${k}"`, p.cmd[k ? `${o.id}b` : o.id] || 0, LIM().cmd)).join('')
        : row(`de ${esc(o.name)}`, 'cmd', `data-pid="${p.id}" data-from="${o.id}" data-slot="0"`, p.cmd[o.id] || 0, LIM().cmd)).join('')}
      ${st.players.filter(o => o.id !== p.id && !/\s\+\s/.test(o.deck || '')).length ? `<details class="lf-dual"><summary>¿Alguien juega con dos comandantes (compañeros)?</summary><div class="lf-turns">${st.players.filter(o => o.id !== p.id && !/\s\+\s/.test(o.deck || '')).map(o => `<button data-dual="${o.id}" class="${o.dual ? 'on' : ''}">${esc(o.name)}: ${o.dual ? 'dos' : 'uno'}</button>`).join('')}</div></details>` : ''}
      <h3>Veneno (${LIM().poison} elimina${TWO() ? ' a la pareja; lo comparte con su pareja' : ''})</h3>${row('Contadores', 'poison', `data-pid="${p.id}"`, p.poison, LIM().poison)}
      ${COUNTERS().filter(exOn).map(k => `<h3>${esc(exName(k))}${k === 'tax' ? ` · cuesta +${2 * ((p.x || {}).tax || 0)}` : ''}</h3>${row(k === 'tax' ? 'Veces lanzado' : 'Contadores', 'extra', `data-pid="${p.id}" data-key="${k}"`, (p.x || {})[k] || 0, 999)}`).join('')}
      ${['monarch', 'init'].filter(exOn).map(k => `<h3>${HOLD[k]}</h3><div class="lf-turns">${st[k] === p.id ? `<button class="on" data-holder="${k}" data-hp="">${esc(p.name)} lo tiene · quitar</button>` : `<button data-holder="${k}" data-hp="${p.id}">Dárselo a ${esc(p.name)}</button>`}</div>`).join('')}
      <p class="small">El daño de comandante también resta vidas.${!(st.ex || []).length ? ' Impuesto, energía, experiencia, Monarca, Iniciativa y día/noche se activan en Opciones › Contadores extra.' : ''}</p><button class="jbtn big" data-close>Hecho</button></div></div>`;
  }
  // Fondo: cualquier ilustración (la búsqueda no cambia el comandante). En casual, el comandante va aparte y se comprueba que exista
  let cmdMsg = null;
  function artSheetView() {
    const p = st.players.find(x => x.id === artSheet);
    const a = arts[artSheet] || {};
    const cur = artOf(p);
    const showing = a.q || a.name;
    const sugs = m => (m.sug && m.sug.length ? `<span class="lf-sugs">${m.sug.map(n => `<button type="button" data-cmd-sug="${esc(n)}">${esc(n)}</button>`).join('')}</span>` : '');
    return `<div class="lf-sheet" role="dialog" aria-label="Fondo de ${esc(p.name)}"><div class="lf-sh-in"><h2>${CAS ? esc(p.name) : 'Tu fondo'}</h2>
      ${CAS ? `<h3>Comandante</h3><form class="lf-cmdr" data-cmdr="${p.id}"><input name="cmdr" list="lf-dl" data-sug="cmd" value="${esc(p.deck || '')}" placeholder="Comandante (A + B si son dos)" maxlength="160" autocomplete="off" aria-label="Comandante"><button>Guardar</button></form>
        ${cmdMsg && cmdMsg.pid === p.id ? `<p class="lf-cerr">${esc(cmdMsg.msg)}${sugs(cmdMsg)}</p>` : ''}` : ''}
      <h3>Ilustración de fondo</h3>
      <form class="lf-cmdr" data-artq="${p.id}"><input name="artq" list="lf-dl" data-sug="any" value="${esc(a.q || '')}" placeholder="Busca cualquier carta" maxlength="120" autocomplete="off" aria-label="Buscar ilustración"><button>Buscar</button></form>
      ${!showing ? `<p class="small">${CAS ? 'Pon el comandante para ver sus ilustraciones, o busca cualquier carta.' : 'Busca cualquier carta, o di tu comandante en la página del torneo («Tu mazo y comandante») para ver las suyas.'}</p>`
      : !a.all ? '<p>Buscando ilustraciones…</p>'
      : !a.all.length ? `<p>No encuentro ilustraciones de «${esc(showing)}».</p>`
      : `<p class="small">Ilustraciones de <b>${esc(showing)}</b>${a.q && a.name && a.q !== a.name ? ` · <button type="button" class="link" data-art-back>ver las de ${esc(a.name)}</button>` : ''}. Todos los de la mesa verán la que elijas.</p>
        <div class="lf-arts">${a.all.map(x => `<button data-pick-art="${esc(x.url)}" class="${cur === x.url ? 'on' : ''}" title="${esc(x.set)} · ${esc(x.artist)}"><img src="${esc(x.url)}" alt="" loading="lazy"><span>${esc(x.set)}</span></button>`).join('')}</div>`}
      <button class="lf-noart ${!cur ? 'on' : ''}" data-pick-art="">Sin ilustración (solo color)</button>
      <button class="jbtn big" data-close-art>Hecho</button></div></div>`;
  }
  async function searchArt(pid, q) {
    arts[pid] = { ...(arts[pid] || {}), q, all: null }; render();
    try { const j = await (await fetch(`${B}/vidas/artes.json?q=${encodeURIComponent(q)}`)).json(); arts[pid].q = j.name || q; arts[pid].all = j.all || []; }
    catch (e) { arts[pid].all = []; }
    render();
  }
  // Comprueba el comandante (o la pareja «A + B») contra la base de cartas; sin conexión se acepta tal cual
  async function checkCmd(txt) {
    const out = [];
    for (const part of txt.split(/\s*\+\s*/).filter(Boolean)) {
      let j;
      try { j = await (await fetch(`${B}/vidas/carta.json?cmd=1&q=${encodeURIComponent(part)}`)).json(); } catch (e) { out.push(part); continue; }
      if (j.name) out.push(j.name);
      else if (j.sug && j.sug.length === 1) out.push(j.sug[0].name);
      else return { ok: false, msg: j.sug && j.sug.length ? `«${part}»: ¿cuál de estos?` : `No encuentro «${part}» como comandante.`, sug: (j.sug || []).slice(0, 5).map(x => x.name) };
    }
    return { ok: true, name: out.join(' + ') };
  }
  let exSheet = false, dice = null, raffle = null, survey = null;
  // ---------- Desempate 1D6 (reglamento Budget · 1D6) ----------
  // Al empezar el torneo (o la partida casual) se tira 1D6: ese criterio ordena a los que caen a la vez o siguen vivos al acabar el tiempo.
  // Si siguen empatados, otro dado (otro criterio) solo entre ellos.
  const TB = window.TieBreak;
  let tb = null, d6intro = false;
  const D6 = () => (TB && !TWO() ? (CAS ? (st && st.d6) || null : (info && info.d6) || null) : null);
  const d6c = () => { const d = D6(); return d && d.crit ? Number(d.crit) : null; };
  const pendingDead = () => (st ? st.players.filter(p => dead(p) && !p.out && !dismissed.has(p.id)) : []);
  const tbKey = ids => ids.slice().sort((a, b) => a - b).join(',');
  function lifeBeforeHit(p, hs) {
    for (const h of hs || []) {
      if (h.undone) continue;
      if (h.kind === 'life' && h.pid === p.id) return CAS ? h.before : h.lifeBefore != null ? h.lifeBefore : p.life;
      if (h.kind === 'cmd' && h.pid === p.id) return CAS ? p.life + h.d : h.lifeBefore != null ? h.lifeBefore : p.life;
      if (h.kind === 'fx') { const d = CAS ? ((h.fx && h.fx.changes) || []).find(c => c.pid === p.id) : null; const v = CAS ? d && d.life : (h.fxLife || {})[p.id]; if (v) return p.life - v; }
    }
    return p.life;
  }
  async function openTb(kind, ids) {
    if (!d6c()) { err = 'La tienda aún no ha tirado el dado del desempate.'; render(); return; }
    menu = false; pmenu = null;
    tb = { kind, ids: ids.map(Number), ref: null, life: {}, counts: {}, extra: {}, anim: 'base' };
    if (kind === 'sim') {
      const alive = st.players.filter(p => !p.out && !tb.ids.includes(p.id));
      const lh = st.lastHit || {}, guessRef = tb.ids.map(id => lh[id]).find(x => x && alive.some(a => a.id === x));
      tb.ref = guessRef || (st.turn && alive.some(a => a.id === st.turn.pid) ? st.turn.pid : (alive[0] || {}).id) || null;
      let hs = CAS ? st.hist || [] : [];
      if (!CAS) { try { const j = await (await fetch(`${B}/commander/${id}/vidas/${pod.id}/historial.json`, { cache: 'no-store' })).json(); hs = j.items || []; } catch (e) { hs = []; } }
      for (const pid of tb.ids) { const p = st.players.find(x => x.id === pid); tb.life[pid] = lifeBeforeHit(p, hs); }
    } else tb.ref = (st.turn && st.turn.played && st.turn.played[0]) || (ordered()[0] || {}).id || null;
    render();
  }
  // Calcula las filas (de mejor a peor), lo que falta por escribir y si ya está resuelto
  function tbCalc() {
    const base = d6c(), need = [], rows = [];
    const ctx = c => ({ ring: ordered().map(p => p.id), ref: tb.ref, life: tb.kind === 'sim' ? tb.life : {}, counts: tb.counts[c] || {} });
    const miss = TB.missing(base, st, tb.ids, ctx(base));
    if (miss.length) return { rows: null, need: [{ crit: base, ids: tb.ids }] };
    const walk = (ids, crits, n) => {
      if (ids.length < 2) { rows.push({ ids, crits }); return; }
      const list = tb.extra[tbKey(ids)] || [];
      if (n >= list.length) { rows.push({ ids, crits, tie: true }); return; }
      const c = list[n];
      if (TB.missing(c, st, ids, ctx(c)).length) { need.push({ crit: c, ids }); rows.push({ ids, crits: [...crits, c], tie: true, wait: c }); return; }
      const gs = TB.groups(c, st, ids, ctx(c));
      if (gs.length === 1) walk(ids, [...crits, c], n + 1); else gs.forEach(g => walk(g, [...crits, c], 0));
    };
    TB.groups(base, st, tb.ids, ctx(base)).forEach(g => walk(g, [base], 0));
    return { rows, need, ctx };
  }
  const dieEl = (n, cls = '') => `<span class="lf-die ${cls}" aria-hidden="true">${n || '?'}</span>`;
  function tbView() {
    const base = d6c(), C6 = TB.CRIT[base], calc = tbCalc(), name = pid => esc(nameOfRaw(pid));
    const alive = st.players.filter(p => !p.out && !tb.ids.includes(p.id));
    const off = tb.kind === 'sim' ? alive.length : 0;
    const chips = (list, sel, attr) => `<div class="lf-turns">${list.map(p => `<button ${attr}="${p.id}" class="${p.id === sel ? 'on' : ''}">${esc(p.name)}</button>`).join('')}</div>`;
    const usesTurn = [base, ...Object.values(tb.extra).flat()].includes(1);
    const refRow = tb.kind === 'sim' ? `<div class="lf-tbq"><span>¿Quién los ha eliminado?</span>${chips(alive, tb.ref, 'data-tbref')}</div>`
      : usesTurn ? `<div class="lf-tbq"><span>¿Quién empezó la partida?</span>${chips(ordered(), tb.ref, 'data-tbref')}</div>` : '';
    // Datos a mano (permanentes, fuentes de maná): se ven siempre que su criterio esté en juego, para poder corregirlos
    const man = []; const addMan = (c, ids) => { if (TB.CRIT[c] && TB.CRIT[c].manual) { const m = man.find(x => x.crit === c); if (m) ids.forEach(i => { if (!m.ids.includes(i)) m.ids.push(i); }); else man.push({ crit: c, ids: ids.slice() }); } };
    addMan(base, tb.ids); Object.entries(tb.extra).forEach(([k, l]) => l.forEach(c => addMan(c, k.split(',').map(Number))));
    const inputs = man.map(nd => `<div class="lf-tbq"><span>${dieEl(nd.crit, 'sm')} ${esc(TB.CRIT[nd.crit].ask || TB.CRIT[nd.crit].name)}</span><div class="lf-tbin">${nd.ids.map(pid => `<label>${name(pid)}<input name="tbc_${nd.crit}_${pid}" type="number" inputmode="numeric" min="0" max="999" value="${esc(String(((tb.counts[nd.crit] || {})[pid]) ?? ''))}" data-tbc="${nd.crit}" data-pid="${pid}"></label>`).join('')}</div></div>`).join('');
    const lifeIn = tb.kind === 'sim' && [base, ...Object.values(tb.extra).flat()].includes(2) ? `<div class="lf-tbq"><span>Vidas justo antes del daño <small>(revisadlas)</small></span><div class="lf-tbin">${tb.ids.map(pid => `<label>${name(pid)}<input name="tbl_${pid}" type="number" inputmode="numeric" min="-99" max="999" value="${esc(String(tb.life[pid] ?? ''))}" data-tbl="${pid}"></label>`).join('')}</div></div>` : '';
    let place = off;
    const shown = (crit, pid) => TB.value(crit, st, pid, calc.ctx(crit)).show;
    const res = calc.rows ? `<ol class="lf-tbres">${calc.rows.map(r => {
      const last = r.crits[r.crits.length - 1];
      if (!r.tie) { place++; return `<li><b>${place}º</b><span>${name(r.ids[0])}</span><small>${r.crits.length > 1 ? dieEl(last, 'sm') : ''}${esc(shown(last, r.ids[0]))}</small></li>`; }
      const from = place + 1; place += r.ids.length;
      return `<li class="tie"><b>${from}º–${place}º</b><span>Empate: ${r.ids.map(name).join(', ')}</span>${r.wait ? `<small>${dieEl(r.wait, 'sm')} faltan datos</small>` : `<button class="hot" data-tbroll="${tbKey(r.ids)}">🎲 Otro dado</button>`}</li>`;
    }).join('')}</ol>` : '';
    const extraNote = Object.entries(tb.extra).map(([k, l]) => l.map(c => `${dieEl(c, `sm ${tb.anim === k ? 'roll' : ''}`)} ${esc(TB.CRIT[c].name)} entre ${k.split(',').map(x => name(Number(x))).join(' y ')}`).join('<br>')).join('<br>');
    const ready = calc.rows && !calc.rows.some(r => r.tie) && (tb.kind !== 'sim' || tb.ref);
    return `<div class="lf-sheet lf-tb" role="dialog" aria-label="Desempate 1D6"><div class="lf-sh-in"><h2>Desempate 1D6</h2>
      <div class="lf-tbd">${dieEl(base, tb.anim === 'base' ? 'roll' : '')}<div><b>${esc(C6.name)}</b><small>${esc(C6.help)}</small></div></div>
      <p class="small">${tb.kind === 'sim' ? `Han caído a la vez: <b>${tb.ids.map(name).join(', ')}</b>. Quedan por detrás de los que siguen vivos; el dado decide su orden.` : `Se acabó el tiempo con <b>${tb.ids.map(name).join(', ')}</b> en pie. El dado decide los puestos.`}</p>
      ${refRow}${lifeIn}${inputs}${res}${extraNote ? `<p class="small lf-tbx">${extraNote}</p>` : ''}
      <div class="lf-endb"><button class="jbtn big" data-tbok ${ready ? '' : 'disabled'}>Aplicar puestos</button><button class="jbtn big ghost" data-tbno>Cancelar</button></div>
      <p class="small">Empates persistentes: se tira otro dado solo entre los empatados y se aplica ese otro criterio (nunca uno que ya se haya usado con ellos).</p></div></div>`;
  }
  async function applyTb() {
    const calc = tbCalc(); if (!calc.rows || calc.rows.some(r => r.tie)) return;
    const order = TB.order(calc.rows), k = tb.kind, ref = tb.ref;
    tb = null; render();
    // De peor a mejor: el primero en caer queda el último
    const worstFirst = (k === 'sim' ? order : order.slice(1)).slice().reverse();
    for (const pid of worstFirst) {
      const p = st.players.find(x => x.id === pid); if (!p || p.out) continue;
      const by = k === 'sim' ? ref : '';
      const how = k === 'sim' ? (Math.max(p.cmd[by] || 0, p.cmd[`${by}b`] || 0) >= LIM().cmd ? 'comandante' : p.poison >= LIM().poison ? 'veneno' : 'dano') : 'desempate';
      await act({ op: 'kill', pid, killer: by, how }, () => { p.out = true; p.killer = by ? Number(by) : null; p.how = how; p.ord = st.players.filter(x => x.out).length; });
    }
  }
  const d6introView = () => { const c = d6c(), C6 = c && TB.CRIT[c]; return `<div class="lf-sheet lf-tb" role="dialog" aria-label="Dado del desempate"><div class="lf-sh-in"><h2>Dado del desempate</h2>
    <div class="lf-tbd">${dieEl(c, 'roll big')}<div><b>${C6 ? esc(C6.name) : ''}</b><small>${C6 ? esc(C6.help) : ''}</small></div></div>
    <p class="small">Si alguien elimina a varios a la vez, o se acaba el tiempo con varios vivos, los puestos se deciden así. Lo tenéis en Opciones › Desempate.</p>
    <div class="lf-endb"><button class="jbtn big" data-d6ok>Entendido</button></div></div></div>`; };
  // Encuesta: ¿el mazo de cada rival cuadraba con el bracket del torneo? (lo ve solo la tienda)
  function surveyView() {
    const opts = [['ok', 'Bien'], ['up', 'Más fuerte'], ['down', 'Más flojo']];
    return `<div class="lf-sheet" role="dialog" aria-label="Encuesta de bracket"><div class="lf-sh-in"><h2>¿Cada mazo era del bracket del torneo?</h2>
      <p class="small">Solo lo ve la tienda, para revisar mazos que no cuadran. No hace falta contestar todo.</p>
      ${st.players.filter(p => p.id !== me.id).map(p => `<div class="lf-svr"><span><b>${esc(p.name)}</b>${p.deck ? `<small>${esc(p.deck)}</small>` : ''}</span>
        <div class="lf-seg2">${opts.map(([v, t]) => `<button data-sv="${p.id}" data-v="${v}" class="${survey[p.id] === v ? 'on' : ''}">${t}</button>`).join('')}</div></div>`).join('')}
      <div class="lf-endb"><button class="jbtn big" data-sv-send>Enviar</button><button class="jbtn big ghost" data-sv-close>Ahora no</button></div></div></div>`;
  }
  function exSheetView() {
    const all = [['tax', 'Impuesto de comandante'], ['energy', 'Energía'], ['exp', 'Experiencia'], ['monarch', 'Monarca'], ['init', 'Iniciativa'], ['day', 'Día y noche'],
      ...(BETA ? [['rad', 'Radiación'], ['storm', 'Tormenta'], ['ring', 'El Anillo te tienta'], ['bless', 'Bendición de la ciudad'], ...((st.ex || []).filter(k => /^c:/.test(k)).map(k => [k, exName(k) + ' (propio)']))] : [])];
    return `<div class="lf-sheet" role="dialog" aria-label="Contadores extra"><div class="lf-sh-in"><h2>Contadores extra</h2>
      <p class="small">Activa solo los que uséis. Salen en el panel de cada jugador (toca para cambiarlos) y todos los de la mesa los ven.</p>
      <div class="lf-exl">${all.map(([k, t]) => `<label class="lf-chk"><input type="checkbox" data-exk="${esc(k)}" ${exOn(k) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div>
      ${BETA ? '<form class="lf-exadd" data-exadd><input name="n" maxlength="18" placeholder="Contador propio (p. ej. Sacrificios)" autocomplete="off"><button>Añadir</button></form>' : ''}
      <button class="jbtn big" data-close-ex>Hecho</button></div></div>`;
  }
  function diceView() {
    return `<div class="lf-sheet" role="dialog" aria-label="Dados"><div class="lf-sh-in lf-dice"><h2>Dados y moneda</h2>
      <div class="lf-dres ${dice && dice.rolling ? 'rolling' : ''}" aria-live="polite">${dice ? esc(dice.v) : '—'}</div>
      <div class="lf-turns"><button data-roll="20">d20</button><button data-roll="6">d6</button><button data-roll="coin">Moneda</button></div>
      <button class="jbtn big" data-close-dice>Cerrar</button></div></div>`;
  }
  function roll(k) {
    const pick = () => (k === 'coin' ? (Math.random() < 0.5 ? 'Cara' : 'Cruz') : String(1 + Math.floor(Math.random() * Number(k))));
    let n = 0; dice = { v: pick(), rolling: true }; render();
    const it = setInterval(() => {
      n++; const el = root.querySelector('.lf-dres'); if (el) el.textContent = pick();
      if (n >= 12) { clearInterval(it); dice = { v: pick(), rolling: false }; if (navigator.vibrate) navigator.vibrate(20); render(); }
    }, 70);
  }
  // Sorteo de quién empieza: va pasando por los paneles, frena y se queda en uno
  function runRaffle() {
    const alive = ring().filter(p => !p.out && !(TWO() && matesOf(p).some(q => q.seat < p.seat && !q.out)));
    if (!alive.length || raffle) return;
    const win = alive[Math.floor(Math.random() * alive.length)];
    const steps = alive.length * 3 + alive.indexOf(win);
    turnSheet = false; render();
    let i = 0;
    raffle = true;
    const tick = () => {
      root.querySelectorAll('.lf-p.raffle').forEach(e => e.classList.remove('raffle'));
      const el = root.querySelector(`.lf-p[data-pid="${alive[i % alive.length].id}"]`); if (el) el.classList.add('raffle');
      if (i >= steps) {
        raffle = null;
        if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
        setTimeout(() => act({ op: 'turn', pid: win.id }, () => { st.turn = { pid: win.id, n: 1, lap: 1, played: [win.id], at: Date.now() + skew }; }), 700);
        return;
      }
      i++;
      setTimeout(tick, 70 + Math.pow(i / steps, 3) * 380);
    };
    tick();
  }
  // Turnos extra cuando se acaba el tiempo de ronda (solo torneo)
  // Modo «vuelta» (por defecto): al acabar el tiempo se termina la vuelta; con el último jugador de la vuelta se puede pasar a muerte súbita
  const timeOver = () => { const c = clockTxt(); return !!(c && c.over); };
  const lapDone = () => !st.turn || st.players.filter(p => !p.out && !(TWO() && matesOf(p).some(q => q.seat < p.seat && !q.out))).every(p => (st.turn.played || [st.turn.pid]).includes(p.id));
  const lapMode = () => !CAS && (info.timeMode || 'lap') === 'lap';
  const d6Time = () => !CAS && info.timeMode === 'd6';
  function otInfo() {
    if (lapMode() || d6Time()) return null;
    if (CAS || !info.extraTurns || !st.turn) return null;
    const c = clockTxt();
    if (st.ot) { const k = st.turn.n - st.ot.base; return { k, of: info.extraTurns, over: k > info.extraTurns }; }
    return c && c.over ? { k: 0, of: info.extraTurns } : null;
  }
  const otTag = () => {
    if (d6Time()) return timeOver() && st.turn ? `<span class="lf-combo ${st.ot ? 'no' : 'ot'}">${st.ot ? 'Tiempo cumplido: desempate 1D6' : 'Tiempo: terminad este turno; después, desempate 1D6'}</span>` : '';
    if (lapMode()) return timeOver() && !st.sudden && st.turn ? `<span class="lf-combo ${lapDone() ? 'no' : 'ot'}">${lapDone() ? 'Último turno de la vuelta: después, muerte súbita' : 'Tiempo: terminad la vuelta'}</span>` : '';
    const o = otInfo(); if (!o) return '';
    return `<span class="lf-combo ${o.over ? 'no' : 'ot'}">${o.k === 0 ? `Tiempo: acaba este turno y quedan ${o.of} extra` : o.over ? 'Sin turnos extra: se acaba la partida' : `Turno extra ${o.k} de ${o.of}`}</span>`; };
  // Tarjeta para compartir el resultado
  async function shareCard() {
    const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const alive = st.players.filter(p => !p.out);
    const order = st.done ? st.done.order.map(id => st.players.find(p => p.id === id)) : [...alive, ...st.players.filter(p => p.out).sort((a, b) => b.ord - a.ord)];
    const win = order[0];
    g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H);
    const art = artOf(win);
    let hasArt = false;
    if (art) {
      try {
        const img = await new Promise((ok, ko) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => ok(im); im.onerror = ko; im.src = art; setTimeout(ko, 4000); });
        const r = Math.max(W / img.width, 620 / img.height); g.drawImage(img, (W - img.width * r) / 2, 0, img.width * r, img.height * r); hasArt = true;
      } catch (e) { /* sin ilustración */ }
    }
    const gr = g.createLinearGradient(0, 200, 0, 640); gr.addColorStop(0, 'rgba(13,13,13,0)'); gr.addColorStop(1, '#0d0d0d'); g.fillStyle = gr; g.fillRect(0, 0, W, 640);
    g.fillStyle = '#f47700'; g.fillRect(0, 0, W, 14);
    const font = (w, px) => `${w} ${px}px Inter, Roboto, "Segoe UI", Arial, sans-serif`;
    const fit = (txt, w, px, max) => { let s = px; g.font = font(w, s); while (g.measureText(txt).width > max && s > 20) { s -= 2; g.font = font(w, s); } return s; };
    const dy = hasArt ? 0 : -300 + Math.max(0, (6 - order.length) * 40);
    const wtxt = TWO() ? `¡${teamLabel(win)} ganan!` : `¡${win.name} gana!`;
    g.fillStyle = '#fff'; fit(wtxt, 800, 92, W - 120); g.fillText(wtxt, 60, 560 + dy);
    if (win.deck) { g.fillStyle = '#f47700'; fit(win.deck, 600, 40, W - 120); g.fillText(win.deck, 60, 620 + dy); }
    let y = 720 + dy;
    order.forEach((p, i) => {
      g.fillStyle = (TWO() ? p.team === win.team : !i) ? '#2a1600' : '#1c1c1c'; g.fillRect(60, y - 52, W - 120, 96);
      const won = TWO() ? p.team === win.team : !i;
      g.fillStyle = won ? '#f47700' : '#999'; g.font = font(800, 44); g.fillText(TWO() ? (won ? '1º' : '2º') : `${i + 1}º`, 90, y + 12);
      g.fillStyle = '#fff'; fit(p.name, 700, 40, 520); g.fillText(p.name, 190, y);
      g.fillStyle = '#aaa'; const sub = [p.deck, p.out ? (p.killer ? `eliminado por ${nameOfRaw(p.killer)}` : (HOW[p.how] || 'eliminado')) : `${p.life} vidas`].filter(Boolean).join(' · ');
      fit(sub, 400, 26, W - 260); g.fillText(sub, 190, y + 34);
      y += 116;
    });
    const t0 = st.startedAt, t1 = (st.done && st.done.at) || Date.now();
    const meta = [t0 ? `Duración ${mmss(t1 - t0).replace(/^(\d+):(\d+)$/, (m, a, b) => (a >= 60 ? `${Math.floor(a / 60)} h ${a % 60} min` : `${a} min`))}` : '', st.turn ? `${st.turn.lap || 1} ${(st.turn.lap || 1) === 1 ? 'vuelta' : 'vueltas'}` : ''].filter(Boolean).join(' · ');
    g.fillStyle = '#bbb'; g.font = font(500, 30); g.fillText(meta, 60, H - 110);
    g.fillStyle = '#f47700'; g.font = font(800, 34); g.fillText((window.__STORE || 'Júpiter Juegos'), 60, H - 56);
    g.fillStyle = '#777'; g.font = font(500, 26); const tag = 'Contador de vidas'; g.fillText(tag, W - 60 - g.measureText(tag).width, H - 56);
    const blob = await new Promise(ok => { try { c.toBlob(ok, 'image/png'); } catch (e) { ok(null); } });
    if (!blob) { err = 'No se pudo crear la imagen'; render(); return; }
    const file = new File([blob], 'partida.png', { type: 'image/png' });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: `¡${win.name} gana!` }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'partida.png'; document.body.appendChild(a); a.click(); a.remove();
  }
  const nameOfRaw = pid => ((st.players.find(p => p.id === Number(pid))) || {}).name || '—';
  function statsView() {
    const ts = st.tstats || {};
    const rows = st.players.filter(p => ts[p.id] && ts[p.id].n).map(p => { const t = ts[p.id]; return `<tr><td>${esc(p.name)}</td><td>${t.n}</td><td>${mmss(t.ms / t.n)}</td><td>${mmss(t.max)}</td><td>${mmss(t.ms)}</td></tr>`; });
    return rows.length ? `<h3>Tiempo por jugador</h3><table class="lf-ts"><thead><tr><th></th><th>Turnos</th><th>Media</th><th>Más largo</th><th>Total</th></tr></thead><tbody>${rows.join('')}</tbody></table>` : '';
  }
  function turnSheetView() {
    const alive = st.players.filter(p => !p.out).sort((a, b) => a.seat - b.seat);
    return `<div class="lf-sheet" role="dialog" aria-label="Turnos"><div class="lf-sh-in"><h2>${st.turn ? '¿De quién es el turno?' : '¿Quién empieza?'}</h2>
      <p class="small">«Pasar turno» va al siguiente en el sentido de las agujas del reloj, según estéis colocados en la pantalla. La vuelta sube cuando vuelve a tocarle a quien ya ha jugado${info.comboLap ? `. ${esc(comboRule())}` : ''}.</p>
      ${!st.turn ? '<button class="jbtn big lf-raf" data-raffle>Sortear quién empieza</button>' : ''}
      ${TWO() ? '<p class="small">Dos Cabezas: el turno es de la pareja (fases juntas). La pareja que empieza no roba en su primer turno.</p>' : ''}
      <div class="lf-turns">${(TWO() ? alive.filter(p => !matesOf(p).some(q => q.seat < p.seat && !q.out)) : alive).map(p => `<button data-turn-to="${p.id}" class="${st.turn && (st.turn.pid === p.id || matesOf(p).some(q => q.id === st.turn.pid)) ? 'on' : ''}">${esc(TWO() ? teamLabel(p) : p.name)}</button>`).join('')}</div>
      ${BETA && st.turn ? `<div class="lf-turns"><button data-xturn>Turno extra para ${esc(TWO() ? teamLabel(st.players.find(q => q.id === st.turn.pid) || {}) : nameOfRaw(st.turn.pid))}</button></div>` : ''}
      ${st.turn ? `<div class="lf-row"><span>Vuelta</span><button data-lap="-1">−</button><b>${st.turn.lap || 1}</b><button data-lap="1">+</button></div>` : ''}
      ${statsView()}
      ${st.turn ? '<button class="lf-noart" data-turn-off>Quitar los turnos</button>' : ''}
      <button class="jbtn big" data-close-turn>Cerrar</button></div></div>`;
  }
  const hhmmss = t => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  async function loadHist() {
    if (CAS) { hist = (st.hist || []).slice(); render(); return; }
    try { const j = await (await fetch(`${B}/commander/${id}/vidas/${pod.id}/historial.json`, { cache: 'no-store' })).json(); hist = j.items || []; } catch (e) { hist = hist || []; }
    render();
  }
  function histView() {
    const first = CAS ? casUndoable() : (hist || []).find(h => h.canUndo);
    return `<div class="lf-sheet" role="dialog" aria-label="Historial de la mesa"><div class="lf-sh-in"><h2>Historial de la mesa</h2>
      <p class="small">Los toques seguidos sobre el mismo contador se juntan en un apunte (si das 5 y quitas 1, queda −4). Se guarda todo por si hay alguna duda.</p>
      ${!hist ? '<p>Cargando…</p>' : !hist.length ? '<p>Aún no hay cambios.</p>' : `<ol class="lf-hist">${hist.map(h => `<li class="${h.undone ? 'undone' : ''} k-${h.kind}"><time>${hhmmss(h.updated || h.at)}</time><span>${esc(h.txt)}${h.turn ? `<small class="tn">${esc(h.turn)}</small>` : ''}</span><small class="by">${h.by ? esc(h.by) : ''}</small>
        ${mine() && first && h.id === first.id && !st.done ? `<button data-undo="${h.id}">Deshacer</button>` : '<i></i>'}</li>`).join('')}</ol>`}
      <button class="jbtn big" data-close-hist>Cerrar</button></div></div>`;
  }
  function endView() {
    const sumBtn = HITS ? `<button class="link lf-sumb" data-summary>Ver resumen de la partida</button>${store.get(rateKey()) ? '' : '<button class="link lf-sumb" data-rate>Valorar la partida</button>'}` : '';
    if (st.done && st.done.draw) return `<div class="lf-end done">${sumBtn}<b>Empate</b><span>La partida acaba sin ganador.</span><div class="lf-endb"><button class="jbtn big" data-rematch>Revancha</button><button class="jbtn big ghost" data-new>Cambiar jugadores</button></div></div>`;
    const alive = st.players.filter(p => !p.out);
    if (st.done) {
      const wt = TWO() ? st.players.find(p => p.id === st.done.order[0]) : null;
      const ord = wt ? `Ganan ${esc(teamLabel(wt))} · pierden ${esc(st.players.filter(p => p.team !== wt.team).map(p => p.name).join(' y '))}` : st.done.order.map((pid, i) => `${i + 1}º ${nm(pid)}`).join(' · ');
      return `<div class="lf-end done">${sumBtn}<b>${info.reported || st.done.auto ? 'Resultado anotado ✔' : 'Resultado enviado'}</b><span>${ord}</span>${!info.reported && !st.done.auto ? '<small>Falta que lo confirme la tienda.</small>' : ''}
        ${mine() && !store.get(`mt_vote_${pod.id}`) ? '<button class="jbtn big lf-raf" data-survey>¿Los mazos eran del bracket? (10 s)</button>' : ''}
        <button class="link" data-share>Compartir imagen</button><a href="${B}/commander/${id}">Volver al torneo</a></div>`;
    }
    if (TWO() && alive.length && alive.every(p => p.team === alive[0].team) && !st.players.some(p => dead(p) && !dismissed.has(p.id))) {
      return `<div class="lf-end">${sumBtn}<b>¡${esc(teamLabel(alive[0]))} ganan ${CAS ? 'la partida' : 'la mesa'}!</b>${CAS ? '<div class="lf-endb"><button class="jbtn big" data-rematch>Revancha</button><button class="jbtn big ghost" data-new>Cambiar jugadores</button><button class="jbtn big ghost" data-share>Compartir</button></div>'
        : mine() ? '<button class="jbtn big" data-finish="">Enviar resultado</button>' : '<small>Uno de la mesa tiene que enviar el resultado.</small>'}</div>`;
    }
    if (alive.length === 1 && !st.players.some(p => dead(p) && !dismissed.has(p.id))) {
      return `<div class="lf-end">${sumBtn}<b>¡${esc(alive[0].name)} gana ${CAS ? 'la partida' : 'la mesa'}!</b><span>${[alive[0], ...st.players.filter(p => p.out).sort((a, b) => b.ord - a.ord)].map((p, i) => `${i + 1}º ${esc(p.name)}`).join(' · ')}</span>
        ${CAS ? (S.league ? (st.league ? `<p class="small">Registrada para la liga: <a href="${esc(st.league)}" target="_blank" rel="noopener">confirmadla cada uno</a></p>` : '<button class="jbtn big lf-raf" data-league>Registrar para la liga casual</button>') : '') + '<div class="lf-endb"><button class="jbtn big" data-rematch>Revancha</button><button class="jbtn big ghost" data-new>Cambiar jugadores</button><button class="jbtn big ghost" data-share>Compartir</button></div>'
        : mine() ? '<button class="jbtn big" data-finish="">Enviar resultado</button>' : '<small>Uno de la mesa tiene que enviar el resultado.</small>'}</div>`;
    }
    if (st.sudden) {
      return `<div class="lf-end sudden"><span><b>Muerte súbita:</b> el primer daño de un rival elimina. Pagar vidas o dañarte a ti mismo no mata.</span>${mine() ? '<button class="link" data-sudden="0">Quitar</button>' : ''}</div>`;
    }
    return '';
  }

  // Apaisado: si el móvil está en vertical, se gira todo 90º (se juega con el móvil de lado en el centro de la mesa)
  // En iPhone, justo al girar el móvil el navegador aún da las medidas de antes (a veces durante medio segundo):
  // se vuelve a medir varias veces después de girar, para no quedarse girado o descolocado
  function sizeVars() {
    const w = window.innerWidth, h = window.innerHeight;
    const turn = turnPref && h > w && !!st; // la pantalla de preparar la partida no se gira
    root.style.setProperty('--vw', (turn ? h : w) + 'px');
    root.style.setProperty('--vh', (turn ? w : h) + 'px');
    root.classList.toggle('turn', turn);
    // Solo con la partida en marcha (pantalla fija). En la de preparar hay que poder bajar: en Android, al hacer scroll
    // cambia el alto de la pantalla (barras del sistema) y esto la devolvía arriba de golpe
    if (st && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
  }
  let resT = [];
  let wasTall = null;
  function resized() {
    sizeVars();
    // Con 2 jugadores, al pasar de vertical a apaisado (o al revés) cambia el reparto de la pantalla
    if (st && st.players.length === 2 && wasTall !== null && tall() !== wasTall) render();
    resT.forEach(clearTimeout); resT = [80, 250, 500, 900, 1500].map(ms => setTimeout(sizeVars, ms));
  }
  window.addEventListener('resize', resized);
  window.addEventListener('orientationchange', resized);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resized);
  if (screen.orientation && screen.orientation.addEventListener) screen.orientation.addEventListener('change', resized);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) resized(); });

  function render() {
    try { paint(); } catch (e) {
      // Partida casual guardada rota o de una versión vieja: se descarta en vez de dejar la pantalla rota
      if (!CAS || room || !st) throw e;
      console.error('Partida guardada ilegible, se descarta', e);
      try { store.set('mt_life_casual_rota', store.get('mt_life_casual')); } catch (x) { /* nada */ }
      st = null; saveCas(); paint();
    }
  }
  function paint() {
    if (drag && drag.moved) { drag.pending = true; return; } // a mitad de arrastrar no se repinta (se perdería la flecha)
    root.classList.toggle('lf-nosigns', !signs);
    root.classList.toggle('lf-wait', waiting());
    // Si se está escribiendo en un campo, se conserva al repintar (llegan cambios en directo mientras tanto)
    const ae = document.activeElement;
    if (ae && ae.name && root.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName)) {
      const keep = { name: ae.name, v: ae.value, a: ae.selectionStart, b: ae.selectionEnd };
      draw();
      const el = root.querySelector(`[name="${keep.name}"]`);
      if (el) { el.value = keep.v; el.focus(); try { el.setSelectionRange(keep.a, keep.b); } catch (e) { /* nada */ } }
      return;
    }
    draw();
  }
  // ---------- Efectos con origen y destino (versión de pruebas) ----------
  const FXT = [['cmd', 'Comandante'], ['dmg', 'Daño'], ['poison', 'Veneno'], ['drain', 'Drenar'], ['link', 'Vínculo vital'], ['heal', 'Curar'], ['pay', 'Pagar vidas'], ['set', 'Fijar vidas'], ['swap', 'Intercambiar vidas']];
  const PalFx = ['#f47700', '#3369e8', '#d50f25', '#009925', '#eeb211', '#7b5ea7'];
  const byPid = x => st.players.find(q => q.id === Number(x));
  function openFx(from, to) {
    const src = byPid(from); if (!src) return;
    const t = to && to !== 'opps' && to !== 'all' ? byPid(to) : null;
    const rival = t && t.id !== src.id && !sameTeam(t, src);
    fx = { from: src.id, to: to || null, type: rival && src.deck ? 'cmd' : 'dmg', n: rival && src.deck ? 3 : 1, slot: 0 };
    if (to === 'opps') fx.type = 'drain';
    menu = false; render();
  }
  // Cómo quedaría (sin tocar nada): vidas, veneno y comandante antes → después
  function fxPreview() {
    const b = { ...fx, to: fx.type === 'pay' ? fx.from : fx.to };
    let plan; try { plan = window.LifeFx.plan(st, b, p => p.name); } catch (e) { return { err: e.message }; }
    const tmp = JSON.parse(JSON.stringify(st)); window.LifeFx.run(tmp, plan, 1);
    const rows = [];
    for (const p of st.players) {
      const q = tmp.players.find(x => x.id === p.id), bits = [];
      if (q.life !== p.life) bits.push(`${p.life} → <b>${q.life}</b> vidas`);
      if (q.poison !== p.poison) bits.push(`veneno ${p.poison} → <b>${q.poison}</b>`);
      for (const k of Object.keys(q.cmd)) if ((q.cmd[k] || 0) !== (p.cmd[k] || 0)) bits.push(`comandante de ${esc(nameOfRaw(parseInt(k, 10)))} ${p.cmd[k] || 0} → <b>${q.cmd[k]}</b>${q.cmd[k] >= LIM().cmd ? ' ⚠' : ''}`);
      if (bits.length) rows.push(`<li><span>${esc(p.name)}</span>${bits.join(' · ')}</li>`);
    }
    return { plan, rows };
  }
  function fxSheetView() {
    const src = byPid(fx.from); if (!src) return '';
    const alive = st.players.filter(p => !p.out);
    const single = fx.to && fx.to !== 'opps' && fx.to !== 'all' && !String(fx.to).includes(',') ? byPid(fx.to) : null;
    const picked = new Set(fx.to && !['opps', 'all'].includes(fx.to) ? String(fx.to).split(',').map(Number) : []);
    const canCmd = single && single.id !== src.id && !sameTeam(single, src);
    if (fx.type === 'cmd' && !canCmd) fx.type = 'dmg';
    if (fx.type === 'swap' && !single) fx.type = 'dmg';
    if (fx.type === 'set' && !fx.setTouched) { const t = single || src; fx.n = t ? t.life : fx.n; }
    const quick = quickList();
    const chip = (k, v, on, label, extra = '') => `<button data-fxset="${k}" data-v="${v}" class="${on ? 'on' : ''}" ${extra}>${label}</button>`;
    const tg = fx.type === 'pay' ? '' : `<div class="lf-fxrow"><span>A quién</span><div class="lf-turns">${alive.filter(p => p.id !== src.id || ['heal', 'set'].includes(fx.type)).map(p => chip('to', p.id, picked.has(p.id), esc(p.name) + (sameTeam(p, src) ? ' <small>(pareja)</small>' : ''))).join('')}
      ${chip('to', 'opps', fx.to === 'opps', TWO() ? 'La otra pareja' : 'Todos los rivales')}${chip('to', 'all', fx.to === 'all', 'Todos')}
      ${['cmd', 'swap'].includes(fx.type) ? '' : `<button data-fxmulti class="${fx.multi ? 'on' : ''}">Varios…</button>`}</div>${fx.multi ? '<small class="lf-fxhint">Toca los jugadores que reciben</small>' : ''}</div>`;
    const slot = fx.type === 'cmd' && dualOf(src) ? `<div class="lf-fxrow"><span>Qué comandante</span><div class="lf-turns">${cmdNames(src).map((c, k) => chip('slot', k, fx.slot === k, esc(c))).join('')}</div></div>` : '';
    const pv = fxPreview();
    return `<div class="lf-sheet lf-fx" role="dialog" aria-label="Daño o efecto de ${esc(src.name)}"><div class="lf-sh-in">
      ${quick.length ? `<div class="lf-quick">${quick.map((q, i) => `<span><button data-quick="${i}">${esc(quickLabel(q))}</button><button data-quickdel="${i}" aria-label="Quitar">×</button></span>`).join('')}</div>` : ''}
      <h2>${esc(src.name)}${fx.type === 'pay' ? ' paga vidas' : single ? ` → ${esc(single.name)}` : fx.to === 'opps' ? ` → ${TWO() ? 'la otra pareja' : 'todos los rivales'}` : fx.to === 'all' ? ' → todos' : ''}</h2>
      <div class="lf-fxcols"><div class="lf-fxl"><div class="lf-fxrow"><span>Quién</span><div class="lf-turns">${alive.map(p => chip('from', p.id, p.id === src.id, esc(p.name))).join('')}</div></div>
      <div class="lf-fxrow"><span>Qué</span><div class="lf-turns lf-fxtypes">${FXT.map(([k, l]) => chip('type', k, fx.type === k, l, k === 'cmd' && !canCmd ? 'disabled title="Solo a un rival"' : k === 'swap' && !single ? 'disabled title="Elige antes a un jugador"' : '')).join('')}</div></div>
      ${tg}${slot}</div><div class="lf-fxr">
      ${fx.type === 'swap' ? '' : `<div class="lf-fxn"><button data-fxn="-5">−5</button><button data-fxn="-1">−1</button><b>${fx.n}</b><button data-fxn="1">+1</button><button data-fxn="5">+5</button></div>
      <div class="lf-fxq">${(fx.type === 'set' ? [1, 5, 10, 20, 30, 40] : [1, 2, 3, 4, 5, 6, 7, 8, 10]).map(n => `<button data-fxq="${n}" class="${fx.n === n ? 'on' : ''}">${n}</button>`).join('')}</div>`}
      ${pv.err ? `<p class="lf-note">${esc(pv.err)}</p>` : `<ul class="lf-fxpv">${pv.rows.join('')}</ul>`}
      <div class="lf-endb"><button class="jbtn big" data-fx-apply ${pv.err ? 'disabled' : ''}>Aplicar</button><button class="jbtn big ghost" data-fx-cancel>Cancelar</button></div>
      ${pv.err ? '' : '<button class="link lf-qsave" data-quicksave>☆ Guardar como acción rápida</button>'}</div></div>
      <p class="small">El daño, el de comandante y el drenaje cuentan como daño de ${esc(src.name)} (para el resumen y para saber quién eliminó a quién). Curar y pagar vidas no.</p>
    </div></div>`;
  }
  function applyFx() {
    const b = { op: 'fx', from: fx.from, to: fx.type === 'pay' ? fx.from : fx.to, type: fx.type, n: fx.n, slot: fx.slot };
    let plan; try { plan = window.LifeFx.plan(st, b, p => p.name); } catch (e) { err = e.message; render(); return; }
    fx = null;
    act(b, () => { window.LifeFx.run(st, plan, 1); pendingFx = plan; for (const c of plan.changes) { const p = byPid(c.pid); if (p && p.life > 0) dismissed.delete(p.id); } if (navigator.vibrate) navigator.vibrate(20); });
  }
  // Curva suave del origen al dedo (se dobla hacia un lado según la distancia) con la punta orientada al final
  function drawArrow(svg, x0, y0, x1, y1, hot) {
    const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
    const bend = Math.min(80, len * 0.22), nx = -dy / len, ny = dx / len;
    const cx = (x0 + x1) / 2 + nx * bend, cy = (y0 + y1) / 2 + ny * bend;
    // La curva acaba un poco antes para que la punta no la tape
    const tx = x1 - cx, ty = y1 - cy, tl = Math.hypot(tx, ty) || 1, ux = tx / tl, uy = ty / tl;
    const hs = hot ? 26 : 22, ex = x1 - ux * hs * 0.6, ey = y1 - uy * hs * 0.6;
    const d = `M${x0},${y0} Q${cx},${cy} ${ex},${ey}`;
    svg.querySelectorAll('path.o, path.m, path.f').forEach(p => p.setAttribute('d', d));
    const g = svg.querySelector('linearGradient'); g.setAttribute('x1', x0); g.setAttribute('y1', y0); g.setAttribute('x2', x1); g.setAttribute('y2', y1);
    const s = svg.querySelector('circle.s'); s.setAttribute('cx', x0); s.setAttribute('cy', y0);
    const px = -uy, py = ux, w = hs * 0.62;
    svg.querySelector('path.h').setAttribute('d', `M${x1},${y1} L${x1 - ux * hs + px * w},${y1 - uy * hs + py * w} Q${x1 - ux * hs * 0.7},${y1 - uy * hs * 0.7} ${x1 - ux * hs - px * w},${y1 - uy * hs - py * w} Z`);
    svg.classList.toggle('lfhot', hot);
  }
  // Arrastrar desde cualquier parte de un panel hasta otro jugador (o al centro: a todos los rivales).
  // Los movimientos se siguen en toda la ventana y cualquier forma de soltar (o perder el dedo) quita la flecha.
  let drag = null;
  function dragEnd(ev, cancel) {
    const d = drag; if (!d) return;
    drag = null;
    window.removeEventListener('pointermove', dragMove);
    window.removeEventListener('pointerup', dragUp);
    window.removeEventListener('pointercancel', dragCancel);
    if (d.svg) d.svg.remove();
    document.querySelectorAll('.lf-arrowsvg').forEach(x => x.remove()); // por si quedó alguna
    root.classList.remove('lf-dragging', 'lf-dropall');
    root.querySelectorAll('.lf-drop').forEach(x => x.classList.remove('lf-drop'));
    if (d.moved) {
      // El clic que llega justo al soltar no debe pulsar nada
      const stop = e => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', stop, true); setTimeout(() => window.removeEventListener('click', stop, true), 80);
      if (!cancel && d.over) { openFx(d.from, d.over.to); return; }
    }
    if (d.pending) render();
  }
  const dragCancel = ev => dragEnd(ev, true);
  const dragUp = ev => dragEnd(ev, false);
  function dragTarget(x, y, from) {
    const el = document.elementFromPoint(x, y), pe = el && el.closest('.lf-p[data-pid]');
    if (pe && Number(pe.dataset.pid) !== from) { const p = byPid(pe.dataset.pid); return p && !p.out ? { to: p.id, el: pe } : null; }
    const grid = root.querySelector('.lf-grid'); if (!grid) return null;
    const g = grid.getBoundingClientRect(), cx = g.left + g.width / 2, cy = g.top + g.height / 2;
    return Math.hypot(x - cx, y - cy) < Math.min(g.width, g.height) * 0.2 ? { to: 'opps', el: null } : null;
  }
  function dragMove(ev) {
    const d = drag; if (!d || ev.pointerId !== d.pid) return;
    if (!d.moved) {
      if (Math.hypot(ev.clientX - d.x0, ev.clientY - d.y0) < 18) return;
      d.moved = true; stepStop(false); // si empezó sobre + o −, ya no cuenta como toque
      const NS = 'http://www.w3.org/2000/svg';
      d.svg = document.createElementNS(NS, 'svg'); d.svg.setAttribute('class', 'lf-arrowsvg');
      d.svg.innerHTML = `<defs><linearGradient id="lfag" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffb35c" stop-opacity=".55"/><stop offset="1" stop-color="#f47700"/></linearGradient>
        <filter id="lfglow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>
        <path class="o" fill="none" stroke="rgba(0,0,0,.55)" stroke-width="13" stroke-linecap="round"/>
        <path class="m" fill="none" stroke="url(#lfag)" stroke-width="8" stroke-linecap="round" filter="url(#lfglow)"/>
        <path class="f" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="3" stroke-linecap="round" stroke-dasharray="2 18"/>
        <circle class="s" r="9" fill="#f47700" stroke="#141414" stroke-width="3"/>
        <path class="h" fill="#f47700" stroke="#141414" stroke-width="3" stroke-linejoin="round"/>`;
      document.body.appendChild(d.svg);
      root.classList.add('lf-dragging');
    }
    ev.preventDefault();
    d.over = dragTarget(ev.clientX, ev.clientY, d.from);
    drawArrow(d.svg, d.x0, d.y0, ev.clientX, ev.clientY, !!d.over);
    root.querySelectorAll('.lf-drop').forEach(x => x.classList.remove('lf-drop'));
    if (d.over && d.over.el) d.over.el.classList.add('lf-drop');
    root.classList.toggle('lf-dropall', !!d.over && d.over.to === 'opps');
  }
  if (HITS) {
    root.addEventListener('pointerdown', e => {
      if (drag || e.button > 0 || !st || st.done || waiting() || arrange || fx || summary || sheet || qcmd || pmenu || kp || hist || turnSheet || !mine()) return;
      if (e.target.closest('.lf-sheet, .lf-bar, .lf-menu, .lf-kill, .lf-out, .lf-cpass, .lf-cur, .lf-tok')) return;
      const pe = e.target.closest('.lf-p[data-pid]'); if (!pe) return;
      const p = byPid(pe.dataset.pid); if (!p || p.out) return;
      drag = { from: p.id, pid: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, over: null, svg: null, pending: false };
      window.addEventListener('pointermove', dragMove, { passive: false });
      window.addEventListener('pointerup', dragUp);
      window.addEventListener('pointercancel', dragCancel);
    });
    window.addEventListener('blur', () => dragEnd(null, true));
    document.addEventListener('visibilitychange', () => dragEnd(null, true));
    root.classList.add('lf-beta');
  }
  // ---------- (pruebas) Pantalla encendida, pausa, fin de partida, valoración, acciones rápidas, exportar ----------
  let endSheet = false, rating = null, lastLives = null, cheered = false; // (la pantalla encendida ya la lleva wake(), más abajo)
  function pauseMut(on) {
    const now = Date.now() + skew;
    if (on && !st.paused) st.paused = { at: now };
    else if (!on && st.paused) { const ms = now - st.paused.at; if (st.turn) st.turn.at += ms; st.pausedMs = (st.pausedMs || 0) + ms; st.paused = null; }
  }
  const heads = () => { const alive = st.players.filter(p => !p.out); return TWO() ? alive.filter(p => !matesOf(p).some(q => q.seat < p.seat && !q.out)) : alive; };
  function endSheetView() {
    const hs = heads(), lbl = p => esc(TWO() ? teamLabel(p) : p.name);
    return `<div class="lf-sheet" role="dialog" aria-label="Terminar la partida"><div class="lf-sh-in"><h2>Terminar la partida</h2>
      <p class="small">Normalmente se acaba al quedar ${TWO() ? 'una pareja' : 'uno'} en pie. Si no:</p>
      <h3>Victoria alternativa (una carta le hace ganar)</h3><div class="lf-turns">${hs.map(p => `<button data-altwin="${p.id}" data-how="alt">${lbl(p)}</button>`).join('')}</div>
      <h3>Todos se rinden ante</h3><div class="lf-turns">${hs.map(p => `<button data-altwin="${p.id}" data-how="concede">${lbl(p)}</button>`).join('')}</div>
      ${CAS ? '<h3>Sin ganador</h3><div class="lf-turns"><button data-draw>Empate</button></div>' : '<p class="small">En el torneo no hay empates: si se acaba el tiempo, haced el desempate.</p>'}
      <button class="jbtn big" data-close-end>Cerrar</button></div></div>`;
  }
  function ratingView() {
    const r = rating;
    return `<div class="lf-sheet" role="dialog" aria-label="Valorar la partida"><div class="lf-sh-in"><h2>¿Qué tal la partida?</h2>
      <p class="small">Opcional. ${CAS ? 'Se guarda con la partida en este aparato.' : 'Solo lo ve la tienda.'}</p>
      <h3>Diversión</h3><div class="lf-stars">${[1, 2, 3, 4, 5].map(n => `<button data-fun="${n}" class="${r.fun >= n ? 'on' : ''}" aria-label="${n} de 5">★</button>`).join('')}<small>${['', 'Un rollo', 'Regular', 'Bien', 'Muy bien', '¡Genial!'][r.fun || 0]}</small></div>
      <h3>Carta de la partida</h3><input class="lf-rin" data-rcard value="${esc(r.card || '')}" maxlength="120" placeholder="La que más ha marcado la partida" autocomplete="off">
      <h3>Comentario</h3><textarea class="lf-rin" data-rcom rows="2" maxlength="500" placeholder="Opcional">${esc(r.comment || '')}</textarea>
      <div class="lf-endb"><button class="jbtn big" data-rate-send>Enviar</button><button class="jbtn big ghost" data-rate-close>Ahora no</button></div></div></div>`;
  }
  const rateKey = () => `mt_rate_${CAS ? 'c' : pod.id}_${st.startedAt || 0}`;
  async function sendRating() {
    const r = rating; rating = null;
    try {
      if (CAS) { st.rating = r; saveCas(); }
      else await post({ op: 'rate', fun: r.fun || '', card: r.card || '', comment: r.comment || '' });
      store.set(rateKey(), '1');
    } catch (e) { err = e.message; }
    render();
  }
  // Acciones rápidas guardadas en este aparato («Drenar 1 a todos los rivales»…)
  const QK = 'mt_life_quick';
  const quickList = () => { try { return JSON.parse(store.get(QK) || '[]') || []; } catch (e) { return []; } };
  const quickLabel = q => `${(FXT.find(t => t[0] === q.type) || [])[1] || q.type} ${q.type === 'swap' ? '' : q.n}${q.to === 'opps' ? (TWO() ? ' a la otra pareja' : ' a todos los rivales') : q.to === 'all' ? ' a todos' : q.type === 'pay' ? '' : ' a…'}`;
  function saveQuick() {
    const l = quickList(), to = fx.type === 'pay' ? 'self' : ['opps', 'all'].includes(fx.to) ? fx.to : 'pick';
    if (!l.some(q => q.type === fx.type && q.n === fx.n && q.to === to)) l.unshift({ type: fx.type, n: fx.n, to, slot: fx.slot || 0 });
    store.set(QK, JSON.stringify(l.slice(0, 8))); render();
  }
  function useQuick(i) {
    const q = quickList()[i]; if (!q || !fx) return;
    fx.type = q.type; fx.n = q.n; fx.slot = q.slot || 0;
    if (q.to === 'pick') { render(); return; }
    fx.to = q.to === 'self' ? fx.from : q.to; applyFx();
  }
  // Exportar el historial y el resumen (CSV para hojas de cálculo, JSON completo)
  async function exportGame(kind) {
    let items = CAS ? (st.hist || []) : [];
    if (!CAS) { try { items = (await (await fetch(`${B}/commander/${id}/vidas/${pod.id}/historial.json`, { cache: 'no-store' })).json()).items || []; } catch (e) { items = []; } }
    const iso = t => new Date(t).toISOString();
    const name = `partida-${iso(st.startedAt || Date.now()).slice(0, 16).replace(/[:T]/g, '-')}`;
    let text, type;
    if (kind === 'json') {
      type = 'application/json';
      text = JSON.stringify({ startedAt: st.startedAt ? iso(st.startedAt) : null, mode: st.mode || 'ffa', players: st.players.map(p => ({ id: p.id, name: p.name, deck: p.deck || '', life: p.life, poison: p.poison, cmd: p.cmd, counters: p.x || {}, out: p.out, killer: p.killer, how: p.how })),
        damage: st.dmg || {}, firstBlood: st.firstBlood || null, lifeline: st.lifeline || [], turns: st.tstats || {}, result: st.done || null, rating: st.rating || null,
        history: items.slice().reverse().map(h => ({ at: iso(h.updated || h.at), text: h.txt, turn: h.turn || '', by: h.by || '', undone: !!h.undone })) }, null, 2);
    } else {
      type = 'text/csv';
      const q = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
      text = '﻿' + ['hora;apunte;turno;anotado por;deshecho', ...items.slice().reverse().map(h => [q(iso(h.updated || h.at)), q(h.txt), q(h.turn || ''), q(h.by || ''), h.undone ? 'sí' : ''].join(';'))].join('\n');
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = `${name}.${kind}`; document.body.appendChild(a); a.click(); a.remove();
  }
  // Animaciones: destello al perder o ganar vidas, panel apagado al caer, confeti al ganar
  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function animate() {
    if (!HITS || calm || !st) return;
    const now = Object.fromEntries(st.players.map(p => [p.id, { l: p.life, o: p.out }]));
    if (lastLives) for (const p of st.players) {
      const b = lastLives[p.id], el = root.querySelector(`.lf-p[data-pid="${p.id}"]`);
      if (!b || !el) continue;
      if (!b.o && p.out) el.classList.add('lf-ko');
      else if (p.life < b.l) { el.classList.remove('lf-hit'); void el.offsetWidth; el.classList.add('lf-hit'); }
      else if (p.life > b.l) { el.classList.remove('lf-heal'); void el.offsetWidth; el.classList.add('lf-heal'); }
    }
    lastLives = now;
    const won = st.done ? !st.done.draw : heads().length === 1 && st.players.some(p => p.out);
    if (won && !cheered) { cheered = true; confettiLife(); } else if (!won) cheered = false;
  }
  function confettiLife() {
    const c = document.createElement('canvas'); c.className = 'lf-confetti'; document.body.appendChild(c);
    const W = c.width = innerWidth, H = c.height = innerHeight, g = c.getContext('2d');
    const cols = ['#f47700', '#ffffff', '#3369e8', '#d50f25', '#eeb211', '#009925'];
    const ps = Array.from({ length: 160 }, () => ({ x: W / 2 + (Math.random() - 0.5) * W * 0.3, y: H / 2, vx: (Math.random() - 0.5) * 16, vy: -6 - Math.random() * 12, s: 5 + Math.random() * 7, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, col: cols[Math.floor(Math.random() * cols.length)] }));
    const t0 = performance.now();
    const step = t => {
      g.clearRect(0, 0, W, H);
      for (const p of ps) { p.vx *= 0.985; p.vy += 0.35; p.x += p.vx; p.y += p.vy; p.r += p.vr; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.col; g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }
      if (t - t0 < 3500) requestAnimationFrame(step); else c.remove();
    };
    requestAnimationFrame(step);
  }
  // Imagen del resumen para compartir
  async function shareSummary() {
    const W = 1080, H = 1350, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), ps = st.players, D = st.dmg || {};
    const font = (w, px) => `${w} ${px}px Inter, Roboto, "Segoe UI", Arial, sans-serif`;
    g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, W, H); g.fillStyle = '#f47700'; g.fillRect(0, 0, W, 14);
    g.fillStyle = '#fff'; g.font = font(800, 64); g.fillText('Resumen de la partida', 60, 110);
    const t0 = st.startedAt, t1 = (st.done && st.done.at) || Date.now();
    g.fillStyle = '#bbb'; g.font = font(500, 30); g.fillText([t0 ? `Duración ${mmss(t1 - t0)}` : '', st.turn ? `${st.turn.lap || 1} ${(st.turn.lap || 1) === 1 ? 'vuelta' : 'vueltas'}` : '', st.firstBlood ? `primer daño: ${nameOfRaw(st.firstBlood.from)}` : ''].filter(Boolean).join(' · '), 60, 160);
    // gráfico
    const pts = [...(st.lifeline || [])]; pts.push({ v: Object.fromEntries(ps.map(p => [p.id, p.life])) });
    if (pts.length === 1) pts.unshift({ v: Object.fromEntries(ps.map(p => [p.id, st.start || 40])) });
    const all = pts.flatMap(x => Object.values(x.v)), hi = Math.max(st.start || 40, ...all), lo = Math.min(0, ...all);
    const cx = 60, cy = 200, cw = W - 120, ch = 420;
    g.fillStyle = '#161616'; g.fillRect(cx, cy, cw, ch);
    const X = i => cx + 20 + (i * (cw - 40)) / Math.max(1, pts.length - 1), Y = v => cy + ch - 20 - ((v - lo) * (ch - 40)) / Math.max(1, hi - lo);
    const list = TWO() ? ps.filter(p => !matesOf(p).some(q => q.seat < p.seat)) : ps;
    list.forEach((p, i) => { g.strokeStyle = PalFx[i % 6]; g.lineWidth = 6; g.lineJoin = 'round'; g.beginPath(); pts.forEach((x, k) => { const yy = Y(x.v[p.id] ?? 0); if (k) g.lineTo(X(k), yy); else g.moveTo(X(k), yy); }); g.stroke(); });
    let y = 690;
    g.font = font(700, 24); g.fillStyle = '#999'; g.textAlign = 'center'; ['Hace', 'Recibe', 'Cmdte', 'Elimina'].forEach((h, i) => g.fillText(h, 520 + i * 140, y)); g.textAlign = 'left'; y += 20;
    const dealt = pid => Object.values(D[pid] || {}).reduce((a, b) => a + b, 0), recv = pid => Object.values(D).reduce((a, r) => a + (r[pid] || 0), 0);
    const cmdD = pid => ps.filter(q => !TWO() || !matesOf(q).some(m => m.seat < q.seat)).reduce((a, q) => a + (q.cmd[pid] || 0) + (q.cmd[`${pid}b`] || 0), 0), kl = pid => ps.filter(q => q.out && q.killer === pid).length;
    ps.forEach((p, i) => {
      y += 80; const col = PalFx[list.findIndex(q => q.id === p.id || matesOf(q).some(m => m.id === p.id)) % 6] || '#fff';
      g.fillStyle = '#1c1c1c'; g.fillRect(60, y - 52, W - 120, 70); g.fillStyle = col; g.fillRect(60, y - 52, 10, 70);
      g.fillStyle = '#fff'; g.font = font(700, 34); g.fillText(p.name.slice(0, 16), 90, y - 6);
      g.font = font(700, 34); g.textAlign = 'center'; [dealt(p.id), recv(p.id), cmdD(p.id), kl(p.id)].forEach((v, k) => g.fillText(String(v), 520 + k * 140, y - 6)); g.textAlign = 'left';
    });
    g.fillStyle = '#f47700'; g.font = font(800, 34); g.fillText((window.__STORE || 'Júpiter Juegos'), 60, H - 56);
    const blob = await new Promise(ok => { try { c.toBlob(ok, 'image/png'); } catch (e) { ok(null); } });
    if (!blob) return;
    const file = new File([blob], 'resumen.png', { type: 'image/png' });
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Resumen de la partida' }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'resumen.png'; document.body.appendChild(a); a.click(); a.remove();
  }
  // ---------- Resumen de la partida ----------
  function summaryView() {
    const ps = st.players, D = st.dmg || {}, ts = st.tstats || {};
    const dealt = id => Object.values(D[id] || {}).reduce((a, b) => a + b, 0);
    const recv = id => Object.values(D).reduce((a, row) => a + (row[id] || 0), 0);
    const cmdDealt = id => ps.filter(q => !TWO() || !matesOf(q).some(m => m.seat < q.seat)).reduce((a, q) => a + (q.cmd[id] || 0) + (q.cmd[`${id}b`] || 0), 0);
    const kills = id => ps.filter(q => q.out && q.killer === id).length;
    const t0 = st.startedAt, t1 = (st.done && st.done.at) || Date.now();
    // Gráfico de vidas: una foto por turno (y la de ahora)
    const pts = [...(st.lifeline || [])];
    if (!pts.length || !st.done) pts.push({ t: 'Ahora', v: Object.fromEntries(ps.map(p => [p.id, p.life])) });
    if (pts.length === 1) pts.unshift({ t: 'Inicio', v: Object.fromEntries(ps.map(p => [p.id, st.start || 40])) });
    const W = 640, H = 220, pad = 28, all = pts.flatMap(x => Object.values(x.v)), hi = Math.max(st.start || 40, ...all), lo = Math.min(0, ...all);
    const X = i => pad + (i * (W - pad * 2)) / Math.max(1, pts.length - 1), Y = v => H - pad - ((v - lo) * (H - pad * 2)) / Math.max(1, hi - lo);
    const lines = (TWO() ? ps.filter(p => !matesOf(p).some(q => q.seat < p.seat)) : ps).map((p, i) => `<polyline fill="none" stroke="${PalFx[i % 6]}" stroke-width="3" stroke-linejoin="round" points="${pts.map((x, k) => `${X(k).toFixed(1)},${Y(x.v[p.id] ?? 0).toFixed(1)}`).join(' ')}"/>`).join('');
    const legend = (TWO() ? ps.filter(p => !matesOf(p).some(q => q.seat < p.seat)) : ps).map((p, i) => `<span><i style="background:${PalFx[i % 6]}"></i>${esc(TWO() ? teamLabel(p) : p.name)}</span>`).join('');
    const fb = st.firstBlood;
    const anyD = Object.keys(D).length;
    return `<div class="lf-sheet lf-sum" role="dialog" aria-label="Resumen de la partida"><div class="lf-sh-in"><h2>Resumen de la partida</h2>
      <p class="small">${t0 ? `Duración ${mmss(t1 - t0)}` : ''}${st.turn ? ` · ${st.turn.lap || 1} ${(st.turn.lap || 1) === 1 ? 'vuelta' : 'vueltas'}` : ''}${fb ? ` · primer daño: ${esc(nameOfRaw(fb.from))} a ${esc(nameOfRaw(fb.to))}` : ''}</p>
      <h3>Vidas por turno</h3>
      <svg class="lf-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Evolución de las vidas"><line x1="${pad}" x2="${W - pad}" y1="${Y(0)}" y2="${Y(0)}" stroke="#555" stroke-dasharray="4 4"/>${lines}
        <text x="4" y="${Y(hi) + 4}" fill="#999" font-size="12">${hi}</text><text x="4" y="${Y(lo) + 4}" fill="#999" font-size="12">${lo}</text></svg>
      <div class="lf-legend">${legend}</div>
      <div class="lf-tsw"><table class="lf-ts"><thead><tr><th></th><th title="Daño hecho">Hace</th><th title="Daño recibido">Recibe</th><th title="Daño de comandante hecho">Cmdte</th><th>Elimina</th><th title="Mulligans">Mull.</th><th>Turno medio</th><th>Más largo</th></tr></thead><tbody>
        ${ps.map(p => { const t = ts[p.id]; return `<tr><td>${esc(p.name)}</td><td>${anyD ? dealt(p.id) : '—'}</td><td>${anyD ? recv(p.id) : '—'}</td><td>${cmdDealt(p.id)}</td><td>${kills(p.id)}</td><td>${(p.x || {}).mull || 0}</td><td>${t && t.n ? mmss(t.ms / t.n) : '—'}</td><td>${t && t.n ? mmss(t.max) : '—'}</td></tr>`; }).join('')}</tbody></table></div>
      ${st.rating ? `<p class="small">Valoración: ${'★'.repeat(st.rating.fun || 0)}${st.rating.card ? ` · carta de la partida: ${esc(st.rating.card)}` : ''}${st.rating.comment ? ` · «${esc(st.rating.comment)}»` : ''}</p>` : ''}
      ${anyD ? `<h3>Quién hizo daño a quién</h3><div class="lf-tsw"><table class="lf-ts lf-mx"><thead><tr><th>De ↓ a →</th>${ps.map(p => `<th>${esc(p.name)}</th>`).join('')}</tr></thead><tbody>
        ${ps.map(f => `<tr><td>${esc(f.name)}</td>${ps.map(t => `<td>${f.id === t.id ? '·' : (D[f.id] || {})[t.id] || ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '<p class="small">El daño hecho y recibido sale de lo que se apunta arrastrando de un jugador a otro.</p>'}
      <div class="lf-turns lf-sumacts"><button data-sumimg>Compartir imagen</button><button data-export="csv">Descargar CSV</button><button data-export="json">Descargar JSON</button></div>
      <button class="jbtn big" data-close-summary>Cerrar</button></div></div>`;
  }
  // Tocar fuera de una hoja (en el fondo oscuro) la cierra, como su botón de cerrar o cancelar
  const CLOSERS = '[data-close-p], [data-close-kp], [data-close-q], [data-fx-cancel], [data-ask-no], [data-close], [data-close-hist], [data-close-turn], [data-close-summary], [data-close-ex], [data-close-dice], [data-close-art], [data-close-end], [data-close-room], [data-close-league], [data-sv-close]';
  // Se mira al soltar el dedo (no con «click»): algunas hojas se repintan cada segundo y el «click» se perdería
  let downBack = false;
  root.addEventListener('pointerdown', e => { downBack = !!(e.target.classList && e.target.classList.contains('lf-sheet')); }, true);
  window.addEventListener('pointerup', e => {
    if (!downBack) return; downBack = false;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const sh = el && el.classList && el.classList.contains('lf-sheet') ? el : null;
    const c = sh && sh.querySelector(CLOSERS); if (!c) return;
    c.click();
    const stop = ev => { ev.stopPropagation(); ev.preventDefault(); }; // el «click» que llega después no debe pulsar lo de debajo
    window.addEventListener('click', stop, true); setTimeout(() => window.removeEventListener('click', stop, true), 350);
  });
  // ---------- Truco: 7 toques en el título activan o quitan la versión de pruebas ----------
  let egg = { n: 0, t: 0 }, eggTip = null, eggT = null;
  function eggSay(msg) {
    if (!eggTip) { eggTip = document.createElement('div'); eggTip.className = 'lf-egg'; eggTip.setAttribute('role', 'status'); document.body.appendChild(eggTip); }
    eggTip.textContent = msg; eggTip.classList.add('on'); clearTimeout(eggT); eggT = setTimeout(() => eggTip.classList.remove('on'), 1600);
  }
  function setBeta(on) {
    store.set('mt_life_beta', on ? '1' : '0');
    eggSay(on ? 'Ya tienes la versión de pruebas' : 'Vuelves a la versión normal');
    const p = location.pathname.replace(/-beta$/, '') + (on ? '-beta' : '');
    setTimeout(() => location.replace(p + location.search + location.hash), 700);
  }
  // pointerup además de click: en iOS un toque en un título no siempre lanza «click»
  let eggLast = 0;
  const eggTap = e => {
    if (!e.target.closest || !e.target.closest('#life [data-egg]')) return;
    if (e.type === 'click' && Date.now() - eggLast < 400) return; eggLast = Date.now();
    const now = Date.now(); egg.n = now - egg.t < 1500 ? egg.n + 1 : 1; egg.t = now;
    const left = 7 - egg.n;
    if (left <= 0) { egg.n = 0; setBeta(!BETA); }
    else if (left <= 4) eggSay(BETA ? `Te faltan ${left} para salir de la versión de pruebas` : `Te faltan ${left} para la versión de pruebas`);
  };
  document.addEventListener('pointerup', eggTap); document.addEventListener('click', eggTap);
  function draw() {
    sizeVars();
    if (!pod) { root.innerHTML = pickPodView(); return; }
    // Preparar la partida casual es una página más de la web (con su cabecera y su menú); la partida, a pantalla completa
    const onSetup = !st && CAS && document.body.classList.contains('lfcas');
    document.body.classList.toggle('public', onSetup); document.body.classList.toggle('lifep', !onSetup);
    if (!st && CAS) { root.innerHTML = setupView(); bindSetup(); return; }
    if (!st) { root.innerHTML = `<div class="lf-pick"><p>Cargando la mesa ${pod.table}…</p>${err ? `<p class="lf-note">${esc(err)}</p>` : ''}<a class="lf-back" href="${B}/commander/${id}">← Volver al torneo</a></div>`; return; }
    const n = st.players.length;
    wasTall = tall();
    const topN = topNOf(n);
    const ps = ordered();
    const top = ps.slice(0, topN), bot = ps.slice(topN);
    tableRows = [top, topN ? bot.slice().reverse() : bot].filter(r => r.length);
    const rotd = (p, def) => (p.id in lay.rot ? lay.rot[p.id] : def);
    const canPlay = mine() && !st.done && !arrange;
    tipPid = (ps.find(p => !p.out && !(turnOn() && st.turn.pid === p.id)) || {}).id; // el aviso de ±5 solo en un panel
    // Si no hay una esquina en el centro de la mesa (3, 5 o 6 jugadores), «Pasar turno», deshacer y rehacer van en una franja
    // entre las dos filas: así no tapan el nombre ni las vidas de nadie
    const strip = !!topN && (topN % 2 === 1 || (n - topN) % 2 === 1);
    const mid = strip ? `${centerUndo()}${centerPass(rotd)}` : '';
    root.innerHTML = `<div class="lf n${n} ${st.sudden ? 'is-sudden' : ''} ${arrange ? 'is-arr' : ''}">
      <div class="lf-bar"><a href="${home}" aria-label="Volver">←</a><span data-egg>${CAS ? (room ? `Sala ${room}` : 'Partida casual') : `Mesa ${pod.table}`}${info.round ? ` · ronda ${info.round}` : ''}${!mine() ? ' · mirando' : ''}</span>
        ${clockTxt() ? `<time class="lf-clock ${clockTxt().over ? 'over' : ''}" data-rc title="Tiempo de ronda">${clockTxt().t}</time>` : ''}
        <i class="lf-live" title="En directo"></i>
        ${arrange ? '<button data-arr-reset>Como al principio</button><button data-arr-done class="hot">Listo</button>'
        : `${canPlay && !st.turn ? '<button data-turns>Turnos</button>' : ''}${canPlay ? freeTokens() : ''}${exOn('day') ? `<button data-daynight class="dn">${st.day === 'night' ? '☾ Noche' : st.day === 'day' ? '☀ Día' : 'Día/noche'}</button>` : ''}${d6Time() && canPlay && timeOver() && st.ot && st.players.filter(p => !p.out).length > 1 ? '<button data-tbopen="time" class="hot">Desempate 1D6</button>' : ''}${lapMode() && canPlay && timeOver() && !st.sudden ? `<button data-sudden="1" data-newturn="1" class="hot" ${lapDone() ? '' : 'disabled title="Se puede cuando juegue el último de la vuelta"'}>Muerte súbita</button>` : ''}${!CAS && canPlay ? `<button data-judge class="${info.judge ? 'hot' : ''}">${info.judge ? 'Juez avisado' : 'Juez'}</button>` : ''}<button data-hist>Historial</button><button data-menu aria-expanded="${menu}">Opciones</button>`}</div>
      ${menu ? menuView(canPlay) : ''}
      ${!mine() ? whoView() : ''}
      ${err ? `<div class="lf-err" role="alert">${esc(err)}</div>` : ''}
      ${arrange ? '<div class="lf-arrtip">Toca un jugador y luego el sitio donde lo quieres. Solo cambia en este aparato.</div>' : ''}
      <div class="lf-grid ${strip ? 'has-mid' : ''}">${strip ? '' : centerPass(rotd) + centerUndo()}${top.length ? `<div class="lf-r top">${top.map(p => panel(p, st.players.indexOf(p), rotd(p, rot))).join('')}</div>` : ''}${mid ? `<div class="lf-mid">${mid}</div>` : ''}<div class="lf-r">${(topN ? bot.slice().reverse() : bot).map(p => panel(p, st.players.indexOf(p), rotd(p, false))).join('')}</div></div>
      ${arrange ? '' : endView()}${BETA && st.paused ? `<div class="lf-pausebox" role="status"><b>En pausa</b><span>El tiempo de turno no corre.${info.timerEnd ? ' El reloj de ronda de la tienda sigue.' : ''}</span>${mine() ? '<button class="jbtn big" data-pause="0">Reanudar</button>' : ''}</div>` : ''}${sheet ? sheetView() : ''}${qcmd ? qcmdView() : ''}${pmenu ? pmenuView() : ''}${kp ? kpView() : ''}${fx ? fxSheetView() : ''}${summary ? summaryView() : ''}${endSheet ? endSheetView() : ''}${rating ? ratingView() : ''}${artSheet ? artSheetView() : ''}${hist ? histView() : ''}${turnSheet ? turnSheetView() : ''}${exSheet ? exSheetView() : ''}${survey ? surveyView() : ''}${roomInfo ? roomView() : ''}${league ? leagueView() : ''}${dice ? diceView() : ''}${asking ? askView() : ''}${tb ? tbView() : ''}${d6intro && d6c() ? d6introView() : ''}</div>`;
    bind();
    animate();
  }
  function bindSetup() {
    const jf = root.querySelector('[data-join]');
    if (jf) jf.onsubmit = async e => { e.preventDefault(); const c = jf.code.value.toUpperCase().replace(/[^A-Z]/g, ''); if (c.length !== 4) return;
      room = c; roomVer = 0; store.set('mt_life_room', c); await load(true); if (room) { liveRoom(); loadArts(); } };
    const f = root.querySelector('[data-setup]');
    if (window.CmdPick) window.CmdPick.scan(f);
    const showN = () => { const two = f.mode.value === '2hg', n = two ? 4 : Number((f.querySelector('input[name=n]:checked') || {}).value || 4); f.classList.toggle('hg', two); f.querySelectorAll('.lf-name').forEach(d => { d.hidden = Number(d.dataset.i) >= n; }); };
    f.querySelectorAll('input[name=n], input[name=mode]').forEach(r => { r.onchange = showN; });
    showN();
    f.addEventListener('click', e => { const b = e.target.closest('[data-fill]'); if (!b) return; const i = b.dataset.fill; f['c' + i].value = b.dataset.v; const er = f.querySelector(`[data-cerr="${i}"]`); er.hidden = true; });
    f.onsubmit = async e => {
      e.preventDefault();
      const fd = new FormData(f), mode = fd.get('mode') === '2hg' ? '2hg' : 'ffa', two = mode === '2hg';
      const n = two ? 4 : Number(fd.get('n')) || 4, start = two ? 60 : Number(fd.get('start')) || 40;
      const names = [0, 1, 2, 3, 4, 5].map(i => String(fd.get('p' + i) || '').trim()), cmds = [0, 1, 2, 3, 4, 5].map(i => String(fd.get('cmd' + i) || '').trim());
      f.querySelectorAll('[data-cerr]').forEach(er => { er.hidden = true; });
      if (two && cmds[0] && cmds[1] && cmds[0].toLowerCase() === cmds[1].toLowerCase() || two && cmds[2] && cmds[3] && cmds[2].toLowerCase() === cmds[3].toLowerCase()) {
        const er = f.querySelector('[data-cerr="0"]'); er.hidden = false; er.textContent = 'En Dos Cabezas, los dos de una pareja tienen que llevar mazos distintos.'; return;
      }
      const d6 = !two && fd.get('rules') === 'd6' && TB;
      store.set('mt_life_casual_cfg', JSON.stringify({ n: two ? setupCfg().n : n, start: two ? setupCfg().start : start, names, cmds, combo: !!fd.get('combo'), mode, rules: fd.get('rules') === 'd6' ? 'd6' : 'std' }));
      st = { casual: true, startedAt: Date.now(), start, combo: fd.get('combo') ? 5 : 0, done: null, turn: null, tstats: {}, sudden: false, log: [], hist: [],
        mode, lim: two ? { cmd: 31, poison: 60 } : { cmd: 21, poison: 10 },
        players: Array.from({ length: n }, (_, i) => ({ id: i + 1, seat: i + 1, team: two ? (i < 2 ? 0 : 1) : null, name: names[i] || `Jugador ${i + 1}`, deck: cmds[i], life: start, poison: 0, cmd: {}, out: false, killer: null, how: null, ord: null })) };
      if (d6) { st.d6 = { crit: TB.roll(), at: Date.now() }; st.combo = 0; d6intro = true; hpush({ kind: 'note', txt: `Dado del desempate: ${st.d6.crit} · ${TB.CRIT[st.d6.crit].name}` }); }
      info = casInfo();
      lay = { order: [], rot: {} }; saveLay(); arts = {}; dismissed.clear();
      saveCas(); render(); loadArts();
      if (room) pushRoom(); else if (fd.get('share')) makeRoom();
    };
  }
  // Confirmaciones dentro de la página: el confirm() del navegador, en iPhone, ofrece «Eliminar cuadros de diálogo» y luego ya no deja confirmar nada
  let asking = null;
  function ask(text, yes, fn, alt) { menu = false; asking = { text, yes, fn, alt }; render(); }
  const askView = () => `<div class="lf-sheet lf-ask" role="alertdialog" aria-label="${esc(asking.text)}"><div class="lf-sh-in"><p>${esc(asking.text)}</p>
    <div class="lf-endb"><button class="jbtn big" data-ask-yes>${esc(asking.yes)}</button>${asking.alt ? `<button class="jbtn big alt" data-ask-alt>${esc(asking.alt.label)}</button>` : ''}<button class="jbtn big ghost" data-ask-no>Cancelar</button></div></div></div>`;
  function bind() {
    root.querySelectorAll('[data-z]').forEach(b => bindStep(b, k => bump(Number(b.dataset.z), Number(b.dataset.d) * k)));
    const on = (sel, fn) => root.querySelectorAll(sel).forEach(b => { b.onclick = () => fn(b); });
    on('[data-me]', b => { const p = S.roster.find(x => x.id === Number(b.dataset.me)); me = p; store.set('mt_me_user', p.username || p.name); err = ''; render(); });
    on('[data-menu]', () => { menu = !menu; render(); });
    // Desempate 1D6
    on('[data-tbopen]', b => openTb(b.dataset.tbopen, b.dataset.tbopen === 'sim' ? pendingDead().map(p => p.id) : st.players.filter(p => !p.out).map(p => p.id)));
    on('[data-tbref]', b => { tb.ref = Number(b.dataset.tbref); tb.anim = null; render(); });
    on('[data-tbroll]', b => { const k = b.dataset.tbroll, calc = tbCalc(), row = (calc.rows || []).find(r => tbKey(r.ids) === k); if (!row) return;
      tb.extra[k] = [...(tb.extra[k] || []), TB.rollOther(row.crits)]; tb.anim = k; if (navigator.vibrate) navigator.vibrate(20); render(); });
    root.querySelectorAll('[data-tbc]').forEach(i => { i.oninput = () => { const c = i.dataset.tbc; tb.counts[c] = tb.counts[c] || {}; tb.counts[c][i.dataset.pid] = i.value === '' ? '' : Number(i.value); tb.anim = null; render(); }; });
    root.querySelectorAll('[data-tbl]').forEach(i => { i.oninput = () => { tb.life[i.dataset.tbl] = i.value === '' ? '' : Number(i.value); tb.anim = null; render(); }; });
    on('[data-tbok]', () => applyTb());
    on('[data-tbno]', () => { tb = null; render(); });
    on('[data-d6ok]', () => { d6intro = false; render(); });
    on('[data-signs]', () => { signs = !signs; store.set('mt_life_signs', signs ? '1' : '0'); menu = false; render(); });
    on('[data-rot]', () => { rot = !rot; store.set('mt_life_rot', rot ? '1' : '0'); menu = false; render(); });
    on('[data-turn]', () => { turnPref = !turnPref; store.set('mt_life_turn', turnPref ? '1' : '0'); menu = false; render(); });
    on('[data-full]', async () => {
      menu = false;
      try { await document.documentElement.requestFullscreen(); if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* el navegador no lo permite */ }
      render();
    });
    on('[data-whoami]', () => { me = null; store.set('mt_me_user', null); menu = false; render(); });
    const newGame = () => { st = null; hist = null; saveCas(); render(); };
    on('[data-reset]', () => (CAS
      ? ask('¿Cómo quieres reiniciar?', `Mismos jugadores (${st.start} vidas)`, () => act({ op: 'reset' }), { label: 'Partida nueva (elegir jugadores y vidas)', fn: newGame })
      : ask('¿Reiniciar el contador de esta mesa? Se borran vidas y eliminaciones.', 'Reiniciar', () => act({ op: 'reset' }))));
    on('[data-reopen]', () => { menu = false; act({ op: 'reopen' }); });
    on('[data-sudden]', b => { const on = b.dataset.sudden === '1', nt = b.dataset.newturn === '1';
      const go = () => act({ op: 'sudden', on: on ? 1 : 0, newturn: nt ? 1 : 0 }, () => { st.sudden = on; if (nt) { st.turn = null; turnSheet = true; } });
      if (on) ask(nt ? '¿Empezar la muerte súbita? El primer daño de un rival elimina y se vuelve a elegir quién empieza.' : '¿Pasar a muerte súbita? El primer daño de un rival elimina.', 'Muerte súbita', go); else { menu = false; go(); } });
    on('[data-finish]', () => act({ op: 'finish' }));
    on('[data-rematch]', () => act({ op: 'reset' }));
    on('[data-new]', () => ask('¿Empezar otra partida con otros jugadores? Se borra la actual.', 'Cambiar jugadores', newGame));
    on('[data-ask-no]', () => { asking = null; render(); });
    on('[data-survey]', () => { survey = {}; render(); });
    on('[data-sv]', b => { survey[b.dataset.sv] = b.dataset.v; render(); });
    on('[data-sv-close]', () => { survey = null; render(); });
    on('[data-sv-send]', async () => { const v = survey; survey = null; store.set(`mt_vote_${pod.id}`, '1'); render();
      try { await post({ op: 'vote', votes: JSON.stringify(v) }); } catch (e) { err = e.message; render(); } });
    on('[data-share-room]', () => { menu = false; makeRoom(); });
    on('[data-roomsh]', () => { menu = false; showRoom(); });
    on('[data-close-room]', () => { roomInfo = null; render(); });
    on('[data-leave-room]', () => ask('¿Salir de la sala? Sigues con la partida en este móvil, pero ya no se sincroniza.', 'Salir', () => leaveRoom()));
    on('[data-league]', () => registerLeague());
    on('[data-close-league]', () => { league = null; render(); });
    on('[data-exsheet]', () => { menu = false; qcmd = null; exSheet = true; render(); });
    on('[data-close-ex]', () => { exSheet = false; render(); });
    root.querySelectorAll('[data-exk]').forEach(cb => { cb.onchange = () => {
      const on = [...root.querySelectorAll('[data-exk]')].filter(x => x.checked).map(x => x.dataset.exk).join(',');
      const b = { op: 'extras', on }; act(b, () => mut(b));
    }; });
    on('[data-tax]', b => { pmenu = null; const p = st.players.find(x => x.id === Number(b.dataset.tax)); const x = { op: 'extra', pid: p.id, key: 'tax', d: 1, rd: 1 }; mut(x); act(x); if (navigator.vibrate) navigator.vibrate(10); });
    on('[data-dual]', b => { const p = st.players.find(x => x.id === Number(b.dataset.dual)); const x = { op: 'dual', pid: p.id, on: p.dual ? 0 : 1 }; act(x, () => mut(x)); });
    on('[data-holder]', b => { const x = { op: 'holder', key: b.dataset.holder, pid: b.dataset.hp }; act(x, () => mut(x)); });
    on('[data-daynight]', () => { const x = { op: 'day', v: st.day === 'day' ? 'night' : 'day' }; act(x, () => mut(x)); });
    on('[data-dice]', () => { menu = false; dice = { v: '—' }; render(); });
    on('[data-close-dice]', () => { dice = null; render(); });
    on('[data-roll]', b => roll(b.dataset.roll));
    on('[data-raffle]', () => runRaffle());
    on('[data-share]', () => shareCard());
    on('[data-judge]', () => (info.judge
      ? ask('¿Ya no hace falta el juez? Se quita el aviso.', 'Quitar aviso', () => act({ op: 'judge', on: 0 }, () => { info.judge = null; }))
      : ask('¿Llamar a un juez a esta mesa? Le sale el aviso a la tienda.', 'Llamar a juez', () => act({ op: 'judge', on: 1 }, () => { info.judge = { at: Date.now() }; }))));
    on('[data-ask-yes]', () => { const a = asking; asking = null; a.fn(); render(); });
    on('[data-ask-alt]', () => { const a = asking; asking = null; a.alt.fn(); render(); });
    root.querySelectorAll('[data-cmdr]').forEach(f => { f.onsubmit = async e => {
      e.preventDefault(); const p = st.players.find(x => x.id === Number(f.dataset.cmdr)); const v = f.cmdr.value.trim();
      if (!v) { p.deck = ''; cmdMsg = null; saveCas(); arts[p.id] = {}; render(); return; }
      const r = await checkCmd(v);
      if (!r.ok) { cmdMsg = { pid: p.id, msg: r.msg, sug: r.sug }; render(); return; }
      cmdMsg = null; p.deck = r.name; p.art = null; p.artOff = false; saveCas(); arts[p.id] = { name: r.name }; render(); loadArts(p.id);
    }; });
    on('[data-cmd-sug]', b => { const f = root.querySelector('[data-cmdr]'); f.cmdr.value = b.dataset.cmdSug; cmdMsg = null; f.requestSubmit(); });
    root.querySelectorAll('[data-artq]').forEach(f => { f.onsubmit = e => { e.preventDefault(); const q = f.artq.value.trim(); if (q) searchArt(Number(f.dataset.artq), q); }; });
    on('[data-art-back]', () => { const a = arts[artSheet]; a.q = null; a.all = null; render(); loadArts(artSheet); });
    on('[data-sheet]', b => { qcmd = null; pmenu = null; sheet = Number(b.dataset.sheet); render(); });
    on('[data-qcmd]', b => { pmenu = null; qcmd = { pid: Number(b.dataset.qcmd), rot: b.dataset.qrot === '1' }; render(); });
    on('[data-pmenu]', b => { if (drag && drag.moved) return; pmenu = { pid: Number(b.dataset.pmenu), rot: b.dataset.qrot === '1' }; render(); });
    on('[data-close-p]', () => { pmenu = null; render(); });
    on('[data-kp]', b => { pmenu = null; kp = { pid: Number(b.dataset.kp), rot: b.dataset.qrot === '1', v: '' }; render(); });
    on('[data-close-kp]', () => { kp = null; render(); });
    on('[data-kpd]', b => { const d = b.dataset.kpd; kp.v = d === 'c' ? kp.v.slice(0, -1) : d === 'x' ? '' : (kp.v + d).replace(/^0+(?=\d)/, '').slice(0, 3); render(); });
    on('[data-kpop]', b => { const p = st.players.find(x => x.id === kp.pid), n = Number(kp.v || 0), o = b.dataset.kpop;
      const d = o === '=' ? n - p.life : o === '-' ? -n : n; kp = null; if (d) bump(p.id, d); render(); });
    on('[data-close-q]', () => { qcmd = null; render(); });
    on('[data-close]', () => { sheet = null; render(); });
    on('[data-art]', b => { pmenu = null; artSheet = Number(b.dataset.art); render(); loadArts(artSheet); });
    on('[data-close-art]', () => { artSheet = null; cmdMsg = null; render(); });
    on('[data-hist]', () => { hist = []; render(); loadHist(); });
    if (HITS) {
      on('[data-fxset]', b => {
        const k = b.dataset.fxset, v = b.dataset.v;
        if (k === 'to' && fx.multi && v !== 'opps' && v !== 'all') {
          const set = new Set(fx.to && !['opps', 'all'].includes(fx.to) ? String(fx.to).split(',').filter(Boolean) : []);
          if (set.has(v)) set.delete(v); else set.add(v);
          fx.to = [...set].join(',') || null; render(); return;
        }
        if (k === 'to' && (v === 'opps' || v === 'all')) fx.multi = false;
        fx[k] = k === 'slot' || k === 'from' ? Number(v) : k === 'to' ? (v === 'opps' || v === 'all' ? v : Number(v)) : v;
        if (k === 'type' && v === 'pay') fx.to = fx.from;
        if (k === 'type') fx.setTouched = false;
        render();
      });
      on('[data-fxn]', b => { fx.setTouched = true; fx.n = fx.type === 'set' ? Math.max(-99, Math.min(999, fx.n + Number(b.dataset.fxn))) : Math.max(1, Math.min(99, fx.n + Number(b.dataset.fxn))); render(); });
      on('[data-fxq]', b => { fx.setTouched = true; fx.n = Number(b.dataset.fxq); render(); });
      on('[data-fx-apply]', () => applyFx());
      on('[data-fx-cancel]', () => { fx = null; render(); });
      on('[data-summary]', () => { menu = false; summary = true; render(); });
      on('[data-beta-off]', () => setBeta(false));
      on('[data-pause]', b => { menu = false; const on = Number(b.dataset.pause); act({ op: 'pause', on }, () => pauseMut(on)); });
      on('[data-endsheet]', () => { menu = false; endSheet = true; render(); });
      on('[data-close-end]', () => { endSheet = false; render(); });
      on('[data-altwin]', b => { endSheet = false; const w = byPid(b.dataset.altwin), how = b.dataset.how;
        act({ op: 'altwin', pid: w.id, how }, () => { for (const q of st.players.filter(q => !q.out && q.id !== w.id && !matesOf(w).includes(q))) { q.out = true; q.killer = how === 'alt' ? w.id : null; q.how = how; q.ord = st.players.filter(o => o.out).length; } }); });
      on('[data-draw]', () => { endSheet = false; st.done = { draw: true, order: [], at: Date.now() }; hpush({ kind: 'note', txt: 'Empate' }); saveCas(); pushRoom(); render(); });
      on('[data-rate]', () => { rating = { fun: 0, card: '', comment: '' }; render(); });
      on('[data-fun]', b => { const c = root.querySelector('[data-rcard]'), m = root.querySelector('[data-rcom]'); rating = { ...rating, card: c ? c.value : rating.card, comment: m ? m.value : rating.comment, fun: Number(b.dataset.fun) }; render(); });
      on('[data-rate-send]', () => { const c = root.querySelector('[data-rcard]'), m = root.querySelector('[data-rcom]'); rating = { ...rating, card: c ? c.value : '', comment: m ? m.value : '' }; sendRating(); });
      on('[data-rate-close]', () => { rating = null; store.set(rateKey(), '1'); render(); });
      on('[data-mull]', b => { pmenu = null; const x = { op: 'extra', pid: Number(b.dataset.mull), key: 'mull', d: 1, rd: 1 }; mut(x); act(x); });
      on('[data-xturn]', () => { turnSheet = false; const pid = st.turn.pid; act({ op: 'turn', pid, extra: 1 }, () => { st.turn = { ...st.turn, n: st.turn.n + 1, at: Date.now() + skew }; }); });
      on('[data-quick]', b => useQuick(Number(b.dataset.quick)));
      on('[data-quickdel]', b => { const l = quickList(); l.splice(Number(b.dataset.quickdel), 1); store.set(QK, JSON.stringify(l)); render(); });
      on('[data-quicksave]', () => saveQuick());
      on('[data-fxmulti]', () => { fx.multi = !fx.multi; if (fx.multi && ['opps', 'all'].includes(fx.to)) fx.to = null; render(); });
      on('[data-export]', b => exportGame(b.dataset.export));
      on('[data-sumimg]', () => shareSummary());
      const exf = root.querySelector('[data-exadd]');
      if (exf) exf.onsubmit = e => { e.preventDefault(); const n = exf.n.value.trim().replace(/[,]/g, ' ').slice(0, 18); if (!n) return; const on = [...new Set([...(st.ex || ['tax']), 'c:' + n])].join(','); const b = { op: 'extras', on }; act(b, () => mut(b)); };
      on('[data-close-summary]', () => { summary = false; render(); });
    }
    on('[data-close-hist]', () => { hist = null; render(); });
    on('[data-undo]', b => act({ op: 'undo', id: b.dataset.undo }).then(loadHist));
    on('[data-undo-last]', () => { if (canUndo()) act({ op: 'undo' }).then(() => { if (hist) loadHist(); }); });
    on('[data-redo]', () => { if (canRedo()) act({ op: 'redo' }).then(() => { if (hist) loadHist(); }); });
    on('[data-pick-art]', b => { const p = st.players.find(x => x.id === artSheet); const url = b.dataset.pickArt;
      act({ op: 'art', pid: p.id, art: url }, () => { p.art = url || null; p.artOff = !url; }); });
    root.querySelectorAll('.lf-sheet [data-op]').forEach(b => { b.onclick = () => {
      const p = st.players.find(x => x.id === Number(b.dataset.pid)), d = Number(b.dataset.d);
      if (b.dataset.op === 'extra') { const x = { op: 'extra', pid: p.id, key: b.dataset.key, d }; const o = (p.x || {})[x.key] || 0; mut(x); x.rd = ((p.x || {})[x.key] || 0) - o; act(x); }
      else if (b.dataset.op === 'cmd') { const f = Number(b.dataset.from), slot = Number(b.dataset.slot) || 0, k = slot ? `${f}b` : f, cur = p.cmd[k] || 0, nv = Math.max(0, cur + d); p.cmd[k] = nv; p.life -= nv - cur; shareLocal(p); act({ op: 'cmd', pid: p.id, from: f, slot, d, rd: nv - cur }); }
      else { const o = p.poison; p.poison = Math.max(0, p.poison + d); shareLocal(p); act({ op: 'poison', pid: p.id, d, rd: p.poison - o }); }
      if (navigator.vibrate) navigator.vibrate(6);
    }; });
    on('[data-kill]', b => { const pid = Number(b.dataset.kill), by = b.dataset.by; const p = st.players.find(x => x.id === pid);
      const how = b.dataset.how === 'desempate' ? 'desempate' : !by ? 'concede' : Math.max(p.cmd[by] || 0, p.cmd[`${by}b`] || 0) >= LIM().cmd ? 'comandante' : p.poison >= LIM().poison ? 'veneno' : 'dano';
      act({ op: 'kill', pid, killer: by, how }, () => { for (const q of [p, ...matesOf(p)]) { q.out = true; q.killer = by ? Number(by) : null; q.how = how; q.ord = st.players.filter(x => x.out).length; } }); });
    on('[data-kill-open]', b => { pmenu = null; const p = st.players.find(x => x.id === Number(b.dataset.killOpen)); dismissed.delete(p.id); if (p.life > 0) p.life = 0; render(); });
    on('[data-alive]', b => { dismissed.add(Number(b.dataset.alive)); load(true); render(); });
    on('[data-revive]', b => act({ op: 'revive', pid: Number(b.dataset.revive) }));
    // Colocar jugadores (solo en este aparato)
    on('[data-arrange]', () => { menu = false; arrange = true; pick = null; render(); });
    on('[data-arr-done]', () => { arrange = false; pick = null; render(); });
    on('[data-arr-reset]', () => { lay = { order: [], rot: {} }; saveLay(); pick = null; render(); });
    on('[data-swap]', b => {
      const pid = Number(b.dataset.swap);
      if (!pick) { pick = pid; render(); return; }
      if (pick !== pid) {
        const o = ordered().map(p => p.id); const a = o.indexOf(pick), c = o.indexOf(pid);
        [o[a], o[c]] = [o[c], o[a]]; lay.order = o;
        // el giro va con el sitio, no con la persona
        const ra = lay.rot[pick], rc = lay.rot[pid];
        if (rc === undefined) delete lay.rot[pick]; else lay.rot[pick] = rc;
        if (ra === undefined) delete lay.rot[pid]; else lay.rot[pid] = ra;
        saveLay();
      }
      pick = null; render();
    });
    root.querySelectorAll('[data-prot]').forEach(b => { b.onclick = e => {
      e.stopPropagation(); const pid = Number(b.dataset.prot);
      lay.rot[pid] = !b.closest('.lf-p').classList.contains('rot'); saveLay(); render();
    }; });
    // Turnos
    on('[data-turns]', () => { menu = false; turnSheet = true; render(); });
    on('[data-close-turn]', () => { turnSheet = false; render(); });
    on('[data-turn-to]', b => { turnSheet = false; let pid = Number(b.dataset.turnTo);
      if (TWO()) { const p = st.players.find(x => x.id === pid); pid = [p, ...matesOf(p)].filter(q => !q.out).sort((x, y) => x.seat - y.seat)[0].id; }
      act({ op: 'turn', pid }, () => { st.turn = st.turn ? { ...st.turn, pid, n: st.turn.n + 1, played: [...new Set([...(st.turn.played || []), pid])], at: Date.now() + skew } : { pid, n: 1, lap: 1, played: [pid], at: Date.now() + skew }; }); });
    on('[data-turn-off]', () => { turnSheet = false; act({ op: 'turnoff' }, () => { st.turn = null; }); });
    on('[data-pass]', () => { const to = nextPid(); act({ op: 'turn', to }, () => { nextTurn(to); if (navigator.vibrate) navigator.vibrate(15); }); });
    on('[data-lap]', b => act({ op: 'lap', lap: (st.turn.lap || 1) + Number(b.dataset.lap) }, () => { st.turn.lap = Math.max(1, (st.turn.lap || 1) + Number(b.dataset.lap)); }));
    on('[data-install]', async () => { menu = false; try { installEv.prompt(); await installEv.userChoice; } catch (e) { /* nada */ } installEv = null; render(); });
  }

  // En directo: el servidor avisa al momento de cada cambio; si se corta, se vuelve a preguntar cada pocos segundos
  let es = null, lastPush = 0;
  function live() {
    if (!pod || !window.EventSource) return;
    try { es && es.close(); } catch (e) { /* nada */ }
    es = new EventSource(`${B}/commander/${id}/vidas/${pod.id}/stream`);
    es.onmessage = e => { lastPush = Date.now(); if (Number(e.data) !== ver) load(false); };
    es.onopen = () => { lastPush = Date.now(); root.classList.add('pushing'); };
    es.onerror = () => { root.classList.remove('pushing'); };
  }
  // Pantalla siempre encendida mientras se juega
  // Pantalla siempre encendida: Wake Lock y, si el navegador no lo tiene o lo suelta, un vídeo mudo en bucle (los móviles no se apagan mientras hay vídeo)
  let lock = null, vid = null;
  async function wake() {
    if (document.visibilityState !== 'visible') return;
    if ('wakeLock' in navigator) {
      if (lock && !lock.released) return;
      try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; if (document.visibilityState === 'visible') setTimeout(wake, 500); }); return; } catch (e) { /* sin permiso: vídeo */ }
    }
    try {
      if (!vid) {
        vid = document.createElement('video');
        vid.muted = true; vid.loop = true; vid.playsInline = true;
        vid.setAttribute('muted', ''); vid.setAttribute('playsinline', ''); vid.setAttribute('aria-hidden', 'true');
        vid.src = `${B}/static/img/awake.mp4`;
        vid.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1';
        document.body.appendChild(vid);
      }
      if (vid.paused) await vid.play();
    } catch (e) { /* necesita un toque: se reintenta en el siguiente */ }
  }
  document.addEventListener('pointerdown', wake, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wake(); load(true); if (!es || es.readyState === 2) live(); } });
  // Sugerencias de cartas mientras se escribe (comandante o cualquier carta para el fondo)
  const dl = document.createElement('datalist'); dl.id = 'lf-dl'; document.body.appendChild(dl);
  let sugT = null;
  root.addEventListener('input', e => {
    const el = e.target; if (!el.dataset || !el.dataset.sug) return;
    clearTimeout(sugT);
    const q = el.value.split('+').pop().trim();
    if (q.length < 3) return;
    sugT = setTimeout(async () => {
      try {
        const j = await (await fetch(`${B}/vidas/carta.json?q=${encodeURIComponent(q)}${el.dataset.sug === 'cmd' ? '&cmd=1' : ''}`)).json();
        const pre = el.value.includes('+') ? el.value.slice(0, el.value.lastIndexOf('+') + 1) + ' ' : '';
        dl.innerHTML = [...new Set([j.name, ...(j.sug || []).map(x => x.name)].filter(Boolean))].map(n => `<option value="${esc(pre + n)}">`).join('');
      } catch (er) { /* sin sugerencias */ }
    }, 250);
  });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e; });
  // Reloj del turno (sin repintar todo)
  setInterval(() => {
    const t = root.querySelector('[data-tt]'); if (t && st && st.turn) { t.textContent = mmss(turnMs()); t.parentNode.classList.toggle('slow', slowT()); }
    const c = root.querySelector('[data-rc]'), k = clockTxt(); if (c && k) { c.textContent = k.t; c.classList.toggle('over', k.over); }
  }, 1000);
  if (pod) loadLay();
  wake();
  render();
  if (CAS) { load(true).then(() => { loadArts(); if (room) liveRoom(); }); setInterval(() => { if (room && (!roomEs || roomEs.readyState !== 1)) load(false); }, 3000); }
  else if (pod) {
    load(true).then(() => loadArts());
    live();
    setInterval(() => { if (!es || es.readyState !== 1) load(false); }, 2000);
    setInterval(() => load(false), 15000);
  }
})();
