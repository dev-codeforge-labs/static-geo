import { runStaticGeoAudit } from '../core/engine';
import type { AuditReport, DomExtraMetrics, PageProfileSelection } from '../core/types';
import { EXT_VERSION, TARGET_BROWSER, extApi, isInspectableUrl } from './browser-api';

interface DevtoolsSnapshot {
  url: string;
  html: string;
  domExtras: DomExtraMetrics;
}

export function evalInInspectedWindow<T>(code: string): Promise<T> {
  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const firefoxEval = (globalThis as any).browser?.devtools?.inspectedWindow?.eval;
    if (typeof firefoxEval === 'function') {
      firefoxEval(code)
        .then((res: [T, unknown]) => {
          const [value, err] = Array.isArray(res) ? res : [res as unknown as T, undefined];
          if (err) {
            const errMsg =
              typeof err === 'object' && err && 'value' in err
                ? String((err as { value: unknown }).value)
                : String(err);
            reject(new Error(errMsg));
          } else {
            resolve(value);
          }
        })
        .catch(reject);
      return;
    }

    const chromeEval = extApi.devtools?.inspectedWindow?.eval;
    if (typeof chromeEval !== 'function') {
      reject(new Error('DevTools inspectedWindow.eval is not available.'));
      return;
    }

    try {
      chromeEval(code, (result, exceptionInfo) => {
        if (exceptionInfo) {
          reject(
            new Error(
              exceptionInfo.value || exceptionInfo.description || 'DevTools evaluation error',
            ),
          );
        } else {
          resolve(result as T);
        }
      });
    } catch (err) {
      reject(err);
    }
  });
}

export async function auditViaDevtoolsEval(
  pageProfileOverride?: PageProfileSelection,
): Promise<AuditReport> {
  const snapshot = await evalInInspectedWindow<DevtoolsSnapshot>(`(() => {
    const fullHtml = document.documentElement ? document.documentElement.outerHTML : '';
    const fullTextLen = (document.body && document.body.textContent ? document.body.textContent : '').trim().length;
    const visibleTextLen = (document.body && document.body.innerText ? document.body.innerText : '').trim().length;
    let hiddenTextRatioPct = 0;
    if (fullTextLen > 100 && visibleTextLen <= fullTextLen) {
      hiddenTextRatioPct = Math.min(100, Math.max(0, Math.round(((fullTextLen - visibleTextLen) / fullTextLen) * 100)));
    }
    let hasBlockingOverlay = false;
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const area = Math.max(vw * vh, 1);
    const els = document.querySelectorAll('div, section, aside, dialog');
    for (let i = 0; i < Math.min(els.length, 250); i++) {
      const el = els[i];
      if (el.id === 'staticgeo-dock-drawer-host') continue;
      const st = window.getComputedStyle(el);
      if (st.position !== 'fixed' && st.position !== 'sticky') continue;
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
      const z = parseInt(st.zIndex || '0', 10);
      if (!isFinite(z) || z < 50) continue;
      const r = el.getBoundingClientRect();
      if ((r.width * r.height) / area >= 0.45 && st.pointerEvents !== 'none') {
        hasBlockingOverlay = true;
        break;
      }
    }
    return {
      url: location.href,
      html: fullHtml,
      domExtras: {
        hiddenTextRatioPct,
        hasBlockingOverlay,
        renderedTextLength: visibleTextLen,
        rawHtmlLength: fullHtml.length || 1
      }
    };
  })()`);

  if (!snapshot || !isInspectableUrl(snapshot.url)) {
    throw new Error(`Cannot inspect restricted URL: ${snapshot?.url || 'unknown'}`);
  }

  const doc = new DOMParser().parseFromString(snapshot.html, 'text/html');
  return runStaticGeoAudit({
    url: snapshot.url,
    doc,
    network: { permissionGranted: false },
    domExtras: snapshot.domExtras,
    pageProfileOverride,
    targetBrowser: TARGET_BROWSER,
    version: EXT_VERSION,
  });
}

export async function highlightViaDevtoolsEval(selector: string): Promise<boolean> {
  if (!selector || selector === 'document' || selector === 'head') return false;
  const serialized = JSON.stringify(selector);
  return evalInInspectedWindow<boolean>(`(() => {
    try {
      const el = document.querySelector(${serialized});
      if (!el) return false;
      if (!document.getElementById('staticgeo-highlight-style')) {
        const s = document.createElement('style');
        s.id = 'staticgeo-highlight-style';
        s.textContent = '@keyframes staticgeoPulse{0%{outline:3px solid #10b981;outline-offset:2px}50%{outline:3px solid #38bdf8;outline-offset:4px}100%{outline:3px solid #10b981;outline-offset:2px}}.staticgeo-highlighted-el{animation:staticgeoPulse .9s ease-in-out 3!important;scroll-margin-top:90px!important}';
        document.head && document.head.appendChild(s);
      }
      document.querySelectorAll('.staticgeo-highlighted-el').forEach(n => n.classList.remove('staticgeo-highlighted-el'));
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('staticgeo-highlighted-el');
      setTimeout(() => el.classList.remove('staticgeo-highlighted-el'), 2900);
      return true;
    } catch {
      return false;
    }
  })()`);
}
