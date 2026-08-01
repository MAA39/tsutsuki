/**
 * D1アクセス層。
 *
 * SQLはこのファイルにだけ置く。
 * 道具（hole-tools.ts）とHTTPルート（app.ts）は、ここが公開する関数だけを呼ぶ。
 *
 * 命名の約束:
 * - 動詞は対象を消さない。`get` `save` ではなく `findReviewedSpec` `insertHoleCandidate`
 * - 返り値の意味を名前に入れる。`markCandidateConfirmed` は「更新できたか」を返す
 */

/** 穴の分類。自由記述にすると集計できないので5つに固定する。 */
export type HoleCategory =
  | 'missing-case'
  | 'ambiguous-term'
  | 'unstated-assumption'
  | 'conflict'
  | 'unmeasurable';

export type HoleSeverity = 'blocker' | 'major' | 'minor';

export type CandidateStatus = 'pending' | 'confirmed' | 'dismissed';

export interface ReviewedSpec {
  specId: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface HoleCandidate {
  candidateId: string;
  specId: string;
  title: string;
  detail: string;
  category: HoleCategory;
  status: CandidateStatus;
  severity: HoleSeverity | null;
  confidence: number | null;
  verdict: string | null;
  createdAt: string;
  judgedAt: string | null;
}

/** D1の行はsnake_case、アプリはcamelCase。変換はこの一箇所に閉じる。 */
interface HoleCandidateRow {
  candidate_id: string;
  spec_id: string;
  title: string;
  detail: string;
  category: HoleCategory;
  status: CandidateStatus;
  severity: HoleSeverity | null;
  confidence: number | null;
  verdict: string | null;
  created_at: string;
  judged_at: string | null;
}

function toHoleCandidate(row: HoleCandidateRow): HoleCandidate {
  return {
    candidateId: row.candidate_id,
    specId: row.spec_id,
    title: row.title,
    detail: row.detail,
    category: row.category,
    status: row.status,
    severity: row.severity,
    confidence: row.confidence,
    verdict: row.verdict,
    createdAt: row.created_at,
    judgedAt: row.judged_at,
  };
}

/** レビュー対象の仕様を1件登録する。同じspecIdがあれば上書きしない。 */
export async function insertReviewedSpec(
  d1: D1Database,
  spec: { specId: string; title: string; body: string },
): Promise<void> {
  await d1
    .prepare(
      `INSERT INTO reviewed_specs (spec_id, title, body)
       VALUES (?1, ?2, ?3)
       ON CONFLICT (spec_id) DO NOTHING`,
    )
    .bind(spec.specId, spec.title, spec.body)
    .run();
}

/** 仕様を1件引く。無ければnull。 */
export async function findReviewedSpec(
  d1: D1Database,
  specId: string,
): Promise<ReviewedSpec | null> {
  const row = await d1
    .prepare(`SELECT spec_id, title, body, created_at FROM reviewed_specs WHERE spec_id = ?1`)
    .bind(specId)
    .first<{ spec_id: string; title: string; body: string; created_at: string }>();

  if (row === null) return null;
  return { specId: row.spec_id, title: row.title, body: row.body, createdAt: row.created_at };
}

/** 穴の候補を1件足す。採番したcandidateIdを返す。 */
export async function insertHoleCandidate(
  d1: D1Database,
  candidate: { specId: string; title: string; detail: string; category: HoleCategory },
): Promise<string> {
  const candidateId = crypto.randomUUID();
  await d1
    .prepare(
      `INSERT INTO hole_candidates (candidate_id, spec_id, title, detail, category)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
    .bind(candidateId, candidate.specId, candidate.title, candidate.detail, candidate.category)
    .run();
  return candidateId;
}

/** その仕様の候補を全部、登録順に引く。 */
export async function listHoleCandidates(
  d1: D1Database,
  specId: string,
): Promise<HoleCandidate[]> {
  const { results } = await d1
    .prepare(`SELECT * FROM hole_candidates WHERE spec_id = ?1 ORDER BY created_at ASC`)
    .bind(specId)
    .all<HoleCandidateRow>();
  return results.map(toHoleCandidate);
}

/** まだ判定していない候補だけを引く。精査段階が繰り返し呼ぶ。 */
export async function listPendingHoleCandidates(
  d1: D1Database,
  specId: string,
): Promise<HoleCandidate[]> {
  const { results } = await d1
    .prepare(
      `SELECT * FROM hole_candidates
       WHERE spec_id = ?1 AND status = 'pending'
       ORDER BY created_at ASC`,
    )
    .bind(specId)
    .all<HoleCandidateRow>();
  return results.map(toHoleCandidate);
}

/** 確定した穴だけを、深刻度の重い順に引く。報告段階が呼ぶ。 */
export async function listConfirmedHoles(
  d1: D1Database,
  specId: string,
): Promise<HoleCandidate[]> {
  const { results } = await d1
    .prepare(
      `SELECT * FROM hole_candidates
       WHERE spec_id = ?1 AND status = 'confirmed'
       ORDER BY CASE severity
                  WHEN 'blocker' THEN 0
                  WHEN 'major'   THEN 1
                  ELSE 2
                END,
                confidence DESC`,
    )
    .bind(specId)
    .all<HoleCandidateRow>();
  return results.map(toHoleCandidate);
}

/** 未判定の候補数。精査を終えてよいかの判断に使う。 */
export async function countPendingHoleCandidates(
  d1: D1Database,
  specId: string,
): Promise<number> {
  const row = await d1
    .prepare(
      `SELECT COUNT(*) AS pending_count FROM hole_candidates
       WHERE spec_id = ?1 AND status = 'pending'`,
    )
    .bind(specId)
    .first<{ pending_count: number }>();
  return row?.pending_count ?? 0;
}

/**
 * 候補を確定穴に昇格する。
 * 既に判定済みの候補は更新しない。更新できたかを返す。
 */
export async function markCandidateConfirmed(
  d1: D1Database,
  judgement: {
    candidateId: string;
    severity: HoleSeverity;
    confidence: number;
    verdict: string;
  },
): Promise<boolean> {
  const { meta } = await d1
    .prepare(
      `UPDATE hole_candidates
          SET status = 'confirmed', severity = ?2, confidence = ?3, verdict = ?4,
              judged_at = datetime('now')
        WHERE candidate_id = ?1 AND status = 'pending'`,
    )
    .bind(judgement.candidateId, judgement.severity, judgement.confidence, judgement.verdict)
    .run();
  return meta.changes > 0;
}

/**
 * 候補を却下する。
 * 既に判定済みの候補は更新しない。更新できたかを返す。
 */
export async function markCandidateDismissed(
  d1: D1Database,
  judgement: { candidateId: string; verdict: string },
): Promise<boolean> {
  const { meta } = await d1
    .prepare(
      `UPDATE hole_candidates
          SET status = 'dismissed', verdict = ?2, judged_at = datetime('now')
        WHERE candidate_id = ?1 AND status = 'pending'`,
    )
    .bind(judgement.candidateId, judgement.verdict)
    .run();
  return meta.changes > 0;
}
