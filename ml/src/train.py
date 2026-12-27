"""Cross-validated training with honest metrics.

    python src/train.py data/ runs/baseline

Every reported number is on photos the model did not train on. Epoch and
threshold are picked on an inner validation split, never on the test fold.
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from torch import nn

from model import LesionNet, eval_tf, load, train_tf

DEV = "cuda" if torch.cuda.is_available() else "cpu"


@torch.no_grad()
def predict(net, x):
    net.eval()
    return torch.cat([net(eval_tf(b).to(DEV)) for b in x.split(32)]).sigmoid().cpu().numpy()


def fit(x, y, epochs, val=None, seed=0):
    """Return (net, best_epoch). With val, keeps the weights with lowest val loss."""
    torch.manual_seed(seed)
    net = LesionNet().to(DEV)
    opt = torch.optim.AdamW([
        {"params": net.features.parameters(), "lr": 1e-4},
        {"params": net.head.parameters(), "lr": 1e-3},
    ], weight_decay=0.02)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs)
    lossf = nn.BCEWithLogitsLoss()
    yt = torch.tensor(y, dtype=torch.float32)
    best = (float("inf"), epochs, None)
    for epoch in range(1, epochs + 1):
        net.train()
        # With this few photos the ImageNet batch statistics are safer than our own.
        for m in net.modules():
            if isinstance(m, nn.BatchNorm2d):
                m.eval()
        for idx in torch.randperm(len(x)).split(24):
            xb = torch.stack([train_tf(im) for im in x[idx]]).to(DEV)
            loss = lossf(net(xb), yt[idx].to(DEV))
            opt.zero_grad()
            loss.backward()
            opt.step()
        sched.step()
        if val is not None:
            p = np.clip(predict(net, val[0]), 1e-6, 1 - 1e-6)
            vloss = -np.mean(np.where(val[1] == 1, np.log(p), np.log(1 - p)))
            if vloss < best[0]:
                best = (vloss, epoch, {k: v.detach().clone() for k, v in net.state_dict().items()})
    if best[2] is not None:
        net.load_state_dict(best[2])
    return net, best[1]


def refer_threshold(y, p, target):
    """Highest threshold that still catches `target` of the malignant photos."""
    pos = np.sort(p[y == 1])
    return float(pos[int(np.floor((1 - target) * len(pos)))])


def summary(y, p, refer):
    tp, fn = int((refer & (y == 1)).sum()), int((~refer & (y == 1)).sum())
    tn, fp = int((~refer & (y == 0)).sum()), int((refer & (y == 0)).sum())
    return {"auc": roc_auc_score(y, p), "sensitivity": tp / (tp + fn), "specificity": tn / (tn + fp),
            "tp": tp, "fn": fn, "tn": tn, "fp": fp}


def bootstrap(y, p, refer, groups, n=2000):
    """95% intervals, resampling whole duplicate groups."""
    rng = np.random.default_rng(0)
    members = [np.flatnonzero(groups == g) for g in np.unique(groups)]
    stats = []
    for _ in range(n):
        i = np.concatenate([members[k] for k in rng.integers(len(members), size=len(members))])
        if 0 < y[i].sum() < len(i):
            s = summary(y[i], p[i], refer[i])
            stats.append([s["auc"], s["sensitivity"], s["specificity"]])
    lo, hi = np.percentile(stats, [2.5, 97.5], axis=0)
    return {k: [round(float(a), 3), round(float(b), 3)]
            for k, a, b in zip(("auc", "sensitivity", "specificity"), lo, hi)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("out")
    ap.add_argument("--epochs", type=int, default=25)
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--target-sensitivity", type=float, default=0.9)
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    x, y, groups, rows = load(a.data)
    print(f"{len(y)} photos on {DEV}")

    p, refer, fold_of, best_epochs = np.zeros(len(y)), np.zeros(len(y), bool), np.zeros(len(y), int), []
    outer = StratifiedGroupKFold(a.folds, shuffle=True, random_state=0)
    for k, (tr, te) in enumerate(outer.split(x, y, groups)):
        inner = StratifiedGroupKFold(5, shuffle=True, random_state=k)
        fi, vi = next(inner.split(tr, y[tr], groups[tr]))
        fi, vi = tr[fi], tr[vi]
        net, epoch = fit(x[fi], y[fi], a.epochs, (x[vi], y[vi]), seed=k)
        t = refer_threshold(y[vi], predict(net, x[vi]), a.target_sensitivity)
        p[te] = predict(net, x[te])
        refer[te], fold_of[te] = p[te] >= t, k
        best_epochs.append(epoch)
        s = summary(y[te], p[te], refer[te])
        print(f"fold {k}: auc {s['auc']:.3f} sens {s['sensitivity']:.3f} spec {s['specificity']:.3f} (epoch {epoch})", flush=True)

    s = summary(y, p, refer)
    metrics = {k: round(v, 3) if isinstance(v, float) else v for k, v in s.items()}
    metrics["ci95"] = bootstrap(y, p, refer, groups)
    audit = Path(a.data) / "audit.json"
    if audit.exists():
        metrics["data_audit"] = json.loads(audit.read_text())
    # The shipped model sees every photo, so its own accuracy is not measurable here;
    # the cross-validated numbers above are the estimate to quote.
    epochs = int(np.median(best_epochs))
    net, _ = fit(x, y, epochs, seed=99)
    metrics["app_threshold"] = round(refer_threshold(y, p, a.target_sensitivity), 4)
    metrics["final_epochs"] = epochs
    torch.save(net.state_dict(), out / "model.pt")
    (out / "metrics.json").write_text(json.dumps(metrics, indent=2))
    with open(out / "predictions.csv", "w", encoding="utf8") as f:
        f.write("file,label,fold,probability,referred\n")
        for r, yi, k, pi, ri in zip(rows, y, fold_of, p, refer):
            f.write(f"{r['file']},{yi},{k},{pi:.4f},{int(ri)}\n")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
