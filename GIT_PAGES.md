# Pure GitHub / GitLab Pages editor

Run `npm ci` and `npm run build:pages` to assemble the static site in a new `dist/` directory. For a different output directory use `npm run build:pages -- path/to/new-directory`. Serve that directory over HTTPS or localhost. Keep `monaco/` beside `public/` even when deploying under a subpath.

## Public Issue submissions

The static editor only accepts Issue submissions. Connect to a public GitHub or GitLab repository with issues enabled. No token is required. To skip the form, set the following in `git-editor.html` before building.

```js
const preset = { provider: "github", repository: "owner/repo", branch: "main", root: "" };
```

Open the site root or append `?file=chapter/page.html` to select a file relative to the configured root. The separate `git-editor.html` entry still shows the connection form. Only the editor is packaged. File browsing uses anonymous provider API requests and is subject to provider limits. Issue mode disables background polling.

**保存到本地** (Ctrl+S) stages a draft in this browser. Replacement actions edit the document without saving. The toolbar action **提出修改** saves pending edits locally and opens a preview. Its count includes all local drafts for this repository, branch and directory. Only the active file starts selected. If it has no draft, select a file manually. Only selected drafts are checked against the remote originals and included in the issue, clipboard and patch. Use **放弃所选草稿** to discard selected local copies after confirmation and reload the originals. Check the paths, context and notes for sensitive content. Short submissions put the body in the form URL, which may remain in browser history. For longer submissions copy the body, or download and attach the patch and add notes manually. Sign in on the provider and confirm publication there. The editor retains drafts because it cannot observe publication. Reverting a file to the remote content and saving removes its draft.

## Importing an Issue

The rendered Issue shows deletions and insertions inline. A hidden `mew-patch` Markdown comment contains the complete Base64-encoded unified patch, including context lines omitted from the preview. Anyone who can read the Issue can recover those lines. Review the downloaded patch before publishing sensitive material. When copying an Issue for import, keep the comment intact and copy the raw Markdown. Editing the visible summary does not change the patch. Check the import preview before applying.

In the local or static editor, use **File → 导入 Issue…**. Paste a public github.com or gitlab.com issue URL, the raw Markdown body, or the patch itself. Self-hosted instances and attachments can use pasted text or a downloaded patch file. Open the same document root used for submission.

Preview the diff, review the HTML and paths, select hunks and apply. The importer handles the editor's unified diff for existing files. It checks original lines and context at the given positions across all selected files before editing. Missing, dirty, read-only or conflicting files block the selection. Each changed document has one undo step. Save explicitly after reviewing. A pure change of newline style is ignored.

## Deployment

- GitHub: run the included **Deploy Git editor to Pages** workflow, then enable GitHub Pages with **GitHub Actions** as the source.
- GitLab: the included `pages` job publishes the same static files as GitLab Pages.
- Pull requests and merge requests run the same syntax and model tests before merge. Pages deployment runs only from the default branch after those tests pass.

## Standalone Issue reader

Run `npm ci` in the editor checkout. Build one series per site from a checkout of the public content repository. For example, with MLRAW next to the editor directory, run these commands separately.

```sh
npm run build:reader -- --source ../MLRAW --repo MARX-EBOOKS/MLRAW --root MEW_BRIEF --pdf-base https://scans.example.org/de/ --out dist-reader-de
npm run build:reader -- --source ../MLRAW --repo MARX-EBOOKS/MLRAW --root MECW_reconv --pdf-base https://scans.example.org/en/ --out dist-reader-en
```

Replace the example scan URLs with public PDF directories. Publish each new output directory on its own domain and open `/reader.html`. Configure the host's default document as `reader.html` to serve it at `/`. Links can include `?volume=16&page=5&mode=visual`. The build includes no editor entry point, connection form or split window.

- `--source` defaults to the working directory. `--root` is the repository-relative folder containing `.mew-reader.json` or `mew-reader.json`. Omit it for a root-level series. In a submodule installation, run `node mew-html-editor-visual/build-reader.mjs --repo MARX-EBOOKS/MLRAW --root MEW_BRIEF` from MLRAW after installing the editor dependencies.
- Defaults are `--provider github --branch main --out dist-reader`. Use `--provider gitlab` for GitLab.com. Build from the target branch. The page list comes from the checkout, while HTML is read via the anonymous provider API and subject to its rate limits. Rebuild when the page list or configuration changes.
- An absolute HTTP(S) `pdf` URL in the reader configuration takes precedence. For local paths, `--pdf-base` appends only the PDF filename to the supplied directory. Without either URL the reader uses the full width for HTML. PDF files are never copied. Use HTTPS on HTTPS sites and allow cross-origin reads from the reader domain on the PDF server. All URLs in the build are public.
- Saving stages local drafts in this browser on this domain. **提出修改** checks selected drafts against the branch and opens the Issue workflow described above. Import patches from the same series root.
