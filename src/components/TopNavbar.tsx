import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  ChevronDown,
  CalendarDays,
  Code2,
  Compass,
  Crown,
  FileText,
  Flame,
  FolderGit2,
  Layers,
  Map,
  Mic,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Sparkles,
  Settings,
  ShieldCheck,
  Sun,
  Terminal,
  Timer,
  Trophy,
  type LucideIcon,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useUi } from '../context/UiContext';
import { useAuth } from '../context/AuthContext';
import { useAi } from '../context/AiContext';
import { useApp } from '../context/AppContext';
import { toggleAiAutocompletePreference } from '../hooks/useEditorPreferences';
import { getLenis } from '../lib/smoothScroll';
import AccountMenu from './AccountMenu';
import { CodewiseMark } from './CodewiseLogo';

type NavDropdown = 'learn' | 'practice' | 'prep' | 'compete' | null;

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

interface NavDropdownItem {
  to: string;
  title: string;
  description: string;
  icon: LucideIcon;
  badge?: string;
}

interface NavDropdownGroup {
  id: Exclude<NavDropdown, null>;
  label: string;
  widthClass: string;
  activePrefixes: string[];
  items: NavDropdownItem[];
}

const NAV_GROUPS: NavDropdownGroup[] = [
  {
    id: 'learn',
    label: 'Learn',
    widthClass: 'w-64',
    activePrefixes: ['/mastery', '/learning-paths', '/editor'],
    items: [
      { to: '/mastery', title: 'Pattern Mastery', description: 'Algorithmic mental models', icon: Layers },
      { to: '/learning-paths', title: 'Learning Paths', description: 'Step-by-step DSA tracks', icon: Map },
      { to: '/editor', title: 'Code Editor', description: 'Multi-language scratchpad', icon: Terminal },
    ],
  },
  {
    id: 'practice',
    label: 'Practice',
    widthClass: 'w-64',
    activePrefixes: ['/problems', '/daily-challenges', '/review', '/workspace', '/projects'],
    items: [
      { to: '/problems', title: 'Problems', description: 'All practice problems', icon: Code2 },
      { to: '/daily-challenges', title: 'Daily Challenges', description: 'Daily curated exercises', icon: Flame },
      { to: '/review', title: 'Code Review', description: 'Patch broken repos and tests', icon: Search },
      { to: '/projects', title: 'Projects', description: '33 guided DSA builds', icon: FolderGit2 },
    ],
  },
  {
    id: 'prep',
    label: 'Prep',
    widthClass: 'w-64',
    activePrefixes: ['/interview', '/resume', '/mock-interview', '/quick-interview'],
    items: [
      { to: '/resume', title: 'Resume Analyzer', description: 'ATS check, rewrites, JD match', icon: FileText },
      { to: '/mock-interview', title: 'Mock Interview', description: 'Live company-style interview simulations', icon: MessageSquare },
      { to: '/quick-interview', title: 'Quick Practice', description: '5-minute text walkthrough with Priya', icon: Mic },
      { to: '/interview', title: 'Coding Round', description: 'Timed proctored coding rounds', icon: Timer },
    ],
  },
  {
    id: 'compete',
    label: 'Compete',
    widthClass: 'w-60',
    activePrefixes: ['/contests', '/leaderboard'],
    items: [
      { to: '/contests', title: 'Contests', description: 'Weekly proctored rounds', icon: Trophy },
      { to: '/leaderboard', title: 'Leaderboard', description: 'Global coder standings', icon: Crown },
    ],
  },
];

interface TopNavbarProps {
  onOpenMobileMenu?: () => void;
}

function handleMenuKeyNavigation(
  event: ReactKeyboardEvent<HTMLElement>,
  onClose: () => void,
) {
  const menu = event.currentTarget;
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  if (!items.length) return;
  const currentIndex = items.indexOf(document.activeElement as HTMLElement);

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    items[(currentIndex + 1) % items.length].focus();
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    items[(currentIndex - 1 + items.length) % items.length].focus();
  } else if (event.key === 'Home') {
    event.preventDefault();
    items[0].focus();
  } else if (event.key === 'End') {
    event.preventDefault();
    items[items.length - 1].focus();
  } else if (event.key === 'Escape') {
    event.preventDefault();
    onClose();
  }
}

export default function TopNavbar({ onOpenMobileMenu }: TopNavbarProps) {
  const location = useLocation();
  const { openCommandPalette } = useUi();
  const { user, status } = useAuth();
  const { drawerAvailable, openDrawer, liveCoach } = useAi();
  const { theme, setTheme } = useApp();

  const [openMenu, setOpenMenu] = useState<NavDropdown>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [overviewActive, setOverviewActive] = useState(false);

  const navContainerRef = useRef<HTMLElement>(null);
  const triggerRefs = useRef<Partial<Record<Exclude<NavDropdown, null>, HTMLButtonElement | null>>>({});
  const menuRefs = useRef<Partial<Record<Exclude<NavDropdown, null>, HTMLDivElement | null>>>({});

  useEffect(() => {
    const handleScroll = () => {
      const scrollY = window.scrollY || document.documentElement.scrollTop || 0;
      setIsScrolled(scrollY > 2);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });

    const lenis = getLenis();
    if (lenis) {
      lenis.on('scroll', handleScroll);
    }

    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (lenis) {
        lenis.off('scroll', handleScroll);
      }
    };
  }, [location.pathname]);

  useEffect(() => {
    setOpenMenu(null);
    if (location.pathname !== '/dashboard' && location.pathname !== '/') {
      setOverviewActive(false);
    }
  }, [location.pathname]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (navContainerRef.current && !navContainerRef.current.contains(target)) {
        setOpenMenu(null);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenMenu((prev) => {
          if (prev) {
            window.requestAnimationFrame(() => triggerRefs.current[prev]?.focus());
          }
          return null;
        });
      }
    }

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (drawerAvailable && !event.repeat && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyL') {
        event.preventDefault();
        liveCoach.show();
      } else if (!event.repeat && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyI') {
        event.preventDefault();
        toggleAiAutocompletePreference();
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [drawerAvailable, liveCoach]);

  function closeAndFocusTrigger(id: Exclude<NavDropdown, null>) {
    setOpenMenu(null);
    triggerRefs.current[id]?.focus();
  }

  function openAndFocusFirst(id: Exclude<NavDropdown, null>) {
    setOpenMenu(id);
    window.requestAnimationFrame(() => {
      menuRefs.current[id]?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
  }

  const isDashboard = location.pathname === '/' || location.pathname === '/dashboard';
  const isYearPlanner = location.pathname.startsWith('/year');
  const isFullWidthNav =
    isYearPlanner ||
    location.pathname.startsWith('/interview');

  return (
    <MotionConfig reducedMotion="user">
      <header className={`top-navbar-root ${isScrolled ? 'is-scrolled' : ''}`}>
        <div
          className={`mx-auto flex h-14 w-full ${
            isFullWidthNav ? 'max-w-none px-4 sm:px-6 lg:px-8' : 'max-w-[1440px] px-4 sm:px-6 lg:px-8'
          } items-center justify-between`}
        >
          {/* Left Side: Brand & Navigation */}
          <div className="flex items-center gap-4 sm:gap-6">
            <NavLink
              to="/dashboard"
              onClick={() => setOverviewActive(true)}
              className="apple-press flex items-center gap-2.5 transition-opacity hover:opacity-85 shrink-0"
              aria-label="Codewise home"
            >
              <CodewiseMark size={24} className="shrink-0" />
              <span className="font-display text-base font-medium tracking-tight text-primary">
                Codewise
              </span>
            </NavLink>

            {/* Desktop Nav Items */}
            <nav ref={navContainerRef} aria-label="Main navigation" className="hidden md:flex items-center gap-1">
              <NavLink
                to="/dashboard"
                onClick={() => setOverviewActive(true)}
                className={() =>
                  `top-nav-box ${
                    (overviewActive || location.pathname === '/dashboard' || location.pathname === '/')
                      ? 'top-nav-box-active'
                      : ''
                  }`
                }
              >
                Overview
              </NavLink>

              <NavLink
                to="/year"
                className={({ isActive }) =>
                  `top-nav-box ${isActive ? 'top-nav-box-active' : ''}`
                }
                aria-label="Year Planner"
                title="Year Planner"
              >
                <CalendarDays size={15} strokeWidth={1.5} />
                <span>Year</span>
              </NavLink>

              {NAV_GROUPS.map((group) => {
                const isOpen = openMenu === group.id;
                const isRouteActive = group.activePrefixes.some((prefix) => location.pathname.startsWith(prefix));
                return (
                  <div key={group.id} className="relative">
                    <button
                      ref={(el) => { triggerRefs.current[group.id] = el; }}
                      type="button"
                      onClick={() => setOpenMenu((prev) => (prev === group.id ? null : group.id))}
                      onPointerEnter={(event) => {
                        if (event.pointerType !== 'touch' && openMenu && openMenu !== group.id) {
                          setOpenMenu(group.id);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowDown') {
                          event.preventDefault();
                          openAndFocusFirst(group.id);
                        }
                      }}
                      aria-expanded={isOpen}
                      aria-haspopup="menu"
                      className={`top-nav-box ${isRouteActive || isOpen ? 'top-nav-box-active' : ''}`}
                    >
                      <span>{group.label}</span>
                      <ChevronDown
                        size={14}
                        strokeWidth={1.5}
                        className={`transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
                      />
                    </button>

                    <AnimatePresence>
                      {isOpen && (
                        <motion.div
                          ref={(el) => { menuRefs.current[group.id] = el; }}
                          key={`nav-menu-${group.id}`}
                          initial={{ opacity: 0, y: -4, scale: 0.97 }}
                          animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.16, ease: EASE_OUT } }}
                          exit={{ opacity: 0, y: -3, scale: 0.97, transition: { duration: 0.11, ease: EASE_OUT } }}
                          style={{ transformOrigin: 'top left' }}
                          onKeyDown={(event) => handleMenuKeyNavigation(event, () => closeAndFocusTrigger(group.id))}
                          className={`ca-glass-menu absolute left-0 top-full mt-2 ${group.widthClass} rounded-xl p-1.5 z-50`}
                          role="menu"
                          aria-label={`${group.label} menu`}
                        >
                          {group.items.map((item) => {
                            const Icon = item.icon;
                            return (
                              <NavLink
                                key={item.to}
                                to={item.to}
                                onClick={() => setOpenMenu(null)}
                                className={({ isActive }) =>
                                  `top-dropdown-item ${isActive ? 'top-dropdown-item-active' : ''}`
                                }
                                role="menuitem"
                              >
                                <Icon size={16} strokeWidth={1.5} className="shrink-0 text-muted" />
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-medium text-sm text-primary">{item.title}</span>
                                    {item.badge && (
                                      <span className="font-mono text-xs text-muted">{item.badge}</span>
                                    )}
                                  </div>
                                  <div className="text-xs text-muted">{item.description}</div>
                                </div>
                              </NavLink>
                            );
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}

              {!isDashboard && user?.role === 'admin' && (
                <NavLink
                  to="/admin"
                  className={({ isActive }) =>
                    `top-nav-box ${isActive ? 'top-nav-box-active' : ''}`
                  }
                >
                  <ShieldCheck size={16} strokeWidth={1.5} className="text-muted" />
                  <span>Admin</span>
                </NavLink>
              )}
            </nav>
          </div>

          {/* Right Side: Search, Theme, AI, Settings & Account */}
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={openCommandPalette}
              className="top-nav-icon-btn apple-press inline-flex"
              aria-label="Search problems and commands (Ctrl+K)"
              title="Search (Ctrl+K)"
            >
              <Search size={16} strokeWidth={1.5} />
            </button>

            <button
              type="button"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              className="top-nav-icon-btn apple-press inline-flex"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
            >
              {theme === 'dark' ? (
                <Sun size={16} strokeWidth={1.6} className="transition-transform duration-200" />
              ) : (
                <Moon size={16} strokeWidth={1.6} className="transition-transform duration-200" />
              )}
            </button>

            {drawerAvailable ? (isDashboard ? (
              <button
                type="button"
                onClick={() => openDrawer()}
                className="top-nav-icon-btn apple-press relative inline-flex"
                aria-label={liveCoach.phase === 'ready' ? 'Open Codewise AI, Live Coach active' : 'Open Codewise AI'}
                title="Codewise AI (Ctrl+Shift+A · Live: Alt+Shift+L)"
              >
                <Sparkles size={17} strokeWidth={1.7} />
                {liveCoach.phase === 'ready' && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openDrawer()}
                className="apple-press inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium text-primary transition-colors hover:bg-[var(--ca-surface-muted)]"
                style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
                aria-label="Open Codewise AI (Shift+Cmd+A)"
                title="Codewise AI (Ctrl+Shift+A · Live: Alt+Shift+L)"
              >
                <span className="relative inline-flex">
                  <Sparkles size={16} strokeWidth={1.7} className="text-muted" />
                  {liveCoach.phase === 'ready' && <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />}
                </span>
                <span>Codewise AI</span>
                <kbd aria-hidden="true" className="ca-kbd hidden lg:inline-flex text-xs opacity-70">⌘⇧A</kbd>
              </button>
            )) : status === 'loading' ? (
              <span className="top-nav-icon-btn inline-flex" aria-hidden="true">
                <Sparkles size={17} strokeWidth={1.7} />
              </span>
            ) : null}

            <NavLink
              to="/settings"
              className={({ isActive }) =>
                `top-nav-icon-btn apple-press inline-flex ${isActive ? 'bg-[var(--ca-surface-muted)] text-primary' : ''}`
              }
              aria-label="Open settings"
              title="Settings"
            >
              <Settings size={16} strokeWidth={1.5} />
            </NavLink>

            {user ? (
              <AccountMenu variant="topbar" />
            ) : status === 'loading' ? (
              <span className="top-nav-account-loading" aria-hidden="true" />
            ) : (
              <NavLink
                to="/login"
                state={{ backgroundLocation: location }}
                className="btn-primary h-8 px-3 text-xs font-medium rounded-lg flex items-center gap-1.5"
              >
                <span>Sign in</span>
              </NavLink>
            )}

            <button
              type="button"
              onClick={onOpenMobileMenu}
              className="top-nav-icon-btn apple-press md:hidden"
              aria-label="Open mobile navigation menu"
            >
              <Menu size={16} strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </header>
    </MotionConfig>
  );
}
