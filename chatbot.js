/* Vertical Voice Agent – Hilfe-Chatbot (offline, regel- & FAQ-basiert, keine externe API, keine Daten werden gesendet) */
(function () {
  const FAQ = [
    { k: ["preis","kosten","ust","umsatzsteuer","paket","pakete","starter","professional","kanzlei","praxis","euro","€","monat","mwst"],
      a: "Es gibt drei Pakete (monatlich; gemäß § 19 UStG wird keine Umsatzsteuer berechnet): Starter 89 € (nur Web, 300 Minuten inklusive), Professional 199 € (Web plus Telefonie-Option, 1.000 Minuten) und Kanzlei / Praxis 349 € (Web plus Telefonie-Option, Datenschutzprüfung inklusive, 1.200 Minuten). Je Paket 1 Agent." },
    { k: ["minute","minuten","inklusiv","mehrminuten","folgepreis","überschreit"],
      a: "Inklusivminuten: Starter 300, Professional 1.000, Kanzlei / Praxis 1.200 pro Monat. Abgerechnet wird der monatliche Paketpreis." },
    { k: ["abrechnung","abgerechnet","rechnung","aufgebraucht","verbraucht","kontingent","zusatzkosten","aufrunden","telefonkosten"],
      a: "Sie zahlen nur den festen Monatspreis Ihres Pakets, ohne Zusatzminuten. Am Telefon zählt die Gesprächsdauer je Anruf, aufgerundet auf volle Minuten; das Kontingent gilt je Kalendermonat. Ist es aufgebraucht, nimmt der Telefonassistent bis zum Monatsende keine weiteren Anrufe an, es entstehen keine Zusatzkosten. Rufnummer und Gebühren Ihres Telefonie-Anbieters rechnet Ihr Anbieter ab. Übersicht: Abschnitt Pakete, Abrechnung im Überblick." },
    { k: ["branche","branchen","vorlage","handwerk","metzgerei","kfz","werkstatt","gastronomie","bäckerei","pizza","lieferservice","hausverwaltung","kanzlei","arzt","zahnarzt","steuer"],
      a: "Es gibt 8 Branchenvorlagen: Handwerk, Metzgerei, KFZ-Werkstatt & Autohaus, Gastronomie, Bäckerei & Pizza-Service, Hausverwaltung (Sensibilität standard) sowie Rechtsanwaltskanzlei, Arzt- & Zahnarztpraxis und Steuerberatung (erhöhte Sensibilität – Aktivierung nur nach dokumentierter Datenschutzprüfung)." },
    { k: ["metzgerei","metzger","fleischer"],
      a: "In der Vorlage Metzgerei ist keine Terminbuchung freigegeben. Terminwünsche werden als Rückruf-Ticket erfasst. Bei Allergiefragen übergibt der Assistent an Ihr Fachpersonal und gibt keine Allergie- oder Spurenfreiheitsgarantie." },
    { k: ["kalender","google","outlook","calendar"],
      a: "Die Kalenderanbindung (Google Kalender, alternativ Outlook) ist in Vorbereitung und noch nicht verfügbar. Im Onboarding können Sie Ihren bevorzugten Kalender bereits vormerken. Bis dahin nimmt der Assistent Terminwünsche auf, und Sie bestätigen die Termine selbst." },
    { k: ["zielkalender","calendar_id","bestimmter kalender","welcher kalender"],
      a: "Einen Zielkalender (E-Mail-Adresse) können Sie im Onboarding vormerken. Er wird verwendet, sobald die Kalenderanbindung verfügbar ist." },
    { k: ["termin","buchung","buchen","terminbuchung","frei","belegt","doppelt"],
      a: "Derzeit bucht der Assistent keine Termine fest. Er nimmt Terminwünsche mit Name, Rückrufnummer und Anliegen auf und beachtet dabei Ihre Öffnungszeiten, Feiertage und Betriebsferien. Die direkte Buchung mit Kalenderprüfung ist in Vorbereitung und wird nur dort aktiviert, wo Sie sie freigeben." },
    { k: ["öffnungszeit","öffnungszeiten","geschäftszeit","uhrzeit","wochenende","samstag","sonntag"],
      a: "Termine nur innerhalb Ihrer Öffnungszeiten (Zeitzone Europe/Berlin). Wenn Sie nichts eintragen, gilt Montag bis Freitag 08:00–18:00, Samstag und Sonntag geschlossen. Im Onboarding (Schritt 3) können Sie eigene Zeiten pro Tag eintragen." },
    { k: ["feiertag","feiertage","betriebsferien","urlaub","schließtag","geschlossen","bundesland"],
      a: "Gesetzliche Feiertage können Sie pro Bundesland automatisch sperren lassen (Standard Thüringen, wenn aktiviert). Zusätzlich tragen Sie einzelne Schließtage und Betriebsferien ein. Ohne Eintrag wird nichts gesperrt – dann gelten nur die Öffnungszeiten." },
    { k: ["fail","closed","sicherheit","gesperrt","pausiert","freigabe","validierung"],
      a: "Fail-Closed heißt: Der Assistent wird nur aktiv, wenn alle Pflichtfreigaben vorliegen. Fehlt etwas (z. B. KI-Offenlegung, Telefonie-Freigabe, Datenschutzprüfung bei sensiblen Branchen, Aufbewahrungsfrist bei Aufzeichnung), wird er pausiert und alle Werkzeuge sind gesperrt." },
    { k: ["ki","offenlegung","kennzeichnung","ki-assistent","transparenz"],
      a: "Der Assistent sagt in jeder Begrüßung, dass ein KI-Assistent spricht. Ohne diese KI-Offenlegung ist keine Aktivierung möglich." },
    { k: ["telefon","telefonie","anruf","rufnummer"],
      a: "Telefonie gibt es ab Paket Professional und nur mit ausdrücklicher Telefonie-Freigabe (Häkchen im Onboarding, Schritt 4). Starter ist reiner Web-Sprachassistent." },
    { k: ["aufzeichnung","aufnahme","transkript","recording","speicher","aufbewahrung"],
      a: "Aufzeichnung oder Transkript-Speicherung nur mit ausdrücklicher Freigabe und einer festgelegten Aufbewahrungsfrist in Tagen. Sonst greift die Fail-Closed-Sperre." },
    { k: ["datenschutz","dsgvo","privacy","datenschutzprüfung","elevated","sensibel"],
      a: "Für Kanzlei, Arzt- & Zahnarztpraxis und Steuerberatung ist eine dokumentierte Datenschutzprüfung Pflicht, bevor der Assistent aktiv wird. Eine garantierte Compliance-Zusage geben wir nicht." },
    { k: ["whatsapp","einrichten lassen","onboarding-service","service","webseite","website","homepage","landingpage","landing page"],
      a: "Unser Onboarding-Service richtet Ihren Telefonassistenten gemeinsam mit Ihnen ein – schreiben Sie uns per WhatsApp an 0176 40132161 (wa.me/4917640132161). Umfang und Konditionen besprechen wir vorab. Fragen Sie dort auch nach unserer Webseiten-Erstellung: individuelle Webseiten, Homepages und Landingpages." },
    { k: ["onboarding","einrichten","einrichtung","starten","anleitung","klick","schritt","wie geht"],
      a: "Self-Service in 6 Schritten auf der Onboarding-Seite: 1. Branche wählen, 2. Betriebsdaten, Paket, Kanal und Kalender, 3. Öffnungszeiten, Feiertage, Betriebsferien, 4. Freigaben (KI-Offenlegung, Telefonie, Datenschutz), 5. Live-Status und Testgespräche prüfen, 6. Konfiguration und Protokoll herunterladen. Die Klickanleitung finden Sie unter anleitung.html." },
    { k: ["json","konfig","konfiguration","download","herunterladen","protokoll","datei"],
      a: "Im letzten Schritt laden Sie die Konfiguration (.json) und das Onboarding-Protokoll (.md) herunter. Die Konfiguration enthält alle Ihre Einstellungen inklusive Kalender, Öffnungszeiten und Schließtagen – ohne Passwörter oder Zugangsdaten." },
    { k: ["angebot","anfrage","anfragen","vertrag"],
      a: "Eine Angebotsanfrage ist nicht nötig – Sie können alles selbst im Onboarding einrichten. Wer ein schriftliches Angebot möchte, kann es optional auf der Startseite unter „Angebot anfragen“ erzeugen." },
    { k: ["anbieter","impressum","wer","kontakt","firma","steiner"],
      a: "Anbieter: Dominik Steiner, Einzelunternehmen, Schwarzburger Str. 31, 98724 Neuhaus am Rennweg (Thüringen). Der Vertical Voice Agent ist ein eigenständiges Produkt außerhalb von RealSyncDynamics.AI. Kontakt: realsyncdynamics@gmail.com oder per WhatsApp an 0176 40132161." },
    { k: ["stimme","stimmen","voice","grok","sprecher"],
      a: "Sie wählen im Onboarding eine von 28 Grok-Stimmen (alle sprechen Deutsch, Standard: eve). Empfohlen für Betriebe: castor, atlas, celeste, ursa, rigel, lux, ara, rex, sal; für Kanzlei/Praxis/Steuerberatung: lux, liora, aurora, celeste. Die Hörbeispiele auf der Website sind echte Grok-Stimmen." },
    { k: ["sip","rufnummer","telefonie anbinden","nummer anbinden","weiterleitung"],
      a: "Für Telefonie brauchen Sie: Paket Professional oder Kanzlei/Praxis, eigene Rufnummer, einen SIP-Trunk bei einem Anbieter, eine Übergabe-Nummer und die ausdrückliche Telefonie-Freigabe (bei Kanzlei/Praxis/Steuerberatung zusätzlich die Datenschutzprüfung). Bis dahin bleibt der Agent gesperrt. Details: telefonie.html" },
    { k: ["telefon","anruf","rückruf","ticket"],
      a: "Der Telefonassistent führt echte Gespräche: KI-Hinweis, Anliegen erfragen, Angaben nachfragen, Zusammenfassung bestätigen – dann Terminwunsch aufnehmen (direkte Kalenderbuchung in Vorbereitung) oder Rückruf-Ticket anlegen. Notfälle und kritische Stichworte gehen sofort an Ihr Team." },
    { k: ["pitch","deck","präsentation","produktmappe","unterlagen"],
      a: "Unterlagen: Produktmappe (produktmappe.html) und Vertriebs-Pitch-Deck (vertical-voice-agent-pitch-deck.pptx) – beide auf der Startseite verlinkt." },
    { k: ["übergabe","mitarbeiter","mensch","handoff","weiterleiten"],
      a: "Bei kritischen Stichworten (z. B. Gasgeruch, Rohrbruch, Allergie, Fristsache, medizinischer Notfall) übergibt der Assistent sofort an Ihr Team. Den Übergabe-Kontakt tragen Sie im Onboarding in Schritt 2 ein." }
  ];
  const DANGER = ["notfall","gasgeruch","gas riecht","brand","feuer","rohrbruch","atemnot","brustschmerz","blutung","bewusstlos","unfall","lebensgefahr","suizid"];
  const ADVICE = ["rechtsberatung","rechtlich","klage","anwalt","frist","einspruch","kündigung","diagnose","medikament","krankschreibung","symptom","steuerberatung","steuern sparen","finanzamt","steuererklärung","vertrag prüfen","haftung"];
  const GUARANTEE = ["garantie","garantiert","dsgvo-konform garant","100 %","100%","rechtssicher"];
  const SUGGEST = ["Was kosten die Pakete?","Wie funktioniert das Onboarding?","Google oder Outlook?","Wann wird ein Termin gebucht?","Was heißt Fail-Closed?"];

  function norm(s){return s.toLowerCase().replace(/[^a-zäöüß0-9€% -]/g," ");}
  function answer(q){
    const t = norm(q);
    if (DANGER.some(w=>t.includes(w)))
      return "Bei akuter Gefahr oder einem Notfall wählen Sie bitte sofort den Notruf 112 (Feuerwehr/Rettungsdienst) bzw. 110 (Polizei) oder den zuständigen Notdienst. Ich bin nur ein Hilfe-Bot für dieses Produkt.";
    if (ADVICE.some(w=>t.includes(w)))
      return "Dazu kann ich keine Rechts-, Medizin- oder Steuerberatung geben und keine Fristen prüfen. Bitte wenden Sie sich an eine zugelassene Fachperson. Bei Fragen zum Produkt schreiben Sie an realsyncdynamics@gmail.com.";
    let best=null, score=0;
    for (const f of FAQ){ let s=0; for (const k of f.k) if (t.includes(k)) s += k.length>4?2:1; if (s>score){score=s;best=f;} }
    let out = best && score>0 ? best.a : "Dazu habe ich keine gesicherte Information. Ich beantworte Fragen zu Paketen, Preisen, Branchen, Onboarding, Kalender, Terminbuchung und Sicherheit. Für alles andere: realsyncdynamics@gmail.com.";
    if (GUARANTEE.some(w=>t.includes(w))) out = "Hinweis: Wir geben keine garantierte Compliance- oder Erfolgszusage. " + out;
    return out;
  }
  function init(){
const host=document.createElement('div');
document.body.append(host);
const root=host.attachShadow({mode:'open'});
root.innerHTML=`
<style>
:host{position:fixed;right:clamp(12px,2vw,28px);bottom:calc(16px + var(--bar,0px));z-index:42;font:15px/1.45 Arial,sans-serif;color:#181915;text-align:left}
*{box-sizing:border-box}[hidden]{display:none!important}
button,input{font:inherit;color:inherit}button,a{cursor:pointer;touch-action:manipulation}
button{border:0;background:transparent;min-height:40px;padding:8px 11px;border-radius:22px;font-weight:bold}
button:hover,a:hover{filter:brightness(.91);text-decoration:underline}
:focus-visible{outline:3px solid #d78030;outline-offset:1px}
#launch,section{box-shadow:0 10px 38px #19120738,0 2px 6px #0002;border:1px solid #d7bc91}
#launch{background:#191a16;color:white;display:flex;align-items:center;gap:9px;padding:12px 18px;border-radius:34px}
svg{display:block;width:23px;height:23px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
#launch svg{color:#efc38a}
section{background:#f6f4ee;width:min(398px,calc(100vw - 28px));height:min(610px,calc(100dvh - 38px - var(--bar,0px)));border-radius:23px;overflow:hidden;display:flex;flex-direction:column}
header,form,footer{display:flex;align-items:center;gap:7px;flex-shrink:0}
header{background:#191a16;color:white;padding:13px 12px}
b{color:#edc188;font-size:18px}header div{flex:1}
small{display:block;font-size:12px}
#close{font-size:24px;padding:0 10px}
#log{flex:1;overflow:auto;overscroll-behavior:contain;padding:16px;min-height:50px}
p{padding:12px 14px;background:white;border-radius:16px 16px 16px 4px;margin:0 15px 10px 0;white-space:pre-line;overflow-wrap:anywhere}
.me{background:#282a24;color:white;margin:14px 0 10px auto;width:fit-content;max-width:90%;border-radius:16px 16px 4px 16px}
#log button,#log a{display:inline-block;color:#543918;border:1px solid #c9ab7f;background:#fffaf0;margin:3px 4px 2px 0;font-size:14px;text-decoration:none;padding:9px 12px;border-radius:22px;font-weight:bold}
form{padding:10px 12px 6px;border-top:1px solid #dedacd}
input{flex:1;min-width:0;border:1px solid #cdc8bb;padding:11px 13px;border-radius:22px;font-size:16px}
form button{padding:10px;background:#e8bc83}
#mic{background:#e5e1d6}#mic[aria-pressed=true]{background:#952f24;color:white}
footer{padding:0 13px 8px;justify-content:space-between;font-size:13px}
footer a{color:inherit}footer button{padding:5px}
#status{font-size:13px;padding:0 15px}#status:empty{display:none}
@media(max-height:520px){:host(:has(section:not([hidden]))){bottom:6px}section{height:calc(100dvh - 12px)}header{padding:4px 10px}footer{padding-bottom:0}}
</style>
<button id="launch" aria-expanded="false" aria-controls="chat"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 18l-2 4 7-3h6a6 6 0 006-6V9a6 6 0 00-6-6H8a6 6 0 00-6 6v4q0 3 3 5M8 9h8M8 13h5"/></svg>SYNC Voice fragen</button>
<section hidden id="chat" role="dialog" aria-label="SYNC Kundenchat">
<header><div><b>SYNC</b> · Kundenchat<small>Automatischer Assistent von Sync &amp; AI</small></div><button id="reset" aria-label="Verlauf löschen und neu starten">Neu</button><button id="close" aria-label="Chat schließen">×</button></header>
<div id="log" role="log" aria-live="polite" tabindex="0"></div>
<form><input maxlength="500" placeholder="Deine Frage …" aria-label="Deine Frage" autocomplete="off" required>
<button id="mic" type="button" aria-label="Spracheingabe starten" aria-pressed="false" title="Spracheingabe"><svg viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0014 0M12 18v4M9 22h6"/></svg></button>
<button aria-label="Senden"><svg viewBox="0 0 24 24"><path d="M12 21V3M4 11l8-8 8 8"/></svg></button></form>
<div role="status" id="status"></div>
<footer><button id="sound" aria-pressed="false">Ton aus</button><button id="contact">Dominik fragen</button><a href="https://webdesign.realsyncdynamicsai.de/datenschutz.html" target="_blank" rel="noopener">Datenschutz</a></footer>
</section>`;
const $=s=>root.querySelector(s), log=$('#log'), input=$('input'), mic=$('#mic'), sound=$('#sound'), status=$('#status');
const bar=document.querySelector('.mobile-contact');
if(bar){const resize=()=>host.style.setProperty('--bar',bar.offsetHeight+'px');resize();new ResizeObserver(resize).observe(bar)}
let topic='';
function reply(q){return [answer(q)]}
const mittel=false;
const web='https://webdesign.realsyncdynamicsai.de';
function message(text,links,user=false){
 const p=document.createElement('p');p.textContent=text;if(user)p.className='me';log.append(p);
 for(const [label,url] of Object.entries(links||{})){
 const link=document.createElement('a');link.textContent=label;link.href=url.startsWith('/')?web+url:url;link.target='_blank';link.rel='noopener noreferrer';log.append(link)}
 log.scrollTop=log.scrollHeight;
}
const synth=window.speechSynthesis, Rec=window.SpeechRecognition||window.webkitSpeechRecognition;
let audio=false,approved=false,rec=null,last='',spoken=null;
function silence(){if(spoken){spoken=null;synth.cancel()}}
function speak(){
 silence();if(!audio||!last)return;
 const u=new SpeechSynthesisUtterance(last.replaceAll('€',' Euro ').replace('Sync & AI','Sync und A I'));
 u.lang='de-DE';u.rate=.98;
 const voices=synth.getVoices().filter(v=>/^de[-_]/i.test(v.lang));
 const v=voices.find(v=>/natural|premium|neural/i.test(v.name))||voices.find(v=>/de-DE/i.test(v.lang));
 if(v)u.voice=v;
 spoken=u;u.onerror=()=>{if(spoken===u)status.textContent='Vorlesen ist gerade nicht verfügbar.'};u.onend=()=>{if(spoken===u)spoken=null};synth.speak(u)
}
function stop(){if(rec){const r=rec;rec=null;r.abort()}mic.setAttribute('aria-pressed','false');mic.setAttribute('aria-label','Spracheingabe starten');status.textContent='';silence()}
function ask(q){
 q=q.trim();if(!q)return;stop();message(q,null,true);input.value='';
 const [answer,links]=reply(q);last=answer;message(answer,links);speak()
}
function start(){
 stop();log.replaceChildren();topic='';input.value='';
 last='Hallo! Ich bin SYNC Voice, der automatische Hilfe-Bot. Frag mich nach Paketen, Onboarding oder Kalendern. Bitte keine sensiblen Daten nennen.';
 message(last);
 for(const label of SUGGEST){
 const btn=document.createElement('button');btn.textContent=label;btn.onclick=()=>ask(label);log.append(btn)}
 log.scrollTop=0
}
function allow(){return approved||(approved=confirm('Für Spracheingabe und Vorlesen können Browser oder Betriebssystem Audio bzw. Antworttexte an externe Sprachdienste senden. Bitte keine sensiblen Daten nennen. Sprachfunktionen für diesen Besuch erlauben?'))}
function setAudio(on){audio=on;sound.textContent=on?'Ton an':'Ton aus';sound.setAttribute('aria-pressed',String(on));if(!on)silence()}
sound.disabled=!synth;if(!synth)sound.textContent='Kein Ton';
sound.onclick=()=>{if(audio)setAudio(false);else if(allow()){stop();setAudio(true);speak()}};
mic.onclick=()=>{
 if(!Rec){status.textContent='Keine Spracherkennung in diesem Browser. Bitte tippe deine Frage ein.';return}
 if(rec){stop();return}
 if(!allow())return;stop();if(synth&&sound.dataset.used!=='yes')setAudio(true);
 try{
 const r=rec=new Rec();r.lang='de-DE';r.continuous=false;r.interimResults=false;
 mic.setAttribute('aria-pressed','true');mic.setAttribute('aria-label','Aufnahme beenden');status.textContent='Ich höre zu … Zum Abbrechen erneut tippen.';
 r.onresult=e=>{if(rec===r)ask(e.results[0][0].transcript.slice(0,500))};
 r.onerror=e=>{if(rec===r){stop();status.textContent=e.error==='not-allowed'?'Mikrofon gesperrt. Bitte gib es im Browser frei oder tippe deine Frage.':'Sprache nicht erkannt. Versuch es erneut oder tippe deine Frage.'}};
 r.onend=()=>{if(rec===r){rec=null;stop()}};r.start()
 }catch{stop();status.textContent='Spracheingabe nicht verfügbar. Bitte tippe deine Frage.'}
};
sound.addEventListener('click',()=>sound.dataset.used='yes');
$('form').onsubmit=e=>{e.preventDefault();ask(input.value)};
$('#contact').onclick=()=>ask('Kontakt');
$('#reset').onclick=start;
function open(on){$('#chat').hidden=!on;$('#launch').hidden=on;$('#launch').setAttribute('aria-expanded',String(on));if(!on)stop();(on?$('#close'):$('#launch')).focus({preventScroll:true})}
$('#launch').onclick=()=>open(true);$('#close').onclick=()=>open(false);
root.addEventListener('keydown',e=>{if(e.key==='Escape')open(false)});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});
window.vvaChatAnswer=answer;window.vvaChatOpen=()=>open(true);
start();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
