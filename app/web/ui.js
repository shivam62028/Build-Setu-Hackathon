import { REASONS, RECHECK_DAYS, REFERRAL_DAYS, daysSince, latest } from "./cases.js";
import { getCode, photoOf, setCode } from "./store.js";

// Builds elements with text nodes only, so stored text can never become HTML.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

// Each result has its own outline as well as its own colour, for people who cannot tell red from green.
const ICONS = {
  red: "M8 2.5h8L21.5 8v8L16 21.5H8L2.5 16V8ZM12 7v6M12 16.6v.1",
  amber: "M12 3 22 20.5H2ZM12 9.5v5M12 17.4v.1",
  green: "M12 2.5a9.5 9.5 0 1 0 0 19 9.5 9.5 0 0 0 0-19ZM7.5 12.4l3 3 6-6.4",
  unclear: "M4 3h16v18H4ZM9.4 9.2a2.7 2.7 0 1 1 3.9 2.6c-.9.5-1.3 1-1.3 1.9M12 16.8v.1",
  camera: "M3 7.5h4L8.8 5h6.4L17 7.5h4V19H3ZM12 9.5a3.6 3.6 0 1 0 0 7.2 3.6 3.6 0 0 0 0-7.2Z",
  image: "M3 4.5h18v15H3ZM3.5 17l5.5-6 4 4.2 2.6-2.6 5 4.8M15.6 8.4v.1",
  back: "M14.5 5 7.5 12l7 7",
  mouth: "M2.5 12C6 6.5 9.5 5.5 12 7.2c2.5-1.7 6-.7 9.5 4.8-3.500 5-6.500 6.500-9.500 6.500S6 17 2.500 12ZM2.500 12h19",
  light: "M12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.400 1.400M17.600 17.600 19 19M19 5l-1.400 1.400M6.400 17.600 5 19",
  steady: "M7 2.500h10v19H7ZM3.500 8v8M20.500 8v8",
};
export function icon(name) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path");
  svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("class", "icon"); svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]); svg.append(path);
  return svg;
}

export const RESULT = { green: "Low risk", amber: "Medium risk", red: "High risk", unclear: "Photo unclear" };
export const date = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
const DAY = 24 * 60 * 60 * 1000;
export const doctorBy = (iso) => new Date(Date.parse(iso) + REFERRAL_DAYS * DAY).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
export function describe(e) {
  if (e.type === "seen") return "Seen by a doctor";
  return e.type === "plan" ? `Plan to help: ${e.value}` : `Has not gone yet. Reason: ${(REASONS[e.value] ?? "other").toLowerCase()}`;
}
export const tag = (result) => h("span", { class: `tag ${result}` }, icon(result), RESULT[result]);

const dayMonth = (ms) => new Date(ms).toLocaleDateString("en-IN", { day: "numeric", month: "long" });
const ago = (iso) => ["Screened today", "Screened yesterday"][daysSince(iso)] ?? `Screened ${daysSince(iso)} days ago`;

// The patient's way to a doctor, or to a second photo, as three steps with dates.
export function journey(c, status, events, cases) {
  const start = Date.parse(c.created_at), seen = latest(events, c.id, "seen"), again = cases.find((o) => o.previous_id === c.id);
  if (!c.referred && c.result !== "amber") return null;
  const finished = c.referred ? seen?.at : again?.created_at, limit = c.referred ? REFERRAL_DAYS : RECHECK_DAYS;
  const step = (state, title, text) => h("li", { class: state }, h("b", {}, title), h("span", {}, text));
  return h("ol", { class: "journey", "aria-label": "Where this patient is now" },
    step("done", "Screened", dayMonth(start)),
    step(finished ? "done" : status.urgent ? "late" : "now", c.referred ? "Go to a doctor" : "Take a new photo", `by ${dayMonth(start + limit * DAY)}`),
    step(finished ? "done" : "", c.referred ? "Seen by a doctor" : "Checked again", finished ? dayMonth(Date.parse(finished)) : "Not yet"));
}

export function caseRow({ case: c, status }, events, onclick, current) {
  const reason = status.key === "overdue" && latest(events, c.id, "reason"), left = REFERRAL_DAYS - daysSince(c.created_at);
  return h("li", {}, h("button", { type: "button", onclick, "aria-current": current ? "true" : null },
    h("b", { class: status.urgent ? "urgent" : "" }, status.text),
    h("span", { class: "status" }, ago(c.created_at)), tag(c.result),
    reason && h("span", { class: "why" }, `Reason: ${REASONS[reason.value].toLowerCase()}`),
    status.key === "waiting" && h("span", { class: "left", "aria-hidden": "true" }, h("i", { style: `width:${(100 * left) / REFERRAL_DAYS}%` })),
    h("span", { class: "number" }, `Case ${c.number}`, c.sent === false && ". Not sent to the supervisor yet")));
}

export function photoFigure(c, caption) {
  const img = h("img", { alt: `Mouth photo, ${date(c.created_at)}` });
  const cap = h("figcaption", {}, `${caption}, ${date(c.created_at)}`);
  photoOf(c).then((src) => { img.src = src; }, () => { img.hidden = true; cap.append(" (photo needs internet)"); });
  return h("figure", {}, img, cap);
}
export function photos(c, cases) {
  const before = cases.find((o) => o.id === c.previous_id);
  return h("div", { class: before ? "pair" : "single" }, before && photoFigure(before, "Before"), photoFigure(c, before ? "Now" : "Photo"));
}
export const facts = (c) => h("dl", { class: "facts" }, [["Result", RESULT[c.result]], ["Screened", date(c.created_at)], ["Age", String(c.age)], ["Uses tobacco", c.tobacco ? "Yes" : "No"]]
  .map(([k, v]) => h("div", {}, h("dt", {}, k), h("dd", {}, v))));
export const timeline = (events, id) => h("ol", { class: "timeline" }, events.filter((e) => e.case_id === id)
  .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).map((e) => h("li", { class: e.type }, h("time", {}, date(e.at)), describe(e))));

// Asks before doing something that cannot be undone. Resolves to true or false.
export function ask(title, text, yes, no) {
  return new Promise((resolve) => {
    const box = h("dialog", {}, h("form", { method: "dialog" }, h("h1", {}, title), h("p", {}, text),
      h("div", { class: "stack" }, h("button", { class: "main", value: "yes" }, yes), h("button", { value: "no" }, no))));
    box.addEventListener("close", () => { box.remove(); resolve(box.returnValue === "yes"); });
    document.body.append(box); box.showModal();
  });
}

export function askCode(then) {
  const input = h("input", { type: "password", autocomplete: "off", required: true, value: getCode() });
  const box = h("dialog", {}, h("form", { method: "dialog", onsubmit: () => { setCode(input.value.trim()); then(); } },
    h("h1", {}, "Access code"), h("p", {}, "Enter the code your team was given. It lets this device send and receive cases."),
    h("label", { class: "field" }, "Code", input),
    h("div", { class: "stack" }, h("button", { class: "main" }, "Save code"), h("button", { type: "button", onclick: () => box.close() }, "Cancel"))));
  box.addEventListener("close", () => box.remove());
  document.body.append(box); box.showModal();
}

// The sync button doubles as the connection light: data-state picks the colour of its dot.
export function syncState(button, text, state) { button.textContent = text; button.dataset.state = state; button.disabled = state === "busy"; }
