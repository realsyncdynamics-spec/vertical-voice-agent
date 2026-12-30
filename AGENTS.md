# AGENTS.md – Projektregeln vertical-voice-agent (SYNC Voice)

> **ENTWURF – nicht freigegeben.** Gilt erst nach ausdrücklicher Freigabe durch Dominik Steiner (Owner).
> Stand: 30.11.2026. Diese Datei gilt für alle Agenten (Claude Code, Codex, CodeRabbit-Autofix usw.) und für Menschen.

## 1. Was in diesem Repository liegt
| Bereich | Pfad | Hinweis |
|---|---|---|
| Landingpage (statisch, GitHub Pages, `CNAME` = voice.realsyncdynamicsai.de) | `index.html`, `onboarding.html`, `anleitung.html`, `telefonie.html`, `produktmappe.html`, `impressum.html`, `datenschutz.html`, `chatbot.js`, `voices.json`, `audio/`, `fonts/` | Kein Build, kein Framework. Jede Änderung auf `main` ist sofort öffentlich. |
| Vertriebsunterlagen | `vertical-voice-agent-produktmappe.md`, `vertical-voice-agent-pitch-deck.pptx` | Inhalte müssen zur Landingpage passen (siehe 4). |
| Telefonie-Backend (Cloudflare Worker, D1, Durable Object) | `workers/vva-sip-webhook/` | Architektur: `ARCHITECTURE.md`, Go-live: `GO_LIVE.md`. |

## 2. Harte Grenzen (ohne ausdrückliche Owner-Freigabe nie)
- Kein Push auf `main`, kein Merge, kein Auto-Merge, kein Deployment (auch kein `wrangler deploy`).
- Keine Aktivierung der Live-Telefonie: `TELEPHONY_ENABLED` bleibt `false`.
- Keine Änderung an Produktions-Secrets, an DNS, Cloudflare-Zonen, Workers- oder D1-Ressourcen.
- Keine Änderung an Stripe (Produkte, Preise, Webhooks) und keine produktive Datenbankmigration.
- Keine Änderung am Backend (`workers/`) im Rahmen von Landingpage-Aufträgen.
- Rechtstexte (`impressum.html`, `datenschutz.html`, Haftungsabsatz im Footer) nicht anfassen.
- Kein CodeRabbit-„Autofix“ und keine automatischen Fremd-Commits auf Feature-Branches.

## 3. Arbeitsweise
1. Bestand prüfen, bevor etwas geändert wird (diese Datei, `README.md`, `ARCHITECTURE.md`).
2. Eigener Branch `feat/…` oder `fix/…`, PR gegen `main` als **Draft**.
3. Eine inhaltliche Änderung = ein Commit, damit jeder einzeln zurückgenommen werden kann. Commit-Texte auf Deutsch.
4. Im Bericht klar trennen: implementiert / getestet / bereitgestellt / produktiv verifiziert. Nichts behaupten, was nicht ausgeführt wurde.

## 4. Aussagen und Preise (Kundenkommunikation)
- Keine neuen Claims. Verboten ohne Freigabe: „in 10 Minuten“ und andere Zeitversprechen, „kostenlos testen“, „Testphase“, „Telefonnummer verbinden“ als Self-Service-Schritt, erfundene Zahlen, Kunden, Zitate, Bewertungen oder Statistiken.
- Telefonie ist „bis zur ausdrücklichen Freigabe gesperrt“. Termine werden nur „wo freigegeben“ gebucht. Keine Rechts-, Steuer- oder medizinische Beratung.
- Preise (Preisliste 29.12.2026): 100 Minuten: 49 €; 250 Minuten: 109 €; 500 Minuten: 199 €; 1.000 Minuten: 369 €; 2.500 Minuten: 849 €; 5.000 Minuten: 1599 € pro Monat, Endpreise, keine USt. gemäß § 19 UStG. 250 zusätzliche Gesprächsminuten für 119 € einmalig, nur auf Wunsch; keine automatische Abbuchung. Ungenutzte Zusatzminuten verfallen am Ende des laufenden Abrechnungszeitraums. Optional zum aktiven Abo gibt es die Avatar-Erweiterung für 49 € monatlich ohne zusätzliche Telefonminuten. Noch nicht buchbar. Altverträge unverändert; Neukauf und Aktivierung bis zur technischen Freigabe gesperrt. Preisänderungen nur durch den Owner.
- Verbindliche Tarifdefinition: `tarife.json` (Preise, Inklusivminuten, freiwilliges Zusatzpaket und getrennte Altverträge). Konsistenztest für alle unten genannten Stellen, Pitch-Deck und Mandanteneinrichtung: `node scripts/check-tarife.mjs` (muss vor jedem PR grün sein).
- Jede Preis- oder Paketänderung an **allen** Stellen gleichzeitig: `index.html`, `chatbot.js`, `onboarding.html`, `anleitung.html`, `produktmappe.html`, `vertical-voice-agent-produktmappe.md`, Pitch-Deck. Prüfen mit
  `grep -rn -i "€\|minute" --include=*.html --include=*.js --include=*.md . | grep -v workers/`
  Das Pitch-Deck (`.pptx`) erfasst grep nicht – separat prüfen:
  `unzip -p vertical-voice-agent-pitch-deck.pptx 'ppt/slides/*.xml' | grep -o '<a:t>[^<]*</a:t>' | grep -i -E '€|minute'`
- Sprachdemos nie erfinden oder generieren. Neue Demos nur mit Owner-Freigabe; Quelle und Text in `audio/credits.json` dokumentieren.

## 5. Technische Regeln Landingpage
- Bestehende Komponenten und Styles wiederverwenden, kein neues Framework, keine externen Skripte oder Tracker.
- `.page` muss `overflow:clip` behalten (sonst verschieben Anker-Sprünge die Seite, siehe Commit 3cfd00c).
- Erhalten: 6 Demo-Player, `voices.json`, Anker `#demos #stimmen #branchen #sicherheit #pakete #service #faq #telefon`, WhatsApp-Link des Onboarding-Service, Links auf Onboarding/Anleitung/Telefonie.
- Barrierefreiheit: Textkontrast ≥ 4,5:1 (kein `#8A95AC` für Text), sichtbarer Fokus, `<main>`, Touch-Ziele ≥ 24 px, `prefers-reduced-motion` respektieren.

## 6. Prüfung vor jedem PR
- Lokal starten: `python3 -m http.server 8080` im Repo-Wurzelverzeichnis.
- Alle 6 Player spielen, alle internen Links/Anker erreichbar, kein seitliches Scrollen bei 375 / 390 / 768 / 1024 / 1280 / 1920 px.
- Chromium, Firefox und WebKit (z. B. Playwright).
- Lighthouse mobil: Performance ≥ 95, Accessibility ≥ 95.
- Worker (nur bei Backend-Aufträgen): `cd workers/vva-sip-webhook && npm test`.

## 7. Offene Punkte (Stand Entwurf)
- Produktname: Seite nutzt „Vertical Voice Agent“ (Titel, Logo, Footer „eigenständiges Produkt außerhalb von RealSyncDynamics.AI“), Hero-Eyebrow „SYNC Voice“. Einheitliche Benennung durch den Owner festlegen.
