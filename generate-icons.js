const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const sizes = [16, 48, 128];
const dir = path.join(__dirname, "icons");

// Lucide "terminal" icon  (>_)
// https://lucide.dev/icons/terminal
// path d="m4 17 6-6-6-6"  (chevron)
// path d="M12 19h8"        (underscore)
const TERMINAL_SEGMENTS = [
  // chevron  >
  [4, 17, 10, 11],
  [10, 11, 4, 5],
  // underscore _
  [12, 19, 20, 19],
];

// App tokens  (tokens.css)
// --background  20 14.3% 4.1%  → #0C0A09
// --card        20 14.3% 8%    → #171412
// --primary     47.9 95.8% 53.1% → #EAB308
const BG_OUTER = hexToRgb("#1C1917"); // warm charcoal border
const BG_TOP = hexToRgb("#0C0A09"); // background
const BG_BOTTOM = hexToRgb("#171412"); // card
const GLYPH = hexToRgb("#EAB308"); // primary gold/yellow
let crcTable = null;

if (!fs.existsSync(dir)) {
  fs.mkdirSync(dir, { recursive: true });
}

for (const size of sizes) {
  const svg = buildSvg(size);
  const svgPath = path.join(dir, `icon${size}.svg`);
  fs.writeFileSync(svgPath, svg, "utf8");
  console.log(`written ${svgPath}`);

  const pixels = renderPngPixels(size);
  const pngPath = path.join(dir, `icon${size}.png`);
  writePng(pngPath, size, size, pixels);
  console.log(`written ${pngPath}`);
}

console.log("done");

function buildSvg(size) {
  const iconPad = Math.max(2, Math.round(size * 0.18));
  const innerSize = size - iconPad * 2;
  const scale = innerSize / 24;
  const radius = Math.max(2, Math.round(size * 0.22));
  const borderRadius = Math.max(1, radius - 1);
  const gradientId = `iconBg${size}`;
  const sw = (2 / scale).toFixed(3);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <defs>
    <linearGradient id="${gradientId}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0C0A09" />
      <stop offset="100%" stop-color="#171412" />
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="${size - 1}" height="${size - 1}" rx="${radius}" fill="#1C1917" />
  <rect x="1" y="1" width="${size - 2}" height="${size - 2}" rx="${borderRadius}" fill="url(#${gradientId})" />
  <g
    transform="translate(${iconPad} ${iconPad}) scale(${scale.toFixed(6)})"
    fill="none"
    stroke="#EAB308"
    stroke-linecap="round"
    stroke-linejoin="round"
    stroke-width="${sw}"
  >
    <path d="m4 17 6-6-6-6" />
    <path d="M12 19h8" />
  </g>
</svg>
`;
}

function renderPngPixels(size) {
  const pixels = new Uint8Array(size * size * 4);
  const radius = Math.max(2, Math.round(size * 0.22));
  fillRoundedRect(pixels, size, 0, 0, size, size, radius, BG_OUTER);
  fillRoundedRectGradient(
    pixels,
    size,
    1,
    1,
    size - 2,
    size - 2,
    Math.max(1, radius - 1),
    BG_TOP,
    BG_BOTTOM,
  );

  const iconPad = Math.max(2, Math.round(size * 0.18));
  const innerSize = size - iconPad * 2;
  const scale = innerSize / 24;
  const stroke = Math.max(1, Math.round(scale * 1.9));

  for (const [x1, y1, x2, y2] of TERMINAL_SEGMENTS) {
    drawLine(
      pixels,
      size,
      iconPad + x1 * scale,
      iconPad + y1 * scale,
      iconPad + x2 * scale,
      iconPad + y2 * scale,
      stroke,
      GLYPH,
    );
  }

  return pixels;
}

function drawLine(pixels, size, x1, y1, x2, y2, thickness, color) {
  const half = thickness / 2;
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - half - 1));
  const maxX = Math.min(size - 1, Math.ceil(Math.max(x1, x2) + half + 1));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - half - 1));
  const maxY = Math.min(size - 1, Math.ceil(Math.max(y1, y2) + half + 1));
  const radiusSq = half * half;

  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      const distSq = pointToSegmentDistanceSq(
        px + 0.5,
        py + 0.5,
        x1,
        y1,
        x2,
        y2,
      );
      if (distSq <= radiusSq) {
        setPixel(pixels, size, px, py, color);
      }
    }
  }
}

function drawCircleStroke(pixels, size, cx, cy, radius, thickness, color) {
  const half = thickness / 2;
  const inner = Math.max(0, radius - half);
  const outer = radius + half;
  const minX = Math.max(0, Math.floor(cx - outer - 1));
  const maxX = Math.min(size - 1, Math.ceil(cx + outer + 1));
  const minY = Math.max(0, Math.floor(cy - outer - 1));
  const maxY = Math.min(size - 1, Math.ceil(cy + outer + 1));
  const innerSq = inner * inner;
  const outerSq = outer * outer;

  for (let py = minY; py <= maxY; py += 1) {
    for (let px = minX; px <= maxX; px += 1) {
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      const distSq = dx * dx + dy * dy;
      if (distSq >= innerSq && distSq <= outerSq) {
        setPixel(pixels, size, px, py, color);
      }
    }
  }
}

function pointToSegmentDistanceSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ox = px - x1;
    const oy = py - y1;
    return ox * ox + oy * oy;
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  if (t < 0) t = 0;
  if (t > 1) t = 1;
  const qx = x1 + t * dx;
  const qy = y1 + t * dy;
  const ox = px - qx;
  const oy = py - qy;
  return ox * ox + oy * oy;
}

function fillRoundedRect(pixels, size, x, y, width, height, radius, color) {
  for (let py = y; py < y + height; py += 1) {
    for (let px = x; px < x + width; px += 1) {
      if (insideRoundedRect(px + 0.5, py + 0.5, x, y, width, height, radius)) {
        setPixel(pixels, size, px, py, color);
      }
    }
  }
}

function fillRoundedRectGradient(
  pixels,
  size,
  x,
  y,
  width,
  height,
  radius,
  topColor,
  bottomColor,
) {
  for (let py = y; py < y + height; py += 1) {
    const t = height <= 1 ? 0 : (py - y) / (height - 1);
    const rowColor = lerpColor(topColor, bottomColor, t);
    for (let px = x; px < x + width; px += 1) {
      if (insideRoundedRect(px + 0.5, py + 0.5, x, y, width, height, radius)) {
        setPixel(pixels, size, px, py, rowColor);
      }
    }
  }
}

function insideRoundedRect(px, py, x, y, width, height, radius) {
  const right = x + width;
  const bottom = y + height;
  if (px < x || px >= right || py < y || py >= bottom) return false;

  const clampedX = clamp(px, x + radius, right - radius);
  const clampedY = clamp(py, y + radius, bottom - radius);
  const dx = px - clampedX;
  const dy = py - clampedY;
  return dx * dx + dy * dy <= radius * radius;
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function setPixel(pixels, size, x, y, color) {
  if (x < 0 || x >= size || y < 0 || y >= size) return;
  const idx = (y * size + x) * 4;
  pixels[idx] = color.r;
  pixels[idx + 1] = color.g;
  pixels[idx + 2] = color.b;
  pixels[idx + 3] = 255;
}

function lerpColor(a, b, t) {
  const mix = clamp(t, 0, 1);
  return {
    r: Math.round(a.r + (b.r - a.r) * mix),
    g: Math.round(a.g + (b.g - a.g) * mix),
    b: Math.round(a.b + (b.b - a.b) * mix),
  };
}

function hexToRgb(hex) {
  const raw = String(hex || "").replace("#", "");
  if (raw.length !== 6) {
    throw new Error(`invalid hex color: ${hex}`);
  }
  return {
    r: parseInt(raw.slice(0, 2), 16),
    g: parseInt(raw.slice(2, 4), 16),
    b: parseInt(raw.slice(4, 6), 16),
  };
}

function writePng(filePath, width, height, pixels) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const srcStart = y * stride;
    const dstStart = y * (stride + 1);
    raw[dstStart] = 0;
    Buffer.from(pixels.buffer, srcStart, stride).copy(raw, dstStart + 1);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);

  fs.writeFileSync(filePath, png);
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuffer, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  return crcTable;
}

function crc32(buffer) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = table[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
