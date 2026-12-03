'use strict';
// Bandeja de entrada del correo de la web (hola@…) por IMAP, para verla desde el admin (solo administradores).
// Usa IMAP_HOST/IMAP_PORT/IMAP_USER/IMAP_PASS del .env; si faltan, los del SMTP (mismo buzón del cPanel).
const config = require('./config');
const { log } = require('./db');

const env = (k, d = '') => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const cfg = () => ({ host: env('IMAP_HOST', config.smtp.host), port: Number(env('IMAP_PORT', 993)), user: env('IMAP_USER', config.smtp.user), pass: env('IMAP_PASS', config.smtp.pass) });
const enabled = () => { const c = cfg(); return !!(c.host && c.user && c.pass); };

async function withBox(fn, { write = false } = {}) {
  const { ImapFlow } = require('imapflow');
  const c = cfg();
  const client = new ImapFlow({ host: c.host, port: c.port, secure: c.port === 993, auth: { user: c.user, pass: c.pass }, logger: false, socketTimeout: 30000 });
  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: !write });
    try { return await fn(client); } finally { lock.release(); }
  } finally { try { await client.logout(); } catch (e) { /* ya cerrada */ } }
}
const addr = a => (a && a.length ? a.map(x => (x.name ? `${x.name} <${x.address}>` : x.address)).join(', ') : '');

// Últimos mensajes (los más nuevos primero). page empieza en 1
async function list(page = 1, per = 30) {
  return withBox(async client => {
    const total = client.mailbox.exists || 0;
    if (!total) return { total: 0, items: [] };
    const hi = Math.max(1, total - (page - 1) * per), lo = Math.max(1, hi - per + 1);
    if (hi < 1 || (page - 1) * per >= total) return { total, items: [] };
    const items = [];
    for await (const m of client.fetch(`${lo}:${hi}`, { uid: true, envelope: true, flags: true, size: true, bodyStructure: true })) {
      const att = JSON.stringify(m.bodyStructure || {}).includes('"disposition":"attachment"');
      items.push({ uid: m.uid, from: addr(m.envelope.from), fromName: (m.envelope.from && m.envelope.from[0] && (m.envelope.from[0].name || m.envelope.from[0].address)) || '', subject: m.envelope.subject || '(sin asunto)',
        date: m.envelope.date ? new Date(m.envelope.date).getTime() : 0, seen: m.flags && m.flags.has('\\Seen'), size: m.size || 0, att });
    }
    return { total, items: items.sort((a, b) => b.uid - a.uid) };
  });
}
// Un mensaje entero (y lo marca como leído)
async function get(uid) {
  const { simpleParser } = require('mailparser');
  return withBox(async client => {
    const m = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
    if (!m) return null;
    try { await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } catch (e) { /* solo lectura */ }
    const p = await simpleParser(m.source);
    unreadCache.at = 0; // que el contador se vuelva a mirar
    return { uid, from: p.from ? p.from.text : '', to: p.to ? p.to.text : '', cc: p.cc ? p.cc.text : '', replyTo: p.replyTo ? p.replyTo.text : '', subject: p.subject || '(sin asunto)',
      date: p.date ? p.date.getTime() : 0, html: p.html || null, text: p.text || '',
      attachments: (p.attachments || []).map((a, i) => ({ i, name: a.filename || `adjunto-${i + 1}`, type: a.contentType, size: a.size, content: a.content })) };
  }, { write: true });
}
async function remove(uid) {
  return withBox(async client => {
    // A la papelera si existe; si no, se borra
    const boxes = await client.list();
    const trash = boxes.find(b => b.specialUse === '\\Trash') || boxes.find(b => /^(INBOX\.)?Trash$/i.test(b.path));
    if (trash) await client.messageMove(String(uid), trash.path, { uid: true }); else await client.messageDelete(String(uid), { uid: true });
    unreadCache.at = 0;
  }, { write: true });
}
// Sin leer (para el contador del menú): se mira como mucho cada 5 minutos, por detrás
const unreadCache = { n: 0, at: 0, busy: false };
function unread() {
  if (enabled() && !unreadCache.busy && Date.now() - unreadCache.at > 5 * 60e3) {
    unreadCache.busy = true;
    withBox(async client => (await client.status('INBOX', { unseen: true })).unseen || 0)
      .then(n => { unreadCache.n = n; }).catch(e => log('warn', `Bandeja de correo: ${e.message}`))
      .finally(() => { unreadCache.at = Date.now(); unreadCache.busy = false; });
  }
  return unreadCache.n;
}
module.exports = { enabled, list, get, remove, unread, cfg };
