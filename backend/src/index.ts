import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { db } from './db/database.js';
import { contentDatabase } from './db/prisma.js';
import { attachUser } from './middleware/auth.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiLimiter } from './middleware/rateLimiter.js';

import authRoutes from './routes/authRoutes.js';
import problemRoutes from './routes/problemRoutes.js';
import editorialRoutes from './routes/editorialRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import userRoutes from './routes/userRoutes.js';
import submissionRoutes from './routes/submissionRoutes.js';
import leaderboardRoutes from './routes/leaderboardRoutes.js';
import publicProfileRoutes from './routes/publicProfileRoutes.js';
import contestRoutes from './routes/contestRoutes.js';
import peerSolutionRoutes from './routes/peerSolutionRoutes.js';
import mockInterviewRoutes from './routes/mockInterviewRoutes.js';
import interviewRouter from './routes/interview.js';
import reviewRoutes from './routes/reviewRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import { catalogRouter } from './routes/catalogRoutes.js';
import { adminLearningPathRouter, learningPathRouter } from './routes/learningPathRoutes.js';
import { CONSTITUTION_VERSION, computeConstitutionSha256 } from './ai/constitution.js';
import { getAiRepository } from './services/ai/repository.js';
import { attachLiveAiWebSocketServer } from './services/ai/liveRelay.js';
import { defaultMockInterviewStore } from './services/ai/mockInterview/store.js';
import { logEvent, storageIsHealthy } from './observability.js';

const app = express();
let draining = false;

app.use((req, res, next) => {
  const requestId = randomUUID();
  const start = Date.now();
  res.setHeader('X-Request-Id', requestId);
  if (req.path.startsWith('/api/')) {
    const operation = req.method === 'POST' ? launchOperation(req.path) : undefined;
    res.once('finish', () => {
      const status = res.statusCode;
      const durationMs = Date.now() - start;
      if (status >= 500) logEvent('error', 'http_server_error', { requestId, operation, status, durationMs });
      else if (operation) logEvent('info', 'launch_request', { requestId, operation, status, durationMs });
    });
  }
  next();
});

function launchOperation(route: string) {
  if (/^\/api\/auth\/(?:auth\/)?register\/?$/.test(route)) return 'signup';
  if (/^\/api\/auth\/(?:auth\/)?login\/?$/.test(route)) return 'signin';
  if (/^\/api\/(?:submissions|execution)\/standalone\/run\/?$/.test(route)) return 'editor_run';
  if (/^\/api\/mock-interview\/[^/]+\/complete\/?$/.test(route)) return 'mock_interview_report';
}

// Secure HTTP response headers
app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  })
);

// Keep the platform health check available for direct requests that have no
// Origin header; it exposes no user data and must run before the CORS guard.
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'Codewise Backend API',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});
app.get('/api/ready', (_req, res) => {
  const ready = !draining && storageIsHealthy();
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'unavailable' });
});

// Trust proxy for rate limiting only when behind a reverse proxy
if (config.behindProxy || config.isProduction) {
  app.set('trust proxy', 1);
}

// Configure CORS for exact frontend origin with credentials
const allowedOrigins = [
  config.frontendUrl,
  process.env.RENDER_EXTERNAL_URL,
];
const isAllowedOrigin = (origin: string) => allowedOrigins.includes(origin)
  || (!config.isProduction && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin));

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) {
        // Direct page navigation and non-browser clients may omit Origin.
        // CORS only governs cross-origin browser reads; protected routes still
        // enforce their own session and role checks.
        callback(null, true);
      } else if (isAllowedOrigin(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`Origin '${origin}' not allowed by CORS.`));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));

app.post('/api/client-errors', apiLimiter, (req, res) => {
  if (req.get('Origin') && req.body?.event === 'render_failure') {
    logEvent('warn', 'frontend_render_failure', { requestId: String(res.getHeader('X-Request-Id')) });
  }
  res.sendStatus(204);
});

app.use('/api', (_req, res, next) => {
  if (storageIsHealthy('account')) return next();
  res.status(503).json({ error: { code: 'ACCOUNT_STORAGE_UNAVAILABLE', message: 'Codewise is temporarily unavailable.' } });
});

// Attach authenticated session user to request
app.use((req, res, next) => { void attachUser(req, res, next).catch(next); });

// Apply rate limiting to all /api routes
app.use('/api', apiLimiter);

// Mount modular API routers with clean /api path prefixes
app.use('/api/auth', authRoutes);
app.use('/api/problems', problemRoutes);
app.use('/api/editorials', editorialRoutes);
app.use('/api/learning-paths', learningPathRouter);
app.use('/api/admin/learning-paths', adminLearningPathRouter);
app.use('/api/admin', adminRoutes);
app.use('/api/user', userRoutes);
app.use('/api/submissions', submissionRoutes);
app.use('/api/execution', submissionRoutes);
app.use('/api/leaderboard', leaderboardRoutes);
app.use('/api/public', publicProfileRoutes);
app.use('/api/contests', contestRoutes);
app.use('/api/review', reviewRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/mock-interview', mockInterviewRoutes);
app.use('/api/interview', interviewRouter);
app.use('/api/catalog', catalogRouter);
app.use('/api', peerSolutionRoutes);

// In production, serve the Vite app from the same origin as the API. This keeps
// staging simple: one Render web service can host both the UI and backend.
if (config.isProduction) {
  // The start command runs from backend/, while Vite writes the UI build to
  // the repository-root dist/ directory. Resolve from this module so the path
  // is stable regardless of the process working directory.
  const frontendDist = process.env.FRONTEND_DIST
    ? path.resolve(process.env.FRONTEND_DIST)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
  app.use(express.static(frontendDist));
  app.get('*', (req, res, next) => {
    if (req.path === '/api' || req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(frontendDist, 'index.html'), (error) => {
      if (error) next(error);
    });
  });
}

// 404 handler for unknown routes
app.use((req, res) => {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: `API route '${req.method} ${req.originalUrl}' not found.`,
    },
  });
});

// Centralized error handling middleware
app.use(errorHandler);

// Start server after initializing database
async function bootstrap() {
  try {
    const database = contentDatabase();
    if (database) {
      try {
        await database.contentEntry.count();
      } catch {
        throw new Error('PostgreSQL content is unavailable. Check DATABASE_URL and apply the Prisma migrations.');
      }
    }
    await db.init();
    const aiRepo = getAiRepository();
    try {
      await aiRepo.init();
      await aiRepo.upsertPolicyVersion(CONSTITUTION_VERSION, computeConstitutionSha256());
    } catch {
      logEvent('error', 'ai_startup_failure');
    }
    await defaultMockInterviewStore.init().catch(() => undefined);
    const server = createServer(app);
    const closeLive = attachLiveAiWebSocketServer(server, isAllowedOrigin);
    let lastSpendBand = '';
    const spendTimer = config.isProduction ? setInterval(() => {
      void Promise.all([aiRepo.getTodaySpendMicroUsd(), aiRepo.getRuntimeFlags()]).then(([spend, flags]) => {
        const band = spend >= flags.dailySpendCapMicroUsd ? 'cap' : spend >= flags.dailySpendCapMicroUsd * 0.8 ? 'warning' : 'normal';
        const key = `${new Date().toISOString().slice(0, 10)}:${band}`;
        if (key !== lastSpendBand && band !== 'normal') {
          logEvent('warn', 'ai_spend_threshold', { band, spendMicroUsd: spend, capMicroUsd: flags.dailySpendCapMicroUsd });
        }
        lastSpendBand = key;
      }).catch(() => { logEvent('error', 'ai_spend_check_failed'); });
    }, 60_000).unref() : undefined;
    const shutdown = () => {
      if (draining) return;
      draining = true;
      clearInterval(spendTimer);
      closeLive();
      server.close(error => { process.exitCode = error ? 1 : 0; });
      setTimeout(() => process.exit(1), 25_000).unref();
    };
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
    server.listen(config.port, () => {
      console.log(`[Codewise Backend] Server listening on http://localhost:${config.port}`);
      console.log(`[Codewise Backend] CORS origin allowed: ${config.frontendUrl}`);
      console.log(`[Codewise Backend] Execution sandbox: OnlineCompiler.io isolated container`);
    });
  } catch (err) {
    logEvent('error', 'startup_failure');
    process.exit(1);
  }
}

bootstrap();

export default app;
