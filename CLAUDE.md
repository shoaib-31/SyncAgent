# Meeting Orchestrator

## Project Structure
Turborepo monorepo with:
- `apps/web` — Next.js 15 frontend (port 3001)
- `apps/server` — Node.js/Express backend (port 3000)
- `packages/shared` — Shared TypeScript types

## Stack
- **Frontend**: Next.js + Tailwind CSS
- **Backend**: Express + TypeScript
- **Database**: PostgreSQL via Prisma ORM
- **Queue**: BullMQ + Redis (queue names prefixed by `QUEUE_PREFIX` env var for isolation)
- **WebSockets**: Socket.io
- **LLM**: Ollama (qwen2.5:1.5b via native `/api/chat`) for transcript parsing + agent chat + slot extraction
- **Call mode**: Simulator (dev) / Bolna (prod, not yet enabled)

## Key Commands
```bash
npm run dev          # Start all apps
npm run dev:web      # Start frontend only
npm run dev:server   # Start backend only
npm run db:generate  # Generate Prisma client
npm run db:push      # Push schema to database
npm run seed         # Run seed script (requires server running)
npm run clear-db     # Clear all data from DB + simulator

# Testing (uses separate DB + port)
npm run test:server  # Start test server (port 3002, meeting_orchestrator_test DB)
npm run test:db:push # Push schema to test DB
npm run test         # Run tests (requires test:server running)
```

## Environment
- `.env` — dev config (port 3000, `meeting_orchestrator` DB)
- `.env.test` — test config (port 3002, `meeting_orchestrator_test` DB, `QUEUE_PREFIX=test_`)
- `CALL_MODE=simulator` enables the chat-based call simulator
- `CALL_MODE=bolna` switches to real Bolna API calls

## Architecture
1. Operator creates a job via the web UI (`POST /api/jobs`)
2. BullMQ worker picks it up, ranks participants, calls them sequentially
3. In simulator mode: AI agent drives conversation in `/dev/calls`, user role-plays as participant
4. Agent auto-ends call when enough availability is collected (via `agentChat.ts` → `endCall: true`)
5. Transcript parsed by LLM → structured data + `startHour`/`endHour` extracted per slot
6. Slot mapper uses LLM-extracted hours directly (regex fallback if LLM omits them), clamped to the job's availability window
7. After all calls: conflict resolver finds best slot using actual time intersection
8. Dashboard updates in real-time via Socket.io

## Key Services
- **`agentChat.ts`** — LLM-powered conversational agent. Receives the full system prompt from `promptBuilder.ts` (including job context, availability window, tone). Appends JSON output format instructions + few-shot examples. Returns `{ message, endCall }`. Accepts broad answers like "after 12pm" without asking for specific hours.
- **`transcriptParser.ts`** — Extracts structured availability from transcripts. Receives `availableFrom`/`availableTo` from the job so vague phrases like "after 2pm" or "morning" resolve to correct hour ranges within the scheduling window.
- **`slotMapper.ts`** — Maps parsed slots to DB DateTime ranges. Uses LLM-provided `startHour`/`endHour` as primary source; falls back to regex parsing of `timeOfDay` string. Clamps all hours to the job's `availableFrom`/`availableTo` window.
- **`promptBuilder.ts`** — Builds system prompts per call type (first/negotiation/confirmation). Includes the scheduling window ("8am to 8pm") so the agent knows valid hours.
- **`conflictResolver.ts`** — 3-phase resolution. Phase 3 negotiation is limited to one attempt per participant (checks existing negotiation callLogs to prevent infinite loops). After negotiation is exhausted, confirms the best available slot.

## Availability Window
- Jobs have `availableFrom` (default 8) and `availableTo` (default 20) — the hours within which meetings can be scheduled.
- Set by the organiser when creating a job (frontend has "Available From" / "Available Until" dropdowns).
- Flows through the entire pipeline: prompt → agent conversation → transcript parsing → slot mapping → conflict resolution.
- Example: if window is 8am-8pm and participant says "after 12pm", this maps to 12:00-20:00 (not just a vague 1-hour slot).

## Conflict Resolution
- **Phase 1**: Strict overlap — find a slot where ALL participants are free, intersection fits meeting duration
- **Phase 2**: Maximum coverage — find slot covering most participants, check all REQUIRED are in
- **Phase 3**: Negotiation — call blocking REQUIRED participants to propose the best found slot (one attempt per participant; checks `callLog` with `callType: 'negotiation'` to avoid re-calling)
- After negotiation exhausted: confirms best available slot instead of looping

## LLM Integration
- **`lib/llm.ts`** — Generic LLM client using Ollama native API (`/api/chat`). Uses `think: false` to disable reasoning mode.
- `cleanJson()` extracts the last valid JSON block from model output using a balanced-brace parser. Handles `<think>` tags, markdown code blocks, and reasoning text.
- `LLM_BASE_URL` defaults to `http://localhost:11434`, `LLM_MODEL` defaults to `qwen2.5:1.5b`.
- qwen2.5:1.5b is fast (~1-5s per call) but occasionally returns plain text instead of JSON — `agentChat.ts` wraps plain text as a valid reply.

## Database
PostgreSQL with tables: Participant, Job, JobParticipant, Slot, CallLog, TimelineEvent.
Schema at `apps/server/prisma/schema.prisma`.
- Job has `availableFrom` (Int, default 8) and `availableTo` (Int, default 20) for scheduling window.

## API Routes
- `POST /api/jobs` — Create job (accepts `availableFrom`, `availableTo` for scheduling window)
- `GET /api/jobs` — List jobs (paginated)
- `GET /api/jobs/:jobId` — Job detail
- `POST /api/jobs/:jobId/cancel` — Cancel job
- `POST /api/webhook/bolna` — Bolna webhook
- `POST /api/simulator/respond` — Simulator: user reply (agent auto-replies via LLM)
- `POST /api/simulator/end-call` — Simulator: manual end call
- `GET /api/simulator/active` — List active simulator calls
- `POST /api/simulator/clear` — Clear all active simulator conversations

## Tests
- `npx vitest run tests/smoke.test.ts` — Quick 2-participant end-to-end test (~13s)
- `npx vitest run tests/e2e.test.ts` — Full E2E: 6 scenarios × 2 runs (~6 min total)
- Tests use **separate database** (`meeting_orchestrator_test`) and **separate server** (port 3002) — dev data is never touched
- To run tests: start test server with `npm run test:server`, then `npm run test` in another terminal
- Test timeout: 900s (15min) — individual runs take 13-55s depending on participant count
- Test helpers load `.env.test` automatically

## Seed Scripts
`scripts/seed.ts` — 6 scenarios: 2/3/5 participants × equal/unequal priority. Clears DB + simulator first, requires server running.
