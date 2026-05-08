# Architecture — Meeting Orchestrator

## System Overview

```
┌─────────────────────────────────────────────────────────────┐
│                       Frontend (Next.js)                     │
│                                                              │
│  /                    /jobs/new         /jobs/[jobId]        │
│  Job List             Create Form       Live Dashboard       │
│                                                              │
│  /dev/calls                                                  │
│  Call Simulator (dev mode)                                   │
└──────────────┬──────────────────────────┬───────────────────┘
               │ REST API                 │ Socket.io
               ▼                          ▼
┌─────────────────────────────────────────────────────────────┐
│                      Backend (Express)                       │
│                                                              │
│  Routes:  /api/jobs  /api/webhook  /api/simulator           │
│                                                              │
│  ┌───────────────┐  ┌────────────────┐  ┌───────────────┐  │
│  │  Job Worker    │  │ Transcript     │  │ Conflict      │  │
│  │  (BullMQ)     │  │ Parser         │  │ Resolver      │  │
│  │               │  │ (Gemini Flash) │  │ (3-phase)     │  │
│  └───────┬───────┘  └────────────────┘  └───────────────┘  │
│          │                                                   │
│  ┌───────▼───────┐                                          │
│  │ Call Service   │                                          │
│  │ ┌───────────┐ │                                          │
│  │ │ Simulator │ │  ← CALL_MODE=simulator (dev)             │
│  │ ├───────────┤ │                                          │
│  │ │ Bolna API │ │  ← CALL_MODE=bolna (prod)                │
│  │ └───────────┘ │                                          │
│  └───────────────┘                                          │
└──────────────┬──────────────────────────────────────────────┘
               │
    ┌──────────┼──────────┐
    ▼          ▼          ▼
┌────────┐ ┌───────┐ ┌──────────┐
│PostgreSQL│ │ Redis │ │ Gemini   │
│(Prisma) │ │(Queue)│ │ 2.5 Flash│
└────────┘ └───────┘ └──────────┘
```

## Call Flow (Simulator Mode)

1. Job created → BullMQ `processJob` queue
2. Worker sets job status to `CALLING`
3. Worker ranks participants by `(priority*30) + (timeOk?20:-100) + (10-attempts*3)`
4. Picks top-ranked PENDING participant
5. Checks `callLock` (atomic) — skips if locked
6. Checks for recent call reuse (2hr window)
7. Builds agent prompt via `promptBuilder`
8. `callService` creates simulator conversation:
   - Stores in `activeConversations` map
   - Emits to WebSocket: `simulator_call_start` + agent opening message
9. User on `/dev/calls` sees the message, types replies as participant
10. Each user reply → `POST /api/simulator/respond` → `agentChat.ts` generates agent reply via Gemini
11. Agent drives conversation (asks follow-ups, confirms times, wraps up naturally)
12. When agent sets `endCall: true` → call auto-ends, OR user manually ends via buttons
13. Transcript → Gemini parser → extracts `startHour`/`endHour` per slot (24h format)
14. `slotMapper` uses LLM-extracted hours directly (no regex interpretation needed)
15. Slots stored to DB, participant status updated
16. WebSocket event emitted to job dashboard
17. Worker calls `callNext()` → re-ranks → next participant
18. When all done → conflict resolver (3 phases)
19. Result: job confirmed or failed

## Slot Extraction Pipeline

```
User says "after 2 PM on Wednesday"
        │
        ▼
Transcript Parser (Gemini)
        │ extracts: { day: "Wednesday", timeOfDay: "after 2pm", startHour: 14, endHour: 20 }
        ▼
Slot Mapper
        │ uses startHour/endHour directly → Wed 14:00–20:00
        │ (regex fallback only if LLM omits hours)
        ▼
DB: Slot { startTime: Wed 14:00, endTime: Wed 20:00 }
```

## Conflict Resolution Phases

- **Phase 1**: Strict overlap — find slot where ALL participants are free. Computes actual intersection: `max(all starts)` to `min(all ends)`, validates it fits meeting duration.
- **Phase 2**: Maximum coverage — find slot covering most participants, check if all REQUIRED are covered
- **Phase 3**: Negotiation — call blocking REQUIRED participants to propose the best found slot

## Intersection Computation

Given participant slots that overlap in time, the resolver computes:
- `start = max(slot1.startTime, slot2.startTime, ...)`
- `end = min(slot1.endTime, slot2.endTime, ...)`
- Valid only if `end - start >= meetingDuration`
