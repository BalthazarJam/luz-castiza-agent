// Try the tools on their own, without Claude:
//   npx tsx src/tools-demo.ts            (all tools except search)
//   npx tsx src/tools-demo.ts --search   (includes search_knowledge)

import { createToolSession } from "./tools.js";

const show = async (label: string, run: () => Promise<string>) => {
  console.log(`\n=== ${label} ===`);
  console.log(JSON.stringify(JSON.parse(await run()), null, 2));
};

const ana = createToolSession("C001");
await show("C001 list_bills (gas)", () => ana.run("list_bills", { supply: "gas" }));
await show("C001 compare_bills: estimated vs real gas", () =>
  ana.run("compare_bills", { older_bill_id: "C001-G-2610", newer_bill_id: "C001-G-2612" }),
);
await show("C001 get_distributors", () => ana.run("get_distributors", {}));

const luis = createToolSession("C002");
await show("C002 compare_bills: discount ended, more peak use", () =>
  luis.run("compare_bills", { older_bill_id: "C002-L-2611", newer_bill_id: "C002-L-2612" }),
);

// Code-enforced scoping: Luis cannot see Ana's bill.
await show("C002 tries to read C001's bill", () => luis.run("get_bill", { bill_id: "C001-G-2612" }));

if (process.argv.includes("--search")) {
  await show("search_knowledge", () => ana.run("search_knowledge", { query: "factura gas lectura estimada regularización invierno" }));
}
