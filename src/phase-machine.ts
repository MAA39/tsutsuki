/**
 * 段階機械。
 *
 * Flueには段階（フェーズ）の枠組みが無い。
 * `usePersistentState` と `useInstruction` の2つの公開hookだけで組み立てる。
 *
 * 設計判断: 段階を分岐（`if (phase === 'x') useTool(...)`）で表さず、
 * 全段階の道具を常にマウントして、道具側で断る。
 *
 * ランタイムが不変を強制するのは `useDataWriter` の名前だけなので、分岐でも動く。
 * 門番を採る理由は、段階の値が想定外になったときに `useModel` の呼び出しが
 * 消えないこと。分岐で書くと、どの枝にも当たらない値が入った瞬間に
 * 「モデル未宣言」でレンダーごと失敗する。
 */

import type { ToolDefinition, ToolInputSchema } from '@flue/runtime';
import { useInstruction, usePersistentState } from '@flue/runtime';

/** 段階外の呼び出しに返す断り文。通してよいときは null。 */
export type PhaseGate = () => string | null;

export interface ReviewPhaseMachine<TPhase extends string> {
  /** このレンダー時点の段階。 */
  phase: TPhase;
  /** 指定段階でなければ断り文を返す門番を作る。 */
  gateFor: (target: TPhase) => PhaseGate;
  /** 指定段階へ進み、遷移を告げる文を返す。道具の run から呼ぶ。 */
  advanceTo: (target: TPhase) => () => string;
}

/**
 * 段階を永続化し、門番と遷移関数を返す。
 *
 * 段階の値は `usePersistentState` に載るので、会話をまたいで残る。
 * レンダー中に setter を呼ぶと例外になるため、遷移は必ず道具の run から行う。
 */
export function useReviewPhase<TPhase extends string>(options: {
  name: string;
  phases: readonly TPhase[];
  initial: TPhase;
}): ReviewPhaseMachine<TPhase> {
  const [phase, setPhase] = usePersistentState<TPhase>(options.name, options.initial);

  // 永続値は誰も検証してくれない。段階名を変えた後の古い値をここで弾く。
  const isKnownPhase = options.phases.includes(phase);
  const currentPhase = isKnownPhase ? phase : options.initial;

  useInstruction(
    `あなたは段階のあるレビューを進める。段階は ${options.phases.join(' → ')} の順で、逆行しない。\n` +
      `いまの段階は道具の実行結果で知らされる。段階外の道具を呼ぶと断られる。`,
  );

  return {
    phase: currentPhase,
    gateFor:
      (target: TPhase): PhaseGate =>
      () =>
        currentPhase === target
          ? null
          : `断った。その道具は「${target}」段階のもので、いまは「${currentPhase}」段階にいる。`,
    advanceTo: (target: TPhase) => (): string => {
      setPhase(target);
      return `「${target}」段階に進んだ。`;
    },
  };
}

/**
 * 道具を門番で包む。
 *
 * 包まれた道具は段階外でもモデルから見えている。
 * 見えたまま断ることで、モデルは「まだ早い」を学習できる。
 * 見せない設計にすると、モデルは道具の不在を理由なく推測することになる。
 */
export function refusingOutsidePhase<TInput extends ToolInputSchema | undefined>(
  gate: PhaseGate,
  tool: ToolDefinition<TInput, undefined>,
): ToolDefinition<TInput, undefined> {
  return {
    ...tool,
    run: (context) => gate() ?? tool.run(context),
  };
}
