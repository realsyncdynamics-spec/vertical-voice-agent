#!/usr/bin/env node
/**
 * Konsistenztest Preise und Minuten (SYNC Voice / Vertical Voice Agent).
 *
 * Einzige Quelle: tarife.json. Geprüft werden alle Stellen aus AGENTS.md Abschnitt 4
 * (Landingpage, Onboarding, Chatbot, Anleitung, Produktmappe HTML/MD, Pitch-Deck)
 * sowie die Mandanteneinrichtung (workers/vva-sip-webhook/scripts/mandant.mjs).
 *
 *   node scripts/check-tarife.mjs          # Exit 1 bei Abweichung
 *
 * Ohne Netz und ohne Abhängigkeiten. Das Pitch-Deck wird mit `unzip` gelesen;
 * fehlt `unzip`, wird das Deck als ÜBERSPRUNGEN gemeldet (kein stilles Bestehen).
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = (p) => readFileSync(join(ROOT, p), "utf8");
const T = JSON.parse(rd("tarife.json"));
const P = T.pakete;
const de = (n) => n.toLocaleString("de-DE");

const results = [];
const check = (name, ok, info = "") => results.push([ok ? "PASS" : "FAIL", name, info]);
const warn = (name, info) => results.push(["WARN", name, info]);
const skip = (name, info) => results.push(["SKIP", name, info]);

// --- 1) Tarifdefinition selbst ---
check("tarife.json: genau starter/professional/kanzlei", JSON.stringify(Object.keys(P)) === JSON.stringify(["starter", "professional", "kanzlei"]));
for (const [k, p] of Object.entries(P)) {
  check(`tarife.json ${k}: Preis/Minuten ganzzahlig > 0`, Number.isInteger(p.preis_eur_monat) && p.preis_eur_monat > 0 && Number.isInteger(p.inklusivminuten) && p.inklusivminuten > 0);
  check(`tarife.json ${k}: keine Zusatzminuten (Fixpreis)`, p.zusatzminute_eur === null);
}
check("tarife.json: Entwürfe als Entwurf markiert", Object.values(T.entwuerfe || {}).filter((e) => typeof e === "object").every((e) => e.status === "entwurf"));

const Z = Object.entries(T.zusatzpakete || {}).filter(([k, z]) => typeof z === "object" && z.status === "angeboten").map(([, z]) => z);
const ERLAUBTE_EUR = new Set([...Object.values(P).map((p) => p.preis_eur_monat), ...Z.map((z) => z.preis_eur)]);
const ERLAUBTE_MIN = new Set([...Object.values(P).map((p) => p.inklusivminuten), ...Z.map((z) => z.minuten)]);
const zText = (z) => `Zusatzpaket ${de(z.minuten)} Minuten für ${z.preis_eur} €`;

// --- 2) Kundenkommunikation: positive Prüfung je Datei ---
const has = (file, text, needle, label) => check(`${file}: ${label}`, text.includes(needle), `erwartet „${needle}“`);

const index = rd("index.html");
for (const p of Object.values(P)) {
  has("index.html", index, `<span class="price">${p.preis_eur_monat} €</span>`, `${p.name} Preis`);
  has("index.html", index, `<span>Inklusivminuten</span><span>${de(p.inklusivminuten)} Min. / Monat</span>`, `${p.name} Minuten`);
}
has("index.html", index, `Starter ${P.starter.preis_eur_monat} €, Professional ${P.professional.preis_eur_monat} €, Kanzlei/Praxis ${P.kanzlei.preis_eur_monat} €`, "og:description");

// Abrechnungsübersicht (#abrechnung): Zeilen aus tarife.json, „rechnerisch je Minute“ = Preis ÷ Minuten.
const eur2 = (n) => n.toLocaleString("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const bill = index.match(/<div class="bill" id="abrechnung">([\s\S]*?)<\/table>/);
check("index.html: Abrechnungsübersicht vorhanden", !!bill);
let indexOhneRechenwerte = index;
if (bill) {
  for (const p of Object.values(P)) {
    const zeile = `<tr><td>${p.name}</td><td class="n">${eur2(p.preis_eur_monat)}</td><td class="n">${de(p.inklusivminuten)}</td><td class="n">${eur2(Math.round((p.preis_eur_monat / p.inklusivminuten) * 100) / 100)}</td></tr>`;
    check(`index.html Abrechnung: ${p.name}`, bill[1].includes(zeile), zeile);
  }
  check("index.html Abrechnung: genau drei Pakete", (bill[1].match(/<tr><td>/g) || []).length === Object.keys(P).length);
  // Rechenwerte (€ je Minute) sind abgeleitet und geprüft; für die Negativprüfung ausblenden.
  indexOhneRechenwerte = index.replace(bill[1], bill[1].replace(/<td class="n">\d+,\d{2} €<\/td><\/tr>/g, "</tr>"));
}

const onb = rd("onboarding.html");
const pkgBlock = onb.match(/const PKG_PRICES = \{([\s\S]*?)\n\s*\};/);
check("onboarding.html: PKG_PRICES gefunden", !!pkgBlock);
if (pkgBlock) {
  for (const [k, p] of Object.entries(P)) {
    const re = new RegExp(`${k}:\\s*\\{[^}]*net:\\s*${p.preis_eur_monat},\\s*min:\\s*${p.inklusivminuten},\\s*over:\\s*null\\s*\\}`);
    check(`onboarding.html PKG_PRICES ${k}`, re.test(pkgBlock[1]), `net ${p.preis_eur_monat}, min ${p.inklusivminuten}, over null`);
  }
}
for (const [k, p] of Object.entries(P)) {
  const opt = onb.match(new RegExp(`<option value="${k}"[^>]*>([^<]*)</option>`));
  check(`onboarding.html Auswahl ${k}`, !!opt && opt[1].includes(`${p.preis_eur_monat},00 €`) && opt[1].includes(`${de(p.inklusivminuten)} Min.`), opt ? opt[1] : "Option fehlt");
}

const bot = rd("chatbot.js");
has("chatbot.js", bot, `Starter ${P.starter.preis_eur_monat} € (nur Web, ${de(P.starter.inklusivminuten)} Minuten inklusive)`, "Preisantwort Starter");
has("chatbot.js", bot, `Professional ${P.professional.preis_eur_monat} € (Web plus Telefonie-Option, ${de(P.professional.inklusivminuten)} Minuten)`, "Preisantwort Professional");
has("chatbot.js", bot, `Kanzlei / Praxis ${P.kanzlei.preis_eur_monat} € (Web plus Telefonie-Option, Datenschutzprüfung inklusive, ${de(P.kanzlei.inklusivminuten)} Minuten)`, "Preisantwort Kanzlei");
has("chatbot.js", bot, `Inklusivminuten: Starter ${de(P.starter.inklusivminuten)}, Professional ${de(P.professional.inklusivminuten)}, Kanzlei / Praxis ${de(P.kanzlei.inklusivminuten)} pro Monat`, "Minutenantwort");

const anl = rd("anleitung.html");
has("anleitung.html", anl, `Starter ${P.starter.preis_eur_monat} € (nur Web, ${de(P.starter.inklusivminuten)} Min.)`, "Starter");
has("anleitung.html", anl, `Professional ${P.professional.preis_eur_monat} € (Web + Telefonie-Option, ${de(P.professional.inklusivminuten)} Min.)`, "Professional");
has("anleitung.html", anl, `Kanzlei / Praxis ${P.kanzlei.preis_eur_monat} € (inkl. Datenschutzprüfung, ${de(P.kanzlei.inklusivminuten)} Min.)`, "Kanzlei");

const pmHtml = rd("produktmappe.html");
const pmMd = rd("vertical-voice-agent-produktmappe.md");
for (const p of Object.values(P)) {
  has("produktmappe.html", pmHtml, `<td>${p.preis_eur_monat},00 €</td>`, `${p.name} Preis`);
  has("produktmappe.html", pmHtml, `<td>${de(p.inklusivminuten)} Min.</td>`, `${p.name} Minuten`);
  const row = pmMd.split("\n").find((l) => l.startsWith(`| **${p.name}** |`));
  check(`produktmappe.md: ${p.name}`, !!row && row.includes(`| ${p.preis_eur_monat},00 € |`) && row.trim().endsWith(`| ${de(p.inklusivminuten)} Min. |`), row || "Zeile fehlt");
}
has("produktmappe.html", pmHtml, `Pakete ${P.starter.preis_eur_monat}/${P.professional.preis_eur_monat}/${P.kanzlei.preis_eur_monat} €`, "meta description");

const agents = rd("AGENTS.md");
has("AGENTS.md", agents, `Starter ${P.starter.preis_eur_monat} €, Professional ${P.professional.preis_eur_monat} €, Kanzlei / Praxis ${P.kanzlei.preis_eur_monat} €`, "Preisregel");
has("AGENTS.md", agents, "Zusatzminuten werden derzeit nicht abgerechnet", "Fixpreisregel");

// Zusatzpakete (nur Status „angeboten“): Text an allen Kundenstellen außer Onboarding/Anleitung/Deck
for (const z of Z) {
  for (const [f, txt] of [["index.html", index], ["chatbot.js", bot], ["produktmappe.html", pmHtml], ["vertical-voice-agent-produktmappe.md", pmMd]]) has(f, txt, zText(z), "Zusatzpaket");
}

// Pitch-Deck (pptx)
let deck = null;
try {
  deck = execFileSync("unzip", ["-p", join(ROOT, "vertical-voice-agent-pitch-deck.pptx"), "ppt/slides/*.xml"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
} catch (e) {
  skip("Pitch-Deck", `unzip nicht verfügbar oder Datei unlesbar: ${e.message.split("\n")[0]}`);
}
let deckText = "";
if (deck !== null) {
  deckText = [...deck.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => m[1]).join("\n");
  for (const p of Object.values(P)) {
    check(`Pitch-Deck: ${p.name} Preis`, deckText.includes(`${p.preis_eur_monat},00 €`));
    check(`Pitch-Deck: ${p.name} Minuten`, deckText.includes(`${de(p.inklusivminuten)} Minuten/Monat inkl.`));
  }
}

// --- 3) Kundenkommunikation: negative Prüfung (keine fremden Beträge/Kontingente) ---
const kunden = { "index.html": indexOhneRechenwerte, "onboarding.html": onb, "chatbot.js": bot, "anleitung.html": anl, "produktmappe.html": pmHtml, "vertical-voice-agent-produktmappe.md": pmMd, "telefonie.html": rd("telefonie.html"), ...(deck !== null ? { "Pitch-Deck": deckText } : {}) };
for (const [file, text] of Object.entries(kunden)) {
  const eur = [...text.matchAll(/(?<![\w-])(\d{1,3}(?:\.\d{3})*)(?:,\d{2})?\s?€/g)].map((m) => Number(m[1].replace(/\./g, "")));
  const fremdEur = eur.filter((n) => !ERLAUBTE_EUR.has(n));
  check(`${file}: nur freigegebene Paketpreise`, fremdEur.length === 0, fremdEur.length ? `fremd: ${[...new Set(fremdEur)].join(", ")} €` : "");
  // Kontingente = drei- oder vierstellige Minutenangaben (Gesprächs-/Sitzungsgrenzen sind ein- bis zweistellig).
  const min = [...text.matchAll(/(\d{1,2}\.\d{3}|\d{3,4})\s?(?:Min\.|Minuten)/g)].map((m) => Number(m[1].replace(/\./g, "")));
  const fremdMin = min.filter((n) => !ERLAUBTE_MIN.has(n));
  check(`${file}: nur freigegebene Minutenkontingente`, fremdMin.length === 0, fremdMin.length ? `fremd: ${[...new Set(fremdMin)].join(", ")} Min.` : "");
  check(`${file}: keine bepreisten Zusatzminuten`, !/(Zusatzminute|Mehrminute|weitere Minute|pro Minute|je Minute|\/\s?Min\b)[^.\n]{0,40}\d+,\d+\s?€|\d+,\d+\s?€\s?(je|pro|\/)\s?(Minute|Min\b)/i.test(text));
}

// --- 4) Mandanteneinrichtung (Backend-Skript) ---
const { PAKETE } = await import(pathToFileURL(join(ROOT, "workers/vva-sip-webhook/scripts/mandant.mjs")).href);
check("mandant.mjs: dieselben Paketschlüssel", JSON.stringify(Object.keys(PAKETE)) === JSON.stringify(Object.keys(P)));
for (const [k, p] of Object.entries(P)) {
  const m = PAKETE[k] || {};
  check(`mandant.mjs ${k}: Preis`, m.package_pricing_eur_net === p.preis_eur_monat, `ist ${m.package_pricing_eur_net}, soll ${p.preis_eur_monat}`);
  check(`mandant.mjs ${k}: Inklusivminuten = Monatsbudget`, m.included_minutes === p.inklusivminuten, `ist ${m.included_minutes}, soll ${p.inklusivminuten}`);
  check(`mandant.mjs ${k}: keine Zusatzminute`, m.overage_eur_per_min === null, `ist ${m.overage_eur_per_min}`);
}

// --- 5) Seed-Migration (Demo-Mandanten): wird bewusst NICHT geändert, nur gemeldet ---
const seedPath = "workers/vva-sip-webhook/migrations/0002_seed.sql";
if (existsSync(join(ROOT, seedPath))) {
  const seed = rd(seedPath);
  const abw = [];
  for (const m of seed.matchAll(/INSERT OR REPLACE INTO tenants VALUES \('([^']+)','[^']+',(?:NULL|'[^']*'),'((?:[^']|'')*)'/g)) {
    const d = JSON.parse(m[2].replace(/''/g, "'"));
    const p = P[d.package];
    check(`Seed ${m[1]}: Demo-Präfix`, /^(dominik-steiner-|tenant-|vva-)/.test(m[1]));
    if (!p || d.package_pricing_eur_net !== p.preis_eur_monat || d.included_minutes !== p.inklusivminuten || d.overage_eur_per_min != null) abw.push(m[1]);
  }
  if (abw.length) warn("Seed-Migration (Demo-Daten, unverändert)", `${abw.length} Demo-Mandanten mit Alt-Werten (included_minutes/overage). Laufzeit nutzt diese Felder nicht; Bereinigung nur per neuer Migration mit Owner-Freigabe.`);
}

// --- Ausgabe ---
for (const [s, n, i] of results) console.log(`${s.padEnd(4)}  ${n}${i ? "  · " + i : ""}`);
const fail = results.filter((r) => r[0] === "FAIL").length;
const pass = results.filter((r) => r[0] === "PASS").length;
console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen, ${results.filter((r) => r[0] === "WARN").length} Hinweise, ${results.filter((r) => r[0] === "SKIP").length} übersprungen`);
process.exit(fail ? 1 : 0);
