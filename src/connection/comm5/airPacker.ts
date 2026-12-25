import {maxPacketAllocation} from "../direct/framing";

const textEncoder = new TextEncoder();

type Payload = ArrayBuffer | Uint8Array;

// Each message has its own buffer. A handshake can wait for Web Crypto while
// control packets are being written on the same connection.
export default class AirPacker {
	private view: DataView<ArrayBuffer>;
	private offset = 0;

	constructor(capacity = 128) {
		this.view = new DataView(new ArrayBuffer(capacity));
	}

	private reserve(size: number) {
		const end = this.offset + size;
		if(end >= maxPacketAllocation) throw new RangeError("AirMessage packet too large");
		if(end > this.view.byteLength) {
			const capacity = Math.min(maxPacketAllocation, Math.max(this.view.byteLength * 2, end));
			const result = new Uint8Array(capacity);
			result.set(new Uint8Array(this.view.buffer, 0, this.offset));
			this.view = new DataView(result.buffer);
		}
	}

	packBoolean(value: boolean) {
		this.reserve(1);
		this.view.setUint8(this.offset++, Number(value));
	}

	packShort(value: number) {
		this.reserve(2);
		this.view.setInt16(this.offset, value);
		this.offset += 2;
	}

	packInt(value: number) {
		this.reserve(4);
		this.view.setInt32(this.offset, value);
		this.offset += 4;
	}

	packArrayHeader(value: number) {
		this.packInt(value);
	}

	packLong(value: number) {
		if(!Number.isSafeInteger(value)) throw new RangeError("Invalid AirMessage integer");
		this.reserve(8);
		this.view.setBigInt64(this.offset, BigInt(value));
		this.offset += 8;
	}

	packString(value: string) {
		this.packPayload(textEncoder.encode(value));
	}

	packNullableString(value: string | null) {
		this.packBoolean(value !== null);
		if(value !== null) this.packString(value);
	}

	packStringArray(value: string[]) {
		this.packArrayHeader(value.length);
		for(const entry of value) this.packString(entry);
	}

	packPayload(value: Payload) {
		this.packInt(value.byteLength);
		this.reserve(value.byteLength);
		const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
		new Uint8Array(this.view.buffer, this.offset, bytes.byteLength).set(bytes);
		this.offset += bytes.byteLength;
	}

	packNullablePayload(value: Payload | null) {
		this.packBoolean(value !== null);
		if(value !== null) this.packPayload(value);
	}

	toArrayBuffer(): ArrayBuffer {
		return this.view.buffer.slice(0, this.offset);
	}
}
