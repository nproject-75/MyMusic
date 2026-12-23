import { GlobalOverlays } from './components/GlobalOverlays';
import { Shell } from './components/layout/Shell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LibraryProvider } from './state/LibraryProvider';
import { PlayerProvider } from './state/PlayerProvider';
import { SettingsProvider } from './state/SettingsProvider';
import { UIProvider } from './state/UIProvider';

export default function App() {
  return (
    <ErrorBoundary>
      <SettingsProvider>
        <UIProvider>
          <LibraryProvider>
            <PlayerProvider>
              <Shell />
              <GlobalOverlays />
            </PlayerProvider>
          </LibraryProvider>
        </UIProvider>
      </SettingsProvider>
    </ErrorBoundary>
  );
}
