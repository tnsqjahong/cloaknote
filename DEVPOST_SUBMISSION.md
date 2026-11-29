# Devpost submission copy — #BuildHybridAI 2026

Everything below is written to be pasted into the Devpost form. Replace the two `REPLACE_ME` links before submitting.

---

## Project name

**CloakNote — private notes with on-device and cloud AI**

## Elevator pitch (≤ 200 chars)

Confidential notes get summarised by Gemini Nano on the device, long analysis goes to the cloud, and every answer shows which one actually ran. Nothing private leaves without a clear, visible reason.

## Platform

Web (Chrome)

## Links to fill in

- Code repository: `https://github.com/tnsqjahong/cloaknote` (public, Apache-2.0 `LICENSE` at the repository root)
- Hosted app: `https://tnsqjahong.github.io/cloaknote/` (GitHub Pages URL — strongly encouraged by the rules)
- Demo video: `REPLACE_ME` (YouTube, public, ≤ 3 minutes, English or English subtitles)

---

## About the project

### Inspiration

The most useful thing you can do with an AI notes app is summarise what you just wrote. The most dangerous thing you can do with one is send it somewhere you did not intend.

Performance reviews, medical letters, signed term sheets, customer contracts — the notes people actually want help with are the ones they would not paste into a website. Meanwhile a phone-sized model in the browser can already produce that three-bullet summary offline, for free, without a network request. The hard part is not the model. It is the routing decision, and whether the user can trust it.

That is what CloakNote is built around: hybrid inference as a promise, not just a cost optimisation.

### What it does

CloakNote is a local-first notes workspace with three AI actions and four explicit routing policies.

- **Summarise** — three to five faithful bullets. On-device friendly.
- **Extract insights** — a JSON object with headline, sentiment, keywords, action items, people, risks and a next step. Structured output is enforced on both routes.
- **Deep brief** — a streamed operating brief (executive summary, decisions, action plan, risks, next moves) for long documents, where the cloud model earns its keep.

Each run chooses a policy:

| Policy | SDK mode | Promise |
| --- | --- | --- |
| Sensitive | `ONLY_ON_DEVICE` | Never touches the network; refuses if Nano is missing |
| Smart hybrid | `PREFER_ON_DEVICE` | Nano first, cloud fallback |
| Deep analysis | `ONLY_IN_CLOUD` | Cloud context and long output |
| Cloud first | `PREFER_IN_CLOUD` | Cloud model, Nano when the network or quota fails |

Supporting that promise:

- **A local secret scan** finds emails, phone numbers, Korean RRNs, US SSNs, card numbers, IBANs, API keys and JWTs in the note. Pure regex, no network, no model.
- **A redaction shield** replaces those spans with stable tokens (`[EMAIL_1]`) before any request that could reach the cloud, and a payload dialog shows exactly what a cloud request would contain.
- **A route badge** reports `response.inferenceSource` — `on_device` or `in_cloud` — rather than the mode the user asked for. If a model version omits it, the badge says so.
- **An inference ledger** keeps a local, clearable record of every run: time, task, mode, where it ran, model, latency, characters sent, masked spans, plus an on-device share.
- **A diagnostics panel** shows SDK version, project, App Check provider, cloud model, Chrome version, `LanguageModel.availability()`, a button to prepare the on-device model with download progress, and an App Check token test.

### How we built it

No build step by design: `index.html`, three ES modules and one stylesheet, served from any static host. The Firebase JS SDK (v13.4.0) is imported directly as ESM from `gstatic`, so the repository is the running app and a judge can read the code that runs.

- `firebase-service.js` — the only module that touches Firebase. Initialises the app, App Check and `getAI()`, constructs models per task and mode, runs prompts, maps SDK errors to advice, and reports diagnostics.
- `tasks.js` — declarative task specs: prompt, cloud generation config, on-device create/prompt options and the shared JSON schema.
- `app.js` — editor, local scan, shield, ledger, preview heuristics, dialogs.
- `styles.css` — hand-written; no framework, no external fonts, no analytics.

Configuration is never hardcoded or committed. Firebase config, App Check site key or debug token, and an optional cloud model name are entered in an in-app Settings dialog and stored in the browser's `localStorage`; `config.example.js` documents the fields but is not loaded at runtime.

### How we used Firebase AI Logic

Every prompt goes through `getGenerativeModel(ai, { mode, inCloudParams, onDeviceParams })` and `generateContent()` / `generateContentStream()`; there is no mock on that path.

- `initializeApp()` and `getAI(app, { backend: new GoogleAIBackend() })` set up AI Logic.
- `initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(siteKey), isTokenAutoRefreshEnabled: true })` provides attestation, with the debug provider on localhost.
- `InferenceMode.PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, `ONLY_IN_CLOUD` and `PREFER_IN_CLOUD` map one-to-one to the four policy cards.
- `onDeviceParams.createOptions` carries `expectedInputs`, `expectedOutputs` and a system `initialPrompts` for Nano; `onDeviceParams.promptOptions.responseConstraint` enforces the JSON schema on-device.
- `inCloudParams.generationConfig` carries `maxOutputTokens`, and `responseMimeType` + `responseJsonSchema` for structured output in the cloud.
- `initializeDeviceModel(progressCallback)` downloads Nano on demand and streams progress into the UI.
- `response.inferenceSource` drives the badge and the ledger — the app trusts the SDK's report over its own intent.

### Challenges we ran into

**The fallback that must not happen.** Reading the v13 hybrid dispatcher showed that when no on-device adapter exists (for example `LanguageModel` is undefined because Chrome's prompt flag is off), the request is routed to the cloud even in `ONLY_ON_DEVICE`. For `PREFER_*` that is the right behaviour; for a mode that promises "never leaves the machine" it is a silent breach. We added a preflight probe that refuses before the request is built, and the error explains how to enable Nano or switch policy.

**Hybrid params are strict.** With `mode` set, the SDK ignores top-level model settings and warns about them: everything must live in `inCloudParams` / `onDeviceParams`. And `inCloudParams` must itself name a model — the SDK default only applies when the whole object is absent. Both cost us a debugging round against the real bundle, and both are now encoded in one place.

**Gemini 3.x retired the sampling knobs.** `temperature`, `topK`, `topP` and the penalties now fail requests. The task specs carry no sampling parameters at all, and structured output does the work temperature used to do.

**One schema, two decoders.** Cloud structured output and Nano's constrained decoding do not take the same option, so the same plain JSON Schema is passed twice — as `responseJsonSchema` in the cloud and as `responseConstraint` on-device — keeping the insights UI identical regardless of route.

**Proving it without editing files.** To keep credentials out of the repository, configuration had to be runtime-only, which meant the app needed a real Settings path rather than a config check at build time. The same constraint gave us the diagnostics panel: if you cannot see the wiring, you cannot trust the badge.

### Accomplishments we are proud of

- A privacy claim that holds under the SDK's actual fallback behaviour, enforced in code and visible in the UI.
- Route evidence instead of route intent: the badge and ledger come from `inferenceSource`, not from the selected mode.
- One schema that produces the same structured card from Nano and from Gemini.
- A complete app in four files with no build tooling, readable in one sitting.
- Verified without a browser farm: 85 automated UI checks in jsdom across seven scenarios, plus every task × mode configuration run against the real v13.4.0 bundles to confirm the SDK accepts the parameters and reaches the transport.

### What's next

- Fold the preflight into a shared helper so every `ONLY_ON_DEVICE` caller inherits the guarantee.
- Optional Firebase Auth so a team can share a workspace while notes stay end-to-end private.
- Local embeddings for search across notes, computed on-device.
- A one-click "why did this go to the cloud?" explanation that shows the availability value that caused it.
- Ship the same policy layer to Android (Gemini Nano 4) and iOS (Apple Foundation Models), where one hybrid SDK really pays off.

---

## Built with

`firebase` · `firebase-ai-logic` · `gemini-nano` · `gemini` · `javascript` · `html` · `css` · `app-check` · `recaptcha-enterprise` · `chrome-built-in-ai` · `prompt-api` · `localstorage`

---

## Testing instructions

1. **Open the hosted app** (or run it locally: `python3 -m http.server 8080` in the project folder, then `http://localhost:8080`). Any static server works; ES modules need HTTP.
2. **Try it with no configuration.** The banner says Firebase is not connected, and the three Run buttons execute a clearly labelled local heuristic preview. This exists so the interface can be explored; it is a separate code path and never claims to be a model.
3. **Connect a Firebase project.** Create a project, enable *AI Services → AI Logic* with the Gemini Developer API, register a web app, and create App Check credentials — a reCAPTCHA Enterprise site key for a deployed domain, or a debug token for localhost (register it under *Security → App Check → Apps → Manage debug tokens*). Paste everything into **Settings** in the app and press **Save & reconnect**.
4. **Watch the route.** Run **Summarise** with routing on **Smart hybrid**. The badge under Result reports `On-device · Gemini Nano` or `Cloud · Gemini` from `response.inferenceSource`, with latency, characters sent and masked spans.
5. **Prove the shield.** The sample note contains an email, a phone number, an IBAN, a card-like string and an AWS key. Press **View masked payload** — those spans appear as `[EMAIL_1]`-style tokens. That is exactly what a cloud request would carry.
6. **Prove the policy.** Switch to **Sensitive** (`ONLY_ON_DEVICE`) and run again. On a machine with Nano this answers offline; without it, the run is refused with an explanation and no request is made. Switch to **Deep analysis** and run **Deep brief** to see streamed markdown from the cloud model.
7. **Inspect the ledger.** Every run is listed with time, task, mode, actual route, model, latency and characters, plus an on-device share at the bottom of the vault panel.
8. **Check the diagnostics.** Expand *Diagnostics* for SDK version, project, App Check provider, Chrome version, `LanguageModel.availability()`, **Prepare on-device model** (with download progress) and **Test App Check token**.

Expected results: badges match `inferenceSource`; Sensitive mode never produces a cloud badge; the masked payload never contains the raw email, phone, IBAN or key; the ledger fills in after every run.

---

## Optional: demo video outline (≤ 3 minutes)

1. **0:00–0:15** — the problem: a note you would not paste into a website. Show the sample note and its "5 sensitive values" badge.
2. **0:15–0:35** — the local scan and the masked payload dialog: what leaves, and what does not.
3. **0:35–1:15** — Smart hybrid Summarise. Point at the route badge and the ledger row. If Nano is available, then toggle Wi-Fi off and run again to show an offline answer.
4. **1:15–1:45** — Sensitive mode: run, show the on-device badge; disable the Chrome flag or use a non-Nano machine to show the refusal instead of an upload.
5. **1:45–2:20** — Deep analysis / Deep brief: streaming plan from the cloud model, longer output.
6. **2:20–2:45** — Diagnostics: `LanguageModel.availability()`, model download progress, App Check token test.
7. **2:45–3:00** — the ledger as evidence, then the closing line: "the badge reports where it actually ran, not where you asked it to."
