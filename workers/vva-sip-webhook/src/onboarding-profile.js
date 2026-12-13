/**
 * Betriebsangaben aus dem Selbst-Onboarding (Plattform: bots.greeting + bots.config.onboarding,
 * geschrieben von /voice/start nach dem Kauf) für den Grok-Prompt.
 *
 * Inhalt, keine Rechte: Ein fehlendes oder ungültiges Profil lehnt den Anruf NICHT ab,
 * der Gateway fällt dann auf das D1-Profil zurück. Rechte (Mandant, Kontingent, Werkzeuge)
 * kommen weiter ausschließlich aus resolveFromSupabase.
 *
 * Alles wird erneut serverseitig geprüft (Allowlist, Längen, Formate), auch wenn die
 * Plattform schon geprüft hat: die Spalten sind für Mandanten-Mitglieder per RLS schreibbar.
 * Anführungszeichen werden entfernt, weil die Begrüßung in eine "Sage wörtlich"-Anweisung geht.
 */

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
export const DAY_LABEL = { mon: "Mo", tue: "Di", wed: "Mi", thu: "Do", fri: "Fr", sat: "Sa", sun: "So" };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const REGION = /^DE(-[A-Z]{2})?$/;

export function cleanText(v, max) {
  if (typeof v !== "string") return null;
  const s = v.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, " ").replace(/["„“”«»`]/g, "").replace(/\s+/g, " ").trim();
  if (!s || s.length > max) return null;
  return s;
}
const validDate = (s) => typeof s === "string" && DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

/** business_hours {mon:[["08:00","12:00"],…]} → D1-Format {"Mo":"08:00–12:00, 13:00–17:00" | "geschlossen"}. null bei Fehler. */
export function hoursToLabels(bh) {
  if (!bh || typeof bh !== "object" || Array.isArray(bh)) return null;
  if (Object.keys(bh).some((k) => !DAYS.includes(k))) return null;
  const out = {};
  for (const d of DAYS) {
    const v = bh[d] ?? [];
    if (!Array.isArray(v) || v.length > 2) return null;
    const spans = [];
    for (const s of v) {
      if (!Array.isArray(s) || s.length !== 2) return null;
      const [a, b] = s;
      if (typeof a !== "string" || typeof b !== "string" || !TIME.test(a) || !TIME.test(b) || a >= b) return null;
      spans.push(`${a}–${b}`);
    }
    out[DAY_LABEL[d]] = spans.length ? spans.join(", ") : "geschlossen";
  }
  return out;
}

/**
 * Liest die Bot-Zeile ({greeting, config}) und gibt das Prompt-Profil zurück oder null.
 * Ergebnis: { greeting, tenant_name, handoff_label, opening_hours, faq, closures, holiday_region }
 */
export function readOnboardingProfile(bot) {
  const ob = bot?.config?.onboarding;
  if (!ob || typeof ob !== "object" || Array.isArray(ob) || ob.source !== "voice_onboarding") return null;
  const greeting = cleanText(bot.greeting, 600);
  const tenant_name = cleanText(ob.business_name, 120);
  const opening_hours = hoursToLabels(ob.business_hours);
  if (!greeting || !tenant_name || !opening_hours) return null;
  let handoff_label = null;
  if (ob.handoff_target != null && ob.handoff_target !== "") {
    handoff_label = cleanText(ob.handoff_target, 120);
    if (!handoff_label) return null;
  }
  const faq = [];
  if (ob.faq !== undefined) {
    if (!Array.isArray(ob.faq) || ob.faq.length > 8) return null;
    for (const f of ob.faq) {
      const frage = cleanText(f?.frage, 200); const antwort = cleanText(f?.antwort, 500);
      if (!frage || !antwort) return null;
      faq.push({ frage, antwort });
    }
  }
  const closures = [];
  if (ob.company_closures !== undefined) {
    if (!Array.isArray(ob.company_closures) || ob.company_closures.length > 20) return null;
    for (const c of ob.company_closures) {
      const label = cleanText(c?.label, 80);
      if (!validDate(c?.from) || !validDate(c?.to) || c.to < c.from || !label) return null;
      closures.push({ from: c.from, to: c.to, label });
    }
  }
  let holiday_region = null;
  if (ob.apply_public_holidays === true) {
    if (typeof ob.holiday_region !== "string" || !REGION.test(ob.holiday_region)) return null;
    holiday_region = ob.holiday_region;
  }
  return { greeting, tenant_name, handoff_label, opening_hours, faq, closures, holiday_region };
}
