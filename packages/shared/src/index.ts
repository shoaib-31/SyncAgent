// Job statuses
export type JobStatus = 'PENDING' | 'CALLING' | 'RESOLVING' | 'CONFIRMED' | 'FAILED';

// Participant call statuses
export type ParticipantCallStatus = 'PENDING' | 'CALLING' | 'ANSWERED' | 'NO_ANSWER' | 'UNREACHABLE' | 'CONFIRMED';

// Call types
export type CallType = 'first' | 'negotiation' | 'confirmation';

// Call outcomes
export type CallOutcome = 'answered' | 'no_answer' | 'declined' | 'confirmed';

// Tone types
export type ToneType = 'cooperative' | 'rushed' | 'hesitant' | 'chatty' | 'neutral';

// Confidence levels
export type Confidence = 'high' | 'medium' | 'low';

// Participant role in a job
export type ParticipantRole = 'organiser' | 'required' | 'optional';

// Tone preference
export type TonePreference = 'formal' | 'casual';

// Call mode
export type CallMode = 'simulator' | 'bolna';

// --- API Request/Response Types ---

export interface CreateJobParticipant {
  name: string;
  phone: string;
  role: ParticipantRole;
  priority: number;
}

export interface CreateJobRequest {
  organiserName: string;
  organiserRole: string;
  organiserCompany: string;
  meetingPurpose: string;
  durationMinutes: number;
  urgency: string;
  tonePreference: TonePreference;
  availableFrom?: number;
  availableTo?: number;
  extraContext?: string;
  participants: CreateJobParticipant[];
}

export interface CreateJobResponse {
  jobId: string;
  status: JobStatus;
}

export interface ParticipantInfo {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
}

export interface JobParticipantInfo {
  id: string;
  participant: ParticipantInfo;
  priority: number;
  role: ParticipantRole;
  status: ParticipantCallStatus;
  attempts: number;
  toneNotes?: string | null;
  slots: SlotInfo[];
}

export interface SlotInfo {
  id: string;
  startTime: string;
  endTime: string;
  confidence: Confidence;
  bookedByJobId?: string | null;
}

export interface CallLogInfo {
  id: string;
  participantId: string;
  callType: CallType;
  outcome: CallOutcome;
  transcript?: string | null;
  extractedData?: string | null;
  messages?: string | null;
  createdAt: string;
}

export interface TimelineEventInfo {
  id: string;
  type: string;
  message: string;
  participantId?: string | null;
  metadata?: string | null;
  createdAt: string;
}

export interface JobDetail {
  id: string;
  status: JobStatus;
  organiserName: string;
  organiserRole: string;
  organiserCompany: string;
  meetingPurpose: string;
  durationMinutes: number;
  urgency: string;
  tonePreference: TonePreference;
  extraContext?: string | null;
  finalSlot?: string | null;
  reasoningLog?: string | null;
  createdAt: string;
  resolvedAt?: string | null;
  participants: JobParticipantInfo[];
  callLogs: CallLogInfo[];
  timelineEvents: TimelineEventInfo[];
}

export interface JobSummary {
  id: string;
  status: JobStatus;
  organiserName: string;
  meetingPurpose: string;
  participantCount: number;
  createdAt: string;
  finalSlot?: string | null;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface ApiError {
  error: string;
  code: string;
}

// --- WebSocket Event Types ---

export interface WsParticipantCalling {
  type: 'participant_calling';
  participantId: string;
  name: string;
  attemptNumber: number;
}

export interface WsParticipantAnswered {
  type: 'participant_answered';
  participantId: string;
  name: string;
  slotsCollected: number;
  tone: ToneType;
}

export interface WsParticipantNoAnswer {
  type: 'participant_no_answer';
  participantId: string;
  name: string;
  attemptNumber: number;
  nextRetryAt?: string;
}

export interface WsParticipantUnreachable {
  type: 'participant_unreachable';
  participantId: string;
  name: string;
}

export interface WsParticipantReused {
  type: 'participant_reused';
  participantId: string;
  name: string;
  originalCallAt: string;
}

export interface WsResolving {
  type: 'resolving';
  phase: 1 | 2 | 3;
  message: string;
}

export interface WsJobResolved {
  type: 'job_resolved';
  finalSlot: string;
  reasoning: string;
  participantsConfirmed: string[];
}

export interface WsJobFailed {
  type: 'job_failed';
  reason: string;
}

export type WsJobEvent =
  | WsParticipantCalling
  | WsParticipantAnswered
  | WsParticipantNoAnswer
  | WsParticipantUnreachable
  | WsParticipantReused
  | WsResolving
  | WsJobResolved
  | WsJobFailed;

// --- Simulator Types ---

export interface SimulatorMessage {
  id: string;
  jobId: string;
  participantId: string;
  participantName: string;
  participantPhone: string;
  callType: CallType;
  sender: 'agent' | 'user';
  content: string;
  timestamp: string;
}

export interface SimulatorCallStart {
  type: 'simulator_call_start';
  jobId: string;
  participantId: string;
  participantName: string;
  participantPhone: string;
  callType: CallType;
  agentPrompt: string;
}

export interface SimulatorCallEnd {
  type: 'simulator_call_end';
  jobId: string;
  participantId: string;
  transcript: string;
  outcome: CallOutcome;
}

// --- Transcript Parser Types ---

export interface ParsedSlot {
  day: string;
  timeOfDay: string;
  startHour: number;
  endHour: number;
  confidence: Confidence;
}

export interface ParsedUnavailable {
  day: string;
  reason: string | null;
}

export interface ParsedCall {
  outcome: CallOutcome;
  availableSlots: ParsedSlot[];
  unavailableTimes: ParsedUnavailable[];
  softPreferences: string[];
  objections: string[];
  verballyConfirmed: boolean | null;
  tone: ToneType;
  toneNotes: string;
  rawSummary: string;
}
