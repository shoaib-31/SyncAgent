import dotenv from 'dotenv';
import path from 'path';
dotenv.config({ path: path.resolve(__dirname, '..', '.env.test') });

const API_URL = process.env.API_URL || 'http://localhost:3002';

export async function api<T = any>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API ${options?.method || 'GET'} ${path} failed (${res.status}): ${body}`);
  }
  return res.json();
}

export async function checkServer(): Promise<boolean> {
  try {
    await api('/api/health');
    return true;
  } catch {
    return false;
  }
}

export async function clearAll() {
  await api('/api/simulator/clear', { method: 'POST' });

  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    await prisma.job.updateMany({
      where: { status: { in: ['PENDING', 'CALLING', 'RESOLVING'] } },
      data: { status: 'FAILED' },
    });
    await prisma.participant.updateMany({
      where: { callLock: true },
      data: { callLock: false },
    });
    await sleep(1_500);

    await prisma.timelineEvent.deleteMany();
    await prisma.callLog.deleteMany();
    await prisma.slot.deleteMany();
    await prisma.jobParticipant.deleteMany();
    await prisma.job.deleteMany();
    await prisma.participant.deleteMany();
  } finally {
    await prisma.$disconnect();
  }

  await api('/api/health');
}

export interface TestParticipant {
  name: string;
  phone: string;
  role: 'required' | 'optional';
  priority: number;
}

export interface TestScenario {
  organiserName: string;
  organiserRole: string;
  organiserCompany: string;
  meetingPurpose: string;
  durationMinutes: number;
  urgency: string;
  tonePreference: 'casual' | 'formal';
  extraContext?: string;
  participants: TestParticipant[];
}

export async function createJob(scenario: TestScenario): Promise<string> {
  const data = await api<{ jobId: string }>('/api/jobs', {
    method: 'POST',
    body: JSON.stringify(scenario),
  });
  return data.jobId;
}

export async function getJob(jobId: string) {
  return api(`/api/jobs/${jobId}`);
}

interface ActiveCall {
  jobId: string;
  participantId: string;
  participantName: string;
  participantPhone: string;
  callType: string;
  messageCount: number;
  messages: any[];
}

export async function getActiveCalls(): Promise<ActiveCall[]> {
  return api('/api/simulator/active');
}

export async function respond(jobId: string, participantId: string, content: string) {
  return api<{ received: boolean; endCall: boolean }>('/api/simulator/respond', {
    method: 'POST',
    body: JSON.stringify({ jobId, participantId, content }),
  });
}

export async function endCall(jobId: string, participantId: string, outcome = 'answered') {
  return api('/api/simulator/end-call', {
    method: 'POST',
    body: JSON.stringify({
      type: 'simulator_call_end',
      jobId,
      participantId,
      transcript: '',
      outcome,
    }),
  });
}

export async function waitForJobDone(
  jobId: string,
  opts: { timeoutMs?: number; pollMs?: number } = {}
): Promise<any> {
  const { timeoutMs = 600_000, pollMs = 2_000 } = opts;
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const job = await getJob(jobId);
    if (job.status === 'CONFIRMED' || job.status === 'FAILED') return job;
    await sleep(pollMs);
  }

  const job = await getJob(jobId);
  throw new Error(`Job ${jobId} did not finish within ${timeoutMs}ms (status: ${job.status})`);
}

async function waitForNoActiveCall(
  jobId: string,
  participantId: string,
  timeoutMs = 120_000,
): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const calls = await getActiveCalls();
    if (!calls.find((c) => c.jobId === jobId && c.participantId === participantId)) return;
    await sleep(400);
  }
}

async function driveOneCall(
  jobId: string,
  call: ActiveCall,
  responses: string[],
): Promise<void> {
  for (const text of responses) {
    const activeCalls = await getActiveCalls();
    const stillActive = activeCalls.find(
      (c) => c.jobId === jobId && c.participantId === call.participantId
    );
    if (!stillActive) return;

    const result = await respond(jobId, call.participantId, text);
    if (result.endCall) return;

    await sleep(500);
  }

  await sleep(1_000);
  const remaining = await getActiveCalls();
  const stillThere = remaining.find(
    (c) => c.jobId === jobId && c.participantId === call.participantId
  );
  if (stillThere) {
    await endCall(jobId, call.participantId, 'answered');
  }

  await waitForNoActiveCall(jobId, call.participantId);
}

export async function driveAllCalls(
  jobId: string,
  responsesByPhone: Map<string, string[]>,
  timeoutMs = 600_000,
): Promise<void> {
  const handledFirstCalls = new Set<string>();
  const start = Date.now();

  while (Date.now() - start < timeoutMs) {
    const job = await getJob(jobId);
    if (job.status === 'CONFIRMED' || job.status === 'FAILED') return;

    const calls = await getActiveCalls();
    const myCall = calls.find((c) => c.jobId === jobId);

    if (!myCall) {
      await sleep(2_000);
      continue;
    }

    const isFirstCall = myCall.callType === 'first';
    const firstKey = `${myCall.participantId}:first`;

    if (isFirstCall && !handledFirstCalls.has(firstKey)) {
      handledFirstCalls.add(firstKey);
      const responses = responsesByPhone.get(myCall.participantPhone);
      if (responses) {
        await driveOneCall(jobId, myCall, responses);
        await sleep(1_000);
        continue;
      }
    }

    // For non-first calls or first calls without scripted responses: respond cooperatively and end
    try {
      const result = await respond(jobId, myCall.participantId, "Yes, that time works for me. I can make it.");
      if (!result.endCall) {
        await sleep(1_000);
        const still = await getActiveCalls();
        if (still.find((c) => c.jobId === jobId && c.participantId === myCall.participantId)) {
          await endCall(jobId, myCall.participantId, 'answered');
        }
      }
    } catch { /* call may have ended */ }
    await sleep(2_000);
  }
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

let phoneCounter = 1000;
export function uniquePhone(): string {
  phoneCounter++;
  return `+91987654${phoneCounter}`;
}
