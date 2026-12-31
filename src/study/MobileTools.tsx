import { Questions } from "./Questions";
import type { ReferenceChange } from "./ReferenceShelf";
import type { Mark, MarkImageChange, QA } from "./data";
import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  ArrowLeft,
  ChevronRight,
  ChevronLeft,
  BookOpen,
  FilePlus2,
  ClipboardPaste,
  PencilLine,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { Book, uid, all, save } from "./data";
import { engine, Paper } from "./Paper";
import { Marks } from "./Marks";
import { BookmarkBar, type BookmarkHandle } from "./BookmarkBar";
import "./mobileStudy.css";

type Register = (fn: (() => boolean) | null) => void;
type Mode = "library" | "paste" | "rename" | "delete" | "reader" | "tools";
export default function MobileTools({
  register,
  peer,
  connected,
}: {
  register: Register;
  peer: string;
  connected: boolean;
}) {
  const [chat, showChat] = useState(false),
    [selected, pick] = useState<Mark>();
  const [target, reveal] = useState<{ id: string }>();
  useEffect(() => { if (!chat) reveal(undefined); }, [chat]);
  const [mode, set] = useState<Mode>("tools"),
    [id, I] = useState(""),
    [books, B] = useState<Book[]>([]);
  const [error, E] = useState(""),
    [busy, W] = useState(false),
    [query, Q] = useState("");
  const store = useRef<Book[]>([]);
  const imageWrites = useRef(new Map<string, Promise<void>>());
  const bookmarkBar = useRef<BookmarkHandle>(null);
  const reader = useRef<HTMLDivElement>(null),
    loaded = useRef(false),
    file = useRef<HTMLInputElement>(null);
  const book = books.find((d) => d.id === id);
  const update = (list: Book[]) => {
    store.current = list;
    B(list);
  };
  const fail = (e: unknown) => E(String(e));
  useEffect(() => {
    all().then(update).catch(fail);
  }, []);
  const back = useCallback(() => {
    const viewer = document.querySelector<HTMLDialogElement>("dialog.mark-viewer[open]");
    if (viewer) {
      viewer.close();
      return true;
    }
    const references = document.querySelector<HTMLDialogElement>("dialog.ref-dialog[open]");
    if (references) {
      references.close();
      return true;
    }
    const bookmarks = document.querySelector<HTMLDialogElement>("dialog.bm-dialog[open]");
    if (bookmarks) {
      bookmarks.close();
      return true;
    }
    if (document.querySelector(".studyMark")) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      return true;
    }
    if (chat && !book?.chatOnly) {
      showChat(false);
      pick(undefined);
      return true;
    }
    if (mode === "tools") return false;
    set(mode === "library" ? "tools" : "library");
    E("");
    return true;
  }, [mode, chat, book?.chatOnly]);
  useEffect(() => {
    register(back);
    return () => register(null);
  }, [back, register]);
  function change(
    key: string,
    delta: Partial<Book>,
    refs?: ReferenceChange,
    images?: MarkImageChange,
  ): Promise<void> | undefined {
    // A scroll write must not commit an optimistic image ID if the Blob write fails.
    const writing = imageWrites.current.get(key);
    if (writing) {
      const resume = () => change(key, delta, refs, images);
      return writing.then(resume, delta.marks ? undefined : resume);
    }
    const old = store.current.find((x) => x.id === key);
    if (!old) return;
    const next = { ...old, ...delta };
    update(store.current.map((x) => (x.id === key ? next : x)));
    const request = save(next, undefined, false, refs, images);
    if (images) {
      imageWrites.current.set(key, request);
      const done = () => imageWrites.current.delete(key);
      request.then(done, done);
    }
    request.catch((e) => {
      if ((delta.readerBookmarks || delta.marks || refs) && store.current.includes(next)) {
        update(store.current.map((x) => x === next ? old : x));
      }
      E("未能保存到本机，" + String(e));
    });
    return request;
  }
  function changeQA(edit: (items: QA[]) => QA[]): Promise<void> | undefined {
    const writing = imageWrites.current.get(id);
    if (writing) {
      const next = () => changeQA(edit);
      return writing.then(next, next);
    }
    const current = store.current.find(x => x.id === id);
    if (!current) return;
    const qa = edit(current.qa || []);
    return change(id, {
      qa,
      ...(current.chatOnly && current.name === "新对话" && qa.length
        ? { name: qa[0].q.slice(0, 38) } : {}),
    });
  }
  function open(b: Book) {
    showChat(false);
    pick(undefined);
    I(b.id);
    set("reader");
    loaded.current = false;
    Q("");
    E("");
    void change(b.id, { time: Date.now() });
  }
  async function add(
    name: string,
    text: string,
    pdf?: ArrayBuffer,
    total = 1,
    chatOnly = false,
    importing = false,
  ) {
    if (!chatOnly && !pdf && !text.trim()) throw Error("没有可阅读的文字");
    const attach = mode === "reader" && book?.chatOnly && importing;
    if (
      attach &&
      store.current.find((x) => x.id === book?.id)?.qa?.some((n) => n.pending)
    )
      throw Error("请在回答完成后再导入");
    const b: Book = {
      id: attach ? book!.id : uid(),
      qa: attach ? book!.qa : undefined,
      bookmarks: attach ? book!.bookmarks : undefined,
      libraries: attach ? book!.libraries : undefined,
      chatOnly,
      name: name.trim() || "未命名资料",
      text,
      total,
      page: 1,
      top: 0,
      left: 0,
      zoom: 1,
      marks: [],
      time: Date.now(),
    };
    await save(b, pdf);
    update([b, ...store.current.filter((x) => x.id !== b.id)]);
    open(b);
  }
  async function importFile(f: File) {
    W(true);
    E("");
    try {
      if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
        const data = await f.arrayBuffer(),
          lib = await engine(),
          task = lib.getDocument({
            data: data.slice(0),
            isEvalSupported: false,
          });
        try {
          const doc = await task.promise;
          await add(f.name, "", data, doc.numPages, false, true);
        } finally {
          await task.destroy();
        }
      } else if (/\.docx$/i.test(f.name)) {
        const lib = await import("mammoth");
        await add(
          f.name,
          (await lib.extractRawText({ arrayBuffer: await f.arrayBuffer() }))
            .value,
          undefined,
          1,
          false,
          true,
        );
      } else if (/\.(txt|md)$/i.test(f.name) || f.type === "text/plain")
        await add(f.name, await f.text(), undefined, 1, false, true);
      else throw Error("请导入 PDF、DOCX、TXT 或 Markdown");
    } catch (e) {
      fail(e);
    } finally {
      W(false);
    }
  }
  const markdown = useMemo(
    () =>
      book && /\.md$/i.test(book.name)
        ? DOMPurify.sanitize(marked.parse(book.text, { async: false }), {
            ALLOWED_TAGS: [
              "h1",
              "h2",
              "h3",
              "h4",
              "p",
              "li",
              "ol",
              "ul",
              "code",
              "strong",
              "em",
              "pre",
              "table",
              "tr",
              "td",
              "th",
              "br",
              "blockquote",
            ],
            ALLOWED_ATTR: [],
          })
        : "",
    [book?.text, book?.name],
  );
  function go(page: number) {
    if (!book || book.page === page) return;
    loaded.current = false;
    void change(id, { page, top: 0, left: 0 });
  }
  function restore() {
    if (reader.current && book) {
      reader.current.scrollTop = book.top;
      reader.current.scrollLeft = book.left;
      loaded.current = true;
      bookmarkBar.current?.ready();
    }
  }
  useEffect(() => {
    if (mode === "reader" && book?.text) restore();
  }, [id, book?.page, book?.chatOnly, mode]);
  const titles = {
    tools: "工具库",
    library: "学习工作台",
    reader: book?.name,
    paste: "新建资料",
    rename: "重命名资料",
    delete: "移除资料",
  };
  const results = books
    .filter((b) => b.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.time - a.time);
  return (
    <div className="phoneStudy study">
      <div className="readHeading">
        {mode !== "tools" && (
          <button aria-label="返回" onClick={back}>
            <ArrowLeft size={19} />
          </button>
        )}
        <strong>{titles[mode]}</strong>
        {mode === "reader" && book?.chatOnly && (
          <button
            disabled={busy || book.qa?.some((n) => n.pending)}
            onClick={() => file.current?.click()}
          >
            {busy ? "导入中…" : "导入资料"}
          </button>
        )}
        {mode === "reader" && book && !book.chatOnly && (
          <>
            <button
              aria-label="缩小"
              disabled={book.zoom <= 1}
              onClick={() => change(id, { zoom: book.zoom - 0.25 })}
            >
              <ZoomOut size={17} />
            </button>
            <button
              aria-label="放大"
              disabled={book.zoom >= 3}
              onClick={() => change(id, { zoom: book.zoom + 0.25 })}
            >
              <ZoomIn size={17} />
            </button>
          </>
        )}
      </div>
      {error && (
        <button className="readError" onClick={() => E("")}>
          {error} ×
        </button>
      )}
      {mode === "tools" && (
        <div className="readStack">
          <button className="readTile studyTile" onClick={() => set("library")}>
            <BookOpen size={28} />
            <b>学习工作台</b>
            <span>资料书签 · 阅读批注 · 学习问答</span>
            <small>
              本机阅读 · 连接电脑后可用 AI <ChevronRight size={14} />
            </small>
          </button>
        </div>
      )}
      <input
        hidden
        type="file"
        accept=".pdf,.docx,.txt,.md,application/pdf,text/plain,text/markdown,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        ref={file}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void importFile(f);
          e.target.value = "";
        }}
      />
      {mode === "library" && (
        <div className="readStack">
          <button
            className="primary"
            disabled={busy}
            onClick={() =>
              void add("新对话", "", undefined, 1, true).catch(fail)
            }
          >
            ＋ 新建对话
          </button>
          <div className="readLine">
            <button
              className="primary"
              disabled={busy}
              onClick={() => file.current?.click()}
            >
              <FilePlus2 size={16} />
              {busy ? "导入中…" : "导入资料"}
            </button>
            <button disabled={busy} onClick={() => set("paste")}>
              <ClipboardPaste size={16} />
              新建资料
            </button>
          </div>
          <small>PDF、DOCX、TXT、Markdown · 仅保存在本机</small>
          {!!books.length && (
            <input
              type="search"
              value={query}
              onChange={(e) => Q(e.target.value)}
              placeholder="搜索资料或对话"
            />
          )}
          {!books.length ? (
            <div className="readingGuide">
              <BookOpen size={32} />
              <b>直接提问，或从一篇文章开始</b>
              <p>
                新建对话可直接让 AI
                写资料。阅读时可在顶部添加书签，或长按选文设置书签、标注、写批注或问 AI。
              </p>
            </div>
          ) : !results.length ? (
            <p>没有匹配的资料</p>
          ) : (
            results.map((x) => (
              <div key={x.id} className="readCard">
                <button onClick={() => open(x)}>
                  <b>{x.name}</b>
                  <small>
                    {x.chatOnly
                      ? "对话"
                      : x.page +
                        "/" +
                        x.total +
                        " 页 · " +
                        x.marks.length +
                        " 处标记" +
                        (x.readerBookmarks?.length ? " · " + x.readerBookmarks.length + " 个书签" : "")}{" "}
                    · {x.qa?.length || 0} 条问答
                  </small>
                </button>
                <button
                  aria-label="重命名"
                  onClick={() => {
                    I(x.id);
                    set("rename");
                  }}
                >
                  <PencilLine size={16} />
                </button>
                <button
                  aria-label="删除资料"
                  onClick={() => {
                    I(x.id);
                    set("delete");
                  }}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))
          )}
        </div>
      )}
      {(mode === "paste" || mode === "rename") && (
        <form
          className="readStack"
          onSubmit={async (e) => {
            e.preventDefault();
            const d = new FormData(e.currentTarget),
              name = String(d.get("name")).trim();
            if (!name && mode === "rename") {
              E("请输入标题");
              return;
            }
            W(true);
            try {
              if (mode === "paste")
                await add(
                  name ||
                    String(d.get("text")).trim().split("\n")[0].slice(0, 32),
                  String(d.get("text")),
                );
              else {
                await change(id, { name });
                set("library");
                Q("");
              }
            } catch (e) {
              fail(e);
            } finally {
              W(false);
            }
          }}
        >
          <input
            name="name"
            placeholder={mode === "paste" ? "标题（可选）" : "标题"}
            required={mode === "rename"}
            defaultValue={mode === "rename" ? book?.name : ""}
          />
          {mode === "paste" && (
            <textarea
              required
              name="text"
              placeholder="在这里写作，或粘贴正文…"
            />
          )}
          <button disabled={busy} className="primary">
            {mode === "paste" ? "保存并阅读" : "保存名称"}
          </button>
        </form>
      )}
      {mode === "delete" && book && (
        <div className="readStack">
          <p>
            确定删除《{book.name}》和其中的 {book.marks.length}{" "}
            处标记、{book.readerBookmarks?.length ?? 0} 个书签、全部问答和本对话的资料库？此操作无法撤销。
          </p>
          <div className="readLine">
            <button onClick={back}>取消</button>
            <button
              className="readError"
              onClick={async () => {
                try {
                  await save(book, undefined, true);
                  update(store.current.filter((x) => x.id !== id));
                  set("library");
                } catch (e) {
                  fail(e);
                }
              }}
            >
              确认删除
            </button>
          </div>
        </div>
      )}
      {mode === "reader" && book && (
        <>
          {!book.chatOnly && (
            <>
              <div className="readActions">
                <BookmarkBar
                  key={book.id}
                  ref={bookmarkBar}
                  reader={reader}
                  page={book.page}
                  marks={book.readerBookmarks}
                  onPage={go}
                  onJump={() => showChat(false)}
                  save={(readerBookmarks) => change(id, { readerBookmarks })}
                />
                <button
                  onClick={() => {
                    pick(undefined);
                    showChat(true);
                  }}
                >
                  问答 {book.qa?.length || 0}
                </button>
              </div>
              <div
                className="stRead"
                ref={reader}
                key={id + book.page}
                onScroll={(e) => {
                  if (loaded.current)
                    void change(id, {
                      top: e.currentTarget.scrollTop,
                      left: e.currentTarget.scrollLeft,
                    });
                }}
              >
                {book.text ? (
                  <article style={{ fontSize: 17 * book.zoom }}>
                    {markdown ? (
                      <div dangerouslySetInnerHTML={{ __html: markdown }} />
                    ) : (
                      book.text
                    )}
                  </article>
                ) : (
                  <div style={{ width: book.zoom * 100 + "%" }}>
                    <Paper id={id} page={book.page} ready={restore} />
                  </div>
                )}
              </div>
              <div className="readFoot">
                <button
                  aria-label="上一页"
                  disabled={book.page === 1}
                  onClick={() => go(book.page - 1)}
                >
                  <ChevronLeft size={18} />
                </button>
                <span>
                  {book.page}/{book.total}
                </span>
                <button
                  aria-label="下一页"
                  disabled={book.page === book.total}
                  onClick={() => go(book.page + 1)}
                >
                  <ChevronRight size={18} />
                </button>
                <Marks
                  key={id}
                  answers={book.qa || []}
                  onAnswer={(id, automatic) => {
                    if (automatic) return;
                    reveal({ id });
                    showChat(true);
                  }}
                  bookmark={(mark) => bookmarkBar.current?.markSelection(mark)}
                  quote={(m) => {
                    pick(m);
                    showChat(true);
                  }}
                  book={book}
                  reader={reader}
                  jump={go}
                  persist={(marks, images) => change(id, { marks }, undefined, images)}
                />
              </div>
            </>
          )}
          <Questions
            key={id + String(book.chatOnly)}
            getPage={() =>
              reader.current
                ?.querySelector("article,.studyText")
                ?.textContent?.trim()
                .slice(0, 4000) || ""
            }
            visible={chat || !!book.chatOnly}
            target={target}
            peer={peer}
            connected={connected && !busy}
            selected={selected}
            book={book}
            clear={() => pick(undefined)}
            close={() => {
              showChat(false);
              pick(undefined);
            }}
            saveReferences={(refs) => change(id, { libraries: refs.libraries }, refs)}
            save={changeQA}
            read={(n) => void add(n.q.slice(0, 48) + ".md", n.a).catch(fail)}
          />
        </>
      )}
    </div>
  );
}

