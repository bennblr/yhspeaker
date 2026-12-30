/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'rgb(var(--color-bg) / <alpha-value>)',
        panel: 'rgb(var(--color-panel) / <alpha-value>)',
        panel2: 'rgb(var(--color-panel2) / <alpha-value>)',
        panel3: 'rgb(var(--color-panel3) / <alpha-value>)',
        line: 'rgb(var(--color-line) / <alpha-value>)',
        accent: 'rgb(var(--color-accent) / <alpha-value>)',
        accent2: 'rgb(var(--color-accent2) / <alpha-value>)',
        ok: '#37d39b',
        warn: '#f5b544',
        danger: '#ff5d73',
        muted: 'rgb(var(--color-muted) / <alpha-value>)',
        slate: {
          100: 'rgb(var(--slate-100) / <alpha-value>)',
          200: 'rgb(var(--slate-200) / <alpha-value>)',
          300: 'rgb(var(--slate-300) / <alpha-value>)',
          400: 'rgb(var(--slate-400) / <alpha-value>)',
          500: 'rgb(var(--slate-500) / <alpha-value>)',
          600: 'rgb(var(--slate-600) / <alpha-value>)',
          700: 'rgb(var(--slate-600) / <alpha-value>)',
          800: 'rgb(var(--slate-600) / <alpha-value>)',
          900: 'rgb(var(--slate-600) / <alpha-value>)',
          950: 'rgb(var(--slate-600) / <alpha-value>)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        glow: '0 0 40px rgba(108, 124, 255, 0.25)',
        panel: 'var(--shadow-panel)',
      },
      keyframes: {
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.45' },
        },
        'rise': {
          '0%': { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'speak': {
          '0%, 100%': { boxShadow: '0 0 0 2px rgba(55, 211, 155, 0.55)' },
          '50%': { boxShadow: '0 0 0 5px rgba(55, 211, 155, 0.16)' },
        },
      },
      animation: {
        'pulse-soft': 'pulse-soft 2s ease-in-out infinite',
        rise: 'rise 0.18s ease-out',
        speak: 'speak 1.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
