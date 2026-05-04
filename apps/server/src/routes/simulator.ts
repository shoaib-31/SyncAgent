import { Router, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { getIO } from '../lib/socket';
import { parseTranscript } from '../services/transcriptParser';
import { mapSlotsToDb } from '../services/slotMapper';
import { generateAgentReply } from '../services/agentChat';
import { emitJobEvent } from '../lib/socket';
import { callNext } from '../workers/callWorker';
import { v4 as uuid } from 'uuid';
import type { SimulatorMessage, SimulatorCallEnd } from '@meeting/shared';

const router = Router();

interface ConversationState {
  messages: SimulatorMessage[];
  agentPrompt: string;
}

const activeConversations = new Map<string, ConversationState>();

// POST /api/simulator/respond — user responds as participant, agent replies back
router.post('/respond', async (req: Request, res: Response) => {
  try {
    const { jobId, participantId, content } = req.body as {
      jobId: string;
      participantId: string;
      content: string;
    };

    const key = `${jobId}:${participantId}`;
    const convo = activeConversations.get(key);
    if (!convo) {
      res.status(404).json({ error: 'No active conversation', code: 'NO_CONVERSATION' });
      return;
    }

    const participant = await prisma.participant.findUnique({ where: { id: participantId } });
    if (!participant) {
      res.status(404).json({ error: 'Participant not found', code: 'NOT_FOUND' });
      return;
    }

    const callType = convo.messages[0]?.callType || 'first';
    const io = getIO();

    // Add user message
    const userMsg: SimulatorMessage = {
      id: uuid(),
      jobId,
      participantId,
      participantName: participant.name,
      participantPhone: participant.phone,
      callType,
      sender: 'user',
      content,
      timestamp: new Date().toISOString(),
    };
    convo.messages.push(userMsg);
    io.to(`simulator:${jobId}`).emit('simulator_message', userMsg);
    io.to('simulator_global').emit('simulator_message', userMsg);

    // Generate agent reply via Gemini
    const reply = await generateAgentReply(convo.agentPrompt, convo.messages);

    const agentMsg: SimulatorMessage = {
      id: uuid(),
      jobId,
      participantId,
      participantName: participant.name,
      participantPhone: participant.phone,
      callType,
      sender: 'agent',
      content: reply.message,
      timestamp: new Date().toISOString(),
    };
    convo.messages.push(agentMsg);
    io.to(`simulator:${jobId}`).emit('simulator_message', agentMsg);
    io.to('simulator_global').emit('simulator_message', agentMsg);

    // If agent decided to end the call, process it asynchronously
    if (reply.endCall) {
      console.log(`[Simulator] Agent ended call with ${participant.name}`);
      processCallEnd(jobId, participantId, key, 'answered').catch((err) => {
        console.error('[Simulator] processCallEnd failed:', err);
      });
    }

    res.json({ received: true, endCall: reply.endCall });
  } catch (err) {
    console.error('[Simulator respond] Error:', err);
    res.status(500).json({ error: 'Failed to process response', code: 'INTERNAL_ERROR' });
  }
});

// POST /api/simulator/end-call — user manually ends the simulated call
router.post('/end-call', async (req: Request, res: Response) => {
  try {
    const { jobId, participantId, outcome } = req.body as SimulatorCallEnd;

    const key = `${jobId}:${participantId}`;
    if (!activeConversations.has(key)) {
      res.status(404).json({ error: 'No active conversation', code: 'NO_CONVERSATION' });
      return;
    }

    await processCallEnd(jobId, participantId, key, outcome);
    res.json({ received: true });
  } catch (err) {
    console.error('[Simulator end-call] Error:', err);
    res.status(500).json({ error: 'Failed to end call', code: 'INTERNAL_ERROR' });
  }
});

async function processCallEnd(jobId: string, participantId: string, key: string, outcome: string) {
  const convo = activeConversations.get(key);
  if (!convo) return;

  const chatMessages = convo.messages;
  const transcript = chatMessages
    .map((m) => `${m.sender === 'agent' ? 'Agent' : m.participantName}: ${m.content}`)
    .join('\n');

  const callType = chatMessages[0]?.callType || 'first';
  activeConversations.delete(key);

  const jobParticipant = await prisma.jobParticipant.findFirst({
    where: { jobId, participantId },
    include: { participant: true },
  });

  if (!jobParticipant) return;

  const io = getIO();

  if (outcome === 'no_answer') {
    const jp = await prisma.jobParticipant.update({
      where: { id: jobParticipant.id },
      data: { attempts: { increment: 1 }, status: 'NO_ANSWER' },
    });

    await prisma.participant.update({
      where: { id: participantId },
      data: { callLock: false },
    });

    if (jp.attempts >= 3) {
      await prisma.jobParticipant.update({
        where: { id: jobParticipant.id },
        data: { status: 'UNREACHABLE' },
      });
      emitJobEvent(jobId, {
        type: 'participant_unreachable',
        participantId,
        name: jobParticipant.participant.name,
      });
    } else {
      emitJobEvent(jobId, {
        type: 'participant_no_answer',
        participantId,
        name: jobParticipant.participant.name,
        attemptNumber: jp.attempts,
        nextRetryAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      });
    }

    await callNext(jobId);
    return;
  }

  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { availableFrom: true, availableTo: true } });
  const availableFrom = job?.availableFrom ?? 8;
  const availableTo = job?.availableTo ?? 20;

  // Parse transcript with LLM
  const parsed = await parseTranscript(transcript, callType, availableFrom, availableTo);

  await prisma.callLog.create({
    data: {
      participantId,
      jobId,
      callType,
      outcome: parsed.outcome,
      transcript,
      extractedData: JSON.stringify(parsed),
      messages: JSON.stringify(chatMessages),
    },
  });

  if (parsed.availableSlots.length > 0) {
    await mapSlotsToDb(participantId, parsed.availableSlots, availableFrom, availableTo);
  }

  const newStatus = parsed.outcome === 'confirmed' ? 'CONFIRMED' : 'ANSWERED';
  await prisma.jobParticipant.update({
    where: { id: jobParticipant.id },
    data: {
      status: newStatus,
      toneNotes: parsed.toneNotes || null,
    },
  });

  await prisma.participant.update({
    where: { id: participantId },
    data: { callLock: false, lastCalledAt: new Date() },
  });

  emitJobEvent(jobId, {
    type: 'participant_answered',
    participantId,
    name: jobParticipant.participant.name,
    slotsCollected: parsed.availableSlots.length,
    tone: parsed.tone,
  });

  const endedPayload = {
    jobId,
    participantId,
    participantName: jobParticipant.participant.name,
  };
  io.to(`simulator:${jobId}`).emit('simulator_call_ended', endedPayload);
  io.to('simulator_global').emit('simulator_call_ended', endedPayload);

  await callNext(jobId);
}

// GET /api/simulator/active — list active simulator conversations
router.get('/active', async (_req: Request, res: Response) => {
  const conversations = Array.from(activeConversations.entries()).map(([key, convo]) => {
    const [jobId, participantId] = key.split(':');
    return {
      jobId,
      participantId,
      participantName: convo.messages[0]?.participantName || 'Unknown',
      participantPhone: convo.messages[0]?.participantPhone || '',
      callType: convo.messages[0]?.callType || 'first',
      messageCount: convo.messages.length,
      messages: convo.messages,
    };
  });
  res.json(conversations);
});

// POST /api/simulator/clear — clear all active conversations
router.post('/clear', async (_req: Request, res: Response) => {
  activeConversations.clear();
  res.json({ cleared: true });
});

export { activeConversations };
export default router;
