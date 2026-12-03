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
const fol = q => (q === 'sent' ? 'sent' : 'inbox');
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

// ---------- Bandeja ----------
const folderTabs = f => html`<nav class="tabs ptabs"><a href="/admin/bandeja" class="${f === 'inbox' ? 'on' : ''}">Recibidos</a><a href="/admin/bandeja?f=sent" class="${f === 'sent' ? 'on' : ''}">Enviados</a><a href="/admin/bandeja/respuestas">Respuestas rápidas y firma</a></nav>`;
r.get('/bandeja', async (req, res) => {
  const f = fol(req.query.f), page = Math.max(1, Number(req.query.p) || 1), per = 30;
  if (!IB().enabled()) return send(res, adminPage(req, 'Correo', html`<section class="panel"><p>El correo no está configurado (faltan SMTP_* o IMAP_* en el <code>.env</code>). <a href="/admin/correo">Ver Conexiones › Correo</a></p></section>`));
  let L = null, err = null;
  try { L = await IB().list(page, per, f); } catch (e) { err = e.message; }
  const pages = L ? Math.max(1, Math.ceil(L.total / per)) : 1;
  send(res, adminPage(req, 'Correo', html`${folderTabs(f)}
    <div class="bx-top"><p class="muted">Buzón <b>${IB().cfg().user}</b>${L ? ` · ${L.total} ${L.total === 1 ? 'mensaje' : 'mensajes'}` : ''}. Solo lo ven los administradores.</p>
      <a class="jbtn" href="/admin/bandeja/nuevo">Escribir</a></div>
    ${err ? html`<div class="flash err">No se pudo abrir el buzón: ${err}</div>` : ''}
    ${L && L.items.length ? html`<div class="bx-list">${L.items.map(m => html`<a class="bx-row ${m.seen || f === 'sent' ? '' : 'new'}" href="/admin/bandeja/${m.uid}${f === 'sent' ? '?f=sent' : ''}">
        <span class="bx-from">${f === 'sent' ? html`Para: ${m.to}` : m.fromName || m.from}</span>
        <span class="bx-subj">${m.answered ? html`<span class="bx-ans" title="Contestado">↩</span> ` : ''}${m.subject}${m.att ? html` <span class="pill">adjunto</span>` : ''}</span><span class="bx-date">${when(m.date)}</span></a>`)}</div>
      ${pages > 1 ? html`<p class="bx-pages">${page > 1 ? html`<a href="/admin/bandeja?f=${f}&p=${page - 1}">← Más nuevos</a>` : ''} <span class="muted">Página ${page} de ${pages}</span> ${page < pages ? html`<a href="/admin/bandeja?f=${f}&p=${page + 1}">Más antiguos →</a>` : ''}</p>` : ''}`
    : err ? '' : html`<p class="muted">No hay mensajes.</p>`}`));
});

// Editor (lo usan la respuesta dentro del mensaje y «Escribir»)
function composer(req, o) {
  const qs = quick();
  return html`<form method="post" action="/admin/bandeja/enviar" enctype="multipart/form-data" class="bx-compose" data-compose data-reload>
    <input type="hidden" name="uid" value="${o.uid || ''}"><input type="hidden" name="f" value="${o.folder || 'inbox'}">
    ${o.modes ? html`<div class="bx-modes" role="radiogroup" aria-label="Tipo de respuesta">${o.modes.map((m, i) => html`<label class="${i ? '' : 'on'}"><input type="radio" name="mode" value="${m.k}" ${i ? '' : 'checked'}
        data-to="${m.to}" data-cc="${m.cc}" data-subject="${m.subject}"> ${m.label}</label>`)}</div>` : html`<input type="hidden" name="mode" value="new">`}
    <div class="bx-fields">
      <label>Para<input name="to" value="${o.to || ''}" required autocomplete="off" placeholder="nombre@correo.com, otra@correo.com"></label>
      <label>Copia<input name="cc" value="${o.cc || ''}" autocomplete="off" placeholder="(opcional)"></label>
      <label>Asunto<input name="subject" value="${o.subject || ''}" required maxlength="200"></label>
    </div>
    <div class="me" data-mail-editor data-name="html" data-first="${o.firstName || ''}">
      <div class="me-bar" role="toolbar" aria-label="Formato">
        <button type="button" data-cmd="bold" title="Negrita (Ctrl+B)"><b>N</b></button>
        <button type="button" data-cmd="italic" title="Cursiva (Ctrl+I)"><i>K</i></button>
        <button type="button" data-cmd="underline" title="Subrayado (Ctrl+U)"><u>S</u></button>
        <span class="me-sep"></span>
        <button type="button" data-cmd="formatBlock" data-arg="h3" title="Título">T</button>
        <button type="button" data-cmd="insertUnorderedList" title="Lista">•</button>
        <button type="button" data-cmd="insertOrderedList" title="Lista numerada">1.</button>
        <button type="button" data-cmd="formatBlock" data-arg="blockquote" title="Cita">❝</button>
        <span class="me-sep"></span>
        <button type="button" data-link title="Enlace (Ctrl+K)">🔗</button>
        <button type="button" data-cmd="foreColor" data-arg="#f47700" title="Naranja"><span style="color:#f47700">A</span></button>
        <button type="button" data-cmd="removeFormat" title="Quitar formato">⌫</button>
        ${qs.length ? html`<select class="me-quick" aria-label="Respuesta rápida"><option value="">Respuesta rápida…</option>${qs.map((q, i) => html`<option value="${i}">${q.t}</option>`)}</select>` : ''}
      </div>
      <div class="me-area" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Mensaje" data-placeholder="Escribe aquí…">${raw(o.body || '')}</div>
      <input type="hidden" name="html">
      ${qs.length ? raw(`<script type="application/json" class="me-quick-data">${JSON.stringify(qs.map(q => q.h)).replace(/</g, '\\u003c')}</script>`) : ''}
    </div>
    <div class="bx-foot">
      <label class="bx-files">📎 Adjuntar<input type="file" name="files" multiple hidden></label><span class="bx-filelist small muted"></span>
      <label class="check-inline small"><input type="checkbox" name="sig" value="1" checked> Añadir firma</label>
      <details class="bx-saveq small"><summary>Guardar como respuesta rápida</summary><input name="quick_name" maxlength="60" placeholder="Nombre (p. ej. «Horario de la tienda»)"></details>
      <button class="jbtn bx-send">Enviar</button>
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
  const doc = body
    ? `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank"><style>body{font:15px/1.5 system-ui,sans-serif;margin:16px;color:#111;background:#fff}img{max-width:100%;height:auto}</style></head><body>${body}</body></html>`
    : `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>body{font:15px/1.5 system-ui,sans-serif;margin:16px;color:#111;background:#fff;white-space:pre-wrap;word-wrap:break-word}</style></head><body>${escT(m.text)}</body></html>`;
  const remote = m.html && /<img[^>]+src=["']?https?:/i.test(m.html);
  const me = String(IB().cfg().user || '').toLowerCase();
  const who = m.replyToAddr || m.fromAddr;
  const all = [...m.toAddrs, ...m.ccAddrs].filter(a => a && a.toLowerCase() !== me && a.toLowerCase() !== who.toLowerCase());
  const re = /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`, fw = /^(rv|fwd?):/i.test(m.subject) ? m.subject : `Rv: ${m.subject}`;
  const first = (String(m.from).replace(/<.*>/, '').replace(/"/g, '').trim().split(/\s+/)[0] || '').replace(/@.*/, '');
  const modes = f === 'sent' ? [{ k: 'fwd', label: 'Reenviar', to: '', cc: '', subject: fw }]
    : [{ k: 'reply', label: 'Responder', to: who, cc: '', subject: re },
      ...(all.length ? [{ k: 'all', label: 'Responder a todos', to: who, cc: all.join(', '), subject: re }] : []),
      { k: 'fwd', label: 'Reenviar', to: '', cc: '', subject: fw }];
  send(res, adminPage(req, m.subject, html`<p><a href="/admin/bandeja${f === 'sent' ? '?f=sent' : ''}">← ${f === 'sent' ? 'Enviados' : 'Recibidos'}</a></p>
    <section class="panel bx-head">
      <dl class="bx-meta"><dt>De</dt><dd>${m.from}</dd><dt>Para</dt><dd>${m.to}</dd>${m.cc ? html`<dt>Copia</dt><dd>${m.cc}</dd>` : ''}${m.replyTo ? html`<dt>Responder a</dt><dd>${m.replyTo}</dd>` : ''}<dt>Fecha</dt><dd>${when(m.date)}${m.answered ? html` <span class="pill">↩ contestado</span>` : ''}</dd></dl>
      <div class="actions">
        <a class="jbtn small" href="#responder" data-open-reply>${f === 'sent' ? 'Reenviar' : 'Responder'}</a>
        ${remote && !imgs ? html`<a class="btn small ghost" href="/admin/bandeja/${m.uid}?f=${f}&img=1">Mostrar imágenes de internet</a>` : ''}
        <form method="post" action="/admin/bandeja/${m.uid}/borrar?f=${f}" class="inline" onsubmit="return confirm('¿Mandar este mensaje a la papelera del buzón?')"><button class="btn small ghost danger">Borrar</button></form>
      </div>
      ${m.attachments.length ? html`<p class="bx-atts">${m.attachments.map(a => html`<a class="pill" href="/admin/bandeja/${m.uid}/adjunto/${a.i}?f=${f}">📎 ${a.name} <small>${size(a.size)}</small></a> `)}</p>` : ''}
    </section>
    <iframe class="bx-body" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" srcdoc="${doc}" title="Contenido del mensaje"></iframe>
    <section class="panel bx-replybox" id="responder"><h2>${f === 'sent' ? 'Reenviar' : 'Contestar'}</h2>
      ${composer(req, { uid: m.uid, folder: f, modes, to: modes[0].to, cc: modes[0].cc, subject: modes[0].subject, firstName: first, body: '<p><br></p>' })}
      <p class="small muted">El mensaje original va citado debajo de tu respuesta. Se guarda en Enviados del buzón.</p></section>
    <script src="/static/mailedit.js"></script>`));
});

r.get('/bandeja/nuevo', (req, res) => {
  send(res, adminPage(req, 'Escribir correo', html`<p><a href="/admin/bandeja">← Correo</a></p>
    <section class="panel">${composer(req, { to: String(req.query.to || '').slice(0, 300), subject: String(req.query.asunto || '').slice(0, 200), body: '<p><br></p>' })}</section>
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
  try { await IB().remove(Number(req.params.uid), fol(req.query.f)); back(res, `/admin/bandeja${fol(req.query.f) === 'sent' ? '?f=sent' : ''}`, 'Mensaje borrado'); }
  catch (e) { back(res, '/admin/bandeja', `No se pudo borrar: ${e.message}`, true); }
});

// ---------- Respuestas rápidas y firma ----------
r.get('/bandeja/respuestas', (req, res) => {
  const qs = quick(), s = settings();
  send(res, adminPage(req, 'Correo', html`${folderTabs('quick')}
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
