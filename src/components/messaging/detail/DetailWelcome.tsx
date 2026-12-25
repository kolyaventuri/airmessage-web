import {Stack, Typography} from "@mui/material";
import ChatBubbleOutlineRounded from "@mui/icons-material/ChatBubbleOutlineRounded";

export default function DetailWelcome() {
	return (
		<Stack spacing={1} sx={{height: "100%", alignItems: "center", justifyContent: "center", p: 3, textAlign: "center"}}>
			<ChatBubbleOutlineRounded color="primary" sx={{fontSize: 44}} />
			<Typography component="h1" variant="h5">Welcome to AirMessage</Typography>
			<Typography color="text.secondary" sx={{maxWidth: 360}}>
				Choose a conversation or start a new one with a phone number or email address.
			</Typography>
		</Stack>
	);
}
