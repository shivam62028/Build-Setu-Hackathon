"""Export to ONNX (checked against PyTorch) and draw Grad-CAM heatmaps.

    python src/export.py data/ runs/baseline
"""
import argparse
from pathlib import Path

import matplotlib
import numpy as np
import onnxruntime as ort
import torch
import torch.nn.functional as F

from model import LesionNet, SIZE, eval_tf, load

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402


def gradcam(net, x):
    maps = net.maps(x)
    maps.retain_grad()
    logit = net.classify(maps)
    logit.sum().backward()
    cam = F.relu((maps.grad.mean((2, 3), keepdim=True) * maps).sum(1, keepdim=True))
    cam = F.interpolate(cam, size=(SIZE, SIZE), mode="bilinear")[:, 0]
    return (cam / cam.amax((1, 2), keepdim=True).clamp(min=1e-8)).detach(), logit.sigmoid().detach()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("run")
    a = ap.parse_args()
    run = Path(a.run)
    x, y, _, _ = load(a.data)
    net = LesionNet(pretrained=False)
    net.load_state_dict(torch.load(run / "model.pt", map_location="cpu", weights_only=True))
    net.eval()

    pick = np.concatenate([np.flatnonzero(y == c)[:4] for c in (0, 1)])
    xb = eval_tf(x[pick])
    path = run / "mukh_drishti.onnx"
    torch.onnx.export(net, (xb[:1],), str(path), input_names=["image"], output_names=["logit"],
                      dynamo=True, external_data=False)
    sess = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    got = np.concatenate([sess.run(None, {"image": im[None].numpy()})[0] for im in xb])
    with torch.no_grad():
        diff = float(np.abs(got - net(xb).numpy()).max())
    if diff > 1e-2:
        raise SystemExit(f"ONNX output differs from PyTorch by {diff}")
    print(f"ONNX {path.stat().st_size / 1e6:.1f} MB, max logit difference {diff:.2g}")

    cams, probs = gradcam(net, xb)
    fig, axes = plt.subplots(2, 4, figsize=(12, 6.4))
    for ax, im, cam, p, i in zip(axes.flat, xb, cams, probs, pick):
        ax.imshow(im.permute(1, 2, 0))
        ax.imshow(cam, cmap="jet", alpha=0.4)
        ax.set_title(f"{'malignant' if y[i] else 'benign'}  score {p:.2f}", fontsize=10)
        ax.axis("off")
    fig.suptitle("Where the model looked (training photos, for inspection only)")
    fig.tight_layout()
    fig.savefig(run / "gradcam.png", dpi=110)


if __name__ == "__main__":
    main()
