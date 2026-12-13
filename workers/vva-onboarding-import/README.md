# vva-onboarding-import (Entwurf, nicht bereitgestellt)

Schnellstart fürs Onboarding: Der Kunde gibt seine Domain ein, der Worker liest wenige öffentliche Seiten und liefert einen **Entwurf** (Betriebsname, Branchenvorschlag, Öffnungszeiten, FAQ, Kontaktdaten als Info). Übernommen wird im Onboarding nur, was der Kunde anhakt.

## Ablauf
`POST /import {"domain":"…","consent":true}`
1. Domain prüfen (keine IPs, kein localhost, keine internen Endungen, nur Port 80/443).
2. Startseite + bis zu 4 relevante Unterseiten derselben Website (Kontakt, Impressum, Öffnungszeiten, Leistungen/Speisekarte, Über uns, FAQ). Weiterleitungen nur innerhalb derselben Website (max. 3), 8 s Zeitlimit, max. 1,5 MB pro Seite, nur HTML.
3. schema.org/JSON-LD deterministisch auswerten (hat Vorrang bei Name, Telefon, Adresse, Öffnungszeiten).
4. Optional Grok (xAI) für den Rest; Website-Text wird als Daten behandelt, Antwort streng validiert (Enum, Formate, Längen).
5. Antwort ohne Speicherung, kein Logging von Seiteninhalten.

## Sicherheitsgrenzen (fail-closed)
| Bedingung | Ergebnis |
|---|---|
| `IMPORT_ENABLED` ≠ `"true"` | 503 |
| Origin nicht in `ALLOWED_ORIGINS` | 403, kein CORS-Header |
| keine Einwilligung | 400 |
| `REQUIRE_RATE_LIMIT="true"` ohne Durable Object `IMPORT_QUOTA` | 503 |
| Request-Body > 2048 Bytes (gestreamt geprüft) | 413 |
| > `RATE_LIMIT_PER_DAY` Abrufe pro IP und Tag (atomar, je IP eine Durable-Object-Instanz) | 429 |
| kein `XAI_API_KEY` | nur JSON-LD, Warnung |

Kanzlei, Praxis, Steuerberatung: Im Onboarding gesperrt, solange eine dieser Branchen gewählt ist (erst nach Datenschutzprüfung).

## Tests
`npm test` (Node, ohne Netzwerk).

## Vor einem Deployment (Owner-Freigabe nötig)
1. Durable Object `ImportQuota` wird mit dem ersten Deployment angelegt (Migration v1 in `wrangler.toml`).
2. `XAI_TEXT_MODEL` gegen docs.x.ai prüfen; eigenen API-Key als Secret setzen.
3. Datenschutzerklärung um den Domain-Import (Abruf öffentlicher Seiten, Auswertung durch xAI in den USA) ergänzen.
4. `IMPORT_ENABLED="true"` setzen, Worker-URL in `onboarding.html` (`<meta name="vva-import-url">`) eintragen.

## Stufe 2: Sprach-Onboarding (`GET /voice`, WebSocket, Entwurf)
Der Browser verbindet sich mit dem Worker, der Worker mit xAI Grok Voice (`wss://api.x.ai/v1/realtime`). Der Assistent führt durch das Formular und trägt **nur bestätigte Werte** in erlaubte Felder ein (`set_field`, `set_opening_hours`, `get_form_state`). Es gibt kein Werkzeug zum Absenden, Buchen, Bezahlen oder Freischalten.

| Sicherheitsgrenze | Umsetzung |
|---|---|
| API-Key nie im Browser | Relay über den Worker, Key nur als Secret |
| Prompt/Werkzeuge nicht manipulierbar | `session.update` sendet nur der Worker; Browser-Nachrichten werden per Allowlist neu aufgebaut (Audio, Abbruch, Werkzeug-Ergebnis, `response.create` ohne Overrides) |
| Sprachzeit | ohne Anmeldung **standardmäßig keine** (`VOICE_FREE_SECONDS="0"`, Owner 13.12.: keine Gratisminuten, außer der Anbieter stellt sie gratis; einstellbar bis 180 s **insgesamt je Interessent** über alle Sitzungen und Tage innerhalb von `VOICE_FREE_WINDOW_DAYS` (Standard 30, max. 90), sonst 401 `LOGIN_REQUIRED`), mit verifizierter Anmeldung bis 600 s je Tag; serverseitiger Timer, Vorwarnung 60 s vor Ende; der Server meldet die Zeit an den Browser (`SESSION_LIMIT`) |
| Kosten | globales Tages- und Monatsbudget in Euro (siehe unten); zusätzlich `VOICE_SESSIONS_PER_DAY` (3) und `VOICE_ATTEMPTS_PER_DAY` (10) je IP; Mengenlimit 48 MB je Sitzung, 256 kB je Nachricht |
| Werte | Felder, Branchen (ohne Kanzlei/Praxis/Steuerberatung), Pakete (Starter/Professional) und Uhrzeiten werden im Worker-Modul und im Browser geprüft; Anzeige nur per `textContent` |
| Einwilligung | Checkbox im Onboarding, `consent=1` Pflicht; ohne → 400 |
| fail-closed | `VOICE_ENABLED` ≠ `"true"` → 503; ohne Key → 503; Origin fremd → 403; ohne `IMPORT_QUOTA`/`VOICE_BUDGET` oder ohne Budget → 503 (unabhängig von `REQUIRE_RATE_LIMIT`) |

## Kostenschutz (AP-VOICE-BUDGET-01, `src/budget.js`)

Ablauf jeder Sprachsitzung: Prüfungen → Budget **atomar reservieren** (volle Sitzungsdauer, auf Minuten aufgerundet) → erst dann Verbindung zu xAI → nach dem Ende Abrechnung mit der gemessenen Dauer, Rest wird frei.

| Fall | Buchung |
|---|---|
| Sitzung normal beendet oder abgebrochen | `measured`: gemessene Dauer, angefangene Minute zählt voll |
| xAI nicht erreichbar (kein Aufbau) | `release`: keine Kosten, Gratiszeit bleibt erhalten |
| Worker stirbt, keine Abschlussmeldung | nach Ablauf + 5 Min.: `unknown` zum Höchstbetrag, Eintrag unter „unreconciled“ zur Abstimmung |
| doppelte oder späte Abschlussmeldung | wird erkannt, bucht nichts |

- Budget in Euro: `VOICE_BUDGET_EUR_PER_DAY`, `VOICE_BUDGET_EUR_PER_MONTH` (Umrechnung über `VOICE_COST_USD_PER_MINUTE` und `VOICE_USD_PER_EUR`). **Beide sind in `wrangler.toml` auskommentiert**, bis der Owner Werte freigibt; bis dahin startet keine Sprachsitzung. Vorschlag 13.12.: 5 €/Tag (≈ 67 Min.), 100 €/Monat (≈ 1.356 Min.).
- Warnstufen 70 % und 90 % (Log-Eintrag ohne personenbezogene Daten, Feld `warn_level` im Bericht), Sperre bei 100 %.
- Kill-Switch: `POST /voice/budget/kill {"active":true}` mit `Authorization: Bearer VOICE_ADMIN_TOKEN`. Neue Sitzungen → 503 `VOICE_STOPPED`, laufende enden binnen 15 s. Fällt der Ledger während einer Sitzung zweimal hintereinander aus, endet sie ebenfalls.
- Bericht fürs Entwickler-Dashboard: `GET /voice/budget` (gleiches Token, ohne CORS). Liefert je Tag und Monat Sitzungen (anonym/verifiziert), Abbrüche, Ablehnungen, Sprachminuten, **geschätzte** Kosten, Reservierungen, unklare Buchungen, Restbudget, Warnstufe, Kill-Switch. `provider_billed_eur` bleibt `null`, bis die xAI-Rechnung abgeglichen wird. Conversion und Kosten je gewonnenem Kunden fehlen (keine Verknüpfung mit dem Checkout).
- Verifizierte Anmeldung: HMAC-signiertes Token (`sub`, `scope:"voice"`, `exp` ≤ 1 h) im Parameter `vt`, Secret `VOICE_VERIFY_SECRET`.
- Token-Aussteller `POST /voice/token` (Header `Authorization: Bearer <Supabase-Zugangstoken>`): nutzt die **bestehende Supabase-Anmeldung** (keine zweite Authentifizierung). Der Worker prüft das Zugangstoken serverseitig über `GET {SUPABASE_URL}/auth/v1/user` (mit `SUPABASE_PUBLISHABLE_KEY`), nimmt nur bestätigte, nicht anonyme Konten (`LOGIN_NOT_VERIFIED` sonst) und gibt ein 15-Minuten-Token mit `sub = sb:<Nutzer-ID>` aus. Aufrufer-Origins: `ALLOWED_ORIGINS` + `VOICE_TOKEN_ORIGINS`; Tageszähler `VOICE_TOKENS_PER_DAY` je IP. Fehlt Secret, URL oder Schlüssel → 503 `TOKEN_ISSUER_NOT_CONFIGURED`; Supabase nicht erreichbar → 503. Übergabe an die Onboarding-Seite per Fragment `#vt=…` (geht an keinen Server); die Seite legt es in `sessionStorage` ab und entfernt es aus der Adresse. Der Aufruf aus dem Kunden-Dashboard (realsyncdynamics.ai, nach Login) fehlt noch.
- Gratiszeit (nur falls `VOICE_FREE_SECONDS` > 0 freigegeben wird): **einmal insgesamt je Interessent**, nicht je Tag. Zähler `t:<Pseudonym>` läuft nach `VOICE_FREE_WINDOW_DAYS` ab und wird dann gelöscht. Grenze: Eine IP-Adresse ist keine Person (wechselnde Anschlüsse, geteilte Netze); „einmal je Person“ gilt verlässlich nur mit Anmeldung.
- Anbieter-Freikontingente (Prüfung 13.12.): Die offizielle Grok-Voice-Seite nennt kein Gratiskontingent (0,08 $/Min.). Drittquellen nennen 25 $ Startguthaben und bis 150 $/Monat bei Teilnahme am Datenfreigabe-Programm, bei dem xAI API-Daten zum Training nutzen darf; für Kunden-Audio ungeeignet und nicht offiziell belegt. Daher Standard 0.
- Datenschutz: Der Ledger speichert weder IP-Adressen noch Anmelde-IDs, nur ein HMAC-SHA-256-Pseudonym mit Secret `VOICE_SUBJECT_SECRET` (ein einfacher Hash wäre über den IPv4-Raum zurückrechenbar). Ohne dieses Secret gibt es keine Gratiszeit (503). Aufbewahrung höchstens `VOICE_FREE_WINDOW_DAYS`. Getrennt von Kundenminuten und Mandanten.
- Zeitzone für Tag und Monat: UTC.

Text-Onboarding: KI-Auswertung nur mit `IMPORT_AI_CALLS_PER_DAY` (globales Tageslimit); ohne Wert oder bei Erreichen läuft der Import nur mit strukturierten Daten weiter (Warnung `KI_LIMIT`).

Vor einem Deployment zusätzlich prüfen: Feldname des Audio-Payloads bei `input_audio_buffer.append` (hier `audio`), `XAI_VOICE_MODEL`, Laufzeitverhalten langer WebSocket-Sitzungen im Worker, DPA/ZDR mit xAI, Datenschutzerklärung (Mikrofon-Audio an xAI, USA). Danach `VOICE_ENABLED="true"` und `<meta name="vva-voice-url" content="wss://…/voice">` in `onboarding.html`.

Tests: `npm test` (59 Tests: Import, Sprach-Relay, Kostenschutz nach Abschnitt 6 des Auftrags, Gesamtkontingent und Token-Aussteller).

## Freigabeliste vor Merge/Deploy (Stand 13.12.2026)

| Punkt | Wirkung | Freigabe |
|---|---|---|
| Merge in `main` | Repo hat **keine** GitHub-Workflows (`.github/workflows` fehlt) → Merge löst keinen Deploy aus | Einzelfreigabe Owner |
| Durable-Object-Migration `v2` (`new_sqlite_classes = ["VoiceBudget"]`) | wird beim ersten `wrangler deploy` angewendet; legt die Klasse an, nicht rückgängig ohne `deleted_classes`-Migration | Einzelfreigabe Owner (mit Deploy) |
| `VOICE_BUDGET_EUR_PER_DAY` / `_PER_MONTH` | Vorschlag 5 € / 100 €, auskommentiert | Founder-Freigabe |
| Secrets `XAI_API_KEY`, `VOICE_ADMIN_TOKEN`, `VOICE_VERIFY_SECRET`, `VOICE_SUBJECT_SECRET` | `wrangler secret put` | Owner |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `VOICE_TOKEN_ORIGINS` | Token-Aussteller | Owner |
| `VOICE_FREE_SECONDS` > 0 | Gratiszeit; Standard 0 (Owner 13.12.) | Founder-Freigabe |
| `VOICE_ENABLED="true"`, Deploy, ein echtes Testgespräch | Kosten bei xAI | Einzelfreigabe Owner |
## Stufe 3: Testgespräch mit dem eigenen Assistenten (`GET /voice/test`, WebSocket, Entwurf)
Vor dem Kauf spricht der Kunde einmal selbst mit seinem Assistenten (Begrüßung, Stimme, Öffnungszeiten, FAQ aus dem Onboarding).

| Sicherheitsgrenze | Umsetzung |
|---|---|
| Profil zuerst | Erste Browser-Nachricht `{type:"vva.test_profile"}`; Allowlist-Prüfung (`src/testcall.js`), erst danach xAI-Verbindung; ohne gültiges Profil binnen 5 s → Abbruch, Kontingent zurück |
| Prompt/Werkzeuge nicht manipulierbar | `session.update` baut der Worker aus dem geprüften Profil; Kundendaten im Prompt als Daten markiert |
| Werkzeuge | `lead_erfassen`, `terminwunsch_aufnehmen`, `an_mensch_uebergeben` (wie Gateway); der Worker antwortet selbst „Testgespräch, nichts gespeichert“; Browser darf keine Werkzeug-Ergebnisse und kein `response.create` senden; max. 12 Aufrufe |
| Dauer/Kosten | harte Obergrenze 180 s (`TEST_CALL_MAX_SECONDS` kann nur senken); `TEST_CALLS_PER_DAY` (3) und `TEST_CALL_ATTEMPTS_PER_DAY` (10) pro IP, getrennt von Stufe 2 |
| Budget Guard | dieselbe Kostenbremse wie `/voice` (`admitVoiceBudget`): ohne Tages- und Monatsbudget, Zähler oder Ledger → 503; ohne Anmeldung (`vt`) nur bei `VOICE_FREE_SECONDS` > 0, sonst 401 `LOGIN_REQUIRED`; Reservierung vor dem Profil, Freigabe bei Ablehnung/Timeout/xAI-Fehler, Abrechnung nach gemessener Dauer ab Verbindung zu xAI; Testminuten zählen auf dasselbe Kontingent des Interessenten wie das Sprach-Onboarding; Kill-Switch beendet laufende Testgespräche |
| Branchen | Kanzlei, Praxis, Steuerberatung und Kanzlei-Paket gesperrt (Worker und Browser) |
| fail-closed | `TEST_CALL_ENABLED` ≠ `"true"` → 503 (eigener Schalter, `VOICE_ENABLED` gibt ihn nicht frei) |

Kostenrahmen (Annahme, Preis vor Freigabe prüfen): 3 Min. × ca. 0,05–0,08 $ ≈ 0,15–0,25 $ je Test, max. 3 je IP und Tag.

Vor einem Deployment: Datenschutzerklärung um das Testgespräch ergänzen (Mikrofon-Audio und Betriebsangaben an xAI, USA), dann `TEST_CALL_ENABLED="true"` und `<meta name="vva-test-url" content="wss://…/voice/test">` in `onboarding.html`.

Tests: `npm test` (42 Tests: 21 Import, 11 Stufe 2, 10 Stufe 3).
