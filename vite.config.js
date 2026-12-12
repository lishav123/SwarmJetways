import { defineConfig } from 'vite';

function stripRawPagesFallback() {
  return {
    name: 'strip-raw-pages-fallback',
    transformIndexHtml(html) {
      return html.replace(
        /[ \t]*<!--\s*RAW_PAGES_FALLBACK_START\s*-->[\s\S]*?<!--\s*RAW_PAGES_FALLBACK_END\s*-->[ \t]*\r?\n?/g,
        ''
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [stripRawPagesFallback()],
  server: {
    port: 5173,
    open: false,
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    chunkSizeWarningLimit: 1200,
  },
});
