(function () {
  "use strict";
  // MacroRD · Aviso de buenos días con un versículo bíblico (Reina-Valera 1909, dominio público).
  // Se muestra una vez al día, solo en la mañana (5:00 a 11:59 hora local) y solo con sesión iniciada.
  var doc = document;
  var IS_BROWSER = !!document.getElementById("app-shell");
  var K_ON = "mr-morning-on";
  var K_SHOWN = "mr-morning-shown";
  var START_H = 5, END_H = 12;

  var VERSES = [
    {
      "t": "Este es el día que hizo Jehová: nos gozaremos y alegraremos en él.",
      "r": "Salmos 118:24"
    },
    {
      "t": "Jehová es mi pastor; nada me faltará.",
      "r": "Salmos 23:1"
    },
    {
      "t": "Dios es nuestro amparo y fortaleza, nuestro pronto auxilio en las tribulaciones.",
      "r": "Salmos 46:1"
    },
    {
      "t": "Hazme oir por la mañana tu misericordia, porque en ti he confiado: hazme saber el camino por donde ande, porque á ti he alzado mi alma.",
      "r": "Salmos 143:8"
    },
    {
      "t": "No temas, que yo soy contigo; no desmayes, que yo soy tu Dios que te esfuerzo: siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia.",
      "r": "Isaías 41:10"
    },
    {
      "t": "Mas los que esperan á Jehová tendrán nuevas fuerzas; levantarán las alas como águilas; correrán, y no se cansarán; caminarán, y no se fatigarán.",
      "r": "Isaías 40:31"
    },
    {
      "t": "Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis.",
      "r": "Jeremías 29:11"
    },
    {
      "t": "Es por la misericordia de Jehová que no somos consumidos, porque nunca decayeron sus misericordias. Nuevas son cada mañana; grande es tu fidelidad.",
      "r": "Lamentaciones 3:22-23"
    },
    {
      "t": "Por nada estéis afanosos; sino sean notorias vuestras peticiones delante de Dios en toda oración y ruego, con hacimiento de gracias. Y la paz de Dios, que sobrepuja todo entendimiento, guardará vuestros corazones y vuestros entendimientos en Cristo Jesús.",
      "r": "Filipenses 4:6-7"
    },
    {
      "t": "Todo lo puedo en Cristo que me fortalece.",
      "r": "Filipenses 4:13"
    },
    {
      "t": "Mi Dios, pues, suplirá todo lo que os falta conforme á sus riquezas en gloria en Cristo Jesús.",
      "r": "Filipenses 4:19"
    },
    {
      "t": "Fíate de Jehová de todo tu corazón, y no estribes en tu prudencia. Reconócelo en todos tus caminos, y él enderezará tus veredas.",
      "r": "Proverbios 3:5-6"
    },
    {
      "t": "Mira que te mando que te esfuerces y seas valiente: no temas ni desmayes, porque Jehová tu Dios será contigo en donde quiera que fueres.",
      "r": "Josué 1:9"
    },
    {
      "t": "Esforzaos y cobrad ánimo; no temáis, ni tengáis miedo de ellos: que Jehová tu Dios es el que va contigo: no te dejará ni te desamparará.",
      "r": "Deuteronomio 31:6"
    },
    {
      "t": "Y el Dios de esperanza os llene de todo gozo y paz creyendo, para que abundéis en esperanza por la virtud del Espíritu Santo.",
      "r": "Romanos 15:13"
    },
    {
      "t": "Y sabemos que á los que á Dios aman, todas las cosas les ayudan á bien, es á saber, á los que conforme al propósito son llamados.",
      "r": "Romanos 8:28"
    },
    {
      "t": "Porque un momento será su furor; mas en su voluntad está la vida: por la tarde durará el lloro, y á la mañana vendrá la alegría.",
      "r": "Salmos 30:5"
    },
    {
      "t": "Alzaré mis ojos á los montes, de donde vendrá mi socorro. Mi socorro viene de Jehová, que hizo los cielos y la tierra.",
      "r": "Salmos 121:1-2"
    },
    {
      "t": "Jehová te bendiga, y te guarde: Haga resplandecer Jehová su rostro sobre ti, y haya de ti misericordia: Jehová alce á ti su rostro, y ponga en ti paz.",
      "r": "Números 6:24-26"
    },
    {
      "t": "Encomienda á Jehová tu camino, y espera en él; y él hará.",
      "r": "Salmos 37:5"
    },
    {
      "t": "Echa sobre Jehová tu carga, y él te sustentará; no dejará para siempre caído al justo.",
      "r": "Salmos 55:22"
    },
    {
      "t": "Venid á mí todos los que estáis trabajados y cargados, que yo os haré descansar.",
      "r": "Mateo 11:28"
    },
    {
      "t": "La paz os dejo, mi paz os doy: no como el mundo la da, yo os la doy. No se turbe vuestro corazón, ni tenga miedo.",
      "r": "Juan 14:27"
    },
    {
      "t": "Echando toda vuestra solicitud en él, porque él tiene cuidado de vosotros.",
      "r": "1 Pedro 5:7"
    },
    {
      "t": "Dad gracias en todo; porque esta es la voluntad de Dios para con vosotros en Cristo Jesús.",
      "r": "1 Tesalonicenses 5:18"
    },
    {
      "t": "Me mostrarás la senda de la vida: hartura de alegrías hay con tu rostro; deleites en tu diestra para siempre.",
      "r": "Salmos 16:11"
    },
    {
      "t": "De tal manera que digamos confiadamente: El Señor es mi ayudador; no temeré lo que me hará el hombre.",
      "r": "Hebreos 13:6"
    },
    {
      "t": "Gustad, y ved que es bueno Jehová: dichoso el hombre que confiará en él.",
      "r": "Salmos 34:8"
    },
    {
      "t": "Jehová en medio de ti, poderoso, él salvará; gozaráse sobre ti con alegría, callará de amor, se regocijará sobre ti con cantar.",
      "r": "Sofonías 3:17"
    },
    {
      "t": "Jehová es mi fortaleza y mi escudo: en él esperó mi corazón, y fuí ayudado; por lo que se gozó mi corazón, y con mi canción le alabaré.",
      "r": "Salmos 28:7"
    },
    {
      "t": "Sácianos presto de tu misericordia: y cantaremos y nos alegraremos todos nuestros días.",
      "r": "Salmos 90:14"
    },
    {
      "t": "Bendice, alma mía á Jehová, y no olvides ninguno de sus beneficios.",
      "r": "Salmos 103:2"
    },
    {
      "t": "Encomienda á Jehová tus obras, y tus pensamientos serán afirmados.",
      "r": "Proverbios 16:3"
    },
    {
      "t": "El da esfuerzo al cansado, y multiplica las fuerzas al que no tiene ningunas.",
      "r": "Isaías 40:29"
    }
  ];

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function enabled() { return ls(K_ON) !== "0"; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function dayKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function dayNum(d) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }
  function isMorning(d) { var h = d.getHours(); return h >= START_H && h < END_H; }
  function verseFor(d) { var n = VERSES.length; return VERSES[((dayNum(d) % n) + n) % n]; }

  function loggedIn() {
    if (IS_BROWSER) {
      var s = doc.getElementById("app-shell");
      return !!s && !s.classList.contains("hidden");
    }
    var d = doc.getElementById("v-dash"), a = doc.getElementById("v-admin");
    if (!((d && !d.hidden) || (a && !a.hidden))) return false;
    var wel = doc.getElementById("wel");
    if (wel && !wel.hidden) return false; // esperar a que termine la bienvenida
    return true;
  }

  var CSS_PANEL = [
    "#mr-morning{position:fixed;top:calc(10px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);z-index:25;width:min(420px,calc(100vw - 20px));box-sizing:border-box;",
    "background:linear-gradient(160deg,#fffdf9,#fff3e3);color:#4A2F3C;border:1.5px solid #F7C98A;border-radius:20px;box-shadow:0 14px 36px #4a2f3c33;padding:14px 16px 14px;",
    "font-family:Nunito,system-ui,sans-serif;animation:mrMorningIn .35s ease-out}",
    "@keyframes mrMorningIn{from{opacity:0;transform:translate(-50%,-14px)}to{opacity:1;transform:translate(-50%,0)}}",
    "#mr-morning .mm-head{display:flex;align-items:center;gap:8px;margin:0 28px 6px 0}",
    "#mr-morning .mm-ico{font-size:24px;line-height:1}",
    "#mr-morning .mm-title{font-family:Fredoka,Nunito,sans-serif;font-weight:700;font-size:20px;color:#E8861A;margin:0}",
    "#mr-morning .mm-verse{margin:4px 0 4px;font-size:15px;line-height:1.45;font-weight:600}",
    "#mr-morning .mm-ref{margin:0;font-size:13px;font-weight:800;color:#8C7380}",
    "#mr-morning .mm-x{position:absolute;top:8px;right:8px;width:32px;height:32px;border:0;border-radius:50%;background:#fff3e8;color:#4A2F3C;font-size:18px;font-weight:800;cursor:pointer;line-height:1}",
    "#mr-morning .mm-ok{margin-top:10px;width:100%;border:0;border-radius:14px;padding:10px 14px;font:800 15px Nunito,sans-serif;color:#fff;background:linear-gradient(90deg,#F7A440,#FF8FB1);cursor:pointer}",
    "#menu button[data-act=morning]{white-space:nowrap}"
  ].join("");

  var CSS_BROWSER = [
    "#mr-morning{position:fixed;top:64px;right:18px;z-index:9000;width:min(380px,calc(100vw - 36px));box-sizing:border-box;",
    "background:var(--bg-card,var(--card-bg,#ffffff));color:var(--text-main,var(--text,#1f2333));border:1px solid var(--border,#e3e6ef);border-radius:16px;",
    "box-shadow:0 16px 40px rgba(0,0,0,.28);padding:16px 16px 14px;font-family:Inter,system-ui,sans-serif;animation:mrMorningIn .35s ease-out}",
    "@keyframes mrMorningIn{from{opacity:0;transform:translateY(-12px)}to{opacity:1;transform:translateY(0)}}",
    "#mr-morning .mm-head{display:flex;align-items:center;gap:8px;margin:0 28px 8px 0}",
    "#mr-morning .mm-ico{font-size:24px;line-height:1}",
    "#mr-morning .mm-title{font-weight:700;font-size:19px;margin:0;color:var(--accent,#6366F1)}",
    "#mr-morning .mm-verse{margin:4px 0 6px;font-size:14px;line-height:1.5}",
    "#mr-morning .mm-ref{margin:0;font-size:12.5px;font-weight:600;opacity:.75}",
    "#mr-morning .mm-x{position:absolute;top:8px;right:8px;width:30px;height:30px;border:0;border-radius:50%;background:transparent;color:inherit;opacity:.7;font-size:18px;cursor:pointer;line-height:1}",
    "#mr-morning .mm-x:hover{opacity:1}",
    "#mr-morning .mm-ok{margin-top:12px;width:100%;border:0;border-radius:10px;padding:9px 14px;font:600 13.5px Inter,sans-serif;color:#fff;background:var(--accent,#6366F1);cursor:pointer}"
  ].join("");

  function injectCss() {
    if (doc.getElementById("mr-morning-css")) return;
    var st = doc.createElement("style");
    st.id = "mr-morning-css";
    st.textContent = IS_BROWSER ? CSS_BROWSER : CSS_PANEL;
    (doc.head || doc.documentElement).appendChild(st);
  }

  var current = null;
  function hide() { if (current && current.parentNode) current.parentNode.removeChild(current); current = null; }

  function show(d) {
    if (current) return;
    injectCss();
    var v = verseFor(d);
    var box = doc.createElement("div");
    box.id = "mr-morning";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Buenos días");
    var head = doc.createElement("div"); head.className = "mm-head";
    var ico = doc.createElement("span"); ico.className = "mm-ico"; ico.textContent = "☀️"; ico.setAttribute("aria-hidden", "true");
    var title = doc.createElement("p"); title.className = "mm-title"; title.textContent = "¡Buenos días!";
    head.appendChild(ico); head.appendChild(title);
    var verse = doc.createElement("p"); verse.className = "mm-verse"; verse.textContent = "“" + v.t + "”";
    var ref = doc.createElement("p"); ref.className = "mm-ref"; ref.textContent = v.r + " · Reina-Valera 1909";
    var x = doc.createElement("button"); x.type = "button"; x.className = "mm-x"; x.setAttribute("aria-label", "Cerrar"); x.textContent = "×";
    var ok = doc.createElement("button"); ok.type = "button"; ok.className = "mm-ok"; ok.textContent = "¡Amén!";
    function close() { lsSet(K_SHOWN, dayKey(new Date())); hide(); }
    x.onclick = close; ok.onclick = close;
    box.appendChild(x); box.appendChild(head); box.appendChild(verse); box.appendChild(ref); box.appendChild(ok);
    doc.body.appendChild(box);
    current = box;
    lsSet(K_SHOWN, dayKey(d)); // una sola vez al día
  }

  function check() {
    var now = new Date();
    if (current) {
      if (!enabled() || !loggedIn() || !isMorning(now)) hide();
      return;
    }
    if (!enabled() || !loggedIn() || !isMorning(now)) return;
    if (ls(K_SHOWN) === dayKey(now)) return;
    show(now);
  }

  // ---------- interruptor ----------
  function labelText(on) { return "☀️ Buenos días con versículo: " + (on ? "ON" : "OFF"); }
  function syncToggle() {
    var on = enabled();
    var b = doc.querySelector('#menu button[data-act="morning"]');
    if (b) b.textContent = labelText(on);
    var c = doc.getElementById("set-morning");
    if (c) c.checked = on;
  }
  function setEnabled(on) {
    lsSet(K_ON, on ? "1" : "0");
    if (!on) hide();
    syncToggle();
    check();
  }

  function addPanelMenuItem() {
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

  function addBrowserSetting() {
    var x = doc.getElementById("set-xmas");
    if (!x || doc.getElementById("set-morning")) return;
    var row = x.closest("label") || x.parentNode;
    var lab = doc.createElement("label");
    lab.className = "switch-row";
    var sp = doc.createElement("span");
    sp.textContent = "Buenos días con versículo bíblico (una vez al día, en la mañana)";
    var inp = doc.createElement("input");
    inp.type = "checkbox"; inp.id = "set-morning"; inp.checked = enabled();
    lab.appendChild(sp); lab.appendChild(inp);
    row.parentNode.insertBefore(lab, row.nextSibling);
    inp.addEventListener("change", function () { setEnabled(inp.checked); });
  }

  function init() {
    injectCss();
    if (IS_BROWSER) addBrowserSetting(); else addPanelMenuItem();
    syncToggle();
    check();
    setInterval(check, 20000);
    doc.addEventListener("visibilitychange", function () { if (!doc.hidden) check(); });
    w_addStorage();
  }
  function w_addStorage() {
    try { window.addEventListener("storage", function (e) { if (e.key === K_ON || e.key === K_SHOWN) { syncToggle(); check(); } }); } catch (e) {}
  }

  window.MrMorning = { check: check, verses: VERSES, verseFor: verseFor, enabled: enabled, setEnabled: setEnabled };

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init); else init();
})();
