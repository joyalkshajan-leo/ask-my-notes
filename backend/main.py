import os
import shutil
from typing import Optional
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from groq import Groq
from ingest import DOCS_DIR, add_pdf, collection, delete_pdf_chunks, list_documents

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b")
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("ALLOWED_ORIGINS", "*").split(",")
    if origin.strip()
]

ai = Groq(api_key=os.getenv("GROQ_API_KEY"))
app = FastAPI(title="Ask My Notes API")

# Allow our React page to talk to this backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS or ["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class Question(BaseModel):
    question: str
    source: Optional[str] = None


@app.get("/")
def home():
    return {
        "status": "running",
        "pieces": collection.count(),
        "documents": len(list_documents()),
    }


@app.get("/documents")
def get_documents():
    return {
        "documents": list_documents(),
        "total_pieces": collection.count(),
    }


def _save_upload_file(upload: UploadFile, dest_path: str) -> None:
    os.makedirs(os.path.dirname(dest_path), exist_ok=True)
    with open(dest_path, "wb") as buffer:
        shutil.copyfileobj(upload.file, buffer)


@app.post("/upload")
async def upload_pdf(file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Please upload a valid .pdf file.")

    safe_name = os.path.basename(file.filename)
    dest_path = os.path.join(DOCS_DIR, safe_name)

    try:
        await run_in_threadpool(_save_upload_file, file, dest_path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to save PDF: {exc}")
    finally:
        await file.close()

    try:
        pieces_added = await run_in_threadpool(add_pdf, dest_path)
    except Exception as exc:
        if os.path.isfile(dest_path):
            os.remove(dest_path)
        raise HTTPException(status_code=400, detail=f"Could not read PDF: {exc}")

    if pieces_added == 0:
        if os.path.isfile(dest_path):
            os.remove(dest_path)
        raise HTTPException(
            status_code=400,
            detail="No selectable text was found in this PDF (scanned/image-only PDFs are not supported yet).",
        )

    total_pieces = await run_in_threadpool(collection.count)
    documents = await run_in_threadpool(list_documents)

    return {
        "filename": safe_name,
        "pieces_added": pieces_added,
        "total_pieces": total_pieces,
        "documents": documents,
    }


@app.delete("/documents/{filename}")
def remove_document(filename: str):
    safe_name = os.path.basename(filename)
    file_path = os.path.join(DOCS_DIR, safe_name)
    delete_pdf_chunks(safe_name)
    if os.path.isfile(file_path):
        os.remove(file_path)
    return {
        "deleted": safe_name,
        "total_pieces": collection.count(),
        "documents": list_documents(),
    }


@app.post("/ask")
def ask(q: Question):
    question_text = q.question.strip()
    if not question_text:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    total = collection.count()
    if total == 0:
        return {
            "answer": "Your notes vault is empty. Upload a PDF on the left to start asking questions.",
            "sources": [],
        }

    query_kwargs = {"query_texts": [question_text], "n_results": min(4, total)}
    if q.source:
        safe_source = os.path.basename(q.source)
        matching = collection.get(where={"source": safe_source}, include=[])
        match_count = len(matching.get("ids") or [])
        if match_count == 0:
            return {
                "answer": f"No indexed chunks found for '{safe_source}'.",
                "sources": [],
            }
        query_kwargs["where"] = {"source": safe_source}
        query_kwargs["n_results"] = min(4, match_count)

    # 1. FIND the best matching pieces of your notes
    results = collection.query(**query_kwargs)
    pieces = results["documents"][0]
    sources = results["metadatas"][0]

    # 2. ADD the pieces and the question into one message
    notes = "\n\n".join(pieces)
    prompt = f"""Answer the question using ONLY these notes.
If the answer is not in the notes, say "Not found in your notes."

Notes:
{notes}

Question: {question_text}"""

    # 3. ANSWER: send it all to the AI on Groq
    reply = ai.chat.completions.create(
        model=GROQ_MODEL,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.2,
    )
    answer = reply.choices[0].message.content
    return {"answer": answer, "sources": sources}
