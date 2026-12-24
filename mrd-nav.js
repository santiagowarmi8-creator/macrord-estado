/**
 * MacroRD Browser — Pestaña "Navegadores" para Panel Admin de ghostdr.app
 * Aislada: no toca "Actualizar bot", versions.json, descargas ni /bot/lic.
 * Soporta planes (Básico $25/10, Pro $50/20, Premium $100/40), gracia 24h,
 * renovaciones (+7d/+30d), bloqueo/desbloqueo, control persistente de PCs
 * (X / Y PCs, hostnames, quitar PC individual, resetear PCs), broadcast y renewUrl.
 */
(function initGhostDrNavegadoresTab(globalScope) {
  const DEFAULT_WORKER = 'https://ghostrd-codigos.santiagowarmi8.workers.dev';
  const PLANS = {
    basico: { id: 'basico', name: 'Básico', max: 10, price: 25 },
    pro: { id: 'pro', name: 'Pro', max: 20, price: 50 },
    premium: { id: 'premium', name: 'Premium', max: 40, price: 100 },
  };
  const GRACE_MS = 24 * 60 * 60 * 1000;

  function getWorkerBase() {
    const inp = typeof document !== 'undefined' && document.getElementById('set-url');
    const v = inp && inp.value ? String(inp.value).trim().replace(/\/+$/, '') : '';
    return v || DEFAULT_WORKER;
  }

  function getAdminSecret() {
    const inp = typeof document !== 'undefined' && document.getElementById('set-secret');
    return inp && inp.value ? String(inp.value).trim() : '';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  function b64u(buf) {
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function hex(buf) {
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function sha256Hex(str) {
    const enc = new TextEncoder();
    return hex(await crypto.subtle.digest('SHA-256', enc.encode(str)));
  }

  async function hmacB64u(secret, msg) {
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
  }

  function randomNonce() {
    const a = new Uint8Array(12);
    crypto.getRandomValues(a);
    return hex(a);
  }

  async function callMrdAdmin(authOpt, payload) {
    const op = String((payload && payload.op) || 'list');
    const p = {};
    if (payload) {
      for (const [k, v] of Object.entries(payload)) {
        if (k !== 'op' && k !== 'at') p[k] = v;
      }
    }
    const body = { op, p };
    const secret = (typeof authOpt === 'object' && authOpt && authOpt.adminSecret) || getAdminSecret();
    const token = typeof authOpt === 'string' ? authOpt : (authOpt && authOpt.adminToken) || '';

    if (secret) {
      const ts = Date.now();
      const nonce = randomNonce();
      const pHash = await sha256Hex(JSON.stringify(p));
      const sig = await hmacB64u(secret, ['mrw1', 'mrd', op, pHash, ts, nonce].join('|'));
      body.ts = ts;
      body.nonce = nonce;
      body.sig = sig;
    } else if (token) {
      body.at = token;
    } else {
      throw new Error('Inicia sesión como administrador (clave ADMIN_SECRET no disponible todavía).');
    }

    const res = await fetch(getWorkerBase() + '/mrd/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || data.why || ('HTTP ' + res.status));
    }
    return data;
  }

  function statusBadge(rec, nowMs) {
    if (rec.disabled || rec.locked) return { label: 'Bloqueado', cls: 'mrd-b-red', state: 'locked' };
    if (!rec.subEnd) return { label: 'Activo', cls: 'mrd-b-green', state: 'active' };
    if (nowMs <= rec.subEnd) {
      const days = Math.ceil((rec.subEnd - nowMs) / 86400000);
      return {
        label: days <= 3 ? ('Vence en ' + days + 'd') : ('Activo · ' + days + 'd'),
        cls: days <= 3 ? 'mrd-b-amber' : 'mrd-b-green',
        state: days <= 3 ? 'expiring' : 'active',
      };
    }
    if (nowMs <= rec.subEnd + GRACE_MS) {
      const hrs = Math.max(1, Math.ceil((rec.subEnd + GRACE_MS - nowMs) / 3600000));
      return { label: 'Gracia ' + hrs + 'h', cls: 'mrd-b-amber', state: 'grace' };
    }
    return { label: 'Bloqueado (+24h)', cls: 'mrd-b-red', state: 'locked' };
  }

  function fmtDateShort(ms) {
    if (!ms) return '—';
    try { return new Date(Number(ms)).toLocaleDateString('es-DO', { day: '2-digit', month: 'short', year: 'numeric' }); }
    catch { return new Date(Number(ms)).toISOString().slice(0, 10); }
  }

  function fmtRelTime(ms) {
    if (!ms) return '';
    const diff = Math.max(0, Date.now() - Number(ms));
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'ahora';
    if (m < 60) return 'hace ' + m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return 'hace ' + h + 'h';
    return 'hace ' + Math.floor(h / 24) + 'd';
  }

  async function syncBillApplyToBrowser(authOpt, { uid, username, subEndMs, plan }) {
    return callMrdAdmin(authOpt, {
      op: 'update_account',
      uid,
      record: {
        username,
        plan: plan || 'basico',
        subEnd: Number(subEndMs),
        locked: false,
      },
    });
  }

  function injectStylesOnce() {
    if (typeof document === 'undefined' || document.getElementById('mrd-nav-styles')) return;
    const style = document.createElement('style');
    style.id = 'mrd-nav-styles';
    style.textContent = `
      .mrd-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin:0 0 12px}
      .mrd-kpi{background:var(--card,#fff);border:1px solid var(--line,#f1dfd3);border-radius:14px;padding:12px;text-align:center}
      .mrd-kpi b{display:block;font-size:20px;color:var(--ink,#2b1c12);line-height:1.15}
      .mrd-kpi span{font-size:12px;color:#7a6456}
      .mrd-b-green,.mrd-b-amber,.mrd-b-red,.mrd-b-pc{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;font-weight:700;white-space:nowrap}
      .mrd-b-green{background:#e7f8ee;color:#147a3f}
      .mrd-b-amber{background:#fff4db;color:#a15c00}
      .mrd-b-red{background:#fde8e8;color:#b42318}
      .mrd-b-pc{background:#eef4ff;color:#1d4ed8}
      .mrd-b-pc.full{background:#fde8e8;color:#b42318}
      .mrd-row-card{border:1px solid var(--line,#f1dfd3);border-radius:14px;padding:12px;margin:0 0 10px;background:#fff}
      .mrd-row-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
      .mrd-row-meta{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
      .mrd-row-controls{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}
      .mrd-row-controls select,.mrd-row-controls input[type=number]{width:auto;min-width:74px;padding:6px 9px;border-radius:10px;border:1px solid var(--line,#e6cfc0);font-size:13px}
      .mrd-dev-list{margin-top:8px;padding:8px 10px;background:#fffaf6;border:1px dashed var(--line,#ebd6c8);border-radius:10px;font-size:12px}
      .mrd-dev-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px solid #f5e7dd}
      .mrd-dev-item:last-child{border-bottom:0}
      .mrd-dev-rm{background:#fff;border:1px solid #f4b4b4;color:#b42318;border-radius:8px;padding:2px 8px;font-size:11px;font-weight:700;cursor:pointer}
      .mrd-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
      .mrd-msg{font-size:13px;font-weight:700;margin:8px 0 0}
      .mrd-msg.ok{color:#147a3f}
      .mrd-msg.err{color:#b42318}
      .mrd-search{width:100%;padding:9px 12px;border-radius:12px;border:1px solid var(--line,#e6cfc0);margin:0 0 10px;font-size:14px}
    `;
    document.head.appendChild(style);
  }

  async function mountNavegadoresTab(containerEl, opts = {}) {
    if (!containerEl) return;
    injectStylesOnce();
    const authOpt = { adminToken: opts.adminToken || '', adminSecret: opts.adminSecret || '' };
    const accountsMap = opts.accountsMap || {};
    const filterVal = opts._filter || '';

    containerEl.innerHTML = '<div class="card"><p class="hint">Cargando panel de MacroRD Browser...</p></div>';
    let data;
    try {
      data = await callMrdAdmin(authOpt, { op: 'list' });
    } catch (err) {
      containerEl.innerHTML = `<div class="card"><h3>🌐 Navegadores MacroRD</h3><p class="mrd-msg err">No se pudo cargar: ${esc(err.message)}</p><button type="button" class="btn ghost sm" id="mrd-retry">Reintentar</button></div>`;
      const rBtn = containerEl.querySelector('#mrd-retry');
      if (rBtn) rBtn.addEventListener('click', () => mountNavegadoresTab(containerEl, opts));
      return;
    }

    const nowMs = data.serverTime || Date.now();
    const users = data.users || {};
    const cfg = data.config || {};
    const uids = Array.from(new Set([...Object.keys(accountsMap), ...Object.keys(users)]));

    let estRevenue = 0;
    let cBasico = 0, cPro = 0, cPremium = 0, cAlert = 0, cLocked = 0;
    const records = uids.map((uid) => {
      const acc = accountsMap[uid] || {};
      const u = users[uid] || {};
      const devices = Array.isArray(u.devices) ? u.devices : [];
      const rec = {
        uid,
        username: u.username || acc.u || uid,
        role: u.role || 'client',
        plan: u.plan || 'basico',
        subEnd: u.subEnd != null ? Number(u.subEnd) : null,
        locked: Boolean(u.locked),
        disabled: Boolean(u.disabled),
        maxDevices: Math.max(1, Number(u.maxDevices || cfg.defaultMaxDevices || 1)),
        devices,
      };
      const st = statusBadge(rec, nowMs);
      if (rec.role !== 'admin') {
        if (st.state === 'locked') cLocked++;
        else {
          if (st.state === 'expiring' || st.state === 'grace') cAlert++;
          const pInfo = PLANS[rec.plan] || PLANS.basico;
          estRevenue += pInfo.price;
          if (rec.plan === 'pro') cPro++;
          else if (rec.plan === 'premium') cPremium++;
          else cBasico++;
        }
      }
      return { rec, st };
    });

    const q = filterVal.trim().toLowerCase();
    const visible = q
      ? records.filter(({ rec }) => rec.username.toLowerCase().includes(q) || rec.uid.toLowerCase().includes(q))
      : records;

    const listHtml = visible.length
      ? visible.map(({ rec, st }) => {
          const devCount = rec.devices.length;
          const devFull = devCount >= rec.maxDevices;
          const devTooltip = devCount
            ? rec.devices.map((d) => (d.name || d.id) + ' (' + fmtRelTime(d.lastSeen) + ')').join(' · ')
            : 'Sin PCs registradas';
          const devsHtml = devCount
            ? `<div class="mrd-dev-list">${rec.devices.map((d) => `
                <div class="mrd-dev-item">
                  <span>💻 <b>${esc(d.name || d.id)}</b> · <small>${esc(fmtRelTime(d.lastSeen))}</small></span>
                  <button type="button" class="mrd-dev-rm" data-uid="${esc(rec.uid)}" data-dev="${esc(d.id)}" title="Quitar esta PC">Quitar ×</button>
                </div>`).join('')}</div>`
            : '<div class="mrd-dev-list" style="color:#7a6456">Sin PCs registradas todavía (se registrará al iniciar sesión).</div>';

          return `
            <div class="mrd-row-card" data-uid="${esc(rec.uid)}">
              <div class="mrd-row-top">
                <div>
                  <strong>${esc(rec.username)}</strong>
                  <small style="color:#7a6456;margin-left:6px">${esc(rec.uid.slice(0, 12))}${rec.uid.length > 12 ? '…' : ''}</small>
                </div>
                <div class="mrd-row-meta">
                  <span class="${st.cls}">${esc(st.label)}</span>
                  <span class="mrd-b-pc ${devFull ? 'full' : ''}" title="${esc(devTooltip)}">💻 ${devCount} / ${rec.maxDevices} PCs</span>
                </div>
              </div>
              <div style="font-size:12px;color:#7a6456">Vence: <b>${esc(fmtDateShort(rec.subEnd))}</b></div>
              <div class="mrd-row-controls">
                <select class="mrd-plan-sel" data-uid="${esc(rec.uid)}" aria-label="Plan">
                  <option value="basico" ${rec.plan === 'basico' ? 'selected' : ''}>Básico (10 · $25)</option>
                  <option value="pro" ${rec.plan === 'pro' ? 'selected' : ''}>Pro (20 · $50)</option>
                  <option value="premium" ${rec.plan === 'premium' ? 'selected' : ''}>Premium (40 · $100)</option>
                </select>
                <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;margin:0">
                  PCs máx.
                  <input type="number" min="1" max="50" class="mrd-maxdev-inp" data-uid="${esc(rec.uid)}" value="${rec.maxDevices}">
                </label>
                <button type="button" class="btn ghost sm mrd-btn-maxdev" data-uid="${esc(rec.uid)}">Guardar PCs</button>
                <button type="button" class="btn ghost sm mrd-btn-renew" data-uid="${esc(rec.uid)}" data-days="7">+7d</button>
                <button type="button" class="btn ghost sm mrd-btn-renew" data-uid="${esc(rec.uid)}" data-days="30">+30d</button>
                <button type="button" class="btn ghost sm mrd-btn-reset-devs" data-uid="${esc(rec.uid)}" title="Borrar todas las PCs registradas y cerrar sesiones remotas">Reset PCs</button>
                <button type="button" class="btn ${rec.locked ? 'main' : 'danger'} sm mrd-btn-lock" data-uid="${esc(rec.uid)}" data-lock="${rec.locked ? '0' : '1'}">${rec.locked ? 'Desbloquear' : 'Bloquear'}</button>
              </div>
              ${devsHtml}
            </div>`;
        }).join('')
      : '<p class="hint">No hay clientes registrados en MacroRD Browser todavía. Aparecen automáticamente al iniciar sesión o puedes agregar uno arriba.</p>';

    containerEl.innerHTML = `
      <div class="mrd-kpis">
        <div class="mrd-kpi"><b>$${estRevenue}</b><span>Ingresos est./mes</span></div>
        <div class="mrd-kpi"><b>${cBasico} / ${cPro} / ${cPremium}</b><span>Básico · Pro · Premium</span></div>
        <div class="mrd-kpi"><b>${cAlert}</b><span>Por vencer / Gracia 24h</span></div>
        <div class="mrd-kpi"><b>${cLocked}</b><span>Bloqueados</span></div>
      </div>

      <div class="card form">
        <h3>🌐 Configuración global de MacroRD Browser</h3>
        <div class="mrd-grid-2">
          <label>Aviso global (Broadcast)
            <input id="mrd-cfg-broadcast" type="text" placeholder="Ej: Mantenimiento hoy 10pm" value="${esc(cfg.broadcastMessage || '')}">
          </label>
          <label>Link botón Renovar (WhatsApp / Telegram / ghostdr.app)
            <input id="mrd-cfg-renew" type="url" placeholder="https://ghostdr.app/" value="${esc(cfg.renewUrl || 'https://ghostdr.app/')}">
          </label>
          <label>Versión mínima obligatoria
            <input id="mrd-cfg-minver" type="text" placeholder="2.0.0" value="${esc(cfg.minAppVersion || '2.0.0')}">
          </label>
          <label>PCs máx. por defecto (nuevos clientes)
            <input id="mrd-cfg-maxdev" type="number" min="1" max="50" value="${Number(cfg.defaultMaxDevices || 1)}">
          </label>
        </div>
        <div class="row" style="margin-top:8px">
          <button type="button" id="mrd-cfg-save" class="btn main sm">Guardar global</button>
          <button type="button" id="mrd-refresh" class="btn ghost sm">Actualizar lista</button>
        </div>
        <p id="mrd-cfg-msg" class="mrd-msg"></p>
      </div>

      <div class="card form">
        <h3>➕ Agregar / asignar cliente de navegador</h3>
        <div class="mrd-grid-2">
          <label>Usuario
            <input id="mrd-add-user" type="text" placeholder="ej: maria.rd">
          </label>
          <label>UID (opcional si ya existe; o el mismo usuario)
            <input id="mrd-add-uid" type="text" placeholder="uid de cuenta">
          </label>
          <label>Plan
            <select id="mrd-add-plan">
              <option value="basico">Plan Básico (10 nav. · $25)</option>
              <option value="pro">Plan Pro (20 nav. · $50)</option>
              <option value="premium">Plan Premium (40 nav. · $100)</option>
            </select>
          </label>
          <label>Días de suscripción
            <input id="mrd-add-days" type="number" min="1" max="365" value="30">
          </label>
          <label>PCs máx.
            <input id="mrd-add-maxdev" type="number" min="1" max="50" value="${Number(cfg.defaultMaxDevices || 1)}">
          </label>
        </div>
        <button type="button" id="mrd-add-btn" class="btn main sm" style="margin-top:8px">Guardar cliente</button>
        <p id="mrd-add-msg" class="mrd-msg"></p>
      </div>

      <div class="card">
        <h3>💻 Clientes y control de PCs (${records.length})</h3>
        <input type="search" id="mrd-filter" class="mrd-search" placeholder="Buscar cliente por nombre o UID..." value="${esc(filterVal)}">
        <p id="mrd-list-msg" class="mrd-msg"></p>
        <div id="mrd-list-body">${listHtml}</div>
      </div>
    `;

    const setMsg = (sel, text, ok) => {
      const el = containerEl.querySelector(sel);
      if (!el) return;
      el.textContent = text;
      el.className = 'mrd-msg ' + (ok ? 'ok' : 'err');
    };

    const reload = () => mountNavegadoresTab(containerEl, { ...opts, _filter: (containerEl.querySelector('#mrd-filter') || {}).value || '' });

    containerEl.querySelector('#mrd-refresh').addEventListener('click', reload);

    containerEl.querySelector('#mrd-filter').addEventListener('input', mrdFilterHandler);
    function mrdFilterHandler(e) {
      const val = e.target.value.trim().toLowerCase();
      containerEl.querySelectorAll('.mrd-row-card').forEach((card) => {
        const txt = card.textContent.toLowerCase();
        card.hidden = Boolean(val && !txt.includes(val));
      });
    }
    if (filterVal) mrdFilterHandler({ target: containerEl.querySelector("#mrd-filter") });

    containerEl.querySelector('#mrd-cfg-save').addEventListener('click', async () => {
      try {
        setMsg('#mrd-cfg-msg', 'Guardando...', true);
        await callMrdAdmin(authOpt, {
          op: 'save_config',
          config: {
            broadcastMessage: containerEl.querySelector('#mrd-cfg-broadcast').value.trim(),
            renewUrl: containerEl.querySelector('#mrd-cfg-renew').value.trim(),
            minAppVersion: containerEl.querySelector('#mrd-cfg-minver').value.trim() || '2.0.0',
            defaultMaxDevices: Math.max(1, Number(containerEl.querySelector('#mrd-cfg-maxdev').value) || 1),
          },
        });
        setMsg('#mrd-cfg-msg', 'Configuración global guardada.', true);
      } catch (err) {
        setMsg('#mrd-cfg-msg', 'Error: ' + err.message, false);
      }
    });

    containerEl.querySelector('#mrd-add-btn').addEventListener('click', async () => {
      const username = containerEl.querySelector('#mrd-add-user').value.trim();
      const uid = containerEl.querySelector('#mrd-add-uid').value.trim() || username;
      const plan = containerEl.querySelector('#mrd-add-plan').value;
      const days = Math.max(1, Number(containerEl.querySelector('#mrd-add-days').value) || 30);
      const maxDevices = Math.max(1, Number(containerEl.querySelector('#mrd-add-maxdev').value) || 1);
      if (!uid) { setMsg('#mrd-add-msg', 'Escribe el usuario o UID.', false); return; }
      try {
        setMsg('#mrd-add-msg', 'Guardando cliente...', true);
        await callMrdAdmin(authOpt, {
          op: 'update_account',
          uid,
          record: { username: username || uid, plan, subEnd: nowMs + days * 86400000, maxDevices, locked: false },
        });
        reload();
      } catch (err) {
        setMsg('#mrd-add-msg', 'Error: ' + err.message, false);
      }
    });

    containerEl.querySelectorAll('.mrd-plan-sel').forEach((sel) => {
      sel.addEventListener('change', async () => {
        try {
          await callMrdAdmin(authOpt, { op: 'update_account', uid: sel.dataset.uid, record: { plan: sel.value } });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-maxdev').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const inp = containerEl.querySelector('.mrd-maxdev-inp[data-uid="' + CSS.escape(uid) + '"]');
        const maxDevices = Math.max(1, Number(inp && inp.value) || 1);
        try {
          await callMrdAdmin(authOpt, { op: 'update_account', uid, record: { maxDevices } });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-renew').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const rec = users[uid] || {};
        const base = rec.subEnd && rec.subEnd > nowMs ? rec.subEnd : nowMs;
        try {
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid,
            record: { subEnd: base + Number(btn.dataset.days || 30) * 86400000, locked: false },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-lock').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid: btn.dataset.uid,
            record: { locked: btn.dataset.lock === '1' },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-dev-rm').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid: btn.dataset.uid,
            record: { removeDeviceId: btn.dataset.dev },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-reset-devs').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid: btn.dataset.uid,
            record: { clearDevices: true },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });
  }


  // =====================================================================
  // Panel: botón "🌐 Navs" en la barra inferior del admin, acceso rápido
  // "🌐 Plan Navegador" en cada tarjeta de Cuentas, y vista de planes para
  // clientes (?plan=basico|pro|premium + menú ☰). Aislado: no toca app.js,
  // "Actualizar bot", versions.json ni descargas.
  // =====================================================================
  let mrdNavOpen = false;
  let mrdPendingFocus = null;
  let mrdSyncTimer = 0;

  function mrdReadSession() {
    try {
      const raw = localStorage.getItem('mr-session');
      const s = raw ? JSON.parse(raw) : null;
      return s && typeof s === 'object' ? s : null;
    } catch { return null; }
  }

  function mrdInjectExtraStyles() {
    if (typeof document === 'undefined' || document.getElementById('mrd-extra-styles')) return;
    const st = document.createElement('style');
    st.id = 'mrd-extra-styles';
    st.textContent = [
      '#tabbar button[data-mrd-tab]{cursor:pointer;-webkit-tap-highlight-color:transparent}',
      '#tabbar.mrd-tb5 button{padding:6px 1px;font-size:11px;min-width:0}',
      '#tabbar.mrd-tb5 button i{font-size:19px}',
      '#tabbar.mrd-tb5 button span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}',
      '.mrd-acc-nav-btn{border-color:#F7A440!important;color:#b5620c!important;font-weight:700!important}',
      '#mrd-client-plan-modal{position:fixed;inset:0;z-index:3000;background:#3c1e2d73;display:flex;align-items:flex-end;justify-content:center;padding:12px;padding-bottom:calc(12px + env(safe-area-inset-bottom))}',
      '#mrd-client-plan-modal .mrd-cp-card{background:#fff;border-radius:24px;padding:18px 16px;width:100%;max-width:520px;max-height:calc(100% - 8px);overflow-y:auto;box-shadow:0 18px 40px -10px #501e3259;color:var(--ink,#2b1c12);font-family:var(--fb,system-ui,sans-serif);box-sizing:border-box}',
      '#mrd-client-plan-modal *{box-sizing:border-box}',
      '.mrd-cp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px}',
      '.mrd-cp-head h2{margin:0;font-size:20px}',
      '.mrd-cp-x{border:0;background:#fff1e0;color:#b5620c;border-radius:999px;width:34px;height:34px;font-size:18px;font-weight:800;cursor:pointer;flex:none}',
      '.mrd-cp-sub{margin:0 0 12px;font-size:13px;color:#7a6456}',
      '.mrd-cp-status{border:1px solid var(--line,#f1dfd3);background:#fffaf6;border-radius:16px;padding:12px;margin:0 0 12px;font-size:14px}',
      '.mrd-cp-status h3{margin:0 0 6px;font-size:15px}',
      '.mrd-cp-status .mrd-cp-line{display:flex;justify-content:space-between;gap:8px;padding:3px 0}',
      '.mrd-cp-status .mrd-cp-line span{color:#7a6456}',
      '.mrd-cp-plans{display:grid;grid-template-columns:1fr;gap:10px;margin:0 0 12px}',
      '@media (min-width:600px){#mrd-client-plan-modal{align-items:center}.mrd-cp-plans{grid-template-columns:repeat(3,1fr)}}',
      '.mrd-cp-plan{position:relative;border:2px solid var(--line,#f1dfd3);border-radius:16px;padding:12px;background:#fff;cursor:pointer;text-align:left}',
      '.mrd-cp-plan.sel{border-color:#F7A440;background:#fff6ec;box-shadow:0 6px 18px -10px #f08c2288}',
      '.mrd-cp-plan h3{margin:0 0 4px;font-size:16px}',
      '.mrd-cp-plan .mrd-cp-n{font-size:14px;color:#5b463a}',
      '.mrd-cp-plan .mrd-cp-price{font-size:20px;font-weight:800;color:#d9770f;margin-top:4px}',
      '.mrd-cp-plan .mrd-cp-price small{font-size:12px;font-weight:600;color:#7a6456}',
      '.mrd-cp-badge{position:absolute;top:-10px;right:10px;background:linear-gradient(180deg,#FBB55E,#F08C22);color:#fff;font-size:11px;font-weight:800;border-radius:999px;padding:3px 9px}',
      '.mrd-cp-cta{display:block;width:100%;text-align:center;border:0;border-radius:14px;padding:13px;font:800 15px var(--fb,system-ui,sans-serif);color:#fff;background:linear-gradient(180deg,#FBB55E,#F08C22);cursor:pointer;text-decoration:none;margin:0 0 8px}',
      '.mrd-cp-note{font-size:13px;color:#5b463a;background:#fff6ec;border-radius:12px;padding:10px 12px;margin:0 0 8px}',
      '.mrd-cp-close{display:block;width:100%;border:1px solid var(--line,#f1dfd3);background:#fff;border-radius:14px;padding:12px;font:700 15px var(--fb,system-ui,sans-serif);color:var(--ink,#2b1c12);cursor:pointer}',
      '.mrd-focus-hl{outline:3px solid #F7A440;outline-offset:2px;border-radius:10px}'
    ].join('\n');
    document.head.appendChild(st);
  }

  function mrdAdminVisible() {
    const v = document.getElementById('v-admin');
    return Boolean(v && !v.hidden);
  }

  function mrdOpenNavTab(focus) {
    const vAdmin = document.getElementById('v-admin');
    const navPanel = document.getElementById('tab-nav');
    const navRoot = document.getElementById('mrd-nav-root');
    if (!vAdmin || !navPanel || !navRoot) return;
    mrdNavOpen = true;
    mrdPendingFocus = focus || null;
    vAdmin.querySelectorAll(':scope > div[id^="tab-"]').forEach((d) => { d.hidden = d !== navPanel; });
    const adminMas = document.getElementById('admin-mas');
    if (adminMas) adminMas.hidden = true;
    vAdmin.querySelectorAll('.tabs button[data-tab]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-tab') === 'nav'));
    mrdSyncTabbarActive();
    Promise.resolve(mountNavegadoresTab(navRoot, {})).then(() => mrdApplyPendingFocus()).catch(() => {});
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function mrdCloseNavTab() {
    const wasOpen = mrdNavOpen;
    mrdNavOpen = false;
    mrdPendingFocus = null;
    const navPanel = document.getElementById('tab-nav');
    if (navPanel && (wasOpen || mrdAdminVisible())) navPanel.hidden = true;
    const vAdmin = document.getElementById('v-admin');
    if (vAdmin) {
      const topNav = vAdmin.querySelector('.tabs button[data-tab="nav"]');
      if (topNav) topNav.classList.remove('on');
    }
    const tb = document.querySelector('#tabbar button[data-mrd-tab="nav"]');
    if (tb) tb.classList.remove('on');
  }

  function mrdApplyPendingFocus() {
    const f = mrdPendingFocus;
    if (!f || !f.username) return;
    const root = document.getElementById('mrd-nav-root');
    if (!root) return;
    const uname = String(f.username).trim();
    const filter = root.querySelector('#mrd-filter');
    if (!filter) return;
    mrdPendingFocus = null;
    const cards = Array.from(root.querySelectorAll('.mrd-row-card'));
    const found = cards.some((c) => c.textContent.toLowerCase().includes(uname.toLowerCase()));
    if (found) {
      filter.value = uname;
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      const hit = cards.find((c) => !c.hidden);
      if (hit && hit.scrollIntoView) hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      filter.value = '';
      filter.dispatchEvent(new Event('input', { bubbles: true }));
      const add = root.querySelector('#mrd-add-user');
      if (add) {
        add.value = uname;
        if (add.scrollIntoView) add.scrollIntoView({ behavior: 'smooth', block: 'center' });
        add.classList.add('mrd-focus-hl');
        setTimeout(() => add.classList.remove('mrd-focus-hl'), 3500);
        try { add.focus({ preventScroll: true }); } catch (e) { try { add.focus(); } catch (e2) {} }
      }
    }
  }

  // ---------- 1. Botón "🌐 Navs" en #tabbar ----------
  function mrdEnsureTabbarButton() {
    const tb = document.getElementById('tabbar');
    if (!tb) return;
    const btns = Array.from(tb.querySelectorAll(':scope > button'));
    const isAdminBar = mrdAdminVisible() && !tb.hidden
      && btns.some((b) => b.getAttribute('data-tb') === 'over')
      && btns.some((b) => b.getAttribute('data-tb') === 'mas');
    const ours = tb.querySelector(':scope > button[data-mrd-tab="nav"]');
    if (!isAdminBar) {
      if (ours) ours.remove();
      tb.classList.remove('mrd-tb5');
      return;
    }
    if (!ours) {
      const mas = btns.find((b) => b.getAttribute('data-tb') === 'mas');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-mrd-tab', 'nav');
      b.innerHTML = '<i>🌐</i><span>Navs</span>';
      tb.insertBefore(b, mas || null);
    }
    tb.classList.add('mrd-tb5');
    mrdSyncTabbarActive();
  }

  function mrdSyncTabbarActive() {
    const tb = document.getElementById('tabbar');
    if (!tb) return;
    const ours = tb.querySelector(':scope > button[data-mrd-tab="nav"]');
    if (!ours) return;
    if (mrdNavOpen && mrdAdminVisible()) {
      tb.querySelectorAll(':scope > button').forEach((b) => b.classList.toggle('on', b === ours));
      const p = document.getElementById('tab-nav');
      if (p && p.hidden) p.hidden = false;
    } else {
      ours.classList.remove('on');
    }
  }

  // ---------- 2. Botón "🌐 Plan Navegador" en tarjetas de Cuentas ----------
  function mrdEnsureAccountButtons() {
    const list = document.getElementById('acc-list');
    if (!list) return;
    list.querySelectorAll('.card.acc').forEach((card) => {
      const acts = card.querySelector('.acts');
      if (!acts || acts.querySelector('.mrd-acc-nav-btn')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ghost sm mrd-acc-nav-btn';
      b.textContent = '🌐 Plan Navegador';
      acts.appendChild(b);
    });
  }

  function mrdCardUsername(card) {
    const du = card.getAttribute('data-u');
    if (du) return du.trim();
    const h = card.querySelector('.acc-h b');
    return h ? h.textContent.replace(/^\s*👤\s*/, '').trim() : '';
  }

  // ---------- 3. Vista de planes para clientes ----------
  let mrdClientSelectedPlan = '';

  function mrdPlanFromUrl() {
    try {
      const p = String(new URLSearchParams(window.location.search).get('plan') || '').trim().toLowerCase();
      return PLANS[p] ? p : '';
    } catch { return ''; }
  }

  function mrdStripPlanParam() {
    try {
      const u = new URL(window.location.href);
      if (!u.searchParams.has('plan')) return;
      u.searchParams.delete('plan');
      window.history.replaceState(window.history.state, '', u.pathname + (u.search || '') + (u.hash || ''));
    } catch {}
  }

  function mrdGateCleared() {
    const gate = document.getElementById('gate');
    if (!gate) return true;
    return gate.hidden || getComputedStyle(gate).display === 'none';
  }

  function mrdEnsureMenuEntry() {
    const menu = document.getElementById('menu');
    if (!menu || document.getElementById('mrd-menu-plan')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.id = 'mrd-menu-plan';
    b.setAttribute('data-mrd-plan-open', '1');
    b.textContent = '🌐 Plan de Navegador';
    const anchor = menu.querySelector('[data-act="updbot"]');
    menu.insertBefore(b, anchor || null);
  }

  function mrdIsExternalRenew(url) {
    if (!url) return false;
    try {
      const u = new URL(url, window.location.href);
      if (!/^https?:$/.test(u.protocol)) return false;
      return !/(^|\.)ghostdr\.app$/i.test(u.hostname);
    } catch { return false; }
  }

  async function mrdFetchClientStatus() {
    const sess = mrdReadSession();
    if (!sess || !sess.at) return { loggedIn: Boolean(sess), data: null };
    try {
      const res = await fetch(getWorkerBase() + '/mrd/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ at: sess.at }),
      });
      const data = await res.json().catch(() => null);
      return { loggedIn: true, data: data && data.ok ? data : null };
    } catch { return { loggedIn: true, data: null }; }
  }

  function mrdClientStatusHtml(st) {
    if (!st.loggedIn) {
      return '<div class="mrd-cp-status"><h3>Tu suscripción</h3><div>Inicia sesión con tu cuenta de MacroRD para ver tu plan de navegador.</div></div>';
    }
    const d = st.data;
    const isAdmin = Boolean(d && (d.role === 'admin' || d.plan === 'admin'));
    if (!d || (!isAdmin && !d.subEnd)) {
      return '<div class="mrd-cp-status"><h3>Tu suscripción</h3><div>Aún no tienes un plan de navegador activo.</div></div>';
    }
    const now = Number(d.serverTime || Date.now());
    const planName = isAdmin ? 'Administrador (ilimitado)' : ('Plan ' + ((PLANS[d.plan] && PLANS[d.plan].name) || d.plan || ''));
    const stateTxt = (d.locked || d.blocked) ? 'Bloqueado' : (d.state === 'grace' ? 'En gracia (24h)' : 'Activo');
    let venc = '—';
    if (d.subEnd) {
      const days = Math.ceil((Number(d.subEnd) - now) / 86400000);
      venc = fmtDateShort(d.subEnd) + (days >= 0 ? (' · ' + days + ' día' + (days === 1 ? '' : 's')) : ' · vencido');
    } else if (isAdmin) venc = 'Sin vencimiento';
    const used = d.devicesCount != null ? d.devicesCount : (d.activeDevices || 0);
    const pcs = used + ' / ' + (isAdmin ? '∞' : (d.maxDevices || 1)) + ' PCs';
    return '<div class="mrd-cp-status"><h3>Tu suscripción</h3>'
      + '<div class="mrd-cp-line"><span>Plan actual</span><b>' + esc(planName) + '</b></div>'
      + '<div class="mrd-cp-line"><span>Estado</span><b>' + esc(stateTxt) + '</b></div>'
      + '<div class="mrd-cp-line"><span>Vence</span><b>' + esc(venc) + '</b></div>'
      + '<div class="mrd-cp-line"><span>PCs registradas</span><b>' + esc(pcs) + '</b></div>'
      + '</div>';
  }

  function mrdRenderClientCta(modal, renewUrl) {
    const box = modal.querySelector('.mrd-cp-cta-box');
    if (!box) return;
    const sel = PLANS[mrdClientSelectedPlan];
    const label = sel ? ('Plan ' + sel.name) : 'un plan de MacroRD Browser';
    if (mrdIsExternalRenew(renewUrl)) {
      box.innerHTML = '<a class="mrd-cp-cta" href="' + esc(renewUrl) + '" target="_blank" rel="noopener noreferrer">💬 Contratar / Renovar' + esc(sel ? ' Plan ' + sel.name : '') + '</a>';
    } else {
      box.innerHTML = '<div class="mrd-cp-note">Para activar o renovar <b>' + esc(label) + '</b>, contacta a soporte / Warmi e indica el plan que quieres. Te lo activamos en tu cuenta al confirmar el pago.</div>';
    }
  }

  function mrdRenderClientPlans(modal, selected) {
    if (selected !== undefined) mrdClientSelectedPlan = PLANS[selected] ? selected : '';
    const plansHtml = ['basico', 'pro', 'premium'].map((id) => {
      const p = PLANS[id];
      return '<div class="mrd-cp-plan' + (mrdClientSelectedPlan === id ? ' sel' : '') + '" data-mrd-plan="' + id + '" role="button" tabindex="0">'
        + (id === 'pro' ? '<span class="mrd-cp-badge">Más popular</span>' : '')
        + '<h3>Plan ' + esc(p.name) + '</h3>'
        + '<div class="mrd-cp-n">' + p.max + ' navegadores</div>'
        + '<div class="mrd-cp-price">$' + p.price + ' USD <small>/mes</small></div>'
        + '</div>';
    }).join('');
    const body = modal.querySelector('.mrd-cp-plans');
    if (body) body.innerHTML = plansHtml;
    mrdRenderClientCta(modal, modal._mrdRenewUrl || '');
  }

  function mrdCloseClientPlanModal() {
    const m = document.getElementById('mrd-client-plan-modal');
    if (m) m.remove();
  }

  function mrdOpenClientPlanModal(selected) {
    mrdInjectExtraStyles();
    mrdCloseClientPlanModal();
    mrdClientSelectedPlan = PLANS[selected] ? selected : '';
    const modal = document.createElement('div');
    modal.id = 'mrd-client-plan-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = '<div class="mrd-cp-card">'
      + '<div class="mrd-cp-head"><h2>🌐 Planes MacroRD Browser</h2><button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button></div>'
      + '<p class="mrd-cp-sub">Elige cuántos navegadores necesitas. Todos los planes incluyen el bot de MacroRD en cada perfil.</p>'
      + '<div class="mrd-cp-status-box"><div class="mrd-cp-status"><h3>Tu suscripción</h3><div>Cargando…</div></div></div>'
      + '<div class="mrd-cp-plans"></div>'
      + '<div class="mrd-cp-cta-box"></div>'
      + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar / Ver mis Bots</button>'
      + '</div>';
    modal.addEventListener('click', (e) => {
      if (e.target === modal || (e.target.closest && e.target.closest('[data-mrd-cp-close]'))) { mrdCloseClientPlanModal(); return; }
      const pc = e.target.closest && e.target.closest('[data-mrd-plan]');
      if (pc) mrdRenderClientPlans(modal, pc.getAttribute('data-mrd-plan'));
    });
    document.body.appendChild(modal);
    mrdRenderClientPlans(modal, mrdClientSelectedPlan);
    mrdFetchClientStatus().then((st) => {
      if (!modal.isConnected) return;
      const sb = modal.querySelector('.mrd-cp-status-box');
      if (sb) sb.innerHTML = mrdClientStatusHtml(st);
      modal._mrdRenewUrl = (st.data && st.data.renewUrl) || '';
      mrdRenderClientCta(modal, modal._mrdRenewUrl);
    }).catch(() => {});
  }

  function mrdMaybeOpenPlanFromUrl(attempt) {
    const p = mrdPlanFromUrl();
    if (!p) return;
    if (!mrdGateCleared() && (attempt || 0) < 600) {
      setTimeout(() => mrdMaybeOpenPlanFromUrl((attempt || 0) + 1), 250);
      return;
    }
    mrdStripPlanParam();
    mrdOpenClientPlanModal(p);
  }

  function mrdSyncAll() {
    try { mrdEnsureTabbarButton(); } catch (e) {}
    try { mrdEnsureAccountButtons(); } catch (e) {}
    try { mrdEnsureMenuEntry(); } catch (e) {}
    if (mrdNavOpen && !mrdAdminVisible()) mrdCloseNavTab();
  }

  function mrdScheduleSync() {
    if (mrdSyncTimer) return;
    mrdSyncTimer = setTimeout(() => { mrdSyncTimer = 0; mrdSyncAll(); }, 30);
  }

  function mrdWireExtras() {
    if (typeof document === 'undefined' || !document.body) return;
    if (document.body._mrdExtrasWired) return;
    document.body._mrdExtrasWired = true;
    mrdInjectExtraStyles();
    mrdSyncAll();
    try {
      new MutationObserver(mrdScheduleSync).observe(document.body, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'],
      });
    } catch (e) {}
    setInterval(mrdSyncAll, 1500);

    document.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;

      if (t.closest('[data-mrd-plan-open]')) {
        e.preventDefault();
        const menu = document.getElementById('menu');
        if (menu) menu.hidden = true;
        mrdOpenClientPlanModal('');
        return;
      }

      if (t.closest('#tabbar button[data-mrd-tab="nav"]')) {
        e.preventDefault();
        e.stopPropagation();
        mrdOpenNavTab(null);
        return;
      }

      const topNav = t.closest('.tabs button[data-tab="nav"]');
      if (topNav) { mrdNavOpen = true; setTimeout(mrdSyncAll, 60); return; }

      const accBtn = t.closest('.mrd-acc-nav-btn');
      if (accBtn) {
        e.preventDefault();
        e.stopPropagation();
        const card = accBtn.closest('.card.acc');
        const uname = card ? mrdCardUsername(card) : '';
        mrdOpenNavTab(uname ? { username: uname } : null);
        return;
      }

      if (!mrdNavOpen) return;
      const otherTb = t.closest('#tabbar button');
      if (otherTb && !otherTb.hasAttribute('data-mrd-tab')) { mrdCloseNavTab(); setTimeout(mrdSyncAll, 60); return; }
      if (t.closest('.tabs button[data-tab]:not([data-tab="nav"])')) { mrdCloseNavTab(); setTimeout(mrdSyncAll, 60); return; }
      if (t.closest('[data-mas], #modal [data-tab], #modal [data-act2]')) { mrdCloseNavTab(); setTimeout(mrdSyncAll, 60); return; }
      const menuAct = t.closest('#menu [data-act]');
      if (menuAct && menuAct.getAttribute('data-act') !== 'admin') mrdCloseNavTab();
    }, true);

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.getElementById('mrd-client-plan-modal')) mrdCloseClientPlanModal();
    });

    mrdMaybeOpenPlanFromUrl(0);
  }


  function wireDomTab() {
    if (typeof document === 'undefined') return;
    const vAdmin = document.getElementById('v-admin');
    if (!vAdmin) return;
    const navBtn = vAdmin.querySelector('.tabs button[data-tab="nav"]');
    const navPanel = document.getElementById('tab-nav');
    const navRoot = document.getElementById('mrd-nav-root');
    if (!navBtn || !navPanel || !navRoot) return;

    navBtn.addEventListener('click', (e) => {
      e.stopImmediatePropagation();
      vAdmin.querySelectorAll('.tabs button[data-tab]').forEach((b) => b.classList.toggle('on', b === navBtn));
      vAdmin.querySelectorAll(':scope > div[id^="tab-"]').forEach((d) => { d.hidden = d !== navPanel; });
      mountNavegadoresTab(navRoot, {});
    }, true);

    vAdmin.querySelectorAll('.tabs button[data-tab]:not([data-tab="nav"])').forEach((otherBtn) => {
      otherBtn.addEventListener('click', () => {
        navBtn.classList.remove('on');
        navPanel.hidden = true;
      });
    });
  }

  if (typeof document !== 'undefined') {
    const boot = () => { wireDomTab(); mrdWireExtras(); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }

  const api = {
    PLANS,
    callMrdAdmin,
    syncBillApplyToBrowser,
    mountNavegadoresTab,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else if (globalScope) {
    globalScope.GhostDrNavegadoresTab = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
