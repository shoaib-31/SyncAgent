import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const API_URL = process.env.API_URL || 'http://localhost:3000';

async function main() {
  console.log('Clearing database...');
  await prisma.timelineEvent.deleteMany();
  await prisma.callLog.deleteMany();
  await prisma.slot.deleteMany();
  await prisma.jobParticipant.deleteMany();
  await prisma.job.deleteMany();
  await prisma.participant.deleteMany();

  try {
    await fetch(`${API_URL}/api/simulator/clear`, { method: 'POST' });
    console.log('Simulator conversations cleared.');
  } catch {
    // Server not running — that's fine
  }

  console.log('Database cleared.');
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
