import typography from '@tailwindcss/typography';

// Design tokens live as CSS variables in src/index.css; these aliases let views
// use them as utilities (bg-surface, text-muted, border-hairline, ...) instead
// of hard-coding Tailwind slate/blue shades.
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        canvas: 'var(--bg)',
        surface: { DEFAULT: 'var(--surface)', 2: 'var(--surface-2)' },
        hairline: { DEFAULT: 'var(--border)', strong: 'var(--border-strong)' },
        ink: { DEFAULT: 'var(--text)', 2: 'var(--text-2)', muted: 'var(--text-muted)' },
        accent: { DEFAULT: 'var(--accent)', hover: 'var(--accent-hover)' },
      },
    },
  },
  plugins: [typography],
};
