const statusMessage = document.querySelector('#status');
const signin = document.querySelector('#signin');
const account = document.querySelector('#account');
const reveal = document.querySelector('#reveal');
const logout = document.querySelector('#logout');
const result = document.querySelector('#result');
let revealKey;

function showSignIn(message) {
  account.hidden = true;
  result.hidden = true;
  document.querySelector('#recipient-number').textContent = '';
  document.querySelector('#own-number').textContent = '';
  revealKey = undefined;
  signin.hidden = false;
  statusMessage.textContent = message;
}

async function loadAccount() {
  const error = new URLSearchParams(location.search).get('error');
  if (error) history.replaceState(null, '', location.pathname);
  statusMessage.textContent = 'Memeriksa akses peserta…';
  try {
    const response = await fetch('/api/participant');
    if (response.status === 401) {
      showSignIn(error === 'unlinked'
        ? 'Akun Truth belum terhubung dengan daftar peserta. Hubungi panitia.'
        : error === 'signin' ? 'Masuk belum berhasil. Silakan coba lagi.' : 'Masuk untuk melihat nomor Anda.');
      return;
    }
    if (!response.ok) {
      statusMessage.textContent = 'Akses peserta belum tersedia. Coba lagi nanti.';
      return;
    }
    const data = await response.json();
    signin.hidden = true;
    account.hidden = false;
    document.querySelector('#own-number').textContent = data.nosis;
    reveal.hidden = !data.canReveal || data.revealed;
    statusMessage.textContent = data.revealed
      ? 'Kartu sudah dibuka.'
      : data.canReveal ? 'Kartu rahasia siap dibuka.' : 'Undian belum dibuka. Muat ulang halaman saat acara dimulai.';
  } catch {
    statusMessage.textContent = 'Koneksi gagal. Silakan muat ulang halaman.';
  }
}

reveal.onclick = async () => {
  reveal.disabled = true;
  revealKey ??= Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
  try {
    const response = await fetch('/api/participant?action=reveal', {
      method: 'POST', headers: { 'X-Reveal-Key': revealKey }
    });
    if (response.status === 401) return showSignIn('Sesi berakhir. Silakan masuk kembali.');
    if (response.status === 409) {
      reveal.hidden = true;
      statusMessage.textContent = 'Undian belum tersedia. Muat ulang halaman untuk memeriksa kembali.';
      return;
    }
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (data.recipientNumber) {
      document.querySelector('#recipient-number').textContent = data.recipientNumber;
      result.hidden = false;
    }
    reveal.hidden = true;
    statusMessage.textContent = 'Kartu sudah dibuka.';
  } catch {
    statusMessage.textContent = 'Hasil belum diterima. Coba buka lagi tanpa memuat ulang halaman.';
  } finally {
    reveal.disabled = false;
  }
};

logout.onclick = async () => {
  logout.disabled = true;
  try {
    const response = await fetch('/api/participant?action=logout', { method: 'POST' });
    if (!response.ok && response.status !== 401) throw new Error();
    showSignIn('Anda sudah keluar dari Santa’s Secret.');
  } catch {
    statusMessage.textContent = 'Gagal keluar. Silakan coba lagi.';
  } finally {
    logout.disabled = false;
  }
};

window.addEventListener('pagehide', () => {
  result.hidden = true;
  document.querySelector('#recipient-number').textContent = '';
});
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
loadAccount();
