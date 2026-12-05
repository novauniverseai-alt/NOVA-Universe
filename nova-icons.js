/* NOVA · замена эмодзи на SVG-иконки.
 * Работает при показе: данные, названия моделей и тексты чатов не меняются,
 * в DOM вместо эмодзи ставится <span class="emo"> с SVG-маской, а сам символ
 * остаётся внутри невидимым — поэтому копирование и поиск по тексту работают как раньше.
 * Не трогает: code/pre, поля ввода, скрипты. Эмодзи без иконки в списке остаются как есть. */
(function(){
  "use strict";
  if(window.__novaIcons) return; window.__novaIcons = true;

  // ── иконки: 24×24, контур 2px (стиль Lucide/Feather), рисуются маской по цвету текста ──
  const I = {
    warn:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
    bolt:'<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
    checkc:'<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/>',
    checks:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m8 12 3 3 5-6"/>',
    dot:'<circle cx="12" cy="12" r="8.5" fill="#000" stroke="none"/>',
    diamond:'<path d="M12 2 22 12 12 22 2 12z" fill="#000" stroke="none"/>',
    squarefill:'<rect x="3.5" y="3.5" width="17" height="17" rx="3.5" fill="#000" stroke="none"/>',
    cube:'<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
    wrench:'<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z"/>',
    gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    shield:'<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    eye:'<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff:'<path d="M17.9 17.9A10.1 10.1 0 0 1 12 19c-6.4 0-10-7-10-7a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 5c6.4 0 10 7 10 7a18 18 0 0 1-2.2 3.2M1 1l22 22"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/>',
    monitor:'<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    folder:'<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    folders:'<path d="M3 9a2 2 0 0 1 2-2h3l2 2h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M7 4h4"/>',
    file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
    filetext:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    clip:'<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
    pencil:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    chat:'<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    users:'<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
    user:'<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    brain:'<path d="M9.5 3A3.5 3.5 0 0 0 6 6.5a3 3 0 0 0-2 2.8 3 3 0 0 0 1 2.2A3.5 3.5 0 0 0 6.5 17 3 3 0 0 0 9 20a2.5 2.5 0 0 0 3-2V5a2.5 2.5 0 0 0-2.5-2z"/><path d="M14.5 3A3.5 3.5 0 0 1 18 6.5a3 3 0 0 1 2 2.8 3 3 0 0 1-1 2.2A3.5 3.5 0 0 1 17.5 17 3 3 0 0 1 15 20a2.5 2.5 0 0 1-3-2V5a2.5 2.5 0 0 1 2.5-2z"/>',
    search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    plug:'<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
    puzzle:'<path d="M19.4 11a2.5 2.5 0 0 0 0 4H21v4a1 1 0 0 1-1 1h-4v-1.6a2.5 2.5 0 0 0-4 0V20H7a1 1 0 0 1-1-1v-4H4.6a2.5 2.5 0 0 1 0-4H6V7a1 1 0 0 1 1-1h4V4.6a2.5 2.5 0 0 1 4 0V6h4a1 1 0 0 1 1 1v4z"/>',
    sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"/>',
    m0:'<circle cx="12" cy="12" r="9"/>',
    m1:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18 5 9 0 0 0 0-18z" fill="#000"/>',
    m2:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="#000"/>',
    m3:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18 5 9 0 0 1 0-18z" fill="#000"/>',
    m4:'<circle cx="12" cy="12" r="9.5" fill="#000" stroke="none"/>',
    m5:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18 5 9 0 0 0 0-18z" fill="#000"/>',
    m6:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="#000"/>',
    m7:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18 5 9 0 0 1 0-18z" fill="#000"/>',
    download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    package:'<path d="M16.5 9.4 7.5 4.2M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
    phone:'<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>',
    wifioff:'<path d="M1 1l22 22M16.7 11.1A11 11 0 0 1 21 14M5 13a11 11 0 0 1 5.2-2.9M8.5 16.4a6 6 0 0 1 7 0M12 20h.01M10.7 5.1A16 16 0 0 1 22.6 9M1.4 9a16 16 0 0 1 4.7-2.9"/>',
    rocket:'<path d="M5 15c-1.5 1.3-2 5-2 5s3.7-.5 5-2c.7-.8.7-2.1-.1-2.9a2.2 2.2 0 0 0-2.9-.1z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.9A12.9 12.9 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/><path d="M9 12H4s.6-3 2-4c1.6-1.1 5 0 5 0M12 15v5s3-.6 4-2c1.1-1.6 0-5 0-5"/>',
    trophy:'<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.7V17c0 .6-.5 1-1.1 1.2C7.8 18.7 7 20.2 7 22M14 14.7V17c0 .6.5 1 1.1 1.2 1.1.5 1.9 2 1.9 3.8M18 2H6v7a6 6 0 0 0 12 0z"/>',
    scale:'<path d="M12 3v18M5 21h14M5 7h14"/><path d="m5 7-3 8a3.5 3.5 0 0 0 6 0zM19 7l-3 8a3.5 3.5 0 0 0 6 0z"/>',
    timer:'<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/>',
    hourglass:'<path d="M5 22h14M5 2h14M17 22v-4.2a2 2 0 0 0-.6-1.4L12 12l-4.4 4.4a2 2 0 0 0-.6 1.4V22M7 2v4.2a2 2 0 0 0 .6 1.4L12 12l4.4-4.4a2 2 0 0 0 .6-1.4V2"/>',
    star:'<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    cloud:'<path d="M18 10h-1.3A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/>',
    globe:'<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z"/>',
    lock:'<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    laptop:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
    terminal:'<path d="m4 17 6-6-6-6M12 19h8"/>',
    grad:'<path d="m22 10-10-5L2 10l10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5M22 10v6"/>',
    palette:'<path d="M12 22a10 10 0 1 1 10-10c0 3-2 4-4 4h-2a2 2 0 0 0-1.5 3.3A2 2 0 0 1 12 22z"/><circle cx="7.5" cy="11" r="1"/><circle cx="12" cy="7" r="1"/><circle cx="16.5" cy="11" r="1"/>',
    books:'<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
    bookopen:'<path d="M2 4h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
    micro:'<path d="M6 18h8M3 22h18M14 22a7 7 0 1 0 0-14h-1M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2zM12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/>',
    gamepad:'<path d="M6 12h4M8 10v4M15 13h.01M18 11h.01"/><rect x="2" y="6" width="20" height="12" rx="4"/>',
    sparkles:'<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    thumb:'<path d="M7 10v12M15 5.9 14 10h5.8a2 2 0 0 1 2 2.4l-1.4 7a2 2 0 0 1-2 1.6H7V10l4.1-7.5A2.2 2.2 0 0 1 15 5.9z"/>',
    bulb:'<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7c.8.7 1 1.5 1 2.3h6c0-.8.2-1.6 1-2.3A7 7 0 0 0 12 2z"/>',
    bars:'<path d="M12 20V10M18 20V4M6 20v-4"/>',
    trend:'<path d="m22 7-8.5 8.5-5-5L2 17"/><path d="M16 7h6v6"/>',
    image:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    home:'<path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    mic:'<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v1a7 7 0 0 1-14 0v-1M12 18v4"/>',
    bot:'<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M12 8V4M9 4h6M8 14h.01M16 14h.01"/>',
    smile:'<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/>',
    briefcase:'<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    flower:'<circle cx="12" cy="12" r="2.5"/><circle cx="12" cy="5.5" r="2.5"/><circle cx="12" cy="18.5" r="2.5"/><circle cx="5.5" cy="12" r="2.5"/><circle cx="18.5" cy="12" r="2.5"/>',
    fast:'<path d="m13 19 9-7-9-7zM2 19l9-7-9-7z"/>',
    compass:'<circle cx="12" cy="12" r="10"/><path d="m16.2 7.8-2.1 6.3-6.3 2.1 2.1-6.3z"/>',
    sliders:'<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    mountain:'<path d="m8 3 4 8 5-5 5 15H2z"/>',
    ban:'<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
    sprout:'<path d="M12 22V11"/><path d="M12 11C12 7 9 4 4 4c0 4 3 7 8 7zM12 14c0-3 2-5 6-5 0 3-2 5-6 5z"/>',
    target:'<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    dna:'<path d="M4 4c0 8 16 8 16 16M20 4c0 8-16 8-16 16M8 7h8M7 12h10M8 17h8"/>',
    fish:'<path d="M2 12c3-5 8-6 13-3l3-3v12l-3-3c-5 3-10 2-13-3z"/><circle cx="14" cy="11" r=".6"/>',
    layers:'<path d="m12 2 10 5-10 5L2 7zM2 17l10 5 10-5M2 12l10 5 10-5"/>',
    loader:'<path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.2 16.2l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.2 7.8l2.8-2.8"/>',
    asterisk:'<path d="M12 4v16M5 8l14 8M19 8 5 16"/>',
    branch:'<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 6.5"/>',
    send:'<path d="m22 2-7 20-4-9-9-4zM22 2 11 13"/>',
    music:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    clipmark:'<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>'
  };

  // ── эмодзи → иконка [, цвет]. Эмодзи, которых здесь нет, не трогаются ──
  const COLORS = {green:"#22c55e", orange:"#f97316", purple:"#a855f7", blue:"#3b82f6", amber:"#f59e0b"};
  const G = [
    ["warn","⚠ ⚠️","amber"], ["bolt","⚡"], ["checkc","✅","green"], ["checks","☑️ ☑"],
    ["dot","🟢","green"], ["dot","🟠","orange"], ["dot","🟣","purple"], ["diamond","🔷","blue"], ["squarefill","🟪","purple"],
    ["cube","🧊"], ["wrench","🔧 🛠"], ["gear","⚙ ⚙️"], ["shield","🛡"], ["eye","👁"], ["eyeoff","🙈"], ["monitor","🖥"],
    ["folder","📁"], ["folders","🗂"], ["file","📄 📃"], ["filetext","🗒 📜"], ["clip","📋"], ["pencil","📝 ✍️ ✍"],
    ["chat","💬 💭"], ["users","👥 🤝"], ["user","👤"], ["brain","🧠"], ["search","🔍 🔎 🧐"], ["plug","🔌"], ["puzzle","🧩"],
    ["sun","☀️ ☀"], ["moon","🌙"], ["m0","🌑"], ["m1","🌒"], ["m2","🌓"], ["m3","🌔"], ["m4","🌕"], ["m5","🌖"], ["m6","🌗"], ["m7","🌘"],
    ["download","⬇️ ⬇"], ["package","📦"], ["phone","📲"], ["wifioff","📴"], ["rocket","🚀"], ["trophy","🏆"], ["scale","⚖️ ⚖"],
    ["timer","⏱"], ["hourglass","⏳"], ["star","⭐"], ["cloud","☁️ ☁"], ["globe","🌐 🌍"], ["lock","🔒"],
    ["laptop","💻"], ["terminal","⌨️ ⌨ 🐍"], ["grad","🎓"], ["palette","🎨"], ["books","📚"], ["bookopen","📖"], ["micro","🔬"],
    ["gamepad","🎮"], ["sparkles","✨ 🎉 🎆"], ["thumb","👍"], ["bulb","💡"], ["bars","📊"], ["trend","📈"], ["image","🖼"],
    ["home","🏠"], ["mic","🎙"], ["bot","🤖 🦖"], ["smile","🙂 😊 😄 🎭 🤗"], ["briefcase","💼"], ["flower","🌸"], ["fast","🏃"],
    ["compass","🧭"], ["sliders","🎚"], ["mountain","🏔"], ["ban","🚫 ⛔"], ["sprout","🌱"], ["target","🎯"], ["dna","🧬"],
    ["fish","🐋"], ["layers","🦙"], ["loader","🌀"], ["asterisk","✳️ ✳"], ["branch","🐙"], ["send","✈️ ✈"], ["music","🎵"], ["clipmark","📎"]
  ];
  const MAP = Object.create(null);
  for(const [k, list, c] of G) for(const e of list.split(" ")) MAP[e.replace(/\uFE0F/g, "")] = [k, c || ""];

  // ── стили: одна маска на иконку ──
  const enc = (inner) => "url(\"data:image/svg+xml," + encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#000' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>" + inner.replace(/"/g, "'") + "</svg>") + "\")";
  let css = ".emo{display:inline-block;position:relative;width:1.12em;height:1.12em;vertical-align:-.2em;margin:0 .04em;flex:none;line-height:1;font-style:normal}"
    + ".emo>i{position:absolute;inset:0;background:var(--ec,currentColor);-webkit-mask:var(--m) center/contain no-repeat;mask:var(--m) center/contain no-repeat}"
    + ".emo>b{position:absolute;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0;font-size:1px;font-weight:400;pointer-events:none}";
  for(const k in I) css += `.emo[data-i="${k}"]>i{--m:${enc(I[k])}}`;
  for(const c in COLORS) css += `.emo[data-c="${c}"]>i{--ec:${COLORS[c]}}`;
  const st = document.createElement("style"); st.id = "nova-icons-css"; st.textContent = css; document.head.appendChild(st);

  // ── поиск эмодзи в тексте ──
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const keys = Object.keys(MAP).sort((a, b) => b.length - a.length);
  const RX_SRC = "(?:" + keys.map(esc).join("|") + ")\\uFE0F?";
  const RX = new RegExp(RX_SRC, "u"), RXG = new RegExp(RX_SRC, "gu");
  const SKIP = "script,style,textarea,input,code,pre,svg,select,title,.emo,.no-emo,[contenteditable='true'],[contenteditable='']";
  const ATTRS = ["title", "placeholder", "aria-label", "alt"];

  function make(raw){
    const key = raw.replace(/\uFE0F/g, ""), m = MAP[key];
    const s = document.createElement("span"); s.className = "emo"; s.dataset.i = m[0]; if(m[1]) s.dataset.c = m[1];
    s.setAttribute("aria-hidden", "true");
    s.appendChild(document.createElement("i"));
    const b = document.createElement("b"); b.textContent = raw; s.appendChild(b);
    return s;
  }
  function fixText(tn){
    const v = tn.data; if(!v || !RX.test(v)) return;
    const p = tn.parentElement; if(!p) return;
    if(p.tagName === "OPTION" || p.closest("select")){          // в выпадающих списках SVG невозможен — убираем символ
      tn.data = v.replace(RXG, "").replace(/^\s+/, ""); return;
    }
    if(p.closest(SKIP)) return;
    const frag = document.createDocumentFragment(); let last = 0, m;
    RXG.lastIndex = 0;
    while((m = RXG.exec(v))){
      if(m.index > last) frag.appendChild(document.createTextNode(v.slice(last, m.index)));
      frag.appendChild(make(m[0])); last = m.index + m[0].length;
    }
    if(last < v.length) frag.appendChild(document.createTextNode(v.slice(last)));
    tn.parentNode.replaceChild(frag, tn);
  }
  function fixAttrs(el){
    for(const a of ATTRS){
      const v = el.getAttribute && el.getAttribute(a);
      if(v && RX.test(v)) el.setAttribute(a, v.replace(RXG, "").replace(/\s{2,}/g, " ").trim());
    }
  }
  function walk(root){
    if(!root) return;
    if(root.nodeType === 3){ fixText(root); return; }
    if(root.nodeType !== 1) return;
    if(root.matches && root.closest && root.closest(".emo")) return;
    fixAttrs(root);
    if(root.querySelectorAll) root.querySelectorAll("[title],[placeholder],[aria-label],[alt]").forEach(fixAttrs);
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), list = [];
    for(let n = tw.nextNode(); n; n = tw.nextNode()) if(RX.test(n.data)) list.push(n);
    list.forEach(fixText);
  }

  function start(){
    walk(document.body);
    if(document.title && RX.test(document.title)) document.title = document.title.replace(RXG, "").trim();
    new MutationObserver((recs) => {
      for(const r of recs){
        if(r.type === "childList") r.addedNodes.forEach(walk);
        else if(r.type === "characterData") fixText(r.target);
        else if(r.type === "attributes") fixAttrs(r.target);
      }
    }).observe(document.body, {childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS});
  }
  window.NovaIcons = {walk, has: (s) => RX.test(s), strip: (s) => String(s).replace(RXG, "").trim()};
  if(document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
