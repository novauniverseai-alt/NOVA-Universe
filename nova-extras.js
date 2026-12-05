/* NOVA extras — кнопка «Рассуждение», цены провайдеров, файлы устройства, терминал Alpine для ИИ, Code++.
 * Подключается в index.html после основного скрипта: <script src="nova-extras.js"></script>
 * Стили — в nova-extras.css. Всё, что здесь нужно основному коду, доступно как window.NovaX.
 */
(function(){
  "use strict";

  /* ───────────────────────── общие помощники ───────────────────────── */
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const pyBase = () => (State.settings.pyServerUrl || "http://127.0.0.1:8756").replace(/\/+$/, "");
  const saveSettings = () => { try{ State.saveSettings(); }catch(e){} };
  const toast = (m, t, ms) => { try{ Toast.show(m, t || "info", ms || 2500); }catch(e){} };
  const lsGet = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } };
  const lsSet = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };
  const shellQuote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
  const stripAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, "").replace(/\x1b\][^\x07]*\x07/g, "").replace(/\r(?!\n)/g, "\n");
  const SVGI = (d) => `<svg class="ag-ic" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC_TERM = SVGI('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>'),
        IC_WEB = SVGI('<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>'),
        IC_DIR = SVGI('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
        IC_FILE = SVGI('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>'),
        IC_TOOL = SVGI('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.4 2.4-2.6-.6-.6-2.6z"/>');
  const FEAT = (k) => (window.NOVA_FEATURES ? !!window.NOVA_FEATURES[k] : true);
  const isVm = () => !!(State.settings && State.settings.pyServerMode === "vm");

  function ready(fn){
    let n = 0;
    const t = setInterval(() => {
      n++;
      let ok = false;
      try{ ok = typeof State !== "undefined" && State.settings && document.getElementById("btn-perm-toggle") && typeof ModelSelect !== "undefined" && typeof APIClient !== "undefined" && typeof App !== "undefined" && typeof Composer !== "undefined"; }catch(e){}
      if(ok){ clearInterval(t); try{ fn(); }catch(e){ console.error("NovaX init", e); } }
      else if(n > 300) clearInterval(t);
    }, 100);
  }

  /* ───────────────────────── цены (за 1 млн токенов, USD) ───────────────────────── */
  // OpenRouter отдаёт точные цены сам (запоминаем при загрузке списка). Для остальных провайдеров ниже —
  // ОРИЕНТИРЫ из моих знаний, не прайс: проверьте на сайте провайдера и поправьте при необходимости.
  const PRICE_TABLE = [
    [/^openai:gpt-5-mini/, 0.25, 2], [/^openai:gpt-5/, 1.25, 10], [/^openai:gpt-4\.1/, 2, 8], [/^openai:o4-mini/, 1.1, 4.4],
    [/^claude:.*haiku-4-5/, 1, 5],
    [/^xai:grok-4-fast/, 0.2, 0.5], [/^xai:grok-code-fast/, 0.2, 1.5], [/^xai:grok-4/, 3, 15],
    [/^deepseek:/, 0.28, 0.42],
    [/^perplexity:sonar-pro/, 3, 15], [/^perplexity:sonar-reasoning/, 1, 5], [/^perplexity:sonar/, 1, 1],
    [/^google:gemini-2\.5-pro/, 1.25, 10], [/^google:gemini-2\.5-flash-lite/, 0.1, 0.4], [/^google:gemini-2\.5-flash/, 0.3, 2.5],
    [/^mistral:mistral-large/, 2, 6], [/^mistral:mistral-small/, 0.1, 0.3], [/^mistral:codestral/, 0.3, 0.9],
    [/^together:.*Llama-3\.3-70B/, 0.88, 0.88], [/^together:deepseek-ai\/DeepSeek-R1/, 3, 7], [/^together:Qwen.*72B/, 1.2, 1.2],
  ];
  let orPrices = lsGet("nova_or_prices", {});
  const fmtUsd = (n) => "$" + (n >= 10 ? n.toFixed(0) : n >= 1 ? n.toFixed(2).replace(/\.?0+$/, "") : n.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));
  function tablePrice(id){
    for(const [re, i, o] of PRICE_TABLE) if(re.test(id)) return {in: i, out: o, approx: true};
    return null;
  }
  function rememberOrPricing(models){
    const out = {};
    for(const m of models || []){
      const p = m && m.pricing; if(!p) continue;
      const i = parseFloat(p.prompt), o = parseFloat(p.completion);
      if(isFinite(i) && isFinite(o) && (i > 0 || o > 0)) out[m.id] = {in: +(i * 1e6).toFixed(4), out: +(o * 1e6).toFixed(4)};
    }
    orPrices = out; lsSet("nova_or_prices", out);
  }
  function priceOf(m){ return m.price || orPrices[m.id] || tablePrice(m.id); }
  function badge(m){
    if(!m || m.custom) return "";
    if(m.isFree === true) return `<span class="free-badge">FREE</span>`;
    const direct = /^[a-z0-9]+:/i.test(m.id) && !/^(local|erebo|ollama|gpt4free):/i.test(m.id);
    const price = priceOf(m);
    if(!(m.isFree === false || direct || price)) return "";
    let chip = "";
    if(price){
      const t = `${price.approx ? "≈ " : ""}${fmtUsd(price.in)} за 1 млн входных токенов, ${fmtUsd(price.out)} за 1 млн выходных`;
      chip = `<span class="price-chip" title="${esc(t)}">${price.approx ? "≈" : ""}${fmtUsd(price.in)} вх · ${fmtUsd(price.out)} вых <i>/1M</i></span>`;
    }
    return `<span class="paid-badge">PAID</span>${chip}`;
  }
  function decorateProviderFilter(){
    const sel = ModelSelect.providerFilter; if(!sel) return;
    const all = ModelSelect.buildAllSelectableModels().all || [];
    const by = {};
    for(const m of all){
      if(m.id === "erebo:max") continue;
      const p = Utils.modelProvider(m.id); if(!p) continue;
      (by[p] = by[p] || {free: 0, paid: 0});
      if(m.isFree === true) by[p].free++; else by[p].paid++;
    }
    for(const opt of sel.options){
      if(!opt.value) continue;
      if(!opt.dataset.base) opt.dataset.base = opt.textContent;
      const c = by[opt.value];
      const tag = !c ? "" : (c.free && c.paid ? " · FREE + PAID" : c.free ? " · FREE" : " · PAID");
      opt.textContent = opt.dataset.base + tag;
    }
  }

  /* ───────────────────────── рассуждение ───────────────────────── */
  function effort(chat){
    if(!chat || !chat.reasoningOn) return "none";
    const e = chat.params && chat.params.reasoning_effort;
    return (e === "low" || e === "medium" || e === "high") ? e : "medium";
  }
  function initReasoningButton(){
    const anchor = $("#btn-perm-toggle"), comp = $("#composer");
    if(!anchor || !comp || $("#btn-reasoning-toggle")) return;
    const wrap = document.createElement("span"); wrap.className = "nx-reason-wrap";
    const b = document.createElement("button");
    b.id = "btn-reasoning-toggle"; b.className = "btn btn-ghost nx-reasoning-btn"; b.type = "button";
    b.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5.9 1.1.9 1.7V16h5.4v-.5c0-.6.3-1.2.9-1.7A6 6 0 0 0 12 3z"/></svg><span>Рассуждение</span><em class="nx-lvl"></em>`;
    b.title = "Включить или выключить рассуждение: модель сначала думает, потом отвечает";
    const caret = document.createElement("button");
    caret.type = "button"; caret.className = "btn btn-ghost nx-reason-caret"; caret.title = "Уровень рассуждения и ход мыслей";
    caret.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 15 12 9 18 15"/></svg>`;
    wrap.append(b, caret);
    anchor.parentNode.insertBefore(wrap, anchor);

    const pop = document.createElement("div"); pop.id = "nx-reason-pop";
    pop.innerHTML = `
      <div class="nxr-row"><div><b>Рассуждение</b><small>модель думает перед ответом</small></div><label class="switch"><input type="checkbox" id="nxr-on"><span class="slider"></span></label></div>
      <div class="nxr-sec">Уровень</div>
      <div class="nxr-seg" id="nxr-seg"><button type="button" data-l="low">Низкий</button><button type="button" data-l="medium">Средний</button><button type="button" data-l="high">Высокий</button></div>
      <div class="nxr-row"><div><b>Показывать ход мыслей</b><small>панель с рассуждениями над ответом</small></div><label class="switch"><input type="checkbox" id="nxr-show"><span class="slider"></span></label></div>`;
    comp.appendChild(pop);

    const LBL = {low: "низкий", medium: "средний", high: "высокий"};
    function paint(){
      const chat = State.currentChat();
      const on = !!(chat && chat.reasoningOn);
      const lvl = (chat && chat.params && ["low", "medium", "high"].includes(chat.params.reasoning_effort)) ? chat.params.reasoning_effort : "medium";
      const show = !chat || chat.showThoughts !== false;
      b.classList.toggle("active", on); b.setAttribute("aria-pressed", on ? "true" : "false");
      $(".nx-lvl", b).textContent = on ? LBL[lvl] : "";
      $("#nxr-on", pop).checked = on; $("#nxr-show", pop).checked = show;
      pop.querySelectorAll("#nxr-seg button").forEach(x => { x.classList.toggle("on", on && x.dataset.l === lvl); x.classList.toggle("dim", !on); });
      document.body.classList.toggle("nx-hide-thoughts", !show);
    }
    function change(fn){ const chat = State.currentChat(); if(!chat) return; chat.params = chat.params || {}; fn(chat); State.save(); paint(); }
    b.addEventListener("click", () => change(c => { c.reasoningOn = !c.reasoningOn; toast(c.reasoningOn ? `Рассуждение включено (${LBL[effort(c)]})` : "Рассуждение выключено", "info", 1800); }));
    caret.addEventListener("click", (e) => { e.stopPropagation(); pop.classList.toggle("open"); paint(); });
    $("#nxr-on", pop).addEventListener("change", (e) => change(c => { c.reasoningOn = e.target.checked; }));
    $("#nxr-show", pop).addEventListener("change", (e) => change(c => { c.showThoughts = e.target.checked; }));
    $("#nxr-seg", pop).addEventListener("click", (e) => { const x = e.target.closest("button[data-l]"); if(x) change(c => { c.params.reasoning_effort = x.dataset.l; c.reasoningOn = true; }); });
    document.addEventListener("click", (e) => { if(!pop.contains(e.target) && !wrap.contains(e.target)) pop.classList.remove("open"); });
    document.addEventListener("keydown", (e) => { if(e.key === "Escape") pop.classList.remove("open"); });
    let sig = "";
    setInterval(() => { try{ const c = State.currentChat(), n = c ? `${c.id}|${c.reasoningOn}|${c.showThoughts}|${c.params && c.params.reasoning_effort}` : ""; if(n !== sig){ sig = n; paint(); } }catch(e){} }, 600);
    const lbl = document.querySelector('label[for="s-reasoning_effort"]') || (document.getElementById("s-reasoning_effort") && document.getElementById("s-reasoning_effort").previousElementSibling);
    if(lbl) lbl.textContent = "Уровень рассуждения (также меняется в кнопке «Рассуждение» у поля ввода)";
    paint();
  }

  /* ───────────────────────── файлы устройства ───────────────────────── */
  const DeviceFS = {
    _db(){ return new Promise((res, rej) => { const r = indexedDB.open("nova-devicefs", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async _get(k){ const db = await this._db(); return new Promise((res, rej) => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
    async _set(k, v){ const db = await this._db(); return new Promise((res, rej) => { const q = db.transaction("kv", "readwrite").objectStore("kv").put(v, k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
    async _del(k){ const db = await this._db(); return new Promise((res, rej) => { const q = db.transaction("kv", "readwrite").objectStore("kv").delete(k); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
    canPickFolder: () => typeof window.showDirectoryPicker === "function",
    async pickFolder(){
      const h = await window.showDirectoryPicker({mode: "readwrite"});
      await this._set("root", h); return h;
    },
    async useBuiltin(){ await this._del("root"); },
    async root(interactive){
      const h = await this._get("root").catch(() => null);
      if(h){
        let p = await h.queryPermission({mode: "readwrite"});
        if(p !== "granted" && interactive) p = await h.requestPermission({mode: "readwrite"});
        if(p === "granted") return {handle: h, kind: "folder", name: h.name};
        if(!interactive) throw new Error(`Нет доступа к папке «${h.name}». Откройте «Файлы устройства» (кнопка с папкой в поле ввода) и нажмите «Разрешить доступ».`);
      }
      if(!(navigator.storage && navigator.storage.getDirectory)) throw new Error("Этот браузер не поддерживает файловое хранилище.");
      return {handle: await navigator.storage.getDirectory(), kind: "builtin", name: "Хранилище NOVA"};
    },
    parts(path){
      const out = [];
      for(const p of String(path || "").replace(/\\/g, "/").split("/")){
        if(!p || p === ".") continue;
        if(p === "..") throw new Error("Путь не может содержать «..»");
        out.push(p);
      }
      return out;
    },
    async dirAt(root, parts, create){ let d = root; for(const p of parts) d = await d.getDirectoryHandle(p, {create: !!create}); return d; },
    async list(path, interactive){
      const r = await this.root(interactive); const d = await this.dirAt(r.handle, this.parts(path), false);
      const items = [];
      for await (const [name, h] of d.entries()){
        const it = {name, kind: h.kind};
        if(h.kind === "file" && items.length < 150){ try{ it.size = (await h.getFile()).size; }catch(e){} }
        items.push(it); if(items.length >= 500) break;
      }
      items.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1));
      return {root: r, items};
    },
    async read(path, interactive){
      const ps = this.parts(path); if(!ps.length) throw new Error("Не указан файл");
      const r = await this.root(interactive); const d = await this.dirAt(r.handle, ps.slice(0, -1), false);
      const f = await (await d.getFileHandle(ps[ps.length - 1])).getFile();
      return {file: f};
    },
    async readText(path, interactive){
      const {file} = await this.read(path, interactive);
      if(file.size > 300000) throw new Error(`Файл слишком большой для чтения как текст (${Math.round(file.size / 1024)} КБ, лимит 300 КБ).`);
      const text = await file.text();
      if(text.indexOf("\u0000") !== -1) throw new Error("Это бинарный файл — как текст его прочитать нельзя.");
      return text;
    },
    async write(path, data, interactive){
      const ps = this.parts(path); if(!ps.length) throw new Error("Не указан файл");
      const r = await this.root(interactive); const d = await this.dirAt(r.handle, ps.slice(0, -1), true);
      const w = await (await d.getFileHandle(ps[ps.length - 1], {create: true})).createWritable();
      await w.write(data); await w.close();
    },
    async remove(path, interactive){
      const ps = this.parts(path); if(!ps.length) throw new Error("Нельзя удалить корень");
      const r = await this.root(interactive); const d = await this.dirAt(r.handle, ps.slice(0, -1), false);
      await d.removeEntry(ps[ps.length - 1], {recursive: true});
    },
  };

  /* ───────────────────────── инструменты ИИ ───────────────────────── */
  const TERMINAL_TOOL = {type: "function", function: {
    name: "terminal_exec",
    description: "Run a shell command (sh -c) in the Alpine Linux virtual machine that lives inside the user's browser tab. Real execution, isolated from the user's own computer. Use it to create and edit files in the VM workspace, run code and tests (python3, git, sqlite, possibly node), inspect output. The VM normally has no internet. Working directory is the VM's workspace/ folder (files there are also reachable by the file tools of py.py). Returns merged stdout+stderr and the exit code; the command is killed after timeout_sec.",
    parameters: {type: "object", properties: {
      command: {type: "string", description: "Shell command line."},
      cwd: {type: "string", description: "Optional sub-folder inside workspace/."},
      timeout_sec: {type: "integer", description: "Seconds before the command is killed (default 60, max 170)."}
    }, required: ["command"]}
  }};
  const DEVICE_TOOLS = [
    {type: "function", function: {name: "device_list_files", description: "List files and folders in the user's connected device folder (a folder on their computer, or NOVA's built-in storage on phones/other browsers).", parameters: {type: "object", properties: {path: {type: "string", description: "Sub-path, empty for the root."}}}}},
    {type: "function", function: {name: "device_read_file", description: "Read a text file (up to 300 KB) from the user's connected device folder.", parameters: {type: "object", properties: {path: {type: "string"}}, required: ["path"]}}},
    {type: "function", function: {name: "device_write_file", description: "Create or overwrite a text file in the user's connected device folder. Parent folders are created automatically.", parameters: {type: "object", properties: {path: {type: "string"}, content: {type: "string"}}, required: ["path", "content"]}}},
    {type: "function", function: {name: "device_delete_file", description: "Delete a file or folder (recursively) in the user's connected device folder.", parameters: {type: "object", properties: {path: {type: "string"}}, required: ["path"]}}},
  ];
  const NAMES = new Set(["offer_alpine_install", "terminal_exec", "device_list_files", "device_read_file", "device_write_file", "device_delete_file", "system_read", "system_write", "phone_info", "phone_do"]);


  /* ───────────────────────── Джарвис: файлы системы, телефон, действия ───────────────────────── */
  const SYSTEM_TOOLS = [
    {type: "function", function: {name: "system_read", description: "Browse and read files of the REAL device where py.py runs (the user's computer, or the phone when py.py runs in Termux), inside the folders the user allowed. action 'list' shows a folder, 'read' returns a text file (up to 300 KB). Needs py.py running on the device itself, not in the browser Alpine VM.", parameters: {type: "object", properties: {action: {type: "string", enum: ["list", "read"]}, path: {type: "string", description: "Absolute path; for 'list' empty means the first allowed folder."}}, required: ["action"]}}},
    {type: "function", function: {name: "system_write", description: "Change files of the REAL device (where py.py runs) inside allowed folders: write/append a text file, create a folder, or delete a file or an EMPTY folder. Destructive — the user is asked to confirm.", parameters: {type: "object", properties: {action: {type: "string", enum: ["write", "append", "mkdir", "delete"]}, path: {type: "string"}, content: {type: "string", description: "For write/append."}}, required: ["action", "path"]}}},
  ];
  const PHONE_TOOLS = [
    {type: "function", function: {name: "phone_info", description: "Read information from the user's phone/computer: battery, location, clipboard, wifi, contacts, sms_list, time. On Android via Termux:API when py.py runs there; otherwise browser APIs where possible (battery, location, clipboard, time).", parameters: {type: "object", properties: {what: {type: "string", enum: ["battery", "location", "clipboard", "wifi", "contacts", "sms_list", "time"]}, limit: {type: "integer", description: "For sms_list."}}, required: ["what"]}}},
    {type: "function", function: {name: "phone_do", description: "Do something on the phone/computer: notify (notification), speak (read aloud), vibrate, torch, sms_send, call, open_url (https/tel/sms/mailto/geo/whatsapp/tg links), clipboard_set, photo, share, reminder (notification after N seconds while NOVA stays open). Real actions (sms, call, torch) need Termux:API; the user is asked to confirm.", parameters: {type: "object", properties: {action: {type: "string", enum: ["notify", "speak", "vibrate", "torch", "sms_send", "call", "open_url", "clipboard_set", "photo", "share", "reminder"]}, title: {type: "string"}, text: {type: "string"}, url: {type: "string"}, number: {type: "string"}, seconds: {type: "integer", description: "For reminder."}, ms: {type: "integer", description: "For vibrate."}, on: {type: "boolean", description: "For torch."}, front: {type: "boolean", description: "For photo."}}, required: ["action"]}}},
  ];
  const JARVIS_EXTRA = () => [...SYSTEM_TOOLS, ...PHONE_TOOLS];
  let _caps = {t: 0, v: {}};
  async function hostCaps(){
    if(isVm()) return {};
    if(Date.now() - _caps.t < 60000) return _caps.v;
    try{ const r = await fetch(pyBase() + "/", {method: "GET"}); const d = await r.json(); _caps = {t: Date.now(), v: d.capabilities || {}}; }catch(e){ _caps = {t: Date.now(), v: {}}; }
    return _caps.v;
  }
  async function pyCall(path, body){
    const r = await fetch(pyBase() + path, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body || {})});
    const d = await r.json().catch(() => ({}));
    if(!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  const NEED_HOST = "Для этого py.py должен работать на самом устройстве (на ПК или в Termux на телефоне), а не в режиме «Alpine в браузере». Включите нужный доступ в py_config.json (system_fs_enabled / termux_enabled).";
  async function sysRead(a){
    if(isVm()) return NEED_HOST;
    if(a.action === "list"){ const d = await pyCall("/api/sys/ls", {path: a.path || ""}); return `Папка ${d.path}:\n` + (d.items.map(i => `${i.kind === "dir" ? "[папка]" : "[файл]"} ${i.name}${i.kind === "file" ? ` (${i.size} Б)` : ""}`).join("\n") || "(пусто)"); }
    if(a.action === "read"){ const d = await pyCall("/api/sys/read", {path: a.path}); return d.content; }
    return "Неизвестное действие";
  }
  async function sysWrite(a){
    if(isVm()) return NEED_HOST;
    let before = null, undoable = true, existed = false;
    if(a.action === "write" || a.action === "append" || a.action === "delete"){
      try{ const d = await pyCall("/api/sys/read", {path: a.path}); before = d.content; existed = true; }
      catch(e){ if(/слишком большой|Бинарный/i.test(e.message)){ existed = true; undoable = false; } }
    }
    if(a.action === "write" || a.action === "append"){
      const d = await pyCall("/api/sys/write", {path: a.path, content: a.content == null ? "" : String(a.content), append: a.action === "append"});
      const after = a.action === "append" && before != null ? before + String(a.content || "") : String(a.content || "");
      if(before !== after) Changes.record([{path: d.path, status: existed ? "modified" : "created", before, after, undoable}], "system");
      return `Записано: ${d.path} (${d.bytes} байт)`;
    }
    if(a.action === "mkdir"){ const d = await pyCall("/api/sys/mkdir", {path: a.path}); return "Папка создана: " + d.path; }
    if(a.action === "delete"){ const d = await pyCall("/api/sys/rm", {path: a.path}); if(existed) Changes.record([{path: d.path, status: "deleted", before, after: null, undoable: undoable && before != null}], "system"); return "Удалено: " + d.path; }
    return "Неизвестное действие";
  }
  const termux = async (cmd, args) => pyCall("/api/termux/run", {cmd, args});
  async function phoneInfo(a){
    const caps = await hostCaps();
    if(caps.termux && a.what !== "time"){
      const map = {battery: "battery", location: "location", clipboard: "clipboard_get", wifi: "wifi", contacts: "contacts", sms_list: "sms_list"};
      const d = await termux(map[a.what], {limit: a.limit});
      return d.json ? JSON.stringify(d.json).slice(0, 6000) : (d.output || d.error || "(пусто)");
    }
    if(a.what === "time") return new Date().toString();
    if(a.what === "battery" && navigator.getBattery){ const b = await navigator.getBattery(); return `Заряд ${Math.round(b.level * 100)}%, ${b.charging ? "заряжается" : "не заряжается"}`; }
    if(a.what === "location") return await new Promise((res) => navigator.geolocation ? navigator.geolocation.getCurrentPosition(p => res(`Широта ${p.coords.latitude}, долгота ${p.coords.longitude}, точность ${Math.round(p.coords.accuracy)} м`), e => res("Не удалось получить геопозицию: " + e.message), {timeout: 15000}) : res("Геолокация недоступна"));
    if(a.what === "clipboard"){ try{ return await navigator.clipboard.readText(); }catch(e){ return "Браузер не дал прочитать буфер обмена (нужно разрешение)."; } }
    return "Это доступно только через Termux:API на Android (py.py в Termux, termux_enabled: true).";
  }
  async function phoneDo(a){
    const caps = await hostCaps(), T = caps.termux;
    const act = a.action;
    if(T && ["notify", "speak", "vibrate", "torch", "sms_send", "call", "open_url", "clipboard_set", "photo"].includes(act)){
      const map = {notify: "notification", speak: "speak", vibrate: "vibrate", torch: "torch", sms_send: "sms_send", call: "call", open_url: "open_url", clipboard_set: "clipboard_set", photo: "photo"};
      const d = await termux(map[act], {title: a.title, text: a.text, url: a.url, number: a.number, ms: a.ms, on: a.on, front: a.front});
      return `Готово (${act}). ${d.output || ""}`.trim();
    }
    if(act === "notify"){ if(window.Notification && Notification.permission !== "denied"){ if(Notification.permission !== "granted") await Notification.requestPermission(); if(Notification.permission === "granted"){ new Notification(a.title || "NOVA", {body: a.text || ""}); return "Уведомление показано."; } } return "Уведомления запрещены в браузере."; }
    if(act === "speak"){ if(!window.speechSynthesis) return "Озвучка недоступна."; const u = new SpeechSynthesisUtterance(a.text || ""); u.lang = "ru-RU"; speechSynthesis.speak(u); return "Озвучено."; }
    if(act === "vibrate"){ return navigator.vibrate ? (navigator.vibrate(a.ms || 300), "Вибрация.") : "Вибрация недоступна в этом браузере."; }
    if(act === "clipboard_set"){ try{ await navigator.clipboard.writeText(a.text || ""); return "Скопировано в буфер обмена."; }catch(e){ return "Браузер не дал записать в буфер обмена."; } }
    if(act === "share"){ if(navigator.share){ try{ await navigator.share({title: a.title, text: a.text, url: a.url}); return "Окно «Поделиться» показано."; }catch(e){ return "Пользователь закрыл окно «Поделиться»."; } } return "Web Share недоступен."; }
    if(act === "open_url"){ const w = window.open(a.url, "_blank", "noopener"); return w ? "Ссылка открыта." : "Браузер заблокировал открытие ссылки без нажатия: попросите пользователя нажать на ссылку вручную: " + a.url; }
    if(act === "reminder"){ const n = Math.max(1, Math.min(a.seconds || 60, 6 * 3600)); setTimeout(() => { try{ if(window.Notification && Notification.permission === "granted") new Notification(a.title || "Напоминание", {body: a.text || ""}); toast(a.text || a.title || "Напоминание", "info", 8000); }catch(e){} }, n * 1000); return `Напомню через ${n} с (пока NOVA открыта).`; }
    return "Это действие работает только через Termux:API на Android (py.py в Termux, termux_enabled: true).";
  }

  const OFFER_TOOL = {type: "function", function: {
    name: "offer_alpine_install",
    description: "Show the user a one-click button that installs Alpine Linux (a small Linux virtual machine that runs inside the browser). Call it when the user asks to run commands, code, tests or a terminal, to edit files with a shell, to use py.py inside NOVA, or explicitly asks to install/enable Alpine, and the terminal_exec tool is not available yet. The install is done by the user pressing the button; after it finishes, terminal_exec becomes available on the next message. Do not call it again if the user declined.",
    parameters: {type: "object", properties: {}}
  }};
  const alpineInstalled = () => !!(window.NovaVM && NovaVM.installedInfo());

  function toolSchemas(chat){
    const s = State.settings || {}, out = [];
    if(chat && chat.jarvis && !FEAT("jarvis")) return out;
    if(chat && chat.jarvis){                                  // Джарвис: всё сразу
      if(isVm() && alpineInstalled()) out.push(TERMINAL_TOOL);
      out.push(...DEVICE_TOOLS, ...JARVIS_EXTRA());
      return out;
    }
    if(chat && chat.agent){                                   // агент: только то, что включено в его настройках
      if(FEAT("alpine") && chat.agent.tools && chat.agent.tools.terminal && isVm() && alpineInstalled()) out.push(TERMINAL_TOOL);
      if(chat.agent.tools && chat.agent.tools.device) out.push(...DEVICE_TOOLS);
      return out;
    }
    if(FEAT("alpine") && window.NovaVM && !alpineInstalled()) out.push(OFFER_TOOL);
    if(FEAT("alpine") && isVm() && alpineInstalled() && s.terminalToolEnabled !== false) out.push(TERMINAL_TOOL);
    if(s.deviceFilesEnabled) out.push(...DEVICE_TOOLS);
    if(FEAT("jarvis") && s.jarvisToolsEnabled) out.push(...JARVIS_EXTRA());
    return out;
  }
  async function runTool(name, args){
    args = args || {};
    try{
      if(name === "system_read") return {text: await sysRead(args), label: `${args.action === "list" ? "Список" : "Чтение"}: ${args.path || "/"}`};
      if(name === "system_write") return {text: await sysWrite(args), label: `${args.action}: ${args.path}`};
      if(name === "phone_info") return {text: await phoneInfo(args), label: `Телефон: ${args.what}`};
      if(name === "phone_do") return {text: await phoneDo(args), label: `Действие: ${args.action}`};
      if(name === "offer_alpine_install"){
        if(alpineInstalled()) return {text: "Alpine уже установлен. Режим запуска py.py можно выбрать в Настройках → py.py.", label: "Alpine уже установлен"};
        VMInstall.open();
        return {text: "Пользователю показана кнопка «Установить Alpine». Скажи ему нажать её; после установки на следующем сообщении будет доступен terminal_exec.", label: "Предложил установить Alpine"};
      }
      if(name === "terminal_exec"){
        if(!isVm()) return {text: "Терминал доступен только в режиме «Alpine в браузере».", label: "terminal_exec недоступен"};
        const res = await fetch(pyBase() + "/api/term/exec", {method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({command: args.command || "", cwd: args.cwd || "", timeout: args.timeout_sec || 60, track: true})});
        const d = await res.json();
        if(!res.ok || !d.ok) throw new Error(d.error || `HTTP ${res.status}`);
        if(d.changes && d.changes.length) Changes.record(d.changes, "terminal");
        const body = stripAnsi(d.output || "").trim() || "(вывода нет)";
        const head = d.timed_out ? "Команда прервана по таймауту." : `Код выхода: ${d.exit_code}.`;
        return {text: `${head}\n${body}${d.truncated ? "\n(показан конец вывода)" : ""}`, label: "$ " + String(args.command || "").slice(0, 80)};
      }
      if(name === "device_list_files"){
        const {root, items} = await DeviceFS.list(args.path, false);
        const lines = items.map(i => i.kind === "directory" ? `[папка] ${i.name}/` : `[файл] ${i.name}${i.size != null ? ` (${i.size} Б)` : ""}`);
        return {text: `Папка: ${root.name}/${args.path || ""}\n` + (lines.join("\n") || "(пусто)"), label: `Список файлов: ${args.path || "/"}`};
      }
      if(name === "device_read_file") return {text: await DeviceFS.readText(args.path, false), label: `Прочитал ${args.path}`};
      if(name === "device_write_file"){
        const content = String(args.content == null ? "" : args.content);
        let before = null, undoable = true;
        try{ before = await DeviceFS.readText(args.path, false); }
        catch(e){ if(!(e && e.name === "NotFoundError")){ before = undefined; undoable = false; } }
        await DeviceFS.write(args.path, content, false);
        if(before !== content) Changes.record([{path: args.path, status: before === null ? "created" : "modified", before: before === undefined ? null : before, after: content, undoable}], "device");
        return {text: `Записано: ${args.path}`, label: `Записал ${args.path}`};
      }
      if(name === "device_delete_file"){
        let before, undoable = true;
        try{ before = await DeviceFS.readText(args.path, false); }catch(e){ before = null; undoable = false; }
        await DeviceFS.remove(args.path, false);
        Changes.record([{path: args.path, status: "deleted", before, after: null, undoable}], "device");
        return {text: `Удалено: ${args.path}`, label: `Удалил ${args.path}`};
      }
    }catch(e){
      return {text: `Ошибка: ${e.message}`, label: `Ошибка: ${name}`};
    }
    return {text: "Неизвестный инструмент", label: name};
  }

  /* ───────────────────────── панель «Файлы устройства» ───────────────────────── */
  const Files = {
    el: null, cwd: "",
    init(){
      const anchor = $("#btn-project-upload"); if(!anchor || $("#btn-device-files")) return;
      const b = document.createElement("button");
      b.id = "btn-device-files"; b.className = "btn btn-icon btn-ghost"; b.type = "button"; b.title = "Файлы устройства: папка на компьютере или хранилище NOVA";
      b.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>`;
      anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => this.open());
    },
    build(){
      const el = this.el = document.createElement("div");
      el.className = "nx-modal hidden"; el.id = "nx-files";
      el.innerHTML = `
        <div class="nx-card">
          <div class="nx-head"><h3>Файлы устройства</h3><button class="nx-x" data-act="close" aria-label="Закрыть">×</button></div>
          <div class="nx-sub" id="nxf-where"></div>
          <div class="nx-row">
            <button class="btn btn-sm" data-act="pick">Выбрать папку на компьютере</button>
            <button class="btn btn-sm" data-act="builtin">Хранилище NOVA</button>
            <button class="btn btn-sm" data-act="grant">Разрешить доступ</button>
          </div>
          <label class="nx-check"><input type="checkbox" id="nxf-ai"> Разрешить ИИ видеть и менять файлы здесь <span>(инструменты device_*; запись и удаление — с вашего подтверждения, как настроено в правах чата)</span></label>
          <div class="nx-crumbs" id="nxf-crumbs"></div>
          <div class="nx-list" id="nxf-list"></div>
          <div class="nx-row">
            <button class="btn btn-sm" data-act="upload">Загрузить файлы</button>
            <button class="btn btn-sm" data-act="newfile">＋ Файл</button>
            <button class="btn btn-sm" data-act="newdir">＋ Папка</button>
            <input type="file" id="nxf-up" multiple hidden>
          </div>
          <div class="nx-hint" id="nxf-hint"></div>
        </div>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => { if(e.target === el) this.close(); });
      el.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(a) this.act(a.dataset.act, a); });
      $("#nxf-ai", el).addEventListener("change", (e) => { State.settings.deviceFilesEnabled = e.target.checked; saveSettings(); });
      $("#nxf-up", el).addEventListener("change", async (e) => {
        try{
          for(const f of e.target.files) await DeviceFS.write(this.join(f.name), f, true);
          toast(`Загружено файлов: ${e.target.files.length}`, "success");
        }catch(err){ toast("Не удалось загрузить: " + err.message, "error", 4000); }
        e.target.value = ""; this.refresh();
      });
    },
    join(name){ return [this.cwd, name].filter(Boolean).join("/"); },
    async open(){
      if(!this.el) this.build();
      this.el.classList.remove("hidden");
      $("#nxf-ai", this.el).checked = !!State.settings.deviceFilesEnabled;
      $('[data-act="pick"]', this.el).style.display = DeviceFS.canPickFolder() ? "" : "none";
      this.refresh();
    },
    close(){ this.el.classList.add("hidden"); },
    async refresh(){
      const list = $("#nxf-list", this.el), crumbs = $("#nxf-crumbs", this.el), where = $("#nxf-where", this.el), hint = $("#nxf-hint", this.el);
      hint.textContent = DeviceFS.canPickFolder()
        ? "Выбранная папка остаётся на вашем компьютере: NOVA работает с ней напрямую, браузер спросит разрешение."
        : "Этот браузер (обычно телефон) не умеет открывать папки устройства, поэтому файлы живут в хранилище NOVA внутри браузера. Загружайте файлы кнопкой «Загрузить» и забирайте результат кнопкой «Скачать».";
      try{
        const {root, items} = await DeviceFS.list(this.cwd, false);
        where.textContent = root.kind === "folder" ? `Папка на компьютере: ${root.name}` : "Хранилище NOVA (внутри браузера, не на диске)";
        const parts = DeviceFS.parts(this.cwd);
        crumbs.innerHTML = `<a data-act="cd" data-path="">${esc(root.name)}</a>` + parts.map((p, i) => ` / <a data-act="cd" data-path="${esc(parts.slice(0, i + 1).join("/"))}">${esc(p)}</a>`).join("");
        list.innerHTML = items.length ? items.map(it => {
          const p = this.join(it.name);
          return it.kind === "directory"
            ? `<div class="nx-item"><a class="nx-name dir" data-act="cd" data-path="${esc(p)}">${IC_DIR} ${esc(it.name)}</a><span class="nx-size"></span><span class="nx-acts"><button data-act="del" data-path="${esc(p)}" title="Удалить">×</button></span></div>`
            : `<div class="nx-item"><span class="nx-name">${IC_FILE} ${esc(it.name)}</span><span class="nx-size">${it.size != null ? (it.size < 1024 ? it.size + " Б" : Math.round(it.size / 1024) + " КБ") : ""}</span><span class="nx-acts"><button data-act="insert" data-path="${esc(p)}" title="Вставить текст в сообщение">↳</button><button data-act="dl" data-path="${esc(p)}" title="Скачать">↓</button><button data-act="del" data-path="${esc(p)}" title="Удалить">×</button></span></div>`;
        }).join("") : `<div class="nx-empty">Здесь пока пусто</div>`;
      }catch(e){
        where.textContent = "Нет доступа";
        crumbs.innerHTML = ""; list.innerHTML = `<div class="nx-empty">${esc(e.message)}</div>`;
      }
    },
    async act(a, node){
      try{
        const path = node.dataset ? node.dataset.path : "";
        if(a === "close") return this.close();
        if(a === "pick"){ await DeviceFS.pickFolder(); this.cwd = ""; toast("Папка подключена", "success"); }
        else if(a === "builtin"){ await DeviceFS.useBuiltin(); this.cwd = ""; }
        else if(a === "grant"){ await DeviceFS.root(true); }
        else if(a === "cd"){ this.cwd = path || ""; }
        else if(a === "upload"){ return $("#nxf-up", this.el).click(); }
        else if(a === "newfile"){ const n = prompt("Имя файла"); if(n) await DeviceFS.write(this.join(n), "", true); }
        else if(a === "newdir"){ const n = prompt("Имя папки"); if(n){ const r = await DeviceFS.root(true); await DeviceFS.dirAt(r.handle, DeviceFS.parts(this.join(n)), true); } }
        else if(a === "del"){ if(await ConfirmDialog.show(`Удалить «${path}»?`, {title: "Удаление", okLabel: "Удалить"})) await DeviceFS.remove(path, true); }
        else if(a === "dl"){
          const {file} = await DeviceFS.read(path, true);
          const url = URL.createObjectURL(file), l = document.createElement("a");
          l.href = url; l.download = file.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
        }else if(a === "insert"){
          const text = await DeviceFS.readText(path, true);
          if(text.length > 60000) throw new Error("Файл больше 60 000 символов — попросите ИИ прочитать его самому (включите доступ выше).");
          const ta = $("#composer-textarea"); ta.value += (ta.value ? "\n\n" : "") + "Файл `" + path + "`:\n```\n" + text + "\n```";
          ta.dispatchEvent(new Event("input", {bubbles: true})); this.close();
        }
      }catch(e){ if(e && e.name !== "AbortError") toast(e.message, "error", 4000); }
      if(this.el && !this.el.classList.contains("hidden")) this.refresh();
    },
  };

  /* ───────────────────────── журнал правок: diff и откат ───────────────────────── */
  function diffLines(a, b){
    const A = a == null ? [] : String(a).split("\n"), B = b == null ? [] : String(b).split("\n");
    if(A.length * B.length > 4e6) return [...A.map(s => ({t: "-", s})), ...B.map(s => ({t: "+", s}))];
    let p = 0; while(p < A.length && p < B.length && A[p] === B[p]) p++;
    let ea = A.length, eb = B.length; while(ea > p && eb > p && A[ea - 1] === B[eb - 1]){ ea--; eb--; }
    const a2 = A.slice(p, ea), b2 = B.slice(p, eb), n = a2.length, m = b2.length;
    const dp = Array.from({length: n + 1}, () => new Uint32Array(m + 1));
    for(let i = n - 1; i >= 0; i--) for(let j = m - 1; j >= 0; j--) dp[i][j] = a2[i] === b2[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const out = []; for(let i = 0; i < p; i++) out.push({t: "=", s: A[i]});
    let i = 0, j = 0;
    while(i < n && j < m){
      if(a2[i] === b2[j]){ out.push({t: "=", s: a2[i]}); i++; j++; }
      else if(dp[i + 1][j] >= dp[i][j + 1]) out.push({t: "-", s: a2[i++]});
      else out.push({t: "+", s: b2[j++]});
    }
    while(i < n) out.push({t: "-", s: a2[i++]});
    while(j < m) out.push({t: "+", s: b2[j++]});
    for(let k = ea; k < A.length; k++) out.push({t: "=", s: A[k]});
    return out;
  }
  function diffHtml(before, after){
    const d = diffLines(before, after), out = [], CTX = 3;
    const show = new Array(d.length).fill(false);
    d.forEach((x, i) => { if(x.t !== "="){ for(let k = Math.max(0, i - CTX); k <= Math.min(d.length - 1, i + CTX); k++) show[k] = true; } });
    let skipped = 0, shown = 0;
    d.forEach((x, i) => {
      if(!show[i]){ skipped++; return; }
      if(skipped){ out.push(`<div class="df-skip">… ${skipped} строк без изменений …</div>`); skipped = 0; }
      if(++shown > 600) return;
      out.push(`<div class="df-${x.t === "+" ? "add" : x.t === "-" ? "del" : "eq"}"><i>${x.t === "=" ? " " : x.t}</i>${esc(x.s) || "&nbsp;"}</div>`);
    });
    if(skipped) out.push(`<div class="df-skip">… ${skipped} строк без изменений …</div>`);
    if(shown > 600) out.push(`<div class="df-skip">… показаны первые 600 строк …</div>`);
    return out.join("") || `<div class="df-skip">Без изменений</div>`;
  }
  const Changes = {
    list: [], el: null, btn: null,
    record(items, source){
      for(const it of items) this.list.unshift(Object.assign({id: Math.random().toString(36).slice(2), at: Date.now(), source, undone: false}, it));
      this.list.length = Math.min(this.list.length, 80);
      this.badge();
      toast(`ИИ изменил файлов: ${items.length}. Кнопка «Изменения» — посмотреть и откатить`, "info", 4500);
      if(this.el && !this.el.classList.contains("hidden")) this.render();
    },
    badge(){
      if(!this.btn) return;
      const n = this.list.filter(x => !x.undone).length;
      this.btn.style.display = this.list.length ? "" : "none";
      this.btn.querySelector("b").textContent = n;
    },
    initBtn(){
      const anchor = $("#btn-perm-toggle"); if(!anchor || $("#btn-changes")) return;
      const b = this.btn = document.createElement("button");
      b.id = "btn-changes"; b.type = "button"; b.className = "btn btn-ghost nx-pill-btn"; b.style.display = "none";
      b.innerHTML = `Изменения <b>0</b>`; b.title = "Что ИИ изменил в файлах: diff и откат";
      anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => this.open());
    },
    open(){
      if(!this.el){
        const el = this.el = document.createElement("div"); el.className = "nx-modal hidden";
        el.innerHTML = `<div class="nx-card" style="width:min(820px,100%)"><div class="nx-head"><h3>Изменения, сделанные ИИ</h3><button class="nx-x" data-act="x">×</button></div><div class="nx-sub">Файлы уже изменены. Здесь видно, что именно, и можно вернуть прежнее содержимое.</div><div class="nx-row"><button class="btn btn-sm" data-act="undo-all">Откатить всё</button><button class="btn btn-sm" data-act="clear">Очистить журнал</button></div><div id="nxc-list"></div></div>`;
        document.body.appendChild(el);
        el.addEventListener("click", async (e) => {
          if(e.target === el) return this.el.classList.add("hidden");
          const a = e.target.closest("[data-act]"); if(!a) return;
          const act = a.dataset.act, id = a.dataset.id;
          if(act === "x") this.el.classList.add("hidden");
          else if(act === "clear"){ this.list = []; this.badge(); this.render(); }
          else if(act === "undo") await this.undo(this.list.find(x => x.id === id));
          else if(act === "undo-all"){ for(const x of this.list.filter(x => !x.undone && x.undoable)) await this.undo(x, true); this.render(); }
        });
      }
      this.el.classList.remove("hidden"); this.render();
    },
    render(){
      const box = $("#nxc-list", this.el);
      box.innerHTML = this.list.map(x => {
        const label = {created: "создан", modified: "изменён", deleted: "удалён"}[x.status];
        return `<div class="nxc-item ${x.undone ? "undone" : ""}"><div class="nxc-head"><span class="nxc-path">${esc(x.path)}</span><span class="nxc-tag ${x.status}">${label}</span><span class="nxc-src">${x.source === "terminal" ? "терминал Alpine" : x.source === "system" ? "файлы системы" : "папка устройства"}</span><span class="spacer"></span>${x.undone ? `<em>откачено</em>` : x.undoable ? `<button class="btn btn-sm" data-act="undo" data-id="${x.id}">Откатить</button>` : `<em title="Файл слишком большой или бинарный">откат недоступен</em>`}</div><details><summary>Показать изменения</summary><div class="df">${diffHtml(x.before, x.after)}</div></details></div>`;
      }).join("") || `<div class="nx-empty">Пока ничего не менялось</div>`;
    },
    async undo(x, quiet){
      if(!x || x.undone || !x.undoable) return;
      try{
        if(x.source === "system"){
          const call = async (path, body) => { const r = await fetch(pyBase() + path, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)}); const d = await r.json().catch(() => ({})); if(!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`); };
          if(x.status === "created") await call("/api/sys/rm", {path: x.path}); else await call("/api/sys/write", {path: x.path, content: x.before});
        }else if(x.source === "terminal"){
          const call = async (path, body) => { const r = await fetch(pyBase() + path, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)}); const d = await r.json().catch(() => ({})); if(!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`); };
          if(x.status === "created") await call("/api/fs/delete", {path: x.path}); else await call("/api/fs/write", {path: x.path, content: x.before});
        }else{
          if(x.status === "created") await DeviceFS.remove(x.path, true); else await DeviceFS.write(x.path, x.before, true);
        }
        x.undone = true; this.badge(); if(!quiet) this.render();
      }catch(e){ toast("Не удалось откатить " + x.path + ": " + e.message, "error", 4500); }
    },
  };

  /* ───────────────────────── интерактивный терминал (PTY) ───────────────────────── */
  const PtyTerm = {
    el: null, id: null, next: 0, buf: "", timer: null, hist: [], hi: 0,
    async api(method, path, body){
      const r = await fetch(pyBase() + path, {method, headers: body ? {"Content-Type": "application/json"} : undefined, body: body ? JSON.stringify(body) : undefined});
      const d = await r.json().catch(() => ({}));
      if(!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
      return d;
    },
    clean(t){
      return stripAnsi(t).replace(/\r\n/g, "\n").replace(/[^\n]\x08/g, "").replace(/\x08/g, "").replace(/\x07/g, "");
    },
    build(){
      const el = this.el = document.createElement("div"); el.className = "nx-modal hidden";
      el.innerHTML = `<div class="nx-card nxt-card"><div class="nx-head"><h3>Терминал</h3><span class="nx-sub" id="nxt-state"></span><button class="nx-x" data-act="x">×</button></div>
        <div class="nxt-boot" id="nxt-boot" style="display:none"><div class="nx-bar"><div id="nxt-fill"></div></div><div class="nxt-boot-t"><span id="nxt-boot-text"></span><span id="nxt-boot-pct"></span></div></div>
        <pre class="nxt-out" id="nxt-out"></pre>
        <div class="nxt-in"><span>$</span><input id="nxt-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="команда и Enter"><button class="btn btn-sm" data-act="ctrlc" title="Прервать команду">Ctrl+C</button><button class="btn btn-sm" data-act="ctrld" title="Конец ввода / выход">Ctrl+D</button><button class="btn btn-sm" data-act="restart">Заново</button></div></div>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => {
        if(e.target === el) return this.close();
        const a = e.target.closest("[data-act]"); if(!a) return;
        if(a.dataset.act === "x") this.close();
        else if(a.dataset.act === "ctrlc") this.send("\x03");
        else if(a.dataset.act === "ctrld") this.send("\x04");
        else if(a.dataset.act === "restart") this.start();
      });
      const inp = $("#nxt-input", el);
      inp.addEventListener("keydown", (e) => {
        if(e.key === "Enter"){ const v = inp.value; inp.value = ""; if(v.trim()){ this.hist.push(v); this.hi = this.hist.length; } this.send(v + "\n"); }
        else if(e.key === "ArrowUp"){ e.preventDefault(); if(this.hi > 0) inp.value = this.hist[--this.hi] || ""; }
        else if(e.key === "ArrowDown"){ e.preventDefault(); inp.value = this.hist[++this.hi] || ""; if(this.hi > this.hist.length) this.hi = this.hist.length; }
        else if(e.key === "Tab"){ e.preventDefault(); this.send(inp.value + "\t"); inp.value = ""; }
        else if(e.ctrlKey && e.key.toLowerCase() === "c" && !window.getSelection().toString()){ e.preventDefault(); this.send("\x03"); }
      });
    },
    state(t){ const s = $("#nxt-state", this.el); if(s) s.textContent = t; },
    boot(st, detail, prog){
      if(!this.el) return;
      const box = $("#nxt-boot", this.el); if(!box) return;
      if(st === "booting" && prog){
        box.style.display = ""; $("#nxt-fill", this.el).style.width = Math.round(prog.pct) + "%";
        $("#nxt-boot-text", this.el).textContent = (prog.label || "Запуск Alpine…") + (prog.elapsed > 20 && prog.pct < 90 ? " (первый запуск самый долгий)" : "");
        $("#nxt-boot-pct", this.el).textContent = `${Math.round(prog.pct)}% · ${Math.round(prog.elapsed || 0)} с`;
      }else box.style.display = "none";
    },
    paint(){ const o = $("#nxt-out", this.el); o.textContent = this.buf; o.scrollTop = o.scrollHeight; },
    async open(){
      if(!this.el) this.build();
      if(isVm() && !alpineInstalled()){ VMInstall.open(); return; }
      this.el.classList.remove("hidden");
      if(!this.id) await this.start();
      setTimeout(() => $("#nxt-input", this.el).focus(), 50);
    },
    async start(){
      await this.stop(); this.buf = ""; this.next = 0; this.paint();
      this.state(isVm() ? "Alpine запускается…" : "подключаюсь к py.py…");
      if(isVm() && window.NovaVM){ if(!this._sub){ this._sub = NovaVM.onStatus((s, d, p) => this.boot(s, d, p)); } this.boot(NovaVM.status, NovaVM.detail, NovaVM.progress); }
      try{
        const r = await this.api("POST", "/api/pty/open", {});
        this.id = r.id; this.state(isVm() ? "Alpine Linux" : "ваш компьютер (py.py)"); this.loop();
      }catch(e){ this.buf = "Не удалось открыть терминал: " + e.message + "\n"; this.paint(); this.state("ошибка"); }
    },
    loop(){
      clearTimeout(this.timer);
      const id = this.id; if(!id) return;
      this.timer = setTimeout(async () => {
        try{
          const p = await this.api("GET", `/api/pty/poll?id=${encodeURIComponent(id)}&from=${this.next}`);
          this.next = p.next;
          if(p.output){ this.buf = (this.buf + this.clean(p.output)).slice(-200000); this.paint(); }
          if(p.done){ this.buf += "\n[сеанс завершён]\n"; this.paint(); this.id = null; this.state("завершён"); return; }
        }catch(e){ this.buf += "\n[связь потеряна: " + e.message + "]\n"; this.paint(); this.id = null; this.state("ошибка"); return; }
        if(this.id === id) this.loop();
      }, 350);
    },
    async send(data){ if(!this.id) return; try{ await this.api("POST", "/api/pty/write", {id: this.id, data}); }catch(e){ toast("Терминал: " + e.message, "error", 3000); } },
    async stop(){ clearTimeout(this.timer); if(this.id){ const id = this.id; this.id = null; try{ await this.api("POST", "/api/pty/kill", {id}); }catch(e){} } },
    async close(){ this.el.classList.add("hidden"); await this.stop(); },
    initBtn(){
      const anchor = $("#btn-project-upload"); if(!anchor || $("#btn-terminal")) return;
      const b = document.createElement("button");
      b.id = "btn-terminal"; b.type = "button"; b.className = "btn btn-icon btn-ghost"; b.title = "Терминал (Alpine Linux или py.py)";
      b.innerHTML = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>`;
      anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => this.open());
    },
  };

  /* ───────────────────────── стоимость чата (оценка) ───────────────────────── */
  const fmtCost = (v) => v === 0 ? "$0" : v < 0.01 ? "$" + v.toFixed(4) : "$" + v.toFixed(2);
  const Cost = {
    pill: null,
    estimate(chat, idx){
      const msgs = chat.messages, m = msgs[idx], id = chat.model || "";
      if(/^(local|erebo):/i.test(id)) return 0;
      const info = (ModelSelect.buildAllSelectableModels().all || []).find(x => x.id === id);
      if(info && info.isFree === true) return 0;
      const price = priceOf(info || {id});
      if(!price) return null;
      let inTok = 150;                                   // системный промпт и служебные поля — прикидка
      for(let i = 0; i < idx; i++){ const c = msgs[i].content; if(typeof c === "string") inTok += Utils.approxTokens(c); }
      return (inTok * price.in + Utils.approxTokens(m.content || "") * price.out) / 1e6;
    },
    scan(){
      const chat = State.currentChat(); if(!chat || !Array.isArray(chat.messages)) return this.paint(null);
      let changed = false;
      chat.messages.forEach((m, i) => {
        if(m.role !== "assistant" || m.streaming || !m.content || m.costUsd !== undefined) return;
        m.costUsd = this.estimate(chat, i); changed = true;
        if(m.costUsd && !/≈\$/.test(m.meta || "")) m.meta = (m.meta || "") + ` · ≈${fmtCost(m.costUsd)}`;
      });
      if(changed){ try{ State.save(); }catch(e){} }
      this.paint(chat);
    },
    paint(chat){
      if(!this.pill) return;
      if(!chat){ this.pill.style.display = "none"; return; }
      let sum = 0, unknown = 0, n = 0;
      for(const m of chat.messages){ if(m.role !== "assistant" || m.costUsd === undefined) continue; n++; if(m.costUsd === null) unknown++; else sum += m.costUsd; }
      this.pill.style.display = n ? "" : "none";
      const limit = Number(State.settings.chatCostLimitUsd) || 0;
      this.pill.textContent = (sum === 0 && !unknown ? "бесплатно" : "≈" + fmtCost(sum) + (unknown ? " +?" : ""));
      this.pill.title = `Оценка расхода в этом чате: токены считаются приблизительно (по длине текста), цены — из списка моделей.${unknown ? " Для части ответов цена модели неизвестна." : ""}${limit ? ` Лимит: ${fmtCost(limit)}.` : ""} Клик — задать лимит.`;
      const over = limit > 0 && sum >= limit;
      this.pill.classList.toggle("over", over);
      if(over && !chat.costWarned){ chat.costWarned = true; toast(`Расход в этом чате (≈${fmtCost(sum)}) достиг лимита ${fmtCost(limit)}`, "warning", 6000); }
    },
    init(){
      const anchor = $("#btn-perm-toggle"); if(!anchor || $("#nx-cost")) return;
      const b = this.pill = document.createElement("button");
      b.id = "nx-cost"; b.type = "button"; b.className = "nx-cost"; b.style.display = "none";
      anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => {
        const v = prompt("Лимит расхода для одного чата, USD (0 — без лимита):", String(State.settings.chatCostLimitUsd || 0));
        if(v === null) return;
        State.settings.chatCostLimitUsd = Math.max(0, parseFloat(v.replace(",", ".")) || 0); saveSettings();
        const c = State.currentChat(); if(c) c.costWarned = false; this.scan();
      });
      setInterval(() => { try{ this.scan(); }catch(e){} }, 1500);
    },
  };

  /* ───────────────────────── диагностика Alpine, сеть, экспорт ───────────────────────── */
  const Diag = {
    el: null,
    async open(){
      if(!this.el){
        const el = this.el = document.createElement("div"); el.className = "nx-modal hidden";
        el.innerHTML = `<div class="nx-card" style="width:min(720px,100%)"><div class="nx-head"><h3>Диагностика Alpine</h3><button class="nx-x" data-act="x">×</button></div><pre class="nxt-out" id="nxd-out" style="max-height:48vh"></pre><div class="nx-row"><button class="btn btn-sm" data-act="refresh">Обновить</button><button class="btn btn-sm" data-act="copy">Копировать</button><button class="btn btn-sm" data-act="restart">Перезапустить Alpine</button><button class="btn btn-sm" data-act="clearws">Стереть сохранённые файлы</button></div></div>`;
        document.body.appendChild(el);
        el.addEventListener("click", async (e) => {
          if(e.target === el) return el.classList.add("hidden");
          const a = e.target.closest("[data-act]"); if(!a) return;
          const act = a.dataset.act;
          if(act === "x") el.classList.add("hidden");
          else if(act === "refresh") this.fill();
          else if(act === "copy"){ try{ await navigator.clipboard.writeText($("#nxd-out", el).textContent); toast("Скопировано", "success", 1500); }catch(err){ toast("Не удалось скопировать", "error"); } }
          else if(act === "restart"){ await NovaVM.stop("перезапуск"); NovaVM.ensure().catch(err => toast("VM: " + err.message, "error", 5000)); setTimeout(() => this.fill(), 800); }
          else if(act === "clearws"){ if(await ConfirmDialog.show("Стереть файлы workspace, сохранённые между запусками Alpine?", {title: "Сохранённые файлы", okLabel: "Стереть"})){ await NovaVM.clearSavedWorkspace(); this.fill(); } }
        });
      }
      this.el.classList.remove("hidden"); this.fill();
    },
    async fill(){
      const out = $("#nxd-out", this.el); if(!out.textContent) out.textContent = "Собираю данные…";
      const d = await NovaVM.diagnostics();
      const lines = [
        `Состояние: ${d.status}${d.detail ? " — " + d.detail : ""}`,
        `Сборка nova-vm.js: ${d.build || "старая (без номера) — файл не обновился"}`,
        `Установлен: ${d.installed ? "да (версия " + d.installed.version + ")" : "нет"}`,
        `Адрес пакета: ${d.manifestUrl || "не задан"}`,
        `Service worker: ${d.sw ? "активен" : "НЕ активен (перезагрузите страницу, нужен https/localhost)"}`,
        `Файлов пакета в кэше: ${d.cachedFiles != null ? d.cachedFiles : "?"}`,
        d.storage ? `Память браузера: занято ${d.storage.usedMB} МБ из ${d.storage.quotaMB} МБ` : "",
        `Сохранённые файлы workspace: ${d.savedWorkspaceKB > 0 ? d.savedWorkspaceKB + " КБ" : "нет"}`,
        `Сеть в Alpine: ${d.network ? "включена" : "выключена"}`,
        d.bootSeconds != null ? `Идёт запуск: ${d.bootSeconds} с` : "",
        d.misses && d.misses.length ? `НЕ НАЙДЕНЫ ФАЙЛЫ ПАКЕТА (${d.misses.length}): ${d.misses.slice(-4).join(", ")}` : "",
      ];
      if(d.guest){
        const g = d.guest;
        lines.push("", `Внутри Alpine: Python ${g.python}; аптайм ${Math.round(g.uptime_sec || 0)} с`, `Инструменты: ` + Object.entries(g.tools || {}).map(([k, v]) => (v ? "✓" : "✗") + k).join(" "),
          `Workspace: ${g.workspace.files} файлов, ${Math.round(g.workspace.bytes / 1024)} КБ`, g.mem ? g.mem.join("; ") : "", g.net ? "Сеть: " + g.net.replace(/\s+/g, " ") : "");
      }else if(d.guestError) lines.push("", "Опрос Alpine не удался: " + d.guestError);
      lines.push("", "── журнал загрузки (последние строки) ──", ...(d.bootLog.length ? d.bootLog : ["(пусто — Alpine ещё не запускали)"]));
      out.textContent = lines.filter(x => x !== "").join("\n");
      out.scrollTop = out.scrollHeight;
      clearTimeout(this._rt);
      if(NovaVM.status === "booting" && !this.el.classList.contains("hidden")) this._rt = setTimeout(() => this.fill(), 2000);
    },
  };

  function initVmExtras(){
    const box = $("#pyserver-vm-box"); if(!box || $("#nx-vm-net")) return;
    const wrap = document.createElement("div"); wrap.id = "nx-vm-net"; wrap.style.marginTop = "10px";
    wrap.innerHTML = `
      <label class="nx-check"><input type="checkbox" id="nx-net-on"> Сеть в Alpine <span>(экспериментально: pip, git, npm и запросы идут через браузер, поэтому многие сайты блокируются политикой CORS)</span></label>
      <input type="text" id="nx-net-proxy" placeholder="CORS-прокси, необязательно: https://мой-прокси/?url=" style="width:100%;margin-top:6px">
      <div class="nx-row" style="margin-top:10px"><button class="btn btn-sm" data-act="term">Открыть терминал</button><button class="btn btn-sm" data-act="diag">Диагностика</button></div>`;
    box.appendChild(wrap);
    const on = $("#nx-net-on", wrap), px = $("#nx-net-proxy", wrap);
    on.checked = !!State.settings.vmNetwork; px.value = State.settings.vmNetProxy || "";
    on.addEventListener("change", () => { State.settings.vmNetwork = on.checked; saveSettings(); toast("Применится при следующем запуске Alpine", "info", 2500); });
    px.addEventListener("change", () => { State.settings.vmNetProxy = px.value.trim(); saveSettings(); });
    wrap.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(!a) return; if(a.dataset.act === "term") PtyTerm.open(); else if(a.dataset.act === "diag") Diag.open(); });
  }

  const Backup = {
    keysToSkip: ["apiKeys", "activeKey"],
    init(){
      const pane = $("#pane-system"); if(!pane || $("#nx-backup")) return;
      const f = document.createElement("div"); f.className = "field"; f.id = "nx-backup";
      f.innerHTML = `<label>Резервная копия</label>
        <div class="nx-row"><button class="btn btn-sm" data-act="export">Экспорт чатов и настроек</button><button class="btn btn-sm" data-act="import">Импорт из файла</button><input type="file" id="nx-backup-file" accept="application/json,.json" hidden></div>
        <label class="nx-check" style="margin-top:6px"><input type="checkbox" id="nx-backup-keys"> Включить ключи API и токен py.py в экспорт <span>(файл тогда нельзя никому отправлять)</span></label>
        <div class="field-hint">Чаты, папки, настройки, свои модели, память, навыки, персоны. Файлы Alpine и пакет Alpine не входят.</div>`;
      pane.appendChild(f);
      f.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(!a) return; if(a.dataset.act === "export") this.export($("#nx-backup-keys", f).checked); else $("#nx-backup-file", f).click(); });
      $("#nx-backup-file", f).addEventListener("change", (e) => { const file = e.target.files[0]; e.target.value = ""; if(file) this.import(file); });
    },
    export(withKeys){
      const data = {};
      for(const [name, key] of Object.entries(LS_KEYS)){
        if(!withKeys && this.keysToSkip.includes(name)) continue;
        const v = Storage.get(key, null); if(v === null || v === undefined) continue;
        data[key] = v;
      }
      const sk = LS_KEYS.settings;
      if(!withKeys && data[sk]){ data[sk] = Object.assign({}, data[sk]); delete data[sk].pyServerToken; }
      const blob = new Blob([JSON.stringify({app: "NOVA", version: 1, at: new Date().toISOString(), withKeys: !!withKeys, data})], {type: "application/json"});
      const url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = `nova-backup-${new Date().toISOString().slice(0, 10)}.json`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast("Копия сохранена" + (withKeys ? " (с ключами — храните в тайне)" : ""), "success", 3500);
    },
    async import(file){
      let obj; try{ obj = JSON.parse(await file.text()); }catch(e){ return toast("Это не JSON-файл", "error"); }
      if(!obj || obj.app !== "NOVA" || !obj.data) return toast("Это не резервная копия NOVA", "error");
      const known = new Set(Object.values(LS_KEYS));
      const keys = Object.keys(obj.data).filter(k => known.has(k));
      if(!keys.length) return toast("В файле нет данных NOVA", "error");
      if(!await ConfirmDialog.show(`Заменить текущие данные (${keys.length} разделов: чаты, настройки и т. д.) данными из файла? Страница перезагрузится.`, {title: "Импорт", okLabel: "Заменить"})) return;
      for(const k of keys){
        let v = obj.data[k];
        if(k === LS_KEYS.settings && v && !("pyServerToken" in v) && State.settings.pyServerToken) v = Object.assign({}, v, {pyServerToken: State.settings.pyServerToken});
        Storage.set(k, v);
      }
      location.reload();
    },
  };

  /* ───────────────────────── устойчивая генерация: фон, сворачивание, перезапуск ───────────────────────── */
  // Что делает:
  //  • ответ дописывается в фоне, когда вы открыли другой чат (основной код больше не вызывает abort);
  //  • если приложение свернули/закрыли и связь оборвалась — запрос автоматически повторяется при возвращении;
  //  • при выходе сохраняется уже полученный текст; при следующем запуске прерванный ответ продолжается сам.
  const Resilience = {
    lastUserAbort: 0,
    isStreaming(chat){ return !!(chat && Array.isArray(chat.messages) && chat.messages.some(m => m && m.streaming)); },
    netErr: /failed to fetch|network|load failed|networkerror|terminated|connection|stream|aborted|timeout|fetch/i,
    waitVisible(){
      return new Promise((resolve) => {
        const ok = () => !document.hidden && navigator.onLine !== false;
        if(ok()) return resolve();
        const on = () => { if(ok()){ document.removeEventListener("visibilitychange", on); window.removeEventListener("online", on); resolve(); } };
        document.addEventListener("visibilitychange", on); window.addEventListener("online", on);
      });
    },
    install(){
      if(typeof APIClient === "undefined" || APIClient.__novaResilient) return;
      APIClient.__novaResilient = true;
      const origAbort = APIClient.abort;
      APIClient.abort = function(){ Resilience.lastUserAbort = Date.now(); return origAbort.apply(this, arguments); };
      const origStream = APIClient.streamChat;
      APIClient.streamChat = function(chat, handlers, ext, extra){
        if(ext || !handlers) return origStream.apply(this, arguments);       // группы и сравнение моделей не трогаем
        const startedAt = Date.now();
        let attempts = 0, hiddenSeen = false, finished = false;
        const real = (State.getChat && State.getChat(chat.id)) || chat;   // chat может быть копией (continueMessage)
        const mark = () => { if(document.hidden) hiddenSeen = true; };
        document.addEventListener("visibilitychange", mark);
        try{ real.pendingGen = startedAt; State.save(); }catch(e){}
        const finish = () => {
          if(finished) return; finished = true;
          document.removeEventListener("visibilitychange", mark);
          try{ delete real.pendingGen; }catch(e){}
        };
        const userStopped = () => Resilience.lastUserAbort >= startedAt;
        const retry = async (why) => {
          attempts++;
          try{ Composer.updateGenStats("Связь прервалась — жду возвращения и повторю…"); }catch(e){}
          await Resilience.waitVisible();
          await new Promise(r => setTimeout(r, 900));
          if(userStopped()){ finish(); handlers.onDone && handlers.onDone("", 0, 0, true); return; }
          try{ Composer.updateGenStats("Восстанавливаю ответ… (попытка " + (attempts + 1) + ")"); }catch(e){}
          return run();
        };
        const wrapped = Object.assign({}, handlers, {
          onToolCall(){
            try{ if(real.agentRun) Agents.note(real, arguments[0]); }catch(e){}
            return handlers.onToolCall && handlers.onToolCall.apply(this, arguments);
          },
          onDone(...args){
            const [fullText, , , aborted] = args;
            const empty = !String(fullText || "").trim() && !(args[4] && args[4].length) && !(args[5] && args[5].length) && !(args[7] && args[7].length);
            if(!aborted && empty && hiddenSeen && attempts < 2 && !userStopped()) return retry("empty");
            finish();
            try{ if(real.agentRun) Agents.finish(real, "done", args[0], !!args[3]); }catch(e){}
            return handlers.onDone && handlers.onDone.apply(this, args);
          },
          onError(err){
            const msg = (err && err.message) || String(err);
            if(!userStopped() && attempts < 2 && (hiddenSeen || navigator.onLine === false) && Resilience.netErr.test(msg)) return retry(msg);
            finish();
            try{ if(real.agentRun) Agents.finish(real, "error", msg); }catch(e){}
            return handlers.onError && handlers.onError.apply(this, arguments);
          },
        });
        const run = () => origStream.call(APIClient, chat, wrapped, null, extra);
        return run();
      };
    },
    // Сохраняем то, что уже получено, в момент ухода из приложения
    initLifecycle(){
      const save = () => { try{ if(State.hasActiveGeneration()) State.save(); }catch(e){} };
      document.addEventListener("visibilitychange", () => { if(document.hidden) save(); });
      window.addEventListener("pagehide", save);
      document.addEventListener("freeze", save);
    },
    // Запуск: если генерация была прервана закрытием — продолжаем
    recover(){
      const now = Date.now();
      for(const chat of State.chats || []){
        if(!chat.pendingGen && !this.isStreaming(chat)) continue;
        const fresh = now - (chat.pendingGen || 0) < 6 * 3600 * 1000;
        delete chat.pendingGen;
        const msgs = chat.messages;
        const last = msgs[msgs.length - 1];
        chat.resume = null;
        if(last && last.role === "assistant" && (last.streaming || !String(last.content || "").trim())){
          if(String(last.content || "").trim()){
            last.streaming = false; last.meta = ((last.meta || "") + " · прервано").trim();
            if(fresh) chat.resume = {kind: "continue", id: last.id};
          }else{
            msgs.pop();                                   // пустой обрывок не оставляем
            if(fresh && msgs.length && msgs[msgs.length - 1].role === "user") chat.resume = {kind: "resend"};
          }
        }else if(last && last.role === "user" && fresh){
          chat.resume = {kind: "resend"};
        }
        if(chat.resume || last) { /* изменения сохранятся ниже */ }
      }
      try{ State.save(); }catch(e){}
    },
    maybeResume(chat){
      if(!chat || !chat.resume || State.hasActiveGeneration()) return;
      const r = chat.resume; chat.resume = null;
      toast("Продолжаю прерванный ответ…", "info", 2500);
      try{
        if(r.kind === "continue"){ const m = chat.messages.find(x => x.id === r.id); if(m) App.continueMessage(chat, m); }
        else App.sendToModel(chat);
      }catch(e){ console.error("resume", e); }
    },
    init(){
      this.install(); this.initLifecycle(); this.recover();
      // кнопка «стоп» и подсветка чатов, где идёт генерация
      const origReset = Composer.resetForChatChange;
      Composer.resetForChatChange = function(){
        const r = origReset.apply(this, arguments);
        try{ if(Resilience.isStreaming(State.currentChat())){ this.sendBtn.classList.add("stop"); this.sendBtn.innerHTML = STOP_ICON_SVG; } }catch(e){}
        return r;
      };
      const origSwitch = App.switchChat;
      App.switchChat = function(id){
        const r = origSwitch.apply(this, arguments);
        setTimeout(() => Resilience.maybeResume(State.currentChat()), 150);
        return r;
      };
      setInterval(() => {
        try{
          document.querySelectorAll(".chat-item").forEach(el => { const c = State.getChat(el.dataset.id); el.classList.toggle("nx-gen", Resilience.isStreaming(c)); });
        }catch(e){}
      }, 1000);
      setTimeout(() => Resilience.maybeResume(State.currentChat()), 1200);
    },
  };

  /* ───────────────────────── установка Alpine одной кнопкой ───────────────────────── */
  const mb = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + " ГБ" : Math.max(1, Math.round(n / 1e6)) + " МБ";
  const VMInstall = {
    el: null,
    build(){
      const el = this.el = document.createElement("div");
      el.className = "nx-modal hidden"; el.id = "nx-vm";
      el.innerHTML = `
        <div class="nx-card" style="width:min(470px,100%)">
          <div class="nx-head"><h3>Установить Alpine Linux</h3><button class="nx-x" data-act="x" aria-label="Закрыть">×</button></div>
          <div id="nxv-body"></div>
        </div>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => {
        if(e.target === el && !NovaVM._installing) return this.close();
        const a = e.target.closest("[data-act]"); if(!a) return;
        if(a.dataset.act === "x" || a.dataset.act === "later") this.close();
        else if(a.dataset.act === "go") this.start();
        else if(a.dataset.act === "cancel") NovaVM.cancelInstall();
      });
    },
    close(){ if(this.el) this.el.classList.add("hidden"); },
    body(html){ $("#nxv-body", this.el).innerHTML = html; },
    async open(){
      if(!this.el) this.build();
      this.el.classList.remove("hidden");
      if(NovaVM._installing) return;
      this.body(`<div class="nx-sub">Проверяю пакет…</div>`);
      let man = null, err = "";
      try{ man = await NovaVM.fetchManifest(); }catch(e){ err = e.message; }
      if(!man){
        this.body(`<div class="nx-sub">Не удалось получить пакет Alpine.</div><div class="nx-hint">${esc(err)}</div><div class="nx-row"><button class="btn btn-sm" data-act="later">Закрыть</button></div>`);
        return;
      }
      const used = !State.settings.pyServerToken;   // py.py на этом компьютере не настраивали — Alpine можно сделать основным
      this.body(`
        <p class="nx-sub" style="line-height:1.55">Маленький Linux, который работает прямо в браузере: в нём ИИ выполняет команды и запускает код, а py.py работает без установки на компьютер. Скачивается один раз (≈ ${mb(man.pack_bytes || 0)}), хранится в браузере и работает без интернета.</p>
        <label class="nx-check"><input type="checkbox" id="nxv-use" ${used ? "checked" : ""}> Использовать Alpine для py.py и терминала ИИ <span>(можно сменить в Настройках → py.py)</span></label>
        <div class="nx-row"><button class="btn btn-primary" data-act="go">Установить Alpine</button><button class="btn" data-act="later">Позже</button></div>`);
    },
    async start(){
      const use = $("#nxv-use", this.el) ? $("#nxv-use", this.el).checked : true;
      this.body(`<div class="nx-sub" id="nxv-text">Начинаю…</div><div class="nx-bar"><div id="nxv-fill"></div></div><div class="nx-hint" id="nxv-sub"></div><div class="nx-row"><button class="btn btn-sm" data-act="cancel">Отмена</button></div>`);
      try{
        await NovaVM.install((p) => {
          const t = $("#nxv-text", this.el), f = $("#nxv-fill", this.el), sub = $("#nxv-sub", this.el); if(!t) return;
          t.textContent = p.text || "";
          if(p.total){ f.style.width = Math.min(100, Math.round(p.done / p.total * 100)) + "%"; sub.textContent = `${mb(p.done)} из ${mb(p.total)} · файлов ${p.files || 0} из ${p.filesTotal || "?"}`; }
        });
        if(use){ State.settings.pyServerMode = "vm"; saveSettings(); const sel = $("#s-pyserver-mode"); if(sel){ sel.value = "vm"; sel.dispatchEvent(new Event("change")); } }
        this.body(`<div class="nx-sub">Готово. Alpine установлен${use ? " и выбран для py.py" : ""}. Запускается он сам при первой команде (первый старт — до минуты).</div><div class="nx-row"><button class="btn btn-primary" data-act="later">Отлично</button></div>`);
        toast("Alpine установлен", "success");
        if(use) NovaVM.ensure().catch(() => {});
      }catch(e){
        this.body(`<div class="nx-sub">Не получилось: ${esc(e.message)}</div><div class="nx-row"><button class="btn btn-primary" data-act="go">Повторить</button><button class="btn" data-act="later">Закрыть</button></div>`);
      }
      this.refreshRow();
    },
    refreshRow(){
      const row = $("#nx-vm-row"); if(!row) return;
      const info = NovaVM.installedInfo();
      $(".nx-vm-state", row).textContent = info ? `Alpine установлен${info.bytes ? " (≈ " + mb(info.bytes) + ")" : ""}` : "Alpine не установлен";
      $('[data-act="install"]', row).textContent = info ? "Переустановить" : "Установить Alpine";
      $('[data-act="remove"]', row).style.display = info ? "" : "none";
    },
    initRow(){
      const box = $("#pyserver-vm-box"); if(!box || $("#nx-vm-row")) return;
      const row = document.createElement("div"); row.id = "nx-vm-row"; row.className = "nx-row"; row.style.cssText = "align-items:center;margin:0 0 10px";
      row.innerHTML = `<span class="nx-sub nx-vm-state" style="flex:1"></span><button class="btn btn-sm" data-act="install"></button><button class="btn btn-sm" data-act="remove">Удалить</button>`;
      box.insertBefore(row, box.firstChild);
      row.addEventListener("click", async (e) => {
        const a = e.target.closest("[data-act]"); if(!a) return;
        if(a.dataset.act === "install") this.open();
        if(a.dataset.act === "remove" && await ConfirmDialog.show("Удалить Alpine из браузера? Файлы внутри него пропадут.", {title: "Удаление Alpine", okLabel: "Удалить"})){
          await NovaVM.uninstall(); this.refreshRow(); toast("Alpine удалён", "info");
        }
      });
      const sel = $("#s-pyserver-mode");
      if(sel) sel.addEventListener("change", () => { if(sel.value === "vm" && !alpineInstalled()) this.open(); });
      NovaVM.verifyInstalled().then(() => this.refreshRow());
      this.refreshRow();
    },
  };

  /* ───────────────────────── Агенты: свои роли и автономные задачи ───────────────────────── */
  const AGENT_TEMPLATES = [
    {name: "Кодер", icon: "", desc: "Пишет и запускает код в Alpine, чинит ошибки", perm: "confirm", maxSteps: 15, model: "",
     tools: {web: false, terminal: true, device: false},
     prompt: "Ты опытный инженер-программист. Работаешь в Alpine Linux через terminal_exec: создаёшь и правишь файлы, запускаешь код и тесты, читаешь ошибки и исправляешь их. Делай маленькие проверяемые шаги. Не выдумывай результаты — показывай реальный вывод команд."},
    {name: "Исследователь", icon: "", desc: "Ищет в интернете, сверяет источники, пишет сводку", perm: "read", maxSteps: 12, model: "",
     tools: {web: true, terminal: false, device: false},
     prompt: "Ты исследователь. Ищешь информацию в интернете, открываешь первоисточники, сверяешь минимум два независимых источника и отмечаешь расхождения. В итоге даёшь краткую сводку с ссылками и честно указываешь, в чём не уверен."},
    {name: "Работа с файлами", icon: "", desc: "Читает и правит файлы в подключённой папке", perm: "confirm", maxSteps: 12, model: "",
     tools: {web: false, terminal: false, device: true},
     prompt: "Ты помощник по файлам. Через device_list_files, device_read_file и device_write_file изучаешь папку пользователя и вносишь нужные правки. Перед изменением читай файл целиком, меняй только то, о чём просили, и в итоге перечисляй, что изменено."},
  ];
  const AUTONOMY = (n) => `Ты работаешь как автономный агент. Получив цель, действуй сам, без лишних вопросов:
1. Коротко составь план из 3–6 шагов.
2. Выполняй шаги с помощью доступных инструментов и проверяй результат каждого шага; при ошибке исправляй и пробуй иначе.
3. Не останавливайся на полпути и не спрашивай разрешения на очевидные шаги. Если не хватает данных, которые нельзя получить самому, задай один конкретный вопрос.
4. Закончи сообщением, которое начинается со строки «ИТОГ:» — что сделано, где результат (файлы, ссылки), что не удалось.
Бюджет: не более ${n} шагов с инструментами.`;
  const toolIcon = (t) => /terminal|run_code|cli/i.test(t) ? IC_TERM : /search|url|web|fetch|youtube|github/i.test(t) ? IC_WEB : /device|file/i.test(t) ? IC_DIR : IC_TOOL;

  const Agents = {
    el: null, sel: null, editing: false, sig: "", timer: null,
    list(){ return State.settings.novaAgents || (State.settings.novaAgents = []); },
    get(id){ return this.list().find(a => a.id === id); },
    blank(t){ return Object.assign({id: Utils.uid(), name: "Новый агент", icon: "", desc: "", prompt: "", model: "", perm: "confirm", maxSteps: 10, tools: {web: false, terminal: false, device: false}}, t ? JSON.parse(JSON.stringify(t)) : {}); },
    runsOf(id){ return (State.chats || []).filter(c => c.agentRun && c.agentRun.agentId === id).sort((a, b) => b.agentRun.startedAt - a.agentRun.startedAt); },

    // ── события от движка (см. Resilience) ──
    note(chat, ev){
      const r = chat.agentRun; if(!r || !ev) return;
      const tool = ev.type || ev.tool || ev.name || "tool";
      if(tool === "text" || tool === "status") return;
      const a = ev.args || ev.input || Object.assign({}, ev, {type: undefined});
      let sum = ""; try{ sum = JSON.stringify(a); }catch(e){}
      r.steps.push({tool: String(tool), summary: (sum || "").slice(0, 160), at: Date.now()});
      if(r.steps.length > 80) r.steps.shift();
    },
    finish(chat, kind, payload, aborted){
      const r = chat.agentRun; if(!r) return;
      r.finishedAt = Date.now();
      if(kind === "done"){ r.status = aborted ? "stopped" : "done"; r.result = String(payload || ""); }
      else{ r.status = "error"; r.error = String(payload || "ошибка"); }
      try{ State.save(); }catch(e){}
    },

    // ── запуск ──
    async run(agent, goal){
      if(State.hasActiveGeneration()){ toast("Дождитесь завершения текущей генерации — агенты запускаются по одному", "error", 3500); return; }
      if(agent.tools.terminal && !FEAT("alpine")){ toast("Терминал сейчас отключён", "error", 3500); return; }
      if(agent.tools.terminal && !(isVm() && alpineInstalled())){
        toast("Для терминала нужен Alpine: включите «Alpine в браузере» в Настройках → py.py и установите его", "error", 5500);
        if(!alpineInstalled()) VMInstall.open();
        return;
      }
      const prevId = State.currentChatId, prev = State.currentChat();
      const ids = new Set((ModelSelect.buildAllSelectableModels().all || []).map(m => m.id));
      const model = agent.model && ids.has(agent.model) ? agent.model : ((prev && prev.model) || MODELS[0].id);
      const n = Math.max(1, Math.min(40, parseInt(agent.maxSteps, 10) || 10));
      const chat = State.createChat();
      Object.assign(chat, {
        title: `Агент ${agent.name}: ${goal.replace(/\s+/g, " ").slice(0, 40)}`, model,
        systemPrompt: (agent.prompt ? agent.prompt.trim() + "\n\n" : "") + AUTONOMY(n),
        webSearchEnabled: !!agent.tools.web, permMode: agent.perm || "confirm",
        agent: {id: agent.id, tools: Object.assign({}, agent.tools)},
        agentRun: {agentId: agent.id, agentName: agent.name, goal, status: "running", steps: [], result: "", startedAt: Date.now(), maxSteps: n},
      });
      chat.messages.push({id: Utils.uid(), role: "user", content: goal, attachments: []});
      State.currentChatId = prevId;
      State.save(); try{ SidebarUI.render(); }catch(e){}
      App.switchChat(chat.id);
      setTimeout(() => {
        App.sendToModel(chat);
        // экран «Агенты» остаётся открытым; сам чат уходит в фон
        setTimeout(() => { if(prevId && State.getChat(prevId)) App.switchChat(prevId); }, 500);
      }, 150);
      this.paintLog(true);
    },
    stop(){ APIClient.abort(); },
    removeRun(chatId){ try{ State.deleteChat(chatId); SidebarUI.render(); }catch(e){} this.paintLog(true); },
    openChat(chatId){ this.close(); App.switchChat(chatId); },

    // ── интерфейс ──
    build(){
      const el = this.el = document.createElement("div");
      el.id = "agents"; el.className = "cpp ag hidden";
      el.innerHTML = `
        <aside class="cpp-side">
          <div class="cpp-brand">Агенты</div>
          <div class="cpp-tools" id="ag-list"></div>
          <button class="btn btn-sm cpp-new" data-act="new">＋ Новый агент</button>
          <div class="ag-tpl-title">Шаблоны</div>
          <div class="cpp-tools" id="ag-tpl"></div>
        </aside>
        <section class="cpp-main">
          <header class="cpp-top">
            <div><div class="cpp-title" id="ag-title"></div><div class="cpp-runner" id="ag-sub"></div></div>
            <div class="cpp-top-actions"><button class="btn btn-sm" data-act="edit">Настройки агента</button><button class="btn btn-sm" data-act="close">Закрыть</button></div>
          </header>
          <div class="cpp-settings hidden" id="ag-editor"></div>
          <div class="cpp-log" id="ag-log"></div>
          <div class="cpp-input">
            <textarea id="ag-goal" rows="2" placeholder="Цель для агента: что нужно сделать? (Ctrl+Enter — запустить)"></textarea>
            <button class="btn btn-primary" data-act="run">Запустить</button>
          </div>
        </section>
        <datalist id="ag-models"></datalist>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(a) this.act(a.dataset.act, a); });
      $("#ag-goal", el).addEventListener("keydown", (e) => { if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); this.act("run"); } });
    },
    open(){
      if(!this.el) this.build();
      this.el.classList.remove("hidden"); document.body.classList.add("cpp-open");
      const dl = $("#ag-models", this.el);
      dl.innerHTML = (ModelSelect.buildAllSelectableModels().all || []).slice(0, 800).map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join("");
      if(!this.sel || !this.get(this.sel)) this.sel = (this.list()[0] || {}).id || null;
      this.editing = !this.list().length;
      this.render();
      clearInterval(this.timer); this.timer = setInterval(() => this.paintLog(false), 800);
    },
    close(){ this.el.classList.add("hidden"); document.body.classList.remove("cpp-open"); clearInterval(this.timer); },
    act(a, node){
      const id = node && node.dataset ? node.dataset.id : null;
      if(a === "close") return this.close();
      if(a === "new"){ const ag = this.blank(); this.list().push(ag); this.sel = ag.id; this.editing = true; saveSettings(); return this.render(); }
      if(a === "pick"){ this.sel = id; this.editing = false; return this.render(); }
      if(a === "tpl"){ const ag = this.blank(AGENT_TEMPLATES[+node.dataset.i]); this.list().push(ag); this.sel = ag.id; this.editing = true; saveSettings(); return this.render(); }
      if(a === "edit"){ this.editing = !this.editing; return this.render(); }
      if(a === "save") return this.saveEditor();
      if(a === "dup"){ const src = this.get(this.sel); if(!src) return; const c = this.blank(src); c.name += " (копия)"; this.list().push(c); this.sel = c.id; saveSettings(); return this.render(); }
      if(a === "del"){ return this.deleteAgent(); }
      if(a === "run"){
        const ag = this.get(this.sel); const ta = $("#ag-goal", this.el), goal = ta.value.trim();
        if(!ag) return toast("Сначала создайте агента", "error");
        if(!goal) return toast("Напишите цель для агента", "error");
        ta.value = ""; return this.run(ag, goal);
      }
      if(a === "stop") return this.stop();
      if(a === "open") return this.openChat(id);
      if(a === "rm") return this.removeRun(id);
      if(a === "again"){ const ag = this.get(this.sel), c = State.getChat(id); if(ag && c) this.run(ag, c.agentRun.goal); }
    },
    saveEditor(){
      const ag = this.get(this.sel); if(!ag) return;
      const v = (i) => $("#" + i, this.el).value;
      ag.name = v("age-name").trim() || "Агент"; ag.icon = v("age-icon").trim(); ag.desc = v("age-desc").trim();
      ag.prompt = v("age-prompt"); ag.model = v("age-model").trim(); ag.perm = v("age-perm");
      ag.maxSteps = Math.max(1, Math.min(40, parseInt(v("age-steps"), 10) || 10));
      ag.tools = {web: $("#age-web", this.el).checked, terminal: $("#age-term", this.el).checked, device: $("#age-dev", this.el).checked};
      saveSettings(); this.editing = false; this.render(); toast("Агент сохранён", "success", 1800);
    },
    async deleteAgent(){
      const ag = this.get(this.sel); if(!ag) return;
      if(!await ConfirmDialog.show(`Удалить агента «${ag.name}»? Его прошлые запуски останутся в чатах.`, {title: "Удаление агента", okLabel: "Удалить"})) return;
      State.settings.novaAgents = this.list().filter(a => a.id !== ag.id); saveSettings();
      this.sel = (this.list()[0] || {}).id || null; this.editing = !this.list().length; this.render();
    },
    render(){
      const el = this.el, ag = this.get(this.sel);
      $("#ag-list", el).innerHTML = this.list().map(a => `<button class="cpp-tool${a.id === this.sel ? " active" : ""}" data-act="pick" data-id="${a.id}">${a.icon ? esc(a.icon) + " " : ""}${esc(a.name)}</button>`).join("") || `<div class="cpp-nosess">Агентов пока нет</div>`;
      $("#ag-tpl", el).innerHTML = AGENT_TEMPLATES.map((t, i) => `<button class="cpp-tool" data-act="tpl" data-i="${i}" title="${esc(t.desc)}">${esc(t.name)}</button>`).join("");
      $("#ag-title", el).textContent = ag ? `${ag.icon ? ag.icon + " " : ""}${ag.name}` : "Агенты";
      $("#ag-sub", el).textContent = ag ? (ag.desc || "Автономно выполняет цель: план → инструменты → итог") : "Создайте агента или возьмите шаблон слева";
      const ed = $("#ag-editor", el);
      ed.classList.toggle("hidden", !(this.editing && ag));
      if(ag && this.editing){
        ed.innerHTML = `
          <div class="cs-grid">
            <label>Имя<input id="age-name" value="${esc(ag.name)}"></label>
            <label>Значок (необязательно)<input id="age-icon" value="${esc(ag.icon || "")}" maxlength="4"></label>
            <label class="wide">Описание<input id="age-desc" value="${esc(ag.desc || "")}" placeholder="для чего этот агент"></label>
            <label class="wide">Инструкции (роль и правила)<textarea id="age-prompt" rows="5" placeholder="Кто он, как действует, чего не делает">${esc(ag.prompt || "")}</textarea></label>
            <label>Модель<small>пусто — модель текущего чата</small><input id="age-model" list="ag-models" value="${esc(ag.model || "")}" placeholder="например, openai:gpt-5-mini"></label>
            <label>Права<select id="age-perm"><option value="read">Только чтение</option><option value="confirm">С подтверждением</option><option value="full">Полный доступ (без вопросов)</option></select></label>
            <label>Максимум шагов с инструментами<input id="age-steps" type="number" min="1" max="40" value="${esc(ag.maxSteps || 10)}"></label>
            <div class="ag-tools"><span>Инструменты</span>
              <label class="nx-check"><input type="checkbox" id="age-web" ${ag.tools.web ? "checked" : ""}> Интернет: поиск и открытие ссылок</label>
              <label class="nx-check"><input type="checkbox" id="age-term" ${ag.tools.terminal ? "checked" : ""}> Терминал Alpine <span>(нужен установленный Alpine)</span></label>
              <label class="nx-check"><input type="checkbox" id="age-dev" ${ag.tools.device ? "checked" : ""}> Файлы устройства <span>(папка из панели «Файлы устройства»)</span></label>
            </div>
          </div>
          <div class="cpp-row"><button class="btn btn-sm" data-act="dup">Дублировать</button><button class="btn btn-sm" data-act="del">Удалить агента</button><span class="spacer"></span><button class="btn btn-primary btn-sm" data-act="save">Сохранить</button></div>`;
        $("#age-perm", el).value = ag.perm || "confirm";
      }
      this.paintLog(true);
    },
    paintLog(force){
      if(!this.el || this.el.classList.contains("hidden")) return;
      const ag = this.get(this.sel), log = $("#ag-log", this.el);
      if(!ag){ log.innerHTML = `<div class="cpp-empty">Агент — это роль + модель + набор инструментов. Создайте своего или возьмите шаблон слева, затем дайте цель: агент сам составит план, выполнит шаги и вернёт итог.</div>`; return; }
      const runs = this.runsOf(ag.id);
      const sig = runs.map(c => `${c.id}:${c.agentRun.status}:${c.agentRun.steps.length}:${(c.agentRun.result || "").length}`).join("|") + (State.hasActiveGeneration() ? "!" : "");
      if(!force && sig === this.sig) return;
      this.sig = sig;
      const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      const label = {running: "работает…", done: "готово", error: "ошибка", stopped: "остановлен"};
      const cls = {running: "run", done: "ok", error: "bad", stopped: "bad"};
      log.innerHTML = runs.map(c => {
        const r = c.agentRun, dur = ((r.finishedAt || Date.now()) - r.startedAt) / 1000;
        const live = c.messages.length ? c.messages[c.messages.length - 1] : null;
        const text = r.status === "running" ? (live && live.role === "assistant" ? live.content || "" : "") : (r.result || r.error || "");
        const steps = r.steps.map((st, i) => `<li><span class="ag-n">${i + 1}</span> ${toolIcon(st.tool)} <b>${esc(st.tool)}</b> <code>${esc(st.summary)}</code></li>`).join("");
        return `<div class="ag-run">
          <div class="ag-run-head"><span class="ag-goal">${esc(r.goal)}</span><span class="cpp-state ${cls[r.status] || ""}">${label[r.status] || r.status}</span><span class="ag-time">${dur < 90 ? Math.round(dur) + " с" : Math.round(dur / 60) + " мин"} · шагов: ${r.steps.length}/${r.maxSteps}</span></div>
          ${steps ? `<ol class="ag-steps">${steps}</ol>` : ""}
          ${text ? `<pre class="cpp-out ag-res">${esc(text)}</pre>` : (r.status === "running" ? `<div class="ag-wait">Агент думает…</div>` : "")}
          <div class="cpp-row">${r.status === "running" ? `<button class="btn btn-sm" data-act="stop">Остановить</button>` : `<button class="btn btn-sm" data-act="again" data-id="${c.id}">Повторить</button>`}<button class="btn btn-sm" data-act="open" data-id="${c.id}">Открыть как чат</button><span class="spacer"></span>${r.status === "running" ? "" : `<button class="btn btn-sm" data-act="rm" data-id="${c.id}">Удалить</button>`}</div>
        </div>`;
      }).join("") || `<div class="cpp-empty">Запусков пока нет. Напишите цель внизу и нажмите «Запустить».</div>`;
      if(force || near) log.scrollTop = log.scrollHeight;
    },
    initPill(){
      const bar = $("#mode-switch"); if(!bar || $('.mode-pill[data-mode="agents"]')) return;
      const pill = document.createElement("div");
      pill.className = "mode-pill nx-codepp"; pill.dataset.mode = "agents"; pill.textContent = "Агенты";
      bar.appendChild(pill);
      pill.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); this.open(); }, true);
    },
    init(){
      this.initPill();
      // лимит шагов берём из запуска агента, а не только из глобальной настройки
      const orig = AgentControl.maxSteps;
      AgentControl.maxSteps = function(){
        const c = this.callChat || this.chat;
        const n = c && c.agentRun && parseInt(c.agentRun.maxSteps, 10);
        return n >= 1 ? Math.min(n, 40) : orig.apply(this, arguments);
      };
      // запуск, прерванный закрытием приложения, помечаем как остановленный (автопродолжение делает Resilience)
      for(const c of State.chats || []){ if(c.agentRun && c.agentRun.status === "running" && !Resilience.isStreaming(c) && !c.pendingGen && !c.resume){ c.agentRun.status = "stopped"; } }
    },
  };


  /* ───────────────────────── прогресс запуска Alpine (общий) ───────────────────────── */
  const VMProg = {
    init(){
      if(!window.NovaVM || $("#nx-vm-top")) return;
      const bar = document.createElement("div"); bar.id = "nx-vm-top"; bar.innerHTML = "<i></i>"; document.body.appendChild(bar);
      const chip = document.createElement("div"); chip.id = "nx-vm-chip"; document.body.appendChild(chip);
      chip.style.pointerEvents = "auto"; chip.style.cursor = "pointer"; chip.title = "Нажмите, чтобы увидеть журнал загрузки Alpine";
      chip.addEventListener("click", () => Diag.open());
      NovaVM.onStatus((st, d, p) => {
        const on = st === "booting" && p;
        bar.classList.toggle("on", !!on); chip.classList.toggle("on", !!on);
        if(on){ $("i", bar).style.width = Math.round(p.pct) + "%"; chip.textContent = `Alpine: ${p.label || "запуск"} · ${Math.round(p.pct)}%`; }
      });
      // прогрев: пока человек тянется к терминалу, Alpine уже стартует
      const warm = () => { try{ if(isVm() && alpineInstalled() && NovaVM.status === "off" && !NovaVM._boot) NovaVM.ensure().catch(() => {}); }catch(e){} };
      const t = $("#btn-terminal"); if(t){ t.addEventListener("mouseenter", warm); t.addEventListener("touchstart", warm, {passive: true}); }
      const tb = $("#nx-tools-btn"); if(tb) tb.addEventListener("click", warm);
    },
  };

  /* ───────────────────────── Code++ ───────────────────────── */
  const CPP = {
    TOOLS: {
      opencode: {label: "OpenCode Go", bin: "opencode", run: "opencode run {p}", next: "opencode run {p}", install: "npm install -g opencode-ai", env: "# ключ нужного провайдера, например:\n# ANTHROPIC_API_KEY=...\n# OPENAI_API_KEY=..."},
      claude:   {label: "Claude Code", bin: "claude", run: "claude -p {p}", next: "claude -p --continue {p}", install: "npm install -g @anthropic-ai/claude-code", env: "# ANTHROPIC_API_KEY=sk-ant-..."},
      codex:    {label: "Codex CLI", bin: "codex", run: "codex exec {p}", next: "codex exec {p}", install: "npm install -g @openai/codex", env: "# OPENAI_API_KEY=sk-..."},
    },
    el: null, tool: "claude", sessId: null, running: null,
    cfg: lsGet("nova_codepp_cfg", {}), sessions: lsGet("nova_codepp_sessions", {opencode: [], claude: [], codex: []}),
    saveCfg(){ lsSet("nova_codepp_cfg", this.cfg); },
    saveSess(){ lsSet("nova_codepp_sessions", this.sessions); },
    conf(t){ const d = this.TOOLS[t]; return Object.assign({run: d.run, next: d.next, install: d.install, env: "", cwd: ""}, this.cfg[t] || {}); },
    parseEnv(text){
      const env = {};
      for(const line of String(text || "").split("\n")){
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
        if(m && !line.trim().startsWith("#")) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
      }
      return env;
    },
    buildCmd(t, prompt, followUp){
      const c = this.conf(t);
      return (followUp ? c.next : c.run).split("{p}").join(shellQuote(prompt));
    },
    sess(){ return (this.sessions[this.tool] || []).find(s => s.id === this.sessId) || null; },
    newSession(){
      const s = {id: Math.random().toString(36).slice(2, 10), title: "Новый сеанс", at: Date.now(), msgs: []};
      this.sessions[this.tool].unshift(s); this.sessId = s.id; this.saveSess(); this.render();
    },
    async api(method, path, body){
      const res = await fetch(pyBase() + path, {method, headers: body ? {"Content-Type": "application/json"} : undefined, body: body ? JSON.stringify(body) : undefined});
      const d = await res.json().catch(() => ({}));
      if(!res.ok || d.ok === false) throw new Error(d.error || `HTTP ${res.status}`);
      return d;
    },
    async runJob(command, onChunk){
      const c = this.conf(this.tool);
      const st = await this.api("POST", "/api/term/start", {command, cwd: c.cwd || "", env: this.parseEnv(c.env)});
      this.running = {id: st.id, killed: false};
      let next = 0;
      for(;;){
        const p = await this.api("GET", `/api/term/poll?id=${encodeURIComponent(st.id)}&from=${next}`);
        next = p.next; if(p.output) onChunk(p.output);
        if(p.done){ this.running = null; return p.exit_code; }
        await new Promise(r => setTimeout(r, 600));
      }
    },
    async send(prompt, raw){
      if(this.running) return;
      if(!this.sess()) this.newSession();
      const s = this.sess(), follow = s.msgs.some(m => m.role === "user");
      if(!raw){ s.msgs.push({role: "user", text: prompt}); if(s.title === "Новый сеанс") s.title = prompt.slice(0, 40); }
      const out = {role: "out", text: "", code: null, running: true, cmd: raw ? prompt : this.buildCmd(this.tool, prompt, follow)};
      s.msgs.push(out); this.render();
      try{
        out.code = await this.runJob(out.cmd, (chunk) => { out.text += stripAnsi(chunk); this.paintLog(true); });
      }catch(e){ out.text += `\n[ошибка: ${e.message}]`; out.code = -1; this.running = null; }
      out.running = false; this.saveSess(); this.render();
    },
    async stop(){ if(this.running){ try{ await this.api("POST", "/api/term/kill", {id: this.running.id}); }catch(e){} } },
    build(){
      const el = this.el = document.createElement("div");
      el.id = "codepp"; el.className = "cpp hidden";
      el.innerHTML = `
        <aside class="cpp-side">
          <div class="cpp-brand">Code<span>++</span></div>
          <div class="cpp-tools" id="cpp-tools"></div>
          <button class="btn btn-sm cpp-new" data-act="new">＋ Новый сеанс</button>
          <div class="cpp-sessions" id="cpp-sessions"></div>
        </aside>
        <section class="cpp-main">
          <header class="cpp-top">
            <div><div class="cpp-title" id="cpp-title"></div><div class="cpp-runner" id="cpp-runner"></div></div>
            <div class="cpp-top-actions"><button class="btn btn-sm" data-act="terminal">Терминал</button><button class="btn btn-sm" data-act="settings">Настройки</button><button class="btn btn-sm" data-act="close">Закрыть</button></div>
          </header>
          <div class="cpp-warn" id="cpp-warn"></div>
          <div class="cpp-settings hidden" id="cpp-settings"></div>
          <div class="cpp-log" id="cpp-log"></div>
          <div class="cpp-input">
            <textarea id="cpp-text" rows="2" placeholder="Что нужно сделать в проекте?"></textarea>
            <button class="btn btn-primary" id="cpp-send" data-act="send">Запустить</button>
          </div>
        </section>`;
      document.body.appendChild(el);
      el.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(a) this.act(a.dataset.act, a); });
      $("#cpp-text", el).addEventListener("keydown", (e) => { if(e.key === "Enter" && (e.ctrlKey || e.metaKey)){ e.preventDefault(); this.act("send"); } });
    },
    open(){ if(!this.el) this.build(); this.el.classList.remove("hidden"); document.body.classList.add("cpp-open"); if(!this.sess()) this.sessId = (this.sessions[this.tool][0] || {}).id || null; this.render(); },
    close(){ this.el.classList.add("hidden"); document.body.classList.remove("cpp-open"); },
    async act(a, node){
      if(a === "close") return this.close();
      if(a === "new") return this.newSession();
      if(a === "tool"){ this.tool = node.dataset.t; this.sessId = (this.sessions[this.tool][0] || {}).id || null; return this.render(); }
      if(a === "sess"){ this.sessId = node.dataset.id; return this.render(); }
      if(a === "delsess"){ this.sessions[this.tool] = this.sessions[this.tool].filter(s => s.id !== node.dataset.id); if(this.sessId === node.dataset.id) this.sessId = (this.sessions[this.tool][0] || {}).id || null; this.saveSess(); return this.render(); }
      if(a === "terminal") return PtyTerm.open();
      if(a === "settings") return $("#cpp-settings", this.el).classList.toggle("hidden");
      if(a === "stop") return this.stop();
      if(a === "send"){
        const ta = $("#cpp-text", this.el), v = ta.value.trim(); if(!v) return;
        ta.value = ""; return this.send(v, false);
      }
      if(a === "install"){ const c = this.conf(this.tool); return this.send(c.install, true); }
      if(a === "check"){ const d = this.TOOLS[this.tool]; return this.send(`command -v ${d.bin} && ${d.bin} --version || echo "${d.bin} не найден"`, true); }
      if(a === "save-settings"){
        const r = $("#cpp-settings", this.el), t = this.tool;
        this.cfg[t] = {run: $("#cs-run", r).value, next: $("#cs-next", r).value, install: $("#cs-install", r).value, env: $("#cs-env", r).value, cwd: $("#cs-cwd", r).value.trim()};
        this.saveCfg(); toast("Настройки сохранены", "success"); return;
      }
      if(a === "reset-settings"){ delete this.cfg[this.tool]; this.saveCfg(); return this.render(); }
    },
    paintLog(stick){
      const log = $("#cpp-log", this.el), s = this.sess(); if(!s) { log.innerHTML = ""; return; }
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
      log.innerHTML = s.msgs.map(m => m.role === "user"
        ? `<div class="cpp-msg user"><div class="cpp-who">Вы</div><div class="cpp-bubble">${esc(m.text)}</div></div>`
        : `<div class="cpp-msg out"><div class="cpp-who">${esc(this.TOOLS[this.tool].label)} <span class="cpp-state ${m.running ? "run" : (m.code === 0 ? "ok" : "bad")}">${m.running ? "работает…" : (m.code === 0 ? "готово" : "код " + m.code)}</span></div><div class="cpp-cmd">$ ${esc(m.cmd.length > 220 ? m.cmd.slice(0, 220) + "…" : m.cmd)}</div><pre class="cpp-out">${esc(m.text.trim() || (m.running ? "" : "(вывода нет)"))}</pre></div>`).join("")
        || `<div class="cpp-empty">Опишите задачу — ${esc(this.TOOLS[this.tool].label)} выполнит её в рабочей папке и покажет вывод. Первый раз нажмите «Настройки» → «Установить».</div>`;
      if(!stick || nearBottom) log.scrollTop = log.scrollHeight;
    },
    render(){
      if(!this.el) return;
      const el = this.el, d = this.TOOLS[this.tool], c = this.conf(this.tool);
      $("#cpp-tools", el).innerHTML = Object.entries(this.TOOLS).map(([k, v]) => `<button class="cpp-tool${k === this.tool ? " active" : ""}" data-act="tool" data-t="${k}">${esc(v.label)}</button>`).join("");
      $("#cpp-sessions", el).innerHTML = (this.sessions[this.tool] || []).map(s => `<div class="cpp-sess${s.id === this.sessId ? " active" : ""}" data-act="sess" data-id="${s.id}"><span>${esc(s.title)}</span><button data-act="delsess" data-id="${s.id}" title="Удалить">×</button></div>`).join("") || `<div class="cpp-nosess">Сеансов пока нет</div>`;
      $("#cpp-title", el).textContent = d.label + (this.sess() ? " · " + this.sess().title : "");
      const vm = isVm();
      $("#cpp-runner", el).textContent = vm ? "Запуск: Alpine Linux в браузере" : "Запуск: ваш компьютер (py.py)";
      $("#cpp-warn", el).innerHTML = vm
        ? "В эмуляторе v86 работает только 32-битный x86, и у виртуальной машины по умолчанию нет сети: готовые программы этих CLI там, как правило, не установятся и не запустятся. Если так и выйдет — переключите py.py на «Мой компьютер» (Настройки → py.py): CLI будут запускаться у вас по-настоящему."
        : "Команды выполняются на вашем компьютере с правами вашего пользователя, в папке workspace/ рядом с py.py.";
      $("#cpp-settings", el).innerHTML = `
        <div class="cs-grid">
          <label>Команда первого запроса <small>{p} — ваш текст</small><input id="cs-run" value="${esc(c.run)}"></label>
          <label>Команда следующих запросов <small>для продолжения сеанса</small><input id="cs-next" value="${esc(c.next)}"></label>
          <label>Команда установки<input id="cs-install" value="${esc(c.install)}"></label>
          <label>Подпапка workspace/<input id="cs-cwd" value="${esc(c.cwd)}" placeholder="например, myproject"></label>
          <label class="wide">Переменные окружения (ключи) <small>по строке: ИМЯ=значение, хранится в браузере открытым текстом</small><textarea id="cs-env" rows="3" placeholder="${esc(d.env)}">${esc(c.env)}</textarea></label>
        </div>
        <div class="cpp-row"><button class="btn btn-sm" data-act="install">Установить</button><button class="btn btn-sm" data-act="check">Проверить установку</button><span class="spacer"></span><button class="btn btn-sm" data-act="reset-settings">Сбросить</button><button class="btn btn-primary btn-sm" data-act="save-settings">Сохранить</button></div>
        <div class="cpp-note">Параметры запуска у этих программ меняются между версиями — если команда не подходит, поправьте её здесь. Для Claude Code в неинтерактивном режиме разрешения на правку файлов часто нужно выдать флагами (см. его документацию).</div>`;
      const send = $("#cpp-send", el);
      send.textContent = this.running ? "Остановить" : "Запустить"; send.dataset.act = this.running ? "stop" : "send";
      this.paintLog(false);
    },
    initPill(){
      const bar = $("#mode-switch"); if(!bar || $('.mode-pill[data-mode="codepp"]')) return;
      const pill = document.createElement("div");
      pill.className = "mode-pill nx-codepp"; pill.dataset.mode = "codepp"; pill.textContent = "Code++";
      bar.appendChild(pill);
      // перехватываем клик раньше обработчика ModeSwitch: Code++ — отдельный экран, а не режим чата
      pill.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); this.open(); }, true);
    },
  };

  /* ───────────────────────── настройки VM: переключатель терминала ───────────────────────── */
  function initTerminalToggle(){
    const box = $("#pyserver-vm-box"); if(!box || $("#nx-term-toggle")) return;
    const l = document.createElement("label"); l.className = "nx-check"; l.style.marginTop = "10px";
    l.innerHTML = `<input type="checkbox" id="nx-term-toggle"> Дать ИИ терминал Alpine <span>(инструмент terminal_exec: правка файлов, запуск кода; каждая команда — с вашего подтверждения, если права чата «С подтверждением»)</span>`;
    box.appendChild(l);
    const cb = $("input", l); cb.checked = State.settings.terminalToolEnabled !== false;
    cb.addEventListener("change", () => { State.settings.terminalToolEnabled = cb.checked; saveSettings(); });
  }

  /* ───────────────────────── подключение ───────────────────────── */
  window.NovaX = {effort, badge, rememberOrPricing, priceOf, toolSchemas, runTool, handles: (n) => NAMES.has(n),
                  DeviceFS, Files, CPP, VMInstall, Resilience, Agents, hostCaps, Changes, PtyTerm, Cost, Diag, Backup, diffLines, shellQuote, stripAnsi, PRICE_TABLE};

  ready(() => {
    initReasoningButton();
    Files.init();
    if(FEAT("codepp")) CPP.initPill();
    initTerminalToggle();
    Resilience.init();
    Agents.init();
    setTimeout(() => VMProg.init(), 1500);
    if(FEAT("alpine")){ VMInstall.initRow(); initVmExtras(); PtyTerm.initBtn(); }
    Changes.initBtn();
    Cost.init();
    Backup.init();
    const orig = ModelSelect.renderList;
    ModelSelect.renderList = function(){ const r = orig.apply(this, arguments); try{ decorateProviderFilter(); }catch(e){} return r; };
    try{ ModelSelect.renderList(); }catch(e){}
  });
})();
