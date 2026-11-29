/**
 * firebase-service.js
 * ---------------------------------------------------------------------------
 * The only place in CloakNote that talks to Firebase. It loads the modular
 * Firebase JS SDK (v13.4.0, ESM build from gstatic) directly in the browser —
 * no bundler, no npm install — initialises App Check, and hands out
 * GenerativeModel instances configured for hybrid inference.
 *
 * Runtime imports that matter for the hackathon:
 *   firebase/app        initializeApp
 *   firebase/app-check  initializeAppCheck, ReCaptchaEnterpriseProvider, getToken
 *   firebase/ai         getAI, getGenerativeModel, GoogleAIBackend, InferenceMode
 *
 * Every prompt in the app goes through run() below, which calls
 * model.generateContent() or model.generateContentStream() on a model created
 * by getGenerativeModel() with an InferenceMode. There is no mock on this path.
 */

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken as getAppCheckToken,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-ai.js";

export const SDK_VERSION = "13.4.0";
export const SETTINGS_KEY = "cloaknote.settings.v1";

/** Firebase console defaults: the SDK falls back to this cloud model. */
export const DEFAULT_CLOUD_MODEL = "gemini-3.5-flash-lite";

/** Inference modes exposed in the UI, mapped 1:1 to the SDK enum. */
export const MODES = {
  ONLY_ON_DEVICE: {
    id: "ONLY_ON_DEVICE",
    sdk: InferenceMode.ONLY_ON_DEVICE,
    label: "Sensitive",
    blurb: "On-device only. Throws instead of falling back.",
  },
  PREFER_ON_DEVICE: {
    id: "PREFER_ON_DEVICE",
    sdk: InferenceMode.PREFER_ON_DEVICE,
    label: "Smart hybrid",
    blurb: "On-device first, cloud fallback.",
  },
  ONLY_IN_CLOUD: {
    id: "ONLY_IN_CLOUD",
    sdk: InferenceMode.ONLY_IN_CLOUD,
    label: "Deep analysis",
    blurb: "Cloud only. Best for long documents.",
  },
  PREFER_IN_CLOUD: {
    id: "PREFER_IN_CLOUD",
    sdk: InferenceMode.PREFER_IN_CLOUD,
    label: "Cloud first",
    blurb: "Cloud model, on-device when offline.",
  },
};

/**
 * Options for the Chrome built-in model, passed through to
 * onDeviceParams.createOptions and reused by the availability probe so that
 * both ask the browser the same question.
 */
export const DEVICE_OPTIONS = {
  expectedInputs: [{ type: "text" }],
  expectedOutputs: [{ type: "text" }],
};

export class ServiceError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = "ServiceError";
    this.code = code;
    this.detail = detail || null;
  }
}

/* ── settings (localStorage only) ─────────────────────────────────────── */

const EMPTY_SETTINGS = {
  firebaseConfig: {
    apiKey: "",
    authDomain: "",
    projectId: "",
    storageBucket: "",
    messagingSenderId: "",
    appId: "",
  },
  appCheckSiteKey: "",
  appCheckDebugToken: "",
  cloudModel: "",
};

/** Read settings from localStorage. Deliberately no file/network fallback. */
export function readSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return structuredClone(EMPTY_SETTINGS);
    const parsed = JSON.parse(raw);
    return {
      ...structuredClone(EMPTY_SETTINGS),
      ...parsed,
      firebaseConfig: { ...EMPTY_SETTINGS.firebaseConfig, ...(parsed.firebaseConfig || {}) },
    };
  } catch {
    return structuredClone(EMPTY_SETTINGS);
  }
}

export function writeSettings(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function clearSettings() {
  localStorage.removeItem(SETTINGS_KEY);
}

export function emptySettings() {
  return structuredClone(EMPTY_SETTINGS);
}

/** The one config object initializeApp() receives. */
export function toFirebaseConfig(settings) {
  const cfg = settings.firebaseConfig || {};
  const out = {};
  for (const [key, value] of Object.entries(cfg)) {
    if (typeof value === "string" && value.trim()) out[key] = value.trim();
  }
  return out;
}

export function missingFields(settings) {
  const cfg = toFirebaseConfig(settings);
  return ["apiKey", "projectId", "appId"].filter((k) => !cfg[k]);
}

export function isConfigured(settings = readSettings()) {
  return missingFields(settings).length === 0;
}

/* ── App Check providers ──────────────────────────────────────────────── */

/**
 * App Check needs *a* provider object at initialize time. When the developer
 * only supplied a debug token, the SDK routes every token exchange to the
 * debug endpoint, so this placeholder never issues a real attestation.
 */
class DebugOnlyProvider {
  initialize() {}
  isEqual(other) {
    return other instanceof DebugOnlyProvider;
  }
  getToken() {
    return Promise.reject(new ServiceError("app-check/debug-only", "Debug provider only issues tokens in debug mode."));
  }
}

/* ── connection state ─────────────────────────────────────────────────── */

const state = {
  app: null,
  ai: null,
  appCheck: null,
  config: null,
  appCheckKind: "none", // none | debug | recaptcha
  appCheckSiteKeyUsed: "",
  connected: false,
  appName: "",
};

let appCounter = 0;

export function currentConfig() {
  return state.config;
}

export function connectionInfo() {
  return {
    connected: state.connected,
    projectId: state.config?.projectId || null,
    appName: state.appName || null,
    appCheckKind: state.appCheckKind,
    cloudModel: state.config?.cloudModel || null,
  };
}

/**
 * Initialise Firebase + App Check + the AI Logic service.
 * Safe to call again with a different config: the old app is deleted first.
 */
export async function connect(settings = readSettings()) {
  const missing = missingFields(settings);
  if (missing.length) {
    throw new ServiceError(
      "not-configured",
      `Firebase config is missing ${missing.join(", ")}.`,
      { missing }
    );
  }

  const firebaseConfig = toFirebaseConfig(settings);
  await disconnect();

  const appName = `cloaknote-${++appCounter}`;
  let app;
  try {
    app = initializeApp(firebaseConfig, appName);
  } catch (err) {
    throw new ServiceError("config", "initializeApp() rejected this config.", { cause: String(err) });
  }

  // App Check must be initialised before the first AI Logic request.
  let appCheck = null;
  let appCheckKind = "none";
  const debugToken = (settings.appCheckDebugToken || "").trim();
  const siteKey = (settings.appCheckSiteKey || "").trim();

  if (debugToken || siteKey) {
    try {
      if (debugToken) {
        // Read by the SDK at initialise time (v9+), not at import time.
        self.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken;
      }
      const options = { isTokenAutoRefreshEnabled: true };
      options.provider = siteKey
        ? new ReCaptchaEnterpriseProvider(siteKey)
        : new DebugOnlyProvider();
      appCheck = initializeAppCheck(app, options);
      appCheckKind = siteKey ? "recaptcha" : "debug";
    } catch (err) {
      throw new ServiceError(
        "app-check",
        "App Check could not be initialised.",
        { cause: String(err?.message || err) }
      );
    }
  }

  const ai = getAI(app, { backend: new GoogleAIBackend() });

  state.app = app;
  state.ai = ai;
  state.appCheck = appCheck;
  state.config = { ...firebaseConfig, cloudModel: (settings.cloudModel || "").trim() };
  state.appCheckKind = appCheckKind;
  state.appCheckSiteKeyUsed = siteKey;
  state.appName = appName;
  state.connected = true;

  return connectionInfo();
}

export async function disconnect() {
  const app = state.app;
  state.app = null;
  state.ai = null;
  state.appCheck = null;
  state.connected = false;
  state.config = null;
  state.appCheckKind = "none";
  if (app) {
    try {
      await deleteApp(app);
    } catch {
      /* app already gone */
    }
  }
}

/* ── model construction ───────────────────────────────────────────────── */

function cloudModelName() {
  return state.config?.cloudModel || null;
}

/**
 * Build a GenerativeModel for a task + inference mode.
 *
 * A hybrid model takes exactly three top-level keys: `mode`, `inCloudParams`
 * and `onDeviceParams`. Anything else is ignored by the SDK (it warns), so
 * generation config always lives inside the per-route params.
 */
function buildModel(task, modeId) {
  if (!state.connected) {
    throw new ServiceError("not-configured", "Firebase AI Logic is not connected.");
  }
  const mode = MODES[modeId];
  if (!mode) throw new ServiceError("bad-mode", `Unknown inference mode: ${modeId}`);

  const params = { mode: mode.sdk };

  // `inCloudParams` must name a model: the SDK only fills in its default when
  // the object is absent entirely, not when it is present without `model`.
  const cloud = { model: cloudModelName() || DEFAULT_CLOUD_MODEL };
  if (task?.cloudGenerationConfig) cloud.generationConfig = task.cloudGenerationConfig;
  params.inCloudParams = cloud;

  if (task?.deviceCreateOptions || task?.devicePromptOptions) {
    const onDevice = {};
    if (task.deviceCreateOptions) {
      onDevice.createOptions = { ...DEVICE_OPTIONS, ...task.deviceCreateOptions };
    }
    if (task.devicePromptOptions) onDevice.promptOptions = task.devicePromptOptions;
    params.onDeviceParams = onDevice;
  }

  return getGenerativeModel(state.ai, params);
}

/** Human-readable description of what a run is expected to use. */
export function modelLabel(modeId) {
  const cloud = cloudModelName() || `${DEFAULT_CLOUD_MODEL} (SDK default)`;
  switch (modeId) {
    case "ONLY_ON_DEVICE":
      return "Gemini Nano · on-device";
    case "PREFER_IN_CLOUD":
      return `${cloud} → Nano fallback`;
    case "ONLY_IN_CLOUD":
      return cloud;
    default:
      return `Nano → ${cloud}`;
  }
}

/* ── the one execution path ───────────────────────────────────────────── */

/**
 * Run a prompt through Firebase AI Logic.
 *
 * @param {object} opts
 * @param {object} opts.task           task spec from tasks.js
 * @param {string} opts.mode           key of MODES
 * @param {string} opts.prompt         full prompt text (already shielded)
 * @param {(text:string)=>void} [opts.onChunk]  streaming callback
 * @param {(p:number)=>void}    [opts.onDownload] on-device model download %
 * @param {AbortSignal}         [opts.signal]
 * @returns {Promise<{text:string, route:string, model:string, latencyMs:number,
 *                    sentChars:number, usage:object|null, deviceDownload:boolean}>}
 */
export async function run({ task, mode, prompt, onChunk, onDownload, signal }) {
  const started = performance.now();

  // Preflight for the on-device-only promise. The SDK routes to the cloud when
  // no on-device adapter exists (e.g. LanguageModel undefined because Chrome's
  // flag is off), so Sensitive mode must refuse *before* the request is built.
  if (mode === "ONLY_ON_DEVICE") {
    const probe = await probeDeviceModel();
    if (probe.api === "absent") {
      throw new ServiceError(
        "device-unavailable",
        "Chrome's built-in model is not exposed here (LanguageModel is undefined). Sensitive mode refused instead of sending the note to the cloud."
      );
    }
    if (probe.availability === "unavailable") {
      throw new ServiceError(
        "device-unavailable",
        "Chrome reports the on-device model as unavailable on this machine (hardware or disk limits). Sensitive mode refused rather than uploading."
      );
    }
  }

  const model = buildModel(task, mode); // ← getGenerativeModel() happens here
  let deviceDownload = false;

  // ONLY_ON_DEVICE may need the Nano weights; downloading them is the user's
  // explicit choice (Sensitive mode), so wait and report progress instead of
  // silently sending the note to the cloud.
  if (mode === "ONLY_ON_DEVICE" && typeof model.initializeDeviceModel === "function") {
    try {
      await model.initializeDeviceModel((p) => onDownload?.(p));
      deviceDownload = true;
    } catch (err) {
      throw new ServiceError("device-unavailable", "The on-device model could not be prepared.", {
        cause: String(err?.message || err),
      });
    }
  }

  if (signal?.aborted) throw new ServiceError("aborted", "Stopped.");

  let text = "";
  let response = null;

  if (task.stream && typeof model.generateContentStream === "function") {
    const result = await model.generateContentStream(prompt);
    for await (const chunk of result.stream) {
      if (signal?.aborted) {
        try { result.stream.return?.(); } catch { /* ignore */ }
        throw new ServiceError("aborted", "Stopped.");
      }
      let piece = "";
      try {
        piece = chunk.text();
      } catch {
        piece = "";
      }
      if (piece) {
        text += piece;
        onChunk?.(text);
      }
    }
    response = await result.response;
  } else {
    const result = await model.generateContent(prompt);
    response = result.response;
    text = response.text();
  }

  const latencyMs = Math.round(performance.now() - started);
  const raw = response?.inferenceSource;

  return {
    text,
    route: normalizeRoute(raw, mode),
    model: routeLabelFor(raw, mode),
    latencyMs,
    sentChars: prompt.length,
    usage: response?.usageMetadata || null,
    deviceDownload,
  };
}

function normalizeRoute(source, mode) {
  if (source) {
    const value = String(source).toUpperCase().replace(/-/g, "_");
    if (value.includes("DEVICE")) return "ON_DEVICE";
    if (value.includes("CLOUD")) return "IN_CLOUD";
  }
  // The SDK reports inferenceSource on every response (v12.5.0+). If a model
  // version omits it, only an unambiguous mode may be reported as fact.
  if (mode === "ONLY_ON_DEVICE") return "ON_DEVICE";
  if (mode === "ONLY_IN_CLOUD") return "IN_CLOUD";
  return "UNKNOWN";
}

function routeLabelFor(source, mode) {
  const route = normalizeRoute(source, mode);
  if (route === "ON_DEVICE") return "Gemini Nano · on-device";
  if (route === "IN_CLOUD") return cloudModelName() || `${DEFAULT_CLOUD_MODEL} · cloud`;
  return `unreported (${mode})`;
}

/* ── diagnostics ──────────────────────────────────────────────────────── */

/** Chrome built-in AI probe. Uses the same options the tasks use. */
export async function probeDeviceModel() {
  const LM = globalThis.LanguageModel;
  const legacy = globalThis.ai?.languageModel || globalThis.ai?.assistant;
  const result = {
    api: LM ? "LanguageModel" : legacy ? "window.ai (legacy)" : "absent",
    availability: "unknown",
    error: null,
  };
  try {
    if (LM?.availability) {
      result.availability = await LM.availability(DEVICE_OPTIONS);
    } else if (legacy?.capabilities) {
      const caps = await legacy.capabilities();
      result.availability = caps?.available === "readily" ? "available"
        : caps?.available === "after-download" ? "downloadable"
        : caps?.available || "unknown";
    }
  } catch (err) {
    result.availability = "error";
    result.error = String(err?.message || err);
  }
  return result;
}

/** Prepare (download) the on-device model. Call from a click handler. */
export async function prepareDeviceModel(onProgress) {
  if (!state.connected) {
    throw new ServiceError("not-configured", "Connect Firebase first.");
  }
  const model = getGenerativeModel(state.ai, {
    mode: InferenceMode.PREFER_ON_DEVICE,
    onDeviceParams: { createOptions: { ...DEVICE_OPTIONS } },
  });
  if (typeof model.initializeDeviceModel !== "function") {
    throw new ServiceError("unsupported", "This SDK build has no on-device initialiser.");
  }
  await model.initializeDeviceModel((p) => onProgress?.(p));
  return probeDeviceModel();
}

/** Fetch an App Check token so the UI can show attestation state. */
export async function checkAppCheck() {
  if (!state.appCheck) {
    return { ok: false, kind: state.appCheckKind, error: "App Check is not initialised." };
  }
  try {
    const { token } = await getAppCheckToken(state.appCheck, false);
    return {
      ok: Boolean(token),
      kind: state.appCheckKind,
      preview: token ? `${token.slice(0, 6)}…${token.slice(-4)}` : "",
      length: token?.length || 0,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      kind: state.appCheckKind,
      error: String(err?.message || err),
      code: err?.code || null,
    };
  }
}

/** Turn SDK errors into something a person can act on. */
export function describeError(err) {
  const code = String(err?.code || err?.name || "");
  const message = String(err?.message || err);

  if (err instanceof ServiceError || code === "not-configured" || code === "device-unavailable" || code === "aborted") {
    if (code === "not-configured") {
      return {
        title: "Firebase AI Logic is not connected",
        detail: "Add your Firebase web config and an App Check key or debug token.",
        hint: "Settings → Connect Firebase",
      };
    }
    if (code === "device-unavailable") {
      return {
        title: "The on-device model is not available here",
        detail: message,
        hint: "Smart hybrid falls back to the cloud; ensure desktop Chrome 139+ with #prompt-api-for-gemini-nano-multimodal-input.",
      };
    }
    return { title: "Request stopped", detail: message, hint: null };
  }

  if (/app.?check/i.test(code) || /app.?check/i.test(message) || code === "permission-denied" || code === "unauthorized") {
    return {
      title: "App Check rejected the request",
      detail: message || "The cloud model requires a valid App Check token.",
      hint: "Settings → add a reCAPTCHA Enterprise site key, or register this browser's debug token in the Firebase console.",
    };
  }
  if (code === "resource-exhausted" || /quota/i.test(message)) {
    return { title: "Quota exceeded", detail: message, hint: "Try Sensitive mode (on-device is free) or wait for the quota window." };
  }
  if (code === "not-found" || /model/i.test(message) && /not found|does not exist/i.test(message)) {
    return { title: "Cloud model not found", detail: message, hint: "Settings → Cloud model: leave empty for the SDK default, or try gemini-3.8-flash." };
  }
  if (/network|failed to fetch|offline/i.test(message)) {
    return { title: "Network unavailable", detail: message, hint: "Switch to Smart hybrid so Nano can answer offline." };
  }
  return { title: "Inference failed", detail: message || "Unknown error.", hint: code ? `code: ${code}` : null };
}
