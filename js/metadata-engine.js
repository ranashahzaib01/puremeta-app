/*!
 * PureMeta — metadata engine: lossless JPEG / PNG / WebP stripping and forensic analysis
 * 100% client-side. No network calls.
 */
'use strict';

// Shared format constants
var QUALITY = { jpeg: 0.98, webp: 0.95 };
var MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
var EXT = { jpeg: '.jpg', png: '.png', webp: '.webp' };
var LABEL = { jpeg: 'JPEG', png: 'PNG', webp: 'WebP' };

var latin1 = new TextDecoder('latin1');
var utf8 = new TextDecoder('utf-8');

// =====================================================================
// Helpers
// =====================================================================
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  var k = 1024;
  var sizes = ['B', 'KB', 'MB', 'GB'];
  var i = Math.min(sizes.length - 1, Math.floor(Math.log(Math.abs(bytes)) / Math.log(k)));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function uniq(arr) {
  return arr.filter(function (v, i) { return arr.indexOf(v) === i; });
}

function truncate(s, n) {
  s = String(s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}

function readAsArrayBuffer(blob) {
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return new Promise(function (resolve, reject) {
    var r = new FileReader();
    r.onload = function () { resolve(r.result); };
    r.onerror = function () { reject(r.error); };
    r.readAsArrayBuffer(blob);
  });
}

function detectType(buffer) {
  var b = new Uint8Array(buffer, 0, Math.min(12, buffer.byteLength));
  if (b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return 'jpeg';
  var sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  if (b.length >= 8 && sig.every(function (v, i) { return b[i] === v; })) return 'png';
  if (b.length === 12 && ascii(b, 0, 4, 12) === 'RIFF' && ascii(b, 8, 4, 12) === 'WEBP') return 'webp';
  return null;
}

function ascii(bytes, start, maxLen, end) {
  var s = '';
  var stop = Math.min(start + maxLen, end);
  for (var i = start; i < stop; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function outputName(name, sourceKind, outKind) {
  var dot = name.lastIndexOf('.');
  var base = dot > 0 ? name.slice(0, dot) : name;
  var ext = (sourceKind === outKind && dot > 0) ? name.slice(dot) : EXT[outKind];
  return base + '_clean' + ext;
}

function randomHex(nBytes) {
  var b = new Uint8Array(nBytes);
  crypto.getRandomValues(b);
  return Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
}

function rm(group, detail, kind, start, end) {
  return { group: group, detail: detail, kind: kind, start: start, end: end };
}

// =====================================================================
// EXIF / TIFF reader
// =====================================================================
function parseTiff(bytes, start, end) {
  if (end - start < 8) return null;
  var le = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
  var be = bytes[start] === 0x4D && bytes[start + 1] === 0x4D;
  if (!le && !be) return null;
  function u16(p) { return le ? (bytes[p] | (bytes[p + 1] << 8)) : ((bytes[p] << 8) | bytes[p + 1]); }
  function u32(p) {
    return (le
      ? (bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24))
      : ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3])) >>> 0;
  }
  var TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8 };
  function readIfd(off) {
    var res = {};
    var p = start + off;
    if (!off || p + 2 > end) return res;
    var n = u16(p);
    if (n > 1000) return res;
    for (var i = 0; i < n; i++) {
      var e = p + 2 + i * 12;
      if (e + 12 > end) break;
      var type = u16(e + 2);
      var count = u32(e + 4);
      var total = (TYPE_SIZE[type] || 1) * count;
      var pos = total <= 4 ? e + 8 : start + u32(e + 8);
      if (total > 65536 || pos + total > end) continue;
      res[u16(e)] = { type: type, count: count, pos: pos };
    }
    return res;
  }
  function val(entry) {
    if (!entry) return undefined;
    var t = entry.type, c = entry.count, p = entry.pos, out = [], i;
    if (t === 2 || t === 7 || t === 1) {
      var s = '';
      for (i = 0; i < c; i++) {
        var ch = bytes[p + i];
        if (ch === 0) { if (t === 2) break; else continue; }
        s += String.fromCharCode(ch);
      }
      return s.trim();
    }
    for (i = 0; i < c && i < 16; i++) {
      if (t === 3 || t === 8) out.push(u16(p + i * 2));
      else if (t === 4 || t === 9) out.push(u32(p + i * 4));
      else if (t === 5 || t === 10) {
        var den = u32(p + i * 8 + 4);
        out.push(den ? u32(p + i * 8) / den : 0);
      }
    }
    return c === 1 ? out[0] : out;
  }
  var ifd0 = readIfd(u32(start + 4));
  var exif = ifd0[0x8769] ? readIfd(val(ifd0[0x8769])) : {};
  var gps = ifd0[0x8825] ? readIfd(val(ifd0[0x8825])) : {};
  return { ifd0: ifd0, exif: exif, gps: gps, val: val };
}

function readExifOrientation(bytes, start, end) {
  try {
    var t = parseTiff(bytes, start, end);
    var o = t && t.val(t.ifd0[0x0112]);
    return typeof o === 'number' ? o : 1;
  } catch (err) { return 1; }
}

// =====================================================================
// JPEG — lossless
// =====================================================================
function jpegName(m) {
  if (m === 0xD8) return 'SOI';
  if (m === 0xD9) return 'EOI';
  if (m === 0xDA) return 'SOS';
  if (m === 0xDB) return 'DQT';
  if (m === 0xC4) return 'DHT';
  if (m === 0xDD) return 'DRI';
  if (m === 0xCC) return 'DAC';
  if (m === 0xFE) return 'COM';
  if (m >= 0xC0 && m <= 0xCF) return 'SOF' + (m - 0xC0);
  if (m >= 0xE0 && m <= 0xEF) return 'APP' + (m - 0xE0);
  return '0xFF' + m.toString(16).toUpperCase();
}

function stripJpegLossless(buffer) {
  var bytes = new Uint8Array(buffer);
  var view = new DataView(buffer);
  var len = bytes.length;
  if (len < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) throw new Error('Not a valid JPEG (missing SOI)');

  var parts = [bytes.subarray(0, 2)];
  var segments = [{ name: 'SOI', size: 2, status: 'kept' }];
  var removed = [];
  var warnings = [];
  var info = {};
  var offset = 2;
  var sawSOS = false;
  var adobeTransform = -1;

  while (offset < len) {
    if (bytes[offset] !== 0xFF) throw new Error('Corrupt JPEG: expected marker at byte ' + offset);
    while (offset + 1 < len && bytes[offset + 1] === 0xFF) offset++; // fill bytes
    if (offset + 1 >= len) break;
    var m = bytes[offset + 1];

    if (m === 0xD9) {
      parts.push(bytes.subarray(offset, offset + 2));
      segments.push({ name: 'EOI', size: 2, status: 'kept' });
      offset += 2;
      if (offset < len) {
        removed.push(rm('Trailing Data', formatBytes(len - offset) + ' after EOI', 'trailing', offset, len));
        segments.push({ name: 'Trailing data', size: len - offset, status: 'removed', note: 'appended after EOI' });
      }
      break;
    }
    if (m === 0x01 || (m >= 0xD0 && m <= 0xD7)) {
      parts.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }

    if (offset + 4 > len) throw new Error('Corrupt JPEG: truncated segment header');
    var segLen = view.getUint16(offset + 2);
    if (segLen < 2) throw new Error('Corrupt JPEG: invalid segment length');
    var segEnd = offset + 2 + segLen;
    if (segEnd > len) throw new Error('Corrupt JPEG: segment exceeds file size');
    var p0 = offset + 4;
    var name = jpegName(m);

    if (m === 0xDA) {
      sawSOS = true;
      var p = segEnd;
      while (p < len) {
        if (bytes[p] === 0xFF && p + 1 < len) {
          var n = bytes[p + 1];
          if (n === 0x00 || (n >= 0xD0 && n <= 0xD7)) { p += 2; continue; }
          if (n === 0xFF) { p++; continue; }
          break;
        }
        p++;
      }
      if (p > len) p = len;
      parts.push(bytes.subarray(offset, p));
      segments.push({ name: 'SOS', size: p - offset, status: 'kept', note: 'image data' });
      offset = p;
      continue;
    }

    if ((m >= 0xE0 && m <= 0xEF) || m === 0xFE) {
      var id = ascii(bytes, p0, 40, segEnd);
      if (m === 0xE2 && id.indexOf('ICC_PROFILE\0') === 0) {
        parts.push(bytes.subarray(offset, segEnd));
        segments.push({ name: name, size: segLen + 2, status: 'kept', note: 'ICC color profile' });
      } else {
        var r = classifyJpegSegment(m, id, bytes, p0, segEnd, warnings);
        r.start = p0; r.end = segEnd;
        removed.push(r);
        segments.push({ name: name, size: segLen + 2, status: 'removed', note: r.detail });
        if (m === 0xEE && id.indexOf('Adobe') === 0 && segEnd - p0 >= 12) adobeTransform = bytes[p0 + 11];
      }
    } else {
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC && p0 + 5 < segEnd) {
        info.height = (bytes[p0 + 1] << 8) | bytes[p0 + 2];
        info.width = (bytes[p0 + 3] << 8) | bytes[p0 + 4];
        info.components = bytes[p0 + 5];
      }
      parts.push(bytes.subarray(offset, segEnd));
      segments.push({ name: name, size: segLen + 2, status: 'kept' });
    }
    offset = segEnd;
  }

  if (!sawSOS) throw new Error('Corrupt JPEG: no image scan (SOS) found');

  // The Adobe APP14 transform flag changes how CMYK and RGB-coded JPEGs decode:
  // when it matters, put back a minimal 12-byte version carrying only that flag.
  if (adobeTransform >= 0 && (info.components === 4 || (info.components === 3 && adobeTransform === 0))) {
    removed = removed.filter(function (x) { return x.group !== 'Adobe Header'; });
    segments.forEach(function (s) {
      if (s.name === 'APP14') { s.status = 'kept'; s.note = 'Adobe color transform (sanitized)'; }
    });
    parts.splice(1, 0, new Uint8Array([0xFF, 0xEE, 0x00, 0x0E, 0x41, 0x64, 0x6F, 0x62, 0x65,
                                       0x00, 0x64, 0x00, 0x00, 0x00, 0x00, adobeTransform]));
  }

  return { blob: new Blob(parts, { type: MIME.jpeg }), removed: removed, warnings: warnings, segments: segments, info: info };
}

function classifyJpegSegment(m, id, bytes, p0, segEnd, warnings) {
  if (m === 0xFE) return rm('Comments', 'COM comment', 'com');
  switch (m) {
    case 0xE0:
      if (id.indexOf('JFXX') === 0) return rm('Thumbnails', 'APP0 JFXX thumbnail', 'other');
      return rm('JFIF Header', 'APP0 ' + (id.indexOf('JFIF') === 0 ? 'JFIF' : 'data'), 'other');
    case 0xE1:
      if (id.indexOf('Exif\0') === 0) {
        var o = readExifOrientation(bytes, p0 + 6, segEnd);
        if (o > 1 && o <= 8) warnings.push('orientation');
        return rm('EXIF/XMP', 'APP1 EXIF', 'exif');
      }
      if (id.indexOf('http://ns.adobe.com/') === 0) return rm('EXIF/XMP', 'APP1 XMP', 'xmp');
      return rm('EXIF/XMP', 'APP1 data', 'other');
    case 0xE2:
      if (id.indexOf('MPF') === 0) return rm('Multi-Picture', 'APP2 MPF', 'other');
      if (id.indexOf('FPXR') === 0) return rm('Other', 'APP2 FlashPix', 'other');
      return rm('Other', 'APP2 data', 'other');
    case 0xEB: return rm('C2PA', 'APP11 JUMBF/C2PA', 'c2pa');
    case 0xEC: return rm('Edit History', 'APP12 ' + (id.indexOf('Ducky') === 0 ? 'Ducky' : 'PictureInfo'), 'other');
    case 0xED: return rm('Edit History', 'APP13 IPTC/Photoshop', 'iptc');
    case 0xEE: return rm('Adobe Header', 'APP14 Adobe', 'other');
    default: return rm('Other', 'APP' + (m - 0xE0), 'other');
  }
}

// =====================================================================
// PNG — lossless
// =====================================================================
var PNG_KEEP = { IHDR: 1, PLTE: 1, IDAT: 1, IEND: 1, iCCP: 1, sRGB: 1, gAMA: 1, cHRM: 1, tRNS: 1 };

function stripPngLossless(buffer) {
  var bytes = new Uint8Array(buffer);
  var view = new DataView(buffer);
  var len = bytes.length;
  var parts = [bytes.subarray(0, 8)];
  var segments = [];
  var removed = [];
  var warnings = [];
  var info = {};
  var offset = 8;
  var sawIHDR = false;
  var sawIEND = false;
  var idatCount = 0, idatSize = 0;

  while (offset + 12 <= len) {
    var dataLen = view.getUint32(offset);
    var type = ascii(bytes, offset + 4, 4, len);
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Error('Corrupt PNG: invalid chunk type at byte ' + offset);
    var chunkEnd = offset + 12 + dataLen;
    if (chunkEnd > len) throw new Error('Corrupt PNG: chunk "' + type + '" exceeds file size');
    if (offset === 8 && type !== 'IHDR') throw new Error('Corrupt PNG: first chunk is not IHDR');
    var d0 = offset + 8, d1 = d0 + dataLen;

    if (type === 'IHDR' && dataLen >= 13) {
      sawIHDR = true;
      info.width = view.getUint32(d0);
      info.height = view.getUint32(d0 + 4);
      info.bitDepth = bytes[d0 + 8];
    }
    if (type === 'acTL') info.animated = true;

    if (PNG_KEEP[type]) {
      parts.push(bytes.subarray(offset, chunkEnd));
      if (type === 'IDAT') { idatCount++; idatSize += dataLen + 12; }
      else segments.push({ name: type, size: dataLen + 12, status: 'kept', note: type === 'iCCP' ? 'ICC color profile' : '' });
    } else {
      var r = classifyPngChunk(type, warnings);
      r.start = d0; r.end = d1;
      r.seg = { name: type, size: dataLen + 12, status: 'removed', note: r.detail };
      removed.push(r);
      segments.push(r.seg);
    }

    offset = chunkEnd;
    if (type === 'IEND') { sawIEND = true; break; }
  }

  if (!sawIHDR) throw new Error('Corrupt PNG: missing IHDR');
  if (!sawIEND) throw new Error('Corrupt PNG: missing IEND');
  if (idatCount) {
    var iend = segments.length && segments[segments.length - 1].name === 'IEND' ? segments.pop() : null;
    segments.push({ name: 'IDAT', size: idatSize, status: 'kept', note: idatCount > 1 ? idatCount + ' chunks, image data' : 'image data' });
    if (iend) segments.push(iend);
  }
  if (offset < len) {
    removed.push(rm('Trailing Data', formatBytes(len - offset) + ' after IEND', 'trailing', offset, len));
    segments.push({ name: 'Trailing data', size: len - offset, status: 'removed', note: 'appended after IEND' });
  }

  return { blob: new Blob(parts, { type: MIME.png }), removed: removed, warnings: warnings, segments: segments, info: info };
}

function classifyPngChunk(type, warnings) {
  if (type === 'caBX') return rm('C2PA', 'caBX C2PA manifest', 'c2pa');
  if (type === 'eXIf') return rm('EXIF/XMP', 'eXIf EXIF', 'exif');
  if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') return rm('Text Metadata', type + ' text', 'text');
  if (type === 'tIME') return rm('Edit History', 'tIME modification time', 'time');
  if (type === 'acTL' || type === 'fcTL' || type === 'fdAT') {
    if (warnings.indexOf('animation') < 0) warnings.push('animation');
    return rm('Animation', type + ' animation', 'other');
  }
  return rm('Other', type, 'other');
}

// =====================================================================
// WebP — lossless (RIFF)
// =====================================================================
var WEBP_KEEP = { 'VP8 ': 1, 'VP8L': 1, 'VP8X': 1, 'ANIM': 1, 'ANMF': 1, 'ALPH': 1, 'ICCP': 1 };

function stripWebpLossless(buffer) {
  var bytes = new Uint8Array(buffer);
  var view = new DataView(buffer);
  var len = bytes.length;
  if (len < 20 || ascii(bytes, 0, 4, len) !== 'RIFF' || ascii(bytes, 8, 4, len) !== 'WEBP') {
    throw new Error('Not a valid WebP (missing RIFF/WEBP header)');
  }
  var riffEnd = Math.min(len, 8 + view.getUint32(4, true));
  var parts = [];
  var segments = [{ name: 'RIFF/WEBP', size: 12, status: 'kept', note: 'size header rewritten' }];
  var removed = [];
  var warnings = [];
  var info = {};
  var vp8x = null;
  var offset = 12;
  var sawImage = false;

  while (offset + 8 <= riffEnd) {
    var fourcc = ascii(bytes, offset, 4, len);
    var size = view.getUint32(offset + 4, true);
    var d0 = offset + 8, d1 = d0 + size;
    if (d1 > riffEnd) throw new Error('Corrupt WebP: chunk "' + fourcc.trim() + '" exceeds file size');
    var next = d1 + (size & 1);

    if (WEBP_KEEP[fourcc]) {
      if (fourcc === 'VP8X') {
        vp8x = bytes.slice(offset, d1); // copy so the flags can be edited
        if (size >= 10) {
          info.width = 1 + (bytes[d0 + 4] | (bytes[d0 + 5] << 8) | (bytes[d0 + 6] << 16));
          info.height = 1 + (bytes[d0 + 7] | (bytes[d0 + 8] << 8) | (bytes[d0 + 9] << 16));
        }
        parts.push(vp8x);
      } else {
        parts.push(bytes.subarray(offset, d1));
      }
      if (size & 1) parts.push(new Uint8Array(1)); // RIFF pad byte
      if (fourcc === 'ANIM') info.animated = true;
      if (fourcc === 'VP8 ' || fourcc === 'VP8L' || fourcc === 'ANMF') sawImage = true;
      if (!info.width && fourcc === 'VP8L' && size >= 5) {
        info.width = 1 + (((bytes[d0 + 2] & 0x3F) << 8) | bytes[d0 + 1]);
        info.height = 1 + (((bytes[d0 + 4] & 0x0F) << 10) | (bytes[d0 + 3] << 2) | ((bytes[d0 + 2] & 0xC0) >> 6));
      }
      if (!info.width && fourcc === 'VP8 ' && size >= 10) {
        info.width = (bytes[d0 + 6] | (bytes[d0 + 7] << 8)) & 0x3FFF;
        info.height = (bytes[d0 + 8] | (bytes[d0 + 9] << 8)) & 0x3FFF;
      }
      segments.push({
        name: fourcc.trim(), size: 8 + size + (size & 1), status: 'kept',
        note: fourcc === 'ICCP' ? 'ICC color profile' : (fourcc === 'VP8X' ? 'flags updated' : 'image data')
      });
    } else {
      var r;
      if (fourcc === 'EXIF') r = rm('EXIF/XMP', 'EXIF chunk', 'exif');
      else if (fourcc === 'XMP ') r = rm('EXIF/XMP', 'XMP chunk', 'xmp');
      else if (fourcc === 'C2PA') r = rm('C2PA', 'C2PA manifest chunk', 'c2pa');
      else r = rm('Other', 'chunk "' + fourcc.trim() + '"', 'other');
      r.start = d0; r.end = d1;
      removed.push(r);
      segments.push({ name: fourcc.trim(), size: 8 + size + (size & 1), status: 'removed', note: r.detail });
    }
    offset = next;
  }

  if (!sawImage) throw new Error('Corrupt WebP: no image data chunk found');
  if (vp8x) vp8x[8] &= ~(0x08 | 0x04); // clear EXIF (E) and XMP (X) flags
  if (riffEnd < len) {
    removed.push(rm('Trailing Data', formatBytes(len - riffEnd) + ' after RIFF', 'trailing', riffEnd, len));
    segments.push({ name: 'Trailing data', size: len - riffEnd, status: 'removed', note: 'appended after RIFF' });
  }

  var body = parts.reduce(function (s, p) { return s + p.length; }, 0);
  var header = new Uint8Array(12);
  header.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  new DataView(header.buffer).setUint32(4, body + 4, true); // file size - 8
  header.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  parts.unshift(header);

  return { blob: new Blob(parts, { type: MIME.webp }), removed: removed, warnings: warnings, segments: segments, info: info };
}

function stripLossless(kind, buffer) {
  if (kind === 'jpeg') return stripJpegLossless(buffer);
  if (kind === 'png') return stripPngLossless(buffer);
  if (kind === 'webp') return stripWebpLossless(buffer);
  throw new Error('Unsupported format');
}

// =====================================================================
// Forensic metadata analysis
// =====================================================================
var AI_PATTERNS = [
  // Distinctive names have no leading \b: in binary CBOR a length byte (often a letter) precedes the string
  [/openai/i, 'OpenAI'], [/chatgpt/i, 'ChatGPT'], [/dall[\s·\-_]?e\b/i, 'DALL·E'],
  [/gpt-?4o/i, 'GPT-4o'], [/gpt-image/i, 'GPT Image'], [/\bsora\b/i, 'Sora'],
  [/firefly/i, 'Adobe Firefly'], [/midjourney/i, 'Midjourney'],
  [/stable[\s_-]?diffusion/i, 'Stable Diffusion'], [/stability\s?ai\b/i, 'Stability AI'],
  [/comfyui/i, 'ComfyUI'], [/novelai/i, 'NovelAI'], [/google imagen\b|\bimagen \d/i, 'Google Imagen'],
  [/\bgemini\b/i, 'Google Gemini'], [/synthid/i, 'SynthID'], [/bing image creator/i, 'Bing Image Creator'],
  [/microsoft designer/i, 'Microsoft Designer'], [/\bmeta ai\b/i, 'Meta AI'], [/ideogram/i, 'Ideogram'],
  [/leonardo\.ai/i, 'Leonardo.Ai'], [/\bflux\.1\b/i, 'FLUX.1'], [/\brunwayml\b|\brunway gen/i, 'Runway'],
  [/compositeWithTrainedAlgorithmicMedia/, 'compositeWithTrainedAlgorithmicMedia'],
  [/trainedAlgorithmicMedia/, 'trainedAlgorithmicMedia'], [/algorithmicMedia/, 'algorithmicMedia'],
  [/\bai[\s_-]generated\b/i, '"AI generated" label'],
  [/c2pa/i, 'C2PA'], [/contentauth|content credentials/i, 'Content Credentials'], [/\bjumb[fd]\b/i, 'JUMBF']
];

var EXIF_FIELDS = [
  ['ifd0', 0x010F, 'Camera make'], ['ifd0', 0x0110, 'Camera model'], ['exif', 0xA434, 'Lens'],
  ['exif', 0xA431, 'Body serial number'], ['exif', 0xA435, 'Lens serial number'], ['exif', 0xA430, 'Camera owner'],
  ['ifd0', 0x013B, 'Artist'], ['ifd0', 0x8298, 'Copyright'], ['ifd0', 0x010E, 'Description'],
  ['exif', 0xA420, 'Image unique ID']
];

function emptyReport() {
  return {
    ai: [], c2pa: { present: false, generators: [], agents: [], sourceTypes: [], actions: [] },
    device: [], gps: null, software: [], history: [], dates: [], text: [], counts: {}
  };
}

function addUnique(list, value) {
  if (value && list.indexOf(value) < 0 && list.length < 40) list.push(value);
}

async function inflate(u8) {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    var stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (err) { return null; }
}

async function parsePngText(type, bytes, d0, d1) {
  var nul = d0;
  while (nul < d1 && bytes[nul] !== 0) nul++;
  var key = latin1.decode(bytes.subarray(d0, nul));
  var p = nul + 1, value = '';
  if (type === 'tEXt') {
    value = latin1.decode(bytes.subarray(p, d1));
  } else if (type === 'zTXt') {
    var z = await inflate(bytes.subarray(p + 1, d1));
    value = z ? latin1.decode(z) : '[compressed text]';
  } else {
    var compressed = bytes[p] === 1;
    p += 2;
    while (p < d1 && bytes[p] !== 0) p++; // language tag
    p++;
    while (p < d1 && bytes[p] !== 0) p++; // translated keyword
    p++;
    var raw = bytes.subarray(Math.min(p, d1), d1);
    if (compressed) { var zi = await inflate(raw); value = zi ? utf8.decode(zi) : '[compressed text]'; }
    else value = utf8.decode(raw);
  }
  return { key: key, value: value };
}

function exifFields(tiff, rep) {
  if (!tiff) return;
  EXIF_FIELDS.forEach(function (f) {
    var v = tiff.val(tiff[f[0]][f[1]]);
    if (v !== undefined && v !== '' && typeof v !== 'object') rep.device.push({ label: f[2], value: String(v) });
  });
  var exp = tiff.val(tiff.exif[0x829A]), fn = tiff.val(tiff.exif[0x829D]),
      iso = tiff.val(tiff.exif[0x8827]), fl = tiff.val(tiff.exif[0x920A]);
  var shot = [];
  if (typeof exp === 'number' && exp > 0) shot.push(exp < 1 ? '1/' + Math.round(1 / exp) + ' s' : exp + ' s');
  if (typeof fn === 'number' && fn > 0) shot.push('f/' + fn.toFixed(1));
  if (typeof iso === 'number') shot.push('ISO ' + iso);
  if (typeof fl === 'number' && fl > 0) shot.push(fl.toFixed(1) + ' mm');
  if (shot.length) rep.device.push({ label: 'Exposure', value: shot.join(' • ') });

  var sw = tiff.val(tiff.ifd0[0x0131]);
  if (typeof sw === 'string') addUnique(rep.software, sw);
  [[tiff.ifd0, 0x0132, 'Modified'], [tiff.exif, 0x9003, 'Taken'], [tiff.exif, 0x9004, 'Digitized']].forEach(function (d) {
    var v = tiff.val(d[0][d[1]]);
    if (typeof v === 'string' && v) rep.dates.push({ label: d[2], value: v });
  });

  var g = tiff.gps;
  if (Object.keys(g).length) {
    var lat = tiff.val(g[2]), lon = tiff.val(g[4]), latRef = tiff.val(g[1]), lonRef = tiff.val(g[3]);
    var coords = null;
    if (Array.isArray(lat) && Array.isArray(lon) && lat.length === 3 && lon.length === 3) {
      var la = lat[0] + lat[1] / 60 + lat[2] / 3600;
      var lo = lon[0] + lon[1] / 60 + lon[2] / 3600;
      if (latRef === 'S') la = -la;
      if (lonRef === 'W') lo = -lo;
      if (la || lo) coords = la.toFixed(5) + ', ' + lo.toFixed(5);
    }
    var alt = tiff.val(g[6]);
    rep.gps = {
      coords: coords,
      altitude: typeof alt === 'number' ? alt.toFixed(1) + ' m' : null,
      source: 'EXIF GPS IFD (' + Object.keys(g).length + ' tags)'
    };
  }
}

function xmpValues(xml, name) {
  var re = new RegExp(name + '(?:\\s*=\\s*"([^"]*)"|\\s*>([^<]*)<)', 'g');
  var out = [], m;
  while ((m = re.exec(xml)) && out.length < 30) {
    var v = (m[1] || m[2] || '').trim();
    if (v && out.indexOf(v) < 0) out.push(v);
  }
  return out;
}

function parseXmp(xml, rep) {
  xmpValues(xml, 'xmp:CreatorTool').forEach(function (v) { addUnique(rep.software, v); });
  xmpValues(xml, 'stEvt:softwareAgent').forEach(function (v) { addUnique(rep.software, v); });
  var events = (xml.match(/<stEvt:action>|stEvt:action\s*=/g) || []).length;
  if (events) rep.history.push(events + ' edit history event(s): ' + xmpValues(xml, 'stEvt:action').join(', '));
  if (/photoshop:History/.test(xml)) rep.history.push('Photoshop history log');
  if (/xmpMM:(Original)?DocumentID/.test(xml)) rep.history.push('Unique document IDs (xmpMM) that link edited copies');
  if (/xmpMM:DerivedFrom/.test(xml)) rep.history.push('Derived-from reference to a source document');
  xmpValues(xml, 'DigitalSourceType').forEach(function (v) {
    addUnique(rep.c2pa.sourceTypes, v.split('/').pop());
  });
  [['xmp:CreateDate', 'Created (XMP)'], ['xmp:ModifyDate', 'Modified (XMP)'], ['photoshop:DateCreated', 'Created (Photoshop)']]
    .forEach(function (d) { xmpValues(xml, d[0]).forEach(function (v) { rep.dates.push({ label: d[1], value: v }); }); });
  var creator = /<dc:creator>[\s\S]*?<rdf:li[^>]*>([^<]*)</.exec(xml);
  if (creator && creator[1].trim()) rep.device.push({ label: 'Creator (XMP)', value: creator[1].trim() });
  var lat = xmpValues(xml, 'exif:GPSLatitude'), lon = xmpValues(xml, 'exif:GPSLongitude');
  if (lat.length || lon.length) {
    rep.gps = rep.gps || { coords: (lat[0] || '?') + ', ' + (lon[0] || '?'), altitude: null, source: 'XMP' };
  }
}

function parseIptc(bytes, d0, d1, rep) {
  var NAMES = { 5: 'Title', 25: 'Keywords', 80: 'By-line', 90: 'City', 95: 'State', 101: 'Country',
                105: 'Headline', 110: 'Credit', 115: 'Source', 116: 'Copyright', 120: 'Caption' };
  var found = 0;
  for (var i = d0; i + 5 <= d1 && found < 30; i++) {
    if (bytes[i] === 0x1C && bytes[i + 1] === 0x02) {
      var tag = bytes[i + 2];
      var l = (bytes[i + 3] << 8) | bytes[i + 4];
      if (l > 4000 || i + 5 + l > d1) continue;
      if (NAMES[tag]) {
        var v = utf8.decode(bytes.subarray(i + 5, i + 5 + l)).trim();
        if (v) { rep.device.push({ label: 'IPTC ' + NAMES[tag], value: v }); found++; }
      }
      i += 4 + l;
    }
  }
}

function indexOfBytes(hay, needle, from) {
  outer: for (var i = from || 0; i <= hay.length - needle.length; i++) {
    for (var j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

function cborText(b, p) {
  if (p >= b.length) return null;
  var h = b[p], ai = h & 31, q = p + 1, n;
  if ((h >> 5) !== 3) return null;
  if (ai < 24) n = ai;
  else if (ai === 24) { n = b[q]; q += 1; }
  else if (ai === 25) { n = (b[q] << 8) | b[q + 1]; q += 2; }
  else return null;
  if (n > 400 || q + n > b.length) return null;
  return utf8.decode(b.subarray(q, q + n));
}

function cborKey(key) {
  var k = [];
  for (var i = 0; i < key.length; i++) k.push(key.charCodeAt(i));
  return key.length < 24 ? [0x60 + key.length].concat(k) : [0x78, key.length].concat(k);
}

/** Collect text values that follow a CBOR map key; if the value is a map, take its "name". */
function cborValues(b, key, out) {
  var needle = cborKey(key), nameKey = cborKey('name');
  var pos = 0;
  while (out.length < 20 && (pos = indexOfBytes(b, needle, pos)) >= 0) {
    var at = pos + needle.length;
    var v = cborText(b, at);
    if (v === null) {
      var nk = indexOfBytes(b.subarray(at, at + 120), nameKey, 0);
      if (nk >= 0) v = cborText(b, at + nk + nameKey.length);
    }
    if (v) addUnique(out, v);
    pos = at;
  }
}

function parseC2pa(b, rep) {
  rep.c2pa.present = true;
  if (b.length > 4 * 1024 * 1024) b = b.subarray(0, 4 * 1024 * 1024);
  cborValues(b, 'claim_generator', rep.c2pa.generators);
  cborValues(b, 'claim_generator_info', rep.c2pa.generators);
  cborValues(b, 'softwareAgent', rep.c2pa.agents);
  cborValues(b, 'action', rep.c2pa.actions);
  var types = [];
  cborValues(b, 'digitalSourceType', types);
  types.forEach(function (t) { addUnique(rep.c2pa.sourceTypes, t.split('/').pop()); });
}

function pad(n) { return (n < 10 ? '0' : '') + n; }

async function analyze(buffer, strip) {
  var bytes = new Uint8Array(buffer);
  var rep = emptyReport();
  var corpus = [];
  var c2paBytes = [];

  for (var i = 0; i < strip.removed.length; i++) {
    var r = strip.removed[i];
    rep.counts[r.group] = (rep.counts[r.group] || 0) + 1;
    if (r.start === undefined || r.kind === 'trailing') continue;
    var seg = bytes.subarray(r.start, Math.min(r.end, r.start + 2 * 1024 * 1024));
    try {
      if (r.kind === 'exif') {
        var t0 = (seg.length > 6 && ascii(seg, 0, 6, 6) === 'Exif\0\0') ? r.start + 6 : r.start;
        exifFields(parseTiff(bytes, t0, r.end), rep);
      } else if (r.kind === 'xmp') {
        var xml = utf8.decode(seg);
        var lt = xml.indexOf('<');
        parseXmp(lt > 0 ? xml.slice(lt) : xml, rep);
      } else if (r.kind === 'c2pa') {
        c2paBytes.push(seg);
      } else if (r.kind === 'iptc') {
        parseIptc(bytes, r.start, r.end, rep);
      } else if (r.kind === 'com') {
        rep.text.push({ key: 'JPEG comment', value: utf8.decode(seg) });
      } else if (r.kind === 'time') {
        var dv = new DataView(buffer, r.start, 7);
        rep.dates.push({ label: 'Last modified (tIME)', value: dv.getUint16(0) + '-' + pad(bytes[r.start + 2]) + '-' +
          pad(bytes[r.start + 3]) + ' ' + pad(bytes[r.start + 4]) + ':' + pad(bytes[r.start + 5]) + ':' + pad(bytes[r.start + 6]) });
      } else if (r.kind === 'text') {
        var t = await parsePngText(r.detail.slice(0, 4), bytes, r.start, r.end);
        r.detail = r.detail.slice(0, 4) + ' "' + t.key + '"';
        if (r.seg) r.seg.note = r.detail;
        if (t.key === 'XML:com.adobe.xmp') { r.group = 'EXIF/XMP'; parseXmp(t.value, rep); }
        else {
          if (/^(parameters)$/i.test(t.key)) addUnique(rep.ai, 'Stable Diffusion (A1111/Forge) generation parameters');
          if (/^(prompt|workflow)$/i.test(t.key)) addUnique(rep.ai, 'ComfyUI prompt/workflow');
          if (/^software$/i.test(t.key)) addUnique(rep.software, t.value);
          if (/^(comment|description)$/i.test(t.key)) r.group = 'Comments';
          if (/^raw profile type (exif|app1)$/i.test(t.key)) r.group = 'EXIF/XMP';
          rep.text.push({ key: t.key, value: t.value });
        }
        corpus.push(t.key + ' ' + t.value);
        continue;
      }
    } catch (err) { /* skip malformed block */ }
    corpus.push(latin1.decode(seg));
  }

  if (c2paBytes.length) {
    var total = c2paBytes.reduce(function (s, x) { return s + x.length; }, 0);
    var all = new Uint8Array(total), o = 0;
    c2paBytes.forEach(function (x) { all.set(x, o); o += x.length; });
    parseC2pa(all, rep);
    corpus.push(rep.c2pa.generators.concat(rep.c2pa.agents).join(' \n '));
  }

  // Keyword scan over metadata only (long base64 runs such as embedded thumbnails are skipped)
  var text = corpus.join('\n').replace(/[A-Za-z0-9+\/=\r\n]{160,}/g, ' ');
  AI_PATTERNS.forEach(function (p) { if (p[0].test(text)) addUnique(rep.ai, p[1]); });
  if (rep.c2pa.sourceTypes.some(function (s) { return /algorithmicMedia/i.test(s); })) {
    rep.c2pa.sourceTypes.forEach(function (s) { addUnique(rep.ai, s); });
  }
  return rep;
}
