/** Core domain types shared across the app. */

export type ID = string;

/** Where a track in the unified library lives (see lib/trackRef.ts). */
export type TrackSource = 'local' | 'cloud';

/** A track's metadata. Artwork is stored as a small compressed blob. */
export interface Track {
  id: ID;
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  trackNo?: number;
  discNo?: number;
  year?: number;
  genre?: string;
  /** Duration in seconds. */
  duration: number;
  mimeType: string;
  fileName: string;
  fileSize: number;
  /** Content fingerprint used for duplicate detection. */
  fingerprint: string;
  artwork?: Blob;
  /** Hex colours sampled from the artwork, used for ambient gradients. */
  accent?: string;
  accentAlt?: string;
  lyrics?: string;
  favorite: boolean;
  playCount: number;
  lastPlayedAt?: number;
  addedAt: number;
  updatedAt: number;
  /**
   * Unified-library provenance (Phase 4). Set by LibraryProvider's merge
   * (and the cloud adapter); absent on raw Dexie rows, where it is derived
   * from the `local:`/`cloud:` id prefix.
   */
  source?: TrackSource;
  /**
   * Deduped entries only: a local track whose fingerprint matches a cloud
   * track keeps its local id/blob and points back here (`cloud:<uuid>`).
   */
  cloudRef?: string;
  /** Deduped entries only: the cloud song also plays from the local blob offline. */
  availableOffline?: boolean;
  /**
   * Public-catalogue tracks only: the `music` bucket object key, so the
   * playback resolver can build the public-read stream URL directly.
   */
  storagePath?: string;
  /** Cloud tracks only: downloaded into the device audio cache (Phase 7). */
  offlineReady?: boolean;
  /** Cloud tracks only: public artwork object URL, when the row has artwork. */
  artworkUrl?: string;
}

/** Audio payloads live in a separate table so the UI never loads them in bulk. */
export interface AudioFileRow {
  id: ID;
  blob: Blob;
}

export interface Playlist {
  id: ID;
  name: string;
  description?: string;
  trackIds: ID[];
  createdAt: number;
  updatedAt: number;
}

export interface PlayRecord {
  id?: number;
  trackId: ID;
  playedAt: number;
  /** Set by the sync layer once this play exists in listening_history. */
  synced?: boolean;
}

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  theme: ThemeMode;
  sidebarCollapsed: boolean;
  resumeOnStart: boolean;
  confirmBeforeDelete: boolean;
  /** Cap (MB) for downloaded cloud audio in the offline cache (Phase 7). */
  offlineAudioCapMb: number;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface QueueOrigin {
  label: string;
  href?: string;
}

/** A virtual album assembled from tracks sharing album + album artist. */
export interface AlbumGroup {
  id: string;
  key: string;
  title: string;
  artist: string;
  year?: number;
  tracks: Track[];
  artwork?: Blob;
  accent?: string;
  accentAlt?: string;
  duration: number;
  addedAt: number;
}

export interface ArtistGroup {
  id: string;
  name: string;
  tracks: Track[];
  albums: AlbumGroup[];
  artwork?: Blob;
  accent?: string;
  accentAlt?: string;
  duration: number;
}

export type ImportStatus = 'queued' | 'reading' | 'metadata' | 'saving' | 'imported' | 'duplicate' | 'error';

export interface ImportItem {
  id: string;
  fileName: string;
  size: number;
  status: ImportStatus;
  message?: string;
  trackId?: string;
  title?: string;
  artist?: string;
  progress: number;
}

export interface ImportSummary {
  imported: number;
  duplicates: number;
  failed: number;
  items: ImportItem[];
}

export interface ParsedTags {
  title?: string;
  artist?: string;
  album?: string;
  albumArtist?: string;
  trackNo?: number;
  discNo?: number;
  year?: number;
  genre?: string;
  duration?: number;
  artwork?: Blob;
}

export interface BackupFile {
  app: 'mymusic';
  version: 1;
  exportedAt: number;
  tracks: Omit<Track, 'artwork'>[];
  playlists: Playlist[];
  settings?: Partial<AppSettings>;
  stats?: {
    plays: number;
  };
}
