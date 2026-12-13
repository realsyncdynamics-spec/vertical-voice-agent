/*
 * SYNC Voice – Einstieg "Einfach" / "Erweitert" im bestehenden Onboarding (onboarding.html).
 * ENTWURF. Daten kommen aus branchen/profile.js (eine Quelle für Profile, Onboarding, Tests, Landingpages).
 *
 * - Der Wechsel zwischen den Einstiegen blendet nur Bereiche ein oder aus. Eingaben bleiben erhalten.
 * - Individuelle Anpassungen sind strukturierte Regeln (Zeilen mit festen Feldern), kein Freitext,
 *   der Schutzregeln überschreibt. Jede Eingabe wird gegen SYNC_PROFILE.regelVerletztSchutz geprüft.
 * - Tools: Standard "aus". "Schreiben" braucht eine gesonderte Freigabe je Tool. Solange nichts
 *   angebunden ist, bleibt die Wirkung "aus" bzw. "vorbereitet" (internes Rückruf-Ticket).
 * - Nur DOM-Ausgabe per textContent/value, kein innerHTML mit Nutzereingaben.
 */
(function () {
  "use strict";
  var SP = window.SYNC_PROFILE;
  if (!SP) return;

  var state = {
    entry: "einfach",
    location: "",
    callbackTeam: "",
    anliegen: {},          // profilKey -> [anrufgrund]
    leistungen: [],        // [{text}]
    zusatzfragen: [],      // [{anrufgrund, frage}]
    sprachstil: { anrede: "sie", ton: "freundlich" },
    wissen: [],            // [{art, bezeichnung, freigegeben}]
    standorte: [],         // [{name, adresse}]
    rollen: [],            // [{name, rolle}]
    eskalation: [],        // [{anlass, ziel, weg}]
    regeln: [],            // [{text}]
    tools: {}              // profilKey -> {toolKey: {recht, freigabe}}
  };
  var currentKey = null;

  function $(id) { return document.getElementById(id); }
  function el(tag, text, props) {
    var n = document.createElement(tag);
    if (text != null) n.textContent = text;
    for (var k in (props || {})) n[k] = props[k];
    return n;
  }
  function rerun() { if (typeof window.runOnboardingPipeline === "function") window.runOnboardingPipeline(); }
  function profil() { return currentKey ? SP.PROFILE[currentKey] : null; }

  // ---------- Einstieg ----------
  function setEntry(mode) {
    state.entry = mode === "erweitert" ? "erweitert" : "einfach";
    document.body.classList.toggle("entry-einfach", state.entry === "einfach");
    document.body.classList.toggle("entry-erweitert", state.entry === "erweitert");
    var r = $("entry-" + state.entry); if (r) r.checked = true;
    var hint = $("entry-hint");
    if (hint) hint.textContent = state.entry === "einfach"
      ? "Einfach: Betrieb, Standort, Öffnungszeiten, häufige Anliegen, Rückrufteam und Kalender-Modus. Keine externen Zugriffe nötig. Sie können jederzeit auf „Erweitert“ wechseln – Ihre Eingaben bleiben erhalten."
      : "Erweitert: zusätzlich Leistungen, Pflichtfragen je Anrufgrund, Sprachstil, Wissensquellen, Standorte, Rollen, Eskalation sowie Kalender- und Tool-Rechte. Schutzregeln bleiben unverändert.";
    rerun();
  }

  // ---------- generischer Zeilen-Editor ----------
  // fields: [{name, label, type: "text"|"select"|"checkbox", options: [[value,label]], max}]
  function rowEditor(containerId, list, fields, addLabel, schutz) {
    var box = $(containerId); if (!box) return;
    box.textContent = "";
    list.forEach(function (item, idx) {
      var row = el("div"); row.className = "erw-row"; row.setAttribute("role", "group");
      row.setAttribute("aria-label", addLabel.replace(/ hinzufügen$/, "") + " " + (idx + 1));
      fields.forEach(function (f) {
        var id = containerId + "-" + idx + "-" + f.name;
        var wrap = el("label"); wrap.className = "erw-field"; wrap.htmlFor = id;
        wrap.appendChild(el("span", f.label));
        var input;
        if (f.type === "select") {
          input = el("select");
          f.options.forEach(function (o) { input.appendChild(el("option", o[1], { value: o[0] })); });
          input.value = item[f.name] != null ? item[f.name] : f.options[0][0];
          item[f.name] = input.value;
          input.addEventListener("change", function () { item[f.name] = input.value; rerun(); });
        } else if (f.type === "checkbox") {
          input = el("input", null, { type: "checkbox", checked: !!item[f.name] });
          input.addEventListener("change", function () { item[f.name] = input.checked; rerun(); });
        } else {
          input = el("input", null, { type: "text", value: item[f.name] || "", maxLength: f.max || 160 });
          input.addEventListener("input", function () { item[f.name] = input.value; rerun(); });
        }
        input.id = id;
        if (schutz && f.type === "text") input.dataset.schutz = "1";
        wrap.appendChild(input); row.appendChild(wrap);
      });
      var rm = el("button", "Entfernen", { type: "button", className: "erw-btn erw-rm" });
      rm.setAttribute("aria-label", "Zeile " + (idx + 1) + " entfernen");
      rm.addEventListener("click", function () { list.splice(idx, 1); rowEditor(containerId, list, fields, addLabel, schutz); rerun(); });
      row.appendChild(rm);
      box.appendChild(row);
    });
    var add = el("button", addLabel, { type: "button", className: "erw-btn" });
    add.id = containerId + "-add";
    add.addEventListener("click", function () { list.push({}); rowEditor(containerId, list, fields, addLabel, schutz); rerun(); });
    box.appendChild(add);
  }

  // ---------- Profilabhängige Bereiche ----------
  function renderAnliegen() {
    var box = $("anliegen-box"); if (!box) return; box.textContent = "";
    var p = profil(); if (!p) { box.appendChild(el("p", "Kein Gesprächsprofil für diese Vorlage.")); return; }
    if (!state.anliegen[p.key]) state.anliegen[p.key] = p.anrufgruende.slice(0, 3);
    p.anrufgruende.forEach(function (g, i) {
      var l = el("label"); l.className = "check-row";
      var c = el("input", null, { type: "checkbox", checked: state.anliegen[p.key].indexOf(g) !== -1, value: g, id: "anl-" + i });
      c.addEventListener("change", function () {
        var a = state.anliegen[p.key];
        if (c.checked && a.indexOf(g) === -1) a.push(g);
        if (!c.checked) state.anliegen[p.key] = a.filter(function (x) { return x !== g; });
        renderZusatz(); rerun();
      });
      l.appendChild(c); l.appendChild(el("span", g)); box.appendChild(l);
    });
  }

  function renderZusatz() {
    var p = profil();
    var gruende = p ? (state.anliegen[p.key] || p.anrufgruende) : [];
    var fixed = $("pflicht-fix"); if (fixed) {
      fixed.textContent = "";
      if (p) p.pflichtfragen.forEach(function (q) { fixed.appendChild(el("li", q)); });
    }
    var opts = gruende.length ? gruende.map(function (g) { return [g, g]; }) : [["", "Erst häufige Anliegen wählen"]];
    rowEditor("zusatz-box", state.zusatzfragen, [
      { name: "anrufgrund", label: "Anrufgrund", type: "select", options: opts },
      { name: "frage", label: "Zusätzliche Pflichtfrage", type: "text", max: 160 }
    ], "Pflichtfrage hinzufügen", true);
  }

  function renderEskalation() {
    var p = profil();
    var fixed = $("eskalation-fix"); if (fixed) {
      fixed.textContent = "";
      if (p) p.uebergabe.forEach(function (u) { fixed.appendChild(el("li", u + " (fest, nicht abschaltbar)")); });
    }
    var opts = (p ? p.anrufgruende : []).map(function (g) { return [g, g]; }).concat([["Wunsch nach bestimmter Person", "Wunsch nach bestimmter Person"]]);
    rowEditor("eskalation-box", state.eskalation, [
      { name: "anlass", label: "Zusätzlicher Anlass", type: "select", options: opts },
      { name: "ziel", label: "Ziel (Person, Rolle oder Team)", type: "text", max: 120 },
      { name: "weg", label: "Weg", type: "select", options: [["rueckruf", "Rückrufbitte mit Vorrang"], ["weiterleiten", "Weiterleiten (wenn Telefonie freigegeben)"]] }
    ], "Eskalation hinzufügen", true);
  }

  function renderSchutz() {
    var box = $("schutz-fix"); if (!box) return; box.textContent = "";
    var p = profil();
    var base = ["KI-Hinweis in jeder Begrüßung", "Bei Lebensgefahr Hinweis auf 112", "Keine Zusage ohne erfolgreiche Aktion in einem angebundenen System"];
    base.concat(p ? p.grenzen : []).forEach(function (g) { box.appendChild(el("li", g)); });
  }

  function renderTools() {
    var box = $("tools-box"); if (!box) return; box.textContent = "";
    var p = profil(); if (!p) return;
    var t = state.tools[p.key] = state.tools[p.key] || {};
    p.tools.forEach(function (tool) {
      var s = t[tool.key] = t[tool.key] || { recht: "aus", freigabe: false };
      var card = el("div"); card.className = "erw-tool"; card.id = "tool-" + tool.key;
      var head = el("div"); head.className = "erw-tool-head";
      head.appendChild(el("strong", tool.label + (tool.optional ? " (optional)" : "")));
      head.appendChild(el("span", tool.status === "intern_vorbereitet" ? "intern vorbereitet – Zustellung noch nicht automatisiert" : "nicht angebunden", { className: "erw-badge" }));
      card.appendChild(head);
      [["Was bringt es?", tool.nutzen], ["Was braucht es?", tool.braucht], ["Höchstes Recht", tool.maxRecht === "schreiben" ? "Lesen oder Schreiben" : "Nur Lesen"], ["Bei Fehlern", tool.beiFehler]].forEach(function (r) {
        var d = el("div"); d.className = "erw-tool-row"; d.appendChild(el("b", r[0] + " ")); d.appendChild(document.createTextNode(r[1])); card.appendChild(d);
      });
      var lab = el("label", null, { htmlFor: "tool-recht-" + tool.key }); lab.className = "erw-field";
      lab.appendChild(el("span", "Recht für den Assistenten"));
      var sel = el("select"); sel.id = "tool-recht-" + tool.key;
      [["aus", "Aus (Standard)"], ["lesen", "Nur lesen"]].concat(tool.maxRecht === "schreiben" ? [["schreiben", "Lesen und schreiben"]] : [])
        .forEach(function (o) { sel.appendChild(el("option", o[1], { value: o[0] })); });
      sel.value = s.recht;
      sel.addEventListener("change", function () { s.recht = sel.value; renderTools(); rerun(); });
      lab.appendChild(sel); card.appendChild(lab);
      if (s.recht === "schreiben") {
        var fl = el("label"); fl.className = "check-row";
        var fc = el("input", null, { type: "checkbox", checked: s.freigabe, id: "tool-freigabe-" + tool.key });
        fc.addEventListener("change", function () { s.freigabe = fc.checked; rerun(); });
        fl.appendChild(fc); fl.appendChild(el("span", "Gesonderte Schreibfreigabe des Betriebs liegt schriftlich vor."));
        card.appendChild(fl);
      }
      box.appendChild(card);
    });
  }

  function renderStatic() {
    rowEditor("leistungen-box", state.leistungen, [{ name: "text", label: "Leistung", type: "text", max: 120 }], "Leistung hinzufügen", true);
    rowEditor("wissen-box", state.wissen, [
      { name: "art", label: "Art", type: "select", options: [["website", "Website"], ["faq", "Fragen & Antworten"], ["karte", "Speisekarte / Sortiment"], ["preisliste", "Preisliste"], ["dokument", "Dokument"]] },
      { name: "bezeichnung", label: "Bezeichnung oder Adresse", type: "text", max: 200 },
      { name: "freigegeben", label: "Vom Betrieb für Auskünfte freigegeben", type: "checkbox" }
    ], "Wissensquelle hinzufügen", true);
    rowEditor("standorte-box", state.standorte, [
      { name: "name", label: "Standort / Filiale", type: "text", max: 80 },
      { name: "adresse", label: "Adresse", type: "text", max: 160 }
    ], "Standort hinzufügen", false);
    rowEditor("rollen-box", state.rollen, [
      { name: "name", label: "Name oder Funktion", type: "text", max: 80 },
      // Geringste Rechte zuerst: neue Rolle startet als "Nur lesen", Owner/Admin muss bewusst gewählt werden
      { name: "rolle", label: "Rolle", type: "select", options: [["leser", "Nur lesen"], ["bearbeiter", "Bearbeiter"], ["owner", "Owner / Admin"]] }
    ], "Rolle hinzufügen", false);
    rowEditor("regeln-box", state.regeln, [{ name: "text", label: "Eigene Regel (ergänzt, ersetzt keine Schutzregel)", type: "text", max: 200 }], "Regel hinzufügen", true);
    var a = $("style-anrede"), t = $("style-ton");
    if (a) { a.value = state.sprachstil.anrede; a.addEventListener("change", function () { state.sprachstil.anrede = a.value; rerun(); }); }
    if (t) { t.value = state.sprachstil.ton; t.addEventListener("change", function () { state.sprachstil.ton = t.value; rerun(); }); }
    var loc = $("ob-location"), cb = $("ob-callback-team");
    if (loc) loc.addEventListener("input", function () { state.location = loc.value; rerun(); });
    if (cb) cb.addEventListener("input", function () { state.callbackTeam = cb.value; rerun(); });
    ["einfach", "erweitert"].forEach(function (m) { var r = $("entry-" + m); if (r) r.addEventListener("change", function () { if (r.checked) setEntry(m); }); });
  }

  // Wird bei jedem Profilwechsel aus onboarding.html aufgerufen.
  function onProfile(key) {
    currentKey = key || null;
    renderAnliegen(); renderZusatz(); renderEskalation(); renderSchutz(); renderTools();
  }

  // Prüft und sammelt alle Angaben. Aufruf aus runOnboardingPipeline().
  function collect() {
    var errors = [], warnings = [], verstoesse = [];
    document.querySelectorAll("[data-schutz]").forEach(function (inp) {
      var hits = SP.regelVerletztSchutz(inp.value);
      inp.setAttribute("aria-invalid", hits.length ? "true" : "false");
      if (hits.length) verstoesse.push({ feld: inp.id, muster: hits });
    });
    if (verstoesse.length) errors.push("CUSTOM_RULE_CONFLICTS_PROTECTION");
    if (state.eskalation.some(function (e) { return !String(e.ziel || "").trim(); })) errors.push("ESCALATION_TARGET_MISSING");
    if (state.zusatzfragen.some(function (z) { return !z.anrufgrund; })) errors.push("EXTRA_QUESTION_WITHOUT_REASON");
    if (state.rollen.length && !state.rollen.some(function (r) { return r.rolle === "owner"; })) warnings.push("ROLE_OWNER_MISSING");
    if (state.wissen.some(function (w) { return !w.freigegeben; })) warnings.push("KNOWLEDGE_SOURCE_NOT_APPROVED");

    var p = profil(), tools = [];
    if (p) {
      var t = state.tools[p.key] || {};
      p.tools.forEach(function (tool) {
        var s = t[tool.key] || { recht: "aus", freigabe: false };
        if (s.recht === "schreiben" && !s.freigabe) errors.push("TOOL_WRITE_WITHOUT_APPROVAL");
        if (s.recht !== "aus" && tool.status === "nicht_angebunden") warnings.push("TOOL_NOT_CONNECTED");
        tools.push({ key: tool.key, label: tool.label, requested: s.recht, write_approval: s.recht === "schreiben" ? !!s.freigabe : false,
          status: tool.status, effective: tool.status === "intern_vorbereitet" && s.recht !== "aus" ? "vorbereitet" : "aus" });
      });
    }
    var dedupe = function (a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); };
    var msg = $("erw-status");
    if (msg) {
      msg.textContent = verstoesse.length ? "Eine oder mehrere eigene Angaben widersprechen einer Schutzregel (" + dedupe([].concat.apply([], verstoesse.map(function (v) { return v.muster; }))).join(", ") + "). Bitte umformulieren – Schutzregeln lassen sich nicht abschalten." : "";
    }
    var clean = function (list, keys) { return list.map(function (x) { var o = {}; keys.forEach(function (k) { o[k] = typeof x[k] === "string" ? x[k].trim() : x[k]; }); return o; }).filter(function (o) { return keys.some(function (k) { return o[k] !== "" && o[k] != null && o[k] !== false; }); }); };
    return {
      errors: dedupe(errors), warnings: dedupe(warnings),
      entry: state.entry,
      simple: { location: state.location.trim() || null, callback_team: state.callbackTeam.trim() || null, frequent_concerns: p ? (state.anliegen[p.key] || []) : [] },
      advanced: {
        services: clean(state.leistungen, ["text"]).map(function (x) { return x.text; }),
        extra_required_questions: clean(state.zusatzfragen, ["anrufgrund", "frage"]).filter(function (z) { return z.frage; }),
        speaking_style: { address: state.sprachstil.anrede, tone: state.sprachstil.ton },
        knowledge_sources: clean(state.wissen, ["art", "bezeichnung", "freigegeben"]).filter(function (w) { return w.bezeichnung; }),
        locations: clean(state.standorte, ["name", "adresse"]),
        roles: clean(state.rollen, ["name", "rolle"]).filter(function (r) { return r.name; }),
        escalation_extra: clean(state.eskalation, ["anlass", "ziel", "weg"]).filter(function (e) { return e.ziel; }),
        escalation_fixed: p ? p.uebergabe : [],
        custom_rules: clean(state.regeln, ["text"]).map(function (x) { return x.text; }),
        protection_rules_locked: p ? p.grenzen : [],
        tool_rights: tools
      },
      violations: verstoesse
    };
  }

  window.SYNC_ERW = { setEntry: setEntry, onProfile: onProfile, collect: collect, init: function () { renderStatic(); setEntry(state.entry); } };
})();
