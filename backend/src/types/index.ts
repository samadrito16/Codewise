export type UserRole = 'user' | 'admin';
export type UserPlan = 'free' | 'pro' | 'premium';

export interface User {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  plan?: UserPlan;
  emailVerified: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  plan?: UserPlan;
  email_verified: boolean;
}

export interface Session {
  id: string;
  userId: string;
  tokenHash?: string;
  expiresAt: string;
  createdAt: string;
  userAgent?: string;
  ip?: string;
}

export interface PasswordResetToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export interface EmailVerificationToken {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  used: boolean;
  createdAt: string;
}

export type Difficulty = 'Easy' | 'Medium' | 'Hard';
export type CodeLanguage =
  | 'javascript'
  | 'python'
  | 'typescript'
  | 'java'
  | 'cpp'
  | 'c'
  | 'go'
  | 'rust';

export interface TestCaseInput {
  caseNumber: number;
  input: string;
  expected: string;
  isHidden?: boolean;
}

export interface ProblemEditorial {
  problemId: string;
  isStaticDemo?: boolean;
  isVerified?: boolean;
  summary: string;
  hints: string[];
  approachTitle: string;
  approachSteps: string[];
  timeComplexity: string;
  spaceComplexity: string;
  pitfalls: string[];
  referenceCode?: {
    language: string;
    code: string;
  };
}

export interface Problem {
  id: string;
  title: string;
  difficulty: Difficulty;
  topics: string[];
  acceptance: string;
  submissions: string;
  description: string;
  examples: { input: string; output: string; explanation?: string }[];
  constraints: string[];
  starterCode?: Partial<Record<CodeLanguage, string>>;
  testCases?: TestCaseInput[];
  orderInvariant?: boolean;
  editorial?: ProblemEditorial;
}

export type SubmissionOutcome = 'accepted' | 'wrong_answer' | 'tle' | 'runtime_error' | 'compilation_error';

export interface SubmissionRecord {
  id: string;
  userId: string;
  problemId: string;
  title: string;
  difficulty: Difficulty;
  topics: string[];
  outcome: SubmissionOutcome;
  language: string;
  code?: string;
  timestamp: string;
  durationSeconds?: number;
  runtimeMs?: number;
  memoryMb?: number;
  source?: 'local' | 'onlinecompiler' | 'judge';
}

export interface ActivityEvent {
  id: string;
  userId: string;
  problemId: string;
  title: string;
  difficulty: Difficulty;
  topic: string;
  type: 'solved' | 'practice';
  timestamp: string;
  durationSeconds?: number;
}

export interface UserProfileData {
  displayName: string;
  bio: string;
  avatarMode: 'initials' | 'image';
  avatarColor: string;
  avatarImage: string;
  visibility: 'public' | 'private';
  updatedAt: string | null;
  university?: string;
  graduationYear?: number;
}

export interface UserProgressData {
  userId: string;
  solvedIds: string[];
  activityLog: ActivityEvent[];
  submissions: SubmissionRecord[];
  dailyCompletions: Record<string, string>;
  profile: UserProfileData;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  displayName: string;
  avatarColor: string;
  solvedCount: number;
  easySolved: number;
  mediumSolved: number;
  hardSolved: number;
  points: number;
  streak: number;
  university?: string;
  graduationYear?: number;
}

export interface CollegeLeaderboardEntry {
  rank: number;
  collegeName: string;
  totalPoints: number;
  totalSolved: number;
  studentCount: number;
  topStudent: {
    name: string;
    handle: string;
    points: number;
    avatarColor: string;
  };
}

export interface ContestProblemSummary {
  id: string;
  problemId: string;
  title: string;
  difficulty: Difficulty;
  points: number;
  solvedCount: number;
}

export interface Contest {
  id: string;
  slug: string;
  title: string;
  description: string;
  startTime: string;
  endTime: string;
  durationMinutes: number;
  status: 'upcoming' | 'active' | 'completed';
  problems: ContestProblemSummary[];
  participantsCount?: number;
}

export interface ContestParticipantStanding {
  rank: number;
  userId: string;
  displayName: string;
  handle: string;
  avatarColor: string;
  university?: string;
  totalScore: number;
  totalTimeMinutes: number; // Pure elapsed solve time (no penalty for rejected submissions)
  problemResults: Record<string, {
    status: 'accepted' | 'wrong_answer' | 'unattempted';
    solvedAtMinutes?: number;
    wrongAttempts: number;
  }>;
}

export type AuditAction =
  | 'create_problem'
  | 'update_problem'
  | 'delete_problem'
  | 'import_problems'
  | 'update_user_role'
  | 'update_ai_controls'
  | 'approve_ai_hint'
  | 'triage_ai_report';

export interface AuditLog {
  id: string;
  userId: string;
  userEmail: string;
  action: AuditAction;
  targetId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  timestamp: string;
}

export interface CertificateMetrics {
  solvedCount: number;
  mediumCount: number;
  hardCount: number;
  rankPercentile?: number;
}

export interface IssuedCertificate {
  id: string;
  userId: string;
  recipientName: string;
  trackId: string;
  title: string;
  description: string;
  issueDate: string;
  expiryDate?: string;
  credentialHash: string;
  skills: string[];
  metrics: CertificateMetrics;
}

export interface PublicProfileData {
  id: string;
  handle: string;
  name: string;
  bio: string;
  avatarMode: 'initials' | 'image';
  avatarColor: string;
  avatarImage: string;
  visibility: 'public' | 'private';
  company?: string;
  university?: string;
  location?: string;
  publicEmail?: string;
  website?: string;
  socialLinks?: string[];
  stats: {
    solvedCount: number;
    easySolved: number;
    mediumSolved: number;
    hardSolved: number;
    points: number;
    streak: number;
  };
}
