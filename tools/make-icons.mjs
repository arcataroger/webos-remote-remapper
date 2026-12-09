// Renders the app icons from a picture of the remote (the top of it, tilted, with
// one button lit), with Playwright's Chromium. Run by deploy.sh with LG's MR25
// illustration pulled from the TV; the results go to build/icons/ (git-ignored).
//   node tools/make-icons.mjs <remote.png> [outDir]
// Without a picture: node tools/make-icons.mjs --default  (writes assets/, the
// neutral icons that ship in the repo).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (e) {
  const globalRoot = execSync('npm root -g').toString().trim();
  ({ chromium } = require(path.join(globalRoot, 'playwright')));
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const arg = process.argv[2];
const useDefault = arg === '--default';
const outDir = useDefault ? path.join(root, 'assets') : path.resolve(process.argv[3] || path.join(root, 'build/icons'));
if (!arg) {
  console.error('usage: node tools/make-icons.mjs <remote.png> [outDir] | --default');
  process.exit(2);
}
const img = useDefault ? null : fs.readFileSync(arg).toString('base64');
fs.mkdirSync(outDir, { recursive: true });

const NEUTRAL = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 100 100">
<rect width="100" height="100" rx="22" fill="#16181d"/>
<rect x="34" y="12" width="32" height="76" rx="14" fill="#2a2c31" stroke="#4a4e57" stroke-width="2"/>
<circle cx="50" cy="24" r="4.5" fill="#c62828"/>
<circle cx="50" cy="44" r="10" fill="none" stroke="#4da3ff" stroke-width="3.5"/>
<circle cx="50" cy="44" r="3.5" fill="#4da3ff"/>
<rect x="40" y="62" width="20" height="5" rx="2.5" fill="#ffb74d"/>
<rect x="40" y="71" width="20" height="5" rx="2.5" fill="#6b7080"/>
<path d="M70 30 l10 0 m-4 -4 l4 4 -4 4" stroke="#ffb74d" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
<path d="M30 58 l-10 0 m4 -4 l-4 4 4 4" stroke="#ffb74d" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const browser = await chromium.launch();
for (const [name, s] of [['icon-remote.png', 80], ['largeIcon-remote.png', 130]]) {
  const page = await browser.newPage({ viewport: { width: s, height: s } });
  if (useDefault) {
    await page.setContent(`<html><body style="margin:0;background:transparent">${NEUTRAL(s)}</body></html>`);
    await page.locator('svg').screenshot({ path: path.join(outDir, name), omitBackground: true });
    continue;
  }
  await page.setContent(`<html><body style="margin:0;background:transparent"><canvas id="c" width="${s}" height="${s}"></canvas></body></html>`);
  await page.evaluate(async ({ img, s }) => {
    const im = new Image();
    im.src = 'data:image/png;base64,' + img;
    await im.decode();
    const c = document.getElementById('c'), g = c.getContext('2d');
    g.beginPath(); g.roundRect(0, 0, s, s, s * 0.22); g.fillStyle = '#16181d'; g.fill(); g.clip();
    // the top of the remote (power to the rocker), tilted, running off the bottom edge
    const w = im.width, srcH = Math.round(w * 2.08), scale = (s * 1.05) / srcH;
    const place = () => { g.translate(s * 0.53, s * 0.1); g.rotate(-12 * Math.PI / 180); };
    g.save(); place();
    g.imageSmoothingQuality = 'high';
    g.drawImage(im, 0, 0, w, srcH, -(w / 2) * scale, 0, w * scale, srcH * scale);
    g.restore();
    // one button lit in the app's accent colour (the AI button on the MR25)
    g.save(); place();
    g.beginPath(); g.arc(-0.5 * scale, (w * 0.722) * scale, (w * 0.116) * scale, 0, Math.PI * 2);
    g.lineWidth = Math.max(2, s * 0.03); g.strokeStyle = '#4da3ff'; g.stroke();
    g.restore();
  }, { img, s });
  await page.locator('#c').screenshot({ path: path.join(outDir, name), omitBackground: true });
}
await browser.close();
console.log('icons written to ' + outDir);
