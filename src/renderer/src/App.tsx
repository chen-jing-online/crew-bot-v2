import { NotificationObserver, Toaster } from "@crewbot/ui";
import { AppAccessGate } from "./AppView";
import { type AppProps, AppProviders } from "./app-providers";
import { reportNotification } from "./error-reports";
import { WindowTitleBar } from "./features/window/WindowTitleBar";

export function App(props: AppProps = {}) {
  return (
    <NotificationObserver onShown={reportNotification}>
      <AppProviders
        landingPreview={props.landingPreview}
        peopleEnabled={props.peopleEnabled}
        chatWindow={props.chatWindow}
      >
        <WindowTitleBar />
        <AppAccessGate />
      </AppProviders>
      <Toaster onToastShown={reportNotification} />
    </NotificationObserver>
  );
}
