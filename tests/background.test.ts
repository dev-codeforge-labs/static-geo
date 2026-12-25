import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NetworkSnapshot } from '../src/core/types';

const PAGE = 'https://example.com/page';
const TAB = { id: 1, url: PAGE, windowId: 1 };
/** Survives across wake-ups, like the real localStorage of a Firefox background page. */
const localStore = new Map<string, string>();
const settle = () => new Promise((r) => setTimeout(r, 30));

interface BootOptions {
  browser?: 'chrome' | 'firefox';
  placement?: string;
  granted?: boolean;
  respond?: (url: string) => Response;
}

/** Loads a fresh background script against a fake browser, as when the worker wakes up. */
async function wakeBackground(options: BootOptions = {}) {
  vi.resetModules();
  const { browser = 'chrome', placement = 'side', granted = true } = options;
  const calls: string[] = [];
  const fetched: Array<{ url: string; redirect?: string }> = [];
  let network: NetworkSnapshot | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const listeners: Record<string, any> = {};
  const event = (name: string) => ({
    addListener: (fn: unknown) => {
      listeners[name] = fn;
    },
  });

  vi.stubGlobal('__STATICGEO_TARGET__', browser);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => localStore.get(key) ?? null,
    setItem: (key: string, value: string) => localStore.set(key, value),
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    fetched.push({ url, redirect: init?.redirect });
    return options.respond?.(url) ?? new Response('', { status: 404 });
  });
  vi.stubGlobal('chrome', {
    runtime: {
      onInstalled: event('installed'),
      onMessage: event('message'),
      getURL: (p: string) => p,
    },
    storage: {
      onChanged: event('storage'),
      local: {
        get: async () => {
          await new Promise((r) => setTimeout(r, 5));
          return { staticgeo_settings_v1: { placement } };
        },
      },
    },
    action: { onClicked: event('click') },
    sidePanel: { open: () => calls.push('sidePanel.open'), setPanelBehavior: async () => {} },
    ...(browser === 'firefox' && {
      sidebarAction: { open: () => calls.push('sidebarAction.open') },
    }),
    scripting: { executeScript: async () => {} },
    permissions: { contains: async () => granted },
    tabs: {
      get: async () => TAB,
      create: () => calls.push('tabs.create'),
      sendMessage: async (_id: number, msg: { type: string; network?: NetworkSnapshot }) => {
        calls.push(msg.type);
        network = msg.network;
        return { ok: true, report: {} };
      },
    },
  });

  await import('../src/extension/background');
  return {
    calls,
    fetched,
    click: () => listeners.click(TAB),
    audit: async () => {
      await new Promise<void>((resolve) => {
        listeners.message({ type: 'AUDIT_TAB', tabId: 1 }, {}, () => resolve());
      });
      return network!;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStore.clear();
});

describe('toolbar click right after the background wakes up', () => {
  it('Chrome opens the docked panel the user chose', async () => {
    const bg = await wakeBackground({ placement: 'right' });
    bg.click();
    await settle();
    expect(bg.calls).toEqual(['TOGGLE_DOCK_DRAWER']);
  });

  it('Firefox opens the docked panel the user chose', async () => {
    await wakeBackground({ browser: 'firefox', placement: 'bottom' });
    await settle();
    const bg = await wakeBackground({ browser: 'firefox', placement: 'bottom' });
    bg.click();
    await settle();
    expect(bg.calls).toEqual(['TOGGLE_DOCK_DRAWER']);
  });

  it('Firefox opens the sidebar synchronously, as its user-gesture rule requires', async () => {
    const bg = await wakeBackground({ browser: 'firefox', placement: 'side' });
    bg.click();
    expect(bg.calls).toEqual(['sidebarAction.open']);
  });
});

describe('network probes', () => {
  it('captures initial HTML larger than 300 KB in full', async () => {
    const html = `<style>${'x'.repeat(400_000)}</style><main>End of page</main>`;
    const bg = await wakeBackground({
      respond: (url) => new Response(url === PAGE ? html : '', { status: 200 }),
    });
    const { initialHtml } = await bg.audit();
    expect(initialHtml?.body).toBe(html);
    expect(initialHtml?.truncated).toBe(false);
  });

  it('flags initial HTML over the size limit as truncated', async () => {
    const bg = await wakeBackground({
      respond: (url) => new Response(url === PAGE ? 'x'.repeat(5_000_001) : '', { status: 200 }),
    });
    expect((await bg.audit()).initialHtml?.truncated).toBe(true);
  });

  it('requests nothing without the origin permission', async () => {
    const bg = await wakeBackground({ granted: false });
    expect(await bg.audit()).toEqual({ permissionGranted: false });
    expect(bg.fetched).toEqual([]);
  });

  it('never requests a sitemap from another origin', async () => {
    const bg = await wakeBackground({
      respond: () => new Response('Sitemap: http://192.168.1.1/reboot', { status: 200 }),
    });
    const { sitemap } = await bg.audit();
    expect(sitemap?.status).toBe('unverified');
    expect(bg.fetched.every((f) => f.url.startsWith('https://example.com/'))).toBe(true);
  });

  it('prefers a declared sitemap on the same origin', async () => {
    const bg = await wakeBackground({
      respond: () =>
        new Response('Sitemap: https://cdn.example.net/s.xml\nSitemap: /own.xml', { status: 200 }),
    });
    expect((await bg.audit()).sitemap?.url).toBe('https://example.com/own.xml');
  });

  it('does not follow redirects, which could leave the authorized origin', async () => {
    const redirected = Object.defineProperty(new Response(null), 'type', {
      value: 'opaqueredirect',
    });
    const bg = await wakeBackground({ respond: () => redirected });
    const network = await bg.audit();
    expect(bg.fetched.every((f) => f.redirect === 'manual')).toBe(true);
    expect(network.robotsTxt?.status).toBe('unverified');
    expect(network.pageHeaders).toBeUndefined();
  });
});
