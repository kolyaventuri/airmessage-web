// Mirrors CommConst and ClientConnectionTCP in AirMessage Server.
export const maxPacketAllocation = 50 * 1024 * 1024;
export const directHeaderSize = 5;

export function readDirectHeader(bytes: Uint8Array) {
	const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const length = header.getInt32(0);
	const flag = header.getUint8(4);
	if(length <= 0 || length >= maxPacketAllocation || flag > 1) {
		throw new RangeError("Invalid AirMessage frame header");
	}
	return {length, encrypted: flag === 1};
}

// Each binary WebSocket message carries precisely one complete TCP frame.
export function checkDirectFrame(frame: Uint8Array) {
	const header = readDirectHeader(frame);
	if(frame.byteLength !== directHeaderSize + header.length) {
		throw new RangeError("Incorrect AirMessage frame length");
	}
	return header;
}

export function directFrame(payload: ArrayBuffer, encrypted: boolean) {
	const length = payload.byteLength;
	if(length === 0 || length >= maxPacketAllocation) throw new RangeError("Invalid AirMessage payload length");
	const frame = new Uint8Array(directHeaderSize + length);
	new DataView(frame.buffer).setInt32(0, length);
	frame[4] = Number(encrypted);
	frame.set(new Uint8Array(payload), directHeaderSize);
	return frame;
}
