/* Скриншот страницы через Chrome DevTools Protocol.
   Никаких зависимостей: Node 24 + встроенный WebSocket.
   usage: node shot.js <url> <out.png> [waitMs] [jsBeforeShot] */
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');

const CHROME = process.env.LOCALAPPDATA +
  '\\ms-playwright\\chromium-1148\\chrome-win\\chrome.exe';
const PORT = 9333;
const URL = process.argv[2] || 'file:///D:/Users/EvGeN/Desktop/un/index.html';
const OUT = process.argv[3] || 'shot.png';
const WAIT = Number(process.argv[4] || 2500);
const PRE = process.argv[5] || '';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function getJson(path) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: PORT, path }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

(async () => {
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    '--disable-dev-shm-usage', '--hide-scrollbars',
    '--remote-debugging-port=' + PORT,
    '--window-size=1440,900',
    'about:blank'
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await getJson('/json/list');
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch (e) { /* ещё не поднялся */ }
    await sleep(200);
  }
  if (!target) { console.error('chrome не отвечает'); chrome.kill(); process.exit(1); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const logs = [];
  const errors = [];

  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
      return;
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(msg.params.type + ': ' + msg.params.args.map(a =>
        a.value !== undefined ? a.value : a.description).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.text + ' ' +
        (msg.params.exceptionDetails.exception || {}).description);
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      errors.push(msg.params.entry.text);
    }
  });

  const send = (method, params) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });

  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: URL });
  await sleep(1200);

  if (PRE) {
    try {
      const r = await send('Runtime.evaluate', {
        expression: PRE, awaitPromise: true, returnByValue: true
      });
      if (r.result && r.result.value !== undefined) {
        console.log('pre-script =>', JSON.stringify(r.result.value));
      }
      if (r.exceptionDetails) console.error('pre-script error:', r.exceptionDetails.text);
    } catch (e) { console.error('pre-script failed', e.message); }
    await sleep(WAIT);
  } else {
    await sleep(WAIT);
  }

  const state = await send('Runtime.evaluate', {
    expression: 'window.__evo ? JSON.stringify(window.__evo.state()) : "нет хука"',
    returnByValue: true
  });
  console.log('state =>', state.result.value);

  const FRAMES = Number(process.argv[6] || 1);
  const INTERVAL = Number(process.argv[7] || 300);
  for (let f = 1; f <= FRAMES; f++) {
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const path = FRAMES > 1 ? OUT.replace(/\.png$/, '') + '-' + f + '.png' : OUT;
    fs.writeFileSync(path, Buffer.from(shot.data, 'base64'));
    console.log('saved', path);
    if (f < FRAMES) await sleep(INTERVAL);
  }

  if (errors.length) console.log('ОШИБКИ:\n' + errors.join('\n'));
  else console.log('ошибок в консоли нет');
  if (logs.length) console.log('логи:', logs.slice(0, 10).join(' | '));

  ws.close();
  chrome.kill();
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
