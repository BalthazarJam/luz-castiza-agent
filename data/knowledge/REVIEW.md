# Knowledge base: review checklist

Ten documents in Spanish, written for the fictional retailer Luz Castiza. Two kinds of content are mixed in them, and they need different checks.

Last checked against a real regulated electricity bill (PVPC, 2.0TD) and gas bill (TUR 2, RL.2) from Madrid, December 2026.

## Real-world facts (the agent will repeat these to customers)

| # | Claim | Doc | Status |
|---|---|---|---|
| 1 | 2.0TD energy periods: punta 10–14 and 18–22, llano 8–10, 14–18, 22–24, valle 0–8 plus weekends and national holidays | 03 | Period names P1/P2/P3 confirmed by bill. Hours not printed on the bill: still unverified. |
| 2 | Two power periods (P1 punta+llano, P2 valle) under 2.0TD | 02, 03 | ✓ Confirmed by bill. |
| 3 | Gas access tolls RL.1 ≤5,000 kWh/yr, RL.2 5,000–15,000, RL.3 15,000–50,000 | 05 | RL.2 exists (bill). Thresholds not printed: still unverified. |
| 4 | Gas conversion factor typically 10.5–11 kWh per m³ | 05 | ✓ Corrected. Bill shows 10.571 kWh/m³. |
| 5 | Household gas meters mostly mechanical; read every 2 months; estimates regularised later | 05, 06 | ✓ Bill: 63-day period, current reading estimated, previous real. |
| 6 | Network faults go to the distributor, not the retailer | 08 | ✓ Bill lists distributor (UFD) for "Averías y Urgencias". |
| 7 | Distributor fault phone numbers | 08 | UFD 900 333 999 ✓ confirmed by bill. Others: one aggregator, verify. |
| 8 | Planned cuts notified at least 48 hours ahead | 08 | One aggregator. Verify. |
| 9 | Retailer processes damage claims against the distributor | 08 | Medium confidence. Verify. |
| 10 | Bono social only on PVPC, only via reference retailers | 04 | Consistent with bill's consumer information. |
| 11 | "Financiación del bono social" line appears on all bills | 04 | ✓ Corrected: present on regulated bill too. |
| 12 | Price/condition changes notified ≥1 month ahead; customer can leave without penalty | 07, 09 | Not on bill. Verify. |
| 13 | Ley 10/2025: right to a human; 95% of personalised-attention requests answered in under 3 minutes on average | 10 | Notarios y Registradores summary; La Moncloa. |
| 14 | Ley 10/2025: complaints about undue charges resolved within 5 days | 07 | La Moncloa. Verify against BOE text. |

## Corrections made after checking the bills

- **Electricity tax base includes the bono social financing** (04, 01). Bill: 5.11269632% on €52.92 = power €8.55 + energy €43.93 + bono social €0.44. Worked example now in doc 04.
- **Power is priced per kW per year, prorated by days** (02, 01, 09), not per kW per day.
- **Day counting**: first day of the period excluded, last day included (02).
- **Prices can change mid-period**; the bill splits that term into two parts (05, 07).

## Fictional Luz Castiza policies (invented, but should be internally consistent)

- All prices and the three tariffs (doc 09).
- 10% welcome discount for 12 months (09, 07).
- Free tariff switch once every 12 months (09).
- Gas reading submission window: last 7 days of the billing period (06).
- Cases that always go to a human (10).

## Deliberately left out

- Exact tax rates and meter rental amounts in the explanations. These change by law; the agent should read the actual amounts from the customer's bill (a tool), not from the knowledge base. (Doc 04's worked example uses real numbers only to show the order of calculation.)
