'use strict';
// Plantilla de los correos: HTML de tablas con estilos en línea (lo que entienden Gmail, Outlook y el correo del móvil),
// con los colores de la web (naranja #f47700 y negro), modo oscuro y versión en texto plano para los que no ven HTML.
const { settings } = require('./db');

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

// build({ base, title, preheader, hello, paras: [..], button: { label, url }, after: [..], note })
// base: URL pública de la web (para el logo y el pie). Devuelve { subject, html, text }
function build(o) {
  const s = settings();
  const shop = s.store_name || 'la tienda';
  const base = String(o.base || '').replace(/\/$/, '');
  const logo = base ? `${base}/static/img/icon-192.png` : '';
  const p = t => `<p style="margin:0 0 16px;font:16px/1.55 ${FONT};color:#1a1a1a">${t}</p>`;
  const btn = o.button ? `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr><td align="center" bgcolor="#f47700" style="border-radius:999px;mso-padding-alt:14px 28px">
      <a href="${esc(o.button.url)}" target="_blank" style="display:inline-block;padding:14px 28px;font:700 16px/1 ${FONT};color:#000000;text-decoration:none;border-radius:999px;background:#f47700">${esc(o.button.label)}</a>
    </td></tr></table>` : '';
  const html = `<!doctype html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(o.title)}</title>
<style>
  @media (prefers-color-scheme: dark) {
    .bg { background:#111111 !important } .card { background:#1c1c1c !important; border-color:#2a2a2a !important }
    .card p, .card h1, .card td { color:#f2f2f2 !important } .card .muted, .muted { color:#a3a3a3 !important } .card a { color:#ff9a3d !important }
  }
  @media (max-width: 600px) { .card { padding:28px 22px !important } h1 { font-size:24px !important } }
</style></head>
<body style="margin:0;padding:0;background:#f1f1f1" class="bg">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(o.preheader || '')}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background:#f1f1f1"><tr><td align="center" style="padding:28px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px">
    <tr><td style="background:#141414;border-radius:16px 16px 0 0;padding:18px 28px">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        ${logo ? `<td style="padding-right:12px"><img src="${esc(logo)}" width="36" height="36" alt="" style="display:block;border:0;border-radius:8px"></td>` : ''}
        <td style="font:800 20px/1 ${FONT};color:#ffffff;letter-spacing:.2px">Mogu<span style="color:#f47700">Deck</span></td>
        <td style="padding-left:12px;font:500 13px/1 ${FONT};color:#a3a3a3">${esc(shop)}</td>
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background:#f47700;font-size:0;line-height:0">&nbsp;</td></tr>
    <tr><td class="card" style="background:#ffffff;border:1px solid #e5e5e5;border-top:0;border-radius:0 0 16px 16px;padding:36px 36px 28px">
      <h1 style="margin:0 0 18px;font:800 26px/1.2 ${FONT};color:#111111">${esc(o.title)}</h1>
      ${o.hello ? p(esc(o.hello)) : ''}
      ${(o.paras || []).map(p).join('')}
      ${btn}
      ${(o.after || []).map(t => `<p class="muted" style="margin:0 0 12px;font:14px/1.5 ${FONT};color:#6b6b6b">${t}</p>`).join('')}
      ${o.button ? `<p class="muted" style="margin:18px 0 0;font:12px/1.5 ${FONT};color:#8a8a8a">Si el botón no funciona, copia esta dirección en el navegador:<br><a href="${esc(o.button.url)}" style="color:#c25e00;word-break:break-all">${esc(o.button.url)}</a></p>` : ''}
    </td></tr>
    <tr><td align="center" style="padding:20px 12px 0;font:12px/1.6 ${FONT};color:#8a8a8a" class="muted">
      ${esc(o.note || `Te escribimos desde la web de torneos de ${shop}.`)}<br>
      ${base ? `<a href="${esc(base)}/" style="color:#8a8a8a">${esc(base.replace(/^https?:\/\//, ''))}</a>` : ''}
    </td></tr>
  </table>
</td></tr></table></body></html>`;
  const strip = t => String(t).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  const text = [o.title, '', o.hello || '', ...(o.paras || []).map(strip), o.button ? `${o.button.label}: ${o.button.url}` : '', ...(o.after || []).map(strip), '', '—', `MoguDeck · ${shop}`, base]
    .filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim();
  return { html, text };
}
module.exports = { build, esc };
