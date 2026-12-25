// @vitest-environment jsdom
import {cleanup, fireEvent, render, screen, waitFor} from "@testing-library/react";
import {afterEach, describe, expect, it, vi} from "vitest";
import {createChat} from "shared/connection/connectionManager";
import {ConversationPreviewType, CreateChatErrorCode} from "shared/data/stateCodes";
import {LinkedConversation} from "shared/data/blocks";
import {SnackbarContext} from "shared/components/control/SnackbarProvider";
import DetailCreate from "shared/components/messaging/create/DetailCreate";
import {getConversationTitle} from "shared/util/conversationUtils";

vi.mock("shared/connection/connectionManager", () => ({createChat: vi.fn()}));

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("New conversations", () => {
	const members = ["alex@example.com", "sam@example.com"];
	const existingGroup: LinkedConversation = {
		localID: 41,
		guid: "group-41",
		service: "iMessage",
		members: [...members].reverse(),
		preview: {type: ConversationPreviewType.ChatCreation, date: new Date()},
		unreadMessages: false,
		localOnly: false
	};

	function startChat(recipients: string[], conversations: LinkedConversation[] = []) {
		const onConversationCreated = vi.fn();
		const showSnackbar = vi.fn();
		render(
			<SnackbarContext.Provider value={showSnackbar}>
				<DetailCreate conversations={conversations} onConversationCreated={onConversationCreated} />
			</SnackbarContext.Provider>
		);
		const input = screen.getByRole("textbox", {name: "Recipients"});
		for(const recipient of recipients) {
			fireEvent.change(input, {target: {value: recipient}});
			fireEvent.keyDown(input, {key: "Enter"});
		}
		fireEvent.click(screen.getByRole("button", {name: "Done"}));
		expect(createChat).toHaveBeenCalledWith(recipients, "iMessage");
		return {onConversationCreated, showSnackbar};
	}

	it("keeps the one-recipient local draft fallback on newer Macs", async () => {
		vi.mocked(createChat).mockRejectedValueOnce([CreateChatErrorCode.NotSupported]);
		const {onConversationCreated} = startChat([members[0]]);
		await waitFor(() => expect(onConversationCreated).toHaveBeenCalledWith(
			expect.objectContaining({localOnly: true, members: [members[0]]})
		));
	});

	it("opens a matching existing group even with a different recipient order", async () => {
		vi.mocked(createChat).mockRejectedValueOnce([CreateChatErrorCode.NotSupported]);
		const {onConversationCreated} = startChat(members, [existingGroup]);
		await waitFor(() => expect(onConversationCreated).toHaveBeenCalledWith(existingGroup));
	});

	it("asks the user to start an unsupported new group in Messages on Mac", async () => {
		vi.mocked(createChat).mockRejectedValueOnce([CreateChatErrorCode.NotSupported]);
		const {onConversationCreated, showSnackbar} = startChat(members, [
			{...existingGroup, members: [...members, "extra@example.com"]},
			{...existingGroup, service: "SMS"}
		]);
		await waitFor(() => expect(showSnackbar).toHaveBeenCalledWith({message: expect.stringContaining("Messages on your Mac")}));
		expect(onConversationCreated).not.toHaveBeenCalled();
		expect(screen.getByRole<HTMLButtonElement>("button", {name: "Done"}).disabled).toBe(false);
	});

	it("does not choose an arbitrary group when several have the same members", async () => {
		vi.mocked(createChat).mockRejectedValueOnce([CreateChatErrorCode.NotSupported]);
		const {onConversationCreated, showSnackbar} = startChat(members, [
			existingGroup, {...existingGroup, localID: 42, guid: "group-42"}
		]);
		await waitFor(() => expect(showSnackbar).toHaveBeenCalledWith({message: expect.stringContaining("Several groups")}));
		expect(onConversationCreated).not.toHaveBeenCalled();
	});

	it("opens groups created by servers that support them", async () => {
		vi.mocked(createChat).mockResolvedValueOnce("new-guid");
		const {onConversationCreated} = startChat(members);
		await waitFor(() => expect(onConversationCreated).toHaveBeenCalledWith(
			expect.objectContaining({localOnly: false, guid: "new-guid", members})
		));
	});

	it("normalizes phone numbers and includes the final typed email when pressing Done", async () => {
		vi.mocked(createChat).mockResolvedValueOnce("group");
		const created = vi.fn();
		render(<DetailCreate onConversationCreated={created} />);
		const input = screen.getByRole("textbox", {name: "Recipients"});
		fireEvent.change(input, {target: {value: " (213) 373-4253 "}});
		fireEvent.click(screen.getByRole("button", {name: "Add recipient"}));
		fireEvent.change(input, {target: {value: "+12133734253"}});
		fireEvent.keyDown(input, {key: "Enter"});
		fireEvent.change(input, {target: {value: "alex@example.com "}});
		fireEvent.click(screen.getByRole("button", {name: "Done"}));
		expect(createChat).toHaveBeenCalledExactlyOnceWith(["+12133734253", "alex@example.com"], "iMessage");
		await waitFor(() => expect(created).toHaveBeenCalledOnce());
	});

	it("prevents a partially typed recipient from being dropped on submission", () => {
		render(<DetailCreate onConversationCreated={vi.fn()} />);
		const input = screen.getByRole("textbox", {name: "Recipients"});
		fireEvent.change(input, {target: {value: members[0]}});
		fireEvent.keyDown(input, {key: "Enter"});
		fireEvent.change(input, {target: {value: "sam@"}});
		fireEvent.click(screen.getByRole("button", {name: "Done"}));
		expect(createChat).not.toHaveBeenCalled();
		expect(screen.getByText("Enter a valid phone number or email address.")).toBeTruthy();
	});

	it("uses the Mac's conversation name or falls back to the member addresses", () => {
		expect(getConversationTitle({name: "Game night", members})).toEqual("Game night");
		expect(getConversationTitle({name: " ", members})).toEqual("alex@example.com and sam@example.com");
	});
});
