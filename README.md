# Mukh Drishti

**Spot a risky mouth sore early. Then make sure the patient gets to a doctor.**

Mukh Drishti is a phone app for ASHA workers, the health workers who visit families at home. It checks a photo of the mouth for signs of cancer, even without internet. A patient at risk stays on the worker's list until a doctor has seen them.

| 1. Who needs help | 2. Photo result | 3. One patient |
|---|---|---|
| <img src="docs/screens/1-list.webp" width="250" alt="List of patients, with those late to see a doctor at the top"> | <img src="docs/screens/2-result.webp" width="250" alt="High risk result with three things to do now"> | <img src="docs/screens/3-patient.webp" width="250" alt="A patient's steps: screened, go to a doctor, seen by a doctor"> |

*All patients shown are made up. The photos are from a public dataset.*

## How it works

1. **Take a photo.** The health worker asks permission and photographs the patient's mouth.
2. **The phone checks it.** The app shows a result in seconds.
3. **Send risky patients to a doctor.** They are asked to go within 7 days.
4. **Follow up until they go.** If a patient is late, the app shows why, and a supervisor can plan help such as transport.

| Result | What the health worker does |
|---|---|
| High risk | Asks the patient to see a doctor within 7 days |
| Medium risk | Takes a new photo in 14 days |
| Low risk | Checks again at the next routine visit |
| Photo unclear | Asks the patient to see a doctor within 7 days |

The supervisor sees every late patient and what is stopping them:

<img src="docs/screens/4-supervisor.webp" alt="Supervisor page showing three patients who are late to see a doctor, and the reasons">

## How good is the photo check?

We tested it on 323 public photos. Each photo was checked by a version of the model that had not seen it.

- It caught **140 of 158** cancer photos and missed 18.
- It cleared **126 of 165** non-cancer photos and raised 39 false alarms.

**This is a hackathon prototype. It is not a medical device and must not be used on real patients.** It does not give a diagnosis, and a low-risk result does not mean a mouth is healthy.

## Try it

You need Python 3.10 or newer. From this folder:

    pip install -r app/requirements.txt
    python -m uvicorn server:app --app-dir app --port 8000

| Page | Address |
|---|---|
| Health worker's app | http://localhost:8000 (use a phone-sized window) |
| Supervisor's page | http://localhost:8000/supervisor.html |
| How it works | http://localhost:8000/about.html |

The access code is `demo`. Set the `ACCESS_CODE` environment variable to change it. On a phone, the live camera and offline use need an https address.

Data goes to a local SQLite file. Set `DATABASE_URL` to use PostgreSQL. To add made-up patients (needs the prepared dataset, see `ml/README.md`):

    python app/demo_cases.py ml/data http://127.0.0.1:8000 demo

## Known limits

- The dataset has no patient IDs and no separate healthy group. Our testing groups photos that look alike, which may not catch every patient who appears twice.
- The app checks light and blur only. It will still score a photo that is not of a mouth.
- The 7 and 14 day limits, and the advice text, have not been checked by a doctor.
- Everyone shares one access code. There are no separate logins yet.
- Speed has been measured on a laptop only, not on a low-cost phone.

## Technical details

The phone side is a plain web app that saves cases in the browser and runs the model with ONNX Runtime Web. The server is FastAPI. In the code, the results are called red, amber, green and unclear.

<details>
<summary>Model, test results and checks</summary>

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

</details>

## Tests

    pip install pytest httpx
    python -m pytest app/tests
    node --test app/tests/cases.test.mjs

## Credits

Photos: Oral Images Dataset, Chandrashekar H S and others, Mendeley Data, doi 10.17632/mhjyrn35p4.2, CC BY 4.0.
