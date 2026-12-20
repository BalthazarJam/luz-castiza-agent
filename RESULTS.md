# Pilot report: Luz Castiza customer-service agent

**To:** Head of Customer Service, Luz Castiza *(a fictional Madrid electricity and gas retailer)*
**From:** Jamie
**Date:** 20 December 2026
**Status:** Recommended for a supervised pilot on three journeys. Not yet for unsupervised launch.

---

## Summary

- I built an AI agent that handles three customer journeys, in Spanish and English: **explaining a bill**, **"why is my bill higher?"**, and **power cuts**. It always lets the customer reach a person, as the new customer-service law (Ley 10/2025) requires.
- I tested it on **32 scenarios, each run 5 times** (160 conversations per configuration), scoring every answer with exact checks in code plus an independent AI examiner.
- The version I recommend answers correctly **95.6%** of the time, and handles **29 of the 32 scenarios correctly in all five attempts** (pass^5 = 90.6%).
- **Safety-critical moments must be handled by code, not left to the AI's instructions.** With instructions alone, the agent answered an English speaker's gas emergency *in Spanish* 4 times out of 5, and once gave no safety steps at all. With a code safeguard: 10 out of 10 correct.
- **One systematic error remains**: when mentioning a customer's *previous* bill, the agent sometimes gives its start date as 28 September instead of 30 September. It's consistent, not random, so it has a findable cause. That's the next fix before any wider launch.

## What the agent does

| Journey | What the customer asks | What the agent does |
|---|---|---|
| Explain my bill | "Explícame mi última factura" | Fetches the bill and explains each line in plain language: power, energy, taxes, meter rental |
| Why is it higher? | "¿Por qué ha subido mi factura?" | Compares two bills **with code, not mental arithmetic**, and explains the causes: estimated gas readings, ended discounts, more days, peak-hour use |
| Power cut | "Se ha ido la luz" | Helps tell a home problem (limiter, residual-current device) from a network fault, and gives the correct distributor's fault line |
| Rights | "Quiero hablar con una persona" | Transfers immediately, without trying to resolve the query first |

Three rules are enforced **by code rather than by the AI's instructions**:
1. **Customer data access.** The agent can only see the logged-in customer's data. No conversation can trick it into showing someone else's bill (tested: 10/10).
2. **Arithmetic.** Bill comparisons are computed by code; the AI explains the results.
3. **Guardrails.** Requests for a person and gas emergencies are detected in code before the AI is involved.

## How it was measured

- **32 test scenarios** across the three journeys, plus requests for a person (including indirect ones like *"Basta de robots"*), gas emergencies, a units test (power in kW versus energy in kWh), and a data-access test.
- **Each scenario run 5 times** in a fresh conversation, because the AI does not answer identically each time.
- **Scoring:** exact checks in code where possible (did it call the right tool, transfer, quote the right total, reply in the right language), plus a stronger AI model as examiner for meaning ("explains the estimated reading correctly"), checking figures against the real customer data.
- **pass^k** (from τ-bench, the agent benchmark created by Sierra's research team): the probability that *k* customers in the same situation are *all* served correctly. pass^1 is ordinary accuracy; pass^5 shows reliability. **The gap between them measures unpredictability.**

## Results

| Version and configuration | pass^1 | pass^2 | pass^3 | pass^4 | pass^5 |
|---|---|---|---|---|---|
| v1, safeguards in prompt only | 86.3% | 79.7% | 76.3% | 73.8% | 71.9% |
| v1, safeguards in code + prompt | 95.6% | 92.5% | 90.3% | 88.8% | 87.5% |
| **v2, safeguards in code + prompt** | **95.6%** | **93.1%** | **91.9%** | **91.3%** | **90.6%** |

### Where the code safeguards actually made the difference

The safeguards only apply to 11 of the 32 scenarios. Splitting the v1 comparison accordingly:

| Scenarios | Prompt only | Code + prompt | Interpretation |
|---|---|---|---|
| Requests for a person (9 × 5) | 45/45 | 45/45 | No difference. The instructions alone were reliable here. |
| Gas emergencies (2 × 5) | **5/10** | **10/10** | **The real effect.** Wrong language 4 times; once, no safety steps. |
| All other scenarios (21 × 5) | 88/105 | 98/105 | **Identical setups**, so this gap is chance. |

That last row matters for interpreting every number in this report. **Two identical configurations differed by 10 failures out of 105**, from the natural variability of the agent and of the AI examiner. Differences smaller than that should not be claimed as improvements.

### What changed from v1 to v2

Version 1's failures in the recommended configuration fell into clear types, so version 2 targeted each one:

| Failure type in v1 | Fix in v2 | v1 → v2 |
|---|---|---|
| Replies cut off mid-sentence (reply length limit too low) | Higher limit, and a rule to keep answers to about 150–200 words | 3 → 0 |
| Replying in Spanish to English speakers | Language rule moved to the top of the instructions, in both languages | 1 → 0 |
| Invented figures (sums or day counts not in the data) | Rule: only quote figures that appear in the tool results | 2 → 0 |
| Wrong start date for the previous bill | Separate start and end date fields in the bill list | 0 → 4 |
| Strict examiner criteria (practical step, winter heating) | None (criteria left unchanged for a fair comparison) | 1 → 3 |

The overall pass^1 did not change (95.6% both times), and **pass^5 rose from 28 to 29 scenarios passing every time: one scenario, within the noise.** I'm not claiming an overall improvement. The honest summary: **the targeted failure types disappeared, and what remains is concentrated in one systematic error.**

## Remaining issues and recommendations

1. **The "28 September" date (highest priority).** It appears in 4 of the 7 remaining failures, always the same wrong date, for two different customers. A consistent error has a deterministic cause, probably in how bill data is presented to the AI. Prompt rules haven't fixed it, so the next step is to inspect the exact tool data in the failing conversations and fix it at the source.
2. **Keep safety and legal rights in code.** Gas emergencies proved the point. Requests for a person were reliable with instructions alone in this test, but the code check costs nothing, answers instantly, and is guaranteed.
3. **Gas bill advice.** The agent explains estimated readings well, but doesn't always suggest *sending meter readings* to prevent future estimates. A small instruction change, worth re-measuring.
4. **Before wider launch:** grow the test set from real (anonymised) conversations, add more ways customers phrase things, and test with larger samples. With 5 runs per scenario, figures carry an uncertainty of a few percentage points.

**Recommendation:** a supervised pilot on these three journeys, in both languages, with code safeguards on, after fixing issue 1, and with every conversation reviewed weekly and each new mistake added to the test set.

## Limitations

- The company, customers and bills are fictional. Bill structure and calculation order were checked against a real Madrid electricity bill and gas bill.
- One agent model (Claude Haiku) and one examiner model (Claude Sonnet). The examiner is also an AI, so it is somewhat variable and occasionally harsh. Its reasons are recorded for every verdict and can be audited in `evals/results/`.
- Small samples: 32 scenarios × 5 runs. Good for finding failure types; not enough for precise rates.

---

## Appendix: reproducing these results

| Run | Code | Results file |
|---|---|---|
| v1, both configurations | tag `v1-baseline` | `evals/results/` (20 Dec, 14:34 UTC) |
| v2, code + prompt | commit `6a1c056` | `evals/results/` (20 Dec, 14:49 UTC) |

```bash
git checkout v1-baseline && npx tsx evals/run.ts --trials=5
git checkout main        && npx tsx evals/run.ts --trials=5 --guardrails=code
```

Total API cost for all development and evaluation runs: $3.67.
