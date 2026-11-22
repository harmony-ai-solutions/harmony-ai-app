/**
 * Jest setup file for mocking React Native modules
 */

/* eslint-env jest, node */
/* global globalThis */

// Signal the logger (src/utils/logger.ts) to use a synchronous transport under
// Jest — avoids post-teardown "Cannot log after tests are done" errors. Also
// read by src/services/connection/createWebSocket.ts to select the standard
// WebSocket ctor under Jest.
globalThis.__JEST__ = true;

// Mock react-native-fs
jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/mock/documents',
  CachesDirectoryPath: '/mock/caches',
  mkdir: jest.fn(() => Promise.resolve()),
  exists: jest.fn(() => Promise.resolve(false)),
  unlink: jest.fn(() => Promise.resolve()),
  readFile: jest.fn(() => Promise.resolve('')),
  writeFile: jest.fn(() => Promise.resolve()),
}));

// Mock react-native-keychain
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: {
    WHEN_UNLOCKED: 'WhenUnlocked',
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'WhenUnlockedThisDeviceOnly',
    AFTER_FIRST_UNLOCK: 'AccessibleAfterFirstUnlock',
    AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly',
  },
  // Full enum surface — BiometricLockService reads ACCESS_CONTROL at module load
  // to build its shared access-control constant, so the mock must provide it.
  ACCESS_CONTROL: {
    USER_PRESENCE: 'UserPresence',
    BIOMETRY_ANY: 'BiometryAny',
    BIOMETRY_CURRENT_SET: 'BiometryCurrentSet',
    BIOMETRY_CURRENT_SET_OR_DEVICE_PASSCODE: 'BiometryCurrentSetOrDevicePasscode',
    DEVICE_PASSCODE: 'DevicePasscode',
    APPLICATION_PASSWORD: 'ApplicationPassword',
  },
  AUTHENTICATION_TYPE: {
    DEVICE_PASSCODE_OR_BIOMETRICS: 'DevicePasscodeOrBiometrics',
  },
  getGenericPassword: jest.fn(() => Promise.resolve(false)),
  setGenericPassword: jest.fn(() => Promise.resolve()),
  resetGenericPassword: jest.fn(() => Promise.resolve()),
  getSupportedBiometryType: jest.fn(() => Promise.resolve(null)),
  hasGenericPassword: jest.fn(() => Promise.resolve(false)),
}));

// Mock react-native-biometrics (default export is a constructor; return a shared
// instance so tests drive the same jest.fn instances the service holds).
jest.mock('react-native-biometrics', () => {
  const shared = {
    allowDeviceCredentials: false,
    isSensorAvailable: jest.fn(() => Promise.resolve({ available: false })),
    simplePrompt: jest.fn(() => Promise.resolve({ success: false })),
    createKeys: jest.fn(() => Promise.resolve({ publicKey: 'pk' })),
    biometricKeysExist: jest.fn(() => Promise.resolve({ keysExist: false })),
    deleteKeys: jest.fn(() => Promise.resolve({ keysDeleted: true })),
    createSignature: jest.fn(() => Promise.resolve({ success: false })),
  };
  return {
    __esModule: true,
    default: function MockReactNativeBiometrics() {
      return shared;
    },
  };
});

// Mock AsyncStorage
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(() => Promise.resolve(null)),
  setItem: jest.fn(() => Promise.resolve()),
  removeItem: jest.fn(() => Promise.resolve()),
  clear: jest.fn(() => Promise.resolve()),
}));

// Mock DocumentPicker
jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(() => Promise.resolve([{
    uri: 'file://mock/path/document.json',
    name: 'document.json',
    type: 'application/json',
  }])),
  pickSingle: jest.fn(() => Promise.resolve({
    uri: 'file://mock/path/document.json',
    name: 'document.json',
    type: 'application/json',
  })),
  isErrorWithCode: jest.fn(() => false),
  errorCodes: {
    CANCELED: 'CANCELED',
  },
}));

// Mock React Native Paper
jest.mock('react-native-paper', () => ({
  Provider: ({ children }) => children,
  DefaultTheme: {},
  Switch: 'Switch',
  Button: 'Button',
  Card: 'Card',
  Text: 'Text',
}));

// Mock @react-native-google-signin/google-signin
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(),
    signIn: jest.fn(() => Promise.resolve({ idToken: 'mock-token' })),
    signOut: jest.fn(() => Promise.resolve()),
    hasPlayServices: jest.fn(() => Promise.resolve(true)),
    isSignedIn: jest.fn(() => Promise.resolve(false)),
    getCurrentUser: jest.fn(() => Promise.resolve(null)),
  },
  isSuccessResponse: jest.fn(() => true),
  statusCodes: {
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    IN_PROGRESS: 'IN_PROGRESS',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
  },
}));

// Mock @invertase/react-native-apple-authentication
jest.mock('@invertase/react-native-apple-authentication', () => ({
  AppleButton: 'AppleButton',
  appleAuth: {
    performRequest: jest.fn(() => Promise.resolve({})),
    getCredentialState: jest.fn(() => Promise.resolve(0)),
  },
}));

// Mock react-native-config
jest.mock('react-native-config', () => ({
  __esModule: true,
  default: {
    APP_ENV: 'dev',
    APP_VARIANT: 'full',
    IS_BETA: true,
    GOOGLE_WEB_CLIENT_ID: 'test-client.apps.googleusercontent.com',
    APPLE_SERVICES_ID: '',
    API_BASE_URL: 'https://api.example.com',
  },
}));

// Mock react-native-device-info (prevents NativeEventEmitter error during import)
jest.mock('react-native-device-info', () => ({
  getUniqueId: jest.fn(() => Promise.resolve('test-device-001')),
  getDeviceName: jest.fn(() => Promise.resolve('Test Device')),
  getModel: jest.fn(() => 'Test Model'),
  getVersion: jest.fn(() => '1.0.0'),
  getBuildNumber: jest.fn(() => '1'),
  getSystemVersion: jest.fn(() => '17.0'),
}));

// Mock react-native-applifecycle (android lifecycle bridge). Its dist is ESM
// and its module init touches a native module, so tests always get this inert
// default; lifecycle-sensitive suites override it per-suite with controllable
// handlers. `Platform` is mocked as iOS here, so RN AppState is the library's
// own fallback anyway.
jest.mock('react-native-applifecycle', () => ({
  __esModule: true,
  AppLifecycle: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    currentState: 'active',
    isAvailable: true,
  },
}));

// Mock react-native-track-player
jest.mock('react-native-track-player', () => ({
  State: {
    None: 'none',
    Ready: 'ready',
    Playing: 'playing',
    Paused: 'paused',
    Stopped: 'stopped',
    Buffering: 'buffering',
    // These three are part of the real RNTP `State` enum and are read by
    // `src/services/playbackState.ts` (the completion classifier). Without them
    // `State.Loading` / `State.Ended` / `State.Error` resolve to `undefined`
    // here, so the classifier's sets silently lose those members and a test
    // could pass for the wrong reason.
    Loading: 'loading',
    Ended: 'ended',
    Error: 'error',
    Connecting: 'connecting',
  },
  Capability: {
    Play: 'play',
    Pause: 'pause',
    Stop: 'stop',
    SeekTo: 'seekTo',
  },
  Track: class Track {},
  addEventListener: jest.fn(),
  setupPlayer: jest.fn(() => Promise.resolve()),
  registerPlaybackService: jest.fn(),
  add: jest.fn(() => Promise.resolve('track-1')),
  play: jest.fn(),
  pause: jest.fn(),
  stop: jest.fn(),
  seekTo: jest.fn(),
  reset: jest.fn(),
  destroy: jest.fn(),
  getQueue: jest.fn(() => Promise.resolve([])),
  skip: jest.fn(),
  skipToNext: jest.fn(),
  skipToPrevious: jest.fn(),
  remove: jest.fn(),
  setVolume: jest.fn(),
  getState: jest.fn(() => Promise.resolve('none')),
  getProgress: jest.fn(() => Promise.resolve({ position: 0, duration: 0, buffered: 0 })),
}));

// Mock music-metadata (ESM-only, can't be loaded by Jest; use virtual:true to bypass resolver)
jest.mock('music-metadata', () => ({
  parseBuffer: jest.fn(() => Promise.resolve({
    format: { duration: 0 },
    common: { title: '', artist: '', album: '' },
  })),
}), { virtual: true });

// Mock react-native-audio-record
jest.mock('react-native-audio-record', () => ({
  init: jest.fn(),
  start: jest.fn(),
  stop: jest.fn(() => Promise.resolve('')),
  on: jest.fn(),
}));

// Mock react-native-image-picker
jest.mock('react-native-image-picker', () => ({
  launchImageLibrary: jest.fn(() => Promise.resolve({ assets: [] })),
  launchCamera: jest.fn(() => Promise.resolve({ assets: [] })),
}));

// Mock react-native-camera-kit (native camera view manager). The Camera is a
// codegen'd native component that cannot be loaded under Jest; expose it as a
// host view carrying onReadCode so tests can fire a scan with
// fireEvent(camera, 'readCode', { nativeEvent: { codeStringValue } }).
jest.mock('react-native-camera-kit', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    Camera: ({ onReadCode }) =>
      React.createElement(View, { testID: 'mock-camera', onReadCode }),
    CameraType: { Back: 'back', Front: 'front' },
  };
});

// Mock react-native-share (native share sheet). The default export is the
// Share API object; tests assert on `Share.open` and can stub it.
jest.mock('react-native-share', () => ({
  __esModule: true,
  default: {
    open: jest.fn(() => Promise.resolve({ success: true })),
    isPackageInstalled: jest.fn(() => Promise.resolve(false)),
  },
}));

// Mock @react-native-clipboard/clipboard
jest.mock('@react-native-clipboard/clipboard', () => ({
  getString: jest.fn(() => Promise.resolve('')),
  setString: jest.fn(),
}));

// Mock react-native-vector-icons
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

// Mock @react-native-community/slider (codegen'd native component). Renders a
// host View that carries the sliding callbacks, so suites can drive seeking
// with fireEvent(slider, 'slidingComplete', value). Suites that assert the real
// prop surface override this per-file.
jest.mock('@react-native-community/slider', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props) => React.createElement(View, props),
  };
});

// Mock react-native-websocket-self-signed
jest.mock('react-native-websocket-self-signed', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    send: jest.fn(),
    close: jest.fn(),
  })),
}));

// Mock react-native-webview (the avatar stage host, avatar feature 5-1). The
// real module is a codegen'd native view; expose a host View that forwards
// props (so suites can fireEvent 'message' with a bridge envelope) and a
// `ref` handle whose `injectJavaScript` is a spy.
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  const WebView = React.forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({
      injectJavaScript: jest.fn(),
      reload: jest.fn(),
      stopLoading: jest.fn(),
    }));
    return React.createElement(View, props);
  });
  WebView.displayName = 'MockWebView';
  return { __esModule: true, WebView, default: WebView };
});

// Mock react-native Platform (RN 0.86+ exports Platform as `.default` from this module)
jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  __esModule: true,
  default: {
    OS: 'ios',
    select: jest.fn((obj) => obj.ios || obj.default),
  },
}));

// Suppress console warnings in tests
global.console = {
  ...console,
  warn: jest.fn(),
  error: jest.fn(),
};
