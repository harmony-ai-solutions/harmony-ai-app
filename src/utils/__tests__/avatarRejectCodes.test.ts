/**
 * Avatar reject-code surfacing (avatar feature 5-2; desktop 4-2 parity).
 *
 * The engine's thirteen typed codes are the contract. These tests pin three
 * things the phone UI depends on:
 *
 *   1. every code has a 1:1 human string in the app's `avatar.json` (no silent
 *      fallback);
 *   2. a 422 `AvatarClientError` is normalized with its per-file results intact
 *      (the shared client maps `fields.results` to camelCase entries);
 *   3. a multi-file failure aggregates every distinct code, not just the first.
 */

import { readFileSync } from 'fs';
import path from 'path';

import { AvatarClientError } from '@soulbitsai/avatar-profile-client';

import {
  AVATAR_HTTP_ERROR_CODES,
  AVATAR_REJECT_REASON_CODES,
  avatarErrorMessage,
  failureReasonCodes,
  hasUsableFiles,
  httpErrorKey,
  isRejectReasonCode,
  normalizeImportFailure,
  rejectReasonKey,
} from '../avatarRejectCodes';

const locale = JSON.parse(
  readFileSync(
    path.join(__dirname, '..', '..', 'i18n', 'locales', 'en', 'avatar.json'),
    'utf8',
  ),
) as {
  reject: { codes: Record<string, string>; http: Record<string, string> };
};

jest.mock('../../utils/logger', () => ({
  createLogger: () => ({
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
}));

describe('avatar reject-code vocabulary', () => {
  it('has exactly the thirteen engine codes, in the client order', () => {
    expect([...AVATAR_REJECT_REASON_CODES]).toEqual([
      'audio_track',
      'interlaced',
      'bit_depth',
      'too_long',
      'too_many_frames',
      'oversize_dimensions',
      'oversize_bytes',
      'not_faststart',
      'animated_still',
      'sole_webm_source',
      'watermark_detected',
      'invalid_container',
      'licence_missing',
    ]);
  });

  it('maps every typed code to an i18n key AND a human string', () => {
    for (const code of AVATAR_REJECT_REASON_CODES) {
      expect(rejectReasonKey(code)).toBe(`reject.codes.${code}`);
      const message = locale.reject.codes[code];
      expect(typeof message).toBe('string');
      expect(message.trim().length).toBeGreaterThan(10);
    }
    // 1:1 — no orphan strings the UI can never render.
    expect(Object.keys(locale.reject.codes).sort()).toEqual(
      [...AVATAR_REJECT_REASON_CODES].sort(),
    );
  });

  it('gives HTTP-class fallbacks their own strings and rejects unknown codes', () => {
    expect(httpErrorKey('network_error')).toBe('reject.http.network_error');
    expect(locale.reject.http.network_error.length).toBeGreaterThan(0);
    for (const code of AVATAR_HTTP_ERROR_CODES) {
      expect(locale.reject.http[code]).toBeTruthy();
    }
    expect(isRejectReasonCode('network_error')).toBe(false);
    expect(rejectReasonKey('made_up_code')).toBeNull();
    expect(httpErrorKey('made_up_code')).toBeNull();
  });
});

describe('normalizeImportFailure', () => {
  it('keeps the typed code and every per-file outcome', () => {
    const error = new AvatarClientError({
      code: 'too_long',
      reason: 'clip is 12s (max 10s)',
      status: 422,
      fields: {
        results: [
          {
            filename: 'a.mp4',
            usable: false,
            reasons: ['too_long'],
            warnings: [],
          },
          {
            filename: 'b.webm',
            usable: false,
            reasons: ['sole_webm_source'],
            warnings: ['derived'],
          },
          { filename: 'c.png', usable: true, reasons: [], warnings: [] },
        ],
      },
      body: {},
    });

    const failure = normalizeImportFailure(error);
    expect(failure.code).toBe('too_long');
    expect(failure.typed).toBe(true);
    expect(failure.reason).toBe('clip is 12s (max 10s)');
    expect(failure.status).toBe(422);
    expect(failure.fileKept).toBe(true);
    expect(failure.results).toHaveLength(3);
    expect(failure.results[1].reasons).toEqual(['sole_webm_source']);
    expect(failure.results[1].warnings).toEqual(['derived']);
    expect(hasUsableFiles(failure)).toBe(true);
  });

  it('aggregates distinct codes across files', () => {
    const failure = normalizeImportFailure(
      new AvatarClientError({
        code: 'too_long',
        status: 422,
        fields: {
          results: [
            { filename: 'a.mp4', usable: false, reasons: ['too_long'] },
            {
              filename: 'b.mp4',
              usable: false,
              reasons: ['too_long', 'audio_track'],
            },
            {
              filename: 'c.riv',
              usable: false,
              reasons: ['watermark_detected'],
            },
          ],
        },
        body: {},
      }),
    );
    expect(failureReasonCodes(failure)).toEqual([
      'too_long',
      'audio_track',
      'watermark_detected',
    ]);
  });

  it('keeps a non-typed failure honest about the file', () => {
    const failure = normalizeImportFailure(
      new AvatarClientError({
        code: 'server_error',
        reason: 'boom',
        status: 500,
        body: {},
      }),
    );
    expect(failure.typed).toBe(false);
    expect(failure.code).toBe('server_error');
    expect(failure.fileKept).toBe(false);
    expect(failure.results).toEqual([]);
    expect(failureReasonCodes(failure)).toEqual([]);
  });

  it('turns a plain transport error into network_error without throwing', () => {
    const failure = normalizeImportFailure(new Error('connection refused'));
    expect(failure.code).toBe('network_error');
    expect(failure.reason).toBe('connection refused');
    expect(failure.typed).toBe(false);
    expect(failure.fileKept).toBe(false);
  });
});

describe('avatarErrorMessage', () => {
  it('prefers the engine reason, then the code', () => {
    expect(
      avatarErrorMessage(
        new AvatarClientError({ code: 'too_long', reason: 'clip 12s' }),
      ),
    ).toBe('clip 12s');
    expect(
      avatarErrorMessage(new AvatarClientError({ code: 'too_long' })),
    ).toBe('too_long');
    expect(avatarErrorMessage(new Error('net down'))).toBe('net down');
  });
});
