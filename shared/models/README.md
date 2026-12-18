# MediaPipe models (`mediapipe/`, not in the repo)

The hand and face landmarker models that camera hands-free uses in cook mode. They aren't committed: on the first dev start or build, `web/apps/web/mediapipe-plugin.ts` downloads each one listed in [`mediapipe.sha256`](mediapipe.sha256) from the Google URLs below into `shared/models/mediapipe/` (gitignored), keeps it only if its SHA-256 matches, and self-hosts it under `mediapipe/<version>/`. Android doesn't package them: `data/HandsFreeModels.kt` downloads the one needed the first time Face or Hand is chosen, from the user's Panko server (that same `mediapipe/<version>/` path; the version is read from `web/apps/web/package.json` at build time) or else from the same Google URLs, and keeps it only if the SHA-256 matches (update the hashes in both places when a model changes). iOS uses Apple's Vision and ARKit instead.

| File | Source (float16, version 1) | SHA-256 |
|---|---|---|
| `hand_landmarker.task` | https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| `face_landmarker.task` | https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task | `64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff` |

Both models are Apache 2.0, published by Google for MediaPipe Tasks. The face model is used only for its blendshapes: `eyeBlinkLeft`, `eyeBlinkRight` and `jawOpen`.

## OCR language data (`ocr/`, not in the repo)

tesseract.js language data for on-device photo OCR on the web: one file per UI language (`cat`, `deu`, `eng`, `eus`, `fra`, `glg`, `ita`, `nld`, `por`, `spa`). The files aren't committed: on the first dev start or build, `web/apps/web/ocr-plugin.ts` downloads each one listed in [`ocr.sha256`](ocr.sha256) from `https://cdn.jsdelivr.net/npm/@tesseract.js-data/<code>/4.0.0_best_int/<code>.traineddata.gz` (Apache 2.0, integer LSTM models from tesseract-ocr/tessdata_best, as tesseract.js 5 uses by default) into `shared/models/ocr/` (gitignored), keeps it only if its SHA-256 matches, and self-hosts it under `tesseract/<version>/lang/`. The page loads only the app's language + English. Offline, missing languages are left out of the build.
