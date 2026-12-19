// Retrieval: split the knowledge documents into chunks, turn each chunk into an
// embedding (a list of numbers that captures its meaning), and find the chunks
// whose meaning is closest to a customer's question.

import { readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";

const KNOWLEDGE_DIR = "data/knowledge";
const INDEX_FILE = "data/index.json"; // cache, so we only embed the documents once

// A small multilingual model that runs locally. E5 models expect a prefix:
// "passage: " for documents and "query: " for questions.
const MODEL = "Xenova/multilingual-e5-small";

export type Chunk = {
  id: string;        // e.g. "06-lecturas-estimadas-de-gas#2"
  source: string;    // file name
  title: string;     // document title + section heading
  text: string;
  embedding: number[];
};

// --- 1. Chunking: one chunk per "## " section, labelled with its document title ---

function chunkDocument(fileName: string, markdown: string): Omit<Chunk, "embedding">[] {
  const lines = markdown.split("\n");
  const docTitle = (lines.find((l) => l.startsWith("# ")) ?? fileName).replace(/^# /, "");

  const sections: { heading: string; body: string[] }[] = [];
  let current = { heading: "", body: [] as string[] }; // text before the first "##"

  for (const line of lines) {
    if (line.startsWith("# ")) continue;
    if (line.startsWith("## ")) {
      sections.push(current);
      current = { heading: line.replace(/^## /, ""), body: [] };
    } else {
      current.body.push(line);
    }
  }
  sections.push(current);

  return sections
    .filter((s) => s.body.join("").trim().length > 0)
    .map((s, i) => {
      const title = s.heading ? `${docTitle} > ${s.heading}` : docTitle;
      return {
        id: `${fileName.replace(/\.md$/, "")}#${i}`,
        source: fileName,
        title,
        text: `${title}\n\n${s.body.join("\n").trim()}`,
      };
    });
}

// --- 2. Embedding ---

let embedder: FeatureExtractionPipeline | null = null;

async function embed(text: string): Promise<number[]> {
  embedder ??= await pipeline("feature-extraction", MODEL, { dtype: "q8" });
  // mean pooling + normalisation gives one vector of length 1 per text
  const output = await embedder(text, { pooling: "mean", normalize: true });
  return Array.from(output.data as Float32Array);
}

// --- 3. Building (or loading) the index ---

let index: Chunk[] | null = null;

export async function loadIndex(): Promise<Chunk[]> {
  if (index) return index;

  if (existsSync(INDEX_FILE)) {
    index = JSON.parse(await readFile(INDEX_FILE, "utf8")) as Chunk[];
    return index;
  }

  const files = (await readdir(KNOWLEDGE_DIR))
    .filter((f) => /^\d+.*\.md$/.test(f)) // the numbered docs only, not REVIEW.md
    .sort();

  const chunks: Chunk[] = [];
  for (const file of files) {
    const markdown = await readFile(path.join(KNOWLEDGE_DIR, file), "utf8");
    for (const chunk of chunkDocument(file, markdown)) {
      chunks.push({ ...chunk, embedding: await embed(`passage: ${chunk.text}`) });
    }
  }

  await writeFile(INDEX_FILE, JSON.stringify(chunks));
  console.error(`Indexed ${chunks.length} chunks from ${files.length} documents.`);
  index = chunks;
  return index;
}

// --- 4. Search ---

// The vectors are normalised, so the dot product equals cosine similarity:
// 1 = same meaning, 0 = unrelated.
function similarity(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export async function search(question: string, k = 4) {
  const chunks = await loadIndex();
  const q = await embed(`query: ${question}`);
  return chunks
    .map((c) => ({ chunk: c, score: similarity(q, c.embedding) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}
