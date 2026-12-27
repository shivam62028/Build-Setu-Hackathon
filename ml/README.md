# Mukh Drishti: model

Triage aid prototype. Not a diagnosis and not a medical device.

1. Open https://data.mendeley.com/datasets/mhjyrn35p4/2 and click **Download All**.
2. Make a virtual environment at a SHORT path (Windows path limits break deep ones), e.g.
   `python -m venv %USERPROFILE%\.venvs\mukh`, activate it, install PyTorch from https://pytorch.org, then
   `pip install scikit-learn pillow matplotlib onnx onnxruntime onnxscript`
3. `python src/prepare.py <the zip> data/`
4. `python src/train.py data/ runs/baseline`
5. `python src/export.py data/ runs/baseline`
6. `pip install timm joblib`, then `python src/train_dino.py data/ runs/dino ../app/web/model`
   (trains the better second model and puts it in the web app). To use the first model instead, run
   `python src/to_app.py data/ runs/baseline ../app/web/model`.
7. After changing the model, raise the cache number in `app/web/sw.js`.

Quote the cross-validated numbers in `runs/dino/metrics.json` with their 95% intervals,
and compare them with the `shortcut_auc` values in `data/audit.json`. If file properties alone
predict the label nearly as well as the model does, the model may not be learning lesions.

The dataset gives no patient IDs, so photos of one patient may appear in both train and test.
Only near-duplicate photos are kept together.

Data: Chandrashekar H S, Geetha Kiran A, Murali S, Dinesh M S, Nanditha B R (2021),
Oral Images Dataset, Mendeley Data V2, doi:10.17632/mhjyrn35p4.2, CC BY 4.0.
