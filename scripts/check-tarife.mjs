#!/usr/bin/env node
// Tarifkonsistenz – entscheidet nach Preisliste 29.12.2026, ohne Netz oder API-Key.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PAKETE } from "../workers/vva-sip-webhook/scripts/mandant.mjs";
import { validateTenant } from "../workers/vva-sip-webhook/src/core.js";
import { VOICE_FIELDS, buildInstructions, validateToolCall } from "../workers/vva-onboarding-import/src/voice.js";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const rd = p => readFileSync(join(ROOT, p), "utf8");
const T = JSON.parse(rd("tarife.json"));
const P = Object.entries(T.pakete);
const de = n => n.toLocaleString("de-DE");
const gross = n => eur2(n*119/100)+" brutto";
const eur2 = n => n.toLocaleString("de-DE", {minimumFractionDigits:2, maximumFractionDigits:2})+" €";
let pass = 0, fail = 0;
const check = (name, fn) => {try {fn(); pass++; console.log("PASS",name)} catch(e) {fail++; console.error("FAIL",name,e.message)}};
const contains=(s,x)=>assert.ok(s.includes(x),x);
check("Genau sechs neue versionierte Preise", () => {
  assert.deepEqual(P.map(([k,p])=>[k,p.inklusivminuten,p.preis_eur_monat]), [[100,49],[250,109],[500,199],[1000,369],[2500,849],[5000,1599]].map(([m,p])=>["minutes_"+m+"_v20261229",m,p]));
  assert.equal(T.status,"vorschau_nicht_buchbar");
  assert.deepEqual(T.topup,{id:"topup_250_v20261229",minuten:250,verfall:"Ende des laufenden Abrechnungszeitraums",preis_eur_einmalig:119,status:"vorschau_nicht_buchbar"});
  assert.deepEqual(Object.keys(T.legacy),["starter","professional","kanzlei"]);
  assert.deepEqual(Object.values(T.legacy).map(p=>[p.preis_eur_monat,p.inklusivminuten]),[[89,300],[199,1000],[349,1200]]);
  for (const [,p] of P) {assert.equal(p.checkoutReady,false);assert.equal(p.telefonie,false);assert.equal(p.zusatzminute_eur,null);}
});
const index=rd("index.html"), onb=rd("onboarding.html"), bot=rd("chatbot.js"), anl=rd("anleitung.html"), html=rd("produktmappe.html"), md=rd("vertical-voice-agent-produktmappe.md"), agents=rd("AGENTS.md");
const deckXml=execFileSync("unzip",["-p",join(ROOT,"vertical-voice-agent-pitch-deck.pptx"),"ppt/slides/*.xml"],{encoding:"utf8",maxBuffer:64*1024*1024});
const deck=[...deckXml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m=>m[1]).join("\n");
for(const [id,p] of P) {
  const name=p.name, price=p.preis_eur_monat, min=p.inklusivminuten;
  const label=name+": "+price+" €";
  check("Landingpage "+id,()=>{
    const card=[...index.matchAll(/<div class="plan(?: dark)?">([\s\S]*?)<a class="pbtn" href="onboarding.html\?paket=([^"]+)"/g)].find(m=>m[2]===id);
    assert.ok(card);contains(card[1],gross(price)+' inkl. 19 % USt.');contains(card[1],'<span class="price">'+de(price)+' €</span>');contains(card[1],de(min)+" Min. / Monat");
    contains(index,'<tr><td>'+name+'</td><td class="n"><strong>'+eur2(price)+' netto</strong><br><small>'+gross(price)+'</small></td><td class="n">'+de(min)+'</td><td class="n">'+(price/min).toFixed(3).replace(".",",")+" €"+'</td></tr>');
  });
  check("Onboarding "+id,()=>{
    assert.match(onb,new RegExp(id+': \\{ name: "'+name+'", net: '+price+', min: '+min+', over: null \\}'));
    assert.match(onb,new RegExp('<option value="'+id+'"[^>]*>'+price+',00 € netto / '+gross(price).replaceAll('.', '\\.')+' pro Monat \\('+de(min).replaceAll(".","\\.")+' Min. inkl.\\)'));
    contains(onb,JSON.stringify(Object.keys(T.pakete)));
  });
  check("Chatbot, Anleitung, Prompt und Owner-Regel "+id,()=>{
    for(const src of [bot,anl,buildInstructions(),agents])contains(src,label);
    assert.equal(validateToolCall("set_field",{field:"package",value:id}).ok,true);
  });
  check("Produktmappe "+id,()=>{
    contains(html,"<strong>"+name+"</strong></td><td><strong>"+price+",00 € netto</strong><br><small>"+gross(price)+"</small></td>");
    contains(md,"| **"+name+"** | "+price+",00 € netto / "+gross(price)+" | Web + Telefonie-Option nach Freigabe | "+de(min)+" Min. |");
  });
  check("Pitch-Deck "+id,()=>{contains(deck,price+",00 € / Monat\n"+de(min)+" Minuten/Monat inkl.");});
  check("Mandant "+id,()=>{
    assert.deepEqual(PAKETE[id],{package_pricing_eur_net:price,included_minutes:min,overage_eur_per_min:null});
    for(const pkg of [id,{key:id}]) {
      const t={package:pkg,effective_status:"active",valid:true,compliance_flags:{ai_disclosure_enabled:true,telephony_approved:true,privacy_review_documented:true},enabled_tools:["create_ticket"]};
      assert.ok(validateTenant(t,{allowed_tools:["create_ticket"]}).includes("VOICE_PACKAGE_PREVIEW_NOT_RELEASED"));
    }
  });
}
check("Optionen und Laufzeit",()=>{
  assert.deepEqual(T.avatar,{preis_eur_monat:49,zusatzminuten:0,status:T.status});
  for(const src of [index,onb,bot,anl,html,md,buildInstructions()]){
    contains(src,"Avatar-Erweiterung für 49 € monatlich");
    contains(src,"Zusatzminuten verfallen am Ende des laufenden Abrechnungszeitraums");
    assert.doesNotMatch(src,/(?<![\d.])(?:79|129|219|499|949|59)(?:,00)?\s?€/);
  }
  assert.doesNotMatch(index,/199,00 €<\/td><td class="n">1\.000</);
});
check("Exakte Paketlisten",()=>{
  assert.equal([...index.matchAll(/class="pbtn" href="onboarding.html\?paket=/g)].length,6);
  assert.deepEqual(VOICE_FIELDS.package.values,Object.keys(T.pakete));assert.deepEqual(Object.keys(PAKETE),Object.keys(T.pakete));
  for (const id of Object.keys(T.legacy))assert.equal(validateToolCall("set_field",{field:"package",value:id}).ok,false);
});
check("Onboarding bleibt gesperrt",()=>{contains(onb,'errors.push("VOICE_PACKAGE_PREVIEW_NOT_RELEASED")');contains(onb,'requested_status: "draft"');contains(onb,'telephony_approved: false');contains(onb,'MISSING_PRIVACY_REVIEW_FOR_ELEVATED');});
for(const [file,src] of Object.entries({"Landingpage":index,"Onboarding":onb,"Chatbot":bot,"Anleitung":anl,"Produktmappe HTML":html,"Produktmappe MD":md,"Pitch-Deck":deck,"Voice-Prompt":buildInstructions(),"Telefonie":rd("telefonie.html"),"Telefonie MD":rd("telefonie-anbinden.md")})){
  check(file+": keine alten Verkaufspreise / Kontingente",()=>{
    assert.doesNotMatch(src,/(?<![\d.])(?:89|349)(?:,00)?\s?€|(?<!\d)(?:300|1\.200|1200)\s*(?:Min\.|Minuten)/);
  });
}
for(const [file,src] of Object.entries({index,onb,bot,anl,html,md,voice:buildInstructions()})){
  check(file+": freiwilliges Zusatzpaket",()=>{contains(src,"250 zusätzliche Gesprächsminuten für 119 € einmalig");contains(src,"keine automatische Abbuchung");});
}
check("Pitch-Deck Zusatzpaket",()=>{contains(deck,"250 zusätzliche Minuten");contains(deck,"119,00 € einmalig");contains(deck,"Keine automatische Abbuchung");});
console.log("\n"+pass+" bestanden, "+fail+" fehlgeschlagen. Historische Seed-Migration bewusst unverändert.");
process.exitCode=fail?1:0;
