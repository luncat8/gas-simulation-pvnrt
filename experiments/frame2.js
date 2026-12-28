// Headless renderer of the REAL painter: view.js paintField output, written as PNGs.
// Usage: node experiments/frame2.js <scene> <size> <mode> <marksCSV>
const fs = require("fs"), zlib = require("zlib");
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene, paintField } = load("water");

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); }
function writePNG(file, px, w, h) {
	const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; for (let x = 0; x < w; x++) { const v = px[y * w + x], o = y * (w * 4 + 1) + 1 + x * 4; raw[o] = v & 255; raw[o + 1] = (v >> 8) & 255; raw[o + 2] = (v >> 16) & 255; raw[o + 3] = (v >>> 24) & 255; } }
	fs.writeFileSync(file, Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

const scene = process.argv[2] || "upwelling";
const size = Number(process.argv[3] || 64);
const mode = process.argv[4] || "temperature";
const marks = (process.argv[5] || "0,300,600,900,1200,1800").split(",").map(Number);
const scale = 8;
const g = new Water(size, { ...DEFAULTS });
loadScene(g, scene);
const range = mode === "temperature" ? { lo: 295, hi: 490 } : mode === "speed" ? { lo: 0, hi: 8 } : { lo: 0, hi: 1 };
const seen = { min: 0, max: 0 };
const pixels = new Uint32Array(size * size);
let k = 0;
for (const m of marks) {
	while (k < m) { g.step(); k++; }
	paintField(mode, g, { ...range }, pixels, seen);
	// nearest-neighbour upscale to PNG
	const w = size * scale, h = size * scale, big = new Uint32Array(w * h);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) big[y * w + x] = pixels[Math.floor(y / scale) * size + Math.floor(x / scale)];
	fs.mkdirSync("experiments/frames", { recursive: true });
	const file = `experiments/frames/real_${scene}_${size}_${mode}_${String(m).padStart(5, "0")}.png`;
	writePNG(file, big, w, h);
	let detached = 0;
	if (g.par.surface === "fill") { const d = g.fillSurface.detached; for (let i = 0; i < d.length; i++) detached += d[i]; }
	console.log(`t=${(m / 60).toFixed(1)}s tick=${m} file=${file} sMax=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)} detached=${detached}`);
}
