/*!
 * PureMeta — app: UI state, Image | Video switcher, Free tools mega-menu, custom format dropdown,
 * local account, uploads, file cards, modals, downloads, ZIP and audit report.
 * 100% client-side. No network calls.
 */
'use strict';

var MAX_FILES = 30;
var MAX_SIZE = 15 * 1024 * 1024;
var MAX_VIDEO_TOTAL = 400 * 1024 * 1024; // all videos together, kept in browser RAM
var ZIP_DATE = new Date('2020-01-01T00:00:00Z');

var $ = function (id) { return document.getElementById(id); };
var dropzone = $('dropzone');
var fileInput = $('fileInput');
var fileList = $('fileList');
var actionBar = $('actionBar');
var summaryText = $('summaryText');
var summaryDot = $('summaryDot');
var savedTotalEl = $('savedTotal');
var downloadZipBtn = $('downloadZipBtn');
var zipLabel = $('zipLabel');
var auditBtn = $('auditBtn');
var auditLabel = $('auditLabel');
var clearBtn = $('clearBtn');
var formatButton = $('formatButton');
var formatMenu = $('formatMenu');
var formatValue = $('formatValue');
var modeHint = $('modeHint');
var optRandomName = $('optRandomName');
var optZipTime = $('optZipTime');
var optNoise = $('optNoise');
var noiseLabel = $('noiseLabel');
var noiseHint = $('noiseHint');
var optSocial = $('optSocial');
var socialLabel = $('socialLabel');
var socialHint = $('socialHint');
var batchTip = $('batchTip');
var toastStack = $('toastStack');
var inspectorBody = $('inspectorBody');
var inspectorTitle = $('inspectorTitle');
var inspectorSub = $('inspectorSub');
var proofBody = $('proofBody');
var modeButtons = Array.prototype.slice.call(document.querySelectorAll('.mode-btn'));

var mediaType = 'image'; // 'image' | 'video'
var mode = 'lossless';
var outFormat = 'original';
var sources = [];       // files the user added (kept so a setting change can re-process them)
var cleanedFiles = [];  // finished outputs
var runId = 0;
var pasteCounter = 0;
var bytesProcessed = 0;

// =====================================================================
// UI
// =====================================================================
var GROUP_ORDER = ['C2PA', 'EXIF/XMP', 'User Data', 'QuickTime Keys', 'Edit History', 'Comments', 'Text Metadata', 'Thumbnails',
                   'Multi-Picture', 'Animation', 'JFIF Header', 'Adobe Header', 'Trailing Data', 'Timestamps',
                   'Encoder Tag', 'Padding', 'Telemetry Track', 'Other'];

var FORMAT_LABELS = {
  original: 'Keep Original (Lossless)', png: 'Fresh PNG (Lossless)', jpeg: 'Fresh JPEG (98%)', webp: 'Fresh WebP (95%)'
};

function kindLabel(kind) { return LABEL[kind] || VIDEO_LABEL[kind] || kind; }
function isVideoFile(f) {
  return /^video\/(mp4|quicktime)$/.test(f.type) || /\.(mp4|mov|m4v)$/i.test(f.name);
}
function cleanName(name, sourceKind, outKind) {
  if (!VIDEO_EXT[outKind]) return outputName(name, sourceKind, outKind);
  var dot = name.lastIndexOf('.');
  return (dot > 0 ? name.slice(0, dot) : name) + '_clean' + (dot > 0 ? name.slice(dot) : VIDEO_EXT[outKind]);
}
function formatDuration(sec) {
  if (!sec || !isFinite(sec)) return '';
  var m = Math.floor(sec / 60), s = sec - m * 60;
  return m ? m + ' min ' + Math.round(s) + ' s' : s.toFixed(1) + ' s';
}

var WARNING_TEXT = {
  orientation: 'EXIF Orientation ≠ 1: stripping may rotate this portrait photo. Use Deep Fresh Export to keep it upright.',
  animation: 'Animated PNG: only the first frame is kept.',
  'animation-fresh': 'Animated image: only the first frame is exported.',
  telemetry: 'Telemetry track kept: GPS inside GoPro/Apple timed-metadata tracks can\'t be removed without re-muxing.'
};

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    try { window.lucide.createIcons(); } catch (err) { /* icons are decorative */ }
  }
}

// ---------------- Comparison table ----------------
var COMPARE_ROWS = [
  ['Photos uploaded to a server', 'Never: 100% in your browser', 'Yes, every file'],
  ['Works offline after loading', 'Yes', 'No'],
  ['C2PA / Content Credentials removal', 'JPEG, PNG, WebP, MP4 & MOV', 'Often EXIF only'],
  ['MP4 / MOV video metadata (GPS, camera, dates)', 'Lossless in-place scrub, frames untouched', 'Upload or re-encode'],
  ['ComfyUI & Stable Diffusion prompt scrubbing', 'Yes (tEXt, iTXt, zTXt)', 'Rarely'],
  ['Lossless mode (pixels untouched)', 'Yes', 'Usually re-compresses'],
  ['Deep Fresh re-encode mode', 'PNG, JPEG 98%, WebP 95%', 'Varies'],
  ['Forensic before/after diff', 'GPS, camera, software, AI tags, raw chunks', 'No'],
  ['Blur & Redact brush', 'Yes, on a local canvas', 'No'],
  ['Audit report with SHA-256 hashes', 'Yes (.txt)', 'No'],
  ['Randomized names & neutral ZIP timestamps', 'Yes', 'No'],
  ['Batch size', '30 files: images 15 MB, videos 100 MB', 'Often 1 file or paid tiers']
];

function renderCompare() {
  var body = $('compareBody');
  if (!body) return;
  body.innerHTML = COMPARE_ROWS.map(function (r) {
    return '<tr>' +
      '<th scope="row" class="px-3 sm:px-5 py-3 text-left font-medium text-slate-700">' + escapeHtml(r[0]) + '</th>' +
      '<td data-col="pm" data-label="PureMeta (Local)" data-short="PureMeta" class="px-3 sm:px-5 py-3 bg-violet-50/50"><span class="inline-flex items-center gap-1.5 text-slate-800 font-medium"><i data-lucide="circle-check" class="w-4 h-4 text-emerald-600"></i>' + escapeHtml(r[1]) + '</span></td>' +
      '<td data-col="other" data-label="Typical Cloud Tools" data-short="Others" class="px-3 sm:px-5 py-3"><span class="inline-flex items-center gap-1.5 text-slate-500"><i data-lucide="circle-x" class="w-4 h-4 text-rose-400"></i>' + escapeHtml(r[2]) + '</span></td>' +
      '</tr>';
  }).join('');
}

// ---------------- Toasts ----------------
function toast(message, tone) {
  var tones = {
    warn: 'border-amber-200 bg-amber-50 text-amber-900',
    error: 'border-rose-200 bg-rose-50 text-rose-900',
    ok: 'border-emerald-200 bg-emerald-50 text-emerald-900'
  };
  var icons = { warn: 'triangle-alert', error: 'circle-x', ok: 'circle-check' };
  tone = tone || 'warn';
  var el = document.createElement('div');
  el.className = 'toast-in pointer-events-auto w-full sm:w-96 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm shadow-lg ' + tones[tone];
  el.setAttribute('role', tone === 'error' ? 'alert' : 'status');
  el.innerHTML = '<i data-lucide="' + icons[tone] + '" class="w-4 h-4 mt-0.5"></i>' +
                 '<div class="flex-1 leading-snug">' + escapeHtml(message) + '</div>' +
                 '<button type="button" aria-label="Dismiss" class="opacity-50 hover:opacity-100"><i data-lucide="x" class="w-4 h-4"></i></button>';
  var remove = function () { if (el.parentNode) el.parentNode.removeChild(el); };
  el.querySelector('button').addEventListener('click', remove);
  toastStack.appendChild(el);
  while (toastStack.children.length > 5) toastStack.removeChild(toastStack.firstChild);
  refreshIcons();
  setTimeout(remove, 7000);
}

// ---------------- Pills / summaries ----------------
function summarizeRemoved(removed) {
  var groups = {};
  removed.forEach(function (r) { (groups[r.group] = groups[r.group] || []).push(r.detail); });
  var labels = [];
  GROUP_ORDER.forEach(function (g) {
    if (!groups[g]) return;
    labels.push(g === 'Other' ? 'Other (' + uniq(groups[g]).join(', ') + ')' : g);
  });
  return { labels: labels, tooltip: removed.map(function (r) { return r.detail; }).join(' • ') };
}

var PILL = {
  red: 'bg-rose-50 border-rose-200 text-rose-700',
  green: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  gray: 'bg-slate-100 border-slate-200 text-slate-600',
  sky: 'bg-sky-50 border-sky-200 text-sky-700',
  amber: 'bg-amber-50 border-amber-200 text-amber-800',
  violet: 'bg-violet-50 border-violet-200 text-violet-700'
};

function pill(cls, text, title, icon) {
  return '<span class="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ' + cls + '"' +
         (title ? ' title="' + escapeHtml(title) + '"' : '') + '>' +
         (icon ? '<i data-lucide="' + icon + '" class="w-3 h-3"></i>' : '') + escapeHtml(text) + '</span>';
}

function riskSummary(rep) {
  var risks = [];
  if (rep.gps) risks.push('GPS location' + (rep.gps.coords ? ' (' + rep.gps.coords + ')' : ''));
  var cam = uniq(rep.device.filter(function (d) { return d.label === 'Camera make' || d.label === 'Camera model'; })
                          .map(function (d) { return d.value; }));
  if (cam.length) risks.push('Camera: ' + cam.join(' '));
  if (rep.device.some(function (d) { return /serial/i.test(d.label); })) risks.push('Serial number');
  var ai = rep.c2pa.generators.concat(rep.c2pa.agents, rep.ai.filter(function (a) { return a !== 'C2PA' && a !== 'JUMBF'; }));
  if (rep.c2pa.present || ai.length) risks.push('AI/C2PA: ' + (uniq(ai).slice(0, 3).join(', ') || 'manifest'));
  if (rep.software.length) risks.push('Software: ' + truncate(rep.software[0], 32));
  if (rep.history.length) risks.push('Edit history');
  if (rep.text.length) risks.push(rep.text.length + ' text/prompt field(s)');
  if (rep.dates.length) risks.push('Timestamps');
  return risks;
}

function buildVideoRow(entry) {
  var r = entry.result, rep = r.report;
  var remaining = r.after.remaining.length;
  var row = document.createElement('div');
  row.className = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 hover:border-slate-300 hover:shadow-sm transition';
  var risks = riskSummary(rep);
  var riskHtml = risks.length
    ? '<div class="text-xs text-amber-800 mt-1 flex items-start gap-1.5"><i data-lucide="triangle-alert" class="w-3.5 h-3.5 mt-px text-amber-500"></i><span><span class="font-semibold">Exposed before:</span> ' + escapeHtml(risks.join(' • ')) + '</span></div>'
    : '<div class="text-xs text-slate-400 mt-1">No privacy risks detected in the original.</div>';
  var s = summarizeRemoved(r.removed);
  var ok = r.integrity.sameLength && r.integrity.offsetsIntact && r.integrity.topLevelIntact;
  var dur = formatDuration(r.info.duration);
  var dims = (r.info.width ? r.info.width + '×' + r.info.height : '') + (dur ? (r.info.width ? ' • ' : '') + dur : '');
  var pills = remaining === 0
    ? pill(PILL.green, '0 Metadata Remaining', null, 'shield-check')
    : pill(PILL.amber, remaining + ' Metadata Remaining', null, 'triangle-alert');
  pills += pill(PILL.gray, 'Lossless • frames untouched', null, 'lock');
  pills += ok ? pill(PILL.sky, 'Same size • chunk offsets intact', 'stco/co64 offsets and mdat are byte-for-byte identical', 'check-check')
              : pill(PILL.amber, 'Integrity check failed: do not use this file', null, 'triangle-alert');
  if (dims) pills += pill(PILL.gray, kindLabel(r.sourceKind) + ' • ' + dims);
  if (s.labels.length) pills += pill(PILL.red, 'Stripped: ' + s.labels.join(', '), s.tooltip);
  else pills += pill(PILL.green, 'Already Clean');
  uniq(r.warnings || []).forEach(function (w) { pills += pill(PILL.amber, WARNING_TEXT[w] || w, null, 'satellite'); });

  row.innerHTML =
    '<div class="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">' +
      '<div class="relative w-14 h-14 rounded-lg bg-slate-900 border border-slate-200 flex-shrink-0 overflow-hidden flex items-center justify-center text-white/70">' +
        '<i data-lucide="clapperboard" class="w-5 h-5"></i>' +
        '<video class="absolute inset-0 w-full h-full object-cover" muted playsinline preload="metadata"></video>' +
        '<span class="absolute bottom-0.5 right-0.5 text-[9px] font-bold bg-black/70 text-white px-1 rounded">' + escapeHtml(kindLabel(r.sourceKind)) + '</span>' +
      '</div>' +
      '<div class="min-w-0 flex-1">' +
        '<div class="fname text-sm font-semibold text-slate-900 truncate"></div>' +
        '<div class="text-xs text-slate-500 mt-0.5">' +
          '<span class="font-mono">' + formatBytes(entry.originalSize) + ' <span class="text-slate-300">→</span> <span class="text-slate-800">' + formatBytes(entry.blob.size) + '</span></span>' +
          ' <span class="text-slate-300">•</span> from <span title="' + escapeHtml(entry.sourceName) + '">' + escapeHtml(truncate(entry.sourceName, 40)) + '</span>' +
        '</div>' +
        riskHtml +
        '<div class="flex flex-wrap gap-1 mt-2">' + pills + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="file-actions grid grid-cols-[1fr_1.3fr] gap-2 sm:flex sm:flex-shrink-0 sm:self-center">' +
      '<button type="button" class="inspect-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-full transition"><i data-lucide="scan-search" class="w-3.5 h-3.5"></i> Inspect</button>' +
      '<button type="button" class="dl-btn pill-cta pill-cta-sm justify-center sm:justify-start">Download<span class="pill-cta-icon"><i data-lucide="arrow-down" class="w-3 h-3"></i></span></button>' +
    '</div>';
  var vid = row.querySelector('video');
  vid.addEventListener('error', function () { if (vid.parentNode) vid.parentNode.removeChild(vid); });
  vid.src = entry.url + '#t=0.1';
  row.querySelector('.dl-btn').addEventListener('click', function () { triggerDownload(entry.blob, currentName(entry)); });
  row.querySelector('.inspect-btn').addEventListener('click', function (e) { openInspector(entry, e.currentTarget, 'diff'); });
  return row;
}

function buildRow(entry) {
  if (entry.result.isVideo) return buildVideoRow(entry);
  var result = entry.result;
  var rep = result.report;
  var remaining = result.after.remaining.length;
  var row = document.createElement('div');
  row.className = 'min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center gap-3 hover:border-slate-300 hover:shadow-sm transition';

  var diff = entry.originalSize - entry.blob.size;
  var diffHtml = diff > 0
    ? ' <span class="text-emerald-600">(−' + formatBytes(diff) + ')</span>'
    : diff < 0 ? ' <span class="text-slate-400">(+' + formatBytes(-diff) + ')</span>' : '';

  var risks = riskSummary(rep);
  var riskHtml = risks.length
    ? '<div class="text-xs text-amber-800 mt-1 flex items-start gap-1.5"><i data-lucide="triangle-alert" class="w-3.5 h-3.5 mt-px text-amber-500"></i><span><span class="font-semibold">Exposed before:</span> ' + escapeHtml(risks.join(' • ')) + '</span></div>'
    : '<div class="text-xs text-slate-400 mt-1">No privacy risks detected in the original.</div>';

  var s = summarizeRemoved(result.removed);
  var pills = remaining === 0
    ? pill(PILL.green, '0 Metadata Remaining', null, 'shield-check')
    : pill(PILL.amber, remaining + ' Metadata Remaining', null, 'triangle-alert');
  if (result.fresh) {
    pills += pill(PILL.sky, result.converted ? 'Fresh ' + LABEL[result.outKind] : 'Deep Fresh Export', null, 'wand-sparkles');
    pills += pill(PILL.gray, result.format + ' • ' + result.width + '×' + result.height);
    if (result.social) pills += pill(PILL.violet, 'Social-Safe • 1.5% crop' + (result.resized ? ' • ' + SOCIAL.maxSide + ' px' : ''), 'Cropped from ' + result.sourceWidth + '×' + result.sourceHeight + ', 1% tone shift', 'crop');
    if (result.noise) pills += pill(PILL.violet, 'Micro-noise ±' + NOISE_AMPLITUDE, null, 'fingerprint');
  } else if (!result.edits) {
    pills += pill(PILL.gray, 'Lossless • pixels untouched', null, 'lock');
  }
  if (result.edits) pills += pill(PILL.violet, 'Brush edit applied (' + result.edits + ')', 'Edited regions were re-encoded', 'brush');
  if (s.labels.length) pills += pill(PILL.red, 'Stripped: ' + s.labels.join(', '), s.tooltip);
  else if (!result.fresh) pills += pill(PILL.green, 'Already Clean');
  if (!result.edits) uniq(result.warnings || []).forEach(function (w) { pills += pill(PILL.amber, WARNING_TEXT[w] || w, null, 'rotate-cw'); });
  if (result.parseError) pills += pill(PILL.amber, 'Original structure unreadable: ' + result.parseError);

  row.innerHTML =
    '<div class="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">' +
      '<img src="' + entry.url + '" alt="" class="w-14 h-14 rounded-lg object-cover bg-slate-100 border border-slate-200 flex-shrink-0" />' +
      '<div class="min-w-0 flex-1">' +
        '<div class="fname text-sm font-semibold text-slate-900 truncate"></div>' +
        '<div class="text-xs text-slate-500 mt-0.5">' +
          '<span class="font-mono">' + formatBytes(entry.originalSize) + ' <span class="text-slate-300">→</span> ' +
          '<span class="text-slate-800">' + formatBytes(entry.blob.size) + '</span></span>' + diffHtml +
          ' <span class="text-slate-300">•</span> from <span title="' + escapeHtml(entry.sourceName) + '">' + escapeHtml(truncate(entry.sourceName, 40)) + '</span>' +
        '</div>' +
        riskHtml +
        '<div class="flex flex-wrap gap-1 mt-2">' + pills + '</div>' +
      '</div>' +
    '</div>' +
    '<div class="file-actions grid grid-cols-[1fr_1fr_1.3fr] gap-2 sm:flex sm:flex-shrink-0 sm:self-center">' +
      '<button type="button" class="inspect-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-full transition"><i data-lucide="scan-search" class="w-3.5 h-3.5"></i> Inspect</button>' +
      '<button type="button" class="brush-btn inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 rounded-full transition" title="Blur or redact areas"><i data-lucide="brush" class="w-3.5 h-3.5"></i> Brush</button>' +
      '<button type="button" class="dl-btn pill-cta pill-cta-sm justify-center sm:justify-start">Download<span class="pill-cta-icon"><i data-lucide="arrow-down" class="w-3 h-3"></i></span></button>' +
    '</div>';
  row.querySelector('.dl-btn').addEventListener('click', function () { triggerDownload(entry.blob, currentName(entry)); });
  row.querySelector('.inspect-btn').addEventListener('click', function (e) { openInspector(entry, e.currentTarget, 'diff'); });
  row.querySelector('.brush-btn').addEventListener('click', function (e) { openInspector(entry, e.currentTarget, 'brush'); });
  return row;
}

function addResultRow(entry) {
  entry.row = buildRow(entry);
  updateRowName(entry);
  fileList.appendChild(entry.row);
  refreshIcons();
}

function rerenderRow(entry) {
  var old = entry.row;
  entry.row = buildRow(entry);
  updateRowName(entry);
  if (old && old.parentNode) old.parentNode.replaceChild(entry.row, old);
  refreshIcons();
}

function addErrorRow(name, message) {
  var row = document.createElement('div');
  row.className = 'rounded-xl border border-rose-200 bg-rose-50/50 p-3 flex items-center gap-3.5';
  row.innerHTML =
    '<div class="w-14 h-14 rounded-lg bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-600 flex-shrink-0"><i data-lucide="circle-x" class="w-5 h-5"></i></div>' +
    '<div class="min-w-0 flex-1">' +
      '<div class="text-sm font-semibold text-slate-900 truncate">' + escapeHtml(name) + '</div>' +
      '<div class="text-xs text-rose-700 mt-0.5">' + escapeHtml(message) + '</div>' +
    '</div>';
  fileList.appendChild(row);
  refreshIcons();
}

function addPendingRow(name) {
  var row = document.createElement('div');
  row.className = 'rounded-xl border border-slate-200 bg-slate-50 p-3 flex items-center gap-3.5 animate-pulse';
  row.innerHTML =
    '<div class="w-14 h-14 rounded-lg bg-slate-200 flex-shrink-0"></div>' +
    '<div class="min-w-0 flex-1"><div class="text-sm text-slate-600 truncate">' + escapeHtml(name) + '</div>' +
    '<div class="text-xs text-slate-400 mt-0.5">Scanning &amp; cleaning locally…</div></div>';
  fileList.appendChild(row);
  return row;
}

// ---------------- Filenames ----------------
function currentName(entry) {
  return optRandomName.checked ? entry.randomName : entry.name;
}

function updateRowName(entry) {
  if (!entry.row) return;
  var el = entry.row.querySelector('.fname');
  el.textContent = currentName(entry);
  el.title = currentName(entry);
}

function newRandomName(outKind) {
  var used = {};
  cleanedFiles.forEach(function (f) { used[f.randomName] = true; });
  var name;
  do { name = 'pure_' + randomHex(3) + (EXT[outKind] || VIDEO_EXT[outKind]); } while (used[name]);
  return name;
}

// ---------------- Forensic diff ----------------
function kvRows(items) {
  return '<dl class="space-y-1.5">' + items.map(function (it) {
    return '<div class="grid grid-cols-[8.5rem_1fr] gap-2 text-xs">' +
           '<dt class="text-slate-500">' + escapeHtml(it.label) + '</dt>' +
           '<dd class="text-slate-900 font-medium break-words">' + escapeHtml(truncate(it.value, 300)) + '</dd></div>';
  }).join('') + '</dl>';
}

function section(title, icon, inner, tone) {
  var tones = {
    rose: 'border-rose-100 bg-white', emerald: 'border-emerald-100 bg-white', violet: 'border-violet-200 bg-violet-50/60'
  };
  return '<div class="rounded-xl border p-3 ' + (tones[tone] || 'border-slate-200 bg-white') + '">' +
         '<h4 class="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1.5">' +
         (icon ? '<i data-lucide="' + icon + '" class="w-3.5 h-3.5"></i>' : '') + escapeHtml(title) + '</h4>' +
         inner + '</div>';
}

function segmentTable(segments, filter) {
  var list = filter ? segments.filter(filter) : segments;
  if (!list.length) return '<p class="text-xs text-slate-400">None</p>';
  var max = 40;
  var rows = list.slice(0, max).map(function (s) {
    var removed = s.status === 'removed';
    return '<tr class="border-t border-slate-100">' +
      '<td class="py-1 pr-2 font-mono font-semibold ' + (removed ? 'text-rose-600 line-through decoration-rose-300' : 'text-emerald-700') + '">' + escapeHtml(s.name) + '</td>' +
      '<td class="py-1 pr-2 text-slate-500 whitespace-nowrap font-mono">' + formatBytes(s.size) + '</td>' +
      '<td class="py-1 text-slate-500">' + escapeHtml(s.note || '') + '</td></tr>';
  }).join('');
  var more = list.length > max
    ? '<tr><td colspan="3" class="pt-1 text-slate-400">+ ' + (list.length - max) + ' more</td></tr>' : '';
  return '<div class="overflow-x-auto"><table class="w-full text-[11px]"><tbody>' + rows + more + '</tbody></table></div>';
}

function renderBefore(entry) {
  var r = entry.result, rep = r.report;
  var metaCount = r.removed.length;
  var html = '<div class="rounded-2xl border bg-rose-50/60 border-rose-200 p-4 space-y-3">' +
    '<div class="flex items-center justify-between gap-2">' +
      '<h3 class="text-sm font-bold text-rose-700 flex items-center gap-2"><i data-lucide="eye" class="w-4 h-4"></i> Before <span class="text-rose-500 font-medium">(Exposed Data)</span></h3>' +
      pill(PILL.red, metaCount + ' metadata block' + (metaCount === 1 ? '' : 's')) +
    '</div>' +
    '<div class="text-xs text-slate-500 font-mono break-all">' + escapeHtml(entry.sourceName) + ' • ' + kindLabel(r.sourceKind) +
      (r.info.width ? ' • ' + r.info.width + '×' + r.info.height : '') +
      (r.isVideo && formatDuration(r.info.duration) ? ' • ' + formatDuration(r.info.duration) : '') +
      (r.isVideo && r.info.brands && r.info.brands.length ? ' • brands ' + escapeHtml(r.info.brands.join(', ')) : '') +
      ' • ' + formatBytes(entry.originalSize) + '</div>';

  if (r.parseError) html += section('Structure', 'triangle-alert', '<p class="text-xs text-amber-800">Could not parse the original file: ' + escapeHtml(r.parseError) + '</p>', 'rose');
  if (!metaCount && !r.parseError) html += section('Result', 'circle-check', '<p class="text-xs text-emerald-700">No metadata found. This file was already clean.</p>', 'emerald');

  if (rep.gps) {
    var g = [{ label: 'Coordinates', value: rep.gps.coords || 'Present (unreadable)' }];
    if (rep.gps.altitude) g.push({ label: 'Altitude', value: rep.gps.altitude });
    g.push({ label: 'Source', value: rep.gps.source });
    html += section('Exposed GPS location', 'map-pin', kvRows(g), 'rose');
  }
  if (rep.c2pa.present || rep.ai.length || rep.c2pa.sourceTypes.length) {
    var ai = [];
    if (rep.ai.length) ai.push({ label: 'Detected strings', value: rep.ai.join(', ') });
    if (rep.c2pa.generators.length) ai.push({ label: 'Claim generator', value: rep.c2pa.generators.join(', ') });
    if (rep.c2pa.agents.length) ai.push({ label: 'Software agent', value: rep.c2pa.agents.join(', ') });
    if (rep.c2pa.sourceTypes.length) ai.push({ label: 'Digital source type', value: rep.c2pa.sourceTypes.join(', ') });
    if (rep.c2pa.actions.length) ai.push({ label: 'C2PA actions', value: rep.c2pa.actions.join(', ') });
    if (!ai.length) ai.push({ label: 'C2PA', value: 'Manifest present (no readable fields)' });
    html += section('AI labels & Content Credentials (C2PA)', 'sparkles', kvRows(ai), 'violet');
  }
  if (rep.device.length) html += section('Camera, Device & Author', 'camera', kvRows(rep.device), 'rose');
  if (rep.software.length || rep.history.length) {
    var sw = rep.software.map(function (v) { return { label: 'Software', value: v }; })
               .concat(rep.history.map(function (v) { return { label: 'History', value: v }; }));
    html += section('Software & Edit History', 'history', kvRows(sw), 'rose');
  }
  if (rep.dates.length) html += section('Timestamps', 'clock', kvRows(rep.dates.slice(0, 12)), 'rose');
  if (rep.text.length) {
    html += section('Text, Prompts & Comments', 'message-square-text', rep.text.slice(0, 20).map(function (t) {
      return '<div class="mb-2 last:mb-0"><div class="text-[11px] text-slate-500 font-mono">' + escapeHtml(t.key) + '</div>' +
             '<div class="text-xs text-slate-800 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">' + escapeHtml(truncate(t.value, 1500)) + '</div></div>';
    }).join(''), 'rose');
  }
  if (r.isVideo && r.telemetry.length) {
    html += section('Timed metadata tracks', 'satellite', kvRows(r.telemetry.map(function (t) { return { label: t.path, value: t.note }; })), 'rose');
  }
  if (r.segmentsBefore.length) html += section(r.isVideo ? 'Original box structure' : 'Original structure', 'layers', segmentTable(r.segmentsBefore), 'rose');
  return html + '</div>';
}

function renderVideoAfter(entry) {
  var r = entry.result, a = r.after;
  var remaining = a.remaining.length;
  var groups = {};
  a.remaining.forEach(function (x) { groups[x.group] = true; });
  var meta = groups['User Data'] || groups['QuickTime Keys'];
  var checks = [
    ['GPS & location atoms (©xyz, loci, keys)', meta],
    ['Camera, device & title tags (udta / meta)', meta],
    ['XMP packets (XMP_, uuid)', groups['EXIF/XMP']],
    ['C2PA / AI provenance manifest (uuid)', groups['C2PA']],
    ['Creation dates (mvhd / tkhd / mdhd)', groups['Timestamps']],
    ['Encoder name & vendor boxes', groups['Encoder Tag'] || groups['Other'] || groups['Padding']]
  ];
  var head = remaining === 0
    ? '<div class="rounded-xl border border-emerald-200 bg-white p-4 flex items-center gap-3">' +
        '<div class="w-11 h-11 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0"><i data-lucide="shield-check" class="w-5 h-5"></i></div>' +
        '<div><div class="text-xl font-extrabold text-emerald-700 leading-tight">0 Metadata Remaining</div>' +
        '<div class="text-xs text-emerald-700/70">Verified by re-scanning the cleaned output file.</div></div></div>'
    : '<div class="rounded-xl border border-amber-200 bg-amber-50 p-4">' +
        '<div class="text-lg font-bold text-amber-800">' + remaining + ' metadata item(s) remaining</div>' +
        '<div class="text-xs text-amber-700">' + escapeHtml(summarizeRemoved(a.remaining).tooltip) + '</div></div>';
  var out = currentName(entry) + ' • ' + kindLabel(r.outKind) + (r.info.width ? ' • ' + r.info.width + '×' + r.info.height : '') + ' • ' + formatBytes(entry.blob.size);
  var html = '<div class="rounded-2xl border bg-emerald-50/60 border-emerald-200 p-4 space-y-3">' +
    '<div class="flex items-center justify-between gap-2">' +
      '<h3 class="text-sm font-bold text-emerald-700 flex items-center gap-2"><i data-lucide="shield-check" class="w-4 h-4"></i> After <span class="text-emerald-600 font-medium">(Clean Output)</span></h3>' +
      pill(remaining ? PILL.amber : PILL.green, remaining + ' Metadata Remaining') +
    '</div>' +
    '<div class="text-xs text-slate-500 font-mono break-all">' + escapeHtml(out) + '</div>' + head;
  var list = checks.map(function (c) {
    return '<li class="flex items-center gap-2">' + (c[1]
      ? '<span class="text-amber-600 font-bold">!</span><span class="text-amber-800">' + escapeHtml(c[0]) + ': still present</span>'
      : '<span class="text-emerald-600 font-bold">✓</span><span class="text-slate-700">' + escapeHtml(c[0]) + ': none</span>') + '</li>';
  });
  if (r.telemetry.length) list.push('<li class="flex items-start gap-2"><span class="text-amber-600 font-bold">!</span><span class="text-amber-800">Timed telemetry track(s): kept. They sit inside the media data and can\'t be removed without re-muxing.</span></li>');
  html += section('Privacy checklist', 'list-checks', '<ul class="space-y-1.5 text-xs">' + list.join('') + '</ul>', 'emerald');
  var it = r.integrity;
  var tick = function (okv, label) {
    return '<li class="flex items-center gap-2">' + (okv ? '<span class="text-emerald-600 font-bold">✓</span>' : '<span class="text-rose-600 font-bold">✗</span>') +
           '<span class="' + (okv ? 'text-slate-700' : 'text-rose-700') + '">' + escapeHtml(label) + '</span></li>';
  };
  html += section('Playback integrity', 'film', '<ul class="space-y-1.5 text-xs">' +
    tick(it.sameLength, 'Identical file size (' + entry.blob.size + ' bytes)') +
    tick(it.topLevelIntact, 'Top-level box layout unchanged') +
    tick(it.offsetsIntact, 'stco / co64 chunk offsets unchanged') +
    tick(it.sameLength && it.offsetsIntact, 'mdat audio/video data untouched (no re-encode)') + '</ul>', 'emerald');
  html += section('Zeroed boxes', 'scissors', segmentTable(r.segmentsBefore, function (x) { return x.status === 'removed'; }), 'emerald');
  html += section('Preserved structure', 'layers', segmentTable(a.segments), 'emerald');
  html += section('Method', 'info', '<p class="text-xs text-slate-700">Each metadata box was overwritten in place with a zero-filled <code>free</code> box of exactly the same length, and the creation/modification times in the movie, track and media headers were set to zero. Nothing outside those bytes changed, so the file size, every chunk offset and all audio/video frames are identical.</p>', 'emerald');
  return html + '</div>';
}

function renderAfter(entry) {
  var r = entry.result, a = r.after;
  var remaining = a.remaining.length;
  var groups = {};
  a.remaining.forEach(function (x) { groups[x.group] = true; });
  var checks = [
    ['EXIF (camera, settings, dates)', groups['EXIF/XMP']],
    ['GPS location', groups['EXIF/XMP']],
    ['XMP & edit history', groups['EXIF/XMP'] || groups['Edit History']],
    ['C2PA / AI provenance manifest', groups['C2PA']],
    ['Text chunks, prompts & comments', groups['Text Metadata'] || groups['Comments']],
    ['Thumbnails & trailing data', groups['Thumbnails'] || groups['Trailing Data'] || groups['Multi-Picture']]
  ];

  var head = remaining === 0
    ? '<div class="rounded-xl border border-emerald-200 bg-white p-4 flex items-center gap-3">' +
        '<div class="w-11 h-11 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center flex-shrink-0"><i data-lucide="shield-check" class="w-5 h-5"></i></div>' +
        '<div><div class="text-xl font-extrabold text-emerald-700 leading-tight">0 Metadata Remaining</div>' +
        '<div class="text-xs text-emerald-700/70">Verified by re-scanning the cleaned output file.</div></div></div>'
    : '<div class="rounded-xl border border-amber-200 bg-amber-50 p-4">' +
        '<div class="text-lg font-bold text-amber-800">' + remaining + ' metadata block(s) remaining</div>' +
        '<div class="text-xs text-amber-700">' + escapeHtml(summarizeRemoved(a.remaining).tooltip) + '</div></div>';

  var out = currentName(entry) + ' • ' + LABEL[r.outKind] + (r.format ? ' (' + r.format + ')' : '') +
            (a.info.width ? ' • ' + a.info.width + '×' + a.info.height : (r.width ? ' • ' + r.width + '×' + r.height : '')) +
            ' • ' + formatBytes(entry.blob.size);

  var html = '<div class="rounded-2xl border bg-emerald-50/60 border-emerald-200 p-4 space-y-3">' +
    '<div class="flex items-center justify-between gap-2">' +
      '<h3 class="text-sm font-bold text-emerald-700 flex items-center gap-2"><i data-lucide="shield-check" class="w-4 h-4"></i> After <span class="text-emerald-600 font-medium">(Clean Output)</span></h3>' +
      pill(remaining ? PILL.amber : PILL.green, remaining + ' Metadata Remaining') +
    '</div>' +
    '<div class="text-xs text-slate-500 font-mono break-all">' + escapeHtml(out) + '</div>' + head;

  html += section('Privacy checklist', 'list-checks', '<ul class="space-y-1.5 text-xs">' + checks.map(function (c) {
    return '<li class="flex items-center gap-2">' + (c[1]
      ? '<span class="text-amber-600 font-bold">!</span><span class="text-amber-800">' + escapeHtml(c[0]) + ': still present</span>'
      : '<span class="text-emerald-600 font-bold">✓</span><span class="text-slate-700">' + escapeHtml(c[0]) + ': none</span>') + '</li>';
  }).join('') + '</ul>', 'emerald');

  html += section('Removed chunks', 'scissors', segmentTable(r.segmentsBefore, function (s) { return s.status === 'removed'; }), 'emerald');
  html += section('Preserved chunks (image & color data only)', 'layers', segmentTable(a.segments), 'emerald');
  var method = r.fresh
    ? 'Decoded and redrawn on a canvas, then encoded as a brand-new ' + escapeHtml(LABEL[r.outKind]) + ' file. No original headers were carried over.' +
      (r.social ? ' Social-Safe Export: 1.5% cropped from each edge (' + r.sourceWidth + '×' + r.sourceHeight + ' → ' + r.width + '×' + r.height +
        ', longest side ≤ ' + SOCIAL.maxSide + ' px), 1% contrast/brightness shift, encoded as ' + escapeHtml(r.format) + '.' : '') +
      (r.noise ? ' ±' + NOISE_AMPLITUDE + ' RGB micro-noise was added before encoding.' : '')
    : 'Metadata blocks were cut out of the file. The compressed image data is byte-for-byte identical to the original.';
  if (r.edits) method += ' Afterwards, ' + r.edits + ' brush edit(s) were applied and the file was re-encoded (' + escapeHtml(qualityLabel(r.outKind, r.quality)) + ').';
  html += section('Method', 'info', '<p class="text-xs text-slate-700">' + method + '</p>', 'emerald');
  return html + '</div>';
}

// ---------------- File modal (tabs) ----------------
var modalEntry = null;
var activeTab = 'diff';
var tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab-btn'));

function setTab(tab) {
  activeTab = tab;
  tabButtons.forEach(function (b) {
    var on = b.getAttribute('data-tab') === tab;
    b.setAttribute('aria-selected', on ? 'true' : 'false');
    var noBrush = b.getAttribute('data-tab') === 'brush' && modalEntry && modalEntry.result.isVideo;
    b.className = 'tab-btn inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition whitespace-nowrap ' +
      (on ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800') + (noBrush ? ' hidden' : '');
  });
  inspectorBody.classList.toggle('hidden', tab !== 'diff');
  $('brushPanel').classList.toggle('hidden', tab !== 'brush');
  if (tab === 'diff' && modalEntry) renderDiff(modalEntry);
  if (tab === 'brush' && modalEntry) brushOpen(modalEntry);
  refreshIcons();
}

function renderDiff(entry) {
  inspectorBody.innerHTML = renderBefore(entry) + (entry.result.isVideo ? renderVideoAfter(entry) : renderAfter(entry));
  inspectorBody.scrollTop = 0;
}

function openInspector(entry, trigger, tab) {
  modalEntry = entry;
  inspectorTitle.textContent = entry.sourceName;
  inspectorSub.textContent = 'Saved as ' + currentName(entry);
  var video = !!entry.result.isVideo;
  openModal('inspector', trigger);
  setTab(video ? 'diff' : (tab || 'diff'));
}

tabButtons.forEach(function (b) {
  b.addEventListener('click', function () {
    if (activeTab === 'brush' && b.getAttribute('data-tab') !== 'brush' && brush.dirty &&
        !window.confirm('Discard the unsaved brush changes?')) return;
    setTab(b.getAttribute('data-tab'));
  });
});

// ---------------- Zero-Upload Proof ----------------
var loadedAt = null;
window.addEventListener('load', function () { loadedAt = performance.now(); });
var UPLOAD_CAPABLE = { fetch: 1, xmlhttprequest: 1, beacon: 1 };
// Vercel Web Analytics page-view ping. It is upload-capable, so it is counted
// below like any other request; it is named so the number is not mistaken for
// file data leaving the tab.
var ANALYTICS_RE = /\/_vercel\/(insights|speed-insights)\b/;

function renderProof() {
  var entries = (performance.getEntriesByType && performance.getEntriesByType('resource')) || [];
  var uploadCapable = entries.filter(function (e) { return UPLOAD_CAPABLE[e.initiatorType]; });
  var analyticsPings = uploadCapable.filter(function (e) { return ANALYTICS_RE.test(e.name); }).length;
  var otherUploads = uploadCapable.length - analyticsPings;
  var uploadLabel = 'Upload-capable requests (fetch / XHR / beacon)';
  if (analyticsPings && !otherUploads) uploadLabel += ' \u2014 the analytics page-view ping only, no file data';
  else if (analyticsPings) uploadLabel += ' \u2014 ' + analyticsPings + ' analytics, ' + otherUploads + ' other';
  var afterLoad = loadedAt === null ? [] : entries.filter(function (e) { return e.startTime > loadedAt; });
  var stat = function (value, label, tone) {
    return '<div class="rounded-xl border border-slate-200 bg-slate-50 p-3">' +
           '<div class="text-xl font-extrabold ' + tone + '">' + escapeHtml(value) + '</div>' +
           '<div class="text-[11px] text-slate-500 mt-0.5">' + escapeHtml(label) + '</div></div>';
  };
  var rows = entries.slice(-40).map(function (e) {
    var host = '', path = e.name;
    try { var u = new URL(e.name); host = u.host; path = u.pathname; } catch (err) { /* keep raw */ }
    return '<tr class="border-t border-slate-100">' +
      '<td class="py-1 pr-2 text-slate-800 font-medium whitespace-nowrap">' + escapeHtml(host) + '</td>' +
      '<td class="py-1 pr-2 text-slate-500 break-all">' + escapeHtml(truncate(path, 60)) + '</td>' +
      '<td class="py-1 pr-2 text-slate-500 whitespace-nowrap">' + escapeHtml(e.initiatorType) + '</td>' +
      '<td class="py-1 text-slate-500 whitespace-nowrap font-mono text-right">' + (e.transferSize ? formatBytes(e.transferSize) : 'cached') + '</td></tr>';
  }).join('');

  proofBody.innerHTML =
    '<div class="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-3">' +
      '<span class="relative flex h-3 w-3"><span class="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60"></span><span class="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span></span>' +
      '<div><div class="text-xl font-extrabold text-emerald-700">0 Bytes of Your Files Uploaded</div>' +
      '<div class="text-xs text-emerald-700/80">PureMeta has no code that sends a file anywhere. Every file is processed in this tab\'s memory.</div></div></div>' +
    '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">' +
      stat(String(uploadCapable.length), uploadLabel, otherUploads ? 'text-amber-600' : 'text-emerald-600') +
      stat(String(afterLoad.length), 'Network requests after page load', 'text-slate-900') +
      stat(String(cleanedFiles.length), 'Files processed locally', 'text-slate-900') +
      stat(formatBytes(bytesProcessed), 'File data read locally', 'text-slate-900') +
    '</div>' +
    '<div>' +
      '<h3 class="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Every request this page has made (' + entries.length + ')</h3>' +
      '<div class="rounded-xl border border-slate-200 p-3 overflow-x-auto">' +
        (rows ? '<table class="w-full text-[11px]"><tbody>' + rows + '</tbody></table>' : '<p class="text-xs text-slate-500">No resource requests recorded.</p>') +
      '</div>' +
      '<p class="text-[11px] text-slate-500 mt-2">These are the page\'s own stylesheets and scripts, its libraries and font (JSZip, Lucide, Inter), and one anonymous page-view ping to Vercel Web Analytics (<code>/_vercel/insights</code>), which records the page address, referrer, country and device type. Font files may load late when a new weight is first shown; that is still a download. Your images, their names and their metadata are never part of any request.</p>' +
    '</div>' +
    '<div class="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 flex items-start gap-2">' +
      '<i data-lucide="wifi-off" class="w-4 h-4 text-slate-400 mt-px"></i>' +
      '<span><strong class="text-slate-800">Verify independently:</strong> open DevTools → Network while cleaning, or switch off Wi-Fi now. Dropping, cleaning, inspecting, brushing and downloading all keep working offline.</span></div>';
  refreshIcons();
}

if (typeof PerformanceObserver === 'function') {
  try {
    new PerformanceObserver(function () {
      if (currentModal && currentModal.id === 'proofModal') renderProof();
    }).observe({ type: 'resource', buffered: false });
  } catch (err) { /* not supported */ }
}

// ---------------- Generic modals ----------------
var currentModal = null;
var lastFocus = null;

var modalReturnTo = null;

function openModal(id, trigger) {
  if (currentModal) closeModal(true);
  modalReturnTo = trigger && trigger.getAttribute ? trigger.getAttribute('data-return') : null;
  var el = $(id);
  if (!el) return;
  if (id === 'proofModal') renderProof();
  lastFocus = trigger || document.activeElement;
  el.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  currentModal = el;
  refreshIcons();
  var closeBtn = el.querySelector('button[data-close]');
  if (closeBtn) closeBtn.focus();
}

function closeModal(force) {
  if (!currentModal) return;
  if (currentModal.id === 'inspector') {
    if (brush.dirty && !force && !window.confirm('Discard the unsaved brush changes?')) return;
    brush.dirty = false;
    brush.loadToken++;
    modalEntry = null;
  }
  currentModal.classList.add('hidden');
  document.body.classList.remove('overflow-hidden');
  currentModal = null;
  var back = modalReturnTo;
  modalReturnTo = null;
  if (!force && back) { openModal(back, $('accountBtn')); return; }
  if (!force && lastFocus && lastFocus.focus) lastFocus.focus();
}

document.addEventListener('click', function (e) {
  var opener = e.target.closest('[data-open]');
  if (opener) { e.preventDefault(); openModal(opener.getAttribute('data-open'), opener); return; }
  if (currentModal && e.target.closest('[data-close]')) closeModal();
});

document.addEventListener('keydown', function (e) {
  if (!currentModal) return;
  if (e.key === 'Escape') { closeModal(); return; }
  if (e.key === 'Tab') { // keep focus inside the dialog
    var focusables = Array.prototype.filter.call(
      currentModal.querySelectorAll('button:not([disabled]), [href], select, input:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      function (n) { return n.offsetParent !== null; });
    if (!focusables.length) return;
    var first = focusables[0], last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

// ---------------- Batch summary ----------------
function updateSummary() {
  var n = cleanedFiles.length;
  var remaining = cleanedFiles.reduce(function (s, f) { return s + f.result.after.remaining.length; }, 0);
  summaryText.textContent = n + ' file' + (n === 1 ? '' : 's') + ' cleaned • ' + remaining + ' metadata remaining';
  summaryDot.className = 'w-2 h-2 rounded-full ' + (remaining ? 'bg-amber-500' : 'bg-emerald-500');
  var saved = cleanedFiles.filter(function (f) { return !f.result.fresh && !f.result.edits; })
                          .reduce(function (s, f) { return s + (f.originalSize - f.blob.size); }, 0);
  savedTotalEl.textContent = saved > 0 ? '• ' + formatBytes(saved) + ' of metadata stripped' : '';
  actionBar.classList.toggle('hidden', sources.length === 0);
  batchTip.classList.toggle('hidden', sources.length === 0);
  downloadZipBtn.disabled = n === 0;
  auditBtn.disabled = n === 0;
}

// ---------------- Processing ----------------
function currentSettings() {
  return {
    mode: mode, format: outFormat,
    noise: mode === 'fresh' && optNoise.checked,
    social: mode === 'fresh' && optSocial.checked
  };
}

async function processFiles(files, myRun) {
  var settings = currentSettings();
  for (var i = 0; i < files.length; i++) {
    if (myRun !== runId) return; // cancelled by Clear All or a settings change
    var file = files[i];
    var pending = addPendingRow(file.name);
    try {
      var result = isVideoFile(file) ? await processVideo(file) : await processOne(file, settings);
      if (myRun !== runId) return;
      bytesProcessed += file.size;
      var entry = {
        file: file,
        sourceName: file.name,
        name: cleanName(file.name, result.sourceKind, result.outKind),
        randomName: newRandomName(result.outKind),
        blob: result.blob,
        url: URL.createObjectURL(result.blob),
        originalSize: file.size,
        result: result,
        history: []
      };
      cleanedFiles.push(entry);
      pending.remove();
      addResultRow(entry);
    } catch (err) {
      if (myRun !== runId) return;
      pending.remove();
      addErrorRow(file.name, err && err.message ? err.message : 'Failed to process file.');
    }
    updateSummary();
  }
}

/** keepVideos: only image settings changed, so finished video results stay (they don't depend on them). */
function resetResults(keepVideos) {
  runId++;
  if (currentModal && currentModal.id === 'inspector') closeModal(true);
  var kept = [];
  cleanedFiles.forEach(function (f) {
    if (keepVideos && f.result.isVideo) { kept.push(f); return; }
    URL.revokeObjectURL(f.url);
    f.history = [];
  });
  cleanedFiles = kept;
  fileList.innerHTML = '';
  kept.forEach(function (f) { fileList.appendChild(f.row); });
}

function confirmDropEdits() {
  var edited = cleanedFiles.filter(function (f) { return f.result.edits; }).length;
  return !edited || window.confirm(edited + ' file(s) have brush edits. Re-processing will discard them. Continue?');
}

function reprocessAll() {
  resetResults(true);
  updateSummary();
  var todo = sources.filter(function (f) { return !cleanedFiles.some(function (e) { return e.file === f; }); });
  processFiles(todo, runId);
}

var UNSUPPORTED_HINT = {
  heic: 'HEIC/HEIF photos aren\'t supported yet. Export them as JPEG first.',
  heif: 'HEIC/HEIF photos aren\'t supported yet. Export them as JPEG first.',
  pdf: 'PDFs aren\'t images. Only JPEG, PNG and WebP are supported.',
  gif: 'GIF isn\'t supported. Only JPEG, PNG and WebP are supported.',
  tif: 'TIFF isn\'t supported. Only JPEG, PNG and WebP are supported.',
  tiff: 'TIFF isn\'t supported. Only JPEG, PNG and WebP are supported.',
  avif: 'AVIF isn\'t supported yet. Only JPEG, PNG and WebP are supported.',
  webm: 'WebM isn\'t supported yet. Videos must be MP4 or MOV.',
  mkv: 'MKV isn\'t supported yet. Videos must be MP4 or MOV.',
  avi: 'AVI isn\'t supported. Videos must be MP4 or MOV.',
  wmv: 'WMV isn\'t supported. Videos must be MP4 or MOV.'
};
var RAW_EXT = /^(raw|dng|cr2|cr3|nef|arw|orf|rw2|raf|srw|pef)$/;

function rejectReason(f) {
  var ext = (f.name.split('.').pop() || '').toLowerCase();
  if (isVideoFile(f)) {
    if (f.size > VIDEO_MAX_SIZE) return 'Video is ' + formatBytes(f.size) + '. The limit is 100 MB per video (it is processed in browser memory).';
    return null;
  }
  var ok = /^image\/(jpeg|png|webp)$/.test(f.type) || /^(jpe?g|png|webp)$/.test(ext);
  if (!ok) {
    if (RAW_EXT.test(ext)) return 'RAW camera files aren\'t supported. Export as JPEG first.';
    return UNSUPPORTED_HINT[ext] || 'Unsupported format. Supported: JPEG, PNG, WebP, MP4 and MOV.';
  }
  if (f.size > MAX_SIZE) return 'File is ' + formatBytes(f.size) + '. The limit is 15 MB per file.';
  return null;
}

function handleFiles(fileListLike) {
  var files = Array.prototype.slice.call(fileListLike || []);
  if (!files.length) return;
  var slots = MAX_FILES - sources.length;
  if (slots <= 0) {
    toast('Batch limit reached (' + MAX_FILES + ' files). Clear the list to add more.', 'warn');
    return;
  }
  var accepted = [], rejected = [], overflow = 0;
  var videoBytes = sources.filter(isVideoFile).reduce(function (s, f) { return s + f.size; }, 0);
  files.forEach(function (f) {
    var reason = rejectReason(f);
    if (!reason && isVideoFile(f)) {
      if (videoBytes + f.size > MAX_VIDEO_TOTAL) reason = 'Adding it would exceed the ' + formatBytes(MAX_VIDEO_TOTAL) + ' video memory budget. Clear this batch first.';
      else videoBytes += f.size;
    }
    if (reason) { rejected.push('"' + f.name + '": ' + reason); return; }
    if (accepted.length >= slots) { overflow++; return; }
    accepted.push(f);
  });
  rejected.slice(0, 4).forEach(function (m) { toast(m, 'error'); });
  if (rejected.length > 4) toast((rejected.length - 4) + ' more file(s) were skipped (unsupported or too large).', 'error');
  if (overflow) toast(overflow + ' file(s) skipped: the batch limit is ' + MAX_FILES + ' files.', 'warn');
  if (!accepted.length) return;
  if (mediaType === 'image' && accepted.some(isVideoFile)) toast('Video detected: it is cleaned with the lossless MP4/MOV scrubber.', 'ok');
  sources = sources.concat(accepted);
  updateSummary();
  processFiles(accepted, runId);
}

// ---------------- Downloads (object URLs always revoked) ----------------
function triggerDownload(blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
}

function zipEntryNames() {
  var used = {};
  return cleanedFiles.map(function (item) {
    var name = currentName(item);
    if (used[name]) {
      var dot = name.lastIndexOf('.');
      var base = dot > 0 ? name.slice(0, dot) : name;
      var ext = dot > 0 ? name.slice(dot) : '';
      var n = 2;
      while (used[base + ' (' + n + ')' + ext]) n++;
      name = base + ' (' + n + ')' + ext;
    }
    used[name] = true;
    return name;
  });
}

// ---------------- Audit report ----------------
async function sha256(blob) {
  if (!window.crypto || !crypto.subtle) return 'unavailable (requires https:// or localhost)';
  var digest = await crypto.subtle.digest('SHA-256', await readAsArrayBuffer(blob));
  return Array.prototype.map.call(new Uint8Array(digest), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
}

async function buildAuditReport() {
  var names = zipEntryNames();
  var line = new Array(73).join('=');
  var dash = new Array(73).join('-');
  var totalRemaining = 0;
  var out = [
    'PUREMETA PRIVACY VERIFICATION REPORT',
    line,
    'Generated (UTC) : ' + new Date().toISOString().replace('T', ' ').slice(0, 19),
    'Processing      : 100% client-side (0 bytes uploaded)',
    'Mode            : ' + (mode === 'fresh' ? 'Deep Fresh Export' : 'Lossless (Original)'),
    'Output format   : ' + FORMAT_LABELS[outFormat] + ' (images)',
    'Video scrubber  : lossless in-place (metadata boxes -> same-size zeroed free boxes; mdat and chunk offsets unchanged)',
    'Random names    : ' + (optRandomName.checked ? 'on' : 'off'),
    'ZIP dates       : ' + (optZipTime.checked ? 'neutralized (2020-01-01 00:00:00 UTC)' : 'current time'),
    'Micro-noise     : ' + (currentSettings().noise ? 'on (±' + NOISE_AMPLITUDE + ' RGB)' : 'off'),
    'Social-Safe Export: ' + (currentSettings().social
      ? 'Enabled (1.5% edge crop, longest side <= ' + SOCIAL.maxSide + ' px, 1% tone shift, JPEG ' + Math.round(SOCIAL.jpegQuality * 100) + '% unless PNG/WebP chosen)'
      : 'Disabled'),
    'Files           : ' + cleanedFiles.length,
    line, ''
  ];
  for (var i = 0; i < cleanedFiles.length; i++) {
    var f = cleanedFiles[i], r = f.result;
    var before = await sha256(f.file);
    var after = await sha256(f.blob);
    var risks = riskSummary(r.report);
    totalRemaining += r.after.remaining.length;
    out.push('[' + (i + 1) + '] ' + f.sourceName);
    out.push(dash);
    out.push('  Original file    : ' + f.sourceName + '  (' + kindLabel(r.sourceKind) + ', ' + f.originalSize + ' bytes / ' + formatBytes(f.originalSize) + ')');
    out.push('  Cleaned file     : ' + names[i] + '  (' + kindLabel(r.outKind) + ', ' + f.blob.size + ' bytes / ' + formatBytes(f.blob.size) + ')');
    if (r.isVideo) {
      out.push('  Method           : Lossless in-place atom scrub (no re-encode)');
      out.push('  Integrity        : size ' + (r.integrity.sameLength ? 'identical' : 'CHANGED') + ', chunk offsets ' + (r.integrity.offsetsIntact ? 'intact' : 'CHANGED') + ', top-level layout ' + (r.integrity.topLevelIntact ? 'intact' : 'CHANGED'));
      if (r.telemetry.length) out.push('  Kept (not removable losslessly): ' + r.telemetry.map(function (t) { return t.note; }).join('; '));
    } else
    out.push('  Method           : ' + (r.fresh ? 'Canvas re-encode (' + r.format + ')' + (r.social ? ' + Social-Safe (' + r.sourceWidth + 'x' + r.sourceHeight + ' -> ' + r.width + 'x' + r.height + ')' : '') +
             (r.noise ? ' + ±' + NOISE_AMPLITUDE + ' micro-noise' : '') : 'Lossless segment stripping (pixel data unchanged)') +
             (r.edits ? ' + ' + r.edits + ' brush edit(s), re-encoded' : ''));
    out.push('  Exposed before   : ' + (risks.length ? risks.join('; ') : 'nothing notable'));
    out.push('  Removed segments : ' + (r.removed.length ? '' : 'none (already clean)'));
    r.removed.forEach(function (x) { out.push('      - ' + x.detail + '  [' + x.group + ']'); });
    out.push('  Metadata remaining after re-scan: ' + r.after.remaining.length);
    out.push('  SHA-256 before   : ' + before);
    out.push('  SHA-256 after    : ' + after);
    out.push('');
  }
  out.push(line);
  out.push('RESULT: ' + cleanedFiles.length + ' file(s) cleaned • ' + totalRemaining + ' metadata block(s) remaining');
  out.push(line);
  return out.join('\r\n');
}

// ---------------- Settings ----------------
function renderSettings() {
  modeButtons.forEach(function (btn) {
    var active = btn.getAttribute('data-mode') === mode;
    btn.setAttribute('aria-checked', active ? 'true' : 'false');
    btn.tabIndex = active ? 0 : -1;
    btn.classList.toggle('is-active', active);
    var icon = btn.querySelector('.mode-icon');
    icon.className = 'mode-icon w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ' +
      (active ? 'bg-[#0A0A0A] text-white' : 'bg-slate-100 text-slate-500');
  });
  var fresh = mode === 'fresh';
  optNoise.disabled = !fresh;
  noiseLabel.classList.toggle('cursor-pointer', fresh);
  noiseLabel.classList.toggle('cursor-not-allowed', !fresh);
  noiseHint.textContent = fresh ? '(±' + NOISE_AMPLITUDE + ' RGB)' : '(Deep Fresh only)';
  optSocial.disabled = !fresh;
  socialLabel.classList.toggle('cursor-pointer', fresh);
  socialLabel.classList.toggle('cursor-not-allowed', !fresh);
  socialHint.textContent = fresh ? '(≤' + SOCIAL.maxSide + ' px)' : '(Deep Fresh only)';
  var social = fresh && optSocial.checked;

  var hint;
  if (outFormat === 'original') {
    hint = !fresh
      ? 'Lossless: metadata is cut out byte by byte and pixels are untouched.'
      : social
        ? 'Deep Fresh + Social-Safe: every image is cropped 1.5% per edge, capped at ' + SOCIAL.maxSide + ' px, tone-shifted 1% and exported as JPEG 92%.'
        : 'Deep Fresh: every image is redrawn and re-encoded in its original format (JPEG 98%, WebP 95%, PNG lossless).';
  } else {
    hint = 'Fresh ' + LABEL[outFormat] + ': other formats are re-encoded through the canvas.' +
           (fresh ? '' : ' Files already in ' + LABEL[outFormat] + ' are cleaned losslessly.') +
           (social ? ' Social-Safe crop, ' + SOCIAL.maxSide + ' px cap and 1% tone shift are applied.' : '');
  }
  if (mediaType === 'video') {
    modeHint.textContent = 'Video: udta, meta, XMP_ and C2PA uuid boxes are overwritten in place with same-size zeroed free boxes, and creation dates are zeroed. Photos you add still use the image settings.';
  } else {
    modeHint.textContent = hint + ' Changing mode, format or a Deep Fresh toggle re-processes every image in the list.';
  }
  persistPrefs();
}

function setSettings(newMode, newFormat) {
  if (newMode === mode && newFormat === outFormat) return;
  if (sources.length && !confirmDropEdits()) { renderFormat(); return; }
  mode = newMode;
  outFormat = newFormat;
  renderFormat();
  renderSettings();
  if (sources.length) reprocessAll();
}

// =====================================================================
// Events
// =====================================================================
modeButtons.forEach(function (btn) {
  btn.addEventListener('click', function () { setSettings(btn.getAttribute('data-mode'), outFormat); });
  btn.addEventListener('keydown', function (e) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) < 0) return;
    e.preventDefault();
    setSettings(mode === 'lossless' ? 'fresh' : 'lossless', outFormat);
    document.querySelector('.mode-btn[data-mode="' + mode + '"]').focus();
  });
});

[optNoise, optSocial].forEach(function (input) {
  input.addEventListener('change', function () {
    renderSettings();
    if (mode !== 'fresh' || !sources.length) return;
    if (!confirmDropEdits()) { input.checked = !input.checked; renderSettings(); return; }
    reprocessAll();
  });
});
optRandomName.addEventListener('change', function () { cleanedFiles.forEach(updateRowName); persistPrefs(); });
optZipTime.addEventListener('change', persistPrefs);

dropzone.addEventListener('click', function () { fileInput.click(); });
dropzone.addEventListener('keydown', function (e) {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
});
['dragenter', 'dragover'].forEach(function (evt) {
  dropzone.addEventListener(evt, function (e) {
    e.preventDefault();
    dropzone.classList.add('dropzone-active');
  });
});
['dragleave', 'dragend'].forEach(function (evt) {
  dropzone.addEventListener(evt, function () {
    dropzone.classList.remove('dropzone-active');
  });
});
dropzone.addEventListener('drop', function (e) {
  e.preventDefault();
  dropzone.classList.remove('dropzone-active');
  handleFiles(e.dataTransfer && e.dataTransfer.files);
});
window.addEventListener('dragover', function (e) { e.preventDefault(); });
window.addEventListener('drop', function (e) { e.preventDefault(); });

fileInput.addEventListener('change', function (e) {
  handleFiles(e.target.files);
  fileInput.value = '';
});

// Ctrl+V / Cmd+V: paste images from the clipboard anywhere on the page
document.addEventListener('paste', function (e) {
  var t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  var items = (e.clipboardData && e.clipboardData.items) || [];
  var files = [];
  for (var i = 0; i < items.length; i++) {
    if (items[i].kind !== 'file') continue;
    var f = items[i].getAsFile();
    if (!f) continue;
    var ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[f.type];
    // Clipboard files are usually all called "image.png": give each a neutral unique name
    files.push(ext ? new File([f], 'pasted-image-' + (++pasteCounter) + ext, { type: f.type }) : f);
  }
  if (!files.length) {
    if (items.length) toast('The clipboard doesn\'t contain a JPEG, PNG or WebP image.', 'warn');
    return;
  }
  e.preventDefault();
  toast('Pasted ' + files.length + ' image' + (files.length === 1 ? '' : 's') + ' from the clipboard.', 'ok');
  handleFiles(files);
});

clearBtn.addEventListener('click', function () {
  if (!confirmDropEdits()) return;
  resetResults();
  sources = [];
  updateSummary();
});

auditBtn.addEventListener('click', async function () {
  if (!cleanedFiles.length) return;
  auditBtn.disabled = true;
  auditLabel.textContent = 'Hashing…';
  try {
    var text = await buildAuditReport();
    triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), 'puremeta_audit_report.txt');
  } catch (err) {
    toast('Could not build the audit report: ' + (err && err.message ? err.message : 'unknown error'), 'error');
  } finally {
    auditBtn.disabled = cleanedFiles.length === 0;
    auditLabel.textContent = 'Audit Report (.txt)';
  }
});

downloadZipBtn.addEventListener('click', async function () {
  if (!cleanedFiles.length) return;
  if (typeof JSZip === 'undefined') {
    toast('ZIP library failed to load. Check your connection, or download files individually.', 'error');
    return;
  }
  downloadZipBtn.disabled = true;
  zipLabel.textContent = 'Zipping…';
  try {
    var zip = new JSZip();
    var names = zipEntryNames();
    var neutral = optZipTime.checked;
    cleanedFiles.forEach(function (item, i) {
      var opts = { compression: 'STORE', binary: true }; // images are already compressed
      if (neutral) opts.date = ZIP_DATE;
      zip.file(names[i], item.blob, opts);
    });
    var zipBlob = await zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
    var anyVideo = cleanedFiles.some(function (f) { return f.result.isVideo; });
    triggerDownload(zipBlob, optRandomName.checked ? 'pure_' + randomHex(3) + '.zip' : (anyVideo ? 'puremeta_cleaned_files.zip' : 'puremeta_cleaned_images.zip'));
  } catch (err) {
    toast('Could not create ZIP: ' + (err && err.message ? err.message : 'unknown error'), 'error');
  } finally {
    downloadZipBtn.disabled = cleanedFiles.length === 0;
    zipLabel.textContent = 'Download ZIP';
  }
});


// ---------------- Mobile / tablet menu (< 1024px) ----------------
var menuToggle = $('menuToggle');
var mobileMenu = $('mobileMenu');
function setMenu(open) {
  if (open) { setMega(false); closeUserMenu(); }
  mobileMenu.classList.toggle('hidden', !open);
  menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  menuToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  menuToggle.querySelector('.menu-icon-open').classList.toggle('hidden', open);
  menuToggle.querySelector('.menu-icon-close').classList.toggle('hidden', !open);
}
menuToggle.addEventListener('click', function () { setMenu(mobileMenu.classList.contains('hidden')); });
mobileMenu.addEventListener('click', function (e) { if (e.target.closest('a, button')) setMenu(false); });
document.addEventListener('click', function (e) { if (!mobileMenu.classList.contains('hidden') && !e.target.closest('#siteHeader')) setMenu(false); });
document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !mobileMenu.classList.contains('hidden')) { setMenu(false); menuToggle.focus(); } });
window.addEventListener('resize', function () { if (window.innerWidth >= 1024) setMenu(false); });

// ---------------- Custom Output Format dropdown (listbox) ----------------
var formatOptions = Array.prototype.slice.call(formatMenu.querySelectorAll('[role="option"]'));
var formatFocus = 0;

function renderFormat() {
  formatValue.textContent = FORMAT_LABELS[outFormat];
  formatOptions.forEach(function (o) {
    o.setAttribute('aria-selected', o.getAttribute('data-value') === outFormat ? 'true' : 'false');
  });
}

function setFormatFocus(i) {
  var n = formatOptions.length;
  formatFocus = (i + n) % n;
  formatOptions.forEach(function (o, k) { o.classList.toggle('is-focused', k === formatFocus); });
  formatMenu.setAttribute('aria-activedescendant', formatOptions[formatFocus].id);
}

function formatMenuOpen() { return !formatMenu.classList.contains('hidden'); }

function openFormatMenu() {
  formatMenu.classList.remove('hidden');
  formatButton.setAttribute('aria-expanded', 'true');
  var cur = 0;
  formatOptions.forEach(function (o, k) { if (o.getAttribute('data-value') === outFormat) cur = k; });
  setFormatFocus(cur);
  formatMenu.focus();
}

function closeFormatMenu(refocus) {
  if (!formatMenuOpen()) return;
  formatMenu.classList.add('hidden');
  formatButton.setAttribute('aria-expanded', 'false');
  if (refocus) formatButton.focus();
}

function chooseFormat(value) {
  closeFormatMenu(true);
  setSettings(mode, value);
}

formatButton.addEventListener('click', function () { formatMenuOpen() ? closeFormatMenu(false) : openFormatMenu(); });
formatButton.addEventListener('keydown', function (e) {
  if (['ArrowDown', 'ArrowUp', 'Enter', ' '].indexOf(e.key) >= 0) { e.preventDefault(); openFormatMenu(); }
});
formatMenu.addEventListener('keydown', function (e) {
  if (e.key === 'ArrowDown') { e.preventDefault(); setFormatFocus(formatFocus + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setFormatFocus(formatFocus - 1); }
  else if (e.key === 'Home') { e.preventDefault(); setFormatFocus(0); }
  else if (e.key === 'End') { e.preventDefault(); setFormatFocus(formatOptions.length - 1); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseFormat(formatOptions[formatFocus].getAttribute('data-value')); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFormatMenu(true); }
  else if (e.key === 'Tab') { closeFormatMenu(false); }
});
formatOptions.forEach(function (o, k) {
  o.addEventListener('click', function () { chooseFormat(o.getAttribute('data-value')); });
  o.addEventListener('mousemove', function () { if (formatFocus !== k) setFormatFocus(k); });
});
document.addEventListener('click', function (e) {
  if (formatMenuOpen() && !e.target.closest('#formatDropdown')) closeFormatMenu(false);
});

// ---------------- Image | Video switcher ----------------
var mediaButtons = Array.prototype.slice.call(document.querySelectorAll('.media-btn'));
var IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';
var VIDEO_ACCEPT = 'video/mp4,video/quicktime,.mp4,.mov,.m4v';
var IMAGE_TIP = 'Tip: Run PureMeta as your final step after all edits, and use the Brush tab to blur or redact corner logos, faces or other private details.';
var VIDEO_TIP = 'Tip: Videos are scrubbed in place without re-encoding. GPS stored inside a telemetry track (e.g. GoPro) is flagged on its card, because it can\'t be removed losslessly.';

function renderMedia() {
  var video = mediaType === 'video';
  mediaButtons.forEach(function (b) {
    var on = b.getAttribute('data-media') === mediaType;
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
    b.classList.toggle('grad-pill-active', on);
  });
  $('imageOptions').classList.toggle('hidden', video);
  $('videoPanel').classList.toggle('hidden', !video);
  noiseLabel.classList.toggle('hidden', video);
  socialLabel.classList.toggle('hidden', video);
  $('pasteHint').classList.toggle('lg:flex', !video);
  fileInput.accept = video ? VIDEO_ACCEPT : IMAGE_ACCEPT;
  $('dzTitle').textContent = video ? 'Drag & drop MP4 or MOV videos' : 'Drag & drop JPEG, PNG or WebP images';
  $('dzSub').textContent = video
    ? 'Up to 30 videos • Max 100 MB each • Lossless, no re-encoding • Processed in your browser\'s memory'
    : 'Up to 30 images • Max 15 MB each • Paste with Ctrl+V • Processed locally on your device';
  $('dzCta').textContent = video ? 'Choose Videos' : 'Choose Images';
  dropzone.setAttribute('aria-label', video ? 'Upload videos' : 'Upload images');
  dropzone.querySelector('.dz-icon-image').classList.toggle('hidden', video);
  dropzone.querySelector('.dz-icon-video').classList.toggle('hidden', !video);
  $('heroWord').textContent = video ? 'Clean Videos' : 'Clean Images';
  $('batchTipText').textContent = video ? VIDEO_TIP : IMAGE_TIP;
  renderSettings();
}

function setMediaType(type) {
  if (type === mediaType) return;
  mediaType = type;
  renderMedia();
}

mediaButtons.forEach(function (b) {
  b.addEventListener('click', function () { setMediaType(b.getAttribute('data-media')); });
  b.addEventListener('keydown', function (e) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) < 0) return;
    e.preventDefault();
    setMediaType(mediaType === 'image' ? 'video' : 'image');
    document.querySelector('.media-btn[data-media="' + mediaType + '"]').focus();
  });
});

// ---------------- Free tools mega-menu: hover on desktop, tap on touch ----------------
var toolsToggle = $('toolsToggle');
var megaMenu = $('toolsMegaMenu');
var MEGA_CLOSE_DELAY = 120; // grace period so moving from the button down into the menu never flickers
var megaCloseTimer = null;
var megaOpenedAt = 0;
var hoverQuery = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
function canHover() { return !!(hoverQuery && hoverQuery.matches); }

function megaIsOpen() { return megaMenu.classList.contains('is-open'); }

function cancelMegaClose() {
  if (megaCloseTimer) { clearTimeout(megaCloseTimer); megaCloseTimer = null; }
}

/** The menu lives inside #toolsDropdownWrap but spans the whole nav pill. */
function positionMega() {
  var pill = document.querySelector('.nav-pill');
  var wrap = $('toolsDropdownWrap');
  if (!pill || !wrap) return;
  var p = pill.getBoundingClientRect(), w = wrap.getBoundingClientRect();
  megaMenu.style.left = Math.round(p.left - w.left) + 'px';
  megaMenu.style.width = Math.round(p.width) + 'px';
}

function setMega(open) {
  cancelMegaClose();
  if (open) positionMega();
  if (open && !megaIsOpen()) megaOpenedAt = Date.now();
  megaMenu.classList.toggle('is-open', open);
  megaMenu.classList.toggle('opacity-100', open);
  megaMenu.classList.toggle('translate-y-0', open);
  megaMenu.classList.toggle('opacity-0', !open);
  megaMenu.classList.toggle('-translate-y-2', !open);
  megaMenu.setAttribute('aria-hidden', open ? 'false' : 'true');
  toolsToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  var chev = toolsToggle.querySelector('.tools-chevron');
  if (chev) chev.classList.toggle('rotate-180', open);
}

function scheduleMegaClose() {
  cancelMegaClose();
  megaCloseTimer = setTimeout(function () { megaCloseTimer = null; setMega(false); }, MEGA_CLOSE_DELAY);
}

// Hover only on #toolsDropdownWrap (button + menu). Its pt-2.5 bridge keeps the pointer "inside" while moving
// down into the panel; leaving it in any direction closes the menu after MEGA_CLOSE_DELAY.
var toolsWrap = $('toolsDropdownWrap');
toolsWrap.addEventListener('mouseenter', function () {
  if (!canHover()) return;
  cancelMegaClose();
  if (!megaIsOpen()) { setMenu(false); closeUserMenu(); setMega(true); }
});
toolsWrap.addEventListener('mouseleave', function () {
  if (canHover() && megaIsOpen()) scheduleMegaClose();
});

toolsToggle.addEventListener('click', function (e) {
  // A hover just opened it: the click that follows shouldn't immediately close it again
  if (megaIsOpen() && canHover() && Date.now() - megaOpenedAt < 400) return;
  var open = !megaIsOpen();
  if (open) { setMenu(false); closeUserMenu(); }
  setMega(open);
  if (open && e.detail === 0) { var first = megaMenu.querySelector('.mega-item'); if (first) first.focus(); } // keyboard
});
document.addEventListener('click', function (e) {
  if (megaIsOpen() && !e.target.closest('#siteHeader')) setMega(false);
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && megaIsOpen()) { setMega(false); toolsToggle.focus(); }
});
window.addEventListener('resize', function () {
  if (window.innerWidth < 768 && megaIsOpen()) setMega(false);
  positionMega();
});
positionMega();

// ---------------- Presets (mega-menu, mobile menu, footer) ----------------
var PRESET_TOAST = {
  video: 'Video mode: drop MP4 or MOV files to scrub them losslessly.',
  social: 'Social-Safe Export is on: 1.5% crop, 1440 px cap and 92% JPEG.',
  fresh: 'Deep Fresh Export is on: every image is redrawn into a brand-new file.',
  lossless: 'Lossless mode: metadata is cut out and pixels stay untouched.',
  inspect: 'Drop a photo or video, then click Inspect on its card to see every field that was found.',
  'check-ai': 'Drop a file, then click Inspect: the AI labels & Content Credentials (C2PA) section lists every signal.',
  'check-gps': 'Drop a photo or video, then click Inspect to see any embedded GPS coordinates.',
  brush: 'Drop a photo, then click Brush on its card to blur or redact areas.',
  audit: 'Clean your files, then click Audit Report (.txt) for SHA-256 hashes of every original and cleaned file.'
};

function applyPreset(preset) {
  setMega(false);
  setMenu(false);
  if (preset === 'video') setMediaType('video');
  if (preset === 'lossless' || preset === 'fresh' || preset === 'social' || preset === 'brush') setMediaType('image');
  if (preset === 'lossless') setSettings('lossless', outFormat);
  if (preset === 'fresh' || preset === 'social') setSettings('fresh', outFormat);
  if (preset === 'social' && mode === 'fresh' && !optSocial.checked) {
    optSocial.checked = true;
    optSocial.dispatchEvent(new Event('change'));
  }
  var tool = $('tool');
  tool.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  try { dropzone.focus({ preventScroll: true }); } catch (err) { /* old browsers */ }
  if (PRESET_TOAST[preset]) toast(PRESET_TOAST[preset], 'ok');
}

document.addEventListener('click', function (e) {
  var el = e.target.closest('[data-preset]');
  if (!el) return;
  e.preventDefault();
  applyPreset(el.getAttribute('data-preset'));
});

// ---------------- Local-only account (localStorage) ----------------
// Email profiles keep a salted PBKDF2 hash. "Continue with Google / GitHub" creates a passwordless
// local profile instantly: this static app has no server, so nothing is ever sent to those providers.
var PROFILES_KEY = 'puremeta.profiles.v1';
var SESSION_KEY = 'puremeta.session.v1';
var PBKDF2_ITERATIONS = 210000;
var PROVIDER_LABEL = { google: 'Google', github: 'GitHub' };
var accountMode = 'signup';
var currentUser = null; // profile key: an email, or "provider:google" / "provider:github"
var accountBtn = $('accountBtn');
var userMenu = $('userMenu');

function storeGet(key) {
  try { return JSON.parse(window.localStorage.getItem(key) || 'null'); } catch (err) { return null; }
}
function storeSet(key, value) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) { return false; }
}
function loadProfiles() {
  var p = storeGet(PROFILES_KEY);
  return p && typeof p === 'object' ? p : {};
}

function toBase64(u8) {
  var s = '';
  for (var i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}
function fromBase64(str) {
  var bin = atob(str), out = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hashPassword(password, salt, iterations) {
  var key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  var bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iterations }, key, 256);
  return toBase64(new Uint8Array(bits));
}

function currentProfile() { return currentUser ? loadProfiles()[currentUser] || null : null; }

function profileName(key, p) {
  if (p && p.name) return p.name;
  if (p && p.email) return p.email.split('@')[0];
  return key ? key.replace(/^provider:/, '') : '';
}
function profileSub(key, p) {
  if (p && p.kind && PROVIDER_LABEL[p.kind]) return PROVIDER_LABEL[p.kind] + ' • local profile';
  return (p && p.email ? p.email : key) + ' • local profile';
}

function currentPrefs() {
  return {
    media: mediaType, mode: mode, format: outFormat,
    randomName: optRandomName.checked, zipTime: optZipTime.checked,
    noise: optNoise.checked, social: optSocial.checked
  };
}

function persistPrefs() {
  if (!currentUser) return;
  var all = loadProfiles();
  if (!all[currentUser]) return;
  all[currentUser].prefs = currentPrefs();
  storeSet(PROFILES_KEY, all);
  if (currentModal && currentModal.id === 'accountModal') renderAccount();
  if (!userMenu.classList.contains('hidden')) renderUserMenu();
}

/** Restore saved toggles. Files already in the list are re-processed if an image setting changed. */
function applyPrefs(p) {
  if (!p) return;
  var before = JSON.stringify([mode, outFormat, optNoise.checked, optSocial.checked]);
  var newMode = p.mode === 'fresh' ? 'fresh' : 'lossless';
  var newFormat = FORMAT_LABELS[p.format] ? p.format : 'original';
  var after = JSON.stringify([newMode, newFormat, !!p.noise, !!p.social]);
  if (before !== after && sources.length && !confirmDropEdits()) return;
  optRandomName.checked = p.randomName !== false;
  optZipTime.checked = p.zipTime !== false;
  optNoise.checked = !!p.noise;
  optSocial.checked = !!p.social;
  mode = newMode;
  outFormat = newFormat;
  mediaType = p.media === 'video' ? 'video' : 'image';
  renderFormat();
  renderMedia();
  cleanedFiles.forEach(updateRowName);
  if (before !== after && sources.length) reprocessAll();
}

var PREF_NAMES = { lossless: 'Lossless', fresh: 'Deep Fresh' };
function prefRows(p) {
  var onOff = function (v) { return v ? 'On' : 'Off'; };
  return [
    ['File type', p.media === 'video' ? 'Video (MP4 / MOV)' : 'Image'],
    ['Image mode', PREF_NAMES[p.mode] + (p.mode === 'fresh' && p.social ? ' + Social-Safe' : '')],
    ['Output format', FORMAT_LABELS[p.format]],
    ['Randomize filenames', onOff(p.randomName)],
    ['Neutralize ZIP dates', onOff(p.zipTime)],
    ['Pixel micro-noise', onOff(p.noise)],
    ['Social-Safe Export', onOff(p.social)]
  ];
}
function prefListHtml(p, dark) {
  return prefRows(p).map(function (r) {
    return '<li class="flex items-center justify-between gap-3 ' + (dark ? 'text-white/60' : 'border-b border-slate-100 pb-1.5 last:border-0') + '">' +
           '<span class="' + (dark ? '' : 'text-slate-500') + '">' + escapeHtml(r[0]) + '</span>' +
           '<span class="font-semibold ' + (dark ? 'text-white' : 'text-slate-900') + '">' + escapeHtml(r[1]) + '</span></li>';
  }).join('');
}

// ---- Navbar: "Create an account" button  <->  signed-in avatar pill ----
function renderAccountButtons() {
  var p = currentProfile();
  var name = p ? profileName(currentUser, p) : '';
  accountBtn.classList.toggle('is-user', !!p);
  $('navAvatar').classList.toggle('hidden', !p);
  $('navAvatar').textContent = p ? name.charAt(0).toUpperCase() : '';
  accountBtn.querySelector('.account-icon').classList.toggle('hidden', !!p);
  accountBtn.querySelector('.account-chevron').classList.toggle('sm:inline-flex', !!p);
  $('accountLabel').textContent = p ? name : 'Create an account';
  accountBtn.setAttribute('aria-label', p ? 'Account menu for ' + name : 'Create an account');
  if (p) accountBtn.setAttribute('aria-haspopup', 'true'); else accountBtn.removeAttribute('aria-haspopup');
  accountBtn.setAttribute('aria-expanded', 'false');
  $('footerAccountLabel').textContent = p ? 'My account' : 'Create an account';
  if (!p) closeUserMenu();
}

function renderUserMenu() {
  var p = currentProfile();
  if (!p) return;
  var name = profileName(currentUser, p);
  $('userMenuAvatar').textContent = name.charAt(0).toUpperCase();
  $('userMenuName').textContent = name;
  $('userMenuSub').textContent = profileSub(currentUser, p);
  $('userMenuPrefs').innerHTML = prefListHtml(currentPrefs(), true);
}

function openUserMenu() {
  setMega(false);
  setMenu(false);
  renderUserMenu();
  userMenu.classList.remove('hidden');
  accountBtn.setAttribute('aria-expanded', 'true');
  refreshIcons();
}
function closeUserMenu() {
  if (!userMenu || userMenu.classList.contains('hidden')) return;
  userMenu.classList.add('hidden');
  accountBtn.setAttribute('aria-expanded', 'false');
}

// ---- Modal ----
function showAccountError(msg) {
  var el = $('accountError');
  el.textContent = msg || '';
  el.classList.toggle('hidden', !msg);
}

function setAccountMode(m) {
  accountMode = m;
  var signup = m === 'signup';
  $('accountTitle').textContent = signup ? 'Create your account' : 'Sign in to PureMeta';
  $('accountSub').textContent = signup ? 'Start free — no credit card required.' : 'Welcome back. Your profile is saved in this browser.';
  $('accountSubmitLabel').textContent = signup ? 'Create free account' : 'Sign in';
  $('accountTermsWrap').classList.toggle('hidden', !signup);
  $('accountSwitchText').textContent = signup ? 'Already have an account?' : 'New to PureMeta?';
  $('accountSwitch').textContent = signup ? 'Sign in' : 'Create an account';
  $('accountPassword').setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
  showAccountError('');
}

function renderAccount() {
  var p = currentProfile();
  $('accountFormView').classList.toggle('hidden', !!p);
  $('accountProfileView').classList.toggle('hidden', !p);
  if (!p) { setAccountMode(accountMode); return; }
  var name = profileName(currentUser, p);
  $('accountTitle').textContent = 'Your account';
  $('accountSub').textContent = 'Stored only in this browser, on this device.';
  $('accountNameShown').textContent = name;
  $('accountEmailShown').textContent = profileSub(currentUser, p);
  $('accountAvatar').textContent = name.charAt(0).toUpperCase();
  $('accountPrefs').innerHTML = prefListHtml(currentPrefs(), false);
}

function openAccount(trigger) {
  setMenu(false);
  setMega(false);
  closeUserMenu();
  renderAccount();
  openModal('accountModal', trigger);
  if (!currentUser) $('accountEmail').focus();
}

function signIn(key, prefs) {
  currentUser = key;
  storeSet(SESSION_KEY, key);
  if (prefs) applyPrefs(prefs);
  renderAccountButtons();
  renderAccount();
}

function signOut(message) {
  currentUser = null;
  storeSet(SESSION_KEY, null);
  renderAccountButtons();
  renderAccount();
  toast(message || 'Signed out. Your profile stays saved in this browser.', 'ok');
}

accountBtn.addEventListener('click', function (e) {
  if (!currentUser) { openAccount(e.currentTarget); return; }
  userMenu.classList.contains('hidden') ? openUserMenu() : closeUserMenu();
});
$('footerAccountBtn').addEventListener('click', function (e) { openAccount(e.currentTarget); });
$('userMenuManage').addEventListener('click', function () { openAccount(accountBtn); });
$('userMenuSignOut').addEventListener('click', function () { closeUserMenu(); signOut(); accountBtn.focus(); });
document.addEventListener('click', function (e) {
  if (!userMenu.classList.contains('hidden') && !e.target.closest('#userMenu') && !e.target.closest('#accountBtn')) closeUserMenu();
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Escape' && !userMenu.classList.contains('hidden')) { closeUserMenu(); accountBtn.focus(); }
});

$('accountSwitch').addEventListener('click', function () {
  setAccountMode(accountMode === 'signup' ? 'signin' : 'signup');
  $('accountEmail').focus();
});

$('accountPwToggle').addEventListener('click', function () {
  var input = $('accountPassword');
  var show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  this.setAttribute('aria-pressed', show ? 'true' : 'false');
  this.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  this.querySelector('.pw-eye').classList.toggle('hidden', show);
  this.querySelector('.pw-eye-off').classList.toggle('hidden', !show);
});

// Quick auth: instant local profile per provider (no OAuth, no network request)
Array.prototype.forEach.call(document.querySelectorAll('.auth-provider'), function (btn) {
  btn.addEventListener('click', function () {
    var provider = btn.getAttribute('data-provider');
    var key = 'provider:' + provider;
    var all = loadProfiles();
    var existing = all[key];
    if (!existing) {
      all[key] = { kind: provider, name: PROVIDER_LABEL[provider] + ' user', created: new Date().toISOString().slice(0, 10), prefs: currentPrefs() };
      if (!storeSet(PROFILES_KEY, all)) { showAccountError('This browser blocked local storage (private mode?), so the profile could not be saved.'); return; }
    }
    signIn(key, existing ? existing.prefs : null);
    toast((existing ? 'Signed in to your local ' : 'Local ') + PROVIDER_LABEL[provider] + ' profile' + (existing ? '.' : ' created.') +
          ' Saved in this browser only; nothing was sent to ' + PROVIDER_LABEL[provider] + '.', 'ok');
  });
});

$('accountForm').addEventListener('submit', async function (e) {
  e.preventDefault();
  var email = $('accountEmail').value.trim().toLowerCase();
  var password = $('accountPassword').value;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showAccountError('Enter a valid email address.'); return; }
  if (password.length < 8) { showAccountError('Use a password with at least 8 characters.'); return; }
  if (accountMode === 'signup' && !$('accountTerms').checked) { showAccountError('Please accept the Terms & Conditions and Privacy Policy.'); return; }
  if (!window.crypto || !crypto.subtle) { showAccountError('Accounts need a secure page (https:// or localhost).'); return; }
  var submit = $('accountSubmit');
  submit.disabled = true;
  showAccountError('');
  try {
    var all = loadProfiles();
    if (accountMode === 'signup') {
      if (all[email]) { showAccountError('A profile for this email already exists in this browser. Sign in instead.'); return; }
      var salt = crypto.getRandomValues(new Uint8Array(16));
      all[email] = {
        kind: 'email', name: email.split('@')[0], email: email,
        salt: toBase64(salt), iterations: PBKDF2_ITERATIONS,
        hash: await hashPassword(password, salt, PBKDF2_ITERATIONS),
        created: new Date().toISOString().slice(0, 10), prefs: currentPrefs()
      };
      if (!storeSet(PROFILES_KEY, all)) { showAccountError('This browser blocked local storage (private mode?), so the profile could not be saved.'); return; }
      signIn(email, null);
      $('accountTerms').checked = false;
      toast('Account created. Your privacy presets are now remembered on this device.', 'ok');
    } else {
      var prof = all[email];
      if (!prof || !prof.hash) { showAccountError('No profile for this email in this browser. Profiles are stored per device.'); return; }
      var hash = await hashPassword(password, fromBase64(prof.salt), prof.iterations || PBKDF2_ITERATIONS);
      if (hash !== prof.hash) { showAccountError('Wrong password.'); return; }
      signIn(email, prof.prefs);
      toast('Signed in. Your saved presets were restored.', 'ok');
    }
    $('accountPassword').value = '';
  } catch (err) {
    showAccountError('Something went wrong: ' + (err && err.message ? err.message : 'unknown error'));
  } finally {
    submit.disabled = false;
  }
});

$('accountSignOut').addEventListener('click', function () { signOut(); });

$('accountDelete').addEventListener('click', function () {
  if (!currentUser) return;
  var p = currentProfile();
  if (!window.confirm('Delete the local profile "' + profileName(currentUser, p) + '" from this browser?')) return;
  var all = loadProfiles();
  delete all[currentUser];
  storeSet(PROFILES_KEY, all);
  signOut('Local profile deleted from this browser.');
});

function initAccount() {
  var key = storeGet(SESSION_KEY);
  var prof = typeof key === 'string' ? loadProfiles()[key] : null;
  if (prof) { currentUser = key; applyPrefs(prof.prefs); }
  else if (key) storeSet(SESSION_KEY, null);
  renderAccountButtons();
}

initBrush();
renderCompare();
renderFormat();
renderMedia();
initAccount();
refreshIcons();
