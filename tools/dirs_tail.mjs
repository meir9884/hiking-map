
// ---------- appended to watersheds.mjs: the flow direction of every cell, for "the catchment above a point" in the app ----------
//   cat tools/watersheds.mjs tools/dirs_tail.mjs > tools/_d.mjs; node tools/_d.mjs <tilesDir> data/streams.js <outDir> <dirOut>
// One 8-bit grayscale PNG per zoom-11 tile (no row filters, so the app can read it with a plain inflate):
// 0..7 = the neighbour the cell drains to (E, W, S, N, SE, NE, SW, NW as DX/DY above), 8 = it drains nowhere (sea, Dead Sea, edge).
{
  const dirOut = process.argv[5];
  fs.mkdirSync(dirOut, { recursive: true });
  const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4, "ascii"); d.copy(b, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  let bytes = 0;
  for (let ty = TY0; ty <= TY1; ty++) for (let tx = TX0; tx <= TX1; tx++) {
    const raw = Buffer.alloc(256 * 257), ox = (tx - TX0) * 256, oy = (ty - TY0) * 256;
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const c = (oy + y) * W + ox + x, r = rec[c]; let d = 8;
      if (r >= 0) { const dx = r % W - (ox + x), dy = ((r / W) | 0) - (oy + y); for (let k = 0; k < 8; k++) if (DX[k] === dx && DY[k] === dy) d = k; }
      raw[y * 257 + 1 + x] = d;
    }
    const ih = Buffer.alloc(13); ih.writeUInt32BE(256, 0); ih.writeUInt32BE(256, 4); ih[8] = 8;
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
    fs.writeFileSync(path.join(dirOut, `${tx}_${ty}.png`), png); bytes += png.length;
  }
  log("flow directions:", (bytes / 1e6).toFixed(1), "MB in", (TX1 - TX0 + 1) * (TY1 - TY0 + 1), "tiles");
}
