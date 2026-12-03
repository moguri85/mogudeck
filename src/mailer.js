'use strict';
// Correo saliente por SMTP (datos en el .env: SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM). Si falta, no se envía nada.
const config = require('./config');
const { log } = require('./db');

let tx = null;
const enabled = () => !!(config.smtp.host && config.smtp.user && config.smtp.pass);
function transport() {
  if (tx) return tx;
  const nodemailer = require('nodemailer');
  const port = config.smtp.port || 465;
  tx = nodemailer.createTransport({ host: config.smtp.host, port, secure: port === 465, auth: { user: config.smtp.user, pass: config.smtp.pass },
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
  return tx;
}
// send({ to, subject, text, html }) → promesa; nunca deja la contraseña en el log
async function send(m) {
  if (!enabled()) throw new Error('El correo no está configurado');
  const from = config.smtp.from || config.smtp.user;
  try {
    const r = await transport().sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html });
    log('info', `Correo enviado a ${m.to}: ${m.subject}`);
    return r;
  } catch (e) { log('warn', `No se pudo enviar el correo a ${m.to}: ${e.message}`); tx = null; throw e; }
}
module.exports = { enabled, send };
