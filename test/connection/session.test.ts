import {beforeEach, afterEach, it, expect, vi} from "vitest";
import {connect, endSession, startSession} from "../../src/connection/connectionManager";
import {directFrame} from "../../src/connection/direct/framing";

const sockets: TestSocket[] = [];

class TestSocket {
	onclose?: () => void;
	onmessage?: (event: {data: ArrayBuffer}) => void;
	send = vi.fn();
	close = vi.fn();
	constructor(readonly url: URL) {
		sockets.push(this);
	}
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal("window", new EventTarget());
	vi.stubGlobal("location", new URL("http://localhost:8080"));
	vi.stubGlobal("WebSocket", TestSocket);
});

afterEach(() => {
	endSession();
	sockets.length = 0;
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

it("retries only the local bridge and cancels pending work on disconnect", async () => {
	startSession();
	connect();
	expect(sockets).toHaveLength(1);
	sockets[0].onclose!();
	await vi.advanceTimersByTimeAsync(8000);
	expect(sockets.map(socket => socket.url.href)).toEqual(["ws://localhost:8080/airmessage", "ws://localhost:8080/airmessage"]);
	sockets[1].onclose!();
	await vi.advanceTimersByTimeAsync(0);
	endSession();
	window.dispatchEvent(new Event("online"));
	await vi.advanceTimersByTimeAsync(30000);
	expect(sockets).toHaveLength(2);
});

it.each([0, 1])("does not register or retry without both a challenge and password (challenge flag %i)", async flag => {
	startSession();
	const info = Uint8Array.of(0, 0, 0, 100, 0, 0, 0, 5, 0, 0, 0, 5, flag);
	sockets[0].onmessage!({data: directFrame(info.buffer, false).buffer});
	await vi.advanceTimersByTimeAsync(30000);
	expect(sockets).toHaveLength(1);
	expect(sockets[0].send).not.toHaveBeenCalled();
	expect(sockets[0].close).toHaveBeenCalledOnce();
	connect();
	expect(sockets).toHaveLength(2);
});

it("keeps the local bridge open when the browser loses internet access", () => {
	startSession();
	window.dispatchEvent(new Event("offline"));
	expect(sockets[0].close).not.toHaveBeenCalled();
});
