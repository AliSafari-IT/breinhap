/*
 * Closes the demo banner (demo-banner.mjs) for this browser window, for today. sessionStorage ends with the window or
 * tab, so a new one shows the banner again; the stored date brings it back the next day in a page that stays open.
 * Only that date is stored, on the device. Loaded in <head>, so a closed banner never flashes.
 */
(function () {
  var KEY = "breinhap-demo-closed";
  var root = document.documentElement;
  var closedOn = null; // still closes the banner on this page when storage is blocked

  function today() {
    var now = new Date();
    return now.getFullYear() + "-" + (now.getMonth() + 1) + "-" + now.getDate();
  }
  function update() {
    try { closedOn = sessionStorage.getItem(KEY) || closedOn; } catch (e) { /* storage blocked */ }
    root.setAttribute("data-demo-banner", closedOn === today() ? "closed" : "open");
  }

  document.addEventListener("click", function (e) {
    if (!e.target.closest || !e.target.closest("[data-demo-close]")) return;
    closedOn = today();
    try { sessionStorage.setItem(KEY, closedOn); } catch (err) { /* storage blocked */ }
    update();
  });
  document.addEventListener("visibilitychange", update);
  window.addEventListener("focus", update);
  window.addEventListener("pageshow", update);
  update();
})();
