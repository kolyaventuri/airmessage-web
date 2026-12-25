import {useContext} from "react";
import SessionContext from "shared/components/SessionContext";
import {Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle} from "@mui/material";

export default function DisconnectDialog({isOpen, onDismiss}: {isOpen: boolean, onDismiss: VoidFunction}) {
	const {disconnect} = useContext(SessionContext);
	return (
		<Dialog open={isOpen} onClose={onDismiss}>
			<DialogTitle>Disconnect from your Mac?</DialogTitle>
			<DialogContent>
				<DialogContentText>
					You’ll need your server password to reconnect and send or receive messages in this browser.
				</DialogContentText>
			</DialogContent>
			<DialogActions>
				<Button onClick={onDismiss}>Cancel</Button>
				<Button onClick={disconnect} autoFocus>Disconnect</Button>
			</DialogActions>
		</Dialog>
	);
}
