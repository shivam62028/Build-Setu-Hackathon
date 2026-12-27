import { REASONS, latest, sortForFollowUp, statusOf } from "./cases.js";
import { addEvent, all, sync } from "./store.js";
import { RESULT, askCode, caseRow, date, describe, h, photos } from "./ui.js";

const view = document.getElementById("view"), syncButton = document.getElementById("sync");
let selected, message = "";

async function draw() {
  const cases = await all("cases"), events = await all("events"), rows = sortForFollowUp(cases, events);
  const count = (k) => rows.filter((r) => r.status.key === k).length;
  const overdue = rows.filter((r) => r.status.key === "overdue");
  const reasons = Object.keys(REASONS).map((k) => [k, overdue.filter((r) => latest(events, r.case.id, "reason")?.value === k).length]).filter(([, n]) => n);
  const unknown = overdue.length - reasons.reduce((s, [, n]) => s + n, 0);
  const bar = (name, n) => h("div", {}, name, h("span", { style: `width:${(100 * n) / overdue.length}%` }), h("b", {}, String(n)));
  const c = cases.find((x) => x.id === selected) ?? rows[0]?.case;
  view.replaceChildren(...[
    h("h1", {}, overdue.length ? `${overdue.length} ${overdue.length === 1 ? "patient has" : "patients have"} not reached a doctor in time` : "No overdue referrals"),
    message && h("p", { class: "note", role: "status" }, message),
    h("ul", { class: "totals" }, [["overdue", "overdue"], ["recheck", "second checks due"], ["waiting", "waiting"], ["seen", "seen by a doctor"]].map(([k, t]) => h("li", {}, h("b", {}, String(count(k))), t))),
    h("div", { class: "columns" },
      h("section", {}, overdue.length > 0 && [h("h2", {}, "Why patients did not go"), h("div", { class: "reasons" }, reasons.map(([k, n]) => bar(REASONS[k], n)), unknown > 0 && bar("Not asked yet", unknown))],
        h("h2", {}, "All cases"), rows.length ? h("ul", { class: "cases" }, rows.map((r) => caseRow(r, events, () => { selected = r.case.id; message = ""; draw().then(() => document.getElementById("case").scrollIntoView({ block: "nearest" })); }, r.case.id === c?.id)))
          : h("p", { class: "note" }, "No cases yet. They appear here after a health worker syncs.")),
      c && panel(c, cases, events)),
  ].filter(Boolean));
}

function panel(c, cases, events) {
  const status = statusOf(c, cases, events);
  const log = events.filter((e) => e.case_id === c.id).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const plan = h("input", { type: "text", maxlength: 300, required: true, placeholder: "Example: van on Tuesday, 10 am" });
  return h("section", { id: "case" }, h("h2", {}, c.number), h("p", { class: status.urgent ? "urgent" : "" }, status.text), photos(c, cases),
    h("dl", {}, h("dt", {}, "Result"), h("dd", {}, RESULT[c.result]), h("dt", {}, "Screened"), h("dd", {}, date(c.created_at)),
      h("dt", {}, "Age"), h("dd", {}, String(c.age)), h("dt", {}, "Tobacco"), h("dd", {}, c.tobacco ? "Yes" : "No")),
    h("h2", {}, "Follow-up"), log.length ? log.map((e) => h("p", {}, `${date(e.at)}: ${describe(e)}`)) : h("p", {}, "Nothing recorded yet."),
    ["waiting", "overdue"].includes(status.key) && h("form", { onsubmit: async (e) => { e.preventDefault(); await addEvent(c.id, "plan", plan.value.trim()); selected = c.id; message = `Plan saved for ${c.number}.`; await draw(); run(); } },
      h("label", { class: "field" }, "Plan to help the patient go", plan), h("button", {}, "Save plan")));
}

async function run(asked) {
  syncButton.disabled = true; syncButton.textContent = "Syncing…";
  let text = "Synced";
  try { await sync(); if (!view.querySelector("input:focus")) await draw(); }
  catch (e) { text = e.code === "auth" ? "Enter code" : e instanceof TypeError ? "Offline" : "Sync failed"; if (e.code === "auth" && asked) askCode(() => run(true)); }
  syncButton.disabled = false; syncButton.textContent = text;
}
syncButton.addEventListener("click", () => run(true));
draw().then(() => run());
