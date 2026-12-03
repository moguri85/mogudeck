'use strict';
// Correo de la web (hola@…) en el admin, solo administradores: bandeja de entrada y enviados, leer, contestar en HTML con un
// editor visual (negrita, listas, enlaces, citas…), responder a todos, reenviar, adjuntos, respuestas rápidas y firma.
const express = require('express');
const multer = require('multer');
const sanitize = require('sanitize-html');
const auth = require('../auth');
const config = require('../config');
const { settings, setSetting } = require('../db');
const { html, raw, adminPage, absUrl } = require('../views/html');

const r = express.Router();
r.use('/bandeja', auth.requireAdmin);
const send = (res, page) => res.send(String(page));
const back = (res, url, msg, err = false) => { const [u, h] = String(url).split('#'); res.redirect(u + (u.includes('?') ? '&' : '?') + (err ? 'err=' : 'ok=') + encodeURIComponent(msg) + (h ? '#' + h : '')); };
const when = ms => (ms ? new Date(ms).toLocaleString('es-ES', { timeZone: config.tz, day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
const size = n => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fol = q => (q === 'sent' || q === 'trash' ? q : 'inbox');
const fq = f => (f === 'inbox' ? '' : `?f=${f}`);
const IB = () => require('../inbox');
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const escT = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 8 } });

// Lo que escribe el editor (y las citas del original) se limpia antes de enviarlo
const CLEAN = {
  allowedTags: ['p', 'br', 'div', 'span', 'b', 'strong', 'i', 'em', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a', 'h2', 'h3', 'hr'],
  allowedAttributes: { a: ['href', 'target', 'rel'], span: ['style'], p: ['style'], div: ['style'] },
  allowedStyles: { '*': { color: [/^#[0-9a-f]{3,6}$/i, /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/], 'text-align': [/^(left|right|center)$/] } },
  allowedSchemes: ['http', 'https', 'mailto'],
  transformTags: { a: sanitize.simpleTransform('a', { target: '_blank', rel: 'noopener' }) },
};
const QUOTE = { ...CLEAN, allowedTags: [...CLEAN.allowedTags, 'table', 'tr', 'td', 'th', 'tbody', 'thead', 'img', 'h1', 'h4', 'pre', 'code'],
  allowedAttributes: { ...CLEAN.allowedAttributes, img: ['src', 'alt', 'width', 'height'], td: ['colspan', 'rowspan'] }, allowedSchemesByTag: { img: ['https', 'data'] } };
const toText = h => String(h).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h\d|blockquote)>/gi, '\n').replace(/<li>/gi, '• ').replace(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, '$2 ($1)')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\n{3,}/g, '\n\n').trim();

// Respuestas rápidas y firma (se guardan en Ajustes)
const quick = () => { try { const a = JSON.parse(settings().mail_quick || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const DEF_SIG = s => `<p><b>El equipo de ${escT(s.store_name || 'la tienda')}</b></p>`;
function signature(req) {
  const s = settings(), base = absUrl(req, '');
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px"><tr><td style="border-left:3px solid #f47700;padding:2px 0 2px 12px;font:14px/1.5 ${FONT};color:#333">
    ${sanitize(s.mail_signature || DEF_SIG(s), CLEAN).replace(/<p>/g, '<p style="margin:0 0 2px">')}
    <div style="font:13px/1.5 ${FONT};color:#777">Mogu<span style="color:#f47700;font-weight:700">Deck</span> · ${escT(s.store_name || '')} · <a href="${escT(base)}/" style="color:#c25e00">${escT(base.replace(/^https?:\/\//, ''))}</a></div>
  </td></tr></table>`;
}

// ---------- Iconos y piezas visuales ----------
const svg = d => raw(`<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`);
const I = {
  inbox: svg('<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>'),
  sent: svg('<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>'),
  quick: svg('<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>'),
  pen: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  reply: svg('<path d="M9 17 4 12l5-5"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>'),
  replyAll: svg('<path d="m7 17-5-5 5-5"/><path d="m12 17-5-5 5-5"/><path d="M22 18v-2a4 4 0 0 0-4-4H7"/>'),
  fwd: svg('<path d="m15 17 5-5-5-5"/><path d="M4 18v-2a4 4 0 0 1 4-4h12"/>'),
  trash: svg('<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'),
  clip: svg('<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>'),
  img: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>'),
  search: svg('<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>'),
  back: svg('<path d="m15 18-6-6 6-6"/>'),
  file: svg('<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><path d="M14 2v6h6"/>'),
  list: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  olist: svg('<path d="M10 6h11M10 12h11M10 18h11M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>'),
  quote: svg('<path d="M3 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2H4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .01-1 1.03V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.76-2-2-2h-4c-1.25 0-2 .75-2 1.97V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'),
  eraser: svg('<path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21"/><path d="M22 21H7"/><path d="m5 11 9 9"/>'),
  heading: svg('<path d="M6 12h12M6 20V4M18 20V4"/>'),
};
// Avatar con la inicial y un color fijo por dirección (de la paleta de la web)
const AV = ['#f47700', '#0f766e', '#7c3aed', '#b45309', '#be123c', '#1d4ed8', '#4d7c0f', '#334155'];
function avatar(name, mail, big) {
  const k = String(mail || name || '?').toLowerCase(); let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const ini = (String(name || mail || '?').replace(/["']/g, '').trim().match(/[\p{L}\p{N}]/u) || ['?'])[0].toUpperCase();
  return html`<span class="bx-av ${big ? 'big' : ''}" style="background:${AV[h % AV.length]}" aria-hidden="true">${ini}</span>`;
}
// «Hace 5 min», «11:07», «ayer», «lun 30», «12 nov»
function shortWhen(ms) {
  if (!ms) return '';
  const d = new Date(ms), now = new Date(), tz = { timeZone: config.tz };
  const day = x => new Date(x).toLocaleDateString('en-CA', tz);
  const diff = (now - d) / 60000;
  if (diff < 60) return diff < 1 ? 'ahora' : `hace ${Math.floor(diff)} min`;
  if (day(d) === day(now)) return d.toLocaleTimeString('es-ES', { ...tz, hour: '2-digit', minute: '2-digit' });
  if (day(d) === day(now - 864e5)) return 'ayer';
  if (now - d < 6 * 864e5) return d.toLocaleDateString('es-ES', { ...tz, weekday: 'short', day: 'numeric' });
  return d.toLocaleDateString('es-ES', { ...tz, day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
}
function group(ms) {
  const tz = { timeZone: config.tz }, day = x => new Date(x).toLocaleDateString('en-CA', tz), now = Date.now();
  if (day(ms) === day(now)) return 'Hoy';
  if (day(ms) === day(now - 864e5)) return 'Ayer';
  if (now - ms < 7 * 864e5) return 'Esta semana';
  if (now - ms < 31 * 864e5) return 'Este mes';
  return 'Más antiguos';
}
function shell(req, title, f, body, { unread = 0, live = false } = {}) {
  const tab = (k, href, icon, label, n) => html`<a href="${href}" class="${f === k ? 'on' : ''}">${icon}<span>${label}</span>${n ? html`<b class="bx-count">${n}</b>` : ''}</a>`;
  return adminPage(req, title, html`<div class="bx" ${live ? raw('data-live') : ''}>
    <header class="bx-bar">
      <div class="bx-box">${avatar('hola', IB().cfg().user)}<div><b>Correo</b><small>${IB().cfg().user}</small></div></div>
      <nav class="bx-folders" aria-label="Carpetas">${tab('inbox', '/admin/bandeja', I.inbox, 'Recibidos', unread)}${tab('sent', '/admin/bandeja?f=sent', I.sent, 'Enviados')}${tab('trash', '/admin/bandeja?f=trash', I.trash, 'Papelera')}${tab('quick', '/admin/bandeja/respuestas', I.quick, 'Respuestas y firma')}</nav>
      <a class="jbtn bx-write" href="/admin/bandeja/nuevo">${I.pen}<span>Escribir</span></a>
    </header>
    ${body}</div>${live ? raw('<script src="/static/bandeja-live.js" defer></script>') : ''}`);
}

// ---------- Bandeja ----------
r.get('/bandeja', async (req, res) => {
  const f = fol(req.query.f), page = Math.max(1, Number(req.query.p) || 1), per = 30, q = String(req.query.q || '').trim().slice(0, 80);
  if (!IB().enabled()) return send(res, adminPage(req, 'Correo', html`<section class="panel"><p>El correo no está configurado (faltan SMTP_* o IMAP_* en el <code>.env</code>). <a href="/admin/correo">Ver Conexiones › Correo</a></p></section>`));
  let L = null, err = null;
  try { L = await IB().list(page, per, f, q); } catch (e) { err = e.message; }
  const pages = L ? Math.max(1, Math.ceil(L.total / per)) : 1;
  const unread = f === 'inbox' && L ? (L.unseen ?? L.items.filter(m => !m.seen).length) : 0;
  let last = '';
  const qs = x => `/admin/bandeja?${new URLSearchParams({ ...(f !== 'inbox' ? { f } : {}), ...(q ? { q } : {}), ...(x > 1 ? { p: x } : {}) })}`;
  send(res, shell(req, 'Correo', f, html`
    <form class="bx-search" method="get" action="/admin/bandeja" role="search">${f !== 'inbox' ? html`<input type="hidden" name="f" value="${f}">` : ''}
      ${I.search}<input type="search" name="q" value="${q}" placeholder="Buscar por remitente, asunto o texto…" aria-label="Buscar correo">${q ? html`<a href="/admin/bandeja${fq(f)}" class="bx-clear">Quitar</a>` : ''}</form>
    ${err ? html`<div class="flash err">No se pudo abrir el buzón: ${err}</div>` : ''}
    ${L && L.items.length ? html`<div class="bx-list">${L.items.map(m => {
        const g = q ? '' : group(m.date), head = g && g !== last ? html`<div class="bx-group">${g}</div>` : ''; last = g || last;
        const who = f === 'sent' ? (m.toName || m.toAddr) : (m.fromName || m.fromAddr), mail = f === 'sent' ? m.toAddr : m.fromAddr;
        return html`${head}<a class="bx-row ${m.seen || f === 'sent' ? '' : 'new'}" href="/admin/bandeja/${m.uid}${fq(f)}">
          ${avatar(who, mail)}
          <span class="bx-main"><span class="bx-line"><b class="bx-from">${f === 'sent' ? html`<small>Para</small> ` : ''}${who}</b><time class="bx-date" title="${when(m.date)}">${shortWhen(m.date)}</time></span>
            <span class="bx-line"><span class="bx-subj">${m.subject}</span><span class="bx-icons">${m.answered ? html`<span title="Contestado" class="bx-i ans">${I.reply}</span>` : ''}${m.att ? html`<span title="Con adjuntos" class="bx-i">${I.clip}</span>` : ''}</span></span></span></a>`;
      })}</div>
      <p class="bx-pages">${page > 1 ? html`<a class="btn small ghost" href="${qs(page - 1)}">← Más nuevos</a>` : ''}<span class="muted">${q ? `${L.total} ${L.total === 1 ? 'resultado' : 'resultados'}` : `${L.total} ${L.total === 1 ? 'mensaje' : 'mensajes'}`}${pages > 1 ? ` · página ${page} de ${pages}` : ''}</span>${page < pages ? html`<a class="btn small ghost" href="${qs(page + 1)}">Más antiguos →</a>` : ''}</p>`
    : err ? '' : html`<div class="bx-empty">${f === 'sent' ? I.sent : I.inbox}<p>${q ? `Nada coincide con «${q}».` : f === 'sent' ? 'Aún no has enviado nada desde aquí.' : f === 'trash' ? 'La papelera está vacía.' : 'No hay mensajes. Cuando alguien escriba a hola@, aparecerá aquí.'}</p></div>`}`, { unread, live: true }));
});

// Editor (lo usan la respuesta dentro del mensaje y «Escribir»)
function composer(req, o) {
  const qs = quick();
  const MI = { reply: I.reply, all: I.replyAll, fwd: I.fwd };
  return html`<form method="post" action="/admin/bandeja/enviar" enctype="multipart/form-data" class="bx-compose" data-compose data-reload>
    <input type="hidden" name="uid" value="${o.uid || ''}"><input type="hidden" name="f" value="${o.folder || 'inbox'}">
    ${o.modes ? html`<div class="bx-modes" role="radiogroup" aria-label="Tipo de respuesta">${o.modes.map((m, i) => html`<label class="${i ? '' : 'on'}"><input type="radio" name="mode" value="${m.k}" ${i ? '' : 'checked'}
        data-to="${m.to}" data-cc="${m.cc}" data-subject="${m.subject}">${MI[m.k] || ''}<span>${m.label}</span></label>`)}</div>` : html`<input type="hidden" name="mode" value="new">`}
    <div class="bx-sheet">
      <label class="bx-f"><span>Para</span><input name="to" value="${o.to || ''}" required autocomplete="off" placeholder="nombre@correo.com"></label>
      <label class="bx-f"><span>Cc</span><input name="cc" value="${o.cc || ''}" autocomplete="off" placeholder="(opcional)"></label>
      <label class="bx-f"><span>Asunto</span><input name="subject" value="${o.subject || ''}" required maxlength="200" class="bx-subjin"></label>
      <div class="me" data-mail-editor data-name="html" data-first="${o.firstName || ''}">
        <div class="me-bar" role="toolbar" aria-label="Formato">
          <button type="button" data-cmd="bold" title="Negrita (Ctrl+B)" aria-label="Negrita"><b>B</b></button>
          <button type="button" data-cmd="italic" title="Cursiva (Ctrl+I)" aria-label="Cursiva"><i style="font-family:Georgia,serif">I</i></button>
          <button type="button" data-cmd="underline" title="Subrayado (Ctrl+U)" aria-label="Subrayado"><u>U</u></button>
          <span class="me-sep"></span>
          <button type="button" data-cmd="formatBlock" data-arg="h3" title="Título" aria-label="Título">${I.heading}</button>
          <button type="button" data-cmd="insertUnorderedList" title="Lista" aria-label="Lista">${I.list}</button>
          <button type="button" data-cmd="insertOrderedList" title="Lista numerada" aria-label="Lista numerada">${I.olist}</button>
          <button type="button" data-cmd="formatBlock" data-arg="blockquote" title="Cita" aria-label="Cita">${I.quote}</button>
          <span class="me-sep"></span>
          <button type="button" data-link title="Enlace (Ctrl+K)" aria-label="Enlace">${I.link}</button>
          <button type="button" data-cmd="foreColor" data-arg="#f47700" title="Destacar en naranja" aria-label="Naranja"><span class="me-dot"></span></button>
          <button type="button" data-cmd="removeFormat" title="Quitar formato" aria-label="Quitar formato">${I.eraser}</button>
          ${qs.length ? html`<label class="me-quickw">${I.quick}<select class="me-quick" aria-label="Respuesta rápida"><option value="">Respuesta rápida</option>${qs.map((q, i) => html`<option value="${i}">${q.t}</option>`)}</select></label>` : ''}
        </div>
        <div class="me-area" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Mensaje" data-placeholder="Escribe tu mensaje…">${raw(o.body || '')}</div>
        <input type="hidden" name="html">
        ${qs.length ? raw(`<script type="application/json" class="me-quick-data">${JSON.stringify(qs.map(q => q.h)).replace(/</g, '\\u003c')}</script>`) : ''}
      </div>
      <div class="bx-filelist" aria-live="polite"></div>
      <div class="bx-foot">
        <button class="jbtn bx-send">${I.sent}<span>Enviar</span></button>
        <label class="bx-tool" title="Adjuntar archivos">${I.clip}<span>Adjuntar</span><input type="file" name="files" multiple hidden></label>
        <label class="bx-switch" title="Añadir la firma al final"><input type="checkbox" name="sig" value="1" checked><span class="bx-sw"></span><span>Firma</span></label>
        <details class="bx-saveq"><summary>${I.quick}<span>Guardar como respuesta rápida</span></summary><input name="quick_name" maxlength="60" placeholder="Nombre, p. ej. «Horario de la tienda»"></details>
      </div>
    </div>
  </form>`;
}

r.get('/bandeja/:uid(\\d+)', async (req, res) => {
  const f = fol(req.query.f);
  let m = null;
  try { m = await IB().get(Number(req.params.uid), f); } catch (e) { return back(res, '/admin/bandeja', `No se pudo abrir: ${e.message}`, true); }
  if (!m) return back(res, '/admin/bandeja', 'Ese mensaje ya no está', true);
  const imgs = req.query.img === '1';
  let body = m.html;
  if (body) for (const a of m.attachments) if (a.content && a.size < 2e6 && /^image\//.test(a.type)) {
    body = body.replace(new RegExp(`cid:${String(a.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'gi'), `data:${a.type};base64,${a.content.toString('base64')}`);
  }
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:${imgs ? ' https: http:' : ''};`;
  const base = 'body{font:15px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;margin:0;padding:4px 2px;color:#1a1a1a;background:#fff}img{max-width:100%;height:auto}a{color:#c25e00}blockquote{border-left:3px solid #f47700;margin:8px 0;padding-left:12px;color:#555}';
  const doc = body
    ? `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>${base}</style></head><body>${body}</body></html>`
    : `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${base}body{white-space:pre-wrap;word-wrap:break-word}</style></head><body>${escT(m.text)}</body></html>`;
  const remote = m.html && /<img[^>]+src=["']?https?:/i.test(m.html);
  const me = String(IB().cfg().user || '').toLowerCase();
  const who = m.replyToAddr || m.fromAddr;
  const all = [...m.toAddrs, ...m.ccAddrs].filter(a => a && a.toLowerCase() !== me && a.toLowerCase() !== who.toLowerCase());
  const re = /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, fw = /^(rv|fwd?):/i.test(m.subject) ? m.subject : `Rv: ${m.subject}`;
  const fromName = String(m.from).replace(/<.*>/, '').replace(/"/g, '').trim() || m.fromAddr;
  const first = (fromName.split(/\s+/)[0] || '').replace(/@.*/, '');
  const modes = f === 'sent' ? [{ k: 'fwd', label: 'Reenviar', to: '', cc: '', subject: fw }]
    : [{ k: 'reply', label: 'Responder', to: who, cc: '', subject: re },
      ...(all.length ? [{ k: 'all', label: 'Responder a todos', to: who, cc: all.join(', '), subject: re }] : []),
      { k: 'fwd', label: 'Reenviar', to: '', cc: '', subject: fw }];
  const act = (k, icon, label) => html`<a class="bx-act" href="#responder" data-open-reply="${k}">${icon}<span>${label}</span></a>`;
  send(res, shell(req, m.subject, f, html`
    <article class="bx-msg">
      <div class="bx-msgtop"><a class="bx-backl" href="/admin/bandeja${fq(f)}">${I.back}<span>${f === 'sent' ? 'Enviados' : f === 'trash' ? 'Papelera' : 'Recibidos'}</span></a>
        <div class="bx-acts">${f === 'trash' ? html`<form method="post" action="/admin/bandeja/${m.uid}/recuperar" class="inline"><button class="bx-act" title="Recuperar">${I.inbox}<span>Recuperar</span></button></form>` : f === 'sent' ? act('fwd', I.fwd, 'Reenviar') : html`${act('reply', I.reply, 'Responder')}${all.length ? act('all', I.replyAll, 'A todos') : ''}${act('fwd', I.fwd, 'Reenviar')}`}
          <form method="post" action="/admin/bandeja/${m.uid}/borrar?f=${f}" class="inline" onsubmit="return confirm('${f === 'trash' ? '¿Borrarlo para siempre? No se puede recuperar.' : '¿Mandar este mensaje a la papelera? Se puede recuperar desde la Papelera.'}')"><button class="bx-act danger" title="Borrar">${I.trash}<span>${f === 'trash' ? 'Borrar para siempre' : 'Borrar'}</span></button></form></div></div>
      <h1 class="bx-title">${m.subject}${m.answered ? html` <span class="bx-tag">${I.reply} Contestado</span>` : ''}</h1>
      <div class="bx-sender">${avatar(fromName, m.fromAddr, true)}
        <div class="bx-who"><b>${fromName}</b> <span class="muted">&lt;${m.fromAddr}&gt;</span>
          <small class="muted">para ${m.to}${m.cc ? `, copia a ${m.cc}` : ''}${m.replyTo ? ` · responder a ${m.replyTo}` : ''}</small></div>
        <time class="bx-when" title="${when(m.date)}">${when(m.date)}<small>${shortWhen(m.date)}</small></time></div>
      ${remote && !imgs ? html`<div class="bx-note">${I.img}<span>Las imágenes de internet están ocultas para que no sepan que has abierto el correo.</span><a href="/admin/bandeja/${m.uid}?f=${f}&img=1">Mostrarlas</a></div>` : ''}
      <iframe class="bx-body" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" srcdoc="${doc}" title="Contenido del mensaje" data-autoh></iframe>
      ${m.attachments.length ? html`<div class="bx-atts">${m.attachments.map(a => html`<a class="bx-att" href="/admin/bandeja/${m.uid}/adjunto/${a.i}?f=${f}"><span class="bx-atti">${I.file}</span><span><b>${a.name}</b><small>${size(a.size)}</small></span></a>`)}</div>` : ''}
    </article>
    <section class="bx-reply" id="responder">
      <div class="bx-replyhead">${avatar('Tú', me)}<span>${f === 'sent' ? 'Reenviar este correo' : html`Contestar a <b>${fromName}</b>`}</span></div>
      ${composer(req, { uid: m.uid, folder: f, modes, to: modes[0].to, cc: modes[0].cc, subject: modes[0].subject, firstName: first, body: '<p><br></p>' })}
      <p class="small muted bx-hint">Tu mensaje lleva debajo el original citado y se guarda en Enviados.</p></section>
    <script src="/static/mailedit.js"></script>`));
});

r.get('/bandeja/nuevo', (req, res) => {
  send(res, shell(req, 'Escribir correo', 'new', html`
    <section class="bx-reply"><div class="bx-replyhead">${avatar('Tú', IB().cfg().user)}<span>Nuevo correo desde <b>${IB().cfg().user}</b></span></div>
      ${composer(req, { to: String(req.query.to || '').slice(0, 300), subject: String(req.query.asunto || '').slice(0, 200), body: '<p><br></p>' })}</section>
    <script src="/static/mailedit.js"></script>`));
});

r.post('/bandeja/enviar', upload.array('files', 8), async (req, res) => {
  const b = req.body || {}, uid = Number(b.uid) || null, f = fol(b.f), mode = String(b.mode || 'new');
  const backTo = uid ? `/admin/bandeja/${uid}?f=${f}` : '/admin/bandeja/nuevo';
  try {
    const addrs = v => String(v || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    const to = addrs(b.to), cc = addrs(b.cc), bad = [...to, ...cc].find(a => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
    if (!to.length) throw new Error('Pon al menos un destinatario');
    if (bad) throw new Error(`Dirección no válida: ${bad}`);
    const subject = String(b.subject || '').trim().slice(0, 200) || '(sin asunto)';
    const body = sanitize(String(b.html || ''), CLEAN).trim();
    if (!toText(body)) throw new Error('El mensaje está vacío');
    // Guardar como respuesta rápida
    if (String(b.quick_name || '').trim()) { const q = quick(); q.push({ t: String(b.quick_name).trim().slice(0, 60), h: body }); setSetting('mail_quick', JSON.stringify(q.slice(-30))); }
    let quoteHtml = '', quoteText = '', inReplyTo = null, references = null, atts = [];
    if (uid) {
      const o = await IB().get(uid, f);
      if (o) {
        const head = `${mode === 'fwd' ? '---------- Mensaje reenviado ----------<br>' : ''}El ${escT(when(o.date))}, ${escT(o.from)} escribió:`;
        const ob = o.html ? sanitize(o.html, QUOTE) : escT(o.text).replace(/\n/g, '<br>');
        quoteHtml = `<div style="margin-top:22px;font:13px/1.5 ${FONT};color:#777">${head}</div><blockquote style="margin:6px 0 0;padding:0 0 0 12px;border-left:2px solid #f47700;color:#444">${ob}</blockquote>`;
        quoteText = `\n\n${toText(head)}\n${String(o.text || toText(ob)).split('\n').map(l => '> ' + l).join('\n')}`;
        if (mode !== 'fwd') { inReplyTo = o.messageId; references = [...(o.references || []), o.messageId].filter(Boolean); }
        else atts = o.attachments.filter(a => a.content).map(a => ({ filename: a.name, content: a.content, contentType: a.type }));
      }
    }
    for (const fl of req.files || []) atts.push({ filename: fl.originalname, content: fl.buffer, contentType: fl.mimetype });
    const sig = b.sig ? signature(req) : '';
    const htmlOut = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px"><div style="font:15px/1.6 ${FONT};color:#1a1a1a;max-width:680px">${body}${sig}${quoteHtml}</div></body></html>`;
    const text = `${toText(body)}${b.sig ? `\n\n— \n${toText(sanitize(settings().mail_signature || DEF_SIG(settings()), CLEAN))}\nMoguDeck · ${settings().store_name || ''}` : ''}${quoteText}`;
    const sent = await require('../mailer').sendFull({ to, cc, subject, html: htmlOut, text, inReplyTo, references, attachments: atts });
    IB().afterReply(sent.raw, mode !== 'fwd' && f === 'inbox' ? uid : null).catch(() => {});
    back(res, uid ? `/admin/bandeja/${uid}?f=${f}` : '/admin/bandeja?f=sent', `Enviado a ${[...to, ...cc].join(', ')}`);
  } catch (e) { back(res, backTo, `No se pudo enviar: ${e.message}`, true); }
});

r.get('/bandeja/:uid(\\d+)/adjunto/:i(\\d+)', async (req, res) => {
  try {
    const m = await IB().get(Number(req.params.uid), fol(req.query.f)); const a = m && m.attachments[Number(req.params.i)];
    if (!a) return res.status(404).send('No existe');
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(a.name)}`);
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(a.content);
  } catch (e) { res.status(500).send('No se pudo descargar'); }
});
r.post('/bandeja/:uid(\\d+)/borrar', async (req, res) => {
  const f = fol(req.query.f);
  try { await IB().remove(Number(req.params.uid), f); back(res, `/admin/bandeja${fq(f)}`, f === 'trash' ? 'Borrado para siempre' : 'Mensaje en la papelera (puedes recuperarlo desde Papelera)'); }
  catch (e) { back(res, '/admin/bandeja', `No se pudo borrar: ${e.message}`, true); }
});
r.post('/bandeja/:uid(\\d+)/recuperar', async (req, res) => {
  try { await IB().recover(Number(req.params.uid)); back(res, '/admin/bandeja?f=trash', 'Recuperado: está otra vez en Recibidos'); }
  catch (e) { back(res, '/admin/bandeja?f=trash', `No se pudo recuperar: ${e.message}`, true); }
});

// ---------- Respuestas rápidas y firma ----------
r.get('/bandeja/respuestas', (req, res) => {
  const qs = quick(), s = settings();
  send(res, shell(req, 'Correo', 'quick', html`
    <section class="panel"><h2>Firma</h2><p class="small muted">Va al final de cada correo que envíes desde aquí, con el nombre de MoguDeck y la dirección de la web debajo.</p>
      <form method="post" action="/admin/bandeja/firma" data-reload>
        <div class="me" data-mail-editor data-name="html"><div class="me-bar" role="toolbar"><button type="button" data-cmd="bold"><b>N</b></button><button type="button" data-cmd="italic"><i>K</i></button><button type="button" data-link>🔗</button></div>
          <div class="me-area me-short" contenteditable="true" role="textbox" aria-label="Firma">${raw(sanitize(s.mail_signature || DEF_SIG(s), CLEAN))}</div><input type="hidden" name="html"></div>
        <p><button class="btn">Guardar firma</button></p></form></section>
    <section class="panel"><h2>Respuestas rápidas</h2>
      <p class="small muted">Textos que metes con un clic al contestar. <code>{nombre}</code> se cambia por el nombre de quien te escribió. Se crean marcando «Guardar como respuesta rápida» al enviar, o aquí:</p>
      ${qs.length ? html`<ul class="bx-quick">${qs.map((q, i) => html`<li><details><summary><b>${q.t}</b></summary><div class="bx-qprev">${raw(sanitize(q.h, CLEAN))}</div></details>
        <form method="post" action="/admin/bandeja/respuestas/${i}/borrar" class="inline" data-reload><button class="btn small ghost danger">Borrar</button></form></li>`)}</ul>` : html`<p class="muted">Aún no hay ninguna.</p>`}
      <form method="post" action="/admin/bandeja/respuestas" data-reload class="bx-newq">
        <label>Nombre<input name="t" maxlength="60" required placeholder="Horario de la tienda"></label>
        <div class="me" data-mail-editor data-name="html"><div class="me-bar" role="toolbar"><button type="button" data-cmd="bold"><b>N</b></button><button type="button" data-cmd="italic"><i>K</i></button><button type="button" data-cmd="insertUnorderedList">•</button><button type="button" data-link>🔗</button></div>
          <div class="me-area me-short" contenteditable="true" role="textbox" aria-label="Texto de la respuesta" data-placeholder="Hola, {nombre}: …"></div><input type="hidden" name="html"></div>
        <p><button class="btn">Añadir respuesta rápida</button></p></form>
    </section><script src="/static/mailedit.js"></script>`));
});
r.post('/bandeja/firma', (req, res) => { setSetting('mail_signature', sanitize(String(req.body.html || ''), CLEAN).slice(0, 4000)); back(res, '/admin/bandeja/respuestas', 'Firma guardada'); });
r.post('/bandeja/respuestas', (req, res) => {
  const t = String(req.body.t || '').trim().slice(0, 60), h = sanitize(String(req.body.html || ''), CLEAN);
  if (!t || !toText(h)) return back(res, '/admin/bandeja/respuestas', 'Pon nombre y texto', true);
  const q = quick(); q.push({ t, h }); setSetting('mail_quick', JSON.stringify(q.slice(-30)));
  back(res, '/admin/bandeja/respuestas', 'Respuesta rápida añadida');
});
r.post('/bandeja/respuestas/:i(\\d+)/borrar', (req, res) => { const q = quick(); q.splice(Number(req.params.i), 1); setSetting('mail_quick', JSON.stringify(q)); back(res, '/admin/bandeja/respuestas', 'Borrada'); });

module.exports = r;
