import { env } from '@/server/config/env';
import { AppError } from '@/server/errors/app-error';
import { z } from 'zod';

/**
 * Server-only Zoom Meetings client (Prompt 34E).
 *
 * Talks to the Zoom REST API with Server-to-Server OAuth:
 *   POST https://zoom.us/oauth/token?grant_type=account_credentials&account_id=…
 *   POST/GET/PUT/DELETE https://api.zoom.us/v2/…
 *
 * Nothing in this module may be imported from a client component: the OAuth
 * client secret and the access token live only inside this process, and the
 * host `start_url` is returned to the caller (a route handler) rather than
 * being logged or persisted. Credentials are read lazily from `env`, which is
 * itself server-only.
 */

const OAUTH_TOKEN_URL = 'https://zoom.us/oauth/token';
const API_BASE = 'https://api.zoom.us/v2';
/** Refresh a token this long before Zoom says it expires (tokens live 1 h). */
const TOKEN_EXPIRY_MARGIN_MS = 60_000;
/** Zoom only issues meeting links on its own hosts. */
const ZOOM_URL_HOST_SUFFIXES = ['zoom.us', 'zoom.com'] as const;
const MAX_ZOOM_ERROR_MESSAGE = 300;

export type ZoomConfig = {
  accountId: string;
  clientId: string;
  clientSecret: string;
  defaultHostEmail: string;
  /** CareFlow `doctorCode` -> Zoom user email that hosts that doctor's meetings. */
  doctorHostMap: Record<string, string>;
  timeoutMs: number;
};

export type ZoomMeetingSnapshot = {
  /** Meeting id in Zoom's long format, always handled as a string. */
  meetingId: string;
  joinUrl: string;
  /** Host-only start link. Never persisted, never sent to a patient. */
  startUrl: string | null;
  topic: string;
  /** UTC instant as reported by Zoom, or null for instant meetings. */
  startTime: string | null;
  durationMinutes: number | null;
  timezone: string | null;
  status: 'waiting' | 'started' | 'finished' | null;
  hostEmail: string | null;
};

export type CreateZoomMeetingInput = {
  hostEmail: string;
  topic: string;
  agenda: string;
  startsAt: Date;
  durationMinutes: number;
  timezone: string;
};

function parseDoctorHostMap(raw: string): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new AppError(
      503,
      'ZOOM_CONFIGURATION_INVALID',
      'The Zoom doctor host mapping is not valid JSON. Fix ZOOM_DOCTOR_HOST_MAP on the server.',
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AppError(
      503,
      'ZOOM_CONFIGURATION_INVALID',
      'The Zoom doctor host mapping must be an object of doctorCode -> Zoom host email.',
    );
  }

  const map: Record<string, string> = {};
  for (const [doctorCode, hostEmail] of Object.entries(parsed as Record<string, unknown>)) {
    if (!doctorCode.trim() || typeof hostEmail !== 'string' || !hostEmail.trim()) {
      throw new AppError(
        503,
        'ZOOM_CONFIGURATION_INVALID',
        'The Zoom doctor host mapping must map every doctorCode to a non-empty Zoom host email.',
      );
    }
    map[doctorCode.trim()] = hostEmail.trim();
  }
  return map;
}

/** Lazily reads the Zoom section of the server environment. */
export function loadZoomConfig(): ZoomConfig {
  return {
    accountId: env.ZOOM_ACCOUNT_ID.trim(),
    clientId: env.ZOOM_CLIENT_ID.trim(),
    clientSecret: env.ZOOM_CLIENT_SECRET.trim(),
    defaultHostEmail: env.ZOOM_DEFAULT_HOST_EMAIL.trim(),
    doctorHostMap: parseDoctorHostMap(env.ZOOM_DOCTOR_HOST_MAP),
    timeoutMs: env.ZOOM_REQUEST_TIMEOUT_MS,
  };
}

export function isZoomConfigured(config: ZoomConfig): boolean {
  return Boolean(config.accountId && config.clientId && config.clientSecret);
}

/**
 * The Zoom user the meeting is created for. Per-doctor mapping wins; an
 * explicitly configured shared host is the only fallback. With neither, this is
 * a setup error — we never silently fall back to the app's own account, because
 * that would put every doctor's meeting under one host that was never verified
 * for this workflow.
 */
export function resolveZoomHostEmail(config: ZoomConfig, doctorCode: string): string {
  const mapped = config.doctorHostMap[doctorCode];
  if (mapped) return mapped;
  if (config.defaultHostEmail) return config.defaultHostEmail;
  throw new AppError(
    503,
    'ZOOM_HOST_NOT_CONFIGURED',
    `No Zoom host account is configured for doctor ${doctorCode}. Add the doctor to ZOOM_DOCTOR_HOST_MAP or set ZOOM_DEFAULT_HOST_EMAIL.`,
  );
}

function invalidResponse(detail: string): AppError {
  return new AppError(502, 'ZOOM_INVALID_RESPONSE', `Zoom returned an unusable response (${detail}).`);
}

/** Zoom links must be HTTPS on a Zoom-owned host; anything else is rejected. */
function validateZoomUrl(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value) throw invalidResponse(`missing ${field}`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw invalidResponse(`invalid ${field}`);
  }
  if (parsed.protocol !== 'https:') throw invalidResponse(`non-HTTPS ${field}`);
  const hostname = parsed.hostname.toLowerCase();
  const onZoomHost = ZOOM_URL_HOST_SUFFIXES.some(
    (suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
  );
  if (!onZoomHost) throw invalidResponse(`unapproved ${field} host`);
  return value;
}

/** Strips anything that could echo a token or a signed URL back to a client. */
function sanitizeZoomMessage(message: string): string {
  const withoutUrls = message.replace(/https?:\/\/\S+/g, '[redacted-url]');
  const withoutTokens = withoutUrls.replace(/(access_token|zak)=\S+/gi, '$1=[redacted]');
  return withoutTokens.replace(/\s+/g, ' ').trim().slice(0, MAX_ZOOM_ERROR_MESSAGE);
}

function zoomMessageFrom(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const message = (payload as { message?: unknown }).message;
  return typeof message === 'string' && message.trim() ? sanitizeZoomMessage(message) : null;
}

const meetingResponseSchema = z.object({
  id: z.union([z.number(), z.string()]),
  join_url: z.string(),
  start_url: z.string().optional(),
  topic: z.string().optional(),
  start_time: z.string().optional(),
  duration: z.number().optional(),
  timezone: z.string().optional(),
  status: z.string().optional(),
  host_email: z.string().optional(),
});

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.union([z.number(), z.string()]).optional(),
});

export type ZoomFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export type ZoomClientOptions = {
  /** Injectable for tests; defaults to the global fetch at call time. */
  fetchImpl?: ZoomFetch;
};

/**
 * One client instance per server operation: the OAuth access token is cached
 * for the lifetime of that operation only, so nothing secret outlives a request
 * and tests never observe a token cached by an earlier case.
 */
export class ZoomClient {
  private cachedToken: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: ZoomConfig,
    private readonly options: ZoomClientOptions = {},
  ) {}

  private get fetchImpl(): ZoomFetch {
    return this.options.fetchImpl ?? (globalThis.fetch as ZoomFetch);
  }

  private async fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === 'AbortError' || name === 'TimeoutError') {
        throw new AppError(504, 'ZOOM_TIMEOUT', 'Zoom did not respond in time. Please try again.');
      }
      throw new AppError(502, 'ZOOM_UNAVAILABLE', 'Zoom could not be reached. Please try again.');
    } finally {
      clearTimeout(timeout);
    }
  }

  private async readJson(response: Response): Promise<unknown> {
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw invalidResponse('unparseable body');
    }
  }

  private async getAccessToken(): Promise<string> {
    if (this.cachedToken && Date.now() < this.cachedToken.expiresAt - TOKEN_EXPIRY_MARGIN_MS) {
      return this.cachedToken.value;
    }
    if (!isZoomConfigured(this.config)) {
      throw new AppError(
        503,
        'ZOOM_CREDENTIALS_MISSING',
        'Zoom credentials are not configured. Set ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET on the server.',
      );
    }

    const basic = Buffer.from(`${this.config.clientId}:${this.config.clientSecret}`).toString('base64');
    const url = `${OAUTH_TOKEN_URL}?grant_type=account_credentials&account_id=${encodeURIComponent(this.config.accountId)}`;
    const response = await this.fetchWithTimeout(url, {
      method: 'POST',
      headers: {
        authorization: `Basic ${basic}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: '',
    });

    const payload = await this.readJson(response);
    if (response.status === 401 || response.status === 403) {
      throw new AppError(
        503,
        'ZOOM_AUTH_FAILED',
        'Zoom rejected the configured credentials. Check the Server-to-Server OAuth app on the Zoom Marketplace.',
      );
    }
    if (!response.ok) {
      throw new AppError(
        502,
        'ZOOM_UNAVAILABLE',
        'Zoom authentication is unavailable right now. Please try again.',
      );
    }

    const parsed = tokenResponseSchema.safeParse(payload);
    if (!parsed.success) throw invalidResponse('missing access token');

    const expiresInMs = Number(parsed.data.expires_in ?? 3600) * 1000;
    this.cachedToken = {
      value: parsed.data.access_token,
      expiresAt: Date.now() + (Number.isFinite(expiresInMs) && expiresInMs > 0 ? expiresInMs : 3_600_000),
    };
    return this.cachedToken.value;
  }

  /** Authenticated Zoom API call with one transparent retry after a 401. */
  private async apiRequest(path: string, init: RequestInit, retry = true): Promise<Response> {
    const token = await this.getAccessToken();
    const response = await this.fetchWithTimeout(`${API_BASE}${path}`, {
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 401 && retry) {
      this.cachedToken = null;
      return this.apiRequest(path, init, false);
    }
    if (response.status === 401) {
      throw new AppError(503, 'ZOOM_AUTH_FAILED', 'Zoom rejected the configured credentials.');
    }
    if (response.status === 429) {
      throw new AppError(503, 'ZOOM_RATE_LIMITED', 'Zoom is rate limiting requests. Please try again shortly.');
    }
    if (response.status === 404) {
      throw new AppError(409, 'ZOOM_MEETING_MISSING', 'Zoom no longer has this meeting. Create a new meeting for this appointment.');
    }
    if (response.status >= 500) {
      throw new AppError(502, 'ZOOM_UNAVAILABLE', 'Zoom is unavailable right now. Please try again.');
    }
    if (!response.ok) {
      const message = zoomMessageFrom(await this.readJson(response));
      throw new AppError(502, 'ZOOM_REJECTED', message ? `Zoom rejected the request: ${message}` : 'Zoom rejected the request.');
    }
    return response;
  }

  private toSnapshot(payload: unknown): ZoomMeetingSnapshot {
    const parsed = meetingResponseSchema.safeParse(payload);
    if (!parsed.success) throw invalidResponse('malformed meeting object');
    const data = parsed.data;
    const status = data.status;
    return {
      meetingId: String(data.id),
      joinUrl: validateZoomUrl(data.join_url, 'join_url'),
      startUrl: data.start_url ? validateZoomUrl(data.start_url, 'start_url') : null,
      topic: data.topic ?? '',
      startTime: data.start_time ?? null,
      durationMinutes: typeof data.duration === 'number' ? data.duration : null,
      timezone: data.timezone ?? null,
      status: status === 'waiting' || status === 'started' || status === 'finished' ? status : null,
      hostEmail: data.host_email ?? null,
    };
  }

  async createMeeting(input: CreateZoomMeetingInput): Promise<ZoomMeetingSnapshot> {
    const response = await this.apiRequest(`/users/${encodeURIComponent(input.hostEmail)}/meetings`, {
      method: 'POST',
      body: JSON.stringify({
        topic: input.topic,
        agenda: input.agenda,
        type: 2, // scheduled meeting
        start_time: input.startsAt.toISOString(),
        duration: input.durationMinutes,
        timezone: input.timezone,
        settings: {
          // Recording stays off unless an administrator enables it elsewhere.
          auto_recording: 'none',
          join_before_host: false,
          waiting_room: true,
          mute_upon_entry: true,
          approval_type: 2,
          host_video: true,
          participant_video: true,
          audio: 'both',
          use_pmi: false,
        },
      }),
    });
    return this.toSnapshot(await this.readJson(response));
  }

  async getMeeting(meetingId: string): Promise<ZoomMeetingSnapshot> {
    const response = await this.apiRequest(`/meetings/${encodeURIComponent(meetingId)}`, { method: 'GET' });
    return this.toSnapshot(await this.readJson(response));
  }

  /** Moves an existing meeting to a new slot after the appointment is rescheduled. */
  async updateMeetingTime(
    meetingId: string,
    input: { startsAt: Date; durationMinutes: number; timezone: string },
  ): Promise<void> {
    await this.apiRequest(`/meetings/${encodeURIComponent(meetingId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        start_time: input.startsAt.toISOString(),
        duration: input.durationMinutes,
        timezone: input.timezone,
      }),
    });
  }

  /** Best-effort cleanup when an appointment is cancelled or rescheduled. */
  async deleteMeeting(meetingId: string): Promise<void> {
    try {
      await this.apiRequest(`/meetings/${encodeURIComponent(meetingId)}`, { method: 'DELETE' });
    } catch (error) {
      if (error instanceof AppError && error.code === 'ZOOM_MEETING_MISSING') return;
      throw error;
    }
  }
}

export function createZoomClient(config: ZoomConfig = loadZoomConfig(), options: ZoomClientOptions = {}): ZoomClient {
  return new ZoomClient(config, options);
}
