'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getJobs } from '@/lib/api';
import { JobStatusBadge } from '@/components/StatusBadge';
import type { JobSummary, PaginatedResponse } from '@meeting/shared';

export default function Home() {
  const [data, setData] = useState<PaginatedResponse<JobSummary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setLoading(true);
    getJobs(page)
      .then(setData)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [page]);

  return (
    <div className="max-w-6xl mx-auto p-8">
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold text-gray-900">Meeting Orchestrator</h1>
          <p className="text-gray-500 mt-1">AI-powered meeting scheduling</p>
        </div>
        <div className="flex gap-3">
          <Link
            href="/dev/calls"
            className="px-4 py-2 text-sm bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition"
          >
            Call Simulator
          </Link>
          <Link
            href="/jobs/new"
            className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition"
          >
            New Meeting
          </Link>
        </div>
      </div>

      {loading ? (
        <div className="text-center py-12 text-gray-400">Loading...</div>
      ) : !data || data.data.length === 0 ? (
        <div className="text-center py-12">
          <p className="text-gray-400 text-lg">No meetings yet</p>
          <Link href="/jobs/new" className="text-blue-600 hover:underline mt-2 inline-block">
            Schedule your first meeting
          </Link>
        </div>
      ) : (
        <>
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <table className="w-full">
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Purpose</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Organiser</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Participants</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Status</th>
                  <th className="text-left px-6 py-3 text-xs font-medium text-gray-500 uppercase">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {data.data.map((job) => (
                  <tr key={job.id} className="hover:bg-gray-50 cursor-pointer transition">
                    <td className="px-6 py-4">
                      <Link href={`/jobs/${job.id}`} className="font-medium text-gray-900 hover:text-blue-600">
                        {job.meetingPurpose}
                      </Link>
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-600">{job.organiserName}</td>
                    <td className="px-6 py-4 text-sm text-gray-600">{job.participantCount}</td>
                    <td className="px-6 py-4">
                      <JobStatusBadge status={job.status} />
                    </td>
                    <td className="px-6 py-4 text-sm text-gray-400">
                      {new Date(job.createdAt).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {data.totalPages > 1 && (
            <div className="flex justify-center gap-2 mt-6">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="px-3 py-1 text-sm border rounded disabled:opacity-50"
              >
                Previous
              </button>
              <span className="px-3 py-1 text-sm text-gray-600">
                Page {page} of {data.totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(data.totalPages, p + 1))}
                disabled={page === data.totalPages}
                className="px-3 py-1 text-sm border rounded disabled:opacity-50"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
