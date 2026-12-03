const minute = 60_000;

export function guestMayCancel(start: Date | string, now = Date.now()) {
  return +new Date(start) - now >= 60 * minute;
}

export function mayMarkNoShow(start: Date | string, now = Date.now()) {
  return now >= +new Date(start) + 20 * minute;
}
