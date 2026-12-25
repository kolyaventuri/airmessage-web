import {once} from "node:events";
import {createServer as httpServer} from "node:http";
import {createServer as tcpServer, type Server, type Socket} from "node:net";
import {afterEach, expect, it, vi} from "vitest";
import {WebSocket} from "ws";
import {attachDirectBridge} from "../../bridge/directBridge";
import DataProxyDirect from "../../src/connection/direct/dataProxyDirect";
import {checkDirectFrame, directFrame} from "../../src/connection/direct/framing";
import {decryptData, encryptData, setCryptoPassword} from "../../src/util/encryptionUtils";
import {ConnectionErrorCode} from "../../src/data/stateCodes";

const servers: Server[] = [];
const clients: WebSocket[] = [];
const peers = new Set<Socket>();

afterEach(async () => {
	for(const client of clients.splice(0)) client.terminate();
	for(const peer of peers) peer.destroy();
	await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
	vi.unstubAllGlobals();
	await setCryptoPassword(undefined);
});

async function listen(server: Server) {
	server.on("connection", (peer: Socket) => {
		peers.add(peer);
		peer.on("close", () => peers.delete(peer));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	servers.push(server);
	const address = server.address();
	if(!address || typeof address === "string") throw new Error("Missing loopback address");
	return address.port;
}

async function startBridge() {
	const upstream = tcpServer();
	const port = await listen(upstream);
	const server = httpServer();
	attachDirectBridge(server, {host: "127.0.0.1", port});
	const host = `127.0.0.1:${await listen(server)}`;
	const origin = `http://${host}`;
	const endpoint = `ws://${host}/airmessage`;
	return {upstream, origin, endpoint};
}

it("forwards complete binary frames, reassembling both fragmented and coalesced TCP writes", async () => {
	const {upstream, origin, endpoint} = await startBridge();
	const connected = once(upstream, "connection");
	const client = new WebSocket(endpoint, {origin});
	clients.push(client);
	const messages: Buffer[] = [];
	client.on("message", frame => messages.push(frame as Buffer));
	await once(client, "open");
	const [peer] = await connected as [Socket];
	// Same framing as AirMessageTests/ProtocolTests.swift.
	const first = Buffer.from([0, 0, 0, 2, 0, 0xab, 0xcd]);
	const second = Buffer.from([0, 0, 0, 3, 1, 0xab, 0, 0xcd]);
	peer.write(first.subarray(0, 2));
	peer.write(Buffer.concat([first.subarray(2), second]));
	await vi.waitFor(() => expect(messages).toEqual([first, second]));
	const received = once(peer, "data");
	client.send(first);
	expect((await received)[0]).toEqual(first);
	const closed = once(peer, "close");
	client.close();
	await closed;
});

it("passes encrypted payloads end to end and preserves the last server response on EOF", async () => {
	const {upstream, origin} = await startBridge();
	vi.stubGlobal("location", new URL(origin));
	vi.stubGlobal("WebSocket", class extends WebSocket {
		constructor(url: URL) {
			super(url, {origin});
			clients.push(this);
		}
	});
	await setCryptoPassword("loopback password");
	const proxy = new DataProxyDirect();
	const listener = {onOpen: vi.fn(), onMessage: vi.fn(), onClose: vi.fn()};
	proxy.listener = listener;
	const connected = once(upstream, "connection");
	proxy.start();
	const [peer] = await connected as [Socket];
	await vi.waitFor(() => expect(listener.onOpen).toHaveBeenCalledOnce());
	const request = Uint8Array.of(0, 0, 1, 44).buffer;
	const received = once(peer, "data");
	proxy.send(request, true);
	const frame = Uint8Array.from((await received)[0]);
	expect(checkDirectFrame(frame).encrypted).toBe(true);
	expect(await decryptData(frame.slice(5).buffer)).toEqual(request);
	const reply = Uint8Array.of(0, 0, 1, 44, 0, 0, 0, 0).buffer;
	peer.end(directFrame(await encryptData(reply), true));
	await vi.waitFor(() => expect(listener.onClose).toHaveBeenCalledOnce());
	expect(listener.onMessage).toHaveBeenCalledWith(reply, true);
	expect(listener.onClose).toHaveBeenCalledWith(ConnectionErrorCode.Connection);
	proxy.stop();
	expect(listener.onClose).toHaveBeenCalledOnce();
});

it("refuses foreign or absent origins, spoofed hosts, and browser-selected TCP targets before dialing", async () => {
	const {upstream, origin, endpoint} = await startBridge();
	const dialed = vi.fn();
	upstream.on("connection", dialed);
	for(const [url, options] of [
		[endpoint, {origin: "https://other.example"}],
		[endpoint, {}],
		[endpoint, {origin, headers: {host: "other.example"}}],
		[endpoint + "?host=example.org", {origin}]
	] as const) {
		const client = new WebSocket(url, options);
		clients.push(client);
		const [error] = await once(client, "error");
		expect(error.message).toContain("403");
	}
	expect(dialed).not.toHaveBeenCalled();
});

it.each([
	[0, 0, 0, 0, 0],
	[0, 0, 0, 1, 2, 0],
	[0, 0, 0, 2, 0, 1],
	[0, 0, 0, 1, 0, 1, 2],
	[3, 32, 0, 0, 0]
])("rejects invalid direct frames", (...bytes) => {
	expect(() => checkDirectFrame(Uint8Array.from(bytes))).toThrow(RangeError);
});

it("drops a truncated TCP frame without delivering it to the browser", async () => {
	const {upstream, origin, endpoint} = await startBridge();
	upstream.on("connection", peer => peer.end(Buffer.from([0, 0, 0, 2, 0, 1])));
	const client = new WebSocket(endpoint, {origin});
	clients.push(client);
	const received = vi.fn();
	client.on("message", received);
	const [code] = await once(client, "close");
	expect(code).toBe(1011);
	expect(received).not.toHaveBeenCalled();
});

it("rejects malformed browser frames before writing to the TCP peer", async () => {
	const {upstream, origin, endpoint} = await startBridge();
	const received = vi.fn();
	upstream.on("connection", peer => peer.on("data", received));
	const client = new WebSocket(endpoint, {origin});
	clients.push(client);
	await once(client, "open");
	const closed = once(client, "close");
	client.send(Buffer.from([0, 0, 0, 2, 0, 1]));
	expect((await closed)[0]).toBe(1002);
	expect(received).not.toHaveBeenCalled();
});
