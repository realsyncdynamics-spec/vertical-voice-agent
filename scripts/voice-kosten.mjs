#!/usr/bin/env node
// Reproduzierbare Kostenrechnung SYNC Voice (Grundlage: Kostenkalkulation vom 13.12.2026, Rev. 2,
// Abschnitte 4–7 und 11). Aufruf: `node scripts/voice-kosten.mjs` (Markdown) oder `--json`.
// Tests: `node --test scripts/voice-kosten.test.mjs`.
//
// Jede Eingabe trägt ihre Art: quelle = Anbieterseite mit Abrufdatum · code = im Repo belegt ·
// annahme = eigener Rechenwert, vor Freigabe zu ersetzen · offen = Stellvertreterwert.
// Die Pakete werden aus tarife.json gelesen (verbindliche Tarifdefinition).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const INPUTS = {
  usdPerEur: { wert: 1.0855, art: 'quelle', beleg: 'EZB-Referenzkurs 10.12.2026 (bancaditalia.it)' },
  grokVoiceUsdMin: { wert: 0.08, art: 'quelle', beleg: 'docs.x.ai / docs.grok.com Pricing, Stand 08.12.2026' },
  grokTextInputUsd: { wert: 0.004, art: 'quelle', beleg: 'docs.x.ai, je Texteingabe' },
  textInputsPerMin: { wert: 1, art: 'annahme', beleg: '1 Werkzeugergebnis je Gesprächsminute' },
  elevenAgentsUsdMin: { wert: 0.08, art: 'quelle', beleg: 'elevenlabs.io/pricing/agents' },
  elevenLlmUsdMin: { wert: 0.00592 * 1.1, art: 'quelle', beleg: 'gemini-3.5-flash-lite 0,00592 $/Min. + 10 % Vertex (K5, 25.11.)' },
  inboundUsdMin: { wert: 0.0100, art: 'offen', beleg: 'Twilio DE eingehend als Stellvertreter (Telnyx-DE unbekannt)' },
  sipUsdMin: { wert: 0.0040, art: 'offen', beleg: 'Twilio SIP/BYOC als Stellvertreter' },
  handoffShare: { wert: 0.10, art: 'annahme', beleg: '10 % der Minuten mit Übergabe an Menschen' },
  outboundFixedUsdMin: { wert: 0.0283, art: 'quelle', beleg: 'Twilio DE ausgehend Festnetz' },
  outboundMobileUsdMin: { wert: 0.0420, art: 'quelle', beleg: 'Twilio DE ausgehend Mobil EWR' },
  overheadFactor: { wert: 1.05, art: 'annahme', beleg: '+5 % Fehlversuche, Wiederholungen, Rundung' },
  numberUsdMonth: { wert: 1.35, art: 'quelle', beleg: 'Twilio DE Rufnummer' },
  stripePct: { wert: 0.015 + 0.007, art: 'quelle', beleg: 'Stripe Standardkarte EWR 1,5 % + Billing 0,7 %' },
  stripeFixEur: { wert: 0.25, art: 'quelle', beleg: 'Stripe je Zahlung' },
  supportEurMonth: { wert: 15, art: 'annahme', beleg: 'K5: 20 Min. × 45 €/h, keine realen Werte' },
  onboardingMinutesNow: { wert: 10, art: 'code', beleg: 'bisherige Obergrenze je Sitzung (main 554b91e)' },
  onboardingMinutesFree: { wert: 3, art: 'annahme', beleg: 'Vergleichsszenario 3 Min. (Vorschlag 13.12.); im Code Standard jetzt 0 ohne Anmeldung' },
  budgetEurDay: { wert: 5, art: 'annahme', beleg: 'Vorschlag Dominik 13.12., nicht freigegeben' },
  budgetEurMonth: { wert: 100, art: 'annahme', beleg: 'Vorschlag Dominik 13.12., nicht freigegeben' },
};

const v = (k) => INPUTS[k].wert;
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;

/** Kosten je Gesprächsminute in $ für die drei Varianten (Abschnitt 4). */
export function perMinuteUsd() {
  const text = v('grokTextInputUsd') * v('textInputsPerMin');
  const phone = v('inboundUsdMin') + v('sipUsdMin');
  const handoff = v('handoffShare') * ((v('outboundFixedUsdMin') + v('sipUsdMin')) + (v('outboundMobileUsdMin') + v('sipUsdMin'))) / 2;
  const f = v('overheadFactor');
  return {
    web_grok: (v('grokVoiceUsdMin') + text) * f,
    phone_grok: (v('grokVoiceUsdMin') + text + phone + handoff) * f,
    phone_eleven: (v('elevenAgentsUsdMin') + v('elevenLlmUsdMin') + phone + handoff) * f,
  };
}

export function loadTarife(path = fileURLToPath(new URL('../tarife.json', import.meta.url))) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** Deckungsbeiträge je Paket und Auslastung (Abschnitt 6). */
export function contribution({ price, minutes, variant, phone, utilization = 1 }) {
  const eurMin = perMinuteUsd()[variant] / v('usdPerEur');
  const used = minutes * utilization;
  const minuteCost = used * eurMin;
  const number = phone ? v('numberUsdMonth') / v('usdPerEur') : 0;
  const stripe = price * v('stripePct') + v('stripeFixEur');
  const db1 = price - minuteCost - number - stripe;
  return { minutes: used, minute_cost_eur: minuteCost, db1_eur: db1, margin_db1: db1 / price, db2_eur: db1 - v('supportEurMonth'), breakeven_minutes_db1: (price - number - stripe) / eurMin };
}

/** Akquisitionskosten des Sprach-Onboardings (Abschnitt 11) und Budget-Umrechnung. */
export function onboarding(leads = [100, 500, 1000, 10000]) {
  const eur = (min) => (min * v('grokVoiceUsdMin')) / v('usdPerEur');
  const rows = leads.map((n) => ({
    leads: n,
    now_eur: eur(n * v('onboardingMinutesNow')),
    free_eur: eur(n * v('onboardingMinutesFree')),
    saving_eur: eur(n * (v('onboardingMinutesNow') - v('onboardingMinutesFree'))),
  }));
  const minutesFor = (budgetEur) => (budgetEur * v('usdPerEur')) / v('grokVoiceUsdMin');
  return {
    rows,
    saving_share: 1 - v('onboardingMinutesFree') / v('onboardingMinutesNow'),
    budget: {
      day_minutes: minutesFor(v('budgetEurDay')),
      month_minutes: minutesFor(v('budgetEurMonth')),
      day_leads_full: Math.floor(Math.floor(minutesFor(v('budgetEurDay'))) / v('onboardingMinutesFree')),
      month_leads_full: Math.floor(Math.floor(minutesFor(v('budgetEurMonth'))) / v('onboardingMinutesFree')),
    },
  };
}

export function report() {
  const t = loadTarife();
  const pakete = [];
  // Variante je Paket wie in der Kalkulation: Starter nur Web (Grok), Professional Telefon (Grok),
  // Kanzlei/Praxis Telefon mit ElevenLabs (Entscheidung E3, ⚠ ohne mögliche Enterprise-Kosten).
  const VARIANT = { starter: ['web_grok', false], professional: ['phone_grok', true] };
  for (const [id, p] of Object.entries(t.pakete)) {
    const [variant, phone] = VARIANT[id] || ['phone_eleven', true];
    pakete.push({ id, ...contribution({ price: p.preis_eur_monat, minutes: p.inklusivminuten, variant, phone }) });
  }
  return { per_minute_usd: perMinuteUsd(), pakete, onboarding: onboarding(), inputs: INPUTS };
}

const fmt = (x, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rep = report();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(rep, null, 2)); process.exit(0); }
  const pm = rep.per_minute_usd;
  console.log('# SYNC Voice – Kostenrechnung (reproduzierbar)\n');
  console.log(`Kosten je Minute: Web/Grok ${fmt(r4(pm.web_grok), 4)} $ · Telefon/Grok ${fmt(r4(pm.phone_grok), 4)} $ · Telefon/ElevenLabs ${fmt(r4(pm.phone_eleven), 4)} $\n`);
  console.log('| Paket | Minuten | Minutenkosten | DB I | Marge | DB II | DB I = 0 bei |\n|---|---:|---:|---:|---:|---:|---:|');
  for (const p of rep.pakete) console.log(`| ${p.id} | ${p.minutes} | ${fmt(r2(p.minute_cost_eur))} € | ${fmt(r2(p.db1_eur))} € | ${fmt(p.margin_db1 * 100, 1)} % | ${fmt(r2(p.db2_eur))} € | ${fmt(p.breakeven_minutes_db1, 0)} Min. |`);
  console.log('\n## Sprach-Onboarding (nur Sprach-KI)\n\n| Interessenten | 10 Min. | 3 Min. | Ersparnis |\n|---:|---:|---:|---:|');
  for (const o of rep.onboarding.rows) console.log(`| ${o.leads.toLocaleString('de-DE')} | ${fmt(r2(o.now_eur))} € | ${fmt(r2(o.free_eur))} € | ${fmt(r2(o.saving_eur))} € |`);
  const b = rep.onboarding.budget;
  console.log(`\nBudget-Vorschlag (nicht freigegeben): 5 €/Tag ≈ ${fmt(b.day_minutes, 1)} Min. (${b.day_leads_full} volle Gratis-Sitzungen) · 100 €/Monat ≈ ${fmt(b.month_minutes, 1)} Min. (${b.month_leads_full} volle Gratis-Sitzungen)`);
  console.log('\nEingaben nach Art:');
  for (const [k, x] of Object.entries(INPUTS)) console.log(`- ${k} = ${x.wert} [${x.art}] ${x.beleg}`);
}
