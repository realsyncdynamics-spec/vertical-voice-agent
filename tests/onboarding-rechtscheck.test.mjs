// Prüft die echte Inline-Pipeline mit DOM-Doppel. Kein Browser, keine Telefonie.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../onboarding.html", import.meta.url), "utf8");
const profile = readFileSync(new URL("../branchen/profile.js", import.meta.url), "utf8");
const legal = readFileSync(new URL("../branchen/rechtscheck.js", import.meta.url), "utf8");
const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]).find(s=>s.includes("const PKG_PRICES")).split("// Init")[0];

function session() {
  const elements = new Map();
  function node(tag = "div") {
    return { tag, value:"", checked:false, style:{}, children:[], classList:{toggle(){},add(){}},
      append(...children) { this.children.push(...children); },
      appendChild(child) { this.append(child); return child; },
      replaceChildren() { this.children = []; },
      addEventListener(){}, setAttribute(){}, textContent:"", innerHTML:"" };
  }
  for(const tag of html.matchAll(/<[a-zA-Z][^>]*\sid="([^"]+)"[^>]*>/g)){
    const value=tag[0].match(/\svalue="([^"]*)"/)?.[1]||"";
    elements.set(tag[1],Object.assign(node(),{value,checked:/\schecked(?:\s|\/?>)/.test(tag[0])}));
  }
  // Real browser selects the selected/first option; fixtures use permitted defaults.
  for (const [id,value] of Object.entries({"ob-pkg":"professional","ob-channel":"web","ob-region":"TH","ob-system":"keins","legal-country":"DE","ob-voice":"castor","ob-name":"Testbetrieb","ob-handoff":"Testteam"})) { assert.ok(elements.has(id), "missing fixture " + id); elements.get(id).value=value; }
  for(const [key,e] of elements){
    if(key.startsWith("bh-")&&key.endsWith("-from"))e.value="08:00";
    if(key.startsWith("bh-")&&key.endsWith("-to"))e.value="18:00";
  }
  const doc = { getElementById: key=>{assert.ok(elements.has(key),"missing DOM id "+key);return elements.get(key)},
    createElement: node, createTextNode: s=>s, querySelector: ()=>null,
    querySelectorAll: selector => selector.includes("legal-confirmed") ?
      elements.get("legal-checks").children.map(w=>w.children[0]).filter(c=>c.checked):[] };
  const ctxt=vm.createContext({document:doc,location:{search:""},URLSearchParams});
  ctxt.window=ctxt;
  vm.runInContext(profile,ctxt); vm.runInContext(legal,ctxt); vm.runInContext(inline,ctxt);
  vm.runInContext('currentProfile = "handwerk"; runOnboardingPipeline()',ctxt);
  const rec=()=>JSON.parse(elements.get("json-preview").textContent);
  const render=()=>vm.runInContext("runOnboardingPipeline()",ctxt);
  const fillReview=()=>{elements.get("legal-checks").children.forEach(w=>{w.children[0].checked=true;});elements.get("legal-reference").value="TEST";render();};
  return { elements, rec, render, fillReview, ctxt };
}
test("kein Start ohne Rechtscheck; vollständige Selbstauskunft bleibt Entwurf",()=>{
  const {rec,fillReview}=session();
  assert.equal(rec().valid,false);
  assert.equal(rec().legal_review.complete,false);
  assert.equal(rec().effective_status,"paused");
  fillReview();
  assert.equal(rec().valid,true);
  assert.equal(rec().legal_review.complete,true);
  assert.equal(rec().requested_status,"draft");
  assert.equal(rec().runtime_status,"not_deployed");
  assert.equal(rec().effective_status,"paused");
  assert.deepEqual(rec().enabled_tools,[]);
  assert.ok(rec().proposed_tools.length>0);
});
test("Mandant, Einsatzland und Profilwechsel entwerten Prüfnachweis",()=>{
  const {rec,fillReview,elements,render,ctxt}=session();
  fillReview();elements.get("ob-name").value="Anderer Testbetrieb";render();
  assert.equal(rec().legal_review.complete,false);assert.equal(rec().legal_review.reference,"");
  fillReview();elements.get("legal-country").value="CH";render();fillReview();
  assert.equal(rec().valid,false);assert.ok(rec().validation_errors.includes("LEGAL_JURISDICTION_REVIEW_REQUIRED"));
  elements.get("legal-country").value="DE";render();fillReview();
  vm.runInContext('currentProfile="arztpraxis"; currentBranch="medical_practice"; runOnboardingPipeline()',ctxt);
  assert.equal(rec().legal_review.complete,false);
  assert.ok(rec().validation_errors.includes("MISSING_PRIVACY_REVIEW_FOR_ELEVATED"));
  assert.deepEqual(rec().enabled_tools,[]);
});
