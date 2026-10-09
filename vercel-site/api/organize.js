const PROMPT = `你是轻量中文待办整理助手。用户内容来自语音识别，可能有错别字、同音字、英文音译错误、断句错误和口头修正。你的任务不是照抄原文，而是先理解语义，再整理成今天的待办。

用户常在香港生活/办事，默认优先按香港语境理解地点、学校、机构和消费品牌；不要无根据改成内地城市或其他地点。

整理规则：
1. 去掉口头语、重复、犹豫和自我修正，例如“不是……是……”“我说错了……”要以用户最后修正为准。
2. 纠正明显的语音识别错误和同音误识别。结合上下文、地点、常识和前后词判断。
3. 对英文品牌、银行卡、App、地名、学校名要特别谨慎：语音识别常把英文词识别成相近英文词。不要为了通顺随便换成另一个英文单词。
4. 如果用户说“chill信用卡 / Chill信用卡”，必须保留为“Chill 信用卡”，不要改成“chef信用卡 / Chef 信用卡”。
5. “港中文”指“香港中文大学”，常用简称为“港中文 / CUHK”；如果用户说“去港中文参观图书馆”，应整理为“去香港中文大学参观图书馆”，不要改成广州。
6. 香港常见地点/机构优先修正：中环、中银大厦、香港中文大学、港中文、CUHK、港大、科大、旺角、尖沙咀、铜锣湾、湾仔、金钟、沙田。
7. 只有在语义上有较高把握时才修正；如果无法判断，不要编造事实，保留用户原词或用较中性的写法。
8. 拆成独立、可执行的任务；用简洁自然的中文重写，尽量以动作开头。
9. 保留日期、地点、对象、数量等事实；不要添加分类、优先级、时长或解释。
10. 只有关键信息缺失且影响行动时才给一个简短追问，否则 followUp 为 null。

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
