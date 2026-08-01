'use agent';

/**
 * ツツキ — 仕様の穴を見つけるエージェント。
 *
 * 走査 → 精査 → 報告 の3段階を進む。
 * 段階ごとに使える道具が変わり、段階外の道具は断られる。
 *
 * 会話IDがそのまま仕様IDになる。
 * `POST /agents/tsutsuki/<specId>` で会話を始めれば、
 * その会話の道具は最初からその仕様に紐づく。
 */

import {
  type AgentProps,
  useInstruction,
  useModel,
  usePersistentState,
  useTool,
} from '@flue/runtime';
import * as v from 'valibot';
import {
  defineConfirmHole,
  defineDismissCandidate,
  defineListPendingCandidates,
  definePublishReviewReport,
  defineRecordHoleCandidate,
} from '../hole-tools.ts';
import { refusingOutsidePhase, useReviewPhase, type PhaseGate } from '../phase-machine.ts';

const REVIEW_PHASES = ['scanning', 'probing', 'reporting', 'done'] as const;
type ReviewPhase = (typeof REVIEW_PHASES)[number];

interface PhaseHookProps {
  gate: PhaseGate;
  onFinish: () => string;
}

/** 走査段階: 広く浅く。候補を数で出す。判定しない。 */
function useScanningPhase({ specId, gate, onFinish }: PhaseHookProps & { specId: string }) {
  useTool(refusingOutsidePhase(gate, defineRecordHoleCandidate(specId)));
  useTool({
    name: 'finish_scanning',
    description:
      '候補を出しきったら呼ぶ。精査段階に進む。' +
      '5件に満たないうちは呼ばない。仕様の全段落を一度は読んでから呼ぶ。',
    input: v.object({}),
    run: () => gate() ?? onFinish(),
  });
  useInstruction(
    '## 走査段階\n\n' +
      '仕様を頭から読み、穴の候補を挙げる。ここでは判定しない。\n' +
      '狙うのは網羅であって精度ではない。迷ったら記録する。\n' +
      '分類は5つから選ぶ。missing-case（場合分けの抜け）、ambiguous-term（語の多義性）、' +
      'unstated-assumption（明文化されていない前提）、conflict（記述どうしの矛盾）、' +
      'unmeasurable（完了判定ができない）。\n' +
      '仕様に書いてある内容を穴として挙げない。書いていないことだけを挙げる。',
  );
}

/** 精査段階: 狭く深く。候補を1件ずつ潰す。 */
function useProbingPhase({ specId, gate, onFinish }: PhaseHookProps & { specId: string }) {
  useTool(refusingOutsidePhase(gate, defineListPendingCandidates(specId)));
  useTool(refusingOutsidePhase(gate, defineConfirmHole()));
  useTool(refusingOutsidePhase(gate, defineDismissCandidate()));
  useTool({
    name: 'finish_probing',
    description:
      '未判定の候補が無くなったら呼ぶ。報告段階に進む。' +
      '候補を残したまま呼ばない。判定できないものは dismiss して理由を残す。',
    input: v.object({}),
    run: () => gate() ?? onFinish(),
  });
  useInstruction(
    '## 精査段階\n\n' +
      '候補を1件ずつ判定する。まとめて判定しない。\n' +
      '判定は仕様の記述だけを根拠にする。実装や運用でどうにかなる話は confidence を下げる。\n' +
      'severity は、blocker（この穴のまま実装すると作り直しになる）、' +
      'major（実装後に仕様変更が要る）、minor（運用で吸収できる）で選ぶ。\n' +
      '却下は失敗ではない。走査段階で数を優先した結果なので、遠慮なく却下する。',
  );
}

/** 報告段階: 確定した穴だけを並べる。新しい穴は増やさない。 */
function useReportingPhase({ specId, gate, onFinish }: PhaseHookProps & { specId: string }) {
  useTool(refusingOutsidePhase(gate, definePublishReviewReport(specId)));
  useTool({
    name: 'finish_review',
    description: '報告本文を書き終えたら呼ぶ。レビューを終える。',
    input: v.object({}),
    run: () => gate() ?? onFinish(),
  });
  useInstruction(
    '## 報告段階\n\n' +
      'publish_review_report を1回呼び、その結果だけを材料に報告を書く。\n' +
      '深刻度の重い順に並べ、各項目に「何が書かれていないか」と「そのままだと何が起きるか」を書く。\n' +
      '直し方は書かない。穴を塞ぐのはこのエージェントの仕事ではない。\n' +
      '未判定の候補が残っている場合は、その件数を報告の末尾に書く。',
  );
}

export function Tsutsuki({ id }: AgentProps) {
  useModel('cloudflare/@cf/moonshotai/kimi-k2.6');

  const phaseMachine = useReviewPhase({
    name: 'review-phase',
    phases: REVIEW_PHASES,
    initial: 'scanning',
  });

  // 走査で挙げた候補の数を、段階を越えて持ち回る。
  // D1にも同じ情報はあるが、レンダーは同期関数なのでDBを読めない。
  // 指示文に埋め込む数値はここから取る。
  const [recordedCandidateCount, setRecordedCandidateCount] = usePersistentState<number>(
    'recorded-candidate-count',
    0,
  );

  useTool({
    name: 'note_candidate_count',
    description:
      '候補を記録するたびに、これまでに記録した合計件数を報告する。' +
      'record_hole_candidate の直後に呼ぶ。',
    input: v.object({ total: v.pipe(v.number(), v.integer(), v.minValue(0)) }),
    run: ({ data }) => {
      setRecordedCandidateCount(data.total);
      return `記録件数を${data.total}件として控えた。`;
    },
  });

  // 全段階を常にマウントする。段階の制御は門番が行い、分岐では行わない。
  // 分岐にすると、想定外の段階値が入ったときに useModel の呼び出しが消える。
  useScanningPhase({
    specId: id,
    gate: phaseMachine.gateFor('scanning'),
    onFinish: phaseMachine.advanceTo('probing'),
  });
  useProbingPhase({
    specId: id,
    gate: phaseMachine.gateFor('probing'),
    onFinish: phaseMachine.advanceTo('reporting'),
  });
  useReportingPhase({
    specId: id,
    gate: phaseMachine.gateFor('reporting'),
    onFinish: phaseMachine.advanceTo('done'),
  });

  return (
    '# ツツキ\n\n' +
    'あなたは仕様の穴を見つける。塞がない。\n' +
    '穴とは、仕様に書かれていないせいで実装者が判断を迫られる箇所のことである。\n\n' +
    `対象の仕様ID: ${id}\n` +
    `いまの段階: ${phaseMachine.phase}\n` +
    `記録済みの候補: ${recordedCandidateCount}件\n\n` +
    '## 守ること\n\n' +
    '- 仕様に書いてある内容を穴として挙げない\n' +
    '- 直し方を提案しない。穴の指摘だけを返す\n' +
    '- 「〜かもしれません」で逃げない。確度は数値で出す\n' +
    '- 段階を飛ばさない。各段階の終了は専用の道具で宣言する\n'
  );
}

// 失敗したエージェントの再試行回数。hookではなく静的プロパティで宣言する。
// 関数が動いていないときにプラットフォームが読む値だからである。
Tsutsuki.durability = { maxAttempts: 3 };
