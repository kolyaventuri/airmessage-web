import React, {useCallback, useEffect, useEffectEvent, useState} from "react";
import Sidebar from "../master/Sidebar";
import * as ConnectionManager from "../../../connection/connectionManager";
import {ConnectionListener} from "../../../connection/connectionManager";
import {ConnectionErrorCode} from "../../../data/stateCodes";
import {Conversation} from "../../../data/blocks";
import SnackbarProvider from "../../control/SnackbarProvider";
import {getNotificationUtils} from "shared/interface/notification/notificationUtils";
import {getPlatformUtils} from "shared/interface/platform/platformUtils";
import {Box, Button, Divider, Stack, useMediaQuery} from "@mui/material";
import CallOverlay from "shared/components/calling/CallOverlay";
import useConversationState from "shared/state/conversationState";
import DetailCreate from "shared/components/messaging/create/DetailCreate";
import DetailLoading from "shared/components/messaging/detail/DetailLoading";
import DetailError from "shared/components/messaging/detail/DetailError";
import DetailWelcome from "shared/components/messaging/detail/DetailWelcome";
import {arrayContainsAll} from "shared/util/arrayUtils";
import {normalizeAddress} from "shared/util/addressHelper";
import DetailThread from "shared/components/messaging/thread/DetailThread";
import localMessageCache from "shared/state/localMessageCache";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";

export default function Messaging() {
	const compact = useMediaQuery("(max-width: 760px)");
	const [showList, setShowList] = useState(true);
	const [detailPane, setDetailPane] = useState<DetailPane>({type: DetailType.Loading});
	const [sidebarBanner, setSidebarBanner] = useState<ConnectionErrorCode | "connecting" | undefined>(undefined);
	const {conversations, loadConversations, addConversation, markConversationRead} =
		useConversationState(detailPane.type === DetailType.Thread && !(compact && showList) ? detailPane.conversationID : undefined, true);
	
	const navigateConversation = useCallback((conversationID: number | string) => {
		//Ignore if conversations aren't loaded
		if(conversations === undefined) return;
		
		//Get the conversation
		let conversation: Conversation | undefined;
		if(typeof conversationID === "number") {
			conversation = conversations.find((conversation) => conversation.localID == conversationID);
		} else {
			conversation = conversations.find((conversation) => !conversation.localOnly && conversation.guid == conversationID);
		}
		if(conversation === undefined) return;
		
		//Mark the conversation as read
		if(conversation.unreadMessages) {
			markConversationRead(conversation.localID);
		}
		
		//Select the conversation
		setShowList(false);
		setDetailPane({type: DetailType.Thread, conversationID: conversation.localID});
	}, [conversations, markConversationRead, setDetailPane]);
	
	const navigateConversationCreate = useCallback(() => {
		setShowList(false);
		setDetailPane({type: DetailType.Create});
	}, [setDetailPane]);
	
	const createConversation = useCallback((conversation: Conversation) => {
		//If we have a matching local conversation, select it
		let matchingConversation: Conversation | undefined;
		if(conversation.localOnly) {
			matchingConversation = conversations?.find((existingConversation) => existingConversation.service === conversation.service && arrayContainsAll(existingConversation.members, conversation.members, normalizeAddress));
		} else {
			matchingConversation = conversations?.find((existingConversation) => !existingConversation.localOnly && existingConversation.guid == conversation.guid);
		}
		if(matchingConversation !== undefined) {
			setDetailPane({type: DetailType.Thread, conversationID: matchingConversation.localID});
			return;
		}
		
		//Add the new conversation and select it
		addConversation(conversation);
		setDetailPane({type: DetailType.Thread, conversationID: conversation.localID});
	}, [conversations, addConversation, setDetailPane]);

	useEffect(() => {
		const unsubscribe = getNotificationUtils().getMessageActionEmitter().subscribe(navigateConversation);
		const deactivate = getPlatformUtils().getChatActivationEmitter()?.subscribe(navigateConversation);
		return () => {
			unsubscribe();
			deactivate?.();
		};
	}, [navigateConversation]);

	const connecting = useEffectEvent(() => {
		if(!conversations) setDetailPane({type: DetailType.Loading});
		else setSidebarBanner("connecting");
	});

	const opened = useEffectEvent(async (signal: AbortSignal) => {
		setSidebarBanner(undefined);
		if(conversations) {
			ConnectionManager.requestMissedMessages();
			return;
		}
		try {
			const loaded = await loadConversations();
			if(signal.aborted) return;
			setDetailPane(loaded.length && !compact
				? {type: DetailType.Thread, conversationID: loaded[0].localID}
				: {type: DetailType.Welcome});
			getPlatformUtils().initializeActivations();
		} catch {
			if(!signal.aborted) ConnectionManager.disconnect();
		}
	});

	const closed = useEffectEvent((error: ConnectionErrorCode) => {
		if(!conversations) setDetailPane({type: DetailType.Error, errorCode: error});
		else setSidebarBanner(error);
	});

	useEffect(() => {
		const controller = new AbortController();
		const listener: ConnectionListener = {
			onConnecting: () => connecting(),
			onOpen: () => { void opened(controller.signal); },
			onClose: error => closed(error)
		};
		ConnectionManager.addConnectionListener(listener);
		// Skip the discarded mount in StrictMode before opening a socket.
		queueMicrotask(() => {
			if(!controller.signal.aborted) ConnectionManager.startSession();
		});
		return () => {
			controller.abort();
			ConnectionManager.removeConnectionListener(listener);
			ConnectionManager.endSession();
			getNotificationUtils().dismissAll();
			localMessageCache.clear();
		};
	}, []);

	let masterNode: React.ReactNode;
	switch(detailPane.type) {
		case DetailType.Thread: {
			const conversation: Conversation = conversations!.find((conversation) => conversation.localID === detailPane.conversationID)!;
			masterNode = <DetailThread key={conversation.localID} conversation={conversation} />;
			break;
		}
		case DetailType.Create:
			masterNode = <DetailCreate conversations={conversations} onConversationCreated={createConversation} />;
			break;
		case DetailType.Loading:
			masterNode = <DetailLoading />;
			break;
		case DetailType.Error:
			masterNode = <DetailError error={detailPane.errorCode} />;
			break;
		case DetailType.Welcome:
			masterNode = <DetailWelcome />;
			break;
	}
	
	const listOnly = compact && conversations !== undefined && showList;
	return (
		<SnackbarProvider>
			<Stack direction="row" sx={{width: "100%", height: "100%"}}>
				<Box sx={{
					display: !conversations || (compact && !listOnly) ? "none" : "block",
					width: compact ? "100%" : "clamp(350px, 30vw, 400px)",
					bgcolor: "background.sidebar"
				}}>
					<Sidebar
						conversations={conversations}
						selectedConversation={detailPane.type === DetailType.Thread ? detailPane.conversationID : undefined}
						onConversationSelected={navigateConversation}
						onCreateSelected={navigateConversationCreate}
						errorBanner={(typeof sidebarBanner === "number") ? sidebarBanner : undefined} />
				</Box>
				
				{!compact && conversations && <Divider orientation="vertical" />}
				<Stack sx={{display: listOnly ? "none" : "flex", flex: 1, minWidth: 0}}>
					{compact && conversations && (
						<Button sx={{alignSelf: "flex-start"}} startIcon={<ArrowBackRounded />} onClick={() => setShowList(true)}>
							Conversations
						</Button>
					)}
					<Box sx={{flex: 1, minHeight: 0}}>{masterNode}</Box>
				</Stack>
			</Stack>
			
			<CallOverlay />
		</SnackbarProvider>
	);
}

enum DetailType {
	Thread,
	Create,
	Loading,
	Error,
	Welcome,
}

type DetailPane = {
	type: DetailType.Create | DetailType.Loading | DetailType.Welcome;
} | {
	type: DetailType.Thread;
	conversationID: number;
} | {
	type: DetailType.Error;
	errorCode: ConnectionErrorCode;
};
