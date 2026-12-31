# Goodminton – CLAUDE.md

Instruksjoner til Claude Code for dette prosjektet. Les dette før du gjør noe annet.

## Hva er dette?

Webapp som viser ranking, påmeldinger, kampprogram, live-kamper og resultater for badmintonspillere i Norge.
- **Frontend:** `index.html` + `app.js` + `style.css` → hostet på GitHub Pages → goodminton.no
- **Backend:** `worker.js` → Cloudflare Worker → spillerkort-proxy.chho84.workers.dev
- **Kildekode:** github.com/chho84-ui/spillerkort

## Deploy-rutine (ALLTID gjøre begge)

### Worker (worker.js → Cloudflare):
Deployes automatisk av GitHub Actions (`.github/workflows/deploy-worker.yml`) ved push til `main`
som endrer `worker.js`/`wrangler.toml`/`package*.json`. Kan også startes manuelt (workflow_dispatch).
Krever repo-secret `CLOUDFLARE_API_TOKEN`. Manuelt alternativ:
```bash
# Tokens ligger i SETUP.md (ikke committed) eller miljøvariabler
CLOUDFLARE_API_TOKEN=<se SETUP.md> \
CLOUDFLARE_ACCOUNT_ID=<se SETUP.md> \
npx wrangler deploy worker.js --name spillerkort-proxy --compatibility-date 2024-01-01
```

### Frontend (app.js / style.css / index.html → GitHub Pages):
```powershell
$ghToken = '<se SETUP.md>'
$user = 'chho84-ui'
$headers = @{ Authorization = "Bearer $ghToken"; 'User-Agent' = 'spillerkort'; Accept = 'application/vnd.github+json' }
$baseDir = 'C:\Users\chriholm\spillerkort'
foreach ($file in @('app.js', 'style.css', 'index.html')) {
  $fullPath = Join-Path $baseDir $file
  $content = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($fullPath))
  $existing = Invoke-RestMethod "https://api.github.com/repos/$user/spillerkort/contents/$file" -Headers $headers
  Invoke-RestMethod "https://api.github.com/repos/$user/spillerkort/contents/$file" `
    -Method PUT -Headers $headers -ContentType 'application/json' `
    -Body (@{ message = 'deploy'; content = $content; sha = $existing.sha } | ConvertTo-Json) | Out-Null
  Write-Host ('Deployed ' + $file + ' OK')
}
```

### Git (ALLTID etter deploy):
```bash
git add -A
git commit -m "beskrivelse"
git pull --rebase origin main
git push
```

---

## Design (redesign 2026)

- **Farger** ligger som CSS-variabler i `:root` øverst i `style.css` – bruk dem, ikke hex. Også i inline-stiler fra `app.js` (`color:var(--dempet)`).
  Dempet blågrå flate (`--bg` #2A3447, `--flate`, `--hevet`, `--linje`), lys tekst. **Én aksent** (`--aksent` limegrønn #C6F24E) for det som skjer nå:
  neste kamp, live, seier, primærknapp (med `--paa-aksent` som tekst). `--info` (blå) = ranking/lenker/spillere, `--oransje` = tap, `--gul` = snart/sluttspill, `--rod` = feil/avlyst/utløpt.
- **Skrift:** Space Grotesk (`--tittel`) for titler og tall (ranking, klokkeslett), Inter for resten. Lastes fra Google Fonts i `index.html`.
- **Logo:** ordmerket `goodmınton` (`.gm-merke`) med fjærball-SVG (`.gm-ball`) som prikk over i-en. Appikonene (`icon-*.png`, `apple-touch-icon.png`, `logo.png`) er den skrå fjærballen på `--bg`.
- **Logofiler** til bruk utenfor appen (profilbilde i Spond o.l., ordmerke, banner) ligger i `logo/` – se `logo/README.md`. Lages på nytt med `node logo/lag-logo.mjs`.
- **Menylinja nederst** (`#bunnmeny`): Søk / Terminliste / Favoritter / Profil. Ligger over panelenes bakgrunn (z-index 250 > 200), og panelene (bunnark) står rett over den.
- Ingen emoji i knapper. Trykkflater minst 44 px. Designlerret med komponentene: https://claude.ai/artifact/WsJf6upTXqt8wLGic4mqin

## Tester (ALLTID kjør etter endringer i app.js / style.css / index.html)

```bash
npm install                      # første gang (Playwright)
npx playwright install chromium  # første gang, lokalt
npm test
```

- `tests/kampdag.test.mjs` simulerer en kampdag: falsk klokke i nettleseren og falsk worker (`tests/kampdag/verden.mjs`) –
  ingen nettverkskall. Spilleren Emma Testesen søkes opp på ulike tidspunkter lørdag/søndag, og testene sjekker rekkefølgen
  på turneringene, kortene (dato, status, knapper), hvilken påmelding hver kamp havner under (samme gren i to klasser,
  sammenslåtte klasser, klasse flyttet, kamper uten påmelding), neste kamp med forsinkelser/W.O., spillested per klasse og
  dag (hall flyttet søndag, gårsdagens hall ignoreres), og at Program/Resultatliste åpner på riktig klasse.
- Nye situasjoner fra virkeligheten legges inn i `verden.mjs` (turnering, påmelding, kamp, spillested) med en test som beskriver forventet oppførsel.
- `tests/hjelp.mjs`: `aapneApp({ naa, worker })`, `sok(page, navn, klubb)`, `lesKort(page)` (kortene som data).
- Feilende test lagrer skjermbilde i `tests/skjermbilder/` (ignorert av git; lastes opp som artefakt i CI).
- GitHub Actions (`.github/workflows/test.yml`) kjører testene ved hver push og PR, også deploy via GitHub API.

## Arkitektur – worker.js endepunkter

| Path | Beskrivelse |
|------|-------------|
| `/search` | Søk etter spiller på badmintonportalen.no |
| `/api` | Proxy til badmintonportalen AJAX-webservice |
| `/app` | Proxy til badmintonportalen App.aspx |
| `/cup2000` | Henter kampprogram + gruppestandings + sluttspill fra cup2000.dk |
| `/cup2000live` | Henter alle kommende/pågående kamper (alle baner) + siste resultater fra cup2000.dk. Tar `cup2000Ider` (én per hall hvis turneringen er delt) og fletter dem med `hall` på hver kamp; uten ID-er brukes navneoppslag |
| `/cup2000program` | Hele kampprogrammet, én klasse om gangen. `{ cup2000Ider }` eller `{ tournamentNavn }` (navneoppslag via `finnCup2000Id`) → `{ klasser: [{ id, c, e, navn, hall }] }` (via `hentCup2000Klasser`, som `/cup2000` også bruker). `{ id, c, e }` → `{ kamper: [{ dato, kl, nr, runde, sp1, sp2, sett, vinner }], puljer: [{ navn, spillere: [{ pos, sp, kV, kT, sV, sT }] }] }` med alle puljekamper, puljestilling og sluttspill. «Vinder af kamp N» blir vinnerens navn når kamp N er spilt, ellers «Vinner av A – B». Cloudflare Cache 10 min (klasser) / 60 s (kamper), `fersk: true` hopper over. Maks 30 puljer + 6 sluttspill-sider (50 subrequests) |
| `/push/subscribe` | Lagrer push-abonnement i KV-store (VARSLER), nøkkel `push:<turnering>:<hash>` |
| `/push/sjekk` | «Varsler» i Profil: status per turnering for enhetens abonnement (`venter`/`sendt`/`mangler`, `siste` fra timejobbens `status:varsling` i KV). `test: true` sender testvarsel til enheten – bare til kjente push-tjenester |
| `/push/test` | Sender testvarsel til alle abonnenter på en turnering (krever `STATS_TOKEN`) |
| `/debug` | Sjekker badmintonportalen session-token |

**Timejobben (`handleScheduled`, cron `0 * * * *`)** varsler når programmet er klart:
- Finner cup2000-ID via lagret lenke, navn (`cup2000IderFraListe`, «/» = mellomrom) og til slutt portalens lenke for `klasseId`.
- `cup2000HarProgram` krever en kamp med klokkeslett fra i går eller senere. Tåler alle svarformatene: klasseliste som HTML, `renderMethod` 2
  (én klasse om gangen, `data` er en liste – vanlig fra Cloudflare), én pulje, flere puljer og rent sluttspill.
- Maks 45 av 50 eksterne kall per kjøring (push teller med), delt på turneringene; rekkefølgen roterer per time. Feil i én turnering stopper ikke de andre.
- Abonnementet varer til turneringen er over (`sluttTid`, ellers 200 dager). Sendt varsel gir `sendt:<turnering>:<hash>` i KV, så appens ukentlige fornyelse (`fornyelse: true`) ikke gir samme varsel igjen.
- Logger «Varsling: …» – se Workers → spillerkort-proxy → Logs. Testes av `tests/varsling.test.mjs` (kjør også etter endringer i `worker.js`).

Push krypteres med `@block65/webcrypto-web-push` 2.x (`aes128gcm`, RFC 8291). 1.x brukte det utgåtte `aesgcm`.

Varsling går kun via push. E-postvarsling (`/varsle` + Resend) er fjernet – den virket aldri.

---

## cup2000.dk API – datastruktur (kritisk kunnskap)

**Base URL:** `https://www.cup2000.dk/Publisher/SearchTournamentsService.aspx`

### Finn turnerings-ID:
Scrape `https://www.cup2000.dk/turnerings-system/Vis-turneringer/` for `onclick="selectTournament(ID)"`.

### Klasse-navigasjon:
`?tournamentid=ID&c=0` → renderMethod=1, HTML med lenker `c=X&e=Y` per klasse.
Fallback: scrape `https://www.cup2000.dk/turnerings-system/Vis-turneringer/?tournamentid=ID`

### Klasse-oversikt (puljer):
`?tournamentid=ID&c=C&e=E` → `data[0][3]` = puljer: `[[puljeId, [spillere]], ...]`
Spiller i pulje: `s = [idx, ["Navn, Klubb", ...]]`

### Gruppespill-data per pulje:
`?tournamentid=ID&c=C&e=E&p=0&g=PULJEID`
- `data[1]` = standings: `[idx, ?, ?, ?, "pos", ["Navn, Klubb", ...], played, kV, kT, sV, sT, ...]`
  - `s[5]` kan ha **flere navn** for doubles/mix
- `data[2][0]` = kamper (flat array): `[bane, ?, "HH:MM DD-MM-YYYY", scoreStr, ?, vinner(1/2), [], [], sp1idx, sp2idx, ...]`
  - `match[3]` = score string: `"21/9 21/18"` (slash = sp1/sp2, mellomrom = sett)
  - `match[5]` = vinner: 1=sp1, 2=sp2

### Sluttspill:
`?tournamentid=ID&c=C&e=E&p=1` (uten g!)
- `data[0]` = tittel (string)
- `data[1]` = seedMap: `[[idx, ?, pos, ["Navn, Klubb"]], ...]`
- `data[2]` = runder: `[[rundeId, [[kamp1, kamp2, ...], null]], ...]`
  - Kamper i `runde[1][0]` (ikke `runde[1]`)
  - Kamp-format: `[bane, ?, "HH:MM DD-MM-YYYY", scoreStr, ?, vinner, [], [], sp1idx, sp2idx, ...]`

### Kommende og pågående kamper:
To separate endepunkt – `/cup2000live` henter begge parallelt og dedupliserer på kampnummer:
- `?tournamentid=ID&w=1` → **"Næste kampe"** (køen). Status er *alltid* `"NÆSTE KAMP"` eller
  `"Antal kampe før: N"` – aldri tom. Pågående kamper ligger **ikke** her.
- `?tournamentid=ID&o=1` → **"Kampe i gang"** (renderMethod=8). Kun kamper som er satt i gang.

Begge: `data[3]` = liste av kamplister, trolig én per spillested/hall. **Les alle**, ikke bare `data[3][0]`, ellers forsvinner
  kamper i hall 2. `/cup2000live` tåler også at `data[3]` selv er kamplisten, og merker «Hall N» når flere lister har kamper.
  Svaret har `kilder: [{ id, hall, steder, igang, neste, resultater, feil, struktur }]` – `steder` = spillestedsnavn fra `data[6]` (uten parentes). Hver kamp i `kamper`/`resultater` har `sted`. `merkSpillested()` viser «📍 Oppsal Arena» med kartlenke på dagens dagsskille i hver klasse (via kampnummer, ellers gren+alder, ellers aldersklasse), fordi én turnering kan bruke flere haller samme dag. Bare ett sted → linjen står under turneringsbanneret i stedet. Kampene ligger i `div.sk-t` rett etter banneret (`sec`), ikke inni det (feilsøking – se rådata i `/cup2000live`). Appen viser bare en lenke til cup2000 (og «Kunne ikke hente alt» ved feil) når panelet er tomt, ikke tellere eller struktur.
Kamp: `[kampnr, ?, "HH:MM DD-MM-YYYY", statusStr, discFull, 0, [sp1names...], [sp2names...], sp1idx, sp2idx, ...]`
- `match[0]` = **kampnummer, ikke bane**
- `match[3]` = køstatus (w=1) eller `"Startet bane 4 11:26"` (o=1) – eneste sted ekte bane finnes
- `match[6]`/`[7]` = navn-arrays: `["Navn, Klubb", ...]`
- `match[10]` = **ikke stilling.** Kø-metadata som teller oppover (`[0,4,0,1]`, `[0,4,0,2]`, …).
  Cup2000 publiserer ingen løpende poengstilling.

### Siste resultater:
`?tournamentid=ID&lr=1` → **"Seneste resultater"** (renderMethod=12), nyeste først. Hentes også av `/cup2000live` (felt `resultater`).
`data[3][0]` = samme kampformat som over, men med ferdig resultat:
- `match[3]` = score `"12/15 8/15"` (sp1/sp2 per sett)
- `match[4]` = full klassetekst, f.eks. `"Mixed double U17 A Puljevinner finale"`
- `match[5]` = vinner: 1=sp1, 2=sp2

---

## badmintonportalen – historiske resultater (via `/api`)

- `GetPlayerProfile` med `getplayerdata: true` → seksjonen `<h2>Turneringer</h2>` lister spillerens klasser per sesong:
  `<a href='/NBF/Turnering/VisResultater/#KLASSEID,'>U15 A</a>`. Sesong-ID-er tilbake til `2002013` (2013/14).
- Turneringsside for en klasse: `https://badmintonportalen.no/NBF/Turnering/VisResultater/#KLASSEID,` – turneringsbanneret lenker hit
  (spillerens første klasse).
- `GetSeasonPlan` → terminlista. **Filtrene krever portalens egen payload-form:** `agegroupids`/`regionids`/`classids`
  må være arrayer av *strenger* (`['2005']`, ikke `[2005]` eller `'2005'`), og `classids` må være satt – `['0']` betyr
  «alle». Med `classids: null` ignoreres `agegroupids` stille og hele sesongen returneres.
  Med `selectclientfunction: null` (ikke `'SeasonPlan.SelectTournament'`) kommer svaret som `table.dbfseasonplan`:
  `tr.grouphdr` = månedsoverskrift, `tr.tablehdr` = kolonnenavn, `tr.row` / `tr.row alt` / `tr.row cancelled` = turneringer.
  Rad: `td.week`, `td.date` («12.‑13.», U+2011), `td.title` («Arrangør: Navn»), `td.lastregistration` = påmeldingsfrist,
  `td.classnames` (én per aldersklasse), `td.links` med `VisInfo/#<klasseId>`, `DeltagerListe/#<klasseId>`,
  `VisResultater/#<klasseId>,` og **cup2000-lenken med `tournamentid`**.
  Turnerings-ID-en finnes **kun** i `selectclientfunction: 'SeasonPlan.SelectTournament'`-varianten, som `SeasonPlan.SelectTournament(tid, cid)`
  i rad-onclick. `/cup2000live` og terminlista henter derfor begge varianter og fletter dem på tittel – `tid` trengs for
  `hentAlleKlasser()`, siden lenkene i tabellen bare peker på én klasse.
  ID-ene: sesong `200<år>`, krets `200001`–`200011`, aldersklasse `2001`=SEN, `2002`=U9 … `2007`=U19, `2017`=Åpen,
  klasse `2001`=E … `2007`=HC.
- `SearchRegistrationsByClass { tournamentclassid, clientselectfunction }` → alle påmeldte i én turneringsklasse:
  `<h3>` per gren, så `table.GridView` med én rad per påmelding. Rad: `<td>` med `<a href='…/VisSpiller/#PID'>Navn</a>, Klubb`
  (to lenker ved double, skilt med `<br>`), `checkmark.gif` = bekreftet, teksten `X-makker` = mangler makker.
  **PID er samme spiller-ID som H2H bruker**, så deltakerlista kan lenke rett til `visH2H`.
  `sjekkTurnering()` kaller dette per klasse for å finne spillerens påmeldinger; `visDeltakere()` viser alle radene.
  Ingen innlogging, og `ListTruncated` er false selv for de største klassene (~100 spillere / ~83 KB).
- `SearchTournamentResults { tournamentclassid }` → sluttplassering per gren (`<h2>Herredouble</h2>`), med lenken
  `TournamentResults.SelectEvent('KLASSEID','GRENID')` («Vis alle kamper»).
- `SearchTournamentMatches { tournamentclassid, tournamenteventid, clientselectfunction }` → `table.matchlist`:
  `tr.headrow` = runde, `td.player` ×2 (lenker `VisSpiller/#SPILLERID`, klassen `winner` på vinnersiden),
  `td.result` = `"16/21,21/13,21/16"` (side 1/side 2 per sett) eller `"W.O."`.
- `/api` cacher `SearchTournamentResults`/`SearchTournamentMatches` (1 t), `SearchRegistrationsByClass` (10 min) og profiler fra tidligere sesonger (7 d) i
  Cloudflare Cache. Nåværende sesongs profil caches ikke, fordi rankingen da blir utdatert. Tomme svar caches ikke.
  `api(method, data, true)` sender `fersk: true`, som hopper over cachen. Brukes for sluttresultat i gruppevisning og
  resultater for nylig ferdigspilte turneringer.

---

## app.js – viktige funksjoner

| Funksjon | Beskrivelse |
|----------|-------------|
| `hent()` | Hovedfunksjon – søker opp spiller og viser alt |
| `visTurnering(t)` | Renderer én turnering som et kort: `sec.sk-tur-kort` (datoblokk «21–22 / NOV», tittel uten «Arrangør:», status Pågår/Om N dager/Ferdig + arrangør, fanene `.sk-faner`) er kortets topp, og `div.sk-t` rett etter er bunnen med påmeldinger og kamper (fanen «Mine»). Strukturen sec + div.sk-t er beholdt fordi `merkSpillested`, `leggTilProgramKnapp` og «Varsle meg» bygger på den |
| `velgFane(btn, apne)` / `faneHtml()` / `monterPanel()` / `fjernPanel()` | Fanene i turneringskortet: Mine / Live / Resultater / Program (kommende: Mine / Program eller Deltakere; ferdig: Mine / Resultatliste). Andre faner enn «Mine» skjuler `div.sk-t` og åpner det vanlige panelet (`visLive`, `visProgram`, `visDeltakere`, `visResultatliste`) montert i `div.sk-fane-panel` rett etter (`_faneMaal` → `monterPanel` legger overlayet inn med klassen `.sk-fane-innebygd`). Panelene har faste id-er, så bare én fane utenom «Mine» er åpen om gangen; andre kort går tilbake til «Mine». Lukkes et innebygd panel utenfra (f.eks. Deltakere fra terminlista), går kortet tilbake til «Mine» (`fjernPanel`). `leggTilProgramKnapp` bytter Deltakere-fanen ut med Program |
| `sorterTurneringer(liste)` | Rekkefølgen i søkeresultatet: pågående, kommende (nærmeste først), så «Nylig spilt» (nyeste først, egen overskrift `.sk-nylig-hdr`). Bygger på `startTid`/`sluttTid` fra `finnTurneringer()`. Ferdige turneringer vises i 7 dager etter siste spilledag – også de som hentes fra `localStorage` (`tur:<navn>|<klubb>`), som aldri forlenger vinduet. Startdato regnes ut fra ukenummer + dagnummer (dagen i uka med riktig dagnummer; år +1 når fristen er i høst og uka < 10) |
| `hentSluttresultat(t)` / `sluttresultatHtml(alle)` | Plassering, poeng og seier–tap per gren fra badmintonportalen (`SearchTournamentResults`, `fersk` for spillerens egne klasser). Sjekker også turneringens øvrige klasser (`t.alleKlasser`), fordi arrangøren kan flytte grener (Haugerud: doublene i U15 X, påmeldt i U15 A) – der tas bare grener med der spilleren står på lista. I double/mix står begge spillerne i samme `td.player`; alle lenkene sjekkes på spiller-ID. Vises over cup2000-kampene når `t.kanHaResultat` (siste dag eller ferdig) og portalen har publisert plassering (`.sk-sluttres`), og alene for ferdige turneringer uten cup2000-kamper |
| `cup2000Api(navn, url)` | Henter kampprogram fra `/cup2000` (2 min cache) |
| `cup2000LiveApi(navn)` | Henter live-oversikt fra `/cup2000live` (30 sek cache) |
| `visH2H(motId, motNavn)` | Head-to-head mot en motstander (spiller-ID fra `hentMotstanderRanking`). `hentH2H` finner felles klasser i spillernes profiler per sesong, grener der begge er med, og kampene deres |
| `visRanking(rows)` / `kortRankingNavn()` | Rankingboksene under navnet: fire per rad, kort navn «U15 HS A» (alder, gren, nivå) over plassen; fullt navn i `title`/`aria-label`. Portalen skriver «U15 Herresingel» (norsk -singel) + nivå «A» i egen kolonne. Trykk åpner rankinglista |
| `visResultater()` | «Siste kamper» (`.sk-siste-btn`, raden under rankingkortene): den søkte spillerens kamper, nyeste turnering først, 5 om gangen (`RES_SIDE`). Bruker samme kall som H2H uten motstander. Motstandernavn åpner H2H |
| `menySok()` / `menyTerminliste()` / `menyFavoritter()` / `menyProfil()` / `visProfil()` / `oppdaterMeny()` | Menylinja nederst. Favoritter og Profil krever innlogging (ellers innloggingsvinduet). Profil viser navn, e-post, Favoritter og historikk, Terminliste og Logg ut (stjerne- og utloggingsknappen i toppen er flyttet hit). Markeringen (`aria-current`) følger panelet som er åpent (`MENY_PANELER`, en MutationObserver på `body`), ellers Søk. Profilbildet øverst vises bare når brukeren har bilde |
| `toggleFavoritt()` / `oppdaterStjerneknapp()` | Stjerneknappen (☆/★) på samme linje som spillerens navn øverst i søkeresultatet (`.sk-spiller-hode`; navn og klubb fra `/search`-svarets `players`, `_spillerNavn`/`_spillerKlubb`). Lagrer den søkte spilleren i Firestore `users/{uid}/favoritter`; krever innlogging |
| `visDeltakere(tournamentId)` | Deltakerliste for hele turneringen. Klassene ligger i `_turKlasser` (satt av `visTurnering`), og hver klasse hentes lazy ved valg i nedtrekkslista. Spillernavn åpner `visH2H` |
| `visResultatliste(tournamentId)` | «🏆 Resultatliste» i banneret for ferdige turneringer, i stedet for Deltakere/Program. Samme panel og klassevelger som deltakerlista (`aapneDeltakere(…, 'res')`, `_deltModus`), med sluttplasseringene fra `SearchTournamentResults` (`parseResultatliste`: plass, spiller/par med klubb, poeng; rad uten plass = makker). Åpner på klassen der `hentSluttresultat` fant spillerens plassering (`_turResKlasse`, f.eks. U15 X for doublene), ellers den hun var påmeldt i. Navn åpner H2H |
| `visDeltakereTur(tid, klasseId, tittel)` | Fra terminlista: åpner panelet på klassen portalen lenker til (som regel den øverste, f.eks. SEN E) og fyller inn klassevelgeren når `hentAlleKlasser(tid)` svarer |
| `visDeltakereKlasse(id, tittel)` | Samme panel for én enkelt klasse, uten klassevelger. Fallback når turnerings-ID mangler |
| `visTerminliste()` | Hele sesongens turneringer – og neste sesong etter den, med overskriften «Sesong 2027/28» (`terminlisteApi` henter begge via `terminlisteSesong`; neste sesong ignoreres når den ikke er publisert) – gruppert per måned, med påmeldingsfrist og avlyst-merking. Filtre på aldersklasse og krets. Ferdigspilte turneringer (siste dag passert, `terminSluttdato`) er skjult (`utenFerdige`) til bryteren «Vis gjennomførte turneringer» slås på. Turneringer som ikke er spilt vises alltid, også når påmeldingsfristen er utløpt. Åpner på inneværende måned når den er med. Krever ikke at en spiller er søkt opp |
| `terminPref()` / `lagreTerminPref()` / `hentPreferanser()` | Terminliste-filteret (aldersklasse + krets + `ferdige`) huskes i `localStorage` (`sk_termin_pref`). Innlogget lagres det også i Firestore `users/{uid}/innstillinger/terminliste` og hentes ved innlogging, så det følger kontoen |
| `glemtPassord()` / `sendInnloggingslenke()` / `fullforLenkeInnlogging()` | Innloggingsvinduet: «Glemt passord?» (`sendPasswordResetEmail`) og innlogging uten passord (`sendSignInLinkToEmail`). E-posten huskes i `sk_lenke_epost`; når lenken åpnes, kjører `window.onload` innloggingen og fjerner `oobCode` fra adressen. `auth.languageCode = 'no'`. Krever «Email link» slått på under Authentication → Sign-in method i Firebase. E-postapper åpner lenken i sin egen nettleser, og appen på hjemskjermen har egen lagring – derfor kan lenken også limes inn (`loggInnMedLimtLenke`, `pakkUtLenke` pakker ut Gmails `google.com/url?q=`). Feltet vises når en lenke venter (`sk_lenke_epost`) |
| `installerApp()` / `visInstallerBanner()` | «Installer»-banneret under toppen, kun på mobil og aldri i installert app. Android (Chrome/Samsung/Edge): fanger `beforeinstallprompt` og viser nettleserens egen dialog. iOS og innebygde nettlesere (Facebook, Instagram, Messenger, Android-webview): «Slik gjør du» med steg (`visInstallerHjelp`). «✕» skjuler det i 30 dager (`sk_installer_skjult`) |
| `visProgram(tournamentId)` / `visProgramCup(cupId, tittel)` | «📅 Program» i turneringsbanneret (når `t.cup2000Ider` finnes, dvs. programmet er publisert – ellers legger `leggTilProgramKnapp` den til når `/cup2000` finner kamper via navneoppslag, fordi portalen ikke alltid lenker til cup2000) og i terminlista (cup2000-lenken i raden). Erstatter «Deltakere» (både i banneret og terminlista) når programmet er publisert. For ferdige turneringer (`t.isPast`) erstattes begge av «🏆 Resultatliste» (`visResultatliste`). Klassevelger som deltakerlista, åpner på spillerens klasse (`programStartKlasse`: gren + hele klassen «U13 B», så type single/double, så bare aldersgruppen), puljevis (stilling + kamper i tidsrekkefølge, så sluttspillet), den søkte spilleren uthevet, hopper til spillerens pulje. Oppdateres i bakgrunnen hvert minutt mens panelet er åpent (`lastProgramKlasse(false, true)`), ↻ henter på nytt |
| `visVarsleKnapp()` / `visVarsleSkjema()` / `aktiverPushVarsel()` | «Varsle meg når programmet er klart» i kortet for kommende turneringer uten program. Når push-varsel er slått på, forsvinner knapp og skjema, og «✓ Varsling på» står igjen (`.sk-varslet`). Turneringen huskes i `localStorage` (`sk_varsler: { navn: { tid, klasseId, sluttTid, cup2000Url } }`; `true` og tall er eldre format), så knappen ikke kommer tilbake ved neste søk, og abonnementet fornyes hos workeren hver 7. dag når kortet vises og ved oppstart (`fornyVarsler`). Profil har status og «Send testvarsel» (`visVarselStatus`); finnes ikke abonnementet lenger (`pushManager.getSubscription()` gir `null`), vises knappen igjen |
| `visLive(navn, modus)` | Åpner live-panel overlay; `modus` = `'live'` (kamper i gang/neste) eller `'resultater'` (siste resultater) |
| `renderLiveInnhold(data)` | Renderer innhold i live-panel (global, brukes av oppdaterLive) |
| `oppdaterLive(navn)` | Tømmer cache og oppdaterer live-panel |
| `visGruppe(g, hentNy)` | Åpner gruppestillings-overlay. `hentNy` gir oppdaterknappen (↻), som henter gruppen fra cup2000 og sluttresultatet på nytt |
| `aapneMotstander(navn, klubb)` | Søker opp motstander |
| `discTilKode(disc)` | Konverterer "Herresingle" → "HS" etc. |
| `parseTid(tid)` | Parser "DD-MM HH:MM" til Date |

### Cache-TTL:
- Generell: 10 min (`CACHE_TTL`)
- cup2000 kampprogram: 2 min (`CUP2000_TTL`)
- cup2000 live: 30 sek (`LIVE_TTL`). Hentes i bakgrunnen når en pågående turnering vises; pågående henting gjenbrukes.
  I workeren: oppsett per turnering (sesjon, spillesteder, dagens `dt`) i `LIVE_OPPSETT` 10 min, hele svaret 15 s i
  Cloudflare Cache. ↻ sender `fersk: true`.

### Turnerings-objekt (t):
```js
{
  tournamentId, navn, dato, dager, cup2000Url,
  registreringer: [{ disiplin, bekreftet, makkere, ageGroup, klasse }],  // klasse = «U15 A», vises med liten skrift etter grenen
  klasser: [{ id, name }]
}
```

### Gruppe-data fra worker:
```js
{ disc: "HS", ageGroup: "U15 A", spillere: [{ pos, navn, klubb, kV, kT, sV, sT, erMeg }] }
```

---

## Kjente gotchas

- **cup2000.dk blokkerer CORS** – all fetching må gå via worker, ikke direkte fra nettleser
- **GitHub Pages cacher aggressivt** – brukere må lukke/åpne fane for hard refresh på mobil
- **`g=-1` virker ikke** – sluttspill hentes med `p=1` uten `g`-parameter
- **doubles/mix standings** – `s[5]` har flere navn, ikke bare `s[5][0]`
- **sluttspill runder** – kamper ligger i `runde[1][0]`, ikke `runde[1]`
- **Flere spillesteder i én cup2000-turnering** (f.eks. «Sandslihallen lørdag», «søndag før 14», «søndag etter 14») – for
  `o=1`/`w=1`/`lr=1` er svaret (fra cup2000s `RenderVenueMatches`): `data[1]`/`[2]` = periode, `data[3]` = `[kamper, perioder]`,
  `data[5]`/`[6]` = valgt/alle spillesteder, `data[7]`/`[8]` = valgt/alle datoer (`["20262709", "27-09-2026"]`), `data[9]`/`[10]` = klasse.
  Nettleseren velger spillested og dato selv; uten dem gir tjenesten første spillested (f.eks. gårsdagens). `/cup2000live`
  henter derfor hvert spillested med `&vi=<indeks>&dt=<dagens dato>&pi=-1` og fletter dem. `GET /cup2000js?id=…&s=ord1|ord2`
  viser utdrag av cup2000-sidens JavaScript, nyttig hvis formatet endrer seg.
- **Turnering delt på flere haller** – hver hall er en egen cup2000-turnering. ID-ene hentes fra klassenes cup2000-lenker hos badmintonportalen (`t.cup2000Ider`); navneoppslaget finner bare én
- **Feil fra badmintonportalen er ikke «ingen påmeldinger»** – workeren svarer `{ error }` (HTTP 500) når portalen feiler, og `api()` kaster ikke. `finnTurneringer()` sjekker hundrevis av klasser samtidig, så enkelte kall kan feile. `hentAlleKlasser()`/`sjekkTurnering()` prøver derfor én gang til (`medNyttForsok`), og det som fortsatt feiler telles i `_turFeilet` og vises som «N turneringer kunne ikke sjekkes»
- **`w=1` (køen) er paginert: 25 kamper per side** («Viser 26 til 52» på side 2). Workeren henter bare første side, med vilje: de 25 neste kampene holder for Live, og `merkSpillested()` faller tilbake på klasse/aldersklasse når kampnummeret ikke er med. Sideparameteren er ukjent (kan finnes med `/cup2000js?id=…&s=Viser|pager|paging`). `merkSpillested()` bruker bare dagens kamper – `lr=1` inneholder også gårsdagens resultater fra andre haller
- **Søket henter hele sesongen** – `finnTurneringer()` spør `GetSeasonPlan` fra 28 dager tilbake (med fra-datoens eget år) til 31. juli (sesongslutt), via `hentSesongplan()`. Før gikk det bare til 31.12, så turneringer etter nyttår manglet. I mai–juni hentes også neste sesong (`200<år+1>`, august–juli), fordi man melder seg på augustturneringer før sesongskiftet i juli. Testene filtrerer terminlista på sesong og datoer som portalen
- **Kamper fordeles på påmelding via gren + klasse** – cup2000 oppgir klassen som «U15 A», portalens påmelding har `ageGroup` «U15» og `klasse` «U15 A». `visTurnering` slår opp `gren|klasse`, så `gren|aldersgruppe`, så bare grenen (og til slutt familien HS↔DS, HD↔DD↔MD). Uten klassen havnet U17-kampene under U15 når spilleren var påmeldt samme gren i begge (fanget av testene)
- **Sammenslåtte klasser hos cup2000** – arrangøren kan slå sammen grener: Vestlandsmesterskapet 2026 spilte jentene i U11 i «Herresingle U11 A» (påmeldt Damesingle), Haugerud slo HD+DD sammen. Kamper fra `/cup2000` plasseres derfor under en påmelding i samme familie (HS↔DS, HD↔DD↔MD) når grenen ikke finnes, og `programStartKlasse()` faller tilbake på samme type (single/double) + alder. Kamper uten noen passende påmelding (lagt inn direkte i cup2000, f.eks. Jillian Chua i Herredouble U13 B uten double-påmelding) får egen gren via `lagEkstraGren()`, merket «fra kampprogrammet».
- **Turnering delt på aldersklasser hos cup2000** (kan skje: f.eks. U11/U13 i en egen cup2000-turnering, uten lenke fra portalen). `finnCup2000IderPaaNavn()` gir *alle* cup2000-turneringer som passer navnet. `/cup2000` prøver de andre når spilleren ikke finnes i den første (via et internt kall med `_kandidat`), og `/cup2000program`/`/cup2000live` tar dem med sammen med ID-ene fra portalen (appen sender alltid `tournamentNavn`). Program merker «Hall N» bare når samme klassenavn finnes i flere turneringer. Klassenavn fra cup2000 dekodes (`&#197;pen` → `Åpen`)
- **Alle kall til workeren har tidsgrense** – `api()` og `appApi()` går via `fetchMedTidsgrense()` (20 s, `KALL_TIDSGRENSE`). Uten den hang søket på «Sjekker N turneringer…» for alltid når ett av de hundrevis av kallene til badmintonportalen aldri svarte (skjedde 2026-12-25). Avbrutte kall prøves igjen av `medNyttForsok` og telles ellers i `_turFeilet`. Testen «Treg portal» dekker dette
- **Øk `?v=` i `index.html` ved hver endring i `app.js`/`style.css`** (`app.js?v=64`, `style.css?v=47`). Cloudflare ber nettleseren cache dem i 4 timer (`max-age=14400`), så uten nytt nummer kjører telefoner og den installerte appen gammel kode (skjedde 2026-12-25: rettelsen nådde ikke telefonen)
- **git push avvises** – GitHub har nye commits fra API-deploy; bruk alltid `git pull --rebase origin main` før push
- **wrangler `--account-id`** – virker ikke, bruk env var `CLOUDFLARE_ACCOUNT_ID` i stedet

---

## Debugging med Chrome DevTools MCP

Alltid bruk DevTools MCP for å inspisere live oppførsel, ikke gjetning:
```js
// Test worker direkte:
fetch('https://spillerkort-proxy.chho84.workers.dev/cup2000', {
  method: 'POST', headers: {'Content-Type':'application/json'},
  body: JSON.stringify({ tournamentNavn: 'UBM', navn: 'Oliver Holmefjord', klubb: 'Sotra' })
}).then(r=>r.json()).then(console.log)
```

Chrome må kjøre med: `chrome.exe --remote-debugging-port=9222`
