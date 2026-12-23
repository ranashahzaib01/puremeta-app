# CSS build

PureMeta is a static site deployed to Vercel with **no build step**. The Tailwind
stylesheet is generated locally and committed.

## Files

| File | Committed | What it is |
|---|---|---|
| `build/tailwind.input.css` | yes | the three `@tailwind` directives |
| `tailwind.config.js` | yes | content paths, safelist, Inter font stack |
| `css/tailwind.css` | **yes** | generated, minified — this is what the site serves |
| `css/styles.css` | yes | hand-written component + mobile CSS |
| `node_modules/` | no | gitignored |

## Rebuild

```
npm install        # first time only
npm run build:css  # writes css/tailwind.css
npm run watch:css  # rebuild on change while developing
```

**Rebuild after adding or changing any Tailwind class** in `index.html` or
`js/*.js`, then commit `css/tailwind.css`. Forgetting this is the one way to
ship a missing style.

## Load order matters

```html
<link rel="stylesheet" href="css/tailwind.css" />
<link rel="stylesheet" href="css/styles.css" />
```

`styles.css` must stay **after** `tailwind.css`. Note this is the opposite of
the old CDN setup: the CDN injected its `<style>` into `<head>` at runtime, so
utilities used to win ties against `styles.css`. Now `styles.css` wins ties.

Three places relied on the old order and are handled explicitly in `styles.css`:

- `.avatar-dot:not(.hidden)` and `[data-lucide]:not(.hidden)` — so the `.hidden`
  utility still hides them. A blanket `.hidden { display: none !important }`
  would break `#toolsToggle`, which is `class="hidden md:inline-flex"`.
- `.auth-input.pr-12` — restores the right padding that clears the show/hide
  button on the secret field.
- `.nav-pill` no longer sets `box-shadow`; the element's `shadow-xl` utility
  has always provided it.

## Safelist

Every class in this project is written out in full — either in `index.html` or
as a complete literal string in `js/*.js` — so the `content` globs find them
all. Nothing is assembled from fragments at runtime (no `'bg-' + colour`, no
`` `text-${size}` ``, no computed `classList.add`). Verified by scanning all
four JS files.

The `safelist` in `tailwind.config.js` nonetheless pins the ~50 utilities that
appear **only** in `js/*.js` and never in the initial HTML, since those are the
ones that would break first if a content path were ever changed.
