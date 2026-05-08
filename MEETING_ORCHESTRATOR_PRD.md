# Meeting Orchestrator — Product Requirements Document

> **For coding agents**: This document is the single source of truth. Build exactly what is described. Do not add features not listed. Do not simplify flows marked as required. Every section marked **[REQUIRED]** must be implemented before anything marked **[NICE TO HAVE]**.

---

## 1. What This Is

A voice AI system that schedules meetings across multiple participants by calling them sequentially, collecting availability through natural conversation, resolving conflicts intelligently, and confirming the final slot — all without human involvement after the operator submits the job.

**The operator** uses a web dashboard to submit a meeting request.
**The AI agent** handles all participant calls.
**The operator** watches the dashboard update in real time as calls complete.

---

## 2. Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Frontend | React + Vite | Tailwind for styling |
| Backend | Node.js + Express | TypeScript preferred |
| Database | PostgreSQL | via Prisma ORM |
| Job Queue | BullMQ + Redis | for concurrent jobs and delayed retries |
| WebSockets | Socket.io | real-time dashboard updates |
| Voice AI | Bolna API | outbound calls + webhook receiver |
| SMS | Twilio | no-answer notifications only |
| LLM (parsing) | Claude claude-sonnet-4-20250514 via Anthropic SDK | transcript parsing + slot extraction |
| Calendar | Google Calendar API | optional, implement last |

---

## 3. Database Schema

Implement exactly these tables via Prisma migrations.

### 3.1 `participants` — global registry

```prisma
model Participant {
  id            String    @id @default(uuid())
  phone         String    @unique
  name          String
  email         String?
  callLock      Boolean   @default(false)
  lastCalledAt  DateTime?
  createdAt     DateTime  @default(now())

  jobEnrollments  JobParticipant[]
  slots           Slot[]
  callLogs        CallLog[]
}
```

> `phone` is the unique identifier. If a participant with the same phone is added to a second job, reuse the existing record — do not create a duplicate.

### 3.2 `jobs`

```prisma
model Job {
  id                String    @id @default(uuid())
  status            JobStatus @default(PENDING)
  organiserName     String
  organiserRole     String
  organiserCompany  String
  meetingPurpose    String
  durationMinutes   Int
  urgency           String    // "this week" | "flexible" | custom string
  tonePreference    String    @default("casual")  // "formal" | "casual"
  extraContext      String?   // free text from operator
  finalSlot         DateTime?
  reasoningLog      String?   // JSON string of resolution steps
  createdAt         DateTime  @default(now())
  resolvedAt        DateTime?

  participants  JobParticipant[]
  callLogs      CallLog[]
}

enum JobStatus {
  PENDING
  CALLING
  RESOLVING
  CONFIRMED
  FAILED
}
```

### 3.3 `job_participants` — join table

```prisma
model JobParticipant {
  id            String                @id @default(uuid())
  jobId         String
  participantId String
  priority      Int                   @default(1)  // 1=low, 2=medium, 3=high
  role          String                // "organiser" | "required" | "optional"
  status        ParticipantCallStatus @default(PENDING)
  attempts      Int                   @default(0)
  toneNotes     String?               // extracted from previous call transcript
  createdAt     DateTime              @default(now())

  job         Job         @relation(fields: [jobId], references: [id])
  participant Participant @relation(fields: [participantId], references: [id])
}

enum ParticipantCallStatus {
  PENDING
  CALLING
  ANSWERED
  NO_ANSWER
  UNREACHABLE
  CONFIRMED
}
```

### 3.4 `slots`

```prisma
model Slot {
  id            String    @id @default(uuid())
  participantId String
  startTime     DateTime
  endTime       DateTime
  confidence    String    // "high" | "medium" | "low"
  bookedByJobId String?   // set when this slot is used for a confirmed meeting
  createdAt     DateTime  @default(now())

  participant Participant @relation(fields: [participantId], references: [id])
}
```

### 3.5 `call_log`

```prisma
model CallLog {
  id            String   @id @default(uuid())
  participantId String
  jobId         String
  callType      String   // "first" | "negotiation" | "confirmation"
  outcome       String   // "answered" | "no_answer" | "declined" | "confirmed"
  transcript    String?
  extractedData String?  // JSON string of parsed slots + tone
  createdAt     DateTime @default(now())

  participant Participant @relation(fields: [participantId], references: [id])
  job         Job         @relation(fields: [jobId], references: [id])
}
```

---

## 4. Backend API Routes

### 4.1 `POST /api/jobs` — create and enqueue a job **[REQUIRED]**

**Request body:**
```json
{
  "organiserName": "Rahul Sharma",
  "organiserRole": "Product Manager",
  "organiserCompany": "Acme Corp",
  "meetingPurpose": "Q3 product review",
  "durationMinutes": 30,
  "urgency": "this week",
  "tonePreference": "casual",
  "extraContext": "This is a rescheduled meeting from last week",
  "participants": [
    { "name": "Priya Mehta", "phone": "+919876543210", "role": "required", "priority": 3 },
    { "name": "Arjun Kapoor", "phone": "+919876543211", "role": "required", "priority": 2 },
    { "name": "Sara Khan", "phone": "+919876543212", "role": "optional", "priority": 1 }
  ]
}
```

**What this does:**
1. Creates a `Job` record
2. For each participant: look up by phone — create if not exists, reuse if exists
3. Creates `JobParticipant` records
4. Enqueues a `processJob` BullMQ job
5. Returns `{ jobId, status: "PENDING" }`

### 4.2 `GET /api/jobs/:jobId` — get job state **[REQUIRED]**

Returns full job state including all participants, their statuses, collected slots, call logs, and final slot if resolved.

### 4.3 `GET /api/jobs` — list all jobs **[REQUIRED]**

Returns all jobs with summary status. Paginated, 20 per page.

### 4.4 `POST /api/webhook/bolna` — receive call results **[REQUIRED]**

Bolna calls this when a call ends. Payload must include `job_id` and `participant_id` in metadata (you set these when initiating the call).

**Expected payload from Bolna:**
```json
{
  "call_id": "...",
  "status": "completed",
  "transcript": "Agent: Hi is this Priya?...",
  "metadata": {
    "job_id": "uuid",
    "participant_id": "uuid",
    "call_type": "first"
  }
}
```

**What this does:**
1. Routes to the correct job worker via `jobId`
2. Calls the transcript parser (LLM)
3. Stores extracted slots to `slots` table
4. Updates `JobParticipant` status
5. Releases `callLock` on participant
6. Stores tone notes to `JobParticipant.toneNotes`
7. Emits WebSocket event to job room
8. Triggers next step in worker (re-rank → next call OR resolve)

### 4.5 `POST /api/jobs/:jobId/cancel` — cancel a job **[REQUIRED]**

Sets job status to FAILED, releases any active call locks, removes from queue.

---

## 5. The Call Worker — Core Logic

This is the most important part. Implement as a BullMQ worker that processes `processJob` queue items.

### 5.1 Entry point

```
processJob(jobId):
  1. Set job status → CALLING
  2. Build ranked call queue (see section 5.2)
  3. Call next person in queue (see section 5.3)
```

### 5.2 Building the ranked call queue **[REQUIRED]**

Score each `JobParticipant` with `pending` status:

```
score = (priority * 30) + (localTimeOk ? 20 : -100) + (10 - attempts * 3)
```

- `priority`: the value set by operator (1–3), multiplied heavily
- `localTimeOk`: check participant's phone country code, estimate timezone, only call between 08:00–20:00 local time. If outside window, score is disqualifying (-100) — skip until tomorrow
- `attempts`: penalise people who haven't been picking up

Sort descending. This ordered list is the call queue for this pass.

> Re-run this ranking function after EVERY completed call. The queue is not static.

### 5.3 Calling the next person **[REQUIRED]**

```
callNext(jobId):
  1. Get top-ranked PENDING participant
  2. If none: go to conflict resolver (section 5.5)
  3. Check participant.callLock:
     - if true: skip this person, try next in queue
     - if false: continue
  4. Check for recent answered call (within 2 hours) in call_log:
     - if exists: mark as ANSWERED, reuse existing slots, skip the call
     - if not: proceed to call
  5. Set participant.callLock = true (atomic DB update, check-and-set)
  6. Determine call type:
     - attempts == 0: "first"
     - negotiation needed: "negotiation" (see section 5.5)
     - slot confirmed: "confirmation"
  7. Build prompt (section 6)
  8. Call Bolna API with prompt + metadata {job_id, participant_id, call_type}
  9. Set JobParticipant.status = CALLING
  10. Emit WS event: { type: "participant_calling", participantId, name }
  11. Return — webhook will trigger next step
```

### 5.4 Handling no-answer **[REQUIRED]**

When webhook returns `status: no_answer`:

```
1. Increment JobParticipant.attempts
2. Release callLock
3. If attempts < 3:
   a. Send Twilio SMS: "Hi [name], we tried to reach you about scheduling a meeting for [organiser]. We'll try again in 30 minutes."
   b. Enqueue delayed BullMQ job: delay = 30 minutes, calls callNext for this job
4. If attempts >= 3:
   a. Set status = UNREACHABLE
   b. Emit WS event: { type: "participant_unreachable", participantId, name }
   c. Proceed to next in queue (call callNext again immediately)
```

### 5.5 Conflict resolver **[REQUIRED]**

Called when all participants are ANSWERED or UNREACHABLE.

```
resolve(jobId):

PHASE 1 — strict overlap:
  - Get all slots for all ANSWERED participants
  - Filter out slots with bookedByJobId set (already taken)
  - Find time windows where ALL participants are free
  - If found: go to CONFIRM with that slot

PHASE 2 — maximum coverage:
  - If no full overlap, find the slot where the most participants are free
  - If this slot has all REQUIRED participants free: go to CONFIRM
  - If a REQUIRED participant is blocking: go to PHASE 3

PHASE 3 — negotiation:
  - Identify the REQUIRED participant(s) blocking the best slot
  - For each blocker (max 1 negotiation round per participant):
    a. Set their call type to "negotiation"
    b. extraContext = { proposed_slot, why: "all others are free at this time" }
    c. Call them (go through callNext flow)
    d. Wait for webhook — if they accept, go to CONFIRM
    e. If they decline, try Phase 2 again with updated slots
  - If still no resolution after one negotiation round: pick the slot with most coverage, flag REQUIRED participants who couldn't make it, go to CONFIRM with a warning

CONFIRM:
  - Set slot.bookedByJobId = jobId
  - Set job.finalSlot = chosen datetime
  - Set job.status = CONFIRMED
  - Set job.reasoningLog = JSON summary of how slot was chosen
  - Emit WS event: { type: "job_resolved", finalSlot, reasoning }
  - Make confirmation calls to all ANSWERED participants (queue as separate BullMQ jobs)
  - Create Google Calendar event (if enabled)
  - Post Slack message (if configured)
```

Store every phase decision in `reasoningLog` so the dashboard can show it.

---

## 6. Prompt Builder **[REQUIRED]**

This function generates the Bolna agent system prompt dynamically per call.

```typescript
function buildAgentPrompt(
  job: Job,
  participant: Participant,
  jobParticipant: JobParticipant,
  callType: 'first' | 'negotiation' | 'confirmation',
  extra?: {
    proposedSlot?: string,
    previousPreference?: string,
    finalSlot?: string,
    allParticipantNames?: string[]
  }
): string
```

### 6.1 Base context (included in all call types)

```
You are a scheduling assistant calling on behalf of {organiserName}, 
who is {organiserRole} at {organiserCompany}.

The meeting is: {meetingPurpose}
Duration: {durationMinutes} minutes
Urgency: {urgency}

You are calling {participantName}.
Tone: {tonePreference === 'formal' ? 'professional and polite' : 'friendly and conversational'}

{extraContext ? 'Additional context: ' + extraContext : ''}
{jobParticipant.toneNotes ? 'Note from previous interaction: ' + jobParticipant.toneNotes : ''}
```

### 6.2 First call addition

```
Your goal is to find out what times work for them.

DO NOT say "what are your available time slots" — this sounds robotic.
Instead, ask naturally:
- "Does anything stand out as good or bad for you this week?"  
- "Is there a day that definitely doesn't work?"
- "How does your week look generally?"

Once you have 2-3 time preferences, confirm you've got what you need and end the call warmly.
Keep the call under 2 minutes.
Do not mention other participants by name.

Handle these situations gracefully:
- If they ask "who is this?": explain you're a scheduling assistant for {organiserName}
- If they say "just email me": say you'll pass that on, but ask if there's any day that definitely doesn't work
- If they don't have their calendar: ask roughly — morning vs afternoon preference, any days to avoid
- If they decline entirely: thank them and end the call professionally
```

### 6.3 Negotiation call addition

```
You've spoken with {participantName} before — don't re-introduce the meeting.
Start with: "Hi {participantName}, it's the scheduling assistant again — just a quick update."

The group is available at: {proposedSlot}
{participantName} previously indicated: "{previousPreference}"

Ask directly if {proposedSlot} could work for them.
Explain that it works well for everyone else in the group.
Be collaborative, not pushy. If they push back, ask what small adjustment would help.
Keep this call under 90 seconds.
```

### 6.4 Confirmation call addition

```
The meeting is confirmed for: {finalSlot}
Other participants: {allParticipantNames.join(', ')}

Tell them:
1. The meeting is confirmed — date, time, duration
2. {organiserName} will send a calendar invite to their email
3. Ask "does that all sound right?"

If they say yes: end warmly.
If they raise an issue: acknowledge it and say you'll pass it to {organiserName}.
Keep this call under 60 seconds.
```

---

## 7. Transcript Parser **[REQUIRED]**

After every call, fire this function using the Anthropic SDK.

```typescript
async function parseTranscript(transcript: string, callType: string): Promise<ParsedCall> {
  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-20250514',
    max_tokens: 1000,
    messages: [{
      role: 'user',
      content: `Extract structured data from this scheduling call transcript.
Return ONLY valid JSON, no other text, no markdown.

{
  "outcome": "answered | declined | no_answer | confirmed",
  "availableSlots": [
    { "day": "string e.g. Wednesday", "timeOfDay": "morning|afternoon|evening|specific e.g. 3pm", "confidence": "high|medium|low" }
  ],
  "unavailableTimes": [
    { "day": "string", "reason": "string or null" }
  ],
  "softPreferences": ["string array e.g. prefers mornings"],
  "objections": ["string array e.g. Tuesday is completely blocked"],
  "verballyConfirmed": true | false | null,
  "tone": "cooperative | rushed | hesitant | chatty | neutral",
  "toneNotes": "short string for next call, e.g. sounded rushed — keep brief",
  "rawSummary": "1-2 sentence plain english summary"
}

Call type: ${callType}
Transcript:
${transcript}`
    }]
  })
  
  return JSON.parse(response.content[0].text)
}
```

Store the full parsed result as JSON in `CallLog.extractedData`.
Map `availableSlots` to `Slot` records in the database.
Store `toneNotes` in `JobParticipant.toneNotes`.

---

## 8. WebSocket Events

Use Socket.io. Clients join a room by job ID on connect.

```typescript
// Client joins room
socket.emit('join_job', { jobId: 'uuid' })

// Server emits these events to the room:
socket.to(jobId).emit('job_update', payload)
```

### Event payloads

```typescript
// Participant is being called
{ type: 'participant_calling', participantId, name, attemptNumber }

// Call ended — answered
{ type: 'participant_answered', participantId, name, slotsCollected: number, tone }

// No answer
{ type: 'participant_no_answer', participantId, name, attemptNumber, nextRetryAt }

// Unreachable after 3 attempts
{ type: 'participant_unreachable', participantId, name }

// Availability reused from recent call
{ type: 'participant_reused', participantId, name, originalCallAt }

// Conflict resolver started
{ type: 'resolving', phase: 1 | 2 | 3, message: string }

// Job complete
{ type: 'job_resolved', finalSlot: ISO8601, reasoning: string, participantsConfirmed: string[] }

// Job failed
{ type: 'job_failed', reason: string }
```

---

## 9. Frontend — Pages and Components

### 9.1 Page: `/` — Job list **[REQUIRED]**

- Table of all jobs
- Columns: meeting purpose, organiser, participants count, status badge, created at, action
- Status badges: PENDING (gray), CALLING (blue, pulsing), RESOLVING (amber), CONFIRMED (green), FAILED (red)
- Click any row → navigate to `/jobs/:jobId`
- Button: "New Meeting" → navigate to `/jobs/new`

### 9.2 Page: `/jobs/new` — Create job **[REQUIRED]**

Form fields:
- Organiser name (text, required)
- Organiser role (text, required)
- Organiser company (text, required)
- Meeting purpose (text, required)
- Duration (select: 15 / 30 / 45 / 60 minutes)
- Urgency (select: "This week" / "This month" / "Flexible" / custom)
- Tone preference (toggle: Casual / Formal)
- Extra context (textarea, optional, max 300 chars)

Participants section (repeatable, min 1, max 8):
- Name (text, required)
- Phone (text, required, with country code)
- Role (select: Required / Optional)
- Priority (select: Low / Medium / High)
- Add/remove participant buttons

Submit button: "Schedule Meeting" → POST /api/jobs → redirect to `/jobs/:jobId`

Validation:
- At least 2 participants required
- Phone numbers must be valid E.164 format
- Duration must be set
- Meeting purpose required

### 9.3 Page: `/jobs/:jobId` — Live job dashboard **[REQUIRED]**

This is the most important page. It connects to the WebSocket room on mount.

**Layout sections:**

**Header:**
- Meeting purpose (large)
- Organiser name + role + company
- Status badge (auto-updates via WS)
- Duration + urgency + tone

**Timeline (left column, ~60% width):**
- Chronological list of events as they happen
- Each event is a card: icon + description + timestamp
- Events come from WebSocket
- Auto-scrolls to bottom on new event
- Examples:
  - "Calling Priya Mehta (attempt 1)..."
  - "Priya answered — collected 3 time slots"
  - "Arjun did not answer — SMS sent, retrying in 30 min"
  - "Conflict resolver started — checking overlap"
  - "No full overlap found — entering negotiation phase"
  - "Calling Priya for negotiation — Wednesday 3 PM works for others"
  - "Meeting confirmed: Wednesday 18th at 3:00 PM"

**Participants panel (right column, ~40% width):**
- Card per participant
- Name, role, priority badge
- Status indicator (color + icon): pending / calling (spinner) / answered / unreachable
- Collected slots (shown after answered)
- Attempts count
- Tone note (small italic text)

**Final result card (shown when CONFIRMED):**
- Large: confirmed date + time
- Duration
- List of all confirmed participants
- Reasoning log — collapsible — shows which phase resolved it and why

### 9.4 Component: Real-time status badge **[REQUIRED]**

```
PENDING  → gray pill, "Pending"
CALLING  → blue pill with pulse animation, "In Progress"
RESOLVING → amber pill, "Finding Slot"
CONFIRMED → green pill, "Confirmed"
FAILED   → red pill, "Failed"
```

---

## 10. Bolna Integration **[REQUIRED]**

### 10.1 Initiating a call

```typescript
async function initiateCall(params: {
  phone: string,
  agentPrompt: string,
  jobId: string,
  participantId: string,
  callType: string
}) {
  const response = await fetch('https://api.bolna.dev/call', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.BOLNA_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      recipient_phone_number: params.phone,
      agent_config: {
        system_prompt: params.agentPrompt,
        voice: 'en-IN-female',   // Indian English female — adjust as needed
        max_duration_seconds: 180
      },
      metadata: {
        job_id: params.jobId,
        participant_id: params.participantId,
        call_type: params.callType
      },
      webhook_url: `${process.env.BASE_URL}/api/webhook/bolna`
    })
  })
  return response.json()
}
```

### 10.2 Webhook verification

Verify the webhook is from Bolna using their signature header. Check Bolna docs for the exact header name and HMAC method. Store `BOLNA_WEBHOOK_SECRET` in env.

---

## 11. Environment Variables

```
DATABASE_URL=postgresql://...
REDIS_URL=redis://localhost:6379
BOLNA_API_KEY=...
BOLNA_WEBHOOK_SECRET=...
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_PHONE_NUMBER=+1...
ANTHROPIC_API_KEY=...
GOOGLE_CALENDAR_CLIENT_ID=...       # optional
GOOGLE_CALENDAR_CLIENT_SECRET=...   # optional
SLACK_WEBHOOK_URL=...               # optional
BASE_URL=https://your-domain.com    # used for Bolna webhook callback
PORT=3000
```

---

## 12. Implementation Order

Build and verify each phase before starting the next.

### Phase 1 — Foundation
- [ ] Prisma schema + migrations
- [ ] `POST /api/jobs` endpoint
- [ ] `GET /api/jobs/:jobId` endpoint
- [ ] Basic React frontend with job creation form
- [ ] Job list page

### Phase 2 — Single call working end-to-end
- [ ] BullMQ + Redis setup
- [ ] Call worker: calls first participant only
- [ ] Bolna API integration (initiating call)
- [ ] Webhook receiver
- [ ] Transcript parser (Anthropic SDK)
- [ ] Slots stored to DB
- [ ] WebSocket setup + job room
- [ ] Dashboard page receives WS events

### Phase 3 — Full sequential flow
- [ ] Call lock (atomic check-and-set)
- [ ] Ranking function
- [ ] No-answer handling + Twilio SMS
- [ ] Delayed retry via BullMQ
- [ ] Re-ranking after each call
- [ ] Recent call reuse logic (2-hour window)
- [ ] All three call types (first / negotiation / confirmation)

### Phase 4 — Conflict resolver
- [ ] Phase 1: strict overlap
- [ ] Phase 2: maximum coverage
- [ ] Phase 3: negotiation call
- [ ] Reasoning log
- [ ] Job confirmed state + final slot stored

### Phase 5 — Polish
- [ ] Google Calendar event creation
- [ ] Slack notification
- [ ] Cancel job endpoint
- [ ] Error handling + job failure states
- [ ] Dashboard reasoning log display

---

## 13. Error Handling Rules

- If Bolna API call fails: retry once after 60 seconds. If second attempt fails, mark participant as UNREACHABLE and continue.
- If transcript parser fails: store raw transcript, mark slots as empty, set toneNotes to null, continue job.
- If conflict resolver finds no slot after all phases: set job status to FAILED, emit `job_failed` WS event with reason.
- If WebSocket client disconnects and reconnects: on reconnect, client should fetch `/api/jobs/:jobId` for current state, then re-join WS room.
- All API errors must return `{ error: string, code: string }` with appropriate HTTP status.
- All unhandled errors must be caught, logged, and must not crash the worker.

---

## 14. Things NOT to Build

Do not build:
- User authentication / login (out of scope)
- Parallel calls to multiple participants at once (explicitly sequential)
- A chatbot interface
- Call recording storage (transcript text only)
- Custom voice cloning
- Mobile app

---

## 15. Key Constraints to Respect

1. **One call at a time per participant** — `callLock` must be checked atomically before every call. Never call the same person twice simultaneously even if they are in two different jobs.

2. **Slot ownership** — a slot marked `bookedByJobId` must never be offered to another job. Always filter these out in the conflict resolver.

3. **Participant deduplication** — phone number is the unique key. Always look up by phone before creating. Never create two participant records with the same phone.

4. **Natural language only** — the agent must never ask "what are your available time slots?" — prompt builder must enforce conversational language as specified in section 6.

5. **Job isolation** — workers for different jobs must not share state. Each job's worker reads and writes only to records scoped to its jobId (except the global participants table and callLock).

6. **Webhook routing** — always route webhooks by `job_id` from metadata. Never assume a webhook belongs to the most recently created job.
