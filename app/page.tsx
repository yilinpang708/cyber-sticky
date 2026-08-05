"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type Task = { id: string; text: string; done: boolean; date: string };
type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: any) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

const STORAGE_KEY = "suishou-tasks-v1";
const dateKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function splitTasks(raw: string) {
  const cleaned = raw
    .replace(/^[嗯啊呃，。\s]+/, "")
    .replace(/(我(今天|现在)?(要|想)?(做|干)的?事情(有|是)?(很多)?|我要做的是)/g, "")
    .replace(/[一二三四五六七八九十0-9]+[、.．](?=\S)/g, "。")
    .replace(/(第一(个)?|第二(个)?|第三(个)?|第四(个)?|第五(个)?)(就是|是)?/g, "。")
    .replace(/(另外|还有|然后|再加一个任务[:：]?)/g, "。")
    .replace(/，(一个是|一个要|还要|再)/g, "。");

  let parts = cleaned.split(/[。；;\n]+/).map((part) => part.trim());
  if (parts.length === 1) {
    parts = cleaned.split(/，(?=(?:一个是|要|去|看|改|写|投|给|把))/).map((part) => part.trim());
  }
  return parts
    .map((part) => part.replace(/^(一个是|一个要|就是|是|要|需要)\s*/, "").replace(/[，,]+$/, "").trim())
    .filter((part) => part.length > 1);
}

function prettyDate() {
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" }).format(new Date());
}

export default function Home() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [draft, setDraft] = useState("");
  const [isListening, setIsListening] = useState(false);
  const [showInput, setShowInput] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [carryover, setCarryover] = useState<Task[]>([]);
  const [question, setQuestion] = useState<string | null>(null);
  const recognition = useRef<SpeechRecognitionLike | null>(null);
  const today = dateKey();

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]") as Task[];
      setTasks(saved);
      setCarryover(saved.filter((task) => task.date < today && !task.done));
    } catch { /* start clean */ }
    setLoaded(true);
  }, [today]);

  useEffect(() => {
    if (loaded) localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
  }, [tasks, loaded]);

  const todayTasks = useMemo(() => tasks.filter((task) => task.date === today), [tasks, today]);
  const openTasks = todayTasks.filter((task) => !task.done);
  const doneTasks = todayTasks.filter((task) => task.done);

  function startListening() {
    setShowInput(true);
    setQuestion(null);
    const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setDraft((value) => value || "当前浏览器不支持语音识别，请直接在这里输入任务。");
      return;
    }
    const instance: SpeechRecognitionLike = new SpeechRecognition();
    let finalText = draft;
    instance.lang = "zh-CN";
    instance.continuous = true;
    instance.interimResults = true;
    instance.onresult = (event: any) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalText += text;
        else interim += text;
      }
      setDraft(finalText + interim);
    };
    instance.onend = () => setIsListening(false);
    instance.onerror = () => setIsListening(false);
    recognition.current = instance;
    instance.start();
    setIsListening(true);
  }

  function stopListening() {
    recognition.current?.stop();
    setIsListening(false);
  }

  function addDraft() {
    const items = splitTasks(draft).filter((text) => !text.includes("当前浏览器不支持"));
    if (!items.length) return;
    setTasks((current) => [...current, ...items.map((text) => ({ id: uid(), text, done: false, date: today }))]);
    const vague = items.find((item) => item.length < 6 || /小工具|那个|这个|处理一下|弄一下/.test(item));
    setQuestion(vague ? `“${vague}”要不要再补充一点？也可以先不管。` : null);
    setDraft("");
    setShowInput(false);
  }

  function toggleTask(id: string) {
    setTasks((current) => current.map((task) => task.id === id ? { ...task, done: !task.done } : task));
  }

  function removeTask(id: string) {
    setTasks((current) => current.filter((task) => task.id !== id));
  }

  function bringForward() {
    const oldIds = new Set(carryover.map((task) => task.id));
    setTasks((current) => current.map((task) => oldIds.has(task.id) ? { ...task, date: today } : task));
    setCarryover([]);
  }

  return (
    <main className="shell">
      <header>
        <div className="brand"><span className="brand-dot" /> 随手记</div>
        <div className="date">{prettyDate()}</div>
      </header>

      <section className="content">
        <div className="title-row">
          <div>
            <p className="eyebrow">TODAY</p>
            <h1>今天要做什么？</h1>
          </div>
          <span className="count">{openTasks.length} 件待完成</span>
        </div>

        {carryover.length > 0 && (
          <div className="carryover">
            <span>昨天还有 {carryover.length} 件事没完成</span>
            <div><button onClick={() => setCarryover([])}>忽略</button><button className="solid-small" onClick={bringForward}>添加到今天</button></div>
          </div>
        )}

        <div className="task-list">
          {openTasks.length === 0 && !showInput && (
            <div className="empty"><span>清单还是空的</span><p>点一下，说出你今天想做的事</p></div>
          )}
          {openTasks.map((task, index) => (
            <div className="task" key={task.id}>
              <button className="check" onClick={() => toggleTask(task.id)} aria-label={`完成${task.text}`} />
              <span className="number">{String(index + 1).padStart(2, "0")}</span>
              <input value={task.text} onChange={(event) => setTasks((current) => current.map((item) => item.id === task.id ? { ...item, text: event.target.value } : item))} aria-label="任务内容" />
              <button className="remove" onClick={() => removeTask(task.id)} aria-label={`删除${task.text}`}>×</button>
            </div>
          ))}
        </div>

        {question && <button className="question" onClick={() => { setDraft(""); setShowInput(true); setQuestion(null); }}>↳ {question}</button>}

        {showInput && (
          <div className={`composer ${isListening ? "listening" : ""}`}>
            <textarea autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="你说的内容会出现在这里，也可以直接输入…" />
            <div className="composer-actions">
              <span>{isListening ? "正在听…" : "说完后确认一下"}</span>
              <div><button onClick={() => { stopListening(); setShowInput(false); setDraft(""); }}>取消</button><button className="confirm" disabled={!draft.trim()} onClick={addDraft}>确认添加</button></div>
            </div>
          </div>
        )}

        <div className="voice-wrap">
          <button className={`voice ${isListening ? "active" : ""}`} onClick={isListening ? stopListening : startListening} aria-label={isListening ? "停止录音" : "开始录音"}>
            <span className="mic"><i /><i /><i /></span>
          </button>
          <p>{isListening ? "再点一下停止" : "点一下，告诉我你要做什么"}</p>
        </div>

        {doneTasks.length > 0 && (
          <details className="completed">
            <summary>已完成 · {doneTasks.length}</summary>
            {doneTasks.map((task) => <div className="done-task" key={task.id}><button className="check checked" onClick={() => toggleTask(task.id)}>✓</button><span>{task.text}</span></div>)}
          </details>
        )}
      </section>
      <footer>内容只保存在这台电脑上</footer>
    </main>
  );
}
