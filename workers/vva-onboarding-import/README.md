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
