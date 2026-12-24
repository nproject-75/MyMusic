import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useObjectUrl } from '../lib/objectUrl';
import { loadPlayerPrefs, savePlayerPrefs } from '../lib/playerPrefs';
import {
  advance,
  appendToQueue,
  createEmptyQueue,
  filterMissing,
  insertNext,
  jumpTo,
  moveInQueue,
  removeAt,
  rewind,
  setRepeat,
  setShuffle,
  startQueue,
  type QueueState,
} from '../lib/queue';
import { fromCloudTrackId, isCloudTrackId } from '../lib/cloud/adapter';
import { getCachedCloudAudio } from '../lib/offlineCache';
import { resolvePlayableUrl, type PlaybackResolverDeps } from '../lib/playbackResolver';
import { useCloudOptional } from './CloudProvider';
import { clamp } from '../lib/utils';
import type { QueueOrigin, RepeatMode, Track } from '../types';
import { useLibrary } from './LibraryProvider';
import { useSettings } from './SettingsProvider';
import { useUI } from './UIProvider';

export type SleepMode = 'off' | 'timer' | 'end-of-track';

interface SleepState {
  mode: SleepMode;
  endsAt?: number;
}

interface PlayerContextValue {
  currentTrack: Track | null;
  currentTrackId: string | null;
  isPlaying: boolean;
  isBuffering: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  queue: string[];
  queueIndex: number;
  queueTracks: Track[];
  origin: QueueOrigin | null;
  error: string | null;
  sleep: SleepState;
  sleepRemaining: number | null;
  analyser: AnalyserNode | null;
  visualizerEnabled: boolean;
  enableVisualizer: () => void;

  playQueue: (trackIds: string[], startIndex?: number, origin?: QueueOrigin) => void;
  playTrack: (track: Track, context?: Track[], origin?: QueueOrigin) => void;
  toggle: () => void;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  addToQueue: (trackIds: string[] | string) => void;
  playNext: (trackIds: string[] | string) => void;
  removeFromQueue: (index: number) => void;
  moveQueueItem: (from: number, to: number) => void;
  jumpToQueue: (index: number) => void;
  clearQueue: () => void;
  stop: () => void;
  setSleepTimer: (value: number | 'end-of-track' | null) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

const asArray = (value: string[] | string) => (Array.isArray(value) ? value : [value]);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { tracksById: localTracksById, loading, logPlay } = useLibrary();
  const cloud = useCloudOptional();
  const cloudReady = cloud?.ready ?? false;
  const tracksById = useMemo(() => {
    if (!cloud || cloud.tracksById.size === 0) return localTracksById;
    const merged = new Map(localTracksById);
    for (const [key, track] of cloud.tracksById) {
      if (!merged.has(key)) merged.set(key, track);
    }
    return merged;
  }, [localTracksById, cloud?.tracksById]);
  const { settings, ready: settingsReady } = useSettings();
  const { toast } = useUI();

  const audioRef = useRef<HTMLAudioElement | null>(null);
  // Release callback for the currently resolved source (Phase 5 resolver);
  // releasing a local entry revokes its object URL at zero refs.
  const releaseUrlRef = useRef<(() => void) | null>(null);
  const releaseCurrentUrl = useCallback(() => {
    const release = releaseUrlRef.current;
    releaseUrlRef.current = null;
    release?.();
  }, []);
  const currentIdRef = useRef<string | null>(null);
  const shouldPlayRef = useRef(false);
  const loggedRef = useRef<string | null>(null);
  const listenedRef = useRef(0);
  const lastTimeRef = useRef(0);
  const loadedIdRef = useRef<string | null>(null);
  const cloudTimerRef = useRef<number | null>(null);
  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;
  const restoredPositionRef = useRef(0);
  const restoredRef = useRef(false);
  const volumeRef = useRef(0.85);
  const mutedRef = useRef(false);
  const currentTimeRef = useRef(0);

  const [initialPrefs] = useState(() => loadPlayerPrefs());
  const [restoreSettled, setRestoreSettled] = useState(false);
  const queueRef = useRef<QueueState>(
    createEmptyQueue(initialPrefs?.shuffle ?? false, initialPrefs?.repeat ?? 'off'),
  );

  const [queueState, setQueueState] = useState<QueueState>(() =>
    createEmptyQueue(initialPrefs?.shuffle ?? false, initialPrefs?.repeat ?? 'off'),
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(() => clamp(initialPrefs?.volume ?? 0.85, 0, 1));
  const [muted, setMuted] = useState(initialPrefs?.muted ?? false);
  const [origin, setOrigin] = useState<QueueOrigin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sleep, setSleep] = useState<SleepState>({ mode: 'off' });
  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);

  const currentId = queueState.index >= 0 ? (queueState.queue[queueState.index] ?? null) : null;
  const currentTrack = currentId ? (tracksById.get(currentId) ?? null) : null;
  const artworkUrl = useObjectUrl(currentTrack?.artwork ?? null);

  currentIdRef.current = currentId;
  volumeRef.current = volume;
  mutedRef.current = muted;
  currentTimeRef.current = currentTime;

  const commitQueue = useCallback((next: QueueState) => {
    queueRef.current = next;
    setQueueState(next);
  }, []);

  const notifyPlaybackError = useCallback(
    (message: string) => {
      setError(message);
      setIsPlaying(false);
      setSleep((current) => (current.mode === 'end-of-track' ? { mode: 'off' } : current));
      toast({
        variant: 'error',
        title: currentTrack ? `Couldn't play “${currentTrack.title}”` : 'Playback failed',
        description: message,
      });
    },
    [currentTrack, toast],
  );

  /* ---------------------------------------------------------------- */
  /* Queue progression                                                */
  /* ---------------------------------------------------------------- */
  const flushCloudHistoryRef = useRef<(force?: boolean) => void>(() => undefined);
  flushCloudHistoryRef.current = (force = false) => {
    const id = currentIdRef.current;
    if (!id || !isCloudTrackId(id)) return;
    const uuid = fromCloudTrackId(id);
    const seconds = listenedRef.current;
    listenedRef.current = 0;
    if (!uuid) return;
    if (seconds >= 30 || force) cloudRef.current?.logCloudPlay(uuid, seconds);
  };
  const handleEndedRef = useRef<() => void>(() => undefined);
  handleEndedRef.current = () => {
    flushCloudHistoryRef.current(true);
    const audio = audioRef.current;
    if (sleep.mode === 'end-of-track') {
      audio?.pause();
      setSleep({ mode: 'off' });
      toast({ title: 'Sleep timer ended', description: 'Playback paused at the end of the track.' });
      return;
    }
    const result = advance(queueRef.current, { auto: true });
    if (result.action === 'repeat-current') {
      if (audio) {
        audio.currentTime = 0;
        setCurrentTime(0);
        void audio.play().catch(() => undefined);
      }
      loggedRef.current = null;
      return;
    }
    if (result.action === 'stop') {
      setIsPlaying(false);
      return;
    }
    shouldPlayRef.current = true;
    // A one-track queue with repeat-all resolves to the same track: restart it.
    if (result.state.queue[result.state.index] === currentIdRef.current) {
      if (audio) {
        audio.currentTime = 0;
        setCurrentTime(0);
        void audio.play().catch(() => undefined);
      }
      loggedRef.current = null;
      return;
    }
    commitQueue(result.state);
  };

  /* ---------------------------------------------------------------- */
  /* Audio element lifecycle                                          */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'auto';
    audio.volume = volumeRef.current;
    audio.muted = mutedRef.current;
    // Keeping the element in the DOM helps mobile browsers and makes playback
    // state inspectable from devtools.
    audio.setAttribute('data-mymusic-player', 'true');
    audio.style.display = 'none';
    document.body.appendChild(audio);
    audioRef.current = audio;

    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
      const id = currentIdRef.current;
      if (id && loggedRef.current !== id) {
        loggedRef.current = id;
        if (!isCloudTrackId(id)) void logPlay(id);
      }
    };
    const onPause = () => setIsPlaying(false);
    const onWaiting = () => setIsBuffering(true);
    const onCanPlay = () => setIsBuffering(false);
    const onTimeUpdate = () => {
      const delta = audio.currentTime - lastTimeRef.current;
      if (delta > 0 && delta < 5) listenedRef.current += delta;
      lastTimeRef.current = audio.currentTime;
      setCurrentTime(audio.currentTime);
    };
    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
      if (restoredPositionRef.current > 0) {
        const target = Math.min(restoredPositionRef.current, Math.max(0, (audio.duration || 0) - 1));
        if (Number.isFinite(target) && target > 0) {
          audio.currentTime = target;
          setCurrentTime(target);
        }
        restoredPositionRef.current = 0;
      }
      setIsBuffering(false);
    };
    const onError = () => {
      const code = audio.error?.code;
      const failedId = currentIdRef.current;
      const failedIsCloud = failedId ? isCloudTrackId(failedId) : false;
      const message =
        code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? "This file's format isn't supported by your browser."
          : code === MediaError.MEDIA_ERR_DECODE
            ? 'The audio data appears to be corrupted.'
            : code === MediaError.MEDIA_ERR_NETWORK
              ? failedIsCloud
                ? 'The cloud stream was interrupted. Check your connection and try again.'
                : 'The audio file could not be loaded.'
              : failedIsCloud
                ? 'This cloud song could not be loaded. It may have been unshared or deleted.'
                : 'The audio file could not be loaded.';
      setIsPlaying(false);
      setIsBuffering(false);
      setError(message);
      toast({
        variant: 'error',
        title: 'Playback problem',
        description: message,
        action: { label: 'Skip track', onClick: () => handleEndedRef.current() },
      });
    };
    const onEnded = () => handleEndedRef.current();

    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('canplay', onCanPlay);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMetadata);
    audio.addEventListener('error', onError);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('canplay', onCanPlay);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMetadata);
      audio.removeEventListener('error', onError);
      audio.removeEventListener('ended', onEnded);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audio.remove();
      releaseCurrentUrl();
      audioContextRef.current?.close().catch(() => undefined);
      audioContextRef.current = null;
    };
    // The element is created once; state is read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------------------------------------------------------- */
  /* Load the current track                                           */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (!currentId) {
      loadedIdRef.current = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      releaseCurrentUrl();
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      setError(null);
      return;
    }

    let cancelled = false;
    const cloudUuid = fromCloudTrackId(currentId);
    // Avoid reloading the same source when the effect re-runs because
    // cloud readiness flipped while a local track is playing.
    if (loadedIdRef.current === currentId && audio.src) return;
    if (cloudUuid && !cloudReady) return; // waits; effect re-runs when ready

    const trackForLoad = currentTrack;
    if (!trackForLoad) {
      setIsBuffering(false);
      notifyPlaybackError('This song is no longer in your library.');
      return;
    }

    setError(null);
    setIsBuffering(true);
    setCurrentTime(0);
    setDuration(currentTrack?.duration ?? 0);
    loggedRef.current = null;
    listenedRef.current = 0;
    lastTimeRef.current = 0;

    const clearCloudTimer = () => {
      if (cloudTimerRef.current !== null) {
        window.clearTimeout(cloudTimerRef.current);
        cloudTimerRef.current = null;
      }
    };

    const startPlayback = async () => {
      if (shouldPlayRef.current) {
        try {
          await audio.play();
        } catch (playError) {
          setIsPlaying(false);
          setIsBuffering(false);
          if (playError instanceof DOMException && playError.name === 'NotAllowedError') {
            setError('Your browser blocked autoplay. Press play to start listening.');
          } else {
            notifyPlaybackError('The browser could not start playback for this file.');
          }
        }
      } else {
        setIsBuffering(false);
      }
    };

    const buildResolverDeps = (): PlaybackResolverDeps => {
      const active = cloudRef.current;
      return {
        storageBaseUrl: active?.client?.storageBaseUrl ?? null,
        resolveCloudUrl: active ? (uuid) => active.resolvePlaybackUrl(uuid) : undefined,
        invalidateCloudUrl: active ? (uuid) => active.invalidatePlayback(uuid) : undefined,
        getCachedAudio: active?.client
          ? (track) => getCachedCloudAudio(track, active.client!.storageBaseUrl)
          : undefined,
      };
    };

    const scheduleCloudRefresh = (expiresAt: number) => {
      clearCloudTimer();
      const delay = Math.max(1000, expiresAt - Date.now() - 15_000);
      cloudTimerRef.current = window.setTimeout(() => {
        void (async () => {
          if (cancelled) return;
          try {
            const fresh = await resolvePlayableUrl(trackForLoad, buildResolverDeps());
            if (cancelled) {
              fresh.release();
              return;
            }
            const wasPlaying = !audio.paused;
            restoredPositionRef.current = audio.currentTime > 0 ? audio.currentTime : 0;
            const previousRelease = releaseUrlRef.current;
            releaseUrlRef.current = fresh.release;
            audio.src = fresh.url;
            audio.load();
            previousRelease?.();
            if (fresh.expiresAt) scheduleCloudRefresh(fresh.expiresAt);
            if (wasPlaying) void audio.play().catch(() => undefined);
          } catch {
            /* the audio error handler surfaces persistent failures */
          }
        })();
      }, delay);
    };

    void (async () => {
      try {
        const entry = await resolvePlayableUrl(trackForLoad, buildResolverDeps());
        if (cancelled) {
          entry.release();
          return;
        }
        // Stream cloud sources lazily: fetch metadata only until playback
        // needs more — never prefetch the whole file. Local blobs are
        // already on disk, so 'auto' costs nothing there.
        audio.preload = entry.kind === 'cloud' ? 'metadata' : 'auto';
        const previousRelease = releaseUrlRef.current;
        releaseUrlRef.current = entry.release;
        loadedIdRef.current = currentId;
        audio.src = entry.url;
        audio.load();
        previousRelease?.();
        if (entry.kind === 'cloud' && entry.expiresAt) scheduleCloudRefresh(entry.expiresAt);
        await startPlayback();
      } catch (error) {
        if (!cancelled) {
          setIsBuffering(false);
          notifyPlaybackError(
            error instanceof Error
              ? error.message
              : cloudUuid
                ? 'This cloud song could not be loaded. It may have been unshared or deleted.'
                : 'This file could not be read from storage.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      clearCloudTimer();
      flushCloudHistoryRef.current();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, cloudReady]);

  /* ---------------------------------------------------------------- */
  /* Volume                                                           */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = clamp(volume, 0, 1);
    audio.muted = muted;
  }, [volume, muted]);

  /* ---------------------------------------------------------------- */
  /* Restore the previous session                                     */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (loading || !settingsReady || restoredRef.current) return;
    restoredRef.current = true;
    setRestoreSettled(true);
    const prefs = initialPrefs;
    if (!prefs || !settings.resumeOnStart || prefs.queue.length === 0) return;
    const existingIds = new Set(tracksById.keys());
    const validQueue = prefs.queue.filter((id) => existingIds.has(id));
    if (validQueue.length === 0) return;
    const previousTrackId = prefs.queue[prefs.index];
    const startIndex = Math.max(0, validQueue.indexOf(previousTrackId ?? ''));
    shouldPlayRef.current = false;
    restoredPositionRef.current = prefs.position;
    commitQueue(startQueue(validQueue, startIndex, { shuffle: prefs.shuffle, repeat: prefs.repeat }));
  }, [loading, settingsReady, tracksById, settings.resumeOnStart, commitQueue, initialPrefs]);

  /* ---------------------------------------------------------------- */
  /* Keep queue in sync with deletions                                */
  /* ---------------------------------------------------------------- */
  useEffect(() => {
    if (loading || queueState.queue.length === 0) return;
    if (!cloudReady && queueState.queue.some((id) => isCloudTrackId(id))) return;
    const existing = new Set(tracksById.keys());
    if (queueState.queue.some((id) => !existing.has(id))) {
      commitQueue(filterMissing(queueRef.current, existing));
    }
  }, [tracksById, loading, queueState.queue, commitQueue]);

  /* ---------------------------------------------------------------- */
  /* Persist player session                                           */
  /* ---------------------------------------------------------------- */
  const persist = useCallback(() => {
    savePlayerPrefs({
      queue: queueRef.current.queue.slice(0, 300),
      index: queueRef.current.index,
      position: currentTimeRef.current,
      volume: volumeRef.current,
      muted: mutedRef.current,
      shuffle: queueRef.current.shuffle,
      repeat: queueRef.current.repeat,
    });
  }, []);

  useEffect(() => {
    // Never write an empty session over the restored one before it is applied.
    if (!restoreSettled) return;
    const timer = window.setTimeout(persist, 400);
    return () => window.clearTimeout(timer);
  }, [queueState, volume, muted, isPlaying, persist, restoreSettled]);

  useEffect(() => {
    const onHide = () => {
      if (!restoreSettled) return;
      persist();
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
    };
  }, [persist, restoreSettled]);

  /* ---------------------------------------------------------------- */
  /* Actions                                                          */
  /* ---------------------------------------------------------------- */
  const playQueue = useCallback(
    (trackIds: string[], startIndex = 0, queueOrigin?: QueueOrigin) => {
      const desired = trackIds[startIndex];
      const valid = trackIds.filter((id) => tracksById.has(id));
      if (valid.length === 0) {
        toast({ variant: 'error', title: 'Nothing to play', description: 'Those songs are no longer in your library.' });
        return;
      }
      const index = Math.max(0, valid.indexOf(desired));
      shouldPlayRef.current = true;
      setOrigin(queueOrigin ?? null);
      if (currentIdRef.current === desired) {
        const audio = audioRef.current;
        if (audio?.src) {
          audio.currentTime = 0;
          setCurrentTime(0);
          void audio.play().catch(() => undefined);
          return;
        }
      }
      commitQueue(startQueue(valid, index, { shuffle: queueRef.current.shuffle, repeat: queueRef.current.repeat }));
    },
    [commitQueue, toast, tracksById],
  );

  const playTrack = useCallback(
    (track: Track, context?: Track[], queueOrigin?: QueueOrigin) => {
      if (context && context.length > 0) {
        const index = context.findIndex((entry) => entry.id === track.id);
        playQueue(
          context.map((entry) => entry.id),
          index >= 0 ? index : 0,
          queueOrigin,
        );
      } else {
        playQueue([track.id], 0, queueOrigin);
      }
    },
    [playQueue],
  );

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audio.src) return;
    shouldPlayRef.current = true;
    void audio.play().catch(() => {
      setError('Your browser blocked playback. Press play again to start.');
    });
  }, []);

  const pause = useCallback(() => {
    shouldPlayRef.current = false;
    audioRef.current?.pause();
  }, []);

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentId) return;
    if (audio.paused) play();
    else pause();
  }, [currentId, play, pause]);

  const next = useCallback(() => {
    const audio = audioRef.current;
    shouldPlayRef.current = audio ? !audio.paused : false;
    const result = advance(queueRef.current, { auto: false });
    if (result.action === 'stop') {
      if (audio && !audio.paused) audio.pause();
      return;
    }
    commitQueue(result.state);
  }, [commitQueue]);

  const previous = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const wasPlaying = !audio.paused;
    const result = rewind(queueRef.current);
    if (result.changed) {
      shouldPlayRef.current = wasPlaying;
      commitQueue(result.state);
    } else {
      audio.currentTime = 0;
      setCurrentTime(0);
    }
  }, [commitQueue]);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const max = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    const target = clamp(seconds, 0, Math.max(0, max - 0.05));
    audio.currentTime = target;
    setCurrentTime(target);
  }, [duration]);

  const setVolume = useCallback((value: number) => {
    const nextVolume = clamp(value, 0, 1);
    setVolumeState(nextVolume);
    if (nextVolume > 0) setMuted(false);
  }, []);

  const toggleMute = useCallback(() => setMuted((current) => !current), []);

  const toggleShuffle = useCallback(() => {
    const nextState = setShuffle(queueRef.current, !queueRef.current.shuffle);
    commitQueue(nextState);
  }, [commitQueue]);

  const cycleRepeat = useCallback(() => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const nextRepeat = order[(order.indexOf(queueRef.current.repeat) + 1) % order.length];
    commitQueue(setRepeat(queueRef.current, nextRepeat));
  }, [commitQueue]);

  const addToQueue = useCallback(
    (trackIds: string[] | string) => {
      const ids = asArray(trackIds).filter((id) => tracksById.has(id));
      if (ids.length === 0) return;
      commitQueue(appendToQueue(queueRef.current, ids));
    },
    [commitQueue, tracksById],
  );

  const playNext = useCallback(
    (trackIds: string[] | string) => {
      const ids = asArray(trackIds).filter((id) => tracksById.has(id));
      if (ids.length === 0) return;
      commitQueue(insertNext(queueRef.current, ids));
    },
    [commitQueue, tracksById],
  );

  const removeFromQueue = useCallback(
    (index: number) => {
      const result = removeAt(queueRef.current, index);
      if (result.state === queueRef.current) return;
      if (result.removedCurrent) {
        shouldPlayRef.current = false;
        audioRef.current?.pause();
      }
      commitQueue(result.state);
    },
    [commitQueue],
  );

  const moveQueueItem = useCallback(
    (from: number, to: number) => {
      commitQueue(moveInQueue(queueRef.current, from, to));
    },
    [commitQueue],
  );

  const jumpToQueue = useCallback(
    (index: number) => {
      const wasPlaying = audioRef.current ? !audioRef.current.paused : false;
      shouldPlayRef.current = wasPlaying;
      commitQueue(jumpTo(queueRef.current, index));
    },
    [commitQueue],
  );

  const stop = useCallback(() => {
    shouldPlayRef.current = false;
    audioRef.current?.pause();
    commitQueue(createEmptyQueue(queueRef.current.shuffle, queueRef.current.repeat));
    setOrigin(null);
  }, [commitQueue]);

  const clearQueue = useCallback(() => {
    stop();
  }, [stop]);

  const setSleepTimer = useCallback(
    (value: number | 'end-of-track' | null) => {
      if (value === null) {
        setSleep({ mode: 'off' });
        const audio = audioRef.current;
        if (audio) audio.volume = mutedRef.current ? 0 : volumeRef.current;
        toast({ title: 'Sleep timer cancelled' });
        return;
      }
      if (value === 'end-of-track') {
        setSleep({ mode: 'end-of-track' });
        toast({ title: 'Sleep timer set', description: 'Playback will pause when the current song ends.' });
        return;
      }
      setSleep({ mode: 'timer', endsAt: Date.now() + value * 60_000 });
      toast({ title: `Sleep timer set for ${value} ${value === 1 ? 'minute' : 'minutes'}` });
    },
    [toast],
  );

  /* Sleep timer countdown with a gentle fade in the last 5 seconds. */
  useEffect(() => {
    if (sleep.mode !== 'timer' || !sleep.endsAt) {
      setSleepRemaining(null);
      return;
    }
    const endsAt = sleep.endsAt;
    const audio = audioRef.current;
    const tick = () => {
      const remaining = Math.max(0, endsAt - Date.now());
      setSleepRemaining(remaining);
      if (remaining <= 0) {
        audio?.pause();
        setIsPlaying(false);
        if (audio) audio.volume = mutedRef.current ? 0 : volumeRef.current;
        setSleep({ mode: 'off' });
        setSleepRemaining(null);
        toast({ title: 'Sleep timer finished', description: 'Playback paused.' });
        return;
      }
      if (audio && remaining < 5000) {
        const base = mutedRef.current ? 0 : volumeRef.current;
        audio.volume = Math.max(0, (base * remaining) / 5000);
      }
    };
    tick();
    const interval = window.setInterval(tick, 400);
    return () => {
      window.clearInterval(interval);
      const element = audioRef.current;
      if (element) element.volume = mutedRef.current ? 0 : volumeRef.current;
    };
  }, [sleep, toast]);

  /* ---------------------------------------------------------------- */
  /* Visualizer (Web Audio)                                           */
  /* ---------------------------------------------------------------- */
  const enableVisualizer = useCallback(() => {
    if (analyserRef.current) {
      void audioContextRef.current?.resume().catch(() => undefined);
      setAnalyser(analyserRef.current);
      return;
    }
    const audio = audioRef.current;
    if (!audio) return;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) {
      toast({ variant: 'error', title: 'Visualizer unavailable', description: 'This browser does not support the Web Audio API.' });
      return;
    }
    try {
      const context = new Ctor();
      const source = context.createMediaElementSource(audio);
      const node = context.createAnalyser();
      node.fftSize = 256;
      node.smoothingTimeConstant = 0.82;
      node.minDecibels = -85;
      source.connect(node);
      node.connect(context.destination);
      audioContextRef.current = context;
      analyserRef.current = node;
      setAnalyser(node);
      void context.resume().catch(() => undefined);
    } catch {
      toast({ variant: 'error', title: 'Visualizer unavailable', description: 'Audio routing could not be initialised.' });
    }
  }, [toast]);

  /* ---------------------------------------------------------------- */
  /* Media Session (lock screen / hardware keys)                      */
  /* ---------------------------------------------------------------- */
  const actionsRef = useRef({ next, previous, play, pause, seek });
  actionsRef.current = { next, previous, play, pause, seek };

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    try {
      session.setActionHandler('play', () => actionsRef.current.play());
      session.setActionHandler('pause', () => actionsRef.current.pause());
      session.setActionHandler('previoustrack', () => actionsRef.current.previous());
      session.setActionHandler('nexttrack', () => actionsRef.current.next());
      session.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') actionsRef.current.seek(details.seekTime);
      });
    } catch {
      /* Some browsers only support a subset of handlers. */
    }
    return () => {
      try {
        session.setActionHandler('play', null);
        session.setActionHandler('pause', null);
        session.setActionHandler('previoustrack', null);
        session.setActionHandler('nexttrack', null);
        session.setActionHandler('seekto', null);
      } catch {
        /* ignore */
      }
    };
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!currentTrack) {
      navigator.mediaSession.metadata = null;
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
        artwork: artworkUrl
          ? [{ src: artworkUrl, sizes: '512x512', type: currentTrack.artwork?.type || 'image/jpeg' }]
          : [],
      });
    } catch {
      /* MediaMetadata may be unavailable */
    }
  }, [currentTrack, artworkUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  }, [isPlaying]);

  const queueTracks = useMemo(
    () => queueState.queue.map((id) => tracksById.get(id)).filter((track): track is Track => Boolean(track)),
    [queueState.queue, tracksById],
  );

  const value = useMemo<PlayerContextValue>(
    () => ({
      currentTrack,
      currentTrackId: currentId,
      isPlaying,
      isBuffering,
      currentTime,
      duration,
      volume,
      muted,
      shuffle: queueState.shuffle,
      repeat: queueState.repeat,
      queue: queueState.queue,
      queueIndex: queueState.index,
      queueTracks,
      origin,
      error,
      sleep,
      sleepRemaining,
      analyser,
      visualizerEnabled: analyser !== null,
      enableVisualizer,
      playQueue,
      playTrack,
      toggle,
      play,
      pause,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      addToQueue,
      playNext,
      removeFromQueue,
      moveQueueItem,
      jumpToQueue,
      clearQueue,
      stop,
      setSleepTimer,
    }),
    [
      currentTrack,
      currentId,
      isPlaying,
      isBuffering,
      currentTime,
      duration,
      volume,
      muted,
      queueState,
      queueTracks,
      origin,
      error,
      sleep,
      sleepRemaining,
      analyser,
      enableVisualizer,
      playQueue,
      playTrack,
      toggle,
      play,
      pause,
      next,
      previous,
      seek,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      addToQueue,
      playNext,
      removeFromQueue,
      moveQueueItem,
      jumpToQueue,
      clearQueue,
      stop,
      setSleepTimer,
    ],
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (!context) throw new Error('usePlayer must be used inside PlayerProvider');
  return context;
}
