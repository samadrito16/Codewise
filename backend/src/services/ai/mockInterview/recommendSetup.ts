import type { MockInterviewStore } from './store.js';

type Resume = Awaited<ReturnType<MockInterviewStore['listResumes']>>[number];

const entryLevel = /\b(intern(?:ship)?|student|fresher|entry[ -]level|new grad(?:uate)?)\b/i;
const junior = /\b(junior|associate)\b/i;
const leadership = /\b(manager|director|head of|vp|vice president|cto)\b/i;
const senior = /\b(senior|lead|architect)\b/i;
const staff = /\b(staff|principal|distinguished)\b/i;

export function recommendPanelSize(role: string, level: string): 2 | 3 {
  if (leadership.test(role) || ['senior', 'staff'].includes(level)) return 3;
  return level === 'intern' || level === 'junior' || entryLevel.test(role) || junior.test(role) ? 2 : 3;
}

const terms = (text: string) => new Set(text.toLowerCase().match(/[a-z][a-z0-9+#-]{2,}/g) ?? []);

export function recommendSetup(resumes: Resume[], preferredId: string | undefined, roleHint: string, context: string, withoutResume: boolean) {
  const keywords = terms([roleHint, context].join(' '));
  function match(resume: Resume) {
    const parsed = resume.parsed;
    const resumeTerms = terms([resume.fileName, ...parsed.experience.map(item => item.title), ...parsed.skills,
      ...parsed.projects.flatMap(item => [item.name, ...item.tech])].join(' '));
    return [...resumeTerms].filter(word => keywords.has(word)).length;
  }
  const resume = withoutResume ? undefined : resumes.find(item => item.id === preferredId)
    ?? [...resumes].sort((a, b) => match(b) - match(a) || Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const parsed = resume?.parsed;
  const title = parsed?.experience.find(item => item.title.trim())?.title.trim();
  const background = [title, parsed?.summary, context].filter(Boolean).join(' ');
  const experienceHint = [title, parsed?.summary].filter(Boolean).join(' ') || context;
  const years = Number(experienceHint.match(/\b(\d{1,2})\+?\s+years?(?:\s+of)?\s+(?:professional\s+)?experience\b/i)?.[1] ?? NaN);
  const level = staff.test(title || experienceHint) ? 'staff'
    : leadership.test(title || experienceHint) || senior.test(title || experienceHint) ? 'senior'
    : entryLevel.test(experienceHint) ? 'intern'
    : junior.test(experienceHint) || years < 3 ? 'junior' : years >= 7 ? 'senior' : 'mid';
  const technical = [background, ...(parsed?.skills ?? []), ...(parsed?.projects.flatMap(project => project.tech) ?? [])].join(' ');
  const role = (title || roleHint.trim() || (/\b(frontend|front-end|react)\b/i.test(technical) ? 'Frontend Engineer'
    : /\b(data science|machine learning|mlops)\b/i.test(technical) ? 'Machine Learning Engineer'
    : /\b(backend|back-end)\b/i.test(technical) ? 'Backend Engineer' : 'Software Engineer')).slice(0, 100);
  const manager = leadership.test(role);
  const early = level === 'intern' || level === 'junior';
  return {
    resumeId: resume?.id ?? null,
    settings: {
      role, level,
      companySimulation: manager ? 'leadership_principles' : level === 'intern' ? 'campus_placement' : level === 'junior' ? 'startup_round' : 'big_tech_loop',
      format: early && !manager ? 'one_on_one' : 'panel',
      interviewType: manager ? 'behavioral' : level === 'intern' ? 'technical'
        : level === 'senior' || level === 'staff' || /\bsystem design\b/i.test(context) ? 'system_design' : 'mixed',
      voice: early ? 'Aoede' : 'Charon',
    },
  };
}
