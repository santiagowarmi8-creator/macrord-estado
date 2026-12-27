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

  var PAL_SOFT = ["#FF8FB1", "#F7A440", "#FFD166", "#FF6F91", "#FFC2D4", "#FFB347", "#FFFFFF", "#C9A7FF"];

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
    "html.xmas .xm-banner{background:linear-gradient(115deg,#FF7AA2,#F7A440 55%,#FFC15E);box-shadow:0 12px 26px -12px rgba(247,120,90,.55),inset 0 0 0 2px #ffffff66;align-items:center;padding:12px 10px;overflow:hidden}",
    "html.xmas .xm-banner b{font-size:clamp(21px,6.4vw,35px)}",
    "@media (max-width:420px){html.xmas .xm-banner .xm-bl .ny-art,html.xmas .xm-banner .xm-br .ny-art{height:38px}html.xmas .xm-banner{gap:2px;padding:10px 6px}}",
    "html.xmas .xm-banner{background:linear-gradient(115deg,#F43F6E 0%,#FF7A59 42%,#F7A440 72%,#FFC94D 100%);box-shadow:0 14px 28px -14px rgba(214,80,70,.6),inset 0 0 0 2px rgba(255,236,170,.8),inset 0 -3px 0 rgba(170,70,30,.18)}",
    "html.xmas .xm-banner:before{background:linear-gradient(105deg,transparent 35%,rgba(255,246,200,.6) 50%,transparent 65%) 0 0/250% 100%}",
    "html.xmas .xm-banner b{position:relative;z-index:1;font-weight:900}",
    "html.xmas .xm-banner .ny-year{color:#FFF1B8}",
    ".xm-banner .ny-mini{position:absolute;pointer-events:none;width:46px;height:44px;opacity:.95}",
    ".xm-banner .ny-mini svg{width:100%;height:100%;overflow:visible}",
    ".xm-banner .ny-mini.m1{left:30%;top:-6px}.xm-banner .ny-mini.m2{right:28%;bottom:-8px;width:34px;height:32px}",
    ".ny-greet .ny-mini{position:absolute;pointer-events:none;width:44px;height:42px;opacity:.95}",
    ".ny-greet .ny-mini.m1{left:26%;top:-8px}.ny-greet .ny-mini.m2{right:24%;bottom:-10px;width:32px;height:30px}",
    ".ny-greet-txt b{color:#fff;-webkit-text-fill-color:#fff;text-shadow:0 2px 0 rgba(150,50,40,.35),0 0 10px rgba(255,226,140,.95),0 0 22px rgba(255,210,90,.6)}",
    ".ny-greet-txt b span{color:#FFF1B8;-webkit-text-fill-color:#FFF1B8;text-shadow:0 0 10px rgba(255,220,120,.9)}",
    "@keyframes ny-gold{from{background-position:120% 0}to{background-position:-120% 0}}",
    "@media (prefers-reduced-motion:reduce){.ny-greet-txt b{animation:none!important}}",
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
    "#ny-canvas{position:fixed;inset:0;width:100%;height:100%;pointer-events:none!important;z-index:-1}",
    ".ny-glow{position:fixed;inset:0;z-index:0;pointer-events:none!important;background:radial-gradient(90% 45% at 15% 0%,rgba(255,143,177,.16),transparent 65%),radial-gradient(90% 45% at 85% 0%,rgba(247,164,64,.16),transparent 65%),radial-gradient(80% 40% at 50% 100%,rgba(201,167,255,.10),transparent 70%)}",
    ".ny-bunting{position:fixed;left:0;right:0;top:0;height:7px;z-index:44;pointer-events:none!important;background:linear-gradient(90deg,#FF8FB1 0 25%,#F7A440 25% 50%,#FFD166 50% 75%,#FFC2D4 75% 100%) 0 0/120px 7px;opacity:.85}",
    ".xm-fall,.xm-piece,.ny-piece{position:absolute;top:-14px;pointer-events:none!important;animation:ny-fall 2.8s linear forwards}",
    ".ny-piece{width:8px;height:12px;border-radius:2px}",
    "@keyframes ny-fall{to{transform:translateY(110vh) rotate(540deg)}}",
    "html.xmas body{background:transparent}html.xmas{background:radial-gradient(520px 340px at -10% -5%,rgba(249,168,196,.45),transparent 70%),radial-gradient(480px 320px at 110% 10%,rgba(62,195,245,.22),transparent 70%),radial-gradient(520px 380px at 50% 115%,rgba(247,164,64,.22),transparent 70%),var(--bg);background-attachment:fixed}",
    /* --- saludo de Año Nuevo dentro del panel --- */
    ".ny-greet{position:relative;display:flex;align-items:center;justify-content:center;gap:10px;margin:0 0 12px;padding:12px 14px;border-radius:22px;overflow:hidden;pointer-events:none;background:linear-gradient(115deg,#FF5C8A 0%,#FF8A5B 45%,#F7A440 75%,#FFC857 100%);box-shadow:0 14px 28px -14px rgba(214,80,70,.6),inset 0 0 0 2px rgba(255,236,170,.75),inset 0 -3px 0 rgba(170,70,30,.18);color:#fff;text-align:center}",
    ".ny-greet:before{content:'';position:absolute;inset:0;background:radial-gradient(circle at 12% 30%,rgba(255,255,255,.35) 0 2px,transparent 3px),radial-gradient(circle at 88% 70%,rgba(255,255,255,.35) 0 2px,transparent 3px),radial-gradient(circle at 50% 15%,rgba(255,255,255,.3) 0 1.5px,transparent 2.5px),linear-gradient(105deg,transparent 35%,rgba(255,246,200,.45) 50%,transparent 65%) 0 0/250% 100%;animation:ny-shine 3.6s linear infinite}",
    "@keyframes ny-shine{from{background-position:0 0,0 0,0 0,-120% 0}to{background-position:0 0,0 0,0 0,220% 0}}",
    ".ny-greet-txt{position:relative;display:flex;flex-direction:column;line-height:1.05;min-width:0}",
    ".ny-greet-txt b{font-size:clamp(19px,5.2vw,34px);font-weight:900;letter-spacing:.2px;color:#fff;text-shadow:0 2px 0 rgba(150,50,40,.35),0 0 16px rgba(255,240,200,.85);white-space:nowrap}",
    ".ny-greet-txt b span{color:#FFF1B8;margin-left:6px;font-size:.8em;letter-spacing:1px}",
    ".ny-greet-txt small{margin-top:5px;font-size:clamp(11px,3vw,14px);font-weight:700;color:#FFF8E6;text-shadow:0 1px 0 rgba(150,50,40,.3)}",
    ".ny-greet-art{position:relative;flex:0 0 auto;height:58px;display:inline-flex;align-items:flex-end}",
    ".ny-greet-art svg{height:100%;width:auto;display:block;overflow:visible;filter:drop-shadow(0 3px 4px rgba(120,40,30,.25))}",
    ".ny-greet-art.r{transform:scaleX(-1)}@media (max-width:520px){.ny-greet-cp .ny-greet-art{height:40px}.ny-greet-cp{gap:4px;padding:9px 6px}.ny-greet-cp .ny-greet-txt b{font-size:19px}.ny-greet-cp .ny-greet-txt small{font-size:11px}}",
    "@media (max-width:380px){.ny-greet-art{height:46px}.ny-greet{padding:10px 8px;gap:6px}}",
    ".ny-greet .ny-spk{position:absolute;color:#FFF3B0;font-style:normal;font-size:14px;text-shadow:0 0 8px #fff;animation:ny-tw 1.6s ease-in-out infinite alternate}",
    ".ny-greet .ny-spk.s2{animation-delay:-.8s}.ny-greet .ny-spk.s3{animation-delay:-.4s}",
    "@keyframes ny-tw{from{opacity:.25;transform:scale(.7)}to{opacity:1;transform:scale(1.15)}}",
    "html:not(.xmas) .ny-greet,html.ny-over .ny-greet{display:none!important}",
    "@media (prefers-reduced-motion:reduce){.ny-greet:before,.ny-greet .ny-spk{animation:none!important}}",
    /* --- confeti y serpentinas cayendo --- */
    "#ny-fall{position:fixed;inset:0;overflow:hidden;pointer-events:none!important;z-index:3}",
    "#ny-fall.behind{z-index:-1}",
    ".ny-drop{position:absolute;top:-24px;pointer-events:none!important;animation:ny-drop linear forwards;opacity:.95}",
    ".ny-drop.rib{border-radius:3px}",
    "@keyframes ny-drop{0%{transform:translate3d(0,-24px,0) rotate(0)}100%{transform:translate3d(var(--dx,20px),108vh,0) rotate(720deg)}}",
    "html.ny-over #ny-fall{display:none!important}",
    "@media (prefers-reduced-motion:reduce){#ny-fall{display:none!important}}",
    "html.xmas .xm-banner .xm-bl,html.xmas .xm-banner .xm-br{position:absolute;bottom:3px;margin:0;height:auto;z-index:1}",
    "html.xmas .xm-banner .xm-bl{left:8px}html.xmas .xm-banner .xm-br{right:8px}",
    "html.xmas .xm-banner .xm-bl .ny-art,html.xmas .xm-banner .xm-br .ny-art{height:52px}",
    "html.xmas .xm-banner b{padding:4px 70px 6px;font-size:clamp(20px,5.4vw,34px)}",
    "@media (max-width:420px){html.xmas .xm-banner .xm-bl{left:5px}html.xmas .xm-banner .xm-br{right:5px}html.xmas .xm-banner .xm-bl .ny-art,html.xmas .xm-banner .xm-br .ny-art{height:40px}html.xmas .xm-banner b{padding:4px 50px 6px;font-size:clamp(18px,5.6vw,24px)}}",
    "html.xmas .xm-banner .ny-mini.m1{left:auto;right:22%;top:-10px;width:34px;height:32px}html.xmas .xm-banner .ny-mini.m2{right:auto;left:22%;bottom:-6px;width:28px;height:26px}",
    ".ny-greet{padding-left:84px;padding-right:84px}",
    ".ny-greet .ny-greet-art{position:absolute;bottom:6px;height:56px}",
    ".ny-greet .ny-greet-art.l{left:10px}.ny-greet .ny-greet-art.r{right:10px}",
    ".ny-greet-txt{max-width:100%}",
    ".ny-greet-txt b{white-space:normal;text-wrap:balance}",
    ".ny-greet-txt b span{white-space:nowrap}",
    "@media (max-width:520px){.ny-greet{padding-left:62px;padding-right:62px}.ny-greet .ny-greet-art{height:44px;bottom:8px}.ny-greet .ny-greet-art.l{left:6px}.ny-greet .ny-greet-art.r{right:6px}.ny-greet-txt b{font-size:20px}}",
    "@media (max-width:380px){.ny-greet{padding-left:54px;padding-right:54px}.ny-greet .ny-greet-art{height:38px}.ny-greet-txt b{font-size:18px}}",
    ".ny-greet .ny-mini{filter:drop-shadow(0 0 3px rgba(255,255,255,.9))}",
    ".ny-greet .ny-mini.m1{left:auto;right:19%;top:-4px;width:40px;height:38px}.ny-greet .ny-mini.m2{right:auto;left:19%;bottom:-4px;width:30px;height:28px}",
    "html.xmas .xm-banner .ny-mini{filter:drop-shadow(0 0 3px rgba(255,255,255,.9))}",
    "html.xmas .xm-banner .ny-mini.m1{right:17%;top:-6px;width:40px;height:38px}html.xmas .xm-banner .ny-mini.m2{left:17%;bottom:-4px;width:30px;height:28px}",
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
      '<g class="ny-burst ' + (cls || "") + '"><circle cx="30" cy="26" r="24" fill="url(#' + g + ')"/>' + burst(30, 26, 20, "#FFFFFF", 12) + '</g>' +
      '<g class="ny-burst d2">' + burst(52, 44, 8, "#FFF3B0", 8) + '</g></svg>';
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


  // ---------- saludo "¡Feliz Año Nuevo 2027!" dentro del panel ----------
  function champSvg() {
    return '<svg viewBox="0 0 70 64" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M30 6h12l-1.5 24a4.5 4.5 0 01-9 0z" fill="#2E9E5B" stroke="#1F7A44" stroke-width="1.2"/>' +
      '<path d="M30.5 12h11l-.4 6h-10.2z" fill="#FFD166"/>' +
      '<path d="M36 35v18M29 55h14" stroke="#FFE08A" stroke-width="2.4" stroke-linecap="round"/>' +
      '<g transform="rotate(16 50 30)"><path d="M44 8h11l-1.3 22a4.2 4.2 0 01-8.4 0z" fill="#F7C948" stroke="#D99A1E" stroke-width="1.2"/><path d="M49.5 34v17M44 53h11" stroke="#FFE08A" stroke-width="2.2" stroke-linecap="round"/></g>' +
      '<circle cx="24" cy="10" r="2" fill="#fff"/><circle cx="20" cy="4" r="1.4" fill="#FFF1B8"/><circle cx="27" cy="2" r="1.2" fill="#fff"/>' +
      '<path d="M62 42l2 4 4 2-4 2-2 4-2-4-4-2 4-2z" fill="#FFF1B8"/></svg>';
  }
  function balloonArtSvg() {
    return '<svg viewBox="0 0 70 64" xmlns="http://www.w3.org/2000/svg">' +
      '<ellipse cx="20" cy="20" rx="12" ry="15" fill="#FF4F81"/><ellipse cx="16" cy="14" rx="3" ry="5" fill="#fff" opacity=".55"/><path d="M20 35l-2 3h4z" fill="#D6336C"/><path d="M20 38q-4 10 1 24" stroke="#FFE8C8" stroke-width="1.2" fill="none"/>' +
      '<ellipse cx="42" cy="15" rx="11" ry="14" fill="#FFD166" stroke="#E0A93A" stroke-width="1"/><ellipse cx="38" cy="10" rx="3" ry="4.5" fill="#fff" opacity=".6"/><path d="M42 29l-2 3h4z" fill="#D99A1E"/><path d="M42 32q5 12-1 30" stroke="#FFE8C8" stroke-width="1.2" fill="none"/>' +
      '<ellipse cx="58" cy="26" rx="9" ry="11" fill="#7C5CFF"/><path d="M58 37l-1.6 2.6h3.2z" fill="#5B3FD6"/><path d="M58 40q-3 9 1 22" stroke="#FFE8C8" stroke-width="1.2" fill="none"/>' +
      '<path d="M6 46l1.6 3.4 3.6.4-2.7 2.4.8 3.6L6 54l-3.3 1.8.8-3.6L.8 49.8l3.6-.4z" fill="#FFF1B8"/></svg>';
  }
  function greetHtml() {
    return '<span class="ny-greet-art l">' + balloonArtSvg() + '</span>' +
      '<span class="ny-greet-txt"><b>¡Feliz Año Nuevo <span>2027</span>!</b><small>✨ MacroRD te desea un año lleno de éxitos 🥂</small></span>' +
      '<span class="ny-greet-art r">' + champSvg() + '</span>' +
      miniFw("m1") + miniFw("m2") +
      '<i class="ny-spk" style="left:38%;top:6px">✦</i><i class="ny-spk s2" style="right:34%;bottom:5px">✧</i><i class="ny-spk s3" style="left:8%;bottom:6px">⋆</i>';
  }
  function mkGreet(extra) {
    var g = doc.createElement("div");
    g.className = "ny-greet" + (extra ? " " + extra : "");
    g.setAttribute("aria-hidden", "true");
    g.innerHTML = greetHtml();
    return g;
  }
  function miniFw(cls) {
    return '<span class="ny-mini ' + cls + '">' + fwSvg(cls === "m2" ? "d2" : "") + '</span>';
  }
  function decorateBanner() {
    var b = doc.querySelector(".xm-banner");
    if (!b || b.getAttribute("data-nyd") === "1") return;
    b.setAttribute("data-nyd", "1");
    var bl = b.querySelector(".xm-bl"), br = b.querySelector(".xm-br");
    if (bl && !bl.querySelector(".ny-art")) bl.innerHTML = '<span class="ny-art xm-art">' + balloonArtSvg() + '</span>';
    if (br && !br.querySelector(".ny-art")) br.innerHTML = '<span class="ny-art xm-art">' + champSvg() + '</span>';
    if (bl && bl.querySelector(".ny-art") && !bl.querySelector("svg") ) bl.innerHTML = '<span class="ny-art xm-art">' + balloonArtSvg() + '</span>';
    b.insertAdjacentHTML("beforeend", miniFw("m1") + miniFw("m2"));
  }
  function ensureGreetings() {
    if (seasonOver()) return;
    var dash = doc.getElementById("v-dash");
    if (dash && !dash.querySelector(":scope > .ny-greet")) dash.insertBefore(mkGreet("ny-greet-dash"), dash.firstChild);
    var adm = doc.getElementById("v-admin");
    if (adm && !adm.querySelector(":scope > .ny-greet")) adm.insertBefore(mkGreet("ny-greet-admin"), adm.firstChild);
    var heads = doc.querySelectorAll("#mrd-client-plan-modal .mrd-cp-head");
    for (var i = 0; i < heads.length; i++) {
      var h = heads[i];
      if (h.parentNode && !h.parentNode.querySelector(":scope > .ny-greet")) h.parentNode.insertBefore(mkGreet("ny-greet-cp"), h.nextSibling);
    }
  }

  // ---------- confeti / serpentinas cayendo (suave) ----------
  var fallHost = null, fallTimer = 0;
  function dropSome() {
    if (!fallHost || doc.hidden || reduced() || seasonOver()) return;
    var W = w.innerWidth, narrow = W < 600;
    var n = narrow ? 4 : 8;
    var app = appRect();
    if (fallHost) fallHost.classList.add("behind");
    for (var i = 0; i < n; i++) {
      var x;
      if (!narrow && app && mode === "behind") {
        var gl = app.left, gr = W - app.right;
        x = rnd() < 0.5 ? rnd() * Math.max(10, gl - 8) : app.right + 8 + rnd() * Math.max(10, gr - 16);
      } else x = rnd() * (W - 10);
      var d = doc.createElement("i");
      var kind = rnd();
      d.className = "ny-drop" + (kind < 0.6 ? " rib" : "");
      var col = PAL[Math.floor(rnd() * PAL.length)];
      var size = 6 + rnd() * 5;
      if (kind < 0.6) { d.style.width = (4 + rnd() * 3) + "px"; d.style.height = (11 + rnd() * 8) + "px"; d.style.background = col; }
      else if (kind < 0.85) { d.style.width = size + "px"; d.style.height = size + "px"; d.style.borderRadius = "50%"; d.style.background = col; }
      else { d.style.width = (size + 3) + "px"; d.style.height = (size + 3) + "px"; d.style.background = "#F5B700"; d.style.clipPath = "polygon(50% 0,61% 35%,98% 35%,68% 57%,79% 91%,50% 70%,21% 91%,32% 57%,2% 35%,39% 35%)"; }
      if (narrow) d.style.opacity = "0.8";
      d.style.left = Math.round(x) + "px";
      d.style.setProperty("--dx", Math.round((rnd() - 0.5) * 80) + "px");
      var dur = 5.5 + rnd() * 3.5;
      d.style.animationDuration = dur.toFixed(1) + "s";
      fallHost.appendChild(d);
      (function (el, ms) { w.setTimeout(function () { el.remove(); }, ms); })(d, dur * 1000 + 300);
    }
  }
  function startFall() {
    if (reduced() || fallHost) return;
    fallHost = add("div", "");
    fallHost.id = "ny-fall";
    dropSome();
    fallTimer = w.setInterval(dropSome, 1600);
  }
  function stopFall() {
    w.clearInterval(fallTimer); fallTimer = 0;
    fallHost = null;
  }

  // ---------- textos: banner y menú ----------
  function relabel() {
    ensureGreetings();
    decorateBanner();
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
  // Cohetes que suben con estela y explotan en rayos de colores.
  // Escritorio: detrás del contenido, en los márgenes laterales libres.
  // Móvil (sin márgenes): encima, pero se recorta todo lo que cae sobre texto, campos, botones e imágenes.
  var PAL = ["#E11D48", "#F97316", "#D946EF", "#2563EB", "#16A34A", "#DB2777", "#9333EA", "#EA580C", "#0891B2", "#CA8A04"];
  var mode = "behind", spots = [], spotIdx = 0, maskRects = [], maskAt = 0, flashes = [];
  function pick() { return PAL[Math.floor(rnd() * PAL.length)]; }

  function appRect() {
    var app = doc.getElementById("app");
    if (!app) return null;
    var r = app.getBoundingClientRect();
    return r.width > 0 ? r : null;
  }
  function computeLayout() {
    var W = w.innerWidth, H = w.innerHeight;
    var r = appRect();
    var gl = r ? r.left : 0, gr = r ? W - r.right : 0;
    spots = [];
    mode = "behind";
    if (gl >= 110 && gr >= 110) {
      var rad = Math.max(60, Math.min(150, Math.min(gl, gr) / 2 - 14));
      var ys = [0.2, 0.46, 0.72];
      for (var i = 0; i < ys.length; i++) {
        spots.push({ x: gl / 2, y: H * ys[i], r: rad });
        spots.push({ x: r.right + gr / 2, y: H * ys[(i + 1) % 3], r: rad });
      }
    } else {
      // móvil: fuegos detrás de las tarjetas; se asoman por los bordes y espacios
      var rm = Math.max(60, Math.min(84, W * 0.2));
      spots.push({ x: 6, y: H * 0.30, r: rm });
      spots.push({ x: W - 6, y: H * 0.42, r: rm });
      spots.push({ x: 6, y: H * 0.66, r: rm });
      spots.push({ x: W - 6, y: H * 0.78, r: rm });
    }
    if (canvas) {
      canvas.style.zIndex = "-1";
      doc.documentElement.classList.toggle("ny-front", mode === "front");
    }
  }
  function collectMask() {
    maskRects = [];
    if (mode !== "front") return;
    var app = doc.body;
    var H = w.innerHeight, W = w.innerWidth;
    function push(rc, pad) {
      if (!rc || rc.width < 1 || rc.height < 1) return;
      if (rc.bottom < 0 || rc.top > H || rc.right < 0 || rc.left > W) return;
      maskRects.push([rc.left - pad, rc.top - pad, rc.right + pad, rc.bottom + pad]);
    }
    try {
      var tw = doc.createTreeWalker(app, NodeFilter.SHOW_TEXT, null);
      var n;
      while ((n = tw.nextNode())) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        var pe = n.parentElement;
        if (!pe || !pe.getClientRects().length) continue;
        var rg = doc.createRange();
        rg.selectNodeContents(n);
        push(rg.getBoundingClientRect(), 4);
      }
    } catch (e) {}
    var els = doc.querySelectorAll("input,button,img,iframe,svg,select,textarea,a.btn,.btn,.menu,.modal,.sweet,.gate,.topstripe,.tabs,.tabbar,nav");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (el.closest && el.closest("[hidden]")) continue;
      if (!el.getClientRects().length) continue;
      push(el.getBoundingClientRect(), 3);
    }
  }
  function applyMask() {
    if (mode !== "front" || !maskRects.length) return;
    ctx.save();
    ctx.globalCompositeOperation = "destination-out";
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#000";
    for (var i = 0; i < maskRects.length; i++) {
      var m = maskRects[i];
      ctx.fillRect(m[0], m[1], m[2] - m[0], m[3] - m[1]);
    }
    ctx.restore();
  }

  function sizeCanvas() {
    if (!canvas) return;
    dpr = Math.min(2, w.devicePixelRatio || 1);
    canvas.width = Math.round(w.innerWidth * dpr);
    canvas.height = Math.round(w.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    computeLayout();
    maskAt = 0;
  }
  function launch() {
    if (!spots.length) computeLayout();
    var H = w.innerHeight;
    var sp = spots[spotIdx % spots.length];
    spotIdx += 1 + (rnd() < 0.5 ? 1 : 0);
    var tx = sp.x + (rnd() - 0.5) * sp.r * 0.5;
    var ty = sp.y + (rnd() - 0.5) * sp.r * 0.4;
    var sy = Math.min(H + 10, ty + H * 0.32);
    rockets.push({
      x: tx + (rnd() - 0.5) * 16, y: sy, sx: tx, tx: tx, ty: ty,
      vy: -(sy - ty) / 42, color: pick(), color2: pick(), rad: sp.r
    });
  }
  function explode(r) {
    var n = mode === "front" ? 30 : 40;
    var reach = r.rad;
    for (var i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / n + rnd() * 0.12;
      var sp = (reach / 24) * (0.82 + rnd() * 0.3);
      sparks.push({ x: r.tx, y: r.ty, px: r.tx, py: r.ty, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, decay: 0.008 + rnd() * 0.003, color: i % 4 === 0 ? r.color2 : r.color, color2: r.color2 });
    }
    // anillo interior de otro color
    for (var j = 0; j < Math.round(n / 2); j++) {
      var a2 = (Math.PI * 2 * j) / (n / 2) + 0.1;
      var sp2 = (reach / 24) * (0.42 + rnd() * 0.14);
      sparks.push({ x: r.tx, y: r.ty, px: r.tx, py: r.ty, vx: Math.cos(a2) * sp2, vy: Math.sin(a2) * sp2, life: 1, decay: 0.010 + rnd() * 0.003, color: r.color2, color2: r.color });
    }
    flashes.push({ x: r.tx, y: r.ty, life: 1, r: reach * 0.45, color: r.color });
    for (var k = 0; k < (mode === "front" ? 5 : 8); k++) {
      conf.push({ x: r.tx + (rnd() - 0.5) * 30, y: r.ty + (rnd() - 0.5) * 20, vx: (rnd() - 0.5) * 1.2, vy: 0.4 + rnd() * 0.8, rot: rnd() * 6.28, vr: (rnd() - 0.5) * 0.2, life: 1, color: pick(), w: 4 + rnd() * 3, h: 7 + rnd() * 4 });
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
    if (t > maskAt) { computeLayout(); collectMask(); maskAt = t + 400; }
    ctx.clearRect(0, 0, W, H);
    if (t > nextLaunch) {
      launch();
      if (mode === "behind" && rnd() < 0.6) launch();
      nextLaunch = t + (mode === "front" ? 1100 : 900) + rnd() * 1200;
    }
    var lw = mode === "front" ? 4.2 : 5;
    ctx.lineCap = "round";
    for (var i = rockets.length - 1; i >= 0; i--) {
      var r = rockets[i];
      r.x += (r.tx - r.x) * 0.04 * dt;
      r.y += r.vy * dt;
      var tail = 46;
      var g = ctx.createLinearGradient(r.x, r.y, r.x, r.y + tail);
      g.addColorStop(0, r.color);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = g;
      ctx.lineWidth = lw * 0.8;
      ctx.beginPath(); ctx.moveTo(r.x, r.y); ctx.lineTo(r.x + (r.sx - r.x) * 0.3, r.y + tail); ctx.stroke();
      ctx.fillStyle = "#FFF7D6";
      ctx.beginPath(); ctx.arc(r.x, r.y, lw * 0.9, 0, 6.2832); ctx.fill();
      if (r.y <= r.ty) { explode(r); rockets.splice(i, 1); }
    }
    for (var f = flashes.length - 1; f >= 0; f--) {
      var fl = flashes[f];
      fl.life -= 0.06 * dt;
      if (fl.life <= 0) { flashes.splice(f, 1); continue; }
      var fg = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, fl.r);
      fg.addColorStop(0, "rgba(255,255,255," + (0.85 * fl.life).toFixed(3) + ")");
      fg.addColorStop(0.35, fl.color);
      fg.addColorStop(1, "rgba(255,255,255,0)");
      ctx.globalAlpha = fl.life;
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(fl.x, fl.y, fl.r, 0, 6.2832); ctx.fill();
    }
    for (var s = sparks.length - 1; s >= 0; s--) {
      var p = sparks[s];
      p.px = p.x; p.py = p.y;
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 0.03 * dt; p.vx *= 0.972; p.vy *= 0.972;
      p.life -= p.decay * dt;
      if (p.life <= 0) { sparks.splice(s, 1); continue; }
      var lf = Math.max(0, p.life);
      // estela: desde un punto anterior hacia la posición actual
      var bx = p.x - (p.x - p.px) * 3.2, by = p.y - (p.y - p.py) * 3.2;
      ctx.globalAlpha = Math.min(1, lf * 1.3);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = lw * (0.45 + 0.55 * lf);
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(p.x, p.y); ctx.stroke();
      ctx.fillStyle = lf > 0.6 ? "#FFFFFF" : p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, lw * 0.55, 0, 6.2832); ctx.fill();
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
    applyMask();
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
      computeLayout();
      startFall();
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
    rockets = []; sparks = []; conf = []; flashes = [];
    stopFall();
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
      s.style.background = PAL_SOFT[a % PAL_SOFT.length];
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
