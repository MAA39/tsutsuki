/**
 * エージェントが呼ぶ道具。
 *
 * Flue 2.0では `ctx.env` が廃止されたので、D1へは `cloudflare:workers` の
 * `env` から到達する。仕様IDは会話IDと同じ値なので、エージェント本体が
 * `AgentProps` から受け取ってここに渡す。
 *
 * 道具の名前はモデルが読む。動詞から始め、何が起きるかを名前で言い切る。
 * 説明文には「いつ呼ぶか」だけでなく「いつ呼ばないか」も書く。
 * 呼ばない条件を書かないと、モデルは全部の道具を試そうとする。
 */

import { env } from 'cloudflare:workers';
import { defineTool } from '@flue/runtime';
import * as v from 'valibot';
import {
  countPendingHoleCandidates,
  insertHoleCandidate,
  listConfirmedHoles,
  listPendingHoleCandidates,
  markCandidateConfirmed,
  markCandidateDismissed,
} from './hole-store.ts';

interface TsutsukiEnv {
  DB: D1Database;
}

function reviewDatabase(): D1Database {
  return (env as unknown as TsutsukiEnv).DB;
}

const holeCategorySchema = v.picklist([
  'missing-case',
  'ambiguous-term',
  'unstated-assumption',
  'conflict',
  'unmeasurable',
]);

const holeSeveritySchema = v.picklist(['blocker', 'major', 'minor']);

const nonEmptyText = v.pipe(v.string(), v.minLength(1));

// ─── 走査段階 ───────────────────────────────────────────────────────────

/** 候補を1件記録する。走査段階でだけ意味を持つ。 */
export function defineRecordHoleCandidate(specId: string) {
  return defineTool({
    name: 'record_hole_candidate',
    description:
      '仕様の穴の候補を1件記録する。走査段階では判定せず、候補を数で出すことだけを狙う。' +
      '確信が持てない気づきも記録してよい。却下は次の段階で行う。' +
      '同じ趣旨の候補を2度記録しない。',
    input: v.object({
      title: v.pipe(nonEmptyText, v.maxLength(80)),
      detail: v.pipe(nonEmptyText, v.maxLength(600)),
      category: holeCategorySchema,
    }),
    run: async ({ data }) => {
      const candidateId = await insertHoleCandidate(reviewDatabase(), {
        specId,
        title: data.title,
        detail: data.detail,
        category: data.category,
      });
      return `候補を記録した (${candidateId}) / 分類: ${data.category} / ${data.title}`;
    },
  });
}

// ─── 精査段階 ───────────────────────────────────────────────────────────

/** 未判定の候補を読み出す。精査段階の起点になる。 */
export function defineListPendingCandidates(specId: string) {
  return defineTool({
    name: 'list_pending_candidates',
    description:
      'まだ判定していない候補を読み出す。精査段階の最初に1回呼び、' +
      '判定を進めたあと残りを確かめるときにもう一度呼ぶ。',
    input: v.object({}),
    run: async () => {
      const pendingCandidates = await listPendingHoleCandidates(reviewDatabase(), specId);
      if (pendingCandidates.length === 0) return '未判定の候補は無い。';
      return pendingCandidates
        .map((c) => `- ${c.candidateId} [${c.category}] ${c.title}\n  ${c.detail}`)
        .join('\n');
    },
  });
}

/** 候補を確定穴に昇格する。深刻度と確度が要る。 */
export function defineConfirmHole() {
  return defineTool({
    name: 'confirm_hole',
    description:
      '候補を確定した穴として登録する。仕様の記述だけを根拠にして、' +
      '実装で埋まる可能性があるものは confidence を下げる。' +
      '仕様の外の事情で解決するものは confirm ではなく dismiss を使う。',
    input: v.object({
      candidateId: nonEmptyText,
      severity: holeSeveritySchema,
      confidence: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(100)),
      verdict: v.pipe(nonEmptyText, v.maxLength(400)),
    }),
    run: async ({ data }) => {
      const wasUpdated = await markCandidateConfirmed(reviewDatabase(), {
        candidateId: data.candidateId,
        severity: data.severity,
        confidence: data.confidence,
        verdict: data.verdict,
      });
      return wasUpdated
        ? `確定した (${data.candidateId}) / ${data.severity} / 確度${data.confidence}`
        : `更新できなかった (${data.candidateId})。IDが違うか、既に判定済み。`;
    },
  });
}

/** 候補を却下する。理由が要る。 */
export function defineDismissCandidate() {
  return defineTool({
    name: 'dismiss_candidate',
    description:
      '候補を却下する。仕様を読み直した結果すでに書かれていた場合、' +
      'または仕様の責務の外だと判断した場合に使う。理由は後から読む人のために書く。',
    input: v.object({
      candidateId: nonEmptyText,
      verdict: v.pipe(nonEmptyText, v.maxLength(400)),
    }),
    run: async ({ data }) => {
      const wasUpdated = await markCandidateDismissed(reviewDatabase(), {
        candidateId: data.candidateId,
        verdict: data.verdict,
      });
      return wasUpdated
        ? `却下した (${data.candidateId})`
        : `更新できなかった (${data.candidateId})。IDが違うか、既に判定済み。`;
    },
  });
}

// ─── 報告段階 ───────────────────────────────────────────────────────────

/** 確定穴を読み出して報告の材料を返す。新しい穴は増やさない。 */
export function definePublishReviewReport(specId: string) {
  return defineTool({
    name: 'publish_review_report',
    description:
      '確定した穴を読み出して報告の材料にする。報告段階で1回だけ呼ぶ。' +
      'ここで新しい穴を足すことはできない。足りないと思ったら、そのことを報告に書く。',
    input: v.object({}),
    run: async () => {
      const confirmedHoles = await listConfirmedHoles(reviewDatabase(), specId);
      const pendingCount = await countPendingHoleCandidates(reviewDatabase(), specId);
      if (confirmedHoles.length === 0) {
        return `確定した穴は無い。未判定の候補が${pendingCount}件残っている。`;
      }
      const holeLines = confirmedHoles
        .map(
          (h) =>
            `- [${h.severity}] (${h.category}, 確度${h.confidence}) ${h.title}\n` +
            `  所見: ${h.detail}\n  判定: ${h.verdict}`,
        )
        .join('\n');
      return `確定${confirmedHoles.length}件 / 未判定${pendingCount}件\n${holeLines}`;
    },
  });
}
