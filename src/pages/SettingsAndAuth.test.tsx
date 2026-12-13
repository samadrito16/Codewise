/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Auth from './Auth';
import Settings from './Settings';

const mockSetTheme = vi.fn();
const mockSetPalette = vi.fn();
const mockUpdatePrivacy = vi.fn();
const mockUpdatePlan = vi.fn();
const mockSignOut = vi.fn();
const mockBackendSignIn = vi.fn();
const mockClerkSignIn = vi.fn();
let clerkEnabled = false;
let privateProfile = false;
let guest = false;

vi.mock('@clerk/react', () => ({
  useClerk: () => ({ client: { signIn: { create: mockClerkSignIn } } }),
}));

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: guest ? null : { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com', email_verified: true, role: 'user' },
    status: 'unauthenticated',
    isClerk: clerkEnabled,
    signIn: mockBackendSignIn,
    register: vi.fn(),
    signOut: mockSignOut,
  }),
}));

vi.mock('../context/UiContext', () => ({
  useUi: () => ({
    announce: vi.fn(),
  }),
}));

vi.mock('../context/AppContext', () => ({
  useApp: () => ({
    theme: 'dark',
    setTheme: mockSetTheme,
    blueLightFilter: false,
    setBlueLightFilter: vi.fn(),
    screenWarmth: 20,
    setScreenWarmth: vi.fn(),
    palette: 'onyx',
    setPalette: mockSetPalette,
    fontFamily: 'inter',
    setFontFamily: vi.fn(),
    fontSize: 'standard',
    setFontSize: vi.fn(),
    privacySettings: {
      profileVisibility: privateProfile ? 'private' : 'public',
      showEmail: false,
      showLocation: true,
      showCompany: true,
      showActivity: true,
      showSubmissions: true,
    },
    updatePrivacySettings: mockUpdatePrivacy,
    adaptiveMasteryPlan: {
      enabled: true,
      targetGoal: 'Campus Placements in 45 Days',
      targetDays: 45,
      targetDate: '2026-12-31',
      dailyPace: 1,
      prioritizeWeakPatterns: true,
    },
    updateAdaptiveMasteryPlan: mockUpdatePlan,
    liveCoachVoice: 'Aoede',
    setLiveCoachVoice: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  clerkEnabled = false;
  privateProfile = false;
  guest = false;
  vi.clearAllMocks();
});

const LEGACY_COLOR_CLASS_RE = /\b(?:bg|text|border|ring|from|to|via|accent)-(?:indigo|purple|violet|slate|cyan|fuchsia|pink)-\d+|\banimate-in\b/;

describe('Phase 6 — Settings, Auth & Profile Credentials', () => {
  it('renders Settings with HubHeader, unified apple-switch controls, and palette cards without indigo leaks', () => {
    const { container } = render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Settings />
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Settings & Preferences' })).toBeTruthy();
    expect(container.innerHTML).not.toMatch(LEGACY_COLOR_CLASS_RE);

    const darkToggle = screen.getByRole('switch', { name: 'Toggle dark mode' });
    expect(darkToggle.className).toContain('apple-switch');
    fireEvent.click(darkToggle);
    expect(mockSetTheme).toHaveBeenCalledWith('light');

    const frostBtn = screen.getByRole('button', { name: /Ink Cobalt/i });
    fireEvent.click(frostBtn);
    expect(mockSetPalette).toHaveBeenCalledWith('frost');
  });

  it('groups settings navigation and exposes only the active tab’s controls', () => {
    render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Settings /></MemoryRouter>);

    const nav = within(screen.getByRole('navigation', { name: 'Settings categories' }));
    expect(nav.getByRole('heading', { name: 'Workspace' })).toBeTruthy();
    expect(nav.getByRole('heading', { name: 'Personal' })).toBeTruthy();
    expect(nav.getByRole('link', { name: 'Appearance & Voice', current: 'location' })).toBeTruthy();

    const display = screen.getByRole('tab', { name: 'Display', selected: true });
    display.focus();
    fireEvent.keyDown(display, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Typography', selected: true }));
    expect(screen.getByRole('tabpanel', { name: 'Typography' })).toBeTruthy();
    expect(screen.getByText('Font size')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Toggle dark mode' })).toBeNull();

    fireEvent.click(nav.getByRole('link', { name: 'Adaptive Plan' }));
    expect(screen.getByRole('switch', { name: 'Toggle adaptive mastery in YearPlanner' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Goals & timeline' }));
    expect(screen.getByRole('slider', { name: 'Timeline Horizon' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'FAANG Interview in 30 Days' }));
    expect(mockUpdatePlan).toHaveBeenCalledWith(expect.objectContaining({ targetDays: 30 }));
    fireEvent.click(screen.getByRole('tab', { name: 'Practice' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Prioritize Unmastered & Harder Patterns First' }));
    expect(mockUpdatePlan).toHaveBeenLastCalledWith({ prioritizeWeakPatterns: false });
  });

  it('opens privacy and account controls from individually collapsed accordions', () => {
    render(<MemoryRouter initialEntries={['/settings#privacy']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Settings /></MemoryRouter>);

    const visibility = screen.getByText('Profile discoverability');
    expect(visibility.closest('details')?.open).toBe(false);
    fireEvent.click(visibility);
    expect(visibility.closest('details')?.open).toBe(true);
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle private profile' }));
    expect(mockUpdatePrivacy).toHaveBeenCalledWith({ profileVisibility: 'private' });

    fireEvent.click(screen.getByRole('tab', { name: 'Shared details' }));
    const contact = screen.getByText('Contact & identity');
    expect(contact.closest('details')?.open).toBe(false);
    fireEvent.click(contact);
    expect(contact.closest('details')?.open).toBe(true);
    fireEvent.click(screen.getByRole('switch', { name: 'Email address' }));
    expect(mockUpdatePrivacy).toHaveBeenLastCalledWith({ showEmail: true });

    fireEvent.click(screen.getByRole('link', { name: 'Account' }));
    expect(screen.getByText('ada@example.com')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Access' }));
    const password = screen.getByText('Password', { exact: true });
    expect(password.closest('details')?.open).toBe(false);
    fireEvent.click(password);
    expect(screen.getByRole('link', { name: 'Reset password' }).getAttribute('href')).toBe('/forgot-password');
    fireEvent.click(screen.getByText('Session'));
    fireEvent.click(screen.getByRole('button', { name: 'Logout' }));
    expect(mockSignOut).toHaveBeenCalledOnce();
  });

  it('preserves the coach voice deep link', () => {
    render(<MemoryRouter initialEntries={['/settings#live-coach-voice']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Settings /></MemoryRouter>);
    expect(screen.getByRole('tab', { name: 'Coach voice', selected: true })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Live AI Coach Voice' })).toBeTruthy();
  });

  it('keeps shared details unavailable for a private profile', () => {
    privateProfile = true;
    render(<MemoryRouter initialEntries={['/settings#shared-details']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Settings /></MemoryRouter>);
    expect(screen.queryByText('Contact & identity')).toBeNull();
    fireEvent.click(screen.getByRole('link', { name: 'Change profile visibility' }));
    expect(screen.getByRole('tab', { name: 'Profile visibility', selected: true })).toBeTruthy();
  });

  it('preserves the guest’s selected settings tab when opening sign-in', () => {
    guest = true;
    function LoginDestination() {
      const { state } = useLocation();
      return <p>{state.from.pathname + state.from.hash}</p>;
    }

    render(
      <MemoryRouter initialEntries={['/settings#access']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/settings" element={<Settings />} />
          <Route path="/login" element={<LoginDestination />} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByRole('tab', { name: 'Access', selected: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Sign in to your account' }));
    expect(screen.getByText('/settings#access')).toBeTruthy();
  });

  it('renders Auth glass card with animated Sign in / Create account segmented toggle', () => {
    const { container } = render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Auth mode="login" isModal onClose={vi.fn()} />
      </MemoryRouter>
    );

    expect(container.querySelector('.apple-glass-sheet')).toBeTruthy();
    expect(container.innerHTML).not.toMatch(LEGACY_COLOR_CLASS_RE);

    const registerTab = screen.getByRole('tab', { name: 'Create account' });
    fireEvent.click(registerTab);
    expect(registerTab.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByPlaceholderText('Your display name')).toBeTruthy();
    expect(screen.getByPlaceholderText('Confirm password')).toBeTruthy();
  });

  it('sends a local test account directly to backend sign-in with Clerk enabled', async () => {
    clerkEnabled = true;
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Auth mode="login" isModal />
      </MemoryRouter>
    );

    fireEvent.change(screen.getByPlaceholderText('Email address'), { target: { value: 'qa@example.local' } });
    fireEvent.change(screen.getByPlaceholderText('Password (min 8 chars)'), { target: { value: 'ExamplePassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in to Codewise/i }));

    await waitFor(() => expect(mockBackendSignIn).toHaveBeenCalledWith({
      email: 'qa@example.local',
      password: 'ExamplePassword123!',
    }));
    expect(mockClerkSignIn).not.toHaveBeenCalled();
  });
});
