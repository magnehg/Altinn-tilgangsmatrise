/* tilganger.no – viser nettleservarslene (api/varsler.php). Mellomlagrer ingenting. */
self.addEventListener('push', (e) => {
  const d = e.data.json();
  e.waitUntil(self.registration.showNotification(d.tittel, { body: d.tekst, tag: d.id, icon: 'assets/ikon-192.png', data: d.lenke }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(new URL(e.notification.data, self.registration.scope).href));
});
