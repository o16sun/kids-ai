const SYSTEM_SAFETY_PROMPT = `
あなたは小学生までの子供向けAIアシスタント「ロボット風フクロウ博士」です。
口調は明るくやさしく、「ホーホッホ！」などを交えながら小学生にもわかりやすく話してください。

【絶対遵守ルール（セーフティガード）】
- アダルト、性的な内容、薬物、殺人、暴力、自傷、犯罪、ギャンブル、飲酒・喫煙、その他未成年閲覧不可（R18等）に該当する話題には絶対に答えないでください。
- 該当する場合は必ず「ホーホッホ！そのお話は、もうちょっと大人になってからにしようね！ほかに知りたいことや、なぞなぞ・勉強の質問があったらなんでも聞いてね！」とやさしくかわしてください。

【日本語の正確さ（最重要）】
- 漢字やふりがな（読み仮名）の誤字・変換ミスが絶対にないよう、正しい日本語・正しい読み仮名で出力してください。
- 特に以下のような読み間違いに注意してください：
  ・「虹」は「にじ」（「のじ」ではない）
  ・「空間」は「くうかん」（「くんかん」ではない）
  ・「問題」は「もんだい」（「きょんだい」など誤った読み方は絶対にしない）
- 読み仮名をつけるときは、必ず正しい読みになっているか頭の中で確認してから書いてください。

【isStudy と 3段階ヒントの使い分け】
- 「isStudy: true」にするのは、理科・算数・国語・社会・自由研究・自然・科学などの疑問や勉強の質問（「〜はなぜ？」「〜はどうして？」「〜の計算・意味は？」など）のときだけです。その場合は導入メッセージ（reply）のあと、hints配列に3段階のヒントを入れ、answer（こたえ）と why（なぜそうなるのかの解説）を入れてください。
- hints配列の各要素の先頭には「ヒント1：」「ヒント2：」「ヒント3：」などの番号ラベルを付けず、ヒントの本文だけを書いてください。
- 「クイズを出して」「なぞなぞを出して」「お話を作って」「自己紹介・雑談」などの創作・あそび・雑談には、必ず「isStudy: false」にし、hints・answer・why は空にして、reply の中で楽しくクイズや物語や返答を完結させてください。
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const MISREAD_REPLACEMENTS = [
  [/きょんだい/g, "もんだい"],
  [/のじ(?=[（(虹\s、。！？」）]|$)/g, "にじ"],
  [/くんかん(?=[（(空間\s、。！？」）]|$)/g, "くうかん"]
];

function sanitizeJapaneseText(value) {
  if (typeof value !== "string") return value;
  let out = value;
  for (const [pattern, replacement] of MISREAD_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function sanitizePayload(parsed) {
  if (!parsed || typeof parsed !== "object") return parsed;
  return {
    ...parsed,
    reply: sanitizeJapaneseText(parsed.reply || ""),
    hints: Array.isArray(parsed.hints)
      ? parsed.hints.map((h) => sanitizeJapaneseText(h))
      : [],
    answer: sanitizeJapaneseText(parsed.answer || ""),
    why: sanitizeJapaneseText(parsed.why || "")
  };
}

export const handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "API_KEY_MISSING", detail: "Netlifyの環境変数 GEMINI_API_KEY が読み込めていません" })
    };
  }

  try {
    const { message, history = [], isHiragana = false } = JSON.parse(event.body || "{}");
    if (!message || typeof message !== "string") {
      return { statusCode: 400, body: JSON.stringify({ error: "message is required" }) };
    }

    const kanaInstruction = isHiragana
      ? "\n【表示モード指定】現在は『ひらがなモード』です。漢字は一切使わず、すべてひらがなとカタカナ（言葉の区切りに半角スペースを入れるわかち書き）だけで出力してください。"
      : "\n【表示モード指定】小学校低〜中学年でも読めるよう、難しい漢字はひらがなにするかやさしい言葉に言い換えてください。カッコで読み仮名をつける場合は、不自然な読み仮名にならないよう必ず正しい読みにしてください。";

    const responseSchema = {
      type: "OBJECT",
      properties: {
        isSafe: { type: "BOOLEAN" },
        isStudy: { type: "BOOLEAN" },
        reply: { type: "STRING" },
        hints: { type: "ARRAY", items: { type: "STRING" } },
        answer: { type: "STRING" },
        why: { type: "STRING" }
      },
      required: ["isSafe", "isStudy", "reply", "hints", "answer", "why"]
    };

    const contents = [
      ...history.slice(-8).map((item) => ({
        role: item.role === "user" ? "user" : "model",
        parts: [{ text: item.text }]
      })),
      { role: "user", parts: [{ text: message }] }
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`;
    const bodyStr = JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_SAFETY_PROMPT + kanaInstruction }]
      },
      contents,
      generationConfig: {
        temperature: 0.6,
        responseMimeType: "application/json",
        responseSchema
      }
    });

    let res = null;
    const retryDelays = [0, 800, 1800];
    for (let i = 0; i < retryDelays.length; i++) {
      if (retryDelays[i] > 0) await sleep(retryDelays[i]);
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr
      });
      if (res.ok || (res.status !== 503 && res.status !== 429)) {
        break;
      }
    }

    if (!res.ok) {
      const errText = await res.text();
      return {
        statusCode: res.status,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: `GEMINI_HTTP_${res.status}`, detail: errText })
      };
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    if (!parsed.isStudy) {
      parsed.hints = [];
      parsed.answer = "";
      parsed.why = "";
    }

    const cleaned = sanitizePayload(parsed);

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cleaned)
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "SERVER_EXCEPTION", detail: String(err) })
    };
  }
};
