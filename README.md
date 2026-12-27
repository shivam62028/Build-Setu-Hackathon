# Mukh Drishti

A phone web app that helps health workers screen mouths for signs of oral cancer, and keeps each referred patient on a list until a doctor has seen them.

**This is a hackathon prototype. It is not a medical device and must not be used on real patients.** It gives a risk colour, never a diagnosis. A green result does not mean a mouth is healthy.

## Run it

Python 3.10 or newer. From this folder:

    pip install -r app/requirements.txt
    python -m uvicorn server:app --app-dir app --port 8000

- Health worker page: http://localhost:8000 (use a phone-sized window)
- Supervisor page: http://localhost:8000/supervisor.html
- Access code: `demo`. Set the `ACCESS_CODE` environment variable to change it.
- Data goes to a local SQLite file. Set `DATABASE_URL` to use PostgreSQL.

To add made-up patients (needs the prepared dataset, see `ml/README.md`):

    python app/demo_cases.py ml/data http://127.0.0.1:8000 demo

On a phone, the live camera and offline use need an https address.

## Model result

The app uses a DINOv2-small network with only its last layer trained, stored in a 26 MB file. The data is 323 photos (165 benign, 158 malignant) from the public Oral Images Dataset. We used five-fold cross-validation with similar photos kept together, and scored photos with the same compressed network that the app runs.

| Measure | First model (MobileNetV3) | Current model (DINOv2) | 95% range, current |
|---|---|---|---|
| AUC | 0.846 | 0.891 | 0.850 to 0.926 |
| Sensitivity (malignant photos flagged) | 81.6% (129 of 158) | 88.6% (140 of 158) | 83.3% to 93.5% |
| Specificity (benign photos cleared) | 66.1% (109 of 165) | 76.4% (126 of 165) | 68.7% to 83.1% |

- Two other random splits of the current model gave AUC 0.898 and 0.901, sensitivity 89.9% and 91.1%, specificity 76.4% and 73.9%.
- On the same folds the current model gains 0.045 in AUC over the first (95% range 0.015 to 0.075).
- We compared four pretrained networks (six versions) and more than one way to compress the winner on these same photos, so the numbers may be slightly hopeful. Only new photos can settle that.
- With shuffled labels the method scores 0.48 and 0.38, no better than guessing, so we see no sign of answers leaking into the test.
- The usual 8-bit compression gave different scores on a laptop processor and in the browser. We store weights in 8 bits but calculate in full precision, which gives the same scores in both.

Our goal is 90% sensitivity. The main test is just below it: 18 of 158 malignant photos were missed.

The colour limits in the app were set afterwards on these same cross-validated scores, so that 90% of malignant photos fall in amber or red. That makes the app's own split look better than it would on new photos, so do not quote it as a result.

Checks for false clues, as AUC (0.5 is a coin toss): original file size and shape 0.80, the same after our clean-up 0.52, and an 8 by 8 pixel thumbnail 0.70.

## Known limits

- The dataset has no patient IDs and no separate healthy group. Our testing groups photos that look alike, which may not catch every patient who appears twice.
- The app checks light and blur only. It will still score a photo that is not of a mouth.
- The 7 and 14 day limits, and the advice text, have not been checked by a doctor.
- Everyone shares one access code. There are no separate logins yet.
- Speed has been measured on a laptop only, not on a low-cost phone.

## Tests

    pip install pytest httpx
    python -m pytest app/tests
    node --test app/tests/cases.test.mjs

## Credits

Photos: Oral Images Dataset, Chandrashekar H S and others, Mendeley Data, doi 10.17632/mhjyrn35p4.2, CC BY 4.0.
