'use strict';
// Inscripción, premios y sorteo de cada torneo de Commander, en un solo sitio. De aquí salen el bloque público
// «Inscripción y premios» y la configuración del sorteo de sobres (vales de Piedad acumulativa) al crearlo.
const { db, addColumn, settings, setSetting } = require('./db');
addColumn('cmd_events', 'rewards', 'TEXT');

const DEF = { part_prize: '', part_vales: 1, win_vales: 1, raffle: 1, pity: 1, packs_per: 2, raffle_prize: 'sobre de expansión pasada', extra: '', pity_one: 0 };
const n = (v, lo, hi, d) => { const x = Math.round(Number(v)); return Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d; };
const parse = s => { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } };
const defaults = () => ({ ...DEF, ...parse(settings().rewards_default) });
// Lo de un torneo (los que aún no tienen nada guardado usan los predeterminados)
const of = ev => (ev && ev.rewards ? { ...DEF, ...parse(ev.rewards) } : defaults());
function fromBody(b) {
  return { part_prize: String(b.rw_part_prize || '').trim().slice(0, 160), part_vales: n(b.rw_part_vales, 0, 20, 1), win_vales: n(b.rw_win_vales, 0, 20, 1),
    raffle: b.rw_raffle ? 1 : 0, pity: b.rw_pity ? 1 : 0, pity_one: b.rw_pity_one ? 1 : 0, packs_per: n(b.rw_packs_per, 1, 20, 2), raffle_prize: String(b.rw_raffle_prize || '').trim().slice(0, 80) || 'sobre',
    extra: String(b.rw_extra || '').trim().slice(0, 1000) };
}
function save(id, b) {
  if (b.rw_form === undefined) return; // formulario sin esta sección
  const rw = fromBody(b);
  db.prepare('UPDATE cmd_events SET rewards = ? WHERE id = ?').run(JSON.stringify(rw), id);
  if (b.rw_default) setSetting('rewards_default', JSON.stringify(rw));
}
const plural = (x, a, b) => `${x} ${x === 1 ? a : b}`;
// Líneas para la página pública
function lines(ev) {
  const rw = ev.rewards ? of(ev) : { ...DEF, part_prize: '', raffle: 0, extra: '' }, two = ev.format === '2hg', out = []; // sin configurar: solo la inscripción
  if (ev.price_cents != null) out.push({ k: 'Inscripción', v: ev.price_cents ? `${(ev.price_cents / 100).toLocaleString('es-ES', { minimumFractionDigits: ev.price_cents % 100 ? 2 : 0 })} € por jugador` : 'Gratis' });
  const vale = x => plural(x, 'vale de Piedad Acumulativa', 'vales de Piedad Acumulativa');
  const part = [rw.part_prize, rw.raffle && rw.part_vales && !rw.pity ? vale(rw.part_vales) : ''].filter(Boolean).join(' + '); // con Piedad acumulativa, jugar no da tickets de más
  if (part) out.push({ k: 'Premio por participar', v: `${part}${rw.part_prize ? ' por jugador' : ''}` });
  if (rw.raffle && rw.win_vales && rw.pity && rw.pity_one && !two) out.push({ k: 'Por victoria', v: `${plural(rw.win_vales, 'ticket extra', 'tickets extra')} para el sorteo por cada partida ganada` });
  else if (rw.raffle && rw.win_vales) out.push({ k: 'Por victoria', v: two ? `cada victoria de pareja da ${vale(rw.win_vales)} a cada miembro de la pareja` : `${vale(rw.win_vales)} por cada mesa ganada` });
  if (rw.raffle) out.push({ k: 'Sorteo', v: `1 ${rw.raffle_prize} por cada ${plural(rw.packs_per, 'persona inscrita', 'personas inscritas')}, al acabar el torneo` });
  if (rw.raffle && rw.pity && rw.pity_one) out.push({ k: 'Piedad Acumulativa', v: 'en cada sorteo partes con 1 participación más los tickets de tus victorias y los vales que traigas. Si no te toca sobre, acumulas 1 vale para el próximo torneo (2 participaciones en el siguiente, 3 en el tercero…). Si te toca, tus vales se canjean y vuelves a 1.' });
  else if (rw.raffle && rw.pity) out.push({ k: 'Piedad Acumulativa', v: 'en cada sorteo partes con 1 participación más tus vales. Si no te toca, tus vales pasan al sorteo del próximo torneo (si no vienes, no se gastan). Si te toca, pierdes los vales y vuelves a 1.' });
  return { lines: out, extra: rw.extra };
}
// Configuración del sorteo a partir del torneo (la usa raffle.create)
function raffleCfg(ev) {
  const rw = of(ev);
  return { packs_per: rw.packs_per, prize: rw.raffle_prize, pity: rw.pity ? (rw.pity_one ? 2 : 1) : 0, base: 1,
    rules: { part: { on: rw.part_vales > 0 && !rw.pity, n: rw.part_vales || 1 }, win: { on: rw.win_vales > 0, n: rw.win_vales || 1 }, kill: { on: false, n: 1 }, full: { on: false, n: 1 }, top: { on: false, n: 1 }, place: { on: false, n: 0, vals: [3, 2, 1, 0] } } };
}
module.exports = { DEF, of, defaults, save, lines, raffleCfg };
