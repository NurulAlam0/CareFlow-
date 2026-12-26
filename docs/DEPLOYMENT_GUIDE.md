# CareFlow Deployment Guide

## Requirements
- Node 22 LTS, npm 10+.
- MongoDB replica set or Atlas (transactions required).
- HTTPS in production.

## Steps
1. Set environment variables (see `.env.example`): MONGODB_URI, MONGODB_DB, JWT_ACCESS_SECRET, APP_ORIGIN, AI_* , OPENROUTER_API_KEY.
2. `npm install`; `npm run build`; `npm run start`.
3. Create first admin: set SEED_ADMIN_* and run `npm run seed:admin`, then remove the password.
4. Optional synthetic demo: set DEMO_SEED_ENABLED=true and DEMO_SEED_PASSWORD, run `npm run seed:demo`.
5. Keep AI_AGENTS_ENABLED=false until provider configured and tested.

## Health checks
GET /api/health/live, GET /api/health/ready. Verify login, booking, role restrictions, DB constraints.