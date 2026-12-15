/**
 * TagFilterPanel — one collapsible Filter panel for the Characters screen.
 *
 * Replaces the old always-open TagChips block that rendered EVERY library tag
 * as a chip (unbounded height on large libraries). Behaviour:
 *   - collapsed by default; expanded/collapsed state persisted in AsyncStorage;
 *   - opens itself whenever a tag filter is active;
 *   - collapsed summary: "Filter" / "Filter · N tags";
 *   - expanded body: tag input + selected chips + the TOP 12 tags by usage
 *     (ties alphabetical) with a "Show all (N)" action;
 *   - "Show all (N)" opens a bottom sheet with a case-insensitive search field
 *     and a virtualised FlatList (usage counts per tag). Tapping a row adds the
 *     tag; an unknown typed tag can still be added.
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  useWindowDimensions,
  View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import LinearGradient from 'react-native-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useTranslation } from 'react-i18next';
import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';
import { TagChips } from '../character-card/TagChips';
import { hexToRgba } from '../../utils/colorUtils';
import { hapticLightPress } from '../../utils/haptics';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';

export const TAG_FILTER_PANEL_STORAGE_KEY =
  '@soulbits_character_tag_filter_expanded';

/** Top N suggestion tags by usage count (ties alphabetical, case-insensitive). */
export function rankTagSuggestions(
  allTags: string[],
  tagCounts: Record<string, number>,
  limit = 12,
): string[] {
  // Dedupe case-insensitively, keeping the first spelling from the library.
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const raw of allTags ?? []) {
    const tag = (raw ?? '').trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(tag);
  }
  const counts: Record<string, number> = {};
  for (const [key, value] of Object.entries(tagCounts ?? {})) {
    counts[key.toLowerCase()] = value;
  }
  return unique
    .sort((a, b) => {
      const diff = (counts[b.toLowerCase()] ?? 0) - (counts[a.toLowerCase()] ?? 0);
      if (diff !== 0) return diff;
      return a.localeCompare(b, undefined, { sensitivity: 'base' });
    })
    .slice(0, Math.max(0, limit));
}

export interface TagFilterPanelProps {
  tags: string[];
  onChange: (next: string[]) => void;
  allTags: string[];
  /** usage count keyed by tag (any case). Missing → 0. */
  tagCounts: Record<string, number>;
  testID?: string;
}

const SUGGESTION_LIMIT = 12;

export const TagFilterPanel: React.FC<TagFilterPanelProps> = ({
  tags,
  onChange,
  allTags,
  tagCounts,
  testID = 'tag-filter-row',
}) => {
  const { theme } = useAppTheme();
  const { t } = useTranslation('characters');
  const { bottom: safeBottom } = useSafeAreaInsets();
  // Android edge-to-edge: the Modal window does not resize for the IME, so the
  // bottom sheet must lift itself above the keyboard or the search field and
  // filtered rows disappear behind it.
  const keyboardHeight = useKeyboardHeight();
  const { height: windowHeight } = useWindowDimensions();
  const sheetMaxHeight = Math.max(
    240,
    Math.min(windowHeight * 0.75, windowHeight - keyboardHeight - 80),
  );
  const [expanded, setExpanded] = useState(false);
  const [sheetVisible, setSheetVisible] = useState(false);
  const [query, setQuery] = useState('');

  // Restore the persisted panel state once on mount (collapsed by default).
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(TAG_FILTER_PANEL_STORAGE_KEY)
      .then(value => {
        if (!active) return;
        if (value === 'true') setExpanded(true);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // An active tag filter opens the panel itself.
  const hasActiveTags = tags.length > 0;
  useEffect(() => {
    if (hasActiveTags) setExpanded(true);
  }, [hasActiveTags]);

  const persistExpanded = useCallback((next: boolean) => {
    AsyncStorage.setItem(TAG_FILTER_PANEL_STORAGE_KEY, String(next)).catch(() => {});
  }, []);

  const handleToggle = useCallback(() => {
    hapticLightPress();
    setExpanded(prev => {
      const next = !prev;
      persistExpanded(next);
      return next;
    });
  }, [persistExpanded]);

  const addTag = useCallback(
    (raw: string) => {
      const tag = (raw ?? '').trim();
      if (!tag) return;
      if (tags.some(existing => existing.toLowerCase() === tag.toLowerCase())) {
        return;
      }
      onChange([...tags, tag]);
    },
    [tags, onChange],
  );

  const suggestions = useMemo(
    () => rankTagSuggestions(allTags, tagCounts, SUGGESTION_LIMIT),
    [allTags, tagCounts],
  );

  const normalizedCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [key, value] of Object.entries(tagCounts ?? {})) {
      map[key.toLowerCase()] = value;
    }
    return map;
  }, [tagCounts]);

  // All tags, alphabetical, for the "Show all" sheet.
  const sheetAllTags = useMemo(() => {
    const seen = new Set<string>();
    const unique: string[] = [];
    for (const raw of allTags ?? []) {
      const tag = (raw ?? '').trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(tag);
    }
    return unique.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [allTags]);

  const filteredSheetTags = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sheetAllTags;
    return sheetAllTags.filter(tag => tag.toLowerCase().includes(q));
  }, [sheetAllTags, query]);

  const trimmedQuery = query.trim();
  const exactQueryMatch = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return null;
    return (
      sheetAllTags.find(tag => tag.toLowerCase() === q) ??
      allTags.find(tag => tag.trim().toLowerCase() === q) ??
      null
    );
  }, [trimmedQuery, sheetAllTags, allTags]);

  const handleSheetQuerySubmit = useCallback(() => {
    const raw = query.trim();
    if (!raw) return;
    addTag(exactQueryMatch ?? raw);
    setQuery('');
  }, [query, exactQueryMatch, addTag]);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const accentSecondary = theme.colors.accent.secondary ?? accent;
  const summary =
    tags.length > 0
      ? `${t('filterPanelTitle')} · ${t('filterPanelActiveCount', { count: tags.length })}`
      : t('filterPanelTitle');

  return (
    <View
      style={[
        styles.panel,
        {
          backgroundColor: hexToRgba(theme.colors.background.base, 0.72),
          borderColor: hexToRgba(accent, 0.25),
        },
      ]}
      testID={testID}
    >
      <TouchableOpacity
        onPress={handleToggle}
        activeOpacity={0.75}
        style={styles.header}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={summary}
        testID="tag-filter-toggle"
      >
        <Icon name="filter-variant" size={16} color={accent} />
        <ThemedText size={13} weight="medium" style={styles.headerText} numberOfLines={1}>
          {summary}
        </ThemedText>
        <Icon
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={18}
          color={theme.colors.text.muted}
        />
      </TouchableOpacity>

      {expanded ? (
        <View style={styles.body}>
          <TagChips
            tags={tags}
            onChange={onChange}
            suggestions={suggestions}
            suggestionsLimit={SUGGESTION_LIMIT}
            testID="filter-tag-chips"
          />
          {sheetAllTags.length > 0 ? (
            <TouchableOpacity
              onPress={() => {
                hapticLightPress();
                setQuery('');
                setSheetVisible(true);
              }}
              activeOpacity={0.7}
              style={[
                styles.showAllButton,
                {
                  borderColor: hexToRgba(accent, 0.35),
                  backgroundColor: hexToRgba(accent, 0.08),
                },
              ]}
              accessibilityRole="button"
              accessibilityLabel={t('tagShowAll', { count: sheetAllTags.length })}
              testID="tag-filter-show-all"
            >
              <Icon name="tag-multiple-outline" size={15} color={accent} />
              <ThemedText size={13} variant="accent" weight="medium">
                {t('tagShowAll', { count: sheetAllTags.length })}
              </ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {/* All-tags bottom sheet: search + virtualised list with usage counts. */}
      <Modal
        visible={sheetVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSheetVisible(false)}
      >
        <View style={styles.overlay}>
          {/* Sibling backdrop (not a wrapping touchable): tapping inside the
              sheet — especially the search field — must never dismiss it. */}
          <TouchableWithoutFeedback onPress={() => setSheetVisible(false)}>
            <View style={StyleSheet.absoluteFill} />
          </TouchableWithoutFeedback>
          <View
            style={[
              styles.sheet,
              {
                paddingBottom: safeBottom,
                marginBottom: keyboardHeight,
                maxHeight: sheetMaxHeight,
              },
            ]}
            testID="tag-filter-sheet"
          >
                <LinearGradient
                  colors={[
                    theme.colors.background.elevated,
                    theme.colors.background.surface,
                  ]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0, y: 1 }}
                  style={[StyleSheet.absoluteFill, styles.sheetRadius]}
                />
                <LinearGradient
                  colors={[accent + '10', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0.6 }}
                  style={[StyleSheet.absoluteFill, styles.sheetRadius]}
                  pointerEvents="none"
                />
                <LinearGradient
                  colors={[accent + 'CC', accentSecondary + '66', 'transparent']}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 0 }}
                  style={styles.topStripe}
                />

                <View style={styles.sheetHeader}>
                  <ThemedText size={18} weight="bold" style={styles.sheetTitle}>
                    {t('tagSheetTitle')}
                  </ThemedText>
                  <TouchableOpacity
                    onPress={() => setSheetVisible(false)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityRole="button"
                    accessibilityLabel={t('common:close')}
                    testID="tag-sheet-close"
                  >
                    <Icon name="close" size={22} color={theme.colors.text.muted} />
                  </TouchableOpacity>
                </View>

                <View
                  style={[
                    styles.searchBox,
                    {
                      backgroundColor: theme.colors.background.base,
                      borderColor: hexToRgba(accent, 0.3),
                    },
                  ]}
                >
                  <Icon name="magnify" size={18} color={theme.colors.text.muted} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    onSubmitEditing={handleSheetQuerySubmit}
                    returnKeyType="done"
                    placeholder={t('tagSheetSearch')}
                    placeholderTextColor={theme.colors.text.muted}
                    style={[styles.searchInput, { color: theme.colors.text.primary }]}
                    testID="tag-sheet-search"
                  />
                  {query.length > 0 ? (
                    <TouchableOpacity
                      onPress={() => setQuery('')}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                      accessibilityRole="button"
                      accessibilityLabel={t('clearFilters')}
                    >
                      <Icon
                        name="close-circle"
                        size={18}
                        color={theme.colors.text.muted}
                      />
                    </TouchableOpacity>
                  ) : null}
                </View>

                {trimmedQuery.length > 0 && !exactQueryMatch ? (
                  <TouchableOpacity
                    onPress={() => {
                      addTag(trimmedQuery);
                      setQuery('');
                    }}
                    activeOpacity={0.7}
                    style={[
                      styles.customAddRow,
                      { borderColor: hexToRgba(accent, 0.4), backgroundColor: hexToRgba(accent, 0.1) },
                    ]}
                    testID="tag-sheet-add-custom"
                    accessibilityRole="button"
                  >
                    <Icon name="plus-circle-outline" size={18} color={accent} />
                    <ThemedText size={14} variant="accent" weight="medium">
                      {t('tagSheetAddCustom', { tag: trimmedQuery })}
                    </ThemedText>
                  </TouchableOpacity>
                ) : null}

                <FlatList
                  data={filteredSheetTags}
                  keyExtractor={item => item}
                  style={styles.list}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={12}
                  maxToRenderPerBatch={12}
                  windowSize={5}
                  ListEmptyComponent={
                    <ThemedText variant="muted" size={13} style={styles.emptyText}>
                      {t('tagSheetEmpty')}
                    </ThemedText>
                  }
                  renderItem={({ item }) => {
                    const selected = tags.some(
                      existing => existing.toLowerCase() === item.toLowerCase(),
                    );
                    const count = normalizedCounts[item.toLowerCase()] ?? 0;
                    return (
                      <TouchableOpacity
                        onPress={() => {
                          hapticLightPress();
                          addTag(item);
                        }}
                        activeOpacity={0.65}
                        testID={`tag-sheet-row-${item}`}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        style={[
                          styles.row,
                          selected && { backgroundColor: accent + '18' },
                        ]}
                      >
                        <ThemedText
                          size={15}
                          weight={selected ? 'bold' : 'medium'}
                          variant={selected ? 'accent' : 'primary'}
                          numberOfLines={1}
                          style={styles.rowText}
                        >
                          {item}
                        </ThemedText>
                        <ThemedText variant="muted" size={12}>
                          {count}
                        </ThemedText>
                        <Icon
                          name={selected ? 'check-circle' : 'plus-circle-outline'}
                          size={20}
                          color={selected ? accent : theme.colors.text.muted}
                        />
                      </TouchableOpacity>
                    );
                  }}
                />
          </View>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  panel: {
    marginHorizontal: 20,
    marginBottom: 6,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headerText: {
    flex: 1,
  },
  body: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 10,
  },
  showAllButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.35)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    overflow: 'hidden',
    maxHeight: '75%',
    backgroundColor: '#151d30',
  },
  sheetRadius: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  topStripe: {
    height: 2,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 10,
  },
  sheetTitle: {
    letterSpacing: 0.3,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 8,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  customAddRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 20,
    marginBottom: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  list: {
    maxHeight: 420,
  },
  emptyText: {
    textAlign: 'center',
    paddingVertical: 20,
    paddingHorizontal: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  rowText: {
    flex: 1,
  },
});
