# Team C — FoodBridge
Team leader: Md. Mahbubul Alom Sifat
Users: Admin, Food Donor, Charity Organization, Volunteer.
Original checkpoint: donors post and verified charities claim. Final: delivery, matching, expiry and impact dashboard. Never claim expired food.

## Core 1 — Donor Listing Assistant
- UI: donor create-post page; donor enters synthetic raw details e.g. cooked rice, 20 servings, pickup by 4 PM, recorded expiry 5 PM. Prefer structured fields; if free text, use extracted values as suggestions only.
- Tool: read approved listing policy/required form fields; agent prepares a readable listing draft, category and missing fields; server validates quantity, future expiry and time zone, never guesses expiry, ingredients/allergens or condition. Unknown required safety fields -> incomplete form. Use normal Publish validation; no added approval.
- Test: missing expiry cannot publish, invalid units rejected, no food safety guarantee from AI.

## Core 2 — Verified Charity Match Agent
- UI: available food details / charity dashboard. Tool: verified orgs, recorded service area/distance, capacity, pickup window and food expiry; use only scoped, synthetic facts. Code excludes expired/unverified/insufficient-capacity matches; ranks eligible charities by distance and pickup window. LLM explains top matches using IDs (example in src/foodbridge-example.ts), no hallucinated routing or eligibility.
- Example: 20 servings; Charity A 2 km, 30 capacity, pickup before expiry; Charity B unverified -> excluded. Display A as suggestion, not an automatic claim. Charity uses existing Claim; recheck org verification + expiry + availability and atomic status transition.
- Test: expired/unverified/claimed record cannot be claimed; concurrent claims -> one success; stale recommendation cannot override expiry.

## Stretch — Delivery and Impact Brief
Volunteer assigned deliveries only -> summarize pickup/dropoff time windows and pending tasks; optional recorded distance via existing map data. Impact chart from delivered quantities, no unverified people-fed estimates. No driver or home address in model prompt.
Demo: donor generates listing draft, publishes; match eligible charity, try to claim expired listing -> blocked. Human food handlers decide safety using approved policy; no AI guarantee.
