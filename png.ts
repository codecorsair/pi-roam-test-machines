// `virsh screenshot` writes PPM with most graphics devices; a model and a browser read PNG.
import { crc32, deflateSync } from "node:zlib";

export function toPng(image: Buffer): Buffer {
	if (image.subarray(1, 4).toString() === "PNG") return image;
	const header = /^P6\s+(?:#.*\n\s*)*(\d+)\s+(\d+)\s+255\s/.exec(image.subarray(0, 200).toString("latin1"));
	if (header === null) throw new Error("the screen is in a format it can't read");
	const width = Number(header[1]);
	const height = Number(header[2]);
	const pixels = image.subarray(header[0].length);
	const row = width * 3;
	if (pixels.length < row * height) throw new Error("the screen image is cut short");
	// Each row starts with its filter byte, 0: none.
	const rows = Buffer.alloc((row + 1) * height);
	for (let y = 0; y < height; y++) pixels.copy(rows, y * (row + 1) + 1, y * row, (y + 1) * row);
	const size = Buffer.alloc(13);
	size.writeUInt32BE(width, 0);
	size.writeUInt32BE(height, 4);
	size.set([8, 2, 0, 0, 0], 8);
	const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	return Buffer.concat([
		signature,
		chunk("IHDR", size),
		chunk("IDAT", deflateSync(rows)),
		chunk("IEND", Buffer.alloc(0)),
	]);
}

function chunk(type: string, data: Buffer): Buffer {
	const body = Buffer.concat([Buffer.from(type), data]);
	const out = Buffer.alloc(body.length + 8);
	out.writeUInt32BE(data.length, 0);
	body.copy(out, 4);
	out.writeUInt32BE(crc32(body), body.length + 4);
	return out;
}
