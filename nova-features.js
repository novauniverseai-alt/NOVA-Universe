/* NOVA — переключатели возможностей.
 * Код Alpine, Джарвиса, py.py и Code++ остаётся в проекте, но пока скрыт из интерфейса.
 * Чтобы вернуть что-то в интерфейс — поставьте true (здесь или до загрузки скриптов: window.NOVA_FEATURES = {jarvis: true}). */
window.NOVA_FEATURES = Object.assign({
  alpine: false,    // Alpine Linux в браузере: терминал, установка, плашка запуска, инструмент terminal_exec
  jarvis: false,    // голосовой ассистент «Джарвис» и его инструменты
  pyserver: false,  // вкладка настроек py.py
  codepp: false     // раздел Code++ (OpenCode, Claude Code, Codex CLI)
}, window.NOVA_FEATURES || {});
(function(){
  const F = window.NOVA_FEATURES, cl = document.documentElement.classList;
  for(const k of Object.keys(F)) cl.toggle("nx-no-" + k, !F[k]);
})();
