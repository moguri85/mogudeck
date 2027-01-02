'use strict';
const express = require('express');
const { db } = require('../db');
const C = require('../commander');
const L = require('../life');
const melee = require('../melee');
const notify = require('../notify');
const deckvalue = require('../deckvalue');
const people = require('../people');
const I = require('../identity');
const { setting, setSetting, log, feature } = require('../db');
const { html, raw, json, fmtDate, money, toCents, adminPage, absUrl, head } = require('../views/html');

const r = express.Router();
const send = (res, page) => res.send(String(page));
const T = require('../trash');
const back = (res, url, msg, err = false) => { const [u, h] = String(url).split('#'); res.redirect(u + (u.includes('?') ? '&' : '?') + (err ? 'err=' : 'ok=') + encodeURIComponent(msg) + (h ? '#' + h : '')); };

function loadEv(req, res) {
  const ev = C.getEvent(Number(req.params.id));
  if (!ev) { res.status(404).send('Evento no encontrado'); return null; }
  return ev;
}
const base = ev => `/admin/commander/${ev.id}`;
// Fechas de SQLite (UTC) a hora local
const localAt = at => (at ? new Date(String(at).replace(' ', 'T') + 'Z').toLocaleString('es-ES', { timeZone: require('../config').tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

// ---------- Avisos ----------
// Aviso privado por Telegram a cada jugador apuntado: su mesa, su turno y sus rivales
async function personalRound(req, ev) {
  const tg = require('../tgbot');
  if (!tg.enabled()) return;
  const last = C.currentRound(ev.id);
  if (!last) return;
  const tag = `${last.kind}:${last.number}:${last.id}`;
  if (ev.tg_round === tag) return;
  db.prepare('UPDATE cmd_events SET tg_round = ? WHERE id = ?').run(tag, ev.id);
  const idx = people.nameIndex();
  const url = absUrl(req, '/commander/' + ev.id);
  const title = last.kind === 'final' ? 'Mesa final' : `Ronda ${last.number}`;
  const msgs = new Map();
  for (const pod of C.podsOfRound(last.id)) {
    for (const x of pod.players) {
      const raw = db.prepare('SELECT * FROM cmd_players WHERE id = ?').get(x.id);
      const turn = x.seat === 1 ? 'empiezas tú' : `juegas ${x.seat}º`;
      const others = pod.players.filter(o => o.id !== x.id).map(o => `${o.seat}º ${C.pubName(o)}`).join(', ');
      msgs.set(people.cmdKey(raw, idx), `🃏 ${ev.name} — ${title}
Mesa ${pod.table_number} · ${turn}
Con: ${others}
${url}`);
    }
  }
  await tg.notifyPeople(msgs);
}

const { notifyPromoted } = require('../waitnotify');
async function notifyRound(req, ev) {
  try { await personalRound(req, ev); } catch (e) { log('warn', 'Avisos personales: ' + e.message); }
  try { require('../push').roundPaired(ev.id); } catch (e) { log('warn', 'Avisos al móvil: ' + e.message); }
  if (!notify.enabled() || setting('notify_rounds') !== '1' || !ev.public) return;
  const last = C.currentRound(ev.id);
  if (!last) return;
  const pods = C.podsOfRound(last.id);
  const title = last.kind === 'final' ? 'Mesa final' : `Ronda ${last.number}`;
  const lines = pods.map(p => `Mesa ${p.table_number} (${p.size}) · ${p.players.map(x => `${x.seat}º ${C.pubName(x)}`).join(' · ')}`);
  await notify.send(`🃏 **${ev.name} — ${title}**\n${lines.join('\n')}\n\nBusca tu mesa: ${absUrl(req, '/commander/' + ev.id)}`);
  db.prepare('UPDATE cmd_events SET notified_round = ? WHERE id = ?').run(last.number, ev.id);
}
async function notifyFinal(req, ev) {
  if (!notify.enabled() || setting('notify_final') !== '1' || !ev.public) return;
  const st = C.standings(ev.id).slice(0, 8);
  const medals = ['🥇', '🥈', '🥉'];
  await notify.send(`🏆 **Resultados — ${ev.name}**\n${st.map((p, i) => `${medals[i] || `${p.rank}.`} ${C.pubName(p)} (${p.points} pts)`).join('\n')}\n\n${absUrl(req, '/commander/' + ev.id)}`);
}

// ---------- Inscripción, premios y sorteo (todo junto) ----------
function rewardsFields(ev) {
  const rw = require('../rewards').of(ev);
  return html`<fieldset class="full rwset"><legend>Inscripción, premios y sorteo</legend><input type="hidden" name="rw_form" value="1">
    <label>Inscripción (€ por jugador)<input name="price" value="${ev.price_cents != null ? (ev.price_cents / 100).toFixed(2) : ''}" inputmode="decimal" placeholder="Vacío: no se cobra"></label>
    <label>Premio por participar (lo que se lleva cada uno)<input name="rw_part_prize" value="${rw.part_prize}" maxlength="160" placeholder="p. ej. 1 sobre de la expansión que elijas (máx. 7 €)"></label>
    <label class="check-inline full"><input type="checkbox" name="rw_raffle" value="1" ${rw.raffle ? 'checked' : ''}> <span><b>Sorteo de sobres al acabar</b> (con vales que se ganan jugando)</span></label>
    <label class="rw-partv">Vales por participar <small>(sin Piedad Acumulativa; con ella, cada uno parte con 1 y solo suman las victorias)</small><input type="number" name="rw_part_vales" min="0" max="20" value="${rw.part_vales}"></label>
    <label><span>Vales por cada victoria<span class="hg-only"> (a cada uno de la pareja)</span></span><input type="number" name="rw_win_vales" min="0" max="20" value="${rw.win_vales}"></label>
    <label>Sobres del sorteo: 1 por cada…<select name="rw_packs_per">${[1, 2, 3, 4, 5, 6, 8, 10].map(x => html`<option value="${x}" ${rw.packs_per === x ? 'selected' : ''}>${x === 1 ? '1 persona inscrita' : `${x} personas inscritas`}</option>`)}</select></label>
    <label>Qué se sortea<input name="rw_raffle_prize" value="${rw.raffle_prize}" maxlength="80" placeholder="sobre de expansión pasada"></label>
    <label class="check-inline full"><input type="checkbox" name="rw_pity" value="1" ${rw.pity ? 'checked' : ''}> <span><b>Piedad Acumulativa</b>: todos parten con 1 participación más sus vales; si no les toca, los vales pasan al siguiente torneo (si no vienen, no se gastan); si les toca, los pierden y vuelven a 1.</span></label>
    <label class="check-inline full"><input type="checkbox" name="rw_pity_one" value="1" ${rw.pity_one ? 'checked' : ''}> <span>…de <b>1 vale por torneo</b> (Budget · 1D6): los tickets por victoria solo valen para ese sorteo; quien no se lleva sobre guarda 1 vale más para el siguiente.</span></label>
    <label class="full">Otros premios o notas (opcional)<textarea name="rw_extra" rows="2" maxlength="1000" placeholder="p. ej. Premio a la pareja ganadora: 2 sobres cada uno">${rw.extra}</textarea></label>
    <label class="check-inline full"><input type="checkbox" name="rw_default" value="1"> Usar esto en los torneos nuevos</label>
    <small class="muted full">Sale en la página pública como «Inscripción y premios». El sorteo se crea con esto desde el panel del torneo (Sorteo de sobres).</small></fieldset>`;
}

// ---------- Formulario de evento ----------
function eventForm(ev, action) {
  const sel = (v, opts) => opts.map(([k, l]) => html`<option value="${k}" ${String(k) === String(v) ? 'selected' : ''}>${l}</option>`);
  const dt = ev.start_date ? new Date(ev.start_date) : null;
  const local = dt ? new Date(dt.getTime() - dt.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  const fmt = ev.format === '2hg' ? '2hg' : 'ffa', rs = ev.ruleset === 'd6' ? 'd6' : 'jupiter';
  return html`<form method="post" action="${action}" class="grid2 cmdform" data-fmt="${fmt}" data-rs="${rs}" data-new="${ev.id ? '' : '1'}">
    <fieldset class="full fmtpick"><legend>Modalidad</legend>
      <label class="fmtopt"><input type="radio" name="format" value="ffa" ${fmt === 'ffa' ? 'checked' : ''}><span><b>Todos contra todos</b><small>Mesas de 4 y 3, cada uno por su cuenta.</small></span></label>
      <label class="fmtopt"><input type="radio" name="format" value="2hg" ${fmt === '2hg' ? 'checked' : ''}><span><b>Gigante de Dos Cabezas</b><small>Por parejas: dos parejas por mesa, 60 vidas y veneno compartidos, 31 de daño de comandante a la pareja, turnos por pareja. La pareja lleva mazos distintos.</small></span></label>
      ${ev.id && C.rounds(ev.id).length ? html`<small class="warn full">El torneo ya tiene rondas: cambiar la modalidad ahora puede descuadrar la clasificación.</small>` : ''}
    </fieldset>
    ${banFields(ev)}
    <fieldset class="full fmtpick ffa-only"><legend>Reglamento de mesa</legend>
      <label class="fmtopt"><input type="radio" name="ruleset" value="jupiter" ${rs === 'jupiter' ? 'checked' : ''}><span><b>Júpiter</b><small>El de siempre: al acabar el tiempo se termina la vuelta y muerte súbita; combos limitados hasta un turno.</small></span></label>
      <label class="fmtopt"><input type="radio" name="ruleset" value="d6" ${rs === 'd6' ? 'checked' : ''}><span><b>Budget · desempate 1D6</b><small>Al empezar el torneo se tira 1D6 y ese criterio decide los puestos cuando alguien elimina a varios a la vez o se acaba el tiempo (tras el turno en curso) con varios vivos. Si siguen empatados, otro dado solo entre ellos. Combos de 1 sola iteración, sin victorias ni derrotas alternativas, Piedad de 1 vale por torneo.</small></span></label>
      <small class="muted full rs-d6">Al elegirlo en un torneo nuevo se rellenan los valores de sus bases (70 €, 3 rondas de 60 minutos, 7 € de inscripción, 1 sobre por jugador y 1 por cada 2 en el sorteo): revísalos antes de guardar.</small>
    </fieldset>
    <label>Nombre<input name="name" value="${ev.name || ''}" required placeholder="Commander de los viernes"></label>
    <label>Fecha y hora<input type="datetime-local" name="start_date" value="${local}"></label>
    <label>Torneo de Melee para inscripciones (ID, opcional)<input name="melee_tournament_id" value="${ev.melee_tournament_id || ''}" inputmode="numeric" placeholder="p. ej. 496459"></label>
    <label>Presupuesto máximo del mazo (€, opcional)<input name="budget" value="${ev.budget_cents != null ? (ev.budget_cents / 100).toFixed(0) : ''}" inputmode="decimal" placeholder="p. ej. 150"></label>
    <div class="full budgetrules"><b>Reglas del presupuesto</b> <small class="muted">(precio de la versión más barata de cada carta en Cardmarket)</small>
      <span class="small muted">Las tierras básicas no cuentan nunca (en cualquier idioma).</span>
      <label class="check-inline"><input type="checkbox" name="budget_ex_commander" value="1" ${ev.budget_ex_commander ? 'checked' : ''}> No cuenta el comandante</label>
      <label class="check-inline"><input type="checkbox" name="budget_lock" value="1" ${ev.budget_lock ?? 1 ? 'checked' : ''}> El mazo queda cerrado al empezar el torneo</label></div>
    ${(() => { const BK = require('../bracket'), rr = BK.rulesOf(ev), N = BK.names(rr); return html`
    <label>Bracket máximo<select name="bracket_max">${sel(ev.bracket_max || '', [['', 'Sin límite'], ['2', `1-2 · ${N[1][0]} / ${N[2][0]}`], ['3', `3 · ${N[3][0]}`], ['4', `4 · ${N[4][0]}`]])}</select>
      <small class="muted">Se estima al validar cada mazo (Game Changers, destrucción masiva de tierras, turnos extra y combos de dos cartas).</small></label>
    <label>Reglas de brackets<select name="bracket_rules">${sel(ev.bracket_rules || '', [['', `Las de la tienda (ahora: ${BK.defaultRules() === 'old' ? 'antiguos' : 'nuevos'})`], ['new', BK.RULES.new], ['old', BK.RULES.old]])}</select>
      <small class="muted">Los nombres cambian: el 3 es Upgraded en los antiguos y Clash en los nuevos; el 4 nuevo (High-Power) es más estricto que el 4 antiguo (Optimized).</small></label>`; })()}
    <label class="check-inline"><input type="checkbox" name="legal_check" value="1" ${ev.legal_check ? 'checked' : ''}> Exigir mazo legal: 100 cartas, una copia de cada, sin prohibidas y dentro de los colores del comandante</label>
    <label>Rondas previstas (se pueden jugar menos; nunca más de las que da el suizo)<input type="number" name="rounds_planned" min="1" max="6" value="${ev.rounds_planned || 4}"></label>
    <label>Minutos por ronda<input type="number" name="round_minutes" min="10" max="240" value="${ev.round_minutes || 75}"></label>
    <fieldset class="full hg-only"><legend>Puntos en Dos Cabezas</legend>
      <label>Pareja que gana (cada jugador)<input type="number" name="pts_2hg_win" min="0" max="20" value="${ev.pts_2hg_win ?? 3}"></label>
      <small class="muted">La que pierde suma lo de «Perder» (${ev.pts_loss ?? 0}). Con número impar de parejas, una descansa y gana la ronda.</small></fieldset>
    <fieldset class="full scoring ffa-only" data-scoring>
      <legend>Puntos</legend>
      <label>Patrón<select name="scoring_preset" data-preset>
        <option value="">— Elige un patrón para rellenar —</option>
        <option value="places|3,2,1,0">Por puestos 3-2-1-0</option>
        <option value="places|4,3,2,1">Por puestos 4-3-2-1</option>
        <option value="places|5,3,1,0">Por puestos 5-3-1-0</option>
        <option value="size|4|3|0">Solo el ganador: 4 en mesa de 4, 3 en mesa de 3</option>
        <option value="size|3|3|0">Solo el ganador: 3 puntos siempre</option></select></label>
      <label>Cómo se puntúa<select name="scoring" data-mode>${sel(ev.scoring || (ev.id ? 'size' : 'places'), [['places', 'Por puestos (1º, 2º, 3º, 4º)'], ['size', 'Solo cuenta el ganador']])}</select></label>
      <div class="sc-size">
        <label>Ganar en mesa de 4<input type="number" name="pts_win4" min="0" max="20" value="${ev.pts_win4 ?? 4}"></label>
        <label>Ganar en mesa de 3<input type="number" name="pts_win3" min="0" max="20" value="${ev.pts_win3 ?? 3}"></label>
        <label>Perder<input type="number" name="pts_loss" min="0" max="20" value="${ev.pts_loss ?? 0}"></label></div>
      <div class="sc-places"><label>Puntos por puesto (1º, 2º, 3º, 4º)<input name="pts_places" value="${ev.pts_places || '3,2,1,0'}" placeholder="3,2,1,0" pattern="[0-9 ,;]+"></label>
        <small class="muted">En una mesa de 3 se usan los tres primeros valores.</small></div>
      <small class="muted full">No hay empates en las mesas: si una partida no acaba, el puesto se decide por desempate (o con un dado).</small>
      <small class="muted full">Cambiar los puntos con rondas ya jugadas recalcula la clasificación (no rehace emparejamientos).</small>
    </fieldset>
    <label class="ffa-only">Mesas de 3<select name="three_pods">${sel(ev.three_pods || 'bottom', [['bottom', 'Al final de la clasificación'], ['top', 'Arriba de la clasificación']])}</select></label>
    <label class="check-inline"><input type="checkbox" name="final_top4" value="1" ${ev.final_top4 ? 'checked' : ''}> Opcional: mesa final al acabar el suizo (Top 4; en Dos Cabezas, las 2 primeras parejas)</label>
    <fieldset class="full signupset"><legend>Inscripciones</legend>
      <label class="check-inline"><input type="checkbox" name="self_signup" value="1" ${ev.self_signup ? 'checked' : ''}> Los jugadores se pueden apuntar desde la web con su cuenta</label>
      <label>Plazas (opcional)<input type="number" name="max_players" min="3" max="500" value="${ev.max_players || ''}" placeholder="Sin límite"></label>
      <small class="muted full">Si se llenan las plazas, los siguientes quedan en lista de espera y suben solos cuando alguien se borra. Con precio, quedan «sin pagar» hasta que lo marques en la tienda.</small>
    </fieldset>
    ${rewardsFields(ev)}
    <label class="check-inline"><input type="checkbox" name="public" value="1" ${ev.public ?? 1 ? 'checked' : ''}> Visible en la web pública y la TV</label>
    <label class="check-inline"><input type="checkbox" name="self_report" value="1" ${ev.self_report ?? 1 ? 'checked' : ''}> Los jugadores pueden reportar el resultado desde el móvil (la tienda lo confirma)</label>
    <p class="full small muted hg-only">Emparejamientos en Dos Cabezas: ronda 1 al azar entre parejas; después, por puntos y sin repetir pareja rival. Con número impar, descansa la que va peor sin descanso todavía.</p>
    <fieldset class="full ffa-only"><legend>Emparejamientos</legend>
      <label class="check-inline"><input type="checkbox" name="avoid_regulars" value="1" ${ev.avoid_regulars ?? 1 ? 'checked' : ''}> Ronda 1: evitar juntar a los que ya coincidieron en torneos anteriores</label>
      <label class="check-inline"><input type="checkbox" name="balance_bracket" value="1" ${ev.balance_bracket ?? 1 ? 'checked' : ''}> Ronda 1: equilibrar las mesas por bracket del mazo (con los mazos analizados). Las demás rondas son suizo puro</label>
    </fieldset>
    <fieldset class="full"><legend>Contador de vidas</legend>
      <p class="small muted ffa-only">Los jugadores abren el contador desde su mesa en el móvil: llevan vidas, daño de comandante y veneno, y al eliminar a alguien anotan quién lo ha hecho. Al quedar uno, envía el resultado con los puestos.</p>
      <p class="small muted hg-only">Los jugadores abren el contador desde su mesa en el móvil. Cada pareja lleva sus vidas juntas y el turno es de la pareja. Al quedar una pareja en pie, envía qué pareja ha ganado (gana o pierde, no hay más puestos).</p>
      <p class="small muted hg-only">En Dos Cabezas: 60 vidas por pareja, veneno compartido (60 elimina) y 31 de daño de comandante de un mismo comandante (compartido por la pareja) la elimina.</p>
      <label class="ffa-only">Vidas iniciales<select name="life_start">${[40, 30, 25, 20].map(n => html`<option value="${n}" ${(ev.life_start || 40) === n ? 'selected' : ''}>${n}</option>`)}</select></label>
      <label class="check-inline"><input type="checkbox" name="life_auto" value="1" ${ev.life_auto ? 'checked' : ''}> Los resultados del contador se anotan solos, sin confirmarlos la tienda</label>
      <label>Al acabar el tiempo de ronda<select name="time_mode"><option value="lap" ${(ev.time_mode || 'lap') === 'lap' ? 'selected' : ''}>Se termina la vuelta y muerte súbita</option><option value="extra" ${ev.time_mode === 'extra' ? 'selected' : ''}>Turnos extra</option><option value="d6" ${ev.time_mode === 'd6' ? 'selected' : ''}>Se termina el turno en curso y desempate 1D6</option></select></label>
      <label>Turnos extra (si se eligen)<select name="extra_turns">${[[5, '5 turnos'], [3, '3 turnos'], [4, '4 turnos'], [6, '6 turnos'], [0, 'No contar']].map(([n, t]) => html`<option value="${n}" ${(ev.extra_turns ?? 5) === n ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label>Avisar de un turno largo<select name="turn_warn">${[[5, 'A los 5 minutos'], [3, 'A los 3 minutos'], [4, 'A los 4 minutos'], [6, 'A los 6 minutos'], [8, 'A los 8 minutos'], [10, 'A los 10 minutos'], [0, 'No avisar']].map(([n, t]) => html`<option value="${n}" ${(ev.turn_warn ?? 5) === n ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label>Qué combos se limitan (lo que verán en el contador)<input name="combo_label" maxlength="60" value="${ev.combo_label || 'Combos de 3 o más cartas'}"></label>
      <label>Permitidos desde el turno<select name="combo_lap">${[[5, 'Turno 5'], [3, 'Turno 3'], [4, 'Turno 4'], [6, 'Turno 6'], [7, 'Turno 7'], [8, 'Turno 8'], [0, 'Sin límite']].map(([n, t]) => html`<option value="${n}" ${(ev.combo_lap ?? 5) === n ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label class="hg-only">…de la pareja<select name="combo_seat_2hg">${[[2, '2ª pareja en jugar'], [1, '1ª pareja en jugar']].map(([n, t]) => html`<option value="${n}" ${(ev.format === '2hg' ? ev.combo_seat || 2 : 2) === n ? 'selected' : ''}>${t}</option>`)}</select></label>
      <label class="ffa-only">…del jugador<select name="combo_seat">${[[3, '3º en jugar'], [1, '1º en jugar'], [2, '2º en jugar'], [4, '4º en jugar']].map(([n, t]) => html`<option value="${n}" ${(ev.combo_seat || (ev.id ? 1 : 3)) === n ? 'selected' : ''}>${t}</option>`)}</select></label>
      <small class="muted full hg-only">Ejemplo: turno 5 de la 2ª pareja. En la vuelta 5, la pareja que empezó aún no puede y la segunda ya sí; desde la vuelta 6, las dos.</small>
      <small class="muted full ffa-only">Ejemplo: turno 5 del 3º jugador. En la vuelta 5, el 1º y el 2º aún no pueden y el 3º y el 4º ya sí; desde la vuelta 6, todos.</small>
    </fieldset>
    <label class="full">Información para la página pública (reglas, horario…)<textarea name="info" rows="6" class="rich">${ev.info || ''}</textarea></label>
    ${ev.id ? require('../views/html').calTextButton(`c:${ev.id}`) : ''}
    <div class="full"><button class="btn">Guardar</button></div></form>
    <script>(function(){var fm=document.currentScript.previousElementSibling;fm.querySelectorAll('[name=format]').forEach(function(r){r.onchange=function(){fm.dataset.fmt=r.value}});
      // Reglamento Budget · 1D6: en un torneo nuevo rellena lo de sus bases (se puede cambiar antes de guardar)
      function set(n,v){var e=fm.querySelector('[name='+n+']');if(!e)return;if(e.type==='checkbox')e.checked=!!v;else e.value=v;if(e.dispatchEvent)e.dispatchEvent(new Event('change',{bubbles:true}))}
      fm.querySelectorAll('[name=ruleset]').forEach(function(r){r.onchange=function(){fm.dataset.rs=r.value;
        var d6=r.value==='d6';set('time_mode',d6?'d6':'lap');set('combo_lap',d6?'0':'5');set('combo_label',d6?'Combos: 1 sola iteración':'Combos de 3 o más cartas');
        if(!fm.dataset.new)return;
        if(d6){set('budget','70');set('legal_check',1);set('rounds_planned','3');set('round_minutes','60');set('price','7');set('scoring','places');
          set('rw_part_prize','1 sobre de la expansión disponible que elijas (máx. 7 €)');set('rw_part_vales','0');set('rw_win_vales','1');set('rw_packs_per','2');set('rw_raffle',1);set('rw_pity',1);set('rw_pity_one',1);
          var n=fm.querySelector('[name=name]');if(n&&!n.value)n.value='Commander Budget 70 €'}
        else set('rw_pity_one',0)}})})();</script>
    <script>(function(){var f=document.currentScript.previousElementSibling.previousElementSibling.querySelector('[data-scoring]');if(!f)return;
      var mode=f.querySelector('[data-mode]');function show(){f.dataset.mode=mode.value}mode.onchange=show;show();
      f.querySelector('[data-preset]').onchange=function(){var v=this.value.split('|');if(!v[0])return;mode.value=v[0];
        if(v[0]==='size'){f.querySelector('[name=pts_win4]').value=v[1];f.querySelector('[name=pts_win3]').value=v[2];f.querySelector('[name=pts_loss]').value=v[3]}
        else{f.querySelector('[name=pts_places]').value=v[1]}show()}})();</script>`;
}
function eventParams(b) {
  const d = b.start_date ? new Date(b.start_date) : null;
  return [String(b.name || 'Commander').slice(0, 120), d && !isNaN(d) ? d.toISOString() : null, Number(b.melee_tournament_id) || null,
    Math.min(Math.max(Number(b.rounds_planned) || 4, 1), 15), Math.min(Math.max(Number(b.round_minutes) || 75, 10), 240),
    ptsN(b.draw_points, 1), b.three_pods === 'top' ? 'top' : 'bottom', 'points',
    b.final_top4 ? 1 : 0, toCents(b.price), b.public ? 1 : 0, String(b.info || '').slice(0, 4000) || null, b.self_report ? 1 : 0, toCents(b.budget),
    1, b.budget_ex_commander ? 1 : 0, b.budget_lock ? 1 : 0,
    b.scoring === 'places' ? 'places' : 'size', ptsN(b.pts_win4, 4), ptsN(b.pts_win3, 3), ptsN(b.pts_loss, 0),
    (String(b.pts_places || '').split(/[,;\s]+/).map(Number).filter(n => Number.isFinite(n) && n >= 0).slice(0, 5).join(',')) || '3,2,1,0',
    [2, 3, 4].includes(Number(b.bracket_max)) ? Number(b.bracket_max) : null, b.legal_check ? 1 : 0,
    b.self_signup ? 1 : 0, Number(b.max_players) > 0 ? Math.min(Math.round(Number(b.max_players)), 500) : null];
}
function saveLife(id, b) {
  require('../life');
  db.prepare('UPDATE cmd_events SET format = ?, pts_2hg_win = ? WHERE id = ?').run(b.format === '2hg' ? '2hg' : 'ffa', ptsN(b.pts_2hg_win, 3), id);
  db.prepare('UPDATE cmd_events SET avoid_regulars = ?, balance_bracket = ? WHERE id = ?').run(b.avoid_regulars ? 1 : 0, b.balance_bracket ? 1 : 0, id);
  db.prepare('UPDATE cmd_events SET extra_turns = ? WHERE id = ?').run(b.extra_turns == null ? 5 : Math.min(Math.max(Number(b.extra_turns) || 0, 0), 10), id);
  db.prepare('UPDATE cmd_events SET time_mode = ? WHERE id = ?').run(['extra', 'd6'].includes(b.time_mode) ? b.time_mode : 'lap', id);
  if (b.ruleset !== undefined) db.prepare('UPDATE cmd_events SET ruleset = ? WHERE id = ?').run(b.ruleset === 'd6' ? 'd6' : 'jupiter', id);
  db.prepare('UPDATE cmd_events SET combo_seat = ?, combo_label = ? WHERE id = ?').run(b.format === '2hg' ? (Number(b.combo_seat_2hg) === 1 ? 1 : 2) : Math.min(Math.max(Number(b.combo_seat) || 1, 1), 6), String(b.combo_label || '').trim().slice(0, 60) || null, id);
  db.prepare('UPDATE cmd_events SET life_auto = ?, life_start = ?, combo_lap = ?, turn_warn = ? WHERE id = ?').run(b.life_auto ? 1 : 0, [20, 25, 30, 40].includes(Number(b.life_start)) ? Number(b.life_start) : 40, b.combo_lap == null ? 5 : Math.min(Math.max(Number(b.combo_lap) || 0, 0), 20), b.turn_warn == null ? 5 : Math.min(Math.max(Number(b.turn_warn) || 0, 0), 30), id);
}
const ptsN = (v, d) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Math.min(Math.max(Math.round(Number(v)), 0), 20));

// Bracket estimado de un mazo, con los motivos
const BR_NAMES = { new: { 2: 'Battlecruiser (o Exhibition)', 3: 'Clash', 4: 'High-Power', 5: 'Unlimited' }, old: { 2: 'Core (o Exhibition)', 3: 'Upgraded', 4: 'Optimized', 5: 'cEDH' } };
function bracketBox(b, max) {
  if (b.unknown || b.n == null) return html`<section class="panel brbox"><div class="brn"><span>Bracket estimado</span><b>?</b></div><div><p>No se pudo calcular${b.error ? ` (${b.error})` : ''}. Guarda la lista otra vez o usa «Recalcular todos los mazos».</p></div></section>`;
  const over = max && b.n > Math.max(max, 2);
  return html`<section class="panel brbox ${over ? 'over' : ''}"><div class="brn"><span>Bracket estimado</span><b>${b.n === 2 ? '1-2' : b.n}</b><small>${BR_NAMES[b.rules === 'old' ? 'old' : 'new'][b.n] || ''}</small></div>
    <div><ul>${b.reasons.length ? b.reasons.map(r => html`<li>${r.why}${r.info ? '' : ` → bracket ${r.to}`}</li>`) : html`<li>Sin Game Changers, sin destrucción masiva de tierras, sin combos de dos cartas y ${b.rules === 'old' ? 'sin cadenas de turnos extra' : 'como mucho un turno extra'}.</li>`}</ul>
      ${b.gc && b.gc.length ? html`<p class="small"><b>Game Changers:</b> ${b.gc.map(n => (b.fast || []).includes(n) ? `${n} (maná rápido)` : n).join(', ')}</p>` : ''}
      ${b.tutors && b.tutors.length ? html`<p class="small muted">Tutores: ${b.tutors.join(', ')}</p>` : ''}
      ${over ? html`<p class="warn">Por encima del bracket máximo del torneo (${max === 2 ? '1-2' : max}).</p>` : ''}
      <p class="small muted">Estimación automática con los ${b.rules === 'old' ? 'brackets antiguos de octubre de 2025' : 'brackets nuevos de diciembre de 2026'} (lista oficial de Game Changers${b.source && b.source.includes('spellbook') ? ' y combos de Commander Spellbook' : ''}). ${b.rules === 'old' ? 'El 1 y el 5 dependen de la intención del mazo y no se deducen solos.' : 'El 1 depende del tema del mazo y no se deduce solo.'}</p></div></section>`;
}

// ---------- Lista ----------
// Reglas de brackets de un torneo ('' = las de la tienda). Si cambian las que se aplican, los mazos guardados se reajustan
function saveBracketRules(id, b) {
  if (b.bracket_rules === undefined) return '';
  const BK = require('../bracket'), before = BK.rulesOf(C.getEvent(id));
  const v = ['new', 'old'].includes(b.bracket_rules) ? b.bracket_rules : null;
  db.prepare('UPDATE cmd_events SET bracket_rules = ? WHERE id = ?').run(v, id);
  if (BK.rulesOf(C.getEvent(id)) === before) return '';
  const r = C.rebracket(id);
  return r.stale ? ` · ${r.stale} mazo${r.stale === 1 ? '' : 's'} validado${r.stale === 1 ? '' : 's'} antes del cambio: usa «Recalcular todos los mazos» para ponerles el bracket con las reglas nuevas` : r.n ? ` · bracket de ${r.n} mazo${r.n === 1 ? '' : 's'} actualizado` : '';
}
r.post('/brackets', (req, res) => {
  const v = req.body.rules === 'old' ? 'old' : 'new';
  setSetting('bracket_rules', v);
  // Los torneos sin reglas propias siguen a la tienda: sus mazos se reajustan
  let stale = 0;
  for (const e of db.prepare("SELECT id FROM cmd_events WHERE status != 'finished' AND (bracket_rules IS NULL OR bracket_rules = '')").all()) stale += C.rebracket(e.id).stale;
  back(res, '/admin/commander', `Brackets por defecto: ${v === 'old' ? 'antiguos (octubre de 2025)' : 'nuevos (diciembre de 2026)'}${stale ? ` · ${stale} mazos validados antes: recalcúlalos en su torneo` : ''}`);
});
r.get('/', (req, res) => {
  const events = db.prepare('SELECT * FROM cmd_events ORDER BY COALESCE(start_date, created_at) DESC').all();
  const label = { setup: 'Preparando', running: 'En curso', finished: 'Terminado' };
  const count = st => events.filter(e => e.status === st).length;
  const players = db.prepare('SELECT COUNT(*) c FROM cmd_players WHERE event_id = ?');
  send(res, adminPage(req, 'Commander', html`
    <div class="listbar">
      <div class="stfilter" role="group" aria-label="Mostrar por estado">
        ${[['setup', 'Preparando'], ['running', 'En curso'], ['finished', 'Terminados']].map(([k, l]) => html`<button type="button" class="stpill on" data-st="${k}" aria-pressed="true">${l} <span>${count(k)}</span></button>`)}
      </div>
      <span><a class="btn ghost" href="/admin/commander/pagos-web">Pagos web</a> <a class="btn ghost" href="/admin/commander/baneos">Baneos</a> <a class="btn" href="/admin/commander/nuevo">+ Nuevo torneo</a></span>
    </div>
    ${(() => { const BK = require('../bracket'), cur = BK.defaultRules(); return html`<form method="post" action="/admin/commander/brackets" class="brrules">
      <label>Brackets por defecto <select name="rules" onchange="this.form.submit()">${['new', 'old'].map(k => html`<option value="${k}" ${cur === k ? 'selected' : ''}>${BK.RULES[k]}</option>`)}</select></label>
      <noscript><button class="btn small">Guardar</button></noscript>
      <small class="muted">Para el análisis de mazos fuera de un torneo y para los torneos que no fijan las suyas.</small></form>`; })()}
    ${events.length ? html`<div class="evlist">${events.map(e => html`
      <div class="evrow" data-st="${e.status}">
        <a class="evmain" href="/admin/commander/${e.id}"><b>${e.name}</b><small>${fmtDate(e.start_date)} · ${players.get(e.id).c} jugadores${e.format === '2hg' ? ' · Dos Cabezas' : ''}</small></a>
        <span class="stchip st-${e.status}">${label[e.status]}</span>
        <div class="evact">
          <a class="btn ghost small" href="/admin/commander/${e.id}/editar">Editar</a>
          <form method="post" action="/admin/commander/${e.id}/borrar" onsubmit="return confirm('¿Borrar «${e.name}» con sus jugadores, rondas y resultados? No se puede deshacer.')"><button class="btn danger-ghost small">Borrar</button></form>
        </div>
      </div>`)}
      <p class="muted evempty" hidden>No hay torneos con los estados elegidos.</p></div>`
    : html`<div class="panel"><p>Aún no hay torneos de Commander.</p><a class="btn" href="/admin/commander/nuevo">Crear el primero</a></div>`}
    <p class="small muted">Torneos de Commander gestionados aquí: todos contra todos (mesas de 4 y 3) o Gigante de Dos Cabezas (parejas), suizo y clasificación por puntos. También salen en <a href="/admin/torneos?juego=commander">Torneos</a>.</p>
    <script>(function(){var K='mt_cmd_hide',h;try{h=JSON.parse(localStorage.getItem(K)||'[]')}catch(e){h=[]}
      function apply(){var any=false;document.querySelectorAll('.stpill').forEach(function(b){var off=h.indexOf(b.dataset.st)>=0;b.classList.toggle('on',!off);b.setAttribute('aria-pressed',String(!off))});
        document.querySelectorAll('.evrow').forEach(function(r){var off=h.indexOf(r.dataset.st)>=0;r.hidden=off;if(!off)any=true});
        var em=document.querySelector('.evempty');if(em)em.hidden=any}
      document.querySelectorAll('.stpill').forEach(function(b){b.onclick=function(){var i=h.indexOf(b.dataset.st);if(i>=0)h.splice(i,1);else h.push(b.dataset.st);try{localStorage.setItem(K,JSON.stringify(h))}catch(e){}apply()}});apply()})();</script>`));
});

// Bloque «Baneos» del formulario de cada torneo
function banFields(ev) {
  const B = require('../bans'), b = B.of(ev), g = B.generic(), n = (k, a, c) => `${k} ${k === 1 ? a : c}`;
  return html`<fieldset class="full banfs ${b.generic ? '' : 'noshop'}" id="baneos"><legend>Baneos</legend><input type="hidden" name="ban_form" value="1">
    <p class="small muted full">La lista oficial de Commander se aplica siempre. Aquí decides qué más está baneado en este torneo.</p>
    <label class="banshop full"><input type="checkbox" role="switch" name="ban_generic" value="1" ${b.generic ? 'checked' : ''} onchange="this.closest('.banfs').classList.toggle('noshop', !this.checked)">
      <span><b class="if-shop">Se aplica la lista de la tienda</b><b class="if-noshop">Solo los baneos de este torneo</b>
      <small class="if-shop">${n(g.cards.length, 'carta', 'cartas')} y ${n(g.commanders.length, 'comandante', 'comandantes')} de la <a href="/admin/commander/baneos" target="_blank">lista de la tienda</a>, más lo que pongas abajo. Desactívala para usar solo la de este torneo.</small>
      <small class="if-noshop">La lista de la tienda no cuenta en este torneo: solo la oficial y lo que pongas abajo.</small></span></label>
    <label><span class="if-shop">Cartas baneadas además en este torneo</span><span class="if-noshop">Cartas baneadas en este torneo</span><textarea name="ban_add" rows="3" spellcheck="false" data-banpick="cards" placeholder="Una por línea, en inglés">${B.toText(b.add)}</textarea></label>
    <label><span class="if-shop">Comandantes baneados además en este torneo</span><span class="if-noshop">Comandantes baneados en este torneo</span><textarea name="ban_add_cmd" rows="3" spellcheck="false" data-banpick="cmd" placeholder="Una por línea, en inglés">${B.toText(b.addCmd)}</textarea></label>
    <details class="full if-shop"${b.allow.length || b.allowCmd.length ? ' open' : ''}><summary>Permitir en este torneo alguna de la lista de la tienda</summary><div class="grid2">
      <label>Cartas permitidas<textarea name="ban_allow" rows="2" spellcheck="false" data-banpick="cards">${b.allow.join('\n')}</textarea></label>
      <label>Comandantes permitidos<textarea name="ban_allow_cmd" rows="2" spellcheck="false" data-banpick="cmd">${b.allowCmd.join('\n')}</textarea></label></div></details>
    <script src="/static/banpick.js"></script>
    <label class="check-inline full"><input type="checkbox" name="ban_alt" value="1" ${b.alt ? 'checked' : ''}> <span>Banear las cartas de <b>victoria o derrota alternativa</b> (las que dicen «you win the game», «you lose the game» o «loses the game»)</span></label>
  </fieldset>`;
}

// ---------- Baneos de la tienda (lista genérica para todos los torneos) ----------
function banPreview(list) {
  const P = require('../pricedb'), known = P.count() > 0;
  return list.length ? html`<ul class="banchips">${list.map(c => {
    const ok = !known || !!P.lookup(c.name);
    return html`<li class="${ok ? '' : 'warn'}" title="${ok ? '' : 'No la encuentro en la base de cartas: revisa cómo está escrita (en inglés)'}"><b>${c.name}</b>${c.why ? html`<small>${c.why}</small>` : ''}${ok ? '' : html`<em>¿bien escrita?</em>`}</li>`;
  })}</ul>` : html`<p class="muted small">Ninguna.</p>`;
}
// Autocompletar de los baneos: nombre en inglés (o en otro idioma, que se traduce), con su ilustración
r.get('/baneos/cartas.json', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80), onlyCmd = req.query.cmd === '1';
  const k = q.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`´]/g, "'").replace(/[%_]/g, '');
  res.set('Cache-Control', 'no-store');
  if (k.length < 2) return res.json({ items: [] });
  const out = [], seen = new Set();
  const add = (r, from) => { if (!r || seen.has(r.name)) return; seen.add(r.name); out.push({ name: r.name, img: r.art || r.img || null, ci: r.ci || '', cmd: r.cmd === 1, from: from || null }); };
  try {
    db.prepare(`SELECT name, MAX(art) art, MAX(img) img, MAX(ci) ci, MAX(cmd) cmd FROM card_prices WHERE key LIKE ? ${onlyCmd ? 'AND cmd = 1' : ''}
      GROUP BY name ORDER BY MAX(key LIKE ?) DESC, length(name) LIMIT 8`).all('%' + k + '%', k + '%').forEach(r => add(r));
    if (out.length < 8) {
      const P = require('../pricedb');
      for (const t of db.prepare('SELECT key, name FROM card_names WHERE key LIKE ? ORDER BY (key LIKE ?) DESC, length(key) LIMIT 12').all('%' + k + '%', k + '%')) {
        const r = P.lookup(t.name); if (!r || (onlyCmd && r.cmd !== 1)) continue;
        add({ ...r, name: r.name }, t.key); if (out.length >= 8) break;
      }
    }
  } catch (e) { /* sin base de cartas todavía */ }
  res.json({ items: out });
});
// Pagos hechos en la web de la tienda (llegan por correo): lo leído y a quién se ha asignado
r.get('/pagos-web', (req, res) => {
  const J = require('../jupay'), IB = require('../inbox'), s = J.status(), list = J.all();
  const state = p => (p.state === 'done' ? html`<span class="ok">Pagado: ${p.pl_name || ''}</span>` : p.state === 'ignored' ? 'Descartado'
    : p.event_id ? html`<span class="warn">Sin asignar</span> <small>${p.why || ''}</small>` : html`<span class="muted">Sin torneo de Commander en MoguDeck</span>`);
  send(res, adminPage(req, 'Pagos de la web de Júpiter', html`<section class="panel"><h2>Pagos de la web de Júpiter</h2>
    <p class="muted">Se leen los correos «Inscripción completada» que llegan al buzón de la web y se marca como pagado al jugador del torneo de Commander. Los de otros juegos solo aparecen aquí.</p>
    ${!IB.enabled() ? html`<p class="warn">El buzón de la web no está configurado.</p>` : ''}${s.error ? html`<p class="warn">No se ha podido leer el correo: ${s.error}</p>` : ''}
    <form method="post" action="/admin/commander/pagos-web/leer"><button class="btn small ghost">Leer el correo ahora</button></form>
    ${list.length ? html`<div class="tablewrap"><table class="tbl"><thead><tr><th>Fecha</th><th>Evento</th><th>Jugador</th><th>Pagado</th><th>Estado</th></tr></thead><tbody>
      ${list.map(p => html`<tr><td class="nowrap">${p.day.split('-').reverse().join('/')}</td><td>${p.event_id ? html`<a href="/admin/commander/${p.event_id}#pagos">${p.ev_name || p.title}</a>` : p.title}</td><td>${p.name}</td><td>${money(p.cents)}</td><td>${state(p)}</td></tr>`)}</tbody></table></div>`
      : html`<p>Aún no ha llegado ningún pago.</p>`}</section>`));
});
r.post('/pagos-web/leer', async (req, res) => {
  const J = require('../jupay'), n = await J.sync(), e = J.status().error;
  back(res, '/admin/commander/pagos-web', e ? 'No se ha podido leer el correo' : `Leído: ${n} ${n === 1 ? 'pago nuevo' : 'pagos nuevos'}`, !!e);
});
r.post('/:id/pago-web/:jid', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const msg = require('../jupay').assign(Number(req.params.jid), ev.id, String(req.body.player || ''));
  back(res, base(ev) + '#pagos', msg || 'Elige un jugador', !msg);
});
r.get('/baneos', (req, res) => {
  const B = require('../bans'), g = B.generic();
  const uses = db.prepare("SELECT id, name, bans FROM cmd_events WHERE status != 'finished' ORDER BY COALESCE(start_date, created_at)").all();
  send(res, adminPage(req, 'Baneos de Commander', html`
    <p><a href="/admin/commander">← Volver a Commander</a></p>
    <section class="panel"><h2>Lista de la tienda</h2>
      <p class="muted">Vale para todos los torneos de Commander, además de la lista oficial de Commander (esa ya se comprueba sola). Cada torneo puede no usarla, banear algo más o permitir alguna de estas en sus ajustes. Escribe el nombre en inglés, una por línea; si quieres, añade el motivo después de una raya: <code>Sol Ring — rompe el presupuesto</code>.</p>
      <form method="post" action="/admin/commander/baneos" class="banform">
        <label>Cartas baneadas <small>No pueden ir en el mazo.</small><textarea name="cards" rows="10" spellcheck="false" data-banpick="cards" placeholder="Dockside Extortionist — demasiado rápido&#10;Smothering Tithe">${B.toText(g.cards)}</textarea></label>
        <label>Comandantes baneados <small>No pueden ser el comandante, pero sí ir entre las 99.</small><textarea name="commanders" rows="10" spellcheck="false" data-banpick="cmd" placeholder="Edgar Markov — demasiado fuerte de comandante">${B.toText(g.commanders)}</textarea></label>
        <label class="full">Nota para los jugadores (opcional)<textarea name="note" rows="2" placeholder="Por ejemplo: revisamos la lista cada temporada.">${g.note}</textarea></label>
        <div class="full"><button class="btn">Guardar la lista</button>${g.at ? html` <small class="muted">Última vez: ${localAt(g.at.replace('T', ' ').slice(0, 19))}${g.by ? ` · ${g.by}` : ''}</small>` : ''}</div>
      </form><script src="/static/banpick.js"></script></section>
    <section class="panel"><h2>Cómo queda</h2>
      <div class="banprev"><div><h3>Cartas (${g.cards.length})</h3>${banPreview(g.cards)}</div><div><h3>Comandantes (${g.commanders.length})</h3>${banPreview(g.commanders)}</div></div>
      <p class="small muted">Los cambios cuentan para los mazos que se validen a partir de ahora. Para revisar los ya guardados, en cada torneo usa «Recalcular todos los mazos con precios de hoy».</p>
      ${uses.length ? html`<p class="small">Torneos sin terminar: ${uses.map((e, i) => html`${i ? ', ' : ''}<a href="/admin/commander/${e.id}/editar#baneos">${e.name}</a>${B.of(e).generic ? '' : html` <small>(no la usa)</small>`}`)}</p>` : ''}
    </section>`));
});
r.post('/baneos', (req, res) => {
  const B = require('../bans');
  const ver = T.keep('version', 'Baneos de la tienda antes de guardar', [{ table: 'settings', where: "key = 'cmd_bans'", params: [] }], { by: (req.user && req.user.username), area: 'Commander', href: '/admin/commander/baneos' });
  const g = B.saveGeneric(req.body.cards, req.body.commanders, req.body.note, req.user && req.user.username);
  back(res, T.withUndo('/admin/commander/baneos', ver), `Guardado: ${g.cards.length} ${g.cards.length === 1 ? 'carta' : 'cartas'} y ${g.commanders.length} ${g.commanders.length === 1 ? 'comandante' : 'comandantes'}`);
});

r.get('/nuevo', (req, res) => {
  send(res, adminPage(req, 'Nuevo torneo de Commander', html`
    <p><a href="/admin/commander">← Volver a la lista</a></p>
    <section class="panel">${eventForm({}, '/admin/commander')}</section>`));
});

r.get('/:id/editar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  send(res, adminPage(req, `Editar · ${ev.name}`, html`
    <p><a href="/admin/commander">← Volver a la lista</a> · <a href="${base(ev)}">Ir al panel del torneo</a></p>
    <section class="panel">${eventForm(ev, `${base(ev)}/ajustes?volver=lista`)}</section>`));
});

r.post('/', (req, res) => {
  const id = db.prepare(`INSERT INTO cmd_events (name, start_date, melee_tournament_id, rounds_planned, round_minutes, draw_points,
    three_pods, tiebreak, final_top4, price_cents, public, info, self_report, budget_cents, budget_ex_basics, budget_ex_commander, budget_lock,
    scoring, pts_win4, pts_win3, pts_loss, pts_places, bracket_max, legal_check, self_signup, max_players)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(...eventParams(req.body)).lastInsertRowid;
  saveLife(id, req.body);
  require('../rewards').save(id, req.body);
  if (req.body.ban_form) require('../bans').save(id, req.body);
  saveBracketRules(id, req.body);
  back(res, `/admin/commander/${id}`, 'Evento creado');
});

// ---------- Dado del desempate (reglamento Budget · 1D6) ----------
function d6Panel(ev, swissDone) {
  const C6 = require('../../public/tiebreak').CRIT, c = ev.d6_crit ? C6[ev.d6_crit] : null;
  return html`<section class="panel d6panel ${c ? 'okp' : 'warnp'}" id="dado"><h2>Desempate de mesa · 1D6</h2>
    ${c ? html`<div class="d6row"><span class="d6die" aria-hidden="true">${ev.d6_crit}</span><div><b>${c.name}</b><small>${c.help}</small></div></div>
      <p class="small muted">Se usa cuando alguien elimina a varios a la vez o se acaba el tiempo con varios vivos. Si siguen empatados, el contador tira otro dado (otro criterio) solo entre ellos. Sale en la página pública y en el contador de cada mesa.</p>
      ${!swissDone ? html`<form method="post" action="${base(ev)}/d6" class="inline" onsubmit="return confirm('¿Volver a tirar el dado del desempate?')"><button class="btn ghost small">Volver a tirar</button></form>` : ''}`
    : html`<p>Aún no se ha tirado el dado. Tíralo al empezar el evento, delante de los jugadores (si no, se tira solo al emparejar la ronda 1).</p>
      <form method="post" action="${base(ev)}/d6" class="inline"><button class="btn">🎲 Tirar 1D6</button></form>`}
    <details class="small"><summary>Los 6 criterios</summary><ol class="d6list">${Object.values(C6).map(x => html`<li><b>${x.name}</b>: ${x.help}</li>`)}</ol></details></section>`;
}
r.post('/:id/d6', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  if (!C.isD6(ev)) return back(res, base(ev), 'Este torneo no usa el desempate 1D6', true);
  if (ev.d6_crit && C.rounds(ev.id).some(x => x.kind === 'swiss')) return back(res, base(ev), 'El dado ya se tiró y el torneo ha empezado', true);
  const n = C.rollD6(ev.id);
  back(res, `${base(ev)}#dado`, `Dado del desempate: ${n} · ${require('../../public/tiebreak').CRIT[n].name}`);
});

// ---------- Panel del evento ----------
function podCard2(ev, pod, { editable = true } = {}) {
  const tA = pod.players.filter(p => p.seat <= 2), tB = pod.players.filter(p => p.seat > 2);
  const names = t => t.map(p => p.name).join(' y ');
  const won = t => pod.reported && t.some(p => p.place === 1);
  if (pod.size === 2) return html`<div class="pod reported bye" id="pod-${pod.id}"><div class="pod-head"><b>Descansa</b><span class="muted">bye · gana la ronda (+${ev.pts_2hg_win ?? 3})</span></div>
    <div class="team2 win"><span>${names(tA)}</span></div></div>`;
  const nameOf = id => (pod.players.find(x => x.id === id) || {}).name || '?';
  const proposal = pod.proposed_at && !pod.reported ? html`<div class="proposal">📱 ${nameOf(pod.proposed_by)} dice: <b>ganan ${names(pod.players.filter(p => p.seat <= 2).some(p => p.id === pod.proposed_winner) ? tA : tB)}</b>
    <form method="post" action="${base(ev)}/mesa/${pod.id}/propuesta" class="inline"><button name="accion" value="confirmar" class="btn small">Confirmar</button>
    <button name="accion" value="rechazar" class="btn small ghost">Rechazar</button></form></div>` : '';
  const lifeOn = db.prepare('SELECT 1 FROM cmd_life WHERE pod_id = ?').get(pod.id);
  const team = (t, lbl) => html`<button name="result" value="${t[0].id}" class="team2 ${won(t) ? 'win' : ''}" ${editable ? '' : 'disabled'} title="Marcar como pareja ganadora">
    <span class="seatn">${lbl}</span><span>${t.map(p => html`<b>${p.name}</b>${p.deck ? html`<small class="deck">${p.deck}</small>` : ''}`)}</span>${won(t) ? html`<em class="ptsgot">+${ev.pts_2hg_win ?? 3} 🏆</em>` : ''}</button>`;
  return html`<div class="pod pod2 ${pod.reported ? 'reported' : ''} ${proposal ? 'proposed' : ''}" id="pod-${pod.id}">${proposal}
    ${lifeOn ? html`<div class="podkills small"><a class="pill" href="${base(ev)}/mesa/${pod.id}/historial">Contador de vidas · historial</a></div>` : ''}
    <div class="pod-head"><b>Mesa ${pod.table_number}</b><span class="muted">Dos Cabezas · empieza la 1ª pareja</span>
      ${pod.reported ? html`<span class="ok">✔</span>` : html`<span class="warn">pendiente</span>`}</div>
    <form method="post" action="${base(ev)}/mesa/${pod.id}" class="pod-form">${team(tA, '1ª')}<span class="vs2">contra</span>${team(tB, '2ª')}
      ${editable && pod.reported ? html`<div class="pod-actions"><button name="result" value="clear" class="btn small ghost">Quitar resultado</button></div>` : ''}</form></div>`;
}
function podCard(ev, pod, opts = {}) {
  if (C.is2hg(ev)) return podCard2(ev, pod, opts);
  const { editable = true, swappable = false } = opts;
  const winner = pod.winner_id;
  const byPlaces = ev.scoring === 'places';
  const nameOf = id => (pod.players.find(x => x.id === id) || {}).name || '?';
  const order = pod.proposed_places ? JSON.parse(pod.proposed_places) : null;
  const said = pod.proposed_draw ? 'empate' : order ? order.map((id, i) => `${i + 1}º ${nameOf(id)}`).join(' · ') : `ganó ${nameOf(pod.proposed_winner)}`;
  const proposal = pod.proposed_at && !pod.reported ? html`<div class="proposal">📱 ${nameOf(pod.proposed_by)} dice: <b>${said}</b>
    <form method="post" action="${base(ev)}/mesa/${pod.id}/propuesta" class="inline"><button name="accion" value="confirmar" class="btn small">Confirmar</button>
    <button name="accion" value="rechazar" class="btn small ghost">Rechazar</button></form></div>` : '';
  const kl = require('../life').killsOf(pod.id);
  const lifeOn = db.prepare('SELECT 1 FROM cmd_life WHERE pod_id = ?').get(pod.id);
  const kills = kl.length || lifeOn ? html`<div class="podkills small">${lifeOn ? html`<a class="pill" href="${base(ev)}/mesa/${pod.id}/historial">Contador de vidas · historial</a> ` : ''}${kl.map(k => html`<span>${k.killer_id ? html`<b>${nameOf(k.killer_id)}</b> eliminó a ${nameOf(k.victim_id)}` : html`${nameOf(k.victim_id)} quedó fuera`}</span>`)}</div>` : '';
  const pts = p => (pod.reported ? C.pointsFor(ev, pod, p.place || (winner === p.id ? 1 : null)) : null);
  const head = byPlaces ? `${pod.size} jugadores · ${C.placesList(ev).slice(0, pod.size).join('-')} pts`
    : `${pod.size} jugadores · ganador ${pod.size >= 4 ? ev.pts_win4 ?? 4 : ev.pts_win3 ?? 3} pts`;
  if (byPlaces) {
    const opts = p => [html`<option value="">—</option>`, ...Array.from({ length: pod.size }, (_, i) => html`<option value="${i + 1}" ${p.place === i + 1 && pod.reported && !pod.is_draw ? 'selected' : ''}>${i + 1}º</option>`)];
    return html`<div class="pod ${pod.reported ? 'reported' : ''} ${proposal ? 'proposed' : ''}" id="pod-${pod.id}">${proposal}${kills}
      <div class="pod-head"><b>Mesa ${pod.table_number}</b><span class="muted">${head}</span>
        ${pod.reported ? html`<span class="ok">${pod.is_draw ? 'Empate' : '✔'}</span>` : html`<span class="warn">pendiente</span>`}</div>
      <form method="post" action="${base(ev)}/mesa/${pod.id}" class="pod-form places" data-places>
        ${pod.players.map(p => html`<div class="seat seatp ${pod.reported && !pod.is_draw && p.place === 1 ? 'win' : ''}" data-seat>
          <span class="seatn">${p.seat}º</span><span>${p.name}${pod.reported && !pod.is_draw && p.place === 1 ? ' 🏆' : ''}${p.deck ? html`<small class="deck">${p.deck}</small>` : ''}</span>
          ${pod.reported ? html`<em class="ptsgot">+${pts(p)}</em>` : ''}
          <select name="place_${p.id}" ${editable ? '' : 'disabled'} aria-label="Puesto de ${p.name}">${opts(p)}</select></div>`)}
        ${editable ? html`<div class="pod-actions"><button name="result" value="places" class="btn small">Guardar puestos</button>
          ${pod.reported ? html`<button name="result" value="clear" class="btn small ghost">Quitar resultado</button>` : ''}</div>
          <small class="muted">Toca los nombres por orden de llegada (1º, 2º…) o elige el puesto. Sin empates: se decide siempre (dado si hace falta).</small>` : ''}
      </form></div>`;
  }
  return html`<div class="pod ${pod.reported ? 'reported' : ''} ${proposal ? 'proposed' : ''}" id="pod-${pod.id}">${proposal}${kills}
    <div class="pod-head"><b>Mesa ${pod.table_number}</b><span class="muted">${head}</span>
      ${pod.reported ? html`<span class="ok">${pod.is_draw ? 'Empate' : '✔'}</span>` : html`<span class="warn">pendiente</span>`}</div>
    <form method="post" action="${base(ev)}/mesa/${pod.id}" class="pod-form">
      ${pod.players.map(p => html`<button name="result" value="${p.id}" class="seat ${winner === p.id ? 'win' : ''}" ${editable ? '' : 'disabled'}
        title="Marcar como ganador"><span class="seatn">${p.seat}º</span><span>${p.name}${winner === p.id ? ' 🏆' : ''}${p.deck ? html`<small class="deck">${p.deck}</small>` : ''}</span>
        ${pod.reported ? html`<em class="ptsgot">+${pts(p)}</em>` : ''}</button>`)}
      ${editable ? html`<div class="pod-actions">
        ${pod.reported ? html`<button name="result" value="clear" class="btn small ghost">Quitar resultado</button>` : ''}</div>` : ''}
    </form>${swappable ? '' : ''}</div>`;
}

function teamsPanel(ev) {
  const { teams, solo } = C.teamsOf(ev.id);
  const loose = solo.filter(p => p.dropped_round == null);
  const started = C.rounds(ev.id).length > 0;
  const opt = p => html`<option value="${p.id}">${p.name}${p.mate_wish ? ` (viene con «${p.mate_wish}»)` : ''}</option>`;
  return html`<details class="panel fold teamspanel ${loose.length ? 'warnp' : 'okp'}" id="parejas" ${loose.length || !started || teams.some(t => t.clash) ? 'open' : ''}><summary><h2>Parejas (${teams.length})${loose.length ? html` · <span class="warn">${loose.length} sin pareja</span>` : ''}</h2></summary>
    ${teams.length ? html`<div class="teamlist">${teams.map(t => html`<div class="teamrow ${t.clash ? 'clash' : ''}"><div><b>${t.name}</b>
        <small class="muted">${t.a.deck || 'sin mazo'} · ${t.b.deck || 'sin mazo'}</small>${t.clash ? html`<small class="warn">Llevan el mismo mazo: tienen que ser distintos</small>` : ''}</div>
      ${!started ? html`<form method="post" action="${base(ev)}/pareja/quitar" class="inline"><input type="hidden" name="a" value="${t.a.id}"><button class="link danger">Separar</button></form>` : ''}</div>`)}</div>` : html`<p class="muted">Aún no hay parejas.</p>`}
    ${loose.length ? html`<h3>Sin pareja</h3><ul class="looselist">${loose.map(p => html`<li>${p.name}${p.mate_wish ? html` <small class="muted">· dice que viene con «${p.mate_wish}»</small>` : html` <small class="muted">· busca pareja</small>`}</li>`)}</ul>
      ${loose.length >= 2 ? html`<form method="post" action="${base(ev)}/pareja" class="inline teamform"><select name="a">${loose.map(opt)}</select><span>+</span><select name="b">${[...loose.slice(1), loose[0]].map(opt)}</select><button class="btn small">Juntar</button></form>
        <div class="actions"><form method="post" action="${base(ev)}/pareja/auto" class="inline"><button class="btn small ghost">Juntar a los que se han nombrado</button></form>
          <form method="post" action="${base(ev)}/pareja/auto" class="inline" onsubmit="return confirm('¿Juntar al azar a los que siguen sin pareja?')"><input type="hidden" name="random" value="1"><button class="btn small ghost">Juntar al azar a los sueltos</button></form></div>` : html`<p class="small warn">Queda uno sin pareja: búscale compañero o dale drop.</p>`}` : ''}
    <p class="small muted">Las parejas se presentan juntas («con quién vienes» al apuntarse) y la tienda junta a los que vienen solos. La pareja tiene que llevar mazos distintos. Si uno hace drop, la pareja entera deja de jugar.</p></details>`;
}
function prizesPanel(ev, st) {
  const prizes = db.prepare('SELECT * FROM prizes WHERE cmd_event_id = ? ORDER BY id').all(ev.id);
  const total = prizes.reduce((s, p) => s + (p.amount_cents || 0), 0);
  const nameOf = id => (st.find(p => p.id === id) || {}).name || '—';
  return html`<section class="panel"><h2>Premios entregados</h2>
    ${prizes.length ? html`<table class="tbl"><tbody>${prizes.map(p => html`<tr><td>${p.cmd_player_id ? nameOf(p.cmd_player_id) : '—'}</td><td>${p.label}</td><td>${p.kind}</td>
      <td class="num">${money(p.amount_cents)}</td><td><form method="post" action="${base(ev)}/premio/${p.id}/borrar"><button class="x">×</button></form></td></tr>`)}
      <tr><td colspan="3"><b>Total</b></td><td class="num"><b>${money(total)}</b></td><td></td></tr></tbody></table>` : html`<p class="muted">Sin premios apuntados.</p>`}
    <form method="post" action="${base(ev)}/premio" class="inline" style="margin-top:10px">
      <select name="player"><option value="">Jugador (opcional)</option>${st.map(p => html`<option value="${p.id}">${p.rank}. ${p.name}</option>`)}</select>
      <input name="label" placeholder="Concepto" required><select name="kind"><option>crédito</option><option>producto</option><option>efectivo</option><option>otro</option></select>
      <input name="amount" placeholder="Valor €" inputmode="decimal" style="width:7em"><button class="btn small">Apuntar</button></form></section>`;
}

r.get('/:id', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const ps = C.players(ev.id);
  const idx = people.nameIndex();
  const pk = new Map(ps.map(p => [p.id, people.cmdKey(p, idx)]));
  const evKeys = new Set(pk.values());
  const acts = C.recentActivity(ev.id);
  const uname = u => (db.prepare('SELECT username FROM players WHERE lower(username) = ? LIMIT 1').get(u) || { username: u }).username;
  const evDups = ps.length ? people.duplicates().filter(d => evKeys.has(d.a.key) || evKeys.has(d.b.key)) : [];
  const active = ps.filter(p => p.dropped_round == null);
  const rounds = C.rounds(ev.id);
  const last = rounds[rounds.length - 1] || null;
  const pods = last ? C.podsOfRound(last.id) : [];
  const complete = last ? C.roundComplete(last.id) : true;
  const st = C.standings(ev.id);
  const seated = new Set(db.prepare(`SELECT DISTINCT s.player_id id FROM cmd_seats s JOIN cmd_pods pd ON pd.id = s.pod_id
    JOIN cmd_rounds r ON r.id = pd.round_id WHERE r.event_id = ?`).all(ev.id).map(x => x.id));
  const two = C.is2hg(ev);
  const tinfo = two ? C.teamsOf(ev.id) : null;
  const actTeams = two ? tinfo.teams.filter(t => t.a.dropped_round == null && t.b.dropped_round == null).length : 0;
  const sizes = two ? (actTeams >= 2 ? [Math.floor(actTeams / 2) + (actTeams % 2 ? ' + descansa 1' : '')] : null) : C.podSizes(active.length);
  const swissDone = rounds.filter(x => x.kind === 'swiss').length;
  const finalExists = rounds.some(x => x.kind === 'final');
  const limit = C.roundLimit(ev.id);
  const maxR = C.maxSwissRounds(ev.id);
  const budget = C.budgetCheck(ev.id);
  const pay = C.paymentStats(ev.id);
  const webPays = pay ? require('../jupay').openFor(ev.id) : [];
  const waiting = C.waitlisted(ev.id);
  const canPair = ev.status !== 'finished' && complete && !finalExists && active.length >= (two ? 4 : 3);
  const canNext = canPair && swissDone < limit;
  const swissOver = swissDone >= limit;
  const nextLabel = `Emparejar ronda ${swissDone + 1} de ${limit}`;
  const statusLabel = { setup: 'Preparando', running: 'En juego', finished: 'Terminado' }[ev.status];
  const pub = absUrl(req, '/commander/' + ev.id);

  const savedPod = req.query.guardada ? db.prepare(`SELECT pd.id, pd.table_number AS table_no FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id WHERE pd.id = ? AND r.event_id = ? AND pd.reported = 1`).get(Number(req.query.guardada), ev.id) : null;
  send(res, adminPage(req, ev.name, html`
    ${savedPod ? html`<form method="post" action="${base(ev)}/mesa/${savedPod.id}" class="undo-toast" role="status"><span>Resultado guardado · mesa ${savedPod.table_no}</span><button name="result" value="clear">Deshacer</button><a href="${base(ev)}" aria-label="Cerrar">×</a></form>` : ''}
    <p><span class="badge" style="--g:#7b5ea7">Commander</span>${two ? html` <span class="badge" style="--g:#3369e8">Dos Cabezas</span>` : ''}${C.isD6(ev) ? html` <a class="badge" style="--g:#111" href="#dado">Desempate 1D6${ev.d6_crit ? ` · ${ev.d6_crit}` : ''}</a>` : ''} <span class="status ${ev.status === 'running' ? 'live' : ''}">${statusLabel}</span>
      · ${fmtDate(ev.start_date)} ${ev.price_cents != null ? html`· ${money(ev.price_cents)}` : ''}
      ${(() => { try { const l = db.prepare("SELECT name, ext_url FROM tournaments WHERE source = 'eventlink' AND linked_ref = ?").get(`c:${ev.id}`); return l ? html` · ↔ unido a EventLink: <a href="${l.ext_url}" target="_blank" rel="noopener">${l.name} ↗</a>` : ''; } catch (e) { return ''; } })()}</p>
    <div class="stats">
      <div><b>${active.length}</b><span>activos (${ps.length} inscritos)</span></div>
      <div><b>${swissDone}/${limit}</b><span>rondas · máximo por suizo ${maxR}</span></div>
      ${two ? html`<div><b>${actTeams}</b><span>parejas activas</span></div>` : ''}
      <div><b>${sizes ? sizes.join('+') : '—'}</b><span>mesas próxima ronda</span></div>
      ${pay ? html`<div><b>${money(pay.collected)}</b><span>cobrado (${pay.paid.length} ${pay.paid.length === 1 ? 'pagado' : 'pagados'})</span></div>
        <div class="${pay.unpaid.length ? 'warnstat' : ''}"><b>${money(pay.pending)}</b><span>pendiente (${pay.unpaid.length} sin pagar)</span></div>` : ''}
      ${ev.max_players ? html`<div><b>${active.length}/${ev.max_players}</b><span>plazas${waiting.length ? ` · ${waiting.length} en espera` : ''}</span></div>` : ''}
    </div>
    ${pay && ev.status !== 'finished' && (swissDone === 0 || pay.unpaid.length || webPays.length) ? html`<section class="panel paypanel ${pay.unpaid.length ? 'warnp' : 'okp'}" id="pagos"><h2>Pagos · ${money(pay.price)} por jugador</h2>
      ${webPays.length ? html`<p><b>Pagados en la web de Júpiter sin asignar</b> <small class="muted">(elige de quién es cada uno)</small></p>
        <div class="paylist">${webPays.map(w => html`<div class="payrow" id="webpay-${w.id}"><span>${w.name} · ${money(w.cents)}<br><small class="muted">${[w.email, w.why].filter(Boolean).join(' · ')}</small></span>
          <form method="post" action="${base(ev)}/pago-web/${w.id}" class="paybtns"><select name="player" required aria-label="Jugador"><option value="">Elige…</option>
            ${pay.unpaid.map(p => html`<option value="${p.id}">${p.name}</option>`)}<option value="new">+ Añadirlo al torneo</option><option value="ignore">Descartar aviso</option></select><button class="btn small">Asignar</button></form></div>`)}</div>` : ''}
      ${pay.unpaid.length ? html`<p>${pay.unpaid.length === 1 ? 'Falta 1 jugador por pagar' : `Faltan ${pay.unpaid.length} jugadores por pagar`}${swissDone === 0 ? ': antes de emparejar la ronda 1 te avisará.' : '.'}</p>
        <div class="paylist">${pay.unpaid.map(p => html`<div class="payrow"><span>${p.name}${p.signed_via === 'web' ? html` <small class="pill" title="Se apuntó desde la web con su cuenta">web</small>` : ''}</span>
          <form method="post" action="${base(ev)}/jugadores/${p.id}/pago" class="paybtns"><input type="hidden" name="paid" value="1">
            <button class="btn small ghost" name="method" value="efectivo">Efectivo</button><button class="btn small ghost" name="method" value="tarjeta">Tarjeta</button><button class="btn small ghost" name="method" value="bizum">Bizum</button></form></div>`)}</div>`
      : html`<p class="ok">Todos los jugadores han pagado.</p>`}
      ${Object.keys(pay.byMethod).length ? html`<p class="small muted">Cobrado: ${Object.entries(pay.byMethod).map(([k, v]) => `${v} ${k}`).join(' · ')}</p>` : ''}
    </section>` : ''}
    ${budget ? html`<section class="panel budgetpanel ${budget.missing.length || budget.over.length ? 'warnp' : 'okp'}"><h2>Mazos: ${[budget.budget ? `presupuesto ${money(budget.budget)}` : '', budget.bracketMax ? `bracket máximo ${budget.bracketMax === 2 ? '1-2' : budget.bracketMax}` : '', budget.legalCheck ? 'mazo legal' : ''].filter(Boolean).join(' · ')}</h2>
      <div class="stats"><div><b>${budget.ok}</b><span>mazos válidos</span></div>${budget.budget ? html`<div><b>${budget.overBudget.length}</b><span>por encima del presupuesto</span></div>` : ''}
        ${budget.bracketMax ? html`<div><b>${budget.overBracket.length}</b><span>por encima del bracket</span></div>` : ''}
        ${budget.legalCheck ? html`<div><b>${budget.illegal.length}</b><span>no legales</span></div>` : ''}
        <div><b>${budget.missing.length}</b><span>sin validar</span></div>${budget.wrongSize.length ? html`<div><b>${budget.wrongSize.length}</b><span>sin 100 cartas</span></div>` : ''}</div>
      ${budget.overBudget.length ? html`<p><b class="warn">Por encima del presupuesto:</b> ${budget.overBudget.map((p, i) => html`${i ? ', ' : ''}<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle">${p.name}</a> (${money(p.deck_value_cents)})`)}</p>` : ''}
      ${budget.illegal.length ? html`<p><b class="warn">No legales:</b> ${budget.illegal.map((p, i) => html`${i ? ', ' : ''}<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle">${p.name}</a>`)}</p>` : ''}
      ${budget.overBracket.length ? html`<p><b class="warn">Por encima del bracket:</b> ${budget.overBracket.map((p, i) => html`${i ? ', ' : ''}<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle">${p.name}</a> (bracket ${p.deck_bracket})`)}</p>` : ''}
      ${budget.missing.length ? html`<p><b>Sin validar:</b> ${budget.missing.map((p, i) => html`${i ? ', ' : ''}<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle">${p.name}</a>`)}</p>` : ''}
      ${budget.wrongSize.length ? html`<p class="small muted">Sin 100 cartas: ${budget.wrongSize.map(p => p.name).join(', ')}</p>` : ''}
      ${ev.status !== 'finished' ? html`<form method="post" action="${base(ev)}/recalcular-mazos" class="inline" onsubmit="return confirm('¿Recalcular todos los mazos guardados con los precios de hoy?')">
        <button class="btn ghost small">Recalcular todos los mazos con precios de hoy</button></form>` : ''}
      <p class="small muted">Los jugadores validan su mazo en <a href="/valor-mazo?evento=${ev.id}" target="_blank">/valor-mazo?evento=${ev.id}</a>. También puedes pegar la lista tú desde «ver mazo».
        No cuentan las tierras básicas. ${ev.budget_ex_commander ? 'No cuenta el comandante. ' : ''}${ev.budget_lock ? 'Se cierra al empezar.' : ''}</p></section>` : ''}
    ${C.isD6(ev) ? d6Panel(ev, swissDone) : ''}
    ${ev.rounds_planned > maxR && ev.status !== 'finished' ? html`<div class="flash">Previstas ${ev.rounds_planned} rondas, pero con estos jugadores el suizo da como máximo ${maxR}: se jugarán ${maxR}.</div>` : ''}
    ${canPair && swissOver ? html`<div class="flash">Suizo completado (${limit} rondas). ${ev.final_top4 ? 'Crea la mesa final o termina el torneo.' : 'Ya puedes terminar el torneo.'}</div>` : ''}
    ${two ? teamsPanel(ev) : ''}
    ${sizes && sizes[0] === 5 ? html`<div class="flash err">Con 5 jugadores no se pueden hacer mesas de 3 y 4: se hará una mesa de 5.</div>` : ''}
    <div class="actions">
      ${canNext ? html`<form method="post" action="${base(ev)}/emparejar" class="inline"><button class="btn">${nextLabel}</button>
        ${budget && swissDone === 0 && (budget.missing.length || budget.over.length) ? html`<label class="check-inline small"><input type="checkbox" name="force" value="1"> Emparejar aunque haya mazos sin validar o por encima</label>` : ''}
        ${pay && swissDone === 0 && pay.unpaid.length ? html`<label class="check-inline small warn"><input type="checkbox" name="force_pay" value="1"> Empezar aunque haya ${pay.unpaid.length} sin pagar</label>` : ''}</form>` : ''}
      ${ev.final_top4 && canPair && swissOver && active.length >= 4 ? html`<form method="post" action="${base(ev)}/final"><button class="btn">${two ? 'Crear la final (2 primeras parejas)' : 'Crear mesa final (Top 4)'}</button></form>` : ''}
      ${ev.status !== 'finished' && rounds.length && complete ? html`<form method="post" action="${base(ev)}/terminar" onsubmit="return confirm('¿Dar el torneo por terminado?')"><button class="btn ghost">Terminar torneo</button></form>` : ''}
      ${ev.status === 'finished' ? html`<form method="post" action="${base(ev)}/reabrir"><button class="btn ghost">Reabrir</button></form>` : ''}
      ${last && !pods.some(p => p.reported) ? html`<form method="post" action="${base(ev)}/deshacer" class="push-end" onsubmit="return confirm('¿Deshacer la ronda ${last.number}? Se borran sus emparejamientos.')"><button class="btn danger-ghost">Deshacer ronda ${last.number}</button></form>` : ''}
    </div>
    <nav class="actions-links" aria-label="Enlaces del evento">
      <a href="/commander/${ev.id}" target="_blank">Página pública</a>
      <a href="/tv/c${ev.id}" target="_blank">TV</a>
      ${(() => { const rf = require('../raffle').forRef(`c:${ev.id}`)[0]; return rf ? html`<a href="/admin/sorteo/${rf.id}">Sorteo de sobres</a>` : html`<form method="post" action="/admin/sorteo/nuevo" class="inline"><input type="hidden" name="ref" value="c:${ev.id}"><button class="link">Sorteo de sobres</button></form>`; })()}
      <a href="${base(ev)}/imprimir" target="_blank">Imprimir mesas</a>
      ${ev.status === 'setup' ? html`<a href="${base(ev)}/checkin-qr" target="_blank">QR de check-in</a>` : ''}
      <a href="/qr.svg?d=${encodeURIComponent(pub)}" target="_blank">QR</a>
      ${last ? html`<a href="${base(ev)}/informe">Informe</a>` : ''}
    </nav>
    <div id="judgebox">${raw(judgeBox(ev))}</div>
    ${ev.status === 'running' ? raw(`<script>setInterval(function(){fetch(location.pathname+'/juez',{cache:'no-store'}).then(function(r){return r.text()}).then(function(h){var b=document.getElementById('judgebox');if(b.innerHTML!==h)b.innerHTML=h;}).catch(function(){})},10000)</script>`) : ''}

    ${!last && ev.status === 'setup' ? (() => { const ck = C.checkinStats(ev.id); return html`<section class="panel checkinpanel">
      <h2>Check-in: ${ck.in} de ${ck.total} han llegado</h2>
      <div class="ck-bar"><i style="width:${ck.total ? Math.round(ck.in * 100 / ck.total) : 0}%"></i></div>
      ${ck.used && ck.missing.length ? html`<p>Faltan: ${ck.missing.map(p => p.name).join(', ')}</p>
        <form method="post" action="${base(ev)}/checkin/drop" class="inline" onsubmit="return confirm('¿Dar drop a los ${ck.missing.length} que no han hecho check-in?')"><button class="btn small">Drop a los ${ck.missing.length} que no han llegado</button></form>` : ''}
      <p class="small muted">Cada jugador escanea el <a href="${base(ev)}/checkin-qr" target="_blank">QR de check-in</a> al llegar (o márcalo tú en ⋯). Antes de emparejar la ronda 1 puedes dar drop a quien no haya llegado.</p>
    </section>`; })() : ''}
    ${last ? html`<section class="panel ${complete ? '' : 'live'}">
      <div class="round-head"><h2>${last.kind === 'final' ? 'Mesa final' : `Ronda ${last.number}`} · ${pods.filter(p => !p.reported).length ? `${pods.filter(p => !p.reported).length} mesas pendientes` : 'todas con resultado ✔'}</h2>
        <div class="inline"><span id="ctimer" data-end="${last.timer_end || ''}" class="timer"></span>
        <form method="post" action="${base(ev)}/timer" class="inline"><input name="minutes" type="number" value="${ev.round_minutes}" style="width:5em"> min
          <button class="btn small">${last.timer_end ? 'Reiniciar reloj' : 'Iniciar reloj'}</button></form>
        ${last.timer_end ? html`<form method="post" action="${base(ev)}/timer"><input type="hidden" name="stop" value="1"><button class="btn small ghost">Parar</button></form>` : ''}</div></div>
      <p class="small muted">${two ? 'Pulsa la pareja que gana cada mesa. Empieza la 1ª pareja (no roba en su primer turno).' : 'Pulsa el nombre del ganador de cada mesa. El número indica el orden de turno: empieza quien va 1º.'}</p>
      ${pods.filter(p => p.proposed_at && !p.reported).length ? html`<form method="post" action="${base(ev)}/confirmar-todas" class="inline"><button class="btn">Confirmar los ${pods.filter(p => p.proposed_at && !p.reported).length} resultados enviados desde el móvil</button></form>` : ''}
      <div class="pods">${pods.map(p => podCard(ev, p))}</div>
      ${pods.some(p => !p.reported) && pods.length > 1 ? html`<form method="post" action="${base(ev)}/cambiar" class="inline swapform">
        <span class="small muted">${two ? 'Cambiar de mesa (se mueve la pareja entera):' : 'Cambiar de mesa:'}</span>
        <select name="a">${pods.filter(p => !p.reported).flatMap(p => p.players.map(x => html`<option value="${x.id}">M${p.table_number} · ${x.name}</option>`))}</select>
        <span>⇄</span>
        <select name="b">${pods.filter(p => !p.reported).flatMap(p => p.players.map(x => html`<option value="${x.id}">M${p.table_number} · ${x.name}</option>`))}</select>
        <input type="hidden" name="round" value="${last.id}"><button class="btn small ghost">Intercambiar</button></form>` : ''}
    </section>` : html`<section class="panel"><p>Añade jugadores (o impórtalos de Melee) y pulsa <b>Emparejar ronda 1</b>.</p></section>`}

    <div class="cols">
      <section class="panel"><h2>Clasificación${two ? ' por parejas' : ''}</h2>${st.some(p => p.played) ? html`<div class="tablewrap"><table class="tbl cmdst"><thead><tr><th>#</th><th>${two ? 'Pareja' : 'Jugador'}</th><th class="num">Pts</th><th class="num">V-D-E</th>
        <th class="num">Mesas</th></tr></thead><tbody>
        ${(two ? C.teamStandings(ev.id, st) : st).map(p => html`<tr class="${p.dropped != null ? 'dim' : ''}"><td>${p.rank}${p.champion ? ' 🏆' : ''}</td><td>${p.name}${p.dropped != null ? html` <small>(drop)</small>` : ''}</td>
          <td class="num strong">${p.points}</td><td class="num">${p.wins}-${p.losses}-${p.draws}</td><td class="num">${p.played}</td></tr>`)}</tbody></table></div>
        <p class="small muted">Clasificación solo por puntos; los empatados comparten puesto. Para emparejar y para el corte de la mesa final, los empates a puntos se resuelven por sorteo.</p>`
    : html`<p class="muted">Aún no hay resultados.</p>`}</section>

      ${(() => { const ts = L.turnStats(ev.id); return ts.length ? html`<section class="panel"><h2>Tiempo de turno</h2><div class="tablewrap"><table class="tbl"><thead><tr><th>Jugador</th><th class="num">Turnos</th><th class="num">Media</th><th class="num">Más largo</th><th class="num">Total</th></tr></thead><tbody>
        ${ts.map(t => html`<tr><td>${t.name}</td><td class="num">${t.n}</td><td class="num strong">${L.mmss(t.avg)}</td><td class="num">${L.mmss(t.max)}</td><td class="num">${L.mmss(t.ms)}</td></tr>`)}</tbody></table></div>
        <p class="small muted">Sale de «Pasar turno» en el contador de vidas, sumando todas las mesas del torneo. Ordenado por la media, de más lento a más rápido.</p></section>` : ''; })()}
      <section class="panel"><h2>Jugadores (${ps.length})</h2>
        ${ev.melee_tournament_id ? html`<form method="post" action="${base(ev)}/importar"><button class="btn small">Importar inscritos de Melee (#${ev.melee_tournament_id})</button></form>` : ''}
        ${evDups.length ? html`<div class="notice small"><b>${evDups.length} posible${evDups.length > 1 ? 's' : ''} duplicado${evDups.length > 1 ? 's' : ''}</b> con jugadores de este evento: ${evDups.slice(0, 3).map((d, i) => html`${i ? ', ' : ''}${d.a.name} ⇄ ${d.b.name}`)}${evDups.length > 3 ? '…' : ''} <a href="/admin/vincular">Revisar</a></div>` : ''}
        <table class="tbl"><tbody>${ps.map(p => html`<tr class="${p.dropped_round != null ? 'dim' : ''}"><td><a href="/admin/jugadores/${encodeURIComponent(pk.get(p.id))}" class="plain">${p.name}</a> ${p.username ? html`<small class="muted">${p.username}</small>` : ''}
          ${two ? (() => { const m = C.mateId(p.id); const mp = m && ps.find(x => x.id === m); return mp ? html`<small class="pill" title="Su pareja en Dos Cabezas">con ${mp.name}</small> ` : html`<a href="#parejas" class="pill warn">sin pareja${p.mate_wish ? ` · «${p.mate_wish}»` : ''}</a> `; })() : ''}
          ${!p.username && pk.get(p.id).startsWith('u:') ? html`<small class="pill" title="Unido a su ficha de Melee">↔ @${uname(pk.get(p.id).slice(2))}</small>` : ''}
          ${p.deck_legal === 0 ? html`<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle" class="pill warn" title="El mazo no es legal en Commander">⚠ no legal</a> ` : ''}
          ${p.deck_bracket != null ? html`<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle" class="pill ${ev.bracket_max && p.deck_bracket > Math.max(ev.bracket_max, 2) ? 'warn' : ''}" title="Bracket estimado">B${p.deck_bracket === 2 ? '1-2' : p.deck_bracket}</a> ` : ''}
          ${p.deck_value_cents != null ? html`<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle" class="pill ${ev.budget_cents && p.deck_value_cents > ev.budget_cents ? 'warn' : 'new'}" title="Valor del mazo para el presupuesto">💶 ${money(p.deck_value_cents)}</a>`
    : html`<a href="${base(ev)}/jugadores/${p.id}/mazo-detalle" class="pill" title="Añadir la lista del mazo (también desde un preconstruido)">${ev.budget_cents ? 'sin validar' : '📋 añadir lista'}</a>`}
          <form method="post" action="${base(ev)}/jugadores/${p.id}/mazo" class="deckform"><div data-cmd-pick data-name="deck" data-value="${p.deck || ''}" data-compact data-auto></div></form></td>
          <td class="nowrap">${pay ? html`<form method="post" action="${base(ev)}/jugadores/${p.id}/pago" class="inline"><input type="hidden" name="paid" value="${p.paid ? 0 : 1}"><button class="paypill ${p.paid ? 'on' : ''}" title="${p.paid ? `Pagado${p.paid_method ? ' · ' + p.paid_method : ''} · ${localAt(p.paid_at)} · pulsa para desmarcar` : 'Sin pagar · pulsa para marcar como pagado'}">${p.paid ? 'Pagado' : 'Sin pagar'}</button></form> ` : ''}${p.account_id ? html`<span class="pill" title="Tiene cuenta en la web">cuenta</span> ` : ''}${p.checked_in_at ? html`<span class="pill new" title="Llegó ${localAt(p.checked_in_at)}">✓ aquí</span> ` : ''}${p.phone_locked ? html`<span class="pill warn" title="No puede hacer cambios desde el móvil">🔒</span> ` : p.claim_hash ? html`<span class="pill" title="Usado desde un móvil (${localAt(p.claim_at)})">📱</span> ` : ''}
          <details class="pmenu"><summary title="Editar, móvil y mazo">⋯</summary><div>
            <form method="post" action="${base(ev)}/jugadores/${p.id}/datos" class="stack"><label>Nombre<input name="name" value="${p.name}" maxlength="80" required></label>
              <label>Nick / usuario<input name="username" value="${p.username || ''}" maxlength="40" placeholder="Opcional"></label>
              ${ev.price_cents != null ? html`<label>Pago<select name="pay"><option value="no" ${!p.paid ? 'selected' : ''}>Sin pagar</option>${['efectivo', 'tarjeta', 'bizum', 'web', 'otro'].map(m => html`<option value="${m}" ${p.paid && (p.paid_method || 'otro') === m ? 'selected' : ''}>Pagado · ${m}</option>`)}</select></label>` : ''}
              <button class="btn small">Guardar</button></form>
            ${p.claim_hash ? html`<form method="post" action="${base(ev)}/jugadores/${p.id}/liberar"><button class="link">Liberar móvil</button><small class="muted">Usado desde un móvil (${localAt(p.claim_at)}). El siguiente que lo use se queda con él.</small></form>`
    : html`<small class="muted">Ningún móvil lo ha usado aún.</small>`}
            ${p.deck || p.deck_value_cents != null ? html`<form method="post" action="${base(ev)}/jugadores/${p.id}/limpiar" onsubmit="return confirm('¿Borrar el comandante, el valor del mazo y los resultados que envió sin confirmar?')"><button class="link danger">Borrar comandante y mazo</button></form>` : ''}
            <form method="post" action="${base(ev)}/jugadores/${p.id}/llegada"><button class="link">${p.checked_in_at ? 'Quitar check-in' : 'Marcar que ha llegado'}</button></form>
            <form method="post" action="${base(ev)}/jugadores/${p.id}/bloquear"><button class="link">${p.phone_locked ? 'Desbloquear móvil' : 'Bloquear cambios desde el móvil'}</button></form>
            ${p.claim_hash || p.deck || p.deck_value_cents != null ? html`<form method="post" action="${base(ev)}/jugadores/${p.id}/resetear" onsubmit="return confirm('¿Liberar el móvil y borrar todo lo que ha puesto?')"><button class="btn small ghost">Liberar y borrar todo</button></form>` : ''}
          </div></details>
          <form method="post" action="${base(ev)}/jugadores/${p.id}/drop" class="inline"><button class="link">${p.dropped_round != null ? 'Volver a meter' : 'Drop'}</button></form>
          ${!seated.has(p.id) ? html` · <form method="post" action="${base(ev)}/jugadores/${p.id}/borrar" class="inline"><button class="link danger">Quitar</button></form>` : ''}</td></tr>`)}</tbody></table>
        ${waiting.length ? html`<div class="waitbox"><h3>Lista de espera (${waiting.length})</h3>${waiting.map((w, i) => html`<div class="payrow"><span>${i + 1}. ${w.name} <small class="muted">${localAt(w.signed_at)}</small></span>
          <span><form method="post" action="${base(ev)}/espera/${w.id}/subir" class="inline"><button class="btn small ghost">Pasar a jugador</button></form>
          <form method="post" action="${base(ev)}/espera/${w.id}/quitar" class="inline" onsubmit="return confirm('¿Quitar a ${w.name} de la lista de espera?')"><button class="link danger">Quitar</button></form></span></div>`)}</div>` : ''}
        <form method="post" action="${base(ev)}/jugador" class="addone" style="margin-top:12px">
          <span class="ppick"><input class="person-pick" data-field="person_key" data-free="1" name="name" placeholder="Añadir jugador: nombre, apellido o nick" autocomplete="off" maxlength="80"><input type="hidden" name="person_key"></span>
          <button class="btn small">Añadir</button></form>
        <details class="small"><summary>Añadir varios de golpe</summary>
          <form method="post" action="${base(ev)}/jugadores" class="stack" style="margin-top:8px">
            <label>Uno por línea (mientras escribes te sugiere fichas existentes)<span class="ppick"><textarea name="names" rows="5" class="person-pick-multi" placeholder="Nombre Apellido" autocomplete="off" spellcheck="false"></textarea><input type="hidden" name="picks" value="{}"></span></label>
            <button class="btn small">Añadir</button></form>
          <p class="muted">Elige con ↑ ↓ y Enter, Tab para la primera, o con el ratón. Los nombres idénticos a una ficha existente se unen solos; los parecidos que no elijas aparecen en «Posibles duplicados».</p></details>
        <p class="small muted">Se pueden añadir jugadores con el torneo empezado: entran en la siguiente ronda con 0 puntos.</p>
        <p class="small muted">📱 = ya lo usa un móvil: solo ese móvil puede enviar resultados o cambiar su mazo. Si alguien se hace pasar por otro jugador, en ⋯ puedes liberar el móvil, borrar lo que puso o bloquearlo.</p>
        ${acts.length ? html`<details class="small" style="margin-top:10px"><summary>Actividad desde móviles (${acts.length})</summary><table class="tbl acttbl"><tbody>
          ${acts.map(a => html`<tr><td class="nowrap muted">${localAt(a.at)}</td><td>${a.name || '—'}</td><td>${a.action}</td><td class="muted">${a.detail || ''}</td><td class="muted small" title="${a.ua || ''}">${a.ip || ''}</td></tr>`)}
        </tbody></table></details>` : ''}
      </section>
    </div>

    ${rounds.length > 1 ? html`<section class="panel"><h2>Rondas anteriores</h2>${rounds.slice(0, -1).reverse().map(rd => html`<details><summary>${rd.kind === 'final' ? 'Mesa final' : `Ronda ${rd.number}`}</summary>
      <div class="pods">${C.podsOfRound(rd.id).map(p => podCard(ev, p))}</div>
      <p class="small muted">Cambiar un resultado antiguo recalcula la clasificación, pero no vuelve a emparejar rondas ya hechas.</p></details>`)}</section>` : ''}

    ${feature('prizes') ? prizesPanel(ev, st) : ''}
    <details class="panel fold" ${ev.status === 'running' ? '' : 'open'}><summary><h2>Duplicar evento</h2></summary><form method="post" action="${base(ev)}/duplicar" class="inline">
      <label class="check-inline"><input type="checkbox" name="players" value="1"> Copiar también los jugadores (sin drops)</label>
      <button class="btn ghost small">Crear copia para la semana siguiente</button></form></details>
    <p class="small muted">Valor de mazos: los jugadores lo calculan en <a href="/valor-mazo?evento=${ev.id}" target="_blank">/valor-mazo</a> y lo guardan en su ficha${ev.budget_cents ? ` · presupuesto ${money(ev.budget_cents)}` : ''}.</p>
    <details class="panel fold" ${ev.status === 'running' ? '' : 'open'}><summary><h2>Configuración</h2>${ev.status === 'running' ? html`<span class="small muted">plegada mientras se juega</span>` : ''}</summary>${eventForm(ev, `${base(ev)}/ajustes`)}</details>
    <section class="panel danger-zone"><h2>Borrar evento</h2><p class="small muted">Se borran jugadores, rondas y resultados. No se puede deshacer.</p>
      <form method="post" action="${base(ev)}/borrar" onsubmit="return confirm('¿Borrar el evento y todos sus datos? No se puede deshacer.')"><button class="btn danger-ghost small">Borrar evento</button></form></section>
    <script>(function(){var el=document.getElementById('ctimer');if(!el||!el.dataset.end)return;var end=new Date(el.dataset.end);
      function t(){var ms=end-Date.now(),n=ms<0,a=Math.abs(ms),m=Math.floor(a/60000),s=Math.floor(a/1000)%60;el.textContent=(n?'+':'')+m+':'+String(s).padStart(2,'0');el.classList.toggle('over',n)}t();setInterval(t,1000)})();</script>
  `));
});

r.post('/:id/ajustes', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const ver = T.keep('version', `Configuración de «${ev.name}» antes de guardar`, [{ table: 'cmd_events', where: 'id = ?', params: [ev.id] }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  db.prepare(`UPDATE cmd_events SET name=?, start_date=?, melee_tournament_id=?, rounds_planned=?, round_minutes=?, draw_points=?,
    three_pods=?, tiebreak=?, final_top4=?, price_cents=?, public=?, info=?, self_report=?, budget_cents=?, budget_ex_basics=?, budget_ex_commander=?, budget_lock=?,
    scoring=?, pts_win4=?, pts_win3=?, pts_loss=?, pts_places=?, bracket_max=?, legal_check=?, self_signup=?, max_players=? WHERE id = ?`).run(...eventParams(req.body), ev.id);
  saveLife(ev.id, req.body);
  require('../rewards').save(ev.id, req.body);
  if (req.body.ban_form) require('../bans').save(ev.id, req.body);
  const brMsg = saveBracketRules(ev.id, req.body);
  const up = C.promoteWaitlist(ev.id);
  if (up.length) notifyPromoted(req, C.getEvent(ev.id), up);
  back(res, T.withUndo(req.query.volver === 'lista' ? '/admin/commander' : base(ev), ver), `Guardado${brMsg || ''}`);
});

r.post('/:id/jugadores', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const names = String(req.body.names || '').split('\n').map(s => s.trim().replace(/\s+/g, ' ').slice(0, 80)).filter(Boolean).slice(0, 200);
  // Líneas elegidas del autocompletar: nombre → ficha
  let picks = {};
  try { picks = JSON.parse(req.body.picks || '{}') || {}; } catch { picks = {}; }
  const idx = people.nameIndex();
  const ins = db.prepare('INSERT INTO cmd_players (event_id, name) VALUES (?, ?)');
  const taken = new Set(C.players(ev.id).map(p => people.cmdKey(p, idx)));
  let added = 0;
  const skipped = [];
  for (const n of names) {
    const key = typeof picks[n] === 'string' ? I.resolve(picks[n]) : null;
    if (key && taken.has(key)) { skipped.push(n); continue; }
    const row = db.prepare('SELECT * FROM cmd_players WHERE id = ?').get(ins.run(ev.id, n).lastInsertRowid);
    if (key && people.cmdKey(row, idx) !== key) I.link('n:' + n.toLowerCase(), key, { by: req.user.username, kind: 'manual', reason: 'elegido al apuntar' });
    taken.add(people.cmdKey(row, idx));
    added++;
  }
  back(res, base(ev), `${added} jugador(es) añadido(s)${skipped.length ? ` · ya estaban: ${skipped.join(', ')}` : ''}`);
});

// Alta de un jugador con comprobación de fichas parecidas («¿Es X?»)
r.post('/:id/jugador', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const name = String(req.body.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!name) return back(res, base(ev), 'Escribe un nombre', true);
  const idx = people.nameIndex();
  const inEvent = key => C.players(ev.id).find(p => people.cmdKey(p, idx) === key);
  const by = req.user.username;
  const add = (key, { personKey = null, kind = 'manual', reason = 'confirmado al apuntar' } = {}) => {
    if (key && inEvent(I.resolve(key))) return back(res, base(ev), `${inEvent(I.resolve(key)).name} ya está apuntado`, true);
    const id = db.prepare('INSERT INTO cmd_players (event_id, name, person_key) VALUES (?, ?, ?)').run(ev.id, name, personKey).lastInsertRowid;
    const row = db.prepare('SELECT * FROM cmd_players WHERE id = ?').get(id);
    // Si el nombre escrito no lleva ya a esa ficha, se crea el vínculo (visible y reversible en Vincular)
    if (key && !personKey && people.cmdKey(row, idx) !== I.resolve(key)) I.link('n:' + name.toLowerCase(), key, { by, kind, reason });
    return back(res, base(ev), `${name} añadido`);
  };

  // Elegido de la lista o confirmado «Sí, es X»
  if (req.body.person_key) return add(String(req.body.person_key));

  // «No, es otra persona»
  if (req.body.confirm === 'new') {
    const cands = String(req.body.cands || '').split('|').filter(Boolean);
    const own = I.resolve('n:' + name.toLowerCase());
    for (const c of cands) if (I.resolve(c) !== own) I.markNotSame('n:' + name.toLowerCase(), c, by);
    // Mismo nombre exacto que otra persona: se le da una ficha propia
    const clash = cands.some(c => I.resolve(c) === own) || cands.some(c => people.cmdKey({ name }, idx) === I.resolve(c));
    return add(null, { personKey: clash ? 'p:' + Math.random().toString(36).slice(2, 10) : null });
  }

  const sug = people.suggest(name, { limit: 5 }).filter(x => x.score >= 0.75);
  const exact = sug.filter(x => x.score === 1);
  if (!sug.length) return add(null);
  if (exact.length === 1 && sug.length === 1) return add(exact[0].key, { kind: 'auto', reason: null }); // nombre idéntico a una sola ficha: se une solo
  // Hay parecidos: preguntar
  const gname = g => (g === 'commander' ? 'Commander' : melee.gameInfo(g).short);
  send(res, adminPage(req, `¿Quién es «${name}»?`, html`
    <p class="muted">Ya hay ${sug.length === 1 ? 'una ficha parecida' : 'fichas parecidas'}. Si es la misma persona, su historial y su liga quedan juntos.</p>
    <div class="askwho">${sug.map(x => html`<form method="post" action="${base(ev)}/jugador" class="whoopt">
      <input type="hidden" name="name" value="${name}"><input type="hidden" name="person_key" value="${x.key}">
      <div><b>${x.name}</b>${x.usernames.length ? html` <small class="muted">${x.usernames.map(u => '@' + u).join(' ')}</small>` : ''}
        <small class="muted">${x.events} evento${x.events === 1 ? '' : 's'} · ${x.games.map(gname).join(', ')} · ${x.why}</small></div>
      <button class="btn">Sí, es ${x.name}</button></form>`)}
      <form method="post" action="${base(ev)}/jugador" class="whoopt new"><input type="hidden" name="name" value="${name}"><input type="hidden" name="confirm" value="new">
        <input type="hidden" name="cands" value="${sug.map(x => x.key).join('|')}">
        <div><b>${name}</b> <small class="muted">jugador nuevo</small></div><button class="btn ghost">No, es otra persona</button></form></div>
    <p><a href="${base(ev)}">← Volver sin añadir</a></p>`));
});

r.post('/:id/importar', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  if (!ev.melee_tournament_id) return back(res, base(ev), 'Falta el ID del torneo de Melee', true);
  let list = [];
  try {
    const api = await melee.api.players(ev.melee_tournament_id);
    list = api.filter(p => p.Status !== 0 && !p.RemovalReason).map(p => ({
      name: p.PlayerName || p.DisplayName || p.Username, username: p.Username,
      key: p.UserIdentity || 'u:' + String(p.Username || '').toLowerCase(),
    }));
  } catch (e) {
    log('warn', `Importar Commander ${ev.id}: ${e.message}`);
    list = db.prepare('SELECT * FROM players WHERE tournament_id = ? AND status != 0').all(ev.melee_tournament_id)
      .map(p => ({ name: p.full_name || p.display_name || p.username, username: p.username, key: p.user_key }));
    if (!list.length) return back(res, base(ev), 'No se pudo leer Melee: ' + e.message, true);
  }
  const have = new Set(C.players(ev.id).map(p => p.user_key).filter(Boolean));
  const ins = db.prepare('INSERT INTO cmd_players (event_id, name, username, user_key) VALUES (?, ?, ?, ?)');
  let added = 0;
  for (const p of list) if (!have.has(p.key)) { ins.run(ev.id, p.name, p.username, p.key); added++; }
  back(res, base(ev), `Importados ${added} jugador(es) nuevos de ${list.length} inscritos en Melee`);
  // (los posibles duplicados con fichas hechas a mano se avisan en la lista de jugadores)
});

r.post('/:id/jugadores/:pid/drop', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.params.pid), ev.id);
  if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  const cur = C.currentRound(ev.id);
  const m = C.is2hg(ev) ? C.mateId(p.id) : null;
  for (const id of [p.id, m].filter(Boolean)) db.prepare('UPDATE cmd_players SET dropped_round = ? WHERE id = ?').run(p.dropped_round != null ? null : (cur ? cur.number : 0), id);
  if (ev.status === 'setup' && p.dropped_round == null) { const up = C.promoteWaitlist(ev.id); if (up.length) notifyPromoted(req, ev, up).catch(() => {}); }
  const mn = m ? ` y su pareja (${db.prepare('SELECT name FROM cmd_players WHERE id = ?').get(m).name})` : '';
  back(res, base(ev), p.dropped_round != null ? `${p.name}${mn} vuelve${mn ? 'n' : ''} a jugar` : `${p.name}${mn} hace${mn ? 'n' : ''} drop (no se ${mn ? 'les' : 'le'} emparejará más)`);
});

// Parejas de Dos Cabezas
r.post('/:id/pareja', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try { C.setMate(ev.id, req.body.a, req.body.b); back(res, base(ev) + '#parejas', 'Pareja hecha'); } catch (e) { back(res, base(ev) + '#parejas', e.message, true); }
});
r.post('/:id/pareja/quitar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try { C.unsetMate(ev.id, req.body.a); back(res, base(ev) + '#parejas', 'Pareja separada'); } catch (e) { back(res, base(ev) + '#parejas', e.message, true); }
});
r.post('/:id/pareja/auto', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try {
    const u = T.keep('deshacer', `Parejas automáticas en «${ev.name}»`, [{ table: 'cmd_players', where: 'event_id = ?', params: [ev.id] }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) + '#parejas' });
    const made = C.autoMates(ev.id, { random: !!req.body.random });
    back(res, T.withUndo(base(ev) + '#parejas', made.length ? u : null), made.length ? `${made.length} pareja(s): ${made.map(([a, b]) => `${a.name} y ${b.name}`).join(', ')}` : 'No había nadie más que juntar', !made.length);
  } catch (e) { back(res, base(ev) + '#parejas', e.message, true); }
});

// Móvil del jugador (por si alguien se hace pasar por otro)
const loadP = (req, ev) => db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.params.pid), ev.id);
r.post('/:id/jugadores/:pid/liberar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = loadP(req, ev); if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  C.releasePhone(ev.id, p.id); C.activity(ev.id, p.id, 'tienda', `móvil liberado por ${req.user.username}`, null);
  back(res, base(ev), `Móvil de ${p.name} liberado: el siguiente móvil que lo use se queda con él`);
});
r.post('/:id/jugadores/:pid/limpiar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = loadP(req, ev); if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  const u = T.keep('deshacer', `Comandante y mazo de ${p.name} (antes de borrarlos)`, [{ table: 'cmd_players', where: 'id = ?', params: [p.id] },
    { table: 'cmd_pods', where: 'proposed_by = ? AND reported = 0', params: [p.id] }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  C.clearPlayerData(ev.id, p.id); C.activity(ev.id, p.id, 'tienda', `comandante y mazo borrados por ${req.user.username}`, null);
  back(res, T.withUndo(base(ev), u), `Borrados el comandante y el mazo de ${p.name}`);
});
r.post('/:id/jugadores/:pid/resetear', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = loadP(req, ev); if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  const u = T.keep('deshacer', `Móvil, comandante y mazo de ${p.name} (antes de borrarlos)`, [{ table: 'cmd_players', where: 'id = ?', params: [p.id] },
    { table: 'cmd_pods', where: 'proposed_by = ? AND reported = 0', params: [p.id] }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  C.releasePhone(ev.id, p.id); C.clearPlayerData(ev.id, p.id);
  C.activity(ev.id, p.id, 'tienda', `móvil liberado y datos borrados por ${req.user.username}`, null);
  back(res, T.withUndo(base(ev), u), `${p.name}: móvil liberado y datos borrados`);
});
r.post('/:id/jugadores/:pid/llegada', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = loadP(req, ev); if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  C.setCheckin(ev.id, p.id, !p.checked_in_at);
  back(res, base(ev), p.checked_in_at ? `${p.name}: check-in quitado` : `${p.name} ha llegado ✓`);
});
r.post('/:id/checkin/drop', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try {
    const u = T.keep('deshacer', `Drop a los que no hicieron check-in en «${ev.name}»`, [{ table: 'cmd_players', where: 'event_id = ? AND dropped_round IS NULL AND checked_in_at IS NULL', params: [ev.id] }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
    const n = C.dropAbsent(ev.id); back(res, T.withUndo(base(ev), n ? u : null), `${n} jugador(es) sin check-in pasan a drop`);
  } catch (e) { back(res, base(ev), e.message, true); }
});
r.get('/:id/checkin-qr', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const url = absUrl(req, `/commander/${ev.id}/checkin?c=${C.checkinCode(ev.id)}`);
  send(res, html`${head('Check-in ' + ev.name, require('../db').settings())}<body class="printsheet checkin-print">
    <div class="noprint bar"><button class="btn" onclick="print()">Imprimir</button></div>
    <div class="ckp"><p class="ckp-k">Check-in</p><h1>${ev.name}</h1><p class="ckp-s">Escanea al llegar a la tienda</p>
      <img src="/qr.svg?d=${encodeURIComponent(url)}" alt="QR de check-in"><p class="ckp-u">${url}</p>
      <p class="ckp-f">Elige tu nombre y pulsa «Estoy aquí». Sin check-in no entras en la ronda 1.</p></div></body></html>`);
});

r.post('/:id/jugadores/:pid/bloquear', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = loadP(req, ev); if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  C.setPhoneLock(ev.id, p.id, !p.phone_locked);
  C.activity(ev.id, p.id, 'tienda', `${p.phone_locked ? 'desbloqueado' : 'bloqueado'} por ${req.user.username}`, null);
  back(res, base(ev), p.phone_locked ? `${p.name} puede volver a usar el móvil` : `${p.name} ya no puede hacer cambios desde el móvil`);
});

r.post('/:id/jugadores/:pid/borrar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const used = db.prepare('SELECT 1 FROM cmd_seats WHERE player_id = ?').get(Number(req.params.pid));
  if (used) return back(res, base(ev), 'Ya ha jugado: usa Drop', true);
  const pl = db.prepare('SELECT name FROM cmd_players WHERE id = ?').get(Number(req.params.pid)) || {};
  req.trashId = T.removeWith(`${pl.name || 'Jugador'} en «${ev.name}»`, [{ table: 'cmd_players', where: 'id = ? AND event_id = ?', params: [Number(req.params.pid), ev.id], deep: true }],
    () => db.prepare('DELETE FROM cmd_players WHERE id = ? AND event_id = ?').run(Number(req.params.pid), ev.id), { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  if (ev.status === 'setup') { const up = C.promoteWaitlist(ev.id); if (up.length) notifyPromoted(req, ev, up).catch(() => {}); }
  back(res, T.withUndo(base(ev), req.trashId), 'Jugador quitado');
});

r.post('/:id/jugadores/:pid/datos', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.params.pid), ev.id);
  if (!p) return back(res, base(ev), 'Jugador no encontrado', true);
  const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!name) return back(res, base(ev), 'El nombre no puede estar vacío', true);
  // La ficha no cambia al editar el nombre o el nick: se fija antes la que tenía
  const keep = p.person_key || people.cmdKey(p);
  db.prepare('UPDATE cmd_players SET name = ?, username = ?, person_key = ? WHERE id = ?').run(name, String(req.body.username || '').trim().slice(0, 40) || null, keep, p.id);
  if (req.body.pay) C.setPaid(ev.id, p.id, req.body.pay !== 'no', req.body.pay === 'no' ? null : req.body.pay, req.user && req.user.username);
  back(res, base(ev), `${name}: guardado`);
});
r.post('/:id/jugadores/:pid/pago', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const on = req.body.paid === '1';
  const method = ['efectivo', 'tarjeta', 'bizum', 'web', 'otro'].includes(req.body.method) ? req.body.method : null;
  C.setPaid(ev.id, Number(req.params.pid), on, method, req.user && req.user.username);
  const p = db.prepare('SELECT name FROM cmd_players WHERE id = ?').get(Number(req.params.pid));
  back(res, base(ev) + '#pagos', p ? `${p.name}: ${on ? `pagado${method ? ' (' + method + ')' : ''}` : 'sin pagar'}` : 'Hecho');
});
r.post('/:id/espera/:pid/subir', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ? AND waitlist = 1').get(Number(req.params.pid), ev.id);
  if (!p) return back(res, base(ev), 'No está en la lista de espera', true);
  db.prepare('UPDATE cmd_players SET waitlist = 0, dropped_round = NULL WHERE id = ?').run(p.id);
  notifyPromoted(req, ev, [p]).catch(() => {});
  back(res, base(ev), `${p.name} pasa a jugador`);
});
r.post('/:id/espera/:pid/quitar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const pl = db.prepare('SELECT name FROM cmd_players WHERE id = ? AND event_id = ? AND waitlist = 1').get(Number(req.params.pid), ev.id) || {};
  const u = T.removeWith(`${pl.name || 'Jugador'} de la lista de espera de «${ev.name}»`, [{ table: 'cmd_players', where: 'id = ? AND event_id = ? AND waitlist = 1', params: [Number(req.params.pid), ev.id], deep: true }],
    () => db.prepare('DELETE FROM cmd_players WHERE id = ? AND event_id = ? AND waitlist = 1').run(Number(req.params.pid), ev.id), { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  back(res, T.withUndo(base(ev), u), 'Quitado de la lista de espera');
});

r.post('/:id/emparejar', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const pay = C.paymentStats(ev.id);
  if (pay && pay.unpaid.length && !C.currentRound(ev.id) && !req.body.force_pay) {
    return back(res, base(ev), `Hay ${pay.unpaid.length} ${pay.unpaid.length === 1 ? 'jugador' : 'jugadores'} sin pagar: ${pay.unpaid.slice(0, 8).map(p => p.name).join(', ')}${pay.unpaid.length > 8 ? '…' : ''}. Márcalos como pagados, dales de baja o marca «Empezar aunque haya jugadores sin pagar».`, true);
  }
  const bc = C.budgetCheck(ev.id);
  if (bc && !C.currentRound(ev.id) && (bc.missing.length || bc.over.length) && !req.body.force) {
    return back(res, base(ev), `Antes de empezar: ${[bc.overBudget.length ? `${bc.overBudget.length} mazos por encima del presupuesto` : '', bc.overBracket.length ? `${bc.overBracket.length} por encima del bracket` : '', bc.illegal.length ? `${bc.illegal.length} no legales` : '', bc.missing.length ? `${bc.missing.length} sin validar` : ''].filter(Boolean).join(', ')}. Revísalo o marca «Emparejar aunque…».`, true);
  }
  try {
    // Reglamento 1D6: si nadie ha tirado el dado del desempate, se tira al empezar
    const rolled = C.isD6(ev) && !ev.d6_crit ? C.rollD6(ev.id) : null;
    const out = C.pairNextRound(ev.id);
    await notifyRound(req, C.getEvent(ev.id));
    back(res, base(ev), `${rolled ? `Dado del desempate: ${rolled} · ${require('../../public/tiebreak').CRIT[rolled].name}. ` : ''}Ronda ${out.round}: ${out.pods} mesas${out.bye ? ` · descansa ${out.bye}` : ''}${out.repeats ? ` (${out.repeats} parejas repiten rival: se prioriza juntar por puntos)` : ', sin repetir rivales'}`);
  } catch (e) { back(res, base(ev), e.message, true); }
});

r.post('/:id/final', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  if (!ev.final_top4) return back(res, base(ev), 'Este torneo no tiene mesa final (actívala en Configuración si la quieres)', true);
  try { C.pairFinal(ev.id); await notifyRound(req, C.getEvent(ev.id)); back(res, base(ev), 'Mesa final creada'); }
  catch (e) { back(res, base(ev), e.message, true); }
});

r.post('/:id/deshacer', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try { C.undoLastRound(ev.id); back(res, base(ev), 'Ronda deshecha'); } catch (e) { back(res, base(ev), e.message, true); }
});

// Historial completo del contador de vidas de una mesa (para resolver dudas)
r.get('/:id/mesa/:pod/historial', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  // L: contador de vidas (arriba)
  let items;
  try { items = L.history(ev.id, Number(req.params.pod), 2000); } catch (e) { return res.redirect(base(ev) + '?err=' + encodeURIComponent(e.message)); }
  const t = ms => new Date(ms).toLocaleString('es-ES', { timeZone: require('../config').tz, hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit' });
  const pod = db.prepare('SELECT table_number FROM cmd_pods WHERE id = ?').get(Number(req.params.pod));
  res.send(String(adminPage(req, `Historial · mesa ${pod ? pod.table_number : ''}`, html`
    <p><a href="${base(ev)}#pod-${Number(req.params.pod)}">← Volver al torneo</a> · <a href="/commander/${ev.id}/vidas?mesa=${Number(req.params.pod)}" target="_blank">Abrir el contador</a></p>
    <p class="small muted">Cada fila es un apunte: los toques seguidos de una misma persona sobre el mismo contador se juntan (si daban 5 y quitaban 1, queda −4). Lo tachado se deshizo. Hora de la última modificación de cada apunte; «quién» es el móvil que lo anotó.</p>
    ${items.length ? html`<div class="tablewrap"><table class="tbl"><thead><tr><th>Hora</th><th>Cambio</th><th class="num">Anotado por</th></tr></thead><tbody>
      ${items.map(h => html`<tr class="${h.undone ? 'dim' : ''}"><td class="nowrap small">${t(h.updated || h.at)}</td><td>${h.undone ? html`<s>${h.txt}</s>` : h.kind === 'kill' || h.kind === 'finish' ? html`<b>${h.txt}</b>` : h.txt}</td><td class="small muted num">${h.by}</td></tr>`)}
    </tbody></table></div>` : html`<p class="muted">Sin cambios todavía.</p>`}
    ${(() => { const rs = L.ratingsOf(Number(req.params.pod)); return rs.length ? html`<section class="panel"><h2>Valoraciones de la partida</h2><ul>${rs.map(r => html`<li><b>${r.name || '—'}</b>: ${r.fun ? '★'.repeat(r.fun) : 'sin nota'}${r.card ? html` · carta de la partida: ${r.card}` : ''}${r.comment ? html` · «${r.comment}»` : ''}</li>`)}</ul></section>` : ''; })()}`)));
});

r.post('/:id/mesa/:pod', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const pod = db.prepare(`SELECT pd.id FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id WHERE pd.id = ? AND r.event_id = ?`).get(Number(req.params.pod), ev.id);
  if (!pod) return back(res, base(ev), 'Mesa no encontrada', true);
  let result = String(req.body.result || '');
  if (result === 'places') {
    const places = {};
    for (const [k, v] of Object.entries(req.body)) if (k.startsWith('place_')) places[Number(k.slice(6))] = v ? Number(v) : null;
    result = { places };
  }
  try { C.reportPod(pod.id, result); res.redirect(result === 'clear' ? `${base(ev)}#pod-${pod.id}` : `${base(ev)}?guardada=${pod.id}#pod-${pod.id}`); } catch (e) { back(res, base(ev), e.message, true); }
});

r.post('/:id/mesa/:pod/propuesta', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const pod = db.prepare(`SELECT pd.id FROM cmd_pods pd JOIN cmd_rounds r ON r.id = pd.round_id WHERE pd.id = ? AND r.event_id = ?`).get(Number(req.params.pod), ev.id);
  if (!pod) return back(res, base(ev), 'Mesa no encontrada', true);
  try {
    if (req.body.accion === 'confirmar') C.confirmProposal(pod.id); else C.clearProposal(pod.id);
    res.redirect(base(ev));
  } catch (e) { back(res, base(ev), e.message, true); }
});

r.post('/:id/confirmar-todas', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const cur = C.currentRound(ev.id);
  const list = cur ? db.prepare('SELECT id FROM cmd_pods WHERE round_id = ? AND reported = 0 AND proposed_at IS NOT NULL').all(cur.id) : [];
  const ids = list.map(p => p.id), qs = ids.map(() => '?').join(',');
  const u = ids.length ? T.keep('deshacer', `Confirmar ${ids.length} resultado(s) propuestos en «${ev.name}»`, [{ table: 'cmd_pods', where: `id IN (${qs})`, params: ids },
    { table: 'cmd_seats', where: `pod_id IN (${qs})`, params: ids }, { table: 'cmd_kills', where: `pod_id IN (${qs})`, params: ids }], { by: (req.user && req.user.username), area: 'Commander', href: base(ev) }) : null;
  for (const p of list) C.confirmProposal(p.id);
  back(res, T.withUndo(base(ev), u), `${list.length} resultados confirmados`);
});

r.post('/:id/jugadores/:pid/mazo', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  try { C.setDeck(ev.id, Number(req.params.pid), req.body.deck); } catch (e) { return back(res, base(ev), e.message, true); }
  res.redirect(base(ev));
});

r.get('/:id/jugadores/:pid/mazo-detalle', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.params.pid), ev.id);
  if (!p) return res.status(404).send('Jugador no encontrado');
  let d = null; try { d = JSON.parse(p.deck_detail || 'null'); } catch { d = null; }
  const over = ev.budget_cents && p.deck_value_cents != null && p.deck_value_cents > ev.budget_cents;
  const eur = v => (v == null ? '—' : (v).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' }));
  send(res, adminPage(req, `Mazo de ${p.name}`, html`
    <p><a href="${base(ev)}">← ${ev.name}</a></p>
    ${d ? html`<div class="stats"><div><b class="${over ? 'warn' : 'ok'}">${eur(d.counted)}</b><span>cuenta para el presupuesto${ev.budget_cents ? ` (${money(ev.budget_cents)})` : ''}</span></div>
      <div><b>${eur(d.total)}</b><span>valor total</span></div><div><b class="${d.cards === 100 ? '' : 'warn'}">${d.cards}</b><span>cartas</span></div>
      <div><b>${d.commander || '—'}</b><span>comandante</span></div></div>
      ${d.legality ? html`<div class="flash ${d.legality.ok ? '' : 'err'}">${d.legality.ok ? html`✔ Mazo legal en Commander` : html`<b>Mazo no legal:</b><ul class="legal">${d.legality.problems.map(p => html`<li>${p.msg}</li>`)}</ul>`}</div>` : ''}
      ${d.bracket ? bracketBox(d.bracket, ev.bracket_max) : ''}
      ${d.commanderHow === 'deducido' ? html`<div class="flash ${d.commanderSure ? '' : 'err'}">Comandante deducido por colores y posición: <b>${d.commander}</b>${d.commanderSure ? '' : ' (no es seguro)'}. Si no es, escribe «Commander» encima de su línea y guarda otra vez.</div>` : ''}
      ${d.notes && d.notes.length ? html`<div class="flash">${d.notes.map((n, i) => html`${i ? html`<br>` : ''}${n}`)}</div>` : ''}
      ${d.missing && d.missing.length ? html`<div class="flash err">Cartas no encontradas: ${d.missing.join(', ')}</div>` : ''}
      ${d.noPrice && d.noPrice.length ? html`<div class="flash">Sin precio en euros: ${d.noPrice.join(', ')}</div>` : ''}
      <p class="small muted">Validado ${p.deck_value_at}. Precio de la versión más barata de cada carta.</p>
      <div class="tablewrap"><table class="tbl"><thead><tr><th class="num">Cant.</th><th>Carta</th><th>Edición</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>
        ${d.lines.map(l => html`<tr class="${l.c ? 'cmdrow' : ''}"><td class="num">${l.q}</td><td>${l.n}${l.c ? html` <span class="pill">comandante</span>` : ''}</td><td class="muted">${(l.s || '').toUpperCase()}</td>
          <td class="num">${eur(l.u)}</td><td class="num">${eur(l.t)}</td></tr>`)}</tbody></table></div>`
    : html`<p class="muted">Este jugador aún no ha validado su mazo.</p>`}
    <section class="panel"><h2>${d ? 'Cambiar la lista del mazo' : 'Añadir la lista del mazo'}</h2>
      <p class="small muted">Elige un mazo preconstruido y cambia lo que haga falta, o pega la lista. Al guardar se calcula su valor${ev.budget_cents ? ' y se compara con el presupuesto' : ''}.</p>
      <form method="post" action="${base(ev)}/jugadores/${p.id}/mazo-detalle" class="stack">
        <div class="precon" data-precons="deck-list"></div>
        <textarea name="list" id="deck-list" rows="12" placeholder="Pega aquí la lista del jugador">${p.deck_list || ''}</textarea>
        <button class="btn">Guardar lista</button><small class="muted">Puede tardar unos segundos la primera vez.</small></form></section>
    <script src="/static/precons.js"></script>`));
});

r.post('/:id/jugadores/:pid/mazo-detalle', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const p = db.prepare('SELECT * FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.params.pid), ev.id);
  if (!p) return res.status(404).send('Jugador no encontrado');
  const url = `${base(ev)}/jugadores/${p.id}/mazo-detalle`;
  try {
    const result = await deckvalue.value(String(req.body.list || ''));
    const clash = C.deckClashMsg(ev.id, p.id, result.commander);
    if (clash) throw new Error(clash);
    const counted = C.setDeckValue(ev.id, p.id, result, req.body.list);
    const eur = counted.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
    back(res, url, ev.budget_cents ? `Lista guardada: ${eur} para el presupuesto` : `Lista guardada (valor ${eur})`);
  } catch (e) { back(res, url, e.message, true); }
});

r.post('/:id/recalcular-mazos', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const list = db.prepare("SELECT * FROM cmd_players WHERE event_id = ? AND deck_list IS NOT NULL AND deck_list != ''").all(ev.id);
  let n = 0, errors = 0;
  for (const p of list) {
    try { C.setDeckValue(ev.id, p.id, await deckvalue.value(p.deck_list), p.deck_list); n++; } catch { errors++; }
  }
  back(res, base(ev), `${n} mazos recalculados con los precios de hoy${errors ? ` (${errors} con error)` : ''}`, errors > 0 && n === 0);
});

r.post('/:id/duplicar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const id = C.duplicateEvent(ev.id, !!req.body.players);
  back(res, `/admin/commander/${id}`, 'Evento duplicado: revisa fecha y nombre');
});

r.post('/:id/premio', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  if (!feature('prizes')) return back(res, base(ev), 'Función de premios desactivada', true);
  db.prepare('INSERT INTO prizes (tournament_id, cmd_event_id, cmd_player_id, label, kind, amount_cents) VALUES (0, ?, ?, ?, ?, ?)')
    .run(ev.id, Number(req.body.player) || null, String(req.body.label || '').slice(0, 200), req.body.kind || 'otro', toCents(req.body.amount) || 0);
  res.redirect(base(ev));
});
r.post('/:id/premio/:pid/borrar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const u = T.removeWith(`Premio apuntado en «${ev.name}»`, [{ table: 'prizes', where: 'id = ? AND cmd_event_id = ?', params: [Number(req.params.pid), ev.id] }],
    () => db.prepare('DELETE FROM prizes WHERE id = ? AND cmd_event_id = ?').run(Number(req.params.pid), ev.id), { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  back(res, T.withUndo(base(ev), u), 'Premio borrado');
});

r.post('/:id/cambiar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const rd = db.prepare('SELECT * FROM cmd_rounds WHERE id = ? AND event_id = ?').get(Number(req.body.round), ev.id);
  if (!rd) return back(res, base(ev), 'Ronda no encontrada', true);
  try { C.swapPlayers(rd.id, Number(req.body.a), Number(req.body.b)); back(res, base(ev), 'Jugadores intercambiados'); }
  catch (e) { back(res, base(ev), e.message, true); }
});

// Informe del evento: asistencia, duración real de las rondas, jugadores lentos, mesas por tiempo, juez y encuesta de brackets
r.get('/:id/informe', (req, res) => {
  const ev = C.getEvent(Number(req.params.id)); if (!ev) return res.redirect('/admin/commander');
  const R = require('../cmdstats').eventReport(ev.id);
  const n = R.night;
  res.send(String(adminPage(req, `Informe · ${ev.name}`, html`<p><a href="${base(ev)}">← ${ev.name}</a></p>
    <div class="stats"><div><b>${R.played}</b><span>jugadores</span></div><div><b>${R.checkedIn}</b><span>con check-in</span></div><div><b>${R.dropped}</b><span>drops</span></div>
      ${R.waitlist ? html`<div><b>${R.waitlist}</b><span>en lista de espera</span></div>` : ''}${R.paid != null ? html`<div><b>${R.paid}</b><span>pagados</span></div>` : ''}<div><b>${R.judge.length}</b><span>llamadas a juez</span></div></div>
    <section class="panel"><h2>Rondas</h2><div class="tablewrap"><table class="tbl"><thead><tr><th>Ronda</th><th class="num">Mesas</th><th class="num">Duración real</th><th class="num">Media por mesa</th><th class="num">Previsto</th><th class="num">Por tiempo</th></tr></thead><tbody>
      ${R.rounds.map(rd => html`<tr><td>${rd.kind === 'final' ? 'Mesa final' : `Ronda ${rd.number}`}</td><td class="num">${rd.reported}/${rd.pods}</td><td class="num ${rd.mins != null && rd.mins > ev.round_minutes ? 'strong' : ''}">${rd.mins != null ? `${rd.mins} min` : '—'}</td>
        <td class="num">${rd.podMins != null ? `${rd.podMins} min` : '—'}</td><td class="num">${ev.round_minutes} min</td><td class="num">${rd.overtime || ''}</td></tr>`)}</tbody></table></div>
      <p class="small muted">Duración real: desde que se emparejó la ronda hasta el último resultado. «Por tiempo»: mesas que acabaron con turnos extra, muerte súbita o después del reloj.</p></section>
    <div class="cols">
      <section class="panel"><h2>Turnos más lentos</h2>${R.slow.length ? html`<ol>${R.slow.map(t => html`<li><b>${t.name}</b> · media ${L.mmss(t.avg)} · el más largo ${L.mmss(t.max)} (${t.n} turnos)</li>`)}</ol>` : html`<p class="muted">Sin datos: usad «Pasar turno» en el contador.</p>`}
        ${R.fast.length ? html`<h3>Los más rápidos</h3><ol>${R.fast.map(t => html`<li>${t.name} · media ${L.mmss(t.avg)}</li>`)}</ol>` : ''}</section>
      <section class="panel"><h2>Encuesta de brackets</h2>${R.votes.length ? html`<table class="tbl"><thead><tr><th>Jugador</th><th>Comandante</th><th class="num">Más fuerte</th><th class="num">Más flojo</th><th class="num">Votos</th></tr></thead><tbody>
        ${R.votes.map(v => html`<tr class="${v.up >= 2 ? 'warnrow' : ''}"><td>${v.name}</td><td>${v.deck || ''}${v.deck_bracket ? html` <small class="muted">(B${v.deck_bracket})</small>` : ''}</td><td class="num strong">${v.up}</td><td class="num">${v.down}</td><td class="num">${v.n}</td></tr>`)}</tbody></table>`
        : html`<p class="muted">Nadie ha señalado ningún mazo.</p>`}<p class="small muted">Al acabar la mesa, cada jugador puede decir en el contador si los mazos de sus rivales cuadraban con el bracket.</p></section>
    </div>
    ${n ? html`<section class="panel"><h2>La noche</h2><ul>
      ${n.kills ? html`<li>Más eliminaciones: <b>${n.kills.name}</b> (${n.kills.n})</li>` : ''}${n.cmdDmg ? html`<li>Más daño de comandante: <b>${n.cmdDmg.name}</b> (${n.cmdDmg.n})</li>` : ''}
      ${n.longest ? html`<li>Partida más larga: mesa ${n.longest.table} de la ronda ${n.longest.round}, ${n.longest.mins} min</li>` : ''}${n.comeback ? html`<li>Remontada: <b>${n.comeback.name}</b> ganó con ${n.comeback.life} ${n.comeback.life === 1 ? 'vida' : 'vidas'}</li>` : ''}</ul></section>` : ''}
    ${R.judge.length ? html`<section class="panel"><h2>Llamadas a juez</h2><ul>${R.judge.map(j => html`<li>Mesa ${j.tn} · ${localAt(j.at)}${j.bn ? ` · ${j.bn}` : ''}${j.resolved_at ? html` · <small class="muted">atendida ${localAt(j.resolved_at)}</small>` : html` · <b>sin atender</b>`}</li>`)}</ul></section>` : ''}`)));
});
// Llamadas a juez desde el contador de vidas
function judgeBox(ev) {
  const calls = L.judgeCalls(ev.id, true);
  if (!calls.length) return '';
  return String(html`<section class="panel judgepanel" role="alert"><h2>Llaman a un juez</h2>${calls.map(c => html`<div class="payrow"><span><b>Mesa ${c.tn}</b>${c.bn ? html` · avisa ${c.bn}` : ''} <small class="muted">${localAt(c.at)}</small></span>
    <form method="post" action="${base(ev)}/juez/${c.id}" class="inline"><button class="btn small">Atendido</button></form></div>`)}</section>`);
}
r.get('/:id/juez', (req, res) => { const ev = C.getEvent(Number(req.params.id)); if (!ev) return res.status(404).end(); res.set('Cache-Control', 'no-store').send(judgeBox(ev)); });
r.post('/:id/juez/:call', (req, res) => {
  const ev = C.getEvent(Number(req.params.id)); if (!ev) return res.redirect('/admin/commander');
  L.resolveJudge(Number(req.params.call), (req.user && req.user.username) || 'tienda');
  res.redirect(base(ev));
});
r.post('/:id/timer', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const cur = C.currentRound(ev.id);
  if (!cur) return back(res, base(ev), 'No hay ronda', true);
  if (!req.body.stop && (ev.status === 'finished' || C.roundComplete(cur.id))) return back(res, base(ev), 'La ronda ya está terminada', true);
  const end = req.body.stop ? null : new Date(Date.now() + (Math.min(Math.max(Number(req.body.minutes) || ev.round_minutes, 1), 300)) * 60000).toISOString();
  db.prepare('UPDATE cmd_rounds SET timer_end = ? WHERE id = ?').run(end, cur.id);
  if (end) { try { require('../push').timerStarted(ev.id, Math.round((new Date(end) - Date.now()) / 60000)); } catch (e) { log('warn', 'Avisos al móvil: ' + e.message); } }
  res.redirect(base(ev));
});

r.post('/:id/terminar', async (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const cur = C.currentRound(ev.id);
  if (cur && !C.roundComplete(cur.id)) return back(res, base(ev), 'Faltan resultados', true);
  C.finishEvent(ev.id);
  await notifyFinal(req, ev);
  back(res, base(ev), 'Torneo terminado');
});
r.post('/:id/reabrir', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  db.prepare("UPDATE cmd_events SET status = ? WHERE id = ?").run(C.currentRound(ev.id) ? 'running' : 'setup', ev.id);
  back(res, base(ev), 'Reabierto');
});
r.post('/:id/borrar', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const u = T.removeWith(`Torneo «${ev.name}»`, [{ table: 'cmd_events', where: 'id = ?', params: [ev.id], deep: true }, { table: 'prizes', where: 'cmd_event_id = ?', params: [ev.id] }],
    () => db.prepare('DELETE FROM cmd_events WHERE id = ?').run(ev.id), { by: (req.user && req.user.username), area: 'Commander', href: base(ev) });
  back(res, T.withUndo('/admin/commander', u), 'Evento borrado');
});

// Hoja imprimible de mesas de la ronda actual (y clasificación)
r.get('/:id/imprimir', (req, res) => {
  const ev = loadEv(req, res); if (!ev) return;
  const cur = C.currentRound(ev.id);
  const pods = cur ? C.podsOfRound(cur.id) : [];
  const byName = pods.flatMap(p => p.players.map(x => ({ name: x.name, table: p.table_number, seat: x.seat }))).sort((a, b) => a.name.localeCompare(b.name));
  send(res, html`${head('Mesas ' + ev.name, require('../db').settings())}<body class="printsheet">
    <div class="noprint bar"><button class="btn" onclick="print()">Imprimir</button></div>
    <div class="ps"><h1>${ev.name} · ${cur ? (cur.kind === 'final' ? 'Mesa final' : `Ronda ${cur.number}`) : 'sin rondas'}</h1>
    <h2>Por mesa</h2><div class="ps-pods">${pods.map(p => html`<div class="ps-pod"><b>Mesa ${p.table_number}</b>${p.players.map(x => html`<div>${x.seat}º ${x.name}</div>`)}</div>`)}</div>
    <h2>Por nombre</h2><table class="ps-names">${byName.map(x => html`<tr><td>${x.name}</td><td>Mesa ${x.table}</td><td>${x.seat === 1 ? 'Empieza' : `Juega ${x.seat}º`}</td></tr>`)}</table></div></body></html>`);
});

module.exports = r;
