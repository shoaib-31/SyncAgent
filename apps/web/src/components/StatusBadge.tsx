'use client';

import type { JobStatus, ParticipantCallStatus } from '@meeting/shared';

const jobStatusConfig: Record<JobStatus, { label: string; classes: string }> = {
  PENDING: { label: 'Pending', classes: 'bg-gray-100 text-gray-700' },
  CALLING: { label: 'In Progress', classes: 'bg-blue-100 text-blue-700 animate-pulse' },
  RESOLVING: { label: 'Finding Slot', classes: 'bg-amber-100 text-amber-700' },
  CONFIRMED: { label: 'Confirmed', classes: 'bg-green-100 text-green-700' },
  FAILED: { label: 'Failed', classes: 'bg-red-100 text-red-700' },
};

const participantStatusConfig: Record<ParticipantCallStatus, { label: string; classes: string }> = {
  PENDING: { label: 'Pending', classes: 'bg-gray-100 text-gray-600' },
  CALLING: { label: 'Calling...', classes: 'bg-blue-100 text-blue-700 animate-pulse' },
  ANSWERED: { label: 'Answered', classes: 'bg-green-100 text-green-700' },
  NO_ANSWER: { label: 'No Answer', classes: 'bg-yellow-100 text-yellow-700' },
  UNREACHABLE: { label: 'Unreachable', classes: 'bg-red-100 text-red-700' },
  CONFIRMED: { label: 'Confirmed', classes: 'bg-green-100 text-green-800' },
};

export function JobStatusBadge({ status }: { status: JobStatus }) {
  const config = jobStatusConfig[status] || jobStatusConfig.PENDING;
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${config.classes}`}>
      {config.label}
    </span>
  );
}

export function ParticipantStatusBadge({ status }: { status: ParticipantCallStatus }) {
  const config = participantStatusConfig[status] || participantStatusConfig.PENDING;
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${config.classes}`}>
      {config.label}
    </span>
  );
}
