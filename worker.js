import { buildPushPayload } from '@block65/webcrypto-web-push';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

// cup2000-oppsett per turnering (sesjonscookie, spillesteder, dagens dt) – spart i 10 min per isolate,
// så /cup2000live bare trenger én runde med kall.
const LIVE_OPPSETT = new Map();

let cachedCtx = null;
let ctxExpiry = 0;

async function getCtx() {
  const now = Date.now();
  if (cachedCtx && now < ctxExpiry) return cachedCtx;
  const hdrs = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml',
    'Accept-Language': 'nb-NO,nb;q=0.9'
  };
  const r = await fetch('https://badmintonportalen.no/', { headers: hdrs });
  const html = await r.text();
  const m = html.match(/SR_CallbackContext\s*=\s*['"]([^'"]{10,})['"]/);
  cachedCtx = m ? m[1] : null;
  ctxExpiry = now + 5 * 60 * 1000;
  return cachedCtx;
}

function json(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ 'Content-Type': 'application/json' }, CORS)
  });
}

// Alle cup2000-turneringer som passer navnet. Én turnering hos badmintonportalen kan være delt i flere
// hos cup2000 (f.eks. Vestlandsmesterskapet: U11/U13 for seg), så første treff er ikke nok.
async function finnCup2000IderPaaNavn(tournamentNavn) {
  if (!tournamentNavn) return [];
  return cup2000IderFraListe(await hentCup2000Liste(), tournamentNavn);
}

async function hentCup2000Liste() {
  return (await fetch('https://www.cup2000.dk/turnerings-system/Vis-turneringer/', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
}

// Skråstrek regnes som mellomrom: portalen skriver «KM / Sotra Open», cup2000 kan skrive «KM/Sotra Open».
function cup2000IderFraListe(listHtml, tournamentNavn) {
  const normStr = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&').replace(/^[^:]+:\s*/, '').toLowerCase().replace(/[-\/\s]+/g, ' ').trim();
  const navnNorm = normStr(String(tournamentNavn));
  if (!navnNorm) return [];
  const ider = [];
  for (const m of listHtml.matchAll(/onclick="selectTournament\((\d+)\)"[^>]*>.*?<td>(\d+)<\/td><td>[^<]*<\/td><td>([^<]+)<\/td>/gs)) {
    const rowName = normStr(m[3]);
    if ((rowName.includes(navnNorm) || navnNorm.includes(rowName.split(' ').slice(-3).join(' '))) && !ider.includes(m[1])) ider.push(m[1]);
  }
  return ider.slice(0, 4);
}

async function finnCup2000Id(body) {
  const m = String(body.cup2000Url || '').match(/tournamentid=(\d+)/i);
  if (m) return m[1];
  return (await finnCup2000IderPaaNavn(body.tournamentNavn))[0] || null;
}

const CUP_BASE = 'https://www.cup2000.dk/Publisher/SearchTournamentsService.aspx';
const CUP_UA = { 'User-Agent': 'Mozilla/5.0' };
function decEntCup(s) {
  return String(s).replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

// Alle klasser i en cup2000-turnering: [{ c, e, disc, ageGroup }]. Brukes av /cup2000 og /cup2000program.
async function hentCup2000Klasser(cup2000Id) {
  // Klasse-navigasjon (c=0) gir alle c/e-kombinasjoner
  const navJson = await (await fetch(`${CUP_BASE}?tournamentid=${cup2000Id}&c=0`, { headers: CUP_UA })).json();
  const classes = [];

  if (typeof navJson.data === 'string') {
    // renderMethod 1: HTML med klasse-lenker
    for (const row of navJson.data.matchAll(/<tr[^>]*><td>([^<]*)<\/td><td>(.*?)<\/td><\/tr>/gs)) {
      const ag = decEntCup(row[1].replace(/&nbsp;/g, '')).trim();   // «&#197;pen HC» → «Åpen HC»
      if (!ag || ag === 'Klasser') continue;
      for (const lm of row[2].matchAll(/c=(\d+)&(?:amp;)?e=(\d+)"[^>]*>([^<]+)<\/a>/g)) {
        classes.push({ c: lm[1], e: lm[2], disc: lm[3].trim(), ageGroup: ag });
      }
    }
  }

  if (!classes.length) {
    // Fallback: hent klasse-lenker fra HTML-siden (fungerer uavhengig av renderMethod)
    const pageHtml = await (await fetch(`https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=${cup2000Id}`, { headers: CUP_UA })).text();
    for (const lm of pageHtml.matchAll(/c=(\d+)&(?:amp;)?e=(\d+)"[^>]*>([^<]{2,40})<\/a>/g)) {
      const c = lm[1], e = lm[2], disc = lm[3].trim();
      if (!classes.some(x => x.c === c && x.e === e) && /single|double|mixed/i.test(disc)) {
        classes.push({ c, e, disc, ageGroup: '' });
      }
    }
  }

  // renderMethod=2 fra Cloudflare: cup2000.dk returnerer én klasse per c/e-kall.
  // Skan sekvensielt per c (e=0..4 parallelt per c) for å holde oss innenfor
  // Cloudflare free plans grense på 50 subrequests per request (det kommer flere
  // kall per klasse etterpå). Klassene ligger sammenhengende, men trenger ikke
  // starte på c=0 — derfor avbrytes først på en tom rad ETTER at noe er funnet.
  // Hardt tak på 35 kall totalt i skanningen.
  if (!classes.length && navJson.renderMethod === 2) {
    const MAKS_SKANN_KALL = 35;
    let skannKall = 0;
    for (let sc = 0; sc <= 14 && skannKall < MAKS_SKANN_KALL; sc++) {
      const ePairs = [];
      for (let se = 0; se <= 4; se++) ePairs.push(se);
      const gjenstaende = MAKS_SKANN_KALL - skannKall;
      const radePairs = ePairs.slice(0, gjenstaende);
      if (!radePairs.length) break;
      skannKall += radePairs.length;
      const c = String(sc);
      const scanResults = await Promise.all(radePairs.map(async (se) => {
        const e = String(se);
        try {
          const d = await (await fetch(`${CUP_BASE}?tournamentid=${cup2000Id}&c=${c}&e=${e}`, { headers: CUP_UA })).json();
          if (d.renderMethod === 2 && Array.isArray(d.data) && d.data[0] && d.data[0][2]) {
            return { c, e, disc: decEntCup(String(d.data[0][2])), ageGroup: '' };
          }
        } catch {}
        return null;
      }));
      const funnet = scanResults.filter(Boolean);
      funnet.forEach(r => {
        if (!classes.some(x => x.c === r.c && x.e === r.e)) classes.push(r);
      });
      if (!funnet.length && classes.length) break;
    }
  }
  return classes;
}

// "HH:MM DD-MM-YYYY" eller "YYYY-MM-DD HH:MM" → { dato: 'YYYY-MM-DD', kl: 'HH:MM' }
function kampDatoKl(raw) {
  const t = String(raw || '').trim();
  let m = t.match(/^(\d{1,2}:\d{2})\s+(\d{2})-(\d{2})-(\d{4})/);
  if (m) return { dato: `${m[4]}-${m[3]}-${m[2]}`, kl: m[1].padStart(5, '0') };
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}:\d{2})/);
  if (m) return { dato: `${m[1]}-${m[2]}-${m[3]}`, kl: m[4].padStart(5, '0') };
  m = t.match(/(\d{1,2}:\d{2})/);
  return { dato: '', kl: m ? m[1].padStart(5, '0') : '' };
}

function parseKampTid(raw) {
  const rawTime = String(raw || '');
  const tp = rawTime.trim().split(/\s+/);
  let timeStr;
  if (tp.length >= 2) {
    const p0 = tp[0], p1 = tp[1];
    if (/^\d{4}-\d{2}-\d{2}$/.test(p0)) {
      // ISO "YYYY-MM-DD HH:MM" → "DD-MM HH:MM"
      const dp2 = p0.split('-');
      timeStr = dp2[2] + '-' + dp2[1] + ' ' + p1.substring(0, 5);
    } else if (/^\d{2}:\d{2}/.test(p0)) {
      // "HH:MM DD-MM-YYYY" eller "HH:MM DD-MM" → "DD-MM HH:MM"
      timeStr = p1.substring(0, 5) + ' ' + p0.substring(0, 5);
    } else {
      timeStr = p0.substring(0, 5) + ' ' + p1.substring(0, 5);
    }
  } else {
    timeStr = tp[0] || '';
  }
  return timeStr;
}

async function handleRequest(request, env) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS });
  }

  const url = new URL(request.url);
  const path = url.pathname;

  // Feilsøking fra mobil: viser utdrag av cup2000-sidens JavaScript som handler om cookies/spillested,
  // så vi kan se hvordan siden velger spillested. GET /cup2000js?id=11080
  if (path === '/cup2000js') {
    const id = (url.searchParams.get('id') || '').replace(/\D/g, '');
    if (!id) return new Response('Mangler ?id=', { status: 400, headers: CORS });
    const UA = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' };
    const side = await fetch(`https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=${id}&o=1`, { headers: UA });
    const html = await side.text();
    const ut = [];
    const cookies = typeof side.headers.getSetCookie === 'function' ? side.headers.getSetCookie() : [side.headers.get('set-cookie') || ''];
    ut.push('== Set-Cookie fra siden: ' + cookies.map(c => c.split(';')[0].split('=')[0]).join(', '));
    const kilder = [{ navn: 'side', tekst: html }];
    const srcer = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => m[1])
      .filter(src => !/jquery|bootstrap|signalr|google|gtag|analytics|cookiebot|facebook/i.test(src)).slice(0, 8);
    ut.push('== Skript: ' + srcer.join(' , '));
    await Promise.all(srcer.map(async src => {
      try {
        const abs = new URL(src, 'https://www.cup2000.dk/turnerings-system/Vis-turneringer/').toString();
        kilder.push({ navn: abs.replace('https://www.cup2000.dk', ''), tekst: await (await fetch(abs, { headers: UA })).text() });
      } catch (e) { ut.push('!! kunne ikke hente ' + src); }
    }));
    // ?s=ord1|ord2 søker etter egne ord (bare bokstaver/tall/_), f.eks. ?s=period|venue|date
    const sok = (url.searchParams.get('s') || '').split('|').map(x => x.replace(/[^\w]/g, '')).filter(Boolean);
    const monster = sok.length ? new RegExp(sok.join('|'), 'gi')
      : /document\.cookie|setCookie|getCookie|\$\.cookie|localStorage|sessionStorage|SearchTournamentsService|[?&](p|pl|place|sted|l|loc)=|selectPlace|Place|spillested|onchange/gi;
    const maks = sok.length ? 60 : 25, foer = sok.length ? 200 : 120, etter = sok.length ? 260 : 160;
    for (const k of kilder) {
      const funn = [];
      let m;
      monster.lastIndex = 0;
      while ((m = monster.exec(k.tekst)) !== null && funn.length < maks) {
        const fra = Math.max(0, m.index - foer), til = Math.min(k.tekst.length, m.index + etter);
        if (funn.length && fra < funn[funn.length - 1].til) { funn[funn.length - 1].til = til; continue; }
        funn.push({ fra, til });
      }
      if (!funn.length) continue;
      ut.push('\n== ' + k.navn + ' (' + k.tekst.length + ' tegn)');
      funn.forEach(f => ut.push('… ' + k.tekst.slice(f.fra, f.til).replace(/\s+/g, ' ') + ' …'));
    }
    return new Response(ut.join('\n').slice(0, 30000), { headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  if (path === '/debug') {
    const ctx2 = await getCtx();
    return json({ found: !!ctx2, ctx: ctx2 ? ctx2.substring(0, 20) + '...' : null });
  }

  if (path === '/search') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const ctx = await getCtx();
    if (!ctx) return json({error: 'Ingen session'}, 500);
    const sr = await fetch('https://badmintonportalen.no/SportsResults/Components/WebService1.asmx/SearchPlayer', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        callbackcontextkey: ctx, selectfunction: 'SP1',
        name: body.navn, clubid: '', playernumber: '', gender: '',
        agegroupid: '', searchteam: false, licenseonly: false,
        agegroupcontext: 0, tournamentdate: ''
      })
    });
    const sdata = await sr.json();
    const shtml = String((sdata.d && (sdata.d.Html || sdata.d.html)) || '');
    // Finn alle player-IDs (samme regex som før — vi vet den virker)
    const hits = [];
    const re2 = /SP1\('(\d+)'/g;
    let m2;
    while ((m2 = re2.exec(shtml)) !== null) hits.push(m2[1]);

    // SP1('id','nr','Navn Navnesen','xx','Klubb','M') — parse direkte fra argumentene
    const players = hits.map(pid => {
      const idx = shtml.indexOf("SP1('" + pid + "'");
      const chunk = shtml.substring(idx, idx + 200);
      const m = chunk.match(/SP1\('[^']*',\s*'[^']*',\s*'([^']+)',\s*'[^']*',\s*'([^']*)'/);
      return { id: pid, navn: m ? m[1] : '', klubb: m ? m[2] : '' };
    });
    if (!players.length) {
      if (env.ANALYTICS) env.ANALYTICS.writeDataPoint({ blobs: [body.navn || '', body.klubb || '', 'not_found'], doubles: [0], indexes: ['search'] });
      return json({error: 'Spiller ikke funnet'}, 404);
    }
    // Hvis bare autocomplete (ingen klubb oppgitt), returner alle treff
    if (body.autocomplete) return json({ players });
    // Velg beste treff basert på klubb
    const klubbLower = (body.klubb || '').toLowerCase();
    let best = players[0];
    if (klubbLower && players.length > 1) {
      const match = players.find(p => p.klubb.toLowerCase().indexOf(klubbLower) !== -1);
      if (match) best = match;
    }
    if (env.ANALYTICS) env.ANALYTICS.writeDataPoint({ blobs: [body.navn || '', body.klubb || '', 'found', best.id], doubles: [players.length], indexes: ['search'] });
    return json({ playerid: best.id, players });
  }

  if (path === '/api') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const TILLATTE_METODER = ['SearchPlayer', 'GetPlayerProfile', 'GetSeasonPlan', 'SearchRegistrationsByClass', 'SearchTournamentResults', 'SearchTournamentMatches'];
    if (!TILLATTE_METODER.includes(body.method)) return json({error: 'Metode ikke tillatt'}, 403);

    // Resultater og tidligere sesongers profiler endrer seg sjelden; nåværende sesongs
    // profil caches ikke, ellers blir rankingen utdatert.
    const naa = new Date();
    const gjeldendeSesong = 2000000 + (naa.getMonth() >= 6 ? naa.getFullYear() : naa.getFullYear() - 1);
    let ttl = 0;
    if (body.method === 'SearchTournamentMatches' || body.method === 'SearchTournamentResults') ttl = 3600;
    // Påmeldinger siler inn før fristen og ligger fast etter trekningen. Deltakerlista henter
    // alle klasser i en turnering, så uten cache blir det mange kall mot badmintonportalen.
    if (body.method === 'SearchRegistrationsByClass') ttl = 600;
    if (body.method === 'GetPlayerProfile' && Number(body.data && body.data.seasonid) < gjeldendeSesong) ttl = 7 * 86400;
    const cacheKey = ttl ? new Request('https://cache.goodminton.no/api/' + body.method + '?' + encodeURIComponent(JSON.stringify(body.data))) : null;
    if (cacheKey && !body.fersk) {
      const hit = await caches.default.match(cacheKey);
      if (hit) return json(await hit.json());
    }

    const ctx = await getCtx();
    if (!ctx) return json({error: 'Kunne ikke hente session fra badmintonportalen.no'}, 500);
    body.data.callbackcontextkey = ctx;
    const r = await fetch('https://badmintonportalen.no/SportsResults/Components/WebService1.asmx/' + body.method, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body.data)
    });
    const result = await r.json();
    // Tomme svar (f.eks. resultater som ikke er publisert ennå) caches ikke.
    const html = result && result.d && (result.d.Html || result.d.html);
    if (cacheKey && r.ok && html) {
      await caches.default.put(cacheKey, new Response(JSON.stringify(result), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttl }
      }));
    }
    return json(result);
  }

  if (path === '/app') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    if (body.command !== 18) return json({error: 'Metode ikke tillatt'}, 403);
    const r = await fetch('https://badmintonportalen.no/SportsResults/Services/App.aspx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await r.json();
    return json(result);
  }

  if (path === '/cup2000debug') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    let cup2000Id2 = body.tournamentId || null;
    if (!cup2000Id2 && body.tournamentNavn) {
      const navnNorm2 = body.tournamentNavn.replace(/^[^:]+:\s*/, '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (navnNorm2) {
        const listHtml2 = await (await fetch('https://www.cup2000.dk/turnerings-system/Vis-turneringer/', { headers: { 'User-Agent': 'Mozilla/5.0' } })).text();
        for (const m of listHtml2.matchAll(/onclick="selectTournament\((\d+)\)"[^>]*>.*?<td>(\d+)<\/td><td>[^<]*<\/td><td>([^<]+)<\/td>/gs)) {
          const rowName = m[3].toLowerCase().replace(/\s+/g, ' ').trim();
          if (rowName.includes(navnNorm2) || navnNorm2.includes(rowName.split(' ').slice(-3).join(' '))) { cup2000Id2 = m[1]; break; }
        }
      }
    }
    if (!cup2000Id2) return json({ error: 'Turnering ikke funnet' });
    const BASE3 = 'https://www.cup2000.dk/Publisher/SearchTournamentsService.aspx';
    const UA3 = { 'User-Agent': 'Mozilla/5.0' };
    const c2 = String(body.c || '0'), e2 = String(body.e || '0');
    const p2 = body.p !== undefined ? '&p=' + body.p : '';
    const g2 = body.g !== undefined ? '&g=' + body.g : '';
    const e2param = body.e !== undefined ? '&e=' + e2 : '';
    const raw2 = await (await fetch(BASE3 + '?tournamentid=' + cup2000Id2 + '&c=' + c2 + e2param + p2 + g2, { headers: UA3 })).text();
    return json({ cup2000Id: cup2000Id2, raw: raw2.substring(0, 3000) });
  }

  if (path === '/cup2000') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }

    // Steg 1: Finn cup2000 tournamentId — prøv URL først, deretter navnematching
    const cup2000Id = await finnCup2000Id(body);
    if (!cup2000Id) return json({ kamper: [] });

    // Finner vi ikke spilleren i den første turneringen, prøves de andre som passer navnet
    // (delt turnering, f.eks. U11/U13 i en egen cup2000-turnering uten lenke fra portalen).
    if (!body._kandidat && body.tournamentNavn) {
      const kjor = id => handleRequest(new Request(request.url, { method: 'POST',
        body: JSON.stringify({ ...body, cup2000Url: 'tournamentid=' + id, _kandidat: true }) }), env);
      const forste = await kjor(cup2000Id);
      const d1 = await forste.clone().json().catch(() => ({}));
      if (d1.kamper && d1.kamper.length) return forste;
      const andre = (await finnCup2000IderPaaNavn(body.tournamentNavn).catch(() => [])).filter(x => x !== String(cup2000Id));
      for (const id of andre.slice(0, 2)) {
        const svar = await kjor(id);
        const d = await svar.clone().json().catch(() => ({}));
        if (d.kamper && d.kamper.length) return svar;
      }
      return forste;
    }

    const BASE = 'https://www.cup2000.dk/Publisher/SearchTournamentsService.aspx';
    const UA = { 'User-Agent': 'Mozilla/5.0' };

    const DISC_MAP = [
      ['herresingle', 'HS'], ['damesingle', 'DS'],
      ['herredouble', 'HD'], ['damedouble', 'DD'],
      ['mixed', 'MD']
    ];
    function discCode(name) {
      const n = name.toLowerCase();
      for (const [k, v] of DISC_MAP) if (n.includes(k)) return v;
      return '';
    }
    function decEnt(s) {
      return s.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
    }

    // Bruk hele navnet for matching (ikke bare etternavn) for å unngå falske treff
    const navnFull = (body.navn || '').toLowerCase();
    const navnLower = navnFull;
    const klubbLower = (body.klubb || '').toLowerCase();

    // Steg 2: Finn alle klasser (c/e-kombinasjoner)
    const classes = await hentCup2000Klasser(cup2000Id);

    if (!classes.length) return json({ kamper: [] });

    // Steg 3: Per klasse — finn spillerens puljer, hent kamper per pulje
    const fetchClass = async ({ c, e, disc, ageGroup }) => {
      const d = await (await fetch(`${BASE}?tournamentid=${cup2000Id}&c=${c}&e=${e}`, { headers: UA })).json();
      if (!Array.isArray(d.data)) return { kamper: [], grupper: [] };
      const dc = discCode(disc);

      // renderMethod=3: klassen har kun én pulje — cup2000 returnerer puljedata direkte
      // (data[0] = tittelstring med "Pulje"). Behandle som vanlig puljedata.
      if (d.renderMethod === 3 && typeof d.data[0] === 'string') {
        const kamper = [];
        const grupper = [];
        const spillerMap = {};
        for (const s of (d.data[1] || [])) {
          const idx = s[0];
          const navnArr = Array.isArray(s[5]) ? s[5].map(n => decEnt(String(n))) : [];
          spillerMap[idx] = navnArr.map(n => ({ navn: n.split(',')[0].trim(), klubb: (n.split(',')[1] || '').trim() }));
        }
        const matchNavn3 = (navn) => {
          const n = navn.toLowerCase();
          const parts = navnFull.split(' ').filter(Boolean);
          return parts.length >= 2 ? n.includes(parts[0]) && n.includes(parts[parts.length - 1]) : n.includes(navnFull);
        };
        const erMeg = Object.values(spillerMap).some(arr => arr.some(s => matchNavn3(s.navn)));
        if (!erMeg) return { kamper: [], grupper: [] };
        const rounds3 = Array.isArray(d.data[2]) && Array.isArray(d.data[2][0]) ? d.data[2][0] : [];
        for (const match of rounds3) {
          if (!Array.isArray(match)) continue;
          const p1idx = match[8], p2idx = match[9];
          const sp1list = spillerMap[p1idx] || [];
          const sp2list = spillerMap[p2idx] || [];
          const isSp1 = sp1list.some(s => matchNavn3(s.navn));
          const isSp2 = sp2list.some(s => matchNavn3(s.navn));
          if (!isSp1 && !isSp2) continue;
          const motSpillere = isSp1 ? sp2list : sp1list;
          const mot = motSpillere.map(s => s.navn).join(' / ');
          const motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');
          const timeStr = parseKampTid(match[2]);
          const bane = String(match[0] || '');
          const scoreStr = String(match[3] || '').trim();
          const vinner = match[5];
          let res = '';
          if (scoreStr) res = scoreStr.split(/\s+/).map(s => { const pts = s.split('/'); return pts.length === 2 ? (isSp1 ? `${pts[0]}-${pts[1]}` : `${pts[1]}-${pts[0]}`) : s; }).join(', ');
          const vant = vinner ? (isSp1 ? vinner === 1 : vinner === 2) : null;
          kamper.push({ tid: timeStr, bane, disc: dc, mot, motKlubb, motSpillere, ageGroup, res, vant });
        }
        // Standings
        const navnParts = navnFull.split(' ').filter(Boolean);
        const spillereListe = (d.data[1] || []).map(s => {
          const navnArr = Array.isArray(s[5]) ? s[5].map(n => decEnt(String(n))) : [];
          const navn = navnArr.map(n => n.split(',')[0].trim()).join(' / ');
          const klubb = navnArr.map(n => (n.split(',')[1] || '').trim()).filter(Boolean)[0] || '';
          const erMegS = navnArr.some(n => navnParts.every(p => n.toLowerCase().includes(p)));
          return { pos: String(s[4] || ''), navn, klubb, kV: s[7] || 0, kT: s[8] || 0, sV: s[9] || 0, sT: s[10] || 0, erMeg: erMegS };
        });
        if (spillereListe.length) grupper.push({ disc: dc, ageGroup, spillere: spillereListe });
        return { kamper, grupper };
      }

      // Sjekk om dette er direkte sluttspill-struktur (data[0] er string = tittel, ikke pulje)
      if (typeof d.data[0] === 'string') {
        // Direkte sluttspill: behandle d.data som spJson.data
        const kamper = [];
        const matchNavn2 = (navn) => {
          const n = navn.toLowerCase();
          const parts = navnFull.split(' ').filter(Boolean);
          return parts.length >= 2
            ? n.includes(parts[0]) && n.includes(parts[parts.length - 1])
            : n.includes(navnFull);
        };
        const seedMap2 = {};
        for (const s of (d.data[1] || [])) {
          if (!Array.isArray(s)) continue;
          const idx = s[0];
          const navnArr = Array.isArray(s[3]) ? s[3].map(n => decEnt(String(n))) : [];
          if (navnArr.length) seedMap2[idx] = navnArr.map(n => ({ navn: n.split(',')[0].trim(), klubb: (n.split(',')[1] || '').trim() }));
        }
        const runder2 = Array.isArray(d.data[2]) ? d.data[2] : [];

        // Bygg kart: kampNr → { sp1: [...], sp2: [...] } for oppslag av "Vinder af kamp X"
        const kampNrMap = {};
        for (const runde of runder2) {
          if (!Array.isArray(runde) || !Array.isArray(runde[1])) continue;
          const kl = Array.isArray(runde[1][0]) ? runde[1][0] : runde[1];
          for (const m of kl) {
            if (!Array.isArray(m)) continue;
            kampNrMap[String(m[0])] = { sp1: seedMap2[m[8]] || [], sp2: seedMap2[m[9]] || [] };
          }
        }

        for (const runde of runder2) {
          if (!Array.isArray(runde) || !Array.isArray(runde[1])) continue;
          const kampliste = Array.isArray(runde[1][0]) ? runde[1][0] : runde[1];
          for (const match of kampliste) {
            if (!Array.isArray(match)) continue;

            // Løs opp "Vinder af kamp X" — idx === -1 betyr ukjent spiller
            const resolveSpiller = (idx, navnTekstArr) => {
              if (idx !== -1) return seedMap2[idx] || [];
              // Finn kamp-nr fra tekst som "Vinder af kamp 62"
              const tekst = Array.isArray(navnTekstArr) ? (navnTekstArr[0] || '') : '';
              const km = String(tekst).match(/kamp\s+(\d+)/i);
              if (!km) return [];
              const ref = kampNrMap[km[1]];
              if (!ref) return [];
              // Returner begge spillere fra den refererte kampen
              return [...ref.sp1, ...ref.sp2];
            };

            const spiller1 = resolveSpiller(match[8], match[6]);
            const spiller2 = resolveSpiller(match[9], match[7]);
            const isSp1 = spiller1.some(s => matchNavn2(s.navn));
            const isSp2 = spiller2.some(s => matchNavn2(s.navn));
            if (!isSp1 && !isSp2) continue;
            const motSpillere = isSp1 ? spiller2 : spiller1;
            // Bygg motstander-tekst: ved ukjent, bruk "Vinder av kamp X" basert på ref-kampens spillere
            const motIdx = isSp1 ? match[9] : match[8];
            const erUkjentMot = motIdx === -1;
            const motNavnTekst = isSp1 ? match[7] : match[6];
            let mot, motKlubb;
            if (erUkjentMot && motSpillere.length > 0) {
              // Vis hvem som kan bli motstander (begge lag i ref-kampen)
              const tekst = Array.isArray(motNavnTekst) ? (motNavnTekst[0] || '') : String(motNavnTekst || '');
              const km2 = tekst.match(/kamp\s+(\d+)/i);
              if (km2) {
                const ref2 = kampNrMap[km2[1]];
                if (ref2 && ref2.sp1.length && ref2.sp2.length) {
                  const lag1 = ref2.sp1.map(s => s.navn).join('/');
                  const lag2 = ref2.sp2.map(s => s.navn).join('/');
                  mot = 'Vinner av ' + lag1 + ' vs ' + lag2;
                  motKlubb = '';
                } else {
                  mot = motSpillere.map(s => s.navn).join(' / ');
                  motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');
                }
              } else {
                mot = motSpillere.map(s => s.navn).join(' / ');
                motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');
              }
            } else {
              mot = motSpillere.map(s => s.navn).join(' / ');
              motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');
            }
            const timeStr = parseKampTid(match[2]);
            const bane = String(match[0] || '');
            const scoreStr = String(match[3] || '').trim();
            const vinner = match[5];
            let res = '';
            if (scoreStr) {
              res = scoreStr.split(/\s+/).map(s => {
                const pts = s.split('/');
                return pts.length === 2 ? (isSp1 ? `${pts[0]}-${pts[1]}` : `${pts[1]}-${pts[0]}`) : s;
              }).join(', ');
            }
            const vant = vinner ? (isSp1 ? vinner === 1 : vinner === 2) : null;
            kamper.push({ tid: timeStr, bane, disc: dc, mot, motKlubb, motSpillere, ageGroup, res, vant, sluttspill: true });
          }
        }
        return { kamper, grupper: [] };
      }

      const puljer = d.data[0] && Array.isArray(d.data[0][3]) ? d.data[0][3] : [];

      // Finn puljer der spilleren er med
      const minePuljer = [];
      for (const pulje of puljer) {
        const puljeId = pulje[0];
        const spillere = Array.isArray(pulje[1]) ? pulje[1] : [];
        // Pulje-spillere: s = [0, ["Navn, Klubb"]] (enkelt) eller [0, ["Sp1, Klubb", "Sp2, Klubb"]] (double)
        const harSpiller = spillere.some(s => {
          const navnArr = Array.isArray(s[1]) ? s[1] : [];
          return navnArr.some(n => {
            const entry = decEnt(String(n)).toLowerCase();
            const parts = navnFull.split(' ').filter(Boolean);
            return parts.length >= 2
              ? entry.includes(parts[0]) && entry.includes(parts[parts.length - 1])
              : entry.includes(navnFull);
          });
        });
        if (harSpiller) minePuljer.push(puljeId);
      }

      const matchNavn = (navn) => {
        const n = navn.toLowerCase();
        const parts = navnFull.split(' ').filter(Boolean);
        return parts.length >= 2
          ? n.includes(parts[0]) && n.includes(parts[parts.length - 1])
          : n.includes(navnFull);
      };

      // Spiller er ikke i denne klassen — hopp over (unngår unødvendige subrequests)
      if (minePuljer.length === 0) return { kamper: [], grupper: [] };

      // Hent kamper og gruppestandings for hver pulje
      const kamper = [];
      const grupper = [];
      for (const puljeId of minePuljer) {
        let pd;
        try { pd = await (await fetch(`${BASE}?tournamentid=${cup2000Id}&c=${c}&e=${e}&p=0&g=${puljeId}`, { headers: UA })).json(); }
        catch(e) { continue; }
        if (!Array.isArray(pd.data) || pd.data.length < 3) continue;

        // pd.data[1] = standings: [playerIdx, ?, ?, ?, "pos", ["Navn, Klubb"], played, kV, kT, sV, sT, pV, pT, pts]
        // Bygg spillerMap fra standings for motstanderoppslag i kamper
        const spillerMap = {};
        for (const s of (pd.data[1] || [])) {
          const idx = s[0];
          const navnArr = Array.isArray(s[5]) ? s[5].map(n => decEnt(String(n))) : [];
          spillerMap[idx] = navnArr.map(n => ({
            navn: n.split(',')[0].trim(),
            klubb: (n.split(',')[1] || '').trim()
          }));
        }

        // pd.data[2][0] = kamparray: [bane, ?, tid, scoreStr, ?, ?, [], [], p1idx, p2idx, ?, ...]
        // scoreStr = "4/21 6/21" (mellomrom-separerte sett, slash mellom p1/p2)
        const rounds = Array.isArray(pd.data[2]) && Array.isArray(pd.data[2][0]) ? pd.data[2][0] : [];
        for (const match of rounds) {
          if (!Array.isArray(match)) continue;
          const p1idx = match[8], p2idx = match[9];
          const sp1list = spillerMap[p1idx] || [];
          const sp2list = spillerMap[p2idx] || [];
          const isSp1 = sp1list.some(s => matchNavn(s.navn));
          const isSp2 = sp2list.some(s => matchNavn(s.navn));
          if (!isSp1 && !isSp2) continue;

          const motSpillere = isSp1 ? sp2list : sp1list;
          const mot = motSpillere.map(s => s.navn).join(' / ');
          const motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');

          // Tidsformat: "HH:MM DD-MM-YYYY" → "DD-MM HH:MM"
          const timeStr = parseKampTid(match[2]);
          const bane = String(match[0] || '');

          // Resultat: match[3] = scoreStr "4/21 6/21"
          const scoreStr = String(match[3] || '').trim();
          const vinner = match[5]; // 1=sp1 vant, 2=sp2 vant
          let res = '';
          if (scoreStr) {
            res = scoreStr.split(/\s+/).map(s => {
              const pts = s.split('/');
              if (pts.length === 2) return isSp1 ? `${pts[0]}-${pts[1]}` : `${pts[1]}-${pts[0]}`;
              return s;
            }).join(', ');
          }
          const vant = vinner ? (isSp1 ? vinner === 1 : vinner === 2) : null;

          kamper.push({ tid: timeStr, bane, disc: dc, mot, motKlubb, motSpillere, ageGroup, res, vant });
        }

        // Standings direkte fra pd.data[1]: [idx, ?, ?, ?, "pos", ["Navn, Klubb"], played, kV, kT, sV, sT, ...]
        const navnParts = navnFull.split(' ').filter(Boolean);
        const spillereListe = (pd.data[1] || []).map(s => {
          // s[5] kan ha flere navn for doubles/mix: ["Sp1, Klubb", "Sp2, Klubb"]
          const navnArr = Array.isArray(s[5]) ? s[5].map(n => decEnt(String(n))) : [];
          const navn = navnArr.map(n => n.split(',')[0].trim()).join(' / ');
          const klubbArr = [...new Set(navnArr.map(n => (n.split(',')[1] || '').trim()).filter(Boolean))];
          const klubb = klubbArr.join(' / ');
          const erMeg = navnArr.some(n => navnParts.length >= 2
            ? n.toLowerCase().includes(navnParts[0].toLowerCase()) && n.toLowerCase().includes(navnParts[navnParts.length - 1].toLowerCase())
            : n.toLowerCase().includes(navnFull.toLowerCase()));
          return { pos: parseInt(s[4]) || 0, navn, klubb, kV: s[7] || 0, kT: s[8] || 0, sV: s[9] || 0, sT: s[10] || 0, erMeg };
        }).sort((a, b) => a.pos - b.pos);
        if (spillereListe.length > 0) grupper.push({ disc: dc, ageGroup, spillere: spillereListe });
      }

      // Sluttspill (knockout): hent p=1, p=2, p=3, ... til ingen data
      // Struktur: data[0]=tittel, data[1]=[[idx,?,pos,[navn]],...], data[2]=[[rundeId,[kamper]],...]
      // Kamp: [bane, ?, "HH:MM DD-MM-YYYY", scoreStr, ?, vinner(1/2), [], [], sp1idx, sp2idx, ...]
      try {
        for (let pNum = 1; pNum <= 10; pNum++) {
          const spJson = await (await fetch(`${BASE}?tournamentid=${cup2000Id}&c=${c}&e=${e}&p=${pNum}`, { headers: UA })).json();
          if (!Array.isArray(spJson.data) || spJson.data.length < 3 || typeof spJson.data[0] !== 'string') break;

          // Bygg seedMap fra data[1]: [idx, ?, pos, ["Navn, Klubb"]]
          const seedMap = {};
          for (const s of (spJson.data[1] || [])) {
            if (!Array.isArray(s)) continue;
            const idx = s[0];
            const navnArr = Array.isArray(s[3]) ? s[3].map(n => decEnt(String(n))) : [];
            if (navnArr.length) seedMap[idx] = navnArr.map(n => ({ navn: n.split(',')[0].trim(), klubb: (n.split(',')[1] || '').trim() }));
          }

          // data[2] = [[rundeId, [[kamp1,kamp2,...], null]], ...]
          const runder = Array.isArray(spJson.data[2]) ? spJson.data[2] : [];
          for (const runde of runder) {
            if (!Array.isArray(runde) || !Array.isArray(runde[1])) continue;
            const kampliste = Array.isArray(runde[1][0]) ? runde[1][0] : runde[1];
            for (const match of kampliste) {
              if (!Array.isArray(match)) continue;
              const spiller1 = seedMap[match[8]] || [];
              const spiller2 = seedMap[match[9]] || [];
              const isSp1 = spiller1.some(s => matchNavn(s.navn));
              const isSp2 = spiller2.some(s => matchNavn(s.navn));
              if (!isSp1 && !isSp2) continue;

              const motSpillere = isSp1 ? spiller2 : spiller1;
              if (!motSpillere.length || !motSpillere[0].navn) continue;
              const mot = motSpillere.map(s => s.navn).join(' / ');
              const motKlubb = [...new Set(motSpillere.map(s => s.klubb).filter(Boolean))].join(' / ');

              // Tid: "HH:MM DD-MM-YYYY"
              const timeStr = parseKampTid(match[2]);
              const bane = String(match[0] || '');

              // Score: "21/9 21/18" — vinner er match[5]: 1=sp1, 2=sp2
              const scoreStr = String(match[3] || '').trim();
              const vinner = match[5]; // 1=sp1 vant, 2=sp2 vant
              let res = '';
              if (scoreStr) {
                res = scoreStr.split(/\s+/).map(s => {
                  const pts = s.split('/');
                  if (pts.length === 2) return isSp1 ? `${pts[0]}-${pts[1]}` : `${pts[1]}-${pts[0]}`;
                  return s;
                }).join(', ');
              }
              const vant = vinner ? (isSp1 ? vinner === 1 : vinner === 2) : null;

              kamper.push({ tid: timeStr, bane, disc: dc, mot, motKlubb, motSpillere, ageGroup, res, vant, sluttspill: true });
            }
          }
        }
      } catch(e) { /* sluttspill ikke tilgjengelig */ }

      return { kamper, grupper };
    };

    const allResults = await Promise.all(classes.map(c => fetchClass(c).catch(() => ({ kamper: [], grupper: [] }))));
    const kamper = allResults.flatMap(r => r.kamper).sort((a, b) => (a.tid || '').localeCompare(b.tid || ''));
    const grupper = allResults.flatMap(r => r.grupper);
    return json({ kamper, grupper });
  }

  // Hele programmet for en turnering, én klasse om gangen (som deltakerlista).
  // Uten id: { klasser: [{ id, c, e, navn, hall }] } for alle cup2000-ID-ene (én per hall).
  // Med id/c/e: { kamper: [{ dato, kl, nr, runde, sp1, sp2, sett, vinner }] } for én klasse –
  // alle puljekamper og sluttspill, sortert på tid.
  if (path === '/cup2000program') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const tall = v => String(v == null ? '' : v).replace(/\D/g, '');
    const ider = [...new Set((body.cup2000Ider || []).map(tall).filter(Boolean))].slice(0, 3);
    const id = tall(body.id), c = tall(body.c), e = tall(body.e);
    // Portalen lenker ikke alltid til cup2000, og ikke alltid til alle delene av en delt turnering –
    // ta derfor også med turneringene som passer navnet.
    if (!id && body.tournamentNavn) {
      const funnet = await finnCup2000IderPaaNavn(body.tournamentNavn).catch(() => []);
      for (const x of funnet) if (ider.length < 3 && !ider.includes(x)) ider.push(x);
    }
    if (!id && !ider.length) return json(body.tournamentNavn ? { klasser: [] } : { error: 'Mangler cup2000-ID' }, body.tournamentNavn ? 200 : 400);
    if (id && (!c || !e)) return json({ error: 'Mangler klasse' }, 400);

    // Klasselista endrer seg nesten aldri; kampene får resultater underveis.
    const ttl = id ? 60 : 600;
    const cacheKey = new Request('https://cache.goodminton.no/cup2000program?' + encodeURIComponent(JSON.stringify(id ? { id, c, e } : { ider })));
    if (!body.fersk) {
      const hit = await caches.default.match(cacheKey);
      if (hit) return json(await hit.json());
    }
    const svar = async data => {
      if ((data.klasser && data.klasser.length) || (data.kamper && data.kamper.length)) {
        await caches.default.put(cacheKey, new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=' + ttl }
        }));
      }
      return json(data);
    };

    if (!id) {
      const lister = await Promise.all(ider.map(x => hentCup2000Klasser(x).catch(() => [])));
      const klasser = [];
      lister.forEach((liste, i) => liste.forEach(k => klasser.push({
        id: ider[i], c: k.c, e: k.e, idx: i,
        navn: ((k.ageGroup ? k.ageGroup + ' ' : '') + decEntCup(k.disc)).trim()
      })));
      // «Hall N» bare når samme klasse finnes i flere turneringer (delt på haller). Er turneringen
      // delt på aldersklasser (U11/U13 for seg), er klassenavnene unike og trenger ingen merking.
      const antall = {};
      klasser.forEach(k => { antall[k.navn] = (antall[k.navn] || 0) + 1; });
      klasser.forEach(k => { k.hall = antall[k.navn] > 1 ? 'Hall ' + (k.idx + 1) : ''; delete k.idx; });
      return svar({ klasser });
    }

    const hent = async q => (await fetch(`${CUP_BASE}?tournamentid=${id}&c=${c}&e=${e}${q}`, { headers: CUP_UA })).json();
    const navnFra = arr => (Array.isArray(arr) ? arr : []).map(n => {
      const t = decEntCup(String(n)).replace(/^Vinder af kamp/i, 'Vinner av kamp');
      return { navn: t.split(',')[0].trim(), klubb: (t.split(',')[1] || '').trim() };
    });
    const kamper = [];
    const puljeTabeller = [];
    const leggTil = (m, runde, kart) => {
      if (!Array.isArray(m)) return;
      // idx -1 = ukjent ennå (sluttspill): navnetekst som «Vinder af kamp 62» ligger i m[6]/m[7]
      const side = (idx, tekst) => (idx !== -1 && kart[idx]) ? kart[idx] : navnFra(tekst);
      const score = String(m[3] || '').trim();
      kamper.push(Object.assign(kampDatoKl(m[2]), {
        nr: String(m[0] == null ? '' : m[0]), runde,
        sp1: side(m[8], m[6]), sp2: side(m[9], m[7]),
        sett: score ? score.split(/\s+/).map(x => x.replace('/', '-')) : [],
        vinner: m[5] === 1 || m[5] === 2 ? m[5] : 0
      }));
    };
    const pulje = (data, navn) => {
      const kart = {};
      for (const s of (data[1] || [])) if (Array.isArray(s)) kart[s[0]] = navnFra(s[5]);
      const liste = Array.isArray(data[2]) && Array.isArray(data[2][0]) ? data[2][0] : [];
      for (const m of liste) leggTil(m, navn, kart);
      // Stilling: [idx, ?, ?, ?, "pos", ["Navn, Klubb", …], spilt, kV, kT, sV, sT, …]
      const spillere = (data[1] || []).filter(Array.isArray).map(s => ({
        pos: parseInt(s[4]) || 0, sp: kart[s[0]] || [], kV: s[7] || 0, kT: s[8] || 0, sV: s[9] || 0, sT: s[10] || 0
      })).sort((a, b) => (a.pos || 99) - (b.pos || 99));
      if (spillere.length) puljeTabeller.push({ navn, spillere });
    };
    const sluttspill = (data) => {
      const tittel = decEntCup(String(data[0] || '')).trim().replace(/sluttspil\b/i, 'sluttspill') || 'Sluttspill';
      const kart = {};
      for (const s of (data[1] || [])) if (Array.isArray(s)) kart[s[0]] = navnFra(s[3]);
      for (const runde of (Array.isArray(data[2]) ? data[2] : [])) {
        if (!Array.isArray(runde) || !Array.isArray(runde[1])) continue;
        const liste = Array.isArray(runde[1][0]) ? runde[1][0] : runde[1];
        for (const m of liste) leggTil(m, tittel, kart);
      }
    };

    let d;
    try { d = await hent(''); } catch(err) { return json({ error: 'Kunne ikke hente klassen fra cup2000' }, 502); }
    if (!Array.isArray(d.data)) return svar({ kamper: [] });
    if (d.renderMethod === 3 && typeof d.data[0] === 'string') {
      pulje(d.data, decEntCup(d.data[0]).trim() || 'Pulje');           // klasse med én pulje
    } else if (typeof d.data[0] === 'string') {
      sluttspill(d.data);                                             // rent sluttspill
    } else {
      // Maks 30 puljer + 6 sluttspill-sider holder oss under 50 subrequests (gratisplanen)
      const puljer = d.data[0] && Array.isArray(d.data[0][3]) ? d.data[0][3].slice(0, 30) : [];
      const pdata = await Promise.all(puljer.map(p => hent('&p=0&g=' + p[0]).catch(() => null)));
      pdata.forEach((pd, i) => { if (pd && Array.isArray(pd.data) && pd.data.length >= 3) pulje(pd.data, 'Pulje ' + (i + 1)); });
      for (let p = 1; p <= 6; p++) {
        let sp;
        try { sp = await hent('&p=' + p); } catch(err) { break; }
        if (!Array.isArray(sp.data) || sp.data.length < 3 || typeof sp.data[0] !== 'string') break;
        sluttspill(sp.data);
      }
    }
    // «Vinner av kamp 290» → hvem som spiller kamp 290, så man ser hvem det kan bli.
    const perNr = {};
    for (const k of kamper) if (k.nr) perNr[k.nr] = k;
    for (const k of kamper) for (const side of [k.sp1, k.sp2]) for (const s of side) {
      const m = s.navn.match(/^Vinner av kamp (\d+)$/i);
      const ref = m && perNr[m[1]];
      if (!ref) continue;
      const lag = sp => sp.map(x => x.navn).join(' / ');
      s.navn = ref.vinner ? lag(ref.vinner === 1 ? ref.sp1 : ref.sp2) : 'Vinner av ' + lag(ref.sp1) + ' – ' + lag(ref.sp2);
      if (ref.vinner) s.klubb = (ref.vinner === 1 ? ref.sp1 : ref.sp2).map(x => x.klubb).filter(Boolean).join(' / ');
    }
    kamper.sort((a, b) => (a.dato + a.kl).localeCompare(b.dato + b.kl) || (parseInt(a.nr) || 0) - (parseInt(b.nr) || 0));
    return svar({ kamper, puljer: puljeTabeller });
  }

  if (path === '/cup2000live') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }

    // En turnering kan være delt på flere cup2000-turneringer (f.eks. én per hall). Appen sender ID-ene
    // den fant i klassenes cup2000-lenker hos badmintonportalen; uten dem brukes navneoppslag.
    let ider = Array.isArray(body.cup2000Ider) ? body.cup2000Ider.map(String).filter(x => /^\d+$/.test(x)) : [];
    ider = [...new Set(ider)].slice(0, 4);
    if (body.tournamentNavn) {
      const funnet = await finnCup2000IderPaaNavn(body.tournamentNavn).catch(() => []);
      for (const x of funnet) if (ider.length < 4 && !ider.includes(x)) ider.push(x);
    }
    if (!ider.length) { const id = await finnCup2000Id(body); if (id) ider = [id]; }
    if (!ider.length) return json({ kamper: [], resultater: [], kilder: [], ikkeFunnet: true });

    // Hele svaret caches i 15 s, så flere som ser på samme turnering deler det. ↻ i appen sender fersk: true.
    const liveCacheKey = new Request('https://cache.goodminton.no/live?' + encodeURIComponent(JSON.stringify([ider, body.navn || ''])));
    if (!body.fersk) {
      const hit = await caches.default.match(liveCacheKey);
      if (hit) return json(await hit.json());
    }

    const BASE2 = 'https://www.cup2000.dk/Publisher/SearchTournamentsService.aspx';
    const UA2 = { 'User-Agent': 'Mozilla/5.0' };

    // Hallnavn = cup2000-navnet minus ordene som er felles for alle, f.eks. "BSI-Smashen 2026 (Fana)" → "Fana".
    const hallNavn = {};
    if (ider.length > 1) {
      const navn = {};
      try {
        const listHtml = await (await fetch('https://www.cup2000.dk/turnerings-system/Vis-turneringer/', { headers: UA2 })).text();
        for (const m of listHtml.matchAll(/onclick="selectTournament\((\d+)\)"[^>]*>.*?<td>(\d+)<\/td><td>[^<]*<\/td><td>([^<]+)<\/td>/gs)) {
          navn[m[1]] = m[3].replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&').trim();
        }
      } catch (e) { /* uten liste blir det "Hall 1", "Hall 2" */ }
      const ord = ider.map(id => (navn[id] || '').split(/\s+/).filter(Boolean));
      let felles = 0;
      if (ord.every(o => o.length)) while (ord.every(o => o[felles] !== undefined && o[felles] === ord[0][felles])) felles++;
      ider.forEach((id, i) => {
        const rest = ord[i].slice(felles).join(' ').replace(/^[\s\-–:,(]+|[\s)]+$/g, '');
        hallNavn[id] = rest || ('Hall ' + (i + 1));
      });
    }

    // To kilder: o=1 = "Kampe i gang" (pågående, har banenummer), w=1 = "Næste kampe" (kø, uten bane).
    // En kamp som nettopp er satt i gang ligger i begge, så o=1 har forrang ved dedupe på kampnr.
    // lr=1 = "Seneste resultater", nyeste først.
    // Kampene ligger normalt i data[3] som én liste per spillested/hall, men formen varierer (flat liste,
    // flere haller, flere dager). Let derfor rekursivt etter alt som ser ut som en kamp: tid i [2] og
    // spillerlister i [6]/[7]. Gruppe = indeks øverst i data[3] (≈ hall). Svar: { kamper, struktur }, null ved feil.
    const erKamp = x => Array.isArray(x) && x.length >= 8 && !Array.isArray(x[0])
      && Array.isArray(x[6]) && Array.isArray(x[7]) && /\d{1,2}[:.]\d{2}/.test(String(x[2] || ''));
    const finnKamper = (node, gruppe, ut, dybde) => {
      if (!Array.isArray(node) || dybde > 8) return;
      if (erKamp(node)) { ut.push({ gruppe, match: node }); return; }
      node.forEach((barn, i) => finnKamper(barn, dybde === 0 ? i : gruppe, ut, dybde + 1));
    };
    const beskriv = d => Array.isArray(d)
      ? '[' + d.map(x => Array.isArray(x) ? 'a' + x.length : x === null ? 'n' : typeof x === 'string' ? 's' : typeof x[0] || typeof x).join(',') + ']'
      : typeof d;
    // Turneringer med flere spillesteder (f.eks. «lørdag», «søndag før 14», «søndag etter 14»): cup2000
    // husker valgt spillested i sesjonen. Uten cookie får vi ingenting (o=1) eller første spillested
    // (lr=1 = gårsdagens resultater). Åpne derfor turneringssiden først, som en nettleser, og bruk cookien.
    const hentSesjon = async (id) => {
      try {
        const r = await fetch(`https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=${id}`, { headers: UA2 });
        await r.arrayBuffer();
        const raa = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie()
          : (r.headers.get('set-cookie') || '').split(/,(?=\s*[^;,\s]+=)/);
        return raa.map(c => c.split(';')[0].trim()).filter(c => c.includes('=')).join('; ');
      } catch (e) { return ''; }
    };
    const dekod = t => String(t || '').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&');
    // extra = f.eks. "&l=1" for å velge spillested. Svar: { kamper, stedIdx, steder, valgt, struktur } eller null.
    const hentLive = async (id, q, cookie, extra = '') => {
      try {
        const r = await fetch(`${BASE2}?tournamentid=${id}&${q}${extra}`, { headers: cookie ? { ...UA2, Cookie: cookie } : UA2 });
        const j = await r.json();
        const data = Array.isArray(j.data) ? j.data : [];
        // data[6] = alle spillesteder [[indeks, navn], ...]; data[5] = indeks for valgt spillested.
        // (data[3][1] = [[1, navn]] har navnet, men tallet der er ikke spillestedsindeksen.)
        const steder = Array.isArray(data[6]) ? data[6].filter(x => Array.isArray(x) && typeof x[1] === 'string').map(x => [x[0], dekod(x[1])]) : [];
        // data[8] = datoer [["20262709", "27-09-2026"], ...] (verdi til parameteren dt)
        const datoer = Array.isArray(data[8]) ? data[8].filter(x => Array.isArray(x) && x.length >= 2).map(x => [String(x[0]), String(x[1])]) : [];
        const d31 = Array.isArray(data[3]) && Array.isArray(data[3][1]) && Array.isArray(data[3][1][0]) ? dekod(data[3][1][0][1]) : '';
        const stedIdx = typeof data[5] === 'number' && steder.some(x => x[0] === data[5]) ? data[5] : null;
        const valgt = stedIdx !== null ? steder.find(x => x[0] === stedIdx)[1] : d31;
        const kamper = [];
        if (Array.isArray(data[3])) {
          const d3 = data[3];
          if (erKamp(d3[0])) finnKamper([d3], 0, kamper, 0); else finnKamper(d3, 0, kamper, 0);
        }
        if (!kamper.length) finnKamper(data, 0, kamper, 1);
        return { kamper, stedIdx, valgt, steder, datoer,
          struktur: 'rm' + j.renderMethod + ' data' + beskriv(data) + (Array.isArray(data[3]) ? ' d3' + beskriv(data[3]) : '') };
      } catch (e) { return null; }
    };

    // Fra cup2000s SearchTournaments.js (RenderVenueMatches): data[5]/[6] = valgt/alle spillesteder (parameter vi),
    // data[7]/[8] = valgt/alle datoer (parameter dt), data[1]/[2] = periode (parameter pi, -1 = alle).
    // Nettleseren velger spillested og dato selv; uten dem gir tjenesten første spillested (f.eks. gårsdagens).
    const osloDag = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Oslo' }));
    const idagFull = String(osloDag.getDate()).padStart(2, '0') + '-' + String(osloDag.getMonth() + 1).padStart(2, '0') + '-' + osloDag.getFullYear();

    // Per ID: finn oppsett (sesjon, spillesteder, dagens dato) – fra minnet hvis ferskt, ellers sesjon + standardvisning.
    // Har turneringen flere spillesteder, hentes hvert med &vi=…&dt=… (én runde når oppsettet er kjent).
    const sesjoner = {};
    const enheter = [];  // { id, idIdx, sted, res: [o, w, lr] }
    const stedInfo = {}; // id -> { steder, dato, standard }
    await Promise.all(ider.map(async (id, i) => {
      let opp = LIVE_OPPSETT.get(id);
      if (opp && (Date.now() - opp.tid > 10 * 60 * 1000 || opp.dag !== idagFull)) opp = null;
      let std = null;
      if (!opp) {
        const cookie = await hentSesjon(id);
        std = await Promise.all(['o=1', 'w=1', 'lr=1'].map(q => hentLive(id, q, cookie)));
        const steder = (std.find(x => x && x.steder.length) || { steder: [] }).steder;
        const datoer = (std.find(x => x && x.datoer.length) || { datoer: [] }).datoer;
        const idag = datoer.find(d => d[1] === idagFull);
        opp = { tid: Date.now(), dag: idagFull, cookie, steder, dt: idag ? '&dt=' + encodeURIComponent(idag[0]) : '',
          dato: idag ? idag[1] : '', standard: (std.find(x => x && x.valgt) || {}).valgt || '' };
        if (std.some(x => x)) LIVE_OPPSETT.set(id, opp);
      }
      sesjoner[id] = opp.cookie;
      stedInfo[id] = { steder: opp.steder, dato: opp.dato, standard: opp.standard };
      const steder = opp.steder;
      if (steder.length < 2) {
        if (!std) std = await Promise.all(['o=1', 'w=1', 'lr=1'].map(q => hentLive(id, q, opp.cookie)));
        enheter.push({ id, idIdx: i, sted: '', res: std });
        return;
      }
      const perSted = await Promise.all(steder.map(([idx]) =>
        Promise.all(['o=1', 'w=1', 'lr=1'].map(q => hentLive(id, q, opp.cookie, `&vi=${idx}${opp.dt}&pi=-1`)))));
      steder.forEach(([, navn], si) => enheter.push({ id, idIdx: i, sted: navn.replace(/\s*\(.*\)\s*$/, ''), res: perSted[si] }));
    }));
    enheter.sort((a, b) => a.idIdx - b.idIdx);

    const DISC_MAP2 = [['herresingle','HS'],['damesingle','DS'],['herredouble','HD'],['damedouble','DD'],['mixed','MD']];
    function discCode2(name) { const n = name.toLowerCase(); for (const [k,v] of DISC_MAP2) if (n.includes(k)) return v; return ''; }
    function decEnt2(s) { return s.replace(/&#(\d+);/g, (_,n) => String.fromCharCode(Number(n))); }

    const navnDeler = (body.navn || '').toLowerCase().split(' ').filter(Boolean);
    const osloNaa = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Oslo' }));
    const idagOslo = String(osloNaa.getDate()).padStart(2, '0') + '-' + String(osloNaa.getMonth() + 1).padStart(2, '0');

    // match[0] er kampnummer (ikke bane). Ekte bane står kun i match[3] for kamper i gang.
    function parseKamp(match) {
      const sp1raw = Array.isArray(match[6]) ? match[6] : [];
      const sp2raw = Array.isArray(match[7]) ? match[7] : [];
      const spiller1 = sp1raw.map(n => { const dn = decEnt2(String(n)); return { navn: dn.split(',')[0].trim(), klubb: (dn.split(',')[1]||'').trim() }; });
      const spiller2 = sp2raw.map(n => { const dn = decEnt2(String(n)); return { navn: dn.split(',')[0].trim(), klubb: (dn.split(',')[1]||'').trim() }; });
      const allNames = [...spiller1, ...spiller2].map(s => s.navn.toLowerCase());
      const mine = navnDeler.length >= 2
        ? allNames.some(n => navnDeler.every(del => n.includes(del)))
        : allNames.some(n => n.includes(navnDeler[0] || ''));
      const discFull = decEnt2(String(match[4] || ''));
      const ageGroupM = discFull.match(/U\d+|Senior|Junior/i);
      // Tid: "HH:MM DD-MM-YYYY" → "DD-MM HH:MM"
      const raaTid = String(match[2] || '').trim();
      const klM = raaTid.match(/(\d{1,2})[:.](\d{2})/);
      const datoM = raaTid.match(/(\d{1,2})-(\d{1,2})(?:-\d{2,4})?/);
      const kl = klM ? klM[1].padStart(2, '0') + ':' + klM[2] : '';
      const dato = datoM ? datoM[1].padStart(2, '0') + '-' + datoM[2].padStart(2, '0') : idagOslo;
      const tid = kl ? dato + ' ' + kl : raaTid;
      return {
        kampnr: String(match[0] || ''),
        tid,
        disc: discCode2(discFull),
        discFull,
        ageGroup: ageGroupM ? ageGroupM[0].toUpperCase() : '',
        spiller1, spiller2, mine
      };
    }

    const kamper2 = [];
    const resultater = [];

    const kilder = [];

    const seddePerId = {};
    ider.forEach(id => { seddePerId[id] = { live: new Set(), res: new Set() }; });

    enheter.forEach(({ id, sted, res }) => {
      const [raaIgang, raaKoe, raaSiste] = res.map(x => (x && x.kamper) || []);
      const alle = [...raaIgang, ...raaKoe, ...raaSiste];
      const flereGrupper = new Set(alle.map(x => x.gruppe)).size > 1;
      const hallFor = gi => [hallNavn[id], sted, flereGrupper ? 'Hall ' + (gi + 1) : ''].filter(Boolean).join(' · ');
      // Spillestedet for hver kamp (også når turneringen bare har ett), så appen kan vise hvor
      // hver klasse spiller i dag – f.eks. U19 i Haugerudhallen og U15 i Oppsal Arena.
      const si0 = stedInfo[id] || {};
      const stedet = sted || String(((si0.steder || [])[0] || [])[1] || si0.standard || '').replace(/\s*\(.*\)\s*$/, '').trim();
      const seddeKampnr = seddePerId[id].live, seddeRes = seddePerId[id].res;

      for (const { gruppe, match } of raaIgang) {
        const k = parseKamp(match);
        if (seddeKampnr.has(k.kampnr)) continue;
        // match[3] = "Startet bane 4 11:26"
        const baneM = decEnt2(String(match[3] || '')).match(/bane\s+(\S+)\s+(\d{1,2}:\d{2})/i);
        kamper2.push({ ...k, hall: hallFor(gruppe), sted: stedet, status: 'live', bane: baneM ? baneM[1] : '', startet: baneM ? baneM[2] : '' });
        seddeKampnr.add(k.kampnr);
      }
      for (const { gruppe, match } of raaKoe) {
        const k = parseKamp(match);
        if (seddeKampnr.has(k.kampnr)) continue;
        // match[3] = "NÆSTE KAMP" eller "Antal kampe før: N"
        const statusRaw = decEnt2(String(match[3] || '')).trim();
        const foerM = statusRaw.match(/(\d+)/);
        const status = statusRaw.toUpperCase() === 'NÆSTE KAMP' ? 'next' : (foerM ? parseInt(foerM[1]) : 'next');
        kamper2.push({ ...k, hall: hallFor(gruppe), sted: stedet, status, bane: '', startet: '' });
        seddeKampnr.add(k.kampnr);
      }
      // match[3] = score "12/15 8/15" (sp1/sp2 per sett), match[5] = vinner (1/2)
      for (const { gruppe, match } of raaSiste) {
        const k = parseKamp(match);
        if (seddeRes.has(k.kampnr)) continue;
        seddeRes.add(k.kampnr);
        const sett = String(match[3] || '').trim().split(/\s+/).filter(Boolean).map(s => s.replace('/', '-'));
        const vinner = match[5] === 1 || match[5] === 2 ? match[5] : 0;
        resultater.push({ ...k, hall: hallFor(gruppe), sted: stedet, sett, vinner });
      }
    });

    ider.forEach(id => {
      const mine = enheter.filter(e => e.id === id);
      const tell = i => mine.reduce((sum, e) => sum + ((e.res[i] && e.res[i].kamper.length) || 0), 0);
      const si = stedInfo[id] || {};
      // Spillestedene (f.eks. «Haugerudhallen»), uten cup2000s parentes-tillegg – appen viser dem i turneringsbanneret.
      const stedNavn = [...new Set(((si.steder && si.steder.length) ? si.steder.map(x => x[1]) : [si.standard])
        .filter(Boolean).map(n => String(n).replace(/\s*\(.*\)\s*$/, '').trim()).filter(Boolean))];
      kilder.push({ id, hall: hallNavn[id] || '', steder: stedNavn, igang: tell(0), neste: tell(1), resultater: tell(2),
        sesjon: !!sesjoner[id],
        valgt: si.steder && si.steder.length > 1 ? si.steder.length + ' spillesteder' + (si.dato ? ', ' + si.dato : '') : si.standard,
        feil: mine.some(e => e.res.some(x => x === null)),
        struktur: mine.map(e => e.res.map(x => x ? x.struktur : 'feil').join(' | ')).join(' || ') });
    });

    // Resultater fra flere haller flettes nyeste først. tid = "DD-MM HH:MM".
    const tidNokkel = t => { const m = String(t || '').match(/(\d{2})-(\d{2})\s+(\d{2}:\d{2})/); return m ? m[2] + m[1] + m[3] : ''; };
    resultater.sort((a, b) => tidNokkel(b.tid).localeCompare(tidNokkel(a.tid)));

    const svar = { kamper: kamper2, resultater: resultater.slice(0, 40), kilder };
    if (!kilder.some(k => k.feil)) {
      await caches.default.put(liveCacheKey, new Response(JSON.stringify(svar), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=15' }
      }));
    }
    return json(svar);
  }

  if (path === '/stats') {
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const forventet = String(env.STATS_TOKEN || '').trim();
    if (!forventet) return json({error: 'STATS_TOKEN er ikke satt i workeren'}, 500);
    if (!token || token !== forventet) return json({error: 'Unauthorized'}, 401);
    const account_id = 'b88a9b1ba068ad113b6ed1b8266d3587';
    const query = `
      SELECT blob1 as navn, blob2 as klubb, blob3 as resultat, count() as antall
      FROM goodminton_searches
      WHERE index1 = 'search'
        AND timestamp > NOW() - INTERVAL '30' DAY
      GROUP BY navn, klubb, resultat
      ORDER BY antall DESC
      LIMIT 50
    `;
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account_id}/analytics_engine/sql`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.CF_ANALYTICS_TOKEN}`,
        'Content-Type': 'text/plain'
      },
      body: query
    });
    if (!r.ok) return json({ error: 'Analytics query feilet', status: r.status }, 502);
    const data = await r.json();
    return json(data);
  }

  if (path === '/push/subscribe') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const { subscription, tournamentNavn, cup2000Url, navn, klubb, klasseId, sluttTid, fornyelse } = body || {};

    if (!subscription || typeof subscription.endpoint !== 'string') return json({error: 'Mangler abonnement'}, 400);
    if (subscription.endpoint.length > 1024) return json({error: 'Endpoint for langt'}, 400);
    let endpointUrl;
    try { endpointUrl = new URL(subscription.endpoint); } catch(e) { return json({error: 'Ugyldig endpoint'}, 400); }
    if (endpointUrl.protocol !== 'https:') return json({error: 'Ugyldig endpoint'}, 400);
    if (!subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) return json({error: 'Mangler nøkler'}, 400);
    if (!tournamentNavn) return json({error: 'Mangler felt'}, 400);

    const endpointHash = await sha256Hex(subscription.endpoint);
    const key = `push:${tournamentNavn}:${endpointHash.substring(0, 16)}`;
    // Appen fornyer abonnementet i bakgrunnen. Er varselet allerede sendt, skal det ikke komme på nytt.
    const sendtKey = 'sendt:' + key.slice('push:'.length);
    if (fornyelse && await env.VARSLER.get(sendtKey)) return json({ok: true, sendt: true});
    if (!fornyelse) await env.VARSLER.delete(sendtKey);
    // Fornyelsen ved oppstart kan mangle detaljer – behold det som alt er lagret.
    const gammel = (fornyelse && await env.VARSLER.get(key, { type: 'json' })) || {};
    await lagreAbonnement(env, key, {
      subscription, tournamentNavn, cup2000Url: cup2000Url || gammel.cup2000Url || '', navn: navn || gammel.navn || '', klubb: klubb || gammel.klubb || '',
      klasseId: String(klasseId || gammel.klasseId || '').replace(/\D/g, ''), sluttTid: Number(sluttTid) || gammel.sluttTid || 0, registrert: Date.now()
    }, Number(sluttTid) || gammel.sluttTid || 0);
    return json({ok: true});
  }

  // «Varsler» i Profil: status for turneringene på denne enheten, og eventuelt et testvarsel til den.
  if (path === '/push/sjekk') {
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const { subscription, turneringer, test } = body || {};
    let endpointUrl;
    try { endpointUrl = new URL(subscription.endpoint); } catch(e) { return json({error: 'Ugyldig endpoint'}, 400); }
    // Workeren sender en forespørsel dit adressen peker, så bare kjente push-tjenester godtas.
    if (endpointUrl.protocol !== 'https:' || !/(^|\.)(googleapis\.com|google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/.test(endpointUrl.hostname)) return json({error: 'Ukjent push-tjeneste'}, 400);
    if (!subscription.keys || !subscription.keys.p256dh || !subscription.keys.auth) return json({error: 'Mangler nøkler'}, 400);

    const hash = (await sha256Hex(subscription.endpoint)).substring(0, 16);
    const siste = await env.VARSLER.get('status:varsling', { type: 'json' }) || {};
    const status = {};
    for (const navn of (Array.isArray(turneringer) ? turneringer : []).slice(0, 15).map(String)) {
      if (await env.VARSLER.get(`sendt:${navn}:${hash}`)) status[navn] = { status: 'sendt' };
      else if (await env.VARSLER.get(`push:${navn}:${hash}`)) status[navn] = { status: 'venter', siste: (siste.turneringer || {})[navn] || '' };
      else status[navn] = { status: 'mangler' };
    }
    const svar = { turneringer: status, sistKjort: siste.tid || 0 };
    if (test) svar.push = await sendPush(subscription, { title: 'Goodminton', body: 'Testvarsel – varslingen virker!', url: 'https://goodminton.no' }, env);
    return json(svar);
  }

  if (path === '/push/test') {
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const forventet = String(env.STATS_TOKEN || '').trim();
    if (!forventet) return json({error: 'STATS_TOKEN er ikke satt i workeren'}, 500);
    if (!token || token !== forventet) return json({error: 'Unauthorized'}, 401);

    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'Ugyldig JSON'}, 400); }
    const { tournamentNavn } = body || {};
    if (!tournamentNavn) return json({error: 'Mangler felt'}, 400);

    const list = await env.VARSLER.list({ prefix: `push:${tournamentNavn}:` });
    let sent = 0, failed = 0, deleted = 0;
    for (const k of list.keys) {
      const val = await env.VARSLER.get(k.name, { type: 'json' });
      if (!val) continue;
      const { ok, status } = await sendPush(val.subscription, { title: 'Goodminton', body: 'Test-varsel 🏸', url: 'https://goodminton.no' }, env);
      if (ok) sent++;
      else {
        failed++;
        if (status === 404 || status === 410) { await env.VARSLER.delete(k.name); deleted++; }
      }
    }
    return json({ sent, failed, deleted });
  }

  return new Response('Not found', { status: 404, headers: CORS });
}

async function sha256Hex(str) {
  const data = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sendPush(subscription, payloadObj, env) {
  const vapid = {
    subject: env.VAPID_SUBJECT,
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY
  };
  const message = {
    data: payloadObj,
    options: { ttl: 60 * 60 * 24, urgency: 'high' }
  };
  try {
    const payload = await buildPushPayload(message, subscription, vapid);
    const res = await fetch(subscription.endpoint, payload);
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, status: 0, feil: String((e && e.message) || e).slice(0, 120) };
  }
}

// ── Varsling når programmet er klart (timejobb) ───────────────────────────
// Gratisplanen tillater 50 eksterne kall per kjøring, og push-meldingene teller med. Budsjettet deles
// derfor på turneringene, og rekkefølgen roterer per time, så alle blir sjekket selv om det er mange.
const VARSEL_MAKS_KALL = 45;
const DOGN = 24 * 60 * 60 * 1000;

class TomtBudsjett extends Error {}

// Abonnementet varer til turneringen er over (ukjent sluttdato: 200 dager, så hele sesongen dekkes).
async function lagreAbonnement(env, key, val, sluttTid) {
  const naa = Date.now();
  const dager = sluttTid ? Math.min(300, Math.max(1, Math.ceil((sluttTid - naa) / DOGN) + 2)) : 200;
  await env.VARSLER.put(key, JSON.stringify({ ...val, utloper: naa + dager * DOGN }), { expirationTtl: dager * 24 * 60 * 60 });
}

// Finnes det en kamp med klokkeslett fra i går eller senere? Kampene ligger ulikt i pulje- og
// sluttspillsvar, så det letes nedover i listene. Datokravet hindrer at fjorårets turnering med samme
// navn, eller en trekning uten tider, utløser varselet.
function harTidsattKamp(node, dybde = 0) {
  if (!Array.isArray(node) || dybde > 6) return false;
  if (typeof node[2] === 'string' && /\d{1,2}[:.]\d{2}/.test(node[2])) {
    const m = node[2].match(/(\d{1,2})-(\d{1,2})-(\d{4})/);
    return !m || Date.UTC(+m[3], +m[2] - 1, +m[1]) >= Date.now() - 2 * DOGN;
  }
  return node.some(x => harTidsattKamp(x, dybde + 1));
}

// hent(url) teller kall og kaster TomtBudsjett når andelen er brukt opp.
async function cup2000HarProgram(id, hent, tur) {
  const get = async q => JSON.parse(await hent(`${CUP_BASE}?tournamentid=${id}${q}`));
  const lenker = html => [...String(html).matchAll(/c=(\d+)&(?:amp;)?e=(\d+)"/g)].map(m => m[1] + '&e=' + m[2]);

  // c=0 gir klasselista som HTML, men fra Cloudflare svarer cup2000 ofte med én klasse om gangen
  // (renderMethod 2, data er en liste). Da brukes nettsiden, og til slutt prøves c/e etter tur.
  const nav = await get('&c=0');
  let klasser = typeof nav.data === 'string' ? lenker(nav.data) : [];
  if (!klasser.length) klasser = lenker(await hent(`https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=${id}`));
  klasser = [...new Set(klasser)];
  const ukjent = !klasser.length;
  if (ukjent) for (let c = 0; c < 15; c++) for (let e = 0; e < 5; e++) klasser.push(c + '&e=' + e);

  const sjekk = async ce => {
    try {
      const d = await get('&c=' + ce);
      if (!Array.isArray(d.data)) return false;
      if (typeof d.data[0] === 'string') return harTidsattKamp(d.data[2]);         // én pulje eller rent sluttspill
      const puljer = d.data[0] && Array.isArray(d.data[0][3]) ? d.data[0][3] : [];  // flere puljer: se i den første
      if (!puljer.length) return false;
      const pd = await get(`&c=${ce}&p=0&g=${puljer[0][0]}`);
      return Array.isArray(pd.data) && harTidsattKamp(pd.data[2]);
    } catch (e) {
      if (e instanceof TomtBudsjett) throw e;
      return false;
    }
  };
  // Start på en ny klasse hver time, så alle klassene nås også når budsjettet ikke rekker til alle.
  // Er klasselista ukjent, begynner annenhver time fra c=0, der klassene som regel ligger.
  const start = ukjent && tur % 2 === 0 ? 0 : (tur * 10) % klasser.length;
  const rekke = klasser.slice(start).concat(klasser.slice(0, start));
  for (let i = 0; i < rekke.length; i += 4) {
    const svar = await Promise.allSettled(rekke.slice(i, i + 4).map(sjekk));
    if (svar.some(x => x.status === 'fulfilled' && x.value)) return true;
    const avbrutt = svar.find(x => x.status === 'rejected');
    if (avbrutt) throw avbrutt.reason;
  }
  return false;
}

// Portalens cup2000-lenke for klassen, når navnet ikke gir treff hos cup2000.
async function cup2000IderFraPortalen(klasseId, env) {
  const r = await handleRequest(new Request('https://intern/api', { method: 'POST', body: JSON.stringify({
    method: 'SearchRegistrationsByClass', fersk: true,
    data: { tournamentclassid: Number(klasseId), clientselectfunction: 'SelectTournamentClass1' }
  }) }), env);
  const d = await r.json();
  const html = String((d && d.d && d.d.Html) || '');
  return [...new Set([...html.matchAll(/cup2000\.dk[^\s"']*?tournamentid=(\d+)/gi)].map(m => m[1]))].slice(0, 3);
}

async function handleScheduled(env, tidspunkt) {
  const nokler = [];
  let cursor;
  do {
    const side = await env.VARSLER.list({ prefix: 'push:', cursor });
    nokler.push(...side.keys);
    cursor = side.list_complete ? null : side.cursor;
  } while (cursor);
  if (!nokler.length) return;

  // Grupper per turnering, så hver turnering bare sjekkes én gang
  const turneringer = {};
  let forlenget = 0;
  for (const key of nokler) {
    const val = await env.VARSLER.get(key.name, { type: 'json' });
    if (!val) continue;
    // Abonnement fra før varigheten ble rettet utløp etter 30 dager – forleng dem.
    if (!val.utloper && forlenget < 50) { forlenget++; await lagreAbonnement(env, key.name, val, 0); }
    const t = turneringer[val.tournamentNavn] = turneringer[val.tournamentNavn] || { ider: [], klasseId: '', abonnenter: [] };
    const m = String(val.cup2000Url || '').match(/tournamentid=(\d+)/i);
    if (m && !t.ider.includes(m[1])) t.ider.push(m[1]);
    t.klasseId = t.klasseId || val.klasseId || '';
    t.abonnenter.push({ key: key.name, subscription: val.subscription });
  }

  const tur = Math.floor((tidspunkt ?? Date.now()) / 3600000);
  let igjen = VARSEL_MAKS_KALL;
  igjen--;
  const liste = await hentCup2000Liste().catch(e => { console.log('Varsling: cup2000-lista feilet: ' + e.message); return ''; });

  const alle = Object.entries(turneringer);
  const forst = tur % alle.length;
  const rekke = alle.slice(forst).concat(alle.slice(0, forst));
  const status = {};   // vises i appen (Profil → Varsler)
  for (let i = 0; i < rekke.length && igjen > 0; i++) {
    const [tournamentNavn, info] = rekke[i];
    // Én turnering som feiler skal aldri stoppe varslene for de andre.
    try {
      let andel = Math.max(6, Math.floor(igjen / (rekke.length - i)));
      const hent = async url => {
        if (andel <= 0 || igjen <= 0) throw new TomtBudsjett('budsjettet er brukt opp, fortsetter neste time');
        andel--; igjen--;
        return (await fetch(url, { headers: CUP_UA })).text();
      };
      const ider = [...new Set([...info.ider, ...cup2000IderFraListe(liste, tournamentNavn)])];
      if (!ider.length && info.klasseId && igjen >= 2) {
        igjen -= 2;
        ider.push(...await cup2000IderFraPortalen(info.klasseId, env));
      }
      let klar = false;
      // Passer flere cup2000-turneringer navnet, starter hver time på en ny, så den første ikke bruker opp andelen
      for (let k = 0; k < ider.length && !klar; k++) klar = await cup2000HarProgram(ider[(tur + k) % ider.length], hent, tur);
      if (!klar) { status[tournamentNavn] = ider.length ? 'ikke-klart' : 'ikke-funnet'; console.log(`Varsling: ${tournamentNavn}: ${ider.length ? 'ikke noe program ennå (' + ider.join(', ') + ')' : 'ikke funnet hos cup2000'}`); continue; }

      const melding = { title: 'Goodminton', body: `Kampprogrammet for ${tournamentNavn} er klart! \u{1F3F8}`, url: 'https://goodminton.no' };
      for (const p of info.abonnenter) {
        if (igjen <= 0) break;   // resten får varselet neste time
        igjen--;
        const { ok, status: kode, feil } = await sendPush(p.subscription, melding, env);
        if (!ok) status[tournamentNavn] = 'avvist ' + (kode || feil);
        console.log(`Varsling: ${tournamentNavn}: push ${ok ? 'sendt' : 'FEILET'} (${kode || feil})`);
        if (ok) await env.VARSLER.put('sendt:' + p.key.slice('push:'.length), '1', { expirationTtl: 60 * 24 * 60 * 60 });
        if (ok || kode === 404 || kode === 410) await env.VARSLER.delete(p.key);
      }
    } catch (e) {
      status[tournamentNavn] = e instanceof TomtBudsjett ? 'ikke-klart' : 'feilet';
      console.log(`Varsling: ${tournamentNavn}: ${e.message}`);
    }
  }
  await env.VARSLER.put('status:varsling', JSON.stringify({ tid: Date.now(), turneringer: status }));
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env);
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(handleScheduled(env, event.scheduledTime));
  }
};
