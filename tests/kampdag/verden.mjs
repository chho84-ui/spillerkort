// En simulert kampdag. Alt appen henter fra workeren (badmintonportalen og cup2000) svares herfra,
// ut fra klokkeslettet i testen: et resultat dukker først opp når kampen er spilt.
//
// Spilleren Emma Testesen (id 9001, Testklubb) har denne helgen:
//
//  T1 Haugerud Cup 2026, lør–søn 21.–22. nov (pågår). Klasser U15 A, U15 X, U17 A.
//     Påmeldt U15 A: Damesingle, Damedouble (m/ Nora), Mixeddouble (m/ Jonas). U17 A: Damesingle (spiller opp).
//     Endringer hos arrangøren:
//       – doublene er slått sammen til «Herredouble U15 A» i cup2000 (påmeldt Damedouble)
//       – mixed er flyttet til U15 X
//     Spillesteder: lørdag U15 i Oppsal Arena og U17 i Haugerudhallen. Søndag er alt i Haugerudhallen.
//     Forsinkelser: kamp 56 (lør 14:00) får resultat først 14:50. Kamp 40 (lør 12:00) får aldri resultat (W.O.).
//  T2 Vestlandsmesterskapet 2026, 28.–29. nov (kommende, programmet er publisert). Påmeldt Damesingle U17 B.
//       – jentene spiller i «Herresingle U17 B» i cup2000
//       – en Herredouble U17 B er lagt inn direkte i cup2000 uten påmelding
//  T3 Bergen Open 2026, 14.–15. nov (ferdig forrige helg). Damesingle U15 A, 2. plass.
//  T4 Fana Cup, 12.–13. des – ikke påmeldt (skal ikke vises).
//  T5 Os Open, 31. okt–1. nov – ferdig for mer enn 7 dager siden (skal ikke vises). Går over månedsskiftet.
//  T6 Nyttårscup 2027, 9.–10. jan – etter nyttår, men samme sesong (2026/27). Damesingle U15 A.
//  T7 Sesongstart 2027, 14.–15. aug 2027 – neste sesong (2027/28). Damesingle U17 A.
//
// Terminlista (GetSeasonPlan) filtreres som hos portalen: på sesong (seasonid «200<år>», august–juli) og på
// strfrom/strto når de er satt.

export const SPILLER = { id: '9001', navn: 'Emma Testesen', klubb: 'Testklubb' };
const NORA = { id: '9002', navn: 'Nora Makker', klubb: 'Testklubb' };
const JONAS = { id: '9003', navn: 'Jonas Makker', klubb: 'Testklubb' };

// Portalen bruker U+2011 (ikke-brytende bindestrek) i dagintervallet.
const NB = '‑';

export const TURNERINGER = [
  { tid: 5001, navn: 'Haugerud: Haugerud Cup 2026', uke: 47, dager: `21.${NB}22.`, frist: '01.11.2026', cup2000: '7001',
    klasser: [{ id: 5101, navn: 'U15 A' }, { id: 5102, navn: 'U15 X' }, { id: 5103, navn: 'U17 A' }] },
  { tid: 5002, navn: 'Sotra: Vestlandsmesterskapet 2026', uke: 48, dager: `28.${NB}29.`, frist: '14.11.2026', cup2000: '7002',
    klasser: [{ id: 5201, navn: 'U17 B' }] },
  { tid: 5003, navn: 'Bergen: Bergen Open 2026', uke: 46, dager: `14.${NB}15.`, frist: '31.10.2026',
    klasser: [{ id: 5301, navn: 'U15 A' }] },
  { tid: 5004, navn: 'Fana: Fana Cup', uke: 50, dager: `12.${NB}13.`, frist: '28.11.2026',
    klasser: [{ id: 5401, navn: 'U15 A' }] },
  { tid: 5005, navn: 'Os: Os Open', uke: 44, dager: `31.${NB}01.`, frist: '17.10.2026',
    klasser: [{ id: 5501, navn: 'U15 A' }] },
  { tid: 5006, navn: 'Oslo: Nyttårscup 2027', uke: 1, dager: `09.${NB}10.`, frist: '20.12.2026',
    klasser: [{ id: 5601, navn: 'U15 A' }] },
  { tid: 5007, navn: 'Bergen: Sesongstart 2027', uke: 32, dager: `14.${NB}15.`, frist: '20.07.2027',
    klasser: [{ id: 5701, navn: 'U17 A' }] }
];

// Startdato per turnering – brukes til å filtrere terminlista som portalen gjør.
const START = { 5001: '2026-11-21', 5002: '2026-11-28', 5003: '2026-11-14', 5004: '2026-12-12', 5005: '2026-10-31', 5006: '2027-01-09', 5007: '2027-08-14' };

// Påmeldinger per turneringsklasse: gren → liste av par/spillere.
const PAAMELDINGER = {
  5101: { Damesingle: [[SPILLER], [{ id: '9101', navn: 'Ida Motstander', klubb: 'Fana' }]],
          Damedouble: [[SPILLER, NORA], [{ id: '9102', navn: 'Sara Sol', klubb: 'Oslo' }, { id: '9103', navn: 'Vilde Vik', klubb: 'Oslo' }]],
          Mixeddouble: [[SPILLER, JONAS]] },
  5102: { Mixeddouble: [[{ id: '9201', navn: 'Ola Annen', klubb: 'Bergen' }, { id: '9202', navn: 'Kari Annen', klubb: 'Bergen' }]] },
  5103: { Damesingle: [[SPILLER], [{ id: '9104', navn: 'Mia Eldre', klubb: 'Haugerud' }]] },
  5201: { Damesingle: [[SPILLER]] },
  5301: { Damesingle: [[SPILLER]] },
  5401: { Damesingle: [[{ id: '9105', navn: 'Noen Andre', klubb: 'Fana' }]] },
  5501: { Damesingle: [[SPILLER]] },
  5601: { Damesingle: [[SPILLER]] },
  5701: { Damesingle: [[SPILLER]] }
};

// Sluttresultater hos portalen (SearchTournamentResults)
const RESULTATER = {
  5301: [{ gren: 'Damesingle', eid: '77', rader: [[1, 'Lise Vinner', '9301', 100], [2, SPILLER.navn, SPILLER.id, 80], [3, 'Tone Tredje', '9302', 60]] }]
};

// Kampene i cup2000. kl = når kampen er satt opp, ferdig = når resultatet kommer (null = kommer aldri).
function k(nr, dato, kl, disc, ageGroup, mot, res, vant, ferdig, ekstra = {}) {
  return { nr, dato, kl, disc, ageGroup, mot, res, vant, ferdig, ...ekstra };
}
const KAMPER = {
  'Haugerud: Haugerud Cup 2026': [
    k('12', '21-11', '09:00', 'DS', 'U15 A', 'Ida Motstander', '21-15 21-18', true, '09:40'),
    k('20', '21-11', '10:00', 'HD', 'U15 A', 'Sara Sol / Vilde Vik', '21-17 21-19', true, '10:40'),
    k('34', '21-11', '11:00', 'DS', 'U15 A', 'Hanne Hard', '18-21 21-19 15-21', false, '11:45'),
    k('40', '21-11', '12:00', 'HD', 'U15 A', 'Pia Puls / Rut Rask', '', null, null),
    k('50', '21-11', '13:00', 'MD', 'U15 X', 'Ola Annen / Kari Annen', '21-12 21-14', true, '13:40'),
    k('56', '21-11', '14:00', 'DS', 'U15 A', 'Kaja Kort', '21-19 21-18', true, '14:50'),
    k('61', '21-11', '15:00', 'DS', 'U17 A', 'Mia Eldre', '15-21 12-21', false, '15:40'),
    k('66', '21-11', '16:00', 'DS', 'U17 A', 'Live Lang', '', null, '16:45'),
    k('80', '22-11', '10:00', 'DS', 'U15 A', 'Vinner av Ida Motstander – Kaja Kort', '', null, null, { sluttspill: true })
  ],
  'Sotra: Vestlandsmesterskapet 2026': [
    k('3', '28-11', '09:00', 'HS', 'U17 B', 'Tuva Test', '', null, null),
    k('9', '28-11', '11:00', 'HD', 'U17 B', 'Per Par / Pål Par', '', null, null)
  ]
};

// Spillested per kampnummer og dag (fra cup2000 live). Søndag er alt flyttet til Haugerudhallen.
const STED = {
  '21-11': { DS_U15: 'Oppsal Arena', HD_U15: 'Oppsal Arena', MD_U15: 'Oppsal Arena', DS_U17: 'Haugerudhallen' },
  '22-11': { DS_U15: 'Haugerudhallen', DS_U17: 'Haugerudhallen' }
};
function stedFor(kamp) {
  const alder = (kamp.ageGroup.match(/U\d+/) || [''])[0];
  return (STED[kamp.dato] || {})[kamp.disc + '_' + alder] || '';
}

const ESC = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const spillerLenke = (s) => `<a href="/NBF/Spiller/VisSpiller/#${s.id}">${ESC(s.navn)}</a>, ${ESC(s.klubb)}`;

// «dd.mm.åååå» → «åååå-mm-dd» (tom streng = ingen grense)
const isoDato = (d) => { const m = String(d || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };

const MND = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];

// Som portalen: onclick-varianten (selectclientfunction 'SeasonPlan.SelectTournament') har turnerings-ID-en i
// rad-onclick; visningsvarianten (selectclientfunction null) har månedsoverskrifter (tr.grouphdr), frist og lenker.
function terminlisteHtml({ seasonid, strfrom, strto, selectclientfunction } = {}) {
  const sesong = seasonid ? parseInt(String(seasonid).slice(3)) : null;
  const fra = isoDato(strfrom), til = isoDato(strto);
  const valgte = TURNERINGER.filter((t) => {
    const start = START[t.tid];
    const [aar, mnd] = start.split('-').map(Number);
    if (sesong !== null && (mnd >= 7 ? aar : aar - 1) !== sesong) return false;
    if (fra && start < fra) return false;
    if (til && start > til) return false;
    return true;
  }).sort((a, b) => START[a.tid].localeCompare(START[b.tid]));
  if (selectclientfunction === null) {
    let html = '', forrige = '';
    for (const t of valgte) {
      const [aar, mnd] = START[t.tid].split('-').map(Number);
      const maaned = MND[mnd - 1] + ' ' + aar;
      if (maaned !== forrige) { html += `<tr class="grouphdr"><td colspan="6">${maaned}</td></tr>`; forrige = maaned; }
      const kl = t.klasser[0].id;
      html += `<tr class="row"><td class="week">${t.uke}</td><td class="date">${t.dager}</td><td class="title">${ESC(t.navn)}</td>`
        + `<td class="lastregistration">${t.frist}</td>${t.klasser.map((k) => `<td class="classnames">${k.navn}</td>`).join('')}`
        + `<td class="links"><a href="/NBF/Turnering/VisInfo/#${kl}">Info</a><a href="/NBF/Turnering/DeltagerListe/#${kl}">Deltakere</a></td></tr>`;
    }
    return `<table class="dbfseasonplan">${html}</table>`;
  }
  const rader = valgte.map((t) => t.klasser.map((kl) =>
    `<tr class="row" onclick="SeasonPlan.SelectTournament(${t.tid}, ${kl.id})"><td></td><td class="week">${t.uke}</td>`
    + `<td class="date">${t.dager}</td><td class="title">${ESC(t.navn)}</td><td class="lastregistration">${t.frist}</td></tr>`).join('')).join('');
  return `<table class="dbfseasonplan">${rader}</table>`;
}

function paameldingHtml(klasseId) {
  const tur = TURNERINGER.find((t) => t.klasser.some((kl) => kl.id === klasseId));
  const cup = tur && tur.cup2000 ? `<a href="https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=${tur.cup2000}">Kampprogram</a>` : '';
  const grener = PAAMELDINGER[klasseId] || {};
  return cup + Object.keys(grener).map((gren) => `<h3>${gren}</h3><table class="GridView">`
    + grener[gren].map((par) => `<tr><td><img src="/images/checkmark.gif"></td><td>${par.map(spillerLenke).join('<br>')}</td></tr>`).join('')
    + '</table>').join('');
}

function resultatHtml(klasseId) {
  return (RESULTATER[klasseId] || []).map((g) => `<h2>${g.gren}</h2>`
    + `<a onclick="TournamentResults.SelectEvent('${klasseId}','${g.eid}')">Vis alle kamper</a><table>`
    + g.rader.map(([plass, navn, id, poeng]) => `<tr><td class="rank">${plass}</td><td class="player"><a href="/NBF/Spiller/VisSpiller/#${id}">${ESC(navn)}</a></td><td class="points">${poeng}</td></tr>`).join('')
    + '</table>').join('');
}

/**
 * Lager en falsk worker for et gitt tidspunkt.
 * @param {string} naa  'YYYY-MM-DDTHH:MM:SS' – samme som klokka i nettleseren
 */
export function lagWorker(naa) {
  const d = new Date(naa);
  const idag = String(d.getDate()).padStart(2, '0') + '-' + String(d.getMonth() + 1).padStart(2, '0');
  const klNaa = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  // Er kampen ferdigspilt ved dette tidspunktet? Datoene er «DD-MM» i november 2026.
  const spilt = (kamp) => {
    if (!kamp.ferdig) return false;
    if (kamp.dato !== idag) return kamp.dato < idag;
    return kamp.ferdig <= klNaa;
  };

  return function worker(sti, body) {
    if (sti === '/search') {
      // Som workeren: søket kan være skrevet med små bokstaver, svaret har navnet slik portalen skriver det.
      return body.navn.toLowerCase() === SPILLER.navn.toLowerCase()
        ? { playerid: SPILLER.id, players: [{ id: SPILLER.id, navn: SPILLER.navn, klubb: SPILLER.klubb }] }
        : { error: 'ikke funnet' };
    }
    if (sti === '/app') {
      const t = TURNERINGER.find((x) => x.tid === body.tournamentid);
      return { searchresult: t ? t.klasser.map((kl) => [kl.navn, kl.id]) : [] };
    }
    if (sti === '/api') {
      const data = body.data || {};
      switch (body.method) {
        case 'GetPlayerProfile':
          // Portalens format: «U15 Damesingel» (norsk -singel) og nivået i egen kolonne.
          return { d: { Html: '<table>'
            + '<tr><td><a href="/NBF/Ranglister/#1">U15 Damesingel</a></td><td></td><td>A</td><td>14</td></tr>'
            + '<tr><td><a href="/NBF/Ranglister/#2">U15 Damedouble</a></td><td></td><td>A</td><td>9</td></tr>'
            + '<tr><td><a href="/NBF/Ranglister/#3">U15 Mixeddouble Damer</a></td><td></td><td>B</td><td>21</td></tr>'
            + '<tr><td><a href="/NBF/Ranglister/#4">SEN Damesingel</a></td><td></td><td>D</td><td>404</td></tr>'
            + '<tr><td><a href="/NBF/Ranglister/#5">U17 Damesingel</a></td><td></td><td>A</td><td>31</td></tr></table>' } };
        case 'GetSeasonPlan':
          return { d: { Html: terminlisteHtml(data) } };
        case 'SearchRegistrationsByClass':
          return { d: { Html: paameldingHtml(data.tournamentclassid), ListTruncated: false } };
        case 'SearchTournamentResults':
          return { d: { Html: resultatHtml(data.tournamentclassid) } };
        default:
          return { d: { Html: '' } };
      }
    }
    if (sti === '/cup2000') {
      const kamper = (KAMPER[body.tournamentNavn] || []).map((km) => {
        const ferdig = spilt(km);
        const motSpillere = km.mot.indexOf(' / ') !== -1 ? km.mot.split(' / ').map((n) => ({ navn: n, klubb: 'Klubb' })) : [{ navn: km.mot, klubb: 'Klubb' }];
        return {
          tid: `${km.dato} ${km.kl}`, bane: km.nr, disc: km.disc, ageGroup: km.ageGroup,
          mot: km.mot, motKlubb: 'Klubb', motSpillere,
          res: ferdig ? km.res : '', vant: ferdig ? km.vant : null, sluttspill: !!km.sluttspill
        };
      });
      return { kamper, grupper: [] };
    }
    if (sti === '/cup2000live') {
      const alle = KAMPER[body.tournamentNavn] || [];
      const lag = (km) => ({ kampnr: km.nr, tid: `${km.dato} ${km.kl}`, disc: km.disc, discFull: `${km.disc} ${km.ageGroup}`,
        ageGroup: (km.ageGroup.match(/U\d+/) || [''])[0], sted: stedFor(km), spiller1: [], spiller2: [], mine: true });
      const kamper = alle.filter((km) => km.dato === idag && !spilt(km)).map(lag);
      const resultater = alle.filter(spilt).map(lag);
      // Gårsdagens resultater fra en annen hall – skal ikke påvirke dagens spillested.
      if (body.tournamentNavn === 'Haugerud: Haugerud Cup 2026') {
        resultater.push({ kampnr: '2', tid: '20-11 18:00', disc: 'DS', discFull: 'DS U15 A', ageGroup: 'U15', sted: 'Gamlehallen', spiller1: [], spiller2: [], mine: false });
      }
      return { kamper, resultater, kilder: [{ id: '7001', steder: Object.values(STED[idag] || {}).filter((v, i, a) => a.indexOf(v) === i) }] };
    }
    if (sti === '/cup2000program') {
      if (body.id) return { kamper: [], puljer: [] };
      const ider = body.cup2000Ider || [];
      if (ider.includes('7001')) {
        return { klasser: [
          { id: '7001', c: 1, e: 1, navn: 'U15 A Damesingle' }, { id: '7001', c: 1, e: 2, navn: 'U15 A Herredouble' },
          { id: '7001', c: 2, e: 1, navn: 'U15 X Mixed double' }, { id: '7001', c: 3, e: 1, navn: 'U17 A Damesingle' }] };
      }
      if (ider.includes('7002')) {
        return { klasser: [{ id: '7002', c: 1, e: 1, navn: 'U17 B Herresingle' }, { id: '7002', c: 1, e: 2, navn: 'U17 B Herredouble' }] };
      }
      return { klasser: [] };
    }
    return { ok: true };
  };
}
