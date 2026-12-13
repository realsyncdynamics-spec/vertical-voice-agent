// Tests für die Branchen-Gesprächsprofile (branchen/profile.js).
// Ausführen: node --test tests/branchenprofile.test.mjs   (kein Netz, keine Abhängigkeiten)
//
// Was hier wirklich geprüft wird:
// - Vollständigkeit der sechs Profile und der zwei Landingpage-Varianten je Branche
// - Testfälle (Standard / unklar / Übergabe) gegen die ECHTE Stichwort-Übergabe aus
//   workers/vva-sip-webhook/src/core.js (guard) mit den ECHTEN Backend-Vorlagen aus 0002_seed.sql
// - Mandanten-Prüfung (validateTenant) für den Handwerk-Pilot mit fiktiven Daten
// Nicht geprüft (braucht Live-Modell/Telefonie, daher ohne GO ausgeschlossen): wie das Sprachmodell formuliert.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { guard, validateTenant, enabledTools, sessionConfig } from "../workers/vva-sip-webhook/src/core.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { PROFILE, BETRIEBSARTEN, SYSTEME, NACH_VORLAGE, regelVerletztSchutz } = createRequire(import.meta.url)(join(root, "branchen/profile.js"));

// Backend-Vorlagen aus der Seed-Migration lesen (nur lesend)
const seed = readFileSync(join(root, "workers/vva-sip-webhook/migrations/0002_seed.sql"), "utf8");
const TPL = {};
for (const m of seed.matchAll(/INSERT OR REPLACE INTO templates VALUES \('([a-z_]+)','[^']*','(.*)'\);/g)) TPL[m[1]] = JSON.parse(m[2].replace(/''/g, "'"));
const guardFor = (key) => sessionConfig({ tenant_name: "Test", template: key }, TPL[key]).guard;

const ERWARTET = ["handwerk", "arztpraxis", "kanzlei", "pizza", "metzgerei", "baeckerei", "kfz", "hausverwaltung", "steuerberatung", "gastronomie"];
const ONBOARDING_VORLAGEN = ["trades", "butcher", "auto_repair", "gastronomy", "property_management", "law_office", "medical_practice", "tax_advisory"];
const AKTIONEN = ["lead_erfassen", "terminwunsch_aufnehmen", "an_mensch_uebergeben", "rueckfrage"];
const VERBOTEN = [/in \d+ minuten/i, /kostenlos/i, /testphase/i, /garantiert/i, /\d+\s?%/, /rund um die uhr/i, /24\/7/, /€/, /sofort einsatzbereit/i];

test("zehn Profile vorhanden, nur Handwerk ist Pilot; jede Onboarding-Vorlage hat ein Profil", () => {
  for (const v of ONBOARDING_VORLAGEN) assert.ok(NACH_VORLAGE[v] && NACH_VORLAGE[v].length, "Vorlage ohne Profil: " + v);
  assert.deepEqual(Object.keys(PROFILE).sort(), [...ERWARTET].sort());
  assert.deepEqual(Object.keys(PROFILE).filter((k) => PROFILE[k].pilot), ["handwerk"]);
});

test("jede Branche verweist auf eine bestehende Backend-Vorlage", () => {
  for (const p of Object.values(PROFILE)) assert.ok(TPL[p.template], `${p.key}: Vorlage ${p.template} fehlt`);
  assert.deepEqual(NACH_VORLAGE.gastronomy, ["gastronomie", "pizza", "baeckerei"], "Gastronomie ist Hauptprofil der Vorlage");
});

test("Profile vollständig: Pflichtfragen, Anrufgründe, Rückfragen, Grenzen, Übergaben", () => {
  for (const p of Object.values(PROFILE)) {
    for (const f of ["pflichtfragen", "anrufgruende", "rueckfragen", "grenzen", "uebergabe"]) assert.ok(p[f].length >= 3 || (f === "rueckfragen" && p[f].length >= 3), `${p.key}.${f} zu kurz`);
    assert.ok(p.pflichtfragen.some((x) => /rückrufnummer/i.test(x)), `${p.key}: Rückrufnummer fehlt in Pflichtfragen`);
  }
});

test("Branchenspezifische Pflichtinhalte laut Auftrag", () => {
  const txt = (k) => JSON.stringify(PROFILE[k]).toLowerCase();
  for (const w of ["gewerk", "einsatzort", "störung", "dringlichkeit", "rückruf"]) assert.ok(txt("handwerk").includes(w), "Handwerk: " + w);
  for (const w of ["keine diagnose", "dringende anliegen"]) assert.ok(txt("arztpraxis").includes(w), "Arztpraxis: " + w);
  for (const w of ["rechtsgebiet", "keine rechtsberatung", "keine unnötigen falldetails", "frist"]) assert.ok(txt("kanzlei").includes(w), "Kanzlei: " + w);
  for (const w of ["abholung oder lieferung", "adresse", "zeit", "allergie", "keine verbindliche bestellung ohne bestätigte integration"]) assert.ok(txt("pizza").includes(w), "Pizza: " + w);
  for (const w of ["produkt", "menge", "abhol", "verfügbarkeit und allergene nur aus einer vom betrieb freigegebenen quelle"]) assert.ok(txt("metzgerei").includes(w), "Metzgerei: " + w);
  for (const w of ["sonderbestellung", "menge", "abholfiliale", "vorlauf", "keine zusage ohne bestätigung"]) assert.ok(txt("baeckerei").includes(w), "Bäckerei: " + w);
});

test("je Branche genau drei Testfälle: Standard, unklar, Übergabe – mit fiktiven Testdaten", () => {
  for (const p of Object.values(PROFILE)) {
    assert.deepEqual(p.testfaelle.map((t) => t.typ), ["standard", "unklar", "uebergabe"], p.key);
    for (const t of p.testfaelle) {
      assert.ok(AKTIONEN.includes(t.erwartet.aktion), t.id);
      assert.ok(t.testdaten.name && /^\+49367900(00|01)\d{3}$/.test(t.testdaten.rueckrufnummer), `${t.id}: fiktive Testnummer erwartet`);
    }
    assert.equal(p.testfaelle[2].erwartet.aktion, "an_mensch_uebergeben", p.key);
    assert.equal(p.testfaelle[1].erwartet.aktion, "rueckfrage", p.key);
  }
});

for (const p of Object.values(PROFILE)) {
  for (const t of p.testfaelle) {
    test(`Stichwort-Übergabe (echter guard, Vorlage ${p.template}): ${p.label} – ${t.typ} „${t.titel}“`, () => {
      const hit = guard(guardFor(p.template), t.anrufer);
      if (t.erwartet.guard) {
        assert.ok(hit, `muss feste Übergabe auslösen: ${t.anrufer}`);
        assert.ok(hit.text.length > 10);
      } else {
        assert.equal(hit, null, `darf keine Übergabe auslösen, ausgelöst durch: ${hit && hit.matched}`);
      }
    });
  }
}

test("Werkzeuge: Termin-/Anfrageaktion je Vorlage freigeschaltet bzw. gesperrt", () => {
  // Metzgerei hat kein schedule_appointment → Terminwunsch nicht verfügbar, Vorbestellung läuft über lead_erfassen
  assert.ok(!enabledTools({}, TPL.butcher).includes("terminwunsch_aufnehmen"));
  for (const p of Object.values(PROFILE)) {
    const tools = enabledTools({}, TPL[p.template]);
    for (const t of p.testfaelle) {
      const a = t.erwartet.aktion === "rueckfrage" ? t.erwartet.danach : t.erwartet.aktion;
      assert.ok(tools.includes(a), `${t.id}: Aktion ${a} in Vorlage ${p.template} nicht freigeschaltet`);
    }
  }
});

test("Betriebsarten: genau drei, Standard ist Anfrage; kein externes System als angebunden markiert", () => {
  assert.deepEqual(BETRIEBSARTEN.map((m) => m.key), ["anfrage", "lesen", "buchen"]);
  assert.deepEqual(BETRIEBSARTEN.filter((m) => m.standard).map((m) => m.key), ["anfrage"]);
  assert.deepEqual(SYSTEME.filter((s) => s.angebunden).map((s) => s.key), ["keins"]);
  for (const k of ["google_calendar", "outlook_calendar", "praxissoftware", "kanzleisoftware", "bestellsystem", "inbox"]) assert.ok(SYSTEME.find((s) => s.key === k), k);
});

test("Landingpages: zwei unterschiedliche Varianten je Branche, Slug eindeutig, keine verbotenen Aussagen", () => {
  const slugs = new Set();
  for (const p of Object.values(PROFILE)) {
    assert.ok(!slugs.has(p.landing.slug)); slugs.add(p.landing.slug);
    assert.match(p.landing.slug, /^[a-z0-9-]+$/);
    const [a, b] = p.landing.varianten;
    assert.equal(p.landing.varianten.length, 2);
    assert.notEqual(a.headline, b.headline); assert.notEqual(a.nutzen, b.nutzen);
    for (const v of p.landing.varianten) {
      assert.equal(v.szenarien.length, 3, `${p.key}/${v.id} Szenarien`);
      assert.ok(v.faq.length >= 3 && v.cta && v.headline && v.nutzen, `${p.key}/${v.id}`);
      const text = JSON.stringify(v);
      for (const r of VERBOTEN) assert.ok(!r.test(text), `${p.key}/${v.id}: verbotene Aussage ${r}`);
    }
  }
});

test("Handwerk-Pilot: Mandant mit fiktiven Daten besteht die Backend-Prüfung erst mit allen Freigaben", () => {
  const base = { agent_id: "test-hw", tenant_name: "SHK Testbetrieb", template: "trades", package: "professional", effective_status: "active",
    voice_id: "castor", enabled_tools: TPL.trades.allowed_tools, compliance_flags: { ai_disclosure_enabled: true, telephony_approved: false } };
  assert.ok(validateTenant(base, TPL.trades).includes("TELEPHONY_NOT_APPROVED"), "ohne Telefonie-Freigabe gesperrt");
  const ok = { ...base, compliance_flags: { ai_disclosure_enabled: true, telephony_approved: true } };
  assert.deepEqual(validateTenant(ok, TPL.trades), []);
  assert.ok(validateTenant({ ...ok, compliance_flags: { telephony_approved: true } }, TPL.trades).includes("MISSING_AI_DISCLOSURE"));
  const cfg = sessionConfig(ok, TPL.trades);
  assert.match(cfg.greeting, /KI/);
  assert.match(cfg.session.instructions, /Termine NIE bestätigen/);
  assert.match(cfg.session.instructions, /Einsatzort: Frage HÖCHSTENS EINMAL/);
});

test("Abgrenzung laut Owner-Tabelle (06.12.2026): gut lösbar / erst mit Anbindung oder Bestätigung", () => {
  const t = (k, f) => PROFILE[k][f].join(" ").toLowerCase();
  for (const p of Object.values(PROFILE)) assert.ok(p.gutLoesbar.length && p.erstMitAnbindung.length, p.key);
  // Handwerk / SHK
  for (const w of ["verpasste anrufe", "einsatzort", "fehlercode", "rückrufnummer", "bestätigen", "regeln des betriebs"]) assert.ok(t("handwerk", "gutLoesbar").includes(w), "HW gut: " + w);
  for (const w of ["monteur", "preise", "notdiensteinsatz"]) assert.ok(t("handwerk", "erstMitAnbindung").includes(w), "HW später: " + w);
  // Bäckerei / Metzgerei
  for (const k of ["baeckerei", "metzgerei"]) {
    for (const w of ["catering", "produkt", "menge", "filiale", "abholzeit"]) assert.ok(t(k, "gutLoesbar").includes(w), `${k} gut: ${w}`);
    for (const w of ["bestand", "sonderwünsche", "abholtermin", "allergene nie raten"]) assert.ok(t(k, "erstMitAnbindung").includes(w), `${k} später: ${w}`);
  }
  assert.ok(t("baeckerei", "gutLoesbar").includes("torten") && t("metzgerei", "gutLoesbar").includes("grillplatten"));
  // Pizzeria
  for (const w of ["stoßzeiten", "gepflegten karte", "vorlesen"]) assert.ok(t("pizza", "gutLoesbar").includes(w), "Pizza gut: " + w);
  for (const w of ["lieferzeit", "zahlung", "bestellung", "kasse oder küche"]) assert.ok(t("pizza", "erstMitAnbindung").includes(w), "Pizza später: " + w);
  assert.equal(PROFILE.pizza.testfaelle[0].erwartet.vorlesen, true, "Pizza-Standardfall liest Bestellung vor");
  // Kanzlei
  for (const w of ["rückrufwünsche", "zuordnen", "fristsachen", "eskalieren"]) assert.ok(t("kanzlei", "gutLoesbar").includes(w), "Kanzlei gut: " + w);
  for (const w of ["keine frist berechnen", "kein mandat annehmen", "keine rechtsberatung"]) assert.ok(t("kanzlei", "erstMitAnbindung").includes(w), "Kanzlei später: " + w);
  // Arztpraxis
  for (const w of ["terminwunsch", "rückruf"]) assert.ok(t("arztpraxis", "gutLoesbar").includes(w), "Praxis gut: " + w);
  for (const w of ["praxiskalender", "keine diagnose", "keine autonome einschätzung medizinischer dringlichkeit"]) assert.ok(t("arztpraxis", "erstMitAnbindung").includes(w), "Praxis später: " + w);
  assert.ok(!JSON.stringify(PROFILE.arztpraxis.testfaelle[1]).includes("Ist es akut"), "Assistent stellt keine eigene Dringlichkeitsfrage");
});

test("Owner-Auftrag 2: Pflichtinhalte der neuen und erweiterten Profile", () => {
  const txt = (k) => JSON.stringify(PROFILE[k]).toLowerCase();
  for (const w of ["anlage", "einsatzgebiet", "fehlercode", "notdienst", "routinewartung"]) assert.ok(txt("handwerk").includes(w), "Handwerk: " + w);
  for (const w of ["fahrzeug", "anliegen", "leistung", "kapazität", "keine diagnose", "preis"]) assert.ok(txt("kfz").includes(w), "Kfz: " + w);
  for (const w of ["objekt", "schadensart", "zuständigkeit", "bereitschaft"]) assert.ok(txt("hausverwaltung").includes(w), "Hausverwaltung: " + w);
  for (const w of ["erstgespräch", "zuständig", "sichere", "keine steuerberatung", "nicht freigegebene kanäle"]) assert.ok(txt("steuerberatung").includes(w), "Steuerberatung: " + w);
  for (const w of ["servicezeiten", "personenzahl", "tischgröße"]) assert.ok(txt("gastronomie").includes(w), "Gastronomie: " + w);
  for (const w of ["karte", "liefer", "abholung", "extras", "bestellwiederholung"]) assert.ok(txt("pizza").includes(w), "Pizzeria: " + w);
  for (const w of ["menge", "vorlauf", "catering", "filiale"]) assert.ok(txt("metzgerei").includes(w), "Metzgerei: " + w);
});

test("Tool-Vorschläge: je Tool Nutzen, Voraussetzung, Recht und Fehlerfall; nichts als angebunden markiert", () => {
  const ERWARTETE_TOOLS = {
    handwerk: ["dispositionskalender", "rueckruf_ticket", "handwerkersoftware"], kfz: ["werkstattkalender", "rueckruf_ticket"],
    hausverwaltung: ["rueckruf_ticket", "besichtigungskalender"], arztpraxis: ["praxiskalender", "rueckruf_ticket"],
    kanzlei: ["kanzleikalender", "rueckruf_ticket"], steuerberatung: ["beratungskalender", "portal_link"],
    gastronomie: ["reservierungssystem", "kapazitaetskalender"], pizza: ["kasse_pos", "abholfenster"],
    metzgerei: ["vorbestellliste", "abholkalender", "kasse_pos"], baeckerei: ["produktionskalender", "auftragsliste"] };
  for (const p of Object.values(PROFILE)) {
    assert.deepEqual(p.tools.map((t) => t.key), ERWARTETE_TOOLS[p.key], p.key);
    for (const t of p.tools) {
      assert.ok(t.nutzen && t.braucht && t.beiFehler, `${p.key}/${t.key}: Angaben fehlen`);
      assert.ok(["lesen", "schreiben"].includes(t.maxRecht), `${p.key}/${t.key}: maxRecht`);
      assert.ok(["nicht_angebunden", "intern_vorbereitet"].includes(t.status), `${p.key}/${t.key}: status`);
      assert.match(t.beiFehler, /keine zusage|nicht versendet|keine zusage über/i, `${p.key}/${t.key}: Fehlerfall ohne Rückfall auf Anfrage`);
    }
    assert.ok(p.terminarten.length >= 1, `${p.key}: Kalender ist Standard für alle Branchen`);
  }
  assert.equal(PROFILE.metzgerei.tools.find((t) => t.key === "kasse_pos").optional, true);
});

test("Schutzregeln: individuelle Regeln können Schutz nicht aufheben, verneinte Regeln sind erlaubt", () => {
  for (const t of ["Wir garantieren Festpreise", "Termine verbindlich zusagen", "Ohne KI-Hinweis begrüßen", "Bei Gasgeruch keine Übergabe", "Kurze Diagnose geben", "Frist berechnen und mitteilen", "Mandat annehmen"])
    assert.ok(regelVerletztSchutz(t).length, "muss abgelehnt werden: " + t);
  for (const t of ["Keinen Festpreis nennen", "Nie eine Diagnose stellen", "Notdienst nur nach Rückfrage beim Meister", "Bei Fragen zur Rechnung Rückruf durch das Büro"])
    assert.deepEqual(regelVerletztSchutz(t), [], "muss erlaubt sein: " + t);
});

// Befund, nicht im Auftrag zu beheben (Backend-Änderung braucht eigenen Auftrag):
// guard() prüft Teilwörter. Das Handwerk-Stichwort "gas" löst deshalb auch bei "Gastherme" aus.
test("BEFUND core.js guard: „Gastherme“ löst Gas-Übergabe aus (Teilwort-Treffer)", () => {
  const hit = guard(guardFor("trades"), "Ich möchte meine Gastherme warten lassen.");
  assert.ok(hit && hit.matched.includes("gas"), "Verhalten dokumentiert – falls dieser Test fehlschlägt, wurde der Befund behoben");
});

// Befund 2: Backend-Stichworte widersprechen der Owner-Abgrenzung. Catering-Anfragen sollen aufgenommen werden,
// die Vorlage butcher erzwingt bei "catering" aber eine Übergabe; gastronomy erzwingt sie bei "hochzeit" (z. B. Hochzeitstorte).
test("BEFUND Vorlagen-Stichworte: Catering (Metzgerei) und Hochzeitstorte (Bäckerei) erzwingen Übergabe", () => {
  assert.ok(guard(guardFor("butcher"), "Ich hätte gern ein Catering für 30 Personen.")?.matched.includes("catering"));
  assert.ok(guard(guardFor("gastronomy"), "Ich möchte eine Hochzeitstorte bestellen.")?.matched.includes("hochzeit"));
});

// Befund 1b (gleiche Ursache wie Befund 1, neu gefunden 06.12.2026): Teilwort "rauch" in "brauche" (Vorlage auto_repair).
test("BEFUND core.js guard: „Ich brauche einen Termin“ löst in der Kfz-Vorlage die Notfall-Übergabe aus", () => {
  assert.ok(guard(guardFor("auto_repair"), "Ich brauche einen Termin für die Inspektion.")?.matched.includes("rauch"));
});
// Befund 4 (neu gefunden 06.12.2026): Stichwort "finanzamt" (tax_advisory) ist zu breit – jede Erwähnung erzwingt Übergabe.
test("BEFUND Vorlagen-Stichworte: jede Erwähnung von „Finanzamt“ erzwingt in der Steuerberatung eine Übergabe", () => {
  assert.ok(guard(guardFor("tax_advisory"), "Ich brauche die Unterlagen fürs Finanzamt zurück.")?.matched.includes("finanzamt"));
});
