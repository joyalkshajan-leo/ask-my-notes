# Ask My Notes — AWS Deployment Guide

AWS Amplify Hosting serves the **static React frontend** (`frontend/dist/`). It **cannot** run the Python FastAPI backend (`backend/`), so host the two parts separately and connect them with `VITE_API_URL`.

> **Security:** Never zip the entire raw project folder for upload. `backend/.env` (your `GROQ_API_KEY`), `.venv/`, `frontend/node_modules/`, and `backend/notes_db/` must stay excluded. All zips generated in `deploy/` are already clean and gitignored.

---

## Option 1 — Deploy Frontend UI Right Away (Built Assets Zip, Fastest)

1. In **AWS Amplify → Create deployment**:
   - **Source:** `Upload a .zip file`
   - Upload **`deploy/ask-my-notes-amplify-prebuilt.zip`** (contains `index.html` + `assets/` directly at the zip root)
   - **File details:** Select **`My file contains built assets`**
   - **Environment:** **`production`**
2. Click **Deploy**. Your public HTTPS Amplify URL goes live in seconds with zero build errors.

> **Important:** Because Vite bakes `VITE_API_URL` in at **build time**, once your backend is deployed (see Step 2 below), rebuild the frontend with `VITE_API_URL` set and re-upload — or switch to Option 2.

```powershell
# Rebuild prebuilt zip once you have your public backend URL:
cd frontend
$env:VITE_API_URL = "https://your-backend-url"
npm run build
Compress-Archive -Path dist\* -DestinationPath ..\deploy\ask-my-notes-amplify-prebuilt.zip -Force
```

---

## Option 2 — Deploy Frontend via Source Code Zip or Git

- **Zip:** Upload **`deploy/ask-my-notes-amplify-source.zip`** (`frontend/` source files at zip root, no `node_modules/`, no `dist/`).
  - **File details:** `My file contains source code and needs to be built`
  - **Install command:** `npm ci`
  - **Build command:** `npm run build`
  - **Output directory:** `dist`
  - **Node.js version:** `22` (Vite 8 requires Node `>=22.12.0` or `^20.19.0`)
  - **Environment variable:** `VITE_API_URL` = `https://your-backend-url`
- **Git (auto-deploys on push):** Push to `main`, set Amplify **Root directory** to **`frontend`** (or repo root if using `amplify.yml`), set `VITE_API_URL` in **Environment variables**, and deploy.

---

## Step 2 — Deploy the Python FastAPI Backend (`backend/`)

The backend needs a Python/Docker host. Ready-to-use configs are included:
- [backend/Dockerfile](backend/Dockerfile) + [backend/.dockerignore](backend/.dockerignore) (works on **AWS App Runner**, **EC2/ECS**, **Render**, **Railway**)
- [backend/Procfile](backend/Procfile) + [backend/.python-version](backend/.python-version) (buildpack hosts)
- [render.yaml](render.yaml) (Render blueprint)

### Easiest Option: Render (or Railway / AWS App Runner)
1. Push this repo to GitHub (or upload `deploy/ask-my-notes-backend.zip`).
2. Create a Web Service with **Root Directory:** `backend` (Docker is detected automatically from `backend/Dockerfile`, or use:
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `uvicorn main:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path:** `/health`)
3. Set these **Environment Variables**:
   - `GROQ_API_KEY` = your key from https://console.groq.com/keys
   - `GROQ_MODEL` = `openai/gpt-oss-120b`
   - `ALLOWED_ORIGINS` = your AWS Amplify URL (e.g. `https://main.<app-id>.amplifyapp.com`)
   - `DATA_DIR` = `/data` (attach a persistent disk/volume at `/data` to keep uploaded PDFs across restarts)
   - `MAX_UPLOAD_MB` = `25` *(optional)*
4. Copy the public HTTPS URL your backend host gives you (for example `https://ask-my-notes-api.onrender.com`).

> **Memory tip:** ChromaDB + ONNX (`all-MiniLM-L6-v2`) uses noticeable RAM when loaded; prefer at least **1 GB RAM** for reliable PDF indexing in production.

---

## Step 3 — Connect Frontend & Backend

1. Put your backend's HTTPS URL into `VITE_API_URL` (no trailing slash needed, no `/api` suffix).
2. Rebuild/redeploy the Amplify frontend (see Option 1 command or Option 2 redeploy).
3. Test in your browser: upload a text-based PDF, ask a question, and verify citations appear.
