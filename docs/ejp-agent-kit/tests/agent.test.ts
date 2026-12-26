import { test } from "node:test";
import assert from "node:assert/strict";
import { runAgent } from "../src/agent.ts";
import { complete } from "../src/gateway.ts";
import { matchFood } from "../src/foodbridge-example.ts";
const ev=[{id:"E1",text:"Class has 22 present today"}];
const good = {provider:"openrouter" as const,model:"mock-model",text:'{"summary":"Attendance overview","suggestions":[{"text":"22 present","evidenceIds":["E1"]}]}'};
test("grounded output accepts evidence",async()=>{
  const r=await runAgent({task:"Summarize.",read:async()=>ev,complete:async()=>good});
  assert.equal(r.mode,"live"); assert.equal(r.output.suggestions[0].evidenceIds[0],"E1");
});
test("made-up evidence and malformed JSON fail gracefully",async()=>{
  for(const text of ['{"summary":"x","suggestions":[{"text":"x","evidenceIds":["E99"]}]}',"invalid"]){
    const r=await runAgent({task:"Summarize.",read:async()=>ev,complete:async()=>({...good,text})});
    assert.equal(r.mode,"fallback");
  }
});
test("empty records never call provider",async()=>{
  const r=await runAgent({task:"Summarize.",read:async()=>[],complete:async()=>{throw Error("must not call");}});
  assert.equal(r.mode,"fallback"); assert.equal(r.evidence.length,0);
});
test("429 does not retry on another provider",async()=>{
 let n=0;const mock=async()=>{n++;return new Response("",{status:429});};
 await assert.rejects(()=>complete("task","{}",{AI_AGENTS_ENABLED:"true",AI_PROVIDER:"openrouter",OPENROUTER_API_KEY:"fake",AI_FALLBACK_PROVIDER:"groq",GROQ_API_KEY:"fake",GROQ_MODEL:"mock"} as any,mock as typeof fetch));
 assert.equal(n,1);
});
test("5xx can switch once to explicitly configured free provider",async()=>{
 let n=0;const mock=async()=>{n++;return n===1?new Response("",{status:503}):Response.json({model:"mock",choices:[{message:{content:"{}"}}]});};
 const r=await complete("task","{}",{AI_AGENTS_ENABLED:"true",AI_PROVIDER:"openrouter",OPENROUTER_API_KEY:"fake",AI_FALLBACK_PROVIDER:"groq",GROQ_API_KEY:"fake",GROQ_MODEL:"mock"} as any,mock as typeof fetch);
 assert.equal(n,2);assert.equal(r.provider,"groq");
});
test("expired food and unverified charities excluded",()=>{
 const now=Date.parse("2026-12-26T09:00:00Z");
 const food={expiresAt:"2026-12-26T13:00:00Z",pickupDeadline:"2026-12-26T12:00:00Z",servings:20,status:"available" as const};
 const c={verified:true,capacity:30,distanceKm:2,canPickupBy:"2026-12-26T10:00:00Z",displayLabel:"Charity A"};
 assert.equal(matchFood(food,[c,{...c,verified:false},{...c,capacity:1}],now).length,1);
 assert.equal(matchFood({...food,expiresAt:"2026-12-26T08:00:00Z"},[c],now).length,0);
});
