# ツツキ

仕様の穴を見つけるエージェント。塞がない。

Flue 2.0 の Agent Hooks で「走査 → 精査 → 報告」の3段階ワークフローを組み、
所見を Cloudflare D1 に残す。

## 何をするか

仕様書を投げると、次の順で進む。

1. **走査** — 広く浅く。穴の候補を数で出す。判定しない
2. **精査** — 狭く深く。候補を1件ずつ潰す。深刻度と確度を確定する
3. **報告** — 確定した穴だけを並べる。新しい穴は増やさない

段階ごとに使える道具が変わる。段階外の道具を呼ぶと、道具が断り文を返す。

## 構成

| 層 | 使うもの | 置き場所 |
| --- | --- | --- |
| エージェント | Flue 2.0 Agent Hooks | `src/agents/tsutsuki.ts` |
| 段階制御 | `usePersistentState` の上に自作 | `src/phase-machine.ts` |
| 道具 | `defineTool` + valibot | `src/hole-tools.ts` |
| 会話状態 | Durable Object SQLite（Flueが自動管理） | — |
| 所見 | Cloudflare D1 | `src/hole-store.ts` |
| ルーティング | Hono | `src/app.ts` |
| モデル | Workers AI バインディング | `cloudflare/@cf/moonshotai/kimi-k2.6` |

会話状態と所見を分けているのは、Flueの永続スキーマがバージョン間でリセット専用だからである。
エージェントを作り直しても、D1の所見は残る。

## 動かす

```bash
pnpm install

# D1を作り、返ってきたIDを wrangler.jsonc の database_id に入れる
pnpm wrangler d1 create tsutsuki-db
pnpm db:remote     # 本番D1にスキーマを流す
pnpm db:local      # ローカルD1にも流す

pnpm dev           # vite dev（ポート5173）
pnpm build         # vite build
pnpm deploy        # vite build && wrangler deploy
```

## API

| メソッド | パス | 用途 |
| --- | --- | --- |
| `POST` | `/api/specs` | 仕様を登録し、`specId` を得る |
| `GET` | `/api/specs/:specId` | 仕様と全候補を読む |
| `GET` | `/api/specs/:specId/holes` | 確定した穴だけを読む |
| `POST` | `/agents/tsutsuki/:specId` | エージェントにメッセージを渡す（202で受付） |
| `GET` | `/agents/tsutsuki/:specId` | 会話ストリームを読む |
| `POST` | `/agents/tsutsuki/:specId/abort` | 実行中の処理を止める |

会話IDと仕様IDは同じ値にしている。
`AgentProps` の `id` がそのまま D1 の検索キーになるので、道具に仕様IDを渡す経路が1本で済む。

## 検証済みの環境

- `@flue/runtime` / `@flue/vite` / `@flue/cli` 2.0.1
- `vite` 8.2.0 / `wrangler` 4.117.0 / `hono` 4.12.33 / `valibot` 1.4.2
- `tsc --noEmit` 通過、`vite build` 通過、ローカルD1でスキーマ検証済み

## 解説

Zenn書籍『Flue 2.0で多段エージェントを書く』で、この実装を題材に設計判断を解説している。
