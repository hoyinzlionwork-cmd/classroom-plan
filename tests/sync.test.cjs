// Regression tests use the real inline adapter, real AES-GCM, and an isolated store.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {webcrypto} = require('node:crypto');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);

function client(store) {
  const storage = new Map();
  const ctx = vm.createContext({
    TextEncoder, TextDecoder, Uint8Array, crypto: webcrypto, btoa, atob,
    setTimeout: () => 1, clearTimeout: () => {},
    document: {hidden: false, addEventListener() {}}, window: {},
    localStorage: {getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v)},
    fetch: async (_url, options = {}) => {
      if (options.method === 'POST') store.value = options.body;
      return {ok: true, text: async () => store.value};
    }
  });
  vm.runInContext(scripts[0].replace('let started = false;', 'window.tick = cycle; let started = false;'), ctx);
  let snapshot;
  const ready = ctx.window.claude.use('db').then(db => {
    db.collection('items').onSnapshot(s => { snapshot = s; });
    return db;
  });
  return {ready, tick: () => ctx.window.tick(), values: () => snapshot.docs.map(d => ({id: d.id, ...d.data()}))};
}

test('saved templates sync, copies stay independent, legacy item writes preserve them', async () => {
  const store = {value: ''};
  const a = client(store), b = client(store), legacy = client(store);
  const [dbA, dbB, dbOld] = await Promise.all([a.ready, b.ready, legacy.ready]);
  await a.tick(); await b.tick(); await legacy.tick();
  const initial = a.values().filter(it => it.t !== 'template');
  assert.equal(initial.length, 142);
  assert.equal(initial.filter(it => it.t === 'chair').length, 93);
  const template = {t: 'template', name: '模板1', layout: initial, text: '第1組：測試', updatedAt: 1};
  const write = dbA.collection('items').doc('template-one').set(template);
  await a.tick(); await write; await b.tick(); await a.tick();
  assert.equal(b.values().find(it => it.id === 'template-one').text, template.text);
  assert.match(store.value, /^v1\./);
  assert.ok(!store.value.includes('模板1'));
  const copy = JSON.parse(JSON.stringify(template));
  copy.name = '模板1 副本'; copy.layout[0].x += 100;
  const copyWrite = dbB.collection('items').doc('template-copy').set(copy);
  await b.tick(); await copyWrite; await a.tick(); await b.tick();
  assert.equal(a.values().find(it => it.id === 'template-one').layout[0].x, template.layout[0].x);
  assert.equal(a.values().find(it => it.id === 'template-copy').layout[0].x, template.layout[0].x + 100);
  const oldWrite = dbOld.collection('items').doc('s013').set({...initial.find(it => it.id === 's013'), x: 100});
  await legacy.tick(); await oldWrite; await a.tick();
  assert.equal(a.values().filter(it => it.t === 'template').length, 2);
  assert.equal(a.values().find(it => it.id === 's013').x, 100);
});

test('bulk movement and independent template creation from two clients survive merging', async () => {
  const store = {value: ''}, a = client(store), b = client(store);
  const [dbA, dbB] = await Promise.all([a.ready, b.ready]);
  await a.tick(); await b.tick();
  const before = a.values();
  const group = before.filter(it => ['s013', 's014', 's015', 's016'].includes(it.id));
  const writes = group.map(it => dbA.collection('items').doc(it.id).set({...it, x: it.x + 50, y: it.y + 20}));
  const other = dbB.collection('items').doc('template-concurrent').set({t: 'template', name: '模板2', layout: before, text: ''});
  await a.tick(); await b.tick(); await a.tick(); await b.tick();
  await Promise.all([...writes, other]);
  for (const it of group) {
    const received = b.values().find(n => n.id === it.id);
    assert.equal(received.x, it.x + 50);
    assert.equal(received.y, it.y + 20);
  }
  assert.ok(a.values().find(it => it.id === 'template-concurrent'));
  const reopened = client(store); await reopened.ready; await reopened.tick();
  assert.equal(reopened.values().filter(it => it.t === 'template').length, 1);
});

test('both inline scripts parse', () => {
  for (const script of scripts) new vm.Script(script);
});
