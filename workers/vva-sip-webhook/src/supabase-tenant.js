/**
 * Mandantenauflösung aus Supabase (Voice-Schicht Phase 2, TENANT_SOURCE=supabase).
 *
 * Supabase ist die Rechte-Quelle: Rufnummer → Bot → Mandant, Laufzeit-Konfiguration
 * und Minutenkontingent. Das D1-Profil (Vorlage, Begrüßung, Öffnungszeiten,
 * Weiterleitung, Freigabe-Flags) bleibt bis Onboarding Stufe 3 in D1, Schlüssel
 * agent_id = Supabase bot_id. Gezählt und atomar reserviert wird weiter in D1.
 *
 * Fail-closed: jeder Lese- oder Netzfehler, jede fehlende Zeile und jedes
 * unbegrenzte Kontingent führt zur Ablehnung des Anrufs.
 *
 * Tabellen (Migrationen im Plattform-Repo realsyncdynamics.ai):
 *   voice_number_bindings (20260928130000)  phone_number_e164, tenant_id, bot_id, status
 *   voice_bot_configs     (20260928130000)  provider, model, voice, offered_tools, status
 *   bots                                    enabled
 *   tenant_entitlements(p_tenant_id) RPC    bots.voice, limit.bot_voice_minutes_monthly
 */

import { readOnboardingProfile } from "./onboarding-profile.js";

export const SUPABASE_TIMEOUT_MS = 2500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ist die Supabase-Quelle eingeschaltet und vollständig konfiguriert? */
export function supabaseSourceState(env) {
  if (env.TENANT_SOURCE !== "supabase") return "off";
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return "misconfigured";
  return "on";
}

/** telephony_provider-Werte in voice_number_bindings, die dieser Gateway bedient. */
export function gatewayTelephonyProviders(env) {
  return env.VVA_ENV === "production" ? ["telnyx", "sip"] : ["telnyx", "sip", "test"];
}

/** Werte aus tenant_entitlements() wie readVoiceEntitlements im Plattform-Repo. */
export function readVoiceEntitlements(rows) {
  const by = new Map((Array.isArray(rows) ? rows : []).map((r) => [r?.key, r?.value]));
  const v = by.get("bots.voice"); const m = by.get("limit.bot_voice_minutes_monthly");
  return {
    voice: v === -1 || (typeof v === "number" && v > 0),
    // -1 (unbegrenzt) oder fehlend → null: am Telefon nicht durchsetzbar.
    monthlyMinutes: typeof m === "number" && m >= 0 ? Math.floor(m) : null,
  };
}

/**
 * Löst eine Zielrufnummer auf. Ergebnis:
 *   { ok: true, tenant_id, bot_id, voice, model, language, offered_tools, monthly_minutes }
 *   { ok: false, reason }
 */
export async function resolveFromSupabase(env, to, fetchImpl = fetch) {
  if (!to) return { ok: false, reason: "UNKNOWN_NUMBER" };
  const base = String(env.SUPABASE_URL).replace(/\/+$/, "");
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/json" };
  const call = async (path, init = {}) => {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), SUPABASE_TIMEOUT_MS);
    try {
      const r = await fetchImpl(`${base}${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: ctl.signal });
      if (!r.ok) throw new Error(`supabase ${r.status}`);
      return await r.json();
    } finally { clearTimeout(timer); }
  };
  try {
    // Nur Nummern, die zu diesem Gateway geroutet sind (Telnyx/SIP → xAI). Twilio-Nummern
    // gehören dem Twilio-Pfad (bot-voice-webhook); 'test' nur in der Testumgebung.
    const providers = gatewayTelephonyProviders(env).join(",");
    const bindings = await call(`/rest/v1/voice_number_bindings?select=tenant_id,bot_id&status=eq.active&telephony_provider=in.(${providers})&phone_number_e164=eq.${encodeURIComponent(to)}&limit=2`);
    if (!Array.isArray(bindings) || bindings.length === 0) return { ok: false, reason: "UNKNOWN_NUMBER" };
    if (bindings.length > 1) return { ok: false, reason: "AMBIGUOUS_NUMBER" };
    const { tenant_id, bot_id } = bindings[0];
    if (!UUID.test(String(tenant_id)) || !UUID.test(String(bot_id))) return { ok: false, reason: "BINDING_INVALID" };
    const q = `bot_id=eq.${bot_id}&tenant_id=eq.${tenant_id}`;
    const [configs, bots, ents] = await Promise.all([
      call(`/rest/v1/voice_bot_configs?select=provider,model,voice,language,offered_tools,status&status=eq.active&${q}&limit=1`),
      call(`/rest/v1/bots?select=enabled,greeting,config&id=eq.${bot_id}&tenant_id=eq.${tenant_id}&limit=1`),
      call(`/rest/v1/rpc/tenant_entitlements`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ p_tenant_id: tenant_id }) }),
    ]);
    const cfg = Array.isArray(configs) ? configs[0] : null;
    if (!cfg) return { ok: false, reason: "RUNTIME_NOT_ACTIVE" };
    // Dieser Gateway spricht xAI SIP; andere Laufzeiten laufen hier nicht.
    if (cfg.provider !== "grok") return { ok: false, reason: "RUNTIME_PROVIDER_NOT_GROK" };
    if (!(Array.isArray(bots) && bots[0]?.enabled === true)) return { ok: false, reason: "BOT_DISABLED" };
    const ent = readVoiceEntitlements(ents);
    if (!ent.voice) return { ok: false, reason: "NO_VOICE_ENTITLEMENT" };
    if (ent.monthlyMinutes === null) return { ok: false, reason: "UNLIMITED_MINUTES_NOT_ENFORCEABLE" };
    return {
      ok: true, tenant_id, bot_id,
      voice: cfg.voice || null, model: cfg.model || null, language: cfg.language || "de-DE",
      offered_tools: Array.isArray(cfg.offered_tools) ? cfg.offered_tools.map(String) : [],
      monthly_minutes: ent.monthlyMinutes,
      // Inhalt aus dem Selbst-Onboarding; null → D1-Profil bleibt (kein Ablehnungsgrund).
      profile: readOnboardingProfile(bots[0]),
    };
  } catch {
    // Kein Detail nach außen (Key steht im Header, nie in der Meldung).
    return { ok: false, reason: "SUPABASE_UNAVAILABLE" };
  }
}

/**
 * Verbindet das D1-Profil mit der Supabase-Autorität. Das Profil wird nicht
 * verändert; die Autorität steht unter `authority` und gewinnt bei Stimme,
 * Minutenbudget und Werkzeugen (Schnittmenge). Liegt ein gültiges Onboarding-Profil
 * vor, ersetzt es Begrüßung, Firmenname, Öffnungszeiten, FAQ und Schließtage für den
 * Prompt. Weiterleitungsnummer, Vorlage und Freigabe-Flags bleiben aus D1.
 */
export function withAuthority(t, a) {
  const p = a.profile || null;
  const content = p ? {
    greeting: p.greeting, tenant_name: p.tenant_name, opening_hours: p.opening_hours,
    faq: p.faq, closures: p.closures, holiday_region: p.holiday_region, handoff_label: p.handoff_label,
    profile_source: "supabase_onboarding",
  } : { profile_source: "d1" };
  return {
    ...t,
    ...content,
    voice_id: a.voice || t.voice_id,
    telephony: { ...(t.telephony || {}), monthly_minute_budget: a.monthly_minutes },
    authority: {
      source: "supabase", tenant_id: a.tenant_id, bot_id: a.bot_id, model: a.model,
      offered_tools: a.offered_tools, monthly_minutes: a.monthly_minutes,
    },
  };
}
