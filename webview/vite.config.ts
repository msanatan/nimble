import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
	root: __dirname,
	plugins: [react()],
	build: {
		outDir: 'dist',
		emptyOutDir: true,
		rollupOptions: {
			input: resolve(__dirname, 'index.html'),
			output: {
				entryFileNames: 'assets/index.js',
				assetFileNames: 'assets/[name].[ext]',
			},
		},
	},
});
