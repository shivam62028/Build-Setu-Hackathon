"""Second model: a frozen DINOv2 network with a small trained final layer.

    python src/train_dino.py data/ runs/dino ../app/web/model

With 323 photos, training only the last layer works better than fine-tuning a
whole network. All scores come from the compressed file that the app uses.
In every outer fold, the layer strength and the referral limit are chosen from
the training photos only.
"""
import argparse
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import timm
import torch
from joblib import Parallel, delayed
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from torch import nn
from torchvision.transforms import v2

from model import SIZE, eval_tf, load
from to_app import light_and_sharpness
from train import bootstrap, refer_threshold, summary

NAME = "vit_small_patch14_reg4_dinov2.lvd142m"
STRENGTHS = (1e-4, 1e-3, 1e-2)
VIEWS = 10
SENSITIVITY = 0.9
SPLITS = (0, 1, 2)
augment = v2.Compose([
    v2.RandomResizedCrop(SIZE, scale=(0.6, 1.0), ratio=(0.85, 1.18), antialias=True),
    v2.RandomHorizontalFlip(),
    v2.RandomVerticalFlip(0.2),
    v2.RandomRotation(20),
    v2.ColorJitter(0.25, 0.25, 0.15, 0.03),
    v2.RandomApply([v2.GaussianBlur(7, (0.3, 2.5))], 0.5),
    v2.ToDtype(torch.float32, scale=True),
])


class Net(nn.Module):
    """RGB in [0, 1] -> logit, area map, features. A zero final layer is used until training is done."""

    def __init__(self, weight=None, bias=0.0):
        super().__init__()
        self.vit = timm.create_model(NAME, pretrained=True, num_classes=0, img_size=SIZE)
        self.register_buffer("mean", torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1))
        n = 2 * self.vit.embed_dim
        self.register_buffer("weight", torch.zeros(n) if weight is None else torch.tensor(weight, dtype=torch.float32))
        self.register_buffer("bias", torch.tensor(float(bias)))

    def forward(self, image):
        tokens = self.vit.forward_features((image - self.mean) / self.std)
        patches = tokens[:, self.vit.num_prefix_tokens:]
        features = torch.cat([tokens[:, 0], patches.mean(1)], 1)
        logit = (features * self.weight).sum(1) + self.bias
        side = SIZE // 14
        area = (patches * self.weight[self.vit.embed_dim:]).sum(2).reshape(-1, side, side)
        return logit, area, features


def export(net, path):
    """Store weights in 8 bits but calculate in full precision (accuracy_level 1).

    The usual 8-bit method, quantize_dynamic, also rounds the calculations. It moved
    scores by about 0.6 and gave different answers in Python and in the browser.
    """
    big = path.with_suffix(".big.onnx")
    torch.onnx.export(net.cpu().eval(), (torch.rand(1, 3, SIZE, SIZE),), str(big), input_names=["image"],
                      output_names=["logit", "area", "features"], dynamo=True, external_data=False)
    small = MatMulNBitsQuantizer(onnx.load(big), bits=8, block_size=32, is_symmetric=True, accuracy_level=1)
    small.process()
    small.model.save_model_to_file(str(path), False)
    big.unlink()


def run_onnx(path, x, output):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    session = ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])
    with ThreadPoolExecutor(6) as pool:
        return np.concatenate(list(pool.map(lambda im: session.run([output], {"image": im[None].numpy()})[0], x)))


@torch.no_grad()
def training_views(net, x):
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    net = net.to(dev).eval()
    torch.manual_seed(0)
    out = []
    for _ in range(VIEWS):
        out.append(torch.cat([net(torch.stack([augment(im) for im in b]).to(dev))[2].cpu() for b in x.split(32)]).numpy())
    return np.stack(out)


def fit(views, y, idx, c):
    x = views[:, idx].reshape(-1, views.shape[2])
    mean, std = x.mean(0), x.std(0) + 1e-6
    m = LogisticRegression(alpha=len(views) / c, max_iter=300).fit((x - mean) / std, np.tile(y[idx], len(views)))
    w = m.coef_[0] / std
    return w, float(m.intercept_[0] - (w * mean).sum())


def choose(views, plain, y, groups, idx, seed):
    """Best strength and out-of-fold scores, using only the photos in idx."""
    oof = np.zeros((len(STRENGTHS), len(idx)))
    for a, b in StratifiedGroupKFold(5, shuffle=True, random_state=seed).split(idx, y[idx], groups[idx]):
        for j, c in enumerate(STRENGTHS):
            w, bias = fit(views, y, idx[a], c)
            oof[j, b] = plain[idx[b]] @ w + bias
    j = int(np.argmax([roc_auc_score(y[idx], o) for o in oof]))
    return STRENGTHS[j], oof[j]


def outer_fold(views, plain, y, groups, tr, te, k):
    c, oof = choose(views, plain, y, groups, tr, 100 + k)
    w, bias = fit(views, y, tr, c)
    score = plain[te] @ w + bias
    return te, k, score, score >= refer_threshold(y[tr], oof, SENSITIVITY)


def main():
    ap = argparse.ArgumentParser()
    for name in ("data", "run", "app"):
        ap.add_argument(name, type=Path)
    a = ap.parse_args()
    a.run.mkdir(parents=True, exist_ok=True)
    x, y, groups, rows = load(a.data)
    x_eval = eval_tf(x)

    cache = a.run / "features.npz"
    if not cache.exists():
        net = Net()
        export(net, a.run / "features.onnx")
        # Untouched photos go through the compressed network, exactly as in the app.
        plain = run_onnx(a.run / "features.onnx", x_eval, "features")
        np.savez(cache, plain=plain, views=training_views(net, x))
        print("features ready", flush=True)
    saved = np.load(cache)
    plain = saved["plain"]
    views = np.concatenate([plain[None], saved["views"]])

    jobs = [(s, k, tr, te) for s in SPLITS for k, (tr, te) in
            enumerate(StratifiedGroupKFold(5, shuffle=True, random_state=s).split(y, y, groups))]
    done = Parallel(6)(delayed(outer_fold)(views, plain, y, groups, tr, te, k) for _, k, tr, te in jobs)
    results = {}
    for s in SPLITS:
        p, refer, fold = np.zeros(len(y)), np.zeros(len(y), bool), np.zeros(len(y), int)
        for (seed, *_), (te, k, score, r) in zip(jobs, done):
            if seed == s:
                p[te], refer[te], fold[te] = 1 / (1 + np.exp(-score)), r, k
        results[s] = (p, refer, fold)

    # Split 0 is the main result: the same folds as the first model.
    p, refer, fold = results[0]
    metrics = {k: round(v, 3) if isinstance(v, float) else v for k, v in summary(y, p, refer).items()}
    metrics["ci95"] = bootstrap(y, p, refer, groups)
    metrics["other_splits"] = [{k: round(summary(y, *results[s][:2])[k], 3) for k in ("auc", "sensitivity", "specificity")}
                               for s in SPLITS[1:]]
    with open(a.run / "predictions.csv", "w", encoding="utf8") as f:
        f.write("file,label,fold,probability,referred\n")
        for r, yi, k, pi, ri in zip(rows, y, fold, p, refer):
            f.write(f"{r['file']},{yi},{k},{pi:.4f},{int(ri)}\n")

    # The app model trains on every photo. Its limits come from out-of-fold scores.
    c, oof = choose(views, plain, y, groups, np.arange(len(y)), 0)
    w, bias = fit(views, y, np.arange(len(y)), c)
    path = a.run / "app.onnx"
    export(Net(w, bias), path)
    gap = np.abs(run_onnx(path, x_eval[::8], "logit") - (plain[::8] @ w + bias)).max()
    if gap > 0.05:
        raise SystemExit(f"App model differs from the tested one by {gap:.3f}")
    oof = 1 / (1 + np.exp(-oof))
    amber = refer_threshold(y, oof, SENSITIVITY)
    red = max(amber, float(np.quantile(oof[y == 0], 0.9)))  # about 1 in 10 benign photos turns red
    metrics["app"] = {"strength": c, "amber_from": round(amber, 4), "red_from": round(red, 4)}
    (a.run / "metrics.json").write_text(json.dumps(metrics, indent=2))

    a.app.mkdir(parents=True, exist_ok=True)
    data = path.read_bytes()
    name = f"mukh-{hashlib.sha256(data).hexdigest()[:10]}.onnx"
    for old in a.app.glob("mukh-*.onnx"):
        old.unlink()
    (a.app / name).write_bytes(data)
    light, sharp = light_and_sharpness(x_eval)
    (a.app / "config.json").write_text(json.dumps({
        "file": name, "amber_from": round(amber, 4), "red_from": round(red, 4),
        "photo_limits": {"min_brightness": round(float(np.quantile(light, 0.01)) * 0.8, 1),
                         "max_brightness": round(min(250, float(np.quantile(light, 0.99)) * 1.15), 1),
                         "min_sharpness": round(float(np.quantile(sharp, 0.01)) * 0.8, 1)}}, indent=2))
    print(json.dumps(metrics, indent=2))
    print(f"app model {len(data) / 1e6:.1f} MB, largest score difference {gap:.4f}")


if __name__ == "__main__":
    main()
