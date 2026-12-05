/* NOVA Джарвис — голосовой ассистент: слушает, думает с инструментами, отвечает вслух.
 * Использует тот же движок, что и обычные чаты и агенты (модели, инструменты, права, журнал правок).
 * Реальные возможности зависят от того, что подключено: Alpine (терминал), py.py на устройстве (файлы системы,
 * управление ПК), Termux:API (телефон), браузерные API (уведомления, буфер обмена, геопозиция). */
(function(){
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const uid = () => (window.Utils && Utils.uid) ? Utils.uid() : Math.random().toString(36).slice(2, 10);
  const toast = (m, t, ms) => { try{ Toast.show(m, t || "info", ms || 3000); }catch(e){} };
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const svg = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const MIC = '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/>';

  const JARVIS_PROMPT = `Ты — Джарвис, голосовой помощник пользователя. Твои ответы зачитываются вслух.
Правила:
• Отвечай коротко и естественно, 1–3 предложения, как в разговоре. Без списков, markdown, ссылок и эмодзи.
• Если задачу можно решить инструментами (терминал, файлы, интернет, телефон, управление компьютером), делай это сам, а потом коротко скажи результат.
• Для управления компьютером используй computer_control и take_screenshot, для файлов устройства — system_read и system_write, для телефона — phone_info и phone_do, для кода и команд — terminal_exec.
• Опасные действия (удаление, перезапись файлов, SMS, звонки) выполняй только по прямой просьбе; система сама спросит подтверждение.
• Если нужного доступа нет (py.py на устройстве, Termux, Alpine), одной фразой скажи, что включить.
• Никогда не выдумывай результат инструмента. Если не получилось — так и скажи.
• Отвечай на языке пользователя.`;

  /* ───── чистые помощники (проверяются тестами) ───── */
  const WAKE = /(?:^|[\s,])(?:д?жарвис|джарвис|jarvis|ярвис)(?=$|[\s,.!?:;-])[\s,.!?:;-]*/i;
  function parseWake(text){
    const t = String(text || "").trim(), m = WAKE.exec(t);
    if(!m || m.index > 14) return {woke: false, command: t};
    return {woke: true, command: (t.slice(0, m.index) + " " + t.slice(m.index + m[0].length)).trim().replace(/^(эй|ну|привет|ок|окей)[\s,]+/i, "")};
  }
  function speakable(md){
    return String(md || "")
      .replace(/```[\s\S]*?```/g, " (код показан на экране) ")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ссылка ")
      .replace(/[*_#>~|]+/g, " ")
      .replace(/^\s*[-•]\s+/gm, "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
      .replace(/\s+/g, " ").trim();
  }
  function splitSentences(text, max){
    max = max || 220; const out = [];
    for(const part of String(text).match(/[^.!?…]+[.!?…]*\s*/g) || [String(text)]){
      let p = part.trim(); if(!p) continue;
      while(p.length > max){ let cut = p.lastIndexOf(" ", max); if(cut < 40) cut = max; out.push(p.slice(0, cut).trim()); p = p.slice(cut).trim(); }
      if(p) out.push(p);
    }
    return out;
  }

  const J = {
    el: null, isOpen: false, busy: false, speaking: false, listening: false, rec: null, awaitUntil: 0, prevId: null,
    cfg(){ const s = State.settings.jarvis || (State.settings.jarvis = {}); if(s.speak == null) s.speak = true; if(!s.perm) s.perm = "confirm"; return s; },
    save(){ try{ State.saveSettings(); }catch(e){} },
    SR: window.SpeechRecognition || window.webkitSpeechRecognition,

    build(){
      const el = this.el = document.createElement("div");
      el.id = "nx-jarvis"; el.className = "nxj hidden";
      el.innerHTML = `
        <header class="nxj-top"><div><div class="nxj-title">Джарвис</div><div class="nxj-sub" id="nxj-status">Готов</div></div>
          <div class="nxj-top-r"><button class="btn btn-sm" data-act="settings">Настройки</button><button class="nx-x" data-act="close" aria-label="Закрыть">×</button></div></header>
        <div class="nxj-caps" id="nxj-caps"></div>
        <div class="nxj-set hidden" id="nxj-set">
          <label class="nx-check"><input type="checkbox" id="nxj-speak"> Озвучивать ответы</label>
          <label class="nx-check"><input type="checkbox" id="nxj-always"> Слушать постоянно и реагировать на слово «Джарвис» <span>(микрофон остаётся включённым, пока открыт этот экран)</span></label>
          <label class="nxj-f">Права действий<select id="nxj-perm"><option value="read">Только чтение</option><option value="confirm">С подтверждением (рекомендуется)</option><option value="full">Без вопросов (опасно)</option></select></label>
          <label class="nxj-f">Модель <small>пусто — модель текущего чата</small><input id="nxj-model" list="nxj-models" placeholder="например, openai:gpt-5-mini"></label>
          <datalist id="nxj-models"></datalist>
        </div>
        <main class="nxj-main">
          <button class="nxj-orb idle" id="nxj-orb" data-act="mic" aria-label="Говорить">${svg(MIC, 38)}</button>
          <div class="nxj-hint" id="nxj-hint"></div>
          <div class="nxj-heard" id="nxj-heard"></div>
          <div class="nxj-reply" id="nxj-reply"></div>
          <ol class="nxj-steps" id="nxj-steps"></ol>
        </main>
        <div class="nxj-chips" id="nxj-chips"></div>
        <footer class="nxj-foot"><input id="nxj-input" placeholder="Или напишите команду…" autocomplete="off"><button class="btn btn-primary btn-sm" data-act="send">Отправить</button><button class="btn btn-sm" data-act="stop">Стоп</button></footer>`;
      document.body.appendChild(el);
      const chips = ["Какой заряд батареи?", "Сделай скриншот и скажи, что на экране", "Покажи файлы в папке с документами", "Напомни через 10 минут выпить воды", "Открой YouTube"];
      $("#nxj-chips", el).innerHTML = chips.map(c => `<button type="button" class="nxj-chip" data-act="chip" data-t="${esc(c)}">${esc(c)}</button>`).join("");
      el.addEventListener("click", (e) => { const a = e.target.closest("[data-act]"); if(a) this.act(a.dataset.act, a); });
      $("#nxj-input", el).addEventListener("keydown", (e) => { if(e.key === "Enter"){ e.preventDefault(); this.act("send"); } });
      const c = this.cfg();
      $("#nxj-speak", el).checked = c.speak; $("#nxj-always", el).checked = !!c.always; $("#nxj-perm", el).value = c.perm; $("#nxj-model", el).value = c.model || "";
      $("#nxj-speak", el).addEventListener("change", (e) => { c.speak = e.target.checked; if(!c.speak) speechSynthesis.cancel(); this.save(); });
      $("#nxj-always", el).addEventListener("change", (e) => { c.always = e.target.checked; this.save(); if(c.always){ this.startListening(); } else this.stopListening(); this.hint(); });
      $("#nxj-perm", el).addEventListener("change", (e) => { c.perm = e.target.value; this.save(); });
      $("#nxj-model", el).addEventListener("change", (e) => { c.model = e.target.value.trim(); this.save(); });
    },
    hint(){
      const h = $("#nxj-hint", this.el), c = this.cfg();
      h.textContent = !this.SR ? "Этот браузер не умеет распознавать речь — пишите команды в поле ниже (лучше всего голос работает в Chrome и на Android)."
        : c.always ? "Скажите «Джарвис, …». Микрофон слушает." : "Нажмите на круг и говорите.";
    },
    async caps(){
      const box = $("#nxj-caps", this.el);
      let c = {}; try{ c = (window.NovaX && NovaX.hostCaps) ? await NovaX.hostCaps() : {}; }catch(e){}
      const vm = State.settings.pyServerMode === "vm", alp = !!(window.NovaVM && NovaVM.installedInfo());
      const items = [
        ["Интернет и поиск", true],
        ["Терминал (Alpine)", vm && alp],
        ["Управление ПК", !!(c.computer_control && State.settings.pyServerComputerControlEnabled)],
        ["Файлы системы", !!c.system_fs],
        ["Телефон (Termux)", !!c.termux],
        ["Уведомления и буфер", true],
      ];
      box.innerHTML = items.map(([n, ok]) => `<span class="nxj-cap ${ok ? "on" : ""}">${esc(n)}</span>`).join("");
    },
    open(){
      if(!this.el) this.build();
      if(!State.settings.jarvisToolsEnabled){ /* инструменты Джарвиса в обычных чатах не нужны — у его чата они включены сами */ }
      this.isOpen = true; this.el.classList.remove("hidden"); document.body.classList.add("cpp-open");
      $("#nxj-models", this.el).innerHTML = (ModelSelect.buildAllSelectableModels().all || []).slice(0, 800).map(m => `<option value="${esc(m.id)}">${esc(m.name || m.id)}</option>`).join("");
      this.hint(); this.caps();
      if(this.cfg().always) this.startListening();
    },
    close(){
      this.isOpen = false; this.stopListening(); try{ speechSynthesis.cancel(); }catch(e){}
      this.el.classList.add("hidden"); document.body.classList.remove("cpp-open");
      if(this.prevId && this.prevId !== State.currentChatId && State.getChat(this.prevId)){ try{ App.switchChat(this.prevId); }catch(e){} }
      this.prevId = null;
    },
    setState(s, text){
      const orb = $("#nxj-orb", this.el); orb.className = "nxj-orb " + s;
      $("#nxj-status", this.el).textContent = text || ({idle: "Готов", listening: "Слушаю…", thinking: "Думаю…", speaking: "Говорю…"}[s] || "");
    },
    act(a, node){
      if(a === "close") return this.close();
      if(a === "settings") return $("#nxj-set", this.el).classList.toggle("hidden");
      if(a === "mic") return this.toggleMic();
      if(a === "chip") return this.ask(node.dataset.t);
      if(a === "stop"){ try{ APIClient.abort(); }catch(e){} speechSynthesis.cancel(); this.stopListening(); this.setState("idle"); return; }
      if(a === "send"){ const i = $("#nxj-input", this.el), v = i.value.trim(); if(v){ i.value = ""; this.ask(v); } }
    },

    /* ───── голос ───── */
    toggleMic(){
      if(this.speaking){ speechSynthesis.cancel(); this.speaking = false; }
      if(this.listening) return this.stopListening();
      if(!this.SR) return toast("Распознавание речи недоступно в этом браузере. Напишите команду в поле ниже.", "error", 5000);
      this.startListening();
    },
    startListening(){
      if(!this.SR || this.listening || this.busy || this.speaking || !this.isOpen) return;
      const r = this.rec = new this.SR(); r.lang = "ru-RU"; r.interimResults = true; r.continuous = false;
      let finalText = "";
      r.onstart = () => { this.listening = true; this.setState("listening"); };
      r.onresult = (e) => {
        let interim = "";
        for(let i = e.resultIndex; i < e.results.length; i++){ const t = e.results[i][0].transcript; if(e.results[i].isFinal) finalText += t; else interim += t; }
        $("#nxj-heard", this.el).textContent = (finalText + " " + interim).trim();
      };
      r.onerror = (e) => { if(e.error === "not-allowed" || e.error === "service-not-allowed"){ toast("Нет доступа к микрофону. Разрешите его для этого сайта.", "error", 5000); this.cfg().always = false; $("#nxj-always", this.el).checked = false; } };
      r.onend = () => {
        this.listening = false;
        const text = finalText.trim();
        if(text) this.onHeard(text);
        else if(this.cfg().always && this.isOpen && !this.busy && !this.speaking) setTimeout(() => this.startListening(), 350);
        else if(!this.busy && !this.speaking) this.setState("idle");
      };
      try{ r.start(); }catch(e){}
    },
    stopListening(){ try{ this.rec && this.rec.abort(); }catch(e){} this.listening = false; },
    onHeard(text){
      const always = this.cfg().always, w = parseWake(text);
      if(always){
        if(w.woke && w.command) return this.ask(w.command);
        if(w.woke){ this.awaitUntil = Date.now() + 8000; return this.speak("Слушаю.").then(() => this.startListening()); }
        if(Date.now() < this.awaitUntil) return this.ask(text);
        $("#nxj-heard", this.el).textContent = "…" + text + " (жду слово «Джарвис»)";
        return setTimeout(() => this.startListening(), 200);
      }
      this.ask(w.woke && w.command ? w.command : text);
    },
    speak(text){
      return new Promise((resolve) => {
        const c = this.cfg(); if(!c.speak || !window.speechSynthesis){ resolve(); return; }
        const parts = splitSentences(speakable(text)); if(!parts.length){ resolve(); return; }
        speechSynthesis.cancel(); this.speaking = true; this.setState("speaking");
        const voices = speechSynthesis.getVoices(), v = voices.find(x => /^ru/i.test(x.lang));
        parts.forEach((p, i) => {
          const u = new SpeechSynthesisUtterance(p); u.lang = "ru-RU"; u.rate = 1.05; if(v) u.voice = v;
          if(i === parts.length - 1){ u.onend = u.onerror = () => { this.speaking = false; resolve(); }; }
          speechSynthesis.speak(u);
        });
      });
    },

    /* ───── связь с движком чатов ───── */
    ensureChat(){
      let chat = State.chats.find(c => c.jarvis);
      const prev = State.currentChat(), c = this.cfg();
      if(!chat){
        const keep = State.currentChatId; chat = State.createChat(); State.currentChatId = keep;
        chat.title = "Джарвис"; chat.jarvis = true;
      }
      const ids = new Set((ModelSelect.buildAllSelectableModels().all || []).map(m => m.id));
      chat.model = c.model && ids.has(c.model) ? c.model : (prev && !prev.jarvis && prev.model) || chat.model || MODELS[0].id;
      chat.systemPrompt = JARVIS_PROMPT; chat.permMode = c.perm; chat.webSearchEnabled = true;
      chat.messages = chat.messages.slice(-24);                // разговор не растёт бесконечно
      return chat;
    },
    async ask(text){
      if(this.busy) return;
      if(State.hasActiveGeneration()){ toast("Сначала дождитесь окончания другого ответа", "error", 3500); return; }
      this.busy = true; this.stopListening();
      $("#nxj-heard", this.el).textContent = text; $("#nxj-reply", this.el).textContent = ""; $("#nxj-steps", this.el).innerHTML = "";
      this.setState("thinking");
      let chat;
      try{
        chat = this.ensureChat();
        chat.agentRun = {agentId: "jarvis", agentName: "Джарвис", goal: text, status: "running", steps: [], result: "", startedAt: Date.now(), maxSteps: 15};
        chat.messages.push({id: uid(), role: "user", content: text, attachments: []});
        State.save();
        if(State.currentChatId !== chat.id){ this.prevId = State.currentChatId; App.switchChat(chat.id); await sleep(150); }
        App.sendToModel(chat);
        await this.wait(chat);
      }catch(e){ toast("Джарвис: " + (e.message || e), "error", 5000); }
      const r = chat && chat.agentRun, last = chat && chat.messages[chat.messages.length - 1];
      let answer = (r && (r.result || r.error)) || (last && last.role === "assistant" ? last.content : "") || "";
      if(r && r.status === "error") answer = "Не получилось: " + (r.error || "ошибка запроса");
      if(r && r.status === "stopped" && !answer) answer = "Остановлено.";
      $("#nxj-reply", this.el).textContent = speakable(answer) || "Готово.";
      this.busy = false; this.setState("idle");
      await this.speak(answer);
      this.setState("idle");
      if(this.isOpen && this.cfg().always) this.startListening();
    },
    async wait(chat){
      const started = Date.now(); let quiet = 0;
      for(;;){
        await sleep(400);
        const r = chat.agentRun || {};
        const steps = $("#nxj-steps", this.el);
        steps.innerHTML = (r.steps || []).slice(-6).map(s => `<li><b>${esc(s.tool)}</b> <code>${esc((s.summary || "").slice(0, 90))}</code></li>`).join("");
        const live = chat.messages[chat.messages.length - 1];
        if(live && live.role === "assistant" && live.content && r.status === "running") $("#nxj-reply", this.el).textContent = speakable(live.content).slice(-300);
        if(r.status && r.status !== "running") return;
        if(!State.hasActiveGeneration()){ quiet++; if(quiet >= 5) return; } else quiet = 0;
        if(Date.now() - started > 240000){ try{ APIClient.abort(); }catch(e){} return; }
      }
    },

    initPill(){
      let tries = 0;
      const t = setInterval(() => {
        tries++;
        const box = $(".nx-quick");
        if(!box && tries < 100) return;
        clearInterval(t);
        if($('.mode-pill[data-mode="jarvis"]')) return;
        const pill = document.createElement("div");
        pill.className = "mode-pill nx-codepp"; pill.dataset.mode = "jarvis"; pill.title = "Джарвис";
        pill.innerHTML = svg(MIC, 14) + `<span class="nx-lbl">Джарвис</span>`;
        (box || $(".mode-switch") || document.body).insertBefore(pill, (box || $(".mode-switch")) ? (box || $(".mode-switch")).firstChild : null);
        pill.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); this.open(); }, true);
        try{ window.NovaUI && NovaUI.placeQuick(); }catch(e){}
      }, 150);
    },
  };

  window.NovaJarvis = {open: () => J.open(), parseWake, speakable, splitSentences, JARVIS_PROMPT, J};
  let n = 0;
  const wait = setInterval(() => {
    n++;
    let ok = false; try{ ok = typeof State !== "undefined" && State.settings && typeof App !== "undefined" && typeof ModelSelect !== "undefined" && typeof APIClient !== "undefined"; }catch(e){}
    if(ok){ clearInterval(wait); if(!window.NOVA_FEATURES || window.NOVA_FEATURES.jarvis) J.initPill(); } else if(n > 300) clearInterval(wait);
  }, 100);
})();
