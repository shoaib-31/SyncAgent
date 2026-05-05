'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createJob } from '@/lib/api';
import type { CreateJobParticipant, TonePreference } from '@meeting/shared';

interface ParticipantForm {
  name: string;
  phone: string;
  role: 'required' | 'optional';
  priority: number;
}

export default function NewJobPage() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [organiserName, setOrganiserName] = useState('');
  const [organiserRole, setOrganiserRole] = useState('');
  const [organiserCompany, setOrganiserCompany] = useState('');
  const [meetingPurpose, setMeetingPurpose] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [urgency, setUrgency] = useState('this week');
  const [tonePreference, setTonePreference] = useState<TonePreference>('casual');
  const [availableFrom, setAvailableFrom] = useState(8);
  const [availableTo, setAvailableTo] = useState(20);
  const [extraContext, setExtraContext] = useState('');
  const [participants, setParticipants] = useState<ParticipantForm[]>([
    { name: '', phone: '', role: 'required', priority: 2 },
    { name: '', phone: '', role: 'required', priority: 2 },
  ]);

  function updateParticipant(index: number, field: keyof ParticipantForm, value: string | number) {
    setParticipants((prev) => prev.map((p, i) => (i === index ? { ...p, [field]: value } : p)));
  }

  function addParticipant() {
    if (participants.length >= 8) return;
    setParticipants((prev) => [...prev, { name: '', phone: '', role: 'required', priority: 1 }]);
  }

  function removeParticipant(index: number) {
    if (participants.length <= 2) return;
    setParticipants((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!organiserName || !organiserRole || !organiserCompany || !meetingPurpose) {
      setError('Please fill in all required fields');
      return;
    }

    const invalidPhone = participants.find((p) => !p.phone.match(/^\+[1-9]\d{6,14}$/));
    if (invalidPhone) {
      setError(`Invalid phone number: ${invalidPhone.phone}. Use E.164 format (e.g. +919876543210)`);
      return;
    }

    const emptyName = participants.find((p) => !p.name.trim());
    if (emptyName) {
      setError('All participants must have a name');
      return;
    }

    setSubmitting(true);
    try {
      const result = await createJob({
        organiserName,
        organiserRole,
        organiserCompany,
        meetingPurpose,
        durationMinutes,
        urgency,
        tonePreference,
        availableFrom,
        availableTo,
        extraContext: extraContext || undefined,
        participants: participants as CreateJobParticipant[],
      });
      router.push(`/jobs/${result.jobId}`);
    } catch (err: any) {
      setError(err.message || 'Failed to create job');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="max-w-3xl mx-auto p-8">
      <h1 className="text-2xl font-bold text-gray-900 mb-6">Schedule a Meeting</h1>

      <form onSubmit={handleSubmit} className="space-y-8">
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-lg text-sm">{error}</div>
        )}

        {/* Organiser */}
        <section className="bg-white rounded-xl shadow-sm border p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-800">Organiser</h2>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Name *</label>
              <input
                type="text"
                value={organiserName}
                onChange={(e) => setOrganiserName(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                placeholder="Rahul Sharma"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Role *</label>
              <input
                type="text"
                value={organiserRole}
                onChange={(e) => setOrganiserRole(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                placeholder="Product Manager"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Company *</label>
              <input
                type="text"
                value={organiserCompany}
                onChange={(e) => setOrganiserCompany(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                placeholder="Acme Corp"
              />
            </div>
          </div>
        </section>

        {/* Meeting Details */}
        <section className="bg-white rounded-xl shadow-sm border p-6 space-y-4">
          <h2 className="text-lg font-semibold text-gray-800">Meeting Details</h2>
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">Purpose *</label>
            <input
              type="text"
              value={meetingPurpose}
              onChange={(e) => setMeetingPurpose(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              placeholder="Q3 product review"
            />
          </div>
          <div className="grid grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Duration</label>
              <select
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              >
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Urgency</label>
              <select
                value={urgency}
                onChange={(e) => setUrgency(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              >
                <option value="this week">This week</option>
                <option value="this month">This month</option>
                <option value="flexible">Flexible</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Tone</label>
              <div className="flex gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => setTonePreference('casual')}
                  className={`flex-1 py-2 text-sm rounded-lg border transition ${
                    tonePreference === 'casual'
                      ? 'bg-blue-50 border-blue-300 text-blue-700'
                      : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  Casual
                </button>
                <button
                  type="button"
                  onClick={() => setTonePreference('formal')}
                  className={`flex-1 py-2 text-sm rounded-lg border transition ${
                    tonePreference === 'formal'
                      ? 'bg-blue-50 border-blue-300 text-blue-700'
                      : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  Formal
                </button>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Available From</label>
              <select
                value={availableFrom}
                onChange={(e) => setAvailableFrom(Number(e.target.value))}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              >
                {Array.from({ length: 16 }, (_, i) => i + 6).map((h) => (
                  <option key={h} value={h}>
                    {h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-600 mb-1">Available Until</label>
              <select
                value={availableTo}
                onChange={(e) => setAvailableTo(Number(e.target.value))}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
              >
                {Array.from({ length: 16 }, (_, i) => i + 9).map((h) => (
                  <option key={h} value={h}>
                    {h === 0 ? '12 AM' : h < 12 ? `${h} AM` : h === 12 ? '12 PM' : `${h - 12} PM`}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-600 mb-1">
              Extra Context <span className="text-gray-400">(optional, max 300 chars)</span>
            </label>
            <textarea
              value={extraContext}
              onChange={(e) => setExtraContext(e.target.value)}
              maxLength={300}
              rows={2}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none resize-none"
              placeholder="Rescheduled from last week..."
            />
          </div>
        </section>

        {/* Participants */}
        <section className="bg-white rounded-xl shadow-sm border p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-800">Participants</h2>
            <button
              type="button"
              onClick={addParticipant}
              disabled={participants.length >= 8}
              className="text-sm text-blue-600 hover:text-blue-700 disabled:text-gray-400"
            >
              + Add participant
            </button>
          </div>

          <div className="space-y-3">
            {participants.map((p, i) => (
              <div key={i} className="flex gap-3 items-start">
                <div className="flex-1">
                  <input
                    type="text"
                    value={p.name}
                    onChange={(e) => updateParticipant(i, 'name', e.target.value)}
                    placeholder="Name"
                    className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
                <div className="flex-1">
                  <input
                    type="text"
                    value={p.phone}
                    onChange={(e) => updateParticipant(i, 'phone', e.target.value)}
                    placeholder="+919876543210"
                    className="w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  />
                </div>
                <select
                  value={p.role}
                  onChange={(e) => updateParticipant(i, 'role', e.target.value)}
                  className="border rounded-lg px-2 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value="required">Required</option>
                  <option value="optional">Optional</option>
                </select>
                <select
                  value={p.priority}
                  onChange={(e) => updateParticipant(i, 'priority', Number(e.target.value))}
                  className="border rounded-lg px-2 py-2 text-sm focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value={1}>Low</option>
                  <option value={2}>Medium</option>
                  <option value={3}>High</option>
                </select>
                <button
                  type="button"
                  onClick={() => removeParticipant(i)}
                  disabled={participants.length <= 2}
                  className="text-red-400 hover:text-red-600 disabled:text-gray-300 p-2"
                >
                  X
                </button>
              </div>
            ))}
          </div>
          <p className="text-xs text-gray-400">Min 2, max 8 participants. Phone must be E.164 format.</p>
        </section>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 bg-blue-600 text-white font-medium rounded-xl hover:bg-blue-700 disabled:bg-blue-300 transition text-sm"
        >
          {submitting ? 'Creating...' : 'Schedule Meeting'}
        </button>
      </form>
    </div>
  );
}
