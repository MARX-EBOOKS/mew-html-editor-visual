function readerWindow() {
  const opener = window.ReaderUI?.getPdfViewer ? null : window.opener;
  try { return opener && !opener.closed && opener.ReaderUI?.getPdfViewer ? opener : window; } catch { return window; }
}
function viewer(reader = readerWindow()) { return reader.ReaderUI?.getPdfViewer?.() || window.PdfSelection?.viewer; }
function selection(reader = readerWindow()) { return reader?.PdfSelection || window.PdfSelection; }

export { readerWindow, viewer, selection };
