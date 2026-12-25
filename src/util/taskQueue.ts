/** Serialize work while allowing the caller to handle each failure independently. */
export default class TaskQueue {
	private previousTask: Promise<unknown> = Promise.resolve();

	public enqueue<T>(value: () => Promise<T>): Promise<T> {
		const task = this.previousTask.then(value);
		this.previousTask = task.catch(() => undefined);
		return task;
	}
}
