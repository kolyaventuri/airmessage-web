import {ConnectionErrorCode} from "../../data/stateCodes";
import {decryptData, encryptData} from "../../util/encryptionUtils";
import TaskQueue from "../../util/taskQueue";
import {checkDirectFrame, directFrame, directHeaderSize} from "./framing";

export default class DataProxyDirect {
	listener?: {
		onOpen(): void;
		onClose(reason: ConnectionErrorCode): void;
		onMessage(data: ArrayBuffer, encrypted: boolean): void;
	};
	private readonly outgoing = new TaskQueue();
	private readonly incoming = new TaskQueue();
	private socket?: WebSocket;
	private timeout?: ReturnType<typeof setTimeout>;

	start() {
		const url = new URL("/airmessage", location.href);
		url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
		let socket: WebSocket;
		try {
			socket = new WebSocket(url);
		} catch {
			this.listener?.onClose(ConnectionErrorCode.InternalError);
			return;
		}
		this.socket = socket;
		socket.binaryType = "arraybuffer";
		this.timeout = setTimeout(() => this.stop(), 10_000);
		socket.onopen = () => {
			clearTimeout(this.timeout);
			this.listener?.onOpen();
		};
		socket.onclose = () => {
			// Finish pending decryptions before reporting a remote disconnect.
			void this.incoming.enqueue(async () => {
				if(socket === this.socket) this.stop();
			});
		};
		socket.onmessage = ({data}: MessageEvent<ArrayBuffer>) => {
			this.incoming.enqueue(async () => {
				if(socket !== this.socket) return;
				if(!(data instanceof ArrayBuffer)) throw new TypeError("Expected a binary frame");
				const {encrypted} = checkDirectFrame(new Uint8Array(data));
				const payload = data.slice(directHeaderSize);
				const message = encrypted ? await decryptData(payload) : payload;
				if(socket === this.socket) this.listener?.onMessage(message, encrypted);
			}).catch(() => this.stop(ConnectionErrorCode.BadRequest));
		};
	}

	stop(reason = ConnectionErrorCode.Connection) {
		const socket = this.socket;
		if(!socket) return;
		clearTimeout(this.timeout);
		this.socket = undefined;
		socket.onopen = socket.onmessage = socket.onclose = null;
		socket.close();
		this.listener?.onClose(reason);
	}

	send(data: ArrayBuffer, encrypt: boolean) {
		const socket = this.socket;
		if(!socket) return;
		this.outgoing.enqueue(async () => {
			if(socket !== this.socket) return;
			const payload = encrypt ? await encryptData(data) : data;
			if(socket === this.socket) socket.send(directFrame(payload, encrypt));
		}).catch(() => this.stop(ConnectionErrorCode.InternalError));
	}
}
