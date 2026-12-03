// Bandeja de correo: con la página abierta y a la vista, se vuelve a leer cada minuto
(() => {
  const box = document.querySelector('.bx[data-live]'); if (!box) return;
  let busy = false, at = Date.now();
  const badge = d => d.querySelector('.sidenav a[href$="/admin/bandeja"]');
  async function tick() {
    if (busy || document.hidden || Date.now() - at < 55e3) return;
    const s = box.querySelector('.bx-search input[type=search]');
    if (s && (document.activeElement === s || s.value !== s.defaultValue)) return; // está escribiendo una búsqueda
    busy = true; at = Date.now();
    try {
      const r = await fetch(location.href, { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok || r.redirected) return;
      const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
      const nb = doc.querySelector('.bx[data-live]'); if (!nb) return;
      if (nb.innerHTML !== box.innerHTML) box.innerHTML = nb.innerHTML;
      const a = badge(document), b = badge(doc); if (a && b && a.outerHTML !== b.outerHTML) a.outerHTML = b.outerHTML;
    } catch (e) { /* sin red: se prueba en el siguiente minuto */ } finally { busy = false; }
  }
  setInterval(tick, 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
})();
