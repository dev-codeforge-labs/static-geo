import { parseRobotsTxt } from '../core/modules/access';
import type { NetworkSnapshot, ResourceProbe } from '../core/types';
import { EXT_VERSION, TARGET_BROWSER, extApi, isInspectableUrl } from './browser-api';
import type { BackgroundRequest, BackgroundResponse, ContentRequest } from './messages';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  type DrawerDock,
  type PanelPlacement,
  type StaticGeoSettings,
} from './storage';

// Large enough for real pages; anything longer is reported as truncated instead of compared.
const MAX_INITIAL_HTML_CHARS = 5_000_000;

const SETTINGS_MIRROR_KEY = 'staticgeo_settings_mirror';

/**
 * Firefox only lets sidebarAction.open() run synchronously inside the click handler, but
 * storage.local is async and the background may have just woken up. Its background page has
 * localStorage, so a copy there makes the settings available at once. Chrome workers have none.
 */
function readSettingsMirror(): StaticGeoSettings | null {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_MIRROR_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : null;
  } catch {
    return null;
  }
}

function setCachedSettings(next: StaticGeoSettings) {
  cachedSettings = next;
  settingsLoaded = true;
  if (TARGET_BROWSER !== 'firefox') return;
  try {
    globalThis.localStorage?.setItem(SETTINGS_MIRROR_KEY, JSON.stringify(next));
  } catch {
    // The mirror is only an optimization
  }
}

const mirroredSettings = TARGET_BROWSER === 'firefox' ? readSettingsMirror() : null;
let cachedSettings: StaticGeoSettings = mirroredSettings ?? { ...DEFAULT_SETTINGS };
let settingsLoaded = mirroredSettings !== null;

async function syncChromePanelBehavior(placement: PanelPlacement) {
  if (TARGET_BROWSER === 'chrome' && extApi.sidePanel?.setPanelBehavior) {
    try {
      await extApi.sidePanel.setPanelBehavior({
        openPanelOnActionClick: placement === 'side',
      });
    } catch {
      // Ignore on unsupported versions
    }
  }
}

async function refreshCachedSettings() {
  setCachedSettings(await loadSettings());
  await syncChromePanelBehavior(cachedSettings.placement);
}

extApi.runtime.onInstalled.addListener(() => {
  refreshCachedSettings();
});
extApi.storage.onChanged.addListener(() => {
  refreshCachedSettings();
});
const initialSettingsLoad = refreshCachedSettings();

async function ensureContentScript(tabId: number): Promise<void> {
  await extApi.scripting.executeScript({
    target: { tabId },
    files: ['content.js'],
  });
}

function isPermissionError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('permission') ||
    msg.includes('cannot access') ||
    msg.includes('missing host') ||
    msg.includes('not allowed') ||
    msg.includes('activeTab'.toLowerCase())
  );
}

async function resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab | null> {
  if (typeof explicitTabId === 'number') {
    try {
      return await extApi.tabs.get(explicitTabId);
    } catch {
      // fall through to active tab lookup
    }
  }

  const queries: chrome.tabs.QueryInfo[] = [
    { active: true, lastFocusedWindow: true },
    { active: true, currentWindow: true },
    { active: true },
  ];

  for (const q of queries) {
    try {
      const tabs = await extApi.tabs.query(q);
      const webTab = tabs.find((t) => isInspectableUrl(t.url));
      if (webTab) return webTab;
      if (tabs[0]?.id) return tabs[0];
    } catch {
      // continue to next query fallback
    }
  }

  return null;
}

async function fetchBackgroundResource(
  url: string,
  maxChars = 120_000,
): Promise<ResourceProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      // A redirect could leave the authorized origin, so it is never followed
      redirect: 'manual',
      signal: controller.signal,
    });
    if (resp.type === 'opaqueredirect') {
      return { url, status: 'unverified', error: 'Redirected (redirects are not followed)' };
    }
    const headers: Record<string, string> = {};
    resp.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    const body = await resp.text();
    if (resp.status >= 200 && resp.status < 300) {
      return {
        url,
        status: 'found',
        httpStatus: resp.status,
        body: body.slice(0, maxChars),
        headers,
        truncated: body.length > maxChars,
      };
    }
    if (resp.status === 404 || resp.status === 410) {
      return { url, status: 'missing', httpStatus: resp.status, headers };
    }
    return {
      url,
      status: 'unverified',
      httpStatus: resp.status,
      headers,
      error: `HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      url,
      status: 'unverified',
      error: err instanceof Error ? err.message : 'Network error or blocked by WAF',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeOriginFromBackground(pageUrl: string): Promise<NetworkSnapshot> {
  let origin = '';
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return { permissionGranted: false };
  }

  let hasOriginPermission = false;
  try {
    hasOriginPermission = await extApi.permissions.contains({
      origins: [`${origin}/*`],
    });
  } catch {
    hasOriginPermission = false;
  }

  if (!hasOriginPermission) {
    return { permissionGranted: false };
  }

  const [initialHtml, robotsTxt, llmsTxt, llmsFullTxt] = await Promise.all([
    fetchBackgroundResource(pageUrl, MAX_INITIAL_HTML_CHARS),
    fetchBackgroundResource(`${origin}/robots.txt`, 80_000),
    fetchBackgroundResource(`${origin}/llms.txt`, 80_000),
    fetchBackgroundResource(`${origin}/llms-full.txt`, 40_000),
  ]);

  let sitemapUrl = `${origin}/sitemap.xml`;
  if (robotsTxt.status === 'found' && robotsTxt.body) {
    const parsed = parseRobotsTxt(robotsTxt.body);
    const declared = parsed.sitemaps.flatMap((raw) => {
      try {
        return [new URL(raw, origin)];
      } catch {
        return [];
      }
    });
    if (declared.length > 0) {
      sitemapUrl = (declared.find((u) => u.origin === origin) ?? declared[0]).href;
    }
  }
  const sitemap: ResourceProbe =
    new URL(sitemapUrl).origin === origin
      ? await fetchBackgroundResource(sitemapUrl, 80_000)
      : {
          url: sitemapUrl,
          status: 'unverified',
          error: 'Sitemap is hosted on another origin and was not requested.',
        };

  return {
    permissionGranted: true,
    pageHeaders: initialHtml.status === 'found' ? initialHtml.headers : undefined,
    pageHttpStatus: initialHtml.httpStatus,
    initialHtml,
    robotsTxt,
    llmsTxt,
    llmsFullTxt,
    sitemap,
  };
}

// Toolbar icon click handler: calls sidebarAction.open() / sidePanel.open() synchronously
// BEFORE any await so Firefox/Chrome user-gesture requirement is preserved.
extApi.action.onClicked.addListener((tab) => {
  // In Chrome this event only fires when the panel is docked (openPanelOnActionClick handles the
  // native side panel), so a worker that has just woken up can wait for the saved placement.
  if (TARGET_BROWSER === 'chrome' && !settingsLoaded) {
    initialSettingsLoad.then(() => handleActionClick(tab));
    return;
  }
  handleActionClick(tab);
});

function handleActionClick(tab: chrome.tabs.Tab) {
  const placement = cachedSettings.placement;

  if (placement === 'right' || placement === 'bottom') {
    const dock: DrawerDock = placement;
    const sizePct =
      dock === 'right' ? cachedSettings.drawerWidthPct : cachedSettings.drawerHeightPct;

    if (tab.id && isInspectableUrl(tab.url)) {
      ensureContentScript(tab.id)
        .then(() =>
          extApi.tabs.sendMessage(tab.id!, {
            type: 'TOGGLE_DOCK_DRAWER',
            tabId: tab.id!,
            dock,
            sizePct,
          } satisfies ContentRequest),
        )
        .catch(() => {
          extApi.tabs.create({
            url: extApi.runtime.getURL(`panel.html?mode=tab&tabId=${tab.id}`),
          });
        });
    } else if (tab.id) {
      extApi.tabs.create({
        url: extApi.runtime.getURL(`panel.html?mode=tab&tabId=${tab.id}`),
      });
    }
    return;
  }

  // Native Side Panel / Sidebar mode
  if (TARGET_BROWSER === 'firefox' && extApi.sidebarAction?.open) {
    try {
      extApi.sidebarAction.open();
    } catch {
      // ignore
    }
    // Pre-inject content script while activeTab gesture is active
    if (tab.id && isInspectableUrl(tab.url)) {
      ensureContentScript(tab.id).catch(() => {});
    }
  } else if (TARGET_BROWSER === 'chrome' && extApi.sidePanel?.open && tab.windowId) {
    try {
      extApi.sidePanel.open({ windowId: tab.windowId });
    } catch {
      // ignore
    }
  }
}

extApi.runtime.onMessage.addListener(
  (msg: BackgroundRequest, _sender, sendResponse: (res: BackgroundResponse) => void) => {
    if (!msg || typeof msg !== 'object') return false;

    (async () => {
      try {
        if (msg.type === 'SYNC_PLACEMENT') {
          setCachedSettings({ ...cachedSettings, placement: msg.placement });
          await syncChromePanelBehavior(msg.placement);
          sendResponse({ ok: true });
          return;
        }

        if (msg.type === 'GET_ACTIVE_TAB') {
          const tab = await resolveTargetTab();
          sendResponse({ ok: true, tabId: tab?.id, url: tab?.url });
          return;
        }

        if (msg.type === 'AUDIT_TAB') {
          const tab = await resolveTargetTab(msg.tabId);
          if (!tab?.id || !tab.url) {
            sendResponse({ ok: false, error: 'No active web tab detected. Open an http(s) page and try again.' });
            return;
          }
          if (!isInspectableUrl(tab.url)) {
            sendResponse({
              ok: false,
              restricted: true,
              tabId: tab.id,
              url: tab.url,
              error: `Cannot inspect restricted URL: ${tab.url}`,
            });
            return;
          }

          let origin = '';
          try {
            origin = new URL(tab.url).origin;
          } catch {
            // ignore
          }

          try {
            await ensureContentScript(tab.id);
          } catch (err) {
            if (isPermissionError(err) && origin) {
              sendResponse({
                ok: false,
                needsPermission: true,
                origin,
                tabId: tab.id,
                url: tab.url,
                error: `Host access is needed to inspect ${origin} from this panel.`,
              });
              return;
            }
            throw err;
          }

          const network = await probeOriginFromBackground(tab.url);

          const res = (await extApi.tabs.sendMessage(tab.id, {
            type: 'RUN_CONTENT_AUDIT',
            url: tab.url,
            network,
            pageProfileOverride: msg.pageProfileOverride,
            targetBrowser: TARGET_BROWSER,
            version: EXT_VERSION,
          } satisfies ContentRequest)) as BackgroundResponse;

          if (res && res.ok && 'report' in res) {
            sendResponse({ ok: true, report: res.report, tabId: tab.id });
          } else {
            sendResponse({
              ok: false,
              error: (res && !res.ok && res.error) || 'Content audit failed.',
            });
          }
          return;
        }

        if (msg.type === 'HIGHLIGHT_ELEMENT') {
          const tab = await resolveTargetTab(msg.tabId);
          if (!tab?.id) {
            sendResponse({ ok: false, error: 'No target tab.' });
            return;
          }
          await ensureContentScript(tab.id);
          await extApi.tabs.sendMessage(tab.id, {
            type: 'HIGHLIGHT_SELECTOR',
            selector: msg.selector,
          } satisfies ContentRequest);
          sendResponse({ ok: true, tabId: tab.id });
          return;
        }

        if (msg.type === 'OPEN_DOCK_DRAWER') {
          const tab = await resolveTargetTab(msg.tabId);
          if (!tab?.id || !tab.url || !isInspectableUrl(tab.url)) {
            sendResponse({
              ok: false,
              restricted: true,
              error: 'Cannot dock panel on this browser internal page.',
            });
            return;
          }
          const settings = await loadSettings();
          const defaultSize =
            msg.dock === 'right' ? settings.drawerWidthPct : settings.drawerHeightPct;

          try {
            await ensureContentScript(tab.id);
          } catch (err) {
            if (isPermissionError(err)) {
              const origin = new URL(tab.url).origin;
              sendResponse({
                ok: false,
                needsPermission: true,
                origin,
                tabId: tab.id,
                url: tab.url,
                error: `Host access is needed to dock StaticGEO onto ${origin}.`,
              });
              return;
            }
            throw err;
          }

          await extApi.tabs.sendMessage(tab.id, {
            type: 'OPEN_DOCK_DRAWER',
            tabId: tab.id,
            dock: msg.dock,
            sizePct: msg.sizePct ?? defaultSize,
          } satisfies ContentRequest);
          sendResponse({ ok: true, tabId: tab.id });
          return;
        }

        if (msg.type === 'CLOSE_DOCK_DRAWER') {
          const tab = await resolveTargetTab(msg.tabId);
          if (tab?.id) {
            try {
              await extApi.tabs.sendMessage(tab.id, {
                type: 'CLOSE_DOCK_DRAWER',
              } satisfies ContentRequest);
            } catch {
              // tab may not have content script
            }
          }
          sendResponse({ ok: true });
          return;
        }

        if (msg.type === 'RESIZE_DOCK_DRAWER') {
          const tab = await resolveTargetTab(msg.tabId);
          if (tab?.id) {
            await extApi.tabs.sendMessage(tab.id, {
              type: 'RESIZE_DOCK_DRAWER',
              dock: msg.dock,
              sizePct: msg.sizePct,
            } satisfies ContentRequest);
          }
          sendResponse({ ok: true });
          return;
        }

        if (msg.type === 'OPEN_FULL_TAB') {
          const tab = await resolveTargetTab(msg.tabId);
          const params = new URLSearchParams({ mode: 'tab' });
          if (tab?.id) params.set('tabId', String(tab.id));
          if (msg.requestOrigin) params.set('requestOrigin', msg.requestOrigin);
          await extApi.tabs.create({
            url: extApi.runtime.getURL(`panel.html?${params.toString()}`),
          });
          sendResponse({ ok: true });
          return;
        }

        if (msg.type === 'OPEN_SIDE_PANEL') {
          const tab = await resolveTargetTab(msg.tabId);
          if (TARGET_BROWSER === 'firefox' && extApi.sidebarAction?.open) {
            await extApi.sidebarAction.open();
          } else if (TARGET_BROWSER === 'chrome' && extApi.sidePanel?.open && tab?.windowId) {
            await extApi.sidePanel.open({ windowId: tab.windowId });
          }
          sendResponse({ ok: true });
          return;
        }

        sendResponse({ ok: false, error: 'Unknown message type.' });
      } catch (err) {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    })();

    return true;
  },
);
