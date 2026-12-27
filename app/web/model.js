// Runs the model in the browser. Photo steps match ml/src/prepare.py: centre square,
// 320 px, JPEG quality 85, then 224 px for the model.
import * as ort from "./vendor/ort.wasm.min.mjs";
import { bandFor, photoProblem } from "./cases.js";

ort.env.wasm.wasmPaths = new URL("./vendor/", import.meta.url).href;
// Several cores need the two security headers that server.py sends.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
const SIZE = 224;
let ready;
export const load = () => (ready ??= (async () => {
  const config = await (await fetch("model/config.json")).json();
  const bytes = await (await fetch(`model/${config.file}`)).arrayBuffer();
  return { config, session: await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] }) };
})().catch((e) => { ready = null; throw e; }));

function square(source, w, height, size) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingQuality = "high";
  const side = Math.min(w, height);
  g.drawImage(source, (w - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
  return c;
}
export const toPhoto = (source, w, height) => square(source, w, height, 320).toDataURL("image/jpeg", 0.85);

export async function check(photo) {
  const { config, session } = await load();
  const img = new Image(); img.src = photo; await img.decode();
  const px = square(img, img.naturalWidth, img.naturalHeight, SIZE).getContext("2d").getImageData(0, 0, SIZE, SIZE).data;
  const problem = photoProblem(px, SIZE, config.photo_limits);
  if (problem) return { problem };
  const n = SIZE * SIZE, x = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) x[c * n + i] = px[i * 4 + c] / 255;
  const start = performance.now();
  const out = await session.run({ image: new ort.Tensor("float32", x, [1, 3, SIZE, SIZE]) });
  const score = 1 / (1 + Math.exp(-out.logit.data[0]));
  return { score, result: bandFor(score, config), area: { data: out.area.data, side: out.area.dims.at(-1) }, ms: performance.now() - start };
}

// Shades the parts of the photo that raised the score. Blue, because mouths are not.
export function drawArea(canvas, { data, side }) {
  const small = document.createElement("canvas"); small.width = small.height = side;
  const g = small.getContext("2d"), im = g.createImageData(side, side);
  const top = Math.max(...data, 1e-6);
  data.forEach((v, i) => im.data.set([0, 70, 255, 200 * Math.max(0, v / top) ** 1.5], i * 4));
  g.putImageData(im, 0, 0);
  canvas.width = canvas.height = 320;
  const out = canvas.getContext("2d"); out.imageSmoothingQuality = "high"; out.drawImage(small, 0, 0, 320, 320);
}
