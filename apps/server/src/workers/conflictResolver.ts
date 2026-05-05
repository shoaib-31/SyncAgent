import { prisma } from '../lib/prisma';
import { emitJobEvent } from '../lib/socket';
import { buildAgentPrompt } from '../services/promptBuilder';
import { initiateCall } from '../services/callService';
import type { Slot } from '@prisma/client';

interface ReasoningStep {
  phase: number;
  action: string;
  result: string;
  timestamp: string;
}

interface OverlapResult {
  startTime: Date;
  endTime: Date;
  coveredParticipantIds: Set<string>;
  anchorSlotId: string;
}

export async function resolve(jobId: string): Promise<void> {
  const reasoning: ReasoningStep[] = [];

  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: {
      participants: {
        include: { participant: true },
      },
    },
  });

  if (!job) return;

  const answeredParticipants = job.participants.filter(
    (jp: any) => jp.status === 'ANSWERED' || jp.status === 'CONFIRMED'
  );

  if (answeredParticipants.length === 0) {
    reasoning.push({
      phase: 1,
      action: 'No answered participants',
      result: 'Job failed — no one could be reached',
      timestamp: new Date().toISOString(),
    });
    await failJob(jobId, 'No participants could be reached', reasoning);
    return;
  }

  const participantIds = answeredParticipants.map((jp: any) => jp.participantId);
  const allSlots = await prisma.slot.findMany({
    where: {
      participantId: { in: participantIds },
      bookedByJobId: null,
    },
    orderBy: { startTime: 'asc' },
  });

  const durationMs = job.durationMinutes * 60 * 1000;

  // PHASE 1 — Strict overlap
  emitJobEvent(jobId, { type: 'resolving', phase: 1, message: 'Checking for full overlap across all participants' });

  const strictOverlap = findOverlap(allSlots, participantIds, participantIds.length, durationMs);

  if (strictOverlap) {
    reasoning.push({
      phase: 1,
      action: 'Found strict overlap',
      result: `All ${participantIds.length} participants available at ${strictOverlap.startTime.toISOString()}`,
      timestamp: new Date().toISOString(),
    });
    await confirmTime(jobId, strictOverlap, answeredParticipants, reasoning);
    return;
  }

  reasoning.push({
    phase: 1,
    action: 'No strict overlap found',
    result: 'Moving to maximum coverage',
    timestamp: new Date().toISOString(),
  });

  // PHASE 2 — Maximum coverage
  emitJobEvent(jobId, { type: 'resolving', phase: 2, message: 'No full overlap — finding best coverage' });

  const best = findBestCoverage(allSlots, answeredParticipants as any[], durationMs);

  if (best.overlap && best.missingRequired.length === 0) {
    reasoning.push({
      phase: 2,
      action: 'Found slot covering all required participants',
      result: `${best.overlap.coveredParticipantIds.size}/${participantIds.length} participants at ${best.overlap.startTime.toISOString()}`,
      timestamp: new Date().toISOString(),
    });
    await confirmTime(jobId, best.overlap, answeredParticipants, reasoning);
    return;
  }

  if (!best.overlap) {
    reasoning.push({
      phase: 2,
      action: 'No suitable slot found',
      result: 'No overlapping availability at all',
      timestamp: new Date().toISOString(),
    });
    await failJob(jobId, 'Could not find any overlapping time slots', reasoning);
    return;
  }

  reasoning.push({
    phase: 2,
    action: `Best slot covers ${best.overlap.coveredParticipantIds.size}/${participantIds.length} but missing required participants`,
    result: 'Moving to negotiation',
    timestamp: new Date().toISOString(),
  });

  // PHASE 3 — Negotiation (one attempt per participant)
  const negotiationLogs = await prisma.callLog.findMany({
    where: { jobId, callType: 'negotiation' },
    select: { participantId: true },
  });
  const alreadyNegotiated = new Set(negotiationLogs.map((cl) => cl.participantId));
  const toNegotiate = best.missingRequired.filter(
    (blocker) => !alreadyNegotiated.has(blocker.participantId)
  );

  if (toNegotiate.length === 0) {
    reasoning.push({
      phase: 3,
      action: 'Negotiation exhausted',
      result: `All blocking participants already negotiated — confirming best available slot`,
      timestamp: new Date().toISOString(),
    });
    await confirmTime(jobId, best.overlap, answeredParticipants, reasoning);
    return;
  }

  emitJobEvent(jobId, {
    type: 'resolving',
    phase: 3,
    message: `Negotiating with blocking participants`,
  });

  for (const blocker of toNegotiate) {
    const previousSlots = allSlots.filter((s) => s.participantId === blocker.participantId);
    const previousPreference = previousSlots.length > 0
      ? `Available on ${previousSlots.map((s) => s.startTime.toLocaleDateString()).join(', ')}`
      : 'no specific times given';

    const agentPrompt = buildAgentPrompt(
      job,
      blocker.participant,
      blocker,
      'negotiation',
      {
        proposedSlot: best.overlap!.startTime.toISOString(),
        previousPreference,
      }
    );

    await prisma.jobParticipant.update({
      where: { id: blocker.id },
      data: { status: 'CALLING' },
    });

    await prisma.participant.update({
      where: { id: blocker.participantId },
      data: { callLock: true },
    });

    emitJobEvent(jobId, {
      type: 'participant_calling',
      participantId: blocker.participantId,
      name: blocker.participant.name,
      attemptNumber: blocker.attempts + 1,
    });

    await initiateCall({
      phone: blocker.participant.phone,
      agentPrompt,
      jobId,
      participantId: blocker.participantId,
      participantName: blocker.participant.name,
      participantPhone: blocker.participant.phone,
      callType: 'negotiation',
    });

    reasoning.push({
      phase: 3,
      action: `Negotiation call to ${blocker.participant.name}`,
      result: 'Awaiting response',
      timestamp: new Date().toISOString(),
    });

    await prisma.job.update({
      where: { id: jobId },
      data: { reasoningLog: JSON.stringify(reasoning) },
    });

    return;
  }
}

// Compute the actual intersection of overlapping slots and check it fits the meeting duration
function computeIntersection(overlappingSlots: Slot[], durationMs: number): { start: Date; end: Date } | null {
  const start = new Date(Math.max(...overlappingSlots.map((s) => s.startTime.getTime())));
  const end = new Date(Math.min(...overlappingSlots.map((s) => s.endTime.getTime())));

  if (end.getTime() - start.getTime() >= durationMs) {
    return { start, end };
  }
  return null;
}

function findOverlap(slots: Slot[], participantIds: string[], requiredCount: number, durationMs: number): OverlapResult | null {
  // Group slots by participant
  const byParticipant = new Map<string, Slot[]>();
  for (const s of slots) {
    const arr = byParticipant.get(s.participantId) || [];
    arr.push(s);
    byParticipant.set(s.participantId, arr);
  }

  // Try every pair combination: for each slot, find overlapping slots from other participants
  for (const slot of slots) {
    const overlapping: Slot[] = [slot];
    const covered = new Set([slot.participantId]);

    for (const [pid, pSlots] of byParticipant.entries()) {
      if (pid === slot.participantId) continue;

      const match = pSlots.find(
        (s) => s.startTime < slot.endTime && s.endTime > slot.startTime
      );
      if (match) {
        overlapping.push(match);
        covered.add(pid);
      }
    }

    if (covered.size >= requiredCount) {
      const intersection = computeIntersection(overlapping, durationMs);
      if (intersection) {
        return {
          startTime: intersection.start,
          endTime: intersection.end,
          coveredParticipantIds: covered,
          anchorSlotId: slot.id,
        };
      }
    }
  }

  return null;
}

function findBestCoverage(
  slots: Slot[],
  answeredParticipants: any[],
  durationMs: number
): {
  overlap: OverlapResult | null;
  missingRequired: any[];
} {
  const byParticipant = new Map<string, Slot[]>();
  for (const s of slots) {
    const arr = byParticipant.get(s.participantId) || [];
    arr.push(s);
    byParticipant.set(s.participantId, arr);
  }

  let bestResult: OverlapResult | null = null;
  let bestCoverage = 0;
  let bestMissing: any[] = [];

  for (const slot of slots) {
    const overlapping: Slot[] = [slot];
    const covered = new Set([slot.participantId]);

    for (const [pid, pSlots] of byParticipant.entries()) {
      if (pid === slot.participantId) continue;

      const match = pSlots.find(
        (s) => s.startTime < slot.endTime && s.endTime > slot.startTime
      );
      if (match) {
        overlapping.push(match);
        covered.add(pid);
      }
    }

    const intersection = computeIntersection(overlapping, durationMs);
    if (intersection && covered.size > bestCoverage) {
      bestCoverage = covered.size;
      bestResult = {
        startTime: intersection.start,
        endTime: intersection.end,
        coveredParticipantIds: covered,
        anchorSlotId: slot.id,
      };
      bestMissing = answeredParticipants.filter(
        (jp: any) => !covered.has(jp.participantId) && jp.role === 'required'
      );
    }
  }

  return { overlap: bestResult, missingRequired: bestMissing };
}

async function confirmTime(
  jobId: string,
  overlap: OverlapResult,
  participants: any[],
  reasoning: ReasoningStep[]
): Promise<void> {
  // Mark the anchor slot as booked
  await prisma.slot.update({
    where: { id: overlap.anchorSlotId },
    data: { bookedByJobId: jobId },
  });

  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: 'CONFIRMED',
      finalSlot: overlap.startTime,
      resolvedAt: new Date(),
      reasoningLog: JSON.stringify(reasoning),
    },
  });

  const confirmedNames = participants.map((p: any) => p.participant.name);

  emitJobEvent(jobId, {
    type: 'job_resolved',
    finalSlot: overlap.startTime.toISOString(),
    reasoning: JSON.stringify(reasoning),
    participantsConfirmed: confirmedNames,
  });

  console.log(`[Resolver] Job ${jobId} confirmed at ${overlap.startTime.toISOString()}`);
}

async function failJob(jobId: string, reason: string, reasoning: ReasoningStep[]): Promise<void> {
  await prisma.job.update({
    where: { id: jobId },
    data: {
      status: 'FAILED',
      reasoningLog: JSON.stringify(reasoning),
    },
  });

  emitJobEvent(jobId, { type: 'job_failed', reason });
  console.log(`[Resolver] Job ${jobId} failed: ${reason}`);
}
