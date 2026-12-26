/**
 * Grabador, concatenador multi-segmento y remuxer de Notas de Voz 100% compatible
 * con Meta WhatsApp Cloud API (`audio/ogg` Opus RFC 7845 + `voice: true`):
 * - Chrome / Edge / Android -> graba `audio/webm;codecs=opus` y remuxea sin pérdida
 *   a `audio/ogg` Opus (EVITA el `audio/mp4` fragmentado de Chrome que dispara Meta 131053).
 * - Firefox -> graba `audio/ogg;codecs=opus` nativo y soporta pausa/escucha/continuar
 *   extrayendo y uniendo paquetes Opus en un único stream OGG válido.
 * - Safari / iOS -> fallback nativo `audio/mp4` (.m4a).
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
export function opusPacketSamples48k(packet: Uint8Array): number {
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

export function computeDurationSecondsFromOpusPackets(
  packets: Uint8Array[]
): number {
  let samples = 0;
  for (const p of packets) {
    samples += opusPacketSamples48k(p);
  }
  return samples / 48000;
}

function readEbmlVintBigInt(
  data: Uint8Array,
  offset: number,
  keepMarkerBit: boolean
): { value: bigint; length: number; isUnknown: boolean } | null {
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

  let value = BigInt(keepMarkerBit ? first : first & (mask - 1));
  for (let i = 1; i < length; i++) {
    value = (value << 8n) | BigInt(data[offset + i]);
  }
  const allOnes = (1n << BigInt(7 * length)) - 1n;
  return {
    value,
    length,
    isUnknown: !keepMarkerBit && value === allOnes,
  };
}

const EBML_CONTAINERS = new Set<bigint>([
  0x18538067n, // Segment
  0x1654ae6bn, // Tracks
  0xaen,       // TrackEntry
  0x1f43b675n, // Cluster
  0xa0n,       // BlockGroup
]);

export function extractOpusPacketsFromWebm(buf: Uint8Array): {
  packets: Uint8Array[];
  opusHead: Uint8Array | null;
} {
  const packets: Uint8Array[] = [];
  let opusHead: Uint8Array | null = null;

  const walk = (start: number, end: number) => {
    let pos = start;
    while (pos < end) {
      const idRes = readEbmlVintBigInt(buf, pos, true);
      if (!idRes) break;
      pos += idRes.length;

      const sizeRes = readEbmlVintBigInt(buf, pos, false);
      if (!sizeRes) break;
      pos += sizeRes.length;

      const elemEnd = sizeRes.isUnknown
        ? end
        : Math.min(end, pos + Number(sizeRes.value));

      if (EBML_CONTAINERS.has(idRes.value)) {
        walk(pos, elemEnd);
      } else if (idRes.value === 0x63a2n) {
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
      } else if (idRes.value === 0xa3n || idRes.value === 0xa1n) {
        // SimpleBlock (0xA3) / Block (0xA1): trackNum(VINT) + timecode(2B) + flags(1B) + Opus frame
        const trackVint = readEbmlVintBigInt(buf, pos, false);
        if (trackVint) {
          const dataStart = pos + trackVint.length + 3;
          if (dataStart < elemEnd) {
            packets.push(buf.slice(dataStart, elemEnd));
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

/**
 * Extrae paquetes Opus crudos desde un stream OGG/Opus (útil en Firefox para
 * concatenar múltiples segmentos tras Pausar → Escuchar → Seguir grabando).
 */
export function extractOpusPacketsFromOgg(buf: Uint8Array): {
  packets: Uint8Array[];
  opusHead: Uint8Array | null;
} {
  const packets: Uint8Array[] = [];
  let opusHead: Uint8Array | null = null;
  let pendingParts: Uint8Array[] = [];
  let pos = 0;

  while (pos + 27 <= buf.byteLength) {
    // Buscar firma "OggS"
    if (
      buf[pos] !== 0x4f ||
      buf[pos + 1] !== 0x67 ||
      buf[pos + 2] !== 0x67 ||
      buf[pos + 3] !== 0x53
    ) {
      pos++;
      continue;
    }

    const segCount = buf[pos + 26];
    const segTableEnd = pos + 27 + segCount;
    if (segTableEnd > buf.byteLength) break;

    let bodyOffset = segTableEnd;
    for (let i = 0; i < segCount; i++) {
      const segLen = buf[pos + 27 + i];
      if (bodyOffset + segLen > buf.byteLength) {
        bodyOffset = buf.byteLength;
        break;
      }
      if (segLen > 0) {
        pendingParts.push(buf.subarray(bodyOffset, bodyOffset + segLen));
      }
      bodyOffset += segLen;

      // Un segmento < 255 termina el paquete actual
      if (segLen < 255) {
        let total = 0;
        for (const part of pendingParts) total += part.byteLength;
        const pkt = new Uint8Array(total);
        let p = 0;
        for (const part of pendingParts) {
          pkt.set(part, p);
          p += part.byteLength;
        }
        pendingParts = [];

        if (pkt.byteLength > 0) {
          const isHead =
            pkt.byteLength >= 19 &&
            pkt[0] === 0x4f &&
            pkt[1] === 0x70 &&
            pkt[2] === 0x75 &&
            pkt[3] === 0x73 &&
            pkt[4] === 0x48 &&
            pkt[5] === 0x65 &&
            pkt[6] === 0x61 &&
            pkt[7] === 0x64;
          const isTags =
            pkt.byteLength >= 8 &&
            pkt[0] === 0x4f &&
            pkt[1] === 0x70 &&
            pkt[2] === 0x75 &&
            pkt[3] === 0x73 &&
            pkt[4] === 0x54 &&
            pkt[5] === 0x61 &&
            pkt[6] === 0x67 &&
            pkt[7] === 0x73;

          if (isHead) {
            opusHead = pkt.slice();
          } else if (!isTags) {
            packets.push(pkt);
          }
        }
      }
    }

    pos = bodyOffset;
  }

  return { packets, opusHead };
}

function buildDefaultOpusHead(channels = 1): Uint8Array {
  const head = new Uint8Array(19);
  const view = new DataView(head.buffer);
  const magic = [0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64]; // "OpusHead"
  head.set(magic, 0);
  head[8] = 1; // version
  head[9] = channels;
  view.setUint16(10, 312, true); // pre-skip estándar Opus
  view.setUint32(12, 48000, true); // sample rate 48 kHz
  view.setInt16(16, 0, true); // output gain
  head[18] = 0; // mapping family 0 (mono/stereo)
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
 * Empaqueta uno o varios segmentos de paquetes Opus crudos en un único Blob
 * `audio/ogg` (Opus) 100% válido según RFC 3533 / RFC 7845 para Meta WhatsApp.
 */
export function muxOpusPacketsToOgg(
  packets: Uint8Array[],
  opusHead: Uint8Array | null = null
): Blob | null {
  if (packets.length === 0) return null;

  const serial = ((Math.random() * 0x7fffffff) >>> 0) + 1;
  const pages: Uint8Array[] = [];

  // Verificar si los paquetes Opus son mono (bit estéreo 0x04 en byte TOC == 0)
  // y asegurar cabecera OpusHead coherente (Meta exige Mono 1-canal para voice:true)
  const allPacketsMono = packets.every(
    (pkt) => pkt.byteLength > 0 && (pkt[0] & 0x04) === 0
  );
  let effectiveHead: Uint8Array;
  if (opusHead && opusHead.byteLength >= 19) {
    effectiveHead = opusHead.slice();
    if (allPacketsMono) {
      effectiveHead[9] = 1; // canal mono
    }
  } else {
    effectiveHead = buildDefaultOpusHead(allPacketsMono ? 1 : 2);
  }
  // RFC 7845 §4.2: asegurar que pre-skip nunca exceda el total de muestras del audio
  const totalSamples = packets.reduce(
    (sum, pkt) => sum + opusPacketSamples48k(pkt),
    0
  );
  const headView = new DataView(
    effectiveHead.buffer,
    effectiveHead.byteOffset,
    effectiveHead.byteLength
  );
  const currentPreSkip = headView.getUint16(10, true);
  if (currentPreSkip >= totalSamples) {
    headView.setUint16(10, Math.min(312, Math.max(0, totalSamples - 1)), true);
  }

  // Página 0 (BOS): OpusHead
  pages.push(
    buildOggPage({
      packets: [effectiveHead],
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

  // Agrupar paquetes respetando un máximo de 20 paquetes y <= 240 segmentos por página Ogg
  let granule = 0n;
  let seq = 2;
  let chunk: Uint8Array[] = [];
  let chunkSegs = 0;

  const flushChunk = (isLast: boolean) => {
    if (chunk.length === 0) return;
    for (const pkt of chunk) {
      granule += BigInt(opusPacketSamples48k(pkt));
    }
    pages.push(
      buildOggPage({
        packets: chunk,
        headerType: isLast ? 0x04 : 0x00,
        granulePos: granule,
        serial,
        sequence: seq++,
      })
    );
    chunk = [];
    chunkSegs = 0;
  };

  for (let i = 0; i < packets.length; i++) {
    const pkt = packets[i];
    const pktSegs = Math.floor(pkt.byteLength / 255) + 1;
    if (chunk.length > 0 && (chunk.length >= 20 || chunkSegs + pktSegs > 240)) {
      flushChunk(false);
    }
    chunk.push(pkt);
    chunkSegs += pktSegs;
  }
  flushChunk(true);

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

export async function extractOpusFromSegment(
  blob: Blob,
  container: 'webm' | 'ogg'
): Promise<{ packets: Uint8Array[]; opusHead: Uint8Array | null }> {
  const raw = new Uint8Array(await blob.arrayBuffer());
  return container === 'ogg'
    ? extractOpusPacketsFromOgg(raw)
    : extractOpusPacketsFromWebm(raw);
}

/**
 * Remuxea un Blob `audio/webm;codecs=opus` en un Blob `audio/ogg` (Opus) válido para Meta WhatsApp.
 */
export async function remuxWebmOpusToOgg(webmBlob: Blob): Promise<Blob | null> {
  const { packets, opusHead } = await extractOpusFromSegment(webmBlob, 'webm');
  return muxOpusPacketsToOgg(packets, opusHead);
}

export interface PreferredVoiceFormat {
  mimeType: string;
  container: 'ogg' | 'webm' | 'mp4';
  supportsMultiSegment: boolean;
  ext: string;
  uploadMime: string;
}

export function pickPreferredVoiceMime(): PreferredVoiceFormat | null {
  const mr = (
    globalThis as unknown as {
      MediaRecorder?: { isTypeSupported?: (mime: string) => boolean };
    }
  ).MediaRecorder;
  if (!mr || typeof mr.isTypeSupported !== 'function') return null;
  // Prioridad estricta: OGG/Opus -> WebM/Opus (remux sin pérdida a OGG/Opus) -> MP4 (solo Safari/iOS).
  // NUNCA priorizar audio/mp4 antes de WebM/Opus en Chrome porque Chrome genera fMP4 fragmentado que Meta rechaza (131053).
  const candidates: PreferredVoiceFormat[] = [
    {
      mimeType: 'audio/ogg;codecs=opus',
      container: 'ogg',
      supportsMultiSegment: true,
      ext: 'ogg',
      uploadMime: 'audio/ogg',
    },
    {
      mimeType: 'audio/webm;codecs=opus',
      container: 'webm',
      supportsMultiSegment: true,
      ext: 'ogg',
      uploadMime: 'audio/ogg',
    },
    {
      mimeType: 'audio/mp4;codecs=mp4a.40.2',
      container: 'mp4',
      supportsMultiSegment: false,
      ext: 'm4a',
      uploadMime: 'audio/mp4',
    },
    {
      mimeType: 'audio/mp4',
      container: 'mp4',
      supportsMultiSegment: false,
      ext: 'm4a',
      uploadMime: 'audio/mp4',
    },
  ];
  for (const c of candidates) {
    if (mr.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return null;
}

/**
 * Normaliza muestras de amplitud capturadas del micrófono a `barCount` barras (0.16..1.0)
 * para mostrar la forma de onda estilo WhatsApp.
 */
export function normalizeWaveformBars(
  rawSamples: number[],
  barCount = 28
): number[] {
  if (rawSamples.length === 0) {
    return Array.from({ length: barCount }, (_, i) =>
      0.24 + 0.48 * Math.abs(Math.sin(i * 0.65 + 0.4))
    );
  }
  const out: number[] = [];
  const step = rawSamples.length / barCount;
  let maxVal = 0.08;
  for (let i = 0; i < barCount; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let peak = 0;
    for (let j = start; j < end && j < rawSamples.length; j++) {
      if (rawSamples[j] > peak) peak = rawSamples[j];
    }
    out.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  return out.map((v) =>
    Math.max(0.16, Math.min(1, 0.16 + (v / maxVal) * 0.84))
  );
}

export function formatVoiceDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}
