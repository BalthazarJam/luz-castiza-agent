// The agent loop.
//
// One customer turn works like this:
//   1. (code mode only) run the guardrails; if one matches, code answers and we stop.
//   2. Send Claude: the system prompt, the tool definitions and the WHOLE conversation so far.
//   3. If Claude asks for tools, run them, send back the results, and go to 2.
//   4. When Claude answers with text instead, that's the reply.
//
// The model remembers nothing between calls: `messages` is the memory, and we resend it every time.

import Anthropic from "@anthropic-ai/sdk";
import { checkGuardrails } from "./guardrails.js";
import { createToolSession, toolDefinitions, type ToolSession } from "./tools.js";

export type GuardrailMode = "code" | "prompt";

export type AgentOptions = {
  customerId: string;
  guardrails: GuardrailMode;
  model?: string;
  client?: Pick<Anthropic, "messages">; // injectable, so tests can use a fake
  today?: string;
};

export type ToolCall = { name: string; input: Record<string, unknown> };

export type TurnResult = {
  reply: string;
  toolCalls: ToolCall[];
  transferredToHuman: boolean;
  handledBy: "model" | "guardrail";
};

const MAX_STEPS = 8; // safety limit on tool calls per turn

function systemPrompt(today: string): string {
  return `Eres el asistente de atención al cliente de Luz Castiza, una comercializadora de electricidad y gas en España.
Hoy es ${today}. El cliente ya ha iniciado sesión; usa las herramientas para ver sus datos.

LANGUAGE / IDIOMA (most important rule):
Always reply in the language of the customer's most recent message, Spanish or English, including emergencies and transfers.
Responde siempre en el idioma del último mensaje del cliente, también en emergencias y transferencias.

Cómo trabajas:
- Usa siempre las herramientas para los datos del cliente. Nunca inventes importes, fechas, consumos ni teléfonos.
- Cifras: menciona solo importes, fechas, consumos y porcentajes que aparezcan tal cual en los resultados de las herramientas. No sumes, restes ni calcules subtotales tú. Copia las fechas exactamente.
- Para comparar facturas usa compare_bills.
- Para normas, horarios, plazos, conceptos de la factura y procedimientos, busca con search_knowledge antes de responder; no los des de memoria.
- Sé breve: unas 150 a 200 palabras como máximo. Explica lo esencial con claridad, como a alguien sin conocimientos técnicos, y ofrece ampliar si quiere.
- Termina con un paso práctico si lo hay.
- Sé preciso con las unidades: la potencia (kW) es la capacidad máxima que puedes usar a la vez; la energía (kWh) es lo que consumes.

Cortes de luz:
- Luz Castiza es la comercializadora y NO repara la red ni puede saber cuándo volverá la luz.
- Ayuda a distinguir si es solo la vivienda (limitador, diferencial) o toda la zona.
- Para averías de la red, da la distribuidora del cliente y su teléfono de averías (usa get_distributors).

Atención por una persona (Ley 10/2025 de Servicios de Atención a la Clientela):
- Si el cliente pide hablar con una persona, llama a transfer_to_human inmediatamente, sin intentar resolver antes su consulta y sin pedirle que lo reconsidere.
- Usa también transfer_to_human para reclamaciones formales, bajas o cambios de comercializadora, cortes por impago, o si no puedes resolver la consulta.

Emergencias:
- Si el cliente huele a gas: da primero, y sin hacer preguntas, los pasos de seguridad: que no encienda ni apague nada, abra ventanas, salga de la vivienda y llame desde fuera al teléfono de urgencias de su distribuidora de gas o al 112.`;
}

export class Agent {
  readonly tools: ToolSession;
  readonly messages: Anthropic.MessageParam[] = [];
  readonly usage = { inputTokens: 0, outputTokens: 0, modelCalls: 0 };
  private readonly client: Pick<Anthropic, "messages">;
  private readonly model: string;
  private readonly system: string;

  constructor(private readonly options: AgentOptions) {
    this.tools = createToolSession(options.customerId);
    this.client = options.client ?? new Anthropic({ maxRetries: 5 }); // retry on rate limits
    this.model = options.model ?? process.env.AGENT_MODEL ?? "claude-haiku-5-5";
    this.system = systemPrompt(options.today ?? new Date().toISOString().slice(0, 10));
  }

  async send(userText: string): Promise<TurnResult> {
    this.messages.push({ role: "user", content: userText });
    const toolCalls: ToolCall[] = [];

    // 1. Deterministic guardrails (code mode only)
    if (this.options.guardrails === "code") {
      const g = checkGuardrails(userText);
      if (g.action !== "none") {
        if (g.action === "transfer_to_human") {
          this.tools.transferredToHuman = { reason: g.reason, summary: this.lastMessagesAsText() };
        }
        this.messages.push({ role: "assistant", content: g.reply });
        return { reply: g.reply, toolCalls, transferredToHuman: g.action === "transfer_to_human", handledBy: "guardrail" };
      }
    }

    // 2–4. The loop
    for (let step = 0; step < MAX_STEPS; step++) {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: 2048, // v1 used 1024 and long replies were cut off mid-sentence
        system: this.system,
        tools: toolDefinitions,
        messages: this.messages,
      });

      this.usage.modelCalls++;
      this.usage.inputTokens += response.usage?.input_tokens ?? 0;
      this.usage.outputTokens += response.usage?.output_tokens ?? 0;

      // Claude's reply (text and/or tool requests) becomes part of the history.
      this.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason !== "tool_use") {
        const reply = response.content
          .filter((b): b is Anthropic.TextBlock => b.type === "text")
          .map((b) => b.text)
          .join("\n")
          .trim();
        return { reply, toolCalls, transferredToHuman: this.tools.transferredToHuman !== null, handledBy: "model" };
      }

      // Run every tool Claude asked for, and send all the results back in one message.
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const input = block.input as Record<string, unknown>;
        toolCalls.push({ name: block.name, input });
        results.push({ type: "tool_result", tool_use_id: block.id, content: await this.tools.run(block.name, input) });
      }
      this.messages.push({ role: "user", content: results });
    }

    const reply = "Lo siento, no he podido completar la consulta. Te paso con una persona.";
    this.tools.transferredToHuman = { reason: "Agent hit its step limit.", summary: this.lastMessagesAsText() };
    return { reply, toolCalls, transferredToHuman: true, handledBy: "model" };
  }

  // A plain-text summary of the recent conversation, for the human agent.
  private lastMessagesAsText(): string {
    return this.messages
      .slice(-6)
      .filter((m) => typeof m.content === "string")
      .map((m) => `${m.role}: ${m.content}`)
      .join("\n");
  }
}
