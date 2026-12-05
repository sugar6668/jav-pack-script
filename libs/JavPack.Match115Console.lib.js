/**
 * @require JavPack.Req115.lib.js
 */
window.JavPackMatch115Console = class JavPackMatch115Console {
  static zhReg = /中文|中字|字幕|\[[a-z]?hdc[a-z]?\]|[-_\s]+(uc|c|ch|cu|zh)(?![a-z])/i;

  static subtitleFileReg = /\.(srt|ass|ssa|vtt|sub|idx)$/i;
  static subtitleDetectionVersion = 3;
  static pendingCleanups = new Map();
  static metadataCache = new Map();
  static metadataPending = new Map();
  static metadataCacheTtl = 5 * 60 * 1000;
  static crackReg = /破解|解密版|restored|破[\u4E00-\u9FC6]版/i;
  static leakReg = /uncensored[\s._-]*leaked|\buncen\b|無碼流出|流出/i;
  static offlineTaskDirReg = /\.离线-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  static promoClipReg = /(?:^|[^a-z])(?:sample|trailer|preview|advert|promo|promotion|website)(?:$|[^a-z])|广告|廣告|推广|推廣|宣传|宣傳|预告|預告|试看|試看|最新[地位]址|下载地址|下载说明|下载必看|网址|免[责責]|社[区區]最新情[报報]|直播|福利[群包]?|收藏不迷路|read[ ._-]*me/i;
  static DELETE_CONFIRM_HOST_ID = "x-match-delete-confirm-host";

  static formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value < 0) return "";
    if (value < 1024) return `${Math.round(value)} B`;
    const units = ["KB", "MB", "GB", "TB"];
    let scaled = value / 1024;
    let unitIdx = 0;
    while (scaled >= 1024 && unitIdx < units.length - 1) {
      scaled /= 1024;
      unitIdx += 1;
    }
    return `${scaled >= 100 ? scaled.toFixed(1) : scaled.toFixed(2)} ${units[unitIdx]}`;
  }

  static isProtectedContainerDir(req115, rootName = "", parentName = "", code = "") {
    return /^(?:根目录|网盘|115|演员|番号|云下载|115闪推)$/i.test(rootName)
      || /合集|合辑|混放|作品集|收藏|(?:^|\W)(?:collection|downloads?|actors?|movies)(?:$|\W)/i.test(rootName)
      || (/^(?:演员|番号)$/i.test(parentName) && (!code || !req115.archiveMatchesCode?.(rootName, code)));
  }

  static isPromoVideoName(req115, name = "") {
    if (typeof req115?.archiveIsPromo === "function") return req115.archiveIsPromo(name);
    const normalized = String(name || "").normalize("NFKC").trim();
    const compact = normalized.replace(/\.[^.]+$/, "").replace(/[\s._-]+/g, "");
    return this.promoClipReg.test(normalized) || this.promoClipReg.test(compact);
  }

  static escapeHtml(value = "") {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  static sanitizeName(value = "") {
    return String(value).replace(/[\\/:*?"<>|]/g, "").replace(/\s+/g, " ").trim();
  }

  static requestError(message, response = {}) {
    const err = new Error(response?.error_msg || response?.error || message);
    err.errcode = response?.errcode;
    err.response = response;
    return err;
  }

  static getExt(name = "") {
    const ext = String(name).split(".").pop();
    return ext && ext !== name ? ext.toLowerCase() : "mp4";
  }

  static normalizeFile(item) {
    return { ...item, ico: item.ico || this.getExt(item.n) };
  }

  static truncateHoverText(value = "", max = 96) {
    const text = String(value || "");
    if (text.length <= max) return text;
    const head = Math.ceil((max - 1) / 2);
    const tail = Math.floor((max - 1) / 2);
    return `${text.slice(0, head)}…${text.slice(-tail)}`;
  }

  static formatHoverLine(label, value = "", max = 96) {
    const text = String(value || "");
    return `${label}：${this.truncateHoverText(text, max)}`;
  }

  static formatItemTip(file = {}, path = this.formatDirectory(file)) {
    return [
      this.formatHoverLine("视频", file.n || file.name || file.file_name || ""),
      file.s && `大小：${file.s}${file.videoCount ? ` · ${file.videoCount} 个视频` : ""}`,
      this.formatHoverLine("目录", path || ""),
    ].filter(Boolean).join("\n");
  }

  static replaceDirectoryTail(path = "", folderName = "") {
    const text = String(path || "").trim();
    if (!text || text === "目录未知") return folderName;
    return text.includes("/") ? text.replace(/[^/]+$/, folderName) : folderName;
  }

  static formatDirectory(item = {}) {
    if (item.realPath) return String(item.realPath);

    if (Array.isArray(item.paths)) {
      const path = this.formatPathParts(item.paths);
      if (path) return path;
    }

    return item.t || item.pc || "目录未知";
  }

  static formatPathParts(parts = []) {
    return parts
      .map((part) => part?.name || part?.file_name || part?.n)
      .filter((name) => name && name !== "网盘" && name !== "115")
      .join("/");
  }

  static hasCoverFile(files = []) {
    return files.some((file) => /\.cover\.(jpe?g|png|webp|gif)$/i.test(file?.n || ""));
  }

  static getCoverFilename(details = {}) {
    const code = this.sanitizeName(details.code || "cover") || "cover";
    return `${code}.cover.jpg`;
  }

  static async resolveMetadata(req115, cid) {
    if (!req115 || !cid) throw new Error("缺少目录 ID");
    const res = typeof req115.filesAll === "function" && req115.FILES_ALL_PAGINATED
      ? await req115.filesAll(cid)
      : await req115.files(cid, { limit: 1150 });
    if (!res || res.state === false || res.state === 0 || !Array.isArray(res.data)) {
      throw this.requestError("读取目录信息失败", res);
    }
    const files = res.data;
    return {
      realPath: this.formatPathParts(res.path || []),
      hasCover: this.hasCoverFile(files),
      subtitleFiles: files.filter((file) => this.subtitleFileReg.test(file.n || file.name || file.file_name || "")),
    };
  }

  static async getMetadata(req115, cid) {
    const key = String(cid || "");
    if (!key) return this.resolveMetadata(req115, cid);

    const cached = this.metadataCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.value;
    if (this.metadataPending.has(key)) return this.metadataPending.get(key);

    const pending = this.resolveMetadata(req115, cid)
      .then((value) => {
        this.metadataCache.set(key, { value, expiresAt: Date.now() + this.metadataCacheTtl });
        return value;
      })
      .finally(() => this.metadataPending.delete(key));
    this.metadataPending.set(key, pending);
    return pending;
  }

  static subtitleStem(name = "") {
    // Keep only subtitles belonging to the selected video.  A collection
    // directory can contain subtitles for several titles, all of which share
    // the same cid.
    return this.sanitizeName(String(name).replace(/\.[^.]+$/, ""))
      .replace(/(?:[._ -](?:cd|disc|part|pt|ep|e)\d+)(?:[._ -].*)?$/i, "")
      .toLowerCase();
  }

  static belongsToVideoSubtitle(video = {}, subtitle = {}) {
    const videoStem = this.subtitleStem(video.n || video.name || video.file_name || "");
    const subtitleStem = this.subtitleStem(subtitle.n || subtitle.name || subtitle.file_name || "");
    return Boolean(videoStem && subtitleStem && (subtitleStem === videoStem || subtitleStem.startsWith(`${videoStem}.`) || subtitleStem.startsWith(`${videoStem} `) || subtitleStem.startsWith(`${videoStem}-`)));
  }

  static hasMatchingDetailCode(video = {}, attachment = {}, details = {}) {
    return Boolean(this.archiveSafety()?.archiveAttachmentScore(video, attachment, details.code));
  }

  static archiveSafety() {
    const req = window.Req115 || (typeof Req115 !== "undefined" ? Req115 : null);
    return typeof req?.archiveAttachments === "function" ? req : null;
  }

  static belongsToVideoSubtitleFile(video = {}, subtitle = {}, details = {}) {
    const name = subtitle.n || subtitle.name || subtitle.file_name || "";
    if (!this.subtitleFileReg.test(name)) return false;
    return this.hasMatchingDetailCode(video, subtitle, details);
  }

  static belongsToArchiveBundle(video = {}, attachment = {}, details = {}) {
    const name = attachment.n || attachment.name || attachment.file_name || "";
    return Boolean(name && this.hasMatchingDetailCode(video, attachment, details));
  }

  static getArchiveBundleFiles(sourceFiles = [], video = {}, details = {}) {
    return sourceFiles
      .filter((item) => !video?.fid || String(item?.fid || "") !== String(video.fid))
      .filter((item) => this.belongsToArchiveBundle(video, item, details))
      .map((item) => this.normalizeFile(item));
  }

  static getBundleMembers(item = {}) {
    const source = Array.isArray(item.members) && item.members.length ? item.members : [item];
    const seen = new Set();
    return source
      .filter((file) => file?.fid)
      .filter((file) => {
        const fid = String(file.fid);
        if (seen.has(fid)) return false;
        seen.add(fid);
        return true;
      })
      .map((file) => this.normalizeFile(file));
  }

  static getBundleAttachments(sourceFiles = [], videos = [], details = {}) {
    return (this.archiveSafety()?.archiveAttachments(sourceFiles, videos, details.code) || []).map((file) => this.normalizeFile(file));
  }

  static async enrichMetadata(items = [], req115, details = {}) {
    const cids = [...new Set(items
      .filter((item) => item?.cid && (!item.realPath || !item.paths?.length || item.hasCover === undefined || item.subtitleDetectionVersion !== this.subtitleDetectionVersion))
      .map((item) => item.cid))];
    const metadata = new Map();
    // Metadata requests used to fan out with Promise.all.  A fresh card may
    // contain several folders, so resolve them one by one instead.
    for (const cid of cids) {
      try {
        metadata.set(cid, await this.getMetadata(req115, cid));
      } catch (_) {
        metadata.set(cid, null);
      }
    }

    for (const item of items) {
      const meta = metadata.get(item.cid);
      if (!meta) continue;
      if (meta.realPath && !item.realPath) item.realPath = meta.realPath;
      if (item.hasCover === undefined) item.hasCover = meta.hasCover;
      item.subtitleFiles = meta.subtitleFiles
        .filter((subtitle) => this.belongsToVideoSubtitleFile(item, subtitle, details))
        .map((subtitle) => ({ n: subtitle.n || subtitle.name || subtitle.file_name || "", s: subtitle.s || 0 }));
      item.hasSubtitle = Boolean(item.subtitleFiles.length);
      item.subtitleDetectionVersion = this.subtitleDetectionVersion;
    }

    return items;
  }

  static enrichDirectories(items = [], req115, details = {}) {
    return this.enrichMetadata(items, req115, details);
  }

  static buildTargetDir(details = {}) {
    const prefix = this.sanitizeName(details.prefix || details.codeFirstLetter || "未分类");
    const title = this.sanitizeName([details.code, details.title].filter(Boolean).join(" "));
    return ["番号", prefix, title || this.sanitizeName(details.code || "未命名")];
  }

  static buildActorTargetDir(details = {}) {
    const actor = this.sanitizeName(details.actors?.[0] || "");
    const title = this.sanitizeName([details.code, details.title].filter(Boolean).join(" "))
      || this.sanitizeName(details.code || "未命名");
    // 一部影片没有演员资料，此时保留原有番号归档作为可靠的后备路径。
    // 演员目录下还要以作品名分目录，避免同一演员的所有作品直接混在一起。
    return actor ? ["演员", actor, title] : this.buildTargetDir(details);
  }

  static buildArchiveDir(details = {}, mode = "actor", files = []) {
    const base = mode === "code" ? this.buildTargetDir(details) : this.buildActorTargetDir(details);
    const title = this.buildRename(details, files);
    // The final directory segment and its video files describe the same
    // release.  Keep subtitle/crack/leak tags on both, rather than leaving
    // the archive-folder preview with an untagged title.
    return title ? [...base.slice(0, -1), title] : base;
  }

  static buildRename(details = {}, files = []) {
    const code = this.sanitizeName(details.code || "未命名");
    const title = this.sanitizeName(details.title || "");
    const names = files.map((file) => file.n || file.name || file.file_name || "");
    const hasZh = names.some((name) => this.zhReg.test(name));
    const hasCrack = names.some((name) => this.crackReg.test(name));
    const hasLeak = names.some((name) => this.leakReg.test(name));
    // 无码标签仅由当前 JavDB 番号的页面属性决定，不能由资源文件名中的 -U、无码、破解等字样推断。
    const isUncensored = Boolean(details.isUncensored);
    const tags = [hasZh && "[中文]", hasCrack && "[破解]", hasLeak && "[流出]", isUncensored && "[无码]"].filter(Boolean).join("");
    // 标签统一位于番号和作品名之间，例如：LUXU-123 [中文][破解][流出][无码] 作品名。
    return [code, tags, title].filter(Boolean).join(" ");
  }

  static buildRenamedFiles(files = [], rename = "") {
    const sorted = [...files].sort((a, b) => String(a.n || "").localeCompare(String(b.n || "")));
    const names = new Map(sorted.map((file, index) => [
      String(file.fid),
      `${rename}${sorted.length > 1 ? `.${String(index + 1).padStart(2, "0")}` : ""}.${file.ico}`,
    ]));
    return files.map((file) => ({ ...file, n: names.get(String(file.fid)) || file.n }));
  }

  static buildPreview(details = {}, file = {}, mode = "rename", files = []) {
    const normalized = this.normalizeFile(file);
    const sourceFiles = files.length ? files : [normalized];
    const rename = this.buildRename(details, sourceFiles);
    const lines = [];
    if (mode !== "rename") lines.push(this.formatHoverLine("目录", this.buildArchiveDir(details, mode, sourceFiles).join("/")));
    lines.push(this.formatHoverLine("视频", `${rename}.${normalized.ico}`));
    if (mode !== "rename") lines.push("仅移动完整番号匹配的字幕和附件；确认单片目录后清理垃圾");
    return lines.join("\n");
  }

  static renderItem(item, details = {}) {
    const file = this.normalizeFile(item);
    const path = this.formatDirectory(file);
    const members = this.getBundleMembers(item);
    const videoCount = Number(file.videoCount) || members.length;
    const displayName = file.isVrBundle && videoCount > 1 ? `${file.n} 等 ${videoCount} 个视频` : file.n;
    const tip = this.formatItemTip({ ...file, n: displayName, videoCount: file.isVrBundle ? videoCount : 0 }, path);
    const safeName = this.escapeHtml(displayName);
    const safePath = this.escapeHtml(path);
    const safeTip = this.escapeHtml(tip);
    const safeActorDir = this.escapeHtml(this.buildArchiveDir(details, "actor", members).join("/"));
    const safeCodeDir = this.escapeHtml(this.buildArchiveDir(details, "code", members).join("/"));
    const safeActorPreview = this.escapeHtml(this.buildPreview(details, file, "actor", members));
    const safeCodePreview = this.escapeHtml(this.buildPreview(details, file, "code", members));
    const safeRenamePreview = this.escapeHtml(this.buildPreview(details, file));
    const safeSubtitleFiles = this.escapeHtml(JSON.stringify(file.subtitleFiles || []));
    const safeMembers = this.escapeHtml(JSON.stringify(members));
    // The offline flow renders a usable match as soon as the video is known,
    // then continues with rename/subtitle/cover work.  Do not let a second
    // mutation (especially a manual cover upload) queue behind that unfinished
    // work and look like it has started already.
    const offlineFinalizing = Boolean(file.offlineFinalizing);
    const mutationDisabled = offlineFinalizing ? " disabled" : "";
    const coverClass = file.hasCover ? "is-success" : "is-info";
    const coverText = offlineFinalizing ? "离线收尾中" : (file.hasCover ? "已有封面" : "传封面");
    const coverDisabled = file.hasCover || offlineFinalizing ? " disabled" : "";
    const coverTitle = offlineFinalizing
      ? "离线任务正在收尾，请稍后"
      : (file.coverError ? `上次自动上传封面失败：${file.coverError}` : "");
    const safeCoverTitle = this.escapeHtml(coverTitle);
    const cleanupPending = this.pendingCleanups.get(String(file.fid));

    return `
      <div class="zymatch-item" data-fid="${this.escapeHtml(file.fid || "")}" data-cid="${this.escapeHtml(file.cid || "")}" data-vr-bundle="${file.isVrBundle ? "1" : "0"}" data-members="${safeMembers}" data-has-subtitle="${file.hasSubtitle ? "1" : "0"}" data-subtitle-files="${safeSubtitleFiles}" data-offline-finalizing="${offlineFinalizing ? "1" : "0"}">
        <a
          href="javascript:void(0);"
          class="x-match button is-small is-light"
          title="${safeTip}"
          data-pc="${this.escapeHtml(file.pc || "")}"
          data-cid="${this.escapeHtml(file.cid || "")}"
        >
          <span class="x-match-name">${safeName}</span>
          <span class="x-match-dir">${safePath}</span>
        </a>
        <div class="buttons">
          <div class="x-match-archive-dropdown">
            <button class="button is-small is-primary x-match-action x-match-archive-main" title="${safeActorPreview}" data-action="archive" data-archive-mode="actor" data-dir="${safeActorDir}" data-default-dir="${safeActorDir}" data-default-title="${safeActorPreview}" data-cid="${this.escapeHtml(file.cid || "")}" data-fid="${this.escapeHtml(file.fid || "")}" data-n="${this.escapeHtml(file.n)}"${mutationDisabled}>刮削归档</button>
            <button class="button is-small is-primary x-match-archive-toggle" type="button" aria-haspopup="true" aria-expanded="false" aria-label="选择归档方式"${mutationDisabled}>
              <svg class="x-match-archive-icon" xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
            </button>
            <div class="x-match-archive-menu" role="menu">
              <button class="button is-small is-primary x-match-action x-match-archive-code" title="${safeCodePreview}" data-action="archive" data-archive-mode="code" data-dir="${safeCodeDir}" data-cid="${this.escapeHtml(file.cid || "")}" data-fid="${this.escapeHtml(file.fid || "")}" data-n="${this.escapeHtml(file.n)}"${mutationDisabled}>番号归档</button>
            </div>
          </div>
          <button class="button is-small is-link x-match-action" title="${safeRenamePreview}" data-action="rename" data-cid="${this.escapeHtml(file.cid || "")}" data-fid="${this.escapeHtml(file.fid || "")}" data-n="${this.escapeHtml(file.n)}"${mutationDisabled}>重命名</button>
          <button class="button is-small ${coverClass} x-match-action x-match-cover" title="${safeCoverTitle}" data-action="cover" data-cid="${this.escapeHtml(file.cid || "")}" data-fid="${this.escapeHtml(file.fid || "")}" data-n="${this.escapeHtml(file.n)}"${coverDisabled}>${coverText}</button>
          <button class="button is-small is-warning x-match-action x-match-cleanup" data-action="cleanup" data-fid="${this.escapeHtml(file.fid || "")}" title="${this.escapeHtml(cleanupPending?.reason || "")}"${cleanupPending ? "" : ' style="display:none" hidden'}>重试清理</button>
          <button class="button is-small is-danger is-light x-match-action" data-action="delv" data-cid="${this.escapeHtml(file.cid || "")}" data-fid="${this.escapeHtml(file.fid || "")}"${mutationDisabled}>删除文件</button>
          <button class="button is-small is-danger x-match-action" data-action="delf" data-cid="${this.escapeHtml(file.cid || "")}"${mutationDisabled}>删除文件夹</button>
        </div>
      </div>
    `;
  }

  static archiveMatched({ req115, queueOptions, ...args }) {
    return req115.queueMutation("归档", () => this.archiveMatchedNow({ req115, ...args }), queueOptions);
  }

  static async archiveMatchedNow({ req115, item, details, dir }) {
    if (req115.SAFE_ARCHIVE_VERSION !== "2026-10-27.1") throw new Error("请更新 Req115 归档依赖后刷新页面");
    const file = this.normalizeFile(item);
    let source;
    let scanError = "";
    try { source = await req115.archiveReadSource(file.cid); }
    catch (error) {
      // A failed recursive scan never grants cleanup permission. The directly
      // selected files can still be archived when their own directory is verified.
      const root = await req115.archiveDirectory(file.cid);
      const directFiles = root.data.filter((entry) => entry.fid).map((entry) => {
        if (String(entry.cid ?? entry.pid ?? entry.parent_id ?? file.cid) !== String(file.cid)) throw error;
        return { ...entry, fid: String(entry.fid), cid: String(file.cid) };
      });
      source = { scope: { cid: String(file.cid), ids: root.ids, protectedIds: new Set(root.ids.slice(0, -1)) },
        tree: { root, folders: new Map([[String(file.cid), root]]), files: directFiles } };
      scanError = error?.message || "源目录完整扫描未通过";
    }
    const { scope, tree } = source;
    let videos = this.getBundleMembers(item).map((selected) => {
      const actual = tree.files.find((entry) => String(entry.fid) === String(selected.fid));
      if (!actual || !req115.archiveVideo(actual) || !req115.archiveMatchesCode(actual.n, details.code)
        || req115.archiveHasForeignCode(actual.n, details.code)) throw new Error("所选影片的文件归属或完整番号无法确认，已停止归档");
      return this.normalizeFile(actual);
    });
    if (!videos.length) throw new Error("未找到可归档的影片");
    // Extend an explicitly numbered release only to its identically named parts.
    // Another resolution or release of the same title remains in the source.
    if (!item.isVrBundle && videos.length === 1 && req115.archivePart(videos[0].n) != null) {
      const release = (name) => req115.archiveText(name.replace(/\.[^.]+$/, ""))
        .replace(/((?:^|[^A-Z0-9])(?:CD|DISC|PART|PT|EP)[\s._-]*)\d+(?=$|[^A-Z0-9])/, "$1#")
        .replace(/\.\d{2}$/, ".#");
      videos = tree.files.filter((entry) => entry.cid === videos[0].cid && req115.archiveVideo(entry)
        && req115.archiveMatchesCode(entry.n, details.code) && !req115.archiveHasForeignCode(entry.n, details.code)
        && req115.archivePart(entry.n) != null && release(entry.n) === release(videos[0].n)).map((entry) => this.normalizeFile(entry));
    }
    const files = [...videos, ...req115.archiveAttachments(tree.files, videos, details.code).map((entry) => this.normalizeFile(entry))];
    const plan = req115.archiveSourcePlan(scope, tree, videos, files, details.code);
    if (scanError) { plan.type = "unknown"; plan.reason = "源目录扫描不完整，未清理"; }
    const targetDir = (dir?.length ? dir : this.buildArchiveDir(details, "code", videos)).map((part) => this.sanitizeName(part)).filter(Boolean);
    const targetCid = String(await req115.handleDir(targetDir) || "");
    if (!targetCid) throw new Error("目标目录创建失败");
    const target = await req115.archiveDirectory(targetCid);
    const targetNames = target.path.map((part) => req115.archiveName(part));
    if (targetNames.slice(-targetDir.length).join("/") !== targetDir.join("/")
      || target.data.some((entry) => req115.archiveHasForeignCode(req115.archiveName(entry), details.code))) {
      throw new Error("目标目录路径或作品归属无法确认，已停止归档");
    }
    if (scanError) await req115.archiveVerifyFiles(files, scope.cid);
    else req115.archiveCheckCleanupTree(plan, await req115.archiveTree(scope), files, scope.cid);

    if (String(file.cid) !== String(targetCid)) {
      const moveRes = await req115.filesMove(files.map((it) => it.fid), targetCid);
      req115.archiveAck(moveRes, "移动影片及匹配附件");
    }
    let archivedFiles = files.map((entry) => ({ ...entry, cid: targetCid }));
    await req115.archiveVerifyFiles(archivedFiles, targetCid);
    const rename = this.buildRename(details, files);
    const renamedFiles = req115.archiveRenamedFiles(archivedFiles, videos, rename);
    let archiveError = "";
    try {
      const names = Object.fromEntries(renamedFiles.map((entry) => [entry.fid, entry.n]));
      req115.archiveAck(await req115.filesBatchRename({ ...names, [targetCid]: rename }), "重命名归档文件");
      await req115.archiveVerifyFiles(renamedFiles, targetCid);
      archivedFiles = renamedFiles;
    } catch (error) {
      archiveError = error?.message || "重命名结果未确认";
      const current = await req115.archiveDirectory(targetCid);
      archivedFiles = archivedFiles.map((expected) => ({ ...expected,
        n: current.data.find((entry) => String(entry.fid) === String(expected.fid))?.n || expected.n }));
    }

    // 仅把“*.cover.图片扩展名”视为已存在的封面；目标目录已有该封面时不再上传，避免重复封面文件。
    const targetRes = await req115.archiveDirectory(targetCid);
    const targetFiles = targetRes?.data || [];
    const targetPath = this.formatPathParts(targetRes?.path || []) || ["根目录", ...targetDir].join("/");
    let coverError = "";
    let hasCover = this.hasCoverFile(targetFiles);
    if (details.cover && !hasCover) {
      try {
        await this.uploadCoverNow({ req115, cid: targetCid, details, strict: Boolean(item.isVrBundle) });
        hasCover = true;
      } catch (err) {
        // Video archival has already completed.  Return this separately so
        // the caller can refresh its real location without pretending that
        // the cover was applied.
        coverError = err?.message || "封面上传失败";
      }
    }

    const cleanupArgs = { targetCid, archivedFiles };
    const cleanup = archiveError ? { status: "skipped", reason: "重命名未确认，源目录未清理", count: 0 }
      : await req115.archiveCleanSource(plan, cleanupArgs);
    if (cleanup.status === "failed") this.pendingCleanups.set(String(item.fid), { req115, plan, args: cleanupArgs, reason: cleanup.reason });
    else this.pendingCleanups.delete(String(item.fid));

    // The destination listing is already available from the archive flow.
    // Keep an exact delta on the item so Quick View can update the parent card
    // without sending a second 115 search after it closes.
    item.archiveSync = {
      sourceCid: file.cid,
      cid: targetCid,
      realPath: targetPath,
      files: archivedFiles,
      hasCover,
      coverError,
      cleanup,
      archiveError,
    };

    return { cid: targetCid, coverError, archiveError, cleanup };
  }

  static retryCleanup(fid, queueOptions) {
    const pending = this.pendingCleanups.get(String(fid));
    if (!pending) throw new Error("没有可续做的清理记录，请重新核对源目录");
    return pending.req115.queueMutation("重试清理", async () => {
      const cleanup = await pending.req115.archiveCleanSource(pending.plan, pending.args);
      pending.reason = cleanup.reason;
      if (cleanup.status !== "failed") this.pendingCleanups.delete(String(fid));
      return cleanup;
    }, queueOptions);
  }

  static uploadCover({ req115, queueOptions, ...args }) {
    return req115.queueMutation("设置封面", () => this.uploadCoverNow({ req115, ...args }), queueOptions);
  }

  static async uploadCoverNow({ req115, cid, details, strict = false }) {
    if (!details.cover) throw new Error("未找到可用封面");
    const filename = this.getCoverFilename(details);
    const coverRes = await req115.handleCover(details.cover, cid, filename);
    const fileId = typeof req115.getUploadedFileId === "function"
      ? req115.getUploadedFileId(coverRes)
      : coverRes?.data?.file_id || coverRes?.data?.fileid || coverRes?.file_id || coverRes?.fileid;
    if (!fileId) throw new Error("封面上传失败");

    if (typeof req115.setFolderCover === "function") {
      await req115.setFolderCover(cid, fileId);
    } else {
      const editRes = await req115.filesEdit(cid, fileId);
      // A cover upload is not complete until the destination folder accepts it.
      // Keep the fallback as strict as the shared Req115 helper so all manual
      // cover actions report a failed filesEdit instead of showing a false success.
      if (!editRes || editRes.state === false) {
        throw this.requestError("115未能设置目录封面", editRes);
      }
    }
    return fileId;
  }

  static renameMatched({ req115, queueOptions, ...args }) {
    return req115.queueMutation("重命名", () => this.renameMatchedNow({ req115, ...args }), queueOptions);
  }

  static async renameMatchedNow({ req115, item, details = {} }) {
    const file = this.normalizeFile(item);
    const videos = this.getBundleMembers(item);
    let source = null;
    if (typeof req115.archiveReadSource === "function") {
      try { source = await req115.archiveReadSource(file.cid); } catch (_) { source = null; }
    }
    let srts = [];
    if (source?.tree?.files) {
      srts = source.tree.files.filter((entry) => String(entry.cid) === String(file.cid)
        && this.subtitleFileReg.test(entry.n || entry.name || entry.file_name || ""));
    } else if (typeof req115.filesAllSRTs === "function") {
      const res = await req115.filesAllSRTs(file.cid).catch(() => ({ data: [] }));
      srts = Array.isArray(res?.data) ? res.data : [];
    }
    const subtitles = srts.filter((srt) => videos.some((video) => this.belongsToVideoSubtitleFile(video, srt, details)));
    const files = [...videos, ...subtitles.map((srt) => this.normalizeFile(srt))];
    const rename = this.buildRename(details, videos);

    let folderRenamed = false;
    if (source && typeof req115.archiveSourcePlan === "function" && details?.code) {
      const plan = req115.archiveSourcePlan(source.scope, source.tree, videos, files, details.code);
      folderRenamed = plan?.type === "single";
    }

    const renameOptions = {
      rename,
      renameTxt: { zh: " [中文]", crack: "", no: ".${no}", sep: "-" },
      zh: false,
      crack: false,
    };
    let renameObj = null;
    let response;
    if (typeof req115.buildRenameObject === "function" && typeof req115.filesBatchRename === "function") {
      renameObj = req115.buildRenameObject(files, file.cid, renameOptions);
      if (!folderRenamed) delete renameObj[file.cid];
      if (!Object.keys(renameObj).length) throw new Error("没有可重命名的文件");
      response = await req115.filesBatchRename(renameObj);
    } else {
      if (!folderRenamed) throw new Error("安全保护：当前依赖版本不支持仅重命名影片文件，请更新 Req115 后重试");
      response = await req115.handleRename(files, file.cid, renameOptions);
    }
    if (response?.state !== true && response?.state !== 1) throw this.requestError("重命名失败", response);
    this.metadataCache.delete(String(file.cid));

    return { file, rename, folderRenamed, renameObj };
  }

  static deleteMatched({ req115, queueOptions, ...args }) {
    return req115.queueMutation(args.action === "delf" ? "删除文件夹" : "删除文件", () => this.deleteMatchedNow({ req115, ...args }), queueOptions);
  }

  static async inspectFolderDelete({ req115, item, details = {} }) {
    const file = this.normalizeFile(item);
    const videos = this.getBundleMembers(item);
    const cid = String(file.cid || "").trim();
    if (!cid || cid === "0") throw new Error("安全保护：不能删除根目录或无效目录");
    if (typeof req115.archiveReadSource !== "function" || typeof req115.archiveDirectory !== "function") {
      throw new Error("请更新 Req115 归档依赖后刷新页面再删除文件夹");
    }
    const { scope, tree } = await req115.archiveReadSource(cid);
    if (!scope?.ids || scope.ids.length < 2) {
      throw new Error("安全保护：无法确认该目录的父目录，已停止删除文件夹");
    }
    const parentCid = String(scope.ids.at(-2) || "");
    if (!parentCid) throw new Error("安全保护：无法确认父目录 ID，已停止删除文件夹");
    const rootName = req115.archiveName(tree.root.path.at(-1));
    const parentName = req115.archiveName(tree.root.path.at(-2));
    const code = details?.code || "";
    if (this.isProtectedContainerDir(req115, rootName, parentName, code)) {
      throw new Error(`安全保护：目录“${rootName}”属于系统或共享容器目录，禁止整目录删除，请改用“删除文件”`);
    }

    let targetCid = cid;
    let targetParentCid = parentCid;
    let targetName = rootName;
    let targetParentName = parentName;
    let targetPath = this.formatPathParts(tree.root.path || []) || rootName;
    let promotedOfflineWrapper = false;

    // If the matched video lives inside a single release subfolder under an
    // unfinished `<CODE>.离线-<uuid>` task folder, include that wrapper folder
    // when it contains nothing else so deleting doesn't leave an empty shell.
    if (scope.ids.length >= 3 && this.offlineTaskDirReg.test(parentName)) {
      const grandParentCid = String(scope.ids.at(-3) || "");
      const grandParentName = req115.archiveName(tree.root.path.at(-3));
      if (grandParentCid && !this.isProtectedContainerDir(req115, parentName, grandParentName, code)) {
        try {
          const parentDir = await req115.archiveDirectory(parentCid, scope.ids.slice(0, -1));
          if (Array.isArray(parentDir?.data) && parentDir.data.length === 1) {
            const sole = parentDir.data[0];
            const soleFid = typeof req115.archiveId === "function" ? req115.archiveId(sole.fid) : String(sole.fid ?? "");
            const soleCid = typeof req115.archiveId === "function"
              ? req115.archiveId(sole.cid ?? sole.file_id)
              : String(sole.cid ?? sole.file_id ?? "");
            if ((!soleFid || soleFid === "0") && soleCid === cid) {
              targetCid = parentCid;
              targetParentCid = grandParentCid;
              targetName = parentName;
              targetParentName = grandParentName;
              targetPath = this.formatPathParts(parentDir.path || tree.root.path.slice(0, -1)) || parentName;
              promotedOfflineWrapper = true;
            }
          }
        } catch (_) {
          // Fall back to deleting only the verified child folder when the
          // wrapper directory cannot be inspected cleanly.
        }
      }
    }

    const selectedFids = new Set(videos.map((video) => String(video.fid)));
    const rawSizes = tree.files
      .filter((entry) => selectedFids.has(String(entry.fid)))
      .map((entry) => Number(entry.s ?? entry.size))
      .filter((size) => Number.isFinite(size) && size > 0);
    const fallbackSizes = videos
      .map((video) => Number(video.bytes ?? video.s ?? video.size))
      .filter((size) => Number.isFinite(size) && size > 0);
    const mainSizes = rawSizes.length ? rawSizes : fallbackSizes;
    const promoLimit = Number(req115.TASK_VIDEO_MAX_BYTES) || 150 * 1024 ** 2;

    const getRelPrefix = (folderCid) => {
      const folder = tree.folders.get(String(folderCid));
      if (!folder?.ids || !Array.isArray(folder.path)) return "";
      const targetIdx = folder.ids.indexOf(targetCid);
      if (targetIdx < 0) return "";
      return folder.path
        .slice(targetIdx + 1)
        .map((part) => req115.archiveName(part))
        .filter(Boolean)
        .join("/");
    };

    const selectedFiles = [];
    const foreignFiles = [];
    const promoVideos = [];
    const otherFiles = [];
    let totalSize = 0;

    for (const entry of tree.files) {
      const fid = String(entry.fid || "");
      const name = req115.archiveName(entry);
      const rawSize = entry.s ?? entry.size;
      const size = /^\d+$/.test(String(rawSize)) ? Number(rawSize) : NaN;
      if (Number.isFinite(size) && size > 0) totalSize += size;
      const prefix = getRelPrefix(entry.cid);
      const displayPath = prefix ? `${prefix}/${name}` : name;
      const isVideo = Boolean(req115.archiveVideo?.(entry));
      const baseRecord = { fid, cid: String(entry.cid || cid), name, displayPath, size, isVideo };

      if (selectedFids.has(fid)) {
        selectedFiles.push({ ...baseRecord, category: "selected", tag: "当前影片" });
        continue;
      }

      const isPromoName = this.isPromoVideoName(req115, name);
      const hasForeignCode = Boolean(code && req115.archiveHasForeignCode?.(name, code, { ignoreAdTokens: isPromoName }));
      const matchesCode = Boolean(code && req115.archiveMatchesCode?.(name, code));
      const isSmallerThanMain = !mainSizes.length || (Number.isFinite(size) && size < Math.min(...mainSizes));
      const isPromoVideo = isVideo && isPromoName && !matchesCode && !hasForeignCode
        && Number.isFinite(size) && size > 0 && size <= promoLimit && isSmallerThanMain;
      const isOtherVideo = isVideo && !matchesCode && !isPromoVideo;

      if (hasForeignCode || isOtherVideo) {
        foreignFiles.push({ ...baseRecord, category: "foreign", tag: isVideo ? "其他影片" : "其他番号" });
      } else if (isPromoVideo) {
        promoVideos.push({ ...baseRecord, category: "promo", tag: "疑似广告" });
      } else {
        otherFiles.push({ ...baseRecord, category: "other", tag: "附带文件" });
      }
    }

    const subfolders = [];
    const foreignSubfolders = [];
    for (const [folderId, folder] of tree.folders) {
      if (folderId === targetCid) continue;
      const folderName = req115.archiveName(folder.path.at(-1));
      const relPath = getRelPrefix(folderId) || folderName;
      const record = { cid: String(folderId), name: folderName, displayPath: relPath };
      subfolders.push(record);
      if (folderId !== cid && code && req115.archiveHasForeignCode?.(folderName, code)) {
        foreignSubfolders.push(record);
      }
    }

    const isMarkedShared = Boolean(
      req115.archiveSharedSource?.(cid)
      || (targetCid !== cid && req115.archiveSharedSource?.(targetCid)),
    );
    const hasForeign = foreignFiles.length > 0 || foreignSubfolders.length > 0;
    const riskLevel = (hasForeign || isMarkedShared) ? "warn" : (promoVideos.length > 0 ? "caution" : "normal");
    const deletedCids = [...new Set([targetCid, cid, ...tree.folders.keys()].map(String).filter(Boolean))];

    return {
      cid,
      parentCid,
      rootName,
      parentName,
      code,
      targetCid,
      targetParentCid,
      targetName,
      targetParentName,
      targetPath,
      promotedOfflineWrapper,
      deletedCids,
      selectedFiles,
      foreignFiles,
      promoVideos,
      otherFiles,
      subfolders,
      foreignSubfolders,
      totalFiles: tree.files.length,
      totalSize,
      isMarkedShared,
      hasForeign,
      riskLevel,
    };
  }

  static formatFolderDeleteConfirmText(inspection) {
    const lines = [];
    if (inspection.riskLevel === "warn") {
      lines.push("【注意：目录内检测到其他影片/不同番号文件或共享标记】");
    } else if (inspection.riskLevel === "caution") {
      lines.push(`【提示：目录内含 ${inspection.promoVideos.length} 个疑似广告/宣传小视频】`);
    }
    lines.push(`目标文件夹：${inspection.targetPath}`);
    if (inspection.promotedOfflineWrapper) {
      lines.push("（外层离线任务目录仅包含该子目录，将一并移入回收站）");
    }
    const sizeText = inspection.totalSize > 0 ? `，总大小 ${this.formatBytes(inspection.totalSize)}` : "";
    lines.push(`包含 ${inspection.totalFiles} 个文件${inspection.subfolders.length ? `、${inspection.subfolders.length} 个子目录` : ""}${sizeText}`);

    const listed = [
      ...inspection.foreignFiles,
      ...inspection.promoVideos,
      ...inspection.selectedFiles,
      ...inspection.otherFiles,
    ];
    if (listed.length) {
      lines.push("");
      listed.slice(0, 15).forEach((entry) => {
        const bytes = this.formatBytes(entry.size);
        lines.push(`- [${entry.tag}] ${entry.displayPath}${bytes ? ` (${bytes})` : ""}`);
      });
      if (listed.length > 15) lines.push(`… 另有 ${listed.length - 15} 个文件`);
    }
    lines.push("", "确认将整个文件夹移入 115 回收站吗？");
    return lines.join("\n");
  }

  static confirmFolderDelete(inspection) {
    if (typeof document === "undefined" || !document.body || typeof document.createElement !== "function") {
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        return Promise.resolve(Boolean(window.confirm(this.formatFolderDeleteConfirmText(inspection))));
      }
      return Promise.resolve(false);
    }

    document.getElementById(this.DELETE_CONFIRM_HOST_ID)?.remove();

    const host = document.createElement("div");
    host.id = this.DELETE_CONFIRM_HOST_ID;
    const useShadow = typeof host.attachShadow === "function";
    const container = useShadow ? host.attachShadow({ mode: "open" }) : host;

    const title = inspection.riskLevel === "warn"
      ? "确认删除文件夹（包含其他影片或混放标记）"
      : inspection.riskLevel === "caution"
        ? "确认删除文件夹（含附带小视频）"
        : "确认删除文件夹";
    const confirmLabel = inspection.riskLevel === "warn" ? "仍然删除整个文件夹" : "确认删除文件夹";

    const warnReasons = [];
    if (inspection.foreignFiles.length) warnReasons.push(`检测到 ${inspection.foreignFiles.length} 个其他视频或不同番号文件`);
    if (inspection.foreignSubfolders.length) warnReasons.push(`检测到 ${inspection.foreignSubfolders.length} 个不同番号子目录`);
    if (inspection.isMarkedShared) warnReasons.push("该目录曾被标记为共享/混放目录");

    const noticeText = inspection.riskLevel === "warn"
      ? `安全提示：${warnReasons.join("；")}。确认后整个文件夹及内部全部内容将移入 115 回收站，请仔细核对后再决定。`
      : inspection.riskLevel === "caution"
        ? `提示：目录内除当前影片外还包含 ${inspection.promoVideos.length} 个疑似广告/宣传小视频，确认后将连同文件夹一并移入 115 回收站。`
        : "确认后该文件夹及内部全部文件将移入 115 回收站。";

    const summaryParts = [
      `共 ${inspection.totalFiles} 个文件`,
      inspection.subfolders.length ? `${inspection.subfolders.length} 个子目录` : "",
      inspection.totalSize > 0 ? `总大小 ${this.formatBytes(inspection.totalSize)}` : "",
    ].filter(Boolean).join(" · ");

    const orderedEntries = [
      ...inspection.foreignSubfolders.map((folder) => ({
        displayPath: `${folder.displayPath}/`,
        tag: "其他番号目录",
        category: "foreign",
        sizeText: "",
      })),
      ...[
        ...inspection.foreignFiles,
        ...inspection.promoVideos,
        ...inspection.selectedFiles,
        ...inspection.otherFiles,
      ].map((entry) => ({
        displayPath: entry.displayPath,
        tag: entry.tag,
        category: entry.category,
        sizeText: this.formatBytes(entry.size),
      })),
    ];

    const maxDisplay = 30;
    const rowsHtml = orderedEntries.slice(0, maxDisplay).map((entry) => `
      <li class="item item-${this.escapeHtml(entry.category)}">
        <span class="tag tag-${this.escapeHtml(entry.category)}">${this.escapeHtml(entry.tag)}</span>
        <span class="name" title="${this.escapeHtml(entry.displayPath)}">${this.escapeHtml(entry.displayPath)}</span>
        <span class="size">${this.escapeHtml(entry.sizeText)}</span>
      </li>
    `).join("");
    const extraCount = orderedEntries.length - maxDisplay;
    const moreHtml = extraCount > 0 ? `<li class="item item-more">… 另有 ${extraCount} 项未展开</li>` : "";
    const emptyHtml = !orderedEntries.length ? `<li class="item item-more">（空目录）</li>` : "";
    const wrapperNoteHtml = inspection.promotedOfflineWrapper
      ? `<div class="wrapper-note">外层离线任务目录仅包含该子目录，将一并删除以避免残留空目录。</div>`
      : "";

    container.innerHTML = `<style>
      :host { color-scheme: light dark; font: 14px/1.55 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
      * { box-sizing: border-box; }
      dialog { width: min(560px, calc(100vw - 28px)); max-height: calc(100vh - 28px); margin: auto; padding: 0; border: 1px solid #8884; border-radius: 12px; color: CanvasText; background: Canvas; font: inherit; box-shadow: 0 20px 60px #0006; overflow: hidden; }
      dialog::backdrop { background: #0008; backdrop-filter: blur(2px); }
      .panel { display: flex; flex-direction: column; max-height: calc(100vh - 28px); }
      header { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px 12px; border-bottom: 1px solid #8883; }
      h2 { margin: 0; font-size: 16px; font-weight: 700; line-height: 1.35; }
      .close-btn { border: 0; background: transparent; color: GrayText; font-size: 22px; line-height: 1; padding: 2px 6px; border-radius: 6px; cursor: pointer; }
      .close-btn:hover { background: #8882; color: CanvasText; }
      .body { padding: 14px 20px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; }
      .path-box { padding: 8px 10px; border-radius: 8px; background: #8881; border: 1px solid #8883; font-size: 12.5px; word-break: break-all; }
      .path-label { color: GrayText; margin-right: 4px; }
      .wrapper-note { margin-top: 4px; font-size: 12px; color: #2563eb; }
      .notice { padding: 10px 12px; border-radius: 8px; font-size: 13px; border: 1px solid transparent; }
      .notice-warn { background: #dc262618; border-color: #dc26264d; color: #b91c1c; }
      .notice-caution { background: #d9770618; border-color: #d977064d; color: #92400e; }
      .notice-normal { background: #8881; border-color: #8883; color: GrayText; }
      @media (prefers-color-scheme: dark) {
        .notice-warn { color: #fca5a5; }
        .notice-caution { color: #fcd34d; }
        .wrapper-note { color: #93c5fd; }
      }
      .summary { font-size: 12.5px; color: GrayText; }
      .list { list-style: none; margin: 0; padding: 6px; max-height: 230px; overflow-y: auto; border: 1px solid #8883; border-radius: 8px; display: flex; flex-direction: column; gap: 4px; }
      .item { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 6px; font-size: 12.5px; }
      .item-foreign { background: #dc262614; }
      .item-promo { background: #d9770612; }
      .item-more { color: GrayText; justify-content: center; }
      .tag { flex: 0 0 auto; font-size: 11px; font-weight: 600; padding: 1px 6px; border-radius: 999px; white-space: nowrap; }
      .tag-foreign { background: #dc2626; color: #fff; }
      .tag-promo { background: #d97706; color: #fff; }
      .tag-selected { background: #2563eb; color: #fff; }
      .tag-other { background: #8883; color: CanvasText; }
      .name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .size { flex: 0 0 auto; font-variant-numeric: tabular-nums; color: GrayText; white-space: nowrap; }
      footer { display: flex; justify-content: flex-end; gap: 10px; padding: 12px 20px 16px; border-top: 1px solid #8883; }
      .btn { min-height: 34px; padding: 6px 14px; border-radius: 7px; border: 1px solid #8886; background: Canvas; color: CanvasText; font: inherit; font-weight: 500; cursor: pointer; }
      .btn:hover { background: #8882; }
      .btn:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
      .btn-danger { border-color: #dc2626; background: #dc2626; color: #fff; }
      .btn-danger:hover { background: #b91c1c; border-color: #b91c1c; }
    </style>
    <dialog aria-labelledby="x-match-delete-title">
      <div class="panel">
        <header>
          <h2 id="x-match-delete-title">${this.escapeHtml(title)}</h2>
          <button type="button" class="close-btn" data-cancel aria-label="关闭">×</button>
        </header>
        <div class="body">
          <div class="path-box">
            <span class="path-label">目标目录：</span><span>${this.escapeHtml(inspection.targetPath)}</span>
            ${wrapperNoteHtml}
          </div>
          <div class="notice notice-${this.escapeHtml(inspection.riskLevel)}">${this.escapeHtml(noticeText)}</div>
          <div class="summary">${this.escapeHtml(summaryParts)}</div>
          <ul class="list">${rowsHtml}${moreHtml}${emptyHtml}</ul>
        </div>
        <footer>
          <button type="button" class="btn" data-cancel>取消</button>
          <button type="button" class="btn btn-danger" data-confirm>${this.escapeHtml(confirmLabel)}</button>
        </footer>
      </div>
    </dialog>`;

    const dialog = container.querySelector("dialog");
    if (!dialog || typeof dialog.showModal !== "function") {
      host.remove();
      if (typeof window !== "undefined" && typeof window.confirm === "function") {
        return Promise.resolve(Boolean(window.confirm(this.formatFolderDeleteConfirmText(inspection))));
      }
      return Promise.resolve(false);
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (confirmed) => {
        if (settled) return;
        settled = true;
        try { if (dialog.open) dialog.close(); } catch (_) {}
        host.remove();
        resolve(Boolean(confirmed));
      };

      container.querySelectorAll("[data-cancel]").forEach((node) => {
        node.addEventListener("click", () => finish(false));
      });
      container.querySelector("[data-confirm]")?.addEventListener("click", () => finish(true));
      dialog.addEventListener("click", (event) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
          finish(false);
        }
      });
      dialog.addEventListener("cancel", (event) => {
        event.preventDefault();
        finish(false);
      });
      dialog.addEventListener("close", () => finish(false), { once: true });

      document.body.append(host);
      dialog.showModal();
      container.querySelector("footer [data-cancel]")?.focus?.();
    });
  }

  static async deleteMatchedNow({ req115, item, action, details = {}, confirmDelete, force = false, inspection = null }) {
    const file = this.normalizeFile(item);
    const videos = this.getBundleMembers(item);
    let response;
    if (action === "delf") {
      const info = inspection || await this.inspectFolderDelete({ req115, item, details });
      if (!info?.targetCid || info.targetCid === "0" || !info.targetParentCid
        || this.isProtectedContainerDir(req115, info.targetName, info.targetParentName, info.code)) {
        throw new Error(`安全保护：目录“${info?.targetName || ""}”属于系统或共享容器目录，禁止整目录删除，请改用“删除文件”`);
      }
      if (!force) {
        if (typeof confirmDelete === "function") {
          const confirmed = await confirmDelete(info);
          if (!confirmed) return { cancelled: true, inspection: info };
        } else {
          if (info.isMarkedShared) {
            throw new Error("安全保护：该目录已标记为共享/混放目录，禁止整目录删除，请改用“删除文件”");
          }
          if (info.hasForeign) {
            req115.archiveSharedSource?.(info.cid, true);
            throw new Error("安全保护：该目录包含其他影片，禁止整目录删除，请改用“删除文件”");
          }
        }
      }
      response = await req115.rbDelete([info.targetCid], info.targetParentCid);
      if (response?.state !== true && response?.state !== 1) throw this.requestError("删除失败", response);
      info.deletedCids.forEach((deletedCid) => this.metadataCache.delete(String(deletedCid)));
      return {
        ...response,
        deletedCid: info.targetCid,
        deletedCids: info.deletedCids,
        promotedOfflineWrapper: info.promotedOfflineWrapper,
      };
    }

    const fids = videos.map((video) => video.fid).filter(Boolean);
    if (!fids.length) throw new Error("未找到可删除的文件");
    response = await req115.rbDelete(fids, file.cid);
    if (response?.state !== true && response?.state !== 1) throw this.requestError("删除失败", response);
    this.metadataCache.delete(String(file.cid));
    return response;
  }

  static bindActions(root, options) {
    if (!root || root.dataset.matchConsoleBound === "1") return;
    root.dataset.matchConsoleBound = "1";

    root.addEventListener("click", async (e) => {
      const toggle = e.target.closest(".x-match-archive-toggle");
      if (toggle && root.contains(toggle)) {
        if (toggle.closest(".zymatch-item")?.dataset.offlineFinalizing === "1") return;
        e.preventDefault();
        e.stopPropagation();
        const dropdown = toggle.closest(".x-match-archive-dropdown");
        const isActive = dropdown?.classList.toggle("is-active");
        toggle.setAttribute("aria-expanded", String(Boolean(isActive)));
        return;
      }

      const actionBtn = e.target.closest(".x-match-action");
      if (!actionBtn || !root.contains(actionBtn)) return;

      e.preventDefault();
      e.stopPropagation();

      const { req115 = window.Req115 || (typeof Req115 !== "undefined" ? Req115 : null), grant = window.Grant || (typeof Grant !== "undefined" ? Grant : null), details = {} } = options;
      if (!req115) return;
      const itemNode = actionBtn.closest(".zymatch-item");
      if (itemNode?.dataset.offlineFinalizing === "1") {
        grant?.notify?.({ status: "info", icon: "pend", msg: "离线任务正在收尾，请稍后" });
        return;
      }
      let members = [];
      try { members = JSON.parse(itemNode?.dataset.members || "[]"); } catch (_) {}
      const item = {
        fid: actionBtn.dataset.fid,
        cid: actionBtn.dataset.cid,
        n: actionBtn.dataset.n || itemNode?.querySelector(".x-match-name")?.textContent.trim(),
        isVrBundle: itemNode?.dataset.vrBundle === "1",
        members,
      };
      const action = actionBtn.dataset.action;
      const dropdown = actionBtn.closest(".x-match-archive-dropdown");
      const archiveMain = dropdown?.querySelector(".x-match-archive-main");

      // The code-mode action lives inside a menu that closes immediately. Promote
      // the selected mode to the visible split-button so its spinner remains
      // observable; the default actor mode is restored after the operation.
      if (action === "archive" && actionBtn.classList.contains("x-match-archive-code") && archiveMain) {
        ["archiveMode", "dir"].forEach((key) => {
          archiveMain.dataset[key] = actionBtn.dataset[key] || "";
        });
        archiveMain.title = actionBtn.title;
        archiveMain.textContent = "番号归档";
      }

      const btn = action === "archive" && archiveMain ? archiveMain : actionBtn;
      const busyTarget = action === "archive" && dropdown ? dropdown : btn;
      if (busyTarget.dataset.busy === "1") return;
      const oldText = btn.textContent;
      const restoreText = action === "rename" ? "重命名" : oldText;
      const useSpinner = action === "archive";

      dropdown?.classList.remove("is-active");
      dropdown?.querySelector(".x-match-archive-toggle")?.setAttribute("aria-expanded", "false");

      busyTarget.dataset.busy = "1";
      if (useSpinner) {
        btn.classList.add("is-loading");
        dropdown?.querySelectorAll(".x-match-archive-toggle, .x-match-archive-code").forEach((node) => node.setAttribute("disabled", ""));
      } else if (action === "rename") {
        // Rename updates the row in-place.  Keep its label stable so a later
        // render or a detached old button can never leave the visible control
        // showing a stale progress label.
        btn.style.opacity = "0.5";
      } else {
        btn.textContent = "执行中..";
        btn.style.opacity = "0.5";
      }

      const queueOptions = {
        onState: ({ state, queued }) => {
          btn.dataset.queueState = state;
          if (state === "queued") btn.textContent = `排队中${queued ? ` (${queued})` : ""}`;
          if (state === "paused") btn.textContent = "操作已暂停";
          if (state === "running" && !useSpinner) btn.textContent = "执行中..";
        },
      };
      let archiveResult;
      try {
        if (action === "archive") {
          archiveResult = await this.archiveMatched({ req115, item, details, dir: btn.dataset.dir?.split("/"), queueOptions });
          const newCid = archiveResult?.cid || archiveResult;
          item.cid = newCid;
          const itemDom = btn.closest(".zymatch-item");
          const movedVideos = item.archiveSync?.files?.filter((entry) => req115.archiveVideo(entry)) || [];
          item.members = movedVideos;
          if (itemDom && movedVideos.length) itemDom.dataset.members = JSON.stringify(movedVideos);
          const cleanupBtn = itemDom?.querySelector(".x-match-cleanup");
          if (cleanupBtn) {
            cleanupBtn.hidden = archiveResult.cleanup?.status !== "failed";
            cleanupBtn.style.display = cleanupBtn.hidden ? "none" : "";
            cleanupBtn.title = archiveResult.cleanup?.reason || "";
          }
          itemDom?.querySelectorAll("[data-cid]").forEach((node) => {
            node.dataset.cid = String(newCid);
          });
          const dirNode = itemDom?.querySelector(".x-match-dir");
          if (dirNode) dirNode.textContent = item.archiveSync?.realPath || btn.dataset.dir || "";
          const renamed = item.archiveSync?.files?.find((file) => String(file.fid) === String(item.fid));
          if (renamed?.n) {
            const nameNode = itemDom?.querySelector(".x-match-name");
            if (nameNode) nameNode.textContent = renamed.n;
            itemDom?.querySelectorAll("[data-n]").forEach((node) => { node.dataset.n = renamed.n; });
          }
          const matchNode = itemDom?.querySelector(".x-match");
          if (matchNode) {
            matchNode.title = this.formatItemTip(
              { ...item, ...renamed, cid: newCid },
              item.archiveSync?.realPath || dirNode?.textContent,
            );
          }
          const coverBtn = itemDom?.querySelector('.x-match-cover');
          if (coverBtn && item.archiveSync?.hasCover) {
            coverBtn.classList.remove("is-info");
            coverBtn.classList.add("is-success");
            coverBtn.textContent = "已有封面";
            coverBtn.setAttribute("disabled", "");
          }
          const cache = options.updateCache?.("archive", item, item.archiveSync);
          options.syncCache?.("archive", cache);
        } else if (action === "cleanup") {
          const cleanup = await this.retryCleanup(item.fid, queueOptions);
          btn.title = cleanup.reason;
          btn.textContent = cleanup.status === "failed" ? "重试清理" : "清理完成";
          btn.hidden = cleanup.status !== "failed";
          btn.style.display = btn.hidden ? "none" : "";
          grant?.notify?.({ status: cleanup.status === "failed" ? "warn" : "success", icon: cleanup.status === "failed" ? "warn" : "success", msg: cleanup.reason });
          return;
        } else if (action === "rename") {
          const { file, rename, folderRenamed, renameObj } = await this.renameMatched({ req115, item, details, queueOptions });
          const itemDom = btn.closest(".zymatch-item");
          const renamedVideo = renameObj?.[file.fid] || `${rename}.${file.ico}`;
          const nameNode = itemDom?.querySelector(".x-match-name");
          if (nameNode) nameNode.textContent = renamedVideo;
          const dirNode = itemDom?.querySelector(".x-match-dir");
          if (dirNode && folderRenamed) dirNode.textContent = this.replaceDirectoryTail(dirNode.textContent, rename);
          itemDom?.querySelectorAll("[data-n]").forEach((node) => {
            node.dataset.n = renamedVideo;
          });
          const matchNode = itemDom?.querySelector(".x-match");
          if (matchNode) matchNode.title = this.formatItemTip({ ...file, n: renamedVideo }, dirNode?.textContent);
          const cache = options.updateCache?.("rename", item, { rename, file, folderRenamed, renameObj });
          options.syncCache?.("rename", cache);
          grant?.notify?.({ status: "success", icon: "success", msg: folderRenamed ? "操作成功" : "已重命名影片文件（共享目录名保留不变）" });
          return;
        } else if (action === "cover") {
          await this.uploadCover({ req115, cid: item.cid, details, strict: item.isVrBundle, queueOptions });
          this.metadataCache.delete(String(item.cid));
          btn.classList.remove("is-info");
          btn.classList.add("is-success");
          btn.textContent = "已有封面";
          btn.title = "";
          btn.setAttribute("disabled", "");
          const cache = options.updateCache?.("cover", item, { hasCover: true, coverError: "" });
          options.syncCache?.("cover", cache);
        } else if (action === "delv" || action === "delf") {
          let deleteResult;
          if (action === "delf") {
            btn.textContent = "检查目录..";
            const inspection = await this.inspectFolderDelete({ req115, item, details });
            const confirmFn = typeof options.confirmDelete === "function"
              ? options.confirmDelete
              : (info) => this.confirmFolderDelete(info);
            btn.textContent = "等待确认..";
            const confirmed = await confirmFn(inspection);
            if (!confirmed) {
              btn.textContent = restoreText;
              return;
            }
            btn.textContent = "执行中..";
            deleteResult = await this.deleteMatched({ req115, item, action, details, queueOptions, force: true, inspection });
          } else {
            deleteResult = await this.deleteMatched({ req115, item, action, details, queueOptions });
          }
          const deletedCids = deleteResult?.deletedCids || [item.cid];
          const cache = options.removeFromCache?.(item, action, deletedCids);
          // Detail views run in the quick-view iframe.  Send the exact
          // post-delete cache snapshot back to the source card instead of
          // waiting for a new 115 search (which can briefly return deleted
          // files while indexing catches up).
          options.syncCache?.("delete", cache);
          if (action === "delf") {
            // 删除文件夹会同时删除该目录下的所有匹配项；同步移除整组行，避免只消失当前行而显示旧结果。
            const removedCids = new Set(deletedCids.map((id) => String(id)).filter(Boolean));
            root.querySelectorAll(".zymatch-item").forEach((node) => {
              if (removedCids.has(String(node.dataset.cid))) node.remove();
            });
          } else {
            btn.closest(".zymatch-item")?.remove();
          }
        }

        const archiveCoverError = action === "archive" ? archiveResult?.coverError : "";
        const archiveWarning = archiveCoverError || archiveResult?.archiveError || archiveResult?.cleanup?.status === "failed";
        const archiveMessage = action === "archive" ? ["已归档", archiveResult?.cleanup?.reason,
          archiveResult?.archiveError, archiveCoverError && `封面未上传：${archiveCoverError}`].filter(Boolean).join("；") : "操作成功";
        grant?.notify?.({ status: archiveWarning ? "warn" : "success", icon: archiveWarning ? "warn" : "success", msg: archiveMessage });
        if (action === "delv" || action === "delf") {
          btn.textContent = "已删除";
          btn.setAttribute("disabled", "");
        }
      } catch (err) {
        grant?.notify?.({ status: "error", icon: "error", msg: err?.message || "操作失败" });
        btn.textContent = restoreText;
      } finally {
        if (useSpinner) {
          btn.classList.remove("is-loading");
          if (archiveMain) {
            archiveMain.dataset.archiveMode = "actor";
            archiveMain.dataset.dir = archiveMain.dataset.defaultDir || "";
            archiveMain.title = archiveMain.dataset.defaultTitle || "";
            archiveMain.textContent = "刮削归档";
            archiveMain.removeAttribute("disabled");
          }
          dropdown?.querySelectorAll(".x-match-archive-toggle, .x-match-archive-code").forEach((node) => node.removeAttribute("disabled"));
        }
        btn.style.opacity = "1";
        delete busyTarget.dataset.busy;
        delete btn.dataset.queueState;
        if (action === "rename") btn.textContent = restoreText;
      }
    }, true);
  }
};
