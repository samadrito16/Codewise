export type EditorAiOutcome = 'suggestionShown' | 'suggestionAccepted' | 'verifiedRun';

const PREFIX = 'codewise:editor-ai:';
const LANGUAGES = ['python', 'javascript', 'typescript', 'java', 'cpp', 'c', 'go', 'rust'] as const;
const autocompleteOutcomes = ['suggestionShown', 'suggestionAccepted'] as const;

function increment(key: string) {
  const count = Number(sessionStorage.getItem(key));
  sessionStorage.setItem(key, String((Number.isSafeInteger(count) && count >= 0 ? count : 0) + 1));
}

// Per-tab counters only. No editor content, identifiers, timestamps, or network transport.
export function recordEditorAiOutcome(outcome: EditorAiOutcome, language?: string) {
  try {
    increment(PREFIX + outcome);
    const supported = LANGUAGES.find(item => item === language);
    if (outcome !== 'verifiedRun' && supported) increment(`${PREFIX}${supported}:${outcome}`);
  } catch {
    // Storage can be blocked without affecting the editor.
  }
}

export function getEditorAiAutocompleteCounts() {
  try {
    return Object.fromEntries(LANGUAGES.map(language => [
      language, Object.fromEntries(autocompleteOutcomes.map(outcome => [
        outcome, Number(sessionStorage.getItem(`${PREFIX}${language}:${outcome}`)) || 0,
      ])),
    ]));
  } catch {
    return {};
  }
}

if (import.meta.env.DEV && typeof window !== 'undefined') {
  Object.assign(window, { codewiseEditorAiOutcomes: () => console.table(getEditorAiAutocompleteCounts()) });
}
