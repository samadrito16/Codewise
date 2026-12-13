import { useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Code2,
  Flame,
  Plus,
  TrendingUp,
  UserRound,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useProblems } from '../hooks/useDataServices';
import {
  buildActivityHeatmap,
  buildDifficultyStats,
  buildSolvingTimeStats,
  buildSubmissionAnalytics,
  formatSolveTime,
  OUTCOME_META,
  type HeatmapDay,
} from '../lib/analytics';
import {
  countDailyCompletions,
  formatActivityTime,
  formatDuration,
  getBestStreak,
  getCurrentStreak,
} from '../lib/progress';
import type { ActivityEvent, Difficulty, SubmissionOutcome } from '../types';
import { AdaptiveSkillBrainCard } from '../components/ai/AdaptiveSkillBrainCard';

const difficultyChartColors: Record<Difficulty, string> = {
  Easy: 'var(--ca-chart-1, #10b981)',
  Medium: 'var(--ca-chart-3, #f59e0b)',
  Hard: 'var(--ca-chart-5, #f43f5e)',
};

export default function Progress() {
  const { user, status: authStatus } = useAuth();
  const {
    solvedIds,
    verifiedSolvedIds,
    unverifiedSolvedIds,
    activityLog,
    submissions,
    recordSubmission,
    dailyChallengeByDate,
    dailyCompletions,
  } = useApp();
  const { data: problems } = useProblems();

  const [hoveredDay, setHoveredDay] = useState<HeatmapDay | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [logProblemId, setLogProblemId] = useState(() => problems[0]?.id ?? '');
  const [logOutcome, setLogOutcome] = useState<SubmissionOutcome>('wrong_answer');
  const [logMinutes, setLogMinutes] = useState('');

  const currentStreak = useMemo(() => getCurrentStreak(activityLog), [activityLog]);
  const bestStreak = useMemo(() => getBestStreak(activityLog), [activityLog]);
  const practiceSeconds = useMemo(
    () => activityLog.reduce((total, event) => total + (event.durationSeconds ?? 0), 0),
    [activityLog],
  );
  const completedDailyCount = useMemo(
    () => countDailyCompletions(dailyCompletions, dailyChallengeByDate),
    [dailyCompletions, dailyChallengeByDate],
  );

  const heatmap = useMemo(
    () => buildActivityHeatmap(activityLog, submissions, 52),
    [activityLog, submissions],
  );
  const difficultyStats = useMemo(
    () => buildDifficultyStats(problems, solvedIds, activityLog, submissions),
    [problems, solvedIds, activityLog, submissions],
  );
  const submissionAnalytics = useMemo(
    () => buildSubmissionAnalytics(submissions),
    [submissions],
  );
  const solvingTimeStats = useMemo(
    () => buildSolvingTimeStats(activityLog, submissions),
    [activityLog, submissions],
  );
  const isAuthenticated = authStatus === 'authenticated' && Boolean(user);
  const manualAttemptsCount = useMemo(
    () => submissions.filter((sub) => sub.source === 'local').length,
    [submissions],
  );
  const verifiedAttemptsCount = submissions.length - manualAttemptsCount;

  function handleLogSubmit(event: FormEvent) {
    event.preventDefault();
    const targetId = logProblemId || problems[0]?.id;
    if (!targetId) return;
    const parsedMinutes = Number(logMinutes);
    const durationSeconds = Number.isFinite(parsedMinutes) && parsedMinutes > 0
      ? Math.round(parsedMinutes * 60)
      : undefined;
    recordSubmission(targetId, logOutcome, durationSeconds, 'javascript', { source: 'local' });
    setLogMinutes('');
    setLogOpen(false);
  }

  return <div className="space-y-6">
    <section className="page-heading-row">
      <div>
        <h2 className="page-title mt-0">Your Progress</h2>
        <p className="page-subtitle">
          {isAuthenticated
            ? 'Track server-verified solves alongside your coding contributions, attempt log, and adaptive readiness.'
            : 'Track your practice, contribution consistency, and sign in to sync server-verified solves.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link to="/profile" className="btn-secondary shrink-0"><UserRound size={15}/> View profile</Link>
      </div>
    </section>

    {/* 1. Activity Heatmap (1 Full Year - GitHub Style) */}
    <section className="panel-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarDays size={16} strokeWidth={1.5} className="text-muted shrink-0" />
            <h3 className="section-title">
              {heatmap.totalActivities} contribution{heatmap.totalActivities === 1 ? '' : 's'} in the last year
            </h3>
          </div>
          <p className="mt-1 text-xs text-muted">Daily coding activity and practice consistency over the past 52 weeks</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded-lg px-3 py-1 font-medium text-primary" style={{ background: 'var(--ca-surface-muted)' }}>
            <strong className="font-semibold tabular-nums">{heatmap.activeDays}</strong> active {heatmap.activeDays === 1 ? 'day' : 'days'}
          </span>
          <span className="rounded-lg px-3 py-1 font-medium text-primary" style={{ background: 'var(--ca-surface-muted)' }}>
            <strong className="font-semibold tabular-nums">{heatmap.totalActivities}</strong> {heatmap.totalActivities === 1 ? 'session' : 'sessions'}
          </span>
          <span className="rounded-lg px-3 py-1 font-medium text-primary" style={{ background: 'var(--ca-surface-muted)' }}>
            <strong className="font-semibold tabular-nums">{heatmap.totalSolved}</strong> solved
          </span>
        </div>
      </div>

      <div className="mt-5 overflow-x-auto pb-1">
        <div className="inline-block min-w-max">
          {/* Month headers across 52 weeks */}
          <div className="mb-1.5 flex items-center pl-8 text-xs font-medium text-muted">
            {heatmap.weeks.map((_, weekIdx) => {
              const label = heatmap.monthLabels.find((item) => item.weekIndex === weekIdx)?.label;
              return (
                <div key={weekIdx} className="mr-1.5 w-[14px] shrink-0 overflow-visible whitespace-nowrap">
                  {label ?? ''}
                </div>
              );
            })}
          </div>
          <div className="flex items-start gap-2">
            {/* Weekday labels matching GitHub style (Mon, Wed, Fri) */}
            <div className="grid w-7 grid-rows-7 gap-1.5 pt-0.5 text-xs font-medium text-muted">
              <span className="leading-[14px]">Mon</span>
              <span className="leading-[14px]"/>
              <span className="leading-[14px]">Wed</span>
              <span className="leading-[14px]"/>
              <span className="leading-[14px]">Fri</span>
              <span className="leading-[14px]"/>
              <span className="leading-[14px]"/>
            </div>
            {/* 52-week Heatmap columns */}
            <div className="flex gap-1.5" role="grid" aria-label="1-year coding activity heatmap">
              {heatmap.weeks.map((week, weekIdx) => (
                <div key={weekIdx} className="grid grid-rows-7 gap-1.5" role="row">
                  {week.map((day) => (
                    <button
                      key={day.dateKey}
                      type="button"
                      disabled={day.isFuture}
                      onMouseEnter={() => setHoveredDay(day)}
                      onFocus={() => setHoveredDay(day)}
                      onMouseLeave={() => setHoveredDay(null)}
                      className={`heatmap-cell heatmap-cell-${day.level} ${day.isToday ? 'heatmap-cell-today' : ''} ${day.isFuture ? 'heatmap-cell-future' : ''}`}
                      title={day.isFuture ? day.label : `${day.label}: ${day.count} ${day.count === 1 ? 'activity' : 'activities'}`}
                      aria-label={`${day.label}: ${day.count} activities`}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3 text-xs" style={{ borderColor: 'var(--ca-border)' }}>
        <div className="flex items-center gap-3">
          <p className="text-muted">
            {hoveredDay ? (
              <>
                <strong className="font-medium text-primary">{hoveredDay.label}</strong>
                {' · '}
                {hoveredDay.count === 0
                  ? 'No practice recorded'
                  : `${hoveredDay.count} ${hoveredDay.count === 1 ? 'activity' : 'activities'}${hoveredDay.solvedCount ? ` (${hoveredDay.solvedCount} solved)` : ''}${hoveredDay.durationSeconds ? ` · ${formatDuration(hoveredDay.durationSeconds)} est. practice` : ''}`}
              </>
            ) : (
              'Learn how we count contributions: accepted problem submissions and active workspace practice sessions.'
            )}
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((lvl) => (
            <span key={lvl} className={`inline-block h-3 w-3 rounded-[3px] heatmap-cell-${lvl}`}/>
          ))}
          <span>More</span>
        </div>
      </div>
    </section>

    {/* 3. Top KPI Strip */}
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        title={isAuthenticated ? 'Verified solves' : 'Local solves (unverified)'}
        value={String(isAuthenticated ? verifiedSolvedIds.length : difficultyStats.totalSolved)}
        note={isAuthenticated
          ? unverifiedSolvedIds.length > 0
            ? `of ${difficultyStats.totalProblems} · +${unverifiedSolvedIds.length} local unverified`
            : `of ${difficultyStats.totalProblems} · server-verified solves`
          : `of ${difficultyStats.totalProblems} · local browser data (sign in to verify)`}
        detail={isAuthenticated ? 'Server-verified' : 'Local only'}
      />
      <StatCard
        title="Consistency streak"
        value={`${currentStreak} ${currentStreak === 1 ? 'day' : 'days'}`}
        note={`Supporting signal · Best: ${bestStreak} ${bestStreak === 1 ? 'day' : 'days'}`}
        detail={`${completedDailyCount} ${completedDailyCount === 1 ? 'daily' : 'dailies'} done`}
      />
      <StatCard
        title="Est. avg solve time"
        value={solvingTimeStats.overallAvgSeconds !== null ? formatSolveTime(solvingTimeStats.overallAvgSeconds) : '—'}
        note={solvingTimeStats.fastestSeconds !== null
          ? `Fastest: ${formatSolveTime(solvingTimeStats.fastestSeconds)} · ${formatDuration(practiceSeconds)} est. practice`
          : `Estimated practice time: ${formatDuration(practiceSeconds)}`}
        detail={solvingTimeStats.timedCount ? `${solvingTimeStats.timedCount} timed` : 'Active workspace time'}
      />
      <StatCard
        title="Attempt acceptance rate"
        value={submissionAnalytics.acceptanceRate !== null ? `${submissionAnalytics.acceptanceRate}%` : '—'}
        note={submissionAnalytics.total > 0
          ? `${verifiedAttemptsCount} engine run${verifiedAttemptsCount === 1 ? '' : 's'}${manualAttemptsCount > 0 ? ` · ${manualAttemptsCount} self-logged (unverified)` : ''}`
          : 'No code submissions or manual logs yet'}
        detail={submissionAnalytics.wrongAnswer ? `${submissionAnalytics.wrongAnswer} WA` : manualAttemptsCount > 0 ? 'Includes local logs' : 'Runs'}
      />
    </section>

    <AdaptiveSkillBrainCard />

    {/* 4. Difficulty Statistics + Attempt Log */}
    <section className="grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
      {/* Difficulty Statistics */}
      <div className="panel-card p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="section-title">Difficulty statistics</h3>
            <p className="mt-1 text-xs text-muted">Breakdown of locally marked-solved Easy, Medium, and Hard problems</p>
          </div>
          <span className="rounded-lg border px-2.5 py-1 font-mono text-sm font-medium text-primary tabular-nums" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
            {difficultyStats.overallPct}%
          </span>
        </div>

        <div className="mt-6 grid items-center gap-6 sm:grid-cols-[152px_1fr]">
          <DifficultyDonut
            items={difficultyStats.items}
            totalSolved={difficultyStats.totalSolved}
            totalProblems={difficultyStats.totalProblems}
          />
          <div className="space-y-4">
            {difficultyStats.items.map((tier) => {
              const badgeClass = tier.difficulty === 'Easy'
                ? 'difficulty-easy'
                : tier.difficulty === 'Medium'
                  ? 'difficulty-medium'
                  : 'difficulty-hard';
              return (
                <div key={tier.difficulty}>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`difficulty-badge ${badgeClass}`}>{tier.difficulty}</span>
                      <span className="text-xs font-semibold text-primary tabular-nums">{tier.solved}/{tier.total}</span>
                      <span className="text-xs text-muted tabular-nums">({tier.completionPct}%)</span>
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted tabular-nums">
                      <span>{tier.points} pts</span>
                      <span>·</span>
                      <span>{tier.avgSolveSeconds !== null ? formatSolveTime(tier.avgSolveSeconds) : 'No timer'}</span>
                    </div>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full" style={{ background: 'var(--ca-surface-muted)' }}>
                    <div className="h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${tier.completionPct}%`, background: difficultyChartColors[tier.difficulty] }}/>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Submission Analytics */}
      <div className="panel-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="section-title">Attempt log</h3>
            <p className="mt-1 text-xs text-muted">
              Combined execution submissions and self-logged local attempts
              {manualAttemptsCount > 0 ? ` (${manualAttemptsCount} self-logged · unverified)` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLogOpen((prev) => !prev)}
            className="btn-secondary px-3 py-1.5 text-xs"
          >
            {logOpen ? <><X size={13}/> Close</> : <><Plus size={13}/> Log attempt</>}
          </button>
        </div>

        {logOpen && (
          <form onSubmit={handleLogSubmit} className="mt-4 rounded-xl border p-4" style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="text-xs font-medium text-muted">Problem</span>
                <select
                  value={logProblemId}
                  onChange={(e) => setLogProblemId(e.target.value)}
                  className="form-input mt-1 py-2 text-xs"
                >
                  {problems.map((problem) => (
                    <option key={problem.id} value={problem.id}>{problem.title}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-muted">Verdict</span>
                <select
                  value={logOutcome}
                  onChange={(e) => setLogOutcome(e.target.value as SubmissionOutcome)}
                  className="form-input mt-1 py-2 text-xs"
                >
                  <option value="accepted">Accepted</option>
                  <option value="wrong_answer">Wrong Answer</option>
                  <option value="tle">Time Limit</option>
                  <option value="runtime_error">Runtime Error</option>
                </select>
              </label>
              <label className="block">
                <span className="text-xs font-medium text-muted">Minutes (opt.)</span>
                <input
                  type="number"
                  min="1"
                  max="240"
                  placeholder="e.g. 15"
                  value={logMinutes}
                  onChange={(e) => setLogMinutes(e.target.value)}
                  className="form-input mt-1 py-2 text-xs"
                />
              </label>
            </div>
            <div className="mt-3 flex justify-end">
              <button type="submit" className="btn-primary py-1.5 text-xs">Save attempt</button>
            </div>
          </form>
        )}

        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <VerdictTile label="Accepted" count={submissionAnalytics.accepted} total={submissionAnalytics.total} tone="emerald"/>
          <VerdictTile label="Wrong Ans" count={submissionAnalytics.wrongAnswer} total={submissionAnalytics.total} tone="rose"/>
          <VerdictTile label="Time Limit" count={submissionAnalytics.tle} total={submissionAnalytics.total} tone="amber"/>
          <VerdictTile label="Runtime Err" count={submissionAnalytics.runtimeError} total={submissionAnalytics.total} tone="neutral"/>
        </div>

        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between text-xs">
            <span className="font-medium text-primary">7-day verdict trend</span>
            <div className="flex items-center gap-3 text-xs text-muted">
              <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-emerald-500"/> Accepted</span>
              <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-rose-500"/> Wrong</span>
              <span className="flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-amber-500"/> TLE/RE</span>
            </div>
          </div>
          {submissionAnalytics.total > 0 ? (
            <SubmissionTrendChart trend={submissionAnalytics.trend}/>
          ) : (
            <div className="rounded-xl px-4 py-6 text-center" style={{ background: 'var(--ca-surface-muted)' }}>
              <p className="text-xs font-medium text-primary">No submission attempts recorded yet</p>
              <p className="mt-1 text-xs text-muted">
                Mark a problem solved in the workspace or use <strong className="font-medium">Log attempt</strong> above to track acceptance and wrong-answer trends.
              </p>
            </div>
          )}
        </div>
      </div>
    </section>

    {/* 5. Average Solving Time + Recent Activity */}
    <section className="grid gap-5 xl:grid-cols-[0.95fr_1.05fr]">
      {/* Average Solving Time */}
      <div className="panel-card flex flex-col justify-between p-5 sm:p-6">
        <div>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="section-title">Estimated solving time</h3>
              <p className="mt-1 text-xs text-muted">Active workspace time by difficulty tier (pauses when idle)</p>
            </div>
            <Clock3 size={16} strokeWidth={1.5} className="text-muted shrink-0 mt-0.5" />
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl p-4" style={{ background: 'var(--ca-surface-muted)' }}>
              <p className="text-xs font-medium text-muted">Overall average</p>
              <p className="mt-1 font-display text-2xl font-semibold text-primary tabular-nums">
                {solvingTimeStats.overallAvgSeconds !== null ? formatSolveTime(solvingTimeStats.overallAvgSeconds) : '—'}
              </p>
              <p className="mt-0.5 text-xs text-muted">
                {solvingTimeStats.timedCount} timed {solvingTimeStats.timedCount === 1 ? 'solve' : 'solves'}
              </p>
            </div>
            <div className="rounded-xl p-4" style={{ background: 'var(--ca-surface-muted)' }}>
              <p className="text-xs font-medium text-muted">Fastest solve</p>
              <p className="mt-1 font-display text-2xl font-semibold text-emerald-600 tabular-nums dark:text-emerald-400">
                {solvingTimeStats.fastestSeconds !== null ? formatSolveTime(solvingTimeStats.fastestSeconds) : '—'}
              </p>
              <p className="mt-0.5 text-xs text-muted">Personal speed record</p>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            <p className="text-xs font-medium text-primary">By difficulty</p>
            {(() => {
              const maxAvg = Math.max(
                1,
                ...solvingTimeStats.byDifficulty.map((entry) => entry.avgSeconds ?? 0),
              );
              return solvingTimeStats.byDifficulty.map((entry) => {
                const widthPct = entry.avgSeconds !== null ? Math.max(12, Math.round((entry.avgSeconds / maxAvg) * 100)) : 0;
                const barColor = entry.difficulty === 'Easy'
                  ? 'bg-emerald-500'
                  : entry.difficulty === 'Medium'
                    ? 'bg-amber-500'
                    : 'bg-rose-500';
                return (
                  <div key={entry.difficulty}>
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="font-medium text-primary">{entry.difficulty}</span>
                      <span className="font-mono text-xs text-muted tabular-nums">
                        {entry.avgSeconds !== null ? `${formatSolveTime(entry.avgSeconds)} (${entry.count})` : 'No timed solves'}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full" style={{ background: 'var(--ca-surface-muted)' }}>
                      <div className={`h-full rounded-full ${barColor} transition-[width] duration-300`} style={{ width: `${widthPct}%` }}/>
                    </div>
                  </div>
                );
              });
            })()}
          </div>
        </div>
      </div>
      {/* Recent Activity Feed */}
      <div className="panel-card p-5 sm:p-6">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h3 className="section-title">Recent activity</h3>
            <p className="mt-1 text-xs text-muted">Your latest problem-solving sessions and logged submissions</p>
          </div>
          <TrendingUp size={16} strokeWidth={1.5} className="text-muted shrink-0" />
        </div>
        {activityLog.length ? (
          <div className="space-y-4">
            {activityLog.slice(0, 12).map((event) => <ActivityRow key={event.id} event={event}/>)}
          </div>
        ) : (
          <div className="rounded-xl px-4 py-8 text-center" style={{ background: 'var(--ca-surface-muted)' }}>
            <Activity size={22} className="mx-auto text-muted"/>
            <p className="mt-3 text-xs font-medium text-primary">Your activity will show up here</p>
            <p className="mt-1 text-xs text-muted">Solve a problem or spend time in the workspace to start building your history.</p>
            <Link to="/problems" className="mt-4 inline-flex items-center gap-1 text-xs font-medium themed-link">Browse problems <ArrowRight size={13}/></Link>
          </div>
        )}
      </div>
    </section>

  </div>;
}

function StatCard({
  title,
  value,
  note,
  detail,
}: {
  title: string;
  value: string;
  note: string;
  detail: string;
}) {
  return (
    <div className="panel-card dashboard-stat-card p-5 transition-colors duration-200">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted">{title}</p>
        <span className="text-right font-mono text-xs text-muted tabular-nums">{detail}</span>
      </div>
      <p className="mt-3 font-display text-2xl font-medium tracking-tight text-primary tabular-nums">{value}</p>
      <p className="mt-1.5 text-xs text-muted">{note}</p>
    </div>
  );
}

function DifficultyDonut({
  items,
  totalSolved,
  totalProblems,
}: {
  items: { difficulty: Difficulty; solved: number }[];
  totalSolved: number;
  totalProblems: number;
}) {
  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const denom = Math.max(1, totalProblems);
  let offset = 0;
  return (
    <div className="relative mx-auto flex h-36 w-36 items-center justify-center">
      <svg viewBox="0 0 140 140" className="h-full w-full -rotate-90" role="img" aria-label={`${totalSolved} of ${totalProblems} problems solved`}>
        <circle
          cx="70"
          cy="70"
          r={radius}
          fill="none"
          stroke="var(--ca-surface-muted)"
          strokeWidth="12"
        />
        {items.map((item) => {
          const segmentLength = (item.solved / denom) * circumference;
          const dashOffset = -offset;
          offset += segmentLength;
          if (segmentLength <= 0) return null;
          return (
            <circle
              key={item.difficulty}
              cx="70"
              cy="70"
              r={radius}
              fill="none"
              stroke={difficultyChartColors[item.difficulty]}
              strokeWidth="12"
              strokeLinecap="butt"
              strokeDasharray={`${segmentLength} ${circumference}`}
              strokeDashoffset={dashOffset}
            />
          );
        })}
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="font-display text-2xl font-semibold text-primary tabular-nums">{totalSolved}</span>
        <span className="text-xs font-medium text-muted">of {totalProblems} solved</span>
      </div>
    </div>
  );
}

function VerdictTile({
  label,
  count,
  total,
  tone,
}: {
  label: string;
  count: number;
  total: number;
  tone: 'emerald' | 'rose' | 'amber' | 'neutral';
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  const colorMap = {
    emerald: 'text-emerald-600 dark:text-emerald-400',
    rose: 'text-rose-600 dark:text-rose-400',
    amber: 'text-amber-600 dark:text-amber-400',
    neutral: 'text-secondary',
  };
  return (
    <div className="rounded-xl p-3" style={{ background: 'var(--ca-surface-muted)' }}>
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className={`mt-1 font-display text-lg font-semibold tabular-nums ${colorMap[tone]}`}>{count}</p>
      <p className="text-xs text-muted tabular-nums">{pct}%</p>
    </div>
  );
}

function SubmissionTrendChart({
  trend,
}: {
  trend: { dateKey: string; label: string; accepted: number; wrongAnswer: number; other: number; total: number }[];
}) {
  const maxTotal = Math.max(1, ...trend.map((day) => day.total));
  return (
    <div className="grid grid-cols-7 items-end gap-2 sm:gap-3" aria-label="7-day submission outcome trend">
      {trend.map((day) => {
        const heightPct = day.total > 0 ? Math.max(14, Math.round((day.total / maxTotal) * 100)) : 4;
        const acceptedShare = day.total > 0 ? (day.accepted / day.total) * 100 : 0;
        const wrongShare = day.total > 0 ? (day.wrongAnswer / day.total) * 100 : 0;
        const otherShare = day.total > 0 ? (day.other / day.total) * 100 : 0;
        return (
          <div
            key={day.dateKey}
            className="flex flex-col items-center gap-1.5"
            title={`${day.label}: ${day.accepted} ${OUTCOME_META.accepted.label}, ${day.wrongAnswer} ${OUTCOME_META.wrong_answer.label}, ${day.other} other`}
          >
            <span className="text-xs font-medium text-muted tabular-nums">{day.total || ''}</span>
            <div className="flex h-24 w-full max-w-12 items-end rounded-xl p-1" style={{ background: 'var(--ca-surface-muted)' }}>
              <div className="flex w-full flex-col-reverse overflow-hidden rounded-lg" style={{ height: `${heightPct}%` }}>
                {acceptedShare > 0 && <div className="w-full bg-emerald-500" style={{ height: `${acceptedShare}%` }}/>}
                {wrongShare > 0 && <div className="w-full bg-rose-500" style={{ height: `${wrongShare}%` }}/>}
                {otherShare > 0 && <div className="w-full bg-amber-500" style={{ height: `${otherShare}%` }}/>}
                {day.total === 0 && <div className="h-full w-full opacity-30" style={{ background: 'var(--ca-border)' }}/>}
              </div>
            </div>
            <span className="text-xs text-muted">{day.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function ActivityRow({ event }: { event: ActivityEvent }) {
  const solved = event.type === 'solved';
  return (
    <div className="flex items-center gap-3">
      <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${solved ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'border-[var(--ca-border)] bg-[var(--ca-surface-muted)] text-muted'}`}>
        {solved ? <CheckCircle2 size={15} strokeWidth={1.5}/> : <Code2 size={15} strokeWidth={1.5}/>}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-primary">
          {solved ? 'Solved' : 'Practiced'} {event.title}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {event.topic} · {event.difficulty}{event.durationSeconds ? ` · ${formatSolveTime(event.durationSeconds)} est.` : ''}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted tabular-nums">{formatActivityTime(event.timestamp)}</span>
    </div>
  );
}
