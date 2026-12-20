/* DE/EU-Prüfvorlage für bestehende VVA-Gesprächsprofile. Kein Rechtsgutachten,
 * keine Laufzeitfreigabe. Daten und Prüfung bleiben im Browser. */
(function (root) {
  "use strict";
  const VERSION = "2026-12-20";
  const S = {
    ai: ["EU AI Act, Art. 50", "https://eur-lex.europa.eu/eli/reg/2024/1689"],
    gdpr: ["DSGVO, Art. 5, 6, 9, 13, 28, 32, 35, 44 ff.", "https://eur-lex.europa.eu/eli/reg/2016/679/oj?locale=de"],
    recording: ["§ 201 StGB", "https://www.gesetze-im-internet.de/stgb/__201.html"],
    advertising: ["§ 7 UWG", "https://www.gesetze-im-internet.de/uwg_2004/__7.html"],
    secrecy: ["§ 203 StGB", "https://www.gesetze-im-internet.de/stgb/__203.html"],
    lawyer: ["§ 43e BRAO", "https://www.gesetze-im-internet.de/brao/__43e.html"],
    tax: ["§ 62a StBerG", "https://www.gesetze-im-internet.de/stberg/__62a.html"],
    taxAdvice: ["§ 5 StBerG", "https://www.gesetze-im-internet.de/stberg/__5.html"],
    food: ["LMIV Art. 9, 14, 44", "https://eur-lex.europa.eu/eli/reg/2011/1169/oj"],
    foodDE: ["§ 4 LMIDV", "https://www.gesetze-im-internet.de/lmidv/__4.html"]
  };
  const check = (id, title, detail, sources) => ({ id, title, detail, sources });
  const COMMON = [
    check("transparency", "KI-Hinweis und Datenschutzinformation geprüft", "Vor dem eigentlichen Dialog KI kenntlich machen; Verantwortlichen, Zwecke, Rechtsgrundlage, Empfänger, Speicherfristen und Betroffenenrechte verständlich zugänglich machen.", ["ai","gdpr"]),
    check("data_minimum", "Zweck, Rechtsgrundlage und Löschkonzept dokumentiert", "Nur notwendige Kontaktdaten und Anliegen verarbeiten. Rechtsgrundlage je Zweck festlegen, Zugriffe beschränken, Löschfristen und Betroffenenanfragen regeln; DSFA-Erforderlichkeit prüfen.", ["gdpr"]),
    check("providers", "Dienstleister und Datenübermittlungen geprüft", "Rollen, erforderliche AV-Verträge, Unterauftragnehmer, Datenschutzmaßnahmen und Drittlandübermittlungen dokumentieren. Bei xAI insbesondere DPA, ZDR für personenbezogene Daten und Transferprüfung vor Live-Betrieb nachweisen; kein EU-Hosting unterstellen.", ["gdpr"]),
    check("recording", "Aufzeichnung und Transkriptspeicherung geregelt", "Standard: keine Aufzeichnung und kein gespeichertes Volltranskript. Vor einer Tonaufzeichnung erforderliche Erlaubnis aller Gesprächsteilnehmer einholen; Datenschutzgrundlage, Zweck, Frist und Ablehnungsalternative vorab klären.", ["recording","gdpr"]),
    check("inbound", "Eingehende Anrufe und menschliche Übergabe festgelegt", "Nur eingehende Serviceanfragen; keine automatisierte Werbeakquise. Menschlichen Kontakt, Ausfallweg und Grenzen festlegen. Keine Buchungs-, Vertrags- oder Preiszusage ohne bestätigte Freigabe und erfolgreiche Aktion.", ["advertising","gdpr"])
  ];
  const FOOD = check("allergens", "Verifizierte Allergen- und Produktinformation vorhanden", "Nur die gepflegte, freigegebene Zutaten-/Allergenliste verwenden; keine Spurenfreiheitsgarantie. Unklare Auskunft, schwere Allergie und Sonderbestellung an Fachpersonal übergeben. Pflichtinformationen bei Fernabsatz vor Vertragsschluss sicherstellen.", ["food","foodDE","gdpr"]);
  const SECRET = check("professional_secrecy", "Berufsgeheimnis und Dienstleisterprüfung dokumentiert", "Geheimhaltungsverpflichtungen, erforderliche Zugriffsbeschränkung, berufsspezifische Bedingungen sowie externe Verarbeitung gesondert prüfen; keine Falldetails oder sensiblen Unterlagen ohne nachgewiesenen Bedarf erheben.", ["secrecy","gdpr"]);
  const SECTOR = {
    trades: [check("trade_safety","Notdienst- und Gefahrenweg abgestimmt","Einsatzadresse nur bei Einsatzbedarf; Gas, Brand und Stromgefahr sofort weiterleiten, bei akuter Lebensgefahr auf 112 hinweisen. Keine Reparaturanleitung, verbindlichen Kosten oder Einsatzgarantien.",["gdpr"])],
    auto_repair: [check("vehicle","Fahrzeugdaten und sicherheitskritische Übergabe geprüft","Kennzeichen, Fahrzeugdaten und Halterinformationen nur bei Bedarf und berechtigtem Zugriff. Bei Unfall, Brems-/Lenkungsdefekt keine Weiterfahrfreigabe; menschliche Übergabe, bei akuter Lebensgefahr 112.",["gdpr"])],
    gastronomy: [FOOD,check("orders","Bestellung und Reservierung bleiben Anfrage","Nur notwendige Kontaktdaten, Abhol-/Terminwunsch und freigegebene Produktinformationen; keine bestätigte Bestellung ohne angebundenes System und erfolgreiche Aktion.",["gdpr"])],
    butcher: [FOOD,check("fresh_goods","Vorbestellung und Warenverfügbarkeit geklärt","Nur Anfrage aufnehmen. Bestand, Preise und Abholzeit nicht erfinden oder ohne Bestätigung zusagen.",["gdpr"])],
    property_management: [check("tenant_access","Mandanten-, Objekt- und Mieterdaten geschützt","Nur für das betroffene Objekt erforderliche Angaben erfassen; keine Auskunft zu fremden Mietern, Zahlungsdaten, Vertragsinhalten oder Schlüsseln ohne geprüfte Berechtigung. Havarie an zuständigen Dienst, keine Mietminderungs- oder Kostenzusage.",["gdpr"])],
    medical_practice: [SECRET,check("health","Verarbeitung von Gesundheitsdaten gesondert geprüft","Art. 9 DSGVO zusätzlich zur Rechtsgrundlage nach Art. 6 prüfen; nur organisatorisch erforderliche Angaben, keine Diagnose, autonome Triage, Befunde oder Therapie. Akute Lebensgefahr: 112; medizinische Anliegen an das Praxisteam.",["gdpr","secrecy"])],
    law_office: [SECRET,check("lawyer_provider","Kanzlei-Dienstleister und Mandatsgrenzen geprüft","Dienstleister sorgfältig auswählen; erforderliche Vereinbarung in Textform und Verschwiegenheit nach § 43e BRAO, einschließlich Auslandsverarbeitung, prüfen. Keine Rechtsberatung, Fristberechnung oder Mandatsannahme.",["lawyer","secrecy"])],
    tax_advisory: [SECRET,check("tax_provider","Steuerberater-Dienstleister und Beratungsgrenzen geprüft","§ 62a StBerG (insbesondere Dienstleisterauswahl, Vertrag und Verschwiegenheit) prüfen; für Wirtschaftsprüfer zusätzlich einschlägiges Berufsrecht prüfen. Keine Steuerberatung, Fristzusage oder Übermittlung von Steuer-/Bankunterlagen.",["tax","taxAdvice","secrecy"])]
  };
  function items(template) { return SECTOR[template] ? [...COMMON, ...SECTOR[template]] : []; }
  function evaluate(template, country, confirmed, reference) {
    const required = items(template);
    const checked = new Set(confirmed);
    const errors = [];
    if (!required.length) errors.push("LEGAL_TEMPLATE_MISSING");
    if (country !== "DE") errors.push("LEGAL_JURISDICTION_REVIEW_REQUIRED");
    for (const item of required) if (!checked.has(item.id)) errors.push("LEGAL_CHECK_OPEN_" + item.id.toUpperCase());
    if (!String(reference || "").trim()) errors.push("LEGAL_REVIEW_REFERENCE_MISSING");
    return { version: VERSION, country, template, reference: String(reference || "").trim(),
      checks: required.map(i => ({ id: i.id, title: i.title, confirmed: checked.has(i.id), sources: i.sources.map(k => S[k][1]) })),
      errors, complete: errors.length === 0, review_type: "self_attestation_not_legal_clearance", live_release: false };
  }
  function create(tag, text) { const n = document.createElement(tag); if (text) n.textContent = text; return n; }
  function sources(parent, item) {
    const links = create("div"); links.style.fontSize = ".8rem";
    item.sources.forEach((key, index) => {
      if (index) links.appendChild(document.createTextNode(" · "));
      const a = create("a", S[key][0]); a.href = S[key][1]; a.target = "_blank"; a.rel = "noopener noreferrer"; a.style.color = "var(--accent, #1d4ed8)"; links.appendChild(a);
    });
    parent.appendChild(links);
  }
  function overview(host, template) {
    host.replaceChildren();
    for (const i of items(template)) {
      const row = create("li"); row.append(create("strong", i.title + ": "), document.createTextNode(i.detail)); sources(row, i); host.appendChild(row);
    }
  }
  let lastContext = "";
  function sync(context, template, onChange) {
    const box = document.getElementById("legal-checks");
    if (!box) return;
    if (context === lastContext) return;
    lastContext = context;
    box.replaceChildren();
    document.getElementById("legal-reference").value = "";
    for (const i of items(template)) {
      const wrap = create("div"); wrap.className = "check-row";
      const input = create("input"); input.type = "checkbox"; input.id = "legal-" + i.id; input.name = "legal-confirmed"; input.value = i.id;
      const body = create("div"); const label = create("label", i.title); label.htmlFor = input.id; label.style.fontWeight = "600";
      body.append(label, create("p", i.detail)); sources(body, i);
      input.addEventListener("change", onChange); wrap.append(input, body); box.append(wrap);
    }
  }
  function collect(template) {
    return evaluate(template, document.getElementById("legal-country").value,
      [...document.querySelectorAll('input[name="legal-confirmed"]:checked')].map(e => e.value),
      document.getElementById("legal-reference").value);
  }
  const api = { VERSION, items, evaluate, overview, sync, collect };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.VVA_LEGAL = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
