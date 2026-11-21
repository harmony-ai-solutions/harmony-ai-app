/**
 * UserProfileScreen — a public profile page for any cloud user (e.g. an AI
 * character's creator).
 *
 * The creator badge on AIProfileScreen opens THIS screen — the actual
 * creator's profile — instead of always pushing the current user's own
 * "My Profile" tab. This screen resolves the target user by id and renders
 * ONLY public information:
 *   - Header: display name + @handle + avatar (top-right)
 *   - Stats row: Following · Followers
 *   - Bio
 *   - A Follow / Following button (hidden when the target is the current user)
 *   - The user's published posts
 *
 * PRIVACY: private content — the user's AI characters, saved characters,
 * personas (and character forks) — is NEVER rendered here, even when the
 * target is the current user. That content lives only on the "My Profile"
 * tab. This screen is a read-only, public-facing view.
 */

import React, { useState, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute, RouteProp, useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAppTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/AppToastContext';
import { useAppAlert } from '../contexts/AppAlertContext';
import { ThemedView } from '../components/themed/ThemedView';
import { ThemedText } from '../components/themed/ThemedText';
import { ThemedEmptyState } from '../components/themed/ThemedEmptyState';
import { ScreenHeader } from '../components/themed/ScreenHeader';
import { TAB_BAR_CONTENT_PAD } from '../components/navigation/GlassTabBar';
import { hapticLightPress } from '../utils/haptics';
import { hexToRgba } from '../utils/colorUtils';
import { ProfileAvatar } from '../components/profile/ProfileAvatar';
import { ProfileUnavailableState } from '../components/profile/ProfileUnavailableState';
import { PostCard } from '../components/social/PostCard';
import { ReportSheet } from '../components/social/ReportSheet';
import { PostCommentModal } from '../components/social/PostCommentModal';
import * as SocialService from '../services/social/SocialService';
import type { StubPost } from '../services/social/SocialService';
import { filterBlockedUserPosts } from '../utils/blockedContentFilters';
import { RootStackParamList } from '../navigation/AppNavigator';
import { createLogger } from '../utils/logger';

const log = createLogger('[UserProfileScreen]');

/**
 * Read the server's `Retry-After` window (seconds) from a 429.
 *
 * The server is authoritative — the client never invents a shorter window.
 * Returns null when the header is absent, in which case no countdown is shown
 * (better than a made-up number).
 */
function readRetryAfter(err: unknown): number | null {
  const raw = (err as { retryAfter?: unknown } | null)?.retryAfter;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/** Render a retry window as a short human string ("30s" / "2m"). */
function formatRetryWindow(seconds: number | null): string {
  if (seconds === null) return 'a moment';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  return `${Math.ceil(seconds / 60)}m`;
}

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Route = RouteProp<RootStackParamList, 'UserProfile'>;

export const UserProfileScreen: React.FC = () => {
  const { theme } = useAppTheme();
  const { bottom: safeBottom } = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const route = useRoute<Route>();
  const { t } = useTranslation('profile');
  const { user: currentUser } = useAuth();
  const { showToast } = useToast();
  const { showAlert } = useAppAlert();

  const { userId, displayName: paramName, avatarUrl: paramAvatar } = route.params;

  const [refreshing, setRefreshing] = useState(false);
  const [followingCreator, setFollowingCreator] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  /** Retry window in seconds from a 429 — appended to the a11y label (E4). */
  const [followRetryAfter, setFollowRetryAfter] = useState<number | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [menuVisible, setMenuVisible] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  /** The active report target. Profile-first; a post row swaps it in. */
  const [reportTarget, setReportTarget] = useState<{
    type: 'post' | 'comment' | 'profile' | 'listing';
    id: string;
  } | null>(null);
  /**
   * `loading` → the first-load spinner (no content-implying skeleton).
   * `unavailable` → one identical state for blocked / deleted / unknown (E1/E11).
   * `ready` → a populated profile.
   */
  const [phase, setPhase] = useState<'loading' | 'unavailable' | 'ready'>('loading');

  // ── Target user resolution ─────────────────────────────────────────────
  const [displayName, setDisplayName] = useState<string>('');
  const [username, setUsername] = useState<string>('');
  const [bio, setBio] = useState<string>('');
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  /**
   * E1: stats are `null` until the server answers, and stay `null` on a failed
   * read — rendered `—`. Zero is a populated value and renders `0`.
   */
  const [followerCount, setFollowerCount] = useState<number | null>(null);
  const [followingCount, setFollowingCount] = useState<number | null>(null);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [bioOverflows, setBioOverflows] = useState(false);

  // User posts authored by this user (public content only)
  const [posts, setPosts] = useState<StubPost[]>([]);
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [postState, setPostState] = useState<
    Record<string, { liked: boolean; likes: number; commentCount: number }>
  >({});

  const isSelf = !!currentUser && currentUser.id === userId;

  /**
   * Resolve the target profile.
   *
   * E1/E11: a BLOCKED pair, a DELETED account and a phantom id all surface as
   * the same neutral 404 (D-SOC-11), so they all resolve to `unavailable` here
   * and render the ONE `ProfileUnavailableState`. Navigation params are NOT used
   * as a fallback on failure — a cached display name would be a distinguishing
   * signal ("we know who this is but won't show you"), which is exactly the
   * block tip-off the invariant forbids.
   */
  const loadProfile = useCallback(async () => {
    if (isSelf && currentUser) {
      // Cloud-first: the signed-in user's own profile comes from auth. Stats
      // still come from the server so they agree with the public view.
      setDisplayName(currentUser.display_name ?? '');
      setUsername(currentUser.username ?? '');
      setBio(currentUser.bio ?? '');
      setAvatarUri(currentUser.avatar_url ?? null);
      try {
        const profile = await SocialService.getPublicUserProfile(currentUser.id);
        setFollowerCount(profile.followerCount);
        setFollowingCount(profile.followingCount);
      } catch {
        setFollowerCount(null);
        setFollowingCount(null);
      }
      setPhase('ready');
      return;
    }

    try {
      const profile = await SocialService.getPublicUserProfile(userId);
      setDisplayName(profile.displayName);
      // The wire handle is the ONLY source. No derivation, ever (T-09.3-46).
      setUsername(profile.username ?? '');
      setBio(profile.bio ?? '');
      setAvatarUri(profile.avatarUrl);
      setFollowerCount(profile.followerCount);
      setFollowingCount(profile.followingCount);
      setPhase('ready');
    } catch (err) {
      // A neutral 404 (blocked / deleted / unknown) AND a network failure both
      // land here. Rendering the same unavailable state for a transient failure
      // is acceptable and honest; rendering a distinguishable one for a block is
      // not. One state covers every case.
      log.warn(`Public profile ${userId} is not renderable:`, err);
      setPhase('unavailable');
    }
  }, [isSelf, currentUser, userId]);

  const loadPosts = useCallback(async () => {
    try {
      // The author is the profile's real id. The server filters by author AND
      // excludes blocked pairs in the canonical query — the client filter below
      // is defense-in-depth over already-filtered data, never the enforcement.
      const authorId = isSelf && currentUser ? currentUser.id : userId;
      let list = await SocialService.getPosts({ authorId });
      const blockedIds = await SocialService.getBlockedUserIds();
      list = filterBlockedUserPosts(list, blockedIds);
      setPosts(list);
      // E5: per-item liked state is SERVER-READ on first paint.
      const stateMap: Record<string, { liked: boolean; likes: number; commentCount: number }> = {};
      for (const post of list) {
        stateMap[post.id] = {
          liked: post.liked,
          likes: post.likeCount,
          commentCount: post.commentCount,
        };
      }
      setPostState(stateMap);
    } catch (err) {
      log.error('Failed to load user posts:', err);
    }
  }, [isSelf, currentUser, userId]);

  const loadFollowState = useCallback(async () => {
    if (!currentUser || isSelf) return;
    try {
      const following = await SocialService.isFollowing(userId);
      setFollowingCreator(following);
      const blockedIds = await SocialService.getBlockedUserIds();
      setBlocked(blockedIds.has(userId));
    } catch (err) {
      log.error('Failed to load follow state:', err);
    }
  }, [currentUser, isSelf, userId]);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
      loadPosts();
      loadFollowState();
    }, [loadProfile, loadPosts, loadFollowState]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([loadProfile(), loadPosts(), loadFollowState()]);
    setRefreshing(false);
  }, [loadProfile, loadPosts, loadFollowState]);

  /**
   * Follow / Unfollow (E4).
   *
   * The local state changes ONLY from the server's returned state — never an
   * optimistic flip (a user who follows, blocks and unblocks does NOT re-follow,
   * so the pill must show the authoritative edge). A failure restores the prior
   * state and shows the neutral toast. A 429 disables the pill and states the
   * retry window; it is never a silent no-op.
   */
  const handleToggleFollow = async () => {
    if (!currentUser || isSelf || followBusy || followRetryAfter) return;
    setFollowBusy(true);
    const prior = followingCreator;
    try {
      const nowFollowing = await SocialService.toggleFollow(userId);
      setFollowingCreator(nowFollowing);
      showToast(
        nowFollowing
          ? t('postFollowedToast', { name: resolvedDisplayName })
          : t('postUnfollowedToast', { name: resolvedDisplayName }),
      );
    } catch (err) {
      setFollowingCreator(prior);
      const status = (err as { status?: number } | null)?.status;
      if (status === 429) {
        const retry = readRetryAfter(err);
        setFollowRetryAfter(retry);
        // The retry window is stated, never swallowed.
        showToast(
          t('social:followRateLimited', { time: formatRetryWindow(retry) }),
        );
      } else {
        // E11: identical to a generic network failure — never hints at a block.
        showToast(t('social:neutralFailure'));
      }
      log.error('Failed to toggle follow:', err);
    } finally {
      setFollowBusy(false);
    }
  };

  const performBlock = async () => {
    if (!currentUser || isSelf) return;
    try {
      await SocialService.blockUser(userId);
      setBlocked(true);
      setFollowingCreator(false);
      setPosts([]);
      showToast(t('userBlockedToast', { name: resolvedDisplayName }));
    } catch (err) {
      log.error('Failed to block user:', err);
    }
  };

  const handleToggleBlock = () => {
    if (!currentUser || isSelf) return;
    setMenuVisible(false);
    hapticLightPress();
    if (blocked) {
      SocialService.unblockUser(userId)
        .then(() => {
          setBlocked(false);
          showToast(t('userUnblockedToast', { name: resolvedDisplayName }));
          loadFollowState();
        })
        .catch(err => log.error('Failed to unblock user:', err));
    } else {
      showAlert(
        t('blockUserConfirmTitle', { name: resolvedDisplayName }),
        t('blockUserConfirmMessage'),
        [
          { text: t('cancel'), style: 'cancel' },
          {
            text: t('blockUserConfirmAction'),
            style: 'destructive',
            onPress: performBlock,
          },
        ],
        { icon: 'shield-off-outline' },
      );
    }
  };

  const handleTogglePostLike = async (postId: string) => {
    try {
      const nowLiked = await SocialService.togglePostLike(postId);
      // Re-read the post for the updated like count.
      const authorId = isSelf ? SocialService.LOCAL_USER_ID : userId;
      const post = (await SocialService.getPosts({ authorId })).find(
        p => p.id === postId,
      );
      setPostState(prev => ({
        ...prev,
        [postId]: {
          liked: nowLiked,
          likes: post?.likeCount ?? prev[postId]?.likes ?? 0,
          commentCount: prev[postId]?.commentCount ?? 0,
        },
      }));
    } catch (err) {
      log.error('Failed to toggle post like:', err);
    }
  };

  const handleOpenPostComments = (postId: string) => {
    setCommentPostId(postId);
  };

  const handlePostCommentsClosed = () => {
    if (commentPostId != null) {
      const pid = commentPostId;
      SocialService.getPostComments(pid)
        .then(comments => {
          setPostState(prev => ({
            ...prev,
            [pid]: {
              liked: prev[pid]?.liked ?? false,
              likes: prev[pid]?.likes ?? 0,
              commentCount: comments.length,
            },
          }));
        })
        .catch(() => {});
    }
    setCommentPostId(null);
  };

  if (!theme) return null;

  const resolvedDisplayName = (displayName || 'Creator').trim();
  const title = isSelf ? t('title') : resolvedDisplayName;
  // The handle line renders the wire value verbatim; when absent it is OMITTED
  // entirely (never `@undefined`, never the email local part). E1/E3.
  const handleLine = username ? `@${username}` : null;
  const renderStat = (v: number | null) => (v === null ? '—' : String(v));

  // ── E1/E11: one identical unavailable state, no distinguishing signals ──
  if (phase === 'unavailable') {
    return (
      <ThemedView variant="base" style={styles.container}>
        <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />
        <ProfileUnavailableState />
      </ThemedView>
    );
  }

  // ── First load: a spinner, never a skeleton that implies content exists ──
  if (phase === 'loading') {
    return (
      <ThemedView variant="base" style={styles.container}>
        <ScreenHeader title={t('title')} onBack={() => navigation.goBack()} />
        <View style={styles.loadingWrap} testID="user-profile-loading">
          <ActivityIndicator color={theme.colors.accent.primary} />
        </View>
      </ThemedView>
    );
  }

  return (
    <ThemedView variant="base" style={styles.container}>
      <ScreenHeader title={title} onBack={() => navigation.goBack()} />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: TAB_BAR_CONTENT_PAD + safeBottom },
        ]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[theme.colors.accent.primary]}
            tintColor={theme.colors.accent.primary}
            progressBackgroundColor={theme.colors.background.surface}
          />
        }
      >
        {/* ── Header: name + handle top-left, avatar top-right ── */}
        <View style={styles.header}>
          <View style={styles.headerInfo}>
            <ThemedText
              variant="primary"
              size={26}
              weight="bold"
              hierarchy="header"
              style={styles.displayName}
              numberOfLines={2}
            >
              {resolvedDisplayName}
            </ThemedText>

            {/* E1/E3: the handle line is OMITTED entirely when the wire omits
                it — no `@undefined`, no "no username" placeholder that would
                imply a missing value rather than an absent one. */}
            {handleLine ? (
              <ThemedText
                variant="muted"
                size={14}
                hierarchy="subtext"
                style={styles.username}
                numberOfLines={1}
              >
                {handleLine}
              </ThemedText>
            ) : null}

            {/* Follow / Following pill + ⋮ menu — shown only on another user's
                profile. Your own profile has no follow button (you can't follow
                yourself). The ⋮ dropdown holds the Block / Unblock action. */}
            {!isSelf && currentUser && (
              <View style={styles.followPillWrap}>
                <View style={styles.followRow}>
                  <TouchableOpacity
                    onPress={() => {
                      if (followBusy || followRetryAfter) return;
                      hapticLightPress();
                      handleToggleFollow();
                    }}
                    activeOpacity={0.7}
                    // E4: disabled during the call and while a 429 window is
                    // open; the visible label stays idle. The countdown lives in
                    // the accessibility label — never a silent no-op.
                    disabled={followBusy || followRetryAfter !== null}
                    style={[
                      styles.followPill,
                      {
                        borderColor: theme.colors.accent.primary + '55',
                        backgroundColor: followingCreator
                          ? theme.colors.accent.primary + '78'
                          : theme.colors.accent.primary + '18',
                        opacity: followBusy || followRetryAfter ? 0.5 : 1,
                      },
                    ]}
                    testID="user-profile-follow-button"
                    accessibilityRole="button"
                    accessibilityState={{
                      disabled: followBusy || followRetryAfter !== null,
                    }}
                    accessibilityLabel={
                      followingCreator
                        ? t('postFollowing')
                        : followRetryAfter
                          ? `${t('postFollow')} · ${formatRetryWindow(followRetryAfter)}`
                          : t('postFollow')
                    }
                  >
                    <Icon
                      name={followingCreator ? 'account-check-outline' : 'account-plus-outline'}
                      size={14}
                      color={theme.colors.accent.primary}
                    />
                    <ThemedText
                      size={12}
                      weight="medium"
                      style={{ color: theme.colors.accent.primary }}
                    >
                      {followingCreator ? t('postFollowing') : t('postFollow')}
                    </ThemedText>
                  </TouchableOpacity>

                  {/* ⋮ menu trigger */}
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      setMenuVisible(v => !v);
                    }}
                    activeOpacity={0.7}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    style={[
                      styles.menuButton,
                      { backgroundColor: menuVisible ? theme.colors.accent.primary + '22' : hexToRgba(theme.colors.border.default, 0.25) },
                    ]}
                    testID="user-profile-more-button"
                    accessibilityRole="button"
                    accessibilityLabel={t('moreActions')}
                  >
                    <Icon
                      name="dots-horizontal"
                      size={18}
                      color={theme.colors.text.primary}
                    />
                  </TouchableOpacity>

                  {/* Dropdown menu */}
                  {menuVisible && (
                    <>
                      <TouchableOpacity
                        style={styles.menuBackdrop}
                        activeOpacity={1}
                        onPress={() => setMenuVisible(false)}
                      />
                      <View
                        style={[
                          styles.dropdown,
                          {
                            backgroundColor: theme.colors.background.surface,
                            borderColor: hexToRgba(theme.colors.border.default, 0.4),
                          },
                        ]}
                        testID="user-profile-dropdown"
                      >
                        <TouchableOpacity
                          onPress={handleToggleBlock}
                          activeOpacity={0.7}
                          style={styles.dropdownItem}
                          testID="user-profile-block-button"
                        >
                          <Icon
                            name={blocked ? 'shield-remove-outline' : 'shield-off-outline'}
                            size={16}
                            color={theme.colors.status.error}
                          />
                          <ThemedText
                            size={14}
                            weight="medium"
                            style={{ color: theme.colors.status.error }}
                          >
                            {blocked ? t('unblockUser') : t('blockUser')}
                          </ThemedText>
                        </TouchableOpacity>

                        {/* E7: object-named report entry. Never shown on your own
                            content — this whole block is inside `!isSelf`. */}
                        <TouchableOpacity
                          onPress={() => {
                            hapticLightPress();
                            setMenuVisible(false);
                            setReportVisible(true);
                          }}
                          activeOpacity={0.7}
                          style={styles.dropdownItem}
                          testID="user-profile-report-button"
                        >
                          <Icon name="report-outline" size={16} color={theme.colors.text.secondary} />
                          <ThemedText size={14} weight="medium">
                            {t('social:reportProfile')}
                          </ThemedText>
                        </TouchableOpacity>
                      </View>
                    </>
                  )}
                </View>
              </View>
            )}

            {/* E1: bio clamps to 3 lines with a More/Less toggle when it
                overflows. An absent bio renders NOTHING on another user's
                profile — "No bio yet" is an own-profile-only line. */}
            {bio ? (
              <>
                <ThemedText
                  variant="secondary"
                  size={14}
                  hierarchy="subtext"
                  style={styles.bioText}
                  numberOfLines={bioExpanded ? undefined : 3}
                  onTextLayout={e => {
                    if (!bioExpanded && e.nativeEvent.lines.length > 3) {
                      setBioOverflows(true);
                    }
                  }}
                >
                  {bio}
                </ThemedText>
                {bioOverflows || bioExpanded ? (
                  <TouchableOpacity
                    onPress={() => {
                      hapticLightPress();
                      setBioExpanded(v => !v);
                    }}
                    activeOpacity={0.7}
                    style={styles.bioToggle}
                    testID="user-profile-bio-toggle"
                  >
                    <ThemedText variant="accent" size={12} weight="medium">
                      {bioExpanded ? t('common:showLess') : t('common:showMore')}
                    </ThemedText>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : null}
          </View>

          <ProfileAvatar
            name={resolvedDisplayName}
            uri={avatarUri}
            size={96}
          />
        </View>

        {/* ── Stats row (raw floating text — no card) ── */}
        <View style={styles.statsRow}>
          <View style={styles.statItem}>
            <ThemedText variant="primary" size={18} weight="bold" hierarchy="header">
              {renderStat(followingCount)}
            </ThemedText>
            <ThemedText variant="muted" size={12} hierarchy="caption">
              {t('following')}
            </ThemedText>
          </View>
          <View style={styles.statItem}>
            <ThemedText variant="primary" size={18} weight="bold" hierarchy="header">
              {renderStat(followerCount)}
            </ThemedText>
            <ThemedText variant="muted" size={12} hierarchy="caption">
              {t('followers')}
            </ThemedText>
          </View>
        </View>

        {/* ── Section label ── */}
        <View style={styles.sectionHeader}>
          <ThemedText variant="primary" size={16} weight="bold" hierarchy="header">
            {t('tabPosts')}
          </ThemedText>
        </View>

        {/* ── Public posts ── */}
        <View style={styles.gridContent}>
          {posts.length === 0 ? (
            <ThemedEmptyState
              icon="post-outline"
              title={t('tabPostsEmpty')}
              subtitle={t('tabPostsEmptyHint')}
              compact
              style={styles.gridEmpty}
            />
          ) : (
            <View style={styles.postsFeed}>
              {posts.map(post => {
                const state = postState[post.id] ?? { liked: false, likes: 0, commentCount: 0 };
                return (
                  <PostCard
                    key={post.id}
                    post={post}
                    liked={state.liked}
                    likes={state.likes}
                    commentCount={state.commentCount}
                    onToggleLike={() => handleTogglePostLike(post.id)}
                    onOpenComments={() => handleOpenPostComments(post.id)}
                    showAuthor={false}
                    // E7: never on your own content — this list is another
                    // user's posts, and `isSelf` renders no follow/menu block.
                    onReportPost={
                      isSelf
                        ? undefined
                        : () => {
                            hapticLightPress();
                            setReportTarget({ type: 'post', id: post.id });
                          }
                    }
                  />
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      <PostCommentModal
        visible={commentPostId != null}
        postId={commentPostId}
        onClose={handlePostCommentsClosed}
      />

      {/* E7: one shared report sheet, retargeted by whichever entry opened it. */}
      <ReportSheet
        visible={reportVisible || reportTarget !== null}
        targetType={reportTarget?.type ?? 'profile'}
        targetId={reportTarget?.id ?? userId}
        onClose={() => {
          setReportVisible(false);
          setReportTarget(null);
        }}
        onSubmitted={() => {
          showToast(t('social:reportSuccess'));
        }}
      />
    </ThemedView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 16,
  },
  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingTop: 20,
    paddingHorizontal: 16,
    gap: 16,
  },
  headerInfo: {
    flex: 1,
    gap: 4,
  },
  displayName: {
    textAlign: 'left',
  },
  username: {
    textAlign: 'left',
  },
  followPillWrap: {
    marginTop: 8,
  },
  followRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  followPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  menuButton: {
    width: 30,
    height: 30,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
  },
  dropdown: {
    position: 'absolute',
    top: 34,
    left: 0,
    zIndex: 30,
    minWidth: 150,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 4,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 12,
  },
  dropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  loadingWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
  },
  // ── Stats (floating text, no card) ──
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 20,
    paddingHorizontal: 16,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  // ── Bio ──
  bioText: {
    marginTop: 12,
    lineHeight: 20,
    textAlign: 'left',
  },
  // ── Section ──
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 24,
  },
  gridContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  postsFeed: {
    gap: 16,
    paddingBottom: 24,
  },
  gridEmpty: {
    paddingTop: 24,
  },
  bioToggle: {
    marginTop: 4,
    alignSelf: 'flex-start',
  },
});

export default UserProfileScreen;