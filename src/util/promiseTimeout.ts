/** Clear the timeout as soon as the operation settles. */
export default function promiseTimeout<T>(timeout: number, reason: unknown, promise: Promise<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		const id = setTimeout(() => reject(reason), timeout);
		promise.then(resolve, reject).finally(() => clearTimeout(id));
	});
}
