'use strict';
const path = require('path');
const express = require('express');
const config = require('./config');
const auth = require('./auth');
const sync = require('./sync');

const app = express();
if (config.trustProxy) app.set('trust proxy', 1);
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
// Versión de los estáticos: cambia con cada despliegue, así el navegador no se queda con el CSS/JS viejo
const ASSET_V = (() => {
  const dir = path.join(__dirname, '..', 'public'), h = require('crypto').createHash('sha1');
  for (const f of require('fs').readdirSync(dir).filter(f => /\.(css|js)$/.test(f)).sort()) h.update(require('fs').readFileSync(path.join(dir, f)));
  return h.digest('hex').slice(0, 8);
})();
app.use((req, res, next) => {
  const send = res.send.bind(res);
  res.send = body => send(typeof body === 'string' && /^\s*<!doctype html/i.test(body) ? body.replace(/(\/static\/[\w.-]+\.(?:css|js))"/g, `$1?v=${ASSET_V}"`) : body);
  next();
});
// Publicación bajo una subruta (BASE_PATH): nginx quita el prefijo y aquí se añade a enlaces y redirecciones
if (config.basePath) {
  const B = config.basePath;
  const rewrite = s => s.replace(/(\s(?:href|src|action)=")\/(?!\/)/g, `$1${B}/`);
  app.use((req, res, next) => {
    const redirect = res.redirect.bind(res);
    res.redirect = (a, b) => {
      const fix = u => (typeof u === 'string' && u.startsWith('/') && !u.startsWith('//') ? B + u : u);
      return b === undefined ? redirect(fix(a)) : redirect(a, fix(b));
    };
    const send = res.send.bind(res);
    res.send = body => {
      if (typeof body === 'string' && /^\s*<!doctype html/i.test(body)) body = rewrite(body);
      return send(body);
    };
    next();
  });
}
// Formularios enviados desde la propia página (cabecera X-Fetch): en vez de redirigir y recargar, se contesta con datos
// { ok, msg, redirect } y la página se actualiza sola. Una página HTML como respuesta a un POST pide el envío normal ({ fallback }).
app.use((req, res, next) => {
  if (req.method !== 'POST' || req.get('X-Fetch') !== '1') return next();
  const B = config.basePath || '';
  res.redirect = (a, b) => {
    const url = String(b === undefined ? a : b);
    if (/^https?:/i.test(url)) return res.json({ ok: true, msg: null, redirect: url });
    const u = new URL(url, 'http://x');
    const ok = u.searchParams.get('ok'), err = u.searchParams.get('err'), undo = u.searchParams.get('undo');
    u.searchParams.delete('ok'); u.searchParams.delete('err'); u.searchParams.delete('undo');
    res.set('Cache-Control', 'no-store');
    return res.json({ ok: !err, msg: err || ok || null, undo: !err && /^\d+$/.test(undo || '') ? Number(undo) : null, redirect: B + u.pathname + u.search + u.hash });
  };
  const send = res.send.bind(res);
  res.send = body => {
    if (typeof body === 'string' && !/json/.test(res.get('Content-Type') || '')) {
      if (/^\s*<!doctype html/i.test(body)) { res.status(200).type('json'); return send(JSON.stringify({ fallback: true })); }
      if (res.statusCode >= 400) { res.type('json'); return send(JSON.stringify({ ok: false, msg: body.replace(/<[^>]+>/g, '').slice(0, 300) || 'No se pudo guardar' })); }
    }
    return send(body);
  };
  next();
});
app.use('/uploads', express.static(path.join(config.dataDir, 'uploads'), { maxAge: '7d' }));
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', setHeaders: (res, f) => { if (f.endsWith('.avif')) res.setHeader('Content-Type', 'image/avif'); } }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(auth.sessionMiddleware);
const accounts = require('./accounts');
app.use(accounts.middleware);
app.use((req, res, next) => require('./reqctx').run({ account: req.account, path: req.path }, next));
app.use(auth.sameOrigin);
app.use(require('./audit').middleware); // auditoría de acciones (admin y jugadores)

app.get('/healthz', (req, res) => {
  const ext = s => { try { const x = require(s).state(); return { running: x.running, lastList: x.lastList, lastError: x.lastError, connected: x.connected, info: x.pageInfo }; } catch (e) { return null; } };
  res.json({ ok: true, sync: sync.state(), riftbound: ext('./riftbound'), eventlink: ext('./eventlink') });
});
app.use('/admin', require('./routes/admin'));
app.use('/', require('./routes/cuenta'));
app.use('/', require('./routes/emparejamientos').pub);
app.use('/', require('./routes/comunidad').router);
app.use('/', require('./routes/casual'));
app.use('/', require('./routes/public'));

// Página no encontrada (en vez del «Cannot GET» en inglés de Express)
const errPage = (req, res, code, title, msg) => {
  if (res.headersSent) return;
  res.status(code);
  if (!req.accepts('html') || /\.json$/.test(req.path)) return res.json({ error: msg });
  try {
    const { publicPage, html } = require('./views/html');
    res.send(String(publicPage(title, html`<h1>${title}</h1><p>${msg}</p><p><a class="jbtn" href="/">Ir a los torneos</a></p>`)));
  } catch (e) { res.send(msg); }
};
app.use((req, res) => errPage(req, res, 404, 'Página no encontrada', 'Esta dirección no existe o ya no está disponible.'));
app.use((err, req, res, next) => {
  // Errores del cliente (dirección mal escrita, envío demasiado grande…): no son fallos del servidor
  const st = err instanceof URIError ? 400 : (err.status >= 400 && err.status < 500 ? err.status : 500);
  if (st >= 500) console.error(err);
  errPage(req, res, st, st === 413 ? 'Demasiado grande' : st >= 500 ? 'Algo ha fallado' : 'Dirección no válida',
    st === 413 ? 'Lo que has enviado ocupa demasiado.' : st >= 500 ? 'Ha habido un error en el servidor. Prueba otra vez en un momento.' : 'Revisa el enlace: tiene algún carácter que no se entiende.');
});

auth.ensureAdmin();
app.listen(config.port, process.env.HOST || '0.0.0.0', () => {
  console.log(`Torneos escuchando en http://localhost:${config.port}`);
  sync.start();
  require('./backup').start();
  require('./pricedb').start();
  require('./decks').start();
  require('./cardimg').start();
  require('./precons').start();
  require('./cardnames').start();
  require('./tgbot').start();
  require('./jupcal').start();
  require('./jupay').start();
  require('./riftbound').start();
  require('./eventlink').start();
});
