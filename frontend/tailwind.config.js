/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: { 50: '#eef5ff', 100: '#d9e8ff', 200: '#b7d3ff', 500: '#2563eb', 600: '#1d4fd8', 700: '#1a3fae', 900: '#0f1f4d' },
        ink: { 900: '#0b1530', 800: '#13203f', 700: '#1c2b52' },
        bmtc: { red: '#d7263d', green: '#0f9d58' },
      },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'Noto Sans Kannada', 'sans-serif'] },
      boxShadow: { card: '0 1px 2px rgba(15,31,77,.06), 0 4px 16px rgba(15,31,77,.06)' },
    },
  },
  plugins: [],
}
