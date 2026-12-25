/**
 * Alias for the original Express health path (`GET /health/ready`), kept so that
 * pre-migration probes and documentation continue to work. The canonical path
 * required by the API contract is `/api/health/ready`.
 */
export const dynamic = 'force-dynamic';
export { GET } from '../../api/health/ready/route';
