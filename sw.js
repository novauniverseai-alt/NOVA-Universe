/* NOVA UNIVERSE — service worker.
 * Что делает: после первого открытия сохраняет оболочку приложения (index.html, иконки, manifest),
 * поэтому NOVA запускается без интернета (сами ответы ИИ, конечно, нужны сеть или локальная модель).
 * Чего НЕ делает: не трогает запросы к чужим адресам — API провайдеров, py.py, CDN, поиск.
 * Чтобы выпустить обновление, поменяйте VERSION. */
const VERSION = "nova-v28";
const VM_CACHE = "nova-vm-assets";   // пакет Alpine, ставится кнопкой в NOVA
const SHELL = ["./", "./index.html", "./manifest.json", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./nova-features.js", "./nova-vm.js", "./nova-extras.js", "./nova-extras2.js", "./nova-extras.css", "./nova-theme.css", "./nova-ui.js", "./nova-icons.js", "./nova-artifacts.js", "./nova-projects.js", "./nova-projects.css", "./nova-jarvis.js", "./nova-llama.js"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.all(SHELL.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION && k !== VM_CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Виртуальные адреса пакета Alpine отдаём из его кэша (работает и без интернета).
  if (url.pathname.indexOf("/__nova_vm__/") !== -1) {
    event.respondWith((async () => {
      const c = await caches.open(VM_CACHE);
      // ключ строим от области service worker — одинаков для всех страниц NOVA, пакет хранится один раз
      const rest = url.pathname.split("/__nova_vm__/")[1] || "";
      const canon = self.registration.scope + "__nova_vm__/" + rest;
      const hit = (await c.match(canon, { ignoreSearch: true, ignoreVary: true })) || (await c.match(req.url, { ignoreSearch: true, ignoreVary: true }));
      if(!hit){ try{ const cs = await self.clients.matchAll(); cs.forEach(c => c.postMessage({ t: "nova-vm-miss", url: req.url })); }catch(e){} }
      return hit || new Response("Alpine не установлен", { status: 404 });
    })());
    return;
  }
  // Файлы Alpine-VM (папка vm/) — сотни МБ: их кэширует сам браузер, в кэш оболочки не кладём.
  if (url.pathname.indexOf("/vm/") !== -1) return;

  // Страница: сначала сеть (чтобы приходили обновления), без сети — из кэша.
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put("./index.html", copy)); }
        return res;
      } catch (e) {
        return (await caches.match("./index.html")) || (await caches.match("./")) || Response.error();
      }
    })());
    return;
  }

  // Остальное своё: из кэша, иначе из сети с докладкой в кэш.
  event.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    } catch (e) {
      return Response.error();
    }
  })());
});
