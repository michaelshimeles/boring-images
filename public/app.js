const STORAGE_KEY = "boring-images-upload-key";
const accessPanel = document.querySelector("#access-panel");
const accessForm = document.querySelector("#access-form");
const accessKeyInput = document.querySelector("#access-key");
const uploader = document.querySelector("#uploader");
const dropZone = document.querySelector("#drop-zone");
const fileInput = document.querySelector("#file-input");
const results = document.querySelector("#results");
const resultList = document.querySelector("#result-list");
const clearResults = document.querySelector("#clear-results");
const lockButton = document.querySelector("#lock-button");
const toast = document.querySelector("#toast");

let uploadKey = localStorage.getItem(STORAGE_KEY) || "";
let toastTimer;

if (uploadKey) unlock();

accessForm.addEventListener("submit", (event) => {
  event.preventDefault();
  uploadKey = accessKeyInput.value.trim();
  if (!uploadKey) return;

  localStorage.setItem(STORAGE_KEY, uploadKey);
  accessKeyInput.value = "";
  unlock();
  showToast("Uploader unlocked on this device");
});

lockButton.addEventListener("click", () => {
  uploadKey = "";
  localStorage.removeItem(STORAGE_KEY);
  accessPanel.classList.remove("is-unlocked");
  uploader.classList.add("is-locked");
  dropZone.disabled = true;
  lockButton.hidden = true;
  accessKeyInput.focus();
  showToast("Uploader locked");
});

dropZone.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", () => {
  void handleFiles([...fileInput.files]);
  fileInput.value = "";
});

for (const eventName of ["dragenter", "dragover"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    if (!dropZone.disabled) dropZone.classList.add("is-dragging");
  });
}

for (const eventName of ["dragleave", "drop"]) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");
  });
}

dropZone.addEventListener("drop", (event) => {
  if (dropZone.disabled) return;
  void handleFiles([...event.dataTransfer.files]);
});

clearResults.addEventListener("click", () => {
  resultList.replaceChildren();
  results.hidden = true;
});

function unlock() {
  accessPanel.classList.add("is-unlocked");
  uploader.classList.remove("is-locked");
  dropZone.disabled = false;
  lockButton.hidden = false;
}

async function handleFiles(files) {
  if (!files.length) return;
  results.hidden = false;

  const uploads = files.map((file) => {
    const item = createResult(file);
    resultList.prepend(item.element);
    return uploadFile(file, item);
  });

  const uploaded = (await Promise.all(uploads)).filter(Boolean);
  if (uploaded.length === 1) {
    await copyUrl(uploaded[0], "URL copied to clipboard");
  } else if (uploaded.length > 1) {
    showToast(`${uploaded.length} files uploaded`);
  }
}

async function uploadFile(file, item) {
  try {
    const response = await fetch("/api/upload", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${uploadKey}`,
        "Content-Type": file.type || "application/octet-stream",
        "X-File-Name": encodeURIComponent(file.name),
        "X-File-Size": String(file.size),
      },
      body: file,
    });
    const payload = await response.json();

    if (!response.ok) {
      if (response.status === 401) {
        uploadKey = "";
        localStorage.removeItem(STORAGE_KEY);
        accessPanel.classList.remove("is-unlocked");
        uploader.classList.add("is-locked");
        dropZone.disabled = true;
        lockButton.hidden = true;
        accessKeyInput.focus();
      }
      throw new Error(payload.error || "Upload failed");
    }

    item.complete(payload.url, formatBytes(file.size));
    return payload.url;
  } catch (error) {
    item.fail(error.message || "Upload failed");
    showToast(error.message || "Upload failed");
    return null;
  }
}

function createResult(file) {
  const element = document.createElement("li");
  element.className = "result-item";

  const main = document.createElement("div");
  main.className = "result-main";
  const name = document.createElement("span");
  name.className = "result-name";
  name.textContent = file.name;
  const status = document.createElement("span");
  status.className = "result-status";
  status.textContent = `UPLOADING · ${formatBytes(file.size)}`;
  main.append(name, status);

  const actions = document.createElement("div");
  actions.className = "result-actions";
  element.append(main, actions);

  return {
    element,
    complete(url, size) {
      status.className = "result-url";
      status.textContent = url;
      status.title = url;

      const open = document.createElement("a");
      open.href = url;
      open.target = "_blank";
      open.rel = "noopener noreferrer";
      open.textContent = "OPEN";
      open.setAttribute("aria-label", `Open ${file.name}`);

      const copy = document.createElement("button");
      copy.className = "copy-button";
      copy.type = "button";
      copy.textContent = "COPY URL";
      copy.addEventListener("click", () => void copyUrl(url, "URL copied to clipboard"));

      actions.append(open, copy);
      name.textContent = `${file.name} · ${size}`;
    },
    fail(message) {
      element.classList.add("is-error");
      status.textContent = message.toUpperCase();
    },
  };
}

async function copyUrl(url, message) {
  try {
    await navigator.clipboard.writeText(url);
    showToast(message);
  } catch {
    showToast("Uploaded — use Copy URL beside the file");
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / (1024 ** unit);
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("is-visible");
  toastTimer = setTimeout(() => toast.classList.remove("is-visible"), 2600);
}
