/**
 * Avatar chrome — the mode pill + call-mode HUD (avatar feature 3-3 steps 4-5).
 *
 * Pins the contract's host-side UI rules that no shared table can assert:
 *
 *   - the pill is HIDDEN (rendered as nothing) under `avatarsOff` and on a
 *     floating-chat surface, and DISABLED-but-visible with zero appearances;
 *   - selecting a mode writes the per-entity preference (never a parallel
 *     truth), and a disabled pill never writes;
 *   - every ⚑ capability control renders disabled with the availability reason
 *     in its accessibility label (camera = Phase 10, realtime chat = later);
 *   - the HUD's mic FAB reports presses to the screen (which owns the existing
 *     recorder) and the transcript affordance toggles.
 */

import React from 'react';
import { render, fireEvent } from '@testing-library/react-native';

jest.mock('../../../utils/logger', () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}));

// Light stubs so the assertions stay on behaviour, not theme/gradient trees.
jest.mock('../../themed/ThemedText', () => {
  const React = require('react');
  const { Text: RNText } = require('react-native');
  return { ThemedText: ({ children, ...props }: any) => React.createElement(RNText, props, children) };
});
jest.mock('../../themed/ThemedFab', () => {
  const React = require('react');
  const { Text: RNText } = require('react-native');
  return {
    ThemedFab: ({ testID, onPress, disabled, icon }: any) =>
      React.createElement(RNText, { testID, onPress, disabled, accessibilityState: { disabled } }, icon),
  };
});
jest.mock('../../../contexts/ThemeContext', () => ({
  useAppTheme: () => ({
    theme: {
      colors: {
        accent: { primary: '#7c3aed' },
        background: { base: '#000', surface: '#111', elevated: '#222' },
        border: { default: '#333' },
        text: { primary: '#fff', muted: '#888' },
      },
    },
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && options.phase ? `${key}:${options.phase}` : key,
  }),
}));

import { ModePill } from '../ModePill';
import { CallModeHUD, capabilityTooltip } from '../CallModeHUD';
import { avatarStageActions, resetAvatarStageStore } from '../../../store/avatarStageStore';

const appearance = (id: string) => ({
  id,
  character_profile_id: 'prof-1',
  library_item_id: 'avli-1',
  label: 'Default',
  gating_text: '',
  visibility: 'public',
  expression_keys_json: 'null',
  stance_keys_json: 'null',
  is_active: 1,
  sort_order: 0,
  created_at: '2026-11-22T10:00:00Z',
  updated_at: '2026-11-22T10:00:00Z',
  deleted_at: null,
});

const withAppearances = (entityId: string, count: number) => {
  avatarStageActions.setEntityAvatarState(entityId, {
    entity_id: entityId,
    current_expression: null,
    active_appearance: count > 0 ? appearance('avap-1') : null,
    available_appearances: Array.from({ length: count }, (_, i) => appearance(`avap-${i}`)),
    expression_set_ref: { set: 'character', registry: true, presences: [] },
  });
};

beforeEach(() => {
  resetAvatarStageStore();
});

describe('ModePill', () => {
  it('hidden under avatarsOff (nothing rendered at all)', async () => {
    withAppearances('ent-1', 2);
    avatarStageActions.setAvatarsOff(true);
    const view = await render(<ModePill entityId="ent-1" mode="chat-only" />);
    expect(view.queryByTestId('avatar-mode-pill')).toBeNull();
  });

  it('hidden on a floating-chat surface', async () => {
    withAppearances('ent-1', 2);
    const view = await render(
      <ModePill entityId="ent-1" mode="chat-only" surface="floating-chat" />,
    );
    expect(view.queryByTestId('avatar-mode-pill')).toBeNull();
  });

  it('visible but disabled with zero appearances, and selecting writes nothing', async () => {
    withAppearances('ent-1', 0);
    const onAdd = jest.fn();
    const view = await render(
      <ModePill entityId="ent-1" mode="chat-only" onAddAppearance={onAdd} />,
    );
    const segment = view.getByTestId('avatar-mode-pill-fullscreen');
    expect(segment.props.accessibilityState).toMatchObject({ disabled: true });

    fireEvent.press(segment);
    expect(avatarStageActions.getState().modeByEntity['ent-1']).toBeUndefined();
    fireEvent.press(view.getByTestId('avatar-mode-pill-add-appearance'));
    expect(onAdd).toHaveBeenCalled();
  });

  it('writes the per-entity preference when enabled', async () => {
    withAppearances('ent-1', 1);
    const view = await render(<ModePill entityId="ent-1" mode="chat-only" />);
    expect(
      view.getByTestId('avatar-mode-pill-fullscreen').props.accessibilityState,
    ).toMatchObject({ disabled: false });

    fireEvent.press(view.getByTestId('avatar-mode-pill-fullscreen'));
    expect(avatarStageActions.getState().modeByEntity['ent-1']).toBe('fullscreen');
  });
});

describe('CallModeHUD', () => {
  const baseProps = {
    characterName: 'Claire',
    onExit: jest.fn(),
    onToggleTranscript: jest.fn(),
    transcriptOpen: false,
    micActive: false,
    onToggleMic: jest.fn(),
  };

  it('renders every reserved flag DISABLED with its availability reason', async () => {
    const onToggleMic = jest.fn();
    const view = await render(
      <CallModeHUD {...baseProps} onToggleMic={onToggleMic} micDisabled />,
    );
    expect(view.queryByTestId('avatar-call-hud-flag-camera')).toBeTruthy();
    expect(view.queryByTestId('avatar-call-hud-flag-realtime-chat-in-fullscreen')).toBeTruthy();

    const camera = view.getByTestId('avatar-call-hud-flag-camera');
    expect(camera.props.accessibilityState).toMatchObject({ disabled: true });
    expect(String(camera.props.accessibilityLabel)).toContain('capability.camera');
    expect(String(camera.props.accessibilityLabel)).toContain(':10');
    const realtime = view.getByTestId('avatar-call-hud-flag-realtime-chat-in-fullscreen');
    expect(String(realtime.props.accessibilityLabel)).toContain('comingLater');

    // Mic disabled while the session is not usable: the control is inert.
    const mic = view.getByTestId('avatar-call-hud-mic');
    expect(mic.props.disabled).toBe(true);
    fireEvent.press(mic);
    expect(onToggleMic).not.toHaveBeenCalled();
  });

  it('reports mic / exit / transcript presses to the screen', async () => {
    const view = await render(<CallModeHUD {...baseProps} />);
    fireEvent.press(view.getByTestId('avatar-call-hud-mic'));
    expect(baseProps.onToggleMic).toHaveBeenCalled();

    fireEvent.press(view.getByTestId('avatar-call-hud-exit'));
    expect(baseProps.onExit).toHaveBeenCalled();

    fireEvent.press(view.getByTestId('avatar-call-hud-transcript-toggle'));
    expect(baseProps.onToggleTranscript).toHaveBeenCalled();
  });

  it('capabilityTooltip names the control and its origin phase', () => {
    const t = (key: string, options?: Record<string, unknown>) =>
      options?.phase ? `${key}:${options.phase}` : key;
    expect(
      capabilityTooltip(
        { id: 'camera', label: 'Camera', summary: '', phase: '10', modes: [], status: 'reserved' },
        t,
      ),
    ).toBe('capability.camera — capability.comingInPhase:10');
  });
});
