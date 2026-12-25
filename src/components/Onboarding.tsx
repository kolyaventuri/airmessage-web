import {useState} from "react";
import {Alert, Box, Button, Stack, TextField, Typography} from "@mui/material";
import LockOutlined from "@mui/icons-material/LockOutlined";
import iconAirMessage from "shared/resources/icons/tile-airmessage.svg";

interface Props {
	onConnect: (password: string) => void;
	busy: boolean;
	error?: string;
}

export default function Onboarding({onConnect, busy, error}: Props) {
	const [password, setPassword] = useState("");
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
	const secure = Boolean(crypto.subtle);
	return (
		<Box component="main" sx={{display: "grid", minHeight: "100%", placeItems: "center", p: 3}}>
			<Stack spacing={3} sx={{width: "100%", maxWidth: 380, alignItems: "center", textAlign: "center"}}>
				<img src={iconAirMessage} width={76} height={76} alt="" />
				<Box>
					<Typography component="h1" variant="h4" sx={{fontWeight: 700, letterSpacing: "-0.04em", mb: 1}}>
						AirMessage
					</Typography>
					<Typography color="text.secondary">
						{local ? "Enter the password you set in AirMessage Server on your Mac."
							: "Run the AirMessage bridge on this computer and open the app on localhost."}
					</Typography>
				</Box>
				{local && !secure && <Alert severity="warning">Use localhost or HTTPS for a secure connection.</Alert>}
				{error && <Alert severity="error">{error}</Alert>}
				{local && (
					<Stack component="form" spacing={2} sx={{width: "100%"}} onSubmit={event => {
						event.preventDefault();
						if(password && secure && !busy) onConnect(password);
					}}>
						<TextField label="Server password" type="password" autoComplete="current-password"
							value={password} onChange={event => setPassword(event.target.value)}
							required disabled={!secure || busy} />
						<Button variant="contained" size="large" type="submit" disableElevation
							disabled={!password || !secure || busy}
							sx={{textTransform: "none", fontWeight: 600, bgcolor: "#1464d2", color: "#fff", py: 1.4}}>
							Connect to Mac
						</Button>
						<Stack direction="row" spacing={0.7} sx={{alignItems: "center", justifyContent: "center", color: "text.secondary"}}>
							<LockOutlined sx={{fontSize: 15}} />
							<Typography variant="body2">AirMessage forgets your password on reload.</Typography>
						</Stack>
					</Stack>
				)}
				<Box component="details" sx={{fontSize: "0.875rem", color: "text.secondary"}}>
					<Box component="summary" sx={{cursor: "pointer", color: "primary.main"}}>Set up AirMessage Server</Box>
					<Typography variant="body2" sx={{mt: 1}}>
						Sign in to Messages on your Mac. Open AirMessage Server, set a password and grant Full Disk Access
						and permission to control Messages. If your browser is on another computer, set AIRMESSAGE_HOST
						to the Mac’s private address in .env.local and restart the bridge.
					</Typography>
				</Box>
			</Stack>
		</Box>
	);
}
