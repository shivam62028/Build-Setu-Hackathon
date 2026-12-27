import { REASONS, REFERRAL_DAYS, daysSince, latest } from "./cases.js";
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
export const RESULT = { green: "Green", amber: "Amber", red: "Red", unclear: "Unclear" };
export const date = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
export const describe = (e) =>
  ({ seen: "Seen by a doctor", reason: `Did not go. ${REASONS[e.value]}`, plan: `Supervisor plan: ${e.value}` })[e.type];

export function caseRow({ case: c, status }, events, onclick, current) {
  const reason = status.key === "overdue" && latest(events, c.id, "reason");
  const n = Math.min(daysSince(c.created_at), REFERRAL_DAYS);
  const days = ["waiting", "overdue"].includes(status.key) &&
    h("span", { class: status.key === "overdue" ? "days late" : "days", "aria-hidden": "true" },
      Array.from({ length: REFERRAL_DAYS }, (_, i) => h("i", { class: i < n ? "on" : "" })));
  return h("li", {}, h("button", { type: "button", onclick, "aria-current": current ? "true" : null },
    h("b", {}, c.number), h("span", { class: `tag ${c.result}` }, RESULT[c.result]),
    h("span", { class: status.urgent ? "urgent" : "" }, status.text + (reason ? `: ${REASONS[reason.value]}` : "")),
    c.sent === false && h("span", { class: "small" }, "Not sent yet"), days));
}

export function photoFigure(c, caption) {
  const img = h("img", { alt: `Mouth photo, ${date(c.created_at)}` });
  const cap = h("figcaption", {}, `${caption}, ${date(c.created_at)}`);
  photoOf(c).then((src) => { img.src = src; }, () => { img.hidden = true; cap.append(" (photo needs internet)"); });
  return h("figure", {}, img, cap);
}
export function photos(c, cases) {
  const before = cases.find((o) => o.id === c.previous_id);
  return h("div", { class: "pair" }, before && photoFigure(before, "Before"), photoFigure(c, before ? "Now" : "Photo"));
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
