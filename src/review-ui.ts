/**
 * 確認用の最小UI。
 *
 * ビルドを1つに保つため、Reactもバンドラも挟まず文字列で返す。
 * `@flue/react` の `useFlueAgent({ url })` を使う本格的なUIは別アプリに切り出す。
 */

export function renderReviewPage(): string {
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ツツキ — 仕様の穴を見つける</title>
<style>
  :root { color-scheme: dark; }
  body {
    margin: 0; padding: 2rem 1.25rem; background: #12100e; color: #e8e2d9;
    font-family: ui-sans-serif, system-ui, "Hiragino Sans", sans-serif;
    line-height: 1.7; max-width: 46rem; margin-inline: auto;
  }
  h1 { font-size: 1.35rem; letter-spacing: .04em; margin: 0 0 .25rem; }
  p.lead { color: #9a9187; margin: 0 0 2rem; font-size: .9rem; }
  label { display: block; font-size: .8rem; color: #9a9187; margin: 1rem 0 .35rem; }
  input, textarea {
    width: 100%; box-sizing: border-box; background: #1b1815; color: #e8e2d9;
    border: 1px solid #332e29; border-radius: 6px; padding: .6rem .7rem;
    font: inherit; font-size: .9rem;
  }
  textarea { min-height: 12rem; resize: vertical; }
  button {
    margin-top: 1.25rem; background: #c9683a; color: #12100e; border: 0;
    border-radius: 6px; padding: .6rem 1.4rem; font: inherit; font-weight: 600;
    cursor: pointer;
  }
  button:disabled { opacity: .5; cursor: progress; }
  pre {
    background: #1b1815; border: 1px solid #332e29; border-radius: 6px;
    padding: .9rem; overflow-x: auto; font-size: .82rem; white-space: pre-wrap;
    word-break: break-word; margin-top: 1.5rem;
  }
  code { color: #d9a066; }
</style>
</head>
<body>
  <h1>ツツキ</h1>
  <p class="lead">仕様の穴を見つける。塞がない。走査 → 精査 → 報告 の3段階で進む。</p>

  <label for="title">仕様のタイトル</label>
  <input id="title" placeholder="例: 予約キャンセルの返金仕様">

  <label for="body">仕様本文</label>
  <textarea id="body" placeholder="レビューしたい仕様をそのまま貼る"></textarea>

  <button id="run">レビューを始める</button>

  <pre id="out">まだ実行していない。</pre>

<script type="module">
const out = document.getElementById('out');
const runButton = document.getElementById('run');

runButton.addEventListener('click', async () => {
  const title = document.getElementById('title').value.trim();
  const body = document.getElementById('body').value.trim();
  if (!title || !body) { out.textContent = 'タイトルと本文の両方が要る。'; return; }

  runButton.disabled = true;
  out.textContent = '仕様を登録している…';

  try {
    const created = await fetch('/api/specs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, body }),
    }).then((r) => r.json());

    if (created.error) { out.textContent = 'エラー: ' + created.error; return; }

    out.textContent = 'specId: ' + created.specId + '\\nエージェントを起こしている…\\n\\n';

    // エージェントは202で受け付け、本文はストリームで返る。
    await fetch(created.reviewUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        message: { kind: 'user', body: '次の仕様をレビューして。\\n\\n# ' + title + '\\n\\n' + body },
      }),
    });

    const stream = await fetch(created.reviewUrl, { headers: { accept: 'text/event-stream' } });
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.textContent += decoder.decode(value, { stream: true });
      out.scrollTop = out.scrollHeight;
    }
    out.textContent += '\\n\\n--- 所見は /api/specs/' + created.specId + ' で読める ---';
  } catch (error) {
    out.textContent += '\\n失敗: ' + error;
  } finally {
    runButton.disabled = false;
  }
});
</script>
</body>
</html>`;
}
