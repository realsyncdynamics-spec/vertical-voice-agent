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
//   Relay zu xAI Grok Voice; Konfiguration nur serverseitig; harte Obergrenze 600 s.
//
// GET /voice/test?consent=1  (WebSocket, Stufe 3 Testgespräch mit dem eigenen Assistenten, Entwurf)
//   TEST_CALL_ENABLED !== "true" → 503 · Origin nicht erlaubt → 403 · ohne consent=1 → 400
//   ohne XAI_API_KEY → 503 · > TEST_CALLS_PER_DAY pro IP → 429
//   Erste Browser-Nachricht = Profil (Allowlist); erst danach baut der Worker die xAI-Sitzung auf.
//   Werkzeugaufrufe beantwortet der Worker selbst ("Testgespräch, nichts gespeichert"); max. 180 s.
// Es wird nichts gespeichert und kein Seiteninhalt geloggt.

import {
  LIMITS, validateDomain, allowedTarget, pickSubpages, htmlToText, parseJsonLd,
  buildMessages, DRAFT_SCHEMA, mergeDrafts, warningsFor,
} from './core.js';
import { VOICE_LIMITS, buildSessionUpdate, filterClientMessage, frameBytes } from './voice.js';
import {
  TEST_LIMITS, parseProfileMessage, buildTestSessionUpdate, simulateToolCall, filterTestClientMessage,
} from './testcall.js';

const UA = 'SYNC-Voice-Onboarding/1.0 (+https://voice.realsyncdynamicsai.de)';
const MAX_BODY_BYTES = 2048;
const LD_FIELDS = ['business_name', 'phone', 'email', 'address', 'opening_hours', 'opening_hours_note'];

export default {
  async fetch(request, env, ctx) {
    return handle(request, env, { fetchImpl: fetch });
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
  if (env.XAI_API_KEY && bounded.length) {
    ai = await extractWithAi(fetchImpl, env, v.host, bounded).catch(() => null);
    aiUsed = Boolean(ai);
  }
  const draft = mergeDrafts(ld, ai);
  const warnings = warningsFor(draft, { aiUsed });
  if (env.XAI_API_KEY && !aiUsed) warnings.push('KI_FEHLER: KI-Auswertung fehlgeschlagen, nur strukturierte Daten verwendet.');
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

async function rateLimit(request, env, scope = 'import', max = Number(env.RATE_LIMIT_PER_DAY || 10)) {
  if (!env.IMPORT_QUOTA) return env.REQUIRE_RATE_LIMIT === 'true' ? { status: 503, error: 'RATE_LIMIT_UNAVAILABLE' } : null;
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

/** Gibt eine Reservierung zurück (z. B. wenn der Verbindungsaufbau zu xAI scheitert). */
async function releaseQuota(request, env, scope) {
  if (!env.IMPORT_QUOTA) return;
  try {
    await env.IMPORT_QUOTA.get(env.IMPORT_QUOTA.idFromName(quotaKey(request, scope))).fetch('https://quota/release', { method: 'POST', body: '{}' });
  } catch {}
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
  // Zwei Zähler: Verbindungsversuche (gedrosselt, werden nie zurückgegeben) und Sitzungen (nur erfolgreiche zählen).
  const attempts = await rateLimit(request, env, 'voice-attempt', Number(env.VOICE_ATTEMPTS_PER_DAY || 10));
  if (attempts) return json(attempts.status, { ok: false, error: attempts.error });
  const limited = await rateLimit(request, env, 'voice', Number(env.VOICE_SESSIONS_PER_DAY || 3));
  if (limited) return json(limited.status, { ok: false, error: limited.error });

  const maxSeconds = Math.min(VOICE_LIMITS.maxSeconds, Number(env.VOICE_MAX_SECONDS || VOICE_LIMITS.maxSeconds));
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
    return json(502, { ok: false, error: 'VOICE_UPSTREAM_UNAVAILABLE' });
  }

  const Pair = deps.WebSocketPair || globalThis.WebSocketPair;
  const timer = deps.setTimeout || setTimeout;
  const clear = deps.clearTimeout || clearTimeout;
  const [client, server] = Object.values(new Pair());
  up.accept();
  server.accept();
  up.send(JSON.stringify(buildSessionUpdate(env)));

  let closed = false;
  let clientBytes = 0;
  const notice = (code, extra = {}) => { try { server.send(JSON.stringify({ type: 'vva.notice', code, ...extra })); } catch {} };
  const end = (code, reason) => {
    if (closed) return;
    closed = true;
    clear(warnT); clear(endT);
    try { up.close(1000, 'relay closed'); } catch {}
    try { server.close(code, reason); } catch {}
  };
  const warnT = timer(() => notice('ENDING_SOON', { seconds_left: Math.max(0, maxSeconds - VOICE_LIMITS.warnSeconds) }), Math.min(VOICE_LIMITS.warnSeconds, maxSeconds) * 1000);
  const endT = timer(() => { notice('TIME_LIMIT'); end(1000, 'TIME_LIMIT'); }, maxSeconds * 1000);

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
  const attempts = await rateLimit(request, env, 'test-attempt', Number(env.TEST_CALL_ATTEMPTS_PER_DAY || 10));
  if (attempts) return json(attempts.status, { ok: false, error: attempts.error });
  const limited = await rateLimit(request, env, 'test', Number(env.TEST_CALLS_PER_DAY || 3));
  if (limited) return json(limited.status, { ok: false, error: limited.error });

  const maxSeconds = Math.min(TEST_LIMITS.maxSeconds, Number(env.TEST_CALL_MAX_SECONDS || TEST_LIMITS.maxSeconds));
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
  let warnT = null; let endT = null;
  const notice = (code, extra = {}) => { try { server.send(JSON.stringify({ type: 'vva.notice', code, ...extra })); } catch {} };
  const end = (code, reason) => {
    if (phase === 'closed') return;
    phase = 'closed';
    clear(profileT); clear(warnT); clear(endT);
    try { up?.close(1000, 'relay closed'); } catch {}
    try { server.close(code, reason); } catch {}
  };
  const profileT = timer(async () => {
    if (phase !== 'profile') return;
    notice('PROFILE_TIMEOUT');
    end(1008, 'PROFILE_TIMEOUT');
    await releaseQuota(request, env, 'test');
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
    if (phase === 'closed') { try { up?.close(1000, 'relay closed'); } catch {} return; }
    if (!up) {
      await releaseQuota(request, env, 'test'); // fehlgeschlagener Aufbau verbraucht kein Testgespräch
      notice('UPSTREAM_UNAVAILABLE');
      end(1011, 'UPSTREAM_UNAVAILABLE');
      return;
    }
    up.accept();
    upSend(buildTestSessionUpdate(profile));
    upSend({ type: 'response.create' }); // Assistent beginnt mit der Begrüßung
    phase = 'live';
    notice('READY', { max_seconds: maxSeconds });
    warnT = timer(() => notice('ENDING_SOON', { seconds_left: Math.max(0, maxSeconds - TEST_LIMITS.warnSeconds) }), Math.min(TEST_LIMITS.warnSeconds, maxSeconds) * 1000);
    endT = timer(() => { notice('TIME_LIMIT'); end(1000, 'TIME_LIMIT'); }, maxSeconds * 1000);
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
    if (clientBytes > VOICE_LIMITS.maxClientBytes) { notice('VOLUME_LIMIT'); end(1009, 'VOLUME_LIMIT'); return; }
    if (phase === 'profile') {
      const p = parseProfileMessage(e.data);
      if (!p.ok) {
        notice('PROFILE_REJECTED', { error: p.error });
        end(1008, 'PROFILE_REJECTED');
        releaseQuota(request, env, 'test');
        return;
      }
      goLive(p.profile);
      return;
    }
    if (phase !== 'live') return; // während des Aufbaus wird nichts weitergeleitet
    const r = filterTestClientMessage(e.data);
    if (r.forward) upSend(r.forward);
  });
  server.addEventListener('close', () => end(1000, 'CLIENT_CLOSED'));
  server.addEventListener('error', () => end(1011, 'CLIENT_ERROR'));

  return deps.upgradeResponse ? deps.upgradeResponse(client) : new Response(null, { status: 101, webSocket: client });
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
