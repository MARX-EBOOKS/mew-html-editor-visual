#!/usr/bin/env node
// node gitea-server.js --install   安装 Gitea 仓库和文件页入口，重启 Gitea 后生效
// Linux: --custom /var/lib/gitea/custom --config /etc/gitea/app.ini 或 --gitea-port 3000
// HTTPS 反向代理：--editor-url https://edit.example.org --gitea-url https://git.example.org
// node gitea-server.js --docker    从宿主机连接 Compose 映射端口，不管理容器
// node gitea-server.js [--pdf-root 本地目录或HTTP(S)目录网址] [-p 17000]
import http from "node:http";
import { spawn } from "node:child_process";
import { connect } from "node:net";
import { once } from "node:events";
import { createReadStream, existsSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";

import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: opt } = parseArgs({ options: {
  gitea: { type: "string" },
  custom: { type: "string" },
  config: { type: "string" },
  "gitea-port": { type: "string" },
  "editor-url": { type: "string" },
  "gitea-url": { type: "string" },
  install: { type: "boolean" },
  "no-gitea": { type: "boolean" }, // 只连接，不启动工作目录中的 Gitea
  docker: { type: "boolean" },
  "pdf-root": { type: "string" },
  port: { type: "string", short: "p" },
  lang: { type: "string" }
} });
const port = Number(opt.port || process.env.MEW_EDITOR_PORT || (opt.docker ? 17001 : 17000));
const linux = process.platform === "linux";
const work = opt.gitea || process.env.GITEA_WORK_DIR || (linux ? "/var/lib/gitea" : path.resolve(here, "../MEW_git_editing"));
const custom = path.resolve(opt.custom || process.env.GITEA_CUSTOM || path.join(work, "custom"));
const ini = opt.config || (linux && !opt.gitea && existsSync("/etc/gitea/app.ini") ? "/etc/gitea/app.ini" : path.join(custom, "conf/app.ini"));
const giteaPort = Number(opt["gitea-port"] || process.env.MEW_GITEA_PORT || (opt.docker ? 49100 :
  (opt.config || existsSync(ini)) && readFileSync(ini, "utf8").match(/^\s*HTTP_PORT\s*=\s*(\d+)/im)?.[1] || 3000));
if (!Number.isInteger(giteaPort) || giteaPort < 1 || giteaPort > 65535) throw Error("无效的 Gitea 端口");
if (!Number.isInteger(port) || port < 1 || port > 65535 || port === giteaPort) throw Error("请指定有效且不同于 Gitea 的编辑器端口");
const gitea = "http://127.0.0.1:" + giteaPort;
const editor = new URL(opt["editor-url"] || "http://127.0.0.1:" + port);
const publicGit = opt["gitea-url"] && new URL(opt["gitea-url"]);
for (const url of [editor, publicGit].filter(Boolean)) {
  if (url.href !== url.origin + "/" || (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))))
    throw Error("公开地址须为 HTTPS 站点根地址，本机调试可用 HTTP");
}
const scheme = editor.protocol + "//";
const workspaceDomain = editor.hostname === "127.0.0.1" ? "localhost:" + port : editor.host;
const secure = editor.protocol === "https:" ? "; Secure" : "";

if (opt.install || opt.docker) {
  const dir = opt.docker ? path.join(here, "tmp/gitea-templates") : path.join(custom, "templates/custom");
  const footer = path.join(dir, "footer.tmpl");
  const template = `{{/* MEW Gitea editor */}}
{{if .IsSigned}}
<script nonce="{{ctx.CspScriptNonce}}" data-user="{{.SignedUser.ID}}">
{
  const user = document.currentScript.dataset.user;
  const editor = "${editor.origin}";
  const key = "mew.oauth.${port}." + user;
  const app = "MEW Editor (${port})";
  const settings = "/user/settings/applications";
  const known = localStorage.getItem(key);
  const callback = editor + "/oauth/callback";

  // 仅使用 Gitea 自己的应用创建表单，用户确认后只记住公开的 Client ID。
  if (location.pathname.startsWith(settings)) {
    if (location.hash.startsWith("#mew?")) sessionStorage.setItem(key, location.hash.slice(5));
    const query = sessionStorage.getItem(key);
    if (query) {
      const form = document.getElementById("application-name")?.form;
      const existing = [...document.querySelectorAll(".item-main .item-body .label")].find(el =>
        el.closest(".item-main").querySelector(".item-title")?.textContent.trim() === app);
      const id = existing?.textContent.trim() ||
        (form?.application_name.value === app && form.redirect_uris.value.trim() === callback &&
          !form.confidential_client.checked && document.getElementById("client-id")?.value);
      if (id) {
        localStorage.setItem(key, id);
        sessionStorage.removeItem(key);
        const params = new URLSearchParams(query);
        params.set("client", id);
        location.replace(editor + "/open?" + params);
      } else if (form && location.pathname === settings && location.hash.startsWith("#mew?")) {
        form.closest("details").open = true;
        form.application_name.value = app;
        form.redirect_uris.value = callback;
        form.confidential_client.checked = false;
        form.querySelector("button[type=submit]").textContent = "创建 MEW 公开应用并继续";
        form.scrollIntoView({block:"center"});
      }
    }
  }

  function mount() {
    const ref = document.querySelector(".repo-button-row [data-current-ref-type=branch]");
    if (!ref) return;
    const {currentRepoLink, currentRefShortName: branch, currentTreePath: path} = ref.dataset;
    const actions = document.querySelector(".non-diff-file-content:not(#readme) .file-actions");
    const bar = actions || document.querySelector(".repo-button-row-right");
    if (!bar || bar.querySelector(".mew-buttons")) return;
    const file = actions ? path : "";
    if (file && !/\\.(html?|md|markdown|css|js|json|txt|xml)$/i.test(file)) return;
    const repo = decodeURIComponent(currentRepoLink.slice(1));
    const group = document.createElement("div");
    group.className = "ui mini basic buttons mew-buttons";
    for (const mode of !file || /\\.html?$/i.test(file) ? ["edit","compare"] : ["edit"]) {
      const a = document.createElement("a");
      a.className = "ui button";
      a.textContent = mode === "edit" ? "MEW 编辑" : "对照编辑";
      const params = new URLSearchParams({repo, branch, file, mode, user, server: location.hostname});
      if (!file && path) params.set("dir", path);
      if (known) params.set("client", known);
      a.href = (known ? editor + "/open?" : settings + "#mew?") + params;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      group.append(a);
    }
    bar.prepend(group);
  }
  mount();
  const list = document.querySelector(".repo-home-filelist");
  if (list) new MutationObserver(mount).observe(list, {childList:true, subtree:true});
}
</script>
{{end}}
`;
  mkdirSync(dir, { recursive: true });
  const previous = existsSync(footer) ? readFileSync(footer, "utf8") : "";
  if (previous !== template) {
    if (previous && !previous.startsWith("{{/* MEW Gitea editor */}}"))
      throw Error("已有其他自定义页脚，未覆盖：" + footer);
    writeFileSync(footer, template);
    console.log("已安装：" + footer + "，若 Gitea 已运行，请重启 Gitea 加载入口。");
  }
  if (opt.install) process.exit(0);
}

const defaults = JSON.parse(readFileSync(path.join(here, "reader.settings.json"), "utf8"));
const pdfRoot = opt["pdf-root"] || path.join(here, "../MEW_PDF");
const httpUrl = /^https?:\/\//i;
const pdfBase = httpUrl.test(pdfRoot) ? new URL(pdfRoot) : null;
if (pdfBase) {
  if (pdfBase.username || pdfBase.password || pdfBase.search || pdfBase.hash)
    throw Error("--pdf-root 请使用不含凭据、查询参数和片段的目录网址");
  if (!pdfBase.pathname.endsWith("/")) pdfBase.pathname += "/";
}
const manifest = ".mew-git-reader.json";

function library(repo, source, root) {
  if (source == null) return { title: repo, volumes: [], settings: defaults };
  const config = JSON.parse(source.replace(/^\uFEFF/, ""));
  const volumes = (config.volumes?.length ? config.volumes : [config]).map((v, i) => {
    const id = String(v.id ?? config.id ?? i + 1);
    const directory = v.pages?.directory ?? v.htmlRoot ?? config.htmlRoot ?? ".";
    const dir = path.posix.normalize(directory).replace(/\/$/, "").replace(/^\.$/, "");
    // 配置开头的 ../ 是 pdf/ 的别名，不访问服务器父目录。
    const sourcePdf = (v.pdf?.file ?? v.pdf ?? config.pdf?.file ?? config.pdf);
    const pdf = sourcePdf?.replace(/^\.\.\//, "pdf/");
    const pattern = v.pages?.pattern ?? v.pagePattern ?? config.pagePattern;
    if (!pdf || !pattern) throw Error("卷 " + id + " 缺少 pdf 或 pagePattern");
    if (dir) valid(dir);
    // 远程 PDF 由浏览器直接加载，不让仓库配置触发服务器代取请求。
    let remote;
    if (httpUrl.test(pdf)) {
      remote = new URL(pdf);
      if (remote.username || remote.password) throw Error("PDF 链接不能包含账号密码");
    } else {
      if (!/\.pdf$/i.test(valid(pdf)) || pdf.includes(":")) throw Error("pdf 必须是相对 PDF 路径或 HTTP(S) 链接");
      if (pdfBase) remote = new URL(encode(pdf), pdfBase);
    }
    const list = v.pages?.list ?? (Array.isArray(v.pages) ? v.pages : []);
    return { dir: [root, dir].filter(Boolean).join("/"), pattern: new RegExp(pattern, "i"), list: new Set(list.map(String)),
      pdf: remote ? null : pdf, fallback: sourcePdf !== pdf ? valid(sourcePdf.slice(3)) : null,
      info: { id, title: v.title ?? config.title ?? id, shortTitle: v.shortTitle ?? v.title ?? id,
        pageLabel: v.pageLabel ?? config.pageLabel ?? "{page}", toc: v.toc || [],
        pdfUrl: remote?.href ?? "/api/reader/pdf/" + encodeURIComponent(id) } };
  });
  return { title: config.title || repo, volumes, settings: { ...defaults, ...config.settings } };
}

const sessions = new Map();
function logout(id) {
  const s = sessions.get(id);
  if (!s) return;
  for (const client of s.clients) client.end();
  sessions.delete(id);
}
setInterval(() => {
  for (const [id, s] of sessions) if (Date.now() - s.lastUsed > 8 * 3600000) logout(id);
}, 60000).unref();
const encode = value => value.split("/").map(encodeURIComponent).join("/");
function fail(status, message) { throw Object.assign(Error(message), { status }); }
function valid(file) {
  if (!file || /[\\\x00-\x1f]/.test(file) || file.split("/").some(p => !p || p === "." || p === ".." || p.toLowerCase() === ".git"))
    fail(400, "无效路径");
  return file;
}

async function api(s, route, method = "GET", data) {
  if (Date.now() >= s.expires) {
    if (!s.refresh) fail(401, "请从 Gitea 重新打开");
    s.refreshing ??= exchange(s, { grant_type: "refresh_token", refresh_token: s.refresh })
      .catch(error => { logout(s.id); throw error; }).finally(() => { s.refreshing = null; });
    await s.refreshing;
  }
  const response = await fetch(gitea + "/api/v1/repos/" + encode(s.repo) + route, {
    method, headers: { Authorization: "Bearer " + s.token, "Content-Type": "application/json" },
    redirect: "error", signal: AbortSignal.timeout(60000), body: JSON.stringify(data)
  });
  const result = await response.json();
  if (!response.ok) fail(response.status, "Gitea：" + (result.message || response.status));
  return result;
}

// 固定一次扫描的提交，避免翻页期间分支更新导致目录混用两个版本。
async function index(s) {
  const head = (await api(s, "/branches/" + encode(s.branch))).commit.id;
  if (s.head === head) return;
  const dirs = new Map([["", []]]), pages = new Map(), locations = new Map();
  const manifests = new Set();
  for (let n = 1, count = 0; ; n++) {
    const batch = await api(s, "/git/trees/" + head + "?recursive=true&per_page=1000&page=" + n);
    for (const entry of batch.tree) {
      const parts = entry.path.split("/");
      const name = parts.pop(), dir = parts.join("/");
      if (name === manifest && entry.type === "blob") manifests.add(dir);
      if (name.startsWith(".") || parts.some(p => p.startsWith("."))) continue;
      if (!dirs.has(dir)) dirs.set(dir, []);
      const type = entry.type === "tree" ? "dir" : "file";
      dirs.get(dir).push({ name, path: entry.path, type });
    }
    count += batch.tree.length;
    if (!batch.truncated || count >= batch.total_count) break;
    if (!batch.tree.length) fail(502, "Gitea 文件树分页不完整");
  }
  // 配置和文件树取自同一提交。坏配置不能阻止用户通过普通编辑器修复它。
  let book;
  try {
    let root = s.scope;
    while (root && !manifests.has(root)) root = root.split("/").slice(0, -1).join("/");
    const source = manifests.has(root)
      ? (await read(s, path.posix.join(root, manifest), head)).bytes.toString("utf8") : null;
    book = library(s.repo, source, root);
    for (const v of book.volumes) {
      for (const entry of dirs.get(v.dir) || []) {
        if (entry.type !== "file") continue;
        const match = v.pattern.exec(entry.name);
        const raw = match?.groups?.page ?? match?.[1];
        if (!raw) continue;
        const page = Number.isSafeInteger(Number(raw)) ? Number(raw) : raw;
        if (v.list.size && !v.list.has(String(page))) continue;
        const volume = v.info.id;
        if (!pages.has(volume)) pages.set(volume, new Map());
        const item = { volume, page, path: entry.path };
        pages.get(volume).set(String(page), item);
        locations.set(entry.path, item);
      }
    }
  } catch (error) {
    book = { title: s.repo, volumes: [], settings: defaults, error: "对照配置加载失败：" + error.message };
  }
  if (s.settings) book.settings = s.settings;
  Object.assign(s, { error: null, ...book, head, dirs, pages, locations });
}

const contents = file => "/contents/" + encode(valid(file));
async function read(s, file, ref = s.branch) {
  const item = await api(s, contents(file) + "?ref=" + encodeURIComponent(ref));
  if (item.type !== "file" || item.encoding !== "base64" || item.content == null) fail(400, "无法读取该文件：" + file);
  return { bytes: Buffer.from(item.content, "base64"), mtime: item.sha };
}

async function save(s, file, data, create) {
  const route = contents(file);
  if (typeof data.text !== "string") fail(400, "缺少文件内容");
  const adding = create && !data.overwrite;
  if (!adding && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(data.mtime)) fail(409, "需要重新读取文件版本");
  const body = { branch: s.branch, content: Buffer.from(data.text).toString("base64"),
    message: "MEW: " + (adding ? "create " : "edit ") + file };
  if (!adding) body.sha = data.mtime;
  let result;
  try { result = await api(s, route, adding ? "POST" : "PUT", body); }
  catch (error) {
    if ([400, 409, 422].includes(error.status)) {
      const current = await read(s, file).catch(() => null);
      if (current && (adding || current.mtime !== data.mtime))
        throw Object.assign(Error(adding ? "文件已存在" : "分支中的文件已更改，请重新载入"), {
          status: 409, mtime: current.mtime, code: adding ? "FILE_EXISTS" : "FILE_CHANGED" });
    }
    throw error;
  }
  const change = JSON.stringify({ event: adding ? "rename" : "change", path: file });
  for (const client of s.clients) client.write("data: " + change + "\n\n");
  return { ok: true, path: file, mtime: result.content.sha, commit: result.commit.sha };
}

const mime = { ".html":"text/html; charset=utf-8", ".htm":"text/html; charset=utf-8",
  ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css", ".json":"application/json",
  ".wasm":"application/wasm", ".ttf":"font/ttf", ".woff2":"font/woff2", ".svg":"image/svg+xml",
  ".png":"image/png", ".jpg":"image/jpeg", ".jpeg":"image/jpeg", ".gif":"image/gif", ".webp":"image/webp" };
function send(res, value, type = "application/json; charset=utf-8", status = 200) {
  res.writeHead(status, { "Content-Type": type });
  res.end(Buffer.isBuffer(value) || typeof value === "string" ? value : JSON.stringify(value));
}
function redirect(res, location) {
  res.writeHead(303, { Location: location });
  res.end();
}
async function body(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

// 授权码只回到固定的回调地址；会话只在发起授权的用户、仓库和分支下生效。
const pending = new Map();
const callback = editor.origin + "/oauth/callback";
function authorize(res, url, host, scope) {
  const { client, server } = Object.fromEntries(url.searchParams);
  if (!client || !(publicGit ? server === publicGit.hostname : ["localhost", "127.0.0.1"].includes(server))) fail(400, "请从配置的 Gitea 打开编辑器");
  const state = randomUUID(), nonce = randomUUID(), verifier = randomBytes(32).toString("base64url");
  pending.set(state, { host, scope, nonce, verifier, client, query: url.search });
  setTimeout(() => pending.delete(state), 300000).unref();
  res.setHeader("Set-Cookie", "oauth_" + state + "=" + nonce + "; Path=/oauth/finish; Max-Age=300; HttpOnly; SameSite=Lax" + secure);
  const params = new URLSearchParams({ client_id: client, redirect_uri: callback, response_type: "code",
    scope: "read:user write:repository", state, code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url") });
  return redirect(res, (publicGit?.origin || "http://" + server + ":" + giteaPort) + "/login/oauth/authorize?" + params);
}

async function exchange(s, grant) {
  const response = await fetch(gitea + "/login/oauth/access_token", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    body: new URLSearchParams({ client_id: s.client, ...grant })
  });
  const tokens = await response.json();
  if (!response.ok || !tokens.access_token) fail(401, "Gitea 授权失效，请从仓库重新打开");
  s.token = tokens.access_token;
  s.refresh = tokens.refresh_token || s.refresh;
  s.expires = Date.now() + (tokens.expires_in - 30) * 1000;
}

async function oauth(req, res, url) {
  const state = url.searchParams.get("state"), flow = pending.get(state);
  if (!flow) fail(403, "授权已过期，请从 Gitea 重新打开");
  if (url.pathname === "/oauth/callback") {
    if (url.origin + url.pathname !== callback || flow.code) fail(400, "无效回调");
    flow.code = url.searchParams.get("code");
    if (!flow.code) { pending.delete(state); fail(403, "没有获得 Gitea 授权"); }
    return redirect(res, scheme + flow.host + "/oauth/finish?state=" + state);
  }
  if (url.host !== flow.host || !flow.code || !req.headers.cookie?.split(/; */).includes("oauth_" + state + "=" + flow.nonce))
    fail(403, "请在发起授权的浏览器中完成登录");
  pending.delete(state);
  const { repo, branch, user, server } = Object.fromEntries(new URLSearchParams(flow.query));
  const s = { repo, branch, scope: flow.scope, host: flow.host, client: flow.client, clients: new Set(), lastUsed: Date.now() };
  await exchange(s, { grant_type: "authorization_code", code: flow.code, redirect_uri: callback, code_verifier: flow.verifier });
  const identity = await fetch(gitea + "/api/v1/user", { headers: { Authorization: "Bearer " + s.token }, redirect: "error" });
  if (!identity.ok || String((await identity.json()).id) !== user) fail(403, "Gitea 登录账号已改变，请从仓库重新打开");
  const metadata = await api(s, "");
  s.repo = metadata.full_name;
  s.editable = metadata.permissions?.push === true && !metadata.archived;
  await index(s);
  const id = randomUUID();
  s.id = id;
  sessions.set(id, s);
  // 只记住重新授权所需的工作区参数，不持久化令牌或会话。
  const workspace = new URLSearchParams({ repo, branch, user, server, client: flow.client, dir: flow.scope });
  res.setHeader("Set-Cookie", ["workspace=" + workspace + "; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax" + secure,
    "mew=" + id + "; Path=/; HttpOnly; SameSite=Lax" + secure,
    "oauth_" + state + "=; Path=/oauth/finish; Max-Age=0; HttpOnly; SameSite=Lax"]);
  return redirect(res, "/open" + flow.query);
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

async function open(req, res, url, session) {
  let { repo, branch, file, mode, user } = Object.fromEntries(url.searchParams);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !branch || !/^\d+$/.test(user)) fail(400, "需要 Gitea 用户、仓库和分支");
  valid(repo); valid(branch);
  if (file) valid(file);
  const scope = file ? file.split("/").slice(0, -1).join("/") : url.searchParams.get("dir") || "";
  if (scope) valid(scope);
  const key = [user, repo, branch];
  if (scope) key.push(scope);
  const host = createHash("sha256").update(JSON.stringify(key)).digest("hex").slice(0, 24) + "." + workspaceDomain;
  if (req.headers.host !== host) return redirect(res, scheme + host + url.pathname + url.search);
  if (!session) return authorize(res, url, host, scope);
  let compare = mode === "compare";
  if (!file || compare) await index(session);
  if (compare && session.error) fail(400, session.error);
  if (!file) {
    const folders = [scope];
    for (const dir of folders) {
      const entries = session.dirs.get(dir) || [];
      entries.sort(byName);
      const first = entries.find(e => e.type === "file" && /\.(html?|md|markdown|css|js|json|txt|xml)$/i.test(e.name));
      if (first) {
        file = first.path;
        compare = compare && session.locations.has(file);
        break;
      }
      for (const entry of entries) if (entry.type === "dir") folders.push(entry.path);
    }
    if (!file) fail(404, "当前目录及子目录没有可编辑文件");
  }
  if (!compare) return redirect(res, "/index.html?file=" + encodeURIComponent(file));
  if (!session.volumes.length) fail(404, "请在当前目录或其上级目录添加 " + manifest);
  const item = session.locations.get(file);
  if (!item) fail(404, file ? "此文件未匹配对照阅读配置：" + file : "该分支没有匹配对照阅读配置的卷页");
  return redirect(res, "/reader.html?view=combined&" + new URLSearchParams({ volume: item.volume, page: item.page }));
}

async function pdf(req, res, location) {
  const { size } = await stat(location);
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  const start = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range?.[1] && range[2] ? Math.min(size - 1, Number(range[2])) : size - 1;
  if (start > end) { res.writeHead(416, { "Content-Range": "bytes */" + size }); return res.end(); }
  if (range) res.setHeader("Content-Range", `bytes ${start}-${end}/${size}`);
  res.writeHead(range ? 206 : 200, { "Content-Type": "application/pdf", "Accept-Ranges": "bytes", "Content-Length": end - start + 1 });
  if (req.method === "HEAD") return res.end();
  const stream = createReadStream(location, { start, end });
  res.on("close", () => stream.destroy());
  stream.on("error", () => res.destroy()).pipe(res);
}

async function serve(req, res) {
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const host = req.headers.host || "", origin = scheme + host;
  if (host !== editor.host && host.replace(/^[a-f0-9]{24}\./, "") !== workspaceDomain)
    fail(403, "编辑器主机名不匹配");
  if (!["GET", "HEAD"].includes(req.method) && req.headers.origin !== origin) fail(403, "禁止跨站写入");
  const url = new URL(req.url, origin);
  const route = url.pathname;
  if (route === "/oauth/callback" || route === "/oauth/finish") return oauth(req, res, url);
  if (route === "/titlebar-test-reader.json" || route === "/titlebar-test-editor.json") {
    const manifest = JSON.parse(await readFile(path.join(here, "public", route), "utf8"));
    if (route === "/titlebar-test-reader.json") manifest.start_url = "./reader.html?view=combined";
    return send(res, manifest, "application/manifest+json");
  }
  const id = req.headers.cookie?.match(/(?:^|; *)mew=([\w-]+)/)?.[1];
  const s = sessions.get(id);
  if (s && s.host !== host) fail(403, "会话不匹配");
  if (s) s.lastUsed = Date.now();
  if (route === "/open") return open(req, res, url, s);
  if (route === "/logout") {
    logout(id);
    res.setHeader("Set-Cookie", "mew=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    return send(res, "已退出，请从 Gitea 文件页重新打开。", "text/plain; charset=utf-8");
  }
  if (!s && (route === "/reader.html" || route === "/index.html")) {
    const saved = req.headers.cookie?.match(/(?:^|; *)workspace=([^;]+)/)?.[1];
    if (saved) {
      const params = new URLSearchParams(saved);
      params.set("mode", route === "/reader.html" ? "compare" : "edit");
      return redirect(res, "/open?" + params);
    }
  }
  if (!s) return send(res, "请从 Gitea 分支文件页点击 MEW 编辑或对照编辑。", "text/plain; charset=utf-8", 401);
  const file = url.searchParams.get("path") || "";
  if (route === "/api/events") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write('data: {"event":"ready","path":""}\n\n');
    s.clients.add(res);
    const timer = setInterval(() => res.write(": keepalive\n\n"), 25000);
    res.on("close", () => { clearInterval(timer); s.clients.delete(res); });
    return;
  }
  if (route === "/api/tree") {
    await index(s);
    const entries = s.dirs.get(file) || [];
    entries.sort((a,b) => a.type.localeCompare(b.type) || byName(a, b));
    return send(res, { root: s.repo + "@" + s.branch, entries });
  }
  if (route === "/api/reader/settings") {
    if (req.method === "PUT") s.settings = { ...s.settings, ...JSON.parse(await body(req)) };
    return send(res, s.settings);
  }
  if (route === "/api/reader/config") {
    await index(s);
    if (s.error) fail(400, s.error);
    const items = s.volumes.filter(v => s.pages.has(v.info.id)).map(v => ({
      ...v.info, pages: [...s.pages.get(v.info.id).values()].map(p => p.page).sort((a,b) =>
        typeof a === typeof b ? String(a).localeCompare(String(b), undefined, {numeric:true}) : typeof a === "number" ? 1 : -1)
    }));
    return send(res, { title: s.title, editorAvailable: true, editorRoot: s.repo + "@" + s.branch, volumes: items });
  }
  const [, , , action, volume, page] = route.split("/").map(decodeURIComponent);
  const v = s.volumes.find(v => v.info.id === volume);
  if (route === "/api/reader/locate" || route.startsWith("/api/reader/link/") || route.startsWith("/api/reader/page/")) {
    const item = action === "locate" ? s.locations.get(file) : s.pages.get(volume)?.get(page);
    if (!item) fail(404, "未找到对应卷页");
    if (action !== "page") return send(res, item);
    if (req.method === "PUT") return send(res, await save(s, item.path, JSON.parse(await body(req)), false));
    const { bytes, mtime } = await read(s, item.path);
    return send(res, { ...item, text: bytes.toString(), mtime, editable: s.editable });
  }
  if (route === "/api/file") {
    const { bytes, mtime } = await read(s, file);
    return send(res, { path: file, text: bytes.toString(), mtime, editable: s.editable });
  }
  if (req.method === "POST" && ["/api/save","/api/create"].includes(route)) {
    const data = JSON.parse(await body(req));
    const create = route === "/api/create";
    return send(res, await save(s, data.path, data, create), undefined, create ? 201 : 200);
  }
  if (route.startsWith("/api/reader/pdf/") && v?.pdf) {
    // 以宿主机实际路径为边界，不能用仓库中的配置穿过符号链接读取其他文件。
    const root = await realpath(pdfRoot);
    const primary = path.join(root, v.pdf);
    const target = await realpath(v.fallback && !existsSync(primary) ? path.join(root, v.fallback) : primary);
    const rel = path.relative(root, target);
    if (path.isAbsolute(rel) || rel.split(path.sep)[0] === ".." || !/\.pdf$/i.test(target)) fail(403, "PDF 超出允许目录");
    return pdf(req, res, target);
  }
  if (route.startsWith("/raw/") || route.startsWith("/api/reader/resource/") || route === "/mewde.css") {
    const name = route.startsWith("/api/") ? path.posix.join(v.dir, decodeURIComponent(route.split("/").slice(5).join("/"))) : decodeURIComponent(route.replace(/^\/(raw\/)?/, ""));
    res.setHeader("Content-Security-Policy", "sandbox; script-src 'none'");
    if (name === "mewde.css" && !s.dirs.get("")?.some(e => e.name === name)) {
      return send(res, await readFile(path.join(here, name)), mime[".css"]);
    }
    return send(res, (await read(s, name)).bytes, mime[path.extname(name).toLowerCase()] || "application/octet-stream");
  }
  if (route.startsWith("/api/")) fail(404, "未知接口");
  const [prefix, folder] = route.startsWith("/monaco/") ? ["/monaco/", "node_modules/monaco-editor"]
    : route.startsWith("/vendor/pdfjs/") ? ["/vendor/pdfjs/", "node_modules/pdfjs-dist"] : ["/", "public"];
  const name = route === "/" ? "index.html" : valid(decodeURIComponent(route.slice(prefix.length)));
  if (name.includes(":")) fail(400, "无效路径");
  let data = await readFile(path.join(here, folder, name));
  if (opt.lang && name === "i18n.js") data = "document.currentScript.dataset.language=" + JSON.stringify(opt.lang) + ";\n" + data;
  return send(res, data, mime[path.extname(name)] || "application/octet-stream");
}

const server = http.createServer((req,res) => serve(req,res).catch(error => {
  if (res.headersSent) return res.destroy();
  const result = { error: error.message };
  if (error.status === 409) Object.assign(result, { code: error.code, mtime: error.mtime });
  send(res, result, undefined, error.status || (error.code === "ENOENT" ? 404 : 400));
}));

async function startGitea() {
  const exe = path.resolve(work, linux ? "gitea" : "gitea.exe");
  if (opt.docker || opt["no-gitea"] || !existsSync(exe)) return;
  const socket = connect(giteaPort, "127.0.0.1");
  try {
    await once(socket, "connect");
    return;
  } catch (error) {
    if (error.code !== "ECONNREFUSED") throw error;
  } finally {
    socket.destroy();
  }

  const child = spawn(exe, ["web", "--work-path", path.resolve(work), "--custom-path", custom,
    "--config", path.resolve(ini), "--port", String(giteaPort)], { cwd: work, stdio: "inherit" });
  await once(child, "spawn");
  let stopping = false;
  function stop(signal) {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    if (!signal) return;
    // Windows 控制台会把 Ctrl+C 同时发给两个进程。
    if (linux) child.kill(signal);
    setTimeout(() => child.kill("SIGKILL"), 5000).unref();
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  if (!linux) process.on("SIGBREAK", stop);
  child.once("exit", (code, signal) => {
    if (stopping) return;
    console.error("Gitea 已退出，关闭编辑器", signal || code);
    process.exitCode = 1;
    stop();
  });
}

server.listen(port, "127.0.0.1");
await once(server, "listening");
await startGitea();
console.log("MEW 已就绪，编辑器端口：" + port + "，请从 " + (publicGit?.origin || gitea) + " 的仓库页打开。");

