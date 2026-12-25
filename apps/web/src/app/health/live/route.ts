/**
 * Alias for the original Express health path (`GET /health/live`), kept so that
 * pre-migration probes and documentation continue to work. The canonical path
 * required by the API contract is `/api/health/live`.
 */
export const dynamic = 'force-dynamic';
export { GET } from '../../api/health/live/route';
