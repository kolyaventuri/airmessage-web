import {useState} from "react";
import Onboarding from "./Onboarding";
import SessionContext from "./SessionContext";
import Messaging from "./messaging/master/Messaging";
import {setCryptoPassword} from "shared/util/encryptionUtils";

export default function SessionGate() {
	const [active, setActive] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string>();

	async function start(password: string) {
		setBusy(true);
		setError(undefined);
		try {
			await setCryptoPassword(password);
			setActive(true);
		} catch {
			setError("Couldn’t prepare a secure connection. Open AirMessage on localhost.");
		} finally {
			setBusy(false);
		}
	}

	function disconnect() {
		void setCryptoPassword(undefined);
		setActive(false);
	}

	if(!active) return <Onboarding onConnect={start} busy={busy} error={error} />;
	return (
		<SessionContext.Provider value={{disconnect}}>
			<Messaging />
		</SessionContext.Provider>
	);
}
