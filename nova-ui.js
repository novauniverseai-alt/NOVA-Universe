/* NOVA UI — сборка интерфейса: меню «Инструменты» в поле ввода, быстрые режимы в шапке, стартовые подсказки. */
(function(){
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const ICON = {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
    agent: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    priv: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
  };
  const svg = (d, s) => `<svg width="${s || 16}" height="${s || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

  // меню «Инструменты»: редкие кнопки переезжают в одно всплывающее меню (их обработчики сохраняются)
  const TOOLS = [
    ["btn-sys-prompt", "Системный промпт"], ["btn-docs", "Мои источники"], ["btn-canvas", "Холст"], ["btn-judge", "Лучший из нескольких"],
    ["btn-voice-mode", "Голосовой разговор"], ["btn-project-upload", "Проект для NOVA Code"], ["btn-device-files", "Файлы устройства"], ["btn-terminal", "Терминал"],
  ];
  function buildToolsMenu(){
    const tb = $("#composer .composer-toolbar"), comp = $("#composer");
    if(!tb || !comp || $("#nx-tools-btn")) return;
    const btn = document.createElement("button");
    btn.id = "nx-tools-btn"; btn.type = "button"; btn.className = "btn btn-icon btn-ghost"; btn.title = "Инструменты";
    btn.innerHTML = svg(ICON.grid);
    const anchor = $("#btn-web-search-toggle") ? $("#btn-web-search-toggle").nextSibling : tb.firstChild;
    tb.insertBefore(btn, anchor);
    const menu = document.createElement("div"); menu.id = "nx-tools-menu"; menu.innerHTML = `<div class="nx-mi-title">Инструменты</div>`;
    comp.appendChild(menu);
    let moved = 0;
    for(const [id, label] of TOOLS){
      const el = document.getElementById(id); if(!el) continue;
      el.classList.add("nx-menu-item"); el.removeAttribute("title");
      if(!el.querySelector(".nx-mi-label")){ const s = document.createElement("span"); s.className = "nx-mi-label"; s.textContent = label; el.appendChild(s); }
      menu.appendChild(el); moved++;
    }
    const close = () => menu.classList.remove("open");
    btn.addEventListener("click", (e) => { e.stopPropagation(); menu.classList.toggle("open"); });
    menu.addEventListener("click", () => setTimeout(close, 0));
    document.addEventListener("click", (e) => { if(!menu.contains(e.target) && e.target !== btn) close(); });
    document.addEventListener("keydown", (e) => { if(e.key === "Escape") close(); });
    return moved;
  }

  // быстрые режимы (Code++, Агенты, Приватный) — справа в шапке
  function buildQuick(){
    const top = $("#topbar"), sw = $(".mode-switch");
    if(!top || !sw || $(".nx-quick")) return false;
    const pills = ["codepp", "agents", "private"].map(m => sw.querySelector(`.mode-pill[data-mode="${m}"]`)).filter(Boolean);
    if(!pills.length) return false;
    const box = document.createElement("div"); box.className = "nx-quick";
    const icons = {codepp: ICON.code, agents: ICON.agent, private: ICON.priv};
    for(const p of pills){
      const label = p.textContent.trim();
      p.innerHTML = svg(icons[p.dataset.mode], 14) + `<span class="nx-lbl">${label}</span>`; p.title = label;
      box.appendChild(p);
    }
    top.appendChild(box);
    return true;
  }

  // стартовый экран: подсказки
  const STARTERS = [
    ["Объясни простыми словами", "как работает блокчейн, без жаргона"],
    ["Помоги написать письмо", "вежливый отказ от предложения о работе"],
    ["Разбери код", "найди ошибки и предложи улучшения"],
    ["Составь план", "изучения английского на 3 месяца"],
  ];
  function decorateEmpty(){
    try{ addTelegramBanner(); }catch(e){ console.error("NovaUI banner", e); }
    const es = $(".empty-state"); if(!es || es.querySelector(".nx-chips")) return;
    const p = es.querySelector("p"); if(p) p.textContent = "Выберите модель сверху и напишите сообщение — или начните с одной из подсказок.";
    const box = document.createElement("div"); box.className = "nx-chips";
    box.innerHTML = STARTERS.map(([t, s]) => `<button type="button" class="nx-chip" data-p="${t} ${s}"><b>${t}</b><span>${s}</span></button>`).join("");
    box.addEventListener("click", (e) => {
      const c = e.target.closest(".nx-chip"); if(!c) return;
      const ta = $("#composer-textarea"); if(!ta) return;
      ta.value = c.dataset.p; ta.dispatchEvent(new Event("input", {bubbles: true})); ta.focus();
    });
    es.appendChild(box);
  }

  // на узком экране режимы Code++/Агенты/Приватный переезжают из шапки в меню «Инструменты»
  function placeQuick(){
    const box = $(".nx-quick"), menu = $("#nx-tools-menu"); if(!box || !menu) return;
    const small = window.matchMedia("(max-width:640px)").matches;
    for(const p of document.querySelectorAll('.mode-pill[data-mode="jarvis"],.mode-pill[data-mode="codepp"],.mode-pill[data-mode="agents"],.mode-pill[data-mode="private"]')){
      (small ? menu : box).appendChild(p); p.classList.toggle("nx-in-menu", small);
    }
    box.style.display = small ? "none" : "";
  }
  // промо: NOVA в Telegram и WhatsApp
  const TG_URL = "https://t.me/novauniverseai_bot";
  const WA_PHONE = "+7 708 683 8924", WA_URL = "https://wa.me/77086838924";
  const TG_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M21.6 3.4 2.9 10.6c-1 .4-1 1.2-.2 1.4l4.8 1.5 1.8 5.6c.2.6.4.8.9.8.4 0 .6-.2.9-.5l2.4-2.3 4.9 3.6c.9.5 1.5.2 1.7-.8L23 4.8c.3-1.2-.5-1.7-1.4-1.4zM9 13.4l8.6-5.4c.4-.3.8-.1.5.2l-7 6.3-.3 3-1.5-4.6-.3.5z"/></svg>';
  const WA_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2a9.93 9.93 0 0 0-8.5 15.06L2 22l5.07-1.5A9.94 9.94 0 1 0 12.04 2zm0 1.8a8.13 8.13 0 1 1-4.2 15.1l-.3-.18-3 .89.92-2.93-.2-.31A8.13 8.13 0 0 1 12.04 3.8zM8.6 7.5c-.2 0-.5.07-.75.35-.26.28-1 1-1 2.4s1.03 2.8 1.17 3c.15.2 2 3.2 4.9 4.35 2.4.95 2.9.76 3.4.7.52-.05 1.7-.7 1.93-1.37.24-.67.24-1.25.17-1.37-.07-.12-.26-.2-.55-.34-.28-.15-1.7-.84-1.96-.93-.26-.1-.45-.15-.64.14-.2.28-.74.93-.9 1.12-.17.2-.33.22-.62.07-.28-.14-1.2-.44-2.28-1.4-.85-.76-1.42-1.7-1.58-1.98-.17-.28-.02-.44.12-.58.13-.13.28-.33.43-.5.14-.17.19-.28.28-.47.1-.2.05-.36-.02-.5-.07-.15-.64-1.55-.88-2.12-.23-.55-.47-.48-.64-.49z"/></svg>';
  function closeChooser(){ const p = $(".nx-msg-pop"); if(p) p.remove(); document.removeEventListener("keydown", onChooserKey); }
  function onChooserKey(e){ if(e.key === "Escape") closeChooser(); }
  function openChooser(){
    if($(".nx-msg-pop")) return;
    const pop = document.createElement("div"); pop.className = "nx-msg-pop"; pop.setAttribute("role", "dialog"); pop.setAttribute("aria-label", "Выберите бота");
    pop.innerHTML = `<div class="nx-msg-card">
      <div class="nx-msg-ttl">Выберите бота</div>
      <a class="nx-msg-opt tg" href="${TG_URL}" target="_blank" rel="noopener noreferrer"><span class="nx-msg-ico tg">${TG_ICON}</span><span class="nx-msg-otxt"><b>Telegram бот</b><small>@novauniverseai_bot</small></span><span class="nx-tg-go">›</span></a>
      <a class="nx-msg-opt wa" href="${WA_URL}" target="_blank" rel="noopener noreferrer"><span class="nx-msg-ico wa">${WA_ICON}</span><span class="nx-msg-otxt"><b>WhatsApp бот</b><small>${WA_PHONE}</small></span><span class="nx-tg-go">›</span></a>
      <button type="button" class="nx-msg-cancel">Отмена</button></div>`;
    pop.addEventListener("click", (e) => { if(e.target === pop || e.target.closest(".nx-msg-cancel") || e.target.closest(".nx-msg-opt")) closeChooser(); });
    document.addEventListener("keydown", onChooserKey);
    document.body.appendChild(pop);
  }
  function addTelegramButton(){
    const foot = $(".sb-footer"); if(!foot || $("#nx-tg-btn")) return;
    const a = document.createElement("a");
    a.id = "nx-tg-btn"; a.className = "nx-tg-btn"; a.href = "#";
    a.addEventListener("click", (e) => { e.preventDefault(); openChooser(); });
    a.innerHTML = `<span class="nx-tg-ico">${TG_ICON}</span><span class="nx-tg-text"><b>NOVA в мессенджерах</b><small>Telegram и WhatsApp</small></span><span class="nx-tg-go">›</span>`;
    let ref = $(".nx-space-btn");                       // кнопка может лежать глубже — ищем прямого потомка футера
    while(ref && ref.parentNode !== foot) ref = ref.parentNode;
    foot.insertBefore(a, ref || null);
  }
  function addTelegramBanner(){
    const es = $(".empty-state"); if(!es || es.querySelector(".nx-tg-banner")) return;
    try{ if(localStorage.getItem("nova_msg_banner_closed") === "1") return; }catch(e){}
    const b = document.createElement("div"); b.className = "nx-tg-banner"; b.setAttribute("role", "button"); b.tabIndex = 0;
    b.setAttribute("aria-label", "Выбрать бота: Telegram или WhatsApp");
    b.innerHTML = `<button type="button" class="nx-tg-x" aria-label="Скрыть">×</button>
      <div class="nx-msg-halves">
        <div class="nx-msg-half tg"><span class="nx-msg-ico tg">${TG_ICON}</span><span class="nx-msg-otxt"><b>Telegram</b><small>@novauniverseai_bot</small></span></div>
        <div class="nx-msg-half wa"><span class="nx-msg-ico wa">${WA_ICON}</span><span class="nx-msg-otxt"><b>WhatsApp</b><small>${WA_PHONE}</small></span></div>
      </div>
      <div class="nx-msg-cap">Пользуйтесь NOVA за пределами приложения!</div>`;
    b.querySelector(".nx-tg-x").addEventListener("click", (e) => { e.stopPropagation(); try{ localStorage.setItem("nova_msg_banner_closed", "1"); }catch(err){} b.remove(); });
    b.addEventListener("click", openChooser);
    b.addEventListener("keydown", (e) => { if(e.key === "Enter" || e.key === " "){ e.preventDefault(); openChooser(); } });
    es.appendChild(b);
  }

  function tagSpaceButton(){
    for(const b of document.querySelectorAll(".sb-footer .btn")) if(/NOVA\s*SPACE/i.test(b.textContent)) b.classList.add("nx-space-btn");
  }

  function init(){
    tagSpaceButton();
    try{ addTelegramButton(); }catch(e){ console.error("NovaUI tg", e); }
    const a = buildToolsMenu(), b = buildQuick();
    const root = $("#chat-inner");
    if(root) new MutationObserver(decorateEmpty).observe(root, {childList: true});
    decorateEmpty();
    placeQuick();
    let rt; window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(placeQuick, 150); });
    return a != null || b;
  }
  // плавная смена темы: на время переключения включаем переходы цвета
  try{
    new MutationObserver(() => { const r = document.documentElement; r.classList.add("nx-theme-anim"); clearTimeout(window.__nxThemeT); window.__nxThemeT = setTimeout(() => r.classList.remove("nx-theme-anim"), 450); })
      .observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
  }catch(e){}
  // шторка меню на телефоне: затемнение, закрытие касанием вне её и свайпами
  function initDrawer(){
    const sb = $("#sidebar"); if(!sb || $("#nx-backdrop")) return;
    const bd = document.createElement("div"); bd.id = "nx-backdrop";
    sb.parentNode.insertBefore(bd, sb);                 // в том же слое, что и шторка: иначе затемнение оказывается поверх неё
    const sync = () => bd.classList.toggle("on", sb.classList.contains("mobile-open"));
    new MutationObserver(sync).observe(sb, {attributes: true, attributeFilter: ["class"]}); sync();
    bd.addEventListener("click", () => sb.classList.remove("mobile-open"));
    // на телефоне любое действие из меню (настройки, новый чат, выбор чата, игры…) закрывает шторку
    sb.addEventListener("click", (e) => {
      if(window.innerWidth > 860) return;
      const hit = e.target.closest(".sb-footer a, .sb-footer button, #btn-new-chat, .chat-item");
      if(!hit) return;
      if(hit.classList.contains("chat-item") && e.target.closest("button")) return;   // кнопки закрепить/переименовать/удалить не закрывают
      setTimeout(() => sb.classList.remove("mobile-open"), 0);
    });
    let sx = 0, sy = 0, t0 = 0;
    document.addEventListener("touchstart", (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; t0 = Date.now(); }, {passive: true});
    document.addEventListener("touchend", (e) => {
      if(window.innerWidth > 860) return;
      const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
      if(Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.6 || Date.now() - t0 > 600) return;
      const open = sb.classList.contains("mobile-open");
      if(!open && sx < 24 && dx > 0) sb.classList.add("mobile-open");
      else if(open && dx < 0) sb.classList.remove("mobile-open");
    }, {passive: true});
  }
  initDrawer();

  window.NovaUI = {placeQuick};

  // телефон: высота экрана = видимая область (клавиатура на iOS не должна перекрывать поле ввода)
  if(window.visualViewport){
    const setVvh = () => document.documentElement.style.setProperty("--vvh", Math.round(window.visualViewport.height) + "px");
    window.visualViewport.addEventListener("resize", setVvh);
    window.visualViewport.addEventListener("scroll", () => { if(window.scrollY) window.scrollTo(0, 0); });
    setVvh();
  }
  // цвет системной панели браузера под тему
  const syncThemeColor = () => {
    const light = document.documentElement.getAttribute("data-theme") === "light";
    let m = document.querySelector('meta[name="theme-color"]:not([media])');
    if(m) m.setAttribute("content", light ? "#f3f1ec" : "#121211");
  };
  new MutationObserver(syncThemeColor).observe(document.documentElement, {attributes: true, attributeFilter: ["data-theme"]});
  syncThemeColor();
  // кнопки добавляют другие модули с небольшой задержкой — ждём, пока они появятся
  let tries = 0;
  const t = setInterval(() => {
    tries++;
    const needTerm = !window.NOVA_FEATURES || window.NOVA_FEATURES.alpine;
    const ready = (!needTerm || $("#btn-terminal")) && $("#btn-judge") && $('.mode-pill[data-mode="private"]');
    if(ready || tries > 80){ clearInterval(t); try{ init(); }catch(e){ console.error("NovaUI", e); } }
  }, 150);
})();
