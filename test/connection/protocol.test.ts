import {randomBytes} from "node:crypto";
import {deflateSync, inflateSync} from "node:zlib";
import {afterEach, describe, expect, it, vi} from "vitest";
import ClientComm5 from "../../src/connection/comm5/clientComm5";
import ClientProtocol5 from "../../src/connection/comm5/clientProtocol5";
import AirPacker from "../../src/connection/comm5/airPacker";
import AirUnpacker from "../../src/connection/comm5/airUnpacker";
import DataProxyDirect from "../../src/connection/direct/dataProxyDirect";
import {InflatorAccumulator} from "../../src/connection/transferAccumulator";
import {ConnectionErrorCode} from "../../src/data/stateCodes";
import {decryptData, setCryptoPassword} from "../../src/util/encryptionUtils";

// Keep these protocol tests independent of the UI and browser storage.
vi.mock("../../src/util/conversationUtils", () => ({generateConversationLocalID: () => 1}));
vi.mock("../../src/util/installationUtils", () => ({getInstallationID: () => "web-id"}));

function client(subVersion: 4 | 5 = 5) {
	const proxy = new DataProxyDirect();
	const send = vi.spyOn(proxy, "send").mockImplementation(() => {});
	vi.spyOn(proxy, "start").mockImplementation(() => proxy.listener?.onOpen());
	vi.spyOn(proxy, "stop").mockImplementation(reason => proxy.listener?.onClose(reason ?? ConnectionErrorCode.Connection));
	const manager = new ClientComm5(proxy);
	const protocol = new ClientProtocol5(manager, subVersion);
	return {proxy, manager, protocol, send};
}

afterEach(() => setCryptoPassword(undefined));

describe("Swift protocol fixtures", () => {
	it("decodes unaligned signed values and distinguishes empty from absent", () => {
		const packet = new AirPacker(1);
		packet.packBoolean(true);
		packet.packShort(-2);
		packet.packInt(0x01020304);
		packet.packLong(-1);
		packet.packNullableString(null);
		packet.packNullableString("");
		packet.packStringArray(["Résumé", "🧪"]);
		expect(new Uint8Array(packet.toArrayBuffer()).slice(0, 15)).toEqual(
			Uint8Array.of(1, 255, 254, 1, 2, 3, 4, 255, 255, 255, 255, 255, 255, 255, 255)
		);
		const reader = new AirUnpacker(packet.toArrayBuffer());
		expect(reader.unpackBoolean()).toBe(true);
		expect(reader.unpackShort()).toBe(-2);
		expect(reader.unpackInt()).toBe(0x01020304);
		expect(reader.unpackLong()).toBe(-1);
		expect(reader.unpackNullableString()).toBeUndefined();
		expect(reader.unpackNullableString()).toBe("");
		expect(reader.unpackStringArray()).toEqual(["Résumé", "🧪"]);
		expect(() => reader.unpackInt()).toThrow(RangeError);
	});

	it.each([-1, 1, 50 * 1024 * 1024, 0x7fffffff])("rejects impossible lengths and counts (%i)", length => {
		const packet = new AirPacker();
		packet.packInt(length);
		expect(() => new AirUnpacker(packet.toArrayBuffer()).unpackPayload()).toThrow(RangeError);
		expect(() => new AirUnpacker(packet.toArrayBuffer()).unpackStringArray()).toThrow(RangeError);
	});

	it("decrypts the server's AirMessageTests/EncryptionTests.swift Web Crypto fixture", async () => {
		await setCryptoPassword("pässword 🔑");
		const packet = Uint8Array.from(Buffer.from("AAECAwQFBgcICQoLDA0ODxAREhOp1YRXt4mIQCqcl8NHQtU9eCR4huM6nMBTKnZTLSGIbF9iY3I=", "base64"));
		expect(new TextDecoder().decode(await decryptData(packet.buffer))).toBe("AirMessage test 📨");
		packet[packet.length - 1] ^= 1;
		await expect(decryptData(packet.buffer)).rejects.toThrow();
	});

	it("encrypts the challenge and registration together inside an unencrypted 5.5 authentication packet", async () => {
		const {protocol, send} = client();
		await setCryptoPassword("test password");
		const challenge = new Uint8Array(32).fill(77);
		const info = new AirPacker();
		info.packBoolean(true);
		info.packPayload(challenge);
		await protocol.sendAuthenticationRequest(new AirUnpacker(info.toArrayBuffer()));
		const [data, encrypted] = send.mock.calls[0];
		expect(encrypted).toBe(false);
		const request = new AirUnpacker(data);
		expect(request.unpackInt()).toBe(101);
		const secure = new AirUnpacker(await decryptData(request.unpackPayload()));
		expect(new Uint8Array(secure.unpackPayload())).toEqual(challenge);
		expect(secure.unpackString()).toBe("web-id");
		expect(secure.unpackString()).toContain("AirMessage for web");
		expect(secure.unpackString()).toBe("browser");
	});

	it.each([4, 5] as const)("negotiates the 5.%i server response and matching capabilities", async version => {
		await setCryptoPassword("fixture");
		const {manager, proxy} = client();
		const opened = vi.spyOn(manager, "onHandshake");
		const info = new AirPacker();
		info.packInt(100);
		info.packInt(5);
		info.packInt(version);
		info.packBoolean(true);
		info.packPayload(new Uint8Array(32));
		manager.connect();
		proxy.listener!.onMessage(info.toArrayBuffer(), false);
		await vi.waitFor(() => expect(proxy.send).toHaveBeenCalledOnce());
		const auth = new AirPacker();
		auth.packInt(101);
		auth.packInt(0);
		for(const value of ["server-id", "My Mac", "macOS", "Server"]) auth.packString(value);
		if(version === 5) {
			auth.packString("User");
			auth.packBoolean(true);
		}
		proxy.listener!.onMessage(auth.toArrayBuffer(), true);
		expect(opened).toHaveBeenCalledWith(version === 5);
		// Historical server update announcements must not trigger a response.
		for(const code of [500, 501, 502]) {
			const packet = new AirPacker();
			packet.packInt(code);
			packet.packBoolean(false);
			proxy.listener!.onMessage(packet.toArrayBuffer(), true);
		}
		expect(proxy.send).toHaveBeenCalledOnce();
		expect(opened).toHaveBeenCalledOnce();
		expect(proxy.stop).not.toHaveBeenCalled();
		expect(manager.requestFaceTimeLink()).toBe(version === 5);
		manager.disconnect();
	});

	it("accepts plaintext rejection codes but requires protected authentication success after a challenge", () => {
		for(const result of [0, 1]) {
			const {manager, protocol} = client();
			const close = vi.spyOn(manager, "disconnect");
			protocol.processData(Uint8Array.of(0, 0, 0, 101, 0, 0, 0, result).buffer, false);
			expect(close).toHaveBeenCalledWith(result === 0 ? ConnectionErrorCode.BadRequest : ConnectionErrorCode.Unauthorized);
		}
	});

	it("refuses passwordless direct sessions and prompts when the challenge needs a password", async () => {
		for(const challenge of [false, true]) {
			const {manager, protocol, send} = client();
			const close = vi.spyOn(manager, "disconnect");
			const info = new AirUnpacker(Uint8Array.of(Number(challenge)).buffer);
			await expect(protocol.sendAuthenticationRequest(info)).resolves.toBe(false);
			expect(close).toHaveBeenCalledWith(challenge ? ConnectionErrorCode.Unauthorized : ConnectionErrorCode.BadRequest);
			expect(send).not.toHaveBeenCalled();
		}
	});

	it("preserves an explicit zero-valued disconnect reason", () => {
		const {proxy, manager} = client();
		const closed = vi.spyOn(proxy.listener!, "onClose");
		manager.disconnect(ConnectionErrorCode.Connection);
		expect(closed).toHaveBeenCalledWith(ConnectionErrorCode.Connection);
	});
});

describe("zlib attachments", () => {
	it.each([4, 5] as const)("marks a compressed multi-megabyte file complete in one 5.%i packet", async version => {
		const {protocol, send} = client(version);
		const source = new Uint8Array(3 * 1024 * 1024);
		const progress = vi.fn();
		await protocol.sendFile(42, {type: "linked", guid: "abc"}, new File([source], "test.dat"), progress);
		expect(send).toHaveBeenCalledTimes(1);
		const [packet, encrypted] = send.mock.calls[0];
		expect(encrypted).toBe(true);
		const reader = new AirUnpacker(packet);
		expect(reader.unpackInt()).toBe(403);
		expect(reader.unpackShort()).toBe(42);
		expect(reader.unpackInt()).toBe(0);
		expect(reader.unpackBoolean()).toBe(true);
		if(version === 4) expect(reader.unpackString()).toBe("abc");
		expect(inflateSync(reader.unpackPayload()).equals(source)).toBe(true);
		expect(reader.unpackString()).toBe("test.dat");
		if(version === 5) expect(reader.unpackString()).toBe("abc");
		expect(progress).toHaveBeenLastCalledWith(source.length);
	});

	it("keeps the final flag and metadata in the right packets when compression expands the payload", async () => {
		const {protocol, send} = client();
		const source = randomBytes(2 * 1024 * 1024);
		await protocol.sendFile(123, {type: "unlinked", members: ["user"], service: "iMessage"}, new File([source], "test.dat"), vi.fn());
		expect(send).toHaveBeenCalledTimes(2);
		const chunks = send.mock.calls.map(([packet], index) => {
			const reader = new AirUnpacker(packet);
			expect(reader.unpackInt()).toBe(404);
			expect(reader.unpackShort()).toBe(123);
			expect(reader.unpackInt()).toBe(index);
			expect(reader.unpackBoolean()).toBe(index === 1);
			const data = new Uint8Array(reader.unpackPayload());
			if(index === 0) {
				expect(reader.unpackString()).toBe("test.dat");
				expect(reader.unpackStringArray()).toEqual(["user"]);
				expect(reader.unpackString()).toBe("iMessage");
			}
			expect(() => reader.unpackInt()).toThrow(RangeError);
			return data;
		});
		expect(inflateSync(Buffer.concat(chunks)).equals(source)).toBe(true);
	});

	it("reports uncompressed progress and rejects truncated or oversized downloads", async () => {
		const source = new Uint8Array(100_000);
		const compressed = Uint8Array.from(deflateSync(source));
		const download = new InflatorAccumulator(source.length);
		download.push(compressed.slice(0, -1).buffer);
		expect(() => download.data).toThrow();
		download.push(compressed.slice(-1).buffer);
		expect(download.length).toBe(source.length);
		expect((await download.data.arrayBuffer()).byteLength).toBe(source.length);
		const invalid = new InflatorAccumulator(1);
		expect(() => invalid.push(compressed.buffer)).toThrow();
	});
});
