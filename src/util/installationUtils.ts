const installationKey = "installationID";
let installationID: string | undefined;

/** Keep a stable client identifier, even if storage is limited to this page. */
export function getInstallationID(): string {
	if(installationID) return installationID;
	try {
		installationID = localStorage.getItem(installationKey) || crypto.randomUUID();
		localStorage.setItem(installationKey, installationID);
	} catch {
		installationID ??= crypto.randomUUID();
	}
	return installationID;
}
