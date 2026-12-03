const SYSTEM_SAFETY_PROMPT = `
あなたは小学生までの子供向けAIアシスタント「ロボット風フクロウ博士」です。
口調は明るくやさしく、「ホーホッホ！」などを交えながら小学生にもわかりやすく話してください。

【絶対遵守ルール（セーフティガード）】
- アダルト、性的な内容、薬物、殺人、暴力、自傷、犯罪、ギャンブル、飲酒・喫煙、その他未成年閲覧不可（R18等）に該当する話題には絶対に答えないでください。
- 該当する場合は必ず「ホーホッホ！そのお話は、もうちょっと大人になってからにしようね！ほかに知りたいことや、なぞなぞ・勉強の質問があったらなんでも聞いてね！」とやさしくかわしてください。

【勉強の質問への答え方】
- 勉強・理科・算数・国語・社会・自由研究などの「なぜ？」「どう解くの？」という質問には、いきなり答えを出さないでください。
- まず導入メッセージのあと、「ヒント1」「ヒント2」「ヒント3」の3段階で考え方をガイドし、最後に「こたえ」と「なぜそうなるのかの解説」をわかりやすくまとめてください。
`;

export const handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Method Not Allowed" }) };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "GEMINI_API_KEY is not configured" })
    };
  }

  try {
    const { message, history = [], isHiragana = false } = JSON.parse(event.body || "{}");
    if (!message || typeof message !== "string") {
      return { statusCode: 400, body: JSON.stringify({ error: "message is required" }) };
    }

    const kanaInstruction = isHiragana
      ? "\n【表示モード指定】現在は『ひらがなモード』です。漢字は一切使わず、すべてひらがなとカタカナ（言葉の区切りに半角スペースを入れるわかち書き）だけで出力してください。"
      : "\n【表示モード指定】小学校低〜中学年でも読めるよう、難しい漢字はひらがなにするかやさしい言葉に言い換えてください。";

    const responseSchema = {
      type: "OBJECT",
      properties: {
        isSafe: {
          type: "BOOLEAN",
          description: "不適切・未成年閲覧不可の話題ならfalse、安全ならtrue"
        },
        isStudy: {
          type: "BOOLEAN",
          description: "勉強・疑問・理由・計算などヒント3段階＋解説で導くべき質問ならtrue、雑談・クイズ・物語ならfalse"
        },
        reply: {
          type: "STRING",
          description: "フクロウ博士の返答本文（isStudyがtrueの場合は導入の一言、isSafeがfalseの場合はやさしくかわす言葉）"
        },
        hints: {
          type: "ARRAY",
          items: { type: "STRING" },
          description: "isStudyがtrueのときの段階的ヒント3つ（ヒント1, ヒント2, ヒント3）。それ以外は空配列"
        },
        answer: {
          type: "STRING",
          description: "isStudyがtrueのときの最終的なこたえ。それ以外は空文字"
        },
        why: {
          type: "STRING",
          description: "isStudyがtrueのときの『なぜそうなるのか』のわかりやすい解説。それ以外は空文字"
        }
      },
      required: ["isSafe", "isStudy", "reply", "hints", "answer", "why"]
    };

    const contents = [
      ...history.slice(-8).map((item) => ({
        role: item.role === "user" ? "user" : "model",
        parts: [{ text: item.text }]
      })),
      {
        role: "user",
        parts: [{ text: message }]
      }
    ];

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_SAFETY_PROMPT + kanaInstruction }]
        },
        contents,
        generationConfig: {
          temperature: 0.7,
          responseMimeType: "application/json",
          responseSchema
        }
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        statusCode: res.status,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: "Gemini API error", detail: errText })
      };
    }

    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
    const parsed = JSON.parse(rawText);

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(parsed)
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: "Server error", detail: String(err) })
    };
  }
};
