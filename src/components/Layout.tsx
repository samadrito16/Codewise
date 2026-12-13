import { useEffect, useState, useMemo } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { X } from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useUi } from '../context/UiContext';
import { useAuth } from '../context/AuthContext';
import { useAi } from '../context/AiContext';
import { GlobalAiDrawer } from './ai/GlobalAiDrawer';
import { LiveCoachPanel } from './ai/LiveCoachPanel';
import { LiveCoachFloatingBar } from './ai/LiveCoachFloatingBar';
import TopNavbar from './TopNavbar';
import AccountMenu from './AccountMenu';
import CommandPalette from './CommandPalette';
import Footer from './Footer';
import { CodewiseMark } from './CodewiseLogo';
import SmoothScrollProvider from './SmoothScrollProvider';
import {
  getStoredActiveRound,
  saveStoredActiveRound,
  saveInterviewHistoryItem,
} from '../lib/interview/progress';
import { computeInterviewScorecard } from '../lib/interview/scoring';
import { ActiveInterviewRound } from '../types/interview';

const baseMobileItems = [
  ['/dashboard', 'Overview'],
  ['/year', 'Year Planner'],
  ['/mastery', 'Pattern Mastery'],
  ['/learning-paths', 'Learning Paths'],
  ['/editor', 'Code Editor'],
  ['/problems', 'Problems'],
  ['/daily-challenges', 'Daily Challenges'],
  ['/review', 'Code Review'],
  ['/projects', 'Projects'],
  ['/interview', 'Coding Round'],
  ['/resume', 'Resume Analyzer'],
  ['/mock-interview', 'Mock Interview'],
  ['/quick-interview', 'Quick Practice'],
  ['/contests', 'Contests'],
  ['/leaderboard', 'Leaderboard'],
  ['/settings', 'Settings'],
];

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const { announcement } = useUi();
  const { user, status } = useAuth();
  const isWorkspace = location.pathname.startsWith('/workspace');
  const isYearPlanner = location.pathname.startsWith('/year');
  const isEditor = location.pathname.startsWith('/editor');
  const isMasteryStudio = location.pathname.startsWith('/mastery/') && location.pathname !== '/mastery';
  const isReviewStudio = location.pathname.startsWith('/review/') && location.pathname !== '/review';
  const isInterviewStudio = location.pathname.startsWith('/interview/') && location.pathname !== '/interview';
  const isContestArena = location.pathname.startsWith('/contests/') && location.pathname !== '/contests';
  const isProjectWorkspace = location.pathname.startsWith('/projects/') && location.pathname !== '/projects';
  const isInterviewHub = location.pathname === '/interview';
  const isInterviewReport = location.pathname.startsWith('/mock-interview/report/');
  const isResumeAnalyzer = location.pathname === '/resume';
  const isFullWidthPage = isYearPlanner || isInterviewHub || isInterviewReport || location.pathname === '/mock-interview' || location.pathname === '/mock-interview/debrief' || isInterviewStudio || isContestArena || isResumeAnalyzer;
  const isWorkspaceLike =
    isWorkspace || isEditor || isMasteryStudio || isReviewStudio || isInterviewStudio || isContestArena || isProjectWorkspace;

  const isAuthRoute = ['/login', '/register', '/forgot-password', '/reset-password', '/verify-email'].some(
    (p) => location.pathname === p || location.pathname.startsWith(p + '/')
  );

  const currentRouteKey = isAuthRoute
    ? (location.state as { backgroundLocation?: { pathname: string } })?.backgroundLocation?.pathname || '/dashboard'
    : location.pathname;

  const mobileItems = useMemo(() => {
    if (user?.role === 'admin') {
      return [...baseMobileItems, ['/admin', 'Admin dashboard']];
    }
    return baseMobileItems;
  }, [user?.role]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [menuOpen]);

  // Proctored mock interview lockdown: auto-submit immediately when navigating away
  useEffect(() => {
    if (!isInterviewStudio) {
      const active = getStoredActiveRound();
      if (active && !active.isCompleted) {
        const finished: ActiveInterviewRound = {
          ...active,
          isCompleted: true,
          submittedAt: Date.now(),
          autoSubmitReason: 'Auto-submitted: Exited proctored interview room',
        };
        const scorecard = computeInterviewScorecard(finished);
        saveInterviewHistoryItem(scorecard);
        saveStoredActiveRound(null);
      }
    }
  }, [isInterviewStudio, location.pathname]);

  return (
    <SmoothScrollProvider>
      <div className={`app-shell ${isWorkspaceLike ? 'app-shell-workspace' : ''} flex min-h-screen flex-col`}>
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>

        {!isInterviewStudio && !isContestArena && (
          <TopNavbar onOpenMobileMenu={() => setMenuOpen(true)} />
        )}

        <MotionConfig reducedMotion="user">
          <AnimatePresence>
            {menuOpen && !isInterviewStudio && !isContestArena && (
              <div
                key="mobile-nav-drawer"
                className="fixed inset-0 z-50 md:hidden"
                role="dialog"
                aria-modal="true"
                aria-label="Mobile navigation"
              >
                <motion.button
                  type="button"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }}
                  exit={{ opacity: 0, transition: { duration: 0.14, ease: [0.22, 1, 0.36, 1] } }}
                  className="absolute inset-0 bg-black/45 backdrop-blur-[2px] dark:bg-black/60"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Close navigation overlay"
                />
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: 0, transition: { duration: 0.24, ease: [0.32, 0.72, 0, 1] } }}
                  exit={{ x: '-100%', transition: { duration: 0.18, ease: [0.32, 0.72, 0, 1] } }}
                  drag="x"
                  dragConstraints={{ left: -288, right: 0 }}
                  dragElastic={{ left: 0, right: 0.06 }}
                  onDragEnd={(_, info) => {
                    if (info.offset.x < -72 || info.velocity.x < -300) {
                      setMenuOpen(false);
                    }
                  }}
                  className="mobile-drawer apple-glass-sheet relative flex h-full w-72 flex-col justify-between touch-pan-y"
                >
                  <div className="overflow-y-auto px-4 py-6">
                    <button
                      type="button"
                      className="apple-press absolute right-3 top-4 z-10 rounded-lg p-2 text-muted hover:text-primary"
                      onClick={() => setMenuOpen(false)}
                      aria-label="Close menu"
                    >
                      <X size={16} strokeWidth={1.5} />
                    </button>
                    <div className="mb-6 flex items-center gap-2.5 px-2 font-display text-base font-medium text-primary">
                      <CodewiseMark size={24} />
                      <span>Codewise</span>
                    </div>
                    <nav aria-label="Mobile primary navigation" className="space-y-1">
                      {mobileItems.map(([to, label]) => (
                        <NavLink
                          key={to}
                          to={to}
                          onClick={() => setMenuOpen(false)}
                          className={() =>
                            `apple-press block rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                              location.pathname === to
                                ? 'nav-link-active'
                                : 'text-secondary hover:text-primary'
                            }`
                          }
                        >
                          {label}
                        </NavLink>
                      ))}
                    </nav>
                  </div>
                  <div className="border-t p-4" style={{ borderColor: 'var(--ca-border)' }}>
                    <div className="mb-3 flex items-center justify-between text-xs text-muted px-1">
                      <NavLink
                        to="/terms"
                        onClick={() => setMenuOpen(false)}
                        className="hover:text-primary transition-colors"
                      >
                        Terms
                      </NavLink>
                      <span>&middot;</span>
                      <NavLink
                        to="/privacy"
                        onClick={() => setMenuOpen(false)}
                        className="hover:text-primary transition-colors"
                      >
                        Privacy
                      </NavLink>
                    </div>
                    {status === 'loading' ? (
                      <div className="mobile-account-loading" role="status">Restoring your account…</div>
                    ) : (
                      <AccountMenu variant="mobile" onAction={() => setMenuOpen(false)} />
                    )}
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </MotionConfig>

        <div className={`flex flex-1 flex-col ${isWorkspaceLike ? 'workspace-app-main' : ''}`}>
          <main
            id="main-content"
            tabIndex={-1}
            className={
              isWorkspaceLike
                ? `${isInterviewStudio || isContestArena ? 'h-screen' : 'h-[calc(100vh-56px)]'} ${isContestArena ? 'overflow-y-auto' : isMasteryStudio ? 'overflow-y-auto lg:overflow-hidden' : 'overflow-hidden'} workspace-route-main w-full p-0 m-0`
                : isFullWidthPage
                ? 'w-full max-w-none flex-1 px-4 sm:px-6 lg:px-8 pb-12 pt-4'
                : 'mx-auto w-full max-w-[1440px] flex-1 px-4 pb-12 pt-6 sm:px-6 lg:px-8'
            }
          >
            {isWorkspaceLike ? (
              <Outlet />
            ) : (
              <div key={currentRouteKey} className="page-enter w-full">
                <Outlet />
              </div>
            )}
          </main>
          {!isWorkspaceLike && <Footer />}
        </div>

        {!isInterviewStudio && !isContestArena && <CommandPalette />}
        {!isAuthRoute && <GlobalAiControls />}
        <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </div>
    </SmoothScrollProvider>
  );
}

function GlobalAiControls() {
  const { drawerAvailable, drawerOpen, openDrawer, liveCoach } = useAi();
  const { commandPaletteOpen, closeCommandPalette } = useUi();
  useEffect(() => {
    if (!drawerAvailable || drawerOpen || liveCoach.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || !(event.ctrlKey || event.metaKey)
        || !event.shiftKey || event.altKey || event.code !== 'KeyA') return;
      event.preventDefault();
      if (commandPaletteOpen) closeCommandPalette();
      openDrawer();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerAvailable, drawerOpen, commandPaletteOpen, closeCommandPalette, openDrawer, liveCoach.open]);
  return <>
    {drawerAvailable && <GlobalAiDrawer />}
    <LiveCoachPanel />
    <LiveCoachFloatingBar />
  </>;
}
