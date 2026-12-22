/*!
 * PureMeta — canvas pipeline: Deep Fresh Export, Social-Safe Export, micro-noise, processing, Blur & Redact brush
 * 100% client-side. No network calls.
 */
'use strict';

var NOISE_AMPLITUDE = 2;
var SOCIAL = {
  crop: 0.015,                                   // removed from each edge
  maxSide: 1440,                                 // longest output side, px
  filter: 'contrast(1.01) brightness(1.01)',     // 1% tone shift
  contrast: 1.01, brightness: 1.01,              // same shift for the pixel fallback
  jpegQuality: 0.92
};

// =====================================================================
// Deep Fresh Export / Fresh formats (canvas re-encode)
// =====================================================================
function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
      return decodeWithImg(file);
    });
  }
  return decodeWithImg(file);
}

function decodeWithImg(file) {
  return new Promise(function (resolve, reject) {
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('The browser could not decode this image.')); };
    img.src = url;
  });
}

/** Pixel micro-noise: random offset in [-NOISE_AMPLITUDE, +NOISE_AMPLITUDE] on R, G, B (alpha untouched), in ~4 MB strips. */
function addMicroNoise(ctx, w, h) {
  var span = NOISE_AMPLITUDE * 2 + 1;
  var rowsPerStrip = Math.max(1, Math.floor((4 * 1024 * 1024) / (w * 4)));
  var rnd = new Uint8Array(65536);
  var ri = rnd.length;
  for (var y = 0; y < h; y += rowsPerStrip) {
    var sh = Math.min(rowsPerStrip, h - y);
    var img = ctx.getImageData(0, y, w, sh);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue; // leave fully transparent pixels alone
      for (var c = 0; c < 3; c++) {
        if (ri >= rnd.length) { crypto.getRandomValues(rnd); ri = 0; }
        var delta = (rnd[ri++] % span) - NOISE_AMPLITUDE;
        if (delta === 0) continue;
        var v = d[i + c] + delta;
        d[i + c] = v < 0 ? 0 : (v > 255 ? 255 : v);
      }
    }
    ctx.putImageData(img, 0, y);
  }
}

function qualityLabel(outKind, quality) {
  return LABEL[outKind] + (quality ? ' ' + Math.round(quality * 100) + '%' : '');
}

/** Social-Safe tone shift for browsers without canvas ctx.filter: same math as CSS contrast(1.01) then brightness(1.01). */
function toneShiftPixels(ctx, w, h) {
  var lut = new Uint8ClampedArray(256);
  for (var v = 0; v < 256; v++) lut[v] = Math.round(((v / 255 - 0.5) * SOCIAL.contrast + 0.5) * SOCIAL.brightness * 255);
  var rowsPerStrip = Math.max(1, Math.floor((4 * 1024 * 1024) / (w * 4)));
  for (var y = 0; y < h; y += rowsPerStrip) {
    var sh = Math.min(rowsPerStrip, h - y);
    var img = ctx.getImageData(0, y, w, sh);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
    ctx.putImageData(img, 0, y);
  }
}

async function encodeCanvas(canvas, outKind, quality) {
  if (quality === undefined) quality = QUALITY[outKind];
  var blob = await new Promise(function (resolve) {
    canvas.toBlob(resolve, MIME[outKind], quality);
  });
  if (!blob) throw new Error('Image is too large for this browser\'s canvas (' + canvas.width + '×' + canvas.height + ').');
  if (blob.type !== MIME[outKind]) throw new Error('This browser cannot export ' + LABEL[outKind] + '. Choose another output format.');
  // Also strip any header the browser's encoder wrote (JFIF, pHYs, …)
  return stripLossless(outKind, await readAsArrayBuffer(blob)).blob;
}

/**
 * Redraw the image on a fresh canvas and encode it.
 * opts.noise  : ±NOISE_AMPLITUDE RGB micro-noise
 * opts.social : Social-Safe Export (1.5% edge crop, longest side ≤ 1440 px, 1% tone shift, JPEG 92%)
 */
async function freshExport(file, outKind, opts) {
  opts = opts || {};
  var source = await decodeImage(file);
  var iw = source.naturalWidth || source.width;
  var ih = source.naturalHeight || source.height;
  if (!iw || !ih) throw new Error('Image has no dimensions.');

  // Source rectangle (cropped for Social-Safe) and output size (capped for Social-Safe)
  var sx = 0, sy = 0, sw = iw, sh = ih;
  if (opts.social) {
    sx = iw * SOCIAL.crop;
    sy = ih * SOCIAL.crop;
    sw = iw * (1 - 2 * SOCIAL.crop);
    sh = ih * (1 - 2 * SOCIAL.crop);
  }
  var scale = opts.social ? Math.min(1, SOCIAL.maxSide / Math.max(sw, sh)) : 1;
  var w = Math.max(1, Math.round(sw * scale));
  var h = Math.max(1, Math.round(sh * scale));

  var canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  var ctx = canvas.getContext('2d', { alpha: outKind !== 'jpeg', willReadFrequently: !!(opts.noise || opts.social) });
  if (!ctx) throw new Error('Canvas is not available in this browser.');
  if (outKind === 'jpeg') {
    ctx.fillStyle = '#ffffff'; // JPEG has no alpha: flatten transparency onto white
    ctx.fillRect(0, 0, w, h);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  var filterApplied = false;
  if (opts.social && 'filter' in ctx) {
    ctx.filter = SOCIAL.filter;
    filterApplied = ctx.filter === SOCIAL.filter; // older Safari ignores the assignment
  }
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  if ('filter' in ctx) ctx.filter = 'none';
  if (source.close) source.close();
  if (opts.social && !filterApplied) toneShiftPixels(ctx, w, h);
  if (opts.noise) addMicroNoise(ctx, w, h);

  var quality = opts.social && outKind === 'jpeg' ? SOCIAL.jpegQuality : QUALITY[outKind];
  var blob = await encodeCanvas(canvas, outKind, quality);
  canvas.width = canvas.height = 0;
  return {
    blob: blob, width: w, height: h, quality: quality, resized: scale < 1,
    sourceWidth: iw, sourceHeight: ih, format: qualityLabel(outKind, quality)
  };
}

// =====================================================================
// Processing pipeline
// =====================================================================
async function processOne(file, settings) {
  var buffer = await readAsArrayBuffer(file);
  var kind = detectType(buffer);
  if (!kind) throw new Error('File contents are not a valid JPEG, PNG or WebP.');
  var social = settings.mode === 'fresh' && !!settings.social;
  // Social-Safe + "Keep Original" exports JPEG 92%; an explicit PNG/WebP choice is honored
  var outKind = settings.format === 'original' ? (social ? 'jpeg' : kind) : settings.format;
  var reencode = settings.mode === 'fresh' || outKind !== kind;

  var strip = null, report = null, parseError = null;
  try {
    strip = stripLossless(kind, buffer);
    report = await analyze(buffer, strip);
  } catch (err) {
    if (!reencode) throw err;
    parseError = err.message; // the browser may still decode it for re-encoding
  }

  var result = {
    sourceKind: kind, outKind: outKind, fresh: reencode, converted: outKind !== kind,
    removed: strip ? strip.removed : [], warnings: [], report: report || emptyReport(),
    segmentsBefore: strip ? strip.segments : [], parseError: parseError,
    info: strip ? strip.info : {}, noise: false, social: false, quality: QUALITY[outKind], edits: 0
  };

  if (!reencode) {
    result.blob = strip.blob;
    result.warnings = strip.warnings;
  } else {
    result.noise = !!settings.noise;
    result.social = social;
    var f = await freshExport(file, outKind, { noise: result.noise, social: social });
    result.blob = f.blob;
    result.format = f.format;
    result.quality = f.quality;
    result.width = f.width;
    result.height = f.height;
    result.sourceWidth = f.sourceWidth;
    result.sourceHeight = f.sourceHeight;
    result.resized = f.resized;
    if (result.info.animated) result.warnings.push('animation-fresh');
  }

  await verifyOutput(result);
  return result;
}

/** Run the cleaner on the output and record anything still present. */
async function verifyOutput(result) {
  var after = stripLossless(result.outKind, await readAsArrayBuffer(result.blob));
  result.after = { remaining: after.removed, segments: after.segments, info: after.info };
}

// =====================================================================
// Blur & Redact brush
// =====================================================================
var BRUSH_HISTORY = 5; // saved edits that can be undone per file
var brush = {
  entry: null, base: null, mask: null, bctx: null, mctx: null,
  w: 0, h: 0, painting: false, last: null, bbox: null, dirty: false, effect: 'blur', loadToken: 0
};
// DOM controls, assigned in initBrush()
var brushSize, blurStrength, brushStatus, brushSaveBtn, brushUndoBtn;

function setBrushStatus(text) { brushStatus.textContent = text || ''; }

function setEffect(effect) {
  brush.effect = effect;
  Array.prototype.forEach.call(document.querySelectorAll('.effect-btn'), function (b) {
    var on = b.getAttribute('data-effect') === effect;
    b.className = 'effect-btn px-2 py-1.5 text-xs font-semibold rounded-md transition ' +
      (on ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800');
  });
  $('blurStrengthWrap').classList.toggle('opacity-40', effect !== 'blur');
  blurStrength.disabled = effect !== 'blur';
}

function updateBrushButtons() {
  brushSaveBtn.disabled = !brush.dirty;
  brushUndoBtn.disabled = !(brush.entry && brush.entry.history && brush.entry.history.length);
}

async function brushOpen(entry) {
  var token = ++brush.loadToken;
  brush.entry = entry;
  brush.dirty = false;
  brush.bbox = null;
  $('brushStage').classList.add('hidden');
  $('brushLoading').classList.remove('hidden');
  $('brushLoading').textContent = 'Loading image…';
  setBrushStatus('');
  updateBrushButtons();
  try {
    var bmp = await createImageBitmap(entry.blob);
    if (token !== brush.loadToken) { if (bmp.close) bmp.close(); return; }
    brush.w = bmp.width;
    brush.h = bmp.height;
    brush.base.width = brush.mask.width = brush.w;
    brush.base.height = brush.mask.height = brush.h;
    brush.bctx = brush.base.getContext('2d', { willReadFrequently: true });
    brush.mctx = brush.mask.getContext('2d', { willReadFrequently: true });
    brush.bctx.clearRect(0, 0, brush.w, brush.h);
    brush.bctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    brush.mctx.clearRect(0, 0, brush.w, brush.h);
    $('brushLoading').classList.add('hidden');
    $('brushStage').classList.remove('hidden');
    setBrushStatus(brush.w + '×' + brush.h + ' • Saving re-encodes as ' + qualityLabel(entry.result.outKind, entry.result.quality) +
      (entry.result.quality ? '' : ' (lossless)') + '.');
  } catch (err) {
    $('brushLoading').textContent = 'This image could not be opened for editing.';
  }
}

function brushPoint(e) {
  var rect = brush.mask.getBoundingClientRect();
  var sx = brush.w / rect.width, sy = brush.h / rect.height;
  return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy, scale: sx };
}

function growBox(x, y, r) {
  var b = brush.bbox || { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  b.x0 = Math.min(b.x0, x - r); b.y0 = Math.min(b.y0, y - r);
  b.x1 = Math.max(b.x1, x + r); b.y1 = Math.max(b.y1, y + r);
  brush.bbox = b;
}

function paintTo(p) {
  var r = (Number(brushSize.value) / 2) * p.scale;
  var ctx = brush.mctx;
  ctx.strokeStyle = ctx.fillStyle = brush.effect === 'redact' ? '#0f172a' : '#e11d48';
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = r * 2;
  if (brush.last) {
    ctx.beginPath();
    ctx.moveTo(brush.last.x, brush.last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    growBox(brush.last.x, brush.last.y, r);
  }
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.fill();
  growBox(p.x, p.y, r);
  brush.last = p;
}

/** Separable box blur (3 passes ≈ Gaussian) on an RGBA buffer, edges clamped. */
function boxBlurRGBA(src, w, h, r) {
  var a = new Float32Array(src), b = new Float32Array(src.length);
  var div = 2 * r + 1;
  function pass(from, to, horizontal) {
    var outer = horizontal ? h : w, inner = horizontal ? w : h;
    var stride = horizontal ? 4 : w * 4;
    for (var o = 0; o < outer; o++) {
      var base = horizontal ? o * w * 4 : o * 4;
      for (var c = 0; c < 4; c++) {
        var first = from[base + c], last = from[base + (inner - 1) * stride + c];
        var sum = first * (r + 1);
        for (var k = 1; k <= r; k++) sum += from[base + Math.min(k, inner - 1) * stride + c];
        for (var i = 0; i < inner; i++) {
          to[base + i * stride + c] = sum / div;
          var add = i + r + 1, sub = i - r;
          sum += (add < inner ? from[base + add * stride + c] : last) - (sub >= 0 ? from[base + sub * stride + c] : first);
        }
      }
    }
  }
  for (var it = 0; it < 3; it++) { pass(a, b, true); pass(b, a, false); }
  return a;
}

function brushApply() {
  if (!brush.bbox) { toast('Paint over the area you want to blur or redact first.', 'warn'); return; }
  var radius = Number(blurStrength.value);
  var padding = brush.effect === 'blur' ? radius * 3 : 0;
  var x0 = Math.max(0, Math.floor(brush.bbox.x0 - padding)), y0 = Math.max(0, Math.floor(brush.bbox.y0 - padding));
  var x1 = Math.min(brush.w, Math.ceil(brush.bbox.x1 + padding)), y1 = Math.min(brush.h, Math.ceil(brush.bbox.y1 + padding));
  var rw = x1 - x0, rh = y1 - y0;
  if (rw <= 0 || rh <= 0) return;

  var img = brush.bctx.getImageData(x0, y0, rw, rh);
  var d = img.data;
  var m = brush.mctx.getImageData(x0, y0, rw, rh).data;
  var blurred = brush.effect === 'blur' ? boxBlurRGBA(d, rw, rh, Math.min(radius, Math.max(1, Math.floor(Math.min(rw, rh) / 2)))) : null;
  for (var i = 0; i < d.length; i += 4) {
    var alpha = m[i + 3] / 255;
    if (!alpha) continue;
    if (blurred) {
      for (var c = 0; c < 4; c++) d[i + c] = d[i + c] + (blurred[i + c] - d[i + c]) * alpha;
    } else {
      d[i] = 15; d[i + 1] = 23; d[i + 2] = 42; d[i + 3] = 255; // solid slate-900
    }
  }
  brush.bctx.putImageData(img, x0, y0);
  brush.mctx.clearRect(0, 0, brush.w, brush.h);
  brush.bbox = null;
  brush.dirty = true;
  updateBrushButtons();
  setBrushStatus((brush.effect === 'blur' ? 'Blur' : 'Redaction') + ' applied to a ' + rw + '×' + rh + ' px region. Save to update the file.');
}

async function replaceEntryBlob(entry, blob) {
  URL.revokeObjectURL(entry.url);
  entry.blob = blob;
  entry.url = URL.createObjectURL(blob);
  await verifyOutput(entry.result);
  rerenderRow(entry);
  updateSummary();
}

async function brushSave() {
  var entry = brush.entry;
  if (!entry || !brush.dirty) return;
  brushSaveBtn.disabled = true;
  $('brushSaveLabel').textContent = 'Encoding…';
  try {
    var blob = await encodeCanvas(brush.base, entry.result.outKind, entry.result.quality);
    entry.history = entry.history || [];
    entry.history.push({ blob: entry.blob, edits: entry.result.edits });
    if (entry.history.length > BRUSH_HISTORY) entry.history.shift();
    entry.result.edits = (entry.result.edits || 0) + 1;
    await replaceEntryBlob(entry, blob);
    brush.dirty = false;
    toast('Edit saved. ' + currentName(entry) + ' was re-encoded and re-scanned.', 'ok');
    setBrushStatus('Saved. Download from the file card or keep editing.');
  } catch (err) {
    toast('Could not save the edit: ' + (err && err.message ? err.message : 'unknown error'), 'error');
  } finally {
    $('brushSaveLabel').textContent = 'Save edit to file';
    updateBrushButtons();
  }
}

async function brushUndo() {
  var entry = brush.entry;
  if (!entry || !entry.history || !entry.history.length) return;
  var prev = entry.history.pop();
  entry.result.edits = prev.edits;
  await replaceEntryBlob(entry, prev.blob);
  await brushOpen(entry);
  toast('Last saved edit undone.', 'ok');
}

/** Wire the brush canvas controls. Called once by app.js after the DOM is ready. */
function initBrush() {
  brush.base = $('brushBase');
  brush.mask = $('brushMask');
  brushSize = $('brushSize');
  blurStrength = $('blurStrength');
  brushStatus = $('brushStatus');
  brushSaveBtn = $('brushSave');
  brushUndoBtn = $('brushUndo');

  // Mouse, pen and touch painting on the mask layer
  brush.mask.addEventListener('pointerdown', function (e) {
    if (!brush.mctx) return;
    e.preventDefault();
    brush.painting = true;
    brush.last = null;
    try { brush.mask.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    paintTo(brushPoint(e));
  });
  brush.mask.addEventListener('pointermove', function (e) {
    if (!brush.painting) return;
    e.preventDefault();
    paintTo(brushPoint(e));
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (evt) {
    brush.mask.addEventListener(evt, function () { brush.painting = false; brush.last = null; });
  });

  $('brushApply').addEventListener('click', brushApply);
  $('brushSave').addEventListener('click', brushSave);
  $('brushUndo').addEventListener('click', brushUndo);
  $('brushClearMask').addEventListener('click', function () {
    if (brush.mctx) brush.mctx.clearRect(0, 0, brush.w, brush.h);
    brush.bbox = null;
  });
  $('brushDiscard').addEventListener('click', function () { if (brush.entry) brushOpen(brush.entry); });
  brushSize.addEventListener('input', function () { $('brushSizeVal').textContent = brushSize.value + ' px'; });
  blurStrength.addEventListener('input', function () { $('blurStrengthVal').textContent = blurStrength.value; });
  Array.prototype.forEach.call(document.querySelectorAll('.effect-btn'), function (b) {
    b.addEventListener('click', function () { setEffect(b.getAttribute('data-effect')); });
  });
  setEffect('blur');
}
