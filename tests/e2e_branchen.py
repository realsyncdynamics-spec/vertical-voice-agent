"""Browser-Test (Playwright, Chromium) für Gesprächsprofile, Betriebsarten und Branchen-Landingpages.

Ausführen im Repo-Wurzelverzeichnis:
    python3 -m http.server 8080 &   # oder Port per VVA_BASE anpassen
    python3 tests/e2e_branchen.py
Kein Netz außer localhost, keine Telefonie, keine Integration.
"""
import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = os.environ.get("VVA_BASE", "http://localhost:8080")
SLUGS = ["handwerk", "arztpraxis", "kanzlei", "pizza", "metzgerei", "baeckerei"]
WIDTHS = [375, 390, 768, 1024, 1280, 1920]
results = []


def check(name, cond, info=""):
    results.append((name, bool(cond), info))
    print(("PASS" if cond else "FAIL"), "-", name, ("" if cond else info))


def record(page):
    return json.loads(page.locator("#json-preview").text_content())


with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    # --- Handwerk-Pilot im bestehenden Onboarding ---
    page.goto(f"{BASE}/onboarding.html")
    page.wait_for_selector("#prof-handwerk")
    check("Onboarding lädt ohne JS-Fehler", not errors, "; ".join(errors))
    check("Handwerk ist Standardprofil", page.locator("#prof-handwerk").get_attribute("aria-pressed") == "true")
    detail = page.locator("#profile-detail").text_content()
    for w in ["Gewerk", "Einsatzort", "Dringlichkeit", "Gasgeruch", "Festpreis"]:
        check(f"Handwerk-Profil zeigt „{w}“", w in detail)
    for w in ["Gut lösbar", "Fehlercode", "Erst mit Anbindung oder menschlicher Bestätigung", "Notdiensteinsatz versprechen"]:
        check(f"Handwerk-Profil zeigt Abgrenzung „{w}“", w in detail)
    check("drei Handwerk-Testfälle angezeigt", page.locator("#profile-detail .smoke-item").count() == 3)

    # Fiktive Betriebsdaten eintragen
    page.fill("#ob-name", "SHK Testbetrieb Musterstadt")
    page.fill("#ob-handoff", "Bereitschaft (Testnummer) +49 3679 0000999")
    page.fill("#ob-system-admin", "Büro, Frau Test")
    r = record(page)
    om = r["operating_mode"]
    check("Standard-Betriebsart = anfrage (gewünscht und wirksam)", om["requested"] == "anfrage" and om["effective"] == "anfrage", om)
    check("Export enthält Gesprächsprofil handwerk (pilot)", r.get("conversation_profile") == "handwerk" and r.get("conversation_profile_status") == "pilot")
    check("Rückfallweg im Export", "Rückrufbitte" in om["fallback"])
    check("KI-Hinweis bleibt aktiv", r["compliance_flags"]["ai_disclosure_enabled"] is True and "KI" in r["greeting"])

    # Lesen: als nicht angebunden gekennzeichnet, wirksam bleibt Anfrage
    page.check("#mode-lesen")
    page.select_option("#ob-system", "google_calendar")
    om = record(page)["operating_mode"]
    status = page.locator("#mode-status").text_content()
    check("Lesen + Google: wirksam bleibt anfrage", om["requested"] == "lesen" and om["effective"] == "anfrage" and om["system_connected"] is False, om)
    check("Lesen: Warnung „nicht angebunden“ sichtbar", "nicht angebunden" in status, status)
    check("Systemliste kennzeichnet Google als nicht angebunden", "nicht angebunden" in page.locator("#ob-system option[value=google_calendar]").text_content())

    # Buchen ohne Freigabe → Fehler, Status pausiert
    page.check("#mode-buchen")
    r = record(page)
    check("Buchen ohne schriftliche Freigabe → BOOKING_WITHOUT_WRITTEN_APPROVAL", "BOOKING_WITHOUT_WRITTEN_APPROVAL" in r["validation_errors"], r["validation_errors"])
    check("Buchen ohne Freigabe → paused, keine Werkzeuge", r["effective_status"] == "paused" and r["enabled_tools"] == [])
    page.check("#chk-booking-approval")
    r = record(page)
    check("Buchen mit Freigabe, aber ohne Integration → wirksam anfrage", r["operating_mode"]["effective"] == "anfrage" and "BOOKING_WITHOUT_WRITTEN_APPROVAL" not in r["validation_errors"], r["operating_mode"])
    page.select_option("#ob-system", "keins")
    check("Buchen ohne System → MODE_REQUIRES_SYSTEM", "MODE_REQUIRES_SYSTEM" in record(page)["validation_errors"])
    page.check("#mode-anfrage")
    page.uncheck("#chk-booking-approval")
    check("zurück auf Anfrage: keine Betriebsart-Fehler", not [e for e in record(page)["validation_errors"] if e in ("BOOKING_WITHOUT_WRITTEN_APPROVAL", "MODE_REQUIRES_SYSTEM")])

    # Protokoll-Download enthält Betriebsart
    with page.expect_download() as dl:
        page.evaluate("downloadProtocol()")
    md = open(dl.value.path(), encoding="utf-8").read()
    check("Onboarding-Protokoll enthält Gesprächsprofil und Betriebsart", "Gesprächsprofil:** handwerk" in md and "Betriebsart:** gewünscht `anfrage`" in md)

    # --- Weitere Profile: Vorlage, nicht live; Pizza/Bäckerei auf Gastronomie-Vorlage ---
    for k, tpl in [("pizza", "gastronomy"), ("baeckerei", "gastronomy"), ("metzgerei", "butcher"), ("arztpraxis", "medical_practice"), ("kanzlei", "law_office")]:
        page.goto(f"{BASE}/onboarding.html?profil={k}")
        page.wait_for_selector(f"#prof-{k}")
        r = record(page)
        check(f"?profil={k} → Branche {tpl}, Status template_not_live", r["template"] == tpl and r["conversation_profile"] == k and r["conversation_profile_status"] == "template_not_live", (r["template"], r.get("conversation_profile")))
    # Branchen-Button ohne eigenes Profil (KFZ)
    page.click("#btn-auto_repair")
    check("KFZ ohne eigenes Profil → Hinweis statt Profil", "noch kein eigenes Gesprächsprofil" in page.locator("#profile-detail").text_content())
    # Wechsel zurück auf Handwerk-Button setzt Pilotprofil
    page.click("#btn-trades")
    check("Handwerk-Button → Profil handwerk", record(page).get("conversation_profile") == "handwerk")

    # --- Landingpage-Vorlage: 6 Branchen × 2 Varianten aus einer Datei ---
    headlines = set()
    for k in SLUGS:
        for v in ["a", "b"]:
            page.goto(f"{BASE}/branchen/vorlage.html?profil={k}&variante={v}")
            page.wait_for_selector("#seite:not([hidden])")
            h = page.locator("#headline").text_content()
            headlines.add(h)
            check(f"Landingpage {k}/{v} zeigt Abgrenzung", page.locator("#gut li").count() >= 1 and page.locator("#spaeter li").count() >= 1)
            ok = page.locator("#szenarien .card").count() == 3 and page.locator("#faq details").count() >= 3 and page.locator("#cta").text_content()
            check(f"Landingpage {k}/{v} vollständig", ok)
            check(f"Landingpage {k}/{v} trägt noindex und Entwurfshinweis",
                  page.locator('meta[name=robots]').get_attribute("content").startswith("noindex") and "Entwurf" in page.locator(".draft").text_content())
    check("12 unterschiedliche Headlines", len(headlines) == 12, len(headlines))
    page.goto(f"{BASE}/branchen/vorlage.html?profil=gibtsnicht")
    check("unbekanntes Profil → Fehlerhinweis", page.locator("#fehler").is_visible())
    page.goto(f"{BASE}/branchen/index.html")
    check("Übersicht listet 6 Branchen mit je 2 Varianten", page.locator("#liste tr").count() == 6 and page.locator("#liste a").count() == 12)
    page.goto(f"{BASE}/branchen/vorlage.html?profil=handwerk&variante=a")
    page.click("#cta-onb")
    page.wait_for_selector("#prof-handwerk")
    check("CTA „Onboarding öffnen“ führt ins bestehende Onboarding mit Profil", "onboarding.html?profil=handwerk" in page.url)

    # --- Kein seitliches Scrollen ---
    for path in ["onboarding.html?profil=handwerk", "branchen/vorlage.html?profil=handwerk&variante=a", "branchen/index.html"]:
        for w in WIDTHS:
            page.set_viewport_size({"width": w, "height": 900})
            page.goto(f"{BASE}/{path}")
            page.wait_for_timeout(150)
            sw = page.evaluate("document.documentElement.scrollWidth")
            check(f"kein seitliches Scrollen {path} @ {w}px", sw <= w, f"scrollWidth={sw}")

    check("keine JS-Fehler im gesamten Lauf", not errors, "; ".join(errors[:5]))
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} bestanden")
sys.exit(1 if failed else 0)
