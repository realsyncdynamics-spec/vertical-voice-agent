// Prüft die echte Inline-Konfigurationslogik mit einem minimalen DOM-Doppel.
// Kein Browser-/Audio-/Live-Telefonie-Test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const root = new URL("../", import.meta.url);
const html = readFileSync(new URL("onboarding.html",root),"utf8");
const index = readFileSync(new URL("index.html",root),"utf8");
const cfg = JSON.parse(readFileSync(new URL("tarife.json",root),"utf8"));
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes("const PKG_PRICES"));
assert.ok(inline);
const links=[...index.matchAll(/class="pbtn" href="onboarding.html\?paket=([^"]+)"/g)].map(m=>m[1]);
assert.deepEqual(links,Object.keys(cfg.pakete));
for(const [id,p] of Object.entries(cfg.pakete)){
  const elements=new Map();
  for(const tag of html.matchAll(/<[a-zA-Z][^>]*\sid="([^"]+)"[^>]*>/g)){
    const value=tag[0].match(/\svalue="([^"]*)"/)?.[1]||"";
    elements.set(tag[1],{value,checked:/\schecked(?:\s|\/?>)/.test(tag[0]),style:{},classList:{toggle(){}}});
  }
  for(const [key,el] of elements){
    if(key.startsWith("bh-")&&key.endsWith("-from"))el.value="08:00";
    if(key.startsWith("bh-")&&key.endsWith("-to"))el.value="18:00";
  }
  const doc={getElementById:key=>{assert.ok(elements.has(key),"missing DOM id "+key);return elements.get(key)}};
  const context=vm.createContext({document:doc,window:{},location:{search:"?paket="+id},URLSearchParams});
  vm.runInContext(inline,context);
  const rec=()=>JSON.parse(elements.get("json-preview").textContent);
  assert.equal(rec().package.key,id);assert.equal(rec().package.included_minutes,p.inklusivminuten);assert.equal(rec().package.price_eur_net_monthly,p.preis_eur_monat);
  const blocked=()=>{const r=rec();assert.equal(r.effective_status,"paused");assert.equal(r.requested_status,"draft");assert.equal(r.compliance_flags.telephony_approved,false);assert.deepEqual(r.enabled_tools,[]);assert.ok(r.validation_errors.includes("VOICE_PACKAGE_PREVIEW_NOT_RELEASED"));};
  blocked();
  vm.runInContext('setBranch("law_office")',context);
  assert.equal(rec().package.key,id);assert.equal(rec().compliance_flags.privacy_review_documented,false);assert.ok(rec().validation_errors.includes("MISSING_PRIVACY_REVIEW_FOR_ELEVATED"));
  elements.get("chk-privacy").checked=true;elements.get("chk-telephony").checked=true;vm.runInContext("runOnboardingPipeline()",context);blocked();
  const run = script => vm.runInContext(script,context);
  function edit(key,value) {
    const field = elements.get(key);
    field.id = key; field.value = value;
    const tag = [...html.matchAll(/<[^>]+ id="([^"]+)"[^>]*>/g)].find(m=>m[1]===key)[0];
    const handler = tag.match(/on(?:input|change)="([^"]+)"/)[1];
    run('(function(){'+handler+'}).call(document.getElementById("'+key+'"))');
  }
  assert.ok(rec().validation_errors.includes("MISSING_HANDOFF"));
  assert.ok(rec().validation_errors.includes("MISSING_AGENT_ID_OR_NAME"));
  edit("ob-name","Testbetrieb");
  edit("ob-handoff","Empfang 42");
  edit("ob-channel","web");
  run('pickVoice("rex"); setBranch("medical_practice")');
  assert.equal(elements.get("ob-name").value,"Testbetrieb");
  assert.equal(rec().handoff_contact,"Empfang 42");
  assert.equal(rec().channel,"web");
  assert.equal(rec().voice_id,"rex");
  assert.equal(rec().package.key,id);
  edit("ob-handoff","  ");
  run('setBranch("trades")');
  assert.equal(rec().handoff_contact,"");
  assert.equal(rec().greeting,"");
  assert.ok(rec().validation_errors.includes("MISSING_HANDOFF"));
  assert.match(elements.get("validation-summary").innerHTML,/Kontakt für die Weiterleitung/);
  edit("ob-handoff","Empfang 42");
  assert.ok(!rec().validation_errors.includes("MISSING_HANDOFF"));
  for (const bad of ["2027-02-31","2027-02-29","2027-02-01 bis 2027-02-30","2027-03-01 bis 2027-02-28","2027-02-01 bis"]) {
    edit("ob-closures",bad);
    assert.ok(rec().validation_errors.includes("CLOSURE_CONFIG_INVALID"),bad);
    assert.deepEqual(rec().company_closures,[]);
  }
  edit("ob-closures","2028-02-29 Inventur\n2028-03-01 bis 2028-03-05 Urlaub");
  assert.equal(rec().company_closures.length,2);
  assert.ok(!rec().validation_errors.includes("CLOSURE_CONFIG_INVALID"));
  assert.doesNotMatch(elements.get("validation-summary").innerHTML,/undefined|PREVIEW_NOT_RELEASED/);
  blocked();
  function verifyMail(plan) {
    const mail = new URL(elements.get("request-mail").href);
    assert.equal(mail.protocol,"mailto:");
    assert.equal(mail.pathname,"support@realsyncdynamicsai.de");
    assert.deepEqual([...mail.searchParams.keys()],["subject","body"]);
    const body = mail.searchParams.get("body");
    assert.equal(body,elements.get("request-text").textContent);
    assert.ok(body.includes(plan.inklusivminuten.toLocaleString("de-DE")+" Minuten für "+plan.preis_eur_monat.toLocaleString("de-DE")+" €"));
    assert.doesNotMatch(body,/Testbetrieb|Empfang 42|Inventur|2028-02-29/);
  }
  verifyMail(p);
  const other = links.find(key=>key!==id);
  edit("ob-pkg",other);
  verifyMail(cfg.pakete[other]);
  blocked();
  console.log("PASS",id);
}
console.log("6/6 Paketpfade mit DOM-Doppel bestanden; kein Browser-E2E.");
