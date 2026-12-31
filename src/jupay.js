'use strict';
// Pagos hechos en la web de la tienda (jupiterjuegos.com): llegan como correo «Inscripción completada» al buzón de esta web.
// Se lee cada aviso, se busca su torneo de Commander y su jugador, y se marca como pagado. Lo dudoso lo asigna la tienda.
const crypto = require('crypto');
const { db, setting, setSetting, log } = require('./db');

// Sin teléfono ni nada que no haga falta para encajar el pago. «Referencia» no se da por única: la clave lleva también persona y fecha
db.exec(`CREATE TABLE IF NOT EXISTS jup_pays (id INTEGER PRIMARY KEY, k TEXT NOT NULL UNIQUE, ref TEXT, title TEXT, day TEXT NOT NULL, time TEXT,
  name TEXT NOT NULL, email TEXT, cents INTEGER, event_id INTEGER, player_id INTEGER, state TEXT NOT NULL DEFAULT 'open', why TEXT, suspect INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')))`);
db.exec('CREATE INDEX IF NOT EXISTS idx_juppays_event ON jup_pays(event_id)');

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const toks = s => norm(s).split(' ').filter(w => w.length > 2);
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', euro: '€' };
const plain = h => String(h || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '').replace(/[\r\n]+/g, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(Number(n))).replace(/&([a-z]+);/gi, (m, e) => ENT[e.toLowerCase()] || m);

// Datos del aviso, o null si no es una inscripción
function parse({ html, text }) {
  const f = {};
  for (const line of (html ? plain(html) : String(text || '')).split('\n')) {
    const m = line.replace(/[*>]/g, ' ').replace(/\s+/g, ' ').trim().match(/^([\p{L} ]{3,20}):\s*(.+)$/u);
    if (m) { const k = norm(m[1]); if (k !== 'evento' && !f.evento) continue; /* cabecera de un reenvío */ if (!(k in f)) f[k] = m[2].trim().slice(0, 160); }
  }
  const d = (f.fecha || '').match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (!f.evento || !d || !f.nombre || !f.pagado) return null;
  const c = f.pagado.match(/(\d+)(?:[.,](\d{1,2}))?/);
  const em = (f.email || '').match(/[^\s<>()\[\]]+@[^\s<>()\[\]]+/);
  return { title: f.evento.replace(/\s*[<(\[]https?:.*$/, ''), store: f.tienda || '', day: `${d[3]}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}`, time: f.hora || null,
    name: [f.nombre, f.apellidos].filter(Boolean).join(' '), email: em ? em[0].toLowerCase() : null,
    cents: c ? Number(c[1]) * 100 + Number((c[2] || '0').padEnd(2, '0')) : 0, ref: f.referencia || null };
}

// Torneo de Commander del aviso: por la unión del calendario; si no, el único de ese día cuyo título sea de Commander
function findEvent(p) {
  const J = require('./jupcal'), t = norm(p.title);
  for (const e of db.prepare('SELECT e.aid, e.day, a.title FROM cal_events e JOIN cal_acts a ON a.aid = e.aid WHERE e.day = ?').all(p.day)) {
    if (norm(e.title) !== t) continue;
    const m = J.pairOf(e.aid, e.day);
    if (m) return m.ref.startsWith('c:') ? Number(m.ref.slice(2)) : null; // unido a un torneo de Melee: no es nuestro cobro
  }
  if (!/commander|\bedh\b/.test(t)) return null;
  const tz = require('./config').tz;
  const evs = db.prepare("SELECT id, name, start_date FROM cmd_events WHERE status != 'finished' AND start_date IS NOT NULL").all()
    .filter(e => new Date(e.start_date).toLocaleDateString('sv-SE', { timeZone: tz }) === p.day);
  const same = evs.filter(e => norm(e.name) === t);
  return same.length === 1 ? same[0].id : evs.length === 1 ? evs[0].id : null;
}
// Jugador seguro: mismo email con un nombre compatible, o nombre y apellidos idénticos. Lo demás queda para asignar a mano
function findPlayer(p, eventId) {
  const taken = new Set(db.prepare("SELECT player_id FROM jup_pays WHERE event_id = ? AND state = 'done' AND player_id IS NOT NULL").all(eventId).map(x => x.player_id));
  const ps = db.prepare(`SELECT p.id, p.name, p.paid, a.email, a.name acc FROM cmd_players p LEFT JOIN accounts a ON a.id = p.account_id
    WHERE p.event_id = ? AND p.dropped_round IS NULL AND COALESCE(p.waitlist, 0) = 0`).all(eventId).filter(x => !taken.has(x.id));
  const mine = toks(p.name), full = norm(p.name);
  const mail = ps.filter(x => p.email && x.email && x.email.toLowerCase() === p.email);
  if (mail.length === 1 && toks(`${mail[0].name} ${mail[0].acc}`).some(w => mine.includes(w))) return { player: mail[0] };
  const named = mine.length >= 2 ? ps.filter(x => norm(x.name) === full || norm(x.acc) === full) : [];
  if (named.length === 1) return { player: named[0] };
  return { player: null, why: mail.length ? 'El email coincide, pero el nombre no' : named.length ? 'Hay varios jugadores con ese nombre' : 'No está apuntado con ese email ni ese nombre' };
}
const close = (id, eventId, playerId) => db.prepare("UPDATE jup_pays SET state = 'done', event_id = ?, player_id = ?, why = NULL WHERE id = ?").run(eventId, playerId, id);
function pay(eventId, playerId) {
  const p = db.prepare('SELECT paid FROM cmd_players WHERE id = ? AND event_id = ?').get(playerId, eventId);
  if (p && !p.paid) require('./commander').setPaid(eventId, playerId, true, 'web', 'web de Júpiter'); // si ya lo cobró la tienda, no se toca
}
// Reintenta lo que está sin asignar: el torneo puede crearse o el jugador apuntarse después de pagar
function reconcile() {
  let n = 0;
  db.transaction(() => {
    // Si se borró el jugador o el torneo, el pago vuelve a estar sin asignar
    db.prepare("UPDATE jup_pays SET state = 'open', player_id = NULL WHERE state = 'done' AND player_id NOT IN (SELECT id FROM cmd_players)").run();
    db.prepare("DELETE FROM jup_pays WHERE day < date('now', '-30 day')").run();
    for (const p of db.prepare("SELECT * FROM jup_pays WHERE state = 'open'").all()) {
      const eid = findEvent(p);
      let why = null, pl = null;
      if (eid) {
        const ev = db.prepare('SELECT price_cents FROM cmd_events WHERE id = ?').get(eid), r = findPlayer(p, eid);
        why = r.why || null;
        if (p.suspect) why = 'El correo no ha pasado la comprobación de remitente';
        else if (!p.cents || (ev.price_cents != null && p.cents < ev.price_cents)) why = 'Ha pagado menos que el precio del torneo';
        else pl = r.player;
      }
      if (pl) { pay(eid, pl.id); close(p.id, eid, pl.id); n++; } else db.prepare('UPDATE jup_pays SET event_id = ?, why = ? WHERE id = ?').run(eid, why, p.id);
    }
  })();
  return n;
}
function add(p, suspect = false) {
  const k = crypto.createHash('sha1').update([p.ref, p.day, norm(p.title), norm(p.name), p.email].join('|')).digest('hex');
  return db.prepare('INSERT OR IGNORE INTO jup_pays (k, ref, title, day, time, name, email, cents, suspect) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(k, p.ref, p.title, p.day, p.time, p.name, p.email, p.cents, suspect ? 1 : 0).changes;
}
// ¿Es de verdad de su web? Dominio exacto del remitente y que nuestro servidor de correo no lo haya dado por falso
const fromShop = a => /@(?:[a-z0-9-]+\.)*jupiterjuegos\.com$/i.test(a || '');
const badAuth = h => /\bdmarc=fail/i.test(h) || (/\b(spf|dkim)=(fail|permerror)/i.test(h) && !/\b(spf|dkim)=pass/i.test(h));

let busy = false;
const st = { at: 0, error: null };
async function sync() {
  const IB = require('./inbox');
  if (busy || !IB.enabled()) return 0;
  busy = true;
  try {
    let added = 0;
    const { simpleParser } = require('mailparser');
    await IB.withBox(async client => {
      const v = String(client.mailbox.uidValidity || ''), last = setting('jupay_uidv') === v ? Number(setting('jupay_uid') || 0) : 0;
      const uids = ((await client.search({ from: 'jupiterjuegos.com', subject: 'completada', since: new Date(Date.now() - 60 * 864e5) }, { uid: true })) || []).filter(u => u > last).sort((a, b) => a - b);
      for (const uid of uids) {
        const m = await client.fetchOne(String(uid), { source: true }, { uid: true });
        if (m) {
          const x = await simpleParser(m.source), from = ((x.from && x.from.value) || [{}])[0].address;
          const p = fromShop(from) ? parse({ html: x.html, text: x.text }) : null;
          if (p && (!p.store || /valencia/i.test(p.store))) {
            const auth = [].concat(x.headers.get('authentication-results') || []).map(String)[0] || '';
            added += add(p, badAuth(auth));
            try { await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } catch (e) { /* da igual */ }
          } else if (!p) log('warn', `Pagos de la web de la tienda: no se entiende el correo ${uid}`);
        }
        setSetting('jupay_uidv', v); setSetting('jupay_uid', String(uid));
      }
    }, { write: true });
    st.at = Date.now(); st.error = null;
    if (added) log('info', `Pagos de la web de la tienda: ${added} avisos nuevos`);
    return added;
  } catch (e) { st.error = e.message; log('warn', `Pagos de la web de la tienda: ${e.message}`); return 0; } finally { busy = false; try { reconcile(); } catch (e) { log('warn', `Encajar pagos: ${e.message}`); } }
}
function start() { setTimeout(sync, 20e3).unref(); setInterval(sync, 3 * 60e3).unref(); }

const openFor = eventId => db.prepare("SELECT * FROM jup_pays WHERE event_id = ? AND state = 'open' ORDER BY id").all(eventId);
const all = () => db.prepare(`SELECT j.*, e.name ev_name, p.name pl_name FROM jup_pays j LEFT JOIN cmd_events e ON e.id = j.event_id LEFT JOIN cmd_players p ON p.id = j.player_id
  WHERE j.day >= date('now', '-7 day') ORDER BY j.day, j.id DESC LIMIT 500`).all();
// A mano: con un jugador, añadiéndolo como nuevo o descartando el aviso
function assign(id, eventId, playerId) {
  const p = db.prepare("SELECT * FROM jup_pays WHERE id = ? AND event_id = ? AND state = 'open'").get(id, eventId);
  if (!p) return null;
  return db.transaction(() => {
    if (playerId === 'ignore') { db.prepare("UPDATE jup_pays SET state = 'ignored' WHERE id = ?").run(id); return `${p.name}: aviso descartado`; }
    let pid = Number(playerId);
    if (playerId === 'new') {
      const acc = p.email && db.prepare('SELECT id FROM accounts WHERE email = ?').get(p.email);
      const used = acc && db.prepare('SELECT 1 FROM cmd_players WHERE event_id = ? AND account_id = ?').get(eventId, acc.id);
      pid = db.prepare("INSERT INTO cmd_players (event_id, name, account_id, signed_via, signed_at) VALUES (?, ?, ?, 'jupiter', datetime('now'))").run(eventId, p.name, acc && !used ? acc.id : null).lastInsertRowid;
    }
    const pl = db.prepare('SELECT name FROM cmd_players WHERE id = ? AND event_id = ?').get(pid, eventId);
    if (!pl) return null;
    pay(eventId, pid); close(id, eventId, pid);
    return `${pl.name}: pagado en la web de Júpiter`;
  })();
}
module.exports = { parse, add, sync, start, reconcile, openFor, all, assign, status: () => ({ ...st }), badAuth, fromShop };
