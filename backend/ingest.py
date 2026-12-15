import os
import chromadb
from pypdf import PdfReader

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_DIR = os.path.join(BASE_DIR, "notes_db")
DOCS_DIR = os.path.join(BASE_DIR, "docs")
os.makedirs(DOCS_DIR, exist_ok=True)

# The notes box, saved in a folder called notes_db
client = chromadb.PersistentClient(path=DB_DIR)
collection = client.get_or_create_collection("my_notes")


def cut_into_pieces(text, size=800, overlap=100):
    pieces = []
    start = 0
    while start < len(text):
        pieces.append(text[start:start + size])
        start = start + size - overlap
    return pieces


def delete_pdf_chunks(filename: str):
    """Remove all indexed chunks belonging to a given PDF filename."""
    if collection.count() == 0:
        return
    collection.delete(where={"source": filename})


def add_pdf(path):
    name = os.path.basename(path)
    reader = PdfReader(path)
    delete_pdf_chunks(name)
    count = 0
    for page_number, page in enumerate(reader.pages, start=1):
        text = page.extract_text() or ""
        for i, piece in enumerate(cut_into_pieces(text)):
            if piece.strip():
                collection.upsert(
                    ids=[f"{name}-page{page_number}-{i}"],
                    documents=[piece],
                    metadatas=[{"source": name, "page": page_number}],
                )
                count = count + 1
    print(f"Added {name}: {count} pieces")
    return count


def list_documents():
    """Return indexed PDF documents with their chunk counts and file sizes."""
    chunk_counts = {}
    pages_by_doc = {}
    if collection.count() > 0:
        data = collection.get(include=["metadatas"])
        for meta in data.get("metadatas") or []:
            if not meta:
                continue
            src = meta.get("source")
            if not src:
                continue
            chunk_counts[src] = chunk_counts.get(src, 0) + 1
            page = meta.get("page")
            if page is not None:
                pages_by_doc.setdefault(src, set()).add(page)

    files_on_disk = set()
    if os.path.isdir(DOCS_DIR):
        for fname in os.listdir(DOCS_DIR):
            if fname.lower().endswith(".pdf"):
                files_on_disk.add(fname)

    all_names = sorted(files_on_disk | set(chunk_counts.keys()))
    docs = []
    for name in all_names:
        file_path = os.path.join(DOCS_DIR, name)
        size_bytes = os.path.getsize(file_path) if os.path.isfile(file_path) else 0
        docs.append({
            "filename": name,
            "pieces": chunk_counts.get(name, 0),
            "pages": len(pages_by_doc.get(name, set())),
            "size_bytes": size_bytes,
        })
    return docs


if __name__ == "__main__":
    for file in os.listdir(DOCS_DIR):
        if file.lower().endswith(".pdf"):
            add_pdf(os.path.join(DOCS_DIR, file))
    print("total places in the notes box:", collection.count())
