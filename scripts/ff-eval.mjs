// Quick debug: drive Marionette on port given by argv, run a script against the page.
import net from 'node:net';

const PORT = Number(process.argv[2] ?? 2829);
const BASE = process.argv[3] ?? 'http://127.0.0.1:4173/';
const SCRIPT = process.argv[4] ?? 'return document.title;';

function connect() {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(PORT, '127.0.0.1');
    let buf = Buffer.alloc(0);
    const waiters = [];
    let greeted = false;
    let id = 0;
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      while (true) {
        const colon = buf.indexOf(':');
        if (colon < 0) break;
        const len = Number(buf.slice(0, colon).toString());
        if (buf.length < colon + 1 + len) break;
        const msg = JSON.parse(buf.slice(colon + 1, colon + 1 + len).toString());
        buf = buf.slice(colon + 1 + len);
        if (!greeted) {
          greeted = true;
          resolve({
            send: (command, params = {}) =>
              new Promise((res) => {
                const msgId = ++id;
                waiters.push(res);
                const payload = JSON.stringify([0, msgId, command, params]);
                sock.write(`${Buffer.byteLength(payload)}:${payload}`);
              }),
          });
        } else if (waiters.length > 0) waiters.shift()(msg);
      }
    });
    sock.on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { send } = await connect();
await send('WebDriver:NewSession', { capabilities: { alwaysMatch: {} } });
await send('WebDriver:Navigate', { url: BASE });
await sleep(1500);
let r = await send('WebDriver:ExecuteScript', { script: SCRIPT, args: [] });
console.log(JSON.stringify(r[3]?.value ?? r[3], null, 2));
const shotPath = process.argv[5];
if (shotPath) {
  await sleep(800);
  const shot = await send('WebDriver:TakeScreenshot', {});
  const fs = await import('node:fs');
  fs.writeFileSync(shotPath, Buffer.from(shot[3]?.value ?? shot[3], 'base64'));
  console.log('screenshot saved:', shotPath);
}
process.exit(0);
