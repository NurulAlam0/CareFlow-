/**
 * Hospital timezone configuration, shared by the server (interpreting and
 * storing schedule-exception times) and the browser (displaying them).
 *
 * CareFlow stores every timestamp as a UTC BSON Date and converts only at the
 * edges using this fixed configuration — never the server's or the browser's
 * local timezone (architecture: "Store timestamps as BSON Date values in UTC;
 * format them using the hospital's configured timezone in the UI").
 */
export const HOSPITAL_TIMEZONE = 'Asia/Dhaka';

/** Asia/Dhaka observes no daylight saving time: a constant +06:00 offset. */
export const HOSPITAL_UTC_OFFSET = '+06:00';
export const HOSPITAL_UTC_OFFSET_MINUTES = 6 * 60;

/** Naive wall clock: `YYYY-MM-DDTHH:mm[:ss]` — interpreted as hospital time. */
const WALL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
/** Full instant: wall clock plus `Z` or an explicit UTC offset. */
const INSTANT_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]{1,3})?)?(Z|[+-][0-9]{2}:[0-9]{2})$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Rejects impossible calendar dates such as 2027-02-31 or month 13. */
export function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return false;
  const [, year, month, day] = match;
  const probe = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return probe.getUTCFullYear() === Number(year)
    && probe.getUTCMonth() === Number(month) - 1
    && probe.getUTCDate() === Number(day);
}

export function isHospitalDate(value: string): boolean {
  return DATE_PATTERN.test(value) && isCalendarDate(value);
}

/**
 * Weekday (0 = Sunday … 6 = Saturday) of a hospital-local calendar date.
 * Accepts `YYYY-MM-DD` (or a `YYYY-MM-DDTHH:mm` wall time) and derives the
 * weekday from the calendar date itself — never from the server's or the
 * browser's local timezone.
 */
export function hospitalWeekday(date: string): number {
  const [year, month, day] = date.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Parses an API time value into a UTC `Date`:
 * - a naive `YYYY-MM-DDTHH:mm[:ss]` string is interpreted as hospital-local
 *   wall time (converted with the hospital offset, NOT the server zone);
 * - a string with `Z`/offset is taken as the unambiguous instant it states.
 * Returns `null` for anything malformed.
 */
export function parseHospitalInstant(value: string): Date | null {
  const wall = WALL_PATTERN.exec(value);
  if (wall) {
    if (!isCalendarDate(value)) return null;
    const [, year, month, day, hours, minutes, seconds] = wall;
    const date = new Date(`${year}-${month}-${day}T${hours}:${minutes}:${seconds ?? '00'}${HOSPITAL_UTC_OFFSET}`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (!INSTANT_PATTERN.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * UTC range of one hospital-local calendar day: `[00:00, next-day 00:00)`
 * (end exclusive). Returns `null` for an invalid date.
 */
export function hospitalDayRange(date: string): { startsAt: Date; endsAt: Date } | null {
  if (!isHospitalDate(date)) return null;
  const startsAt = new Date(`${date}T00:00:00${HOSPITAL_UTC_OFFSET}`);
  if (Number.isNaN(startsAt.getTime())) return null;
  const endsAt = new Date(startsAt.getTime() + 24 * 60 * 60 * 1000);
  return { startsAt, endsAt };
}

/** Formats a stored UTC instant as hospital wall time: `YYYY-MM-DDTHH:mm`. */
export function toHospitalWallTime(value: Date | string): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return '';
  const shifted = new Date(date.getTime() + HOSPITAL_UTC_OFFSET_MINUTES * 60_000);
  const pad = (part: number) => String(part).padStart(2, '0');
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

/**
 * True when the stored period covers exactly one hospital-local calendar day
 * (`[00:00, next-day 00:00)`), i.e. a full-day block.
 */
export function isHospitalFullDayRange(startsAt: string, endsAt: string): boolean {
  const start = toHospitalWallTime(startsAt);
  const end = toHospitalWallTime(endsAt);
  if (!start || !end || !start.endsWith('T00:00') || !end.endsWith('T00:00')) return false;
  const startMs = Date.parse(`${start.slice(0, 10)}T00:00:00Z`);
  const endMs = Date.parse(`${end.slice(0, 10)}T00:00:00Z`);
  return endMs - startMs === 24 * 60 * 60 * 1000;
}

/**
 * Human-readable hospital-local period label for the UI:
 * `2027-06-11 (full day)`, `2027-07-01 09:00 – 17:00`, or a cross-day range.
 */
export function formatHospitalRange(startsAt: string, endsAt: string): string {
  const start = toHospitalWallTime(startsAt);
  const end = toHospitalWallTime(endsAt);
  if (!start || !end) return '—';
  const startDate = start.slice(0, 10);
  const endDate = end.slice(0, 10);
  if (isHospitalFullDayRange(startsAt, endsAt)) return `${startDate} (full day)`;
  if (startDate === endDate) return `${startDate} ${start.slice(11)} – ${end.slice(11)}`;
  return `${startDate} ${start.slice(11)} – ${endDate} ${end.slice(11)}`;
}
