import { REASONS, RECHECK_DAYS, REFERRAL_DAYS, plural, sortForFollowUp, statusOf } from "./cases.js";
import { addEvent, all, put, sync } from "./store.js";
import { check, drawArea, load, toPhoto } from "./model.js";
import { ask, askCode, caseRow, doctorBy, facts, h, icon, journey, photoFigure, photos, syncState, timeline } from "./ui.js";

const view = document.getElementById("view"), syncButton = document.getElementById("sync");
let stream;
history.scrollRestoration = "manual"; // show() always starts a screen at the top
function show(screen, ...content) {
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  view.dataset.screen = screen;
  view.replaceChildren(...content.flat().filter(Boolean));
  scrollTo(0, 0);
  const title = view.querySelector("h1"); if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}
const button = (text, onclick, main, picture) => h("button", { type: "button", class: main ? "main" : "", onclick }, picture && icon(picture), text);
const back = () => h("button", { type: "button", class: "back", onclick: () => home() }, icon("back"), "Patients");
const dock = (...buttons) => h("div", { class: "dock" }, h("div", {}, buttons));
const steps = (now) => h("ol", { class: "steps", "aria-label": `Step ${now} of 3` },
  ["Details", "Photo", "Result"].map((t, i) => h("li", { class: i + 1 < now ? "done" : "", "aria-current": i + 1 === now ? "step" : null }, t)));

const ADVICE = {
  green: ["Low risk in this photo", "This does not prove the mouth is healthy. Explain the warning signs: a sore, a white or red patch, or a lump that lasts more than two weeks. Check again at the next routine visit."],
  amber: ["Medium risk: check again", `Visit again in ${RECHECK_DAYS} days and take a new photo.`],
  red: ["High risk: send to a doctor", `The patient should see a doctor within ${REFERRAL_DAYS} days. This is not a diagnosis.`],
  unclear: ["Photo unclear: send to a doctor", `The app could not judge the photo. A doctor should look within ${REFERRAL_DAYS} days.`],
};

async function home(message) {
  const cases = await all("cases"), events = await all("events");
  const rows = sortForFollowUp(cases, events);
  const pick = (...keys) => rows.filter((r) => keys.includes(r.status.key));
  const group = (title, hint, part) => part.length > 0 && h("section", {}, h("h2", {}, title), h("p", { class: "small" }, hint),
    h("ul", { class: "cases" }, part.map((r) => caseRow(r, events, () => detail(r.case.id)))));
  const act = pick("overdue", "recheck"), wait = pick("waiting", "planned"), late = pick("overdue").length, photo = act.length - late;
  const headline = !cases.length ? "Ready for your first screening" : act.length ? `${plural(act.length, "patient needs", "patients need")} your help today` : "No patient is late";
  const line = !cases.length ? "Saved patients appear here and stay until a doctor has seen them."
    : act.length ? [late && `${late} ${late === 1 ? "has" : "have"} not gone to a doctor in time.`, photo && `${photo} ${photo === 1 ? "needs" : "need"} a new photo.`].filter(Boolean).join(" ")
    : wait.length ? `${plural(wait.length, "patient")} still ${wait.length === 1 ? "has" : "have"} time left.` : "Everyone has been followed up.";
  show("home", h("div", { class: "hero" }, h("div", {}, h("h1", {}, headline), h("p", {}, line), h("a", { class: "howto", href: "about.html" }, "How this app works"))),
    h("div", { class: "page" }, message && h("p", { class: "note", role: "status" }, message),
      group("Help these patients first", "Visit or call them. They are past their date.", act),
      group("Still have time", "The app moves them to the top if they run late.", wait), group("Finished", "Nothing more to do for these patients.", pick("seen", "done"))),
    dock(button("Start a screening", () => details(), true, "camera")));
}

function details(previous) {
  const age = h("input", { type: "number", min: 1, max: 120, required: true, inputmode: "numeric", value: previous?.age });
  const tobacco = (v, text) => h("label", {}, h("input", { type: "radio", name: "tobacco", value: v, required: true, checked: previous && String(previous.tobacco) === v }), h("span", {}, text));
  const form = h("form", { class: "page", onsubmit: (e) => {
    e.preventDefault();
    takePhoto({ age: Number(age.value), tobacco: new FormData(form).get("tobacco") === "true", previous_id: previous?.id ?? null }, previous, 0);
  } }, steps(1), h("h1", {}, previous ? "New photo for the same patient" : "New screening"),
    h("label", { class: "consent" }, h("input", { type: "checkbox", required: true }), h("span", {}, "The patient agrees to a mouth photo and to it being shared with the health team.")),
    h("label", { class: "field" }, "Age in years", age),
    h("fieldset", {}, h("legend", {}, "Uses tobacco, gutka or betel nut"), h("div", { class: "either" }, tobacco("true", "Yes"), tobacco("false", "No"))),
    h("p", { class: "small" }, "Do not type the patient's name. The app gives a case number instead, to keep them private."),
    dock(button("Cancel", () => home()), h("button", { class: "main" }, "Continue to photo")));
  show("details", form);
  load().catch(() => {}); // get the model ready while the form is filled in
}

function takePhoto(info, previous, tries, problem) {
  const video = h("video", { playsinline: true, muted: true, autoplay: true, "aria-label": "Camera view" });
  const capture = button("Take photo", () => use(video, video.videoWidth, video.videoHeight), true, "camera");
  capture.disabled = true;
  const status = h("p", { class: "camera-status", role: "status" }, "Starting the camera…");
  const file = h("input", { type: "file", accept: "image/*", onchange: async () => {
    if (!file.files[0]) return;
    try { const b = await createImageBitmap(file.files[0], { imageOrientation: "from-image" }); use(b, b.width, b.height); }
    catch { status.textContent = "This file could not be opened as a photo. Choose a JPEG or PNG."; }
  } });
  const use = (src, w, ht) => judge(info, previous, tries, toPhoto(src, w, ht));
  const tip = (picture, text) => h("li", {}, icon(picture), text);
  show("photo", h("div", { class: "page" }, steps(2), h("h1", {}, tries ? "Take the photo again" : "Take a mouth photo"),
    problem && h("p", { class: "error", role: "alert" }, problem.text),
    previous && photoFigure(previous, "Match this view"),
    h("div", { class: "frame camera" }, video, h("div", { class: "guide" }), status),
    h("ul", { class: "tips" }, tip("mouth", "Mouth open wide"), tip("light", "Good light"), tip("steady", "Hold steady")),
    h("p", {}, "Keep the sore or patch inside the line."),
    h("div", { class: "stack" }, h("label", { class: "button" }, icon("image"), "Choose a saved photo", file),
      tries > 0 && button("Cannot get a clear photo", () => finish(info, previous, { result: "unclear", photo: problem.photo })))),
  dock(button("Cancel", () => home()), capture));
  const mine = video;
  (navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }) ?? Promise.reject()).then((s) => {
    if (!mine.isConnected) return s.getTracks().forEach((t) => t.stop());
    stream = s; video.srcObject = s;
    video.onloadeddata = () => { capture.disabled = false; status.textContent = ""; };
  }).catch(() => { status.textContent = "The camera is not available. Choose a saved photo instead."; });
}

async function judge(info, previous, tries, photo) {
  show("checking", h("div", { class: "page" }, steps(2), h("h1", {}, "Checking the photo"),
    h("div", { class: "frame scanning" }, h("img", { src: photo, alt: "The new photo" })), h("p", { class: "small" }, "The photo is checked on this device. It works without internet.")));
  let r;
  try { r = await check(photo); } catch (e) {
    console.error(e);
    return show("failed", h("div", { class: "page" }, h("h1", {}, "The photo check did not start"), h("p", {}, "Connect to the internet once so the app can finish downloading, then try again. If the patient has a sore that worries you, refer them now.")),
      dock(button("Back to patients", () => home()), button("Try again", () => judge(info, previous, tries, photo), true)));
  }
  if (r.problem && !tries) return takePhoto(info, previous, 1, { text: r.problem, photo });
  finish(info, previous, r.problem ? { result: "unclear", photo } : { ...r, photo });
}

function finish(info, previous, r) {
  const id = crypto.randomUUID();
  const urgent = r.result === "red" || r.result === "unclear";
  const c = { id, number: "MD-" + id.slice(0, 6).toUpperCase(), created_at: new Date().toISOString(), consent: true, ...info,
    result: r.result, score: r.score ?? null, referred: urgent, photo: r.photo, sent: false };
  const area = r.area && h("canvas", { hidden: true });
  if (area) drawArea(area, r.area);
  const mark = area && h("button", { type: "button", class: "mark", "aria-pressed": "false", onclick: () => {
    area.hidden = !area.hidden; mark.textContent = area.hidden ? "Show marked area" : "Hide marked area"; mark.setAttribute("aria-pressed", String(!area.hidden));
  } }, "Show marked area");
  const worry = h("input", { type: "checkbox" });
  const save = button("Save", async () => {
    save.disabled = true;
    c.referred = urgent || worry.checked;
    await put("cases", c);
    home(c.referred ? `Saved. This patient must see a doctor by ${doctorBy(c.created_at)}.` : "Saved."); trySync();
  }, true);
  const [title, advice] = ADVICE[r.result];
  show("result", h("div", { class: `verdict ${r.result}` }, h("div", {}, icon(r.result), h("h1", {}, title), h("p", {}, advice))),
    h("div", { class: "page" }, steps(3),
      h("dl", { class: "facts" }, h("div", {}, h("dt", {}, "Case number"), h("dd", {}, c.number)),
        urgent && h("div", {}, h("dt", {}, "Go to a doctor by"), h("dd", {}, doctorBy(c.created_at)))),
      urgent && h("div", { class: "next" }, h("h2", {}, "What to do now"), h("ol", {}, h("li", {}, "Save this screening."), h("li", {}, `Ask the patient to see a doctor by ${doctorBy(c.created_at)}.`),
        h("li", {}, "The app keeps them on your list until a doctor has seen them."))),
      previous && h("h2", {}, "Compare with last time"),
      h("div", { class: previous ? "pair" : "single" }, previous && photoFigure(previous, "Before"),
        h("figure", {}, h("div", { class: "frame" }, h("img", { src: r.photo, alt: "The new photo" }), area, mark), previous && h("figcaption", {}, "Now"))),
      area && h("p", { class: "small" }, "The marked area is where the model looked. It can be wrong."),
      !urgent && h("label", { class: "consent" }, worry, h("span", {}, "The patient or I am still worried. Refer to a doctor."))),
    dock(button("Do not save", async () => { if (await ask("Leave without saving?", "This screening will be lost.", "Leave", "Keep it open")) home(); }), save));
}

async function detail(id) {
  const cases = await all("cases"), events = await all("events"), c = cases.find((x) => x.id === id);
  const status = statusOf(c, cases, events), open = ["waiting", "overdue"].includes(status.key);
  const add = async (type, value, message) => { await addEvent(id, type, value); home(message); trySync(); };
  const reason = h("select", { required: true }, h("option", { value: "" }, "Choose a reason"), Object.entries(REASONS).map(([v, t]) => h("option", { value: v }, t)));
  const again = ["recheck", "planned"].includes(status.key);
  show("detail", h("div", { class: "page" }, back(), h("h1", {}, status.text), h("p", { class: "status" }, `Case ${c.number}`),
    journey(c, status, events, cases),
    photos(c, cases), facts(c),
    events.some((e) => e.case_id === id) && [h("h2", {}, "Follow-up"), timeline(events, id)],
    open && h("form", { class: "ask", onsubmit: (e) => { e.preventDefault(); add("reason", reason.value, "Reason saved. The supervisor can see it."); } },
      h("label", { class: "field" }, "Why has the patient not gone yet?", reason), h("button", {}, "Save reason"))),
  open && dock(button("Seen by a doctor", async () => { if (await ask("Has a doctor seen this patient?", "The patient will move to Finished.", "Yes, a doctor saw them", "Not yet")) add("seen", "", "Done. This patient has been seen by a doctor."); }, true, "green")),
  again && dock(button("Take the new photo", () => details(c), true, "camera")));
}

async function trySync(asked) {
  syncState(syncButton, "Syncing…", "busy");
  let text = "Synced", state = "ok";
  try { await sync(); if (view.dataset.screen === "home") await home(view.querySelector("[role=status]")?.textContent); }
  catch (e) {
    [text, state] = e.code === "auth" ? ["Enter code", "stop"] : e instanceof TypeError ? ["Offline, saved", "wait"] : ["Sync failed", "stop"];
    if (e.code === "auth" && asked) askCode(() => trySync(true));
  }
  syncState(syncButton, text, state);
}
syncButton.addEventListener("click", () => trySync(true));
addEventListener("online", () => trySync());
navigator.serviceWorker?.register("sw.js");
home().then(() => trySync());
