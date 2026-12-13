'use strict';
// Sorteo de sobres: configurar (sobres, reglas de tickets), tocar tickets a mano, girar, deshacer e histórico
const express = require('express');
const RF = require('../raffle');
const { html, adminPage } = require('../views/html');
const config = require('../config');

const r = express.Router();
const RF_DEF = () => require('../db').settings().raffle_default === 'pity';
const when = ms => new Date(ms).toLocaleString('es-ES', { timeZone: config.tz, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
const back = (res, id, msg, err = false) => res.redirect(`/admin/sorteo/${id}?${err ? 'err' : 'ok'}=${encodeURIComponent(msg)}`);

// Histórico y sorteos
r.get('/sorteo', (req, res) => {
  const h = RF.history();
  const lastOf = new Map(); for (const d of h) if (!lastOf.has(d.raffle_id) || d.n > (h.find(x => x.id === lastOf.get(d.raffle_id)) || {}).n) lastOf.set(d.raffle_id, d.id);
  const people = require('../people');
  const bal = [...RF.balances()].filter(([, n]) => n > 0).map(([k, n]) => ({ k, n, name: people.publicName(k) })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const led = RF.ledger(null, 40);
  res.send(String(adminPage(req, 'Sorteos de sobres', html`
    <section class="panel" id="tickets"><h2>Tickets pendientes</h2>
      <p class="small muted">Los tickets que le sobran a cada jugador al acabar un sorteo se guardan aquí, y los sorteos con «Sumar los tickets pendientes» los usan. También puedes dar o quitar tickets a cualquiera (por venir a una actividad, por una promo…).</p>
      <form method="post" action="/admin/sorteo/tickets" class="aform rf-give">
        <label>Jugador<span class="ppick"><input class="person-pick" data-field="pkey" name="label" placeholder="Busca su ficha" autocomplete="off" required><input type="hidden" name="pkey"></span></label>
        <label>Tickets<input name="n" type="number" min="-999" max="999" value="1" required></label>
        <label>Motivo<input name="reason" maxlength="120" placeholder="Por venir al evento de presentación"></label>
        <button class="btn">Guardar</button></form>
      ${bal.length ? html`<div class="tablewrap"><table class="tbl"><thead><tr><th>Jugador</th><th class="num">Tickets</th></tr></thead><tbody>
        ${bal.map(b => html`<tr><td><a href="/admin/jugadores/${encodeURIComponent(b.k)}">${b.name}</a></td><td class="num"><b>${b.n}</b></td></tr>`)}</tbody></table></div>` : html`<p class="muted">Nadie tiene tickets pendientes.</p>`}
      ${led.length ? html`<details class="rf-led"><summary>Últimos movimientos</summary><ul class="clist">${led.map(l => html`<li><b>${l.delta > 0 ? '+' : ''}${l.delta}</b> ${people.publicName(l.pkey)} <small class="muted">· ${l.reason || ''} · ${l.at ? l.at.slice(0, 16).replace('T', ' ') : ''}${l.by_user ? ` · ${l.by_user}` : ''}</small></li>`)}</ul></details>` : ''}
    </section>
    <section class="panel"><h2>Premios sorteados</h2><p class="small muted">El sorteo se abre desde cada torneo (botón «Sorteo de sobres» en su página del admin). Aquí está el histórico de premios.</p>
      ${h.length ? html`<div class="tablewrap"><table class="tbl"><thead><tr><th>Cuándo</th><th>Sorteo</th><th>Premio</th><th>Para</th><th></th></tr></thead><tbody>
        ${h.map(d => html`<tr><td class="nowrap">${when(d.at)}</td><td><a href="/admin/sorteo/${d.raffle_id}">${d.title}</a></td><td>${(d.prize || 'sobre').replace(/^\w/, c => c.toUpperCase())} nº ${d.n}</td><td><b>${d.name}</b> <small class="muted">(tenía ${d.tickets_before} ${d.tickets_before === 1 ? 'ticket' : 'tickets'})</small></td>
          <td class="nowrap">${lastOf.get(d.raffle_id) === d.id ? html`<form method="post" action="/admin/sorteo/${d.raffle_id}/deshacer" class="inline" onsubmit="return confirm('¿Deshacer esta tirada? ${d.name} recupera sus tickets.')"><input type="hidden" name="volver" value="lista"><button class="btn small ghost">Deshacer</button></form>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<p class="muted">Aún no se ha sorteado nada.</p>`}</section>`)));
});
r.post('/sorteo/tickets', (req, res) => {
  const to = /^\/admin\/[\w\/%:#.-]*$/.test(String(req.body.back || '')) ? String(req.body.back) : '/admin/sorteo#tickets';
  const [path, hash] = to.split('#');
  try { RF.give(req.body.pkey, req.body.n, req.body.reason, req.user && req.user.username); res.redirect(`${path}?ok=${encodeURIComponent('Tickets guardados')}${hash ? '#' + hash : ''}`); }
  catch (e) { res.redirect(`${path}?err=${encodeURIComponent(e.message)}${hash ? '#' + hash : ''}`); }
});
r.post('/sorteo/nuevo', (req, res) => {
  const ref = String(req.body.ref || '');
  if (!/^(c|t):\d+$/.test(ref)) return res.redirect('/admin/sorteo?err=' + encodeURIComponent('Torneo no válido'));
  const ex = RF.forRef(ref).find(x => x.status !== 'done');
  if (ex && !req.body.otro) return res.redirect(`/admin/sorteo/${ex.id}`);
  try { res.redirect(`/admin/sorteo/${RF.create(ref, req.user && req.user.username)}`); } catch (e) { res.redirect('/admin/sorteo?err=' + encodeURIComponent(e.message)); }
});
r.get('/sorteo/:id(\\d+)', (req, res) => {
  const id = Number(req.params.id), rf = RF.get(id);
  if (!rf) return res.redirect('/admin/sorteo');
  const src = RF.source(rf.ref) || {};
  const rules = RF.rulesOf(rf), es = RF.entries(id), ds = RF.draws(id), st = ds.length > 0;
  const pool = es.filter(e => !e.excluded && e.tickets > 0), total = pool.reduce((n, e) => n + e.tickets, 0);
  res.send(String(adminPage(req, rf.title, html`
    <p>${src.href ? html`<a href="${src.href}">← ${src.name}</a> · ` : ''}<a href="/admin/sorteo">Histórico de sorteos</a></p>
    <section class="panel rf-top">
      <div><b class="rf-big">${ds.length} / ${rf.packs}</b> ${rf.prize || 'sobres'} sorteados · ${pool.length} jugadores con ${total} tickets</div>
      <div class="rf-acts"><a class="jbtn" href="/admin/sorteo/${id}/pantalla" target="_blank">Abrir la ruleta para girar (en la tele) ↗</a>
        ${ds.length < rf.packs ? html`<form method="post" action="/admin/sorteo/${id}/girar" class="inline"><button class="btn">Girar aquí</button></form>` : ''}
        ${ds.length ? html`<form method="post" action="/admin/sorteo/${id}/deshacer" class="inline" onsubmit="return confirm('¿Deshacer la última tirada? El ganador recupera sus tickets.')"><button class="btn ghost">Deshacer la última tirada</button></form>
          <form method="post" action="/admin/sorteo/${id}/reiniciar" class="inline" onsubmit="return confirm('¿Empezar el sorteo de cero? Se deshacen las ${ds.length} tiradas y todos recuperan sus tickets. Queda apuntado en la auditoría.')"><button class="btn ghost danger">Empezar de cero</button></form>` : ''}</div>
      <p class="small muted">Si la ruleta va en otra pantalla, esta solo la muestra (sin botón): <a href="/sorteo/${id}" target="_blank">/sorteo/${id}</a>. Cada tirada reparte un ${rf.prize || 'sobre'}. ${rf.pity === 2 ? 'Piedad acumulativa de 1 vale: al que le toca canjea sus vales y vuelve a 1; los demás guardan 1 vale más para el próximo torneo (los tickets por victoria solo valen para este sorteo).' : rf.pity ? 'Piedad acumulativa: al que le toca pierde todos sus vales y sigue con 1 participación; los demás guardan sus vales para el próximo torneo.' : rf.mode === 'remove' ? 'Al que le toca sale de la ruleta.' : 'Al que le toca se le quedan los tickets en 1 (gasta todos menos uno) y sigue participando.'}</p>
    </section>
    ${ds.length ? html`<section class="panel"><h2>Premios</h2><ol class="rf-wins">${ds.map(d => html`<li><b>${d.name}</b> <small class="muted">· ${when(d.at)} · tenía ${d.tickets_before} ${d.tickets_before === 1 ? 'ticket' : 'tickets'}${d.by_user ? ` · giró ${d.by_user}` : ''}</small></li>`)}</ol></section>` : ''}
    <section class="panel"><h2>Configuración</h2>
      ${!st ? html`<div class="rf-preset ${rf.pity ? 'on' : ''}"><div><b>Piedad acumulativa</b><small>1 participación base · +1 vale por jugar · +1 vale por cada mesa ganada (en Dos Cabezas, a los dos) · se suman los vales guardados · 1 sobre por cada 2 jugadores · al que le toca pierde sus vales; los demás los guardan para el siguiente torneo.</small></div>
        ${rf.pity ? html`<span class="pill">Activa</span>` : html`<form method="post" action="/admin/sorteo/${id}/piedad"><button class="jbtn">Usar Piedad acumulativa</button></form>`}</div>` : ''}
      <form method="post" action="/admin/sorteo/${id}/config" class="aform rf-cfg">
        <label class="check-inline"><input type="checkbox" name="pity" value="1" ${rf.pity ? 'checked' : ''}> <span><b>Piedad acumulativa</b>: guarda los vales de cada jugador entre torneos (sin la participación base); al que le toca un ${rf.prize || 'sobre'} los pierde todos.</span></label>
        <label class="check-inline"><input type="checkbox" name="pity_one" value="1" ${rf.pity === 2 ? 'checked' : ''}> <span>…de <b>1 vale por torneo</b>: quien no se lleva ${rf.prize || 'sobre'} guarda solo 1 vale más (los tickets por victoria no se guardan).</span></label>
        <div class="grid2"><label>Sobres a sortear<input name="packs" type="number" min="1" max="200" value="${rf.packs}" required></label>
          <label>Qué se sortea (opcional)<input name="prize" value="${rf.prize || ''}" placeholder="sobre" maxlength="60"></label></div>
        <label class="check-inline"><input type="checkbox" name="packs_auto" value="1" ${rf.packs_per > 0 ? 'checked' : ''}> <span>Calcular los sobres solos: 1 por cada <input type="number" name="packs_per" min="1" max="20" value="${rf.packs_per || 2}" class="rf-mini"> jugadores</span></label>
        <fieldset><legend>Al que le toca un ${rf.prize || 'sobre'}…</legend>
          <label class="check-inline"><input type="radio" name="mode" value="keep1" ${rf.mode !== 'remove' ? 'checked' : ''}> <span><b>Se queda con 1 ticket y sigue</b> (gasta los demás; como en Magic)</span></label>
          <label class="check-inline"><input type="radio" name="mode" value="remove" ${rf.mode === 'remove' ? 'checked' : ''}> <span><b>Sale de la ruleta</b> (no puede volver a ganar; para otras promos)</span></label></fieldset>
        <fieldset><legend>Tickets</legend>
          <label class="rf-n"><b>Participación base</b> <input type="number" name="base" min="0" max="20" value="${rf.base == null ? 1 : rf.base}"> a cada jugador (solo para este sorteo${rf.pity ? '; no se guarda' : ''})</label>
          <p class="small muted">Y además:</p>
          ${Object.entries(RF.RULES).map(([k, d]) => rf.pity && k === 'part' ? html`<div class="rf-rule"><input type="hidden" name="r_${k}" value=""><input type="hidden" name="n_${k}" value="${rules[k].n}"><p class="small muted"><b>${d.label}</b>: con Piedad acumulativa no da tickets de más (cada uno ya tiene su participación base).</p></div>` : html`<div class="rf-rule"><label class="check-inline"><input type="checkbox" name="r_${k}" value="1" ${rules[k].on ? 'checked' : ''}> <b>${d.label}</b></label>
            ${d.places ? html`<span class="rf-n rf-places">${[1, 2, 3, 4].map(i => html`<label>${i}º +<input type="number" name="v_${k}_${i}" min="0" max="20" value="${rules[k].vals[i - 1]}"></label>`)} <small>${d.help}</small></span>`
              : html`<label class="rf-n">+<input type="number" name="n_${k}" min="0" max="20" value="${rules[k].n}"> ${d.help}</label>`}</div>`)}
          <label class="check-inline rf-inh"><input type="checkbox" name="inherit" value="1" ${rf.inherit ? 'checked' : ''}> <span><b>Sumar los tickets pendientes</b> de cada jugador (los que le sobraron de sorteos anteriores o le dio la tienda). Al acabar este sorteo se gastan.</span></label>
          <label class="check-inline rf-inh"><input type="checkbox" name="save_left" value="1" ${rf.save_left !== 0 ? 'checked' : ''}> <span><b>Guardar lo que sobre</b>: al sortear el último ${rf.prize || 'sobre'}, los tickets que le queden a cada jugador quedan pendientes para próximos sorteos.</span></label></fieldset>
        ${st ? html`<p class="small warn">El sorteo ya ha empezado: cambiar las reglas ya no recalcula los tickets (tócalos a mano abajo).</p>` : ''}
        <input type="hidden" name="def" value=""><label class="check-inline"><input type="checkbox" name="def" value="1" ${RF_DEF() ? 'checked' : ''}> <span>Crear los sorteos nuevos ya con Piedad acumulativa</span></label>
        <button class="jbtn">Guardar${st ? '' : ' y recalcular tickets'}</button></form></section>
    <section class="panel"><h2>Jugadores y tickets</h2>
      <p class="small muted">Puedes cambiar los tickets de cualquiera o dejarlo fuera. Lo que toques a mano no se pisa al recalcular. ${rf.save_left !== 0 ? html`Al sortear el último ${rf.prize || 'sobre'}, los tickets que le queden a cada jugador quedan pendientes para próximos sorteos (<a href="/admin/sorteo#tickets">Tickets pendientes</a>).` : 'Lo que sobre al acabar no se guarda.'}</p>
      <div class="tablewrap"><table class="tbl rf-tbl"><thead><tr><th>Jugador</th><th class="num">Por reglas</th><th class="num">Tickets</th><th class="num">Premios</th><th></th></tr></thead><tbody>
        ${es.map(e => html`<tr class="${e.excluded ? 'dim' : ''}"><td>${e.name}${e.manual ? html` <small class="pill">a mano</small>` : ''}</td><td class="num">${e.ekey.startsWith('x:') ? '—' : `${rf.base == null ? 1 : rf.base} + ${e.auto}${e.inherited ? ` + ${e.inherited} ${rf.pity ? 'vales' : 'pend.'}` : ''}`}</td>
          <td class="num"><form method="post" action="/admin/sorteo/${id}/tickets" class="rf-tk"><input type="hidden" name="k" value="${e.ekey}">
            <input type="number" name="tickets" min="0" max="999" value="${e.tickets}" aria-label="Tickets de ${e.name}">
            <label class="check-inline small"><input type="checkbox" name="fuera" value="1" ${e.excluded ? 'checked' : ''}> fuera</label><button class="btn small ghost">Guardar</button></form></td>
          <td class="num">${e.wins || ''}</td><td></td></tr>`)}
      </tbody></table></div>
      <form method="post" action="/admin/sorteo/${id}/persona" class="aform rf-add"><label>Añadir a alguien que no está<input name="name" maxlength="40" placeholder="Nombre"></label>
        <label>Tickets<input name="tickets" type="number" min="1" max="99" value="1"></label><button class="btn">Añadir</button></form>
      ${!st ? html`<form method="post" action="/admin/sorteo/${id}/recalcular" class="inline"><button class="btn small ghost">Recalcular con el torneo</button></form>` : ''}
      <form method="post" action="/admin/sorteo/${id}/borrar" class="inline" onsubmit="return confirm('¿Borrar este sorteo y sus premios?')"><button class="btn small ghost danger">Borrar sorteo</button></form>
    </section>`)));
});
const wrap = fn => (req, res) => { const id = Number(req.params.id); try { const msg = fn(id, req); back(res, id, msg || 'Hecho'); } catch (e) { back(res, id, e.message, true); } };
r.post('/sorteo/:id(\\d+)/config', wrap((id, req) => { RF.saveConfig(id, req.body || {}); return 'Guardado'; }));
r.post('/sorteo/:id(\\d+)/piedad', wrap(id => { RF.applyPity(id); return 'Piedad acumulativa activada: tickets y sobres calculados'; }));
r.post('/sorteo/:id(\\d+)/recalcular', wrap(id => { RF.recalc(id); return 'Tickets recalculados'; }));
r.post('/sorteo/:id(\\d+)/tickets', wrap((id, req) => { RF.setTickets(id, String(req.body.k || ''), req.body.tickets, !!req.body.fuera); return 'Tickets guardados'; }));
r.post('/sorteo/:id(\\d+)/persona', wrap((id, req) => { RF.addPerson(id, req.body.name, req.body.tickets); return 'Añadido'; }));
r.post('/sorteo/:id(\\d+)/deshacer', (req, res) => { const id = Number(req.params.id); const lista = req.body && req.body.volver === 'lista';
  try { RF.undo(id); lista ? res.redirect('/admin/sorteo?ok=' + encodeURIComponent('Tirada deshecha')) : back(res, id, 'Tirada deshecha'); } catch (e) { lista ? res.redirect('/admin/sorteo?err=' + encodeURIComponent(e.message)) : back(res, id, e.message, true); } });
r.post('/sorteo/:id(\\d+)/reiniciar', wrap(id => { RF.reset(id); return 'Sorteo empezado de cero: todos recuperan sus tickets'; }));
r.post('/sorteo/:id(\\d+)/girar', (req, res) => {
  const id = Number(req.params.id);
  try {
    const d = RF.spin(id, req.user && req.user.username);
    if (req.get('accept') && req.get('accept').includes('json')) return res.json({ ok: true, draw: d });
    back(res, id, `${d.prize || 'Sobre'} ${d.n}: ${d.name}`);
  } catch (e) { if (req.get('accept') && req.get('accept').includes('json')) return res.status(400).json({ error: e.message }); back(res, id, e.message, true); }
});
// La misma pantalla de la ruleta, pero con el botón de girar (aquí sí llega la sesión del staff)
r.get('/sorteo/:id(\\d+)/pantalla', (req, res) => {
  const v = RF.view(Number(req.params.id)); if (!v) return res.redirect('/admin/sorteo');
  const { head } = require('../views/html'), { settings } = require('../db');
  res.send(String(html`${head(v.title, settings())}<body class="rfbody"><div id="rf" data-id="${v.id}" data-staff="1"></div><script src="/static/sorteo.js"></script></body></html>`));
});
r.post('/sorteo/:id(\\d+)/borrar', (req, res) => {
  const id = Number(req.params.id), rf = RF.get(id); if (!rf) return res.redirect('/admin/sorteo');
  const T = require('../trash'), s = RF.source(rf.ref), to = s && s.href ? s.href : '/admin/sorteo';
  const u = T.removeWith(`«${rf.title}»`, [{ table: 'raffles', where: 'id = ?', params: [id], deep: true }, { table: 'ticket_ledger', where: 'raffle_id = ?', params: [id] }], () => RF.remove(id),
    { by: req.user && req.user.username, area: 'Sorteos', href: `/admin/sorteo/${id}` });
  const w = T.withUndo(to, u); res.redirect(w + (w.includes('?') ? '&' : '?') + 'ok=' + encodeURIComponent('Sorteo borrado'));
});

module.exports = r;
