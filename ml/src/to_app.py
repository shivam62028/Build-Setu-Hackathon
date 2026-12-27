"""Package the trained model for the web app.

    python src/to_app.py data/ runs/baseline ../app/web/model

Adds a second output, "area": a 7x7 map of where the score came from. The network
ends in average pooling and one linear layer, so this map is exact and needs no
gradients, which means the phone can compute it.
"""
import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from torch import nn

from model import LesionNet, eval_tf, load


class AppNet(nn.Module):
    def __init__(self, net):
        super().__init__()
        self.net = net

    def forward(self, image):
        maps = self.net.maps(image)
        weight = self.net.head[1].weight.view(1, -1, 1, 1)
        return self.net.classify(maps), (maps * weight).sum(1)


def light_and_sharpness(batch):
    """Same sums as photoProblem() in app/web/cases.js."""
    g = (batch * 255 * torch.tensor([0.299, 0.587, 0.114]).view(1, 3, 1, 1)).sum(1)
    lap = g[:, 1:-1, :-2] + g[:, 1:-1, 2:] + g[:, :-2, 1:-1] + g[:, 2:, 1:-1] - 4 * g[:, 1:-1, 1:-1]
    return g.mean((1, 2)).numpy(), lap.var((1, 2), unbiased=False).numpy()


def main():
    ap = argparse.ArgumentParser()
    for name in ("data", "run", "out"):
        ap.add_argument(name, type=Path)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    x = eval_tf(load(a.data)[0])
    net = LesionNet(pretrained=False)
    net.load_state_dict(torch.load(a.run / "model.pt", map_location="cpu", weights_only=True))
    net = AppNet(net.eval()).eval()

    tmp = a.out / "new.onnx"
    torch.onnx.export(net, (x[:1],), str(tmp), input_names=["image"], output_names=["logit", "area"],
                      dynamo=True, external_data=False)
    sess = ort.InferenceSession(str(tmp), providers=["CPUExecutionProvider"])
    with torch.no_grad():
        for im in x[::40]:
            for got, want in zip(sess.run(None, {"image": im[None].numpy()}), net(im[None])):
                if np.abs(got - want.numpy()).max() > 1e-2:
                    raise SystemExit("ONNX output differs from PyTorch")
    name = f"mukh-{hashlib.sha256(tmp.read_bytes()).hexdigest()[:10]}.onnx"
    for old in a.out.glob("mukh-*.onnx"):
        old.unlink()
    tmp.replace(a.out / name)

    # Limits come from the cross-validated scores, never from photos the scoring model had seen.
    metrics = json.loads((a.run / "metrics.json").read_text())
    with open(a.run / "predictions.csv", encoding="utf8") as f:
        rows = list(csv.DictReader(f))
    p = np.array([float(r["probability"]) for r in rows])
    y = np.array([int(r["label"]) for r in rows])
    amber = metrics["app_threshold"]
    red = max(amber, float(np.quantile(p[y == 0], 0.9)))  # about 1 in 10 benign photos turns red
    light, sharp = light_and_sharpness(x)
    config = {
        "file": name, "amber_from": round(amber, 4), "red_from": round(red, 4),
        # Loose limits: reject only photos worse than almost all of the dataset.
        "photo_limits": {"min_brightness": round(float(np.quantile(light, 0.01)) * 0.8, 1),
                         "max_brightness": round(min(250, float(np.quantile(light, 0.99)) * 1.15), 1),
                         "min_sharpness": round(float(np.quantile(sharp, 0.01)) * 0.8, 1)},
    }
    (a.out / "config.json").write_text(json.dumps(config, indent=2))
    print(json.dumps(config, indent=2))
    for label, c in (("benign", 0), ("malignant", 1)):
        q = p[y == c]
        print(f"{label}: green {(q < amber).sum()}, amber {((q >= amber) & (q < red)).sum()}, red {(q >= red).sum()}")


if __name__ == "__main__":
    main()
