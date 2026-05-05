import { Worker } from 'bullmq';
import { prisma } from '../lib/prisma';
import { redis } from '../lib/redis';
import { emitJobEvent } from '../lib/socket';
import { buildAgentPrompt } from '../services/promptBuilder';
import { initiateCall } from '../services/callService';
import { resolve } from './conflictResolver';
import type { CallType } from '@meeting/shared';

export function startJobWorker() {
  const prefix = process.env.QUEUE_PREFIX || '';
  const worker = new Worker(
    `${prefix}processJob`,
    async (job) => {
      const { jobId } = job.data;
      console.log(`[Worker] Processing job ${jobId}`);

      await prisma.job.update({
        where: { id: jobId },
        data: { status: 'CALLING' },
      });

      await callNext(jobId);
    },
    { connection: redis }
  );

  worker.on('failed', (job, err) => {
    console.error(`[Worker] Job ${job?.id} failed:`, err);
  });

  console.log('[Worker] Job worker started');
  return worker;
}

export async function callNext(jobId: string): Promise<void> {
  const job = await prisma.job.findUnique({
    where: { id: jobId },
    include: {
      participants: {
        include: { participant: true },
      },
    },
  });

  if (!job || job.status === 'CONFIRMED' || job.status === 'FAILED') return;

  const allDone = job.participants.every(
    (jp: any) => jp.status === 'ANSWERED' || jp.status === 'UNREACHABLE' || jp.status === 'CONFIRMED'
  );

  if (allDone) {
    console.log(`[Worker] All participants done for job ${jobId}, entering resolver`);
    await prisma.job.update({ where: { id: jobId }, data: { status: 'RESOLVING' } });
    emitJobEvent(jobId, { type: 'resolving', phase: 1, message: 'All participants contacted — checking overlap' });
    await resolve(jobId);
    return;
  }

  const ranked = rankParticipants(job.participants as any[]);

  for (const jp of ranked) {
    if (jp.status !== 'PENDING' && jp.status !== 'NO_ANSWER') continue;

    const participant = await prisma.participant.findUnique({ where: { id: jp.participantId } });
    if (!participant || participant.callLock) continue;

    const recentCall = await prisma.callLog.findFirst({
      where: {
        participantId: jp.participantId,
        outcome: 'answered',
        createdAt: { gte: new Date(Date.now() - 2 * 60 * 60 * 1000) },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (recentCall) {
      await prisma.jobParticipant.update({
        where: { id: jp.id },
        data: { status: 'ANSWERED' },
      });
      emitJobEvent(jobId, {
        type: 'participant_reused',
        participantId: jp.participantId,
        name: participant.name,
        originalCallAt: recentCall.createdAt.toISOString(),
      });
      await callNext(jobId);
      return;
    }

    const updated = await prisma.participant.updateMany({
      where: { id: jp.participantId, callLock: false },
      data: { callLock: true },
    });

    if (updated.count === 0) continue;

    const callType: CallType = 'first';

    const agentPrompt = buildAgentPrompt(job, participant, jp, callType);

    await prisma.jobParticipant.update({
      where: { id: jp.id },
      data: { status: 'CALLING', attempts: { increment: 1 } },
    });

    emitJobEvent(jobId, {
      type: 'participant_calling',
      participantId: jp.participantId,
      name: participant.name,
      attemptNumber: jp.attempts + 1,
    });

    await initiateCall({
      phone: participant.phone,
      agentPrompt,
      jobId,
      participantId: jp.participantId,
      participantName: participant.name,
      participantPhone: participant.phone,
      callType,
    });

    console.log(`[Worker] Calling ${participant.name} (${participant.phone}) for job ${jobId}`);
    return;
  }

  const pendingCount = job.participants.filter(
    (jp: any) => jp.status === 'PENDING' || jp.status === 'CALLING' || jp.status === 'NO_ANSWER'
  ).length;

  if (pendingCount === 0) {
    await prisma.job.update({ where: { id: jobId }, data: { status: 'RESOLVING' } });
    emitJobEvent(jobId, { type: 'resolving', phase: 1, message: 'Entering conflict resolution' });
    await resolve(jobId);
  }
}

function rankParticipants(participants: any[]): any[] {
  const now = new Date();
  const currentHour = now.getHours();

  return [...participants]
    .map((jp) => {
      const localTimeOk = currentHour >= 8 && currentHour < 20;
      const score =
        jp.priority * 30 + (localTimeOk ? 20 : -100) + (10 - jp.attempts * 3);
      return { ...jp, _score: score };
    })
    .sort((a: any, b: any) => b._score - a._score);
}
