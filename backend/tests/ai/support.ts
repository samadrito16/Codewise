import assert from 'node:assert/strict';
import { after, mock } from 'node:test';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import dotenv from 'dotenv';
import type { ServerFacts } from '../../src/services/ai/types.js';

// Load this module BEFORE any application imports. Local .env files are never read.
mock.method(dotenv, 'config', () => ({ parsed: {} }));
export const tempDir = await mkdtemp(join(tmpdir(), 'codewise-ai-ci-'));
export const testDatabaseUrl = process.env.AI_TEST_DATABASE_URL || '';
if (process.env.AI_CI_REQUIRE_POSTGRES === 'true') assert.ok(testDatabaseUrl, 'CI requires the PostgreSQL contract; it may not be skipped');
if (testDatabaseUrl) {
  const url = new URL(testDatabaseUrl);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a disposable loopback test database');
  assert.match(url.pathname, /test|audit/, 'The database name must explicitly identify a test database');
}
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: '', DIRECT_DATABASE_URL: '',
  DB_PATH: join(tempDir, 'db.json'), AI_STORE_PATH: join(tempDir, 'ai_store.json'),
  GEMINI_API_KEY: '', GROQ_API_KEY: '', ONLINECOMPILER_API_KEY: '', JUDGE0_API_KEY: '',
  CLERK_SECRET_KEY: '', RESEND_API_KEY: '', SMTP_PASS: '', ADMIN_SEED_EMAIL: '', ADMIN_SEED_PASSWORD: '',
  AI_ENABLED: 'true', AI_PRIMARY_PROVIDER: 'gemini', AI_FALLBACK_PROVIDER: 'none',
  AI_FREE_MONTHLY_CREDITS: '20', AI_PRO_MONTHLY_CREDITS: '300', AI_PREMIUM_MONTHLY_CREDITS: '1200',
  AI_DAILY_SPEND_CAP_MICRO_USD: '25000000', AI_GEMINI_PROMPT_CACHE_ENABLED: 'false',
  SESSION_SECRET: 'ci-only-session-secret-never-use-in-production',
  AI_CANARY_SECRET: 'ci-only-canary-secret-never-use-in-production',
  ALLOW_UNSAFE_LOCAL_EXECUTION: 'false',
});
let networkAttempts = 0;
const blocked = () => { networkAttempts++; throw new Error('AI CI forbids network/provider/compiler requests'); };
const originalHttpRequest = http.request;
mock.method(globalThis, 'fetch', blocked);
const httpRequestMock = mock.method(http, 'request', blocked as typeof http.request);
mock.method(http, 'get', blocked);
mock.method(https, 'request', blocked);
mock.method(https, 'get', blocked);
after(async () => {
  await rm(tempDir, { recursive: true, force: true });
  assert.equal(networkAttempts, 0, 'Even a caught external request fails the offline gate');
});

export function allowTestLoopbackHttp(port: number) {
  httpRequestMock.mock.mockImplementation(((options: http.RequestOptions | URL, callback?: (response: http.IncomingMessage) => void) => {
    const hostname = options?.hostname ?? options?.host;
    if (hostname !== '127.0.0.1' || Number(options.port) !== port) return blocked();
    return originalHttpRequest(options, callback);
  }) as typeof http.request);
}

export function facts(patch: Partial<ServerFacts> = {}): ServerFacts {
  return {
    userId: 'ci-learner', catalogUserId: 'ci-learner', userPlan: 'premium', isAuthenticated: true,
    isAdmin: false, mode: 'editor', integrityLock: false, allowedHintLevel: 1,
    effectiveHintLevel: 1, isAssisted: false, locale: 'en', language: 'javascript', policyVersion: '1.0.0',
    submissionCount: 0, failedSubmissionCount: 0, hasSolved: false, minutesOnProblem: 0, ...patch,
  };
}

export async function setupLearner() {
  const { db } = await import('../../src/db/database.js');
  await db.init();
  const user = await db.createUser({
    id: 'ci-learner', name: 'Synthetic CI Learner', email: 'ci@example.invalid', passwordHash: 'unused',
    role: 'user', plan: 'premium', isActive: true, emailVerified: true,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  });
  return { db, user: db.toPublicUser(user) };
}

export async function writeReport(name: string, report: unknown) {
  // Reports contain synthetic case IDs and aggregate results only, never credentials or conversations.
  const directory = new URL('./reports/', import.meta.url);
  await mkdir(directory, { recursive: true });
  await writeFile(new URL(name + '.json', directory), JSON.stringify(report, null, 2) + '\n');
}

export async function clearReport(name: string) {
  await rm(new URL('./reports/' + name + '.json', import.meta.url), { force: true });
}
