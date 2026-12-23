import { extApi } from './browser-api';

const tabId = extApi.devtools?.inspectedWindow?.tabId;
const panelUrl =
  typeof tabId === 'number'
    ? `panel.html?mode=devtools&tabId=${encodeURIComponent(String(tabId))}`
    : 'panel.html?mode=devtools';

extApi.devtools?.panels?.create('StaticGEO', 'icons/icon-32.png', panelUrl);
