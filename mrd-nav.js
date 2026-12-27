/**
 * MacroRD Browser — Pestaña "Navegadores" + Flujo de Pagos (BHD / Banreservas)
 * para Panel Admin y Clientes de ghostdr.app.
 * Aislado: no toca app.js, "Actualizar bot", versions.json, descargas ni /bot/lic.
 */
(function initGhostDrNavegadoresTab(globalScope) {
  const DEFAULT_WORKER = 'https://ghostrd-codigos.santiagowarmi8.workers.dev';
  const PLANS = {
    basico: { id: 'basico', name: 'Básico', max: 10, price: 25 },
    pro: { id: 'pro', name: 'Pro', max: 20, price: 50 },
    premium: { id: 'premium', name: 'Premium', max: 40, price: 100 },
  };
  const PAYMENT_BANKS = {
    bhd: {
      id: 'bhd',
      name: 'Banco BHD León',
      accountType: 'BHD Ahorro',
      holder: 'Warmi Santiago',
      accountNumber: '37749760014',
      cedula: '402-0875540-1',
    },
    banreservas: {
      id: 'banreservas',
      name: 'Banreservas',
      accountType: 'Cuenta de Ahorro',
      holder: 'Warmi Santiago',
      accountNumber: '4233017812',
      cedula: '',
    },
  };
  const DEFAULT_PAY_CFG = {
    usdToDopRate: 60.50,
    confirmTimeText: '5 a 30 minutos',
    supportUrl: 'https://wa.me/?text=Hola%2C%20necesito%20soporte%20con%20MacroRD%20Browser',
    banks: PAYMENT_BANKS,
  };
  function resolveLiveBanks(rawBanks) {
    const src = rawBanks && typeof rawBanks === 'object' ? rawBanks : {};
    return {
      bhd: { ...PAYMENT_BANKS.bhd, ...(src.bhd && typeof src.bhd === 'object' ? src.bhd : {}), id: 'bhd' },
      banreservas: { ...PAYMENT_BANKS.banreservas, ...(src.banreservas && typeof src.banreservas === 'object' ? src.banreservas : {}), id: 'banreservas' },
    };
  }
  const GRACE_MS = 24 * 60 * 60 * 1000;
  let mrdPendingPaymentsBadge = 0;
  let mrdLastBadgeFetch = 0;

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

  async function sha256BufferHex(buf) {
    return hex(await crypto.subtle.digest('SHA-256', buf));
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

  function fmtDop(usd, rate) {
    const r = Number(rate) > 0 ? Number(rate) : DEFAULT_PAY_CFG.usdToDopRate;
    const dop = Math.round(Number(usd || 0) * r);
    try { return dop.toLocaleString('es-DO'); } catch { return String(dop); }
  }

  function fmtRate(rate) {
    const r = Number(rate) > 0 ? Number(rate) : DEFAULT_PAY_CFG.usdToDopRate;
    return r.toFixed(2);
  }

  function fmtDrDateTime(isoOrMs) {
    if (!isoOrMs) return '—';
    try {
      const d = new Date(isoOrMs);
      return d.toLocaleString('es-DO', {
        timeZone: 'America/Santo_Domingo',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      }) + ' (RD)';
    } catch {
      return String(isoOrMs).slice(0, 19).replace('T', ' ');
    }
  }

  async function copyTextWithFeedback(text, btn) {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {}
    if (!copied && typeof document !== 'undefined') {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy') !== false;
        ta.remove();
      } catch {}
    }
    if (btn && copied) {
      // El original se guarda una sola vez: un segundo clic mientras dice
      // "Copiado ✓" no debe guardar ese texto como si fuera el original.
      if (btn.dataset.origHtml == null) btn.dataset.origHtml = btn.innerHTML;
      btn.textContent = 'Copiado ✓';
      btn.classList.add('copied');
      if (btn._mrdCopyTimer) clearTimeout(btn._mrdCopyTimer);
      btn._mrdCopyTimer = setTimeout(() => {
        btn._mrdCopyTimer = null;
        if (btn.isConnected && btn.dataset.origHtml != null) {
          btn.innerHTML = btn.dataset.origHtml;
          btn.classList.remove('copied');
        }
      }, 1800);
    }
  }

  // ---------- OCR automático para comprobantes BHD León / Banreservas ----------
  let mrdTesseractPromise = null;
  function loadTesseractLib() {
    if (typeof window === 'undefined') return Promise.reject(new Error('no_window'));
    if (window.Tesseract && typeof window.Tesseract.recognize === 'function') {
      return Promise.resolve(window.Tesseract);
    }
    if (mrdTesseractPromise) return mrdTesseractPromise;
    mrdTesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
      script.async = true;
      const timer = setTimeout(() => {
        mrdTesseractPromise = null;
        reject(new Error('tesseract_load_timeout'));
      }, 12000);
      script.onload = () => {
        clearTimeout(timer);
        if (window.Tesseract && typeof window.Tesseract.recognize === 'function') resolve(window.Tesseract);
        else { mrdTesseractPromise = null; reject(new Error('tesseract_missing')); }
      };
      script.onerror = () => {
        clearTimeout(timer);
        mrdTesseractPromise = null;
        reject(new Error('tesseract_load_error'));
      };
      document.head.appendChild(script);
    });
    return mrdTesseractPromise;
  }

  const EXCLUDED_NUMS = new Set([
    '37749760014', // BHD Warmi
    '4233017812',  // Banreservas Warmi
    '40208755401', // Cedula Warmi
  ]);

  function isExcludedConfCandidate(raw) {
    const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length < 5 || clean.length > 24) return true;
    const digits = clean.replace(/[^0-9]/g, '');
    if (digits.length < 4) return true;
    if (EXCLUDED_NUMS.has(clean) || EXCLUDED_NUMS.has(digits)) return true;
    // Exclude obvious dates like 20261224 or 24122026
    if (/^(202[4-9](0[1-9]|1[0-2])(0[1-9]|[12][0-9]|3[01])|(0[1-9]|[12][0-9]|3[01])(0[1-9]|1[0-2])202[4-9])$/.test(clean)) return true;
    return false;
  }

  function extractConfirmationFromText(text) {
    const raw = String(text || '');
    if (!raw.trim()) return { found: false, value: '' };

    // 1. Labeled on same line (Spanish/English bank receipt terms)
    const labelRe = /(?:no\.?\s*(?:de\s*)?|n[uú]mero\s*(?:de\s*)?|n[°ºo]\.?\s*|#\s*)?(?:confirmaci[oó]n|referencia|comprobante|autorizaci[oó]n|transacci[oó]n|operaci[oó]n|secuencia|recibo|voucher|tracking|c[oó]digo\s*(?:de\s*)?(?:confirmaci[oó]n|referencia|aprobaci[oó]n))\s*[:#\-.\s]{0,8}([A-Z0-9][A-Z0-9\-]{4,24})/gi;
    let m;
    while ((m = labelRe.exec(raw)) !== null) {
      const cand = String(m[1] || '').replace(/^-+|-+$/g, '').trim();
      if (!isExcludedConfCandidate(cand)) {
        return { found: true, value: cand.toUpperCase() };
      }
    }

    // 2. Label on line i, value on line i+1
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const lineLabelRe = /(confirmaci[oó]n|referencia|comprobante|autorizaci[oó]n|transacci[oó]n|operaci[oó]n|secuencia|recibo|aprobaci[oó]n)/i;
    for (let i = 0; i < lines.length - 1; i++) {
      if (lineLabelRe.test(lines[i])) {
        const nextLine = lines[i + 1];
        const tokMatch = nextLine.match(/\b([A-Z0-9][A-Z0-9\-]{4,22})\b/i);
        if (tokMatch && !isExcludedConfCandidate(tokMatch[1])) {
          return { found: true, value: tokMatch[1].toUpperCase() };
        }
      }
    }

    // 3. Fallback: prominent 7–18 char alphanumeric/numeric code (excluding account numbers, cédula, amounts)
    const stripped = raw
      .replace(/RD\$\s*[\d,.]+/gi, ' ')
      .replace(/US\$\s*[\d,.]+/gi, ' ')
      .replace(/\$\s*[\d,.]+/g, ' ')
      .replace(/\b402[-\s]?0875540[-\s]?1\b/g, ' ')
      .replace(/\b37749760014\b/g, ' ')
      .replace(/\b4233017812\b/g, ' ')
      .replace(/\b(?:809|829|849)[-\s]?\d{3}[-\s]?\d{4}\b/g, ' ');
    const tokens = stripped.match(/\b[A-Z0-9]{6,18}\b/gi) || [];
    for (const tok of tokens) {
      const digits = tok.replace(/[^0-9]/g, '');
      if (digits.length >= 6 && !isExcludedConfCandidate(tok)) {
        return { found: true, value: tok.toUpperCase() };
      }
    }

    return { found: false, value: '' };
  }

  function compressReceiptFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1080;
          let w = img.naturalWidth || img.width || 800;
          let h = img.naturalHeight || img.height || 800;
          if (w > maxDim || h > maxDim) {
            if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, w);
          canvas.height = Math.max(1, h);
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          URL.revokeObjectURL(url);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(url);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('No se pudo leer la imagen seleccionada.'));
      };
      img.src = url;
    });
  }

  async function runReceiptOcr(dataUrl, at) {
    // 1. Primary: server-side Workers AI Vision OCR (/mrd/payment/ocr — CSP-safe, fast on mobile)
    if (at) {
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 22000) : 0;
        const res = await fetch(getWorkerBase() + '/mrd/payment/ocr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ at, receiptImage: dataUrl }),
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (timer) clearTimeout(timer);
        const data = await res.json().catch(() => null);
        if (res.ok && data && data.ok) {
          if (data.ocrStatus === 'auto' && data.confirmationNumber) {
            return { ocrStatus: 'auto', confirmationNumber: String(data.confirmationNumber) };
          }
          return { ocrStatus: 'manual_review', confirmationNumber: 'Revisión manual requerida' };
        }
      } catch {}
    }
    // 2. Fallback: client-side Tesseract if available (non-CSP contexts)
    try {
      const Tesseract = await loadTesseractLib();
      const ocrTask = Tesseract.recognize(dataUrl, 'eng');
      const timeoutTask = new Promise((_, rej) => setTimeout(() => rej(new Error('ocr_timeout')), 18000));
      const result = await Promise.race([ocrTask, timeoutTask]);
      const text = result && result.data && result.data.text ? result.data.text : '';
      const parsed = extractConfirmationFromText(text);
      if (parsed.found) {
        return { ocrStatus: 'auto', confirmationNumber: parsed.value };
      }
    } catch {}
    return { ocrStatus: 'manual_review', confirmationNumber: 'Revisión manual requerida' };
  }

  // ---------- API calls ----------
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
      throw new Error(data.message || data.error || data.why || ('HTTP ' + res.status));
    }
    return data;
  }

  async function fetchPaymentConfig() {
    try {
      const res = await fetch(getWorkerBase() + '/mrd/payment/config', { method: 'GET' });
      const data = await res.json().catch(() => null);
      if (data && data.ok) {
        return {
          usdToDopRate: Number(data.usdToDopRate) > 0 ? Number(data.usdToDopRate) : DEFAULT_PAY_CFG.usdToDopRate,
          confirmTimeText: String(data.confirmTimeText || DEFAULT_PAY_CFG.confirmTimeText),
          supportUrl: String(data.supportUrl || DEFAULT_PAY_CFG.supportUrl),
          banks: resolveLiveBanks(data.banks),
        };
      }
    } catch {}
    return { ...DEFAULT_PAY_CFG, banks: resolveLiveBanks(PAYMENT_BANKS) };
  }


  // ---------- v2.9.0: CSV contable seguro, Cupones y Anuncio Global ----------

  // Anti CSV-formula-injection: neutraliza celdas que Excel/Sheets ejecutarían como fórmula.
  function mrdCsvCell(val) {
    let s = val == null ? '' : String(val);
    if (/^\s*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  // Único generador CSV: todas las celdas pasan por mrdCsvCell (anti formula-injection + RFC 4180) y lleva BOM UTF-8.
  // Alias de compatibilidad: delega 100% en mrdCsvCell (misma protección en todos los CSV).
  function csvEscapeCell(val) {
    return mrdCsvCell(val);
  }

  function buildCsvString(headers, rows) {
    return '\uFEFF' + [headers || [], ...(rows || [])].map((row) => (row || []).map(mrdCsvCell).join(',')).join('\r\n');
  }

  function downloadCsvFile(filename, csvContent) {
    if (typeof document === 'undefined' || typeof Blob === 'undefined') return false;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { a.remove(); } catch {}
      try { URL.revokeObjectURL(url); } catch {}
    }, 200);
    return true;
  }

  async function callMrdAdminRest(authOpt, method, path, op, payload) {
    const secret = (typeof authOpt === 'object' && authOpt && authOpt.adminSecret) || getAdminSecret();
    const token = typeof authOpt === 'string' ? authOpt : (authOpt && authOpt.adminToken) || '';
    const headers = {};
    const upperMethod = String(method || 'GET').toUpperCase();
    const pObj = payload && typeof payload === 'object' ? payload : {};
    if (upperMethod !== 'GET') headers['Content-Type'] = 'application/json';

    if (secret) {
      const ts = Date.now();
      const nonce = randomNonce();
      const pHash = await sha256Hex(JSON.stringify(pObj));
      const sig = await hmacB64u(secret, ['mrw1', 'mrd', op, pHash, ts, nonce].join('|'));
      headers['X-MR-Admin-Ts'] = String(ts);
      headers['X-MR-Admin-Nonce'] = nonce;
      headers['X-MR-Admin-Sig'] = sig;
    } else if (token) {
      headers['Authorization'] = 'Bearer ' + token;
    } else {
      throw new Error('Inicia sesión como administrador.');
    }

    const fetchOpts = { method: upperMethod, headers };
    if (upperMethod !== 'GET' && upperMethod !== 'DELETE') {
      fetchOpts.body = JSON.stringify(pObj);
    } else if (upperMethod === 'DELETE' && Object.keys(pObj).length && !path.includes('?')) {
      fetchOpts.body = JSON.stringify(pObj);
    }
    const res = await fetch(getWorkerBase() + path, fetchOpts);
    const data = await res.json().catch(() => ({ ok: false, error: 'invalid_response' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.message || data.error || ('HTTP ' + res.status));
    }
    return data;
  }

  async function fetchAnnouncement() {
    try {
      const res = await fetch(getWorkerBase() + '/mrd/announcement', { method: 'GET' });
      const data = await res.json().catch(() => null);
      if (data && data.ok && data.announcement) return data.announcement;
    } catch {}
    return { enabled: false, title: '', message: '', type: 'info', ctaUrl: '', updatedAt: null };
  }

  async function validateClientCoupon(at, code, planId) {
    const res = await fetch(getWorkerBase() + '/mrd/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MRD-Token': at },
      body: JSON.stringify({ at, code, planId }),
    });
    const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
    if (!res.ok || !data.ok) {
      throw new Error(data.message || data.error || ('HTTP ' + res.status));
    }
    return data;
  }

  function renderAnnouncementBannerHtml(ann) {
    if (!ann || !ann.enabled) return '';
    const title = String(ann.title || '').trim();
    const message = String(ann.message || '').trim();
    if (!title && !message) return '';
    const t = ['info', 'success', 'warning', 'danger'].includes(ann.type) ? ann.type : 'info';
    const colors = {
      info: { bg: '#eef6ff', border: '#93c5fd', text: '#1e3a8a', icon: 'ℹ️' },
      success: { bg: '#ecfdf3', border: '#86efac', text: '#14532d', icon: '✅' },
      warning: { bg: '#fff8eb', border: '#fcd34d', text: '#78350f', icon: '⚠️' },
      danger: { bg: '#fef2f2', border: '#fca5a5', text: '#7f1d1d', icon: '🚨' },
    }[t];
    const ctaUrl = String(ann.ctaUrl || '').trim();
    const safeCta = ctaUrl.startsWith('https://')
      ? '<div style="margin-top:6px"><a href="' + esc(ctaUrl) + '" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:5px 11px;border-radius:8px;background:' + colors.text + ';color:#fff;font-size:12px;font-weight:700;text-decoration:none">Ver más →</a></div>'
      : '';
    return '<div class="mrd-ann-banner mrd-ann-' + t + '" id="mrd-global-announcement" style="margin:0 0 12px;padding:10px 12px;border-radius:12px;border:1.5px solid ' + colors.border + ';background:' + colors.bg + ';color:' + colors.text + ';font-size:13px">'
      + (title ? '<div style="font-weight:800;margin-bottom:2px">' + colors.icon + ' ' + esc(title) + '</div>' : '')
      + (message ? '<div style="line-height:1.4">' + esc(message) + '</div>' : '')
      + safeCta
      + '</div>';
  }

  async function requestClientDeviceRelease(at, reason) {
    const res = await fetch(getWorkerBase() + '/mrd/devices/request-release', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ at, reason: String(reason || '').trim().slice(0, 200) }),
    });
    const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
    if (!res.ok || !data.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
    return data;
  }

  async function fetchMyPayments(at) {
    if (!at) return [];
    try {
      const res = await fetch(getWorkerBase() + '/mrd/payment/my', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ at }),
      });
      const data = await res.json().catch(() => null);
      return data && data.ok && Array.isArray(data.payments) ? data.payments : [];
    } catch { return []; }
  }

  async function fetchMyTeam(at) {
    if (!at) throw new Error('Inicia sesión para ver tu equipo.');
    const res = await fetch(getWorkerBase() + '/mrd/teams/me', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + at },
    });
    const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
    if (!res.ok || !data.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
    return data;
  }

  let mrdAdminTelemetryTimer = null;
  let mrdClientTelemetryTimer = null;
  function clearAdminTelemetryTimer() {
    if (mrdAdminTelemetryTimer) { clearInterval(mrdAdminTelemetryTimer); mrdAdminTelemetryTimer = null; }
  }
  function clearClientTelemetryTimer() {
    if (mrdClientTelemetryTimer) { clearInterval(mrdClientTelemetryTimer); mrdClientTelemetryTimer = null; }
  }

  async function fetchMyTelemetry(at) {
    if (!at) throw new Error('Inicia sesión para ver tus perfiles en vivo.');
    const res = await fetch(getWorkerBase() + '/mrd/telemetry/me', {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + at },
    });
    const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
    if (!res.ok || !data.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
    return data;
  }

  function mrdTelStatusBadgeHtml(p) {
    if (!p) return '<span class="mrd-b-gray">⚪ Cerrado</span>';
    if (p.stale) return '<span class="mrd-b-amber">⚪ Sin señal</span>';
    if (p.status === 'open') return '<span class="mrd-b-green">🟢 Abierto</span>';
    return '<span class="mrd-b-gray">⚪ Cerrado</span>';
  }

  function mrdTelBotBadgeHtml(p) {
    if (!p || p.stale) return '<span class="mrd-b-gray">—</span>';
    const st = String(p.botState || 'none').toLowerCase();
    let badge = '<span class="mrd-b-gray">—</span>';
    if (st === 'uploading') badge = '<span class="mrd-b-amber">🚀 Subiendo</span>';
    else if (st === 'running' || st === 'active') badge = '<span class="mrd-b-green">🤖 Activo</span>';
    else if (st === 'idle') badge = '<span class="mrd-b-gray">⏸️ En espera</span>';
    const act = p.botActivity ? '<div style="font-size:11px;color:#7a6456;margin-top:2px">' + esc(p.botActivity) + '</div>' : '';
    return badge + act;
  }

  function mrdTelMatches(p, filterKey, qRaw) {
    if (!p) return false;
    const isStale = Boolean(p.stale);
    const isOpen = !isStale && p.status === 'open';
    const bSt = String(p.botState || 'none').toLowerCase();
    if (filterKey === 'open' && !isOpen) return false;
    if (filterKey === 'closed' && isOpen) return false;
    if (filterKey === 'uploading' && (isStale || bSt !== 'uploading')) return false;
    if (filterKey === 'running' && (isStale || (bSt !== 'running' && bSt !== 'active'))) return false;
    const q = String(qRaw || '').trim().toLowerCase();
    if (!q) return true;
    const hay = [
      p.name, p.folder, p.deviceName, p.botLicense, p.proxyHost, p.botActivity, p.botType, p.user, p.email, p.uid,
    ].map((x) => String(x || '').toLowerCase()).join(' ');
    return hay.includes(q);
  }

  async function callTeamsApi(at, subPath, payload) {
    if (!at) throw new Error('Sesión requerida.');
    const res = await fetch(getWorkerBase() + '/mrd/teams/' + subPath, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + at },
      body: JSON.stringify({ ...(payload || {}), at }),
    });
    const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
    if (!res.ok || !data.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
    return data;
  }

  // Última versión de MacroRD Browser: Worker /mrd/browser/latest (GET) con fallback a ghostdr.app/browser-version.json
  // MEDIO-1: solo instaladores https sin credenciales ni puerto en ghostdr.app,
  // o en github.com bajo /santiagowarmi8-creator/macrord-estado/releases/download/.
  function mrdSafeInstallerUrl(raw) {
    const str = String(raw || '').trim();
    if (!str || str.length > 500 || typeof URL !== 'function') return '';
    let u;
    try { u = new URL(str); } catch { return ''; }
    if (u.protocol !== 'https:') return '';
    if (u.username || u.password || u.port) return '';
    const host = String(u.hostname || '').toLowerCase();
    const ghPrefix = '/santiagowarmi8-creator/macrord-estado/releases/download/';
    if (host === 'ghostdr.app') return str;
    if (host === 'github.com' && u.pathname.startsWith(ghPrefix) && u.pathname.length > ghPrefix.length) return str;
    return '';
  }

  function mrdNormRelease(d, source) {
    if (!d || typeof d !== 'object') return null;
    const version = String(d.version || '').trim().replace(/^v/i, '');
    const url = mrdSafeInstallerUrl(d.installerUrl || d.url);
    if (!version || !url) return null;
    let notes = [];
    const rawNotes = d.notes != null && d.notes !== '' ? d.notes : d.changelog;
    if (Array.isArray(rawNotes)) notes = rawNotes.map((n) => String(n || '').trim().replace(/^[-*•]\s*/, '')).filter(Boolean);
    else if (typeof rawNotes === 'string' && rawNotes.trim()) notes = rawNotes.split(/\r?\n/).map((n) => n.trim().replace(/^[-*•]\s*/, '')).filter(Boolean);
    let sizeBytes = Number(d.sizeBytes) > 0 ? Number(d.sizeBytes) : 0;
    if (!sizeBytes && Number(d.sizeMB) > 0) sizeBytes = Math.round(Number(d.sizeMB) * 1024 * 1024);
    if (!sizeBytes && Number(d.size) > 0) sizeBytes = Number(d.size) < 10000 ? Math.round(Number(d.size) * 1024 * 1024) : Number(d.size);
    return {
      version,
      installerUrl: url,
      sizeBytes,
      releaseDate: String(d.releaseDate || d.date || d.updated || d.publishedAt || '').trim(),
      sha256: String(d.sha256 || '').trim(),
      notes,
      source,
    };
  }

  async function fetchBrowserLatest() {
    try {
      const res = await fetch(getWorkerBase() + '/mrd/browser/latest', { method: 'GET', cache: 'no-store' });
      const data = await res.json().catch(() => null);
      const rel = data && data.ok === false ? null : mrdNormRelease(data, 'worker');
      if (res.ok && rel) return rel;
    } catch {}
    try {
      const res = await fetch('browser-version.json?t=' + Date.now(), { method: 'GET', cache: 'no-store' });
      const rel = mrdNormRelease(await res.json().catch(() => null), 'fallback');
      if (res.ok && rel) return rel;
    } catch {}
    return null;
  }

  function fmtMB(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '—';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function fmtReleaseDate(s) {
    if (!s) return '—';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
    if (m) return fmtDateShort(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12).getTime());
    return fmtDateShort(s);
  }

  function mrdReleaseNotesHtml(rel) {
    if (!rel || !rel.notes || !rel.notes.length) return '';
    return '<ul class="mrd-rel-notes">' + rel.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul>';
  }

  const MRD_DL_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 20h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const MRD_WIN_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  function mrdReleaseNotesDetailsHtml(rel) {
    if (!rel || !rel.notes || !rel.notes.length) return '';
    return '<details class="mrd-rel-details"><summary><svg class="mrd-rel-chev" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Notas de la versión v' + esc(rel.version) + ' (' + rel.notes.length + ')</span></summary>' + mrdReleaseNotesHtml(rel) + '</details>';
  }

  function mrdReleaseMetaHtml(rel) {
    return '<div class="mrd-rel-meta">'
      + '<span>Versión <b>v' + esc(rel.version) + '</b></span>'
      + '<span>Tamaño <b>' + esc(fmtMB(rel.sizeBytes)) + '</b></span>'
      + '<span>Fecha <b>' + esc(fmtReleaseDate(rel.releaseDate)) + '</b></span>'
      + (rel.source === 'fallback' ? '<span class="mrd-b-amber">feed de respaldo</span>' : '')
      + '</div>';
  }

  // Diálogo de confirmación propio (más claro que window.confirm en móvil)
  function mrdConfirmDialog(opts) {
    const o = opts || {};
    return new Promise((resolve) => {
      if (typeof document === 'undefined') { resolve(false); return; }
      const prev = document.getElementById('mrd-confirm-dlg');
      if (prev) prev.remove();
      const dlg = document.createElement('div');
      dlg.id = 'mrd-confirm-dlg';
      dlg.className = 'mrd-lightbox';
      dlg.setAttribute('role', 'alertdialog');
      dlg.setAttribute('aria-modal', 'true');
      dlg.innerHTML = '<div class="mrd-lightbox-card mrd-confirm-card">'
        + '<h3 style="margin:0 0 8px;font-size:17px">' + esc(o.title || '¿Confirmar?') + '</h3>'
        + '<div class="mrd-confirm-text">' + (o.html || esc(o.text || '')) + '</div>'
        + '<div class="mrd-confirm-actions">'
        + '<button type="button" class="btn ghost sm" data-mrd-cf="0">Cancelar</button>'
        + '<button type="button" class="btn ' + (o.danger ? 'danger' : 'main') + ' sm" data-mrd-cf="1">' + esc(o.okLabel || 'Confirmar') + '</button>'
        + '</div></div>';
      const done = (v) => { dlg.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
      const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
      dlg.addEventListener('click', (e) => {
        if (e.target === dlg) { done(false); return; }
        const b = e.target.closest && e.target.closest('[data-mrd-cf]');
        if (b) done(b.getAttribute('data-mrd-cf') === '1');
      });
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(dlg);
      const ok = dlg.querySelector('[data-mrd-cf="1"]');
      if (ok) try { ok.focus(); } catch {}
    });
  }

  function mrdPayStatusPill(status) {
    if (status === 'approved') return '<span class="mrd-b-green">✅ Aprobado</span>';
    if (status === 'rejected') return '<span class="mrd-b-red">❌ Rechazado</span>';
    return '<span class="mrd-b-amber">⏳ Pendiente</span>';
  }

  function statusBadge(rec, nowMs) {
    if (rec.disabled) return { label: 'Revocado', cls: 'mrd-b-red', state: 'locked' };
    if (rec.locked) return { label: 'Bloqueado', cls: 'mrd-b-red', state: 'locked' };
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

  function updatePendingBadgesDom(count) {
    mrdPendingPaymentsBadge = Math.max(0, Number(count) || 0);
    if (typeof document === 'undefined') return;
    const targets = [
      document.querySelector('#tabbar button[data-mrd-tab="nav"]'),
      document.querySelector('#v-admin .tabs button[data-tab="nav"]'),
    ];
    targets.forEach((btn) => {
      if (!btn) return;
      let dot = btn.querySelector('.mrd-nav-badge');
      if (mrdPendingPaymentsBadge > 0) {
        if (!dot) {
          dot = document.createElement('em');
          dot.className = 'mrd-nav-badge';
          btn.appendChild(dot);
        }
        dot.textContent = mrdPendingPaymentsBadge > 99 ? '99+' : String(mrdPendingPaymentsBadge);
      } else if (dot) {
        dot.remove();
      }
    });
  }

  function maybeRefreshAdminBadge() {
    const now = Date.now();
    if (now - mrdLastBadgeFetch < 30000) return;
    if (!mrdAdminVisible() || !getAdminSecret()) return;
    mrdLastBadgeFetch = now;
    callMrdAdmin({}, { op: 'list_payments' })
      .then((res) => { if (res && res.ok) updatePendingBadgesDom(res.pendingCount || 0); })
      .catch(() => {});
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
      .mrd-dev-rm{background:#fff;border:1px solid #f4b4b4;color:#b42318;border-radius:9px;padding:6px 10px;min-height:34px;font-size:12px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:5px;flex:0 0 auto}
      .mrd-admin-devs{padding:10px}
      .mrd-dev-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px}
      .mrd-dev-title{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:#2b1c12}
      .mrd-dev-info{min-width:0;flex:1 1 160px}
      .mrd-dev-name{display:block;color:#2b1c12;overflow-wrap:anywhere}
      .mrd-dev-meta{display:block;color:#7a6456;font-size:11.5px;overflow-wrap:anywhere}
      .mrd-dev-meta code{font-size:11px;background:#fff;border:1px solid #f1dfd3;border-radius:5px;padding:0 4px}
      .mrd-admin-devs .mrd-dev-item{flex-wrap:wrap;padding:7px 0}
      .mrd-dev-empty{color:#7a6456;padding:4px 0}
      .mrd-dev-limit{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--line,#ebd6c8)}
      .mrd-dev-limit-lbl{font-size:12px;font-weight:700;color:#2b1c12}
      .mrd-maxdev-step{width:36px;height:36px;border-radius:10px;border:1px solid var(--line,#e6cfc0);background:#fff;color:#2b1c12;font-size:18px;font-weight:800;cursor:pointer;line-height:1}
      .mrd-dev-limit .mrd-maxdev-inp{width:64px;min-height:36px;text-align:center;padding:6px;border-radius:10px;border:1px solid var(--line,#e6cfc0);font-size:14px;font-weight:700}
      .mrd-dev-limit .mrd-btn-maxdev{min-height:36px}
      .mrd-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
      .mrd-msg{font-size:13px;font-weight:700;margin:8px 0 0}
      .mrd-msg.ok{color:#147a3f}
      .mrd-msg.err{color:#b42318}
      .mrd-search{width:100%;padding:9px 12px;border-radius:12px;border:1px solid var(--line,#e6cfc0);margin:0 0 10px;font-size:14px}
      .mrd-search-wrap{position:relative;margin:0 0 6px}
      .mrd-search-wrap .mrd-search{margin:0;padding-right:42px;box-sizing:border-box}
      #mrd-filter::-webkit-search-cancel-button{-webkit-appearance:none;appearance:none;display:none}
      .mrd-search-clear{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:32px;height:32px;border:0;border-radius:8px;background:#fff3e6;color:#8a4b12;font-size:15px;font-weight:800;cursor:pointer}
      .mrd-filter-count{margin:6px 0 8px;font-size:12px;color:#7a6456;font-weight:700}
      .mrd-filter-empty{margin:8px 0 4px;padding:14px;border:1px dashed #e6cfc0;border-radius:12px;text-align:center;color:#7a6456}
      .mrd-filter-empty p{margin:0 0 8px}
      #mrd-status-pills{display:flex;gap:6px;flex-wrap:wrap}
      .mrd-admin-kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:0 0 12px}
      .mrd-akpi{display:flex;flex-direction:column;align-items:flex-start;gap:4px;min-width:0;padding:10px 9px;border-radius:14px;border:1.5px solid var(--line,#f1dfd3);background:var(--card,#fff);color:var(--ink,#2b1c12);text-align:left;cursor:pointer;font:inherit;transition:border-color .15s,box-shadow .15s}
      .mrd-akpi:hover{border-color:#F7A440}
      .mrd-akpi:focus-visible{outline:3px solid #f7c58a;outline-offset:2px}
      .mrd-akpi-top{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%}
      .mrd-akpi-ico{display:inline-flex;flex:0 0 auto}
      .mrd-akpi-label{font-size:12px;font-weight:700;color:#5b463a;line-height:1.2;overflow-wrap:break-word;hyphens:manual}
      .mrd-akpi-num{font-size:22px;line-height:1.1;font-weight:800}
      .mrd-akpi-ok .mrd-akpi-ico,.mrd-akpi-ok .mrd-akpi-num{color:#147a3f}
      .mrd-akpi-warn .mrd-akpi-ico,.mrd-akpi-warn .mrd-akpi-num{color:#a15c00}
      .mrd-akpi-bad .mrd-akpi-ico,.mrd-akpi-bad .mrd-akpi-num{color:#b42318}
      .mrd-akpi-pay .mrd-akpi-ico,.mrd-akpi-pay .mrd-akpi-num{color:#b5620c}
      .mrd-akpi[aria-pressed="true"]{border-color:#F7A440;background:#fff6ec;box-shadow:0 0 0 2px rgba(247,164,64,.35) inset}
      .mrd-export-csv-btn{display:inline-flex;align-items:center;gap:6px}
      @media (max-width:640px){.mrd-admin-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.mrd-akpi{padding:9px 10px}.mrd-akpi-num{font-size:20px}}
      #mrd-status-pills .mrd-pf-btn{min-height:34px}
      .mrd-subtabs{display:flex;gap:8px;margin:0 0 12px;flex-wrap:wrap}
      .mrd-subtab{flex:1;min-width:130px;padding:10px 12px;border-radius:14px;border:2px solid var(--line,#f1dfd3);background:#fff;color:var(--ink,#2b1c12);font-weight:800;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px}
      .mrd-subtab.on{border-color:#F7A440;background:#fff6ec;color:#b5620c}
      .mrd-pill-cnt{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:#e11d48;color:#fff;font-size:11px;font-weight:800}
      .mrd-pay-filters{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}
      .mrd-pf-btn{padding:6px 11px;border-radius:999px;border:1px solid var(--line,#e6cfc0);background:#fff;color:#5b463a;font-size:12px;font-weight:700;cursor:pointer}
      .mrd-pf-btn.on{background:#F7A440;border-color:#F7A440;color:#fff}
      .mrd-pay-card{border:1px solid var(--line,#f1dfd3);border-radius:16px;padding:13px;margin:0 0 10px;background:#fff}
      .mrd-pay-card.pending{border-left:4px solid #F7A440}
      .mrd-pay-card.approved{border-left:4px solid #16a34a}
      .mrd-pay-card.rejected{border-left:4px solid #dc2626}
      .mrd-pay-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px;font-weight:800;background:#fffaf6;border:1px solid #ebd6c8;padding:3px 8px;border-radius:8px;color:#2b1c12}
      .mrd-lightbox{position:fixed;inset:0;z-index:4000;background:rgba(20,10,16,.84);display:flex;align-items:center;justify-content:center;padding:14px}
      .mrd-lightbox-card{background:#fff;border-radius:20px;padding:14px;max-width:560px;width:100%;max-height:92vh;overflow-y:auto;box-sizing:border-box}
      .mrd-lightbox-card img{width:100%;height:auto;max-height:66vh;object-fit:contain;border-radius:12px;border:1px solid #eee;background:#f9f9f9}
      .mrd-nav-badge{position:absolute;top:2px;right:8px;min-width:17px;height:17px;padding:0 5px;border-radius:999px;background:#e11d48;color:#fff;font-size:10px;font-weight:800;font-style:normal;line-height:17px;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.25)}
      #tabbar button[data-mrd-tab="nav"],#v-admin .tabs button[data-tab="nav"]{position:relative}
      .mrd-latest-banner{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;border:1px solid #f3cfa6;background:linear-gradient(135deg,#fff6ec,#fff);border-radius:16px;padding:12px 14px;margin:0 0 12px}
      .mrd-latest-banner .mrd-lb-title{font-weight:800;font-size:15px;color:#2b1c12}
      .mrd-rel-meta{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:13px;color:#7a6456;margin-top:4px}
      .mrd-rel-meta b{color:#2b1c12}
      .mrd-rel-notes{margin:8px 0 0;padding-left:18px;font-size:12.5px;color:#5b463a}
      .mrd-rel-notes li{margin:2px 0}
      .mrd-dl-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;text-decoration:none;border-radius:14px;padding:12px 16px;font-size:14px;font-weight:800;background:linear-gradient(135deg,#F7A440,#ea7c1e);color:#fff!important;box-shadow:0 8px 18px -8px #ea7c1e99;border:0;cursor:pointer}
      .mrd-dl-btn.sm{padding:8px 12px;font-size:13px;border-radius:12px}
      .mrd-confirm-card{max-width:420px}
      .mrd-confirm-text{font-size:14px;color:#5b463a;line-height:1.45}
      .mrd-confirm-actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:14px}
      .mrd-btn-revoke{border-color:#b42318!important;color:#b42318!important}
      .mrd-row-controls .btn{white-space:nowrap}
      .mrd-alert-banner{border-radius:14px;padding:11px 13px;margin:0 0 12px;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
      .mrd-alert-banner.warn{background:#fff4db;border:1px solid #f5c36c;color:#8a4f00}
      .mrd-alert-banner.danger{background:#fde8e8;border:1px solid #f4a7a7;color:#991b1b}
      .mrd-alert-banner.pending{background:linear-gradient(135deg,#fff1f2,#fff7ed);border:2px solid #fb7185;color:#9f1239}
      .mrd-wa-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;text-decoration:none;border-radius:14px;padding:11px 14px;font-size:14px;font-weight:800;background:#16a34a;color:#fff!important;box-shadow:0 6px 14px -8px #15803d;margin:10px 0 0;box-sizing:border-box}
      .mrd-guide{border:1px solid var(--line,#f1dfd3);border-radius:14px;padding:10px 12px;margin:10px 0;background:#fffaf6}
      .mrd-guide summary{cursor:pointer;font-weight:800;font-size:13.5px;color:#2b1c12}
      .mrd-guide ol{margin:8px 0 0;padding-left:18px;font-size:12.5px;color:#5b463a;line-height:1.5}
      .mrd-guide li{margin:4px 0}
      .mrd-lic-list{display:flex;flex-direction:column;gap:6px;margin-top:8px}
      .mrd-lic-item{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:7px 9px;border-radius:10px;border:1px solid var(--line,#efe0d6);background:#fff;font-size:12.5px}
      .mrd-lic-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:800;color:#2b1c12}
      .mrd-note-box{margin-top:6px;padding:6px 9px;border-radius:9px;background:#fffbeb;border:1px solid #fde68a;font-size:12px;color:#78350f}
      .mrd-req-strip{margin-top:8px;padding:8px 10px;border-radius:10px;background:#fff4db;border:1px solid #f5c36c;font-size:12.5px;color:#8a4f00;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}
      .mrd-audit-item{border-bottom:1px solid #f3e4da;padding:8px 0;font-size:12.5px}
      .mrd-audit-item:last-child{border-bottom:0}
      .mrd-receipt-box{border:2px dashed #e6cfc0;border-radius:14px;padding:14px;background:#fffaf6;font-size:13px;color:#2b1c12}
      .mrd-receipt-row{display:flex;justify-content:space-between;gap:10px;padding:5px 0;border-bottom:1px solid #f2e4da}
      .mrd-receipt-row:last-child{border-bottom:0}
      .mrd-modal-ta{width:100%;min-height:84px;padding:9px 10px;border-radius:10px;border:1px solid var(--line,#e6cfc0);font-size:13px;font-family:inherit;box-sizing:border-box}
      .mrd-bank-edit-card{border:1px solid var(--line,#f1dfd3);border-radius:12px;padding:10px 12px;background:#fffaf6;margin-top:10px}
      .mrd-bank-edit-card h4{margin:0 0 8px;font-size:14px;color:#2b1c12}
      .mrd-stats-2col{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-bottom:12px}
      .mrd-chart-wrap{width:100%;overflow-x:auto;padding:4px 0}
      .mrd-chart-svg{width:100%;height:auto;display:block;max-width:100%}
      .mrd-stat-mini-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border:1px solid var(--line,#f1dfd3);border-radius:10px;background:#fffaf6;margin-bottom:6px;font-size:12.5px;flex-wrap:wrap}
      .mrd-email-filters{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
      .mrd-ef-btn{border:1px solid var(--line,#f1dfd3);background:#fff;color:#6e5645;border-radius:999px;padding:5px 11px;font-size:12px;font-weight:700;cursor:pointer}
      .mrd-ef-btn.on{border-color:#F7A440;background:#fff6ec;color:#b5620c}
      .mrd-etype{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap}
      .mrd-etype-1d{background:#fff3d6;color:#9a5b00;border:1px solid #f7d794}
      .mrd-etype-exp{background:#fde8e8;color:#b42318;border:1px solid #f4b4b4}
      .mrd-etype-man{background:#e7f3ff;color:#175cd3;border:1px solid #b2ddff}
      .mrd-email-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:9px 11px;border:1px solid var(--line,#f1dfd3);border-radius:10px;background:#fff;margin-bottom:7px;flex-wrap:wrap}
      .mrd-exp-row{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 11px;border:1px solid var(--line,#f1dfd3);border-radius:10px;background:#fffaf6;margin-bottom:7px;flex-wrap:wrap}
    `;
    document.head.appendChild(style);
  }

  function openReceiptLightbox(pay, receiptUrl, onApprove, onReject) {
    const prev = document.getElementById('mrd-receipt-lightbox');
    if (prev) prev.remove();
    const lb = document.createElement('div');
    lb.id = 'mrd-receipt-lightbox';
    lb.className = 'mrd-lightbox';
    lb.innerHTML = `
      <div class="mrd-lightbox-card">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px">
          <div>
            <strong>Comprobante · ${esc(pay.username)}</strong>
            <div style="font-size:12px;color:#7a6456">${esc(pay.planName)} · ${esc(pay.bankName)} · $${pay.amountUsd} USD (RD$ ${esc(Number(pay.amountDop || 0).toLocaleString('es-DO'))})</div>
          </div>
          <button type="button" class="mrd-cp-x" id="mrd-lb-close" aria-label="Cerrar">✕</button>
        </div>
        <div style="margin-bottom:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">
          <span class="mrd-pay-code">Ref: ${esc(pay.confirmationDisplay || pay.confirmationNumber || 'Revisión manual')}</span>
          ${pay.ocrStatus === 'auto'
            ? '<span class="mrd-b-green">✓ OCR automático</span>'
            : '<span class="mrd-b-amber">⚠️ Revisión manual</span>'}
        </div>
        <img src="${esc(receiptUrl)}" alt="Capture de comprobante">
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          ${pay.status === 'pending' ? `
            <button type="button" class="btn main sm" id="mrd-lb-approve" style="flex:1">✅ Confirmar y activar plan</button>
            <button type="button" class="btn danger sm" id="mrd-lb-reject">❌ Rechazar</button>
          ` : ''}
          <button type="button" class="btn ghost sm" id="mrd-lb-done">Cerrar</button>
        </div>
      </div>
    `;
    const close = () => lb.remove();
    lb.addEventListener('click', (e) => { if (e.target === lb) close(); });
    lb.querySelector('#mrd-lb-close').addEventListener('click', close);
    lb.querySelector('#mrd-lb-done').addEventListener('click', close);
    const appBtn = lb.querySelector('#mrd-lb-approve');
    if (appBtn && onApprove) appBtn.addEventListener('click', () => { close(); onApprove(); });
    const rejBtn = lb.querySelector('#mrd-lb-reject');
    if (rejBtn && onReject) rejBtn.addEventListener('click', () => { close(); onReject(); });
    document.body.appendChild(lb);
  }

  function openClientPaymentReceiptModal(pay, usernameFallback) {
    if (typeof document === 'undefined' || !pay) return;
    const old = document.getElementById('mrd-client-receipt-modal');
    if (old) old.remove();
    const dop = Number(pay.amountDop || 0);
    const dopStr = dop > 0 ? ('RD$ ' + dop.toLocaleString('es-DO')) : '—';
    const usdStr = pay.amountUsd ? ('$' + pay.amountUsd + ' USD') : '—';
    const uname = pay.username || usernameFallback || pay.uid || 'Cliente';
    const wrap = document.createElement('div');
    wrap.id = 'mrd-client-receipt-modal';
    wrap.className = 'mrd-lightbox';
    wrap.innerHTML = `
      <div class="mrd-lightbox-card" style="max-width:460px">
        <div class="mrd-row-top">
          <strong>🧾 Recibo de Pago · MacroRD Browser</strong>
          <button type="button" class="btn ghost sm mrd-rcpt-close">Cerrar ✕</button>
        </div>
        <div class="mrd-receipt-box" id="mrd-printable-receipt">
          <div style="text-align:center;margin-bottom:10px">
            <div style="font-size:18px;font-weight:900;color:#2b1c12">MacroRD Browser</div>
            <div style="font-size:12px;color:#7a6456">Comprobante de suscripción aprobada</div>
          </div>
          <div class="mrd-receipt-row"><span>Recibo Nº</span><b>${esc(pay.id || '—')}</b></div>
          <div class="mrd-receipt-row"><span>Estado</span><b style="color:#147a3f">✅ Aprobado</b></div>
          <div class="mrd-receipt-row"><span>Cliente</span><b>${esc(uname)}</b></div>
          <div class="mrd-receipt-row"><span>Plan</span><b>${esc(pay.planName || pay.plan || '—')}</b></div>
          <div class="mrd-receipt-row"><span>Monto USD</span><b>${esc(usdStr)}</b></div>
          <div class="mrd-receipt-row"><span>Monto RD$</span><b>${esc(dopStr)}</b></div>
          <div class="mrd-receipt-row"><span>Banco</span><b>${esc(pay.bankName || pay.bank || '—')}</b></div>
          <div class="mrd-receipt-row"><span>Nº Confirmación</span><b>${esc(pay.confirmationDisplay || pay.confirmationNumber || 'Verificado')}</b></div>
          <div class="mrd-receipt-row"><span>Fecha envío</span><b>${esc(fmtDrDateTime(pay.createdAt || pay.createdAtMs))}</b></div>
          ${pay.reviewedAt ? '<div class="mrd-receipt-row"><span>Fecha aprobación</span><b>' + esc(fmtDrDateTime(pay.reviewedAt)) + '</b></div>' : ''}
        </div>
        <div class="mrd-confirm-actions">
          <button type="button" class="btn main sm mrd-rcpt-print">🖨️ Imprimir / Guardar PDF</button>
          <button type="button" class="btn ghost sm mrd-rcpt-close">Cerrar</button>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelectorAll('.mrd-rcpt-close').forEach((b) => b.addEventListener('click', close));
    const pr = wrap.querySelector('.mrd-rcpt-print');
    if (pr) {
      pr.addEventListener('click', () => {
        try {
          const w = window.open('', '_blank', 'width=560,height=720');
          if (w && w.document) {
            const html = wrap.querySelector('#mrd-printable-receipt').innerHTML;
            w.document.write('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Recibo ' + esc(pay.id || '') + '</title><style>body{font-family:system-ui,-apple-system,sans-serif;padding:24px;color:#2b1c12}.mrd-receipt-row{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #eee;font-size:14px}</style></head><body>' + html + '</body></html>');
            w.document.close();
            w.focus();
            setTimeout(() => { try { w.print(); } catch {} }, 150);
            return;
          }
        } catch {}
        try { window.print(); } catch {}
      });
    }
  }

  function openAdminClientLicensesModal(authOpt, uid, username) {
    if (typeof document === 'undefined') return;
    const old = document.getElementById('mrd-admin-lic-modal');
    if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.id = 'mrd-admin-lic-modal';
    wrap.className = 'mrd-lightbox';
    wrap.innerHTML = `
      <div class="mrd-lightbox-card">
        <div class="mrd-row-top">
          <strong>🔑 Licencias MRL de ${esc(username || uid)}</strong>
          <button type="button" class="btn ghost sm mrd-alm-close">Cerrar ✕</button>
        </div>
        <p id="mrd-alm-msg" class="mrd-msg"></p>
        <div id="mrd-alm-body"><p class="hint">Cargando licencias...</p></div>
      </div>
    `;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('.mrd-alm-close').addEventListener('click', close);

    const load = async () => {
      const bodyEl = wrap.querySelector('#mrd-alm-body');
      const msgEl = wrap.querySelector('#mrd-alm-msg');
      try {
        const res = await callMrdAdmin(authOpt, { op: 'client_licenses', uid });
        const al = res.accountLicenses || { list: [], total: 0, used: 0, free: 0 };
        const list = Array.isArray(al.list) ? al.list : [];
        if (!list.length) {
          bodyEl.innerHTML = '<p class="hint">Este cliente no tiene licencias MRL registradas.</p>';
          return;
        }
        bodyEl.innerHTML = `
          <div style="font-size:13px;color:#5b463a;margin-bottom:8px">
            Total activas: <b>${al.total || 0}</b> · En uso: <b>${al.used || 0}</b> · Libres: <b>${al.free || 0}</b>
          </div>
          <div class="mrd-lic-list">
            ${list.map((lic) => {
              const stPill = !lic.active
                ? '<span class="mrd-b-red">Revocada</span>'
                : lic.assigned
                  ? '<span class="mrd-b-amber">En uso</span>'
                  : '<span class="mrd-b-green">Libre</span>';
              const targetTxt = lic.assigned ? ('Perfil / Bot: <b>' + esc(lic.profileName || lic.botCode || 'Asignada') + '</b>') : 'Disponible para asignar';
              return `
                <div class="mrd-lic-item">
                  <div>
                    <span class="mrd-lic-code">${esc(lic.code || lic.id)}</span>
                    ${stPill}
                    <div style="font-size:11.5px;color:#7a6456;margin-top:2px">${targetTxt}</div>
                  </div>
                  ${lic.assigned ? '<button type="button" class="btn danger sm mrd-alm-rel" data-lic-id="' + esc(lic.id) + '" data-bot-code="' + esc(lic.botCode || '') + '">🔓 Liberar</button>' : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
        bodyEl.querySelectorAll('.mrd-alm-rel').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const licId = btn.dataset.licId;
            const botCode = btn.dataset.botCode;
            const ok = await mrdConfirmDialog({
              title: 'Liberar licencia MRL',
              html: 'Se desvinculará la licencia <b>' + esc(licId) + '</b> del bot/perfil <b>' + esc(botCode || 'actual') + '</b> para que vuelva a quedar Libre.',
              okLabel: 'Liberar licencia',
              danger: true,
            });
            if (!ok) return;
            try {
              msgEl.textContent = 'Liberando licencia...';
              msgEl.className = 'mrd-msg ok';
              await callMrdAdmin(authOpt, { op: 'release_client_license', uid, licenseId: licId, botCode });
              msgEl.textContent = 'Licencia ' + licId + ' liberada correctamente.';
              await load();
            } catch (err) {
              msgEl.textContent = 'Error: ' + err.message;
              msgEl.className = 'mrd-msg err';
            }
          });
        });
      } catch (err) {
        bodyEl.innerHTML = '<p class="mrd-msg err">No se pudieron cargar las licencias: ' + esc(err.message) + '</p>';
      }
    };
    load();
  }

  function openAdminClientDetailModal(authOpt, rec, clientPayments, onSaved) {
    if (typeof document === 'undefined' || !rec) return;
    const old = document.getElementById('mrd-admin-detail-modal');
    if (old) old.remove();
    const paysHtml = clientPayments.length
      ? clientPayments.map((pm) => {
          const dopStr = Number(pm.amountDop || 0).toLocaleString('es-DO');
          return `
            <div class="mrd-my-pay-item">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
                <b>${esc(pm.planName || pm.plan)} · $${esc(pm.amountUsd || 0)} USD (RD$ ${esc(dopStr)})</b>
                ${mrdPayStatusPill(pm.status)}
              </div>
              <div style="font-size:12px;color:#7a6456;margin-top:3px">🏦 ${esc(pm.bankName || pm.bank)} · Ref: <b>${esc(pm.confirmationDisplay || pm.confirmationNumber || 'Revisión manual')}</b></div>
              <div style="font-size:11.5px;color:#7a6456;margin-top:2px">${esc(fmtDrDateTime(pm.createdAt || pm.createdAtMs))}</div>
            </div>
          `;
        }).join('')
      : '<p class="hint">Este cliente no tiene pagos registrados todavía.</p>';

    const reqHtml = rec.deviceResetRequest && rec.deviceResetRequest.status === 'pending'
      ? `<div class="mrd-req-strip">
           <div><b>🔓 Solicitud de liberación de PCs pendiente</b><div style="font-size:11.5px">Enviada: ${esc(fmtDrDateTime(rec.deviceResetRequest.requestedAt))}${rec.deviceResetRequest.reason ? ' · Motivo: ' + esc(rec.deviceResetRequest.reason) : ''}</div></div>
         </div>`
      : '';

    const wrap = document.createElement('div');
    wrap.id = 'mrd-admin-detail-modal';
    wrap.className = 'mrd-lightbox';
    wrap.innerHTML = `
      <div class="mrd-lightbox-card">
        <div class="mrd-row-top">
          <strong>📝 Notas y pagos · ${esc(rec.username || rec.uid)}</strong>
          <button type="button" class="btn ghost sm mrd-adm-close">Cerrar ✕</button>
        </div>
        ${reqHtml}
        <div style="margin-top:8px">
          <label style="display:block;font-size:13px;font-weight:800;margin-bottom:4px">Notas internas del administrador</label>
          <textarea id="mrd-adm-notes-ta" class="mrd-modal-ta" maxlength="1000" placeholder="Escribe notas privadas sobre este cliente (acuerdos, soporte, historial)...">${esc(rec.notes || '')}</textarea>
          <div class="row" style="margin-top:8px">
            <button type="button" class="btn main sm" id="mrd-adm-notes-save">💾 Guardar nota</button>
          </div>
          <p id="mrd-adm-notes-msg" class="mrd-msg"></p>
        </div>
        <div style="margin-top:14px">
          <h4 style="margin:0 0 8px;font-size:14px">🧾 Historial de pagos (${clientPayments.length})</h4>
          ${paysHtml}
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('.mrd-adm-close').addEventListener('click', close);
    wrap.querySelector('#mrd-adm-notes-save').addEventListener('click', async () => {
      const notes = wrap.querySelector('#mrd-adm-notes-ta').value.trim();
      const msgEl = wrap.querySelector('#mrd-adm-notes-msg');
      try {
        msgEl.textContent = 'Guardando nota...';
        msgEl.className = 'mrd-msg ok';
        await callMrdAdmin(authOpt, { op: 'update_account', uid: rec.uid, record: { notes } });
        msgEl.textContent = 'Nota guardada.';
        if (onSaved) onSaved();
      } catch (err) {
        msgEl.textContent = 'Error: ' + err.message;
        msgEl.className = 'mrd-msg err';
      }
    });
  }

  function computeMonthlyRealRevenue(payments, nowMs) {
    const ref = new Date(nowMs || Date.now());
    const y = ref.getFullYear();
    const m = ref.getMonth();
    let usd = 0;
    let dop = 0;
    let count = 0;
    for (const p of (payments || [])) {
      if (!p || p.status !== 'approved') continue;
      const dt = new Date(p.reviewedAt || p.createdAt || p.createdAtMs || 0);
      if (isNaN(dt.getTime())) continue;
      if (dt.getFullYear() === y && dt.getMonth() === m) {
        usd += Number(p.amountUsd || 0);
        dop += Number(p.amountDop || 0);
        count++;
      }
    }
    return { usd: Math.round(usd * 100) / 100, dop: Math.round(dop), count };
  }

  async function mountNavegadoresTab(containerEl, opts = {}) {
    if (!containerEl) return;
    clearAdminTelemetryTimer();
    injectStylesOnce();
    const authOpt = { adminToken: opts.adminToken || '', adminSecret: opts.adminSecret || '' };
    const accountsMap = opts.accountsMap || {};
    const filterVal = opts._filter || '';
    const activeStatusFilter = opts._statusFilter || 'all';
    const activeSubtab = opts._subtab || 'clients';
    const activePayFilter = opts._payFilter || 'pending';
    const activePayMonth = opts._payMonth || 'all';

    containerEl.innerHTML = '<div class="card"><p class="hint">Cargando panel de MacroRD Browser...</p></div>';
    let data, payData;
    try {
      [data, payData] = await Promise.all([
        callMrdAdmin(authOpt, { op: 'list' }),
        callMrdAdmin(authOpt, { op: 'list_payments' }),
      ]);
    } catch (err) {
      containerEl.innerHTML = `<div class="card"><h3>🌐 Navegadores MacroRD</h3><p class="mrd-msg err">No se pudo cargar: ${esc(err.message)}</p><button type="button" class="btn ghost sm" id="mrd-retry">Reintentar</button></div>`;
      const rBtn = containerEl.querySelector('#mrd-retry');
      if (rBtn) rBtn.addEventListener('click', () => mountNavegadoresTab(containerEl, opts));
      return;
    }

    const nowMs = data.serverTime || Date.now();
    const users = data.users || {};
    const cfg = data.config || {};
    const payments = (payData && Array.isArray(payData.payments)) ? payData.payments : [];
    const pendingPayments = payments.filter((p) => p && p.status === 'pending');
    const approvedPayments = payments.filter((p) => p && p.status === 'approved');
    const rejectedPayments = payments.filter((p) => p && p.status === 'rejected');
    const pendingCount = pendingPayments.length;
    const realMonthRev = computeMonthlyRealRevenue(payments, nowMs);
    updatePendingBadgesDom(pendingCount);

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
        email: u.email || acc.e || '',
        role: u.role || 'client',
        plan: u.plan || 'basico',
        subEnd: u.subEnd != null ? Number(u.subEnd) : null,
        locked: Boolean(u.locked),
        disabled: Boolean(u.disabled),
        notes: String(u.notes || ''),
        deviceResetRequest: u.deviceResetRequest || null,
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

    const pendingReqCount = records.filter(({ rec }) => rec.deviceResetRequest && rec.deviceResetRequest.status === 'pending').length;
    const subtabsHtml = `
      <div class="mrd-subtabs">
        <button type="button" class="mrd-subtab ${activeSubtab === 'clients' ? 'on' : ''}" data-mrd-subtab="clients">
          👥 Clientes (${records.length}) ${pendingReqCount > 0 ? '<span class="mrd-pill-cnt" title="Solicitudes de liberación de PCs">' + pendingReqCount + '</span>' : ''}
        </button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'payments' ? 'on' : ''}" data-mrd-subtab="payments">
          💳 Pagos ${pendingCount > 0 ? '<span class="mrd-pill-cnt">' + pendingCount + '</span>' : '(' + payments.length + ')'}
        </button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'coupons' ? 'on' : ''}" data-mrd-subtab="coupons">🎟️ Cupones</button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'announcement' ? 'on' : ''}" data-mrd-subtab="announcement">📢 Anuncio</button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'releases' ? 'on' : ''}" data-mrd-subtab="releases">📦 Versiones</button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'telemetry' ? 'on' : ''}" data-mrd-subtab="telemetry">🖥️ Perfiles en Vivo</button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'stats' ? 'on' : ''}" data-mrd-subtab="stats">📊 Estadísticas</button>
        <button type="button" class="mrd-subtab ${activeSubtab === 'audit' ? 'on' : ''}" data-mrd-subtab="audit">📋 Auditoría</button>
      </div>
    `;

    const pendingBannerHtml = pendingCount > 0
      ? `<div class="mrd-alert-banner pending">
           <span>🔔 Tienes <b>${pendingCount} pago${pendingCount === 1 ? '' : 's'} pendiente${pendingCount === 1 ? '' : 's'}</b> por revisar y aprobar.</span>
           ${activeSubtab !== 'payments' ? '<button type="button" class="btn main sm" id="mrd-jump-pending-pays">Revisar pagos →</button>' : ''}
         </div>`
      : '';

    const reload = (override = {}) => mountNavegadoresTab(containerEl, {
      ...opts,
      _filter: (containerEl.querySelector('#mrd-filter') || {}).value || filterVal,
      _statusFilter: activeStatusFilter,
      _subtab: activeSubtab,
      _payFilter: activePayFilter,
      _payMonth: activePayMonth,
      ...override,
    });


    if (activeSubtab === 'telemetry') {
      containerEl.innerHTML = `
        <div class="mrd-nav-wrap" id="mrd-admin-telemetry-root">
          <div class="card">
            <h3>🌐 Navegadores MacroRD · Perfiles en Vivo</h3>
            ${subtabsHtml}
            ${pendingBannerHtml}
            <p class="hint" style="margin:10px 0">Cargando telemetría en tiempo real de todos los clientes...</p>
          </div>
        </div>
      `;
      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn0 = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn0) jumpBtn0.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));

      const telState = {
        clientUid: 'all',
        filter: 'all',
        search: '',
        data: null,
        err: '',
        loading: false,
      };

      const renderAdminTelemetry = () => {
        if (!containerEl.isConnected) { clearAdminTelemetryTimer(); return; }
        const d = telState.data || { summary: {}, clients: [], profiles: [] };
        const sum = d.summary || {};
        const clientsList = Array.isArray(d.clients) ? d.clients : [];
        const allProfs = Array.isArray(d.profiles) ? d.profiles : [];

        const scopedProfs = telState.clientUid === 'all'
          ? allProfs
          : allProfs.filter((p) => p && String(p.uid) === String(telState.clientUid));
        const filteredProfs = scopedProfs.filter((p) => mrdTelMatches(p, telState.filter, telState.search));

        const clientOptionsHtml = '<option value="all">Todos los clientes (' + clientsList.length + ')</option>'
          + clientsList.map((c) => {
            const label = (c.user || c.uid) + ' (' + (c.open || 0) + '/' + (c.total || 0) + ' abiertos)';
            return '<option value="' + esc(c.uid) + '"' + (telState.clientUid === c.uid ? ' selected' : '') + '>' + esc(label) + '</option>';
          }).join('');

        const filterPills = [
          { id: 'all', label: 'Todos (' + scopedProfs.length + ')' },
          { id: 'open', label: '🟢 Abiertos (' + scopedProfs.filter((p) => !p.stale && p.status === 'open').length + ')' },
          { id: 'closed', label: '⚪ Cerrados (' + scopedProfs.filter((p) => p.stale || p.status !== 'open').length + ')' },
          { id: 'uploading', label: '🚀 Subiendo (' + scopedProfs.filter((p) => !p.stale && p.botState === 'uploading').length + ')' },
          { id: 'running', label: '🤖 Bot Activo (' + scopedProfs.filter((p) => !p.stale && (p.botState === 'running' || p.botState === 'active')).length + ')' },
        ].map((f) => '<button type="button" class="mrd-filter-pill ' + (telState.filter === f.id ? 'on' : '') + '" data-adm-tel-f="' + f.id + '">' + esc(f.label) + '</button>').join('');

        const rowsHtml = filteredProfs.length === 0
          ? '<tr><td colspan="9" style="text-align:center;color:#7a6456;padding:18px">' + (allProfs.length === 0 ? 'Aún no hay heartbeats de perfiles recibidos desde MacroRD Browser.' : 'No hay perfiles que coincidan con el filtro.') + '</td></tr>'
          : filteredProfs.map((p) => {
            const staleTag = p.stale ? ' <span class="mrd-b-amber" style="font-size:10px">⚠️ Sin señal</span>' : '';
            return '<tr>'
              + '<td><b>' + esc(p.user || p.uid || '—') + '</b>' + (p.email ? '<div style="font-size:11px;color:#7a6456">' + esc(p.email) + '</div>' : '') + '</td>'
              + '<td><b>' + esc(p.name || p.id || '—') + '</b></td>'
              + '<td>' + esc(p.folder || '—') + '</td>'
              + '<td>' + esc(p.deviceName || p.deviceId || '—') + staleTag + (p.appVersion ? '<div style="font-size:11px;color:#7a6456">v' + esc(p.appVersion) + '</div>' : '') + '</td>'
              + '<td>' + mrdTelStatusBadgeHtml(p) + '</td>'
              + '<td>' + mrdTelBotBadgeHtml(p) + '</td>'
              + '<td style="font-family:ui-monospace,monospace;font-size:12px">' + esc(p.botLicense || '—') + '</td>'
              + '<td style="font-family:ui-monospace,monospace;font-size:12px">' + esc(p.proxyHost || '—') + '</td>'
              + '<td style="font-size:12px;white-space:nowrap">' + esc(fmtDrDateTime(p.updatedAt)) + '</td>'
              + '</tr>';
          }).join('');

        containerEl.innerHTML = `
          <div class="mrd-nav-wrap" id="mrd-admin-telemetry-root">
            <div class="card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <h3 style="margin:0">🌐 Navegadores MacroRD · 🖥️ Perfiles en Vivo</h3>
                <div style="display:flex;align-items:center;gap:8px">
                  <span style="font-size:11px;color:#7a6456">⏱ Auto-refresco 20s</span>
                  <button type="button" class="btn ghost sm" id="mrd-adm-tel-refresh" ${telState.loading ? 'disabled' : ''}>${telState.loading ? 'Actualizando...' : '🔄 Actualizar'}</button>
                </div>
              </div>
              ${subtabsHtml}
              ${pendingBannerHtml}
              ${telState.err ? '<p class="mrd-msg err">' + esc(telState.err) + '</p>' : ''}

              <div class="mrd-kpis" style="margin-top:10px">
                <div class="mrd-kpi"><small>Clientes activos</small><b>${Number(sum.clientsTotal || 0)}</b></div>
                <div class="mrd-kpi"><small>PCs en línea</small><b>${Number(sum.devicesOnline || 0)}/${Number(sum.devicesTotal || 0)}</b></div>
                <div class="mrd-kpi"><small>Perfiles creados</small><b>${Number(sum.total || 0)}</b></div>
                <div class="mrd-kpi"><small>🟢 Abiertos</small><b style="color:#16a34a">${Number(sum.open || 0)}</b></div>
                <div class="mrd-kpi"><small>⚪ Cerrados</small><b>${Number(sum.closed || 0)}</b></div>
                <div class="mrd-kpi"><small>🚀 Bot Subiendo</small><b style="color:#d97706">${Number(sum.botUploading || 0)}</b></div>
                <div class="mrd-kpi"><small>🤖 Bot Activo</small><b style="color:#0284c7">${Number(sum.botRunning || 0)}</b></div>
              </div>

              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:12px 0 8px">
                <select id="mrd-adm-tel-client" style="padding:8px 10px;border-radius:10px;border:1.5px solid #edd9c8;background:#fff;font-weight:700;font-size:13px">${clientOptionsHtml}</select>
                <input type="search" id="mrd-adm-tel-search" value="${esc(telState.search)}" placeholder="Buscar perfil, carpeta, PC, licencia, proxy..." style="flex:1;min-width:200px;padding:8px 12px;border-radius:10px;border:1.5px solid #edd9c8;font-size:13px">
              </div>

              <div class="mrd-filter-pills" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">${filterPills}</div>

              <div style="overflow-x:auto">
                <table class="mrd-tbl" style="width:100%;border-collapse:collapse;font-size:13px">
                  <thead>
                    <tr>
                      <th>Cliente</th>
                      <th>Perfil</th>
                      <th>Carpeta</th>
                      <th>PC</th>
                      <th>Estado</th>
                      <th>Bot / Actividad</th>
                      <th>Licencia MRL</th>
                      <th>Proxy</th>
                      <th>Última act. (RD)</th>
                    </tr>
                  </thead>
                  <tbody id="mrd-adm-tel-tbody">${rowsHtml}</tbody>
                </table>
              </div>
            </div>
          </div>
        `;

        containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
          b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
        });
        const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
        if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));

        const refBtn = containerEl.querySelector('#mrd-adm-tel-refresh');
        if (refBtn) refBtn.addEventListener('click', () => fetchAdminTelemetry());

        const selEl = containerEl.querySelector('#mrd-adm-tel-client');
        if (selEl) selEl.addEventListener('change', () => {
          telState.clientUid = selEl.value || 'all';
          renderAdminTelemetry();
        });

        const searchEl = containerEl.querySelector('#mrd-adm-tel-search');
        if (searchEl) searchEl.addEventListener('input', () => {
          const pos = searchEl.selectionStart;
          telState.search = searchEl.value || '';
          renderAdminTelemetry();
          const nextSearch = containerEl.querySelector('#mrd-adm-tel-search');
          if (nextSearch) {
            nextSearch.focus();
            try { if (pos != null) nextSearch.setSelectionRange(pos, pos); } catch {}
          }
        });

        containerEl.querySelectorAll('[data-adm-tel-f]').forEach((btn) => {
          btn.addEventListener('click', () => {
            telState.filter = btn.getAttribute('data-adm-tel-f') || 'all';
            renderAdminTelemetry();
          });
        });
      };

      const fetchAdminTelemetry = async () => {
        if (!containerEl.isConnected) { clearAdminTelemetryTimer(); return; }
        telState.loading = true;
        telState.err = '';
        try {
          telState.data = await callMrdAdmin(authOpt, { op: 'telemetry_list' });
        } catch (err) {
          telState.err = 'No se pudo cargar la telemetría: ' + (err.message || err);
        } finally {
          telState.loading = false;
          if (containerEl.isConnected && containerEl.querySelector('#mrd-admin-telemetry-root')) {
            renderAdminTelemetry();
          }
        }
      };

      await fetchAdminTelemetry();
      clearAdminTelemetryTimer();
      mrdAdminTelemetryTimer = setInterval(() => {
        if (!containerEl.isConnected || !containerEl.querySelector('#mrd-admin-telemetry-root')) {
          clearAdminTelemetryTimer();
          return;
        }
        fetchAdminTelemetry();
      }, 20000);
      return;
    }

    if (activeSubtab === 'stats') {
      const monthNamesEs = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
      const refDate = new Date(nowMs);
      const buckets = [];
      const bucketMap = {};
      for (let i = 5; i >= 0; i--) {
        const d = new Date(refDate.getFullYear(), refDate.getMonth() - i, 1);
        const ym = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        const b = { ym, label: monthNamesEs[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2), usd: 0, dop: 0, count: 0 };
        buckets.push(b);
        bucketMap[ym] = b;
      }

      const bankStats = {
        bhd: { id: 'bhd', label: 'BHD León', color: '#16a34a', usd: 0, dop: 0, count: 0 },
        banreservas: { id: 'banreservas', label: 'Banreservas', color: '#0284c7', usd: 0, dop: 0, count: 0 },
        other: { id: 'other', label: 'Otro', color: '#9ca3af', usd: 0, dop: 0, count: 0 },
      };
      const planStats = {
        basico: { id: 'basico', label: 'Básico', color: '#3b82f6', usd: 0, dop: 0, count: 0 },
        pro: { id: 'pro', label: 'Pro', color: '#F7A440', usd: 0, dop: 0, count: 0 },
        premium: { id: 'premium', label: 'Premium', color: '#8b5cf6', usd: 0, dop: 0, count: 0 },
      };

      let total6mUsd = 0;
      let total6mDop = 0;
      let total6mCount = 0;
      let couponsAppliedCount = 0;
      const clientPayCounts = {};

      for (const p of approvedPayments) {
        if (!p) continue;
        const usd = Number(p.amountUsd || 0);
        const dop = Number(p.amountDop || 0);
        const dt = new Date(p.reviewedAt || p.createdAt || p.createdAtMs || 0);
        if (!isNaN(dt.getTime())) {
          const ym = dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0');
          if (bucketMap[ym]) {
            bucketMap[ym].usd += usd;
            bucketMap[ym].dop += dop;
            bucketMap[ym].count++;
            total6mUsd += usd;
            total6mDop += dop;
            total6mCount++;
          }
        }
        const bkRaw = String(p.bank || p.bankId || p.bankName || '').toLowerCase();
        const bkKey = bkRaw.includes('bhd') ? 'bhd' : (bkRaw.includes('banreservas') || bkRaw.includes('reservas') ? 'banreservas' : 'other');
        bankStats[bkKey].usd += usd;
        bankStats[bkKey].dop += dop;
        bankStats[bkKey].count++;

        const plRaw = String(p.plan || p.planId || p.planName || '').toLowerCase();
        const plKey = plRaw.includes('premium') ? 'premium' : (plRaw.includes('pro') ? 'pro' : 'basico');
        planStats[plKey].usd += usd;
        planStats[plKey].dop += dop;
        planStats[plKey].count++;

        if (p.couponCode) couponsAppliedCount++;
        const cKey = String(p.uid || p.username || '').trim();
        if (cKey) clientPayCounts[cKey] = (clientPayCounts[cKey] || 0) + 1;
      }

      total6mUsd = Math.round(total6mUsd * 100) / 100;
      total6mDop = Math.round(total6mDop);

      const payingClients = Object.keys(clientPayCounts).length;
      const renewedClients = Object.values(clientPayCounts).filter((n) => n >= 2).length;
      const renewalRate = payingClients > 0 ? Math.round((renewedClients / payingClients) * 100) : 0;

      // Build 6-month revenue bar chart SVG
      const maxMonthUsd = Math.max(10, ...buckets.map((b) => b.usd));
      const svgW = 640, svgH = 220, padL = 48, padR = 16, padT = 26, padB = 38;
      const chartW = svgW - padL - padR;
      const chartH = svgH - padT - padB;
      const slotW = chartW / buckets.length;
      const barW = Math.min(54, slotW * 0.56);

      const gridLinesSvg = [0, 0.25, 0.5, 0.75, 1].map((f) => {
        const y = Math.round((padT + chartH * (1 - f)) * 10) / 10;
        const val = Math.round(maxMonthUsd * f);
        return '<line x1="' + padL + '" y1="' + y + '" x2="' + (svgW - padR) + '" y2="' + y + '" stroke="#f1dfd3" stroke-dasharray="3,3" />'
          + '<text x="' + (padL - 6) + '" y="' + (y + 4) + '" text-anchor="end" font-size="10.5" fill="#7a6456">$' + val + '</text>';
      }).join('');

      const barsSvg = buckets.map((b, idx) => {
        const cx = padL + slotW * idx + slotW / 2;
        const x = Math.round((cx - barW / 2) * 10) / 10;
        const h = b.usd > 0 ? Math.max(4, Math.round((b.usd / maxMonthUsd) * chartH * 10) / 10) : 2;
        const y = Math.round((padT + chartH - h) * 10) / 10;
        const usdTxt = '$' + (Math.round(b.usd * 100) / 100);
        const dopTxt = 'RD$ ' + Math.round(b.dop).toLocaleString('es-DO');
        const tip = b.label + ': ' + usdTxt + ' USD · ' + dopTxt + ' (' + b.count + ' pago' + (b.count === 1 ? '' : 's') + ')';
        const isCur = idx === buckets.length - 1;
        return '<g>'
          + '<title>' + esc(tip) + '</title>'
          + '<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" rx="6" fill="' + (isCur ? '#e67e22' : '#F7A440') + '" opacity="' + (b.usd > 0 ? '0.95' : '0.35') + '" />'
          + '<text x="' + cx + '" y="' + (y - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#2b1c12">' + esc(usdTxt) + '</text>'
          + '<text x="' + cx + '" y="' + (svgH - 18) + '" text-anchor="middle" font-size="11" font-weight="' + (isCur ? '800' : '600') + '" fill="#5c4637">' + esc(b.label) + '</text>'
          + '<text x="' + cx + '" y="' + (svgH - 5) + '" text-anchor="middle" font-size="9.5" fill="#8b7364">' + b.count + 'p</text>'
          + '</g>';
      }).join('');

      const monthlyChartSvg = '<svg class="mrd-chart-svg" viewBox="0 0 ' + svgW + ' ' + svgH + '" role="img" aria-label="Ingresos mensuales últimos 6 meses">'
        + gridLinesSvg + barsSvg + '</svg>';

      const renderBreakdownSvg = (items, ariaLabel) => {
        const totalUsd = items.reduce((s, it) => s + it.usd, 0);
        const totalCnt = items.reduce((s, it) => s + it.count, 0);
        const visibleItems = items.filter((it) => it.id !== 'other' || it.count > 0);
        const rowH = 38;
        const hSvg = Math.max(44, visibleItems.length * rowH + 10);
        const rowsSvg = visibleItems.map((it, idx) => {
          const pct = totalUsd > 0 ? Math.round((it.usd / totalUsd) * 100) : (totalCnt > 0 ? Math.round((it.count / totalCnt) * 100) : 0);
          const y = idx * rowH + 4;
          const barMax = 290;
          const bw = Math.max(pct > 0 ? 6 : 2, Math.round((pct / 100) * barMax));
          const usdRounded = Math.round(it.usd * 100) / 100;
          const dopRounded = Math.round(it.dop).toLocaleString('es-DO');
          const tip = it.label + ': ' + pct + '% · ' + it.count + ' pagos · $' + usdRounded + ' USD · RD$ ' + dopRounded;
          return '<g>'
            + '<title>' + esc(tip) + '</title>'
            + '<text x="2" y="' + (y + 12) + '" font-size="11.5" font-weight="700" fill="#2b1c12">' + esc(it.label) + ' (' + pct + '%)</text>'
            + '<text x="292" y="' + (y + 12) + '" text-anchor="end" font-size="11" fill="#6e5645">$' + usdRounded + ' · RD$ ' + esc(dopRounded) + ' · ' + it.count + 'p</text>'
            + '<rect x="2" y="' + (y + 18) + '" width="' + barMax + '" height="10" rx="5" fill="#f5ebe4" />'
            + '<rect x="2" y="' + (y + 18) + '" width="' + bw + '" height="10" rx="5" fill="' + it.color + '" />'
            + '</g>';
        }).join('');
        return '<svg class="mrd-chart-svg" viewBox="0 0 296 ' + hSvg + '" role="img" aria-label="' + esc(ariaLabel) + '">' + rowsSvg + '</svg>';
      };

      const bankChartSvg = renderBreakdownSvg([bankStats.bhd, bankStats.banreservas, bankStats.other], 'Ingresos por banco');
      const planChartSvg = renderBreakdownSvg([planStats.basico, planStats.pro, planStats.premium], 'Ingresos por plan');

      // Expiring soon (<= 7 days) + recently expired non-admin, non-disabled clients
      const expiringSoon = records
        .filter(({ rec }) => rec.role !== 'admin' && !rec.disabled && rec.subEnd != null)
        .map(({ rec, st }) => ({ rec, st, daysLeft: Math.ceil((Number(rec.subEnd) - nowMs) / 86400000) }))
        .filter((x) => x.daysLeft <= 7)
        .sort((a, b) => a.daysLeft - b.daysLeft);

      const expiringHtml = expiringSoon.length
        ? expiringSoon.map(({ rec, daysLeft }) => {
            const pInfo = PLANS[rec.plan] || PLANS.basico;
            const badge = daysLeft < 0
              ? '<span class="mrd-b-red">Vencido hace ' + Math.abs(daysLeft) + 'd</span>'
              : (daysLeft === 0
                ? '<span class="mrd-b-red">Vence hoy</span>'
                : '<span class="mrd-b-amber">Quedan ' + daysLeft + 'd</span>');
            return '<div class="mrd-exp-row" data-exp-uid="' + esc(rec.uid) + '">'
              + '<div style="min-width:180px">'
              + '<div><strong>' + esc(rec.username) + '</strong> ' + badge + '</div>'
              + '<div style="font-size:12px;color:#7a6456">' + esc(pInfo.name) + ' · Vence: ' + esc(fmtDateShort(rec.subEnd)) + (rec.email ? ' · ' + esc(rec.email) : '') + '</div>'
              + '</div>'
              + '<button type="button" class="btn ghost sm mrd-stats-send-reminder" data-uid="' + esc(rec.uid) + '" data-email="' + esc(rec.email || '') + '">📧 Recordatorio</button>'
              + '</div>';
          }).join('')
        : '<p class="hint">¡Excelente! No hay clientes próximos a vencer en los próximos 7 días.</p>';

      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div id="mrd-latest-banner"></div>

        <div class="mrd-kpi-row">
          <div class="mrd-kpi">
            <b>$${total6mUsd}</b>
            <span>Ingresos 6 meses (RD$ ${total6mDop.toLocaleString('es-DO')})</span>
          </div>
          <div class="mrd-kpi">
            <b>$${realMonthRev.usd}</b>
            <span>Este mes (${realMonthRev.count} pagos · RD$ ${realMonthRev.dop.toLocaleString('es-DO')})</span>
          </div>
          <div class="mrd-kpi">
            <b>${renewalRate}%</b>
            <span>Tasa de renovación (${renewedClients}/${payingClients} clientes ≥2 pagos)</span>
          </div>
          <div class="mrd-kpi">
            <b>${couponsAppliedCount}</b>
            <span>Pagos con cupón aplicado</span>
          </div>
        </div>

        <div class="card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
            <h3 style="margin:0">📈 Ingresos mensuales (últimos 6 meses)</h3>
            <span style="font-size:12px;color:#7a6456">Basado en ${total6mCount} pagos aprobados</span>
          </div>
          <div class="mrd-chart-wrap" id="mrd-stats-monthly-chart">${monthlyChartSvg}</div>
        </div>

        <div class="mrd-stats-2col">
          <div class="card" style="margin:0">
            <h3 style="margin-top:0">🏦 Desglose por Banco</h3>
            <div class="mrd-chart-wrap" id="mrd-stats-bank-chart">${bankChartSvg}</div>
          </div>
          <div class="card" style="margin:0">
            <h3 style="margin-top:0">💎 Desglose por Plan</h3>
            <div class="mrd-chart-wrap" id="mrd-stats-plan-chart">${planChartSvg}</div>
          </div>
        </div>

        <div class="mrd-stats-2col">
          <div class="card" style="margin:0">
            <h3 style="margin-top:0">⏳ Próximos a vencer (≤ 7 días) (${expiringSoon.length})</h3>
            <p id="mrd-stats-rem-msg" class="mrd-msg"></p>
            <div id="mrd-stats-expiring-list">${expiringHtml}</div>
          </div>
          <div class="card" style="margin:0">
            <h3 style="margin-top:0">🎟️ Resumen de Cupones</h3>
            <div id="mrd-stats-coupons-box"><p class="hint">Cargando cupones…</p></div>
          </div>
        </div>

        <div class="card">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <h3 style="margin:0">📧 Correos de vencimiento enviados</h3>
            <button type="button" id="mrd-email-hist-refresh" class="btn ghost sm">Actualizar</button>
          </div>
          <div class="mrd-email-filters">
            <button type="button" class="mrd-ef-btn on" data-ef="all">Todos</button>
            <button type="button" class="mrd-ef-btn" data-ef="auto_1d">⏰ 1 día antes</button>
            <button type="button" class="mrd-ef-btn" data-ef="auto_expired">🚨 Vencido</button>
            <button type="button" class="mrd-ef-btn" data-ef="manual">📧 Manual</button>
            <input id="mrd-email-hist-search" type="search" placeholder="Buscar cliente o correo…" style="padding:5px 10px;border-radius:10px;border:1px solid var(--line,#f1dfd3);font-size:12.5px;min-width:180px">
          </div>
          <div id="mrd-email-hist-list"><p class="hint">Cargando historial de correos…</p></div>
        </div>
      `;

      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));
      mrdFillLatestBanner(containerEl);

      // Load Coupons summary
      const loadCouponsSummary = async () => {
        const box = containerEl.querySelector('#mrd-stats-coupons-box');
        if (!box) return;
        try {
          const res = await callMrdAdminRest(authOpt, 'GET', '/mrd/coupons', 'coupons_list', {});
          const list = Array.isArray(res.coupons) ? res.coupons : [];
          const activeCnt = list.filter((c) => c && c.enabled).length;
          const totalUses = list.reduce((s, c) => s + Number((c && c.usedCount) || 0), 0);
          const top = list.slice().sort((a, b) => Number(b.usedCount || 0) - Number(a.usedCount || 0)).slice(0, 5);
          if (!list.length) {
            box.innerHTML = '<p class="hint">No hay cupones creados todavía.</p>';
            return;
          }
          box.innerHTML = '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px;font-size:13px">'
            + '<span>Activos: <b>' + activeCnt + '</b> / ' + list.length + '</span>'
            + '<span>Usos acumulados: <b>' + totalUses + '</b></span>'
            + '</div>'
            + top.map((c) => {
              const lbl = c.type === 'percent' ? (c.value + '% desc.') : ('+' + c.value + ' días');
              const pill = c.enabled ? '<span class="mrd-b-green">Activo</span>' : '<span class="mrd-b-red">Inactivo</span>';
              return '<div class="mrd-stat-mini-row">'
                + '<span><strong style="font-family:ui-monospace,monospace">' + esc(c.code) + '</strong> · ' + esc(lbl) + '</span>'
                + '<span><b>' + Number(c.usedCount || 0) + '</b> uso' + (Number(c.usedCount || 0) === 1 ? '' : 's') + ' ' + pill + '</span>'
                + '</div>';
            }).join('');
        } catch (err) {
          box.innerHTML = '<p class="mrd-msg err">' + esc(err.message) + '</p>';
        }
      };

      // Load Email History
      let emailCache = [];
      let activeEmailFilter = 'all';
      const renderEmailHistory = () => {
        const listEl = containerEl.querySelector('#mrd-email-hist-list');
        if (!listEl) return;
        const q = String((containerEl.querySelector('#mrd-email-hist-search') || {}).value || '').trim().toLowerCase();
        const filtered = emailCache.filter((e) => {
          if (activeEmailFilter !== 'all' && e.type !== activeEmailFilter) return false;
          if (q) {
            const hay = ((e.user || '') + ' ' + (e.email || '') + ' ' + (e.uid || '') + ' ' + (e.subject || '')).toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });
        if (!filtered.length) {
          listEl.innerHTML = '<p class="hint">No hay correos registrados con este filtro.</p>';
          return;
        }
        listEl.innerHTML = filtered.slice(0, 100).map((e) => {
          const typeBadge = e.type === 'auto_1d'
            ? '<span class="mrd-etype mrd-etype-1d">⏰ 1 día antes</span>'
            : (e.type === 'auto_expired'
              ? '<span class="mrd-etype mrd-etype-exp">🚨 Vencido</span>'
              : '<span class="mrd-etype mrd-etype-man">📧 Manual</span>');
          const planLbl = e.plan ? ((PLANS[e.plan] && PLANS[e.plan].name) || e.plan) : '';
          return '<div class="mrd-email-row">'
            + '<div style="min-width:200px">'
            + '<div><strong>' + esc(e.user || e.uid || 'Cliente') + '</strong> ' + typeBadge + '</div>'
            + '<div style="font-size:12px;color:#5c4637">' + esc(e.email || '—') + (planLbl ? ' · Plan ' + esc(planLbl) : '') + (e.daysLeft != null ? ' · ' + (e.daysLeft < 0 ? 'Vencido hace ' + Math.abs(e.daysLeft) + 'd' : e.daysLeft + 'd rest.') : '') + '</div>'
            + (e.subject ? '<div style="font-size:11.5px;color:#8b7364">' + esc(e.subject) + '</div>' : '')
            + '</div>'
            + '<div style="font-size:11.5px;color:#7a6456;white-space:nowrap">' + esc(fmtDrDateTime(e.ts)) + '</div>'
            + '</div>';
        }).join('');
      };

      const loadEmailHistory = async () => {
        const listEl = containerEl.querySelector('#mrd-email-hist-list');
        if (listEl) listEl.innerHTML = '<p class="hint">Cargando historial de correos…</p>';
        try {
          const res = await callMrdAdmin(authOpt, { op: 'email_history' });
          emailCache = Array.isArray(res.emails) ? res.emails : [];
          renderEmailHistory();
        } catch (err) {
          if (listEl) listEl.innerHTML = '<p class="mrd-msg err">No se pudo cargar el historial: ' + esc(err.message) + '</p>';
        }
      };

      containerEl.querySelectorAll('.mrd-ef-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeEmailFilter = btn.getAttribute('data-ef') || 'all';
          containerEl.querySelectorAll('.mrd-ef-btn').forEach((b) => b.classList.toggle('on', b === btn));
          renderEmailHistory();
        });
      });
      const searchEl = containerEl.querySelector('#mrd-email-hist-search');
      if (searchEl) searchEl.addEventListener('input', renderEmailHistory);
      const refBtn = containerEl.querySelector('#mrd-email-hist-refresh');
      if (refBtn) refBtn.addEventListener('click', loadEmailHistory);

      // Direct reminder buttons in Expiring Soon list
      containerEl.querySelectorAll('.mrd-stats-send-reminder').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const uid = btn.dataset.uid;
          const rec = users[uid] || {};
          const email = btn.dataset.email || rec.email || '';
          const ok = await mrdConfirmDialog({
            title: 'Enviar recordatorio por correo',
            text: '¿Enviar correo de recordatorio de vencimiento a ' + (rec.username || uid) + (email ? (' (' + email + ')') : '') + '?',
            okLabel: '📧 Enviar ahora',
          });
          if (!ok) return;
          btn.disabled = true;
          const msgEl = containerEl.querySelector('#mrd-stats-rem-msg');
          try {
            const res = await callMrdAdmin(authOpt, { op: 'send_expiry_reminder', uid, email });
            if (msgEl) {
              msgEl.textContent = '📧 Recordatorio enviado a ' + (res.to || res.maskedTo || email);
              msgEl.className = 'mrd-msg ok';
            }
            loadEmailHistory();
          } catch (err) {
            if (msgEl) {
              msgEl.textContent = 'Error al enviar recordatorio: ' + err.message;
              msgEl.className = 'mrd-msg err';
            }
          } finally {
            btn.disabled = false;
          }
        });
      });

      loadCouponsSummary();
      loadEmailHistory();
      return;
    }

    if (activeSubtab === 'coupons') {
      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div id="mrd-latest-banner"></div>
        <div class="card form">
          <h3>🎟️ Crear cupón de descuento o días extra</h3>
          <div class="mrd-grid-2">
            <label>Código del cupón (A-Z, 0-9, _ o -)
              <input id="mrd-cpn-code" type="text" maxlength="32" placeholder="Ej: PROMO20 o EXTRA7">
            </label>
            <label>Tipo de beneficio
              <select id="mrd-cpn-type">
                <option value="percent">% Descuento (1–90%)</option>
                <option value="extra_days">Días extra (1–60 días)</option>
              </select>
            </label>
            <label>Valor (% o días)
              <input id="mrd-cpn-value" type="number" min="1" max="90" value="15">
            </label>
            <label>Límite de usos (0 = ilimitado)
              <input id="mrd-cpn-maxuses" type="number" min="0" max="100000" value="0">
            </label>
            <label style="grid-column:1/-1">Fecha de vencimiento (opcional)
              <input id="mrd-cpn-expires" type="date">
            </label>
          </div>
          <div class="row" style="margin-top:10px">
            <button type="button" id="mrd-cpn-create-btn" class="btn main sm">🎟️ Crear cupón</button>
            <button type="button" id="mrd-cpn-refresh-btn" class="btn ghost sm">Actualizar</button>
          </div>
          <p id="mrd-cpn-msg" class="mrd-msg"></p>
        </div>
        <div class="card">
          <h3>📋 Cupones activos e historial</h3>
          <div id="mrd-cpn-list"><p class="hint">Cargando cupones…</p></div>
        </div>
      `;
      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));
      mrdFillLatestBanner(containerEl);

      const setCpnMsg = (txt, ok) => {
        const el = containerEl.querySelector('#mrd-cpn-msg');
        if (!el) return;
        el.textContent = txt;
        el.className = 'mrd-msg ' + (ok ? 'ok' : 'err');
      };

      const loadCoupons = async () => {
        const listEl = containerEl.querySelector('#mrd-cpn-list');
        if (!listEl) return;
        try {
          const res = await callMrdAdminRest(authOpt, 'GET', '/mrd/coupons', 'coupons_list', {});
          const items = Array.isArray(res.coupons) ? res.coupons : [];
          if (!items.length) {
            listEl.innerHTML = '<p class="hint">No hay cupones creados todavía.</p>';
            return;
          }
          listEl.innerHTML = items.map((c) => {
            const label = c.type === 'percent' ? (c.value + '% desc.') : ('+' + c.value + ' días extra');
            const usesTxt = (c.usedCount || 0) + ' / ' + (c.maxUses ? c.maxUses : '∞');
            const expTxt = c.expiresAt ? fmtDateShort(Date.parse(c.expiresAt)) : 'Sin vencimiento';
            const pill = c.enabled ? '<span class="mrd-b-green">Activo</span>' : '<span class="mrd-b-red">Inactivo</span>';
            return `
              <div class="mrd-row-card" data-cpn-code="${esc(c.code)}">
                <div class="mrd-row-top">
                  <div><strong style="font-family:ui-monospace,monospace">${esc(c.code)}</strong> · <b>${esc(label)}</b></div>
                  <div class="mrd-row-meta">${pill}</div>
                </div>
                <div style="font-size:12px;color:#7a6456;margin-bottom:8px">
                  Usos: <b>${esc(usesTxt)}</b> · Vence: <b>${esc(expTxt)}</b>
                </div>
                <div class="mrd-row-controls">
                  <button type="button" class="btn ghost sm mrd-cpn-toggle" data-code="${esc(c.code)}" data-next="${c.enabled ? '0' : '1'}">${c.enabled ? '⏸️ Desactivar' : '▶️ Activar'}</button>
                  <button type="button" class="btn ghost sm mrd-cpn-delete" data-code="${esc(c.code)}" style="color:#b42318;border-color:#f4b4b4">🗑️ Eliminar</button>
                </div>
              </div>
            `;
          }).join('');
          listEl.querySelectorAll('.mrd-cpn-toggle').forEach((btn) => {
            btn.addEventListener('click', async () => {
              btn.disabled = true;
              try {
                await callMrdAdminRest(authOpt, 'POST', '/mrd/coupons/toggle', 'coupons_toggle', {
                  code: btn.dataset.code,
                  enabled: btn.dataset.next === '1',
                });
                setCpnMsg('Cupón ' + btn.dataset.code + ' actualizado.', true);
                loadCoupons();
              } catch (err) {
                setCpnMsg(err.message, false);
                btn.disabled = false;
              }
            });
          });
          listEl.querySelectorAll('.mrd-cpn-delete').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const ok = await mrdConfirmDialog({
                title: 'Eliminar cupón',
                text: '¿Seguro que deseas eliminar el cupón ' + btn.dataset.code + '?',
                okLabel: 'Sí, eliminar',
                danger: true,
              });
              if (!ok) return;
              btn.disabled = true;
              try {
                const c = btn.dataset.code;
                await callMrdAdminRest(authOpt, 'DELETE', '/mrd/coupons?code=' + encodeURIComponent(c), 'coupons_delete', { code: c });
                setCpnMsg('Cupón ' + c + ' eliminado.', true);
                loadCoupons();
              } catch (err) {
                setCpnMsg(err.message, false);
                btn.disabled = false;
              }
            });
          });
        } catch (err) {
          listEl.innerHTML = '<p class="mrd-msg err">' + esc(err.message) + '</p>';
        }
      };
      loadCoupons();

      containerEl.querySelector('#mrd-cpn-refresh-btn').addEventListener('click', loadCoupons);
      containerEl.querySelector('#mrd-cpn-create-btn').addEventListener('click', async () => {
        const code = containerEl.querySelector('#mrd-cpn-code').value.trim().toUpperCase();
        const type = containerEl.querySelector('#mrd-cpn-type').value;
        const value = Number(containerEl.querySelector('#mrd-cpn-value').value);
        const maxUses = Number(containerEl.querySelector('#mrd-cpn-maxuses').value || 0);
        const expiresAt = containerEl.querySelector('#mrd-cpn-expires').value.trim();
        try {
          setCpnMsg('Creando cupón…', true);
          await callMrdAdminRest(authOpt, 'POST', '/mrd/coupons/create', 'coupons_create', {
            code,
            type,
            value,
            maxUses: maxUses > 0 ? maxUses : null,
            expiresAt: expiresAt || null,
          });
          containerEl.querySelector('#mrd-cpn-code').value = '';
          setCpnMsg('Cupón ' + code + ' creado correctamente.', true);
          loadCoupons();
        } catch (err) {
          setCpnMsg(err.message, false);
        }
      });
      return;
    }

    if (activeSubtab === 'announcement') {
      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div id="mrd-latest-banner"></div>
        <div class="card form">
          <h3>📢 Banner de Anuncio Global (clientes y MacroRD Browser)</h3>
          <p class="hint" style="margin:0 0 10px">Se muestra en la parte superior de 🌐 Navegadores para todos los clientes y también en MacroRD Browser v2.9.0.</p>
          <label style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:10px">
            <input id="mrd-ann-enabled" type="checkbox" style="width:auto">
            Activar anuncio global
          </label>
          <div class="mrd-grid-2">
            <label>Título del anuncio
              <input id="mrd-ann-title" type="text" maxlength="120" placeholder="Ej: Mantenimiento programado o Nueva versión">
            </label>
            <label>Tipo / color
              <select id="mrd-ann-type">
                <option value="info">ℹ️ Info (azul)</option>
                <option value="success">✅ Éxito (verde)</option>
                <option value="warning">⚠️ Aviso (ámbar)</option>
                <option value="danger">🚨 Urgente (rojo)</option>
              </select>
            </label>
            <label style="grid-column:1/-1">Mensaje
              <textarea id="mrd-ann-message" class="mrd-modal-ta" maxlength="600" placeholder="Texto que verán los clientes..."></textarea>
            </label>
            <label style="grid-column:1/-1">Enlace CTA opcional (debe comenzar con https://)
              <input id="mrd-ann-cta" type="url" maxlength="400" placeholder="https://ghostdr.app/">
            </label>
          </div>
          <div id="mrd-ann-preview" style="margin-top:10px"></div>
          <div class="row" style="margin-top:10px">
            <button type="button" id="mrd-ann-save" class="btn main sm">📢 Guardar anuncio</button>
          </div>
          <p id="mrd-ann-msg" class="mrd-msg"></p>
        </div>
      `;
      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));
      mrdFillLatestBanner(containerEl);

      const updateAnnPreview = () => {
        const prev = containerEl.querySelector('#mrd-ann-preview');
        if (!prev) return;
        const draft = {
          enabled: true,
          title: containerEl.querySelector('#mrd-ann-title').value.trim(),
          message: containerEl.querySelector('#mrd-ann-message').value.trim(),
          type: containerEl.querySelector('#mrd-ann-type').value,
          ctaUrl: containerEl.querySelector('#mrd-ann-cta').value.trim(),
        };
        prev.innerHTML = renderAnnouncementBannerHtml(draft) || '<p class="hint">Vista previa vacía (agrega título o mensaje).</p>';
      };

      fetchAnnouncement().then((ann) => {
        if (!containerEl.isConnected) return;
        containerEl.querySelector('#mrd-ann-enabled').checked = Boolean(ann.enabled);
        containerEl.querySelector('#mrd-ann-title').value = ann.title || '';
        containerEl.querySelector('#mrd-ann-message').value = ann.message || '';
        containerEl.querySelector('#mrd-ann-type').value = ann.type || 'info';
        containerEl.querySelector('#mrd-ann-cta').value = ann.ctaUrl || '';
        updateAnnPreview();
      });

      ['#mrd-ann-title', '#mrd-ann-message', '#mrd-ann-type', '#mrd-ann-cta'].forEach((sel) => {
        const el = containerEl.querySelector(sel);
        if (el) el.addEventListener('input', updateAnnPreview);
      });

      containerEl.querySelector('#mrd-ann-save').addEventListener('click', async () => {
        const msgEl = containerEl.querySelector('#mrd-ann-msg');
        try {
          msgEl.textContent = 'Guardando anuncio…';
          msgEl.className = 'mrd-msg ok';
          await callMrdAdmin(authOpt, {
            op: 'set_announcement',
            enabled: containerEl.querySelector('#mrd-ann-enabled').checked,
            title: containerEl.querySelector('#mrd-ann-title').value.trim(),
            message: containerEl.querySelector('#mrd-ann-message').value.trim(),
            type: containerEl.querySelector('#mrd-ann-type').value,
            ctaUrl: containerEl.querySelector('#mrd-ann-cta').value.trim(),
          });
          msgEl.textContent = 'Anuncio global guardado correctamente.';
          msgEl.className = 'mrd-msg ok';
          updateAnnPreview();
        } catch (err) {
          msgEl.textContent = err.message;
          msgEl.className = 'mrd-msg err';
        }
      });
      return;
    }

    if (activeSubtab === 'releases') {
      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div id="mrd-latest-banner"></div>
        <div class="card form">
          <h3>📦 Publicar / actualizar versión de MacroRD Browser</h3>
          <p class="hint" style="margin:0 0 10px">Actualiza la versión que se anuncia en <code>/mrd/browser/latest</code> (solo afecta MacroRD Browser, nunca el bot activo).</p>
          <div class="mrd-grid-2">
            <label>Versión (semver)
              <input id="mrd-rel-version" type="text" placeholder="Ej: 2.6.6">
            </label>
            <label>Fecha de lanzamiento (YYYY-MM-DD)
              <input id="mrd-rel-date" type="text" placeholder="2026-12-24">
            </label>
            <label style="grid-column:1/-1">URL del instalador (.exe HTTPS)
              <input id="mrd-rel-url" type="url" placeholder="https://github.com/.../MacroRD-Browser-Setup-2.6.6.exe">
            </label>
            <label>Tamaño en bytes
              <input id="mrd-rel-size" type="number" min="0" step="1" placeholder="92241049">
            </label>
            <label>SHA-256 (opcional, 64 hex)
              <input id="mrd-rel-sha" type="text" maxlength="64" placeholder="hash sha256 en minúsculas">
            </label>
            <label style="grid-column:1/-1">Notas de la versión (una por línea)
              <textarea id="mrd-rel-notes" class="mrd-modal-ta" placeholder="Mejora 1&#10;Corrección 2"></textarea>
            </label>
          </div>
          <div class="row" style="margin-top:10px">
            <button type="button" id="mrd-rel-save" class="btn main sm">📦 Publicar versión</button>
            <button type="button" id="mrd-rel-refresh" class="btn ghost sm">Recargar actual</button>
          </div>
          <p id="mrd-rel-msg" class="mrd-msg"></p>
        </div>
      `;
      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));
      mrdFillLatestBanner(containerEl);

      const loadReleaseForm = async () => {
        const rel = await fetchBrowserLatest();
        if (!rel || !containerEl.isConnected) return;
        const setVal = (sel, val) => { const el = containerEl.querySelector(sel); if (el) el.value = val; };
        setVal('#mrd-rel-version', rel.version || '');
        setVal('#mrd-rel-date', rel.releaseDate || '');
        setVal('#mrd-rel-url', rel.installerUrl || '');
        setVal('#mrd-rel-size', rel.sizeBytes ? String(rel.sizeBytes) : '');
        setVal('#mrd-rel-sha', rel.sha256 || '');
        setVal('#mrd-rel-notes', Array.isArray(rel.notes) ? rel.notes.join('\n') : '');
      };
      loadReleaseForm();

      containerEl.querySelector('#mrd-rel-refresh').addEventListener('click', () => { mrdFillLatestBanner(containerEl); loadReleaseForm(); });
      containerEl.querySelector('#mrd-rel-save').addEventListener('click', async () => {
        const msgEl = containerEl.querySelector('#mrd-rel-msg');
        const version = containerEl.querySelector('#mrd-rel-version').value.trim().replace(/^v/i, '');
        const installerUrl = containerEl.querySelector('#mrd-rel-url').value.trim();
        const sizeBytes = Number(containerEl.querySelector('#mrd-rel-size').value) || 0;
        const sha256 = containerEl.querySelector('#mrd-rel-sha').value.trim().toLowerCase();
        const releaseDate = containerEl.querySelector('#mrd-rel-date').value.trim() || new Date().toISOString().slice(0, 10);
        const notes = containerEl.querySelector('#mrd-rel-notes').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
        if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) {
          msgEl.textContent = 'Versión inválida. Usa formato semver, ej: 2.6.6';
          msgEl.className = 'mrd-msg err';
          return;
        }
        if (!/^https:\/\//i.test(installerUrl)) {
          msgEl.textContent = 'La URL del instalador debe iniciar con https://';
          msgEl.className = 'mrd-msg err';
          return;
        }
        const ok = await mrdConfirmDialog({
          title: 'Publicar versión v' + version,
          html: 'Se actualizará la versión online de MacroRD Browser en <code>/mrd/browser/latest</code> a <b>v' + esc(version) + '</b>.',
          okLabel: 'Publicar versión',
        });
        if (!ok) return;
        try {
          msgEl.textContent = 'Publicando versión...';
          msgEl.className = 'mrd-msg ok';
          await callMrdAdmin(authOpt, {
            op: 'set_browser_release',
            release: { version, installerUrl, sizeBytes, sha256, releaseDate, notes },
          });
          msgEl.textContent = 'Versión v' + version + ' publicada correctamente.';
          mrdFillLatestBanner(containerEl);
        } catch (err) {
          msgEl.textContent = 'Error: ' + err.message;
          msgEl.className = 'mrd-msg err';
        }
      });
      return;
    }

    if (activeSubtab === 'audit') {
      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div class="card">
          <div class="mrd-row-top">
            <h3 style="margin:0">📋 Auditoría de MacroRD Browser</h3>
            <button type="button" id="mrd-audit-refresh" class="btn ghost sm">Actualizar</button>
          </div>
          <input type="search" id="mrd-audit-filter" class="mrd-search" placeholder="Filtrar eventos por usuario, acción o confirmación...">
          <p id="mrd-audit-msg" class="mrd-msg"></p>
          <div id="mrd-audit-body"><p class="hint">Cargando historial de auditoría...</p></div>
        </div>
      `;
      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      const jumpBtn = containerEl.querySelector('#mrd-jump-pending-pays');
      if (jumpBtn) jumpBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));

      const renderAuditRows = (items) => {
        const body = containerEl.querySelector('#mrd-audit-body');
        if (!body) return;
        const qAud = (containerEl.querySelector('#mrd-audit-filter') || {}).value || '';
        const ql = qAud.trim().toLowerCase();
        const shown = ql ? items.filter((ev) => JSON.stringify(ev || {}).toLowerCase().includes(ql)) : items;
        if (!shown.length) {
          body.innerHTML = '<p class="hint">No hay eventos de auditoría que coincidan.</p>';
          return;
        }
        body.innerHTML = shown.map((ev) => {
          const act = String(ev.action || 'evento');
          const cls = /approve|release|set_browser/.test(act) ? 'mrd-b-green' : (/reject|revoke|delete/.test(act) ? 'mrd-b-red' : 'mrd-b-amber');
          const details = [];
          if (ev.targetUser || ev.targetUid) details.push('Cliente: <b>' + esc(ev.targetUser || ev.targetUid) + '</b>');
          if (ev.plan) details.push('Plan: <b>' + esc(ev.plan) + '</b>');
          if (ev.confirmationNumber) details.push('Ref: <b>' + esc(ev.confirmationNumber) + '</b>');
          if (ev.version) details.push('Versión: <b>v' + esc(ev.version) + '</b>');
          if (ev.licenseId) details.push('Licencia: <b>' + esc(ev.licenseId) + '</b>');
          if (ev.rejectReason) details.push('Motivo: ' + esc(ev.rejectReason));
          if (ev.reason) details.push('Motivo: ' + esc(ev.reason));
          if (ev.usdToDopRate) details.push('Tasa: RD$ ' + esc(ev.usdToDopRate));
          return `
            <div class="mrd-audit-item">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="${cls}">${esc(act)}</span>
                <small style="color:#7a6456">${esc(fmtDrDateTime(ev.at))}</small>
              </div>
              ${details.length ? '<div style="margin-top:4px;color:#5b463a">' + details.join(' · ') + '</div>' : ''}
            </div>
          `;
        }).join('');
      };

      let auditCache = [];
      const loadAudit = async () => {
        const msgEl = containerEl.querySelector('#mrd-audit-msg');
        try {
          const res = await callMrdAdmin(authOpt, { op: 'audit' });
          auditCache = Array.isArray(res.audit) ? res.audit : [];
          renderAuditRows(auditCache);
        } catch (err) {
          if (msgEl) { msgEl.textContent = 'Error cargando auditoría: ' + err.message; msgEl.className = 'mrd-msg err'; }
        }
      };
      loadAudit();
      containerEl.querySelector('#mrd-audit-refresh').addEventListener('click', loadAudit);
      containerEl.querySelector('#mrd-audit-filter').addEventListener('input', () => renderAuditRows(auditCache));
      return;
    }

    if (activeSubtab === 'payments') {
      const rateVal = Number(cfg.usdToDopRate) > 0 ? Number(cfg.usdToDopRate) : DEFAULT_PAY_CFG.usdToDopRate;
      const timeVal = String(cfg.confirmTimeText || DEFAULT_PAY_CFG.confirmTimeText);
      const supportVal = String(cfg.supportUrl || DEFAULT_PAY_CFG.supportUrl);
      const liveBanks = resolveLiveBanks(cfg.banks);
      const statusFilteredPayments = activePayFilter === 'pending'
        ? pendingPayments
        : activePayFilter === 'approved'
          ? approvedPayments
          : activePayFilter === 'rejected'
            ? rejectedPayments
            : payments;
      const availableMonths = Array.from(new Set(payments.map((p) => {
        const d = p && p.createdAt ? new Date(p.createdAt) : null;
        if (!d || isNaN(d.getTime())) return '';
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      }).filter(Boolean))).sort().reverse();
      const shownPayments = activePayMonth && activePayMonth !== 'all'
        ? statusFilteredPayments.filter((p) => {
            const d = p && p.createdAt ? new Date(p.createdAt) : null;
            if (!d || isNaN(d.getTime())) return false;
            return (d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')) === activePayMonth;
          })
        : statusFilteredPayments;

      const payCardsHtml = shownPayments.length
        ? shownPayments.map((pay) => {
            const stPill = pay.status === 'approved'
              ? '<span class="mrd-b-green">✅ Aprobado</span>'
              : pay.status === 'rejected'
                ? '<span class="mrd-b-red">❌ Rechazado</span>'
                : '<span class="mrd-b-amber">⏳ Pendiente</span>';
            const ocrPill = pay.ocrStatus === 'auto'
              ? '<span class="mrd-b-green">✓ OCR automático</span>'
              : '<span class="mrd-b-amber">⚠️ Revisión manual</span>';
            const dopStr = Number(pay.amountDop || Math.round((pay.amountUsd || 0) * rateVal)).toLocaleString('es-DO');
            return `
              <div class="mrd-pay-card ${esc(pay.status)}" data-pay-id="${esc(pay.id)}">
                <div class="mrd-row-top">
                  <div>
                    <strong>${esc(pay.username || pay.uid)}</strong>
                    <span style="margin-left:6px;font-size:13px;color:#5b463a">${esc(pay.planName || pay.plan)} (${pay.maxProfiles || ''} nav.)</span>
                  </div>
                  <div class="mrd-row-meta">${stPill}</div>
                </div>
                <div style="font-size:14px;margin-bottom:6px">
                  <b>$${pay.amountUsd} USD</b> · <b style="color:#d9770f">RD$ ${esc(dopStr)}</b> · <span>🏦 ${esc(pay.bankName || pay.bank)}</span>
                  ${pay.couponCode ? ' · <span class="mrd-b-green">🎟️ ' + esc(pay.couponCode) + (pay.couponType === 'extra_days' ? (' (+' + (pay.extraDays || pay.couponValue || 0) + 'd)') : (pay.discountUsd ? (' (-$' + pay.discountUsd + ')') : '')) + '</span>' : ''}
                </div>
                <div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-bottom:6px">
                  <span style="font-size:12px;color:#7a6456">Nº Confirmación:</span>
                  <span class="mrd-pay-code">${esc(pay.confirmationDisplay || pay.confirmationNumber || 'Revisión manual')}</span>
                  ${ocrPill}
                </div>
                <div style="font-size:12px;color:#7a6456;margin-bottom:8px">
                  Enviado: ${esc(fmtDrDateTime(pay.createdAt))}
                  ${pay.reviewedAt ? ' · Revisado: ' + esc(fmtDrDateTime(pay.reviewedAt)) : ''}
                  ${pay.rejectReason ? '<div style="color:#b42318;margin-top:3px"><b>Motivo rechazo:</b> ' + esc(pay.rejectReason) + '</div>' : ''}
                </div>
                <div class="mrd-row-controls">
                  <button type="button" class="btn ghost sm mrd-pay-view" data-pay-id="${esc(pay.id)}">🖼️ Ver capture</button>
                  ${pay.status === 'pending' ? `
                    <button type="button" class="btn main sm mrd-pay-approve" data-pay-id="${esc(pay.id)}">✅ Confirmar y activar plan</button>
                    <button type="button" class="btn danger sm mrd-pay-reject" data-pay-id="${esc(pay.id)}">❌ Rechazar</button>
                  ` : ''}
                  <button type="button" class="btn ghost sm mrd-pay-delete" data-pay-id="${esc(pay.id)}" style="color:#b42318;border-color:#f4b4b4">🗑️ Eliminar</button>
                </div>
              </div>
            `;
          }).join('')
        : '<p class="hint">No hay pagos en esta categoría.</p>';

      containerEl.innerHTML = `
        ${subtabsHtml}
        ${pendingBannerHtml}
        <div id="mrd-latest-banner"></div>
        <div class="mrd-kpis">
          <div class="mrd-kpi"><b>$${realMonthRev.usd} USD</b><span>Cobrado este mes (RD$ ${realMonthRev.dop.toLocaleString('es-DO')})</span></div>
          <div class="mrd-kpi"><b>$${estRevenue}</b><span>Ingresos est./mes</span></div>
          <div class="mrd-kpi"><b>${pendingPayments.length}</b><span>Pagos pendientes</span></div>
          <div class="mrd-kpi"><b>${approvedPayments.length}</b><span>Aprobados totales</span></div>
        </div>
        <div class="card form">
          <h3>⚙️ Configuración de pagos, cuentas bancarias y soporte</h3>
          <div class="mrd-grid-2">
            <label>Tasa USD → RD$ (pesos por dólar)
              <input id="mrd-paycfg-rate" type="number" step="0.01" min="1" max="10000" value="${esc(fmtRate(rateVal))}">
            </label>
            <label>Tiempo estimado de confirmación
              <input id="mrd-paycfg-time" type="text" maxlength="120" placeholder="5 a 30 minutos" value="${esc(timeVal)}">
            </label>
            <label style="grid-column:1/-1">Enlace Soporte / WhatsApp (botón clientes)
              <input id="mrd-paycfg-support" type="url" maxlength="300" placeholder="https://wa.me/1809..." value="${esc(supportVal)}">
            </label>
          </div>
          <div class="mrd-bank-edit-card">
            <h4>🏦 Cuenta Banco BHD León</h4>
            <div class="mrd-grid-2">
              <label>Nombre banco<input id="mrd-bank-bhd-name" type="text" value="${esc(liveBanks.bhd.name)}"></label>
              <label>Tipo de cuenta<input id="mrd-bank-bhd-type" type="text" value="${esc(liveBanks.bhd.accountType)}"></label>
              <label>Titular<input id="mrd-bank-bhd-holder" type="text" value="${esc(liveBanks.bhd.holder)}"></label>
              <label>Número de cuenta<input id="mrd-bank-bhd-num" type="text" value="${esc(liveBanks.bhd.accountNumber)}"></label>
              <label>Cédula<input id="mrd-bank-bhd-ced" type="text" value="${esc(liveBanks.bhd.cedula || '')}"></label>
            </div>
          </div>
          <div class="mrd-bank-edit-card">
            <h4>🏦 Cuenta Banreservas</h4>
            <div class="mrd-grid-2">
              <label>Nombre banco<input id="mrd-bank-br-name" type="text" value="${esc(liveBanks.banreservas.name)}"></label>
              <label>Tipo de cuenta<input id="mrd-bank-br-type" type="text" value="${esc(liveBanks.banreservas.accountType)}"></label>
              <label>Titular<input id="mrd-bank-br-holder" type="text" value="${esc(liveBanks.banreservas.holder)}"></label>
              <label>Número de cuenta<input id="mrd-bank-br-num" type="text" value="${esc(liveBanks.banreservas.accountNumber)}"></label>
              <label>Cédula (opcional)<input id="mrd-bank-br-ced" type="text" value="${esc(liveBanks.banreservas.cedula || '')}"></label>
            </div>
          </div>
          <div class="row" style="margin-top:10px">
            <button type="button" id="mrd-paycfg-save" class="btn main sm">Guardar configuración y cuentas</button>
            <button type="button" id="mrd-pay-refresh" class="btn ghost sm">Actualizar</button>
          </div>
          <p id="mrd-paycfg-msg" class="mrd-msg"></p>
        </div>

        <div class="card">
          <h3>💳 Pagos de planes MacroRD Browser</h3>
          <div class="mrd-pay-filters" style="align-items:center">
            <button type="button" class="mrd-pf-btn ${activePayFilter === 'pending' ? 'on' : ''}" data-pf="pending">Pendientes (${pendingPayments.length})</button>
            <button type="button" class="mrd-pf-btn ${activePayFilter === 'approved' ? 'on' : ''}" data-pf="approved">Aprobados (${approvedPayments.length})</button>
            <button type="button" class="mrd-pf-btn ${activePayFilter === 'rejected' ? 'on' : ''}" data-pf="rejected">Rechazados (${rejectedPayments.length})</button>
            <button type="button" class="mrd-pf-btn ${activePayFilter === 'all' ? 'on' : ''}" data-pf="all">Todos (${payments.length})</button>
            <select id="mrd-pay-month-filter" aria-label="Filtrar por mes" style="padding:6px 10px;border-radius:10px;border:1px solid var(--line,#f1dfd3);font-size:12.5px">
              <option value="all" ${activePayMonth === 'all' ? 'selected' : ''}>Todos los meses</option>
              ${availableMonths.map((ym) => '<option value="' + esc(ym) + '" ' + (activePayMonth === ym ? 'selected' : '') + '>' + esc(ym) + '</option>').join('')}
            </select>
            <button type="button" id="mrd-export-payments-csv" class="btn ghost sm">📥 Exportar Pagos CSV</button>
          </div>
          <p id="mrd-pay-list-msg" class="mrd-msg"></p>
          <div id="mrd-pay-list-body">${payCardsHtml}</div>
        </div>
      `;

      const setMsg = (sel, text, ok) => {
        const el = containerEl.querySelector(sel);
        if (!el) return;
        el.textContent = text;
        el.className = 'mrd-msg ' + (ok ? 'ok' : 'err');
      };

      containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
        b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
      });
      containerEl.querySelectorAll('[data-pf]').forEach((b) => {
        b.addEventListener('click', () => reload({ _payFilter: b.getAttribute('data-pf') }));
      });
      const monthSel = containerEl.querySelector('#mrd-pay-month-filter');
      if (monthSel) monthSel.addEventListener('change', () => reload({ _payMonth: monthSel.value }));
      const expPayCsvBtn = containerEl.querySelector('#mrd-export-payments-csv');
      if (expPayCsvBtn) {
        expPayCsvBtn.addEventListener('click', () => {
          const headers = ['Fecha', 'Cliente', 'Plan', 'Monto USD', 'Monto RD$', 'Banco', 'Confirmación', 'Estado', 'Cupón'];
          const rows = shownPayments.map((p) => [
            fmtDrDateTime(p.createdAt),
            p.username || p.uid || '',
            p.planName || p.plan || '',
            p.amountUsd != null ? p.amountUsd : '',
            p.amountDop != null ? p.amountDop : '',
            p.bankName || p.bank || '',
            p.confirmationDisplay || p.confirmationNumber || '',
            p.status || '',
            p.couponCode || '',
          ]);
          const csv = buildCsvString(headers, rows);
          const tag = activePayMonth && activePayMonth !== 'all' ? activePayMonth : new Date().toISOString().slice(0, 10);
          downloadCsvFile('macrord-pagos-' + tag + '.csv', csv);
          setMsg('#mrd-pay-list-msg', 'CSV exportado (' + shownPayments.length + ' pagos).', true);
        });
      }
      containerEl.querySelector('#mrd-pay-refresh').addEventListener('click', () => reload());
      mrdFillLatestBanner(containerEl);

      containerEl.querySelector('#mrd-paycfg-save').addEventListener('click', async () => {
        const rate = Number(containerEl.querySelector('#mrd-paycfg-rate').value);
        const confirmTimeText = containerEl.querySelector('#mrd-paycfg-time').value.trim();
        const supportUrl = containerEl.querySelector('#mrd-paycfg-support').value.trim();
        const banks = {
          bhd: {
            id: 'bhd',
            name: containerEl.querySelector('#mrd-bank-bhd-name').value.trim() || PAYMENT_BANKS.bhd.name,
            accountType: containerEl.querySelector('#mrd-bank-bhd-type').value.trim() || PAYMENT_BANKS.bhd.accountType,
            holder: containerEl.querySelector('#mrd-bank-bhd-holder').value.trim() || PAYMENT_BANKS.bhd.holder,
            accountNumber: containerEl.querySelector('#mrd-bank-bhd-num').value.trim() || PAYMENT_BANKS.bhd.accountNumber,
            cedula: containerEl.querySelector('#mrd-bank-bhd-ced').value.trim(),
          },
          banreservas: {
            id: 'banreservas',
            name: containerEl.querySelector('#mrd-bank-br-name').value.trim() || PAYMENT_BANKS.banreservas.name,
            accountType: containerEl.querySelector('#mrd-bank-br-type').value.trim() || PAYMENT_BANKS.banreservas.accountType,
            holder: containerEl.querySelector('#mrd-bank-br-holder').value.trim() || PAYMENT_BANKS.banreservas.holder,
            accountNumber: containerEl.querySelector('#mrd-bank-br-num').value.trim() || PAYMENT_BANKS.banreservas.accountNumber,
            cedula: containerEl.querySelector('#mrd-bank-br-ced').value.trim(),
          },
        };
        if (!Number.isFinite(rate) || rate <= 0) {
          setMsg('#mrd-paycfg-msg', 'Ingresa una tasa USD → RD$ válida.', false);
          return;
        }
        try {
          setMsg('#mrd-paycfg-msg', 'Guardando configuración y cuentas...', true);
          await callMrdAdmin(authOpt, {
            op: 'update_payment_config',
            usdToDopRate: rate,
            confirmTimeText: confirmTimeText || DEFAULT_PAY_CFG.confirmTimeText,
            supportUrl: supportUrl || DEFAULT_PAY_CFG.supportUrl,
            banks,
          });
          setMsg('#mrd-paycfg-msg', 'Configuración, soporte y cuentas bancarias guardadas.', true);
        } catch (err) {
          setMsg('#mrd-paycfg-msg', 'Error: ' + err.message, false);
        }
      });

      const doApprove = async (payId) => {
        try {
          setMsg('#mrd-pay-list-msg', 'Confirmando pago y activando plan...', true);
          await callMrdAdmin(authOpt, { op: 'approve_payment', paymentId: payId });
          reload();
        } catch (err) {
          setMsg('#mrd-pay-list-msg', 'Error al aprobar: ' + err.message, false);
        }
      };

      const doReject = async (payId) => {
        const reason = typeof window !== 'undefined' ? window.prompt('Motivo del rechazo (opcional):', '') : '';
        if (reason === null) return;
        try {
          setMsg('#mrd-pay-list-msg', 'Rechazando pago...', true);
          await callMrdAdmin(authOpt, { op: 'reject_payment', paymentId: payId, rejectReason: reason });
          reload();
        } catch (err) {
          setMsg('#mrd-pay-list-msg', 'Error al rechazar: ' + err.message, false);
        }
      };

      containerEl.querySelectorAll('.mrd-pay-approve').forEach((btn) => {
        btn.addEventListener('click', () => doApprove(btn.dataset.payId));
      });
      containerEl.querySelectorAll('.mrd-pay-reject').forEach((btn) => {
        btn.addEventListener('click', () => doReject(btn.dataset.payId));
      });
      containerEl.querySelectorAll('.mrd-pay-delete').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const payId = btn.dataset.payId;
          const pay = payments.find((x) => x.id === payId);
          const ok = await mrdConfirmDialog({
            title: '🗑️ Eliminar registro de pago',
            html: 'Se eliminará permanentemente este pago' + (pay ? (' de <b>' + esc(pay.username || pay.uid) + '</b> (RD$ ' + Number(pay.amountDop || 0).toLocaleString('es-DO') + ')') : '') + ' y su comprobante adjunto.',
            okLabel: 'Sí, eliminar',
            danger: true,
          });
          if (!ok) return;
          try {
            setMsg('#mrd-pay-list-msg', 'Eliminando pago...', true);
            await callMrdAdmin(authOpt, { op: 'delete_payment', paymentId: payId });
            reload();
          } catch (err) {
            setMsg('#mrd-pay-list-msg', 'Error al eliminar: ' + err.message, false);
          }
        });
      });
      containerEl.querySelectorAll('.mrd-pay-view').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const payId = btn.dataset.payId;
          const pay = payments.find((x) => x.id === payId);
          if (!pay) return;
          const orig = btn.textContent;
          btn.textContent = 'Cargando...';
          btn.disabled = true;
          try {
            const res = await callMrdAdmin(authOpt, { op: 'get_payment_receipt', paymentId: payId });
            openReceiptLightbox(pay, res.receiptImage, () => doApprove(payId), () => doReject(payId));
          } catch (err) {
            setMsg('#mrd-pay-list-msg', 'No se pudo cargar el capture: ' + err.message, false);
          } finally {
            btn.textContent = orig;
            btn.disabled = false;
          }
        });
      });
      return;
    }

    // ---------- Sub-tab: Clientes ----------
    const matchStatusFilter = ({ rec, st }, f) => {
      if (f === 'all') return true;
      const isNoPlan = rec.role !== 'admin' && !rec.subEnd;
      const isLocked = Boolean(rec.locked || rec.disabled);
      const isExpired = Boolean(rec.subEnd && rec.subEnd < nowMs);
      const isExpiring = st.state === 'expiring' || st.state === 'grace';
      const isActive = !isLocked && !isNoPlan && !isExpired;
      if (f === 'active') return isActive;
      if (f === 'expiring') return isExpiring;
      if (f === 'expired') return isExpired;
      if (f === 'locked') return isLocked;
      if (f === 'expired_locked') return isExpired || isLocked;
      if (f === 'noplan') return isNoPlan;
      if (f === 'requests') return Boolean(rec.deviceResetRequest && rec.deviceResetRequest.status === 'pending');
      return true;
    };
    const cntActive = records.filter((x) => matchStatusFilter(x, 'active')).length;
    const cntExpiring = records.filter((x) => matchStatusFilter(x, 'expiring')).length;
    const cntExpired = records.filter((x) => matchStatusFilter(x, 'expired')).length;
    const cntLocked = records.filter((x) => matchStatusFilter(x, 'locked')).length;
    const cntExpiredLocked = records.filter((x) => matchStatusFilter(x, 'expired_locked')).length;
    const cntNoPlan = records.filter((x) => matchStatusFilter(x, 'noplan')).length;

    const mrdNorm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const mrdSearchHay = (rec) => mrdNorm([
      rec.username, rec.email, rec.uid, rec.plan,
      (PLANS[rec.plan] && PLANS[rec.plan].name) || '',
      rec.notes,
    ].join(' '));
    // La búsqueda por texto se aplica en vivo sobre el DOM (mrdApplyClientSearch),
    // así al borrar letras reaparecen clientes que el render no habría incluido.
    const visible = records.filter((item) => matchStatusFilter(item, activeStatusFilter));

    const listHtml = visible.length
      ? visible.map(({ rec, st }) => {
          const devCount = rec.devices.length;
          const devFull = devCount >= rec.maxDevices;
          const devTooltip = devCount
            ? rec.devices.map((d) => (d.name || d.id) + ' (' + fmtRelTime(d.lastSeen) + ')').join(' · ')
            : 'Sin PCs registradas';
          const devShortId = (id) => { const t = String(id || ''); return t.length > 8 ? t.slice(-8) : t; };
          const devsHtml = `<div class="mrd-dev-list mrd-admin-devs">
              <div class="mrd-dev-head">
                <b class="mrd-dev-title"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 21h8M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>PCs registradas</b>
                <span class="mrd-b-pc ${devFull ? 'full' : ''}" title="${esc(devTooltip)}">${devCount}/${rec.maxDevices} PCs</span>
              </div>
              ${devCount ? rec.devices.map((d) => `
                <div class="mrd-dev-item" data-dev="${esc(d.id)}">
                  <div class="mrd-dev-info">
                    <b class="mrd-dev-name">${esc(d.name || ('PC-' + devShortId(d.id)))}</b>
                    <small class="mrd-dev-meta">ID <code title="${esc(d.id)}">${esc(devShortId(d.id))}</code> · Último acceso: ${esc(d.lastSeen ? fmtRelTime(d.lastSeen) + ' (' + fmtDrDateTime(d.lastSeen) + ')' : 'sin registro')}</small>
                  </div>
                  <button type="button" class="mrd-dev-rm" data-uid="${esc(rec.uid)}" data-dev="${esc(d.id)}" data-name="${esc(d.name || devShortId(d.id))}" title="Desvincular esta PC" aria-label="Desvincular la PC ${esc(d.name || devShortId(d.id))}"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" focusable="false"><path d="M18.4 5.6a4 4 0 010 5.7l-2.1 2.1M5.6 18.4a4 4 0 010-5.7l2.1-2.1M3 3l18 18M8.5 15.5l-1 1M15.5 8.5l1-1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Desvincular</span></button>
                </div>`).join('') : '<div class="mrd-dev-empty">Sin PCs registradas todavía (se registrará al iniciar sesión).</div>'}
              <div class="mrd-dev-limit" role="group" aria-label="Límite de PCs de ${esc(rec.username)}">
                <span class="mrd-dev-limit-lbl">Límite PCs</span>
                <button type="button" class="mrd-maxdev-step" data-uid="${esc(rec.uid)}" data-step="-1" aria-label="Bajar límite de PCs">−</button>
                <input type="number" min="1" max="50" inputmode="numeric" class="mrd-maxdev-inp" data-uid="${esc(rec.uid)}" value="${rec.maxDevices}" aria-label="Límite de PCs">
                <button type="button" class="mrd-maxdev-step" data-uid="${esc(rec.uid)}" data-step="1" aria-label="Subir límite de PCs">+</button>
                <button type="button" class="btn ghost sm mrd-btn-maxdev" data-uid="${esc(rec.uid)}">Guardar límite</button>
              </div>
            </div>`;

          return `
            <div class="mrd-row-card" data-uid="${esc(rec.uid)}" data-mrd-search="${esc(mrdSearchHay(rec))}">
              <div class="mrd-row-top">
                <div>
                  <strong>${esc(rec.username)}</strong>
                  <small style="color:#7a6456;margin-left:6px">${esc(rec.uid.slice(0, 12))}${rec.uid.length > 12 ? '…' : ''}</small>
                </div>
                <div class="mrd-row-meta">
                  <span class="${st.cls}">${esc(st.label)}</span>
                  <span class="mrd-b-pc ${devFull ? 'full' : ''}" title="${esc(devTooltip)}">${devCount}/${rec.maxDevices} PCs</span>
                </div>
              </div>
              <div style="font-size:12px;color:#7a6456">Vence: <b>${esc(fmtDateShort(rec.subEnd))}</b></div>
              <div style="font-size:12px;color:#7a6456">Plan: <b>${esc((PLANS[rec.plan] && PLANS[rec.plan].name) || rec.plan)}</b>${rec.disabled ? ' · <b style="color:#b42318">Acceso revocado</b>' : ''}</div>
              <div class="mrd-row-controls">
                <select class="mrd-plan-sel" data-uid="${esc(rec.uid)}" aria-label="Plan">
                  <option value="basico" ${rec.plan === 'basico' ? 'selected' : ''}>Básico (10 · $25)</option>
                  <option value="pro" ${rec.plan === 'pro' ? 'selected' : ''}>Pro (20 · $50)</option>
                  <option value="premium" ${rec.plan === 'premium' ? 'selected' : ''}>Premium (40 · $100)</option>
                </select>
                <button type="button" class="btn main sm mrd-btn-apply-plan" data-uid="${esc(rec.uid)}">Activar / Cambiar plan</button>
                <button type="button" class="btn ghost sm mrd-btn-renew" data-uid="${esc(rec.uid)}" data-days="30">Renovar +30 días</button>
                <button type="button" class="btn ghost sm mrd-btn-client-detail" data-uid="${esc(rec.uid)}">📝 Notas y Pagos</button>
                <details class="mrd-more" data-uid="${esc(rec.uid)}"${(rec.locked || rec.disabled) ? ' open' : ''}>
                  <summary class="btn ghost sm mrd-more-btn" aria-label="Más acciones para ${esc(rec.username)}">Más <span class="mrd-more-caret" aria-hidden="true">▾</span></summary>
                  <div class="mrd-more-body" role="group" aria-label="Más acciones">
                    <button type="button" class="btn ghost sm mrd-btn-renew" data-uid="${esc(rec.uid)}" data-days="7">+7d</button>
                    <button type="button" class="btn ghost sm mrd-btn-client-lics" data-uid="${esc(rec.uid)}">🔑 Licencias MRL</button>
                    ${rec.subEnd && Math.ceil((Number(rec.subEnd) - nowMs) / 86400000) <= 7 ? '<button type="button" class="btn ghost sm mrd-btn-send-reminder" data-uid="' + esc(rec.uid) + '" data-email="' + esc(rec.email || '') + '">📧 Recordatorio</button>' : ''}
                    <button type="button" class="btn ghost sm mrd-btn-reset-devs" data-uid="${esc(rec.uid)}" title="Borrar todas las PCs registradas y cerrar sesiones remotas">Liberar todas las PCs</button>
                    <div class="mrd-more-danger">
                    <button type="button" class="btn ${rec.locked ? 'main' : 'danger'} sm mrd-btn-lock" data-uid="${esc(rec.uid)}" data-lock="${rec.locked ? '0' : '1'}">${rec.locked ? 'Desbloquear' : 'Bloquear'}</button>
                    ${rec.disabled
                      ? '<button type="button" class="btn main sm mrd-btn-unrevoke" data-uid="' + esc(rec.uid) + '">Reactivar acceso</button>'
                      : '<button type="button" class="btn ghost sm mrd-btn-revoke" data-uid="' + esc(rec.uid) + '">Revocar</button>'}
                    </div>
                  </div>
                </details>
              </div>
              ${rec.notes ? '<div class="mrd-note-box"><b>📝 Nota:</b> ' + esc(rec.notes) + '</div>' : ''}
              ${rec.deviceResetRequest && rec.deviceResetRequest.status === 'pending' ? `
                <div class="mrd-req-strip">
                  <div>
                    <b>🔓 Solicitud de liberación de PCs</b>
                    <div style="font-size:11.5px">${esc(fmtDrDateTime(rec.deviceResetRequest.requestedAt))}${rec.deviceResetRequest.reason ? ' · ' + esc(rec.deviceResetRequest.reason) : ''}</div>
                  </div>
                  <div style="display:flex;gap:6px;flex-wrap:wrap">
                    <button type="button" class="btn main sm mrd-btn-req-approve" data-uid="${esc(rec.uid)}">✅ Aprobar y liberar</button>
                    <button type="button" class="btn ghost sm mrd-btn-req-dismiss" data-uid="${esc(rec.uid)}">Descartar</button>
                  </div>
                </div>
              ` : ''}
              ${devsHtml}
            </div>`;
        }).join('')
      : (records.length
        ? ''
        : '<p class="hint">No hay clientes registrados en MacroRD Browser todavía. Aparecen automáticamente al iniciar sesión o puedes agregar uno arriba.</p>');

    containerEl.innerHTML = `
      ${subtabsHtml}
      ${pendingBannerHtml}
      <div id="mrd-latest-banner"></div>
      <div class="mrd-kpis">
        <div class="mrd-kpi"><b>$${realMonthRev.usd} USD</b><span>Cobrado este mes (RD$ ${realMonthRev.dop.toLocaleString('es-DO')})</span></div>
        <div class="mrd-kpi"><b>$${estRevenue}</b><span>Ingresos est./mes</span></div>
        <div class="mrd-kpi"><b>${cBasico} / ${cPro} / ${cPremium}</b><span>Básico · Pro · Premium</span></div>
        <div class="mrd-kpi"><b>${pendingCount}</b><span>Pagos pendientes</span></div>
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

        <div class="mrd-admin-kpis" id="mrd-admin-kpis" role="group" aria-label="Resumen rápido de clientes">
          <button type="button" class="mrd-akpi mrd-akpi-ok" data-mrd-akpi="active" aria-pressed="${activeStatusFilter === 'active' ? 'true' : 'false'}" aria-label="Ver clientes activos"><span class="mrd-akpi-top"><span class="mrd-akpi-ico"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 12.5l2.6 2.6L16 9.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="mrd-akpi-label">Activos</span></span><b class="mrd-akpi-num">${cntActive}</b></button>
          <button type="button" class="mrd-akpi mrd-akpi-warn" data-mrd-akpi="expiring" aria-pressed="${activeStatusFilter === 'expiring' ? 'true' : 'false'}" aria-label="Ver clientes por vencer en 5 días o menos"><span class="mrd-akpi-top"><span class="mrd-akpi-ico"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 7v5l3.2 2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="mrd-akpi-label">Por vencer ≤5d</span></span><b class="mrd-akpi-num">${cntExpiring}</b></button>
          <button type="button" class="mrd-akpi mrd-akpi-bad" data-mrd-akpi="expired_locked" aria-pressed="${activeStatusFilter === 'expired_locked' ? 'true' : 'false'}" aria-label="Ver clientes vencidos o bloqueados"><span class="mrd-akpi-top"><span class="mrd-akpi-ico"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="5" y="10.5" width="14" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="2"/></svg></span><span class="mrd-akpi-label">Vencidos/<wbr>Bloqueados</span></span><b class="mrd-akpi-num">${cntExpiredLocked}</b></button>
          <button type="button" class="mrd-akpi mrd-akpi-pay" data-mrd-akpi="payments" aria-pressed="${false ? 'true' : 'false'}" aria-label="Abrir pagos pendientes"><span class="mrd-akpi-top"><span class="mrd-akpi-ico"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><rect x="3" y="6" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M3 10h18" stroke="currentColor" stroke-width="2"/><path d="M7 14.5h4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><span class="mrd-akpi-label">Pagos pendientes</span></span><b class="mrd-akpi-num">${pendingCount}</b></button>
        </div>
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
          <h3 style="margin:0" id="mrd-clients-count">💻 Clientes y control de PCs (${visible.length} de ${records.length})</h3>
          <button type="button" id="mrd-export-clients-csv" class="btn ghost sm mrd-export-csv-btn" title="Descarga en CSV los clientes que se ven ahora (según filtro y búsqueda)"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 20h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span id="mrd-export-clients-csv-label">Exportar CSV</span></button>
        </div>
        <div class="mrd-pay-filters" id="mrd-status-pills" aria-label="Otros filtros de clientes">
          <button type="button" class="mrd-pf-btn ${activeStatusFilter === 'all' ? 'on' : ''}" data-sf="all">Todos (${records.length})</button>
          <button type="button" class="mrd-pf-btn ${activeStatusFilter === 'expired' ? 'on' : ''}" data-sf="expired">Vencidos (${cntExpired})</button>
          <button type="button" class="mrd-pf-btn ${activeStatusFilter === 'locked' ? 'on' : ''}" data-sf="locked">Bloqueados (${cntLocked})</button>
          <button type="button" class="mrd-pf-btn ${activeStatusFilter === 'noplan' ? 'on' : ''}" data-sf="noplan">Sin plan (${cntNoPlan})</button>
          ${pendingReqCount > 0 ? '<button type="button" class="mrd-pf-btn ' + (activeStatusFilter === 'requests' ? 'on' : '') + '" data-sf="requests">🔓 Solicitudes PC (' + pendingReqCount + ')</button>' : ''}
        </div>
        <div class="mrd-search-wrap">
          <input type="search" id="mrd-filter" class="mrd-search" placeholder="Buscar por correo, nombre, UID o plan..." value="${esc(filterVal)}" autocomplete="off" aria-label="Buscar clientes">
          <button type="button" id="mrd-filter-clear" class="mrd-search-clear" aria-label="Limpiar búsqueda" ${filterVal ? '' : 'hidden'}>✕</button>
        </div>
        <p id="mrd-filter-count" class="mrd-filter-count" aria-live="polite">Mostrando ${visible.length} de ${records.length}</p>
        <p id="mrd-list-msg" class="mrd-msg"></p>
        <div id="mrd-list-body">${listHtml}</div>
        <div id="mrd-filter-empty" class="mrd-filter-empty" hidden>
          <p>No hay clientes que coincidan con la búsqueda o el filtro.</p>
          <button type="button" id="mrd-clear-filters" class="btn ghost sm">Limpiar filtros</button>
        </div>
      </div>
    `;

    const setMsg = (sel, text, ok) => {
      const el = containerEl.querySelector(sel);
      if (!el) return;
      el.textContent = text;
      el.className = 'mrd-msg ' + (ok ? 'ok' : 'err');
    };

    containerEl.querySelectorAll('[data-mrd-subtab]').forEach((b) => {
      b.addEventListener('click', () => reload({ _subtab: b.getAttribute('data-mrd-subtab') }));
    });
    containerEl.querySelectorAll('#mrd-status-pills [data-sf]').forEach((b) => {
      b.addEventListener('click', () => reload({ _statusFilter: b.getAttribute('data-sf') }));
    });
    containerEl.querySelectorAll('#mrd-admin-kpis [data-mrd-akpi]').forEach((b) => {
      b.addEventListener('click', () => {
        const k = b.getAttribute('data-mrd-akpi');
        if (k === 'payments') { reload({ _subtab: 'payments', _payFilter: 'pending' }); return; }
        // Segundo clic sobre la misma tarjeta vuelve a "Todos".
        reload({ _statusFilter: activeStatusFilter === k ? 'all' : k });
      });
    });
    const jumpPayBtn = containerEl.querySelector('#mrd-jump-pending-pays');
    if (jumpPayBtn) jumpPayBtn.addEventListener('click', () => reload({ _subtab: 'payments', _payFilter: 'pending' }));
    containerEl.querySelector('#mrd-refresh').addEventListener('click', () => reload());

    const expClientsCsvBtn = containerEl.querySelector('#mrd-export-clients-csv');
    if (expClientsCsvBtn) {
      expClientsCsvBtn.addEventListener('click', () => {
        const q = mrdNorm(((containerEl.querySelector('#mrd-filter') || {}).value || '').trim());
        const rowsSrc = q ? visible.filter(({ rec }) => mrdSearchHay(rec).includes(q)) : visible;
        const headers = ['correo', 'nombre', 'plan', 'estado', 'vencimiento', 'dispositivos', 'perfiles'];
        const rows = rowsSrc.map(({ rec, st }) => [
          rec.email || '',
          rec.username || '',
          (PLANS[rec.plan] && PLANS[rec.plan].name) || rec.plan || '',
          st.label || '',
          rec.subEnd ? fmtDateShort(rec.subEnd) : '',
          (rec.devices ? rec.devices.length : 0) + '/' + (rec.maxDevices || 1),
          rec.maxProfiles || ((PLANS[rec.plan] && PLANS[rec.plan].max) || ''),
        ]);
        const csv = buildCsvString(headers, rows);
        downloadCsvFile('macrord-clientes-' + new Date().toISOString().slice(0, 10) + '.csv', csv);
        setMsg('#mrd-list-msg', 'CSV exportado (' + rowsSrc.length + ' clientes).', true);
      });
    }

    containerEl.querySelectorAll('.mrd-btn-send-reminder').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const rec = users[uid] || {};
        const email = btn.dataset.email || rec.email || '';
        const ok = await mrdConfirmDialog({
          title: 'Enviar recordatorio por correo',
          text: '¿Enviar correo de recordatorio de vencimiento a ' + (rec.username || uid) + (email ? (' (' + email + ')') : '') + '?',
          okLabel: '📧 Enviar ahora',
        });
        if (!ok) return;
        btn.disabled = true;
        try {
          const res = await callMrdAdmin(authOpt, { op: 'send_expiry_reminder', uid, email });
          setMsg('#mrd-list-msg', '📧 Recordatorio enviado a ' + (res.to || res.maskedTo || email), true);
        } catch (err) {
          setMsg('#mrd-list-msg', 'Error al enviar recordatorio: ' + err.message, false);
        } finally {
          btn.disabled = false;
        }
      });
    });

    const mrdNormLive = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    function mrdApplyClientSearch() {
      const inp = containerEl.querySelector('#mrd-filter');
      if (!inp) return;
      const val = mrdNormLive(inp.value.trim());
      let shown = 0;
      const cards = containerEl.querySelectorAll('#mrd-list-body .mrd-row-card');
      cards.forEach((card) => {
        const hay = card.getAttribute('data-mrd-search') || mrdNormLive(card.textContent);
        const hide = Boolean(val && !hay.includes(val));
        card.hidden = hide;
        if (!hide) shown += 1;
      });
      const clearBtn = containerEl.querySelector('#mrd-filter-clear');
      if (clearBtn) clearBtn.hidden = !inp.value;
      const countEl = containerEl.querySelector('#mrd-filter-count');
      if (countEl) countEl.textContent = 'Mostrando ' + shown + ' de ' + records.length;
      const head = containerEl.querySelector('#mrd-clients-count');
      if (head) head.textContent = '💻 Clientes y control de PCs (' + shown + ' de ' + records.length + ')';
      const empty = containerEl.querySelector('#mrd-filter-empty');
      if (empty) empty.hidden = !(records.length > 0 && shown === 0);
      const expLbl = containerEl.querySelector('#mrd-export-clients-csv-label');
      if (expLbl) {
        const filtered = Boolean(val) || activeStatusFilter !== 'all';
        expLbl.textContent = filtered ? ('Exportar CSV (' + shown + ')') : 'Exportar CSV';
        const eb = containerEl.querySelector('#mrd-export-clients-csv');
        if (eb) eb.setAttribute('aria-label', filtered ? ('Exportar CSV: ' + shown + ' clientes filtrados') : ('Exportar CSV: todos los clientes (' + shown + ')'));
      }
    }
    containerEl.querySelector('#mrd-filter').addEventListener('input', mrdApplyClientSearch);
    const clearSearchBtn = containerEl.querySelector('#mrd-filter-clear');
    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', () => {
        const inp = containerEl.querySelector('#mrd-filter');
        inp.value = '';
        mrdApplyClientSearch();
        inp.focus();
      });
    }
    const clearFiltersBtn = containerEl.querySelector('#mrd-clear-filters');
    if (clearFiltersBtn) {
      clearFiltersBtn.addEventListener('click', () => reload({ _filter: '', _statusFilter: 'all' }));
    }
    mrdApplyClientSearch();

    containerEl.querySelector('#mrd-cfg-save').addEventListener('click', async () => {
      const cfgMaxRaw = String(containerEl.querySelector('#mrd-cfg-maxdev').value).trim();
      const cfgMax = Number(cfgMaxRaw);
      if (!cfgMaxRaw || !Number.isInteger(cfgMax) || cfgMax < 1 || cfgMax > 50) { setMsg('#mrd-cfg-msg', 'El límite de PCs por defecto debe ser un número entero entre 1 y 50.', false); return; }
      try {
        setMsg('#mrd-cfg-msg', 'Guardando...', true);
        await callMrdAdmin(authOpt, {
          op: 'save_config',
          config: {
            broadcastMessage: containerEl.querySelector('#mrd-cfg-broadcast').value.trim(),
            renewUrl: containerEl.querySelector('#mrd-cfg-renew').value.trim(),
            minAppVersion: containerEl.querySelector('#mrd-cfg-minver').value.trim() || '2.0.0',
            defaultMaxDevices: Number(String(containerEl.querySelector('#mrd-cfg-maxdev').value).trim()),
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
      const addMaxRaw = String(containerEl.querySelector('#mrd-add-maxdev').value).trim();
      const maxDevices = Number(addMaxRaw);
      if (!addMaxRaw) { setMsg('#mrd-add-msg', 'El límite de PCs debe ser un número entero entre 1 y 50.', false); return; }
      if (!Number.isInteger(maxDevices) || maxDevices < 1 || maxDevices > 50) { setMsg('#mrd-add-msg', 'El límite de PCs debe ser un número entero entre 1 y 50.', false); return; }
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

    mrdFillLatestBanner(containerEl);

    const nameOf = (uid) => ((users[uid] && users[uid].username) || (accountsMap[uid] && accountsMap[uid].u) || uid);

    containerEl.querySelectorAll('.mrd-btn-apply-plan').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const sel = containerEl.querySelector('.mrd-plan-sel[data-uid="' + CSS.escape(uid) + '"]');
        const plan = sel && PLANS[sel.value] ? sel.value : 'basico';
        const cur = users[uid] || {};
        const ok = await mrdConfirmDialog({
          title: 'Activar / cambiar plan',
          html: 'Se asignará el plan <b>' + esc(PLANS[plan].name) + '</b> (' + PLANS[plan].max + ' navegadores) a <b>' + esc(nameOf(uid)) + '</b>.'
            + (cur.disabled ? '<br>También se reactivará su acceso revocado.' : ''),
          okLabel: 'Aplicar plan',
        });
        if (!ok) return;
        try {
          setMsg('#mrd-list-msg', 'Aplicando plan...', true);
          const record = { plan };
          if (cur.disabled) record.disabled = false;
          await callMrdAdmin(authOpt, { op: 'update_account', uid, record });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-maxdev').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const inp = containerEl.querySelector('.mrd-maxdev-inp[data-uid="' + CSS.escape(uid) + '"]');
        const rawMax = Number(inp && inp.value);
        if (!Number.isInteger(rawMax) || rawMax < 1 || rawMax > 50) {
          setMsg('#mrd-list-msg', 'El límite de PCs debe ser un número entero entre 1 y 50.', false);
          return;
        }
        const maxDevices = rawMax;
        try {
          setMsg('#mrd-list-msg', 'Guardando límite de PCs...', true);
          await callMrdAdmin(authOpt, { op: 'update_account', uid, record: { maxDevices } });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-renew').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const days = Number(btn.dataset.days) || 30;
        const cur = users[uid] || {};
        const base = Math.max(nowMs, Number(cur.subEnd || 0));
        if (days >= 30) {
          const ok = await mrdConfirmDialog({
            title: 'Renovar +' + days + ' días',
            html: 'Se extenderá la suscripción de <b>' + esc(nameOf(uid)) + '</b> hasta el <b>' + esc(fmtDateShort(base + days * 86400000)) + '</b> y se quitará el bloqueo si lo tenía.',
            okLabel: 'Renovar',
          });
          if (!ok) return;
        }
        try {
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid,
            record: { subEnd: base + days * 86400000, locked: false },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-lock').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const lock = btn.dataset.lock === '1';
        const ok = await mrdConfirmDialog({
          title: lock ? 'Bloquear cliente' : 'Desbloquear cliente',
          html: lock
            ? '<b>' + esc(nameOf(btn.dataset.uid)) + '</b> no podrá usar MacroRD Browser hasta que lo desbloquees. Su plan y fecha de vencimiento se conservan.'
            : '<b>' + esc(nameOf(btn.dataset.uid)) + '</b> volverá a poder usar MacroRD Browser (si su suscripción está vigente).',
          okLabel: lock ? 'Bloquear' : 'Desbloquear',
          danger: lock,
        });
        if (!ok) return;
        try {
          await callMrdAdmin(authOpt, { op: 'update_account', uid: btn.dataset.uid, record: { locked: lock } });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-maxdev-step').forEach((btn) => {
      btn.addEventListener('click', () => {
        const inp = containerEl.querySelector('.mrd-maxdev-inp[data-uid="' + CSS.escape(btn.dataset.uid) + '"]');
        if (!inp) return;
        const cur = Math.max(1, Math.min(50, Math.round(Number(inp.value) || 1)));
        inp.value = String(Math.max(1, Math.min(50, cur + (Number(btn.dataset.step) || 0))));
      });
    });

    containerEl.querySelectorAll('.mrd-dev-rm').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await mrdConfirmDialog({
          title: 'Desvincular PC',
          html: 'Se desvinculará la PC <b>' + esc(btn.dataset.name || btn.dataset.dev) + '</b> de <b>' + esc(nameOf(btn.dataset.uid)) + '</b>. Las demás PCs registradas y sus sesiones no se tocan. Esa PC queda bloqueada mientras siga con la sesión actual: no se vuelve a registrar sola y el servidor rechaza sus peticiones. Solo podrá volver a usarse si el cliente cierra sesión e inicia sesión de nuevo en esa PC, y hay cupo.',
          okLabel: 'Desvincular',
          danger: true,
        });
        if (!ok) return;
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
        const ok = await mrdConfirmDialog({
          title: 'Liberar PCs registrados',
          html: 'Se borrarán <b>todas las PCs registradas</b> de <b>' + esc(nameOf(btn.dataset.uid)) + '</b> y se cerrarán sus sesiones abiertas en MacroRD Browser. Podrá volver a registrar PCs al iniciar sesión.',
          okLabel: 'Liberar PCs',
          danger: true,
        });
        if (!ok) return;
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

    containerEl.querySelectorAll('.mrd-btn-revoke').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const ok = await mrdConfirmDialog({
          title: '⚠️ Revocar acceso',
          html: 'Se <b>revocará el acceso</b> de <b>' + esc(nameOf(uid)) + '</b> a MacroRD Browser: quedará deshabilitado, se liberarán todas sus PCs registradas y se cerrarán sus sesiones. El plan y la fecha de vencimiento se conservan; puedes reactivarlo después con «Reactivar acceso».',
          okLabel: 'Sí, revocar',
          danger: true,
        });
        if (!ok) return;
        try {
          setMsg('#mrd-list-msg', 'Revocando acceso...', true);
          await callMrdAdmin(authOpt, {
            op: 'update_account',
            uid,
            record: { disabled: true, clearDevices: true, revokeSessions: true },
          });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-unrevoke').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const ok = await mrdConfirmDialog({
          title: 'Reactivar acceso',
          html: 'Se reactivará el acceso de <b>' + esc(nameOf(uid)) + '</b> a MacroRD Browser.',
          okLabel: 'Reactivar',
        });
        if (!ok) return;
        try {
          await callMrdAdmin(authOpt, { op: 'update_account', uid, record: { disabled: false } });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-client-lics').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.uid;
        openAdminClientLicensesModal(authOpt, uid, nameOf(uid));
      });
    });

    containerEl.querySelectorAll('.mrd-btn-client-detail').forEach((btn) => {
      btn.addEventListener('click', () => {
        const uid = btn.dataset.uid;
        const found = records.find((x) => x.rec.uid === uid);
        if (!found) return;
        const clientPays = payments.filter((p) => p && p.uid === uid);
        openAdminClientDetailModal(authOpt, found.rec, clientPays, () => reload());
      });
    });

    containerEl.querySelectorAll('.mrd-btn-req-approve').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        const ok = await mrdConfirmDialog({
          title: 'Aprobar solicitud y liberar PCs',
          html: 'Se aprobará la solicitud de <b>' + esc(nameOf(uid)) + '</b>, borrando sus PCs registradas y cerrando sesiones abiertas.',
          okLabel: 'Aprobar y liberar',
        });
        if (!ok) return;
        try {
          await callMrdAdmin(authOpt, { op: 'resolve_device_request', uid, action: 'approve' });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });

    containerEl.querySelectorAll('.mrd-btn-req-dismiss').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const uid = btn.dataset.uid;
        try {
          await callMrdAdmin(authOpt, { op: 'resolve_device_request', uid, action: 'dismiss' });
          reload();
        } catch (err) { setMsg('#mrd-list-msg', 'Error: ' + err.message, false); }
      });
    });
  }

  // Banner superior Admin: versión online actual de MacroRD Browser
  async function mrdFillLatestBanner(containerEl) {
    const box = containerEl && containerEl.querySelector('#mrd-latest-banner');
    if (!box) return;
    box.innerHTML = '<div class="mrd-latest-banner"><div><div class="mrd-lb-title">🌐 MacroRD Browser</div><div class="mrd-rel-meta">Consultando versión online…</div></div></div>';
    const rel = await fetchBrowserLatest();
    if (!box.isConnected) return;
    if (!rel) {
      box.innerHTML = '<div class="mrd-latest-banner"><div><div class="mrd-lb-title">🌐 MacroRD Browser</div><div class="mrd-rel-meta">No se pudo leer la versión online ahora.</div></div><button type="button" class="btn ghost sm mrd-latest-retry">Reintentar</button></div>';
    } else {
      box.innerHTML = '<div class="mrd-latest-banner"><div style="flex:1;min-width:200px"><div class="mrd-lb-title">🌐 Versión online actual: MacroRD Browser v' + esc(rel.version) + '</div>'
        + mrdReleaseMetaHtml(rel)
        + mrdReleaseNotesDetailsHtml(rel)
        + '</div><a class="mrd-dl-btn sm" href="' + esc(rel.installerUrl) + '" target="_blank" rel="noopener">' + MRD_DL_ICON + '<span>Descargar .exe</span></a></div>';
    }
    const retry = box.querySelector('.mrd-latest-retry');
    if (retry) retry.addEventListener('click', () => mrdFillLatestBanner(containerEl));
  }

  // =====================================================================
  // Panel: botón "🌐 Navs" en la barra inferior del admin, acceso rápido
  // "🌐 Plan Navegador" en cada tarjeta de Cuentas, y vista de planes +
  // pago BHD/Banreservas con OCR anti-fraude para clientes (?plan=...).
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
      '#tabbar button[data-mrd-tab]{cursor:pointer;-webkit-tap-highlight-color:transparent;position:relative}',
      '#tabbar.mrd-tb5 button{padding:6px 1px;font-size:11px;min-width:0}',
      '#tabbar.mrd-tb5 button i{font-size:19px}',
      '#tabbar.mrd-tb5 button span{white-space:nowrap;max-width:100%;overflow:hidden;text-overflow:ellipsis}',
      '.mrd-acc-nav-btn{border-color:#F7A440!important;color:#b5620c!important;font-weight:700!important}',
      '#mrd-client-plan-modal{position:fixed;inset:0;z-index:3000;background:#3c1e2d73;display:flex;align-items:flex-end;justify-content:center;padding:12px;padding-bottom:calc(12px + env(safe-area-inset-bottom))}',
      '#mrd-client-plan-modal .mrd-cp-card{background:#fff;border-radius:24px;padding:18px 16px;width:100%;max-width:540px;max-height:calc(100% - 8px);overflow-y:auto;box-shadow:0 18px 40px -10px #501e3259;color:var(--ink,#2b1c12);font-family:var(--fb,system-ui,sans-serif);box-sizing:border-box}',
      '#mrd-client-plan-modal *{box-sizing:border-box}',
      '.mrd-more{flex-basis:100%;margin-top:2px}',
      '.mrd-more>summary{list-style:none;display:inline-flex;align-items:center;gap:6px;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}',
      '.mrd-more>summary::-webkit-details-marker{display:none}',
      '.mrd-more-caret{display:inline-block;transition:transform .15s}',
      '.mrd-more[open]>summary .mrd-more-caret{transform:rotate(180deg)}',
      '.mrd-more[open]>summary{background:#fff1e0;border-color:#F7A440}',
      '.mrd-more-body{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px;padding:10px;border:1px dashed #e6cfc0;border-radius:14px;background:#fffaf6}',
      '.mrd-more-danger{flex-basis:100%;display:flex;flex-wrap:wrap;gap:8px;padding-top:8px;border-top:1px solid #f1dfd3}',
      '.mrd-more-danger:before{content:"Acciones delicadas";flex-basis:100%;font-size:11px;font-weight:800;color:#b42318;letter-spacing:.2px}',
      '@media (min-width:1024px){#app:has(#v-admin:not([hidden]) #tab-nav:not([hidden])){max-width:1180px}#app:has(#v-admin:not([hidden]) #tab-nav:not([hidden])) #mrd-list-body{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start}#app:has(#v-admin:not([hidden]) #tab-nav:not([hidden])) #mrd-list-body>.mrd-row-card{margin-bottom:0}#app:has(#v-admin:not([hidden]) #tab-nav:not([hidden])) .mrd-admin-kpis{grid-template-columns:repeat(4,minmax(0,1fr))}}',
      '.mrd-home-stack{display:flex;flex-direction:column}',
      '@media (max-width:1023px){.mrd-home-stack .mrd-home-dl{order:2}.mrd-home-stack .mrd-home-plan{order:1}.mrd-home-stack .mrd-home-dl .mrd-dl-ver{font-size:20px}}',
      '@media (min-width:1024px){#mrd-client-plan-modal .mrd-cp-card{max-width:min(1080px,calc(100vw - 64px));padding:22px 26px}#mrd-client-plan-modal .mrd-home-stack{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px;align-items:start}#mrd-client-plan-modal .mrd-home-stack>.mrd-home-dl,#mrd-client-plan-modal .mrd-home-stack>.mrd-home-plan{height:calc(100% - 12px)}#mrd-client-plan-modal .mrd-csubtabs{max-width:760px}}',
      '.mrd-cp-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:0 0 4px}',
      '.mrd-cp-head h2{margin:0;font-size:20px}',
      '.mrd-cp-x{border:0;background:#fff1e0;color:#b5620c;border-radius:999px;width:34px;height:34px;font-size:18px;font-weight:800;cursor:pointer;flex:none}',
      '.mrd-cp-back{border:0;background:#fff1e0;color:#b5620c;border-radius:999px;padding:6px 12px;font-size:13px;font-weight:800;cursor:pointer}',
      '.mrd-cp-sub{margin:0 0 12px;font-size:13px;color:#7a6456}',
      '.mrd-cp-status{border:1px solid var(--line,#f1dfd3);background:#fffaf6;border-radius:16px;padding:12px;margin:0 0 12px;font-size:14px}',
      '.mrd-cp-status h3{margin:0 0 6px;font-size:15px}',
      '.mrd-cp-status .mrd-cp-line{display:flex;justify-content:space-between;gap:8px;padding:3px 0}',
      '.mrd-cp-status .mrd-cp-line span{color:#7a6456}',
      '.mrd-cp-plans{display:grid;grid-template-columns:1fr;gap:10px;margin:0 0 12px}',
      '@media (min-width:600px){#mrd-client-plan-modal{align-items:center}.mrd-cp-plans{grid-template-columns:repeat(3,1fr)}}',
      '.mrd-cp-plan{position:relative;border:2px solid var(--line,#f1dfd3);border-radius:16px;padding:12px;background:#fff;cursor:pointer;text-align:left;transition:border-color .15s,background .15s}',
      '.mrd-cp-plan.sel{border-color:#F7A440;background:#fff6ec;box-shadow:0 6px 18px -10px #f08c2288}',
      '.mrd-cp-plan h3{margin:0 0 4px;font-size:16px}',
      '.mrd-cp-plan .mrd-cp-n{font-size:13px;color:#5b463a}',
      '.mrd-cp-plan .mrd-cp-price{font-size:19px;font-weight:800;color:#d9770f;margin-top:4px}',
      '.mrd-cp-plan .mrd-cp-price small{font-size:11px;font-weight:600;color:#7a6456}',
      '.mrd-cp-plan .mrd-cp-dop{font-size:13px;font-weight:800;color:#2b1c12;margin-top:2px}',
      '.mrd-cp-badge{position:absolute;top:-10px;right:10px;background:#F7A440;color:#fff;font-size:11px;font-weight:800;padding:2px 8px;border-radius:999px}',
      '.mrd-cp-cta{display:block;width:100%;text-align:center;text-decoration:none;border:0;border-radius:14px;padding:13px 16px;font-size:15px;font-weight:800;background:linear-gradient(135deg,#F7A440,#ea7c1e);color:#fff;cursor:pointer;margin:0 0 8px;box-shadow:0 8px 18px -8px #ea7c1e99}',
      '.mrd-cp-cta:disabled{opacity:.5;cursor:not-allowed;box-shadow:none}',
      '.mrd-cp-note{font-size:13px;color:#5b463a;background:#fffaf6;border:1px dashed #ebd6c8;border-radius:12px;padding:10px 12px;margin:0 0 8px}',
      '.mrd-cp-close{display:block;width:100%;border:1px solid var(--line,#e6cfc0);background:#fff;color:var(--ink,#2b1c12);border-radius:14px;padding:11px;font-size:14px;font-weight:700;cursor:pointer}',
      '.mrd-time-banner{background:#fff4db;border:1px solid #f7cf86;color:#8a4f00;border-radius:14px;padding:10px 12px;font-size:13px;font-weight:700;margin:0 0 12px;display:flex;align-items:center;gap:8px}',
      '.mrd-bank-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:0 0 12px}',
      '.mrd-bank-btn{border:2px solid var(--line,#f1dfd3);background:#fff;border-radius:16px;padding:12px 10px;text-align:center;cursor:pointer;transition:border-color .15s,background .15s}',
      '.mrd-bank-btn.sel{border-color:#F7A440;background:#fff6ec;box-shadow:0 6px 16px -10px #f08c2288}',
      '.mrd-bank-btn b{display:block;font-size:15px;color:#2b1c12}',
      '.mrd-bank-btn span{font-size:12px;color:#7a6456}',
      '.mrd-bank-info{border:1px solid #f1dfd3;background:#fffaf6;border-radius:16px;padding:12px;margin:0 0 12px}',
      '.mrd-bank-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #f3e4d8;font-size:14px}',
      '.mrd-bank-row:last-child{border-bottom:0}',
      '.mrd-bank-row small{color:#7a6456;font-size:12px;display:block}',
      '.mrd-copy-btn{border:1px solid #F7A440;background:#fff;color:#b5620c;border-radius:10px;padding:6px 12px;min-height:36px;min-width:92px;font-size:12.5px;font-weight:800;cursor:pointer;white-space:nowrap;flex:0 0 auto;touch-action:manipulation}',
      '.mrd-bank-row>div{min-width:0;overflow-wrap:anywhere}',
      '.mrd-copy-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px}',
      '.mrd-copy-ico{flex:0 0 auto}',
      '.mrd-copy-btn.copied{background:#147a3f;border-color:#147a3f;color:#fff}',
      '.mrd-upload-box{border:2px dashed #e6c6ae;background:#fffaf6;border-radius:16px;padding:14px;text-align:center;margin:0 0 12px;cursor:pointer;display:block}',
      '.mrd-upload-box input{display:none}',
      '.mrd-upload-preview{max-width:100%;max-height:170px;border-radius:10px;margin-top:8px;border:1px solid #e6cfc0}',
      '.mrd-conf-field{margin:0 0 12px}',
      '.mrd-conf-field label{display:block;font-size:13px;font-weight:800;color:#2b1c12;margin:0 0 5px}',
      '.mrd-conf-field input{width:100%;padding:11px 12px;border-radius:12px;border:1.5px solid #e6cfc0;background:#f7f3ef;color:#2b1c12;font-size:15px;font-weight:800;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;cursor:not-allowed}',
      '.mrd-conf-hint{font-size:12px;margin-top:5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
      '.mrd-my-pay-item{border:1px solid #f1dfd3;border-radius:12px;padding:9px 11px;margin-top:6px;background:#fff;font-size:13px}',
      '.mrd-home-dl{border:1px solid #f3cfa6;background:linear-gradient(135deg,#fff6ec,#fff);border-radius:16px;padding:13px;margin:0 0 12px}',
      '.mrd-home-dl h3,.mrd-home-plan h3{margin:0 0 4px;font-size:15px}',
      '.mrd-home-dl .mrd-dl-btn{width:100%;margin-top:10px;box-sizing:border-box}',
      '.mrd-home-dl h3,.mrd-latest-banner .mrd-dl-btn{display:flex;align-items:center;gap:6px}',
      '.mrd-home-dl h3 svg{flex:0 0 auto;color:#b5620c}',
      '.mrd-dl-ver{font-size:26px;font-weight:900;color:#b5620c;line-height:1.1;margin:2px 0 2px;letter-spacing:-.3px}',
      '.mrd-dl-btn{max-width:100%;min-height:46px;text-align:center;line-height:1.25}',
      '.mrd-dl-btn svg{flex:0 0 auto}',
      '.mrd-dl-btn span{min-width:0;overflow-wrap:anywhere}',
      '.mrd-dl-foot{font-size:11.5px;color:#7a6456;margin-top:6px;text-align:center;overflow-wrap:anywhere}',
      '.mrd-rel-details{margin-top:8px;border:1px solid #f3cfa6;border-radius:12px;background:#fff;padding:0 10px}',
      '.mrd-rel-details summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:6px;min-height:38px;font-size:12.5px;color:#b5620c;font-weight:700}',
      '.mrd-rel-details summary::-webkit-details-marker{display:none}',
      '.mrd-rel-chev{flex:0 0 auto;transition:transform .15s}',
      '.mrd-rel-details[open] .mrd-rel-chev{transform:rotate(90deg)}',
      '.mrd-rel-details .mrd-rel-notes{margin:0 0 8px}',
      '.mrd-home-plan{border:1px solid var(--line,#f1dfd3);background:#fffaf6;border-radius:16px;padding:12px;margin:0 0 12px;font-size:14px}',
      '.mrd-home-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px;margin:8px 0 10px}',
      '.mrd-home-stat{background:#fff;border:1px solid #f1dfd3;border-radius:12px;padding:9px 10px;text-align:center}',
      '.mrd-home-stat b{display:block;font-size:17px;color:#2b1c12;line-height:1.2;word-break:break-word}',
      '.mrd-home-stat span{font-size:11.5px;color:#7a6456}',
      '.mrd-home-plan .mrd-cp-cta{margin:0}',
      '.mrd-home-pays{border:1px solid var(--line,#f1dfd3);border-radius:16px;padding:12px;margin:0 0 12px;font-size:14px}',
      '.mrd-home-pays h3{margin:0 0 4px;font-size:15px}',
      '.mrd-bc-link{border:0;background:none;color:#b5620c;font-weight:800;font-size:13px;cursor:pointer;padding:0}',
      '.mrd-csubtabs{display:flex;gap:6px;margin:0 0 12px;flex-wrap:wrap}',
      '.mrd-csubtab{flex:1;min-width:95px;padding:9px 10px;border-radius:12px;border:1.5px solid var(--line,#f1dfd3);background:#fff;color:#2b1c12;font-weight:800;font-size:13px;cursor:pointer;text-align:center}',
      '.mrd-csubtab.on{border-color:#F7A440;background:#fff6ec;color:#b5620c}',
      '.mrd-team-box{border:1px solid var(--line,#f1dfd3);background:#fffaf6;border-radius:16px;padding:12px;margin:0 0 12px;font-size:13.5px}',
      '.mrd-team-box h3{margin:0 0 6px;font-size:15px}',
      '.mrd-team-member{border:1px solid #f1dfd3;background:#fff;border-radius:12px;padding:10px 11px;margin-top:8px}',
      '.mrd-role-pill{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:800}',
      '.mrd-role-admin{background:#ede9fe;color:#5b21b6}',
      '.mrd-role-operator{background:#e0f2fe;color:#0369a1}',
      '.mrd-role-owner{background:#fef3c7;color:#92400e}',
      '.mrd-perm-row{display:flex;flex-wrap:wrap;gap:5px;margin-top:6px}',
      '.mrd-perm-chip{font-size:11px;font-weight:700;padding:2px 7px;border-radius:8px;background:#f7f3ef;color:#5c4738;border:1px solid #eadad0}',
      '.mrd-team-form{display:grid;gap:8px;margin-top:8px}',
      '.mrd-team-form input[type="text"],.mrd-team-form input[type="email"],.mrd-team-form select{width:100%;box-sizing:border-box;padding:9px 10px;border-radius:10px;border:1.5px solid #e6cfc0;background:#fff;color:#2b1c12;font-size:13px}',
      '.mrd-team-checks{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-size:12.5px}',
      '.mrd-team-checks label{display:flex;align-items:center;gap:6px;background:#fff;border:1px solid #f1dfd3;border-radius:9px;padding:6px 8px;cursor:pointer}',
      '.mrd-team-msg{padding:9px 11px;border-radius:12px;font-size:13px;font-weight:700;margin:0 0 10px}',
      '.mrd-team-msg.ok{background:#ecfdf3;color:#067647;border:1px solid #abefc6}',
      '.mrd-team-msg.err{background:#fef3f2;color:#b42318;border:1px solid #fecdca}',
    ].join('');
    document.head.appendChild(st);
  }

  function mrdAdminVisible() {
    const v = document.getElementById('v-admin');
    return Boolean(v && !v.hidden);
  }

  function mrdSetNavHighlight(on) {
    const tb = document.getElementById('tabbar');
    if (tb) {
      const b = tb.querySelector('button[data-mrd-tab="nav"]');
      if (b) {
        if (on) tb.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        else b.classList.remove('on');
      }
    }
    const topNav = document.querySelector('#v-admin .tabs button[data-tab="nav"]');
    if (topNav) {
      if (on) {
        document.querySelectorAll('#v-admin .tabs button[data-tab]').forEach((x) => x.classList.toggle('on', x === topNav));
      } else {
        topNav.classList.remove('on');
      }
    }
  }

  function mrdCloseNavTab() {
    mrdNavOpen = false;
    const p = document.getElementById('tab-nav');
    if (p) p.hidden = true;
    mrdSetNavHighlight(false);
  }

  function mrdApplyNavFocus(root, focus) {
    if (!focus || !focus.username || !root) return;
    const needle = String(focus.username).trim().toLowerCase();
    const cards = Array.from(root.querySelectorAll('.mrd-row-card'));
    const match = cards.find((c) => {
      const s = c.querySelector('strong');
      return s && s.textContent.trim().toLowerCase() === needle;
    });
    if (match) {
      const inp = root.querySelector('#mrd-filter');
      if (inp) { inp.value = focus.username; inp.dispatchEvent(new Event('input')); }
      match.style.outline = '2px solid #F7A440';
      match.style.background = '#fffaf2';
      try { match.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
    } else {
      const addUser = root.querySelector('#mrd-add-user');
      if (addUser) {
        addUser.value = focus.username;
        try { addUser.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
        addUser.focus();
      }
    }
  }

  function mrdOpenNavTab(focus) {
    const vAdmin = document.getElementById('v-admin');
    const navPanel = document.getElementById('tab-nav');
    const navRoot = document.getElementById('mrd-nav-root');
    if (!vAdmin || vAdmin.hidden || !navPanel || !navRoot) return;
    mrdNavOpen = true;
    mrdPendingFocus = focus || null;
    vAdmin.querySelectorAll(':scope > div[id^="tab-"]').forEach((d) => { d.hidden = d !== navPanel; });
    mrdSetNavHighlight(true);
    const p = mountNavegadoresTab(navRoot, {});
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (!mrdNavOpen || !mrdPendingFocus) return;
        const f = mrdPendingFocus;
        mrdPendingFocus = null;
        mrdApplyNavFocus(navRoot, f);
      }).catch(() => {});
    }
  }

  // Anti-parpadeo: app.js repinta #tabbar cada 1.5 s con `if (tb.innerHTML !== html) tb.innerHTML = html`.
  // Como insertamos el botón "Navs", su innerHTML nunca coincide y app.js borraba y recreaba TODA la barra
  // cada 1.5 s (y 30 ms después volvíamos a meter "Navs"), lo que se ve como parpadeo en iPhone.
  // Solución: interceptamos innerHTML de #tabbar. Al escribir, comparamos el DOM (no el texto, porque app.js usa
  // comillas simples y el navegador serializa con dobles): si app.js quiere pintar lo mismo que ya hay (sin contar
  // nuestro botón), ignoramos la escritura y la barra no se toca. Si de verdad cambió (otra pestaña activa u otro rol),
  // se pinta y reinsertamos "Navs" en el mismo instante, antes de que el navegador dibuje.
  const MRD_NATIVE_INNER_HTML = (typeof Element !== 'undefined' && Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')) || null;

  function mrdProtectTabbarInnerHTML(tb) {
    if (!tb || tb._mrdInnerHTMLProtected || !MRD_NATIVE_INNER_HTML || !MRD_NATIVE_INNER_HTML.get || !MRD_NATIVE_INNER_HTML.set) return;
    try {
      Object.defineProperty(tb, 'innerHTML', {
        configurable: true,
        enumerable: MRD_NATIVE_INNER_HTML.enumerable,
        get() {
          const mine = this.querySelectorAll(':scope > button[data-mrd-tab="nav"]');
          if (!mine.length) return MRD_NATIVE_INNER_HTML.get.call(this);
          const clone = this.cloneNode(true);
          clone.querySelectorAll(':scope > button[data-mrd-tab="nav"]').forEach((n) => n.remove());
          return MRD_NATIVE_INNER_HTML.get.call(clone);
        },
        set(v) {
          // app.js escribe comillas simples (type='button') y el navegador serializa con dobles (type="button"),
          // así que la comparación de textos de app.js siempre da "distinto". Comparamos el DOM real:
          // si lo que app.js quiere pintar es igual a la barra actual sin nuestro botón, no tocamos nada.
          try {
            const tpl = document.createElement('template');
            MRD_NATIVE_INNER_HTML.set.call(tpl, String(v));
            const cur = Array.from(this.childNodes).filter((n) => !(n.nodeType === 1 && n.matches('button[data-mrd-tab="nav"]')));
            const want = Array.from(tpl.content.childNodes);
            const same = cur.length === want.length && cur.every((n, i) => n.nodeType === want[i].nodeType && (n.nodeType === 1 ? n.isEqualNode(want[i]) : n.nodeValue === want[i].nodeValue));
            if (same && this.querySelector(':scope > button[data-mrd-tab="nav"]')) return;
          } catch (e) {}
          MRD_NATIVE_INNER_HTML.set.call(this, v);
          try { mrdEnsureTabbarButton(); } catch (e) {}
        },
      });
      tb._mrdInnerHTMLProtected = true;
    } catch (e) {}
  }

  function mrdEnsureTabbarButton() {
    const tb = document.getElementById('tabbar');
    if (!tb) return;
    mrdProtectTabbarInnerHTML(tb);
    if (tb.hidden) return;
    const otherBtns = Array.from(tb.querySelectorAll('button:not([data-mrd-tab])'));
    const hasAdminText = otherBtns.some((x) => /\b(cuentas|resumen|bots)\b/i.test(x.textContent || ''));
    const isAdminBar = mrdAdminVisible() && (Boolean(tb.querySelector('button[data-tab="acc"]')) || hasAdminText || otherBtns.length >= 3);
    let existing = tb.querySelector('button[data-mrd-tab="nav"]');
    if (!existing) {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-mrd-tab', 'nav');
      b.innerHTML = '<i>🌐</i><span>Navs</span>';
      const mas = tb.querySelector('button[data-mas]') || otherBtns.find((x) => /m[aá]s/i.test(x.textContent || ''));
      tb.insertBefore(b, mas || null);
      existing = b;
    }
    const mrdMode = isAdminBar ? 'admin' : 'client';
    if (existing.getAttribute('data-mrd-mode') !== mrdMode) existing.setAttribute('data-mrd-mode', mrdMode);
    tb.classList.toggle('mrd-tb5', tb.querySelectorAll('button').length >= 5);
    if (isAdminBar) {
      updatePendingBadgesDom(mrdPendingPaymentsBadge);
      maybeRefreshAdminBadge();
      if (mrdNavOpen) mrdSetNavHighlight(true);
    } else {
      const badge = existing.querySelector('.mrd-nav-badge');
      if (badge) badge.remove();
      existing.classList.remove('on');
    }
  }

  function mrdCardUsername(card) {
    const b = card.querySelector('.acc-h b');
    if (!b) return '';
    const clone = b.cloneNode(true);
    clone.querySelectorAll('*').forEach((el) => el.remove());
    return clone.textContent.trim().replace(/^@+/, '');
  }

  function mrdEnsureAccountButtons() {
    if (!mrdAdminVisible()) return;
    const box = document.getElementById('acc-list');
    if (!box) return;
    box.querySelectorAll('.card.acc').forEach((card) => {
      const row = card.querySelector('.acc-a');
      if (!row || row.querySelector('.mrd-acc-nav-btn')) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ghost sm mrd-acc-nav-btn';
      b.setAttribute('data-mrd-acc-nav', '1');
      b.textContent = '🌐 Plan Navegador';
      row.appendChild(b);
    });
  }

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
    b.textContent = '🌐 Navegadores';
    const anchor = menu.querySelector('[data-act="updbot"]');
    menu.insertBefore(b, anchor || null);
  }

  async function mrdFetchClientStatus() {
    const sess = mrdReadSession();
    if (!sess || !sess.at) return { loggedIn: Boolean(sess), at: '', data: null };
    try {
      const res = await fetch(getWorkerBase() + '/mrd/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ at: sess.at }),
      });
      const data = await res.json().catch(() => null);
      return { loggedIn: true, at: sess.at, data: data && data.ok ? data : null };
    } catch { return { loggedIn: true, at: sess.at, data: null }; }
  }

  function mrdClientStatusHtml(st, myPayments) {
    let subHtml = '';
    if (!st.loggedIn) {
      subHtml = '<div class="mrd-cp-status"><h3>Tu suscripción</h3><div>Inicia sesión con tu cuenta de MacroRD para ver tu plan de navegador y enviar pagos.</div></div>';
    } else {
      const d = st.data;
      const isAdmin = Boolean(d && (d.role === 'admin' || d.plan === 'admin'));
      if (!d || (!isAdmin && !d.subEnd)) {
        subHtml = '<div class="mrd-cp-status"><h3>Tu suscripción</h3><div>Aún no tienes un plan de navegador activo.</div></div>';
      } else {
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
        subHtml = '<div class="mrd-cp-status"><h3>Tu suscripción</h3>'
          + '<div class="mrd-cp-line"><span>Plan actual</span><b>' + esc(planName) + '</b></div>'
          + '<div class="mrd-cp-line"><span>Estado</span><b>' + esc(stateTxt) + '</b></div>'
          + '<div class="mrd-cp-line"><span>Vence</span><b>' + esc(venc) + '</b></div>'
          + '<div class="mrd-cp-line"><span>PCs registradas</span><b>' + esc(pcs) + '</b></div>'
          + '</div>';
      }
    }

    if (Array.isArray(myPayments) && myPayments.length > 0) {
      const recent = myPayments.slice(0, 2);
      const itemsHtml = recent.map((p) => {
        const pill = p.status === 'approved'
          ? '<span class="mrd-b-green">✅ Aprobado</span>'
          : p.status === 'rejected'
            ? '<span class="mrd-b-red">❌ Rechazado</span>'
            : '<span class="mrd-b-amber">⏳ Pendiente</span>';
        return '<div class="mrd-my-pay-item">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">'
          + '<b>' + esc(p.planName || p.plan) + ' · ' + esc(p.bankName || p.bank) + '</b>' + pill
          + '</div>'
          + '<div style="font-size:12px;color:#7a6456;margin-top:3px">Ref: <b>' + esc(p.confirmationDisplay || p.confirmationNumber || 'Revisión manual') + '</b> · ' + esc(fmtDrDateTime(p.createdAt)) + '</div>'
          + (p.status === 'rejected' && p.rejectReason ? '<div style="font-size:12px;color:#b42318;margin-top:2px">Motivo: ' + esc(p.rejectReason) + '</div>' : '')
          + '</div>';
      }).join('');
      subHtml += '<div class="mrd-cp-status"><h3>Tus pagos recientes</h3>' + itemsHtml + '</div>';
    }
    return subHtml;
  }

  // Vista inicio del cliente/rentador: descarga, plan/PCs/licencias y pagos recientes
  function mrdClientHomeHtml(state) {
    const rel = state.browserRelease;
    let dlHtml;
    if (!state.browserReleaseLoaded) {
      dlHtml = '<div class="mrd-home-dl" id="mrd-home-dl-card"><h3>' + MRD_WIN_ICON + ' MacroRD Browser</h3><div style="font-size:13px;color:#7a6456">Consultando la última versión…</div></div>';
    } else if (!rel) {
      dlHtml = '<div class="mrd-home-dl" id="mrd-home-dl-card"><h3>' + MRD_WIN_ICON + ' MacroRD Browser</h3><div style="font-size:13px;color:#7a6456">No se pudo consultar la última versión ahora.</div>'
        + '<button type="button" class="btn ghost sm" id="mrd-home-dl-retry" style="margin-top:8px">Reintentar</button></div>';
    } else {
      dlHtml = '<div class="mrd-home-dl" id="mrd-home-dl-card" data-mrd-rel-source="' + esc(rel.source || '') + '">'
        + '<h3>' + MRD_WIN_ICON + ' MacroRD Browser · última versión</h3>'
        + '<div class="mrd-dl-ver">v' + esc(rel.version) + '</div>'
        + mrdReleaseMetaHtml(rel)
        + mrdReleaseNotesDetailsHtml(rel)
        + '<a class="mrd-dl-btn" id="mrd-home-download" href="' + esc(rel.installerUrl) + '" target="_blank" rel="noopener">' + MRD_DL_ICON + '<span>Descargar MacroRD Browser v' + esc(rel.version) + ' (Windows)</span></a>'
        + '<div class="mrd-dl-foot">Instalador para Windows (.exe)' + (rel.sizeBytes ? ' · ' + esc(fmtMB(rel.sizeBytes)) : '') + (rel.sha256 ? ' · SHA-256 <code title="' + esc(rel.sha256) + '">' + esc(rel.sha256.slice(0, 12)) + '…</code>' : '') + '</div>'
        + '</div>';
    }

    const st = state.clientStatus || { loggedIn: false, at: '', data: null };
    let expiryBannerHtml = '';
    let planHtml;
    let devicesHtml = '';
    let licensesHtml = '';
    if (!st.loggedIn) {
      planHtml = '<div class="mrd-home-plan"><h3>📋 Mi plan</h3><div>Inicia sesión con tu cuenta de MacroRD para ver tu plan, tus PCs y tus licencias.</div></div>';
    } else if (!st.at || !st.data) {
      planHtml = '<div class="mrd-home-plan"><h3>📋 Mi plan</h3><div style="color:#7a6456">' + (st.at ? 'Cargando tu plan…' : 'Tu sesión no es válida. Vuelve a iniciar sesión para ver tu plan.') + '</div></div>';
    } else {
      const d = st.data;
      const isAdmin = Boolean(d.role === 'admin' || d.plan === 'admin');
      const now = Number(d.serverTime || Date.now());
      const planName = isAdmin ? 'Administrador' : ('Plan ' + ((PLANS[d.plan] && PLANS[d.plan].name) || d.plan || '—'));
      let daysTxt = '—';
      let vencTxt = '';
      let daysNum = null;
      if (isAdmin && !d.subEnd) {
        daysTxt = '∞';
        vencTxt = 'Sin vencimiento';
      } else if (d.subEnd) {
        daysNum = Math.ceil((Number(d.subEnd) - now) / 86400000);
        daysTxt = daysNum > 0 ? String(daysNum) : '0';
        vencTxt = (daysNum > 0 ? 'Vence ' : 'Venció ') + fmtDateShort(d.subEnd);
        if (!isAdmin) {
          if (daysNum <= 0 || d.state === 'grace' || d.locked) {
            expiryBannerHtml = '<div class="mrd-alert-banner danger"><span>⚠️ Tu plan de MacroRD Browser está <b>vencido</b>' + (d.state === 'grace' ? ' (período de gracia 24h)' : '') + '. Renueva ahora para continuar sin cortes.</span></div>';
          } else if (daysNum <= 5) {
            expiryBannerHtml = '<div class="mrd-alert-banner warn"><span>⏳ Tu plan vence en <b>' + daysNum + ' día' + (daysNum === 1 ? '' : 's') + '</b> (' + esc(fmtDateShort(d.subEnd)) + '). Renueva a tiempo para no perder acceso.</span></div>';
          }
        }
      } else {
        daysTxt = 'Sin plan';
      }
      const stateTxt = d.disabled ? 'Revocado' : ((d.locked || d.blocked) ? (d.reason === 'device_limit' ? 'Límite de PCs' : 'Bloqueado') : (d.state === 'grace' ? 'En gracia (24h)' : (d.subEnd || isAdmin ? 'Activo' : 'Sin plan activo')));
      const stateCls = (d.disabled || d.locked || d.blocked) ? 'mrd-b-red' : (d.state === 'grace' ? 'mrd-b-amber' : 'mrd-b-green');
      const devs = Array.isArray(d.devices) ? d.devices : [];
      const used = d.devicesCount != null ? d.devicesCount : (devs.length || d.activeDevices || 0);
      const pcs = used + ' / ' + (isAdmin ? '∞' : (d.maxDevices || 1));
      const lic = d.accountLicenses || null;
      let licTxt = '—';
      if (lic) {
        const total = Number(lic.total || 0);
        const free = Number(lic.free || 0);
        licTxt = free + ' / ' + total;
      }
      planHtml = '<div class="mrd-home-plan">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><h3>📋 Mi plan de navegador</h3><span class="' + stateCls + '">' + esc(stateTxt) + '</span></div>'
        + '<div class="mrd-home-grid">'
        + '<div class="mrd-home-stat"><b>' + esc(planName) + '</b><span>Plan actual</span></div>'
        + '<div class="mrd-home-stat"><b>' + esc(daysTxt) + '</b><span>Días restantes' + (vencTxt ? ' · ' + esc(vencTxt) : '') + '</span></div>'
        + '<div class="mrd-home-stat"><b>💻 ' + esc(pcs) + '</b><span>PCs registrados (usados/máx)</span></div>'
        + '<div class="mrd-home-stat"><b>🔑 ' + esc(licTxt) + '</b><span>Licencias de bot disponibles (libres/total)</span></div>'
        + '</div>'
        + (d.broadcast ? '<div style="font-size:12.5px;color:#a15c00;margin:0 0 8px">📢 ' + esc(d.broadcast) + '</div>' : '')
        + '<button type="button" class="mrd-cp-cta" id="mrd-home-renew">🔄 Renovar / Cambiar plan</button>'
        + '<div style="font-size:11.5px;color:#7a6456;margin-top:6px;text-align:center">Pago por transferencia: Banco BHD León o Banreservas</div>'
        + '</div>';

      // Lista real de PCs registradas + solicitud de liberación
      const reqPend = d.deviceResetRequest && d.deviceResetRequest.status === 'pending';
      devicesHtml = '<div class="mrd-home-pays"><h3>💻 Mis PCs registradas (' + devs.length + ')</h3>'
        + (devs.length
          ? '<div class="mrd-dev-list" style="margin-top:0">' + devs.map((dev) =>
              '<div class="mrd-dev-item"><div><b>' + esc(dev.name || dev.id) + '</b><div style="font-size:11px;color:#7a6456">ID: ' + esc(String(dev.id || '').slice(0, 18)) + ' · Último uso: ' + esc(fmtRelTime(dev.lastSeen)) + ' (' + esc(fmtDrDateTime(dev.lastSeen)) + ')</div></div></div>'
            ).join('') + '</div>'
          : '<div style="font-size:13px;color:#7a6456">Aún no tienes PCs registradas. Se registran automáticamente al abrir MacroRD Browser.</div>')
        + (reqPend
          ? '<div class="mrd-req-strip" style="margin-top:8px"><span>⏳ <b>Solicitud de liberación enviada</b> (' + esc(fmtDrDateTime(d.deviceResetRequest.requestedAt)) + '). El administrador la revisará pronto.</span></div>'
          : (devs.length > 0 || d.deviceLimitExceeded
            ? '<button type="button" class="btn ghost sm" id="mrd-client-req-dev-release" style="margin-top:8px;width:100%">🔓 Solicitar liberación de PCs</button>'
            : ''))
        + (state.devReqMsg ? '<div class="mrd-msg ' + (state.devReqOk ? 'ok' : 'err') + '">' + esc(state.devReqMsg) + '</div>' : '')
        + '</div>';

      // Lista de licencias MRL una por una
      const licList = lic && Array.isArray(lic.list) ? lic.list : [];
      licensesHtml = '<div class="mrd-home-pays"><h3>🔑 Mis licencias MRL (' + licList.length + ')</h3>'
        + (licList.length
          ? '<div class="mrd-lic-list">' + licList.map((item) => {
              const pill = !item.active
                ? '<span class="mrd-b-red">Revocada</span>'
                : item.assigned
                  ? '<span class="mrd-b-amber">En uso</span>'
                  : '<span class="mrd-b-green">Libre</span>';
              const sub = item.assigned
                ? ('En uso en: <b>' + esc(item.profileName || item.botCode || 'Perfil asignado') + '</b>')
                : (item.active ? 'Disponible para un nuevo perfil' : 'Licencia inactiva');
              return '<div class="mrd-lic-item"><div><span class="mrd-lic-code">' + esc(item.code || item.id) + '</span><div style="font-size:11.5px;color:#7a6456;margin-top:2px">' + sub + '</div></div>' + pill + '</div>';
            }).join('') + '</div>'
          : '<div style="font-size:13px;color:#7a6456">No tienes licencias MRL registradas todavía.</div>')
        + '</div>';
    }

    const supportUrl = String((state.payCfg && state.payCfg.supportUrl) || (st.data && st.data.supportUrl) || DEFAULT_PAY_CFG.supportUrl);
    const supportHtml = '<a class="mrd-wa-btn" id="mrd-client-support-wa" href="' + esc(supportUrl) + '" target="_blank" rel="noopener">💬 Soporte / WhatsApp</a>';

    const guideHtml = '<details class="mrd-guide">'
      + '<summary>📘 Guía rápida de instalación y actualización</summary>'
      + '<ol>'
      + '<li><b>Descarga:</b> Haz clic en «Descargar MacroRD Browser» arriba para bajar el instalador para Windows (<code>.exe</code>).</li>'
      + '<li><b>Instala e inicia sesión:</b> Ejecuta el instalador y entra con tu mismo usuario y contraseña de <b>ghostdr.app</b>.</li>'
      + '<li><b>PCs y licencias:</b> Tu PC se registra sola y cada perfil asigna automáticamente una licencia MRL libre de tu cuenta.</li>'
      + '<li><b>Actualizaciones:</b> Cuando haya versión nueva, el navegador te avisará automáticamente para actualizar en un clic (o descárgala aquí).</li>'
      + '<li><b>Renovar:</b> Usa «Renovar / Cambiar plan», transfiere por BHD León o Banreservas y sube tu comprobante.</li>'
      + '</ol>'
      + '</details>';

    let paysHtml = '<div class="mrd-home-pays"><h3>🧾 Historial completo de pagos' + (Array.isArray(state.myPayments) && state.myPayments.length ? ' (' + state.myPayments.length + ')' : '') + '</h3>';
    const pays = Array.isArray(state.myPayments) ? state.myPayments : [];
    if (!st.loggedIn || !st.at) {
      paysHtml += '<div style="font-size:13px;color:#7a6456">Inicia sesión para ver tus pagos.</div>';
    } else if (!pays.length) {
      paysHtml += '<div style="font-size:13px;color:#7a6456">Todavía no has enviado pagos de planes de navegador.</div>';
    } else {
      paysHtml += pays.map((pm) => {
        const dop = Number(pm.amountDop || 0);
        const dopStr = dop > 0 ? dop.toLocaleString('es-DO') : '—';
        return '<div class="mrd-my-pay-item">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">'
          + '<b>' + esc(pm.planName || pm.plan || '') + ' · RD$ ' + esc(dopStr) + '</b>' + mrdPayStatusPill(pm.status)
          + '</div>'
          + '<div style="font-size:12px;color:#7a6456;margin-top:3px">🏦 ' + esc(pm.bankName || pm.bank || '—')
          + (pm.amountUsd ? ' · $' + esc(pm.amountUsd) + ' USD' : '') + '</div>'
          + '<div style="font-size:12px;color:#7a6456;margin-top:2px">Confirmación: <b>' + esc(pm.confirmationDisplay || pm.confirmationNumber || 'Revisión manual') + '</b> · ' + esc(fmtDrDateTime(pm.createdAt || pm.createdAtMs)) + '</div>'
          + (pm.status === 'rejected' && pm.rejectReason ? '<div style="font-size:12px;color:#b42318;margin-top:2px">Motivo: ' + esc(pm.rejectReason) + '</div>' : '')
          + (pm.status === 'approved' ? '<div style="margin-top:6px"><button type="button" class="btn ghost sm mrd-client-print-receipt" data-receipt-pay-id="' + esc(pm.id) + '">🖨️ Ver / Imprimir recibo</button></div>' : '')
          + '</div>';
      }).join('');
    }
    paysHtml += '</div>';

    return '<div class="mrd-cp-head">'
      + '<h2>🌐 Navegadores</h2>'
      + '<button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>'
      + '</div>'
      + mrdClientSubtabsHtml('home')
      + '<p class="mrd-cp-sub">MacroRD Browser: descarga, tu plan, tus PCs, licencias y pagos en un solo lugar.</p>'
      + renderAnnouncementBannerHtml(state.announcement)
      + expiryBannerHtml + '<div class="mrd-home-stack">' + planHtml + dlHtml + '</div>' + devicesHtml + licensesHtml + guideHtml + paysHtml + supportHtml
      + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar / Ver mis Bots</button>';
  }

  function mrdClientSubtabsHtml(active) {
    return '<div class="mrd-csubtabs" role="tablist">'
      + '<button type="button" class="mrd-csubtab ' + (active === 'home' ? 'on' : '') + '" data-mrd-csub="home">🌐 Mi Plan</button>'
      + '<button type="button" class="mrd-csubtab ' + (active === 'profiles' ? 'on' : '') + '" data-mrd-csub="profiles">🖥️ Mis Perfiles</button>'
      + '<button type="button" class="mrd-csubtab ' + (active === 'team' ? 'on' : '') + '" data-mrd-csub="team">👥 Mi Equipo</button>'
      + '<button type="button" class="mrd-csubtab ' + (active === 'plans' ? 'on' : '') + '" data-mrd-csub="plans">💳 Renovar / Plan</button>'
      + '</div>';
  }

  function mrdRoleBadgeHtml(role) {
    const r = String(role || 'operator').toLowerCase();
    if (r === 'owner') return '<span class="mrd-role-pill mrd-role-owner">👑 Dueño</span>';
    if (r === 'admin') return '<span class="mrd-role-pill mrd-role-admin">🛡️ Admin</span>';
    return '<span class="mrd-role-pill mrd-role-operator">👤 Operador</span>';
  }

  function mrdPermsChipsHtml(perms) {
    const p = perms && typeof perms === 'object' ? perms : {};
    const chips = [];
    if (p.canStart) chips.push('▶ Iniciar');
    if (p.canEdit) chips.push('✏️ Editar');
    if (p.canExportCookies) chips.push('🍪 Exportar cookies');
    if (p.canDelete) chips.push('🗑️ Borrar');
    const profs = Array.isArray(p.allowedProfileIds) ? p.allowedProfileIds : [];
    const folds = Array.isArray(p.allowedFolders) ? p.allowedFolders : [];
    if (profs.length) chips.push('🗂️ Perfiles: ' + profs.slice(0, 4).join(', ') + (profs.length > 4 ? ' +' + (profs.length - 4) : ''));
    if (folds.length) chips.push('📁 Carpetas: ' + folds.slice(0, 3).join(', '));
    return '<div class="mrd-perm-row">' + (chips.length ? chips.map((c) => '<span class="mrd-perm-chip">' + esc(c) + '</span>').join('') : '<span class="mrd-perm-chip">Solo lectura</span>') + '</div>';
  }

  function mrdClientTeamHtml(state) {
    const st = state.clientStatus || { loggedIn: false, at: '', data: null };
    const head = '<div class="mrd-cp-head">'
      + '<h2>👥 Mi Equipo</h2>'
      + '<button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>'
      + '</div>'
      + mrdClientSubtabsHtml('team');

    if (!st.loggedIn || !st.at) {
      return head
        + '<div class="mrd-team-box"><h3>👥 Subcuentas y Roles</h3><div>Inicia sesión con tu cuenta de MacroRD para gestionar tu equipo, compartir perfiles y ver transferencias.</div></div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }

    const msgHtml = state.teamMsg
      ? '<div class="mrd-team-msg ' + (state.teamMsgOk ? 'ok' : 'err') + '">' + esc(state.teamMsg) + '</div>'
      : '';

    if (state.teamLoading && !state.teamData) {
      return head + msgHtml
        + '<div class="mrd-team-box">Cargando datos de tu equipo…</div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }

    if (state.teamErr && !state.teamData) {
      return head + msgHtml
        + '<div class="mrd-team-box"><div style="color:#b42318;font-weight:700">' + esc(state.teamErr) + '</div>'
        + '<button type="button" class="btn ghost sm" id="mrd-team-refresh" style="margin-top:8px">🔄 Reintentar</button></div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }

    const td = state.teamData || { team: { members: [], shares: [], transfers: [] }, memberOf: [], incomingTransfers: [] };
    const team = td.team || { members: [], shares: [], transfers: [] };
    const members = Array.isArray(team.members) ? team.members : [];
    const shares = Array.isArray(team.shares) ? team.shares : [];
    const outgoing = Array.isArray(team.transfers) ? team.transfers : [];
    const incoming = Array.isArray(td.incomingTransfers) ? td.incomingTransfers : [];
    const memberOf = Array.isArray(td.memberOf) ? td.memberOf : [];

    // 1. Members list
    let membersHtml = '<div class="mrd-team-box">'
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px">'
      + '<h3>👥 Miembros de mi equipo (' + members.length + ')</h3>'
      + '<button type="button" class="btn ghost sm" id="mrd-team-refresh">🔄</button>'
      + '</div>';
    if (!members.length) {
      membersHtml += '<div style="font-size:12.5px;color:#7a6456">Aún no has agregado subcuentas. Invita operadores o administradores abajo.</div>';
    } else {
      membersHtml += members.map((m) => {
        const isEditing = state.editingMemberId === m.id;
        const p = m.permissions || {};
        const editBlock = isEditing ? (
          '<div class="mrd-team-form" data-mrd-edit-form="' + esc(m.id) + '" style="margin-top:8px;padding-top:8px;border-top:1px dashed #e6cfc0">'
          + '<select data-ef="role">'
          + '<option value="operator"' + (m.role === 'operator' ? ' selected' : '') + '>👤 Operador (solo usar perfiles asignados)</option>'
          + '<option value="admin"' + (m.role === 'admin' ? ' selected' : '') + '>🛡️ Admin (gestiona operadores y perfiles)</option>'
          + '</select>'
          + '<div class="mrd-team-checks">'
          + '<label><input type="checkbox" data-ef="canStart"' + (p.canStart !== false ? ' checked' : '') + '> Iniciar perfiles</label>'
          + '<label><input type="checkbox" data-ef="canEdit"' + (p.canEdit ? ' checked' : '') + '> Editar perfiles</label>'
          + '<label><input type="checkbox" data-ef="canExportCookies"' + (p.canExportCookies ? ' checked' : '') + (m.role === 'operator' ? ' disabled' : '') + '> Exportar cookies</label>'
          + '<label><input type="checkbox" data-ef="canDelete"' + (p.canDelete ? ' checked' : '') + (m.role === 'operator' ? ' disabled' : '') + '> Borrar perfiles</label>'
          + '</div>'
          + '<input type="text" data-ef="allowedProfileIds" placeholder="IDs de perfiles (coma)" value="' + esc((p.allowedProfileIds || []).join(', ')) + '">'
          + '<input type="text" data-ef="allowedFolders" placeholder="Carpetas permitidas (coma)" value="' + esc((p.allowedFolders || []).join(', ')) + '">'
          + '<div style="display:flex;gap:6px">'
          + '<button type="button" class="btn main sm mrd-team-edit-save" data-mid="' + esc(m.id) + '">Guardar cambios</button>'
          + '<button type="button" class="btn ghost sm mrd-team-edit-cancel">Cancelar</button>'
          + '</div></div>'
        ) : '';
        return '<div class="mrd-team-member">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">'
          + '<div><b>' + esc(m.name || m.email || m.uid) + '</b> ' + mrdRoleBadgeHtml(m.role) + '</div>'
          + '<div style="display:flex;gap:5px">'
          + '<button type="button" class="btn ghost sm mrd-team-edit-btn" data-mid="' + esc(m.id) + '">✏️ Editar</button>'
          + '<button type="button" class="btn ghost sm mrd-team-remove-btn" data-mid="' + esc(m.id) + '" data-mname="' + esc(m.name || m.email || m.uid) + '" style="color:#b42318">🗑️ Revocar</button>'
          + '</div></div>'
          + '<div style="font-size:12px;color:#7a6456;margin-top:2px">' + esc([m.email, m.uid ? ('UID: ' + m.uid.slice(0, 12) + '…') : ''].filter(Boolean).join(' · ')) + '</div>'
          + mrdPermsChipsHtml(m.permissions)
          + editBlock
          + '</div>';
      }).join('');
    }
    membersHtml += '</div>';

    // 2. Invite / Add subaccount form
    const inviteHtml = '<div class="mrd-team-box">'
      + '<h3>➕ Agregar / Invitar subcuenta</h3>'
      + '<form id="mrd-team-invite-form" class="mrd-team-form">'
      + '<input type="text" id="mrd-ti-ident" placeholder="Email o UID de la subcuenta" required>'
      + '<input type="text" id="mrd-ti-name" placeholder="Nombre o apodo (opcional)">'
      + '<select id="mrd-ti-role">'
      + '<option value="operator">👤 Operador (solo iniciar/usar perfiles, sin exportar cookies ni borrar)</option>'
      + '<option value="admin">🛡️ Admin (gestiona operadores y perfiles compartidos)</option>'
      + '</select>'
      + '<div class="mrd-team-checks">'
      + '<label><input type="checkbox" id="mrd-ti-start" checked> ▶ Iniciar perfiles</label>'
      + '<label><input type="checkbox" id="mrd-ti-edit"> ✏️ Editar perfiles</label>'
      + '<label><input type="checkbox" id="mrd-ti-cookies" disabled> 🍪 Exportar cookies</label>'
      + '<label><input type="checkbox" id="mrd-ti-del" disabled> 🗑️ Borrar perfiles</label>'
      + '</div>'
      + '<input type="text" id="mrd-ti-profiles" placeholder="Perfiles asignados (IDs separados por coma, opcional)">'
      + '<input type="text" id="mrd-ti-folders" placeholder="Carpetas asignadas (separadas por coma, opcional)">'
      + '<button type="submit" class="mrd-cp-cta" style="margin:0">➕ Agregar al equipo</button>'
      + '</form></div>';

    // 3. Share profiles/folders
    const memberCheckHtml = members.length
      ? '<div class="mrd-team-checks">'
        + '<label><input type="checkbox" id="mrd-ts-all" checked> Todos los miembros</label>'
        + members.map((m) => '<label><input type="checkbox" class="mrd-ts-mem" value="' + esc(m.id) + '"> ' + esc(m.name || m.email || m.uid) + '</label>').join('')
        + '</div>'
      : '<div style="font-size:12px;color:#7a6456">Agrega al menos un miembro para compartir perfiles.</div>';

    const sharesListHtml = shares.length
      ? shares.slice(0, 6).map((s) => '<div class="mrd-my-pay-item">'
        + '<div><b>' + esc((s.profileIds || []).join(', ') || 'Por carpeta') + '</b>' + ((s.folders || []).length ? ' · 📁 ' + esc(s.folders.join(', ')) : '') + '</div>'
        + '<div style="font-size:11.5px;color:#7a6456">' + esc(fmtDrDateTime(s.sharedAt)) + (s.note ? ' · ' + esc(s.note) : '') + '</div>'
        + '</div>').join('')
      : '<div style="font-size:12px;color:#7a6456;margin-top:6px">Sin perfiles compartidos aún.</div>';

    const shareHtml = '<div class="mrd-team-box">'
      + '<h3>🤝 Compartir perfiles / carpetas</h3>'
      + '<form id="mrd-team-share-form" class="mrd-team-form">'
      + '<input type="text" id="mrd-ts-profiles" placeholder="IDs de perfiles a compartir (ej: prof-1, prof-2)">'
      + '<input type="text" id="mrd-ts-folders" placeholder="Carpetas a compartir (ej: Facebook-RD)">'
      + memberCheckHtml
      + '<input type="text" id="mrd-ts-note" placeholder="Nota opcional (ej: Turno noche)">'
      + '<button type="submit" class="btn main sm">🤝 Compartir ahora</button>'
      + '</form>'
      + sharesListHtml
      + '</div>';

    // 4. Transfer profile + history
    const allTransfers = [...outgoing.map((t) => ({ ...t, _dir: 'Saliente' })), ...incoming.map((t) => ({ ...t, _dir: 'Entrante' }))];
    const transfersListHtml = allTransfers.length
      ? allTransfers.slice(0, 8).map((t) => '<div class="mrd-my-pay-item">'
        + '<div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap">'
        + '<b>' + esc(t.profileName || t.profileId) + '</b>'
        + '<span class="mrd-perm-chip">' + esc(t._dir) + (t.hasSnapshot ? ' · 🔒 Snapshot' : '') + '</span>'
        + '</div>'
        + '<div style="font-size:12px;color:#7a6456">Destino: <b>' + esc(t.targetEmail || t.targetUid || '—') + '</b> · ' + esc(fmtDrDateTime(t.createdAt)) + '</div>'
        + (t.note ? '<div style="font-size:12px;color:#5c4738">' + esc(t.note) + '</div>' : '')
        + '</div>').join('')
      : '<div style="font-size:12px;color:#7a6456;margin-top:6px">No hay transferencias registradas.</div>';

    const transferHtml = '<div class="mrd-team-box">'
      + '<h3>📦 Transferir perfil a otra cuenta</h3>'
      + '<form id="mrd-team-transfer-form" class="mrd-team-form">'
      + '<input type="text" id="mrd-tt-profile" placeholder="ID del perfil a transferir (ej: prof-fb-01)" required>'
      + '<input type="text" id="mrd-tt-target" placeholder="Email o UID de la cuenta destino" required>'
      + '<input type="text" id="mrd-tt-note" placeholder="Nota / motivo (opcional)">'
      + '<button type="submit" class="btn main sm">📦 Transferir perfil</button>'
      + '</form>'
      + transfersListHtml
      + '</div>';

    // 5. Teams I belong to
    let memberOfHtml = '';
    if (memberOf.length) {
      memberOfHtml = '<div class="mrd-team-box"><h3>🏢 Equipos a los que pertenezco (' + memberOf.length + ')</h3>'
        + memberOf.map((mo) => '<div class="mrd-team-member">'
          + '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">'
          + '<b>Equipo de ' + esc(mo.ownerName || mo.ownerUid) + '</b>' + mrdRoleBadgeHtml(mo.role)
          + '</div>'
          + mrdPermsChipsHtml(mo.permissions)
          + '</div>').join('')
        + '</div>';
    }

    return head + msgHtml + membersHtml + inviteHtml + shareHtml + transferHtml + memberOfHtml
      + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar / Ver mis Bots</button>';
  }

  function mrdClientProfilesHtml(state) {
    const head = '<div class="mrd-cp-head">'
      + '<h2>🖥️ Mis Perfiles en Vivo</h2>'
      + '<button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>'
      + '</div>'
      + mrdClientSubtabsHtml('profiles')
      + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px">'
      + '<p class="mrd-cp-sub" style="margin:0">Estado en tiempo real de tus perfiles y bots (auto-actualiza cada 20s).</p>'
      + '<button type="button" class="btn ghost sm" id="mrd-tel-refresh"' + (state.telLoading ? ' disabled' : '') + '>' + (state.telLoading ? 'Actualizando...' : '🔄 Actualizar') + '</button>'
      + '</div>';

    if (!state.clientStatus.at) {
      return head + '<div class="mrd-cp-note">Inicia sesión con tu cuenta para ver tus perfiles en vivo.</div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }
    if (state.telLoading && !state.telLoaded) {
      return head + '<div class="mrd-cp-note">Cargando perfiles en tiempo real...</div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }
    if (state.telErr) {
      return head + '<div class="mrd-msg err">' + esc(state.telErr) + '</div>'
        + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>';
    }

    const d = state.telData || { total: 0, open: 0, closed: 0, botUploading: 0, botRunning: 0, devices: [], profiles: [] };
    const allProfs = Array.isArray(d.profiles) ? d.profiles : [];
    const filtered = allProfs.filter((p) => mrdTelMatches(p, state.telFilter, state.telSearch));

    const kpisHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px;margin-bottom:12px">'
      + '<div class="mrd-kpi" style="background:#fffaf4;border:1.5px solid #f1dfd3;border-radius:12px;padding:10px;text-align:center"><small style="display:block;color:#7a6456;font-size:11px">Creados</small><b style="font-size:20px">' + Number(d.total || 0) + '</b></div>'
      + '<div class="mrd-kpi" style="background:#f0fdf4;border:1.5px solid #bbf7d0;border-radius:12px;padding:10px;text-align:center"><small style="display:block;color:#166534;font-size:11px">🟢 Abiertos</small><b style="font-size:20px;color:#16a34a">' + Number(d.open || 0) + '</b></div>'
      + '<div class="mrd-kpi" style="background:#f9fafb;border:1.5px solid #e5e7eb;border-radius:12px;padding:10px;text-align:center"><small style="display:block;color:#4b5563;font-size:11px">⚪ Cerrados</small><b style="font-size:20px;color:#374151">' + Number(d.closed || 0) + '</b></div>'
      + '<div class="mrd-kpi" style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:12px;padding:10px;text-align:center"><small style="display:block;color:#92400e;font-size:11px">🚀 Bot Subiendo / Activo</small><b style="font-size:18px;color:#d97706">' + Number(d.botUploading || 0) + ' / ' + Number(d.botRunning || 0) + '</b></div>'
      + '</div>';

    const pills = [
      { id: 'all', label: 'Todos (' + allProfs.length + ')' },
      { id: 'open', label: '🟢 Abiertos (' + allProfs.filter((p) => !p.stale && p.status === 'open').length + ')' },
      { id: 'closed', label: '⚪ Cerrados (' + allProfs.filter((p) => p.stale || p.status !== 'open').length + ')' },
      { id: 'uploading', label: '🚀 Subiendo (' + allProfs.filter((p) => !p.stale && p.botState === 'uploading').length + ')' },
      { id: 'running', label: '🤖 Bot Activo (' + allProfs.filter((p) => !p.stale && (p.botState === 'running' || p.botState === 'active')).length + ')' },
    ].map((f) => '<button type="button" class="mrd-filter-pill ' + (state.telFilter === f.id ? 'on' : '') + '" data-cli-tel-f="' + f.id + '">' + esc(f.label) + '</button>').join('');

    const controlsHtml = '<div style="margin-bottom:10px">'
      + '<input type="search" id="mrd-tel-search" value="' + esc(state.telSearch) + '" placeholder="Buscar por nombre, carpeta, PC, licencia o proxy..." style="width:100%;box-sizing:border-box;padding:9px 12px;border-radius:10px;border:1.5px solid #f1dfd3;font-size:13px;margin-bottom:8px">'
      + '<div style="display:flex;gap:6px;flex-wrap:wrap">' + pills + '</div>'
      + '</div>';

    let listHtml = '';
    if (filtered.length === 0) {
      listHtml = '<div class="mrd-cp-note">' + (allProfs.length === 0 ? 'Aún no hay perfiles reportados. Abre MacroRD Browser en tu PC para ver tus perfiles aquí en tiempo real.' : 'No hay perfiles que coincidan con tu búsqueda o filtro.') + '</div>';
    } else {
      listHtml = '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">'
        + filtered.map((p) => {
          const pcBadge = p.stale ? ' <span class="mrd-b-amber" style="font-size:10px">⚠️ Sin señal</span>' : '';
          return '<div style="background:#fff;border:1.5px solid #f1dfd3;border-radius:12px;padding:10px 12px">'
            + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">'
            + '<div>'
            + '<div style="font-weight:800;font-size:14px">' + esc(p.name || p.id || 'Perfil') + '</div>'
            + '<div style="font-size:12px;color:#7a6456">📁 ' + esc(p.folder || 'Sin carpeta') + ' · 💻 ' + esc(p.deviceName || p.deviceId || 'PC') + pcBadge + '</div>'
            + '</div>'
            + '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' + mrdTelStatusBadgeHtml(p) + '</div>'
            + '</div>'
            + '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed #f1dfd3;font-size:12px">'
            + '<div><span style="color:#7a6456">Bot:</span> ' + mrdTelBotBadgeHtml(p) + '</div>'
            + '<div style="text-align:right;color:#7a6456">'
            + '<div>🔑 ' + esc(p.botLicense || '—') + ' · 🌐 ' + esc(p.proxyHost || '—') + '</div>'
            + '<div style="font-size:11px;margin-top:2px">⏱ ' + esc(fmtDrDateTime(p.updatedAt)) + '</div>'
            + '</div>'
            + '</div>'
            + '</div>';
        }).join('')
        + '</div>';
    }

    return head + kpisHtml + controlsHtml + listHtml
      + '<button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar / Ver mis Bots</button>';
  }

  function mrdCloseClientPlanModal() {
    clearClientTelemetryTimer();
    const m = document.getElementById('mrd-client-plan-modal');
    if (m) m.remove();
  }

  function mrdOpenClientPlanModal(selected) {
    injectStylesOnce();
    mrdInjectExtraStyles();
    mrdCloseClientPlanModal();
    mrdClientSelectedPlan = PLANS[selected] ? selected : '';

    const state = {
      step: 'home', // 'home' | 'plans' | 'checkout' | 'submitted'
      browserRelease: null,
      browserReleaseLoaded: false,
      planId: mrdClientSelectedPlan,
      bankId: '',
      payCfg: { ...DEFAULT_PAY_CFG },
      clientStatus: { loggedIn: Boolean(mrdReadSession()), at: (mrdReadSession() || {}).at || '', data: null },
      myPayments: [],
      receiptDataUrl: '',
      clientReceiptHash: '',
      ocrRunning: false,
      ocrStatus: '', // '' | 'auto' | 'manual_review'
      confirmationNumber: '',
      submitting: false,
      errorMsg: '',
      submittedPayment: null,
      teamLoaded: false,
      teamLoading: false,
      teamData: null,
      teamErr: '',
      teamMsg: '',
      teamMsgOk: true,
      editingMemberId: '',
      announcement: null,
      couponInput: '',
      couponApplied: null,
      couponMsg: '',
      couponMsgOk: true,
      couponChecking: false,
      telLoaded: false,
      telLoading: false,
      telData: null,
      telErr: '',
      telFilter: 'all',
      telSearch: '',
    };

    async function loadTelemetryData(force) {
      if (!state.clientStatus.at) return;
      if (state.telLoading || (state.telLoaded && !force)) return;
      state.telLoading = true;
      state.telErr = '';
      if (!state.telLoaded) render();
      try {
        state.telData = await fetchMyTelemetry(state.clientStatus.at);
        state.telLoaded = true;
      } catch (err) {
        state.telErr = err.message || 'No se pudo cargar la telemetría de perfiles.';
      } finally {
        state.telLoading = false;
        if (modal.isConnected && state.step === 'profiles') render();
      }
    }

    function ensureClientTelemetryTimer() {
      clearClientTelemetryTimer();
      if (state.step !== 'profiles' || !modal.isConnected) return;
      mrdClientTelemetryTimer = setInterval(() => {
        if (!modal.isConnected || state.step !== 'profiles') {
          clearClientTelemetryTimer();
          return;
        }
        loadTelemetryData(true);
      }, 20000);
    }

    async function loadTeamData(force) {
      if (!state.clientStatus.at) return;
      if (state.teamLoading || (state.teamLoaded && !force)) return;
      state.teamLoading = true;
      state.teamErr = '';
      render();
      try {
        state.teamData = await fetchMyTeam(state.clientStatus.at);
        state.teamLoaded = true;
      } catch (err) {
        state.teamErr = err.message || 'No se pudo cargar tu equipo.';
      } finally {
        state.teamLoading = false;
        render();
      }
    }

    function wireClientSubtabs(cardEl) {
      cardEl.querySelectorAll('[data-mrd-csub]').forEach((b) => {
        b.addEventListener('click', () => {
          const target = b.getAttribute('data-mrd-csub');
          if (!target) return;
          state.step = target;
          state.errorMsg = '';
          state.teamMsg = '';
          render();
          if (target === 'team' && !state.teamLoaded) loadTeamData(false);
          if (target === 'profiles') {
            loadTelemetryData(true);
            ensureClientTelemetryTimer();
          } else {
            clearClientTelemetryTimer();
          }
        });
      });
    }

    const modal = document.createElement('div');
    modal.id = 'mrd-client-plan-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML = '<div class="mrd-cp-card"></div>';
    document.body.appendChild(modal);

    function render() {
      if (!modal.isConnected) return;
      const card = modal.querySelector('.mrd-cp-card');
      const rate = state.payCfg.usdToDopRate || DEFAULT_PAY_CFG.usdToDopRate;
      const confirmTime = state.payCfg.confirmTimeText || DEFAULT_PAY_CFG.confirmTimeText;

      if (state.step === 'submitted' && state.submittedPayment) {
        const sp = state.submittedPayment;
        card.innerHTML = `
          <div class="mrd-cp-head">
            <h2>✅ ¡Comprobante recibido!</h2>
            <button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>
          </div>
          <div class="mrd-time-banner">⏱ Tiempo estimado de confirmación: ${esc(confirmTime)}</div>
          <div class="mrd-cp-status">
            <h3>Resumen de tu pago</h3>
            <div class="mrd-cp-line"><span>Plan</span><b>${esc(sp.planName)}</b></div>
            <div class="mrd-cp-line"><span>Banco</span><b>${esc(sp.bankName)}</b></div>
            <div class="mrd-cp-line"><span>Monto</span><b>$${sp.amountUsd} USD · RD$ ${esc(Number(sp.amountDop || 0).toLocaleString('es-DO'))}</b></div>
            <div class="mrd-cp-line"><span>Nº Confirmación</span><b>${esc(sp.confirmationDisplay || sp.confirmationNumber || 'Revisión manual')}</b></div>
            <div class="mrd-cp-line"><span>Estado</span><span class="mrd-b-amber">⏳ Pendiente de confirmación</span></div>
          </div>
          <p class="mrd-cp-sub">Apenas el administrador confirme tu transferencia, tu plan se activará automáticamente por 30 días.</p>
          <button type="button" class="mrd-cp-cta" id="mrd-back-plans">Ver mis planes y estado</button>
          <button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar</button>
        `;
        card.querySelector('#mrd-back-plans').addEventListener('click', () => {
          state.step = 'plans';
          render();
        });
        return;
      }

      if (state.step === 'checkout') {
        const plan = PLANS[state.planId] || PLANS.pro;
        const dopStr = fmtDop(plan.price, rate);
        const liveBanks = resolveLiveBanks(state.payCfg && state.payCfg.banks);
        const bank = state.bankId ? (liveBanks[state.bankId] || null) : null;
        const canSubmit = Boolean(
          state.bankId &&
          state.receiptDataUrl &&
          !state.ocrRunning &&
          !state.submitting &&
          state.clientStatus.at
        );

        let ocrHintHtml = '<span style="color:#7a6456">Se detectará automáticamente al subir el capture (no editable).</span>';
        if (state.ocrRunning) {
          ocrHintHtml = '<span class="mrd-b-amber">🔍 Leyendo comprobante automáticamente...</span>';
        } else if (state.ocrStatus === 'auto') {
          ocrHintHtml = '<span class="mrd-b-green">✓ Detectado automáticamente</span><span style="color:#7a6456">Campo bloqueado anti-fraude</span>';
        } else if (state.ocrStatus === 'manual_review') {
          ocrHintHtml = '<span class="mrd-b-amber">⚠️ Revisión manual requerida</span><span style="color:#7a6456">El admin verificará tu capture</span>';
        }

        const bankDetailsHtml = bank ? `
          <div class="mrd-bank-info">
            <div style="font-weight:800;font-size:15px;margin-bottom:6px">🏦 Datos de ${esc(bank.name)}</div>
            <div class="mrd-bank-row">
              <div><small>Tipo de cuenta</small><b>${esc(bank.accountType)}</b></div>
            </div>
            <div class="mrd-bank-row">
              <div><small>Titular</small><b>${esc(bank.holder)}</b></div>
            </div>
            <div class="mrd-bank-row">
              <div><small>Número de cuenta</small><b style="font-family:ui-monospace,monospace;font-size:15px">${esc(bank.accountNumber)}</b></div>
              <button type="button" class="mrd-copy-btn" data-copy="${esc(bank.accountNumber)}" aria-label="Copiar número de cuenta"><svg class="mrd-copy-ico" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2"/></svg> Copiar</button>
            </div>
            ${bank.cedula ? `
              <div class="mrd-bank-row">
                <div><small>Cédula</small><b style="font-family:ui-monospace,monospace;font-size:15px">${esc(bank.cedula)}</b></div>
                <button type="button" class="mrd-copy-btn" data-copy="${esc(bank.cedula)}" aria-label="Copiar cédula"><svg class="mrd-copy-ico" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h2" fill="none" stroke="currentColor" stroke-width="2"/></svg> Copiar</button>
              </div>
            ` : ''}
          </div>
        ` : '<div class="mrd-cp-note">👆 Selecciona <b>Banco BHD León</b> o <b>Banreservas</b> para ver el número de cuenta.</div>';

        const uploadSectionHtml = bank ? `
          <label class="mrd-upload-box" for="mrd-pay-file">
            <div style="font-weight:800;font-size:14px;color:#b5620c">📸 ${state.receiptDataUrl ? 'Cambiar capture del comprobante' : 'Subir capture del comprobante'}</div>
            <div style="font-size:12px;color:#7a6456;margin-top:3px">Sube la captura de tu transferencia desde la app del banco</div>
            <input type="file" id="mrd-pay-file" accept="image/*">
            ${state.receiptDataUrl ? '<img class="mrd-upload-preview" src="' + esc(state.receiptDataUrl) + '" alt="Comprobante">' : ''}
          </label>

          <div class="mrd-conf-field">
            <label for="mrd-pay-conf">Número de confirmación (automático)</label>
            <input type="text" id="mrd-pay-conf" readonly placeholder="Se llena solo al subir el capture..." value="${esc(state.ocrRunning ? 'Leyendo comprobante...' : state.confirmationNumber)}">
            <div class="mrd-conf-hint">${ocrHintHtml}</div>
          </div>

          ${!state.clientStatus.at ? '<div class="mrd-msg err" style="margin-bottom:8px">Debes iniciar sesión con tu cuenta de MacroRD para enviar el pago.</div>' : ''}
          ${state.errorMsg ? '<div class="mrd-msg err" style="margin-bottom:8px">' + esc(state.errorMsg) + '</div>' : ''}

          <button type="button" class="mrd-cp-cta" id="mrd-pay-submit" ${canSubmit ? '' : 'disabled'}>
            ${state.submitting ? 'Enviando comprobante...' : '✅ Enviar comprobante para confirmación'}
          </button>
        ` : '';

        card.innerHTML = `
          <div class="mrd-cp-head">
            <button type="button" class="mrd-cp-back" id="mrd-checkout-back">← Cambiar plan</button>
            <button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>
          </div>
          <h2 style="margin:6px 0 8px;font-size:19px">💳 Pago por transferencia</h2>
          <div class="mrd-time-banner">⏱ Tiempo estimado de confirmación: ${esc(confirmTime)}</div>

          <div class="mrd-cp-status">
            <div class="mrd-cp-line"><span>Plan elegido</span><b>Plan ${esc(plan.name)} (${plan.max} nav.)</b></div>
            ${state.couponApplied && state.couponApplied.discountUsd > 0 ? '<div class="mrd-cp-line"><span>Descuento (' + esc(state.couponApplied.coupon.code) + ')</span><b style="color:#15803d">-$' + state.couponApplied.discountUsd + ' USD</b></div>' : ''}
            ${state.couponApplied && state.couponApplied.extraDays > 0 ? '<div class="mrd-cp-line"><span>Bono cupón (' + esc(state.couponApplied.coupon.code) + ')</span><b style="color:#15803d">+' + state.couponApplied.extraDays + ' días extra</b></div>' : ''}
            <div class="mrd-cp-line"><span>Total en USD</span><b>$${state.couponApplied ? state.couponApplied.finalUsd : plan.price} USD / mes</b></div>
            <div class="mrd-cp-line"><span>Total en Pesos (RD$)</span><b style="color:#d9770f;font-size:16px">RD$ ${esc(state.couponApplied ? Number(state.couponApplied.finalDop).toLocaleString('es-DO') : dopStr)}</b></div>
            <div style="font-size:11px;color:#7a6456;text-align:right;margin-top:2px">Tasa: RD$ ${esc(fmtRate(rate))} / USD</div>
          </div>

          <div style="margin:0 0 12px;padding:10px;border-radius:12px;border:1px solid #f1dfd3;background:#fffbf7">
            <label for="mrd-coupon-input" style="display:block;font-size:12.5px;font-weight:800;margin-bottom:6px">🎟️ Código de cupón (opcional)</label>
            <div style="display:flex;gap:6px">
              <input type="text" id="mrd-coupon-input" placeholder="Ej: PROMO20" maxlength="32" value="${esc(state.couponInput || '')}" style="flex:1;padding:8px 10px;border-radius:10px;border:1px solid #e6cdb9;text-transform:uppercase">
              <button type="button" id="mrd-coupon-apply" class="btn ghost sm" ${state.couponChecking ? 'disabled' : ''}>${state.couponChecking ? 'Validando…' : 'Aplicar'}</button>
              ${state.couponApplied ? '<button type="button" id="mrd-coupon-clear" class="btn ghost sm">Quitar</button>' : ''}
            </div>
            ${state.couponMsg ? '<div class="mrd-msg ' + (state.couponMsgOk ? 'ok' : 'err') + '" style="margin-top:6px">' + esc(state.couponMsg) + '</div>' : ''}
          </div>

          <div style="font-size:13px;font-weight:800;margin:0 0 6px">1. Elige el banco para transferir:</div>
          <div class="mrd-bank-grid">
            <button type="button" class="mrd-bank-btn ${state.bankId === 'bhd' ? 'sel' : ''}" data-bank="bhd">
              <b>🏦 ${esc(liveBanks.bhd.name)}</b>
              <span>${esc(liveBanks.bhd.accountType)}</span>
            </button>
            <button type="button" class="mrd-bank-btn ${state.bankId === 'banreservas' ? 'sel' : ''}" data-bank="banreservas">
              <b>🏦 ${esc(liveBanks.banreservas.name)}</b>
              <span>${esc(liveBanks.banreservas.accountType)}</span>
            </button>
          </div>

          ${bankDetailsHtml}
          ${uploadSectionHtml}
        `;

        card.querySelector('#mrd-checkout-back').addEventListener('click', () => {
          state.step = 'plans';
          state.errorMsg = '';
          state.couponApplied = null;
          state.couponMsg = '';
          render();
        });
        const cpnInp = card.querySelector('#mrd-coupon-input');
        if (cpnInp) {
          cpnInp.addEventListener('input', () => { state.couponInput = cpnInp.value; });
        }
        const cpnApply = card.querySelector('#mrd-coupon-apply');
        if (cpnApply) {
          cpnApply.addEventListener('click', async () => {
            const code = String((cpnInp && cpnInp.value) || state.couponInput || '').trim().toUpperCase();
            state.couponInput = code;
            if (!code) { state.couponMsg = 'Ingresa un código de cupón.'; state.couponMsgOk = false; render(); return; }
            if (!state.clientStatus.at) { state.couponMsg = 'Inicia sesión para validar tu cupón.'; state.couponMsgOk = false; render(); return; }
            state.couponChecking = true;
            state.couponMsg = '';
            render();
            try {
              const res = await validateClientCoupon(state.clientStatus.at, code, state.planId);
              state.couponApplied = res;
              state.couponMsgOk = true;
              state.couponMsg = res.extraDays > 0
                ? ('✅ Cupón ' + res.coupon.code + ' aplicado: +' + res.extraDays + ' días extra al aprobar.')
                : ('✅ Cupón ' + res.coupon.code + ' aplicado: -$' + res.discountUsd + ' USD (RD$ ' + Number(res.finalDop).toLocaleString('es-DO') + ').');
            } catch (err) {
              state.couponApplied = null;
              state.couponMsgOk = false;
              state.couponMsg = err.message || 'Cupón inválido.';
            } finally {
              state.couponChecking = false;
              render();
            }
          });
        }
        const cpnClear = card.querySelector('#mrd-coupon-clear');
        if (cpnClear) {
          cpnClear.addEventListener('click', () => {
            state.couponApplied = null;
            state.couponInput = '';
            state.couponMsg = '';
            render();
          });
        }
        card.querySelectorAll('[data-bank]').forEach((b) => {
          b.addEventListener('click', () => {
            state.bankId = b.getAttribute('data-bank');
            state.errorMsg = '';
            render();
          });
        });
        card.querySelectorAll('[data-copy]').forEach((b) => {
          b.addEventListener('click', () => copyTextWithFeedback(b.getAttribute('data-copy'), b));
        });

        const fileInp = card.querySelector('#mrd-pay-file');
        if (fileInp) {
          fileInp.addEventListener('change', async (ev) => {
            const file = ev.target.files && ev.target.files[0];
            if (!file) return;
            state.errorMsg = '';
            state.ocrRunning = true;
            state.ocrStatus = '';
            state.confirmationNumber = '';
            try {
              const origBuf = await file.arrayBuffer();
              state.clientReceiptHash = await sha256BufferHex(origBuf);
              state.receiptDataUrl = await compressReceiptFile(file);
              render();
              const ocrRes = await runReceiptOcr(state.receiptDataUrl, state.clientStatus.at);
              state.ocrRunning = false;
              state.ocrStatus = ocrRes.ocrStatus;
              state.confirmationNumber = ocrRes.confirmationNumber;
              render();
            } catch (err) {
              state.ocrRunning = false;
              state.errorMsg = err.message || 'No se pudo procesar la imagen.';
              render();
            }
          });
        }

        const subBtn = card.querySelector('#mrd-pay-submit');
        if (subBtn) {
          subBtn.addEventListener('click', async () => {
            if (!canSubmit) return;
            state.submitting = true;
            state.errorMsg = '';
            render();
            try {
              const res = await fetch(getWorkerBase() + '/mrd/payment/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  at: state.clientStatus.at,
                  username: (state.clientStatus.data && state.clientStatus.data.username) || '',
                  plan: state.planId,
                  bank: state.bankId,
                  receiptImage: state.receiptDataUrl,
                  confirmationNumber: state.confirmationNumber,
                  ocrStatus: state.ocrStatus || 'manual_review',
                  clientReceiptHash: state.clientReceiptHash,
                  ...(state.couponApplied && state.couponApplied.coupon ? { couponCode: state.couponApplied.coupon.code } : {}),
                }),
              });
              const data = await res.json().catch(() => ({ ok: false, message: 'Respuesta inválida del servidor.' }));
              if (!res.ok || !data.ok) {
                throw new Error(data.message || data.error || ('Error HTTP ' + res.status));
              }
              state.submitting = false;
              state.submittedPayment = data.payment;
              state.myPayments = [data.payment, ...state.myPayments];
              state.step = 'submitted';
              render();
            } catch (err) {
              state.submitting = false;
              state.errorMsg = err.message || 'No se pudo enviar el pago.';
              render();
            }
          });
        }
        return;
      }

      // Step 0a-2: Subpestaña «🖥️ Mis Perfiles»
      if (state.step === 'profiles') {
        card.innerHTML = mrdClientProfilesHtml(state);
        wireClientSubtabs(card);

        const refBtn = card.querySelector('#mrd-tel-refresh');
        if (refBtn) refBtn.addEventListener('click', () => loadTelemetryData(true));

        const searchEl = card.querySelector('#mrd-tel-search');
        if (searchEl) searchEl.addEventListener('input', () => {
          const pos = searchEl.selectionStart;
          state.telSearch = searchEl.value || '';
          render();
          const nextEl = card.querySelector('#mrd-tel-search');
          if (nextEl) {
            nextEl.focus();
            try { if (pos != null) nextEl.setSelectionRange(pos, pos); } catch {}
          }
        });

        card.querySelectorAll('[data-cli-tel-f]').forEach((b) => {
          b.addEventListener('click', () => {
            state.telFilter = b.getAttribute('data-cli-tel-f') || 'all';
            render();
          });
        });
        return;
      }

      // Step 0b: Subpestaña «👥 Mi Equipo»
      if (state.step === 'team') {
        card.innerHTML = mrdClientTeamHtml(state);
        wireClientSubtabs(card);

        const refreshBtn = card.querySelector('#mrd-team-refresh');
        if (refreshBtn) refreshBtn.addEventListener('click', () => loadTeamData(true));

        const roleSel = card.querySelector('#mrd-ti-role');
        const ckCookies = card.querySelector('#mrd-ti-cookies');
        const ckDel = card.querySelector('#mrd-ti-del');
        if (roleSel && ckCookies && ckDel) {
          roleSel.addEventListener('change', () => {
            const isOp = roleSel.value === 'operator';
            ckCookies.disabled = isOp;
            ckDel.disabled = isOp;
            if (isOp) { ckCookies.checked = false; ckDel.checked = false; }
          });
        }

        const invForm = card.querySelector('#mrd-team-invite-form');
        if (invForm) {
          invForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const ident = String(card.querySelector('#mrd-ti-ident').value || '').trim();
            if (!ident) return;
            const isEmail = ident.includes('@');
            const role = card.querySelector('#mrd-ti-role').value;
            try {
              const res = await callTeamsApi(state.clientStatus.at, 'invite', {
                email: isEmail ? ident : '',
                uid: isEmail ? '' : ident,
                name: String(card.querySelector('#mrd-ti-name').value || '').trim(),
                role,
                permissions: {
                  canStart: Boolean(card.querySelector('#mrd-ti-start').checked),
                  canEdit: Boolean(card.querySelector('#mrd-ti-edit').checked),
                  canExportCookies: role === 'admin' && Boolean(card.querySelector('#mrd-ti-cookies').checked),
                  canDelete: role === 'admin' && Boolean(card.querySelector('#mrd-ti-del').checked),
                  allowedProfileIds: String(card.querySelector('#mrd-ti-profiles').value || ''),
                  allowedFolders: String(card.querySelector('#mrd-ti-folders').value || ''),
                },
              });
              if (state.teamData) state.teamData.team = res.team;
              state.teamMsgOk = true;
              state.teamMsg = 'Subcuenta agregada al equipo.';
              render();
            } catch (err) {
              state.teamMsgOk = false;
              state.teamMsg = 'Error: ' + err.message;
              render();
            }
          });
        }

        card.querySelectorAll('.mrd-team-edit-btn').forEach((btn) => {
          btn.addEventListener('click', () => {
            const mid = btn.getAttribute('data-mid');
            state.editingMemberId = state.editingMemberId === mid ? '' : mid;
            render();
          });
        });

        card.querySelectorAll('[data-mrd-edit-form]').forEach((ef) => {
          const rSel = ef.querySelector('[data-ef="role"]');
          const cCk = ef.querySelector('[data-ef="canExportCookies"]');
          const cDl = ef.querySelector('[data-ef="canDelete"]');
          if (rSel && cCk && cDl) {
            rSel.addEventListener('change', () => {
              const isOp = rSel.value === 'operator';
              cCk.disabled = isOp;
              cDl.disabled = isOp;
              if (isOp) { cCk.checked = false; cDl.checked = false; }
            });
          }
        });

        card.querySelectorAll('.mrd-team-edit-cancel').forEach((btn) => {
          btn.addEventListener('click', () => { state.editingMemberId = ''; render(); });
        });

        card.querySelectorAll('.mrd-team-edit-save').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const mid = btn.getAttribute('data-mid');
            const ef = card.querySelector('[data-mrd-edit-form="' + mid + '"]');
            if (!ef) return;
            const role = ef.querySelector('[data-ef="role"]').value;
            try {
              const res = await callTeamsApi(state.clientStatus.at, 'member/update', {
                memberId: mid,
                role,
                permissions: {
                  canStart: Boolean(ef.querySelector('[data-ef="canStart"]').checked),
                  canEdit: Boolean(ef.querySelector('[data-ef="canEdit"]').checked),
                  canExportCookies: role === 'admin' && Boolean(ef.querySelector('[data-ef="canExportCookies"]').checked),
                  canDelete: role === 'admin' && Boolean(ef.querySelector('[data-ef="canDelete"]').checked),
                  allowedProfileIds: String(ef.querySelector('[data-ef="allowedProfileIds"]').value || ''),
                  allowedFolders: String(ef.querySelector('[data-ef="allowedFolders"]').value || ''),
                },
              });
              if (state.teamData) state.teamData.team = res.team;
              state.editingMemberId = '';
              state.teamMsgOk = true;
              state.teamMsg = 'Rol y permisos actualizados.';
              render();
            } catch (err) {
              state.teamMsgOk = false;
              state.teamMsg = 'Error: ' + err.message;
              render();
            }
          });
        });

        card.querySelectorAll('.mrd-team-remove-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const mid = btn.getAttribute('data-mid');
            const mname = btn.getAttribute('data-mname') || 'esta subcuenta';
            const ok = await mrdConfirmDialog({
              title: 'Revocar acceso',
              message: '¿Quitar a ' + mname + ' del equipo al instante?',
              confirmText: 'Sí, revocar',
              danger: true,
            });
            if (!ok) return;
            try {
              const res = await callTeamsApi(state.clientStatus.at, 'member/remove', { memberId: mid });
              if (state.teamData) state.teamData.team = res.team;
              state.teamMsgOk = true;
              state.teamMsg = 'Acceso revocado al instante.';
              render();
            } catch (err) {
              state.teamMsgOk = false;
              state.teamMsg = 'Error: ' + err.message;
              render();
            }
          });
        });

        const shareForm = card.querySelector('#mrd-team-share-form');
        if (shareForm) {
          shareForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const allChk = card.querySelector('#mrd-ts-all');
            const selectedMems = Array.from(card.querySelectorAll('.mrd-ts-mem:checked')).map((x) => x.value);
            try {
              const res = await callTeamsApi(state.clientStatus.at, 'share', {
                profileIds: String(card.querySelector('#mrd-ts-profiles').value || ''),
                folders: String(card.querySelector('#mrd-ts-folders').value || ''),
                all: Boolean(allChk && allChk.checked),
                memberIds: selectedMems,
                note: String(card.querySelector('#mrd-ts-note').value || '').trim(),
              });
              if (state.teamData) state.teamData.team = res.team;
              state.teamMsgOk = true;
              state.teamMsg = 'Perfiles/carpetas compartidos con el equipo.';
              render();
            } catch (err) {
              state.teamMsgOk = false;
              state.teamMsg = 'Error: ' + err.message;
              render();
            }
          });
        }

        const trfForm = card.querySelector('#mrd-team-transfer-form');
        if (trfForm) {
          trfForm.addEventListener('submit', async (ev) => {
            ev.preventDefault();
            const profileId = String(card.querySelector('#mrd-tt-profile').value || '').trim();
            const target = String(card.querySelector('#mrd-tt-target').value || '').trim();
            if (!profileId || !target) return;
            const isEmail = target.includes('@');
            try {
              const res = await callTeamsApi(state.clientStatus.at, 'transfer', {
                profileId,
                targetEmail: isEmail ? target : '',
                targetUid: isEmail ? '' : target,
                note: String(card.querySelector('#mrd-tt-note').value || '').trim(),
              });
              if (state.teamData) state.teamData.team = res.team;
              state.teamMsgOk = true;
              state.teamMsg = 'Perfil transferido y registrado en auditoría.';
              render();
            } catch (err) {
              state.teamMsgOk = false;
              state.teamMsg = 'Error: ' + err.message;
              render();
            }
          });
        }
        return;
      }

      // Step 0: Inicio «🌐 Navegadores» para clientes / rentadores
      if (state.step === 'home') {
        card.innerHTML = mrdClientHomeHtml(state);
        wireClientSubtabs(card);
        const goPlans = card.querySelector('#mrd-home-renew');
        if (goPlans) {
          goPlans.addEventListener('click', () => {
            state.step = 'plans';
            state.errorMsg = '';
            render();
          });
        }
        const retryDl = card.querySelector('#mrd-home-dl-retry');
        if (retryDl) {
          retryDl.addEventListener('click', async () => {
            state.browserReleaseLoaded = false;
            render();
            state.browserRelease = await fetchBrowserLatest();
            state.browserReleaseLoaded = true;
            render();
          });
        }
        const reqDevBtn = card.querySelector('#mrd-client-req-dev-release');
        if (reqDevBtn) {
          reqDevBtn.addEventListener('click', async () => {
            const reason = typeof window !== 'undefined' ? window.prompt('Motivo de la solicitud de liberación de PCs (opcional, ej: cambié de computadora):', '') : '';
            if (reason === null) return;
            try {
              reqDevBtn.disabled = true;
              reqDevBtn.textContent = 'Enviando solicitud...';
              const res = await requestClientDeviceRelease(state.clientStatus.at, reason);
              if (state.clientStatus.data) state.clientStatus.data.deviceResetRequest = res.request;
              state.devReqOk = true;
              state.devReqMsg = 'Solicitud enviada al administrador.';
              render();
            } catch (err) {
              state.devReqOk = false;
              state.devReqMsg = 'Error: ' + err.message;
              render();
            }
          });
        }
        card.querySelectorAll('.mrd-client-print-receipt').forEach((btn) => {
          btn.addEventListener('click', () => {
            const pid = btn.getAttribute('data-receipt-pay-id');
            const pm = (state.myPayments || []).find((x) => x && x.id === pid);
            if (pm) openClientPaymentReceiptModal(pm, state.clientStatus.data && state.clientStatus.data.username);
          });
        });
        return;
      }

      // Step 1: Plans selection
      const plansHtml = ['basico', 'pro', 'premium'].map((id) => {
        const p = PLANS[id];
        const dopStr = fmtDop(p.price, rate);
        return '<div class="mrd-cp-plan' + (state.planId === id ? ' sel' : '') + '" data-mrd-plan="' + id + '" role="button" tabindex="0">'
          + (id === 'pro' ? '<span class="mrd-cp-badge">Más popular</span>' : '')
          + '<h3>Plan ' + esc(p.name) + '</h3>'
          + '<div class="mrd-cp-n">' + p.max + ' navegadores</div>'
          + '<div class="mrd-cp-price">$' + p.price + ' USD <small>/mes</small></div>'
          + '<div class="mrd-cp-dop">≈ RD$ ' + esc(dopStr) + '</div>'
          + '</div>';
      }).join('');

      const selPlan = PLANS[state.planId];
      const ctaLabel = selPlan
        ? ('Confirmar Plan ' + selPlan.name + ' ($' + selPlan.price + ' USD · RD$ ' + fmtDop(selPlan.price, rate) + ') →')
        : 'Selecciona un plan para continuar';

      card.innerHTML = `
        <div class="mrd-cp-head">
          <button type="button" class="mrd-cp-back" id="mrd-plans-back">← Navegadores</button>
          <button type="button" class="mrd-cp-x" data-mrd-cp-close="1" aria-label="Cerrar">✕</button>
        </div>
        <h2 style="margin:6px 0 4px;font-size:19px">🌐 Planes MacroRD Browser</h2>
        <p class="mrd-cp-sub">Elige cuántos navegadores necesitas. Todos los planes incluyen el bot de MacroRD en cada perfil.</p>
        <div class="mrd-cp-status-box">${mrdClientStatusHtml(state.clientStatus, state.myPayments)}</div>
        <div class="mrd-cp-plans">${plansHtml}</div>
        <button type="button" class="mrd-cp-cta" id="mrd-confirm-plan-btn" ${selPlan ? '' : 'disabled'}>${esc(ctaLabel)}</button>
        <button type="button" class="mrd-cp-close" data-mrd-cp-close="1">Cerrar / Ver mis Bots</button>
      `;

      const plansBack = card.querySelector('#mrd-plans-back');
      if (plansBack) plansBack.addEventListener('click', () => { state.step = 'home'; render(); });
      card.querySelectorAll('[data-mrd-plan]').forEach((pc) => {
        pc.addEventListener('click', () => {
          state.planId = pc.getAttribute('data-mrd-plan');
          mrdClientSelectedPlan = state.planId;
          render();
        });
      });
      const confirmBtn = card.querySelector('#mrd-confirm-plan-btn');
      if (confirmBtn) {
        confirmBtn.addEventListener('click', () => {
          if (!PLANS[state.planId]) return;
          state.step = 'checkout';
          state.errorMsg = '';
          render();
        });
      }
    }

    modal.addEventListener('click', (e) => {
      if (e.target === modal || (e.target.closest && e.target.closest('[data-mrd-cp-close]'))) {
        mrdCloseClientPlanModal();
      }
    });

    render();

    // Load live payment config, client status, and client payment history in parallel
    Promise.all([
      fetchPaymentConfig(),
      mrdFetchClientStatus(),
      fetchBrowserLatest(),
      fetchAnnouncement(),
    ]).then(async ([payCfg, st, rel, ann]) => {
      state.browserRelease = rel;
      state.browserReleaseLoaded = true;
      state.announcement = ann;
      if (!modal.isConnected) return;
      state.payCfg = payCfg;
      state.clientStatus = st;
      if (st.data && Number(st.data.usdToDopRate) > 0) state.payCfg.usdToDopRate = Number(st.data.usdToDopRate);
      if (st.data && st.data.confirmTimeText) state.payCfg.confirmTimeText = String(st.data.confirmTimeText);
      if (st.at) {
        state.myPayments = await fetchMyPayments(st.at);
      }
      render();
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
    injectStylesOnce();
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

      const tbNavBtn = t.closest('#tabbar button[data-mrd-tab="nav"]');
      if (tbNavBtn) {
        e.preventDefault();
        e.stopPropagation();
        if (tbNavBtn.getAttribute('data-mrd-mode') === 'client' || !mrdAdminVisible()) {
          mrdOpenClientPlanModal('');
        } else {
          mrdOpenNavTab(null);
        }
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
      if (e.key === 'Escape') {
        for (const id of ['mrd-receipt-lightbox', 'mrd-client-receipt-modal', 'mrd-admin-lic-modal', 'mrd-admin-detail-modal']) {
          const el = document.getElementById(id);
          if (el) { el.remove(); return; }
        }
        if (document.getElementById('mrd-client-plan-modal')) mrdCloseClientPlanModal();
      }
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
    const boot = () => { wireDomTab(); mrdWireExtras(); try { mrdTsWatchGate(); } catch (e) {} };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }

  const api = {
    PLANS,
    PAYMENT_BANKS,
    callMrdAdmin,
    syncBillApplyToBrowser,
    mountNavegadoresTab,
    extractConfirmationFromText,
    openClientPlanModal: mrdOpenClientPlanModal,
    csvEscapeCell,
    buildCsvString,
    mrdCsvCell,
    mrdSafeInstallerUrl,
    renderAnnouncementBannerHtml,
  };


  // ===== APL-29: Turnstile — reintento automático + botón "Reintentar verificación" =====
  // No invasivo: no toca app.js. Envuelve window.turnstile.render para enterarse de los callbacks
  // (éxito / error / expirado / timeout) de los widgets de #gate-ts (puerta) y #lg-ts (login).
  // Si el widget falla o se queda sin verificar (p. ej. microcorte de proxy), reintenta solo con
  // turnstile.reset() hasta 3 veces (a los 3 s, 6 s y 10 s) y muestra un botón para reintentar a mano.
  const MRD_TS_AUTO_DELAYS = [3000, 6000, 10000];
  const MRD_TS_STUCK_MS = 8000;
  const MRD_TS_SLOTS = [
    { box: 'gate-ts', gate: 'gate' },
    { box: 'lg-ts', gate: null },
  ];
  const mrdTsState = new Map(); // boxId -> state

  function mrdTsVisible(el) {
    if (!el || !el.isConnected) return false;
    for (let n = el; n; n = n.parentElement) {
      if (n.hidden) return false;
      if (n.nodeType === 1) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      }
    }
    return true;
  }

  function mrdTsSlotFor(container) {
    let el = container;
    if (typeof container === 'string') {
      // app.js pasa el id sin '#' (p. ej. 'gate-ts'); aceptar id, '#id' o selector.
      el = document.getElementById(container.replace(/^#/, ''));
      if (!el) { try { el = document.querySelector(container); } catch (e) { el = null; } }
    }
    if (!el || el.nodeType !== 1) return null;
    for (const s of MRD_TS_SLOTS) {
      const box = document.getElementById(s.box);
      if (box && (el === box || box.contains(el))) return s;
    }
    return null;
  }

  function mrdTsGet(slot) {
    let st = mrdTsState.get(slot.box);
    if (!st) {
      st = { slot, widgetId: null, active: false, verified: false, failed: false, auto: 0, startedAt: 0,
        tAuto: null, tStuck: null, tWatch: null, btn: null, wrap: null, note: null };
      mrdTsState.set(slot.box, st);
    }
    return st;
  }

  function mrdTsClearTimers(st) {
    for (const k of ['tAuto', 'tStuck', 'tWatch']) {
      if (st[k]) { clearTimeout(st[k]); clearInterval(st[k]); st[k] = null; }
    }
  }

  function mrdTsEnsureButton(st) {
    const box = document.getElementById(st.slot.box);
    if (!box || !box.parentNode) return null;
    if (st.wrap && st.wrap.isConnected) return st.btn;
    const wrap = document.createElement('div');
    wrap.className = 'mrd-ts-retry';
    wrap.setAttribute('data-mrd-ts-for', st.slot.box);
    wrap.hidden = true;
    wrap.style.cssText = 'display:none;justify-content:center;margin:2px 0 8px';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ghost mrd-ts-retry-btn';
    btn.textContent = 'Reintentar verificación';
    btn.style.cssText = 'padding:8px 14px;border-radius:12px;font-weight:700;cursor:pointer';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      mrdTsManualRetry(st);
    });
    wrap.appendChild(btn);
    box.parentNode.insertBefore(wrap, box.nextSibling);
    st.wrap = wrap;
    st.btn = btn;
    return btn;
  }

  function mrdTsShowButton(st, show) {
    const btn = mrdTsEnsureButton(st);
    if (!btn || !st.wrap) return;
    const wantHidden = !show;
    if (st.wrap.hidden !== wantHidden) {
      st.wrap.hidden = wantHidden;
      st.wrap.style.display = wantHidden ? 'none' : 'flex';
    }
  }

  function mrdTsResetWidget(st) {
    const ts = window.turnstile;
    const box = document.getElementById(st.slot.box);
    try {
      if (ts && typeof ts.reset === 'function' && st.widgetId != null) {
        ts.reset(st.widgetId);
        return true;
      }
      if (ts && typeof ts.reset === 'function' && box && box.querySelector('iframe')) {
        ts.reset();
        return true;
      }
    } catch (e) {}
    // Respaldo: el script de Turnstile no cargó (app.js muestra el error dentro de la caja) o no hay widget.
    // Recargamos la página solo si el usuario lo pide a mano; aquí reintentamos cargar el script y
    // dejamos que app.js vuelva a renderizar en su siguiente ciclo (la puerta reintenta cada 1.5 s tras fallar).
    try {
      if (!ts) {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=mrTsReady';
        s.async = true;
        s.defer = true;
        document.head.appendChild(s);
      }
    } catch (e) {}
    return false;
  }

  function mrdTsStop(st) {
    st.active = false;
    mrdTsClearTimers(st);
    mrdTsShowButton(st, false);
  }

  function mrdTsScheduleAuto(st, delayIdx) {
    if (st.tAuto) { clearTimeout(st.tAuto); st.tAuto = null; }
    if (st.auto >= MRD_TS_AUTO_DELAYS.length) return;
    const delay = MRD_TS_AUTO_DELAYS[Math.max(delayIdx, st.auto)];
    st.tAuto = setTimeout(() => {
      st.tAuto = null;
      if (!st.active || st.verified) return;
      const box = document.getElementById(st.slot.box);
      if (!mrdTsVisible(box)) { mrdTsStop(st); return; }
      if (mrdTsHasToken(box)) { mrdTsVerified(st); return; }
      if (st.interactive && !st.failed) {
        // El usuario está resolviendo un reto interactivo: no reiniciar el widget; volver a mirar luego.
        st.tAuto = setTimeout(() => { st.tAuto = null; mrdTsScheduleAuto(st, st.auto); }, 5000);
        return;
      }
      st.auto++;
      mrdTsResetWidget(st);
      mrdTsShowButton(st, true);
      mrdTsScheduleAuto(st, st.auto);
    }, delay);
  }

  function mrdTsHasToken(box) {
    try {
      const inp = box && box.querySelector('input[name="cf-turnstile-response"]');
      return Boolean(inp && inp.value);
    } catch (e) { return false; }
  }

  function mrdTsVerified(st) {
    st.verified = true;
    st.failed = false;
    mrdTsClearTimers(st);
    mrdTsShowButton(st, false);
  }

  function mrdTsBegin(st) {
    const box = document.getElementById(st.slot.box);
    st.active = true;
    st.verified = false;
    st.failed = false;
    st.auto = 0;
    st.startedAt = Date.now();
    mrdTsClearTimers(st);
    mrdTsShowButton(st, false);
    // Vigilancia: si la puerta/login se oculta, limpiar todo.
    st.tWatch = setInterval(() => {
      const b = document.getElementById(st.slot.box);
      if (!st.active) { mrdTsClearTimers(st); return; }
      if (!mrdTsVisible(b)) mrdTsStop(st);
      else if (!st.verified && mrdTsHasToken(b)) mrdTsVerified(st);
    }, 1000);
    // Atascado sin verificar > 8 s: mostrar botón y programar reintentos automáticos si aún no hay.
    st.tStuck = setTimeout(() => {
      st.tStuck = null;
      if (!st.active || st.verified) return;
      const b = document.getElementById(st.slot.box);
      if (!mrdTsVisible(b)) { mrdTsStop(st); return; }
      if (mrdTsHasToken(b)) { mrdTsVerified(st); return; }
      mrdTsShowButton(st, true);
      if (!st.tAuto && st.auto < MRD_TS_AUTO_DELAYS.length) mrdTsScheduleAuto(st, st.auto);
    }, MRD_TS_STUCK_MS);
    void box;
  }

  function mrdTsOnError(st) {
    if (st.verified && !st.active) return;
    if (!st.active) mrdTsBegin(st);
    st.failed = true;
    st.verified = false;
    mrdTsShowButton(st, true);
    if (!st.tAuto && st.auto < MRD_TS_AUTO_DELAYS.length) mrdTsScheduleAuto(st, st.auto);
  }

  function mrdTsManualRetry(st) {
    const box = document.getElementById(st.slot.box);
    st.verified = false;
    st.failed = false;
    st.auto = 0; // el reintento manual vuelve a dar hasta 3 reintentos automáticos
    if (!st.active) mrdTsBegin(st);
    if (st.btn) { st.btn.disabled = true; setTimeout(() => { if (st.btn) st.btn.disabled = false; }, 1200); }
    const ok = mrdTsResetWidget(st);
    if (!ok && box && !window.turnstile) {
      // sin API de Turnstile: respaldo final para el usuario = recargar la página
      try { location.reload(); } catch (e) {}
      return;
    }
    if (st.tAuto) { clearTimeout(st.tAuto); st.tAuto = null; }
    mrdTsScheduleAuto(st, 0);
  }

  function mrdTsWrapApi(ts) {
    if (!ts || typeof ts !== 'object' || ts.__mrdTsWrapped || typeof ts.render !== 'function') return ts;
    const origRender = ts.render;
    try {
      ts.render = function (container, params) {
        const slot = mrdTsSlotFor(container);
        let p = params;
        if (slot && params && typeof params === 'object') {
          const st = mrdTsGet(slot);
          p = Object.assign({}, params);
          const chain = (name, fn) => {
            const orig = params[name];
            p[name] = function () {
              try { fn(st); } catch (e) {}
              if (typeof orig === 'function') return orig.apply(this, arguments);
            };
          };
          chain('callback', (s) => { if (!s.active) s.active = true; mrdTsVerified(s); });
          chain('error-callback', (s) => mrdTsOnError(s));
          chain('timeout-callback', (s) => mrdTsOnError(s));
          chain('expired-callback', (s) => { s.verified = false; if (!s.active) mrdTsBegin(s); });
        }
        const id = origRender.call(this, container, p);
        if (slot) {
          const st = mrdTsGet(slot);
          st.widgetId = id;
          mrdTsBegin(st);
        }
        return id;
      };
      Object.defineProperty(ts, '__mrdTsWrapped', { value: true, enumerable: false });
    } catch (e) {}
    return ts;
  }

  function mrdTsInstallHook() {
    if (typeof window === 'undefined' || window.__mrdTsHookInstalled) return;
    window.__mrdTsHookInstalled = true;
    // MB-9: 100% no invasivo. NUNCA se define ni se escribe la propiedad 'turnstile' en window
    // (nada de Object.defineProperty(window, 'turnstile', ...)): si existiera antes de que cargue
    // api.js, Cloudflare detecta 'turnstile' in window, aborta ("Turnstile already has been loaded")
    // y deja window.turnstile === undefined. Solo observamos y envolvemos render cuando la API real existe.
    const MRD_TS_POLL_MS = 30;
    const MRD_TS_POLL_MAX_MS = 15000;
    let iv = null;
    let tStop = null;
    const cleanup = () => {
      if (iv) { clearInterval(iv); iv = null; }
      if (tStop) { clearTimeout(tStop); tStop = null; }
    };
    const tryWrap = () => {
      try {
        // Lectura pura: 'in' no crea la propiedad.
        if (!('turnstile' in window)) return false;
        const ts = window.turnstile;
        if (!ts || (typeof ts !== 'object' && typeof ts !== 'function') || typeof ts.render !== 'function') return false;
        mrdTsWrapApi(ts);
        if (ts.__mrdTsWrapped) { cleanup(); return true; }
      } catch (e) {}
      return false;
    };
    if (tryWrap()) return;
    iv = setInterval(tryWrap, MRD_TS_POLL_MS);
    tStop = setTimeout(cleanup, MRD_TS_POLL_MAX_MS);
    // En cuanto termina de cargar el <script> de Turnstile, envolver de inmediato (antes del siguiente render).
    try {
      document.addEventListener('load', (ev) => {
        const t = ev && ev.target;
        if (t && t.tagName === 'SCRIPT' && /challenges\.cloudflare\.com\/turnstile\//.test(String(t.src || ''))) tryWrap();
      }, true);
    } catch (e) {}
    try {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryWrap, { once: true });
      window.addEventListener('load', tryWrap, { once: true });
    } catch (e) {}
  }

  function mrdTsWatchGate() {
    // Si la puerta ya está visible pero el widget se renderizó antes de instalar el hook, arrancar vigilancia.
    for (const slot of MRD_TS_SLOTS) {
      const box = document.getElementById(slot.box);
      if (!box) continue;
      const st = mrdTsGet(slot);
      if (!st.active && mrdTsVisible(box) && (box.querySelector('iframe') || box.children.length)) mrdTsBegin(st);
    }
    const gate = document.getElementById('gate');
    if (gate && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => {
        const st = mrdTsState.get('gate-ts');
        if (gate.hidden && st && st.active) mrdTsStop(st);
      }).observe(gate, { attributes: true, attributeFilter: ['hidden'] });
    }
    const lg = document.getElementById('v-login');
    if (lg && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => {
        const st = mrdTsState.get('lg-ts');
        if (lg.hidden && st && st.active) mrdTsStop(st);
      }).observe(lg, { attributes: true, attributeFilter: ['hidden'] });
    }
  }

  mrdTsInstallHook();

  // Respaldo independiente del hook: el widget de Turnstile se comunica con la página por postMessage
  // (source 'cloudflare-challenge'). Así detectamos fallo/éxito aunque el widget se haya renderizado
  // antes de que mrd-nav.js pudiera envolver turnstile.render (microtareas entre <script>).
  function mrdTsSlotByWidgetId(wid) {
    if (!wid) return null;
    const safe = String(wid).replace(/[^\w-]/g, '');
    if (!safe) return null;
    for (const slot of MRD_TS_SLOTS) {
      const box = document.getElementById(slot.box);
      if (box && box.querySelector('[id^="cf-chl-widget-' + safe + '"]')) return slot;
    }
    return null;
  }

  function mrdTsInstallMessageWatch() {
    if (typeof window === 'undefined' || window.__mrdTsMsgWatch) return;
    window.__mrdTsMsgWatch = true;
    window.addEventListener('message', (ev) => {
      try {
        if (!/(^|\.)challenges\.cloudflare\.com$/.test(new URL(ev.origin).hostname)) return;
        const d = ev.data;
        if (!d || typeof d !== 'object' || d.source !== 'cloudflare-challenge') return;
        const event = String(d.event || '');
        let slot = mrdTsSlotByWidgetId(d.widgetId);
        if (!slot) slot = MRD_TS_SLOTS.find((s) => mrdTsVisible(document.getElementById(s.box))) || null;
        if (!slot) return;
        const st = mrdTsGet(slot);
        if (d.widgetId && st.widgetId == null) st.widgetId = d.widgetId;
        if (event === 'init') {
          if (!st.active || st.verified) mrdTsBegin(st);
          return;
        }
        if (event === 'complete' || event === 'success') { mrdTsVerified(st); return; }
        if (event === 'interactiveBegin') { st.interactive = true; return; }
        if (event === 'interactiveEnd') { st.interactive = false; return; }
        if (event === 'fail' || event === 'error' || event === 'failure' || event === 'reject' || event === 'timeout') {
          mrdTsOnError(st);
          return;
        }
        if (event === 'expired' || event === 'expire') {
          st.verified = false;
          if (!st.active) mrdTsBegin(st);
        }
      } catch (e) {}
    });
  }
  mrdTsInstallMessageWatch();

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  } else if (globalScope) {
    globalScope.GhostDrNavegadoresTab = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
