// Node 24. Ohne Argumente nur lokal. Niemals aus der öffentlichen Website aufrufen.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
const catalog = JSON.parse(readFileSync(new URL('../tarife.json', import.meta.url)));
export const offers = Object.fromEntries(Object.entries(catalog.pakete).map(([id,p]) =>
  [id,{name:'Voice '+p.inklusivminuten.toLocaleString('de-DE'), amount:p.preis_eur_monat*100, monthly:true}]));
offers[catalog.topup.id]={name:'250 Zusatzminuten',amount:catalog.topup.preis_eur_einmalig*100,monthly:false};
offers.avatar={name:'Avatar-Erweiterung',amount:catalog.avatar.preis_eur_monat*100,monthly:true};

export function checkout(id) {
  if (!Object.hasOwn(offers,id)) throw Error('Unbekanntes Testpaket');
  const p=offers[id];
  if (!Number.isSafeInteger(p.amount)||p.amount<=0||catalog.waehrung!=='EUR') throw Error('Tarif prüfen');
  const base='line_items[0][price_data]';
  const data=new URLSearchParams({
    mode:p.monthly?'subscription':'payment',
    success_url:'https://voice.realsyncdynamicsai.de/onboarding.html#paketanfrage',
    cancel_url:'https://voice.realsyncdynamicsai.de/',
    'metadata[voice_test]':'sandbox_only',
    'metadata[offer]':id,
    'line_items[0][quantity]':'1',
    [base+'[currency]']:'eur',
    [base+'[unit_amount]']:String(p.amount),
    [base+'[product_data][name]']:'TEST · '+p.name,
  });
  if(p.monthly) data.set(base+'[recurring][interval]','month');
  return data;
}

// Nur Test-Checkout. Kein Fulfillment, keine Freischaltung, keine Kundendaten.
export async function createTestSession(id,key,send=fetch) {
  if(!/^(?:sk|rk)_test_[a-zA-Z0-9]+$/.test(key||'')) throw Error('Nur Stripe-Testschlüssel erlaubt');
  const res=await send('https://api.stripe.com/v1/checkout/sessions',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{Authorization:'Bearer '+key,'Idempotency-Key':randomUUID()},
    body:checkout(id)
  });
  if(!res.ok) throw Error('Stripe HTTP '+res.status);
  const session=await res.json();
  if(session.livemode!==false || !session.id?.startsWith('cs_test_') ||
     session.currency!=='eur' || session.amount_total!==offers[id].amount ||
     session.mode!==(offers[id].monthly?'subscription':'payment') ||
     new URL(session.url).origin!=='https://checkout.stripe.com') throw Error('Test-Checkout nicht bestätigt');
  return session.url;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv[2]==='--sandbox') console.log(await createTestSession(process.argv[3],process.env.VOICE_STRIPE_TEST_KEY));
  else console.table(offers);
}
