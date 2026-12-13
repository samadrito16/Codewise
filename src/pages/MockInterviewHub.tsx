import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Briefcase, Check, ClipboardList, Clock, Code2, Github, Globe, GraduationCap, History, Layers3, Loader2, Mic, MicOff, Play, Rocket, Target, UserRound, Users, X, Trash2, Upload, Video, VideoOff } from 'lucide-react';
import HubHeader from '../components/ui/HubHeader';
import type { LucideIcon } from 'lucide-react';
import { SpeakerContributions } from '../components/interview/SpeakerContributions';
import InterviewerPersonaSelector from '../components/interview/InterviewerPersonaSelector';
import { getInterviewFormat, INTERVIEW_FORMATS } from '../lib/mockInterviewFormats';
import { COMPANY_INTERVIEW_SIMULATIONS, type CompanySimulation, getCompanySimulationLabel } from '../lib/companyInterviewSimulations';
import { getInterviewerPersonaLabel } from '../lib/interview/personas';
import type { InterviewerPersonaId } from '../types/interview';
import { computeInterviewPracticeSignals } from '../lib/interview/practiceSignals';
import { useInterviewCamera } from '../hooks/useInterviewCamera';
import { useLiveInterview } from '../hooks/useLiveInterview';
import {
  mockInterviewApi,
  type InterviewFormat,
  type InterviewSetupSettings,
  type StoredInterviewSession,
  type StoredResumeRecord,
} from '../lib/mockInterviewApi';

type ProfileInspection = Awaited<ReturnType<typeof mockInterviewApi.inspectProfiles>>;

const DEFAULT_SETTINGS: InterviewSetupSettings = {
  role: 'Software Engineer', level: 'mid', interviewType: 'mixed',
  format: 'panel', companySimulation: 'big_tech_loop', voice: 'Charon',
};

function publicUrl(value: string) {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value.trim().includes('://') ? value.trim() : 'https://' + value.trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return undefined;
    return url;
  } catch {
    return undefined;
  }
}

export function classifyInterviewLinks(github: string, professional: string) {
  const git = publicUrl(github);
  const parts = git && ['github.com', 'www.github.com'].includes(git.hostname) ? git.pathname.split('/').filter(Boolean) : [];
  const other = publicUrl(professional);
  const linkedin = other && /(^|\.)linkedin\.com$/.test(other.hostname);
  const values = {
    githubUrl: parts.length === 1 ? 'https://github.com/' + parts[0] : undefined,
    githubRepoUrl: parts.length >= 2 ? 'https://github.com/' + parts.slice(0, 2).join('/').replace(/\.git$/, '') : undefined,
    linkedinUrl: linkedin ? other.href : undefined,
    projectUrl: other && !linkedin ? other.href : undefined,
  };
  return {
    ...values,
    invalidGithub: Boolean(github.trim() && !values.githubUrl && !values.githubRepoUrl),
    invalidProfessional: Boolean(professional.trim() && (!other || (linkedin && !other.pathname.startsWith('/in/')))),
  };
}

const FORMAT_ICONS = { one_on_one: UserRound, panel: Users, stress: Target, group_discussion: Layers3, hr: Briefcase };
const SIMULATION_ICONS = { leadership_principles: Target, big_tech_loop: Code2, startup_round: Rocket, campus_placement: GraduationCap };
const SETUP_FIELD = 'mt-1 block w-full min-w-0 rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] px-3 py-2 text-sm text-primary';

const SIMULATION_SUMMARIES: Record<CompanySimulation, string> = {
  leadership_principles: 'Behavioral',
  big_tech_loop: 'Full interview loop',
  startup_round: 'Product and trade-offs',
  campus_placement: 'Early-career',
};

const FORMAT_SUMMARIES: Record<InterviewFormat, string> = {
  one_on_one: 'Focused conversation',
  panel: '2–3 interviewers',
  stress: 'Tough follow-ups',
  group_discussion: 'Team discussion',
  hr: 'Recruiter screen',
};

export default function MockInterviewHub() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reportRequest = useRef<AbortController>();
  const reportDraft = useRef<{
    sessionId: string;
    transcript: Parameters<typeof mockInterviewApi.completeLiveInterview>[1];
    snapshots: Parameters<typeof mockInterviewApi.completeLiveInterview>[2];
    practiceSignals: Parameters<typeof mockInterviewApi.completeLiveInterview>[4];
  }>();
  const [resumes, setResumes] = useState<StoredResumeRecord[]>([]);
  const [sessions, setSessions] = useState<StoredInterviewSession[]>([]);
  const [suggestions, setSuggestions] = useState(DEFAULT_SETTINGS);
  const [overrides, setOverrides] = useState<Partial<InterviewSetupSettings>>({});
  const { role, level, interviewType, format, companySimulation, voice } = { ...suggestions, ...overrides };
  const changeSetting = <K extends keyof InterviewSetupSettings>(key: K, value: InterviewSetupSettings[K]) =>
    setOverrides(previous => ({ ...previous, [key]: value }));
  const live = useLiveInterview(format === 'panel' || format === 'group_discussion' ? undefined : voice);
  const camera = useInterviewCamera(live.phase === 'ready');
  const [personaId, setPersonaId] = useState<InterviewerPersonaId>('standard');
  const [practiceSignalsEnabled, setPracticeSignalsEnabled] = useState(false);
  const [activeSetup, setActiveSetup] = useState<StoredInterviewSession>();
  const [resumeChoice, setResumeChoice] = useState<string | null>();
  const [matchedResumeId, setMatchedResumeId] = useState<string>();
  const [jobDescription, setJobDescription] = useState('');
  const [github, setGithub] = useState('');
  const [professional, setProfessional] = useState('');
  const [linkedinText, setLinkedinText] = useState('');
  const [inspection, setInspection] = useState<{ key: string; result?: ProfileInspection }>();
  const [suggestionStatus, setSuggestionStatus] = useState<'pending' | 'ready' | 'unavailable'>();
  const [resetVersion, setResetVersion] = useState(0);
  const linkedResumeId = searchParams.get('resumeId');
  const preferredResumeId = resumeChoice === null ? undefined : resumeChoice ??
    resumes.find(item => item.id === linkedResumeId)?.id;
  const attachedResume = resumes.find(item => item.id === (preferredResumeId ?? matchedResumeId));
  const resumeId = resumeChoice === null ? undefined : attachedResume?.id;
  const links = useMemo(() => classifyInterviewLinks(github, professional), [github, professional]);
  const { invalidGithub, invalidProfessional, githubUrl, githubRepoUrl, projectUrl, linkedinUrl } = links;
  const profileKey = JSON.stringify([github, professional]);
  const hasLinks = Boolean(githubUrl || githubRepoUrl || projectUrl || linkedinUrl) && !invalidGithub && !invalidProfessional;
  const currentInspection = inspection?.key === profileKey ? inspection : undefined;
  const profile = hasLinks ? currentInspection?.result : undefined;
  const linkedinPreview = profile?.linkedin;
  const roleHint = overrides.role ?? '';
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [reportFailed, setReportFailed] = useState(false);
  const [error, setError] = useState('');
  const [activeSessionId, setActiveSessionId] = useState('');
  const [activeLiveContextId, setActiveLiveContextId] = useState('');

  useEffect(() => () => reportRequest.current?.abort(), []);

  useEffect(() => {
    let active = true;
    Promise.all([mockInterviewApi.listResumes(), mockInterviewApi.listSessions()])
      .then(([resumesData, sessionsData]) => {
        if (!active) return;
        setResumes(previous => [...previous, ...resumesData.resumes.filter(item => !previous.some(existing => existing.id === item.id))]);
        setMatchedResumeId(resumesData.resumes[0]?.id);
        setSessions(sessionsData.sessions);
      })
      .catch((caught) => { if (active) setError(caught instanceof Error ? caught.message : 'Failed to load mock interviews.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [searchParams]);

  const uploadResume = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const { resume } = await mockInterviewApi.uploadResume(file);
      setResumes((previous) => [resume, ...previous.filter((item) => item.id !== resume.id)]);
      setResumeChoice(resume.id);
      setOverrides({});
      setSuggestionStatus('pending');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not upload resume.');
    } finally {
      setUploading(false);
    }
  };

  useEffect(() => {
    if (!hasLinks) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void mockInterviewApi.inspectProfiles({ githubUrl, githubRepoUrl, projectUrl, linkedinUrl })
        .then(result => { if (active) setInspection({ key: profileKey, result }); })
        .catch(() => { if (active) setInspection({ key: profileKey }); });
    }, 450);
    return () => { active = false; window.clearTimeout(timer); };
  }, [hasLinks, profileKey, githubUrl, githubRepoUrl, projectUrl, linkedinUrl]);

  useEffect(() => {
    if (uploading || (!preferredResumeId && (loading || (hasLinks && !currentInspection)))) return;
    if ((!resumes.length || resumeChoice === null) && !profile && !jobDescription.trim() && !linkedinText.trim()) {
      setSuggestions(DEFAULT_SETTINGS);
      setSuggestionStatus(undefined);
      return;
    }
    const controller = new AbortController();
    setSuggestionStatus('pending');
    const timer = window.setTimeout(() => {
      const context = [
        jobDescription, linkedinText, profile?.linkedin?.summary, profile?.github?.bio,
        profile?.github?.repos.map(repo => [repo.name, repo.language, ...repo.topics].join(' ')).join(' '),
        profile?.repository?.fullName, profile?.repository?.description, profile?.repository?.language,
        profile?.project?.title, profile?.project?.description,
      ].filter(Boolean).join(' ').slice(0, 12000);
      void mockInterviewApi.recommendLiveInterview({
        resumeId: preferredResumeId, withoutResume: resumeChoice === null, roleHint, context,
      }, controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setMatchedResumeId(result.resumeId ?? undefined);
        setSuggestions(result.settings);
        setSuggestionStatus('ready');
      }).catch(() => { if (!controller.signal.aborted) setSuggestionStatus('unavailable'); });
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [loading, uploading, resumes.length, preferredResumeId, resumeChoice, roleHint, jobDescription,
    linkedinText, profile, hasLinks, currentInspection, resetVersion]);

  const handleStart = async (event: React.FormEvent) => {
    event.preventDefault();
    if (starting || uploading || loading || invalidGithub || invalidProfessional || (hasLinks && !currentInspection) || suggestionStatus === 'pending') return;
    live.primeAudio?.();
    setError('');
    setStarting(true);
    try {
      const { session, liveContextId } = await mockInterviewApi.prepareLiveInterview({
        resumeId: resumeId || undefined,
        role,
        level,
        interviewType: format === 'hr' ? 'hr' : interviewType,
        personaId: format === 'panel' || format === 'group_discussion' ? 'standard' : personaId,
        practiceSignalsEnabled,
        format,
        companySimulation,
        jobDescription: jobDescription || undefined,
        githubUrl: githubUrl || undefined,
        githubRepoUrl: githubRepoUrl || undefined,
        projectUrl: projectUrl || undefined,
        projectContextId: profile?.projectContextId,
        linkedinUrl: linkedinUrl || undefined,
        linkedinText: linkedinPreview?.status === 'blocked' ? linkedinText || undefined : undefined,
        linkedinSummary: linkedinPreview?.status === 'ok' ? linkedinPreview : undefined,
      });
      setActiveSessionId(session.id);
      setActiveLiveContextId(liveContextId);
      setActiveSetup(session);
      if (session.practiceSignalsEnabled) await live.start(session.id, liveContextId, undefined, false, true);
      else await live.start(session.id, liveContextId);
    } catch (caught) {
      live.stop();
      setError(caught instanceof Error ? caught.message : 'Could not start live interview.');
    } finally {
      setStarting(false);
    }
  };

  const retryLiveInterview = () => {
    if (!activeSessionId || !activeLiveContextId) return;
    live.primeAudio?.();
    if (activeSetup?.practiceSignalsEnabled) {
      void live.start(activeSessionId, activeLiveContextId, undefined, true, true);
    } else {
      void live.start(activeSessionId, activeLiveContextId, undefined, true);
    }
  };

  const finishInterview = async () => {
    if (!activeSessionId || reportRequest.current) return;
    const request = new AbortController();
    reportRequest.current = request;
    setFinishing(true);
    setReportFailed(false);
    setError('');
    try {
      if (reportDraft.current?.sessionId !== activeSessionId) {
        const snapshots = camera.takeForReport();
        const captions = await live.finish();
        if (request.signal.aborted) return;
        reportDraft.current = {
          sessionId: activeSessionId,
          snapshots,
          practiceSignals: activeSetup?.practiceSignalsEnabled ? computeInterviewPracticeSignals(captions) : [],
          transcript: captions.filter(caption => caption.text.trim()).map(caption => ({
            role: caption.role === 'assistant' ? 'interviewer' : 'candidate',
            content: caption.text.trim(),
            timestamp: caption.timestamp,
          })),
        };
      }
      const { transcript, snapshots, practiceSignals } = reportDraft.current;
      await mockInterviewApi.completeLiveInterview(activeSessionId, transcript, snapshots, request.signal, practiceSignals);
      reportDraft.current = undefined;
      navigate(`/mock-interview/report/${activeSessionId}`);
    } catch (caught) {
      if (!request.signal.aborted) {
        setReportFailed(true);
        setError(caught instanceof Error ? caught.message : 'Could not generate the interview report.');
      }
    } finally {
      reportRequest.current = undefined;
      if (!request.signal.aborted) setFinishing(false);
    }
  };

  const cancelInterview = () => {
    reportDraft.current = undefined;
    setReportFailed(false);
    camera.stop();
    live.stop();
    setActiveSessionId('');
    setActiveLiveContextId('');
    setActiveSetup(undefined);
  };

  const deleteSession = async (id: string) => {
    try {
      await mockInterviewApi.deleteSession(id);
      setSessions((previous) => previous.filter((session) => session.id !== id));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not delete session.');
    }
  };

  const liveActive = live.phase !== 'idle' || finishing || Boolean(activeSessionId);
  const activeFormat = activeSetup ? getInterviewFormat(activeSetup) : format;
  const activeSimulation = activeSetup?.companySimulation ?? companySimulation;
  const activeSimulationDetails = COMPANY_INTERVIEW_SIMULATIONS[activeSimulation];
  const speakers = activeSetup?.speakers ?? [];
  const hostLabel = activeFormat === 'group_discussion' ? 'AI group' : activeFormat === 'panel' ? 'AI panel' : 'Interviewer';
  const liveStatus = finishing ? 'Preparing your report…'
    : live.phase === 'connecting' ? 'Connecting…'
    : live.phase === 'idle' ? 'Voice session ended'
    : live.interviewerSpeaking ? `${hostLabel} speaking`
    : live.candidateSpeaking ? 'Listening to your answer'
    : live.thinking ? `${hostLabel} thinking…`
    : live.muted ? 'Microphone muted' : 'Your turn';

  return (
    <div className={liveActive ? "page-content mx-auto w-full max-w-[1440px] space-y-4 px-4 pb-8 pt-4 sm:px-6 lg:px-8" : "w-full space-y-4"}>
      <HubHeader
        title="Live Interview"
        description="Practice voice-led interviews with live coaching and a private report."
        actions={(
          <button type="button" onClick={() => navigate('/mock-interview/debrief')} className="inline-flex items-center gap-2 rounded-xl border border-[var(--ca-border)] px-3.5 py-2 text-sm font-medium text-primary hover:border-[var(--ca-border-strong)]">
            <ClipboardList size={16} /> Post-interview debrief
          </button>
        )}
      />

      {(error || live.error) && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-400">
          <AlertCircle size={18} /> <span>{error || live.error}</span>
        </div>
      )}

      {liveActive ? (
        <div className="rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-semibold text-primary">{activeSimulationDetails.label} <span className="font-normal text-muted">· {INTERVIEW_FORMATS[activeFormat].label}</span></div>
              <div className="text-xs text-muted">{activeSimulationDetails.description}</div>
              <div role="status" className="text-xs text-muted">{liveStatus}</div>
              {activeFormat !== 'panel' && activeFormat !== 'group_discussion' && (
                <div className="text-xs text-muted">Interviewer style: {getInterviewerPersonaLabel(activeSetup?.personaId)}</div>
              )}
            </div>
            {live.billing && <div className="text-xs text-muted">{live.billing.creditsRemaining} credits remaining</div>}
            {live.expiresAt && <div className="text-xs text-muted">{Math.max(0, Math.ceil((live.expiresAt - Date.now()) / 60000))} min remaining</div>}
          </div>

          {speakers.length > 0 && (
            <ul aria-label="AI participants" className="flex flex-wrap gap-2">
              {speakers.map((speaker) => (
                <li key={speaker.name} className="rounded-lg border border-[var(--ca-border)] px-3 py-2 text-xs text-secondary">
                  <span className="font-semibold text-primary">{speaker.name}</span> · {speaker.role}
                </li>
              ))}
            </ul>
          )}
          <div className="max-h-[420px] overflow-y-auto space-y-3 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-4">
            {live.captions.length === 0 ? (
              <p className="text-xs text-muted">The interviewer will greet you and begin shortly.</p>
            ) : live.captions.map((caption) => (
              <div key={caption.id} className={caption.role === 'assistant' ? 'mr-12' : 'ml-12'}>
                <div className="mb-1 text-[11px] font-medium text-muted">
                  {caption.role === 'assistant' ? hostLabel : 'You'}{caption.interrupted ? ' · Interrupted' : ''}
                </div>
                <div className="rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] px-3 py-2 text-sm text-primary">
                  {caption.role === 'assistant' && speakers.length
                    ? <SpeakerContributions text={caption.text} speakers={speakers} />
                    : caption.text}
                </div>
              </div>
            ))}
          </div>

          {live.phase === 'ready' && !finishing && (
            <section aria-labelledby="interview-camera-heading" className="flex flex-wrap items-start gap-4 rounded-xl border border-[var(--ca-border)] p-4">
              {camera.enabled && (
                <video
                  ref={camera.previewRef}
                  aria-label="Your camera preview"
                  autoPlay
                  muted
                  playsInline
                  className="aspect-video w-full max-w-56 rounded-lg bg-black object-contain [transform:scaleX(-1)]"
                />
              )}
              <div className="min-w-0 flex-1 space-y-2">
                <h2 id="interview-camera-heading" className="text-sm font-semibold text-primary">Camera feedback</h2>
                <p className="max-w-xl text-xs leading-relaxed text-secondary">
                  Get optional tips on camera gaze and posture. Up to six snapshots are sent to the AI when you finish.
                  Turn off the camera to discard the snapshots. Your report saves the tips only.
                </p>
                {camera.error && <p role="status" className="text-xs text-rose-400">{camera.error}</p>}
                <button
                  type="button"
                  onClick={() => camera.enabled || camera.pending ? camera.stop() : void camera.start()}
                  className="inline-flex items-center gap-2 rounded-lg border border-[var(--ca-border)] px-3 py-2 text-xs font-medium text-primary"
                >
                  {camera.enabled || camera.pending ? <VideoOff size={15} /> : <Video size={15} />}
                  {camera.pending ? 'Cancel camera request' : camera.enabled ? 'Turn off camera' : 'Turn on camera'}
                </button>
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={live.toggleMute} disabled={live.phase !== 'ready' || finishing} className="inline-flex items-center gap-2 rounded-xl border border-[var(--ca-border)] px-4 py-2.5 text-sm text-primary disabled:opacity-50">
              {live.muted ? <MicOff size={16} /> : <Mic size={16} />} {live.muted ? 'Unmute' : 'Mute'}
            </button>
            <div className="h-2 w-32 overflow-hidden rounded-full bg-[var(--ca-surface-muted)]"><div className="h-full bg-emerald-400 transition-all" style={{ width: `${Math.min(100, live.micLevel * 300)}%` }} /></div>
            {(live.phase === 'idle' || live.error) && !finishing && !reportFailed && activeLiveContextId && (
              <button type="button" onClick={retryLiveInterview} className="rounded-xl border border-[var(--ca-border)] px-4 py-2.5 text-sm text-primary">
                Retry interviewer
              </button>
            )}
            <button type="button" disabled={finishing || live.phase === 'connecting' || (!reportFailed && !live.captions.length)} onClick={() => void finishInterview()} className="ml-auto rounded-xl px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50" style={{ backgroundColor: 'var(--ca-accent-solid)' }}>
              {finishing ? <Loader2 className="animate-spin" size={16} /> : reportFailed ? 'Retry report' : 'Finish & Generate Report'}
            </button>
            <button type="button" disabled={finishing} onClick={cancelInterview} className="rounded-xl border border-[var(--ca-border)] px-4 py-2.5 text-sm text-secondary disabled:opacity-50">Cancel</button>
          </div>
        </div>
      ) : (
        <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,4fr)_minmax(14rem,1fr)]">
          <form onSubmit={handleStart} className="min-w-0 space-y-4 rounded-2xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-4 sm:p-5">
            <section aria-labelledby="interview-resume-heading">
              <h2 id="interview-resume-heading" className="mb-2 text-sm font-semibold text-primary">Resume</h2>
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-[var(--ca-border-strong)] px-3 py-2">
                <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt" className="hidden" onChange={event => {
                  void uploadResume(event.target.files?.[0]);
                  event.target.value = '';
                }} />
                <div className="min-w-0 flex-1 text-sm text-secondary">
                  {attachedResume && resumeId ? <span className="block truncate" title={attachedResume.fileName}>{attachedResume.fileName}</span> : 'PDF, DOCX, or TXT'}
                </div>
                <button type="button" disabled={uploading || starting} onClick={() => fileInputRef.current?.click()} className="btn-secondary inline-flex items-center gap-2 text-xs">
                  {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {uploading ? 'Parsing resume…' : resumeId ? 'Replace resume' : 'Attach resume'}
                </button>
                {resumeId && <button type="button" disabled={uploading || starting} aria-label="Remove resume" onClick={() => setResumeChoice(null)} className="btn-ghost p-2"><X size={16} /></button>}
              </div>
            </section>

            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-semibold text-primary">Professional profiles <span className="font-normal text-muted">(optional)</span></legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="min-w-0 text-xs font-medium text-secondary">
                  <span className="inline-flex items-center gap-1.5"><Github size={14} /> GitHub</span>
                  <input value={github} maxLength={460} aria-invalid={invalidGithub} inputMode="url" placeholder="GitHub profile or repository" className={SETUP_FIELD} onChange={event => { setInspection(undefined); setGithub(event.target.value); }} />
                  {invalidGithub && <span className="mt-1 block text-rose-500">Enter a GitHub profile or repository URL.</span>}
                </label>
                <label className="min-w-0 text-xs font-medium text-secondary">
                  <span className="inline-flex items-center gap-1.5"><Globe size={14} /> LinkedIn / Portfolio</span>
                  <input value={professional} maxLength={460} aria-invalid={invalidProfessional} inputMode="url" placeholder="LinkedIn profile or portfolio URL" className={SETUP_FIELD} onChange={event => { setInspection(undefined); setLinkedinText(''); setProfessional(event.target.value); }} />
                  {invalidProfessional && <span className="mt-1 block text-rose-500">Enter a LinkedIn profile or public portfolio URL.</span>}
                </label>
              </div>
              {hasLinks && <p role="status" className="mt-2 text-xs text-muted">{!currentInspection ? 'Reading profile links…'
                : !profile ? 'Profile details unavailable. You can still start.'
                : linkedinPreview?.status === 'blocked' ? 'LinkedIn details unavailable. You can paste profile text below.'
                : profile.github?.status === 'ok' || profile.repository || (profile.project && !profile.project.warning) || linkedinPreview?.status === 'ok'
                  ? 'Profile context available.' : 'Profile details unavailable. You can still start.'}</p>}
              {linkedinPreview?.status === 'blocked' && <label className="mt-2 block text-xs font-medium text-secondary">LinkedIn profile text (optional)
                <textarea value={linkedinText} maxLength={12000} rows={2} className={SETUP_FIELD} onChange={event => setLinkedinText(event.target.value)} />
              </label>}
            </fieldset>

            <section aria-labelledby="interview-settings-heading" className="space-y-3 border-t border-[var(--ca-border)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 id="interview-settings-heading" className="text-sm font-semibold text-primary">Interview settings</h2>
                  {suggestionStatus === 'ready' && Object.keys(overrides).length < 6 && <span className="rounded bg-[var(--ca-surface-muted)] px-1.5 py-0.5 text-xs text-muted">Suggested</span>}
                  {suggestionStatus === 'pending' && <span role="status" className="text-xs text-muted">Updating suggestions…</span>}
                  {suggestionStatus === 'unavailable' && <span role="status" className="text-xs text-muted">Suggestions unavailable</span>}
                </div>
                <button type="button" className="btn-ghost text-xs" onClick={() => { setOverrides({}); setResetVersion(value => value + 1); }}>Reset suggestions</button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                <label className="text-xs font-medium text-secondary">Target Role
                  <input required minLength={2} maxLength={100} value={role} className={SETUP_FIELD} onChange={event => changeSetting('role', event.target.value)} />
                </label>
                <label className="text-xs font-medium text-secondary">Experience Level
                  <select value={level} className={SETUP_FIELD} onChange={event => changeSetting('level', event.target.value as InterviewSetupSettings['level'])}>
                    <option value="intern">Intern</option><option value="junior">Junior</option><option value="mid">Mid-Level</option><option value="senior">Senior</option><option value="staff">Staff / Principal</option>
                  </select>
                </label>
                {format !== 'hr' && <label className="text-xs font-medium text-secondary">Interview Focus
                  <select value={interviewType} className={SETUP_FIELD} onChange={event => changeSetting('interviewType', event.target.value as InterviewSetupSettings['interviewType'])}>
                    <option value="mixed">Mixed</option><option value="technical">Technical Deep Dive</option><option value="system_design">System Design</option><option value="behavioral">Behavioral</option>
                  </select>
                </label>}
              </div>
              <SetupChoices label="Company-style simulation" name="companySimulation" value={companySimulation} options={COMPANY_INTERVIEW_SIMULATIONS} summaries={SIMULATION_SUMMARIES} icons={SIMULATION_ICONS} onChange={value => changeSetting('companySimulation', value)} />
              <SetupChoices label="Interview format" name="interviewFormat" value={format} options={INTERVIEW_FORMATS} summaries={FORMAT_SUMMARIES} icons={FORMAT_ICONS} onChange={value => changeSetting('format', value)} />
              {format !== 'panel' && format !== 'group_discussion' && <InterviewerPersonaSelector value={personaId} onChange={setPersonaId} compact />}
            </section>

            <fieldset className="min-w-0 space-y-2">
              <legend className="mb-2 text-sm font-semibold text-primary">Additional settings</legend>
              <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <label className="text-xs font-medium text-secondary">Job description (optional)
                  <textarea value={jobDescription} maxLength={8000} onChange={event => setJobDescription(event.target.value)} rows={2} className={SETUP_FIELD} />
                </label>
                {format !== 'panel' && format !== 'group_discussion' && <label className="text-xs font-medium text-secondary">Interviewer voice
                  <select value={voice} onChange={event => changeSetting('voice', event.target.value)} className={SETUP_FIELD}>
                    <option value="Charon">Charon</option><option value="Aoede">Aoede</option><option value="Puck">Puck</option>
                  </select>
                </label>}
              </div>
              <label className="flex items-start gap-2 text-xs text-secondary">
                <input type="checkbox" checked={practiceSignalsEnabled} onChange={event => setPracticeSignalsEnabled(event.target.checked)} className="mt-0.5 accent-[var(--ca-accent-solid)]" />
                <span><span className="font-medium text-primary">Include speech-timing practice signals</span>{' '}
                  <span className="text-muted">Adds timing and pace to your private report. No raw audio is saved.</span>
                </span>
              </label>
            </fieldset>

            <div className="sticky bottom-0 z-10 flex justify-end border-t border-[var(--ca-border)] bg-[var(--ca-surface)] py-2">
              <button type="submit" disabled={starting || uploading || loading || invalidGithub || invalidProfessional || (hasLinks && !currentInspection) || suggestionStatus === 'pending'} className="btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-60">
                {starting ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />} Start Live Mock Interview
              </button>
            </div>
          </form>

          <div className="min-w-0 self-start rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-3 lg:sticky lg:top-20">
            <div className="flex items-center gap-2"><History size={18} /><h2 className="text-base font-semibold text-primary">Past Sessions & Reports</h2></div>
            <div className="mt-3 max-h-56 space-y-2 overflow-y-auto pr-1">
            {loading ? <p className="text-xs text-muted">Loading sessions...</p> : sessions.length === 0 ? <p className="text-xs text-muted">No live mock interviews yet.</p> : sessions.map((session) => (
              <div key={session.id} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface-muted)] p-2.5">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-primary">{session.role}</div>
                  <div className="mt-1 truncate text-[10px] text-muted">
                    <Clock size={12} className="mr-1 inline-block" />{new Date(session.startedAt).toLocaleDateString()}
                    {getCompanySimulationLabel(session.companySimulation) && <> · {getCompanySimulationLabel(session.companySimulation)}</>}
                    {' · '}{INTERVIEW_FORMATS[getInterviewFormat(session)].label}
                    {session.personaId && session.personaId !== 'standard' && <> · {getInterviewerPersonaLabel(session.personaId)}</>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {session.reportSummary
                    ? <button type="button" onClick={() => navigate(`/mock-interview/report/${session.id}`)} className="rounded-lg border border-[var(--ca-border)] px-2 py-1 text-[10px] text-primary">View</button>
                    : <span className="text-xs text-amber-400">In progress</span>}
                  <button type="button" aria-label="Delete session" onClick={() => void deleteSession(session.id)} className="p-1 text-muted"><Trash2 size={13} /></button>
                </div>
              </div>
            ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SetupChoices<K extends string>({ label, name, value, options, summaries, icons, onChange }: {
  label: string;
  name: string;
  value: K;
  options: Record<K, { label: string }>;
  summaries: Record<K, string>;
  icons: Record<K, LucideIcon>;
  onChange: (value: K) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-xs font-semibold text-primary">{label}</legend>
      <div className="grid gap-2 min-[420px]:grid-cols-2 xl:grid-cols-5">
        {(Object.keys(options) as K[]).map(key => {
          const Icon: LucideIcon = icons[key];
          const selected = value === key;
          return (
            <label key={key} className={`relative flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border p-2 focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 ${selected ? 'border-[var(--ca-accent-solid)] bg-[var(--ca-surface-muted)]' : 'border-[var(--ca-border)] hover:bg-[var(--ca-surface-muted)]'}`}>
              <input type="radio" name={name} checked={selected} aria-label={options[key].label} onChange={() => onChange(key)} className="sr-only" />
              <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-md bg-[var(--ca-surface-muted)] text-primary"><Icon size={16} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-primary">{options[key].label}</span>
                <span className="block text-xs text-muted">{summaries[key]}</span>
              </span>
              {selected && <Check size={13} className="shrink-0 text-primary" aria-hidden="true" />}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
