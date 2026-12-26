import { spawn } from 'node:child_process';
let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch {
  const { execSync } = await import('node:child_process');
  const hint = process.env.PLAYWRIGHT_CORE || '';
  if (hint) ({ chromium } = await import(hint));
  else {
    const p = execSync("find ~/.npm/_npx -name package.json -path '*playwright-core/package.json' 2>/dev/null | head -1", {encoding:'utf8'}).trim();
    if (!p) throw new Error('playwright-core not found; install it or set PLAYWRIGHT_CORE');
    const dir = p.replace(/\/package.json$/, '');
    ({ chromium } = await import(dir + '/index.mjs'));
  }
}
import process from 'node:process';

const PORT = 19190;
const BASE = `http://127.0.0.1:${PORT}/call`;
const PASSWORD = 'super-secret-host-password';

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitForHealth(url, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url); if (r.ok) return; } catch {}
    await wait(200);
  }
  throw new Error('server did not become healthy');
}

const env = {
  ...process.env,
  PORT: String(PORT),
  HOST: '127.0.0.1',
  BASE_PATH: '/call',
  PUBLIC_URL: BASE,
  HOST_PASSWORD: PASSWORD,
  SESSION_SECRET: '0123456789012345678901234567890123456789',
  TURN_SECRET: '0123456789012345678901234567890123456789',
  COOKIE_SECURE: 'false',
};
const server = spawn(process.execPath, ['app/server.js'], { cwd: process.cwd(), env, stdio: ['ignore', 'pipe', 'pipe'] });
server.stdout.on('data', (d) => process.stdout.write(String(d)));
server.stderr.on('data', (d) => process.stderr.write(String(d)));

let browser;
try {
  await waitForHealth(`${BASE}/healthz`);
  const fs = await import('node:fs');
  const executablePath = process.env.CHROMIUM_PATH || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const launchOpts = { headless: true, args: ['--no-sandbox'] };
  if (executablePath) launchOpts.executablePath = executablePath;
  browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (msg) => { if (msg.type() === 'error') pageErrors.push(`console:${msg.text()}`); });

  // Public page loads and can create one room
  await page.goto(`${BASE}/host`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#publicCreateRoomBtn');
  await page.click('#publicCreateRoomBtn');
  await page.waitForSelector('#publicRoomInfo:not([hidden]) article.room-item', { timeout: 5000 });
  const linkValue = await page.inputValue('#publicRoomInfo .copyrow__input');
  if (!linkValue.includes('/j/')) throw new Error('room link not rendered');
  const openHref = await page.getAttribute('#publicRoomInfo a.btn--primary', 'href');
  if (!openHref || !openHref.includes('/room?roomId=')) throw new Error('open room link missing');

  // second click should be blocked by UI state (button disabled) / server 409 handled
  const disabled = await page.isDisabled('#publicCreateRoomBtn');
  if (!disabled) throw new Error('create button should be disabled after room created');

  // Admin login
  await page.fill('#passwordInput', PASSWORD);
  await page.click('#loginSubmit');
  await page.waitForSelector('#dashboardView:not([hidden])', { timeout: 5000 });
  await page.waitForSelector('#roomsList .room-item', { timeout: 5000 });
  const adminOpen = await page.getAttribute('#roomsList a.btn--primary', 'href');
  if (!adminOpen || !adminOpen.includes('/room?roomId=')) throw new Error('admin open link missing');

  // Admin can open room page
  await page.click('#roomsList a.btn--primary');
  await page.waitForURL(/\/room\?roomId=/, { timeout: 5000 });
  await page.waitForSelector('#chatInput', { timeout: 10000 });
  const hasRoomUi = await page.evaluate(() => {
    const t = document.body.innerText || '';
    return t.includes('Комната') && !!document.querySelector('#chatInput');
  });
  if (!hasRoomUi) throw new Error('room page UI missing');

  const badErrors = pageErrors.filter((e) => !e.includes('favicon') && !e.includes('ERR_ABORTED') && !e.includes('net::'));
  if (badErrors.length) {
    console.error('PAGE ERRORS:\n' + badErrors.join('\n'));
    process.exit(1);
  }
  console.log('SMOKE OK');
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill('SIGTERM');
}
