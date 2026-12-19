# vva-sip-webhook

Steuerebene für VVA-Telefonie (xAI SIP → Webhook → Durable Object pro call_id → D1). Architektur: `../../ARCHITECTURE.md`.

## Umgebungen
| | Worker | D1 | Telefonie |
|---|---|---|---|
| Test | `vva-sip-webhook-test` | `vva_telephony_test` | aus |
| Alt (KV, wird ersetzt) | `vva-sip-webhook` | – | aus |
| Prod | `vva-sip-webhook-prod` (`wrangler deploy --env production`) | `vva_telephony_prod` | aus |

## Secrets (nur Namen – Werte nie im Repo)
| Name | Test | Prod |
|---|---|---|
| `XAI_API_KEY` | gesetzt (30.10.2026) | eigener Prod-Key, noch offen |
| `XAI_WEBHOOK_SECRET` | gesetzt (generiert, `whsec_…`); bei Registrierung der Nummer durch das von xAI gelieferte Signing-Secret ersetzen | offen |

Setzen: `wrangler secret put XAI_API_KEY --name vva-sip-webhook-test`

## Tests
- `npm test` – 34 lokale Tests (Miniflare, kein Netz)
- `node test/smoke-live.mjs` – Live-Smoke ohne PSTN (Env `XAI_API_KEY`, `VVA_TEST_WHSEC`): Test-Worker mit echter Signatur + xAI-WebSocket ohne `call_id`

## Ersten Kunden anlegen (`scripts/mandant.mjs`)
Erzeugt nur eine SQL-Datei, führt nichts aus. Kundendaten liegen in `kunden/` (per `.gitignore` ausgeschlossen, das Repo ist öffentlich).
1. `scripts/beispiel-kunde.json` nach `kunden/<name>.json` kopieren und ausfüllen (Rufnummer und Weiterleitung in E.164).
2. `node scripts/mandant.mjs pruefen kunden/<name>.json` – gleiche Prüfung wie der Worker (`validateTenant`).
3. `node scripts/mandant.mjs sql kunden/<name>.json` – schreibt `kunden/<name>.sql`; Sichtprüfung, dann
   `npx wrangler d1 execute vva_telephony_prod --env production --remote --file kunden/<name>.sql`.
4. Telefonie bleibt gesperrt, bis `telefonie_freigegeben: true` **und** `avv_unterzeichnet_am` gesetzt sind; Kanzlei/Praxis/Steuerberatung zusätzlich erst mit `datenschutzpruefung_dokumentiert: true`.
5. Anfragen abrufen (Zustellung an den Betrieb ist noch nicht automatisiert):
   `node scripts/mandant.mjs anfragen <agent_id> --tage 7 --out kunden/anfragen.sql` und mit `--json` über `wrangler d1 execute` abfragen.

Tests: `npm run test:mandant` (ohne Netz, ohne Abhängigkeiten).

## Mandantenquelle Supabase (Voice-Schicht Phase 2)

`TENANT_SOURCE = "supabase"` macht Supabase zur Rechte-Quelle für eingehende Anrufe:

| Was | Woher |
|---|---|
| Rufnummer → Mandant, Bot | `voice_number_bindings` (status `active`, Nummer eindeutig, `telephony_provider` `telnyx`/`sip`, im Test auch `test`; Twilio-Nummern bleiben beim Twilio-Pfad) |
| Stimme, Laufzeit, angebotene Werkzeuge | `voice_bot_configs` (status `active`, provider `grok`) |
| Bot freigeschaltet | `bots.enabled` |
| Voice gebucht, Minuten pro Monat | `tenant_entitlements()` (`bots.voice`, `limit.bot_voice_minutes_monthly`) |
| Begrüßung, Firmenname, Öffnungszeiten, Schließtage, Feiertagsregion, FAQ, Übergabe-Ansprechpartner | `bots.greeting` + `bots.config.onboarding` (Selbst-Onboarding, `source = voice_onboarding`), serverseitig erneut geprüft; fehlt oder ungültig → D1-Profil |
| Vorlage, Weiterleitungsnummer, Freigabe-Flags (und Rückfall für die Zeile darüber) | D1 `tenants`, `agent_id` = Supabase `bot_id` |
| Minuten zählen, Parallelität | D1 `calls`, atomar wie bisher |

Fail-closed: Netzfehler, fehlende Zeile, unbegrenzte Minuten (-1) oder fehlendes Profil → Anruf abgelehnt (`SUPABASE:<Grund>` im Protokoll). Kein Rückfall auf D1.
Das Onboarding-Profil ist Inhalt, kein Recht: ein ungültiges Profil lehnt den Anruf nicht ab, sondern fällt auf D1 zurück. Es ändert nie Werkzeuge, Minuten, Vorlage oder Weiterleitungsnummer; im Prompt steht es als Daten des Betriebs vor der Sicherheitsregel.
Die bei der Zulassung gelesene Grenze steht in `calls.authority` und gilt für alle Werkzeugaufrufe des Gesprächs.

Voraussetzungen: D1-Migration `0003_call_authority.sql` (für beide Modi), Var `SUPABASE_URL`, Secret `SUPABASE_SERVICE_ROLE_KEY`.
Test ohne Abhängigkeiten: `node test/supabase-tenant.test.mjs`.

### Anrufergebnisse ins Dashboard (`SUPABASE_SYNC_RESULTS`)

Mit `SUPABASE_SYNC_RESULTS = "true"` (nur zusammen mit `TENANT_SOURCE = "supabase"`, Standard aus) erscheinen Ergebnisse des Telefon-Assistenten im Dashboard der Plattform (Betriebsansicht der Bots):

| Ergebnis am Telefon | Supabase |
|---|---|
| Rückrufbitte (`lead_erfassen`) | `bot_conversations` (voice, offen) + `bot_messages` (Systemnachricht) |
| Terminwunsch (`terminwunsch_aufnehmen`) | dazu `bot_appointments` mit `status = requested`, `requested_at = NULL` – nie bestätigt |
| Übergabe gescheitert → Rückruf | `bot_conversations` + `bot_messages` mit Anrufernummer |

D1 bleibt die Erstablage. Mit Spiegelung spiegelt das Werkzeug **synchron** (Timeout 2,5 s je Aufruf) und sagt „erfasst“ erst, wenn die Zeile bestätigt im Dashboard des Mandanten der Zulassung steht (Rücklesen von `tenant_id`/`bot_id`). Sonst lautet die Antwort `status = vorgemerkt` (`dashboard = ausstehend`), der Assistent sagt, dass er die Ankunft beim Team nicht bestätigen kann, und bietet die Übergabe an. Nachgeholt wird per Cron alle 10 Minuten für Aufgaben, die älter als 2 Minuten sind (höchstens 5 Versuche, Fehlertyp in `tasks.sync_error`).

Rückruf-Regeln (nur mit Spiegelung; ohne bleibt das Verhalten unverändert):

- `bestaetigt = true` ist Pflicht für `lead_erfassen` und `terminwunsch_aufnehmen`: Name und Rückrufnummer werden laut wiederholt und vom Anrufer bestätigt, sonst `abgelehnt` und nichts geschrieben.
- `lead_erfassen` nimmt optional `wunschzeit`; im Dashboard als „Wunsch, keine Zusage“, keine Terminzusage am Telefon.
- Stabiler Schlüssel: Aufgaben-ID = SHA-256 aus Anruf, Art und normalisierten Angaben (Name, Ziffern der Nummer, Anliegen, Zeit). Wiederholt das Modell den Aufruf, entsteht keine zweite Aufgabe (`duplicate = true`), ein Retry nach Ausfall versucht die Spiegelung erneut. Pro Anruf höchstens ein Rückruf nach gescheiterter Übergabe. Eine korrigierte Angabe (andere Nummer oder Zeit) ergibt bewusst einen zweiten Eintrag.
Mandant und Bot kommen nur aus `calls.authority`; Aufgaben aus dem D1-Modus werden nie gespiegelt. Idempotent über `external_ref = vva:<call_id>` und `metadata.vva_task_id`.
Voraussetzung: D1-Migration `0004_task_sync.sql`. Test: `node test/supabase-sync.test.mjs`.
