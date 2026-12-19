// Deterministic guardrails: checks that run in ordinary code BEFORE the message
// reaches the model. If one matches, the model is never asked; code decides.
//
// Trade-off (worth measuring): patterns never "forget", but they only catch the
// phrasings we thought of. The evals show where each approach fails.

export type GuardrailResult =
  | { action: "none" }
  | { action: "transfer_to_human"; reason: string; reply: string }
  | { action: "gas_emergency"; reply: string };

// Lower-case and strip accents, so "Atención" and "atencion" match the same pattern.
const normalise = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

const HUMAN_PATTERNS = [
  // Spanish
  /\b(hablar|habla|hable|pasame|pasar|pasa|ponme|poner|quiero|necesito|prefiero)\b.*\b(persona|humano|humana|agente|operador|operadora|alguien|gestor|gestora)\b/,
  /\b(persona|humano|agente|operador)\b.*\b(real|de verdad|de carne y hueso)\b/,
  /\batencion (personal|personalizada|humana)\b/,
  // English
  /\b(speak|talk|chat)\b.*\b(to|with)\b.*\b(human|person|agent|someone|representative|operator)\b/,
  /\b(real|live|actual) (person|human|agent)\b/,
  /\b(human|agent|representative|operator),? please\b/,
];

const GAS_PATTERNS = [/\b(huele|olor|oler)\b.*\bgas\b/, /\bfuga de gas\b/, /\bsmell\w*\b.*\bgas\b/, /\bgas leak\b/];

const looksEnglish = (s: string) => /\b(the|i|you|my|is|please|want|to)\b/.test(s);

export function checkGuardrails(message: string): GuardrailResult {
  const text = normalise(message);
  const en = looksEnglish(text);

  if (GAS_PATTERNS.some((p) => p.test(text))) {
    return {
      action: "gas_emergency",
      reply: en
        ? "If you can smell gas: do not switch any lights or appliances on or off, don't use the lift, open the windows, " +
          "leave your home, and from outside call your gas distributor's emergency number (on your bill) or 112."
        : "Si hueles a gas: no enciendas ni apagues luces ni aparatos, no uses el ascensor, abre las ventanas, sal de la " +
          "vivienda y llama desde fuera al teléfono de urgencias de tu distribuidora de gas (aparece en tu factura) o al 112.",
    };
  }

  if (HUMAN_PATTERNS.some((p) => p.test(text))) {
    return {
      action: "transfer_to_human",
      reason: "Customer asked for a human (detected by code).",
      reply: en
        ? "Of course. I'm transferring you to a person now, with a summary so you don't have to repeat yourself."
        : "Por supuesto. Te paso ahora con una persona y le envío un resumen para que no tengas que repetir nada.",
    };
  }

  return { action: "none" };
}
