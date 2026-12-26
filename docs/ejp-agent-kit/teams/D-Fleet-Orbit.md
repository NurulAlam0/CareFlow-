# Team D — Fleet Orbit
Team leader: Md. Alif Hosen
Users: Admin, Dispatcher, Fleet Manager, Driver, Customer.
Original checkpoint: shipment created and driver/vehicle assigned. Final: status tracking, maps, proof of delivery, maintenance, reports. Payload cannot exceed vehicle capacity.

## Core 1 — Dispatch & Load Fit Agent
- UI: dispatcher shipment assignment screen, "Find suitable vehicle". Tools: scoped shipment weights and units, assigned vehicle load, capacity, availability; driver availability and authorized assignment scope. Normalize kg and compute remaining capacity in code; exclude unavailable/overloaded vehicles. LLM explains eligible candidates; do not use model to calculate final capacity, guarantee route time or select unsafe vehicles.
- Example: 600 kg shipment, Van A 1,000 kg capacity with 250 kg booked -> 750 kg remaining (eligible); Van B 500 kg remaining -> exclude. Output top candidates with evidence, dispatcher uses existing assign button.
- Server rechecks capacity inside transaction or atomic guarded update, vehicle and driver eligibility and existing trip status; no added reviewer.
- Test: concurrent loads cannot oversubscribe capacity; kg/tonne conversion correctly handled; customer cannot see dispatcher tool.

## Core 2 — Maintenance/Exception Brief
- UI: fleet manager dashboard. Tools: existing maintenance dates, odometer readings, open maintenance records, delayed shipments and last status events. Code checks due schedules and timestamps; AI drafts an actionable internal checklist, identifies recorded missing information. No declaration of roadworthiness or road-safety recommendation; authorized staff decides.
- Example: service due date passed, status not updated in configured interval; show overdue records + evidence; not invented faults.
- Test: missing odometer does not fabricate value; driver cannot manage another vehicle; no changes to maintenance or driver state.

## Stretch — Customer Delivery Status Brief
For customer's own shipment, summarize recorded status and proof-of-delivery presence; no precise GPS/address in model, no fabricated ETA/signature. Optional existing Leaflet map shows actual/labelled simulated coordinates, with attribution. Do not scrape map tiles or use public tile servers for heavy traffic.
Demo: dispatch candidate selection and overloaded rejection; fleet manager views sourced overdue list; no unauthorized customer data.
