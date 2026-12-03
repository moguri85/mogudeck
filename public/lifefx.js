// Efectos del contador de vidas con origen y destino («Carlos hace 7 de comandante a Ana», «drena 2 a todos»…).
// Lo usan el servidor (torneos) y el navegador (partida casual y vista inmediata), para que den lo mismo.
// Un efecto se aplica entero o nada, queda en el historial como un solo apunte y se deshace de una vez.
(function (root) {
  const TYPES = {
    cmd: 'de comandante', dmg: 'de daño', poison: 'de veneno', drain: 'de drenaje', link: 'con vínculo vital', heal: 'de curación', pay: 'pagadas', set: 'fijadas', swap: 'intercambiadas',
  };
  const LIMIT = 999;
  const two = st => st.mode === '2hg';
  const byId = (st, id) => st.players.find(p => p.id === Number(id));
  // En Dos Cabezas la vida y el veneno son de la pareja: cada cambio se apunta una vez por pareja
  const mates = (st, p) => (two(st) ? st.players.filter(q => q.team === p.team && q.id !== p.id) : []);
  const share = (st, p) => { for (const q of mates(st, p)) { q.life = p.life; q.poison = p.poison; q.cmd = { ...p.cmd }; } };
  const sameTeam = (st, a, b) => two(st) && a.team === b.team;

  // Jugadores a los que afecta: uno, todos los rivales o todos (los eliminados no cuentan)
  function targetsOf(st, src, to) {
    const alive = st.players.filter(p => !p.out);
    if (to === 'opps') return alive.filter(p => !src || (p.id !== src.id && !sameTeam(st, p, src)));
    if (to === 'all') return alive;
    if (String(to).includes(',')) return String(to).split(',').map(x => byId(st, x)).filter(p => p && !p.out); // varios elegidos
    const t = byId(st, to);
    return t ? [t] : [];
  }
  // En Dos Cabezas, «cada rival pierde N» resta N por cada miembro de la pareja (la vida compartida baja 2N): se aplica jugador a jugador

  // Comprueba y calcula; no toca el estado. Devuelve { changes, matrix, text } o lanza Error
  function plan(st, b, nameOf) {
    const type = TYPES[b.type] ? b.type : null;
    if (!type) throw new Error('Tipo de efecto no válido');
    const n = Math.round(Number(b.n));
    if (type === 'set' ? !Number.isFinite(n) || n < -99 || n > LIMIT : type !== 'swap' && (!Number.isFinite(n) || n < 1 || n > 99)) throw new Error(type === 'set' ? 'Total no válido' : 'La cantidad va de 1 a 99');
    const src = b.from ? byId(st, b.from) : null;
    if (b.from && !src) throw new Error('Ese jugador no está en la mesa');
    const nm = p => (nameOf ? nameOf(p) : p.name);
    let tg = type === 'pay' ? (src ? [src] : []) : targetsOf(st, src, b.to);
    if (type === 'swap' && (tg.length !== 1 || !src || tg[0].id === src.id)) throw new Error('Para intercambiar, elige a otro jugador');
    if (type === 'swap' && sameTeam(st, tg[0], src)) throw new Error('Tu pareja ya comparte tus vidas');
    if (!tg.length) throw new Error('No hay a quién aplicarlo');
    if (['cmd', 'dmg', 'poison', 'drain', 'link'].includes(type) && !src) throw new Error('Falta quién lo hace');
    if (type === 'cmd') {
      if (tg.length !== 1) throw new Error('El daño de comandante va a un solo jugador');
      if (tg[0].id === src.id || sameTeam(st, tg[0], src)) throw new Error('El daño de comandante es a un rival');
    }
    if (['dmg', 'poison', 'drain', 'link'].includes(type) && b.to !== 'all') tg = tg.filter(p => p.id !== src.id);
    const ch = new Map(); // pid → { life, poison, cmd: { key: n } }
    const get = p => { if (!ch.has(p.id)) ch.set(p.id, { pid: p.id, life: 0, poison: 0, cmd: {} }); return ch.get(p.id); };
    const matrix = []; // [from, to, n] daño hecho (para la tabla de daños)
    const lifeTg = tg;
    if (type === 'cmd') {
      const key = Number(b.slot) === 1 ? `${src.id}b` : String(src.id);
      const c = get(tg[0]); c.cmd[key] = n; c.life -= n;
      matrix.push([src.id, tg[0].id, n]);
    } else if (type === 'dmg' || type === 'drain' || type === 'link') {
      for (const p of lifeTg) { get(p).life -= n; matrix.push([src.id, p.id, n]); }
      if (type !== 'dmg') { const gain = n * lifeTg.filter(p => !sameTeam(st, p, src) && p.id !== src.id).length; if (gain) get(src).life += gain; }
    } else if (type === 'poison') {
      for (const p of tg) get(p).poison += n;
    } else if (type === 'heal') {
      for (const p of lifeTg) get(p).life += n;
    } else if (type === 'pay') {
      get(src).life -= n;
    } else if (type === 'set') {
      // Fijar un total: en Dos Cabezas una vez por pareja
      const seen = new Set();
      for (const p of tg) { const k = two(st) ? 't' + p.team : p.id; if (seen.has(k)) continue; seen.add(k); get(p).life = n - p.life; }
    } else if (type === 'swap') {
      const t = tg[0]; get(src).life = t.life - src.life; get(t).life = src.life - t.life;
    }
    const who = b.to === 'opps' ? (two(st) ? 'la otra pareja' : 'todos los rivales') : b.to === 'all' ? 'todos' : tg.map(nm).join(', ');
    const amount = type === 'pay' ? `${n} ${n === 1 ? 'vida' : 'vidas'}` : `${n} ${TYPES[type]}`;
    const text = type === 'set' ? `Vidas de ${who} fijadas en ${n}` : type === 'swap' ? `${nm(src)} intercambia sus vidas con ${nm(tg[0])} (${src.life} ↔ ${tg[0].life})`
      : type === 'pay' ? `${nm(src)} paga ${amount}`
      : type === 'heal' ? `${src ? nm(src) + ' cura' : 'Curan'} ${n} a ${who}`
      : `${nm(src)} → ${who}: ${amount}${type === 'cmd' && Number(b.slot) === 1 ? ' (2º comandante)' : ''}`;
    return { type, n, from: src ? src.id : null, to: b.to, changes: [...ch.values()], matrix, text };
  }
  // Aplica (dir = 1) o deshace (dir = −1) un efecto ya calculado
  function run(st, fx, dir = 1) {
    for (const c of fx.changes) {
      const p = byId(st, c.pid); if (!p) continue;
      p.life = Math.max(-99, Math.min(LIMIT, p.life + dir * c.life));
      p.poison = Math.max(0, Math.min(99, p.poison + dir * c.poison));
      for (const [k, v] of Object.entries(c.cmd)) p.cmd[k] = Math.max(0, (p.cmd[k] || 0) + dir * v);
      share(st, p);
    }
    st.dmg = st.dmg || {};
    for (const [f, t, n] of fx.matrix) {
      const row = st.dmg[f] = st.dmg[f] || {};
      row[t] = Math.max(0, (row[t] || 0) + dir * n);
      if (!row[t]) delete row[t];
      if (!Object.keys(row).length) delete st.dmg[f];
    }
    // Primer daño de la partida y último que le ha hecho daño (para sugerir quién le ha eliminado)
    if (dir > 0 && fx.matrix.length) {
      if (!st.firstBlood) st.firstBlood = { from: fx.matrix[0][0], to: fx.matrix[0][1], at: Date.now() };
      st.lastHit = st.lastHit || {};
      for (const [f, t] of fx.matrix) { st.lastHit[t] = f; for (const q of mates(st, byId(st, t) || {})) st.lastHit[q.id] = f; }
    }
    if (dir < 0 && st.firstBlood && !Object.keys(st.dmg).length) st.firstBlood = null;
  }
  // Foto de las vidas (para el gráfico del resumen): al empezar cada turno y al terminar
  function snap(st, label) {
    st.lifeline = st.lifeline || [];
    st.lifeline.push({ at: Date.now(), t: label || null, v: Object.fromEntries(st.players.map(p => [p.id, p.life])) });
    if (st.lifeline.length > 300) st.lifeline.splice(1, st.lifeline.length - 300);
  }
  const api = { TYPES, plan, run, snap, targetsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LifeFx = api;
})(this);
