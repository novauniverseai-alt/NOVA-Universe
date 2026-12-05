/* NOVA llama.cpp — поддержка GGUF-моделей в «Локальных моделях».
 * Три способа запуска:
 *   1) В браузере: llama.cpp, собранный в WebAssembly (библиотека wllama). Модель скачивается с Hugging Face и хранится в браузере.
 *   2) Сервер llama.cpp (llama-server): NOVA подключается к нему по адресу, ответы идут потоком.
 *   3) На py.py: GGUF скачивается по ссылке в папку localmodels и запускается через llama-cpp-python.
 * Модели получают идентификаторы llamacpp:wasm:<репозиторий>::<файл> и llamacpp:srv:<имя>. */
(function(){
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const toast = (m, t, ms) => { try{ Toast.show(m, t || "info", ms || 3000); }catch(e){} };
  const lsGet = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } };
  const lsSet = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };

  const WLLAMA_VERSION = window.NOVA_WLLAMA_VERSION || "2.3.1";
  const WLLAMA_BASE = `https://cdn.jsdelivr.net/npm/@wllama/wllama@${WLLAMA_VERSION}/esm`;
  const PRESETS = [
    {label: "SmolLM2 360M Instruct", repo: "bartowski/SmolLM2-360M-Instruct-GGUF", file: "SmolLM2-360M-Instruct-Q4_K_M.gguf", size: "≈270 МБ", note: "самая лёгкая"},
    {label: "Qwen2.5 0.5B Instruct", repo: "Qwen/Qwen2.5-0.5B-Instruct-GGUF", file: "qwen2.5-0.5b-instruct-q4_k_m.gguf", size: "≈400 МБ", note: "быстрая, понимает русский"},
    {label: "Llama 3.2 1B Instruct", repo: "bartowski/Llama-3.2-1B-Instruct-GGUF", file: "Llama-3.2-1B-Instruct-Q4_K_M.gguf", size: "≈810 МБ", note: "сильнее, но тяжелее"},
    {label: "Qwen2.5 1.5B Instruct", repo: "Qwen/Qwen2.5-1.5B-Instruct-GGUF", file: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: "≈1.1 ГБ", note: "лучшее качество, нужен мощный ПК"},
  ];
  const wasmId = (repo, file) => `llamacpp:wasm:${repo}::${file}`;
  const parseWasm = (id) => { const m = /^llamacpp:wasm:(.+?)::(.+)$/.exec(id || ""); return m ? {repo: m[1], file: m[2]} : null; };

  const store = lsGet("nova_llama", {custom: [], server: {url: "http://127.0.0.1:8080", models: []}});
  const save = () => lsSet("nova_llama", store);
  const approx = (s) => (window.Utils && Utils.approxTokens) ? Utils.approxTokens(s) : Math.ceil(String(s).length / 4);

  /* ───────── llama.cpp в браузере (wllama) ───────── */
  const Wasm = {
    inst: null, key: null, lib: null, status: {},   // status[key] = {state: idle|loading|ready|error, progress, error}
    st(key){ return this.status[key] || (this.status[key] = {state: "idle", progress: 0, error: null}); },
    async loadLib(){
      if(this.lib) return this.lib;
      try{ this.lib = await import(WLLAMA_BASE + "/index.js"); }
      catch(e){ throw new Error("Не удалось загрузить llama.cpp (wllama) с CDN: " + e.message + ". Нужен интернет при первом запуске. Версию можно задать в window.NOVA_WLLAMA_VERSION."); }
      return this.lib;
    },
    async load(repo, file, onProgress){
      const key = repo + "::" + file;
      if(this.inst && this.key === key) return this.inst;
      const {Wllama} = await this.loadLib();
      if(this.inst){ try{ await this.inst.exit(); }catch(e){} this.inst = null; this.key = null; }
      const w = new Wllama({
        "single-thread/wllama.wasm": WLLAMA_BASE + "/single-thread/wllama.wasm",
        "multi-thread/wllama.wasm": WLLAMA_BASE + "/multi-thread/wllama.wasm",
      }, {allowOffline: true});
      await w.loadModelFromHF(repo, file, {n_ctx: 2048, progressCallback: ({loaded, total}) => { if(onProgress && total) onProgress(loaded / total); }});
      this.inst = w; this.key = key;
      return w;
    },
    // Удаление кэша: wllama хранит файлы в OPFS и/или Cache Storage — чистим всё, что относится к файлу модели
    async deleteCached(repo, file){
      let removed = 0;
      try{ if(this.inst && this.key === repo + "::" + file){ try{ await this.inst.exit(); }catch(e){} this.inst = null; this.key = null; } }catch(e){}
      try{
        if("caches" in window) for(const n of await caches.keys()){ const c = await caches.open(n); for(const r of await c.keys()) if(r.url.includes(file) || r.url.includes(encodeURIComponent(file))){ if(await c.delete(r)) removed++; } }
      }catch(e){}
      try{
        if(navigator.storage && navigator.storage.getDirectory){
          const walk = async (dir, depth) => { for await (const [name, h] of dir.entries()){ if(name.includes(file.replace(/\.gguf$/i, "")) || name.includes(encodeURIComponent(file))){ try{ await dir.removeEntry(name, {recursive: true}); removed++; }catch(e){} } else if(h.kind === "directory" && depth < 3) await walk(h, depth + 1); } };
          await walk(await navigator.storage.getDirectory(), 0);
        }
      }catch(e){}
      return removed;
    },
  };

  /* ───────── потоковая генерация ───────── */
  function buildMessages(chat){
    return APIClient.buildMessages(chat).map(m => ({role: m.role, content: Array.isArray(m.content) ? m.content.map(p => p.text || "").join("\n") : String(m.content || "")}));
  }
  function withContexts(chat){
    try{
      if(chat.__ctxInjected || !window.NovaX2) return chat;
      const add = [NovaX2.Docs.contextFor(chat), NovaX2.Canvas.contextFor(chat)].filter(Boolean).join("\n\n");
      return add ? Object.assign({}, chat, {systemPrompt: ((chat.systemPrompt || "") + "\n\n" + add).trim()}) : chat;
    }catch(e){ return chat; }
  }
  async function streamWasm(chat, h, token){
    const {repo, file} = parseWasm(chat.model), key = repo + "::" + file, st = Wasm.st(key);
    h.onStart && h.onStart();
    const t0 = performance.now(); let full = "";
    try{
      if(st.state !== "ready"){ st.state = "loading"; st.progress = 0; Llama.renderSection(); }
      const w = await Wasm.load(repo, file, (p) => { st.progress = p; Llama.renderSection(); try{ Composer.updateGenStats(`Загружаю модель… ${Math.round(p * 100)}%`); }catch(e){} });
      st.state = "ready"; st.progress = 1; Llama.renderSection();
      const p = chat.params || {}, ac = new AbortController();
      const guard = setInterval(() => { if(token.aborted){ try{ ac.abort(); }catch(e){} } }, 150);
      let prev = 0;
      try{
        await w.createChatCompletion(buildMessages(withContexts(chat)), {
          nPredict: Math.min(parseInt(p.max_tokens, 10) || 768, 2048),
          sampling: {temp: p.temperature ?? 0.7, top_p: p.top_p ?? 0.9},
          abortSignal: ac.signal,
          onNewToken: (tok, piece, text, opt) => {
            if(token.aborted){ try{ opt && opt.abortSignal && opt.abortSignal(); }catch(e){} return; }
            full = text; const delta = text.slice(prev); prev = text.length;
            h.onToken(delta, full, approx(full));
          },
        });
      }finally{ clearInterval(guard); }
      h.onDone(full, performance.now() - t0, approx(full), !!token.aborted, [], [], [], [], "");
    }catch(e){
      if(token.aborted){ h.onDone(full, performance.now() - t0, approx(full), true, [], [], [], [], ""); return; }
      st.state = "error"; st.error = e.message; Llama.renderSection();
      h.onError(new Error("llama.cpp в браузере: " + e.message));
    }
  }
  async function streamServer(chat, h, token){
    const name = chat.model.slice("llamacpp:srv:".length), base = (store.server.url || "").replace(/\/+$/, "");
    h.onStart && h.onStart();
    const t0 = performance.now(); let full = "", reasoning = "";
    const ac = new AbortController();
    const guard = setInterval(() => { if(token.aborted){ try{ ac.abort(); }catch(e){} } }, 150);
    try{
      const p = chat.params || {};
      const res = await fetch(base + "/v1/chat/completions", {method: "POST", headers: {"Content-Type": "application/json"}, signal: ac.signal,
        body: JSON.stringify({model: name, messages: buildMessages(withContexts(chat)), stream: true, temperature: p.temperature ?? 0.7, top_p: p.top_p ?? 0.9, max_tokens: parseInt(p.max_tokens, 10) || 1024})});
      if(!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const rd = res.body.getReader(), dec = new TextDecoder(); let buf = "";
      for(;;){
        const {value, done} = await rd.read(); if(done) break;
        buf += dec.decode(value, {stream: true});
        let i; while((i = buf.indexOf("\n")) >= 0){
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if(!line.startsWith("data:")) continue;
          const data = line.slice(5).trim(); if(data === "[DONE]") continue;
          try{
            const d = JSON.parse(data).choices[0].delta || {};
            if(d.reasoning_content){ reasoning += d.reasoning_content; h.onReasoning && h.onReasoning(d.reasoning_content, reasoning); }
            if(d.content){ full += d.content; h.onToken(d.content, full, approx(full)); }
          }catch(e){}
        }
      }
      h.onDone(full, performance.now() - t0, approx(full), !!token.aborted, [], [], [], [], "");
    }catch(e){
      if(token.aborted || e.name === "AbortError"){ h.onDone(full, performance.now() - t0, approx(full), true, [], [], [], [], ""); return; }
      h.onError(new Error(`Сервер llama.cpp (${base}): ${e.message}. Запущен ли llama-server и открыт ли адрес?`));
    }finally{ clearInterval(guard); }
  }

  /* ───────── интерфейс в окне «Локальные модели» ───────── */
  const Llama = {
    pyJobs: {}, pyTimer: null,
    stream(chat, handlers, ext){
      const token = ext || {aborted: false};
      if(!ext) State.activeAbortController = token;
      return /^llamacpp:wasm:/.test(chat.model) ? streamWasm(chat, handlers, token) : streamServer(chat, handlers, token);
    },
    select(id){
      const chat = State.currentChat(); if(!chat) return;
      chat.model = id; State.save();
      try{ ModelSelect.render(); }catch(e){}
      try{ LocalLLM.closeDropdown(); }catch(e){}
      this.renderSection();
    },
    sectionHtml(){
      const chat = State.currentChat(), cur = chat ? chat.model : "";
      const row = (id, title, sub, btns, st) => `<div class="local-model-row nxl-row${cur === id ? " active" : ""}" data-llama-id="${esc(id)}">
          <div class="nxl-main"><div class="nxl-t">${esc(title)}</div><div class="nxl-s">${esc(sub)}${st && st.state === "loading" ? ` · загрузка ${Math.round(st.progress * 100)}%` : st && st.state === "error" ? ` · ошибка: ${esc(st.error || "")}` : ""}</div>${st && st.state === "loading" ? `<div class="nxl-bar"><i style="width:${Math.round(st.progress * 100)}%"></i></div>` : ""}</div>${btns}</div>`;
      const list = [...PRESETS, ...store.custom];
      const wasmRows = list.map(m => {
        const key = m.repo + "::" + m.file, st = Wasm.st(key), id = wasmId(m.repo, m.file);
        return row(id, m.label || m.file, `${m.size || "GGUF"}${m.note ? " · " + m.note : ""}`,
          `<button class="btn btn-sm" data-llama="use" data-id="${esc(id)}">${st.state === "ready" || cur === id ? "Выбрать" : "Скачать и выбрать"}</button><button class="model-remove-btn" data-llama="del" data-repo="${esc(m.repo)}" data-file="${esc(m.file)}" title="Удалить с устройства">${(window.Icons && Icons.svg) ? Icons.svg("trash", 13) : "×"}</button>`, st);
      }).join("");
      const srvRows = (store.server.models || []).map(n => row("llamacpp:srv:" + n, n, "сервер llama.cpp", `<button class="btn btn-sm" data-llama="use" data-id="${esc("llamacpp:srv:" + n)}">Выбрать</button>`)).join("");
      const jobs = Object.entries(this.pyJobs).map(([n, j]) => `<div class="nxl-s">${esc(n)}: ${j.status === "running" ? `скачивание ${j.total ? Math.round(j.done / j.total * 100) + "%" : Math.round(j.done / 1e6) + " МБ"}` : j.status === "done" ? "готово — модель в списке «Своя модель (.gguf)»" : "ошибка: " + esc(j.error || "")}</div>`).join("");
      return `<div class="local-models-subtitle">llama.cpp (GGUF)</div>
        <div class="nxl-note">Запуск в браузере через WebAssembly: ничего ставить не нужно, модель скачивается один раз.</div>
        ${wasmRows}
        <details class="nxl-more"><summary>Своя GGUF-модель с Hugging Face</summary>
          <input id="nxl-repo" placeholder="репозиторий, например Qwen/Qwen2.5-0.5B-Instruct-GGUF"><input id="nxl-file" placeholder="файл, например qwen2.5-0.5b-instruct-q4_k_m.gguf">
          <button class="btn btn-sm" data-llama="add">Добавить в список</button></details>
        <details class="nxl-more"><summary>Сервер llama.cpp (llama-server)</summary>
          <div class="nxl-s">Запустите <code>llama-server -m модель.gguf --port 8080</code> и подключитесь:</div>
          <input id="nxl-srv" value="${esc(store.server.url)}" placeholder="http://127.0.0.1:8080"><button class="btn btn-sm" data-llama="srv">Подключить</button>${srvRows}</details>
        <details class="nxl-more"><summary>Скачать .gguf на py.py (llama-cpp-python)</summary>
          <input id="nxl-pyname" placeholder="имя модели (латиница), например qwen05"><input id="nxl-pyurl" placeholder="ссылка на .gguf (https://huggingface.co/…/resolve/main/….gguf)">
          <button class="btn btn-sm" data-llama="pydl">Скачать на py.py</button>${jobs}</details>`;
    },
    renderSection(){
      const el = document.getElementById("local-models-list"); if(!el) return;
      let box = el.querySelector(".nx-llama");
      if(!box){ box = document.createElement("div"); box.className = "nx-llama"; el.appendChild(box); }
      // не перерисовываем, пока пользователь вводит текст в полях
      if(box.contains(document.activeElement) && /input/i.test(document.activeElement.tagName)) return;
      const open = [...box.querySelectorAll("details")].map(d => d.open);
      box.innerHTML = this.sectionHtml();
      box.querySelectorAll("details").forEach((d, i) => { d.open = !!open[i]; });
    },
    async use(id){
      const w = parseWasm(id);
      if(w){
        const st = Wasm.st(w.repo + "::" + w.file);
        if(st.state === "loading") return toast("Модель уже загружается", "info");
        if(Object.entries(Wasm.status).some(([k, s]) => s.state === "loading" && k !== w.repo + "::" + w.file)) return toast("Сначала дождитесь загрузки другой модели", "error", 4000);
        this.select(id);
        if(st.state !== "ready"){
          st.state = "loading"; st.progress = 0; this.renderSection();
          try{ await Wasm.load(w.repo, w.file, (p) => { st.progress = p; this.renderSection(); }); st.state = "ready"; toast("Модель загружена", "success", 2000); }
          catch(e){ st.state = "error"; st.error = e.message; toast("llama.cpp: " + e.message, "error", 6000); }
          this.renderSection();
        }
      }else this.select(id);
    },
    async onClick(e){
      const b = e.target.closest("[data-llama]"); if(!b) return;
      e.stopPropagation();
      const act = b.dataset.llama;
      if(act === "use") return this.use(b.dataset.id);
      if(act === "del"){
        const ok = await ConfirmDialog.show(`Удалить «${b.dataset.file}» с устройства? Позже её можно скачать снова.`, {title: "Удаление модели", okLabel: "Удалить"});
        if(!ok) return;
        const n = await Wasm.deleteCached(b.dataset.repo, b.dataset.file);
        Wasm.status[b.dataset.repo + "::" + b.dataset.file] = {state: "idle", progress: 0, error: null};
        store.custom = store.custom.filter(m => !(m.repo === b.dataset.repo && m.file === b.dataset.file)); save();
        toast(n ? "Модель удалена с устройства" : "Файлов модели в кэше не найдено", "success", 2500); return this.renderSection();
      }
      const val = (id) => (document.getElementById(id) || {}).value || "";
      if(act === "add"){
        const repo = val("nxl-repo").trim(), file = val("nxl-file").trim();
        if(!/^[\w.-]+\/[\w.-]+$/.test(repo) || !/\.gguf$/i.test(file)) return toast("Нужны репозиторий вида автор/имя и файл .gguf", "error", 4000);
        if(!store.custom.some(m => m.repo === repo && m.file === file)) store.custom.push({label: file.replace(/\.gguf$/i, ""), repo, file, size: "GGUF", note: repo}); save();
        return this.renderSection();
      }
      if(act === "srv"){
        const url = val("nxl-srv").trim().replace(/\/+$/, ""); if(!url) return;
        try{
          const r = await fetch(url + "/v1/models"); const d = await r.json();
          const names = (d.data || d.models || []).map(m => m.id || m.name || m.model).filter(Boolean);
          store.server = {url, models: names.length ? names : ["default"]}; save();
          toast(`Подключено к llama.cpp: моделей ${store.server.models.length}`, "success", 2500);
        }catch(err){ toast("Сервер недоступен: " + err.message + ". Проверьте адрес и что llama-server запущен.", "error", 5000); }
        return this.renderSection();
      }
      if(act === "pydl"){
        const name = val("nxl-pyname").trim(), url = val("nxl-pyurl").trim();
        try{
          const r = await fetch((State.settings.pyServerUrl || "http://127.0.0.1:8756").replace(/\/+$/, "") + "/api/localmodels/download_url", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({name, url})});
          const d = await r.json(); if(!r.ok || d.ok === false) throw new Error(d.error || "HTTP " + r.status);
          this.pyJobs[name] = {status: "running", done: 0, total: 0}; this.pollPy();
        }catch(err){ toast("py.py: " + err.message, "error", 5000); }
        return this.renderSection();
      }
    },
    pollPy(){
      clearTimeout(this.pyTimer);
      this.pyTimer = setTimeout(async () => {
        try{
          const r = await fetch((State.settings.pyServerUrl || "http://127.0.0.1:8756").replace(/\/+$/, "") + "/api/localmodels/download_status");
          const d = await r.json(); let running = false;
          for(const [n, j] of Object.entries(d.jobs || {})){ if(this.pyJobs[n]){ this.pyJobs[n] = j; if(j.status === "running") running = true; if(j.status === "done"){ try{ LocalGgufAI.refreshModels(); }catch(e){} } } }
          this.renderSection(); if(running) this.pollPy();
        }catch(e){}
      }, 1200);
    },
    install(){
      if(APIClient.__llamaInstalled) return; APIClient.__llamaInstalled = true;
      const orig = APIClient.streamChat;
      APIClient.streamChat = function(chat, handlers, ext, extra){
        if(chat && typeof chat.model === "string" && chat.model.startsWith("llamacpp:") && handlers) return Llama.stream(chat, handlers, ext);
        return orig.apply(this, arguments);
      };
      const origRender = LocalLLM.renderLocalSection;
      LocalLLM.renderLocalSection = function(){ const r = origRender.apply(this, arguments); try{ Llama.renderSection(); }catch(e){ console.error("llama", e); } return r; };
      const list = document.getElementById("local-models-list");
      if(list) list.addEventListener("click", (e) => Llama.onClick(e), true);
      Llama.renderSection();
    },
  };

  window.NovaLlama = {Llama, Wasm, PRESETS, parseWasm, wasmId, WLLAMA_BASE};
  let n = 0;
  const t = setInterval(() => {
    n++; let ok = false;
    try{ ok = typeof APIClient !== "undefined" && typeof LocalLLM !== "undefined" && typeof State !== "undefined" && State.settings && document.getElementById("local-models-list"); }catch(e){}
    if(ok){ clearInterval(t); try{ Llama.install(); }catch(e){ console.error("NovaLlama", e); } } else if(n > 300) clearInterval(t);
  }, 100);
})();
