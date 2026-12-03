'use strict';
// Papelera y versiones: antes de borrar o de cambiar algo en bloque se guarda una copia de las filas afectadas
// (con todo lo que cuelga de ellas por claves ajenas). Restaurar vuelve a dejarlas como estaban: actualiza las que
// siguen existiendo y vuelve a crear las borradas. Se guarda 30 días.
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS trash (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, area TEXT, label TEXT NOT NULL, data TEXT NOT NULL,
  at INTEGER NOT NULL, by_user TEXT, restored_at INTEGER, restored_by TEXT, href TEXT)`);
const DAYS = 30;

const cols = t => db.prepare(`PRAGMA table_info(${t})`).all();
const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
const pkOf = t => { const pk = cols(t).filter(c => c.pk).sort((a, b) => a.pk - b.pk).map(c => c.name); return pk.length ? pk : ['rowid']; };
// Tablas que cuelgan de otra (claves ajenas): [{ table, from (columna hija), to (columna padre) }]
let fkCache = null;
function children(parent) {
  if (!fkCache) {
    fkCache = new Map();
    for (const t of tables()) for (const f of db.prepare(`PRAGMA foreign_key_list(${t})`).all()) {
      const l = fkCache.get(f.table) || []; l.push({ table: t, from: f.from, to: f.to || 'id' }); fkCache.set(f.table, l);
    }
  }
  return fkCache.get(parent) || [];
}

// Copia de filas: spec = [{ table, where, params, deep }]. deep: también lo que cuelga de ellas (lo que se borraría en cascada)
function capture(spec) {
  const out = [], seen = new Set();
  const add = (table, rows, deep) => {
    if (!rows.length) return;
    const pk = pkOf(table);
    const fresh = rows.filter(r => { const k = `${table}|${pk.map(c => r[c === 'rowid' ? '__rowid' : c]).join('|')}`; if (seen.has(k)) return false; seen.add(k); return true; });
    if (!fresh.length) return;
    out.push({ table, pk, rows: fresh });
    if (!deep) return;
    for (const ch of children(table)) {
      const vals = [...new Set(fresh.map(r => r[ch.to]).filter(v => v != null))];
      for (let i = 0; i < vals.length; i += 500) {
        const part = vals.slice(i, i + 500);
        add(ch.table, db.prepare(`SELECT rowid AS __rowid, * FROM ${ch.table} WHERE ${ch.from} IN (${part.map(() => '?').join(',')})`).all(...part), true);
      }
    }
  };
  for (const s of spec) {
    try { add(s.table, db.prepare(`SELECT rowid AS __rowid, * FROM ${s.table} WHERE ${s.where}`).all(...(s.params || [])), !!s.deep); }
    catch (e) { /* tabla que aún no existe */ }
  }
  return out;
}
// Guarda la copia (kind: 'borrado', 'deshacer' o 'version'). Devuelve su id para el botón «Deshacer»
function keep(kind, label, spec, { by = null, area = null, href = null } = {}) {
  const data = capture(spec);
  if (!data.length) return null;
  db.prepare('DELETE FROM trash WHERE at < ?').run(Date.now() - DAYS * 86400e3);
  return Number(db.prepare('INSERT INTO trash (kind, area, label, data, at, by_user, href) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(kind, area, String(label).slice(0, 200), JSON.stringify(data), Date.now(), by, href).lastInsertRowid);
}
// Copia + borrado en una sola transacción
function removeWith(label, spec, del, opts = {}) {
  let id = null;
  db.transaction(() => { id = keep('borrado', label, spec, opts); del(); })();
  return id;
}
function restore(id, by = null) {
  const t = db.prepare('SELECT * FROM trash WHERE id = ?').get(id);
  if (!t) throw new Error('Ya no está en la papelera');
  if (t.restored_at) throw new Error('Ya se había restaurado');
  const data = JSON.parse(t.data);
  db.transaction(() => {
    db.pragma('defer_foreign_keys = ON'); // el orden de la copia no siempre es padre → hijo: se comprueba todo al final
    for (const { table, pk, rows } of data) {
      let have; try { have = new Set(cols(table).map(c => c.name)); } catch (e) { continue; }
      if (!have.size) continue;
      for (const r of rows) {
        const keys = Object.keys(r).filter(k => k !== '__rowid' && have.has(k));
        const where = pk.map(c => `${c === 'rowid' ? 'rowid' : c} = ?`).join(' AND '), wv = pk.map(c => r[c === 'rowid' ? '__rowid' : c]);
        const upd = keys.filter(k => !pk.includes(k));
        const n = upd.length ? db.prepare(`UPDATE ${table} SET ${upd.map(k => `${k} = ?`).join(', ')} WHERE ${where}`).run(...upd.map(k => r[k]), ...wv).changes
          : db.prepare(`SELECT 1 FROM ${table} WHERE ${where}`).get(...wv) ? 1 : 0;
        if (!n) {
          const ins = pk[0] === 'rowid' ? ['rowid', ...keys] : keys, iv = pk[0] === 'rowid' ? [r.__rowid, ...keys.map(k => r[k])] : keys.map(k => r[k]);
          db.prepare(`INSERT OR IGNORE INTO ${table} (${ins.join(', ')}) VALUES (${ins.map(() => '?').join(', ')})`).run(...iv);
        }
      }
    }
    db.prepare('UPDATE trash SET restored_at = ?, restored_by = ? WHERE id = ?').run(Date.now(), by, id);
  })();
  return t;
}
const list = (limit = 300) => db.prepare('SELECT id, kind, area, label, at, by_user, restored_at, restored_by, href, length(data) size FROM trash WHERE at > ? ORDER BY id DESC LIMIT ?').all(Date.now() - DAYS * 86400e3, limit);
const get = id => db.prepare('SELECT id, kind, area, label, at, by_user, restored_at, href FROM trash WHERE id = ?').get(id) || null;
const pending = () => db.prepare('SELECT COUNT(*) n FROM trash WHERE restored_at IS NULL AND kind = ? AND at > ?').get('borrado', Date.now() - DAYS * 86400e3).n;
// Añade ?undo=<id> a una dirección (el aviso saldrá con el botón «Deshacer»)
const withUndo = (url, id) => { if (!id) return url; const [u, h] = String(url).split('#'); return `${u}${u.includes('?') ? '&' : '?'}undo=${id}${h ? '#' + h : ''}`; };
module.exports = { keep, removeWith, restore, list, get, pending, withUndo, capture, DAYS };
