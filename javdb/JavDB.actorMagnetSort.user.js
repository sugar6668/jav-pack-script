// ==UserScript==
// @name            JavDB.actorMagnetSort
// @namespace       JavDB.actorMagnetSort@blc
// @version         0.1.1
// @author          blc
// @description     演员作品按磁链更新时间排序，保留网页卡片和现有筛选
// @match           https://javdb.com/actors/*
// @icon            https://javdb.com/favicon.ico
// @require         https://raw.githubusercontent.com/sugar6668/jav-pack-script/refs/heads/main/libs/JavPack.Req.lib.js
// @require         https://raw.githubusercontent.com/sugar6668/jav-pack-script/refs/heads/main/libs/JavPack.ReqDB.lib.js
// @connect         jdforrepam.com
// @grant           GM_xmlhttpRequest
// @run-at          document-end
// ==/UserScript==

(function () {
  "use strict";

  const actorId = location.pathname.match(/^\/actors\/([a-z0-9]+)\/?$/i)?.[1];
  const toolbar = document.querySelector(".toolbar");
  const nativeList = document.querySelector(".movie-list");
  if (!actorId || !toolbar || !nativeList || document.getElementById("x-actor-magnet-sort")) return;

  // Only the local browser fixture may shorten waits or replace network calls.
  const test = location.hostname === "127.0.0.1" ? window.__actorMagnetSortTestOptions || {} : {};
  const PAGE_SIZE = 12;
  const CARD_CACHE_TTL = 5 * 60 * 1000;
  const SEARCH_GAP = Number.isFinite(test.searchGap) ? Math.max(0, test.searchGap) : 2000;
  const REQUEST_TIMEOUT = Number.isFinite(test.timeout) ? Math.max(100, test.timeout) : 20000;
  const COOLDOWN_MS = Number.isFinite(test.cooldown) ? Math.max(0, test.cooldown) : 60 * 60 * 1000;
  const LAST_REQUEST_KEY = "JavDB.actorMagnetSort.lastSearch.v1";
  const COOLDOWN_KEY = "JavDB.actorMagnetSort.cooldown.v1";
  const API_BASE = "https://jdforrepam.com";
  const API_SECRET = "71cf27bb3c0bcdf207b64abecddc970098c7421ee7203b9cdae54478478a199e7d5a6e1a57691123c1a931c057842fb73ba3b3c83bcd69c17ccf174081e3d8aa";
  let lastSearchAt = 0;
  let cooldownUntil = 0;
  const cardCache = new Map();

  const state = {
    active: false, starting: false, busy: false, generation: 0, controller: null,
    actorType: "", page: 0, seen: new Set(), pending: [], exhausted: false,
    sortedList: null, load: null, retry: null, parked: [], moved: [], nativeSelected: [],
    failed: false, unverified: 0,
  };

  const button = document.createElement("button");
  button.id = "x-actor-magnet-sort";
  button.type = "button";
  button.className = "button is-small";
  button.textContent = "磁链更新排序";
  button.title = "按磁链更新时间排序；再次点击返回原排序";
  button.setAttribute("aria-pressed", "false");
  const firstExtra = toolbar.querySelector("#x-score-filter-toggle, #x-purify-filter-toggle, #x-actor-match-toggle, #x-manual-blocks-toggle");
  if (firstExtra?.parentElement === toolbar) toolbar.insertBefore(button, firstExtra);
  else toolbar.append(button);

  const status = document.createElement("div");
  status.id = "x-actor-magnet-status";
  status.hidden = true;
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  nativeList.before(status);
  const style = document.createElement("style");
  style.textContent = `
    #x-actor-magnet-status { margin: .5rem 0; padding: .55rem .75rem; border-radius: 4px; background: #eff6ff; color: #274060; font-size: .85rem; }
    #x-actor-magnet-status[hidden] { display: none; }
    .x-actor-magnet-slot { min-height: 10rem; display: flex; flex-direction: column; justify-content: center; gap: .35rem; padding: .8rem; border: 1px solid #ddd; border-radius: 4px; font-size: .85rem; }
    .x-actor-magnet-slot small { color: #777; }
    .x-actor-magnet-slot button { align-self: flex-start; }
    .x-actor-magnet-retry { display: block; margin: .5rem auto; }
    .x-actor-magnet-retry[hidden] { display: none !important; }
  `;
  document.head.append(style);

  let statusPrefix = "";
  const setStatus = (text = "") => { statusPrefix = ""; status.textContent = text; status.hidden = !text; };
  const filterHint = () => document.documentElement.classList.contains("x-score-filter-active")
    ? "评分筛选已开启，低分或低票作品会按现有规则隐藏。"
    : "评分筛选当前未开启。";
  const updateStatus = (prefix) => {
    statusPrefix = prefix;
    status.textContent = `${prefix} ${filterHint()}`;
    status.hidden = false;
  };
  new MutationObserver(() => { if (statusPrefix) updateStatus(statusPrefix); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  const current = (generation) => state.generation === generation && !state.controller?.signal.aborted;
  const abortError = () => new DOMException("Aborted", "AbortError");
  const readNumber = (key) => {
    try { return Number(localStorage.getItem(key)) || 0; } catch (_) { return 0; }
  };
  const writeNumber = (key, value) => { try { localStorage.setItem(key, String(value)); } catch (_) { /* storage is optional */ } };
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  const cooldown = (retryAfter) => {
    let until = Date.now() + COOLDOWN_MS;
    const seconds = Number(retryAfter);
    if (retryAfter && Number.isFinite(seconds)) until = Math.max(until, Date.now() + seconds * 1000);
    else if (retryAfter) {
      const date = Date.parse(retryAfter);
      if (Number.isFinite(date)) until = Math.max(until, date);
    }
    until = Math.max(until, cooldownUntil, readNumber(COOLDOWN_KEY));
    cooldownUntil = until;
    writeNumber(COOLDOWN_KEY, until);
    return until;
  };
  const coolingMessage = (until) => `网站请求已暂停，冷却至 ${new Date(until).toLocaleString()}。`;

  const apiGet = (path, params, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError());
    const until = Math.max(cooldownUntil, readNumber(COOLDOWN_KEY));
    if (until > Date.now()) return reject(new Error(coolingMessage(until)));
    const url = new URL(path, API_BASE);
    Object.entries(params || {}).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = `${timestamp}.lpw6vgqzsp.${ReqDB.md5(`${timestamp}${API_SECRET}`)}`;
    let request;
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      fn(value);
    };
    const onAbort = () => { request?.abort?.(); finish(reject, abortError()); };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      request = GM_xmlhttpRequest({
        method: "GET", url: url.href, responseType: "json", timeout: REQUEST_TIMEOUT,
        headers: { jdSignature: signature, "Accept-Language": "zh-TW" },
        onload: (response) => {
          try {
            if ([403, 429, 503].includes(response.status)) {
              const retryAfter = String(response.responseHeaders || "").match(/^retry-after:\s*(.+)$/im)?.[1]?.trim();
              return finish(reject, new Error(`接口返回 HTTP ${response.status}。${coolingMessage(cooldown(retryAfter))}`));
            }
            if (response.status < 200 || response.status >= 300) return finish(reject, new Error(`接口返回 HTTP ${response.status}`));
            let data = response.response;
            if (!data || typeof data !== "object") {
              try { data = JSON.parse(response.responseText || "{}"); } catch (_) { return finish(reject, new Error("接口返回的数据无法解析")); }
            }
            if (!data || typeof data !== "object") return finish(reject, new Error("接口返回的数据格式异常"));
            if (data.action || data.success === 0) return finish(reject, new Error(String(data.message || data.action || "接口请求失败")));
            finish(resolve, data.data);
          } catch (error) {
            finish(reject, error);
          }
        },
        onerror: () => finish(reject, new Error("接口网络请求失败")),
        ontimeout: () => finish(reject, new Error("接口请求超时")),
        onabort: () => finish(reject, abortError()),
      });
    } catch (error) { finish(reject, error); }
  });

  const getActorType = async (signal) => {
    const data = await apiGet(`/api/v1/actors/${actorId}`, {}, signal);
    if (String(data?.actor?.id) !== actorId || !/^[0-4]$/.test(String(data?.actor?.type))) throw new Error("无法确认演员资料，已保留原排序");
    return String(data.actor.type);
  };
  const getPage = async (page, signal) => {
    const data = await apiGet("/api/v1/movies/tags", {
      filter_by: `${state.actorType}:a:${actorId}:m`, sort_by: "update", page, limit: PAGE_SIZE,
    }, signal);
    if (!Array.isArray(data?.movies) || Number(data.current_page) !== page) throw new Error("演员作品接口返回的分页数据异常");
    return data.movies;
  };

  const getNativeCard = async (movie, signal) => {
    if (signal.aborted) throw abortError();
    const cached = cardCache.get(movie.id);
    if (cached && Date.now() - cached.time <= CARD_CACHE_TTL) return cached.card.cloneNode(true);
    if (!movie.number) {
      const error = new Error("作品番号缺失，无法读取原生卡片");
      error.skippable = true;
      throw error;
    }
    const execute = async () => {
      const until = Math.max(cooldownUntil, readNumber(COOLDOWN_KEY));
      if (until > Date.now()) throw new Error(coolingMessage(until));
      const gap = Math.max(0, SEARCH_GAP - Math.max(0, Date.now() - Math.max(lastSearchAt, readNumber(LAST_REQUEST_KEY))));
      if (gap) await wait(gap, signal);
      if (signal.aborted) throw abortError();
      const url = new URL("/search", location.origin);
      url.searchParams.set("q", movie.number);
      url.searchParams.set("f", "all");
      const controller = new AbortController();
      const stop = () => controller.abort();
      signal.addEventListener("abort", stop, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT);
      lastSearchAt = Date.now();
      writeNumber(LAST_REQUEST_KEY, lastSearchAt);
      try {
        const response = await fetch(url.href, { credentials: "same-origin", signal: controller.signal });
        if ([403, 429, 503].includes(response.status)) throw new Error(`网站返回 HTTP ${response.status}。${coolingMessage(cooldown(response.headers.get("Retry-After")))}`);
        if (!response.ok) throw new Error(`网页返回 HTTP ${response.status}`);
        if (response.url) {
          const finalUrl = new URL(response.url);
          if (finalUrl.origin !== url.origin || finalUrl.pathname !== url.pathname) throw new Error("网页跳转到登录或其他页面，已暂停读取");
        }
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        if (doc.querySelector('#challenge-form, .cf-challenge, #cf-challenge-running, [id^="cf-chl-"], form[action*="/cdn-cgi/challenge-platform/"]')
          || /just a moment|attention required|checking your browser|verify you are human/i.test(doc.title)) {
          throw new Error(`网站要求验证。${coolingMessage(cooldown(response.headers.get("Retry-After")))}`);
        }
        if (!doc.querySelector(".movie-list")) {
          const isValidSearchPage = Boolean(doc.querySelector('.empty-message, .search-form, #video-search, input[name="q"], .navbar'))
            || /沒有找到|没有找到|無搜尋結果|无搜索结果|no\s+results?/i.test(doc.body?.textContent || "");
          if (isValidSearchPage) {
            const error = new Error(`搜索结果中未找到 ${movie.number} 的对应作品`);
            error.skippable = true;
            throw error;
          }
          throw new Error("搜索结果页面无法识别，已暂停读取");
        }
        const expected = `/v/${movie.id}`;
        const card = [...doc.querySelectorAll(".movie-list .item")].find((item) => {
          const href = item.querySelector('a[href*="/v/"]')?.getAttribute("href");
          if (!href) return false;
          try { const target = new URL(href, location.origin); return target.origin === location.origin && target.pathname === expected; } catch (_) { return false; }
        });
        if (!card || !card.querySelector(".video-title strong")) {
          const error = new Error(`搜索结果中未找到 ${movie.number} 的对应作品`);
          error.skippable = true;
          throw error;
        }
        // Only import the native card, never scripts or inline handlers from a response.
        card.querySelectorAll("script, iframe, object, embed").forEach((node) => node.remove());
        [card, ...card.querySelectorAll("*")].forEach((node) => [...node.attributes].forEach((attr) => {
          if (/^on/i.test(attr.name) || (/^(?:href|src)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value))) node.removeAttribute(attr.name);
        }));
        const nativeCard = document.importNode(card, true);
        cardCache.set(movie.id, { time: Date.now(), card: nativeCard.cloneNode(true) });
        return nativeCard;
      } catch (error) {
        if (signal.aborted) throw abortError();
        if (timedOut) throw new Error("网页请求超时，已暂停读取");
        throw error;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
      }
    };
    return navigator.locks?.request
      ? navigator.locks.request("JavDB.actorSort.requests", { mode: "exclusive", signal }, execute)
      : execute();
  };

  const cardId = (item) => {
    const href = item.querySelector('a[href*="/v/"]')?.getAttribute("href");
    if (!href) return "";
    try {
      const url = new URL(href, location.origin);
      return url.origin === location.origin ? url.pathname.match(/^\/v\/([a-z0-9]+)\/?$/i)?.[1] || "" : "";
    } catch (_) { return ""; }
  };
  const takeNativeCard = (id) => {
    const card = [...nativeList.querySelectorAll(":scope > .item")].find((item) => cardId(item) === id);
    if (!card) return null;
    const marker = document.createComment("actor magnet sort: original card");
    card.before(marker);
    state.moved.push({ card, marker });
    return card;
  };
  const announceCards = (cards, { notifyScroll = true } = {}) => {
    // Existing filter versions already expose this event and re-check scores,
    // blocked items and keyword rules synchronously before the next paint.
    window.dispatchEvent(new CustomEvent("JavDB.filter.keywordConfigChanged"));
    if (notifyScroll && cards.length) window.dispatchEvent(new CustomEvent("JavDB.scroll", { detail: cards }));
  };
  const park = (node) => {
    if (!node?.parentNode || state.parked.some((entry) => entry.node === node)) return;
    const marker = document.createComment("actor magnet sort: original view");
    node.before(marker);
    node.remove();
    state.parked.push({ node, marker });
  };
  const mount = () => {
    const pagination = nativeList.parentElement?.querySelector(":scope > nav.pagination");
    const nativeLoad = [...(nativeList.parentElement?.querySelectorAll(":scope > .x-load") || [])];
    park(nativeList);
    park(pagination);
    nativeLoad.forEach(park);
    const listMarker = state.parked.find((entry) => entry.node === nativeList)?.marker;
    state.sortedList = document.createElement("div");
    state.sortedList.className = nativeList.className;
    state.sortedList.id = "x-actor-magnet-results";
    listMarker.after(state.sortedList);
    state.load = document.createElement("button");
    state.load.type = "button";
    state.load.className = "button is-rounded has-text-grey is-flex my-4 mx-auto x-load";
    state.load.addEventListener("click", () => { if (!state.busy && !state.failed && !state.exhausted) loadNext(); });
    state.sortedList.after(state.load);
    state.retry = document.createElement("button");
    state.retry.type = "button";
    state.retry.className = "button is-small x-actor-magnet-retry";
    state.retry.textContent = "重试读取";
    state.retry.hidden = true;
    state.retry.addEventListener("click", retry);
    state.load.after(state.retry);
    state.nativeSelected = [...toolbar.querySelectorAll("a.is-selected")].map((node) => ({ node, wasInfo: node.classList.contains("is-info") }));
    state.nativeSelected.forEach(({ node }) => node.classList.remove("is-selected", "is-info"));
    button.classList.add("is-info", "is-selected");
    button.setAttribute("aria-pressed", "true");
    state.active = true;
  };
  const restore = () => {
    state.generation++;
    state.controller?.abort();
    state.controller = null;
    state.active = false;
    state.starting = false;
    state.busy = false;
    state.moved.forEach(({ card, marker }) => { if (marker.parentNode) marker.replaceWith(card); });
    state.parked.forEach(({ node, marker }) => { if (marker.parentNode) marker.replaceWith(node); });
    state.sortedList?.remove();
    state.load?.remove();
    state.retry?.remove();
    state.nativeSelected.forEach(({ node, wasInfo }) => { node.classList.add("is-selected"); node.classList.toggle("is-info", wasInfo); });
    button.classList.remove("is-info", "is-selected");
    button.disabled = false;
    button.setAttribute("aria-pressed", "false");
    Object.assign(state, { sortedList: null, load: null, retry: null, parked: [], moved: [], nativeSelected: [], pending: [], failed: false, unverified: 0, exhausted: false, page: 0, seen: new Set() });
    setStatus("");
    window.dispatchEvent(new CustomEvent("JavDB.filter.keywordConfigChanged"));
  };
  const setLoadState = () => {
    if (!state.load) return;
    state.load.disabled = state.busy || state.failed || state.exhausted;
    state.load.classList.toggle("is-loading", state.busy);
    // Keep "暂无更多" strictly for genuine exhaustion so match115 recheck does
    // not terminate early while cards are still loading or paused on retry.
    state.load.textContent = state.busy ? "正在读取卡片…"
      : state.failed ? "读取已暂停"
        : state.exhausted ? "暂无更多" : "加载下一页";
    state.retry.hidden = !state.failed || state.busy;
  };
  const placeholder = (movie) => {
    const node = document.createElement("div");
    node.className = "x-actor-magnet-slot";
    const link = document.createElement("a");
    link.href = `/v/${movie.id}`;
    link.textContent = movie.number || movie.id;
    const note = document.createElement("small");
    note.textContent = "正在获取网页卡片和评分，暂未参与筛选";
    node.append(link, note);
    return node;
  };
  const addPage = (movies) => {
    if (movies.some((movie) => !/^[a-z0-9]+$/i.test(String(movie?.id || "")))) {
      throw new Error("分页包含无效的作品 ID，已保留当前结果");
    }
    const fresh = [];
    for (const movie of movies) {
      const id = String(movie?.id || "");
      if (!/^[a-z0-9]+$/i.test(id) || state.seen.has(id)) continue;
      state.seen.add(id);
      const slot = placeholder({ ...movie, id });
      state.sortedList.append(slot);
      fresh.push({ movie: { ...movie, id }, slot });
    }
    state.pending.push(...fresh);
    return fresh.length;
  };
  const fillCards = async (generation) => {
    const signal = state.controller.signal;
    while (current(generation) && state.pending.length) {
      const entry = state.pending[0];
      try {
        entry.slot.querySelector("button")?.remove();
        const note = entry.slot.querySelector("small");
        if (note) note.textContent = "正在获取网页卡片和评分，暂未参与筛选";
        const reusedCard = takeNativeCard(entry.movie.id);
        const card = reusedCard || await getNativeCard(entry.movie, signal);
        if (!current(generation)) return;
        entry.slot.replaceWith(card);
        state.pending.shift();
        announceCards([card], { notifyScroll: !reusedCard });
        updateStatus(`磁链更新排序：正在读取网页卡片，剩余 ${state.pending.length} 部。`);
      } catch (error) {
        if (!current(generation) || error.name === "AbortError") return;
        const note = entry.slot.querySelector("small");
        if (note) note.textContent = "卡片或评分读取失败，未参与筛选";
        if (!error.skippable) entry.slot.querySelector("button")?.remove();
        if (error.skippable && !entry.slot.querySelector("button")) {
          const skip = document.createElement("button");
          skip.type = "button";
          skip.className = "button is-small";
          skip.textContent = "跳过此部并继续";
          skip.addEventListener("click", () => {
            if (!state.active || state.busy || state.pending[0] !== entry) return;
            skip.remove();
            entry.slot.querySelector("small").textContent = "已跳过，评分未确认，未参与筛选";
            state.pending.shift();
            state.unverified++;
            state.failed = false;
            if (state.pending.length) retry();
            else {
              updateStatus(`磁链更新排序：已处理 ${state.seen.size} 部含磁链作品，其中 ${state.unverified} 部评分未确认。`);
              setLoadState();
            }
          });
          entry.slot.append(skip);
        }
        state.failed = true;
        updateStatus(`读取已暂停：${error.message || "网络错误"}。可重试或返回原排序。`);
        return;
      }
    }
    if (current(generation)) updateStatus(`磁链更新排序：已处理 ${state.seen.size} 部含磁链作品${state.unverified ? `，其中 ${state.unverified} 部评分未确认` : ""}。`);
  };
  async function loadNext() {
    if (!state.active || state.busy || state.failed || state.exhausted) return;
    const generation = state.generation;
    state.busy = true;
    setLoadState();
    try {
      const page = state.page + 1;
      const movies = await getPage(page, state.controller.signal);
      if (!current(generation)) return;
      if (!movies.length) { state.exhausted = true; updateStatus("磁链更新排序：已到最后一页。"); return; }
      if (!addPage(movies)) throw new Error("分页结果重复或缺少有效作品，已暂停");
      state.page = page;
      await fillCards(generation);
    } catch (error) {
      if (!current(generation) || error.name === "AbortError") return;
      state.failed = true;
      updateStatus(`读取已暂停：${error.message || "网络错误"}。可重试或返回原排序。`);
    } finally {
      if (current(generation)) { state.busy = false; setLoadState(); }
    }
  }
  async function retry() {
    if (!state.active || state.busy) return;
    state.failed = false;
    if (!state.pending.length) return loadNext();
    const generation = state.generation;
    state.busy = true;
    setLoadState();
    try { await fillCards(generation); }
    finally { if (current(generation)) { state.busy = false; setLoadState(); } }
  }
  async function activate() {
    const tags = new URL(location.href).searchParams.getAll("t").flatMap((part) => part.split(",")).filter(Boolean);
    if (tags.some((tag) => tag !== "d")) {
      setStatus("当前演员标签暂不能与磁链排序组合；请先切换到全部作品或含磁链，再使用此排序。");
      return;
    }
    const generation = ++state.generation;
    state.controller = new AbortController();
    state.starting = true;
    button.disabled = true;
    setStatus("正在读取演员信息和磁链更新排序…");
    try {
      state.actorType = await getActorType(state.controller.signal);
      if (!current(generation)) return;
      mount();
      button.disabled = false;
      await loadNext();
    } catch (error) {
      if (!current(generation) || error.name === "AbortError") return;
      setStatus(`无法启用磁链排序：${error.message || "网络错误"}。原排序保持不变。`);
    } finally {
      if (current(generation)) { state.starting = false; button.disabled = false; }
    }
  }
  button.addEventListener("click", () => { if (state.active || state.starting) restore(); else activate(); });
  window.addEventListener("scroll", () => {
    if (!state.active || state.busy || state.failed || state.exhausted || !state.load) return;
    if (state.load.getBoundingClientRect().top <= window.innerHeight + 300) loadNext();
  }, { passive: true });
})();
