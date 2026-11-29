/**
 * MyLibraryScreen — everything the user has acquired (purchases + free + own).
 *
 * Data path: MarketplaceService.getLibrary() on focus (live network read).
 *
 * Honest states (E10):
 *   loading  → accent ActivityIndicator
 *   error    → honest message + Retry (never stale entries, never a silent empty)
 *   empty    → ThemedEmptyState with the extended libraryEmptyHint copy
 *   populated→ virtualized FlatList of LibraryItemRow across ALL SIX KINDS
 */
import React, { useCallback, useState } from 'react';
import { FlatList, View, StyleSheet, ActivityIndicator } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppTheme } from '../contexts/ThemeContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ThemedButton } from '../components/themed/ThemedButton';
import { LibraryItemRow } from '../components/market/LibraryItemRow';
import { TAB_BAR_CONTENT_PAD } from '../components/navigation/GlassTabBar';
import { getLibrary, type OwnedLibraryEntry } from '../services/marketplace/MarketplaceService';
import type { MarketplaceListingKind } from '../utils/marketTypes';

export const MyLibraryScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const { t } = useTranslation('market');
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();

  const [assets, setAssets] = useState<OwnedLibraryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      setAssets(await getLibrary());
    } catch {
      // A failed read must never leave the previous entries on screen — that
      // would be stale data pretending to be current.
      setAssets([]);
      setLoadError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const retry = useCallback(() => {
    setIsLoading(true);
    void load();
  }, [load]);

  if (!theme) return null;

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader title={t('myLibrary')} onBack={() => navigation.goBack()} />
      <FlatList
        style={styles.list}
        data={assets}
        keyExtractor={item => item.id}
        contentContainerStyle={[
          styles.listContent,
          { flexGrow: 1, paddingBottom: TAB_BAR_CONTENT_PAD + safeBottom },
        ]}
        ListEmptyComponent={
          isLoading ? (
            <View style={styles.centered}>
              <ActivityIndicator
                size="large"
                color={theme.colors.accent.primary}
                testID="library-loading"
              />
            </View>
          ) : loadError ? (
            <ThemedEmptyState
              icon="cloud-off-outline"
              title={t('libraryLoadFailed')}
              subtitle={t('libraryLoadFailedHint')}
              action={
                <ThemedButton
                  label={t('retryAction')}
                  variant="secondary"
                  icon="reload"
                  onPress={retry}
                />
              }
            />
          ) : (
            <ThemedEmptyState
              icon="bookmark-outline"
              title={t('libraryEmpty')}
              subtitle={t('libraryEmptyHint')}
            />
          )
        }
        renderItem={({ item }) => {
          // `listingRemoved` is the backend's money policy (ECO-17): true ONLY
          // for a moderation takedown. It is REQUIRED on the wire now, so this
          // reads a real value rather than an absent optional.
          //
          // Deliberately NOT `item.listingStatus === 'removed'`: a creator
          // self-delist also yields status `'removed'` but must show no label.
          // Deriving from the raw status would wrongly punish buyers who still
          // legitimately own the content (D-ECO-10 / D-MKT-04 grandfathering).
          const removed = item.listingRemoved === true;
          /**
           * The delivered kind as the ROUTE understands it. `ContentAsset.kind`
           * is optional on the seam; it is absent for an entry whose listing
           * kind could not be resolved. That absence is carried into the route
           * too, so ContentAssetScreen keeps its honest unknown-kind dead end
           * instead of receiving a guessed family.
           */
          const routeKind = item.asset.kind as MarketplaceListingKind | undefined;
          return (
            <LibraryItemRow
              title={item.title}
              kind={routeKind}
              acquiredKind={item.kind}
              acquiredLabel={new Date(item.acquiredAt).toLocaleDateString()}
              removedFromMarket={removed}
              t={t}
              onPress={() =>
                // Carry the delivered kind AND the listing title into the
                // route: the presigned asset endpoint returns only
                // {url, expiresAt}, so the screen cannot recover either one
                // from its own data path.
                navigation.navigate('ContentAsset', {
                  entryId: item.asset.id,
                  kind: routeKind,
                  title: item.title,
                  ...(removed ? { removedFromMarket: true } : {}),
                })
              }
            />
          );
        }}
      />
    </ThemedView>
  );
};

export default MyLibraryScreen;

const styles = StyleSheet.create({
  container: { flex: 1 },
  list: { flex: 1 },
  listContent: { padding: 20 },
  centered: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 80,
  },
});
