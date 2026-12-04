import { flushPromises } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('main boot', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('logs the error and shows a reload hint when the app cannot be loaded', async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const failure = new TypeError('Failed to fetch');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(failure));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.resetModules();
    await import('../main');
    await flushPromises();

    expect(document.getElementById('app')?.textContent).toBe(
      'The app could not be loaded. Please reload the page.',
    );
    expect(error).toHaveBeenCalledWith('The app could not be loaded:', failure);
  });
});
