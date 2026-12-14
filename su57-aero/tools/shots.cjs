// Usage: node tools/shots.cjs outDir "name|query" ...   (renders tools/preview.html with query params)
const { chromium } = require('playwright');
const path = require('path');
const http = require('http');
const fs = require('fs');
(async () => {
  const [outDir, ...specs] = process.argv.slice(2);
  fs.mkdirSync(outDir, { recursive: true });
  const root = path.resolve(__dirname);
  const server = http.createServer((req, res) => {
    const f = path.join(root, decodeURIComponent(req.url.split('?')[0]));
    if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : 'text/html' });
    fs.createReadStream(f).pipe(res);
  }).listen(0);
  const port = server.address().port;
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  for (const spec of specs) {
    const [name, query] = spec.split('|');
    await page.goto(`http://localhost:${port}/preview.html?${query || ''}`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, name + '.png') });
    console.log('wrote', name);
  }
  await browser.close();
  server.close();
})();
