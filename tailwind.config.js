/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        elev: 'var(--bg-elev)',
        surface: 'var(--surface)',
        'surface-strong': 'var(--surface-strong)',
        line: 'var(--line)',
        ink: 'var(--ink)',
        dim: 'var(--ink-dim)',
        faint: 'var(--ink-faint)',
        accent: 'var(--accent)',
        'accent-2': 'var(--accent-2)',
      },
      fontFamily: {
        sans: ['Inter Variable', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      borderRadius: { xl2: '1.25rem', '3xl': '1.75rem' },
      boxShadow: {
        glass: '0 20px 60px -20px rgba(0,0,0,0.65), inset 0 1px 0 0 rgba(255,255,255,0.08)',
        art: '0 24px 60px -24px rgba(0,0,0,0.8)',
        bar: '0 -20px 50px -30px rgba(0,0,0,0.9)',
      },
      keyframes: {
        'fade-up': { from: { opacity: '0', transform: 'translateY(10px)' }, to: { opacity: '1', transform: 'none' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'scale-in': { from: { opacity: '0', transform: 'scale(.96)' }, to: { opacity: '1', transform: 'none' } },
        'sheet-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        'spin-slow': { to: { transform: 'rotate(360deg)' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
        eq: { '0%,100%': { transform: 'scaleY(.35)' }, '50%': { transform: 'scaleY(1)' } },
        drift: { '0%,100%': { transform: 'translate3d(0,0,0) scale(1)' }, '50%': { transform: 'translate3d(4%, -6%, 0) scale(1.12)' } },
      },
      animation: {
        'fade-up': 'fade-up .45s cubic-bezier(.22,1,.36,1) both',
        'fade-in': 'fade-in .3s ease both',
        'scale-in': 'scale-in .22s cubic-bezier(.22,1,.36,1) both',
        'sheet-up': 'sheet-up .38s cubic-bezier(.22,1,.36,1) both',
        'spin-slow': 'spin-slow 12s linear infinite',
        drift: 'drift 18s ease-in-out infinite',
        eq: 'eq .9s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
