import { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { prisma } from './prisma';
import type { WsJobEvent } from '@meeting/shared';

let io: Server;

export function initSocket(httpServer: HttpServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:3001',
      methods: ['GET', 'POST'],
    },
  });

  io.on('connection', (socket) => {
    console.log(`[WS] Client connected: ${socket.id}`);

    socket.on('join_job', ({ jobId }: { jobId: string }) => {
      socket.join(jobId);
      console.log(`[WS] ${socket.id} joined room ${jobId}`);
    });

    socket.on('join_simulator', () => {
      socket.join('simulator_global');
      console.log(`[WS] ${socket.id} joined simulator_global`);
    });

    socket.on('disconnect', () => {
      console.log(`[WS] Client disconnected: ${socket.id}`);
    });
  });

  return io;
}

export function getIO(): Server {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}

function eventToMessage(event: WsJobEvent): string {
  switch (event.type) {
    case 'participant_calling':
      return `Calling ${event.name} (attempt ${event.attemptNumber})`;
    case 'participant_answered':
      return `${event.name} answered — collected ${event.slotsCollected} time slot${event.slotsCollected !== 1 ? 's' : ''}`;
    case 'participant_no_answer':
      return `${event.name} did not answer (attempt ${event.attemptNumber}) — retrying later`;
    case 'participant_unreachable':
      return `${event.name} is unreachable after 3 attempts`;
    case 'participant_reused':
      return `Reusing recent availability data for ${event.name}`;
    case 'resolving':
      return event.message;
    case 'job_resolved':
      return `Meeting confirmed: ${new Date(event.finalSlot).toISOString()}`;
    case 'job_failed':
      return `Job failed: ${event.reason}`;
  }
}

function eventParticipantId(event: WsJobEvent): string | null {
  if ('participantId' in event) return event.participantId;
  return null;
}

export function emitJobEvent(jobId: string, event: WsJobEvent) {
  getIO().to(jobId).emit('job_update', event);

  const { type, ...rest } = event;
  prisma.timelineEvent.create({
    data: {
      jobId,
      type: event.type,
      message: eventToMessage(event),
      participantId: eventParticipantId(event),
      metadata: JSON.stringify(rest),
    },
  }).catch((err) => {
    console.error('[Timeline] Failed to persist event:', err);
  });
}
