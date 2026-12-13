import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Brain,
  CheckCircle2,
  Code2,
  CornerDownLeft,
  FileText,
  Flame,
  Layers,
  LayoutDashboard,
  Map,
  MessageSquare,
  Moon,
  Play,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
  Terminal,
  Timer,
  Trophy,
  UserRound,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useUi } from '../context/UiContext';
import { useAi } from '../context/AiContext';
import { useLearningPaths, useProblems } from '../hooks/useDataServices';
import EmptyState from './ui/EmptyState';

type CommandGroup = 'Quick actions' | 'Navigation' | 'Problems' | 'Learning paths';
type CategoryFilter = 'all' | CommandGroup;

const CATEGORY_TABS: { id: CategoryFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'Quick actions', label: 'Actions' },
  { id: 'Navigation', label: 'Pages' },
  { id: 'Problems', label: 'Problems' },
  { id: 'Learning paths', label: 'Paths' },
];

interface CommandItem {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle: string;
  keywords: string;
  icon: ReactNode;
  badge?: string;
  badgeTone?: 'easy' | 'medium' | 'hard' | 'solved' | 'neutral';
  onSelect: () => void;
}

const GROUP_ORDER: CommandGroup[] = ['Quick actions', 'Navigation', 'Problems', 'Learning paths'];

export default function CommandPalette() {
  const { drawerAvailable, openDrawer, liveCoach, workspaceContext, isProctoredRoute } = useAi();
  const { solvedIds, theme, setTheme } = useApp();
  const { data: problems } = useProblems();
  const { data: learningPaths } = useLearningPaths();
  const { commandPaletteOpen, closeCommandPalette, requestNavigate, announce } = useUi();

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const listboxId = useId();
  const titleId = useId();

  useEffect(() => {
    if (!commandPaletteOpen) return undefined;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setCategory('all');
    setActiveIndex(0);
    const focusTimer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 0);
    return () => {
      window.clearTimeout(focusTimer);
      previousFocusRef.current?.focus();
    };
  }, [commandPaletteOpen]);

  const allItems = useMemo<CommandItem[]>(() => {
    const nextUnsolved = problems.find((item) => !solvedIds.includes(item.id)) ?? problems[0];

    const quickActions: CommandItem[] = [
      ...(drawerAvailable && !isProctoredRoute ? [
        ...(workspaceContext?.title ? [{
          id: 'action-ai-context-problem',
          group: 'Quick actions' as const,
          title: `Ask Codewise AI about ${workspaceContext.title}`,
          subtitle: `Context-aware coaching${workspaceContext.language ? ` · ${workspaceContext.language}` : ''}`,
          keywords: `Codewise ai ask explain ${workspaceContext.title} ${workspaceContext.language ?? ''}`,
          icon: <MessageSquare size={16} strokeWidth={1.5} />,
          badge: 'Context',
          badgeTone: 'neutral' as const,
          onSelect: () => {
            closeCommandPalette();
            openDrawer({
              mode: 'concept',
              question: `Explain the key invariant or approach for ${workspaceContext.title}`,
              study: {
                title: workspaceContext.title!,
                summary: [workspaceContext.language && `Language: ${workspaceContext.language}`, workspaceContext.result].filter(Boolean).join('\n'),
              },
            });
          },
        }] : []),
        {
          id: 'action-ai-live-coach',
          group: 'Quick actions' as const,
          title: 'Open Live Voice & Screen Coach',
          subtitle: 'Real-time voice pair-coding assistant (Alt+Shift+L)',
          keywords: 'live voice coach screen share microphone gemini',
          icon: <Brain size={16} strokeWidth={1.5} />,
          badge: 'Live',
          badgeTone: 'neutral' as const,
          onSelect: () => { closeCommandPalette(); liveCoach?.show(); },
        },
        {
          id: 'action-ai-brain',
          group: 'Quick actions' as const,
          title: 'Open Adaptive Skill Brain',
          subtitle: 'Topic readiness radar, failure patterns, and Year Planner sync',
          keywords: 'adaptive skill brain readiness radar weakness analytics',
          icon: <BarChart3 size={16} strokeWidth={1.5} />,
          onSelect: () => { closeCommandPalette(); requestNavigate('/progress'); },
        },
        ...([
          ['concept', 'Ask AI about a concept', 'Get a short explanation of a programming concept'],
        ] as const).map(([mode, title, subtitle]): CommandItem => ({
          id: 'action-ai-' + mode,
          group: 'Quick actions',
          title,
          subtitle,
          keywords: 'Codewise ai assistant coach faq help concept',
          icon: <MessageSquare size={16} strokeWidth={1.5} />,
          onSelect: () => { closeCommandPalette(); openDrawer({ mode }); },
        })),
      ] : []),
      {
        id: 'action-toggle-theme',
        group: 'Quick actions',
        title: `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`,
        subtitle: 'Toggle display theme across Codewise',
        keywords: 'theme dark light mode appearance',
        icon: theme === 'dark' ? <Sun size={16} strokeWidth={1.5} /> : <Moon size={16} strokeWidth={1.5} />,
        badge: theme === 'dark' ? 'Dark' : 'Light',
        badgeTone: 'neutral',
        onSelect: () => {
          const next = theme === 'dark' ? 'light' : 'dark';
          setTheme(next);
          announce(`Switched to ${next} mode`);
          closeCommandPalette();
        },
      },
      {
        id: 'action-today-daily',
        group: 'Quick actions' as const,
        title: 'Open today’s daily challenge',
        subtitle: 'Jump straight into today’s scheduled workspace problem',
        keywords: 'daily challenge today streak',
        icon: <Flame size={16} strokeWidth={1.5} />,
        badge: 'Today',
        badgeTone: 'neutral' as const,
        onSelect: () => {
          closeCommandPalette();
          requestNavigate('/daily-challenges');
        },
      },
      ...(nextUnsolved ? [{
        id: 'action-next-unsolved',
        group: 'Quick actions' as const,
        title: `Practice next unsolved: ${nextUnsolved.title}`,
        subtitle: `${nextUnsolved.difficulty} · ${nextUnsolved.topics.slice(0, 2).join(', ')}`,
        keywords: `next unsolved practice random ${nextUnsolved.title} ${nextUnsolved.topics.join(' ')}`,
        icon: <Play size={16} strokeWidth={1.5} />,
        badge: nextUnsolved.difficulty,
        badgeTone: (nextUnsolved.difficulty === 'Easy' ? 'easy' : nextUnsolved.difficulty === 'Medium' ? 'medium' : 'hard') as CommandItem['badgeTone'],
        onSelect: () => {
          closeCommandPalette();
          requestNavigate(`/workspace/${nextUnsolved.id}`);
        },
      }] : []),
    ];

    const navItems: CommandItem[] = [
      { path: '/dashboard', title: 'Overview', subtitle: 'Dashboard, recommendations, and recent sessions', keywords: 'home dashboard overview', icon: <LayoutDashboard size={16} strokeWidth={1.5} /> },
      { path: '/mastery', title: 'Pattern Mastery', subtitle: 'Master the 5 core patterns through active blueprint recall', keywords: 'pattern mastery blueprints triggers subgoals recall two pointers sliding window', icon: <Layers size={16} strokeWidth={1.5} /> },
      { path: '/learning-paths', title: 'Learning paths', subtitle: 'Structured DSA roadmaps', keywords: 'roadmap curriculum modules paths', icon: <Map size={16} strokeWidth={1.5} /> },
      { path: '/editor', title: 'Code Editor', subtitle: 'Multi-language scratchpad and playground', keywords: 'editor scratchpad personal playground code editor', icon: <Terminal size={16} strokeWidth={1.5} /> },
      { path: '/problems?filter=review_due', title: 'Spaced Repetition Reviews', subtitle: 'Review problems scheduled at 3, 7, and 21 day intervals', keywords: 'spaced repetition review failed slow retention leitner', icon: <Brain size={16} strokeWidth={1.5} /> },
      { path: '/interview', title: 'Coding Round', subtitle: 'Simulate 45-min live technical coding rounds', keywords: 'coding round interview mock technical faang timer contest', icon: <Timer size={16} strokeWidth={1.5} /> },
      { path: '/mock-interview', title: 'Mock Interview', subtitle: 'Live voice resume and profile interview', keywords: 'live mock interview resume github linkedin voice', icon: <MessageSquare size={16} strokeWidth={1.5} /> },
      { path: '/problems', title: 'Problems', subtitle: 'Search, filter, bookmark, and organize problems', keywords: 'library questions dsa list', icon: <Code2 size={16} strokeWidth={1.5} /> },
      { path: '/projects', title: 'DSA Projects', subtitle: 'Build 33 practical data-structure & algorithm systems', keywords: 'projects dsa snake sorting maze huffman url shortener autocomplete', icon: <Layers size={16} strokeWidth={1.5} /> },
      { path: `/workspace/${problems[0]?.id ?? 'two-sum'}`, title: 'Problem Workspace', subtitle: 'Open the interactive problem solving workspace', keywords: 'workspace monaco ide code editor', icon: <Code2 size={16} strokeWidth={1.5} /> },
      { path: '/daily-challenges', title: 'Daily challenges', subtitle: 'Today’s daily pick and recent history', keywords: 'daily streak challenge', icon: <Flame size={16} strokeWidth={1.5} /> },
      { path: '/progress', title: 'Your progress', subtitle: 'Heatmap, topic mastery, weekly summaries, achievements', keywords: 'analytics stats progress heatmap achievements', icon: <BarChart3 size={16} strokeWidth={1.5} /> },
      { path: '/profile', title: 'Profile', subtitle: 'Edit display name, bio, and avatar', keywords: 'profile bio avatar account', icon: <UserRound size={16} strokeWidth={1.5} /> },
      { path: '/contests', title: 'Weekly Contests', subtitle: 'Competitive rounds, problem sets, and campus scoreboards', keywords: 'contest weekly arena competition campus cup', icon: <Trophy size={16} strokeWidth={1.5} /> },
      { path: '/leaderboard', title: 'Leaderboard', subtitle: 'Compare standings in the arena and Campus Cup', keywords: 'rank leaderboard top performers campus cup colleges', icon: <Trophy size={16} strokeWidth={1.5} /> },
      { path: '/settings', title: 'Settings', subtitle: 'Theme mode, color palettes, and preferences', keywords: 'preferences palette appearance settings', icon: <Settings size={16} strokeWidth={1.5} /> },
      { path: '/terms', title: 'Terms of Service', subtitle: 'Developer agreement, sandbox rules, and acceptable use', keywords: 'terms legal service acceptable use agreement rules sandbox', icon: <FileText size={16} strokeWidth={1.5} /> },
      { path: '/privacy', title: 'Privacy Policy', subtitle: 'Data protection, cookies, subprocessors, and user rights', keywords: 'privacy policy gdpr ccpa cookies data protection security', icon: <Shield size={16} strokeWidth={1.5} /> },
      { path: '/admin', title: 'Admin dashboard', subtitle: 'Create, edit, import, and export questions', keywords: 'admin editor import export json', icon: <ShieldCheck size={16} strokeWidth={1.5} /> },
    ].map((item) => ({
      id: `nav-${item.path}`,
      group: 'Navigation' as const,
      title: item.title,
      subtitle: item.subtitle,
      keywords: item.keywords,
      icon: item.icon,
      onSelect: () => {
        closeCommandPalette();
        requestNavigate(item.path);
      },
    }));

    const problemItems: CommandItem[] = problems.map((problem) => {
      const isSolved = solvedIds.includes(problem.id);
      return {
        id: `problem-${problem.id}`,
        group: 'Problems' as const,
        title: problem.title,
        subtitle: `${problem.topics.slice(0, 3).join(' · ')}${problem.acceptance && problem.acceptance !== '—' && problem.acceptance !== '0%' ? ` · ${problem.acceptance} acceptance` : ''}`,
        keywords: `${problem.id} ${problem.title} ${problem.difficulty} ${problem.topics.join(' ')} ${problem.description}`,
        icon: isSolved ? <CheckCircle2 size={16} strokeWidth={1.5} className="text-emerald-500" /> : <Code2 size={16} strokeWidth={1.5} />,
        badge: problem.difficulty,
        badgeTone: problem.difficulty === 'Easy' ? 'easy' : problem.difficulty === 'Medium' ? 'medium' : 'hard',
        onSelect: () => {
          closeCommandPalette();
          requestNavigate(`/workspace/${problem.id}`);
        },
      };
    });

    const pathItems: CommandItem[] = learningPaths.map((path) => ({
      id: `path-${path.id}`,
      group: 'Learning paths' as const,
      title: path.title,
      subtitle: `${path.modules.length} modules · ${path.topics.slice(0, 3).join(', ')}`,
      keywords: `path roadmap ${path.title} ${path.topics.join(' ')} ${path.subtitle} ${path.description}`,
      icon: <Map size={16} strokeWidth={1.5} />,
      badge: `Path ${String(path.order).padStart(2, '0')}`,
      badgeTone: 'neutral',
      onSelect: () => {
        closeCommandPalette();
        requestNavigate(`/learning-paths/${path.id}`);
      },
    }));

    return [...quickActions, ...navItems, ...problemItems, ...pathItems];
  }, [announce, closeCommandPalette, drawerAvailable, learningPaths, openDrawer, problems, requestNavigate, setTheme, solvedIds, theme]);

  const filteredItems = useMemo(() => {
    const pool = category === 'all' ? allItems : allItems.filter((item) => item.group === category);
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) {
      if (category !== 'all') {
        return category === 'Problems' ? pool.slice(0, 12) : pool;
      }
      const quick = pool.filter((item) => item.group === 'Quick actions');
      const nav = pool.filter((item) => item.group === 'Navigation');
      const topProblems = pool.filter((item) => item.group === 'Problems').slice(0, 6);
      return [...quick, ...nav, ...topProblems];
    }
    return pool.filter((item) => {
      const haystack = `${item.title} ${item.subtitle} ${item.keywords}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [allItems, category, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [category, query]);

  useEffect(() => {
    if (!commandPaletteOpen || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, commandPaletteOpen, filteredItems.length]);

  if (!commandPaletteOpen) return null;

  const safeIndex = filteredItems.length ? Math.min(activeIndex, filteredItems.length - 1) : -1;
  const activeItem = safeIndex >= 0 ? filteredItems[safeIndex] : null;

  const grouped = GROUP_ORDER
    .map((group) => ({
      group,
      items: filteredItems
        .map((item, flatIndex) => ({ item, flatIndex }))
        .filter(({ item }) => item.group === group),
    }))
    .filter((section) => section.items.length > 0);

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCommandPalette();
      return;
    }
    if (!filteredItems.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filteredItems.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setActiveIndex(filteredItems.length - 1);
    } else if (event.key === 'Enter' && activeItem) {
      event.preventDefault();
      activeItem.onSelect();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-16 sm:pt-20 backdrop-blur-[3px] dark:bg-black/60"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeCommandPalette();
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="apple-glass-sheet command-palette-panel flex max-h-[76vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl"
      >
        <h2 id={titleId} className="sr-only">Command palette</h2>
        <div className="apple-sheet-chrome border-b" style={{ borderColor: 'var(--ca-border)' }}>
          <div className="flex items-center gap-3 px-4 py-3">
            <Search size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />
            <input
              ref={inputRef}
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={listboxId}
              aria-activedescendant={activeItem ? `cmd-opt-${activeItem.id}` : undefined}
              aria-label="Search pages, problems, learning paths, or actions"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search pages, problems, paths, or actions"
              className="min-w-0 flex-1 bg-transparent text-sm text-primary placeholder:text-muted focus:outline-hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search query"
                className="apple-press rounded-lg p-1 text-muted transition-colors hover:text-primary"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            )}
            <kbd aria-hidden="true" className="ca-kbd hidden sm:inline-flex">⌘K</kbd>
            <button
              type="button"
              onClick={closeCommandPalette}
              aria-label="Close command palette"
              className="ca-kbd apple-press transition-colors hover:text-primary"
            >
              Esc
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Filter results by category"
            className="flex items-center gap-1 overflow-x-auto px-4 pb-2.5"
            onKeyDown={(event) => {
              if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
              event.preventDefault();
              event.stopPropagation();
              const idx = CATEGORY_TABS.findIndex((t) => t.id === category);
              const nextIdx = event.key === 'ArrowRight'
                ? (idx + 1) % CATEGORY_TABS.length
                : (idx - 1 + CATEGORY_TABS.length) % CATEGORY_TABS.length;
              setCategory(CATEGORY_TABS[nextIdx].id);
            }}
          >
            {CATEGORY_TABS.map((tab) => {
              const selected = category === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setCategory(tab.id);
                    inputRef.current?.focus();
                  }}
                  className={`apple-press rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    selected
                      ? 'bg-[var(--ca-surface)] text-primary shadow-2xs border border-[var(--ca-border)]'
                      : 'text-muted hover:text-primary border border-transparent'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Command palette results"
          className="flex-1 overflow-y-auto p-2"
        >
          {grouped.length ? (
            <div className="space-y-4">
              {grouped.map((section) => (
                <div key={section.group}>
                  <p className="px-3 py-1 text-xs font-medium text-muted">
                    {section.group}
                  </p>
                  <div className="space-y-1">
                    {section.items.map(({ item, flatIndex }) => {
                      const isActive = flatIndex === safeIndex;
                      return (
                        <button
                          key={item.id}
                          id={`cmd-opt-${item.id}`}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          data-active={isActive}
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={item.onSelect}
                          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors ${isActive ? 'cmd-item-active' : 'hover:bg-black/5 dark:hover:bg-white/5'}`}
                        >
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center text-muted" aria-hidden="true">
                            {item.icon}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-primary">{item.title}</span>
                          </span>
                          {isActive && <CornerDownLeft size={14} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              compact
              icon={<Search size={16} strokeWidth={1.5} />}
              title={`No matches for "${query}"`}
              description="Try searching by problem title, topic, difficulty, or page name"
              action={
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="btn-secondary text-xs"
                >
                  Clear search
                </button>
              }
            />
          )}
        </div>

      </div>
    </div>
  );
}
