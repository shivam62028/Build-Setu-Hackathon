// Everything is saved on this device first. sync() sends new items and fetches the rest.
const open = new Promise((ok, fail) => {
  const r = indexedDB.open("mukh-drishti", 1);
  r.onupgradeneeded = () => { r.result.createObjectStore("cases", { keyPath: "id" }); r.result.createObjectStore("events", { keyPath: "id" }); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
async function run(name, mode, work) {
  const tx = (await open).transaction(name, mode);
  const request = work(tx.objectStore(name));
  return new Promise((ok, fail) => { tx.oncomplete = () => ok(request?.result); tx.onerror = tx.onabort = () => fail(tx.error); });
}
export const all = (name) => run(name, "readonly", (s) => s.getAll());
export const put = (name, item) => run(name, "readwrite", (s) => s.put(item));
export const get = (name, id) => run(name, "readonly", (s) => s.get(id));
const putAll = (name, items) => run(name, "readwrite", (s) => { items.forEach((i) => s.put(i)); });

export const getCode = () => localStorage.getItem("code") || "";
export const setCode = (c) => localStorage.setItem("code", c);

async function post(body) {
  const r = await fetch("/api/sync", { method: "POST", headers: { "Content-Type": "application/json", "X-Access-Code": getCode() }, body: JSON.stringify(body) });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error("Wrong access code."), { code: "auth" });
  if (!r.ok) throw new Error(`The server refused the data (${r.status}).`);
  return r.json();
}
const clean = ({ sent, ...item }) => item;

async function doSync() {
  const cases = (await all("cases")).filter((c) => !c.sent);
  const events = (await all("events")).filter((e) => !e.sent);
  let got;
  // Photos are large, so send a few cases at a time. Events follow the cases they belong to.
  for (let i = 0; i < cases.length; i += 5) {
    const part = cases.slice(i, i + 5);
    got = await post({ cases: part.map(clean) });
    await putAll("cases", part.map((c) => ({ ...c, sent: true })));
  }
  for (let i = 0; i < events.length; i += 200) {
    const part = events.slice(i, i + 200);
    got = await post({ events: part.map(clean) });
    await putAll("events", part.map((e) => ({ ...e, sent: true })));
  }
  got ??= await post({});
  const mine = new Set((await all("cases")).map((c) => c.id));
  await putAll("cases", got.cases.filter((c) => !mine.has(c.id)).map((c) => ({ ...c, sent: true })));
  await putAll("events", got.events.map((e) => ({ ...e, sent: true })));
}
let running;
export const sync = () => (running ??= doSync().finally(() => { running = null; }));

export async function photoOf(c) {
  if (c.photo) return c.photo;
  const r = await fetch(`/api/photo/${c.id}`, { headers: { "X-Access-Code": getCode() } });
  if (!r.ok) throw new Error("Photo not available.");
  return URL.createObjectURL(await r.blob());
}
export const addEvent = (case_id, type, value = "") =>
  put("events", { id: crypto.randomUUID(), case_id, type, value, at: new Date().toISOString(), sent: false });
