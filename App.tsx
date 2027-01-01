/**
 * Harmony AI App
 * Open Source Android AI Chat Application
 *
 * @format
 */

import React, { useEffect, useRef } from 'react';
import { StatusBar, View, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { PaperProvider } from 'react-native-paper';
import { NavigationContainerRef } from '@react-navigation/native';
import { AppNavigator, RootStackParamList } from './src/navigation/AppNavigator';
import { ThemeProvider, usePaperTheme, useAppTheme } from './src/contexts/ThemeContext';
import { DatabaseProvider, useDatabase } from './src/contexts/DatabaseContext';
import { AuthProvider, useAuth } from './src/contexts/AuthContext';
import { BiometricLockProvider, useBiometricLock } from './src/contexts/BiometricLockContext';
import { SyncConnectionProvider } from './src/contexts/SyncConnectionContext';
import { EntitySessionProvider } from './src/contexts/EntitySessionContext';
import { EmojiProvider } from './src/contexts/EmojiContext';
import { I18nProvider } from './src/contexts/I18nContext';
import { AppAlertProvider } from './src/contexts/AppAlertContext';
import { AppToastProvider } from './src/contexts/AppToastContext';
import { DatabaseLoadingScreen } from './src/components/database/DatabaseLoadingScreen';
import { EngineBootGate } from './src/components/boot/EngineBootGate';
import { LockScreen } from './src/components/lock/LockScreen';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { DynamicBackground } from './src/components/background/DynamicBackground';
import { UpdatePrompt } from './src/components/updates/UpdatePrompt';
import { loadHapticPreference } from './src/utils/haptics';
import { hydrateAvatarStageStore } from './src/store/avatarStageStore';
import { probeRestoreOfferOnce } from './src/services/backup/restoreOnboarding';
import { onBubbleOpen } from './src/services/ChatBubbleService';
import ChatPreferencesService from './src/services/ChatPreferencesService';
import CategoryPreferencesService from './src/services/CategoryPreferencesService';
import { startLocalVadModelService } from './src/services/vad/localVadModelService';
import { initializePlaybackTracking } from './src/services/playbackTrackingStore';
import {
  getEngineConnection,
  onEngineConnectionChange,
} from './src/services/engine/EngineService';
import type { BubbleConversation } from './src/services/ChatBubbleService';

/**
 * Inner app shell — has access to BiometricLockContext for lock screen overlay.
 */
function AppShell() {
  const paperTheme = usePaperTheme();
  const { theme, loading: themeLoading } = useAppTheme();
  const { isReady, isLoading } = useDatabase();
  const { isLocked } = useBiometricLock();
  const { signInVersion } = useAuth();

  const navigationRef = useRef<NavigationContainerRef<RootStackParamList> | null>(null);
  // Skip the first render (signInVersion starts at 0) — only react to a real
  // explicit sign-in. Returns early so the app-start bootstrap (persisted
  // token) never triggers a redirect to the profile.
  const prevSignInVersionRef = useRef(signInVersion);

  useEffect(() => {
    if (prevSignInVersionRef.current === signInVersion) return;
    prevSignInVersionRef.current = signInVersion;
    if (signInVersion <= 0) return;

    // 5-3: fresh-install restore gate. After an explicit sign-in, probe for a
    // restorable backup; if one is found, surface the skippable restore offer
    // instead of jumping straight to the profile. Bounded so a slow probe never
    // blocks the post-sign-in navigation (the "start fresh" path is unchanged).
    let cancelled = false;
    (async () => {
      const offer = await Promise.race([
        probeRestoreOfferOnce(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]).catch(() => null);
      if (cancelled) return;
      setTimeout(() => {
        if (offer) {
          navigationRef.current?.navigate('RestoreOffer', { offer });
        } else {
          // Fresh sign-in → send the user straight to their profile page.
          navigationRef.current?.navigate('MainTabs', { screen: 'MyProfile' });
        }
      }, 100);
    })();

    return () => {
      cancelled = true;
    };
  }, [signInVersion]);

  useEffect(() => {
    // Apply the persisted "Haptic feedback" Settings toggle once at startup
    // so the very first button press respects the user's preference.
    loadHapticPreference();
    // Avatar view-mode preferences (avatar 3-3): the per-entity mode + the
    // global "avatars off" flag live in AsyncStorage and are read once here, so
    // the first rendered chat already resolves its mode correctly.
    void hydrateAvatarStageStore();
    // One-time sweep of dead legacy `chat_entity_pref_*` AsyncStorage keys
    // (Q14) — best-effort, fire-and-forget. Chosen here (app bootstrap) rather
    // than the chat-list seam so it runs exactly once per launch regardless of
    // which screen first touches the preference service.
    ChatPreferencesService.sweepLegacyEntityPrefs().catch(() => {});
    // Local Silero speech model status: ask once at startup and refresh on each
    // engine connection. Features (the speech test panel's live test today,
    // call mode's open microphone later) read the cached status.
    startLocalVadModelService();
    // Pin the local playback-tracking baseline at launch so only replies
    // arriving from this version on are eligible for the unheard signal.
    void initializePlaybackTracking();
  }, []);

  // One-time fold of the pre-sync category list (AsyncStorage names +
  // tag-derived membership) into the synced `character_categories` tables
  // (engine step 5, "path b"). It WRITES engine rows, so it waits for the
  // embedded engine to be reachable instead of racing the cold-start boot —
  // otherwise every upgrade launch would fail before the engine is up. Guarded
  // by its own flag and idempotent: a partial failure retries next launch.
  useEffect(() => {
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      CategoryPreferencesService.migrateLegacyCategories().catch(() => {});
    };
    if (getEngineConnection() !== null) {
      run();
      return;
    }
    return onEngineConnectionChange(connection => {
      if (connection !== null) run();
    });
  }, []);

  // Floating chat bubble → when the user taps the bubble, bring the app to
  // the foreground and navigate straight into that conversation.
  useEffect(() => {
    const handleBubbleOpen = (conversation: BubbleConversation | null) => {
      if (!conversation) return;
      setTimeout(() => {
        if (navigationRef.current?.isReady()) {
          navigationRef.current.navigate('ChatDetail', {
            interactionId: conversation.interactionId,
            participantKey: conversation.participantKey,
            participantIds:
              conversation.participantIds ?? [
                conversation.ownEntityId ?? '',
                conversation.entityId,
              ],
            // ChatDetail's `entityId` param is the OWN (impersonated) entity.
            entityId: conversation.ownEntityId ?? conversation.entityId,
            entityName: conversation.entityName,
          });
        }
      }, 150);
    };
    return onBubbleOpen(handleBubbleOpen);
  }, []);

  if (isLoading || !isReady || themeLoading) {
    return <DatabaseLoadingScreen />;
  }

  return (
    <PaperProvider theme={paperTheme}>
      <StatusBar
        barStyle="light-content"
        backgroundColor={theme?.colors.background.base || '#000000'}
        translucent
      />
      <View style={styles.backgroundLayer}>
        <DynamicBackground />
      </View>
      <View style={styles.foregroundLayer}>
        {/* Owner ruling 2026-10-18: hold the branded splash until the embedded
            engine reports ready. This gate wraps the whole navigation tree
            (including AuthGate at the navigator root), so the boot splash is the
            first thing visible; providers above (DatabaseContext engine
            lifecycle, update check, backup headless task) are unaffected. */}
        <EngineBootGate>
          <AppNavigator navigationRef={navigationRef} />
        </EngineBootGate>
        {/* Headless app-update dialog driver (plan 7-10 §4; engine ships with the app). */}
        <UpdatePrompt />
        {isLocked && <LockScreen />}
      </View>
    </PaperProvider>
  );
}

/**
 * Root App component
 */
function App() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider>
          <I18nProvider>
            <DatabaseProvider>
              <AuthProvider>
                <AppAlertProvider>
                  <AppToastProvider>
                    <SyncConnectionProvider>
                      <EntitySessionProvider>
                        <EmojiProvider>
                          <BiometricLockProvider>
                            <AppShell />
                          </BiometricLockProvider>
                        </EmojiProvider>
                      </EntitySessionProvider>
                    </SyncConnectionProvider>
                  </AppToastProvider>
                </AppAlertProvider>
              </AuthProvider>
            </DatabaseProvider>
          </I18nProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  backgroundLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 0,
  },
  foregroundLayer: {
    flex: 1,
    zIndex: 1,
  },
});

export default App;
