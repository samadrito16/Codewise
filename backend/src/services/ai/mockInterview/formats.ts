import { z } from 'zod';

export const InterviewFormatSchema = z.enum(['one_on_one', 'panel', 'stress', 'group_discussion', 'hr']);
export type InterviewFormat = z.infer<typeof InterviewFormatSchema>;
export const CompanySimulationSchema = z.enum([
  'leadership_principles',
  'big_tech_loop',
  'startup_round',
  'campus_placement',
]);
export type CompanySimulation = z.infer<typeof CompanySimulationSchema>;
export interface InterviewSpeaker { name: string; role: string }

export const COMPANY_SIMULATION_DETAILS: Record<CompanySimulation, { label: string; instructions: string; rubric: string }> = {
  leadership_principles: {
    label: 'Leadership principles',
    instructions: 'Run a behavioral interview grounded in leadership principles. Ask for specific examples about ownership, customer impact, sound judgment, delivering results, disagreement, and learning from failure. Probe the candidate’s individual actions, tradeoffs, measurable outcomes when they provide them, and what they would change. Do not assume they have held a formal leadership title.',
    rubric: 'Assess ownership, customer or stakeholder impact, judgment, accountability, learning, and clear evidence of the candidate’s own contribution.',
  },
  big_tech_loop: {
    label: 'Big-tech loop',
    instructions: 'Simulate a coherent multi-stage big-tech interview loop within this voice session. Move through a brief introduction, role-relevant technical problem solving or system design, a project or technical-depth discussion, collaboration and behavioral evidence, and candidate questions. Adapt technical depth to the selected focus and level. Signal transitions naturally, ask one question at a time, and never claim to reproduce a specific company’s private or guaranteed interview questions.',
    rubric: 'Assess technical reasoning at the selected level, structured problem solving, tradeoffs, collaboration, ownership, communication, and ability to adapt across interview stages.',
  },
  startup_round: {
    label: 'Startup round',
    instructions: 'Run a practical startup-style conversation. Explore how the candidate handles ambiguity, prioritizes user impact, makes pragmatic product and engineering tradeoffs, takes ownership, and delivers with limited time or resources. Use a realistic role-relevant scenario and let the candidate clarify assumptions. Keep the discussion candid and collaborative rather than adversarial.',
    rubric: 'Assess ownership, comfort with ambiguity, user and product judgment, prioritization, pragmatic tradeoffs, and ability to move work forward with limited resources.',
  },
  campus_placement: {
    label: 'Campus placement',
    instructions: 'Run an early-career campus-placement interview calibrated to the selected level. Cover a concise introduction, academic or personal projects from the resume when available, core computer-science concepts, problem-solving reasoning, and one or two behavioral or communication questions. Invite the candidate to explain their thinking; do not expect professional experience they have not claimed.',
    rubric: 'Assess fundamentals, problem-solving approach, project understanding, communication, learning mindset, and evidence calibrated to an early-career candidate.',
  },
};

export function getInterviewSpeakers(format: InterviewFormat, panelSize: 2 | 3 = 3, campus = false): InterviewSpeaker[] {
  if (format === 'panel') return [
    { name: campus ? 'Mr. Rao' : 'Maya', role: 'Hiring manager' },
    { name: 'Jordan', role: 'Role specialist' },
    { name: 'Sam', role: 'Cross-functional partner' },
  ].slice(0, panelSize);
  if (format === 'group_discussion') return [
    { name: 'Maya', role: 'Facilitator' },
    { name: 'Jordan', role: 'Participant' },
    { name: 'Sam', role: 'Participant' },
  ];
  return [];
}

export const FORMAT_RUBRICS: Record<InterviewFormat, string> = {
  one_on_one: 'Clear evidence, ownership, depth relevant to the role, and concise communication.',
  panel: 'Answer the active panelist’s question directly. Show evidence and adapt explanations to the panelist’s perspective.',
  stress: 'Address the specific challenge, clarify assumptions, support or revise claims, and communicate respectfully under pressure. Do not infer emotions or penalize pauses.',
  group_discussion: 'Assess only the candidate. Look for listening demonstrated by building on or respectfully challenging specific contributions, explaining tradeoffs, and moving the group toward a decision. Treat the other AI speakers as discussion context.',
  hr: 'Clear motivation, realistic role expectations, relevant examples of teamwork and communication, and thoughtful questions about the role.',
};

export function getInterviewRubric(format: InterviewFormat, simulation?: CompanySimulation): string {
  const formatRubric = FORMAT_RUBRICS[format];
  const simulationRubric = simulation ? COMPANY_SIMULATION_DETAILS[simulation]?.rubric : undefined;
  return simulationRubric ? `${formatRubric} ${simulationRubric}` : formatRubric;
}

export function buildFormatInstructions(format: InterviewFormat, speakers: InterviewSpeaker[]): string {
  const roster = speakers.length
    ? `Cast: ${speakers.map(({ name, role }) => `${name} (${role})`).join(', ')}. At the very start of the interview, introduce the cast once, with each person stating their own name and role (e.g. "I'm Maya, the hiring manager. I'm Jordan, the role specialist."). After that introduction, do not announce who is speaking and do not repeat names or roles; instead prefix each later contribution with the exact cue "[name] speaking." using the cast member's first name for transcript attribution only, then continue in the candidate's language. Use these cues even when switching speakers within a single reply. Never speak as the candidate.\n`
    : '';
  const panelPerspectives = speakers.map((speaker, index) => {
    const perspective = [
      'customer and delivery outcomes',
      'technical quality and risk',
      'cross-functional impact and operational constraints',
    ][index % 3];
    return `${speaker.name} focuses on ${perspective}`;
  }).join('; ');
  const instructions: Record<InterviewFormat, string> = {
    one_on_one: 'Welcome the candidate and ask one concise question at a time. Use focused follow-ups about decisions, tradeoffs, ownership, and outcomes.',
    panel: `Simulate a panel whose members have distinct, stable perspectives: ${panelPerspectives}. Rotate the lead interviewer in roster order after each candidate answer. In each panel turn, the lead asks exactly one concise question grounded in the candidate\'s prior answer or the current scenario; a different panelist then reacts briefly to the lead\'s question or the candidate\'s reasoning, addressing that panelist by name. The reaction must add a distinct consideration or respectfully challenge an assumption, and must not add another unanswered question. Have the lead hand the floor back to the candidate with one clear question. At least twice, give the candidate a realistic role-relevant conflict between competing priorities, such as delivery speed and reliability, scope and quality, or customer impact and operational risk. Ask the candidate to choose what comes first, explain the trade-off, and say what they would defer or safeguard; do not accept \"both equally\" without a sequencing rule or decision criterion. Let panelists disagree respectfully about priorities, then ask the candidate to reconcile their views. Never invent metrics or candidate facts, and keep the conflict consistent with the selected role, focus, and company simulation.`,
    stress: 'Run a firm but respectful stress interview. Start by explaining that you will challenge assumptions. Begin with a practical question, then challenge specific claims, ask for evidence, or change one constraint at a time. Keep pressure about the work. Never insult, intimidate, or ask about protected traits. If the candidate asks to ease up, do so immediately.',
    group_discussion: 'Simulate a group exercise. The facilitator presents a role-relevant decision with tradeoffs. Have both participants offer distinct, brief perspectives or respond to one another before the facilitator invites the candidate to contribute. After the candidate speaks, let the participants react to their actual points, build on or challenge ideas respectfully, and hand back the floor with one invitation. Leave room for the candidate to ask others questions or summarize a decision. Do not turn the discussion into serial interview questions.',
    hr: 'Act as a recruiter running an HR screen. Discuss motivation, background, role expectations, teamwork, availability, and questions for the recruiter. Ask one question at a time. Avoid technical quizzes and personal or protected topics.',
  };
  return roster + instructions[format];
}
