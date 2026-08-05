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
  const [isOrganizing, setIsOrganizing] = useState(false);
  const [organizeError, setOrganizeError] = useState<string | null>(null);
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
    setOrganizeError(null);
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

  async function addDraft() {
    const transcript = draft.trim();
    if (!transcript || transcript.includes("当前浏览器不支持语音识别")) return;
    setIsOrganizing(true);
    setOrganizeError(null);
    try {
      const response = await fetch("/api/organize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transcript, existingTasks: openTasks.map((task) => task.text) }),
      });
      const result = await response.json() as { tasks?: string[]; followUp?: string | null; error?: string };
      if (!response.ok || !result.tasks) throw new Error(result.error || "AI 暂时没有整理成功");
      setTasks((current) => [...current, ...result.tasks!.map((text) => ({ id: uid(), text, done: false, date: today }))]);
      setQuestion(result.followUp || null);
      setDraft("");
      setShowInput(false);
    } catch (error) {
      setOrganizeError(error instanceof Error ? error.message : "AI 暂时没有整理成功");
    } finally {
      setIsOrganizing(false);
    }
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

        {question && <button className="question" onClick={() => { setDraft(""); setShowInput(true); setQuestion(null); }}>↳ AI 想确认：{question}</button>}

        {showInput && (
          <div className={`composer ${isListening ? "listening" : ""}`}>
            <textarea autoFocus value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="你说的内容会出现在这里，也可以直接输入…" />
            <div className="composer-actions">
              <span>{isListening ? "正在听…" : isOrganizing ? "AI 正在整理…" : organizeError || "AI 会帮你整理成清单"}</span>
              <div><button disabled={isOrganizing} onClick={() => { stopListening(); setShowInput(false); setDraft(""); setOrganizeError(null); }}>取消</button><button className="confirm" disabled={!draft.trim() || isOrganizing} onClick={addDraft}>{isOrganizing ? "整理中…" : "AI 整理"}</button></div>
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
