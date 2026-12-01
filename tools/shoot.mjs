// Screenshot + smoke-test driver for Duskwood. Headless Chrome over CDP with
// Node's built-in WebSocket — no npm packages. Usage:
//   node tools/shoot.mjs <port> <shot-name> <query> <out.jpg> <width> <height>
//   node tools/shoot.mjs --smoke <port>
import { execFile, spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const CHROME = `${process.env.HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
const DEBUG_PORT = 9333;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function getTarget(port) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(300);
  }
  throw new Error('no CDP target');
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) this.events.push(msg);
    };
  }
  async call(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    const p = new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.ws.send(JSON.stringify({ id, method, params }));
    return p;
  }
  async evalJs(expr) {
    const r = await this.call('Runtime.evaluate', { expression: expr, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  }
  async key(type, key, code, keyCode) {
    await this.call('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  }
  async press(key, code, keyCode) {
    await this.key('keyDown', key, code, keyCode);
    await this.key('keyUp', key, code, keyCode);
  }
  errors() {
    return this.events.filter((e) =>
      (e.method === 'Runtime.exceptionThrown') ||
      (e.method === 'Log.entryAdded' && e.params?.entry?.level === 'error') ||
      (e.method === 'Runtime.consoleAPICalled' && e.params?.type === 'error'));
  }
}

async function launchChrome() {
  const chrome = execFile(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
    `--remote-debugging-port=${DEBUG_PORT}`, '--window-size=1280,800', 'about:blank',
  ], () => {});
  const target = await getTarget(DEBUG_PORT);
  const cdp = new CDP(target.webSocketDebuggerUrl);
  await cdp.call('Runtime.enable');
  await cdp.call('Log.enable');
  await cdp.call('Page.enable');
  return { chrome, cdp };
}

async function shot(port, name, query, out, width, height) {
  const { chrome, cdp } = await launchChrome();
  try {
    await cdp.call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await cdp.call('Page.navigate', { url: `http://127.0.0.1:${port}/index.html${query}` });
    await sleep(2500);
    const ready = await cdp.evalJs('!!window.__ready');
    const state = await cdp.evalJs('window.__game ? JSON.stringify({phase: window.__game.phase, day: window.__game.day, hp: window.__game.health, hunger: window.__game.hunger, inv: window.__game.inv, built: window.__game.built, wolves: window.__game.wolves, tod: window.__game.timeOfDay}) : "no-game"');
    const shotRes = await cdp.call('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
    writeFileSync(out, Buffer.from(shotRes.data, 'base64'));
    const errs = cdp.errors();
    console.log(JSON.stringify({ shot: name, ready, state: JSON.parse(state), errors: errs.length, out }));
    if (errs.length) console.log(JSON.stringify(errs.slice(0, 5)));
  } finally {
    chrome.kill('SIGKILL');
  }
}

async function smoke(port) {
  const { chrome, cdp } = await launchChrome();
  try {
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await cdp.call('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?seed=1` });
    await sleep(2000);
    const before = await cdp.evalJs('JSON.stringify({phase: window.__game.phase, x: window.__game.player.x})');
    await cdp.press('Enter', 'Enter', 13);
    await sleep(400);
    // Walk right for a second.
    await cdp.key('keyDown', 'd', 'KeyD', 68);
    await sleep(1000);
    await cdp.key('keyUp', 'd', 'KeyD', 68);
    const afterWalk = await cdp.evalJs('JSON.stringify({phase: window.__game.phase, x: window.__game.player.x, hp: window.__game.health})');
    // Gather: teleport-free — just press E near whatever is close, then check inventory changes over 3s of holding E.
    await cdp.key('keyDown', 'e', 'KeyE', 69);
    await sleep(3000);
    await cdp.key('keyUp', 'e', 'KeyE', 69);
    const afterGather = await cdp.evalJs('JSON.stringify({inv: window.__game.inv, hp: window.__game.health, hunger: window.__game.hunger})');
    const errs = cdp.errors();
    console.log(JSON.stringify({ smoke: true, before: JSON.parse(before), afterWalk: JSON.parse(afterWalk), afterGather: JSON.parse(afterGather), errors: errs.length }));
    if (errs.length) console.log(JSON.stringify(errs.slice(0, 5)));
  } finally {
    chrome.kill('SIGKILL');
  }
}

const args = process.argv.slice(2);
if (args[0] === '--smoke') await smoke(Number(args[1]));
else {
  const [port, name, query, out, width, height] = args;
  await shot(Number(port), name, query, out, Number(width), Number(height));
}
