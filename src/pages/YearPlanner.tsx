import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Edit2,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  Info,
  Layers,
  Plus,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  Target,
  Terminal,
  Trash2,
  Trophy,
  X,
  Zap,
  Brain,
} from 'lucide-react';
import './YearPlanner.css';
import { Link } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { useSpacedRepetition } from '../hooks/useSpacedRepetition';
import { useMasteryProgress } from '../lib/mastery/progress';
import { getAllMasteryProblems, PATTERN_CONFIG, type PatternId } from '../lib/mastery/catalog';
import { readStorage, writeStorage } from '../lib/storage';
import { mockInterviewApi, type InterviewCoachingCompetency, type InterviewCoachingProfile } from '../lib/mockInterviewApi';
import {
  generateQuarters,
  getYearProgressStats,
  toDateKey,
  type DayInfo,
  type QuarterData,
  type YearWeek,
} from '../lib/yearWeeks';

export interface Habit {
  id: string;
  name: string;
  targetMinutes?: number;
  color?: string;
  streakDays?: number;
  createdAt: string;
}

export interface QuarterGoal {
  text: string;
  status: 'done' | 'now' | 'pending';
}

export type PlanCategory = 'work' | 'learning' | 'health' | 'travel' | 'personal';

export interface YearPlan {
  id: string;
  title: string;
  dateKey: string; // YYYY-MM-DD
  category: PlanCategory;
  createdAt: string;
}

export const PLAN_CATEGORIES: { id: PlanCategory; label: string; color: string }[] = [
  { id: 'work', label: 'Work', color: '#3b82f6' },
  { id: 'learning', label: 'Learning', color: '#a855f7' },
  { id: 'health', label: 'Health', color: '#06b6d4' },
  { id: 'travel', label: 'Travel', color: '#f59e0b' },
  { id: 'personal', label: 'Personal', color: '#ec4899' },
];

export const HABIT_COLORS = [
  { id: 'emerald', label: 'Emerald', hex: '#10b981' },
  { id: 'amber', label: 'Amber', hex: '#f59e0b' },
  { id: 'rose', label: 'Rose', hex: '#f43f5e' },
  { id: 'cyan', label: 'Cyan', hex: '#06b6d4' },
  { id: 'violet', label: 'Violet', hex: '#8b5cf6' },
  { id: 'blue', label: 'Blue', hex: '#3b82f6' },
  { id: 'orange', label: 'Orange', hex: '#f97316' },
  { id: 'pink', label: 'Pink', hex: '#ec4899' },
];

const PATTERN_ACCENT_COLORS: Record<PatternId, string> = {
  two_pointers: '#3b82f6',
  sliding_window: '#06b6d4',
  hash_maps: '#8b5cf6',
  dynamic_programming: '#f59e0b',
  breadth_first_search: '#10b981',
};

const DEFAULT_HABITS: Habit[] = [];

const DEFAULT_GOALS: Record<'Q1' | 'Q2' | 'Q3' | 'Q4', QuarterGoal> = {
  Q1: { text: 'What would make this quarter count?', status: 'done' },
  Q2: { text: 'What would make this quarter count?', status: 'done' },
  Q3: { text: 'What would make this quarter count?', status: 'done' },
  Q4: { text: 'What would make this quarter count?', status: 'now' },
};

/** Formats date range e.g. "Feb 9-15, 2026" or "Dec 29, 2025 - Jan 4, 2026" */
export function formatWeekDateRange(startDate: Date, endDate: Date): string {
  const startMonth = startDate.toLocaleDateString('en-US', { month: 'short' });
  const endMonth = endDate.toLocaleDateString('en-US', { month: 'short' });
  const startYear = startDate.getFullYear();
  const endYear = endDate.getFullYear();

  if (startYear === endYear) {
    if (startMonth === endMonth) {
      return `${startMonth} ${startDate.getDate()}-${endDate.getDate()}, ${startYear}`;
    }
    return `${startMonth} ${startDate.getDate()} - ${endMonth} ${endDate.getDate()}, ${startYear}`;
  }
  return `${startMonth} ${startDate.getDate()}, ${startYear} - ${endMonth} ${endDate.getDate()}, ${endYear}`;
}

export default function YearPlanner() {
  const { activityLog, adaptiveMasteryPlan, updateAdaptiveMasteryPlan } = useApp();
  const { dueItems } = useSpacedRepetition();
  const { getProblemProgress, getOverallStats, toggleCompleted } = useMasteryProgress();
  const today = useMemo(() => new Date(), []);
  const [selectedYear, setSelectedYear] = useState<number>(() => today.getFullYear());
  const [interviewCoachingProfile, setInterviewCoachingProfile] = useState<InterviewCoachingProfile | null>(null);

  useEffect(() => {
    let active = true;
    void mockInterviewApi.getCoachingProfile()
      .then(({ profile }) => { if (active) setInterviewCoachingProfile(profile); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  // ── Mastery Catalog & Adaptive Calculations ──
  const allMasteryProblems = useMemo(() => getAllMasteryProblems(), []);
  const overallMasteryStats = useMemo(() => getOverallStats(), [getOverallStats]);

  const daysRemaining = useMemo(() => {
    if (!adaptiveMasteryPlan?.targetDate) return adaptiveMasteryPlan?.targetDays || 45;
    const target = new Date(adaptiveMasteryPlan.targetDate).getTime();
    const now = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const diff = Math.ceil((target - now) / (1000 * 60 * 60 * 24));
    return Math.max(1, diff);
  }, [adaptiveMasteryPlan?.targetDate, adaptiveMasteryPlan?.targetDays, today]);

  // Solved vs Unsolved Blueprints
  const { completedProblems, unsolvedProblems, masteryPercent } = useMemo(() => {
    const completed = [];
    const unsolved = [];
    for (const problem of allMasteryProblems) {
      const prog = getProblemProgress(problem.id);
      if (prog.completed) {
        completed.push(problem);
      } else {
        unsolved.push(problem);
      }
    }
    const percent = allMasteryProblems.length > 0 
      ? Math.round((completed.length / allMasteryProblems.length) * 100) 
      : 0;
    return { completedProblems: completed, unsolvedProblems: unsolved, masteryPercent: percent };
  }, [allMasteryProblems, getProblemProgress]);

  // Dynamic daily pace required to finish by target deadline
  const dynamicDailyPace = useMemo(() => {
    if (unsolvedProblems.length === 0) return 0;
    return Math.max(1, Math.ceil(unsolvedProblems.length / daysRemaining));
  }, [unsolvedProblems.length, daysRemaining]);

  // Curated "Today's Set"
  const todaysMasterySet = useMemo(() => {
    if (unsolvedProblems.length === 0) return [];

    const targetCount = Math.min(4, Math.max(2, adaptiveMasteryPlan?.dailyPace || dynamicDailyPace || 3));

    if (adaptiveMasteryPlan?.prioritizeWeakPatterns && overallMasteryStats?.patternCompletion) {
      // Prioritize patterns with lowest completion percentages
      const sortedPatterns = (['two_pointers', 'sliding_window', 'hash_maps', 'dynamic_programming', 'breadth_first_search'] as PatternId[])
        .map((pid) => {
          const data = overallMasteryStats.patternCompletion[pid] || { completed: 0, total: 20 };
          return {
            patternId: pid,
            completionRatio: data.total > 0 ? data.completed / data.total : 0,
          };
        })
        .sort((a, b) => a.completionRatio - b.completionRatio);

      const selected: typeof unsolvedProblems = [];
      for (const { patternId } of sortedPatterns) {
        if (selected.length >= targetCount) break;
        const matching = unsolvedProblems.filter((p) => p.pattern === patternId && !selected.some((s) => s.id === p.id));
        for (const item of matching) {
          if (selected.length >= targetCount) break;
          selected.push(item);
        }
      }

      for (const item of unsolvedProblems) {
        if (selected.length >= targetCount) break;
        if (!selected.some((s) => s.id === item.id)) {
          selected.push(item);
        }
      }
      return selected;
    }

    // Default sequential track curriculum
    return unsolvedProblems.slice(0, targetCount);
  }, [unsolvedProblems, adaptiveMasteryPlan?.dailyPace, adaptiveMasteryPlan?.prioritizeWeakPatterns, dynamicDailyPace, overallMasteryStats]);
  
  // Persistent viewMode state ('weeks' or 'days')
  const [viewMode, setViewMode] = useState<'weeks' | 'days'>(() => {
    return readStorage<'weeks' | 'days'>('codewise-year-viewmode', 'weeks');
  });
  useEffect(() => {
    writeStorage('codewise-year-viewmode', viewMode);
  }, [viewMode]);

  // ── Habits State (Fully editable & persistent) ──
  const [habits, setHabits] = useState<Habit[]>(() => {
    const stored = readStorage<Habit[]>('codewise-year-habits', DEFAULT_HABITS);
    return stored.filter((h) => !(h.id === 'habit-1' && h.name === 'Labs & Practice'));
  });
  useEffect(() => {
    writeStorage('codewise-year-habits', habits);
  }, [habits]);

  // Habit completion tracking by dateKey: Record<dateKey, Record<habitId, boolean>>
  const [habitCompletions, setHabitCompletions] = useState<Record<string, Record<string, boolean>>>(() => {
    return readStorage<Record<string, Record<string, boolean>>>('codewise-habit-completions', {});
  });
  useEffect(() => {
    writeStorage('codewise-habit-completions', habitCompletions);
  }, [habitCompletions]);

  // Habit visibility filter (turn on/off on calendar from bottom-left or top strip)
  const [enabledHabitFilter, setEnabledHabitFilter] = useState<Record<string, boolean>>(() => {
    return readStorage<Record<string, boolean>>('codewise-habit-filter', {});
  });
  useEffect(() => {
    writeStorage('codewise-habit-filter', enabledHabitFilter);
  }, [enabledHabitFilter]);

  const toggleHabitFilter = (id: string) => {
    setEnabledHabitFilter((prev) => ({
      ...prev,
      [id]: prev[id] === false ? true : false,
    }));
  };

  // ── Quarter Goals State (Fully editable & removable) ──
  const [quarterGoals, setQuarterGoals] = useState<Record<'Q1' | 'Q2' | 'Q3' | 'Q4', QuarterGoal>>(() => {
    return readStorage<Record<'Q1' | 'Q2' | 'Q3' | 'Q4', QuarterGoal>>('codewise-quarter-goals', DEFAULT_GOALS);
  });
  useEffect(() => {
    writeStorage('codewise-quarter-goals', quarterGoals);
  }, [quarterGoals]);

  // ── Week Focus Map (Persisted) ──
  const [weekFocusMap, setWeekFocusMap] = useState<Record<string, string>>(() => {
    return readStorage<Record<string, string>>('codewise-week-focus', {});
  });
  useEffect(() => {
    writeStorage('codewise-week-focus', weekFocusMap);
  }, [weekFocusMap]);

  // ── Year Plans (Persisted) ──
  const [plans, setPlans] = useState<YearPlan[]>(() => {
    return readStorage<YearPlan[]>('codewise-year-plans', []);
  });
  useEffect(() => {
    writeStorage('codewise-year-plans', plans);
  }, [plans]);

  // ── Selected Week & Date for Detail Drawer ──
  const [selectedWeek, setSelectedWeek] = useState<YearWeek | null>(null);
  const [selectedPlanDayKey, setSelectedPlanDayKey] = useState<string>(() => toDateKey(today));

  // Modals & Interactive State
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [isAddingHabit, setIsAddingHabit] = useState(false);
  const [newHabitName, setNewHabitName] = useState('');
  const [newHabitMinutes, setNewHabitMinutes] = useState('20');
  const [newHabitColor, setNewHabitColor] = useState('#10b981');

  const [editingQuarter, setEditingQuarter] = useState<'Q1' | 'Q2' | 'Q3' | 'Q4' | null>(null);
  const [quarterEditText, setQuarterEditText] = useState('');
  const [quarterEditStatus, setQuarterEditStatus] = useState<'done' | 'now' | 'pending'>('pending');

  const [hoveredDay, setHoveredDay] = useState<{ day: DayInfo; eventCount: number } | null>(null);
  const [activeDateKey, setActiveDateKey] = useState<string>(() => toDateKey(today));
  const [showHowItWorks, setShowHowItWorks] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);

  const currentWeekRef = useRef<HTMLDivElement>(null);
  const jumpToCurrentWeek = useRef(false);

  // ── Generate Quarters and Week Structure ──
  const quarters = useMemo(() => generateQuarters(selectedYear, today), [selectedYear, today]);
  const progressStats = useMemo(() => getYearProgressStats(selectedYear, today), [selectedYear, today]);

  const allWeeks = useMemo(() => quarters.flatMap((q) => q.months.flatMap((m) => m.weeks)), [quarters]);

  // ── Activity Map from Context ──
  const activityMap = useMemo(() => {
    const map = new Map<string, { count: number; solvedCount: number; durationSeconds: number }>();
    for (const ev of activityLog) {
      const dKey = toDateKey(new Date(ev.timestamp));
      const curr = map.get(dKey) || { count: 0, solvedCount: 0, durationSeconds: 0 };
      curr.count += 1;
      if (ev.type === 'solved') curr.solvedCount += 1;
      curr.durationSeconds += ev.durationSeconds || 0;
      map.set(dKey, curr);
    }
    return map;
  }, [activityLog]);

  // Scroll to this week
  useEffect(() => {
    if (jumpToCurrentWeek.current && viewMode === 'weeks' && selectedYear === today.getFullYear()) {
      jumpToCurrentWeek.current = false;
      currentWeekRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedYear, today, viewMode]);

  const handleScrollToThisWeek = () => {
    if (selectedYear !== today.getFullYear() || viewMode !== 'weeks') {
      jumpToCurrentWeek.current = true;
      setSelectedYear(today.getFullYear());
      setViewMode('weeks');
    } else {
      currentWeekRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // Habit toggling for any date
  const toggleHabitForDate = (habitId: string, dateKey: string) => {
    setHabitCompletions((prev) => {
      const dayCompletions = { ...(prev[dateKey] || {}) };
      dayCompletions[habitId] = !dayCompletions[habitId];
      return { ...prev, [dateKey]: dayCompletions };
    });
  };

  // Add new habit
  const handleCreateHabit = () => {
    if (!newHabitName.trim()) return;
    const newHabit: Habit = {
      id: `habit-${Date.now()}`,
      name: newHabitName.trim(),
      targetMinutes: parseInt(newHabitMinutes) || 20,
      color: newHabitColor || '#10b981',
      streakDays: 0,
      createdAt: new Date().toISOString(),
    };
    setHabits((prev) => [...prev, newHabit]);
    setNewHabitName('');
    setIsAddingHabit(false);
  };

  // Save edited habit
  const handleUpdateHabit = () => {
    if (!editingHabit || !editingHabit.name.trim()) return;
    setHabits((prev) =>
      prev.map((h) => (h.id === editingHabit.id ? editingHabit : h))
    );
    setEditingHabit(null);
  };

  // Delete habit
  const handleDeleteHabit = (id: string) => {
    setHabits((prev) => prev.filter((h) => h.id !== id));
    if (editingHabit?.id === id) setEditingHabit(null);
  };

  // Save edited quarter goal
  const handleSaveQuarterGoal = () => {
    if (!editingQuarter) return;
    setQuarterGoals((prev) => ({
      ...prev,
      [editingQuarter]: {
        text: quarterEditText.trim() || 'What would make this quarter count?',
        status: quarterEditStatus,
      },
    }));
    setEditingQuarter(null);
  };

  // Clear / remove quarter goal
  const handleClearQuarterGoal = () => {
    if (!editingQuarter) return;
    setQuarterGoals((prev) => ({
      ...prev,
      [editingQuarter]: {
        text: 'What would make this quarter count?',
        status: 'pending',
      },
    }));
    setEditingQuarter(null);
  };

  // Share handler
  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      setCopiedShare(false);
    }
  };

  const scheduleInterviewPractice = (competency: InterviewCoachingCompetency) => {
    const dateKey = toDateKey(today);
    const title = `20 min interview practice: ${competency.label}`;
    setPlans(current => current.some(plan => plan.dateKey === dateKey && plan.title === title)
      ? current
      : [{ id: crypto.randomUUID(), title, dateKey, category: 'learning', createdAt: new Date().toISOString() }, ...current]);
  };

  // Featured Habit in Left Sidebar
  const drawerSide: 'left' | 'right' = useMemo(() => {
    if (!selectedWeek) return 'right';
    const ownerQuarter = quarters.find((q) =>
      q.months.some((m) => m.weeks.some((w) => w.weekNumber === selectedWeek.weekNumber))
    );
    return ownerQuarter?.id === 'Q2' || ownerQuarter?.id === 'Q4' ? 'left' : 'right';
  }, [quarters, selectedWeek]);

  // Common Goal Banner Card Component (Adaptive Placement Hub or Blank Wall)
  const renderBanner = () => {
    if (adaptiveMasteryPlan?.enabled) {
      return (
        <div
          className="relative rounded-2xl p-6 sm:p-7 border overflow-hidden w-full space-y-6"
          style={{
            backgroundColor: 'var(--ca-surface)',
            borderColor: 'color-mix(in srgb, var(--ca-border) 60%, var(--ca-accent-solid) 40%)',
          }}
        >
          {/* Top Row: Goal Info & Actions */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border"
                  style={{
                    backgroundColor: 'color-mix(in srgb, var(--ca-accent-solid) 12%, transparent)',
                    color: 'var(--ca-accent-solid)',
                    borderColor: 'color-mix(in srgb, var(--ca-accent-solid) 24%, transparent)',
                  }}
                >
                  <Target size={11} />
                  Adaptive Placement Engine
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-mono font-medium bg-amber-500/10 text-amber-500 border border-amber-500/20 tabular-nums">
                  <Flame size={10} />
                  {daysRemaining} days left
                </span>
              </div>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-primary tracking-tight flex items-center gap-2">
                <span>{adaptiveMasteryPlan.targetGoal || 'Campus Placements in 45 Days'}</span>
              </h1>
              <p className="text-xs sm:text-sm text-muted">
                Target Deadline: <strong className="font-medium text-primary">{adaptiveMasteryPlan.targetDate}</strong> · Pace: <strong className="font-medium text-primary tabular-nums">{dynamicDailyPace} blueprints/day</strong> to cover all 25 patterns.
              </p>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
              {dueItems.length > 0 && (
                <Link
                  to="/problems?filter=review_due"
                  className="apple-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition hover:border-[var(--ca-accent-solid)]"
                  style={{
                    backgroundColor: 'var(--ca-surface-muted)',
                    borderColor: 'color-mix(in srgb, var(--ca-border) 75%, var(--ca-accent-solid) 25%)',
                    color: 'var(--ca-accent-solid)',
                  }}
                  title="View problems due for spaced repetition"
                >
                  <Brain size={13} />
                  {dueItems.length} Review{dueItems.length === 1 ? '' : 's'} Due
                </Link>
              )}
              <Link
                to="/mastery"
                className="apple-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition text-primary hover:border-[var(--ca-accent-solid)]"
                style={{
                  backgroundColor: 'var(--ca-surface-muted)',
                  borderColor: 'var(--ca-border)',
                }}
              >
                <Layers size={13} />
                View all Blueprints
              </Link>
              <Link
                to="/settings#adaptive"
                className="apple-press inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold border transition text-primary hover:border-amber-500/40"
                style={{
                  backgroundColor: 'var(--ca-surface-muted)',
                  borderColor: 'var(--ca-border)',
                }}
                title="Adjust target days and pace in Settings"
              >
                <SlidersHorizontal size={13} />
                Tune Plan
              </Link>
              <button
                type="button"
                onClick={() => updateAdaptiveMasteryPlan({ enabled: false })}
                className="apple-press inline-flex items-center gap-1 px-2.5 py-2 rounded-xl text-xs font-medium text-muted hover:text-primary hover:bg-[var(--ca-surface-muted)] transition"
                title="Pause adaptive plan"
              >
                Pause
              </button>
            </div>
          </div>

          {/* Overall Progress Bar & Track Badges */}
          <div className="space-y-2 pt-1 border-t" style={{ borderColor: 'var(--ca-border)' }}>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-primary tabular-nums">
                Curriculum Progress: {completedProblems.length} / {allMasteryProblems.length} Blueprints Mastered
              </span>
              <span className="font-mono font-semibold tabular-nums" style={{ color: 'var(--ca-accent-solid)' }}>{masteryPercent}% Complete</span>
            </div>
            <div className="progress-track h-2 relative">
              <div
                className="progress-fill"
                style={{ width: `${masteryPercent}%` }}
              />
            </div>

            {/* Pattern Breakdown Badges */}
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              {(['two_pointers', 'sliding_window', 'hash_maps', 'dynamic_programming', 'breadth_first_search'] as PatternId[]).map((pid) => {
                const conf = PATTERN_CONFIG[pid];
                const stats = overallMasteryStats?.patternCompletion?.[pid] || { completed: 0, total: 20 };
                const dotColor = PATTERN_ACCENT_COLORS[pid] || 'var(--ca-accent-solid)';
                return (
                  <div
                    key={pid}
                    className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-muted"
                    style={{
                      borderColor: 'var(--ca-border)',
                      backgroundColor: 'color-mix(in srgb, var(--ca-surface) 92%, black 8%)',
                    }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dotColor }} />
                    <span className="font-medium text-primary">{conf.name}</span>
                    <span className="font-mono text-xs text-muted tabular-nums">{stats.completed}/{stats.total}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Today's Set Section */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target size={16} className="text-amber-500" />
                <h2 className="text-sm font-semibold text-primary tracking-tight">Today&apos;s Set</h2>
                <span className="text-xs text-muted">
                  · Calibrated for today&apos;s {dynamicDailyPace} blueprint pace
                </span>
              </div>
              {unsolvedProblems.length > 0 && (
                <span className="text-xs text-muted font-mono tabular-nums">
                  {unsolvedProblems.length} remaining in catalog
                </span>
              )}
            </div>

            {todaysMasterySet.length === 0 ? (
              <div className="p-6 rounded-xl border text-center space-y-2 bg-emerald-500/5 border-emerald-500/20">
                <Trophy size={28} className="mx-auto text-emerald-500" />
                <h3 className="text-sm font-semibold text-primary">All Blueprints Completed</h3>
                <p className="text-xs text-muted max-w-md mx-auto">
                  You have completed every algorithmic blueprint in the curriculum. Your placement foundation is ready.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {todaysMasterySet.map((problem) => {
                  const patternConf = PATTERN_CONFIG[problem.pattern];
                  const prog = getProblemProgress(problem.id);
                  const isDone = prog.completed;
                  const patternBadgeColor = PATTERN_ACCENT_COLORS[problem.pattern] || 'var(--ca-accent-solid)';

                  return (
                    <div
                      key={problem.id}
                      className="overview-card-interactive rounded-xl p-4 border flex flex-col justify-between gap-3 transition-colors hover:border-[var(--ca-border-strong)]"
                      style={{
                        backgroundColor: 'var(--ca-surface-muted)',
                        borderColor: isDone ? 'rgba(16, 185, 129, 0.4)' : 'var(--ca-border)',
                      }}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm text-xs font-medium text-white"
                            style={{ backgroundColor: patternBadgeColor }}
                          >
                            {patternConf?.name || problem.pattern}
                          </span>
                          <span
                            className={`text-xs font-medium px-1.5 py-0.5 rounded-sm ${
                              problem.difficulty === 'Easy'
                                ? 'text-emerald-500 bg-emerald-500/10'
                                : problem.difficulty === 'Medium'
                                ? 'text-amber-500 bg-amber-500/10'
                                : 'text-rose-500 bg-rose-500/10'
                            }`}
                          >
                            {problem.difficulty}
                          </span>
                        </div>

                        <h3 className="text-sm font-medium text-primary line-clamp-1" title={problem.title}>
                          {problem.title}
                        </h3>

                        <p className="text-xs text-muted line-clamp-2 leading-relaxed">
                          {problem.statement.description}
                        </p>

                        <div className="flex items-center gap-3 text-xs text-muted pt-1">
                          <span className="flex items-center gap-1">
                            <Clock size={11} />
                            {problem.estimated_minutes || 20} min
                          </span>
                          <span className="flex items-center gap-1">
                            <Zap size={11} className="text-amber-500" />
                            {problem.hardest_lines_to_test.length} high-risk lines
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-3 border-t" style={{ borderColor: 'var(--ca-border)' }}>
                        <button
                          type="button"
                          onClick={() => toggleCompleted(problem.id)}
                          className={`apple-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                            isDone
                              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                              : 'border-[color:var(--ca-border)] text-muted hover:text-primary hover:border-[color:var(--ca-border-strong)]'
                          }`}
                          title={isDone ? 'Mark as uncompleted' : 'Mark as mastered'}
                        >
                          <CheckCircle2 size={13} className={isDone ? 'text-emerald-500 dark:text-emerald-400' : 'text-muted'} />
                          {isDone ? 'Mastered' : 'Mark Done'}
                        </button>

                        <Link
                          to={`/mastery/${problem.slug}`}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium transition-opacity hover:opacity-90"
                          style={{ backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                        >
                          Launch Studio
                          <ArrowUpRight size={13} />
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="year-planner w-full min-w-0 space-y-5 pb-6">
      {/* ─────────────────────────────────────────────────────────────
          1. HEADER BAR (YEAR SELECTOR, PROGRESS, VIEW MODE, ACTIONS)
      ────────────────────────────────────────────────────────────── */}
      <header
        className="year-toolbar year-panel"
        style={{
          backgroundColor: 'var(--ca-surface)',
          borderColor: 'var(--ca-border)',
        }}
      >
        {/* Left: Year Navigator & This Week button */}
        <div className="flex items-center gap-2.5">
          <div
            className="flex items-center rounded-xl p-1 border"
            style={{
              backgroundColor: 'var(--ca-surface)',
              borderColor: 'var(--ca-border)',
            }}
          >
            <button
              type="button"
              onClick={() => setSelectedYear((y) => y - 1)}
              className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              title="Previous year"
            >
              <ChevronLeft size={16} />
            </button>
            <span className="font-mono text-base font-semibold text-primary px-3 tracking-tight tabular-nums">
              {selectedYear}
            </span>
            <button
              type="button"
              onClick={() => setSelectedYear((y) => y + 1)}
              className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              title="Next year"
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <button
            type="button"
            onClick={handleScrollToThisWeek}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors text-primary hover:border-amber-500/40"
            style={{
              backgroundColor: 'var(--ca-surface)',
              borderColor: 'var(--ca-border)',
            }}
          >
            <Target size={13} className="text-amber-500" /> This week
          </button>
        </div>

        {/* Center: Dynamic Year Progress Bar */}
        <div className="year-progress" aria-label="Year progress">
          <span className="text-xs font-mono font-medium text-primary whitespace-nowrap tabular-nums">
            {selectedYear === today.getFullYear() ? `Week ${progressStats.currentWeekNumber} of ${progressStats.totalWeeks}` : selectedYear < today.getFullYear() ? 'Year complete' : 'Upcoming year'}
          </span>
          <div className="year-progress-track" role="progressbar" aria-label="Year elapsed" aria-valuenow={progressStats.percentGone}>
            <div
              className="year-progress-fill"
              style={{
                width: `${progressStats.percentGone}%`,
              }}
            />
          </div>
          <span className="text-xs font-mono text-muted whitespace-nowrap tabular-nums">
            {progressStats.daysLeft} days left
          </span>
        </div>

        {/* Right: Controls & Actions */}
        <div className="year-toolbar-actions flex flex-wrap items-center gap-2">
          {viewMode === 'weeks' && (
            <a className="year-habits-jump rounded-lg px-2.5 text-xs font-medium text-primary" href="#year-habits">
              Habits
            </a>
          )}
          <button
            type="button"
            onClick={() => setShowHowItWorks(true)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            <HelpCircle size={14} /> How it works
          </button>

          {/* Weeks / Days Toggle Pill */}
          <div
            className="inline-flex rounded-xl p-1 border"
            style={{
              backgroundColor: 'var(--ca-surface)',
              borderColor: 'var(--ca-border)',
            }}
          >
            <button
              type="button"
              onClick={() => setViewMode('weeks')}
              aria-pressed={viewMode === 'weeks'}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'weeks'
                  ? 'bg-neutral-800 text-white dark:bg-neutral-700'
                  : 'text-muted hover:text-primary'
              }`}
            >
              Weeks
            </button>
            <button
              type="button"
              onClick={() => setViewMode('days')}
              aria-pressed={viewMode === 'days'}
              className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                viewMode === 'days'
                  ? 'bg-neutral-800 text-white dark:bg-neutral-700'
                  : 'text-muted hover:text-primary'
              }`}
            >
              Days
            </button>
          </div>

          {/* Share Button */}
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-medium border transition-colors text-primary hover:border-amber-500/40"
            style={{
              backgroundColor: 'var(--ca-surface)',
              borderColor: 'var(--ca-border)',
            }}
          >
            {copiedShare ? (
              <>
                <Check size={14} className="text-emerald-500" /> Copied
              </>
            ) : (
              <>
                <Share2 size={13} /> Share
              </>
            )}
          </button>
        </div>
      </header>

      {interviewCoachingProfile?.weakCompetencies.length ? (
        <section className="year-panel rounded-2xl border p-5 sm:p-6 space-y-4" aria-labelledby="interview-coaching-focus">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="interview-coaching-focus" className="font-display text-lg font-semibold text-primary flex items-center gap-2">
                <Brain size={18} className="text-amber-500" /> Your interview coach remembers
              </h2>
              <p className="mt-1 text-sm text-muted">
                Your last scored practice interview highlighted these skills. Schedule a focused drill or start another interview.
              </p>
            </div>
            <Link to="/mock-interview" className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--ca-border)] px-3 py-2 text-xs font-semibold text-primary hover:border-[var(--ca-accent-solid)]">
              Practice now <ArrowRight size={14} />
            </Link>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            {interviewCoachingProfile.weakCompetencies.map(competency => {
              const title = `20 min interview practice: ${competency.label}`;
              const scheduledToday = plans.some(plan => plan.dateKey === toDateKey(today) && plan.title === title);
              return (
                <article key={competency.key} className="rounded-xl border p-4 space-y-2" style={{ borderColor: 'var(--ca-border)', backgroundColor: 'var(--ca-surface-muted)' }}>
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-semibold text-primary">{competency.label}</h3>
                    <span className="font-mono text-sm font-semibold text-amber-500">{competency.averageScore}/10</span>
                  </div>
                  <p className="text-xs leading-relaxed text-muted">{competency.practiceTip}</p>
                  <p className="text-[11px] text-muted">From {competency.ratedAnswers} rated answers across {competency.interviews} recent interview{competency.interviews === 1 ? '' : 's'}.</p>
                  <button
                    type="button"
                    disabled={scheduledToday}
                    onClick={() => scheduleInterviewPractice(competency)}
                    className="rounded-lg border border-[var(--ca-border)] px-3 py-1.5 text-xs font-medium text-primary transition hover:border-[var(--ca-accent-solid)] disabled:cursor-default disabled:opacity-60"
                  >
                    {scheduledToday ? 'Scheduled today' : 'Add 20-minute practice to today'}
                  </button>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {/* ─────────────────────────────────────────────────────────────
          2. MAIN CONTENT (WEEKS VIEW vs DAYS VIEW)
      ────────────────────────────────────────────────────────────── */}
      {viewMode === 'weeks' ? (
        /* ── WEEKS VIEW: TWO-COLUMN (SIDEBAR + 4-QUADRANT GRID) ── */
        <div className="year-layout">
          {/* ── RIGHT MAIN CONTENT (BANNER + ANNUAL 4-QUADRANT GRID) ── */}
          <div className="year-calendar-column min-w-0 flex flex-col gap-5">
            {renderBanner()}

            {/* 4-Quadrant Annual Week Grid (NO vertical center divider line) */}
            <div
              className="year-panel year-calendar space-y-5"
              style={{
                backgroundColor: 'var(--ca-surface)',
                borderColor: 'var(--ca-border)',
              }}
            >
              <div className="year-calendar-heading">
                <h2 className="font-display text-lg font-semibold text-primary">Year at a glance</h2>
                <CalendarLegend />
              </div>
              <div className="year-quarter-grid">
              {quarters.map((quarter) => (
                <QuarterSection
                  key={quarter.id}
                  quarter={quarter}
                  habits={habits}
                  activityMap={activityMap}
                  habitCompletions={habitCompletions}
                  enabledHabitFilter={enabledHabitFilter}
                  currentWeekRef={currentWeekRef}
                  selectedWeekNumber={selectedWeek?.weekNumber}
                  plans={plans}
                  weekFocusMap={weekFocusMap}
                  selectedYear={selectedYear}
                  onSelectWeek={(w) => {
                    setSelectedWeek(w);
                    setSelectedPlanDayKey(w.days[0].dateKey);
                    setActiveDateKey(w.days[0].dateKey);
                  }}
                  onSelectDay={(w, dKey) => {
                    setSelectedWeek(w);
                    setSelectedPlanDayKey(dKey);
                    setActiveDateKey(dKey);
                  }}
                  onHoverDay={(day, eventCount) => setHoveredDay({ day, eventCount })}
                />
              ))}
              </div>

              {/* Bottom Footnote text matching reference */}
              <div className="pt-4 border-t border-[color:var(--ca-border)] flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
                <span className="text-xs leading-relaxed">
                  Weeks run Monday to Sunday. Select a week or date to view or add plans.
                </span>

                {hoveredDay && (
                  <span className="font-mono text-xs font-medium text-primary">
                    {hoveredDay.day.date.toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                    : {hoveredDay.eventCount} activities & habits
                  </span>
                )}
              </div>
            </div>
          </div>
          {/* ── LEFT SIDEBAR (~280px - 320px) ── */}
          <aside id="year-habits" className="year-sidebar space-y-4" tabIndex={-1} aria-label="Habits and quarter goals">
            {/* Habits Card with Date and Main Active Habit */}
            <div
              className="rounded-xl p-4 sm:p-4 border space-y-3.5"
              style={{
                backgroundColor: 'var(--ca-surface)',
                borderColor: 'var(--ca-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <div>
                  <span className="text-xs font-medium text-muted block">
                    Habits
                  </span>
                  <span className="text-sm font-semibold text-primary tracking-tight">
                    {new Date(`${activeDateKey}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setNewHabitColor('#10b981');
                    setIsAddingHabit(true);
                  }}
                  className="year-icon-button text-primary"
                  title="Add custom habit"
                >
                  <Plus size={16} />
                </button>
              </div>

              {/* List of user habits */}
              <div className="space-y-1.5 pt-1">
                {habits.length === 0 ? (
                  <p className="py-2 text-xs text-muted">
                    No habits yet. Add your own below to track daily.
                  </p>
                ) : (
                  habits.map((habit) => {
                    const isCompleted = Boolean(habitCompletions[activeDateKey]?.[habit.id]);
                    const habitColor = habit.color || '#10b981';
                    return (
                      <div
                        key={habit.id}
                        className="group flex items-center justify-between px-2 py-1 border-b border-[color:var(--ca-border)]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2 w-2 rounded-full shrink-0"
                            style={{ backgroundColor: habitColor }}
                          />
                          <span className="text-xs font-medium text-primary break-words min-w-0">{habit.name}</span>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingHabit(habit)}
                            className="p-2 rounded-sm text-muted hover:text-primary transition"
                            title="Edit habit"
                          >
                            <Edit2 size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleHabitForDate(habit.id, activeDateKey)}
                            className="year-habit-check rounded-md border transition"
                            aria-label={habit.name}
                            aria-pressed={isCompleted}
                            style={{
                              backgroundColor: isCompleted ? habitColor : 'transparent',
                              borderColor: isCompleted ? habitColor : '#666',
                              color: '#ffffff',
                            }}
                          >
                            {isCompleted && <Check size={11} className="stroke-[3]" />}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Add Habit Button */}
              <button
                type="button"
                onClick={() => {
                  setNewHabitColor('#10b981');
                  setIsAddingHabit(true);
                }}
                className="w-full py-2 px-3 rounded-xl border border-dashed text-xs font-semibold text-muted hover:text-primary hover:border-amber-500/50 flex items-center justify-center gap-1.5 transition"
                style={{ borderColor: 'var(--ca-border)' }}
              >
                <Plus size={13} /> Add a habit
              </button>
            </div>

            {/* Compact Quarter Goals Section */}
            <div
              className="rounded-xl p-3 sm:p-4 border space-y-2.5"
              style={{
                backgroundColor: 'var(--ca-surface)',
                borderColor: 'var(--ca-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-primary">Quarter goals</span>
              </div>

              <div className="space-y-1.5">
                {quarters.map(({ id: qKey, isCurrentQuarter }) => {
                  const goal = quarterGoals[qKey];
                  const isCurrent = isCurrentQuarter;
                  return (
                    <button
                      type="button"
                      key={qKey}
                      onClick={() => {
                        setEditingQuarter(qKey);
                        setQuarterEditText(goal?.text || '');
                        setQuarterEditStatus(goal?.status || 'pending');
                      }}
                      className={`group relative w-full text-left p-2.5 rounded-lg border transition-colors ${
                        isCurrent
                          ? 'border-[var(--ca-accent-solid)]'
                          : 'border-[color:var(--ca-border)] hover:border-amber-500/30'
                      }`}
                      style={{ backgroundColor: 'transparent' }}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-mono text-xs font-medium text-primary">{qKey} goals</span>
                        <span
                          className={`text-xs font-mono font-medium px-1.5 py-0.5 rounded-full ${
                            goal?.status === 'done'
                              ? 'bg-[var(--ca-surface-muted)] text-secondary'
                              : goal?.status === 'now'
                              ? 'font-semibold'
                              : 'bg-black/5 dark:bg-white/5 text-muted'
                          }`}
                          style={
                            goal?.status === 'now'
                              ? { backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }
                              : undefined
                          }
                        >
                          {goal?.status === 'done' ? 'Done' : goal?.status === 'now' ? 'Now' : 'Upcoming'}
                        </span>
                      </div>
                      <div className="text-xs text-muted group-hover:text-primary transition-colors line-clamp-1">
                        {goal?.text || 'What would make this quarter count?'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom-Left Habit Filter Section */}
            <div
              className="rounded-xl p-3 sm:p-4 border space-y-2"
              style={{
                backgroundColor: 'var(--ca-surface)',
                borderColor: 'var(--ca-border)',
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-muted">Show on calendar</span>
                <span className="text-xs text-muted">Click to toggle</span>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {habits.map((habit) => {
                  const isEnabled = enabledHabitFilter[habit.id] !== false;
                  const habitColor = habit.color || '#10b981';
                  return (
                    <button
                      key={habit.id}
                      type="button"
                      onClick={() => toggleHabitFilter(habit.id)}
                      className={`apple-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                        isEnabled
                          ? 'border-[color:var(--ca-border-strong)] bg-[color:var(--ca-surface-elevated)] text-primary'
                          : 'border-transparent bg-black/5 dark:bg-white/5 text-muted opacity-40 hover:opacity-75'
                      }`}
                    >
                      <span
                        className="h-2 w-2 rounded-full shrink-0 transition"
                        style={{ backgroundColor: habitColor }}
                      />
                      <span className="truncate max-w-[120px]">{habit.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </aside>


        </div>
      ) : (
        /* ── DAYS VIEW: FULL-WIDTH 12-MONTH x 31-DAY MATRIX (MATCHING USER IMAGE) ── */
        <div className="w-full space-y-6">
          {renderBanner()}

          {/* Quick Habit Filters Strip in Days View */}
          <div className="flex flex-wrap items-center gap-2 px-1">
            <span className="text-xs font-mono font-medium text-muted">
              Filter habits:
            </span>
            {habits.map((habit) => {
              const isEnabled = enabledHabitFilter[habit.id] !== false;
              const habitColor = habit.color || '#10b981';
              return (
                <button
                  key={habit.id}
                  type="button"
                  onClick={() => toggleHabitFilter(habit.id)}
                  className={`apple-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    isEnabled
                      ? 'border-[color:var(--ca-border-strong)] bg-[color:var(--ca-surface-elevated)] text-primary'
                      : 'border-transparent bg-black/5 dark:bg-white/5 text-muted opacity-40 hover:opacity-75'
                  }`}
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0 transition"
                    style={{ backgroundColor: habitColor }}
                  />
                  <span>{habit.name}</span>
                </button>
              );
            })}
          </div>

          {/* Full-Width 12-Month x 31-Day Grid */}
          <DaysGridView
            selectedYear={selectedYear}
            today={today}
            habits={habits}
            activityMap={activityMap}
            habitCompletions={habitCompletions}
            enabledHabitFilter={enabledHabitFilter}
            plans={plans}
            allWeeks={allWeeks}
            activeDateKey={activeDateKey}
            onSelectDay={(week, dKey) => {
              setSelectedWeek(week);
              setSelectedPlanDayKey(dKey);
              setActiveDateKey(dKey);
            }}
            onHoverDay={(day, eventCount) => setHoveredDay({ day, eventCount })}
            hoveredDay={hoveredDay}
          />
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          3. RIGHT SLIDE-OVER WEEK & DATE DETAIL DRAWER
      ────────────────────────────────────────────────────────────── */}
      {selectedWeek && (
        <WeekDetailDrawer
          week={selectedWeek}
          side={drawerSide}
          allWeeks={allWeeks}
          habits={habits}
          habitCompletions={habitCompletions}
          weekFocusMap={weekFocusMap}
          plans={plans}
          selectedYear={selectedYear}
          selectedPlanDayKey={selectedPlanDayKey}
          onClose={() => setSelectedWeek(null)}
          onSelectWeek={(w) => {
            setSelectedWeek(w);
            setSelectedPlanDayKey(w.days[0].dateKey);
            setActiveDateKey(w.days[0].dateKey);
          }}
          onSelectPlanDayKey={(dKey) => {
            setSelectedPlanDayKey(dKey);
            setActiveDateKey(dKey);
          }}
          onToggleHabit={toggleHabitForDate}
          onUpdateWeekFocus={(text) => {
            const wKey = `${selectedYear}-W${String(selectedWeek.weekNumber).padStart(2, '0')}`;
            setWeekFocusMap((prev) => ({ ...prev, [wKey]: text }));
          }}
          onAddPlan={(title, dateKey, category) => {
            const newPlan: YearPlan = {
              id: `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              title,
              dateKey,
              category,
              createdAt: new Date().toISOString(),
            };
            setPlans((prev) => [newPlan, ...prev]);
          }}
          onDeletePlan={(planId) => {
            setPlans((prev) => prev.filter((p) => p.id !== planId));
          }}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          4. EDIT & ADD MODALS (WITH COLOR PICKER)
      ────────────────────────────────────────────────────────────── */}

      {/* Add Habit Modal with Color Selection */}
      {isAddingHabit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div
            className="apple-glass-sheet w-full max-w-md rounded-2xl p-6 border space-y-4"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-primary">Create a New Habit</h3>
              <button
                type="button"
                onClick={() => setIsAddingHabit(false)}
                className="p-1 rounded-lg text-muted hover:text-primary"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-primary block mb-1">Habit Name</label>
                <input
                  type="text"
                  value={newHabitName}
                  onChange={(e) => setNewHabitName(e.target.value)}
                  placeholder="e.g. Daily DP practice, Read 1 editorial"
                  className="input-field w-full text-xs"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-primary block mb-1">Target Daily Minutes</label>
                <input
                  type="number"
                  value={newHabitMinutes}
                  onChange={(e) => setNewHabitMinutes(e.target.value)}
                  min="5"
                  max="180"
                  step="5"
                  className="input-field w-full text-xs"
                />
              </div>

              {/* Color Swatch Selector */}
              <div>
                <label className="text-xs font-semibold text-primary block mb-2">Habit Color</label>
                <div className="flex flex-wrap items-center gap-2.5">
                  {HABIT_COLORS.map((col) => {
                    const isSelected = (newHabitColor || '#10b981') === col.hex;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setNewHabitColor(col.hex)}
                        className={`h-7 w-7 rounded-full flex items-center justify-center transition-opacity ${
                          isSelected ? 'ring-2 ring-white opacity-100' : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: col.hex }}
                        title={col.label}
                      >
                        {isSelected && <Check size={14} className="text-white stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsAddingHabit(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-muted hover:text-primary transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateHabit}
                disabled={!newHabitName.trim()}
                className="btn-primary px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                Add Habit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Habit Modal with Color Selection */}
      {editingHabit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div
            className="apple-glass-sheet w-full max-w-md rounded-2xl p-6 border space-y-4"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-primary">Edit Habit</h3>
              <button
                type="button"
                onClick={() => setEditingHabit(null)}
                className="p-1 rounded-lg text-muted hover:text-primary"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-primary block mb-1">Habit Name</label>
                <input
                  type="text"
                  value={editingHabit.name}
                  onChange={(e) => setEditingHabit({ ...editingHabit, name: e.target.value })}
                  className="input-field w-full text-xs"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-primary block mb-1">Target Daily Minutes</label>
                <input
                  type="number"
                  value={editingHabit.targetMinutes || 20}
                  onChange={(e) => setEditingHabit({ ...editingHabit, targetMinutes: parseInt(e.target.value) || 20 })}
                  min="5"
                  max="180"
                  step="5"
                  className="input-field w-full text-xs"
                />
              </div>

              {/* Color Swatch Selector */}
              <div>
                <label className="text-xs font-semibold text-primary block mb-2">Habit Color</label>
                <div className="flex flex-wrap items-center gap-2.5">
                  {HABIT_COLORS.map((col) => {
                    const isSelected = (editingHabit.color || '#10b981') === col.hex;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setEditingHabit({ ...editingHabit, color: col.hex })}
                        className={`h-7 w-7 rounded-full flex items-center justify-center transition-opacity ${
                          isSelected ? 'ring-2 ring-white opacity-100' : 'opacity-80 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: col.hex }}
                        title={col.label}
                      >
                        {isSelected && <Check size={14} className="text-white stroke-[3]" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => handleDeleteHabit(editingHabit.id)}
                className="px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10 flex items-center gap-1.5 transition"
              >
                <Trash2 size={13} /> Delete Habit
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingHabit(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-muted hover:text-primary transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleUpdateHabit}
                  className="btn-primary px-5 py-2 text-xs font-semibold"
                >
                  Save Changes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Quarter Goal Modal */}
      {editingQuarter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div
            className="apple-glass-sheet w-full max-w-md rounded-2xl p-6 border space-y-4"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-primary">
                Edit {editingQuarter} Goal
              </h3>
              <button
                type="button"
                onClick={() => setEditingQuarter(null)}
                className="p-1 rounded-lg text-muted hover:text-primary"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-primary block mb-1">Goal Description</label>
                <textarea
                  value={quarterEditText}
                  onChange={(e) => setQuarterEditText(e.target.value)}
                  placeholder="What would make this quarter count? (e.g. Solve 50 DP problems, Win a contest badge)"
                  rows={3}
                  className="input-field w-full text-xs resize-none"
                  autoFocus
                />
              </div>

              <div>
                <label className="text-xs font-medium text-primary block mb-1">Quarter Status</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['pending', 'now', 'done'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setQuarterEditStatus(st)}
                      className={`py-2 rounded-xl text-xs font-medium border transition-colors ${
                        quarterEditStatus === st
                          ? 'font-semibold'
                          : 'border-[color:var(--ca-border)] text-muted hover:text-primary'
                      }`}
                      style={
                        quarterEditStatus === st
                          ? { backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)', borderColor: 'var(--ca-accent-solid)' }
                          : undefined
                      }
                    >
                      {st === 'pending' ? 'Upcoming' : st === 'now' ? 'In Progress' : 'Done'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={handleClearQuarterGoal}
                className="px-3 py-2 rounded-xl text-xs font-medium text-rose-500 hover:bg-rose-500/10 flex items-center gap-1.5 transition-colors"
              >
                <Trash2 size={13} /> Clear Goal
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingQuarter(null)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-muted hover:text-primary transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuarterGoal}
                  className="btn-primary px-5 py-2 text-xs font-medium"
                >
                  Save Goal
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* How it Works Modal */}
      {showHowItWorks && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs">
          <div
            className="apple-glass-sheet w-full max-w-lg rounded-2xl p-6 border space-y-4"
            style={{ borderColor: 'var(--ca-border)' }}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-primary flex items-center gap-2">
                <Info size={18} className="text-amber-500" /> How the Year Planner Works
              </h3>
              <button
                type="button"
                onClick={() => setShowHowItWorks(false)}
                className="p-1 rounded-lg text-muted hover:text-primary"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-xs text-muted leading-relaxed">
              <p>
                The <strong className="text-primary">Year Planner</strong> maps your entire year into 52–53 ISO weeks across four quarterly quadrants or into an annual 12-month x 31-day matrix.
              </p>
              <ul className="list-disc pl-5 space-y-1.5">
                <li>
                  <strong className="text-primary">Weeks Mode:</strong> Displays 4 quarterly sections with weekly cards and vertical day slices.
                </li>
                <li>
                  <strong className="text-primary">Days Mode:</strong> Displays an annual 12-month x 31-day calendar matrix across the full width of the screen.
                </li>
                <li>
                  <strong className="text-primary">Interactive Drawer:</strong> Click any week or date in either mode to slide open the right detail drawer to write weekly focus notes, check off habits for Monday–Sunday, and schedule plans.
                </li>
                <li>
                  <strong className="text-primary">Habit Color Heatmap:</strong> Completed habits color-code your calendar slices and day cells with the custom color of each habit.
                </li>
                <li>
                  <strong className="text-primary">Show on Calendar Filter:</strong> Toggle any habit on or off to dynamically filter the calendar view.
                </li>
              </ul>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowHowItWorks(false)}
                className="btn-primary px-5 py-2 text-xs font-semibold"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * ─────────────────────────────────────────────────────────────
 * DaysGridView Component (12-Month x 31-Day Annual Matrix)
 * Exactly matching user reference image
 * ──────────────────────────────────────────────────────────────
 */
function CalendarLegend() {
  return (
    <ul className="year-legend" aria-label="Calendar key">
      <li><span className="year-legend-today" aria-hidden="true" /> Today</li>
      <li><Check size={13} aria-hidden="true" /> Activity logged</li>
      <li><span className="year-plan-mark" aria-hidden="true" /> Plan</li>
    </ul>
  );
}

function DaysGridView({
  selectedYear,
  today,
  habits,
  activityMap,
  habitCompletions,
  enabledHabitFilter,
  plans,
  allWeeks,
  activeDateKey,
  onSelectDay,
  onHoverDay,
  hoveredDay,
}: {
  selectedYear: number;
  today: Date;
  habits: Habit[];
  activityMap: Map<string, { count: number; solvedCount: number; durationSeconds: number }>;
  habitCompletions: Record<string, Record<string, boolean>>;
  enabledHabitFilter: Record<string, boolean>;
  plans: YearPlan[];
  allWeeks: YearWeek[];
  activeDateKey: string;
  onSelectDay: (week: YearWeek, dateKey: string) => void;
  onHoverDay: (day: DayInfo, count: number) => void;
  hoveredDay: { day: DayInfo; eventCount: number } | null;
}) {
  const MONTH_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  return (
    <div
      className="year-panel year-calendar min-w-0 space-y-5"
      style={{
        backgroundColor: 'var(--ca-surface)',
        borderColor: 'var(--ca-border)',
      }}
    >
      <div className="year-calendar-heading">
        <h2 className="font-display text-lg font-semibold text-primary">Daily calendar</h2>
        <CalendarLegend />
      </div>
      <div className="year-days-scroll" tabIndex={0} role="region" aria-label="Daily calendar, scroll horizontally for all dates">
      <div className="year-days-grid space-y-1.5">
        {/* Top Header Row: 1 to 31 */}
        <div className="flex items-center gap-2">
          {/* Spacer corresponding to month name column */}
          <div className="w-10 sm:w-12 shrink-0 border-r border-transparent pr-2" />

          {/* 31 Day Number Headers */}
          <div
            className="grid gap-1 sm:gap-1.5 flex-1"
            style={{ gridTemplateColumns: 'repeat(31, minmax(0, 1fr))' }}
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((dayNum) => (
              <div
                key={dayNum}
                className="text-center font-mono text-xs font-medium text-muted select-none tabular-nums"
              >
                {dayNum}
              </div>
            ))}
          </div>
        </div>

        {/* 12 Month Rows */}
        {MONTH_NAMES.map((mName, mIdx) => {
          const daysInMonth = new Date(selectedYear, mIdx + 1, 0).getDate();

          return (
            <div key={mName} className="flex items-center gap-2">
              {/* Month Label with vertical right border divider */}
              <div
                className="w-10 sm:w-12 shrink-0 font-mono text-xs sm:text-sm font-medium text-primary border-r pr-2 flex items-center justify-between"
                style={{ borderColor: 'var(--ca-border)' }}
              >
                <span>{mName}</span>
              </div>

              {/* 31 Day Cells */}
              <div
                className="grid gap-1 sm:gap-1.5 flex-1"
                style={{ gridTemplateColumns: 'repeat(31, minmax(0, 1fr))' }}
              >
                {Array.from({ length: 31 }, (_, i) => i + 1).map((dayNum) => {
                  if (dayNum > daysInMonth) {
                    return <div key={dayNum} className="h-7 sm:h-8" />;
                  }

                  const dateObj = new Date(selectedYear, mIdx, dayNum);
                  const dKey = toDateKey(dateObj);
                  const isToday = dKey === toDateKey(today);
                  const isSelectedDate = dKey === activeDateKey;
                  const dayActivity = activityMap.get(dKey);
                  const eventCount = dayActivity?.count || 0;

                  const activeCompletedHabits = habits.filter(
                    (h) => enabledHabitFilter[h.id] !== false && habitCompletions[dKey]?.[h.id]
                  );
                  const totalScore = eventCount + activeCompletedHabits.length;
                  const primaryColor = activeCompletedHabits[0]?.color || '#10b981';

                  let cellStyle: React.CSSProperties = {
                    backgroundColor: 'var(--ca-surface-muted)',
                    borderColor: 'var(--ca-border)',
                  };
                  let cellCls =
                    'border hover:border-[color:var(--ca-border-strong)] text-muted';

                  if (totalScore >= 3) {
                    cellStyle = { backgroundColor: primaryColor, opacity: 1 };
                    cellCls = 'text-white border border-transparent';
                  } else if (totalScore === 2) {
                    cellStyle = { backgroundColor: primaryColor, opacity: 0.75 };
                    cellCls = 'text-white border border-transparent';
                  } else if (totalScore === 1) {
                    cellStyle = { backgroundColor: primaryColor, opacity: 0.45 };
                    cellCls = 'text-white border border-transparent';
                  }

                  const dayPlans = plans.filter((p) => p.dateKey === dKey);
                  const hasPlans = dayPlans.length > 0;
                  const planDotColor = hasPlans
                    ? PLAN_CATEGORIES.find((c) => c.id === dayPlans[0].category)?.color || '#3b82f6'
                    : undefined;

                  return (
                    <div key={dayNum} className="relative group h-7 sm:h-8 w-full">
                      <button
                        type="button"
                        onClick={() => {
                          const targetWeek =
                            allWeeks.find((w) => w.days.some((d) => d.dateKey === dKey)) || allWeeks[0];
                          onSelectDay(targetWeek, dKey);
                        }}
                        onMouseEnter={() =>
                          onHoverDay(
                            {
                              date: dateObj,
                              dateKey: dKey,
                              dayOfWeek: (dateObj.getDay() + 6) % 7,
                              dayOfMonth: dayNum,
                              monthIndex: mIdx,
                              isToday,
                              isPast: dateObj < today,
                              isFuture: dateObj > today,
                            },
                            totalScore
                          )
                        }
                        style={cellStyle}
                        className={`h-full w-full rounded-md sm:rounded-lg font-mono text-xs font-medium flex items-center justify-center transition-colors cursor-pointer relative tabular-nums ${cellCls} ${
                          isToday
                            ? `border-2 border-primary ring-2 ring-[color:var(--ca-accent-solid)]/30 font-semibold z-10 ${
                                totalScore === 0 ? 'text-primary' : 'text-white'
                              }`
                            : isSelectedDate
                            ? 'ring-2 ring-amber-500 border-amber-500 text-primary'
                            : ''
                        }`}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={`${dKey}: ${totalScore} activities, ${dayPlans.length} plans`}
                      >
                        {dayNum}
                        {totalScore > 0 && <Check className="year-day-check" aria-hidden="true" />}
                      </button>

                      {/* Plan Dot Indicator */}
                      {hasPlans && (
                        <span
                          className="year-plan-mark absolute top-0.5 right-0.5 pointer-events-none"
                          style={{ backgroundColor: planDotColor }}
                        />
                      )}

                      {/* Floating '+' badge on hover as seen in user reference */}
                      <div className="absolute -top-3 left-1/2 -translate-x-1/2 opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-20">
                        <div
                          className="h-4 w-4 rounded-full flex items-center justify-center font-medium text-xs leading-none"
                          style={{ backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                        >
                          +
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      </div>
      <div className="pt-4 border-t border-[color:var(--ca-border)] flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <span className="text-xs leading-relaxed">
          Select any date to view or add plans.
        </span>

        {hoveredDay && (
          <span className="font-mono text-xs font-medium text-primary">
            {hoveredDay.day.date.toLocaleDateString(undefined, {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })}
            : {hoveredDay.eventCount} activities & habits
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Quarter Section with Month Rows and Week Cards
 */
function QuarterSection({
  quarter,
  habits,
  activityMap,
  habitCompletions,
  enabledHabitFilter,
  currentWeekRef,
  selectedWeekNumber,
  plans,
  weekFocusMap,
  selectedYear,
  onSelectWeek,
  onSelectDay,
  onHoverDay,
}: {
  quarter: QuarterData;
  habits: Habit[];
  activityMap: Map<string, { count: number; solvedCount: number; durationSeconds: number }>;
  habitCompletions: Record<string, Record<string, boolean>>;
  enabledHabitFilter: Record<string, boolean>;
  currentWeekRef: React.RefObject<HTMLDivElement>;
  selectedWeekNumber?: number;
  plans: YearPlan[];
  weekFocusMap: Record<string, string>;
  selectedYear: number;
  onSelectWeek: (w: YearWeek) => void;
  onSelectDay: (w: YearWeek, dateKey: string) => void;
  onHoverDay: (day: DayInfo, count: number) => void;
}) {
  return (
    <section className="year-quarter min-w-0" aria-label={quarter.label}>
      <h3 className="year-quarter-heading">
        <span className="year-quarter-number">{quarter.id}</span>
        <span>{quarter.label.split(' · ')[1]}</span>
        {quarter.isCurrentQuarter && <span className="year-current-quarter">Current quarter</span>}
      </h3>

      {/* 3 Month Rows */}
      <div className="flex-1 flex flex-col justify-between gap-3">
        {quarter.months.map((month) => (
          <div key={month.name} className="flex items-center gap-3">
            {/* Month Label (e.g. JAN, FEB, MAR) */}
            <span className="w-8 font-mono text-xs font-medium text-primary shrink-0">
              {month.name}
            </span>

            {/* Week Columns for this month (4 or 5 columns) */}
            <div className="year-month-weeks">
              {month.weeks.map((week) => {
                const isNowWeek = week.isCurrentWeek;
                const isSelectedWeek = selectedWeekNumber === week.weekNumber;
                const weekKey = `${selectedYear}-W${String(week.weekNumber).padStart(2, '0')}`;
                const weekFocus = weekFocusMap[weekKey];

                return (
                  <div
                    key={`week-${week.weekNumber}`}
                    ref={isNowWeek ? currentWeekRef : undefined}
                    className="year-week"
                    data-current={isNowWeek || undefined}
                    data-selected={isSelectedWeek || undefined}
                    title={weekFocus ? `Focus: ${weekFocus}` : `Week ${week.weekNumber}`}
                  >
                    {/* Week Header */}
                    <button type="button" className="year-week-label" onClick={() => onSelectWeek(week)}
                      aria-label={`Week ${week.weekNumber}${weekFocus ? `, focus: ${weekFocus}` : ''}`}
                      aria-current={isNowWeek ? 'true' : undefined}>
                      <span className="flex items-center gap-1 min-w-0">
                        <span
                          className={`font-mono text-xs font-medium tabular-nums ${
                            isSelectedWeek
                              ? 'text-amber-800 dark:text-amber-300'
                              : isNowWeek
                              ? 'text-primary'
                              : 'text-muted'
                          }`}
                        >
                          W{week.weekNumber}
                        </span>
                        {weekFocus && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-amber-500 dark:bg-amber-400 shrink-0"
                            title={`Focus: ${weekFocus}`}
                          />
                        )}
                      </span>

                      {isNowWeek && (
                        <span className="year-now">
                          Now
                        </span>
                      )}
                    </button>

                    {/* 7 Vertical Day Slices */}
                    <div className="year-week-days">
                      {week.days.map((day) => {
                        const dayActivity = activityMap.get(day.dateKey);
                        const eventCount = dayActivity?.count || 0;

                        // Only consider habits that are currently enabled in the "Show" filter
                        const activeCompletedHabits = habits.filter(
                          (h) => enabledHabitFilter[h.id] !== false && habitCompletions[day.dateKey]?.[h.id]
                        );

                        const totalScore = eventCount + activeCompletedHabits.length;

                        // Determine slice color: if custom habits are completed, use primary habit color
                        const primaryColor = activeCompletedHabits[0]?.color || '#10b981';

                        let cellStyle: React.CSSProperties = {};
                        let cellCls = 'year-day-empty';

                        if (totalScore >= 3) {
                          cellStyle = { backgroundColor: primaryColor, opacity: 1 };
                          cellCls = '';
                        } else if (totalScore === 2) {
                          cellStyle = { backgroundColor: primaryColor, opacity: 0.75 };
                          cellCls = '';
                        } else if (totalScore === 1) {
                          cellStyle = { backgroundColor: primaryColor, opacity: 0.45 };
                          cellCls = '';
                        }

                        // Current day indicator in active week
                        const isToday = day.isToday;

                        // Check if day has scheduled plans
                        const dayPlans = plans.filter((p) => p.dateKey === day.dateKey);
                        const hasPlans = dayPlans.length > 0;
                        const planDotColor = hasPlans
                          ? PLAN_CATEGORIES.find((c) => c.id === dayPlans[0].category)?.color || '#3b82f6'
                          : undefined;

                        return (
                          <div key={day.dateKey} className="relative group/day h-full w-full">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectDay(week, day.dateKey);
                              }}
                              onMouseEnter={() => onHoverDay(day, totalScore)}
                              style={cellStyle}
                              className={`year-week-day ${cellCls} ${
                                isToday
                                  ? 'year-today'
                                  : ''
                              }`}
                              aria-current={isToday ? 'date' : undefined}
                              aria-label={`${day.dateKey}: ${totalScore} activities, ${dayPlans.length} plans`}
                            >
                              {totalScore > 0 && <Check className="year-activity-mark" aria-hidden="true" />}
                            </button>

                            {/* Plan Dot Indicator */}
                            {hasPlans && (
                              <span
                                className="year-plan-mark absolute -top-0.5 left-1/2 -translate-x-1/2 pointer-events-none"
                                style={{ backgroundColor: planDotColor }}
                              />
                            )}

                            {/* Floating '+' badge on hover as seen in user reference */}
                            <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 opacity-0 group-hover/day:opacity-100 pointer-events-none transition-opacity z-20">
                              <div
                                className="h-4 w-4 rounded-full flex items-center justify-center font-medium text-xs leading-none"
                                style={{ backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)' }}
                              >
                                +
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * ─────────────────────────────────────────────────────────────
 * WeekDetailDrawer Component
 * Slides in from the right when a week or date is selected.
 * ──────────────────────────────────────────────────────────────
 */
function WeekDetailDrawer({
  week,
  side,
  allWeeks,
  habits,
  habitCompletions,
  weekFocusMap,
  plans,
  selectedYear,
  selectedPlanDayKey,
  onClose,
  onSelectWeek,
  onSelectPlanDayKey,
  onToggleHabit,
  onUpdateWeekFocus,
  onAddPlan,
  onDeletePlan,
}: {
  week: YearWeek;
  side: 'left' | 'right';
  allWeeks: YearWeek[];
  habits: Habit[];
  habitCompletions: Record<string, Record<string, boolean>>;
  weekFocusMap: Record<string, string>;
  plans: YearPlan[];
  selectedYear: number;
  selectedPlanDayKey: string;
  onClose: () => void;
  onSelectWeek: (w: YearWeek) => void;
  onSelectPlanDayKey: (dKey: string) => void;
  onToggleHabit: (habitId: string, dateKey: string) => void;
  onUpdateWeekFocus: (text: string) => void;
  onAddPlan: (title: string, dateKey: string, category: PlanCategory) => void;
  onDeletePlan: (planId: string) => void;
}) {
  const weekKey = `${selectedYear}-W${String(week.weekNumber).padStart(2, '0')}`;
  const [focusText, setFocusText] = useState(() => weekFocusMap[weekKey] || '');
  const [planTitle, setPlanTitle] = useState('');
  const [planCategory, setPlanCategory] = useState<PlanCategory>('work');

  // Keep local focus in sync if week changes
  useEffect(() => {
    setFocusText(weekFocusMap[weekKey] || '');
  }, [weekKey, weekFocusMap]);

  // Keyboard navigation & escape listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Find index of current week in allWeeks for < and > navigation
  const currentIndex = allWeeks.findIndex((w) => w.weekNumber === week.weekNumber);

  const handlePrevWeek = () => {
    if (currentIndex > 0) {
      onSelectWeek(allWeeks[currentIndex - 1]);
    }
  };

  const handleNextWeek = () => {
    if (currentIndex >= 0 && currentIndex < allWeeks.length - 1) {
      onSelectWeek(allWeeks[currentIndex + 1]);
    }
  };

  const handleAddPlanSubmit = () => {
    if (!planTitle.trim()) return;
    onAddPlan(planTitle.trim(), selectedPlanDayKey, planCategory);
    setPlanTitle('');
  };

  // Formatted day for "When:" label
  const activeDayInfo = week.days.find((d) => d.dateKey === selectedPlanDayKey) || week.days[0];
  const activeDayLabel = activeDayInfo.date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return (
    <>
      {/* Backdrop for mobile devices */}
      <div
        className="fixed inset-0 bg-black/50 z-40 lg:hidden"
        onClick={onClose}
      />

      {/* Slide-over Panel (Left for Q2/Q4, Right for Q1/Q3) */}
      <aside
        className={`apple-glass-sheet fixed top-0 h-screen w-full sm:w-[420px] 2xl:w-[460px] z-50 flex flex-col text-primary ${
          side === 'left'
            ? 'left-0 border-r'
            : 'right-0 border-l'
        }`}
        style={{ borderColor: 'var(--ca-border)' }}
      >
        {/* Top Header */}
        <div
          className="flex items-start justify-between p-5 pb-3 border-b shrink-0"
          style={{ borderColor: 'var(--ca-border)' }}
        >
          <div>
            <span className="text-xs font-mono font-medium text-muted tabular-nums">Week {week.weekNumber}</span>
            <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-primary mt-0.5">
              {formatWeekDateRange(week.startDate, week.endDate)}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 pt-1">
            <button
              type="button"
              onClick={handlePrevWeek}
              disabled={currentIndex <= 0}
              className="h-8 w-8 rounded-lg border border-[color:var(--ca-border)] flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition disabled:opacity-30 disabled:pointer-events-none"
              title="Previous week"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              onClick={handleNextWeek}
              disabled={currentIndex >= allWeeks.length - 1}
              className="h-8 w-8 rounded-lg border border-[color:var(--ca-border)] flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition disabled:opacity-30 disabled:pointer-events-none"
              title="Next week"
            >
              <ChevronRight size={16} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 w-8 rounded-lg border border-[color:var(--ca-border)] flex items-center justify-center text-muted hover:text-primary hover:bg-black/5 dark:hover:bg-white/5 transition"
              title="Close panel"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 1. Week focus */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted block">
              Week focus · shows on the board
            </label>
            <input
              type="text"
              value={focusText}
              onChange={(e) => {
                setFocusText(e.target.value);
                onUpdateWeekFocus(e.target.value);
              }}
              placeholder="What is this week about?"
              className="w-full px-4 py-2.5 rounded-xl border border-[color:var(--ca-border)] bg-[color:var(--ca-surface-muted)] text-sm text-primary placeholder:text-muted/70 focus:outline-hidden focus:border-[color:var(--ca-accent-solid)] transition"
            />
          </div>

          {/* 2. Habits this week */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted">Habits this week</span>
            </div>

            {/* Grid Header: M T W T F S S */}
            <div className="grid grid-cols-[1fr_repeat(7,26px)_36px] gap-1.5 items-center px-1 text-xs font-mono font-medium text-muted">
              <span />
              <span className="text-center">M</span>
              <span className="text-center">T</span>
              <span className="text-center">W</span>
              <span className="text-center">T</span>
              <span className="text-center">F</span>
              <span className="text-center">S</span>
              <span className="text-center">S</span>
              <span className="text-right" />
            </div>

            {/* Habit Rows */}
            <div className="space-y-2">
              {habits.map((habit) => {
                const habitColor = habit.color || '#10b981';
                const completedCount = week.days.filter((d) => habitCompletions[d.dateKey]?.[habit.id]).length;

                return (
                  <div
                    key={habit.id}
                    className="grid grid-cols-[1fr_repeat(7,26px)_36px] gap-1.5 items-center p-1.5 rounded-xl bg-[color:var(--ca-surface-muted)] border border-[color:var(--ca-border)] hover:border-[color:var(--ca-border-strong)] transition"
                  >
                    {/* Habit Name with color dot */}
                    <div className="flex items-center gap-2 min-w-0 pr-1">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: habitColor }}
                      />
                      <span className="text-xs font-medium text-primary truncate" title={habit.name}>
                        {habit.name}
                      </span>
                    </div>

                    {/* 7 Checkboxes for Mon-Sun */}
                    {week.days.map((day) => {
                      const isDone = Boolean(habitCompletions[day.dateKey]?.[habit.id]);
                      return (
                        <button
                          key={day.dateKey}
                          type="button"
                          onClick={() => onToggleHabit(habit.id, day.dateKey)}
                          className={`h-6.5 w-6.5 rounded-md flex items-center justify-center border transition cursor-pointer ${
                            isDone ? '' : 'bg-white dark:bg-white/[0.03] border-[color:var(--ca-border)]'
                          }`}
                          style={
                            isDone
                              ? { backgroundColor: habitColor, borderColor: habitColor }
                              : undefined
                          }
                          title={`${day.dateKey}: ${isDone ? 'Completed' : 'Click to complete'}`}
                        >
                          {isDone && <Check size={13} className="text-white stroke-[3]" />}
                        </button>
                      );
                    })}

                    {/* Score (e.g. 0/7) */}
                    <span className="text-right font-mono text-xs font-medium text-primary tabular-nums">
                      {completedCount}/7
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Add a plan Card */}
          <div className="rounded-xl border border-[color:var(--ca-border)] bg-[color:var(--ca-surface-muted)] p-4 space-y-3.5">
            <span className="text-xs font-medium text-muted block">Add a plan</span>

            <input
              type="text"
              value={planTitle}
              onChange={(e) => setPlanTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddPlanSubmit();
              }}
              placeholder="e.g. Dentist, Ship v2, Pune trip"
              className="w-full px-4 py-2.5 rounded-xl border border-[color:var(--ca-border)] bg-[color:var(--ca-surface)] text-sm text-primary placeholder:text-muted/70 focus:outline-hidden focus:border-[color:var(--ca-accent-solid)] transition-colors"
            />

            {/* When row */}
            <div className="flex items-center justify-between text-xs pt-0.5">
              <span className="text-muted">
                When: <strong className="text-primary font-medium">{activeDayLabel}</strong>
              </span>
              <span className="text-xs text-muted">Drag on the board for a range</span>
            </div>

            {/* Mon to Sun Pill Buttons */}
            <div className="grid grid-cols-7 gap-1">
              {week.days.map((day, idx) => {
                const isSelected = day.dateKey === selectedPlanDayKey;
                const dayName = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][idx];
                return (
                  <button
                    key={day.dateKey}
                    type="button"
                    onClick={() => onSelectPlanDayKey(day.dateKey)}
                    className={`py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      isSelected
                        ? 'font-semibold'
                        : 'border-[color:var(--ca-border)] bg-[color:var(--ca-surface)] text-muted hover:text-primary'
                    }`}
                    style={
                      isSelected
                        ? { backgroundColor: 'var(--ca-accent-solid)', color: 'var(--ca-accent-text)', borderColor: 'var(--ca-accent-solid)' }
                        : undefined
                    }
                  >
                    {dayName}
                  </button>
                );
              })}
            </div>

            {/* Category Pills */}
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {PLAN_CATEGORIES.map((cat) => {
                const isSelected = planCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setPlanCategory(cat.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                      isSelected
                        ? 'border-[color:var(--ca-border-strong)] bg-[color:var(--ca-surface-elevated)] text-primary ring-1 ring-[color:var(--ca-accent-solid)]/25'
                        : 'border-[color:var(--ca-border)] bg-[color:var(--ca-surface)] text-muted hover:text-primary'
                    }`}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: cat.color }} />
                    <span>{cat.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Submit button */}
            <button
              type="button"
              onClick={handleAddPlanSubmit}
              disabled={!planTitle.trim()}
              className="btn-primary apple-press w-full py-2.5 rounded-xl text-xs font-medium disabled:opacity-40 disabled:pointer-events-none"
            >
              Add plan
            </button>
          </div>

          {/* 4. Daily Breakdown List (Monday to Sunday) */}
          <div className="space-y-3 pt-2">
            {week.days.map((day, idx) => {
              const dayPlans = plans.filter((p) => p.dateKey === day.dateKey);
              const dayName = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][idx];
              const isToday = day.isToday;
              const isSelectedDay = day.dateKey === selectedPlanDayKey;

              return (
                <div
                  key={day.dateKey}
                  onClick={() => onSelectPlanDayKey(day.dateKey)}
                  className={`flex items-start gap-3 p-2 rounded-xl transition-colors cursor-pointer ${
                    isSelectedDay
                      ? 'bg-[color:var(--ca-surface-muted)] ring-1 ring-[color:var(--ca-border-strong)]'
                      : 'hover:bg-black/[0.03] dark:hover:bg-neutral-900/40'
                  }`}
                >
                  {/* Day Badge */}
                  <div
                    className={`w-11 h-12 rounded-xl flex flex-col items-center justify-center border font-mono shrink-0 transition-colors ${
                      isToday
                        ? 'border-amber-500/80 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                        : 'border-[color:var(--ca-border)] bg-[color:var(--ca-surface)] text-primary'
                    }`}
                  >
                    <span className="text-xs font-medium text-muted">{dayName}</span>
                    <span className="text-sm font-semibold tabular-nums">{day.dayOfMonth}</span>
                  </div>

                  {/* Right side content */}
                  <div className="flex-1 min-w-0 pt-0.5">
                    {dayPlans.length === 0 ? (
                      <div className="text-xs text-muted py-2.5">Nothing planned</div>
                    ) : (
                      <div className="space-y-1.5">
                        {dayPlans.map((p) => {
                          const catConfig = PLAN_CATEGORIES.find((c) => c.id === p.category);
                          const catColor = catConfig?.color || '#3b82f6';
                          return (
                            <div
                              key={p.id}
                              className="group flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-[color:var(--ca-border)] bg-[color:var(--ca-surface)] hover:border-[color:var(--ca-border-strong)] transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: catColor }} />
                                <span className="text-xs font-medium text-primary truncate">{p.title}</span>
                                <span
                                  className="text-xs px-1.5 py-0.5 rounded-full font-mono font-medium shrink-0"
                                  style={{ backgroundColor: `${catColor}20`, color: catColor }}
                                >
                                  {catConfig?.label}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onDeletePlan(p.id);
                                }}
                                className="opacity-0 group-hover:opacity-100 p-1 text-muted hover:text-rose-500 dark:hover:text-rose-400 transition"
                                title="Delete plan"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </>
  );
}
