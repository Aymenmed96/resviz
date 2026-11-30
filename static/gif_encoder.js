/**
 * Zero-Dependency Pure-JavaScript Animated GIF89a Encoder (with LZW Compression).
 *
 * Designed for exporting ResViz 3D animated timestep simulations directly in the browser
 * (100% client-side, works offline on Hugging Face Static Spaces and local Python server).
 *
 * Palette: 256-color global palette (6x6x6 RGB cube = 216 colors + 40 grayscale/accent steps)
 * for fast, accurate mapping of Turbo / Viridis / Plasma / Inferno / Jet / Coolwarm colormaps.
 */

(function (global) {
  // Build a deterministic 256-color Global Color Table:
  // Indices 0..215: 6x6x6 uniform RGB cube (0, 51, 102, 153, 204, 255)
  // Indices 216..255: 40 extra smooth grayscale + dark UI slate tones
  function buildGlobalPalette() {
    const pal = new Uint8Array(256 * 3);
    let p = 0;
    const levels = [0, 51, 102, 153, 204, 255];
    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 6; g++) {
        for (let b = 0; b < 6; b++) {
          pal[p++] = levels[r];
          pal[p++] = levels[g];
          pal[p++] = levels[b];
        }
      }
    }
    // 32 smooth grays + 8 dark UI navy/slate tones for crisp dark backgrounds & text
    for (let i = 0; i < 32; i++) {
      const v = Math.round((i / 31) * 255);
      pal[p++] = v; pal[p++] = v; pal[p++] = v;
    }
    const uiExtras = [
      [11, 15, 25], [15, 23, 42], [17, 24, 39], [30, 41, 59],
      [56, 189, 248], [249, 115, 22], [34, 197, 94], [248, 250, 252]
    ];
    for (const [r, g, b] of uiExtras) {
      pal[p++] = r; pal[p++] = g; pal[p++] = b;
    }
    return pal;
  }

  const GLOBAL_PALETTE = buildGlobalPalette();

  // Fast O(1) quantizer from RGBA ImageData -> palette index (with exact dark-UI check)
  function quantizeRgbaToIndices(rgba, width, height) {
    const n = width * height;
    const out = new Uint8Array(n);
    for (let i = 0, o = 0; i < n; i++, o += 4) {
      const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
      // Fast dark-background exact match (ResViz canvas dark navy #090d16 / #0f172a)
      if (r < 28 && g < 36 && b < 52) {
        out[i] = (r < 14 && g < 20) ? 248 : 249;
        continue;
      }
      // Near-gray uses the smooth 32-step grayscale ramp (216..247)
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (maxC - minC <= 10) {
        out[i] = 216 + Math.round(((r + g + b) / 765) * 31);
        continue;
      }
      // 6x6x6 RGB cube quantization
      const ri = Math.round(r / 51);
      const gi = Math.round(g / 51);
      const bi = Math.round(b / 51);
      out[i] = ri * 36 + gi * 6 + bi;
    }
    return out;
  }

  // Standard GIF89a Variable-Width LZW Encoder (minCodeSize = 8 -> clear=256, eoi=257)
  function lzwEncode(indices, minCodeSize = 8) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    const maxTable = 4096;

    // Flat hash-free trie using Int32Array(4096 * 256) would be 4MB; use compact open-addressing hash table!
    const HASH_SIZE = 8197;
    const hKey = new Int32Array(HASH_SIZE);
    const hVal = new Int32Array(HASH_SIZE);
    hKey.fill(-1);

    const outChunks = [];
    let subBlock = new Uint8Array(256);
    let subLen = 0;

    let bitBuf = 0;
    let bitCount = 0;
    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;

    const flushSubBlock = () => {
      if (subLen > 0) {
        const blk = new Uint8Array(subLen + 1);
        blk[0] = subLen;
        blk.set(subBlock.subarray(0, subLen), 1);
        outChunks.push(blk);
        subLen = 0;
      }
    };

    const emitCode = (code) => {
      bitBuf |= (code << bitCount);
      bitCount += codeSize;
      while (bitCount >= 8) {
        subBlock[subLen++] = bitBuf & 0xff;
        if (subLen === 255) flushSubBlock();
        bitBuf >>= 8;
        bitCount -= 8;
      }
    };

    const resetTable = () => {
      hKey.fill(-1);
      nextCode = eoiCode + 1;
      codeSize = minCodeSize + 1;
    };

    emitCode(clearCode);
    if (indices.length === 0) {
      emitCode(eoiCode);
    } else {
      let prefix = indices[0];
      for (let i = 1; i < indices.length; i++) {
        const k = indices[i];
        const key = (prefix << 8) | k;
        let slot = ((prefix * 313 + k * 17) & 0x7fffffff) % HASH_SIZE;
        let found = -1;
        while (hKey[slot] !== -1) {
          if (hKey[slot] === key) { found = hVal[slot]; break; }
          slot++;
          if (slot >= HASH_SIZE) slot = 0;
        }
        if (found !== -1) {
          prefix = found;
        } else {
          emitCode(prefix);
          if (nextCode < maxTable) {
            hKey[slot] = key;
            hVal[slot] = nextCode++;
            if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
          } else {
            emitCode(clearCode);
            resetTable();
          }
          prefix = k;
        }
      }
      emitCode(prefix);
      emitCode(eoiCode);
    }

    if (bitCount > 0) {
      subBlock[subLen++] = bitBuf & 0xff;
    }
    flushSubBlock();
    outChunks.push(new Uint8Array([0])); // Block terminator
    return outChunks;
  }

  class SimpleGifEncoder {
    constructor(width, height, delayMs = 350) {
      this.width = width;
      this.height = height;
      this.delayCs = Math.max(2, Math.round(delayMs / 10)); // GIF delay in centiseconds (1/100s)
      this.parts = [];
      this._writeHeader();
    }

    _writeHeader() {
      const w = this.width, h = this.height;
      // Header + Logical Screen Descriptor (256-color global palette)
      const hdr = new Uint8Array([
        0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // "GIF89a"
        w & 0xff, (w >> 8) & 0xff,
        h & 0xff, (h >> 8) & 0xff,
        0xf7, // Global Color Table flag=1, color res=7 (8-bit), sort=0, size=7 (256 colors)
        0x00, // Background color index
        0x00  // Pixel aspect ratio
      ]);
      this.parts.push(hdr);
      this.parts.push(GLOBAL_PALETTE);

      // NETSCAPE2.0 Application Extension for infinite looping
      this.parts.push(new Uint8Array([
        0x21, 0xff, 0x0b,
        0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30,
        0x03, 0x01, 0x00, 0x00, 0x00
      ]));
    }

    addFrameFromRgba(rgba, delayMs = null) {
      const w = this.width, h = this.height;
      const delay = delayMs !== null ? Math.max(2, Math.round(delayMs / 10)) : this.delayCs;

      // Graphic Control Extension
      this.parts.push(new Uint8Array([
        0x21, 0xf9, 0x04,
        0x04, // Disposal method = 1 (do not dispose)
        delay & 0xff, (delay >> 8) & 0xff,
        0x00, // Transparent color index (unused)
        0x00
      ]));

      // Image Descriptor
      this.parts.push(new Uint8Array([
        0x2c,
        0x00, 0x00, 0x00, 0x00,
        w & 0xff, (w >> 8) & 0xff,
        h & 0xff, (h >> 8) & 0xff,
        0x00 // No local color table, non-interlaced
      ]));

      // LZW Min Code Size = 8
      this.parts.push(new Uint8Array([0x08]));
      const indices = quantizeRgbaToIndices(rgba, w, h);
      const chunks = lzwEncode(indices, 8);
      for (const ch of chunks) this.parts.push(ch);
    }

    finishBytes() {
      this.parts.push(new Uint8Array([0x3b])); // GIF Trailer ";"
      let total = 0;
      for (const p of this.parts) total += p.length;
      const out = new Uint8Array(total);
      let off = 0;
      for (const p of this.parts) {
        out.set(p, off);
        off += p.length;
      }
      return out;
    }

    finishBlob() {
      return new Blob([this.finishBytes()], { type: "image/gif" });
    }
  }

  global.SimpleGifEncoder = SimpleGifEncoder;
})(typeof window !== "undefined" ? window : globalThis);
