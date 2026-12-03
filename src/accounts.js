'use strict';
// Cuentas de jugadores (separadas de los usuarios del staff).
// Cada cuenta tiene su propia clave de persona «a:<id>». Cuando el staff aprueba que reclama una ficha,
// esa clave se vincula a la ficha (identity.link), así todo lo que se juega con la cuenta suma en la misma ficha.
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { db, addColumn } = require('./db');
const config = require('./config');
const I = require('./identity');

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT,
  reset_hash TEXT,
  reset_expires INTEGER
);
CREATE TABLE IF NOT EXISTS account_sessions (
  token TEXT PRIMARY KEY, account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS account_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  person_key TEXT NOT NULL,
  label TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT DEFAULT (datetime('now')),
  decided_by TEXT,
  decided_at TEXT,
  reason TEXT
);
CREATE TABLE IF NOT EXISTS account_decks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  commander TEXT,
  list TEXT NOT NULL,
  value_cents INTEGER,
  bracket INTEGER,
  legal INTEGER,
  updated_at TEXT DEFAULT (datetime('now'))
);
`);

addColumn('accounts', 'nick', 'TEXT');
addColumn('accounts', 'notes', 'TEXT');
addColumn('accounts', 'email_verified', 'INTEGER DEFAULT 0');
// Entrar sin contraseña: enlace + código de un solo uso por email. El enlace solo vale en el mismo navegador que lo pidió
// (cookie con un número aleatorio); en otro dispositivo se escribe el código. purpose: login | signup | staff
db.exec(`CREATE TABLE IF NOT EXISTS login_links (id INTEGER PRIMARY KEY, email TEXT NOT NULL, account_id INTEGER, purpose TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, code_hash TEXT, nonce_hash TEXT, data TEXT, tries INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL, used_at INTEGER, ip TEXT, created_at INTEGER NOT NULL)`);

const COOKIE = 'mt_player';
const DAYS = 365; // la sesión dura un año y se alarga sola mientras se use
const sha = t => crypto.createHash('sha256').update(String(t)).digest('hex');
const keyOf = acc => 'a:' + acc.id;
// Ficha de la cuenta (su propia clave o la ficha a la que está vinculada)
const personKey = acc => I.resolve(keyOf(acc));
const linked = acc => personKey(acc) !== keyOf(acc);

function cookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const cookieStr = (v, maxAge) => `${COOKIE}=${v}; Path=${config.basePath || '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`;

// Limitador de intentos por IP (login, registro, cambio de contraseña)
const hits = new Map();
function tooMany(ip, max = 10) {
  const now = Date.now();
  const a = (hits.get(ip) || []).filter(t => now - t < 15 * 60e3);
  hits.set(ip, a);
  return a.length >= max;
}
const fail = ip => { const a = hits.get(ip) || []; a.push(Date.now()); hits.set(ip, a); };

class AccountError extends Error {}
const cleanEmail = e => String(e || '').trim().toLowerCase().slice(0, 120);
const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 60);
const cleanNick = n => String(n || '').replace(/\s+/g, '').trim().slice(0, 24);
function checkNick(nick, exceptId = 0) {
  if (!nick) return null;
  if (nick.length < 2 || !/^[\p{L}\p{N}_.\-]+$/u.test(nick)) throw new AccountError('El nick puede tener letras, números, punto, guion y guion bajo (2 a 24 caracteres, sin espacios).');
  if (db.prepare('SELECT 1 FROM accounts WHERE lower(nick) = lower(?) AND id != ?').get(nick, exceptId)) throw new AccountError('Ese nick ya lo usa otra persona.');
  return nick;
}
// Nombre corto para mostrar: el nick si lo hay
const shown = acc => acc.nick || acc.name;
function checkPassword(pw) {
  if (String(pw || '').length < 8) throw new AccountError('La contraseña debe tener al menos 8 caracteres.');
}

function startSession(res, acc) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO account_sessions (token, account_id, expires_at) VALUES (?, ?, ?)').run(sha(token), acc.id, Date.now() + DAYS * 864e5);
  db.prepare('DELETE FROM account_sessions WHERE expires_at < ?').run(Date.now());
  db.prepare("UPDATE accounts SET last_login = datetime('now') WHERE id = ?").run(acc.id);
  res.append('Set-Cookie', cookieStr(token, DAYS * 86400));
}

function register(req, res, { email, name, password, nick }) {
  if (tooMany(req.ip, 6)) throw new AccountError('Demasiados intentos. Prueba en 15 minutos.');
  email = cleanEmail(email); name = cleanName(name); nick = checkNick(cleanNick(nick));
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError('Escribe un email válido.');
  if (name.length < 2) throw new AccountError('Escribe tu nombre (el que usas en la tienda o en Melee).');
  checkPassword(password);
  if (db.prepare('SELECT 1 FROM accounts WHERE email = ?').get(email)) { fail(req.ip); throw new AccountError('Ya hay una cuenta con ese email. Entra con ella.'); }
  const id = db.prepare('INSERT INTO accounts (email, name, nick, pass_hash) VALUES (?, ?, ?, ?)').run(email, name, nick, bcrypt.hashSync(String(password), 11)).lastInsertRowid;
  fail(req.ip); // cuenta como intento para frenar altas masivas
  const acc = get(id);
  startSession(res, acc);
  return acc;
}

function login(req, res, { email, password }) {
  if (tooMany(req.ip)) throw new AccountError('Demasiados intentos. Prueba en 15 minutos.');
  const acc = db.prepare('SELECT * FROM accounts WHERE email = ?').get(cleanEmail(email));
  if (!acc || !bcrypt.compareSync(String(password || ''), acc.pass_hash)) { fail(req.ip); throw new AccountError('Email o contraseña incorrectos.'); }
  startSession(res, acc);
  return acc;
}

function logout(req, res) {
  const t = cookies(req)[COOKIE];
  if (t) db.prepare('DELETE FROM account_sessions WHERE token = ?').run(sha(t));
  res.append('Set-Cookie', cookieStr('', 0));
}

const get = id => db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) || null;

// ---------- Entrar con enlace o código por email ----------
const NONCE = 'mt_login';
const LINK_MIN = 20;
const nonceCookie = (v, maxAge) => `${NONCE}=${v}; Path=${config.basePath || '/'}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`;
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
const byEmail = email => db.prepare('SELECT * FROM accounts WHERE email = ?').get(cleanEmail(email)) || null;
function newLink(req, res, { email, accountId = null, purpose, data = null }) {
  if (tooMany(req.ip, 8)) throw new AccountError('Demasiados intentos. Prueba en 15 minutos.');
  fail(req.ip);
  const recent = db.prepare("SELECT COUNT(*) n, MAX(CASE WHEN used_at IS NULL THEN created_at END) last FROM login_links WHERE email = ? AND created_at > ? AND purpose <> 'staff'").get(email, Date.now() - 15 * 60e3);
  if (recent.n >= 4) throw new AccountError('Ya te hemos mandado varios correos. Mira en tu bandeja (y en spam) o prueba en 15 minutos.');
  if (recent.last && Date.now() - recent.last < 45e3) throw new AccountError('Te acabamos de mandar uno: espera un momento antes de pedir otro.');
  const token = crypto.randomBytes(24).toString('base64url'), code = String(crypto.randomInt(0, 1e6)).padStart(6, '0'), nonce = crypto.randomBytes(18).toString('hex');
  db.prepare('INSERT INTO login_links (email, account_id, purpose, token_hash, code_hash, nonce_hash, data, expires_at, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(email, accountId, purpose, sha(token), sha(code), sha(nonce), data ? JSON.stringify(data) : null, Date.now() + LINK_MIN * 60e3, req.ip || null, Date.now());
  db.prepare('DELETE FROM login_links WHERE expires_at < ?').run(Date.now() - 7 * 864e5);
  res.append('Set-Cookie', nonceCookie(nonce, LINK_MIN * 60));
  return { token, code, minutes: LINK_MIN };
}
// Pedir entrar: si no hay cuenta con ese email devuelve { acc: null } (la página ofrece crearla)
function requestLogin(req, res, email, next) {
  email = cleanEmail(email);
  if (!validEmail(email)) throw new AccountError('Escribe un email válido.');
  const acc = byEmail(email);
  if (!acc) return { acc: null, email };
  return { acc, email, ...newLink(req, res, { email, accountId: acc.id, purpose: 'login', data: { next } }) };
}
// Crear cuenta: se comprueba todo y la cuenta se crea al confirmar el email. Si ya existe, se manda un enlace para entrar
function requestSignup(req, res, { name, nick, email, melee, next }) {
  email = cleanEmail(email); name = cleanName(name); nick = cleanNick(nick);
  if (!validEmail(email)) throw new AccountError('Escribe un email válido.');
  if (name.length < 2) throw new AccountError('Escribe tu nombre (el que usas en la tienda o en Melee).');
  if (!nick) throw new AccountError('Elige un nick.');
  const acc = byEmail(email);
  if (acc) return { acc, existing: true, email, ...newLink(req, res, { email, accountId: acc.id, purpose: 'login', data: { next } }) };
  checkNick(nick);
  return { acc: null, email, name, ...newLink(req, res, { email, purpose: 'signup', data: { name, nick, melee: String(melee || '').trim().slice(0, 60), next } }) };
}
// Enlace que da el staff (para quien no puede abrir el correo en el mismo sitio): sin cookie, 48 h
function staffLink(accountId) {
  const acc = get(accountId); if (!acc) throw new AccountError('Cuenta no encontrada.');
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('INSERT INTO login_links (email, account_id, purpose, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(acc.email, acc.id, 'staff', sha(token), Date.now() + 48 * 3600e3, Date.now());
  return `/entrar/enlace/${token}`;
}
class OtherDevice extends AccountError {}
function finish(req, res, row) {
  db.prepare('UPDATE login_links SET used_at = ? WHERE id = ?').run(Date.now(), row.id);
  // Los demás enlaces pendientes de ese email dejan de valer
  db.prepare('UPDATE login_links SET used_at = ? WHERE email = ? AND used_at IS NULL').run(Date.now(), row.email);
  res.append('Set-Cookie', nonceCookie('', 0));
  const data = row.data ? JSON.parse(row.data) : {};
  let acc = row.account_id ? get(row.account_id) : byEmail(row.email);
  let created = false;
  if (!acc) {
    if (row.purpose !== 'signup') throw new AccountError('Esa cuenta ya no existe.');
    let nick = data.nick || null;
    try { nick = checkNick(nick); } catch (e) { nick = null; } // si alguien lo cogió entretanto, sin nick
    const id = db.prepare('INSERT INTO accounts (email, name, nick, pass_hash, email_verified) VALUES (?, ?, ?, ?, 1)')
      .run(row.email, data.name || row.email.split('@')[0], nick, bcrypt.hashSync(crypto.randomBytes(24).toString('hex'), 8)).lastInsertRowid;
    acc = get(id); created = true;
    if (data.melee) db.prepare("UPDATE accounts SET notes = ? WHERE id = ?").run(`Dice que en Melee es: ${data.melee}`, id);
  } else db.prepare('UPDATE accounts SET email_verified = 1 WHERE id = ?').run(acc.id);
  startSession(res, acc);
  return { acc, created, next: data.next, melee: data.melee };
}
// Abrir el enlace del correo. Solo entra si es el mismo navegador que lo pidió (o si es un enlace del staff)
function useLink(req, res, token) {
  const row = db.prepare('SELECT * FROM login_links WHERE token_hash = ?').get(sha(token));
  if (!row || row.used_at) throw new AccountError('Este enlace ya se ha usado o no es válido. Pide otro.');
  if (row.expires_at < Date.now()) throw new AccountError('Este enlace ha caducado. Pide otro.');
  if (row.purpose !== 'staff') {
    const n = cookies(req)[NONCE];
    if (!n || sha(n) !== row.nonce_hash) throw new OtherDevice('Este enlace se pidió desde otro navegador o dispositivo.');
  }
  return finish(req, res, row);
}
const pendingStaffLink = token => { const row = db.prepare('SELECT * FROM login_links WHERE token_hash = ?').get(sha(token)); return row && row.purpose === 'staff' && !row.used_at && row.expires_at > Date.now() ? row : null; };
// Escribir el código en el navegador que lo pidió
function useCode(req, res, code) {
  const n = cookies(req)[NONCE];
  if (!n) throw new AccountError('No encontramos tu petición en este navegador. Vuelve a pedir el correo desde aquí.');
  const row = db.prepare('SELECT * FROM login_links WHERE nonce_hash = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1').get(sha(n));
  if (!row || row.expires_at < Date.now()) throw new AccountError('El código ha caducado. Pide otro correo.');
  if (row.tries >= 5) throw new AccountError('Demasiados intentos con este código. Pide otro correo.');
  const c = String(code || '').replace(/\D/g, '');
  const ok = c.length === 6 && crypto.timingSafeEqual(Buffer.from(sha(c)), Buffer.from(row.code_hash));
  if (!ok) { db.prepare('UPDATE login_links SET tries = tries + 1 WHERE id = ?').run(row.id); throw new AccountError(`Código incorrecto. Te quedan ${4 - row.tries} intentos.`); }
  return finish(req, res, row);
}
// Para la página «mira tu correo»: a qué email se mandó (de esta petición)
function pendingFor(req) {
  const n = cookies(req)[NONCE]; if (!n) return null;
  return db.prepare('SELECT email, purpose, expires_at FROM login_links WHERE nonce_hash = ? AND used_at IS NULL AND expires_at > ? ORDER BY id DESC LIMIT 1').get(sha(n), Date.now()) || null;
}

// Carga req.account si hay sesión de jugador
function middleware(req, res, next) {
  req.account = null;
  const t = cookies(req)[COOKIE];
  if (t) {
    const row = db.prepare('SELECT a.* FROM account_sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token = ? AND s.expires_at > ?').get(sha(t), Date.now());
    if (row) {
      req.account = row; req.account.key = keyOf(row); req.account.person = personKey(row);
      // Si se usa, la sesión se alarga (como mucho una vez al día)
      const s = db.prepare('SELECT expires_at FROM account_sessions WHERE token = ?').get(sha(t));
      if (s && s.expires_at - Date.now() < (DAYS - 1) * 864e5) {
        db.prepare('UPDATE account_sessions SET expires_at = ? WHERE token = ?').run(Date.now() + DAYS * 864e5, sha(t));
        res.append('Set-Cookie', cookieStr(t, DAYS * 86400));
      }
    }
  }
  res.locals.account = req.account;
  next();
}

function changePassword(acc, current, next) {
  if (!bcrypt.compareSync(String(current || ''), acc.pass_hash)) throw new AccountError('La contraseña actual no es correcta.');
  checkPassword(next);
  db.prepare('UPDATE accounts SET pass_hash = ? WHERE id = ?').run(bcrypt.hashSync(String(next), 11), acc.id);
}
// Cambiar datos (el jugador: nombre y nick; el staff además email y notas)
function update(accId, { name, nick, email, notes }, { admin = false } = {}) {
  const acc = get(accId);
  if (!acc) throw new AccountError('Cuenta no encontrada.');
  name = cleanName(name);
  if (name.length < 2) throw new AccountError('Escribe el nombre.');
  nick = checkNick(cleanNick(nick), acc.id);
  let mail = acc.email;
  if (admin && email != null) {
    mail = cleanEmail(email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) throw new AccountError('Email no válido.');
    if (db.prepare('SELECT 1 FROM accounts WHERE email = ? AND id != ?').get(mail, acc.id)) throw new AccountError('Ese email ya es de otra cuenta.');
  }
  db.transaction(() => {
    db.prepare('UPDATE accounts SET name = ?, nick = ?, email = ?, notes = ? WHERE id = ?').run(name, nick, mail, admin ? (String(notes ?? acc.notes ?? '').slice(0, 1000) || null) : acc.notes, acc.id);
    // Los torneos que aún no han terminado usan el nombre y el nick nuevos
    db.prepare(`UPDATE cmd_players SET name = ?, username = ? WHERE account_id = ? AND event_id IN (SELECT id FROM cmd_events WHERE status != 'finished')`).run(name, nick, acc.id);
  })();
}
const rename = (acc, name) => update(acc.id, { name, nick: acc.nick });
function setPassword(accId, pw) {
  checkPassword(pw);
  db.prepare('UPDATE accounts SET pass_hash = ?, reset_hash = NULL, reset_expires = NULL WHERE id = ?').run(bcrypt.hashSync(String(pw), 11), accId);
  db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(accId);
}
const sessions = accId => db.prepare('SELECT COUNT(*) c FROM account_sessions WHERE account_id = ? AND expires_at > ?').get(accId, Date.now()).c;
const closeSessions = accId => db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(accId);
const allClaims = accId => db.prepare('SELECT * FROM account_claims WHERE account_id = ? ORDER BY id DESC').all(accId);

// «He olvidado la contraseña»: si el email es de una cuenta, crea el enlace (como mucho uno cada 5 minutos por cuenta y pocos por IP).
// Devuelve { acc, link } o null; quien llama siempre contesta lo mismo, exista o no la cuenta
function forgot(req, email) {
  if (tooMany(req.ip, 5)) throw new AccountError('Demasiados intentos. Prueba en 15 minutos.');
  fail(req.ip);
  const acc = db.prepare('SELECT * FROM accounts WHERE email = ?').get(String(email || '').trim().slice(0, 120));
  if (!acc) return null;
  if (acc.reset_expires && acc.reset_expires - 48 * 3600e3 > Date.now() - 5 * 60e3) return null; // acabamos de mandarle uno
  return { acc, link: resetLink(acc.id) };
}
// Enlace de un solo uso para cambiar la contraseña (lo genera el staff y se lo pasa al jugador)
function resetLink(accountId) {
  const t = crypto.randomBytes(24).toString('base64url');
  db.prepare('UPDATE accounts SET reset_hash = ?, reset_expires = ? WHERE id = ?').run(sha(t), Date.now() + 48 * 3600e3, accountId);
  return `/cuenta/nueva-clave/${t}`;
}
function byResetToken(t) {
  return db.prepare('SELECT * FROM accounts WHERE reset_hash = ? AND reset_expires > ?').get(sha(t), Date.now()) || null;
}
function useReset(req, res, t, password) {
  const acc = byResetToken(t);
  if (!acc) throw new AccountError('El enlace ha caducado o ya se usó. Pide otro en la tienda.');
  checkPassword(password);
  db.prepare('UPDATE accounts SET pass_hash = ?, reset_hash = NULL, reset_expires = NULL WHERE id = ?').run(bcrypt.hashSync(String(password), 11), acc.id);
  db.prepare('DELETE FROM account_sessions WHERE account_id = ?').run(acc.id);
  startSession(res, acc);
  return acc;
}

// ---------- Reclamar fichas ----------
// Cuenta que ya tiene una ficha (si hay alguna)
function ownerOf(key) {
  const k = I.resolve(key);
  for (const a of db.prepare('SELECT * FROM accounts').all()) if (personKey(a) === k) return a;
  return null;
}
function claims(accountId) {
  return db.prepare('SELECT * FROM account_claims WHERE account_id = ? ORDER BY id DESC').all(accountId);
}
function requestClaim(acc, key, label, note) {
  key = String(key || '').slice(0, 200);
  if (!/^(u|n|p|a):/.test(key)) throw new AccountError('Ficha no válida.');
  const k = I.resolve(key);
  if (k === personKey(acc)) throw new AccountError('Esa ficha ya es tuya.');
  const owner = ownerOf(k);
  if (owner && owner.id !== acc.id) throw new AccountError('Esa ficha ya está vinculada a otra cuenta. Si es tuya, habla con la tienda.');
  if (db.prepare("SELECT 1 FROM account_claims WHERE account_id = ? AND person_key = ? AND status = 'pending'").get(acc.id, k)) throw new AccountError('Ya lo has pedido: falta que la tienda lo confirme.');
  db.prepare('INSERT INTO account_claims (account_id, person_key, label, note) VALUES (?, ?, ?, ?)').run(acc.id, k, String(label || '').slice(0, 80), String(note || '').slice(0, 300) || null);
}
function cancelClaim(acc, claimId) {
  db.prepare("DELETE FROM account_claims WHERE id = ? AND account_id = ? AND status = 'pending'").run(claimId, acc.id);
}
function pendingClaims() {
  return db.prepare(`SELECT c.*, a.name aname, a.email FROM account_claims c JOIN accounts a ON a.id = c.account_id
    WHERE c.status = 'pending' ORDER BY c.id`).all();
}
const pendingCount = () => db.prepare("SELECT COUNT(*) c FROM account_claims WHERE status = 'pending'").get().c;

// Aprobar: la cuenta pasa a ser esa ficha. Si ya tenía otra, se unen las dos.
function approveClaim(claimId, by) {
  const c = db.prepare('SELECT * FROM account_claims WHERE id = ?').get(claimId);
  if (!c || c.status !== 'pending') throw new AccountError('Solicitud no encontrada.');
  const acc = get(c.account_id);
  const target = I.resolve(c.person_key);
  const owner = ownerOf(target);
  if (owner && owner.id !== acc.id) throw new AccountError(`Esa ficha ya es de la cuenta de ${owner.name}. Quita antes ese vínculo.`);
  db.transaction(() => {
    const mine = personKey(acc);
    if (mine === keyOf(acc)) I.link(keyOf(acc), target, { by, kind: 'cuenta', reason: `Cuenta de ${acc.name}` });
    else if (mine !== target) I.link(target, mine, { by, kind: 'cuenta', reason: `Cuenta de ${acc.name}` });
    db.prepare("UPDATE account_claims SET status = 'approved', decided_by = ?, decided_at = datetime('now') WHERE id = ?").run(by, c.id);
  })();
  return acc;
}
function rejectClaim(claimId, by, reason) {
  db.prepare("UPDATE account_claims SET status = 'rejected', decided_by = ?, decided_at = datetime('now'), reason = ? WHERE id = ? AND status = 'pending'")
    .run(by, String(reason || '').slice(0, 200) || null, claimId);
}
// Quitar el vínculo de la cuenta con su ficha (vuelve a tener solo la suya)
function unlinkAccount(accountId) {
  const acc = get(accountId);
  if (!acc) return false;
  return I.unlink(keyOf(acc));
}

function list() {
  return db.prepare('SELECT * FROM accounts ORDER BY id DESC').all().map(a => ({ ...a, key: keyOf(a), person: personKey(a), linked: linked(a) }));
}
function remove(accountId) {
  const acc = get(accountId);
  if (!acc) return;
  db.transaction(() => {
    I.unlink(keyOf(acc));
    db.prepare('UPDATE cmd_players SET account_id = NULL WHERE account_id = ?').run(acc.id);
    try { db.prepare('DELETE FROM badges_seen WHERE account_id = ?').run(acc.id); } catch (e) { /* tabla aún no creada */ }
    db.prepare('DELETE FROM accounts WHERE id = ?').run(acc.id);
  })();
}

// ---------- Mis mazos ----------
const decks = accId => db.prepare('SELECT * FROM account_decks WHERE account_id = ? ORDER BY updated_at DESC').all(accId);
const deck = (accId, id) => db.prepare('SELECT * FROM account_decks WHERE account_id = ? AND id = ?').get(accId, id) || null;
function saveDeck(accId, { id, name, commander, list: text, value_cents, bracket, legal }) {
  name = String(name || commander || 'Mi mazo').replace(/\s+/g, ' ').trim().slice(0, 80);
  text = String(text || '').slice(0, 20000);
  if (!text.trim()) throw new AccountError('La lista está vacía.');
  if (id && deck(accId, id)) {
    db.prepare("UPDATE account_decks SET name = ?, commander = ?, list = ?, value_cents = ?, bracket = ?, legal = ?, updated_at = datetime('now') WHERE id = ? AND account_id = ?")
      .run(name, commander || null, text, value_cents ?? null, bracket ?? null, legal ?? null, id, accId);
    return id;
  }
  if (db.prepare('SELECT COUNT(*) c FROM account_decks WHERE account_id = ?').get(accId).c >= 40) throw new AccountError('Has llegado al máximo de 40 mazos guardados.');
  return db.prepare('INSERT INTO account_decks (account_id, name, commander, list, value_cents, bracket, legal) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(accId, name, commander || null, text, value_cents ?? null, bracket ?? null, legal ?? null).lastInsertRowid;
}
const deleteDeck = (accId, id) => db.prepare('DELETE FROM account_decks WHERE account_id = ? AND id = ?').run(accId, id);

module.exports = {
  AccountError, OtherDevice, requestLogin, requestSignup, staffLink, useLink, useCode, pendingFor, pendingStaffLink, byEmail, register, login, logout, middleware, get, keyOf, personKey, linked, changePassword, rename, update, setPassword, sessions, closeSessions, allClaims, shown, cleanNick,
  resetLink, forgot, byResetToken, useReset, ownerOf, claims, requestClaim, cancelClaim, pendingClaims, pendingCount, approveClaim, rejectClaim,
  unlinkAccount, list, remove, decks, deck, saveDeck, deleteDeck,
};
