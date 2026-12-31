// Kampdag-testene: søker opp spilleren i verden.mjs på ulike tidspunkter gjennom helgen og sjekker
// det brukeren ser. Kjør med `npm test`.
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { aapneApp, sok, lesKort, lukkNettleser } from './hjelp.mjs';
import { SPILLER, lagWorker } from './kampdag/verden.mjs';

after(lukkNettleser);

/**
 * Åpner appen på et tidspunkt, søker opp spilleren og gir kortene. Feiler på JavaScript-feil i siden.
 * Ved feil lagres et skjermbilde av hele siden i tests/skjermbilder/.
 */
async function kampdag(naa, fn) {
  const app = await aapneApp({ naa, worker: lagWorker(naa) });
  try {
    await sok(app.page, SPILLER.navn, SPILLER.klubb);
    const kort = await lesKort(app.page);
    await fn({ ...app, kort });
    assert.deepEqual(app.feil, [], 'JavaScript-feil i appen');
  } catch (e) {
    const navn = naa.replace(/[^0-9]/g, '') + '-' + Date.now();
    await app.page.screenshot({ path: `tests/skjermbilder/${navn}.png`, fullPage: true }).catch(() => {});
    e.message += `\n  (skjermbilde: tests/skjermbilder/${navn}.png)`;
    throw e;
  } finally {
    await app.lukk();
  }
}

const finn = (kort, tittel) => {
  const k = kort.find((x) => x.tittel === tittel);
  assert.ok(k, `fant ikke kortet «${tittel}». Kort: ${kort.map((x) => x.tittel || x.overskrift).join(', ')}`);
  return k;
};
const gren = (kort, navn) => {
  const g = kort.grener.find((x) => x.gren === navn);
  assert.ok(g, `fant ikke grenen «${navn}» i ${kort.tittel}. Grener: ${kort.grener.map((x) => x.gren).join(', ')}`);
  return g;
};
const kampnr = (g) => g.kamper.map((k) => k.kampnr);
// Neste kamp markeres per turnering – her i Haugerud Cup (Vestlandsmesterskapet har sin egen).
const neste = (kort, tittel = 'Haugerud Cup 2026') => finn(kort, tittel).grener.flatMap((g) => g.kamper.filter((k) => k.neste).map((k) => k.kampnr));
const stedPaaDag = (g, dato) => g.steder.filter((s) => s.dato === dato).map((s) => s.sted);

describe('Søkeresultatet', () => {
  it('viser pågående, kommende og nylig spilte turneringer i riktig rekkefølge', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    assert.deepEqual(kort.map((k) => k.tittel || k.overskrift),
      ['Haugerud Cup 2026', 'Vestlandsmesterskapet 2026', 'Nyttårscup 2027', 'Nylig spilt', 'Bergen Open 2026']);
  }));

  it('tar ikke med turneringer uten påmelding eller som sluttet for mer enn 7 dager siden', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const titler = kort.map((k) => k.tittel);
    assert.ok(!titler.includes('Fana Cup'), 'Fana Cup (ikke påmeldt) skal ikke vises');
    assert.ok(!titler.includes('Os Open'), 'Os Open (ferdig 1. nov) skal ikke vises');
  }));
});

describe('Turneringskortene', () => {
  it('pågående turnering: datoblokk, Pågår, arrangør og fanene Mine/Live/Resultater/Program', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.equal(t.dager, '21–22');
    assert.equal(t.mnd, 'nov');
    assert.equal(t.status, 'Pågår');
    assert.equal(t.arrangor, 'Haugerud');
    assert.deepEqual(t.faner, ['Mine', 'Live', 'Resultater', 'Program']);
    assert.equal(t.aktivFane, 'Mine');
  }));

  it('kommende turnering: «Om 7 dager» og Program når programmet er publisert', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Vestlandsmesterskapet 2026');
    assert.equal(t.dager, '28–29');
    assert.equal(t.status, 'Om 7 dager');
    assert.equal(t.arrangor, 'Sotra');
    assert.deepEqual(t.faner, ['Mine', 'Program']);
  }));

  it('ferdig turnering: Ferdig, Resultatliste og spillerens plassering', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Bergen Open 2026');
    assert.equal(t.status, 'Ferdig');
    assert.deepEqual(t.faner, ['Mine', 'Resultatliste']);
    assert.match(t.sluttresultat, /Damesingle.*#2/);
  }));
});

describe('Klasser og endringer i klasser', () => {
  it('hver kamp havner under riktig påmelding, også med samme gren i to klasser', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.deepEqual(t.grener.map((g) => g.gren),
      ['Damesingle U15 A', 'Damedouble U15 A', 'Mixeddouble U15 A', 'Damesingle U17 A']);
    assert.deepEqual(kampnr(gren(t, 'Damesingle U15 A')), ['12', '34', '56', '80']);
    assert.deepEqual(kampnr(gren(t, 'Damesingle U17 A')), ['61', '66']);
  }));

  it('sammenslått double (Herredouble i cup2000) havner under Damedouble', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.deepEqual(kampnr(gren(t, 'Damedouble U15 A')), ['20', '40']);
  }));

  it('mixed flyttet til en annen klasse (U15 X) havner under Mixeddouble', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.deepEqual(kampnr(gren(t, 'Mixeddouble U15 A')), ['50']);
  }));

  it('jenter i «Herresingle» havner under Damesingle, og kamper uten påmelding får egen gren', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    const t = finn(kort, 'Vestlandsmesterskapet 2026');
    assert.deepEqual(kampnr(gren(t, 'Damesingle U17 B')), ['3']);
    const ekstra = gren(t, 'Herredouble U17 B');
    assert.equal(ekstra.makker, 'fra kampprogrammet');
    assert.deepEqual(kampnr(ekstra), ['9']);
  }));

  it('kommende turnering markerer sin egen første kamp som neste', () => kampdag('2026-11-21T10:00:00', ({ kort }) => {
    assert.deepEqual(neste(kort, 'Vestlandsmesterskapet 2026'), ['3']);
  }));

  it('resultater vises med seier og tap etter hvert som kampene er spilt', () => kampdag('2026-11-21T12:00:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    const ds = gren(t, 'Damesingle U15 A').kamper;
    assert.equal(ds[0].res, '21-15 21-18');
    assert.equal(ds[1].res, '18-21 21-19 15-21');
    assert.equal(ds[2].res, '', 'kamp 56 er ikke spilt kl. 12');
  }));
});

describe('Neste kamp gjennom dagen', () => {
  it('kl. 12:30: kamp 40 (12:00) er forsinket og fortsatt neste', () => kampdag('2026-11-21T12:30:00', ({ kort }) => {
    assert.deepEqual(neste(kort), ['40']);
  }));

  it('kl. 13:45: kamp 40 hoppes over når en senere kamp har resultat', () => kampdag('2026-11-21T13:45:00', ({ kort }) => {
    assert.deepEqual(neste(kort), ['56']);
  }));

  it('kl. 14:20: kamp 56 (14:00) mangler resultat og blir stående som neste', () => kampdag('2026-11-21T14:20:00', ({ kort }) => {
    assert.deepEqual(neste(kort), ['56']);
  }));

  it('kl. 14:55: kamp 56 har fått resultat, neste er 61 i U17', () => kampdag('2026-11-21T14:55:00', ({ kort }) => {
    assert.deepEqual(neste(kort), ['61']);
  }));

  it('søndag 10:30: sluttspillkampen er neste', () => kampdag('2026-11-22T10:30:00', ({ kort }) => {
    assert.deepEqual(neste(kort), ['80']);
  }));

  it('søndag 13:30: kamp uten resultat mer enn 3 timer etter start er ikke lenger neste', () => kampdag('2026-11-22T13:30:00', ({ kort }) => {
    assert.deepEqual(neste(kort), []);
  }));
});

describe('Spillested', () => {
  it('lørdag: hver klasse får sin hall (U15 i Oppsal Arena, U17 i Haugerudhallen)', () => kampdag('2026-11-21T14:20:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.equal(t.sted, '', 'to haller i dag – stedet står per klasse, ikke under banneret');
    assert.deepEqual(stedPaaDag(gren(t, 'Damesingle U15 A'), '21-11'), ['Oppsal Arena']);
    assert.deepEqual(stedPaaDag(gren(t, 'Damedouble U15 A'), '21-11'), ['Oppsal Arena']);
    assert.deepEqual(stedPaaDag(gren(t, 'Mixeddouble U15 A'), '21-11'), ['Oppsal Arena']);
    assert.deepEqual(stedPaaDag(gren(t, 'Damesingle U17 A'), '21-11'), ['Haugerudhallen']);
  }));

  it('lørdag: gårsdagens hall fra «Siste resultater» brukes ikke', () => kampdag('2026-11-21T14:20:00', ({ kort }) => {
    assert.ok(!JSON.stringify(kort).includes('Gamlehallen'));
  }));

  it('søndag: alt er flyttet til Haugerudhallen – vises under banneret, lørdagens haller er borte', () => kampdag('2026-11-22T10:30:00', ({ kort }) => {
    const t = finn(kort, 'Haugerud Cup 2026');
    assert.equal(t.sted, 'Haugerudhallen');
    assert.ok(!JSON.stringify(t).includes('Oppsal Arena'), 'Oppsal Arena skal ikke vises søndag');
  }));
});

describe('Paneler', () => {
  it('Program åpner på spillerens klasse', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    const valgt = async (tittel) => {
      await page.locator('.sk-tur-kort', { hasText: tittel }).getByRole('tab', { name: 'Program' }).click();
      const velger = page.locator('#sk-prog-velger select');
      await velger.waitFor();
      const tekst = await velger.evaluate((s) => s.options[s.selectedIndex].text);
      await page.evaluate(() => lukkProgram());
      return tekst;
    };
    assert.equal(await valgt('Haugerud Cup 2026'), 'U15 A Damesingle');
    assert.equal(await valgt('Vestlandsmesterskapet 2026'), 'U17 B Herresingle', 'sammenslått klasse: samme type (single)');
  }));

  it('Resultatliste åpner på spillerens klasse med spilleren uthevet', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await page.locator('.sk-tur-kort', { hasText: 'Bergen Open 2026' }).getByRole('tab', { name: 'Resultatliste' }).click();
    const meg = page.locator('#sk-delt-innhold .sk-delt-rad-meg');
    await meg.waitFor();
    assert.match(await meg.textContent(), /2.*Emma Testesen.*80p/);
  }));
});

describe('Spillerens navn', () => {
  it('står øverst slik portalen skriver det, med klubb under og stjernen på samme linje', async () => {
    const naa = '2026-11-21T10:00:00';
    const app = await aapneApp({ naa, worker: lagWorker(naa) });
    try {
      await sok(app.page, 'emma testesen');
      const hode = await app.page.evaluate(() => {
        const navn = document.querySelector('.sk-spiller-navn');
        const stjerne = document.getElementById('sk-stjerne-btn');
        const n = navn.getBoundingClientRect(), s = stjerne.getBoundingClientRect();
        return { navn: navn.textContent, klubb: document.querySelector('.sk-spiller-klubb').textContent,
          sammeLinje: s.top < n.bottom && s.bottom > n.top, stjerneTilHoyre: s.left > n.right,
          siste: !!document.querySelector('.sk-siste-btn') };
      });
      assert.deepEqual(hode, { navn: 'Emma Testesen', klubb: 'Testklubb', sammeLinje: true, stjerneTilHoyre: true, siste: true });
      assert.deepEqual(app.feil, []);
    } finally {
      await app.lukk();
    }
  });
});

describe('Rankingboksene', () => {
  it('er kompakte: kort navn (alder, gren, nivå), fire per rad, fullt navn i title', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    const bokser = await page.$$eval('.sk-chip', (cs) => cs.map((c) => {
      const r = c.getBoundingClientRect();
      return { navn: c.querySelector('.r-d').textContent, plass: c.querySelector('.r-p').textContent, title: c.title, top: Math.round(r.top), hoyde: r.height };
    }));
    assert.deepEqual(bokser.map((b) => b.navn), ['U15 DS A', 'U15 DD A', 'U15 MD B', 'SEN DS D', 'U17 DS A']);
    assert.deepEqual(bokser.map((b) => b.plass), ['#14', '#9', '#21', '#404', '#31']);
    assert.match(bokser[2].title, /^U15 Mixeddouble Damer B/);
    assert.equal(new Set(bokser.slice(0, 4).map((b) => b.top)).size, 1, 'de fire første står på samme rad');
    assert.ok(bokser.every((b) => b.hoyde <= 60), 'boksene er høyst 60 px høye: ' + bokser.map((b) => b.hoyde).join(', '));
  }));
});

describe('Faner i turneringskortet', () => {
  it('Program vises inne i kortet, og «Mine» viser påmeldingene igjen', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    const kort = page.locator('.sk-tur-kort', { hasText: 'Haugerud Cup 2026' });
    await kort.getByRole('tab', { name: 'Program' }).click();
    await page.locator('.sk-fane-panel #sk-prog-velger select').waitFor();
    const iKortet = await page.evaluate(() => {
      const sec = Array.from(document.querySelectorAll('.sk-tur-kort')).find((s) => s.textContent.includes('Haugerud Cup 2026'));
      const panel = sec.nextElementSibling.nextElementSibling;
      return { panel: panel.classList.contains('sk-fane-panel') && !panel.hidden,
        mineSkjult: getComputedStyle(sec.nextElementSibling).display === 'none',
        overlayOverSkjermen: !!document.querySelector('body > .sk-gruppe-overlay'),
        aktiv: sec.querySelector('.sk-fane[aria-selected="true"]').textContent };
    });
    assert.deepEqual(iKortet, { panel: true, mineSkjult: true, overlayOverSkjermen: false, aktiv: 'Program' });
    await kort.getByRole('tab', { name: 'Mine' }).click();
    const tilbake = await lesKort(page);
    const t = tilbake.find((k) => k.tittel === 'Haugerud Cup 2026');
    assert.equal(t.aktivFane, 'Mine');
    assert.equal(t.grener.length, 4, 'påmeldingene vises igjen');
    assert.equal(await page.locator('#sk-prog-overlay').count(), 0, 'programpanelet er fjernet');
  }));

  it('bare én fane utenom «Mine» er åpen om gangen – det andre kortet går tilbake til «Mine»', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await page.locator('.sk-tur-kort', { hasText: 'Haugerud Cup 2026' }).getByRole('tab', { name: 'Program' }).click();
    await page.locator('#sk-prog-velger select').waitFor();
    await page.locator('.sk-tur-kort', { hasText: 'Bergen Open 2026' }).getByRole('tab', { name: 'Resultatliste' }).click();
    await page.locator('.sk-fane-panel #sk-delt-innhold .sk-delt-rad').first().waitFor();
    const kort = await lesKort(page);
    assert.equal(kort.find((k) => k.tittel === 'Haugerud Cup 2026').aktivFane, 'Mine');
    assert.equal(kort.find((k) => k.tittel === 'Bergen Open 2026').aktivFane, 'Resultatliste');
    assert.equal(await page.locator('#sk-prog-overlay').count(), 0);
  }));

  it('Live viser dagens kamper inne i kortet', () => kampdag('2026-11-21T14:20:00', async ({ page }) => {
    await page.locator('.sk-tur-kort', { hasText: 'Haugerud Cup 2026' }).getByRole('tab', { name: 'Live' }).click();
    const innhold = page.locator('.sk-fane-panel #sk-live-innhold');
    await innhold.waitFor();
    await page.waitForFunction(() => !/Laster/.test(document.getElementById('sk-live-innhold').textContent));
    assert.equal(await page.locator('body > .sk-gruppe-overlay').count(), 0, 'ikke over skjermen');
  }));
});

describe('Menylinja nederst', () => {
  const meny = (page) => page.$$eval('#bunnmeny [data-meny]', (bs) => bs.map((b) => b.textContent.trim() + (b.getAttribute('aria-current') ? '*' : '')));

  it('har Søk, Terminliste, Favoritter og Profil, med Søk valgt', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    assert.deepEqual(await meny(page), ['Søk*', 'Terminliste', 'Favoritter', 'Profil']);
  }));

  it('dekker ikke det siste turneringskortet', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const { kortBunn, menyTopp } = await page.evaluate(() => {
      const kort = Array.from(document.querySelectorAll('#resultat .sk-t, #resultat .sk-fane-panel')).pop();
      return { kortBunn: kort.getBoundingClientRect().bottom, menyTopp: document.getElementById('bunnmeny').getBoundingClientRect().top };
    });
    assert.ok(kortBunn <= menyTopp, `kortet slutter ${kortBunn}, menyen starter ${menyTopp}`);
  }));

  it('Terminliste åpnes og markeres, og Søk markeres igjen når den lukkes', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await page.click('#bunnmeny [data-meny="termin"]');
    await page.locator('#sk-termin-overlay').waitFor();
    assert.deepEqual(await meny(page), ['Søk', 'Terminliste*', 'Favoritter', 'Profil']);
    await page.click('#bunnmeny [data-meny="sok"]');
    assert.equal(await page.locator('#sk-termin-overlay').count(), 0);
    assert.deepEqual(await meny(page), ['Søk*', 'Terminliste', 'Favoritter', 'Profil']);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'f-navn', 'Søk setter markøren i navnefeltet');
  }));

  it('Favoritter og Profil ber om innlogging når man ikke er innlogget', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await page.click('#bunnmeny [data-meny="fav"]');
    assert.equal(await page.locator('#auth-modal').evaluate((m) => m.style.display), 'flex');
    await page.evaluate(() => lukkAuthModal());
    await page.click('#bunnmeny [data-meny="profil"]');
    assert.equal(await page.locator('#auth-modal').evaluate((m) => m.style.display), 'flex');
  }));

  it('Profil viser navn, e-post og Logg ut når man er innlogget', async () => {
    const naa = '2026-11-21T10:00:00';
    const app = await aapneApp({ naa, worker: lagWorker(naa), bruker: { uid: 'u1', displayName: 'Kari Forelder', email: 'kari@example.com', photoURL: '' } });
    try {
      await app.page.waitForFunction(() => !!currentUser);
      await app.page.click('#bunnmeny [data-meny="profil"]');
      const p = app.page.locator('#sk-profil-overlay');
      await p.waitFor();
      assert.match(await p.textContent(), /Kari Forelder.*kari@example\.com.*Favoritter og historikk.*Terminliste.*Logg ut/);
      assert.deepEqual(await meny(app.page), ['Søk', 'Terminliste', 'Favoritter', 'Profil*']);
      assert.deepEqual(app.feil, []);
    } finally {
      await app.lukk();
    }
  });
});

describe('Sesongen', () => {
  it('turneringer etter nyttår er med – hele sesongen, ikke bare ut året', () => kampdag('2026-11-21T10:00:00', ({ kort, kall }) => {
    const t = finn(kort, 'Nyttårscup 2027');
    assert.equal(t.dager, '09–10');
    assert.equal(t.mnd, 'jan');
    assert.equal(t.status, 'Om 49 dager');
    const plan = kall.find((k) => k.sti === '/api' && k.body.method === 'GetSeasonPlan');
    assert.equal(plan.body.data.strto, '31.07.2027');
  }));

  it('tidlig i januar: fra-datoen får fjorårets år', () => kampdag('2027-01-08T10:00:00', ({ kort, kall }) => {
    const plan = kall.find((k) => k.sti === '/api' && k.body.method === 'GetSeasonPlan');
    assert.equal(plan.body.data.strfrom, '11.12.2026');
    assert.equal(plan.body.data.seasonid, '2002026');
    assert.equal(finn(kort, 'Nyttårscup 2027').status, 'I morgen');
  }));

  it('i juni: neste sesongs turneringer (august) er med', () => kampdag('2027-06-15T10:00:00', ({ kort, kall }) => {
    const t = finn(kort, 'Sesongstart 2027');
    assert.equal(t.mnd, 'aug');
    assert.equal(t.status, 'Om 60 dager');
    const sesonger = kall.filter((k) => k.sti === '/api' && k.body.method === 'GetSeasonPlan').map((k) => k.body.data.seasonid);
    assert.deepEqual(sesonger, ['2002026', '2002027']);
  }));

  it('i november hentes bare inneværende sesong', () => kampdag('2026-11-21T10:00:00', ({ kort, kall }) => {
    const sesonger = kall.filter((k) => k.sti === '/api' && k.body.method === 'GetSeasonPlan').map((k) => k.body.data.seasonid);
    assert.deepEqual(sesonger, ['2002026']);
    assert.ok(!kort.some((k) => k.tittel === 'Sesongstart 2027'));
  }));
});

describe('Terminlista', () => {
  const aapne = async (page) => {
    await page.click('#bunnmeny [data-meny="termin"]');
    await page.locator('#sk-termin-innhold .sk-termin-rad').first().waitFor();
  };
  const bryter = (page) => page.getByRole('switch', { name: 'Vis gjennomførte turneringer' });
  const rader = async (page) => {
    await page.locator('#sk-termin-innhold .sk-termin-rad').first().waitFor();
    return page.$$eval('#sk-termin-innhold > div', (els) => els.map((e) =>
      e.classList.contains('sk-termin-sesong') ? '== ' + e.textContent
        : e.classList.contains('sk-live-seksjon') ? '# ' + e.textContent
          : e.querySelector('.sk-termin-tittel').textContent.trim()));
  };

  // 21. nov: Os og Bergen er spilt, Haugerud pågår. Fristen er ute for Haugerud og Sotra, men de vises likevel.
  const KOMMENDE = ['# november 2026', 'Haugerud: Haugerud Cup 2026', 'Sotra: Vestlandsmesterskapet 2026',
    '# desember 2026', 'Fana: Fana Cup', '# januar 2027', 'Oslo: Nyttårscup 2027', '== Sesong 2027/28', '# august 2027', 'Bergen: Sesongstart 2027'];

  it('skjuler gjennomførte turneringer, men ikke de som har utløpt frist og ikke er spilt', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await aapne(page);
    assert.equal(await bryter(page).isChecked(), false);
    assert.deepEqual(await rader(page), KOMMENDE);
    assert.match(await page.locator('.sk-termin-rad', { hasText: 'Vestlandsmesterskapet' }).textContent(), /frist gikk ut 14\.11\.2026/);
  }));

  it('turneringen vises til og med siste spilledag', () => kampdag('2026-11-22T22:00:00', async ({ page }) => {
    await aapne(page);
    assert.equal((await rader(page))[1], 'Haugerud: Haugerud Cup 2026');
  }));

  it('dagen etter siste spilledag er den skjult', () => kampdag('2026-11-23T08:00:00', async ({ page }) => {
    await aapne(page);
    assert.deepEqual((await rader(page)).slice(0, 2), ['# november 2026', 'Sotra: Vestlandsmesterskapet 2026']);
  }));

  it('siste spilledag leses riktig over månedsskifte og nyttår', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    const ut = await page.evaluate(() => [['oktober 2026', '31.\u201101.'], ['desember 2026', '31.\u201102.'], ['november 2026', '21.-22.'], ['mars 2027', '6.'], ['', '6.'], ['mars 2027', '']]
      .map(([m, d]) => { const s = terminSluttdato(m, d); return s && [s.getFullYear(), s.getMonth() + 1, s.getDate()].join('-'); }));
    assert.deepEqual(ut, ['2026-11-1', '2027-1-2', '2026-11-22', '2027-3-6', null, null]);
  }));

  it('bryteren skrus av og på, og valget huskes sammen med filtrene', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await aapne(page);
    await page.selectOption('#sk-termin-krets', '200003');
    await bryter(page).check();
    await page.getByText('Os: Os Open').waitFor();
    await page.evaluate(() => lukkTerminliste());
    await aapne(page);
    assert.equal(await bryter(page).isChecked(), true);
    assert.equal(await page.inputValue('#sk-termin-krets'), '200003');
    await bryter(page).uncheck();
    await page.getByText('Os: Os Open').waitFor({ state: 'detached' });
    assert.deepEqual(await rader(page), KOMMENDE);
  }));

  it('overskriften for neste sesong overlever at den første måneden der er skjult', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    const ut = await page.evaluate(() => utenFerdige([
      { maaned: 'juni 2027', turneringer: [{ dato: '05.' }] },
      { maaned: 'august 2026', nySesong: '2027/28', turneringer: [{ dato: '01.' }] },
      { maaned: 'september 2027', turneringer: [{ dato: '04.' }] }]).map((g) => [g.maaned, g.nySesong]));
    assert.deepEqual(ut, [['juni 2027', ''], ['september 2027', '2027/28']]);
  }));

  it('med gjennomførte: hele sesongen, og neste sesong med egen overskrift', () => kampdag('2026-11-21T10:00:00', async ({ page }) => {
    await aapne(page);
    await bryter(page).check();
    await page.getByText('Os: Os Open').waitFor();
    assert.deepEqual(await rader(page), [
      '# oktober 2026', 'Os: Os Open',
      '# november 2026', 'Bergen: Bergen Open 2026', 'Haugerud: Haugerud Cup 2026', 'Sotra: Vestlandsmesterskapet 2026',
      '# desember 2026', 'Fana: Fana Cup',
      '# januar 2027', 'Oslo: Nyttårscup 2027',
      '== Sesong 2027/28',
      '# august 2027', 'Bergen: Sesongstart 2027'
    ]);
  }));
});

describe('Varsle meg', () => {
  const kortTekst = (page, tittel) => page.locator('.sk-tur-kort', { hasText: tittel }).textContent();

  it('når varsling slås på, forsvinner knappen og skjemaet – og det huskes ved neste søk', () => kampdag('2026-11-21T10:00:00', async ({ page, kall }) => {
    const kort = page.locator('.sk-tur-kort', { hasText: 'Nyttårscup 2027' });
    // Nettleserens push-oppsett erstattes med stubber (testsiden har ingen service worker);
    // /push/subscribe svarer den falske workeren på.
    await page.evaluate(() => {
      window.Notification = { requestPermission: () => Promise.resolve('granted') };
      window.PushManager = function () {};
      Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
        ready: Promise.resolve({ pushManager: { subscribe: () => Promise.resolve({ toJSON: () => ({ endpoint: 'https://push.test/x' }) }) } }),
        getRegistration: () => Promise.resolve(undefined)
      } });
    });
    await kort.getByRole('button', { name: 'Varsle meg når programmet er klart' }).click();
    await kort.getByRole('button', { name: /push-varsel/ }).click();
    await kort.locator('.sk-varslet').waitFor();
    assert.equal(await kort.locator('.sk-varsle-mini, .sk-varsle-form, .sk-varsle-send').count(), 0, 'knapp og skjema er borte');
    assert.match(await kortTekst(page, 'Nyttårscup 2027'), /Varsling på/);
    const lagret = await page.evaluate(() => JSON.parse(localStorage.getItem('sk_varsler')));
    assert.deepEqual(Object.keys(lagret), ['Oslo: Nyttårscup 2027']);
    const abo = kall.find((k) => k.sti === '/push/subscribe').body;
    assert.equal(abo.klasseId, '5601', 'workeren trenger klassen for å finne cup2000-lenken hos portalen');
    assert.equal(new Date(abo.sluttTid).toISOString().slice(0, 7), '2027-01', 'abonnementet skal vare til turneringen er over');
    // Nytt søk: knappen kommer ikke tilbake
    await sok(page, SPILLER.navn, SPILLER.klubb);
    assert.match(await kortTekst(page, 'Nyttårscup 2027'), /Varsling på/);
    assert.equal(await page.locator('.sk-tur-kort', { hasText: 'Nyttårscup 2027' }).locator('.sk-varsle-mini').count(), 0);
  }));

  it('turneringer uten varsling har fortsatt knappen', async () => {
    const naa = '2026-11-21T10:00:00';
    const app = await aapneApp({ naa, worker: lagWorker(naa), lokal: { sk_varsler: JSON.stringify({ 'Noe annet': true }) } });
    try {
      await sok(app.page, SPILLER.navn, SPILLER.klubb);
      const kort = app.page.locator('.sk-tur-kort', { hasText: 'Nyttårscup 2027' });
      assert.equal(await kort.locator('.sk-varsle-mini').count(), 1);
      assert.equal(await kort.locator('.sk-varslet').count(), 0);
    } finally {
      await app.lukk();
    }
  });
});

describe('Treg portal', () => {
  it('et kall som aldri svarer stopper ikke søket – turneringen telles som «kunne ikke sjekkes»', async () => {
    const naa = '2026-11-21T10:00:00';
    const vanlig = lagWorker(naa);
    let slipp;
    const henger = new Promise((r) => { slipp = r; });
    // Fana Cup (5004): klasselista fra portalen kommer aldri.
    const worker = (sti, body) => (sti === '/app' && body.tournamentid === 5004 ? henger.then(() => vanlig(sti, body)) : vanlig(sti, body));
    const app = await aapneApp({ naa, worker });
    try {
      await app.page.evaluate(() => { KALL_TIDSGRENSE = 300; });
      await sok(app.page, SPILLER.navn, SPILLER.klubb);
      const tekst = await app.page.textContent('#st');
      assert.match(tekst, /1 turnering kunne ikke sjekkes/);
      assert.ok((await lesKort(app.page)).length > 0, 'de andre turneringene vises');
    } finally {
      slipp();
      await app.lukk();
    }
  });
});

describe('Fornying av varsel', () => {
  const NAVN = 'Oslo: Nyttårscup 2027', naa = '2026-11-21T10:00:00';
  // Åpner appen med varsling på, og et push-abonnement som finnes (eller er fjernet: null) i nettleseren.
  async function medVarsel(lagret, abonnement, fn) {
    const app = await aapneApp({ naa, worker: lagWorker(naa), lokal: { sk_varsler: JSON.stringify({ [NAVN]: lagret }) } });
    try {
      await app.page.evaluate((finnes) => {
        const sub = finnes ? { toJSON: () => ({ endpoint: 'https://push.test/x' }) } : null;
        Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
          getRegistration: () => Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(sub) } }) } });
      }, abonnement);
      await sok(app.page, SPILLER.navn, SPILLER.klubb);
      await fn(app, app.kall.filter((k) => k.sti === '/push/subscribe'));
      assert.deepEqual(app.feil, []);
    } finally { await app.lukk(); }
  }

  it('varsling fra før tidspunktet ble lagret, registreres på nytt hos workeren', () => medVarsel(true, true, async ({ page }, sendt) => {
    assert.equal(sendt.length, 1);
    assert.equal(sendt[0].body.tournamentNavn, NAVN);
    assert.equal(sendt[0].body.fornyelse, true);
    assert.ok((await page.evaluate(() => hentVarsler()))[NAVN].tid > 0);
  }));

  it('nylig fornyet varsling sendes ikke på nytt', () => medVarsel(new Date(naa).getTime() - 86400000, true, (app, sendt) => {
    assert.equal(sendt.length, 0);
  }));

  it('er abonnementet fjernet i nettleseren, kommer knappen tilbake', () => medVarsel(true, false, async ({ page }, sendt) => {
    assert.equal(sendt.length, 0);
    assert.equal(await page.locator('.sk-tur-kort', { hasText: 'Nyttårscup 2027' }).locator('.sk-varsle-mini').count(), 1);
  }));
});

describe('Årsskiftet', () => {
  it('kamper i januar får riktig ukedag når man ser på dem i desember', async () => {
    const naa = '2026-12-31T14:00:00';
    const vanlig = lagWorker(naa);
    const kamp = (tid, bane) => ({ tid, bane, disc: 'DS', ageGroup: 'U15 A', mot: 'Ida Motstander', motKlubb: 'Fana', motSpillere: [{ navn: 'Ida Motstander', klubb: 'Fana' }], res: '', vant: null });
    const worker = (sti, body) => (sti === '/cup2000' && body.tournamentNavn === 'Oslo: Nyttårscup 2027'
      ? { kamper: [kamp('09-01 09:00', '7'), kamp('10-01 10:15', '236')], grupper: [] } : vanlig(sti, body));
    const app = await aapneApp({ naa, worker });
    try {
      await sok(app.page, SPILLER.navn, SPILLER.klubb);
      const dager = await app.page.$$eval('.sk-dag-sep[data-dato$="-01"]', (els) => els.map((e) => e.textContent.trim()));
      assert.deepEqual(dager, ['lør 9. jan', 'søn 10. jan']);
    } finally { await app.lukk(); }
  });
});

describe('Varsler: oppstart og testvarsel', () => {
  const naa = '2026-11-21T10:00:00', NAVN = 'Oslo: Nyttårscup 2027';
  const bruker = { uid: 'u1', displayName: 'Kari Forelder', email: 'kari@example.com', photoURL: '' };
  const stub = (page) => page.evaluate(() => {
    const sub = { toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/x' }) };
    window.Notification = { requestPermission: () => Promise.resolve('granted') };
    window.PushManager = function () {};
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
      ready: Promise.resolve({ pushManager: { subscribe: () => Promise.resolve(sub) } }),
      getRegistration: () => Promise.resolve({ pushManager: { getSubscription: () => Promise.resolve(sub) } }) } });
  });

  it('ved oppstart fornyes gamle abonnement uten at spilleren søkes opp, og ferdige turneringer ryddes', async () => {
    const app = await aapneApp({ naa, worker: lagWorker(naa), lokal: { sk_varsler: JSON.stringify({ [NAVN]: true, 'X: Gammel': { tid: 1, sluttTid: 1000 } }) } });
    try {
      await stub(app.page);
      await app.page.evaluate(() => fornyVarsler());
      const sendt = app.kall.filter((k) => k.sti === '/push/subscribe').map((k) => [k.body.tournamentNavn, k.body.fornyelse]);
      assert.deepEqual(sendt, [[NAVN, true]]);
      assert.deepEqual(Object.keys(await app.page.evaluate(() => hentVarsler())), [NAVN]);
      await app.page.evaluate(() => fornyVarsler());
      assert.equal(app.kall.filter((k) => k.sti === '/push/subscribe').length, 1, 'ikke på nytt samme uke');
    } finally { await app.lukk(); }
  });

  for (const [navn, push, forventet] of [
    ['sendt', { ok: true, status: 201 }, /Testvarsel sendt/],
    ['avvist av push-tjenesten', { ok: false, status: 403 }, /ble ikke sendt \(kode 403\)/]]) {
    it('Profil viser status per turnering, og testvarsel ' + navn, async () => {
      const vanlig = lagWorker(naa);
      const worker = (sti, body) => (sti === '/push/sjekk' ? { turneringer: { [NAVN]: { status: 'venter', siste: 'ikke-klart' } }, ...(body.test ? { push } : {}) } : vanlig(sti, body));
      const app = await aapneApp({ naa, worker, bruker, lokal: { sk_varsler: JSON.stringify({ [NAVN]: { tid: new Date(naa).getTime() } }) } });
      try {
        await app.page.waitForFunction(() => !!currentUser);
        await stub(app.page);
        await app.page.click('#bunnmeny [data-meny="profil"]');
        await app.page.getByText('Venter på programmet').waitFor();
        assert.match(await app.page.textContent('.sk-varsler-liste'), /^Nyttårscup 2027/);
        await app.page.getByRole('button', { name: 'Send testvarsel til denne enheten' }).click();
        await app.page.waitForFunction(() => !/Sender|^$/.test(document.querySelector('.sk-varsler-svar').textContent));
        assert.match(await app.page.textContent('.sk-varsler-svar'), forventet);
        assert.deepEqual(app.feil, []);
      } finally { await app.lukk(); }
    });
  }
});
