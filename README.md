# CloakNote

**Private notes that get AI help without handing over what is private.**

[**▶ Live demo**](https://tnsqjahong.github.io/cloaknote/) · [**🎬 100-second demo video**](https://youtu.be/Xy-DcEm7ZDM) · [Apache-2.0](LICENSE) · Submission for **#BuildHybridAI 2026**, Web (Chrome) track

<table>
<tr>
<td width="50%"><img src="docs/screenshots/01-workspace-local-scan.png" alt="CloakNote workspace with the local secret scan finding four sensitive values"></td>
<td width="50%"><img src="docs/screenshots/02-masked-payload.png" alt="Masked payload dialog showing email, phone, IBAN and AWS key replaced by tokens"></td>
</tr>
<tr>
<td><b>Local secret scan — no network, no model.</b> Emails, phones, IBANs, API keys and more are found in the browser and shown as chips. Four routing policies sit beside the editor, each printing the SDK enum it maps to.</td>
<td><b>See exactly what a cloud request would carry.</b> The same note with <code>[EMAIL_1]</code>, <code>[PHONE_1]</code>, <code>[IBAN_1]</code> and <code>[AWS_KEY_1]</code> in place of the raw values — and in Sensitive mode the shield is off because nothing is sent.</td>
</tr>
<tr>
<td><img src="docs/screenshots/05-on-device-guard.png" alt="Sensitive mode refusing to run because the on-device model is unavailable"></td>
<td><img src="docs/screenshots/06-diagnostics-ledger.png" alt="Diagnostics panel and the local inference ledger listing every run"></td>
</tr>
<tr>
<td><b>The guard that makes the promise true.</b> In <code>ONLY_ON_DEVICE</code> the app refuses in 35 ms when Gemini Nano is missing instead of letting the SDK fall back to the cloud: <code>Failed</code>, <code>masked 0</code>, nothing uploaded.</td>
<td><b>Evidence you can inspect.</b> SDK version, App Check provider, <code>LanguageModel.availability()</code> and a one-click model download, plus a local ledger of every run and its real route.</td>
</tr>
</table>

More screens: [hybrid run answered by Gemini](docs/screenshots/03-hybrid-route-result.png) · [structured JSON insights](docs/screenshots/04-structured-insights.png)

CloakNote is a browser-only notes workspace built on **Firebase AI Logic hybrid inference**. Short work on sensitive text — summaries, sentiment, keywords, action items — runs on the device with **Gemini Nano** (Chrome's built-in model). Long analysis runs in the cloud with **Gemini**, and when the on-device model is missing the same request falls back to the cloud instead of failing. Every response says which route actually ran, and the app keeps a local ledger of it.

- No build step, no npm install, no bundler: static ES modules served from any HTTP server.
- Firebase JS SDK **v13.4.0** loaded as ESM from `gstatic`, pinned in `firebase-service.js`.
- Apache-2.0.

### Try it in a minute

1. Open the [live demo](https://tnsqjahong.github.io/cloaknote/) in desktop Chrome. With no credentials configured it runs a clearly labelled **local preview heuristic** so the interface can be explored — it never claims to be a model.
2. For real inference, open **Settings**, paste your own Firebase project's config + App Check key (or a localhost debug token) and press **Save & reconnect**. [Wiring your own Firebase project](#wiring-your-own-firebase-project) has the three-minute version.
3. Press **Summarise** and read the badge: `On-device · Gemini Nano` or `Cloud · Gemini` is what actually answered. Then switch to **Sensitive** and run again — on a machine without Nano the request is refused instead of uploaded.

Watching rather than running? The [demo video](https://youtu.be/Xy-DcEm7ZDM) shows all of it in 100 seconds, and every screenshot above is a real run.

---

## Why this exists

People paste the most confidential text they have into AI tools: performance reviews, medical letters, term sheets, customer contracts. Most "AI notes" apps then ship the whole document to a server for a three-bullet summary that a phone-sized model could have written offline.

Hybrid inference fixes the economics but not the promise. A fallback that quietly uploads the document breaks exactly the case the user cared about. CloakNote treats routing as a **visible, verifiable decision**:

| Concern | What CloakNote does |
| --- | --- |
| Sensitive notes | **Sensitive mode** (`ONLY_ON_DEVICE`) never calls the cloud; if Nano is unavailable it refuses and says why |
| Everyday notes | **Smart hybrid** (`PREFER_ON_DEVICE`) tries Nano first, falls back to cloud when needed |
| Long documents | **Deep analysis** (`ONLY_IN_CLOUD`) gives the cloud model the long context it needs |
| Offline / quota | **Cloud first** (`PREFER_IN_CLOUD`) runs in the cloud and drops to Nano when the network or quota fails |
| The uncertainty in between | A regex **redaction shield** masks emails, phones, national IDs, cards, IBANs, API keys and JWTs *before* any request that could reach the cloud |
| Trust | The badge shows `response.inferenceSource`, not the requested mode, and a local ledger records every run |

## How it works

```
             ┌─────────────────────────── browser ───────────────────────────┐
 note text → │ 1. local regex scan  → findings + privacy score               │
 (localStorage)│ 2. redaction shield → [EMAIL_1] tokens (cloud-bound only)   │
             │ 3. prompt build (tasks.js)                                    │
             │ 4. getGenerativeModel(ai, { mode, inCloudParams,               │
             │                           onDeviceParams })                   │
             │        │                                                      │
             │        ├── on-device ── Gemini Nano via Chrome Prompt API ────┼── nothing leaves
             │        └── cloud ────── Gemini via Firebase AI Logic ─────────┼── App Check attested
             │ 5. response.inferenceSource → badge + ledger                  │
             └───────────────────────────────────────────────────────────────┘
```

The Firebase SDK decides the route at request time (it checks `LanguageModel.availability()`, downloads the model if needed, and falls back per mode). CloakNote never guesses the route — it reads `inferenceSource` from the response and displays it. When a model version does not report it, the badge says "route not reported" rather than pretending.

### Pipeline detail

1. **Scan** (`scanPII` in `app.js`) — a pure local pass over the note, no network, no model. JWT, AWS keys, generic API keys, emails, Korean RRN, US SSN, IBAN, card numbers, international and Korean phone numbers. Findings are de-duplicated by span and shown as chips.
2. **Shield** (`shieldText`) — replaces each span with a stable token (`[EMAIL_1]`). The prompt tells the model to keep tokens verbatim. The "View masked payload" dialog shows exactly what a cloud-bound request would contain. In Sensitive mode the shield is off and the raw text stays local by design.
3. **Route** (`firebase-service.js → run()`) — builds a `GenerativeModel` with the selected `InferenceMode` and calls `generateContent()` (or `generateContentStream()` for the deep brief).
4. **Verify** — `response.inferenceSource` (`on_device` / `in_cloud`) drives the badge; latency, model, characters sent and masked spans go into the local ledger.

### Preflight guard (a deliberate deviation)

The SDK's hybrid dispatcher routes to the cloud when no on-device adapter exists for the page — for example when `LanguageModel` is undefined because Chrome's prompt flag is off. That is reasonable for `PREFER_*` modes and unacceptable for a mode that promises "never leaves the machine". `run()` therefore probes `LanguageModel` with the same options the tasks use, before `buildModel()` is ever called, and throws `device-unavailable` instead of uploading. The guard makes the privacy claim true rather than aspirational.

```js
// firebase-service.js — run(), condensed: nothing is built or sent until this passes
if (mode === "ONLY_ON_DEVICE") {
  const probe = await probeDeviceModel();
  if (probe.api === "absent" || probe.availability === "unavailable") {
    throw new ServiceError("device-unavailable",
      "Sensitive mode refused rather than uploading.");
  }
}
const model = buildModel(task, mode); // ← getGenerativeModel() happens here
```

The result is visible above: a `Failed` card, `masked 0`, `latency 35 ms`, and a ledger row marked `error` — no request, no upload, no silent fallback.

## Firebase AI Logic usage in code

All of it lives in [`firebase-service.js`](firebase-service.js); the app has no other AI path.

```js
import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode }
  from "https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js";

const app = initializeApp(firebaseConfig, appName);

// App Check is enforced for AI Logic; this is what proves the client is the app.
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(siteKey), // or the debug provider
  isTokenAutoRefreshEnabled: true,
});

const ai = getAI(app, { backend: new GoogleAIBackend() });

// One model per (task, mode). A hybrid model takes exactly these keys.
const model = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    model: "gemini-3.5-flash-lite",              // default cloud model
    generationConfig: { maxOutputTokens: 512 },
  },
  onDeviceParams: {
    createOptions: {
      expectedInputs: [{ type: "text" }],
      expectedOutputs: [{ type: "text" }],
      initialPrompts: [{ role: "system", content: [{ type: "text", value: SYSTEM_PROMPT }] }],
    },
  },
});

const { response } = await model.generateContent(prompt);
console.log(response.text(), response.inferenceSource); // "in_cloud" or "on_device"
```

Structured output uses one plain JSON Schema for both routes — `generationConfig.responseJsonSchema` for the cloud and `promptOptions.responseConstraint` for the device — so the insights card renders identically whichever model answered.

Notes on the API shape, checked against the v13.4.0 reference while building:

- `inCloudParams` must name a model when present; the SDK only supplies its default when the whole object is omitted.
- `temperature`, `topK`, `topP`, `frequencyPenalty` and `presencePenalty` are obsolete on Gemini 3.x+ and fail the request, so none are set.
- `initializeDeviceModel()` is called from a click (Prepare on-device model) or by Sensitive mode, never at page load.

## Running it

```bash
cd buildhybridai-app
python3 -m http.server 8080
# open http://localhost:8080
```

Any static server works (VS Code Live Server, `npx serve`). ES modules need HTTP — opening `index.html` as a `file://` URL will not load the SDK.

### GitHub Pages

Push the folder to a public repository and enable **Settings → Pages → Deploy from a branch → `main` / `root`**. The app is already relative-path clean and ships a `.nojekyll`. Then add your Pages domain (e.g. `yourname.github.io`) to the reCAPTCHA key's allowed domains.

## Wiring your own Firebase project

Nothing is committed and nothing is hardcoded. Configuration lives in this browser's `localStorage` and is entered in the in-app **Settings** dialog; `config.example.js` documents the fields but is never loaded.

1. **Create a project** at [console.firebase.google.com](https://console.firebase.google.com). Analytics is not needed.
2. **Enable AI Logic** — *AI Services → AI Logic → Get started*. Choose **Gemini Developer API** (free tier, no billing) and finish the guided setup. This also enables the required APIs and turns on App Check for AI Logic.
3. **Register a Web app** (Project settings → Your apps) and copy the config values.
4. **App Check** — one of:
   - **Deployed app:** create a *score-based* reCAPTCHA Enterprise key in Google Cloud (Fraud Defense) for your domain, then register the web app with that provider under *Security → App Check → Apps*. Paste the site key into Settings.
   - **localhost:** open DevTools once with a debug token; the console prints `Firebase App Check debug token: …`. Paste that token into Settings, then register it in *App Check → Apps → Manage debug tokens*. Debug tokens are secrets: keep them local and delete them when you are done.
5. Open Settings in the app, paste the values, **Save & reconnect**. The header pills turn green when Firebase, App Check and the device model report in.

### Chrome's built-in model

On-device inference needs **desktop Chrome 139+** with `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input` set to *Enabled*, about **22 GB free disk** for the download, and a supported OS (Windows 10/11, macOS 13+, Linux, or a Chromebook Plus). Android and iOS Chrome are not supported. The Diagnostics panel reports `LanguageModel.availability()` and can start the download.

Without it, everything still works: `PREFER_*` modes use the cloud, and Sensitive mode refuses with an explanation instead of sending the note anywhere.

## What the interface shows

- **Routing policy** — four mode cards, each printing the SDK enum it maps to.
- **Redaction shield** — on by default for any cloud-capable mode; the payload dialog proves what leaves.
- **Run** — Summarise, Extract insights (structured JSON), Deep brief (streamed).
- **Result** — route badge from `inferenceSource`, model, latency, characters sent, masked spans, token count.
- **Diagnostics** — SDK version, project, App Check provider, cloud model, Chrome version, `LanguageModel` availability, one-click model preparation and an App Check token test.
- **Inference ledger** — a local, clearable record of every run (time, task, mode, where it ran, model, latency, characters, masked spans) with an on-device share.
- **Preview mode** — with no Firebase config the app runs a clearly labelled local heuristic (extractive summary, keyword/sentiment scan) so the interface can be explored. It never claims to be a model and is a separate code path from `fb.run()`.

## Project layout

```
index.html              markup and dialogs
styles.css              hand-written CSS, no framework, no external fonts
app.js                  UI, local scan, shield, ledger, preview heuristics
firebase-service.js     SDK import, App Check, model construction, run(), diagnostics
tasks.js                prompts, cloud generation config, on-device config, JSON schema
config.example.js       documented template (not loaded at runtime)
docs/screenshots/       real runs used above and in the demo video
LICENSE                 Apache-2.0
DEVPOST_SUBMISSION.md   submission copy
```

Privacy posture: notes never leave the browser except inside a prompt you explicitly ran. There is no analytics, no cookie, no third-party script other than the Firebase SDK and the reCAPTCHA script App Check loads. The screenshots are real runs against a throwaway Firebase project; no credentials, config values or App Check tokens are stored in this repository.

## Verified

- `node --check` clean on every module; no console errors in a jsdom smoke run.
- 85 automated checks across seven scenarios (preview, cloud, on-device, refusal, streaming, error, note management) using a stubbed SDK: badge, ledger, shield, mode mapping, settings validation, error handling.
- The same `firebase-service.js` exercised against the **real v13.4.0 bundles** for all 12 task × mode combinations: every model configuration is accepted by `getGenerativeModel()` and reaches the transport layer; Sensitive mode refuses before the request when no on-device API exists.
- Live runs captured in `docs/screenshots/`: cloud Summarise and structured JSON (Gemini via AI Logic, App Check attested), and the Sensitive-mode refusal (35 ms, zero upload).
- On-device inference itself needs desktop Chrome with Nano installed, which this build machine did not have; the Sensitive-mode refusal above is exactly what such a machine shows.

## License

Apache License 2.0 — see [LICENSE](LICENSE).
