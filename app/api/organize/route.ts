const SYSTEM_PROMPT = `你是一个轻量的中文待办整理助手。

用户会口语化地说出今天要做的事情。请理解语义后整理，而不是照抄原文。

成功标准：
- 去掉“嗯、然后、就是说、我现在”等口头语和重复内容。
- 把一段话拆成彼此独立、可直接执行的任务。
- 用简洁、自然的中文重写；每条最好以动作开头。
- 保留重要对象、日期、数量、版本等事实，不添加用户没说过的事实。
- 如果用户是在补充或修改已有任务，结合现有清单返回最终应新增的任务；不要重复已有任务。
- 只有某个关键信息缺失、确实影响行动时才追问。最多一个问题；不需要则返回 null。
- 不要生成分类、优先级、预计时长或解释。`;

export async function POST(request: Request) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "AI 服务尚未配置" }, { status: 503 });
  }

  try {
    const body = await request.json() as { transcript?: string; existingTasks?: string[] };
    const transcript = body.transcript?.trim();
    if (!transcript) return Response.json({ error: "没有收到内容" }, { status: 400 });

    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || "gpt-5.6-terra",
        instructions: SYSTEM_PROMPT,
        input: `现有的今日任务：\n${(body.existingTasks || []).map((task, i) => `${i + 1}. ${task}`).join("\n") || "（暂无）"}\n\n用户刚刚说：\n${transcript}`,
        text: {
          verbosity: "low",
          format: {
            type: "json_schema",
            name: "organized_tasks",
            strict: true,
            schema: {
              type: "object",
              properties: {
                tasks: { type: "array", items: { type: "string" } },
                followUp: { type: ["string", "null"] },
              },
              required: ["tasks", "followUp"],
              additionalProperties: false,
            },
          },
        },
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      console.error("OpenAI response error", response.status, detail.slice(0, 500));
      return Response.json({ error: "AI 暂时没有整理成功，请再试一次" }, { status: 502 });
    }

    const data = await response.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
    const outputText = data.output_text || data.output?.flatMap((item) => item.content || []).find((item) => item.type === "output_text")?.text;
    if (!outputText) return Response.json({ error: "AI 没有返回有效内容" }, { status: 502 });

    const result = JSON.parse(outputText) as { tasks: string[]; followUp: string | null };
    return Response.json({
      tasks: result.tasks.map((task) => task.trim()).filter(Boolean),
      followUp: result.followUp?.trim() || null,
    });
  } catch (error) {
    console.error("Organize tasks error", error);
    return Response.json({ error: "整理时遇到问题，请再试一次" }, { status: 500 });
  }
}
