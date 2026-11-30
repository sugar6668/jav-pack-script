/**
 * @name JavPack Subtitle Library
 * @description Xunlei and SubtitleCat subtitle search, preview, download, and 115 upload for JavDB.
 */
window.JavPackSubtitle = class JavPackSubtitle {
  static BTN_ID = "x-subtitle-search-btn";

  static MODAL_ID = "x-subtitle-modal";

  static previewCache = new Map();

  static REQUEST_TIMEOUT = 15000;

  static SEARCH_CONCURRENCY = 4;

  static activeSearchController = null;

  static searchToken = 0;

  static previewToken = 0;

  static SUBTITLECAT_ORIGIN = "https://www.subtitlecat.com";

  static SUBTITLECAT_CHINESE_LANGUAGES = new Map([
    ["zh-CN", "简中"],
    ["zh-TW", "繁中"],
  ]);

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

  static isSubtitleFile(file = {}) {
    return /\.(srt|ass|ssa|vtt|sub)$/i.test(file.n || "");
  }

  static buildDefaultKeyword(details = {}) {
    return this.sanitizeName(details.code || "") || this.sanitizeName([details.code, details.title].filter(Boolean).join(" ")) || document.title;
  }

  static buildSearchKeywords(details = {}) {
    return [this.buildDefaultKeyword(details)].filter(Boolean);
  }

  static buildSubtitleBaseName(details = {}) {
    if (window.JavPackMatch115Console?.buildRename) {
      return window.JavPackMatch115Console.buildRename(details, [{ n: `${details.code || "subtitle"}.mp4` }]);
    }
    return this.sanitizeName([details.code, details.title].filter(Boolean).join(" ")) || this.buildDefaultKeyword(details);
  }

  static buildSubtitleFilename(details = {}, item = {}) {
    const ext = this.sanitizeName(item.ext || "srt").replace(/^\.+/, "") || "srt";
    return `${this.buildSubtitleBaseName(details)}.${ext}`;
  }

  static async runLimited(items, limit, worker, signal) {
    const list = Array.isArray(items) ? items : [];
    const results = new Array(list.length);
    const workers = Math.max(1, Math.min(limit || 1, list.length || 1));
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < list.length) {
        if (signal?.aborted) return;
        const idx = cursor++;
        results[idx] = await worker(list[idx], idx);
      }
    };
    await Promise.all(Array.from({ length: workers }, runWorker));
    return results;
  }

  static abortActiveSearch() {
    if (this.activeSearchController) {
      try { this.activeSearchController.abort(); } catch (_) {}
      this.activeSearchController = null;
    }
  }

  static clearPreviewCache() {
    this.previewCache.clear();
  }

  static async checkSubInCloud(req115, cid) {
    if (!req115 || !cid) return false;
    const res = await req115.filesAll(cid);
    return (res?.data || []).some((file) => this.isSubtitleFile(file));
  }

  static getReq115() {
    return typeof Req115 !== "undefined" ? Req115 : window.Req115;
  }

  static getGrant() {
    return typeof Grant !== "undefined" ? Grant : window.Grant;
  }

  static getTargetCid() {
    return document.querySelector(".x-match-cont .zymatch-item [data-cid]")?.dataset.cid
      || document.querySelector(".x-match-cont .zymatch-item")?.dataset.cid
      || "";
  }

  static ensureDetailButton({ details, getTargetCid, getSubtitleEntries } = {}) {
    const panel = document.querySelector(".movie-panel-info");
    const buttons = panel?.querySelector(".panel-block:last-child .buttons");
    if (!buttons || document.getElementById(this.BTN_ID)) return;

    const btn = document.createElement("button");
    btn.id = this.BTN_ID;
    btn.type = "button";
    btn.className = "button is-small is-info x-subtitle-search";
    btn.textContent = "字幕搜索";
    const refreshSubtitleFileTip = () => {
      if (!btn.isConnected) return;
      const groups = new Map();
      (getSubtitleEntries?.() || []).forEach(({ directory, files = [] }) => {
        const path = String(directory || "").trim();
        if (!path) return;
        if (!groups.has(path)) groups.set(path, new Set());
        files.map((file) => String(file?.n || file?.name || file || "").trim())
          .filter(Boolean)
          .forEach((name) => groups.get(path).add(name));
      });

      const nextTitle = groups.size
        ? ["已有字幕文件：", ...[...groups].flatMap(([path, files]) => [
          `目录：${path}`,
          ...[...files].map((name) => `  - ${name}`),
        ])].join("\n")
        : "暂无已匹配的字幕文件";
      const nextText = groups.size ? "已有字幕" : "字幕搜索";
      if (btn.title !== nextTitle) btn.title = nextTitle;
      if (btn.textContent !== nextText) btn.textContent = nextText;
      btn.classList.toggle("is-success", Boolean(groups.size));
      btn.classList.toggle("is-info", !groups.size);
    };
    btn.addEventListener("mouseenter", refreshSubtitleFileTip);
    btn.addEventListener("focus", refreshSubtitleFileTip);
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openSearchModal({ details, getTargetCid });
    });
    buttons.appendChild(btn);
    refreshSubtitleFileTip();

    const observeMatchRoot = (matchRoot) => {
      new MutationObserver(refreshSubtitleFileTip).observe(matchRoot, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-has-subtitle", "data-subtitle-files"],
      });
    };
    const matchRoot = document.querySelector(".x-match-cont");
    if (matchRoot) {
      observeMatchRoot(matchRoot);
    } else if (panel) {
      const panelObserver = new MutationObserver(() => {
        const lateRoot = document.querySelector(".x-match-cont");
        if (!lateRoot) return;
        panelObserver.disconnect();
        refreshSubtitleFileTip();
        observeMatchRoot(lateRoot);
      });
      panelObserver.observe(panel, { childList: true, subtree: true });
    }
  }

  static modalTemplate(defaultKw) {
    return `
      <div class="pdb-sub-modal">
        <div class="pdb-sub-header">
          <div class="pdb-sub-search-wrap">
            <span class="pdb-sub-title">迅雷字幕检索:</span>
            <input type="text" id="sub-search-input" value="${this.escapeHtml(defaultKw)}" class="pdb-sub-input" placeholder="输入检索词..." />
            <button id="sub-search-btn" class="pdb-sub-btn">重新搜索</button>
          </div>
          <span class="pdb-sub-close" id="sub-close-btn">&times;</span>
        </div>
        <div class="pdb-sub-body">
          <div class="pdb-sub-content"></div>
          <div class="pdb-sub-preview-wrap">
            <div class="pdb-sub-preview-header">
              <span>字幕内容预览</span><span id="preview-status" class="pdb-sub-preview-status">暂无预览</span>
            </div>
            <textarea class="pdb-sub-textarea" readonly></textarea>
          </div>
        </div>
      </div>
    `;
  }

  static openSearchModal({ details = {}, getTargetCid } = {}) {
    const defaultKw = this.buildDefaultKeyword(details);
    this.currentDetails = details;
    this.abortActiveSearch();
    this.searchToken += 1;
    this.previewToken += 1;
    document.getElementById(this.MODAL_ID)?.remove();

    const overlay = document.createElement("div");
    overlay.id = this.MODAL_ID;
    overlay.className = "pdb-sub-overlay";
    overlay.innerHTML = this.modalTemplate(defaultKw);
    document.body.appendChild(overlay);

    const contentWrap = overlay.querySelector(".pdb-sub-content");
    const previewBox = overlay.querySelector(".pdb-sub-textarea");
    const statusNode = overlay.querySelector("#preview-status");
    const input = overlay.querySelector("#sub-search-input");

    const closeModal = () => {
      this.abortActiveSearch();
      this.searchToken += 1;
      this.previewToken += 1;
      this.clearPreviewCache();
      previewBox.value = "";
      overlay.remove();
    };

    overlay.querySelector("#sub-close-btn").addEventListener("click", closeModal);
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) closeModal();
    });

    const performSearch = async (kw) => {
      if (!kw) return;
      this.abortActiveSearch();
      const token = ++this.searchToken;
      this.previewToken += 1;
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      this.activeSearchController = controller;
      contentWrap.innerHTML = '<div class="pdb-sub-msg">正在搜索字幕来源，请稍候...</div>';
      previewBox.value = "";
      statusNode.textContent = "暂无预览";

      const results = await Promise.allSettled([
        this.searchXunlei(kw, controller?.signal),
        this.searchSubtitleCat(kw, controller?.signal),
      ]);
      if (this.activeSearchController === controller) this.activeSearchController = null;
      if (token !== this.searchToken || !overlay.isConnected) return;

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      if (!fulfilled.length) {
        const errors = results
          .map((result) => result.reason?.message)
          .filter(Boolean)
          .join("；");
        contentWrap.innerHTML = `<div class="pdb-sub-msg">字幕来源请求失败${errors ? `：${this.escapeHtml(errors)}` : ""}，请稍后重试</div>`;
        return;
      }

      const dataList = fulfilled.flatMap((result) => result.value || []);
      const chineseResults = this.sortResults(dataList, kw, details);
      if (!chineseResults.length) {
        contentWrap.innerHTML = '<div class="pdb-sub-msg">未找到简中或繁中字幕，请尝试使用完整番号搜索</div>';
        return;
      }
      this.renderTable({ container: contentWrap, dataList: chineseResults, previewBox, statusNode, overlay, details, getTargetCid, kw });
    };

    overlay.querySelector("#sub-search-btn").addEventListener("click", () => performSearch(input.value.trim()));
    input.addEventListener("keypress", (e) => {
      if (e.key === "Enter") performSearch(input.value.trim());
    });
    performSearch(defaultKw);
  }

  static requestText(url, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
      let xhr;
      let settled = false;
      const finalize = (fn, arg) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener?.("abort", handleAbort);
        fn(arg);
      };
      const handleAbort = () => {
        try { xhr?.abort?.(); } catch (_) {}
        finalize(reject, new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener?.("abort", handleAbort, { once: true });
      xhr = GM_xmlhttpRequest({
        method: "GET",
        url,
        timeout: this.REQUEST_TIMEOUT,
        onload: (res) => {
          if (res.status >= 200 && res.status < 300) finalize(resolve, res.responseText || "");
          else finalize(reject, new Error(`HTTP ${res.status}`));
        },
        ontimeout: () => finalize(reject, new Error("请求超时")),
        onabort: () => finalize(reject, new DOMException("Aborted", "AbortError")),
        onerror: () => finalize(reject, new Error("网络请求失败")),
      });
    });
  }

  static async searchXunlei(kw, signal) {
    const text = await this.requestText(`https://api-shoulei-ssl.xunlei.com/oracle/subtitle?name=${encodeURIComponent(kw)}`, signal);
    const root = JSON.parse(text);
    if (root.code !== 0 || !Array.isArray(root.data)) return [];
    const results = root.data.slice(0, 20).map((item) => this.normalizeXunleiResult(item));
    const labeledResults = await this.runLimited(results, this.SEARCH_CONCURRENCY, (item) => this.labelXunleiChineseSubtitle(item, signal), signal);
    return labeledResults.filter(Boolean);
  }

  static normalizeXunleiResult(item = {}) {
    const rawLanguages = item.languages ?? item.Languages ?? item.langs ?? item.Langs ?? item.language ?? item.Language ?? [];
    return {
      ...item,
      name: item.name || item.Name || item.extra_name || item.Title || "",
      languages: Array.isArray(rawLanguages) ? rawLanguages : (rawLanguages ? [String(rawLanguages)] : []),
      ext: item.ext || item.Ext || item.format || item.Format || "srt",
      url: item.url || item.Url || "",
      provider: "迅雷",
    };
  }

  static async labelXunleiChineseSubtitle(item, signal) {
    if (signal?.aborted) return null;
    if (this.isWantedChineseSubtitle(item)) return item;
    if (!item.url) return null;
    try {
      const language = this.detectChineseSubtitleLanguage(this.decodeSubtitle(await this.fetchBinaryCached(item.url, signal)));
      return language ? { ...item, languages: [language] } : null;
    } catch (_) {
      return null;
    }
  }

  static detectChineseSubtitleLanguage(text = "") {
    const sample = String(text).slice(0, 12000);
    if (!/[\u3400-\u9fff]/.test(sample)) return "";
    const simplifiedCount = (sample.match(/[为与个么开关东风头后发这边过还进时样气应实话说问题现经体万台农国门书车云]/g) || []).length;
    const traditionalCount = (sample.match(/[為與個麼開關東風頭後發這邊過還進時樣氣應實話說問題現經體萬臺農國門書車雲]/g) || []).length;
    if (simplifiedCount === 0 && traditionalCount === 0) return "";
    return traditionalCount > simplifiedCount ? "繁中" : "简中";
  }

  static async searchSubtitleCat(kw, signal) {
    const searchUrl = `${this.SUBTITLECAT_ORIGIN}/index.php?search=${encodeURIComponent(kw)}`;
    const searchHtml = await this.requestText(searchUrl, signal);
    const entries = this.parseSubtitleCatSearch(searchHtml).slice(0, 20);
    const languageGroups = await this.runLimited(entries, this.SEARCH_CONCURRENCY, async (entry) => {
      if (signal?.aborted) return [];
      try {
        return this.parseSubtitleCatLanguages(await this.requestText(entry.detailUrl, signal), entry);
      } catch (_) {
        return [];
      }
    }, signal);
    return languageGroups.filter(Boolean).flat();
  }

  static parseSubtitleCatSearch(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll("table.sub-table tbody tr")].flatMap((row) => {
      const link = row.querySelector('a[href*="subs/"]');
      const name = link?.textContent?.trim();
      if (!link || !name) return [];
      return [{
        name,
        detailUrl: new URL(link.getAttribute("href"), this.SUBTITLECAT_ORIGIN).href,
      }];
    });
  }

  static parseSubtitleCatLanguages(html, entry) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll(".sub-single")].flatMap((node) => {
      const languageCode = node.querySelector("img.flag")?.getAttribute("alt") || "";
      const language = this.SUBTITLECAT_CHINESE_LANGUAGES.get(languageCode);
      const link = node.querySelector("a.green-link[href$='.srt']");
      if (!language || !link) return [];
      return [{
        name: entry.name,
        languageCode,
        languages: [language],
        ext: "srt",
        provider: "SubtitleCat",
        url: new URL(link.getAttribute("href"), this.SUBTITLECAT_ORIGIN).href,
      }];
    });
  }

  static isWantedChineseSubtitle(item = {}) {
    if (item.provider === "SubtitleCat") return this.SUBTITLECAT_CHINESE_LANGUAGES.has(item.languageCode);
    const language = Array.isArray(item.languages) ? item.languages.join(" ") : String(item.languages || "");
    const name = `${item.name || ""} ${item.extra_name || ""}`;
    return /(zh[-_]?cn|zh[-_]?tw|chs|cht|chinese\s*(simplified|traditional)|简体|繁体|繁體|简中|繁中)/i.test(`${language} ${name}`);
  }

  static sortResults(dataList, kw = "", details = {}) {
    const kwClean = kw.toLowerCase().replace(/[-_.\s]/g, "");
    const tokens = kw.toLowerCase().split(/[-_.\s]+/).filter((word) => word.length > 1);
    const codeClean = String(details.code || kw).toLowerCase().replace(/[-_.\s]/g, "");
    return [...dataList]
      .filter((item) => this.isWantedChineseSubtitle(item))
      .sort((a, b) => this.scoreResult(b, kwClean, tokens, codeClean) - this.scoreResult(a, kwClean, tokens, codeClean));
  }

  static scoreResult(item, kwClean, tokens, codeClean = "") {
    const name = (item.name || item.extra_name || "").toLowerCase();
    const compactName = name.replace(/[-_.\s]/g, "");
    const lang = ((item.languages && item.languages[0]) || "").toLowerCase();
    let score = 0;
    if (codeClean && compactName.includes(codeClean)) score += 800;
    tokens.forEach((token) => {
      if (name.includes(token)) score += 50;
    });
    if (kwClean && compactName.includes(kwClean)) score += 500;
    if (/(zh|cn|chs|cht|chinese|简中|繁中)/i.test(lang) || /(zh|cn|chs|cht|chinese|简中|繁中)/i.test(name)) score += 100;
    if (item.ext === "srt" || item.ext === "ass") score += 20;
    return score;
  }

  static renderTable({ container, dataList, previewBox, statusNode, overlay, details, getTargetCid, kw = "" }) {
    const words = kw.split(/[-_.\s]+/).filter((word) => word.length > 1);
    const highlightRegex = words.length ? new RegExp(`(${words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi") : null;

    container.innerHTML = `
      <table class="pdb-sub-table">
        <thead>
          <tr>
            <th class="pdb-sub-th" style="width: 90px;">来源</th>
            <th class="pdb-sub-th">原始字幕名称</th>
            <th class="pdb-sub-th" style="width: 80px;">语言</th>
            <th class="pdb-sub-th" style="width: 60px;">格式</th>
            <th class="pdb-sub-th" style="width: 170px; text-align:center;">操作</th>
          </tr>
        </thead>
        <tbody>
          ${dataList.map((item, index) => this.renderRow(item, index, highlightRegex)).join("")}
        </tbody>
      </table>
    `;

    container.querySelectorAll(".sub-action-btn").forEach((btn) => {
      btn.addEventListener("click", () => this.handleAction({ btn, item: dataList[btn.dataset.idx], previewBox, statusNode, overlay, details, getTargetCid }));
    });
  }

  static formatHighlightedName(name, highlightRegex) {
    const raw = String(name || "");
    if (!highlightRegex) return this.escapeHtml(raw);
    const flags = highlightRegex.flags.includes("g") ? highlightRegex.flags : `${highlightRegex.flags}g`;
    const regex = new RegExp(highlightRegex.source, flags);
    let result = "";
    let lastIndex = 0;
    for (const match of raw.matchAll(regex)) {
      if (!match[0]) continue;
      const index = match.index ?? 0;
      if (index > lastIndex) result += this.escapeHtml(raw.slice(lastIndex, index));
      result += `<span style="color:#e74c3c; font-weight:bold;">${this.escapeHtml(match[0])}</span>`;
      lastIndex = index + match[0].length;
    }
    if (lastIndex < raw.length) result += this.escapeHtml(raw.slice(lastIndex));
    return result;
  }

  static renderRow(item, index, highlightRegex) {
    const lang = item.languages?.[0] || "未知";
    const name = item.name || item.extra_name || "未知字幕";
    const provider = item.provider || "迅雷";
    const providerClass = provider === "SubtitleCat" ? "pdb-sub-provider--subtitlecat" : "pdb-sub-provider--xunlei";
    const displayName = this.formatHighlightedName(name, highlightRegex);
    return `
      <tr class="pdb-sub-tr">
        <td class="pdb-sub-td-provider"><span class="pdb-sub-provider ${providerClass}">${this.escapeHtml(provider)}</span></td>
        <td class="pdb-sub-td">${displayName}</td>
        <td class="pdb-sub-td-lang">${this.escapeHtml(lang)}</td>
        <td class="pdb-sub-td-ext">${this.escapeHtml(item.ext || "srt")}</td>
        <td class="pdb-sub-td-actions">
          <button class="sub-action-btn pdb-sub-action-btn pdb-sub-btn-preview" data-action="preview" data-idx="${index}">预览</button>
          <button class="sub-action-btn pdb-sub-action-btn pdb-sub-btn-download" data-action="download" data-idx="${index}">下载</button>
          <button class="sub-action-btn pdb-sub-action-btn pdb-sub-btn-upload" data-action="upload" data-idx="${index}">115直传</button>
        </td>
      </tr>
    `;
  }

  static async handleAction({ btn, item, previewBox, statusNode, overlay, details, getTargetCid }) {
    if (btn.disabled) return;
    const action = btn.dataset.action;
    const defaultLabels = { preview: "预览", download: "下载", upload: "115直传" };
    const oldText = btn.dataset.label || defaultLabels[action] || btn.textContent;
    btn.dataset.label = oldText;
    const url = item?.url;
    if (!url) return alert("无效的字幕下载直链");

    const filename = this.buildSubtitleFilename(details, item);
    const previewSeq = action === "preview" ? ++this.previewToken : 0;
    btn.disabled = true;
    btn.textContent = "获取中...";
    btn.style.opacity = "0.6";

    try {
      const buffer = await this.fetchBinaryCached(url);
      const text = this.decodeSubtitle(buffer);
      if (text.includes("<?xml") && text.includes("<Code>NoSuchKey</Code>")) throw new Error("该字幕在迅雷云端已失效丢失 (NoSuchKey)");

      if (action === "preview") {
        if (previewSeq !== this.previewToken || !overlay?.isConnected) return;
        previewBox.value = text;
        statusNode.textContent = filename;
        this.setActivePreviewRow(overlay, btn);
      } else if (action === "download") {
        this.downloadBuffer(buffer, filename);
      } else if (action === "upload") {
        const cid = getTargetCid?.() || this.getTargetCid();
        const req115 = this.getReq115();
        if (!cid || !req115) throw new Error("未检测到 115 目标目录，请先等待匹配完成");
        btn.textContent = "直传中...";
        await this.uploadSubtitle({ req115, cid, filename, buffer });
        this.getGrant()?.notify?.({ icon: "success", msg: "字幕已上传到 115" });
        const detailBtn = document.getElementById(this.BTN_ID);
        if (detailBtn) {
          detailBtn.classList.remove("is-info");
          detailBtn.classList.add("is-success");
          detailBtn.textContent = "已有字幕";
        }
        // Notify JavDB.match115 immediately.  In QuickView this event is
        // forwarded to the source card, so the subtitle SVG does not depend on
        // iframe unload timing or a delayed 115 search.
        window.dispatchEvent(new CustomEvent("JavDB_SubtitleUploaded", {
          detail: { code: details.code || "", cid: String(cid), subtitle: { n: filename, s: buffer.byteLength } },
        }));
        this.abortActiveSearch();
        this.searchToken += 1;
        this.previewToken += 1;
        overlay?.remove();
        this.clearPreviewCache();
      }
    } catch (err) {
      if (err?.name !== "AbortError") alert(`执行中止: ${err.message}`);
    } finally {
      btn.disabled = false;
      btn.textContent = oldText;
      btn.style.opacity = "1";
    }
  }

  static setActivePreviewRow(overlay, btn) {
    overlay.querySelectorAll(".pdb-sub-tr.is-previewing").forEach((row) => {
      row.classList.remove("is-previewing");
      row.removeAttribute("aria-current");
    });
    const row = btn.closest(".pdb-sub-tr");
    if (!row) return;
    row.classList.add("is-previewing");
    row.setAttribute("aria-current", "true");
  }

  static decodeSubtitle(buffer) {
    let text = new TextDecoder("utf-8").decode(buffer);
    if ((text.match(/\uFFFD/g) || []).length > 3) text = new TextDecoder("gbk").decode(buffer);
    return text;
  }

  static fetchBinaryCached(url, signal) {
    if (this.previewCache.has(url)) return Promise.resolve(this.previewCache.get(url));
    return this.fetchBinary(url, signal).then((buffer) => {
      const modalOpen = typeof document === "undefined" || !document.getElementById || Boolean(document.getElementById(this.MODAL_ID));
      if (!signal?.aborted && modalOpen) this.previewCache.set(url, buffer);
      return buffer;
    });
  }

  static fetchBinary(url, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
      let xhr;
      let settled = false;
      const finalize = (fn, arg) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener?.("abort", handleAbort);
        fn(arg);
      };
      const handleAbort = () => {
        try { xhr?.abort?.(); } catch (_) {}
        finalize(reject, new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener?.("abort", handleAbort, { once: true });
      xhr = GM_xmlhttpRequest({
        method: "GET",
        url,
        responseType: "arraybuffer",
        timeout: this.REQUEST_TIMEOUT,
        onload: (res) => {
          if (res.status === 200 && res.response) finalize(resolve, res.response);
          else finalize(reject, new Error(`字幕流获取失败，HTTP_CODE: ${res.status}`));
        },
        ontimeout: () => finalize(reject, new Error("字幕下载超时")),
        onabort: () => finalize(reject, new DOMException("Aborted", "AbortError")),
        onerror: () => finalize(reject, new Error("跨域网络请求被阻断")),
      });
    });
  }

  static downloadBuffer(buffer, filename) {
    const blob = new Blob([buffer], { type: "application/octet-stream" });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
  }

  static uploadSubtitle(args) {
    return args.req115.queueMutation("上传字幕", () => this.uploadSubtitleNow(args));
  }

  static async uploadSubtitleNow({ req115, cid, filename, buffer }) {
    const blob = new Blob([buffer], { type: "application/octet-stream" });
    const file = new File([blob], filename, { type: "application/octet-stream" });
    const initRes = await req115.sampleInitUpload({ filename, filesize: file.size, cid });
    if (!initRes || initRes.state === false || initRes.state === 0 || !initRes.host) {
      throw new Error(initRes?.error_msg || initRes?.error || initRes?.message || "获取115上传安全凭证被拦截");
    }

    let uploadRes = null;
    let lastErr = null;
    for (let retry = 0; retry < 3; retry++) {
      try {
        uploadRes = await req115.upload({ ...initRes, filename, file });
        lastErr = null;
        if (uploadRes && (uploadRes.state === true || uploadRes.state === 1)) return uploadRes;
      } catch (err) {
        lastErr = err;
        uploadRes = null;
      }
      if (retry < 2) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error(lastErr?.message || uploadRes?.error_msg || uploadRes?.error || uploadRes?.message || "115 服务器拒绝接收回调");
  }
};
