'use strict';
// Bandeja de entrada del correo de la web (hola@…) por IMAP, para verla desde el admin (solo administradores).
// Usa IMAP_HOST/IMAP_PORT/IMAP_USER/IMAP_PASS del .env; si faltan, los del SMTP (mismo buzón del cPanel).
const config = require('./config');
const { log } = require('./db');

const env = (k, d = '') => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : d);
const cfg = () => ({ host: env('IMAP_HOST', config.smtp.host), port: Number(env('IMAP_PORT', 993)), user: env('IMAP_USER', config.smtp.user), pass: env('IMAP_PASS', config.smtp.pass) });
const enabled = () => { const c = cfg(); return !!(c.host && c.user && c.pass); };

// Carpetas: 'inbox' (entrada) o 'sent' (enviados, la que el servidor marca como \\Sent)
async function folderPath(client, folder) {
  if (folder !== 'sent' && folder !== 'trash' && folder !== 'dmarc') return 'INBOX';
  const boxes = await client.list();
  if (folder === 'dmarc') {
    const b = boxes.find(x => /^(INBOX[./])?DMARC$/i.test(x.path)); if (b) return b.path;
    const sp = (boxes.find(x => x.path === 'INBOX') || {}).delimiter || '.', p = `INBOX${sp}DMARC`;
    try { await client.mailboxCreate(p); } catch (e) { /* ya existe */ }
    return p;
  }
  if (folder === 'trash') {
    const t = boxes.find(x => x.specialUse === '\\Trash') || boxes.find(x => /^(INBOX\.)?(Trash|Papelera|Deleted( Items| Messages)?)$/i.test(x.path));
    if (t) return t.path;
    const sp = (boxes.find(x => x.path === 'INBOX') || {}).delimiter || '.', tp = `INBOX${sp}Trash`;
    try { await client.mailboxCreate(tp); } catch (e) { /* ya existe */ }
    return tp;
  }
  const b = boxes.find(x => x.specialUse === '\\Sent') || boxes.find(x => /^(INBOX\.)?(Sent|Enviados)( Items| Messages)?$/i.test(x.path));
  if (b) return b.path;
  const sep = (boxes.find(x => x.path === 'INBOX') || {}).delimiter || '.';
  const path = `INBOX${sep}Sent`;
  try { await client.mailboxCreate(path); } catch (e) { /* ya existe */ }
  return path;
}
async function withBox(fn, { write = false, folder = 'inbox' } = {}) {
  const { ImapFlow } = require('imapflow');
  const c = cfg();
  const client = new ImapFlow({ host: c.host, port: c.port, secure: c.port === 993, auth: { user: c.user, pass: c.pass }, logger: false, socketTimeout: 30000 });
  await client.connect();
  try {
    const lock = await client.getMailboxLock(await folderPath(client, folder), { readOnly: !write });
    try { return await fn(client); } finally { lock.release(); }
  } finally { try { await client.logout(); } catch (e) { /* ya cerrada */ } }
}
const addr = a => (a && a.length ? a.map(x => (x.name ? `${x.name} <${x.address}>` : x.address)).join(', ') : '');

// Informes DMARC (los mandan Google, Outlook… cada día): se apartan a la carpeta DMARC para que no llenen la bandeja.
// Se resumen en Conexiones › Correo
const isDmarcSearch = { or: [{ from: 'dmarc' }, { subject: 'Report domain:' }] };
let swept = 0;
async function sweepDmarc(force = false) {
  if (!enabled() || (!force && Date.now() - swept < 60e3)) return 0;
  swept = Date.now();
  return withBox(async client => {
    const uids = (await client.search(isDmarcSearch, { uid: true })) || [];
    if (!uids.length) return 0;
    await client.messageMove(uids.join(','), await folderPath(client, 'dmarc'), { uid: true });
    unreadCache.at = 0;
    return uids.length;
  }, { write: true }).catch(e => { log('warn', `Apartar informes DMARC: ${e.message}`); return 0; });
}
// Lee los adjuntos (XML, .xml.gz o .zip) de los informes de los últimos días y cuenta, por quien informa, cuántos correos
// «de mogudeck.es» pasaron DMARC y cuántos no (y desde qué IP)
function unzipFirst(buf) {
  const zlib = require('zlib');
  // Directorio central: tamaño y posición reales del primer fichero (algunos zip ponen 0 en la cabecera local)
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip sin directorio');
  const cd = buf.readUInt32LE(e + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error('zip raro');
  const method = buf.readUInt16LE(cd + 10), csize = buf.readUInt32LE(cd + 20), lho = buf.readUInt32LE(cd + 42);
  const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28), data = buf.subarray(start, start + csize);
  return method === 8 ? zlib.inflateRawSync(data) : data;
}
function xmlOf(a) {
  const zlib = require('zlib'), n = String(a.filename || '').toLowerCase(), c = a.content;
  if (/\.zip$/.test(n) || (c[0] === 0x50 && c[1] === 0x4b)) return unzipFirst(c).toString('utf8');
  if (/\.gz$/.test(n) || (c[0] === 0x1f && c[1] === 0x8b)) return zlib.gunzipSync(c).toString('utf8');
  return c.toString('utf8');
}
let dmarcCache = { at: 0, v: null };
async function dmarcSummary(days = 14) {
  if (!enabled()) return null;
  if (dmarcCache.v && Date.now() - dmarcCache.at < 3 * 3600e3) return dmarcCache.v;
  await sweepDmarc(true);
  const { simpleParser } = require('mailparser');
  const v = await withBox(async client => {
    const uids = ((await client.search({ since: new Date(Date.now() - days * 86400e3) }, { uid: true })) || []).slice(-80);
    const by = {}, fails = [];
    let reports = 0;
    for (const uid of uids) {
      const m = await client.fetchOne(String(uid), { source: true }, { uid: true }); if (!m) continue;
      const p = await simpleParser(m.source);
      for (const a of p.attachments || []) {
        let x; try { x = xmlOf(a); } catch (e) { continue; }
        if (!/<feedback/i.test(x)) continue;
        reports++;
        const org = ((x.match(/<org_name>([^<]+)</i) || [])[1] || 'Desconocido').trim();
        const o = by[org] = by[org] || { org, mails: 0, ok: 0, bad: 0 };
        for (const row of x.match(/<record>[\s\S]*?<\/record>/gi) || []) {
          const n = Number((row.match(/<count>(\d+)</i) || [])[1] || 0), ev = (row.match(/<policy_evaluated>([\s\S]*?)<\/policy_evaluated>/i) || [])[1] || '';
          const pass = /<dkim>pass</i.test(ev) || /<spf>pass</i.test(ev), ip = (row.match(/<source_ip>([^<]+)</i) || [])[1] || '';
          o.mails += n; if (pass) o.ok += n; else { o.bad += n; fails.push({ org, ip, n }); }
        }
      }
    }
    return { days, reports, orgs: Object.values(by).sort((a, b) => b.mails - a.mails), fails: fails.slice(0, 10) };
  }, { folder: 'dmarc' });
  dmarcCache = { at: Date.now(), v };
  return v;
}
// Últimos mensajes (los más nuevos primero). page empieza en 1
async function list(page = 1, per = 30, folder = 'inbox', q = '') {
  if (folder === 'inbox') await sweepDmarc();
  return withBox(async client => {
    const exists = client.mailbox.exists || 0;
    // Sin leer de verdad (de toda la bandeja), y de paso se actualiza el contador del menú
    let unseen = 0;
    if (folder === 'inbox' && exists) try { unseen = ((await client.search({ seen: false }, { uid: true })) || []).length; unreadCache.n = unseen; unreadCache.at = Date.now(); } catch (e) { /* sin contador */ }
    if (!exists) return { total: 0, items: [], unseen };
    let range, total, byUid = false;
    q = String(q || '').trim().slice(0, 80);
    if (q) {
      // Buscar en remitente, destinatario, asunto y texto (en el servidor)
      const uids = (await client.search({ or: [{ from: q }, { to: q }, { subject: q }, { body: q }] }, { uid: true })) || [];
      total = uids.length;
      const pageUids = uids.slice().sort((x, y) => y - x).slice((page - 1) * per, page * per);
      if (!pageUids.length) return { total, items: [], unseen };
      range = pageUids.join(','); byUid = true;
    } else {
      total = exists;
      const hi = total - (page - 1) * per, lo = Math.max(1, hi - per + 1);
      if (hi < 1) return { total, items: [], unseen };
      range = `${lo}:${hi}`;
    }
    const items = [];
    const one = a => (a && a[0]) || {};
    for await (const m of client.fetch(range, { uid: true, envelope: true, flags: true, size: true, bodyStructure: true }, { uid: byUid })) {
      const att = JSON.stringify(m.bodyStructure || {}).includes('"disposition":"attachment"');
      const f = one(m.envelope.from), t = one(m.envelope.to);
      items.push({ uid: m.uid, from: addr(m.envelope.from), fromName: f.name || f.address || '', fromAddr: f.address || '',
        to: addr(m.envelope.to), toName: t.name || t.address || '', toAddr: t.address || '', subject: m.envelope.subject || '(sin asunto)',
        date: m.envelope.date ? new Date(m.envelope.date).getTime() : 0, seen: m.flags && m.flags.has('\\Seen'), answered: m.flags && m.flags.has('\\Answered'), size: m.size || 0, att });
    }
    return { total, unseen, items: items.sort((x, y) => y.uid - x.uid) };
  }, { folder });
}
// Un mensaje entero (y lo marca como leído)
async function get(uid, folder = 'inbox') {
  const { simpleParser } = require('mailparser');
  return withBox(async client => {
    const m = await client.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
    if (!m) return null;
    if (folder === 'inbox') try { await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true }); } catch (e) { /* solo lectura */ }
    const p = await simpleParser(m.source);
    unreadCache.at = 0; // que el contador se vuelva a mirar
    const list = a => (a ? [].concat(a).flatMap(x => x.value || []).map(v => v.address).filter(Boolean) : []);
    return { uid, folder, messageId: p.messageId || null, references: [].concat(p.references || []), answered: m.flags && m.flags.has('\\Answered'),
      fromAddr: list(p.from)[0] || '', replyToAddr: list(p.replyTo)[0] || '', toAddrs: list(p.to), ccAddrs: list(p.cc),
      from: p.from ? p.from.text : '', to: p.to ? p.to.text : '', cc: p.cc ? p.cc.text : '', replyTo: p.replyTo ? p.replyTo.text : '', subject: p.subject || '(sin asunto)',
      date: p.date ? p.date.getTime() : 0, html: p.html || null, text: p.text || '',
      attachments: (p.attachments || []).map((a, i) => ({ i, name: a.filename || `adjunto-${i + 1}`, type: a.contentType, size: a.size, content: a.content })) };
  }, { write: true, folder });
}
// Tras contestar: guarda la respuesta en Enviados y marca el original como contestado
async function afterReply(raw, uid) {
  return withBox(async client => {
    const sent = await folderPath(client, 'sent');
    try { await client.append(sent, raw, ['\\Seen']); } catch (e) { log('warn', `No se pudo guardar en Enviados: ${e.message}`); }
    if (uid) try { await client.messageFlagsAdd(String(uid), ['\\Answered'], { uid: true }); } catch (e) { /* da igual */ }
  }, { write: true });
}
async function remove(uid, folder = 'inbox') {
  return withBox(async client => {
    // Desde la papelera se borra para siempre; desde las demás, va a la papelera (se puede recuperar)
    if (folder === 'trash') await client.messageDelete(String(uid), { uid: true });
    else await client.messageMove(String(uid), await folderPath(client, 'trash'), { uid: true });
    unreadCache.at = 0;
  }, { write: true, folder });
}
// Sacar de la papelera: vuelve a Recibidos
async function recover(uid) {
  return withBox(async client => { await client.messageMove(String(uid), 'INBOX', { uid: true }); unreadCache.at = 0; }, { write: true, folder: 'trash' });
}
// Sin leer (para el contador del menú): se mira como mucho cada 5 minutos, por detrás
const unreadCache = { n: 0, at: 0, busy: false };
function unread() {
  if (enabled() && !unreadCache.busy && Date.now() - unreadCache.at > 5 * 60e3) {
    unreadCache.busy = true;
    sweepDmarc().then(() => withBox(async client => (await client.status('INBOX', { unseen: true })).unseen || 0)
      ).then(n => { unreadCache.n = n; }).catch(e => log('warn', `Bandeja de correo: ${e.message}`))
      .finally(() => { unreadCache.at = Date.now(); unreadCache.busy = false; });
  }
  return unreadCache.n;
}
module.exports = { withBox, _xmlOf: xmlOf, dmarcSummary, sweepDmarc, recover, enabled, list, get, remove, unread, cfg, afterReply };
