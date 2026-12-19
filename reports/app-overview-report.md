# Harmony AI App — Complete Feature & Page Report

**App:** Harmony AI Chat (`HarmonyAIChat`, v0.0.1)
**Platform:** React Native 0.86.0 / React 19.2.7, TypeScript strict
**Primary target:** Android 7.0+ (API 24+); iOS supported via community/CI builds
**Backends:** self-hosted **Harmony Link** (WebSocket + local SQLite parity) or **Soulbits Cloud**
**Report basis:** source tree, navigation graph, settings screens, memory bank

---

## 1. What the app is

Harmony AI Chat is the **mobile client for the Harmony Link AI-companion ecosystem**. It lets a user chat with AI characters ("AI partners") that live on their own self-hosted Harmony Link engine, or on the hosted Soulbits Cloud. The app is local-first: every character, conversation, message, memory reference, emotion state and configuration row is stored in an encrypted on-device SQLite database and synchronised bidirectionally with the engine.

Broad capability areas:

- **Character management** — create, edit, duplicate, import (Tavern Card V1/V2/V3 PNG or JSON), organise into categories, favourite, publish.
- **Chat** — text, voice notes (STT), AI voice replies (TTS), images, emoji with emotional side-effects, greetings, scenarios, message actions, floating Android chat bubbles.
- **Personalisation** — personas ("who you chat as"), 9 themes, 4 animated backgrounds, emoji sets.
- **Connectivity** — device pairing, TLS security modes, encrypted sync, cloud session provisioning.
- **Social / commerce surface** — Discover feed, public profiles, likes/saves/comments, marketplace with a SOUL currency (**currently stub-backed**, see §9).

---

## 2. Application shell

Root composition in [`App.tsx`](App.tsx:168): `ErrorBoundary → SafeAreaProvider → ThemeProvider → I18nProvider → DatabaseProvider → AuthProvider → AppAlertProvider → AppToastProvider → SyncConnectionProvider → EntitySessionProvider → EmojiProvider → BiometricLockProvider → AppShell`.

What the shell does:

| Behaviour | Source |
|---|---|
| Persistent animated background rendered *behind* the whole navigation stack, transparent navigation theme lets it bleed through | [`App.tsx`](App.tsx:147), [`AppNavigator.tsx`](src/navigation/AppNavigator.tsx:148) |
| Full-screen DB loading / wipe-rebuild gate ("Rebuilding from Soulbits Engine…") | [`DatabaseLoadingScreen`](src/components/database/DatabaseLoadingScreen.tsx) |
| First-launch pairing prompt modal | [`InitialPairingModal`](src/components/modals/InitialPairingModal.tsx) |
| Biometric lock overlay | [`LockScreen`](src/components/lock/LockScreen.tsx) |
| Floating-bubble tap → deep-navigates into the matching conversation | [`App.tsx`](App.tsx:78) |
| Fresh cloud sign-in → lands on My Profile | [`App.tsx`](App.tsx:54) |
| Global themed alert + toast providers (all native Android toasts removed) | [`AppAlertContext`](src/contexts/AppAlertContext.tsx), [`AppToastContext`](src/contexts/AppToastContext.tsx) |

---

## 3. Navigation map

**Bottom tabs** — [`MainTabNavigator.tsx`](src/navigation/MainTabNavigator.tsx:25), with `Discover` centered and the initial tab:

```
Characters  |  Chat  |  Discover [CENTER]  |  Market  |  My Profile
```

Settings is **not** a tab; it is pushed over the tabs from the ☰ hamburger in every tab header ([`HeaderMenuButton`](src/components/navigation/HeaderMenuButton.tsx)).

**Root stack** — [`RootStackParamList`](src/navigation/AppNavigator.tsx:48):

| Group | Routes |
|---|---|
| Tabs | `MainTabs` |
| Core content | `Landing` (legacy), `ChatDetail`, `AIProfile`, `UserProfile`, `CreateAI` |
| Inbox | `Notifications` |
| Settings hub + sub-pages | `Settings`, `ConnectionSetup`, `SyncSettings`, `AccountSettings`, `AppearanceSettings`, `VoiceInputSettings`, `HelpSupportSettings`, `ThemeSettings`, `ThemeEditor`, `BackgroundSettings`, `BiometricLockSettings`, `DisabledAIs`, `BlockedUsers`, `ArchivedChats` |
| Profile | `EditProfile`, `PersonaEdit`, `ProfileSettings` (registered placeholder) |
| Marketplace | `MarketplacePublish`, `MarketplaceItemDetail`, `MyLibrary`, `MyListings`, `ContentAsset` |
| Auth | `Login`, `Register` |
| Utility | `ComingSoon`, `ModuleConfigEdit`, `DatabaseTableViewer` (DEV only) |

Titles are fully localised (i18next, English resources under [`src/i18n/locales/en`](src/i18n/locales/en)).

---

## 4. Page-by-page reference

### 4.1 Discover tab — [`DiscoverScreen.tsx`](src/screens/DiscoverScreen.tsx:47)

Explore surface with two sub-tabs:

- **Characters** — grid of AI characters, live search, pull-to-refresh, price badges for paid listings. Card tap opens the AI Profile; the chat affordance opens a conversation (with the marketplace lock respected). Data currently comes from the stubbed marketplace feed ([`getListings`](src/services/marketplace/MarketplaceService.ts)).
- **Posts** — community feed ([`PostCard`](src/components/social/PostCard.tsx)) with like and comment threads ([`PostCommentModal`](src/components/social/PostCommentModal.tsx)); posts by blocked users are filtered out.

Header: hamburger → Settings, bell → Notifications, glass search field.

### 4.2 Chat tab — conversation list — [`ChatListScreen.tsx`](src/screens/ChatListScreen.tsx:1)

Messaging-app style inbox:

- Paged conversation list (20/page) sorted **pinned first, then by last message time**, with JOIN-based last-message previews and unread counts.
- Row shows avatar, name, preview, time, and a right-aligned status column (pinned / muted / disabled icons) plus unread badge. Derived unread is suppressed for muted partners.
- **Archived (N)** collapsible toggle; a dedicated `ArchivedChats` screen also exists.
- **Long-press conversation menu** ([`ChatConversationMenuModal`](src/components/chat/ChatConversationMenuModal.tsx:5)): Pin/Unpin, Archive/Unarchive, Mute/Unmute, Open chat bubble, Reply pacing (instant ↔ realistic), Mark read/unread, Disable/Enable AI, Delete.
- **＋ FAB** → [`ChatPartnerPickerModal`](src/components/chat/ChatPartnerPickerModal.tsx) to start a new conversation; marketplace-locked characters are silently un-chattable.
- Live session events update the list (debounced 400 ms) and floating-bubble unread badges.
- Empty states: no conversations, not paired, cloud preparing — all via [`ThemedEmptyState`](src/components/themed/ThemedEmptyState.tsx).

### 4.3 Chat Detail — [`ChatDetailScreen.tsx`](src/screens/ChatDetailScreen.tsx:1)

The core experience (3,100+ lines). Message window is 200 rows per load.

**Conversation rendering**
- [`ChatBubble`](src/components/chat/ChatBubble.tsx) — text, audio (playback/duration), image, emoji-rich rendering, context menu on the last message, "Replying to" header when enabled.
- Greeting flow — [`GreetingBubble`](src/components/chat/GreetingBubble.tsx), [`GreetingShimmer`](src/components/chat/GreetingShimmer.tsx), authored alternate-greeting swiper ([`AlternateGreetingSwiper`](src/components/chat/AlternateGreetingSwiper.tsx)).
- [`DayDivider`](src/components/chat/DayDivider.tsx), [`NewMessagesDivider`](src/components/chat/NewMessagesDivider.tsx), [`TypingIndicator`](src/components/chat/TypingIndicator.tsx), [`MessageReactionsBar`](src/components/chat/MessageReactionsBar.tsx).
- Splash/reveal gates so an empty chat never strands on the loading splash ([`ChatDetailScreen.tsx`](src/screens/ChatDetailScreen.tsx:117)).

**Input bar** — [`ChatInputBar.tsx`](src/components/chat/ChatInputBar.tsx:40)
- Text, inline emoji picker with autocomplete, up to **5 images** per send, tap-to-record voice (max **120 s**, auto-stop), ✨ scenario trigger.
- Permission recovery and a contextual "enable audio" path.

**Message actions** — [`MessageActionSheet`](src/components/chat/MessageActionSheet.tsx:21)
- Quick reactions ❤️ 👍 😂 😮 😢; Reply (**feature-gated off** via `MESSAGE_REPLY_ENABLED`), Delete, Copy, Forward ([`ForwardPickerModal`](src/components/chat/ForwardPickerModal.tsx)), Translate (placeholder message), Pin/Unpin.
- Additional actions: regenerate reply, edit-and-resend, retry failed transcription.

**Header / session controls**
- Persona switcher ([`PersonaSwitcherModal`](src/components/modals/PersonaSwitcherModal.tsx)) — change who you are chatting as mid-conversation.
- Menu: chat info, enable/disable AI, open floating bubble, delete AI partner, clear/delete conversation.
- Error banner + red connection dot + retry splash for failed sessions; disabled-AI banner replaces the input bar.

### 4.4 Characters tab — [`CharactersScreen.tsx`](src/screens/CharactersScreen.tsx:1)

The user's own AI roster:

- Searchable card grid ([`CharacterProfileCard`](src/components/characters/CharacterProfileCard.tsx)) with heart favourite toggle and price pill.
- Category chips: **All | Favorites | <custom categories> | Manage categories** ([`CategoryFilterDropdown`](src/components/characters/CategoryFilterDropdown.tsx), [`ManageCategoriesModal`](src/components/characters/ManageCategoriesModal.tsx)).
- Card tap → **AI Profile**; card chat button → direct conversation; long-press → [`CharacterCardMenuModal`](src/components/characters/CharacterCardMenuModal.tsx) (Edit Profile, Add to category, Delete with confirmation).
- **Duplicate flow** — [`AICardPickerModal`](src/components/characters/AICardPickerModal.tsx) hosting a 3D cover-flow carousel ([`CharacterCoverFlowCarousel`](src/components/characters/CharacterCoverFlowCarousel.tsx)); picking a card opens Create AI as an auto-numbered full copy ("Aria" → "Aria 02" → "Aria 03").
- **＋ FAB** → [`CreatePartnerModal`](src/components/characters/CreatePartnerModal.tsx): *New AI Partner* or *Import Character Card*.
- **Character card import** — pick PNG/JSON, parse Tavern Card V1/V2/V3 ([`jsonParser.ts`](src/utils/charactercard/jsonParser.ts), [`pngParser.ts`](src/utils/charactercard/pngParser.ts)), review detection summary ([`ImportReviewSheet`](src/components/character-card/editor-sections/ImportReviewSheet.tsx)) before persisting.
- Blocked creators' characters are filtered out; empty/zero-result states share the unified empty-state design.

### 4.5 Create / Edit AI Partner — [`CreateAIScreen.tsx`](src/screens/CreateAIScreen.tsx:1)

One screen for **create, edit, duplicate and link-existing** (`prefillProfileId` / `editProfileId`). Three collapsible sections:

1. **General** — name (required, reserved names `user`/`deleted` blocked), description, avatar, gallery images ([`ProfileImagePicker`](src/components/characters/ProfileImagePicker.tsx)).
2. **Details** — personality, appearance, backstory, **Voice & Behavior** (voice characteristics, typing speed 1–200 WPM, audio-reply chance 0–100 %), greeting + alternate greetings ([`GreetingEditorSection`](src/components/character-card/editor-sections/GreetingEditorSection.tsx)), scenario, example dialogues, lorebook ([`LorebookSection`](src/components/character-card/editor-sections/LorebookSection.tsx)), AI lifecycle/autonomy ([`LifecycleSection`](src/components/character-card/editor-sections/LifecycleSection.tsx)), tags, attribution, export ([`ExportSection`](src/components/character-card/editor-sections/ExportSection.tsx) → JSON or PNG V3 card).
3. **Advanced** — eight module config pickers (backend/LLM, cognition, movement, RAG, STT, TTS, vision, imagination) via [`EntityModuleSelectorWithActions`](src/components/entities/EntityModuleSelectorWithActions.tsx), each able to create/edit a config inline.
4. **Sharing & Visibility** — **Private** (default), **Public** (Discover), **Marketplace** (price in SOULs).

Actions: **Save** (persist + background sync) or **Start Chatting** (persist, resolve persona, sync, then open Chat Detail).

### 4.6 My Profile — [`MyProfileScreen.tsx`](src/screens/MyProfileScreen.tsx:72)

- Hero avatar, display name, `@username`, **Edit Profile** button.
- Stats row: Following · Followers · AI Characters.
- Bio.
- Icon tabs: **Posts | Saved | Personas** ([`ProfileTabs`](src/components/profile/ProfileTabs.tsx)).
  - Posts: create post ([`CreatePostModal`](src/components/social/CreatePostModal.tsx)), like, comment.
  - Saved: saved AI characters as tiles → AI profile.
  - Personas: persona rows ([`PersonaRow`](src/components/profile/PersonaRow.tsx)) with active-persona marker and "New Persona".
- Works locally without auth; cloud-bound affordances (edit name, social stats, posts) are visibly greyed with a sign-in hint instead of being hidden.

### 4.7 Persona editor — [`PersonaEditScreen.tsx`](src/screens/PersonaEditScreen.tsx:1)

A persona is *the identity the user chats as*. Uses the same editor machinery as Create AI, with persona-specific rules:

- Lifecycle and module-config (Advanced) sections hidden — the shared `user` entity owns module wiring.
- Greeting *test* disabled (personas are not chat partners).
- Name edits rename profile + entity alias, but the **entity id is frozen**.
- Built-in `user` persona cannot be renamed or deleted; creating a persona named `user` is blocked.
- Delete removes the entity (tombstone → GC).

### 4.8 AI Profile — [`AIProfileScreen.tsx`](src/screens/AIProfileScreen.tsx:98)

Public-facing page for one AI character:

- Avatar, name, description, **creator badge** (tap → creator's `UserProfile`).
- Creator-only **Edit AI Profile and Settings** pill.
- Primary **Chat** button; rounded **Like** heart and **Save** bookmark.
- Stats: **Likes** (profile + image likes) and **Chats**.
- Tabs: **Images** (every gallery image incl. avatar rendered as a post with like counts, comment thread via [`ImageCommentModal`](src/components/characters/ImageCommentModal.tsx)) and **Copies** (other forks of the same base name).
- Marketplace-listed characters show a lock + "Chat · N Souls" and are gated by [`isChatLocked`](src/services/marketplace/MarketplaceService.ts).

### 4.9 User Profile — [`UserProfileScreen.tsx`](src/screens/UserProfileScreen.tsx:1)

Read-only public profile for any cloud user (e.g. a creator): display name, handle, avatar, Following/Followers, bio, Follow/Following button, published posts, and a **⋯ Block/Unblock** action. Private content (their AIs, saved items, personas) is never shown here.

### 4.10 Edit Profile — [`EditProfileScreen.tsx`](src/screens/EditProfileScreen.tsx:1)

Display name (persists server-side via `PATCH /v1/auth/me`), username, bio, avatar picker. Username/bio/avatar are per-device extras until the backend grows those fields.

### 4.11 Market tab — [`MarketScreen.tsx`](src/screens/MarketScreen.tsx:48)

SOUL marketplace catalog:

- Two-column listing grid with item type icon, Free badge or SOUL price ([`FreeBadge`](src/components/market/FreeBadge.tsx)).
- Category chips + search + free-only filter ([`applyMarketFilters`](src/utils/marketFilters.ts)).
- **Soul balance** dropdown ([`SoulBalanceDropdown`](src/components/market/SoulBalanceDropdown.tsx)).
- Header **actions menu** ([`MarketActionsMenu`](src/components/market/MarketActionsMenu.tsx)): **Sell**, **My Listings**, **My Library**.

Related pages:

| Page | Purpose |
|---|---|
| [`MarketplaceItemDetailScreen`](src/screens/MarketplaceItemDetailScreen.tsx:43) | Full preview; **Buy for N SOULs** or **Get Free**; owned state flips only on real success; insufficient-credit handling |
| [`MarketplacePublishScreen`](src/screens/MarketplacePublishScreen.tsx:58) | Publish wizard: type → source → details → preview/price; edit mode for existing listings; visibility controls |
| [`MyListingsScreen`](src/screens/MyListingsScreen.tsx:24) | Published items with sales counts; delist / re-list |
| [`MyLibraryScreen`](src/screens/MyLibraryScreen.tsx:16) | Everything acquired (paid, free, own) |
| [`ContentAssetScreen`](src/screens/ContentAssetScreen.tsx:1) | Read a collected text/structured asset, copy it, apply it to a character, or remove it |

### 4.12 Notifications — [`NotificationsScreen.tsx`](src/screens/NotificationsScreen.tsx:56)

Feed of follows, profile/image/post likes and comments: actor avatar + name, type icon, text, relative timestamp. Opening the screen marks everything read; blocked users' notifications are filtered.

### 4.13 Settings hub — [`SettingsScreen.tsx`](src/screens/SettingsScreen.tsx:34)

Cards:

1. **Connection** — type + live status dot → `ConnectionSetup`.
2. **Sync** — last-sync timestamp + up-to-date/offline → `SyncSettings`.
3. **Account** → `AccountSettings`.
4. **Appearance** → `AppearanceSettings`.
5. **Voice input** → `VoiceInputSettings`.
6. **Notifications & Feedback** — inline toggles: push notifications, sound effects, haptic feedback (the haptic toggle is wired into the real haptics gate).
7. **Support** → `HelpSupportSettings`.
8. **Development** (DEV/beta builds only) → `DatabaseTableViewer`.

### 4.14 Settings sub-pages

| Screen | Contents |
|---|---|
| [`ConnectionSetupScreen`](src/screens/setup/ConnectionSetupScreen.tsx:1) | Mode toggle (self-hosted vs cloud); host/port entry; pairing handshake; certificate verification modal; security modes **Secure / Insecure-SSL / Unencrypted**; cloud provisioning card with elapsed timer; device-authorization modal; connection-error toast suppression during handshake |
| [`SyncSettingsScreen`](src/screens/settings/SyncSettingsScreen.tsx:46) | Animated status orb, security mode, last sync, [`SyncProgressVisualizer`](src/components/sync/SyncProgressVisualizer.tsx), manual sync, **force full re-sync**, sync-confirmation size limit (1/5/10/20/50/100 MB/Unlimited), `serverUpdateRequired` banner, name-clash resolution dialog, cloud purge |
| [`AccountSettingsScreen`](src/screens/settings/AccountSettingsScreen.tsx:19) | Biometric lock, reset password*, active sessions*, delete account*, **Disabled AIs**, **Blocked Users**, **My Library**, manage subscription* (`*` = Coming Soon) |
| [`AppearanceSettingsScreen`](src/screens/settings/AppearanceSettingsScreen.tsx:20) | Theme, switch language*, font size* (`*` = Coming Soon) |
| [`ThemeSettingsScreen`](src/screens/settings/ThemeSettingsScreen.tsx:36) | 9 built-in themes (**Classic Harmony, Forest Night, Haute Goth, Midnight Rose, Ocean Breeze, Pure Dark, SoulBits Light, Sunset Glow** + theme registry), dark mode, system-theme follow, custom theme import/export, emoji set: Native / Noto / Twemoji |
| [`ThemeEditorScreen`](src/screens/settings/ThemeEditorScreen.tsx) | Full colour editor for custom themes (RGB pickers, save/delete, JSON import-export) |
| [`BackgroundSettingsScreen`](src/screens/settings/BackgroundSettingsScreen.tsx:32) | Dynamic background on/off; 4 styles: **Aurora, Geodesic, Gradient Flow, Neural Pulse** (plus icon-based Ambient/Aura components) |
| [`BiometricLockSettingsScreen`](src/screens/settings/BiometricLockSettingsScreen.tsx:23) | Enable/disable lock, PIN setup/change ([`PinSetupModal`](src/components/lock/PinSetupModal.tsx)), biometric/PIN mode, lock-now |
| [`VoiceInputSettingsScreen`](src/screens/settings/VoiceInputSettingsScreen.tsx:1) | One **global** STT switch shared by all personas (writes the engine `disabled` sentinel / links `stt_config_id` on the canonical `user` entity), config selector, **STT test panel** |
| [`HelpSupportSettingsScreen`](src/screens/settings/HelpSupportSettingsScreen.tsx:25) | Help centre*, report bug*, terms*, privacy policy*, app version footer (`*` = Coming Soon) |
| [`DisabledAIsScreen`](src/screens/settings/DisabledAIsScreen.tsx) | Conversations whose AI is disabled; re-enable |
| [`BlockedUsersScreen`](src/screens/settings/BlockedUsersScreen.tsx) | Blocked cloud users; unblock |
| [`ArchivedChatsScreen`](src/screens/settings/ArchivedChatsScreen.tsx) | Archived conversations + same long-press menu |
| [`ModuleConfigEditScreen`](src/screens/config/ModuleConfigEditScreen.tsx:1) | Provider + module config editor (see §5.6) |
| [`ComingSoonScreen`](src/screens/settings/ComingSoonScreen.tsx:22) | Generic themed placeholder (title/icon/description passed by route) |
| [`DatabaseTableViewerScreen`](src/screens/development/DatabaseTableViewerScreen.tsx:1) | **DEV/beta only** — browse tables, raw SQL, clear DB data |

### 4.15 Authentication — [`src/screens/auth`](src/screens/auth)

- [`LoginScreen`](src/screens/auth/LoginScreen.tsx:1) — email/password, inline 401 error, 403 unverified → resend prompt, **Google Sign-In**, **Apple Sign-In** (iOS).
- [`RegisterScreen`](src/screens/auth/RegisterScreen.tsx:1) — email/password/display name; 202 → "check your inbox" state.
- [`VerifyPrompt`](src/screens/auth/VerifyPrompt.tsx) — resend cooldown surface.

### 4.16 Other registered screens

- [`LandingScreen`](src/screens/LandingScreen.tsx:21) — legacy landing kept for deep links; connection-status badge and feature cards.
- [`ProfileSettingsScreen`](src/screens/settings/ProfileSettingsScreen.tsx:20) — registered but renders a "Coming Soon" slate.

### 4.17 Screens present in the tree but NOT registered

- [`AIConfigScreen.tsx`](src/screens/AIConfigScreen.tsx:9) — placeholder, no navigation reference.

---

## 5. Feature subsystems

### 5.1 Local database

- Encrypted SQLite (SQLCipher) with forward-only migrations — **46 migrations** in [`src/database/migrations`](src/database/migrations), latest `000046_sync_gc_state_placeholder.ts`.
- Schema is kept **identical to the Harmony Link Go engine**; parity is a CI gate ([`docs/schema-parity.md`](docs/schema-parity.md)) with a versioned allowlist for sanctioned divergences.
- Repository layer per aggregate: entities, characters + images, conversation messages, interactions, memories, emotion state, chat settings, emoji actions, modules, 15 provider configs ([`src/database/repositories`](src/database/repositories)).
- Migration guard fails fast on unsupported `DROP COLUMN` / `RENAME COLUMN`.

### 5.2 Sync engine

- **35-table** sync/GC allowlist in [`GC_TABLES`](src/services/SyncService.ts:180), child-first FK-safe order, pinned by `syncGcTablesParity.test.ts`.
- Per-source watermark (`last_sync_timestamp:selfhosted|cloud`), auto force-full-sync on no watermark.
- Protocol: `SYNC_REQUEST → SYNC_DATA_SIZE_ESTIMATE → CONFIRM → SYNC_DATA → SYNC_COMPLETE → FINALIZE`.
- **Size-estimate confirmation** dialog above a configurable MB threshold, always for initial sync.
- **Name-clash resolution** for the 8 UNIQUE-named config tables: overwrite / keep / rename, including provider-config ID cascade.
- **Version gate v2** — sticky `serverUpdateRequired` with a ~10-minute re-probe; sync fully stops until the engine updates.
- **Rebuild-on-purge-floor** — `rebuild_required` → persist wipe flag → process restart → boot-time wipe + full re-pull.
- Tombstone → GC deletion model (no hard deletes, no restore); 8-child entity cascade under one timestamp.
- Abort safety net discards buffered data and re-pulls losslessly.

### 5.3 Chat sessions

- `InteractionSession` scoped by interaction id, N-participant capable (private / group / world).
- Per-session WebSocket per participant, participant-key-qualified connection ids.
- Heartbeat `CONNECTION_PING/PONG` every 30 s, session resume (`resumed: true`), dangling-event reconciliation.
- Typing + recording indicators; reply pacing (instant vs realistic) per conversation.
- Structured failure classification (`entity_not_defined` recoverable with retry, `entity_disabled` / `entity_exists_deleted` terminal).

### 5.4 Voice & audio

- Recording: [`AudioRecorder`](src/services/AudioRecorder.ts) — tap to start/stop, 120 s ceiling, permission recovery.
- Playback: [`AudioPlayer`](src/services/AudioPlayer.ts) — `react-native-track-player`; duration parsed with `music-metadata` and persisted to the DB.
- Audio stored as base64 in TEXT columns, transmitted over WS.
- STT (voice messages → text, with async transcription + retry) and TTS (AI voice replies), both provider-driven.

### 5.5 Emoji system

- Three render sets (native, Noto, Twemoji) with sprite sheets under [`src/assets/emoji/sheets`](src/assets/emoji/sheets).
- Full picker ([`EmojiPickerModal`](src/components/emoji/EmojiPickerModal.tsx)), compact inline picker, search, category tabs, skin-tone modifiers, autocomplete.
- **Emoji actions** — per-entity emoji → action mappings stored in `entity_emoji_actions`, resolved on send into `AdditionalEffects` (Ekman8 emotion deltas: joy, sadness, trust, disgust, fear, anger, surprise, anticipation).
- Emoji-aware text segmentation and sprite-cached rendering.

### 5.6 Providers & modules

- **15 provider types**: OpenAI, OpenAI-compatible, OpenRouter, Ollama, LocalAI, Mistral, Google, xAI, Anthropic, ElevenLabs, HarmonySpeech, Kindroid, Kajiwoto, CharacterAI, ComfyUI, Soulbits Cloud.
- **8 module families**: backend (LLM), cognition, movement, RAG, STT (dual transcription + VAD slots), TTS, vision, imagination.
- Schema-driven forms ([`providerFieldSchemas.ts`](src/constants/providerFieldSchemas.ts)), Simple/Advanced toggle, advanced sampling parameters, sampling presets, key-value extra params.
- **Soulbits Cloud managed credentials** — PASETO injected as API key on create, auto-refreshed and re-synced on auth changes, rendered as locked read-only fields.

### 5.7 Theming & visual system

- **9 themes** with full palettes, plus user-created themes (RGB editor, JSON import/export).
- **Obsidian Glass** design language: translucent cards, hairline gradient borders, accent glow shadows — driven by per-theme glass tokens ([`ThemedCard`](src/components/themed/ThemedCard.tsx)).
- Dynamic atmospheric background layer with 4 selectable styles + stardust/aurora particles; 60 fps native-driver animations; reduced-motion support.
- Unified empty states, gradients, glass tab bar and headers.

### 5.8 Floating chat bubbles (Android native)

[`ChatBubbleService.ts`](src/services/ChatBubbleService.ts) + Kotlin service:

- Up to **4** conversation bubbles in one draggable stack, each with its own avatar and unread badge.
- Tap opens a floating chat window over other apps (overlay permission flow with grace polling); tapping another bubble switches conversations; long-press + ✕ removes one; a 5th conversation evicts the oldest.
- Background-open fix force-resumes the React host so the overlay loads while the app is backgrounded.

### 5.9 Security & privacy

- SQLCipher-encrypted database; Keychain-backed keys and cloud PASETO.
- Three self-hosted TLS modes incl. pinned/self-signed handling and a certificate review modal.
- Biometric/PIN app lock with external-flow gating for sensitive screens.
- Token expiry pre-checks, 401 single-refresh-and-retry, 1008 auth-refresh reconnects.
- Blocking system: blocks a cloud user across Discover, Characters, Market and Notifications.

### 5.10 Personas & identity

- Entity ids are **derived, immutable** (`{slug(name)}-{timestamp}`) and minted through a single seam; reserved names (`user`, `deleted`) rejected.
- Built-in `user` persona is canonical; personas share module wiring but keep their own identity and memories ("one voice, many faces").
- Mid-conversation persona switching supported.

### 5.11 Character card standard

- Import: Tavern Card V1/V2/V3 from JSON or PNG `tEXt`/`iTXt` chunks.
- Export: V3 superset JSON and PNG with embedded card, from the editor's Export section.
- Round-trip and superset behaviour are covered by dedicated unit suites.

---

## 6. What a typical user does

1. **Install → pair** — first-launch prompt → Connection Setup → choose self-hosted (IP/port, approve on engine, pick TLS mode) or Cloud (sign in, provisioning).
2. **Populate** — sync pulls characters; or create a partner (name only is enough), duplicate one, or import a card.
3. **Chat** — pick a conversation, type/speak/send images, switch personas, react, forward, regenerate, pin; optional floating bubble for multitasking.
4. **Configure** — assign model/voice/vision configs per character, tune providers, set lifecycle autonomy.
5. **Personalise** — theme, animated background, emoji style, haptics.
6. **Publish / discover** (stub layer today) — list an AI on the Market for SOULs, browse Discover, like/save/comment.
7. **Maintain** — sync settings, force full re-sync, disable/archive/block, manage storage via the dev DB viewer.

---

## 7. Quality & tooling footprint

- ~**148 test files** under `src/**/__tests__` plus 15 integration/e2e suites under [`__tests__`](__tests__); unit + integration Jest projects.
- Maestro E2E flows with a Dockerised Harmony Link + emulator harness ([`e2e/`](e2e)).
- Schema parity CI workflow, migration snapshot tests, seeded "monkey" session stress test.
- i18next with 25 namespaces (English only today), typed `useTranslation` keys.
- Logging via `react-native-logs` with namespaced prefixes; DEV-only DB viewer.

---

## 8. Real vs. stub vs. coming soon (important for expectations)

| Area | Status |
|---|---|
| Chat, sync, characters, personas, emoji, voice, theming, security, floating bubbles | **Implemented** |
| Marketplace (browse, publish, acquire, library, listings), social feed, likes/saves/comments, notifications, wallet | **Implemented UI on an in-memory stub service layer** ([`src/services/stub`](src/services/stub)) — state resets on app restart; errors mimic the future API shape |
| Message reply | Code fully implemented but UI **gated off** by `MESSAGE_REPLY_ENABLED` |
| Message translation | Action present, returns "not available" |
| Image generation / AI image viewing in chat | Sending works; generation and full viewer experience incomplete |
| Push notifications, sound effects | Toggles persist locally; no push transport wired |
| Language switch, font size, password reset, active sessions, delete account, subscriptions, help centre/legal pages | **Coming Soon** placeholders |
| On-device AI (ExecuTorch), messenger bridges, group chats, voice calls | Roadmap (README Phases 2–3) |
| TTS test panel | Runtime-disabled pending entity-binding wiring |

---

## 9. Known constraints worth knowing

- **Coupled releases:** the app and the engine must ship compatible versions; the app sends sync schema v2 and halts syncing (with a clear banner) against older engines.
- **One-time rebuild** after the tombstone/ID update: first launch wipes and re-pulls from the engine; local-only unsynced rows are lost by design.
- **Deletion is final** — no restore; recreating a character produces a new id and a fresh greeting.
- **Self-signed engine certs** must be paired in Insecure-SSL mode; there is no general TOFU/pinning engine.
- **Single locale** (English) and **stub social/commerce** are the largest user-visible gaps relative to the product vision.
