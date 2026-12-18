import { parentPort, workerData } from "node:worker_threads";
import * as Y from "yjs";
function processInput() {
  const { kind, body, data, previous } = workerData;
  if (typeof data !== "string" || data.length > 88000) throw Error();
  const bytes = Buffer.from(data, "base64");
  if (
    !bytes.length ||
    bytes.toString("base64") !== data ||
    bytes.length > 65536
  )
    throw Error();
  if (kind === "file") {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,75}\.(txt|csv)$/i.test(body))
      throw Error();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (
      !text.trim() ||
      /[\p{Cc}]/u.test(text.replace(/[\r\n\t]/g, "")) ||
      /^\s*</.test(text)
    )
      throw Error();
    if (/\.csv$/i.test(body)) {
      const rows = text
        .trimEnd()
        .split(/\r?\n/)
        .map((r) => r.split(","));
      const width = rows[0].length;
      if (
        width < 2 ||
        width > 100 ||
        rows.length < 2 ||
        rows.some(
          (row) =>
            row.length !== width ||
            row.some(
              (cell) =>
                /["\t]|^\s*[=+@-]/.test(cell) &&
                !/^\s*-\d+(\.\d+)?\s*$/.test(cell),
            ),
        )
      )
        throw Error();
    }
    return { content: bytes };
  }
  const doc = new Y.Doc();
  const note = doc.getText("note");
  if (previous) Y.applyUpdate(doc, previous);
  Y.applyUpdate(doc, bytes);
  const snapshot = Y.encodeStateAsUpdate(doc);
  if (
    doc.share.size !== 1 ||
    doc.store.pendingDs ||
    doc.store.pendingStructs ||
    snapshot.length > 65536 ||
    note.length > 16000 ||
    note
      .toDelta()
      .some(
        (d: { insert: unknown; attributes?: unknown }) =>
          typeof d.insert !== "string" || d.attributes,
      ) ||
    note.toString().includes("\0")
  )
    throw Error();
  return { snapshot, body: note.toString() };
}
try {
  parentPort?.postMessage(processInput());
} catch {
  parentPort?.postMessage(null);
}
