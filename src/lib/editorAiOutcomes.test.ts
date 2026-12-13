// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { getEditorAiAutocompleteCounts, recordEditorAiOutcome } from './editorAiOutcomes';

it('stores counts per supported language without storing arbitrary labels', () => {
  sessionStorage.clear();
  recordEditorAiOutcome('suggestionShown', 'python');
  recordEditorAiOutcome('suggestionShown', 'python');
  recordEditorAiOutcome('suggestionAccepted', 'python');
  recordEditorAiOutcome('suggestionShown', 'rust');
  recordEditorAiOutcome('suggestionShown', 'unsupported example text');
  recordEditorAiOutcome('verifiedRun');
  expect(getEditorAiAutocompleteCounts()).toMatchObject({
    python: { suggestionShown: 2, suggestionAccepted: 1 },
    rust: { suggestionShown: 1, suggestionAccepted: 0 },
  });
  expect(Object.keys(sessionStorage).every(key => !key.includes('unsupported'))).toBe(true);
});
