import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development, /api calls go to the local Node server (npm run dev starts both).
// In production, set VITE_API_URL to the API Gateway URL from `sam deploy`.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3000' },
  },
});
