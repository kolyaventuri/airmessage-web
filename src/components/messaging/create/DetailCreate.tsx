import {useContext, useState} from "react";
import {Button, Chip, CircularProgress, IconButton, InputBase, Stack, Typography} from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import {parsePhoneNumberFromString} from "libphonenumber-js";
import {createChat} from "shared/connection/connectionManager";
import {ConversationPreviewType, CreateChatErrorCode} from "shared/data/stateCodes";
import {Conversation} from "shared/data/blocks";
import {appleServiceAppleMessage as messagingService} from "shared/data/appleConstants";
import {SnackbarContext} from "shared/components/control/SnackbarProvider";
import {formatAddress, generateConversationLocalID} from "shared/util/conversationUtils";
import {arrayContainsAll} from "shared/util/arrayUtils";
import {isValidEmailAddress, normalizeAddress} from "shared/util/addressHelper";
import WidthContainer from "shared/components/WidthContainer";
import {DetailFrame} from "../master/DetailFrame";

function recipientAddress(input: string): string | undefined {
	const value = input.trim();
	if(isValidEmailAddress(value)) return value;
	// Do not extract a number from the middle of an otherwise invalid address.
	const phone = parsePhoneNumberFromString(value, {defaultCountry: "US", extract: false});
	return phone?.isValid() ? phone.number : undefined;
}

export default function DetailCreate({conversations, onConversationCreated}: {
	conversations?: Conversation[];
	onConversationCreated: (conversation: Conversation) => void;
}) {
	const [query, setQuery] = useState("");
	const [recipients, setRecipients] = useState<string[]>([]);
	const [isLoading, setLoading] = useState(false);
	const displaySnackbar = useContext(SnackbarContext);

	const address = recipientAddress(query);
	const invalid = query.trim().length > 0 && !address;
	const duplicate = recipients.some(value => value.toLowerCase() === address?.toLowerCase());
	const members = address && !duplicate ? [...recipients, address] : recipients;

	function addRecipient() {
		if(!address || isLoading) return;
		setRecipients(members);
		setQuery("");
	}

	async function confirmParticipants() {
		if(!members.length || invalid || isLoading) return;
		setLoading(true);
		const draft = {
			service: messagingService,
			members,
			preview: {type: ConversationPreviewType.ChatCreation as const, date: new Date()},
			unreadMessages: false
		};

		try {
			const guid = await createChat(members, messagingService);
			onConversationCreated({...draft, localID: generateConversationLocalID(), localOnly: false, guid});
		} catch(error) {
			if(!Array.isArray(error) || error[0] !== CreateChatErrorCode.NotSupported) {
				displaySnackbar({message: "Couldn’t create the conversation. Please try again."});
				return;
			}

			// Newer Macs support starting a single-recipient conversation with the first message.
			if(members.length === 1) {
				onConversationCreated({...draft, localID: generateConversationLocalID(), localOnly: true});
				return;
			}

			// Sending to a group requires a conversation already known to Messages.
			const groups = conversations?.filter(chat =>
				!chat.localOnly && chat.service === messagingService &&
				arrayContainsAll(chat.members, members, normalizeAddress)
			);
			if(groups?.length === 1) {
				onConversationCreated(groups[0]);
			} else if(groups?.length) {
				displaySnackbar({message: "Several groups have these recipients. Choose one from your conversations."});
			} else {
				displaySnackbar({message: "Start this group conversation in Messages on your Mac first."});
			}
		} finally {
			setLoading(false);
		}
	}

	return (
		<DetailFrame title="New conversation">
			<WidthContainer sx={{overflowY: "auto", py: 2}}>
				<Stack direction="row" sx={{gap: 1, alignItems: "start"}}>
					<Stack direction="row" sx={{
						bgcolor: "messageIncoming.main", borderRadius: 2, flex: 1,
						minWidth: 0, p: 1, gap: 1, alignItems: "center", flexWrap: "wrap"
					}}>
						{recipients.map(recipient => (
							<Chip key={recipient} label={formatAddress(recipient)} disabled={isLoading}
								onDelete={() => setRecipients(recipients.filter(item => item !== recipient))} />
						))}
						<InputBase
							sx={{flex: "1 1 150px", minWidth: 0, pl: 0.5}}
							slotProps={{input: {
								"aria-label": "Recipients", "aria-describedby": "recipient-hint",
								autoCapitalize: "none", autoCorrect: "off", spellCheck: false
							}}}
							placeholder="Phone number or email"
							autoFocus
							disabled={isLoading}
							error={invalid}
							value={query}
							onChange={event => setQuery(event.target.value)}
							onKeyDown={event => {
								if(event.nativeEvent.isComposing) return;
								if(event.key === "Enter") {
									event.preventDefault();
									addRecipient();
								} else if(event.key === "Backspace" && !query && recipients.length) {
									event.preventDefault();
									setRecipients(recipients.slice(0, -1));
								}
							}} />
						<IconButton aria-label="Add recipient" color="primary" size="small"
							disabled={!address || isLoading} onClick={addRecipient}>
							<AddRounded />
						</IconButton>
					</Stack>
					<Button variant="contained" disableElevation sx={{mt: 0.75, textTransform: "none"}}
						disabled={isLoading || invalid || members.length === 0} onClick={confirmParticipants}>
						{isLoading ? <CircularProgress size={20} color="inherit" /> : "Done"}
					</Button>
				</Stack>
				<Typography id="recipient-hint" variant="body2" color={invalid ? "error" : "text.secondary"} sx={{mt: 1.5}}>
					{invalid ? "Enter a valid phone number or email address."
						: "Press Enter or choose + to add another recipient. Choose Done to open the conversation."}
				</Typography>
			</WidthContainer>
		</DetailFrame>
	);
}
