// Service worker : met l'appli en cache pour qu'elle s'ouvre sans réseau sur chantier.
// Stratégie : "cache d'abord" pour les fichiers de l'appli (versionnés par CACHE).
// Les données (visites, photos) ne passent PAS par ce cache : elles sont dans IndexedDB.
// Pour publier une mise à jour : modifier les fichiers ET incrémenter CACHE.
const CACHE = 'vt-pv-v1.0.0';
const FICHIERS = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/db.js', 'js/dessin.js', 'js/plan.js', 'js/rapport.js', 'js/sauvegarde.js',
  'vendor/jspdf.umd.min.js', 'vendor/jszip.min.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req).then(res => {
    // tout fichier de l'appli récupéré en ligne est ajouté au cache
    if (res.ok) { const copie = res.clone(); caches.open(CACHE).then(c => c.put(req, copie)); }
    return res;
  }).catch(() => req.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
