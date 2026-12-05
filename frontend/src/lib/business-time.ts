export interface BusinessHours {
  openingTime: string;
  closingTime: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function localDateKey(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDate(key: string) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

function minutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function businessInterval(businessDate: string, profile: BusinessHours) {
  const start = localDate(businessDate);
  start.setMinutes(minutes(profile.openingTime));
  const end = localDate(businessDate);
  end.setMinutes(minutes(profile.closingTime));
  if (minutes(profile.closingTime) <= minutes(profile.openingTime)) end.setDate(end.getDate() + 1);
  return { start, end };
}

/** Business date is the local date of the most recent configured opening. */
export function businessDateForInstant(now: Date, profile: BusinessHours) {
  const today = localDateKey(now);
  const opening = businessInterval(today, profile).start;
  if (now >= opening) return today;
  const previous = localDate(today);
  previous.setDate(previous.getDate() - 1);
  return localDateKey(previous);
}
