import type { Evidence } from "./agent.ts";
export type Food = { expiresAt:string; servings:number; pickupDeadline:string; status:"available"|"claimed" };
export type Charity = { verified:boolean; capacity:number; distanceKm:number; canPickupBy:string; displayLabel:string };
// Demonstration on synthetic data only; DB must scope reads and revalidate at claim time.
export function matchFood(food:Food, charities:Charity[], nowMs:number):Evidence[] {
  const expiry=Date.parse(food.expiresAt), deadline=Date.parse(food.pickupDeadline);
  if (food.status!=="available" || !Number.isFinite(expiry) || !Number.isFinite(deadline) ||
      expiry<=nowMs || deadline<=nowMs || food.servings<=0) return [];
  return charities.filter(c=>c.verified && c.capacity>=food.servings &&
    Number.isFinite(c.distanceKm) && c.distanceKm>=0 &&
    Number.isFinite(Date.parse(c.canPickupBy)) && Date.parse(c.canPickupBy)>=nowMs &&
    Date.parse(c.canPickupBy)<Math.min(expiry,deadline))
    .sort((a,b)=>a.distanceKm-b.distanceKm).slice(0,3)
    .map((c,i)=>({id:"E"+(i+1),text:`${c.displayLabel}: verified, recorded capacity ${c.capacity} servings, ${c.distanceKm} km, pickup ${c.canPickupBy}`}));
}
