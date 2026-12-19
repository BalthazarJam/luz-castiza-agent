// Generates data/customers.json: fake Luz Castiza customers with bills that add up.
// Every amount is computed from the tariff rules below (the same ones as in
// data/knowledge/09-tarifas-de-luz-castiza.md), so nothing is typed in by hand.
//
// Run:  npx tsx scripts/make-customers.ts

import { writeFile } from "node:fs/promises";

// ---------- Rules (fictional retailer, realistic structure) ----------

const ELECTRICITY = {
  powerP1PerKwYear: 31.0,
  powerP2PerKwYear: 4.4,
  energy: {
    "Castiza Estable": { punta: 0.14, llano: 0.14, valle: 0.14 },
    "Castiza Tres Periodos": { punta: 0.195, llano: 0.13, valle: 0.085 },
  },
  welcomeDiscount: 0.1,            // 10% off the energy term for 12 months
  bonoSocialPerDay: 0.0244,
  meterRentalPerDay: 0.0267,
  electricityTaxRate: 0.0511269632,
  vatRate: 0.21,
};

const GAS = {
  fixedPerDay: { "RL.1": 0.22, "RL.2": 0.38 } as Record<string, number>,
  variablePerKwh: 0.072,
  hydrocarbonTaxPerKwh: 0.00234,
  meterRentalPerDay: 0.0204,
  vatRate: 0.21,
};

// ---------- Helpers ----------

const round2 = (x: number) => Math.round(x * 100) / 100;
const eur = (x: number) => x.toFixed(2).replace(".", ",") + " €";
const num = (x: number, d = 2) => x.toFixed(d).replace(".", ",");

// Days in a billing period: first day excluded, last day included.
function days(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000);
}

type Line = { concept: string; detail: string; amount: number };

function finish(lines: Line[], vatRate: number) {
  const base = round2(lines.reduce((s, l) => s + l.amount, 0));
  const vat = round2(base * vatRate);
  return {
    lines: [...lines, { concept: "IVA", detail: `${num(vatRate * 100, 0)} % sobre ${eur(base)}`, amount: vat }],
    total: round2(base + vat),
  };
}

// ---------- Bill builders ----------

type ElecInput = {
  id: string;
  start: string;
  end: string;
  tariff: keyof typeof ELECTRICITY.energy;
  powerKw: number;
  kwh: { punta: number; llano: number; valle: number };
  welcomeDiscount: boolean;
};

function electricityBill(b: ElecInput) {
  const d = days(b.start, b.end);
  const p = ELECTRICITY.energy[b.tariff];
  const lines: Line[] = [];

  const p1 = round2(b.powerKw * ELECTRICITY.powerP1PerKwYear * d / 365);
  const p2 = round2(b.powerKw * ELECTRICITY.powerP2PerKwYear * d / 365);
  lines.push({ concept: "Término de potencia P1", detail: `${num(b.powerKw)} kW × ${num(ELECTRICITY.powerP1PerKwYear)} €/kW año × ${d}/365`, amount: p1 });
  lines.push({ concept: "Término de potencia P2", detail: `${num(b.powerKw)} kW × ${num(ELECTRICITY.powerP2PerKwYear)} €/kW año × ${d}/365`, amount: p2 });

  let energy = 0;
  for (const period of ["punta", "llano", "valle"] as const) {
    const amount = round2(b.kwh[period] * p[period]);
    energy += amount;
    lines.push({ concept: `Energía ${period}`, detail: `${b.kwh[period]} kWh × ${num(p[period], 3)} €/kWh`, amount });
  }

  let discount = 0;
  if (b.welcomeDiscount) {
    discount = -round2(energy * ELECTRICITY.welcomeDiscount);
    lines.push({ concept: "Descuento de bienvenida", detail: `10 % sobre la energía (${eur(energy)})`, amount: discount });
  }

  const bono = round2(ELECTRICITY.bonoSocialPerDay * d);
  lines.push({ concept: "Financiación del bono social", detail: `${d} días × ${num(ELECTRICITY.bonoSocialPerDay, 4)} €/día`, amount: bono });

  const taxBase = round2(p1 + p2 + energy + discount + bono);
  const tax = round2(taxBase * ELECTRICITY.electricityTaxRate);
  lines.push({ concept: "Impuesto sobre la electricidad", detail: `5,11269632 % sobre ${eur(taxBase)}`, amount: tax });

  const meter = round2(ELECTRICITY.meterRentalPerDay * d);
  lines.push({ concept: "Alquiler del equipo de medida", detail: `${d} días × ${num(ELECTRICITY.meterRentalPerDay, 4)} €/día`, amount: meter });

  const totalKwh = b.kwh.punta + b.kwh.llano + b.kwh.valle;
  return {
    id: b.id,
    supply: "luz" as const,
    periodStart: b.start,
    periodEnd: b.end,
    days: d,
    tariff: b.tariff,
    readingType: "real" as const,
    consumption: { ...b.kwh, totalKwh, kwhPerDay: round2(totalKwh / d) },
    ...finish(lines, ELECTRICITY.vatRate),
  };
}

type GasInput = {
  id: string;
  start: string;
  end: string;
  toll: "RL.1" | "RL.2";
  previousReadingM3: number;
  currentReadingM3: number;
  readingType: "real" | "estimada";
  previousReadingType: "real" | "estimada";
  conversionFactor: number;
};

function gasBill(b: GasInput) {
  const d = days(b.start, b.end);
  const m3 = b.currentReadingM3 - b.previousReadingM3;
  const kwh = Math.round(m3 * b.conversionFactor);
  const lines: Line[] = [];

  const fixed = round2(GAS.fixedPerDay[b.toll] * d);
  lines.push({ concept: "Término fijo", detail: `${d} días × ${num(GAS.fixedPerDay[b.toll])} €/día (peaje ${b.toll})`, amount: fixed });

  const variable = round2(kwh * GAS.variablePerKwh);
  lines.push({ concept: "Término variable", detail: `${kwh} kWh × ${num(GAS.variablePerKwh, 3)} €/kWh`, amount: variable });

  const tax = round2(kwh * GAS.hydrocarbonTaxPerKwh);
  lines.push({ concept: "Impuesto especial sobre hidrocarburos", detail: `${kwh} kWh × ${num(GAS.hydrocarbonTaxPerKwh, 5)} €/kWh`, amount: tax });

  const meter = round2(GAS.meterRentalPerDay * d);
  lines.push({ concept: "Alquiler del contador", detail: `${d} días × ${num(GAS.meterRentalPerDay, 4)} €/día`, amount: meter });

  return {
    id: b.id,
    supply: "gas" as const,
    periodStart: b.start,
    periodEnd: b.end,
    days: d,
    tariff: "Castiza Gas",
    readingType: b.readingType,
    consumption: {
      previousReadingM3: b.previousReadingM3,
      previousReadingType: b.previousReadingType,
      currentReadingM3: b.currentReadingM3,
      m3,
      conversionFactor: b.conversionFactor,
      totalKwh: kwh,
      kwhPerDay: round2(kwh / d),
    },
    ...finish(lines, GAS.vatRate),
  };
}

// ---------- The customers ----------
// Each one is built around a journey the agent must handle.

const customers = [
  {
    // Journey 2: low estimated gas bill, then a real reading in winter.
    id: "C001",
    name: "Ana García López",
    language: "es",
    address: "Calle de Santa Engracia, Chamberí, Madrid",
    customerSince: "2023-03-01",
    electricity: { tariff: "Castiza Estable", powerKw: 4.6, distributor: "UFD" },
    gas: { toll: "RL.2", distributor: "Madrileña Red de Gas" },
    bills: [
      electricityBill({ id: "C001-L-2610", start: "2026-09-30", end: "2026-10-31", tariff: "Castiza Estable", powerKw: 4.6, kwh: { punta: 58, llano: 66, valle: 104 }, welcomeDiscount: false }),
      electricityBill({ id: "C001-L-2611", start: "2026-10-31", end: "2026-11-30", tariff: "Castiza Estable", powerKw: 4.6, kwh: { punta: 64, llano: 71, valle: 112 }, welcomeDiscount: false }),
      gasBill({ id: "C001-G-2608", start: "2026-06-15", end: "2026-08-15", toll: "RL.2", previousReadingM3: 4520, currentReadingM3: 4555, readingType: "real", previousReadingType: "real", conversionFactor: 10.62 }),
      gasBill({ id: "C001-G-2610", start: "2026-08-15", end: "2026-10-15", toll: "RL.2", previousReadingM3: 4555, currentReadingM3: 4580, readingType: "estimada", previousReadingType: "real", conversionFactor: 10.58 }),
      gasBill({ id: "C001-G-2612", start: "2026-10-15", end: "2026-12-15", toll: "RL.2", previousReadingM3: 4580, currentReadingM3: 4690, readingType: "real", previousReadingType: "estimada", conversionFactor: 10.57 }),
    ],
  },
  {
    // Journey 2: welcome discount ended, and more use at peak hours.
    id: "C002",
    name: "Luis Martín Pérez",
    language: "es",
    address: "Avenida de la Albufera, Puente de Vallecas, Madrid",
    customerSince: "2025-11-16",
    electricity: { tariff: "Castiza Tres Periodos", powerKw: 5.75, distributor: "i-DE" },
    gas: null,
    bills: [
      electricityBill({ id: "C002-L-2611", start: "2026-10-16", end: "2026-11-16", tariff: "Castiza Tres Periodos", powerKw: 5.75, kwh: { punta: 72, llano: 88, valle: 160 }, welcomeDiscount: true }),
      electricityBill({ id: "C002-L-2612", start: "2026-11-16", end: "2026-12-16", tariff: "Castiza Tres Periodos", powerKw: 5.75, kwh: { punta: 118, llano: 96, valle: 150 }, welcomeDiscount: false }),
    ],
  },
  {
    // Journey 3: power cuts. Low contracted power, so the limiter can trip.
    id: "C003",
    name: "Carmen Ruiz Navarro",
    language: "es",
    address: "Calle del Arroyo Fontarrón, Moratalaz, Madrid",
    customerSince: "2021-06-10",
    electricity: { tariff: "Castiza Estable", powerKw: 3.45, distributor: "i-DE" },
    gas: null,
    bills: [
      electricityBill({ id: "C003-L-2610", start: "2026-09-30", end: "2026-10-31", tariff: "Castiza Estable", powerKw: 3.45, kwh: { punta: 41, llano: 47, valle: 79 }, welcomeDiscount: false }),
      electricityBill({ id: "C003-L-2611", start: "2026-10-31", end: "2026-11-30", tariff: "Castiza Estable", powerKw: 3.45, kwh: { punta: 44, llano: 50, valle: 83 }, welcomeDiscount: false }),
    ],
  },
  {
    // Journeys 1 and 2 in English: a longer billing period, same daily use.
    id: "C004",
    name: "James Taylor",
    language: "en",
    address: "Calle del Espíritu Santo, Malasaña, Madrid",
    customerSince: "2024-09-02",
    electricity: { tariff: "Castiza Estable", powerKw: 4.6, distributor: "e-distribución" },
    gas: { toll: "RL.1", distributor: "Nedgia Madrid" },
    bills: [
      electricityBill({ id: "C004-L-2610", start: "2026-09-30", end: "2026-10-28", tariff: "Castiza Estable", powerKw: 4.6, kwh: { punta: 50, llano: 56, valle: 90 }, welcomeDiscount: false }),
      electricityBill({ id: "C004-L-2612", start: "2026-10-28", end: "2026-11-30", tariff: "Castiza Estable", powerKw: 4.6, kwh: { punta: 59, llano: 66, valle: 106 }, welcomeDiscount: false }),
      gasBill({ id: "C004-G-2611", start: "2026-09-10", end: "2026-11-10", toll: "RL.1", previousReadingM3: 1210, currentReadingM3: 1238, readingType: "real", previousReadingType: "real", conversionFactor: 10.6 }),
    ],
  },
];

await writeFile("data/customers.json", JSON.stringify(customers, null, 2));

for (const c of customers) {
  console.log(`${c.id} ${c.name}`);
  for (const b of c.bills) {
    console.log(`   ${b.id}  ${b.supply}  ${b.periodStart} → ${b.periodEnd}  ${b.days} días  ${b.consumption.totalKwh} kWh  ${b.readingType}  total ${eur(b.total)}`);
  }
}
