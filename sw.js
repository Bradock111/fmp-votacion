// Guarda la app en el celular para que abra aunque no haya senal. Los votos nunca pasan por aca.
const V = 'fmp-1';
const BASE = ['./', 'app.js', 'estilo.css', 'logo.png', 'extra.png', 'icono-192.png', 'manifest.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(BASE)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  const mio = u.origin === location.origin, letra = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (e.request.method !== 'GET' || !(mio || letra)) return;
  const red = () => fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(V).then(k => k.put(e.request, c)); } return r; });
  const guardado = () => caches.match(e.request, { ignoreSearch: mio });
  // Lo propio: primero la red (asi llegan las actualizaciones), con 3 s de paciencia. Las letras: primero lo guardado.
  e.respondWith(letra ? guardado().then(r => r || red()) : guardado().then(g => {
    if (!g) return red();
    return Promise.race([red().catch(() => g), new Promise(s => setTimeout(() => s(g), 3000))]);
  }));
});
