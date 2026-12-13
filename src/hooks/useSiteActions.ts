import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { parseSiteAction, type SiteAction } from '../../backend/src/services/ai/siteActions';
import { createPlannerHabit } from '../lib/plannerHabits';
import { createPlannerEntry } from '../lib/plannerEntries';
import { toDateKey } from '../lib/yearWeeks';
import { writeStorageSafe } from '../lib/storage';

export type ActionSource = 'chat' | 'live';
type PracticeAction = Extract<SiteAction, { type: 'practice' }>;
type PendingAction = {
  action: Extract<SiteAction, { type: 'visibility' | 'habit' }> | PracticeAction;
  source: ActionSource;
  scope: string;
  expires: number;
};

export function useSiteActions(scope: string, signedIn: boolean, enabled: boolean) {
  const { setTheme, setBlueLightFilter, updatePrivacySettings, setAccountVisibility } = useApp() as ReturnType<typeof useApp> & {
    setAccountVisibility?: (value: 'public' | 'private') => Promise<void>;
  };
  const navigate = useNavigate();
  const pending = useRef<PendingAction>();
  const activeScope = useRef(scope);
  activeScope.current = enabled ? scope : '';
  const [proposal, setProposal] = useState<PendingAction>();
  const [receipt, setReceipt] = useState<{ source: ActionSource; scope: string; text: string }>();

  const clear = useCallback((source?: ActionSource) => {
    if (!source || pending.current?.source === source) {
      pending.current = undefined;
      setProposal(undefined);
    }
    setReceipt(current => !source || current?.source === source ? undefined : current);
  }, []);

  useEffect(() => { clear(); }, [scope, enabled, clear]);
  useEffect(() => {
    if (!proposal) return;
    const timer = window.setTimeout(() => {
      if (pending.current !== proposal) return;
      pending.current = undefined;
      setProposal(undefined);
      setReceipt(current => current?.source === proposal.source && current.scope === proposal.scope
        ? { ...current, text: 'The request expired. Ask again to continue.' } : current);
    }, Math.max(0, proposal.expires - Date.now()));
    return () => window.clearTimeout(timer);
  }, [proposal]);

  function run(text: string, source: ActionSource, speak?: (text: string) => void): boolean {
    if (!enabled) return false;
    const action = parseSiteAction(text);
    const candidate = pending.current;
    const current = candidate?.scope === scope && candidate.source === source && Date.now() < candidate.expires ? candidate : undefined;
    if (!action) {
      if (current) clear(source);
      return false;
    }
    const report = (message: string, spokenMessage = message) => {
      if (activeScope.current !== scope) return;
      setReceipt({ source, scope, text: message });
      if (spokenMessage) speak?.(spokenMessage);
    };
    const stage = (action: PendingAction['action']) => {
      const next = { scope, source, action, expires: Date.now() + 60_000 };
      pending.current = next;
      setProposal(next);
    };
    const createHabit = (name: string | undefined, habit: Extract<SiteAction, { type: 'habit' }>) => {
      const cleanName = name?.trim();
      const minutes = habit.minutes ?? 20;
      if (!cleanName || cleanName.length > 100 || !Number.isInteger(minutes) || minutes < 5 || minutes > 180) {
        report('Use a habit name up to 100 characters and a target of 5 to 180 minutes.');
        return;
      }
      const result = createPlannerHabit(cleanName, minutes);
      report(result.ok ? `Added “${cleanName}” to Year Planner for ${minutes} minutes.` : result.error);
      if (result.ok && habit.openPlanner) navigate('/year#year-habits');
    };
    const schedulePractice = (practice: PracticeAction, inputDate?: string) => {
      const date = new Date();
      if (inputDate === 'tomorrow') date.setDate(date.getDate() + 1);
      const dateKey = inputDate === 'today' || inputDate === 'tomorrow' ? toDateKey(date) : inputDate;
      const valid = dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)
        && new Date(dateKey + 'T00:00:00Z').toJSON()?.slice(0, 10) === dateKey;
      if (!dateKey || !valid) {
        stage({ ...practice, oneTime: true });
        report('What date should I put it on? Say today, tomorrow, or give a date in year-month-day format.');
        return;
      }
      const name = practice.name.trim();
      const result = createPlannerEntry({ title: name, dateKey, category: 'learning', durationMinutes: practice.minutes });
      const dateLabel = new Date(dateKey + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
      report(result.ok ? `Added ${name} for ${practice.minutes} minutes on ${dateLabel}.` : result.error);
    };

    switch (action.type) {
      case 'confirm': {
        if (current?.action.type !== 'visibility') return false;
        const { value } = current.action;
        clear(source);
        report('Saving profile visibility…', '');
        const saveVisibility = setAccountVisibility
          ? setAccountVisibility(value)
          : Promise.resolve(updatePrivacySettings({ profileVisibility: value }));
        void saveVisibility.then(() => {
          report(`Your account profile is now ${value}.`);
        }).catch(() => report('Could not confirm the profile change. Check Settings before trying again.'));
        return true;
      }
      case 'cancel':
        if (!current) return false;
        clear(source);
        report('Change cancelled.');
        return true;
      case 'habitName':
        if (current?.action.type !== 'habit') return false;
        clear(source);
        createHabit(action.name, current.action);
        return true;
      case 'habit':
        clear();
        if (action.name) createHabit(action.name, action);
        else {
          stage(action);
          report('What should I call the habit? Reply with “Call it” followed by the name.');
        }
        return true;
      case 'practice':
        clear();
        if (!action.name.trim() || action.name.length > 100 || !Number.isInteger(action.minutes) || action.minutes < 5 || action.minutes > 180) {
          report('Use a session name up to 100 characters and a duration of 5 to 180 minutes.');
        } else if (action.daily && action.date) {
          stage(action);
          report('Should this be a daily habit or a one-time entry?');
        } else if (action.daily) {
          createHabit(action.name, { type: 'habit', minutes: action.minutes });
        } else if (action.date || action.oneTime) {
          schedulePractice(action, action.date);
        } else {
          stage(action);
          report('Should this be a daily habit or a one-time entry?');
        }
        return true;
      case 'practiceChoice':
        if (current?.action.type !== 'practice') return false;
        clear(source);
        if (action.daily) createHabit(current.action.name, { type: 'habit', minutes: current.action.minutes });
        else schedulePractice(current.action, action.date ?? current.action.date);
        return true;
      case 'practiceDate':
        if (current?.action.type !== 'practice' || !current.action.oneTime) return false;
        clear(source);
        schedulePractice(current.action, action.date);
        return true;
      case 'visibility':
        clear();
        if (!signedIn) report('Sign in to change who can see your account profile.');
        else {
          stage(action);
          const message = action.value === 'public'
            ? 'Make your account profile public? Other people can see your bio, progress stats, and badges.'
            : 'Make your account profile private? Basic profile details can remain visible.';
          report(source === 'live' ? message + ' Say yes to confirm, or say cancel.' : message);
        }
        return true;
      case 'theme': {
        clear();
        const result = writeStorageSafe('codewise-theme', action.value);
        if (result.ok) setTheme(action.value);
        report(result.ok ? `Switched to ${action.value} mode.` : result.error);
        if (result.ok && action.openSettings) navigate('/settings');
        return true;
      }
      case 'blueLight': {
        clear();
        const result = writeStorageSafe('codewise-blue-light-filter', action.enabled);
        if (result.ok) setBlueLightFilter(action.enabled);
        report(result.ok ? `Turned ${action.enabled ? 'on' : 'off'} the blue light filter.` : result.error);
        return true;
      }
      case 'open':
        clear();
        navigate('/' + action.destination);
        report(`Opened ${action.destination === 'year' ? 'Year Planner' : action.destination === 'profile' ? 'Profile' : 'Settings'}.`);
        return true;
      case 'unsupported':
        clear(source);
        report('I can change the theme, add a Year Planner habit, change profile visibility, or open Settings, Profile, or Year Planner.');
        return true;
    }
  }

  return {
    run, clear,
    proposal: enabled && proposal?.scope === scope ? proposal : undefined,
    receipt: enabled && receipt?.scope === scope ? receipt : undefined,
  };
}
