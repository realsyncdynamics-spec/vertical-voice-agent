# Hauptplattform RealSyncDynamics.AI – Bestand und Schnittstellen für SYNC Voice

> **ENTWURF – nur lesend erhoben, nichts geändert.** Stand 06.12.2026.
> Geprüft: `RealSyncDynamics.AI` `main` @ `0f1caa8` und Draft #2533 @ `2c95c4e` (über `git fetch pull/2533/head`; die GitHub-API ist für dieses Repo in der Session nicht freigeschaltet, PR-Text und Kommentare sind daher nicht gelesen).
> Belegt heißt hier: **im Code vorhanden**. Nichts davon ist live geprüft (kein Login, kein Stripe, kein Deployment).

## 1. Bestand

| Bereich | Fundstelle | Befund | Status |
|---|---|---|---|
| Kunden-Dashboard / Command Center | `src/features/governance/dashboard/CommandCenterDashboard.tsx` | Vorhanden. Draft #2533 ergänzt additiv `DashboardPlatformCatalog.tsx` (9 Produkte, Status aus `src/product/implementation-status`). Voice verweist auf `/app/voice`, Statusbezug `voice-telephony`. | vorhanden; #2533 Entwurf |
| Voice-Oberfläche | `src/App.tsx` Route `/app/voice` (`VoiceRouter`, hinter `AppGate`) | Vorhanden | vorhanden |
| Voice-Bereitstellung | `supabase/migrations/20261029091700_tenant_voice_agents.sql`, Functions `checkout-voice-agent`, `provision-voice-agent`, Cron `20261029091800_voice_agent_reconcile_cron.sql` | Statusmaschine `pending → provisioning → active / suspended / failed`, Kündigung → `suspended`. **Provider nur `elevenlabs`** (`CHECK (provider IN ('elevenlabs'))`). | vorhanden, aber anderer Provider als SYNC Voice |
| Stripe-Checkout Voice | `supabase/functions/checkout-voice-agent/index.ts` | Browser sendet nur `tenant_id` + `offer_id`; Kauf nur für Rolle `owner`/`admin`; `success_url` führt auf `/voice/checkout/<offer>?checkout=success` | vorhanden |
| Freischaltung | `supabase/functions/stripe-webhook/index.ts` | Signaturprüfung (`constructEventAsync`), Idempotenz über `webhook_events`, eigener Pfad für Voice-Abos, `invoice.paid` / `invoice.payment_failed` / `customer.subscription.deleted` werden verarbeitet. Freischaltung **nicht** über die Rückleitungs-URL. | vorhanden – wiederverwenden |
| Voice-Pakete | `supabase/functions/_shared/pricing.generated.ts` (`VOICE_STANDALONE_OFFERS`) | 89 / 199 / 349 €, `availability: 'preview'`, `bullets: []` → **nicht kaufbar** (`OFFER_NOT_RELEASED`) | vorbereitet, gesperrt |
| Mandanten & Rollen | Functions `tenant-members`, `tenant-invite`, `update-member-role`; RLS-Policies | Rollen in `update-member-role`: `owner`, `editor`, `viewer`, `approver`. Policies und `checkout-voice-agent` prüfen zusätzlich `admin` (teils `dpo`). | vorhanden; Rollenmodell uneinheitlich |
| Governance-Connectors | `supabase/functions/governance-connectors/index.ts` (37 Zeilen) | **Platzhalter:** antwortet immer `success`, schreibt den Request-Inhalt ins Log, prüft keinen Aufrufer | fehlt (nur Stub) |
| Microsoft 365 | `supabase/functions/_shared/m365/graph.ts`, `microsoft365-connect`, `microsoft365-audit-sync` | App-only-Token (Client Credentials) für Audit-Sync; **kein Kalender** | Kalender fehlt |
| Google Calendar | – | Im Code nicht gefunden | fehlt |
| Inbox für Rückrufbitten | – | Kein Weg von SYNC Voice (`vertical-voice-agent`, D1) in die Plattform gefunden | fehlt |
| Onboarding-Stand | `supabase/migrations/20260508010000_onboarding_progress_rpc.sql`, `src/features/onboarding`, `src/features/activation` | Allgemeiner Onboarding-Fortschritt vorhanden, nicht Voice-spezifisch | vorhanden, nicht verbunden |

## 2. Widersprüche, die eine Owner-Entscheidung brauchen

| # | Widerspruch | Hauptplattform | SYNC Voice (`vertical-voice-agent`) |
|---|---|---|---|
| W1 | Sprach-Provider | ElevenLabs (`tenant_voice_agents.provider`) | xAI Grok Voice + Telnyx (Worker `vva-sip-webhook`) |
| W2 | Minuten je Paket | 500 / 1.200 / 2.500 Min., Zusatzminute 0,19 / 0,17 / 0,16 € (vorläufige K5-Zielwerte, „vorbehaltlich Wirtschaftlichkeitsprüfung“) | 300 / 1.000 / 1.200 Min., Zusatzminuten derzeit nicht abgerechnet (Entscheidung 19.11.2026) |
| W3 | Rollen | owner / editor / viewer / approver (+ admin, dpo in Policies) | Onboarding: Owner/Admin, Bearbeiter, Nur lesen |
| W4 | Mandanten-Speicher | Supabase (`tenant_voice_agents`, RLS) | Cloudflare D1 (`vva_telephony_*`) |

**Entscheidung W1 (Owner, 06.12.2026): xAI/Telnyx wird in die Plattform aufgenommen.** Die Plattform bleibt führend für Konto, Rollen, Stripe und Freischaltung. `tenant_voice_agents` soll einen zweiten Provider (z. B. `xai_sip`) bekommen; der Telefon-Worker liest nur freigeschaltete Mandanten. **Noch nicht umgesetzt** – Plattform-Migration und Worker-Anbindung brauchen je eine eigene Freigabe. W2–W4 sind weiter offen.

## 3. Nötige Schnittstellen (Entwurf, nicht gebaut)

| # | Schnittstelle | Richtung | Inhalt | Schutz |
|---|---|---|---|---|
| S1 | Onboarding-Entwurf → Plattform | VVA-Onboarding → Edge Function (neu) | Export-JSON aus `onboarding.html` (`conversation_profile`, `operating_mode`, `advanced`, …) als **Entwurf** mit Version | nur `owner`/`editor` des Mandanten; serverseitige Neuvalidierung (gleiche Regeln wie `validateTenant` und Schutzregeln) |
| S2 | Freischaltung → Telefon-Worker | Plattform → `vva-sip-webhook` (D1) | Mandant aktiv/gesperrt, Nummer, Übergabeziel, Budget, Abschaltung | nur nach verifiziertem Stripe-Ereignis **und** abgenommenem Testanruf; Worker bleibt fail-closed |
| S3 | Rückrufbitten → Inbox | Worker → Plattform | `lead_erfassen` / `terminwunsch_aufnehmen` / Übergaben als Inbox-Eintrag je Mandant | Mandant aus Anruf-Datensatz, nie aus Gesprächsinhalt; signierter Server-zu-Server-Aufruf |
| S4 | Kalender-Connector (Test) | Plattform ↔ Google / Microsoft 365 | Frei/Belegt lesen; Buchen erst nach gesonderter Schreibfreigabe | Tokens nur serverseitig (Vault), nie im Browser; delegierte Anmeldung je Betrieb statt App-only für die ganze Organisation |
| S5 | Governance-Kontrolle | jede aktive Integration → Governance | Liste aktiver Integrationen, Rechte, letzte Aktion, Abschalter | `governance-connectors` ist heute ein Stub und muss vorher echt werden (Auth, kein Payload-Logging) |
| S6 | Dashboard-Kacheln | #2533 erweitern | Telefonbot, Inbox/Kalender, Landingpage Builder, Governance OS zuerst | nur Status anzeigen, der serverseitig belegt ist |

### Kalender: kleinste Berechtigung für Frei/Belegt (offizielle Dokus, 06.12.2026)

| Anbieter | Endpunkt | Schmalste Berechtigung | Hinweis |
|---|---|---|---|
| Google | `POST /calendar/v3/freeBusy` | `calendar.freebusy` bzw. `calendar.events.freebusy` | breitere Scopes (`calendar.readonly`, `calendar`) nicht anfordern |
| Microsoft 365 | `POST /me/calendar/getSchedule` | `Calendars.ReadBasic` (delegiert, Arbeits-/Schulkonto) | private Microsoft-Konten werden für `getSchedule` nicht unterstützt; App-only gibt Zugriff auf alle Kalender der Organisation → für den Pilot delegiert |

Buchen braucht später einen Schreib-Scope (Google `calendar.events`, Microsoft `Calendars.ReadWrite`). Das ist eine eigene Freigabe.

## 4. Testplan für die spätere Freischaltung (noch nicht ausgeführt)

- Stripe-Testmodus: doppeltes und verspätetes Ereignis (Idempotenz `webhook_events`), `invoice.payment_failed`, `customer.subscription.deleted` → `suspended`, Rückkehr über `success_url` landet im richtigen Mandanten, ohne dass die URL etwas freischaltet.
- Kalender: Konflikt (Slot inzwischen belegt), doppelte Buchung (Idempotenzschlüssel), Anbieter-Ausfall und Zeitüberschreitung → zurück auf „Anfrage“, keine Zusage.
- Rechte: Leser ändert nichts; Bearbeiter erstellt nur Entwürfe; nur Owner/Admin gibt frei; kein Zugriff auf fremde Mandanten (RLS-Test mit zwei Testmandanten).
