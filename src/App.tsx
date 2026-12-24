import { GlobalOverlays } from './components/GlobalOverlays';
import { Shell } from './components/layout/Shell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LibraryProvider } from './state/LibraryProvider';
import { AuthProvider } from './state/AuthProvider';
import { CloudProvider } from './state/CloudProvider';
import { PlayerProvider } from './state/PlayerProvider';
import { SettingsProvider } from './state/SettingsProvider';
import { SyncProvider } from './state/SyncProvider';
import { UIProvider } from './state/UIProvider';

export default function App() {
  return (
    <ErrorBoundary>
      <SettingsProvider>
        <UIProvider>
          <AuthProvider>
            <CloudProvider>
              <SyncProvider>
              <LibraryProvider>
                <PlayerProvider>
                  <Shell />
                  <ErrorBoundary
                    compact
                    title="A dialog couldn’t load"
                    description="One of the pop-up windows hit an error. The rest of MyMusic is unaffected."
                    className="fixed bottom-24 left-4 z-[120] w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-line bg-surface p-5 text-center shadow-glass"
                  >
                    <GlobalOverlays />
                  </ErrorBoundary>
                </PlayerProvider>
              </LibraryProvider>
              </SyncProvider>
            </CloudProvider>
          </AuthProvider>
        </UIProvider>
      </SettingsProvider>
    </ErrorBoundary>
  );
}
