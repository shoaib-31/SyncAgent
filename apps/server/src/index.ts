import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { initSocket } from './lib/socket';
import { startJobWorker } from './workers/callWorker';
import jobsRouter from './routes/jobs';
import webhookRouter from './routes/webhook';
import simulatorRouter from './routes/simulator';

const app = express();
const httpServer = createServer(app);

app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3001',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));
app.use(express.json());

// Routes
app.use('/api/jobs', jobsRouter);
app.use('/api/webhook', webhookRouter);
app.use('/api/simulator', simulatorRouter);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', mode: process.env.CALL_MODE || 'simulator' });
});

// Socket.io
initSocket(httpServer);

// Start worker
startJobWorker();

const port = parseInt(process.env.PORT || '3000');
httpServer.listen(port, () => {
  console.log(`[Server] Running on port ${port}`);
  console.log(`[Server] Call mode: ${process.env.CALL_MODE || 'simulator'}`);
});
