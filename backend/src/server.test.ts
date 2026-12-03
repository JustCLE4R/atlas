import { describe, expect, it } from 'vitest';
import { getApiBasePath } from './server';

describe('scaffold smoke', () => {
  it('exposes the API base path from @atlas/shared', () => {
    expect(getApiBasePath()).toBe('/api/v1');
  });
});
