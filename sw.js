// Service worker minimal : permet d'installer le site sur l'écran d'accueil du téléphone.
// Il ne garde rien en cache : tout vient toujours du réseau (données à jour).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {});
