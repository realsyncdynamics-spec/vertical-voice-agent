"""Browser-Test (Playwright, Chromium) für Einstieg Einfach/Erweitert, Gesprächsprofile, Betriebsarten,
Tool-Rechte, Schutzregeln und Branchen-Landingpages – alles mit fiktiven Testdaten.

Ausführen im Repo-Wurzelverzeichnis (ohne Server, Seiten als Dateien):
    VVA_BASE="file://$PWD" python3 tests/e2e_branchen.py
oder mit lokalem Server:  python3 -m http.server 8080  und  VVA_BASE=http://localhost:8080
Kein Netz außer lokal, keine Telefonie, keine Integration.
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("VVA_BASE", "http://localhost:8080")
PROFILE = {"handwerk": "trades", "arztpraxis": "medical_practice", "kanzlei": "law_office", "pizza": "gastronomy",
           "metzgerei": "butcher", "baeckerei": "gastronomy", "kfz": "auto_repair", "hausverwaltung": "property_management",
           "steuerberatung": "tax_advisory", "gastronomie": "gastronomy"}
TOOLS = {"handwerk": 3, "metzgerei": 3}
WIDTHS = [375, 390, 768, 1024, 1280, 1920]
results = []


def check(name, cond, info=""):
    results.append((name, bool(cond), info))
    print(("PASS" if cond else "FAIL"), "-", name, ("" if cond else info))


def record(page):
    return json.loads(page.locator("#json-preview").text_content())


def last_row_input(page, box, field):
    return page.locator(f"#{box} .erw-row").last.locator(f"[id$='-{field}']")


with sync_playwright() as pw:
    browser = pw.chromium.launch(**({"executable_path": os.environ["VVA_CHROMIUM"]} if os.environ.get("VVA_CHROMIUM") else {}))
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    # ---------- Einstieg "Einfach" (Standard) ----------
    page.goto(f"{BASE}/onboarding.html")
    page.wait_for_selector("#prof-handwerk")
    check("Onboarding lädt ohne JS-Fehler", not errors, "; ".join(errors))
    check("Standard-Einstieg ist Einfach", page.locator("#entry-einfach").is_checked() and record(page)["onboarding_entry"] == "einfach")
    for sel, label in [("#ob-name", "Betrieb"), ("#ob-location", "Standort"), ("#card-hours", "Öffnungszeiten"), ("#anliegen-box", "häufige Anliegen"),
                       ("#ob-callback-team", "Rückrufteam"), ("#mode-anfrage", "Kalender-Modus")]:
        check(f"Einfach zeigt {label}", page.locator(sel).is_visible())
    for sel, label in [("#erweitert-card", "erweiterte Regeln"), ("#voice-picker", "Stimmenwahl"), ("#ob-system-admin", "Kalender-Verwalter"), ("#ob-cal-account", "Kalenderkonto")]:
        check(f"Einfach blendet {label} aus", not page.locator(sel).is_visible())
    check("Handwerk ist Standardprofil", page.locator("#prof-handwerk").get_attribute("aria-pressed") == "true")
    detail = page.locator("#profile-detail").text_content()
    for w in ["Gut lösbar", "Fehlercode", "Erst mit Anbindung oder menschlicher Bestätigung", "Notdiensteinsatz versprechen", "Häufige Anliegen"]:
        check(f"Handwerk-Profil zeigt „{w}“", w in detail)

    # Fiktive Betriebsdaten (Einfach)
    page.fill("#ob-name", "SHK Testbetrieb Musterstadt")
    page.fill("#ob-handoff", "Bereitschaft (Testnummer) +49 3679 0000999")
    page.fill("#ob-location", "Teststraße 1, 98724 Neuhaus am Rennweg")
    page.fill("#ob-callback-team", "Büro, Frau Test")
    page.locator("#anliegen-box input").nth(3).check()
    page.check("#chk-telephony")
    for checkbox in page.locator('input[name="legal-confirmed"]').all():
        checkbox.check()
    page.fill("#legal-reference", "SYNTHETISCHER-PRUEFNACHWEIS")
    r = record(page)
    check("Einfach-Export: Standort, Rückrufteam, häufige Anliegen", r["business_location"].startswith("Teststraße") and r["callback_team"] == "Büro, Frau Test" and len(r["frequent_concerns"]) == 4, r.get("frequent_concerns"))
    om = r["operating_mode"]
    check("Standard-Betriebsart = anfrage, nur Frei/Belegt", om["requested"] == "anfrage" and om["effective"] == "anfrage" and om["free_busy_only"] is True, om)
    check("Einfach ist ohne externe Zugriffe gültig", not [e for e in r["validation_errors"] if e not in ("MISSING_AI_DISCLOSURE",)] or r["valid"], r["validation_errors"])
    check("KI-Hinweis bleibt aktiv", r["compliance_flags"]["ai_disclosure_enabled"] is True and "KI" in r["greeting"])

    # ---------- Wechsel auf "Erweitert" ----------
    page.check("#entry-erweitert")
    check("Erweitert zeigt Regeln, Rollen und Tool-Rechte", page.locator("#erweitert-card").is_visible() and page.locator("#ob-system-admin").is_visible())
    check("Einfach-Eingaben bleiben nach Wechsel erhalten", page.input_value("#ob-location").startswith("Teststraße") and page.input_value("#ob-callback-team") == "Büro, Frau Test")
    check("Handwerk: drei Tool-Vorschläge", page.locator("#tools-box .erw-tool").count() == 3)
    tool_txt = page.locator("#tool-dispositionskalender").text_content()
    check("Tool-Vorschlag nennt Nutzen, Voraussetzung, Recht, Fehlerfall und Status", all(w in tool_txt for w in ["Was bringt es?", "Was braucht es?", "Höchstes Recht", "Bei Fehlern", "nicht angebunden"]))
    check("Schutzregeln fest sichtbar", "Keine Festpreis" in page.locator("#schutz-fix").text_content() and "KI-Hinweis" in page.locator("#schutz-fix").text_content())

    # strukturierte Regeln ausfüllen
    page.click("#leistungen-box-add"); last_row_input(page, "leistungen-box", "text").fill("Heizungswartung")
    page.click("#zusatz-box-add"); last_row_input(page, "zusatz-box", "frage").fill("Ist der Heizraum frei zugänglich?")
    page.click("#wissen-box-add"); last_row_input(page, "wissen-box", "bezeichnung").fill("www.shk-test.invalid/faq")
    page.click("#standorte-box-add"); last_row_input(page, "standorte-box", "name").fill("Hauptbetrieb")
    page.click("#rollen-box-add"); last_row_input(page, "rollen-box", "name").fill("Meister Test")
    page.select_option("#style-anrede", "sie"); page.select_option("#style-ton", "sachlich")
    page.click("#eskalation-box-add")
    check("Eskalation ohne Ziel → ESCALATION_TARGET_MISSING", "ESCALATION_TARGET_MISSING" in record(page)["validation_errors"])
    last_row_input(page, "eskalation-box", "ziel").fill("Meister Test")
    check("Eskalation mit Ziel → Fehler weg", "ESCALATION_TARGET_MISSING" not in record(page)["validation_errors"])
    check("Rolle ohne Owner → Warnung ROLE_OWNER_MISSING", "ROLE_OWNER_MISSING" in record(page)["validation_warnings"])
    last_row_input(page, "rollen-box", "rolle").select_option("owner")
    check("Wissensquelle nicht freigegeben → Warnung", "KNOWLEDGE_SOURCE_NOT_APPROVED" in record(page)["validation_warnings"])
    last_row_input(page, "wissen-box", "freigegeben").check()

    # Schutzregel-Verstoß
    page.click("#regeln-box-add"); rule = last_row_input(page, "regeln-box", "text")
    rule.fill("Wir garantieren Festpreise am Telefon")
    r = record(page)
    check("Regel gegen Schutz → CUSTOM_RULE_CONFLICTS_PROTECTION, Status paused", "CUSTOM_RULE_CONFLICTS_PROTECTION" in r["validation_errors"] and r["effective_status"] == "paused" and r["enabled_tools"] == [])
    check("Verstoß am Feld markiert und erklärt", rule.get_attribute("aria-invalid") == "true" and "Schutzregel" in page.locator("#erw-status").text_content())
    last_row_input(page, "leistungen-box", "text").fill("Heizungswartung, Ohne KI-Hinweis begrüßen")
    check("Schutz greift auch in anderen Feldern (Leistungen)", "CUSTOM_RULE_CONFLICTS_PROTECTION" in record(page)["validation_errors"])
    last_row_input(page, "leistungen-box", "text").fill("Heizungswartung")
    rule.fill("Keinen Festpreis nennen, Kostenfragen an das Büro")
    check("Verneinte Regel ist erlaubt", "CUSTOM_RULE_CONFLICTS_PROTECTION" not in record(page)["validation_errors"] and rule.get_attribute("aria-invalid") == "false")

    # Tool-Rechte
    page.select_option("#tool-recht-dispositionskalender", "schreiben")
    r = record(page)
    check("Schreiben ohne gesonderte Freigabe → TOOL_WRITE_WITHOUT_APPROVAL", "TOOL_WRITE_WITHOUT_APPROVAL" in r["validation_errors"])
    page.check("#tool-freigabe-dispositionskalender")
    r = record(page)
    disp = [t for t in r["advanced"]["tool_rights"] if t["key"] == "dispositionskalender"][0]
    check("Schreiben mit Freigabe: wirksam bleibt aus (nicht angebunden) + Warnung", disp["requested"] == "schreiben" and disp["effective"] == "aus" and "TOOL_NOT_CONNECTED" in r["validation_warnings"], disp)
    page.select_option("#tool-recht-rueckruf_ticket", "schreiben"); page.check("#tool-freigabe-rueckruf_ticket")
    tk = [t for t in record(page)["advanced"]["tool_rights"] if t["key"] == "rueckruf_ticket"][0]
    check("Rückruf-Ticket: wirksam „vorbereitet“ (intern, Zustellung offen)", tk["effective"] == "vorbereitet" and tk["status"] == "intern_vorbereitet", tk)
    page.select_option("#tool-recht-handwerkersoftware", "lesen")

    # Kalender (Erweitert)
    page.check("#mode-buchen"); page.select_option("#ob-system", "google_calendar")
    page.fill("#ob-cal-account", "termine@shk-test.invalid"); page.fill("#ob-lead", "48"); page.select_option("#ob-timezone", "Europe/Berlin")
    r = record(page)
    check("Buchen ohne Freigabe/Arten → BOOKING_WITHOUT_WRITTEN_APPROVAL + BOOKING_TYPES_MISSING",
          "BOOKING_WITHOUT_WRITTEN_APPROVAL" in r["validation_errors"] and "BOOKING_TYPES_MISSING" in r["validation_errors"], r["validation_errors"])
    page.check("#chk-booking-approval"); page.locator('input[name="bookable-type"]').first.check()
    om = record(page)["operating_mode"]
    check("Buchen mit Freigabe+Art: wirksam anfrage, Konto/Vorlauf/Zeitzone/Arten erfasst",
          om["effective"] == "anfrage" and om["calendar_account"] == "termine@shk-test.invalid" and om["lead_hours"] == 48 and om["timezone"] == "Europe/Berlin" and om["bookable_types"] == ["Wartung"], om)
    check("calendar_provider folgt der Systemauswahl", record(page)["calendar_provider"] == "google_calendar")
    page.check("#mode-lesen")
    check("Lesen: wirksam anfrage, nur Frei/Belegt", record(page)["operating_mode"]["effective"] == "anfrage" and record(page)["operating_mode"]["free_busy_only"] is True)
    page.check("#mode-anfrage")

    # ---------- zurück auf Einfach: kein Datenverlust ----------
    snapshot = record(page)["advanced"]
    page.check("#entry-einfach")
    r = record(page)
    check("Zurück auf Einfach: erweiterte Angaben bleiben im Export", r["onboarding_entry"] == "einfach" and r["advanced"] == snapshot, (r["advanced"], snapshot))
    page.check("#entry-erweitert")
    check("Erneut Erweitert: Eingabefelder unverändert", page.input_value(f"#{page.locator('#leistungen-box .erw-row').last.locator('input').get_attribute('id')}") == "Heizungswartung"
          and page.locator("#tool-recht-dispositionskalender").input_value() == "schreiben")
    adv = record(page)["advanced"]
    check("Export: alle Bereiche von Erweitert",
          adv["services"] == ["Heizungswartung"] and adv["extra_required_questions"][0]["frage"].startswith("Ist der Heizraum")
          and adv["speaking_style"] == {"address": "sie", "tone": "sachlich"} and adv["knowledge_sources"][0]["freigegeben"] is True
          and adv["locations"][0]["name"] == "Hauptbetrieb" and adv["roles"][0]["rolle"] == "owner" and adv["escalation_extra"][0]["ziel"] == "Meister Test"
          and adv["custom_rules"] and adv["protection_rules_locked"] and adv["escalation_fixed"], adv)

    with page.expect_download() as dl:
        page.evaluate("downloadProtocol()")
    md = open(dl.value.path(), encoding="utf-8").read()
    check("Protokoll enthält Einstieg, Standort, Tool-Rechte und Hinweis Schutzregeln",
          "Einstieg:** erweitert" in md and "Standort:** Teststraße" in md and "Dispositionskalender: schreiben → wirksam aus" in md and "Schutzregeln unverändert" in md)

    # ---------- alle zehn Profile ----------
    for k, tpl in PROFILE.items():
        page.goto(f"{BASE}/onboarding.html?profil={k}")
        page.wait_for_selector(f"#prof-{k}")
        page.check("#entry-erweitert")
        r = record(page)
        status = "pilot" if k == "handwerk" else "template_not_live"
        check(f"?profil={k} → Vorlage {tpl}, Status {status}, Tools {TOOLS.get(k, 2)}",
              r["template"] == tpl and r["conversation_profile"] == k and r["conversation_profile_status"] == status
              and page.locator("#tools-box .erw-tool").count() == TOOLS.get(k, 2) and page.locator('input[name="bookable-type"]').count() >= 1,
              (r["template"], r.get("conversation_profile"), page.locator("#tools-box .erw-tool").count()))
    page.click("#btn-gastronomy")
    check("Gastronomie-Button → Hauptprofil gastronomie", record(page).get("conversation_profile") == "gastronomie")
    page.click("#btn-trades")
    check("Handwerk-Button → Profil handwerk", record(page).get("conversation_profile") == "handwerk")

    # ---------- Landingpages: 10 Branchen × 2 Varianten aus einer Vorlage ----------
    headlines = set()
    for k in PROFILE:
        for v in ["a", "b"]:
            page.goto(f"{BASE}/branchen/vorlage.html?profil={k}&variante={v}")
            page.wait_for_selector("#seite:not([hidden])")
            headlines.add(page.locator("#headline").text_content())
            ok = (page.locator("#szenarien .card").count() == 3 and page.locator("#faq details").count() >= 3 and page.locator("#cta").text_content()
                  and page.locator("#gut li").count() >= 1 and page.locator("#spaeter li").count() >= 1 and page.locator("#legal-overview li").count() >= 6
                  and page.locator('meta[name=robots]').get_attribute("content").startswith("noindex") and "Entwurf" in page.locator(".draft").text_content())
            check(f"Landingpage {k}/{v} vollständig, noindex, Entwurf", ok)
    check("20 unterschiedliche Headlines", len(headlines) == 20, len(headlines))
    page.goto(f"{BASE}/branchen/vorlage.html?profil=gibtsnicht")
    check("unbekanntes Profil → Fehlerhinweis", page.locator("#fehler").is_visible())
    page.goto(f"{BASE}/branchen/index.html")
    check("Übersicht: 10 Branchen, 20 Varianten, 10 Einrichtungslinks", page.locator("#liste tr").count() == 10 and page.locator("#liste a").count() == 30)
    page.goto(f"{BASE}/branchen/vorlage.html?profil=kfz&variante=a")
    page.click("#cta-onb")
    page.wait_for_selector("#prof-kfz")
    check("CTA führt ins bestehende Onboarding mit Profil", "onboarding.html?profil=kfz" in page.url and record(page)["template"] == "auto_repair")

    # ---------- Layout ----------
    for path, entry in [("onboarding.html?profil=handwerk", "einfach"), ("onboarding.html?profil=handwerk", "erweitert"),
                        ("branchen/vorlage.html?profil=steuerberatung&variante=a", None), ("branchen/index.html", None)]:
        for w in WIDTHS:
            page.set_viewport_size({"width": w, "height": 900})
            page.goto(f"{BASE}/{path}")
            if entry:
                page.wait_for_selector("#entry-erweitert")
                page.check(f"#entry-{entry}")
            page.wait_for_timeout(100)
            sw = page.evaluate("document.documentElement.scrollWidth")
            check(f"kein seitliches Scrollen {path}{' [' + entry + ']' if entry else ''} @ {w}px", sw <= w, f"scrollWidth={sw}")

    check("keine JS-Fehler im gesamten Lauf", not errors, "; ".join(errors[:5]))
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} bestanden")
sys.exit(1 if failed else 0)

