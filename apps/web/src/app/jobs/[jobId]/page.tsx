'use client';

import { useEffect, useState, useRef, use } from 'react';
import Link from 'next/link';
import { getJob, cancelJob } from '@/lib/api';
import { connectSocket, disconnectSocket } from '@/lib/socket';
import { JobStatusBadge, ParticipantStatusBadge } from '@/components/StatusBadge';
import type { JobDetail, WsJobEvent, CallLogInfo, SimulatorMessage } from '@meeting/shared';

interface TimelineEvent {
  id: string;
  type: string;
  message: string;
  timestamp: string;
}

export default function JobDetailPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = use(params);
  const [job, setJob] = useState<JobDetail | null>(null);
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [showReasoning, setShowReasoning] = useState(false);
  const [expandedCallLog, setExpandedCallLog] = useState<string | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    getJob(jobId)
      .then((data) => {
        setJob(data);
        if (data.timelineEvents && data.timelineEvents.length > 0) {
          const persisted: TimelineEvent[] = data.timelineEvents.map((te) => ({
            id: te.id,
            type: te.type,
            message: te.message,
            timestamp: te.createdAt,
          }));
          setEvents(persisted);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));

    const socket = connectSocket();
    socket.emit('join_job', { jobId });

    socket.on('job_update', (event: WsJobEvent) => {
      const timelineEvent = wsEventToTimeline(event);
      setEvents((prev) => [...prev, timelineEvent]);

      setJob((prev) => {
        if (!prev) return prev;
        return applyWsEvent(prev, event);
      });

      if (event.type === 'participant_answered' || event.type === 'job_resolved' || event.type === 'job_failed') {
        getJob(jobId).then(setJob).catch(console.error);
      }
    });

    return () => {
      socket.off('job_update');
      disconnectSocket();
    };
  }, [jobId]);

  useEffect(() => {
    if (timelineRef.current) {
      timelineRef.current.scrollTop = timelineRef.current.scrollHeight;
    }
  }, [events]);

  if (loading) return <div className="max-w-6xl mx-auto p-8 text-gray-400">Loading...</div>;
  if (!job) return <div className="max-w-6xl mx-auto p-8 text-red-500">Job not found</div>;

  const priorityLabel = (p: number) => p === 3 ? 'High' : p === 2 ? 'Medium' : 'Low';
  const priorityColor = (p: number) => p === 3 ? 'text-red-600' : p === 2 ? 'text-yellow-600' : 'text-gray-500';

  function getCallLogsForParticipant(participantId: string): CallLogInfo[] {
    return job!.callLogs.filter((cl) => cl.participantId === participantId);
  }

  function parseMessages(messagesJson: string | null | undefined): SimulatorMessage[] {
    if (!messagesJson) return [];
    try {
      return JSON.parse(messagesJson);
    } catch {
      return [];
    }
  }

  const timelineIconColor = (type: string) => {
    switch (type) {
      case 'participant_calling': return 'bg-yellow-400';
      case 'participant_answered': return 'bg-green-400';
      case 'participant_no_answer': return 'bg-orange-400';
      case 'participant_unreachable': return 'bg-red-400';
      case 'participant_reused': return 'bg-purple-400';
      case 'resolving': return 'bg-blue-400';
      case 'job_resolved': return 'bg-green-500';
      case 'job_failed': return 'bg-red-500';
      default: return 'bg-gray-400';
    }
  };

  return (
    <div className="max-w-6xl mx-auto p-8">
      {/* Header */}
      <div className="flex items-start justify-between mb-6">
        <div>
          <Link href="/" className="text-sm text-blue-600 hover:underline mb-2 inline-block">
            &larr; All meetings
          </Link>
          <h1 className="text-2xl font-bold text-gray-900">{job.meetingPurpose}</h1>
          <p className="text-gray-500 mt-1">
            {job.organiserName} &middot; {job.organiserRole} at {job.organiserCompany}
          </p>
          <div className="flex gap-4 mt-2 text-sm text-gray-500">
            <span>{job.durationMinutes} min</span>
            <span>{job.urgency}</span>
            <span>{job.tonePreference}</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <JobStatusBadge status={job.status} />
          {(job.status === 'PENDING' || job.status === 'CALLING' || job.status === 'RESOLVING') && (
            <button
              onClick={async () => {
                if (confirm('Cancel this meeting?')) {
                  await cancelJob(jobId);
                  setJob((prev) => prev ? { ...prev, status: 'FAILED' } : prev);
                }
              }}
              className="px-3 py-1 text-xs text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
            >
              Cancel
            </button>
          )}
        </div>
      </div>

      {/* Confirmed result */}
      {job.status === 'CONFIRMED' && job.finalSlot && (
        <div className="bg-green-50 border border-green-200 rounded-xl p-6 mb-6">
          <h2 className="text-lg font-semibold text-green-800">Meeting Confirmed</h2>
          <p className="text-2xl font-bold text-green-900 mt-2">
            {new Date(job.finalSlot).toLocaleString(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            })}
          </p>
          <p className="text-green-700 mt-1">{job.durationMinutes} minutes</p>
          <div className="mt-3">
            <p className="text-sm text-green-700">
              Participants: {job.participants.map((jp) => jp.participant.name).join(', ')}
            </p>
          </div>
          {job.reasoningLog && (
            <div className="mt-4">
              <button
                onClick={() => setShowReasoning(!showReasoning)}
                className="text-sm text-green-600 hover:underline"
              >
                {showReasoning ? 'Hide' : 'Show'} reasoning log
              </button>
              {showReasoning && (
                <pre className="mt-2 text-xs text-green-800 bg-green-100 rounded-lg p-3 overflow-auto max-h-48">
                  {JSON.stringify(JSON.parse(job.reasoningLog), null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main layout */}
      <div className="grid grid-cols-5 gap-6">
        {/* Timeline — 60% */}
        <div className="col-span-3">
          <div className="bg-white rounded-xl shadow-sm border">
            <div className="px-6 py-4 border-b">
              <h2 className="font-semibold text-gray-800">Timeline</h2>
            </div>
            <div ref={timelineRef} className="p-6 space-y-3 max-h-[500px] overflow-y-auto">
              {events.length === 0 ? (
                <p className="text-gray-400 text-sm text-center py-8">
                  {job.status === 'PENDING' ? 'Waiting to start...' : 'Events will appear here'}
                </p>
              ) : (
                events.map((event) => (
                  <div key={event.id} className="flex gap-3 items-start">
                    <div className={`w-2 h-2 rounded-full mt-2 flex-shrink-0 ${timelineIconColor(event.type)}`} />
                    <div className="flex-1">
                      <p className="text-sm text-gray-800">{event.message}</p>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {new Date(event.timestamp).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Call Transcripts */}
          {job.callLogs.length > 0 && (
            <div className="bg-white rounded-xl shadow-sm border mt-6">
              <div className="px-6 py-4 border-b">
                <h2 className="font-semibold text-gray-800">Call Transcripts</h2>
              </div>
              <div className="divide-y">
                {job.callLogs.map((cl) => {
                  const participant = job.participants.find((jp) => jp.participant.id === cl.participantId);
                  const name = participant?.participant.name || 'Unknown';
                  const messages = parseMessages(cl.messages);
                  const isExpanded = expandedCallLog === cl.id;

                  return (
                    <div key={cl.id} className="px-6 py-4">
                      <button
                        onClick={() => setExpandedCallLog(isExpanded ? null : cl.id)}
                        className="w-full flex items-center justify-between text-left"
                      >
                        <div className="flex items-center gap-3">
                          <div className={`w-2 h-2 rounded-full ${cl.outcome === 'answered' || cl.outcome === 'confirmed' ? 'bg-green-400' : 'bg-red-400'}`} />
                          <div>
                            <p className="text-sm font-medium text-gray-800">
                              {name} — {cl.callType} call
                            </p>
                            <p className="text-xs text-gray-400">
                              {new Date(cl.createdAt).toLocaleString()} &middot; {cl.outcome}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs text-gray-400">
                          {isExpanded ? 'Hide' : 'Show'}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="mt-4 space-y-2 max-h-80 overflow-y-auto">
                          {messages.length > 0 ? (
                            messages.map((msg) => (
                              <div
                                key={msg.id}
                                className={`flex ${msg.sender === 'agent' ? 'justify-start' : 'justify-end'}`}
                              >
                                <div
                                  className={`max-w-[80%] px-3 py-2 rounded-lg text-sm ${
                                    msg.sender === 'agent'
                                      ? 'bg-gray-100 text-gray-800'
                                      : 'bg-blue-500 text-white'
                                  }`}
                                >
                                  <p className="text-xs font-medium mb-0.5 opacity-70">
                                    {msg.sender === 'agent' ? 'Agent' : msg.participantName}
                                  </p>
                                  <p>{msg.content}</p>
                                  <p className={`text-xs mt-1 ${msg.sender === 'agent' ? 'text-gray-400' : 'text-blue-200'}`}>
                                    {new Date(msg.timestamp).toLocaleTimeString()}
                                  </p>
                                </div>
                              </div>
                            ))
                          ) : cl.transcript ? (
                            <pre className="text-xs text-gray-600 bg-gray-50 rounded-lg p-3 whitespace-pre-wrap">
                              {cl.transcript}
                            </pre>
                          ) : (
                            <p className="text-xs text-gray-400 italic">No transcript available</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Participants panel — 40% */}
        <div className="col-span-2 space-y-4">
          <h2 className="font-semibold text-gray-800">Participants</h2>
          {job.participants.map((jp) => {
            const callLogs = getCallLogsForParticipant(jp.participant.id);
            return (
              <div key={jp.id} className="bg-white rounded-xl shadow-sm border p-4">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <p className="font-medium text-gray-900">{jp.participant.name}</p>
                    <p className="text-xs text-gray-400">{jp.participant.phone}</p>
                  </div>
                  <ParticipantStatusBadge status={jp.status} />
                </div>
                <div className="flex gap-3 text-xs text-gray-500">
                  <span className="capitalize">{jp.role}</span>
                  <span className={priorityColor(jp.priority)}>{priorityLabel(jp.priority)} priority</span>
                  {jp.attempts > 0 && <span>{jp.attempts} attempt{jp.attempts > 1 ? 's' : ''}</span>}
                </div>
                {jp.toneNotes && (
                  <p className="text-xs italic text-gray-400 mt-2">{jp.toneNotes}</p>
                )}
                {callLogs.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium text-gray-500 mb-1">
                      {callLogs.length} call{callLogs.length > 1 ? 's' : ''} logged
                    </p>
                  </div>
                )}
                {jp.slots.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium text-gray-500 mb-1">Available slots:</p>
                    <div className="space-y-1">
                      {jp.slots.map((s) => (
                        <div key={s.id} className="text-xs text-gray-600 bg-gray-50 px-2 py-1 rounded">
                          {new Date(s.startTime).toLocaleString(undefined, {
                            weekday: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {' — '}
                          {new Date(s.endTime).toLocaleTimeString(undefined, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          <span className="ml-1 text-gray-400">({s.confidence})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function wsEventToTimeline(event: WsJobEvent): TimelineEvent {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const timestamp = new Date().toISOString();

  switch (event.type) {
    case 'participant_calling':
      return { id, type: event.type, message: `Calling ${event.name} (attempt ${event.attemptNumber})...`, timestamp };
    case 'participant_answered':
      return { id, type: event.type, message: `${event.name} answered — collected ${event.slotsCollected} time slot${event.slotsCollected !== 1 ? 's' : ''}`, timestamp };
    case 'participant_no_answer':
      return { id, type: event.type, message: `${event.name} did not answer (attempt ${event.attemptNumber}) — retrying later`, timestamp };
    case 'participant_unreachable':
      return { id, type: event.type, message: `${event.name} is unreachable after 3 attempts`, timestamp };
    case 'participant_reused':
      return { id, type: event.type, message: `Reusing recent availability data for ${event.name}`, timestamp };
    case 'resolving':
      return { id, type: event.type, message: event.message, timestamp };
    case 'job_resolved':
      return {
        id,
        type: event.type,
        message: `Meeting confirmed: ${new Date(event.finalSlot).toLocaleString(undefined, { weekday: 'long', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
        timestamp,
      };
    case 'job_failed':
      return { id, type: event.type, message: `Job failed: ${event.reason}`, timestamp };
    default:
      return { id, type: 'unknown', message: 'Unknown event', timestamp };
  }
}

function applyWsEvent(job: JobDetail, event: WsJobEvent): JobDetail {
  switch (event.type) {
    case 'participant_calling':
      return {
        ...job,
        status: 'CALLING',
        participants: job.participants.map((jp) =>
          jp.participant.id === event.participantId ? { ...jp, status: 'CALLING' } : jp
        ),
      };
    case 'participant_answered':
      return {
        ...job,
        participants: job.participants.map((jp) =>
          jp.participant.id === event.participantId ? { ...jp, status: 'ANSWERED' } : jp
        ),
      };
    case 'participant_no_answer':
      return {
        ...job,
        participants: job.participants.map((jp) =>
          jp.participant.id === event.participantId ? { ...jp, status: 'NO_ANSWER', attempts: event.attemptNumber } : jp
        ),
      };
    case 'participant_unreachable':
      return {
        ...job,
        participants: job.participants.map((jp) =>
          jp.participant.id === event.participantId ? { ...jp, status: 'UNREACHABLE' } : jp
        ),
      };
    case 'resolving':
      return { ...job, status: 'RESOLVING' };
    case 'job_resolved':
      return { ...job, status: 'CONFIRMED', finalSlot: event.finalSlot, reasoningLog: event.reasoning };
    case 'job_failed':
      return { ...job, status: 'FAILED' };
    default:
      return job;
  }
}
