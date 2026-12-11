'use strict';
// Bases de Star Wars: Unlimited (nombre, planeta, PV, aspecto y si tienen acción épica). Van incluidas en la web
// (src/swubases.json, datos de swu-db.com) y, si la API pública de swu-db.com responde, se actualizan una vez al
// día (y así llegan también las bases nuevas y la ilustración de cada una).
const { setting, setSetting, log } = require('./db');

const API = (process.env.SWUDB_URL || 'https://api.swu-db.com').replace(/\/$/, '');
const UA = { 'User-Agent': 'MoguDeck/1.0 (contador SWU)', Accept: 'application/json' };
const ASP = { vigilance: 'blue', command: 'green', aggression: 'red', cunning: 'yellow' };

// Lee un campo sin importar mayúsculas (la API usa «Name», «HP», «FrontArt»…)
const pick = (o, ...ks) => { for (const k of ks) for (const key of Object.keys(o)) if (key.toLowerCase() === k.toLowerCase() && o[key] != null && o[key] !== '') return o[key]; return null; };
function shape(c) {
  const name = pick(c, 'Name'); if (!name) return null;
  const type = String(pick(c, 'Type') || '');
  if (type && !/base/i.test(type)) return null;
  const aspects = [].concat(pick(c, 'Aspects') || []).map(a => String(a).toLowerCase());
  const text = String(pick(c, 'FrontText', 'Text') || '');
  const hp = Number(pick(c, 'HP', 'Hp'));
  return { name: String(name), sub: pick(c, 'Subtitle') || null, set: pick(c, 'Set') || '', num: String(pick(c, 'Number') || ''), setName: null,
    hp: Number.isFinite(hp) && hp > 0 ? hp : 30, asp: ASP[aspects.find(a => ASP[a])] || null, art: pick(c, 'FrontArt', 'Image') || null,
    epic: /epic action/i.test(text), text: text.slice(0, 300) };
}
const BUNDLED = (() => { try { return require('./swubases.json').bases || []; } catch (e) { return []; } })();
let mem = null, busy = null;
// Junta lo descargado con lo incluido: las incluidas aportan la ilustración recortada y el nombre de la colección
const bkey = b => `${b.name}|${b.sub || ''}`.toLowerCase();
const INC = new Map(BUNDLED.map(b => [bkey(b), b]));
function withBundled(list) {
  const out = new Map();
  for (const b of list) { const i = INC.get(bkey(b)); out.set(bkey(b), i ? { ...b, img: i.img, setName: i.setName || b.setName } : b); }
  for (const b of BUNDLED) if (!out.has(bkey(b))) out.set(bkey(b), b);
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
function stored() { try { return JSON.parse(setting('swu_bases') || 'null'); } catch (e) { return null; } }
async function refresh() {
  const r = await fetch(`${API}/cards/search?q=${encodeURIComponent('type:base')}&format=json`, { headers: UA, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`swu-db ${r.status}`);
  const j = await r.json();
  const list = (Array.isArray(j) ? j : j.data || j.cards || []).map(shape).filter(Boolean);
  // Una por nombre (las reimpresiones repiten base): la de la colección más reciente que traiga ilustración
  const seen = new Map();
  for (const b of list) { const k = `${b.name}|${b.sub || ''}`.toLowerCase(); if (!seen.has(k) || (!seen.get(k).art && b.art)) seen.set(k, b); }
  // Se suman a las incluidas (las de la API mandan: traen la ilustración)
  for (const b of BUNDLED) { const k = `${b.name}|${b.sub || ''}`.toLowerCase(); if (!seen.has(k)) seen.set(k, b); else seen.set(k, { ...b, ...seen.get(k), setName: b.setName }); }
  const out = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  if (out.length <= BUNDLED.length && !list.length) throw new Error('swu-db no ha devuelto bases');
  mem = { at: Date.now(), list: out }; setSetting('swu_bases', JSON.stringify(mem));
  return mem;
}
async function bases() {
  if (!mem) mem = stored();
  if (!mem || Date.now() - mem.at > 86400e3) {
    // Por detrás: mientras, se sirven las incluidas (o lo último que se descargó). Si falla, se reintenta en 6 horas
    if (!busy) busy = refresh().catch(e => { log('warn', `Bases de SWU (swu-db.com): ${e.message}`); mem = { at: Date.now() - 18 * 3600e3, list: (mem && mem.list) || BUNDLED }; return null; }).finally(() => { busy = null; });
  }
  return mem && mem.list && mem.list.length ? withBundled(mem.list) : BUNDLED;
}

// ---------- Líderes ----------
// Solo hace falta saber si su despliegue es una acción épica (una vez por partida) o se puede repetir
// (Admiral Trench, Poe Dameron como piloto, Bail Organa…). Así los líderes que salgan se marcan solos.
function depLine(c) {
  const e = String(pick(c, 'EpicAction') || '').trim(); if (e) return e;
  return String(pick(c, 'FrontText', 'Text') || '').split('\n').find(l => /deploy (this leader|him|her|it)/i.test(l)) || '';
}
function leaderRep(c) {
  const d = depLine(c), f = String(pick(c, 'FrontText', 'Text') || '');
  if (/(^|\n)Action[^:\n]*:\s*Flip this leader/i.test(f)) return true;
  if (d) return !/^\s*Epic Action/i.test(d);
  return /flip this leader/i.test(f);
}
function shapeLeader(c) {
  const name = pick(c, 'Name'); if (!name || !/leader/i.test(String(pick(c, 'Type') || ''))) return null;
  const a = [].concat(pick(c, 'Aspects') || []).map(x => ASP[String(x).toLowerCase()]).filter(Boolean);
  return { name: String(name), sub: pick(c, 'Subtitle') || null, set: pick(c, 'Set') || '', asp: a[0] || null, rep: leaderRep(c) };
}
const BUNDLED_L = (() => { try { return require('./swuleaders.json').leaders || []; } catch (e) { return []; } })();
let memL = null, busyL = null;
function mergeL(list) {
  const out = new Map(BUNDLED_L.map(l => [bkey(l), l]));
  for (const l of list) if (!out.has(bkey(l))) out.set(bkey(l), l); // las conocidas, como vienen incluidas; las nuevas, de la API
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
async function refreshLeaders() {
  const r = await fetch(`${API}/cards/search?q=${encodeURIComponent('type:leader')}&format=json`, { headers: UA, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`swu-db ${r.status}`);
  const j = await r.json();
  const list = (Array.isArray(j) ? j : j.data || j.cards || []).map(shapeLeader).filter(Boolean);
  if (!list.length) throw new Error('swu-db no ha devuelto líderes');
  memL = { at: Date.now(), list }; setSetting('swu_leaders', JSON.stringify(memL));
  return memL;
}
async function leaders() {
  if (!memL) { try { memL = JSON.parse(setting('swu_leaders') || 'null'); } catch (e) { memL = null; } }
  if (!memL || Date.now() - memL.at > 86400e3) {
    if (!busyL) busyL = refreshLeaders().catch(e => { log('warn', `Líderes de SWU (swu-db.com): ${e.message}`); memL = { at: Date.now() - 18 * 3600e3, list: (memL && memL.list) || [] }; return null; }).finally(() => { busyL = null; });
  }
  return mergeL((memL && memL.list) || []);
}
module.exports = { bases, refresh, leaders, _leaderRep: leaderRep };
