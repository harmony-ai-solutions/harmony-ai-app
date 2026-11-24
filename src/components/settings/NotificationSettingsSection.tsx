/**
 * NotificationSettingsSection — the per-type social notification toggles
 * (phase 09.4, D-NTF-11, NOT-11).
 *
 * ## What these toggles actually do — stated honestly
 *
 * They control whether a type's notification is DISPLAYED by the OS on THIS
 * device. They are not a server preference and they do not sync:
 *
 *   - a silenced type still arrives; it is discarded on-device at render time;
 *   - the in-app feed and the bell badge stay COMPLETE for a silenced type;
 *   - a second device with its own settings still buzzes for it.
 *
 * The hint text below says exactly that. Implying cross-device sync (which does
 * not exist in v1) would be the one thing this section must not do — T-09.4-28.
 *
 * Ten toggles, one per taxonomy value including `update_available`.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, Switch, StyleSheet, TouchableOpacity } from 'react-native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useAppTheme } from '../../contexts/ThemeContext';
import { SectionHeader } from '../themed/SectionHeader';
import { hexToRgba } from '../../utils/colorUtils';
import { createLogger } from '../../utils/logger';
import {
  DEFAULT_SOCIAL_NOTIFICATION_TYPES,
  SOCIAL_NOTIFICATION_TYPES,
  getSocialNotificationTypes,
  setSocialNotificationTypeEnabled,
  setSocialNotificationTypes,
} from '../../services/notifications/NotificationSettings';
import type { SocialNotificationType } from '../../services/notifications/NotificationSettings';

const log = createLogger('[NotificationSettingsSection]');

const NS = 'notifications';

/** Per-type icon, mirroring the feed's icon language. */
function typeIcon(type: SocialNotificationType): string {
  switch (type) {
    case 'follow':
      return 'account-plus-outline';
    case 'profile_like':
    case 'image_like':
    case 'post_like':
      return 'heart-outline';
    case 'image_comment':
    case 'post_comment':
      return 'comment-outline';
    case 'listing_sold':
      return 'tag-outline';
    case 'listing_purchased':
      return 'cart-outline';
    case 'update_available':
      return 'update';
    case 'welcome':
      return 'hand-wave-outline';
    default:
      return 'bell-outline';
  }
}

export const NotificationSettingsSection: React.FC = () => {
  const { theme } = useAppTheme();
  const { t } = useTranslation(NS);

  const [types, setTypes] = useState<Record<SocialNotificationType, boolean>>({
    ...DEFAULT_SOCIAL_NOTIFICATION_TYPES,
  });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void getSocialNotificationTypes().then(value => {
      if (active) {
        setTypes(value);
        setLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const toggle = useCallback(
    async (type: SocialNotificationType, enabled: boolean) => {
      // Optimistic: the switch must respond instantly.
      setTypes(prev => ({ ...prev, [type]: enabled }));
      try {
        await setSocialNotificationTypeEnabled(type, enabled);
      } catch (e) {
        log.warn('Failed to persist per-type toggle; reverting:', e);
        setTypes(prev => ({ ...prev, [type]: !enabled }));
      }
    },
    [],
  );

  const enableAll = useCallback(async () => {
    const all = { ...DEFAULT_SOCIAL_NOTIFICATION_TYPES };
    setTypes(all);
    try {
      await setSocialNotificationTypes(all);
    } catch (e) {
      log.warn('Failed to persist "turn all on":', e);
    }
  }, []);

  if (!theme) return null;

  const accent = theme.colors.accent.primary;
  const disabledCount = SOCIAL_NOTIFICATION_TYPES.filter(type => !types[type]).length;

  return (
    <View style={styles.wrapper}>
      <SectionHeader title={t('settings.sectionTitle')} />

      {/* The honest v1 hint — the single most important string here. */}
      <Text style={[styles.hint, { color: theme.colors.text.secondary }]}>
        {t('settings.sectionHint')}
      </Text>

      <View style={styles.summaryRow}>
        <Text style={[styles.summary, { color: theme.colors.text.muted }]}>
          {disabledCount === 0
            ? t('settings.allEnabled')
            : t('settings.someDisabled', { count: disabledCount })}
        </Text>
        {disabledCount > 0 && (
          <TouchableOpacity onPress={() => void enableAll()} activeOpacity={0.7}>
            <Text style={[styles.resetLink, { color: accent }]}>
              {t('settings.resetToDefaults')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={styles.list}>
        {SOCIAL_NOTIFICATION_TYPES.map(type => {
          const enabled = types[type] !== false;
          return (
            <View
              key={type}
              style={[
                styles.row,
                {
                  borderColor: hexToRgba(theme.colors.border.default, 0.3),
                  backgroundColor: theme.colors.background.elevated,
                },
              ]}
            >
              <View
                style={[
                  styles.iconPill,
                  { backgroundColor: hexToRgba(accent, 0.12) },
                ]}
              >
                <Icon name={typeIcon(type)} size={16} color={accent} />
              </View>
              <View style={styles.rowBody}>
                <Text style={[styles.label, { color: theme.colors.text.primary }]}>
                  {t(`settings.typeNames.${type}`)}
                </Text>
                <Text style={[styles.desc, { color: theme.colors.text.secondary }]}>
                  {t(`settings.typeDescriptions.${type}`)}
                </Text>
              </View>
              <Switch
                value={enabled}
                onValueChange={value => void toggle(type, value)}
                disabled={!loaded}
                trackColor={{ false: hexToRgba(theme.colors.text.muted, 0.3), true: hexToRgba(accent, 0.5) }}
                thumbColor={enabled ? accent : theme.colors.text.muted}
                testID={`social-notification-toggle-${type}`}
              />
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: { paddingHorizontal: 16, marginBottom: 8 },
  hint: { fontSize: 12.5, lineHeight: 18, marginTop: 4, marginBottom: 12 },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  summary: { fontSize: 12 },
  resetLink: { fontSize: 12, fontWeight: '600' },
  list: { gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  iconPill: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  rowBody: { flex: 1, gap: 2 },
  label: { fontSize: 15, fontWeight: '600' },
  desc: { fontSize: 12, lineHeight: 16 },
});

export default NotificationSettingsSection;
