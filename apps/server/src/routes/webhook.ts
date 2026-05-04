import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { parseTranscript } from '../services/transcriptParser';
import { mapSlotsToDb } from '../services/slotMapper';
import { emitJobEvent } from '../lib/socket';
import { callNext } from '../workers/callWorker';

const router = Router();

interface BolnaWebhookPayload {
  call_id: string;
  status: string;
  transcript?: string;
  metadata: {
    job_id: string;
    participant_id: string;
    call_type: string;
  };
}

// POST /api/webhook/bolna — receive call results
router.post('/bolna', async (req: Request, res: Response) => {
  try {
    const payload = req.body as BolnaWebhookPayload;
    const { job_id: jobId, participant_id: participantId, call_type: callType } = payload.metadata;

    console.log(`[Webhook] Received for job=${jobId} participant=${participantId} status=${payload.status}`);

    const jobParticipant = await prisma.jobParticipant.findFirst({
      where: { jobId, participantId },
      include: { participant: true },
    });

    if (!jobParticipant) {
      res.status(404).json({ error: 'JobParticipant not found', code: 'NOT_FOUND' });
      return;
    }

    if (payload.status === 'no_answer' || !payload.transcript) {
      await handleNoAnswer(jobId, participantId, jobParticipant.id, jobParticipant.participant.name);
      res.json({ received: true });
      return;
    }

    const job = await prisma.job.findUnique({ where: { id: jobId }, select: { availableFrom: true, availableTo: true } });
    const availableFrom = job?.availableFrom ?? 8;
    const availableTo = job?.availableTo ?? 20;

    // Parse transcript with LLM
    const parsed = await parseTranscript(payload.transcript, callType, availableFrom, availableTo);

    // Store call log
    await prisma.callLog.create({
      data: {
        participantId,
        jobId,
        callType,
        outcome: parsed.outcome,
        transcript: payload.transcript,
        extractedData: JSON.stringify(parsed),
      },
    });

    // Map and store slots
    if (parsed.availableSlots.length > 0) {
      await mapSlotsToDb(participantId, parsed.availableSlots, availableFrom, availableTo);
    }

    // Update participant status and tone
    const newStatus = parsed.outcome === 'confirmed' ? 'CONFIRMED' : 'ANSWERED';
    await prisma.jobParticipant.update({
      where: { id: jobParticipant.id },
      data: {
        status: newStatus,
        toneNotes: parsed.toneNotes || null,
      },
    });

    // Release call lock
    await prisma.participant.update({
      where: { id: participantId },
      data: { callLock: false, lastCalledAt: new Date() },
    });

    // Emit WS event
    emitJobEvent(jobId, {
      type: 'participant_answered',
      participantId,
      name: jobParticipant.participant.name,
      slotsCollected: parsed.availableSlots.length,
      tone: parsed.tone,
    });

    // Trigger next step
    await callNext(jobId);

    res.json({ received: true });
  } catch (err) {
    console.error('[Webhook] Error:', err);
    res.status(500).json({ error: 'Webhook processing failed', code: 'INTERNAL_ERROR' });
  }
});

async function handleNoAnswer(jobId: string, participantId: string, jobParticipantId: string, name: string) {
  const jp = await prisma.jobParticipant.update({
    where: { id: jobParticipantId },
    data: { attempts: { increment: 1 }, status: 'NO_ANSWER' },
  });

  await prisma.participant.update({
    where: { id: participantId },
    data: { callLock: false },
  });

  if (jp.attempts >= 3) {
    await prisma.jobParticipant.update({
      where: { id: jobParticipantId },
      data: { status: 'UNREACHABLE' },
    });

    emitJobEvent(jobId, { type: 'participant_unreachable', participantId, name });
    await callNext(jobId);
  } else {
    emitJobEvent(jobId, {
      type: 'participant_no_answer',
      participantId,
      name,
      attemptNumber: jp.attempts,
      nextRetryAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    });

    // In a real setup, enqueue delayed retry via BullMQ
    // For now, just continue to next participant
    await callNext(jobId);
  }
}

export default router;
