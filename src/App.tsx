import { GlobalOverlays } from './components/GlobalOverlays';
import { Shell } from './components/layout/Shell';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { LibraryProvider } from './state/LibraryProvider';
import { AuthProvider } from './state/AuthProvider';
import { CloudProvider } from './state/CloudProvider';
import { PlayerProvider } from './state/PlayerProvider';
import { SettingsProvider } from './state/SettingsProvider';
import { UIProvider } from './state/UIProvider';

export default function App() {
  return (
    <ErrorBoundary>
      <SettingsProvider>
        <UIProvider>
          <LibraryProvider>
            <AuthProvider>
              <CloudProvider>
            <PlayerProvider>
              <Shell />
              <GlobalOverlays />
            </PlayerProvider>
              </CloudProvider>
            </AuthProvider>
          </LibraryProvider>
        </UIProvider>
      </SettingsProvider>
    </ErrorBoundary>
  );
}
