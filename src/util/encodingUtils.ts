export function arrayBufferToHex(data: ArrayBuffer): string {
	return Array.from(new Uint8Array(data), byte => byte.toString(16).padStart(2, "0")).join("");
}
