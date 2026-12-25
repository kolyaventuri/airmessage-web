import {useCallback, useEffect, useRef, useState} from "react";
import {
	Conversation,
	ConversationItem,
	getConversationItemMixedID,
	isLocalConversationID,
	isRemoteConversationID,
	LinkedConversation,
	LocalConversationID,
	MessageItem,
	MessageModifier,
	MixedConversationID,
	RemoteConversationID
} from "shared/data/blocks";
import {ConversationItemType, ParticipantActionType} from "shared/data/stateCodes";
import {getPlatformUtils} from "shared/interface/platform/platformUtils";
import {isModifierTapback, messageItemToConversationPreview} from "shared/util/conversationUtils";
import * as ConnectionManager from "shared/connection/connectionManager";
import {modifierUpdateEmitter} from "shared/connection/connectionManager";
import {getNotificationUtils} from "shared/interface/notification/notificationUtils";
import {playSoundMessageIn, playSoundNotification, playSoundTapback} from "shared/util/soundUtils";
import {normalizeAddress} from "shared/util/addressHelper";
import {arrayContainsAll} from "shared/util/arrayUtils";
import localMessageCache from "shared/state/localMessageCache";

interface ConversationsState {
	conversations: Conversation[] | undefined,
	loadConversations(): Promise<Conversation[]>,
	addConversation(newConversation: Conversation): void,
	markConversationRead(conversationID: LocalConversationID): void
}

export default function useConversationState(activeConversationID: LocalConversationID | undefined, interactive: boolean = false): ConversationsState {
	const [conversations, setConversations] = useState<Conversation[] | undefined>(undefined);
	const pendingConversationDataMap = useRef(new Map<RemoteConversationID, ConversationItem[]>()).current;
	
	const applyUpdateMessages = useCallback(async (newItems: ConversationItem[]) => {
		//Sort new items into their conversations
		const sortedConversationItems = newItems.reduce<Map<MixedConversationID, ConversationItem[]>>((accumulator, item) => {
			//Get this item's ID
			const chatID = getConversationItemMixedID(item);
			if(chatID === undefined) return accumulator;
			
			//Get the message array for the message's conversation
			let array: ConversationItem[] | undefined = accumulator.get(chatID);
			if(array === undefined) {
				array = [];
				accumulator.set(chatID, array);
			}
			
			//Add the item to the array
			array.push(item);
			
			return accumulator;
		}, new Map());
		
		// Queue updates until the Mac returns metadata for a newly discovered chat.
		// Only issue one lookup per GUID while a request is in flight.
		const missing: RemoteConversationID[] = [];
		for(const [chatID, items] of sortedConversationItems) {
			if(!conversations || !isRemoteConversationID(chatID) ||
				conversations.some(chat => !chat.localOnly && chat.guid === chatID)) continue;
			const pending = pendingConversationDataMap.get(chatID);
			if(pending) pending.push(...items);
			else {
				pendingConversationDataMap.set(chatID, items);
				missing.push(chatID);
			}
		}

		if(missing.length) {
			ConnectionManager.fetchConversationInfo(missing).then(result => {
				for(const [guid, chat] of result) {
					if(!chat) pendingConversationDataMap.delete(guid);
				}
				// Merge into the latest state, including any chats added during the request.
				setConversations(current => {
					if(!current) return current;
					const updated = [...current];
					for(const [, chat] of result) {
						if(!chat || updated.some(existing => !existing.localOnly && existing.guid === chat.guid)) continue;
						const index = updated.findIndex(existing => existing.localOnly &&
							existing.service === chat.service && arrayContainsAll(existing.members, chat.members, normalizeAddress));
						if(index === -1) sortInsertConversation(updated, chat);
						else updated[index] = {...chat, localID: updated[index].localID, preview: updated[index].preview};
					}
					return updated;
				});
			}).catch(() => {
				for(const guid of missing) pendingConversationDataMap.delete(guid);
			});
		}

		//Updating conversations
		setConversations((conversations) => {
			//Ignore if we haven't loaded conversations yet
			if(conversations === undefined) return undefined;
			
			//Cloning the conversation array
			const pendingConversationArray = [...conversations];
			
			for(const [chatID, conversationItems] of sortedConversationItems.entries()) {
				//Match the conversation to a local conversation
				const matchedConversationIndex = getConversationIndex(pendingConversationArray, chatID);
				if(matchedConversationIndex === -1) continue;
				
				//Filter out non-message items
				const conversationMessages = conversationItems.filter((item): item is MessageItem => item.itemType === ConversationItemType.Message);
				
				//Ignore if there are no message items
				if(conversationMessages.length === 0) continue;
				
				//Get the latest message
				const latestMessage = conversationMessages.reduce((lastMessage, message) => message.date > lastMessage.date ? message : lastMessage);
				
				//Create the updated conversation
				const updatedConversation: Conversation = {
					...pendingConversationArray[matchedConversationIndex],
					preview: messageItemToConversationPreview(latestMessage)
				};
				if(activeConversationID !== updatedConversation.localID && latestMessage.sender !== undefined) {
					updatedConversation.unreadMessages = true;
				}
				
				//Re-sort the conversation into the list
				sortInsertConversation(pendingConversationArray, updatedConversation, matchedConversationIndex);
			}
			
			//Applying side effects
			for(const conversationItem of newItems) {
				if(conversationItem.itemType === ConversationItemType.ParticipantAction) {
					//Get the targeted conversation
					const matchedConversationIndex = getConversationIndex(pendingConversationArray, getConversationItemMixedID(conversationItem));
					if(matchedConversationIndex === -1) continue;
					
					//If we're the target, we can ignore this as we don't show up in our own copy of the member list
					if(conversationItem.target === undefined) continue;
					
					//Update the conversation members
					if(conversationItem.type === ParticipantActionType.Join) {
						pendingConversationArray[matchedConversationIndex] = {
							...pendingConversationArray[matchedConversationIndex],
							members: pendingConversationArray[matchedConversationIndex].members.concat(conversationItem.target)
						};
					} else if(conversationItem.type === ParticipantActionType.Leave) {
						pendingConversationArray[matchedConversationIndex] = {
							...pendingConversationArray[matchedConversationIndex],
							members: pendingConversationArray[matchedConversationIndex].members.filter((member) => member !== conversationItem.target)
						};
					}
				} else if(conversationItem.itemType === ConversationItemType.ChatRenameAction) {
					//Get the targeted conversation
					const matchedConversationIndex = getConversationIndex(pendingConversationArray, getConversationItemMixedID(conversationItem));
					if(matchedConversationIndex === -1) continue;
					
					//Rename the conversation
					pendingConversationArray[matchedConversationIndex] = {
						...pendingConversationArray[matchedConversationIndex],
						name: conversationItem.chatName
					};
				}
			}
			
			return pendingConversationArray;
		});
		
		if(interactive) {
			//Map the active conversation ID to a server GUID
			const activeConversation = conversations?.find((conversation) => conversation.localID === activeConversationID);
			const activeConversationGUID: RemoteConversationID | undefined =
				activeConversation !== undefined && !activeConversation.localOnly ? activeConversation.guid : undefined;
			
			//Get if the window is focused
			const hasFocus = await getPlatformUtils().hasFocus();
			
			//Get whether a message is received in the currently selected conversation
			const activeConversationUpdated = hasFocus && newItems.some((item) => {
				//If the new item isn't an incoming message, ignore it
				if(item.itemType !== ConversationItemType.Message || item.sender === undefined) {
					return false;
				}
				
				return item.chatGuid === activeConversationGUID;
			});
			
			//Collect messages that should cause a notification to be displayed
			const notificationMessages = new Map(
				Array.from(sortedConversationItems.entries()).map(([chatID, messages]): [RemoteConversationID, MessageItem[]] | undefined => {
					if(!isRemoteConversationID(chatID)) return undefined;
					
					//Make sure this conversation is available and linked
					if(conversations === undefined ||
						!conversations.some((conversation) => !conversation.localOnly && conversation.guid === chatID)) {
						return undefined;
					}
					
					//Make sure we're not displaying messages for the currently focused conversation.
					//in this case, we should play a sound instead
					if(hasFocus && chatID === activeConversationGUID) {
						return undefined;
					}
					
					//Collect outgoing messages
					const notificationMessages = messages.filter((message): message is MessageItem => {
						return message.itemType === ConversationItemType.Message &&
							message.sender !== undefined;
					});
					
					//If we have no messages, skip creating an entry
					if(notificationMessages.length === 0) {
						return undefined;
					}
					
					//Add the entry to the map
					return [
						chatID,
						notificationMessages
					];
				}).filter((entry): entry is [RemoteConversationID, MessageItem[]] => entry !== undefined)
			);
			
			if(notificationMessages.size > 0) {
				if(hasFocus) {
					//If we have focus, play a notification sound
					playSoundNotification();
				} else {
					//Otherwise show notifications
					for(const [chatGUID, messages] of notificationMessages.entries()) {
						//Finding the conversation
						const conversation = conversations?.find((conversation): conversation is LinkedConversation => !conversation.localOnly && conversation.guid === chatGUID);
						if(conversation === undefined) continue;
						
						//Sending a notification
						getNotificationUtils().showMessageNotifications(conversation, messages);
					}
				}
			} else {
				if(activeConversationUpdated) {
					playSoundMessageIn();
				}
			}
		}
	}, [activeConversationID, conversations, setConversations, pendingConversationDataMap, interactive]);
	
	//Subscribe to message updates
	useEffect(() => {
		ConnectionManager.messageUpdateEmitter.subscribe(applyUpdateMessages);
		return () => ConnectionManager.messageUpdateEmitter.unsubscribe(applyUpdateMessages);
	}, [applyUpdateMessages]);
	
	// Replay only after this session's listeners know the new server GUID.
	useEffect(() => {
		if(!conversations || !pendingConversationDataMap.size) return;
		for(const chat of conversations) {
			if(chat.localOnly) continue;
			const items = pendingConversationDataMap.get(chat.guid);
			if(!items) continue;
			pendingConversationDataMap.delete(chat.guid);
			localMessageCache.delete(chat.localID);
			ConnectionManager.messageUpdateEmitter.notify(items);
		}
	}, [conversations, pendingConversationDataMap]);

	//Subscribe to modifier updates
	useEffect(() => {
		if(!interactive) return;
		
		const listener = (modifierArray: MessageModifier[]) => {
			//Play a tapback sound
			if(modifierArray.some((modifier) => isModifierTapback(modifier) && modifier.isAddition)) {
				playSoundTapback();
			}
		};
		modifierUpdateEmitter.subscribe(listener);
		return () => modifierUpdateEmitter.unsubscribe(listener);
	}, [interactive]);
	
	const loadConversations = useCallback((): Promise<Conversation[]> => {
		return ConnectionManager.fetchConversations().then((conversations) => {
			setConversations(conversations);
			return conversations;
		});
	}, [setConversations]);
	
	//Adds a new conversation at the top of the list
	const addConversation = useCallback((newConversation: Conversation) => {
		setConversations((conversations) => {
			//Ignore if the conversations are still loading
			if(conversations === undefined) return conversations;
			
			return [newConversation].concat(conversations);
		});
	}, [setConversations]);
	
	//Marks the conversation with the specified ID as read
	const markConversationRead = useCallback((conversationID: LocalConversationID) => {
		setConversations((conversations) => {
			if(conversations === undefined) return conversations;
			
			//Copy the conversations array
			const pendingConversations = [...conversations];
			
			//Find the conversation
			const conversationIndex = pendingConversations.findIndex((conversation) => !conversation.localOnly && conversation.localID === conversationID);
			if(conversationIndex === -1) return conversations;
			
			//Update the conversation
			pendingConversations[conversationIndex] = {
				...pendingConversations[conversationIndex],
				unreadMessages: false
			};
			
			return pendingConversations;
		});
	}, [setConversations]);
	
	return {
		conversations,
		loadConversations,
		addConversation,
		markConversationRead
	};
}

/**
 * Sorts a conversation into a conversation list
 * @param array The array of conversations to insert to
 * @param conversation The conversation to insert
 * @param existingIndex The existing index of the conversation, which if provided,
 * will cause the conversation at this index to be removed from the list
 */
function sortInsertConversation(array: Conversation[], conversation: Conversation, existingIndex?: number) {
	//Remove the conversation from the list
	if(existingIndex !== undefined) {
		array.splice(existingIndex, 1);
	}
	
	//Re-insert the conversation into the list
	let olderConversationIndex = array.findIndex((existingConversation) => existingConversation.preview.date < conversation.preview.date);
	if(olderConversationIndex === -1) olderConversationIndex = array.length;
	array.splice(olderConversationIndex, 0, conversation);
}

/**
 * Gets the index of the conversation with the specified ID from the conversation array
 */
function getConversationIndex(conversations: Conversation[], chatID: MixedConversationID | undefined): number {
	if(isRemoteConversationID(chatID)) {
		//Match GUID
		return conversations.findIndex((conversation) => !conversation.localOnly && conversation.guid === chatID);
	} else if(isLocalConversationID(chatID)) {
		//Match local ID
		return conversations.findIndex((conversation) => conversation.localID === chatID);
	} else {
		return -1;
	}
}
