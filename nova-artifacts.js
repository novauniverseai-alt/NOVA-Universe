/* NOVA · предпросмотр артефактов.
 * Встраивается в панель Workspace: у артефакта появляются вкладки «Просмотр / Код».
 * HTML, SVG, Markdown, CSV/TSV, JSON и JavaScript показываются «вживую».
 * Код из чата выполняется ТОЛЬКО в изолированном iframe (sandbox без allow-same-origin):
 * у него нет доступа к ключам, чатам и хранилищу приложения. */
(function(){
  "use strict";
  if(window.NovaArt) return;

  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => Utils.escapeHtml(String(s));
  const KIND = {html:"html", htm:"html", svg:"svg", md:"md", markdown:"md", csv:"csv", tsv:"tsv", json:"json", js:"js", javascript:"js", mjs:"js"};
  const LABEL = {html:"HTML", svg:"SVG", md:"Markdown", csv:"CSV", tsv:"TSV", json:"JSON", js:"JavaScript"};
  const ICO = {
    refresh:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10"/></svg>',
    desktop:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
    tablet:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/></svg>',
    phone:'<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>',
    play:'<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M6 4l14 8-14 8z"/></svg>',
    term:'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m4 17 6-6-6-6M12 19h8"/></svg>',
    eye:'<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
  };

  function kindOf(lang){
    const l = String(lang || "").toLowerCase().trim();
    if(KIND[l]) return KIND[l];
    try{ const n = String(Highlighter.normalizeLang(l) || "").toLowerCase(); if(KIND[n]) return KIND[n]; }catch(e){}
    return "";
  }

  // ── мост консоли и защита хранилища внутри песочницы ──
  const BRIDGE = '<script>(function(){'
    + 'var send=function(t,a){try{parent.postMessage({nx:1,t:t,m:Array.prototype.map.call(a,function(x){try{return typeof x==="string"?x:(x instanceof Error?x.stack||x.message:JSON.stringify(x))}catch(e){return String(x)}}).join(" ")},"*")}catch(e){}};'
    + '["log","info","warn","error"].forEach(function(k){var o=console[k];console[k]=function(){send(k,arguments);try{o.apply(console,arguments)}catch(e){}}});'
    + 'window.addEventListener("error",function(e){send("error",[e.message+(e.lineno?" (строка "+e.lineno+")":"")])});'
    + 'window.addEventListener("unhandledrejection",function(e){send("error",["Promise: "+(e.reason&&e.reason.message||e.reason)])});'
    + 'try{localStorage.getItem("x")}catch(e){var mk=function(){var d={};return{getItem:function(k){return k in d?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}};try{Object.defineProperty(window,"localStorage",{value:mk()});Object.defineProperty(window,"sessionStorage",{value:mk()})}catch(_){}}'
    + '})();<\/script>';

  function withBridge(html){
    let m;
    if((m = /<head[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + BRIDGE + html.slice(m.index + m[0].length);
    if((m = /<html[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + "<head>" + BRIDGE + "</head>" + html.slice(m.index + m[0].length);
    if((m = /<!doctype[^>]*>/i.exec(html))) return html.slice(0, m.index + m[0].length) + BRIDGE + html.slice(m.index + m[0].length);
    return BRIDGE + html;
  }
  function jsDoc(code){
    return "<!doctype html><html><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" + BRIDGE
      + "<style>body{font-family:system-ui,sans-serif;margin:16px}</style></head><body><div id=\"app\"></div><script>\ntry{\n"
      + code.replace(/<\/script/gi, "<\\/script") + "\n}catch(e){console.error(e)}\n<\/script></body></html>";
  }

  // ── CSV ──
  function parseCSV(text, delim){
    const rows = []; let row = [], cur = "", q = false;
    for(let i = 0; i < text.length; i++){
      const ch = text[i];
      if(q){
        if(ch === '"'){ if(text[i + 1] === '"'){ cur += '"'; i++; } else q = false; } else cur += ch;
      }else if(ch === '"') q = true;
      else if(ch === delim){ row.push(cur); cur = ""; }
      else if(ch === "\n" || ch === "\r"){ if(ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += ch;
    }
    if(cur !== "" || row.length){ row.push(cur); rows.push(row); }
    return rows.filter(r => r.length > 1 || (r[0] || "").trim() !== "");
  }

  // ── JSON-дерево ──
  function jNode(v, key, depth){
    const wrap = document.createElement("div"); wrap.className = "nx-j";
    const k = key == null ? "" : `<span class="nx-jk">${esc(key)}</span><span class="nx-jp">: </span>`;
    if(v !== null && typeof v === "object"){
      const arr = Array.isArray(v), keys = Object.keys(v), d = document.createElement("details");
      if(depth < 2) d.open = true;
      const s = document.createElement("summary");
      s.innerHTML = k + `<span class="nx-jp">${arr ? "[" : "{"}</span><span class="nx-jm"> ${keys.length} ${arr ? "эл." : "ключ."} </span><span class="nx-jp">${arr ? "]" : "}"}</span>`;
      d.appendChild(s);
      keys.slice(0, 200).forEach(kk => d.appendChild(jNode(v[kk], arr ? kk : kk, depth + 1)));
      if(keys.length > 200){ const more = document.createElement("div"); more.className = "nx-jm nx-j"; more.textContent = `… ещё ${keys.length - 200}`; d.appendChild(more); }
      wrap.appendChild(d);
    }else{
      const t = typeof v === "string" ? "s" : typeof v === "number" ? "n" : v === null ? "z" : "b";
      wrap.innerHTML = k + `<span class="nx-jv-${t}">${esc(typeof v === "string" ? JSON.stringify(v) : String(v))}</span>`;
    }
    return wrap;
  }

  // ── сам просмотр ──
  let cur = null;
  window.addEventListener("message", (e) => {
    const d = e.data; if(!d || d.nx !== 1 || !cur || !cur.frame || e.source !== cur.frame.contentWindow) return;
    cur.log(d.t, d.m);
  });

  function build(artifact, kind){
    const code = String(artifact.code || "");
    const view = {frame: null, logs: [], device: "desktop", errs: 0};
    cur = view;
    const root = document.createElement("div"); root.className = "nx-pv-inner";
    const isLive = kind === "html" || kind === "js";
    const bar = document.createElement("div"); bar.className = "nx-pv-bar";
    bar.innerHTML = `<span class="nx-pv-kind">${LABEL[kind]}</span><span class="nx-grow"></span>`
      + ((kind === "html" || kind === "svg") ? `<div class="nx-seg nx-seg-icons" data-role="dev"><button data-d="desktop" class="on" title="Компьютер">${ICO.desktop}</button><button data-d="tablet" title="Планшет (768 px)">${ICO.tablet}</button><button data-d="phone" title="Телефон (390 px)">${ICO.phone}</button></div>` : "")
      + (kind === "js" ? `<button class="btn btn-sm btn-primary" data-act="run">${ICO.play} Запустить</button>` : "")
      + (isLive ? `<button class="btn btn-sm btn-icon btn-ghost" data-act="console" title="Консоль">${ICO.term}<span class="nx-badge" hidden>0</span></button>` : "")
      + ((kind === "html" || kind === "svg") ? `<button class="btn btn-sm btn-icon btn-ghost" data-act="reload" title="Перезапустить">${ICO.refresh}</button>` : "");
    root.appendChild(bar);
    const stage = document.createElement("div"); stage.className = "nx-pv-stage"; root.appendChild(stage);
    let conEl = null;
    if(isLive){
      conEl = document.createElement("div"); conEl.className = "nx-con"; conEl.hidden = true;
      conEl.innerHTML = `<div class="nx-con-head"><span>Консоль</span><button class="btn btn-sm btn-ghost" data-act="clear">Очистить</button></div><div class="nx-con-body"></div>`;
      root.appendChild(conEl);
    }
    const badge = $(".nx-badge", bar);
    view.log = (t, m) => {
      view.logs.push({t, m});
      if(t === "error") view.errs++;
      if(conEl){
        const row = document.createElement("div"); row.className = "nx-con-row nx-con-" + t; row.textContent = m;
        const body = $(".nx-con-body", conEl); body.appendChild(row); body.scrollTop = body.scrollHeight;
      }
      if(badge){ badge.hidden = !view.logs.length; badge.textContent = String(view.logs.length); badge.classList.toggle("err", view.errs > 0); }
    };
    const clearLogs = () => { view.logs = []; view.errs = 0; if(conEl) $(".nx-con-body", conEl).innerHTML = ""; if(badge) badge.hidden = true; };

    function mountFrame(srcdoc, sandbox){
      stage.innerHTML = "";
      const holder = document.createElement("div"); holder.className = "nx-frame-holder dev-" + view.device;
      const f = document.createElement("iframe");
      f.setAttribute("sandbox", sandbox); f.setAttribute("referrerpolicy", "no-referrer"); f.title = "Предпросмотр артефакта";
      f.srcdoc = srcdoc; holder.appendChild(f); stage.appendChild(holder); view.frame = f;
    }
    function start(){
      clearLogs();
      if(kind === "html") mountFrame(withBridge(code), "allow-scripts allow-forms allow-modals allow-popups");
      else if(kind === "svg"){
        const uri = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(code);
        mountFrame("<!doctype html><meta charset=utf-8><body style=\"margin:0;min-height:100vh;display:grid;place-items:center;background:#fff\"><img alt=\"\" style=\"max-width:96vw;max-height:96vh\" src=\"" + uri + "\">", "");
      }else if(kind === "js"){
        mountFrame(jsDoc(code), "allow-scripts allow-forms allow-modals");
        if(conEl) conEl.hidden = false;
      }
    }
    if(kind === "html" || kind === "svg") start();
    else if(kind === "js"){
      stage.innerHTML = `<div class="nx-pv-empty">${ICO.eye}<div>Нажмите «Запустить» — код выполнится в изолированной песочнице, вывод появится в консоли.</div></div>`;
      if(conEl) conEl.hidden = false;
    }else if(kind === "md"){
      const box = document.createElement("div"); box.className = "nx-doc msg-content";
      try{ box.innerHTML = Markdown.render(code, "nxpv"); }catch(e){ box.textContent = code; }
      stage.appendChild(box);
    }else if(kind === "csv" || kind === "tsv"){
      let delim = kind === "tsv" ? "\t" : ",";
      if(kind === "csv"){ const first = code.split(/\r?\n/)[0] || ""; if((first.match(/;/g) || []).length > (first.match(/,/g) || []).length) delim = ";"; }
      const rows = parseCSV(code, delim), MAX = 500;
      const box = document.createElement("div"); box.className = "nx-doc";
      if(!rows.length) box.textContent = "Пусто";
      else{
        const head = rows[0], body = rows.slice(1, MAX + 1);
        box.innerHTML = `<div class="nx-hint">${rows.length - 1} строк · ${head.length} столбцов${rows.length - 1 > MAX ? ` · показаны первые ${MAX}` : ""}</div>`
          + `<div class="nx-tbl-wrap"><table class="nx-tbl"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${body.map(r => `<tr>${head.map((_, i) => `<td>${esc(r[i] == null ? "" : r[i])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      }
      stage.appendChild(box);
    }else if(kind === "json"){
      const box = document.createElement("div"); box.className = "nx-doc nx-json";
      try{ box.appendChild(jNode(JSON.parse(code), null, 0)); }
      catch(e){ box.innerHTML = `<div class="nx-err">Некорректный JSON: ${esc(e.message)}</div><pre class="nx-raw">${esc(code.slice(0, 20000))}</pre>`; }
      stage.appendChild(box);
    }

    root.addEventListener("click", (e) => {
      const dev = e.target.closest("[data-d]");
      if(dev){
        view.device = dev.dataset.d;
        bar.querySelectorAll("[data-d]").forEach(b => b.classList.toggle("on", b === dev));
        const h = $(".nx-frame-holder", stage); if(h) h.className = "nx-frame-holder dev-" + view.device;
        return;
      }
      const act = e.target.closest("[data-act]"); if(!act) return;
      if(act.dataset.act === "reload") start();
      else if(act.dataset.act === "run") start();
      else if(act.dataset.act === "console" && conEl) conEl.hidden = !conEl.hidden;
      else if(act.dataset.act === "clear") clearLogs();
    });
    return root;
  }

  // ── интеграция в Workspace ──
  const WS = (typeof Workspace !== "undefined") ? Workspace : null;
  if(WS){
    const origOpen = WS.openArtifact.bind(WS);
    WS.openArtifact = function(a){ this._nxTab = kindOf(a && a.lang) ? "pv" : "code"; origOpen(a); };

    const origView = WS.renderArtifactView.bind(WS);
    WS.renderArtifactView = function(){
      this.bodyEl.classList.remove("nx-flex");
      origView();
      const a = this.currentArtifact; if(!a || this.editing) return;
      const kind = kindOf(a.lang); if(!kind) return;
      const bar = $(".ws-editor-toolbar", this.bodyEl), codeView = $("#ws-code-view", this.bodyEl), back = $("#ws-back", bar);
      if(!bar || !codeView || !back) return;
      const oldBtn = $("#ws-preview", bar); if(oldBtn) oldBtn.remove();
      this.bodyEl.classList.add("nx-flex");
      const seg = document.createElement("div"); seg.className = "nx-seg";
      seg.innerHTML = `<button data-t="pv">Просмотр</button><button data-t="code">Код</button>`;
      back.after(seg);
      const wrapBtn = $("#ws-wordwrap", bar);
      const pv = document.createElement("div"); pv.className = "nx-pv"; codeView.before(pv);
      const ws = this;
      const show = (t) => {
        ws._nxTab = t;
        seg.querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
        pv.style.display = t === "pv" ? "" : "none";
        codeView.style.display = t === "pv" ? "none" : "";
        if(wrapBtn) wrapBtn.style.display = t === "pv" ? "none" : "";
        if(t === "pv" && !pv.firstChild) pv.appendChild(build(a, kind));
      };
      seg.addEventListener("click", (e) => { const b = e.target.closest("button[data-t]"); if(b) show(b.dataset.t); });
      show(this._nxTab === "code" ? "code" : "pv");
    };

    const origList = WS.renderList.bind(WS);
    WS.renderList = function(){
      this.bodyEl.classList.remove("nx-flex");
      origList();
      const em = $(".ws-empty div", this.bodyEl);
      if(em && /100 строк/.test(em.textContent)) em.textContent = "Артефакты появятся здесь: HTML, SVG, Markdown, CSV, JSON, JavaScript и любой код длиннее 100 строк.";
    };

    // в список попадают не только длинные файлы, но и короткие «живые» артефакты
    WS.collectArtifacts = function(){
      const out = [];
      for(const chat of State.chats){
        for(const m of chat.messages){
          if(m.role !== "assistant" || typeof m.content !== "string") continue;
          const re = /```([a-zA-Z0-9+#_-]*)\n?([\s\S]*?)```/g; let match, idx = 0;
          while((match = re.exec(m.content)) !== null){
            const code = match[2], lines = code.split("\n").length, lang = match[1] || "text";
            if(lines > 100 || (kindOf(lang) && lines >= 6)){
              out.push({id: `cb-${m.id}-${idx}`, lang, code, chatTitle: chat.title, lines, chatId: chat.id, messageId: m.id, blockIndex: idx});
            }
            idx++;
          }
        }
      }
      return out;
    };
  }

  // ── кнопки «Просмотр» в сообщениях ──
  function openFrom(code, lang, blockId){
    const chat = State.currentChat();
    const msg = chat && blockId ? chat.messages.find(m => blockId.startsWith(`cb-${m.id}-`)) : null;
    const blockIndex = msg ? parseInt(blockId.slice(`cb-${msg.id}-`.length), 10) : null;
    WS.openArtifact({id: blockId || "nx-" + Date.now(), lang, code, chatId: chat && chat.id, messageId: msg && msg.id, blockIndex});
    WS.panelEl.classList.remove("fullscreen");
    document.getElementById("sidebar") && document.getElementById("sidebar").classList.remove("mobile-open");
  }
  document.addEventListener("click", (e) => {
    const btn = e.target.closest('[data-act="preview-html"], [data-act="nx-preview"]');
    if(!btn) return;
    const card = btn.closest(".artifact-card");
    let lang, blockId, codeEl;
    if(card && !card.dataset.downloadUrl){
      blockId = card.dataset.artifactId; lang = card.dataset.artifactLang; codeEl = document.getElementById(blockId) && document.getElementById(blockId).querySelector("code");
    }else{
      const block = btn.closest(".code-block"); if(!block) return;
      blockId = block.id; lang = block.dataset.lang; codeEl = block.querySelector("code");
    }
    if(!codeEl) return;
    e.stopPropagation(); e.preventDefault();
    openFrom(codeEl.textContent, lang || "html", blockId);
  }, true);

  // кнопка «Просмотр» для не-HTML языков (у HTML она уже есть)
  const origBlock = Markdown.renderCodeBlock.bind(Markdown);
  Markdown.renderCodeBlock = function(code, lang, msgId, idx){
    let html = origBlock(code, lang, msgId, idx);
    const k = kindOf(lang);
    if(k && k !== "html"){
      const btn = `<button data-act="nx-preview" title="Предпросмотр">${ICO.eye} ${k === "js" ? "Запуск" : "Просмотр"}</button>`;
      html = html.replace(/(<button data-act="copy")/, btn + "$1");
      html = html.replace(/(<button class="btn btn-sm artifact-download-btn")/, `<button class="btn btn-sm" data-act="nx-preview" title="Предпросмотр">${k === "js" ? "Запуск" : "Просмотр"}</button>$1`);
    }
    return html;
  };

  window.NovaArt = {kindOf, build, can: (lang) => !!kindOf(lang)};
})();
