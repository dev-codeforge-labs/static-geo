import fs from 'node:fs';
import path from 'node:path';

const LOCALE_MESSAGES = {
  en: {
    extName: { message: 'StaticGEO — Local GEO, AEO & Agent Readiness Auditor' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        '100% local, zero-AI static auditor for GEO, AEO, structured data, extractability, and autonomous agent readiness.',
    },
    actionTitle: { message: 'Open StaticGEO Auditor' },
  },
  es: {
    extName: { message: 'StaticGEO — Auditor Estático Local de GEO, AEO y Agentes' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        'Auditor estático 100 % local y sin IA para GEO, AEO, datos estructurados, extractabilidad y preparación para agentes.',
    },
    actionTitle: { message: 'Abrir auditor StaticGEO' },
  },
  fr: {
    extName: { message: 'StaticGEO — Auditeur Statique Local GEO, AEO et Agents IA' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        'Auditeur statique 100 % local sans IA pour le GEO, l’AEO, les données structurées, l’extractibilité et la préparation aux agents.',
    },
    actionTitle: { message: 'Ouvrir l’auditeur StaticGEO' },
  },
  de: {
    extName: { message: 'StaticGEO — Lokaler Statischer GEO-, AEO- & Agent-Auditor' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        '100 % lokaler statischer Auditor ohne KI für GEO, AEO, strukturierte Daten, Extrahierbarkeit und Agent-Readiness.',
    },
    actionTitle: { message: 'StaticGEO-Auditor öffnen' },
  },
  it: {
    extName: { message: 'StaticGEO — Auditor Statico Locale GEO, AEO e Agenti IA' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        'Auditor statico 100% locale senza IA per GEO, AEO, dati strutturati, estraibilità e preparazione per agenti autonomi.',
    },
    actionTitle: { message: 'Apri auditor StaticGEO' },
  },
  pt: {
    extName: { message: 'StaticGEO — Auditor Estático Local de GEO, AEO e Agentes' },
    extShortName: { message: 'StaticGEO' },
    extDescription: {
      message:
        'Auditor estático 100% local e sem IA para GEO, AEO, dados estruturados, extratibilidade e prontidão para agentes.',
    },
    actionTitle: { message: 'Abrir auditor StaticGEO' },
  },
};

export function writeLocales(outDir) {
  for (const [locale, messages] of Object.entries(LOCALE_MESSAGES)) {
    const dir = path.join(outDir, '_locales', locale);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'messages.json'), JSON.stringify(messages, null, 2) + '\n', 'utf8');
  }
}

export function generateManifest(target, version, outDir) {
  const icons = {
    '16': 'icons/icon-16.png',
    '32': 'icons/icon-32.png',
    '48': 'icons/icon-48.png',
    '128': 'icons/icon-128.png',
  };

  const base = {
    manifest_version: 3,
    name: '__MSG_extName__',
    short_name: '__MSG_extShortName__',
    version,
    description: '__MSG_extDescription__',
    default_locale: 'en',
    icons,
    action: {
      default_title: '__MSG_actionTitle__',
      default_icon: icons,
    },
    devtools_page: 'devtools.html',
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    web_accessible_resources: [
      {
        resources: ['panel.html', 'assets/*', 'icons/*'],
        matches: ['https://*/*', 'http://*/*'],
      },
    ],
  };

  let manifest;
  if (target === 'chrome') {
    manifest = {
      ...base,
      minimum_chrome_version: '116',
      permissions: ['activeTab', 'scripting', 'storage', 'tabs', 'sidePanel'],
      background: {
        service_worker: 'background.js',
      },
      side_panel: {
        default_path: 'panel.html?mode=sidepanel',
      },
    };
  } else if (target === 'firefox') {
    manifest = {
      ...base,
      permissions: ['activeTab', 'scripting', 'storage', 'tabs'],
      background: {
        scripts: ['background.js'],
      },
      sidebar_action: {
        default_title: '__MSG_extShortName__',
        default_panel: 'panel.html?mode=sidebar',
        default_icon: icons,
      },
      browser_specific_settings: {
        gecko: {
          id: 'staticgeo@staticgeo.dev',
          strict_min_version: '140.0',
          data_collection_permissions: {
            required: ['none'],
          },
        },
      },
    };
  } else {
    throw new Error(`Unsupported target: ${target}`);
  }

  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  writeLocales(outDir);
}
