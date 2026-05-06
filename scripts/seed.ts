import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const API_URL = process.env.API_URL || 'http://localhost:3000';

interface Participant {
  name: string;
  phone: string;
  role: 'required' | 'optional';
  priority: number;
}

interface Scenario {
  label: string;
  organiserName: string;
  organiserRole: string;
  organiserCompany: string;
  meetingPurpose: string;
  durationMinutes: number;
  urgency: string;
  tonePreference: 'casual' | 'formal';
  extraContext?: string;
  participants: Participant[];
}

const scenarios: Record<string, Scenario> = {
  '2-equal': {
    label: '2 participants, equal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Product Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Sprint planning sync',
    durationMinutes: 30,
    urgency: 'this week',
    tonePreference: 'casual',
    extraContext: 'Quick weekly sync to align on sprint goals',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'required', priority: 2 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'required', priority: 2 },
    ],
  },

  '2-unequal': {
    label: '2 participants, unequal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Product Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Sprint planning sync',
    durationMinutes: 30,
    urgency: 'this week',
    tonePreference: 'casual',
    extraContext: 'Priya is the key decision maker',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'required', priority: 3 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'optional', priority: 1 },
    ],
  },

  '3-equal': {
    label: '3 participants, equal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Product Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Q3 product roadmap review',
    durationMinutes: 45,
    urgency: 'this week',
    tonePreference: 'formal',
    extraContext: 'Need alignment before board meeting',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'required', priority: 2 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'required', priority: 2 },
      { name: 'Sara Khan', phone: '+919876543212', role: 'required', priority: 2 },
    ],
  },

  '3-unequal': {
    label: '3 participants, unequal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Product Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Q3 product roadmap review',
    durationMinutes: 45,
    urgency: 'this week',
    tonePreference: 'formal',
    extraContext: 'Sara is VP, must attend. Others flexible.',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'optional', priority: 1 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'required', priority: 2 },
      { name: 'Sara Khan', phone: '+919876543212', role: 'required', priority: 3 },
    ],
  },

  '5-equal': {
    label: '5 participants, equal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Engineering Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Cross-team architecture review',
    durationMinutes: 60,
    urgency: 'this month',
    tonePreference: 'formal',
    extraContext: 'All teams need to agree on the new microservices layout',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'required', priority: 2 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'required', priority: 2 },
      { name: 'Sara Khan', phone: '+919876543212', role: 'required', priority: 2 },
      { name: 'Vikram Patel', phone: '+919876543213', role: 'required', priority: 2 },
      { name: 'Neha Gupta', phone: '+919876543214', role: 'required', priority: 2 },
    ],
  },

  '5-unequal': {
    label: '5 participants, unequal priority',
    organiserName: 'Rahul Sharma',
    organiserRole: 'Engineering Manager',
    organiserCompany: 'Acme Corp',
    meetingPurpose: 'Cross-team architecture review',
    durationMinutes: 60,
    urgency: 'this month',
    tonePreference: 'formal',
    extraContext: 'Vikram (CTO) and Sara (VP) are critical. Others can be flexible.',
    participants: [
      { name: 'Priya Mehta', phone: '+919876543210', role: 'optional', priority: 1 },
      { name: 'Arjun Kapoor', phone: '+919876543211', role: 'optional', priority: 1 },
      { name: 'Sara Khan', phone: '+919876543212', role: 'required', priority: 3 },
      { name: 'Vikram Patel', phone: '+919876543213', role: 'required', priority: 3 },
      { name: 'Neha Gupta', phone: '+919876543214', role: 'required', priority: 2 },
    ],
  },
};

async function clearDb() {
  console.log('Clearing database...');
  await prisma.timelineEvent.deleteMany();
  await prisma.callLog.deleteMany();
  await prisma.slot.deleteMany();
  await prisma.jobParticipant.deleteMany();
  await prisma.job.deleteMany();
  await prisma.participant.deleteMany();

  // Clear in-memory simulator conversations
  try {
    await fetch(`${API_URL}/api/simulator/clear`, { method: 'POST' });
  } catch {
    // Server might not be running yet during clear-only usage
  }

  console.log('Database cleared.\n');
}

async function checkServer() {
  try {
    const res = await fetch(`${API_URL}/api/health`);
    if (!res.ok) throw new Error();
  } catch {
    console.error(`\nServer is not running at ${API_URL}`);
    console.error('Start it first with: npm run dev:server\n');
    process.exit(1);
  }
}

async function createJob(scenario: Scenario) {
  const { label, ...body } = scenario;
  const res = await fetch(`${API_URL}/api/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(`Failed to create job: ${err.error}`);
  }

  const data = await res.json();
  return data.jobId as string;
}

async function main() {
  const arg = process.argv[2];

  if (!arg || arg === '--help') {
    console.log('Usage: npx tsx scripts/seed.ts <scenario>\n');
    console.log('Available scenarios:');
    for (const [key, s] of Object.entries(scenarios)) {
      console.log(`  ${key.padEnd(12)} — ${s.label}`);
    }
    console.log('\nExample: npx tsx scripts/seed.ts 2-equal');
    return;
  }

  const scenario = scenarios[arg];
  if (!scenario) {
    console.error(`Unknown scenario: "${arg}"`);
    console.log('Run with --help to see available scenarios.');
    process.exit(1);
  }

  await checkServer();
  await clearDb();

  console.log(`Creating: ${scenario.label}`);
  console.log(`  Meeting: ${scenario.meetingPurpose}`);
  console.log(`  Participants: ${scenario.participants.map((p) => `${p.name} (P${p.priority}, ${p.role})`).join(', ')}\n`);

  const jobId = await createJob(scenario);

  console.log(`Job created: ${jobId}`);
  console.log(`\nDashboard:  http://localhost:3001/jobs/${jobId}`);
  console.log(`Simulator:  http://localhost:3001/dev/calls`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
