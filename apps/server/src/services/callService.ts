import { getIO } from '../lib/socket';
import { activeConversations } from '../routes/simulator';
import { v4 as uuid } from 'uuid';
import type { CallType, SimulatorMessage, SimulatorCallStart } from '@meeting/shared';

interface CallParams {
  phone: string;
  agentPrompt: string;
  jobId: string;
  participantId: string;
  participantName: string;
  participantPhone: string;
  callType: CallType;
}

export async function initiateCall(params: CallParams): Promise<{ callId: string }> {
  const mode = process.env.CALL_MODE || 'simulator';

  if (mode === 'bolna') {
    return initiateBolnaCall(params);
  }

  return initiateSimulatorCall(params);
}

async function initiateSimulatorCall(params: CallParams): Promise<{ callId: string }> {
  const callId = uuid();
  const key = `${params.jobId}:${params.participantId}`;

  // Generate opening message from the agent prompt
  const openingMessage = generateOpeningMessage(params.callType, params.participantName, params.agentPrompt);

  const agentMsg: SimulatorMessage = {
    id: uuid(),
    jobId: params.jobId,
    participantId: params.participantId,
    participantName: params.participantName,
    participantPhone: params.participantPhone,
    callType: params.callType,
    sender: 'agent',
    content: openingMessage,
    timestamp: new Date().toISOString(),
  };

  // Store conversation with agent prompt for follow-up generation
  activeConversations.set(key, { messages: [agentMsg], agentPrompt: params.agentPrompt });

  // Emit to simulator room
  const callStartEvent: SimulatorCallStart = {
    type: 'simulator_call_start',
    jobId: params.jobId,
    participantId: params.participantId,
    participantName: params.participantName,
    participantPhone: params.participantPhone,
    callType: params.callType,
    agentPrompt: params.agentPrompt,
  };

  const io = getIO();
  io.to(`simulator:${params.jobId}`).emit('simulator_call_start', callStartEvent);
  io.to(`simulator:${params.jobId}`).emit('simulator_message', agentMsg);
  // Also emit to global simulator room so the /dev/calls page catches all calls
  io.to('simulator_global').emit('simulator_call_start', callStartEvent);
  io.to('simulator_global').emit('simulator_message', agentMsg);

  console.log(`[Simulator] Call started: ${params.participantName} (${params.participantPhone}) - ${params.callType}`);

  return { callId };
}

function generateOpeningMessage(callType: CallType, participantName: string, agentPrompt: string): string {
  if (callType === 'first') {
    return `Hi, is this ${participantName}? This is a scheduling assistant — I'm reaching out to help find a time for a meeting. Do you have a quick moment?`;
  }
  if (callType === 'negotiation') {
    return `Hi ${participantName}, it's the scheduling assistant again — just a quick update on the meeting time.`;
  }
  if (callType === 'confirmation') {
    return `Hi ${participantName}, quick call — just confirming the meeting details with you.`;
  }
  return `Hi ${participantName}, this is the scheduling assistant.`;
}

async function initiateBolnaCall(params: CallParams): Promise<{ callId: string }> {
  const response = await fetch('https://api.bolna.dev/call', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.BOLNA_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      recipient_phone_number: params.phone,
      agent_config: {
        system_prompt: params.agentPrompt,
        voice: 'en-IN-female',
        max_duration_seconds: 180,
      },
      metadata: {
        job_id: params.jobId,
        participant_id: params.participantId,
        call_type: params.callType,
      },
      webhook_url: `${process.env.BASE_URL}/api/webhook/bolna`,
    }),
  });

  const data = await response.json();
  return { callId: data.call_id || data.id };
}
