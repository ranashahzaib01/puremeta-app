/*!
 * PureMeta — video engine: lossless MP4 / MOV (ISO BMFF / QuickTime) metadata scrubber
 *
 * Metadata boxes are never cut out of the file. Each one is overwritten IN PLACE with a
 * zero-filled `free` box of exactly the same byte length, so the moov size, every
 * stco/co64 chunk offset and the mdat payload stay byte-for-byte identical.
 * Nothing is re-encoded and nothing leaves the browser.
 *
 * Depends on metadata-engine.js (rm, emptyReport, addUnique, parseXmp, parseC2pa,
 * AI_PATTERNS, utf8, latin1, ascii).
 */
'use strict';

var VIDEO_MAX_SIZE = 100 * 1024 * 1024;
var VIDEO_MIME = { mp4: 'video/mp4', mov: 'video/quicktime' };
var VIDEO_EXT = { mp4: '.mp4', mov: '.mov' };
var VIDEO_LABEL = { mp4: 'MP4', mov: 'MOV' };

var UUID_XMP = 'be7acfcb97a942e89c71999491e3afac';
var UUID_C2PA = 'd8fec3d61b0e483c92975828877ec481';
var UUID_KEEP = { // structural (PIFF / Smooth Streaming) UUIDs that must never be touched
  'a2394f525a9b4f14a2446c427c648df4': 'PIFF sample encryption',
  '8974dbce7be74c5184f97148f9882554': 'PIFF track encryption',
  'd08a4f1810f34a82b6c832d8aba183d3': 'PIFF protection header',
  '6d1d9b0542d544e680e2141daff757b2': 'Smooth Streaming tfxd',
  'd4807ef2ca3946958e5426cb9e46a79f': 'Smooth Streaming tfrf'
};

var BMFF_TOP = { ftyp: 1, moov: 1, mdat: 1, free: 1, skip: 1, wide: 1, pnot: 1, uuid: 1, meta: 1,
                 moof: 1, mfra: 1, sidx: 1, styp: 1, emsg: 1, prft: 1, pdin: 1, udta: 1, junk: 1 };
// Containers whose children we walk. stbl/mdat payloads are never modified.
var BMFF_CONTAINERS = { moov: 1, trak: 1, mdia: 1, minf: 1, edts: 1, dinf: 1, stbl: 1, mvex: 1, moof: 1, traf: 1 };
var BMFF_TIMED = { mvhd: 'Movie', tkhd: 'Track', mdhd: 'Media' };
var TELEMETRY_FORMATS = { gpmd: 'GoPro GPMF telemetry (GPS, gyro)', mebx: 'Apple timed metadata (may include location)',
                          camm: 'Camera motion metadata (camm)', rtmd: 'Sony real-time metadata (rtmd)' };

var QT_LABELS = {
  '©xyz': 'gps', 'com.apple.quicktime.location.iso6709': 'gps', 'location': 'gps', 'location-eng': 'gps',
  '©mak': 'Camera make', 'com.apple.quicktime.make': 'Camera make', 'make': 'Camera make',
  '©mod': 'Camera model', 'com.apple.quicktime.model': 'Camera model', 'model': 'Camera model',
  '©swr': 'software', '©too': 'software', '©enc': 'software', 'encoder': 'software',
  'com.apple.quicktime.software': 'software', 'com.android.version': 'software',
  '©day': 'date', 'date': 'date', 'creation_time': 'date', 'com.apple.quicktime.creationdate': 'date',
  '©aut': 'Author', '©ART': 'Artist', 'com.apple.quicktime.author': 'Author', 'artist': 'Artist',
  '©own': 'Owner', 'cprt': 'Copyright', '©cpy': 'Copyright', 'com.apple.quicktime.copyright': 'Copyright',
  'com.android.manufacturer': 'Camera make', 'com.android.model': 'Camera model',
  'com.apple.quicktime.camera.lens_model': 'Lens', 'com.apple.quicktime.camera.identifier': 'Camera'
};

function fourcc(bytes, p) {
  return String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
}

function hexOf(bytes, p, n) {
  var s = '';
  for (var i = 0; i < n; i++) s += (bytes[p + i] < 16 ? '0' : '') + bytes[p + i].toString(16);
  return s;
}

/** Read the box header at p. Returns null when the bytes cannot be a valid box. */
function readBox(dv, bytes, p, end) {
  if (p + 8 > end) return null;
  var size = dv.getUint32(p);
  var type = fourcc(bytes, p + 4);
  var header = 8;
  if (size === 1) {
    if (p + 16 > end) return null;
    size = dv.getUint32(p + 8) * 4294967296 + dv.getUint32(p + 12);
    header = 16;
  } else if (size === 0) {
    size = end - p; // box runs to the end of its parent (only legal for the last box)
  }
  if (size < header || p + size > end) return null;
  var box = { type: type, start: p, end: p + size, size: size, header: header, payload: p + header };
  if (type === 'uuid') {
    if (box.payload + 16 > box.end) return null;
    box.uuid = hexOf(bytes, box.payload, 16);
    box.payload += 16;
  }
  return box;
}

function listBoxes(dv, bytes, start, end) {
  var out = [], p = start;
  while (p < end) {
    if (end - p < 8) { // trailing padding inside a container (QuickTime allows 4 zero bytes)
      break;
    }
    var b = readBox(dv, bytes, p, end);
    if (!b) throw new Error('Corrupt or truncated box structure at byte ' + p + '.');
    out.push(b);
    p = b.end;
  }
  return out;
}

function detectVideoType(buffer) {
  if (buffer.byteLength < 16) return null;
  var bytes = new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength));
  var type = fourcc(bytes, 4);
  if (!BMFF_TOP[type]) return null;
  if (type === 'ftyp') {
    var major = fourcc(bytes, 8);
    if (major === 'qt  ') return 'mov';
    if (/^(heic|heix|hevc|mif1|msf1|avif|avis|crx )$/.test(major)) return null; // HEIF/AVIF images, CR3
    return 'mp4';
  }
  return 'mov'; // classic QuickTime files may start with wide/mdat/moov and have no ftyp
}

// ---------------- Value decoders ----------------
function cleanText(s) {
  return String(s).replace(/\u0000+$/g, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').trim();
}

/** QuickTime international text atom: u16 length, u16 language, text. */
function qtTextAtom(dv, bytes, b) {
  if (b.end - b.payload < 4) return '';
  var len = dv.getUint16(b.payload);
  if (len === 0 || b.payload + 4 + len > b.end) return '';
  return cleanText(utf8.decode(bytes.subarray(b.payload + 4, b.payload + 4 + len)));
}

/** iTunes-style `data` atom: u32 type, u32 locale, value. */
function dataAtomValue(dv, bytes, b) {
  if (b.end - b.payload < 8) return '';
  var t = dv.getUint32(b.payload) & 0xFFFFFF;
  var v0 = b.payload + 8, len = b.end - v0;
  if (t === 1 || t === 4) return cleanText(utf8.decode(bytes.subarray(v0, b.end)));
  if (t === 2 || t === 5) return cleanText(new TextDecoder('utf-16be').decode(bytes.subarray(v0, b.end)));
  if (t === 13 || t === 14 || t === 27) return '[embedded image, ' + formatBytes(len) + ']';
  if (t === 21 || t === 22) {
    if (len === 1) return String(bytes[v0]);
    if (len === 2) return String(dv.getUint16(v0));
    if (len === 4) return String(dv.getUint32(v0));
  }
  if (t === 23 && len === 4) return String(dv.getFloat32(v0));
  return '[' + formatBytes(len) + ' binary]';
}

function iso6709(s) {
  var m = /^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(s || '');
  if (!m) return null;
  return { coords: parseFloat(m[1]).toFixed(5) + ', ' + parseFloat(m[2]).toFixed(5),
           altitude: m[3] ? parseFloat(m[3]).toFixed(1) + ' m' : null };
}

/** Seconds since 1904-01-01 (QuickTime / ISO BMFF epoch) → readable UTC string. */
function macTime(secs) {
  if (!secs) return null;
  var d = new Date((secs - 2082844800) * 1000);
  if (isNaN(d.getTime()) || d.getUTCFullYear() < 1970 || d.getUTCFullYear() > 2100) return null;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function recordValue(rep, key, value, where) {
  if (!value) return;
  var role = QT_LABELS[key] || QT_LABELS[key.toLowerCase()];
  if (role === 'gps') {
    var g = iso6709(value);
    rep.gps = rep.gps || { coords: g ? g.coords : value, altitude: g ? g.altitude : null, source: where + ' (' + key + ')' };
  } else if (role === 'software') {
    addUnique(rep.software, value);
  } else if (role === 'date') {
    rep.dates.push({ label: 'Recorded (' + key + ')', value: value });
  } else if (role) {
    rep.device.push({ label: role, value: value });
  } else {
    rep.text.push({ key: where + ' ' + key, value: value });
  }
}

// ---------------- Metadata box readers (report only, never modify) ----------------
function metaChildrenStart(bytes, b) {
  // QuickTime `meta` has no version/flags; ISO `meta` is a FullBox (4 extra bytes)
  if (b.payload + 8 <= b.end && fourcc(bytes, b.payload + 4) === 'hdlr') return b.payload;
  return b.payload + 4;
}

function readMetaBox(dv, bytes, b, rep, where) {
  var kids;
  try { kids = listBoxes(dv, bytes, metaChildrenStart(bytes, b), b.end); } catch (err) { return; }
  var keys = [];
  kids.forEach(function (k) {
    if (k.type !== 'keys' || k.payload + 8 > k.end) return;
    var n = dv.getUint32(k.payload + 4), p = k.payload + 8;
    for (var i = 0; i < n && p + 8 <= k.end; i++) {
      var ks = dv.getUint32(p);
      if (ks < 8 || p + ks > k.end) break;
      keys.push(cleanText(latin1.decode(bytes.subarray(p + 8, p + ks))));
      p += ks;
    }
  });
  kids.forEach(function (k) {
    if (k.type === 'ilst') {
      var items;
      try { items = listBoxes(dv, bytes, k.payload, k.end); } catch (err) { return; }
      items.forEach(function (it) {
        var idx = dv.getUint32(it.start + 4);
        var name = (keys.length && idx >= 1 && idx <= keys.length) ? keys[idx - 1] : it.type;
        var parts;
        try { parts = listBoxes(dv, bytes, it.payload, it.end); } catch (err) { return; }
        parts.forEach(function (d) {
          if (d.type === 'name' && d.payload + 4 <= d.end) name = cleanText(latin1.decode(bytes.subarray(d.payload + 4, d.end)));
        });
        parts.forEach(function (d) { if (d.type === 'data') recordValue(rep, name, dataAtomValue(dv, bytes, d), where); });
      });
    } else if (k.type === 'xml ' || k.type === 'XMP_') {
      parseXmp(utf8.decode(bytes.subarray(k.payload, Math.min(k.end, k.payload + 2 * 1024 * 1024))), rep);
    }
  });
}

/** 3GPP location box: FullBox, u16 language, name\0, u8 role, 16.16 longitude, latitude, altitude. */
function readLoci(dv, bytes, b, rep) {
  var p = b.payload + 6, name = '';
  while (p < b.end && bytes[p] !== 0) name += String.fromCharCode(bytes[p++]);
  p += 2; // terminator + role
  if (p + 12 <= b.end) {
    var lon = dv.getInt32(p) / 65536, lat = dv.getInt32(p + 4) / 65536, alt = dv.getInt32(p + 8) / 65536;
    rep.gps = rep.gps || { coords: lat.toFixed(5) + ', ' + lon.toFixed(5), altitude: alt ? alt.toFixed(1) + ' m' : null,
                           source: 'udta/loci (3GPP)' + (name ? ' "' + name + '"' : '') };
  } else {
    rep.gps = rep.gps || { coords: 'Present (unreadable)', altitude: null, source: 'udta/loci (3GPP)' };
  }
}

function readUdta(dv, bytes, b, rep) {
  var kids;
  try { kids = listBoxes(dv, bytes, b.payload, b.end); } catch (err) { return []; }
  kids.forEach(function (k) {
    if (k.type === 'meta') { readMetaBox(dv, bytes, k, rep, 'udta/meta'); return; }
    if (k.type === 'XMP_') { parseXmp(utf8.decode(bytes.subarray(k.payload, Math.min(k.end, k.payload + 2 * 1024 * 1024))), rep); return; }
    if (k.type.charCodeAt(0) === 0xA9) { recordValue(rep, k.type, qtTextAtom(dv, bytes, k), 'udta'); return; }
    if (k.type === 'cprt' && k.payload + 6 <= k.end) {
      recordValue(rep, 'cprt', cleanText(utf8.decode(bytes.subarray(k.payload + 6, k.end))), 'udta');
      return;
    }
    if (k.type === 'loci') { readLoci(dv, bytes, k, rep); return; }
    if (/^(titl|auth|dscp|perf|gnre|albm|yrrc|kywd|name|tnam)$/.test(k.type)) {
      var t = cleanText(utf8.decode(bytes.subarray(k.payload + (k.type === 'name' || k.type === 'tnam' ? 0 : 6), k.end)));
      if (t) rep.text.push({ key: 'udta ' + k.type, value: t });
    }
  });
  return kids.map(function (k) { return k.type; });
}

// ---------------- Main scan ----------------
/**
 * Walk the box tree. Returns { boxes, removed, segments, timestamps, telemetry, info, freeResidue }.
 * Nothing is written here.
 */
function scanBmff(buffer) {
  var bytes = new Uint8Array(buffer);
  var dv = new DataView(buffer);
  var res = { strip: [], compressor: [], removed: [], segments: [], timestamps: [], telemetry: [], freeResidue: [],
              info: { brands: [], tracks: 0, duration: null, width: 0, height: 0 }, report: emptyReport() };
  var rep = res.report;
  var top = listBoxes(dv, bytes, 0, bytes.length);
  if (!top.length) throw new Error('No ISO BMFF boxes found.');
  if (!top.some(function (b) { return b.type === 'moov' || b.type === 'moof'; })) throw new Error('No moov box: this file has no playable movie structure.');

  function seg(path, b, status, note) {
    res.segments.push({ name: path, size: b.size, status: status, note: note || '' });
  }

  function markStrip(path, b, group, detail, kind) {
    res.strip.push(b);
    var r = rm(group, detail, kind, b.start, b.end);
    r.path = path;
    res.removed.push(r);
    seg(path, b, 'removed', detail);
  }

  function checkFree(path, b) {
    var p = b.payload, stop = Math.min(b.end, b.payload + 4 * 1024 * 1024);
    for (; p < stop; p++) if (bytes[p] !== 0) break;
    if (p < stop) {
      res.freeResidue.push(b);
      var r = rm('Padding', 'Leftover bytes in `' + b.type + '` padding box (' + formatBytes(b.size) + ')', 'free', b.start, b.end);
      r.path = path;
      res.removed.push(r);
      seg(path, b, 'removed', 'Padding with leftover data, zeroed');
      return true;
    }
    return false;
  }

  var track = null;
  function visit(list, parentPath, depth) {
    list.forEach(function (b) {
      var path = parentPath ? parentPath + '/' + b.type : b.type;
      var inFragment = /(^|\/)(moof|traf)(\/|$)/.test(path);
      if (b.type === 'ftyp' && b.payload + 8 <= b.end) {
        res.info.brands.push(fourcc(bytes, b.payload));
        for (var q = b.payload + 8; q + 4 <= b.end; q += 4) addUnique(res.info.brands, fourcc(bytes, q));
      }
      if (b.type === 'udta' && !inFragment) {
        var kids = readUdta(dv, bytes, b, rep);
        markStrip(path, b, 'User Data', 'User data atom (' + (kids.slice(0, 8).join(', ') || 'empty') + ')', 'udta');
        return;
      }
      if (b.type === 'meta' && !inFragment) {
        readMetaBox(dv, bytes, b, rep, path);
        markStrip(path, b, 'QuickTime Keys', 'Metadata box `' + path + '`', 'meta');
        return;
      }
      if (b.type === 'uuid') {
        if (UUID_KEEP[b.uuid] || inFragment) { seg(path, b, 'kept', UUID_KEEP[b.uuid] || 'fragment uuid'); return; }
        if (b.uuid === UUID_C2PA) {
          parseC2pa(bytes.subarray(b.payload, b.end), rep);
          markStrip(path, b, 'C2PA', 'C2PA Content Credentials manifest (uuid)', 'c2pa');
        } else if (b.uuid === UUID_XMP) {
          parseXmp(utf8.decode(bytes.subarray(b.payload, Math.min(b.end, b.payload + 2 * 1024 * 1024))), rep);
          markStrip(path, b, 'EXIF/XMP', 'XMP packet (uuid)', 'xmp');
        } else {
          markStrip(path, b, 'Other', 'Vendor uuid box ' + b.uuid.slice(0, 8) + '…', 'uuid');
        }
        return;
      }
      if (b.type === 'XMP_') {
        parseXmp(utf8.decode(bytes.subarray(b.payload, Math.min(b.end, b.payload + 2 * 1024 * 1024))), rep);
        markStrip(path, b, 'EXIF/XMP', 'XMP_ atom', 'xmp');
        return;
      }
      if ((b.type === 'free' || b.type === 'skip' || b.type === 'junk') && b.size > 8) {
        if (!checkFree(path, b) && depth === 0) seg(path, b, 'kept', 'padding');
        return;
      }
      if (BMFF_TIMED[b.type] && b.payload + 20 <= b.end) {
        var v = bytes[b.payload];
        var c, m, at = b.payload + 4, width = v === 1 ? 8 : 4;
        if (v === 1) { c = dv.getUint32(at) * 4294967296 + dv.getUint32(at + 4); m = dv.getUint32(at + 8) * 4294967296 + dv.getUint32(at + 12); }
        else { c = dv.getUint32(at); m = dv.getUint32(at + 4); }
        if (b.type === 'mvhd') {
          var tsAt = at + 2 * width, scale = dv.getUint32(tsAt);
          var dur = v === 1 ? dv.getUint32(tsAt + 4) * 4294967296 + dv.getUint32(tsAt + 8) : dv.getUint32(tsAt + 4);
          if (scale) res.info.duration = dur / scale;
        }
        if (b.type === 'tkhd' && b.end - b.payload >= (v === 1 ? 92 : 80)) {
          var wAt = b.end - 8;
          var w = dv.getUint32(wAt) / 65536, h = dv.getUint32(wAt + 4) / 65536;
          if (w > res.info.width) { res.info.width = Math.round(w); res.info.height = Math.round(h); }
        }
        if (c || m) {
          res.timestamps.push({ box: b, at: at, width: width });
          var label = BMFF_TIMED[b.type] + ' header (' + b.type + ')';
          var cs = macTime(c), ms = macTime(m);
          if (cs) rep.dates.push({ label: label + ' created', value: cs });
          if (ms && ms !== cs) rep.dates.push({ label: label + ' modified', value: ms });
          var r = rm('Timestamps', label + ' creation/modification time', 'time', at, at + 2 * width);
          r.path = path;
          res.removed.push(r);
        }
      }
      if (track && b.type === 'stsd' && b.payload + 16 <= b.end) {
        track.format = fourcc(bytes, b.payload + 12);
        // VisualSampleEntry.compressorname (32 bytes, Pascal string): often an encoder fingerprint
        var cn = b.payload + 8 + 8 + 42;
        if (track.handler === 'vide' && cn + 32 <= b.end && bytes[cn] > 0 && bytes[cn] < 32) {
          var cname = cleanText(latin1.decode(bytes.subarray(cn + 1, cn + 1 + bytes[cn])));
          if (cname) {
            addUnique(rep.software, cname);
            res.compressor.push({ at: cn });
            var rc = rm('Encoder Tag', 'Encoder name in video sample description: "' + cname + '"', 'compressor', cn, cn + 32);
            rc.path = path;
            res.removed.push(rc);
          }
        }
      }
      if (track && b.type === 'hdlr' && b.payload + 12 <= b.end && /\/mdia\/hdlr$/.test(path)) track.handler = fourcc(bytes, b.payload + 8);
      if (b.type === 'trak') {
        res.info.tracks++;
        track = { path: path, handler: null, format: null };
        var tkids;
        try { tkids = listBoxes(dv, bytes, b.payload, b.end); } catch (err) { track = null; return; }
        visit(tkids, path, depth + 1);
        if (TELEMETRY_FORMATS[track.format] || track.handler === 'meta') {
          var note = TELEMETRY_FORMATS[track.format] || 'Timed metadata track (' + (track.format || 'meta') + ')';
          res.telemetry.push({ path: path, format: track.format || 'meta', note: note });
          rep.text.push({ key: 'Timed metadata track', value: note });
        }
        track = null;
        return;
      }
      if (BMFF_CONTAINERS[b.type]) {
        var children;
        try { children = listBoxes(dv, bytes, b.payload, b.end); } catch (err) { if (depth === 0) throw err; return; }
        if (depth === 0) seg(path, b, 'kept', b.type === 'moov' ? 'movie header & sample tables' : '');
        visit(children, path, depth + 1);
        return;
      }
      if (depth === 0) seg(path, b, 'kept', b.type === 'mdat' ? 'audio/video data (untouched)' : b.type === 'ftyp' ? 'file type & brands' : '');
    });
  }

  visit(top, '', 0);
  // Timed metadata tracks are reported honestly: they live inside mdat and can't be dropped losslessly
  res.telemetry.forEach(function (t) {
    var r = rm('Telemetry Track', t.note + ' at ' + t.path, 'telemetry');
    r.path = t.path;
    res.removed.push(r);
  });
  return res;
}

/** Collect every stco / co64 box so integrity can be compared before and after. */
function chunkOffsetDigest(buffer) {
  var bytes = new Uint8Array(buffer), dv = new DataView(buffer);
  var parts = [];
  (function walk(start, end) {
    var list;
    try { list = listBoxes(dv, bytes, start, end); } catch (err) { return; }
    list.forEach(function (b) {
      if (b.type === 'stco' || b.type === 'co64') parts.push(b.type + '@' + b.start + ':' + hexOf(bytes, b.payload, Math.min(b.end - b.payload, 4096)) + ':' + b.size);
      else if (BMFF_CONTAINERS[b.type]) walk(b.payload, b.end);
    });
  })(0, bytes.length);
  return parts;
}

function boxIndex(buffer) {
  var bytes = new Uint8Array(buffer), dv = new DataView(buffer);
  return listBoxes(dv, bytes, 0, bytes.length).map(function (b) { return b.start + ':' + b.size; });
}

/** Overwrite a box in place with a zero-filled `free` box of identical length. */
function zeroToFree(out, dv, b) {
  out.fill(0, b.start, b.end);
  if (b.header === 16) {
    dv.setUint32(b.start, 1);
    dv.setUint32(b.start + 8, Math.floor(b.size / 4294967296));
    dv.setUint32(b.start + 12, b.size % 4294967296);
  } else {
    dv.setUint32(b.start, b.size);
  }
  out[b.start + 4] = 0x66; out[b.start + 5] = 0x72; out[b.start + 6] = 0x65; out[b.start + 7] = 0x65; // 'free'
}

/**
 * Losslessly scrub an MP4/MOV buffer. Returns the same shape the image pipeline uses:
 * { blob, removed, segments, info, warnings, report, telemetry, integrity }.
 */
function stripVideo(kind, buffer) {
  var scan = scanBmff(buffer);
  var out = new Uint8Array(buffer.slice(0));
  var dv = new DataView(out.buffer);

  // Nested matches (e.g. meta inside udta) are covered by their parent: only zero outermost boxes
  var targets = scan.strip.concat(scan.freeResidue).sort(function (a, b) { return a.start - b.start || b.end - a.end; });
  var lastEnd = -1;
  targets.forEach(function (b) {
    if (b.start < lastEnd) return;
    zeroToFree(out, dv, b);
    lastEnd = b.end;
  });
  scan.timestamps.forEach(function (t) { out.fill(0, t.at, t.at + 2 * t.width); });
  scan.compressor.forEach(function (c) { out.fill(0, c.at, c.at + 32); });

  var integrity = {
    sameLength: out.length === buffer.byteLength,
    topLevelIntact: boxIndex(out.buffer).join('|') === boxIndex(buffer).join('|'),
    offsetsIntact: chunkOffsetDigest(out.buffer).join('|') === chunkOffsetDigest(buffer).join('|')
  };

  var warnings = [];
  if (scan.telemetry.length) warnings.push('telemetry');
  return {
    blob: new Blob([out], { type: VIDEO_MIME[kind] }),
    removed: scan.removed,
    segments: scan.segments,
    info: scan.info,
    warnings: warnings,
    report: scan.report,
    telemetry: scan.telemetry,
    integrity: integrity
  };
}

/** Same AI keyword pass the image analyzer runs, applied to the collected video text values. */
function videoAiScan(rep) {
  var corpus = rep.software.concat(rep.text.map(function (t) { return t.key + ' ' + t.value; }),
                                   rep.device.map(function (d) { return d.value; }),
                                   rep.c2pa.generators, rep.c2pa.agents).join('\n');
  AI_PATTERNS.forEach(function (p) { if (p[0].test(corpus)) addUnique(rep.ai, p[1]); });
  if (rep.c2pa.present) addUnique(rep.ai, 'C2PA');
  if (rep.c2pa.sourceTypes.some(function (s) { return /algorithmicMedia/i.test(s); })) {
    rep.c2pa.sourceTypes.forEach(function (s) { addUnique(rep.ai, s); });
  }
}

/** Full pipeline for one video file: scan, scrub in place, re-scan the output to verify. */
async function processVideo(file) {
  var buffer = await readAsArrayBuffer(file);
  var kind = detectVideoType(buffer);
  if (!kind) throw new Error('File contents are not a valid MP4 or MOV (ISO BMFF) video.');
  var strip = stripVideo(kind, buffer);
  videoAiScan(strip.report);
  var result = {
    isVideo: true, sourceKind: kind, outKind: kind, fresh: false, converted: false,
    removed: strip.removed.filter(function (r) { return r.group !== 'Telemetry Track'; }),
    telemetry: strip.telemetry, warnings: strip.warnings, report: strip.report,
    segmentsBefore: strip.segments, info: strip.info, integrity: strip.integrity,
    blob: strip.blob, parseError: null, edits: 0
  };
  var again = scanBmff(await readAsArrayBuffer(result.blob));
  result.after = {
    remaining: again.removed,
    segments: again.segments.filter(function (s) { return s.status === 'kept'; }),
    info: again.info
  };
  return result;
}
