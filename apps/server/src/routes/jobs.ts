import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { jobQueue } from '../lib/queue';
import type {
  CreateJobRequest,
  CreateJobResponse,
  JobDetail,
  JobSummary,
  PaginatedResponse,
  JobParticipantInfo,
  SlotInfo,
  CallLogInfo,
  TimelineEventInfo,
} from '@meeting/shared';

const router = Router();

const createJobSchema = z.object({
  organiserName: z.string().min(1),
  organiserRole: z.string().min(1),
  organiserCompany: z.string().min(1),
  meetingPurpose: z.string().min(1),
  durationMinutes: z.number().int().positive(),
  urgency: z.string().min(1),
  tonePreference: z.enum(['formal', 'casual']).default('casual'),
  availableFrom: z.number().int().min(0).max(23).default(8),
  availableTo: z.number().int().min(1).max(24).default(20),
  extraContext: z.string().max(300).optional(),
  participants: z
    .array(
      z.object({
        name: z.string().min(1),
        phone: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Must be valid E.164 format'),
        role: z.enum(['organiser', 'required', 'optional']),
        priority: z.number().int().min(1).max(3),
      })
    )
    .min(2, 'At least 2 participants required')
    .max(8),
});

// POST /api/jobs — create and enqueue a job
router.post('/', async (req, res) => {
  try {
    const parsed = createJobSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.errors.map((e) => e.message).join(', '),
        code: 'VALIDATION_ERROR',
      });
      return;
    }

    const data: CreateJobRequest = parsed.data;

    const job = await prisma.$transaction(async (tx) => {
      const job = await tx.job.create({
        data: {
          organiserName: data.organiserName,
          organiserRole: data.organiserRole,
          organiserCompany: data.organiserCompany,
          meetingPurpose: data.meetingPurpose,
          durationMinutes: data.durationMinutes,
          urgency: data.urgency,
          tonePreference: data.tonePreference,
          availableFrom: data.availableFrom,
          availableTo: data.availableTo,
          extraContext: data.extraContext,
        },
      });

      for (const p of data.participants) {
        const participant = await tx.participant.upsert({
          where: { phone: p.phone },
          update: { name: p.name },
          create: { phone: p.phone, name: p.name },
        });

        await tx.jobParticipant.create({
          data: {
            jobId: job.id,
            participantId: participant.id,
            priority: p.priority,
            role: p.role,
          },
        });
      }

      return job;
    });

    await jobQueue.add('processJob', { jobId: job.id });

    const response: CreateJobResponse = { jobId: job.id, status: 'PENDING' };
    res.status(201).json(response);
  } catch (err) {
    console.error('[POST /api/jobs] Error:', err);
    res.status(500).json({ error: 'Failed to create job', code: 'INTERNAL_ERROR' });
  }
});

// GET /api/jobs — list all jobs (paginated)
router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page)) || 1);
    const pageSize = 20;
    const skip = (page - 1) * pageSize;

    const [jobs, total] = await Promise.all([
      prisma.job.findMany({
        skip,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: { _count: { select: { participants: true } } },
      }),
      prisma.job.count(),
    ]);

    const data: JobSummary[] = jobs.map((j) => ({
      id: j.id,
      status: j.status,
      organiserName: j.organiserName,
      meetingPurpose: j.meetingPurpose,
      participantCount: j._count.participants,
      createdAt: j.createdAt.toISOString(),
      finalSlot: j.finalSlot?.toISOString() ?? null,
    }));

    const response: PaginatedResponse<JobSummary> = {
      data,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
    };

    res.json(response);
  } catch (err) {
    console.error('[GET /api/jobs] Error:', err);
    res.status(500).json({ error: 'Failed to list jobs', code: 'INTERNAL_ERROR' });
  }
});

// GET /api/jobs/:jobId — get full job state
router.get('/:jobId', async (req, res) => {
  try {
    const jobId = String(req.params.jobId);

    const job = await prisma.job.findUnique({
      where: { id: jobId },
      include: {
        participants: {
          include: {
            participant: true,
          },
        },
        callLogs: {
          orderBy: { createdAt: 'asc' },
        },
        timelineEvents: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!job) {
      res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });
      return;
    }

    const participantIds = job.participants.map((jp: any) => jp.participantId);
    const slots = await prisma.slot.findMany({
      where: { participantId: { in: participantIds } },
      orderBy: { startTime: 'asc' },
    });

    const slotsByParticipant = new Map<string, SlotInfo[]>();
    for (const s of slots) {
      const arr = slotsByParticipant.get(s.participantId) || [];
      arr.push({
        id: s.id,
        startTime: s.startTime.toISOString(),
        endTime: s.endTime.toISOString(),
        confidence: s.confidence as SlotInfo['confidence'],
        bookedByJobId: s.bookedByJobId,
      });
      slotsByParticipant.set(s.participantId, arr);
    }

    const participants: JobParticipantInfo[] = job.participants.map((jp: any) => ({
      id: jp.id,
      participant: {
        id: jp.participant.id,
        name: jp.participant.name,
        phone: jp.participant.phone,
        email: jp.participant.email,
      },
      priority: jp.priority,
      role: jp.role as JobParticipantInfo['role'],
      status: jp.status,
      attempts: jp.attempts,
      toneNotes: jp.toneNotes,
      slots: slotsByParticipant.get(jp.participantId) || [],
    }));

    const callLogs: CallLogInfo[] = job.callLogs.map((cl: any) => ({
      id: cl.id,
      participantId: cl.participantId,
      callType: cl.callType as CallLogInfo['callType'],
      outcome: cl.outcome as CallLogInfo['outcome'],
      transcript: cl.transcript,
      extractedData: cl.extractedData,
      messages: cl.messages,
      createdAt: cl.createdAt.toISOString(),
    }));

    const timelineEvents: TimelineEventInfo[] = job.timelineEvents.map((te: any) => ({
      id: te.id,
      type: te.type,
      message: te.message,
      participantId: te.participantId,
      metadata: te.metadata,
      createdAt: te.createdAt.toISOString(),
    }));

    const detail: JobDetail = {
      id: job.id,
      status: job.status,
      organiserName: job.organiserName,
      organiserRole: job.organiserRole,
      organiserCompany: job.organiserCompany,
      meetingPurpose: job.meetingPurpose,
      durationMinutes: job.durationMinutes,
      urgency: job.urgency,
      tonePreference: job.tonePreference as JobDetail['tonePreference'],
      extraContext: job.extraContext,
      finalSlot: job.finalSlot?.toISOString() ?? null,
      reasoningLog: job.reasoningLog,
      createdAt: job.createdAt.toISOString(),
      resolvedAt: job.resolvedAt?.toISOString() ?? null,
      participants,
      callLogs,
      timelineEvents,
    };

    res.json(detail);
  } catch (err) {
    console.error('[GET /api/jobs/:jobId] Error:', err);
    res.status(500).json({ error: 'Failed to get job', code: 'INTERNAL_ERROR' });
  }
});

// POST /api/jobs/:jobId/cancel — cancel a job
router.post('/:jobId/cancel', async (req, res) => {
  try {
    const jobId = String(req.params.jobId);

    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) {
      res.status(404).json({ error: 'Job not found', code: 'NOT_FOUND' });
      return;
    }

    if (job.status === 'CONFIRMED' || job.status === 'FAILED') {
      res.status(400).json({ error: 'Job already finalized', code: 'INVALID_STATE' });
      return;
    }

    await prisma.$transaction(async (tx) => {
      await tx.job.update({
        where: { id: jobId },
        data: { status: 'FAILED' },
      });

      const jobParticipants = await tx.jobParticipant.findMany({
        where: { jobId },
        select: { participantId: true },
      });

      for (const jp of jobParticipants) {
        await tx.participant.update({
          where: { id: jp.participantId },
          data: { callLock: false },
        });
      }
    });

    res.json({ success: true });
  } catch (err) {
    console.error('[POST /api/jobs/:jobId/cancel] Error:', err);
    res.status(500).json({ error: 'Failed to cancel job', code: 'INTERNAL_ERROR' });
  }
});

export default router;
