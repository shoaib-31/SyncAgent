import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import {
  checkServer,
  clearAll,
  createJob,
  getJob,
  driveAllCalls,
  waitForJobDone,
  uniquePhone,
  sleep,
  type TestScenario,
} from './helpers';

beforeAll(async () => {
  const ok = await checkServer();
  if (!ok) throw new Error('Server is not running at localhost:3000. Start it with: npm run dev:server');
});

const RUNS_PER_SCENARIO = 2;

const cooperativeReplies = [
  [
    "Yes, this is me. Sure, I have a moment.",
    "I'm free on Tuesday between 2pm and 5pm, and also Wednesday morning from 10am to 12pm.",
    "That works for me. Thanks!",
  ],
  [
    "Hey, yes speaking. What's this about?",
    "I can do Monday afternoon, say 1pm to 4pm. Or Thursday anytime after 3pm.",
    "Sounds good, let me know.",
  ],
  [
    "Yeah hi. Go ahead.",
    "Wednesday 9am to 11am works, or Friday 2pm to 6pm.",
    "Perfect, either of those days.",
  ],
  [
    "Hello? Oh yes, hi. Sure.",
    "I'm available Tuesday all day really, or Thursday morning before noon.",
    "Great, just send me a confirmation.",
  ],
  [
    "Yes hi! I was expecting this call.",
    "How about Monday 10am to 1pm, or Wednesday 3pm to 5pm?",
    "Either works for me, go with whatever fits others.",
  ],
];

const hesitantReplies = [
  [
    "Um, who is this?",
    "Oh, okay. I'm not sure about my schedule... maybe Tuesday? Afternoon perhaps?",
    "Let me think... between 2 and 4 could work. I'll try to make it.",
  ],
  [
    "Yes? I'm a bit busy right now.",
    "I might be free Wednesday morning... not 100% sure though.",
    "Probably 10 to 12, but don't hold me to it.",
  ],
  [
    "Hello... yes, I guess.",
    "My schedule is pretty full. Maybe Friday late afternoon?",
    "Like 4 to 6pm maybe. I'll have to check.",
  ],
  [
    "Who? Oh, the scheduling thing. Right.",
    "I think Thursday could work. Maybe after lunch?",
    "Around 1 to 3pm, tentatively.",
  ],
  [
    "Hmm, okay sure, make it quick.",
    "I'm possibly free Monday. Not morning though.",
    "Afternoon, like 2 to 5. But I might have a conflict.",
  ],
];

const mixedReplies = [
  [
    "Yes hi, what's up?",
    "Monday is completely booked. Tuesday 3pm to 6pm could work.",
    "Yeah, Tuesday afternoon is my best bet.",
  ],
  [
    "Speaking. What do you need?",
    "I'm out of office Monday and Tuesday. Wednesday I'm free from 9am to 2pm.",
    "Wednesday works best for me.",
  ],
  [
    "Hey! Sure, I can talk.",
    "I've got back-to-back meetings Monday through Wednesday. Thursday 10am to 4pm is wide open.",
    "Thursday for sure.",
  ],
  [
    "Yes, hello. I have about two minutes.",
    "Only slot I have this week is Friday 11am to 1pm.",
    "That's the only window, sorry.",
  ],
  [
    "Hi there. Okay, let's do this quickly.",
    "Tuesday morning 8am to 10am, or Wednesday all afternoon from 1pm to 5pm.",
    "Either one, preference for Wednesday.",
  ],
];

const replyVariants = [cooperativeReplies, hesitantReplies, mixedReplies];

function pickReplies(runIndex: number, participantIndex: number): string[] {
  const variantSet = replyVariants[(runIndex + participantIndex) % replyVariants.length];
  return variantSet[(runIndex * 3 + participantIndex * 7) % variantSet.length];
}

function makeScenario(
  name: string,
  participantCount: number,
  runIndex: number,
  opts: { mixedPriority?: boolean } = {}
): { scenario: TestScenario; responseMap: Map<string, string[]> } {
  const participants: TestScenario['participants'] = [];
  const responseMap = new Map<string, string[]>();

  for (let i = 0; i < participantCount; i++) {
    const phone = uniquePhone();
    const pName = `${name}_P${i + 1}_R${runIndex}`;
    const role: 'required' | 'optional' =
      opts.mixedPriority && i === 0 ? 'optional' : 'required';
    const priority = opts.mixedPriority
      ? (i === participantCount - 1 ? 3 : i === 0 ? 1 : 2)
      : 2;

    participants.push({ name: pName, phone, role, priority });
    responseMap.set(phone, pickReplies(runIndex, i));
  }

  return {
    scenario: {
      organiserName: 'Test Organiser',
      organiserRole: 'Test Manager',
      organiserCompany: 'TestCo',
      meetingPurpose: `${name} meeting (run ${runIndex + 1})`,
      durationMinutes: 30,
      urgency: 'this week',
      tonePreference: 'casual',
      participants,
    },
    responseMap,
  };
}

async function runScenario(
  scenarioName: string,
  participantCount: number,
  runIndex: number,
  opts: { mixedPriority?: boolean } = {}
) {
  await clearAll();

  const { scenario, responseMap } = makeScenario(
    scenarioName,
    participantCount,
    runIndex,
    opts
  );

  const jobId = await createJob(scenario);
  expect(jobId).toBeTruthy();

  await sleep(1_000);

  await driveAllCalls(jobId, responseMap);

  const finishedJob = await waitForJobDone(jobId);

  expect(['CONFIRMED', 'FAILED']).toContain(finishedJob.status);

  // --- Verify timeline events persisted ---
  expect(finishedJob.timelineEvents).toBeDefined();
  expect(Array.isArray(finishedJob.timelineEvents)).toBe(true);
  expect(finishedJob.timelineEvents.length).toBeGreaterThan(0);

  for (const te of finishedJob.timelineEvents) {
    expect(te.id).toBeTruthy();
    expect(te.type).toBeTruthy();
    expect(te.message).toBeTruthy();
    expect(te.createdAt).toBeTruthy();
  }

  const eventTypes = finishedJob.timelineEvents.map((te: any) => te.type);
  expect(eventTypes).toContain('participant_calling');

  if (finishedJob.status === 'CONFIRMED') {
    expect(eventTypes).toContain('participant_answered');
    expect(eventTypes).toContain('job_resolved');
    expect(finishedJob.finalSlot).toBeTruthy();
  }

  if (finishedJob.status === 'FAILED') {
    expect(eventTypes).toContain('job_failed');
  }

  // --- Verify call logs persisted ---
  expect(finishedJob.callLogs).toBeDefined();
  expect(Array.isArray(finishedJob.callLogs)).toBe(true);
  expect(finishedJob.callLogs.length).toBeGreaterThan(0);

  for (const cl of finishedJob.callLogs) {
    expect(cl.id).toBeTruthy();
    expect(cl.participantId).toBeTruthy();
    expect(cl.callType).toBeTruthy();
    expect(cl.outcome).toBeTruthy();
    expect(cl.createdAt).toBeTruthy();

    // Transcript (raw text) must be stored
    expect(cl.transcript).toBeTruthy();
    expect(typeof cl.transcript).toBe('string');
    expect(cl.transcript.length).toBeGreaterThan(10);

    // Messages (structured JSON) must be stored
    expect(cl.messages).toBeTruthy();
    const messages = JSON.parse(cl.messages);
    expect(Array.isArray(messages)).toBe(true);
    expect(messages.length).toBeGreaterThanOrEqual(2);

    for (const msg of messages) {
      expect(msg.id).toBeTruthy();
      expect(msg.sender).toMatch(/^(agent|user)$/);
      expect(msg.content).toBeTruthy();
      expect(msg.timestamp).toBeTruthy();
      expect(msg.jobId).toBe(jobId);
    }

    // First message should be from the agent (opening)
    expect(messages[0].sender).toBe('agent');

    // Extracted data should be parseable JSON
    if (cl.extractedData) {
      const parsed = JSON.parse(cl.extractedData);
      expect(parsed.outcome).toBeTruthy();
      expect(Array.isArray(parsed.availableSlots)).toBe(true);
    }
  }

  // --- Verify timeline events have timestamps in order ---
  const timestamps = finishedJob.timelineEvents.map((te: any) => new Date(te.createdAt).getTime());
  for (let i = 1; i < timestamps.length; i++) {
    expect(timestamps[i]).toBeGreaterThanOrEqual(timestamps[i - 1]);
  }

  // --- Verify participants have correct states ---
  for (const jp of finishedJob.participants) {
    expect(['ANSWERED', 'CONFIRMED', 'UNREACHABLE', 'NO_ANSWER']).toContain(jp.status);
  }

  return finishedJob;
}

// ─── 2 Participants, Equal Priority ───

describe('2 participants, equal priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('2eq', 2, i);
    });
  }
});

// ─── 2 Participants, Mixed Priority ───

describe('2 participants, mixed priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('2mix', 2, i, { mixedPriority: true });
    });
  }
});

// ─── 3 Participants, Equal Priority ───

describe('3 participants, equal priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('3eq', 3, i);
    });
  }
});

// ─── 3 Participants, Mixed Priority ───

describe('3 participants, mixed priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('3mix', 3, i, { mixedPriority: true });
    });
  }
});

// ─── 5 Participants, Equal Priority ───

describe('5 participants, equal priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('5eq', 5, i);
    });
  }
});

// ─── 5 Participants, Mixed Priority ───

describe('5 participants, mixed priority', () => {
  for (let i = 0; i < RUNS_PER_SCENARIO; i++) {
    it(`run ${i + 1}`, async () => {
      await runScenario('5mix', 5, i, { mixedPriority: true });
    });
  }
});
