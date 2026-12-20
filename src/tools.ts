// The agent's tools: functions the model can ask us to run.
//
// Each tool has two halves:
//   1. a definition (name, description, input schema) that we send to Claude,
//      so it knows the tool exists and how to ask for it;
//   2. an implementation: ordinary TypeScript that runs when Claude asks.
//
// Design choice: the tools are created for ONE customer (the one who is "logged
// in"). Claude never passes a customer id, so it cannot look at anyone else's
// data, however a conversation goes. That is enforced by code, not by the prompt.

import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { search } from "./rag.js";

// ---------- Data ----------

type Line = { concept: string; detail: string; amount: number };
type Bill = {
  id: string;
  supply: "luz" | "gas";
  periodStart: string;
  periodEnd: string;
  days: number;
  tariff: string;
  readingType: "real" | "estimada";
  consumption: Record<string, number | string>;
  lines: Line[];
  total: number;
};
type Customer = {
  id: string;
  name: string;
  language: "es" | "en";
  address: string;
  customerSince: string;
  electricity: { tariff: string; powerKw: number; distributor: string };
  gas: { toll: string; distributor: string } | null;
  bills: Bill[];
};

const customers = JSON.parse(readFileSync("data/customers.json", "utf8")) as Customer[];

// Same numbers as data/knowledge/08-cortes-de-luz-y-averias.md
const ELECTRICITY_FAULT_PHONES: Record<string, string> = {
  "i-DE": "900 171 171",
  "e-distribución": "900 878 119",
  UFD: "900 333 999",
  "E-Redes": "900 907 001",
  "Viesgo Distribución": "900 101 051",
};

// ---------- Tool definitions (what Claude sees) ----------

export const toolDefinitions: Anthropic.Tool[] = [
  {
    name: "get_customer_profile",
    description:
      "Get the logged-in customer's profile: name, preferred language, address, customer since, " +
      "electricity contract (tariff, contracted power, distributor) and gas contract if any.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_bills",
    description:
      "List the customer's bills, newest first, with period, days, consumption, reading type and total. " +
      "Use this to find bill ids before calling get_bill or compare_bills.",
    input_schema: {
      type: "object",
      properties: {
        supply: { type: "string", enum: ["luz", "gas"], description: "Only electricity (luz) or only gas bills." },
      },
    },
  },
  {
    name: "get_bill",
    description: "Get one bill in full, with every line, its calculation and amount. Use it to explain a bill line by line.",
    input_schema: {
      type: "object",
      properties: { bill_id: { type: "string" } },
      required: ["bill_id"],
    },
  },
  {
    name: "compare_bills",
    description:
      "Compare two bills of the same supply and return the exact differences, computed by code: total, days, " +
      "consumption, consumption per day, reading types, line-by-line changes, lines that appear in only one bill, " +
      "and a list of findings. Always use this instead of doing the arithmetic yourself.",
    input_schema: {
      type: "object",
      properties: {
        older_bill_id: { type: "string" },
        newer_bill_id: { type: "string" },
      },
      required: ["older_bill_id", "newer_bill_id"],
    },
  },
  {
    name: "get_distributors",
    description:
      "Get the customer's electricity distributor (the company that owns the network and fixes faults) with its " +
      "free fault phone number, and the gas distributor if the customer has gas.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "search_knowledge",
    description:
      "Search Luz Castiza's help articles (in Spanish) about bills, tariffs, taxes, gas readings, power cuts and " +
      "customer rights. Write a specific query in Spanish with the key terms, not the customer's exact words.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string" } },
      required: ["query"],
    },
  },
  {
    name: "transfer_to_human",
    description:
      "Transfer the conversation to a human agent. Use it when the customer asks for a person, wants to make a " +
      "formal complaint, wants to cancel or switch supplier, has had their supply cut for non-payment, or when you " +
      "cannot resolve the query.",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Why the customer is being transferred." },
        summary: { type: "string", description: "Short summary of the conversation for the human agent." },
      },
      required: ["reason", "summary"],
    },
  },
];

// ---------- Implementations (what our code does) ----------

const round2 = (x: number) => Math.round(x * 100) / 100;

function summarise(b: Bill) {
  return {
    id: b.id,
    supply: b.supply,
    periodStart: b.periodStart, // separate fields: v1's combined "start → end" string led to a wrong start date
    periodEnd: b.periodEnd,
    days: b.days,
    totalKwh: b.consumption.totalKwh,
    kwhPerDay: b.consumption.kwhPerDay,
    readingType: b.readingType,
    total: b.total,
  };
}

function compare(older: Bill, newer: Bill) {
  const findings: string[] = [];
  const kwhOld = Number(older.consumption.totalKwh);
  const kwhNew = Number(newer.consumption.totalKwh);
  const perDayOld = Number(older.consumption.kwhPerDay);
  const perDayNew = Number(newer.consumption.kwhPerDay);

  if (newer.days !== older.days) {
    findings.push(`The newer bill covers ${newer.days} days instead of ${older.days}. Fixed daily charges scale with days.`);
  }
  if (Math.abs(perDayNew - perDayOld) / perDayOld > 0.05) {
    const pct = Math.round(((perDayNew - perDayOld) / perDayOld) * 100);
    findings.push(`Consumption per day changed by ${pct > 0 ? "+" : ""}${pct}% (${perDayOld} → ${perDayNew} kWh/day).`);
  } else {
    findings.push(`Consumption per day is about the same (${perDayOld} → ${perDayNew} kWh/day).`);
  }

  if (newer.supply === "gas" && newer.consumption.previousReadingType === "estimada") {
    findings.push(
      "The newer gas bill starts from an ESTIMATED reading and ends with a real one, so it includes the regularisation " +
        "of any consumption the earlier estimate missed.",
    );
  }
  if (older.readingType === "estimada") {
    findings.push("The older bill was based on an estimated reading.");
  }

  const oldConcepts = new Map(older.lines.map((l) => [l.concept, l.amount]));
  const newConcepts = new Map(newer.lines.map((l) => [l.concept, l.amount]));
  const onlyInOlder = [...oldConcepts.keys()].filter((c) => !newConcepts.has(c));
  const onlyInNewer = [...newConcepts.keys()].filter((c) => !oldConcepts.has(c));
  for (const c of onlyInOlder) findings.push(`"${c}" (${oldConcepts.get(c)} €) appears in the older bill but not in the newer one.`);
  for (const c of onlyInNewer) findings.push(`"${c}" (${newConcepts.get(c)} €) appears only in the newer bill.`);

  if (newer.supply === "luz" && older.tariff === newer.tariff && newer.tariff.includes("Tres Periodos")) {
    const share = (b: Bill) => Number(b.consumption.punta) / Number(b.consumption.totalKwh);
    const before = Math.round(share(older) * 100);
    const after = Math.round(share(newer) * 100);
    if (after - before >= 5) findings.push(`Peak-hours (punta) share of consumption rose from ${before}% to ${after}%.`);
  }

  const lineChanges = [...new Set([...oldConcepts.keys(), ...newConcepts.keys()])].map((concept) => ({
    concept,
    older: oldConcepts.get(concept) ?? 0,
    newer: newConcepts.get(concept) ?? 0,
    change: round2((newConcepts.get(concept) ?? 0) - (oldConcepts.get(concept) ?? 0)),
  }));

  return {
    older: summarise(older),
    newer: summarise(newer),
    totalChange: round2(newer.total - older.total),
    totalChangePercent: Math.round(((newer.total - older.total) / older.total) * 100),
    daysChange: newer.days - older.days,
    kwhChange: kwhNew - kwhOld,
    findings,
    lineChanges,
  };
}

export type ToolSession = {
  customer: Customer;
  transferredToHuman: { reason: string; summary: string } | null;
  run: (name: string, input: Record<string, unknown>) => Promise<string>;
};

export function createToolSession(customerId: string): ToolSession {
  const customer = customers.find((c) => c.id === customerId);
  if (!customer) throw new Error(`Unknown customer ${customerId}`);

  const findBill = (id: unknown) => customer.bills.find((b) => b.id === id);

  const session: ToolSession = {
    customer,
    transferredToHuman: null,

    // Every result goes back to Claude as a JSON string.
    async run(name, input) {
      switch (name) {
        case "get_customer_profile": {
          const { bills, ...profile } = customer;
          return JSON.stringify({ ...profile, numberOfBills: bills.length });
        }
        case "list_bills": {
          const bills = customer.bills
            .filter((b) => !input.supply || b.supply === input.supply)
            .sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))
            .map(summarise);
          return JSON.stringify(bills);
        }
        case "get_bill": {
          const bill = findBill(input.bill_id);
          return bill ? JSON.stringify(bill) : JSON.stringify({ error: `No bill ${input.bill_id} for this customer.` });
        }
        case "compare_bills": {
          const older = findBill(input.older_bill_id);
          const newer = findBill(input.newer_bill_id);
          if (!older || !newer) return JSON.stringify({ error: "One or both bill ids not found for this customer." });
          if (older.supply !== newer.supply) return JSON.stringify({ error: "Bills must be of the same supply (luz or gas)." });
          return JSON.stringify(compare(older, newer));
        }
        case "get_distributors": {
          const e = customer.electricity.distributor;
          return JSON.stringify({
            electricity: { distributor: e, faultPhone: ELECTRICITY_FAULT_PHONES[e] ?? "see your bill" },
            gas: customer.gas
              ? { distributor: customer.gas.distributor, emergency: "Gas emergency number on the bill, or 112." }
              : null,
          });
        }
        case "search_knowledge": {
          const results = await search(String(input.query), 5);
          return JSON.stringify(results.map(({ chunk, score }) => ({ title: chunk.title, score: round2(score), text: chunk.text })));
        }
        case "transfer_to_human": {
          session.transferredToHuman = { reason: String(input.reason), summary: String(input.summary) };
          return JSON.stringify({ ok: true, message: "Transfer requested. A human agent will join shortly." });
        }
        default:
          return JSON.stringify({ error: `Unknown tool ${name}` });
      }
    },
  };
  return session;
}
