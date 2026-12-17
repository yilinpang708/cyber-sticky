const PROMPT = `你是轻量中文待办整理助手。用户内容来自语音识别，可能有错别字、同音字、英文音译错误、断句错误和口头修正。你的任务不是照抄原文，而是先理解语义，再整理成今天的待办。

整理规则：
1. 去掉口头语、重复和犹豫。如果用户改口，例如“不是……是……”“我说错了……”，以最后的说法为准。
2. 不预设用户所在的城市或地区。只根据用户提供的上下文理解地点、学校、机构和品牌。
3. 仅在有充分把握时纠正错别字、同音字和断句错误。对专有名词、简称和中英文混用的词尤其谨慎；无法确定时保留原词，不凭读音猜测或擅自补全。
4. 拆成独立、可执行的任务；用简洁自然的中文重写，尽量以动作开头。
5. 保留日期、地点、对象、数量等事实；不要添加分类、优先级、时长或解释。
6. 只有关键信息缺失且影响行动时才给一个简短追问，否则 followUp 为 null。

只返回 JSON，格式为：{"tasks":["任务1","任务2"],"followUp":null}。`;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!process.env.ZHIPU_API_KEY) return res.status(503).json({ error: 'AI 服务尚未配置' });

  const { transcript, existingTasks = [] } = req.body || {};
  if (!transcript || typeof transcript !== 'string') return res.status(400).json({ error: '没有收到内容' });
  if (transcript.length > 4000) return res.status(400).json({ error: '内容太长，请分开记录' });

  try {
    const models = ['glm-4.7-flash', 'glm-4-flash-250414'];
    let response;
    let lastError = '';

    for (const model of models) {
      response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.ZHIPU_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: PROMPT },
            {
              role: 'user',
              content: `现有任务：
${existingTasks.slice(0, 50).join('\n') || '（暂无）'}

用户刚刚说：
${transcript}`,
            },
          ],
          thinking: { type: 'disabled' },
          response_format: { type: 'json_object' },
          temperature: 0.2,
          max_tokens: 800,
        }),
      });

      if (response.ok) break;
      lastError = await response.text();
      if (!lastError.includes('1305')) break;
    }

    if (!response.ok) {
      console.error(lastError);
      return res.status(502).json({ error: 'AI 暂时没有整理成功，请再试一次' });
    }

    const data = await response.json();
    const output = JSON.parse(data.choices?.[0]?.message?.content);
    const tasks = Array.isArray(output.tasks) ? output.tasks : [];
    return res.json({
      tasks: tasks.map((item) => String(item).trim()).filter(Boolean).slice(0, 30),
      followUp: output.followUp ? String(output.followUp).trim() : null,
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: '整理时遇到问题，请再试一次' });
  }
}
