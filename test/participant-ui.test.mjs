import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const htmlPromise = readFile(new URL('../frontend/participant.html', import.meta.url), 'utf8');
const scriptPromise = readFile(new URL('../frontend/participant.js', import.meta.url), 'utf8');

function createStorage() {
  const store = new Map();
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); }
  };
}

function createFakeDom({ canvasAlpha = 255 } = {}) {
  const elements = new Map();
  const listeners = new Map();
  const createdDownloads = [];
  const createdBlobs = [];
  const drawnTexts = [];

  class FakeClassList {
    constructor(el) { this.el = el; }
    _set() { return new Set((this.el._attrs.class || '').split(/\s+/).filter(Boolean)); }
    _sync(set) { this.el._attrs.class = [...set].join(' '); }
    add(...names) { const s = this._set(); names.forEach(n => s.add(n)); this._sync(s); }
    remove(...names) { const s = this._set(); names.forEach(n => s.delete(n)); this._sync(s); }
    contains(name) { return this._set().has(name); }
  }

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this._attrs = {};
      this._children = [];
      this._text = '';
      this._html = '';
      this.value = '';
      this.style = { setProperty() {}, removeProperty() {} };
      this.hidden = false;
      this.disabled = false;
      this.isConnected = true;
      this.classList = new FakeClassList(this);
    }
    set innerHTML(val) {
      this._html = String(val);
      this._children = [];
      if (this === appEl) {
        elements.clear();
        elements.set('app', appEl);
        elements.set('error', errorEl);
      }
      const tagRe = /<([a-z0-9-]+)([^>]*)>([^<]*)/gi;
      let m;
      while ((m = tagRe.exec(this._html)) !== null) {
        const [, tagName, attrStr, innerText] = m;
        const child = new FakeElement(tagName);
        const idMatch = attrStr.match(/\bid="([^"]+)"/);
        if (idMatch) {
          child._attrs.id = idMatch[1];
          elements.set(idMatch[1], child);
        }
        const classMatch = attrStr.match(/\bclass="([^"]*)"/);
        if (classMatch) child._attrs.class = classMatch[1];
        const hrefMatch = attrStr.match(/\bhref="([^"]*)"/);
        if (hrefMatch) child._attrs.href = hrefMatch[1];
        if (/\bhidden\b/.test(attrStr)) child.hidden = true;
        if (innerText) child._text = innerText;
        this._children.push(child);
      }
    }
    get innerHTML() { return this._html; }
    set textContent(v) { this._text = String(v); }
    get textContent() { return this._text; }
    setAttribute(k, v) { this._attrs[k] = String(v); }
    getAttribute(k) { return this._attrs[k] ?? null; }
    removeAttribute(k) { delete this._attrs[k]; }
    append(...nodes) {
      nodes.forEach(n => {
        if (n instanceof FakeElement) {
          this._children.push(n);
          if (n._attrs.id) elements.set(n._attrs.id, n);
          if (n.tagName === 'A' && n._attrs.download) createdDownloads.push(n);
        }
      });
    }
    remove() { this.isConnected = false; if (this._attrs.id) elements.delete(this._attrs.id); }
    click() { if (this.onclick) this.onclick(); }
    focus() {}
    select() {}
    scrollIntoView() {}
    querySelector(sel) {
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      return this._children.find(c => c.tagName === sel.toUpperCase()) || null;
    }
    getContext() {
      return {
        createLinearGradient: () => ({ addColorStop() {} }),
        fillRect() {},
        strokeRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        stroke() {},
        fill() {},
        arc() {},
        roundRect() {},
        clip() {},
        save() {},
        restore() {},
        translate() {},
        rotate() {},
        scale() {},
        closePath() {},
        bezierCurveTo() {},
        quadraticCurveTo() {},
        measureText: str => ({ width: String(str).length * 10 }),
        fillText(str) { drawnTexts.push(String(str)); },
        getImageData: () => {
          const data = new Uint8ClampedArray(640 * 420 * 4);
          data.fill(canvasAlpha);
          return { data };
        },
        toBlob() {}
      };
    }
    toBlob(cb, type) {
      const blob = { type, size: 128 };
      createdBlobs.push(blob);
      cb(blob);
    }
    setPointerCapture() {}
    getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 210 }; }
    addEventListener(name, fn) {
      if (this.tagName === 'DIALOG' && name === 'close') this._onClose = fn;
    }
    showModal() { elements.set('__dialog', this); }
    close() { if (this._onClose) this._onClose(); }
    set download(v) { this._attrs.download = v; }
    get download() { return this._attrs.download; }
    set href(v) { this._attrs.href = v; }
    get href() { return this._attrs.href; }
  }

  const appEl = new FakeElement('main');
  appEl._attrs.id = 'app';
  elements.set('app', appEl);

  const errorEl = new FakeElement('aside');
  errorEl._attrs.id = 'error';
  errorEl.hidden = true;
  elements.set('error', errorEl);

  const bodyEl = new FakeElement('body');
  const phoneProxy = new FakeElement('article');

  const document = {
    activeElement: null,
    body: bodyEl,
    querySelector(sel) {
      if (sel === '.phone') return phoneProxy;
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      return null;
    },
    createElement(tag) { return new FakeElement(tag); }
  };

  return {
    document,
    elements,
    listeners,
    createdDownloads,
    createdBlobs,
    drawnTexts
  };
}

async function runParticipantScript({
  url = 'https://santa.example/participant.html',
  fetchImpl,
  initialStorage = {},
  canvasAlpha = 255
}) {
  const code = await scriptPromise;
  const dom = createFakeDom({ canvasAlpha });
  const sessionStorage = createStorage();
  for (const [k, v] of Object.entries(initialStorage)) sessionStorage.setItem(k, v);
  const replacedUrls = [];
  let reloaded = false;

  const location = new URL(url);
  location.reload = () => { reloaded = true; };

  const sandbox = {
    document: dom.document,
    sessionStorage,
    crypto: webcrypto,
    location,
    history: { replaceState: (_s, _t, u) => replacedUrls.push(u) },
    fetch: fetchImpl,
    URL: Object.assign(URL, {
      createObjectURL: () => 'blob:fake-card-url',
      revokeObjectURL: () => {}
    }),
    URLSearchParams,
    Intl,
    Math,
    Date,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Error,
    Promise,
    Uint8Array,
    Set,
    Map,
    JSON,
    encodeURIComponent,
    setTimeout: () => 0,
    clearTimeout: () => {},
    window: null
  };
  sandbox.window = {
    matchMedia: () => ({ matches: true }),
    addEventListener: (name, fn) => {
      if (!dom.listeners.has(name)) dom.listeners.set(name, []);
      dom.listeners.get(name).push(fn);
    }
  };

  vm.runInNewContext(code, sandbox);
  const flush = async () => {
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };
  await flush();

  return { dom, sessionStorage, replacedUrls, wasReloaded: () => reloaded, flush };
}

test('participant.html complies with strict script-src CSP and defines SVG sprites', async () => {
  const html = await htmlPromise;
  assert.match(html, /<script src="\/participant\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  for (const symbol of ['bow', 'gift', 'pine', 'tree', 'village']) {
    assert.ok(html.includes(`id="${symbol}"`), `missing SVG symbol #${symbol}`);
  }
});

test('shows Truth sign-in when unauthenticated and reports identity and serdik_missing errors', async () => {
  const env = await runParticipantScript({
    url: 'https://santa.example/participant.html?error=identity',
    fetchImpl: async () => ({ status: 401, ok: false, json: async () => ({ error: 'signin' }) })
  });
  const signin = env.dom.elements.get('signin');
  assert.ok(signin);
  assert.equal(signin.getAttribute('href'), '/api/participant?action=login');
  assert.deepEqual(env.replacedUrls, ['/participant.html']);
  assert.match(env.dom.elements.get('error').textContent, /Email akun Truth belum tersedia/);

  const missingEnv = await runParticipantScript({
    url: 'https://santa.example/participant.html?error=serdik_missing',
    fetchImpl: async () => ({ status: 401, ok: false, json: async () => ({ error: 'signin' }) })
  });
  assert.match(missingEnv.dom.elements.get('error').textContent, /Nomor serdik tidak ditemukan pada akun P3MDI Truth ini/);
});

test('keeps participant page closed when backend returns 503', async () => {
  const env = await runParticipantScript({
    fetchImpl: async () => ({ status: 503, ok: false, json: async () => ({ error: 'closed' }) })
  });
  assert.equal(env.dom.elements.get('signin'), undefined);
  assert.equal(env.dom.elements.get('lookup'), undefined);
  assert.match(env.dom.elements.get('error').textContent, /Undian belum dibuka panitia/);
});

test('production auto-resolves Step 2 from SSO without serdik input, reveals without X-Serdik, downloads card, and scrubs on pagehide', async () => {
  const calls = [];
  const recipientProfile = {
    nosis: '286',
    name: 'Budi Santoso',
    company: 'PT Nusantara',
    group: '4',
    element: '2',
    class: 'H',
    fosterFamily: 3
  };
  const selfProfile = {
    nosis: '127',
    name: 'Andi Wijaya',
    company: 'PT Energi',
    group: '1',
    element: '3',
    class: 'A',
    fosterFamily: 1
  };
  const env = await runParticipantScript({
    fetchImpl: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '127',
            self: selfProfile,
            canReveal: true,
            alreadyOpened: false,
            notFound: false,
            openedNosis: null
          })
        };
      }
      if (url === '/api/participant?action=reveal') {
        assert.equal(init.headers['X-Serdik'], undefined);
        assert.match(init.headers['X-Reveal-Key'], /^[a-f0-9]{64}$/);
        return { status: 200, ok: true, json: async () => ({ self: selfProfile, recipient: recipientProfile }) };
      }
      if (url === '/api/participant?action=logout') {
        return { status: 200, ok: true, json: async () => ({ signedOut: true }) };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });

  assert.equal(env.dom.elements.get('lookup'), undefined);
  assert.equal(env.dom.elements.get('nosis'), undefined);
  assert.equal(env.dom.elements.get('back'), undefined);
  assert.equal(env.dom.elements.get('email').textContent, 'peserta@p3md.sbm-itb.ac.id');
  assert.match(env.dom.elements.get('app').innerHTML, /Andi Wijaya/);
  assert.match(env.dom.elements.get('app').innerHTML, /Meteor/);

  env.dom.elements.get('confirm').click();
  assert.ok(env.dom.elements.get('foil'));

  const accessible = env.dom.elements.get('accessible');
  accessible.click();
  await env.flush();

  assert.equal(env.dom.elements.get('scratchName').textContent, 'Budi Santoso');
  assert.equal(env.dom.elements.get('foil'), undefined);
  const storedKey = env.sessionStorage.getItem('santaTruthPendingReveal:127');
  assert.match(storedKey, /^[a-f0-9]{64}$/);

  accessible.click();
  assert.equal(env.dom.elements.get('backLookup'), undefined);
  assert.match(env.dom.elements.get('app').innerHTML, /Budi Santoso/);
  assert.match(env.dom.elements.get('app').innerHTML, /Bulan/);

  env.dom.elements.get('saveCard').click();
  assert.equal(env.dom.createdBlobs.length, 1);
  assert.equal(env.dom.createdDownloads[0].download, 'my-little-secret-286.png');
  assert.ok(env.dom.drawnTexts.includes('Budi Santoso'));
  assert.ok(env.dom.drawnTexts.includes('Bulan'));

  for (const fn of env.dom.listeners.get('pagehide') || []) fn();
  assert.equal(env.dom.elements.get('result').innerHTML, '');
  assert.equal(env.dom.elements.get('result').hidden, true);

  env.dom.elements.get('logout').click();
  await env.flush();
  const dialog = env.dom.elements.get('__dialog');
  assert.ok(dialog);
  dialog.querySelector('form').onsubmit({ preventDefault() {} });
  await env.flush();

  assert.ok(calls.some(c => c.url === '/api/participant?action=logout'));
  assert.equal(env.sessionStorage.getItem('santaTruthPendingReveal:127'), null);
  assert.ok(env.dom.elements.get('signin'));
});

test('pointer scratch triggers reveal and transient failure reuses exact X-Reveal-Key without X-Serdik', async () => {
  const revealKeys = [];
  let attempt = 0;
  const env = await runParticipantScript({
    canvasAlpha: 0,
    fetchImpl: async (url, init = {}) => {
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '055',
            self: { nosis: '055', name: 'Sari', company: 'PT A', group: '2', element: '1', class: 'B', fosterFamily: 2 },
            canReveal: true,
            alreadyOpened: false,
            notFound: false,
            openedNosis: null
          })
        };
      }
      if (url === '/api/participant?action=reveal') {
        assert.equal(init.headers['X-Serdik'], undefined);
        revealKeys.push(init.headers['X-Reveal-Key']);
        attempt++;
        if (attempt === 1) return { status: 503, ok: false, json: async () => ({ error: 'unavailable' }) };
        return { status: 200, ok: true, json: async () => ({ recipient: { nosis: '300', name: 'Dewi', company: 'PT B', group: '3', element: '4', class: 'C', fosterFamily: 5 } }) };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });

  env.dom.elements.get('confirm').click();

  env.dom.elements.get('foil').onpointerdown({ clientX: 50, clientY: 50, pointerId: 1 });
  await env.flush();
  assert.match(env.dom.elements.get('error').textContent, /Layanan belum tersedia/);

  env.dom.elements.get('accessible').click();
  await env.flush();
  assert.equal(revealKeys.length, 2);
  assert.equal(revealKeys[0], revealKeys[1]);
  assert.equal(env.dom.elements.get('scratchName').textContent, 'Dewi');
});

test('recovers revealed recipient on reload within retry window or shows already opened when expired', async () => {
  const storedKey = 'd'.repeat(64);
  const recovered = await runParticipantScript({
    initialStorage: { 'santaTruthPendingReveal:012': storedKey },
    fetchImpl: async (url, init = {}) => {
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '012',
            self: { nosis: '012', name: 'Sinta', company: 'PT A', group: '1', element: '1', class: 'A', fosterFamily: 1 },
            canReveal: true,
            alreadyOpened: true,
            notFound: false,
            openedNosis: '012'
          })
        };
      }
      if (url === '/api/participant?action=reveal') {
        assert.equal(init.headers['X-Serdik'], undefined);
        assert.equal(init.headers['X-Reveal-Key'], storedKey);
        return {
          status: 200,
          ok: true,
          json: async () => ({ recipient: { nosis: '301', name: 'Rina', company: 'PT C', group: '5', element: '2', class: 'D', fosterFamily: 4 } })
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.match(recovered.dom.elements.get('app').innerHTML, /Rina/);
  assert.equal(recovered.dom.elements.get('backLookup'), undefined);

  const expired = await runParticipantScript({
    initialStorage: { 'santaTruthPendingReveal:012': storedKey },
    fetchImpl: async url => {
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '012',
            self: { nosis: '012', name: 'Sinta', company: 'PT A', group: '1', element: '1', class: 'A', fosterFamily: 1 },
            canReveal: true,
            alreadyOpened: true,
            notFound: false,
            openedNosis: '012'
          })
        };
      }
      if (url === '/api/participant?action=reveal') {
        return { status: 409, ok: false, json: async () => ({ error: 'already_opened' }) };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.equal(expired.sessionStorage.getItem('santaTruthPendingReveal:012'), null);
  assert.equal(expired.dom.elements.get('lookup'), undefined);
  assert.equal(expired.dom.elements.get('backLookup'), undefined);
  assert.match(expired.dom.elements.get('status').textContent, /ditampilkan satu kali/);
});

test('handles closed and notFound production states without serdik input', async () => {
  const closed = await runParticipantScript({
    fetchImpl: async url => {
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '322',
            self: { nosis: '322', name: 'Havergal', company: 'PT X', group: '1', element: '1', class: 'A', fosterFamily: 1 },
            canReveal: false,
            alreadyOpened: false,
            notFound: false
          })
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.equal(closed.dom.elements.get('lookup'), undefined);
  assert.match(closed.dom.elements.get('status').textContent, /Undian belum dibuka panitia/);
  assert.ok(closed.dom.elements.get('logout'));

  const notFound = await runParticipantScript({
    fetchImpl: async url => {
      if (url === '/api/participant?action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'peserta@p3md.sbm-itb.ac.id',
            nosis: '999',
            self: null,
            canReveal: true,
            alreadyOpened: false,
            notFound: true
          })
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.equal(notFound.dom.elements.get('lookup'), undefined);
  assert.match(notFound.dom.elements.get('status').textContent, /999 tidak ditemukan di daftar peserta/);
  assert.ok(notFound.dom.elements.get('logout'));
});

test('truth-demo supports hybrid auto-resolved Step 2 with optional manual override and fallback lookup', async () => {
  const autoDemo = await runParticipantScript({
    url: 'https://santa.example/truth-demo.html',
    fetchImpl: async (url, init = {}) => {
      if (url === '/api/participant?mode=demo&action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            email: 'demo@example.com',
            nosis: '322',
            self: { nosis: '322', name: 'Peserta Demo 322', company: 'PT Contoh', group: '2', element: '3', class: 'H', fosterFamily: '1' },
            canReveal: true,
            alreadyOpened: false,
            demo: true
          })
        };
      }
      if (url === '/api/participant?mode=demo&action=lookup') {
        assert.equal(init.headers['X-Serdik'], '127');
        return {
          status: 200,
          ok: true,
          json: async () => ({
            self: { nosis: '127', name: 'Peserta Demo 127', company: 'PT Contoh', group: '2', element: '3', class: 'H', fosterFamily: '1' },
            canReveal: true,
            demo: true
          })
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.match(autoDemo.dom.elements.get('app').innerHTML, /Peserta Demo 322/);
  assert.ok(autoDemo.dom.elements.get('back'));
  autoDemo.dom.elements.get('back').click();
  assert.ok(autoDemo.dom.elements.get('lookup'));
  autoDemo.dom.elements.get('nosis').value = '127';
  autoDemo.dom.elements.get('lookup').onsubmit({ preventDefault() {} });
  await autoDemo.flush();
  assert.match(autoDemo.dom.elements.get('app').innerHTML, /Peserta Demo 127/);

  const fallbackDemo = await runParticipantScript({
    url: 'https://santa.example/truth-demo.html',
    fetchImpl: async url => {
      if (url === '/api/participant?mode=demo&action=me') {
        return {
          status: 200,
          ok: true,
          json: async () => ({ email: 'admin@example.com', nosis: null, self: null, canReveal: true, alreadyOpened: false, demo: true })
        };
      }
      throw new Error('Unexpected fetch: ' + url);
    }
  });
  assert.ok(fallbackDemo.dom.elements.get('lookup'));
});
