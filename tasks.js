/**
 * tasks.js
 * ---------------------------------------------------------------------------
 * Task specs: the prompt, the cloud generation config, and the on-device
 * configuration for each of the three demo actions. Keeping them declarative
 * means firebase-service.js stays a thin routing layer.
 *
 * Notes on the API shape (Firebase JS SDK v13, hybrid inference):
 *   - Cloud generation config goes in `inCloudParams.generationConfig`.
 *   - On-device config goes in `onDeviceParams.createOptions` /
 *     `onDeviceParams.promptOptions`.
 *   - Structured output: cloud uses `responseMimeType` + `responseJsonSchema`;
 *     on-device uses `promptOptions.responseConstraint`. Both take the same
 *     plain JSON Schema, so one schema definition serves the two routes.
 *   - temperature/topK/topP are obsolete on Gemini 3.x+ and would fail a
 *     request, so they are deliberately absent.
 */

/* ── shared schema for the structured task ────────────────────────────── */

export const INSIGHTS_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string", description: "One sentence, max 20 words." },
    sentiment: { type: "string", enum: ["positive", "neutral", "negative", "mixed"] },
    sentimentReason: { type: "string" },
    keywords: { type: "array", items: { type: "string" } },
    actionItems: {
      type: "array",
      items: { type: "string", description: "Action — owner, due date if stated." },
    },
    people: { type: "array", items: { type: "string" } },
    risks: { type: "array", items: { type: "string" } },
    nextStep: { type: "string" },
  },
  required: ["headline", "sentiment", "keywords", "actionItems", "nextStep"],
};

/**
 * Chrome's constrained decoding accepts a smaller JSON Schema vocabulary than
 * the cloud model, and `description` hints are not needed by either decoder.
 * Strip them so the on-device grammar only carries structure.
 */
function deviceSchema(node) {
  if (Array.isArray(node)) return node.map(deviceSchema);
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "description") continue;
    out[key] = deviceSchema(value);
  }
  return out;
}

const SHIELD_RULE =
  "Text may contain placeholders such as [EMAIL_1], [PHONE_2] or [CARD_1]. " +
  "Keep every placeholder exactly as written; never guess what it stood for.";

const SYSTEM_PROMPT =
  "You are CloakNote, a privacy-first note assistant. You summarise what is in the note, " +
  "never what is not. " + SHIELD_RULE;

/* ── tasks ────────────────────────────────────────────────────────────── */

export const TASKS = {
  summarize: {
    id: "summarize",
    label: "Summarise",
    tagline: "3–5 faithful bullets, on-device friendly",
    stream: false,
    format: "text",
    cloudGenerationConfig: { maxOutputTokens: 512 },
    deviceCreateOptions: {
      initialPrompts: [{ role: "system", content: [{ type: "text", value: SYSTEM_PROMPT }] }],
    },
    build(text) {
      return [
        "Summarise the note below for someone who has not read it.",
        "",
        "Rules:",
        "- 3 to 5 bullets, at most 90 words in total.",
        "- Keep names, numbers, dates, decisions and placeholders exactly as written.",
        "- Add nothing that is not in the note. If key facts are missing, say so in one bullet.",
        "- Output plain text, each bullet starting with \"- \". No preamble, no heading.",
        "",
        "NOTE:",
        '"""',
        text,
        '"""',
      ].join("\n");
    },
  },

  insights: {
    id: "insights",
    label: "Extract insights",
    tagline: "Sentiment, keywords and action items as JSON",
    stream: false,
    format: "json",
    cloudGenerationConfig: {
      maxOutputTokens: 900,
      responseMimeType: "application/json",
      responseJsonSchema: INSIGHTS_SCHEMA,
    },
    deviceCreateOptions: {
      initialPrompts: [{ role: "system", content: [{ type: "text", value: SYSTEM_PROMPT }] }],
    },
    devicePromptOptions: { responseConstraint: deviceSchema(INSIGHTS_SCHEMA) },
    build(text) {
      return [
        "Read the note and return structured insights.",
        "",
        "Rules:",
        "- Keywords: 3 to 8 short topical tags taken from the note.",
        "- Action items: only real commitments or requests, phrased \"Action — owner, due\".",
        "- People: names that actually appear. No inferences beyond the text.",
        "- Risks: blockers, deadlines or conflicts stated or clearly implied.",
        "- " + SHIELD_RULE,
        "- Reply with JSON only.",
        "",
        "NOTE:",
        '"""',
        text,
        '"""',
      ].join("\n");
    },
  },

  deep: {
    id: "deep",
    label: "Deep brief",
    tagline: "Executive plan, risks and next steps (cloud)",
    stream: true,
    format: "text",
    cloudOnly: true,
    cloudGenerationConfig: { maxOutputTokens: 1600 },
    deviceCreateOptions: {
      initialPrompts: [{ role: "system", content: [{ type: "text", value: SYSTEM_PROMPT }] }],
    },
    build(text) {
      return [
        "You are a senior analyst. Turn this note into an operating brief for the person who wrote it.",
        "",
        "Use exactly these sections, each heading on its own line:",
        "### Executive summary",
        "### Decisions and open questions",
        "### Action plan",
        "### Risks and mitigations",
        "### Next three moves",
        "",
        "Rules:",
        "- Under 450 words in total. Short sentences, no filler.",
        "- Action plan lines read: owner — action — timing. Use \"unassigned\" or \"no date\" when the note is silent.",
        "- Quote deadlines and numbers exactly. Never invent one.",
        "- " + SHIELD_RULE,
        "- If the note is too thin for a section, write one line saying what is missing instead of padding.",
        "",
        "NOTE:",
        '"""',
        text,
        '"""',
      ].join("\n");
    },
  },
};

export function getTask(id) {
  const task = TASKS[id];
  if (!task) throw new Error(`Unknown task: ${id}`);
  return task;
}
