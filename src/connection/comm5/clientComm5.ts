import type {CommunicationsManagerListener} from "../communicationsManager";
import type DataProxyDirect from "../direct/dataProxyDirect";
import AirUnpacker from "./airUnpacker";
import {ConnectionErrorCode, MessageError, MessageErrorCode} from "../../data/stateCodes";
import ClientProtocol5 from "./clientProtocol5";
import ConversationTarget from "shared/data/conversationTarget";

const protocolVersion = 5;
const nhtInformation = 100;

export default class ClientComm5 {
	listener?: CommunicationsManagerListener;
	private protocolManager?: ClientProtocol5;
	private handshakeTimeout?: ReturnType<typeof setTimeout>;

	constructor(readonly dataProxy: DataProxyDirect) {
		dataProxy.listener = {
			onOpen: () => this.startTimeoutTimer(),
			onMessage: (data, encrypted) => this.handleMessage(data, encrypted),
			onClose: reason => {
				clearTimeout(this.handshakeTimeout);
				this.protocolManager = undefined;
				this.listener?.onClose(reason);
			}
		};
	}

	connect() {
		this.dataProxy.start();
	}

	disconnect(reason?: ConnectionErrorCode) {
		this.dataProxy.stop(reason);
	}

	private startTimeoutTimer() {
		clearTimeout(this.handshakeTimeout);
		this.handshakeTimeout = setTimeout(() => this.disconnect(ConnectionErrorCode.Connection), 10_000);
	}

	onHandshake(supportsFaceTime: boolean) {
		clearTimeout(this.handshakeTimeout);
		this.listener?.onOpen(supportsFaceTime);
	}

	private handleMessage(data: ArrayBuffer, encrypted: boolean) {
		if(this.protocolManager) {
			this.protocolManager.processData(data, encrypted);
			return;
		}
		try {
			const unpacker = new AirUnpacker(data);
			if(unpacker.unpackInt() !== nhtInformation) return;
			const major = unpacker.unpackInt();
			const minor = unpacker.unpackInt();
			if(major < protocolVersion || (major === protocolVersion && minor < 4)) {
				this.disconnect(ConnectionErrorCode.ServerOutdated);
				return;
			}
			if(major > protocolVersion || (minor !== 4 && minor !== 5)) {
				this.disconnect(ConnectionErrorCode.ClientOutdated);
				return;
			}

			this.startTimeoutTimer();
			const protocol = new ClientProtocol5(this, minor);
			this.protocolManager = protocol;
			void protocol.sendAuthenticationRequest(unpacker).catch(() => {
				if(this.protocolManager === protocol) this.disconnect(ConnectionErrorCode.BadRequest);
			});
		} catch {
			this.disconnect(ConnectionErrorCode.BadRequest);
		}
	}

	requestAttachmentDownload(requestID: number, attachmentGUID: string): boolean {
		return this.protocolManager?.requestAttachmentDownload(requestID, attachmentGUID) ?? false;
	}

	requestChatCreation(requestID: number, members: string[], service: string): boolean {
		return this.protocolManager?.requestChatCreation(requestID, members, service) ?? false;
	}

	requestRetrievalTime(timeLower: Date, timeUpper: Date): boolean {
		return this.protocolManager?.requestRetrievalTime(timeLower, timeUpper) ?? false;
	}

	requestRetrievalID(idLower: number, timeLower: Date, timeUpper: Date): boolean {
		return this.protocolManager?.requestRetrievalID(idLower, timeLower, timeUpper) ?? false;
	}

	sendMessage(requestID: number, conversation: ConversationTarget, message: string): boolean {
		return this.protocolManager?.sendMessage(requestID, conversation, message) ?? false;
	}

	sendFile(requestID: number, conversation: ConversationTarget, file: File, progressCallback: (bytesUploaded: number) => void): Promise<string> {
		return this.protocolManager?.sendFile(requestID, conversation, file, progressCallback) ?? Promise.reject({code: MessageErrorCode.LocalNetwork} as MessageError);
	}

	sendPing(): boolean {
		if(!this.protocolManager) return false;
		else return this.protocolManager.sendPing();
	}

	requestLiteConversations(): boolean {
		return this.protocolManager?.requestLiteConversation() ?? false;
	}

	requestConversationInfo(chatGUIDs: string[]): boolean {
		return this.protocolManager?.requestConversationInfo(chatGUIDs) ?? false;
	}

	requestLiteThread(chatGUID: string, firstMessageID?: number): boolean {
		return this.protocolManager?.requestLiteThread(chatGUID, firstMessageID) ?? false;
	}

	requestFaceTimeLink(): boolean {
		return this.protocolManager?.requestFaceTimeLink() ?? false;
	}

	initiateFaceTimeCall(addresses: string[]): boolean {
		return this.protocolManager?.initiateFaceTimeCall(addresses) ?? false;
	}

	handleIncomingFaceTimeCall(caller: string, accept: boolean): boolean {
		return this.protocolManager?.handleIncomingFaceTimeCall(caller, accept) ?? false;
	}

	dropFaceTimeCallServer(): boolean {
		return this.protocolManager?.dropFaceTimeCallServer() ?? false;
	}
}
