import {maxPacketAllocation} from "../direct/framing";

const textDecoder = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true});

export default class AirUnpacker {
	private readonly view: DataView<ArrayBuffer>;
	private offset = 0;

	constructor(data: ArrayBuffer) {
		this.view = new DataView(data);
	}

	unpackBoolean(): boolean {
		return this.view.getUint8(this.offset++) !== 0;
	}

	unpackShort(): number {
		const result = this.view.getInt16(this.offset);
		this.offset += 2;
		return result;
	}

	unpackInt(): number {
		const result = this.view.getInt32(this.offset);
		this.offset += 4;
		return result;
	}

	unpackArrayHeader(): number {
		const count = this.unpackInt();
		// Every v5 array element has at least a four-byte length or type.
		if(count < 0 || count >= maxPacketAllocation || count > (this.view.byteLength - this.offset) / 4) {
			throw new RangeError("Invalid AirMessage array count");
		}
		return count;
	}

	unpackLong(): number {
		const value = Number(this.view.getBigInt64(this.offset));
		if(!Number.isSafeInteger(value)) throw new RangeError("AirMessage integer exceeds safe precision");
		this.offset += 8;
		return value;
	}

	unpackString(): string {
		return textDecoder.decode(this.unpackPayload());
	}

	unpackNullableString(): string | undefined {
		return this.unpackBoolean() ? this.unpackString() : undefined;
	}

	unpackStringArray(): string[] {
		const length = this.unpackArrayHeader();
		const result: string[] = [];
		for(let i = 0; i < length; i++) result.push(this.unpackString());
		return result;
	}

	unpackPayload(): ArrayBuffer {
		const length = this.unpackInt();
		if(length < 0 || length >= maxPacketAllocation || length > this.view.byteLength - this.offset) {
			throw new RangeError("Invalid AirMessage payload length");
		}
		const payload = this.view.buffer.slice(this.offset, this.offset + length);
		this.offset += length;
		return payload;
	}

	unpackNullablePayload(): ArrayBuffer | undefined {
		return this.unpackBoolean() ? this.unpackPayload() : undefined;
	}
}
