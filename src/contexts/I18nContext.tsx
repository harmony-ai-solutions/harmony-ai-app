/**
 * I18n Context
 *
 * Provides i18next translation infrastructure to the entire app.
 * Follows the same pattern as ThemeContext, DatabaseContext, etc.
 */

import React, { createContext, useContext, useEffect, useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n, { InitOptions } from 'i18next';
import { initReactI18next } from 'react-i18next';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLogger } from '../utils/logger';

const log = createLogger('[I18nContext]');

// ── Locale resources ────────────────────────────────────────────────────────

import common from '../i18n/locales/en/common.json';
import landing from '../i18n/locales/en/landing.json';
import chatList from '../i18n/locales/en/chatList.json';
import chatDetail from '../i18n/locales/en/chatDetail.json';
import characters from '../i18n/locales/en/characters.json';
import createAI from '../i18n/locales/en/createAI.json';
import settings from '../i18n/locales/en/settings.json';
import profile from '../i18n/locales/en/profile.json';
import modals from '../i18n/locales/en/modals.json';
import database from '../i18n/locales/en/database.json';
import config from '../i18n/locales/en/config.json';
import development from '../i18n/locales/en/development.json';
import auth from '../i18n/locales/en/auth.json';
import themeSettings from '../i18n/locales/en/themeSettings.json';
import syncSettings from '../i18n/locales/en/syncSettings.json';
import desktopSync from '../i18n/locales/en/desktopSync.json';
import discover from '../i18n/locales/en/discover.json';
import moduleConfig from '../i18n/locales/en/moduleConfig.json';
import syncConnection from '../i18n/locales/en/syncConnection.json';
import scenario from '../i18n/locales/en/scenario.json';
import market from '../i18n/locales/en/market.json';
import persona from '../i18n/locales/en/persona.json';
import voiceInput from '../i18n/locales/en/voiceInput.json';
import backup from '../i18n/locales/en/backup.json';
import lifecycle from '../i18n/locales/en/lifecycle.json';
import updates from '../i18n/locales/en/updates.json';
import engineLogs from '../i18n/locales/en/engineLogs.json';
import appLogs from '../i18n/locales/en/appLogs.json';
import engineStatus from '../i18n/locales/en/engineStatus.json';
import boot from '../i18n/locales/en/boot.json';
import providers from '../i18n/locales/en/providers.json';
import social from '../i18n/locales/en/social.json';
import notifications from '../i18n/locales/en/notifications.json';

// ── Storage key ─────────────────────────────────────────────────────────────

const STORAGE_KEY_LANGUAGE = '@soulbits_language';

// ── Available languages ─────────────────────────────────────────────────────

export const SUPPORTED_LANGUAGES = {
  en: 'English',
} as const;

export type SupportedLanguage = keyof typeof SUPPORTED_LANGUAGES;

// ── Context type ────────────────────────────────────────────────────────────

interface I18nContextType {
  currentLanguage: SupportedLanguage;
  isInitialized: boolean;
  setLanguage: (lang: SupportedLanguage) => Promise<void>;
}

const I18nContext = createContext<I18nContextType>({
  currentLanguage: 'en',
  isInitialized: false,
  setLanguage: async () => {},
});

// ── Resources object ────────────────────────────────────────────────────────

const resources = {
  en: {
    common,
    landing,
    chatList,
    chatDetail,
    characters,
    createAI,
    settings,
    profile,
    modals,
    database,
    config,
    development,
    auth,
    themeSettings,
    syncSettings,
    desktopSync,
    discover,
    moduleConfig,
    syncConnection,
    scenario,
    market,
    persona,
    voiceInput,
    backup,
    lifecycle,
    updates,
    engineLogs,
    appLogs,
    engineStatus,
    boot,
    providers,
    social,
    notifications,
  },
};

// ── i18n configuration ──────────────────────────────────────────────────────

const i18nConfig: InitOptions = {
  resources,
  lng: 'en',
  fallbackLng: 'en',
  defaultNS: 'common',
  ns: [
    'common',
    'landing',
    'chatList',
    'chatDetail',
    'characters',
    'createAI',
    'settings',
    'profile',
    'modals',
    'database',
    'config',
    'development',
    'auth',
    'themeSettings',
    'syncSettings',
    'desktopSync',
    'discover',
    'moduleConfig',
    'syncConnection',
    'scenario',
    'market',
    'persona',
    'voiceInput',
    'backup',
    'lifecycle',
    'updates',
    'engineLogs',
    'appLogs',
    'engineStatus',
    'boot',
    'providers',
  ],
  interpolation: {
    escapeValue: false, // React already escapes
  },
  compatibilityJSON: 'v4',
};

// ── Initialize i18next ──────────────────────────────────────────────────────

let i18nInitialized = false;

/**
 * Synchronous initialization with bundled resources.
 * Resources are statically imported (no network fetch), so init() resolves
 * immediately. We call this at module load so useTranslation() in child
 * components never sees an uninitialized i18n instance.
 */
function initializeI18nSync(): void {
  if (i18nInitialized) return;

  try {
    i18n.use(initReactI18next).init(i18nConfig);
    i18nInitialized = true;
    log.info('i18n initialized synchronously with language:', i18n.language);
  } catch (err) {
    log.error('Failed to initialize i18n synchronously:', err);
    // Fallback: try with explicit en
    try {
      i18n.use(initReactI18next).init({ ...i18nConfig, lng: 'en' });
      i18nInitialized = true;
    } catch (err2) {
      log.error('i18n fallback init also failed:', err2);
    }
  }
}

// Initialize immediately at module load
initializeI18nSync();

/**
 * Async initialization that loads the stored language preference from
 * AsyncStorage and switches if needed. Called from the provider's useEffect.
 */
async function loadStoredLanguage(): Promise<void> {
  try {
    const storedLang = await AsyncStorage.getItem(STORAGE_KEY_LANGUAGE);
    if (storedLang && storedLang in SUPPORTED_LANGUAGES && storedLang !== i18n.language) {
      await i18n.changeLanguage(storedLang);
      log.info('Loaded stored language:', storedLang);
    }
  } catch (err) {
    log.error('Failed to load stored language:', err);
  }
}

// ── Provider ────────────────────────────────────────────────────────────────

interface I18nProviderProps {
  children: React.ReactNode;
}

export const I18nProvider: React.FC<I18nProviderProps> = ({ children }) => {
  const [isInitialized, setIsInitialized] = useState(false);
  const [currentLanguage, setCurrentLanguage] = useState<SupportedLanguage>('en');

  useEffect(() => {
    // i18n is already initialized synchronously at module load.
    // Just load the stored language preference and mark as ready.
    loadStoredLanguage().finally(() => {
      setCurrentLanguage(i18n.language as SupportedLanguage);
      setIsInitialized(true);
    });
  }, []);

  const setLanguage = async (lang: SupportedLanguage) => {
    try {
      await i18n.changeLanguage(lang);
      await AsyncStorage.setItem(STORAGE_KEY_LANGUAGE, lang);
      setCurrentLanguage(lang);
      log.info('Language changed to:', lang);
    } catch (err) {
      log.error('Failed to change language:', err);
      throw err;
    }
  };

  const value: I18nContextType = {
    currentLanguage,
    isInitialized,
    setLanguage,
  };

  return (
    <I18nContext.Provider value={value}>
      <I18nextProvider i18n={i18n}>
        {children}
      </I18nextProvider>
    </I18nContext.Provider>
  );
};

// ── Hook ────────────────────────────────────────────────────────────────────

export const useI18n = (): I18nContextType => {
  const context = useContext(I18nContext);
  if (!context) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return context;
};

export default i18n;
