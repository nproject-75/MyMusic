import { albumIdOf, albumKeyOf } from './library';
import { encodeKey } from './utils';
import type { Track } from '../types';

export const artistPath = (name: string) => `/artists/${encodeKey(name.trim())}`;
export const artistPathByName = artistPath;
export const albumPath = (track: Pick<Track, 'album' | 'albumArtist' | 'artist'>) => `/albums/${albumIdOf(albumKeyOf(track as Track))}`;
export const albumPathForKey = (key: string) => `/albums/${albumIdOf(key)}`;
export const playlistPath = (id: string) => `/playlists/${id}`;
