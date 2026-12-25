import {Inflate} from "pako";

export abstract class TransferAccumulator {
	public abstract push(data: ArrayBuffer): void;
	public abstract get data(): Blob;
	public abstract get length(): number;
}

export class BasicAccumulator extends TransferAccumulator {
	private readonly accumulatedData: ArrayBuffer[] = [];
	private dataLength = 0;
	
	push(data: ArrayBuffer) {
		//Adding the data to the array
		this.accumulatedData.push(data);
		this.dataLength += data.byteLength;
	}
	
	get data() {
		return new Blob(this.accumulatedData);
	}
	
	get length() {
		return this.dataLength;
	}
}

export class InflatorAccumulator extends TransferAccumulator {
	private readonly inflator = new Inflate();
	private readonly chunks: Uint8Array<ArrayBuffer>[] = [];
	private received = 0;

	constructor(private readonly expectedSize: number) {
		super();
		if(expectedSize < 0) throw new RangeError("Invalid attachment size");
		// The server reports uncompressed bytes. Count and cap the output
		// while inflating, including highly compressible files.
		this.inflator.onData = chunk => {
			this.received += chunk.byteLength;
			if(this.received > this.expectedSize) throw new RangeError("Attachment exceeds expected size");
			this.chunks.push(chunk);
		};
	}

	push(data: ArrayBuffer) {
		if(!this.inflator.push(data)) throw new Error("Invalid compressed attachment");
	}

	get data() {
		if(!this.inflator.ended || this.inflator.err || this.received !== this.expectedSize) {
			throw new Error("Incomplete attachment");
		}
		return new Blob(this.chunks);
	}

	get length() {
		return this.received;
	}
}
