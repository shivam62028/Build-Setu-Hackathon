// Rules shared by the health worker page and the supervisor page.
// The day limits are starting assumptions and still need a doctor's review.
export const REFERRAL_DAYS = 7;
export const RECHECK_DAYS = 14;
export const REASONS = {
  cost: "Cost", travel: "Travel or distance", fear: "Fear of the result",
  family: "Family did not agree", work: "Could not leave work", other: "Other",
};
const DAY = 24 * 60 * 60 * 1000;
export const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

export const daysSince = (iso, now = Date.now()) => Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));

export function bandFor(score, limits) {
  if (score >= limits.red_from) return "red";
  return score >= limits.amber_from ? "amber" : "green";
}

// Returns { key, text, urgent } for one case.
export function statusOf(c, cases, events, now = Date.now()) {
  const days = daysSince(c.created_at, now);
  if (c.referred) {
    if (events.some((e) => e.case_id === c.id && e.type === "seen")) return { key: "seen", text: "Seen by a doctor", urgent: false };
    if (days >= REFERRAL_DAYS) return { key: "overdue", text: days > REFERRAL_DAYS ? `${plural(days - REFERRAL_DAYS, "day")} late to see a doctor` : "Must see a doctor today", urgent: true };
    return { key: "waiting", text: `${plural(REFERRAL_DAYS - days, "day")} left to see a doctor`, urgent: false };
  }
  if (c.result === "amber") {
    if (cases.some((o) => o.previous_id === c.id)) return { key: "done", text: "Checked again", urgent: false };
    if (days >= RECHECK_DAYS) return { key: "recheck", text: days > RECHECK_DAYS ? `New photo is ${plural(days - RECHECK_DAYS, "day")} late` : "New photo needed today", urgent: true };
    return { key: "planned", text: `New photo needed in ${plural(RECHECK_DAYS - days, "day")}`, urgent: false };
  }
  return { key: "done", text: "No follow-up needed", urgent: false };
}

const ORDER = ["overdue", "recheck", "waiting", "planned", "seen", "done"];
export function sortForFollowUp(cases, events, now = Date.now()) {
  return cases
    .map((c) => ({ case: c, status: statusOf(c, cases, events, now) }))
    .sort((a, b) => ORDER.indexOf(a.status.key) - ORDER.indexOf(b.status.key)
      || Date.parse(a.case.created_at) - Date.parse(b.case.created_at));
}

export const latest = (events, caseId, type) =>
  events.filter((e) => e.case_id === caseId && e.type === type).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1);

// Photo check on RGBA pixels of a square image. Returns a problem in words, or null.
export function photoProblem(rgba, size, limits) {
  const grey = new Float32Array(size * size);
  let sum = 0;
  for (let i = 0; i < grey.length; i++) {
    grey[i] = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    sum += grey[i];
  }
  const mean = sum / grey.length;
  if (mean < limits.min_brightness) return "The photo is too dark. Use a torch or move to better light.";
  if (mean > limits.max_brightness) return "The photo is too bright. Move the light away a little.";
  let lap = 0, lap2 = 0, n = 0;
  for (let y = 1; y < size - 1; y++) for (let x = 1; x < size - 1; x++) {
    const i = y * size + x;
    const v = grey[i - 1] + grey[i + 1] + grey[i - size] + grey[i + size] - 4 * grey[i];
    lap += v; lap2 += v * v; n++;
  }
  const sharpness = lap2 / n - (lap / n) ** 2;
  return sharpness < limits.min_sharpness ? "The photo is blurred. Hold the phone steady and tap to focus." : null;
}
