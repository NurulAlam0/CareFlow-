# Team E — SafeShift
Team leader: Wazida Momtaz Esha
Users: Admin, Safety Officer, Supervisor, Employee.
Original checkpoint: employee reports hazard, officer assigns corrective action. Final: inspections, work permits, training records, dashboard. Nobody approves their own request.

## Core 1 — Hazard Report Draft Agent
- UI: employee report form. Enter synthetic observation with no individual identity; tool loads approved site reporting categories, required fields, relevant checklist IDs. Agent structures title, observed issue, missing information, evidence and draft report. Do not invent severity, medical advice or action to neutralize danger; urgent safety messaging comes from established site procedures independently of AI.
- Example: "wet floor in walkway; warning sign not recorded" -> draft observation, location category, time as supplied, missing photo/sign record. Employee submits through ordinary report flow; AI does not submit false details or determine safety status.
- Test: omitted field remains unknown; malicious instructions in observation cannot bypass role; urgent reports use existing emergency policy, not AI.
 
## Core 2 — Corrective Action & Inspection Brief
- UI: safety officer/supervisor dashboard. Tool: scoped open hazards, due dates, approved checklist items and corrective assignments. Code lists overdue items and pending inspection checklist IDs. LLM suggests administrative follow-up/draft task descriptions based on actual checklist and evidence. Auto-display; officer's existing assignment action handles writes; no auto-closing hazards.
- Example: 3 pending checks, 1 overdue corrective task; creates prioritized administrative checklist by recorded deadlines (not AI risk level), evidence IDs. Authorized officer performs site-specific assessment.
- Test: other site's data inaccessible; overdue status computed in code; no automated clearance/permit approval.

## Stretch — Training & Permit Readiness Checklist
Compare recorded training completion and required permit checklist items using code. Summarize missing documents/fields. Never grant clearance; existing permit approver must be different from requester, enforced server-side.
Demo: worker prepares and submits report; officer sees action brief, assigns follow-up; try self-approval -> rejected. Use synthetic site data; do not use free AI for decisions about real emergencies.
