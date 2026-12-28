// Headless frame renderer: paints fill-mode scenes to a PNG so the visual state can be eyeballed.
// Reimplements the essentials of view.js's temperature/water pressure views for eyeballing,
// with a two-tone "fill coverage" view to spot surface speckle directly.
const fs = require("fs"), zlib = require("zlib");
const { load } = require("./load.js");
const { Water, DEFAULTS, loadScene } = load("water");

const AIR = [91, 100, 112], WALL = [50, 45, 43], LIQUID = [58, 124, 173], FULL = [28, 78, 120];

// ---- minimal PNG writer (8-bit RGBA, no interlace) ----
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); }
function writePNG(file, px, w, h) {
	const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
	const raw = Buffer.alloc((w * 4 + 1) * h);
	for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
	fs.writeFileSync(file, Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]));
}

function ramp(t) { // simple blue -> cyan -> yellow -> red-ish heat ramp, t in [0,1]
	const stops = [[23, 37, 94], [43, 98, 143], [93, 167, 195], [197, 228, 210], [245, 132, 60], [166, 34, 40]];
	const f = Math.min(1, Math.max(0, t)) * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(f)), r = f - k;
	return stops[k].map((c, i) => Math.round(c + (stops[k + 1][i] - c) * r));
}

function paint(g, mode) { // returns {px: Buffer(N*N*4), w, h}
	const { N, W, solid, wet } = g, f32 = g.fillSurface.fill, scale = 8;
	const px = Buffer.alloc(N * N * 4);
	for (let y = 0; y < N; y++) {
		for (let x = 0; x < N; x++) {
			const i = (y + 1) * W + x + 1, o = (y * N + x) * 4;
			let c;
			if (solid[i]) c = WALL;
			else if (!wet[i]) c = AIR;
			else {
				const f = Math.min(1, Math.max(0, f32[i]));
				if (mode === "fill") { const v = Math.round(40 + f * 200); c = [v * 0.4, v * 0.7, v]; }
				else { const t = ramp(Math.min(1, Math.max(0, (g.T[i] - 290) / 210))); c = f >= 1 ? t : [Math.round(AIR[0] * (1 - f) + t[0] * f), Math.round(AIR[1] * (1 - f) + t[1] * f), Math.round(AIR[2] * (1 - f) + t[2] * f)]; }
			}
			px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
		}
	}
	// nearest-neighbour upscale
	const out = Buffer.alloc(N * scale * N * scale * 4);
	for (let y = 0; y < N * scale; y++) for (let x = 0; x < N * scale; x++) {
		const so = (Math.floor(y / scale) * N + Math.floor(x / scale)) * 4, dof3 = (y * N * scale + x) * 4;
		out[dof3] = px[so]; out[dof3 + 1] = px[so + 1]; out[dof3 + 2] = px[so + 2]; out[dof3 + 3] = 255;
	}
	return { px: out, w: N * scale, h: N * scale };
}

const scene = process.argv[2] || "upwelling";
const size = Number(process.argv[3] || 64);
const marks = (process.argv[4] || "0,300,600,900,1200,1800").split(",").map(Number);
const g = new Water(size, { ...DEFAULTS });
loadScene(g, scene);
let k = 0;
for (const m of marks) {
	while (k < m) { g.step(); k++; }
	const { px, w, h } = paint(g, "temp");
	const file = `experiments/frames/${scene}_${size}_${String(m).padStart(5, "0")}.png`;
	fs.mkdirSync("experiments/frames", { recursive: true });
	writePNG(file, px, w, h);
	console.log(`t=${(m / 60).toFixed(1)}s tick=${m} file=${file} sMax=${g.sMax.toFixed(2)} vol=${g.volume.toFixed(1)}`);
}
