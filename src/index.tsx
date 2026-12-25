import {StrictMode} from "react";
import {createRoot} from "react-dom/client";
import SessionGate from "./components/SessionGate";
import AppTheme from "./components/control/AppTheme";
import {setNotificationUtils} from "./interface/notification/notificationUtils";
import BrowserNotificationUtils from "./interface/notification/browserNotificationUtils";
import {setPlatformUtils} from "./interface/platform/platformUtils";
import BrowserPlatformUtils from "./interface/platform/browserPlatformUtils";

setNotificationUtils(new BrowserNotificationUtils());
setPlatformUtils(new BrowserPlatformUtils());

if(import.meta.env.PROD && "serviceWorker" in navigator) {
	window.addEventListener("load", () => {
		navigator.serviceWorker.register("/service-worker.js").catch(() => {
			console.warn("Offline app caching is unavailable.");
		});
	});
}

createRoot(document.getElementById("root")!).render(
	<StrictMode>
		<AppTheme>
			<SessionGate />
		</AppTheme>
	</StrictMode>
);
