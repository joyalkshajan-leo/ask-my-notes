
import os
import tempfile
from pathlib import Path

# --------------------------------------------------
# 1. DIRECTORY CONFIGURATION
# --------------------------------------------------

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Optional explicit persistent storage path (e.g. Render Disk / Railway Volume / Docker volume).
custom_data_dir = os.getenv("DATA_DIR", "").strip()

# Vercel and other serverless hosts have a read-only filesystem outside /tmp.
# Redirect HOME and XDG_CACHE_HOME before importing chromadb so its ONNX model
# and telemetry caches (evaluated from Path.home() at import time) stay writable.
is_serverless = (
    not custom_data_dir
    and (
        os.getenv("VERCEL") == "1"
        or not os.access(BASE_DIR, os.W_OK)
        or not os.access(os.path.expanduser("~"), os.W_OK)
    )
)

if custom_data_dir:
    DATA_DIR = custom_data_dir
    os.makedirs(DATA_DIR, exist_ok=True)
    if not os.access(os.path.expanduser("~"), os.W_OK):
        os.environ["HOME"] = DATA_DIR
        os.environ["XDG_CACHE_HOME"] = os.path.join(DATA_DIR, ".cache")
elif is_serverless:
    DATA_DIR = os.path.join(tempfile.gettempdir(), "ask-my-notes")
    os.makedirs(DATA_DIR, exist_ok=True)
    os.environ["HOME"] = DATA_DIR
    os.environ["XDG_CACHE_HOME"] = os.path.join(DATA_DIR, ".cache")
else:
    # Use the backend directory during local development.
    DATA_DIR = BASE_DIR

os.environ.setdefault("ANONYMIZED_TELEMETRY", "False")

import chromadb
from chromadb.utils.embedding_functions.onnx_mini_lm_l6_v2 import ONNXMiniLM_L6_V2
from pypdf import PdfReader

if is_serverless:
    ONNXMiniLM_L6_V2.DOWNLOAD_PATH = (
        Path(DATA_DIR) / ".cache" / "chroma" / "onnx_models" / ONNXMiniLM_L6_V2.MODEL_NAME
    )

DB_DIR = os.path.join(DATA_DIR, "notes_db")
DOCS_DIR = os.path.join(DATA_DIR, "docs")

# Create required directories.
os.makedirs(DB_DIR, exist_ok=True)
os.makedirs(DOCS_DIR, exist_ok=True)


# --------------------------------------------------
# 2. CHROMADB INITIALIZATION
# --------------------------------------------------

# Create persistent ChromaDB client.
client = chromadb.PersistentClient(path=DB_DIR)

# Create or connect to the existing collection.
collection = client.get_or_create_collection("my_notes")


# --------------------------------------------------
# 3. TEXT CHUNKING
# --------------------------------------------------

def cut_into_pieces(text: str, size: int = 800, overlap: int = 100):
    """
    Divide text into smaller overlapping chunks.
    """

    if size <= 0:
        raise ValueError("Chunk size must be greater than zero.")

    if overlap < 0 or overlap >= size:
        raise ValueError("Overlap must be smaller than chunk size.")

    pieces = []
    step = size - overlap

    for start in range(0, len(text), step):
        piece = text[start:start + size]

        if piece:
            pieces.append(piece)

        if start + size >= len(text):
            break

    return pieces


# --------------------------------------------------
# 4. DELETE PDF CHUNKS
# --------------------------------------------------

def delete_pdf_chunks(filename: str):
    """
    Remove all indexed chunks belonging to a PDF.
    """

    if collection.count() == 0:
        return

    safe_name = os.path.basename(filename)

    collection.delete(
        where={"source": safe_name}
    )


# --------------------------------------------------
# 5. ADD PDF TO CHROMADB
# --------------------------------------------------

def add_pdf(path: str, batch_size: int = 100):
    """
    Extract PDF text, divide it into chunks,
    and store the chunks in ChromaDB in batches.
    """

    name = os.path.basename(path)

    reader = PdfReader(path)

    ids = []
    documents = []
    metadatas = []

    for page_number, page in enumerate(reader.pages, start=1):

        text = page.extract_text() or ""

        pieces = cut_into_pieces(text)

        for i, piece in enumerate(pieces):

            if piece.strip():
                ids.append(f"{name}-page{page_number}-{i}")
                documents.append(piece)
                metadatas.append(
                    {
                        "source": name,
                        "page": page_number
                    }
                )

    if not ids:
        print(f"Added {name}: 0 pieces")
        return 0

    # Only replace existing chunks once extraction succeeds.
    delete_pdf_chunks(name)

    for start in range(0, len(ids), batch_size):
        end = start + batch_size
        collection.upsert(
            ids=ids[start:end],
            documents=documents[start:end],
            metadatas=metadatas[start:end],
        )

    count = len(ids)
    print(f"Added {name}: {count} pieces")

    return count


# --------------------------------------------------
# 6. LIST UPLOADED DOCUMENTS
# --------------------------------------------------

def list_documents():
    """
    Return indexed PDF documents with their chunk
    counts, page counts, and file sizes.
    """

    chunk_counts = {}
    pages_by_doc = {}

    if collection.count() > 0:

        data = collection.get(
            include=["metadatas"]
        )

        for meta in data.get("metadatas") or []:

            if not meta:
                continue

            src = meta.get("source")

            if not src:
                continue

            chunk_counts[src] = (
                chunk_counts.get(src, 0) + 1
            )

            page = meta.get("page")

            if page is not None:

                pages_by_doc.setdefault(
                    src, set()
                ).add(page)

    # Find PDFs stored on disk.
    files_on_disk = set()

    if os.path.isdir(DOCS_DIR):

        for fname in os.listdir(DOCS_DIR):

            if fname.lower().endswith(".pdf"):
                files_on_disk.add(fname)

    all_names = sorted(
        files_on_disk | set(chunk_counts.keys())
    )

    docs = []

    for name in all_names:

        file_path = os.path.join(DOCS_DIR, name)

        size_bytes = (
            os.path.getsize(file_path)
            if os.path.isfile(file_path)
            else 0
        )

        docs.append(
            {
                "filename": name,
                "pieces": chunk_counts.get(name, 0),
                "pages": len(
                    pages_by_doc.get(name, set())
                ),
                "size_bytes": size_bytes
            }
        )

    return docs


# --------------------------------------------------
# 7. LOCAL PDF PROCESSING
# --------------------------------------------------

if __name__ == "__main__":

    for file in os.listdir(DOCS_DIR):

        if file.lower().endswith(".pdf"):

            add_pdf(
                os.path.join(DOCS_DIR, file)
            )

    print(
        "Total pieces in the notes box:",
        collection.count()
    )
