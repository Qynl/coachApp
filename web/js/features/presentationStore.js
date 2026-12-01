/**
 * Where the finished film goes.
 *
 * Chromium browsers can write straight into a folder the player chooses; the
 * handle is remembered in IndexedDB so the next export skips the picker.
 * Firefox and Safari fall back to the browser's normal download flow. No file
 * ever leaves this machine.
 */

const DB_NAME = "frame-advantage";
const STORE = "handles";
const FOLDER_KEY = "director-export-folder";
const PREF_KEY = "fa.director.destination";

function openDb() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
  });
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const request = tx.objectStore(STORE).get(key);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

async function idbDelete(key) {
  const db = await openDb();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      resolve();
    };
  });
}

export function folderPickingSupported() {
  return typeof window.showDirectoryPicker === "function";
}

export function filePickerSupported() {
  return typeof window.showSaveFilePicker === "function";
}

export function readDestination() {
  try {
    const value = localStorage.getItem(PREF_KEY);
    if (value === "download" || value === "folder") return value;
    return filePickerSupported() ? "ask" : "download";
  } catch (error) {
    return "download";
  }
}

export function rememberDestination(value) {
  try {
    localStorage.setItem(PREF_KEY, value);
  } catch (error) {
    /* preference is optional */
  }
}

export async function chooseFolder() {
  if (!folderPickingSupported()) {
    throw new Error("This browser cannot write to a chosen folder. Use Chrome or Edge, or export to Downloads.");
  }
  const handle = await window.showDirectoryPicker({ id: "frame-advantage-films", mode: "readwrite" });
  await idbSet(FOLDER_KEY, handle);
  return handle.name || "Selected folder";
}

export async function rememberedFolder({ request = false } = {}) {
  let handle = null;
  try {
    handle = await idbGet(FOLDER_KEY);
  } catch (error) {
    return null;
  }
  if (!handle) return null;
  try {
    const options = { mode: "readwrite" };
    const state = (await handle.queryPermission?.(options)) || "granted";
    if (state === "granted") return handle;
    if (!request) return null;
    const asked = await handle.requestPermission(options);
    return asked === "granted" ? handle : null;
  } catch (error) {
    return null;
  }
}

export function forgetFolder() {
  return idbDelete(FOLDER_KEY).catch(() => {});
}

export function sanitizeFilename(value, fallback = "frame-advantage-film") {
  const base = String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9 _-]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return base || fallback;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function writeIntoFolder(handle, filename, blob) {
  const fileHandle = await handle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch (abortError) {
      /* already closed */
    }
    throw error;
  }
}

/**
 * Secure the destination before a long render. File pickers need the click's
 * user activation, and rendering can run for a minute; picking first means the
 * finished blob can still be written to the chosen file or folder.
 */
export async function prepareDestination(filename, destination, mime = "video/webm") {
  const extension = filename.includes(".") ? `.${filename.split(".").pop()}` : ".webm";
  const type = mime.includes("mp4") ? "video/mp4" : "video/webm";

  if (destination === "ask" && filePickerSupported()) {
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [
        {
          description: type === "video/mp4" ? "MP4 video" : "WebM video",
          accept: { [type]: [extension] },
        },
      ],
    });
    return {
      mode: "file",
      label: `Saved as ${handle.name}`,
      write: async (blob) => {
        const writable = await handle.createWritable();
        try {
          await writable.write(blob);
          await writable.close();
        } catch (error) {
          try {
            await writable.abort();
          } catch (abortError) {
            /* already closed */
          }
          throw error;
        }
      },
    };
  }

  if (destination === "folder") {
    let handle = await rememberedFolder({ request: true });
    if (!handle) {
      if (!folderPickingSupported()) {
        throw new Error("This browser cannot write to a chosen folder. Export to Downloads instead.");
      }
      handle = await window.showDirectoryPicker({ id: "frame-advantage-films", mode: "readwrite" });
      await idbSet(FOLDER_KEY, handle);
    }
    return {
      mode: "folder",
      label: `Saved to ${handle.name || "your folder"}`,
      write: (blob) => writeIntoFolder(handle, filename, blob),
    };
  }

  return {
    mode: "download",
    label: "Sent to your Downloads folder",
    write: async (blob) => downloadBlob(blob, filename),
  };
}

/**
 * Save a blob with the chosen destination. Returns a human-readable location
 * label for the success toast.
 */
export async function saveFilm(blob, filename, destination = readDestination()) {
  if (destination === "ask" && filePickerSupported()) {
    const extension = filename.includes(".") ? `.${filename.split(".").pop()}` : ".webm";
    const type = blob.type.includes("mp4") ? "video/mp4" : "video/webm";
    const handle = await window.showSaveFilePicker({
      suggestedName: filename,
      types: [
        {
          description: type === "video/mp4" ? "MP4 video" : "WebM video",
          accept: { [type]: [extension] },
        },
      ],
    });
    const writable = await handle.createWritable();
    try {
      await writable.write(blob);
      await writable.close();
    } catch (error) {
      try {
        await writable.abort();
      } catch (abortError) {
        /* already closed */
      }
      throw error;
    }
    return { mode: "file", label: `Saved as ${handle.name}` };
  }

  if (destination === "folder") {
    let handle = await rememberedFolder({ request: true });
    if (!handle) {
      const name = await chooseFolder();
      handle = await rememberedFolder({ request: true });
      if (!handle) throw new Error("The folder was not available. Choose it again or export to Downloads.");
      await writeIntoFolder(handle, filename, blob);
      return { mode: "folder", label: `Saved to ${name}` };
    }
    await writeIntoFolder(handle, filename, blob);
    return { mode: "folder", label: `Saved to ${handle.name || "your folder"}` };
  }

  downloadBlob(blob, filename);
  return { mode: "download", label: "Sent to your Downloads folder" };
}

export function downloadText(text, filename) {
  downloadBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), filename);
}
