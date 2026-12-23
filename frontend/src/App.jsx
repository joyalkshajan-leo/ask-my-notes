import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./App.css";

const RAW_API = (import.meta.env.VITE_API_URL || "").trim();
const API = (RAW_API || (import.meta.env.DEV ? "http://localhost:8000" : "")).replace(/\/+$/, "");
const IS_API_CONFIGURED = Boolean(API);
const BACKEND_UNREACHABLE_MSG = import.meta.env.DEV
  ? `Cannot reach backend at ${API}. Make sure FastAPI is running.`
  : IS_API_CONFIGURED
    ? "Cannot reach the document service right now. Please try again shortly."
    : "Backend API URL is not configured yet. Set VITE_API_URL and rebuild.";


const QUICK_PROMPTS = [
  "Summarize the main points from my notes",
  "List the key terms and definitions",
  "What are the most important takeaways?",
  "Create 5 quick quiz questions from these notes",
];

const FEATURES = [
  {
    step: "01",
    title: "Instant PDF Ingestion",
    desc: "Drag and drop any text-based PDF. Pages are extracted, split into overlapping chunks, and stored locally.",
  },
  {
    step: "02",
    title: "Vector Precision",
    desc: "ChromaDB embeds your notes so semantic search surfaces the most relevant passages even without exact keyword matches.",
  },
  {
    step: "03",
    title: "Grounded AI Answers",
    desc: "Groq synthesizes clear answers strictly from your uploaded documents with page-level source citations.",
  },
];

function formatBytes(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function uniqueSources(sources = []) {
  const seen = new Set();
  const list = [];
  for (const s of sources) {
    const label = `${s.source} · p.${s.page}`;
    if (!seen.has(label)) {
      seen.add(label);
      list.push(label);
    }
  }
  return list;
}

function parseJsonSafe(text) {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return null;
  }
}

function uploadPdfWithProgress(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.open("POST", `${API}/upload`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        const percent = Math.min(99, Math.round((event.loaded / event.total) * 100));
        onProgress({ phase: "uploading", percent });
      }
    };

    xhr.upload.onload = () => {
      onProgress({ phase: "indexing", percent: 100 });
    };

    xhr.onload = () => {
      const data = parseJsonSafe(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300 && data) {
        resolve(data);
        return;
      }
      const message =
        data?.detail ||
        (xhr.status === 413
          ? `${file.name} exceeds the server upload size limit.`
          : `Upload failed for ${file.name} (HTTP ${xhr.status}).`);
      const err = new Error(message);
      err.status = xhr.status;
      reject(err);
    };

    xhr.onerror = () => {
      const err = new Error(BACKEND_UNREACHABLE_MSG);
      err.isNetwork = true;
      reject(err);
    };

    xhr.onabort = () => {
      reject(new Error(`Upload cancelled for ${file.name}.`));
    };

    xhr.send(formData);
  });
}

function App() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const [documents, setDocuments] = useState([]);
  const [totalPieces, setTotalPieces] = useState(0);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [vaultFilter, setVaultFilter] = useState("");

  const [backendStatus, setBackendStatus] = useState("checking"); // "checking" | "online" | "offline"
  const [docsLoading, setDocsLoading] = useState(true);
  const [refreshingDocs, setRefreshingDocs] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(null);

  const [uploadState, setUploadState] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const [notice, setNotice] = useState(null);
  const [copiedIndex, setCopiedIndex] = useState(null);

  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const workspaceRef = useRef(null);
  const dragCounterRef = useRef(0);
  const uploadingRef = useRef(false);

  const uploading = Boolean(uploadState);
  uploadingRef.current = uploading;

  const fetchDocuments = useCallback(async ({ manual = false } = {}) => {
    if (!IS_API_CONFIGURED) {
      setBackendStatus("offline");
      setDocsLoading(false);
      setRefreshingDocs(false);
      return;
    }

    if (manual) {
      setRefreshingDocs(true);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 55000);

    try {
      const res = await fetch(`${API}/documents`, { signal: controller.signal });
      const data = parseJsonSafe(await res.text());
      if (!res.ok || !data) {
        throw new Error(data?.detail || `Server responded with HTTP ${res.status}`);
      }
      setDocuments(data.documents || []);
      setTotalPieces(data.total_pieces || 0);
      setBackendStatus("online");
      setSelectedDoc((prev) =>
        prev && !(data.documents || []).some((d) => d.filename === prev) ? null : prev
      );
    } catch {
      setBackendStatus("offline");
    } finally {
      clearTimeout(timeoutId);
      setDocsLoading(false);
      setRefreshingDocs(false);
    }
  }, []);

  useEffect(() => {
    fetchDocuments();
  }, [fetchDocuments]);

  // Automatically check again in local dev if backend was started after the frontend
  useEffect(() => {
    if (!import.meta.env.DEV || !IS_API_CONFIGURED || backendStatus !== "offline") return;
    const timer = setInterval(() => {
      if (!uploadingRef.current) {
        fetchDocuments();
      }
    }, 8000);
    return () => clearInterval(timer);
  }, [backendStatus, fetchDocuments]);

  // Prevent browser from opening dropped PDFs if user drops slightly outside dropzone
  useEffect(() => {
    function preventWindowDrop(e) {
      e.preventDefault();
    }
    window.addEventListener("dragover", preventWindowDrop);
    window.addEventListener("drop", preventWindowDrop);
    return () => {
      window.removeEventListener("dragover", preventWindowDrop);
      window.removeEventListener("drop", preventWindowDrop);
    };
  }, []);

  useEffect(() => {
    if (messages.length > 0 || loading) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [messages, loading]);

  useEffect(() => {
    if (!notice || notice.type === "error") return;
    const timer = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  function scrollToWorkspace() {
    const el = workspaceRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const inView = rect.top >= 0 && rect.top <= window.innerHeight * 0.65;
    if (!inView) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function triggerUpload() {
    if (uploadingRef.current) return;
    fileInputRef.current?.click();
  }

  async function handleFiles(fileList) {
    if (uploadingRef.current) return;
    if (!IS_API_CONFIGURED) {
      setNotice({ type: "error", text: BACKEND_UNREACHABLE_MSG });
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const nonPdfCount = files.filter((f) => !f.name.toLowerCase().endsWith(".pdf")).length;
    const nonEmptyPdfs = files.filter(
      (f) => f.name.toLowerCase().endsWith(".pdf") && f.size > 0
    );
    const emptyPdfs = files.filter(
      (f) => f.name.toLowerCase().endsWith(".pdf") && f.size === 0
    );

    if (nonEmptyPdfs.length === 0) {
      const reason =
        emptyPdfs.length > 0
          ? `${emptyPdfs[0].name} is an empty file (0 bytes).`
          : "Only .pdf files are supported right now.";
      setNotice({ type: "error", text: reason });
      scrollToWorkspace();
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }

    scrollToWorkspace();
    uploadingRef.current = true;
    setNotice(null);

    const succeeded = [];
    const errors = [];
    let totalAddedPieces = 0;

    if (nonPdfCount > 0) {
      errors.push(`Skipped ${nonPdfCount} non-PDF file${nonPdfCount > 1 ? "s" : ""}`);
    }
    if (emptyPdfs.length > 0) {
      errors.push(`Skipped empty file: ${emptyPdfs.map((f) => f.name).join(", ")}`);
    }

    for (let i = 0; i < nonEmptyPdfs.length; i += 1) {
      const file = nonEmptyPdfs[i];
      setUploadState({
        current: i + 1,
        total: nonEmptyPdfs.length,
        filename: file.name,
        phase: "uploading",
        percent: 0,
      });

      try {
        const data = await uploadPdfWithProgress(file, ({ phase, percent }) => {
          setUploadState({
            current: i + 1,
            total: nonEmptyPdfs.length,
            filename: file.name,
            phase,
            percent,
          });
        });

        succeeded.push(data.filename || file.name);
        totalAddedPieces += data.pieces_added || 0;
        setDocuments(data.documents || []);
        setTotalPieces(data.total_pieces || 0);
        setBackendStatus("online");
      } catch (err) {
        if (err.isNetwork) {
          setBackendStatus("offline");
        }
        errors.push(err.message || `Failed to upload ${file.name}`);
      }
    }

    if (errors.length > 0 && succeeded.length > 0) {
      setNotice({
        type: "error",
        text: `Indexed ${succeeded.join(", ")} (${totalAddedPieces} chunks), but failed: ${errors.join(" · ")}`,
      });
    } else if (errors.length > 0) {
      setNotice({
        type: "error",
        text: errors.join(" · "),
      });
    } else if (succeeded.length > 0) {
      const label = succeeded.length === 1 ? succeeded[0] : `${succeeded.length} PDFs`;
      setNotice({
        type: "success",
        text: `Indexed ${label} (${totalAddedPieces} chunks ready).`,
      });
    }

    uploadingRef.current = false;
    setUploadState(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleDeleteDoc(filename) {
    if (deletingDoc) return;
    if (!IS_API_CONFIGURED) {
      setNotice({ type: "error", text: BACKEND_UNREACHABLE_MSG });
      return;
    }
    setDeletingDoc(filename);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch(`${API}/documents/${encodeURIComponent(filename)}`, {
        method: "DELETE",
        signal: controller.signal,
      });
      const data = parseJsonSafe(await res.text());
      if (!res.ok || !data) {
        throw new Error(data?.detail || "Failed to remove document");
      }
      setDocuments(data.documents || []);
      setTotalPieces(data.total_pieces || 0);
      setBackendStatus("online");
      if (selectedDoc === filename) setSelectedDoc(null);
      setNotice({ type: "success", text: `Removed ${filename} from vault.` });
    } catch (err) {
      setNotice({
        type: "error",
        text: err.name === "AbortError" ? "Delete request timed out." : err.message || `Could not remove ${filename}.`,
      });
    } finally {
      clearTimeout(timeoutId);
      setDeletingDoc(null);
    }
  }

  async function askQuestion(customText) {
    const promptText = (typeof customText === "string" ? customText : question).trim();
    if (!promptText || loading) return;

    setMessages((old) => [...old, { role: "user", text: promptText, scope: selectedDoc }]);
    if (typeof customText !== "string") setQuestion("");

    if (!IS_API_CONFIGURED) {
      setMessages((old) => [
        ...old,
        { role: "bot", text: BACKEND_UNREACHABLE_MSG, isError: true },
      ]);
      return;
    }

    setLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 45000);

    try {
      const res = await fetch(`${API}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: promptText,
          source: selectedDoc,
        }),
        signal: controller.signal,
      });
      const data = parseJsonSafe(await res.text());
      if (!res.ok || !data) {
        throw new Error(data?.detail || `Server error (HTTP ${res.status})`);
      }
      setBackendStatus("online");
      setMessages((old) => [
        ...old,
        { role: "bot", text: data.answer, sources: data.sources || [] },
      ]);
    } catch (err) {
      if (err instanceof TypeError) {
        setBackendStatus("offline");
      }
      const message =
        err.name === "AbortError"
          ? "Request timed out. Please try again."
          : err instanceof TypeError
            ? BACKEND_UNREACHABLE_MSG
            : err.message || BACKEND_UNREACHABLE_MSG;
      setMessages((old) => [
        ...old,
        {
          role: "bot",
          text: message,
          isError: true,
        },
      ]);
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  async function handleCopy(text, idx) {
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedIndex(idx);
      setTimeout(() => setCopiedIndex(null), 1600);
    } catch {
      setNotice({ type: "error", text: "Could not copy to clipboard." });
    }
  }

  function onDragEnter(e) {
    e.preventDefault();
    e.stopPropagation();
    if (uploadingRef.current) return;
    dragCounterRef.current += 1;
    setDragActive(true);
  }

  function onDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = uploadingRef.current ? "none" : "copy";
    }
  }

  function onDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setDragActive(false);
    }
  }

  function onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current = 0;
    setDragActive(false);
    if (uploadingRef.current) return;
    if (e.dataTransfer?.files?.length) {
      handleFiles(e.dataTransfer.files);
    }
  }

  const filteredDocuments = useMemo(() => {
    const query = vaultFilter.trim().toLowerCase();
    if (!query) return documents;
    return documents.filter((doc) => doc.filename.toLowerCase().includes(query));
  }, [documents, vaultFilter]);

  const backendOnline = backendStatus === "online";
  const stageIndex =
    backendStatus !== "online"
      ? 0
      : documents.length === 0
        ? 1
        : loading
          ? 3
          : 2;

  const statusLabel =
    backendStatus === "checking"
      ? "Connecting…"
      : backendStatus === "online"
        ? `${totalPieces} chunks`
        : "Offline";

  return (
    <div className="site">
      {/* Shared hidden file input accessible from header, hero, dropzone & chat bar */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        hidden
        onChange={(e) => handleFiles(e.target.files)}
      />

      {/* Sticky Website Header / Navigation */}
      <header className="site-header">
        <div className="header-inner">
          <a href="#top" className="logo-link">
            <span className="logo-mark">A</span>
            <span className="logo-text">ASK MY NOTES</span>
          </a>

          <nav className="nav-links" aria-label="Primary navigation">
            <a href="#top">Home</a>
            <a href="#workspace">Workspace</a>
            <a href="#features">How It Works</a>
          </nav>

          <div className="header-actions">
            <span className={`status-pill ${backendStatus}`}>
              <span className="pulse-dot" />
              {statusLabel}
            </span>
            <button
              type="button"
              className="header-cta"
              onClick={triggerUpload}
              disabled={uploading}
            >
              {uploading
                ? uploadState.phase === "indexing"
                  ? "Indexing…"
                  : `Uploading ${uploadState.percent}%`
                : "+ Upload PDF"}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Banner */}
      <section id="top" className="hero-section">
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-inner">
          <div className="hero-left">
            <div className="hero-dots" aria-hidden="true">
              {[0, 1, 2, 3].map((idx) => (
                <span key={idx} className={`h-dot ${idx === 1 ? "active" : ""}`} />
              ))}
            </div>
            <div className="hero-copy">
              <span className="eyebrow">AI DOCUMENT INTELLIGENCE</span>
              <h1>
                Precision answers from <span>your own PDFs.</span>
              </h1>
              <p>
                Lightweight vector retrieval ensures speed, accuracy, and full control
                over your study notes, manuals, and research papers.
              </p>
              <div className="hero-actions">
                <button type="button" className="primary-btn" onClick={scrollToWorkspace}>
                  Open Chat Workspace
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={triggerUpload}
                  disabled={uploading}
                >
                  {uploading ? "Indexing PDF…" : "Upload PDF Notes"}
                </button>
              </div>

              <div className="hero-metrics">
                <div className="metric">
                  <strong>{docsLoading ? "—" : documents.length}</strong>
                  <span>Indexed PDFs</span>
                </div>
                <div className="metric">
                  <strong>{docsLoading ? "—" : totalPieces}</strong>
                  <span>Vector Chunks</span>
                </div>
                <div className="metric">
                  <strong>Groq</strong>
                  <span>Fast Inference</span>
                </div>
              </div>
            </div>
          </div>

          <div className="hero-visual" aria-hidden="true">
            <div className="hero-monolith">NOTES</div>
            <div className="hero-subtag">CHROMADB · RAG · CITATIONS</div>
          </div>
        </div>
      </section>

      {/* Interactive PDF Vault + AI Chat Workspace */}
      <section id="workspace" ref={workspaceRef} className="workspace-section">
        <div className="section-head">
          <div>
            <span className="eyebrow">INTERACTIVE STUDIO</span>
            <h2>Notes Vault &amp; AI Assistant</h2>
          </div>
          <p>Upload PDFs on the left, filter by document if needed, and ask questions with live citations.</p>
        </div>

        <div className="shell">
          <aside className="dot-rail" aria-label="Workflow status">
            {["API", "PDF", "INDEX", "AI"].map((label, idx) => (
              <div
                key={label}
                className={`rail-step ${idx === stageIndex ? "active" : idx < stageIndex ? "done" : ""}`}
                title={label}
              >
                <span className="rail-dot" />
              </div>
            ))}
          </aside>

          {/* Left Vault Panel */}
          <section className="vault-panel">
            <div
              className={`dropzone ${dragActive ? "dragging" : ""} ${uploading ? "uploading" : ""}`}
              onDragEnter={onDragEnter}
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onClick={triggerUpload}
              role="button"
              tabIndex={uploading ? -1 : 0}
              aria-disabled={uploading}
              aria-busy={uploading}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  triggerUpload();
                }
              }}
            >
              <div className="dropzone-icon">
                {uploading ? (
                  <span className="spinner" />
                ) : (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M12 16V4m0 0-4 4m4-4 4 4" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" strokeLinecap="round" />
                  </svg>
                )}
              </div>
              <div className="dropzone-text">
                <strong>
                  {uploading
                    ? uploadState.phase === "indexing"
                      ? `Indexing ${uploadState.current}/${uploadState.total}…`
                      : `Uploading ${uploadState.current}/${uploadState.total} (${uploadState.percent}%)`
                    : "Upload PDF Notes"}
                </strong>
                <span>
                  {uploading
                    ? uploadState.filename
                    : dragActive
                      ? "Drop PDF(s) to index"
                      : "Drag & drop or click to browse"}
                </span>
                {uploading && (
                  <div className="upload-progress" aria-hidden="true">
                    <div
                      className={`upload-progress-bar ${uploadState.phase === "indexing" ? "indeterminate" : ""}`}
                      style={{
                        width: uploadState.phase === "indexing" ? "100%" : `${uploadState.percent}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            </div>

            {notice && (
              <div className={`notice ${notice.type}`} role="status">
                <span>{notice.text}</span>
                <button
                  type="button"
                  className="notice-close"
                  onClick={() => setNotice(null)}
                  aria-label="Dismiss notification"
                >
                  ×
                </button>
              </div>
            )}

            <div className="vault-header">
              <span>INDEXED VAULT ({documents.length})</span>
              <div className="vault-actions">
                <span className="chunk-total">{totalPieces} chunks</span>
                <button
                  type="button"
                  className={`refresh-btn ${refreshingDocs ? "spinning" : ""}`}
                  onClick={() => fetchDocuments({ manual: true })}
                  disabled={refreshingDocs}
                  title="Refresh document list"
                  aria-label="Refresh document list"
                >
                  ↻
                </button>
              </div>
            </div>

            {documents.length > 3 && (
              <div className="vault-search-wrap">
                <input
                  type="search"
                  className="vault-search"
                  value={vaultFilter}
                  onChange={(e) => setVaultFilter(e.target.value)}
                  placeholder="Filter PDFs by name…"
                  aria-label="Filter uploaded PDFs"
                />
              </div>
            )}

            <div className="doc-list">
              {docsLoading ? (
                <div className="vault-skeletons" aria-label="Loading documents">
                  <div className="doc-skeleton" />
                  <div className="doc-skeleton" />
                </div>
              ) : backendStatus === "offline" && documents.length === 0 ? (
                <div className="empty-vault offline-box">
                  <span>{BACKEND_UNREACHABLE_MSG}</span>
                  {IS_API_CONFIGURED && (
                    <button
                      type="button"
                      className="retry-btn"
                      onClick={() => fetchDocuments({ manual: true })}
                      disabled={refreshingDocs}
                    >
                      {refreshingDocs ? "Checking…" : "Retry Connection"}
                    </button>
                  )}
                </div>
              ) : documents.length === 0 ? (
                <div className="empty-vault">
                  No PDFs indexed yet. Upload your first document above.
                </div>
              ) : filteredDocuments.length === 0 ? (
                <div className="empty-vault">
                  No PDFs match &ldquo;{vaultFilter}&rdquo;.
                </div>
              ) : (
                filteredDocuments.map((doc) => {
                  const isSelected = selectedDoc === doc.filename;
                  const isDeleting = deletingDoc === doc.filename;
                  return (
                    <div
                      key={doc.filename}
                      className={`doc-item ${isSelected ? "selected" : ""} ${isDeleting ? "deleting" : ""}`}
                    >
                      <button
                        type="button"
                        className="doc-select"
                        onClick={() =>
                          setSelectedDoc((cur) => (cur === doc.filename ? null : doc.filename))
                        }
                        disabled={isDeleting}
                      >
                        <span className="doc-dot" />
                        <div className="doc-meta">
                          <strong title={doc.filename}>{doc.filename}</strong>
                          <small>
                            {doc.pieces} chunks
                            {doc.pages ? ` · ${doc.pages}p` : ""}
                            {doc.size_bytes ? ` · ${formatBytes(doc.size_bytes)}` : ""}
                          </small>
                        </div>
                      </button>
                      <button
                        type="button"
                        className="delete-doc"
                        title={`Remove ${doc.filename}`}
                        onClick={() => handleDeleteDoc(doc.filename)}
                        disabled={Boolean(deletingDoc)}
                        aria-label={`Remove ${doc.filename}`}
                      >
                        {isDeleting ? "…" : "×"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Right Main Chat Stage */}
          <main className="stage">
            <div className="stage-header">
              <div className="status-group">
                <span className={`status-pill ${backendStatus}`}>
                  <span className="pulse-dot" />
                  {backendStatus === "checking"
                    ? "Checking Engine…"
                    : backendOnline
                      ? "Engine Online"
                      : "Backend Offline"}
                </span>
                <span className="scope-pill">
                  Scope: <strong>{selectedDoc || "All Notes"}</strong>
                  {selectedDoc && (
                    <button
                      type="button"
                      className="scope-clear"
                      onClick={() => setSelectedDoc(null)}
                      title="Reset scope to All Notes"
                      aria-label="Reset scope to All Notes"
                    >
                      ×
                    </button>
                  )}
                </span>
                {backendStatus === "offline" && (
                  <button
                    type="button"
                    className="retry-pill"
                    onClick={() => fetchDocuments({ manual: true })}
                    disabled={refreshingDocs}
                  >
                    {refreshingDocs ? "Retrying…" : "Reconnect"}
                  </button>
                )}
              </div>

              {messages.length > 0 && (
                <button
                  type="button"
                  className="clear-btn"
                  onClick={() => setMessages([])}
                >
                  Clear Chat
                </button>
              )}
            </div>

            <div className="chat-stream">
              {messages.length === 0 ? (
                <div className="hero-empty">
                  <div className="hero-badge">RAG · CHROMADB · GROQ</div>
                  <h3>Query your PDFs with pinpoint citations.</h3>
                  <p>
                    Pick a starter prompt below or ask your own question in the bar.
                  </p>
                  <div className="prompt-chips">
                    {QUICK_PROMPTS.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className="chip"
                        onClick={() => askQuestion(p)}
                        disabled={loading}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((m, i) => {
                  const cites = uniqueSources(m.sources);
                  return (
                    <div key={i} className={`message-row ${m.role}`}>
                      <div className={`message-card ${m.role} ${m.isError ? "error" : ""}`}>
                        {m.role === "user" && m.scope && (
                          <span className="msg-scope">Scoped to {m.scope}</span>
                        )}
                        <p className="msg-text">{m.text}</p>

                        {m.role === "bot" && !m.isError && (
                          <div className="msg-footer">
                            <div className="citations">
                              {cites.map((c) => (
                                <span key={c} className="cite-pill">
                                  {c}
                                </span>
                              ))}
                            </div>
                            <button
                              type="button"
                              className="copy-btn"
                              onClick={() => handleCopy(m.text, i)}
                            >
                              {copiedIndex === i ? "Copied" : "Copy"}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}

              {loading && (
                <div className="message-row bot">
                  <div className="message-card bot thinking">
                    <span className="typing-dots">
                      <i />
                      <i />
                      <i />
                    </span>
                    <span>Searching notes &amp; synthesizing answer…</span>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="composer-wrap">
              <div className="composer">
                <button
                  type="button"
                  className="attach-btn"
                  title="Upload PDF"
                  onClick={triggerUpload}
                  disabled={uploading}
                  aria-label="Upload PDF"
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
                    <path
                      d="M21.44 11.05l-8.49 8.49a5.5 5.5 0 0 1-7.78-7.78l8.49-8.48a3.5 3.5 0 0 1 4.95 4.95l-8.49 8.49a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
                <input
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      askQuestion();
                    }
                  }}
                  placeholder={
                    selectedDoc
                      ? `Ask something about ${selectedDoc}…`
                      : "Ask anything across your uploaded PDFs…"
                  }
                />
                <button
                  type="button"
                  className="send-btn"
                  onClick={() => askQuestion()}
                  disabled={loading || !question.trim()}
                >
                  Ask
                </button>
              </div>
            </div>
          </main>
        </div>
      </section>

      {/* How It Works / Features Section */}
      <section id="features" className="features-section">
        <div className="section-head">
          <div>
            <span className="eyebrow">ARCHITECTURE</span>
            <h2>Built for grounded, zero-guesswork answers</h2>
          </div>
        </div>

        <div className="feature-grid">
          {FEATURES.map((f) => (
            <article key={f.step} className="feature-card">
              <span className="feature-step">{f.step}</span>
              <h3>{f.title}</h3>
              <p>{f.desc}</p>
            </article>
          ))}
        </div>
      </section>

      {/* Website Footer */}
      <footer className="site-footer">
        <div className="footer-inner">
          <div className="footer-brand">
            <span className="logo-mark small">A</span>
            <span>ASK MY NOTES — Personal PDF Knowledge Studio</span>
          </div>
          <div className="footer-meta">
            <span>FastAPI · ChromaDB · Groq · React</span>
            <a href="#top">Back to top ↑</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
