'use strict';
// Torneos multijugador (Commander) gestionados en esta web: mesas de 3/4, suizo y desempates.
const { db, setting } = require('./db');

// Nombre público: usuario de Melee salvo que en Ajustes se permita el nombre real
const pubName = p => (setting('show_real_names') === '1' || !p.username ? p.name : p.username);

db.exec(`
CREATE TABLE IF NOT EXISTS cmd_events (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  start_date TEXT,
  melee_tournament_id INTEGER,
  rounds_planned INTEGER DEFAULT 4,
  round_minutes INTEGER DEFAULT 75,
  draw_points INTEGER DEFAULT 1,
  three_pods TEXT DEFAULT 'bottom',
  tiebreak TEXT DEFAULT 'points',
  final_top4 INTEGER DEFAULT 0,
  status TEXT DEFAULT 'setup',
  price_cents INTEGER,
  public INTEGER DEFAULT 1,
  notified_round INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cmd_players (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES cmd_events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  username TEXT,
  user_key TEXT,
  dropped_round INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_cmdp_event ON cmd_players(event_id);
CREATE TABLE IF NOT EXISTS cmd_rounds (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES cmd_events(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'swiss',
  timer_end TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS cmd_pods (
  id INTEGER PRIMARY KEY,
  round_id INTEGER NOT NULL REFERENCES cmd_rounds(id) ON DELETE CASCADE,
  table_number INTEGER NOT NULL,
  size INTEGER NOT NULL,
  winner_id INTEGER,
  is_draw INTEGER DEFAULT 0,
  reported INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS cmd_seats (
  pod_id INTEGER NOT NULL REFERENCES cmd_pods(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES cmd_players(id) ON DELETE CASCADE,
  seat INTEGER NOT NULL,
  PRIMARY KEY (pod_id, player_id)
);
`);

const { addColumn } = require('./db');
addColumn('cmd_pods', 'proposed_winner', 'INTEGER');
addColumn('cmd_pods', 'proposed_draw', 'INTEGER DEFAULT 0');
addColumn('cmd_pods', 'proposed_by', 'INTEGER');
addColumn('cmd_pods', 'proposed_at', 'TEXT');
addColumn('cmd_players', 'deck', 'TEXT');
addColumn('cmd_events', 'info', 'TEXT');
addColumn('cmd_events', 'self_report', 'INTEGER DEFAULT 1');
addColumn('cmd_events', 'budget_cents', 'INTEGER');
addColumn('cmd_players', 'deck_value_cents', 'INTEGER');
addColumn('cmd_players', 'deck_value_at', 'TEXT');
addColumn('cmd_players', 'deck_list', 'TEXT');
addColumn('cmd_players', 'deck_detail', 'TEXT');
addColumn('cmd_events', 'budget_ex_basics', 'INTEGER DEFAULT 1');
addColumn('cmd_events', 'budget_ex_commander', 'INTEGER DEFAULT 0');
addColumn('cmd_events', 'budget_lock', 'INTEGER DEFAULT 1');
addColumn('cmd_players', 'person_key', 'TEXT');
// Puntuación configurable: 'size' (el ganador suma según el tamaño de la mesa) o 'places' (puntos por puesto: 1º, 2º, 3º, 4º)
addColumn('cmd_events', 'scoring', "TEXT DEFAULT 'size'");
addColumn('cmd_events', 'pts_win4', 'INTEGER DEFAULT 4');
addColumn('cmd_events', 'pts_win3', 'INTEGER DEFAULT 3');
addColumn('cmd_events', 'pts_loss', 'INTEGER DEFAULT 0');
addColumn('cmd_events', 'pts_places', "TEXT DEFAULT '3,2,1,0'");
addColumn('cmd_seats', 'place', 'INTEGER');
addColumn('cmd_events', 'bracket_max', 'INTEGER');
addColumn('cmd_events', 'bracket_rules', 'TEXT'); // brackets nuevos (diciembre de 2026) o antiguos; vacío: los de la tienda
addColumn('cmd_players', 'deck_bracket', 'INTEGER');
addColumn('cmd_events', 'avoid_regulars', 'INTEGER DEFAULT 1');
addColumn('cmd_pods', 'reported_at', 'TEXT');
addColumn('cmd_events', 'finished_at', 'TEXT');
addColumn('cmd_events', 'balance_bracket', 'INTEGER DEFAULT 1');
addColumn('cmd_players', 'deck_legal', 'INTEGER');
addColumn('cmd_events', 'legal_check', 'INTEGER DEFAULT 0');
addColumn('cmd_events', 'checkin_code', 'TEXT');
addColumn('cmd_players', 'checked_in_at', 'TEXT');
addColumn('cmd_pods', 'proposed_places', 'TEXT');
addColumn('cmd_players', 'claim_hash', 'TEXT');
addColumn('cmd_players', 'claim_at', 'TEXT');
addColumn('cmd_players', 'phone_locked', 'INTEGER DEFAULT 0');
// Cuentas, inscripción desde la web, lista de espera y pagos
addColumn('cmd_players', 'account_id', 'INTEGER');
addColumn('cmd_players', 'paid', 'INTEGER DEFAULT 0');
addColumn('cmd_players', 'paid_at', 'TEXT');
addColumn('cmd_players', 'paid_method', 'TEXT');
addColumn('cmd_players', 'paid_by', 'TEXT');
addColumn('cmd_players', 'waitlist', 'INTEGER DEFAULT 0');
addColumn('cmd_players', 'signed_via', 'TEXT');
addColumn('cmd_players', 'signed_at', 'TEXT');
addColumn('cmd_events', 'self_signup', 'INTEGER DEFAULT 0');
addColumn('cmd_events', 'max_players', 'INTEGER');
// Modalidad: 'ffa' (todos contra todos, mesas de 3/4) o '2hg' (Gigante de Dos Cabezas: parejas, mesas de 2 parejas)
addColumn('cmd_events', 'format', "TEXT DEFAULT 'ffa'");
addColumn('cmd_events', 'pts_2hg_win', 'INTEGER DEFAULT 3');
addColumn('cmd_players', 'mate_id', 'INTEGER');   // su pareja en Dos Cabezas (las dos fichas se apuntan la una a la otra)
addColumn('cmd_players', 'mate_wish', 'TEXT');    // con quién dice que viene al apuntarse
// Reglamento de mesa: 'jupiter' (el de la tienda) o 'd6' (Budget · desempate 1D6: al empezar se tira 1D6 y ese criterio
// decide los puestos cuando alguien elimina a varios a la vez o se acaba el tiempo con varios vivos)
addColumn('cmd_events', 'ruleset', "TEXT DEFAULT 'jupiter'");
addColumn('cmd_events', 'd6_crit', 'INTEGER');
addColumn('cmd_events', 'd6_at', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS cmd_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER, player_id INTEGER, action TEXT, detail TEXT, ip TEXT, ua TEXT, at TEXT DEFAULT (datetime('now'))
)`);

// ---------- Utilidades ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const pairKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

// Tamaños de mesa: solo 4 y 3, el máximo número de mesas de 4. Nunca mesas de 2.
// 5 jugadores es el único caso imposible: se devuelve una mesa de 5.
function podSizes(n) {
  if (n < 3) return null;
  if (n === 5) return [5];
  const threes = (4 - (n % 4)) % 4;
  const fours = (n - 3 * threes) / 4;
  return [...Array(fours).fill(4), ...Array(threes).fill(3)];
}

// Rondas de suizo según jugadores: es también el máximo permitido (se pueden jugar menos)
function recommendedRounds(n) {
  if (n <= 8) return 3;
  if (n <= 16) return 4;
  if (n <= 32) return 5;
  return 6;
}

// Máximo de rondas suizas del evento: según los jugadores que han empezado (o los apuntados si aún no empezó)
// Dos Cabezas: suizo de parejas (una contra otra)
function teamRounds(t) {
  if (t <= 2) return 1;
  if (t <= 4) return 2;
  if (t <= 8) return 3;
  if (t <= 16) return 4;
  return 5;
}
function maxSwissRounds(eventId) {
  if (is2hg(getEvent(eventId))) {
    const t = teamsOf(eventId).teams.filter(x => x.a.dropped_round == null && x.b.dropped_round == null).length;
    const n = db.prepare('SELECT COUNT(*) c FROM cmd_players WHERE event_id = ? AND dropped_round IS NULL AND COALESCE(waitlist, 0) = 0').get(eventId).c;
    return teamRounds(Math.max(2, t, Math.floor(n / 2)));
  }
  const started = db.prepare(`SELECT COUNT(DISTINCT s.player_id) c FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id
    JOIN cmd_rounds r ON r.id = pd.round_id WHERE r.event_id = ? AND r.kind = 'swiss'`).get(eventId).c;
  const n = started || db.prepare('SELECT COUNT(*) c FROM cmd_players WHERE event_id = ? AND dropped_round IS NULL AND COALESCE(waitlist, 0) = 0').get(eventId).c;
  return recommendedRounds(n);
}
function roundLimit(eventId) {
  const ev = getEvent(eventId);
  return Math.min(ev.rounds_planned || 99, maxSwissRounds(eventId));
}

// Limpieza al terminar o al completar una ronda: sin relojes activos
function stopTimers(eventId, roundId = null) {
  if (roundId) db.prepare('UPDATE cmd_rounds SET timer_end = NULL WHERE id = ?').run(roundId);
  else db.prepare('UPDATE cmd_rounds SET timer_end = NULL WHERE event_id = ?').run(eventId);
}

function finishEvent(eventId) {
  db.transaction(() => {
    stopTimers(eventId);
    db.prepare("UPDATE cmd_events SET status = 'finished', finished_at = datetime('now') WHERE id = ?").run(eventId);
  })();
}

// ---------- Lecturas ----------
const getEvent = id => db.prepare('SELECT * FROM cmd_events WHERE id = ?').get(id);
const players = id => db.prepare('SELECT * FROM cmd_players WHERE event_id = ? AND COALESCE(waitlist, 0) = 0 ORDER BY name COLLATE NOCASE').all(id);
const waitlisted = id => db.prepare('SELECT * FROM cmd_players WHERE event_id = ? AND waitlist = 1 ORDER BY signed_at, id').all(id);
const rounds = id => db.prepare('SELECT * FROM cmd_rounds WHERE event_id = ? ORDER BY number').all(id);

function podsOfRound(roundId) {
  const pods = db.prepare('SELECT * FROM cmd_pods WHERE round_id = ? ORDER BY table_number').all(roundId);
  const seatQ = db.prepare(`SELECT s.seat, s.place, p.id, p.name, p.username, p.deck FROM cmd_seats s JOIN cmd_players p ON p.id = s.player_id
    WHERE s.pod_id = ? ORDER BY s.seat`);
  return pods.map(p => ({ ...p, players: seatQ.all(p.id) }));
}

function currentRound(eventId) {
  return db.prepare('SELECT * FROM cmd_rounds WHERE event_id = ? ORDER BY number DESC LIMIT 1').get(eventId) || null;
}

function roundComplete(roundId) {
  return db.prepare('SELECT COUNT(*) c FROM cmd_pods WHERE round_id = ? AND reported = 0').get(roundId).c === 0;
}

// ---------- Gigante de Dos Cabezas ----------
const is2hg = ev => !!ev && ev.format === '2hg';
// Reglamento con desempate 1D6 (solo todos contra todos)
const isD6 = ev => !!ev && ev.ruleset === 'd6' && !is2hg(ev);
function rollD6(eventId) {
  const n = require('../public/tiebreak').roll();
  db.prepare("UPDATE cmd_events SET d6_crit = ?, d6_at = datetime('now') WHERE id = ?").run(n, eventId);
  return n;
}
function d6Info(ev) {
  if (!isD6(ev)) return null;
  const C6 = require('../public/tiebreak').CRIT, c = ev.d6_crit && C6[ev.d6_crit];
  return { crit: ev.d6_crit || null, name: c ? c.name : null, help: c ? c.help : null, at: ev.d6_at || null };
}
const normName = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^@/, '').replace(/\s+/g, ' ').trim();
const sameDeck = (a, b) => !!a && !!b && normName(a) === normName(b);
const teamName = (a, b) => `${pubName(a)} y ${pubName(b)}`;
// Parejas del evento (las dos fichas se apuntan la una a la otra) y jugadores sueltos
function teamsOf(eventId) {
  const ps = players(eventId), byId = new Map(ps.map(p => [p.id, p])), seen = new Set(), teams = [], solo = [];
  for (const p of ps) {
    if (seen.has(p.id)) continue;
    const m = p.mate_id ? byId.get(p.mate_id) : null;
    seen.add(p.id);
    if (m && m.mate_id === p.id) { seen.add(m.id); const [a, b] = p.id < m.id ? [p, m] : [m, p]; teams.push({ key: a.id, ids: [a.id, b.id], a, b, name: teamName(a, b), clash: sameDeck(a.deck, b.deck) }); }
    else solo.push(p);
  }
  return { teams, solo };
}
const mateId = pid => { const p = db.prepare('SELECT id, mate_id FROM cmd_players WHERE id = ?').get(pid); if (!p || !p.mate_id) return null; const m = db.prepare('SELECT mate_id FROM cmd_players WHERE id = ?').get(p.mate_id); return m && m.mate_id === p.id ? p.mate_id : null; };
const playedAny = ids => ids.some(id => db.prepare('SELECT 1 FROM cmd_seats WHERE player_id = ?').get(id));
function setMate(eventId, a, b) {
  a = Number(a); b = Number(b);
  if (a === b) throw new Error('Elige a dos jugadores distintos');
  const pa = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(a, eventId), pb = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(b, eventId);
  if (!pa || !pb) throw new Error('Jugador no encontrado');
  const touched = [a, b, mateId(a), mateId(b)].filter(Boolean);
  if (playedAny(touched)) throw new Error('Ya han jugado alguna ronda: no se puede cambiar la pareja');
  if (sameDeck(pa.deck, pb.deck)) throw new Error(`Los dos llevan ${pa.deck}: la pareja tiene que llevar mazos distintos`);
  db.transaction(() => {
    db.prepare(`UPDATE cmd_players SET mate_id = NULL WHERE event_id = ? AND (id IN (${touched.map(() => '?').join(',')}) OR mate_id IN (?, ?))`).run(eventId, ...touched, a, b);
    db.prepare('UPDATE cmd_players SET mate_id = ? WHERE id = ?').run(b, a);
    db.prepare('UPDATE cmd_players SET mate_id = ? WHERE id = ?').run(a, b);
  })();
}
function unsetMate(eventId, a) {
  const m = mateId(Number(a));
  if (playedAny([Number(a), m].filter(Boolean))) throw new Error('Ya han jugado alguna ronda: no se puede deshacer la pareja');
  db.prepare('UPDATE cmd_players SET mate_id = NULL WHERE event_id = ? AND (id = ? OR mate_id = ?)').run(eventId, Number(a), Number(a));
}
// Quién encaja con «con quién vengo»: nombre o nick del otro jugador
function wishTarget(p, pool) {
  const w = normName(p.mate_wish);
  if (w.length < 2) return null;
  const hits = pool.filter(o => o.id !== p.id && [o.name, o.username].some(n => n && (normName(n) === w || normName(n).split(' ')[0] === w || normName(n).startsWith(w + ' '))));
  return hits.length === 1 ? hits[0] : null;
}
// Junta a los sueltos: primero los que se han nombrado (si el otro no ha pedido a otra persona), luego al azar si se pide
function autoMates(eventId, { random = false } = {}) {
  const made = [];
  let { solo } = teamsOf(eventId);
  solo = solo.filter(p => p.dropped_round == null && !playedAny([p.id]));
  for (const p of [...solo]) {
    if (!solo.includes(p)) continue;
    const t = wishTarget(p, solo);
    if (!t) continue;
    const back = wishTarget(t, solo);
    if (t.mate_wish && (!back || back.id !== p.id)) continue;
    if (sameDeck(p.deck, t.deck)) continue;
    setMate(eventId, p.id, t.id); made.push([p, t]); solo = solo.filter(x => x !== p && x !== t);
  }
  if (random) {
    const rand = rng(Date.now() % 1e9);
    const rest = shuffle(solo.filter(p => !normName(p.mate_wish)), rand).concat(solo.filter(p => normName(p.mate_wish)));
    while (rest.length >= 2) {
      const p = rest.shift(), i = rest.findIndex(o => !sameDeck(o.deck, p.deck));
      if (i < 0) break;
      const [t] = rest.splice(i, 1);
      setMate(eventId, p.id, t.id); made.push([p, t]);
    }
  }
  return made;
}
// La pareja tiene que llevar mazos distintos
function deckClashMsg(eventId, playerId, deck) {
  const ev = getEvent(eventId);
  if (!is2hg(ev) || !deck) return null;
  const m = mateId(playerId);
  const mp = m && db.prepare('SELECT name, deck FROM cmd_players WHERE id = ?').get(m);
  return mp && sameDeck(mp.deck, deck) ? `${mp.name}, tu pareja, ya lleva ${mp.deck}: en Dos Cabezas la pareja tiene que llevar mazos distintos` : null;
}
// Clasificación por parejas (las dos fichas suman lo mismo)
function teamStandings(eventId, st = standings(eventId)) {
  const { teams } = teamsOf(eventId);
  const of = new Map(); teams.forEach(t => t.ids.forEach(id => of.set(id, t)));
  const seen = new Set(), rows = [];
  for (const p of st) {
    const t = of.get(p.id); if (!t || seen.has(t.key)) continue;
    seen.add(t.key);
    const q = st.find(x => x.id === (t.a.id === p.id ? t.b.id : t.a.id)) || {};
    rows.push({ ...p, key: t.key, ids: t.ids, mate: q, name: t.name, deck: [p.deck, q.deck].filter(Boolean).join(' / '), dropped: p.dropped != null || q.dropped != null ? (p.dropped ?? q.dropped) : null,
      finalist: !!(p.finalist || q.finalist), champion: !!(p.champion || q.champion) });
  }
  const fin = rows.filter(r => r.finalist), rest = rows.filter(r => !r.finalist);
  fin.forEach((r, i) => { r.rank = r.champion ? 1 : i + 1; });
  sharedRanks(rest, fin.length);
  return [...fin, ...rest];
}

// ---------- Puntuación ----------
function placesList(ev) {
  return String(ev.pts_places || '3,2,1,0').split(/[,;\s]+/).map(Number).filter(n => Number.isFinite(n));
}
// Puntos de un jugador en una mesa con resultado. place: su puesto (1 = ganador) o null
function pointsFor(ev, pod, place) {
  if (pod.is_draw) return ev.draw_points ?? 1;
  if (is2hg(ev)) return place === 1 ? ev.pts_2hg_win ?? 3 : ev.pts_loss ?? 0;
  if (ev.scoring === 'places') {
    if (!place) return ev.pts_loss ?? 0;
    const l = placesList(ev);
    return l[place - 1] ?? l[l.length - 1] ?? 0;
  }
  if (place === 1) return pod.size >= 4 ? ev.pts_win4 ?? 4 : ev.pts_win3 ?? 3;
  return ev.pts_loss ?? 0;
}
// Texto corto con el sistema de puntos del evento
function scoringText(ev) {
  if (is2hg(ev)) return `Dos Cabezas: la pareja que gana ${ev.pts_2hg_win ?? 3} pts cada uno · la que pierde ${ev.pts_loss ?? 0} · sin empates`;
  if (ev.scoring === 'places') {
    const l = placesList(ev);
    return `por puestos: ${l.map((v, i) => `${i + 1}º ${v}`).join(' · ')} pts · sin empates (se desempata siempre)`;
  }
  const w4 = ev.pts_win4 ?? 4, w3 = ev.pts_win3 ?? 3, lo = ev.pts_loss ?? 0;
  return `ganador ${w4} pts en mesa de 4 y ${w3} en mesa de 3 · resto ${lo} · sin empates (se desempata siempre)`;
}

// ---------- Clasificación ----------
// Solo por puntos: el ganador suma tantos puntos como jugadores había en su mesa (4 o 3); empate: draw_points a cada uno.
// Empatados a puntos comparten puesto. Para emparejar y para el corte de la mesa final se ordena por sorteo fijo.
function sharedRanks(list, offset = 0) {
  list.forEach(p => { p.rank = offset + 1 + list.filter(o => o.points > p.points).length; });
}

function standings(eventId, { includeFinal = true } = {}) {
  const ev = getEvent(eventId);
  const list = players(eventId);
  const st = new Map(list.map(p => [p.id, {
    id: p.id, name: p.name, username: p.username, user_key: p.user_key, person_key: p.person_key, deck: p.deck, deckValue: p.deck_value_cents, deckBracket: p.deck_bracket, deckLegal: p.deck_legal, checkedIn: p.checked_in_at, dropped: p.dropped_round,
    points: 0, wins: 0, draws: 0, losses: 0, played: 0, threes: 0, seat1: 0,
  }]));
  const swissPods = db.prepare(`SELECT pd.* FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id
    WHERE r.event_id = ? AND r.kind = 'swiss' ORDER BY r.number, pd.table_number`).all(eventId);
  const seatQ = db.prepare('SELECT player_id, seat, place FROM cmd_seats WHERE pod_id = ?');
  for (const pod of swissPods) {
    for (const s of seatQ.all(pod.id)) {
      const p = st.get(s.player_id);
      if (!p) continue;
      if (pod.size === 3) p.threes++;
      if (s.seat === 1) p.seat1++;
      if (!pod.reported) continue;
      p.played++;
      const place = s.place || (pod.winner_id === s.player_id ? 1 : null);
      p.points += pointsFor(ev, pod, place);
      if (pod.is_draw) p.draws++;
      else if (place === 1) p.wins++;
      else p.losses++;
      if (place) p['p' + place] = (p['p' + place] || 0) + 1;
    }
  }
  const all = [...st.values()];
  const rand = rng(eventId * 7919);
  for (const p of all) p.rnd = rand();
  all.sort((a, b) => b.points - a.points || a.rnd - b.rnd);
  sharedRanks(all);

  // Mesa final (Top 4): manda el resultado de la mesa (puestos, o ganador y el resto en su orden del suizo)
  if (includeFinal) {
    const fin = db.prepare(`SELECT pd.* FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id
      WHERE r.event_id = ? AND r.kind = 'final' LIMIT 1`).get(eventId);
    if (fin) {
      const ids = new Set(seatQ.all(fin.id).map(s => s.player_id));
      const finalists = all.filter(p => ids.has(p.id));
      const rest = all.filter(p => !ids.has(p.id));
      const fplace = new Map(seatQ.all(fin.id).map(s => [s.player_id, s.place]));
      if (fin.reported && !fin.is_draw && [...fplace.values()].some(Boolean)) {
        finalists.sort((a, b) => (fplace.get(a.id) || 99) - (fplace.get(b.id) || 99));
      } else if (fin.reported && !fin.is_draw && fin.winner_id) {
        finalists.sort((a, b) => (b.id === fin.winner_id) - (a.id === fin.winner_id));
      }
      finalists.forEach(p => { p.finalist = true; p.champion = fin.reported && !fin.is_draw && (p.id === fin.winner_id || (is2hg(ev) && fplace.get(p.id) === 1)); });
      const champ = finalists.filter(p => p.champion);
      champ.forEach(p => { p.rank = 1; });
      if (fin.reported && [...fplace.values()].some(Boolean)) {
        const maxPl = Math.max(...finalists.map(p => fplace.get(p.id) || 0));
        const unplaced = finalists.filter(p => !fplace.get(p.id));
        finalists.filter(p => !p.champion).forEach(p => { p.rank = fplace.get(p.id) || maxPl + 1 + unplaced.indexOf(p); });
      } else sharedRanks(finalists.filter(p => !p.champion), champ.length);
      sharedRanks(rest, finalists.length);
      return [...finalists, ...rest];
    }
  }
  return all;
}

// ---------- Emparejamiento ----------
function history(eventId) {
  const pairs = new Map();
  const rows = db.prepare(`SELECT s.pod_id, s.player_id FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id
    JOIN cmd_rounds r ON r.id = pd.round_id WHERE r.event_id = ?`).all(eventId);
  const byPod = new Map();
  for (const r of rows) { if (!byPod.has(r.pod_id)) byPod.set(r.pod_id, []); byPod.get(r.pod_id).push(r.player_id); }
  for (const ids of byPod.values()) {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = pairKey(ids[i], ids[j]);
      pairs.set(k, (pairs.get(k) || 0) + 1);
    }
  }
  return pairs;
}

// Prioridad absoluta: mesas por orden de puntos (los de más puntos juntos, en las primeras mesas).
// Repetir rival y repetir mesa de 3 solo se evitan intercambiando jugadores con los mismos puntos
// Además (opcionales): no juntar a los que ya coincidieron en torneos anteriores y equilibrar el bracket de los mazos
const W_REPEAT = 10, W_SPREAD = 1000, W_THREE = 3, W_REGULAR = 2, W_BRACKET = 4;

function podCost(pod, size, info, pairs, ctx) {
  let c = 0;
  for (let i = 0; i < pod.length; i++) for (let j = i + 1; j < pod.length; j++) {
    const k = pairKey(pod[i], pod[j]);
    c += (pairs.get(k) || 0) * W_REPEAT;
    if (ctx && ctx.prior) c += Math.min(3, ctx.prior.get(k) || 0) * W_REGULAR;
  }
  if (ctx && ctx.bracket) {
    const bs = pod.map(id => info.get(id).deckBracket).filter(b => b != null);
    if (bs.length >= 2) c += (Math.max(...bs) - Math.min(...bs)) * W_BRACKET;
  }
  const pts = pod.map(id => info.get(id).points);
  c += (Math.max(...pts) - Math.min(...pts)) * W_SPREAD;
  if (size === 3) for (const id of pod) c += info.get(id).threes * W_THREE;
  return c;
}

// Devuelve [[playerId,...], ...] con los tamaños indicados (sin tocar la base de datos)
function buildPods(order, sizes, info, pairs, ctx) {
  const pods = [];
  let k = 0;
  for (const s of sizes) { pods.push(order.slice(k, k + s)); k += s; }
  const cost = pods.map((p, i) => podCost(p, sizes[i], info, pairs, ctx));
  for (let pass = 0; pass < 60; pass++) {
    let improved = false;
    for (let i = 0; i < pods.length; i++) for (let j = i + 1; j < pods.length; j++) {
      for (let a = 0; a < pods[i].length; a++) for (let b = 0; b < pods[j].length; b++) {
        // Solo se intercambian jugadores con los mismos puntos: la agrupación por puntos nunca se rompe
        if (info.get(pods[i][a]).points !== info.get(pods[j][b]).points) continue;
        const pi = [...pods[i]], pj = [...pods[j]];
        [pi[a], pj[b]] = [pj[b], pi[a]];
        const ci = podCost(pi, sizes[i], info, pairs, ctx), cj = podCost(pj, sizes[j], info, pairs, ctx);
        if (ci + cj < cost[i] + cost[j] - 1e-9) {
          pods[i] = pi; pods[j] = pj; cost[i] = ci; cost[j] = cj; improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return { pods, repeats: pods.reduce((n, p) => {
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) n += pairs.get(pairKey(p[i], p[j])) ? 1 : 0;
    return n;
  }, 0) };
}

// Veces que dos jugadores han coincidido en mesas de Commander de otros torneos (últimos 120 días), por id de jugador de este evento
function priorPairs(eventId, active) {
  const people = require('./people');
  const idx = people.nameIndex();
  const keyOf = new Map(active.map(p => [p.id, people.cmdKey(p, idx)]));
  const byKey = new Map();
  for (const [id, k] of keyOf) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(id); }
  const out = new Map();
  for (const e of require('./rivals').all()) {
    if (e.source !== 'commander' || e.eventId === eventId) continue;
    if (e.date && Date.now() - new Date(String(e.date).replace(' ', 'T')) > 120 * 864e5) continue;
    const A = byKey.get(e.a), Bs = byKey.get(e.b);
    if (!A || !Bs) continue;
    for (const a of A) for (const b of Bs) { const k = pairKey(a, b); out.set(k, (out.get(k) || 0) + 1); }
  }
  return out;
}
function seatPod(pod, info, rand) {
  // Turno 1º (empieza) para quien menos veces lo ha tenido; el resto al azar
  const sorted = shuffle(pod, rand).sort((a, b) => info.get(a).seat1 - info.get(b).seat1);
  return [sorted[0], ...shuffle(sorted.slice(1), rand)];
}

function insertRound(eventId, kind, podLists) {
  return db.transaction(() => {
    const num = (db.prepare('SELECT COALESCE(MAX(number),0) n FROM cmd_rounds WHERE event_id = ?').get(eventId).n) + 1;
    const rid = db.prepare('INSERT INTO cmd_rounds (event_id, number, kind) VALUES (?, ?, ?)').run(eventId, num, kind).lastInsertRowid;
    const insPod = db.prepare('INSERT INTO cmd_pods (round_id, table_number, size) VALUES (?, ?, ?)');
    const insSeat = db.prepare('INSERT INTO cmd_seats (pod_id, player_id, seat) VALUES (?, ?, ?)');
    podLists.forEach((pod, i) => {
      const pid = insPod.run(rid, i + 1, pod.length).lastInsertRowid;
      pod.forEach((playerId, s) => insSeat.run(pid, playerId, s + 1));
    });
    db.prepare("UPDATE cmd_events SET status = 'running' WHERE id = ?").run(eventId);
    return num;
  })();
}

function pairNextRound(eventId) {
  const ev = getEvent(eventId);
  if (!ev) throw new Error('Evento no encontrado');
  if (ev.status === 'finished') throw new Error('El evento está terminado');
  const last = currentRound(eventId);
  if (last && last.kind === 'final') throw new Error('Ya se ha jugado la mesa final');
  if (last && !roundComplete(last.id)) throw new Error(`Faltan resultados de la ronda ${last.number}`);
  const swissDone = db.prepare("SELECT COUNT(*) c FROM cmd_rounds WHERE event_id = ? AND kind = 'swiss'").get(eventId).c;
  const limit = roundLimit(eventId);
  if (swissDone >= limit) throw new Error(`Ya se han jugado las ${limit} rondas de suizo de este torneo`);
  if (is2hg(ev)) return pairTeams(eventId, ev, last);
  const st = standings(eventId, { includeFinal: false });
  const active = st.filter(p => p.dropped == null);
  const sizes = podSizes(active.length);
  if (!sizes) throw new Error('Hacen falta al menos 3 jugadores activos');
  const roundNo = (last ? last.number : 0) + 1;
  const rand = rng(eventId * 1000 + roundNo);
  const info = new Map(st.map(p => [p.id, p]));
  // Ronda 1 al azar; después por clasificación
  const ordered = ev.three_pods === 'top' ? [...sizes].reverse() : sizes;
  const pairs = history(eventId);
  // Solo en la ronda 1: después, lo más suizo posible (por puntos y sin repetir rival del torneo)
  const ctx = roundNo === 1 ? { prior: ev.avoid_regulars ?? 1 ? priorPairs(eventId, active) : null, bracket: !!(ev.balance_bracket ?? 1) } : null;
  // Varios intentos (orden de clasificación y variantes barajando empatados a puntos); se queda el de menor coste
  let best = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    let order;
    if (roundNo === 1) order = shuffle(active.map(p => p.id), rand);
    else if (attempt === 0) order = active.map(p => p.id);
    else {
      // Mismo orden por puntos, barajando solo a los empatados
      order = active.map(p => ({ id: p.id, k: p.points, r: rand() }))
        .sort((a, b) => b.k - a.k || a.r - b.r).map(x => x.id);
    }
    const res = buildPods(order, ordered, info, pairs, ctx);
    const total = res.pods.reduce((s, p, i) => s + podCost(p, ordered[i], info, pairs, ctx), 0);
    if (!best || total < best.total) best = { ...res, total };
    if (roundNo === 1) break;
  }
  const { pods, repeats } = best;
  const seated = pods.map(p => seatPod(p, info, rand));
  insertRound(eventId, 'swiss', seated);
  return { round: roundNo, pods: seated.length, repeats };
}

// Dos Cabezas: suizo de parejas. Cada mesa son dos parejas (4 jugadores: 1º y 2º una pareja, 3º y 4º la otra).
// Con un número impar de parejas, la que va peor sin bye todavía descansa y gana la ronda (mesa de 2).
function pairTeams(eventId, ev, last) {
  const st = standings(eventId, { includeFinal: false }), info = new Map(st.map(p => [p.id, p]));
  const { teams, solo } = teamsOf(eventId);
  const loose = solo.filter(p => p.dropped_round == null);
  if (loose.length) throw new Error(`Sin pareja: ${loose.map(p => p.name).join(', ')}. Júntalos en parejas (o dales drop) antes de emparejar`);
  const act = teams.filter(t => t.a.dropped_round == null && t.b.dropped_round == null);
  if (act.length < 2) throw new Error('Hacen falta al menos 2 parejas activas');
  const roundNo = (last ? last.number : 0) + 1;
  const rand = rng(eventId * 1000 + roundNo);
  const byes = new Map(act.map(t => [t.key, db.prepare(`SELECT COUNT(*) c FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id JOIN cmd_rounds r ON r.id = pd.round_id
    WHERE r.event_id = ? AND r.kind = 'swiss' AND pd.size = 2 AND s.player_id = ?`).get(eventId, t.key).c]));
  const tinfo = new Map(act.map(t => [t.key, { points: (info.get(t.key) || {}).points || 0, threes: 0, seat1: (info.get(t.key) || {}).seat1 || 0 }]));
  const teamOf = new Map(); teams.forEach(t => t.ids.forEach(id => teamOf.set(id, t.key)));
  const tp = new Map();
  for (const [k, n] of history(eventId)) {
    const [x, y] = k.split('-').map(Number), a = teamOf.get(x), b = teamOf.get(y);
    if (a == null || b == null || a === b) continue;
    const kk = pairKey(a, b); tp.set(kk, Math.max(tp.get(kk) || 0, n));
  }
  let pool = act.map(t => t.key), bye = null;
  if (pool.length % 2) {
    const cand = shuffle(pool, rand).sort((a, b) => byes.get(a) - byes.get(b) || tinfo.get(a).points - tinfo.get(b).points);
    bye = cand[0]; pool = pool.filter(k => k !== bye);
  }
  const sizes = pool.map(() => 2).slice(0, pool.length / 2);
  let best = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const order = roundNo === 1 ? shuffle(pool, rand) : pool.map(k => ({ k, p: tinfo.get(k).points, r: attempt ? rand() : 0 })).sort((a, b) => b.p - a.p || a.r - b.r).map(x => x.k);
    const res = buildPods(order, sizes, tinfo, tp, null);
    const total = res.pods.reduce((s, p, i) => s + podCost(p, 2, tinfo, tp, null), 0);
    if (!best || total < best.total) best = { ...res, total };
    if (roundNo === 1) break;
  }
  const byKey = new Map(act.map(t => [t.key, t]));
  // Empieza la pareja que menos veces ha empezado
  const seated = best.pods.map(([x, y]) => { const [f, s2] = tinfo.get(x).seat1 <= tinfo.get(y).seat1 ? [x, y] : [y, x]; return [...byKey.get(f).ids, ...byKey.get(s2).ids]; });
  if (bye) seated.push(byKey.get(bye).ids);
  const num = insertRound(eventId, 'swiss', seated);
  if (bye) {
    const rd = db.prepare('SELECT id FROM cmd_rounds WHERE event_id = ? AND number = ?').get(eventId, num);
    const bp = db.prepare('SELECT id FROM cmd_pods WHERE round_id = ? AND size = 2').get(rd.id);
    db.prepare('UPDATE cmd_seats SET place = 1 WHERE pod_id = ?').run(bp.id);
    db.prepare("UPDATE cmd_pods SET winner_id = ?, reported = 1, reported_at = datetime('now') WHERE id = ?").run(bye, bp.id);
  }
  return { round: roundNo, pods: best.pods.length, repeats: best.repeats, bye: bye ? byKey.get(bye).name : null };
}

function pairFinal(eventId) {
  const last = currentRound(eventId);
  if (!last) throw new Error('Todavía no hay rondas');
  if (last.kind === 'final') throw new Error('La mesa final ya existe');
  if (!roundComplete(last.id)) throw new Error(`Faltan resultados de la ronda ${last.number}`);
  if (is2hg(getEvent(eventId))) {
    const top = teamStandings(eventId, standings(eventId, { includeFinal: false })).filter(t => t.dropped == null).slice(0, 2);
    if (top.length < 2) throw new Error('Hacen falta dos parejas para la final');
    return insertRound(eventId, 'final', [[...top[0].ids, ...top[1].ids]]);
  }
  const top = standings(eventId, { includeFinal: false }).filter(p => p.dropped == null).slice(0, 4);
  if (top.length < 3) throw new Error('No hay suficientes jugadores para la mesa final');
  insertRound(eventId, 'final', [top.map(p => p.id)]);
}

function undoLastRound(eventId) {
  const last = currentRound(eventId);
  if (!last) throw new Error('No hay rondas');
  const reported = db.prepare('SELECT COUNT(*) c FROM cmd_pods WHERE round_id = ? AND reported = 1').get(last.id).c;
  if (reported) throw new Error('La ronda ya tiene resultados: bórralos antes de deshacerla');
  db.prepare('DELETE FROM cmd_rounds WHERE id = ?').run(last.id);
  const left = db.prepare('SELECT COUNT(*) c FROM cmd_rounds WHERE event_id = ?').get(eventId).c;
  db.prepare("UPDATE cmd_events SET status = ?, notified_round = MIN(notified_round, ?) WHERE id = ?")
    .run(left ? 'running' : 'setup', left, eventId);
}

// result: 'clear' | 'draw' | id del ganador | { places: { idJugador: puesto } } | { order: [ids del 1º al último] }
function reportPod(podId, result) {
  const pod = db.prepare('SELECT * FROM cmd_pods WHERE id = ?').get(podId);
  if (!pod) throw new Error('Mesa no encontrada');
  const clearPlaces = () => db.prepare('UPDATE cmd_seats SET place = NULL WHERE pod_id = ?').run(podId);
  const pev = getEvent(db.prepare('SELECT event_id FROM cmd_rounds WHERE id = ?').get(pod.round_id).event_id);
  // Dos Cabezas: gana una pareja (los dos 1º) y pierde la otra (los dos 2º)
  if (is2hg(pev) && !['clear', 'draw', 'draw-legacy'].includes(result)) {
    const w = Number(result && typeof result === 'object' ? (Array.isArray(result.order) ? result.order[0] : (Object.entries(result.places || {}).find(([, v]) => Number(v) === 1) || [])[0]) : result);
    const seated = db.prepare('SELECT player_id FROM cmd_seats WHERE pod_id = ?').all(podId).map(r => r.player_id);
    if (!seated.includes(w)) throw new Error('Ese jugador no está en la mesa');
    const m = mateId(w);
    db.transaction(() => {
      const up = db.prepare('UPDATE cmd_seats SET place = ? WHERE pod_id = ? AND player_id = ?');
      for (const id of seated) up.run(id === w || id === m ? 1 : 2, podId, id);
      db.prepare('UPDATE cmd_pods SET winner_id = ?, is_draw = 0, reported = 1 WHERE id = ?').run(Math.min(w, m || w), podId);
    })();
  } else if (result && typeof result === 'object') {
    const seated = db.prepare('SELECT player_id FROM cmd_seats WHERE pod_id = ?').all(podId).map(r => r.player_id);
    let places = {};
    if (Array.isArray(result.order)) result.order.forEach((id, i) => { places[Number(id)] = i + 1; });
    else places = Object.fromEntries(Object.entries(result.places || {}).map(([k, v]) => [Number(k), Number(v) || null]));
    for (const id of Object.keys(places)) if (!seated.includes(Number(id))) throw new Error('Ese jugador no está en la mesa');
    for (const v of Object.values(places)) if (v != null && (v < 1 || v > pod.size)) throw new Error(`Los puestos van del 1º al ${pod.size}º`);
    // Sin empates: cada puesto una sola vez; si solo falta uno, se le pone el que queda
    const given = seated.map(id => places[id]).filter(Boolean);
    if (new Set(given).size !== given.length) throw new Error('No puede haber dos jugadores en el mismo puesto: no hay empates, desempatad (con un dado si hace falta)');
    const missing = seated.filter(id => !places[id]);
    if (missing.length === 1) { const used = new Set(given); places[missing[0]] = [...Array(pod.size).keys()].map(i => i + 1).find(n => !used.has(n)); }
    else if (missing.length > 1) throw new Error('Falta el puesto de algún jugador');
    const firsts = seated.filter(id => places[id] === 1);
    if (!firsts.length) throw new Error('Falta el 1º puesto');
    db.transaction(() => {
      const up = db.prepare('UPDATE cmd_seats SET place = ? WHERE pod_id = ? AND player_id = ?');
      for (const id of seated) up.run(places[id] || null, podId, id);
      db.prepare('UPDATE cmd_pods SET winner_id = ?, is_draw = 0, reported = 1 WHERE id = ?').run(firsts[0], podId);
    })();
  } else if (result === 'clear') {
    clearPlaces();
    db.prepare('UPDATE cmd_pods SET winner_id = NULL, is_draw = 0, reported = 0 WHERE id = ?').run(podId);
  } else if (result === 'draw') {
    throw new Error('No hay empates: decidid el resultado con el desempate (o con un dado)');
  } else if (result === 'draw-legacy') {
    clearPlaces();
    db.prepare('UPDATE cmd_pods SET winner_id = NULL, is_draw = 1, reported = 1 WHERE id = ?').run(podId);
  } else {
    const pid = Number(result);
    const seated = db.prepare('SELECT 1 FROM cmd_seats WHERE pod_id = ? AND player_id = ?').get(podId, pid);
    if (!seated) throw new Error('Ese jugador no está en la mesa');
    clearPlaces();
    db.prepare('UPDATE cmd_seats SET place = 1 WHERE pod_id = ? AND player_id = ?').run(podId, pid);
    db.prepare('UPDATE cmd_pods SET winner_id = ?, is_draw = 0, reported = 1 WHERE id = ?').run(pid, podId);
  }
  db.prepare("UPDATE cmd_pods SET reported_at = CASE WHEN reported = 1 THEN COALESCE(reported_at, datetime('now')) ELSE NULL END WHERE id = ?").run(podId);
  // Con todas las mesas terminadas, el reloj de la ronda ya no tiene sentido
  if (result !== 'clear' && roundComplete(pod.round_id)) stopTimers(null, pod.round_id);
  if (result !== 'clear') clearProposal(podId);
  return pod;
}

// Intercambia dos jugadores entre mesas de una ronda sin resultados en esas mesas
function swapPlayers(roundId, a, b) {
  const rd = db.prepare('SELECT event_id FROM cmd_rounds WHERE id = ?').get(roundId);
  if (rd && is2hg(getEvent(rd.event_id))) {
    const ma = mateId(a), mb = mateId(b);
    if (ma === b) throw new Error('Son pareja: elige jugadores de parejas distintas');
    swapOne(roundId, a, b);
    if (ma && mb) swapOne(roundId, ma, mb);
    return;
  }
  swapOne(roundId, a, b);
}
function swapOne(roundId, a, b) {
  const sa = db.prepare(`SELECT s.*, pd.reported FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id WHERE pd.round_id = ? AND s.player_id = ?`).get(roundId, a);
  const sb = db.prepare(`SELECT s.*, pd.reported FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id WHERE pd.round_id = ? AND s.player_id = ?`).get(roundId, b);
  if (!sa || !sb) throw new Error('Jugador no encontrado en esta ronda');
  if (sa.reported || sb.reported) throw new Error('Una de las mesas ya tiene resultado');
  if (sa.pod_id === sb.pod_id) return;
  db.transaction(() => {
    db.prepare('DELETE FROM cmd_seats WHERE pod_id IN (?, ?) AND player_id IN (?, ?)').run(sa.pod_id, sb.pod_id, a, b);
    db.prepare('INSERT INTO cmd_seats (pod_id, player_id, seat) VALUES (?, ?, ?)').run(sa.pod_id, b, sa.seat);
    db.prepare('INSERT INTO cmd_seats (pod_id, player_id, seat) VALUES (?, ?, ?)').run(sb.pod_id, a, sb.seat);
  })();
}

// Snapshot para la web pública y la TV
function snapshot(eventId) {
  const ev = getEvent(eventId);
  if (!ev) return null;
  const rds = rounds(eventId);
  const last = rds[rds.length - 1] || null;
  const st = standings(eventId);
  const pts = new Map(st.map(p => [p.id, p.points]));
  // Puntos acumulados antes de cada ronda y forma por jugador
  const before = new Map();
  const form = new Map(st.map(p => [p.id, []]));
  const placeOf = (p, x) => x.place || (p.winner_id === x.id ? 1 : null);
  const two = is2hg(ev);
  const shapePods = rd => podsOfRound(rd.id).map(p => {
    const out = {
      id: p.id, table: p.table_number, size: p.size, bye: two && p.size === 2, reported: !!p.reported, draw: !!p.is_draw, winner: p.winner_id,
      proposed: !!p.proposed_at && !p.reported, proposedWinner: p.proposed_winner, proposedDraw: !!p.proposed_draw,
      proposedOrder: p.proposed_places ? JSON.parse(p.proposed_places) : null,
      players: p.players.map(x => ({ id: x.id, seat: x.seat, team: two ? (x.seat <= 2 ? 0 : 1) : null, name: pubName(x), username: x.username || '', deck: x.deck || '', pts: before.get(x.id) || 0,
        place: p.reported && !p.is_draw ? placeOf(p, x) : null, got: p.reported ? pointsFor(ev, p, placeOf(p, x)) : null })),
    };
    for (const x of p.players) {
      const pl = placeOf(p, x);
      const res = !p.reported ? '?' : p.is_draw ? 'D' : pl === 1 ? 'W' : 'L';
      if (rd.kind === 'swiss') form.get(x.id)?.push({ r: rd.number, res, size: p.size, place: p.reported && !p.is_draw ? pl : null, got: p.reported ? pointsFor(ev, p, pl) : null });
    }
    return out;
  });
  const roundsOut = [];
  for (const rd of rds) {
    const pods = shapePods(rd);
    roundsOut.push({ round: rd.number, kind: rd.kind, pods });
    if (rd.kind === 'swiss') for (const pod of pods) for (const x of pod.players) {
      before.set(x.id, (before.get(x.id) || 0) + (pod.reported ? x.got : 0));
    }
  }
  const cur = roundsOut[roundsOut.length - 1];
  return {
    id: ev.id, kind: 'commander', name: ev.name, status: ev.status, scoring: ev.scoring === 'places' ? 'places' : 'size', scoringText: scoringText(ev),
    pts: { win4: ev.pts_win4 ?? 4, win3: ev.pts_win3 ?? 3, loss: ev.pts_loss ?? 0, draw: ev.draw_points ?? 1, places: placesList(ev) }, startDate: ev.start_date, selfReport: !!ev.self_report, budget: ev.budget_cents, bracketMax: ev.bracket_max || null, bracketRules: require('./bracket').rulesOf(ev), legalCheck: !!ev.legal_check, budgetExBasics: true, budgetExCommander: !!ev.budget_ex_commander, deckLocked: deckLocked(ev),
    ruleset: isD6(ev) ? 'd6' : 'jupiter', d6: d6Info(ev),
    bans: (() => { const B = require('./bans'), e = B.effective(ev), sl = l => l.map(c => ({ name: c.name, why: c.why || '' })); return { cards: sl(e.cards), commanders: sl(e.commanders), alt: e.alt, note: e.generic ? B.generic().note : '' }; })(),
    format: two ? '2hg' : 'ffa', teams: two ? teamsOf(eventId).teams.map(t => ({ key: t.key, ids: t.ids, name: t.name })) : null,
    round: last ? last.number : 0, roundKind: last ? last.kind : null, roundsPlanned: roundLimit(eventId),
    timerEnd: last && ev.status !== 'finished' ? last.timer_end : null,
    pods: cur ? cur.pods : [],
    pending: cur ? cur.pods.filter(p => !p.reported).length : 0,
    done: cur ? cur.pods.filter(p => p.reported).length : 0,
    rounds: roundsOut,
    standings: (two ? teamStandings(eventId, st) : st).map(p => ({
      id: p.id, ids: p.ids || null, rank: p.rank, name: two ? p.name : pubName(p), username: two ? '' : p.username || '', points: p.points, record: `${p.wins}-${p.losses}-${p.draws}`,
      deck: p.deck || '', wins: p.wins, played: p.played, dropped: p.dropped, finalist: !!p.finalist, champion: !!p.champion, form: form.get(p.id) || [],
    })).filter(p => p.played || ev.status === 'setup' || p.form.length),
    roster: st.map(p => ({ id: p.id, mate: two ? mateId(p.id) : null, name: pubName(p), username: p.username || '', deck: p.deck || '', value: p.deckValue ?? null, bracket: p.deckBracket ?? null, legal: p.deckLegal ?? null, here: !!p.checkedIn, points: pts.get(p.id) || 0 })).sort((a, b) => a.name.localeCompare(b.name)),
    players: st.length,
  };
}

// ---------- Resultados propuestos por los jugadores ----------
function proposeResult(eventId, podId, byId, result) {
  const ev = getEvent(eventId);
  if (!ev || ev.status !== 'running') throw new Error('El torneo no está en juego');
  if (!ev.self_report) throw new Error('En este torneo los resultados los anota la tienda');
  const cur = currentRound(eventId);
  const pod = db.prepare('SELECT * FROM cmd_pods WHERE id = ? AND round_id = ?').get(podId, cur ? cur.id : -1);
  if (!pod) throw new Error('Esa mesa no es de la ronda actual');
  if (pod.reported) throw new Error('Esta mesa ya tiene resultado');
  const seated = new Set(db.prepare('SELECT player_id FROM cmd_seats WHERE pod_id = ?').all(podId).map(r => r.player_id));
  if (!seated.has(byId)) throw new Error('Solo puede reportar alguien de la mesa');
  if (result === 'draw') throw new Error('No hay empates: decidid el resultado con el desempate (o con un dado)');
  const draw = false;
  let order = null;
  if (String(result).startsWith('order:')) {
    order = String(result).slice(6).split(',').map(Number).filter(Boolean);
    if (!order.length || order.some(id => !seated.has(id)) || new Set(order).size !== order.length) throw new Error('Orden no válido');
  }
  const winner = draw ? null : order ? order[0] : Number(result);
  if (!draw && !seated.has(winner)) throw new Error('Ese jugador no está en la mesa');
  db.prepare("UPDATE cmd_pods SET proposed_winner = ?, proposed_draw = ?, proposed_places = ?, proposed_by = ?, proposed_at = datetime('now') WHERE id = ?")
    .run(winner, draw ? 1 : 0, order ? JSON.stringify(order) : null, byId, podId);
}
function clearProposal(podId) {
  db.prepare('UPDATE cmd_pods SET proposed_winner = NULL, proposed_draw = 0, proposed_places = NULL, proposed_by = NULL, proposed_at = NULL WHERE id = ?').run(podId);
}
function confirmProposal(podId) {
  const pod = db.prepare('SELECT * FROM cmd_pods WHERE id = ?').get(podId);
  if (!pod || !pod.proposed_at) throw new Error('No hay propuesta');
  reportPod(podId, pod.proposed_draw ? 'draw' : pod.proposed_places ? { order: JSON.parse(pod.proposed_places) } : String(pod.proposed_winner));
  clearProposal(podId);
}

// Lo que se guarda del bracket de un mazo (con las dos reglas, para poder cambiar de reglas sin recalcular)
const brSlim = br => ({ n: br.n, rules: br.rules || 'new', unknown: !!br.unknown, error: br.error || null, maybeOne: br.maybeOne, reasons: br.reasons, gc: br.gc, fast: br.fast || [], mld: br.mld, et: br.et, combos: br.combos, tutors: br.tutors, source: br.source });
// Al cambiar las reglas de brackets de un torneo: cada mazo guardado toma el bracket de las reglas nuevas (los guardados antes de esto, al recalcular)
function rebracket(eventId) {
  const ev = getEvent(eventId); if (!ev) return { n: 0, stale: 0 };
  const rules = require('./bracket').rulesOf(ev);
  let n = 0, stale = 0;
  for (const p of db.prepare('SELECT id, deck_detail FROM cmd_players WHERE event_id = ? AND deck_detail IS NOT NULL').all(eventId)) {
    let d; try { d = JSON.parse(p.deck_detail); } catch (e) { continue; }
    if (!d || !d.bracket) continue;
    const b = d.bracket.both && d.bracket.both[rules];
    if (!b) { if ((d.bracket.rules || 'new') !== rules) stale++; continue; }
    d.bracket = { ...b, both: d.bracket.both };
    db.prepare('UPDATE cmd_players SET deck_detail = ?, deck_bracket = ? WHERE id = ?').run(JSON.stringify(d), b.n, p.id); n++;
  }
  return { n, stale };
}
// Guarda el mazo validado: valor para el presupuesto (según reglas del evento), lista y desglose
function setDeckValue(eventId, playerId, result, listText) {
  const ev = getEvent(eventId);
  const { budgetValue } = require('./deckvalue');
  const counted = budgetValue(result, { exCommander: !!ev.budget_ex_commander });
  const BK = require('./bracket'), br = BK.pick(result.bracket || null, BK.rulesOf(ev));
  // Cartas prohibidas en este torneo (lista de la tienda y las propias del torneo) y, si se pide, victoria o derrota alternativa
  if (result.legality) {
    const B = require('./bans'), extra = [];
    const hit = B.check(ev, (result.lines || []).map(l => l.name), (result.lines || []).filter(l => l.commander).map(l => l.name));
    if (hit.cards.length) extra.push({ k: 'shopban', msg: `Cartas baneadas en este torneo: ${hit.cards.join(', ')}` });
    if (hit.commanders.length) extra.push({ k: 'cmdban', msg: `Comandante baneado en este torneo: ${hit.commanders.join(', ')} (puede ir en el mazo, pero no como comandante)` });
    if (B.of(ev).alt && (result.altWin || []).length) extra.push({ k: 'altwin', msg: `Victoria o derrota alternativa, prohibidas en este torneo: ${result.altWin.join(', ')}` });
    if (extra.length) result = { ...result, legality: { ...result.legality, ok: false, problems: [...(result.legality.problems || []), ...extra] } };
  }
  const detail = { total: result.total, counted, cards: result.cards, commander: result.commander, missing: result.missing, noPrice: result.noPrice,
    legality: result.legality || null, altWin: result.altWin || [],
    bracket: br ? { ...brSlim(br), both: result.bracket && result.bracket.both ? { new: brSlim(result.bracket.both.new), old: brSlim(result.bracket.both.old) } : null } : null,
    commanderHow: result.commanderHow || null, commanderSure: result.commanderSure !== false, notes: result.notes || [],
    lines: result.lines.map(l => ({ q: l.qty, n: l.name, s: l.set, u: l.unit, t: l.total, c: l.commander ? 1 : 0 })), at: result.at };
  db.prepare(`UPDATE cmd_players SET deck_value_cents = ?, deck_value_at = datetime('now'), deck = COALESCE(?, deck), deck_list = ?, deck_detail = ?, deck_bracket = ?, deck_legal = ?
    WHERE id = ? AND event_id = ?`).run(Math.round(counted * 100), result.commander ? String(result.commander).slice(0, 80) : null,
    String(listText || '').slice(0, 60000), JSON.stringify(detail), br ? br.n : null, result.legality ? (result.legality.ok ? 1 : 0) : null, playerId, eventId);
  return counted;
}

// Estado del control de presupuesto de un evento
// Comprobación de mazos de un evento con presupuesto o bracket máximo
function budgetCheck(eventId) {
  const ev = getEvent(eventId);
  if (!ev.budget_cents && !ev.bracket_max && !ev.legal_check) return null;
  const ps = players(eventId).filter(p => p.dropped_round == null);
  const missing = ps.filter(p => p.deck_value_cents == null);
  const overBudget = ev.budget_cents ? ps.filter(p => p.deck_value_cents != null && p.deck_value_cents > ev.budget_cents) : [];
  const overBracket = ev.bracket_max ? ps.filter(p => p.deck_value_cents != null && p.deck_bracket != null && p.deck_bracket > Math.max(ev.bracket_max, 2)) : [];
  const illegal = ev.legal_check ? ps.filter(p => p.deck_value_cents != null && p.deck_legal === 0) : [];
  const over = [...new Set([...overBudget, ...overBracket, ...illegal])];
  const wrongSize = ps.filter(p => { try { const d = JSON.parse(p.deck_detail || 'null'); return d && d.cards !== 100; } catch { return false; } });
  return { budget: ev.budget_cents, bracketMax: ev.bracket_max || null, total: ps.length, ok: ps.length - missing.length - over.length, missing, over, overBudget, overBracket, illegal, legalCheck: !!ev.legal_check, wrongSize };
}

function deckLocked(ev) {
  return ev.status === 'finished' || (ev.budget_lock && ev.status !== 'setup');
}

function setDeck(eventId, playerId, deck) {
  const clash = deckClashMsg(eventId, playerId, String(deck || '').trim());
  if (clash) throw new SignupError(clash);
  db.prepare('UPDATE cmd_players SET deck = ? WHERE id = ? AND event_id = ?').run(String(deck || '').trim().slice(0, 160) || null, playerId, eventId);
}

function duplicateEvent(eventId, withPlayers) {
  const ev = getEvent(eventId);
  const next = ev.start_date ? new Date(new Date(ev.start_date).getTime() + 7 * 864e5).toISOString() : null;
  return db.transaction(() => {
    const id = db.prepare(`INSERT INTO cmd_events (name, start_date, melee_tournament_id, rounds_planned, round_minutes, draw_points, three_pods,
      tiebreak, final_top4, price_cents, public, info, self_report, budget_cents, budget_ex_basics, budget_ex_commander, budget_lock,
      scoring, pts_win4, pts_win3, pts_loss, pts_places, bracket_max, legal_check)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(ev.name, next, null, ev.rounds_planned, ev.round_minutes, ev.draw_points, ev.three_pods, ev.tiebreak, ev.final_top4,
        ev.price_cents, ev.public, ev.info, ev.self_report, ev.budget_cents, ev.budget_ex_basics, ev.budget_ex_commander, ev.budget_lock,
        ev.scoring, ev.pts_win4, ev.pts_win3, ev.pts_loss, ev.pts_places, ev.bracket_max, ev.legal_check).lastInsertRowid;
    db.prepare('UPDATE cmd_events SET format = ?, pts_2hg_win = ? WHERE id = ?').run(ev.format || 'ffa', ev.pts_2hg_win ?? 3, id);
    // Reglamento, contador y premios también (el dado del desempate se vuelve a tirar en el torneo nuevo)
    db.prepare(`UPDATE cmd_events SET ruleset = ?, time_mode = ?, combo_lap = ?, combo_seat = ?, combo_label = ?, life_start = ?, extra_turns = ?, turn_warn = ?, life_auto = ?, rewards = ?, bans = ? WHERE id = ?`)
      .run(ev.ruleset || 'jupiter', ev.time_mode ?? null, ev.combo_lap ?? 5, ev.combo_seat ?? null, ev.combo_label ?? null, ev.life_start ?? 40, ev.extra_turns ?? 5, ev.turn_warn ?? 5, ev.life_auto ?? 0, ev.rewards ?? null, ev.bans ?? null, id);
    db.prepare('UPDATE cmd_events SET bracket_rules = ? WHERE id = ?').run(ev.bracket_rules ?? null, id);
    if (withPlayers) {
      db.prepare(`INSERT INTO cmd_players (event_id, name, username, user_key, deck, person_key)
        SELECT ?, name, username, user_key, deck, person_key FROM cmd_players WHERE event_id = ? AND dropped_round IS NULL`).run(id, eventId);
    }
    return id;
  })();
}

// Meta de comandantes: copias, eventos, mesas ganadas y campeones
function deckMeta(from, to) {
  const rows = db.prepare(`SELECT p.id, p.deck, p.event_id FROM cmd_players p JOIN cmd_events e ON e.id = p.event_id
    WHERE p.deck IS NOT NULL AND p.deck != '' AND e.status != 'setup' AND date(COALESCE(e.start_date, e.created_at)) BETWEEN date(?) AND date(?)`).all(from, to);
  const wins = db.prepare('SELECT COUNT(*) c FROM cmd_pods WHERE winner_id = ?');
  const played = db.prepare('SELECT COUNT(*) c FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id WHERE s.player_id = ? AND pd.reported = 1');
  const champs = new Map();
  for (const e of new Set(rows.map(r => r.event_id))) {
    const ev = getEvent(e);
    if (ev.status !== 'finished') continue;
    const st = standings(e);
    if (st[0]) champs.set(st[0].id, true);
  }
  const by = new Map();
  for (const r of rows) {
    const k = r.deck.trim();
    const key = k.toLowerCase();
    if (!by.has(key)) by.set(key, { name: k, copies: 0, events: new Set(), wins: 0, played: 0, champs: 0 });
    const m = by.get(key);
    m.copies++; m.events.add(r.event_id); m.wins += wins.get(r.id).c; m.played += played.get(r.id).c; if (champs.has(r.id)) m.champs++;
  }
  return [...by.values()].map(m => ({ ...m, events: m.events.size, winrate: m.played ? Math.round(m.wins * 100 / m.played) : null }))
    .sort((a, b) => b.copies - a.copies || b.wins - a.wins);
}

// ---------- Inscripción desde la web (con cuenta) ----------
class SignupError extends Error {}
const activeCount = id => db.prepare('SELECT COUNT(*) c FROM cmd_players WHERE event_id = ? AND dropped_round IS NULL AND COALESCE(waitlist, 0) = 0').get(id).c;
// Inscripción de la cuenta en el evento (activa o en lista de espera), o null
function entryOf(eventId, acc, personKey) {
  const r = db.prepare('SELECT * FROM cmd_players WHERE event_id = ? AND account_id = ?').get(eventId, acc.id);
  if (r) return r;
  if (!personKey) return null;
  const { resolve } = require('./identity');
  // Apuntado por el staff con la ficha de la cuenta
  return db.prepare('SELECT * FROM cmd_players WHERE event_id = ? AND person_key IS NOT NULL').all(eventId).find(p => resolve(p.person_key) === personKey) || null;
}
function signup(eventId, acc, personKey, displayName, nick = null, mateWish = null) {
  const ev = getEvent(eventId);
  if (!ev || !ev.public) throw new SignupError('Evento no encontrado');
  if (!ev.self_signup) throw new SignupError('Este torneo no admite inscripción desde la web: apúntate en la tienda.');
  if (ev.status !== 'setup') throw new SignupError('Las inscripciones están cerradas: el torneo ya ha empezado.');
  const prev = entryOf(eventId, acc, require('./identity').resolve(personKey));
  if (prev && prev.dropped_round == null) return { player: prev, waitlist: !!prev.waitlist, already: true };
  return db.transaction(() => {
    const full = ev.max_players && activeCount(eventId) >= ev.max_players;
    const wish = is2hg(ev) ? String(mateWish || '').trim().slice(0, 80) || null : null;
    let id;
    if (prev) {
      db.prepare("UPDATE cmd_players SET dropped_round = NULL, waitlist = ?, account_id = ?, signed_at = datetime('now'), mate_wish = COALESCE(?, mate_wish) WHERE id = ?").run(full ? 1 : 0, acc.id, wish, prev.id);
      id = prev.id;
    } else {
      id = db.prepare(`INSERT INTO cmd_players (event_id, name, username, person_key, account_id, waitlist, signed_via, signed_at, paid, mate_wish)
        VALUES (?, ?, ?, ?, ?, ?, 'web', datetime('now'), 0, ?)`).run(eventId, displayName, nick || null, personKey, acc.id, full ? 1 : 0, wish).lastInsertRowid;
    }
    if (is2hg(ev)) try { autoMates(eventId); } catch (e) { /* la tienda los junta a mano */ }
    return { player: db.prepare('SELECT * FROM cmd_players WHERE id = ?').get(id), waitlist: !!full };
  })();
}
// Borrarse antes de empezar. Si deja hueco, sube el primero de la lista de espera (se devuelve para avisarle)
function withdraw(eventId, acc, personKey) {
  const ev = getEvent(eventId);
  const p = entryOf(eventId, acc, personKey);
  if (!p) throw new SignupError('No estás apuntado a este torneo.');
  if (ev.status !== 'setup') throw new SignupError('El torneo ya ha empezado: avisa al staff si te vas.');
  if (p.paid) throw new SignupError('Ya has pagado la inscripción: habla con la tienda para borrarte.');
  return db.transaction(() => {
    db.prepare('UPDATE cmd_players SET mate_id = NULL WHERE event_id = ? AND (id = ? OR mate_id = ?)').run(eventId, p.id, p.id);
    const seated = db.prepare('SELECT 1 FROM cmd_seats WHERE player_id = ?').get(p.id);
    if (seated) db.prepare('UPDATE cmd_players SET dropped_round = 0 WHERE id = ?').run(p.id);
    else db.prepare('DELETE FROM cmd_players WHERE id = ?').run(p.id);
    return p.waitlist ? null : promoteWaitlist(eventId);
  })();
}
// Si hay plazas libres, pasa a jugadores a los primeros de la lista de espera
function promoteWaitlist(eventId) {
  const ev = getEvent(eventId);
  const out = [];
  for (const w of waitlisted(eventId)) {
    if (ev.max_players && activeCount(eventId) >= ev.max_players) break;
    db.prepare('UPDATE cmd_players SET waitlist = 0 WHERE id = ?').run(w.id);
    out.push(w);
  }
  return out;
}

// ---------- Pagos ----------
function setPaid(eventId, playerId, paid, method, by) {
  db.prepare(`UPDATE cmd_players SET paid = ?, paid_at = ${paid ? "datetime('now')" : 'NULL'}, paid_method = ?, paid_by = ? WHERE id = ? AND event_id = ?`)
    .run(paid ? 1 : 0, paid ? (method || null) : null, paid ? (by || null) : null, playerId, eventId);
}
function paymentStats(eventId) {
  const ev = getEvent(eventId);
  if (ev.price_cents == null) return null;
  const ps = players(eventId).filter(p => p.dropped_round == null);
  const paid = ps.filter(p => p.paid);
  const unpaid = ps.filter(p => !p.paid);
  return { price: ev.price_cents, paid, unpaid, collected: paid.length * ev.price_cents, pending: unpaid.length * ev.price_cents,
    byMethod: paid.reduce((m, p) => { const k = p.paid_method || 'sin indicar'; m[k] = (m[k] || 0) + 1; return m; }, {}) };
}

function liveEvents() {
  return db.prepare("SELECT * FROM cmd_events WHERE status = 'running' AND public = 1 ORDER BY id").all();
}
// Para la TV: también los que acaban de terminar (resumen de la noche durante 3 horas)
const tvEvents = () => db.prepare("SELECT * FROM cmd_events WHERE public = 1 AND (status = 'running' OR (status = 'finished' AND finished_at >= datetime('now', '-3 hours'))) ORDER BY id").all();

// ---------- Móviles de los jugadores (sin cuentas) ----------
// El primer móvil que actúa como un jugador recibe un código; desde entonces solo ese móvil puede actuar como él,
// salvo que la tienda lo libere. La tienda también puede bloquear los cambios desde el móvil a un jugador.
const crypto = require('crypto');
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
class ClaimError extends Error {}
function claim(eventId, playerId, tok) {
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(playerId, eventId);
  if (!p) throw new ClaimError('Jugador no encontrado');
  if (p.phone_locked) throw new ClaimError('La tienda ha bloqueado los cambios desde el móvil para este jugador. Habla con el staff.');
  if (p.claim_hash) {
    if (!tok || sha(tok) !== p.claim_hash) throw new ClaimError('Este jugador ya se está usando desde otro móvil. Si eres tú, pide al staff que lo libere.');
    return tok;
  }
  const t = crypto.randomBytes(18).toString('base64url');
  db.prepare("UPDATE cmd_players SET claim_hash = ?, claim_at = datetime('now') WHERE id = ?").run(sha(t), p.id);
  return t;
}
function activity(eventId, playerId, action, detail, req) {
  db.prepare('INSERT INTO cmd_activity (event_id, player_id, action, detail, ip, ua) VALUES (?, ?, ?, ?, ?, ?)')
    .run(eventId, playerId, action, detail == null ? null : String(detail).slice(0, 200), req ? req.ip : null, req ? String(req.get('user-agent') || '').slice(0, 160) : null);
}
function recentActivity(eventId, limit = 40) {
  return db.prepare(`SELECT a.*, p.name FROM cmd_activity a LEFT JOIN cmd_players p ON p.id = a.player_id
    WHERE a.event_id = ? ORDER BY a.id DESC LIMIT ?`).all(eventId, limit);
}
function releasePhone(eventId, playerId) {
  db.prepare('UPDATE cmd_players SET claim_hash = NULL, claim_at = NULL WHERE id = ? AND event_id = ?').run(playerId, eventId);
}
function setPhoneLock(eventId, playerId, on) {
  db.prepare('UPDATE cmd_players SET phone_locked = ? WHERE id = ? AND event_id = ?').run(on ? 1 : 0, playerId, eventId);
}
// Quita lo que el jugador haya puesto desde el móvil: comandante, valor y lista del mazo, y resultados enviados sin confirmar
function clearPlayerData(eventId, playerId) {
  db.prepare('UPDATE cmd_players SET deck = NULL, deck_value_cents = NULL, deck_value_at = NULL, deck_list = NULL, deck_detail = NULL WHERE id = ? AND event_id = ?').run(playerId, eventId);
  db.prepare(`UPDATE cmd_pods SET proposed_winner = NULL, proposed_draw = 0, proposed_places = NULL, proposed_by = NULL, proposed_at = NULL
    WHERE proposed_by = ? AND reported = 0 AND round_id IN (SELECT id FROM cmd_rounds WHERE event_id = ?)`).run(playerId, eventId);
}

// Meta de cartas de Commander a partir de los mazos validados (sin tierras básicas)
function cardMeta(from, to) {
  const BASIC = /^(snow-covered\s+)?(plains|island|swamp|mountain|forest|wastes)$/i;
  const evs = db.prepare(`SELECT * FROM cmd_events WHERE status != 'setup' AND date(COALESCE(start_date, created_at)) BETWEEN date(?) AND date(?)`).all(from, to);
  const cards = new Map();
  let decks = 0;
  for (const ev of evs) {
    const st = new Map(standings(ev.id).map(p => [p.id, p]));
    for (const p of players(ev.id)) {
      let d = null; try { d = JSON.parse(p.deck_detail || 'null'); } catch { d = null; }
      if (!d || !d.lines || !d.lines.length) continue;
      decks++;
      const s = st.get(p.id) || {};
      for (const l of d.lines) {
        if (BASIC.test(l.n)) continue;
        const k = l.n.toLowerCase();
        const x = cards.get(k) || { name: l.n, decks: 0, wins: 0, played: 0, champs: 0 };
        x.decks++; x.wins += s.wins || 0; x.played += s.played || 0; if (s.rank === 1 && ev.status === 'finished') x.champs++;
        cards.set(k, x);
      }
    }
  }
  const rows = [...cards.values()].map(x => ({ ...x, pct: decks ? Math.round(x.decks * 100 / decks) : 0, winrate: x.played ? Math.round(x.wins * 100 / x.played) : null }))
    .sort((a, b) => b.decks - a.decks || b.wins - a.wins || a.name.localeCompare(b.name));
  // Win rate en multijugador = mesas ganadas / mesas jugadas (lo esperado es ~25-33 %)
  const minGames = 6;
  const wrRows = rows.filter(r => r.decks >= 2 && r.played >= minGames).sort((a, b) => b.winrate - a.winrate || b.played - a.played || a.name.localeCompare(b.name));
  return { decks, rows, wrRows, minGames };
}

// ---------- Check-in (llegada a la tienda) ----------
function checkinCode(eventId) {
  const ev = getEvent(eventId);
  if (ev.checkin_code) return ev.checkin_code;
  const code = require('crypto').randomBytes(6).toString('base64url');
  db.prepare('UPDATE cmd_events SET checkin_code = ? WHERE id = ?').run(code, eventId);
  return code;
}
function setCheckin(eventId, playerId, on) {
  db.prepare(`UPDATE cmd_players SET checked_in_at = ${on ? "datetime('now')" : 'NULL'} WHERE id = ? AND event_id = ?`).run(playerId, eventId);
}
function checkinStats(eventId) {
  const ps = players(eventId).filter(p => p.dropped_round == null);
  const inn = ps.filter(p => p.checked_in_at);
  return { total: ps.length, in: inn.length, missing: ps.filter(p => !p.checked_in_at), used: inn.length > 0 };
}
// Antes de la ronda 1: drop a quien no ha hecho check-in
function dropAbsent(eventId) {
  if (currentRound(eventId)) throw new Error('El torneo ya ha empezado');
  const r = db.prepare('UPDATE cmd_players SET dropped_round = 0 WHERE event_id = ? AND dropped_round IS NULL AND checked_in_at IS NULL').run(eventId);
  return r.changes;
}

module.exports = { rebracket,
  isD6, rollD6, d6Info,
  tvEvents,
  checkinCode, setCheckin, checkinStats, dropAbsent,
  cardMeta, pointsFor, scoringText, placesList, waitlisted, signup, withdraw, promoteWaitlist, entryOf, SignupError, activeCount, setPaid, paymentStats,
  claim, ClaimError, activity, recentActivity, releasePhone, setPhoneLock, clearPlayerData,
  podSizes, recommendedRounds, maxSwissRounds, roundLimit, finishEvent, stopTimers, getEvent, players, rounds, podsOfRound, currentRound, roundComplete, standings,
  proposeResult, clearProposal, confirmProposal, setDeck, setDeckValue, budgetCheck, deckLocked, duplicateEvent, deckMeta,
  is2hg, teamsOf, teamStandings, setMate, unsetMate, autoMates, mateId, deckClashMsg, sameDeck,
  pubName, pairNextRound, pairFinal, undoLastRound, reportPod, swapPlayers, snapshot, liveEvents, buildPods, rng, shuffle,
};
