// Pure-JS TON Bag-of-Cells (BOC) encoder for standard text comment payloads (opcode 0x00000000).
// Produces a valid base64 BOC accepted by Tonkeeper, MyTonWallet, Telegram Wallet, and TON Center.

function crc32c(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0x82f63b78 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Encodes a UTF-8 text comment into a standard single-cell TON BOC (base64).
 * Max comment length for a single non-chained cell is 123 UTF-8 bytes (127 - 4 byte opcode).
 */
export function buildTextCommentPayload(comment) {
  const text = String(comment ?? "");
  const encoder = new TextEncoder();
  const textBytes = encoder.encode(text);
  if (textBytes.length > 123) {
    throw new Error("TON comment exceeds single-cell limit (123 bytes).");
  }

  // Cell data: 4-byte zero opcode + UTF-8 comment bytes
  const cellDataLen = 4 + textBytes.length;
  const d1 = 0x00; // 0 refs, ordinary cell, level 0
  // d2 = floor(bits/8) + ceil(bits/8). Since bits is byte-aligned (cellDataLen * 8), d2 = 2 * cellDataLen.
  const d2 = cellDataLen * 2;
  const cellBytes = new Uint8Array(2 + cellDataLen);
  cellBytes[0] = d1;
  cellBytes[1] = d2;
  // bytes 2..5 stay 0x00 (text comment opcode 32-bit zero)
  cellBytes.set(textBytes, 6);

  // BOC serialization header (generic magic b5ee9c72)
  // flags byte: has_idx=0, has_crc32c=1, has_cache_bits=0, flags=0, size=1 => 0x41
  const headerLen = 4 + 1 + 1 + 1 + 1 + 1 + 1 + 1; // 11 bytes
  const body = new Uint8Array(headerLen + cellBytes.length);
  let o = 0;
  body[o++] = 0xb5;
  body[o++] = 0xee;
  body[o++] = 0x9c;
  body[o++] = 0x72;
  body[o++] = 0x41; // has_crc32c=1, size=1 byte
  body[o++] = 0x01; // off_bytes = 1
  body[o++] = 0x01; // cells = 1
  body[o++] = 0x01; // roots = 1
  body[o++] = 0x00; // absent = 0
  body[o++] = cellBytes.length; // tot_cells_size (1 byte, fits up to 255)
  body[o++] = 0x00; // root index 0
  body.set(cellBytes, o);

  const crc = crc32c(body);
  const full = new Uint8Array(body.length + 4);
  full.set(body, 0);
  // CRC32C is appended in little-endian order
  full[body.length] = crc & 0xff;
  full[body.length + 1] = (crc >>> 8) & 0xff;
  full[body.length + 2] = (crc >>> 16) & 0xff;
  full[body.length + 3] = (crc >>> 24) & 0xff;

  let binary = "";
  for (let i = 0; i < full.length; i++) {
    binary += String.fromCharCode(full[i]);
  }
  return btoa(binary);
}

export function isValidTonAddress(addr) {
  const s = String(addr ?? "").trim();
  return /^(UQ|EQ|kQ|0Q)[A-Za-z0-9_-]{30,80}$/.test(s) || /^0:[a-fA-F0-9]{64}$/.test(s);
}
