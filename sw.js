/* Офлайн-режим.
   - Страница и словари (index.html, words/*.js, words/*.csv): сначала из сети — так новая версия видна сразу при запуске;
     без интернета или если сеть не ответила за 4 секунды — из кэша.
   - Остальное (иконки, шрифты): сразу из кэша, а в фоне обновляется из сети. */
const VERSION = "gww-4";
const CORE = ["./", "index.html", "words/start.js", "manifest.webmanifest",
  "icons/apple-touch-icon.png", "icons/icon-192.png", "icons/icon-512.png", "icons/favicon-32.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && !k.startsWith("gww-tts")) /* звуки озвучки не трогаем */.map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com/.test(req.url);
  if (!sameOrigin && !isFont) return;
  const appFile = sameOrigin && (req.mode === "navigate" || /\/$|\.html$|\/words\/.+\.(js|csv)$/.test(url.pathname));
  e.respondWith(caches.open(VERSION).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: sameOrigin });
    // для страницы — запрос по адресу (запрос навигации нельзя копировать с параметрами), с проверкой свежести
    const fresh = (appFile ? fetch(url.href, { cache: "no-cache", credentials: "same-origin" }) : fetch(req)).then(res => {
      if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
      return res;
    });
    if (!appFile) return cached || fresh.catch(() => cached);
    // страница: свежая из сети, но не дольше 4 секунд ожидания, иначе — сохранённая
    const timeout = new Promise(r => setTimeout(() => r(null), 4000));
    const net = fresh.catch(() => null);
    const res = await Promise.race([net, timeout]);
    return res || cached || net.then(r => r || Response.error());
  }));
});
