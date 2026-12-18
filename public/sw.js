/* Cross Core Ops Suite — service worker: device notifications (push) + the app opens on a bad connection.
   Push: shows a notification when the portal sends one, groups a conversation under one notification (same tag),
   and opens the exact place in the portal when the notification is clicked.
   Offline app (Dec 18 2026): the portal page and its libraries are kept on the device. The page is always asked from the
   network first (so a new build arrives as before); only if the network doesn't answer within a few seconds is the saved copy
   used. Data never goes through here — the database (Supabase) is always live. */
const CC_CACHE = 'cc-app-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keys = await caches.keys(); await Promise.all(keys.filter((k) => k.startsWith('cc-app-') && k !== CC_CACHE).map((k) => caches.delete(k)));
  await self.clients.claim(); })()));

const LIBS = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const SAME_STATIC = /\/(config\.js|manifest\.json|icon-192\.png|icon-512\.png|avatars\/[^/]+\.jpg)$/;
const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
async function put(req, res) { try { if (res && (res.ok || res.type === 'opaque')) { const c = await caches.open(CC_CACHE); await c.put(req, res.clone()); } } catch (_) { /* full or private mode */ } return res; }

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (/\/functions\/|\/rest\/|\/auth\//.test(url.pathname)) return;
    const page = req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html');
    if (page) {   // network first (new builds as before); the saved copy only when the network fails or hangs
      const key = new Request(self.registration.scope);
      e.respondWith((async () => {
        const net = fetch(req).then((r) => (r.ok && !url.search ? put(key, r) : r));
        e.waitUntil(net.catch(() => null));
        try { return await Promise.race([net, timeout(7000)]); }
        catch (_) { const c = await caches.match(key); if (c) return c; return net; }
      })());
      return;
    }
    if (SAME_STATIC.test(url.pathname)) {   // saved copy at once, refreshed in the background
      e.respondWith((async () => { const c = await caches.match(req); const net = fetch(req).then((r) => put(req, r)).catch(() => null);
        if (c) { e.waitUntil(net); return c; } return (await net) || new Response('', { status: 504 }); })());
    }
    return;
  }
  if (LIBS.test(req.url)) {   // versioned libraries and fonts: keep the first copy
    e.respondWith((async () => { const c = await caches.match(req); if (c) return c;
      try { return await put(req, await fetch(req)); } catch (err) { return new Response('', { status: 504 }); } })());
  }
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: 'Cross Core', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'Cross Core';
  const opts = {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!(d.tag && d.renotify),
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    timestamp: d.at ? Date.parse(d.at) : Date.now(),
    data: { link: d.link || null, nid: d.nid || null, chat: d.chat || null, at: d.at || null, person: d.person || null },
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const msg = { type: 'cc-open', link: data.link, nid: data.nid, chat: data.chat };
  e.waitUntil((async () => {
    const scope = self.registration.scope;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => w.url.startsWith(scope));
    if (win) { await win.focus(); win.postMessage(msg); return; }
    await self.clients.openWindow(scope + '#cc=' + encodeURIComponent(JSON.stringify(msg)));
  })());
});
