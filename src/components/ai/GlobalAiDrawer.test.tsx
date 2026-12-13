import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DrawerLaunch } from '../../context/AiContext';
import {
  AI_CHAT_MODEL_OPTIONS,
  clampReasoningEffortForModel,
  getChatModelOption,
  requestTopicSuggestions,
  streamCoach,
  type AiChatModelId,
  type ReasoningEffort,
} from '../../services/aiService';
import { GlobalAiDrawer } from './GlobalAiDrawer';
import { LiveCoachPanel } from './LiveCoachPanel';

const mocks = vi.hoisted(() => ({
  readAi: vi.fn(),
  endLive: vi.fn(),
  readApp: vi.fn(),
}));
vi.mock('../../context/AiContext', () => ({ useAi: mocks.readAi }));
vi.mock('../../context/AppContext', () => ({ useApp: mocks.readApp }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'learner' } }) }));
vi.mock('../../hooks/useDataServices', () => {
  const empty: never[] = [];
  return { useProblems: () => ({ data: empty }), useLearningPaths: () => ({ data: empty }) };
});
vi.mock('../../services/aiService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/aiService')>();
  return {
    ...actual,
    requestTopicSuggestions: vi.fn(),
    streamCoach: vi.fn(),
  };
});

function Harness({ plan = 'premium' }: { plan?: 'free' | 'pro' | 'premium' } = {}) {
  const [launch, setLaunch] = useState<DrawerLaunch>({ mode: 'concept' });
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [liveOpen, setLiveOpen] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'ready'>('idle');
  const [chatReasoningEnabled, setChatReasoningEnabled] = useState(false);
  const [chatModel, setChatModel] = useState<AiChatModelId>('auto');
  const [liveDeeperReasoning, setLiveDeeperReasoning] = useState(false);
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('medium');

  mocks.readApp.mockReturnValue({
    theme: 'dark',
    palette: 'frost',
    chatReasoningEnabled,
    setChatReasoningEnabled,
    chatModel,
    setChatModel,
    reasoningEffort,
    setReasoningEffort,
    setLiveCoachDeeperReasoning: setLiveDeeperReasoning,
  });

  mocks.readAi.mockReturnValue({
    drawerAvailable: true, drawerOpen, drawerLaunch: launch, closeDrawer: () => setDrawerOpen(false),
    openDrawer: (next: DrawerLaunch) => { setLaunch(next); setDrawerOpen(true); },
    status: { plan, credits: { remaining: 10, limit: 20 }, disabledModes: {}, liveCoach: { enabled: true } },
    canUseMode: () => true,
    refreshStatus: vi.fn(),
    liveCoach: {
      open: liveOpen, phase, captions: [], micLevel: 0, voice: 'Kore',
      deeperReasoning: plan !== 'free' && liveDeeperReasoning,
      reasoningEffort: plan !== 'free' && liveDeeperReasoning ? reasoningEffort : undefined,
      show: () => setLiveOpen(true),
      collapse: () => setLiveOpen(false), start: () => setPhase('ready'),
      stop: () => { mocks.endLive(); setPhase('idle'); },
    },
  });
  return <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><GlobalAiDrawer /><LiveCoachPanel /></MemoryRouter>;
}

describe('main AI panel', () => {
  beforeEach(() => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    Object.defineProperties(HTMLDialogElement.prototype, {
      showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
      close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
    });
  });
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('renders dynamic matches inside the same chip card as starter prompts and submits the selected prompt', async () => {
    vi.mocked(requestTopicSuggestions).mockResolvedValue({
      onTopic: true, cached: false,
      suggestions: [{ id: 'topological', label: 'Topological order', category: 'Concept', prompt: 'Explain topological order.' }],
    });
    vi.mocked(streamCoach).mockResolvedValue({
      text: 'Order vertices by dependency.', ok: true, verified: null, isAssisted: false,
      effectiveHintLevel: 4, allowedHintLevel: 4, maskedSecrets: [], cacheStatus: 'miss',
    });
    render(<Harness />);
    expect(screen.queryByText('Premium')).toBeNull();
    expect(screen.getByText('10 credits')).toBeTruthy();
    const heading = screen.getByRole('heading', { name: 'What would you like to learn?' });
    const card = within(heading.parentElement!);
    const starter = card.getByRole('button', { name: 'Explain binary search loop invariants' });
    const starterStyle = starter.className;
    fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: 'topological' } });
    const match = await card.findByRole('button', { name: 'Topological order' });
    expect(match.className).toBe(starterStyle);
    expect(card.queryByRole('button', { name: starter.textContent ?? '' })).toBeNull();
    fireEvent.click(match);
    await screen.findByText('Order vertices by dependency.');
    expect(streamCoach).toHaveBeenCalledWith('concept', expect.objectContaining({ prompt: 'Explain topological order.' }),
      expect.any(AbortSignal), expect.any(Function));
    fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: 'topological graph' } });
    const followup = screen.getByRole('heading', { name: 'What would you like to learn?' });
    expect(await within(followup.parentElement!).findByRole('button', { name: 'Topological order' })).toBeTruthy();
  });

  it('keeps Ask and Live visible without Guide, returns to Ask, and closes Live directly in one click', async () => {
    render(<Harness />);
    expect(screen.queryByText('Premium')).toBeNull();
    expect(screen.getByText('10 credits')).toBeTruthy();
    const input = screen.getByRole('textbox', { name: 'Your question' }) as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: 'binary search' } });
    expect(screen.queryByRole('button', { name: 'Guide' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Live$/ }));
    const live = within(screen.getByRole('dialog', { name: 'Live Coach' }));
    expect(live.getByRole('button', { name: 'Live', pressed: true })).toBeTruthy();
    expect(live.queryByRole('button', { name: 'Guide' })).toBeNull();

    fireEvent.click(live.getByRole('button', { name: 'Ask' }));
    expect(screen.getByRole('textbox', { name: 'Your question' })).toBe(input);
    expect(input.value).toBe('binary search');
    expect(screen.getByRole('button', { name: 'Ask', pressed: true })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Live$/ }));
    const resumedLive = within(screen.getByRole('dialog', { name: 'Live Coach' }));
    fireEvent.click(resumedLive.getByRole('button', { name: 'Close Live Coach' }));
    expect(screen.queryByRole('button', { name: 'Ask', pressed: true })).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps reasoning slider hidden in Auto mode, sends deeperReasoning, and reveals model-capped slider for specific models', async () => {
    vi.mocked(requestTopicSuggestions).mockResolvedValue({ onTopic: true, cached: false, suggestions: [] });
    vi.mocked(streamCoach).mockResolvedValue({
      text: 'Use Kahn algorithm.', ok: true, verified: null, isAssisted: false,
      effectiveHintLevel: 4, allowedHintLevel: 4, maskedSecrets: [], cacheStatus: 'miss',
    });

    render(<Harness plan="pro" />);
    const toggle = screen.getByRole('switch', { name: 'Deeper reasoning' });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('slider', { name: 'Reasoning effort' })).toBeNull();

    // Auto mode keeps slider hidden even when Deeper reasoning is ON
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('slider', { name: 'Reasoning effort' })).toBeNull();

    fireEvent.change(screen.getByRole('textbox', { name: 'Your question' }), { target: { value: 'Explain Kahn algorithm' } });
    // Model and reasoning box is hidden while typing/searching a query
    expect(screen.queryByRole('switch', { name: 'Deeper reasoning' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'AI model' })).toBeNull();
    expect(screen.queryByText(/Enter to send/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));

    await screen.findByText('Use Kahn algorithm.');
    const calls = vi.mocked(streamCoach).mock.calls;
    const autoPayload = calls[calls.length - 1]?.[1];
    expect(autoPayload).toMatchObject({ prompt: 'Explain Kahn algorithm', model: 'auto', deeperReasoning: true });
    expect(autoPayload?.reasoningEffort).toBeUndefined();

    // Switching to Gemini 4 Hydrogen reveals the 5-stop Gemini reasoning slider
    const modelButton = screen.getByRole('button', { name: 'AI model' });
    expect(modelButton.textContent).toBe('Auto');
    fireEvent.click(modelButton);
    expect(screen.queryByText(/\(Google\)|\(Groq\)|By query/)).toBeNull();
    expect(screen.getByRole('option', { name: 'Gemini 3.8 Flash' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Gemini 3.5 Flash Lite' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: 'Gemini 4 Hydrogen' }));
    expect(modelButton.textContent).toBe('Gemini 4 Hydrogen');

    const slider = screen.getByRole('slider', { name: 'Reasoning effort' }) as HTMLInputElement;
    expect(screen.getByText('Effort')).toBeTruthy();
    expect(screen.getByText('Medium')).toBeTruthy();
    expect(screen.getByText('Faster')).toBeTruthy();
    expect(screen.getByText('Smarter')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));
    expect(screen.getByText('Minimal')).toBeTruthy();
    expect(screen.getByText('XHigh')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));

    fireEvent.change(slider, { target: { value: '4' } });
    expect(slider.value).toBe('4');

    // Fluid pointer drag across the track snaps cleanly on release
    const track = slider.parentElement!;
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 220, bottom: 32, width: 220, height: 32, x: 0, y: 0, toJSON: () => ({}),
    });
    fireEvent.pointerDown(slider, { pointerId: 1, clientX: 60 });
    fireEvent.pointerMove(slider, { pointerId: 1, clientX: 210 });
    fireEvent.pointerUp(slider, { pointerId: 1, clientX: 210 });
    expect(slider.value).toBe('4');

    // Switching to GPT-OSS 120B via the themed model menu hides XHigh & Minimal and clamps effort to High
    fireEvent.click(modelButton);
    fireEvent.click(screen.getByRole('option', { name: 'GPT-OSS 120B' }));
    expect(modelButton.textContent).toBe('GPT-OSS 120B');

    const cappedSlider = screen.getByRole('slider', { name: 'Reasoning effort' }) as HTMLInputElement;
    expect(cappedSlider.max).toBe('2');
    expect(cappedSlider.getAttribute('aria-valuetext')).toContain('High');
    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));
    expect(screen.queryByText('XHigh')).toBeNull();
    expect(screen.queryByText('Minimal')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));

    // Switching to Gemini 3.8 Flash keeps Minimal..High (no XHigh)
    fireEvent.click(modelButton);
    fireEvent.click(screen.getByRole('option', { name: 'Gemini 3.8 Flash' }));
    expect((screen.getByRole('slider', { name: 'Reasoning effort' }) as HTMLInputElement).max).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));
    expect(screen.queryByText('XHigh')).toBeNull();
    expect(screen.getByText('Minimal')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'About Gemini reasoning levels' }));

    // Restore Gemini 4 Hydrogen (supports XHigh) for the Live Coach check
    fireEvent.click(modelButton);
    fireEvent.click(screen.getByRole('option', { name: 'Gemini 4 Hydrogen' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Reasoning effort' }), { target: { value: '4' } });

    // Switching to Live Coach exposes the effort slider when Deeper reasoning is toggled on
    fireEvent.click(screen.getByRole('button', { name: /^Live$/ }));
    const live = within(screen.getByRole('dialog', { name: 'Live Coach' }));
    const liveToggle = live.getByRole('switch', { name: 'Deeper reasoning' });
    expect(live.queryByRole('slider', { name: 'Live Coach reasoning effort' })).toBeNull();
    fireEvent.click(liveToggle);
    const liveSlider = live.getByRole('slider', { name: 'Live Coach reasoning effort' }) as HTMLInputElement;
    const liveSliderSurface = within(liveSlider.parentElement!.parentElement!);
    expect(liveSlider.value).toBe('3');
    expect(liveSlider.max).toBe('3');
    expect(mocks.readApp.mock.results[mocks.readApp.mock.results.length - 1]?.value.reasoningEffort).toBe('xhigh');
    fireEvent.click(liveSliderSurface.getByRole('button', { name: 'About Gemini reasoning levels' }));
    const liveHelp = within(liveSliderSurface.getByRole('region', { name: 'Gemini reasoning depth guide' }));
    expect(liveHelp.queryByText('XHigh')).toBeNull();
    expect(liveHelp.getByText('High')).toBeTruthy();
    fireEvent.click(liveSliderSurface.getByRole('button', { name: 'About Gemini reasoning levels' }));
    fireEvent.change(liveSlider, { target: { value: '1' } });
    expect(liveSlider.getAttribute('aria-valuetext')).toContain('Low');
    expect(mocks.readApp.mock.results[mocks.readApp.mock.results.length - 1]?.value.reasoningEffort).toBe('low');
  });

  it('locks reasoning toggle on free-tier accounts in Auto and Live AI without showing Auto slider', () => {
    render(<Harness plan="free" />);
    const askToggle = screen.getByRole('switch', { name: 'Deeper reasoning' }) as HTMLButtonElement;
    expect(askToggle.disabled).toBe(true);
    expect(askToggle.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByRole('slider', { name: 'Reasoning effort' })).toBeNull();
    expect(screen.getByText('Pro & Premium')).toBeTruthy();
    expect(screen.getByText('Upgrade to Pro or Premium to enable deeper reasoning.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Live$/ }));
    const live = within(screen.getByRole('dialog', { name: 'Live Coach' }));
    const liveToggle = live.getByRole('switch', { name: 'Deeper reasoning' }) as HTMLButtonElement;
    const liveSlider = live.getByRole('slider', { name: 'Live Coach reasoning effort' }) as HTMLInputElement;
    expect(liveToggle.disabled).toBe(true);
    expect(liveSlider.disabled).toBe(true);
    expect(live.getAllByText('Pro & Premium').length).toBeGreaterThanOrEqual(1);
  });
});
