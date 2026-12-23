import type { DrawerDock } from '../../extension/storage';
import type { UiMessages } from '../../i18n/types';

interface HeaderProps {
  messages: UiMessages;
  mode: string;
  loading: boolean;
  drawerExpanded: boolean;
  onReAudit: () => void;
  onSwitchDock: (dock: DrawerDock) => void;
  onOpenFullTab: () => void;
  onToggleDrawerExpand: () => void;
  onCloseDrawer: () => void;
  onOpenSettings: () => void;
}

export function Header({
  messages,
  mode,
  loading,
  drawerExpanded,
  onReAudit,
  onSwitchDock,
  onOpenFullTab,
  onToggleDrawerExpand,
  onCloseDrawer,
  onOpenSettings,
}: HeaderProps) {
  const isDockedDrawer = mode === 'right' || mode === 'bottom';

  return (
    <header class="sg-header">
      <div class="sg-brand">
        <img class="sg-logo" src="./icons/icon-48.png" alt="StaticGEO" />
        <div style={{ minWidth: 0 }}>
          <div class="sg-brand-title">StaticGEO</div>
          <div class="sg-brand-sub">{messages.appTagline}</div>
        </div>
      </div>

      <div class="sg-actions">
        <button
          class="sg-btn sg-btn-primary"
          onClick={onReAudit}
          disabled={loading}
          type="button"
        >
          {loading ? messages.auditing : messages.reAudit}
        </button>

        {isDockedDrawer ? (
          <>
            <button
              class="sg-btn sg-btn-sm"
              onClick={() => onSwitchDock(mode === 'right' ? 'bottom' : 'right')}
              title={mode === 'right' ? messages.dockBottom : messages.dockRight}
              type="button"
            >
              {mode === 'right' ? `⬓ ${messages.dockBottom}` : `◨ ${messages.dockRight}`}
            </button>
            <button
              class="sg-btn sg-btn-sm"
              onClick={onToggleDrawerExpand}
              title={drawerExpanded ? messages.collapseDrawer : messages.expandDrawer}
              type="button"
            >
              {drawerExpanded ? '▾' : '▴'}{' '}
              {drawerExpanded ? messages.collapseDrawer : messages.expandDrawer}
            </button>
            <button
              class="sg-btn sg-btn-sm"
              onClick={onOpenFullTab}
              title={messages.openFullTab}
              type="button"
            >
              ⤢ {messages.openFullTab}
            </button>
            <button
              class="sg-btn sg-btn-sm"
              onClick={onCloseDrawer}
              title={messages.closeDrawer}
              type="button"
            >
              ✕
            </button>
          </>
        ) : (
          <>
            {mode !== 'devtools' && (
              <>
                <button
                  class="sg-btn sg-btn-sm"
                  onClick={() => onSwitchDock('right')}
                  title={messages.dockRight}
                  type="button"
                >
                  ◨ {messages.dockRight}
                </button>
                <button
                  class="sg-btn sg-btn-sm"
                  onClick={() => onSwitchDock('bottom')}
                  title={messages.dockBottom}
                  type="button"
                >
                  ⬓ {messages.dockBottom}
                </button>
              </>
            )}
            {mode !== 'tab' && (
              <button
                class="sg-btn sg-btn-sm"
                onClick={onOpenFullTab}
                title={messages.openFullTab}
                type="button"
              >
                ⤢ {messages.openFullTab}
              </button>
            )}
          </>
        )}

        <button
          class="sg-btn sg-btn-icon"
          onClick={onOpenSettings}
          title={messages.settings}
          aria-label={messages.settings}
          type="button"
        >
          ⚙
        </button>
      </div>
    </header>
  );
}
