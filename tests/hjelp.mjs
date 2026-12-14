// Felles oppsett for testene: starter appen (index.html, app.js, style.css fra repoet) i Chromium
// med falsk klokke og en falsk worker. Ingen nettverkskall går ut – alt svares lokalt.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROXY_HOST = 'spillerkort-proxy.chho84.workers.dev';
const TYPER = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.png': 'image/png' };

// Firebase brukes bare til innlogging og favoritter. Stubben svarer «ikke innlogget».
const FIREBASE_STUB = `
function colRef(){ return { doc: function(){ return { collection: colRef, get: function(){ return Promise.resolve({ exists: false, data: function(){ return {}; } }); } }; }, get: function(){ return Promise.resolve({ docs: [], forEach: function(){} }); } }; }
window.firebase = {
  initializeApp: function(){},
  firestore: Object.assign(function(){ return { collection: colRef }; }, { FieldValue: { serverTimestamp: function(){ return null; } } }),
  auth: Object.assign(function(){ return {
    onAuthStateChanged: function(cb){ setTimeout(function(){ cb(window.__testBruker || null); }, 0); },
    isSignInWithEmailLink: function(){ return false; },
    signOut: function(){ return Promise.resolve(); }
  }; }, { GoogleAuthProvider: function(){} })
};`;

let _browser = null;
export async function nettleser() {
  if (!_browser) _browser = await chromium.launch();
  return _browser;
}
export async function lukkNettleser() {
  if (_browser) await _browser.close();
  _browser = null;
}

/**
 * Åpner appen.
 * @param {object} o
 * @param {string} o.naa      Lokal tid for klokka i nettleseren, f.eks. '2026-11-21T10:00:00'
 * @param {(sti: string, body: object) => any} o.worker  Falsk worker: svarer på /search, /api, /app, /cup2000 …
 * @param {number} [o.bredde] Viewport-bredde (mobil som standard)
 * @param {object} [o.lokal]   localStorage som settes før appen starter ({ nøkkel: verdi })
 * @param {object} [o.bruker]  Innlogget Firebase-bruker ({ displayName, email, photoURL, uid }); uten = ikke innlogget
 * @returns {{ page, kall: Array<{sti, body}>, feil: string[], lukk: () => Promise<void> }}
 */
export async function aapneApp({ naa, worker, bredde = 390, bruker = null, lokal = null }) {
  const b = await nettleser();
  const ctx = await b.newContext({ viewport: { width: bredde, height: 844 }, locale: 'nb-NO', timezoneId: 'Europe/Oslo' });
  const kall = [];
  const feil = [];
  await ctx.route('**/*', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.hostname === 'goodminton.test') {
      let fil = u.pathname === '/' ? '/index.html' : u.pathname;
      if (fil === '/sw.js') return route.fulfill({ status: 404, body: '' });
      const full = path.join(ROT, fil);
      if (!full.startsWith(ROT) || !fs.existsSync(full)) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({ body: fs.readFileSync(full), contentType: TYPER[path.extname(full)] || 'application/octet-stream' });
    }
    if (u.hostname === PROXY_HOST) {
      let body = {};
      try { body = JSON.parse(req.postData() || '{}'); } catch { /* GET */ }
      kall.push({ sti: u.pathname, body });
      let svar;
      try { svar = await worker(u.pathname, body); } catch (e) { feil.push('worker: ' + e.message); svar = { error: e.message }; }
      return route.fulfill({
        status: svar && svar.__status ? svar.__status : 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(svar === undefined ? { d: { Html: '' } } : svar)
      });
    }
    if (u.hostname === 'www.gstatic.com' && u.pathname.includes('firebase')) {
      return route.fulfill({ contentType: 'text/javascript', body: u.pathname.includes('app-compat') ? FIREBASE_STUB : '' });
    }
    if (u.hostname.startsWith('fonts.')) return route.fulfill({ contentType: 'text/css', body: '' });
    if (u.hostname === 'static.cloudflareinsights.com') return route.fulfill({ contentType: 'text/javascript', body: '' });
    return route.abort();
  });
  if (bruker) await ctx.addInitScript((u) => { window.__testBruker = u; }, bruker);
  // Forhåndsutfylt localStorage, f.eks. { sk_varsler: '{"Navn":true}' }
  if (lokal) await ctx.addInitScript((l) => { for (const k in l) localStorage.setItem(k, l[k]); }, lokal);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => feil.push('side: ' + e.message));
  page.on('dialog', (d) => d.dismiss());
  await page.clock.setFixedTime(new Date(naa));
  await page.goto('http://goodminton.test/');
  await page.waitForFunction(() => typeof hent === 'function');
  return { page, kall, feil, lukk: () => ctx.close() };
}

/** Søker opp en spiller og venter til alle turneringskortene er ferdig lastet. */
export async function sok(page, navn, klubb = '') {
  await page.fill('#f-navn', navn);
  await page.fill('#f-klubb', klubb);
  await page.evaluate(() => hent());
  await page.waitForFunction(() => {
    const btn = document.getElementById('hent-btn');
    return btn && !btn.disabled && btn.textContent === 'Søk';
  }, null, { timeout: 15000 });
  // Kampprogram, live-data og sluttresultater hentes etter at kortene er tegnet.
  await page.waitForFunction(() => !/Laster kampprogram|Laster resultater|Henter resultater/.test(document.getElementById('resultat').textContent),
    null, { timeout: 15000 });
  await page.waitForTimeout(300);
}

/** Leser alle turneringskortene i rekkefølge, med påmeldinger og kamper per gren. */
export function lesKort(page) {
  return page.evaluate(() => {
    const t = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const ut = [];
    document.querySelectorAll('#resultat > .sk-tur-kort, #resultat > .sk-nylig-hdr').forEach((sec) => {
      if (sec.classList.contains('sk-nylig-hdr')) { ut.push({ overskrift: t(sec) }); return; }
      const innhold = sec.nextElementSibling && sec.nextElementSibling.classList.contains('sk-t') ? sec.nextElementSibling : null;
      const grener = [];
      if (innhold) {
        let gjeldende = null;
        Array.from(innhold.children).forEach((el) => {
          if (el.classList.contains('sk-row')) {
            gjeldende = { gren: t(el.querySelector('.sk-disc')), makker: t(el.querySelector('.sk-makker')), kamper: [], steder: [] };
            grener.push(gjeldende);
          } else if (el.classList.contains('sk-kamplist') && gjeldende) {
            el.querySelectorAll('.sk-kamp').forEach((k) => gjeldende.kamper.push({
              tid: t(k.querySelector('.sk-kamp-tid')),
              dato: k.getAttribute('data-dato'),
              kampnr: k.getAttribute('data-kampnr'),
              mot: t(k.querySelector('.sk-kamp-mot')),
              res: t(k.querySelector('.sk-kamp-res')),
              neste: k.classList.contains('sk-kamp-next')
            }));
            el.querySelectorAll('.sk-dag-sep').forEach((s) => gjeldende.steder.push({ dato: s.getAttribute('data-dato'), sted: t(s.querySelector('.sk-dag-sted a')) }));
          }
        });
      }
      ut.push({
        tittel: t(sec.querySelector('h3')).replace(/\s*↗$/, ''),
        dager: t(sec.querySelector('.sk-dato-dager')),
        mnd: t(sec.querySelector('.sk-dato-mnd')),
        status: t(sec.querySelector('.sk-tur-pill')),
        arrangor: t(sec.querySelector('.sk-tur-arr')),
        faner: Array.from(sec.querySelectorAll('.sk-faner .sk-fane')).map(t),
        aktivFane: t(sec.querySelector('.sk-fane[aria-selected="true"]')),
        sted: t(sec.querySelector('.sk-tur-sted a')),
        sluttresultat: innhold ? t(innhold.querySelector('.sk-sluttres, [id^="sk-kl-past-"]')) : '',
        grener
      });
    });
    return ut;
  });
}
