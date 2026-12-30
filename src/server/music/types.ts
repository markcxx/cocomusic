/**
 * Platform-neutral catalog shapes returned by /api/music/*. Each provider
 * (netease, qq, kugou, kugou-lite) maps its own payloads into these.
 */
export type CatalogSource = 'netease' | 'qq' | 'kugou' | 'kugou-lite';
export type Trend = 'up' | 'down' | 'same' | 'new';

export interface CatalogTrack {
  id: string;
  source: CatalogSource;
  title: string;
  artist: string;
  /** Individual artists, for linking. */
  artists?: Array<{ id: string; name: string }>;
  album?: string;
  albumId?: string;
  cover?: string;
  /** Seconds. */
  duration?: number;
  /** Track requires a paid membership upstream (informational only). */
  vip?: boolean;
}

export interface CatalogPlaylist {
  id: string;
  source: CatalogSource;
  name: string;
  cover?: string;
  trackCount?: number;
  playCount?: number;
  creator?: string;
  /** Short tag such as a category or recommendation reason. */
  tag?: string;
}

export interface CatalogAlbum {
  id: string;
  source: CatalogSource;
  name: string;
  artist: string;
  cover?: string;
  trackCount?: number;
  /** Epoch milliseconds. */
  publishTime?: number;
}

export interface CatalogArtist {
  id: string;
  source: CatalogSource;
  name: string;
  avatar?: string;
  alias?: string;
  songCount?: number;
  albumCount?: number;
}

export interface CatalogChart {
  id: string;
  source: CatalogSource;
  name: string;
  updateLabel?: string;
  cover?: string;
  /** `trend` is present only when the platform reports rank movement. */
  entries: Array<{ rank: number; track: CatalogTrack; trend?: Trend }>;
}

export interface CategoryGroup {
  id: string;
  label: string;
  options: string[];
}

/** 'hot' pages by offset; 'quality' (curated) pages by an opaque cursor. */
export type PlaylistOrder = 'hot' | 'quality';

export interface PlaylistPage {
  items: CatalogPlaylist[];
  total: number;
  hasMore: boolean;
  /** Pass back as `cursor` to fetch the next page. */
  cursor?: string;
}

export type HomeRecommendationCard = { title: string; cover?: string; subtitle?: string } & (
  | { kind: 'radio'; tracks: CatalogTrack[] }
  | { kind: 'playlist'; id: string }
  | { kind: 'daily' }
  | { kind: 'companion' }
);

export interface HomeFeatured {
  recommendationCards?: HomeRecommendationCard[];
  dailySongs?: boolean;
  dailyPlaylists?: boolean;
  playlists: CatalogPlaylist[];
  tracks: CatalogTrack[];
  charts: CatalogChart[];
}

/** Header of a playlist or album detail page. */
export interface CollectionInfo {
  kind: 'playlist' | 'album';
  id: string;
  source: CatalogSource;
  name: string;
  cover?: string;
  description?: string;
  /** Playlist creator or album artist. */
  owner?: { name: string; avatar?: string };
  tags?: string[];
  trackCount: number;
  playCount?: number;
  subscribedCount?: number;
  /** Epoch ms: playlist creation or album release. */
  createdAt?: number;
  updatedAt?: number;
  /** Album label / publisher. */
  company?: string;
}

export interface CollectionDetail {
  info: CollectionInfo;
  tracks: CatalogTrack[];
  offset: number;
  /** Offset to request next; unavailable tracks can still consume upstream slots. */
  nextOffset?: number;
  hasMore: boolean;
}

export type SearchType = 'song' | 'playlist' | 'album' | 'artist';

export type SearchResult =
  | { type: 'song'; items: CatalogTrack[]; total: number; hasMore: boolean }
  | { type: 'playlist'; items: CatalogPlaylist[]; total: number; hasMore: boolean }
  | { type: 'album'; items: CatalogAlbum[]; total: number; hasMore: boolean }
  | { type: 'artist'; items: CatalogArtist[]; total: number; hasMore: boolean };

/** Grouped type-ahead matches for a partial keyword. */
export interface SearchSuggestion {
  keywords: string[];
  songs: CatalogTrack[];
  artists: CatalogArtist[];
  albums: CatalogAlbum[];
  playlists: CatalogPlaylist[];
}

export interface HotSearch {
  keyword: string;
  score?: number;
  /** Optional one-line note shown under the keyword. */
  note?: string;
  /** Upstream marks: hot/new/up. */
  badge?: 'hot' | 'new' | 'up';
}

export interface SearchDiscovery {
  /** Placeholder keyword shown in the empty search box. */
  placeholder?: string;
  hot: HotSearch[];
}

/* ───────────── Playback, lyrics, comments ───────────── */

/** A playable stream for one song. URLs are short-lived; fetch right before playing. */
export interface SongSource {
  id: string;
  url: string;
  /** Bits per second. */
  bitrate?: number;
  /** Platform quality label, e.g. standard / exhigh / lossless. */
  level?: string;
  /**
   * Present when only a preview clip is available (e.g. VIP songs when not entitled).
   * Seconds within the full song; the stream itself starts at `start`.
   */
  trial?: { start: number; end: number };
  /** When provided, the expected size of the platform's preview in bytes. */
  trialBytes?: number;
  /** Duration of the full recording in seconds when independently verified. */
  duration?: number;
  /** Audio extension reported by the platform when the URL is opaque. */
  format?: string;
  /** Chorus / climax highlight segment (seconds within the full song), when reported upstream. */
  chorus?: { start: number; end: number };
}

/** Private grant checks stay in the server process and out of the job history. */
export interface DownloadSource extends SongSource {
  expectedBytes?: number;
  assertAccount?: () => void;
}

export interface LyricLine {
  /** Seconds from the start of the song. */
  time: number;
  text: string;
  /** Translated line at the same timestamp, when the platform has one. */
  translation?: string;
  /** Word timing (seconds, absolute) when the platform has word-by-word lyrics (Kugou KRC, NetEase YRC). */
  words?: LyricWord[];
}

export interface LyricWord {
  start: number;
  end: number;
  text: string;
}

export interface Lyrics {
  lines: LyricLine[];
  /** False when the platform only has unsynced text (lines then carry time 0). */
  synced: boolean;
  /** Instrumental track: upstream marks it as having no lyrics. */
  instrumental?: boolean;
}

export interface SongStats {
  /** How many users liked (red-hearted) the song. */
  likeCount?: number;
  commentCount?: number;
}

export type CommentSort = 'recommend' | 'hot' | 'latest';
/** What a comment thread belongs to. */
export type CommentTarget = 'song' | 'playlist' | 'album';

export interface SongComment {
  id: string;
  content: string;
  /** Epoch ms. */
  time: number;
  likedCount: number;
  replyCount?: number;
  /** Poster's IP region as reported upstream. */
  location?: string;
  user: { id: string; nickname: string; avatar?: string; vip?: boolean };
  /** The comment this one replies to. */
  replyTo?: { nickname: string; content: string };
  /** The signed-in user liked this comment. */
  liked?: boolean;
  /** Posted by the signed-in user. */
  mine?: boolean;
  /** Opaque upstream context that opening this comment's replies needs (Kugou's sub-thread id). */
  floor?: string;
}

export interface CommentPage {
  items: SongComment[];
  total: number;
  hasMore: boolean;
  /** Opaque; pass back to fetch the next page. */
  cursor?: string;
}

/** Stream quality request. Higher levels need the matching membership; upstream falls back silently. */
export type AudioQuality = 'standard' | 'higher' | 'exhigh' | 'lossless' | 'hires';
export const AUDIO_QUALITIES: AudioQuality[] = ['standard', 'higher', 'exhigh', 'lossless', 'hires'];

export interface CatalogProvider {
  source: CatalogSource;
  songSource(id: string, quality?: AudioQuality): Promise<SongSource>;
  /** Dedicated download entitlement endpoint, when the platform exposes one. */
  downloadSource?(id: string, quality?: AudioQuality): Promise<SongSource>;
  /** Optional, explicitly selected member listening source with a fixed quality. */
  listeningSource?(id: string): Promise<DownloadSource>;
  lyrics(id: string): Promise<Lyrics>;
  songStats(id: string): Promise<SongStats>;
  comments(id: string, sort: CommentSort, cursor: string | undefined, limit: number, target?: CommentTarget): Promise<CommentPage>;
  /** Replies under one comment (楼层). `floor` is the comment's own `floor` field. */
  commentReplies?(target: CommentTarget, id: string, commentId: string, floor: string | undefined, cursor: string | undefined, limit: number): Promise<CommentPage>;
  /** Writing needs the platform's login; see COMMENT_FEATURES for what each platform offers. */
  commentActions?: CommentActions;
  featured(): Promise<HomeFeatured>;
  personalFm?(): Promise<CatalogTrack[]>;
  dailySongs(): Promise<{ tracks: CatalogTrack[] }>;
  newReleases(): Promise<{ tracks: CatalogTrack[]; albums: CatalogAlbum[] }>;
  artists(limit: number): Promise<CatalogArtist[]>;
  charts(limit: number): Promise<CatalogChart[]>;
  categories(): Promise<CategoryGroup[]>;
  playlists(query: { category: string; order: PlaylistOrder; cursor?: string; limit: number }): Promise<PlaylistPage>;
  playlistDetail(id: string, offset: number, limit: number): Promise<CollectionDetail>;
  /** Full playlist, ordered by collection time before pagination (excludes numeric chart IDs on Kugou). */
  playlistByCollectionTime?(id: string): Promise<CollectionDetail>;
  albumDetail(id: string): Promise<CollectionDetail>;
  search(keyword: string, type: SearchType, offset: number, limit: number): Promise<SearchResult>;
  bestMatch(keyword: string): Promise<BestMatch>;
  artistInfo(id: string): Promise<ArtistInfo>;
  artistBiography?(id: string): Promise<ArtistBiography>;
  artistSongs(id: string, offset: number, limit: number): Promise<{ items: CatalogTrack[]; total: number; hasMore: boolean }>;
  artistAlbums(id: string, offset: number, limit: number): Promise<{ items: CatalogAlbum[]; total: number; hasMore: boolean }>;
  /** Present when the platform supports accounts. */
  account?: AccountProvider;
  suggest(keyword: string): Promise<SearchSuggestion>;
  searchDiscovery(): Promise<SearchDiscovery>;
}

export interface CommentActions {
  /** New comment, or a reply when `replyTo` is a comment id. Resolves the posted comment when upstream returns it. */
  post(target: CommentTarget, id: string, content: string, replyTo?: string): Promise<SongComment | undefined>;
  remove(target: CommentTarget, id: string, commentId: string): Promise<void>;
  like?(target: CommentTarget, id: string, commentId: string, like: boolean): Promise<void>;
}

export interface ArtistBiography {
  brief: string;
  sections: Array<{ title: string; text: string }>;
}

export interface ArtistInfo {
  id: string;
  source: CatalogSource;
  name: string;
  avatar?: string;
  /** Wide banner image when available. */
  cover?: string;
  alias: string[];
  /** e.g. 歌手、作词、作曲 */
  identity?: string;
  description?: string;
  songCount?: number;
  albumCount?: number;
}

/* ───────────── Account (requires login) ───────────── */

export interface UserProfile {
  id: string;
  source: CatalogSource;
  nickname: string;
  avatar?: string;
  /** Upstream VIP level; 0 when none. */
  vipType?: number;
}

export interface UserPlaylist extends CatalogPlaylist {
  /** True for playlists the user created (incl. 我喜欢的音乐); false for subscribed ones. */
  own: boolean;
  /** The user's "我喜欢的音乐" playlist. */
  liked?: boolean;
  privacy?: 'public' | 'private';
}

/** Everything worth showing on the account card. Fields are absent when upstream hides them. */
export interface UserDetail extends UserProfile {
  /** Wide banner behind the card header. */
  background?: string;
  signature?: string;
  /** Platform level (NetEase: 1–10). */
  level?: number;
  /** Songs the user has listened to in total. */
  listenSongs?: number;
  /** Days since the account was created. */
  accountDays?: number;
  /** Epoch ms of account creation. */
  createdAt?: number;
  gender?: 'male' | 'female';
  /** Age group label derived from birthday, e.g. 00后. */
  ageGroup?: string;
  /** Zodiac sign from birthday, e.g. 双子座. */
  zodiac?: string;
  /** Region name, e.g. 广东 深圳. */
  region?: string;
  follows?: number;
  followers?: number;
  events?: number;
  /** Playlists the user created. */
  playlists?: number;
  /** Subscribed playlists / albums / artists / MVs (requires login). */
  collections?: { playlists?: number; albums?: number; artists?: number; mvs?: number };
  /** Official verification label, e.g. 网易音乐人. */
  verified?: string;
  /** Public profile page on the platform. */
  url?: string;
}

export type QrLoginState =
  | { status: 'waiting' }
  | { status: 'scanned'; nickname?: string; avatar?: string }
  | { status: 'expired' }
  | { status: 'success'; profile: UserProfile };

export interface AccountProvider {
  /**
   * New QR login. Either `url` (encoded into a QR locally) or `image` (a data:
   * URL the platform rendered itself, e.g. QQ's ptlogin QR) is provided.
   */
  qrCreate(): Promise<{ key: string; url: string; image?: string }>;
  qrCheck(key: string): Promise<QrLoginState>;
  /**
   * Current profile, or null when logged out. Also verifies the stored login is
   * still accepted (renewing it where the platform allows); a rejected login is
   * cleared with `session.clear(source, { expired: true })`.
   */
  profile(verifiedOnly?: boolean): Promise<UserProfile | null>;
  /** Rich profile of the logged-in user for the account card. */
  detail(): Promise<UserDetail>;
  logout(): Promise<void>;
  likedIds(): Promise<string[]>;
  likeSong(id: string, like: boolean, title?: string): Promise<void>;
  userPlaylists(): Promise<UserPlaylist[]>;
  subscribePlaylist(id: string, subscribe: boolean): Promise<void>;
  createPlaylist(name: string, privacy: 'public' | 'private'): Promise<UserPlaylist>;
  deletePlaylist(id: string): Promise<void>;
  renamePlaylist(id: string, name: string): Promise<void>;
  editPlaylistTracks(playlistId: string, trackIds: string[], op: 'add' | 'del'): Promise<void>;
}

/** Top-of-results highlight when the keyword clearly names an artist/album/playlist. */
export interface BestMatch {
  artist?: CatalogArtist;
  album?: CatalogAlbum;
  playlist?: CatalogPlaylist;
}
