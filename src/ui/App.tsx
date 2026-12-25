import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { AuditCategory, AuditReport, PageProfileSelection } from '../core/types';
import { extApi } from '../extension/browser-api';
import {
  auditViaDevtoolsEval,
  highlightViaDevtoolsEval,
} from '../extension/devtools-bridge';
import type { BackgroundRequest, BackgroundResponse } from '../extension/messages';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  type DrawerDock,
  type StaticGeoSettings,
} from '../extension/storage';
import { getUiMessages } from '../i18n';
import { DashboardTab } from './components/DashboardTab';
import { ExportTab } from './components/ExportTab';
import { Header } from './components/Header';
import { ModuleTab } from './components/ModuleTab';
import { SettingsModal } from './components/SettingsModal';

type ActiveTab = 'dashboard' | AuditCategory | 'export';

function getInitialUrlParams(): { mode: string; tabId?: number; requestOrigin?: string } {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get('mode') || 'sidepanel';
  const rawTab = params.get('tabId');
  const parsed = rawTab ? Number.parseInt(rawTab, 10) : NaN;
  const devtoolsTabId = extApi.devtools?.inspectedWindow?.tabId;
  const tabId = Number.isFinite(parsed)
    ? parsed
    : typeof devtoolsTabId === 'number'
      ? devtoolsTabId
      : undefined;
  const requestOrigin = params.get('requestOrigin') || undefined;
  return { mode, tabId, requestOrigin };
}

function stripHash(url: string): string {
  return url.split('#')[0];
}

function applyThemeAndScale(settings: StaticGeoSettings) {
  const root = document.documentElement;
  root.dataset.scale = settings.uiScale;
  if (settings.theme === 'auto') {
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = prefersDark ? 'dark' : 'light';
  } else {
    root.dataset.theme = settings.theme;
  }
}

export function App() {
  const [{ mode, tabId: initialTabId, requestOrigin: initialRequestOrigin }] =
    useState(getInitialUrlParams);
  const [targetTabId, setTargetTabId] = useState<number | undefined>(initialTabId);
  const [settings, setSettings] = useState<StaticGeoSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [profileOverride, setProfileOverride] = useState<PageProfileSelection>('auto');
  const [report, setReport] = useState<AuditReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restricted, setRestricted] = useState(false);
  const [pendingPermissionOrigin, setPendingPermissionOrigin] = useState<string | null>(
    initialRequestOrigin ?? null,
  );
  const [pendingDockAction, setPendingDockAction] = useState<DrawerDock | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [drawerExpanded, setDrawerExpanded] = useState(false);

  // Only the most recent audit may touch the UI; slower earlier ones are discarded
  const auditSeq = useRef(0);
  const auditedUrl = useRef<string | null>(null);

  const messages = getUiMessages(settings.language);

  const sendBg = useCallback(async (msg: BackgroundRequest): Promise<BackgroundResponse> => {
    return (await extApi.runtime.sendMessage(msg)) as BackgroundResponse;
  }, []);

  const runAudit = useCallback(
    async (explicitTabId?: number, explicitProfile?: PageProfileSelection) => {
      const seq = ++auditSeq.current;
      const isStale = () => seq !== auditSeq.current;
      setLoading(true);
      setError(null);
      setRestricted(false);
      setPendingPermissionOrigin(null);
      const effectiveProfile = explicitProfile ?? profileOverride;
      const resolvedTabId =
        explicitTabId ??
        targetTabId ??
        (mode === 'devtools' ? extApi.devtools?.inspectedWindow?.tabId : undefined);

      try {
        const res = await sendBg({
          type: 'AUDIT_TAB',
          tabId: resolvedTabId,
          pageProfileOverride: effectiveProfile,
        });
        if (isStale()) return;
        if (res && res.ok && 'report' in res) {
          auditedUrl.current = res.report.meta.url;
          setReport(res.report);
          setTargetTabId(res.tabId);
        } else if (res && !res.ok) {
          if (res.tabId) setTargetTabId(res.tabId);

          // In F12 DevTools, Firefox cannot display permissions.request doorhangers inside the
          // DevTools iframe, so fall back seamlessly to devtools.inspectedWindow.eval for full DOM auditing.
          if (res.needsPermission && mode === 'devtools') {
            try {
              const devtoolsReport = await auditViaDevtoolsEval(effectiveProfile);
              if (!isStale()) setReport(devtoolsReport);
              return;
            } catch (dtErr) {
              if (isStale()) return;
              setError(dtErr instanceof Error ? dtErr.message : String(dtErr));
              return;
            }
          }

          if (res.needsPermission && res.origin) {
            setPendingPermissionOrigin(res.origin);
          } else {
            setRestricted(Boolean(res.restricted));
            setError(res.error);
          }
        } else {
          setError('Unexpected response from background worker.');
        }
      } catch (err) {
        if (isStale()) return;
        if (mode === 'devtools') {
          try {
            const devtoolsReport = await auditViaDevtoolsEval(effectiveProfile);
            if (!isStale()) setReport(devtoolsReport);
            return;
          } catch {
            // fall through to show original error
            if (isStale()) return;
          }
        }
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [mode, profileOverride, sendBg, targetTabId],
  );

  useEffect(() => {
    loadSettings().then((loaded) => {
      setSettings(loaded);
      applyThemeAndScale(loaded);
    });
    if (!initialRequestOrigin) {
      runAudit(initialTabId);
    }
  }, []);

  // Latest values for the browser listeners below, which stay subscribed across renders
  const runAuditRef = useRef(runAudit);
  runAuditRef.current = runAudit;
  const targetTabIdRef = useRef(targetTabId);
  targetTabIdRef.current = targetTabId;

  // Drops the current report and any audit in flight: they describe a page no longer shown
  const discardReport = () => {
    auditSeq.current++;
    auditedUrl.current = null;
    setReport(null);
    setError(null);
    setRestricted(false);
    setProfileOverride('auto');
    setLoading(true);
  };

  // Auto-refresh on tab switch (Side Panel / Sidebar), only within the panel's own window
  useEffect(() => {
    if (mode !== 'sidepanel' && mode !== 'sidebar') return;
    const ownWindowId: Promise<number | undefined> = Promise.resolve(
      extApi.windows?.getCurrent(),
    ).then(
      (win) => win?.id,
      () => undefined,
    );
    const onActivated = async (info: { tabId: number; windowId: number }) => {
      const windowId = await ownWindowId;
      if (windowId !== undefined && info.windowId !== windowId) return;
      discardReport();
      targetTabIdRef.current = info.tabId;
      setTargetTabId(info.tabId);
      runAuditRef.current(info.tabId, 'auto');
    };
    extApi.tabs?.onActivated?.addListener(onActivated);
    return () => extApi.tabs?.onActivated?.removeListener(onActivated);
  }, [mode]);

  // Auto-refresh when the audited tab navigates (DevTools has its own onNavigated listener)
  useEffect(() => {
    if (mode === 'devtools') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdated = (tabId: number, change: { url?: string; status?: string }) => {
      if (tabId !== targetTabIdRef.current) return;
      const isNewPage =
        change.url !== undefined &&
        (auditedUrl.current === null || stripHash(change.url) !== stripHash(auditedUrl.current));
      if (isNewPage) discardReport();
      if (!isNewPage && change.status !== 'complete') return;
      // Single-page apps may report only a URL change, so do not wait for "complete" alone
      clearTimeout(timer);
      timer = setTimeout(() => runAuditRef.current(tabId), 350);
    };
    extApi.tabs?.onUpdated?.addListener(onUpdated);
    return () => {
      clearTimeout(timer);
      extApi.tabs?.onUpdated?.removeListener(onUpdated);
    };
  }, [mode]);

  // Auto-refresh on inspected page navigation or newly granted host permissions (DevTools F12)
  useEffect(() => {
    if (mode !== 'devtools') return;
    const onNav = () => {
      setTimeout(() => runAudit(), 350);
    };
    const onPermAdded = () => {
      runAudit();
    };
    try {
      extApi.devtools?.network?.onNavigated?.addListener(onNav);
      extApi.permissions?.onAdded?.addListener(onPermAdded);
      return () => {
        extApi.devtools?.network?.onNavigated?.removeListener(onNav);
        extApi.permissions?.onAdded?.removeListener(onPermAdded);
      };
    } catch {
      return undefined;
    }
  }, [mode, runAudit]);

  const handleUpdateSettings = async (patch: Partial<StaticGeoSettings>) => {
    const next = await saveSettings(patch);
    setSettings(next);
    applyThemeAndScale(next);

    if (patch.placement) {
      await sendBg({ type: 'SYNC_PLACEMENT', placement: patch.placement });
    }
    if (patch.drawerHeightPct !== undefined && mode === 'bottom') {
      await sendBg({
        type: 'RESIZE_DOCK_DRAWER',
        tabId: targetTabId,
        dock: 'bottom',
        sizePct: patch.drawerHeightPct,
      });
    }
    if (patch.drawerWidthPct !== undefined && mode === 'right') {
      await sendBg({
        type: 'RESIZE_DOCK_DRAWER',
        tabId: targetTabId,
        dock: 'right',
        sizePct: patch.drawerWidthPct,
      });
    }
  };

  // Firefox cannot show permissions.request() doorhangers from inside DevTools (F12) or in-page
  // iframes. In those contexts, open a dedicated extension tab where the prompt works natively.
  const canRequestPermissionsInline =
    mode !== 'devtools' && mode !== 'right' && mode !== 'bottom';

  // MUST call extApi.permissions.request synchronously before any await (Firefox user-gesture rule)
  const handleGrantOrigins = (origins: string[], fallbackOrigin?: string) => {
    if (!canRequestPermissionsInline) {
      sendBg({
        type: 'OPEN_FULL_TAB',
        tabId: targetTabId,
        requestOrigin: fallbackOrigin || report?.meta.origin || pendingPermissionOrigin || undefined,
      });
      return;
    }

    const dockToOpen = pendingDockAction;
    extApi.permissions
      .request({ origins })
      .then(async (granted) => {
        if (!granted) return;
        setPendingPermissionOrigin(null);
        setPendingDockAction(null);
        if (dockToOpen) {
          const sizePct =
            dockToOpen === 'right' ? settings.drawerWidthPct : settings.drawerHeightPct;
          await sendBg({
            type: 'OPEN_DOCK_DRAWER',
            tabId: targetTabId,
            dock: dockToOpen,
            sizePct,
          });
        }
        await runAudit(targetTabId);
      })
      .catch(() => {
        // Fallback: open a normal extension tab where browser permission doorhanger can anchor
        sendBg({
          type: 'OPEN_FULL_TAB',
          tabId: targetTabId,
          requestOrigin: fallbackOrigin || report?.meta.origin || pendingPermissionOrigin || undefined,
        });
      });
  };

  const handleRequestOriginPermission = () => {
    if (!report?.meta.origin) return;
    handleGrantOrigins([`${report.meta.origin}/*`], report.meta.origin);
  };

  const handleHighlight = async (selector: string) => {
    if (mode === 'devtools') {
      try {
        const ok = await highlightViaDevtoolsEval(selector);
        if (ok) return;
      } catch {
        // fall back to background messaging
      }
    }
    await sendBg({ type: 'HIGHLIGHT_ELEMENT', tabId: targetTabId, selector });
  };

  const handleSwitchDock = async (dock: DrawerDock) => {
    await handleUpdateSettings({ placement: dock });
    const sizePct = dock === 'right' ? settings.drawerWidthPct : settings.drawerHeightPct;
    const res = await sendBg({
      type: 'OPEN_DOCK_DRAWER',
      tabId: targetTabId,
      dock,
      sizePct,
    });
    if (res && !res.ok && res.needsPermission && res.origin) {
      setPendingDockAction(dock);
      setPendingPermissionOrigin(res.origin);
      if (res.tabId) setTargetTabId(res.tabId);
    }
  };

  const handleToggleDrawerExpand = async () => {
    if (mode !== 'right' && mode !== 'bottom') return;
    const nextExpanded = !drawerExpanded;
    setDrawerExpanded(nextExpanded);
    const defaultSize = mode === 'right' ? settings.drawerWidthPct : settings.drawerHeightPct;
    await sendBg({
      type: 'RESIZE_DOCK_DRAWER',
      tabId: targetTabId,
      dock: mode,
      sizePct: nextExpanded ? 84 : defaultSize,
    });
  };

  const handleCloseDrawer = async () => {
    await sendBg({ type: 'CLOSE_DOCK_DRAWER', tabId: targetTabId });
  };

  const handleChangeProfile = (next: PageProfileSelection) => {
    setProfileOverride(next);
    runAudit(targetTabId, next);
  };

  const handleOpenFullTab = async () => {
    await sendBg({ type: 'OPEN_FULL_TAB', tabId: targetTabId });
  };

  const navTabs: Array<{ id: ActiveTab; label: string; badge?: string | number }> = [
    { id: 'dashboard', label: messages.tabs.dashboard, badge: report?.scores.global },
    { id: 'access', label: messages.tabs.access, badge: report?.scores.categories.access.score },
    {
      id: 'structure',
      label: messages.tabs.structure,
      badge: report?.scores.categories.structure.score,
    },
    {
      id: 'entities',
      label: messages.tabs.entities,
      badge: report?.scores.categories.entities.score,
    },
    { id: 'qa', label: messages.tabs.qa, badge: report?.scores.categories.qa.score },
    { id: 'agent', label: messages.tabs.agent, badge: report?.scores.categories.agent.score },
    { id: 'export', label: messages.tabs.export },
  ];

  return (
    <div class="sg-shell">
      <Header
        messages={messages}
        mode={mode}
        loading={loading}
        drawerExpanded={drawerExpanded}
        onReAudit={() => runAudit(targetTabId)}
        onSwitchDock={handleSwitchDock}
        onOpenFullTab={handleOpenFullTab}
        onToggleDrawerExpand={handleToggleDrawerExpand}
        onCloseDrawer={handleCloseDrawer}
        onOpenSettings={() => setShowSettings(true)}
      />

      {report && !pendingPermissionOrigin && (
        <nav class="sg-tabs" role="tablist">
          {navTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              class={`sg-tab ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && <span class="sg-tab-badge">{tab.badge}</span>}
            </button>
          ))}
        </nav>
      )}

      <main class="sg-content">
        {pendingPermissionOrigin ? (
          <div class="sg-center-state">
            <strong>{messages.states.permissionTitle}</strong>
            <span class="sg-code">{pendingPermissionOrigin}</span>
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>
              {messages.states.permissionDesc}
            </p>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '8px',
                justifyContent: 'center',
                marginTop: '6px',
              }}
            >
              <button
                class="sg-btn sg-btn-primary"
                type="button"
                onClick={() =>
                  handleGrantOrigins([`${pendingPermissionOrigin}/*`], pendingPermissionOrigin)
                }
              >
                {messages.states.allowOriginBtn}
              </button>
              <button
                class="sg-btn"
                type="button"
                onClick={() =>
                  handleGrantOrigins(['https://*/*', 'http://*/*'], pendingPermissionOrigin)
                }
              >
                {messages.states.allowAllSitesBtn}
              </button>
            </div>
          </div>
        ) : restricted ? (
          <div class="sg-center-state">
            <strong>{messages.states.errorTitle}</strong>
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>
              {messages.states.restrictedPage}
            </p>
            <button class="sg-btn sg-btn-primary" type="button" onClick={() => runAudit()}>
              {messages.states.retry}
            </button>
          </div>
        ) : error ? (
          <div class="sg-center-state">
            <strong>{messages.states.errorTitle}</strong>
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>{error}</p>
            <button class="sg-btn sg-btn-primary" type="button" onClick={() => runAudit()}>
              {messages.states.retry}
            </button>
          </div>
        ) : !report ? (
          <div class="sg-center-state">
            <strong>{loading ? messages.auditing : messages.states.emptyTitle}</strong>
            <p style={{ color: 'var(--sg-text-muted)', margin: 0 }}>{messages.states.emptyDesc}</p>
          </div>
        ) : activeTab === 'dashboard' ? (
          <DashboardTab
            report={report}
            messages={messages}
            profileOverride={profileOverride}
            onChangeProfile={handleChangeProfile}
            onSelectCategory={(cat) => setActiveTab(cat)}
            onRequestOriginPermission={handleRequestOriginPermission}
            onHighlight={handleHighlight}
          />
        ) : activeTab === 'export' ? (
          <ExportTab report={report} messages={messages} />
        ) : (
          <ModuleTab
            category={activeTab}
            report={report}
            messages={messages}
            onHighlight={handleHighlight}
          />
        )}
      </main>

      {showSettings && (
        <SettingsModal
          settings={settings}
          messages={messages}
          onUpdate={handleUpdateSettings}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}
