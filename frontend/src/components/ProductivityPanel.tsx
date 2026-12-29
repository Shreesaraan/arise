"use client";

import { useEffect, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { AuthHydration } from "@/lib/api";
import { getCachedData } from "@/lib/cache";
import {
  BookItem,
  ProductivityData,
  TodoTaskItem,
  addBook,
  addTodoTask,
  deleteBook,
  deleteFocusSession,
  deleteTodoTask,
  fetchProductivity,
  logFocusSession,
  setBookStatus,
  setTodoStatus,
  updateBookPage,
} from "@/lib/modulesApi";
import { useConfirm } from "./ConfirmDialog";

interface ProductivityPanelProps {
  accessToken: string;
  onHydrationSync: (h: AuthHydration) => void;
}

const PRESETS = [
  { label: "25m Sprint", minutes: 25 },
  { label: "50m Deep Work", minutes: 50 },
  { label: "90m Extended", minutes: 90 },
];

export default function ProductivityPanel({
  accessToken,
  onHydrationSync,
}: ProductivityPanelProps) {
  const confirm = useConfirm();
  const [data, setData] = useState<ProductivityData | null>(() =>
    getCachedData<ProductivityData>(accessToken, "productivity")
  );
  const [section, setSection] = useState<"focus" | "todo" | "books">("focus");

  // Focus timer
  const [presetMinutes, setPresetMinutes] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [taskTitle, setTaskTitle] = useState("Deep Work & System Build");
  const [category, setCategory] = useState("Deep Work");
  const [showAllSessions, setShowAllSessions] = useState(false);

  // To-Do
  const [todoTab, setTodoTab] = useState<TodoTaskItem["status"]>("todo");
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const [todoTitle, setTodoTitle] = useState("");
  const [todoPriority, setTodoPriority] = useState<"Low" | "Medium" | "High">("Medium");
  const [todoDue, setTodoDue] = useState("Today");

  // Books
  const [bookTab, setBookTab] = useState<BookItem["status"]>("reading");
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookTitle, setBookTitle] = useState("");
  const [bookAuthor, setBookAuthor] = useState("");
  const [bookPages, setBookPages] = useState("250");

  async function refresh() {
    const res = await fetchProductivity(accessToken);
    setData(res);
    onHydrationSync(res.hydration);
  }

  useEffect(() => {
    refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          logFocusSession(accessToken, {
            task_title: taskTitle.trim() || "Focus Session",
            category,
            duration_min: presetMinutes,
          }).then((next) => {
            setData(next);
            onHydrationSync(next.hydration);
          });
          return presetMinutes * 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running, presetMinutes, taskTitle, category, accessToken, onHydrationSync]);

  if (!data) {
    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-sm text-slate-500 dark:border-slate-800 dark:bg-[#0b1120]">
        Loading Productivity...
      </div>
    );
  }

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;
  const totalTodayMin = data.sessions.reduce((s, r) => s + r.duration_min, 0);

  return (
    <div className="space-y-5">
      <div>
        <p className="font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Execution &amp; Learning
        </p>
        <h2 className="text-xl font-semibold text-slate-900 dark:text-white">
          Productivity
        </h2>
      </div>

      {/* Primary Section Toggle */}
      <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
        {(
          [
            { id: "focus", label: "Focus" },
            { id: "todo", label: "To-Do" },
            { id: "books", label: "Books" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`cursor-pointer rounded-lg px-4 py-1.5 text-xs font-medium transition ${
              section === t.id
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* SECTION 1: FOCUS TIMER */}
      {section === "focus" && (
        <div className="grid gap-5 lg:grid-cols-12">
          <section className="space-y-4 rounded-2xl border border-slate-200/80 bg-white p-5 dark:border-slate-800 dark:bg-[#0b1120] lg:col-span-6">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.minutes}
                  type="button"
                  onClick={() => {
                    setRunning(false);
                    setPresetMinutes(p.minutes);
                    setSecondsLeft(p.minutes * 60);
                  }}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium ${
                    presetMinutes === p.minutes
                      ? "bg-sky-600 text-white"
                      : "border border-slate-200 dark:border-slate-800"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="py-4 text-center">
              <p className="font-mono text-5xl font-bold tracking-tight text-slate-900 dark:text-white">
                {String(mins).padStart(2, "0")}:{String(secs).padStart(2, "0")}
              </p>
              <p className="mt-1 text-xs text-slate-500">Logged today: {totalTodayMin} min</p>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Focus target"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <option>Deep Work</option>
                <option>Coding</option>
                <option>Study</option>
                <option>Reading</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setRunning((r) => !r)}
                className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-xs font-semibold text-white"
              >
                {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {running ? "Pause" : "Start"}
              </button>
              <button
                type="button"
                onClick={async () => {
                  setRunning(false);
                  const elapsed = Math.max(
                    5,
                    Math.round((presetMinutes * 60 - secondsLeft) / 60) || presetMinutes
                  );
                  const next = await logFocusSession(accessToken, {
                    task_title: taskTitle.trim() || "Focus Session",
                    category,
                    duration_min: elapsed,
                  });
                  setData(next);
                  onHydrationSync(next.hydration);
                  setSecondsLeft(presetMinutes * 60);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-600 dark:text-emerald-300"
              >
                <Check className="h-4 w-4" /> Log Session
              </button>
              <button
                type="button"
                onClick={() => {
                  setRunning(false);
                  setSecondsLeft(presetMinutes * 60);
                }}
                className="cursor-pointer rounded-xl border border-slate-200 px-3 py-2.5 text-xs dark:border-slate-800"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          </section>

          <section className="arise-glass rounded-2xl p-5 lg:col-span-6">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                Recent Focus Sessions ({data.sessions.length})
              </h3>
              <span className="font-mono text-[11px] text-slate-500">
                Showing {Math.min(showAllSessions ? data.sessions.length : 6, data.sessions.length)} of {data.sessions.length}
              </span>
            </div>
            <div className="space-y-2">
              {(showAllSessions ? data.sessions : data.sessions.slice(0, 6)).map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-xl border border-slate-200/70 bg-slate-50/70 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900/50"
                >
                  <div>
                    <p className="font-medium text-slate-900 dark:text-white">{s.task_title}</p>
                    <p className="text-[11px] text-slate-500">
                      {s.category} · {s.duration_min}m
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await confirm({
                        title: "Delete focus session?",
                        message: `Remove "${s.task_title}" (${s.duration_min}m) and revert its XP?`,
                        confirmLabel: "Delete",
                      });
                      if (!ok) return;
                      const next = await deleteFocusSession(accessToken, s.id);
                      setData(next);
                      onHydrationSync(next.hydration);
                    }}
                    className="cursor-pointer text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              {data.sessions.length === 0 && (
                <p className="text-xs text-slate-500">No focus blocks logged yet.</p>
              )}
            </div>
            {data.sessions.length > 6 && (
              <button
                type="button"
                onClick={() => setShowAllSessions((v) => !v)}
                className="mt-3 inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-slate-200 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900"
              >
                {showAllSessions ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" /> Show Less
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" /> View More ({data.sessions.length - 6} more)
                  </>
                )}
              </button>
            )}
          </section>
        </div>
      )}

      {/* SECTION 2: TO-DO (Add Task button sits BETWEEN main toggle and status toggle) */}
      {section === "todo" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setTodoModalOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Task
            </button>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
            {(
              [
                { id: "todo", label: "To-Do" },
                { id: "in_progress", label: "In Progress" },
                { id: "completed", label: "Completed" },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setTodoTab(st.id)}
                className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium ${
                  todoTab === st.id
                    ? "bg-sky-600 text-white"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {st.label} ({data.todos.filter((t) => t.status === st.id).length})
              </button>
            ))}
          </div>

          <div className="space-y-2">
            {data.todos
              .filter((t) => t.status === todoTab)
              .map((t) => (
                <div
                  key={t.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#0b1120]"
                >
                  <div>
                    <p className="text-sm font-medium text-slate-900 dark:text-white">{t.title}</p>
                    <p className="text-xs text-slate-500">
                      {t.priority} · Due {t.due_label}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <select
                      value={t.status}
                      onChange={async (e) => {
                        const newStatus = e.target.value as TodoTaskItem["status"];
                        const prev = data;
                        if (prev) {
                          setData({
                            ...prev,
                            todos: prev.todos.map((item) =>
                              item.id === t.id ? { ...item, status: newStatus } : item
                            ),
                          });
                        }
                        try {
                          const next = await setTodoStatus(accessToken, t.id, newStatus);
                          setData(next);
                          onHydrationSync(next.hydration);
                        } catch {
                          if (prev) setData(prev);
                        }
                      }}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <option value="todo">To-Do</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await confirm({
                          title: "Delete task?",
                          message: `Delete "${t.title}" from your To-Do list?`,
                          confirmLabel: "Delete",
                        });
                        if (!ok) return;
                        setData(await deleteTodoTask(accessToken, t.id));
                      }}
                      className="cursor-pointer text-slate-400 hover:text-rose-500"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* SECTION 3: BOOKS (Add Book button sits BETWEEN main toggle and status toggle) */}
      {section === "books" && (
        <div className="space-y-4">
          <div>
            <button
              type="button"
              onClick={() => setBookModalOpen(true)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> Add Book
            </button>
          </div>

          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-[#0b1120]">
            {(
              [
                { id: "reading", label: "Reading" },
                { id: "yet_to_read", label: "Yet to Read" },
                { id: "completed", label: "Completed" },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setBookTab(st.id)}
                className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-xs font-medium ${
                  bookTab === st.id
                    ? "bg-sky-600 text-white"
                    : "text-slate-500 dark:text-slate-400"
                }`}
              >
                {st.label} ({data.books.filter((b) => b.status === st.id).length})
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {data.books
              .filter((b) => b.status === bookTab)
              .map((b) => {
                const pct = Math.min(100, Math.round((b.current_page / b.total_pages) * 100));
                return (
                  <div
                    key={b.id}
                    className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-[#0b1120]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        <BookOpen className="mt-0.5 h-4 w-4 text-sky-500" />
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
                            {b.title}
                          </h4>
                          <p className="text-xs text-slate-500">{b.author}</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await confirm({
                            title: "Remove book?",
                            message: `Remove "${b.title}" from your reading list?`,
                            confirmLabel: "Delete",
                          });
                          if (!ok) return;
                          setData(await deleteBook(accessToken, b.id));
                        }}
                        className="cursor-pointer text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>

                    <div>
                      <div className="mb-1 flex justify-between font-mono text-[11px] text-slate-500">
                        <span>
                          Page {b.current_page} / {b.total_pages}
                        </span>
                        <span>{pct}%</span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div className="h-full rounded-full bg-sky-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-xs">
                      <input
                        type="number"
                        min={0}
                        max={b.total_pages}
                        defaultValue={b.current_page}
                        onBlur={async (e) => {
                          const next = await updateBookPage(
                            accessToken,
                            b.id,
                            Number(e.target.value) || 0
                          );
                          setData(next);
                          onHydrationSync(next.hydration);
                        }}
                        className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900"
                      />
                      {b.status !== "completed" && (
                        <button
                          type="button"
                          onClick={async () => {
                            const next = await setBookStatus(accessToken, b.id, "completed");
                            setData(next);
                            onHydrationSync(next.hydration);
                          }}
                          className="ml-auto cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white"
                        >
                          Mark as Finished
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Add Task Modal */}
      {todoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!todoTitle.trim()) return;
              const next = await addTodoTask(accessToken, {
                title: todoTitle.trim(),
                priority: todoPriority,
                due_label: todoDue,
              });
              setData(next);
              setTodoTitle("");
              setTodoModalOpen(false);
            }}
            className="w-full max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">Add Task</h4>
              <button type="button" onClick={() => setTodoModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="Task title"
              value={todoTitle}
              onChange={(e) => setTodoTitle(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <div className="grid grid-cols-2 gap-2 text-xs">
              <select
                value={todoPriority}
                onChange={(e) => setTodoPriority(e.target.value as "Low" | "Medium" | "High")}
                className="rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              >
                <option>Low</option>
                <option>Medium</option>
                <option>High</option>
              </select>
              <input
                type="text"
                value={todoDue}
                onChange={(e) => setTodoDue(e.target.value)}
                className="rounded-xl border px-2.5 py-2 dark:border-slate-800 dark:bg-slate-900"
              />
            </div>
            <button type="submit" className="w-full cursor-pointer rounded-xl bg-sky-600 py-2 text-xs font-semibold text-white">
              Create Task
            </button>
          </form>
        </div>
      )}

      {/* Add Book Modal */}
      {bookModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!bookTitle.trim() || !bookAuthor.trim()) return;
              const next = await addBook(accessToken, {
                title: bookTitle.trim(),
                author: bookAuthor.trim(),
                total_pages: Number(bookPages) || 200,
              });
              setData(next);
              setBookTitle("");
              setBookAuthor("");
              setBookModalOpen(false);
            }}
            className="w-full max-w-sm space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-800 dark:bg-[#0b1120]"
          >
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold">Add Book</h4>
              <button type="button" onClick={() => setBookModalOpen(false)} className="cursor-pointer text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              required
              placeholder="Book Name"
              value={bookTitle}
              onChange={(e) => setBookTitle(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <input
              type="text"
              required
              placeholder="Author Name"
              value={bookAuthor}
              onChange={(e) => setBookAuthor(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <input
              type="number"
              required
              min={1}
              placeholder="Number of Pages"
              value={bookPages}
              onChange={(e) => setBookPages(e.target.value)}
              className="w-full rounded-xl border px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <button type="submit" className="w-full cursor-pointer rounded-xl bg-sky-600 py-2 text-xs font-semibold text-white">
              Save Book
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
