# 📚 Ask My Notes

A full-stack **Retrieval-Augmented Generation (RAG)** web application for chatting with your PDF notes. Upload one or multiple PDFs, index them into a local ChromaDB vector store, and get grounded answers with page-level source citations powered by Groq.

## ✨ Features

- **Drag & Drop PDF Upload**: Upload single or multiple `.pdf` files directly from the UI (`POST /upload`), with automatic validation and chunking (`800` chars with `100` overlap).
- **Document Vault Management**: View indexed PDFs with page count, chunk count, and file size (`GET /documents`), scope questions to a specific PDF, or remove documents (`DELETE /documents/{filename}`).
- **Grounded Q&A with Citations**: Retrieves the top 4 matching vector chunks from ChromaDB and answers using Groq (`openai/gpt-oss-120b` by default) with deduplicated `filename · p.X` citations.
- **Modern Dark Studio UI**: Sticky website navigation, hero showcase, workflow status rail, quick-start prompt chips, and one-click answer copy.

## 🛠️ Tech Stack

- **Backend**: FastAPI, Uvicorn, ChromaDB, PyPDF, Groq SDK, Python-Dotenv
- **Frontend**: React 19, Vite 8

## ⚙️ Configuration & Setup

### 1. Backend Setup
```bash
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate

pip install -r backend/requirements.txt
```

Copy `backend/.env.example` to `backend/.env` and set your Groq API key:
```env
GROQ_API_KEY=your_groq_api_key_here
GROQ_MODEL=openai/gpt-oss-120b
ALLOWED_ORIGINS=*
```

Start the FastAPI server from `backend/`:
```bash
cd backend
uvicorn main:app --reload --port 8000
```

*(Optional)* Pre-index any PDFs placed in `backend/docs/` from CLI:
```bash
cd backend
python ingest.py
```

### 2. Frontend Setup
```bash
cd frontend
npm install
```

*(Optional)* Copy `frontend/.env.example` to `frontend/.env` if your backend runs on a non-default URL:
```env
VITE_API_URL=http://localhost:8000
```

Start the Vite dev server:
```bash
npm run dev
```

## 📡 API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/` | Server status, indexed chunks, and document count |
| `GET` | `/documents` | List all indexed PDFs and metadata |
| `POST` | `/upload` | Upload and index a PDF into ChromaDB |
| `DELETE` | `/documents/{filename}` | Delete a PDF and its indexed vectors |
| `POST` | `/ask` | Ask a question across all notes or a specific `source` PDF |
