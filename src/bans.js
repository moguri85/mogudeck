// Baneos de los torneos de Commander, además de la lista oficial de Commander (esa ya la comprueba el análisis del mazo).
// Dos listas: cartas (no pueden ir en el mazo) y comandantes (no pueden ser el comandante, pero sí ir entre las 99).
// · Lista de la tienda (genérica): se edita en un solo sitio y vale para todos los torneos.
// · Cada torneo puede usarla o no, banear alguna carta o comandante más, permitir alguno de la lista de la tienda
//   y prohibir las cartas de victoria o derrota alternativa («you win the game»…).
const { db, setting, setSetting, addColumn } = require('./db');

addColumn('cmd_events', 'bans', 'TEXT'); // JSON { generic, add, addCmd: [{name, why}], allow, allowCmd: [name], alt }

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .split(/\s*\/\/?\s*/)[0].replace(/\s+/g, ' ').trim(); // una carta de dos caras cuenta por su primera cara

// «Nombre de la carta — motivo» (el motivo es opcional; también vale «:» o «#»), una por línea
function parse(text) {
  const out = [], seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/^\s*(\d+x?\s+)/i, '').trim(); // por si pegan «1 Sol Ring»
    if (!line) continue;
    const m = line.match(/^(.+?)\s+(?:[—–-]|:|#)\s+(.+)$/) || line.match(/^(.+?)\s*#\s*(.*)$/);
    const name = (m ? m[1] : line).trim().slice(0, 140), why = m ? m[2].trim().slice(0, 200) : '';
    const k = norm(name);
    if (!k || seen.has(k)) continue;
    seen.add(k); out.push(why ? { name, why } : { name });
  }
  return out;
}
const toText = list => (list || []).map(c => (c.why ? `${c.name} — ${c.why}` : c.name)).join('\n');

function generic() {
  let g = null;
  try { g = JSON.parse(setting('cmd_bans') || 'null'); } catch (e) { g = null; }
  return { cards: (g && g.cards) || [], commanders: (g && g.commanders) || [], note: (g && g.note) || '', at: (g && g.at) || null, by: (g && g.by) || null, active: !g || g.active !== false };
}
// Interruptor general: si está apagada, la lista de la tienda no cuenta en ningún torneo (se conserva para volver a encenderla)
function setActive(on, by) {
  let g = null;
  try { g = JSON.parse(setting('cmd_bans') || 'null'); } catch (e) { g = null; }
  g = { cards: [], commanders: [], note: '', ...(g || {}), active: !!on, at: new Date().toISOString(), by: by || null };
  setSetting('cmd_bans', JSON.stringify(g));
  return g;
}
function saveGeneric(text, cmdText, note, by) {
  const g = { cards: parse(text), commanders: parse(cmdText), note: String(note || '').trim().slice(0, 1000), active: generic().active, at: new Date().toISOString(), by: by || null };
  setSetting('cmd_bans', JSON.stringify(g));
  return g;
}

// Lo de un torneo (por defecto: usa la lista de la tienda; la victoria alternativa solo se prohíbe en el reglamento Budget · 1D6)
function of(ev) {
  let b = null;
  try { b = ev && ev.bans ? JSON.parse(ev.bans) : null; } catch (e) { b = null; }
  const d6 = !!ev && ev.ruleset === 'd6' && ev.format !== '2hg';
  return { generic: b ? b.generic !== false : true, add: (b && b.add) || [], addCmd: (b && b.addCmd) || [], allow: (b && b.allow) || [], allowCmd: (b && b.allowCmd) || [], alt: b && b.alt != null ? !!b.alt : d6 };
}
function fromBody(b) {
  return { generic: !!b.ban_generic, add: parse(b.ban_add), addCmd: parse(b.ban_add_cmd), allow: parse(b.ban_allow).map(c => c.name), allowCmd: parse(b.ban_allow_cmd).map(c => c.name), alt: !!b.ban_alt };
}
function save(eventId, b) {
  db.prepare('UPDATE cmd_events SET bans = ? WHERE id = ?').run(JSON.stringify(fromBody(b)), eventId);
}

// Listas que valen en el torneo: cartas y comandantes [{ name, why, from: 'tienda' | 'torneo' }] y si se prohíbe la victoria alternativa
function merge(shop, allowList, own) {
  const allow = new Set(allowList.map(norm)), out = [], seen = new Set();
  for (const c of shop) { const k = norm(c.name); if (!allow.has(k) && !seen.has(k)) { seen.add(k); out.push({ ...c, from: 'tienda' }); } }
  for (const c of own) { const k = norm(c.name); if (!seen.has(k)) { seen.add(k); out.push({ ...c, from: 'torneo' }); } }
  return out;
}
function effective(ev) {
  const b = of(ev), shop = generic(), use = b.generic && shop.active, g = use ? shop : { cards: [], commanders: [] };
  return { cards: merge(g.cards, b.allow, b.add), commanders: merge(g.commanders, b.allowCmd, b.addCmd), alt: b.alt, generic: use };
}

// Del mazo: cartas baneadas (en cualquier sitio) y comandantes baneados (solo si son el comandante)
function check(ev, names, commanders) {
  const eff = effective(ev), hits = (list, ns) => {
    const set = new Set(list.map(c => norm(c.name))), out = [], seen = new Set();
    for (const n of ns || []) { const k = norm(n); if (set.has(k) && !seen.has(k)) { seen.add(k); out.push(n); } }
    return out;
  };
  return { cards: hits(eff.cards, names), commanders: hits(eff.commanders, commanders) };
}

module.exports = { norm, parse, toText, generic, saveGeneric, setActive, of, fromBody, save, effective, check };
