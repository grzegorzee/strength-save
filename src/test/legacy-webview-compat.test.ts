import { describe, expect, it } from 'vitest';

// 2026-12-15: Android 1.1.2 (62) na starym WebView (Chrome < 92) seryjnie rzucał
// "i.docs.at is not a function" w listenerze treningów. Vite nie dokłada
// polyfilli, więc Array.prototype.at w kodzie aplikacji = awaria na części
// telefonów. Ten test pilnuje, żeby nie wróciło.
const sources = import.meta.glob(['/src/**/*.{ts,tsx}', '!/src/test/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

describe('zgodność ze starym Android WebView', () => {
  it('kod aplikacji nie używa Array.prototype.at', () => {
    const offenders = Object.entries(sources)
      .filter(([, source]) => /\.at\(\s*-?\d/.test(source))
      .map(([path]) => path);
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(offenders).toEqual([]);
  });
});
