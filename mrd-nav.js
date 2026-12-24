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

    containerEl.querySelector('#mrd-filter').addEventListener('input', (e) => {
      const val = e.target.value.trim().toLowerCase();
      containerEl.querySelectorAll('.mrd-row-card').forEach((card) => {
        const txt = card.textContent.toLowerCase();
        card.hidden = Boolean(val && !txt.includes(val));
      });
    });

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
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wireDomTab);
    else wireDomTab();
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
