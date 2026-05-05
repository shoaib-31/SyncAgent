import type {
  CreateJobRequest,
  CreateJobResponse,
  JobDetail,
  JobSummary,
  PaginatedResponse,
} from '@meeting/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3000';

async function fetchApi<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'API request failed');
  }
  return res.json();
}

export async function createJob(data: CreateJobRequest): Promise<CreateJobResponse> {
  return fetchApi('/api/jobs', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function getJobs(page = 1): Promise<PaginatedResponse<JobSummary>> {
  return fetchApi(`/api/jobs?page=${page}`);
}

export async function getJob(jobId: string): Promise<JobDetail> {
  return fetchApi(`/api/jobs/${jobId}`);
}

export async function cancelJob(jobId: string): Promise<void> {
  await fetchApi(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
}

export async function simulatorRespond(jobId: string, participantId: string, content: string) {
  return fetchApi('/api/simulator/respond', {
    method: 'POST',
    body: JSON.stringify({ jobId, participantId, content }),
  });
}

export async function simulatorEndCall(jobId: string, participantId: string, transcript: string, outcome: string) {
  return fetchApi('/api/simulator/end-call', {
    method: 'POST',
    body: JSON.stringify({ type: 'simulator_call_end', jobId, participantId, transcript, outcome }),
  });
}

export async function getActiveSimulatorCalls() {
  return fetchApi<any[]>('/api/simulator/active');
}
