import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['tools/qa/*.qa.ts'], environment: 'node' } });
