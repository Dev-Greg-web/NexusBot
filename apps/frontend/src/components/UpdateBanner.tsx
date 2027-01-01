import { AppUpdatesOverlay } from './updates/AppUpdatesOverlay';
import { useAppUpdater } from './updates/useAppUpdater';

export function UpdateBanner() {
  const updater = useAppUpdater();
  return <AppUpdatesOverlay updater={updater} />;
}
