/** @type {import('tailwindcss').Config} */
const defaultTheme = require("tailwindcss/defaultTheme"); // Importa las fuentes predeterminadas

module.exports = {
  // RUTA CRÍTICA: Tailwind escaneará todos los archivos HTML en la carpeta 'templates'
  content: ["./templates/**/*.html", "./static/**/*.js"],
  theme: {
    extend: {
      // 🚨 CRÍTICO: Sobrescribe la fuente 'sans' para usar Inter
      fontFamily: {
        // Agrega 'Inter' al inicio de la pila de fuentes sans-serif
        sans: ["Inter", ...defaultTheme.fontFamily.sans],
      },
    },
  },
  plugins: [],
};
