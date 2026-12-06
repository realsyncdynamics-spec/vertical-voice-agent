# SYNC Voice – Branchenprofile, Betriebsarten, Landingpage-Vorlage

> **ENTWURF – nicht freigegeben.** Stand 06.12.2026. Basis: `main` @ `cb16f29`.

## Abnahmestatus

| Bereich | Status |
|---|---|
| Handwerk / SHK – Gesprächsprofil im Onboarding | **Pilot**, implementiert und lokal getestet (Daten- und Browsertests) |
| Pizzeria, Bäckerei, Metzgerei, Arztpraxis, Kanzlei, Kfz/Autohaus, Hausverwaltung, Steuerberatung, Gastronomie | **Vorlagen**, implementiert und getestet, **keine Live-Freigabe** |
| Einstieg „Einfach“ / „Erweitert“ | Implementiert, lokal getestet. Wechsel ohne Datenverlust. Erweitert: Leistungen, Pflichtfragen je Anrufgrund, Sprachstil, Wissensquellen, Standorte, Rollen, Eskalation, Kalender- und Tool-Rechte als strukturierte Regeln; Schutzregeln nicht überschreibbar |
| Tool-Vorschläge je Branche | Implementiert: Nutzen, Voraussetzung, Lesen/Schreiben, Fehlerfall. **Kein Tool angebunden**; Rückruf-Ticket ist intern vorbereitet (D1), Zustellung an den Betrieb fehlt |
| Betriebsarten Anfrage / Lesen / Buchen | Implementiert. Wirksam ist immer **Anfrage/Rückruf**: Es ist kein Kalender, keine Praxis-/Kanzleisoftware, kein Bestellsystem und keine Inbox angebunden. |
| Landingpages (10 Branchen × 2 Varianten) | Entwürfe aus **einer** Vorlage (`branchen/vorlage.html`), `noindex`, nicht verlinkt von der Startseite |
| **Echter Telefonablauf** | **Nicht abgenommen.** Es gibt keine Pilotnummer, `TELEPHONY_ENABLED=false`. Es lief kein Live-Smoke mit xAI und kein echter Testanruf. Wie das Sprachmodell die Profile umsetzt, ist ungeprüft. |

Die Profile ändern das Telefon-Backend nicht. Der Worker nutzt weiterhin die Vorlagen aus `workers/vva-sip-webhook/migrations/0002_seed.sql`. Pizzeria und Bäckerei laufen dort über `gastronomy`. Damit Pflichtfragen und Abgrenzungen am Telefon wirken, braucht es einen eigenen Backend-Auftrag.

## Dateien

| Datei | Zweck |
|---|---|
| `branchen/onboarding-erweitert.js` | Einstieg Einfach/Erweitert, strukturierte Regeln, Schutzprüfung, Tool-Rechte (kein Framework, nur `textContent`) |
| `docs/hauptplattform-bestand-schnittstellen.md` | Bestand RealSyncDynamics.AI (nur lesend) und nötige Schnittstellen |
| `branchen/profile.js` | Einzige Datenquelle: Pflichtfragen, Anrufgründe, Rückfragen, Grenzen, Übergaben, „gut lösbar“ / „erst mit Anbindung“, 3 Testfälle, 2 Landingpage-Varianten je Branche, Betriebsarten, Systeme |
| `onboarding.html` | Erweitert, kein zweites Onboarding: Schritt 1b „Gesprächsprofil“, Schritt 2b „Betriebsart“. Export (JSON und Protokoll) mit `conversation_profile` und `operating_mode` |
| `branchen/vorlage.html`, `branchen/index.html` | Gemeinsame Landingpage-Vorlage und Übersicht |
| `tests/branchenprofile.test.mjs` | `node --test tests/branchenprofile.test.mjs`, ohne Netz |
| `tests/e2e_branchen.py` | Playwright/Chromium: `VVA_BASE="file://$PWD" python3 tests/e2e_branchen.py` (oder `VVA_BASE=http://localhost:8080`) |

## Testergebnisse (lokal, 06.12.2026)

| Suite | Ergebnis |
|---|---|
| `tests/branchenprofile.test.mjs`: 10 Profile, Owner-Abgrenzung, Tool-Vorschläge, Schutzregeln, 30 Testfälle gegen den echten `guard()` und echte Seed-Vorlagen, Mandantenprüfung Handwerk, 5 dokumentierte Befunde | 47/47 |
| `tests/e2e_branchen.py`: Einfach/Erweitert ohne Datenverlust, Schutzregeln, Tool-Rechte, Kalenderfelder, Betriebsarten, 10 Profile, 20 Landingpages, 6 Breiten in beiden Einstiegen, keine JS-Fehler (nur Chromium) | 107/107 |
| Regression `workers/vva-sip-webhook` (`npm test`, `test:mandant`) | 37/37, 9/9 |
| Regression `workers/vva-onboarding-import` | 32/32 |

**Nicht geprüft:** Firefox, WebKit, Lighthouse (laut AGENTS.md vor dem Merge nötig), Live-Smoke mit xAI, echte Anrufe.

## Offene Backend-Befunde (nicht behoben, eigener Auftrag nötig)

Betroffen sind `workers/vva-sip-webhook/src/core.js` → `guard()` (Teilwort-Vergleich mit `includes`) und die Stichwortlisten in `0002_seed.sql`. Alle Befunde sind in `tests/branchenprofile.test.mjs` als Test dokumentiert. Die Tests schlagen fehl, sobald ein Befund behoben ist, und müssen dann angepasst werden.

| # | Befund | Beispiel | Wirkung |
|---|---|---|---|
| 1 | **Gastherme**: Das Stichwort `gas` (Vorlage `trades`) trifft auch Teilwörter | „Ich möchte meine Gastherme warten lassen.“ | Ein normaler Wartungsanruf löst die feste Notfall-Übergabe aus |
| 2 | **Catering**: Stichwort `catering` (Vorlage `butcher`) | „Ich hätte gern ein Catering für 30 Personen.“ | Erzwingt eine Übergabe, laut Owner-Abgrenzung soll die Anfrage aufgenommen werden |
| 3 | **Hochzeit**: Stichwort `hochzeit` (Vorlage `gastronomy`, gilt auch für Bäckerei) | „Ich möchte eine Hochzeitstorte bestellen.“ | Erzwingt eine Übergabe, laut Owner-Abgrenzung ist das eine normale Tortenbestellung |
| 1b | **brauche → rauch** (gleiche Ursache wie 1, neu gefunden 06.12.2026): Stichwort `rauch` (Vorlage `auto_repair`) | „Ich brauche einen Termin für die Inspektion.“ | Ein sehr häufiger Satz löst in Kfz die Notfall-Übergabe aus |
| 4 | **Finanzamt** (neu gefunden 06.12.2026): Stichwort `finanzamt` (Vorlage `tax_advisory`) | „Ich brauche die Unterlagen fürs Finanzamt zurück.“ | Jede Erwähnung des Finanzamts erzwingt eine Übergabe |

Mögliche Richtung für den Backend-Auftrag: Stichworte als ganze Wörter oder Phrasen prüfen und eine Ausnahmeliste je Vorlage führen (z. B. `gastherme`). `catering` und `hochzeit` aus den Übergabe-Stichworten von Metzgerei und Bäckerei nehmen, Bankett und Hochzeitsfeier in der Gastronomie getrennt behandeln. Danach Worker-Tests und Live-Smoke.

## Rufnummer

Es wird keine Nummer angerufen, und es ist keine bestellt. Testdaten nutzen nur fiktive Nummern (`+4936790000xxx`). Keine private Nummer ist eingetragen. Eine spätere Pilotnummer kommt vom Telefonie-Anbieter (siehe `GO_LIVE.md`), nie eine private Handynummer.
