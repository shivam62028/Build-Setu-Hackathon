"""Model and data helpers shared by training and export."""
import csv
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn
from torchvision.models import MobileNet_V3_Large_Weights, mobilenet_v3_large
from torchvision.transforms import v2

SIZE = 224


class LesionNet(nn.Module):
    """RGB in [0, 1] -> one logit. Normalisation is inside, so the app can't get it wrong."""

    def __init__(self, pretrained=True):
        super().__init__()
        net = mobilenet_v3_large(weights=MobileNet_V3_Large_Weights.IMAGENET1K_V2 if pretrained else None)
        self.features = net.features
        self.head = nn.Sequential(nn.Dropout(0.4), nn.Linear(960, 1))
        self.register_buffer("mean", torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1))
        self.register_buffer("std", torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1))

    def maps(self, x):
        return self.features((x - self.mean) / self.std)

    def classify(self, maps):
        return self.head(maps.mean((2, 3))).squeeze(1)

    def forward(self, x):
        return self.classify(self.maps(x))


def load(data):
    data = Path(data)
    with open(data / "manifest.csv", encoding="utf8") as f:
        rows = list(csv.DictReader(f))
    x = np.stack([np.asarray(Image.open(data / "images" / r["file"]).convert("RGB")) for r in rows])
    return (
        torch.from_numpy(x).permute(0, 3, 1, 2),
        np.array([int(r["label"]) for r in rows]),
        np.array([int(r["group"]) for r in rows]),
        rows,
    )


to_float = v2.ToDtype(torch.float32, scale=True)
eval_tf = v2.Compose([v2.Resize((SIZE, SIZE), antialias=True), to_float])
# Blur and JPEG noise stop the network leaning on image quality.
train_tf = v2.Compose([
    v2.RandomResizedCrop(SIZE, scale=(0.6, 1.0), ratio=(0.85, 1.18), antialias=True),
    v2.RandomHorizontalFlip(),
    v2.RandomVerticalFlip(0.2),
    v2.RandomRotation(20),
    v2.ColorJitter(0.25, 0.25, 0.15, 0.03),
    v2.RandomApply([v2.GaussianBlur(7, (0.3, 2.5))], 0.5),
    v2.RandomApply([v2.JPEG((30, 90))], 0.5),
    to_float,
])
