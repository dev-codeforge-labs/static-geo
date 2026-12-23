import { runStaticGeoAudit } from '../core/engine';
import { parseRobotsTxt } from '../core/modules/access';
import type { DomExtraMetrics, NetworkSnapshot, ResourceProbe } from '../core/types';
import { buildSelector } from '../core/utils';
import { extApi } from './browser-api';
import type { ContentRequest } from './messages';
import type { DrawerDock } from './storage';

declare global {
  interface Window {
    __STATICGEO_CONTENT_INITIALIZED__?: boolean;
  }
}

const DRAWER_HOST_ID = 'staticgeo-dock-drawer-host';
const HIGHLIGHT_STYLE_ID = 'staticgeo-highlight-style';

function computeDomExtras(): DomExtraMetrics {
  const fullHtmlLen = document.documentElement?.outerHTML?.length || 1;
  const fullTextLen = (document.body?.textContent || '').trim().length;
  const visibleTextLen = (document.body?.innerText || '').trim().length;

  let hiddenTextRatioPct = 0;
  if (fullTextLen > 100 && visibleTextLen <= fullTextLen) {
    hiddenTextRatioPct = Math.min(
      100,
      Math.max(0, Math.round(((fullTextLen - visibleTextLen) / fullTextLen) * 100)),
    );
  }

  let hasBlockingOverlay = false;
  let overlaySelector: string | undefined;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const viewportArea = vw * vh;

  const candidates = Array.from(document.querySelectorAll('div, section, aside, dialog'));
  for (let i = 0; i < Math.min(candidates.length, 300); i++) {
    const el = candidates[i];
    if (el.id === DRAWER_HOST_ID) continue;
    const style = window.getComputedStyle(el);
    if (style.position !== 'fixed' && style.position !== 'sticky') continue;
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      continue;
    }
    const z = Number.parseInt(style.zIndex || '0', 10);
    if (!Number.isFinite(z) || z < 50) continue;
    const rect = el.getBoundingClientRect();
    const areaRatio = (rect.width * rect.height) / Math.max(viewportArea, 1);
    if (areaRatio >= 0.45 && style.pointerEvents !== 'none') {
      hasBlockingOverlay = true;
      overlaySelector = buildSelector(el);
      break;
    }
  }

  return {
    hiddenTextRatioPct,
    hasBlockingOverlay,
    overlaySelector,
    renderedTextLength: visibleTextLen,
    rawHtmlLength: fullHtmlLen,
  };
}

async function probeSameOriginText(url: string, maxChars = 120_000): Promise<ResourceProbe> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const resp = await fetch(url, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    const text = await resp.text();
    if (resp.status >= 200 && resp.status < 300) {
      return {
        url,
        status: 'found',
        httpStatus: resp.status,
        body: text.slice(0, maxChars),
      };
    }
    if (resp.status === 404 || resp.status === 410) {
      return { url, status: 'missing', httpStatus: resp.status };
    }
    return {
      url,
      status: 'unverified',
      httpStatus: resp.status,
      error: `HTTP ${resp.status}`,
    };
  } catch (err) {
    return {
      url,
      status: 'unverified',
      error: err instanceof Error ? err.message : 'Fetch blocked or timed out',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function enrichSameOriginNetwork(
  url: string,
  incoming: NetworkSnapshot,
): Promise<NetworkSnapshot> {
  if (incoming.permissionGranted) return incoming;
  let origin = '';
  try {
    origin = new URL(url).origin;
  } catch {
    return incoming;
  }

  const [robotsTxt, llmsTxt, llmsFullTxt, initialHtml] = await Promise.all([
    incoming.robotsTxt ?? probeSameOriginText(`${origin}/robots.txt`),
    incoming.llmsTxt ?? probeSameOriginText(`${origin}/llms.txt`),
    incoming.llmsFullTxt ?? probeSameOriginText(`${origin}/llms-full.txt`, 40_000),
    incoming.initialHtml ?? probeSameOriginText(url, 300_000),
  ]);

  let sitemapUrl = `${origin}/sitemap.xml`;
  if (robotsTxt.status === 'found' && robotsTxt.body) {
    const parsed = parseRobotsTxt(robotsTxt.body);
    if (parsed.sitemaps[0]) {
      try {
        const candidate = new URL(parsed.sitemaps[0], origin);
        if (candidate.origin === origin) {
          sitemapUrl = candidate.href;
        }
      } catch {
        // ignore invalid sitemap URL
      }
    }
  }
  const sitemap = incoming.sitemap ?? (await probeSameOriginText(sitemapUrl, 80_000));

  return {
    ...incoming,
    robotsTxt,
    llmsTxt,
    llmsFullTxt,
    sitemap,
    initialHtml,
  };
}

function highlightElement(selector: string): boolean {
  if (!selector || selector === 'document' || selector === 'head') return false;
  let target: Element | null = null;
  try {
    target = document.querySelector(selector);
  } catch {
    return false;
  }
  if (!target) return false;

  if (!document.getElementById(HIGHLIGHT_STYLE_ID)) {
    const style = document.createElement('style');
    style.id = HIGHLIGHT_STYLE_ID;
    style.textContent = `
      @keyframes staticgeoPulse {
        0% { outline: 3px solid #10b981; outline-offset: 2px; box-shadow: 0 0 0 6px rgba(16,185,129,0.28); }
        50% { outline: 3px solid #38bdf8; outline-offset: 4px; box-shadow: 0 0 0 10px rgba(56,189,248,0.2); }
        100% { outline: 3px solid #10b981; outline-offset: 2px; box-shadow: 0 0 0 6px rgba(16,185,129,0.28); }
      }
      .staticgeo-highlighted-el {
        animation: staticgeoPulse 0.9s ease-in-out 3 !important;
        scroll-margin-top: 90px !important;
      }
    `;
    document.head?.appendChild(style);
  }

  document.querySelectorAll('.staticgeo-highlighted-el').forEach((el) => {
    el.classList.remove('staticgeo-highlighted-el');
  });

  target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  target.classList.add('staticgeo-highlighted-el');
  setTimeout(() => {
    target?.classList.remove('staticgeo-highlighted-el');
  }, 2900);
  return true;
}

function applyDrawerSize(host: HTMLElement, dock: DrawerDock, sizePct: number) {
  const clamped = Math.max(22, Math.min(92, Math.round(sizePct)));
  host.dataset.dock = dock;
  host.dataset.sizePct = String(clamped);

  if (dock === 'right') {
    host.style.cssText = [
      'position: fixed',
      'top: 0',
      'right: 0',
      'bottom: 0',
      'left: auto',
      `width: ${clamped}vw`,
      'min-width: 320px',
      'max-width: 92vw',
      'height: 100vh',
      'z-index: 2147483647',
      'box-shadow: -8px 0 32px rgba(0, 0, 0, 0.35)',
      'display: flex',
      'flex-direction: row',
      'background: #0f172a',
      'border-left: 2px solid #38bdf8',
    ].join(';');
  } else {
    host.style.cssText = [
      'position: fixed',
      'left: 0',
      'right: 0',
      'bottom: 0',
      'top: auto',
      'width: 100vw',
      `height: ${clamped}vh`,
      'min-height: 220px',
      'max-height: 92vh',
      'z-index: 2147483647',
      'box-shadow: 0 -8px 32px rgba(0, 0, 0, 0.35)',
      'display: flex',
      'flex-direction: column',
      'background: #0f172a',
      'border-top: 2px solid #38bdf8',
    ].join(';');
  }
}

function closeDockDrawer() {
  const existing = document.getElementById(DRAWER_HOST_ID);
  if (existing) existing.remove();
}

function openDockDrawer(tabId: number, dock: DrawerDock, sizePct: number) {
  const existing = document.getElementById(DRAWER_HOST_ID);
  if (existing) {
    if (existing.dataset.dock === dock) {
      applyDrawerSize(existing, dock, sizePct);
      return;
    }
    // Switching between right <-> bottom: recreate host with matching drag handle & iframe mode
    existing.remove();
  }

  const host = document.createElement('div');
  host.id = DRAWER_HOST_ID;
  applyDrawerSize(host, dock, sizePct);

  const shadow = host.attachShadow({ mode: 'open' });
  const isRight = dock === 'right';
  const style = document.createElement('style');
  style.textContent = `
    :host { all: initial; }
    .sg-wrapper {
      display: flex;
      flex-direction: ${isRight ? 'row' : 'column'};
      width: 100%;
      height: 100%;
      background: #0f172a;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .sg-resize-bar {
      ${isRight ? 'width: 10px; height: 100%; cursor: ew-resize; border-right: 1px solid rgba(148, 163, 184, 0.25);' : 'height: 10px; width: 100%; cursor: ns-resize; border-bottom: 1px solid rgba(148, 163, 184, 0.25);'}
      background: linear-gradient(${isRight ? '180deg' : '90deg'}, #0f172a, #1e293b, #0f172a);
      display: flex;
      align-items: center;
      justify-content: center;
      user-select: none;
      flex-shrink: 0;
    }
    .sg-resize-bar:hover {
      background: #1e3a5f;
    }
    .sg-grip {
      ${isRight ? 'width: 4px; height: 48px;' : 'width: 48px; height: 4px;'}
      border-radius: 999px;
      background: #64748b;
    }
    .sg-frame {
      flex: 1;
      width: 100%;
      height: 100%;
      border: none;
      background: transparent;
    }
  `;

  const wrapper = document.createElement('div');
  wrapper.className = 'sg-wrapper';

  const resizeBar = document.createElement('div');
  resizeBar.className = 'sg-resize-bar';
  resizeBar.title = isRight
    ? 'Drag horizontally to resize StaticGEO panel'
    : 'Drag vertically to resize StaticGEO panel';
  const grip = document.createElement('div');
  grip.className = 'sg-grip';
  resizeBar.appendChild(grip);

  const iframe = document.createElement('iframe');
  iframe.className = 'sg-frame';
  iframe.src = extApi.runtime.getURL(
    `panel.html?mode=${encodeURIComponent(dock)}&tabId=${encodeURIComponent(String(tabId))}`,
  );

  // Drag resize logic (horizontal for right dock, vertical for bottom dock)
  let dragging = false;
  const onMove = (e: MouseEvent) => {
    if (!dragging) return;
    if (isRight) {
      const vw = window.innerWidth || 1200;
      const newPx = Math.max(320, Math.min(vw * 0.92, vw - e.clientX));
      const pct = Math.round((newPx / vw) * 100);
      applyDrawerSize(host, 'right', pct);
    } else {
      const vh = window.innerHeight || 800;
      const newPx = Math.max(220, Math.min(vh * 0.92, vh - e.clientY));
      const pct = Math.round((newPx / vh) * 100);
      applyDrawerSize(host, 'bottom', pct);
    }
  };
  const onUp = () => {
    if (!dragging) return;
    dragging = false;
    iframe.style.pointerEvents = 'auto';
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
  };
  resizeBar.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    iframe.style.pointerEvents = 'none';
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  });

  wrapper.appendChild(resizeBar);
  wrapper.appendChild(iframe);
  shadow.appendChild(style);
  shadow.appendChild(wrapper);
  document.documentElement.appendChild(host);
}

if (!window.__STATICGEO_CONTENT_INITIALIZED__) {
  window.__STATICGEO_CONTENT_INITIALIZED__ = true;

  extApi.runtime.onMessage.addListener((msg: ContentRequest, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    if (msg.type === 'RUN_CONTENT_AUDIT') {
      (async () => {
        try {
          const domExtras = computeDomExtras();
          const enrichedNetwork = await enrichSameOriginNetwork(msg.url, msg.network);
          const report = runStaticGeoAudit({
            url: msg.url,
            doc: document,
            network: enrichedNetwork,
            domExtras,
            pageProfileOverride: msg.pageProfileOverride,
            targetBrowser: msg.targetBrowser,
            version: msg.version,
          });
          sendResponse({ ok: true, report });
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      })();
      return true;
    }

    if (msg.type === 'HIGHLIGHT_SELECTOR') {
      const ok = highlightElement(msg.selector);
      sendResponse({ ok });
      return false;
    }

    if (msg.type === 'TOGGLE_DOCK_DRAWER') {
      const existing = document.getElementById(DRAWER_HOST_ID);
      if (existing && existing.dataset.dock === msg.dock) {
        closeDockDrawer();
      } else {
        openDockDrawer(msg.tabId, msg.dock, msg.sizePct);
      }
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'OPEN_DOCK_DRAWER') {
      openDockDrawer(msg.tabId, msg.dock, msg.sizePct);
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'CLOSE_DOCK_DRAWER') {
      closeDockDrawer();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'RESIZE_DOCK_DRAWER') {
      const host = document.getElementById(DRAWER_HOST_ID);
      if (host) applyDrawerSize(host, msg.dock, msg.sizePct);
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });
}
