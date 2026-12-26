# Team A — School Diary
Team leader: Mosammat Afra Anjum
Users: Admin, Teacher, Student, Parent/Guardian, Activity Coordinator.
Original checkpoint: teacher writes diary/takes attendance; leave application works. Final: homework, study planner, results, extracurricular and dashboard. Parent sees only own child.

## Core 1 — Teacher Diary & Classroom Brief Agent
- UI: teacher class dashboard, "Generate daily brief". Input: selected class/date (server authorizes assigned teacher). Tool: existing diary/homework/attendance services supply topic names, homework due dates and aggregate counts only; no real names/IDs to provider.
- Agent: collect records, identify missing homework/diary fields deterministically, generate short Bangla/English diary draft, evidence links and reminders. Auto-display draft, optionally auto-save a **private draft** if existing draft model supports it; teacher's ordinary Publish button is the only publication step.
- Example: 22/25 present, Math exercise due Sunday, English reading due Monday; output: draft for teacher to review in existing editor, with E1 attendance/E2 homework/E3 topic. AI cannot mark attendance or invent absent students.
- Test: a teacher cannot access another class; empty diary creates no invented topic; parent cannot see unposted teacher draft.

## Core 2 — Study Planner & Parent Progress Agent
- UI: authorized Student/Parent dashboard, "Plan my week". Tool: fetch homework and approved results/attendance for current child only, server check guardian-child relation; turn demo facts into run-local E IDs.
- Agent: code sorts due dates and overdue items; LLM explains priority, creates a daily checklist and family-friendly summary. Store per-user plan optionally, no teacher record changes. It must not infer diagnoses or label child intelligence.
- Example: English due 27 Dec, Math 28 Dec, science project 30 Dec; suggests English then Math and breaks science into steps, references each actual assignment.
- Test: tampered childId -> 403/404, no AI call; due dates unchanged; other student's details absent.

## Stretch — Admin Attendance Trends
Aggregate class-level trends (counts, changes versus prior dates calculated in code) -> explanation and missing records list. No automated disciplinary flag, no names. Chart.js/Recharts display actual values.
Demo: Teacher generates diary -> publish using ordinary editor; parent opens own child's plan; try unauthorized child access -> deny. Use synthetic child data.
