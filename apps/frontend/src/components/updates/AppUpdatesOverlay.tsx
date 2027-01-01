import { UpdateBanner } from './UpdateBanner';
import { WhatsNewModal } from './WhatsNewModal';
import type { AppUpdaterController } from './useAppUpdater';

interface AppUpdatesOverlayProps {
  updater: AppUpdaterController;
}

export function AppUpdatesOverlay({ updater }: AppUpdatesOverlayProps) {
  return (
    <>
      <UpdateBanner
        state={updater.updaterState}
        dismissed={updater.bannerDismissed}
        onDismiss={updater.dismissBanner}
        onDownload={() => void updater.downloadUpdate()}
        onInstall={() => void updater.installUpdate()}
        onRetry={() => void updater.checkForUpdates()}
        onViewChanges={() => updater.openWhatsNew('preview')}
      />
      <WhatsNewModal
        isOpen={updater.whatsNewOpen}
        mode={updater.whatsNewMode}
        currentVersion={updater.currentVersion}
        updaterState={updater.updaterState}
        appInfo={updater.appInfo}
        onClose={updater.closeWhatsNew}
        onDownload={() => void updater.downloadUpdate()}
      />
    </>
  );
}
