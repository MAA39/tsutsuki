/**
 * ルート定義。
 *
 * Flue 2.0では自動マウントが廃止されたので、エージェントも自分で mount する。
 * `createAgentRouter(Tsutsuki)` が返すのはただのHonoルータで、
 * マウント先のパスは自由に決められる。
 *
 * ここで組むルートは3種類:
 *   /agents/tsutsuki/*   エージェント本体（Durable Object内で動く）
 *   /api/*               D1への読み書き（Workerのアイソレート内で動く）
 *   /                    確認用のUI
 */

import { createAgentRouter } from '@flue/runtime/routing';
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { Tsutsuki } from './agents/tsutsuki.ts';
import {
  findReviewedSpec,
  insertReviewedSpec,
  listHoleCandidates,
  listConfirmedHoles,
} from './hole-store.ts';
import { renderReviewPage } from './review-ui.ts';

interface TsutsukiEnv {
  DB: D1Database;
}

function reviewDatabase(): D1Database {
  return (env as unknown as TsutsukiEnv).DB;
}

const app = new Hono();

app.get('/health', (c) => c.json({ ok: true, at: new Date().toISOString() }));

/**
 * レビュー対象の仕様を登録する。
 * 返るspecIdは、そのままエージェントの会話IDとして使う。
 */
app.post('/api/specs', async (c) => {
  const submitted = await c.req.json<{ title?: string; body?: string }>();
  const title = submitted.title?.trim();
  const body = submitted.body?.trim();

  if (!title || !body) {
    return c.json({ error: 'title と body は必須' }, 400);
  }
  if (body.length > 40_000) {
    return c.json({ error: 'body が長すぎる（上限40000文字）' }, 413);
  }

  const specId = `spec-${crypto.randomUUID().slice(0, 8)}`;
  await insertReviewedSpec(reviewDatabase(), { specId, title, body });

  return c.json({
    specId,
    // エージェントを起こすときに叩くURL
    reviewUrl: `/agents/tsutsuki/${specId}`,
  }, 201);
});

/** 仕様と、その仕様に対する所見をまとめて返す。 */
app.get('/api/specs/:specId', async (c) => {
  const specId = c.req.param('specId');
  const spec = await findReviewedSpec(reviewDatabase(), specId);
  if (spec === null) return c.json({ error: 'not found' }, 404);

  const candidates = await listHoleCandidates(reviewDatabase(), specId);
  return c.json({ spec, candidates });
});

/** 確定した穴だけを返す。ミハリ側（穴を塞ぐ工程）に渡す想定の形。 */
app.get('/api/specs/:specId/holes', async (c) => {
  const specId = c.req.param('specId');
  const confirmedHoles = await listConfirmedHoles(reviewDatabase(), specId);
  return c.json({ specId, holes: confirmedHoles });
});

app.get('/', (c) => c.html(renderReviewPage()));

/**
 * エージェントのHTTP面。マウント先からの相対で次のルートが生える:
 *   POST /:id        メッセージ投入（202で受け付け）
 *   GET  /:id        会話ストリーム
 *   POST /:id/abort  実行中の中断
 */
app.route('/agents/tsutsuki', createAgentRouter(Tsutsuki));

export default app;
