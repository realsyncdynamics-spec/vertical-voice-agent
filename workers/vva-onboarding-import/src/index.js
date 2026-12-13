// vva-onboarding-import – Domain-Import für das VVA-Onboarding (Stufe 1).
//
// POST /import  { "domain": "pizzeria-beispiel.de", "consent": true }
//   → { ok, domain, draft, sources, warnings }
//
// Fail-closed:
//   IMPORT_ENABLED !== "true"                      → 503 IMPORT_DISABLED
//   Origin nicht in ALLOWED_ORIGINS                → 403
//   REQUIRE_RATE_LIMIT === "true" ohne IMPORT_QUOTA → 503 RATE_LIMIT_UNAVAILABLE
//   Body > 2048 Bytes (gestreamt geprüft)          → 413
// Ohne XAI_API_KEY wird nur schema.org (JSON-LD) ausgewertet (Warnung im Ergebnis).
//
// GET /voice?consent=1  (WebSocket, Stufe 2 Sprach-Onboarding, Entwurf)
//   VOICE_ENABLED !== "true" → 503 · Origin nicht erlaubt → 403 · ohne consent=1 → 400
//   ohne XAI_API_KEY → 503 · > VOICE_SESSIONS_PER_DAY pro IP → 429
//   Kostenbremse (src/budget.js): ohne Anmeldung standardmäßig keine Sprachzeit (VOICE_FREE_SECONDS, max. 180 s
//   insgesamt je Interessent innerhalb von VOICE_FREE_WINDOW_DAYS), mit verifiziertem Token (?vt=…) bis 600 s je Tag; Tages- und Monatsbudget über alle Besucher, fail-closed:
//   fehlende Zähler (IMPORT_QUOTA, VOICE_BUDGET) oder fehlendes Budget → 503, Budget erschöpft → 503.
//   Relay zu xAI Grok Voice; Konfiguration nur serverseitig; harte Obergrenze 600 s.
//
// GET /voice/test?consent=1  (WebSocket, Stufe 3 Testgespräch mit dem eigenen Assistenten, Entwurf)
//   TEST_CALL_ENABLED !== "true" → 503 · Origin nicht erlaubt → 403 · ohne consent=1 → 400
//   ohne XAI_API_KEY → 503 · > TEST_CALLS_PER_DAY pro IP → 429
//   Erste Browser-Nachricht = Profil (Allowlist); erst danach baut der Worker die xAI-Sitzung auf.
//   Werkzeugaufrufe beantwortet der Worker selbst ("Testgespräch, nichts gespeichert"); max. 180 s.
// POST /voice/token (Authorization: Bearer <Supabase-Zugangstoken>) → kurzlebiges Sprach-Token (vt).
//   Nutzt die bestehende Supabase-Anmeldung (keine zweite Authentifizierung). Nur bestätigte, nicht anonyme
//   Konten. Ohne VOICE_VERIFY_SECRET, SUPABASE_URL oder SUPABASE_PUBLISHABLE_KEY → 503 (fail-closed).
// GET /voice/budget  (Authorization: Bearer VOICE_ADMIN_TOKEN) → Akquisitionskosten Tag/Monat.
// Es wird nichts gespeichert und kein Seiteninhalt geloggt.

import {
  LIMITS, validateDomain, allowedTarget, pickSubpages, htmlToText, parseJsonLd,
  buildMessages, DRAFT_SCHEMA, mergeDrafts, warningsFor,
} from './core.js';
import { VOICE_LIMITS, buildSessionUpdate, filterClientMessage, frameBytes } from './voice.js';
import {
  TEST_LIMITS, parseProfileMessage, buildTestSessionUpdate, simulateToolCall, filterTestClientMessage,
} from './testcall.js';
import { budgetConfig, periodKeys, subjectKey, signVoiceToken, verifyVoiceToken, safeEqual, emptyStats } from './budget.js';
export { VoiceBudget } from './budget.js';

const UA = 'SYNC-Voice-Onboarding/1.0 (+https://voice.realsyncdynamicsai.de)';
const MAX_BODY_BYTES = 2048;
const LD_FIELDS = ['business_name', 'phone', 'email', 'address', 'opening_hours', 'opening_hours_note'];

export default {
  async fetch(request, env, ctx) {
    return handle(request, env, { fetchImpl: fetch, waitUntil: (p) => ctx.waitUntil(p) });
  },
};

export async function handle(request, env, deps) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const cors = allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' }
    : {};
  const json = (status, body) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });

  if (url.pathname === '/health') return json(200, { ok: true, import_enabled: env.IMPORT_ENABLED === 'true', ai_configured: Boolean(env.XAI_API_KEY) });
  // Admin-Endpunkte ohne CORS: nur serverseitig (Entwickler-Dashboard, Owner), nie aus dem Browser.
  const plain = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  if (url.pathname === '/voice/budget') return budgetReport(request, env, deps, plain);
  if (url.pathname === '/voice/budget/kill') return budgetKill(request, env, deps, plain);
  if (url.pathname === '/voice/token') return voiceToken(request, env, deps, origin);
  if (url.pathname === '/voice') return voiceRelay(request, env, deps, json, allowed, origin);
  if (url.pathname === '/voice/test') return testCallRelay(request, env, deps, json, allowed, origin);
  if (url.pathname !== '/import') return json(404, { ok: false, error: 'NOT_FOUND' });
  if (request.method === 'OPTIONS') return new Response(null, { status: allowed.includes(origin) ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return json(405, { ok: false, error: 'POST_ONLY' });
  if (!allowed.includes(origin)) return json(403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  if (env.IMPORT_ENABLED !== 'true') return json(503, { ok: false, error: 'IMPORT_DISABLED' });

  const declared = Number(request.headers.get('Content-Length') || 0);
  if (declared > MAX_BODY_BYTES) return json(413, { ok: false, error: 'BODY_TOO_LARGE' });
  const raw = await readCapped(request, MAX_BODY_BYTES);
  if (raw === null) return json(413, { ok: false, error: 'BODY_TOO_LARGE' });
  let body;
  try { body = JSON.parse(raw); } catch { return json(400, { ok: false, error: 'INVALID_JSON' }); }
  if (body?.consent !== true) return json(400, { ok: false, error: 'CONSENT_REQUIRED' });
  const v = validateDomain(body?.domain);
  if (v.error) return json(400, { ok: false, error: v.error });

  const limited = await rateLimit(request, env);
  if (limited) return json(limited.status, { ok: false, error: limited.error });

  const fetchImpl = deps.fetchImpl;
  const pages = [];
  const sources = [];
  let ld = {};
  let homeHtml = '';
  try {
    const home = await fetchPage(fetchImpl, v.host, `https://${v.host}/`);
    if (!home) return json(422, { ok: false, error: 'SITE_UNREACHABLE' });
    pages.push({ url: home.url, text: htmlToText(home.html) });
    sources.push(home.url);
    homeHtml = home.html;
    ld = parseJsonLd(home.html);
  } catch {
    return json(422, { ok: false, error: 'SITE_UNREACHABLE' });
  }
  let subpageErrors = 0;
  for (const sub of pickSubpages(pages.length ? homeHtml : '', sources[0], v.host)) {
    if (pages.length >= LIMITS.maxPages) break;
    let p = null;
    try { p = await fetchPage(fetchImpl, v.host, sub); } catch { subpageErrors++; continue; }
    if (!p) continue;
    pages.push({ url: p.url, text: htmlToText(p.html) });
    sources.push(p.url);
    const more = parseJsonLd(p.html);
    for (const k of LD_FIELDS) {
      if (k === 'opening_hours_note') continue;
      if (ld[k] == null && more[k] != null) {
        ld[k] = more[k];
        if (k === 'opening_hours' && more.opening_hours_note) ld.opening_hours_note = more.opening_hours_note;
      }
    }
  }

  let total = 0;
  const bounded = pages.map((p) => {
    const room = Math.max(0, LIMITS.maxTextTotal - total);
    const text = p.text.slice(0, room);
    total += text.length;
    return { ...p, text };
  }).filter((p) => p.text);

  let ai = null;
  let aiUsed = false;
  let aiBudget = null;
  if (env.XAI_API_KEY && bounded.length) {
    // Eigenes Kostenlimit fürs Text-Onboarding: globale KI-Aufrufe je Tag. Ohne Limit oder Zähler keine KI
    // (fail-closed); der Import läuft dann nur mit strukturierten Daten weiter.
    aiBudget = await globalAiQuota(env);
    if (aiBudget === 'ok') {
      ai = await extractWithAi(fetchImpl, env, v.host, bounded).catch(() => null);
      aiUsed = Boolean(ai);
    }
  }
  const draft = mergeDrafts(ld, ai);
  const warnings = warningsFor(draft, { aiUsed });
  if (aiBudget && aiBudget !== 'ok') warnings.push('KI_LIMIT: KI-Auswertung heute nicht verfügbar, nur strukturierte Daten verwendet.');
  else if (env.XAI_API_KEY && bounded.length && !aiUsed) warnings.push('KI_FEHLER: KI-Auswertung fehlgeschlagen, nur strukturierte Daten verwendet.');
  if (subpageErrors) warnings.push(`UNTERSEITEN: ${subpageErrors} Unterseite(n) nicht erreichbar.`);
  return json(200, { ok: true, domain: v.host, draft, sources, warnings });
}

/** Holt eine HTML-Seite mit manuellen Weiterleitungen (nur dieselbe Website), Zeit- und Größenlimit. */
export async function fetchPage(fetchImpl, baseHost, startUrl) {
  let current = startUrl;
  for (let hop = 0; hop <= LIMITS.maxRedirects; hop++) {
    const res = await fetchImpl(current, {
      method: 'GET', redirect: 'manual',
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
      signal: AbortSignal.timeout(LIMITS.timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      const next = allowedTarget(baseHost, res.headers.get('Location') || '', current);
      if (!next) return null;
      current = next;
      continue;
    }
    if (!res.ok) return null;
    const type = res.headers.get('Content-Type') || '';
    if (!/text\/html|application\/xhtml/i.test(type)) return null;
    const len = Number(res.headers.get('Content-Length') || 0);
    if (len > LIMITS.maxBytesPerPage) return null;
    const html = await readCapped(res, LIMITS.maxBytesPerPage);
    if (html === null) return null;
    return { url: current, html };
  }
  return null;
}

async function readCapped(res, maxBytes) {
  if (!res.body) { const t = await res.text(); return t.length > maxBytes ? null : t; }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { try { await reader.cancel(); } catch {} return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.byteLength; }
  return new TextDecoder('utf-8', { fatal: false }).decode(all);
}

async function extractWithAi(fetchImpl, env, host, pages) {
  const base = (env.XAI_API_BASE || 'https://api.x.ai/v1').replace(/\/+$/, '');
  const model = env.XAI_TEXT_MODEL;
  if (!model) return null;
  const messages = buildMessages(host, pages);
  const call = (response_format) => fetchImpl(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${env.XAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, messages, response_format }),
    signal: AbortSignal.timeout(25_000),
  });
  let res = await call({ type: 'json_schema', json_schema: { name: 'vva_onboarding_draft', strict: true, schema: DRAFT_SCHEMA } });
  if (res.status === 400) res = await call({ type: 'json_object' });
  if (!res.ok) return null;
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return null;
  try { return JSON.parse(content); } catch { return null; }
}

function quotaKey(request, scope) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  return `${scope}:${new Date().toISOString().slice(0, 10)}:${ip}`;
}

async function rateLimit(request, env, scope = 'import', max = Number(env.RATE_LIMIT_PER_DAY || 10), required = env.REQUIRE_RATE_LIMIT === 'true') {
  if (!env.IMPORT_QUOTA) return required ? { status: 503, error: 'RATE_LIMIT_UNAVAILABLE' } : null;
  // Eine Durable-Object-Instanz je Schlüssel: Prüfen und Hochzählen laufen serialisiert in EINEM Aufruf.
  const stub = env.IMPORT_QUOTA.get(env.IMPORT_QUOTA.idFromName(quotaKey(request, scope)));
  let res;
  try {
    res = await stub.fetch('https://quota/admit', { method: 'POST', body: JSON.stringify({ max }) });
  } catch {
    return { status: 503, error: 'RATE_LIMIT_UNAVAILABLE' };
  }
  if (res.status === 429) return { status: 429, error: 'RATE_LIMITED' };
  if (!res.ok) return { status: 503, error: 'RATE_LIMIT_UNAVAILABLE' };
  return null;
}

/** Globales Tageslimit für KI-Aufrufe des Text-Onboardings → 'ok' | 'limit' | 'unavailable'. */
async function globalAiQuota(env) {
  const max = Number(env.IMPORT_AI_CALLS_PER_DAY);
  if (!env.IMPORT_QUOTA || !Number.isFinite(max) || max <= 0) return 'unavailable';
  try {
    const key = `import-ai:${new Date().toISOString().slice(0, 10)}`;
    const res = await env.IMPORT_QUOTA.get(env.IMPORT_QUOTA.idFromName(key)).fetch('https://quota/admit', { method: 'POST', body: JSON.stringify({ max: Math.floor(max) }) });
    return res.ok ? 'ok' : res.status === 429 ? 'limit' : 'unavailable';
  } catch { return 'unavailable'; }
}

/** Gibt eine Reservierung zurück (z. B. wenn der Verbindungsaufbau zu xAI scheitert). */
async function releaseQuota(request, env, scope) {
  if (!env.IMPORT_QUOTA) return;
  try {
    await env.IMPORT_QUOTA.get(env.IMPORT_QUOTA.idFromName(quotaKey(request, scope))).fetch('https://quota/release', { method: 'POST', body: '{}' });
  } catch {}
}

/**
 * Kostenbremse für jede Sprachsitzung (Sprach-Onboarding /voice und Testgespräch /voice/test):
 * Budget-Konfiguration, Anmeldung bzw. Gratiszeit, Zähler und Reservierung im globalen Ledger – fail-closed.
 * Liefert entweder { response } (Ablehnung) oder die Reservierung samt einmaligem Abschluss (settle).
 */
async function admitVoiceBudget(request, env, deps, json, { scope, attemptsPerDay, sessionsPerDay, ceiling }) {
  const fail = (response) => ({ response });
  // Kostenbremse fail-closed: ohne Zähler oder ohne Budget startet keine Sitzung (unabhängig von REQUIRE_RATE_LIMIT).
  const cfg = budgetConfig(env);
  if (cfg.error) return fail(json(503, { ok: false, error: cfg.error }));
  if (!env.IMPORT_QUOTA || !env.VOICE_BUDGET) return fail(json(503, { ok: false, error: 'RATE_LIMIT_UNAVAILABLE' }));
  const now = deps.now || Date.now;
  // Verifizierte Anmeldung (optional): signiertes Token im Parameter vt. Ohne VOICE_VERIFY_SECRET gibt es
  // keine zusätzlichen Minuten; ein vorgelegtes, aber ungültiges Token wird abgelehnt.
  const vt = new URL(request.url).searchParams.get('vt');
  let tier = 'anonymous';
  let subject;
  if (vt && env.VOICE_VERIFY_SECRET) {
    const v = await verifyVoiceToken(env.VOICE_VERIFY_SECRET, vt, now());
    if (v.error) return fail(json(401, { ok: false, error: v.error }));
    tier = 'verified';
    subject = await subjectKey(env.VOICE_SUBJECT_SECRET || env.VOICE_VERIFY_SECRET, 'verified', v.sub);
  } else {
    // Ohne Anmeldung nur, wenn ausdrücklich Gratiszeit konfiguriert ist (Standard 0) – vor jedem Zähler.
    if (cfg.anonSeconds < 1) return fail(json(401, { ok: false, error: 'LOGIN_REQUIRED' }));
    // Gratiszeit nur mit Pseudonymisierungs-Secret (sonst wäre der IP-Hash umkehrbar) – fail-closed.
    if (!env.VOICE_SUBJECT_SECRET) return fail(json(503, { ok: false, error: 'VOICE_BUDGET_NOT_CONFIGURED' }));
    subject = await subjectKey(env.VOICE_SUBJECT_SECRET, 'ip', request.headers.get('CF-Connecting-IP') || 'unknown');
  }
  // Zwei Zähler: Verbindungsversuche (gedrosselt, werden nie zurückgegeben) und Sitzungen (nur erfolgreiche zählen).
  const attempts = await rateLimit(request, env, `${scope}-attempt`, attemptsPerDay, true);
  if (attempts) return fail(json(attempts.status, { ok: false, error: attempts.error }));
  const limited = await rateLimit(request, env, scope, sessionsPerDay, true);
  if (limited) return fail(json(limited.status, { ok: false, error: limited.error }));

  // Budget reservieren: volle Sitzungsdauer vorab, Abrechnung nach dem Ende mit der tatsächlichen Dauer.
  const subjectLimit = tier === 'verified' ? cfg.verifiedSeconds : cfg.anonSeconds;
  const ledger = env.VOICE_BUDGET.get(env.VOICE_BUDGET.idFromName('global'));
  let reservation;
  try {
    const r = await ledger.fetch('https://budget/reserve', {
      method: 'POST',
      body: JSON.stringify({
        subject, tier, subjectLimit, sessionMax: Math.min(ceiling, subjectLimit), daySeconds: cfg.daySeconds, monthSeconds: cfg.monthSeconds, now: now(),
        scope: tier === 'verified' ? 'day' : 'total', windowDays: cfg.freeWindowDays,
      }),
    });
    reservation = await r.json().catch(() => null);
    if (!r.ok || !reservation?.ok) {
      await releaseQuota(request, env, scope);
      const reason = reservation?.reason;
      if (reason === 'FREE_MINUTES_USED') return fail(json(429, { ok: false, error: tier === 'verified' ? 'VOICE_DAILY_LIMIT' : 'FREE_MINUTES_USED' }));
      if (reason === 'DAY_BUDGET_EXHAUSTED' || reason === 'MONTH_BUDGET_EXHAUSTED') return fail(json(503, { ok: false, error: 'VOICE_BUDGET_EXHAUSTED' }));
      if (reason === 'KILL_SWITCH') return fail(json(503, { ok: false, error: 'VOICE_STOPPED' }));
      return fail(json(503, { ok: false, error: 'BUDGET_UNAVAILABLE' }));
    }
  } catch {
    await releaseQuota(request, env, scope);
    return fail(json(503, { ok: false, error: 'BUDGET_UNAVAILABLE' }));
  }
  let settled = false;
  // Abschluss genau einmal; schlägt er fehl, bleibt die Reservierung offen und der Ledger bucht sie
  // nach Ablauf als unklar (Höchstbetrag, Abstimmung). Der Ledger selbst ist zusätzlich idempotent.
  const settle = (kind, usedSeconds = 0, aborted = false) => {
    if (settled) return Promise.resolve();
    settled = true;
    const p = ledger.fetch('https://budget/settle', { method: 'POST', body: JSON.stringify({ id: reservation.id, kind, used: usedSeconds, aborted }) }).catch(() => {});
    if (deps.waitUntil) deps.waitUntil(p);
    return p;
  };
  return { ledger, reservation, tier, now, settle, maxSeconds: reservation.seconds };
}

/** Kill-Switch auch für laufende Sitzungen: regelmäßig prüfen; zwei Fehlschläge in Folge beenden (fail-closed). */
function watchKillSwitch(ledger, { timer, clear, isClosed, onKill }) {
  let t = null; let fails = 0;
  const beat = async () => {
    if (isClosed()) return;
    let kill = false;
    try {
      const r = await ledger.fetch('https://budget/status');
      kill = r.ok ? Boolean((await r.json())?.kill) : (++fails >= 2);
      if (r.ok) fails = 0;
    } catch { kill = ++fails >= 2; }
    if (isClosed()) return;
    if (kill) { onKill(); return; }
    t = timer(beat, VOICE_LIMITS.heartbeatSeconds * 1000);
  };
  t = timer(beat, VOICE_LIMITS.heartbeatSeconds * 1000);
  return () => clear(t);
}

/**
 * Sprach-Onboarding: Browser <-> Worker <-> xAI. Der Worker setzt die Sitzung (Prompt, Stimme, Werkzeuge),
 * baut jede Browser-Nachricht nach Allowlist neu auf und beendet die Sitzung spätestens nach 600 s.
 */
export async function voiceRelay(request, env, deps, json, allowed, origin) {
  if (request.method !== 'GET' || (request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json(426, { ok: false, error: 'WEBSOCKET_REQUIRED' });
  if (!allowed.includes(origin)) return json(403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  if (env.VOICE_ENABLED !== 'true') return json(503, { ok: false, error: 'VOICE_DISABLED' });
  if (new URL(request.url).searchParams.get('consent') !== '1') return json(400, { ok: false, error: 'CONSENT_REQUIRED' });
  if (!env.XAI_API_KEY) return json(503, { ok: false, error: 'VOICE_NOT_CONFIGURED' });
  const ceiling = Math.min(VOICE_LIMITS.maxSeconds, Number(env.VOICE_MAX_SECONDS || VOICE_LIMITS.maxSeconds));
  const admitted = await admitVoiceBudget(request, env, deps, json, {
    scope: 'voice', attemptsPerDay: Number(env.VOICE_ATTEMPTS_PER_DAY || 10), sessionsPerDay: Number(env.VOICE_SESSIONS_PER_DAY || 3), ceiling,
  });
  if (admitted.response) return admitted.response;
  const { ledger, tier, now, settle, maxSeconds } = admitted;
  const model = encodeURIComponent(env.XAI_VOICE_MODEL || 'grok-voice-latest');
  let up;
  try {
    const res = await deps.fetchImpl(`https://api.x.ai/v1/realtime?model=${model}`, {
      headers: { 'Upgrade': 'websocket', 'Authorization': `Bearer ${env.XAI_API_KEY}` },
    });
    up = res.webSocket;
  } catch { up = null; }
  if (!up) {
    await releaseQuota(request, env, 'voice'); // fehlgeschlagener Aufbau verbraucht keine Sitzung
    await settle('release'); // kein Provider-Verbrauch → Budget wird freigegeben
    return json(502, { ok: false, error: 'VOICE_UPSTREAM_UNAVAILABLE' });
  }

  const Pair = deps.WebSocketPair || globalThis.WebSocketPair;
  const timer = deps.setTimeout || setTimeout;
  const clear = deps.clearTimeout || clearTimeout;
  const [client, server] = Object.values(new Pair());
  up.accept();
  server.accept();
  up.send(JSON.stringify(buildSessionUpdate(env, { maxSeconds })));
  const startedAt = now();

  let closed = false;
  let clientBytes = 0;
  const notice = (code, extra = {}) => { try { server.send(JSON.stringify({ type: 'vva.notice', code, ...extra })); } catch {} };
  const end = (code, reason) => {
    if (closed) return;
    closed = true;
    clear(warnT); clear(endT); clear(beatT);
    const aborted = !['TIME_LIMIT', 'CLIENT_CLOSED'].includes(reason);
    settle('measured', Math.min(maxSeconds, Math.ceil((now() - startedAt) / 1000)), aborted);
    try { up.close(1000, 'relay closed'); } catch {}
    try { server.close(code, reason); } catch {}
  };
  notice('SESSION_LIMIT', { seconds: maxSeconds, tier });
  const warnAt = Math.max(0, maxSeconds - (VOICE_LIMITS.maxSeconds - VOICE_LIMITS.warnSeconds));
  const warnT = timer(() => notice('ENDING_SOON', { seconds_left: maxSeconds - warnAt }), warnAt * 1000);
  const endT = timer(() => { notice('TIME_LIMIT'); end(1000, 'TIME_LIMIT'); }, maxSeconds * 1000);
  // Kill-Switch auch für laufende Sitzungen: alle 15 s prüfen; zwei Fehlschläge in Folge beenden die
  // Sitzung (fail-closed). Die Reservierung begrenzt die Kosten ohnehin.
  let beatT = null;
  let beatFails = 0;
  const beat = async () => {
    if (closed) return;
    let kill = false;
    try {
      const r = await ledger.fetch('https://budget/status');
      kill = r.ok ? Boolean((await r.json())?.kill) : (++beatFails >= 2);
      if (r.ok) beatFails = 0;
    } catch { kill = ++beatFails >= 2; }
    if (closed) return;
    if (kill) { notice('SERVICE_STOPPED'); end(1001, 'KILL_SWITCH'); return; }
    beatT = timer(beat, VOICE_LIMITS.heartbeatSeconds * 1000);
  };
  beatT = timer(beat, VOICE_LIMITS.heartbeatSeconds * 1000);

  up.addEventListener('message', (e) => { if (!closed && typeof e.data === 'string') { try { server.send(e.data); } catch {} } });
  up.addEventListener('close', () => end(1011, 'UPSTREAM_CLOSED'));
  up.addEventListener('error', () => end(1011, 'UPSTREAM_ERROR'));
  server.addEventListener('message', (e) => {
    if (closed) return;
    clientBytes += frameBytes(e.data);
    if (clientBytes > VOICE_LIMITS.maxClientBytes) { notice('VOLUME_LIMIT'); end(1009, 'VOLUME_LIMIT'); return; }
    const r = filterClientMessage(e.data);
    if (r.forward) { try { up.send(JSON.stringify(r.forward)); } catch {} }
  });
  server.addEventListener('close', () => end(1000, 'CLIENT_CLOSED'));
  server.addEventListener('error', () => end(1011, 'CLIENT_ERROR'));

  return deps.upgradeResponse ? deps.upgradeResponse(client) : new Response(null, { status: 101, webSocket: client });
}

/**
 * Testgespräch: Browser <-> Worker <-> xAI. Das Profil kommt als erste Browser-Nachricht und wird
 * per Allowlist geprüft, bevor überhaupt eine xAI-Verbindung entsteht. Prompt, Stimme und Werkzeuge
 * setzt nur der Worker; Werkzeugaufrufe beantwortet er selbst. Obergrenze 180 s.
 */
export async function testCallRelay(request, env, deps, json, allowed, origin) {
  if (request.method !== 'GET' || (request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return json(426, { ok: false, error: 'WEBSOCKET_REQUIRED' });
  if (!allowed.includes(origin)) return json(403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  if (env.TEST_CALL_ENABLED !== 'true') return json(503, { ok: false, error: 'TEST_CALL_DISABLED' });
  if (new URL(request.url).searchParams.get('consent') !== '1') return json(400, { ok: false, error: 'CONSENT_REQUIRED' });
  if (!env.XAI_API_KEY) return json(503, { ok: false, error: 'VOICE_NOT_CONFIGURED' });
  // Dieselbe Kostenbremse wie /voice (Budget Guard): Anmeldung bzw. Gratiszeit, globales Tages-/Monatsbudget,
  // Reservierung vorab, Kill-Switch. Testminuten zählen auf dasselbe Kontingent des Interessenten.
  const ceiling = Math.min(TEST_LIMITS.maxSeconds, Number(env.TEST_CALL_MAX_SECONDS || TEST_LIMITS.maxSeconds));
  const admitted = await admitVoiceBudget(request, env, deps, json, {
    scope: 'test', attemptsPerDay: Number(env.TEST_CALL_ATTEMPTS_PER_DAY || 10), sessionsPerDay: Number(env.TEST_CALLS_PER_DAY || 3), ceiling,
  });
  if (admitted.response) return admitted.response;
  const { ledger, tier, now, settle, maxSeconds } = admitted;

  const model = encodeURIComponent(env.XAI_VOICE_MODEL || 'grok-voice-latest');
  const Pair = deps.WebSocketPair || globalThis.WebSocketPair;
  const timer = deps.setTimeout || setTimeout;
  const clear = deps.clearTimeout || clearTimeout;
  const [client, server] = Object.values(new Pair());
  server.accept();

  let up = null;
  let phase = 'profile'; // profile → connecting → live → closed
  let clientBytes = 0;
  let toolCalls = 0;
  let startedAt = null; // Provider-Verbrauch beginnt erst mit goLive
  let warnT = null; let endT = null; let stopWatch = null;
  const notice = (code, extra = {}) => { try { server.send(JSON.stringify({ type: 'vva.notice', code, ...extra })); } catch {} };
  // Ohne Provider-Sitzung keine Kosten: Reservierung und Testgespräch-Zähler werden freigegeben.
  const release = () => { settle('release'); return releaseQuota(request, env, 'test'); };
  const end = (code, reason) => {
    if (phase === 'closed') return;
    const wasLive = startedAt !== null;
    phase = 'closed';
    clear(profileT); clear(warnT); clear(endT); if (stopWatch) stopWatch();
    if (wasLive) {
      const aborted = !['TIME_LIMIT', 'CLIENT_CLOSED'].includes(reason);
      settle('measured', Math.min(maxSeconds, Math.ceil((now() - startedAt) / 1000)), aborted);
    }
    try { up?.close(1000, 'relay closed'); } catch {}
    try { server.close(code, reason); } catch {}
  };
  const profileT = timer(async () => {
    if (phase !== 'profile') return;
    notice('PROFILE_TIMEOUT');
    end(1008, 'PROFILE_TIMEOUT');
    await release();
  }, TEST_LIMITS.profileWaitMs);

  const upSend = (obj) => { try { up.send(JSON.stringify(obj)); } catch {} };

  async function goLive(profile) {
    phase = 'connecting';
    clear(profileT);
    try {
      const res = await deps.fetchImpl(`https://api.x.ai/v1/realtime?model=${model}`, {
        headers: { 'Upgrade': 'websocket', 'Authorization': `Bearer ${env.XAI_API_KEY}` },
      });
      up = res.webSocket || null;
    } catch { up = null; }
    if (phase === 'closed') { try { up?.close(1000, 'relay closed'); } catch {} await release(); return; }
    if (!up) {
      await release(); // fehlgeschlagener Aufbau verbraucht weder Testgespräch noch Budget
      notice('UPSTREAM_UNAVAILABLE');
      end(1011, 'UPSTREAM_UNAVAILABLE');
      return;
    }
    up.accept();
    upSend(buildTestSessionUpdate(profile));
    upSend({ type: 'response.create' }); // Assistent beginnt mit der Begrüßung
    phase = 'live';
    startedAt = now();
    notice('READY', { max_seconds: maxSeconds, tier });
    const warnAt = Math.max(0, maxSeconds - (TEST_LIMITS.maxSeconds - TEST_LIMITS.warnSeconds));
    warnT = timer(() => notice('ENDING_SOON', { seconds_left: maxSeconds - warnAt }), warnAt * 1000);
    endT = timer(() => { notice('TIME_LIMIT'); end(1000, 'TIME_LIMIT'); }, maxSeconds * 1000);
    stopWatch = watchKillSwitch(ledger, { timer, clear, isClosed: () => phase === 'closed', onKill: () => { notice('SERVICE_STOPPED'); end(1001, 'KILL_SWITCH'); } });
    up.addEventListener('message', (e) => {
      if (phase !== 'live' || typeof e.data !== 'string') return;
      try { server.send(e.data); } catch {}
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m?.type === 'response.function_call_arguments.done' && typeof m.call_id === 'string' && /^[\w.-]{1,128}$/.test(m.call_id)) {
        toolCalls += 1;
        if (toolCalls > TEST_LIMITS.maxToolCalls) { notice('TOOL_LIMIT'); end(1000, 'TOOL_LIMIT'); return; }
        upSend({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: m.call_id, output: JSON.stringify(simulateToolCall(m.name)) } });
        upSend({ type: 'response.create' });
      }
    });
    up.addEventListener('close', () => end(1011, 'UPSTREAM_CLOSED'));
    up.addEventListener('error', () => end(1011, 'UPSTREAM_ERROR'));
  }

  server.addEventListener('message', (e) => {
    if (phase === 'closed') return;
    clientBytes += frameBytes(e.data);
    if (clientBytes > VOICE_LIMITS.maxClientBytes) {
      const before = phase;
      notice('VOLUME_LIMIT'); end(1009, 'VOLUME_LIMIT');
      if (before === 'profile') release();
      return;
    }
    if (phase === 'profile') {
      const p = parseProfileMessage(e.data);
      if (!p.ok) {
        notice('PROFILE_REJECTED', { error: p.error });
        end(1008, 'PROFILE_REJECTED');
        release();
        return;
      }
      goLive(p.profile);
      return;
    }
    if (phase !== 'live') return; // während des Aufbaus wird nichts weitergeleitet
    const r = filterTestClientMessage(e.data);
    if (r.forward) upSend(r.forward);
  });
  server.addEventListener('close', () => { const before = phase; end(1000, 'CLIENT_CLOSED'); if (before === 'profile') release(); });
  server.addEventListener('error', () => { const before = phase; end(1011, 'CLIENT_ERROR'); if (before === 'profile') release(); });

  return deps.upgradeResponse ? deps.upgradeResponse(client) : new Response(null, { status: 101, webSocket: client });
}

/** Admin-Zugriff (Entwickler-Dashboard, Owner): nur mit VOICE_ADMIN_TOKEN, ohne CORS. */
function adminCheck(request, env, json) {
  if (!env.VOICE_ADMIN_TOKEN) return json(404, { ok: false, error: 'NOT_FOUND' });
  const auth = request.headers.get('Authorization') || '';
  if (!safeEqual(auth, `Bearer ${env.VOICE_ADMIN_TOKEN}`)) return json(401, { ok: false, error: 'UNAUTHORIZED' });
  if (!env.VOICE_BUDGET) return json(503, { ok: false, error: 'BUDGET_UNAVAILABLE' });
  return null;
}

/** Akquisitionskosten Tag/Monat für das Entwickler-Dashboard. Alle Euro-Werte sind Schätzungen. */
async function budgetReport(request, env, deps, json) {
  const denied = adminCheck(request, env, json);
  if (denied) return denied;
  if (request.method !== 'GET') return json(405, { ok: false, error: 'GET_ONLY' });
  const cfg = budgetConfig(env);
  const { day, month } = periodKeys((deps.now || Date.now)());
  let data;
  try {
    const r = await env.VOICE_BUDGET.get(env.VOICE_BUDGET.idFromName('global')).fetch(`https://budget/report?day=${day}&month=${month}`);
    if (!r.ok) throw new Error('report');
    data = await r.json();
  } catch { return json(503, { ok: false, error: 'BUDGET_UNAVAILABLE' }); }
  const eur = (sec) => (cfg.error ? null : Math.round(sec * cfg.eurPerSecond * 100) / 100);
  const view = (stats, date, limitEur) => {
    const s = { ...emptyStats(), ...(stats || {}) };
    const reserved = eur(s.open_seconds);
    const billed = eur(s.billed_seconds);
    return {
      date,
      sessions: s.sessions, anonymous: s.anonymous, verified: s.verified, aborted: s.aborted, refused: s.refused, released: s.released,
      voice_minutes: Math.round(s.used_seconds / 6) / 10,
      billed_minutes: s.billed_seconds / 60,
      estimated_cost_eur: billed,                              // Schätzung aus gemessener Dauer × Listenpreis
      reserved_cost_eur: reserved,                             // laufende Reservierungen
      unreconciled_cost_eur: eur(s.estimated_seconds),         // unklar, zum Höchstbetrag angerechnet
      cost_per_session_eur: s.sessions ? Math.round((billed / s.sessions) * 100) / 100 : null,
      provider_billed_eur: null,                               // Abgleich mit der xAI-Rechnung offen
      budget_eur: limitEur ?? null,
      remaining_eur: cfg.error ? null : Math.max(0, Math.round((limitEur - billed - reserved) * 100) / 100),
      warn_level: s.warn_level,
    };
  };
  return json(200, {
    ok: true,
    category: 'acquisition', // getrennt von Kundenminuten und Mandanten; keine Abrechnung an Kunden
    configured: !cfg.error,
    voice_enabled: env.VOICE_ENABLED === 'true',
    kill_switch: data.kill,
    day: view(data.day, day, cfg.dayEur),
    month: view(data.month, month, cfg.monthEur),
    open_reservations_eur: eur(data.open_reservations_seconds),
    unreconciled: data.unreconciled,
    cost_basis: cfg.error ? null : {
      usd_per_minute: cfg.usdPerMinute, usd_per_eur: cfg.usdPerEur,
      note: 'Schätzung: gemessene Dauer, angefangene Minute zählt voll; nur Sprach-KI (xAI), ohne Texteingaben, Hosting und Steuern.',
    },
    free_seconds: cfg.error ? null : cfg.anonSeconds,
    verified_seconds: cfg.error ? null : cfg.verifiedSeconds,
    not_tracked: ['Conversion zum Kauf', 'Kosten je gewonnenem Kunden'], // braucht Verknüpfung mit Checkout (offen)
  });
}

/** Manueller Kill-Switch für den Owner: POST {"active":true|false}. Laufende Sitzungen enden binnen 15 s. */
async function budgetKill(request, env, deps, json) {
  const denied = adminCheck(request, env, json);
  if (denied) return denied;
  if (request.method !== 'POST') return json(405, { ok: false, error: 'POST_ONLY' });
  const raw = await readCapped(request, 256);
  let body;
  try { body = JSON.parse(raw || ''); } catch { return json(400, { ok: false, error: 'INVALID_JSON' }); }
  if (typeof body?.active !== 'boolean') return json(400, { ok: false, error: 'ACTIVE_REQUIRED' });
  try {
    const r = await env.VOICE_BUDGET.get(env.VOICE_BUDGET.idFromName('global')).fetch('https://budget/kill', {
      method: 'POST', body: JSON.stringify({ active: body.active, now: (deps.now || Date.now)() }),
    });
    if (!r.ok) throw new Error('kill');
  } catch { return json(503, { ok: false, error: 'BUDGET_UNAVAILABLE' }); }
  return json(200, { ok: true, kill_switch: body.active });
}

/** Tageszähler je IP. Durable Objects verarbeiten Anfragen einer Instanz nacheinander. */
export class ImportQuota {
  constructor(state) { this.state = state; }
  async fetch(request) {
    if (new URL(request.url).pathname === '/release') {
      const n = (await this.state.storage.get('count')) || 0;
      if (n > 0) await this.state.storage.put('count', n - 1);
      return new Response('ok', { status: 200 });
    }
    const { max } = await request.json().catch(() => ({}));
    const limit = Number.isFinite(max) && max > 0 ? max : 10;
    const count = (await this.state.storage.get('count')) || 0;
    if (count >= limit) return new Response('limit', { status: 429 });
    await this.state.storage.put('count', count + 1);
    if (!(await this.state.storage.getAlarm())) await this.state.storage.setAlarm(Date.now() + 26 * 60 * 60 * 1000);
    return new Response('ok', { status: 200 });
  }
  async alarm() { await this.state.storage.deleteAll(); }
}

/** Laufzeit eines ausgestellten Sprach-Tokens (Sekunden). */
export const VOICE_TOKEN_TTL_SECONDS = 900;

/**
 * Token-Aussteller für die verifizierte Anmeldung. Prüft das Supabase-Zugangstoken serverseitig über
 * `GET {SUPABASE_URL}/auth/v1/user` und stellt ein HMAC-signiertes Sprach-Token aus (sub = Supabase-Nutzer-ID,
 * 15 Minuten). Es wird nichts gespeichert; im Budget-Ledger landet nur ein HMAC-Pseudonym der ID.
 * Erlaubte Aufrufer-Origins: ALLOWED_ORIGINS plus VOICE_TOKEN_ORIGINS (z. B. das Kunden-Dashboard).
 */
export async function voiceToken(request, env, deps, origin) {
  const origins = [env.ALLOWED_ORIGINS, env.VOICE_TOKEN_ORIGINS].join(',').split(',').map((x) => x.trim()).filter(Boolean);
  const ok = origins.includes(origin);
  const cors = ok
    ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization', 'Access-Control-Max-Age': '600' }
    : {};
  const out = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors } });
  if (request.method === 'OPTIONS') return new Response(null, { status: ok ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return out(405, { ok: false, error: 'POST_ONLY' });
  if (!ok) return out(403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  if (env.VOICE_ENABLED !== 'true') return out(503, { ok: false, error: 'VOICE_DISABLED' });
  const base = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  if (!env.VOICE_VERIFY_SECRET || !env.SUPABASE_PUBLISHABLE_KEY || !/^https:\/\/[a-z0-9.-]+$/i.test(base)) {
    return out(503, { ok: false, error: 'TOKEN_ISSUER_NOT_CONFIGURED' });
  }
  const m = /^Bearer\s+([A-Za-z0-9._-]{20,4096})$/.exec(request.headers.get('Authorization') || '');
  if (!m) return out(401, { ok: false, error: 'LOGIN_REQUIRED' });
  const limited = await rateLimit(request, env, 'voice-token', Number(env.VOICE_TOKENS_PER_DAY || 20), true);
  if (limited) return out(limited.status, { ok: false, error: limited.error });
  let res;
  try {
    res = await deps.fetchImpl(`${base}/auth/v1/user`, {
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${m[1]}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return out(503, { ok: false, error: 'AUTH_UNAVAILABLE' });
  }
  if (res.status === 401 || res.status === 403) return out(401, { ok: false, error: 'LOGIN_INVALID' });
  if (!res.ok) return out(503, { ok: false, error: 'AUTH_UNAVAILABLE' });
  const user = await res.json().catch(() => null);
  if (typeof user?.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(user.id)) return out(503, { ok: false, error: 'AUTH_UNAVAILABLE' });
  // Verifiziert heißt: bestätigte E-Mail oder Telefonnummer, kein anonymes Supabase-Konto.
  if (user.is_anonymous === true || !(user.email_confirmed_at || user.phone_confirmed_at)) return out(403, { ok: false, error: 'LOGIN_NOT_VERIFIED' });
  const now = Math.floor((deps.now || Date.now)() / 1000);
  const token = await signVoiceToken(env.VOICE_VERIFY_SECRET, { sub: `sb:${user.id}`, exp: now + VOICE_TOKEN_TTL_SECONDS });
  return out(200, { ok: true, token, expires_in: VOICE_TOKEN_TTL_SECONDS });
}
