function dateValue(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  return date && Number.isFinite(date.getTime()) ? date.getTime() : null;
}

export function goCampaignStatus(campaign, now = Date.now()) {
  if (campaign?.deleted === true || campaign?.deletedAt) return "受付終了";
  const startAt = dateValue(campaign?.startAt);
  const endAt = dateValue(campaign?.endAt);
  if (startAt !== null && now < startAt) return "受付前";
  if (endAt !== null && now >= endAt) return "受付終了";
  return campaign?.active === true ? "受付中" : "受付終了";
}

export function toJstDateTimeLocal(value) {
  const date = value?.toDate?.() || (value instanceof Date ? value : null);
  if (!date || !Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function fromJstDateTimeLocal(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const [year, month, day, hour, minute] = [yearText, monthText, dayText, hourText, minuteText].map(Number);
  const timestamp = Date.UTC(year, month - 1, day, hour - 9, minute);
  const date = new Date(timestamp);
  if (toJstDateTimeLocal(date) !== value) return null;
  return date;
}
