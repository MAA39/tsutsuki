-- ツツキ D1スキーマ
--
-- Flueのエージェント状態（会話履歴、usePersistentStateの値）は
-- Durable ObjectのSQLiteに入るため、ここには置かない。
-- ここに置くのはアプリケーションの資産だけ。
-- エージェントを作り直しても消えないことが、この分離の目的である。

CREATE TABLE IF NOT EXISTS reviewed_specs (
  spec_id     TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS hole_candidates (
  candidate_id TEXT PRIMARY KEY,
  spec_id      TEXT NOT NULL REFERENCES reviewed_specs(spec_id),

  -- 走査段階で書き込まれる
  title        TEXT NOT NULL,
  detail       TEXT NOT NULL,
  category     TEXT NOT NULL
    CHECK (category IN (
      'missing-case',        -- 場合分けの抜け
      'ambiguous-term',      -- 語の多義性
      'unstated-assumption', -- 明文化されていない前提
      'conflict',            -- 記述どうしの矛盾
      'unmeasurable'         -- 完了判定ができない
    )),

  -- 精査段階で書き込まれる。走査段階ではNULL
  status       TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  severity     TEXT CHECK (severity IN ('blocker', 'major', 'minor')),
  confidence   INTEGER CHECK (confidence BETWEEN 0 AND 100),
  verdict      TEXT,

  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  judged_at    TEXT
);

-- 精査段階は「未判定の候補を引く」を繰り返すので、その経路に索引を張る
CREATE INDEX IF NOT EXISTS idx_hole_candidates_spec_status
  ON hole_candidates (spec_id, status);
