import { motion } from 'motion/react';
import type { PracticeSkill, StoredInterviewSession } from '../../lib/mockInterviewApi';

const DAY = 86_400_000;
const AXES = ['correctness', 'depth', 'specificity', 'clarity'] as const;
const DIRECTIONS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

function localDay(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY;
}

function weekStart(day: number) {
  return day - ((day + 3) % 7);
}

export function InterviewSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map(row => <div key={row} aria-hidden="true" className="h-12 rounded-xl bg-[var(--ca-surface-muted)] motion-safe:animate-pulse" />)}
    </div>
  );
}

type Snapshot = { day: number; time: number; skills: Partial<Record<PracticeSkill, number | null>> };

function readHistory(sessions: StoredInterviewSession[]): Snapshot[] {
  return sessions.flatMap(session => {
    if (!session.reportSummary || session.status !== 'completed' || !session.endedAt) return [];
    const date = new Date(session.endedAt);
    if (!Number.isFinite(date.getTime())) return [];
    return [{ day: localDay(date), time: date.getTime(), skills: session.reportSummary.skills ?? {} }];
  }).sort((a, b) => b.time - a.time);
}

function practiceStreak(history: Snapshot[], today: number) {
  const practiceDays = new Set(history.map(item => item.day));
  const freezes = new Set<number>();
  let count = 0;
  let oldestPracticeDay = Number.POSITIVE_INFINITY;
  for (const day of practiceDays) oldestPracticeDay = Math.min(oldestPracticeDay, day);

  for (let day = practiceDays.has(today) ? today : today - 1; day >= oldestPracticeDay; day--) {
    if (practiceDays.has(day)) {
      count++;
    } else {
      const week = weekStart(day);
      if (freezes.has(week) || !practiceDays.has(day - 1)) break;
      freezes.add(week);
    }
  }
  return { count, freezeUsed: freezes.has(weekStart(today)) };
}

function averageStructure(history: Snapshot[], start: number) {
  const rated = history.filter(item => item.day >= start && item.day < start + 7)
    .flatMap(item => typeof item.skills.structure === 'number' ? [item.skills.structure] : []);
  return rated.length ? rated.reduce((total, rating) => total + rating, 0) / rated.length : null;
}

function points(skills: Snapshot['skills']) {
  return AXES.map((axis, index) => {
    const score = skills[axis];
    const [x, y] = DIRECTIONS[index];
    return typeof score === 'number' ? [100 + x * 76 * score / 10, 100 + y * 76 * score / 10] : null;
  });
}

function RadarShape({ snapshot, current, reduceMotion }: { snapshot: Snapshot; current?: boolean; reduceMotion: boolean }) {
  const vertices = points(snapshot.skills);
  const color = current ? 'var(--ca-accent-solid)' : 'var(--ca-text-muted)';
  if (vertices.every(point => point !== null)) {
    return <motion.polygon
      points={vertices.map(point => point!.join(',')).join(' ')}
      stroke={color} fill={color} fillOpacity={current ? 0.14 : 0.06}
      strokeWidth={2} strokeDasharray={current ? undefined : '4 4'} opacity={current ? 1 : 0.45}
      initial={current && !reduceMotion ? { pathLength: 0, fillOpacity: 0 } : false}
      animate={{ pathLength: 1, fillOpacity: current ? 0.14 : 0.06 }} transition={{ duration: 0.65 }}
    />;
  }
  return <g opacity={current ? 1 : 0.45}>{vertices.map((point, index) =>
    point && <circle key={AXES[index]} cx={point[0]} cy={point[1]} r="3" fill={color} />)}</g>;
}

export function InterviewProgress({ sessions, reduceMotion = false }: { sessions: StoredInterviewSession[]; reduceMotion?: boolean }) {
  const history = readHistory(sessions);
  const rated = history.filter(item => AXES.some(axis => typeof item.skills[axis] === 'number'));
  const [latest, previous] = rated;
  const today = localDay(new Date());
  const week = weekStart(today);
  const streak = practiceStreak(history, today);
  const earlier = averageStructure(history, week - 7);
  const current = averageStructure(history, week);
  const recap = earlier === null || current === null ? 'A structure score from each week is needed to compare.'
    : earlier.toFixed(1) === current.toFixed(1) ? `Structure held at ${current.toFixed(1)}/10.`
    : `Structure ${current > earlier ? 'improved' : 'changed'} from ${earlier.toFixed(1)} to ${current.toFixed(1)} out of 10.`;

  return (
    <section className="space-y-4 rounded-xl border border-[var(--ca-border)] bg-[var(--ca-surface)] p-4">
      <div>
        <h2 className="text-sm font-semibold text-primary">Practice streak</h2>
        <p className="mt-1 text-xl font-semibold tabular-nums text-primary">{streak.count} practice {streak.count === 1 ? 'day' : 'days'}</p>
        <p className="text-xs text-muted">{streak.freezeUsed ? 'This week’s freeze covered a missed day.' : 'One missed day per week is covered automatically.'}</p>
      </div>
      <div className="border-t border-[var(--ca-border)] pt-3">
        <h2 className="text-sm font-semibold text-primary">Weekly recap</h2>
        <p className="mt-1 text-sm text-secondary">{recap}</p>
      </div>
      <div className="border-t border-[var(--ca-border)] pt-3">
        <h2 className="text-sm font-semibold text-primary">Skill radar over time</h2>
        {latest ? <>
          <svg aria-hidden="true" viewBox="-35 0 270 200" className="mx-auto h-44 w-full max-w-72">
            {[0.25, 0.5, 0.75, 1].map(scale => <polygon key={scale} fill="none" stroke="var(--ca-border)" points={DIRECTIONS.map(([x, y]) => `${100 + x * 76 * scale},${100 + y * 76 * scale}`).join(' ')} />)}
            {DIRECTIONS.map(([x, y], index) => <line key={AXES[index]} x1={100} y1={100} x2={100 + x * 76} y2={100 + y * 76} stroke="var(--ca-border)" />)}
            {previous && <RadarShape snapshot={previous} reduceMotion />}
            <RadarShape key={latest.time} snapshot={latest} current reduceMotion={reduceMotion} />
            <g fill="currentColor" className="text-muted" fontSize="10">
              <text x="100" y="15" textAnchor="middle">Correctness</text>
              <text x="182" y="104">Depth</text>
              <text x="100" y="191" textAnchor="middle">Specificity</text>
              <text x="18" y="104" textAnchor="end">Clarity</text>
            </g>
          </svg>
          {previous && <p className="mb-2 text-xs text-muted">The lighter outline shows the previous interview.</p>}
          <table className="w-full text-left text-xs text-secondary">
            <thead><tr><th scope="col">Skill</th><th scope="col">Latest</th>{previous && <th scope="col">Previous</th>}</tr></thead>
            <tbody>{AXES.map(axis => <tr key={axis}>
              <th scope="row" className="py-1 font-medium capitalize">{axis}</th>
              <td>{latest.skills[axis]?.toFixed(1) ?? 'Unrated'}</td>
              {previous && <td>{previous.skills[axis]?.toFixed(1) ?? 'Unrated'}</td>}
            </tr>)}</tbody>
          </table>
        </> : <p className="mt-1 text-sm text-muted">Your radar appears once an interview has enough evidence to rate a skill.</p>}
      </div>
    </section>
  );
}
