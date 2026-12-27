"""Import the dataset zip, group near-duplicates, and audit for shortcuts.

    python src/prepare.py path/to/dataset.zip data/

Only original_data is used. The published augmented copies are skipped because
they would leak near-identical images between train and test.
"""
import argparse
import csv
import io
import json
import zipfile
from pathlib import Path, PurePosixPath

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image, ImageOps
from scipy.sparse.csgraph import connected_components
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold, cross_val_predict

from model import LesionNet, eval_tf

EXPECTED = {"benign": 165, "malignant": 158}
IMAGE_EXT = {".jpg", ".jpeg", ".png"}


def label_of(name):
    path = PurePosixPath(name.replace("\\", "/").lower())
    folders = "/".join(path.parts[:-1])
    if path.suffix not in IMAGE_EXT or "augmented" in folders:
        return None
    if "malignant" in folders:
        return "malignant"
    return "benign" if "benign" in folders else None


def canonical(img, size=320):
    """Centre square, same size and JPEG quality for every photo.

    Raw resolution, shape and compression can differ by class, so they are
    removed as far as possible before the model sees anything.
    """
    img = ImageOps.exif_transpose(img).convert("RGB")
    img = ImageOps.fit(img, (size, size), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=85)
    return buf.getvalue()


def group_similar(photos, threshold=0.86):
    """Put photos that look like the same mouth in one group.

    Compares ImageNet features of each photo and its mirror image. Pixel hashes
    missed repeat photos taken from a slightly different angle. The threshold
    was chosen by eye and errs towards grouping too much, which is safe.
    """
    net = LesionNet().eval()
    x = torch.stack([torch.from_numpy(p.copy()).permute(2, 0, 1) for p in photos])
    with torch.no_grad():
        def embed(batch):
            return F.normalize(net.maps(eval_tf(batch)).mean((2, 3)), dim=1)
        plain = torch.cat([embed(b) for b in x.split(32)])
        flipped = torch.cat([embed(b.flip(3)) for b in x.split(32)])
    sim = torch.maximum(plain @ plain.T, plain @ flipped.T)
    linked = (torch.maximum(sim, sim.T) > threshold).numpy()
    return connected_components(linked, directed=False)[1].tolist()


def shortcut_auc(x, y, groups):
    """How well do non-medical features alone predict the label? 0.5 = no clue."""
    clf = RandomForestClassifier(300, min_samples_leaf=5, random_state=0)
    cv = StratifiedGroupKFold(5, shuffle=True, random_state=0)
    p = cross_val_predict(clf, x, y, groups=groups, cv=cv, method="predict_proba")[:, 1]
    return round(float(roc_auc_score(y, p)), 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("zip")
    ap.add_argument("out")
    a = ap.parse_args()
    out = Path(a.out)
    (out / "images").mkdir(parents=True, exist_ok=True)

    rows, photos, thumbs, raw_feats, canon_feats = [], [], [], [], []
    with zipfile.ZipFile(a.zip) as z:
        for info in sorted(z.infolist(), key=lambda i: i.filename):
            label = label_of(info.filename)
            if label is None:
                continue
            img = Image.open(io.BytesIO(z.read(info)))
            w, h = img.size
            data = canonical(img)
            small = Image.open(io.BytesIO(data))
            # Names are generated here, never taken from the zip.
            name = f"{label}_{len(rows):04d}.jpg"
            (out / "images" / name).write_bytes(data)
            px = np.asarray(small, dtype=np.float32)
            grey = px.mean(2)
            sharp = float(np.abs(np.diff(grey, axis=0)).mean() + np.abs(np.diff(grey, axis=1)).mean())
            rows.append({"file": name, "label": int(label == "malignant"), "source": info.filename})
            raw_feats.append([w, h, w / h, info.file_size, info.file_size / (w * h)])
            canon_feats.append([sharp, len(data), grey.mean(), grey.std()])
            photos.append(px.astype(np.uint8))
            thumbs.append(np.asarray(small.resize((8, 8), Image.Resampling.BOX), dtype=np.float32).ravel())

    counts = {k: sum(r["label"] == (k == "malignant") for r in rows) for k in EXPECTED}
    if 0 in counts.values():
        raise SystemExit(f"Need both classes, found {counts}. Is this the right zip?")
    groups = group_similar(photos)
    for r, g in zip(rows, groups):
        r["group"] = g
    y = np.array([r["label"] for r in rows])
    mixed = sum(len({y[i] for i in range(len(y)) if groups[i] == g}) > 1 for g in set(groups))

    with open(out / "manifest.csv", "w", newline="", encoding="utf8") as f:
        w = csv.DictWriter(f, fieldnames=["file", "label", "group", "source"])
        w.writeheader()
        w.writerows(rows)
    audit = {
        "counts": counts,
        "matches_published_counts": counts == EXPECTED,
        "unique_groups": len(set(groups)),
        "largest_group": max(groups.count(g) for g in set(groups)),
        "duplicate_groups_with_both_labels": mixed,
        "shortcut_auc_raw_file_properties": shortcut_auc(np.array(raw_feats), y, groups),
        "shortcut_auc_after_canonicalising": shortcut_auc(np.array(canon_feats), y, groups),
        "shortcut_auc_8x8_thumbnail": shortcut_auc(np.array(thumbs), y, groups),
    }
    (out / "audit.json").write_text(json.dumps(audit, indent=2))
    print(json.dumps(audit, indent=2))


if __name__ == "__main__":
    main()
