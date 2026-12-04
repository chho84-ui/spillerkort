import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Lager PNG-filene i logo/ fra SVG-ikonet og ordmerket. Kjør: node logo/lag-logo.mjs (krever npm install + Playwright-Chromium)
const UT = path.dirname(fileURLToPath(import.meta.url)) + '/';
const b = await chromium.launch();
async function svgPng(fil, px, ut) {
  const p = await b.newPage({ viewport: { width: px, height: px } });
  const svg = fs.readFileSync(UT + fil, 'utf8').replace(/width="512" height="512"/, `width="${px}" height="${px}"`);
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await p.screenshot({ path: UT + ut, omitBackground: true, clip: { x: 0, y: 0, width: px, height: px } });
  await p.close();
}
// Ordmerket: Space Grotesk Bold, fjærball over i-en (samme som i appen)
async function ordmerke(ut, { bg, tekst, ball, b: B = 2400, h: H = 800, no = '', noFarge = '#B4BED0' }) {
  const p = await b.newPage({ viewport: { width: B, height: H } });
  await p.setContent(`<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&display=swap"></head>
  <body style="margin:0;width:${B}px;height:${H}px;display:flex;align-items:center;justify-content:center;background:${bg}">
  <span style="font-family:'Space Grotesk';font-weight:700;font-size:${Math.round(H * 0.38)}px;letter-spacing:-0.035em;line-height:1;color:${tekst};white-space:nowrap">goodm<span style="position:relative;display:inline-block">ı<svg viewBox="0 0 30 30" style="position:absolute;left:50%;top:-0.12em;width:0.32em;height:0.32em;transform:translateX(-35%) rotate(-35deg)"><path d="M10.5 21 4 4h22l-6.5 17Z" fill="none" stroke="${ball}" stroke-width="2.2" stroke-linejoin="round"/><path d="M13 21 10.5 4M17 21l2.5-17M6.5 11h17" stroke="${ball}" stroke-width="1.4"/><circle cx="15" cy="24.5" r="4.5" fill="${ball}"/></svg></span>nton${no ? `<span style="color:${noFarge}">${no}</span>` : ''}</span></body></html>`);
  await p.evaluate(() => document.fonts.ready);
  const fam = await p.evaluate(() => document.fonts.check("700 40px 'Space Grotesk'"));
  if (!fam) throw new Error('Space Grotesk ble ikke lastet');
  await p.screenshot({ path: UT + ut, omitBackground: bg === 'transparent' });
  await p.close();
}
await svgPng('goodminton-ikon.svg', 1024, 'goodminton-profilbilde-1024.png');
await svgPng('goodminton-ikon-transparent.svg', 1024, 'goodminton-ikon-transparent-1024.png');
await ordmerke('goodminton-logo-mork-bakgrunn.png', { bg: '#2A3447', tekst: '#F1F4F9', ball: '#C6F24E' });
await ordmerke('goodminton-logo-transparent-lys-tekst.png', { bg: 'transparent', tekst: '#F1F4F9', ball: '#C6F24E' });
await ordmerke('goodminton-logo-transparent-mork-tekst.png', { bg: 'transparent', tekst: '#0E1626', ball: '#3F7D0A' });
// Profilbilde med navn: logo i midten, til bannere/omslagsbilder (1500×500, f.eks. Facebook/Spond-gruppe)
await ordmerke('goodminton-banner-1500x500.png', { bg: '#2A3447', tekst: '#F1F4F9', ball: '#C6F24E', b: 1500, h: 500 });
// Med adresse: «goodminton.no»
await ordmerke('goodminton-logo-adresse-mork-bakgrunn.png', { bg: '#2A3447', tekst: '#F1F4F9', ball: '#C6F24E', no: '.no', b: 2800 });
await ordmerke('goodminton-logo-adresse-transparent-lys-tekst.png', { bg: 'transparent', tekst: '#F1F4F9', ball: '#C6F24E', no: '.no', b: 2800 });
await ordmerke('goodminton-logo-adresse-transparent-mork-tekst.png', { bg: 'transparent', tekst: '#0E1626', ball: '#3F7D0A', no: '.no', noFarge: '#4A5568', b: 2800 });
await ordmerke('goodminton-banner-adresse-1500x420.png', { bg: '#2A3447', tekst: '#F1F4F9', ball: '#C6F24E', no: '.no', b: 1500, h: 420 });

// Profilbilde med adresse: fjærballen over «goodminton.no», alt innenfor sirkelen (til runde avatarer)
{
  const px = 1024;
  const p = await b.newPage({ viewport: { width: px, height: px } });
  await p.setContent(`<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@700&display=swap"></head>
  <body style="margin:0;width:${px}px;height:${px}px;background:#2A3447;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:34px">
  <svg viewBox="0 0 30 30" style="width:380px;height:380px;margin:-20px 0 -10px 40px;transform:rotate(-35deg)"><path d="M10.5 21 4 4h22l-6.5 17Z" fill="none" stroke="#C6F24E" stroke-width="2" stroke-linejoin="round"/><path d="M13 21 10.5 4M17 21l2.5-17M6.5 11h17" stroke="#C6F24E" stroke-width="1.2"/><circle cx="15" cy="24.5" r="4.5" fill="#C6F24E"/></svg>
  <span style="font-family:'Space Grotesk';font-weight:700;font-size:104px;letter-spacing:-0.03em;line-height:1;color:#F1F4F9">goodminton<span style="color:#B4BED0">.no</span></span>
  </body></html>`);
  await p.evaluate(() => document.fonts.ready);
  if (!(await p.evaluate(() => document.fonts.check("700 40px 'Space Grotesk'")))) throw new Error('Space Grotesk ble ikke lastet');
  await p.screenshot({ path: UT + 'goodminton-profilbilde-adresse-1024.png' });
  await p.close();
}
await b.close();
