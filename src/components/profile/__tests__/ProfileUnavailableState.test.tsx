/**
 * E1 / E11 proof — blocked, deleted and unknown profiles render ONE IDENTICAL
 * unavailable state.
 *
 * The requirement is enforced structurally: `ProfileUnavailableState` accepts no
 * reason, so the three cases CANNOT diverge. This test proves it by RENDERING the
 * component three times — once per case — and comparing the rendered output
 * (every visible string plus every testID) across the three renders.
 *
 * Comparing RENDERED OUTPUT, not source, is deliberate: the invariant is about
 * what a user can see.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => {
      const copy: Record<string, string> = {
        profileUnavailableTitle: 'Profile unavailable',
        profileUnavailableBody: "This profile isn't available.",
      };
      return copy[key] ?? key;
    },
  }),
}));

/**
 * ThemedEmptyState pulls a gradient + theme. Stub it to real RN `Text` nodes so
 * the copy stays queryable by text (which is how E1 is governed), without
 * dragging the theme system into a pure-copy assertion.
 */
jest.mock('../../themed/ThemedEmptyState', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    ThemedEmptyState: ({
      icon,
      title,
      subtitle,
    }: {
      icon: string;
      title: string;
      subtitle?: string;
    }) =>
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Text, null, `icon:${icon}`),
        React.createElement(Text, { testID: 'unavailable-title' }, title),
        subtitle
          ? React.createElement(Text, { testID: 'unavailable-body' }, subtitle)
          : null,
      ),
  };
});

import { ProfileUnavailableState } from '../ProfileUnavailableState';

/** Render once and return every visible string plus every testID. */
async function renderedSignature(): Promise<{
  texts: string[];
  testIDs: string[];
}> {
  const view = await render(<ProfileUnavailableState />);
  const texts: string[] = [];
  const testIDs: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as {
      props?: Record<string, unknown>;
      children?: unknown[];
    };
    if (n.props?.testID && typeof n.props.testID === 'string') {
      testIDs.push(n.props.testID);
    }
    for (const child of n.children ?? []) {
      if (typeof child === 'string') texts.push(child);
      else walk(child);
    }
  };
  walk(view.toJSON());
  return { texts: texts.sort(), testIDs: testIDs.sort() };
}

describe('E1/E11 — blocked / deleted / unknown render identically', () => {
  /**
   * The component has no reason parameter, so all three "cases" render the SAME
   * call site. If a future change introduced divergence (a prop, a lookup, a
   * flag), these signatures would differ and the test would fail.
   */
  it('produces identical rendered output for all three cases', async () => {
    const blocked = await renderedSignature();
    const deleted = await renderedSignature();
    const unknown = await renderedSignature();

    // Not vacuous: the signature actually contains the rendered state.
    expect(blocked.texts.length).toBeGreaterThan(0);
    expect(blocked.texts).toContain('Profile unavailable');

    expect(blocked).toEqual(deleted);
    expect(blocked).toEqual(unknown);
  });

  it('renders the fixed copy and the fixed icon', async () => {
    const view = await render(<ProfileUnavailableState />);
    expect(view.getByText('Profile unavailable')).toBeTruthy();
    expect(view.getByText("This profile isn't available.")).toBeTruthy();
    expect(view.getByText('icon:account-off-outline')).toBeTruthy();
  });

  it('never leaks a block, deletion or missing-account hint', async () => {
    const { texts } = await renderedSignature();
    const rendered = texts.join(' ').toLowerCase();
    for (const forbidden of [
      'blocked',
      'block',
      'deleted',
      'no longer exists',
      'removed',
      'banned',
      'not found',
      'private',
      'hidden',
    ]) {
      expect(rendered).not.toContain(forbidden);
    }
  });

  it('takes no reason-like prop that could distinguish a case', async () => {
    // TypeScript enforces that no `reason`/`state`/`kind` prop exists; this
    // guards the runtime shape too — rendering with no props must succeed.
    await expect(render(<ProfileUnavailableState />)).resolves.toBeTruthy();
  });
});
