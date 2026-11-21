/**
 * ProfileUnavailableState — the ONE rendering for blocked, deleted and unknown
 * profiles (E1 / E11, D-SOC-11 "silent by design").
 *
 * ── WHY THIS IS A COMPONENT WITH NO REASON PARAMETER ───────────────────────
 * A block is a NEUTRAL 404: the server answers a blocked pair with the exact
 * same body an absent target gets, byte-for-byte. The UI therefore cannot tell
 * the three cases apart, and — more importantly — MUST NOT try. If this
 * component accepted a `reason` prop, some caller would eventually pass
 * "blocked" and leak the block through a string, icon, colour or layout.
 *
 * Making the reason UNREPRESENTABLE is the enforcement. There is:
 *   • no prop describing why the profile is unavailable,
 *   • one fixed copy string pair,
 *   • one fixed icon, one muted colour, one layout,
 *   • no colour from `status.error` / `status.warning` (a semantic colour would
 *     distinguish this state from an ordinary missing page).
 *
 * The three call sites — direct navigation to a blocked user, a deleted
 * account's profile, and a phantom id — all render this exact component, so
 * their output is identical by construction. `09.3-11-SUMMARY.md` records the
 * rendered-output comparison that proves it.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ThemedEmptyState } from '../themed/ThemedEmptyState';

interface ProfileUnavailableStateProps {
  /** Optional back affordance action rendered beneath the copy. */
  action?: React.ReactNode;
  testID?: string;
}

export const ProfileUnavailableState: React.FC<ProfileUnavailableStateProps> = ({
  action,
  testID = 'profile-unavailable',
}) => {
  const { t } = useTranslation('social');

  return (
    <View style={styles.wrap} testID={testID}>
      <ThemedEmptyState
        // Fixed icon — `account-off-outline`, never a block or error glyph.
        icon="account-off-outline"
        // Fixed copy — one heading, one body, for all three cases.
        title={t('profileUnavailableTitle')}
        subtitle={t('profileUnavailableBody')}
        {...(action ? { action } : {})}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 48,
  },
});

export default ProfileUnavailableState;
