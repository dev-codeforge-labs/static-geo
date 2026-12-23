// Cross-browser WebExtension API accessor (Chrome MV3 & Firefox MV3)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const extApi: typeof chrome & { sidebarAction?: any } =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (globalThis as any).browser ?? (globalThis as any).chrome;

declare const __STATICGEO_TARGET__: 'chrome' | 'firefox';
declare const __STATICGEO_VERSION__: string;

export const TARGET_BROWSER: 'chrome' | 'firefox' =
  typeof __STATICGEO_TARGET__ !== 'undefined' ? __STATICGEO_TARGET__ : 'chrome';

export const EXT_VERSION: string =
  typeof __STATICGEO_VERSION__ !== 'undefined' ? __STATICGEO_VERSION__ : '1.0.0';

export function isInspectableUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url);
}
