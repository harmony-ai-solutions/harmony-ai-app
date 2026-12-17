/**
 * RevealNote — the inline system line for an engine-composed reveal note
 * (avatar feature phases 8-3 / 8-6).
 *
 * The engine attaches `APPEARANCE_UPDATE.note` (`{key, text, params}`) only
 * when the character's reply did NOT mention the revealed outfit; when the
 * reply already mentioned it there is no note and the host renders no second
 * line. The note is localized by its key (`reveal.changed_outfit`) with the
 * engine's English `text` as fallback.
 *
 * Rendered like the day divider's system pill: a subtle centred line under the
 * reply, wrapping freely (no `numberOfLines`) so 200 % font scale never clips.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useAppTheme } from '../../contexts/ThemeContext';
import { ThemedText } from '../themed/ThemedText';

export interface RevealNoteData {
  key: string;
  text: string;
  params?: Record<string, string>;
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Strip one surrounding asterisk pair from an action-form engine line. */
function stripActionAsterisks(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('*') && trimmed.endsWith('*')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** Resolve the display line for one note (`''` means render nothing). */
export function revealNoteText(
  note: RevealNoteData | null | undefined,
  t: Translate,
): string {
  if (!note) return '';
  const params = note.params ?? {};
  const possessive =
    typeof params.possessive === 'string' ? params.possessive.trim() : '';
  if (note.key === 'reveal.changed_outfit' && possessive !== '') {
    const translated = t('reveal.changed_outfit', {
      name: params.name ?? '',
      design: params.design ?? '',
      possessive,
    });
    if (typeof translated === 'string' && translated !== '') {
      return stripActionAsterisks(translated);
    }
  }
  if (typeof note.text === 'string' && note.text.trim() !== '') {
    return stripActionAsterisks(
      note.text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) =>
        params[name] ?? '',
      ),
    );
  }
  // Older engine without `possessive` and without an engine text fallback:
  // render the localized line without the pronoun (collapse the empty slot).
  if (note.key === 'reveal.changed_outfit') {
    const translated = t('reveal.changed_outfit', {
      name: params.name ?? '',
      design: params.design ?? '',
      possessive: '',
    });
    if (typeof translated === 'string' && translated !== '') {
      return stripActionAsterisks(translated).replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

export interface RevealNoteProps {
  note: RevealNoteData | null | undefined;
  testID?: string;
}

export const RevealNote: React.FC<RevealNoteProps> = ({
  note,
  testID = 'chat-reveal-note',
}) => {
  const { t } = useTranslation('chatDetail');
  const { theme } = useAppTheme();
  const text = revealNoteText(note, t as unknown as Translate);
  if (text === '') return null;
  const lineColor = (theme?.colors.border.default ?? '#333333') + '44';

  return (
    <View style={styles.container} testID={testID}>
      <View style={[styles.line, { backgroundColor: lineColor }]} />
      <ThemedText
        size={11}
        variant="muted"
        style={styles.text}
        testID={`${testID}-text`}
      >
        {text}
      </ThemedText>
      <View style={[styles.line, { backgroundColor: lineColor }]} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 10,
    paddingHorizontal: 24,
  },
  line: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  text: {
    flexShrink: 1,
    textAlign: 'center',
    marginHorizontal: 10,
  },
});

export default RevealNote;
