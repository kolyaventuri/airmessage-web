import {useContext} from "react";
import SessionContext from "shared/components/SessionContext";
import WifiOffRounded from "@mui/icons-material/WifiOffRounded";
import {ConnectionErrorCode} from "../../../data/stateCodes";
import {errorCodeToShortDisplay} from "shared/util/languageUtils";
import SidebarBanner from "shared/components/messaging/master/SidebarBanner";

/**
 * A sidebar banner that informs the user about
 * a connection error
 */
export default function ConnectionBanner(props: {error: ConnectionErrorCode}) {
	const {disconnect} = useContext(SessionContext);
	const errorDisplay = errorCodeToShortDisplay(props.error, disconnect);
	
	return (
		<SidebarBanner
			icon={<WifiOffRounded />}
			message={errorDisplay.message}
			button={errorDisplay.button?.label}
			onClickButton={errorDisplay.button?.onClick} />
	);
}
