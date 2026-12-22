# Luz Castiza: a measured customer-service agent

A bilingual (Spanish and English) AI customer-service agent for **Luz Castiza**, a fictional Madrid electricity and gas retailer, built in TypeScript on Claude, together with **the evaluation harness that measures how reliably it works**.

The main point of this project is the second half: knowing, with numbers, when it fails and why. Agent creation allowed exploration of appropriate architecture.

> **Results:** 95.6% of answers correct, and 29 of 32 scenarios handled correctly in all five attempts (pass^5 = 90.6%).
> Full pilot report, including what didn't work: **[RESULTS.md](RESULTS.md)**

## What it does

| Journey | Example |
|---|---|
| Explain my bill | *"Explícame mi última factura de luz"* |
| Why is my bill higher? | *"Why is my latest gas bill so high?"* (an estimated reading, then a real one in winter) |
| Power cuts | *"Se ha ido la luz en todo el edificio"* (home fault or network fault, and who to call) |
| Right to a person | *"Basta de robots."* (immediate transfer, as Spain's Ley 10/2025 requires) |

## How it works

```
chat.ts / evals/run.ts          two front doors to the same agent
          │
      agent.ts                  the loop: conversation → Claude → tools → Claude → reply
       │    │
       │    └─ guardrails.ts    checked in code BEFORE the model (code mode)
       │
   tools.ts                     7 tools, locked to the logged-in customer
    │     │
    │     └─ rag.ts             retrieval over 10 help articles (local multilingual embeddings)
    │
 data/customers.json            fake customers, generated from tariff rules
```

- **Agent loop:** Claude (Haiku) gets the system prompt, the tool definitions and the whole conversation; it asks for tools, code runs them, and Claude answers from the results.
- **Retrieval-augmented generation (RAG):** the knowledge base is split into sections, embedded locally with `multilingual-e5-small`, and searched by cosine similarity. Claude writes its own search query rather than using the customer's words. In a spot check, the two sections that actually explain a high winter gas bill were missing from the top four results for the customer's wording, and ranked first and second for Claude's query.
- **Evaluation:** 32 scenarios × 5 trials. Exact checks in code, plus Claude Sonnet as an examiner, with figures verified against the customer data. Reports **pass^1 to pass^k**, the reliability metric from τ-bench.

## Design decisions

1. **Prompts guide; code guarantees; evals measure.** Anything that must happen is enforced in code: data access, arithmetic, emergencies, the right to a person. The prompt covers judgement. The evals show how often each holds.
2. **The model never chooses whose data it sees.** Tools are created for one logged-in customer; no tool takes a customer id.
3. **The model doesn't do arithmetic.** `compare_bills` computes every difference and returns plain-language findings for Claude to explain.
4. **Test data is generated, not typed.** Every bill is calculated from the tariff rules in the same order as a real Spanish bill, so data and documentation can't contradict each other. The knowledge base was checked against a real Madrid electricity bill and gas bill.
5. **One switch for one comparison.** `--guardrails=code|prompt` changes only whether guardrails run in code first; the prompt is identical. That made it possible to separate the guardrails' real effect (gas emergencies: 5/10 → 10/10) from noise.

## Running it

Requires Node.js 22+ and access to the Claude API: sign in with Anthropic's `ant` command-line tool (`ant auth login`), or set `ANTHROPIC_API_KEY`.

```bash
npm install
npx tsx scripts/make-customers.ts               # generate data/customers.json
npx tsx src/chat.ts C001                        # chat as Ana (gas bill); also C002, C003, C004 (English)
npx tsx src/chat.ts C001 --guardrails=prompt    # same, with guardrails in the prompt only
npx tsx src/tools-demo.ts --search              # try the tools without the model
npx tsx evals/run.ts --trials=1                     # smoke test (guardrails in code by default; --guardrails=prompt for prompt only)
npx tsx evals/run.ts --trials=5 --guardrails=both   # full evaluation, comparing both modes
```

The first search downloads the embedding model (about 120 MB) and builds `data/index.json`.

## Project structure

```
src/
  agent.ts          agent loop and system prompt
  guardrails.ts     deterministic checks: right to a person, gas emergency
  tools.ts          tool definitions and implementations
  rag.ts            chunking, embeddings, search
  chat.ts           Terminal chat
  tools-demo.ts, search-demo.ts
scripts/
  make-customers.ts generates the fake customers and bills
data/
  knowledge/        10 help articles in Spanish, plus REVIEW.md (fact-check log)
  customers.json    generated
evals/
  cases.json        32 test scenarios
  run.ts            evaluation harness: trials, checks, judge, pass^k
  results/          every run: summary (.md) and full transcripts (.json)
```

## What I'd do next

- Fix the flaws found by reading the code rather than by the evals (a too-broad handoff pattern, language detection on very short messages, a Spanish-only fallback reply), each with a failing test case first. The evals only test the phrasings in the test set; reading the code finds what they can't. Full list in [DEVLOG.md](DEVLOG.md).
- Find the cause of the one systematic error (a wrong previous-bill start date), at the source rather than in the prompt.
- **Retrieval evals:** measure recall@k for raw customer wording versus queries written by Claude, across all cases rather than one spot check.
- Rebuild the search index automatically when a document changes.
- Have tools return the subtotals the model is tempted to calculate itself.
- Grow the test set from realistic conversations, with more phrasings per intent.

---

Built by Jamie in Madrid: senior iOS engineer, physics PhD (Cambridge). Luz Castiza, its customers and its prices are fictional.
