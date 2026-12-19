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
  console.log("PASS",id);
}
console.log("6/6 Paketpfade mit DOM-Doppel bestanden; kein Browser-E2E.");
