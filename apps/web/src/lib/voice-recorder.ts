/**
 * Grabador y remuxer ligero de Notas de Voz 100% compatible con Meta WhatsApp Cloud API:
 * - Firefox / Chromium con OGG Opus nativo -> envía `audio/ogg` directo (`voice: true`).
 * - Safari / iOS -> envía `audio/mp4` (.m4a) nativo aceptado por Meta.
 * - Chrome / Edge que solo graban `audio/webm;codecs=opus` -> remuxea sin pérdida los
 *   paquetes Opus crudos a un contenedor OGG/Opus válido (RFC 3533 / RFC 7845) en JS puro,
 *   permitiendo que WhatsApp lo entregue como Nota de Voz oficial con forma de onda.
 */

// Tabla CRC-32 oficial de Ogg (RFC 3533: polinomio 0x04C11DB7, MSB-first, sin reflexión)
const OGG_CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let r = i << 24;
  for (let j = 0; j < 8; j++) {
    r = (r & 0x80000000) !== 0 ? ((r << 1) ^ 0x04c11db7) >>> 0 : (r << 1) >>> 0;
  }
  OGG_CRC_TABLE[i] = r >>> 0;
}

function oggCrc32(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function buildOggPage(params: {
  packets: Uint8Array[];
  headerType: number;
  granulePos: bigint;
  serial: number;
  sequence: number;
}): Uint8Array {
  const segLengths: number[] = [];
  let payloadLen = 0;
  for (const pkt of params.packets) {
    payloadLen += pkt.byteLength;
    let rem = pkt.byteLength;
    while (rem >= 255) {
      segLengths.push(255);
      rem -= 255;
    }
    segLengths.push(rem);
  }

  const headerLen = 27 + segLengths.length;
  const page = new Uint8Array(headerLen + payloadLen);
  const view = new DataView(page.buffer);

  // "OggS"
  page[0] = 0x4f;
  page[1] = 0x67;
  page[2] = 0x67;
  page[3] = 0x53;
  page[4] = 0; // version
  page[5] = params.headerType;

  // 64-bit little-endian granule position
  const low = Number(params.granulePos & 0xffffffffn);
  const high = Number((params.granulePos >> 32n) & 0xffffffffn);
  view.setUint32(6, low, true);
  view.setUint32(10, high, true);

  view.setUint32(14, params.serial >>> 0, true);
  view.setUint32(18, params.sequence >>> 0, true);
  view.setUint32(22, 0, true); // CRC placeholder
  page[26] = segLengths.length;

  for (let i = 0; i < segLengths.length; i++) {
    page[27 + i] = segLengths[i];
  }

  let offset = headerLen;
  for (const pkt of params.packets) {
    page.set(pkt, offset);
    offset += pkt.byteLength;
  }

  const crc = oggCrc32(page);
  view.setUint32(22, crc, true);
  return page;
}

/**
 * Calcula las muestras a 48 kHz de un paquete Opus leyendo su byte TOC (RFC 6716 §3.1).
 */
function opusPacketSamples48k(packet: Uint8Array): number {
  if (packet.byteLength === 0) return 960;
  const toc = packet[0];
  const config = (toc >> 3) & 0x1f;
  let frameSamples = 960; // 20 ms default
  if (config < 12) {
    const idx = config & 0x03;
    frameSamples = [480, 960, 1920, 2880][idx] ?? 960;
  } else if (config < 16) {
    frameSamples = (config & 0x01) === 0 ? 480 : 960;
  } else {
    const idx = config & 0x03;
    frameSamples = [120, 240, 480, 960][idx] ?? 960;
  }

  const code = toc & 0x03;
  let frameCount = 1;
  if (code === 1 || code === 2) {
    frameCount = 2;
  } else if (code === 3 && packet.byteLength >= 2) {
    frameCount = packet[1] & 0x3f;
    if (frameCount <= 0) frameCount = 1;
  }
  return frameSamples * frameCount;
}

function readEbmlVint(
  data: Uint8Array,
  offset: number,
  keepMarkerBit: boolean
): { value: number; length: number } | null {
  if (offset >= data.byteLength) return null;
  const first = data[offset];
  if (first === 0) return null;
  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length++;
  }
  if (length > 8 || offset + length > data.byteLength) return null;

  let value = keepMarkerBit ? first : first & (mask - 1);
  for (let i = 1; i < length; i++) {
    value = value * 256 + data[offset + i];
  }
  return { value, length };
}

const EBML_CONTAINERS = new Set([
  0x18538067, // Segment
  0x1654ae6b, // Tracks
  0xae,       // TrackEntry
  0x1f43b675, // Cluster
  0xa0,       // BlockGroup
]);

function extractOpusPacketsFromWebm(buf: Uint8Array): {
  packets: Uint8Array[];
  opusHead: Uint8Array | null;
} {
  const packets: Uint8Array[] = [];
  let opusHead: Uint8Array | null = null;

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos < end) {
      const idRes = readEbmlVint(buf, pos, true);
      if (!idRes) break;
      pos += idRes.length;

      const sizeRes = readEbmlVint(buf, pos, false);
      if (!sizeRes) break;
      pos += sizeRes.length;

      // Tamaño desconocido en streaming (todos los bits de valor en 1)
      const isUnknownSize =
        sizeRes.length === 1
          ? sizeRes.value === 0x7f
          : sizeRes.length === 8 && sizeRes.value >= 0x00ffffffffffffff;
      const elemEnd = isUnknownSize
        ? end
        : Math.min(end, pos + sizeRes.value);

      if (EBML_CONTAINERS.has(idRes.value)) {
        walk(pos, elemEnd);
      } else if (idRes.value === 0x63a2) {
        // CodecPrivate -> si empieza con "OpusHead", conservar cabecera exacta
        const slice = buf.subarray(pos, elemEnd);
        if (
          slice.byteLength >= 19 &&
          slice[0] === 0x4f &&
          slice[1] === 0x70 &&
          slice[2] === 0x75 &&
          slice[3] === 0x73
        ) {
          opusHead = slice.slice();
        }
      } else if (idRes.value === 0xa3 || idRes.value === 0xa1) {
        // SimpleBlock (0xA3) / Block (0xA1): trackNum(VINT) + timecode(2B) + flags(1B) + Opus frame
        const trackVint = readEbmlVint(buf, pos, false);
        if (trackVint) {
          const dataStart = pos + trackVint.length + 3;
          if (dataStart < elemEnd) {
            packets.push(buf.subarray(dataStart, elemEnd));
          }
        }
      }

      if (elemEnd <= pos) break;
      pos = elemEnd;
    }
  };

  walk(0, buf.byteLength);
  return { packets, opusHead };
}

function buildDefaultOpusHead(channels = 1): Uint8Array {
  const head = new Uint8Array(19);
  const view = new DataView(head.buffer);
  const magic = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64]; // "OpusHead"
  head.set(magic, 0);
  head[8] = 1; // version
  head[9] = channels;
  view.setUint16(10, 312, true); // pre-skip
  view.setUint32(12, 48000, true); // sample rate
  view.setInt16(16, 0, true); // output gain
  head[18] = 0; // mapping family
  return head;
}

function buildOpusTags(): Uint8Array {
  const vendor = new TextEncoder().encode('Enton Suite');
  const tags = new Uint8Array(8 + 4 + vendor.byteLength + 4);
  const view = new DataView(tags.buffer);
  const magic = [0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73]; // "OpusTags"
  tags.set(magic, 0);
  view.setUint32(8, vendor.byteLength, true);
  tags.set(vendor, 12);
  view.setUint32(12 + vendor.byteLength, 0, true);
  return tags;
}

/**
 * Remuxea un Blob `audio/webm;codecs=opus` en un Blob `audio/ogg` (Opus) válido para Meta WhatsApp.
 */
export async function remuxWebmOpusToOgg(webmBlob: Blob): Promise<Blob | null> {
  const raw = new Uint8Array(await webmBlob.arrayBuffer());
  const { packets, opusHead } = extractOpusPacketsFromWebm(raw);
  if (packets.length === 0) return null;

  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Uint8Array[] = [];

  // Página 0 (BOS): OpusHead
  pages.push(
    buildOggPage({
      packets: [opusHead ?? buildDefaultOpusHead(1)],
      headerType: 0x02,
      granulePos: 0n,
      serial,
      sequence: 0,
    })
  );

  // Página 1: OpusTags
  pages.push(
    buildOggPage({
      packets: [buildOpusTags()],
      headerType: 0x00,
      granulePos: 0n,
      serial,
      sequence: 1,
    })
  );

  // Agrupar hasta 20 paquetes (~400 ms) por página Ogg para eficiencia y compatibilidad móvil
  let granule = 312n;
  let seq = 2;
  const batchSize = 20;
  for (let i = 0; i < packets.length; i += batchSize) {
    const chunk = packets.slice(i, i + batchSize);
    for (const pkt of chunk) {
      granule += BigInt(opusPacketSamples48k(pkt));
    }
    const isLast = i + batchSize >= packets.length;
    pages.push(
      buildOggPage({
        packets: chunk,
        headerType: isLast ? 0x04 : 0x00,
        granulePos: granule,
        serial,
        sequence: seq++,
      })
    );
  }

  let totalLen = 0;
  for (const p of pages) totalLen += p.byteLength;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of pages) {
    out.set(p, pos);
    pos += p.byteLength;
  }

  return new Blob([out], { type: 'audio/ogg' });
}

export function pickPreferredVoiceMime(): {
  mimeType: string;
  needsWebmRemux: boolean;
  ext: string;
  uploadMime: string;
} | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    {
      mimeType: 'audio/ogg;codecs=opus',
      needsWebmRemux: false,
      ext: 'ogg',
      uploadMime: 'audio/ogg',
    },
    {
      mimeType: 'audio/mp4;codecs=mp4a.40.2',
      needsWebmRemux: false,
      ext: 'm4a',
      uploadMime: 'audio/mp4',
    },
    {
      mimeType: 'audio/mp4',
      needsWebmRemux: false,
      ext: 'm4a',
      uploadMime: 'audio/mp4',
    },
    {
      mimeType: 'audio/webm;codecs=opus',
      needsWebmRemux: true,
      ext: 'ogg',
      uploadMime: 'audio/ogg',
    },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return null;
}

export function formatVoiceDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}
