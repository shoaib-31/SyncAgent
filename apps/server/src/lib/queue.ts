import { Queue } from 'bullmq';
import { redis } from './redis';

const prefix = process.env.QUEUE_PREFIX || '';

export const jobQueue = new Queue(`${prefix}processJob`, {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});

export const retryQueue = new Queue(`${prefix}retryCall`, {
  connection: redis,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
  },
});
