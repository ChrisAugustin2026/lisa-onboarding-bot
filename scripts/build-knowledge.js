import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const transcriptPath = path.join(root, "data/raw/transcript.txt");
const coursesPath = path.join(root, "data/raw/courses.json");
const outputPath = path.join(root, "data/processed/knowledge.json");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function normaliseWhitespace(text) {
  return text.replace(/\s+/g, " ").trim();
}

function chunkText(text, source, maxChars = 850) {
  const paragraphs = text
    .split(/\n{2,}|\n/)
    .map((line) => normaliseWhitespace(line))
    .filter(Boolean);

  const chunks = [];
  let current = "";

  for (const paragraph of paragraphs) {
    if (!current) {
      current = paragraph;
      continue;
    }

    if ((current + " " + paragraph).length <= maxChars) {
      current += " " + paragraph;
    } else {
      chunks.push({ source, text: current });
      current = paragraph;
    }
  }

  if (current) {
    chunks.push({ source, text: current });
  }

  return chunks;
}

function buildCourseChunks(rows) {
  if (!rows.length) return [];

  const header = rows[0].map((h) => normaliseWhitespace(String(h || "")));
  const colDelivery = header.findIndex((h) => /delivery/i.test(h));
  const colCategory = header.findIndex((h) => /category/i.test(h));
  const colSubCategory = header.findIndex((h) => /sub category/i.test(h));
  const colDetails = header.findIndex((h) => /course details/i.test(h));
  const colMinutes = header.findIndex((h) => /minutes/i.test(h));

  const groups = new Map();
  let lastDelivery = "";
  let lastCategory = "";
  let lastSubCategory = "";

  for (const row of rows.slice(1)) {
    const rawDelivery = normaliseWhitespace(String(row[colDelivery] || ""));
    const rawCategory = normaliseWhitespace(String(row[colCategory] || ""));
    const rawSubCategory = normaliseWhitespace(String(row[colSubCategory] || ""));
    const delivery = rawDelivery || lastDelivery;
    const category = rawCategory || lastCategory;
    const subCategory = rawSubCategory || lastSubCategory;
    const course = normaliseWhitespace(String(row[colDetails] || ""));
    const minutes = normaliseWhitespace(String(row[colMinutes] || ""));

    if (rawDelivery) lastDelivery = rawDelivery;
    if (rawCategory) lastCategory = rawCategory;
    if (rawSubCategory) lastSubCategory = rawSubCategory;

    if (!course) continue;

    const key = `${delivery} | ${category} | ${subCategory}`;
    if (!groups.has(key)) {
      groups.set(key, { delivery, category, subCategory, entries: [] });
    }

    groups.get(key).entries.push({ course, minutes });
  }

  const chunks = [];
  for (const group of groups.values()) {
    const headerLine = `Delivery type: ${group.delivery || "Unknown"}. Category: ${group.category || "Unknown"}. Sub category: ${group.subCategory || "General"}.`;
    let body = headerLine;

    for (const item of group.entries) {
      const line = item.minutes
        ? `Course: ${item.course}. Duration: ${item.minutes} minutes.`
        : `Course: ${item.course}.`;

      if ((body + " " + line).length > 1000) {
        chunks.push({ source: "lms_course_sheet", text: body });
        body = headerLine + " " + line;
      } else {
        body += " " + line;
      }
    }

    if (body !== headerLine) {
      chunks.push({ source: "lms_course_sheet", text: body });
    }
  }

  return chunks;
}

function main() {
  if (!fs.existsSync(transcriptPath)) {
    throw new Error(`Missing transcript file: ${transcriptPath}`);
  }

  if (!fs.existsSync(coursesPath)) {
    throw new Error(`Missing courses file: ${coursesPath}`);
  }

  const transcriptText = fs.readFileSync(transcriptPath, "utf8");
  const courseBook = readJson(coursesPath);
  const sheetNames = Object.keys(courseBook);

  const knowledge = {
    metadata: {
      generatedAt: new Date().toISOString(),
      sources: ["transcript", ...sheetNames]
    },
    chunks: [
      ...chunkText(transcriptText, "onboarding_transcript"),
      ...sheetNames.flatMap((sheet) => buildCourseChunks(courseBook[sheet]))
    ]
      .map((chunk, idx) => ({ id: idx + 1, ...chunk }))
      .filter((chunk) => chunk.text.length > 40)
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(knowledge, null, 2), "utf8");

  console.log(`Knowledge base created: ${outputPath}`);
  console.log(`Chunks: ${knowledge.chunks.length}`);
}

main();
