# LISA Training Onboarding RAG Bot

Public, anonymous, web-facing chatbot for LISA onboarding guidance.

## What this bot does
- Guides users through the LISA training platform in helpful, professional British English.
- Answers onboarding questions from your transcript + LMS course sheet.
- Does not require ChatGPT login.
- Does not collect PII by design.
- Escalates support to:
  - chris@lisa.training
  - support@lisa.training

## Project structure
- `server.js`: Express API + retrieval + OpenAI chat generation.
- `public/`: Static public web UI.
- `scripts/build-knowledge.js`: Builds retrieval-ready knowledge chunks.
- `data/raw/`: Raw extracted source text (`transcript.txt`, `courses.json`).
- `data/processed/knowledge.json`: Generated chunked knowledge base.

## Run locally
1. Install dependencies:
   - `npm install`
2. Configure environment:
   - `cp .env.example .env`
   - Add your OpenAI API key in `.env`.
3. Build knowledge base:
   - `npm run build:kb`
4. Start app:
   - `npm run start`
5. Open:
   - `http://localhost:3000`

## Data refresh
If source files change, regenerate `data/raw/*` and run:
- `npm run build:kb`

## Deployment (public web link)
You can deploy this app to Render, Railway, Fly.io, or a small VM.

### Minimal deployment settings
- Build command: `npm install && npm run build:kb`
- Start command: `npm run start`
- Environment variable: `OPENAI_API_KEY`

## Privacy notes
- No authentication required (anonymous access).
- App does not store chat history in files/databases.
- Keep server logs minimal and avoid adding analytics that capture personal data.

## Suggested first test questions
- "Walk me through the LISA dashboard."
- "Where do I start if I am new to ITAM and SAM?"
- "How do I enrol in a course?"

## Expected first-course path
For new users, answers should guide this flow:
- Catalogue -> On Demand -> Best Practices -> PITAM Foundations -> Click Enrol
- Returning users should be told to click "Go to Course".

## API key troubleshooting
1. Check `.env` exists at `/Users/crystal/Documents/New project/.env`.
2. Confirm it contains `OPENAI_API_KEY=...` on a single line with no quotes.
3. Start the app from this folder: `npm run start`.
4. Open `/api/health` in your browser:
   - `apiKeyLoaded` should be `true`
   - `knowledgeChunks` should be greater than `0`
