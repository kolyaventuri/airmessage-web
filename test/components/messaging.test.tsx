// @vitest-environment jsdom
import {StrictMode} from "react";
import {act, cleanup, fireEvent, render, screen} from "@testing-library/react";
import {afterEach, expect, it, vi} from "vitest";
import {incomingCallerEmitter} from "shared/connection/connectionManager";
import BrowserNotificationUtils from "shared/interface/notification/browserNotificationUtils";
import {setNotificationUtils} from "shared/interface/notification/notificationUtils";
import SessionContext from "shared/components/SessionContext";
import CallOverlay from "shared/components/calling/CallOverlay";
import {isFaceTimeLink} from "shared/components/calling/faceTimeLink";
import Sidebar from "shared/components/messaging/master/Sidebar";
import DisconnectDialog from "shared/components/messaging/dialog/DisconnectDialog";
import MessageInput from "shared/components/messaging/thread/MessageInput";
import Markdown from "shared/components/Markdown";

vi.mock("shared/connection/connectionManager", async () => {
	const {default: EventEmitter} = await import("shared/util/eventEmitter");
	return {
		faceTimeSupportedEmitter: new EventEmitter(),
		incomingCallerEmitter: new EventEmitter(),
		outgoingCalleeEmitter: new EventEmitter(),
		callEventEmitter: new EventEmitter()
	};
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

it("offers a first conversation in the sidebar and waits for permission before sending alerts", () => {
	const onCreateSelected = vi.fn();
	const requestPermission = vi.fn().mockResolvedValue("granted");
	vi.stubGlobal("Notification", {permission: "default", requestPermission});
	setNotificationUtils(new BrowserNotificationUtils());
	render(<Sidebar conversations={[]} onConversationSelected={vi.fn()} onCreateSelected={onCreateSelected} />);
	fireEvent.click(screen.getByRole("button", {name: "Write a message"}));
	expect(onCreateSelected).toHaveBeenCalledOnce();
	expect(requestPermission).not.toHaveBeenCalled();
	fireEvent.click(screen.getByRole("button", {name: "More options"}));
	fireEvent.click(screen.getByRole("menuitem", {name: "Enable notifications"}));
	expect(requestPermission).toHaveBeenCalledOnce();
});

it("submits on Enter, preserving Shift+Enter and text composition", () => {
	const props = {
		message: "hello",
		placeholder: "iMessage",
		attachments: [],
		onMessageChange: vi.fn(),
		onMessageSubmit: vi.fn(),
		onAttachmentAdd: vi.fn(),
		onAttachmentRemove: vi.fn()
	};
	const {rerender} = render(<MessageInput {...props} />);
	const input = screen.getByRole("textbox", {name: "Message"});
	fireEvent.keyDown(input, {key: "Enter", shiftKey: true});
	fireEvent.keyDown(input, {key: "Enter", isComposing: true});
	expect(props.onMessageSubmit).not.toHaveBeenCalled();
	fireEvent.keyDown(input, {key: "Enter"});
	expect(props.onMessageSubmit).toHaveBeenCalledWith("hello", []);
	rerender(<MessageInput {...props} message="  " />);
	fireEvent.keyDown(input, {key: "Enter"});
	expect(props.onMessageSubmit).toHaveBeenCalledTimes(1);
});

it("disconnects the active session", () => {
	const disconnect = vi.fn();
	render(
		<SessionContext.Provider value={{disconnect}}>
			<DisconnectDialog isOpen onDismiss={vi.fn()} />
		</SessionContext.Provider>
	);
	fireEvent.click(screen.getByRole("button", {name: "Disconnect"}));
	expect(disconnect).toHaveBeenCalledTimes(1);
});

it("subscribes to incoming calls exactly once under StrictMode and releases the listener", () => {
	const notifications = new BrowserNotificationUtils();
	const notify = vi.spyOn(notifications, "updateCallerNotification").mockImplementation(() => {});
	setNotificationUtils(notifications);
	const {unmount} = render(<StrictMode><CallOverlay /></StrictMode>);
	notify.mockClear();
	act(() => incomingCallerEmitter.notify("Alex"));
	expect(notify).toHaveBeenCalledExactlyOnceWith("Alex");
	expect(screen.getByText(/Incoming FaceTime call from Alex/)).toBeTruthy();
	unmount();
	notify.mockClear();
	incomingCallerEmitter.notify("Sam");
	expect(notify).not.toHaveBeenCalled();
});

it("handles browsers without desktop notification support", () => {
	const notifications = new BrowserNotificationUtils();
	vi.stubGlobal("Notification", undefined);
	expect(notifications.canRequestPermission()).toBe(false);
	expect(() => notifications.updateCallerNotification("Alex")).not.toThrow();
	vi.stubGlobal("Notification", class {
		static permission = "granted";
		constructor() { throw new TypeError("Use service worker notifications"); }
	});
	expect(() => notifications.updateCallerNotification("Alex")).not.toThrow();
});

it("only accepts HTTPS links to Apple's FaceTime site", () => {
	expect(isFaceTimeLink("https://facetime.apple.com/join#v=1")).toBe(true);
	expect(isFaceTimeLink("https://facetime.apple.com.example.org/join")).toBe(false);
	expect(isFaceTimeLink("http://facetime.apple.com/join")).toBe(false);
	expect(isFaceTimeLink("bad link")).toBe(false);
});

it("renders formatted release notes while treating raw HTML as text", () => {
	const {container} = render(<Markdown markdown={'**Update**\n\n<iframe src="https://example.com"></iframe>'} />);
	expect(container.querySelector("strong")?.textContent).toBe("Update");
	expect(container.querySelector("iframe")).toBeNull();
});
