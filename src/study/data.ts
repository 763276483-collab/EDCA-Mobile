import type { ReferenceDocument, ReferenceHit, ReferenceLibrary } from "./references";
import type { ReferenceChange } from "./ReferenceShelf";
import type { AnswerExcerpt } from "./AnswerSelection";

export type Mark = {
  imageIds?: string[];
  label?: string;
  id: string;
  page: number;
  start: number;
  text: string;
  body: string;
  color: "gold" | "mint" | "pink";
};
export type QA = {
  summary?: string;
  summaryTurn?: string;
  answerExcerpt?: AnswerExcerpt;
  references?: ReferenceHit[];
  // Include indirect sources from prior answers to avoid re-sending them after a library is disabled.
  contextFiles?: string[];
  id: string;
  q: string;
  a: string;
  anchor?: Mark;
  error?: string;
  pending?: boolean;
  started: number;
  peer: string;
};
export type Book = {
  libraries?: ReferenceLibrary[];
  readerBookmarks?: import("./bookmarkPosition").ReaderBookmark[];
  // Preserve old answer links with their original conversation. They are not document positions.
  bookmarks?: import("./bookmarkPosition").StudyBookmark[];
  chatOnly?: boolean;
  qa?: QA[];
  id: string;
  name: string;
  text: string;
  page: number;
  total: number;
  top: number;
  left: number;
  zoom: number;
  time: number;
  marks: Mark[];
};
export const uid = () =>
  crypto.randomUUID?.() ||
  Array.from(
    crypto.getRandomValues(new Uint8Array(16)),
    (v, i) =>
      ([4, 6, 8, 10].includes(i) ? "-" : "") + v.toString(16).padStart(2, "0"),
  ).join("");
const ready = new Promise<IDBDatabase>((ok, no) => {
  const req = indexedDB.open("edca-phone-reading", 3);
  req.onupgradeneeded = (event) => {
    if (event.oldVersion < 1) {
      req.result.createObjectStore("books");
      req.result.createObjectStore("pdf");
    }
    if (event.oldVersion < 2) req.result.createObjectStore("referenceFiles");
    if (event.oldVersion < 3) req.result.createObjectStore("markImages");
  };
  req.onblocked = () => no(Error("请关闭其他学习窗口再重新打开学习工作台。"));
  req.onsuccess = () => {
    req.result.onversionchange = () => req.result.close();
    ok(req.result);
  };
  req.onerror = () => no(req.error);
});
function read<T>(r: IDBRequest<T>) {
  return new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
export async function all() {
  return read<Book[]>(
    (await ready).transaction("books").objectStore("books").getAll(),
  );
}
export async function binary(id: string) {
  return read<ArrayBuffer>(
    (await ready).transaction("pdf").objectStore("pdf").get(id),
  );
}
export async function readReference(owner: string, id: string) {
  const db = await ready;
  return read<ReferenceDocument | undefined>(
    db.transaction("referenceFiles").objectStore("referenceFiles").get([owner, id]),
  );
}
export type MarkImageChange = {
  add?: { id: string; blob: Blob }[];
  remove?: string[];
};
export async function readMarkImage(bookId: string, id: string): Promise<Blob | undefined> {
  const tx = (await ready).transaction("markImages");
  return read<Blob | undefined>(tx.objectStore("markImages").get([bookId, id]));
}
export async function save(
  book: Book,
  pdf?: ArrayBuffer,
  remove = false,
  refs?: ReferenceChange,
  images?: MarkImageChange,
) {
  const db = await ready;
  return new Promise<void>((ok, no) => {
    const tx = db.transaction(["books", "pdf", "referenceFiles", "markImages"], "readwrite");
    tx.oncomplete = () => ok();
    tx.onabort = () => no(tx.error || Error("手机存储空间不足"));
    const files = tx.objectStore("referenceFiles");
    const blobs = tx.objectStore("markImages");
    try {
      if (remove) {
        for (const store of ["books", "pdf"])
          tx.objectStore(store).delete(book.id);
        // Compound keys [owner, string] precede [owner, []] in IndexedDB.
        const owner = IDBKeyRange.bound([book.id], [book.id, []], false, true);
        files.delete(owner);
        blobs.delete(owner);
      } else {
        tx.objectStore("books").put(book, book.id);
        if (pdf) tx.objectStore("pdf").put(pdf, book.id);
        for (const id of images?.remove ?? []) blobs.delete([book.id, id]);
        for (const image of images?.add ?? []) blobs.put(image.blob, [book.id, image.id]);
        if (refs) {
          for (const id of refs.remove) files.delete([book.id, id]);
          for (const doc of refs.add) files.put(doc, [book.id, doc.id]);
        }
      }
    } catch (error) {
      tx.abort();
      no(error);
    }
  });
}
