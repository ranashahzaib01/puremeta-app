/** Tailwind CSS v3 config for PureMeta.
 *  Replaces the former inline `tailwind.config` that lived in index.html
 *  alongside the cdn.tailwindcss.com script tag.
 *
 *  Build:  npm run build:css   (or `npm run watch:css` while editing)
 *  Output: css/tailwind.css  — committed to the repo, no build step on Vercel.
 */
module.exports = {
  content: [
    './index.html',
    './js/**/*.js'
  ],

  /* Every class in this project is written out in full, either in index.html
   * or as a complete literal string in js/*.js, so `content` above already
   * finds them. These are the utilities that appear ONLY in js/*.js — they
   * are never present in the initial HTML, so they are the ones that would
   * break first if a content path were ever changed. Listed explicitly as
   * insurance. See README-css.md for how this list was derived. */
  safelist: [
    // toast tones (js/app.js: `tones` map in toast())
    'border-amber-200', 'bg-amber-50', 'text-amber-900',
    'bg-rose-100', 'text-rose-900',
    'bg-emerald-100', 'text-emerald-900',
    // metadata pills (js/app.js: `PILL` map)
    'bg-sky-50', 'border-sky-200', 'text-sky-700',
    'text-amber-800', 'text-amber-600',
    // forensic diff sections (js/app.js: `section()` tones)
    'border-rose-100', 'bg-rose-50/50', 'bg-rose-50/60', 'bg-emerald-50/60',
    'bg-violet-50/60', 'text-rose-600', 'decoration-rose-300',
    // batch summary dot (js/app.js: updateSummary)
    'bg-amber-500',
    // file rows / skeletons (js/app.js)
    'animate-pulse', 'hover:border-slate-300', 'hover:shadow-sm',
    'sm:p-3.5', 'gap-3.5', 'break-words', 'last:border-0', 'pb-1.5',
    // proof + inspector layout (js/app.js)
    'grid-cols-[8.5rem_1fr]', 'grid-cols-[1fr_1.3fr]', 'grid-cols-[1fr_1fr_1.3fr]',
    'sm:grid-cols-4', 'sm:w-96', 'max-h-32', 'whitespace-pre-wrap',
    'text-[9px]', 'bg-slate-900', 'bg-black/70', 'w-14', 'mt-px',
    'sm:inline-flex', 'sm:flex-shrink-0', 'cursor-not-allowed',
    // brush editor (js/canvas-pipeline.js)
    'object-cover', 'opacity-100', 'opacity-40', 'rotate-180',
    'translate-y-0', 'bottom-0.5', 'right-0.5', 'contents'
  ],

  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace']
      }
    }
  },

  plugins: []
};
