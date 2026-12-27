(function (w) {
  "use strict";
  // MacroRD · Tema Año Nuevo 2027 (reemplaza los efectos navideños).
  // Mantiene la misma API window.XmasFx que usa app.js (start, stop, art, jingle, confetti, reduced).
  var doc = w.document;
  var rnd = Math.random;
  var uid = 0;
  var nodes = [];
  var canvas = null, ctx = null, raf = 0, last = 0;
  var rockets = [], sparks = [], conf = [];
  var nextLaunch = 0, endTimer = 0, running = false;
  var dpr = 1;

  // Fin de la temporada: 7 de enero de 2027, 00:00 hora RD (UTC-4). Después vuelve el aspecto normal.
  var SEASON_END = Date.UTC(2027, 0, 7, 4, 0, 0);
  function seasonOver() { return Date.now() >= SEASON_END; }
  function reduced() {
    try { return w.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; }
  }
  function nid() { return "ny" + (++uid); }

  var PAL = ["#FF8FB1", "#F7A440", "#FFD166", "#FF6F91", "#FFC2D4", "#FFB347", "#FFFFFF", "#C9A7FF"];

  var CSS = [
    /* --- neutralizar restos navideños del tema anterior --- */
    "html.xmas .brand .wm:before,html.xmas .hero-txt .wm.big:before{display:none!important}",
    "html.xmas .hdr:after,html.xmas .hdr:before,html.xmas .card:before{display:none!important}",
    "html.xmas .card.bot{border-top:3px solid transparent;border-image:linear-gradient(90deg,#FF8FB1,#F7A440,#FFD166,#FF8FB1) 1}",
    "html.xmas .card.bot:after{content:'\\2726';color:#F7A440;opacity:.8}",
    "html.xmas .hero-girl,html.xmas .bot-hero .girl,html.xmas .gate-girl{content:normal}",
    "html.xmas body{padding-top:0}",
    "html.xmas .hdr{margin-bottom:14px}",
    /* --- banner --- */
    "html.xmas .xm-banner{background:linear-gradient(115deg,#FF7AA2,#F7A440 55%,#FFC15E);box-shadow:0 12px 26px -12px rgba(247,120,90,.55),inset 0 0 0 2px #ffffff66;align-items:center;padding:12px 10px};overflow:hidden}",
    "html.xmas .xm-banner b{font-size:clamp(21px,6.4vw,35px)}",
    "@media (max-width:420px){html.xmas .xm-banner .xm-bl,html.xmas .xm-banner .xm-br{display:none}}",
    ".xm-banner b{text-shadow:0 2px 0 rgba(150,50,40,.35),0 0 14px rgba(255,240,200,.8)}",
    ".xm-banner .ny-year{font-size:.62em;margin-left:6px;opacity:.95;letter-spacing:1px}",
    ".ny-art{display:inline-flex;align-items:flex-end;pointer-events:none}",
    ".ny-art svg{display:block;width:auto;height:100%;overflow:visible}",
    ".xm-banner .xm-bl .ny-art,.xm-banner .xm-br .ny-art{height:50px}",
    ".brand .xm-hdr-art .ny-art{height:100%}",
    ".ny-burst{transform-box:fill-box;transform-origin:center;animation:ny-pulse 2.2s ease-in-out infinite alternate}",
    ".ny-burst.d2{animation-delay:-1.1s}",
    "@keyframes ny-pulse{from{opacity:.55;transform:scale(.86)}to{opacity:1;transform:scale(1.06)}}",
    /* --- capas de efectos: nunca capturan clics --- */
    "#ny-canvas{position:fixed;inset:0;width:100%;height:100%;pointer-events:none!important;z-index:45}",
    ".ny-glow{position:fixed;inset:0;z-index:0;pointer-events:none!important;background:radial-gradient(90% 45% at 15% 0%,rgba(255,143,177,.16),transparent 65%),radial-gradient(90% 45% at 85% 0%,rgba(247,164,64,.16),transparent 65%),radial-gradient(80% 40% at 50% 100%,rgba(201,167,255,.10),transparent 70%)}",
    ".ny-bunting{position:fixed;left:0;right:0;top:0;height:7px;z-index:44;pointer-events:none!important;background:linear-gradient(90deg,#FF8FB1 0 25%,#F7A440 25% 50%,#FFD166 50% 75%,#FFC2D4 75% 100%) 0 0/120px 7px;opacity:.85}",
    ".xm-fall,.xm-piece,.ny-piece{position:absolute;top:-14px;pointer-events:none!important;animation:ny-fall 2.8s linear forwards}",
    ".ny-piece{width:8px;height:12px;border-radius:2px}",
    "@keyframes ny-fall{to{transform:translateY(110vh) rotate(540deg)}}",
    "html.ny-over .xm-banner,html.ny-over .xm-hdr-art,html.ny-over .ny-glow,html.ny-over .ny-bunting,html.ny-over #ny-canvas{display:none!important}",
    "html.ny-over.xmas .card.bot{border-image:none;border-top-color:transparent}",
    "html.ny-over.xmas .card.bot:after{display:none}",
    "@media (prefers-reduced-motion:reduce){.ny-burst,.xm-banner:before,.xm-banner .sp{animation:none!important}#ny-canvas,.xm-fall,.xm-piece,.ny-piece{display:none!important}}"
  ].join("");

  function burst(cx, cy, r, color, n) {
    var s = "";
    for (var i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / n;
      var x1 = cx + Math.cos(a) * r * 0.35, y1 = cy + Math.sin(a) * r * 0.35;
      var x2 = cx + Math.cos(a) * r, y2 = cy + Math.sin(a) * r;
      s += '<line x1="' + x1.toFixed(1) + '" y1="' + y1.toFixed(1) + '" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + color + '" stroke-width="2" stroke-linecap="round"/>';
      s += '<circle cx="' + (cx + Math.cos(a) * r * 1.18).toFixed(1) + '" cy="' + (cy + Math.sin(a) * r * 1.18).toFixed(1) + '" r="1.8" fill="' + color + '"/>';
    }
    return s + '<circle cx="' + cx + '" cy="' + cy + '" r="2.4" fill="#fff"/>';
  }
  function fwSvg(cls) {
    var g = nid();
    return '<svg class="ny-fw" viewBox="0 0 64 60" xmlns="http://www.w3.org/2000/svg"><defs><radialGradient id="' + g + '"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>' +
      '<g class="ny-burst ' + (cls || "") + '"><circle cx="30" cy="26" r="24" fill="url(#' + g + ')"/>' + burst(30, 26, 20, "#FFE08A", 12) + '</g>' +
      '<g class="ny-burst d2">' + burst(52, 44, 8, "#FFD1E0", 8) + '</g></svg>';
  }
  function balloonSvg() {
    return '<svg viewBox="0 0 64 60" xmlns="http://www.w3.org/2000/svg"><ellipse cx="22" cy="20" rx="12" ry="15" fill="#FF8FB1"/><ellipse cx="18" cy="14" rx="3" ry="5" fill="#fff" opacity=".55"/><path d="M22 35l-2 3h4z" fill="#E0678C"/><path d="M22 38q-4 8 1 20" stroke="#b58a6a" stroke-width="1" fill="none"/>' +
      '<ellipse cx="44" cy="16" rx="11" ry="14" fill="#F7A440"/><ellipse cx="40" cy="11" rx="3" ry="4.5" fill="#fff" opacity=".55"/><path d="M44 30l-2 3h4z" fill="#D9822B"/><path d="M44 33q5 9-1 25" stroke="#b58a6a" stroke-width="1" fill="none"/>' +
      '<path d="M50 46l8-3-2 8z" fill="#FFD166" stroke="#F7A440"/></svg>';
  }
  function glassesSvg() {
    return '<svg viewBox="0 0 64 60" xmlns="http://www.w3.org/2000/svg"><path d="M14 8h16l-2 22a6 6 0 01-12 0z" fill="#FFE7A8" stroke="#E0A93A" stroke-width="1.5"/><path d="M22 36v14M15 51h14" stroke="#E0A93A" stroke-width="2" stroke-linecap="round"/>' +
      '<path d="M36 12h16l-2 22a6 6 0 01-12 0z" fill="#FFD6E4" stroke="#E0678C" stroke-width="1.5"/><path d="M44 40v12M37 53h14" stroke="#E0678C" stroke-width="2" stroke-linecap="round"/>' +
      '<circle cx="20" cy="20" r="1.5" fill="#fff"/><circle cx="46" cy="24" r="1.5" fill="#fff"/><path d="M52 4l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#FFD166"/></svg>';
  }
  var ART = { tree: function () { return fwSvg(""); }, gifts: balloonSvg, cane: glassesSvg };
  function art(list, cls) {
    var h = '<span class="ny-art xm-art ' + (cls || "") + '">';
    (list || []).forEach(function (k) { if (ART[k]) h += ART[k](); });
    return h + "</span>";
  }

  function add(tag, cls, html) {
    var el = doc.createElement(tag);
    el.className = cls;
    el.setAttribute("aria-hidden", "true");
    if (html) el.innerHTML = html;
    doc.body.appendChild(el);
    nodes.push(el);
    return el;
  }
  function ensureCss() {
    if (doc.getElementById("xm-css")) return;
    var st = doc.createElement("style");
    st.id = "xm-css";
    st.textContent = CSS;
    doc.head.appendChild(st);
  }

  // ---------- textos: banner y menú ----------
  function relabel() {
    var b = doc.querySelector(".xm-banner b");
    if (b && b.getAttribute("data-ny") !== "1") {
      b.setAttribute("data-ny", "1");
      b.innerHTML = '¡Feliz Año Nuevo!<span class="ny-year">2027</span>';
    }
    var m = doc.querySelector('[data-act="xmas"]');
    if (m) {
      var t = m.textContent || "";
      var suffix = /:\s*no\s*$/.test(t) ? ": no" : /:\s*s[ií]\s*$/.test(t) ? ": sí" : "";
      var want = "🎆 Efectos de Año Nuevo" + suffix;
      if (t !== want) m.textContent = want;
    }
    var h = doc.querySelector("#tab-set h3");
    var hs = doc.querySelectorAll("#tab-set h3");
    for (var i = 0; i < hs.length; i++) {
      if (/navideñ/i.test(hs[i].textContent || "")) hs[i].textContent = "🎆 Efectos de Año Nuevo";
      var p = hs[i].nextElementSibling;
      if (/Año Nuevo/.test(hs[i].textContent || "") && p && /Nieve/.test(p.textContent || "")) {
        p.textContent = "Fuegos artificiales suaves y confeti. Se prenden solos hasta el 6 de enero.";
      }
    }
    var snd = doc.getElementById("xm-snd");
    if (snd && snd.parentNode && /Campanitas/.test(snd.parentNode.textContent || "")) {
      var lab = snd.parentNode;
      for (var j = 0; j < lab.childNodes.length; j++) {
        var n = lab.childNodes[j];
        if (n.nodeType === 3 && /Campanitas/.test(n.nodeValue)) n.nodeValue = " ✨ Brindis al subir un anuncio (este equipo)";
      }
    }
    void h;
  }
  var mo = null, moQueued = false;
  function watchLabels() {
    relabel();
    if (mo || !w.MutationObserver) return;
    mo = new MutationObserver(function () {
      if (moQueued) return;
      moQueued = true;
      w.requestAnimationFrame(function () { moQueued = false; relabel(); });
    });
    mo.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
  }

  // ---------- fuegos artificiales + confeti en canvas ----------
  function sizeCanvas() {
    if (!canvas) return;
    dpr = Math.min(2, w.devicePixelRatio || 1);
    canvas.width = Math.round(w.innerWidth * dpr);
    canvas.height = Math.round(w.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function launch() {
    var W = w.innerWidth, H = w.innerHeight;
    rockets.push({
      x: W * (0.12 + rnd() * 0.76), y: H * 0.62,
      tx: 0, ty: H * (0.08 + rnd() * 0.26),
      vy: -(H * 0.62) / 55, life: 0,
      color: PAL[Math.floor(rnd() * PAL.length)]
    });
    var r = rockets[rockets.length - 1];
    r.tx = r.x + (rnd() - 0.5) * W * 0.12;
  }
  function explode(r) {
    var small = w.innerWidth < 600;
    var n = small ? 26 : 40;
    var c2 = PAL[Math.floor(rnd() * PAL.length)];
    for (var i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / n + rnd() * 0.2;
      var sp = (small ? 1.6 : 2.1) + rnd() * (small ? 1.6 : 2.3);
      sparks.push({ x: r.tx, y: r.ty, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, decay: 0.012 + rnd() * 0.008, color: i % 3 === 0 ? c2 : r.color });
    }
    for (var k = 0; k < (small ? 6 : 10); k++) {
      conf.push({ x: r.tx + (rnd() - 0.5) * 30, y: r.ty + (rnd() - 0.5) * 20, vx: (rnd() - 0.5) * 1.2, vy: 0.4 + rnd() * 0.8, rot: rnd() * 6.28, vr: (rnd() - 0.5) * 0.2, life: 1, color: PAL[Math.floor(rnd() * PAL.length)], w: 4 + rnd() * 3, h: 7 + rnd() * 4 });
    }
  }
  function frame(t) {
    raf = 0;
    if (!running || !canvas || doc.hidden) return;
    if (seasonOver()) { applySeasonEnd(); return; }
    raf = w.requestAnimationFrame(frame);
    if (t - last < 30) return;
    var dt = Math.min(2.5, (t - last) / 16.67 || 1);
    last = t;
    var W = w.innerWidth, H = w.innerHeight;
    ctx.clearRect(0, 0, W, H);
    if (t > nextLaunch) {
      launch();
      if (rnd() < 0.35) launch();
      nextLaunch = t + 1400 + rnd() * 1800;
    }
    for (var i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      r.x += (r.tx - r.x) * 0.04 * dt;
      r.y += r.vy * dt;
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = r.color;
      ctx.beginPath(); ctx.arc(r.x, r.y, 1.8, 0, 6.2832); ctx.fill();
      if (r.y <= r.ty) { explode(r); rockets.splice(i, 1); }
    }
    for (var s = sparks.length - 1; s >= 0; s--) {
      var p = sparks[s];
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.025 * dt; p.vx *= 0.985; p.vy *= 0.985;
      p.life -= p.decay * dt;
      if (p.life <= 0) { sparks.splice(s, 1); continue; }
      ctx.globalAlpha = Math.max(0, p.life) * 0.95;
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, 2.2, 0, 6.2832); ctx.fill();
    }
    for (var c = conf.length - 1; c >= 0; c--) {
      var q = conf[c];
      q.x += q.vx * dt + Math.sin(q.rot) * 0.3; q.y += q.vy * dt; q.vy += 0.01 * dt; q.rot += q.vr * dt;
      q.life -= 0.006 * dt;
      if (q.life <= 0 || q.y > H + 20) { conf.splice(c, 1); continue; }
      ctx.globalAlpha = Math.max(0, Math.min(1, q.life * 1.5)) * 0.9;
      ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
      ctx.fillStyle = q.color; ctx.fillRect(-q.w / 2, -q.h / 2, q.w, q.h * Math.abs(Math.cos(q.rot)));
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
  function loop() { if (!raf && running && canvas && !doc.hidden) { last = 0; raf = w.requestAnimationFrame(frame); } }

  function applySeasonEnd() {
    doc.documentElement.classList.add("ny-over");
    stopFx();
  }

  function start() {
    ensureCss();
    watchLabels();
    if (seasonOver()) { applySeasonEnd(); return; }
    if (running) return;
    running = true;
    add("div", "ny-glow");
    add("div", "ny-bunting");
    if (!reduced()) {
      canvas = add("canvas", "");
      canvas.id = "ny-canvas";
      ctx = canvas.getContext("2d");
      sizeCanvas();
      nextLaunch = 0;
      launch();
      loop();
      // se apaga solo al terminar la temporada aunque la página siga abierta
      w.clearTimeout(endTimer);
      endTimer = w.setTimeout(function () { if (seasonOver()) applySeasonEnd(); }, Math.max(1000, Math.min(2147483000, SEASON_END - Date.now() + 1000)));
    }
  }
  function stopFx() {
    running = false;
    if (raf) w.cancelAnimationFrame(raf);
    raf = 0;
    w.clearTimeout(endTimer);
    nodes.forEach(function (e) { e.remove(); });
    nodes = [];
    canvas = ctx = null;
    rockets = []; sparks = []; conf = [];
  }
  function stop() { stopFx(); }

  w.addEventListener("resize", sizeCanvas);
  doc.addEventListener("visibilitychange", function () {
    if (doc.hidden) { if (raf) w.cancelAnimationFrame(raf); raf = 0; } else loop();
  });

  // Sonido suave de celebración (antes campanitas), solo si el usuario lo activó.
  function jingle() {
    try {
      var ac = jingle.ac || (jingle.ac = new (w.AudioContext || w.webkitAudioContext)());
      if (ac.state === "suspended") ac.resume();
      var t0 = ac.currentTime + 0.03;
      [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
        var o = ac.createOscillator(), g = ac.createGain();
        o.type = "triangle"; o.frequency.value = f;
        var t = t0 + i * 0.09;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.08, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0008, t + 0.5);
        o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + 0.55);
      });
    } catch (e) {}
  }

  function confetti(host, count) {
    if (!host || reduced() || seasonOver()) return;
    var n = count || 34;
    for (var a = 0; a < n; a++) {
      var s = doc.createElement("span");
      s.className = "ny-piece";
      s.style.background = PAL[a % PAL.length];
      s.style.width = 5 + Math.round(rnd() * 4) + "px";
      if (a % 5 === 0) { s.style.borderRadius = "50%"; s.style.height = s.style.width; }
      s.style.left = Math.round(rnd() * 96) + "%";
      s.style.animationDelay = (rnd() * 1.3).toFixed(2) + "s";
      s.style.animationDuration = (2.2 + rnd() * 1.4).toFixed(1) + "s";
      host.appendChild(s);
    }
  }

  // Etiquetas del menú aunque los efectos estén apagados.
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", function () { ensureCss(); watchLabels(); if (seasonOver()) doc.documentElement.classList.add("ny-over"); });
  else { ensureCss(); watchLabels(); if (seasonOver()) doc.documentElement.classList.add("ny-over"); }

  w.XmasFx = { sleighUrl: "", start: start, stop: stop, art: art, jingle: jingle, confetti: confetti, reduced: reduced, seasonOver: seasonOver };
})(window);
