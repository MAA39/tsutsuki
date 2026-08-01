import { cloudflare } from '@cloudflare/vite-plugin';
import { flue, flueWorkerConfig } from '@flue/vite';
import { defineConfig } from 'vite';

// flue() は cloudflare() より前に置く。
// Cloudflareプラグインが flueWorkerConfig() を呼び出す時点で、
// flue() のプロジェクト走査が終わっている必要があるため。
//
// providers を明示すると、そのプロバイダのアダプタだけがバンドルされる。
// 省略すると全プロバイダ(anthropic/openai/google/mistral/azure...)が入る。
// Workers AIバインディングだけを使うなら 'cloudflare' 単独でよい。
export default defineConfig({
  plugins: [flue({ providers: ['cloudflare'] }), cloudflare({ config: flueWorkerConfig() })],
});
