// vva-onboarding-import – Domain-Import für das VVA-Onboarding (Stufe 1).
//
// POST /import  { "domain": "pizzeria-beispiel.de", "consent": true }
//   → { ok, domain, draft, sources, warnings }
//
// Fail-closed:
//   IMPORT_ENABLED !== "true"                      → 503 IMPORT_DISABLED
//   Origin nicht in ALLOWED_ORIGINS                → 403
//   REQUIRE_RATE_LIMIT === "true" ohne RATE_KV     → 503 RATE_LIMIT_UNAVAILABLE
// Ohne XAI_API_KEY wird nur schema.org (JSON-LD) ausgewertet (Warnung im Ergebnis).
// Es wird nichts gespeichert und kein Seiteninhalt geloggt.

import {
  LIMITS, validateDomain, allowedTarget, pickSubpages, htmlToText, parseJsonLd,
  buildMessages, DRAFT_SCHEMA, mergeDrafts, warningsFor,
} from './core.js';

const UA = 'SYNC-Voice-Onboarding/1.0 (+https://voice.realsyncdynamicsai.de)';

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
  if (url.pathname !== '/import') return json(404, { ok: false, error: 'NOT_FOUND' });
  if (request.method === 'OPTIONS') return new Response(null, { status: allowed.includes(origin) ? 204 : 403, headers: cors });
  if (request.method !== 'POST') return json(405, { ok: false, error: 'POST_ONLY' });
  if (!allowed.includes(origin)) return json(403, { ok: false, error: 'ORIGIN_NOT_ALLOWED' });
  if (env.IMPORT_ENABLED !== 'true') return json(503, { ok: false, error: 'IMPORT_DISABLED' });

  const raw = await request.text();
  if (raw.length > 2048) return json(413, { ok: false, error: 'BODY_TOO_LARGE' });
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
  try {
    const home = await fetchPage(fetchImpl, v.host, `https://${v.host}/`);
    if (!home) return json(422, { ok: false, error: 'SITE_UNREACHABLE' });
    pages.push({ url: home.url, text: htmlToText(home.html) });
    sources.push(home.url);
    ld = parseJsonLd(home.html);
    for (const sub of pickSubpages(home.html, home.url, v.host)) {
      if (pages.length >= LIMITS.maxPages) break;
      const p = await fetchPage(fetchImpl, v.host, sub);
      if (!p) continue;
      pages.push({ url: p.url, text: htmlToText(p.html) });
      sources.push(p.url);
      if (!ld.business_name && !ld.opening_hours) ld = { ...parseJsonLd(p.html), ...ld };
    }
  } catch {
    return json(422, { ok: false, error: 'SITE_UNREACHABLE' });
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
  if (!res.body) return (await res.text()).slice(0, maxBytes);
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

async function rateLimit(request, env) {
  const max = Number(env.RATE_LIMIT_PER_DAY || 10);
  if (!env.RATE_KV) return env.REQUIRE_RATE_LIMIT === 'true' ? { status: 503, error: 'RATE_LIMIT_UNAVAILABLE' } : null;
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = `import:${new Date().toISOString().slice(0, 10)}:${ip}`;
  const count = Number((await env.RATE_KV.get(key)) || 0);
  if (count >= max) return { status: 429, error: 'RATE_LIMITED' };
  await env.RATE_KV.put(key, String(count + 1), { expirationTtl: 60 * 60 * 26 });
  return null;
}
