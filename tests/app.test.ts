import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runStaticGeoAudit } from '../src/core/engine';

type Listener = (...args: unknown[]) => void;
interface PendingAudit {
  tabId?: number;
  finish: (url: string) => Promise<void>;
}

const OWN_WINDOW = 1;
const OTHER_WINDOW = 2;
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const NAVIGATION_WAIT = 450;

let audits: PendingAudit[];
let listeners: Record<string, Set<Listener>>;
let root: HTMLElement;

function reportFor(url: string) {
  const doc = new DOMParser().parseFromString('<main><h1>Page</h1></main>', 'text/html');
  return runStaticGeoAudit({ url, doc });
}
const emit = async (name: string, ...args: unknown[]) => {
  listeners[name].forEach((fn) => fn(...args));
  await wait();
};
const shows = (url: string) => root.textContent!.includes(url);

beforeEach(async () => {
  vi.resetModules();
  audits = [];
  listeners = { activated: new Set(), updated: new Set() };
  const event = (name: string) => ({
    addListener: (fn: Listener) => listeners[name].add(fn),
    removeListener: (fn: Listener) => listeners[name].delete(fn),
  });
  vi.stubGlobal('chrome', {
    storage: { local: { get: async () => ({}), set: async () => {} } },
    windows: { getCurrent: async () => ({ id: OWN_WINDOW }) },
    tabs: { onActivated: event('activated'), onUpdated: event('updated') },
    runtime: {
      sendMessage: (msg: { type: string; tabId?: number }) =>
        new Promise((resolve) => {
          audits.push({
            tabId: msg.tabId,
            finish: async (url) => {
              resolve({ ok: true, report: reportFor(url), tabId: msg.tabId ?? 1 });
              await wait();
            },
          });
        }),
    },
  });
  const { App } = await import('../src/ui/App');
  root = document.body.appendChild(document.createElement('div'));
  render(h(App, null), root);
  await vi.waitFor(() => expect(audits).toHaveLength(1));
  await wait();
});

afterEach(() => {
  render(null, root);
  root.remove();
  vi.unstubAllGlobals();
});

describe('the panel only reports on the page being shown', () => {
  it('ignores a slow audit of the previous tab', async () => {
    await emit('activated', { tabId: 2, windowId: OWN_WINDOW });
    await audits[1].finish('https://second.example/');
    await audits[0].finish('https://first.example/');
    expect(shows('https://second.example/')).toBe(true);
    expect(shows('https://first.example/')).toBe(false);
  });

  it('ignores tab switches in other windows', async () => {
    await audits[0].finish('https://first.example/');
    await emit('activated', { tabId: 9, windowId: OTHER_WINDOW });
    expect(audits).toHaveLength(1);
    expect(shows('https://first.example/')).toBe(true);
  });

  it('drops the old report and re-audits when the tab navigates', async () => {
    await audits[0].finish('https://first.example/');
    await emit('updated', 1, { status: 'loading', url: 'https://first.example/next' });
    expect(shows('https://first.example/')).toBe(false);
    await emit('updated', 1, { status: 'complete' });
    await wait(NAVIGATION_WAIT);
    expect(audits).toHaveLength(2);
    expect(audits[1].tabId).toBe(1);
    await audits[1].finish('https://first.example/next');
    expect(shows('https://first.example/next')).toBe(true);
  });

  it('re-audits single-page navigations that only report a URL', async () => {
    await audits[0].finish('https://first.example/');
    await emit('updated', 1, { url: 'https://first.example/route' });
    await wait(NAVIGATION_WAIT);
    expect(audits).toHaveLength(2);
  });

  it('ignores updates in other tabs and jumps within the same page', async () => {
    await audits[0].finish('https://first.example/');
    await emit('updated', 5, { status: 'complete', url: 'https://other.example/' });
    await emit('updated', 1, { url: 'https://first.example/#section' });
    await wait(NAVIGATION_WAIT);
    expect(audits).toHaveLength(1);
    expect(shows('https://first.example/')).toBe(true);
  });
});
