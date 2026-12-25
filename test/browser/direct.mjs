// Exercise a real browser, the Vite preview bridge and an isolated 5.5 TCP peer.
// This peer accepts only the test password and never connects to Messages.
import assert from "node:assert/strict";
import {createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes} from "node:crypto";
import {once} from "node:events";
import {createServer} from "node:net";
import {chromium} from "playwright-core";
import {createServer as createViteServer, preview} from "vite";

const dev = process.argv.includes("--dev");

const password = "local fixture only";
const challenge = randomBytes(32);
const sent = [];
const errors = [];
const join = (...fields) => Buffer.concat(fields);
const flag = value => Buffer.from([Number(value)]);
const int = value => {
	const bytes = Buffer.alloc(4);
	bytes.writeInt32BE(value);
	return bytes;
};
const long = value => {
	const bytes = Buffer.alloc(8);
	bytes.writeBigInt64BE(BigInt(value));
	return bytes;
};
const bytes = data => join(int(data.length), data);
const string = value => bytes(Buffer.from(value));
const optional = value => value ? join(flag(true), string(value)) : flag(false);
const derive = salt => pbkdf2Sync(password, salt, 10000, 16, "sha256");

function encrypt(data) {
	const salt = randomBytes(8);
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-128-gcm", derive(salt), iv);
	return join(salt, iv, cipher.update(data), cipher.final(), cipher.getAuthTag());
}

function decrypt(data) {
	const cipher = createDecipheriv("aes-128-gcm", derive(data.subarray(0, 8)), data.subarray(8, 20));
	cipher.setAuthTag(data.subarray(-16));
	return join(cipher.update(data.subarray(20, -16)), cipher.final());
}

function conversation(name) {
	return join(string(name), string("iMessage"), optional(name), int(1), string(name + "@example.test"),
		long(Date.now()), optional(), optional("Preview for " + name), optional(), int(0));
}

function message(name) {
	return join(int(0), long(33), string("message-" + name), string(name), long(Date.now()),
		optional("Hello from " + name), optional(), optional(name + "@example.test"),
		int(0), int(0), int(0), optional(), int(2), int(0), long(0));
}

let attempts = 0;
let connection;
let retrieved = false;
const server = createServer(socket => {
	connection = socket;
	const send = (data, secure = true) => {
		const payload = secure ? encrypt(data) : data;
		socket.write(join(int(payload.length), flag(secure), payload));
	};
	send(join(int(100), int(5), int(5), flag(true), bytes(challenge)), false);
	let pending = Buffer.alloc(0);
	socket.on("data", chunk => {
		pending = join(pending, chunk);
		while(pending.length >= 5 && pending.length >= 5 + pending.readUInt32BE()) {
			const length = pending.readUInt32BE();
			const frame = pending.subarray(5, 5 + length);
			const secure = Boolean(pending[4]);
			pending = pending.subarray(5 + length);
			if(!secure) {
				assert.equal(frame.readInt32BE(), 101);
				const encrypted = frame.subarray(8);
				if(++attempts === 1) {
					assert.throws(() => decrypt(encrypted));
					send(join(int(101), int(1)), false);
					socket.end();
					continue;
				}
				assert.deepEqual(decrypt(encrypted).subarray(0, 36), bytes(challenge));
				send(join(int(101), int(0), string("test-id"), string("Test Mac"),
					string("macOS"), string("4"), string("Example"), flag(false)));
				send(join(int(211), long(33)));
				continue;
			}
			const data = decrypt(frame);
			switch(data.readInt32BE()) {
				case 202:
					assert.equal(data.readBigInt64BE(4), 33n);
					retrieved = true;
					send(join(int(200), int(2), message("Reese"), message("Removed")));
					break;
				case 206:
					// Swift sends chat metadata in database order, with absent chats last.
					assert.deepEqual(data.subarray(4), join(int(2), string("Removed"), string("Reese")));
					send(join(int(206), int(2), string("Reese"), flag(true), string("iMessage"), optional("Reese"),
						int(1), string("Reese@example.test"), string("Removed"), flag(false)));
					break;
				case 300:
					send(join(int(300), int(2), conversation("Ari"), conversation("Casey")));
					break;
				case 301: {
					const name = data.toString("utf8", 8, 8 + data.readUInt32BE(4));
					send(join(int(301), string(name), flag(false), int(1), message(name)));
					break;
				}
				case 401:
					sent.push(data.subarray(6));
					send(join(int(400), data.subarray(4, 6), int(0), optional()));
					server.emit("reply");
					break;
				default:
					assert.fail("Unexpected packet type " + data.readInt32BE());
			}
		}
	});
});

let app;
let browser;
let page;
try {
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	process.env.AIRMESSAGE_HOST = "127.0.0.1";
	process.env.AIRMESSAGE_PORT = String(server.address().port);
	const http = {host: "127.0.0.1", port: 0};
	app = dev ? await createViteServer({server: http}) : await preview({preview: http});
	if(dev) await app.listen();
	browser = await chromium.launch({channel: "chrome"});
	page = await browser.newPage();
	page.setDefaultTimeout(8000);
	page.on("pageerror", error => errors.push(error.message));
	page.on("console", message => {
		if(message.type() === "error") errors.push(message.text());
	});
	const origin = "http://127.0.0.1:" + app.httpServer.address().port;
	const bridgeURL = origin.replace("http:", "ws:") + "/airmessage";
	let bridgeConnections = 0;
	page.on("websocket", socket => {
		const url = new URL(socket.url());
		if(url.href === bridgeURL) bridgeConnections++;
		else if(!dev || url.protocol !== "ws:" || url.host !== new URL(origin).host || url.pathname !== "/") {
			errors.push("Unexpected WebSocket destination " + url.origin);
		}
	});
	// Include requests made by the production service worker, which can bypass page routing.
	page.context().on("request", request => {
		const url = new URL(request.url());
		if(["http:", "https:"].includes(url.protocol) && url.origin !== origin) {
			errors.push("Unexpected request to " + url.origin);
		}
	});
	await page.route("**/*", route => {
		if(new URL(route.request().url()).origin === origin) return route.continue();
		return route.abort();
	});
	const documentResponse = await page.goto(origin);
	const policy = documentResponse.headers()["content-security-policy"];
	assert.match(policy, /connect-src 'self'(?: ws:\/\/(?:localhost|127\.0\.0\.1):\*)*;/);
	const button = name => page.getByRole("button", {name, exact: true});
	const input = page.getByRole("textbox", {name: "Message"});
	await page.getByLabel("Server password").fill("wrong fixture");
	await button("Connect to Mac").click();
	await page.getByLabel("Password", {exact: true}).fill(password);
	await button("Continue").click();
	await page.getByText("Hello from Ari", {exact: true}).waitFor();
	await input.fill("unsent");
	await page.getByText("Preview for Casey").click();
	await page.getByText("Hello from Casey", {exact: true}).waitFor();
	assert.equal(await input.inputValue(), "");
	await input.fill("Test reply");
	const received = once(server, "reply", {signal: AbortSignal.timeout(8000)});
	await button("Send message").click();
	await received;
	await page.getByText("Test reply", {exact: true}).last().waitFor();
	// Simulate the Mac dropping its TCP session, then the browser coming online.
	connection.end();
	await page.getByText("Server not reachable").waitFor();
	await page.evaluate(() => globalThis.dispatchEvent(new Event("online")));
	await page.getByText("Server not reachable").waitFor({state: "hidden"});
	await page.getByText("Hello from Reese", {exact: true}).waitFor();
	await page.setViewportSize({width: 390, height: 844});
	await button("Conversations").click();
	await page.getByText("Preview for Ari").click();
	await page.getByText("Hello from Ari", {exact: true}).waitFor();
	await button("Conversations").click();
	await button("More options").click();
	await page.getByRole("menuitem", {name: "Disconnect"}).click();
	await button("Disconnect").click();
	await page.getByLabel("Server password").waitFor();
	assert.equal(attempts, 3);
	assert.equal(bridgeConnections, attempts);
	assert.ok(retrieved, "Reconnect must request any missed messages");
	assert.deepEqual(sent, [join(string("Casey"), string("Test reply"))]);
	assert.deepEqual(await page.evaluate(() => Object.keys(localStorage)), ["installationID"]);
	if(!dev) {
		await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.active);
		await page.context().setOffline(true);
		await page.reload();
		await page.getByLabel("Server password").waitFor();
	}
	assert.deepEqual(errors, []);
	console.log("Chrome passed local-only networking, password retry, history, draft isolation, encrypted send, reconnect, narrow navigation and disconnect.");
} catch(error) {
	if(page) console.error(errors, await page.locator("body").innerText());
	throw error;
} finally {
	await browser?.close();
	await app?.close();
	server.close();
}
