// AP-VOICE-BUDGET-01 – Kostenschutz für das Sprach-Onboarding (Akquisitionskosten).
//
// Regeln (Owner-Vorgabe 13.12.2026; Beträge ohne Owner-Freigabe stehen NICHT in wrangler.toml):
// - Ohne Anmeldung: standardmäßig KEINE Sprachzeit (Owner 13.12., 13:49 UTC: keine kostenlosen Minuten,
//   außer der Anbieter stellt sie kostenlos bereit). Per VOICE_FREE_SECONDS einstellbar, höchstens 180 s
//   INSGESAMT je Interessent (nicht je Tag): das Kontingent beginnt nicht täglich neu, sondern erst nach
//   Ablauf der Aufbewahrungsfrist VOICE_FREE_WINDOW_DAYS (Standard 30, höchstens 90 Tage). Interessent =
//   IP-Adresse, pseudonymisiert per HMAC-SHA-256 mit VOICE_SUBJECT_SECRET (ohne Secret keine Gratiszeit).
//   Grenze: Eine IP-Adresse ist keine Person. „Einmal je Person“ gilt nur mit Anmeldung.
// - Mehr Sprachzeit nur mit verifizierter Anmeldung (signiertes, kurzlebiges Token) und bestandener
//   Budgetprüfung, höchstens 600 s je Interessent und Tag.
// - Globales Tages- UND Monatsbudget in Euro über alle Besucher. Fehlt eines davon oder die
//   Zählerbindung, startet keine Sitzung (fail-closed).
// - Vor jedem Provider-Aufruf wird die volle Sitzungsdauer atomar reserviert. Abrechnung nach dem
//   Ende mit der gemessenen Dauer (angefangene Minute zählt voll), ungenutzte Reservierung wird frei.
//   Gleiche Abrechnungsregeln wie realsyncdynamics.ai `supabase/functions/_shared/bot-budget.ts`:
//   measured · estimated (unklar → Höchstbetrag, zur Abstimmung vorgemerkt) · release (nachweislich
//   kein Provider-Verbrauch).
// - Warnstufen 70 % und 90 %, Sperre bei 100 %, manueller Kill-Switch für den Owner.
// - Eigener Akquisitions-Ledger, getrennt von Kundenminuten und Mandanten. Kosten sind SCHÄTZUNGEN
//   (gemessene Dauer × Listenpreis); der Abgleich mit der Provider-Rechnung ist offen.

export const BUDGET_LIMITS = {
  anonSeconds: 180,       // Obergrenze ohne Anmeldung; Standard ist 0 (siehe budgetConfig)
  verifiedSeconds: 600,   // harte Obergrenze je verifiziertem Interessent und Tag
  minGrantSeconds: 30,    // kürzere Restzeiten werden nicht mehr gestartet
  staleGraceSeconds: 300, // Reservierung ohne Abschluss gilt danach als unklar (Höchstbetrag, Abstimmung)
  tokenMaxTtlSeconds: 3600,
  freeWindowDays: 30,     // Standard-Aufbewahrung des Gratiszeit-Zählers je Interessent
  maxFreeWindowDays: 90,
  warnLevels: [70, 90, 100],
};

const enc = new TextEncoder();

function posNum(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Sekunden auf ganze Minuten aufrunden (vorsichtige Annahme zum Abrechnungstakt). */
export const billable = (sec) => Math.ceil(Math.max(0, sec) / 60) * 60;

/**
 * Budget-Konfiguration. Ohne Tages- oder Monatsbudget → { error } (fail-closed).
 * Preise: VOICE_COST_USD_PER_MINUTE (Standard 0,08 $ laut docs.x.ai, Stand 08.12.2026),
 * VOICE_USD_PER_EUR (Standard 1,0855 wie in der Kostenkalkulation 13.12.2026).
 */
export function budgetConfig(env = {}) {
  const dayEur = posNum(env.VOICE_BUDGET_EUR_PER_DAY);
  const monthEur = posNum(env.VOICE_BUDGET_EUR_PER_MONTH);
  if (!dayEur || !monthEur) return { error: 'VOICE_BUDGET_NOT_CONFIGURED' };
  const usdPerMinute = posNum(env.VOICE_COST_USD_PER_MINUTE) || 0.08;
  const usdPerEur = posNum(env.VOICE_USD_PER_EUR) || 1.0855;
  const eurPerSecond = usdPerMinute / usdPerEur / 60;
  return {
    dayEur, monthEur, usdPerMinute, usdPerEur, eurPerSecond,
    daySeconds: Math.floor(dayEur / eurPerSecond),
    monthSeconds: Math.floor(monthEur / eurPerSecond),
    anonSeconds: Math.min(BUDGET_LIMITS.anonSeconds, Math.floor(posNum(env.VOICE_FREE_SECONDS) || 0)), // Standard 0
    freeWindowDays: Math.min(BUDGET_LIMITS.maxFreeWindowDays, Math.floor(posNum(env.VOICE_FREE_WINDOW_DAYS) || BUDGET_LIMITS.freeWindowDays)),
    verifiedSeconds: Math.min(BUDGET_LIMITS.verifiedSeconds, Math.floor(posNum(env.VOICE_VERIFIED_SECONDS_PER_DAY) || BUDGET_LIMITS.verifiedSeconds)),
  };
}

export function periodKeys(nowMs) {
  const iso = new Date(nowMs).toISOString(); // UTC
  return { day: iso.slice(0, 10), month: iso.slice(0, 7) };
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Pseudonymisierter Schlüssel je Interessent (IP-Adresse oder Anmelde-ID wird nicht gespeichert).
 * HMAC mit Secret statt einfachem Hash: Der IPv4-Raum ließe sich sonst in Minuten zurückrechnen.
 */
export async function subjectKey(secret, kind, id) {
  if (!secret) throw new Error('SUBJECT_SECRET_MISSING');
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`vva-voice|${kind}|${id}`));
  return `${kind}:${hex(sig).slice(0, 32)}`;
}

function b64urlEncode(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch { return null; }
}
const hmacKey = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);

/** Erstellt ein Anmelde-Token { sub, scope:'voice', exp } (für den künftigen Anmeldedienst und Tests). */
export async function signVoiceToken(secret, { sub, exp }) {
  const payload = enc.encode(JSON.stringify({ sub, scope: 'voice', exp }));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), payload);
  return `${b64urlEncode(payload)}.${b64urlEncode(new Uint8Array(sig))}`;
}

/** Prüft ein Anmelde-Token → { sub } oder { error }. */
export async function verifyVoiceToken(secret, token, nowMs) {
  if (!secret) return { error: 'VERIFY_NOT_CONFIGURED' };
  if (typeof token !== 'string' || token.length > 1024) return { error: 'TOKEN_INVALID' };
  const [p, s, extra] = token.split('.');
  if (extra !== undefined) return { error: 'TOKEN_INVALID' };
  const payload = b64urlDecode(p);
  const sig = b64urlDecode(s);
  if (!payload || !sig) return { error: 'TOKEN_INVALID' };
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), sig, payload).catch(() => false);
  if (!ok) return { error: 'TOKEN_INVALID' };
  let c;
  try { c = JSON.parse(new TextDecoder().decode(payload)); } catch { return { error: 'TOKEN_INVALID' }; }
  const nowS = Math.floor(nowMs / 1000);
  if (c?.scope !== 'voice' || typeof c.sub !== 'string' || !c.sub || c.sub.length > 200) return { error: 'TOKEN_INVALID' };
  if (!Number.isFinite(c.exp) || c.exp <= nowS || c.exp > nowS + BUDGET_LIMITS.tokenMaxTtlSeconds) return { error: 'TOKEN_EXPIRED' };
  return { sub: c.sub };
}

/** Vergleich in konstanter Zeit (Admin-Token). */
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

export const emptyStats = () => ({
  sessions: 0, anonymous: 0, verified: 0, aborted: 0, refused: 0, released: 0,
  used_seconds: 0,        // gemessene Sprechdauer
  billed_seconds: 0,      // angerechnet (gerundet auf Minuten, inkl. unklarer Buchungen)
  open_seconds: 0,        // laufende Reservierungen
  estimated_seconds: 0,   // davon unklar, zum Höchstbetrag angerechnet (Abstimmung offen)
  warn_level: 0,          // höchste erreichte Warnstufe (70/90/100)
});

function level(consumed, limit) {
  const pct = limit > 0 ? (consumed / limit) * 100 : 100;
  return BUDGET_LIMITS.warnLevels.filter((l) => pct >= l).pop() || 0;
}

/**
 * Akquisitions-Ledger. EINE Instanz ("global"); Durable Objects verarbeiten Anfragen einer Instanz
 * nacheinander, Prüfen und Reservieren sind damit atomar.
 * Schlüssel: d:<Tag> m:<Monat> s:<Tag>:<Interessent> r:<id> (offen) x:<id> (abgeschlossen)
 * u:<id> (unklar, Abstimmung) kill (Kill-Switch).
 */
export class VoiceBudget {
  constructor(state) { this.state = state; this.log = (m) => console.warn(m); }

  async fetch(request) {
    const url = new URL(request.url);
    const body = request.method === 'POST' ? await request.json().catch(() => null) : null;
    switch (url.pathname) {
      case '/reserve': return body ? this.reserve(body) : bad();
      case '/settle': return body ? this.settle(body) : bad();
      case '/status': return Response.json({ kill: Boolean((await this.state.storage.get('kill'))?.active) });
      case '/kill': return body ? this.setKill(body) : bad();
      case '/report': return Response.json(await this.report(url.searchParams.get('day'), url.searchParams.get('month')));
      default: return bad();
    }
  }

  async stats(key) { return { ...emptyStats(), ...((await this.state.storage.get(key)) || {}) }; }

  /** Warnstufen nachführen; Übergänge einmalig protokollieren (ohne personenbezogene Daten). */
  warn(stats, limit, label) {
    const lv = level(stats.billed_seconds + stats.open_seconds, limit);
    if (lv > stats.warn_level) {
      stats.warn_level = lv;
      this.log(`[vva-voice-budget] ${label}: ${lv} % des Budgets erreicht${lv >= 100 ? ' – Sprach-Onboarding gesperrt' : ''}`);
    }
  }

  /**
   * scope 'total': Zähler über alle Tage (Gratiszeit, `t:<subject>`, läuft nach windowDays ab).
   * scope 'day': Zähler je Tag (verifizierte Anmeldung, `s:<day>:<subject>`).
   */
  async reserve({ subject, tier, subjectLimit, sessionMax, daySeconds, monthSeconds, now, scope = 'day', windowDays = BUDGET_LIMITS.freeWindowDays }) {
    const s = this.state.storage;
    const { day, month } = periodKeys(now);
    if (typeof subject !== 'string' || !/^(ip|verified):[0-9a-f]{32}$/.test(subject)) return Response.json({ ok: false, reason: 'BAD_SUBJECT' }, { status: 400 });
    const dKey = `d:${day}`, mKey = `m:${month}`;
    const sKey = scope === 'total' ? `t:${subject}` : `s:${day}:${subject}`;
    const d = await this.stats(dKey);
    const m = await this.stats(mKey);
    if ((await s.get('kill'))?.active) {
      d.refused++; m.refused++;
      await s.put({ [dKey]: d, [mKey]: m });
      return Response.json({ ok: false, reason: 'KILL_SWITCH' }, { status: 503 });
    }
    const prev = await s.get(sKey);
    const subj = scope === 'total'
      ? (prev && prev.exp > now ? prev : { used: 0, exp: now + Math.min(windowDays, BUDGET_LIMITS.maxFreeWindowDays) * 86_400_000 })
      : null;
    const subjUsed = scope === 'total' ? subj.used : (prev || 0);
    const left = {
      subject: subjectLimit - subjUsed,
      day: daySeconds - d.billed_seconds - d.open_seconds,
      month: monthSeconds - m.billed_seconds - m.open_seconds,
    };
    // Budget wird in ganzen Minuten reserviert; die Sitzung darf nur so lange laufen, wie hineinpasst.
    const budgetRoom = Math.floor(Math.min(left.day, left.month) / 60) * 60;
    const grant = Math.min(sessionMax, left.subject, budgetRoom);
    if (grant < BUDGET_LIMITS.minGrantSeconds) {
      const monthRoom = Math.floor(left.month / 60) * 60;
      const reason = budgetRoom >= BUDGET_LIMITS.minGrantSeconds ? 'FREE_MINUTES_USED'
        : monthRoom < BUDGET_LIMITS.minGrantSeconds ? 'MONTH_BUDGET_EXHAUSTED' : 'DAY_BUDGET_EXHAUSTED';
      d.refused++; m.refused++;
      if (reason !== 'FREE_MINUTES_USED') {
        // Restbudget reicht für keine Sitzung mehr: als 100 % (Sperre) melden.
        if (reason === 'DAY_BUDGET_EXHAUSTED') this.warn(d, d.billed_seconds + d.open_seconds, `Tagesbudget ${day}`);
        else this.warn(m, m.billed_seconds + m.open_seconds, `Monatsbudget ${month}`);
      }
      await s.put({ [dKey]: d, [mKey]: m });
      return Response.json({ ok: false, reason }, { status: reason === 'FREE_MINUTES_USED' ? 429 : 503 });
    }
    const id = crypto.randomUUID();
    const hold = billable(grant);
    d.open_seconds += hold; m.open_seconds += hold;
    this.warn(d, daySeconds, `Tagesbudget ${day}`);
    this.warn(m, monthSeconds, `Monatsbudget ${month}`);
    await s.put({
      [`r:${id}`]: { subject, tier, day, month, granted: grant, hold, at: now, daySeconds, monthSeconds, sKey },
      [dKey]: d, [mKey]: m, [sKey]: scope === 'total' ? { used: subjUsed + grant, exp: subj.exp } : subjUsed + grant,
    });
    if (!(await s.getAlarm())) await s.setAlarm(now + 15 * 60 * 1000);
    return Response.json({ ok: true, id, seconds: grant });
  }

  /**
   * Abschluss einer Reservierung. kind: measured (gemessene Dauer) · release (kein Provider-Verbrauch)
   * · unknown (Höchstbetrag, Abstimmung). Idempotent: ein zweiter Abschluss bucht nichts.
   */
  async settle({ id, kind = 'measured', used = 0, aborted = false }) {
    const s = this.state.storage;
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return Response.json({ ok: false, reason: 'BAD_ID' }, { status: 400 });
    const done = await s.get(`x:${id}`);
    if (done) return Response.json({ ok: true, duplicate: true, ...done });
    const r = await s.get(`r:${id}`);
    if (!r) return Response.json({ ok: false, reason: 'UNKNOWN_RESERVATION' }, { status: 404 });
    const result = await this.book(r, kind, used, aborted);
    await s.put(`x:${id}`, { day: r.day, ...result });
    await s.delete(`r:${id}`);
    if (kind === 'unknown') await s.put(`u:${id}`, { day: r.day, month: r.month, tier: r.tier, seconds: r.hold, at: r.at });
    return Response.json({ ok: true, ...result });
  }

  async book(r, kind, used, aborted) {
    const s = this.state.storage;
    const dKey = `d:${r.day}`, mKey = `m:${r.month}`, sKey = r.sKey || `s:${r.day}:${r.subject}`;
    const d = await this.stats(dKey);
    const m = await this.stats(mKey);
    const usedS = kind === 'measured' ? Math.max(0, Math.min(r.granted, Math.ceil(Number(used) || 0))) : kind === 'unknown' ? r.granted : 0;
    const billedS = kind === 'release' ? 0 : kind === 'unknown' ? r.hold : Math.min(r.hold, billable(usedS));
    for (const x of [d, m]) {
      x.open_seconds = Math.max(0, x.open_seconds - r.hold);
      if (kind === 'release') { x.released++; continue; }
      x.sessions++;
      x[r.tier === 'verified' ? 'verified' : 'anonymous']++;
      if (aborted) x.aborted++;
      x.used_seconds += usedS;
      x.billed_seconds += billedS;
      if (kind === 'unknown') x.estimated_seconds += billedS;
    }
    if (r.daySeconds) this.warn(d, r.daySeconds, `Tagesbudget ${r.day}`);
    if (r.monthSeconds) this.warn(m, r.monthSeconds, `Monatsbudget ${r.month}`);
    // Ungenutzte Zeit geht an den Interessenten zurück (beim Gesamtzähler ohne Verlängerung der Frist).
    const subj = await s.get(sKey);
    const refund = r.granted - usedS;
    const next = subj && typeof subj === 'object'
      ? { ...subj, used: Math.max(0, subj.used - refund) }
      : Math.max(0, (subj || 0) - refund);
    await s.put({ [dKey]: d, [mKey]: m, [sKey]: next });
    return { kind, used_seconds: usedS, billed_seconds: billedS };
  }

  async setKill({ active, now }) {
    await this.state.storage.put('kill', { active: Boolean(active), at: Number(now) || Date.now() });
    this.log(`[vva-voice-budget] Kill-Switch ${active ? 'AKTIV' : 'aufgehoben'}`);
    return Response.json({ ok: true, kill: Boolean(active) });
  }

  async report(day, month) {
    const s = this.state.storage;
    const unreconciled = [];
    for (const [key, u] of await s.list({ prefix: 'u:' })) unreconciled.push({ id: key.slice(2), ...u });
    let open = 0;
    for (const r of (await s.list({ prefix: 'r:' })).values()) open += r.hold;
    return {
      day: day ? await this.stats(`d:${day}`) : null,
      month: month ? await this.stats(`m:${month}`) : null,
      kill: (await s.get('kill')) || { active: false },
      open_reservations_seconds: open,
      unreconciled,
    };
  }

  /** Hängende Reservierungen als unklar buchen (Höchstbetrag, Abstimmung); alte Tageszähler löschen. */
  async alarm(now = Date.now()) {
    const s = this.state.storage;
    let open = 0;
    for (const [key, r] of await s.list({ prefix: 'r:' })) {
      if (r.at + (r.granted + BUDGET_LIMITS.staleGraceSeconds) * 1000 < now) {
        const id = key.slice(2);
        const result = await this.book(r, 'unknown', 0, true);
        await s.put(`x:${id}`, { day: r.day, ...result });
        await s.put(`u:${id}`, { day: r.day, month: r.month, tier: r.tier, seconds: r.hold, at: r.at });
        await s.delete(key);
      } else open++;
    }
    const keep = new Set([periodKeys(now).day, periodKeys(now - 86_400_000).day]);
    const old = [];
    for (const key of (await s.list({ prefix: 's:' })).keys()) if (!keep.has(key.slice(2, 12))) old.push(key);
    for (const [key, x] of await s.list({ prefix: 'x:' })) if (!keep.has(x.day)) old.push(key);
    for (const [key, t] of await s.list({ prefix: 't:' })) if (!(t?.exp > now)) old.push(key);
    if (old.length) await s.delete(old);
    await s.setAlarm(now + (open ? 15 * 60 * 1000 : 6 * 60 * 60 * 1000));
  }
}

const bad = () => new Response('bad request', { status: 400 });
