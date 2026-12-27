import { REASONS, latest, plural, sortForFollowUp, statusOf } from "./cases.js";
import { addEvent, all, sync } from "./store.js";
import { askCode, caseRow, facts, h, journey, photos, syncState, timeline } from "./ui.js";

const view = document.getElementById("view"), syncButton = document.getElementById("sync");
const FILTERS = [["all", "All patients"], ["overdue", "Late to see a doctor"], ["recheck", "Need a new photo"], ["waiting", "Still have time"], ["seen", "Seen by a doctor"]];
let selected, message = "", filter = "all";

async function draw() {
  const cases = await all("cases"), events = await all("events"), rows = sortForFollowUp(cases, events);
  const has = (k) => rows.filter((r) => k === "all" || r.status.key === k);
  const overdue = has("overdue"), shown = has(filter);
  const reasons = Object.keys(REASONS).map((k) => [REASONS[k], overdue.filter((r) => latest(events, r.case.id, "reason")?.value === k).length]).filter(([, n]) => n);
  const unknown = overdue.length - reasons.reduce((s, [, n]) => s + n, 0);
  if (unknown) reasons.push(["Not asked yet", unknown]);
  const c = shown.find((r) => r.case.id === selected)?.case ?? shown[0]?.case;
  view.replaceChildren(
    h("div", { class: "hero" }, h("div", {},
      h("div", {}, h("h1", {}, overdue.length ? `${plural(overdue.length, "patient is", "patients are")} late to see a doctor` : "No patient is late"),
        h("p", {}, overdue.length ? "Choose a patient, see what is stopping them, and write a plan to help." : "Every patient sent to a doctor still has time or has been seen."),
        h("a", { class: "howto", href: "about.html" }, "How this app works")),
      overdue.length > 0 && h("div", { class: "reasons" }, h("h2", {}, "What is stopping them"),
        reasons.map(([name, n]) => h("div", {}, h("span", {}, name), h("i", {}, h("i", { style: `width:${(100 * n) / overdue.length}%` })), h("b", {}, plural(n, "patient"))))))),
    h("div", { class: "page" },
      message && h("p", { class: "note", role: "status" }, message),
      h("div", { class: "filters", role: "group", "aria-label": "Show patients" }, FILTERS.map(([k, t]) =>
        h("button", { type: "button", "aria-pressed": String(k === filter), onclick: () => { filter = k; message = ""; draw(); } }, t, h("b", {}, String(has(k).length))))),
      h("div", { class: "columns" },
        shown.length ? h("ul", { class: "cases" }, shown.map((r) => caseRow(r, events, () => choose(r.case.id), r.case.id === c?.id)))
          : h("p", { class: "note" }, rows.length ? "No patients in this group." : "No patients yet. They appear here after a health worker syncs."),
        c && panel(c, cases, events))));
}

async function choose(id) {
  selected = id; message = "";
  await draw();
  view.querySelector(".cases [aria-current]")?.focus({ preventScroll: true });
  // On a phone the case is below the list, so move to it.
  if (!matchMedia("(min-width: 900px)").matches) document.getElementById("case").scrollIntoView();
}

function panel(c, cases, events) {
  const status = statusOf(c, cases, events), open = ["waiting", "overdue"].includes(status.key);
  const plan = h("input", { type: "text", maxlength: 300, required: true, placeholder: "Example: van on Tuesday, 10 am" });
  return h("section", { id: "case", "aria-label": `Case ${c.number}` },
    h("div", { class: "case-head" }, h("h2", {}, status.text), h("p", { class: "status" }, `Case ${c.number}`)),
    journey(c, status, events, cases),
    h("div", { class: "case-body" }, photos(c, cases), facts(c)),
    h("h3", {}, "What has happened so far"), events.some((e) => e.case_id === c.id) ? timeline(events, c.id) : h("p", { class: "small" }, "Nothing recorded yet."),
    open && h("form", { class: "ask", onsubmit: async (e) => { e.preventDefault(); await addEvent(c.id, "plan", plan.value.trim()); selected = c.id; message = "Plan saved. The health worker can see it."; await draw(); run(); } },
      h("label", { class: "field" }, "Plan to help the patient go", plan), h("button", { class: "main" }, "Save plan")));
}

async function run(asked) {
  syncState(syncButton, "Syncing…", "busy");
  let text = "Synced", state = "ok";
  try { await sync(); if (!view.querySelector("input:focus")) await draw(); }
  catch (e) {
    [text, state] = e.code === "auth" ? ["Enter code", "stop"] : e instanceof TypeError ? ["Offline", "wait"] : ["Sync failed", "stop"];
    if (e.code === "auth" && asked) askCode(() => run(true));
  }
  syncState(syncButton, text, state);
}
syncButton.addEventListener("click", () => run(true));
draw().then(() => run());
