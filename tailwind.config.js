/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}", // Added this to scan the src folder
    "./src/App.tsx"              // Added this to scan your new.tsx file
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}