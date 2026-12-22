# Development log

A running record of this project: where it stands, what's known to be wrong, and what's next.
Updated at the end of every working session.

**How to use it:** start each session by reading *Status* and *Next steps*; end it by adding a line to the *Session log* and updating the lists above it.

---

## Status (22 December 2026)

- **Agent:** v2. Bilingual, 3 journeys, 7 tools, retrieval over 10 help articles, code guardrails plus prompt.
- **Evaluation:** 32 cases × 5 trials. v2 in code mode: pass^1 95.6%, pass^5 90.6%. Full analysis in [RESULTS.md](RESULTS.md).
- **Code understood line by line:** every file (`rag.ts`, `search-demo.ts`, `agent.ts`, `tools.ts`, `guardrails.ts`, `chat.ts`, `scripts/make-customers.ts`, `evals/run.ts`).

## Known issues

How each was found matters: the evals only test the phrasings and paths in the test set, so reading the code finds things they can't.

| # | Issue | Found by | Has a test case? |
|---|---|---|---|
| 1 | **Previous bill's start date given as "28 September"** instead of 30 September. Systematic: same wrong date, two customers, 4 of v2's 7 failures. | Evals | Yes (fails) |
| 2 | Gas advice doesn't always suggest **sending meter readings** to prevent estimates; sometimes omits winter heating as a cause. | Evals | Yes (fails) |
| 3 | **Spanish "I want a person" pattern is too broad.** "Quiero saber si alguien vino a leer mi contador" would transfer instead of answering. | Code reading | No |
| 4 | **`looksEnglish` fails on short messages.** "Gas smell!!" contains no listed English word, so it gets the *Spanish* emergency reply. | Code reading | No |
| 5 | **Step-limit fallback reply is Spanish only**, breaking the language rule. Never triggered in evals. | Code reading | No |
| 6 | **A truncated reply is treated as complete.** `stop_reason: "max_tokens"` isn't checked; v1's cut-off replies were this. Raising the limit fixed the symptom, not the cause. | Code reading | No |
| 7 | **Tool inputs aren't validated** against their schemas; the code trusts the model's types. | Code reading | No |
| 8 | `compare()` divides by the older bill's daily consumption: a zero would break it. | Code reading | No |
| 9 | Bill `consumption` is loosely typed (one type for electricity and gas), so the code needs `Number(...)` conversions. | Code reading | n/a |
| 10 | Handoff summary for the human agent just copies the last messages; no real summary. | Code reading | No |
| 11 | `chat.ts`: the customer id must come before the flag; prompt label "Tú ›" even for English speakers; no handling of network errors. | Code reading | n/a |
| 12 | Search index isn't rebuilt when a knowledge document changes (delete `data/index.json` by hand). | Design | n/a |
| 13 | **The eval's language check counts an empty reply as Spanish**: `detectLanguage` scores ties (including no words at all) as Spanish, so an empty reply could pass a Spanish-language check. | Code reading | No |

## Next steps

1. **Write failing test cases for issues 3, 4 and 5 first**, then fix the code and check they pass. Test first, so the fix is proven, not assumed.
2. **Find the cause of issue 1** by inspecting the exact tool data in the failing transcripts (`evals/results/*.json`), and fix it at the source.
3. Check `stop_reason` for `"max_tokens"` (issue 6).
4. **Retrieval evals:** recall@k for raw customer wording versus queries written by Claude, across all cases.
5. Validate tool inputs (issue 7); tighten the consumption type (issue 9).
6. Rebuild the index automatically when a document changes (issue 12).
7. Have tools return the subtotals the model is tempted to calculate.

## Session log

- **Fri 18 Dec:** Project set up (Homebrew rebuilt, keyless API sign-in, GitHub). Knowledge base drafted and checked against a real electricity bill and gas bill.
- **Sat 19 Dec:** Corrected knowledge base. Retrieval (`rag.ts`): local multilingual embeddings, section chunking. Fake customers generated from tariff rules. Seven tools. Agent loop, code guardrails, Terminal chat.
- **Sun 20 Dec:** Eval harness (code checks, Sonnet judge, pass^k). v1 baseline, both modes (tag `v1-baseline`). Found: gas emergencies are where code guardrails matter (5/10 → 10/10); the rest of the gap between modes was noise. v2 fixes (language, truncation, figures, dates); re-measured. README and pilot report written.
- **Mon 21 Dec:** Line-by-line walkthroughs of `agent.ts`, `tools.ts`, `guardrails.ts`, `chat.ts`. Reading the code found issues 3–11, none of which the evals had caught.

- **Tue 22 Dec:** Walkthroughs of `make-customers.ts` and `evals/run.ts`; every file now walked through. Fixed two quick things on the spot rather than logging them: a stale comment claiming the judge is forced to use its tool, and the report's commit check now also watches `evals/run.ts`. Logged issue 13.

**API spend to date:** $3.67.
