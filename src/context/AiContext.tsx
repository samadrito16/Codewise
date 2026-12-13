import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { getCoachStatus, type AiMode, type CoachStatus } from '../services/aiService';
import { useLiveCoach } from '../hooks/useLiveCoach';
import { useApp } from './AppContext';

export interface WorkspaceAiContext {
  route: string;
  problemId?: string;
  title?: string;
  language?: string;
  result?: string;
}

interface AiContextValue {
  liveCoach: ReturnType<typeof useLiveCoach>;
  status?: CoachStatus;
  statusError: string;
  refreshStatus: (scorecard?: true) => Promise<void>;
  canUseMode: (mode: AiMode, scorecard?: true) => boolean;
  isProctoredRoute: boolean;
  drawerAvailable: boolean;
  drawerOpen: boolean;
  drawerLaunch?: DrawerLaunch;
  workspaceContext?: WorkspaceAiContext;
  setWorkspaceContext?: (context?: WorkspaceAiContext) => void;
  openDrawer: (launch?: DrawerLaunch) => void;
  closeDrawer: () => void;
  toggleDrawer: () => void;
}

export interface DrawerLaunch {
  mode: 'concept';
  question?: string;
  study?: { title: string; summary: string };
}

const AiContext = createContext<AiContextValue | undefined>(undefined);
const PROCTORED_PATHS = ['/contests/:contestId', '/interview/:roundId'];

export function isAiProctoredRoute(pathname: string, search: string): boolean {
  const query = new URLSearchParams(search);
  return PROCTORED_PATHS.some(path => matchPath({ path, end: false }, pathname) !== null)
    || (['contestId', 'contest', 'roundId'].some(key => query.has(key))
      && matchPath('/workspace/:problemId', pathname) !== null);
}

export function AiProvider({ children }: { children: ReactNode }) {
  const { pathname, search } = useLocation();
  const { user, status: authStatus } = useAuth();
  const { liveCoachVoice, liveCoachDeeperReasoning, reasoningEffort } = useApp();
  const isProctoredRoute = isAiProctoredRoute(pathname, search);
  const account = authStatus === 'loading' ? undefined : user ? 'user:' + user.id : 'guest';
  const [snapshot, setSnapshot] = useState<{ account: string; status?: CoachStatus; error: string }>();
  const [drawerRequested, setDrawerRequested] = useState(false);
  const [drawerLaunch, setDrawerLaunch] = useState<DrawerLaunch>();
  const [workspaceContext, setWorkspaceContext] = useState<WorkspaceAiContext>();
  const pending = useRef<{ controller: AbortController; promise: Promise<void> }>();

  const refreshStatus = useCallback(async (scorecard?: true) => {
    if (!account || (isProctoredRoute && !scorecard)) return;
    if (pending.current) return pending.current.promise;
    const controller = new AbortController();
    const promise = getCoachStatus(controller.signal).then(status => {
      if (!controller.signal.aborted) setSnapshot({ account, status, error: '' });
    }).catch(() => {
      if (!controller.signal.aborted) {
        setSnapshot(previous => ({
          account,
          status: previous?.account === account ? previous.status : undefined,
          error: 'The credit balance could not be loaded.',
        }));
      }
    }).finally(() => {
      if (pending.current?.controller === controller) pending.current = undefined;
    });
    pending.current = { controller, promise };
    return promise;
  }, [account, isProctoredRoute]);

  useEffect(() => {
    void refreshStatus();
    const timer = account && !isProctoredRoute ? window.setInterval(() => void refreshStatus(), 30_000) : undefined;
    return () => {
      window.clearInterval(timer);
      pending.current?.controller.abort();
      pending.current = undefined;
    };
  }, [account, isProctoredRoute, refreshStatus]);

  useEffect(() => {
    setDrawerRequested(false);
    setDrawerLaunch(undefined);
  }, [account, isProctoredRoute, pathname, search]);

  const current = account && snapshot?.account === account ? snapshot : undefined;
  const status = current?.status;
  const isFreePlan = !status?.plan || status.plan === 'free';
  const liveCoach = useLiveCoach({
    route: pathname + search,
    routeLocked: isProctoredRoute,
    accountLocked: status?.isProctoredSession === true,
    userId: user?.id,
    voice: liveCoachVoice,
    deeperReasoning: !isFreePlan && liveCoachDeeperReasoning,
    reasoningEffort: !isFreePlan && liveCoachDeeperReasoning ? reasoningEffort : undefined,
    onEnd: () => void refreshStatus(true),
  });
  const drawerLocked = isProctoredRoute || status?.isProctoredSession === true;
  const drawerAvailable = Boolean(account) && !drawerLocked;
  useEffect(() => {
    if (drawerLocked) {
      setDrawerRequested(false);
      setDrawerLaunch(undefined);
      setWorkspaceContext(undefined);
    }
  }, [drawerLocked]);
  const canUseMode = useCallback((mode: AiMode, scorecard?: true) => Boolean((!isProctoredRoute || (mode === 'debrief' && scorecard))
    && status?.globalEnabled && status.liveAvailable && !status.isProctoredSession
    && !status.disabledModes[mode] && status.credits.remaining >= (status.creditCosts[mode] ?? Infinity)), [isProctoredRoute, status]);

  const openDrawer = useCallback((launch?: DrawerLaunch) => {
    if (!drawerAvailable) return;
    setDrawerLaunch(launch ?? { mode: 'concept' });
    setDrawerRequested(true);
  }, [drawerAvailable]);
  const closeDrawer = useCallback(() => setDrawerRequested(false), []);

  return <AiContext.Provider value={{
    status, statusError: current?.error ?? '', refreshStatus, canUseMode, isProctoredRoute, liveCoach,
    drawerAvailable, drawerOpen: drawerAvailable && drawerRequested, drawerLaunch,
    workspaceContext: drawerLocked ? undefined : workspaceContext,
    setWorkspaceContext,
    openDrawer, closeDrawer,
    toggleDrawer: () => { if (drawerRequested) closeDrawer(); else openDrawer(); },
  }}>{children}</AiContext.Provider>;
}

export function useAi() {
  const context = useContext(AiContext);
  if (!context) throw new Error('useAi must be used within AiProvider');
  return context;
}
