import type { AuditReport, NetworkSnapshot, PageProfileSelection } from '../core/types';
import type { DrawerDock, PanelPlacement } from './storage';

export type BackgroundRequest =
  | { type: 'AUDIT_TAB'; tabId?: number; pageProfileOverride?: PageProfileSelection }
  | { type: 'HIGHLIGHT_ELEMENT'; tabId?: number; selector: string }
  | { type: 'OPEN_DOCK_DRAWER'; tabId?: number; dock: DrawerDock; sizePct?: number }
  | { type: 'CLOSE_DOCK_DRAWER'; tabId?: number }
  | { type: 'RESIZE_DOCK_DRAWER'; tabId?: number; dock: DrawerDock; sizePct: number }
  | { type: 'OPEN_FULL_TAB'; tabId?: number; requestOrigin?: string }
  | { type: 'OPEN_SIDE_PANEL'; tabId?: number }
  | { type: 'SYNC_PLACEMENT'; placement: PanelPlacement }
  | { type: 'GET_ACTIVE_TAB' };

export type BackgroundResponse =
  | { ok: true; report: AuditReport; tabId: number }
  | { ok: true; tabId?: number; url?: string }
  | {
      ok: false;
      error: string;
      restricted?: boolean;
      needsPermission?: boolean;
      origin?: string;
      tabId?: number;
      url?: string;
    };

export type ContentRequest =
  | {
      type: 'RUN_CONTENT_AUDIT';
      url: string;
      network: NetworkSnapshot;
      pageProfileOverride?: PageProfileSelection;
      targetBrowser: 'chrome' | 'firefox';
      version: string;
    }
  | { type: 'HIGHLIGHT_SELECTOR'; selector: string }
  | { type: 'TOGGLE_DOCK_DRAWER'; tabId: number; dock: DrawerDock; sizePct: number }
  | { type: 'OPEN_DOCK_DRAWER'; tabId: number; dock: DrawerDock; sizePct: number }
  | { type: 'CLOSE_DOCK_DRAWER' }
  | { type: 'RESIZE_DOCK_DRAWER'; dock: DrawerDock; sizePct: number };
