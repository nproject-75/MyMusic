import { AddToPlaylistDialog, NewPlaylistDialog } from './library/PlaylistDialogs';
import { OfflineDownloadsPanel } from './library/OfflineDownloadsPanel';
import { EditTrackDialog } from './library/EditTrackDialog';
import { SearchOverlay } from './library/SearchOverlay';
import { UploadDialog } from './library/UploadDialog';
import { NowPlayingOverlay } from './player/NowPlayingOverlay';

/** All global dialogs live here so any page can open them through the UI context. */
export function GlobalOverlays() {
  return (
    <>
      <UploadDialog />
      <SearchOverlay />
      <EditTrackDialog />
      <AddToPlaylistDialog />
      <NewPlaylistDialog />
      <NowPlayingOverlay />
      <OfflineDownloadsPanel />
    </>
  );
}
