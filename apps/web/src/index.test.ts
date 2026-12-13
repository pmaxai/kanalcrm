// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('index.html', () => {
  it('ist auf Deutsch (Österreich)', () => {
    expect(html).toMatch(/<html lang="de-AT">/);
  });

  it('lädt nichts von fremden Adressen', () => {
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
  });

  it('enthält kein Inline-Skript', () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toContain('src=');
      expect(body?.trim()).toBe('');
    }
  });
});
