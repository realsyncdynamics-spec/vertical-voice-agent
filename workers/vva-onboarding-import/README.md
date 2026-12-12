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
| 10-Minuten-Obergrenze | serverseitiger Timer (600 s, `VOICE_MAX_SECONDS` kann nur senken), Vorwarnung bei 540 s; zusätzlich Timer im Browser |
| Kosten | `VOICE_SESSIONS_PER_DAY` (Standard 3) pro IP, atomar über `ImportQuota`; Mengenlimit 48 MB je Sitzung, 256 kB je Nachricht |
| Werte | Felder, Branchen (ohne Kanzlei/Praxis/Steuerberatung), Pakete (Starter/Professional) und Uhrzeiten werden im Worker-Modul und im Browser geprüft; Anzeige nur per `textContent` |
| Einwilligung | Checkbox im Onboarding, `consent=1` Pflicht; ohne → 400 |
| fail-closed | `VOICE_ENABLED` ≠ `"true"` → 503; ohne Key → 503; Origin fremd → 403 |

Kostenrahmen (Annahme, Preis vor Freigabe prüfen): xAI Grok Voice ca. 0,05–0,08 $/Min. → max. 10 Min. ≈ 0,50–0,80 $ pro Sitzung, max. 3 Sitzungen pro IP und Tag.

Vor einem Deployment zusätzlich prüfen: Feldname des Audio-Payloads bei `input_audio_buffer.append` (hier `audio`), `XAI_VOICE_MODEL`, Laufzeitverhalten langer WebSocket-Sitzungen im Worker, DPA/ZDR mit xAI, Datenschutzerklärung (Mikrofon-Audio an xAI, USA). Danach `VOICE_ENABLED="true"` und `<meta name="vva-voice-url" content="wss://…/voice">` in `onboarding.html`.

## Stufe 3: Testgespräch mit dem eigenen Assistenten (`GET /voice/test`, WebSocket, Entwurf)
Vor dem Kauf spricht der Kunde einmal selbst mit seinem Assistenten (Begrüßung, Stimme, Öffnungszeiten, FAQ aus dem Onboarding).

| Sicherheitsgrenze | Umsetzung |
|---|---|
| Profil zuerst | Erste Browser-Nachricht `{type:"vva.test_profile"}`; Allowlist-Prüfung (`src/testcall.js`), erst danach xAI-Verbindung; ohne gültiges Profil binnen 5 s → Abbruch, Kontingent zurück |
| Prompt/Werkzeuge nicht manipulierbar | `session.update` baut der Worker aus dem geprüften Profil; Kundendaten im Prompt als Daten markiert |
| Werkzeuge | `lead_erfassen`, `terminwunsch_aufnehmen`, `an_mensch_uebergeben` (wie Gateway); der Worker antwortet selbst „Testgespräch, nichts gespeichert“; Browser darf keine Werkzeug-Ergebnisse und kein `response.create` senden; max. 12 Aufrufe |
| Dauer/Kosten | harte Obergrenze 180 s (`TEST_CALL_MAX_SECONDS` kann nur senken); `TEST_CALLS_PER_DAY` (3) und `TEST_CALL_ATTEMPTS_PER_DAY` (10) pro IP, getrennt von Stufe 2 |
| Branchen | Kanzlei, Praxis, Steuerberatung und Kanzlei-Paket gesperrt (Worker und Browser) |
| fail-closed | `TEST_CALL_ENABLED` ≠ `"true"` → 503 (eigener Schalter, `VOICE_ENABLED` gibt ihn nicht frei) |

Kostenrahmen (Annahme, Preis vor Freigabe prüfen): 3 Min. × ca. 0,05–0,08 $ ≈ 0,15–0,25 $ je Test, max. 3 je IP und Tag.

Vor einem Deployment: Datenschutzerklärung um das Testgespräch ergänzen (Mikrofon-Audio und Betriebsangaben an xAI, USA), dann `TEST_CALL_ENABLED="true"` und `<meta name="vva-test-url" content="wss://…/voice/test">` in `onboarding.html`.

Tests: `npm test` (42 Tests: 21 Import, 11 Stufe 2, 10 Stufe 3).
