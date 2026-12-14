// Headless smoke test of the built page (out/index.html): loads it over a local
// HTTP server, waits for the first solution, visits every panel, exercises a few
// controls and an export, and writes screenshots to out/shots/.
// Usage: node tools/smoke.cjs [--quick]
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'out/index.html'));
const shots = path.join(root, 'out/shots');
fs.mkdirSync(shots, { recursive: true });
const quick = process.argv.includes('--quick');

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const problems = [];
  const run = async (name, { width, height, scheme, actions }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 1, acceptDownloads: true });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') problems.push(`[${name}] console.${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`[${name}] pageerror: ${e.message}`));
    const t0 = Date.now();
    await page.goto(url);
    await page.waitForFunction(() => {
      const t = document.querySelector('#hudCoef');
      return t && /CL/.test(t.textContent);
    }, null, { timeout: 120000 });
    console.log(`${name}: first solution after ${Date.now() - t0} ms; ${await page.textContent('#hudRegime')} | ${await page.textContent('#hudCoef')}`);
    await page.waitForTimeout(2500);
    if (actions) await actions(page, name);
    await page.screenshot({ path: path.join(shots, `${name}.png`) });
    await ctx.close();
  };

  await run('desktop-light', {
    width: 1440, height: 900, scheme: 'light', actions: async (page, name) => {
      for (const tab of quick ? [] : ['controls', 'layers', 'inspect', 'data', 'export', 'notes']) {
        await page.click(`#tabs button[data-tab=${tab}]`);
        await page.waitForTimeout(tab === 'data' ? 6000 : 700);
        await page.screenshot({ path: path.join(shots, `${name}-${tab}.png`) });
      }
      if (quick) return;
      // full-page capture of the data pane (charts)
      await page.click('#tabs button[data-tab=data]');
      await page.waitForTimeout(1500);
      // let the panel grow so the element capture is not clipped by its scroll container
      await page.evaluate(() => {
        document.querySelector('.app').style.height = 'auto';
        document.querySelector('.panes').style.overflow = 'visible';
      });
      await page.waitForTimeout(800);
      const pane = await page.$('#pane-data');
      await pane.screenshot({ path: path.join(shots, `${name}-data-pane.png`) });
      await page.evaluate(() => {
        document.querySelector('.app').style.height = '';
        document.querySelector('.panes').style.overflow = '';
      });
      // layers: slice + supersonic shock check
      await page.click('#tabs button[data-tab=layers]');
      await page.check('#sl-on');
      await page.waitForTimeout(4000);
      await page.screenshot({ path: path.join(shots, `${name}-slice.png`) });
      await page.click('#tabs button[data-tab=flight]');
      await page.fill('#mach-n', '1.6');
      await page.press('#mach-n', 'Enter');
      await page.fill('#alpha-n', '3');
      await page.press('#alpha-n', 'Enter');
      await page.waitForTimeout(6000);
      console.log(`  supersonic: ${await page.textContent('#hudRegime')} | ${await page.textContent('#hudCoef')}`);
      await page.screenshot({ path: path.join(shots, `${name}-supersonic.png`) });
      // export a clean STL through the standalone download path
      await page.click('#tabs button[data-tab=export]');
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('text=STL')]);
      const p = path.join(shots, dl.suggestedFilename());
      await dl.saveAs(p);
      console.log(`  export: ${dl.suggestedFilename()} ${(fs.statSync(p).size / 1048576).toFixed(2)} MB; ${await page.textContent('#pane-export .kv')}`);
      fs.unlinkSync(p);
    },
  });
  if (!quick) {
    await run('desktop-dark', { width: 1440, height: 900, scheme: 'dark' });
    await run('tablet-700', { width: 700, height: 1000, scheme: 'light' });
    await run('phone-400', {
      width: 400, height: 860, scheme: 'dark', actions: async (page, name) => {
        await page.click('#tabs button[data-tab=layers]');
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(shots, `${name}-full.png`), fullPage: true });
      },
    });
  }
  await browser.close();
  server.close();
  console.log(problems.length ? `PROBLEMS (${problems.length}):\n` + problems.slice(0, 40).join('\n') : 'no console errors');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
