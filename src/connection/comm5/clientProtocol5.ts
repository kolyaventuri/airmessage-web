import type ClientComm5 from "./clientComm5";
import AirUnpacker from "./airUnpacker";
import {deflate, inflate} from "pako";
import {getInstallationID} from "../../util/installationUtils";
import AirPacker from "./airPacker";
import {
	AttachmentItem,
	ChatRenameAction,
	Conversation,
	ConversationItem,
	LinkedConversation,
	MessageItem,
	MessageModifier,
	ParticipantAction,
	StatusUpdate,
	StickerItem,
	TapbackItem
} from "../../data/blocks";
import {
	AttachmentRequestErrorCode,
	ConnectionErrorCode,
	ConversationItemType,
	ConversationPreviewType,
	CreateChatErrorCode,
	FaceTimeInitiateCode,
	MessageError,
	MessageErrorCode,
	MessageModifierType,
	MessageStatusCode,
	ParticipantActionType,
	TapbackType
} from "../../data/stateCodes";
import SparkMD5 from "spark-md5";
import {InflatorAccumulator} from "../transferAccumulator";
import {encryptData, isCryptoPasswordAvailable} from "shared/util/encryptionUtils";
import {generateConversationLocalID} from "shared/util/conversationUtils";
import ConversationTarget from "shared/data/conversationTarget";
import {arrayBufferToHex} from "shared/util/encodingUtils";

const attachmentChunkSize = 2 * 1024 * 1024; //2 MiB

//Top-level net header type values
const nhtClose = 0;
const nhtPing = 1;
const nhtPong = 2;

const nhtAuthentication = 101;

const nhtMessageUpdate = 200;
const nhtTimeRetrieval = 201;
const nhtIDRetrieval = 202;
const nhtConversationUpdate = 206;
const nhtModifierUpdate = 207;
const nhtAttachmentReq = 208;
const nhtAttachmentReqConfirm = 209;
const nhtAttachmentReqFail = 210;
const nhtIDUpdate = 211;

const nhtLiteConversationRetrieval = 300;
const nhtLiteThreadRetrieval = 301;

const nhtSendResult = 400;
const nhtSendTextExisting = 401;
const nhtSendTextNew = 402;
const nhtSendFileExisting = 403;
const nhtSendFileNew = 404;
const nhtCreateChat = 405;

const nhtFaceTimeCreateLink = 600; //Create a new FaceTime link
const nhtFaceTimeOutgoingInitiate = 601; //Initiate a new FaceTime call
const nhtFaceTimeOutgoingHandled = 602; //Notify a client that an outgoing call has been accepted or rejected
const nhtFaceTimeIncomingCallerUpdate = 603; //Notify clients that there is a new incoming call
const nhtFaceTimeIncomingHandle = 604; //Client -> Server: accept or reject the incoming call and return its link
const nhtFaceTimeDisconnect = 605; //Client -> Server: Drop the current call

//State codes
enum NRCMessageReceiptState {
	Idle = 0,
	Sent = 1,
	Delivered = 2,
	Read = 3
}

enum NRCMessageDBState {
	OK,
	Unknown, //Unknown error code
	Network, //Network error
	Unregistered //Not registered with iMessage
}

//Result codes
enum NRCAuthenticationResult {
	OK = 0,
	Unauthorized = 1,
	BadRequest = 2
}

enum NRCAttachmentError {
	NotFound = 1, //File GUID not found
	NotSaved = 2, //File (on disk) not found
	Unreadable = 3, //No access to file
	IOError = 4 //I/O error
}

enum NRCSendResult {
	OK = 0, //Message sent successfully
	ScriptError = 1, //Some unknown AppleScript error
	BadRequest = 2, //Invalid data received
	Unauthorized = 3, //System rejected request to send message
	NoConversation = 4, //A valid conversation wasn't found
	RequestTimeout = 5, //File data blocks stopped being received
	InternalError = 6 //Internal server error
}

enum NRCCreateChatResult {
	OK = 0,
	ScriptError = 1, //Some unknown AppleScript error
	BadRequest = 2, //Invalid data received
	Unauthorized = 3, //System rejected request to send message
	NotSupported = 4 //Operation not supported by the server
}

enum NRCFaceTimeCallInitiate {
	OK = 0, //Call initiated
	BadMembers = 1, //Members are not available on FaceTime
	AppleScriptError = 2 //AppleScript error
}

enum NRCFaceTimeCallHandled {
	Accepted = 0, //Call accepted
	Rejected = 1, //Call rejected
	Error = 2 //An error occurred
}

//Item types
enum NSTConversationItemType {
	Message = 0,
	ParticipantAction = 1,
	ChatRename = 2
}

enum NSTModifierType {
	Activity,
	Sticker,
	Tapback
}

enum NSTGroupActionType {
	Unknown = 0,
	Join = 1,
	Leave = 2
}

export default class ClientProtocol5 {
	private authenticated = false;

	constructor(private readonly communicationsManager: ClientComm5, readonly subVersion: 4 | 5) {}

	private get dataProxy() {
		return this.communicationsManager.dataProxy;
	}

	processData(data: ArrayBuffer, wasEncrypted: boolean): void {
		//Notifying the communications manager of a new incoming message
		this.communicationsManager.listener?.onPacket();

		try {
			//Unpacking the message
			const unpacker = new AirUnpacker(data);
			const messageType = unpacker.unpackInt();

			//Processing the message data
			if(wasEncrypted && this.authenticated) {
				this.processDataSecure(messageType, unpacker);
			} else {
				this.processControlPacket(messageType, unpacker, wasEncrypted);
			}
		} catch(error) {
			console.warn(error);
		}
	}

	private processControlPacket(messageType: number, unpacker: AirUnpacker, secure: boolean) {
		switch(messageType) {
			case nhtClose:
				this.communicationsManager.disconnect(ConnectionErrorCode.Connection);
				break;
			case nhtPing: {
				//Replying with a pong
				const packer = new AirPacker();
				packer.packInt(nhtPong);
				this.dataProxy.send(packer.toArrayBuffer(), false);

				break;
			}
			case nhtAuthentication:
				if(!this.authenticated) this.handleMessageAuthentication(unpacker, secure);
				break;
		}
	}

	private processDataSecure(messageType: number, unpacker: AirUnpacker) {
		if(this.subVersion === 4 && messageType >= nhtFaceTimeCreateLink) return;
		switch(messageType) {
			case nhtMessageUpdate:
			case nhtTimeRetrieval:
				this.handleMessageUpdate(unpacker);
				break;
			case nhtConversationUpdate:
				this.handleConversationUpdate(unpacker);
				break;
			case nhtModifierUpdate:
				this.handleModifierUpdate(unpacker);
				break;
			case nhtAttachmentReq:
				this.handleMessageAttachmentRequest(unpacker);
				break;
			case nhtAttachmentReqConfirm:
				this.handleMessageAttachmentRequestConfirm(unpacker);
				break;
			case nhtAttachmentReqFail:
				this.handleMessageAttachmentRequestFail(unpacker);
				break;
			case nhtIDUpdate:
				this.handleMessageIDUpdate(unpacker);
				break;
			case nhtLiteConversationRetrieval:
				this.handleMessageLiteConversationRetrieval(unpacker);
				break;
			case nhtLiteThreadRetrieval:
				this.handleMessageLiteThreadRetrieval(unpacker);
				break;
			case nhtSendResult:
				this.handleMessageSendResult(unpacker);
				break;
			case nhtCreateChat:
				this.handleMessageCreateChat(unpacker);
				break;
			case nhtFaceTimeCreateLink:
				this.handleMessageFaceTimeCreateLink(unpacker);
				break;
			case nhtFaceTimeOutgoingInitiate:
				this.handleMessageFaceTimeOutgoingInitiate(unpacker);
				break;
			case nhtFaceTimeOutgoingHandled:
				this.handleMessageFaceTimeOutgoingHandled(unpacker);
				break;
			case nhtFaceTimeIncomingCallerUpdate:
				this.handleMessageFaceTimeIncomingCallerUpdate(unpacker);
				break;
			case nhtFaceTimeIncomingHandle:
				this.handleMessageFaceTimeIncomingHandle(unpacker);
				break;
			default:
				this.processControlPacket(messageType, unpacker, true);
				break;
		}
	}

	private handleMessageAuthentication(unpacker: AirUnpacker, secure: boolean) {
		//Reading the result code
		const resultCode = unpacker.unpackInt();

		//Disconnecting if the authentication didn't go through
		if(resultCode !== NRCAuthenticationResult.OK) {
			switch(resultCode) {
				case NRCAuthenticationResult.BadRequest:
					this.communicationsManager.disconnect(ConnectionErrorCode.BadRequest);
					break;
				case NRCAuthenticationResult.Unauthorized:
					this.communicationsManager.disconnect(ConnectionErrorCode.Unauthorized);
					break;
				default:
					this.communicationsManager.disconnect(ConnectionErrorCode.Connection);
					break;
			}

			return;
		}

		// Password-protected servers send rejection codes in cleartext, but
		// their successful authentication response must be encrypted.
		if(!secure) {
			this.communicationsManager.disconnect(ConnectionErrorCode.BadRequest);
			return;
		}

		//Reading the server's information
		unpacker.unpackString(); // Installation ID
		unpacker.unpackString(); // Device name
		unpacker.unpackString(); // System version
		unpacker.unpackString(); // Software version
		let supportsFaceTime = false;
		if(this.subVersion === 5) {
			unpacker.unpackString(); // Server user name
			supportsFaceTime = unpacker.unpackBoolean();
		}
		this.authenticated = true;

		//Notifying the communications manager
		this.communicationsManager.onHandshake(supportsFaceTime);
	}

	private handleMessageUpdate(unpacker: AirUnpacker) {
		const messages = unpackArray(unpacker, unpackConversationItem).reverse();
		this.communicationsManager.listener?.onMessageUpdate(messages);
	}

	private handleConversationUpdate(unpacker: AirUnpacker) {
		const conversations = unpackArray(unpacker, unpackRequestedConversation);
		this.communicationsManager.listener?.onConversationUpdate(conversations);
	}

	private handleModifierUpdate(unpacker: AirUnpacker) {
		const modifiers = unpackArray(unpacker, unpackModifier);
		this.communicationsManager.listener?.onModifierUpdate(modifiers);
	}

	private handleMessageAttachmentRequest(unpacker: AirUnpacker) {
		//Reading the response data
		const requestID = unpacker.unpackShort();
		const requestIndex = unpacker.unpackInt();
		let downloadFileName: string | undefined = undefined;
		let downloadFileType: string | undefined = undefined;
		let fileLength: number | undefined = undefined;
		if(requestIndex === 0) {
			downloadFileName = unpacker.unpackNullableString();
			downloadFileType = unpacker.unpackNullableString();
			fileLength = unpacker.unpackLong();
		}
		const isLast = unpacker.unpackBoolean();

		const fileData = unpacker.unpackPayload();

		const listener = this.communicationsManager.listener;
		try {
			if(fileLength !== undefined) {
				listener?.onFileRequestStart(requestID, downloadFileName, downloadFileType, fileLength, new InflatorAccumulator(fileLength));
			}
			listener?.onFileRequestData(requestID, fileData);
			if(isLast) listener?.onFileRequestComplete(requestID);
		} catch {
			listener?.onFileRequestFail(requestID, AttachmentRequestErrorCode.BadResponse);
		}
	}

	private handleMessageAttachmentRequestConfirm(unpacker: AirUnpacker) {
		//Reading the response data
		//const requestID = unpacker.unpackShort();
	}

	private handleMessageAttachmentRequestFail(unpacker: AirUnpacker) {
		//Reading the response data
		const requestID = unpacker.unpackShort();
		const errorCode = mapAttachmentErrorCode(unpacker.unpackInt());

		//Notifying the communications manager
		this.communicationsManager.listener?.onFileRequestFail(requestID, errorCode);
	}

	private handleMessageIDUpdate(unpacker: AirUnpacker) {
		const messageID = unpacker.unpackLong();

		//Notifying the communications manager
		this.communicationsManager.listener?.onIDUpdate(messageID);
	}

	private handleMessageLiteConversationRetrieval(unpacker: AirUnpacker) {
		const conversations = unpackArray(unpacker, unpackPreviewConversation);

		this.communicationsManager.listener?.onMessageConversations(conversations);
	}

	private handleMessageLiteThreadRetrieval(unpacker: AirUnpacker) {
		const chatGUID = unpacker.unpackString();
		const firstMessageID: number | undefined = unpacker.unpackBoolean() ? unpacker.unpackLong() : undefined;
		//Unlike Android, the bottom of the chat is index 0
		const conversationItems = unpackArray(unpacker, unpackConversationItem).reverse();

		this.communicationsManager.listener?.onMessageThread(chatGUID, firstMessageID, conversationItems);
	}

	private handleMessageSendResult(unpacker: AirUnpacker) {
		const requestID = unpacker.unpackShort();
		const errorCode = mapMessageErrorCode(unpacker.unpackInt());
		const details = unpacker.unpackNullableString();

		const messageError: MessageError | undefined = errorCode === undefined ? undefined : {code: errorCode, detail: details};

		this.communicationsManager.listener?.onSendMessageResponse(requestID, messageError);
	}

	private handleMessageCreateChat(unpacker: AirUnpacker) {
		const requestID = unpacker.unpackShort();
		const errorCode = mapCreateChatCode(unpacker.unpackInt());
		const details = unpacker.unpackNullableString();

		this.communicationsManager.listener?.onCreateChatResponse(requestID, errorCode, details);
	}

	private handleMessageFaceTimeCreateLink(unpacker: AirUnpacker) {
		//Reading the message
		let link: string | undefined = undefined;
		const linkOK = unpacker.unpackBoolean();
		if(linkOK) link = unpacker.unpackString();

		this.communicationsManager.listener?.onFaceTimeNewLink(link);
	}

	private handleMessageFaceTimeOutgoingInitiate(unpacker: AirUnpacker) {
		//Reading the message
		const resultCode = mapFaceTimeInitiateCode(unpacker.unpackInt());
		const errorDetails = unpacker.unpackNullableString();

		//Mapping the result code to a local error code
		this.communicationsManager.listener?.onFaceTimeOutgoingCallInitiated(resultCode, errorDetails);
	}

	private handleMessageFaceTimeOutgoingHandled(unpacker: AirUnpacker) {
		//Reading the message
		const resultCode = unpacker.unpackInt();

		if(resultCode === NRCFaceTimeCallHandled.Accepted) {
			//Our call was accepted :)
			const faceTimeLink = unpacker.unpackString();
			this.communicationsManager.listener?.onFaceTimeOutgoingCallAccepted(faceTimeLink);
		} else if(resultCode === NRCFaceTimeCallHandled.Rejected) {
			//Our call was rejected
			this.communicationsManager.listener?.onFaceTimeOutgoingCallRejected();
		} else if(resultCode === NRCFaceTimeCallHandled.Error) {
			//Something went wrong
			const errorDetails = unpacker.unpackNullableString();
			this.communicationsManager.listener?.onFaceTimeOutgoingCallError(errorDetails);
		}
	}

	private handleMessageFaceTimeIncomingCallerUpdate(unpacker: AirUnpacker) {
		const caller = unpacker.unpackNullableString();
		this.communicationsManager.listener?.onFaceTimeIncomingCall(caller);
	}

	private handleMessageFaceTimeIncomingHandle(unpacker: AirUnpacker) {
		const ok = unpacker.unpackBoolean();
		if(ok) {
			const faceTimeLink = unpacker.unpackString();
			this.communicationsManager.listener?.onFaceTimeIncomingCallHandled(faceTimeLink);
		} else {
			const errorDetails = unpacker.unpackNullableString();
			this.communicationsManager.listener?.onFaceTimeIncomingCallError(errorDetails);
		}
	}

	sendPing(): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtPing);
		this.dataProxy.send(packer.toArrayBuffer(), false);

		return true;
	}

	async sendAuthenticationRequest(unpacker: AirUnpacker): Promise<boolean> {
		if(!unpacker.unpackBoolean()) {
			this.communicationsManager.disconnect(ConnectionErrorCode.BadRequest);
			return false;
		}
		if(!isCryptoPasswordAvailable()) {
			this.communicationsManager.disconnect(ConnectionErrorCode.Unauthorized);
			return false;
		}

		const request = new AirPacker();
		request.packInt(nhtAuthentication);
		const registration = new AirPacker();
		registration.packPayload(unpacker.unpackPayload());
		const browser = browserName(navigator.userAgent);
		registration.packString(getInstallationID());
		registration.packString(browser === "Browser" ? "AirMessage for web" : `AirMessage for web (${browser})`);
		registration.packString(browser.toLowerCase());

		// The challenge and registration are encrypted together, then put
		// inside the otherwise unencrypted authentication packet.
		request.packPayload(await encryptData(registration.toArrayBuffer()));
		this.dataProxy.send(request.toArrayBuffer(), false);
		return true;
	}

	sendMessage(requestID: number, conversation: ConversationTarget, message: string): boolean {
		const packer = new AirPacker();
		if(conversation.type === "linked") packer.packInt(nhtSendTextExisting);
		else packer.packInt(nhtSendTextNew);
		packer.packShort(requestID);
		packDestination(packer, conversation);
		if(conversation.type === "unlinked") packer.packString(conversation.service);
		packer.packString(message);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	async sendFile(requestID: number, conversation: ConversationTarget, file: File, progressCallback: (bytesUploaded: number) => void): Promise<string> {
		try {
			const data = await file.arrayBuffer();
			const checksum = SparkMD5.ArrayBuffer.hash(data);
			const compressed = deflate(new Uint8Array(data));
			for(let offset = 0, index = 0; offset < compressed.length; offset += attachmentChunkSize, index++) {
				const end = Math.min(offset + attachmentChunkSize, compressed.length);
				const packet = new AirPacker(end - offset + 128);
				packet.packInt(conversation.type === "linked" ? nhtSendFileExisting : nhtSendFileNew);
				packet.packShort(requestID);
				packet.packInt(index);
				packet.packBoolean(end === compressed.length);

				// 5.4 sends the target before every payload. 5.5 sends it
				// after the file name on the first packet only.
				if(this.subVersion === 4) packDestination(packet, conversation);
				packet.packPayload(compressed.subarray(offset, end));
				if(index === 0) {
					packet.packString(file.name);
					if(this.subVersion === 5) packDestination(packet, conversation);
					if(conversation.type === "unlinked") packet.packString(conversation.service);
				}
				this.dataProxy.send(packet.toArrayBuffer(), true);
				progressCallback(Math.round(end / compressed.length * file.size));
			}
			return checksum;
		} catch {
			return Promise.reject({code: MessageErrorCode.LocalIO} as MessageError);
		}
	}

	requestAttachmentDownload(requestID: number, attachmentGUID: string): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtAttachmentReq);

		packer.packShort(requestID);
		packer.packInt(attachmentChunkSize);
		packer.packString(attachmentGUID);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestLiteConversation(): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtLiteConversationRetrieval);
		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestConversationInfo(chatGUIDs: string[]): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtConversationUpdate);

		packer.packStringArray(chatGUIDs);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestLiteThread(chatGUID: string, firstMessageID?: number): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtLiteThreadRetrieval);
		packer.packString(chatGUID);
		if(firstMessageID !== undefined) {
			packer.packBoolean(true);
			packer.packLong(firstMessageID);
		} else {
			packer.packBoolean(false);
		}
		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestChatCreation(requestID: number, members: string[], service: string): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtCreateChat);

		packer.packShort(requestID);
		packer.packStringArray(members);
		packer.packString(service);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestRetrievalTime(timeLower: Date, timeUpper: Date): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtTimeRetrieval);

		packer.packLong(timeLower.getTime());
		packer.packLong(timeUpper.getTime());

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestRetrievalID(idLower: number, timeLower: Date, timeUpper: Date): boolean {
		const packer = new AirPacker();
		packer.packInt(nhtIDRetrieval);

		packer.packLong(idLower);
		packer.packLong(timeLower.getTime());
		packer.packLong(timeUpper.getTime());

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	requestFaceTimeLink(): boolean {
		if(this.subVersion === 4) return false;
		const packer = new AirPacker();
		packer.packInt(nhtFaceTimeCreateLink);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	initiateFaceTimeCall(addresses: string[]): boolean {
		if(this.subVersion === 4) return false;
		const packer = new AirPacker();
		packer.packInt(nhtFaceTimeOutgoingInitiate);
		packer.packStringArray(addresses);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	handleIncomingFaceTimeCall(caller: string, accept: boolean): boolean {
		if(this.subVersion === 4) return false;
		const packer = new AirPacker();
		packer.packInt(nhtFaceTimeIncomingHandle);
		packer.packString(caller);
		packer.packBoolean(accept);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}

	dropFaceTimeCallServer(): boolean {
		if(this.subVersion === 4) return false;
		const packer = new AirPacker();
		packer.packInt(nhtFaceTimeDisconnect);

		this.dataProxy.send(packer.toArrayBuffer(), true);

		return true;
	}
}

function browserName(userAgent: string) {
	if(/Edg(?:e|A|iOS)?\//.test(userAgent)) return "Edge";
	if(/(?:Firefox|FxiOS)\//.test(userAgent)) return "Firefox";
	if(/(?:Chrome|Chromium|CriOS)\//.test(userAgent)) return "Chrome";
	if(/Safari\//.test(userAgent)) return "Safari";
	return "Browser";
}

function packDestination(packet: AirPacker, target: ConversationTarget) {
	if(target.type === "linked") packet.packString(target.guid);
	else packet.packStringArray(target.members);
}

function unpackPreviewConversation(unpacker: AirUnpacker): LinkedConversation {
	const guid = unpacker.unpackString();
	const service = unpacker.unpackString();
	const name = unpacker.unpackNullableString();

	const members = unpacker.unpackStringArray();

	const previewDate = new Date(unpacker.unpackLong());
	/*const previewSender = */unpacker.unpackNullableString();
	const previewText = unpacker.unpackNullableString();
	const previewSendStyle = unpacker.unpackNullableString();
	const previewAttachments = unpacker.unpackStringArray();

	return {
		localID: generateConversationLocalID(),
		guid: guid,
		service: service,
		name: name,
		members: members,
		preview: {
			type: ConversationPreviewType.Message,
			date: previewDate,
			text: previewText,
			sendStyle: previewSendStyle,
			attachments: previewAttachments
		},
		unreadMessages: false,
		localOnly: false
	};
}

function unpackRequestedConversation(unpacker: AirUnpacker): [string, Conversation | undefined] {
	const guid = unpacker.unpackString();
	const available = unpacker.unpackBoolean();

	if(available) {
		//Unpack the rest of the conversation data and return it
		const service = unpacker.unpackString();
		const name = unpacker.unpackNullableString();

		const members = unpacker.unpackStringArray();

		return [guid, {
			localID: generateConversationLocalID(),
			guid: guid,
			service: service,
			name: name,
			members: members,
			//Placeholder
			preview: {
				type: ConversationPreviewType.ChatCreation,
				date: new Date()
			},
			unreadMessages: false,
			localOnly: false
		}];
	} else {
		//Conversation not available
		return [guid, undefined];
	}
}

function unpackArray<T>(unpacker: AirUnpacker, unpackerFunction: (unpacker: AirUnpacker) => T | null): T[] {
	//Creating the array
	const array: T[] = [];

	//Reading the items
	const count = unpacker.unpackArrayHeader();
	for(let i = 0; i < count; i++) {
		const item = unpackerFunction(unpacker);
		if(item) array.push(item);
	}

	return array;
}

function unpackConversationItem(unpacker: AirUnpacker): ConversationItem | null {
	//Unpacking the shared data
	const itemType = mapCodeConversationItemType(unpacker.unpackInt());
	const serverID = unpacker.unpackLong();
	const guid = unpacker.unpackString();
	const chatGuid = unpacker.unpackString();
	const date = new Date(unpacker.unpackLong());

	switch(itemType) {
		default: {
			console.warn(`Unknown conversation item type ${itemType}`);
			return null;
		}
		case ConversationItemType.Message: {
			const text = unpacker.unpackNullableString();
			const subject = unpacker.unpackNullableString();
			const sender = unpacker.unpackNullableString();
			const attachments = unpackArray(unpacker, unpackAttachment);
			const stickers = unpackArray(unpacker, unpackModifier) as StickerItem[];
			const tapbacks = unpackArray(unpacker, unpackModifier) as TapbackItem[];
			const sendStyle = unpacker.unpackNullableString();
			const statusCode = mapCodeMessageStatus(unpacker.unpackInt());
			const errorCode = mapCodeDBError(unpacker.unpackInt());
			const error: MessageError | undefined = errorCode ? {code: errorCode} : undefined;
			const dateRead = new Date(unpacker.unpackLong());

			return {
				itemType: itemType,
				serverID: serverID,
				guid: guid,
				chatGuid: chatGuid,
				date: date,

				text: text,
				subject: subject,
				sender: sender,
				attachments: attachments,
				stickers: stickers,
				tapbacks: tapbacks,
				sendStyle: sendStyle,
				status: statusCode,
				error: error,
				statusDate: dateRead
			} as MessageItem;
		}
		case ConversationItemType.ParticipantAction: {
			const user = unpacker.unpackNullableString();
			const target = unpacker.unpackNullableString();
			const actionType = mapParticipantActionType(unpacker.unpackInt());

			return {
				itemType: itemType,
				serverID: serverID,
				guid: guid,
				chatGuid: chatGuid,
				date: date,

				type: actionType,
				user: user,
				target: target
			} as ParticipantAction;
		}
		case ConversationItemType.ChatRenameAction: {
			const user = unpacker.unpackNullableString();
			const chatName = unpacker.unpackNullableString();

			return {
				itemType: itemType,
				serverID: serverID,
				guid: guid,
				chatGuid: chatGuid,
				date: date,

				user: user,
				chatName: chatName
			} as ChatRenameAction;
		}
	}
}

function unpackAttachment(unpacker: AirUnpacker): AttachmentItem {
	const guid = unpacker.unpackString();
	const name = unpacker.unpackString();
	const type = unpacker.unpackNullableString() ?? "application/octet-stream";
	const size = unpacker.unpackLong();
	const checksum = unpacker.unpackNullablePayload();
	const checksumString = checksum && arrayBufferToHex(checksum);
	const sort = unpacker.unpackLong();

	return {
		guid: guid,
		name: name,
		type: type,
		size: size,
		checksum: checksumString
	};
}

function unpackModifier(unpacker: AirUnpacker): MessageModifier | null {
	//Unpacking the shared data
	const type = unpacker.unpackInt();
	const messageGuid = unpacker.unpackString();

	switch(type) {
		default:
			console.warn(`Unknown modifier item type ${type}`);
			return null;
		case NSTModifierType.Activity: {
			const status = mapCodeMessageStatus(unpacker.unpackInt());
			const date = new Date(unpacker.unpackLong());

			return {
				type: MessageModifierType.StatusUpdate,
				messageGuid: messageGuid,
				status: status,
				date: date
			} as StatusUpdate;
		}
		case NSTModifierType.Sticker: {
			const index = unpacker.unpackInt();
			/*const fileGUID = */unpacker.unpackString();
			const sender = unpacker.unpackNullableString();
			const date = new Date(unpacker.unpackLong());
			const data = inflate(unpacker.unpackPayload()).slice().buffer;
			const dataType = unpacker.unpackString();

			return {
				type: MessageModifierType.Sticker,
				messageGuid: messageGuid,
				messageIndex: index,
				sender: sender,
				date: date,
				dataType: dataType,
				data: data
			} as StickerItem;
		}
		case NSTModifierType.Tapback: {
			const index = unpacker.unpackInt();
			const sender = unpacker.unpackNullableString();
			const isAddition = unpacker.unpackBoolean();
			const dbTapbackType = unpacker.unpackInt();
			const tapbackType = mapTapbackType(dbTapbackType);
			if(tapbackType === undefined) {
				console.warn(`Unknown Apple tapback type ${dbTapbackType}`);
				return null;
			}

			return {
				type: MessageModifierType.Tapback,
				messageGuid: messageGuid,
				messageIndex: index,
				sender: sender,
				isAddition: isAddition,
				tapbackType: tapbackType
			} as TapbackItem;
		}
	}
}

function mapCodeConversationItemType(code: number): ConversationItemType | undefined {
	switch(code) {
		case NSTConversationItemType.Message:
			return ConversationItemType.Message;
		case NSTConversationItemType.ParticipantAction:
			return ConversationItemType.ParticipantAction;
		case NSTConversationItemType.ChatRename:
			return ConversationItemType.ChatRenameAction;
		default:
			return undefined;
	}
}

function mapCodeMessageStatus(code: number): MessageStatusCode {
	switch(code) {
		default:
		case NRCMessageReceiptState.Idle:
			return MessageStatusCode.Idle;
		case NRCMessageReceiptState.Sent:
			return MessageStatusCode.Sent;
		case NRCMessageReceiptState.Delivered:
			return MessageStatusCode.Delivered;
		case NRCMessageReceiptState.Read:
			return MessageStatusCode.Read;
	}
}

function mapCodeDBError(code: number): MessageErrorCode | undefined {
	switch(code) {
		case NRCMessageDBState.OK:
			return undefined;
		case NRCMessageDBState.Unknown:
		default:
			return MessageErrorCode.ServerUnknown;
		case NRCMessageDBState.Network:
			return MessageErrorCode.AppleNetwork;
		case NRCMessageDBState.Unregistered:
			return MessageErrorCode.AppleUnregistered;
	}
}

function mapParticipantActionType(code: number): ParticipantActionType {
	switch(code) {
		case NSTGroupActionType.Unknown:
		default:
			return ParticipantActionType.Unknown;
		case NSTGroupActionType.Join:
			return ParticipantActionType.Join;
		case NSTGroupActionType.Leave:
			return ParticipantActionType.Leave;
	}
}

function mapAttachmentErrorCode(code: number): AttachmentRequestErrorCode {
	switch(code) {
		case NRCAttachmentError.NotFound:
			return AttachmentRequestErrorCode.ServerNotFound;
		case NRCAttachmentError.NotSaved:
			return AttachmentRequestErrorCode.ServerNotSaved;
		case NRCAttachmentError.Unreadable:
			return AttachmentRequestErrorCode.ServerUnreadable;
		case NRCAttachmentError.IOError:
			return AttachmentRequestErrorCode.ServerIO;
		default:
			return AttachmentRequestErrorCode.ServerUnknown;
	}
}

function mapMessageErrorCode(code: number): MessageErrorCode | undefined {
	switch(code) {
		case NRCSendResult.OK:
			return undefined;
		case NRCSendResult.ScriptError:
		case NRCSendResult.InternalError:
			return MessageErrorCode.ServerExternal;
		case NRCSendResult.BadRequest:
			return MessageErrorCode.ServerBadRequest;
		case NRCSendResult.Unauthorized:
			return MessageErrorCode.ServerUnauthorized;
		case NRCSendResult.NoConversation:
			return MessageErrorCode.AppleNoConversation;
		case NRCSendResult.RequestTimeout:
			return MessageErrorCode.ServerTimeout;
		default:
			return MessageErrorCode.ServerUnknown;
	}
}

function mapCreateChatCode(code: number): CreateChatErrorCode | undefined {
	switch(code) {
		case NRCCreateChatResult.OK:
			return undefined;
		case NRCCreateChatResult.ScriptError:
			return CreateChatErrorCode.ScriptError;
		case NRCCreateChatResult.BadRequest:
			return CreateChatErrorCode.BadRequest;
		case NRCCreateChatResult.Unauthorized:
			return CreateChatErrorCode.Unauthorized;
		case NRCCreateChatResult.NotSupported:
			return CreateChatErrorCode.NotSupported;
		default:
			return CreateChatErrorCode.UnknownExternal;
	}
}

function mapTapbackType(code: number): TapbackType | undefined {
	switch(code) {
		case 0:
			return TapbackType.Love;
		case 1:
			return TapbackType.Like;
		case 2:
			return TapbackType.Dislike;
		case 3:
			return TapbackType.Laugh;
		case 4:
			return TapbackType.Emphasis;
		case 5:
			return TapbackType.Question;
		default:
			return undefined;
	}
}

function mapFaceTimeInitiateCode(code: number): FaceTimeInitiateCode {
	switch(code) {
		case NRCFaceTimeCallInitiate.OK:
			return FaceTimeInitiateCode.OK;
		case NRCFaceTimeCallInitiate.BadMembers:
			return FaceTimeInitiateCode.BadMembers;
		case NRCFaceTimeCallInitiate.AppleScriptError:
		default:
			return FaceTimeInitiateCode.External;
	}
}
