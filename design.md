# Design: TechniConnect

The locked system. Every Hallmark run reads this first and pages share it. Change it on purpose; the file is the rule.

## System
- Genre: editorial
- Shape of the first page: Photographic (`/`); every other route is an app screen
- Theme: brand (by request): the CIT-U maroon, gold and cream, kept from the school
- Axes: light/high-contrast-serif/chromatic-maroon · posture: full palette (field deep maroon, signal maroon, seal gold, link teal)

## Tokens
`public/css/tokens.css` is the source of truth. The roles:
```css
:root {
  --color-paper: oklch(97.1% 0.009 84.6);  --color-paper-2: oklch(94.6% 0.016 82);  --color-paper-3: oklch(91.6% 0.022 82);
  --color-ink: oklch(23.5% 0.02 18.6);  --color-ink-2: oklch(38% 0.02 18);  --color-muted: oklch(50.6% 0.018 17.8);  --color-rule: oklch(89.2% 0.027 82.4);
  --color-accent: oklch(37.6% 0.137 24.1);  --color-accent-ink: oklch(98.6% 0.014 84.6);  --color-focus: oklch(44.7% 0.064 201);
  --color-field: oklch(22.7% 0.081 22.5);  --color-seal: oklch(73.5% 0.146 84.3);  --color-link: oklch(44.7% 0.064 201);
  --font-display: "Fraunces", Georgia, serif;  --font-body: "Inter", ui-sans-serif, system-ui, sans-serif;  --font-outlier: var(--font-body);
  --radius-card: 12px;  --radius-input: 8px;  --radius-pill: 999px;  --rule-hair: 1px;  --shadow-card: 0 1px 2px oklch(20% 0.01 22 / 0.06);
}
```
The spacing scale, the type scale, the easings and the durations are the scaffold's and live in `tokens.css`. App screens add `class="app"` on `<body>`, which sets a fixed 1.2 type scale and 40px controls.

## Controls
- Primary: maroon fill (`.button.primary`) · 8px radius · 48px on `/`, 40px on app screens; one per screen
- Secondary: maroon outline (`.button.secondary`), ghost is text only; same radius and height
- Focus: a 2px teal ring on paper, gold on the maroon field, instant

## Signature
- The gear medallion (`.medallion`) carries every batch year; the verified seal (`.seal`) is one icon and one word, always the same
- Photographs only on `/` and the sign-in asides; app screens lead with the work, no banners

## Motion
- Character: calm; no reveal on load; the two campus videos loop slowed, pause on hover, focus and the button, and stop under reduced motion.

## Words
- No small-caps labels over headings, no dot-joined meta, no em or en dashes, sentence-case labels and table heads.

## Exports
`public/css/tokens.css` in this project. Tailwind, DTCG or shadcn blocks are added here on request.
