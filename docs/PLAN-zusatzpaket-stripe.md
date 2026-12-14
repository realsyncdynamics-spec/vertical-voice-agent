# Plan: Zusatzpaket per Stripe kaufen, Minuten automatisch gutschreiben

> **Status: Plan, nicht umgesetzt.** Erstellt 14.12.2026 auf Auftrag des Owners („GO“).
> Baut auf PR #25 (Minuten 300/700/1.500) und PR #26 (Zusatzpaket 250 Min. / 79 €) auf.
> Keine Änderung an Stripe, Backend, D1 oder Secrets ohne Freigabe der Gates unten.

## 1. Ziel
Kunde kauft „Zusatzpaket 250 Minuten“ für 79 € (einmalig, Endpreis, § 19 UStG). Nach erfolgreicher
Zahlung erhöht sich sein Telefonie-Budget im laufenden Kalendermonat sofort um 250 Minuten.
Ohne Kauf bleibt alles wie heute: Kontingent aufgebraucht → Anruf wird abgelehnt, keine Zusatzkosten.

## 2. Ist-Stand (geprüft im Code)
| Punkt | Stand | Fundstelle |
|---|---|---|
| Budgetprüfung | atomar in `admit()`: Summe der Minuten im Monat + reservierte Minuten ≤ `monthly_minute_budget` | `workers/vva-sip-webhook/src/core.js` (`admit`) |
| Budget je Mandant | aus Mandantendaten, Standard 300 | `core.js` (`DEF`, `telephonySettings`) |
| Monat | `month()` = UTC-Monat (`YYYY-MM`) | `core.js` |
| Stripe | **nicht** im Worker; laut Owner-Entscheidung 06.12.2026 ist die Plattform RealSyncDynamics.AI führend für Konto, Rollen, Stripe und Freischaltung | `GO_LIVE.md` Abschnitt 5 |
| Endpunkte Worker | nur `/health` und `/xai/sip-webhook` | `src/index.js` |

## 3. Ablauf (Soll)
1. Kunde klickt im Kundenbereich der Plattform „Zusatzpaket kaufen“ (nur Mandanten mit Telefonie).
2. Plattform erzeugt eine Stripe-Checkout-Session (`mode=payment`, Preis-ID Zusatzpaket,
   `metadata.agent_id`, `metadata.month`, `invoice_creation.enabled=true`).
3. Stripe meldet `checkout.session.completed` (`payment_status=paid`) an den **Plattform-Webhook**.
4. Plattform ruft den Worker auf: `POST /internal/topup` mit `{ agent_id, month, minutes: 250, event_id }`,
   signiert per HMAC (neues Secret `TOPUP_SIGNING_SECRET`, nur Plattform + Worker).
5. Worker prüft Signatur, Mandant, Monat und Idempotenz, schreibt eine Gutschrift, antwortet 200.
6. Nächster Anruf: `admit()` rechnet mit `monthly_minute_budget + Summe Gutschriften des Monats`.

Begründung Variante „über die Plattform“: hält die Entscheidung 06.12.2026 ein (ein Stripe-Konto, eine
Freischaltlogik). Alternative „Stripe-Webhook direkt im Worker“ ist kürzer, schafft aber eine zweite
Stripe-Anbindung – nicht empfohlen.

## 4. Änderungen im Detail
### 4.1 D1-Migration `0003_minute_topups.sql` (neu)
```sql
CREATE TABLE IF NOT EXISTS minute_topups (
  event_id   TEXT PRIMARY KEY,          -- Stripe-Event-ID → Idempotenz
  agent_id   TEXT NOT NULL,
  month      TEXT NOT NULL,             -- YYYY-MM, wie calls.month
  minutes    INTEGER NOT NULL CHECK (minutes > 0),
  source     TEXT NOT NULL,             -- 'stripe' | 'manual'
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_topups_agent_month ON minute_topups(agent_id, month);
```
### 4.2 `admit()` in `core.js`
Bedingung `… + ?8 <= ?11` ersetzen durch
`… + ?8 <= ?11 + (SELECT COALESCE(SUM(minutes),0) FROM minute_topups WHERE agent_id=?2 AND month=?9)`.
Bleibt ein einziges atomares Statement.
### 4.3 Neuer Endpunkt `POST /internal/topup` in `index.js`
- HMAC-SHA256 über Rohkörper + Zeitstempel (max. 5 Min. alt), sonst 401.
- `minutes` nur aus `tarife.json` → `zusatzpakete` (250), nie frei vom Aufrufer übernehmen.
- Mandant muss existieren und Telefonie haben; `month` muss aktueller oder (Kulanz) Vormonat sein.
- `INSERT … ON CONFLICT(event_id) DO NOTHING` → doppelte Webhooks schreiben nichts doppelt.
- Aktionsprotokoll (`logAction`) mit `topup` / `ACCEPTED` bzw. `REJECTED`.
### 4.4 Manuelle Gutschrift (sofort nutzbar, auch ohne Stripe)
`scripts/mandant.mjs` um Befehl `topup <agent_id> <YYYY-MM>` ergänzen (`source='manual'`, eigene ID).
Damit wird die heutige Buchung über den Onboarding-Service sauber gutgeschrieben.
### 4.5 Stripe (Testmodus zuerst)
- Produkt „Zusatzpaket 250 Minuten“, Preis 79,00 € einmalig, EUR.
- Steuer: keine USt.; Rechnungsfußzeile „Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.“
- Rechnung automatisch per `invoice_creation`.
- Konto-Name vorher korrigieren (offener Punkt `GO_LIVE.md` Abschnitt 5: „RealSync Dynamics IA“).
### 4.6 Webseite (nach Livegang)
Text „Buchung über den Onboarding-Service“ → „Buchung im Kundenbereich“. Änderung nur über `tarife.json`
und `check-tarife.mjs`, wie in AGENTS.md Abschnitt 4.

## 5. Tests
| Test | Erwartung |
|---|---|
| Budget voll, keine Gutschrift | Anruf abgelehnt (`LIMIT_REACHED_PARALLEL_OR_BUDGET`) |
| Budget voll, 1 Gutschrift | Anruf zugelassen bis 250 Min. zusätzlich |
| Gutschrift Vormonat | zählt im neuen Monat nicht |
| Gleicher `event_id` zweimal | nur eine Gutschrift |
| Falsche/alte Signatur | 401, nichts geschrieben |
| `minutes` ≠ 250 im Request | ignoriert, 250 aus `tarife.json` |
| Zwei Anrufe gleichzeitig am Limit | genau einer zugelassen (wie heute) |
| Stripe-Testmodus Ende-zu-Ende | Zahlung → Webhook → Gutschrift → Rechnung mit § 19-Hinweis |

Ausführen: `cd workers/vva-sip-webhook && npm test` (neue Fälle in `test/run.mjs`).

## 6. Offene Punkte / Risiken
- **Monatsgrenze:** `month()` rechnet in UTC, die Webseite sagt „Kalendermonat“. Zwischen 00:00 und 01:00
  (Winter) bzw. 02:00 (Sommer) deutscher Zeit am Monatsersten zählt noch der alte Monat. Vorschlag:
  `month()` auf Europe/Berlin umstellen – eigene Entscheidung, betrifft auch das normale Kontingent.
- **Kauf am Monatsende:** Minuten verfallen am Monatsende. Vorschlag: Hinweis im Kaufdialog
  („gilt bis 31.12.“) und ab dem 25. eines Monats extra bestätigen lassen.
- **Erstattung:** Bei Stripe-Rückerstattung Gutschrift nicht automatisch löschen; manuell prüfen.
- **Web-Kanal (Starter):** Zusatzpaket nur für Mandanten mit Telefonie anbieten oder Web-Minuten
  getrennt zählen – Web-Zählung ist in diesem Worker nicht enthalten.

## 7. Freigabe-Gates (Owner)
| Gate | Inhalt | Freigabe |
|---|---|---|
| G1 | Dieser Plan | ☐ |
| G2 | Backend: Migration 0003, `admit()`, `/internal/topup`, `mandant.mjs topup` + Tests (Branch, Draft-PR, kein Deploy) | ☐ |
| G3 | Stripe-Testmodus: Produkt/Preis anlegen, Plattform-Checkout + Webhook | ☐ |
| G4 | Deploy Worker (Testumgebung) + Migration Test-D1, Ende-zu-Ende-Test | ☐ |
| G5 | Live: Stripe-Live-Preis, Prod-Migration, Prod-Deploy, Webseitentext | ☐ |

Jedes Gate einzeln, jeweils mit Ergebnisbericht (implementiert / getestet / bereitgestellt / produktiv verifiziert).
