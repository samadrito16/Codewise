import { Router } from "express";
import { z } from "zod";
import { nextInterviewerTurn, type TranscriptItem } from "../ai/interview/interviewTurn.js";
import { makeLlmCaller, type CallJson } from "../ai/interview/llm.js";
import { getPersona } from "../ai/interview/persona.js";
import { QuestionBankItem, type InterviewType, type Level } from "../ai/interview/schemas.js";
import { readJson } from "../ai/interview/template.js";
import { advanceState, defaultTurnState, type TurnState } from "../ai/interview/turnGuards.js";

export interface InterviewSession {
  id: string;
  personaId: string;
  interviewType: InterviewType;
  level: Level;
  role: string;
  language: string;
  candidateProfile: unknown;
  jobDescription: string;
  companyContext: string;
  plan: {
    questions: Array<{ id?: string; text: string; [key: string]: unknown }>;
    [key: string]: unknown;
  };
  memory: unknown;
  state: TurnState;
  mode: "realistic" | "coach";
  transcript: TranscriptItem[];
}

export interface SessionStore {
  get(id: string): Promise<InterviewSession | null> | InterviewSession | null;
  save(session: InterviewSession): Promise<void> | void;
}

export const DEMO_OPENING_PROMPT =
  "Hi, I'm Priya Nair, Senior Software Engineer. We have about 5 minutes for a quick project walkthrough. Tell me about a project you built and what your role was.";

const AnswerBodySchema = z.object({
  text: z.string().trim().min(1).max(2000),
});

function cloneSession(session: InterviewSession): InterviewSession {
  return {
    ...session,
    state: { ...session.state },
    plan: {
      ...session.plan,
      questions: session.plan.questions.map((q) => ({ ...q })),
    },
    transcript: session.transcript.map((item) => ({ ...item })),
  };
}

function createDemoSession(): InterviewSession {
  const persona = getPersona("priya");
  const bank = QuestionBankItem.array().parse(readJson("data/interview/question-bank.json"));
  const selected = bank
    .filter((q) => q.type === "project" && q.levels.includes("intern"))
    .slice(0, 5);
  const questions =
    selected.length >= 5
      ? selected
      : [
          ...selected,
          ...bank.filter((q) => q.type === "intro" && q.levels.includes("intern")),
        ].slice(0, 5);

  return {
    id: "demo",
    personaId: persona.id,
    interviewType: "project",
    level: "intern",
    role: "Software Engineer",
    language: "English",
    candidateProfile: null,
    jobDescription: "",
    companyContext: "",
    plan: {
      questions: questions.map((q) => ({
        id: q.id,
        type: q.type,
        text: q.text,
        intent: q.intent,
        signals_good: q.signals_good,
        red_flags: q.red_flags,
        probes: q.probes,
      })),
    },
    memory: null,
    state: defaultTurnState(questions.length, 8),
    mode: "coach",
    transcript: [{ role: "interviewer", text: DEMO_OPENING_PROMPT }],
  };
}

// TODO: Replace InMemorySessionStore with persistent database storage.
export class InMemorySessionStore implements SessionStore {
  private readonly sessions = new Map<string, InterviewSession>();
  private readonly seedDemo: boolean;
  private demoSeeded = false;

  constructor(initialSessions?: Iterable<InterviewSession> | Map<string, InterviewSession>) {
    if (initialSessions !== undefined) {
      this.seedDemo = false;
      const entries = initialSessions instanceof Map ? initialSessions.values() : initialSessions;
      for (const session of entries) {
        this.sessions.set(session.id, cloneSession(session));
      }
    } else {
      this.seedDemo = true;
    }
  }

  get(id: string): InterviewSession | null {
    if (id === "demo" && this.seedDemo && !this.demoSeeded && !this.sessions.has("demo")) {
      this.sessions.set("demo", createDemoSession());
      this.demoSeeded = true;
    }
    const session = this.sessions.get(id);
    return session ? cloneSession(session) : null;
  }

  save(session: InterviewSession): void {
    if (session.id === "demo") {
      this.demoSeeded = true;
    }
    this.sessions.set(session.id, cloneSession(session));
  }
}

export function createInterviewRouter(deps?: {
  store?: SessionStore;
  callJson?: CallJson;
}): Router {
  const store = deps?.store ?? new InMemorySessionStore();
  const router = Router();
  const sessionLocks = new Map<string, Promise<void>>();

  async function withSessionLock<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const previous = sessionLocks.get(sessionId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    sessionLocks.set(sessionId, tail);
    try {
      return await run;
    } finally {
      if (sessionLocks.get(sessionId) === tail) {
        sessionLocks.delete(sessionId);
      }
    }
  }

  // TODO: Add authentication and check session ownership before returning or mutating session state.
  router.post("/:id/answer", async (req, res, next) => {
    const parsed = AnswerBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Answer text must be between 1 and 2000 characters." });
      return;
    }

    const sessionId = req.params.id;
    try {
      const result = await withSessionLock(sessionId, async () => {
        const session = await store.get(sessionId);
        if (!session) {
          return { status: 404 as const };
        }

        try {
          const call = deps?.callJson ?? makeLlmCaller();
          const updatedTranscript: TranscriptItem[] = [
            ...session.transcript,
            { role: "candidate", text: parsed.data.text },
          ];
          const persona = getPersona(session.personaId);
          const nextQuestionText = session.plan.questions[session.state.questionIndex + 1]?.text;

          const turn = await nextInterviewerTurn(call, {
            persona,
            interviewType: session.interviewType,
            level: session.level,
            role: session.role,
            language: session.language,
            candidateProfile: session.candidateProfile,
            jobDescription: session.jobDescription,
            companyContext: session.companyContext,
            plan: session.plan,
            memory: session.memory,
            state: session.state,
            mode: session.mode,
            transcript: updatedTranscript,
            nextQuestionText,
          });

          const nextState = advanceState(session.state, turn.action, turn.read.answer_quality);
          const savedTranscript: TranscriptItem[] = [
            ...updatedTranscript,
            { role: "interviewer", text: turn.say },
          ];

          await store.save({
            ...session,
            state: nextState,
            transcript: savedTranscript,
          });

          return {
            status: 200 as const,
            body: {
              say: turn.say,
              action: turn.action,
              done: turn.action === "end_interview",
            },
          };
        } catch (err) {
          console.error("[interview] Turn failed:", err instanceof Error ? err.message : "Unknown error");
          return { status: 503 as const };
        }
      });

      if (result.status === 404) {
        res.status(404).json({ error: "Interview session not found." });
        return;
      }
      if (result.status === 503) {
        res.status(503).json({ error: "The interviewer is busy. Please try again." });
        return;
      }
      res.status(200).json(result.body);
    } catch (err) {
      next(err);
    }
  });

  return router;
}

const interviewRouter = createInterviewRouter();
export default interviewRouter;
