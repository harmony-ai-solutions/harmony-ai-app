/**
 * AvatarThumb — one authenticated avatar preview (avatar feature 5-2).
 *
 * The engine's asset bytes sit behind the loopback token, and RN's Fabric image
 * loader drops `source.headers`, so a plain `{uri}` + header source 401s and
 * paints blank with no JS error (owner device, Android 15, 2026-10-21). Every
 * preview therefore goes through the app's own byte fetch and renders a
 * `data:` URL (`loadAvatarAssetDataUrl` caches it, dedupes in-flight requests
 * and remembers a 404 briefly).
 *
 * The component is deliberately dumb: placeholder icon until the bytes land,
 * then the image. A missing/failed preview is one silent tile, never an alert.
 */

import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import { useAppTheme } from '../../contexts/ThemeContext';
import {
  avatarThumbPath,
  loadAvatarAssetDataUrl,
} from '../../services/avatar/avatarClient';
import { createLogger } from '../../utils/logger';

const log = createLogger('[AvatarThumb]');

export interface AvatarThumbProps {
  /** The asset row id the library DTO carries (`thumbAssetId`/`posterAssetId`). */
  assetId?: string | null;
  /** Square edge in dp (default 72). */
  size?: number;
  /** Rounded corner radius (default = size / 6). */
  radius?: number;
  /** Icon name for the empty/failed placeholder (default `robot-outline`). */
  placeholderIcon?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export const AvatarThumb: React.FC<AvatarThumbProps> = ({
  assetId,
  size = 72,
  radius,
  placeholderIcon = 'robot-outline',
  style,
  testID,
}) => {
  const { theme } = useAppTheme();
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const path = avatarThumbPath(assetId ?? null);

  useEffect(() => {
    if (!path) {
      setFailed(true);
      return undefined;
    }
    let cancelled = false;
    setFailed(false);
    loadAvatarAssetDataUrl(path)
      .then(dataUrl => {
        if (cancelled) return;
        if (!dataUrl) setFailed(true);
        setUri(dataUrl);
      })
      .catch(error => {
        if (cancelled) return;
        log.debug('avatar preview failed:', String(error));
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  const corner = radius ?? Math.round(size / 6);
  const accent = theme?.colors.accent.primary ?? '#b84fd0';
  const surface = theme?.colors.background.elevated ?? '#1e1e2e';

  return (
    <View
      testID={testID}
      style={[
        styles.box,
        {
          width: size,
          height: size,
          borderRadius: corner,
          backgroundColor: surface,
        },
        style,
      ]}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={[styles.image, { borderRadius: corner }]}
          resizeMode="cover"
          testID={testID ? `${testID}-image` : undefined}
        />
      ) : failed ? (
        <Icon
          name={placeholderIcon}
          size={Math.max(18, Math.round(size * 0.42))}
          color={theme?.colors.text.muted ?? '#aaaaaa'}
        />
      ) : (
        <ActivityIndicator size="small" color={accent} />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});

export default AvatarThumb;
