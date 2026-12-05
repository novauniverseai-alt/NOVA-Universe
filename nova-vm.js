/* NOVA VM — Alpine Linux внутри браузера (эмулятор v86) для запуска py.py «по требованию».
 *
 * Как это работает:
 *   • Страница НЕ грузит ничего, пока py.py не понадобился. Первый запрос к py.py (или кнопка
 *     «Запустить» в Настройках) загружает v86, включает Alpine и кладёт в него py.py
 *     (берётся из самой страницы — PY_SERVER_SOURCE_B64, всегда свежая версия).
 *   • Запросы NOVA к py.py перехватываются (см. installPyFetchAuth в index.html) и идут в VM:
 *     тело запроса пишется файлом в общую 9p-папку /opt/nova/io, по serial уходит «звонок»,
 *     мост vm/nova_bridge.py вызывает Flask-приложение py.py напрямую (test_client, без сети)
 *     и кладёт ответ файлом обратно. Сетевой порт внутри VM не нужен.
 *   • После N минут без запросов VM выключается и освобождает память.
 *
 * Установка: NovaVM.install() скачивает пакет (v86 + образ Alpine) один раз и кладёт в Cache Storage под
 * виртуальными адресами __nova_vm__/…; их отдаёт service worker (sw.js). Папка vm/ рядом с index.html
 * нужна только для сборки пакета (см. vm/README.md).
 */
(function(){
  "use strict";

  const CFG = {
    // Адрес manifest.json опубликованного пакета Alpine (его выкладывает workflow из vm/README.md).
    // Заполняется ОДИН раз разработчиком — пользователю ничего вводить не нужно.
    manifestUrl: "https://DevNull-Official.github.io/nova-alpine/nova-vm/manifest.json",
    cacheName: "nova-vm-assets",
    libv86:   "__nova_vm__/libv86.js",
    wasm:     "__nova_vm__/v86.wasm",
    bios:     "__nova_vm__/seabios.bin",
    vgaBios:  "__nova_vm__/vgabios.bin",
    bzimage:  "__nova_vm__/alpine/bzImage",
    initrd:   "__nova_vm__/alpine/initramfs",
    fsJson:   "__nova_vm__/alpine/fs.json",
    fsBase:   "__nova_vm__/alpine/flat/",
    memoryMB: 256,
    bootTimeoutMs: 120000,   // загрузка Alpine + импорт Flask в эмуляторе небыстрые
    loadTimeoutMs: 180000,
    requestTimeoutMs: 180000,
    patchInit: true,          // подменяем /init в initramfs своим скриптом (видимые ошибки, явная загрузка модулей 9p)
    cmdline: "rw root=host9p rootfstype=9p rootflags=trans=virtio,cache=loose rootwait modules=virtio_pci,9pnet,9pnet_virtio,9p tsc=reliable console=ttyS0 loglevel=6",
    IO: "/opt/nova/io",
    PY: "/opt/nova/py.py",
  };

  const BUILD = "2026-12-01b";            // версия этого файла — видна в «Диагностике», по ней понятно, какая сборка реально работает
  const LOCK_NAME = "nova-vm-leader";
  const bc = ("BroadcastChannel" in window) ? new BroadcastChannel("nova-vm") : null;
  const enc = new TextEncoder(), dec = new TextDecoder();
  /* ───────── собственный /init для initramfs ─────────
   * Стандартный init Alpine не смог смонтировать корень по 9p («No such device» — модуль 9p не загружен) и скрывает причину.
   * Дописываем к initramfs второй архив с нашим /init: он печатает, какие модули есть, грузит их в нужном порядке
   * (при необходимости — напрямую по пути) и монтирует корень. Ядро распаковывает склеенные архивы по очереди,
   * поэтому файлы второго архива заменяют одноимённые из первого. Сообщения только ASCII (serial читается побайтно). */
  const NOVA_INIT = `#!/bin/busybox sh
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
mount -t proc proc /proc 2>/dev/null
mount -t sysfs sysfs /sys 2>/dev/null
mount -t devtmpfs devtmpfs /dev 2>/dev/null
exec 0</dev/console 1>/dev/console 2>&1
mkdir -p /sysroot /tmp
say(){ echo "[nova-init] $*"; }
say "start, kernel $(uname -r)"
say "module files in initramfs:"
find /lib/modules \\( -name '9p*' -o -name 'netfs*' -o -name 'fscache*' -o -name 'virtio_pci*' \\) 2>/dev/null | head -n 12
for m in virtio_pci netfs fscache 9pnet 9pnet_virtio 9p; do modprobe $m 2>&1 | head -n 2; done
if ! grep -q 9p /proc/filesystems; then
  say "9p still not registered, trying insmod by path"
  for pat in netfs fscache 9pnet 9pnet_virtio 9p; do
    f=$(find /lib/modules -name "$pat.ko*" 2>/dev/null | head -n 1)
    if [ -z "$f" ]; then say "no module file for $pat"; continue; fi
    case "$f" in
      *.gz) /bin/busybox zcat "$f" > /tmp/m.ko 2>/dev/null && insmod /tmp/m.ko 2>&1 | head -n 2 ;;
      *) insmod "$f" 2>&1 | head -n 2 ;;
    esac
  done
fi
if grep -q 9p /proc/filesystems; then say "9p registered"; else say "NO 9p in /proc/filesystems"; fi
if mount -t 9p -o trans=virtio,version=9p2000.L,cache=loose,rw host9p /sysroot 2>&1; then
  say "root mounted, switching"
  mkdir -p /sysroot/proc /sysroot/sys /sysroot/dev
  mount --move /proc /sysroot/proc; mount --move /sys /sysroot/sys; mount --move /dev /sysroot/dev
  exec switch_root /sysroot /sbin/init
fi
say "ROOT MOUNT FAILED"
dmesg | tail -n 12
lsmod 2>/dev/null | head -n 15
exec /bin/busybox sh
`;
  function cpioNewc(entries){
    const parts = []; let ino = 1;
    const hex = (n) => n.toString(16).padStart(8, "0"), pad4 = (n) => (4 - (n % 4)) % 4;
    const add = (name, mode, data) => {
      const nameB = enc.encode(name + "\0"), size = data ? data.length : 0;
      const hdr = enc.encode("070701" + hex(ino++) + hex(mode) + hex(0) + hex(0) + hex(1) + hex(0) + hex(size) + hex(0) + hex(0) + hex(0) + hex(0) + hex(nameB.length) + hex(0));
      parts.push(hdr, nameB, new Uint8Array(pad4(hdr.length + nameB.length)));
      if(size){ parts.push(data, new Uint8Array(pad4(size))); }
    };
    for(const e of entries) add(e.name, e.mode, e.data);
    add("TRAILER!!!", 0, null);
    const total = parts.reduce((a, b) => a + b.length, 0), out = new Uint8Array(total); let o = 0;
    for(const x of parts){ out.set(x, o); o += x.length; }
    return out;
  }
  async function gzipBytes(u8){
    const cs = new CompressionStream("gzip"), w = cs.writable.getWriter();
    w.write(u8); w.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }

  const b64FromBytes = (u8) => { let s = ""; for(let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const bytesFromB64 = (b64) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

  const VM = {
    status: "off",            // off | booting | ready | error
    detail: "",
    emulator: null,
    _boot: null,
    _seq: 0,
    _pending: new Map(),      // id -> {resolve, reject}
    _waiters: [],             // ожидание служебных строк от моста
    _line: "",
    _idleTimer: null,
    _listeners: new Set(),

    onStatus(cb){ this._listeners.add(cb); return () => this._listeners.delete(cb); },
    _set(status, detail){
      this.status = status; this.detail = detail || "";
      if(status !== "booting"){ this._unhookConsole(); this._stopTicker(); if(status === "ready") this.progress = Object.assign(this.progress || {}, {pct: 100}); }
      this._listeners.forEach(cb => { try{ cb(status, this.detail, this.progress); }catch(e){} });
    },
    idleMinutes(){
      const v = window.State && State.settings && Number(State.settings.pyServerVmIdleMin);
      return Number.isFinite(v) ? v : 5;
    },

    _loadScript(url){
      return new Promise((resolve, reject) => {
        if(window.V86) return resolve();
        const s = document.createElement("script");
        s.src = url; s.onload = () => resolve();
        s.onerror = () => reject(new Error(`Не найден ${url}. Положите файлы VM в папку vm/ (см. vm/README.md)`));
        document.head.appendChild(s);
      });
    },

    // ждём служебную строку моста, например "@NOVA UP"
    _waitLine(re, ms, what){
      return new Promise((resolve, reject) => {
        const w = {re, resolve, reject, timer: setTimeout(() => {
          this._waiters = this._waiters.filter(x => x !== w);
          reject(new Error(`Таймаут: ${what}`));
        }, ms)};
        this._waiters.push(w);
      });
    },

    log: [],
    _onSerialByte(byte){
      if(byte === 10){                                   // \n
        const line = this._line.replace(/\r/g, "").trim();
        this._line = "";
        const i = line.indexOf("@NOVA ");
        if(i < 0){
          if(line){ this.log.push(line.slice(0, 300)); if(this.log.length > 300) this.log.shift();
            if(this.status === "booting" && this._cap <= 72){ this._bootLines++; this._phase(72, Math.min(70, 12 + this._bootLines * 0.9)); } }
          return;
        }
        this._onBridgeLine(line.slice(i + 6));
      }else{
        this._line += String.fromCharCode(byte);
        if(this._line.length > 4000) this._line = "";
      }
    },
    _onBridgeLine(msg){
      const m = /^D (\d+)$/.exec(msg);
      if(m){
        const p = this._pending.get(Number(m[1]));
        if(p){ this._pending.delete(Number(m[1])); p.resolve(); }
        return;
      }
      for(const w of [...this._waiters]){
        if(w.re.test(msg)){
          clearTimeout(w.timer);
          this._waiters = this._waiters.filter(x => x !== w);
          w.resolve(msg);
        }
      }
    },
    _send(text){ this.emulator.serial0_send(text); },

    // ───────── прогресс запуска (оценка: у эмулятора нет точного прогресса) ─────────
    progress: {pct: 0, label: "", t0: 0, elapsed: 0}, _cap: 10, _floor: 0, _ticker: null, _bootLines: 0,
    _beginProgress(){
      this.progress = {pct: 2, label: "загрузка эмулятора…", t0: Date.now(), elapsed: 0}; this._cap = 10; this._floor = 2; this._bootLines = 0;
      clearInterval(this._ticker);
      this._ticker = setInterval(() => {                    // плавно подтягиваем показание к потолку текущего этапа
        const p = this.progress; if(this.status !== "booting") return;
        p.pct = Math.min(this._cap, Math.max(this._floor, p.pct + (this._cap - p.pct) * 0.035));
        p.elapsed = (Date.now() - p.t0) / 1000;
        this._listeners.forEach(cb => { try{ cb(this.status, this.detail, p); }catch(e){} });
      }, 400);
    },
    _stopTicker(){ clearInterval(this._ticker); this._ticker = null; },
    _phase(cap, floor, label){
      this._cap = cap; if(floor != null) this._floor = Math.max(this._floor, floor);
      if(label){ this.progress.label = label; this.detail = label; }
      this.progress.pct = Math.max(this.progress.pct, this._floor);
    },

    // Запуск (идемпотентный): можно вызывать сколько угодно раз.
    ensure(){
      if(this.status === "ready") return Promise.resolve();
      if(!this.installedInfo()) return Promise.reject(Object.assign(new Error("Alpine не установлен — попросите ИИ «установить Alpine» или нажмите «Установить» в Настройках → py.py"), {code: "NOT_INSTALLED"}));
      if(this._boot) return this._boot;
      this._boot = (async () => {
        if(await this._leaderElsewhere()){ this._becomeFollower(); return; }
        try{ await this._start(); }
        catch(err){
          if(err && err.code === "REMOTE"){ this._becomeFollower(); return; }
          this._set("error", err.message);
          try{ this._destroy(); }catch(e){}
          throw err;
        }
      })().finally(() => { this._boot = null; });
      return this._boot;
    },

    // ───────── общий Alpine на все вкладки ─────────
    _remote: false, _releaseLock: null,
    async _leaderElsewhere(){
      if(this.emulator || this._releaseLock || !(navigator.locks && navigator.locks.query)) return false;
      try{ const q = await navigator.locks.query(); return q.held.some(l => l.name === LOCK_NAME); }catch(e){ return false; }
    },
    _becomeFollower(){ this._remote = true; this._set("ready", "общий Alpine (работает в другой вкладке)"); },
    _remoteRequest(method, path, headers, bytes, signal){
      return new Promise((resolve, reject) => {
        if(!bc) return reject(new Error("BroadcastChannel недоступен — общий Alpine в другой вкладке не достать"));
        const id = "r" + Math.random().toString(36).slice(2);
        const cleanup = () => { clearTimeout(timer); bc.removeEventListener("message", on); };
        const timer = setTimeout(() => { cleanup(); reject(new Error("Общий Alpine не ответил вовремя")); }, CFG.requestTimeoutMs);
        const on = (ev) => {
          const m = ev.data; if(!m || m.t !== "res" || m.id !== id) return;
          cleanup();
          if(m.err) return reject(new Error(m.err));
          resolve(new Response(m.status === 204 || m.status === 304 || !m.body ? null : m.body, {status: m.status, headers: new Headers(m.headers || {})}));
        };
        bc.addEventListener("message", on);
        if(signal) signal.addEventListener("abort", () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); }, {once: true});
        bc.postMessage({t: "req", id, method, path, headers, body: bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : null});
      });
    },

    // ───────── диагностика загрузки: журнал ядра, ошибки эмулятора и недостающие файлы ─────────
    _misses: [], _bootT0: 0,
    _failText(){
      const tail = this.log.slice(-8).join("\n");
      return "\n— Журнал (последние строки):\n" + (tail || "(пусто: ядро не вывело ни одной строки)") + (this._misses.length ? "\n— Не найдены файлы: " + this._misses.slice(-5).join(", ") : "") + "\n— Подробно: Настройки → py.py → «Диагностика».";
    },
    _hookConsole(){
      if(this._consoleHooked) return; this._consoleHooked = true;
      const self = this;
      this._orig = {error: console.error, warn: console.warn};
      const wrap = (kind) => function(){
        try{ const t = Array.from(arguments).map(a => (a && a.message) ? a.message : (typeof a === "object" ? JSON.stringify(a).slice(0, 120) : String(a))).join(" ").slice(0, 220);
          if(self.status === "booting") { self.log.push("[консоль " + kind + "] " + t); if(self.log.length > 400) self.log.shift(); } }catch(e){}
        return self._orig[kind].apply(console, arguments);
      };
      console.error = wrap("error"); console.warn = wrap("warn");
      this._onErr = (e) => { if(this.status === "booting") this.log.push("[ошибка JS] " + (e.message || (e.reason && e.reason.message) || "?") ); };
      window.addEventListener("error", this._onErr); window.addEventListener("unhandledrejection", this._onErr);
    },
    _unhookConsole(){
      if(!this._consoleHooked) return; this._consoleHooked = false;
      try{ console.error = this._orig.error; console.warn = this._orig.warn; }catch(e){}
      try{ window.removeEventListener("error", this._onErr); window.removeEventListener("unhandledrejection", this._onErr); }catch(e){}
      clearInterval(this._wd);
    },
    _instrumentBoot(emu){
      this._misses = []; this._bootT0 = Date.now(); this._hinted = this._hinted2 = false;
      this.log.push(`[старт] nova-vm.js сборка ${BUILD}`);
      this.log.push(`[старт] v86 ${typeof window.V86}, память ${CFG.memoryMB} МБ, SW ${navigator.serviceWorker && navigator.serviceWorker.controller ? "активен" : "НЕ активен"}`);
      this._hookConsole();
      try{
        emu.add_listener("download-error", (e) => { const f = (e && (e.file_name || (e.request && e.request.url) || e.url)) || JSON.stringify(e || {}).slice(0, 160); this.log.push("[ошибка загрузки файла] " + f); this._misses.push(String(f)); });
        emu.add_listener("emulator-ready", () => this.log.push("[эмулятор готов — ядро загружается]"));
      }catch(e){}
      clearInterval(this._wd);
      this._wd = setInterval(() => {
        if(this.status !== "booting"){ clearInterval(this._wd); return; }
        const sec = (Date.now() - this._bootT0) / 1000, kernel = this.log.filter(l => /^\[\s*\d+\.\d+\]/.test(l) || /^(Alpine Init|\* )/.test(l)).length;
        if(sec > 40 && !kernel && !this._hinted){ this._hinted = true; this.log.push("[подсказка] 40 с без единой строки от ядра — эмулятор не смог его запустить. Смотрите строки «ошибка загрузки файла», «нет в кэше» и «консоль» выше."); }
        if(sec > 100 && kernel && !this._hinted2){ this._hinted2 = true; this.log.push("[подсказка] ядро запустилось, но система не дошла до моста NOVA («@NOVA UP»). Последние строки ядра показывают, на чём она остановилась."); }
      }, 3000);
    },

    async _start(){
      if(navigator.locks){                                 // первая вкладка становится «хозяином» VM
        const got = await new Promise((resolve) => {
          navigator.locks.request(LOCK_NAME, {ifAvailable: true}, (lock) => {
            if(!lock){ resolve(false); return; }
            resolve(true);
            return new Promise((release) => { this._releaseLock = release; });
          });
        });
        if(!got) throw Object.assign(new Error("remote"), {code: "REMOTE"});
      }
      if(typeof PY_SERVER_SOURCE_B64 === "undefined") throw new Error("В странице нет встроенного py.py");
      this._beginProgress();
      this._set("booting", "загрузка эмулятора…");
      await this._loadScript(CFG.libv86);

      this._phase(72, 12, "включаю Alpine Linux…");
      this._set("booting", "включаю Alpine Linux…");
      this._line = ""; this.log = [];
      let initrdOpt = {url: CFG.initrd};
      if(CFG.patchInit && typeof CompressionStream !== "undefined"){
        try{
          const r = await fetch(CFG.initrd); if(!r.ok) throw new Error("HTTP " + r.status);
          const orig = new Uint8Array(await r.arrayBuffer());
          const extra = await gzipBytes(cpioNewc([{name: "init", mode: 0o100755, data: enc.encode(NOVA_INIT)}]));
          const all = new Uint8Array(orig.length + extra.length); all.set(orig, 0); all.set(extra, orig.length);
          initrdOpt = {buffer: all.buffer};
          this.log.push(`[старт] initramfs: свой /init добавлен (${orig.length} + ${extra.length} байт)`);
        }catch(e){ this.log.push("[старт] свой /init не добавлен: " + e.message); }
      }else{ this.log.push("[старт] свой /init не используется (patchInit=" + CFG.patchInit + ", CompressionStream=" + (typeof CompressionStream) + ")"); }
      const emu = this.emulator = new window.V86({
        wasm_path: CFG.wasm,
        memory_size: CFG.memoryMB * 1024 * 1024,
        vga_memory_size: 2 * 1024 * 1024,
        bios: {url: CFG.bios},
        vga_bios: {url: CFG.vgaBios},
        bzimage: {url: CFG.bzimage},
        initrd: initrdOpt,
        filesystem: {baseurl: CFG.fsBase, basefs: CFG.fsJson},
        cmdline: CFG.cmdline,
        ...(this._netEnabled() ? {net_device: Object.assign({type: "virtio", relay_url: "fetch"}, this._netProxy() ? {cors_proxy: this._netProxy()} : {})} : {}),
        disable_keyboard: true,
        disable_mouse: true,
        disable_speaker: true,
        autostart: true,
      });
      emu.add_listener("serial0-output-byte", (b) => this._onSerialByte(b));
      this._instrumentBoot(emu);

      try{ await this._waitLine(/^UP$/, CFG.bootTimeoutMs, "Alpine не загрузился за " + Math.round(CFG.bootTimeoutMs / 1000) + " с"); }
      catch(e){ throw new Error(e.message + this._failText()); }

      this._phase(96, 74, "запускаю py.py (Flask)…");
      this._set("booting", "копирую py.py и запускаю Flask (первый раз около минуты)…");
      const src = bytesFromB64(PY_SERVER_SOURCE_B64);
      await emu.create_file(CFG.PY, src);
      const ready = this._waitLine(/^(READY|ERR .*)$/, CFG.loadTimeoutMs, "py.py не запустился");
      this._send("LOAD\n");
      const msg = await ready;
      if(msg !== "READY") throw new Error("py.py не запустился в VM: " + msg.slice(4));
      this._phase(99, 97, "восстанавливаю файлы…");

      this._set("ready", "работает");
      this._touch();
      try{ await this._restoreWorkspace(); }catch(e){ this.log.push("restore: " + e.message); }
      if(this._netEnabled()){ try{ const r = await this._roundtrip("POST", "/api/vm/net_up", {}, null, null, true); this.log.push("net_up: " + r.status); }catch(e){ this.log.push("net_up: " + e.message); } }
    },

    _destroy(){
      this._stopTicker();
      const emu = this.emulator; this.emulator = null;
      if(this._releaseLock){ try{ this._releaseLock(); }catch(e){} this._releaseLock = null; }
      this._pending.forEach(p => p.reject(new Error("VM остановлена"))); this._pending.clear();
      this._waiters.forEach(w => { clearTimeout(w.timer); w.reject(new Error("VM остановлена")); }); this._waiters = [];
      if(emu){ try{ emu.stop(); }catch(e){} try{ emu.destroy(); }catch(e){} }
    },
    async stop(reason){
      clearTimeout(this._idleTimer); clearTimeout(this._persistTimer);
      if(this.status === "ready" && this._dirty && this.emulator){ try{ await this._persistWorkspace(); }catch(e){} }
      this._remote = false;
      this._destroy();
      this._set("off", reason || "остановлена");
    },

    // ───────── сохранение workspace между запусками (IndexedDB) ─────────
    _netEnabled(){ try{ return !!(window.State && State.settings && State.settings.vmNetwork); }catch(e){ return false; } },
    _netProxy(){ try{ return (State.settings.vmNetProxy || "").trim(); }catch(e){ return ""; } },
    _idb(){ return new Promise((res, rej) => { const r = indexedDB.open("nova-vm-ws", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async _idbGet(k){ const db = await this._idb(); return new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
    async _idbSet(k, v){ const db = await this._idb(); return new Promise((res, rej) => { const q = db.transaction("kv", "readwrite").objectStore("kv").put(v, k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
    async _idbDel(k){ const db = await this._idb(); return new Promise((res, rej) => { const q = db.transaction("kv", "readwrite").objectStore("kv").delete(k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
    async _persistWorkspace(){
      if(!this.emulator) return;
      const res = await this._roundtrip("GET", "/api/vm/ws_export", {}, null, null, true);
      if(!res.ok) throw new Error("ws_export HTTP " + res.status);
      await this._idbSet("ws", await res.arrayBuffer());
      this._dirty = false;
    },
    async _restoreWorkspace(){
      const buf = await this._idbGet("ws"); if(!buf) return;
      const res = await this._roundtrip("POST", "/api/vm/ws_import", {"content-type": "application/gzip"}, new Uint8Array(buf), null, true);
      this.log.push("workspace restored: HTTP " + res.status);
    },
    _schedulePersist(){
      this._dirty = true; clearTimeout(this._persistTimer);
      this._persistTimer = setTimeout(() => { if(this.status === "ready") this._persistWorkspace().catch(() => {}); }, 5000);
    },
    async clearSavedWorkspace(){ await this._idbDel("ws"); },

    // ───────── диагностика ─────────
    async diagnostics(){
      const d = {role: this._releaseLock ? "хозяин (Alpine запущен в этой вкладке)" : this._remote ? "гость (используется Alpine другой вкладки)" : "не запущен", build: BUILD, status: this.status, detail: this.detail, installed: this.installedInfo(), manifestUrl: this.manifestUrl(),
                 sw: !!(navigator.serviceWorker && navigator.serviceWorker.controller), network: this._netEnabled(), bootLog: this.log.slice(-70), misses: this._misses.slice(-15), bootSeconds: this._bootT0 && this.status === "booting" ? Math.round((Date.now() - this._bootT0) / 1000) : null};
      try{ if(navigator.storage && navigator.storage.estimate){ const e = await navigator.storage.estimate(); d.storage = {usedMB: Math.round(e.usage / 1e6), quotaMB: Math.round(e.quota / 1e6)}; } }catch(e){}
      try{ const c = await caches.open(CFG.cacheName); d.cachedFiles = (await c.keys()).length; }catch(e){}
      d.savedWorkspaceKB = await this._idbGet("ws").then(b => b ? Math.round(b.byteLength / 1024) : 0).catch(() => -1);
      if(this.status === "ready"){ try{ const r = await this._roundtrip("GET", "/api/vm/diag", {}, null, null, true); d.guest = (await r.json()).info; }catch(e){ d.guestError = e.message; } }
      return d;
    },
    _touch(){
      clearTimeout(this._idleTimer);
      const min = this.idleMinutes();
      if(min > 0) this._idleTimer = setTimeout(() => this.stop("выключена после простоя"), min * 60000);
    },

    // Ключи кэша строятся от области service worker, а не от адреса страницы: так пакет один на все страницы NOVA
    async _scope(){
      if(this._scopeBase) return this._scopeBase;
      try{ const reg = await navigator.serviceWorker.getRegistration(); this._scopeBase = reg ? reg.scope : document.baseURI; }catch(e){ this._scopeBase = document.baseURI; }
      return this._scopeBase;
    },
    _key(path){ return new URL("__nova_vm__/" + encodeURI(path), this._scopeBase || document.baseURI).href; },

    // ───────── установка пакета Alpine (один раз, хранится в Cache Storage браузера) ─────────
    manifestUrl(){ return CFG.manifestUrl || window.NOVA_VM_MANIFEST_URL || ""; },
    installedInfo(){ try{ return JSON.parse(localStorage.getItem("nova_vm_installed") || "null"); }catch(e){ return null; } },
    async verifyInstalled(){
      try{
        const c = await caches.open(CFG.cacheName);
        await this._scope();
        const ok = !!(await c.match(this._key("installed.json")));
        if(!ok) localStorage.removeItem("nova_vm_installed");
        return ok;
      }catch(e){ return false; }
    },
    async fetchManifest(){
      const url = this.manifestUrl();
      if(!url) throw new Error("Не задан адрес пакета Alpine: впишите CFG.manifestUrl в nova-vm.js (см. vm/README.md)");
      const r = await fetch(url, {cache: "no-store"});
      if(!r.ok) throw new Error(`Пакет Alpine недоступен (HTTP ${r.status}): ${url}`);
      const m = await r.json();
      if(!m || m.format !== 1 || !Array.isArray(m.files) || !Array.isArray(m.parts)) throw new Error("Неверный manifest.json пакета Alpine");
      m._base = url;
      return m;
    },
    cancelInstall(){ if(this._installAbort) this._installAbort.abort(); },
    async install(onProgress){
      if(this._installing) throw new Error("Установка уже идёт");
      const say = (o) => { try{ onProgress && onProgress(o); }catch(e){} };
      if(!("serviceWorker" in navigator) || !navigator.serviceWorker.controller)
        throw new Error("Не активен service worker. Откройте NOVA по https или через localhost и один раз перезагрузите страницу.");
      if(typeof DecompressionStream === "undefined") throw new Error("Браузер слишком старый: нет DecompressionStream (нужен Chrome 80+, Safari 16.4+, Firefox 113+).");
      this._installing = true; const ab = this._installAbort = new AbortController();
      await this._scope();
      const cache = await caches.open(CFG.cacheName);
      try{
        say({stage: "manifest", text: "Получаю описание пакета…"});
        const man = await this.fetchManifest();
        try{ if(navigator.storage && navigator.storage.persist) await navigator.storage.persist(); }catch(e){}
        for(const k of await cache.keys()) await cache.delete(k);
        localStorage.removeItem("nova_vm_installed");

        const urls = man.parts.map(p => new URL(p.file, man._base).href);
        let got = 0, filesDone = 0;
        const total = man.pack_bytes || man.parts.reduce((a, p) => a + p.bytes, 0);
        // последовательно качаем части и склеиваем их в один gzip-поток
        let i = 0, reader = null;
        const joined = new ReadableStream({
          async pull(ctrl){
            for(;;){
              if(!reader){
                if(i >= urls.length){ ctrl.close(); return; }
                const r = await fetch(urls[i++], {signal: ab.signal});
                if(!r.ok || !r.body) throw new Error(`Не скачалась часть пакета (HTTP ${r.status}): ${urls[i - 1]}`);
                reader = r.body.getReader();
              }
              const {value, done} = await reader.read();
              if(done){ reader = null; continue; }
              got += value.length;
              say({stage: "download", done: got, total, files: filesDone, filesTotal: man.files.length, text: "Скачиваю и распаковываю…"});
              ctrl.enqueue(value); return;
            }
          },
          cancel(){ try{ reader && reader.cancel(); }catch(e){} }
        });
        const rd = joined.pipeThrough(new DecompressionStream("gzip")).getReader();
        let chunks = [], have = 0;
        for(const [path, size] of man.files){
          while(have < size){
            const {value, done} = await rd.read();
            if(done) throw new Error("Пакет оборван: файлов меньше, чем в описании");
            chunks.push(value); have += value.length;
          }
          const out = new Uint8Array(size); let off = 0;
          while(off < size){
            const c = chunks[0], need = size - off;
            if(c.length <= need){ out.set(c, off); off += c.length; chunks.shift(); }
            else{ out.set(c.subarray(0, need), off); chunks[0] = c.subarray(need); off += need; }
          }
          have -= size;
          await cache.put(this._key(path),
            new Response(out, {headers: {"content-type": mimeOf(path), "content-length": String(size)}}));
          filesDone++;
        }
        say({stage: "finish", done: total, total, files: filesDone, filesTotal: man.files.length, text: "Завершаю…"});
        const info = {version: man.version || "1", at: Date.now(), bytes: man.unpacked_bytes || 0};
        await cache.put(this._key("installed.json"),
          new Response(JSON.stringify(info), {headers: {"content-type": "application/json"}}));
        localStorage.setItem("nova_vm_installed", JSON.stringify(info));
        say({stage: "done", text: "Alpine установлен"});
        return info;
      }catch(err){
        try{ for(const k of await cache.keys()) await cache.delete(k); }catch(e){}
        localStorage.removeItem("nova_vm_installed");
        if(err && err.name === "AbortError") throw new Error("Установка отменена");
        throw err;
      }finally{ this._installing = false; this._installAbort = null; }
    },
    async uninstall(){
      await this.stop("удалена");
      await caches.delete(CFG.cacheName);
      localStorage.removeItem("nova_vm_installed");
    },

    // Один HTTP-запрос к py.py внутри VM → Response
    async _roundtrip(method, path, headers, bodyBytes, signal, raw){
      if(!raw) await this.ensure();
      const id = ++this._seq;
      const done = new Promise((resolve, reject) => this._pending.set(id, {resolve, reject}));
      const timer = setTimeout(() => { const p = this._pending.get(id); if(p){ this._pending.delete(id); p.reject(new Error("py.py (VM) не ответил вовремя")); } }, CFG.requestTimeoutMs);
      let onAbort;
      const aborted = new Promise((_, reject) => {
        if(!signal) return;
        onAbort = () => { this._pending.delete(id); reject(new DOMException("Aborted", "AbortError")); };
        if(signal.aborted) onAbort(); else signal.addEventListener("abort", onAbort, {once: true});
      });
      try{
        const req = {method, path, headers, body_b64: bodyBytes && bodyBytes.length ? b64FromBytes(bodyBytes) : ""};
        await this.emulator.create_file(`${CFG.IO}/req-${id}.json`, enc.encode(JSON.stringify(req)));
        this._send(`R ${id}\n`);
        await Promise.race([done, aborted]);
        const raw = await this.emulator.read_file(`${CFG.IO}/res-${id}.json`);
        const res = JSON.parse(dec.decode(raw));
        const h = new Headers();
        for(const [k, v] of Object.entries(res.headers || {})){
          if(/^(content-length|transfer-encoding|connection)$/i.test(k)) continue;
          try{ h.set(k, v); }catch(e){}
        }
        const bodyOut = res.status === 204 || res.status === 304 ? null : bytesFromB64(res.body_b64 || "");
        return new Response(bodyOut, {status: res.status, headers: h});
      }finally{
        clearTimeout(timer);
        if(signal && onAbort) signal.removeEventListener("abort", onAbort);
        if(!raw){ this._touch(); if(method !== "GET") this._schedulePersist(); }
      }
    },

    // Совместимо с fetch(input, init) — используется перехватчиком в index.html
    async fetch(input, init){
      init = init || {};
      const isReq = typeof input !== "string" && !(input instanceof URL);
      const url = new URL(isReq ? input.url : String(input));
      const method = (init.method || (isReq && input.method) || "GET").toUpperCase();
      const headers = {};
      new Headers(init.headers || (isReq ? input.headers : undefined) || {}).forEach((v, k) => {
        if(!/^(host|content-length|connection|x-py-token)$/i.test(k)) headers[k] = v;
      });
      let body = init.body !== undefined ? init.body : (isReq && method !== "GET" && method !== "HEAD" ? await input.clone().arrayBuffer() : undefined);
      let bytes = null;
      if(body != null && method !== "GET" && method !== "HEAD"){
        if(typeof body === "string") bytes = enc.encode(body);
        else if(body instanceof ArrayBuffer) bytes = new Uint8Array(body);
        else if(ArrayBuffer.isView(body)) bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        else{                                            // Blob, FormData, URLSearchParams, stream
          const r = new Response(body);
          const ct = r.headers.get("content-type");
          if(ct && !Object.keys(headers).some(k => k.toLowerCase() === "content-type")) headers["content-type"] = ct;
          bytes = new Uint8Array(await r.arrayBuffer());
        }
      }
      const signal = init.signal || (isReq ? input.signal : undefined);
      if(!this.emulator){
        if(await this._leaderElsewhere()){                 // Alpine уже запущен в другой вкладке — работаем с ним
          if(this.status !== "ready") this._becomeFollower(); else this._remote = true;
          return this._remoteRequest(method, url.pathname + url.search, headers, bytes, signal);
        }
        if(this._remote){ this._remote = false; this._set("off", "другая вкладка закрыта"); }
      }
      return this._roundtrip(method, url.pathname + url.search, headers, bytes, signal);
    },
  };

  function mimeOf(path){
    if(/\.js$/i.test(path)) return "text/javascript";
    if(/\.wasm$/i.test(path)) return "application/wasm";
    if(/\.json$/i.test(path)) return "application/json";
    return "application/octet-stream";
  }

  document.addEventListener("visibilitychange", () => {
    if(document.visibilityState === "hidden" && VM.status === "ready" && VM._dirty) VM._persistWorkspace().catch(() => {});
  });

  if(bc) bc.addEventListener("message", async (ev) => {
    const m = ev.data;
    if(!m || m.t !== "req" || !VM._releaseLock) return;     // отвечает только хозяин VM
    try{
      const res = await VM._roundtrip(m.method, m.path, m.headers || {}, m.body ? new Uint8Array(m.body) : null, null);
      const body = new Uint8Array(await res.arrayBuffer()), h = {};
      res.headers.forEach((v, k) => { h[k] = v; });
      bc.postMessage({t: "res", id: m.id, status: res.status, headers: h, body: body.buffer}, [body.buffer]);
    }catch(e){ bc.postMessage({t: "res", id: m.id, err: (e && e.message) || String(e)}); }
  });

  // сообщения service worker о файлах, которых нет в кэше пакета
  if(navigator.serviceWorker && typeof navigator.serviceWorker.addEventListener === "function") navigator.serviceWorker.addEventListener("message", (ev) => {
    const m = ev.data; if(!m || m.t !== "nova-vm-miss") return;
    const u = String(m.url || "").replace(location.origin, ""); VM._misses.push(u); VM.log.push("[нет в кэше] " + u);
  });

  window.NovaVM = VM;
  window.NOVA_VM_CONFIG = CFG;      // можно поменять пути до первого запуска
})();
