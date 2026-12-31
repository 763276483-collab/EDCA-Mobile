export type Mark = {
  label?: string;
  id: string;
  page: number;
  start: number;
  text: string;
  body: string;
  color: "gold" | "mint" | "pink";
};
export type QA = {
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
  const req = indexedDB.open("edca-phone-reading", 1);
  req.onupgradeneeded = () => {
    req.result.createObjectStore("books");
    req.result.createObjectStore("pdf");
  };
  req.onsuccess = () => ok(req.result);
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
export async function save(book: Book, pdf?: ArrayBuffer, remove = false) {
  const db = await ready;
  return new Promise<void>((ok, no) => {
    const tx = db.transaction(["books", "pdf"], "readwrite");
    tx.oncomplete = () => ok();
    tx.onabort = () => no(tx.error || Error("手机存储空间不足"));
    if (remove) {
      for (const store of ["books", "pdf"])
        tx.objectStore(store).delete(book.id);
    } else {
      tx.objectStore("books").put(book, book.id);
      if (pdf) tx.objectStore("pdf").put(pdf, book.id);
    }
  });
}
