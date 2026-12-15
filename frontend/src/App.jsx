import { useEffect, useRef, useState } from "react";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:8000";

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

function App() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const [documents, setDocuments] = useState([]);
  const [totalPieces, setTotalPieces] = useState(0);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [backendOnline, setBackendOnline] = useState(true);

  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [notice, setNotice] = useState(null);
  const [copiedIndex, setCopiedIndex] = useState(null);

  const fileInputRef = useRef(null);
  const chatEndRef = useRef(null);
  const workspaceRef = useRef(null);

  async function fetchDocuments() {
    try {
      const res = await fetch(`${API}/documents`);
      if (!res.ok) throw new Error("Offline");
      const data = await res.json();
      setDocuments(data.documents || []);
      setTotalPieces(data.total_pieces || 0);
      setBackendOnline(true);
      setSelectedDoc((prev) =>
        prev && !(data.documents || []).some((d) => d.filename === prev) ? null : prev
      );
    } catch {
      setBackendOnline(false);
    }
  }

  useEffect(() => {
    fetchDocuments();
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  function scrollToWorkspace() {
    workspaceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function triggerUpload() {
    if (!uploading) {
      fileInputRef.current?.click();
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const pdfFiles = files.filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfFiles.length === 0) {
      setNotice({ type: "error", text: "Only .pdf files are supported right now." });
      scrollToWorkspace();
      return;
    }

    scrollToWorkspace();
    setUploading(true);
    let uploadedCount = 0;
    let totalAddedPieces = 0;

    for (const file of pdfFiles) {
      const formData = new FormData();
      formData.append("file", file);

      try {
        const res = await fetch(`${API}/upload`, {
          method: "POST",
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.detail || `Failed to upload ${file.name}`);
        }
        uploadedCount += 1;
        totalAddedPieces += data.pieces_added || 0;
        setDocuments(data.documents || []);
        setTotalPieces(data.total_pieces || 0);
        setBackendOnline(true);
      } catch (err) {
        setNotice({
          type: "error",
          text: err.message || "Upload failed. Check if the backend is running.",
        });
      }
    }

    if (uploadedCount > 0) {
      const label = uploadedCount === 1 ? pdfFiles[0].name : `${uploadedCount} PDFs`;
      setNotice({
        type: "success",
        text: `Indexed ${label} (${totalAddedPieces} chunks ready).`,
      });
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleDeleteDoc(e, filename) {
    e.stopPropagation();
    try {
      const res = await fetch(`${API}/documents/${encodeURIComponent(filename)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to remove document");
      const data = await res.json();
      setDocuments(data.documents || []);
      setTotalPieces(data.total_pieces || 0);
      if (selectedDoc === filename) setSelectedDoc(null);
      setNotice({ type: "success", text: `Removed ${filename} from vault.` });
    } catch {
      setNotice({ type: "error", text: `Could not remove ${filename}.` });
    }
  }

  async function askQuestion(customText) {
    const promptText = (typeof customText === "string" ? customText : question).trim();
    if (!promptText || loading) return;

    setMessages((old) => [...old, { role: "user", text: promptText, scope: selectedDoc }]);
    if (typeof customText !== "string") setQuestion("");
    setLoading(true);

    try {
      const res = await fetch(`${API}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: promptText,
          source: selectedDoc,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Server error");
      setBackendOnline(true);
      setMessages((old) => [
        ...old,
        { role: "bot", text: data.answer, sources: data.sources || [] },
      ]);
    } catch (err) {
      setBackendOnline(false);
      setMessages((old) => [
        ...old,
        {
          role: "bot",
          text: err.message || "Connection lost. Make sure FastAPI is running on port 8000.",
          isError: true,
        },
      ]);
    }
    setLoading(false);
  }

  function handleCopy(text, idx) {
    navigator.clipboard?.writeText(text);
    setCopiedIndex(idx);
    setTimeout(() => setCopiedIndex(null), 1600);
  }

  function onDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(true);
  }

  function onDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
  }

  function onDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer?.files?.length) {
      handleFiles(e.dataTransfer.files);
    }
  }

  const stageIndex = !backendOnline
    ? 0
    : documents.length === 0
      ? 1
      : loading
        ? 3
        : 2;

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

      {/* Proper Sticky Website Header / Navigation */}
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
            <span className={`status-pill ${backendOnline ? "online" : "offline"}`}>
              <span className="pulse-dot" />
              {backendOnline ? `${totalPieces} chunks` : "Offline"}
            </span>
            <button type="button" className="header-cta" onClick={triggerUpload}>
              {uploading ? "Indexing…" : "+ Upload PDF"}
            </button>
          </div>
        </div>
      </header>

      {/* Hero Banner inspired directly by the shared dark-ember / bold typography visual */}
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
                <button type="button" className="secondary-btn" onClick={triggerUpload}>
                  Upload PDF Notes
                </button>
              </div>

              <div className="hero-metrics">
                <div className="metric">
                  <strong>{documents.length}</strong>
                  <span>Indexed PDFs</span>
                </div>
                <div className="metric">
                  <strong>{totalPieces}</strong>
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
              onDragOver={onDragOver}
              onDragLeave={onDragLeave}
              onDrop={onDrop}
              onClick={triggerUpload}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !uploading) {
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
                <strong>{uploading ? "Indexing PDF…" : "Upload PDF Notes"}</strong>
                <span>{dragActive ? "Drop file to index" : "Drag & drop or click to browse"}</span>
              </div>
            </div>

            {notice && (
              <div className={`notice ${notice.type}`}>
                <span>{notice.text}</span>
              </div>
            )}

            <div className="vault-header">
              <span>INDEXED VAULT ({documents.length})</span>
              <span className="chunk-total">{totalPieces} chunks</span>
            </div>

            <div className="doc-list">
              <button
                type="button"
                className={`doc-item all-docs ${selectedDoc === null ? "selected" : ""}`}
                onClick={() => setSelectedDoc(null)}
              >
                <span className="doc-dot" />
                <div className="doc-meta">
                  <strong>All Notes</strong>
                  <small>Search across every indexed PDF</small>
                </div>
              </button>

              {documents.length === 0 ? (
                <div className="empty-vault">
                  No PDFs indexed yet. Upload your first document above.
                </div>
              ) : (
                documents.map((doc) => (
                  <div
                    key={doc.filename}
                    className={`doc-item ${selectedDoc === doc.filename ? "selected" : ""}`}
                    onClick={() =>
                      setSelectedDoc((cur) => (cur === doc.filename ? null : doc.filename))
                    }
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        setSelectedDoc((cur) => (cur === doc.filename ? null : doc.filename));
                      }
                    }}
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
                    <button
                      type="button"
                      className="delete-doc"
                      title={`Remove ${doc.filename}`}
                      onClick={(e) => handleDeleteDoc(e, doc.filename)}
                      aria-label={`Remove ${doc.filename}`}
                    >
                      ×
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Right Main Chat Stage */}
          <main className="stage">
            <div className="stage-header">
              <div className="status-group">
                <span className={`status-pill ${backendOnline ? "online" : "offline"}`}>
                  <span className="pulse-dot" />
                  {backendOnline ? "Engine Online" : "Backend Offline"}
                </span>
                <span className="scope-pill">
                  Scope: <strong>{selectedDoc || "All Notes"}</strong>
                </span>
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
                  onKeyDown={(e) => e.key === "Enter" && askQuestion()}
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

      {/* Proper Website Footer */}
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
