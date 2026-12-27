'use strict';
// Emparejamientos sueltos (sin torneo): la tienda pega o escribe los emparejamientos de una ronda hechos fuera
// (p. ej. Pokémon, que funciona en local) y los jugadores los ven en /emparejamientos. Se resetea cada ronda.
const express = require('express');
const { setting, setSetting } = require('../db');
const { html, adminPage, publicPage, absUrl } = require('../views/html');
const config = require('../config');

const KEY = 'emp_board';
const get = () => { try { return JSON.parse(setting(KEY) || 'null') || null; } catch (e) { return null; } };
const shuffle = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

// Una línea por mesa: «Ana vs Bea», «Ana - Bea», «3. Ana vs Bea», «Mesa 3: Ana / Bea». Un nombre solo = BYE
function parse(text) {
  const out = [];
  let auto = 0;
  for (let line of String(text || '').split(/\r?\n/)) {
    line = line.trim(); if (!line) continue;
    let n = null;
    const m = line.match(/^(?:mesa\s*)?(\d{1,3})\s*[.:)\-–—]?\s+(.+)$/i);
    if (m && /\s(vs\.?|contra|-|–|—|\/)\s|\bbye\b/i.test(m[2]) || (m && !/\s(vs\.?|contra|-|–|—|\/)\s/i.test(line.replace(m[1], '')))) { n = Number(m[1]); line = m[2].trim(); }
    const parts = line.split(/\s+(?:vs\.?|contra|-|–|—|\/)\s+/i).map(s => s.trim()).filter(Boolean);
    const a = (parts[0] || '').slice(0, 60), b = parts[1] && !/^bye$/i.test(parts[1]) ? parts[1].slice(0, 60) : null;
    if (!a) continue;
    auto = n || auto + 1;
    out.push({ n: n || auto, a, b });
  }
  return out.slice(0, 300);
}
const toText = t => (t || []).map(x => `${x.n}. ${x.a}${x.b ? ` vs ${x.b}` : ''}`).join('\n');

// ---------- Admin ----------
const admin = express.Router();
admin.get('/emparejamientos', (req, res) => {
  const b = get() || { title: '', round: 1, tables: [], players: [] };
  const url = absUrl(req, '/emparejamientos');
  res.send(String(adminPage(req, 'Emparejamientos sueltos', html`
    <section class="panel"><h2>Emparejamientos sueltos</h2>
      <p class="muted">Para torneos que no están en la web (p. ej. Pokémon): escribe o pega los emparejamientos de la ronda y los jugadores los ven en <a href="/emparejamientos" target="_blank"><b>${url.replace(/^https?:\/\//, '')}</b></a>. Cada ronda, cambia el texto y publica.</p>
      <form method="post" action="/admin/emparejamientos" class="aform">
        <label>Torneo<input name="title" maxlength="80" value="${b.title || ''}" placeholder="Pokémon · Liga del domingo"></label>
        <label>Ronda<input name="round" type="number" min="0" max="99" value="${b.round || 1}"></label>
        <div class="full emp-ed" id="emp-ed" hidden><b>Mesas</b> <small class="muted">(escribe los dos nicks; si dejas el segundo vacío, es BYE)</small>
          <ol id="emp-rows"></ol>
          <button type="button" class="btn ghost" id="emp-add">+ Añadir mesa</button></div>
        <details class="full" id="emp-txt"><summary>O escríbelo como texto</summary>
          <label>Una mesa por línea: «Ana vs Bea», «3. Ana - Bea»; un nombre solo es BYE
          <textarea name="pairs" rows="12" spellcheck="false" placeholder="1. Ana vs Bea&#10;2. Cris vs Dani&#10;Eva">${toText(b.tables)}</textarea></label></details>
        <script src="/static/emparejamientos-admin.js"></script>
        <label class="full">Nota para los jugadores <small class="muted">(opcional)</small><input name="note" maxlength="200" value="${b.note || ''}" placeholder="Ronda de 50 minutos. Empieza a las 12:30"></label>
        <div class="full"><button class="btn" name="do" value="save">Publicar</button> <button class="btn ghost" name="do" value="hide">Ocultar (vaciar)</button></div>
      </form>
      <details class="full"><summary>Emparejar al azar una lista de jugadores</summary>
        <form method="post" action="/admin/emparejamientos/azar" class="aform">
          <label class="full">Jugadores <small class="muted">(uno por línea)</small><textarea name="players" rows="8">${(b.players || []).join('\n')}</textarea></label>
          <div class="full"><button class="btn ghost">Emparejar al azar y publicar</button></div>
        </form></details>
      <p><img src="${config.basePath}/qr.svg?d=${encodeURIComponent(url)}" alt="QR de la página de emparejamientos" width="180" height="180"></p>
    </section>`)));
});
admin.post('/emparejamientos', (req, res) => {
  const prev = get() || {};
  if (req.body.do === 'hide') { setSetting(KEY, JSON.stringify({ ...prev, tables: [], at: new Date().toISOString() })); return res.redirect('/admin/emparejamientos?ok=' + encodeURIComponent('Vaciado: la página dice que aún no hay emparejamientos')); }
  const tables = parse(req.body.pairs);
  setSetting(KEY, JSON.stringify({ ...prev, title: String(req.body.title || '').trim().slice(0, 80), round: Number(req.body.round) || 0, note: String(req.body.note || '').trim().slice(0, 200), tables, at: new Date().toISOString() }));
  res.redirect('/admin/emparejamientos?ok=' + encodeURIComponent(`Publicado: ${tables.length} mesa${tables.length === 1 ? '' : 's'}`));
});
admin.post('/emparejamientos/azar', (req, res) => {
  const prev = get() || {};
  const players = [...new Set(String(req.body.players || '').split(/\r?\n/).map(s => s.trim().slice(0, 60)).filter(Boolean))].slice(0, 400);
  const s = shuffle(players), tables = [];
  for (let i = 0; i < s.length; i += 2) tables.push({ n: tables.length + 1, a: s[i], b: s[i + 1] || null });
  setSetting(KEY, JSON.stringify({ ...prev, players, tables, at: new Date().toISOString() }));
  res.redirect('/admin/emparejamientos?ok=' + encodeURIComponent(`Emparejados al azar y publicado: ${tables.length} mesas. Puedes retocarlos en el texto`));
});

// ---------- Público ----------
const pub = express.Router();
pub.get('/emparejamientos.json', (req, res) => { const b = get() || {}; res.set('Cache-Control', 'no-store').json({ title: b.title || '', round: b.round || 0, note: b.note || '', tables: b.tables || [], at: b.at || null }); });
pub.get('/emparejamientos', (req, res) => {
  const b = get() || {};
  res.send(String(publicPage(b.title ? `Emparejamientos · ${b.title}` : 'Emparejamientos', html`
    <div class="emp" id="emp">
      <header class="emp-h"><h1 id="emp-t">${b.title || 'Emparejamientos'}</h1><p class="emp-r" id="emp-r"></p><p class="emp-note" id="emp-note"></p></header>
      <label class="emp-s"><span>Busca tu nombre</span><input id="emp-q" type="search" placeholder="Tu nombre" autocomplete="off" autocapitalize="words"></label>
      <div id="emp-me" class="emp-me" hidden></div>
      <ol class="emp-list" id="emp-list"></ol>
      <p class="emp-empty" id="emp-empty" hidden>Aún no hay emparejamientos. Esta página se actualiza sola.</p>
      <p class="small muted emp-at" id="emp-at"></p>
    </div>
    <script>window.__EMP = ${raw(JSON.stringify({ title: b.title || '', round: b.round || 0, note: b.note || '', tables: b.tables || [], at: b.at || null }).replace(/</g, '\\u003c'))};</script>
    <script src="/static/emparejamientos.js"></script>`)));
});
const { raw } = require('../views/html');

module.exports = { admin, pub, parse };
