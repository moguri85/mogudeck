'use strict';
// Papelera y versiones: lo borrado, lo cambiado en bloque y las versiones de ajustes, con botón para volver atrás (30 días)
const express = require('express');
const T = require('../trash');
const { html, adminPage } = require('../views/html');
const config = require('../config');

const r = express.Router();
const when = ms => new Date(ms).toLocaleString('es-ES', { timeZone: config.tz, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const KIND = { borrado: ['Borrado', 'Restaurar'], deshacer: ['Cambio en bloque', 'Deshacer'], version: ['Versión anterior', 'Volver a esta versión'] };
const send = (res, h) => res.send(String(h));
const back = (res, url, msg, err = false) => { const [u, h] = String(url).split('#'); res.redirect(u + (u.includes('?') ? '&' : '?') + (err ? 'err=' : 'ok=') + encodeURIComponent(msg) + (h ? '#' + h : '')); };

r.get('/papelera', (req, res) => {
  const k = KIND[req.query.tipo] ? req.query.tipo : '';
  const rows = T.list(500).filter(x => !k || x.kind === k);
  const tab = (v, l) => html`<a href="/admin/papelera${v ? `?tipo=${v}` : ''}" class="${k === v ? 'on' : ''}">${l}</a>`;
  send(res, adminPage(req, 'Papelera', html`
    <p class="muted">Lo que se borra, lo que se cambia en bloque (drops, parejas, confirmar resultados…) y cómo estaban los ajustes antes de guardarlos. Se guarda ${T.DAYS} días y se puede volver atrás con un botón. Queda apuntado en la Auditoría.</p>
    <nav class="tabs ptabs">${tab('', 'Todo')}${tab('borrado', 'Borrados')}${tab('deshacer', 'Cambios en bloque')}${tab('version', 'Versiones de ajustes')}</nav>
    ${rows.length ? html`<div class="tablewrap"><table class="tbl ptbl"><thead><tr><th>Cuándo</th><th>Qué</th><th>Quién</th><th></th></tr></thead><tbody>
      ${rows.map(x => html`<tr class="${x.restored_at ? 'dim' : ''}"><td class="nowrap">${when(x.at)}</td>
        <td><b>${x.label}</b><br><small class="muted">${KIND[x.kind][0]}${x.area ? ` · ${x.area}` : ''}${x.href && !x.restored_at ? html` · <a href="${x.href}">ir</a>` : ''}</small></td>
        <td>${x.by_user || '—'}</td>
        <td class="nowrap">${x.restored_at ? html`<small class="muted">${x.kind === 'borrado' ? 'Restaurado' : 'Deshecho'} ${when(x.restored_at)}${x.restored_by ? ` por ${x.restored_by}` : ''}</small>`
          : html`<form method="post" action="/admin/papelera/${x.id}/restaurar" class="inline" onsubmit="return confirm('${x.kind === 'version' ? '¿Volver a como estaba? Se pierde lo que se cambió después.' : x.kind === 'deshacer' ? '¿Deshacer este cambio? Vuelve a como estaba justo antes.' : '¿Restaurar lo borrado?'}')"><button class="btn small">${KIND[x.kind][1]}</button></form>`}</td></tr>`)}
    </tbody></table></div>` : html`<p class="muted">No hay nada aquí.</p>`}`));
});
r.post('/papelera/:id(\\d+)/restaurar', (req, res) => {
  try {
    const t = T.restore(Number(req.params.id), req.user && req.user.username);
    // Cachés que dependen de lo restaurado
    for (const f of [() => require('../identity').invalidate(), () => require('../specials').bust(), () => require('../badges').invalidate()]) try { f(); } catch (e) { /* no hace falta */ }
    const to = /^\/admin\//.test(String(req.body.volver || '')) ? String(req.body.volver) : t.href || '/admin/papelera';
    back(res, to, t.kind === 'borrado' ? `Restaurado: ${t.label}` : t.kind === 'version' ? 'Vuelto a la versión anterior' : `Deshecho: ${t.label}`);
  } catch (e) { back(res, '/admin/papelera', e.message, true); }
});
module.exports = r;
