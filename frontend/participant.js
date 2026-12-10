'use strict';

const $ = selector => document.querySelector(selector);
const app = $('#app');
const isDemo = location.pathname === '/truth-demo.html';
const apiPath = '/api/participant?' + (isDemo ? 'mode=demo&' : '');
const demoNotice = isDemo ? '<div class="panel" role="note" style="margin:0 0 12px;padding:8px;color:#8a2632;font-weight:700">DEMO SSO · DATA DUMMY</div>' : '';

const esc = value =>
  String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));

const art = (name, cls) => '<svg class="' + cls + '" aria-hidden="true"><use href="#' + name + '"/></svg>';

// Family names verified against the workbook tab names and every enrolled participant's No Helm.
const fosterFamilyNames = [
  'Meteor', 'Antares', 'Bulan', 'Matahari', 'Neptunus',
  'Komet', 'Uranus', 'Andromeda', 'Bimasakti', 'Merkurius',
  'Saturnus', 'Mars', 'Aries', 'Jupiter', 'Aurora',
  'Venus', 'Orion', 'Polaris', 'Bumi', 'Galaksi'
];

function familyName(value) {
  if (value == null || value === '') return '—';
  return fosterFamilyNames[Number(value) - 1] ?? (fosterFamilyNames.includes(value) ? value : '—');
}

function displayProfile(p) {
  return p ? { ...p, fosterFamily: familyName(p.fosterFamily) } : p;
}

const messages = {
  closed: 'Undian belum dibuka panitia.',
  account_used: 'Akun Truth ini sudah digunakan untuk membuka nomor serdik lain.',
  already_opened: 'Kartu nomor serdik ini sudah dibuka. Hubungi panitia jika perlu bantuan.',
  not_found: 'Nomor serdik tidak ditemukan.',
  pairing_invalid: 'Pasangan sedang diperiksa panitia.',
  invalid: 'Nomor serdik tidak valid.',
  serdik_missing: 'Nomor serdik tidak ditemukan pada akun P3MDI Truth ini. Hubungi panitia.',
  identity: 'Email akun Truth belum tersedia atau tidak valid. Hubungi panitia.',
  signin: 'Silakan masuk kembali.',
  flow_expired: 'Sesi login tidak ditemukan atau kedaluwarsa. Buka demo di tab yang sama dan coba login lagi.',
  token_error: 'Truth belum berhasil memvalidasi kode login (SSO-02). Hubungi panitia.',
  storage_error: 'Koneksi penyimpanan sesi belum berhasil (SSO-03). Hubungi panitia.',
  unavailable: 'Layanan belum tersedia.'
};

let userEmail = '';
let canRevealGlobal = false;
let openedNosis = '';
let target = '';
let person = null;
let currentRecipient = null;
let busy = false;
let toastTimer;
function information(message, transient = false) {
  const banner = $('#error');
  if (!banner) return;
  clearTimeout(toastTimer);
  banner.textContent = String(message || 'Terjadi kesalahan.');
  banner.hidden = false;
  if (transient) toastTimer = setTimeout(() => { banner.hidden = true; }, 6500);
}
function notify(message) { information(message, true); }
function showError(message) { information(message); }
function clearError() {
  clearTimeout(toastTimer);
  const banner = $('#error');
  if (banner) { banner.hidden = true; banner.textContent = ''; }
}

function confirmAction({ title, description, accept = 'Lanjutkan' }) {
  return new Promise(resolve => {
    const previous = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'ux-dialog';
    dialog.setAttribute('aria-labelledby', 'uxDialogTitle');
    dialog.innerHTML =
      '<form method="dialog">' +
      '<h2 id="uxDialogTitle">' + esc(title) + '</h2>' +
      '<p>' + esc(description) + '</p>' +
      '<div class="ux-dialog-actions">' +
      '<button class="btn secondary" type="button" id="uxCancel">Batal</button>' +
      '<button class="btn green" type="submit" id="uxAccept">' + esc(accept) + '</button>' +
      '</div></form>';
    document.body.append(dialog);
    let result = false;
    dialog.querySelector('#uxCancel').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = event => {
      event.preventDefault();
      result = true;
      dialog.close();
    };
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (previous?.isConnected && !previous.disabled) previous.focus();
      resolve(result);
    }, { once: true });
    dialog.showModal();
    dialog.querySelector('#uxCancel').focus();
  });
}

function retryStorageKey(nosis) {
  return (isDemo ? 'santaTruthDemoPendingReveal:' : 'santaTruthPendingReveal:') + nosis;
}

function retryKey(nosis, create = false) {
  if (!nosis) return null;
  const key = retryStorageKey(nosis);
  try {
    let value = sessionStorage.getItem(key);
    if (value && /^[a-f0-9]{64}$/.test(value)) return value;
    if (!create) return null;
    value = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(key, value);
    return value;
  } catch {
    if (!create) return null;
    return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  }
}

function clearRetry(nosis) {
  if (!nosis) return;
  try {
    sessionStorage.removeItem(retryStorageKey(nosis));
  } catch {}
}

function helpCard(nosis = '') {
  const message = 'Halo panitia Santa’s Secret, saya membutuhkan bantuan' +
    (nosis ? ' untuk nomor serdik ' + nosis : '') +
    '. Mohon bantu cek kendalanya.';
  return (
    '<div class="secret-help">' +
    '<span>Butuh bantuan atau lupa penerima kadomu?</span>' +
    '<a href="https://wa.me/6282152083489?text=' + encodeURIComponent(message) + '" target="_blank" rel="noopener noreferrer">' +
    '<b>Hani</b> · 0821 5208 3489</a></div>'
  );
}

function profile(raw) {
  const p = displayProfile(raw);
  return (
    '<div class="identity panel">' +
    '<div class="small">NOMOR SERDIK</div>' +
    '<div class="num">' + esc(p.nosis) + '</div>' +
    '<div class="name">' + esc(p.name) + '</div>' +
    [
      ['Asal Perusahaan', p.company],
      ['Grup', p.group],
      ['Elemen', p.element],
      ['Kelas', p.class],
      ['Keluarga Asuh', p.fosterFamily ?? '—']
    ].map(([k, v]) => '<div class="field"><span>' + k + '</span><b>' + esc(v) + '</b></div>').join('') +
    '</div>'
  );
}

function shell(step, theme, body) {
  clearError();
  app.innerHTML =
    '<article class="phone ' + theme + '">' +
    art('pine', 'branch') +
    art('pine', 'branch right') +
    '<div class="content">' + demoNotice + body + '</div>' +
    art('gift', 'bottomart') +
    '<div class="steps" aria-label="Tahap ' + step + ' dari 4">' +
    Array.from({ length: 4 }, (_, i) => '<i class="' + (i === step - 1 ? 'on' : '') + '"></i>').join('') +
    '</div></article>';
}

class ApiError extends Error {
  constructor(code, status, message) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function api(action, headers = {}, method = 'POST') {
  const response = await fetch(apiPath + 'action=' + encodeURIComponent(action), {
    method,
    headers,
    cache: 'no-store'
  });
  let data = {};
  try {
    data = await response.json();
  } catch {}
  if (response.status === 401) {
    throw new ApiError('signin', 401, messages.signin);
  }
  if (!response.ok || data.error) {
    const code = data.error || (response.status === 503 ? 'unavailable' : 'unavailable');
    throw new ApiError(code, response.status, messages[code] || messages.unavailable);
  }
  return data;
}

function showUnavailable(message) {
  userEmail = '';
  target = '';
  person = null;
  currentRecipient = null;
  shell(
    1,
    '',
    art('village', 'village') +
    '<h1 class="brand">Santa’s<br>Secret</h1>' +
    '<p class="sub">A Little Gift, A New Connection</p>' +
    '<p class="desc">Silakan muat ulang halaman untuk memeriksa akses.</p>' +
    '<button class="btn secondary" id="reloadBtn" type="button">Muat ulang halaman</button>' +
    helpCard()
  );
  information(message);
  $('#reloadBtn').onclick = () => location.reload();
}

function showSignIn(message, isError = false) {
  clearRetry(target);
  clearRetry(openedNosis);
  userEmail = '';
  openedNosis = '';
  target = '';
  person = null;
  currentRecipient = null;
  shell(
    1,
    '',
    art('village', 'village') +
    '<h1 class="brand">Santa’s<br>Secret</h1>' +
    '<p class="sub">A Little Gift, A New Connection</p>' +
    '<h2 class="headline">Hello, Secret Santa!</h2>' +
    '<p class="desc">Masuk dengan akun P3MDI Truth untuk melanjutkan.</p>' +
    '<a class="btn green" id="signin" href="' + apiPath + 'action=login">Masuk dengan P3MDI Truth &nbsp; →</a>' +
    '<p class="small">Gunakan akun P3MDI Truth milikmu sendiri.</p>' +
    helpCard()
  );
  if (isError || message === 'Anda sudah keluar dari Santa’s Secret.') information(message);
}

async function performLogout(confirmBeforeExit = false) {
  if (busy) return;
  if (confirmBeforeExit && currentRecipient) {
    const ok = await confirmAction({
      title: 'Sudah menyimpan kartu?',
      description: 'Setelah keluar, hasil tidak dapat ditampilkan kembali. Pastikan screenshot atau file kartu sudah tersimpan.',
      accept: 'Sudah, keluar'
    });
    if (!ok) return;
  }
  const logoutBtn = $('#logout');
  if (logoutBtn) logoutBtn.disabled = true;
  busy = true;
  clearError();
  try {
    await api('logout');
    clearRetry(target);
    clearRetry(openedNosis);
    showSignIn('Anda sudah keluar dari Santa’s Secret.');
  } catch (err) {
    if (err.status === 401) {
      showSignIn('Anda sudah keluar dari Santa’s Secret.');
      return;
    }
    showError(err.message || 'Gagal keluar. Silakan coba lagi.');
    if (logoutBtn) logoutBtn.disabled = false;
  } finally {
    busy = false;
  }
}

function showLookup(prefill = '', statusMessage = '') {
  person = null;
  currentRecipient = null;
  const statusText = statusMessage || (canRevealGlobal ? 'Masukkan nomor serdik milikmu.' : messages.closed);
  shell(
    1,
    '',
    art('village', 'village') +
    '<h1 class="brand">Santa’s<br>Secret</h1>' +
    '<p class="sub">A Little Gift, A New Connection</p>' +
    '<h2 class="headline">Find Your Secret!</h2>' +
    '<p class="small" id="email">' + esc(userEmail) + '</p>' +
    '<p class="desc">Masukkan nomor serdik milikmu.</p>' +
    '<form id="lookup">' +
    '<label class="inputlabel" for="nosis">Nomor Serdik</label>' +
    '<input class="fieldinput" id="nosis" name="nosis" inputmode="numeric" pattern="[0-9]{1,12}" maxlength="12" required autocomplete="off" placeholder="Contoh: 127">' +
    '<button class="btn green" id="lookupBtn" type="submit">Lanjutkan &nbsp; →</button>' +
    '</form>' +
    '<p class="small">Gunakan nomor serdik milikmu sendiri. Identitas login, waktu, dan hasil pembukaan dicatat oleh panitia.</p>' +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>' +
    helpCard(prefill || openedNosis)
  );
  if (statusMessage || !canRevealGlobal) information(statusText);
  $('#nosis').value = typeof prefill === 'string' ? prefill : (openedNosis || '');

  $('#lookup').onsubmit = async event => {
    event.preventDefault();
    if (busy) return;
    const nosis = $('#nosis').value.trim();
    if (!/^[0-9]{1,12}$/.test(nosis)) {
      showError(messages.invalid);
      return;
    }
    busy = true;
    clearError();
    const lookupBtn = $('#lookupBtn');
    lookupBtn.disabled = true;
    target = nosis;
    try {
      const data = await api('lookup', { 'X-Serdik': target });
      person = data.self;
      showIdentity(person);
    } catch (err) {
      if (err.status === 401) {
        showSignIn(err.message, true);
        return;
      }
      if (err.code === 'already_opened') {
        const pending = retryKey(target, false);
        if (pending) {
          try {
            const recovered = await api('reveal', { 'X-Serdik': target, 'X-Reveal-Key': pending });
            if (recovered?.recipient) {
              person = recovered.self || { nosis: target };
              showRecipient(recovered.recipient);
              return;
            }
          } catch {}
        }
        showAlreadyOpened(target);
        return;
      }
      showError(err.message);
    } finally {
      busy = false;
      if (lookupBtn.isConnected) lookupBtn.disabled = false;
    }
  };
  $('#logout').onclick = () => void performLogout(false);
}

function showClosed(nosis = '') {
  person = null;
  currentRecipient = null;
  shell(
    1,
    '',
    art('village', 'village') +
    '<h1 class="brand">Santa’s<br>Secret</h1>' +
    '<p class="sub">A Little Gift, A New Connection</p>' +
    '<p class="small" id="email">' + esc(userEmail) + '</p>' +
    '<p id="status" class="desc" role="status" aria-live="polite">' + esc(messages.closed) + '</p>' +
    '<button class="btn secondary" id="reloadBtn" type="button">Muat ulang halaman</button>' +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>' +
    helpCard(nosis)
  );
  $('#reloadBtn').onclick = () => location.reload();
  $('#logout').onclick = () => void performLogout(false);
}

function showNotFound(nosis = '') {
  person = null;
  currentRecipient = null;
  shell(
    1,
    '',
    art('village', 'village') +
    '<h1 class="brand">Santa’s<br>Secret</h1>' +
    '<p class="sub">A Little Gift, A New Connection</p>' +
    '<p class="small" id="email">' + esc(userEmail) + '</p>' +
    '<p id="status" class="desc" role="status" aria-live="polite">' +
    'Nomor serdik ' + esc(nosis) + ' tidak ditemukan di daftar peserta. Hubungi panitia.' +
    '</p>' +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>' +
    helpCard(nosis)
  );
  $('#logout').onclick = () => void performLogout(false);
}

function showIdentity(selfProfile) {
  person = selfProfile;
  currentRecipient = null;
  shell(
    2,
    '',
    '<div class="eyebrow">Konfirmasi data diri</div>' +
    '<h1 class="headline">Is This You?</h1>' +
    (userEmail ? '<p class="small" id="email">' + esc(userEmail) + '</p>' : '') +
    '<p id="status" class="desc" role="status" aria-live="polite">Pastikan data di bawah ini benar-benar milikmu, ya!</p>' +
    art('bow', 'bow') +
    profile(person) +
    '<button class="btn green" id="confirm" type="button">Ya, ini saya &nbsp; →</button>' +
    (isDemo ? '<button class="btn secondary" id="back" type="button">Coba nomor serdik lain (Demo)</button>' : '') +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>' +
    (isDemo ? '' : helpCard(person?.nosis || target))
  );
  $('#confirm').onclick = () => {
    if (!person || busy) return;
    showScratch();
  };
  const backBtn = $('#back');
  if (backBtn) {
    backBtn.onclick = () => {
      const previous = target;
      target = '';
      showLookup(previous);
      const input = $('#nosis');
      if (input) {
        input.focus();
        input.select?.();
      }
    };
  }
  $('#logout').onclick = () => void performLogout(false);
}

function celebrateSecret() {
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const phone = $('.phone');
  if (!phone) return;
  const host = document.createElement('div');
  host.className = 'secret-confetti';
  host.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 20; i++) {
    const bit = document.createElement('i');
    bit.style.setProperty('--left', Math.random() * 100 + '%');
    bit.style.setProperty('--delay', Math.random() * 0.5 + 's');
    bit.style.setProperty('--spin', (Math.random() * 480 - 240) + 'deg');
    host.append(bit);
  }
  phone.append(host);
  setTimeout(() => host.remove(), 2300);
}

function saveSecretCard(rawRecipient) {
  const p = displayProfile(rawRecipient);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  const C = {
    cream: '#fff5e5',
    paper: '#fffcf4',
    red: '#a52d3c',
    dark: '#762536',
    green: '#244b3e',
    light: '#e6eddd',
    gold: '#d6a65b',
    line: '#e5cba7',
    pink: '#f5dcd6',
    muted: '#826d59'
  };

  const rect = (x, y, w, h, r, fill, stroke, lineWidth = 2) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  };
  const circle = (x, y, r, fill) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const line = (x1, y1, x2, y2, color, width = 2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.stroke();
  };
  const text = (str, x, y, size, color, font = 'Arial', weight = '700', align = 'center') => {
    ctx.font = weight + ' ' + size + 'px ' + font;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(String(str ?? '—'), x, y);
  };

  function star(x, y, r, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 4;
      const z = i % 2 ? r * 0.22 : r;
      const xx = Math.cos(a) * z;
      const yy = Math.sin(a) * z;
      if (i) ctx.lineTo(xx, yy);
      else ctx.moveTo(xx, yy);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function leaf(x, y, a, scale = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(a);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(-24, -9, -9, -52);
    ctx.quadraticCurveTo(21, -38, 0, 0);
    ctx.fillStyle = '#426b52';
    ctx.fill();
    ctx.restore();
  }

  function holly(x, y, angle = 0, s = 1) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(s, s);
    leaf(0, 0, -0.8, 1.2);
    leaf(0, 0, 0.15, 1.1);
    leaf(0, 0, 1.15, 1.1);
    circle(-10, 1, 8, C.red);
    circle(8, 3, 8, '#b94c4e');
    circle(0, -11, 8, C.red);
    circle(-12, -1, 2, '#f6c7ae');
    ctx.restore();
  }

  function bow(x, y, s, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-49, -53, -76, -35, -58, -9);
    ctx.bezierCurveTo(-45, 12, -18, 8, 0, 0);
    ctx.bezierCurveTo(49, -53, 76, -35, 58, -9);
    ctx.bezierCurveTo(45, 12, 18, 8, 0, 0);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-8, 2);
    ctx.lineTo(-34, 42);
    ctx.lineTo(-18, 37);
    ctx.lineTo(-5, 49);
    ctx.lineTo(7, 5);
    ctx.lineTo(24, 43);
    ctx.lineTo(34, 33);
    ctx.lineTo(48, 38);
    ctx.lineTo(10, 0);
    ctx.fill();
    rect(-10, -9, 20, 19, 5, color);
    ctx.restore();
  }

  function gift(x, y, w, h, base, ribbon, angle = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    rect(-w / 2, -h / 2, w, h, 10, base, C.dark, 1.5);
    rect(-w * 0.55, -h * 0.54, w * 1.1, h * 0.21, 7, base, C.dark, 1.5);
    rect(-w * 0.095, -h * 0.54, w * 0.19, h * 1.04, 2, ribbon);
    bow(0, -h * 0.59, w / 170, ribbon);
    star(-w * 0.29, h * 0.1, 9, '#fff5d9');
    star(w * 0.3, h * 0.24, 7, '#fff5d9');
    ctx.restore();
  }

  function fit(value, cx, top, w, h, maxSize, minSize, color, font = 'Arial', weight = '700') {
    const s = String(value ?? '—').trim() || '—';
    let size = maxSize;
    let lines = [];
    function wrap() {
      const output = [];
      let buf = '';
      for (const word of s.split(/\s+/)) {
        const test = buf ? buf + ' ' + word : word;
        if (ctx.measureText(test).width <= w) {
          buf = test;
          continue;
        }
        if (buf) {
          output.push(buf);
          buf = '';
        }
        if (ctx.measureText(word).width <= w) {
          buf = word;
          continue;
        }
        for (const ch of word) {
          if (buf && ctx.measureText(buf + ch).width > w) {
            output.push(buf);
            buf = '';
          }
          buf += ch;
        }
      }
      if (buf) output.push(buf);
      return output;
    }
    while (size >= minSize) {
      ctx.font = weight + ' ' + size + 'px ' + font;
      lines = wrap();
      if (lines.length * size * 1.2 <= h) break;
      size--;
    }
    size = Math.max(12, Math.min(size, h / (Math.max(1, lines.length) * 1.2)));
    ctx.font = weight + ' ' + size + 'px ' + font;
    lines = wrap();
    const step = Math.min(size * 1.2, h / Math.max(1, lines.length));
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let y = top + (h - lines.length * step) / 2 + step / 2;
    for (const l of lines) {
      ctx.fillText(l, cx, y, w);
      y += step;
    }
  }

  // Warm wrapping-paper border, snow and gold sparkles.
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, 1080, 1440);
  for (let x = 28; x < 1080; x += 49) {
    for (let y = 28; y < 1440; y += 49) {
      if (x < 85 || x > 995 || y < 85 || y > 1355) circle(x, y, 3.1, C.line);
    }
  }
  rect(42, 42, 996, 1356, 48, C.green, C.gold, 3);
  rect(60, 60, 960, 1320, 40, C.paper, C.gold, 3);

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(60, 60, 960, 1320, 40);
  ctx.clip();
  ctx.fillStyle = C.green;
  ctx.fillRect(60, 60, 960, 365);
  for (let i = 0; i < 12; i++) {
    const x = i % 2 ? 975 : 105;
    const y = 160 + i * 13;
    circle(x, y, 2.5, i % 2 ? '#9bb09a' : '#d6a65b');
  }
  for (const [x, y, r] of [[105, 190, 10], [975, 190, 10], [105, 250, 8], [975, 250, 8]]) {
    star(x, y, r, '#f4d8a5');
  }
  holly(118, 120, -0.8, 0.9);
  holly(955, 119, 0.8, 0.9);
  gift(135, 320, 76, 72, '#e8ba80', C.red, -0.13);
  gift(945, 320, 76, 72, '#f3e3bd', '#b9474a', 0.13);
  text('A LITTLE GIFT, A NEW CONNECTION', 540, 108, 23, '#f6dca8', 'Arial', '600');
  text('Santa’s Secret', 540, 197, 76, '#fff5e5', 'Georgia', '700');
  text('You’ve got a little secret!', 540, 271, 33, '#fff5e5', 'Georgia', 'italic');
  ctx.fillStyle = C.paper;
  ctx.fillRect(60, 397, 960, 36);
  for (let x = 60; x <= 1020; x += 48) circle(x, 397, 24, C.paper);
  ctx.restore();

  rect(320, 365, 440, 66, 33, C.red, '#f5d6a1', 3);
  text('YOUR GIFT RECIPIENT', 540, 398, 25, '#fff9eb', 'Arial', '700');

  // Personal gift tag with dominant recipient name and automatic text fitting.
  rect(114, 458, 852, 355, 28, '#f6e9d5', null);
  rect(104, 446, 872, 355, 28, C.paper, C.line, 3);
  bow(540, 462, 0.53, C.red);
  text('NOMOR SERDIK', 540, 516, 25, C.muted, 'Arial', '700');
  rect(396, 545, 288, 73, 36, C.pink);
  fit(p.nosis, 540, 550, 260, 60, 47, 23, C.red, 'Arial');
  fit(p.name, 540, 639, 754, 126, 62, 24, C.green, 'Georgia');
  star(151, 505, 14, C.gold);
  star(927, 505, 14, C.gold);

  // Company, then four equal tiles for group, element, class, and foster family.
  rect(104, 826, 872, 178, 24, '#f4ead9', C.line, 2);
  text('ASAL PERUSAHAAN', 540, 866, 23, C.muted, 'Arial', '700');
  fit(p.company, 540, 898, 778, 84, 39, 20, C.green, 'Arial');
  const fields = [
    ['GRUP', p.group],
    ['ELEMEN', p.element],
    ['KELAS', p.class],
    ['KELUARGA ASUH', p.fosterFamily]
  ];
  fields.forEach(([label, val], i) => {
    const x = 104 + i * 222;
    rect(x, 1022, 206, 140, 22, i === 1 ? C.pink : C.light, i === 1 ? '#e5b6b1' : '#c6d3bd', 2);
    text(label, x + 103, 1058, 18, C.muted, 'Arial', '700');
    fit(val, x + 103, 1081, 174, 65, 45, 20, i === 1 ? C.red : C.green);
  });

  // Keepsake footer.
  line(135, 1198, 395, 1198, C.line, 2);
  line(685, 1198, 945, 1198, C.line, 2);
  star(540, 1198, 15, C.gold);
  holly(115, 1328, -0.4, 0.48);
  holly(965, 1328, 0.4, 0.48);
  text('Keep it a secret!', 540, 1244, 40, C.red, 'Georgia', 'italic');
  text('Rahasiakan hasil undian sampai Hari H, ya.', 540, 1298, 25, C.green, 'Arial', '600');
  text('A little surprise is on its way.', 540, 1343, 23, C.muted, 'Georgia', 'italic');

  canvas.toBlob(blob => {
    if (!blob) {
      showError('Kartu belum berhasil diunduh. Coba lagi atau gunakan screenshot.');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'my-little-secret-' + String(p.nosis).replace(/[^0-9]/g, '') + '.png';
    document.body.append(link);
    link.click();
    link.remove();
    notify('Kartu siap diunduh. Pastikan file tersimpan di perangkatmu.');
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }, 'image/png');
}

function showRecipient(recipientData) {
  if (isDemo) return showDemoRecipient(recipientData);
  currentRecipient = recipientData;
  openedNosis = target || openedNosis;
  shell(4, '',
    art('bow', 'bow') +
    '<div id="result"><h1 class="headline" id="recipientName"></h1></div>' +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>'
  );
  $('#recipientName').textContent = recipientData.name || '';
  $('#logout').onclick = () => void performLogout(false);
}

function showDemoRecipient(recipientData) {
  currentRecipient = recipientData;
  openedNosis = target || recipientData?.nosis || openedNosis;
  shell(
    4,
    '',
    '<div class="eyebrow">Your gift recipient</div>' +
    '<h1 class="headline">You’re Giving<br>a Gift to...</h1>' +
    art('bow', 'bow') +
    '<div id="result">' +
    profile(recipientData) +
    '</div>' +
    '<p id="status" class="small" role="status" aria-live="polite">Kartu berhasil dibuka! Simpan hasilnya sebelum keluar.</p>' +
    '<div class="secret-warning">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="15" rx="3"/><path d="m8 6 2-3h4l2 3"/><circle cx="12" cy="13.5" r="3.5"/></svg>' +
    '<div><strong>Jangan lupa screenshot!</strong><p>Hasil undian ini hanya ditampilkan sekali. Simpan screenshot atau unduh kartu sebelum menutup atau keluar dari halaman, ya. Rahasiakan hasilnya sampai Hari H.</p></div>' +
    '</div>' +
    helpCard(target) +
    '<button class="btn green" id="saveCard" type="button">Unduh kartu rahasia</button>' +
    (isDemo ? '<button class="btn secondary" id="backLookup" type="button">Kembali ke pencarian</button>' : '') +
    '<button class="btn secondary" id="logout" type="button">Saya sudah menyimpan hasil &amp; keluar</button>'
  );
  celebrateSecret();
  $('#saveCard').onclick = () => {
    try {
      saveSecretCard(currentRecipient);
    } catch {
      showError('Kartu belum berhasil dibuat. Coba lagi atau screenshot halaman ini.');
    }
  };
  const backLookupBtn = $('#backLookup');
  if (backLookupBtn) {
    backLookupBtn.onclick = async () => {
      if (busy) return;
      const ok = await confirmAction({ title: 'Sudah menyimpan kartu?', description: 'Pastikan hasil telah disimpan. Kartu hanya dapat dibuka sekali, kecuali di-reset oleh panitia.', accept: 'Sudah, kembali' });
      if (!ok) return;
      clearRetry(target);
      target = '';
      openedNosis = '';
      showLookup('');
    };
  }
  $('#logout').onclick = () => void performLogout(true);
}

function showAlreadyOpened(nosis) {
  currentRecipient = null;
  clearRetry(nosis);
  shell(
    4,
    'opened-phone',
    art('gift', 'opened-gift') +
    '<div class="eyebrow">Your little secret is safe</div>' +
    '<h1 class="headline">Kartu sudah<br>dibuka!</h1>' +
    '<p id="status" class="desc" role="status" aria-live="polite">' +
    'Hasil undian untuk Nomor Serdik ' + esc(nosis) + ' hanya ditampilkan satu kali saat kamu membuka scratch card. Cek kembali screenshot atau kartu yang sudah kamu simpan, ya.' +
    '</p>' +
    helpCard(nosis) +
    (isDemo ? '<button class="btn green" id="backLookup" type="button">Kembali ke pencarian</button>' : '') +
    '<button class="btn secondary" id="logout" type="button">Keluar</button>'
  );
  const backLookupBtn = $('#backLookup');
  if (backLookupBtn) backLookupBtn.onclick = () => showLookup('');
  $('#logout').onclick = () => void performLogout(false);
}

function showScratch() {
  currentRecipient = null;
  shell(
    3,
    'greenphone',
    '<div class="eyebrow">Your gift recipient</div>' +
    '<h1 class="headline">Your Little<br>Secret</h1>' +
    '<p class="desc">Gosok kartu di bawah ini untuk mengetahui siapa penerima kadomu!</p>' +
    '<div class="scratch">' +
    '<div class="under"><span id="scratchName" class="scratch-name" aria-hidden="true"></span></div>' +
    '<canvas id="foil" aria-label="Gosok kartu dengan jari atau mouse"></canvas>' +
    '</div>' +
    '<div class="progress" id="scratchProgress" role="progressbar" aria-label="Progress menggosok kartu" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="progress" style="width:0"></span></div>' +
    '<p id="pct" class="small" style="color:#f5d698">0% terbuka</p>' +
    '<p id="scratchStatus" class="small scratch-status" role="status" aria-live="polite"></p>' +
    '<p id="status" class="sr" role="status" aria-live="polite">Siap membuka kartu?</p>' +
    '<button class="btn secondary" id="accessible" type="button" style="color:#fff7e6;border-color:#f5d698">Buka kartu tanpa menggosok</button>' +
    '<p class="small" style="color:#f5d698">Gosok lapisan emas hingga nama penerima terlihat. Undian hanya bisa dibuka sekali, jadi simpan hasilnya, ya!</p>' +
    '<button class="btn secondary" id="logout" type="button" style="color:#fff7e6;border-color:#fff7e688">Keluar</button>'
  );

  const cv = $('#foil');
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  const w = 640;
  const h = 420;
  cv.width = w;
  cv.height = h;
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#d3a550');
  grad.addColorStop(0.42, '#ffedba');
  grad.addColorStop(0.68, '#c79842');
  grad.addColorStop(1, '#ffe4a1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#fff7dc66';
  for (let i = -400; i < 900; i += 20) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i - 350, h);
    ctx.stroke();
  }
  ctx.strokeStyle = '#8f652b';
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, w - 32, h - 32);
  ctx.fillStyle = '#94323c';
  ctx.textAlign = 'center';
  ctx.font = 'bold 60px Georgia';
  ctx.fillText('✦', w / 2, 125);
  ctx.font = 'bold 53px Georgia';
  ctx.fillText('Gosok di sini!', w / 2, 221);
  ctx.font = '25px Arial';
  ctx.fillText('Temukan penerima kadomu', w / 2, 274);

  let down = false;
  let prev = null;
  let done = false;
  let strokes = 0;
  let opening = false;
  let loaded = false;
  let pendingKey = null;
  let coverage = 0;
  let loadedRecipient = null;

  const scratchStatus = $('#scratchStatus');
  const statusSr = $('#status');
  const scratchName = $('#scratchName');
  const alternative = $('#accessible');
  const logoutBtn = $('#logout');

  function updateProgress(value) {
    const progress = Math.min(100, Math.round((value / 55) * 100));
    $('#progress').style.width = progress + '%';
    $('#scratchProgress').setAttribute('aria-valuenow', String(progress));
    $('#pct').textContent = progress + '% terbuka';
  }

  function finish() {
    if (done || !loaded) return;
    done = true;
    down = false;
    cv.remove();
    updateProgress(55);
    scratchName.removeAttribute('aria-hidden');
    scratchStatus.textContent = 'Rahasiamu sudah terbuka!';
    statusSr.textContent = 'Kartu berhasil dibuka!';
    alternative.textContent = 'Lihat detail penerima';
    alternative.classList.remove('secondary');
    alternative.classList.add('green');
    alternative.style.removeProperty('color');
    alternative.style.removeProperty('border-color');
    alternative.onclick = () => showRecipient(loadedRecipient);
  }

  function point(event) {
    const rect = cv.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(w, ((event.clientX - rect.left) * w) / rect.width)),
      y: Math.max(0, Math.min(h, ((event.clientY - rect.top) * h) / rect.height))
    };
  }

  function erase(pt, forceCheck = false) {
    if (done || opening) return;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 78;
    ctx.beginPath();
    ctx.moveTo(prev?.x ?? pt.x, prev?.y ?? pt.y);
    ctx.lineTo(pt.x + 0.01, pt.y + 0.01);
    ctx.stroke();
    prev = pt;
    if (++strokes % 4 !== 0 && !forceCheck) return;
    const pixels = ctx.getImageData(0, 0, w, h).data;
    let cleared = 0;
    let total = 0;
    for (let i = 3; i < pixels.length; i += 64) {
      total++;
      if (pixels[i] < 30) cleared++;
    }
    coverage = Math.round((cleared / total) * 100);
    updateProgress(coverage);
    if (loaded && coverage >= 55) finish();
    else if (!loaded && coverage >= 6) void openCard(false);
  }

  async function openCard(skip = false) {
    if (done || opening || busy || !target) return;
    if (loaded) {
      if (skip) finish();
      return;
    }
    opening = true;
    busy = true;
    down = false;
    prev = null;
    clearError();
    alternative.disabled = true;
    logoutBtn.disabled = true;
    scratchStatus.textContent = 'Menyiapkan nama penerima…';
    try {
      pendingKey = pendingKey || retryKey(target, true);
      const headers = { 'X-Reveal-Key': pendingKey };
      if (isDemo && target) headers['X-Serdik'] = target;
      const data = await api('reveal', headers);
      if (!data?.recipient) {
        done = true;
        showAlreadyOpened(target);
        return;
      }
      loaded = true;
      loadedRecipient = data.recipient;
      currentRecipient = data.recipient;
      openedNosis = target;
      scratchName.textContent = data.recipient.name;
      alternative.textContent = 'Buka kartu sepenuhnya';
      scratchStatus.textContent = 'Lanjutkan menggosok untuk melihat namanya!';
      if (skip || coverage >= 55) finish();
    } catch (err) {
      if (err.status === 401) {
        done = true;
        showSignIn(err.message, true);
        return;
      }
      if (err.code === 'already_opened') {
        done = true;
        showAlreadyOpened(target);
        return;
      }
      if (err.code === 'closed' || err.code === 'account_used' || err.code === 'pairing_invalid') {
        done = true;
        clearRetry(target);
        if (isDemo) {
          showLookup(target, err.message);
        } else if (err.code === 'closed') {
          showClosed(target);
        } else {
          showIdentity(person);
        }
        showError(err.message);
        return;
      }
      scratchStatus.textContent = 'Nama belum berhasil dimuat. Gosok lagi atau klik coba lagi.';
      alternative.textContent = 'Coba buka kartu lagi';
      showError(err.message || 'Hasil belum diterima. Coba buka lagi tanpa memuat ulang halaman.');
    } finally {
      opening = false;
      busy = false;
      if (!done || loaded) {
        alternative.disabled = false;
        logoutBtn.disabled = false;
      }
    }
  }

  cv.onpointerdown = event => {
    if (done || opening || busy) return;
    down = true;
    prev = null;
    cv.setPointerCapture?.(event.pointerId);
    erase(point(event), true);
  };
  cv.onpointermove = event => {
    if (down && !done && !opening) erase(point(event));
  };
  cv.onpointerup = cv.onpointercancel = cv.onlostpointercapture = () => {
    down = false;
    prev = null;
  };
  alternative.onclick = () => void openCard(true);
  logoutBtn.onclick = () => void performLogout(Boolean(currentRecipient));
}

async function load() {
  const errorParam = new URLSearchParams(location.search).get('error');
  if (errorParam) history.replaceState(null, '', location.pathname);
  const statusEl = $('#status');
  if (statusEl) statusEl.textContent = 'Memeriksa akses peserta…';
  try {
    const data = await api('me', {}, 'GET');
    userEmail = data.email || '';
    canRevealGlobal = Boolean(data.canReveal);
    openedNosis = data.openedNosis || '';
    const resolvedNosis = data.nosis || openedNosis || '';
    if (resolvedNosis) {
      target = resolvedNosis;
      if (!isDemo && data.recipient?.name && canRevealGlobal) {
        person = data.self;
        showRecipient(data.recipient);
        return;
      }
      if (data.alreadyOpened || openedNosis) {
        const pending = retryKey(resolvedNosis, false);
        if (pending) {
          try {
            const headers = { 'X-Reveal-Key': pending };
            if (isDemo) headers['X-Serdik'] = resolvedNosis;
            const recovered = await api('reveal', headers);
            if (recovered?.recipient) {
              person = recovered.self || data.self || { nosis: resolvedNosis };
              showRecipient(recovered.recipient);
              return;
            }
          } catch (err) {
            if (err.code === 'already_opened' || err.code === 'account_used') {
              clearRetry(resolvedNosis);
            } else {
              showUnavailable('Koneksi gagal saat memulihkan kartu. Muat ulang halaman untuk mencoba lagi.');
              return;
            }
          }
        }
      }
      if (data.alreadyOpened) {
        showAlreadyOpened(resolvedNosis);
        return;
      }
      if (!canRevealGlobal) {
        showClosed(resolvedNosis);
        return;
      }
      if (data.notFound || !data.self) {
        showNotFound(resolvedNosis);
        return;
      }
      showIdentity(data.self);
      return;
    }
    if (isDemo) {
      showLookup('');
      return;
    }
    showSignIn(messages.serdik_missing, true);
  } catch (err) {
    if (err.status === 401) {
      if (errorParam && messages[errorParam]) {
        showSignIn(messages[errorParam], true);
      } else {
        showSignIn('Masuk dengan akun P3MDI Truth untuk membuka kartu rahasiamu.');
      }
      return;
    }
    showUnavailable(messages[errorParam] || err.message || messages.unavailable);
  }
}

window.addEventListener('beforeunload', event => {
  if (currentRecipient) {
    event.preventDefault();
    event.returnValue = '';
  }
});

window.addEventListener('pagehide', () => {
  const resultEl = $('#result');
  if (resultEl) {
    resultEl.innerHTML = '';
    resultEl.hidden = true;
  }
  const scratchNameEl = $('#scratchName');
  if (scratchNameEl) scratchNameEl.textContent = '';
});

window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

load();
