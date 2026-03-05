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
  doc1: path.join(kbDir, "1. LISA Platform Navigation and Course Enrolment Guide.docx"),
  doc2: path.join(kbDir, "2. LISA Platform Overview & Features.docx"),
  doc3: path.join(kbDir, "3. LISA Course Advisory & Learning Path Guidance.docx"),
  xlsx: path.join(kbDir, "4. LMS_Course_sheet_Corrected_normalized.xlsx"),
  doc5: path.join(kbDir, "5. LISA Course Catalogue 2026.pdf"),
  doc1Text: path.join(rawDir, "doc1_navigation.txt"),
  doc2Text: path.join(rawDir, "doc2_overview.txt"),
  doc3Text: path.join(rawDir, "doc3_advisory.txt"),
  doc5Text: path.join(rawDir, "doc5_catalogue.txt"),
  coursesJson: path.join(rawDir, "courses.json")
};

function normaliseWhitespace(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function chunkText(text, source, maxChars = 920) {
  const parts = String(text || "")
    .split(/\n{2,}|\n/)
    .map((line) => normaliseWhitespace(line))
    .filter(Boolean);

  const chunks = [];
  let current = "";

  for (const part of parts) {
    if (!current) {
      current = part;
      continue;
    }

    if ((current + " " + part).length <= maxChars) {
      current += " " + part;
    } else {
      chunks.push({ source, text: current });
      current = part;
    }
  }

  if (current) chunks.push({ source, text: current });
  return chunks;
}

function ensureInputFiles() {
  const required = [paths.doc1, paths.doc2, paths.doc3, paths.xlsx, paths.doc5];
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

function readNormalizedCourses(filePath) {
  const workbook = xlsx.readFile(filePath);
  const preferredSheet = workbook.Sheets.Courses_Normalized
    ? "Courses_Normalized"
    : workbook.SheetNames[0];

  if (!preferredSheet) {
    throw new Error("No sheets found in normalized workbook.");
  }

  const rows = xlsx.utils.sheet_to_json(workbook.Sheets[preferredSheet], {
    defval: "",
    raw: false
  });

  return rows.map((row) => ({
    catalogueSection: normaliseWhitespace(row.CatalogueSection),
    deliveryType: normaliseWhitespace(row.DeliveryType),
    learningArea: normaliseWhitespace(row.LearningArea),
    category: normaliseWhitespace(row.Category),
    course: normaliseWhitespace(row.Course),
    item: normaliseWhitespace(row.Item),
    durationMinutes: normaliseWhitespace(row.DurationMinutes),
    durationText: normaliseWhitespace(row.DurationText),
    notes: normaliseWhitespace(row.Notes),
    searchKeywords: normaliseWhitespace(row.SearchKeywords),
    sourceSheet: normaliseWhitespace(row.SourceSheet),
    sourceRow: normaliseWhitespace(row.SourceRow)
  })).filter((r) => r.course || r.item);
}

function buildCourseChunks(rows) {
  const chunks = [];
  for (const row of rows) {
    const title = row.course || row.item;
    if (!title) continue;

    const duration = row.durationMinutes
      ? `${row.durationMinutes} minutes`
      : row.durationText || "Not specified";

    const text = [
      `Catalogue section: ${row.catalogueSection || "Unknown"}.`,
      `Delivery type: ${row.deliveryType || "Unknown"}.`,
      `Learning area: ${row.learningArea || "Unknown"}.`,
      `Category: ${row.category || "Unknown"}.`,
      `Course: ${title}.`,
      `Duration: ${duration}.`,
      row.searchKeywords ? `Keywords: ${row.searchKeywords}.` : "",
      row.notes ? `Notes: ${row.notes}.` : ""
    ].filter(Boolean).join(" ");

    chunks.push({ source: "xlsx_courses", text });
  }

  return chunks;
}

async function main() {
  ensureInputFiles();

  const [doc1Text, doc2Text, doc3Text, doc5Text] = await Promise.all([
    extractDocxText(paths.doc1),
    extractDocxText(paths.doc2),
    extractDocxText(paths.doc3),
    extractPdfText(paths.doc5)
  ]);

  const courses = readNormalizedCourses(paths.xlsx);

  fs.mkdirSync(rawDir, { recursive: true });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  fs.writeFileSync(paths.doc1Text, doc1Text, "utf8");
  fs.writeFileSync(paths.doc2Text, doc2Text, "utf8");
  fs.writeFileSync(paths.doc3Text, doc3Text, "utf8");
  fs.writeFileSync(paths.doc5Text, doc5Text, "utf8");
  fs.writeFileSync(paths.coursesJson, JSON.stringify({ sheet: "Courses_Normalized", rows: courses }, null, 2), "utf8");

  const chunks = [
    ...chunkText(doc1Text, "doc1_navigation"),
    ...chunkText(doc2Text, "doc2_overview"),
    ...chunkText(doc3Text, "doc3_advisory"),
    ...buildCourseChunks(courses),
    ...chunkText(doc5Text, "doc5_catalogue")
  ]
    .map((chunk, idx) => ({ id: idx + 1, ...chunk }))
    .filter((chunk) => chunk.text.length > 40);

  const knowledge = {
    metadata: {
      generatedAt: new Date().toISOString(),
      sourcePriority: [
        "doc1_navigation",
        "doc2_overview",
        "doc3_advisory",
        "xlsx_courses",
        "doc5_catalogue"
      ],
      sources: [
        "1. LISA Platform Navigation and Course Enrolment Guide.docx",
        "2. LISA Platform Overview & Features.docx",
        "3. LISA Course Advisory & Learning Path Guidance.docx",
        "4. LMS_Course_sheet_Corrected_normalized.xlsx (Courses_Normalized)",
        "5. LISA Course Catalogue 2026.pdf"
      ]
    },
    chunks
  };

  fs.writeFileSync(outputPath, JSON.stringify(knowledge, null, 2), "utf8");

  const counts = chunks.reduce((acc, chunk) => {
    acc[chunk.source] = (acc[chunk.source] || 0) + 1;
    return acc;
  }, {});

  console.log(`Knowledge base created: ${outputPath}`);
  console.log(`Total chunks: ${chunks.length}`);
  console.log("Chunks by source:", counts);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
