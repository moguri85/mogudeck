// Desempate de mesa con 1D6 (reglamento «Budget 70 · Piedad acumulativa»).
// Al empezar el torneo se tira 1D6 y ese criterio decide los puestos cuando un jugador elimina a varios a la vez
// o cuando se acaba el tiempo con varios vivos. Si siguen empatados, se tira otro dado (otro criterio) solo entre los empatados.
// Lo usan el navegador (contador de vidas, torneo y casual) y el servidor (pruebas y página del torneo).
(function (root) {
  const CRIT = {
    1: { name: 'Orden de turno', short: 'Turno', help: 'en el sentido de las agujas del reloj, desde quien elimina (ataque simultáneo) o desde quien empezó la partida (fin del tiempo)', unit: '' },
    2: { name: 'Vidas', short: 'Vidas', help: 'de más a menos vidas (en un ataque simultáneo, las que tenía justo antes del daño)', unit: 'vidas' },
    3: { name: 'Daño de comandante infligido', short: 'Comandante hecho', help: 'de más a menos daño de combate hecho por su comandante en la partida', unit: 'hecho' },
    4: { name: 'Permanentes en mesa', short: 'Permanentes', help: 'de más a menos permanentes que no son tierra ni ficha', unit: 'permanentes', manual: true, ask: 'Permanentes que no son tierra ni ficha' },
    5: { name: 'Daño de comandante recibido', short: 'Comandante recibido', help: 'de menos a más daño de comandante recibido (sumando todos los comandantes)', unit: 'recibido' },
    6: { name: 'Fuentes de maná en mesa', short: 'Fuentes de maná', help: 'de más a menos permanentes que pueden generar maná (tierras, artefactos, criaturas…)', unit: 'fuentes', manual: true, ask: 'Permanentes que generan maná' },
  };
  const rnd = () => {
    try { const a = new Uint32Array(1); (root.crypto || require('crypto').webcrypto).getRandomValues(a); return a[0] / 4294967296; } catch (e) { return Math.random(); }
  };
  const roll = () => 1 + Math.floor(rnd() * 6);
  // Otro criterio distinto de los ya usados (si ya se han usado todos, cualquiera)
  function rollOther(used) {
    const left = [1, 2, 3, 4, 5, 6].filter(n => !(used || []).includes(n));
    return left.length ? left[Math.floor(rnd() * left.length)] : roll();
  }
  const byId = (st, id) => st.players.find(p => p.id === Number(id));
  const cmdDealt = (st, p) => st.players.reduce((s, q) => s + (q.id === p.id ? 0 : (Number((q.cmd || {})[p.id]) || 0) + (Number((q.cmd || {})[`${p.id}b`]) || 0)), 0);
  const cmdTaken = p => Object.values(p.cmd || {}).reduce((s, v) => s + (Number(v) || 0), 0);

  // Valor de cada jugador para el criterio (más alto = mejor puesto) y lo que se enseña.
  // ctx: { ring: [ids en el sentido de las agujas del reloj], ref: id desde el que se cuenta el turno, life: {id: vidas}, counts: {id: número} }
  function value(crit, st, id, ctx = {}) {
    const p = byId(st, id); if (!p) return { v: -Infinity, show: '—' };
    switch (Number(crit)) {
      case 1: {
        const ring = (ctx.ring && ctx.ring.length ? ctx.ring : st.players.slice().sort((a, b) => a.seat - b.seat).map(q => q.id)).map(Number);
        const n = ring.length, i = ring.indexOf(p.id), r = ring.indexOf(Number(ctx.ref));
        if (i < 0) return { v: -Infinity, show: '—' };
        const d = r < 0 ? i : (i - r + n) % n; // 0 = el de referencia (empezó la partida); 1 = el siguiente…
        return { v: -d, show: d === 0 ? 'empieza' : `${d}º después` };
      }
      case 2: { const l = ctx.life && ctx.life[p.id] != null && ctx.life[p.id] !== '' ? Number(ctx.life[p.id]) : p.life; return { v: l, show: `${l} ${Math.abs(l) === 1 ? 'vida' : 'vidas'}` }; }
      case 3: { const d = cmdDealt(st, p); return { v: d, show: `${d} hecho` }; }
      case 5: { const d = cmdTaken(p); return { v: -d, show: `${d} recibido` }; }
      case 4: case 6: {
        const c = ctx.counts && ctx.counts[p.id];
        if (c == null || c === '' || !Number.isFinite(Number(c))) return { v: null, show: '¿?' };
        return { v: Number(c), show: `${Number(c)} ${CRIT[crit].unit}` };
      }
      default: return { v: 0, show: '' };
    }
  }
  const missing = (crit, st, ids, ctx) => ids.filter(id => value(crit, st, id, ctx).v == null);
  // Agrupa de mejor a peor; los que tienen el mismo valor quedan juntos (empate)
  function groups(crit, st, ids, ctx) {
    const vals = ids.map(id => { const x = value(crit, st, id, ctx); return { id: Number(id), v: x.v == null ? -Infinity : x.v }; });
    vals.sort((a, b) => b.v - a.v);
    const out = [];
    for (const x of vals) { const g = out[out.length - 1]; if (g && g.v === x.v) g.ids.push(x.id); else out.push({ v: x.v, ids: [x.id] }); }
    return out.map(g => g.ids);
  }
  // Filas de la clasificación: { ids, crits } (crits = criterios aplicados a esa fila). Resuelta cuando todas tienen un jugador.
  // step(rows, i, crit, st, ctx): aplica un criterio más a la fila i (los empatados) y la parte en sus nuevas filas
  function start(crit, st, ids, ctx) { return groups(crit, st, ids, ctx).map(g => ({ ids: g, crits: [Number(crit)] })); }
  function step(rows, i, crit, st, ctx) {
    const r = rows[i]; if (!r || r.ids.length < 2) return rows;
    const parts = groups(crit, st, r.ids, ctx).map(g => ({ ids: g, crits: [...r.crits, Number(crit)] }));
    return [...rows.slice(0, i), ...parts, ...rows.slice(i + 1)];
  }
  const done = rows => rows.every(r => r.ids.length === 1);
  const order = rows => rows.flatMap(r => r.ids);
  const api = { CRIT, roll, rollOther, value, groups, start, step, done, order, missing, cmdDealt, cmdTaken };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TieBreak = api;
})(typeof window !== 'undefined' ? window : this);
