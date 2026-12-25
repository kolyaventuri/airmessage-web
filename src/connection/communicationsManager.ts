import type {
	AttachmentRequestErrorCode,
	ConnectionErrorCode,
	CreateChatErrorCode, FaceTimeInitiateCode,
	MessageError
} from "../data/stateCodes";
import type {Conversation, ConversationItem, LinkedConversation, MessageModifier} from "../data/blocks";
import type {TransferAccumulator} from "./transferAccumulator";

export interface CommunicationsManagerListener {
	onOpen(supportsFaceTime: boolean): void;
	onClose(reason: ConnectionErrorCode): void;
	onPacket(): void;
	
	onMessageUpdate(data: ConversationItem[]): void;
	onConversationUpdate(data: [string, Conversation | undefined][]): void;
	onModifierUpdate(data: MessageModifier[]): void;
	
	onFileRequestStart(requestID: number, downloadFileName: string | undefined, downloadFileType: string | undefined, dataLength: number, accumulator: TransferAccumulator): void;
	onFileRequestData(requestID: number, data: ArrayBuffer): void;
	onFileRequestComplete(requestID: number): void;
	onFileRequestFail(requestID: number, error: AttachmentRequestErrorCode): void;
	
	onIDUpdate(messageID: number): void;
	
	onMessageConversations(data: LinkedConversation[]): void;
	onMessageThread(chatGUID: string, firstMessageID: number | undefined, data: ConversationItem[]): void;
	
	onSendMessageResponse(requestID: number, error: MessageError | undefined): void;
	onCreateChatResponse(requestID: number, error: CreateChatErrorCode | undefined, details: string | undefined): void;
	
	onFaceTimeNewLink(faceTimeLink: string | undefined): void;
	onFaceTimeOutgoingCallInitiated(resultCode: FaceTimeInitiateCode, errorDetails: string | undefined): void;
	onFaceTimeOutgoingCallAccepted(faceTimeLink: string): void;
	onFaceTimeOutgoingCallRejected(): void;
	onFaceTimeOutgoingCallError(errorDetails: string | undefined): void;
	onFaceTimeIncomingCall(caller: string | undefined): void;
	onFaceTimeIncomingCallHandled(faceTimeLink: string): void;
	onFaceTimeIncomingCallError(errorDetails: string | undefined): void;
}
