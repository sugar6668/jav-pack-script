// ==UserScript==
// @name            JavDB.actorSort
// @namespace       JavDB.actorSort@blc
// @version         0.3.2
// @author          blc
// @description     将清单影片按演员分组，并按演员名字或清单作品数排序
// @match           https://javdb.com/lists/*
// @match           https://javdb.com/v/*
// @icon            https://javdb.com/favicon.ico
// @run-at          document-end
// @grant           GM_getValue
// @grant           GM_setValue
// @grant           GM_deleteValue
// @grant           GM_listValues
// ==/UserScript==

(function () {
  "use strict";

  const CACHE_PREFIX = "JavDB.actorSort.movie.v2:";
  const ACTORS_KEY = "JavDB.actorSort.actressIndex.v2";
  const SNAPSHOT_PREFIX = "JavDB.actorSort.list.v2:";
  const TEMP_PREFIX = "JavDB.actorSort.temp.v3:";
  const SORT_KEY = "JavDB.actorSort.order.v1";
  const LIST_ORDER_PREFIX = "JavDB.actorSort.listOrder.v1:";
  const REMEMBER_KEY = "JavDB.actorSort.remember.v2";
  const REQUEST_TIME_KEY = "JavDB.actorSort.lastRequest.v2";
  const COOLDOWN_KEY = "JavDB.actorSort.cooldown.v2";
  const CACHE_TTL = 30 * 24 * 60 * 60 * 1000;
  // Local test pages can shorten delays; the userscript only matches JavDB.
  const testOptions = location.hostname === "127.0.0.1" ? window.__actorSortTestOptions || {} : {};
  const DETAIL_GAP = Number.isFinite(testOptions.requestGap) ? testOptions.requestGap : 8000;
  const LIST_GAP = Number.isFinite(testOptions.listGap) ? testOptions.listGap : Number.isFinite(testOptions.requestGap) ? testOptions.requestGap : 2000;
  const BATCH_REST = Number.isFinite(testOptions.batchRest) ? Math.max(0, testOptions.batchRest) : 20000;
  const CAUTIOUS_GAP = Number.isFinite(testOptions.cautiousGap) ? testOptions.cautiousGap : 15000;
  const CAUTIOUS_REST = Number.isFinite(testOptions.cautiousRest) ? testOptions.cautiousRest : 60000;
  const RECOVERY_WINDOW = Number.isFinite(testOptions.recoveryWindow) ? testOptions.recoveryWindow : 60 * 60 * 1000;
  const TEMP_TTL = Number.isFinite(testOptions.tempTTL) ? testOptions.tempTTL : 24 * 60 * 60 * 1000;
  const requestLimit = () => Number.isInteger(testOptions.maxRequests) ? Math.max(1, testOptions.maxRequests) : 5;
  const MIN_COOLDOWN = Number.isFinite(testOptions.cooldown) ? testOptions.cooldown : 60 * 60 * 1000;
  const REQUEST_TIMEOUT = 20000;
  const MAX_PAGES = 200;
  const readValue = (key, fallback) => {
    try { return GM_getValue(key, fallback); } catch (_) { return fallback; }
  };
  const writeValue = (key, value) => {
    try { GM_setValue(key, value); return true; } catch (error) { console.warn("[JavDB.actorSort] 保存缓存失败", error); return false; }
  };
  const inRecovery = () => {
    const until = Number(readValue(COOLDOWN_KEY, 0)) || 0;
    return until > 0 && Date.now() >= until && Date.now() - until < RECOVERY_WINDOW;
  };
  const detailGap = () => inRecovery() ? Math.max(DETAIL_GAP, CAUTIOUS_GAP) : DETAIL_GAP;
  const batchRest = () => inRecovery() ? Math.max(BATCH_REST, CAUTIOUS_REST) : BATCH_REST;
  const validActor = (actor) => actor && typeof actor.name === "string" && actor.name.trim()
    && typeof actor.id === "string" && /^\/actors\/[^/?#]+\/?$/.test(actor.id);
  const normalizeActors = (actors) => {
    const unique = new Map();
    for (const actor of actors) {
      if (!validActor(actor)) continue;
      const id = actor.id.replace(/\/$/, "");
      if (!unique.has(id)) unique.set(id, { id, name: actor.name.trim() });
    }
    return [...unique.values()];
  };
  const readActorIndex = () => {
    const saved = readValue(ACTORS_KEY, []);
    return new Map((Array.isArray(saved) ? saved : []).filter((item) => validActor(item) && ["female", "male"].includes(item.gender))
      .map((item) => [item.id.replace(/\/$/, ""), { id: item.id.replace(/\/$/, ""), name: item.name.trim(), gender: item.gender }]));
  };
  let actorIndex = readActorIndex();
  const rememberActors = async (people) => {
    const merge = () => {
      const latest = readActorIndex();
      let changed = false;
      for (const person of people) {
        if (!validActor(person)) continue;
        const id = person.id.replace(/\/$/, "");
        const old = latest.get(id);
        if (person.gender === "unknown") {
          if (old) { latest.delete(id); changed = true; }
          continue;
        }
        if (!["female", "male"].includes(person.gender)) continue;
        if (!old || old.name !== person.name || old.gender !== person.gender) {
          latest.set(id, { id, name: person.name.trim(), gender: person.gender });
          changed = true;
        }
      }
      actorIndex = latest;
      if (changed) writeValue(ACTORS_KEY, [...actorIndex.values()]);
    };
    if (navigator.locks?.request) await navigator.locks.request("JavDB.actorSort.actorIndex", { mode: "exclusive" }, merge);
    else merge();
  };
  const parseActors = (doc) => {
    const panel = doc.querySelector(".movie-panel-info");
    if (!panel || !panel.querySelector(".panel-block")) throw new Error("未识别影片详情");
    const row = [...panel.querySelectorAll(".panel-block")].find((block) => /^(?:演员|演員|actors?|cast)\s*[:：]?$/i.test(block.querySelector("strong")?.textContent.trim() || ""));
    const value = row?.querySelector(".value");
    if (!row || !value) throw new Error("演员字段未识别");
    const links = [...value.querySelectorAll('a[href*="/actors/"]')];
    if (!links.length) {
      const text = value.textContent.trim();
      if (!text || /^(?:未知|不明|不詳|不详|无|無|暫無|暂无|unknown|none|n\/?a|[-—–]+)$/i.test(text)) {
        return { actors: [], people: [], empty: true, unconfirmed: false };
      }
      throw new Error("演员链接未识别");
    }
    const people = [];
    for (const [index, link] of links.entries()) {
      try {
        const url = new URL(link.getAttribute("href"), location.origin);
        if (url.origin !== location.origin) continue;
        const next = links[index + 1];
        let cursor = link.nextSibling;
        let symbols = link.textContent || "";
        while (cursor && cursor !== next) { symbols += cursor.textContent || ""; cursor = cursor.nextSibling; }
        const female = link.classList.contains("actor-female") || /♀/.test(symbols);
        const male = link.classList.contains("actor-male") || /♂/.test(symbols);
        const id = url.pathname.replace(/\/$/, "");
        const remembered = actorIndex.get(id)?.gender;
        const gender = female === male ? (female ? "unknown" : remembered || "unknown") : female ? "female" : "male";
        const person = { id, name: link.textContent.replace(/[♀♂]/g, "").trim(), gender };
        if (validActor(person)) people.push(person);
      } catch (_) { /* Ignore malformed links. */ }
    }
    if (!people.length) throw new Error("演员链接未识别");
    const genders = new Map();
    for (const person of people) {
      if (!genders.has(person.id)) genders.set(person.id, new Set());
      genders.get(person.id).add(person.gender);
    }
    for (const person of people) if (genders.get(person.id).size > 1 || genders.get(person.id).has("unknown")) person.gender = "unknown";
    return {
      actors: normalizeActors(people.filter((person) => person.gender === "female")),
      people,
      empty: !people.some((person) => person.gender === "female" || person.gender === "unknown"),
      unconfirmed: people.some((person) => person.gender === "unknown"),
    };
  };
  const cachePath = (url) => CACHE_PREFIX + new URL(url, location.origin).pathname;
  const saveDetailCache = (url, result) => {
    writeValue(cachePath(url), { time: Date.now(), actors: result.actors, empty: result.empty, unconfirmed: result.unconfirmed });
  };

  // Visiting a normal detail page passively enriches the local index and cache.
  if (/^\/v\/[^/]+\/?$/.test(location.pathname)) {
    try {
      const result = parseActors(document);
      rememberActors(result.people).then(() => saveDetailCache(location.href, result)).catch(() => {});
    } catch (_) { /* Pages without a recognizable cast do not seed the index. */ }
    return;
  }
  if (!/^\/lists\/[^/]+\/?$/.test(location.pathname)) return;
  const original = document.querySelector(".movie-list");
  if (!original) return;
  const collator = new Intl.Collator("zh-Hans", { numeric: true, sensitivity: "base" });
  const validOrders = new Set(["count-desc", "count-asc", "name-asc", "name-desc"]);
  const listKeyUrl = new URL(location.href);
  listKeyUrl.hash = "";
  listKeyUrl.searchParams.delete("page");
  listKeyUrl.searchParams.sort();
  const SNAPSHOT_KEY = SNAPSHOT_PREFIX + listKeyUrl.pathname + listKeyUrl.search;
  const TEMP_KEY = TEMP_PREFIX + listKeyUrl.pathname + listKeyUrl.search;
  const LIST_ORDER_KEY = LIST_ORDER_PREFIX + listKeyUrl.pathname + listKeyUrl.search;
  const savedOrder = readValue(SORT_KEY, "count-desc");
  const chooseOrder = (fallback, savedAt = 0) => {
    const preference = readValue(LIST_ORDER_KEY, null);
    if (validOrders.has(preference?.order) && Number.isFinite(preference.updatedAt) && preference.updatedAt >= savedAt) return preference.order;
    return validOrders.has(fallback) ? fallback : validOrders.has(savedOrder) ? savedOrder : "count-desc";
  };
  const state = {
    entries: new Map(),
    scope: "loaded",
    pagesComplete: false,
    stale: false,
    error: "",
    controller: null,
    order: chooseOrder(savedOrder),
    hasResults: false,
    grouped: false,
    requestCount: 0,
    list: null,
    mode: "",
    nextPage: null,
    pageNumber: 1,
    useCurrentPage: false,
    seenPages: new Set(),
    restoredAt: 0,
    restoredKind: "",
    savedAt: 0,
    capturedAt: 0,
    initialSource: new Set(),
  };

  const style = document.createElement("style");
  style.textContent = `
    html.x-as-view .x-as-original { display: none !important; }
    html.x-as-reading .x-load { display: none !important; }
    .toolbar .x-as-trigger { min-width: 6.5em; margin-left: .25rem; margin-bottom: .5rem; font-size: var(--x-size-sm, .75rem); font-weight: 600; }
    .x-as-launcher { margin: 12px 0; }
    .x-as-trigger[data-busy="1"]::after { content: ""; display: inline-block; width: 6px; height: 6px; margin-left: 6px; border-radius: 50%; background: #4a79df; }
    .x-as-toolbar { margin: 8px 0 16px; overflow: hidden; border: 1px solid #dce3ed; border-radius: 8px; background: #fff; color: #263244; font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", sans-serif; box-shadow: 0 6px 20px #22385810; }
    .x-as-toolbar[hidden] { display: none !important; }
    .x-as-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 54px; padding: 10px 16px; border-bottom: 1px solid #e5e9f0; }
    .x-as-identity { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .x-as-icon { display: grid; flex: 0 0 auto; place-items: center; width: 32px; height: 32px; border-radius: 8px; color: #3566d6; background: #edf3ff; font-size: 14px; font-weight: 700; }
    .x-as-title { font-size: 15px; font-weight: 700; }
    .x-as-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 12px 16px 4px; }
    .x-as-toolbar button, .x-as-toolbar select { min-height: 32px; padding: 5px 10px; border: 1px solid #cbd5e1; border-radius: 5px; color: #27364a; background: white; font: inherit; font-size: 13px; }
    .x-as-toolbar button { cursor: pointer; }
    .x-as-toolbar .x-as-close { min-width: 32px; padding: 3px; border-color: transparent; color: #758094; background: transparent; font-size: 22px; line-height: 1; }
    .x-as-toolbar button:hover:not(:disabled) { border-color: #4b78d1; color: #2557b1; }
    .x-as-toolbar button:disabled { opacity: .5; cursor: default; }
    .x-as-toolbar .x-as-primary { color: white; background: #486ec2; border-color: #486ec2; }
    .x-as-toolbar .x-as-primary:hover:not(:disabled) { color: white; background: #395da9; }
    .x-as-toolbar label { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; }
    .x-as-list-status, .x-as-status { margin: 5px 16px 0; color: #586a80; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
    .x-as-list-status[data-error="1"], .x-as-status[data-error="1"] { color: #a43d35; }
    .x-as-hint { margin: 3px 16px 12px; color: #738198; font-size: 12px; line-height: 1.6; }
    .x-as-saved { margin: 10px 0; padding: 9px 12px; border: 1px solid #dbe7fa; border-radius: 6px; color: #425f89; background: #f2f7ff; font-size: 12px; }
    .x-as-saved[hidden] { display: none !important; }
    .x-as-groups { margin: 12px 0 24px; }
    .x-as-groups[hidden], .x-as-toolbar [hidden] { display: none !important; }
    .x-as-group { margin: 0 0 12px; border: 1px solid #dce3ed; border-radius: 8px; background: #f8fafc; }
    .x-as-group > summary { display: flex; align-items: center; gap: 10px; padding: 11px 14px; cursor: pointer; list-style: none; }
    .x-as-group > summary::-webkit-details-marker { display: none; }
    .x-as-group > summary::before { content: "▸"; color: #74849c; }
    .x-as-group[open] > summary::before { content: "▾"; }
    .x-as-group .x-as-name { font-weight: 700; color: #304666; }
    .x-as-group .x-as-count { margin-left: auto; padding: 2px 8px; border-radius: 12px; color: #42618f; background: #e5edf9; font-size: 12px; white-space: nowrap; }
    .x-as-group .x-as-grid { margin: 0; padding: 2px 14px 14px; }
    @media (prefers-color-scheme: dark) {
      .x-as-toolbar, .x-as-group { border-color: #43516a; background: #202938; color: #e0e7f1; }
      .x-as-header { border-color: #43516a; }
      .x-as-toolbar button, .x-as-toolbar select { border-color: #536079; background: #303b4d; color: #e0e7f1; }
      .x-as-toolbar .x-as-close { border-color: transparent; background: transparent; }
      .x-as-toolbar .x-as-primary { background: #486ec2; }
      .x-as-list-status, .x-as-status, .x-as-hint { color: #bac8dc; }
      .x-as-saved { color: #ccdaf0; background: #26354a; border-color: #43516a; }
      .x-as-list-status[data-error="1"], .x-as-status[data-error="1"] { color: #ffad9e; }
      .x-as-group .x-as-name { color: #d8e5fa; }
      .x-as-group .x-as-count { color: #d1e0fa; background: #364760; }
    }
  `;
  document.head.appendChild(style);

  const toolbar = document.createElement("section");
  toolbar.id = "javdb-actor-sort-controls";
  toolbar.className = "x-as-toolbar";
  toolbar.hidden = true;
  toolbar.setAttribute("aria-label", "演员分组排序");
  toolbar.innerHTML = `
    <header class="x-as-header">
      <div class="x-as-identity"><span class="x-as-icon" aria-hidden="true">演</span><strong class="x-as-title">演员分组</strong></div>
      <button type="button" class="x-as-close" data-as-close aria-label="关闭演员分组面板" title="关闭">×</button>
    </header>
    <div class="x-as-controls">
      <label>演员排序 <select data-as-order aria-label="演员分组排序">
        <option value="count-desc">作品数：多到少</option>
        <option value="count-asc">作品数：少到多</option>
        <option value="name-asc">名字：升序</option>
        <option value="name-desc">名字：降序</option>
      </select></label>
      <button type="button" data-as-full>读取 / 更新清单</button>
      <button type="button" class="x-as-primary" data-as-actors disabled>获取演员并排序</button>
      <button type="button" data-as-resume hidden>继续读取</button>
      <button type="button" data-as-stop hidden>暂停</button>
      <button type="button" data-as-original hidden>查看原清单</button>
      <button type="button" data-as-grouped hidden>查看分组</button>
      <button type="button" data-as-expand hidden>展开全部</button>
      <button type="button" data-as-collapse hidden>收起全部</button>
      <label><input type="checkbox" data-as-refresh> 刷新演员缓存</label>
      <label><input type="checkbox" data-as-remember> 记住完整排序</label>
    </div>
    <div class="x-as-list-status" role="status" aria-live="polite">先读取清单；读取完成后再获取演员并排序。</div>
    <div class="x-as-status" role="status" aria-live="polite"></div>
    <div class="x-as-hint">标题和缓存会立即在本地识别；陌生名字需要详情确认性别，标题推断可能遗漏合演者。勾选“刷新演员缓存”会重新请求详情；清单缓存保留 24 小时。</div>
  `;
  original.before(toolbar);

  const trigger = document.createElement("button");
  trigger.id = "javdb-actor-sort-trigger";
  trigger.type = "button";
  trigger.className = "button is-small x-as-trigger";
  trigger.textContent = "演员分组";
  trigger.title = "按演员分组和排序清单影片";
  trigger.setAttribute("aria-controls", toolbar.id);
  trigger.setAttribute("aria-expanded", "false");
  let launcher;
  const mountTrigger = () => {
    const review = document.getElementById("javdb-review-keywords-trigger");
    const siteToolbar = document.querySelector(".toolbar");
    if (review?.isConnected) {
      if (review.nextElementSibling !== trigger) review.after(trigger);
    } else if (siteToolbar) {
      if (trigger.parentElement !== siteToolbar) siteToolbar.append(trigger);
    } else {
      if (!launcher?.isConnected) {
        launcher = document.createElement("div");
        launcher.className = "x-as-launcher";
        toolbar.before(launcher);
      }
      if (trigger.parentElement !== launcher) launcher.append(trigger);
    }
    if (launcher?.isConnected && !launcher.childElementCount) launcher.remove();
  };
  const setPanelOpen = (open) => {
    toolbar.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
  };
  trigger.addEventListener("click", () => setPanelOpen(toolbar.hidden));
  toolbar.querySelector("[data-as-close]").addEventListener("click", () => {
    setPanelOpen(false);
    trigger.focus();
  });
  toolbar.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    setPanelOpen(false);
    trigger.focus();
    event.stopPropagation();
  });
  mountTrigger();
  let mountQueued = false;
  new MutationObserver(() => {
    if (mountQueued) return;
    mountQueued = true;
    queueMicrotask(() => { mountQueued = false; mountTrigger(); });
  }).observe(document.body, { childList: true, subtree: true });

  const groups = document.createElement("div");
  groups.className = "x-as-groups";
  groups.hidden = true;
  groups.setAttribute("aria-label", "演员分组结果");
  // Keep the original list immediately followed by pagination so JavDB.scroll
  // can still find its normal next-page target regardless of script load order.
  const pagination = [...original.parentElement.children].find((node) => node.matches?.("nav.pagination"));
  if (pagination) pagination.after(groups);
  else original.after(groups);
  const savedNotice = document.createElement("div");
  savedNotice.className = "x-as-saved";
  savedNotice.hidden = true;
  groups.before(savedNotice);

  const ui = Object.fromEntries(["order", "full", "actors", "resume", "stop", "original", "grouped", "expand", "collapse", "refresh", "remember"]
    .map((name) => [name, toolbar.querySelector(`[data-as-${name}]`)]));
  const status = toolbar.querySelector(".x-as-status");
  const listStatus = toolbar.querySelector(".x-as-list-status");
  ui.order.value = state.order;
  ui.remember.checked = readValue(REMEMBER_KEY, true) !== false;

  const setStatus = (text, isError = false) => {
    status.textContent = text;
    status.dataset.error = isError ? "1" : "0";
  };
  const setListStatus = (text, isError = false) => {
    listStatus.textContent = text;
    listStatus.dataset.error = isError ? "1" : "0";
  };
  const markOriginalNodes = () => {
    original.classList.add("x-as-original");
    [...original.parentElement.children].forEach((node) => {
      if (node.matches?.("nav.pagination, .x-load")) node.classList.add("x-as-original");
    });
  };
  const setGrouped = (active) => {
    state.grouped = Boolean(active && state.hasResults);
    markOriginalNodes();
    document.documentElement.classList.toggle("x-as-view", state.grouped);
    groups.hidden = !state.grouped;
    savedNotice.hidden = !state.grouped || !state.restoredAt;
    ui.original.hidden = !state.grouped;
    ui.grouped.hidden = state.grouped || !state.hasResults;
    ui.expand.hidden = !state.grouped;
    ui.collapse.hidden = !state.grouped;
  };
  const setBusy = (busy) => {
    document.documentElement.classList.toggle("x-as-reading", busy);
    ui.full.disabled = busy;
    ui.actors.disabled = busy || !state.list?.pagesComplete || state.list.stale;
    ui.resume.disabled = busy;
    ui.order.disabled = busy;
    ui.refresh.disabled = busy;
    ui.remember.disabled = busy;
    ui.stop.hidden = !busy;
    trigger.dataset.busy = busy ? "1" : "0";
    trigger.title = busy ? "演员分组正在读取，点击查看进度" : "按演员分组和排序清单影片";
  };

  const movieUrl = (card, base) => {
    const link = card.matches?.('a[href*="/v/"]') ? card : card.querySelector?.('a[href*="/v/"]');
    if (!link) return null;
    try {
      const url = new URL(link.getAttribute("href"), base);
      if (url.origin !== location.origin || !/^\/v\/[^/]+\/?$/.test(url.pathname)) return null;
      url.search = "";
      url.hash = "";
      return url.href;
    } catch (_) { return null; }
  };
  const addCards = (container, base, target = state.entries) => {
    let added = 0;
    for (const card of container.children) {
      const url = movieUrl(card, base);
      if (!url || target.has(url)) continue;
      target.set(url, { url, card, status: "pending", actors: [] });
      added++;
    }
    return added;
  };
  const cacheKey = (entry) => cachePath(entry.url);
  const readCache = (entry) => {
    const cached = readValue(cacheKey(entry), null);
    if (!cached || !Number.isFinite(cached.time) || cached.time > Date.now() || Date.now() - cached.time > CACHE_TTL
      || !Array.isArray(cached.actors) || !cached.actors.every(validActor) || typeof cached.empty !== "boolean"
      || (cached.unconfirmed != null && typeof cached.unconfirmed !== "boolean")
      || (cached.empty && (cached.actors.length || cached.unconfirmed)) || (!cached.empty && !cached.actors.length && !cached.unconfirmed)) return false;
    entry.actors = normalizeActors(cached.actors);
    entry.status = cached.unconfirmed ? "partial" : cached.empty ? "empty" : "done";
    entry.source = "cache";
    return true;
  };
  const compactName = (value) => String(value || "").normalize("NFKC").toLocaleLowerCase().replace(/[\s·・]/g, "");
  const titleOf = (card) => {
    const title = card.querySelector(".video-title")?.cloneNode(true);
    const number = title?.querySelector("strong");
    const numberText = number?.textContent.trim().normalize("NFKC") || "";
    if (/^(?:[a-z0-9]{1,15}[-_ ]\d{2,}[a-z0-9]*|[a-z]{2,12}\d{2,}|\d{5,}[-_]\d{2,})$/i.test(numberText)) number.remove();
    title?.querySelectorAll("button, .x-match, .x-match-force, .rk-fetch-state").forEach((node) => node.remove());
    const link = card.matches?.('a[href*="/v/"]') ? card : card.querySelector('a[href*="/v/"]');
    return `${title?.textContent || ""} ${link?.getAttribute("title") || ""}`.normalize("NFKC").toLocaleLowerCase();
  };
  const titleCandidates = () => {
    const candidates = new Map();
    for (const actor of actorIndex.values()) {
      const key = compactName(actor.name);
      const length = [...key].length;
      if (length < 2 || (length === 2 && !/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]{2}$/u.test(key))) continue;
      if (!candidates.has(key)) candidates.set(key, []);
      candidates.get(key).push(actor);
    }
    return [...candidates].filter(([, actors]) => actors.length === 1 && actors[0].gender === "female")
      .sort((a, b) => b[0].length - a[0].length)
      .map(([name, [actor]]) => {
        const ascii = /^[a-z0-9]+$/i.test(name);
        const short = [...name].length === 2;
        const rawName = actor.name.normalize("NFKC").toLocaleLowerCase().trim();
        const escape = (part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = ascii ? rawName.split(/\s+/).map(escape).join("\\s*") : short ? [...name].map(escape).join("[\\s·・]*") : "";
        const expression = ascii ? new RegExp(`(?:^|[^a-z0-9])(${pattern})(?=$|[^a-z0-9])`, "i")
          : short ? new RegExp(`(?:^|[\\s\\p{P}\\p{S}])(${pattern})(?=$|[\\s\\p{P}\\p{S}])`, "iu") : null;
        return { name, actor, raw: ascii || short, expression };
      });
  };
  const inferFromTitle = (entry, candidates) => {
    const title = titleOf(entry.card);
    if (!title) return false;
    const hits = [];
    const occupied = { compact: [], raw: [] };
    const compactTitle = compactName(title);
    for (const { name, actor, raw, expression } of candidates) {
      const source = raw ? title : compactTitle;
      const rawMatch = expression?.exec(source);
      let at = raw ? (rawMatch ? rawMatch.index + rawMatch[0].length - rawMatch[1].length : -1) : source.indexOf(name);
      while (at >= 0) {
        const end = at + (raw ? rawMatch[1].length : name.length);
        const spans = occupied[raw ? "raw" : "compact"];
        if (!spans.some(([start, finish]) => at < finish && end > start)) {
          hits.push(actor);
          spans.push([at, end]);
          break;
        }
        at = raw ? -1 : source.indexOf(name, at + 1);
      }
    }
    entry.actors = normalizeActors(hits);
    if (!entry.actors.length) return false;
    entry.status = "title";
    entry.source = "title";
    return true;
  };
  const hydrateLocal = (refresh = false) => {
    if (refresh) return;
    actorIndex = readActorIndex();
    const candidates = titleCandidates();
    for (const entry of state.entries.values()) {
      if (entry.status !== "pending") continue;
      if (candidates.length) inferFromTitle(entry, candidates);
      // A previously verified full cast is more complete than a title match.
      readCache(entry);
    }
  };

  const aborted = () => new DOMException("已暂停", "AbortError");
  const wait = (ms, signal) => new Promise((resolve, reject) => {
    if (signal.aborted) return reject(aborted());
    const timer = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); signal.removeEventListener("abort", stop); reject(aborted()); };
    signal.addEventListener("abort", stop, { once: true });
  });
  class StopReading extends Error {}
  const markCooldown = (retry) => {
    const retryAt = retry && /^\d+$/.test(retry.trim()) ? Date.now() + Number(retry) * 1000 : Date.parse(retry || "");
    const until = Math.max(Date.now() + MIN_COOLDOWN, Number.isFinite(retryAt) ? retryAt : 0);
    writeValue(COOLDOWN_KEY, until);
    return until;
  };
  const getDocument = async (url, signal, kind = "detail") => {
    const target = new URL(url, location.href);
    if (target.origin !== location.origin) throw new StopReading("链接指向站外，已停止读取");
    const execute = async () => {
      if (signal.aborted) throw aborted();
      const until = Number(readValue(COOLDOWN_KEY, 0)) || 0;
      if (until > Date.now()) throw new StopReading(`网站冷却至 ${new Date(until).toLocaleString()}，可先使用本地结果`);
      const lastRequestAt = Number(readValue(REQUEST_TIME_KEY, 0)) || 0;
      const interval = kind === "list" ? LIST_GAP : detailGap();
      const gap = Math.max(0, interval - Math.max(0, Date.now() - lastRequestAt));
      if (gap) await wait(gap, signal);
      if (signal.aborted) throw aborted();
      const controller = new AbortController();
      const stop = () => controller.abort();
      signal.addEventListener("abort", stop, { once: true });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, REQUEST_TIMEOUT);
      writeValue(REQUEST_TIME_KEY, Date.now());
      if (kind === "detail") state.requestCount++;
      try {
        const response = await fetch(target.href, { credentials: "same-origin", signal: controller.signal });
        if ([403, 429, 503].includes(response.status)) {
          const until = markCooldown(response.headers.get("Retry-After"));
          throw new StopReading(`网站返回 HTTP ${response.status}，已停止并冷却至 ${new Date(until).toLocaleString()}`);
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (response.url) {
          const finalUrl = new URL(response.url);
          if (finalUrl.origin !== target.origin || finalUrl.pathname.replace(/\/$/, "") !== target.pathname.replace(/\/$/, "")) {
            throw new StopReading("页面被重定向，可能需要登录或验证，已停止读取");
          }
        }
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        if (doc.querySelector('#challenge-form, .cf-challenge, #cf-challenge-running, [id^="cf-chl-"], form[action*="/cdn-cgi/challenge-platform/"]')
          || /just a moment|attention required|checking your browser|verify you are human/i.test(doc.title)) {
          const until = markCooldown(response.headers.get("Retry-After"));
          throw new StopReading(`网站返回验证页面，已停止并冷却至 ${new Date(until).toLocaleString()}`);
        }
        return doc;
      } catch (error) {
        if (signal.aborted) throw aborted();
        if (timedOut) throw new Error("请求超时");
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

  const listFrom = (doc) => {
    const lists = [...doc.querySelectorAll(".movie-list")];
    return lists.find((list) => [...list.children].some((card) => movieUrl(card, location.href)))
      || lists.find((list) => !list.children.length);
  };
  const nextPage = (doc, currentUrl) => {
    const link = doc.querySelector("nav.pagination .pagination-next, nav.pagination a[rel=next]");
    if (!link || link.matches("[disabled], [aria-disabled=true], .is-disabled, .disabled")) return null;
    const href = link.getAttribute("href");
    if (!href || href === "#") return null;
    const url = new URL(href, currentUrl);
    if (url.origin !== location.origin || url.pathname.replace(/\/$/, "") !== location.pathname.replace(/\/$/, "")) {
      throw new StopReading("清单的下一页链接异常，已停止读取");
    }
    url.hash = "";
    return url.href;
  };
  const preparePages = () => {
    const current = new URL(location.href);
    current.hash = "";
    const isFirstPage = !current.searchParams.has("page") || current.searchParams.get("page") === "1";
    const first = new URL(current.href);
    if (!isFirstPage) first.searchParams.set("page", "1");
    return { entries: new Map(), nextPage: first.href, pageNumber: 1, useCurrentPage: isFirstPage,
      seenPages: new Set(), pagesComplete: false, actorStarted: false, capturedAt: Date.now(), savedAt: 0, expiresAt: Date.now() + TEMP_TTL };
  };
  const collectPages = async (signal) => {
    const list = state.list;
    while (list.nextPage && list.pageNumber <= MAX_PAGES) {
      if (signal.aborted) throw aborted();
      const pageUrl = list.nextPage;
      if (list.seenPages.has(pageUrl)) throw new StopReading("清单分页重复，已停止读取");
      setListStatus(`正在读取清单第 ${list.pageNumber} 页，已发现 ${list.entries.size} 部影片…`);
      const pageDoc = list.useCurrentPage ? document : await getDocument(pageUrl, signal, "list");
      const container = pageDoc === document ? original : listFrom(pageDoc);
      if (!container) throw new StopReading(`第 ${list.pageNumber} 页未找到影片列表，已停止读取`);
      addCards(container, pageUrl, list.entries);
      const next = nextPage(pageDoc, pageUrl);
      list.seenPages.add(pageUrl);
      list.nextPage = next;
      list.useCurrentPage = false;
      list.pageNumber++;
      if (!next) list.pagesComplete = true;
      await persistTemp();
      if (!next) return;
    }
    throw new StopReading(`清单超过 ${MAX_PAGES} 页，已停止读取`);
  };
  const buildGroups = () => {
    const byActor = new Map();
    const special = new Map();
    for (const entry of state.entries.values()) {
      if (["done", "title", "partial"].includes(entry.status)) {
        for (const actor of entry.actors) {
          if (!byActor.has(actor.id)) byActor.set(actor.id, { ...actor, entries: [] });
          byActor.get(actor.id).entries.push(entry);
        }
      }
      if (!["done", "title"].includes(entry.status)) {
        const key = entry.status === "empty" ? "empty" : entry.status === "partial" ? "partial" : entry.status === "error" ? "error" : "pending";
        const labels = { empty: "未列出女演员", partial: "演员性别待确认", error: "读取失败", pending: "尚未读取" };
        if (!special.has(key)) special.set(key, { id: key, name: labels[key], entries: [], special: true });
        special.get(key).entries.push(entry);
      }
    }
    const names = (a, b) => collator.compare(a.name, b.name) || collator.compare(a.id, b.id);
    const sorted = [...byActor.values()].sort((a, b) => {
      if (state.order === "name-asc") return names(a, b);
      if (state.order === "name-desc") return -names(a, b);
      const count = a.entries.length - b.entries.length;
      return (state.order === "count-desc" ? -count : count) || names(a, b);
    });
    return [...sorted, ...["empty", "partial", "error", "pending"].filter((key) => special.has(key)).map((key) => special.get(key))];
  };
  const cloneCard = (entry) => {
    const card = entry.card.cloneNode(true);
    // The cloned card has no JS listeners. Remove controls injected by other
    // scripts so their observers can attach fresh, functional controls.
    card.querySelectorAll("script, iframe, object, embed, video, .x-qv-button, .rk-card-button, .rk-fetch-state, .x-match, .x-match-force, .x-match-subtitle")
      .forEach((node) => node.remove());
    card.querySelectorAll(".cover .x-offline").forEach((node) => {
      const buttons = node.closest(".buttons");
      node.remove();
      if (buttons && !buttons.children.length) buttons.remove();
    });
    for (const node of [card, ...card.querySelectorAll("*")]) {
      node.removeAttribute("id");
      node.removeAttribute("data-qv-processed");
      for (const attr of [...node.attributes]) {
        if (/^on/i.test(attr.name) || /^data-(?:match|recheck)-/i.test(attr.name)) node.removeAttribute(attr.name);
      }
    }
    for (const image of card.querySelectorAll("img")) {
      image.loading = "lazy";
      const src = image.getAttribute("src") || "";
      const lazy = image.dataset.src || image.dataset.original || image.dataset.lazySrc;
      if (lazy && (!src || /^data:/i.test(src))) image.setAttribute("src", lazy);
    }
    return card;
  };
  const snapshotCard = (entry) => {
    const card = cloneCard(entry);
    card.querySelectorAll("form, button, input, select, textarea, style, link, meta, audio, .rk-fetch-state")
      .forEach((node) => node.remove());
    for (const node of [card, ...card.querySelectorAll("*")]) {
      for (const attr of [...node.attributes]) {
        if (/^(?:id|style|srcset|on.*|data-.*)$/i.test(attr.name)) node.removeAttribute(attr.name);
      }
      if (node.classList) [...node.classList].filter((name) => /^(?:x-|rk-)/.test(name)).forEach((name) => node.classList.remove(name));
      for (const attr of ["href", "src"]) {
        if (!node.hasAttribute(attr)) continue;
        try {
          const url = new URL(node.getAttribute(attr), location.origin);
          if (!/^https?:$/.test(url.protocol) || (attr === "href" && url.origin !== location.origin)) node.removeAttribute(attr);
          else node.setAttribute(attr, url.href);
        } catch (_) { node.removeAttribute(attr); }
      }
    }
    return card.outerHTML;
  };
  const serializeEntries = (source) => {
    const entries = [];
    let size = 0;
    for (const entry of source.values()) {
      const html = snapshotCard(entry);
      size += html.length;
      if (html.length > 100000 || size > 15000000) {
        throw new Error("卡片数据过大，未能保存");
      }
      entries.push({ url: entry.url, html, status: entry.status, source: entry.source || "", actors: entry.actors });
    }
    return entries;
  };
  const deserializeEntries = (items) => {
    if (!Array.isArray(items) || items.length > 10000) return null;
    const live = new Map([...original.children].map((card) => [movieUrl(card, location.href), card]).filter(([url]) => url));
    const restored = new Map();
    const allowed = new Set(["done", "title", "empty", "partial", "pending", "error"]);
    for (const item of items) {
      if (!item || typeof item.url !== "string" || typeof item.html !== "string" || item.html.length > 100000
        || !allowed.has(item.status) || !Array.isArray(item.actors) || !item.actors.every(validActor)) return null;
      const template = document.createElement("template");
      template.innerHTML = item.html;
      const raw = template.content.firstElementChild;
      if (!raw) return null;
      const clean = document.createElement("template");
      clean.innerHTML = snapshotCard({ card: raw });
      const card = clean.content.firstElementChild;
      const url = card && movieUrl(card, location.origin);
      if (!url || url !== item.url || restored.has(url)) return null;
      const actors = normalizeActors(item.actors);
      if ((["done", "title"].includes(item.status) && !actors.length) || (item.status === "empty" && actors.length)) return null;
      restored.set(url, { url, card: live.get(url) || card, status: item.status, source: item.source || "", actors });
    }
    return restored;
  };
  const persistSnapshot = () => {
    if (!ui.remember.checked || state.scope !== "full" || !state.pagesComplete || state.stale
      || [...state.entries.values()].some((entry) => !["done", "title", "empty"].includes(entry.status))) return false;
    let entries;
    try { entries = serializeEntries(state.entries); }
    catch (error) { state.saveError = error.message; return false; }
    const savedAt = Date.now();
    const saved = writeValue(SNAPSHOT_KEY, {
      version: 2, savedAt, capturedAt: state.capturedAt || savedAt, scope: state.scope, order: state.order, grouped: state.grouped,
      pagesComplete: state.pagesComplete, nextPage: state.nextPage,
      pageNumber: state.pageNumber, seenPages: [...state.seenPages], stale: state.stale, entries,
    });
    state.saveError = saved ? "" : "本地保存失败，请检查用户脚本存储空间";
    if (saved) state.savedAt = savedAt;
    return saved;
  };
  const listPageValid = (value) => {
    try {
      const url = new URL(value);
      return url.origin === location.origin && url.pathname.replace(/\/$/, "") === location.pathname.replace(/\/$/, "");
    } catch (_) { return false; }
  };
  const withTempLock = (callback) => navigator.locks?.request
    ? navigator.locks.request("JavDB.actorSort.temporaryLists", { mode: "exclusive" }, callback)
    : Promise.resolve(callback());
  const removeTemp = (key) => {
    try { if (typeof GM_deleteValue === "function") GM_deleteValue(key); else writeValue(key, null); }
    catch (_) { writeValue(key, null); }
  };
  let expiryTimer;
  const cleanupExpiredTemps = async () => {
    await withTempLock(() => {
      let keys = [TEMP_KEY];
      try { if (typeof GM_listValues === "function") keys = GM_listValues().filter((key) => key.startsWith(TEMP_PREFIX)); } catch (_) { /* Current list is enough. */ }
      for (const key of keys) {
        const item = readValue(key, null);
        if (item && Number.isFinite(item.expiresAt) && item.expiresAt <= Date.now() && !(key === TEMP_KEY && state.controller)) removeTemp(key);
      }
    });
    if (state.list && state.list.expiresAt <= Date.now() && !state.controller) {
      state.list = null;
      updateListUI();
      setListStatus("临时清单已过期清除，请重新读取清单。");
    }
    clearTimeout(expiryTimer);
    const delay = state.list ? Math.max(state.controller ? 60000 : 1000, Math.min(60 * 60 * 1000, state.list.expiresAt - Date.now())) : 60 * 60 * 1000;
    expiryTimer = setTimeout(() => { cleanupExpiredTemps().catch(() => {}); }, delay);
  };
  const persistTemp = async () => {
    const list = state.list;
    if (!list) return false;
    let entries;
    try { entries = serializeEntries(list.entries); }
    catch (error) { list.persistError = `${error.message}，本次进度仅保留在当前页面`; return false; }
    const savedAt = Date.now();
    const payload = { version: 3, savedAt, expiresAt: savedAt + TEMP_TTL, capturedAt: list.capturedAt || savedAt,
      pagesComplete: list.pagesComplete, nextPage: list.nextPage, pageNumber: list.pageNumber,
      seenPages: [...list.seenPages], actorStarted: Boolean(list.actorStarted), refreshActors: Boolean(list.refreshActors),
      order: state.order, stale: Boolean(list.stale), entries };
    const saved = await withTempLock(() => writeValue(TEMP_KEY, payload));
    if (saved) { list.expiresAt = payload.expiresAt; list.savedAt = savedAt; list.persistError = ""; }
    else list.persistError = "临时清单保存失败，本次进度仅保留在当前页面";
    return saved;
  };
  const restoreTemp = () => {
    const saved = readValue(TEMP_KEY, null);
    if (!saved || saved.version !== 3 || !Number.isFinite(saved.expiresAt) || saved.expiresAt <= Date.now()
      || !Number.isFinite(saved.savedAt) || !Array.isArray(saved.seenPages)
      || !Number.isInteger(saved.pageNumber) || saved.pageNumber < 1 || saved.pageNumber > MAX_PAGES + 1
      || typeof saved.pagesComplete !== "boolean" || (!saved.pagesComplete && typeof saved.nextPage !== "string")
      || (saved.nextPage && !listPageValid(saved.nextPage)) || saved.seenPages.some((url) => !listPageValid(url))) return false;
    const entries = deserializeEntries(saved.entries);
    if (!entries) return false;
    state.list = { entries, pagesComplete: saved.pagesComplete, nextPage: saved.nextPage || null, pageNumber: saved.pageNumber,
      useCurrentPage: false, seenPages: new Set(saved.seenPages), actorStarted: Boolean(saved.actorStarted),
      refreshActors: Boolean(saved.refreshActors), order: validOrders.has(saved.order) ? saved.order : null, stale: Boolean(saved.stale),
      capturedAt: Number(saved.capturedAt) || saved.savedAt, savedAt: saved.savedAt, expiresAt: saved.expiresAt };
    updateListUI();
    return true;
  };
  const updateListUI = () => {
    const list = state.list;
    ui.actors.disabled = Boolean(state.controller) || !list?.pagesComplete || list.stale;
    if (!list) {
      ui.resume.hidden = true;
      setListStatus("先读取清单；读取完成后再获取演员并排序。");
      return;
    }
    const pending = [...list.entries.values()].filter((entry) => ["pending", "error"].includes(entry.status)).length;
    ui.resume.hidden = list.stale || (list.pagesComplete ? !list.actorStarted || !pending : !list.entries.size);
    ui.resume.textContent = list.pagesComplete ? "继续获取演员" : "继续读取清单";
    const complete = list.pagesComplete ? "读取完成" : "读取未完成";
    const old = readValue(SNAPSHOT_KEY, null);
    let diff = "";
    if (list.pagesComplete && old?.pagesComplete && Array.isArray(old.entries)) {
      const prior = new Set(old.entries.map((item) => item.url));
      const current = new Set(list.entries.keys());
      const added = [...current].filter((url) => !prior.has(url)).length;
      const removed = [...prior].filter((url) => !current.has(url)).length;
      diff = `；相对已保存排序新增 ${added} 部、移除 ${removed} 部`;
    }
    const partial = [...list.entries.values()].filter((entry) => entry.status === "partial").length;
    const progress = list.stale ? "；页面影片已变化，请更新清单" : list.actorStarted
      ? `；演员待处理 ${pending} 部${partial ? `，性别待确认 ${partial} 部` : ""}` : "；等待获取演员并排序";
    const storage = list.persistError || (list.savedAt ? `临时缓存至 ${new Date(list.expiresAt).toLocaleString()}` : "尚未保存临时缓存");
    setListStatus(`清单${complete}：${list.entries.size} 部${diff}${progress}；${storage}。`, Boolean(list.persistError));
  };
  const groupFill = new WeakMap();
  const notifyCards = (cards) => {
    if (!cards.length) return;
    // Apply the existing filters before notifying other integrations, so an
    // automatically matched card is not queued before its filter is applied.
    window.dispatchEvent(new CustomEvent("JavDB.filter.keywordConfigChanged"));
    window.dispatchEvent(new CustomEvent("JavDB.scroll", { detail: cards }));
  };
  const renderGroups = (resetOpen = false, localPreview = false) => {
    const previous = new Set([...groups.querySelectorAll("details[open]")].map((item) => item.dataset.actor));
    const hadGroups = groups.children.length > 0 && !resetOpen;
    const fragment = document.createDocumentFragment();
    const addedCards = [];
    buildGroups().forEach((group, index) => {
      const details = document.createElement("details");
      details.className = "x-as-group";
      details.dataset.actor = group.id;
      const summary = document.createElement("summary");
      const name = document.createElement(group.special ? "span" : "a");
      name.className = "x-as-name";
      name.textContent = group.name;
      if (!group.special) name.href = group.id;
      const count = document.createElement("span");
      count.className = "x-as-count";
      count.textContent = `${group.entries.length} 部`;
      summary.append(name, count);
      const grid = document.createElement("div");
      grid.className = original.className;
      grid.classList.remove("x-as-original");
      grid.classList.add("x-as-grid");
      const fill = () => {
        if (grid.dataset.filled) return [];
        grid.dataset.filled = "1";
        const cards = group.entries.map(cloneCard);
        grid.append(...cards);
        return cards;
      };
      groupFill.set(details, fill);
      details.append(summary, grid);
      details.addEventListener("toggle", () => { if (details.open) notifyCards(fill()); });
      details.open = hadGroups ? previous.has(group.id) : index < 3 && (!localPreview || !group.special);
      if (details.open) addedCards.push(...fill());
      fragment.append(details);
    });
    groups.replaceChildren(fragment);
    // Reuse the scroll event so card integrations, including 115 offline
    // actions, can initialize copied cards and cards from subsequent pages.
    notifyCards(addedCards);
  };
  const summaryText = () => {
    const entries = [...state.entries.values()];
    const done = entries.filter((entry) => ["done", "empty", "title"].includes(entry.status)).length;
    const inferred = entries.filter((entry) => entry.status === "title").length;
    const partial = entries.filter((entry) => entry.status === "partial").length;
    const failed = entries.filter((entry) => entry.status === "error").length;
    const pending = entries.length - done - failed - partial;
    const scope = state.scope === "loaded" ? "当前已加载范围" : state.pagesComplete ? "整个清单（分页读取完成）" : "整个清单（分页未完成）";
    const reused = entries.filter((entry) => entry.source === "saved").length;
    const saved = state.savedAt && ui.remember.checked && !state.saveError ? "完整排序已保存" : "";
    const unsaved = ui.remember.checked && !state.savedAt
      ? (state.list?.persistError ? "临时保存失败，进度仅保留在当前页面" : partial || failed || pending ? "排序未全部完成，当前结果仅临时保存" : state.restoredKind === "temp" ? "当前结果仅临时保存，尚未写入完整排序" : "") : "";
    const restored = state.restoredAt ? `${state.restoredKind === "temp" ? "从临时进度" : "从完整排序"}恢复于 ${new Date(state.restoredAt).toLocaleString()}` : "";
    const suffix = [reused ? `复用旧排序 ${reused} 部` : "", inferred ? `${inferred} 部按标题推断（可能遗漏合演者）` : "", partial ? `${partial} 部性别待确认` : "", failed ? `${failed} 部读取失败` : "", pending ? `${pending} 部尚未读取` : "", state.stale ? "原清单已变化，请重新读取" : "", restored, saved, unsaved, state.error, state.saveError].filter(Boolean);
    return `${scope}：${entries.length} 部影片，已读取 ${done} 部${suffix.length ? "；" + suffix.join("；") : ""}。`;
  };
  const localProgress = (entries) => {
    const titles = entries.filter((entry) => entry.source === "title").length;
    const cached = entries.filter((entry) => ["cache", "saved"].includes(entry.source)).length;
    const pending = entries.filter((entry) => entry.status === "pending").length;
    return `标题识别 ${titles} 部，本地缓存或旧排序 ${cached} 部，待请求详情 ${pending} 部`;
  };
  const readActors = async (signal, refresh) => {
    const entries = [...state.entries.values()];
    let consecutiveFailures = 0;
    while (true) {
      if (signal.aborted) throw aborted();
      const entry = entries.find((item) => item.status === "pending");
      if (!entry) break;
      const completed = entries.filter((item) => item.status !== "pending").length;
      if (state.requestCount >= requestLimit()) {
        const resumeAt = Date.now() + batchRest();
        do {
          const remaining = Math.max(0, resumeAt - Date.now());
          setStatus(`${localProgress(entries)}；本批已请求 ${state.requestCount} 次详情，休息 ${Math.ceil(remaining / 1000)} 秒后自动继续。`);
          if (!remaining) break;
          await wait(Math.min(remaining, 1000), signal);
        } while (true);
        state.requestCount = 0;
        if (!refresh) {
          // Other tabs may have filled caches or introduced a same-name actor.
          for (const item of entries) if (item.status === "title") { item.status = "pending"; item.actors = []; item.source = ""; }
          hydrateLocal(false);
        }
        continue;
      }
      setStatus(`${localProgress(entries)}；已处理 ${completed}/${entries.length}，详情请求间隔约 ${detailGap() / 1000} 秒${inRecovery() ? "（风控恢复期）" : ""}。`);
      try {
        const doc = await getDocument(entry.url, signal);
        const result = parseActors(doc);
        entry.actors = result.actors;
        entry.status = result.unconfirmed ? "partial" : result.empty ? "empty" : "done";
        entry.source = "detail";
        await rememberActors(result.people);
        saveDetailCache(entry.url, result);
        if (!refresh) {
          // A newly discovered same-name person can make earlier title matches
          // ambiguous; recalculate them before treating them as finished.
          for (const item of entries) if (item.status === "title") { item.status = "pending"; item.actors = []; item.source = ""; }
          hydrateLocal(false);
        }
        consecutiveFailures = 0;
      } catch (error) {
        if (error.name === "AbortError" || error instanceof StopReading) throw error;
        entry.status = "error";
        entry.error = error.message || "读取失败";
        consecutiveFailures++;
        if (consecutiveFailures >= 3) throw new StopReading(`连续 3 部影片读取失败（${entry.error}），已停止读取`);
      } finally {
        await persistTemp();
      }
    }
  };
  const startList = async (resume = false) => {
    if (state.controller) return;
    if (state.list && state.list.expiresAt <= Date.now()) {
      await cleanupExpiredTemps();
      if (resume) return;
    }
    if (!resume || !state.list || state.list.pagesComplete) state.list = preparePages();
    const list = state.list;
    state.controller = new AbortController();
    state.mode = "list";
    state.requestCount = 0;
    let failure = "";
    setBusy(true);
    try {
      await collectPages(state.controller.signal);
    } catch (error) {
      failure = error.name === "AbortError" ? "已暂停" : error.message || "清单读取失败";
    } finally {
      if (list.pagesComplete) {
        const current = [...original.children].map((card) => movieUrl(card, location.href)).filter(Boolean);
        list.stale = current.some((url) => !list.entries.has(url));
      }
      await persistTemp();
      state.controller = null;
      state.mode = "";
      setBusy(false);
      updateListUI();
      if (failure) setListStatus(`${listStatus.textContent} ${failure}。`, true);
      await cleanupExpiredTemps();
    }
  };
  const seedFromSaved = () => {
    const saved = readValue(SNAPSHOT_KEY, null);
    if (!saved || saved.version !== 2 || saved.scope !== "full" || !saved.pagesComplete || saved.stale) return;
    const previous = deserializeEntries(saved.entries);
    if (!previous || [...previous.values()].some((entry) => !["done", "title", "empty"].includes(entry.status))) return;
    for (const entry of state.entries.values()) {
      const old = previous.get(entry.url);
      if (entry.status !== "pending" || !old || !["done", "empty"].includes(old.status)) continue;
      entry.status = old.status;
      entry.actors = old.actors;
      entry.source = "saved";
    }
  };
  const startActors = async (resume = false) => {
    if (state.controller) return;
    if (state.list && state.list.expiresAt <= Date.now()) {
      await cleanupExpiredTemps();
      return;
    }
    const list = state.list;
    if (!list?.pagesComplete || list.stale) return;
    const refresh = resume ? Boolean(list.refreshActors) : ui.refresh.checked;
    if (!resume && refresh) {
      for (const entry of list.entries.values()) {
        entry.status = "pending";
        entry.actors = [];
        entry.source = "";
      }
    } else {
      for (const entry of list.entries.values()) {
        if (entry.status === "error" || entry.status === "title") {
          entry.status = "pending";
          entry.actors = [];
          entry.source = "";
        }
      }
    }
    list.actorStarted = true;
    list.refreshActors = refresh;
    state.entries = list.entries;
    state.scope = "full";
    state.pagesComplete = true;
    state.nextPage = null;
    state.pageNumber = list.pageNumber;
    state.seenPages = new Set(list.seenPages);
    state.capturedAt = list.capturedAt;
    state.stale = false;
    state.savedAt = 0;
    state.restoredAt = 0;
    state.restoredKind = "";
    state.error = "";
    state.saveError = "";
    state.initialSource = new Set([...original.children].map((card) => movieUrl(card, location.href)).filter(Boolean));
    state.controller = new AbortController();
    state.mode = "actors";
    state.requestCount = 0;
    if (!refresh) seedFromSaved();
    setBusy(true);
    try {
      setStatus("正在快速解析标题和本地缓存，不发起详情请求…");
      hydrateLocal(refresh);
      state.hasResults = state.entries.size > 0;
      if (state.hasResults) {
        renderGroups(true, true);
        setGrouped(true);
      }
      setStatus(`本地解析完成：${localProgress([...state.entries.values()])}${refresh ? "；已选择刷新演员缓存" : ""}。`);
      await persistTemp();
      await readActors(state.controller.signal, refresh);
    } catch (error) {
      hydrateLocal(refresh);
      state.error = error.name === "AbortError" ? "已暂停" : error.message || "演员读取失败";
    } finally {
      const current = [...original.children].map((card) => movieUrl(card, location.href)).filter(Boolean);
      state.stale = current.some((url) => !state.entries.has(url))
        || [...state.initialSource].some((url) => !current.includes(url));
      if (state.stale) list.stale = true;
      state.hasResults = state.entries.size > 0;
      if (state.hasResults) {
        renderGroups(true);
        setGrouped(true);
      } else {
        groups.replaceChildren();
        setGrouped(false);
      }
      await persistTemp();
      state.controller = null;
      state.mode = "";
      setBusy(false);
      persistSnapshot();
      updateListUI();
      setStatus(summaryText(), Boolean(state.error || state.saveError || [...state.entries.values()].some((entry) => entry.status === "error")));
      await cleanupExpiredTemps();
    }
  };

  ui.full.addEventListener("click", () => startList());
  ui.actors.addEventListener("click", () => startActors());
  ui.resume.addEventListener("click", () => state.list?.pagesComplete ? startActors(true) : startList(true));
  ui.stop.addEventListener("click", () => state.controller?.abort());
  ui.original.addEventListener("click", () => setGrouped(false));
  ui.grouped.addEventListener("click", () => setGrouped(true));
  ui.expand.addEventListener("click", () => {
    const cards = [];
    groups.querySelectorAll("details").forEach((item) => {
      item.open = true;
      cards.push(...(groupFill.get(item)?.() || []));
    });
    notifyCards(cards);
  });
  ui.collapse.addEventListener("click", () => groups.querySelectorAll("details").forEach((item) => { item.open = false; }));
  ui.order.addEventListener("change", () => {
    state.order = validOrders.has(ui.order.value) ? ui.order.value : "count-desc";
    writeValue(SORT_KEY, state.order);
    writeValue(LIST_ORDER_KEY, { order: state.order, updatedAt: Date.now() });
    if (state.hasResults) renderGroups();
    if (state.hasResults && !state.controller) {
      persistSnapshot();
      setStatus(summaryText(), Boolean(state.error || state.saveError));
    }
    if (state.list?.actorStarted && state.entries === state.list.entries) persistTemp().catch(() => {});
  });
  ui.remember.addEventListener("change", () => {
    writeValue(REMEMBER_KEY, ui.remember.checked);
    if (ui.remember.checked && !state.controller && (state.hasResults || (state.scope === "full" && state.pagesComplete && state.list?.actorStarted))) persistSnapshot();
    if (!ui.remember.checked) state.saveError = "";
    updateListUI();
    if (state.hasResults || state.list?.actorStarted) setStatus(summaryText(), Boolean(state.error || state.saveError));
  });
  const restoreSnapshot = (saved) => {
    if (!ui.remember.checked) return false;
    if (!saved || saved.version !== 2 || !Number.isFinite(saved.savedAt) || saved.savedAt <= 0
      || saved.scope !== "full" || saved.pagesComplete !== true || saved.stale
      || !Array.isArray(saved.seenPages) || !Number.isInteger(saved.pageNumber) || saved.pageNumber < 1 || saved.pageNumber > MAX_PAGES + 1) return false;
    if ((saved.nextPage && !listPageValid(saved.nextPage)) || saved.seenPages.some((value) => !listPageValid(value))) return false;
    const restored = deserializeEntries(saved.entries);
    if (!restored || [...restored.values()].some((entry) => !["done", "title", "empty"].includes(entry.status))) return false;
    const liveUrls = [...original.children].map((card) => movieUrl(card, location.href)).filter(Boolean);
    state.entries = restored;
    state.scope = "full";
    state.pagesComplete = true;
    state.nextPage = saved.nextPage || null;
    state.pageNumber = saved.pageNumber;
    state.useCurrentPage = false;
    state.seenPages = new Set(saved.seenPages);
    state.stale = liveUrls.some((url) => !restored.has(url));
    state.order = chooseOrder(saved.order, saved.savedAt);
    state.hasResults = true;
    state.savedAt = saved.savedAt;
    state.capturedAt = Number(saved.capturedAt) || saved.savedAt;
    state.restoredAt = state.capturedAt;
    state.restoredKind = "complete";
    const cooldown = Number(readValue(COOLDOWN_KEY, 0)) || 0;
    state.error = cooldown > Date.now() ? `网站冷却至 ${new Date(cooldown).toLocaleString()}` : "";
    ui.order.value = state.order;
    const notice = state.stale ? "当前页面发现未记录的影片，请重新读取。" : "清单可能已变化，可重新读取。";
    savedNotice.textContent = `已恢复 ${new Date(state.restoredAt).toLocaleString()} 的完整排序（${restored.size} 部）；${notice}`;
    renderGroups(true);
    setGrouped(true);
    setStatus(summaryText(), Boolean(state.error));
    return true;
  };
  const restoredComplete = restoreSnapshot(readValue(SNAPSHOT_KEY, null));
  restoreTemp();
  if (state.list?.pagesComplete && [...original.children].map((card) => movieUrl(card, location.href))
    .filter(Boolean).some((url) => !state.list.entries.has(url))) state.list.stale = true;
  const restoreTempPreview = () => {
    const list = state.list;
    if (!list?.pagesComplete || !list.actorStarted || list.stale) return false;
    if (restoredComplete) {
      if (list.savedAt <= state.savedAt) return false;
      const sameComplete = list.capturedAt === state.capturedAt && chooseOrder(list.order || state.order, list.savedAt) === state.order
        && list.entries.size === state.entries.size && [...list.entries.values()].every((entry) => {
          const old = state.entries.get(entry.url);
          return old && ["done", "title", "empty"].includes(entry.status) && old.status === entry.status
            && old.actors.length === entry.actors.length
            && entry.actors.every((actor, i) => actor.id === old.actors[i].id && actor.name === old.actors[i].name);
        });
      if (sameComplete) return false;
    }
    state.entries = list.entries;
    state.scope = "full";
    state.pagesComplete = true;
    state.nextPage = null;
    state.pageNumber = list.pageNumber;
    state.seenPages = new Set(list.seenPages);
    state.capturedAt = list.capturedAt;
    state.stale = false;
    state.hasResults = true;
    state.savedAt = 0;
    state.restoredAt = list.savedAt;
    state.restoredKind = "temp";
    state.order = chooseOrder(list.order || state.order, list.savedAt);
    ui.order.value = state.order;
    const cooldown = Number(readValue(COOLDOWN_KEY, 0)) || 0;
    state.error = cooldown > Date.now() ? `网站冷却至 ${new Date(cooldown).toLocaleString()}` : "";
    savedNotice.textContent = `已恢复 ${new Date(list.savedAt).toLocaleString()} 的临时分组（${list.entries.size} 部）；未完成的作品可继续获取演员。`;
    renderGroups(true);
    setGrouped(true);
    setStatus(summaryText(), Boolean(state.error));
    return true;
  };
  restoreTempPreview();
  updateListUI();
  cleanupExpiredTemps().catch(() => {});
  new MutationObserver((records) => {
    if (!state.hasResults && !state.list) return;
    const removed = new Set();
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const url = movieUrl(node, location.href);
        if (url) removed.add(url);
      }
    }
    if (state.controller) return;
    const currentUrls = new Set([...original.children].map((card) => movieUrl(card, location.href)).filter(Boolean));
    const changed = (entries) => [...currentUrls].some((url) => !entries.has(url))
      || [...removed].some((url) => entries.has(url) && !currentUrls.has(url));
    if (state.list?.pagesComplete && changed(state.list.entries)) {
      state.list.stale = true;
      updateListUI();
      persistTemp().catch(() => {});
    }
    if (state.hasResults && changed(state.entries)) {
      state.stale = true;
      setStatus(summaryText(), Boolean(state.error));
    }
  }).observe(original, { childList: true });
})();
