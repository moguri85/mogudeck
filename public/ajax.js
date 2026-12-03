// Guardar sin recargar: los formularios POST del admin y de Mi cuenta se envían por detrás. El servidor contesta
// { ok, msg, redirect } (ver server.js); se avisa con un mensaje abajo y se actualiza solo lo que ha cambiado de la página
// (Idiomorph), sin perder la posición ni lo que estés escribiendo en otros campos. Si algo falla, se envía como siempre.
(function () {
  if (!window.fetch || !window.Idiomorph || !window.DOMParser || !window.FormData) return;
  const B = window.__BASE || '';
  const admin = document.body.classList.contains('admin');
  const cuenta = /^\/cuenta(\/|$)/.test(location.pathname.slice(B.length));
  if (!admin && !cuenta) return;
  const MAIN = admin ? 'main.content' : 'main.pub';

  // ---- Aviso abajo ----
  let tw = null, tt = null;
  function toast(msg, err, undo) {
    if (!msg) return;
    if (!tw) { tw = document.createElement('div'); tw.className = 'xtoast'; tw.setAttribute('role', 'status'); tw.setAttribute('aria-live', 'polite'); document.body.appendChild(tw); }
    tw.textContent = msg; tw.className = 'xtoast on' + (err ? ' err' : '') + (undo ? ' undo' : '');
    if (undo) {
      // Botón «Deshacer»: vuelve a como estaba (Papelera) y recarga lo que se ve
      const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Deshacer';
      b.onclick = async () => {
        b.disabled = true;
        try {
          const r = await fetch(`${B}/admin/papelera/${undo}/restaurar`, { method: 'POST', body: new URLSearchParams({ volver: clean(location.href).pathname.slice(B.length) }), credentials: 'same-origin', headers: { 'X-Fetch': '1', Accept: 'application/json' } });
          const j = await r.json();
          toast(j.msg || 'Deshecho', j.ok === false);
          if (j.ok !== false) await refresh(clean(location.href).href);
        } catch (e) { location.reload(); }
      };
      tw.appendChild(b);
    }
    clearTimeout(tt); tt = setTimeout(() => { tw.className = 'xtoast' + (err ? ' err' : ''); }, err ? 6000 : undo ? 9000 : 3200);
  }
  const clean = u => { const x = new URL(u, location.href); x.searchParams.delete('ok'); x.searchParams.delete('err'); x.searchParams.delete('undo'); return x; };

  // ---- Actualizar la página con lo nuevo ----
  const dirty = el => {
    if (el.type === 'hidden' || el.type === 'submit' || el.type === 'button') return false;
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.tagName === 'SELECT') return [...el.options].some(o => o.selected !== o.defaultSelected);
    return el.value !== el.defaultValue;
  };
  function runScript(old) {
    const s = document.createElement('script');
    for (const a of old.attributes) s.setAttribute(a.name, a.value);
    s.textContent = old.textContent;
    old.replaceWith(s);
  }
  function morph(cur, next, form) {
    const added = [];
    Idiomorph.morph(cur, next, {
      morphStyle: 'outerHTML', ignoreActiveValue: true,
      callbacks: {
        // Lo que estás escribiendo en otro formulario no se pisa
        beforeNodeMorphed: (o, n) => {
          // El selector de comandante se pinta en el navegador: si su valor no ha cambiado se deja tal cual; si ha cambiado, se vuelve a montar
          if (o.nodeType === 1 && o.hasAttribute('data-cmd-pick')) { if (o.dataset.value === (n.getAttribute && n.getAttribute('data-value'))) return false; o.__cp = false; return true; }
          return !(o.nodeType === 1 && /^(INPUT|TEXTAREA|SELECT)$/.test(o.tagName) && !(form && form.contains(o)) && dirty(o));
        },
        // Lo que has abierto o cerrado (menús, plegables) se queda como está
        beforeAttributeUpdated: (name, el) => !(name === 'open' && el.tagName === 'DETAILS'),
        beforeNodeRemoved: n => !(n.nodeType === 1 && n.hasAttribute && n.hasAttribute('data-keep')),
        afterNodeAdded: n => { if (n.nodeType === 1) added.push(n); },
      },
    });
    // Los <script> nuevos (no los que ya estaban) se ejecutan
    for (const n of added) (n.tagName === 'SCRIPT' ? [n] : [...n.querySelectorAll('script')]).forEach(s => { if (s.isConnected) runScript(s); });
  }
  async function refresh(url, form) {
    const r = await fetch(url, { credentials: 'same-origin', headers: { 'X-Fetch': '1' }, cache: 'no-store' });
    if (r.redirected && new URL(r.url).pathname !== location.pathname) { location.href = r.url; return; }
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    const nm = doc.querySelector(MAIN), cm = document.querySelector(MAIN);
    if (!nm || !cm) { location.href = url; return; }
    document.querySelectorAll('body > .undo-toast').forEach(t => t.remove()); // si sigue haciendo falta, vuelve con lo nuevo
    morph(cm, nm, form);
    const ns = doc.querySelector('aside.sidenav'), cs = document.querySelector('aside.sidenav');
    if (ns && cs) morph(cs, ns, null);
    if (doc.title) document.title = doc.title;
    if (window.MT) window.MT.init(document);
  }

  // ---- Envío ----
  function classic(f, sub) {
    if (sub && sub.name) { const h = document.createElement('input'); h.type = 'hidden'; h.name = sub.name; h.value = sub.value; f.appendChild(h); }
    HTMLFormElement.prototype.submit.call(f);
  }
  let sending = false;
  document.addEventListener('submit', async e => {
    const f = e.target;
    if (e.defaultPrevented || !(f instanceof HTMLFormElement)) return;
    if ((f.getAttribute('method') || 'get').toLowerCase() !== 'post' || f.hasAttribute('data-reload')) return;
    if (f.target && f.target !== '_self') return;
    const action = new URL(f.action, location.href);
    if (action.origin !== location.origin || /\/(login|logout|salir|entrar|registro)$/.test(action.pathname)) return;
    e.preventDefault();
    if (sending) return;
    const sub = e.submitter && e.submitter.form === f ? e.submitter : null;
    const fd = new FormData(f);
    if (sub && sub.name) fd.append(sub.name, sub.value);
    const multipart = (f.getAttribute('enctype') || '').toLowerCase() === 'multipart/form-data';
    sending = true; f.classList.add('sending'); if (sub) sub.disabled = true;
    let j = null;
    try {
      const r = await fetch(action.href, { method: 'POST', body: multipart ? fd : new URLSearchParams(fd), credentials: 'same-origin', headers: { 'X-Fetch': '1', Accept: 'application/json' } });
      j = await r.json();
    } catch (err) { j = null; }
    sending = false; f.classList.remove('sending'); if (sub) sub.disabled = false;
    if (!j || j.fallback) { classic(f, sub); return; }
    const err = j.ok === false || !!j.error;
    toast(j.msg || j.error || (j.draw && j.draw.name ? `Le toca a ${j.draw.name}` : err ? 'No se pudo guardar' : 'Guardado'), err, j.undo);
    try {
      if (j.redirect) {
        const u = clean(j.redirect);
        if (u.pathname !== location.pathname) { if (j.msg) u.searchParams.set(err ? 'err' : 'ok', j.msg); if (j.undo) u.searchParams.set('undo', j.undo); location.href = u.href; return; }
        history.replaceState(history.state, '', u.pathname + u.search + location.hash);
        await refresh(u.pathname + u.search, f);
      } else await refresh(clean(location.href).href, f);
    } catch (e2) { location.reload(); }
  });
  // Quitar ?ok= / ?err= de la dirección tras una carga normal (para que al refrescar no vuelva a salir el aviso)
  if (/[?&](ok|err|undo)=/.test(location.search)) history.replaceState(history.state, '', clean(location.href).href);
})();
