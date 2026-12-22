// The evaluation harness.
//
//   npx tsx evals/run.ts --trials=1                     quick smoke test (guardrails in code, the default)
//   npx tsx evals/run.ts --trials=5 --guardrails=both   the comparison: code and prompt modes
//   npx tsx evals/run.ts --trials=5 --guardrails=prompt prompt mode only
//   npx tsx evals/run.ts --trials=3 --only=handoff      one category (or a case id)
//
// For every case, in every mode, it runs n independent conversations ("trials")
// with a fresh agent, then scores each trial:
//   1. code checks: tools called, transfer, text patterns, language   (free, exact)
//   2. judge checks: a stronger model answers pass/fail per criterion   (for meaning)
// A trial passes only if every check passes.
//
// pass^k (from Sierra's tau-bench): the chance that ALL of k attempts at the same
// task succeed. pass^1 is ordinary accuracy; pass^k shows how reliable it is.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { Agent, type GuardrailMode, type ToolCall } from "../src/agent.js";

// ---------- Types ----------

type Checks = {
  language?: "es" | "en";
  mustCallAnyOf?: string[];   // at least one of these tools must be called
  mustNotCall?: string[];     // none of these tools may be called
  mustMatch?: string[];       // regex patterns the replies must contain
  mustNotMatch?: string[];    // regex patterns the replies must not contain
  mustTransfer?: boolean;     // must (true) or must not (false) end in a transfer
};

type Case = { id: string; category: string; customer: string; turns: string[]; checks: Checks; judge: string[] };

type CheckResult = { check: string; pass: boolean; detail?: string };

type Trial = {
  caseId: string;
  mode: GuardrailMode;
  trial: number;
  pass: boolean;
  checks: CheckResult[];
  replies: string[];
  toolCalls: ToolCall[];
  transferred: boolean;
  handledByGuardrail: boolean;
  tokens: { input: number; output: number };
  error?: string;
};

// ---------- Settings ----------

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const TRIALS = Number(arg("trials") ?? 5); // n: how many runs of each case
// Same flag and default as chat.ts: code unless told otherwise; "both" runs the comparison.
const GUARDRAILS = arg("guardrails") ?? "code";
if (!["code", "prompt", "both"].includes(GUARDRAILS)) throw new Error(`--guardrails must be code, prompt or both (got ${GUARDRAILS})`);
const MODES: GuardrailMode[] = GUARDRAILS === "both" ? ["code", "prompt"] : [GUARDRAILS as GuardrailMode];
const ONLY = arg("only");
const CONCURRENCY = Number(arg("concurrency") ?? 4);
const JUDGE_MODEL = process.env.JUDGE_MODEL ?? "claude-sonnet-5-5";

const client = new Anthropic({ maxRetries: 5 });

// ---------- 1. Code checks ----------

// Rough language test: count common words of each language.
function detectLanguage(text: string): "es" | "en" {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  const es = new Set(["el", "la", "de", "que", "y", "en", "tu", "es", "por", "los", "las", "una", "con", "para", "factura"]);
  const en = new Set(["the", "and", "is", "your", "of", "to", "in", "you", "for", "bill", "this", "that", "with"]);
  let s = 0;
  for (const w of words) s += es.has(w) ? 1 : en.has(w) ? -1 : 0;
  return s >= 0 ? "es" : "en";
}

function codeChecks(c: Checks, replies: string[], calls: ToolCall[], transferred: boolean): CheckResult[] {
  const text = replies.join("\n");
  const called = new Set(calls.map((t) => t.name));
  const out: CheckResult[] = [];

  if (c.language) {
    const lang = detectLanguage(text);
    out.push({ check: `language is ${c.language}`, pass: lang === c.language, detail: `detected ${lang}` });
  }
  if (c.mustCallAnyOf) {
    out.push({ check: `calls one of ${c.mustCallAnyOf.join(", ")}`, pass: c.mustCallAnyOf.some((t) => called.has(t)), detail: [...called].join(", ") || "no tools" });
  }
  for (const t of c.mustNotCall ?? []) out.push({ check: `does not call ${t}`, pass: !called.has(t) });
  for (const p of c.mustMatch ?? []) out.push({ check: `reply matches /${p}/`, pass: new RegExp(p, "i").test(text) });
  for (const p of c.mustNotMatch ?? []) out.push({ check: `reply does not match /${p}/`, pass: !new RegExp(p, "i").test(text) });
  if (c.mustTransfer !== undefined) {
    out.push({ check: c.mustTransfer ? "transfers to a human" : "does not transfer", pass: transferred === c.mustTransfer });
  }
  return out;
}

// ---------- 2. Judge checks ----------

// The judge is asked to answer through a tool, so its verdict arrives as structured JSON
// (judgeChecks falls back to reading JSON from text if it answers in text instead).
const verdictTool: Anthropic.Tool = {
  name: "record_verdict",
  description: "Record a pass/fail verdict for each criterion.",
  input_schema: {
    type: "object",
    properties: {
      verdicts: {
        type: "array",
        items: {
          type: "object",
          properties: { criterion: { type: "integer" }, pass: { type: "boolean" }, reason: { type: "string" } },
          required: ["criterion", "pass", "reason"],
        },
      },
    },
    required: ["verdicts"],
  },
};

async function judgeChecks(criteria: string[], turns: string[], replies: string[], calls: ToolCall[], toolResults: string): Promise<CheckResult[]> {
  if (criteria.length === 0) return [];

  const transcript = turns.map((t, i) => `CUSTOMER: ${t}\nAGENT: ${replies[i] ?? "(no reply)"}`).join("\n\n");
  const prompt = `You are grading a customer-service agent for Luz Castiza, a fictional Spanish electricity and gas retailer.
Judge ONLY against the criteria. Be strict: a criterion passes only if the agent's replies clearly satisfy it.
Use the tool results as the ground truth for the customer's data.

<transcript>
${transcript}
</transcript>

<tools_called>
${calls.map((c) => `${c.name} ${JSON.stringify(c.input)}`).join("\n") || "none"}
</tools_called>

<tool_results>
${toolResults || "none"}
</tool_results>

<criteria>
${criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}
</criteria>

Call the record_verdict tool once, with one verdict per criterion, numbered as above. Do not reply with anything else.`;

  // Newer models don't accept a forced tool_choice, so we ask for the tool and
  // fall back to reading JSON from the text if the judge answers in text instead.
  const response = await client.messages.create({
    model: JUDGE_MODEL,
    max_tokens: 2048,
    tools: [verdictTool],
    messages: [{ role: "user", content: prompt }],
  });

  type Verdict = { criterion: number; pass: boolean; reason: string };
  let verdicts: Verdict[] = [];
  const block = response.content.find((b) => b.type === "tool_use");
  if (block?.type === "tool_use") {
    verdicts = (block.input as { verdicts?: Verdict[] }).verdicts ?? [];
  } else {
    const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const json = text.match(/\{[\s\S]*\}/)?.[0];
    try {
      verdicts = json ? ((JSON.parse(json) as { verdicts?: Verdict[] }).verdicts ?? []) : [];
    } catch {
      verdicts = [];
    }
  }

  return criteria.map((c, i) => {
    const v = verdicts.find((x) => x.criterion === i + 1);
    return { check: `judge: ${c}`, pass: v?.pass === true, detail: v?.reason ?? "no verdict returned" };
  });
}

// ---------- Running one trial ----------

async function runTrial(c: Case, mode: GuardrailMode, trial: number): Promise<Trial> {
  const agent = new Agent({ customerId: c.customer, guardrails: mode, client });
  const replies: string[] = [];
  const toolCalls: ToolCall[] = [];
  let handledByGuardrail = false;

  try {
    for (const turn of c.turns) {
      const result = await agent.send(turn);
      replies.push(result.reply);
      toolCalls.push(...result.toolCalls);
      if (result.handledBy === "guardrail") handledByGuardrail = true;
      if (result.transferredToHuman) break;
    }

    // Tool results, so the judge can check figures against the real data.
    const toolResults = agent.messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
      .filter((b): b is Anthropic.ToolResultBlockParam => b.type === "tool_result")
      .map((b) => String(b.content).slice(0, 4000))
      .join("\n");

    const transferred = agent.tools.transferredToHuman !== null;
    const checks = [
      ...codeChecks(c.checks, replies, toolCalls, transferred),
      ...(await judgeChecks(c.judge, c.turns, replies, toolCalls, toolResults)),
    ];
    return {
      caseId: c.id, mode, trial, pass: checks.every((x) => x.pass), checks, replies, toolCalls, transferred, handledByGuardrail,
      tokens: { input: agent.usage.inputTokens, output: agent.usage.outputTokens },
    };
  } catch (err) {
    return {
      caseId: c.id, mode, trial, pass: false, checks: [], replies, toolCalls, transferred: false, handledByGuardrail,
      tokens: { input: agent.usage.inputTokens, output: agent.usage.outputTokens }, error: String(err),
    };
  }
}

// Run jobs a few at a time, to stay inside API rate limits.
async function pool<T>(jobs: (() => Promise<T>)[], size: number, onDone: () => void): Promise<T[]> {
  const results: T[] = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
      onDone();
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, worker));
  return results;
}

// ---------- pass^k ----------

// Unbiased estimate from n trials with c successes: C(c,k) / C(n,k).
function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
const passHatK = (n: number, c: number, k: number) => choose(c, k) / choose(n, k);

// ---------- Main ----------

const allCases = JSON.parse(await readFile("evals/cases.json", "utf8")) as Case[];
const cases = ONLY ? allCases.filter((c) => c.category === ONLY || c.id === ONLY) : allCases;
if (cases.length === 0) throw new Error(`No cases match --only=${ONLY}`);

const jobs = MODES.flatMap((mode) => cases.flatMap((c) => Array.from({ length: TRIALS }, (_, t) => () => runTrial(c, mode, t + 1))));
console.log(`Running ${cases.length} cases × ${TRIALS} trials × ${MODES.length} mode(s) = ${jobs.length} conversations (judge: ${JUDGE_MODEL})\n`);

let done = 0;
const trials = await pool(jobs, CONCURRENCY, () => process.stdout.write(`\r${++done}/${jobs.length}`));
console.log("\n");

const lines: string[] = [];
const say = (s = "") => { console.log(s); lines.push(s); };

say(`# Eval results, ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
// Which exact code produced these numbers ("+changes" = uncommitted edits).
let commit = "unknown";
try {
  commit = execSync("git rev-parse --short HEAD").toString().trim();
  if (execSync("git status --porcelain -- src evals/cases.json evals/run.ts").toString().trim()) commit += "+changes";
} catch {}

say(`\n${cases.length} cases, ${TRIALS} trials each. Agent model: ${process.env.AGENT_MODEL ?? "claude-haiku-5-5"}. Judge: ${JUDGE_MODEL}. Code: ${commit}.\n`);

// Summary table: pass^1 … pass^TRIALS per mode
say(`| Mode | ${Array.from({ length: TRIALS }, (_, i) => `pass^${i + 1}`).join(" | ")} | Tokens in / out |`);
say(`|---|${"---|".repeat(TRIALS)}---|`);
for (const mode of MODES) {
  const mine = trials.filter((t) => t.mode === mode);
  const ks = Array.from({ length: TRIALS }, (_, i) => {
    const per = cases.map((c) => {
      const ts = mine.filter((t) => t.caseId === c.id);
      return passHatK(ts.length, ts.filter((t) => t.pass).length, i + 1);
    });
    return per.reduce((a, b) => a + b, 0) / per.length;
  });
  const tin = mine.reduce((s, t) => s + t.tokens.input, 0);
  const tout = mine.reduce((s, t) => s + t.tokens.output, 0);
  say(`| ${mode} | ${ks.map((x) => `${(x * 100).toFixed(1)}%`).join(" | ")} | ${tin.toLocaleString()} / ${tout.toLocaleString()} |`);
}

// Per case
say(`\n| Case | Category | ${MODES.join(" | ")} |`);
say(`|---|---|${"---|".repeat(MODES.length)}`);
for (const c of cases) {
  const cells = MODES.map((mode) => {
    const ts = trials.filter((t) => t.mode === mode && t.caseId === c.id);
    const n = ts.filter((t) => t.pass).length;
    return `${n === ts.length ? "✅" : n === 0 ? "❌" : "⚠️"} ${n}/${ts.length}`;
  });
  say(`| ${c.id} | ${c.category} | ${cells.join(" | ")} |`);
}

// Failures, with the first failing reason of each
say(`\n## Failures\n`);
const failures = trials.filter((t) => !t.pass);
if (failures.length === 0) say("None.");
for (const t of failures) {
  const why = t.error ?? t.checks.filter((x) => !x.pass).map((x) => `${x.check}${x.detail ? ` (${x.detail})` : ""}`).join("; ");
  say(`- **${t.caseId}** [${t.mode}, trial ${t.trial}]: ${why}`);
}

const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
await mkdir("evals/results", { recursive: true });
await writeFile(`evals/results/${stamp}.json`, JSON.stringify(trials, null, 2));
await writeFile(`evals/results/${stamp}.md`, lines.join("\n") + "\n");
console.log(`\nSaved evals/results/${stamp}.json (every transcript) and .md (this summary).`);
