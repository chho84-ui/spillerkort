// Timejobben som varsler når programmet er klart (scheduled i worker.js). Den ekte jobben kjøres, med ekte
// push-kryptering, mot falske svar fra cup2000 og en falsk KV. Som på Cloudflares gratisplan feiler
// kall nr. 51 i samme kjøring.
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker.js';

const NAVN = 'Sotra: KM / Sotra Open 2027';
const DOGN = 86400000;
const b64u = (b) => Buffer.from(b).toString('base64url');
const dato = (dager) => { const d = new Date(Date.now() + dager * DOGN); return [d.getUTCDate(), d.getUTCMonth() + 1].map((x) => String(x).padStart(2, '0')).join('-') + '-' + d.getUTCFullYear(); };

// cup2000-svar
const kamp = (tid) => ['7', 0, tid, '', 0, 0, [], [], 0, 1];
const enPulje = (tid = '09:00 ' + dato(16)) => ({ renderMethod: 3, data: ['Pulje 1', [[0, 0, 0, 0, '1', ['A, X']]], [[kamp(tid)]]] });
const sluttspill = { renderMethod: 4, data: ['Sluttspil', [[0, 0, 1, ['A, X']]], [[1, [[kamp('12:00 ' + dato(17))], null]]]] };
const flerePuljer = { renderMethod: 2, data: [[0, 0, 'Herresingle', [[11, [[0, ['A, X']]]], [12, [[0, ['B, X']]]]]]] };
const tom = { renderMethod: 2, data: [] };
const klasseliste = (n) => ({ renderMethod: 1, data: '<table>' + Array.from({ length: n }, (_, i) => `<tr><td>U15 ${i}</td><td><a href="?c=${i + 1}&e=0">Herresingle</a></td></tr>`).join('') + '</table>' });

let nokler, privat, vapid, sistePush, ekteFetch, ekteLogg, kv, ttl, push, logg;

before(async () => {
  const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const v = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  privat = k;
  nokler = { p256dh: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), auth: b64u(crypto.getRandomValues(new Uint8Array(16))) };
  vapid = { pub: b64u(await crypto.subtle.exportKey('raw', v.publicKey)), priv: (await crypto.subtle.exportKey('jwk', v.privateKey)).d };
  ekteFetch = globalThis.fetch; ekteLogg = console.log;
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
});
after(() => { globalThis.fetch = ekteFetch; console.log = ekteLogg; delete globalThis.caches; });
beforeEach(() => { kv = new Map(); ttl = new Map(); push = []; logg = []; });

const env = () => ({ VAPID_SUBJECT: 'mailto:test@example.com', VAPID_PUBLIC_KEY: vapid.pub, VAPID_PRIVATE_KEY: vapid.priv, VARSLER: {
  // Små sider, så pagineringen også testes
  list: async ({ prefix, cursor }) => { const a = [...kv.keys()].filter((k) => k.startsWith(prefix)); const i = Number(cursor || 0);
    return { keys: a.slice(i, i + 2).map((name) => ({ name })), list_complete: i + 2 >= a.length, cursor: String(i + 2) }; },
  get: async (k, o) => (kv.has(k) ? (o && o.type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null),
  put: async (k, v, o) => { kv.set(k, v); ttl.set(k, o && o.expirationTtl); },
  delete: async (k) => { kv.delete(k); }
} });

const abonner = (navn, id = 'a', ekstra = {}) => kv.set(`push:${navn}:${id}`, JSON.stringify({ tournamentNavn: navn, cup2000Url: '', utloper: 1,
  subscription: { endpoint: 'https://push.test/' + id, expirationTime: null, keys: nokler }, ...ekstra }));

/** Kjører timejobben én gang. svar(id, c, e, g) gir cup2000-svaret for en klasse/pulje. */
async function time(t, { liste = [['77', 'KM / Sotra Open 2027']], svar, side = '', pushStatus = 201, portal = '' }) {
  let antall = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (++antall > 50) throw new Error('Too many subrequests.');
    if (u.startsWith('https://push.test/')) { sistePush = init; push.push(u.split('/').pop()); return new Response('', { status: pushStatus }); }
    if (u.endsWith('/Vis-turneringer/')) return new Response(liste.map(([id, n]) => `<tr onclick="selectTournament(${id})"><td>1</td><td>x</td><td>${n}</td></tr>`).join(''));
    if (u.includes('/Vis-turneringer/?')) return new Response(side);
    if (u === 'https://badmintonportalen.no/') return new Response("SR_CallbackContext = '0123456789abcdef'");
    if (u.includes('WebService1.asmx')) return new Response(JSON.stringify({ d: { Html: portal } }));
    const q = new URL(u).searchParams;
    return new Response(JSON.stringify(svar(q.get('tournamentid'), +q.get('c'), q.get('e') === null ? null : +q.get('e'), q.get('g'))));
  };
  console.log = (m) => logg.push(m);
  try {
    let jobb;
    await worker.scheduled({ scheduledTime: t * 3600000 }, env(), { waitUntil: (p) => { jobb = p; } });
    await jobb;
  } finally { console.log = ekteLogg; }
  return antall;
}

describe('Varsel når programmet er klart', () => {
  it('sendes én gang, og abonnementet ryddes', async () => {
    abonner(NAVN);
    const svar = (id, c, e) => (e === null ? klasseliste(3) : enPulje());
    await time(0, { svar });
    await time(1, { svar });
    assert.deepEqual(push, ['a']);
    assert.ok(![...kv.keys()].some((k) => k.startsWith('push:')));
  });

  it('når cup2000 svarer med én klasse om gangen (renderMethod 2, slik Cloudflare får det)', async () => {
    // Uansett hvilken time jobben starter, skal varselet komme innen neste kjøring
    for (const start of [0, 1, 7, 498100, 498103]) {
      push = []; kv.clear(); abonner(NAVN);
      for (const t of [start, start + 1]) await time(t, { svar: (id, c, e, g) => (g ? enPulje() : c < 3 ? flerePuljer : tom) });
      assert.deepEqual(push, ['a'], 'start ' + start);
    }
  });

  it('når alle klassene har flere puljer', async () => {
    abonner(NAVN);
    await time(0, { svar: (id, c, e, g) => (e === null ? klasseliste(3) : g ? enPulje() : flerePuljer) });
    assert.deepEqual(push, ['a']);
  });

  it('når klassen er rent sluttspill', async () => {
    abonner(NAVN);
    await time(0, { svar: (id, c, e) => (e === null ? klasseliste(1) : sluttspill) });
    assert.deepEqual(push, ['a']);
  });

  it('stor turnering: holder seg under 50 kall og når alle klassene i løpet av noen timer', async () => {
    abonner(NAVN);
    const svar = (id, c, e, g) => (e === null ? klasseliste(60) : c === 60 ? enPulje() : g ? { data: ['x', [], [[]]] } : flerePuljer);
    let t = 0;
    for (; t < 6 && !push.length; t++) assert.ok(await time(t, { svar }) <= 50);
    assert.deepEqual(push, ['a'], `ikke varslet etter ${t} timer`);
  });

  it('selv om en annen turnering feiler', async () => {
    abonner('X: Annen Cup 2027', 'x'); abonner(NAVN);
    const liste = [['55', 'Annen Cup 2027'], ['77', 'KM / Sotra Open 2027']];
    for (const t of [0, 1]) await time(t, { liste, svar: (id, c, e) => { if (id === '55') throw new Error('cup2000 nede'); return e === null ? klasseliste(3) : enPulje(); } });
    assert.deepEqual(push, ['a']);
    assert.ok(kv.has('push:X: Annen Cup 2027:x'), 'den andre prøves på nytt neste time');
  });

  it('når cup2000 skriver navnet uten mellomrom rundt skråstreken', async () => {
    abonner(NAVN);
    await time(0, { liste: [['77', 'KM/Sotra Open 2027']], svar: (id, c, e) => (e === null ? klasseliste(1) : enPulje()) });
    assert.deepEqual(push, ['a']);
  });

  it('når navnet er helt annerledes hos cup2000, men portalen lenker dit', async () => {
    abonner(NAVN, 'a', { klasseId: '5101' });
    await time(0, { liste: [['88', 'Kretsmesterskap Vest']], portal: '<a href="https://www.cup2000.dk/x/?tournamentid=88">Program</a>', svar: (id, c, e) => (e === null ? klasseliste(1) : enPulje()) });
    assert.deepEqual(push, ['a']);
  });
});

describe('Varsel sendes ikke for tidlig', () => {
  const ingen = async (svar) => { abonner(NAVN); await time(0, { svar }); assert.deepEqual(push, []); assert.ok(kv.has(`push:${NAVN}:a`)); };
  it('når klassene finnes, men ingen kamper er satt opp', () => ingen((id, c, e) => (e === null ? klasseliste(3) : { renderMethod: 3, data: ['Pulje 1', [], [[]]] })));
  it('når kampene mangler klokkeslett', () => ingen((id, c, e) => (e === null ? klasseliste(3) : enPulje(''))));
  it('når treffet er fjorårets turnering med samme navn', () => ingen((id, c, e) => (e === null ? klasseliste(3) : enPulje('09:00 ' + dato(-350)))));
});

// Dekrypterer som nettleseren (RFC 8291, aes128gcm)
async function dekrypter(init) {
  const b = new Uint8Array(await new Response(init.body).arrayBuffer());
  const salt = b.slice(0, 16), idlen = b[20], avsender = b.slice(21, 21 + idlen), chiffer = b.slice(21 + idlen);
  const te = new TextEncoder(), sett = (...d) => new Uint8Array(Buffer.concat(d.map((x) => Buffer.from(x))));
  const hkdf = async (s, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info },
    await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const pub = await crypto.subtle.importKey('raw', avsender, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const felles = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: pub }, privat.privateKey, 256));
  const ikm = await hkdf(Buffer.from(nokler.auth, 'base64url'), felles, sett(te.encode('WebPush: info\0'), Buffer.from(nokler.p256dh, 'base64url'), avsender), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const klar = Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), chiffer));
  return JSON.parse(klar.subarray(0, klar.lastIndexOf(2)).toString());
}

describe('Push-meldingen', () => {
  it('bruker dagens standard, og nettleseren kan dekryptere den', async () => {
    abonner(NAVN);
    await time(0, { svar: (id, c, e) => (e === null ? klasseliste(1) : enPulje()) });
    const h = new Headers(sistePush.headers);
    assert.equal(h.get('content-encoding'), 'aes128gcm');
    assert.equal(h.get('urgency'), 'high');
    const [, jwt, k] = h.get('authorization').match(/^vapid t=([^,]+),\s*k=(.+)$/);
    assert.equal(k, vapid.pub);
    assert.equal(JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url')).aud, 'https://push.test');
    assert.match((await dekrypter(sistePush)).body, /KM \/ Sotra Open 2027 er klart/);
  });

  const sjekk = async (endpoint, ekstra = {}, e = env()) => {
    let sendtTil = 0;
    globalThis.fetch = async () => { sendtTil++; return new Response('', { status: 201 }); };
    const r = await worker.fetch(new Request('https://w.test/push/sjekk', { method: 'POST', body: JSON.stringify({ subscription: { endpoint, keys: nokler }, turneringer: [NAVN], ...ekstra }) }), e, {});
    return { status: r.status, sendtTil, ...(await r.json()) };
  };

  it('testvarsel sendes bare på forespørsel, og bare til kjente push-tjenester', async () => {
    const FCM = 'https://fcm.googleapis.com/fcm/send/abc';
    assert.equal((await sjekk(FCM)).sendtTil, 0);
    assert.deepEqual((await sjekk(FCM)).turneringer[NAVN], { status: 'mangler' });
    assert.deepEqual((await sjekk(FCM, { test: true })).push, { ok: true, status: 201 });
    for (const u of ['https://ond.example/x', 'https://googleapis.com.ond.example/x', 'http://fcm.googleapis.com/x']) {
      const r = await sjekk(u, { test: true });
      assert.equal(r.status, 400); assert.equal(r.sendtTil, 0);
    }
  });

  it('manglende push-nøkler i workeren gir en forklaring, ikke bare stillhet', async () => {
    const r = await sjekk('https://fcm.googleapis.com/x', { test: true }, { ...env(), VAPID_SUBJECT: undefined });
    assert.equal(r.push.ok, false);
    assert.ok(r.push.feil, JSON.stringify(r.push));
  });
});

describe('Abonnementet', () => {
  const registrer = async (ekstra) => (await worker.fetch(new Request('https://w.test/push/subscribe', { method: 'POST', body: JSON.stringify({
    subscription: { endpoint: 'https://push.test/a', keys: nokler }, tournamentNavn: NAVN, ...ekstra }) }), env(), {})).json();
  const nokkel = () => [...kv.keys()].find((k) => k.startsWith('push:'));

  it('varer til turneringen er over, ikke bare 30 dager', async () => {
    await registrer({ sluttTid: Date.now() + 120 * DOGN });
    assert.ok(ttl.get(nokkel()) >= 121 * 86400);
  });

  it('fra før rettelsen forlenges av timejobben', async () => {
    abonner(NAVN, 'a', { utloper: undefined });
    await time(0, { liste: [], svar: () => tom });
    assert.ok(ttl.get(`push:${NAVN}:a`) >= 200 * 86400);
  });

  it('fornyelse fra appen gir ikke samme varsel to ganger, men ny påslåing gjør det', async () => {
    const svar = (id, c, e) => (e === null ? klasseliste(1) : enPulje());
    await registrer({});
    await time(0, { svar });
    assert.equal(push.length, 1);
    assert.equal((await registrer({ fornyelse: true })).sendt, true);
    assert.equal(nokkel(), undefined);
    await registrer({});
    assert.ok(nokkel());
  });

  it('beholdes og prøves på nytt når push-tjenesten feiler, men slettes når enheten er borte', async () => {
    const svar = (id, c, e) => (e === null ? klasseliste(1) : enPulje());
    abonner(NAVN);
    await time(0, { svar, pushStatus: 500 });
    assert.ok(nokkel());
    assert.ok(logg.some((l) => /FEILET \(500\)/.test(l)), 'feilen logges');
    await time(1, { svar, pushStatus: 410 });
    assert.equal(nokkel(), undefined);
  });
});
