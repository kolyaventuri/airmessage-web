import {useContext, useState} from "react";
import styles from "./DetailError.module.css";
import {Button, TextField, Typography} from "@mui/material";
import LockRounded from "@mui/icons-material/LockRounded";
import WifiOffRounded from "@mui/icons-material/WifiOffRounded";
import {ConnectionErrorCode} from "../../../data/stateCodes";
import {connect} from "../../../connection/connectionManager";
import {setCryptoPassword} from "shared/util/encryptionUtils";
import SessionContext from "shared/components/SessionContext";

type ConnectionFailure = Exclude<ConnectionErrorCode, ConnectionErrorCode.Unauthorized>;

interface ErrorDisplay {
	title: string;
	subtitle: string;
	buttonPrimary: ButtonAction;
}

interface ButtonAction {
	label: string;
	onClick: () => void;
}

const buttonActionRetry: ButtonAction = {
	label: "Retry",
	onClick: connect
};

export default function DetailError(props: {error: ConnectionErrorCode}) {
	return (
		<div className={styles.container}>
			<div className={styles.main}>
				{props.error === ConnectionErrorCode.Unauthorized ? (
					<DetailErrorAuth />
				) : (
					<DetailErrorMessage error={props.error} />
				)}
			</div>
		</div>
	);
}

function DetailErrorMessage(props: {error: ConnectionFailure}) {
	const {disconnect} = useContext(SessionContext);
	const {title, subtitle, buttonPrimary} = errorCodeToDisplay(props.error);

	return (<>
		<WifiOffRounded className={styles.icon} />
		<div className={styles.split}>
			<Typography variant="h5" component="h1" gutterBottom>{title}</Typography>
			<Typography color="text.secondary" gutterBottom>{subtitle}</Typography>
			<div className={styles.buttonRow}>
				<Button variant="contained" disableElevation onClick={buttonPrimary.onClick}>{buttonPrimary.label}</Button>
				<div style={{flexGrow: 1}} />
				<Button onClick={disconnect}>Go back</Button>
			</div>
		</div>
	</>);
}

function DetailErrorAuth() {
	const {disconnect} = useContext(SessionContext);
	const [password, setPassword] = useState("");
	const [isLoading, setIsLoading] = useState(false);
	const [failed, setFailed] = useState(false);

	return (<>
		<LockRounded className={styles.icon} />
		<form className={styles.split} onSubmit={async event => {
			event.preventDefault();
			if(!password || isLoading) return;
			setIsLoading(true);
			try {
				await setCryptoPassword(password);
				connect();
			} catch {
				setFailed(true);
				setIsLoading(false);
			}
		}}>
			<Typography variant="h5" component="h1" gutterBottom>
				Password not accepted
			</Typography>
			<Typography color="text.secondary" gutterBottom>Enter the password set on your Mac.</Typography>
			<TextField label="Password" type="password" autoComplete="current-password" margin="normal" autoFocus
				error={failed} helperText={failed ? "Couldn’t prepare a secure connection." : undefined}
				value={password} onChange={event => setPassword(event.target.value)} />
			<div className={styles.buttonRow}>
				<Button onClick={disconnect} disabled={isLoading}>Go back</Button>
				<Button type="submit" variant="contained" disableElevation disabled={!password || isLoading}>Continue</Button>
			</div>
		</form>
	</>);
}

const errorTitleSystems = "An error occurred while connecting";

function errorCodeToDisplay(error: ConnectionFailure): ErrorDisplay {
	switch(error) {
		case ConnectionErrorCode.Connection:
			return {
				title: "AirMessage can't be reached",
				subtitle: "Check that AirMessage Server is running on your Mac and that the local bridge points to its TCP address and port.",
				buttonPrimary: buttonActionRetry
			};
		case ConnectionErrorCode.InternalError:
			return {
				title: errorTitleSystems,
				subtitle: "An internal error occurred while trying to connect",
				buttonPrimary: buttonActionRetry
			};
		case ConnectionErrorCode.BadRequest:
			return {
				title: errorTitleSystems,
				subtitle: "A connection compatibility error occurred",
				buttonPrimary: buttonActionRetry
			};
		case ConnectionErrorCode.ClientOutdated:
			return {
				title: "AirMessage for web isn't compatible with your personal server",
				subtitle: "This version of AirMessage for web is out of date - please refresh the page and try again",
				buttonPrimary: {
					label: "Refresh",
					onClick: () => {
						window.location.reload();
					}
				}
			};
		case ConnectionErrorCode.ServerOutdated:
			return {
				title: "AirMessage for web isn't compatible with your personal server",
				subtitle: "AirMessage Server is out of date - please update AirMessage Server on your Mac and try again",
				buttonPrimary: buttonActionRetry
			};
	}
}
