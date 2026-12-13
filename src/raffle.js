'use strict';
// Sorteo de sobres al final de un torneo (Commander, Melee, Riftbound o Magic). Cada jugador tiene papeletas (tickets): 1 de base
// y las que den las reglas activadas (p. ej. +1 por mesa ganada). La ruleta gira una vez por sobre; al que le toca se le quedan
// los tickets en 1 (los gasta todos menos uno) y sigue participando. Los tickets se pueden tocar a mano y la última tirada se puede deshacer.
const crypto = require('crypto');
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS raffles (id INTEGER PRIMARY KEY, ref TEXT NOT NULL, title TEXT, packs INTEGER NOT NULL DEFAULT 1, prize TEXT,
  rules TEXT, status TEXT NOT NULL DEFAULT 'draft', created_at TEXT DEFAULT (datetime('now')), created_by TEXT);
CREATE TABLE IF NOT EXISTS raffle_entries (raffle_id INTEGER NOT NULL REFERENCES raffles(id) ON DELETE CASCADE, ekey TEXT NOT NULL, name TEXT NOT NULL,
  auto INTEGER NOT NULL DEFAULT 0, tickets INTEGER NOT NULL DEFAULT 1, wins INTEGER NOT NULL DEFAULT 0, excluded INTEGER NOT NULL DEFAULT 0, manual INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (raffle_id, ekey));
CREATE TABLE IF NOT EXISTS raffle_draws (id INTEGER PRIMARY KEY, raffle_id INTEGER NOT NULL REFERENCES raffles(id) ON DELETE CASCADE, n INTEGER NOT NULL,
  ekey TEXT NOT NULL, name TEXT NOT NULL, tickets_before INTEGER, wheel TEXT, at INTEGER NOT NULL, by_user TEXT, undone INTEGER NOT NULL DEFAULT 0);
`);
require('./db').addColumn('raffles', 'mode', "TEXT DEFAULT 'keep1'"); // keep1: al que le toca se queda con 1 ticket y sigue · remove: sale de la ruleta
const { addColumn } = require('./db');
addColumn('raffles', 'base', 'INTEGER DEFAULT 1');      // tickets por participar
addColumn('raffles', 'inherit', 'INTEGER DEFAULT 0');   // sumar los tickets pendientes de cada jugador
addColumn('raffles', 'settled', 'INTEGER DEFAULT 0');
addColumn('raffles', 'save_left', 'INTEGER DEFAULT 1'); // al acabar, guardar lo que le sobra a cada uno como pendiente   // al acabar, los que sobran ya se han guardado
addColumn('raffles', 'pity', 'INTEGER DEFAULT 0');      // Piedad acumulativa: los vales se guardan (sin la participación base) y al que le toca un sobre los pierde todos
addColumn('raffles', 'packs_per', 'INTEGER DEFAULT 0'); // 1 sobre por cada N jugadores (0: los que pongas a mano)
addColumn('raffle_entries', 'pkey', 'TEXT');            // ficha de la persona (para sus tickets pendientes)
addColumn('raffle_entries', 'inherited', 'INTEGER DEFAULT 0');
// Tickets pendientes de cada persona: lo que sobra de cada sorteo y lo que el staff da o quita a mano (por el motivo que sea)
db.exec(`CREATE TABLE IF NOT EXISTS ticket_ledger (id INTEGER PRIMARY KEY, pkey TEXT NOT NULL, delta INTEGER NOT NULL, reason TEXT, raffle_id INTEGER,
  at TEXT DEFAULT (datetime('now')), by_user TEXT)`);
const I = require('./identity');

// Reglas que dan tickets de más (se activan y desactivan en cada sorteo; para añadir una nueva, basta con ponerla aquí)
const RULES = {
  part: { label: 'Por participar', help: 'a cada jugador que juega el torneo (se suma a la participación base)', def: { on: false, n: 1 } },
  win: { label: 'Ganar una mesa / partida', help: 'por cada mesa (Commander; en Dos Cabezas, a cada uno de la pareja) o partida (1 contra 1) ganada', def: { on: true, n: 1 } },
  kill: { label: 'Eliminar a un jugador', help: 'por cada jugador eliminado (Commander, apuntado en el contador)', def: { on: false, n: 1 } },
  full: { label: 'Jugar todas las rondas', help: 'si no se ha ido antes de acabar', def: { on: false, n: 1 } },
  top: { label: 'Quedar entre los 3 primeros', help: 'para el podio', def: { on: false, n: 1 } },
  place: { label: 'Puesto en cada mesa', help: 'por cada mesa según el puesto; en 1 contra 1, ganar es 1º y perder 2º', def: { on: false, n: 0, vals: [3, 2, 1, 0] }, places: true },
};
const defRules = () => Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, { ...r.def }]));
const clampN = v => Math.max(0, Math.min(20, Number(v) || 0));
const rulesOf = r => {
  let x = {}; try { x = JSON.parse(r.rules || '{}') || {}; } catch (e) { x = {}; }
  const d = defRules();
  for (const k of Object.keys(d)) if (x[k]) d[k] = { on: !!x[k].on, n: clampN(x[k].n), ...(RULES[k].places ? { vals: [0, 1, 2, 3].map(i => clampN((x[k].vals || d[k].vals)[i])) } : {}) };
  return d;
};

// ---------- De dónde salen los jugadores y sus méritos ----------
function source(ref) {
  const [kind, idS] = String(ref).split(':'), id = Number(idS);
  if (kind === 'c') {
    const C = require('./commander');
    const ev = C.getEvent(id); if (!ev) return null;
    const ps = db.prepare('SELECT * FROM cmd_players WHERE event_id = ? AND waitlist = 0').all(id);
    const rounds = db.prepare('SELECT COUNT(*) n FROM cmd_rounds WHERE event_id = ?').get(id).n;
    const wins = new Map(db.prepare(`SELECT pd.winner_id id, COUNT(*) n FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id WHERE r.event_id = ? AND pd.reported = 1 AND pd.winner_id IS NOT NULL GROUP BY pd.winner_id`).all(id).map(r => [r.id, r.n]));
    const kills = new Map(db.prepare(`SELECT k.killer_id id, COUNT(*) n FROM cmd_kills k JOIN cmd_pods pd ON pd.id = k.pod_id JOIN cmd_rounds r ON r.id = pd.round_id WHERE r.event_id = ? AND k.killer_id IS NOT NULL GROUP BY k.killer_id`).all(id).map(r => [r.id, r.n]));
    let top = new Map(); try { top = new Map(C.standings(id).slice(0, 3).map(s => [s.id, 1])); } catch (e) { /* sin clasificación */ }
    // Puesto en cada mesa con resultado (el ganador es 1º aunque no se apuntaran los demás puestos)
    const places = new Map();
    for (const s of db.prepare(`SELECT s.player_id id, s.place, pd.winner_id FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id JOIN cmd_rounds r ON r.id = pd.round_id
        WHERE r.event_id = ? AND pd.reported = 1`).all(id)) {
      const pl = s.place || (s.winner_id === s.id ? 1 : null); if (!pl || pl > 4) continue;
      const a = places.get(s.id) || [0, 0, 0, 0]; a[pl - 1]++; places.set(s.id, a);
    }
    const people = require('./people'), idx = people.nameIndex();
    // Victorias: mesas en las que quedó 1º (en Dos Cabezas, los dos de la pareja ganadora)
    return { name: ev.name, href: `/admin/commander/${id}`, players: ps.map(p => ({ key: `c:${p.id}`, pkey: people.cmdKey(p, idx), name: C.pubName(p), part: 1, win: Math.max(wins.get(p.id) || 0, (places.get(p.id) || [0])[0]), kill: kills.get(p.id) || 0,
      full: rounds && p.dropped_round == null ? 1 : 0, top: top.get(p.id) || 0, places: places.get(p.id) || [0, 0, 0, 0] })) };
  }
  if (kind === 't') {
    const data = require('./data');
    const t = data.tournament(id); if (!t) return null;
    const pm = data.playersMap(id), rec = data.records(id);
    const top = new Map(data.standings(id).slice(0, 3).map(s => [s.team_id, 1]));
    const people = require('./people');
    return { name: t.name, href: `/admin/torneos/${id}`, players: [...pm.values()].filter(p => p.status !== 0).map(p => { const rc = rec.get(p.team_id) || {}; return { key: `t:${p.team_id}`, pkey: people.keyForMelee(p), name: data.playerName(p), part: 1,
      win: rc.w || 0, kill: 0, full: p.dropped_round == null ? 1 : 0, top: top.get(p.team_id) || 0, places: [rc.w || 0, rc.l || 0, 0, 0] }; }) };
  }
  return null;
}
const autoOf = (p, rules) => Object.entries(rules).reduce((n, [k, r]) => n + (!r.on ? 0 : RULES[k].places ? (p.places || []).reduce((s, c, i) => s + c * (r.vals[i] || 0), 0) : r.n * (Number(p[k]) || 0)), 0);

// ---------- Tickets pendientes (se arrastran de un sorteo a otro y el staff los toca a mano) ----------
function balances() {
  const m = new Map();
  for (const r of db.prepare('SELECT pkey, SUM(delta) n FROM ticket_ledger GROUP BY pkey').all()) { const k = I.resolve(r.pkey); m.set(k, (m.get(k) || 0) + r.n); }
  for (const [k, n] of m) if (!n) m.delete(k);
  return m;
}
const balance = pkey => (pkey ? Math.max(0, balances().get(I.resolve(pkey)) || 0) : 0);
function give(pkey, delta, reason, by) {
  const k = String(pkey || '').trim(); if (!k) throw new Error('Elige a quién');
  const n = Math.max(-999, Math.min(999, Math.round(Number(delta) || 0))); if (!n) throw new Error('Pon cuántos tickets (en negativo para quitar)');
  if (n < 0 && balance(k) + n < 0) throw new Error(`Solo tiene ${balance(k)} tickets pendientes`);
  db.prepare('INSERT INTO ticket_ledger (pkey, delta, reason, by_user) VALUES (?, ?, ?, ?)').run(I.resolve(k), n, String(reason || '').trim().slice(0, 120) || null, by || null);
}
const ledger = (pkey, limit = 200) => (pkey
  ? db.prepare('SELECT * FROM ticket_ledger ORDER BY id DESC').all().filter(r => I.resolve(r.pkey) === I.resolve(pkey)).slice(0, limit)
  : db.prepare('SELECT * FROM ticket_ledger ORDER BY id DESC LIMIT ?').all(limit));
// Al acabar un sorteo: los heredados se gastan y lo que le queda a cada uno se guarda para el siguiente
function settle(id) {
  const r = get(id); if (!r || r.settled) return;
  db.transaction(() => {
    for (const e of entries(id)) {
      if (!e.pkey) continue;
      if (r.pity) {
        // Piedad acumulativa: al que le ha tocado se le quedan los vales a 0; a los demás, lo que tienen menos la participación base.
        // Si estaba fuera del sorteo, conserva lo que traía y lo que ganó jugando
        // Piedad de 1 vale (Budget · 1D6): quien no se lleva sobre guarda lo que traía + 1; los tickets por victoria solo valían para este sorteo
        const base = r.base == null ? 1 : r.base, now = r.pity === 2 ? (e.excluded ? (e.inherited || 0) : e.wins ? 0 : (e.inherited || 0) + 1)
          : e.excluded ? (e.inherited || 0) + (e.auto || 0) : e.wins ? 0 : Math.max(0, e.tickets - base), d = now - (e.inherited || 0);
        if (d) db.prepare('INSERT INTO ticket_ledger (pkey, delta, reason, raffle_id) VALUES (?, ?, ?, ?)').run(I.resolve(e.pkey), d,
          e.wins && !e.excluded ? `Le tocó ${r.prize || 'sobre'} en «${r.title}»: pierde sus vales` : r.pity === 2 ? `Sin sobre en «${r.title}»: +1 vale` : `Vales de «${r.title}»`, id);
        continue;
      }
      const used = e.excluded ? 0 : e.inherited || 0, left = e.excluded || r.save_left === 0 ? 0 : e.tickets;
      if (left - used) db.prepare('INSERT INTO ticket_ledger (pkey, delta, reason, raffle_id) VALUES (?, ?, ?, ?)').run(I.resolve(e.pkey), left - used, r.save_left === 0 ? `Gastados en «${r.title}»` : `Sobrantes de «${r.title}»${used ? ` (traía ${used})` : ''}`, id);
    }
    db.prepare('UPDATE raffles SET settled = 1 WHERE id = ?').run(id);
  })();
}
function unsettle(id) {
  db.prepare('DELETE FROM ticket_ledger WHERE raffle_id = ?').run(id);
  db.prepare('UPDATE raffles SET settled = 0 WHERE id = ?').run(id);
}

// ---------- Sorteos ----------
const get = id => db.prepare('SELECT * FROM raffles WHERE id = ?').get(id) || null;
const forRef = ref => db.prepare('SELECT * FROM raffles WHERE ref = ? ORDER BY id DESC').all(ref);
function create(ref, by) {
  const s = source(ref); if (!s) throw new Error('No existe ese torneo');
  const id = Number(db.prepare('INSERT INTO raffles (ref, title, packs, rules, created_by, base) VALUES (?, ?, 1, ?, ?, 1)').run(ref, `Sorteo de sobres · ${s.name}`, JSON.stringify(defRules()), by || null).lastInsertRowid);
  if (/^c:/.test(ref)) { // Commander: lo que se configuró en el torneo (Inscripción, premios y sorteo)
    const c = require('./rewards').raffleCfg(require('./commander').getEvent(Number(ref.slice(2))));
    db.prepare("UPDATE raffles SET pity = ?, packs_per = ?, base = ?, rules = ?, mode = 'keep1', inherit = ?, save_left = 1, prize = ? WHERE id = ?").run(c.pity, c.packs_per, c.base, JSON.stringify(c.rules), c.pity ? 1 : 0, c.prize, id);
    recalc(id); return id;
  }
  if (require('./db').settings().raffle_default === 'pity') return applyPity(id), id;
  recalc(id);
  return id;
}
const started = id => db.prepare('SELECT COUNT(*) n FROM raffle_draws WHERE raffle_id = ? AND undone = 0').get(id).n > 0;
// Recalcular tickets con las reglas (los que tocaste a mano se respetan; nuevos jugadores entran). Solo antes de la primera tirada
function recalc(id) {
  const r = get(id); if (!r) return;
  if (started(id)) throw new Error('El sorteo ya ha empezado: los tickets ya no se recalculan (puedes tocarlos a mano)');
  const s = source(r.ref); if (!s) return;
  const rules = rulesOf(r), base = r.base == null ? 1 : r.base;
  if (r.pity) rules.part = { ...rules.part, on: false }; // Piedad acumulativa: 1 participación + victorias (+ lo que traiga); jugar no da tickets de más
  if (r.packs_per > 0) db.prepare('UPDATE raffles SET packs = ? WHERE id = ?').run(Math.max(1, Math.floor(s.players.length / r.packs_per)), id);
  const bal = r.inherit ? balances() : new Map();
  const cur = new Map(db.prepare('SELECT * FROM raffle_entries WHERE raffle_id = ?').all(id).map(e => [e.ekey, e]));
  db.transaction(() => {
    for (const p of s.players) {
      const auto = autoOf(p, rules), e = cur.get(p.key);
      const inh = r.inherit && p.pkey ? Math.max(0, bal.get(I.resolve(p.pkey)) || 0) : 0;
      if (!e) db.prepare('INSERT INTO raffle_entries (raffle_id, ekey, name, auto, tickets, pkey, inherited) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, p.key, p.name, auto, base + auto + inh, p.pkey || null, inh);
      else db.prepare('UPDATE raffle_entries SET name = ?, auto = ?, pkey = ?, inherited = ?, tickets = CASE WHEN manual = 1 THEN tickets ELSE ? END WHERE raffle_id = ? AND ekey = ?').run(p.name, auto, p.pkey || null, inh, base + auto + inh, id, p.key);
    }
  })();
}
// Piedad acumulativa (la de Júpiter): 1 participación base, +1 por mesa ganada, se suman los vales guardados,
// 1 sobre por cada 2 jugadores; al que le toca pierde sus vales (sigue con 1) y los demás los guardan para el siguiente torneo
const PITY = { packs_per: 2, base: 1, rules: { part: { on: false, n: 1 }, win: { on: true, n: 1 }, kill: { on: false, n: 1 }, full: { on: false, n: 1 }, top: { on: false, n: 1 }, place: { on: false, n: 0, vals: [3, 2, 1, 0] } } };
function applyPity(id) {
  const r = get(id); if (!r) throw new Error('No existe ese sorteo');
  if (started(id)) throw new Error('El sorteo ya ha empezado');
  db.prepare("UPDATE raffles SET pity = 1, packs_per = ?, base = ?, rules = ?, mode = 'keep1', inherit = 1, save_left = 1, prize = COALESCE(prize, 'sobre') WHERE id = ?").run(PITY.packs_per, PITY.base, JSON.stringify(PITY.rules), id);
  recalc(id);
}
function saveConfig(id, body) {
  const r = get(id); if (!r) throw new Error('No existe ese sorteo');
  const rules = {};
  for (const k of Object.keys(RULES)) rules[k] = RULES[k].places
    ? { on: !!body[`r_${k}`], n: 0, vals: [1, 2, 3, 4].map(i => clampN(body[`v_${k}_${i}`])) }
    : { on: !!body[`r_${k}`], n: Math.max(0, Math.min(20, Number(body[`n_${k}`]) || 1)) };
  const packs = Math.max(1, Math.min(200, Number(body.packs) || 1));
  const base = Math.max(0, Math.min(20, body.base === '' || body.base == null ? 1 : Number(body.base) || 0));
  const pity = body.pity ? (body.pity_one ? 2 : 1) : 0, mode = pity ? 'keep1' : body.mode === 'remove' ? 'remove' : 'keep1';
  const per = body.packs_auto ? Math.max(1, Math.min(20, Number(body.packs_per) || 2)) : 0;
  db.prepare('UPDATE raffles SET packs = ?, prize = ?, rules = ?, mode = ?, base = ?, inherit = ?, save_left = ?, pity = ?, packs_per = ? WHERE id = ?').run(packs, String(body.prize || '').trim().slice(0, 60) || null, JSON.stringify(rules), mode, base, pity || body.inherit ? 1 : 0, pity || body.save_left ? 1 : 0, pity, per, id);
  if (body.def !== undefined) require('./db').setSetting('raffle_default', body.def ? 'pity' : '');
  if (r.settled) { unsettle(id); if (r.status === 'done') settle(id); } // si ya había acabado, se vuelve a guardar con lo nuevo
  if (!started(id)) recalc(id);
}
function setTickets(id, ekey, tickets, excluded) {
  db.prepare('UPDATE raffle_entries SET tickets = ?, excluded = ?, manual = 1 WHERE raffle_id = ? AND ekey = ?').run(Math.max(0, Math.min(999, Number(tickets) || 0)), excluded ? 1 : 0, id, ekey);
}
function addPerson(id, name, tickets) {
  const n = String(name || '').trim().slice(0, 40); if (!n) throw new Error('Pon un nombre');
  db.prepare('INSERT OR REPLACE INTO raffle_entries (raffle_id, ekey, name, auto, tickets, manual) VALUES (?, ?, ?, 0, ?, 1)').run(id, `x:${n.toLowerCase()}`, n, Math.max(1, Number(tickets) || 1));
}
const entries = id => db.prepare('SELECT * FROM raffle_entries WHERE raffle_id = ? ORDER BY name').all(id);
const draws = id => db.prepare('SELECT * FROM raffle_draws WHERE raffle_id = ? AND undone = 0 ORDER BY n').all(id);

// Girar: elige al azar (con peso por tickets) entre los que tienen tickets y no están fuera
function spin(id, by) {
  return db.transaction(() => {
    const r = get(id); if (!r) throw new Error('No existe ese sorteo');
    const done = draws(id);
    if (done.length >= r.packs) throw new Error(`Ya se han sorteado los ${r.packs} sobres`);
    if (r.settled) unsettle(id); // se han añadido sobres después de acabar: se vuelve a guardar al terminar
    const pool = entries(id).filter(e => !e.excluded && e.tickets > 0);
    const total = pool.reduce((n, e) => n + e.tickets, 0);
    if (!total) throw new Error('No hay nadie con tickets');
    let x = crypto.randomInt(total), win = pool[0];
    for (const e of pool) { if (x < e.tickets) { win = e; break; } x -= e.tickets; }
    const wheel = pool.map(e => ({ k: e.ekey, n: e.name, t: e.tickets }));
    db.prepare('INSERT INTO raffle_draws (raffle_id, n, ekey, name, tickets_before, wheel, at, by_user) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, done.length + 1, win.ekey, win.name, win.tickets, JSON.stringify(wheel), Date.now(), by || null);
    // Según el sorteo: gasta todos sus tickets menos uno y sigue con 1, o sale de la ruleta
    db.prepare('UPDATE raffle_entries SET tickets = ?, wins = wins + 1 WHERE raffle_id = ? AND ekey = ?').run(r.mode === 'remove' ? 0 : r.pity ? (r.base == null ? 1 : r.base) || 1 : 1, id, win.ekey);
    db.prepare("UPDATE raffles SET status = CASE WHEN ? >= packs THEN 'done' ELSE 'running' END WHERE id = ?").run(done.length + 1, id);
    if (done.length + 1 >= r.packs) settle(id);
    return draws(id).pop();
  })();
}
// Deshacer la última tirada (por si se lía): el ganador recupera sus tickets
function undo(id) {
  db.transaction(() => {
    const last = db.prepare('SELECT * FROM raffle_draws WHERE raffle_id = ? AND undone = 0 ORDER BY n DESC LIMIT 1').get(id);
    if (!last) throw new Error('No hay ninguna tirada que deshacer');
    db.prepare('UPDATE raffle_draws SET undone = 1 WHERE id = ?').run(last.id);
    unsettle(id); // si ya se habían guardado los sobrantes, se quitan (se vuelven a guardar al acabar)
    db.prepare('UPDATE raffle_entries SET tickets = ?, wins = MAX(0, wins - 1) WHERE raffle_id = ? AND ekey = ?').run(last.tickets_before, id, last.ekey);
    db.prepare("UPDATE raffles SET status = CASE WHEN ? > 0 THEN 'running' ELSE 'draft' END WHERE id = ?").run(last.n - 1, id);
  })();
}
// Empezar de cero: deshace todas las tiradas (cada ganador recupera sus tickets) y recalcula con el torneo
function reset(id) {
  db.transaction(() => { while (db.prepare('SELECT 1 FROM raffle_draws WHERE raffle_id = ? AND undone = 0').get(id)) undo(id); })();
  try { recalc(id); } catch (e) { /* sin torneo: se queda como estaba antes de girar */ }
}
const remove = id => { unsettle(id); db.prepare('DELETE FROM raffles WHERE id = ?').run(id); };
// Lo que ve la pantalla del sorteo
function view(id) {
  const r = get(id); if (!r) return null;
  const s = source(r.ref) || {};
  const es = entries(id), ds = draws(id);
  return { id: r.id, title: r.title, event: s.name || '', packs: r.packs, prize: r.prize || 'sobre', status: r.status, mode: r.mode || 'keep1',
    pool: es.filter(e => !e.excluded && e.tickets > 0).map(e => ({ k: e.ekey, n: e.name, t: e.tickets })),
    draws: ds.map(d => ({ n: d.n, k: d.ekey, name: d.name, before: d.tickets_before, wheel: JSON.parse(d.wheel || '[]'), at: d.at })),
    winners: Object.values(ds.reduce((m, d) => { (m[d.ekey] = m[d.ekey] || { name: d.name, n: 0 }).n++; return m; }, {})).sort((a, b) => b.n - a.n) };
}
// Histórico de premios de todos los sorteos
const history = () => db.prepare(`SELECT d.*, r.title, r.ref, r.prize FROM raffle_draws d JOIN raffles r ON r.id = d.raffle_id WHERE d.undone = 0 ORDER BY d.at DESC LIMIT 2000`).all();

module.exports = { reset, applyPity, RULES, rulesOf, balances, balance, give, ledger, settle, create, get, forRef, recalc, saveConfig, setTickets, addPerson, entries, draws, spin, undo, remove, view, history, source, started };
