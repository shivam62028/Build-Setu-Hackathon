import { REASONS, RECHECK_DAYS, REFERRAL_DAYS, sortForFollowUp, statusOf } from "./cases.js";
import { addEvent, all, put, sync } from "./store.js";
import { check, drawArea, load, toPhoto } from "./model.js";
import { RESULT, askCode, caseRow, date, describe, h, photoFigure, photos } from "./ui.js";

const view = document.getElementById("view"), syncButton = document.getElementById("sync");
let stream;
function show(...content) {
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  view.replaceChildren(...content.flat().filter(Boolean));
  scrollTo(0, 0);
  const title = view.querySelector("h1"); if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}
const button = (text, onclick, main) => h("button", { type: "button", class: main ? "main" : "", onclick }, text);

const ADVICE = {
  green: ["Low concern in this photo", "This does not prove the mouth is healthy. Explain the warning signs: a sore, a white or red patch, or a lump that lasts more than two weeks. Check again at the next routine visit."],
  amber: ["Check again", `Visit again in ${RECHECK_DAYS} days and take a new photo.`],
  red: ["Refer now", `The patient should see a doctor within ${REFERRAL_DAYS} days. This is not a diagnosis.`],
  unclear: ["Refer, photo unclear", `The app could not judge the photo. A doctor should look within ${REFERRAL_DAYS} days.`],
};

async function home(message) {
  const cases = await all("cases"), events = await all("events");
  const rows = sortForFollowUp(cases, events);
  const group = (title, keys) => {
    const part = rows.filter((r) => keys.includes(r.status.key));
    return part.length ? [h("h2", {}, title), h("ul", { class: "cases" }, part.map((r) => caseRow(r, events, () => detail(r.case.id))))] : [];
  };
  show(message && h("p", { class: "note", role: "status" }, message), button("Start a screening", () => details(), true),
    group("Needs action", ["overdue", "recheck"]), group("Waiting", ["waiting", "planned"]), group("Closed", ["seen", "done"]),
    !cases.length && h("p", { class: "note", style: "margin-top:20px" }, "No patients yet. Saved cases appear here and stay until a doctor has seen them."));
}

function details(previous) {
  const age = h("input", { type: "number", min: 1, max: 120, required: true, inputmode: "numeric", value: previous?.age });
  const tobacco = (v, text) => h("label", { class: "choice" }, h("input", { type: "radio", name: "tobacco", value: v, required: true, checked: previous && String(previous.tobacco) === v }), text);
  const form = h("form", { onsubmit: (e) => {
    e.preventDefault();
    takePhoto({ age: Number(age.value), tobacco: new FormData(form).get("tobacco") === "true", previous_id: previous?.id ?? null }, previous, 0);
  } }, h("h1", {}, previous ? `Second check for ${previous.number}` : "New screening"),
    h("label", { class: "choice" }, h("input", { type: "checkbox", required: true }), "The patient agrees to a mouth photo and to it being shared with the health team."),
    h("label", { class: "field" }, "Age in years", age),
    h("fieldset", {}, h("legend", {}, "Uses tobacco, gutka or betel nut"), tobacco("true", "Yes"), tobacco("false", "No")),
    h("p", { class: "note" }, "Do not type the patient's name. The app gives a case number."),
    h("div", { class: "stack" }, h("button", { class: "main" }, "Continue to photo"), button("Cancel", () => home())));
  show(form);
  load().catch(() => {}); // get the model ready while the form is filled in
}

function takePhoto(info, previous, tries, problem) {
  const video = h("video", { playsinline: true, muted: true, autoplay: true, "aria-label": "Camera view" });
  const capture = button("Take photo", () => use(video, video.videoWidth, video.videoHeight), true);
  capture.disabled = true;
  const status = h("p", { class: "small", role: "status" }, "Starting the camera…");
  const file = h("input", { type: "file", accept: "image/*", style: "position:absolute;opacity:0;width:1px;height:1px", onchange: async () => {
    if (!file.files[0]) return;
    try { const b = await createImageBitmap(file.files[0], { imageOrientation: "from-image" }); use(b, b.width, b.height); }
    catch { status.textContent = "This file could not be opened as a photo. Choose a JPEG or PNG."; }
  } });
  const use = (src, w, ht) => judge(info, previous, tries, toPhoto(src, w, ht));
  show(h("h1", {}, tries ? "Take the photo again" : "Take a mouth photo"),
    problem && h("p", { class: "error", role: "alert" }, problem),
    h("p", {}, "Ask the patient to open wide. Keep the sore or patch inside the line, in good light."),
    previous && photoFigure(previous, "Match this view"),
    h("div", { class: "frame" }, video, h("div", { class: "guide" })), status,
    h("div", { class: "stack" }, capture, h("label", { class: "button" }, "Choose a saved photo", file),
      tries > 0 && button("Cannot get a clear photo", () => finish(info, previous, { result: "unclear", photo: problem.photo })),
      button("Cancel", () => home())));
  const mine = video;
  (navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }) ?? Promise.reject()).then((s) => {
    if (!mine.isConnected) return s.getTracks().forEach((t) => t.stop());
    stream = s; video.srcObject = s;
    video.onloadeddata = () => { capture.disabled = false; status.textContent = ""; };
  }).catch(() => { status.textContent = "The camera is not available. Choose a saved photo instead."; });
}

async function judge(info, previous, tries, photo) {
  show(h("h1", {}, "Checking the photo"), h("div", { class: "frame" }, h("img", { src: photo, alt: "The new photo" })));
  let r;
  try { r = await check(photo); } catch (e) {
    console.error(e);
    return show(h("h1", {}, "The photo check did not start"), h("p", {}, "Connect to the internet once so the app can finish downloading, then try again. If the patient has a sore that worries you, refer them now."),
      h("div", { class: "stack" }, button("Try again", () => judge(info, previous, tries, photo), true), button("Back to patients", () => home())));
  }
  if (r.problem && !tries) return takePhoto(info, previous, 1, Object.assign(new String(r.problem), { photo }));
  finish(info, previous, r.problem ? { result: "unclear", photo } : { ...r, photo });
}

function finish(info, previous, r) {
  const id = crypto.randomUUID();
  const urgent = r.result === "red" || r.result === "unclear";
  const c = { id, number: "MD-" + id.slice(0, 6).toUpperCase(), created_at: new Date().toISOString(), consent: true, ...info,
    result: r.result, score: r.score ?? null, referred: urgent, photo: r.photo, sent: false };
  const area = r.area && h("canvas", { hidden: true });
  if (area) drawArea(area, r.area);
  const mark = area && button("Show marked area", () => { area.hidden = !area.hidden; mark.textContent = area.hidden ? "Show marked area" : "Hide marked area"; });
  const worry = h("input", { type: "checkbox" });
  const save = button(urgent ? "Save and open referral" : "Save", async () => {
    save.disabled = true;
    c.referred = urgent || worry.checked;
    await put("cases", c);
    home(c.referred ? `Referral opened for ${c.number}.` : `${c.number} saved.`); trySync();
  }, true);
  const [title, advice] = ADVICE[r.result];
  show(h("div", { class: `result ${r.result}` }, h("h1", {}, title), h("p", {}, advice)),
    previous && h("h2", {}, "Compare with last time"),
    h("div", { class: previous ? "pair" : "" }, previous && photoFigure(previous, "Before"),
      h("figure", { style: "margin:0" }, h("div", { class: "frame" }, h("img", { src: r.photo, alt: "The new photo" }), area), previous && h("figcaption", {}, "Now"))),
    area && h("p", { class: "small" }, "The marked area is where the model looked. It can be wrong."),
    h("p", {}, "Case number ", h("b", {}, c.number)),
    !urgent && h("label", { class: "choice" }, worry, "The patient or I am still worried. Refer to a doctor."),
    h("div", { class: "stack" }, save, mark, button("Do not save", () => { if (confirm("Leave without saving this screening?")) home(); })));
}

async function detail(id) {
  const cases = await all("cases"), events = await all("events"), c = cases.find((x) => x.id === id);
  const status = statusOf(c, cases, events), open = ["waiting", "overdue"].includes(status.key);
  const log = events.filter((e) => e.case_id === id).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const add = async (type, value, message) => { await addEvent(id, type, value); home(message); trySync(); };
  const reason = h("select", { required: true }, h("option", { value: "" }, "Choose a reason"), Object.entries(REASONS).map(([v, t]) => h("option", { value: v }, t)));
  show(h("h1", {}, c.number), h("p", { class: status.urgent ? "urgent" : "" }, status.text), photos(c, cases),
    h("dl", {}, h("dt", {}, "Result"), h("dd", {}, RESULT[c.result]), h("dt", {}, "Screened"), h("dd", {}, date(c.created_at)),
      h("dt", {}, "Age"), h("dd", {}, String(c.age)), h("dt", {}, "Tobacco"), h("dd", {}, c.tobacco ? "Yes" : "No")),
    log.length > 0 && [h("h2", {}, "Follow-up"), ...log.map((e) => h("p", {}, `${date(e.at)}: `, describe(e)))],
    open && h("div", { class: "stack" }, button("Seen by a doctor", () => { if (confirm(`Close ${c.number} as seen by a doctor?`)) add("seen", "", `${c.number} closed.`); }, true),
      h("label", { class: "field" }, "Why has the patient not gone yet?", reason), button("Save reason", () => reason.reportValidity() && add("reason", reason.value, `Reason saved for ${c.number}.`))),
    h("div", { class: "stack" }, ["recheck", "planned"].includes(status.key) && button("Do the second check", () => details(c), true), button("Back to patients", () => home())));
}

async function trySync(asked) {
  syncButton.disabled = true; syncButton.textContent = "Syncing…";
  let text = "Synced";
  try { await sync(); if (!view.querySelector("form, video, .result")) { if (view.querySelector(".cases, .note") || asked) home(view.querySelector("[role=status]")?.textContent); } }
  catch (e) { text = e.code === "auth" ? "Enter code" : e instanceof TypeError ? "Offline, saved" : "Sync failed"; if (e.code === "auth" && asked) askCode(() => trySync(true)); }
  syncButton.disabled = false; syncButton.textContent = text;
}
syncButton.addEventListener("click", () => trySync(true));
addEventListener("online", () => trySync());
navigator.serviceWorker?.register("sw.js");
home().then(() => trySync());
