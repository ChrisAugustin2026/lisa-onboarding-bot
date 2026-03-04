import fs from "node:fs";
import path from "node:path";
import mammoth from "mammoth";
import xlsx from "xlsx";
import { PDFParse } from "pdf-parse";

const root = process.cwd();
const kbDir = path.join(root, "data/kb");
const rawDir = path.join(root, "data/raw");
const outputPath = path.join(root, "data/processed/knowledge.json");

const paths = {
  updatedTranscript: path.join(kbDir, "Updated Transcript.docx"),
  fallbackTranscript: path.join(kbDir, "Dante AI - Transcript.docx"),
  cataloguePdf: path.join(kbDir, "LISA Course Catalogue 2026 (1).pdf"),
  courseSheet: path.join(kbDir, "LMS_Course_sheet_Corrected.xlsx"),
  transcript: path.join(rawDir, "transcript.txt"),
  transcriptUpdated: path.join(rawDir, "transcript_updated.txt"),
  transcriptFallback: path.join(rawDir, "transcript_fallback.txt"),
  catalogueText: path.join(rawDir, "catalogue.txt"),
  coursesJson: path.join(rawDir, "courses.json")
};

function normaliseWhitespace(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function chunkText(text, source, maxChars = 900) {
  const paragraphs = String(text || "")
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

function ensureInputFiles() {
  const required = [
    paths.updatedTranscript,
    paths.fallbackTranscript,
    paths.cataloguePdf,
    paths.courseSheet
  ];

  for (const filePath of required) {
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing input file: ${filePath}`);
    }
  }
}

async function extractDocxText(filePath) {
  const result = await mammoth.extractRawText({ path: filePath });
  return result.value || "";
}

async function extractPdfText(filePath) {
  const parser = new PDFParse({ data: fs.readFileSync(filePath) });
  try {
    const result = await parser.getText();
    return result.text || "";
  } finally {
    await parser.destroy();
  }
}

function readCourseWorkbook(filePath) {
  const workbook = xlsx.readFile(filePath);
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) {
    throw new Error("No sheets found in course workbook.");
  }

  const rows = xlsx.utils.sheet_to_json(workbook.Sheets[firstSheet], {
    header: 1,
    defval: ""
  });

  const book = {
    "LMS Courses": rows
  };

  return { rows, book };
}

function buildCourseChunks(rows) {
  if (!rows.length) return [];

  const header = rows[0].map((h) => normaliseWhitespace(h).toLowerCase());
  const colDelivery = header.findIndex((h) => /delivery/.test(h));
  const colCategory = header.findIndex((h) => /^category$/.test(h));
  const colSubCategory = header.findIndex((h) => /sub\s*category/.test(h));
  const colDetails = header.findIndex((h) => /course\s*details/.test(h));
  const colMinutes = header.findIndex((h) => /minutes/.test(h));

  const groups = new Map();
  let lastDelivery = "";
  let lastCategory = "";
  let lastSubCategory = "";

  for (const row of rows.slice(1)) {
    const rawDelivery = normaliseWhitespace(row[colDelivery]);
    const rawCategory = normaliseWhitespace(row[colCategory]);
    const rawSubCategory = normaliseWhitespace(row[colSubCategory]);
    const delivery = rawDelivery || lastDelivery;
    const category = rawCategory || lastCategory;
    const subCategory = rawSubCategory || lastSubCategory;
    const course = normaliseWhitespace(row[colDetails]);
    const minutes = normaliseWhitespace(row[colMinutes]);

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

async function main() {
  ensureInputFiles();

  const [updatedTranscript, fallbackTranscript, catalogueText] = await Promise.all([
    extractDocxText(paths.updatedTranscript),
    extractDocxText(paths.fallbackTranscript),
    extractPdfText(paths.cataloguePdf)
  ]);

  const { rows, book } = readCourseWorkbook(paths.courseSheet);

  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  fs.writeFileSync(paths.transcriptUpdated, updatedTranscript, "utf8");
  fs.writeFileSync(paths.transcriptFallback, fallbackTranscript, "utf8");
  fs.writeFileSync(paths.transcript, updatedTranscript, "utf8");
  fs.writeFileSync(paths.catalogueText, catalogueText, "utf8");
  fs.writeFileSync(paths.coursesJson, JSON.stringify(book, null, 2), "utf8");

  const knowledge = {
    metadata: {
      generatedAt: new Date().toISOString(),
      sourcePriority: ["updated_transcript", "lms_course_sheet", "catalogue_pdf", "fallback_transcript"],
      sources: [
        "Updated Transcript.docx",
        "Dante AI - Transcript.docx",
        "LMS_Course_sheet_Corrected.xlsx",
        "LISA Course Catalogue 2026 (1).pdf"
      ]
    },
    chunks: [
      ...chunkText(updatedTranscript, "updated_transcript"),
      ...buildCourseChunks(rows),
      ...chunkText(catalogueText, "catalogue_pdf"),
      ...chunkText(fallbackTranscript, "fallback_transcript")
    ]
      .map((chunk, idx) => ({ id: idx + 1, ...chunk }))
      .filter((chunk) => chunk.text.length > 40)
  };

  fs.writeFileSync(outputPath, JSON.stringify(knowledge, null, 2), "utf8");

  const counts = knowledge.chunks.reduce((acc, chunk) => {
    acc[chunk.source] = (acc[chunk.source] || 0) + 1;
    return acc;
  }, {});

  console.log(`Knowledge base created: ${outputPath}`);
  console.log(`Total chunks: ${knowledge.chunks.length}`);
  console.log("Chunks by source:", counts);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
