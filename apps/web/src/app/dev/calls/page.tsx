'use client';

import { useEffect, useState, useRef, useCallback } from 'react';
import Link from 'next/link';
import { connectSocket, disconnectSocket } from '@/lib/socket';
import { simulatorRespond, simulatorEndCall, getActiveSimulatorCalls } from '@/lib/api';
import type { SimulatorMessage, SimulatorCallStart, CallType } from '@meeting/shared';

interface CallEntry {
  jobId: string;
  participantId: string;
  participantName: string;
  participantPhone: string;
  callType: CallType;
  messages: SimulatorMessage[];
  ended: boolean;
}

export default function CallSimulatorPage() {
  const [calls, setCalls] = useState<Map<string, CallEntry>>(new Map());
  const [selectedCall, setSelectedCall] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadActiveCalls = useCallback(() => {
    getActiveSimulatorCalls().then((active) => {
      if (!active) return;
      setCalls((prev) => {
        const next = new Map(prev);
        for (const call of active) {
          const key = `${call.jobId}:${call.participantId}`;
          const existing = next.get(key);
          if (!existing || !existing.ended) {
            next.set(key, {
              jobId: call.jobId,
              participantId: call.participantId,
              participantName: call.participantName,
              participantPhone: call.participantPhone,
              callType: call.callType,
              messages: call.messages || [],
              ended: false,
            });
          }
        }
        return next;
      });

      setSelectedCall((prev) => {
        if (prev) return prev;
        if (active.length > 0) return `${active[0].jobId}:${active[0].participantId}`;
        return null;
      });
    }).catch(console.error);
  }, []);

  useEffect(() => {
    loadActiveCalls();
    pollRef.current = setInterval(loadActiveCalls, 3000);

    const socket = connectSocket();

    const joinSimulator = () => socket.emit('join_simulator');
    if (socket.connected) joinSimulator();
    socket.on('connect', joinSimulator);

    socket.on('simulator_call_start', (event: SimulatorCallStart) => {
      const key = `${event.jobId}:${event.participantId}`;

      setCalls((prev) => {
        const next = new Map(prev);
        if (!next.has(key)) {
          next.set(key, {
            jobId: event.jobId,
            participantId: event.participantId,
            participantName: event.participantName,
            participantPhone: event.participantPhone,
            callType: event.callType,
            messages: [],
            ended: false,
          });
        }
        return next;
      });

      setSelectedCall(key);
    });

    socket.on('simulator_message', (msg: SimulatorMessage) => {
      const key = `${msg.jobId}:${msg.participantId}`;
      setCalls((prev) => {
        const next = new Map(prev);
        const call = next.get(key);
        if (call) {
          const exists = call.messages.some((m) => m.id === msg.id);
          if (!exists) {
            next.set(key, { ...call, messages: [...call.messages, msg] });
          }
        } else {
          next.set(key, {
            jobId: msg.jobId,
            participantId: msg.participantId,
            participantName: msg.participantName,
            participantPhone: msg.participantPhone,
            callType: msg.callType,
            messages: [msg],
            ended: false,
          });
          setSelectedCall(key);
        }
        return next;
      });
    });

    socket.on('simulator_call_ended', (data: { jobId: string; participantId: string; participantName: string }) => {
      const key = `${data.jobId}:${data.participantId}`;
      setCalls((prev) => {
        const next = new Map(prev);
        const call = next.get(key);
        if (call) {
          next.set(key, { ...call, ended: true });
        }
        return next;
      });
    });

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
      socket.off('connect', joinSimulator);
      socket.off('simulator_call_start');
      socket.off('simulator_message');
      socket.off('simulator_call_ended');
      disconnectSocket();
    };
  }, [loadActiveCalls]);

  useEffect(() => {
    if (messagesRef.current) {
      messagesRef.current.scrollTop = messagesRef.current.scrollHeight;
    }
  }, [calls, selectedCall]);

  const currentCall = selectedCall ? calls.get(selectedCall) : null;

  async function handleSend() {
    if (!currentCall || currentCall.ended || !input.trim()) return;
    setSending(true);
    try {
      await simulatorRespond(currentCall.jobId, currentCall.participantId, input.trim());
      setInput('');
    } catch (err) {
      console.error('Send failed:', err);
    } finally {
      setSending(false);
    }
  }

  async function handleEndCall(outcome: string) {
    if (!currentCall) return;
    const transcript = currentCall.messages
      .map((m) => `${m.sender === 'agent' ? 'Agent' : m.participantName}: ${m.content}`)
      .join('\n');
    try {
      await simulatorEndCall(currentCall.jobId, currentCall.participantId, transcript, outcome);
    } catch (err) {
      console.error('End call failed:', err);
    }
  }

  const callTypeLabel = (type: CallType) => {
    if (type === 'first') return 'First Call';
    if (type === 'negotiation') return 'Negotiation';
    return 'Confirmation';
  };

  const activeCalls = Array.from(calls.entries()).filter(([, c]) => !c.ended);
  const endedCalls = Array.from(calls.entries()).filter(([, c]) => c.ended);

  return (
    <div className="h-screen flex flex-col">
      {/* Header */}
      <div className="bg-white border-b px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link href="/" className="text-sm text-blue-600 hover:underline">&larr; Dashboard</Link>
          <h1 className="text-lg font-bold text-gray-900">Call Simulator</h1>
          <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-0.5 rounded-full">DEV MODE</span>
        </div>
        <div className="flex items-center gap-4">
          <button onClick={loadActiveCalls} className="text-xs text-gray-500 hover:text-gray-700 underline">
            Refresh
          </button>
          <p className="text-xs text-gray-400">
            {activeCalls.length} active &middot; {endedCalls.length} completed
          </p>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        <div className="w-72 border-r bg-gray-50 overflow-y-auto">
          {calls.size === 0 ? (
            <div className="p-6 text-center text-sm text-gray-400">
              <p>No calls yet</p>
              <p className="mt-2">Create a job from the dashboard to start</p>
              <Link href="/jobs/new" className="text-blue-600 hover:underline mt-3 inline-block text-xs">
                + New Meeting
              </Link>
            </div>
          ) : (
            <>
              {activeCalls.length > 0 && (
                <div className="px-4 pt-3 pb-1 text-xs font-medium text-gray-500 uppercase">Active</div>
              )}
              {activeCalls.map(([key, call]) => (
                <button
                  key={key}
                  onClick={() => setSelectedCall(key)}
                  className={`w-full text-left px-4 py-3 border-b transition ${
                    selectedCall === key ? 'bg-blue-50 border-l-2 border-l-blue-500' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-green-400 animate-pulse flex-shrink-0" />
                    <p className="font-medium text-sm text-gray-900">{call.participantName}</p>
                  </div>
                  <p className="text-xs text-gray-500 ml-4">{call.participantPhone}</p>
                  <div className="flex items-center gap-2 mt-1 ml-4">
                    <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">
                      {callTypeLabel(call.callType)}
                    </span>
                    <span className="text-xs text-gray-400">{call.messages.length} msg</span>
                  </div>
                </button>
              ))}
              {endedCalls.length > 0 && (
                <div className="px-4 pt-3 pb-1 text-xs font-medium text-gray-500 uppercase">Completed</div>
              )}
              {endedCalls.map(([key, call]) => (
                <button
                  key={key}
                  onClick={() => setSelectedCall(key)}
                  className={`w-full text-left px-4 py-3 border-b transition opacity-70 ${
                    selectedCall === key ? 'bg-gray-100 border-l-2 border-l-gray-400' : 'hover:bg-gray-100'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-gray-400 flex-shrink-0" />
                    <p className="font-medium text-sm text-gray-700">{call.participantName}</p>
                  </div>
                  <p className="text-xs text-gray-400 ml-4">{call.participantPhone}</p>
                  <div className="flex items-center gap-2 mt-1 ml-4">
                    <span className="text-xs bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">
                      {callTypeLabel(call.callType)}
                    </span>
                    <span className="text-xs text-gray-400">{call.messages.length} msg</span>
                  </div>
                </button>
              ))}
            </>
          )}
        </div>

        {/* Chat area */}
        <div className="flex-1 flex flex-col">
          {!currentCall ? (
            <div className="flex-1 flex items-center justify-center text-gray-400">
              <div className="text-center">
                <p className="text-lg">Select a call or wait for one to start</p>
                <p className="text-sm mt-1">When a job starts calling, conversations will appear here</p>
              </div>
            </div>
          ) : (
            <>
              {/* Call header */}
              <div className="bg-white border-b px-6 py-3 flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-gray-900">{currentCall.participantName}</p>
                    {currentCall.ended && (
                      <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">Call ended</span>
                    )}
                  </div>
                  <p className="text-xs text-gray-400">
                    {currentCall.participantPhone} &middot; {callTypeLabel(currentCall.callType)}
                  </p>
                </div>
                {!currentCall.ended && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleEndCall('no_answer')}
                      className="px-3 py-1 text-xs bg-yellow-100 text-yellow-700 rounded-lg hover:bg-yellow-200"
                    >
                      No Answer
                    </button>
                    <button
                      onClick={() => handleEndCall('declined')}
                      className="px-3 py-1 text-xs bg-red-100 text-red-700 rounded-lg hover:bg-red-200"
                    >
                      Hang Up
                    </button>
                  </div>
                )}
              </div>

              {/* Messages */}
              <div ref={messagesRef} className="flex-1 overflow-y-auto p-6 space-y-4 bg-gray-50">
                {currentCall.messages.length === 0 ? (
                  <p className="text-center text-gray-400 text-sm py-8">Waiting for agent message...</p>
                ) : (
                  <>
                    {currentCall.messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex ${msg.sender === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-[70%] rounded-2xl px-4 py-2.5 ${
                            msg.sender === 'agent'
                              ? 'bg-white border text-gray-800'
                              : 'bg-blue-600 text-white'
                          }`}
                        >
                          <p className="text-sm">{msg.content}</p>
                          <p className={`text-xs mt-1 ${msg.sender === 'agent' ? 'text-gray-400' : 'text-blue-200'}`}>
                            {msg.sender === 'agent' ? 'AI Agent' : msg.participantName}
                            {' · '}
                            {new Date(msg.timestamp).toLocaleTimeString()}
                          </p>
                        </div>
                      </div>
                    ))}
                    {currentCall.ended && (
                      <div className="flex justify-center py-3">
                        <span className="text-xs bg-gray-200 text-gray-500 px-4 py-1.5 rounded-full">
                          Call ended — availability collected
                        </span>
                      </div>
                    )}
                  </>
                )}
                {sending && (
                  <div className="flex justify-start">
                    <div className="bg-white border rounded-2xl px-4 py-2.5">
                      <p className="text-sm text-gray-400">Agent is typing...</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Input or ended state */}
              {currentCall.ended ? (
                <div className="bg-gray-100 border-t p-4 text-center">
                  <p className="text-sm text-gray-500">
                    This call is complete. The transcript has been processed and availability extracted.
                  </p>
                </div>
              ) : (
                <div className="bg-white border-t p-4">
                  <div className="flex gap-3">
                    <input
                      type="text"
                      value={input}
                      onChange={(e) => setInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSend()}
                      placeholder={`Reply as ${currentCall.participantName}...`}
                      className="flex-1 border rounded-xl px-4 py-2.5 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                      disabled={sending}
                    />
                    <button
                      onClick={handleSend}
                      disabled={sending || !input.trim()}
                      className="px-6 py-2.5 bg-blue-600 text-white text-sm rounded-xl hover:bg-blue-700 disabled:bg-blue-300 transition"
                    >
                      {sending ? '...' : 'Send'}
                    </button>
                  </div>
                  <p className="text-xs text-gray-400 mt-2">
                    Reply as the participant. The AI agent will drive the conversation and end the call when done.
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
