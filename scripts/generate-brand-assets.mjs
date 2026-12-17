// Reuse the approved NAZIR mark, title and stage artwork; no external assets or runtime service.
import sharp from "sharp";
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const asset = (name) => root + "public/nazir/brand/" + name;
const svg = (content) => Buffer.from(content);

async function whiteMark(file, width, height) {
  const { data, info } = await sharp(file).resize({ width, height, fit: "inside" })
    .ensureAlpha().extractChannel("alpha").raw().toBuffer({ resolveWithObject: true });
  const rgba = Buffer.alloc(info.width * info.height * 4, 255);
  for (let i = 0; i < info.width * info.height; i++) rgba[i * 4 + 3] = data[i];
  const png = await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  return { png, width: info.width, height: info.height };
}

async function icon(size, rounded = true) {
  const mark = await whiteMark(asset("symbol-brown.webp"), Math.round(size * .76), Math.round(size * .76));
  const background = svg(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${rounded ? Math.round(size * .18) : 0}" fill="#1d1d1f"/></svg>`);
  return sharp(background).composite([{ input: mark.png, gravity: "centre" }]).png().toBuffer();
}

function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const entry = 6 + i * 16;
    header[entry] = size; header[entry + 1] = size;
    header.writeUInt16LE(1, entry + 4); header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8); header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(i => i.png)]);
}

const sizes = [16, 32, 48, 64];
const fav = await Promise.all(sizes.map(async size => ({ size, png: await icon(size) })));
await writeFile(root + "src/app/favicon.ico", ico(fav));
await writeFile(root + "src/app/icon.png", await icon(192));
await writeFile(root + "src/app/apple-icon.png", await icon(180, false));

// Use the original title alpha silhouette, with white RGB baked into the image.
// No CSS filter dependency or changes to the stage photograph.
const heroTitle = await whiteMark(asset("c2-title.webp"), 440, 219);
assert.equal(heroTitle.width, 440);
assert.equal(heroTitle.height, 219);
await writeFile(asset("hero-title-white.png"), heroTitle.png);

const poster = asset("c2-stage-poster.jpeg");
const meta = await sharp(poster).metadata();
assert(meta.width && meta.height);
const stage = await sharp(poster).extract({
  left: Math.round(meta.width * .19), top: Math.round(meta.height * .15),
  width: Math.round(meta.width * .64), height: Math.round(meta.height * .31),
}).resize(780, 630, { fit: "cover" }).jpeg().toBuffer();
const title = await whiteMark(asset("c2-title.webp"), 460, 245);
const gradient = svg(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><defs><linearGradient id="fade"><stop offset="0" stop-color="#101010"/><stop offset=".37" stop-color="#101010"/><stop offset=".55" stop-color="#101010" stop-opacity=".75"/><stop offset=".76" stop-color="#101010" stop-opacity="0"/></linearGradient></defs><rect width="1200" height="630" fill="url(#fade)"/></svg>`);
const caption = svg(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><g fill="#ffffff" font-family="sans-serif"><text x="90" y="425" font-size="34" font-weight="bold">2027.02.12 - 14</text><text x="91" y="469" font-size="20" letter-spacing="2" fill="#d1d1d1">LUMINA ART HALL</text><text x="91" y="565" font-size="18" letter-spacing="1" fill="#b5b5b5">NAZIRTICKET.COM</text></g></svg>`);
const card = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#101010" } })
  .composite([{input:stage,left:420,top:0},{input:gradient},{input:title.png,left:90,top:145},{input:caption}])
  .jpeg({quality:88,mozjpeg:true}).toBuffer();
const cardMeta = await sharp(card).metadata();
assert.equal(cardMeta.width,1200); assert.equal(cardMeta.height,630);
await writeFile(asset("share-v1.jpg"),card);
console.log("NAZIR brand assets ready: favicon (16–64), icon (192), Apple (180), share JPEG (1200×630).");
