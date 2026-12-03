'use strict';
// Auditoría de acciones: todo lo que se hace desde el admin (staff) y lo que hacen los jugadores en la web (apuntarse, borrarse,
// subir o cambiar el mazo, check-in, reportar…). Se guarda quién, desde dónde, qué acción y el valor antes y después de lo que cambió.
// Funciona como middleware: antes de cada POST se fotografía lo que va a tocar y, al terminar, se compara.
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor_kind TEXT, actor TEXT, area TEXT, action TEXT, target TEXT,
  path TEXT, params TEXT, changes TEXT, status INTEGER, device TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(id);`);
try { db.exec('ALTER TABLE audit_log ADD COLUMN result TEXT'); } catch (e) { /* ya existe */ }

const SECRET = /pass|clave|password|token|secret|refresh|webhook|hash|claim|cookie|^code$/i;
const short = v => (v == null ? null : String(v).length > 160 ? String(v).slice(0, 157) + '…' : String(v));

// ---------- Qué se fotografía según la ruta ----------
const PL_FIELDS = { name: 'Nombre', username: 'Usuario de Melee', deck: 'Comandante', deck_value_cents: 'Valor del mazo', deck_bracket: 'Bracket', deck_legal: 'Mazo legal',
  paid: 'Pagado', paid_method: 'Forma de pago', paid_by: 'Cobrado por', waitlist: 'Lista de espera', dropped_round: 'Fuera desde la ronda', checked_in_at: 'Llegada',
  phone_locked: 'Móvil bloqueado', account_id: 'Cuenta' };
const playersOf = ev => new Map(db.prepare(`SELECT id, ${Object.keys(PL_FIELDS).join(', ')} FROM cmd_players WHERE event_id = ?`).all(ev).map(r => [r.id, r]));
const row = (table, id) => { try { return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) || null; } catch (e) { return null; } };
// Ajustes efectivos (con los valores por defecto), para que guardar el formulario sin tocar nada no salga como cambio
const settingsMap = () => { const o = require('./db').settings(); for (const k of Object.keys(o)) if (o[k] == null) o[k] = ''; return o; };
const podSnap = pod => {
  const p = row('cmd_pods', pod); if (!p) return null;
  const seats = db.prepare('SELECT s.player_id, s.place, pl.name FROM cmd_seats s JOIN cmd_players pl ON pl.id = s.player_id WHERE s.pod_id = ?').all(pod);
  return { 'Mesa': p.table_number, 'Resultado': p.reported ? 'sí' : 'no', 'Ganador': (seats.find(s => s.player_id === p.winner_id) || {}).name || null,
    ...Object.fromEntries(seats.map(s => [`Puesto de ${s.name}`, s.place])) };
};
// Devuelve { area, target, take() } para la ruta, o null si no se audita
function subject(req) {
  const p = req.path, m = (re) => p.match(re);
  let x;
  if (/\/vidas(\/|\.|$)|\/(porra|healthz|push\/|entrar$|admin\/login|admin\/logout)/.test(p)) return null; // el contador va aparte; lo demás no es una acción a auditar
  if ((x = m(/^\/admin\/commander\/(\d+)\/(jugadores|espera)\/(\d+)\//))) return { area: 'Commander', ev: +x[1], take: () => ({ players: playersOf(+x[1]) }), only: +x[3] };
  if ((x = m(/^\/admin\/commander\/(\d+)\/mesa\/(\d+)/))) return { area: 'Commander', ev: +x[1], take: () => ({ obj: podSnap(+x[2]) }) };
  if ((x = m(/^\/admin\/commander\/(\d+)(\/|$)/))) return { area: 'Commander', ev: +x[1], take: () => ({ obj: row('cmd_events', +x[1]), players: playersOf(+x[1]) }) };
  if ((x = m(/^\/commander\/(\d+)\//))) return { area: 'Commander (jugador)', ev: +x[1], take: () => ({ players: playersOf(+x[1]) }) };
  if ((x = m(/^\/admin\/torneos\/(\d+)/))) return { area: 'Torneos', target: (row('tournaments', +x[1]) || {}).name, take: () => ({ obj: row('tournaments', +x[1]) }) };
  if ((x = m(/^\/admin\/calendario\/(\d+)/))) return { area: 'Calendario', take: () => ({ obj: db.prepare('SELECT * FROM cal_acts WHERE aid = ?').get(+x[1]) || null }), target: ((db.prepare('SELECT title FROM cal_acts WHERE aid = ?').get(+x[1])) || {}).title };
  if ((x = m(/^\/admin\/cuentas\/(\d+)/))) return { area: 'Cuentas', take: () => ({ obj: row('accounts', +x[1]) }), target: (row('accounts', +x[1]) || {}).name };
  if (/^\/admin\/(ajustes|riftbound|magic)/.test(p)) return { area: 'Ajustes', take: () => ({ obj: settingsMap() }) };
  if (/^\/cuenta\//.test(p) && req.account) return { area: 'Mi cuenta', take: () => ({ obj: row('accounts', req.account.id) }) };
  if (/^\/admin\//.test(p)) { const z = p.split('/')[2] || ''; return { area: AREA[z] || (z ? z.replace(/^\w/, c => c.toUpperCase()) : 'Admin'), take: () => ({}) }; }
  return { area: 'Web', take: () => ({}) };
}

// ---------- Diferencias ----------
const yn = v => (v == null ? null : Number(v) ? 'sí' : 'no');
const eur = v => (v == null ? null : `${(Number(v) / 100).toFixed(2).replace('.', ',')} €`);
const FMT = { paid: yn, waitlist: yn, deck_legal: yn, phone_locked: yn, visible: yn, hidden: yn, deck_value_cents: eur, price_cents: eur, budget_cents: eur };
function diffObj(a, b, labels) {
  const out = [];
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (/^(updated_at|synced_at|details_synced_at|version|state|last_login|seen_at|fetched_at)$/.test(k)) continue;
    const va = a ? a[k] : undefined, vb = b ? b[k] : undefined;
    if (JSON.stringify(va ?? null) === JSON.stringify(vb ?? null)) continue;
    const secret = SECRET.test(k);
    const fmt = v => (secret ? (v ? '••••' : null) : FMT[k] ? FMT[k](v) : short(v));
    out.push({ field: (labels && labels[k]) || k, from: fmt(va), to: fmt(vb) });
  }
  return out;
}
function diffPlayers(a, b, only) {
  const out = [];
  const ids = new Set([...(a ? a.keys() : []), ...(b ? b.keys() : [])]);
  for (const id of ids) {
    if (only && id !== only && a.has(id) && b.has(id)) continue;
    const pa = a.get(id), pb = b.get(id), who = (pb || pa).name;
    if (!pa) { out.push({ who, field: 'Jugador', from: null, to: 'apuntado' + (pb.waitlist ? ' (lista de espera)' : '') }); continue; }
    if (!pb) { out.push({ who, field: 'Jugador', from: 'apuntado', to: 'borrado' }); continue; }
    for (const c of diffObj(pa, pb, PL_FIELDS)) out.push({ who, ...c });
  }
  return out;
}

const ACT = { pago: 'Pago', drop: 'Dejar fuera / volver', borrar: 'Borrar', datos: 'Editar datos', mazo: 'Mazo', 'mazo-detalle': 'Lista del mazo', subir: 'Subir de la espera',
  quitar: 'Quitar de la espera', llegada: 'Llegada', bloquear: 'Bloquear móvil', liberar: 'Liberar móvil', limpiar: 'Limpiar', resetear: 'Resetear', jugadores: 'Añadir jugadores',
  jugador: 'Añadir jugador', importar: 'Importar jugadores', ajustes: 'Ajustes del evento', emparejar: 'Emparejar ronda', final: 'Mesa final', deshacer: 'Deshacer ronda', mesa: 'Resultado de mesa',
  propuesta: 'Propuesta de resultado', 'confirmar-todas': 'Confirmar resultados', terminar: 'Terminar evento', reabrir: 'Reabrir evento', cambiar: 'Cambiar mesas', timer: 'Tiempo de ronda',
  premio: 'Premio', duplicar: 'Duplicar evento', apuntarme: 'Apuntarse', borrarme: 'Borrarse', checkin: 'Check-in', reportar: 'Reportar resultado', valor: 'Validar mazo',
  publicar: 'Publicar', ocultar: 'Ocultar', editar: 'Editar', uniones: 'Unir con torneo', restaurar: 'Volver al de su web', mantener: 'Mantener el cambio', registro: 'Crear cuenta',
  mazos: 'Mis mazos', reclamar: 'Reclamar ficha', clave: 'Cambiar contraseña', conectar: 'Conectar', desconectar: 'Desconectar', leer: 'Leer ahora', anadir: 'Añadir' };
// Nombre de la acción a partir de la ruta (también para las filas viejas: se calcula al mostrar)
const ST = { aprobar: 'aprobar', rechazar: 'rechazar', aprobada: 'aprobar', rechazada: 'rechazar', ok: 'aprobar', no: 'descartar', pagada: 'marcar pagada', cumplida: 'marcar cumplida', cancelar: 'cancelar' };
const ROUTES = [
  [/^\/admin\/ajustes\/probar/, 'Probar conexión'], [/^\/admin\/ajustes\/imagen/, 'Cambiar imagen del juego'], [/^\/admin\/ajustes/, 'Guardar ajustes'],
  [/^\/admin\/vincular\/unir/, 'Unir fichas'], [/^\/admin\/vincular\/no/, 'Marcar como personas distintas'], [/^\/admin\/vincular\/separar/, 'Separar fichas'], [/^\/admin\/vincular\/olvidar/, 'Descartar sugerencia'],
  [/\/pareja\/auto$/, 'Hacer parejas automáticas'], [/\/pareja\/quitar$/, 'Quitar pareja'], [/\/pareja$/, 'Hacer pareja'],
  [/\/check\/\d+\/borrar$/, 'Borrar tarea de la lista'], [/\/check\/\d+$/, 'Marcar tarea de la lista'], [/\/torneos\/\d+\/check$/, 'Añadir tarea a la lista'],
  [/\/torneos\/\d+\/fecha$/, 'Cambiar fecha'], [/\/torneos\/\d+\/notificar$/, 'Avisar a los jugadores'], [/\/torneos\/\d+\/sync$/, 'Sincronizar torneo'], [/\/premio\/\d+\/borrar$/, 'Quitar premio'], [/\/premio$/, 'Dar premio'],
  [/\/comunidad\/especial\/\d+\/dar$/, 'Dar insignia'], [/\/comunidad\/especial\/\d+\/quitar$/, 'Quitar insignia'], [/\/comunidad\/especial\/\d+\/borrar$/, 'Borrar insignia'], [/\/comunidad\/especial\/\d+$/, 'Editar insignia'], [/\/comunidad\/especial$/, 'Crear insignia'],
  [/\/comunidad\/recompensa\/\d+\/persona$/, 'Cambiar jugador del «Se busca»'], [/\/comunidad\/recompensa\/\d+\/(\w+)$/, m => `«Se busca»: ${ST[m[1]] || m[1]}`], [/\/comunidad\/recompensa$/, 'Poner «Se busca»'],
  [/\/comunidad\/momento\/\d+\/(\w+)$/, m => `Momento: ${ST[m[1]] || m[1]}`], [/\/comunidad\/casual\/\d+\/borrar$/, 'Borrar partida casual'], [/\/comunidad\/lfg\/\d+\/cancelar$/, 'Cancelar quedada'],
  [/\/sorteo\/nuevo$/, 'Crear sorteo'], [/\/sorteo\/tickets$/, 'Dar o quitar tickets'], [/\/sorteo\/\d+\/tickets$/, 'Dar o quitar tickets'], [/\/sorteo\/\d+\/girar$/, 'Girar la ruleta'], [/\/sorteo\/\d+\/config$/, 'Configurar sorteo'],
  [/\/sorteo\/\d+\/persona$/, 'Añadir persona al sorteo'], [/\/sorteo\/\d+\/recalcular$/, 'Recalcular tickets'], [/\/sorteo\/\d+\/reiniciar$/, 'Empezar el sorteo de cero'], [/\/sorteo\/\d+\/piedad$/, 'Activar Piedad acumulativa'], [/\/sorteo\/\d+\/deshacer$/, 'Deshacer tirada'], [/\/sorteo\/\d+\/borrar$/, 'Borrar sorteo'],
  [/\/papelera\/\d+\/restaurar$/, 'Restaurar o deshacer desde la papelera'], [/\/bandeja\/\d+\/recuperar$/, 'Recuperar correo de la papelera'], [/\/bandeja\/enviar$/, 'Enviar correo'], [/\/bandeja\/\d+\/borrar$/, 'Borrar correo'], [/\/bandeja\/firma$/, 'Guardar firma'], [/\/bandeja\/respuestas\/\d+\/borrar$/, 'Borrar respuesta rápida'], [/\/bandeja\/respuestas$/, 'Guardar respuestas rápidas'],
  [/\/correo\/prueba$/, 'Enviar correo de prueba'], [/^\/admin\/copias/, 'Copia de seguridad'], [/^\/admin\/sync$/, 'Sincronizar ahora'],
  [/\/cuentas\/solicitud\/\d+\/aprobar$/, 'Aprobar unión de ficha'], [/\/cuentas\/solicitud\/\d+\/rechazar$/, 'Rechazar unión de ficha'], [/\/cuentas\/\d+\/clave$/, 'Generar enlace de acceso'], [/\/cuentas\/\d+\/nueva-clave$/, 'Poner contraseña'],
  [/\/cuentas\/\d+\/sesiones$/, 'Cerrar sus sesiones'], [/\/cuentas\/\d+\/unir$/, 'Unir cuenta con ficha'], [/\/cuentas\/\d+\/desunir$/, 'Quitar unión con ficha'], [/\/cuentas\/\d+\/datos$/, 'Editar datos'], [/\/cuentas\/\d+\/borrar$/, 'Borrar cuenta'], [/\/cuentas\/\d+\/mazos/, 'Editar mazo'],
  [/\/jugadores\/[^/]+\/cuenta$/, 'Unir ficha con cuenta'], [/\/jugadores\/[^/]+\/ficha$/, 'Editar ficha'],
  [/\/liga\/\d+\/borrar$/, 'Borrar liga'], [/\/liga\/\d+\/editar$/, 'Editar liga'], [/\/liga\/\d+\/toggle/, 'Meter o sacar torneo de la liga'], [/^\/admin\/liga$/, 'Crear liga'],
  [/\/plantillas\/\d+\/borrar$/, 'Borrar plantilla'], [/\/plantillas\/\d+$/, 'Editar plantilla'], [/\/plantillas$/, 'Crear plantilla'],
  [/\/prestamos\/solicitud\/\d+\/(\w+)$/, m => `Préstamo: ${ST[m[1]] || m[1]}`], [/\/prestamos\/\d+\/quitar$/, 'Quitar mazo de préstamo'], [/\/prestamos\/\d+\/pedir$/, 'Pedir mazo prestado'], [/\/prestamos$/, 'Añadir mazo de préstamo'],
  [/\/cambios\/vaciar$/, 'Vaciar cambios'], [/\/cambios\/\d+\/borrar$/, 'Borrar cambio'], [/\/usuarios\/\d+\/borrar$/, 'Borrar usuario del admin'], [/\/usuarios\/\d+\/clave$/, 'Cambiar contraseña de usuario del admin'], [/^\/admin\/usuarios$/, 'Crear usuario del admin'],
  [/\/meta\/leer$/, 'Leer el meta'], [/\/precios\/actualizar$/, 'Actualizar precios'], [/\/precios\/fuente$/, 'Cambiar fuente de precios'], [/\/nombres\/actualizar$/, 'Actualizar nombres'], [/\/recalcular-mazos$/, 'Recalcular mazos'],
  [/\/juez\/\w+$/, 'Llamada al juez'], [/\/espera\/\d+\/subir$/, 'Subir de la espera'], [/\/espera\/\d+\/quitar$/, 'Quitar de la espera'],
  [/^\/registro/, 'Crear cuenta'], [/^\/entrar\/codigo$/, 'Entrar con código'], [/^\/entrar\/enlace/, 'Entrar con enlace'], [/^\/entrar-clave$/, 'Entrar con contraseña'], [/^\/salir$/, 'Cerrar sesión'],
  [/^\/busco-mesa\/\d+\/apuntar$/, 'Apuntarse a una quedada'], [/^\/busco-mesa\/\d+\/salir$/, 'Salir de una quedada'], [/^\/busco-mesa\/\d+\/cancelar$/, 'Cancelar quedada'], [/^\/busco-mesa$/, 'Crear quedada'],
  [/^\/recompensas\/proponer$/, 'Proponer «Se busca»'], [/^\/cuenta\/datos$/, 'Editar sus datos'], [/^\/cuenta\/borrar$/, 'Borrar su cuenta'], [/^\/cuenta\/mazos\/\d+\/borrar$/, 'Borrar mazo'],
];
function actionOf(p) {
  for (const [re, l] of ROUTES) { const m = p.match(re); if (m) return typeof l === 'function' ? l(m) : l; }
  const segs = p.split('/').filter(Boolean).filter(s => !/^\d+$/.test(s) && s !== 'admin' && s !== 'commander');
  const last = segs[segs.length - 1] || 'crear';
  const l = ACT[last] || ACT[segs[segs.length - 2]] || last;
  return l.charAt(0).toUpperCase() + l.slice(1);
}
const AREA = { papelera: 'Papelera', vincular: 'Jugadores', cuentas: 'Cuentas', jugadores: 'Jugadores', comunidad: 'Comunidad', sorteo: 'Sorteos', bandeja: 'Correo', correo: 'Correo', liga: 'Ligas', plantillas: 'Plantillas',
  prestamos: 'Préstamos', usuarios: 'Usuarios del admin', copias: 'Copias de seguridad', sync: 'Sincronización', meta: 'Meta', precios: 'Precios', nombres: 'Jugadores', cambios: 'Cambios', calendario: 'Calendario', momentos: 'Comunidad', 'valor-mazo': 'Mazos' };
// Lo enviado, en claro: solo campos con nombre conocido; las fichas de jugador se cambian por su nombre
const PARAM = { person_key: 'Jugador', key: 'Ficha', a: 'Ficha', b: 'Con', src: 'Ficha', dst: 'De', note: 'Nota', reason: 'Motivo', random: 'Al azar', phase: 'Fase', n: 'Tickets', tickets: 'Tickets', amount: 'Cantidad',
  delta: 'Tickets', name: 'Nombre', title: 'Título', email: 'Email', to: 'Para', subject: 'Asunto', round: 'Ronda', date: 'Fecha', place: 'Puesto', winner: 'Ganador', game: 'Juego', role: 'Rol', username: 'Usuario', nick: 'Nick', melee: 'Usuario de Melee' };
function paramsText(p, path = '') {
  const out = [];
  let people = null; try { people = require('./people'); } catch (e) { /* sin nombres */ }
  for (const [k, v] of Object.entries(p || {})) {
    if (!PARAM[k] || v == null || v === '') continue;
    let val = String(v);
    if (/^(person_key|key|a|b|src|dst)$/.test(k) && people && /^[a-z]+:/.test(val)) try { val = people.publicName(val) || val; } catch (e) { /* tal cual */ }
    if (/^(a|b)$/.test(k) && /\/pareja/.test(path) && /^\d+$/.test(val)) { const r = db.prepare('SELECT name FROM cmd_players WHERE id = ?').get(Number(val)); if (r) val = r.name; }
    if (k === 'random') val = Number(v) ? 'sí' : 'no';
    out.push({ field: PARAM[k], value: val });
  }
  return out;
}
function device(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim().replace(/^::ffff:/, '');
  const masked = ip.includes('.') ? ip.split('.').slice(0, 3).join('.') + '.x' : ip.split(':').slice(0, 3).join(':') + ':…';
  const ua = String(req.headers['user-agent'] || '');
  return `${/iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Otro'} · ${masked}`;
}
function params(body) {
  const o = {};
  for (const [k, v] of Object.entries(body || {})) { if (SECRET.test(k) || /^(_csrf|list|deck_list|cards|names|info|text)$/.test(k)) continue; o[k] = short(v); }
  return o;
}

function middleware(req, res, next) {
  if (req.method !== 'POST') return next();
  let sub = null; try { sub = subject(req); } catch (e) { sub = null; }
  if (!sub) return next();
  let before = {}; try { before = sub.take(); } catch (e) { before = {}; }
  const startedPath = req.path, body = params(req.body);
  res.on('finish', () => {
    try {
      let after = {}; try { after = sub.take(); } catch (e) { after = {}; }
      const changes = [...(before.obj !== undefined || after.obj !== undefined ? diffObj(before.obj, after.obj).map(c => ({ who: sub.target || '', ...c })) : []),
        ...(before.players && after.players ? diffPlayers(before.players, after.players, sub.only) : [])];
      // El mensaje que vio quien lo hizo («Insignia dada», «Pareja hecha»…), sacado de la redirección
      let result = null;
      try { const loc = String(res.getHeader('location') || ''); const u = new URL(loc, 'http://x'); result = u.searchParams.get('ok') ? '✓ ' + u.searchParams.get('ok') : u.searchParams.get('err') ? '✗ ' + u.searchParams.get('err') : null; } catch (e) { result = null; }
      const staff = req.user && /^\/admin\//.test(startedPath);
      const acc = req.account;
      let actor = staff ? req.user.username : acc ? (acc.name || acc.email) : null;
      if (!actor && req.body && req.body.by && sub.ev) { const p = db.prepare('SELECT name FROM cmd_players WHERE id = ? AND event_id = ?').get(Number(req.body.by), sub.ev); actor = p ? `${p.name} (sin cuenta)` : null; }
      const target = sub.target || (sub.ev ? (db.prepare('SELECT name FROM cmd_events WHERE id = ?').get(sub.ev) || {}).name : null);
      // Solo se guardan las acciones que cambian algo o las que fallan (si no, sería ruido: búsquedas, vistas previas…)
      if (!changes.length && res.statusCode < 400 && !/^\/admin\//.test(startedPath)) return;
      db.prepare('INSERT INTO audit_log (at, actor_kind, actor, area, action, target, path, params, changes, status, device, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(Date.now(), staff ? 'staff' : acc ? 'cuenta' : 'anónimo', actor || 'anónimo', sub.area, actionOf(startedPath), target || null, startedPath,
          JSON.stringify(body), JSON.stringify(changes.slice(0, 200)), res.statusCode, device(req), result ? short(result) : null);
    } catch (e) { /* la auditoría nunca rompe nada */ }
  });
  next();
}

function list({ q, area, kind, before, limit = 200 } = {}) {
  const w = [], a = [];
  if (area) { w.push('area = ?'); a.push(area); }
  if (kind) { w.push('actor_kind = ?'); a.push(kind); }
  if (before) { w.push('id < ?'); a.push(before); }
  if (q) { w.push('(actor LIKE ? OR target LIKE ? OR changes LIKE ? OR action LIKE ?)'); a.push(...Array(4).fill(`%${q}%`)); }
  return db.prepare(`SELECT * FROM audit_log ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY id DESC LIMIT ?`).all(...a, limit)
    .map(r => { const params = JSON.parse(r.params || '{}'); const z = (r.path || '').split('/')[2];
      return { ...r, params, changes: JSON.parse(r.changes || '[]'), action: r.path ? actionOf(r.path) : r.action, area: areaLabel(r.area), sent: paramsText(params, r.path || '') }; });
}
const areaLabel = a => AREA[String(a || '').toLowerCase()] || a;
const areas = () => db.prepare('SELECT DISTINCT area FROM audit_log ORDER BY area').all().map(r => ({ value: r.area, label: areaLabel(r.area) }));

module.exports = { middleware, list, areas, actionOf };
