import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useAuth } from '../../context/AuthContext';
import { getLiveCoachVoices, type LiveCoachVoice } from '../../services/aiService';
import { DEFAULT_LIVE_COACH_VOICE } from '../../types';

export function LiveCoachVoicePicker() {
  const { user } = useAuth();
  const { liveCoachVoice, setLiveCoachVoice } = useApp();
  const [initialVoice] = useState(liveCoachVoice);
  const [pickedVoice, setPickedVoice] = useState<LiveCoachVoice>();
  const [expanded, setExpanded] = useState(false);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof getLiveCoachVoices>>>();
  const [error, setError] = useState('');
  const userId = user?.id;

  useEffect(() => {
    if (!userId || !expanded) return;
    const controller = new AbortController();
    setCatalog(undefined);
    setError('');
    void getLiveCoachVoices(search, page, initialVoice, controller.signal).then(result => {
      if (!controller.signal.aborted) setCatalog(result);
    }).catch(reason => {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'The voice catalog could not be loaded.');
    });
    return () => controller.abort();
  }, [userId, expanded, search, page, initialVoice, retry]);

  const defaultVoice = catalog?.defaultVoice ?? DEFAULT_LIVE_COACH_VOICE;
  const selectedVoice = pickedVoice?.id === liveCoachVoice ? pickedVoice
    : catalog?.selectedVoice?.id === liveCoachVoice ? catalog.selectedVoice : undefined;
  return (
    <section id="live-coach-voice" aria-labelledby="live-voice-title" className="space-y-3">
      <h2 id="live-voice-title" className="text-xl font-semibold text-primary">Live AI Coach Voice</h2>
      <details className="group rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface)]"
        onToggle={event => setExpanded(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-sm [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 truncate text-secondary">
            Selected voice <strong className="ml-1 text-primary">{selectedVoice?.name ?? liveCoachVoice}</strong>
          </span>
          <ChevronDown aria-hidden="true" size={16} className="ca-disclosure-chevron shrink-0 text-muted group-open:rotate-180" />
        </summary>
        {expanded && <div className="ca-disclosure-body space-y-3 border-t border-[var(--ca-border)] p-3">
            {liveCoachVoice !== defaultVoice && (
              <button type="button" className="ai-action-chip" onClick={() => setLiveCoachVoice(defaultVoice)}>
                Use default ({defaultVoice})
              </button>
            )}
          {!userId ? <p className="text-sm text-muted">Sign in to browse voices.</p> : (
            <>
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={event => {
                  event.preventDefault();
                  setSearch(input.trim());
                  setPage(1);
                }}
              >
                <input
                  type="search"
                  maxLength={120}
                  aria-label="Search Live Coach voices"
                  placeholder="Search by name, language code, accent, or style"
                  value={input}
                  onChange={event => setInput(event.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-[var(--ca-border)] bg-[var(--ca-surface)] px-3 py-2 text-sm text-primary"
                />
                <button type="submit" className="ai-action-chip">Search</button>
              </form>
              {error ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-secondary">
                  <p role="status">{error}</p>
                  <button type="button" className="ai-action-chip" onClick={() => setRetry(value => value + 1)}>Retry</button>
                </div>
              ) : !catalog ? (
                <p role="status" className="text-sm text-muted">Loading voices…</p>
              ) : (
                <>
                  {!selectedVoice && liveCoachVoice !== defaultVoice && (
                    <p role="status" className="text-sm text-muted">Your saved voice is unavailable. New sessions will use {defaultVoice}.</p>
                  )}
                  {catalog.voices.length === 0 ? (
                    <p role="status" className="text-sm text-muted">No voices found.</p>
                  ) : (
                    <ul aria-label="Available voices" className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
                      {catalog.voices.map(voice => {
                        const selected = liveCoachVoice === voice.id;
                        const details = [voice.language, voice.accent, voice.style].filter(Boolean).join(' · ');
                        return (
                          <li key={voice.id}>
                            <button type="button" aria-pressed={selected} onClick={() => {
                              setPickedVoice(voice);
                              setLiveCoachVoice(voice.id);
                            }}
                              className={`h-full w-full space-y-1 rounded-lg border bg-[var(--ca-surface)] p-3 text-left hover:bg-[var(--ca-surface-muted)] ${selected ? 'border-[var(--ca-accent-solid)]' : 'border-[var(--ca-border)]'}`}>
                              <span className="block text-sm font-medium text-primary">{voice.name}</span>
                              {details && <span className="block text-xs text-muted">{details}</span>}
                              {voice.description && <span className="block text-xs text-secondary">{voice.description}</span>}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {(page > 1 || catalog.hasNextPage) && (
                    <nav aria-label="Voice catalog pages" className="flex items-center gap-3 text-sm text-secondary">
                      <button type="button" className="ai-action-chip" disabled={page === 1} onClick={() => setPage(value => value - 1)}>Previous</button>
                      <span>Page {page}</span>
                      <button type="button" className="ai-action-chip" disabled={!catalog.hasNextPage} onClick={() => setPage(value => value + 1)}>Next</button>
                    </nav>
                  )}
                </>
              )}
            </>
          )}
        </div>}
      </details>
    </section>
  );
}
