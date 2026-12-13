import dotenv from 'dotenv';
import path from 'path';

dotenv.config();
// Ensure backend/.env is also loaded when running from project root
dotenv.config({ path: path.resolve(process.cwd(), 'backend', '.env') });

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const sessionSecret = process.env.SESSION_SECRET || 'codewise_default_session_secret_change_me';
const signupLimit = process.env.SIGNUP_LIMIT === undefined ? undefined : Number(process.env.SIGNUP_LIMIT);
if (signupLimit !== undefined && (!/^\d+$/.test(process.env.SIGNUP_LIMIT!) || !Number.isSafeInteger(signupLimit))) {
  throw new Error('SIGNUP_LIMIT must be a nonnegative integer.');
}

if (isProduction && (sessionSecret.includes('change_me') || sessionSecret.length < 32)) {
  throw new Error('[Security Exception] A high-entropy SESSION_SECRET of at least 32 characters must be set in production.');
}

export const GEMINI_4_LIVE_MODEL = 'gemini-4-live';

export const config = {
  port: parseInt(process.env.PORT || '8000', 10),
  nodeEnv,
  isProduction,
  signupLimit,
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  sessionSecret,
  sessionExpiryDays: parseInt(process.env.SESSION_EXPIRY_DAYS || '7', 10),
  cookieName: 'codewise_session',
  dbPath: process.env.DB_PATH || (process.cwd().endsWith('backend') ? path.resolve(process.cwd(), 'data', 'db.json') : path.resolve(process.cwd(), 'backend', 'data', 'db.json')),
  
  // Security sandbox switches
  allowUnsafeLocalExecution: process.env.ALLOW_UNSAFE_LOCAL_EXECUTION === 'true',
  enableDevTokens: process.env.ENABLE_DEV_TOKENS === 'true',
  behindProxy: process.env.BEHIND_PROXY === 'true',
  adminSeedEmail: process.env.ADMIN_SEED_EMAIL || '',
  adminSeedPassword: process.env.ADMIN_SEED_PASSWORD || '',

  // Email settings
  resendApiKey: process.env.RESEND_API_KEY || '',
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
  },
  fromEmail: process.env.FROM_EMAIL || 'no-reply@codewise.com',

  // OnlineCompiler.io Code Execution Engine
  onlineCompilerApiKey: process.env.ONLINECOMPILER_API_KEY || '',
  onlineCompilerApiUrl: process.env.ONLINECOMPILER_API_URL || 'https://api.onlinecompiler.io/api/run-code-sync/',

  // Daily Free Tier Execution Quotas (per calendar day UTC)
  dailyExecutionLimitFree: parseInt(process.env.DAILY_EXECUTION_LIMIT_FREE || process.env.MAX_DAILY_RUNS_PER_USER || '50', 10),
  dailyExecutionLimitGuest: parseInt(process.env.DAILY_EXECUTION_LIMIT_GUEST || '20', 10),
  dailyExecutionLimitPro: parseInt(process.env.DAILY_EXECUTION_LIMIT_PRO || '250', 10),
  dailyExecutionLimitPremium: parseInt(process.env.DAILY_EXECUTION_LIMIT_PREMIUM || '1000', 10),

  // Judge / Execution settings
  judge0ApiKey: process.env.JUDGE0_API_KEY || '',
  judge0ApiUrl: process.env.JUDGE0_API_URL || 'https://judge0-ce.p.rapidapi.com',

  // AI Assistant & Constitutional Guardrails
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  ai: {
    enabled: process.env.AI_ENABLED !== 'false',
    primaryProvider: (process.env.AI_PRIMARY_PROVIDER === 'groq' ? 'groq' : 'gemini') as 'gemini' | 'groq',
    fallbackProvider: (
      process.env.AI_FALLBACK_PROVIDER === 'gemini' || process.env.AI_FALLBACK_PROVIDER === 'groq'
        ? process.env.AI_FALLBACK_PROVIDER
        : 'none'
    ) as 'gemini' | 'groq' | 'none',
    geminiApiKey: process.env.GEMINI_API_KEY || '',
    geminiPromptCacheEnabled: process.env.AI_GEMINI_PROMPT_CACHE_ENABLED === 'true',
    groqApiKey: process.env.GROQ_API_KEY || '',
    models: {
      gemini: {
        small: process.env.LLM_MODEL_FAST || process.env.AI_GEMINI_SMALL_MODEL || 'gemini-3.5-flash-lite',
        mid: process.env.LLM_MODEL_FAST || process.env.AI_GEMINI_MID_MODEL || 'gemini-3.8-flash',
        frontier: process.env.LLM_MODEL_STRONG || process.env.AI_GEMINI_FRONTIER_MODEL || 'gemini-3.8-flash',
        hydrogen: process.env.AI_GEMINI_HYDROGEN_MODEL || 'gemini-4-hydrogen',
        live: process.env.AI_GEMINI_LIVE_MODEL || GEMINI_4_LIVE_MODEL,
        tts: process.env.AI_GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts',
        embedding: process.env.AI_GEMINI_EMBEDDING_MODEL || 'gemini-embedding-2',
      },
      groq: {
        small: process.env.AI_GROQ_SMALL_MODEL || 'openai/gpt-oss-20b',
        mid: process.env.AI_GROQ_MID_MODEL || 'openai/gpt-oss-20b',
        frontier: process.env.AI_GROQ_FRONTIER_MODEL || 'openai/gpt-oss-120b',
      },
    },
    live: {
      enabled: process.env.AI_LIVE_ENABLED !== 'false',
      defaultVoice: 'Aoede',
      maxSessionSeconds: Math.min(1800, Math.max(1, Number(process.env.AI_LIVE_MAX_SESSION_SECONDS) || 1800)),
    },
    dailyAutocompleteLimits: {
      guest: parseInt(process.env.AI_AUTOCOMPLETE_DAILY_GUEST || '25', 10),
      free: parseInt(process.env.AI_AUTOCOMPLETE_DAILY_FREE || '150', 10),
      pro: parseInt(process.env.AI_AUTOCOMPLETE_DAILY_PRO || '1000', 10),
      premium: parseInt(process.env.AI_AUTOCOMPLETE_DAILY_PREMIUM || '3000', 10),
    },
    dailySpendCapMicroUsd: parseInt(process.env.AI_DAILY_SPEND_CAP_MICRO_USD || '25000000', 10),
    monthlyCredits: {
      guest: 0,
      free: parseInt(process.env.AI_FREE_MONTHLY_CREDITS || '20', 10),
      pro: parseInt(process.env.AI_PRO_MONTHLY_CREDITS || '300', 10),
      premium: parseInt(process.env.AI_PREMIUM_MONTHLY_CREDITS || '1200', 10),
    },
    canarySecret: process.env.AI_CANARY_SECRET || sessionSecret,
    storePath:
      process.env.AI_STORE_PATH ||
      (process.cwd().endsWith('backend')
        ? path.resolve(process.cwd(), 'data', 'ai_store.json')
        : path.resolve(process.cwd(), 'backend', 'data', 'ai_store.json')),
  },

  // Clerk authentication settings
  clerkPublishableKey: process.env.CLERK_PUBLISHABLE_KEY || '',
  clerkSecretKey: process.env.CLERK_SECRET_KEY || '',
};
