import { describe, it, expect, beforeAll } from 'vitest';
import {
  checkServer,
  clearAll,
  createJob,
  getJob,
  driveAllCalls,
  waitForJobDone,
  uniquePhone,
  sleep,
} from './helpers';

beforeAll(async () => {
  const ok = await checkServer();
  if (!ok) throw new Error('Server not running at localhost:3000');
});

describe('smoke: 2 participants end-to-end', () => {
  it('creates job, drives calls, verifies timeline + transcripts', async () => {
    await clearAll();

    const phone1 = uniquePhone();
    const phone2 = uniquePhone();

    const jobId = await createJob({
      organiserName: 'Smoke Tester',
      organiserRole: 'QA',
      organiserCompany: 'TestCo',
      meetingPurpose: 'Smoke test meeting',
      durationMinutes: 30,
      urgency: 'this week',
      tonePreference: 'casual',
      participants: [
        { name: 'Alice Smoke', phone: phone1, role: 'required', priority: 2 },
        { name: 'Bob Smoke', phone: phone2, role: 'required', priority: 2 },
      ],
    });

    expect(jobId).toBeTruthy();
    await sleep(1_000);

    const responses = new Map([
      [phone1, [
        "Yes hi, I'm free to talk.",
        "I can do Tuesday 2pm to 5pm or Wednesday 10am to 12pm.",
        "Sounds good!",
      ]],
      [phone2, [
        "Hello, sure.",
        "Tuesday 3pm to 6pm works for me, or Thursday morning.",
        "Great, thanks!",
      ]],
    ]);

    await driveAllCalls(jobId, responses);
    const job = await waitForJobDone(jobId);

    // Job finished
    expect(['CONFIRMED', 'FAILED']).toContain(job.status);

    // Timeline events persisted
    expect(job.timelineEvents.length).toBeGreaterThan(0);
    const types = job.timelineEvents.map((e: any) => e.type);
    expect(types).toContain('participant_calling');

    // Call logs with transcripts and messages
    expect(job.callLogs.length).toBeGreaterThan(0);
    for (const cl of job.callLogs) {
      expect(cl.transcript).toBeTruthy();
      expect(cl.messages).toBeTruthy();
      const msgs = JSON.parse(cl.messages);
      expect(msgs.length).toBeGreaterThanOrEqual(2);
      expect(msgs[0].sender).toBe('agent');
    }

    console.log(`Smoke test: status=${job.status}, timeline=${job.timelineEvents.length} events, callLogs=${job.callLogs.length}`);
  });
});
