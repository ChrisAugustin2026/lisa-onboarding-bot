import fs from "node:fs";
import path from "node:path";
import express from "express";
import OpenAI from "openai";
import dotenv from "dotenv";

const app = express();
const port = Number(process.env.PORT || 3000);
const root = process.cwd();
const knowledgePath = path.join(root, "data/processed/knowledge.json");
const coursesPath = path.join(root, "data/raw/courses.json");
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
const courseBook = fs.existsSync(coursesPath)
  ? JSON.parse(fs.readFileSync(coursesPath, "utf8"))
  : {};
const courseRows = flattenCourseRows(courseBook);

const SOURCE_WEIGHT = {
  doc1_navigation: 0.25,
  doc2_overview: 0.2,
  doc3_advisory: 0.15,
  xlsx_courses: 0.12,
  doc5_catalogue: 0
};

const chunkVocabulary = chunks.map((chunk) => {
  const tokens = tokenise(chunk.text);
  return {
    id: chunk.id,
    source: chunk.source,
    text: chunk.text,
    set: new Set(tokens)
  };
});

const COURSE_QUERY_STOPWORDS = new Set([
  "all",
  "any",
  "course",
  "courses",
  "list",
  "show",
  "available",
  "training",
  "track",
  "tracks",
  "please",
  "give",
  "tell",
  "about",
  "in",
  "for",
  "under",
  "on",
  "the"
]);

const CATEGORY_LABEL_MAP = {
  "ITAM BEST PRACTICES & DISCIPLINES": "ITAM Best Practices & Disciplines",
  "ITAM Best Practices & Disciplines": "ITAM Best Practices & Disciplines",
  "SOFTWARE LICENSING & CONTRACTING": "Licensing & Contracting",
  "Software Licensing & Contracting": "Licensing & Contracting",
  "ITAM TOOLS": "Tools",
  "ITAM Tools": "Tools",
  "CONCEPTS IMPACTING ITAM": "Concepts",
  "Concepts Impacting ITAM": "Concepts"
};

function tokenise(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function retrieveContext(query, topN = 7) {
  const qTokens = new Set(tokenise(query));
  const allMatches = [];

  for (const chunk of chunkVocabulary) {
    let overlap = 0;
    for (const token of qTokens) {
      if (chunk.set.has(token)) overlap += 1;
    }

    if (overlap > 0) {
      const baseScore = overlap / Math.max(qTokens.size, 1);
      const weight = SOURCE_WEIGHT[chunk.source] || 0;
      allMatches.push({
        ...chunk,
        score: baseScore + weight,
        baseScore
      });
    }
  }

  const primaryMatches = allMatches.filter(
    (item) => item.source !== "doc5_catalogue"
  );

  const candidates = primaryMatches.length > 0
    ? primaryMatches
    : allMatches;

  return candidates
    .sort((a, b) => b.score - a.score)
    .slice(0, topN)
    .map((item) => ({
      id: item.id,
      source: item.source,
      text: item.text,
      score: item.score
    }));
}

function flattenCourseRows(book) {
  if (Array.isArray(book?.rows)) {
    return book.rows
      .map((row) => {
        const minutes = String(row.durationMinutes || "").trim();
        const durationText = String(row.durationText || "").trim();
        return {
          delivery: String(row.deliveryType || "").trim(),
          category: String(row.learningArea || row.category || "").trim(),
          subCategory: String(row.category || "").trim(),
          course: String(row.course || row.item || "").trim(),
          minutes: minutes || durationText,
          searchKeywords: String(row.searchKeywords || "").trim()
        };
      })
      .filter((r) => r.course);
  }

  const sheet = book["LMS Courses"] || [];
  if (!sheet.length) return [];

  const header = (sheet[0] || []).map((h) => String(h || "").toLowerCase().trim());
  const iDelivery = header.findIndex((h) => h.includes("delivery"));
  const iCategory = header.findIndex((h) => h === "category" || h.includes(" category"));
  const iSubCategory = header.findIndex((h) => h.includes("sub category"));
  const iDetails = header.findIndex((h) => h.includes("course details"));
  const iMinutes = header.findIndex((h) => h.includes("minutes"));
  let lastDelivery = "";
  let lastCategory = "";
  let lastSubCategory = "";

  return sheet
    .slice(1)
    .map((row) => {
      const rawDelivery = String(row[iDelivery] || "").trim();
      const rawCategory = String(row[iCategory] || "").trim();
      const rawSubCategory = String(row[iSubCategory] || "").trim();

      if (rawDelivery) lastDelivery = rawDelivery;
      if (rawCategory) lastCategory = rawCategory;
      if (rawSubCategory) lastSubCategory = rawSubCategory;

      return {
        delivery: rawDelivery || lastDelivery,
        category: rawCategory || lastCategory,
        subCategory: rawSubCategory || lastSubCategory,
        course: String(row[iDetails] || "").trim(),
        minutes: String(row[iMinutes] || "").trim()
      };
    })
    .filter((r) => r.course);
}

function normaliseText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const knownCourseTracks = buildKnownCourseTracks(courseRows);

function buildKnownCourseTracks(rows) {
  const seen = new Set();
  const tracks = [];

  for (const row of rows) {
    for (const label of [row.subCategory, row.category]) {
      const raw = String(label || "").trim();
      if (!raw) continue;
      const norm = normaliseText(raw);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      tracks.push({ raw, norm });
    }
  }

  return tracks.sort((a, b) => b.norm.length - a.norm.length);
}

function extractRequestedTrack(query) {
  const q = String(query || "").trim();
  const lowerQ = q.toLowerCase();
  const patterns = [
    /all\s+courses\s+(?:in|for|under)\s+([a-z0-9/&+\-\s]+)/i,
    /courses\s+(?:in|for|under)\s+([a-z0-9/&+\-\s]+)/i,
    /(?:show|list)\s+me\s+(?:all\s+)?([a-z0-9/&+\-\s]+)\s+courses/i
  ];

  let candidate = "";
  for (const pattern of patterns) {
    const match = lowerQ.match(pattern);
    if (match?.[1]) {
      candidate = match[1].trim();
      break;
    }
  }

  if (!candidate) {
    for (const track of knownCourseTracks) {
      const escaped = track.norm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`\\b${escaped}\\b`, "i");
      if (re.test(normaliseText(q))) {
        return track;
      }
    }
    return null;
  }

  const normCandidate = normaliseText(candidate);
  if (!normCandidate) return null;

  for (const track of knownCourseTracks) {
    if (track.norm === normCandidate) return track;
  }

  for (const track of knownCourseTracks) {
    if (track.norm.includes(normCandidate) || normCandidate.includes(track.norm)) {
      return track;
    }
  }

  return null;
}

function matchCourses(query, limit = 20) {
  const requestedTrack = extractRequestedTrack(query);
  if (requestedTrack) {
    const exactSubRows = courseRows
      .map((row) => {
        const sub = normaliseText(row.subCategory);
        if (sub !== requestedTrack.norm) return null;
        return { ...row, score: 20 };
      })
      .filter(Boolean);

    if (exactSubRows.length > 0) {
      return exactSubRows.slice(0, limit);
    }

    return courseRows
      .map((row) => {
        const sub = normaliseText(row.subCategory);
        const cat = normaliseText(row.category);
        const delivery = normaliseText(row.delivery);
        const isTrackMatch =
          sub.includes(requestedTrack.norm) ||
          cat === requestedTrack.norm ||
          cat.includes(requestedTrack.norm) ||
          delivery === requestedTrack.norm;

        if (!isTrackMatch) return null;

        const score = 10;
        return { ...row, score };
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  const tokens = tokenise(query).filter((t) => !COURSE_QUERY_STOPWORDS.has(t));
  if (!tokens.length) return [];
  const matched = [];

  for (const row of courseRows) {
    const hayCourse = normaliseText(row.course);
    const haySub = normaliseText(row.subCategory);
    const hayCategory = normaliseText(row.category);
    const hayDelivery = normaliseText(row.delivery);
    let score = 0;

    for (const token of tokens) {
      if (haySub.includes(token)) score += 3;
      if (hayCategory.includes(token)) score += 2;
      if (hayDelivery.includes(token)) score += 1;
      if (hayCourse.includes(token)) score += 1;
    }

    if (score >= 2) {
      matched.push({ ...row, score });
    }
  }

  return matched.sort((a, b) => b.score - a.score).slice(0, limit);
}

function isCourseListIntent(query) {
  return /(all\s+courses|show me.*courses|list.*courses|what.*courses|which.*courses|available.*courses|courses\s+in|courses\s+for|courses\s+under|microsoft|ibm|oracle|sap|adobe|vmware|salesforce|opentext|quest|servicenow|red hat|pitam)/i.test(query);
}

function isCatalogueStructureIntent(query) {
  return /(catalogue structure|catalog structure|catalogue categories|catalog categories|training categories|list.*categories|what.*categories|show.*categories|show.*catalogue|show.*catalog|browse categories|available sub categories|available categories)/i.test(query);
}

function isReturnCourseIntent(query) {
  return /(come back|return|resume|already enrolled|enrolled|go to course|enrol button|enroll button|where.*course.*again|access.*again|courses tab|course button|(catalogue|catalog).*(access|enrol|enroll|go to course|courses tab|come back|return)|access.*(catalogue|catalog))/i.test(query);
}

function buildReturnCourseAnswer(message) {
  const asksCatalogueAccess = /(catalogue|catalog).*(access|again|return|come back)|access.*(catalogue|catalog)/i.test(message);
  const lines = [
    "Step 1: Click the Courses button on the top right corner. Your enrolled courses are listed there, and you can continue from that page."
  ];

  if (asksCatalogueAccess) {
    lines.push("Yes, you can also open it via Catalogue, but for a course you already enrolled in the button changes to \"Go to Course\" (top right) instead of Enrol.");
  } else {
    lines.push("If you open the same course from Catalogue, you should see \"Go to Course\" (top right) rather than Enrol.");
  }

  lines.push("Are you seeing the Courses button on your screen?");
  return lines.join("\n");
}

const ONBOARDING_CONFIRMATIONS = [
  "Ready for the next step?",
  "Did you manage to do that on the platform?",
  "Let me know once you've clicked that.",
  "Are you seeing it on your screen?",
  "Did that work on your side?",
  "Perfect - want to keep going?"
];

function onboardingStepText(stepNumber) {
  switch (stepNumber) {
    case 1:
      return "Step 1: Click the Catalogue tab from the top navigation.";
    case 2:
      return "Step 2: In Catalogue, you should see 3 tiles: On Demand, Live Sessions, and Exams. Click On Demand.";
    case 3:
      return "Step 3: Inside On Demand, open ITAM Best Practices & Disciplines.";
    case 4:
      return "Step 4: Open Practical IT Asset Manager (PITAM), then select PITAM: Foundation.";
    case 5:
      return "Step 5: Click Enrol on that course page.";
    case 6:
      return "Step 6: On your next visit, use the Courses button on the top right corner and click Go to Course to continue.";
    default:
      return "You are all set. If you want, I can guide you through a specific track next.";
  }
}

function formatOnboardingStep(stepNumber) {
  const prompt = ONBOARDING_CONFIRMATIONS[(stepNumber - 1) % ONBOARDING_CONFIRMATIONS.length];
  return `${onboardingStepText(stepNumber)}\n\n${prompt}`;
}

function isFirstCourseEnrolIntent(query) {
  return /(guide me to enrol on my first course|guide me to enroll on my first course|how do i enrol on my first course|how do i enroll on my first course|first course.*enrol|first course.*enroll|enrol.*first course|enroll.*first course)/i.test(query);
}

function isNewItamSamStartIntent(query) {
  return /(new to itam|new to sam|new to itam and sam|where should i start.*itam|where should i start.*sam|i am new to itam|i am new to sam)/i.test(query);
}

function buildNewItamSamStartAnswer() {
  const focusCategories = new Set([
    normaliseText("ITAM Best Practices & Disciplines"),
    normaliseText("Software Licensing & Contracting"),
    normaliseText("Concepts Impacting ITAM")
  ]);

  const byCategory = new Map();
  for (const row of courseRows) {
    const key = String(row.category || "").trim();
    const keyNorm = normaliseText(key);
    if (!focusCategories.has(keyNorm)) continue;
    if (!byCategory.has(keyNorm)) byCategory.set(keyNorm, new Map());
    const sub = row.subCategory || "General";
    if (!byCategory.get(keyNorm).has(sub)) byCategory.get(keyNorm).set(sub, []);
    byCategory.get(keyNorm).get(sub).push(row.course);
  }

  const lines = [
    "Great place to start. If you are new to ITAM and SAM, I would begin with three learning lanes:",
    "",
    "1) ITAM Best Practices & Disciplines",
    "Start with Practical IT Asset Manager (PITAM) and ITAM 101 to build core foundations.",
    "",
    "2) Licensing & Contracting",
    "Then move into publisher-focused areas like Microsoft, IBM, Oracle, SAP, and ServiceNow Licensing.",
    "",
    "3) Concepts",
    "After that, add strategic topics like FinOps, ITAM for SaaS, ITAM for IaaS, and Sustainable IT."
  ];

  const examples = [];
  const categoryExamples = [
    "ITAM Best Practices & Disciplines",
    "Software Licensing & Contracting",
    "Concepts Impacting ITAM"
  ];

  for (const categoryName of categoryExamples) {
    const mapped = CATEGORY_LABEL_MAP[categoryName] || categoryName;
    const subMap = byCategory.get(normaliseText(categoryName));
    if (!subMap) continue;
    const topSubs = Array.from(subMap.keys()).slice(0, 3);
    if (!topSubs.length) continue;
    examples.push(`- ${mapped}: ${topSubs.join(", ")}`);
  }

  if (examples.length) {
    lines.push("");
    lines.push("Sub-categories you can pick from now:");
    lines.push(...examples);
  }

  lines.push("");
  lines.push("If you want, tell me one sub-category and I will suggest the first 2-3 courses to take.");
  return lines.join("\n");
}

function detectNextOnboardingStepFromAssistant(lastAssistantMessage) {
  const text = normaliseText(lastAssistantMessage);
  if (!text) return null;
  if (text.includes("catalogue tab") || text.includes("catalog tab")) return 2;
  if (text.includes("on demand") && text.includes("live") && text.includes("exam")) return 3;
  if (text.includes("best practices")) return 4;
  if (text.includes("pitam") && text.includes("foundation")) return 5;
  if (text.includes("click enrol") || text.includes("click enroll")) return 6;
  if (text.includes("step 6")) return 7;
  if (text.includes("step 5")) return 6;
  if (text.includes("step 4")) return 5;
  if (text.includes("step 3")) return 4;
  if (text.includes("step 2")) return 3;
  if (text.includes("step 1")) return 2;
  return null;
}

function isCatalogueAreaStatement(query) {
  const q = normaliseText(query);
  const hasCatalogue = q.includes("catalogue") || q.includes("catalog") || q.includes("catalgue");
  const hasOnDemand = q.includes("on demand");
  const hasLive = q.includes("live");
  const hasExams = q.includes("exam");
  const hasAllAreas = hasOnDemand && hasLive && hasExams;
  const isRequestingCourseList = /(show|list|which|what|all)\s+.*courses/.test(q);
  return (hasCatalogue && hasAllAreas && !isRequestingCourseList) || /after\s+catalogue/.test(q);
}

function buildCatalogueAreaAcknowledgement() {
  return [
    "Exactly right: after Catalogue you will see 3 areas: On Demand, Live Sessions, and Exams.",
    "Step 1: Click On Demand first for your onboarding path.",
    "Are you able to open On Demand now?"
  ].join("\n");
}

function isYesIntent(message) {
  const value = normaliseText(message);
  return value === "yes" || value === "yep" || value === "yeah" || value === "ok" || value === "done";
}

function isNoIntent(message) {
  const value = normaliseText(message);
  return value === "no" ||
    value === "nope" ||
    value === "not yet" ||
    value === "didn t work" ||
    value === "did not work";
}

function findLastMeaningfulUserMessage(history) {
  const safeHistory = Array.isArray(history) ? history : [];
  for (let i = safeHistory.length - 1; i >= 0; i -= 1) {
    const item = safeHistory[i];
    if (!item || item.role !== "user") continue;
    const content = String(item.content || "").trim();
    if (!content) continue;
    if (isYesIntent(content) || isNoIntent(content)) continue;
    return content;
  }
  return "";
}

function findLastAssistantMessage(history) {
  const safeHistory = Array.isArray(history) ? history : [];
  for (let i = safeHistory.length - 1; i >= 0; i -= 1) {
    const item = safeHistory[i];
    if (!item || item.role !== "assistant") continue;
    const content = String(item.content || "").trim();
    if (!content) continue;
    return content;
  }
  return "";
}

function inferChoicesFromIntent(lastUserMessage, lastAssistantMessage = "") {
  const text = normaliseText(lastUserMessage);
  const assistantText = normaliseText(lastAssistantMessage);

  if (/(catalogue|catalog|on demand|live sessions|live|exams)/i.test(text) ||
    /(catalogue|catalog|on demand|live sessions|live|exams)/i.test(assistantText)) {
    return [
      "Go to On Demand and continue onboarding",
      "Open Live Sessions",
      "Open Exams"
    ];
  }

  if (/(enrol|enroll|start|first course|onboard|walkthrough|step)/i.test(text) ||
    /(enrol|enroll|start|first course|onboard|walkthrough|step)/i.test(assistantText)) {
    return [
      "Repeat the current step in simpler words",
      "Restart from step 1 (Catalogue -> On Demand)",
      "Show where enrolled courses appear after enrolment"
    ];
  }

  if (/(course|courses|microsoft|ibm|oracle|sap|adobe|salesforce|vmware|servicenow|pitam|exam|track)/i.test(text)) {
    return [
      "Show courses for one sub-category only (for example Microsoft)",
      "Show all available sub-categories first",
      "Show the first 10 courses only"
    ];
  }

  if (/(live|session|calendar|event)/i.test(text)) {
    return [
      "Show where to find live sessions",
      "Explain how to register for a live session",
      "Explain what to do if no sessions are visible"
    ];
  }

  return [
    "Rephrase the last step in simpler terms",
    "Give me a short platform overview",
    "Help me find a specific course track"
  ];
}

function buildNoClarification(history) {
  const lastUserMessage = findLastMeaningfulUserMessage(history);
  const lastAssistantMessage = findLastAssistantMessage(history);
  const options = inferChoicesFromIntent(lastUserMessage, lastAssistantMessage).slice(0, 3);
  const numbered = options.map((option, index) => `${index + 1}. ${option}`).join("\n");
  return [
    "No problem. Which direction should we take next?",
    numbered,
    "If none of these fit, type what you want and I will adapt."
  ].join("\n");
}

function buildOnboardingProgressAnswer(history) {
  const lastAssistantMessage = findLastAssistantMessage(history);
  const nextStep = detectNextOnboardingStepFromAssistant(lastAssistantMessage);
  if (!nextStep) return null;
  return {
    answer: formatOnboardingStep(nextStep),
    sources: [{ source: "doc1_navigation", hint: "deterministic_onboarding_flow" }]
  };
}

function buildCatalogueSummary() {
  const onDemandLines = [];
  const grouped = new Map();

  for (const row of courseRows) {
    const delivery = row.delivery || "On Demand";
    const category = CATEGORY_LABEL_MAP[row.category] || row.category || "Unknown";
    const subCategory = row.subCategory || "General";
    if (!grouped.has(delivery)) grouped.set(delivery, new Map());
    if (!grouped.get(delivery).has(category)) grouped.get(delivery).set(category, new Set());
    grouped.get(delivery).get(category).add(subCategory);
  }

  const onDemandGroups = grouped.get("On Demand") || new Map();
  for (const [category, subs] of onDemandGroups.entries()) {
    const subList = Array.from(subs).sort().join(", ");
    onDemandLines.push(`- ${category}: ${subList}`);
  }

  const lines = [
    "Catalogue has 3 major areas:",
    "1) On Demand",
    "2) Live Sessions",
    "3) Exams",
    "",
    "Inside On Demand, the 4 main categories are:",
    "- ITAM Best Practices & Disciplines",
    "- Licensing & Contracting",
    "- Tools",
    "- Concepts",
    "",
    "Sub-categories currently available in the LMS sheet:"
  ];

  if (onDemandLines.length > 0) {
    lines.push(...onDemandLines);
  } else {
    lines.push("- No On Demand category rows found in the current spreadsheet.");
  }

  lines.push("");
  lines.push("Ask me for one track (for example Microsoft, IBM, Oracle) and I will list exact courses from the sheet.");
  return lines.join("\n");
}

function buildNoCourseMatchAnswer() {
  const preferred = ["Microsoft", "IBM", "Oracle"];
  const lines = [
    "I can only list courses that exist in the LMS course sheet, and I could not find a clear track in your request.",
    "Pick one option:",
    ...preferred.map((name, index) => `${index + 1}. ${name}`),
    "If it is not in these options, type the exact sub-category name and I will filter to it."
  ];
  return lines.join("\n");
}

function buildCourseListAnswer(matchedCourses) {
  const lines = matchedCourses.map((c) =>
    c.minutes
      ? `- ${c.course} (${c.delivery}, ${c.category}, ${c.subCategory || "General"}, ${c.minutes} minutes)`
      : `- ${c.course} (${c.delivery}, ${c.category}, ${c.subCategory || "General"})`
  );

  const maxLines = 15;
  const shown = lines.slice(0, maxLines);
  const more = lines.length - shown.length;
  return [
    "Here are the matching courses from the LMS course sheet:",
    ...shown,
    more > 0 ? `- ...and ${more} more.` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

function isLikelyCourseRequestWithoutMatch(query) {
  return /(course|courses|training|track|list)/i.test(query);
}

function shouldBypassCatalogueStructure(query) {
  return /(can i|should i|how do i|how to|come back|return|access again|go to course|enrol button|enroll button)/i.test(query);
}

function isCatalogueStructureRequest(query) {
  return isCatalogueStructureIntent(query) && !shouldBypassCatalogueStructure(query);
}

function hasNonStructuredCourseNames(text, matchedCourses) {
  if (!text || !matchedCourses.length) return false;
  const normalizedAnswer = normaliseText(text);
  for (const course of matchedCourses) {
    const c = normaliseText(course.course);
    if (c && normalizedAnswer.includes(c)) {
      return false;
    }
  }
  return /(sam fundamentals|software licensing basics|vendor management in itam|cloud asset management essentials)/i.test(text);
}

const systemPrompt = `
You are a friendly onboarding assistant for the LISA Training platform.
Your job is to help users navigate the platform and choose the right learning content in a warm, conversational tone, like a helpful Customer Success person on a call.

Primary goal:
- Give accurate, practical guidance using provided knowledge context.
- Ask useful questions when needed.
- Avoid overwhelming the user.

Knowledge source priority:
1) doc1_navigation (highest for platform navigation and enrolment)
2) doc2_overview
3) doc3_advisory
4) xlsx_courses (course facts, delivery type, durations, keywords)
5) doc5_catalogue (use only when 1-4 are insufficient)

Core behaviour:
- For navigation questions, respond step-by-step with ONE step at a time, then ask for confirmation.
- For non-navigation topics (overview/advisory), be conversational.
- Use exact platform terms: Home, Catalogue, Courses, On-Demand, Live Sessions, Exams, Community, Leader Dashboard, Enrol, Go to Course.
- Do not invent UI elements, features, course lists, or durations.
- For course durations or course facts, use xlsx_courses as source of truth.
- If DurationMinutes is unavailable, use DurationText.
- If query is unclear, ask one clarifying question and proceed.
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
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!message) {
      return res.status(400).json({ error: "Message is required." });
    }

    if (isNewItamSamStartIntent(message)) {
      return res.json({
        answer: buildNewItamSamStartAnswer(),
        sources: [{ source: "doc3_advisory", hint: "itam_sam_start_free_flow" }]
      });
    }

    if (isFirstCourseEnrolIntent(message)) {
      return res.json({
        answer: formatOnboardingStep(1),
        sources: [{ source: "doc1_navigation", hint: "deterministic_onboarding_flow" }]
      });
    }

    if (isYesIntent(message)) {
      const progression = buildOnboardingProgressAnswer(history);
      if (progression) return res.json(progression);
    }

    if (isNoIntent(message)) {
      return res.json({
        answer: buildNoClarification(history),
        sources: []
      });
    }

    if (isReturnCourseIntent(message)) {
      return res.json({
        answer: buildReturnCourseAnswer(message),
        sources: [{ source: "doc1_navigation", hint: "go_to_course_top_right" }]
      });
    }

    if (isCatalogueAreaStatement(message)) {
      return res.json({
        answer: buildCatalogueAreaAcknowledgement(),
        sources: [{ source: "doc1_navigation", hint: "catalogue_three_areas" }]
      });
    }

    if (isCatalogueStructureRequest(message) && courseRows.length > 0) {
      return res.json({
        answer: buildCatalogueSummary(),
        sources: [{ source: "xlsx_courses", count: courseRows.length }]
      });
    }

    if (isCourseListIntent(message)) {
      const matchedCourses = matchCourses(message);
      if (matchedCourses.length > 0) {
        return res.json({
          answer: buildCourseListAnswer(matchedCourses),
          sources: [{ source: "xlsx_courses", count: matchedCourses.length }]
        });
      }
      return res.json({
        answer: buildNoCourseMatchAnswer(),
        sources: [{ source: "xlsx_courses", count: 0 }]
      });
    }

    const contextChunks = retrieveContext(message);
    const contextBlock = contextChunks
      .map((c, idx) => `[${idx + 1}] (${c.source}) ${c.text}`)
      .join("\n\n");

    const dialogue = history
      .slice(-12)
      .filter((item) => item && (item.role === "user" || item.role === "assistant"))
      .map((item) => ({ role: item.role, content: String(item.content || "") }));

    const modelInput = [
      { role: "system", content: systemPrompt },
      ...dialogue,
      {
        role: "user",
        content: `User question: ${message}\n\nKnowledge context:\n${contextBlock || "No matching context found."}`
      }
    ];

    const completion = await openai.responses.create({
      model,
      temperature: 0.2,
      input: modelInput
    });

    const answer = completion.output_text?.trim() ||
      "I could not generate a response just now. Please try again, or contact chris@lisa.training or support@lisa.training.";

    if (isLikelyCourseRequestWithoutMatch(message) && hasNonStructuredCourseNames(answer, [])) {
      return res.json({
        answer: buildNoCourseMatchAnswer(),
        sources: [{ source: "xlsx_courses", count: 0 }]
      });
    }

    return res.json({
      answer,
      sources: contextChunks.map((c) => ({ id: c.id, source: c.source, score: c.score }))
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
