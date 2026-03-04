# LISA Training Onboarding RAG Bot

Public, anonymous, web-facing chatbot for LISA onboarding guidance.

## What this bot does
- Guides users through the LISA platform in a warm onboarding style.
- Uses retrieval over:
  - `Updated Transcript.docx` (preferred)
  - `Dante AI - Transcript.docx` (fallback)
  - `LMS_Course_sheet_Corrected.xlsx`
  - `LISA Course Catalogue 2026 (1).pdf`
- Enforces one-step-at-a-time onboarding guidance with confirmation prompts.
- Does not require ChatGPT login.

## Project structure
- `server.js`: Express API + retrieval + OpenAI chat generation.
- `public/`: Static web UI.
- `scripts/build-knowledge.js`: Extracts source files and builds `knowledge.json`.
- `data/kb/`: Source files used by the RAG pipeline.
- `data/raw/`: Extracted text/json outputs.
- `data/processed/knowledge.json`: Retrieval-ready chunks.

## Run locally
1. Install dependencies:
   - `npm install`
2. Configure environment:
   - `cp .env.example .env`
   - Add `OPENAI_API_KEY=...` in `.env`
3. Build knowledge base from source docs:
   - `npm run build:kb`
4. Start app:
   - `npm run start`
5. Open:
   - `http://localhost:3000`

## Data refresh
When any source file in `data/kb/` changes, run:
- `npm run build:kb`

## API health check
Open:
- `/api/health`

Expected:
- `apiKeyLoaded: true`
- `knowledgeChunks > 0`

## Notes
- The UI and backend both support multi-turn chat context.
- Fallback transcript chunks are only used when higher-priority sources do not match.
