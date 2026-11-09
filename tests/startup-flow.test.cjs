// Synthetic startup and bridge-contract checks. Requires jsdom via NODE_PATH.
// These fixtures never connect a VPN or contact an account service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM, VirtualConsole } = require('jsdom');
const html = fs.readFileSync('frontend/dist/index.html', 'utf8');
const app = fs.readFileSync('frontend/dist/app.js', 'utf8');
const bridge = fs.readFileSync('frontend/dist/bridge.js', 'utf8');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const snapshot = (platform, loggedIn) => ({ platform, loggedIn, email: loggedIn ? 'fixture@example.invalid' : '', status: 'disconnected', settings: { mode: 'proxy', tls_split: 'auto', apps: [] }, features: { proxyMode: true }, accounts: [] });

function fixture() {
  const faults = [], vc = new VirtualConsole();
  vc.on('jsdomError', error => faults.push(error.message));
  const dom = new JSDOM(html, { url: 'https://fixture.invalid/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  const w = dom.window;
  w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  w.localStorage.setItem('zeus.locale', 'en');
  const realTimeout = w.setTimeout.bind(w);
  // Accelerate only startup timers, not the application source or other timing.
  w.setTimeout = (fn, ms, ...args) => realTimeout(fn, ms === 15000 ? 45 : ms === 250 ? 20 : ms, ...args);
  return { dom, w, faults, $: s => w.document.querySelector(s) };
}
function run(f) { f.w.eval(bridge); f.w.eval(app); }
function desktop(f, loggedIn, getSnapshot) {
  const events = {}, calls = [];
  const state = snapshot('windows', loggedIn);
  const backend = {
    GetSnapshot: getSnapshot || (async () => state),
    GetServers: async () => [], GetUsage: async () => [], GetAppUsage: async () => [],
    StartWebLogin: async () => calls.push('StartWebLogin'),
    Connect: async () => calls.push('Connect'),
  };
  f.w.go = { main: { App: new Proxy(backend, { get: (o, key) => o[key] || (async () => null) }) } };
  f.w.runtime = { EventsOn(name, cb) { (events[name] ||= []).push(cb); }, WindowMinimise() {}, Quit() {} };
  return { events, calls, state };
}
async function missingBridgeAndLateRecovery() {
  const f = fixture(); let now = 1000; f.w.Date.now = () => now;
  try {
    run(f); now += 9000; await wait(90);
    assert.equal(f.$('#intro-screen').hidden, false);
    assert.equal(f.$('#intro-error').hidden, false);
    assert.match(f.$('#intro-error-message').textContent, /connection is not ready/i);
    assert.equal(f.$('#app-shell').hidden, true, 'no simulated dashboard');
    const api = desktop(f, true); await wait(120);
    assert.equal(f.$('#intro-screen').hidden, true, 'late bridge recovers automatically');
    assert.equal(f.$('#app-shell').hidden, false);
    assert.equal(api.events.state.length, 1);
    assert.deepEqual(f.faults, []);
  } finally { f.dom.window.close(); }
}
async function delayedBinding() {
  const f = fixture();
  try {
    const api = desktop(f, true); const ready = f.w.go.main.App;
    delete f.w.go.main.App; run(f); await wait(30);
    assert.equal(f.$('#intro-error').hidden, true);
    f.w.go.main.App = ready; await wait(100);
    assert.equal(f.$('#app-shell').hidden, false, 'wait for actual App binding');
    assert.equal(api.events.state.length, 1);
    assert.deepEqual(f.faults, []);
  } finally { f.dom.window.close(); }
}
async function snapshotTimeoutAndRetry() {
  const f = fixture(); let resolveFirst; let attempts = 0;
  try {
    const api = desktop(f, false, () => ++attempts === 1 ? new Promise(resolve => { resolveFirst = resolve; }) : Promise.resolve(snapshot('windows', false)));
    run(f); await wait(100);
    assert.equal(f.$('#intro-error').hidden, false);
    assert.match(f.$('#intro-error-message').textContent, /did not answer in time/i);
    f.$('#intro-retry').click(); await wait(100);
    assert.equal(f.$('#intro-screen').hidden, true);
    assert.equal(f.$('#login-view').hidden, false);
    assert.equal(f.$('#app-shell').hidden, true);
    resolveFirst(snapshot('windows', true)); await wait(40);
    assert.equal(f.$('#app-shell').hidden, true, 'late stale response cannot bypass login');
    assert.equal(api.events.state.length, 1, 'retry does not duplicate subscriptions');
    assert.deepEqual(f.faults, []);
  } finally { f.dom.window.close(); }
}
async function desktopLoginAndNavigation() {
  const f = fixture();
  try {
    const api = desktop(f, false); run(f); await wait(80);
    assert.equal(f.$('#login-view').hidden, false);
    f.$('#login-web').click(); await wait(40);
    assert.deepEqual(api.calls, ['StartWebLogin']);
    api.events.state[0](snapshot('windows', true)); await wait(40);
    assert.equal(f.$('#app-shell').hidden, false);
    assert.equal(f.$('#login-view').hidden, true);
    f.$('button.nav-link[data-screen="settings"]').click();
    assert.equal(f.$('#screen-settings').hidden, false);
    f.$('button.nav-link[data-screen="home"]').click();
    f.$('#orb').click(); await wait(40);
    assert.deepEqual(api.calls, ['StartWebLogin', 'Connect']);
    assert.equal(f.$('#orb').dataset.status, 'disconnected', 'UI does not fabricate connection');
    assert.deepEqual(f.faults, []);
  } finally { f.dom.window.close(); }
}
async function mobileBridge(platform) {
  const f = fixture(), calls = [], state = snapshot(platform, false);
  const receive = raw => {
    const msg = JSON.parse(raw); calls.push(msg.method);
    const values = { GetSnapshot: state, GetServers: [], GetUsage: [], GetAppUsage: [], Login: { step: 'done' }, Connect: null };
    f.w.setTimeout(() => {
      if (msg.method === 'Login') f.w.__zeus.emit('state', JSON.stringify(snapshot(platform, true)));
      f.w.__zeus.resolve(msg.id, true, JSON.stringify(values[msg.method] === undefined ? null : values[msg.method]));
    }, 0);
  };
  if (platform === 'android') f.w.ZeusAndroid = { post: receive };
  else f.w.webkit = { messageHandlers: { zeus: { postMessage: receive } } };
  try {
    run(f); await wait(100);
    assert.equal(f.$('#login-view').hidden, false, platform + ' login');
    f.$('#login-email').value = 'fixture@example.invalid'; f.$('#login-password').value = 'fixture';
    f.$('#login-direct-go').click(); await wait(100);
    assert.ok(calls.includes('Login'));
    assert.equal(f.$('#app-shell').hidden, false, platform + ' opens dashboard on real state event');
    f.$('button.nav-link[data-screen="locations"]').click();
    assert.equal(f.$('#screen-locations').hidden, false);
    f.$('button.nav-link[data-screen="home"]').click(); f.$('#orb').click(); await wait(40);
    assert.ok(calls.includes('Connect')); assert.equal(f.$('#orb').dataset.status, 'disconnected');
    assert.deepEqual(f.faults, []);
  } finally { f.dom.window.close(); }
}
(async () => {
  await missingBridgeAndLateRecovery(); await delayedBinding(); await snapshotTimeoutAndRetry();
  await desktopLoginAndNavigation(); await mobileBridge('android'); await mobileBridge('ios');
  console.log('PASS synthetic startup timeout/retry, desktop navigation, Android and iOS bridge flows');
})().catch(error => { console.error(error); process.exitCode = 1; });
