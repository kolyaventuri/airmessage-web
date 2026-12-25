import type {IncomingMessage} from "node:http";
import {connect, type Socket} from "node:net";
import type {Duplex} from "node:stream";
import {TLSSocket} from "node:tls";
import {loadEnv, type HttpServer, type Plugin, type PreviewServer, type ViteDevServer} from "vite";
import {WebSocket, WebSocketServer} from "ws";
import {checkDirectFrame, directHeaderSize, maxPacketAllocation, readDirectHeader} from "../src/connection/direct/framing.ts";

type Target = {host: string, port: number};

function isLocalOrigin({socket, headers}: IncomingMessage) {
	const peer = socket.remoteAddress;
	if(peer !== "127.0.0.1" && peer !== "::1" && peer !== "::ffff:127.0.0.1") return false;
	const secure = socket instanceof TLSSocket;
	const port = socket.localPort;
	const suffix = port === (secure ? 443 : 80) ? "" : `:${port}`;
	return ["localhost", "127.0.0.1", "[::1]"].some(host =>
		headers.host === host + suffix && headers.origin === `${secure ? "https" : "http"}://${host}${suffix}`
	);
}

// TCP can split a header or payload across reads, or return multiple frames at once.
async function* readFrames(tcp: Socket) {
	let frame = Buffer.allocUnsafe(directHeaderSize);
	let offset = 0;
	for await(const chunk of tcp) {
		let index = 0;
		while(index < chunk.length) {
			const count = chunk.copy(frame, offset, index);
			offset += count;
			index += count;
			if(offset < frame.length) continue;
			if(offset === directHeaderSize) {
				const {length} = readDirectHeader(frame);
				const header = frame;
				frame = Buffer.allocUnsafe(directHeaderSize + length);
				header.copy(frame);
			} else {
				yield frame;
				frame = Buffer.allocUnsafe(directHeaderSize);
				offset = 0;
			}
		}
	}
	if(offset !== 0) throw new Error("Incomplete AirMessage frame");
}

async function forward(socket: WebSocket, target: Target) {
	const tcp = connect(target);
	tcp.setTimeout(10_000, () => tcp.destroy());
	tcp.once("connect", () => tcp.setTimeout(0));
	socket.on("error", () => tcp.destroy());
	socket.on("close", () => tcp.destroy());
	socket.on("message", (frame, binary) => {
		if(tcp.destroyed || socket.readyState !== WebSocket.OPEN) return;
		try {
			if(!binary || !Buffer.isBuffer(frame)) throw new Error("Expected a binary frame");
			checkDirectFrame(frame);
		} catch {
			socket.close(1002, "Invalid AirMessage frame");
			tcp.destroy();
			return;
		}
		if(!tcp.write(frame)) socket.pause();
	});
	tcp.on("drain", () => socket.resume());
	try {
		for await(const frame of readFrames(tcp)) {
			await new Promise<void>((resolve, reject) => {
				socket.send(frame, error => error ? reject(error) : resolve());
			});
		}
		socket.close();
	} catch {
		socket.close(1011, "AirMessage Server connection failed");
	} finally {
		tcp.destroy();
	}
}

export function attachDirectBridge(server: HttpServer, target: Target) {
	const bridge = new WebSocketServer({
		noServer: true,
		maxPayload: directHeaderSize + maxPacketAllocation - 1,
		perMessageDeflate: false
	});
	server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		// Vite handles upgrades on other paths, including hot module replacement.
		if(request.url?.split("?")[0] !== "/airmessage") return;
		if(request.url !== "/airmessage" || !isLocalOrigin(request)) {
			socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
			return;
		}
		bridge.handleUpgrade(request, socket, head, client => {
			void forward(client, target);
		});
	});
	server.once("close", () => bridge.close());
}

function configure(server: ViteDevServer | PreviewServer) {
	if(!server.httpServer) return;
	const env = loadEnv(server.config.mode, server.config.envDir, "AIRMESSAGE_");
	const host = env.AIRMESSAGE_HOST?.trim() || "127.0.0.1";
	const port = Number(env.AIRMESSAGE_PORT || 1359);
	if(!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error("AIRMESSAGE_PORT must be a TCP port between 1 and 65535");
	}
	attachDirectBridge(server.httpServer, {host, port});
}

export function directBridge(): Plugin {
	return {
		name: "airmessage-direct",
		configureServer: configure,
		configurePreviewServer: configure
	};
}
