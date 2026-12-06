# Branchen-Landingpages für Vertical Voice Agent

Status: Entwurf. Die acht Seiten liegen im Repo unter `branchen/` und sind lokal prüfbar (`python3 -m http.server 8080` → `http://localhost:8080/branchen/`). Öffentlich erst nach Owner-Freigabe und Merge auf `main` unter `https://voice.realsyncdynamicsai.de/branchen/<slug>/`. Alle Seiten tragen `noindex`, bis der Owner sie freigibt.

Jede Seite hat einen eigenen Aufbau (Reihenfolge und Bausteine unterscheiden sich), Nutzen, typische Anrufe, Hörbeispiel oder Gesprächsbeispiel, Grenzen, FAQ und einen CTA, der das Onboarding mit vorausgewählter Branche öffnet (`onboarding.html?branche=<key>`). Kanzlei und Steuerberatung haben keine Audio-Demo; dort steht ein als fiktiv gekennzeichnetes Textbeispiel. Preise stehen nicht auf den Branchenseiten, sondern nur verlinkt auf `index.html#pakete`.

## Gemeinsames Grundgerüst

Jede Branchen-Seite erhält eine eigene URL und Suchmaschinen-Metadaten, aber eigene Ansprache, Beispiele, FAQ und Handlungsaufruf. Der Nutzerweg: Problem erkennen → passenden Branchenfall sehen → Funktionsgrenzen verstehen → Demo oder Beratung anfragen.

1. Branchenbezogene Headline und kurzer Nutzen
2. Drei typische Anruf-Situationen
3. Gesprächsbeispiel oder Audio-Demo
4. Ablauf: Anruf → Anliegenaufnahme → Tool-Aktion nur mit aktiver Integration → Übergabe, wenn nötig
5. Branchen-FAQ
6. Grenzen, Voraussetzungen, Datenschutz und Integrationen
7. CTA für Demo/Einrichtung

Keine erfundenen Kundenlogos, Erfolgszahlen, Anbieteranbindungen oder Verfügbarkeitsversprechen. Jede Seite kennzeichnet, welche Aktionen produktiv verfügbar sind und welche erst nach technischer Anbindung funktionieren.

## 1. Handwerk

- URL: `/branchen/handwerk/` · Datei: [`branchen/handwerk/index.html`](../branchen/handwerk/index.html)
- Headline: **Mehr Zeit auf der Baustelle. Anfragen trotzdem geordnet aufnehmen.**
- Nutzen: Störungsmeldungen und Terminwünsche aufnehmen, Einsatzgebiet und Dringlichkeit erfassen, Bereitschaftsweg nach Kundenregeln nutzen.
- Beispiel: Rohrbruch → Einsatzort und Rückrufnummer erfassen → akute Gefahr erfragen → Bereitschaftsdienst übergeben.
- FAQ-Ideen: Welche Gewerke? Welches Einsatzgebiet? Wie läuft ein Notdienst-Anruf?
- CTA: **Handwerks-Demo anfragen**
- Kundenvorlage: Gewerk, Einsatzgebiet, Notdienstzeiten, Rückrufziel, häufige Schadensbilder.

## 2. Metzgerei

- URL: `/branchen/metzgerei/` · Datei: [`branchen/metzgerei/index.html`](../branchen/metzgerei/index.html)
- Headline: **Vorbestellungen aufnehmen, während Ihr Team an der Theke arbeitet.**
- Nutzen: Öffnungszeiten, Filialinfos und Bestellwünsche aufnehmen; verbindliche Waren- und Allergenfragen ans Fachpersonal geben.
- Beispiel: Kunde möchte Ware fürs Wochenende vorbestellen → Produkt/Menge/Abholzeit erfassen → Verfügbarkeit als unbestätigt markieren.
- FAQ-Ideen: Bis wann vorbestellen? Wo abholen? Wer beantwortet Allergen- und Spurenfragen?
- CTA: **Metzgerei-Vorlage einrichten** (zweiter CTA: Hörbeispiel)
- Kundenvorlage: Filialen, Vorbestellfristen, Sortiments-FAQ, Abholfenster, Fachpersonal-Kontakt.

## 3. Rechtsanwaltskanzlei

- URL: `/branchen/kanzlei/` · Datei: [`branchen/kanzlei/index.html`](../branchen/kanzlei/index.html)
- Headline: **Wichtige Kanzleianrufe strukturiert aufnehmen und richtig weiterleiten.**
- Nutzen: Rückrufwünsche und Anliegenkategorie erfassen, Fristsachen sichtbar weiterleiten.
- Beispiel: Anrufer nennt ein Zustellungsdatum → Agent notiert nur die Angabe des Anrufers → keine Fristenprüfung oder Rechtsberatung → Übergabe ans Sekretariat.
- FAQ-Ideen: Welche Angaben helfen beim Rückruf? Wie werden Eilsachen weitergeleitet? Wann entsteht ein Mandat?
- CTA: **Kanzlei-Demo anfragen**
- Kundenvorlage: Rechtsgebiete, Sekretariatszeiten, Eilweg, Erstkontaktfragen, verbotene Aussagen.

## 4. KFZ-Werkstatt

- URL: `/branchen/kfz-werkstatt/` · Datei: [`branchen/kfz-werkstatt/index.html`](../branchen/kfz-werkstatt/index.html)
- Headline: **Werkstattanfragen annehmen, auch wenn die Serviceannahme beschäftigt ist.**
- Nutzen: Terminwünsche, Fahrzeuganliegen und Rückrufbitten geordnet erfassen; Sicherheitsfälle übergeben.
- Beispiel: Warnleuchte und Rauchentwicklung → keine Weiterfahr-Empfehlung → direkte Übergabe an Serviceannahme oder Notfallhinweis.
- FAQ-Ideen: Welche Fahrzeugdaten bereithalten? Wie werden Reifenwechseltermine angefragt? Was gilt bei einer Panne?
- CTA: **Werkstatt-Vorlage einrichten**
- Kundenvorlage: Marken/Gewerke, Annahmezeiten, Fahrzeugdaten, Terminarten, Pannenweg.

## 5. Gastronomie, Bäckerei & Pizza-Service

- URL: `/branchen/gastronomie-baeckerei-pizza/` · Datei: [`branchen/gastronomie-baeckerei-pizza/index.html`](../branchen/gastronomie-baeckerei-pizza/index.html)
- Headline: **Bestell- und Reservierungsanfragen aufnehmen, wenn der Betrieb auf Hochtouren läuft.**
- Nutzen: Abholung, Liefergebiet, Tischreservierungswünsche oder Vorbestellungen passend zum Betrieb erfassen.
- Beispiel: Pizza-Lieferanfrage → Adresse und Bestellung aufnehmen → Liefergebiet/Verfügbarkeit nur aus angebundenem, aktuellem System bestätigen.
- FAQ-Ideen: Liefern Sie an diese Adresse? Bis wann kann ich vorbestellen? Wo bekomme ich sichere Allergeninformationen?
- CTA: **Gastro-Demo ansehen**
- Kundenvorlage: Menü/Angebot, Liefergebiet, Öffnungszeiten, Reservierungsregeln, Allergenkontakt.

## 6. Hausverwaltung

- URL: `/branchen/hausverwaltung/` · Datei: [`branchen/hausverwaltung/index.html`](../branchen/hausverwaltung/index.html)
- Headline: **Schadensmeldungen sortieren und dringende Fälle an die richtige Stelle bringen.**
- Nutzen: Objekt, Wohnung, Problem, Dringlichkeit und Erreichbarkeit aufnehmen; Bereitschaftsweg klar abbilden.
- Beispiel: Wasserschaden → Adresse und Ausmaß erfragen → definierte Havarie-Regel anwenden → Übergabe an Bereitschaft.
- FAQ-Ideen: Welche Angaben braucht eine Schadensmeldung? Wer ist außerhalb der Bürozeit zuständig? Wie folgt die Rückmeldung?
- CTA: **Hausverwaltungs-Demo anfragen**
- Kundenvorlage: Objekte, Notfallkategorien, Bereitschaft, Ticket-/Mietersystem, Eskalationsregeln.

## 7. Arzt- und Zahnarztpraxis

- URL: `/branchen/arztpraxis/` · Datei: [`branchen/arztpraxis/index.html`](../branchen/arztpraxis/index.html)
- Headline: **Das Praxisteam bleibt erreichbar, während Behandlungen weiterlaufen.**
- Nutzen: Termin- und Rückrufwünsche nach Praxisregeln erfassen; dringende Anliegen an Menschen leiten.
- Beispiel: Akute starke Beschwerden → keine Diagnose → Hinweis auf 112 bei Lebensgefahr und Übergabe ans Praxisteam.
- FAQ-Ideen: Wie hinterlasse ich einen Terminwunsch? Wie erreiche ich das Team bei dringenden Beschwerden? Wo frage ich Befunde an?
- CTA: **Praxis-Demo anfragen**
- Kundenvorlage: Sprechzeiten, Terminarten, Rückrufprozess, Notfallregeln, freigegebene Antworten. Medizinische Daten nur bei passender Datenschutz- und Anbieterprüfung verarbeiten.

## 8. Steuerberatung

- URL: `/branchen/steuerberatung/` · Datei: [`branchen/steuerberatung/index.html`](../branchen/steuerberatung/index.html)
- Headline: **Mandantenanrufe aufnehmen und dringende Anliegen sichtbar machen.**
- Nutzen: Anliegenkategorie, Rückrufwunsch und vom Anrufer genannte Frist dokumentieren; keine fachliche Prüfung oder Zusage.
- Beispiel: Einspruchsfrist wird genannt → Angabe als unbestätigt erfassen → sofort ans Kanzleiteam übergeben.
- FAQ-Ideen: Welche Unterlagen helfen beim Rückruf? Wie kennzeichne ich ein dringendes Schreiben? Wann meldet sich die Kanzlei?
- CTA: **Steuerberatungs-Demo anfragen**
- Kundenvorlage: Beratungsfelder, Kanzleizeiten, Rückrufregeln, Eilweg, erlaubte Antworten.

## Wiederverwendbare Kundenvorlage

Jede Branchen-Seite kann danach kundenspezifisch angepasst werden: Firmenname, Logo/Farben, Leistungen, Gebiet/Standorte, Öffnungszeiten, Preise oder Preisgrenzen, Kontaktwege, geprüfte FAQ, freigegebene Integrationen, CTA und Impressums-/Datenschutzhinweise. Bei Unsicherheit über Fakten, Verfügbarkeit, Preise oder Fachauskünfte soll die Seite zur Rückfrage oder zum menschlichen Kontakt führen.

## Seitenaufbau je Branche (umgesetzt)

| Branche | Datei | Aufbau | Demo | Onboarding-Key |
|---|---|---|---|---|
| Handwerk | `branchen/handwerk/index.html` | Notdienst-Ablauf → Situationen → Hörbeispiel → Grenzen → FAQ → CTA | `audio/handwerk.mp3` | `trades` |
| Metzgerei | `branchen/metzgerei/index.html` | Hörbeispiel → Vorbestellzettel (Tabelle) → Situationen → FAQ → CTA | `audio/metzgerei.mp3` | `butcher` |
| Rechtsanwaltskanzlei | `branchen/kanzlei/index.html` | Grenzen zuerst → Gesprächsbeispiel → Ablauf → FAQ → CTA | Text, fiktiv | `law_office` |
| KFZ-Werkstatt | `branchen/kfz-werkstatt/index.html` | Situationen → Sicherheitsfall → Hörbeispiel (mit Hinweis Zielzustand Kalender) → FAQ → CTA | `audio/kfz.mp3` | `auto_repair` |
| Gastronomie, Bäckerei & Pizza | `branchen/gastronomie-baeckerei-pizza/index.html` | Bestellung vs. Reservierung → Hörbeispiel → Allergene → FAQ → CTA | `audio/gastronomie.mp3` | `gastronomy` |
| Hausverwaltung | `branchen/hausverwaltung/index.html` | Checkliste Schadensmeldung → Notfallkategorien (Tabelle) → Hörbeispiel → FAQ → CTA | `audio/hausverwaltung.mp3` | `property_management` |
| Arzt- & Zahnarztpraxis | `branchen/arztpraxis/index.html` | 112-Hinweis → Hörbeispiel → Ablauf → Datenschutz → FAQ → CTA | `audio/praxis.mp3` | `medical_practice` |
| Steuerberatung | `branchen/steuerberatung/index.html` | Gesprächsbeispiel → Fristsachen → Grenzen → FAQ → CTA | Text, fiktiv | `tax_advisory` |

Übersicht: `branchen/index.html`. Gemeinsame Dateien: `branchen/branchen.css`, `branchen/player.js` (kein Framework, keine externen Skripte).

Im Export des Onboardings (`.json` und `.md`) stehen je Branche `landing_page_requirements.template_page_path`, `template_page_url_after_release` und `template_page_published: false`.
