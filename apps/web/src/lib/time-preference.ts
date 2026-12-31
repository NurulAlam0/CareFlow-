import { toHospitalWallTime } from './hospital-timezone';

/** Patient-facing "Time preference" choices on the booking page. */
export type TimePreference = 'morning' | 'afternoon' | 'evening';

/** Bookable windows in hospital-local minutes past midnight (Asia/Dhaka). */
export const TIME_PREFERENCE_WINDOWS: Record<TimePreference, { start: number; end: number }> = {
  morning: { start: 6 * 60, end: 12 * 60 },
  afternoon: { start: 12 * 60, end: 18 * 60 },
  evening: { start: 18 * 60, end: 22 * 60 },
};

export const TIME_PREFERENCE_LABELS: Record<TimePreference, string> = {
  morning: 'Morning (06:00–12:00)',
  afternoon: 'Afternoon (12:00–18:00)',
  evening: 'Evening (18:00–22:00)',
};

/** Hospital-local minutes past midnight for an instant, or `-1` when unparseable. */
export function minutesOfHospitalWallTime(isoString: string): number {
  const match = /T(\d{2}):(\d{2})/.exec(toHospitalWallTime(isoString));
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isTimePreference(value: unknown): value is TimePreference {
  return typeof value === 'string' && value in TIME_PREFERENCE_WINDOWS;
}

/**
 * Whether a slot start falls inside the chosen window. An empty/unknown
 * preference matches everything, so "Any time" never hides a slot.
 */
export function matchesTimePreference(
  startsAt: string,
  preference: TimePreference | '' | null | undefined,
): boolean {
  if (!preference || !isTimePreference(preference)) return true;
  const { start, end } = TIME_PREFERENCE_WINDOWS[preference];
  const minutes = minutesOfHospitalWallTime(startsAt);
  return minutes >= start && minutes < end;
}
