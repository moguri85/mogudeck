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

// Reglas que dan tickets de más (se activan y desactivan en cada sorteo; para añadir una nueva, basta con ponerla aquí)
const RULES = {
  win: { label: 'Ganar una mesa / partida', help: 'por cada mesa (Commander) o partida (1 contra 1) ganada', def: { on: true, n: 1 } },
  kill: { label: 'Eliminar a un jugador', help: 'por cada jugador eliminado (Commander, apuntado en el contador)', def: { on: false, n: 1 } },
  full: { label: 'Jugar todas las rondas', help: 'si no se ha ido antes de acabar', def: { on: false, n: 1 } },
  top: { label: 'Quedar entre los 3 primeros', help: 'para el podio', def: { on: false, n: 1 } },
};
const defRules = () => Object.fromEntries(Object.entries(RULES).map(([k, r]) => [k, { ...r.def }]));
const rulesOf = r => { let x = {}; try { x = JSON.parse(r.rules || '{}') || {}; } catch (e) { x = {}; } const d = defRules(); for (const k of Object.keys(d)) if (x[k]) d[k] = { on: !!x[k].on, n: Math.max(0, Math.min(20, Number(x[k].n) || 0)) }; return d; };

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
    return { name: ev.name, href: `/admin/commander/${id}`, players: ps.map(p => ({ key: `c:${p.id}`, name: C.pubName(p), win: wins.get(p.id) || 0, kill: kills.get(p.id) || 0,
      full: rounds && p.dropped_round == null ? 1 : 0, top: top.get(p.id) || 0 })) };
  }
  if (kind === 't') {
    const data = require('./data');
    const t = data.tournament(id); if (!t) return null;
    const pm = data.playersMap(id), rec = data.records(id);
    const top = new Map(data.standings(id).slice(0, 3).map(s => [s.team_id, 1]));
    return { name: t.name, href: `/admin/torneos/${id}`, players: [...pm.values()].filter(p => p.status !== 0).map(p => ({ key: `t:${p.team_id}`, name: data.playerName(p),
      win: (rec.get(p.team_id) || {}).w || 0, kill: 0, full: p.dropped_round == null ? 1 : 0, top: top.get(p.team_id) || 0 })) };
  }
  return null;
}
const autoOf = (p, rules) => Object.entries(rules).reduce((n, [k, r]) => n + (r.on ? r.n * (Number(p[k]) || 0) : 0), 0);

// ---------- Sorteos ----------
const get = id => db.prepare('SELECT * FROM raffles WHERE id = ?').get(id) || null;
const forRef = ref => db.prepare('SELECT * FROM raffles WHERE ref = ? ORDER BY id DESC').all(ref);
function create(ref, by) {
  const s = source(ref); if (!s) throw new Error('No existe ese torneo');
  const id = Number(db.prepare('INSERT INTO raffles (ref, title, packs, rules, created_by) VALUES (?, ?, 1, ?, ?)').run(ref, `Sorteo de sobres · ${s.name}`, JSON.stringify(defRules()), by || null).lastInsertRowid);
  recalc(id);
  return id;
}
const started = id => db.prepare('SELECT COUNT(*) n FROM raffle_draws WHERE raffle_id = ? AND undone = 0').get(id).n > 0;
// Recalcular tickets con las reglas (los que tocaste a mano se respetan; nuevos jugadores entran). Solo antes de la primera tirada
function recalc(id) {
  const r = get(id); if (!r) return;
  if (started(id)) throw new Error('El sorteo ya ha empezado: los tickets ya no se recalculan (puedes tocarlos a mano)');
  const s = source(r.ref); if (!s) return;
  const rules = rulesOf(r);
  const cur = new Map(db.prepare('SELECT * FROM raffle_entries WHERE raffle_id = ?').all(id).map(e => [e.ekey, e]));
  db.transaction(() => {
    for (const p of s.players) {
      const auto = autoOf(p, rules), e = cur.get(p.key);
      if (!e) db.prepare('INSERT INTO raffle_entries (raffle_id, ekey, name, auto, tickets) VALUES (?, ?, ?, ?, ?)').run(id, p.key, p.name, auto, 1 + auto);
      else db.prepare('UPDATE raffle_entries SET name = ?, auto = ?, tickets = CASE WHEN manual = 1 THEN tickets ELSE ? END WHERE raffle_id = ? AND ekey = ?').run(p.name, auto, 1 + auto, id, p.key);
    }
  })();
}
function saveConfig(id, body) {
  const r = get(id); if (!r) throw new Error('No existe ese sorteo');
  const rules = {};
  for (const k of Object.keys(RULES)) rules[k] = { on: !!body[`r_${k}`], n: Math.max(0, Math.min(20, Number(body[`n_${k}`]) || 1)) };
  const packs = Math.max(1, Math.min(200, Number(body.packs) || 1));
  const mode = body.mode === 'remove' ? 'remove' : 'keep1';
  db.prepare('UPDATE raffles SET packs = ?, prize = ?, rules = ?, mode = ? WHERE id = ?').run(packs, String(body.prize || '').trim().slice(0, 60) || null, JSON.stringify(rules), mode, id);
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
    const pool = entries(id).filter(e => !e.excluded && e.tickets > 0);
    const total = pool.reduce((n, e) => n + e.tickets, 0);
    if (!total) throw new Error('No hay nadie con tickets');
    let x = crypto.randomInt(total), win = pool[0];
    for (const e of pool) { if (x < e.tickets) { win = e; break; } x -= e.tickets; }
    const wheel = pool.map(e => ({ k: e.ekey, n: e.name, t: e.tickets }));
    db.prepare('INSERT INTO raffle_draws (raffle_id, n, ekey, name, tickets_before, wheel, at, by_user) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, done.length + 1, win.ekey, win.name, win.tickets, JSON.stringify(wheel), Date.now(), by || null);
    // Según el sorteo: gasta todos sus tickets menos uno y sigue con 1, o sale de la ruleta
    db.prepare('UPDATE raffle_entries SET tickets = ?, wins = wins + 1 WHERE raffle_id = ? AND ekey = ?').run(r.mode === 'remove' ? 0 : 1, id, win.ekey);
    db.prepare("UPDATE raffles SET status = CASE WHEN ? >= packs THEN 'done' ELSE 'running' END WHERE id = ?").run(done.length + 1, id);
    return draws(id).pop();
  })();
}
// Deshacer la última tirada (por si se lía): el ganador recupera sus tickets
function undo(id) {
  db.transaction(() => {
    const last = db.prepare('SELECT * FROM raffle_draws WHERE raffle_id = ? AND undone = 0 ORDER BY n DESC LIMIT 1').get(id);
    if (!last) throw new Error('No hay ninguna tirada que deshacer');
    db.prepare('UPDATE raffle_draws SET undone = 1 WHERE id = ?').run(last.id);
    db.prepare('UPDATE raffle_entries SET tickets = ?, wins = MAX(0, wins - 1) WHERE raffle_id = ? AND ekey = ?').run(last.tickets_before, id, last.ekey);
    db.prepare("UPDATE raffles SET status = CASE WHEN ? > 0 THEN 'running' ELSE 'draft' END WHERE id = ?").run(last.n - 1, id);
  })();
}
const remove = id => db.prepare('DELETE FROM raffles WHERE id = ?').run(id);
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

module.exports = { RULES, rulesOf, create, get, forRef, recalc, saveConfig, setTickets, addPerson, entries, draws, spin, undo, remove, view, history, source, started };
