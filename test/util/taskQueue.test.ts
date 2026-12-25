import {expect, it} from "vitest";
import TaskQueue from "../../src/util/taskQueue";

it("keeps processing queued work in order after a failure", async () => {
	const queue = new TaskQueue();
	const events: number[] = [];
	const failed = queue.enqueue(async () => {events.push(1); throw new Error("fixture");});
	const next = queue.enqueue(async () => events.push(2));
	await expect(failed).rejects.toThrow("fixture");
	await next;
	expect(events).toEqual([1, 2]);
});
