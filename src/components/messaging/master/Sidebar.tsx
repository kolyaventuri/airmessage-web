import React, {useCallback, useContext, useState} from "react";
import styles from "./Sidebar.module.css";
import AirMessageLogo from "../../logo/AirMessageLogo";
import {Box, Button, Collapse, IconButton, List, Menu, MenuItem, Stack, Toolbar, Typography} from "@mui/material";
import ListConversation from "./ListConversation";
import {Conversation} from "../../../data/blocks";
import ConnectionBanner from "./ConnectionBanner";
import {ConnectionErrorCode, FaceTimeLinkErrorCode} from "../../../data/stateCodes";
import AddRounded from "@mui/icons-material/AddRounded";
import MoreVertRounded from "@mui/icons-material/MoreVertRounded";
import VideoCallOutlined from "@mui/icons-material/VideoCallOutlined";
import ChangelogDialog from "../dialog/ChangelogDialog";
import DisconnectDialog from "shared/components/messaging/dialog/DisconnectDialog";
import * as ConnectionManager from "../../../connection/connectionManager";
import {SnackbarContext} from "shared/components/control/SnackbarProvider";
import FaceTimeLinkDialog from "shared/components/messaging/dialog/FaceTimeLinkDialog";
import {useIsFaceTimeSupported} from "shared/util/hookUtils";
import ConversationSkeleton from "shared/components/skeleton/ConversationSkeleton";
import {TransitionGroup} from "react-transition-group";
import {getNotificationUtils} from "shared/interface/notification/notificationUtils";
import {isFaceTimeLink} from "shared/components/calling/faceTimeLink";

export default function Sidebar(props: {
	conversations: Conversation[] | undefined;
	selectedConversation?: number;
	onConversationSelected: (id: number) => void;
	onCreateSelected: () => void;
	errorBanner?: ConnectionErrorCode;
}) {
	const displaySnackbar = useContext(SnackbarContext);
	
	//The anchor element for the overflow menu
	const [overflowMenu, setOverflowMenu] = useState<HTMLElement | null>(null);

	const openOverflowMenu = useCallback((event: React.MouseEvent<HTMLElement>) => {
		setOverflowMenu(event.currentTarget);
	}, [setOverflowMenu]);
	const closeOverflowMenu = useCallback(() => {
		setOverflowMenu(null);
	}, [setOverflowMenu]);

	const enableNotifications = async () => {
		closeOverflowMenu();
		try {
			const permission = await getNotificationUtils().requestPermission();
			if(permission === "denied") {
				displaySnackbar({message: "Allow notifications in your browser settings to receive alerts."});
			}
		} catch {
			displaySnackbar({message: "Notifications are unavailable in this browser."});
		}
	};
	
	const [dialog, setDialog] = useState<"changelog" | "disconnect">();
	function openDialog(name: "changelog" | "disconnect") {
		closeOverflowMenu();
		setDialog(name);
	}
	const [faceTimeLinkDialog, setFaceTimeLinkDialog] = useState<string | undefined>(undefined);
	
	//Keep track of whether FaceTime is supported
	const isFaceTimeSupported = useIsFaceTimeSupported();
	
	const [isFaceTimeLinkLoading, setFaceTimeLinkLoading] = useState(false);
	const createFaceTimeLink = useCallback(async () => {
		setFaceTimeLinkLoading(true);
		
		try {
			const link = await ConnectionManager.requestFaceTimeLink();
			if(!isFaceTimeLink(link)) {
				displaySnackbar({message: "The server returned an invalid FaceTime link."});
				return;
			}
			
			//Prefer web share, fall back to displaying a dialog
			if(navigator.share) {
				try {
					await navigator.share({url: link});
				} catch(error) {
					if(!(error instanceof DOMException && error.name === "AbortError")) setFaceTimeLinkDialog(link);
				}
			} else {
				setFaceTimeLinkDialog(link);
			}
		} catch(error) {
			if(error === FaceTimeLinkErrorCode.Network) {
				displaySnackbar({message: "Failed to get FaceTime link: no connection to server"});
			} else if(error === FaceTimeLinkErrorCode.External) {
				displaySnackbar({message: "Failed to get FaceTime link: an external error occurred"});
			}
		} finally {
			setFaceTimeLinkLoading(false);
		}
	}, [setFaceTimeLinkLoading, displaySnackbar]);
	
	return (
		<Stack sx={{height: "100%"}}>
			<ChangelogDialog isOpen={dialog === "changelog"} onDismiss={() => setDialog(undefined)} />
			<DisconnectDialog isOpen={dialog === "disconnect"} onDismiss={() => setDialog(undefined)} />
			<FaceTimeLinkDialog isOpen={faceTimeLinkDialog !== undefined} onDismiss={() => setFaceTimeLinkDialog(undefined)} link={faceTimeLinkDialog ?? ""} />
			
			<Toolbar>
				<AirMessageLogo />
				
				<Box sx={{flexGrow: 1}} />
				
				<Box sx={{display: "flex"}}>
					{isFaceTimeSupported && (
						<IconButton
							aria-label="Create FaceTime link"
							size="large"
							onClick={createFaceTimeLink}
							disabled={isFaceTimeLinkLoading}>
							<VideoCallOutlined />
						</IconButton>
					)}
					
					<IconButton
						aria-label="New conversation"
						size="large"
						onClick={props.onCreateSelected}
						disabled={props.conversations === undefined}>
						<AddRounded />
					</IconButton>
					
					<IconButton
						aria-label="More options"
						aria-haspopup="true"
						size="large"
						edge="end"
						onClick={openOverflowMenu}>
						<MoreVertRounded />
					</IconButton>
					
					<Menu
						anchorEl={overflowMenu}
						anchorOrigin={{
							vertical: "top",
							horizontal: "right",
						}}
						keepMounted
						transformOrigin={{
							vertical: "top",
							horizontal: "right",
						}}
						open={!!overflowMenu}
						onClose={closeOverflowMenu}>
						{getNotificationUtils().canRequestPermission() && (
							<MenuItem onClick={enableNotifications}>Enable notifications</MenuItem>
						)}
						<MenuItem onClick={() => openDialog("changelog")}>What&apos;s new</MenuItem>
						<MenuItem onClick={() => openDialog("disconnect")}>Disconnect</MenuItem>
					</Menu>
				</Box>
			</Toolbar>
			
			{props.errorBanner !== undefined && <ConnectionBanner error={props.errorBanner} /> }
			
			{props.conversations?.length === 0 ? (
				<Stack spacing={1} sx={{flex: 1, alignItems: "center", justifyContent: "center", px: 3, textAlign: "center"}}>
					<Typography component="h2" variant="h6">No conversations yet</Typography>
					<Typography variant="body2" color="text.secondary" sx={{maxWidth: 280}}>
						Conversations from Messages on your Mac will appear here.
					</Typography>
					<Button onClick={props.onCreateSelected} startIcon={<AddRounded />} sx={{textTransform: "none"}}>
						Write a message
					</Button>
				</Stack>
			) : props.conversations !== undefined ? (
				<List component="div" className={styles.sidebarList}>
					<TransitionGroup component={null}>
						{props.conversations.map((conversation) => (
							<Collapse key={conversation.localID}>
								<ListConversation
									conversation={conversation}
									selected={conversation.localID === props.selectedConversation}
									highlighted={conversation.unreadMessages}
									onSelected={() => props.onConversationSelected(conversation.localID)} />
							</Collapse>
						))}
					</TransitionGroup>
				</List>
			) : (
				<Box className={styles.sidebarListLoading}>
					{[...Array(16)].map((element, index) => <ConversationSkeleton key={`skeleton-${index}`} />)}
				</Box>
			)}
		</Stack>
	);
}
