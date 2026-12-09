import { defineConfig } from 'vite';

// GitHub Pages のプロジェクトサイト（サブパス）でも動くよう相対パスにする
export default defineConfig({
  base: './',
});
