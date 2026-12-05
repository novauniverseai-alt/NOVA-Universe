/* NOVA extras 2 — судья моделей, свои источники (RAG), холст, умный поиск, контекст и сжатие,
 * ветки ответов, приватный чат и PIN-блокировка. Подключается после nova-extras.js. */
(function(){
  "use strict";

  /* ───────────── общие помощники ───────────── */
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const uid = () => (window.Utils && Utils.uid) ? Utils.uid() : Math.random().toString(36).slice(2, 10);
  const toast = (m, t, ms) => { try{ Toast.show(m, t || "info", ms || 2600); }catch(e){} };
  const lsGet = (k, d) => { try{ const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; }catch(e){ return d; } };
  const lsSet = (k, v) => { try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} };
  const saveSettings = () => { try{ State.saveSettings(); }catch(e){} };
  const ico = (name, size) => {
    const p = {
      scale: '<path d="M12 3v18M5 7l7-4 7 4M5 7l-3 8a4 4 0 0 0 6 0L5 7zM19 7l-3 8a4 4 0 0 0 6 0l-3-8z"/>',
      doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/>',
      canvas: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M9 21V9"/>',
      search: '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.5" y2="16.5"/>',
      lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    }[name] || "";
    return `<svg width="${size || 16}" height="${size || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
  };
  function ready(fn){
    let n = 0;
    const t = setInterval(() => {
      n++;
      let ok = false;
      try{ ok = typeof State !== "undefined" && State.settings && typeof APIClient !== "undefined" && typeof App !== "undefined" && typeof ChatUI !== "undefined" && typeof ModelSelect !== "undefined" && typeof GlobalSearch !== "undefined" && document.getElementById("btn-perm-toggle"); }catch(e){}
      if(ok){ clearInterval(t); try{ fn(); }catch(e){ console.error("NovaX2 init", e); } }
      else if(n > 300) clearInterval(t);
    }, 100);
  }
  function modal(id, html, width){
    const el = document.createElement("div"); el.className = "nx-modal hidden"; el.id = id;
    el.innerHTML = `<div class="nx-card" style="width:min(${width || 720}px,100%)">${html}</div>`;
    document.body.appendChild(el);
    el.addEventListener("mousedown", (e) => { el._down = e.target === el; });
    el.addEventListener("click", (e) => { if(e.target === el && el._down) el.classList.add("hidden"); });
    return el;
  }
  const modelOptions = () => (ModelSelect.buildAllSelectableModels().all || []).slice(0, 800).map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join("");

  /* ───────────── поиск по тексту: токены, основы слов, BM25 ───────────── */
  const STOP = new Set(("и в во не что он на я с со как а то все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ему теперь когда даже ну ли если уже или ни быть был него до вас опять уж вам ведь там потом себя ничего ей может они тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец об другой хоть после над больше тот через эти нас про всего них какая много разве эту моя впрочем свою этой перед иногда лучше чуть том такой им более всегда конечно всю между the a an of to in is it and or for on with as at by from that this be are was were").split(" "));
  const EN = /(ingly|ing|edly|ed|ies|es|ly|s)$/;
  const norm = (s) => String(s).toLowerCase().replace(/ё/g, "е");
  function stem(w){
    if(w.length <= 3) return w;
    if(/[а-я]/.test(w)){                                 // русские слова: общая «основа» из первых букв — ловит словоформы и однокоренные
      if(w.length === 4) return w;
      if(w.length === 5) return w.replace(/[аеиоуыэюяйь]$/, "");
      return w.slice(0, 5);
    }
    const r = w.replace(EN, ""); return r.length >= 3 ? r : w;
  }
  function tokens(s){ const out = []; for(const m of norm(s).matchAll(/[\p{L}\p{N}_]+/gu)){ const w = m[0]; if(w.length < 2 || STOP.has(w)) continue; out.push(stem(w)); } return out; }
  class BM25 {
    constructor(texts){
      this.tf = []; this.len = []; this.df = new Map(); let tot = 0;
      for(const t of texts){
        const toks = tokens(t), m = new Map();
        for(const w of toks) m.set(w, (m.get(w) || 0) + 1);
        this.tf.push(m); this.len.push(toks.length); tot += toks.length;
        for(const w of m.keys()) this.df.set(w, (this.df.get(w) || 0) + 1);
      }
      this.N = texts.length; this.avg = tot / Math.max(1, this.N);
    }
    search(q, k){
      const qt = [...new Set(tokens(q))]; if(!qt.length) return [];
      const res = [];
      for(let i = 0; i < this.N; i++){
        let s = 0; const m = this.tf[i], dl = this.len[i];
        for(const w of qt){
          const f = m.get(w); if(!f) continue;
          const n = this.df.get(w), idf = Math.log(1 + (this.N - n + 0.5) / (n + 0.5));
          s += idf * f * 2.5 / (f + 1.5 * (0.25 + 0.75 * dl / this.avg));
        }
        if(s > 0) res.push([i, s]);
      }
      res.sort((a, b) => b[1] - a[1]);
      return res.slice(0, k || 10);
    }
  }
  function snippet(text, q){
    const qs = new Set(tokens(q)), src = String(text);
    let pos = -1;
    for(const m of norm(src).matchAll(/[\p{L}\p{N}_]+/gu)){ if(qs.has(stem(m[0]))){ pos = m.index; break; } }
    const start = Math.max(0, (pos < 0 ? 0 : pos) - 50), part = src.slice(start, start + 170);
    const html = esc(part).replace(/[\p{L}\p{N}_]+/gu, (w) => qs.has(stem(norm(w))) ? `<mark>${w}</mark>` : w);
    return (start > 0 ? "…" : "") + html + "…";
  }

  /* ───────────── умный поиск по чатам ───────────── */
  const ChatSearch = {
    sig: "", bm: null, items: [],
    build(){
      const sig = State.chats.length + ":" + State.chats.reduce((a, c) => Math.max(a, c.updatedAt || 0), 0) + ":" + State.chats.reduce((a, c) => a + c.messages.length, 0);
      if(sig === this.sig && this.bm) return;
      this.items = [];
      for(const c of State.chats) for(const m of c.messages){ if(m && typeof m.content === "string" && m.content.trim()) this.items.push({chatId: c.id, title: c.title, msgId: m.id, text: m.content}); }
      this.bm = new BM25(this.items.map(x => x.title + " " + x.text)); this.sig = sig;
    },
    query(q, limit){
      this.build();
      let hits = this.bm.search(q, limit).map(([i]) => this.items[i]);
      if(hits.length < 3){                                  // запас: обычный поиск подстроки (опечатки, коды, фрагменты слов)
        const ql = q.toLowerCase();
        for(const it of this.items){ if(hits.length >= limit) break; if(!hits.includes(it) && it.text.toLowerCase().includes(ql)) hits.push(it); }
      }
      return hits;
    },
    install(){
      GlobalSearch.search = function(){
        const q = this.input.value.trim();
        if(!q){ this.resultsEl.innerHTML = ""; return; }
        const hits = ChatSearch.query(q, 30);
        if(!hits.length){ this.resultsEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-3);font-size:12.5px;">Ничего не найдено</div>`; return; }
        this.resultsEl.innerHTML = hits.map(r => `<div class="sr-item" data-chat="${r.chatId}" data-msg="${r.msgId}"><div class="sr-title">${esc(r.title)}</div><div class="sr-snip">${snippet(r.text, q)}</div></div>`).join("");
        this.resultsEl.querySelectorAll(".sr-item").forEach(item => item.addEventListener("click", () => {
          App.switchChat(item.dataset.chat); this.overlay.classList.remove("open");
          setTimeout(() => { const el = document.querySelector(`.msg[data-id="${item.dataset.msg}"]`); if(el){ el.scrollIntoView({behavior: "smooth", block: "center"}); el.style.outline = "2px solid var(--accent)"; setTimeout(() => el.style.outline = "", 1500); } }, 150);
        }));
      };
    },
  };

  /* ───────────── свои источники (документы) ───────────── */
  const Docs = {
    cache: [], el: null, last: null, _idx: null,
    _db(){ return new Promise((res, rej) => { const r = indexedDB.open("nova-docs", 1); r.onupgradeneeded = () => r.result.createObjectStore("docs", {keyPath: "id"}); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
    async load(){ try{ const db = await this._db(); this.cache = await new Promise((res, rej) => { const q = db.transaction("docs").objectStore("docs").getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); }); }catch(e){ this.cache = []; } },
    async put(d){ const db = await this._db(); await new Promise((res, rej) => { const q = db.transaction("docs", "readwrite").objectStore("docs").put(d); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); },
    async del(id){ const db = await this._db(); await new Promise((res, rej) => { const q = db.transaction("docs", "readwrite").objectStore("docs").delete(id); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); this.cache = this.cache.filter(d => d.id !== id); this._idx = null; },
    chunk(text, page){
      const out = []; let buf = "";
      for(const para of String(text).replace(/\r/g, "").split(/\n{2,}/)){
        const p = para.trim(); if(!p) continue;
        if(buf && (buf.length + p.length) > 900){ out.push({t: buf, p}); buf = buf.slice(-150) + "\n" + p; out[out.length - 1].p = page; }
        else buf = buf ? buf + "\n\n" + p : p;
        while(buf.length > 1400){ out.push({t: buf.slice(0, 1000), p: page}); buf = buf.slice(850); }
      }
      if(buf.trim()) out.push({t: buf, p: page});
      return out.map(c => ({t: c.t, p: page}));
    },
    async extract(file){
      const name = file.name, ext = (name.split(".").pop() || "").toLowerCase();
      if(ext === "pdf"){
        if(typeof pdfjsLib === "undefined") throw new Error("Библиотека чтения PDF не загрузилась (нужен интернет при первом запуске)");
        const pdf = await pdfjsLib.getDocument({data: await file.arrayBuffer()}).promise, chunks = [];
        for(let i = 1; i <= pdf.numPages; i++){
          const tc = await (await pdf.getPage(i)).getTextContent();
          chunks.push(...this.chunk(tc.items.map(x => x.str).join(" ").replace(/\s+/g, " "), i));
        }
        return chunks;
      }
      if(/^(docx?|pptx?|odp|key|png|jpe?g|gif|webp|zip)$/.test(ext)) throw new Error(`Формат .${ext} пока не поддерживается: подойдут PDF, TXT, MD, HTML, CSV, JSON и код`);
      let t = await file.text();
      if(/^(html?|xml)$/.test(ext)) t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ");
      if(t.indexOf("\u0000") !== -1) throw new Error("Это бинарный файл");
      return this.chunk(t, null);
    },
    async add(files){
      for(const f of files){
        try{
          const chunks = await this.extract(f);
          if(!chunks.length) throw new Error("не нашёл текста");
          const d = {id: uid(), name: f.name, at: Date.now(), chars: chunks.reduce((a, c) => a + c.t.length, 0), chunks};
          await this.put(d); this.cache.push(d); this._idx = null;
          const chat = State.currentChat(); if(chat){ chat.docIds = (chat.docIds || []).concat(d.id); chat.docsOn = true; State.save(); }
          toast(`Добавлено: ${f.name} (${chunks.length} фрагментов)`, "success", 2500);
        }catch(e){ toast(`${f.name}: ${e.message}`, "error", 5000); }
      }
      this.render();
    },
    contextFor(chat){
      const ids = chat.docIds || []; if(!chat.docsOn || !ids.length) return "";
      const key = ids.join(",") + "|" + this.cache.length;
      if(!this._idx || this._idx.key !== key){
        const chunks = []; for(const d of this.cache) if(ids.includes(d.id)) for(const c of d.chunks) chunks.push({doc: d.name, p: c.p, t: c.t});
        this._idx = {key, chunks, bm: chunks.length ? new BM25(chunks.map(c => c.t)) : null};
      }
      if(!this._idx.bm) return "";
      const users = chat.messages.filter(m => m.role === "user");
      let q = users.length ? String(users[users.length - 1].content || "") : "";
      if(q.length < 25 && users.length > 1) q = String(users[users.length - 2].content || "") + " " + q;
      const hits = this._idx.bm.search(q, 6).map(([i]) => this._idx.chunks[i]);
      this.last = {chatId: chat.id, q, hits};
      let out = "Источники — фрагменты документов пользователя. Отвечай, опираясь на них, и ссылайся на номера в квадратных скобках, например [1]. Если ответа в источниках нет, так и скажи, ничего не выдумывай.\n";
      if(!hits.length) return out + "(по этому запросу в источниках ничего подходящего не нашлось)";
      let total = 0;
      hits.forEach((h, i) => { const block = `\n[${i + 1}] ${h.doc}${h.p ? ", стр. " + h.p : ""}:\n${h.t}\n`; if(total + block.length < 7000){ out += block; total += block.length; } });
      return out;
    },
    open(){
      if(!this.el){
        const el = this.el = modal("nx-docs", `<div class="nx-head"><h3>Мои источники</h3><button class="nx-x" data-act="x">×</button></div>
          <div class="nx-sub">Загрузите документы, и ИИ будет отвечать по ним с номерами источников. Файлы остаются в вашем браузере.</div>
          <label class="nx-check"><input type="checkbox" id="nxd-on"> Использовать источники в этом чате</label>
          <div class="nx-row"><button class="btn btn-sm" data-act="add">Добавить файлы</button><input type="file" id="nxd-file" multiple hidden accept=".pdf,.txt,.md,.html,.htm,.csv,.json,.xml,.yaml,.yml,.js,.ts,.py,.java,.c,.cpp,.cs,.go,.rs,.php,.rb,.sql,.log"></div>
          <div class="nx-list" id="nxd-list"></div>
          <div class="nx-hint" id="nxd-last"></div>`, 640);
        el.addEventListener("click", async (e) => {
          const a = e.target.closest("[data-act]"); if(!a) return;
          if(a.dataset.act === "x") el.classList.add("hidden");
          else if(a.dataset.act === "add") $("#nxd-file", el).click();
          else if(a.dataset.act === "del"){ if(await ConfirmDialog.show("Удалить документ из источников?", {title: "Удаление", okLabel: "Удалить"})){ await this.del(a.dataset.id); this.render(); } }
        });
        $("#nxd-file", el).addEventListener("change", (e) => { const fs = [...e.target.files]; e.target.value = ""; this.add(fs); });
        $("#nxd-on", el).addEventListener("change", (e) => { const c = State.currentChat(); if(c){ c.docsOn = e.target.checked; State.save(); } });
        el.addEventListener("change", (e) => {
          const cb = e.target.closest("[data-use]"); if(!cb) return;
          const c = State.currentChat(); if(!c) return;
          const set = new Set(c.docIds || []); cb.checked ? set.add(cb.dataset.use) : set.delete(cb.dataset.use);
          c.docIds = [...set]; State.save();
        });
      }
      this.el.classList.remove("hidden"); this.render();
    },
    render(){
      if(!this.el) return;
      const c = State.currentChat() || {}, ids = new Set(c.docIds || []);
      $("#nxd-on", this.el).checked = !!c.docsOn;
      $("#nxd-list", this.el).innerHTML = this.cache.map(d => `<div class="nx-item"><label class="nx-name" style="cursor:pointer"><input type="checkbox" data-use="${d.id}" ${ids.has(d.id) ? "checked" : ""}> ${esc(d.name)}</label><span class="nx-size">${d.chunks.length} фрагм.</span><span class="nx-acts"><button data-act="del" data-id="${d.id}" title="Удалить">×</button></span></div>`).join("") || `<div class="nx-empty">Документов пока нет</div>`;
      const l = this.last && this.last.chatId === c.id ? this.last : null;
      $("#nxd-last", this.el).innerHTML = l && l.hits.length ? "Последний запрос использовал:<br>" + l.hits.map((h, i) => `[${i + 1}] ${esc(h.doc)}${h.p ? ", стр. " + h.p : ""}`).join("<br>") : "";
    },
  };

  /* ───────────── холст ───────────── */
  const Canvas = {
    el: null,
    get(chat){ return chat.canvas || (chat.canvas = {type: "html", title: "Холст", content: "", attach: true, auto: true, versions: []}); },
    set(chat, content, by){
      const cv = this.get(chat);
      if(cv.content && cv.content !== content){ cv.versions.push({at: Date.now(), content: cv.content, by: by || "вы"}); if(cv.versions.length > 30) cv.versions.shift(); }
      cv.content = content; State.save();
      if(this.el && !this.el.classList.contains("hidden") && State.currentChat() === chat) this.render();
    },
    contextFor(chat){
      const cv = chat.canvas;
      if(!cv || !cv.attach || !String(cv.content || "").trim()) return "";
      return `У пользователя открыт холст «${cv.title}» (тип: ${cv.type}). Его текущее содержимое:\n\`\`\`\n${cv.content.slice(0, 30000)}\n\`\`\`\nЕсли пользователь просит изменить или дополнить холст, верни ПОЛНУЮ новую версию одним блоком кода и кратко опиши, что поменял.`;
    },
    biggestBlock(text){
      let best = ""; for(const m of String(text || "").matchAll(/```[\w+-]*\n([\s\S]*?)```/g)) if(m[1].length > best.length) best = m[1];
      return best.replace(/\n$/, "");
    },
    capture(chat, fullText){
      const cv = chat.canvas; if(!cv || !cv.auto) return;
      const code = this.biggestBlock(fullText);
      if(code && code !== cv.content){ this.set(chat, code, "ИИ"); toast("Холст обновлён ответом ИИ", "info", 2000); }
    },
    open(){
      if(!this.el){
        const el = this.el = document.createElement("aside"); el.id = "nx-canvas"; el.className = "nx-canvas hidden";
        el.innerHTML = `
          <div class="nxcv-head"><input id="nxcv-title" class="nxcv-title" value="Холст"><select id="nxcv-type"><option value="html">HTML</option><option value="markdown">Markdown</option><option value="code">Код</option><option value="text">Текст</option></select><button class="nx-x" data-act="x">×</button></div>
          <textarea id="nxcv-text" spellcheck="false" placeholder="Здесь можно писать код, HTML или текст. ИИ видит холст и может его менять."></textarea>
          <div class="nxcv-prev hidden" id="nxcv-prev"></div>
          <div class="nxcv-opts"><label class="nx-check"><input type="checkbox" id="nxcv-attach"> ИИ видит холст</label><label class="nx-check"><input type="checkbox" id="nxcv-auto"> Принимать правки ИИ из ответа</label></div>
          <div class="nx-row"><button class="btn btn-sm" data-act="take">Взять из последнего ответа</button><button class="btn btn-sm" data-act="ask">Попросить ИИ изменить</button><button class="btn btn-sm" data-act="prev">Просмотр</button></div>
          <div class="nx-row"><select id="nxcv-ver" class="nxcv-ver"></select><button class="btn btn-sm" data-act="restore">Вернуть версию</button><span class="spacer" style="flex:1"></span><button class="btn btn-sm" data-act="copy">Копировать</button><button class="btn btn-sm" data-act="dl">Скачать</button></div>`;
        document.body.appendChild(el);
        el.addEventListener("click", (e) => {
          const a = e.target.closest("[data-act]"); if(!a) return;
          const chat = State.currentChat(); if(!chat) return; const cv = this.get(chat);
          const act = a.dataset.act;
          if(act === "x") this.close();
          else if(act === "take"){
            const last = [...chat.messages].reverse().find(m => m.role === "assistant" && this.biggestBlock(m.content));
            if(!last) return toast("В ответах ИИ нет блока кода", "error");
            this.set(chat, this.biggestBlock(last.content), "ИИ");
          }
          else if(act === "ask"){ const ta = $("#composer-textarea"); ta.value = "Измени холст: "; ta.dispatchEvent(new Event("input", {bubbles: true})); ta.focus(); cv.attach = true; State.save(); this.render(); if(window.innerWidth < 900) this.close(); }
          else if(act === "prev"){ $("#nxcv-prev", el).classList.toggle("hidden"); this.preview(); }
          else if(act === "restore"){ const i = +$("#nxcv-ver", el).value; if(cv.versions[i]) this.set(chat, cv.versions[i].content, "версия"); }
          else if(act === "copy"){ navigator.clipboard.writeText(cv.content).then(() => toast("Скопировано", "success", 1500)); }
          else if(act === "dl"){
            const ext = {html: "html", markdown: "md", code: "txt", text: "txt"}[cv.type];
            const url = URL.createObjectURL(new Blob([cv.content], {type: "text/plain"})), l = document.createElement("a");
            l.href = url; l.download = (cv.title || "canvas").replace(/[^\w.-]+/g, "_") + "." + ext; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 3000);
          }
        });
        $("#nxcv-text", el).addEventListener("input", (e) => { const c = State.currentChat(); if(!c) return; this.get(c).content = e.target.value; clearTimeout(this._t); this._t = setTimeout(() => { State.save(); this.preview(); }, 500); });
        $("#nxcv-title", el).addEventListener("change", (e) => { const c = State.currentChat(); if(c){ this.get(c).title = e.target.value; State.save(); } });
        $("#nxcv-type", el).addEventListener("change", (e) => { const c = State.currentChat(); if(c){ this.get(c).type = e.target.value; State.save(); this.preview(); } });
        $("#nxcv-attach", el).addEventListener("change", (e) => { const c = State.currentChat(); if(c){ this.get(c).attach = e.target.checked; State.save(); } });
        $("#nxcv-auto", el).addEventListener("change", (e) => { const c = State.currentChat(); if(c){ this.get(c).auto = e.target.checked; State.save(); } });
      }
      this.el.classList.remove("hidden"); document.body.classList.add("nx-canvas-open"); this.render();
    },
    close(){ this.el.classList.add("hidden"); document.body.classList.remove("nx-canvas-open"); },
    render(){
      const chat = State.currentChat(); if(!chat || !this.el) return;
      const cv = this.get(chat), el = this.el;
      const ta = $("#nxcv-text", el); if(document.activeElement !== ta) ta.value = cv.content;
      $("#nxcv-title", el).value = cv.title; $("#nxcv-type", el).value = cv.type;
      $("#nxcv-attach", el).checked = !!cv.attach; $("#nxcv-auto", el).checked = !!cv.auto;
      $("#nxcv-ver", el).innerHTML = cv.versions.map((v, i) => `<option value="${i}">${new Date(v.at).toLocaleTimeString()} · ${esc(v.by)}</option>`).reverse().join("") || `<option value="">версий пока нет</option>`;
      this.preview();
    },
    preview(){
      const chat = State.currentChat(); if(!chat || !this.el) return;
      const pv = $("#nxcv-prev", this.el); if(pv.classList.contains("hidden")) return;
      const cv = this.get(chat);
      if(cv.type === "html") pv.innerHTML = `<iframe sandbox="allow-scripts" srcdoc="${esc(cv.content)}"></iframe>`;
      else if(cv.type === "markdown" && typeof Markdown !== "undefined") pv.innerHTML = `<div class="msg-content">${Markdown.render(cv.content, "canvas")}</div>`;
      else pv.innerHTML = `<pre>${esc(cv.content)}</pre>`;
    },
    initBtn(){
      const anchor = $("#btn-perm-toggle"); if(!anchor || $("#btn-canvas")) return;
      const b = document.createElement("button"); b.id = "btn-canvas"; b.type = "button"; b.className = "btn btn-icon btn-ghost"; b.title = "Холст: редактировать код и тексты вместе с ИИ";
      b.innerHTML = ico("canvas"); anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => this.open());
    },
  };

  /* ───────────── лучший из нескольких (судья) ───────────── */
  const Judge = {
    el: null,
    open(){
      if(!this.el){
        const el = this.el = modal("nx-judge", `<div class="nx-head"><h3>Лучший из нескольких</h3><button class="nx-x" data-act="x">×</button></div>
          <div class="nx-sub">Вопрос уходит нескольким моделям сразу, а модель-судья выбирает лучший ответ.</div>
          <textarea id="nxj-prompt" rows="3" class="nxj-ta" placeholder="Ваш вопрос"></textarea>
          <div class="cs-grid"><label>Модель A<input id="nxj-m1" list="nxj-models"></label><label>Модель B<input id="nxj-m2" list="nxj-models"></label><label>Модель C (необязательно)<input id="nxj-m3" list="nxj-models"></label><label>Судья<input id="nxj-judge" list="nxj-models"></label></div>
          <datalist id="nxj-models"></datalist>
          <label class="nx-check"><input type="checkbox" id="nxj-hist" checked> Учитывать последние сообщения чата</label>
          <label class="nx-check"><input type="checkbox" id="nxj-merge"> Судья дополнительно собирает итоговый ответ из лучших частей</label>
          <div class="nx-row"><button class="btn btn-primary btn-sm" data-act="run">Запустить</button></div>
          <div id="nxj-out"></div>`, 780);
        el.addEventListener("click", (e) => {
          const a = e.target.closest("[data-act]"); if(!a) return;
          if(a.dataset.act === "x") el.classList.add("hidden");
          else if(a.dataset.act === "run") this.run();
          else if(a.dataset.act === "use") this.use(+a.dataset.i);
        });
      }
      const chat = State.currentChat(), ta = $("#composer-textarea");
      $("#nxj-models", this.el).innerHTML = modelOptions();
      if(!$("#nxj-prompt", this.el).value) $("#nxj-prompt", this.el).value = (ta && ta.value.trim()) || "";
      if(chat && !$("#nxj-m1", this.el).value){ $("#nxj-m1", this.el).value = chat.model || ""; $("#nxj-judge", this.el).value = chat.model || ""; }
      this.el.classList.remove("hidden");
    },
    async run(){
      const el = this.el, out = $("#nxj-out", el), prompt = $("#nxj-prompt", el).value.trim();
      const models = [...new Set(["nxj-m1", "nxj-m2", "nxj-m3"].map(i => $("#" + i, el).value.trim()).filter(Boolean))];
      if(!prompt) return toast("Напишите вопрос", "error");
      if(models.length < 2) return toast("Нужно минимум две разные модели", "error");
      const judge = $("#nxj-judge", el).value.trim() || models[0], chat = State.currentChat();
      const msgs = [];
      if($("#nxj-hist", el).checked && chat) for(const m of chat.messages.slice(-6)) if((m.role === "user" || m.role === "assistant") && m.content) msgs.push({role: m.role, content: String(m.content).slice(0, 4000)});
      msgs.push({role: "user", content: prompt});
      this.results = models.map(m => ({model: m, text: "", err: "", pending: true}));
      this.draw(null);
      await Promise.all(this.results.map(async (r) => { try{ r.text = await APIClient.oneShot(r.model, msgs, {maxTokens: 1800, temperature: 0.5}); }catch(e){ r.err = e.message || String(e); } r.pending = false; this.draw(null); }));
      const ok = this.results.filter(r => r.text);
      if(ok.length < 2){ this.draw({reason: "Ответили меньше двух моделей — судить нечего."}); return; }
      const L = "ABCDEFG";
      const jp = `Ты строгий беспристрастный судья. Вопрос пользователя:\n${prompt}\n\nНиже ответы разных моделей. Оцени точность, полезность и полноту. Верни ТОЛЬКО JSON без текста вокруг: {"best":"A","reason":"1–3 предложения","scores":{"A":8,"B":6}}\n\n` + ok.map((r, i) => `=== Ответ ${L[i]} ===\n${r.text.slice(0, 6000)}`).join("\n\n");
      let verdict = {};
      try{
        const raw = await APIClient.oneShot(judge, [{role: "user", content: jp}], {maxTokens: 500, temperature: 0});
        verdict = JSON.parse((raw.match(/\{[\s\S]*\}/) || ["{}"])[0]);
      }catch(e){ verdict = {reason: "Судья не смог вынести решение: " + (e.message || e)}; }
      const bi = L.indexOf(String(verdict.best || "").trim().toUpperCase()[0] || "?");
      verdict.winner = ok[bi] || null;
      if(verdict.winner) verdict.winner.win = true;
      if($("#nxj-merge", el).checked && ok.length){
        try{ verdict.merged = await APIClient.oneShot(judge, [{role: "user", content: `Вопрос: ${prompt}\n\nОбъедини лучшее из этих ответов в один итоговый ответ, без упоминания моделей и без повторов.\n\n` + ok.map((r, i) => `Ответ ${L[i]}:\n${r.text.slice(0, 6000)}`).join("\n\n")}], {maxTokens: 2000, temperature: 0.2}); }catch(e){}
      }
      this.verdict = verdict; this.prompt = prompt; this.draw(verdict);
    },
    draw(v){
      const out = $("#nxj-out", this.el);
      out.innerHTML = this.results.map((r, i) => `<div class="nxj-card ${r.win ? "win" : ""}"><div class="nxj-h"><b>${esc(r.model)}</b>${r.win ? `<span class="nxj-win">лучший</span>` : ""}<span class="spacer" style="flex:1"></span>${r.text ? `<button class="btn btn-sm" data-act="use" data-i="${i}">В чат</button>` : ""}</div>${r.pending ? `<div class="ag-wait">думает…</div>` : r.err ? `<div class="nxj-err">${esc(r.err)}</div>` : `<pre class="cpp-out">${esc(r.text)}</pre>`}</div>`).join("")
        + (v ? `<div class="nxj-card verdict"><b>Решение судьи</b><div>${esc(v.reason || "")}</div>${v.scores ? `<div class="nx-hint">Оценки: ${esc(JSON.stringify(v.scores))}</div>` : ""}${v.merged ? `<pre class="cpp-out">${esc(v.merged)}</pre><button class="btn btn-sm" data-act="use" data-i="-1">Итоговый ответ в чат</button>` : ""}</div>` : "");
    },
    use(i){
      const chat = State.currentChat(); if(!chat) return;
      const text = i === -1 ? this.verdict.merged : this.results[i].text, model = i === -1 ? "сводный ответ" : this.results[i].model;
      chat.messages.push({id: uid(), role: "user", content: this.prompt || $("#nxj-prompt", this.el).value, attachments: [], createdAt: Date.now()});
      chat.messages.push({id: uid(), role: "assistant", content: text, meta: `лучший из ${this.results.length} · ${model}`, createdAt: Date.now()});
      State.touchChat(chat); ChatUI.renderChat(chat); this.el.classList.add("hidden");
    },
    initBtn(){
      const anchor = $("#btn-perm-toggle"); if(!anchor || $("#btn-judge")) return;
      const b = document.createElement("button"); b.id = "btn-judge"; b.type = "button"; b.className = "btn btn-icon btn-ghost"; b.title = "Лучший из нескольких: модели отвечают, судья выбирает";
      b.innerHTML = ico("scale"); anchor.parentNode.insertBefore(b, anchor);
      b.addEventListener("click", () => this.open());
    },
  };

  /* ───────────── контекст: индикатор и сжатие истории ───────────── */
  let orCtx = lsGet("nova_or_ctx", {});
  const CTX_TABLE = [[/gemini/i, 1000000], [/gpt-4\.1/i, 1000000], [/gpt-5/i, 400000], [/claude/i, 200000], [/gpt-4o|o3|o4/i, 128000], [/llama-?3\.[123]|llama-?4/i, 128000], [/deepseek/i, 128000], [/mistral-large|mixtral|pixtral/i, 128000], [/qwen/i, 32000], [/^local:/i, 4096]];
  function ctxLimit(id){
    if(orCtx[id]) return {n: orCtx[id], exact: true};
    for(const [re, n] of CTX_TABLE) if(re.test(id)) return {n, exact: false};
    return {n: 32000, exact: false};
  }
  const fmtK = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
  const Ctx = {
    pill: null, backup: null, el: null,
    used(chat){ let t = 200 + Utils.approxTokens(chat.systemPrompt || ""); for(const m of chat.messages) if(typeof m.content === "string") t += Utils.approxTokens(m.content) + 4; return t; },
    paint(){
      if(!this.pill) return;
      const chat = State.currentChat();
      if(!chat || !chat.messages.length){ this.pill.style.display = "none"; return; }
      const lim = ctxLimit(chat.model || ""), u = this.used(chat), pct = Math.min(999, Math.round(u / lim.n * 100));
      this.pill.style.display = ""; this.pill.textContent = `${fmtK(u)} / ${lim.exact ? "" : "≈"}${fmtK(lim.n)}`;
      this.pill.className = "nx-cost nx-ctx" + (pct >= 90 ? " over" : pct >= 70 ? " warn" : "");
      this.pill.title = `Контекст: занято ≈${u} токенов из ${lim.exact ? "" : "≈"}${lim.n} (${pct}%). Клик — сжать историю.`;
    },
    open(){
      const chat = State.currentChat(); if(!chat) return;
      if(!this.el){
        const el = this.el = modal("nx-ctx", `<div class="nx-head"><h3>Контекст чата</h3><button class="nx-x" data-act="x">×</button></div><div id="nxx-body"></div>`, 480);
        el.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(!a) return; if(a.dataset.act === "x") el.classList.add("hidden"); else if(a.dataset.act === "go") this.compress(); else if(a.dataset.act === "undo") this.undo(); });
      }
      const lim = ctxLimit(chat.model || ""), u = this.used(chat), pct = Math.round(u / lim.n * 100);
      $("#nxx-body", this.el).innerHTML = `<div class="nx-bar"><div style="width:${Math.min(100, pct)}%"></div></div><p class="nx-sub">Занято ≈${u} токенов из ${lim.exact ? "" : "≈"}${lim.n} (${pct}%), сообщений: ${chat.messages.length}. Когда окно заполняется, модель теряет начало разговора.</p><p class="nx-sub">«Сжать» заменит старую часть истории кратким содержанием, последние 4 сообщения останутся как есть.</p><div class="nx-row"><button class="btn btn-primary btn-sm" data-act="go">Сжать историю</button>${this.backup && this.backup.chatId === chat.id ? `<button class="btn btn-sm" data-act="undo">Отменить сжатие</button>` : ""}</div>`;
      this.el.classList.remove("hidden");
    },
    async compress(){
      const chat = State.currentChat(); if(!chat) return;
      if(State.hasActiveGeneration()) return toast("Дождитесь окончания ответа", "error");
      const msgs = chat.messages, keep = 4;
      if(msgs.length <= keep + 1) return toast("История короткая — сжимать нечего", "info");
      const old = msgs.slice(0, msgs.length - keep), tail = msgs.slice(-keep);
      const text = old.map(m => `${m.role === "user" ? "Пользователь" : "Ассистент"}: ${String(m.content || "").slice(0, 3000)}`).join("\n\n").slice(-60000);
      $("#nxx-body", this.el).innerHTML = `<div class="nx-sub">Сжимаю… это один запрос к модели.</div>`;
      try{
        const sum = await APIClient.oneShot(chat.model, [{role: "system", content: "Сожми диалог в краткое содержание на языке диалога. Сохрани факты, решения, имена, числа, важный код и открытые вопросы. Без вступлений, до 400 слов."}, {role: "user", content: text}], {maxTokens: 1200, temperature: 0.2});
        this.backup = {chatId: chat.id, messages: msgs.slice()};
        chat.messages = [{id: uid(), role: "user", content: "Контекст предыдущей части разговора (сжат автоматически):\n\n" + sum.trim(), meta: "сжатая история", createdAt: Date.now()}, ...tail];
        State.touchChat(chat); ChatUI.renderChat(chat); this.paint(); this.el.classList.add("hidden");
        toast(`История сжата: было ${msgs.length} сообщений, стало ${chat.messages.length}`, "success", 3000);
      }catch(e){ toast("Не удалось сжать: " + (e.message || e), "error", 5000); this.open(); }
    },
    undo(){
      const chat = State.currentChat(); if(!chat || !this.backup || this.backup.chatId !== chat.id) return;
      chat.messages = this.backup.messages; this.backup = null; State.touchChat(chat); ChatUI.renderChat(chat); this.paint(); this.el.classList.add("hidden");
    },
    init(){
      const anchor = $("#btn-perm-toggle"); if(!anchor || $("#nx-ctx-pill")) return;
      const b = this.pill = document.createElement("button"); b.id = "nx-ctx-pill"; b.type = "button"; b.style.display = "none";
      anchor.parentNode.insertBefore(b, anchor); b.addEventListener("click", () => this.open());
      setInterval(() => { try{ this.paint(); }catch(e){} }, 1500);
      // длина окна из списка OpenRouter
      if(window.NovaX && NovaX.rememberOrPricing){
        const orig = NovaX.rememberOrPricing;
        NovaX.rememberOrPricing = function(models){ try{ const o = {}; for(const m of models || []) if(m.context_length) o[m.id] = m.context_length; orCtx = o; lsSet("nova_or_ctx", o); }catch(e){} return orig.apply(this, arguments); };
      }
    },
  };

  /* ───────────── ветки ответов ───────────── */
  const SNAP = ["content", "meta", "reasoning", "toolSearches", "taskPlan"];
  const snap = (m) => { const s = {}; for(const k of SNAP) if(m[k] !== undefined) s[k] = JSON.parse(JSON.stringify(m[k])); return s; };
  const Branches = {
    pending: null,
    install(){
      const orig = App.regenerateFrom;
      App.regenerateFrom = function(chat, msg){
        try{
          const idx = chat.messages.findIndex(m => m.id === msg.id);
          if(idx !== -1 && String(msg.content || "").trim()){
            const versions = (msg.versions && msg.versions.length ? msg.versions.slice() : [snap(msg)]);
            if(msg.versions) versions[msg.vIdx == null ? versions.length - 1 : msg.vIdx] = snap(msg);
            Branches.pending = {chatId: chat.id, idx, versions};
          }
        }catch(e){}
        return orig.apply(this, arguments);
      };
      setInterval(() => this.scan(), 700);
      const root = document.getElementById("chat-inner");
      if(root) new MutationObserver(() => this.decorate()).observe(root, {childList: true, subtree: true});
      this.decorate();
    },
    scan(){
      const p = this.pending; if(!p) return;
      const chat = State.getChat(p.chatId); if(!chat) { this.pending = null; return; }
      const m = chat.messages[p.idx];
      if(!m || m.role !== "assistant" || m.streaming || !String(m.content || "").trim()) return;
      m.versions = [...p.versions, snap(m)]; m.vIdx = m.versions.length - 1;
      this.pending = null; State.save(); this.decorate();
    },
    go(chat, msg, i){
      if(!msg.versions || !msg.versions[i]) return;
      msg.versions[msg.vIdx == null ? msg.versions.length - 1 : msg.vIdx] = snap(msg);
      for(const k of SNAP) delete msg[k];
      Object.assign(msg, JSON.parse(JSON.stringify(msg.versions[i]))); msg.vIdx = i;
      State.save(); ChatUI.renderChat(chat);
    },
    decorate(){
      const chat = State.currentChat(); if(!chat) return;
      for(const msg of chat.messages){
        if(!msg.versions || msg.versions.length < 2) continue;
        const node = document.querySelector(`.msg[data-id="${msg.id}"] .msg-role`); if(!node) continue;
        let box = node.querySelector(".nx-var");
        if(!box){ box = document.createElement("span"); box.className = "nx-var"; const tb = node.querySelector(".msg-toolbar"); node.insertBefore(box, tb || null);
          box.addEventListener("click", (e) => { const b = e.target.closest("[data-d]"); if(!b) return; e.stopPropagation(); const i = (msg.vIdx == null ? msg.versions.length - 1 : msg.vIdx) + (+b.dataset.d); if(i >= 0 && i < msg.versions.length) this.go(chat, msg, i); }); }
        const i = msg.vIdx == null ? msg.versions.length - 1 : msg.vIdx;
        box.innerHTML = `<button data-d="-1" ${i === 0 ? "disabled" : ""}>‹</button><span>${i + 1}/${msg.versions.length}</span><button data-d="1" ${i === msg.versions.length - 1 ? "disabled" : ""}>›</button>`;
      }
    },
  };

  /* ───────────── приватный чат ───────────── */
  const Private = {
    install(){
      const orig = State.save;
      State.save = function(){
        if(this.chats.some(c => c.private)){
          const all = this.chats; this.chats = all.filter(c => !c.private);
          try{ return orig.apply(this, arguments); }finally{ this.chats = all; }
        }
        return orig.apply(this, arguments);
      };
      // приватные чаты не переживают перезагрузку и не должны «воскресать» после закрытия
      const bar = $("#mode-switch"); if(!bar || $('.mode-pill[data-mode="private"]')) return;
      const pill = document.createElement("div"); pill.className = "mode-pill nx-codepp"; pill.dataset.mode = "private"; pill.textContent = "Приватный";
      pill.title = "Новый чат, который не сохраняется: после перезагрузки или закрытия он исчезнет";
      bar.appendChild(pill);
      pill.addEventListener("click", (e) => {
        e.stopPropagation(); e.preventDefault();
        App.newChat(); const c = State.currentChat(); if(!c) return;
        c.private = true; c.title = "Приватный чат"; try{ SidebarUI.render(); }catch(err){}
        toast("Приватный чат: история не сохраняется и пропадёт при перезагрузке", "info", 4500);
      }, true);
      setInterval(() => document.querySelectorAll(".chat-item").forEach(el => { const c = State.getChat(el.dataset.id); el.classList.toggle("nx-priv", !!(c && c.private)); }), 1000);
    },
  };

  /* ───────────── PIN-блокировка ───────────── */
  const b64 = (u8) => btoa(String.fromCharCode(...u8));
  const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const Pin = {
    KEY: "nova_pin", hiddenAt: 0, fails: 0, until: 0, el: null,
    async hash(pin, salt){
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
      return b64(new Uint8Array(await crypto.subtle.deriveBits({name: "PBKDF2", salt, iterations: 120000, hash: "SHA-256"}, key, 256)));
    },
    enabled(){ return !!localStorage.getItem(this.KEY); },
    async set(pin){ const salt = crypto.getRandomValues(new Uint8Array(16)); localStorage.setItem(this.KEY, JSON.stringify({salt: b64(salt), hash: await this.hash(pin, salt)})); },
    async check(pin){ const d = lsGet(this.KEY, null); return !!d && (await this.hash(pin, unb64(d.salt))) === d.hash; },
    clear(){ localStorage.removeItem(this.KEY); document.documentElement.classList.remove("nx-locked"); },
    lockAfter(){ const v = State.settings.pinLockAfterMin; return v == null ? 1 : Number(v); },
    lock(){
      if(!this.enabled()) return;
      document.documentElement.classList.add("nx-locked");
      if(!this.el){
        const el = this.el = document.createElement("div"); el.id = "nx-lock";
        el.innerHTML = `<div class="nxl-box"><div class="nxl-ico">${ico("lock", 30)}</div><div class="nxl-t">NOVA заблокирована</div><input id="nxl-in" type="password" inputmode="numeric" autocomplete="off" placeholder="PIN"><div class="nxl-err" id="nxl-err"></div><button class="btn btn-primary" id="nxl-go">Открыть</button></div>`;
        document.body.appendChild(el);
        const go = async () => {
          const err = $("#nxl-err", el);
          if(Date.now() < this.until){ err.textContent = `Подождите ${Math.ceil((this.until - Date.now()) / 1000)} с`; return; }
          const v = $("#nxl-in", el).value;
          if(await this.check(v)){ this.fails = 0; $("#nxl-in", el).value = ""; err.textContent = ""; document.documentElement.classList.remove("nx-locked"); el.style.display = "none"; }
          else{ this.fails++; $("#nxl-in", el).value = ""; err.textContent = "Неверный PIN"; if(this.fails >= 5){ this.until = Date.now() + 30000; this.fails = 0; err.textContent = "Слишком много попыток: 30 с паузы"; } }
        };
        $("#nxl-go", el).addEventListener("click", go);
        $("#nxl-in", el).addEventListener("keydown", (e) => { if(e.key === "Enter") go(); });
      }
      this.el.style.display = ""; setTimeout(() => { const i = $("#nxl-in", this.el); if(i) i.focus(); }, 80);
    },
    init(){
      if(this.enabled()) this.lock();
      document.addEventListener("visibilitychange", () => {
        if(document.hidden){ this.hiddenAt = Date.now(); return; }
        if(this.enabled() && this.hiddenAt && Date.now() - this.hiddenAt >= this.lockAfter() * 60000) this.lock();
      });
      const pane = $("#pane-system"); if(!pane || $("#nx-pin-field")) return;
      const f = document.createElement("div"); f.className = "field"; f.id = "nx-pin-field";
      f.innerHTML = `<label>Блокировка PIN-кодом</label><div class="nx-row"><button class="btn btn-sm" data-act="set"></button><button class="btn btn-sm" data-act="off">Убрать PIN</button><button class="btn btn-sm" data-act="now">Заблокировать сейчас</button></div>
        <label style="margin-top:8px;display:block">Блокировать после сворачивания через</label><select id="nx-pin-after"><option value="0">сразу</option><option value="1">1 минуту</option><option value="5">5 минут</option><option value="15">15 минут</option></select>
        <div class="field-hint">Это защита от случайного взгляда на экран. Сами чаты в браузере не шифруются, поэтому от человека с доступом к файлам браузера PIN не спасёт. Если забудете PIN, придётся очистить данные сайта (чаты пропадут, сделайте экспорт).</div>`;
      pane.appendChild(f);
      const refresh = () => { $('[data-act="set"]', f).textContent = this.enabled() ? "Сменить PIN" : "Установить PIN"; $('[data-act="off"]', f).style.display = $('[data-act="now"]', f).style.display = this.enabled() ? "" : "none"; };
      $("#nx-pin-after", f).value = String(this.lockAfter());
      $("#nx-pin-after", f).addEventListener("change", (e) => { State.settings.pinLockAfterMin = Number(e.target.value); saveSettings(); });
      f.addEventListener("click", async (e) => {
        const a = e.target.closest("[data-act]"); if(!a) return;
        if(a.dataset.act === "set"){
          const p1 = prompt("Новый PIN (4–12 цифр или символов):"); if(p1 == null) return;
          if(p1.length < 4 || p1.length > 12) return toast("PIN должен быть от 4 до 12 символов", "error");
          if(prompt("Повторите PIN:") !== p1) return toast("PIN не совпал", "error");
          await this.set(p1); refresh(); toast("PIN установлен", "success");
        }else if(a.dataset.act === "off"){
          const p = prompt("Введите текущий PIN, чтобы убрать его:"); if(p == null) return;
          if(await this.check(p)){ this.clear(); refresh(); toast("PIN убран", "success"); } else toast("Неверный PIN", "error");
        }else if(a.dataset.act === "now") this.lock();
      });
      refresh();
    },
  };

  /* ───────────── подключение ───────────── */
  function installPromptInjection(){
    const orig = APIClient.streamChat;
    APIClient.streamChat = function(chat, handlers, ext, extra){
      if(ext || !chat || chat.__oneShot || !handlers) return orig.apply(this, arguments);
      let add = "";
      try{ add = [Docs.contextFor(chat), Canvas.contextFor(chat)].filter(Boolean).join("\n\n"); }catch(e){ console.error(e); }
      const real = (State.getChat && State.getChat(chat.id)) || chat;
      const eff = add ? Object.assign({}, chat, {systemPrompt: ((chat.systemPrompt || "") + "\n\n" + add).trim(), __ctxInjected: true}) : chat;
      const h2 = Object.assign({}, handlers, {
        onDone(...a){ try{ Canvas.capture(real, a[0]); }catch(e){} return handlers.onDone && handlers.onDone.apply(this, a); },
      });
      return orig.call(this, eff, h2, ext, extra);
    };
  }
  function initDocsBtn(){
    const anchor = $("#btn-perm-toggle"); if(!anchor || $("#btn-docs")) return;
    const b = document.createElement("button"); b.id = "btn-docs"; b.type = "button"; b.className = "btn btn-icon btn-ghost"; b.title = "Мои источники: документы, по которым отвечает ИИ";
    b.innerHTML = ico("doc"); anchor.parentNode.insertBefore(b, anchor); b.addEventListener("click", () => Docs.open());
  }

  window.NovaX2 = {BM25, tokens, stem, snippet, Docs, Canvas, Judge, Ctx, Branches, Private, Pin, ChatSearch, ctxLimit, snap};
  ready(() => {
    Pin.init();
    installPromptInjection();
    ChatSearch.install();
    Docs.load();
    initDocsBtn(); Canvas.initBtn(); Judge.initBtn(); Ctx.init();
    Branches.install(); Private.install();
  });
})();
