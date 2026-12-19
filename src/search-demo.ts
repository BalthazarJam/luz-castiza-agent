// Try retrieval on its own:  npx tsx src/search-demo.ts "¿Por qué mi factura de gas es tan alta?"

import { search } from "./rag.js";

const question = process.argv.slice(2).join(" ") || "¿Qué es el término de potencia?";
console.log(`\nQuestion: ${question}\n`);

for (const { chunk, score } of await search(question)) {
  console.log(`${score.toFixed(3)}  ${chunk.title}`);
}
