import { chromium } from 'playwright';
const url = process.argv[2] || 'http://localhost:5173/';
const out = process.argv[3] || '/tmp/shot.png';
const w = +(process.argv[4] || 800), h = +(process.argv[5] || 360);
const actions = process.argv[6] || '';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('PAGEERROR: ' + e.message));
await page.goto(url);
await page.waitForTimeout(800);
const power = await page.$('.power');
if (power) { await power.click(); await page.waitForTimeout(1200); }
for (const a of actions.split(';').filter(Boolean)) {
  const [cmd, arg] = a.split('=');
  if (cmd === 'click') await page.click(arg);
  else if (cmd === 'wait') await page.waitForTimeout(+arg);
  else if (cmd === 'eval') console.log('EVAL', JSON.stringify(await page.evaluate(arg)));
}
await page.screenshot({ path: out });
console.log(logs.join('\n'));
await browser.close();
