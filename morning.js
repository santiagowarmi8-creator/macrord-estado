(function () {
  "use strict";
  // MacroRD · Interruptor del aviso diario "¡Buenos días!" con versículo bíblico.
  // El aviso llega como notificación push al celular cada mañana (~8:00 AM hora RD), enviado por el Worker.
  // Aquí solo está el interruptor del menú; la preferencia se guarda en este equipo y se avisa al Worker.
  var doc = document;
  var K_ON = "mr-morning-on";
  var K_SYNC = "mr-morning-synced";
  var DEFAULT_WORKER = "https://ghostrd-codigos.santiagowarmi8.workers.dev";

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function enabled() { return ls(K_ON) !== "0"; }

  function workerUrl() {
    try { var c = JSON.parse(ls("mr-cfg") || "{}"); if (c && c.worker) return String(c.worker).replace(/\/$/, ""); } catch (e) {}
    return DEFAULT_WORKER;
  }
  function pushInfo() {
    try { var p = JSON.parse(ls("mr-push") || "{}") || {}; return p; } catch (e) { return {}; }
  }
  function gateToken() {
    try { var g = JSON.parse(ls("mr-gate") || "null"); if (g && g.t && (!g.exp || g.exp > Date.now())) return g.t; } catch (e) {}
    return "";
  }

  async function currentEndpoint() {
    try {
      if (!navigator.serviceWorker) return "";
      var reg = await navigator.serviceWorker.getRegistration();
      var sub = reg && (await reg.pushManager.getSubscription());
      return sub ? sub.endpoint : "";
    } catch (e) { return ""; }
  }

  async function syncPref(force) {
    var on = enabled();
    var ep = await currentEndpoint();
    if (!ep) return false;
    var sig = (on ? "1" : "0") + "|" + ep;
    if (!force && ls(K_SYNC) === sig) return true;
    var info = pushInfo();
    var codes = String(info.codes || "").split(",").map(function (c) { return c.trim(); }).filter(Boolean);
    if (!codes.length) return false;
    var okAny = false;
    for (var i = 0; i < codes.length; i++) {
      try {
        var h = { "Content-Type": "application/json" };
        var g = gateToken(); if (g) h["X-MR-Gate"] = g;
        var r = await fetch(workerUrl() + "/push/morning-pref", { method: "POST", headers: h, body: JSON.stringify({ c: codes[i], endpoint: ep, on: on }) });
        if (r.ok) { okAny = true; break; }
      } catch (e) {}
    }
    if (okAny) lsSet(K_SYNC, sig);
    return okAny;
  }

  function labelText(on) { return "☀️ Buenos días con versículo: " + (on ? "ON" : "OFF"); }
  function syncToggle() {
    var b = doc.querySelector('#menu button[data-act="morning"]');
    if (b) b.textContent = labelText(enabled());
  }
  function setEnabled(on) {
    lsSet(K_ON, on ? "1" : "0");
    syncToggle();
    syncPref(true);
  }
  function addMenuItem() {
    var menu = doc.getElementById("menu");
    if (!menu || menu.querySelector('button[data-act="morning"]')) return;
    var b = doc.createElement("button");
    b.type = "button";
    b.setAttribute("data-act", "morning");
    b.textContent = labelText(enabled());
    var x = menu.querySelector('button[data-act="xmas"]');
    if (x && x.nextSibling) menu.insertBefore(b, x.nextSibling); else menu.appendChild(b);
    b.addEventListener("click", function (e) {
      e.preventDefault();
      setEnabled(!enabled());
      menu.hidden = true;
    });
  }
  function init() {
    var old = doc.getElementById("mr-morning"); if (old && old.parentNode) old.parentNode.removeChild(old);
    addMenuItem();
    syncToggle();
    setTimeout(function () { syncPref(false); }, 4000);
    doc.addEventListener("visibilitychange", function () { if (!doc.hidden) syncPref(false); });
  }
  window.MrMorning = { enabled: enabled, setEnabled: setEnabled, syncPref: syncPref };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})();
