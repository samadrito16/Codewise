export interface FontOption {
  id: string;
  name: string;
  category: string;
  description: string;
  fontFamily: string;
  previewSample: string;
  provider: 'google' | 'system' | 'local';
}

export const defaultFontId = 'anthropic-sans';

export const fontOptions: FontOption[] = [
  {
    id: 'anthropic-sans',
    name: 'Anthropic Sans',
    category: 'Editorial Sans',
    description: 'Warm, crisp variable humanist sans-serif used as the default interface typeface',
    fontFamily: "'AnthropicSans', 'Inter', ui-sans-serif, system-ui, sans-serif",
    previewSample: 'O(n log n) · 42 test cases passed in 18 ms',
    provider: 'local',
  },
  {
    id: 'inter',
    name: 'Inter',
    category: 'Interface Sans',
    description: 'Neutral neo-grotesque for long practice sessions',
    fontFamily: "'Inter', ui-sans-serif, system-ui, sans-serif",
    previewSample: 'O(n log n) · 42 test cases passed in 18 ms',
    provider: 'google',
  },
  {
    id: 'jetbrains-mono',
    name: 'JetBrains Mono',
    category: 'Developer Mono',
    description: 'Tabular monospace across labels and code readouts',
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
    previewSample: 'O(n log n) · 42 test cases passed in 18 ms',
    provider: 'google',
  },
  {
    id: 'system',
    name: 'System UI',
    category: 'Native Sans',
    description: 'Operating system default interface typeface',
    fontFamily: "ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    previewSample: 'O(n log n) · 42 test cases passed in 18 ms',
    provider: 'system',
  },
];
