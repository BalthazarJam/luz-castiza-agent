// Chat with the agent in the Terminal, as one of the fake customers.
//   npx tsx src/chat.ts C001                     (guardrails in code, the default)
//   npx tsx src/chat.ts C002 --guardrails=prompt (guardrails only in the prompt)
// Type "exit" to finish.

import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { Agent, type GuardrailMode } from "./agent.js";

const customerId = process.argv[2] ?? "C001";
const mode: GuardrailMode = process.argv.includes("--guardrails=prompt") ? "prompt" : "code";

const agent = new Agent({ customerId, guardrails: mode });
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`; // grey text in the Terminal

console.log(`\nLuz Castiza · logged in as ${agent.tools.customer.name} (${customerId}) · guardrails: ${mode}`);
console.log(dim('Type "exit" to finish.\n'));

const rl = readline.createInterface({ input, output });

while (true) {
  const text = (await rl.question("Tú › ")).trim();
  if (!text) continue;
  if (text.toLowerCase() === "exit") break;

  const turn = await agent.send(text);
  for (const call of turn.toolCalls) console.log(dim(`   ↳ ${call.name}(${JSON.stringify(call.input)})`));
  if (turn.handledBy === "guardrail") console.log(dim("   ↳ handled by guardrail (code), model not called"));
  console.log(`\nLuz Castiza › ${turn.reply}\n`);

  if (turn.transferredToHuman) {
    console.log(dim("[Conversation transferred to a human agent.]\n"));
    break;
  }
}

rl.close();
