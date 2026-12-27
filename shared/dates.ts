const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Converts YYYY-MM-DD to a day number (days since 1970-01-01 UTC).
 * Returns null for nonexistent dates such as 2027-02-30 instead of normalizing silently.
 */
export function toDayNumber(value: string): number | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return null;
  }
  return Math.round(ms / MS_PER_DAY);
}

export function isValidIsoDate(value: string): boolean {
  return toDayNumber(value) !== null;
}

export function fromDayNumber(day: number): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Day number of an already validated date; throws if it is invalid. */
export function dayOf(value: string): number {
  const day = toDayNumber(value);
  if (day === null) throw new Error(`تاريخ غير صالح: ${value}`);
  return day;
}
