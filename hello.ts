import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic(); // finds your `ant auth login` sign-in by itself

const reply = await client.messages.create({
  model: "claude-haiku-5-5",
  max_tokens: 300,
  messages: [
    { role: "user", content: "Explícame en una frase qué es el término de potencia en una factura de luz." },
  ],
});

console.log(reply.content);