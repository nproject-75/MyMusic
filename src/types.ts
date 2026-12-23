/** Core domain types shared across the app. */

export type ID = string;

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
}

export type ThemeMode = 'dark' | 'light' | 'system';

export interface AppSettings {
  theme: ThemeMode;
  sidebarCollapsed: boolean;
  resumeOnStart: boolean;
  confirmBeforeDelete: boolean;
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
