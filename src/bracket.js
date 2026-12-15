'use strict';
// Bracket estimado de un mazo de Commander (sistema oficial de brackets 1-5), como hace Archidekt:
// cuenta Game Changers, destrucción masiva de tierras, turnos extra y combos de dos cartas.
// Los datos salen de Commander Spellbook (combos y clasificación de cartas); si no responde, de la base local.
const { log } = require('./db');
const API = (process.env.SPELLBOOK_URL || 'https://backend.commanderspellbook.com').replace(/\/$/, '');

const G = require('./gamechangers');
// Nombres oficiales desde diciembre de 2026 (antes: Exhibition, Core, Upgraded, Optimized y cEDH)
const NAMES = {
  1: ['Exhibition', 'Exhibición'], 2: ['Battlecruiser', 'Battlecruiser'], 3: ['Clash', 'Clash'], 4: ['High-Power', 'Alto nivel'], 5: ['Unlimited', 'Sin límites'],
};
const label = n => (NAMES[n] ? `${n} · ${NAMES[n][0]}` : String(n));

// Destrucción masiva de tierras (lista oficial y cartas de efecto equivalente), por si Spellbook no responde
const MLD = new Set([
  'armageddon', 'ravages of war', 'catastrophe', 'decree of annihilation', 'jokulhaups', 'obliterate', 'ruination', 'wildfire', 'sunder',
  'impending disaster', 'devastation', 'global ruin', 'boom // bust', 'destructive force', 'winter orb', 'static orb', 'rising waters',
  'hokori, dust drinker', 'back to basics', 'blood moon', 'magus of the moon', 'epicenter', 'keldon firebombers', 'thoughts of ruin',
  'tectonic break', 'worldfire', 'contamination', 'infernal darkness', 'acid rain', 'tsunami', 'flashfires', 'choking sands', 'boil',
]);

async function post(body, type) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(`${API}/estimate-bracket`, {
      method: 'POST', signal: ctrl.signal, body,
      headers: { 'Content-Type': type, Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; JupiterTorneos/1.0)' },
    });
    if (!r.ok) throw new Error(`Commander Spellbook respondió ${r.status}`);
    const j = await r.json();
    if (!Array.isArray(j.cards)) throw new Error('Respuesta inesperada de Commander Spellbook');
    return j;
  } catch (e) {
    throw e.name === 'AbortError' ? new Error('Commander Spellbook no responde') : e;
  } finally { clearTimeout(t); }
}
async function spellbook(commanders, main) {
  try {
    return await post(JSON.stringify({ commanders: commanders.map(c => ({ card: c, quantity: 1 })), main: main.map(m => ({ card: m.name, quantity: m.qty })) }), 'application/json');
  } catch (e) {
    // Segundo intento con la lista en texto (el mismo formato que acepta su web)
    const text = ['Commander', ...commanders.map(c => `1 ${c}`), '', 'Deck', ...main.map(m => `${m.qty} ${m.name}`)].join('\n');
    try { return await post(text, 'text/plain'); } catch { throw e; }
  }
}

// lines: [{ name, qty, commander, info: { gc, et, tut } }]
async function estimate(lines) {
  const commanders = lines.filter(l => l.commander).map(l => l.name);
  const main = lines.filter(l => !l.commander);
  const out = { gc: [], mld: [], et: [], combos: [], banned: [], tutors: [], source: null, error: null };
  const addU = (arr, n) => { if (!arr.some(x => x.toLowerCase() === n.toLowerCase())) arr.push(n); };
  // 1) Datos propios (base de Scryfall): Game Changers oficiales, turnos extra y destrucción masiva de tierras
  const known = lines.filter(l => l.info && l.info.gc != null);
  for (const l of lines) {
    const i = l.info || {};
    if (G.isGC(l.name, i.gc)) addU(out.gc, l.name);
    if (i.et) addU(out.et, l.name);
    if (MLD.has(l.name.toLowerCase())) addU(out.mld, l.name);
  }
  if (known.length) out.source = 'scryfall';
  // 2) Commander Spellbook: su clasificación de cartas y los combos de dos cartas
  try {
    const sb = await spellbook(commanders, main);
    out.source = out.source ? 'scryfall+spellbook' : 'spellbook';
    for (const c of sb.cards) {
      const n = c.card && c.card.name;
      if (!n) continue;
      if (G.isGC(n, c.gameChanger)) addU(out.gc, n);
      if (c.massLandDenial) addU(out.mld, n);
      if (c.extraTurn) addU(out.et, n);
      if (c.banned && !G.unbanned(n)) addU(out.banned, n);
    }
    for (const v of sb.combos || []) {
      if (!v.relevant || !(v.definitelyTwoCard || v.arguablyTwoCard)) continue;
      const cards = ((v.combo && v.combo.uses) || []).map(u => u.card && u.card.name).filter(Boolean);
      out.combos.push({ cards, speed: v.speed || 0, definite: !!v.definitelyTwoCard });
    }
  } catch (e) {
    out.error = e.message;
    log('warn', 'Bracket (Commander Spellbook): ' + e.message);
  }
  // Sin ninguna fuente no se puede saber: mejor decirlo que dar un 1-2 falso
  if (!out.source) return { n: null, label: '?', unknown: true, maybeOne: false, reasons: [], ...out };
  for (const l of lines) if (l.info && l.info.tut) out.tutors.push(l.name);

  // Reglas de los brackets (actualización de diciembre de 2026):
  //  1-2 (Exhibition, Battlecruiser): sin Game Changers, sin destrucción masiva de tierras, sin combos de dos cartas, como mucho 1 turno extra.
  //  3 (Clash): hasta 3 Game Changers y ninguno de maná rápido permanente; lo demás, como el 2.
  //  4 (High-Power): hasta 6 Game Changers (3 de maná rápido como mucho), sin destrucción masiva de tierras; combos y turnos extra libres.
  //  5 (Unlimited): sin restricciones (antes eran el 4 y el 5). El 1 depende del tema del mazo: no se deduce solo.
  const reasons = [];
  let n = 2;
  const up = (to, why) => { reasons.push({ to, why }); n = Math.max(n, to); };
  const fast = out.gc.filter(G.isFast), gcs = `${out.gc.length} Game Changer${out.gc.length === 1 ? '' : 's'}`;
  out.fast = fast;
  if (out.gc.length > 6) up(5, `${gcs} (más de 6)`);
  else if (fast.length > 3) up(5, `${fast.length} Game Changers de maná rápido (más de 3): ${fast.join(', ')}`);
  else if (out.gc.length > 3) up(4, `${gcs} (más de 3)`);
  else if (fast.length) up(4, `maná rápido Game Changer (${fast.join(', ')}): no vale en el 3`);
  else if (out.gc.length) up(3, gcs);
  if (out.mld.length) up(5, `destrucción masiva de tierras (${out.mld.join(', ')})`);
  if (out.combos.length) up(4, `combo${out.combos.length > 1 ? 's' : ''} de dos cartas: ${out.combos.map(c => c.cards.join(' + ')).join('; ')}`);
  if (out.et.length >= 3) up(4, `${out.et.length} cartas de turnos extra (más de un turno extra)`);
  else if (out.et.length === 2) reasons.push({ info: true, to: n, why: `2 cartas de turnos extra: si la idea es jugar más de un turno extra por partida, es bracket 4` });
  if (out.banned.length) reasons.push({ info: true, to: n, why: `cartas prohibidas en Commander: ${out.banned.join(', ')}` });
  if (!out.source.includes('spellbook')) reasons.push({ info: true, to: n, why: 'sin datos de combos (Commander Spellbook no ha respondido): el bracket podría ser mayor' });
  return { n, label: label(n), maybeOne: n === 2, reasons, ...out };
}

module.exports = { estimate, label, NAMES };
