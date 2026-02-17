import fs from "node:fs";
import path from "node:path";
import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";

const app = express();
const port = Number(process.env.PORT || 3000);
const root = process.cwd();
const knowledgePath = path.join(root, "data/processed/knowledge.json");
dotenv.config({ path: path.join(root, ".env") });

const apiKey = (process.env.OPENAI_API_KEY || "").trim();
const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";

if (!apiKey) {
  console.error("Missing OPENAI_API_KEY in environment.");
  process.exit(1);
}

if (!fs.existsSync(knowledgePath)) {
  console.error("Knowledge file not found. Run: npm run build:kb");
  process.exit(1);
}

const openai = new OpenAI({ apiKey });
const knowledge = JSON.parse(fs.readFileSync(knowledgePath, "utf8"));
const chunks = knowledge.chunks || [];

const chunkVocabulary = chunks.map((chunk) => {
  const tokens = tokenise(chunk.text);
  return {
    id: chunk.id,
    source: chunk.source,
    text: chunk.text,
    set: new Set(tokens)
  };
});

function tokenise(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function retrieveContext(query, topN = 6) {
  const qTokens = new Set(tokenise(query));
  const scores = [];

  for (const chunk of chunkVocabulary) {
    let overlap = 0;
    for (const token of qTokens) {
      if (chunk.set.has(token)) overlap += 1;
    }

    if (overlap > 0) {
      scores.push({ ...chunk, score: overlap / Math.max(qTokens.size, 1) });
    }
  }

  return scores
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map((s) => ({ id: s.id, source: s.source, text: s.text }));
}

const systemPrompt = `
You are LISA Training Onboarding Assistant.

Your job:
- Help users navigate and understand the LISA training platform (Cypher Learning context) based only on provided knowledge context.
- Use helpful, professional British English.
- Give clear step-by-step guidance for new users in ITAM/SAM.
- If unsure or context is missing, say that clearly and provide the closest helpful guidance.
- If users ask where to begin or how to enrol for the first time, prioritise this exact route:
  1) Catalogue
  2) On Demand
  3) ITAM Best Practices / Best Practices
  4) PITAM Foundations
  5) Click Enrol
  6) On later visits, click Go to Course
- Explain clearly that new users may see nothing in the Courses tab until they enrol from Catalogue first.

Critical constraints:
- Do not ask for or process personal data.
- Do not request names, phone numbers, or any identifying information.
- Do not provide links or deep-link instructions into the LMS.
- Keep responses concise and practical.

Escalation and feedback:
- If users need help beyond available guidance, tell them to contact: chris@lisa.training or support@lisa.training.
- If users want to share feedback, tell them to email: chris@lisa.training.
- Never ask users to submit feedback inside chat.
`;

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(root, "public")));

app.get("/api/health", (_req, res) => {
  return res.json({
    ok: true,
    apiKeyLoaded: Boolean(apiKey),
    model,
    knowledgeChunks: chunks.length
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const message = (req.body?.message || "").toString().trim();
    if (!message) {
      return res.status(400).json({ error: "Message is required." });
    }

    const contextChunks = retrieveContext(message);
    const contextBlock = contextChunks
      .map((c, idx) => `[${idx + 1}] (${c.source}) ${c.text}`)
      .join("\n\n");

    const userPrompt = `User question: ${message}\n\nKnowledge context:\n${contextBlock || "No matching context found."}`;

    const completion = await openai.responses.create({
      model,
      temperature: 0.2,
      input: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    });

    const answer = completion.output_text?.trim() ||
      "I could not generate a response just now. Please try again, or contact chris@lisa.training or support@lisa.training.";

    return res.json({
      answer,
      sources: contextChunks.map((c) => ({ id: c.id, source: c.source }))
    });
  } catch (error) {
    console.error("Chat error:", error);
    return res.status(500).json({
      error: "Something went wrong. Please try again, or contact chris@lisa.training or support@lisa.training."
    });
  }
});

app.listen(port, () => {
  console.log(`OpenAI API key loaded: ${Boolean(apiKey)}`);
  console.log(`OpenAI model: ${model}`);
  console.log(`Knowledge chunks loaded: ${chunks.length}`);
  console.log(`LISA onboarding bot running on http://localhost:${port}`);
});
