// AP-VOICE-BUDGET-01 – Pflicht-Tests (Abschnitt 6 des Auftrags). Ohne Netzwerk, ohne xAI, ohne Cloudflare.
// Durable Objects werden durch tests/fakes.mjs nachgebildet (eine Warteschlange je Instanz).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, ImportQuota, VoiceBudget } from '../src/index.js';
import { budgetConfig, signVoiceToken, verifyVoiceToken, subjectKey, billable } from '../src/budget.js';
import { ns } from './fakes.mjs';

const ORIGIN = 'https://voice.realsyncdynamicsai.de';
const T0 = Date.UTC(2026, 11, 13, 12, 0, 0);
// 2,22 € ≙ 1.807 s ≙ 30 volle Minuten bei 0,08 $/Min. und 1,0855 $/€ → 10 Gratis-Sitzungen à 3 Minuten
const DAY_30_MIN = '2.22';
const RAW = { VOICE_ENABLED: 'true', ALLOWED_ORIGINS: ORIGIN, XAI_API_KEY: 'k-test', VOICE_BUDGET_EUR_PER_DAY: '5', VOICE_BUDGET_EUR_PER_MONTH: '100', VOICE_ADMIN_TOKEN: 'admin-geheim', VOICE_FREE_SECONDS: '180', VOICE_SUBJECT_SECRET: 'pseudo-geheim' };
// Hinweis: Die meisten Tests nutzen 180 s Gratiszeit, um anonyme Sitzungen zu prüfen. Standard im Betrieb ist 0.
const mkEnv = (extra = {}) => ({ IMPORT_QUOTA: ns(ImportQuota), VOICE_BUDGET: ns(VoiceBudget), ...RAW, ...extra });

class FakeSocket {
  constructor() { this.sent = []; this.listeners = {}; this.closed = null; }
  accept() {}
  send(d) { if (this.closed) throw new Error('closed'); this.sent.push(d); }
  close(code, reason) { if (!this.closed) this.closed = { code, reason }; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  emit(t, ev = {}) { for (const fn of this.listeners[t] || []) fn(ev); }
}
function clock(t = T0) { const c = { t, now: () => c.t, advance: (s) => { c.t += s * 1000; } }; return c; }
function deps(c = clock(), { upstreamOk = true } = {}) {
  const d = {
    up: new FakeSocket(), timers: [], pairs: [], calls: [], waited: [], now: c.now,
    fetchImpl: async (url) => { d.calls.push(String(url)); return { webSocket: upstreamOk ? d.up : null }; },
    WebSocketPair: function () { const a = new FakeSocket(); const b = new FakeSocket(); d.pairs.push({ c: a, s: b }); return { 0: a, 1: b }; },
    setTimeout: (fn, ms) => { const t = { fn, ms, cleared: false }; d.timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
    upgradeResponse: (client) => ({ status: 101, client }),
    waitUntil: (p) => d.waited.push(p),
  };
  return d;
}
function ws({ ip = '9.9.9.9', vt = '' } = {}) {
  const q = new URLSearchParams({ consent: '1' });
  if (vt) q.set('vt', vt);
  return new Request(`https://w.example/voice?${q}`, { headers: { Origin: ORIGIN, 'CF-Connecting-IP': ip, Upgrade: 'websocket' } });
}
const errOf = async (res) => (res.status === 101 ? null : (await res.json()).error);
const settled = (d) => Promise.all(d.waited);
const ledger = (env) => env.VOICE_BUDGET.instances.get('global');
async function report(env, c = clock(), token = 'admin-geheim') {
  const res = await handle(new Request('https://w.example/voice/budget', { headers: token ? { Authorization: `Bearer ${token}` } : {} }), env, { now: c.now });
  return { status: res.status, body: await res.json() };
}
async function kill(env, active, token = 'admin-geheim') {
  return handle(new Request('https://w.example/voice/budget/kill', { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ active }) }), env, {});
}
/** Startet eine Sitzung, lässt sie `seconds` laufen und beendet sie über den Browser. */
async function session(env, { ip, vt, seconds = 0, c = clock() } = {}) {
  const d = deps(c);
  const res = await handle(ws({ ip, vt }), env, d);
  if (res.status !== 101) return { res, d };
  c.advance(seconds);
  d.pairs[0].s.emit('close');
  await settled(d);
  return { res, d };
}

test('Konfiguration: Euro-Budget wird in Sekunden umgerechnet, fehlendes Budget = ungültig', () => {
  const cfg = budgetConfig(RAW);
  assert.equal(cfg.daySeconds, Math.floor(5 / (0.08 / 1.0855 / 60)));
  assert.equal(Math.floor(cfg.daySeconds / 60), 67, '5 € ≈ 67 Sprachminuten');
  assert.equal(Math.floor(budgetConfig(RAW).monthSeconds / 60), 1356, '100 € ≈ 1.356 Sprachminuten');
  assert.equal(budgetConfig({ VOICE_BUDGET_EUR_PER_DAY: '5' }).error, 'VOICE_BUDGET_NOT_CONFIGURED');
  assert.equal(budgetConfig({ VOICE_BUDGET_EUR_PER_DAY: '0', VOICE_BUDGET_EUR_PER_MONTH: '100' }).error, 'VOICE_BUDGET_NOT_CONFIGURED');
  assert.equal(budgetConfig({ ...RAW, VOICE_FREE_SECONDS: '900' }).anonSeconds, 180);
  assert.equal(budgetConfig({ ...RAW, VOICE_FREE_SECONDS: undefined }).anonSeconds, 0, 'Standard: keine Gratiszeit');
  assert.equal(budgetConfig({ ...RAW, VOICE_FREE_SECONDS: '60' }).anonSeconds, 60);
  assert.equal(billable(1), 60);
  assert.equal(billable(61), 120);
});

test('Pflicht: fehlende Zählerbindung oder fehlendes Budget → keine Sitzung, kein xAI-Aufruf', async () => {
  const cases = [
    [{ VOICE_BUDGET: undefined }, 'RATE_LIMIT_UNAVAILABLE'],
    [{ IMPORT_QUOTA: undefined, REQUIRE_RATE_LIMIT: 'false' }, 'RATE_LIMIT_UNAVAILABLE'],
    [{ VOICE_BUDGET_EUR_PER_DAY: '' }, 'VOICE_BUDGET_NOT_CONFIGURED'],
    [{ VOICE_BUDGET_EUR_PER_MONTH: undefined }, 'VOICE_BUDGET_NOT_CONFIGURED'],
  ];
  for (const [extra, error] of cases) {
    const d = deps();
    const res = await handle(ws(), mkEnv(extra), d);
    assert.equal(res.status, 503, error);
    assert.equal(await errOf(res), error);
    assert.equal(d.calls.length, 0);
  }
});

test('Pflicht: Budget-Speicher nicht erreichbar → 503 vor dem Provider-Aufruf', async () => {
  const env = mkEnv();
  env.VOICE_BUDGET.down = true;
  const d = deps();
  const res = await handle(ws(), env, d);
  assert.equal(res.status, 503);
  assert.equal(await errOf(res), 'BUDGET_UNAVAILABLE');
  assert.equal(d.calls.length, 0);
  assert.equal((await report(env)).status, 503);
});

test('Pflicht: 40 parallele Reservierungen überziehen das Budget nie', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN, VOICE_ATTEMPTS_PER_DAY: '99' });
  const all = await Promise.all(Array.from({ length: 40 }, (_, i) => {
    const d = deps();
    return handle(ws({ ip: `10.0.0.${i}` }), env, d).then(async (res) => ({ res, err: await errOf(res) }));
  }));
  const ok = all.filter((x) => x.res.status === 101).length;
  assert.equal(ok, 10, '30 Minuten Tagesbudget = 10 Sitzungen à 3 Minuten');
  assert.ok(all.filter((x) => x.res.status !== 101).every((x) => x.err === 'VOICE_BUDGET_EXHAUSTED'));
  const { body } = await report(env);
  assert.equal(body.day.reserved_cost_eur, Math.round(1800 * budgetConfig(env).eurPerSecond * 100) / 100);
  assert.ok(body.day.reserved_cost_eur <= 2.22);
  assert.equal(body.day.refused, 30);
  assert.equal(body.day.warn_level, 100);
});

test('Pflicht: Tageslimit erreicht → Sperre; nach Abrechnung wird ungenutztes Budget wieder frei', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN });
  const c = clock();
  for (let i = 0; i < 10; i++) assert.equal((await session(env, { ip: `11.0.0.${i}`, seconds: 180, c })).res.status, 101);
  const blocked = await session(env, { ip: '11.0.1.1', c });
  assert.equal(await errOf(blocked.res), 'VOICE_BUDGET_EXHAUSTED');
  const r = (await report(env, c)).body;
  assert.equal(r.day.billed_minutes, 30);
  assert.ok(r.day.remaining_eur < 0.02, 'Rest unter einer Minute');
  assert.equal(r.day.warn_level, 100);

  // Kurze Sitzungen geben Budget zurück: 10 × 20 s = 10 angerechnete Minuten
  const env2 = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN });
  for (let i = 0; i < 10; i++) await session(env2, { ip: `12.0.0.${i}`, seconds: 20, c });
  const r2 = (await report(env2, c)).body;
  assert.equal(r2.day.billed_minutes, 10);
  assert.equal(r2.day.voice_minutes, 3.3);
  assert.equal((await session(env2, { ip: '12.0.1.1', c })).res.status, 101);
});

test('Pflicht: Monatslimit erreicht → Sperre, auch wenn das Tagesbudget noch reicht', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: '50', VOICE_BUDGET_EUR_PER_MONTH: '0.45' }); // ≈ 6 Minuten
  const c = clock();
  assert.equal((await session(env, { ip: '13.0.0.1', seconds: 180, c })).res.status, 101);
  assert.equal((await session(env, { ip: '13.0.0.2', seconds: 180, c })).res.status, 101);
  const res = (await session(env, { ip: '13.0.0.3', c })).res;
  assert.equal(await errOf(res), 'VOICE_BUDGET_EXHAUSTED');
  const r = (await report(env, c)).body;
  assert.equal(r.month.warn_level, 100);
  assert.equal(r.month.billed_minutes, 6);
});

test('Pflicht: Warnstufen 70 % und 90 % vor der Sperre', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN });
  const logs = [];
  const c = clock();
  await session(env, { ip: '14.0.0.0', seconds: 180, c });
  ledger(env).log = (m) => logs.push(m);
  for (let i = 1; i < 8; i++) await session(env, { ip: `14.0.0.${i}`, seconds: 180, c });
  assert.equal((await report(env, c)).body.day.warn_level, 70); // 24 von 30 Minuten
  for (let i = 8; i < 10; i++) await session(env, { ip: `14.0.0.${i}`, seconds: 180, c });
  assert.equal((await report(env, c)).body.day.warn_level, 90); // 30 von 30,1 Minuten
  await session(env, { ip: '14.0.0.10', c });
  assert.equal((await report(env, c)).body.day.warn_level, 100); // Sperre
  assert.ok(logs.some((m) => m.includes('70 %')));
  assert.ok(logs.some((m) => m.includes('90 %')));
  assert.ok(logs.some((m) => m.includes('100 %') && m.includes('gesperrt')));
  assert.ok(logs.every((m) => !/\d+\.\d+\.\d+\.\d+/.test(m)), 'keine IP-Adressen im Log');
});

test('Pflicht: Provider nicht erreichbar → Reservierung wird freigegeben, keine Kosten', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN });
  const d = deps(clock(), { upstreamOk: false });
  const res = await handle(ws({ ip: '15.0.0.1' }), env, d);
  assert.equal(res.status, 502);
  await settled(d);
  const r = (await report(env)).body;
  assert.equal(r.day.released, 1);
  assert.equal(r.day.billed_minutes, 0);
  assert.equal(r.day.reserved_cost_eur, 0);
  assert.equal((await session(env, { ip: '15.0.0.1', seconds: 10 })).res.status, 101, 'Gratiszeit bleibt erhalten');
});

test('Pflicht: Abbruch während des Gesprächs → gemessene Dauer, Rest der Gratiszeit bleibt', async () => {
  const env = mkEnv();
  const c = clock();
  const d = deps(c);
  await handle(ws({ ip: '16.0.0.1' }), env, d);
  c.advance(50);
  d.up.emit('error'); // Provider bricht ab
  await settled(d);
  assert.equal(d.pairs[0].s.closed.code, 1011);
  const r = (await report(env, c)).body;
  assert.equal(r.day.aborted, 1);
  assert.equal(r.day.voice_minutes, 0.8);
  assert.equal(r.day.billed_minutes, 1);
  const next = deps(c);
  await handle(ws({ ip: '16.0.0.1' }), env, next);
  assert.equal(JSON.parse(next.pairs[0].s.sent[0]).seconds, 130, 'noch 130 s Gratiszeit');
  assert.ok(next.timers.some((t) => t.ms === 130_000));
});

test('Pflicht: doppelte Abschlussmeldung bucht nur einmal', async () => {
  const env = mkEnv();
  const c = clock();
  const d = deps(c);
  await handle(ws({ ip: '17.0.0.1' }), env, d);
  c.advance(90);
  d.pairs[0].s.emit('close');
  d.pairs[0].s.emit('close');
  d.up.emit('close');
  await settled(d);
  assert.equal(d.waited.length, 1, 'Relay meldet genau einmal');
  const stub = env.VOICE_BUDGET.get('global');
  const id = [...ledger(env)._state.store.keys()].find((k) => k.startsWith('x:')).slice(2);
  const again = await (await stub.fetch('https://budget/settle', { method: 'POST', body: JSON.stringify({ id, used: 600 }) })).json();
  assert.equal(again.duplicate, true);
  const r = (await report(env, c)).body;
  assert.equal(r.day.sessions, 1);
  assert.equal(r.day.billed_minutes, 2);
});

test('Pflicht: gleichzeitige Sitzungen desselben Interessenten teilen sich die 3 Gratisminuten', async () => {
  const env = mkEnv();
  const [a, b] = await Promise.all([handle(ws({ ip: '18.0.0.1' }), env, deps()), handle(ws({ ip: '18.0.0.1' }), env, deps())]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [101, 429]);
  assert.equal(await errOf(a.status === 429 ? a : b), 'FREE_MINUTES_USED');
});

test('Pflicht: verifizierte Anmeldung – mehr Zeit nur mit gültigem Token, getrennte Kontingente', async () => {
  const env = mkEnv({ VOICE_VERIFY_SECRET: 'geheim' });
  const exp = Math.floor(T0 / 1000) + 600;
  const tA = await signVoiceToken('geheim', { sub: 'lead-a', exp });
  const tB = await signVoiceToken('geheim', { sub: 'lead-b', exp });
  const dA = deps();
  await handle(ws({ ip: '19.0.0.1', vt: tA }), env, dA);
  assert.equal(JSON.parse(dA.pairs[0].s.sent[0]).seconds, 600);
  assert.equal((await handle(ws({ ip: '19.0.0.1', vt: tA }), env, deps())).status, 429, 'Kontingent A voll reserviert');
  assert.equal((await handle(ws({ ip: '19.0.0.1', vt: tB }), env, deps())).status, 101, 'B unabhängig von A');
  // gefälschte, abgelaufene oder fremd signierte Tokens
  const forged = tA.slice(0, -2) + (tA.endsWith('AA') ? 'BB' : 'AA');
  assert.equal(await errOf(await handle(ws({ vt: forged }), env, deps())), 'TOKEN_INVALID');
  assert.equal(await errOf(await handle(ws({ vt: await signVoiceToken('anderer', { sub: 'x', exp }) }), env, deps())), 'TOKEN_INVALID');
  assert.equal((await verifyVoiceToken('geheim', await signVoiceToken('geheim', { sub: 'x', exp: Math.floor(T0 / 1000) - 1 }), T0)).error, 'TOKEN_EXPIRED');
  assert.equal((await verifyVoiceToken('geheim', await signVoiceToken('geheim', { sub: 'x', exp: Math.floor(T0 / 1000) + 99_999 }), T0)).error, 'TOKEN_EXPIRED', 'zu lange Laufzeit');
  // Ohne Secret gibt es keine Zusatzminuten – Token wird ignoriert, Besucher bleibt anonym (180 s)
  const d = deps();
  await handle(ws({ ip: '19.0.0.9', vt: tA }), mkEnv(), d);
  assert.equal(JSON.parse(d.pairs[0].s.sent[0]).seconds, 180);
});

test('Pflicht: Trennung – Ledger speichert weder IP-Adressen noch Anmelde-IDs, Bericht ohne Interessenten', async () => {
  const env = mkEnv({ VOICE_VERIFY_SECRET: 'geheim' });
  const vt = await signVoiceToken('geheim', { sub: 'max@beispiel.de', exp: Math.floor(T0 / 1000) + 600 });
  await session(env, { ip: '203.0.113.77', seconds: 30 });
  await session(env, { ip: '203.0.113.78', vt, seconds: 30 });
  const dump = JSON.stringify([...ledger(env)._state.store]);
  assert.ok(!dump.includes('203.0.113'), 'keine IP-Adresse');
  assert.ok(!dump.includes('beispiel.de'), 'keine Anmelde-ID');
  assert.equal(await subjectKey('s1', 'ip', '203.0.113.77'), await subjectKey('s1', 'ip', '203.0.113.77'), 'stabil über Tage (Gesamtkontingent)');
  assert.notEqual(await subjectKey('s1', 'ip', '203.0.113.77'), await subjectKey('s2', 'ip', '203.0.113.77'), 'ohne Secret nicht nachrechenbar');
  await assert.rejects(() => subjectKey('', 'ip', '203.0.113.77'), /SUBJECT_SECRET_MISSING/);
  const { body } = await report(env);
  assert.equal(body.category, 'acquisition');
  assert.ok(!JSON.stringify(body).includes('ip:') && !JSON.stringify(body).includes('verified:'));
  assert.equal(body.day.anonymous, 1);
  assert.equal(body.day.verified, 1);
  assert.equal(body.day.provider_billed_eur, null, 'tatsächlich abgerechnete Providerkosten sind getrennt und noch offen');
});

test('Pflicht: Berechtigungsprüfung für Bericht und Kill-Switch', async () => {
  const env = mkEnv();
  assert.equal((await report(env, clock(), '')).status, 401);
  assert.equal((await report(env, clock(), 'admin-geheimX')).status, 401);
  assert.equal((await report(env)).status, 200);
  assert.equal((await report(mkEnv({ VOICE_ADMIN_TOKEN: '' }))).status, 404, 'ohne Admin-Token gibt es den Endpunkt nicht');
  assert.equal((await kill(env, true, 'falsch')).status, 401);
  const viaGet = await handle(new Request('https://w.example/voice/budget/kill', { headers: { Authorization: 'Bearer admin-geheim' } }), env, {});
  assert.equal(viaGet.status, 405);
  const bad = await handle(new Request('https://w.example/voice/budget/kill', { method: 'POST', headers: { Authorization: 'Bearer admin-geheim' }, body: '{"active":"ja"}' }), env, {});
  assert.equal(bad.status, 400);
  const res = await handle(new Request('https://w.example/voice/budget', { headers: { Authorization: 'Bearer admin-geheim', Origin: ORIGIN } }), env, { now: () => T0 });
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null, 'Admin-Endpunkte sind nicht aus dem Browser aufrufbar');
});

test('Pflicht: Kill-Switch beendet laufende Sitzungen und sperrt neue', async () => {
  const env = mkEnv();
  const c = clock();
  const d = deps(c);
  await handle(ws({ ip: '20.0.0.1' }), env, d);
  c.advance(40);
  assert.equal((await kill(env, true)).status, 200);
  await d.timers.find((t) => t.ms === 15_000).fn(); // nächste Prüfung
  await settled(d);
  assert.equal(d.pairs[0].s.closed.reason, 'KILL_SWITCH');
  assert.equal(JSON.parse(d.pairs[0].s.sent.at(-1)).code, 'SERVICE_STOPPED');
  assert.ok(d.up.closed);
  assert.equal(await errOf(await handle(ws({ ip: '20.0.0.2' }), env, deps(c))), 'VOICE_STOPPED');
  let r = (await report(env, c)).body;
  assert.equal(r.kill_switch.active, true);
  assert.equal(r.day.billed_minutes, 1);
  assert.equal(r.day.aborted, 1);
  assert.equal((await kill(env, false)).status, 200);
  assert.equal((await handle(ws({ ip: '20.0.0.2' }), env, deps(c))).status, 101);
});

test('Pflicht: Budget-Speicher fällt während der Sitzung aus → Sitzung endet nach zwei Fehlversuchen', async () => {
  const env = mkEnv();
  const d = deps();
  await handle(ws({ ip: '21.0.0.1' }), env, d);
  env.VOICE_BUDGET.down = true;
  await d.timers.filter((t) => t.ms === 15_000).at(-1).fn();
  assert.equal(d.pairs[0].s.closed, null, 'ein Fehlversuch wird toleriert');
  await d.timers.filter((t) => t.ms === 15_000).at(-1).fn();
  assert.equal(d.pairs[0].s.closed.reason, 'KILL_SWITCH');
});

test('Pflicht: Wechsel zum Tages- und Monatsanfang', async () => {
  const env = mkEnv({ VOICE_BUDGET_EUR_PER_DAY: DAY_30_MIN });
  const c = clock(Date.UTC(2026, 11, 31, 23, 50, 0));
  for (let i = 0; i < 9; i++) await session(env, { ip: `22.0.0.${i}`, seconds: 180, c: clock(c.t) });
  // letzte Sitzung startet am 31.12. und endet am 1.1. → wird dem 31.12. zugerechnet
  const d = deps(c);
  await handle(ws({ ip: '22.0.0.9' }), env, d);
  c.advance(15 * 60);
  assert.equal(await errOf(await handle(ws({ ip: '22.0.1.1' }), env, deps(clock(Date.UTC(2026, 11, 31, 23, 59, 0))))), 'VOICE_BUDGET_EXHAUSTED');
  c.t = Date.UTC(2027, 0, 1, 0, 0, 5);
  d.pairs[0].s.emit('close');
  await settled(d);
  assert.equal((await handle(ws({ ip: '22.0.1.1' }), env, deps(c))).status, 101, 'neuer Tag und neuer Monat');
  const st = ledger(env)._state.store;
  assert.equal(st.get('d:2026-12-31').billed_seconds, 1800);
  assert.equal(st.get('m:2026-12').billed_seconds, 1800);
  assert.equal(st.get('d:2027-01-01').open_seconds, 180);
  assert.equal(st.get('m:2027-01').open_seconds, 180);
});

test('Unklare Abrechnung: hängende Reservierung wird zum Höchstbetrag angerechnet und zur Abstimmung gemeldet', async () => {
  const env = mkEnv();
  const d = deps();
  await handle(ws({ ip: '23.0.0.1' }), env, d); // Worker „stirbt“: kein Abschluss
  await ledger(env).alarm(T0 + 10 * 60 * 1000);
  const r = (await report(env)).body;
  assert.equal(r.unreconciled.length, 1);
  assert.equal(r.unreconciled[0].seconds, 180);
  assert.equal(r.day.billed_minutes, 3);
  assert.equal(r.day.unreconciled_cost_eur, Math.round(180 * budgetConfig(env).eurPerSecond * 100) / 100);
  // späte Abschlussmeldung bucht nichts doppelt
  d.pairs[0].s.emit('close');
  await settled(d);
  assert.equal((await report(env)).body.day.sessions, 1);
});

test('Konfigurierte Gratiszeit (hier 3 Min.) gilt insgesamt je Interessent, nicht je Sitzung (keine 9 Minuten)', async () => {
  const env = mkEnv();
  const c = clock();
  const granted = [];
  for (let i = 0; i < 3; i++) {
    const { res, d } = await session(env, { ip: '24.0.0.1', seconds: 60, c });
    granted.push(res.status === 101 ? JSON.parse(d.pairs[0].s.sent[0]).seconds : 0);
  }
  assert.deepEqual(granted, [180, 120, 60], 'Restzeit schrumpft mit jeder Sitzung');
  assert.equal((await session(env, { ip: '24.0.0.1', c })).res.status, 429);
  assert.equal((await report(env, c)).body.day.voice_minutes, 3);
  // auch mit großzügigem Sitzungszähler bleibt es bei 3 Minuten
  const env2 = mkEnv({ VOICE_SESSIONS_PER_DAY: '20', VOICE_ATTEMPTS_PER_DAY: '20' });
  let total = 0;
  for (let i = 0; i < 10; i++) {
    const { res, d } = await session(env2, { ip: '24.0.0.2', seconds: 999, c });
    if (res.status === 101) total += JSON.parse(d.pairs[0].s.sent[0]).seconds;
  }
  assert.equal(total, 180);
});

test('Owner 13.12.: ohne Konfiguration keine Gratisminuten – anonym nur LOGIN_REQUIRED, verifiziert normal', async () => {
  const env = mkEnv({ VOICE_FREE_SECONDS: undefined, VOICE_VERIFY_SECRET: 'geheim' });
  const d = deps();
  const res = await handle(ws({ ip: '25.0.0.1' }), env, d);
  assert.equal(res.status, 401);
  assert.equal(await errOf(res), 'LOGIN_REQUIRED');
  assert.equal(d.calls.length, 0, 'kein xAI-Aufruf');
  assert.equal(env.IMPORT_QUOTA.instances.size, 0, 'keine Zähler verbraucht');
  assert.equal(env.VOICE_BUDGET.instances.size, 0, 'kein Budget berührt');
  for (const v of ['0', '', 'abc', '-5']) assert.equal(await errOf(await handle(ws({ ip: '25.0.0.2' }), mkEnv({ VOICE_FREE_SECONDS: v }), deps())), 'LOGIN_REQUIRED', v);
  const vt = await signVoiceToken('geheim', { sub: 'lead-z', exp: Math.floor(T0 / 1000) + 600 });
  const dv = deps();
  assert.equal((await handle(ws({ ip: '25.0.0.1', vt }), env, dv)).status, 101);
  assert.equal(JSON.parse(dv.pairs[0].s.sent[0]).seconds, 600);
});

test('Prüfung Dominik 13.12.: Gratiszeit beginnt am nächsten Tag NICHT neu (insgesamt je Interessent)', async () => {
  const env = mkEnv();
  const c = clock();
  await session(env, { ip: '26.0.0.1', seconds: 180, c });
  assert.equal(await errOf((await session(env, { ip: '26.0.0.1', c })).res), 'FREE_MINUTES_USED', 'gleicher Tag');
  for (const days of [1, 7, 29]) {
    const later = clock(T0 + days * 86_400_000);
    const { res } = await session(env, { ip: '26.0.0.1', c: later });
    assert.equal(await errOf(res), 'FREE_MINUTES_USED', `nach ${days} Tag(en) kein neues Kontingent`);
  }
  // Nach Ablauf der Aufbewahrungsfrist (Standard 30 Tage) wird der Zähler gelöscht – Datensparsamkeit.
  await ledger(env).alarm(T0 + 31 * 86_400_000);
  assert.ok(![...ledger(env)._state.store.keys()].some((k) => k.startsWith('t:')), 'abgelaufene Zähler gelöscht');
  const { res, d } = await session(env, { ip: '26.0.0.1', c: clock(T0 + 31 * 86_400_000) });
  assert.equal(res.status, 101);
  assert.equal(JSON.parse(d.pairs[0].s.sent[0]).seconds, 180);
  // Frist ist einstellbar, aber höchstens 90 Tage
  assert.equal(budgetConfig({ ...RAW, VOICE_FREE_WINDOW_DAYS: '365' }).freeWindowDays, 90);
  assert.equal(budgetConfig(RAW).freeWindowDays, 30);
});

test('Gratiszeit nur mit Pseudonymisierungs-Secret – sonst 503 vor jedem Zähler und Provider-Aufruf', async () => {
  const env = mkEnv({ VOICE_SUBJECT_SECRET: undefined });
  const d = deps();
  const res = await handle(ws({ ip: '27.0.0.1' }), env, d);
  assert.equal(res.status, 503);
  assert.equal(await errOf(res), 'VOICE_BUDGET_NOT_CONFIGURED');
  assert.equal(d.calls.length, 0);
  assert.equal(env.VOICE_BUDGET.instances.size, 0);
});

// --- Token-Aussteller (POST /voice/token) über die bestehende Supabase-Anmeldung ---------------------------
const DASH = 'https://realsyncdynamicsai.de';
const UID = '0b8c7d4e-1f2a-4b3c-9d8e-7f6a5b4c3d2e';
const TOKEN_ENV = { VOICE_VERIFY_SECRET: 'geheim', SUPABASE_URL: 'https://projekt.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', VOICE_TOKEN_ORIGINS: DASH };
function tokenReq({ origin = DASH, auth = 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig', method = 'POST', ip = '28.0.0.1' } = {}) {
  const h = { Origin: origin, 'CF-Connecting-IP': ip };
  if (auth) h.Authorization = auth;
  return new Request('https://w.example/voice/token', { method, headers: h });
}
function authDeps(answer) {
  const calls = [];
  return {
    calls, now: () => T0,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), init });
      if (answer === 'down') throw new Error('netz');
      return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status ?? 200 });
    },
  };
}
const confirmed = { body: { id: UID, email: 'kunde@beispiel.de', email_confirmed_at: '2026-12-01T10:00:00Z', is_anonymous: false } };

test('Token-Aussteller: fail-closed ohne Konfiguration, Origin-Prüfung, nur POST mit Bearer', async () => {
  const dep = authDeps(confirmed);
  for (const miss of ['VOICE_VERIFY_SECRET', 'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']) {
    const res = await handle(tokenReq(), mkEnv({ ...TOKEN_ENV, [miss]: undefined }), dep);
    assert.equal(res.status, 503, miss);
    assert.equal(await errOf(res), 'TOKEN_ISSUER_NOT_CONFIGURED');
  }
  assert.equal(await errOf(await handle(tokenReq(), mkEnv({ ...TOKEN_ENV, SUPABASE_URL: 'http://projekt.supabase.co' }), dep)), 'TOKEN_ISSUER_NOT_CONFIGURED', 'nur https');
  assert.equal((await handle(tokenReq({ origin: 'https://boese.example' }), mkEnv(TOKEN_ENV), dep)).status, 403);
  assert.equal((await handle(tokenReq({ auth: '' }), mkEnv(TOKEN_ENV), dep)).status, 401);
  assert.equal((await handle(tokenReq({ method: 'GET' }), mkEnv(TOKEN_ENV), dep)).status, 405);
  assert.equal((await handle(tokenReq(), mkEnv({ ...TOKEN_ENV, VOICE_ENABLED: 'false' }), dep)).status, 503);
  const pre = await handle(tokenReq({ method: 'OPTIONS', auth: '' }), mkEnv(TOKEN_ENV), dep);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('Access-Control-Allow-Headers'), 'Authorization');
  assert.equal(dep.calls.length, 0, 'Supabase wird bei keinem dieser Fälle gefragt');
});

test('Token-Aussteller: Supabase entscheidet – ungültig 401, unbestätigt/anonym 403, nicht erreichbar 503', async () => {
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps({ status: 401, body: { msg: 'invalid JWT' } }))), 'LOGIN_INVALID');
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps({ body: { id: UID, email_confirmed_at: null } }))), 'LOGIN_NOT_VERIFIED');
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps({ body: { id: UID, is_anonymous: true, email_confirmed_at: '2026-12-01T10:00:00Z' } }))), 'LOGIN_NOT_VERIFIED');
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps('down'))), 'AUTH_UNAVAILABLE');
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps({ status: 500 }))), 'AUTH_UNAVAILABLE');
  assert.equal(await errOf(await handle(tokenReq(), mkEnv(TOKEN_ENV), authDeps({ body: { id: 'kein-uuid', email_confirmed_at: 'x' } }))), 'AUTH_UNAVAILABLE');
});

test('Token-Aussteller: bestätigtes Konto → 15-Minuten-Token, das /voice als verifiziert annimmt; Ledger ohne Nutzer-ID', async () => {
  const env = mkEnv({ ...TOKEN_ENV, VOICE_FREE_SECONDS: undefined });
  const dep = authDeps(confirmed);
  const res = await handle(tokenReq(), env, dep);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.expires_in, 900);
  assert.equal(dep.calls[0].url, 'https://projekt.supabase.co/auth/v1/user');
  assert.equal(dep.calls[0].init.headers.apikey, 'sb_publishable_test');
  const v = await verifyVoiceToken('geheim', body.token, T0);
  assert.equal(v.sub, `sb:${UID}`);
  const { res: r2, d } = await session(env, { ip: '28.0.0.2', vt: body.token, seconds: 60 });
  assert.equal(r2.status, 101);
  assert.equal(JSON.parse(d.pairs[0].s.sent[0]).seconds, 600);
  const dump = JSON.stringify([...ledger(env)._state.store]);
  assert.ok(!dump.includes(UID) && !dump.includes('beispiel.de'), 'keine Nutzer-ID, keine E-Mail im Ledger');
  // Tageszähler je Aussteller-IP greift (Standard 20)
  const env2 = mkEnv({ ...TOKEN_ENV, VOICE_TOKENS_PER_DAY: '2' });
  for (let i = 0; i < 2; i++) assert.equal((await handle(tokenReq({ ip: '28.0.0.9' }), env2, authDeps(confirmed))).status, 200);
  assert.equal((await handle(tokenReq({ ip: '28.0.0.9' }), env2, authDeps(confirmed))).status, 429);
});
