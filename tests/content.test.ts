import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

it('content script makes no network requests when the origin permission is missing', async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let onMessage: any;
  const fetchSpy = vi.fn(async () => new Response('', { status: 404 }));
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('chrome', {
    runtime: { onMessage: { addListener: (fn: unknown) => (onMessage = fn) } },
  });
  await import('../src/extension/content');

  const res = await new Promise<{ ok: boolean }>((resolve) => {
    onMessage(
      {
        type: 'RUN_CONTENT_AUDIT',
        url: 'https://example.com/page',
        network: { permissionGranted: false },
        targetBrowser: 'chrome',
        version: '0',
      },
      {},
      resolve,
    );
  });
  expect(res.ok).toBe(true);
  expect(fetchSpy).not.toHaveBeenCalled();
});
