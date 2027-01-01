"""python gitea-server.py [--docker] [--install] [--no-gitea] [-p PORT]
Dependencies: fastapi, starlette>=0.49.1, uvicorn, httpx. Run a single worker.
"""
import argparse
import asyncio
import base64
from contextlib import asynccontextmanager, suppress
from hashlib import sha256
import json
import mimetypes
import os
from pathlib import Path
import posixpath
import re
import secrets
import sys
from time import monotonic
from types import SimpleNamespace
from urllib.parse import parse_qsl, quote, urlencode, urlsplit
from uuid import uuid4

import httpx
import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response, StreamingResponse

HERE = Path(__file__).resolve().parent
MANIFEST = ".mew-git-reader.json"
FOOTER = r"""{{/* MEW Gitea editor */}}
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
    if (file && !/\.(html?|md|markdown|css|js|json|txt|xml)$/i.test(file)) return;
    const repo = decodeURIComponent(currentRepoLink.slice(1));
    const group = document.createElement("div");
    group.className = "ui mini basic buttons mew-buttons";
    for (const mode of !file || /\.html?$/i.test(file) ? ["edit","compare"] : ["edit"]) {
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
"""


def options(args=None):
    parser = argparse.ArgumentParser(description="MEW Gitea 编辑器")
    for name in ("gitea", "custom", "config", "editor-url", "gitea-url", "pdf-root", "lang"):
        parser.add_argument("--" + name)
    parser.add_argument("--docker", action="store_true")
    parser.add_argument("--install", action="store_true")
    parser.add_argument("--no-gitea", action="store_true", help="只连接，不启动工作目录中的 Gitea")
    parser.add_argument("--port", "-p", type=int, default=os.getenv("MEW_EDITOR_PORT"))
    parser.add_argument("--gitea-port", type=int, default=os.getenv("MEW_GITEA_PORT"))
    o = parser.parse_args(args)
    linux = sys.platform.startswith("linux")
    work = o.gitea or os.getenv("GITEA_WORK_DIR") or ("/var/lib/gitea" if linux else HERE.parent / "MEW_git_editing")
    custom = Path(o.custom or os.getenv("GITEA_CUSTOM") or Path(work) / "custom")
    ini = Path("/etc/gitea/app.ini")
    if o.config or not linux or o.gitea or not ini.exists():
        ini = Path(o.config or custom / "conf/app.ini")
    if o.port is None:
        o.port = 17001 if o.docker else 17000
    if o.gitea_port is None:
        o.gitea_port = 49100 if o.docker else 3000
        if not o.docker and (o.config or ini.exists()):
            match = re.search(r"^\s*HTTP_PORT\s*=\s*(\d+)", ini.read_text("utf8"), re.I | re.M)
            if match:
                o.gitea_port = int(match[1])
    if o.port == o.gitea_port or not all(1 <= n <= 65535 for n in (o.port, o.gitea_port)):
        parser.error("编辑器和 Gitea 需要不同且有效的端口")
    o.git = f"http://127.0.0.1:{o.gitea_port}"
    exe = Path(work).resolve() / ("gitea" if linux else "gitea.exe")
    o.command = None
    if not (o.docker or o.install or o.no_gitea) and exe.is_file():
        o.command = [exe, "web", "--work-path", exe.parent, "--custom-path", custom.resolve(),
                     "--config", ini.resolve(), "--port", str(o.gitea_port)]
    o.editor = urlsplit(o.editor_url or f"http://127.0.0.1:{o.port}")
    o.public = urlsplit(o.gitea_url) if o.gitea_url else None
    for u in filter(None, (o.editor, o.public)):
        if (not u.hostname or u.username is not None or u.path not in ("", "/") or u.query or u.fragment
                or not re.fullmatch(r"[\w.:\[\]-]+", u.netloc) or u.port == 0
                or not (u.scheme == "https" or u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1"))):
            parser.error("公开地址须为 HTTPS 站点根地址，本机调试可用 HTTP")
    o.origin = f"{o.editor.scheme}://{o.editor.netloc}"
    if o.install or o.docker:
        folder = HERE / "tmp/gitea-templates" if o.docker else custom / "templates/custom"
        folder.mkdir(parents=True, exist_ok=True)
        footer = folder / "footer.tmpl"
        template = FOOTER.replace("${editor.origin}", o.origin).replace("${port}", str(o.port))
        old = footer.read_text("utf8") if footer.exists() else ""
        if old and not old.startswith("{{/* MEW Gitea editor */}}"):
            parser.error(f"已有其他自定义页脚，未覆盖：{footer}")
        if old != template:
            footer.write_bytes(template.encode())
            print(f"已安装：{footer}，请重启 Gitea 加载入口。")
    o.pdf_root = o.pdf_root or str(HERE.parent / "MEW_PDF")
    o.base = None
    if re.match("https?://", o.pdf_root, re.I):
        u = urlsplit(o.pdf_root)
        if not u.hostname or u.username is not None or u.query or u.fragment:
            parser.error("--pdf-root 请使用不含凭据、查询参数和片段的目录网址")
        o.base = o.pdf_root.rstrip("/") + "/"
    return o


@asynccontextmanager
async def local_gitea(o, server):
    if not o.command or server is None:
        yield
        return
    try:
        _, writer = await asyncio.open_connection("127.0.0.1", o.gitea_port)
    except ConnectionRefusedError:
        pass
    else:
        writer.close()
        await writer.wait_closed()
        yield
        return

    child = await asyncio.create_subprocess_exec(*o.command, cwd=o.command[0].parent)

    async def watch():
        code = await child.wait()
        if not server.should_exit:
            print(f"Gitea 已退出（{code}），关闭编辑器", file=sys.stderr)
            server.should_exit = True
            server.gitea_failed = True

    task = asyncio.create_task(watch())
    try:
        yield
    finally:
        task.cancel()
        with suppress(ProcessLookupError):
            # Windows 控制台会把 Ctrl+C 同时发给两个进程。
            if os.name != "nt" and child.returncode is None:
                child.terminate()
            try:
                await asyncio.wait_for(child.wait(), 5)
            except asyncio.TimeoutError:
                child.kill()
                await child.wait()


class Failure(Exception):
    def __init__(self, status, message, **details):
        super().__init__(message)
        self.status = status
        self.details = details


def valid(path):
    if (not isinstance(path, str) or re.search(r"[\\\x00-\x1f]", path)
            or any(p.lower() in ("", ".", "..", ".git") for p in path.split("/"))):
        raise Failure(400, "无效路径")
    return path


def natural(value):
    return (isinstance(value, int), [int(p) if p.isdecimal() else p.casefold()
                                   for p in re.split(r"(\d+)", str(value))])


def library(config, dirs, base, root):
    volumes, pages, locations = {}, {}, {}
    for n, v in enumerate(config.get("volumes") or [config], 1):
        vid = str(v.get("id", config.get("id", n)))
        spec = v.get("pages") or {}
        if isinstance(spec, list):
            spec = {"list": spec}
        directory = posixpath.normpath(spec.get("directory", v.get("htmlRoot", config.get("htmlRoot", "."))))
        directory = root if directory == "." else posixpath.join(root, valid(directory))
        pdf = v.get("pdf", config.get("pdf"))
        if isinstance(pdf, dict):
            pdf = pdf.get("file")
        pattern = spec.get("pattern") or v.get("pagePattern") or config.get("pagePattern")
        if not pdf or not pattern:
            raise ValueError(f"卷 {vid} 缺少 pdf 或 pagePattern")
        fallback = valid(pdf[3:]) if pdf.startswith("../") else None
        pdf = re.sub(r"^\.\./", "pdf/", pdf)
        if re.match("https?://", pdf, re.I):
            u = urlsplit(pdf)
            if not u.hostname or u.username is not None:
                raise ValueError("PDF 链接无效或包含账号密码")
            remote = pdf
        else:
            if ":" in valid(pdf) or not pdf.lower().endswith(".pdf"):
                raise ValueError("pdf 必须是相对 PDF 路径或 HTTP(S) 链接")
            remote = base + quote(pdf) if base else None
        info = dict(id=vid, title=v.get("title", config.get("title", vid)),
                    shortTitle=v.get("shortTitle", v.get("title", vid)),
                    pageLabel=v.get("pageLabel", config.get("pageLabel", "{page}")), toc=v.get("toc") or [],
                    pdfUrl=remote or "/api/reader/pdf/" + quote(vid, safe=""))
        volumes[vid] = SimpleNamespace(info=info, directory=directory, pdf=None if remote else pdf, fallback=fallback)
        regex = re.compile(re.sub(r"\(\?<(\w+)>", r"(?P<\1>", pattern), re.I)
        allowed = set(map(str, spec.get("list") or []))
        for entry in dirs.get(directory, []):
            m = regex.search(entry["name"])
            if entry["type"] != "file" or not m or not m.groups():
                continue
            raw = m.groupdict().get("page") or m[1]
            if not raw:
                continue
            page = int(raw) if raw.isdecimal() and int(raw) < 2**53 else raw
            if allowed and str(page) not in allowed:
                continue
            item = dict(volume=vid, page=page, path=entry["path"])
            pages.setdefault(vid, {})[str(page)] = locations[entry["path"]] = item
    return volumes, pages, locations


class Session:
    def __init__(self, http, flow):
        self.http = http
        self.scope = flow.scope
        self.host, self.client = flow.host, flow.client
        self.repo, self.branch = flow.query["repo"], flow.query["branch"]
        self.clients = set()
        self.closed = False
        self.last = monotonic()
        self.refresh = self.head = self.settings = None
        self.token_lock, self.index_lock = asyncio.Lock(), asyncio.Lock()

    def close(self):
        self.closed = True
        for queue in self.clients:
            queue.put_nowait(None)

    async def exchange(self, **grant):
        response = await self.http.post("/login/oauth/access_token", data=dict(client_id=self.client, **grant), timeout=15)
        if not response.is_success or not (tokens := response.json()).get("access_token"):
            raise Failure(401, "Gitea 授权失效，请从仓库重新打开")
        self.token = tokens["access_token"]
        self.refresh = tokens.get("refresh_token") or self.refresh
        self.expires = monotonic() + float(tokens.get("expires_in", 3600)) - 30

    async def api(self, route, method="GET", data=None):
        async with self.token_lock:
            if monotonic() >= self.expires:
                if not self.refresh:
                    raise Failure(401, "请从 Gitea 重新打开")
                try:
                    await self.exchange(grant_type="refresh_token", refresh_token=self.refresh)
                except Exception:
                    self.refresh = None
                    self.close()
                    raise
        response = await self.http.request(method, "/api/v1/repos/" + quote(self.repo) + route,
                                           headers={"Authorization": "Bearer " + self.token}, json=data)
        if response.is_redirect:
            raise Failure(502, "Gitea 返回重定向")
        result = response.json()
        if not response.is_success:
            raise Failure(response.status_code, f"Gitea：{result.get('message') or response.status_code}")
        return result

    async def read(self, file, ref=None):
        item = await self.api("/contents/" + quote(valid(file)) + "?ref=" + quote(ref or self.branch, safe=""))
        if item.get("type") != "file" or item.get("encoding") != "base64" or item.get("content") is None:
            raise Failure(400, "无法读取该文件：" + file)
        return base64.b64decode(item["content"]), item["sha"]

    async def index(self, o):
        async with self.index_lock:
            head = (await self.api("/branches/" + quote(self.branch)))["commit"]["id"]
            if self.head == head:
                return
            dirs, manifests, count, n = {"": []}, set(), 0, 1
            while True:
                batch = await self.api(f"/git/trees/{head}?recursive=true&per_page=1000&page={n}")
                for entry in batch["tree"]:
                    path = entry["path"]
                    directory, name = posixpath.split(path)
                    if name == MANIFEST and entry["type"] == "blob":
                        manifests.add(directory)
                    if any(p.startswith(".") for p in path.split("/")):
                        continue
                    kind = "dir" if entry["type"] == "tree" else "file"
                    dirs.setdefault(directory, []).append(dict(name=name, path=path, type=kind))
                count += len(batch["tree"])
                if not batch.get("truncated") or count >= batch.get("total_count", float("inf")):
                    break
                if not batch["tree"]:
                    raise Failure(502, "Gitea 文件树分页不完整")
                n += 1
            config, error = {}, None
            try:
                root = self.scope
                while root and root not in manifests:
                    root = posixpath.dirname(root)
                volumes, pages, locations = {}, {}, {}
                if root in manifests:
                    path = posixpath.join(root, MANIFEST)
                    config = json.loads((await self.read(path, head))[0].decode("utf-8-sig"))
                    volumes, pages, locations = library(config, dirs, o.base, root)
                settings = {**o.defaults, **(config.get("settings") or {})}
            except Exception as exc:
                error = "对照配置加载失败：" + str(exc)
                config, volumes, pages, locations, settings = {}, {}, {}, {}, o.defaults
            self.title, self.error = config.get("title") or self.repo, error
            if self.settings is None:
                self.settings = settings.copy()
            self.head, self.dirs = head, dirs
            self.volumes, self.pages, self.locations = volumes, pages, locations

    async def save(self, file, data, create=False):
        route = "/contents/" + quote(valid(file))
        if not isinstance(data.get("text"), str):
            raise Failure(400, "缺少文件内容")
        adding = create and not data.get("overwrite")
        body = dict(branch=self.branch, content=base64.b64encode(data["text"].encode()).decode(),
                    message="MEW: " + ("create " if adding else "edit ") + file)
        if not adding:
            if not re.fullmatch(r"[a-f0-9]{40}(?:[a-f0-9]{24})?", str(data.get("mtime"))):
                raise Failure(409, "需要重新读取文件版本")
            body["sha"] = data["mtime"]
        try:
            result = await self.api(route, "POST" if adding else "PUT", body)
        except Failure as exc:
            if exc.status in (400, 409, 422):
                current = None
                with suppress(Exception):
                    _, current = await self.read(file)
                if current and (adding or current != data.get("mtime")):
                    raise Failure(409, "文件已存在" if adding else "分支中的文件已更改，请重新载入",
                                  code="FILE_EXISTS" if adding else "FILE_CHANGED", mtime=current)
            raise
        for queue in self.clients:
            queue.put_nowait(dict(event="rename" if adding else "change", path=file))
        return dict(ok=True, path=file, mtime=result["content"]["sha"], commit=result["commit"]["sha"])

    async def events(self):
        queue = asyncio.Queue()
        self.clients.add(queue)
        try:
            yield 'data: {"event":"ready","path":""}\n\n'
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), 25)
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
                    continue
                if event is None:
                    return
                yield "data: " + json.dumps(event) + "\n\n"
        finally:
            self.clients.discard(queue)


def create_app(o):
    pending, sessions = {}, {}
    o.defaults = json.loads((HERE / "reader.settings.json").read_text("utf8"))
    scheme = o.editor.scheme + "://"
    domain = f"localhost:{o.port}" if o.editor.hostname == "127.0.0.1" else o.editor.netloc
    callback = o.origin + "/oauth/callback"
    cookie = dict(httponly=True, secure=o.editor.scheme == "https", samesite="lax")

    async def cleanup():
        while True:
            await asyncio.sleep(60)
            now = monotonic()
            for key, flow in list(pending.items()):
                if now >= flow.deadline:
                    del pending[key]
            for key, session in list(sessions.items()):
                if session.closed or now - session.last > 28800:
                    sessions.pop(key).close()

    @asynccontextmanager
    async def lifespan(app):
        async with local_gitea(o, getattr(app.state, "server", None)), httpx.AsyncClient(
                base_url=o.git, timeout=60, trust_env=False) as http:
            app.state.http = http
            task = asyncio.create_task(cleanup())
            try:
                yield
            finally:
                task.cancel()
                with suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(lifespan=lifespan, openapi_url=None)

    async def open_editor(q, host, s):
        repo, branch, user, file = (q.get(k, "") for k in ("repo", "branch", "user", "file"))
        if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo, re.ASCII) or not branch or not re.fullmatch("[0-9]+", user):
            raise Failure(400, "需要 Gitea 用户、仓库和分支")
        valid(repo)
        valid(branch)
        if file:
            valid(file)
        scope = posixpath.dirname(file) if file else q.get("dir", "")
        parts = [user, repo, branch]
        if scope:
            parts.append(valid(scope))
        key = json.dumps(parts, separators=(",", ":"), ensure_ascii=False)
        workspace = sha256(key.encode()).hexdigest()[:24] + "." + domain
        if host != workspace:
            return RedirectResponse(scheme + workspace + "/open?" + urlencode(q), 303)
        if not s:
            server, client = q.get("server"), q.get("client")
            if not client or server not in ((o.public.hostname,) if o.public else ("localhost", "127.0.0.1")):
                raise Failure(400, "请从配置的 Gitea 打开编辑器")
            state, nonce, verifier = str(uuid4()), str(uuid4()), secrets.token_urlsafe(32)
            pending[state] = SimpleNamespace(host=host, scope=scope, nonce=nonce, verifier=verifier, client=client,
                                             query=q, deadline=monotonic() + 300, code=None)
            challenge = base64.urlsafe_b64encode(sha256(verifier.encode()).digest()).decode().rstrip("=")
            params = dict(client_id=client, redirect_uri=callback, response_type="code", state=state,
                          scope="read:user write:repository", code_challenge_method="S256", code_challenge=challenge)
            git = o.public.geturl().rstrip("/") if o.public else f"http://{server}:{o.gitea_port}"
            response = RedirectResponse(git + "/login/oauth/authorize?" + urlencode(params), 303)
            response.set_cookie("oauth_" + state, nonce, path="/oauth/finish", max_age=300, **cookie)
            return response
        compare = q.get("mode") == "compare"
        if not file or compare:
            await s.index(o)
        if compare and s.error:
            raise Failure(400, s.error)
        if not file:
            folders = [scope]
            for directory in folders:
                entries = sorted(s.dirs.get(directory, []), key=lambda e: natural(e["name"]))
                file = next((e["path"] for e in entries if e["type"] == "file"
                             and re.search(r"\.(html?|md|markdown|css|js|json|txt|xml)$", e["name"], re.I)), None)
                if file:
                    compare = compare and file in s.locations
                    break
                folders.extend(e["path"] for e in entries if e["type"] == "dir")
            if not file:
                raise Failure(404, "当前目录及子目录没有可编辑文件")
        if not compare:
            return RedirectResponse("/index.html?file=" + quote(file, safe=""), 303)
        if not s.volumes:
            raise Failure(404, "请在当前目录或其上级目录添加 " + MANIFEST)
        target = "/reader.html?view=combined"
        item = s.locations.get(file)
        if not item:
            raise Failure(404, "此文件未匹配对照阅读配置：" + file if file else "该分支没有匹配对照阅读配置的卷页")
        return RedirectResponse(target + "&" + urlencode(dict(volume=item["volume"], page=item["page"])), 303)

    async def oauth(req, route, host, q):
        state = q.get("state")
        flow = pending.get(state)
        if not flow or monotonic() >= flow.deadline:
            raise Failure(403, "授权已过期，请从 Gitea 重新打开")
        if route == "/oauth/callback":
            if host != o.editor.netloc or flow.code:
                raise Failure(400, "无效回调")
            flow.code = q.get("code")
            if not flow.code:
                del pending[state]
                raise Failure(403, "没有获得 Gitea 授权")
            return RedirectResponse(scheme + flow.host + "/oauth/finish?state=" + state, 303)
        if host != flow.host or not flow.code or req.cookies.get("oauth_" + state) != flow.nonce:
            raise Failure(403, "请在发起授权的浏览器中完成登录")
        del pending[state]
        s = Session(app.state.http, flow)
        await s.exchange(grant_type="authorization_code", code=flow.code, redirect_uri=callback, code_verifier=flow.verifier)
        identity = await s.http.get("/api/v1/user", headers={"Authorization": "Bearer " + s.token})
        if not identity.is_success or str(identity.json().get("id")) != flow.query["user"]:
            raise Failure(403, "Gitea 登录账号已改变，请从仓库重新打开")
        metadata = await s.api("")
        s.repo = metadata["full_name"]
        s.editable = (metadata.get("permissions") or {}).get("push") is True and not metadata.get("archived")
        await s.index(o)
        sid = str(uuid4())
        sessions[sid] = s
        response = RedirectResponse("/open?" + urlencode(flow.query), 303)
        workspace = {k: flow.query[k] for k in ("repo", "branch", "user", "server", "client")}
        workspace["dir"] = flow.scope
        response.set_cookie("workspace", urlencode(workspace), max_age=31536000, **cookie)
        response.set_cookie("mew", sid, **cookie)
        response.delete_cookie("oauth_" + state, path="/oauth/finish", **cookie)
        return response

    async def serve(req):
        host = req.headers.get("host", "")
        if host != o.editor.netloc and re.sub(r"^[a-f0-9]{24}\.", "", host) != domain:
            raise Failure(403, "编辑器主机名不匹配")
        if req.method not in ("GET", "HEAD") and req.headers.get("origin") != scheme + host:
            raise Failure(403, "禁止跨站写入")
        route, q = req.scope["path"], dict(req.query_params)
        if route in ("/oauth/callback", "/oauth/finish"):
            return await oauth(req, route, host, q)
        if route in ("/titlebar-test-reader.json", "/titlebar-test-editor.json"):
            manifest = json.loads((HERE / "public" / route[1:]).read_text("utf8"))
            if route == "/titlebar-test-reader.json":
                manifest["start_url"] = "./reader.html?view=combined"
            return JSONResponse(manifest, media_type="application/manifest+json")
        sid = req.cookies.get("mew")
        s = sessions.get(sid)
        if s and s.closed:
            sessions.pop(sid)
            s = None
        if s:
            if s.host != host:
                raise Failure(403, "会话不匹配")
            s.last = monotonic()
        if route == "/open":
            return await open_editor(q, host, s)
        if route == "/logout":
            if s:
                sessions.pop(sid).close()
            response = PlainTextResponse("已退出，请从 Gitea 文件页重新打开。")
            response.delete_cookie("mew", **cookie)
            response.delete_cookie("workspace", **cookie)
            return response
        if not s and route in ("/reader.html", "/index.html") and req.cookies.get("workspace"):
            params = dict(parse_qsl(req.cookies["workspace"]))
            params["mode"] = "compare" if route == "/reader.html" else "edit"
            return RedirectResponse("/open?" + urlencode(params), 303)
        if not s:
            return PlainTextResponse("请从 Gitea 分支文件页点击 MEW 编辑或对照编辑。", 401)
        file = q.get("path", "")
        if route == "/api/events":
            return StreamingResponse(s.events(), media_type="text/event-stream")
        if route in ("/api/tree", "/api/reader/config"):
            await s.index(o)
            root = s.repo + "@" + s.branch
            if route == "/api/tree":
                entries = sorted(s.dirs.get(file, []), key=lambda e: (e["type"], natural(e["name"])))
                return dict(root=root, entries=entries)
            if s.error:
                raise Failure(400, s.error)
            items = [dict(v.info, pages=sorted((p["page"] for p in s.pages[vid].values()), key=natural))
                     for vid, v in s.volumes.items() if vid in s.pages]
            return dict(title=s.title, editorAvailable=True, editorRoot=root, volumes=items)
        if route == "/api/reader/settings":
            if req.method == "PUT":
                s.settings.update(await req.json())
            return s.settings
        if route in ("/api/save", "/api/create") and req.method == "POST":
            data = await req.json()
            create = route == "/api/create"
            return JSONResponse(await s.save(data.get("path"), data, create), 201 if create else 200)
        action, vid, page = (route.split("/", 5)[3:] + ["", "", ""])[:3]
        v = s.volumes.get(vid)
        if route == "/api/file" or route == "/api/reader/locate" or route.startswith(("/api/reader/link/", "/api/reader/page/")):
            item = {"path": file}
            if route != "/api/file":
                item = s.locations.get(file) if action == "locate" else s.pages.get(vid, {}).get(page)
                if not item:
                    raise Failure(404, "未找到对应卷页")
                if action != "page":
                    return item
                if req.method == "PUT":
                    return await s.save(item["path"], await req.json())
            content, version = await s.read(item["path"])
            return dict(item, text=content.decode(errors="replace"), mtime=version, editable=s.editable)
        if route.startswith("/api/reader/pdf/") and v and v.pdf:
            root = Path(o.pdf_root).resolve(strict=True)
            target = root / v.pdf
            if v.fallback and not target.exists():
                target = root / v.fallback
            target = target.resolve(strict=True)
            if not target.is_relative_to(root) or target.suffix.lower() != ".pdf":
                raise Failure(403, "PDF 超出允许目录")
            return FileResponse(target, media_type="application/pdf")
        if route.startswith(("/raw/", "/api/reader/resource/")) or route == "/mewde.css":
            if route.startswith("/api/"):
                if not v:
                    raise Failure(404, "未找到对应卷页")
                name = posixpath.normpath(v.directory + "/" + page if v.directory else page)
            else:
                name = route.removeprefix("/raw/").lstrip("/")
            if name == "mewde.css" and not any(e["name"] == name for e in s.dirs[""]):
                content = (HERE / name).read_bytes()
            else:
                content, _ = await s.read(name)
            return Response(content, media_type=mime(name), headers={"Content-Security-Policy": "sandbox; script-src 'none'"})
        if route.startswith("/api/"):
            raise Failure(404, "未知接口")
        for prefix, folder in (("/monaco/", "node_modules/monaco-editor"),
                               ("/vendor/pdfjs/", "node_modules/pdfjs-dist"), ("/", "public")):
            if route.startswith(prefix):
                name = "index.html" if route == "/" else valid(route[len(prefix):])
                root = (HERE / folder).resolve()
                target = (root / name).resolve()
                if ":" in name or not target.is_relative_to(root):
                    raise Failure(400, "无效路径")
                if not target.is_file():
                    raise Failure(404, "文件不存在")
                if o.lang and name == "i18n.js":
                    prefix_js = "document.currentScript.dataset.language=" + json.dumps(o.lang) + ";\n"
                    return Response(prefix_js.encode() + target.read_bytes(), media_type=mime(name))
                return FileResponse(target, media_type=mime(name))

    @app.api_route("/{path:path}", methods=["GET", "HEAD", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
    async def dispatch(req: Request):
        try:
            result = await serve(req)
            response = result if isinstance(result, Response) else JSONResponse(result)
        except Failure as exc:
            response = JSONResponse(dict(error=str(exc), **exc.details), exc.status)
        except httpx.HTTPError:
            response = JSONResponse({"error": "无法连接 Gitea"}, 502)
        except FileNotFoundError:
            response = JSONResponse({"error": "文件不存在"}, 404)
        except (ValueError, TypeError, KeyError, AttributeError, OSError) as exc:
            response = JSONResponse({"error": str(exc)}, 400)
        response.headers.update({"Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
                                 "X-Content-Type-Options": "nosniff"})
        return response

    return app


def mime(name):
    suffix = posixpath.splitext(name)[1].lower()
    if suffix in (".js", ".mjs"):
        return "text/javascript"
    return mimetypes.guess_type(name)[0] or "application/octet-stream"


if __name__ == "__main__":
    opts = options()
    if not opts.install:
        print("请从", opts.gitea_url or opts.git, "的仓库页打开。")
        app = create_app(opts)
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=opts.port,
                                               access_log=False, lifespan="on", timeout_graceful_shutdown=5))
        app.state.server = server
        server.gitea_failed = False
        server.run()
        if not server.started or server.gitea_failed:
            sys.exit(1)
