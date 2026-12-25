/**
 * @require JavPack.Req.lib.js
 *
 * @connect 115.com
 */
class Drive115 extends Req {
  static DEFAULT_GET_RESPONSE_TYPE = "json";

  static files(cid = "0", params = {}) {
    return this.request({
      url: "https://webapi.115.com/files",
      params: { cid, ...params },
    });
  }

  static filesSearch(search_value, params = {}) {
    const { skipMatchQueue = false, ...searchParams } = params;
    return this.request({
      url: "https://webapi.115.com/files/search",
      params: { search_value, ...searchParams },
      skipMatchQueue,
    });
  }

  static lixianTaskLists(page = 1) {
    return this.request({
      url: "https://115.com/web/lixian/",
      params: { ct: "lixian", ac: "task_lists", page },
    });
  }

  static labelList() {
    return this.request({
      url: "https://webapi.115.com/label/list",
      params: { keyword: "", limit: 11150 },
    });
  }

  /**
   * @connect 115vod.com
   */
  static filesVideo(pickcode) {
    return this.request({
      url: "https://115vod.com/webapi/files/video",
      params: { pickcode, local: 1 },
    });
  }

  static post(details) {
    return this.request({ method: "POST", ...details });
  }

  static filesAdd(cname, pid) {
    return this.post({
      url: "https://webapi.115.com/files/add",
      data: { cname, pid },
    });
  }

  static lixianAddTaskUrl(url, wp_path_id) {
    return this.post({
      url: "https://115.com/web/lixian/",
      params: { ct: "lixian", ac: "add_task_url" },
      data: { url, wp_path_id },
    });
  }

  /**
   * Bulk delete offline tasks and source files
   * @param {string[]} hash Array of info_hashes
   */
  static lixianTaskDel(hash) {
    return this.post({
      url: "https://115.com/web/lixian/",
      params: { ct: "lixian", ac: "task_del" },
      data: { hash },
    });
  }

  /**
   * Bulk delete files
   * @param {string[]} fid Array of file IDs
   * @param {string} pid Parent folder ID
   */
  static rbDelete(fid, pid = "") {
    return this.post({
      url: "https://webapi.115.com/rb/delete",
      data: { fid, pid, ignore_warn: 1 },
    });
  }

  /**
   * Batch move files
   * @param {string[]} fid Array of file IDs
   * @param {string} pid Destination folder ID
   */
  static filesMove(fid, pid) {
    return this.post({
      url: "https://webapi.115.com/files/move",
      data: { fid, pid, move_proid: "" },
    });
  }

  /**
   * Bulk label files
   * @param {string} file_ids fid1,fid2,fid3...
   * @param {string} file_label label_id1,label_id2,label_id3...
   */
  static filesBatchLabel(file_ids, file_label, action = "add") {
    return this.post({
      url: "https://webapi.115.com/files/batch_label",
      data: { file_ids, file_label, action },
    });
  }

  /**
   * Bulk rename files
   * @param {object} files_new_name { [fid]: rename }
   */
  static filesBatchRename(files_new_name) {
    return this.post({
      url: "https://webapi.115.com/files/batch_rename",
      data: { files_new_name },
    });
  }

  static sampleInitUpload({ filename, filesize, cid }) {
    return this.post({
      url: "https://uplb.115.com/3.0/sampleinitupload.php",
      data: { filename, filesize, target: `U_1_${cid}` },
    });
  }

  /**
   * @connect aliyuncs.com
   */
  static upload({
    host: url,
    filename: name,
    object: key,
    policy,
    accessid: OSSAccessKeyId,
    callback,
    signature,
    file,
  }) {
    return this.post({
      url,
      data: {
        name,
        key,
        policy,
        OSSAccessKeyId,
        success_action_status: "200",
        callback,
        signature,
        file,
      },
    });
  }

  static filesEdit(fid, fid_cover) {
    return this.post({
      url: "https://webapi.115.com/files/edit",
      data: { fid, fid_cover },
    });
  }
}

// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-vars
class Req115 extends Drive115 {
  // Offline work remains strictly serial, but a completed task no longer idles
  // the next explicit archive request for two extra seconds.
  static MUTATION_GAP = 800;
  static MUTATION_COORDINATOR_KEY = "__JavPack115MutationCoordinatorV1";
  static REQUEST_GAP = 1000;
  static REQUEST_COORDINATOR_KEY = "__JavPack115RequestCoordinatorV1";
  static GLOBAL_MATCH_SLOT_KEY = "JavPack115.matchSearchSlot.v1";
  static GLOBAL_MATCH_SIGNAL_KEY = "__JavPack115MatchSearchSignalV1";
  static GLOBAL_MATCH_OWNER_KEY = "__JavPack115MatchSearchOwnerV1";
  static GLOBAL_MATCH_LEASE_MS = 15000;

  static getMutationRoot() {
    try {
      if (typeof unsafeWindow !== "undefined" && unsafeWindow.top) return unsafeWindow.top;
      if (typeof window !== "undefined" && window.top) return window.top;
    } catch (_) {}
    return globalThis;
  }

  static canCoordinateMatchSearchAcrossTabs() {
    return typeof GM_getValue === "function" && typeof GM_setValue === "function";
  }

  static getGlobalMatchOwner() {
    const root = this.getMutationRoot();
    if (!root[this.GLOBAL_MATCH_OWNER_KEY]) root[this.GLOBAL_MATCH_OWNER_KEY] = crypto.randomUUID();
    return root[this.GLOBAL_MATCH_OWNER_KEY];
  }

  static getGlobalMatchSignal() {
    const root = this.getMutationRoot();
    if (root[this.GLOBAL_MATCH_SIGNAL_KEY]) return root[this.GLOBAL_MATCH_SIGNAL_KEY];

    const signal = { waiters: new Set(), channel: null };
    try {
      signal.channel = new BroadcastChannel("JavPack115.matchSearchSlot.v1");
      signal.channel.onmessage = () => {
        [...signal.waiters].forEach((wake) => wake());
      };
    } catch (_) {}
    root[this.GLOBAL_MATCH_SIGNAL_KEY] = signal;
    return signal;
  }

  static notifyGlobalMatchSignal() {
    const signal = this.getGlobalMatchSignal();
    [...signal.waiters].forEach((wake) => wake());
    try { signal.channel?.postMessage({ type: "slot" }); } catch (_) {}
  }

  static waitForGlobalMatchSignal(ms, abortSignal) {
    const signal = this.getGlobalMatchSignal();
    if (abortSignal?.aborted || this.getRequestCoordinator().paused) return Promise.resolve();
    return new Promise((resolve) => {
      let timer;
      let done = false;
      const wake = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.waiters.delete(wake);
        abortSignal?.removeEventListener?.("abort", wake);
        resolve();
      };
      signal.waiters.add(wake);
      abortSignal?.addEventListener?.("abort", wake, { once: true });
      timer = setTimeout(wake, Math.max(50, Math.min(ms, 1000)));
    });
  }

  static getGlobalMatchSlot() {
    try { return GM_getValue(this.GLOBAL_MATCH_SLOT_KEY, null); } catch (_) { return null; }
  }

  static setGlobalMatchSlot(value) {
    try {
      GM_setValue(this.GLOBAL_MATCH_SLOT_KEY, value);
      this.notifyGlobalMatchSignal();
      return true;
    } catch (_) {
      return false;
    }
  }

  static async acquireGlobalMatchSlot(abortSignal) {
    if (!this.canCoordinateMatchSearchAcrossTabs()) return () => {};

    const owner = this.getGlobalMatchOwner();
    const coordinator = this.getRequestCoordinator();
    for (;;) {
      if (coordinator.paused || abortSignal?.aborted) return () => {};
      const now = Date.now();
      const slot = this.getGlobalMatchSlot() || {};
      const ownerBusy = slot.owner && slot.owner !== owner && Number(slot.leaseUntil) > now;
      const nextAt = Math.max(Number(slot.lastFinishedAt || 0) + this.REQUEST_GAP, ownerBusy ? Number(slot.leaseUntil) : 0);
      if (nextAt > now) {
        await this.waitForGlobalMatchSignal(nextAt - now, abortSignal);
        continue;
      }

      const claim = { owner, leaseUntil: now + this.GLOBAL_MATCH_LEASE_MS, lastFinishedAt: Number(slot.lastFinishedAt || 0) };
      if (!this.setGlobalMatchSlot(claim)) return () => {};
      // GM storage does not offer compare-and-set.  Give a simultaneous tab a
      // short claim window, then verify that this tab still owns the lease.
      await new Promise((resolve) => setTimeout(resolve, 40));
      const release = () => {
        const current = this.getGlobalMatchSlot();
        if (current?.owner !== owner) return;
        this.setGlobalMatchSlot({ ...current, owner: "", leaseUntil: 0, lastFinishedAt: Date.now() });
      };
      if (coordinator.paused || abortSignal?.aborted) {
        release();
        return () => {};
      }
      if (this.getGlobalMatchSlot()?.owner !== owner) continue;

      return release;
    }
  }

  static is115Request(config) {
    const url = typeof config === "string" ? config : config?.url;
    if (!url) return false;
    try {
      return /(^|\.)115\.com$/i.test(new URL(url, location.origin).hostname);
    } catch (_) {
      return false;
    }
  }

  static isMatchSearchRequest(config) {
    if (!this.is115Request(config)) return false;
    const url = typeof config === "string" ? config : config?.url;
    const params = typeof config === "object" ? config?.params : null;
    try {
      return new URL(url, location.origin).pathname === "/files/search" && Number(params?.type) === 4;
    } catch (_) {
      return false;
    }
  }

  static getRequestCoordinator() {
    const root = this.getMutationRoot();
    let coordinator = root[this.REQUEST_COORDINATOR_KEY];
    if (coordinator) return coordinator;

    coordinator = { queue: [], current: null, running: false, paused: null, lastFinishedAt: 0, drain: null };
    coordinator.drain = async () => {
      if (coordinator.running || coordinator.paused || !coordinator.queue.length) return;
      coordinator.running = true;
      const entry = coordinator.queue.shift();
      if (!entry || entry.cancelled || entry.signal?.aborted) {
        coordinator.running = false;
        if (entry && !entry.settled) {
          entry.settled = true;
          entry.cleanup?.();
          entry.reject(new DOMException("Aborted", "AbortError"));
        }
        if (!coordinator.paused && coordinator.queue.length) coordinator.drain();
        return;
      }
      coordinator.current = entry;
      let executed = false;
      try {
        const wait = Math.max(0, coordinator.lastFinishedAt + this.REQUEST_GAP - Date.now());
        if (wait) {
          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              entry.wakeWait = null;
              resolve();
            };
            const timer = setTimeout(finish, wait);
            entry.wakeWait = finish;
          });
        }
        if (entry.cancelled || entry.signal?.aborted) {
          if (!entry.settled) {
            entry.settled = true;
            entry.cleanup?.();
            entry.reject(new DOMException("Aborted", "AbortError"));
          }
          return;
        }
        if (coordinator.paused) {
          if (!entry.settled) {
            entry.settled = true;
            entry.cleanup?.();
            entry.reject(new Error(coordinator.paused.reason));
          }
          return;
        }
        const releaseGlobalSlot = await this.acquireGlobalMatchSlot(entry.signal);
        try {
          if (entry.cancelled || entry.signal?.aborted) {
            if (!entry.settled) {
              entry.settled = true;
              entry.cleanup?.();
              entry.reject(new DOMException("Aborted", "AbortError"));
            }
            return;
          }
          if (coordinator.paused) {
            if (!entry.settled) {
              entry.settled = true;
              entry.cleanup?.();
              entry.reject(new Error(coordinator.paused.reason));
            }
            return;
          }
          entry.started = true;
          executed = true;
          const result = await entry.task();
          if (!entry.settled) {
            entry.settled = true;
            entry.cleanup?.();
            entry.resolve(result);
          }
        } finally {
          releaseGlobalSlot();
        }
      } catch (err) {
        if (!entry.settled) {
          entry.settled = true;
          entry.cleanup?.();
          entry.reject(err);
        }
      } finally {
        coordinator.running = false;
        if (coordinator.current === entry) coordinator.current = null;
        if (executed) coordinator.lastFinishedAt = Date.now();
        if (!coordinator.paused && coordinator.queue.length) coordinator.drain();
      }
    };
    root[this.REQUEST_COORDINATOR_KEY] = coordinator;
    return coordinator;
  }

  static queue115Request(task, signal) {
    const coordinator = this.getRequestCoordinator();
    if (coordinator.paused) return Promise.reject(new Error(coordinator.paused.reason));
    if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
    return new Promise((resolve, reject) => {
      const entry = {
        task,
        signal,
        resolve,
        reject,
        started: false,
        cancelled: false,
        settled: false,
        wakeWait: null,
        cleanup: null,
      };
      const onAbort = () => {
        if (entry.started || entry.settled) return;
        entry.cancelled = true;
        const idx = coordinator.queue.indexOf(entry);
        if (idx >= 0) coordinator.queue.splice(idx, 1);
        entry.wakeWait?.();
        entry.settled = true;
        entry.cleanup?.();
        reject(new DOMException("Aborted", "AbortError"));
      };
      if (signal && typeof signal.addEventListener === "function") {
        signal.addEventListener("abort", onAbort, { once: true });
        entry.cleanup = () => signal.removeEventListener("abort", onAbort);
      }
      coordinator.queue.push(entry);
      coordinator.drain();
    });
  }

  static pauseRequests(reason = "115 请求已暂停") {
    const coordinator = this.getRequestCoordinator();
    if (coordinator.paused) return;
    coordinator.paused = { reason, at: Date.now() };
    const error = new Error(reason);
    if (coordinator.current && !coordinator.current.started && !coordinator.current.settled) {
      coordinator.current.cancelled = true;
      coordinator.current.settled = true;
      coordinator.current.cleanup?.();
      coordinator.current.wakeWait?.();
      coordinator.current.reject(error);
    }
    coordinator.queue.splice(0).forEach((entry) => {
      if (entry.settled) return;
      entry.cancelled = true;
      entry.settled = true;
      entry.cleanup?.();
      entry.reject(error);
    });
    this.notifyGlobalMatchSignal();
    // A risk response from a read endpoint must also stop queued write work.
    // Recovery remains tied to the existing successful verification path.
    this.pauseMutations(reason);
  }

  static resumeRequests() {
    const coordinator = this.getRequestCoordinator();
    coordinator.paused = null;
    coordinator.drain();
  }

  static isRiskResponse(response) {
    const code = Number(response?.errcode ?? response?.code);
    const message = String(response?.error_msg || response?.message || "");
    return code === 911 || /安全验证|风控|操作频繁|请求频繁|captcha|risk.?control/i.test(message);
  }

  static request(config) {
    if (!this.is115Request(config)) return super.request(config);
    const { skipMatchQueue = false, ...requestConfig } = config;
    const execute = async () => {
      const response = await super.request(requestConfig);
      if (this.isRiskResponse(response)) this.pauseRequests(response.error_msg || response.message || "115 需要安全验证");
      return response;
    };
    // Page matching is the only automatic high-fan-out path.  Keep those
    // searches serialized at one second globally across JavDB tabs; archive/
    // offline internals stay outside this read-search coordinator.
    return this.isMatchSearchRequest(requestConfig) && !skipMatchQueue
      ? this.queue115Request(execute, requestConfig.signal)
      : execute();
  }

  static getMutationCoordinator() {
    const root = this.getMutationRoot();
    let coordinator = root[this.MUTATION_COORDINATOR_KEY];
    if (coordinator) return coordinator;

    coordinator = {
      queue: [],
      current: null,
      waiting: null,
      running: false,
      draining: false,
      paused: null,
      lastFinishedAt: 0,
      gap: this.MUTATION_GAP,
      drain: null,
    };

    const emit = (entry, state) => {
      const detail = {
        ...this.getMutationState(coordinator),
        state,
        label: entry?.label || "",
      };
      entry?.onState?.(detail);
      try { root.dispatchEvent(new CustomEvent("JavPack115MutationState", { detail })); } catch (_) {}
    };

    coordinator.drain = async () => {
      if (coordinator.running || coordinator.draining || coordinator.paused || !coordinator.queue.length) return;
      coordinator.draining = true;
      const entry = coordinator.queue.shift();
      let executed = false;
      try {
        const wait = Math.max(0, coordinator.lastFinishedAt + coordinator.gap - Date.now());
        if (wait) {
          coordinator.waiting = entry;
          await new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              entry.wakeWait = null;
              resolve();
            };
            const timer = setTimeout(finish, wait);
            entry.wakeWait = finish;
          });
          if (coordinator.waiting === entry) coordinator.waiting = null;
        }
        if (entry.cancelled) {
          emit(entry, coordinator.paused ? "paused" : "cancelled");
          return;
        }
        if (coordinator.paused) {
          entry.cancelled = true;
          emit(entry, "paused");
          if (!entry.settled) {
            entry.settled = true;
            entry.reject(new Error(coordinator.paused.reason));
          }
          return;
        }

        coordinator.running = true;
        executed = true;
        entry.startedAt = Date.now();
        coordinator.current = entry;
        emit(entry, "running");
        try {
          const result = await entry.task();
          if (!entry.settled) {
            entry.settled = true;
            entry.resolve(result);
          }
        } catch (err) {
          entry.onError?.(err);
          if (!entry.settled) {
            entry.settled = true;
            entry.reject(err);
          }
        }
      } finally {
        coordinator.running = false;
        coordinator.current = null;
        if (coordinator.waiting === entry) coordinator.waiting = null;
        coordinator.draining = false;
        if (executed) coordinator.lastFinishedAt = Date.now();
        if (!entry.cancelled) emit(entry, coordinator.paused ? "paused" : "finished");
        if (!coordinator.paused && coordinator.queue.length) setTimeout(coordinator.drain, coordinator.gap);
      }
    };

    root[this.MUTATION_COORDINATOR_KEY] = coordinator;
    root.JavPack115Mutation = {
      getState: () => this.getMutationState(coordinator),
      resume: () => this.resumeMutations(),
      cancelPending: () => this.cancelPendingMutations(),
    };
    return coordinator;
  }

  static queueMutation(label, task, { onState } = {}) {
    const coordinator = this.getMutationCoordinator();
    if (coordinator.paused) {
      const error = new Error(coordinator.paused.reason);
      onState?.({ ...this.getMutationState(coordinator), state: "paused", label });
      return Promise.reject(error);
    }
    return new Promise((resolve, reject) => {
      const entry = {
        label,
        task,
        resolve,
        reject,
        onState,
        onError: (err) => this.reportMutationError(err),
        queuedAt: Date.now(),
        cancelled: false,
        settled: false,
        wakeWait: null,
      };
      coordinator.queue.push(entry);
      onState?.({ ...this.getMutationState(coordinator), state: coordinator.paused ? "paused" : "queued", label });
      coordinator.drain();
    });
  }

  static pauseMutations(reason = "115 操作需要确认") {
    const coordinator = this.getMutationCoordinator();
    if (coordinator.paused) return;
    coordinator.paused = { reason, at: Date.now() };
    const error = new Error(reason);
    if (coordinator.waiting && !coordinator.waiting.settled) {
      coordinator.waiting.cancelled = true;
      coordinator.waiting.settled = true;
      coordinator.waiting.wakeWait?.();
      coordinator.waiting.reject(error);
    }
    coordinator.queue.splice(0).forEach((entry) => {
      if (entry.settled) return;
      entry.cancelled = true;
      entry.settled = true;
      entry.reject(error);
    });
    try {
      window.Grant?.notify?.({ status: "warn", icon: "warn", msg: `115 操作已暂停：${reason}` });
    } catch (_) {}
  }

  static resumeMutations() {
    const coordinator = this.getMutationCoordinator();
    coordinator.paused = null;
    this.resumeRequests();
    coordinator.drain();
  }

  static getMutationState(coordinator = this.getMutationCoordinator()) {
    const taskInfo = (entry) => (entry ? {
      label: entry.label || "",
      queuedAt: entry.queuedAt || 0,
      startedAt: entry.startedAt || 0,
    } : null);
    return {
      queued: coordinator.queue.length,
      pending: coordinator.queue.map(taskInfo),
      running: coordinator.running,
      draining: coordinator.draining,
      current: taskInfo(coordinator.current),
      paused: coordinator.paused ? { ...coordinator.paused } : null,
    };
  }

  static cancelPendingMutations(reason = "已取消排队操作") {
    const coordinator = this.getMutationCoordinator();
    const error = new Error(reason);
    if (coordinator.waiting && !coordinator.waiting.settled) {
      coordinator.waiting.cancelled = true;
      coordinator.waiting.settled = true;
      coordinator.waiting.wakeWait?.();
      coordinator.waiting.reject(error);
    }
    coordinator.queue.splice(0).forEach((entry) => {
      if (entry.settled) return;
      entry.cancelled = true;
      entry.settled = true;
      entry.reject(error);
    });
  }

  static isRiskError(err) {
    if (err?.risk === true) return true;
    const code = Number(err?.errcode ?? err?.code ?? err?.response?.errcode ?? err?.response?.code);
    const message = [err?.message, err?.error_msg, err?.response?.error_msg, err?.response?.message].filter(Boolean).join(" ");
    return code === 911 || /安全验证|风控|操作频繁|请求频繁|captcha|risk.?control/i.test(message);
  }

  static reportMutationError(err) {
    if (this.isRiskError(err)) this.pauseMutations(err?.message || "115 需要安全验证");
  }

  static MAX_LIST_PAGE_SIZE = 1150;
  static MAX_LIST_PAGES = 200;
  static FILES_ALL_PAGINATED = true;
  static DIR_CACHE_PREFIX = "115_DIR_V2:";
  static DIR_CACHE_MONTH_KEY = "115_CD";

  static async paginate115List(fetchPage, params = {}) {
    const hasExplicitPaging = params.limit != null || params.offset != null;
    const res = await fetchPage(params);
    if (!res) return { data: [] };
    if (res.state === false || res.state === 0 || !Array.isArray(res.data)) return res;
    if (hasExplicitPaging) return res;

    const total = Number(res.count || 0);
    if (!Number.isFinite(total) || total <= res.data.length || !res.data.length) return res;

    let seed = res;
    if (total <= this.MAX_LIST_PAGE_SIZE) {
      const full = await fetchPage({ ...params, limit: total });
      if (!full || full.state === false || full.state === 0 || !Array.isArray(full.data)) return full || { data: [] };
      if (!full.data.length || full.data.length >= total) return full;
      seed = full;
    }

    const seen = new Set();
    const itemKey = (item) => {
      if (!item || typeof item !== "object") return "";
      const fid = item.fid != null ? String(item.fid).trim() : "";
      if (fid && fid !== "0") return `f:${fid}`;
      const itemCid = item.cid != null ? String(item.cid).trim() : "";
      return itemCid ? `c:${itemCid}` : "";
    };
    const merged = [];
    const pushUnique = (items) => {
      let added = 0;
      for (const item of items) {
        const key = itemKey(item);
        if (key) {
          if (seen.has(key)) continue;
          seen.add(key);
        }
        merged.push(item);
        added++;
      }
      return added;
    };

    pushUnique(seed.data);
    let offset = seed.data.length;
    for (let page = 1; page < this.MAX_LIST_PAGES && offset < total; page++) {
      const next = await fetchPage({ ...params, limit: this.MAX_LIST_PAGE_SIZE, offset });
      if (!next || next.state === false || next.state === 0 || !Array.isArray(next.data)) return next || { data: [] };
      if (!next.data.length) break;
      const added = pushUnique(next.data);
      if (!added) break;
      offset += next.data.length;
    }
    return { ...seed, data: merged, page_size: merged.length };
  }

  static async filesAll(cid, params = {}) {
    const { pathOnly = false, ...query } = params || {};
    if (pathOnly) return this.files(cid, { ...query, limit: 1 });
    return this.paginate115List((pageParams) => this.files(cid, pageParams), query);
  }

  static filesAllVideos(cid, params = {}) {
    return this.filesAll(cid, { ...params, type: 4 });
  }

  static filesAllSRTs(cid, params = {}) {
    return this.filesAll(cid, { ...params, suffix: "srt" });
  }

  static async filesSearchAll(search_value, params = {}) {
    return this.paginate115List((pageParams) => this.filesSearch(search_value, pageParams), params || {});
  }

  static filesSearchAllVideos(search_value, params = {}) {
    return this.filesSearchAll(search_value, { ...params, type: 4 });
  }

  static filesSearchAllFolders(search_value, params = {}) {
    return this.filesSearchAll(search_value, { ...params, fc: 1 });
  }

  static clearDirCache() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(this.DIR_CACHE_PREFIX)) keys.push(key);
      }
      keys.forEach((key) => localStorage.removeItem(key));
    } catch (_) {}
  }

  static async handleDir(routes) {
    if (routes.length === 1 && /^\d{5,}$/.test(routes[0])) return routes[0];

    const month = new Date().getMonth().toString();
    try {
      if (localStorage.getItem(this.DIR_CACHE_MONTH_KEY) !== month) {
        this.clearDirCache();
        localStorage.setItem(this.DIR_CACHE_MONTH_KEY, month);
      }
    } catch (_) {}

    let cid;
    const routesStr = routes.join("/");
    const cacheKey = `${this.DIR_CACHE_PREFIX}${routesStr}`;
    let cachedCid = "";
    try {
      cachedCid = localStorage.getItem(cacheKey) || "";
    } catch (_) {}

    if (cachedCid) {
      const res = await this.files(cachedCid, { limit: 1 });
      if (res?.path?.length) {
        const path = res.path.slice(1).map((p) => p.name);
        if (path.join("/") === routesStr) cid = cachedCid;
      }
    }

    if (!cid) {
      cid = "0";

      for (const route of routes) {
        const { data = [] } = (await this.filesSearchAllFolders(route, { cid, skipMatchQueue: true })) || {};
        let folder = data.find((item) => {
          if (!item || item.n !== route) return false;
          const fid = item.fid != null ? String(item.fid).trim() : "";
          if (fid && fid !== "0") return false;
          const parentId = item.pid ?? item.parent_id;
          return parentId == null || String(parentId) === String(cid);
        });
        if (!folder) folder = await this.filesAdd(route, cid);
        if (folder && folder.state === false) {
          cid = "";
          break;
        }
        cid = folder?.cid ?? folder?.data?.cid;
        if (!cid) break;
      }
    }

    if (cid) {
      try { localStorage.setItem(cacheKey, String(cid)); } catch (_) {}
    }
    return cid;
  }

  static async handleVerify(info_hash, { regex, codes }, { max, filter }) {
    if (typeof info_hash !== "string" || !info_hash.trim()) return { file_id: "", videos: [], allVideos: [], pending: true };
    const sleep = () => {
      return new Promise((r) => {
        setTimeout(r, 1000);
      });
    };

    let file_id = "";
    let videos = [];
    let allVideos = [];
    let taskStatus;

    for (let index = 0; index < max; index++) {
      if (index) await sleep();
      const { tasks } = await this.lixianTaskLists();

      const task = tasks.find((task) => task.info_hash === info_hash);
      if (!task) break;
      taskStatus = task.status;
      if (taskStatus === -1) break;
      file_id = task.file_id;
      if (file_id) break;
    }

    if (!file_id) return { file_id, videos, allVideos };

    for (let index = 0; index < max; index++) {
      if (index) await sleep();
      const { data } = await this.filesAllVideos(file_id);

      allVideos = data;
      videos = data.filter((item) => regex.test(item.n));
      if (videos.length) break;
    }

    if (!videos.length) {
      const { tasks } = await this.lixianTaskLists();
      const task = tasks.find((task) => task.info_hash === info_hash);

      taskStatus = task?.status ?? taskStatus;
      if (task?.status === 2) {
        const { data } = await this.filesAllVideos(file_id);
        allVideos = data;
        codes = codes.map((code) => code.toUpperCase());

        videos = data.filter((item) => {
          const name = item.n.toUpperCase();
          return codes.some((code) => name.includes(code));
        });
      }
    }

    const matchedVideos = videos.filter(filter);
    return {
      videos: matchedVideos,
      allVideos,
      file_id,
      taskStatus,
      // A task that has not reached terminal completion can legitimately have
      // a folder but no visible media yet.  It must never be treated as a
      // failed archive and cleaned up during this short verification window.
      pending: !matchedVideos.length && taskStatus !== -1 && taskStatus !== 2,
    };
  }

  static async handleClean() {
    throw new Error("安全保护：禁止对没有本次独立任务范围的目录执行清理");
  }

  static async handleTags(files, tags) {
    const { data } = await this.labelList();
    if (!data?.list?.length) return;

    const { list } = data;
    const labels = [];

    tags.forEach((tag) => {
      const item = list.find((item) => item.name === tag);
      if (item) labels.push(item.id);
    });

    if (labels.length) return this.filesBatchLabel(files.map((it) => it.fid).toString(), labels.toString());
  }

  static buildRenameObject(files, cid, { rename, renameTxt, zh, crack, leaked, uncensored }) {
    rename = rename.replaceAll("$zh", zh ? renameTxt.zh : "");
    rename = rename.replaceAll("$crack", crack ? renameTxt.crack : "");
    rename = rename.replaceAll("$leaked", leaked ? renameTxt.leaked : "");
    rename = rename.replaceAll("$uncensored", uncensored ? renameTxt.uncensored : "");
    rename = rename.split("$sep").filter(Boolean).join(renameTxt.sep);
    rename = rename.trim();

    const renameObj = { [cid]: rename };

    if (files.length === 1) {
      const { fid, ico } = files[0];
      renameObj[fid] = `${rename}.${ico}`;
      return renameObj;
    }

    const icoMap = files.reduce((acc, { ico, ...item }) => {
      acc[ico] ??= [];
      acc[ico].push(item);
      return acc;
    }, {});

    const noTxt = renameTxt.no;
    for (const [ico, items] of Object.entries(icoMap)) {
      if (items.length === 1) {
        renameObj[items[0].fid] = `${rename}.${ico}`;
        continue;
      }

      items
        .toSorted((a, b) => a.n.localeCompare(b.n))
        .forEach(({ fid }, idx) => {
          const no = noTxt.replaceAll(`\${no}`, `${idx + 1}`.padStart(2, "0"));
          renameObj[fid] = `${rename}${no}.${ico}`;
        });
    }

    return renameObj;
  }

  static handleRename(files, cid, options) {
    return this.filesBatchRename(this.buildRenameObject(files, cid, options));
  }

  static getUploadedFileId(uploadRes) {
    const fileId = uploadRes?.data?.file_id
      ?? uploadRes?.data?.fileid
      ?? uploadRes?.file_id
      ?? uploadRes?.fileid;
    return fileId === undefined || fileId === null || fileId === "" ? "" : String(fileId);
  }

  static get115Error(response, fallback) {
    return response?.error_msg || response?.error || response?.message || fallback;
  }

  static async setFolderCover(cid, fileId) {
    if (!fileId) throw new Error("封面上传失败：115 未返回文件 ID");
    const editRes = await this.filesEdit(cid, fileId);
    if (!editRes || editRes.state === false) {
      throw new Error(this.get115Error(editRes, "115 未能设置目录封面"));
    }
    return editRes;
  }

  static async handleCover(url, cid, filename) {
    const file = await this.request({ url, timeout: 60000, responseType: "blob" });
    if (!file) throw new Error("封面下载失败");

    const res = await this.sampleInitUpload({ cid, filename, filesize: file.size });
    if (!res?.host) throw new Error(this.get115Error(res, "115 未返回封面上传地址"));
    return this.upload({ ...res, filename, file });
  }

  static async handleOffline(options, magnets, callbacks = {}) {
    return this.queueMutation("离线任务", () => this.handleOfflineNow(options, magnets, callbacks), callbacks);
  }


}


// BEGIN SAFE115_ARCHIVE_V1
const create115SafeArchive = (Base) => class Safe115Archive extends Base {
  static SAFE_ARCHIVE_VERSION = "2026-10-27.1";
  static ARCHIVE_CODE_VERSION = "2026-12-25.1";
  static ARCHIVE_CLEANUP_VERSION = "2026-11-30.4";
  static ARCHIVE_NUMERIC_PREFIX_ALIASES = Object.freeze({
    GANA: "200",
    SCUTE: "229",
    ORE: "230",
    OREC: "230",
    ORETD: "230",
    LUXU: "259",
    ARA: "261",
    DCV: "277",
    MIUM: "300",
    MAAN: "300",
    NTK: "300",
    KNB: "336",
    JAC: "390",
    HOI: "420",
    STH: "420",
    MFC: "435",
  });
  static ARCHIVE_VIDEO_EXTENSION = /\.(?:mp4|mkv|avi|wmv|mov|flv|ts|m2ts|mts|m4v|webm|rmvb|rm|mpg|mpeg|vob|ogv|3gp|3g2|asf|f4v|m2v)$/i;
  static ARCHIVE_SUBTITLE_EXTENSION = /\.(?:srt|ass|ssa|vtt|sub|idx|sup|smi|sami|scc|ttml|dfxp)$/i;
  static ARCHIVE_MEDIA_PROTECTED_EXTENSION = /\.(?:iso|img|cue|ifo|bup|mpls|bdmv|clpi|flac|wav|mka|dts|ac3|eac3|aac|m4a|mp3)$/i;
  static ARCHIVE_KNOWN_CLUTTER_EXTENSION = /\.(?:txt|md|rtf|pdf|docx?|odt|xlsx?|pptx?|csv|html?|xhtml|mht(?:ml)?|css|js|ico|url|webloc|website|lnk|torrent|nzb|apk|exe|msi|bat|cmd|vbs|ps1|sh|dmg|ipa|chm|log|ini|db|sfv|md5|sha1|m3u|pls|nfo|avif|bmp|gif|jpe?g|png|svg|tiff?|webp)$/i;
  static ARCHIVE_PROMO_NAME = /(?:^|[^a-z])(?:sample|trailer|preview|advert|promo|promotion|website)(?:$|[^a-z])|广告|廣告|推广|推廣|宣传|宣傳|预告|預告|试看|試看|最新[地位]址|下载地址|下载说明|下载必看|网址|免[责責]|社[区區]最新情[报報]|直播|福利[群包]?|收藏不迷路|read[ ._-]*me/i;
  static ARCHIVE_TECH_TOKEN = /^(?:(?:CD|DISC|PART|PT|EP|MP)[\s._-]*\d+|[HX][\s._-]*26[45]|(?:F|U|Q)?HD[\s._-]*(?:720|1080|1440|2160|4320)P?|HEVC[\s._-]*(?:8|10|12)(?:BIT)?|AAC[\s._-]*(?:20|51|71)|FPS[\s._-]*(?:24|25|30|50|60|90|120)|BIT[\s._-]*(?:8|10|12))$/;
  static ARCHIVE_AD_CODE_TOKEN = /^(?:VIP|APP|TG|QQ|WX|SIS|AV|SEX|LIVE|ENTRY|PROMO|AD|WWW)[\s._-]*\d{2,10}[A-Z]{0,3}$/;
  static TASK_VIDEO_MAX_BYTES = 150 * 1024 ** 2;
  static TASK_UNKNOWN_MAX_BYTES = 50 * 1024 ** 2;
  static archiveId(value) { return value == null ? "" : String(value); }
  static archiveFailure(message, response) {
    const error = new Error("安全保护：" + message + "，已停止后续操作；未确认的文件和目录保留");
    if (response && typeof response === "object") {
      error.response = response;
      if (response.errcode != null) error.errcode = response.errcode;
      if (response.code != null && error.code == null) error.code = response.code;
      if (this.isRiskResponse?.(response)) error.risk = true;
    }
    return error;
  }
  static archiveAck(response, operation) {
    if (response?.state !== true && response?.state !== 1) throw this.archiveFailure(operation + "未得到成功确认", response);
    return response;
  }
  static archiveName(file = {}) { return String(file.n ?? file.name ?? file.file_name ?? ""); }
  static archiveText(value) { return String(value || "").normalize("NFKC").replace(/[‐‑‒–—−]/g, "-").toUpperCase(); }
  static archiveReleaseText(value) {
    // Ignore only leading hostname watermarks and bounded VR resolution/index tags.
    return this.archiveText(value)
      .replace(/^(?:(?:HTTPS?:\/\/)?(?:[A-Z0-9](?:[A-Z0-9-]*[A-Z0-9])?\.)+(?:COM|NET|ORG|LA|CC|TV|ME|CN|IO|TO|XYZ|TOP|VIP)@)+/, "")
      .replace(/(?<![A-Z0-9])VR[\s._-]+[248]K[\s._-]+\d{3}(?![A-Z0-9])/g, " ");
  }
  static archiveCodePattern(code) {
    const text = this.archiveText(code);
    if (!/^[A-Z0-9\s._-]+$/.test(text) || !/\d/.test(text)) return "";
    const sep = "[\\s._-]*";
    // JavDB often omits known MGStage 3-digit studio prefixes while release filenames keep them.
    // Only these confirmed studio prefixes are optional; serial width and both boundaries stay exact.
    const alias = text.match(/^(?:(\d{3})[\s._-]*)?([A-Z]+)[\s._-]*(\d+)$/);
    if (alias && Object.hasOwn(this.ARCHIVE_NUMERIC_PREFIX_ALIASES, alias[2])) {
      const prefix = this.ARCHIVE_NUMERIC_PREFIX_ALIASES[alias[2]];
      if (!alias[1] || alias[1] === prefix) {
        return "(?<![A-Z0-9])(?:" + prefix + sep + ")?" + alias[2] + sep + alias[3] + "(?![A-Z0-9])";
      }
    }
    const parts = text.match(/[A-Z]+|\d+/g) || [];
    const pattern = /^FC2(?:[\s._-]*PPV)?[\s._-]*\d+$/.test(text)
      ? "FC2" + sep + "(?:PPV" + sep + ")?" + parts.at(-1)
      : parts.join(sep);
    return pattern ? "(?<![A-Z0-9])" + pattern + "(?![A-Z0-9])" : "";
  }
  static archiveMatchesCode(name, code) {
    const pattern = this.archiveCodePattern(code);
    return Boolean(pattern && new RegExp(pattern).test(this.archiveReleaseText(name)));
  }
  static archiveHasForeignCode(name, code, { ignoreAdTokens = false } = {}) {
    let text = this.archiveReleaseText(name).replace(/[0-9A-F]{8}-(?:[0-9A-F]{4}-){3}[0-9A-F]{12}/g, "");
    const pattern = this.archiveCodePattern(code);
    if (pattern) text = text.replace(new RegExp(pattern, "g"), " ");
    const tokens = text.match(/(?<![A-Z0-9])(?:FC2[\s._-]*(?:PPV[\s._-]*)?\d{5,10}|\d{0,3}[A-Z]{1,12}\d{0,3}[\s._-]+\d{2,10}[A-Z]{0,3}|[A-Z]{2,12}\d{2,10}[A-Z]{0,3}|\d{6}[-_]\d{2,4})(?![A-Z0-9])/g) || [];
    return tokens.some((token) => !this.ARCHIVE_TECH_TOKEN.test(token) && !(ignoreAdTokens && this.ARCHIVE_AD_CODE_TOKEN.test(token)));
  }
  static archivePart(name) {
    const text = this.archiveText(name);
    let match = text.match(/(?:^|[^A-Z0-9])(?:CD|DISC|PART|PT|EP)[\s._-]*(\d{1,3})(?=$|[^A-Z0-9])/);
    if (!match && (this.ARCHIVE_VIDEO_EXTENSION.test(text) || /\.(?:SRT|ASS|SSA|VTT|SUB|IDX)$/.test(text))) {
      match = text.match(/\.(\d{2})(?=(?:\.[^.]+){1,3}$)/);
    }
    return match ? Number(match[1]) : null;
  }
  static archiveSubtitle(file) { return /\.(srt|ass|ssa|vtt|sub|idx)$/i.test(this.archiveName(file)); }
  static archiveAttachmentScore(video, attachment, code) {
    const name = this.archiveName(attachment);
    const videoName = this.archiveName(video);
    if (!/\.(srt|ass|ssa|vtt|sub|idx|nfo)$/i.test(name)
      && !/\.(?:cover|poster|fanart|thumb)\.(?:jpe?g|png|webp)$/i.test(name)) return 0;
    if (![name, videoName].every((value) => this.archiveMatchesCode(value, code) && !this.archiveHasForeignCode(value, code))) return 0;
    if (this.archiveSubtitle(attachment) && this.archivePart(name) !== this.archivePart(videoName)) return 0;
    const stem = this.archiveText(videoName.replace(/\.[^.]+$/, ""));
    const attachmentStem = this.archiveText(name.replace(/\.[^.]+$/, ""));
    return attachmentStem === stem || [".", "-", "_", " "].some((sep) => attachmentStem.startsWith(stem + sep)) ? 2 : 1;
  }
  static archiveAttachments(sourceFiles, videos, code) {
    const selected = new Set(videos.map((file) => this.archiveId(file.fid)));
    const alternatives = sourceFiles.filter((file) => this.archiveVideo(file) && !selected.has(this.archiveId(file.fid)) && !this.archiveJunk(file, videos, code));
    return sourceFiles.filter((file) => {
      if (!file.fid || selected.has(this.archiveId(file.fid))) return false;
      const score = Math.max(0, ...videos.map((video) => this.archiveAttachmentScore(video, file, code)));
      if (!score || alternatives.some((video) => this.archiveAttachmentScore(video, file, code) >= score)) return false;
      // VobSub indexes are useful only with their matching .sub payload.
      return !/\.idx$/i.test(this.archiveName(file)) || sourceFiles.some((other) =>
        this.archiveId(other.cid) === this.archiveId(file.cid)
        && this.archiveText(this.archiveName(other)) === this.archiveText(this.archiveName(file).replace(/\.idx$/i, ".sub")));
    });
  }
  static archiveRenamedFiles(files, videos, rename) {
    const sorted = [...videos].sort((a, b) => this.archiveName(a).localeCompare(this.archiveName(b), undefined, { numeric: true }));
    const bases = new Map(sorted.map((file, index) => [this.archiveId(file.fid), rename
      + (this.archivePart(this.archiveName(file)) != null ? ".CD" + this.archivePart(this.archiveName(file))
        : sorted.length > 1 ? "." + String(index + 1).padStart(2, "0") : "")]));
    const used = new Set();
    return files.map((file) => {
      const name = this.archiveName(file);
      const ext = name.normalize("NFKC").trimEnd().split(".").at(-1).toLowerCase();
      let base = bases.get(this.archiveId(file.fid));
      if (!base) {
        const part = this.archivePart(name);
        base = rename + (part != null ? ".CD" + part : "");
        if (this.archiveSubtitle(file)) {
          const language = name.match(/(?:[.\s_-])((?:zh[-_](?:cn|tw|hans|hant)|chs|cht|chi|zho|eng|en|jpn|ja|简体|繁体|双语)(?:[._-](?:forced|sdh))?)(?=\.[^.]+$)/i);
          if (language) base += "." + language[1].toLowerCase().replaceAll("_", "-");
        } else if (/\.(?:cover|poster|fanart|thumb)\./i.test(name)) {
          base += "." + name.match(/\.(cover|poster|fanart|thumb)\./i)[1].toLowerCase();
        }
      }
      let renamed = base + "." + ext;
      for (let index = 2; used.has(renamed.toLowerCase()); index++) renamed = base + "." + index + "." + ext;
      used.add(renamed.toLowerCase());
      return { ...file, ico: ext, n: renamed };
    });
  }
  static archiveFileStamp(file) {
    return JSON.stringify([this.archiveId(file.fid), this.archiveId(file.cid), this.archiveName(file),
      String(file.s ?? file.size ?? ""), String(file.sha ?? file.sha1 ?? "")]);
  }
  static archiveSharedSource(cid, remember = false) {
    this.sharedArchiveSources ??= new Set();
    try {
      const stored = typeof GM_getValue === "function" ? GM_getValue("JavPack.archive.sharedSources.v1", []) : [];
      if (Array.isArray(stored)) stored.forEach((id) => this.sharedArchiveSources.add(String(id)));
      if (remember) {
        this.sharedArchiveSources.add(String(cid));
        if (typeof GM_setValue === "function") GM_setValue("JavPack.archive.sharedSources.v1", [...this.sharedArchiveSources]);
      }
    } catch (_) { /* Session protection remains effective if userscript storage is unavailable. */ }
    return this.sharedArchiveSources.has(String(cid));
  }
  static archiveTaskRules(options) {
    const parseExts = (list) => new Set((Array.isArray(list) ? list : []).filter((ext) => typeof ext === "string")
      .map((ext) => this.archiveText(ext).trim().replace(/^\./, "")).filter((ext) => /^[A-Z][A-Z0-9]*$/.test(ext)));
    const bytes = /^\d+$/.test(String(options?.videoMaxMiB)) ? Number(options.videoMaxMiB) * 1024 ** 2 : NaN;
    return {
      extraExtensions: parseExts(options?.extraExtensions),
      keepExtensions: parseExts(options?.keepExtensions),
      videoMaxBytes: Number.isSafeInteger(bytes) ? bytes : this.TASK_VIDEO_MAX_BYTES,
    };
  }
  static archiveIsPromo(name) {
    const normalized = this.archiveText(name).trim();
    const compact = normalized.replace(/\.[^.]+$/, "").replace(/[\s._-]+/g, "");
    return this.ARCHIVE_PROMO_NAME.test(normalized) || this.ARCHIVE_PROMO_NAME.test(compact);
  }
  static archiveJunk(file, videos, code, trustedTask = false, rules) {
    const name = this.archiveName(file);
    const isVideo = this.archiveVideo(file);
    if (trustedTask) {
      const normalized = this.archiveText(name).trim();
      const ext = normalized.match(/\.([A-Z0-9]+)$/)?.[1] || "";
      if (ext && rules?.keepExtensions?.has(ext)) return false;
      if (this.ARCHIVE_SUBTITLE_EXTENSION.test(normalized) || this.ARCHIVE_MEDIA_PROTECTED_EXTENSION.test(normalized)) return false;
      const isPromo = this.archiveIsPromo(name);
      const rawSize = file.s ?? file.size;
      const hasValidSize = /^\d+$/.test(String(rawSize));
      const size = Number(rawSize);
      if (isVideo) {
        const limit = rules?.videoMaxBytes ?? this.TASK_VIDEO_MAX_BYTES;
        const mainSizes = videos.map((video) => Number(video.s ?? video.size)).filter((value) => Number.isFinite(value) && value > 0);
        if (!hasValidSize || !(size > 0) || size > limit || !mainSizes.length || size >= Math.min(...mainSizes)) return false;
        if (isPromo) return true;
        if (this.archiveMatchesCode(name, code) || this.archivePart(name) != null) return false;
        return !this.archiveHasForeignCode(name, code, { ignoreAdTokens: true });
      }
      const splitVolume = /\.(?:[RZ]\d{2,3}|\d{3})(?:\.|$)/.test(normalized);
      if (/\.(?:ZIP|7Z|RAR|[RZ]\d{2,3}|\d{3})$/.test(normalized)) {
        if (splitVolume || this.archivePart(name) != null) return false;
        if (isPromo) return true;
        if (hasValidSize && size > this.TASK_UNKNOWN_MAX_BYTES) return false;
        if (/(?:^|[^A-Z])(?:SUB|SUBS|SUBTITLE|SUBTITLES|SRT|ASS|SSA)(?:$|[^A-Z])|字幕/.test(normalized)) return false;
        if (this.archiveMatchesCode(name, code) || this.archiveHasForeignCode(name, code, { ignoreAdTokens: true })) return false;
        return true;
      }
      if (this.ARCHIVE_KNOWN_CLUTTER_EXTENSION.test(normalized)
        || /^(?:THUMBS\.DB|DESKTOP\.INI|\.DS_STORE)$/i.test(normalized)
        || isPromo) return true;
      if (ext && rules?.extraExtensions?.has(ext) && !splitVolume && this.archivePart(name) == null
        && !this.archiveMatchesCode(name, code) && !this.archiveHasForeignCode(name, code, { ignoreAdTokens: true })) return true;
      // In a freshly created single-movie task directory, small unknown or
      // extensionless package leftovers (<= 50 MiB, e.g. README, 说明) are
      // clutter; large or unsized unknown payloads remain protected.
      if (!hasValidSize || size > this.TASK_UNKNOWN_MAX_BYTES) return false;
      if (splitVolume || this.archivePart(name) != null) return false;
      return !this.archiveMatchesCode(name, code) && !this.archiveHasForeignCode(name, code, { ignoreAdTokens: true });
    }
    if (this.archiveHasForeignCode(name, code) || this.archiveSubtitle(file) || /\.(nfo|jpe?g|png|webp)$/i.test(name)) return false;
    const advert = /广告|廣告|推广|推廣|宣传|宣傳|最新地址|下载地址|下载说明|下载必看|网址|免責|免责|read[ ._-]*me|advert|promotion|website/i;
    if (isVideo) {
      const size = Number(file.s ?? file.size);
      const mainSizes = videos.map((video) => Number(video.s ?? video.size)).filter((value) => Number.isFinite(value) && value > 0);
      // Match only confirmed promotional basenames, including spaced release variants.
      const stem = this.archiveText(name).replace(/\.[^.]+$/, "").replace(/[\s._-]+/g, "");
      const knownPromo = /^(?:社[区區]最新情[报報]|台妹[子在]?[线線]上[现現][场場]直播各式花式表演)$/.test(stem);
      return (knownPromo || /(?:^|[^a-z])(?:sample|trailer|advert)(?:$|[^a-z])|广告|廣告|预告|預告|试看|試看/i.test(name))
        && size > 0 && mainSizes.length > 0 && size <= Math.min(64 * 1024 ** 2, Math.min(...mainSizes) * 0.05);
    }
    if (this.archiveMatchesCode(name, code)) return false;
    if (/^(?:thumbs\.db|desktop\.ini|\.ds_store)$/i.test(name)) return true;
    if (/\.(url|webloc)$/i.test(name)) return true;
    if (/\.(html?|mhtml?|txt|md|pdf|docx?|rtf)$/i.test(name)) return advert.test(name) || /^(?:index|说明|說明|必看)\./i.test(name);
    return /\.(zip|rar|7z)$/i.test(name) && advert.test(name) && !/(?:part\d+|\.\d{3})\./i.test(name);
  }
  static archiveSourcePlan(scope, tree, videos, files, code, trusted = false, cleanupOptions) {
    const keepIds = new Set(files.map((file) => this.archiveId(file.fid)));
    const remaining = tree.files.filter((file) => !keepIds.has(this.archiveId(file.fid)));
    const rules = trusted ? this.archiveTaskRules(cleanupOptions) : null;
    const candidates = remaining.filter((file) => this.archiveJunk(file, videos, code, trusted, rules));
    const retainedCount = remaining.length - candidates.length;
    const rootName = this.archiveName(tree.root.path.at(-1));
    const plan = { scope, tree, videos, files, code, trusted, keepIds, type: "unknown", reason: "源目录无法确认为本片专属目录",
      candidates: [], attemptedFiles: new Set(), attemptedFolders: new Set(), removedFiles: new Set(), removedFolders: new Set() };
    const foreign = (entry, ignoreAdTokens = false) => this.archiveHasForeignCode(this.archiveName(entry), code, { ignoreAdTokens });
    const foreignFolders = new Set([...tree.folders].filter(([, folder]) => foreign(folder.path.at(-1), trusted)).map(([cid]) => cid));
    const candidateIds = new Set(candidates.map((file) => file.fid));
    // Check foreign folder names on the paths of non-promo videos and retained files in a fresh task.
    const mixedFiles = tree.files.some((file) => {
      if (trusted && candidateIds.has(file.fid) && (!this.archiveVideo(file) || this.archiveIsPromo(this.archiveName(file)))) return false;
      return foreign(file, trusted) || (foreignFolders.size > 0 && tree.folders.get(file.cid)?.ids.some((id) => foreignFolders.has(id)));
    });
    if (mixedFiles || (trusted ? foreignFolders.has(scope.cid) : foreignFolders.size > 0)) {
      this.archiveSharedSource(scope.cid, true);
      return { ...plan, type: "mixed", reason: "源目录包含其他作品，未清理" };
    }
    if (this.archiveSharedSource(scope.cid)) return { ...plan, type: "mixed", reason: "源目录已标记为混放目录，未清理" };
    if (scope.cid === "0" || scope.ids.length < 2 || /^(?:根目录|网盘|115|演员|番号)$/i.test(rootName)
      || /合集|合辑|混放|作品集|收藏|(?:^|\W)(?:collection|downloads?|actors?|movies)(?:$|\W)/i.test(rootName)) return plan;
    if (!trusted && !this.archiveMatchesCode(rootName, code)) return plan;
    if (!trusted && retainedCount) return { ...plan, reason: "存在其他版本或归属不明的文件，未清理" };
    if (!trusted && [...tree.folders].some(([cid, folder]) => cid !== scope.cid
      && !this.archiveMatchesCode(this.archiveName(folder.path.at(-1)), code)
      && !/^(?:samples?|trailers?|subs?|subtitles?|字幕|广告|廣告|推广|推廣|说明|說明)$/i.test(this.archiveName(folder.path.at(-1))))) return plan;
    return { ...plan, type: "single", reason: "已确认本片专属目录", candidates, retainedCount };
  }
  static async archiveReadSource(cid) {
    const root = await this.archiveDirectory(cid);
    const scope = { cid: this.archiveId(cid), ids: root.ids, protectedIds: new Set(root.ids.slice(0, -1)) };
    return { scope, tree: await this.archiveTree(scope) };
  }
  static archiveRetryDelay(attempt) {
    const base = Math.min(Math.max(0, Number(this.MUTATION_GAP) || 0), 500);
    return base ? base * (attempt + 1) : 0;
  }
  static archiveVerifyDirectoryFiles(directory, files, cid) {
    cid = this.archiveId(cid);
    for (const expected of files) {
      const actual = directory.data.find((file) => this.archiveId(file.fid) === this.archiveId(expected.fid));
      if (!(Number(expected.s ?? expected.size) > 0) || !actual
        || this.archiveFileStamp({ ...actual, cid }) !== this.archiveFileStamp({ ...expected, cid })) {
        throw this.archiveFailure("归档文件的位置、名称、大小或哈希尚未核实");
      }
    }
    return directory;
  }
  static async archiveVerifyFiles(files, cid, retry = false) {
    const attempts = retry ? 4 : 1;
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      if (attempt) {
        const delay = this.archiveRetryDelay(attempt - 1);
        if (delay) await this.archiveWait(delay);
      }
      try {
        return this.archiveVerifyDirectoryFiles(await this.archiveDirectory(cid), files, cid);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
  static archiveCheckCleanupTree(plan, tree, archivedFiles, targetCid) {
    const expected = new Map(plan.tree.files.filter((file) => !plan.keepIds.has(file.fid)).map((file) => [file.fid, file]));
    if (targetCid === plan.scope.cid) archivedFiles.forEach((file) => expected.set(file.fid, file));
    for (const file of tree.files) {
      const original = expected.get(file.fid);
      if (!original || this.archiveFileStamp(file) !== this.archiveFileStamp(original)
        || (plan.trusted && this.archiveVideo(file) !== this.archiveVideo(original))) throw this.archiveFailure("源目录内容已变化，未继续清理");
    }
    for (const [fid] of expected) {
      if (!tree.files.some((file) => file.fid === fid)) {
        if (!plan.attemptedFiles.has(fid)) throw this.archiveFailure("源目录文件已变化，未继续清理");
        plan.removedFiles.add(fid);
      }
    }
    const originalRootName = this.archiveName(plan.tree.root.path.at(-1));
    for (const [cid, folder] of tree.folders) {
      const original = plan.tree.folders.get(cid);
      if (!original || folder.ids.join("/") !== original.ids.join("/")) throw this.archiveFailure("源目录结构已变化，未继续清理");
      if (folder.path.some((part, index) => {
        const partId = this.archiveId(part.cid ?? part.file_id ?? part.id);
        const actualName = this.archiveName(part);
        if (plan.trusted && partId === plan.scope.cid && (actualName === originalRootName || (plan.rootName && actualName === plan.rootName))) {
          return false;
        }
        const expectedName = partId === plan.scope.cid && plan.rootName ? plan.rootName : this.archiveName(original.path[index]);
        return actualName !== expectedName;
      })) throw this.archiveFailure("源目录路径已变化，未继续清理");
    }
    for (const cid of plan.tree.folders.keys()) {
      if (!tree.folders.has(cid)) {
        if (!plan.attemptedFolders.has(cid)) throw this.archiveFailure("源目录结构已变化，未继续清理");
        plan.removedFolders.add(cid);
      }
    }
  }
  static archiveAudit(plan, entries) {
    const record = { at: Date.now(), sourceCid: plan.scope.cid, sourcePath: plan.tree.root.path.map((part) => this.archiveName(part)).join("/"),
      entries: entries.map((file) => ({ id: this.archiveId(file.fid || file.cid), name: this.archiveName(file), cid: this.archiveId(file.cid) })) };
    console.info("[115.archive.cleanup]", record);
    if (typeof GM_getValue === "function" && typeof GM_setValue === "function") {
      const previous = GM_getValue("JavPack.archive.cleanupLog.v1", []);
      GM_setValue("JavPack.archive.cleanupLog.v1", [...(Array.isArray(previous) ? previous : []).slice(-49), record]);
    }
  }
  static async archiveCleanSource(plan, { targetCid, archivedFiles, removeRoot = true } = {}) {
    targetCid = this.archiveId(targetCid);
    const result = (status, reason) => ({ status, reason, count: plan.removedFiles.size, sourceCid: plan.scope.cid });
    if (plan.type !== "single") return result("skipped", plan.reason);
    try {
      if (this.archiveSharedSource(plan.scope.cid)) return result("skipped", "源目录属于受保护范围，未清理");
      if (removeRoot) {
        const target = await this.archiveVerifyFiles(archivedFiles, targetCid);
        if (target.ids.includes(plan.scope.cid) || plan.scope.ids.includes(targetCid)) {
          return result("skipped", "源目录属于受保护范围，未清理");
        }
      }
      const scan = async () => {
        if (targetCid !== plan.scope.cid) await this.archiveVerifyFiles(archivedFiles, targetCid);
        const tree = await this.archiveTree(plan.scope);
        if (targetCid === plan.scope.cid) this.archiveVerifyDirectoryFiles(tree.root, archivedFiles, targetCid);
        this.archiveCheckCleanupTree(plan, tree, archivedFiles, targetCid);
        return tree;
      };
      const confirmAfterDelete = async (predicate, failureMessage) => {
        let lastError;
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt) {
            const delay = this.archiveRetryDelay(attempt - 1);
            if (delay) await this.archiveWait(delay);
          }
          try {
            const after = await scan();
            if (predicate(after)) return after;
            lastError = this.archiveFailure(failureMessage);
          } catch (error) {
            if (!/目录列表不完整/.test(error?.message || "")) throw error;
            lastError = error;
          }
        }
        throw lastError || this.archiveFailure(failureMessage);
      };
      let tree = await scan();
      const candidateIds = new Set(plan.candidates.map((file) => file.fid));
      // For a freshly created isolated offline task, delete any child folder
      // whose verified subtree contains zero kept files and zero retained files
      // in a single recycle-bin call instead of hammering 115 file by file.
      if (plan.trusted && !removeRoot) {
        const blockedFolders = new Set([plan.scope.cid]);
        for (const file of tree.files) {
          if (plan.keepIds.has(file.fid) || !candidateIds.has(file.fid)) {
            tree.folders.get(file.cid)?.ids.forEach((id) => blockedFolders.add(id));
          }
        }
        const disposable = [...tree.folders.entries()]
          .filter(([cid]) => cid !== plan.scope.cid && !blockedFolders.has(cid) && !plan.scope.protectedIds.has(cid) && !plan.removedFolders.has(cid));
        const disposableSet = new Set(disposable.map(([cid]) => cid));
        const topDisposable = disposable.filter(([, folder]) => !disposableSet.has(folder.ids.at(-2)));
        const folderGroups = new Map();
        for (const [cid, folder] of topDisposable) {
          const parentCid = folder.ids.at(-2);
          if (!parentCid || !tree.folders.has(parentCid)) continue;
          if (!folderGroups.has(parentCid)) folderGroups.set(parentCid, []);
          folderGroups.get(parentCid).push([cid, folder]);
        }
        for (const [parentCid, entries] of folderGroups) {
          const active = entries.filter(([cid]) => tree.folders.has(cid));
          if (!active.length) continue;
          const removeFolderIds = active.map(([cid]) => cid);
          const subtreeFolders = [...tree.folders.entries()]
            .filter(([, folder]) => removeFolderIds.some((id) => folder.ids.includes(id)));
          const subtreeFolderSet = new Set(subtreeFolders.map(([cid]) => cid));
          const subtreeFiles = tree.files.filter((file) => subtreeFolderSet.has(file.cid));
          if (subtreeFiles.some((file) => plan.keepIds.has(file.fid) || !candidateIds.has(file.fid))) {
            throw this.archiveFailure("源目录内容已变化，未继续清理");
          }
          this.archiveAudit(plan, [
            ...active.map(([cid, folder]) => ({ cid, n: this.archiveName(folder.path.at(-1)) })),
            ...subtreeFiles,
          ]);
          subtreeFolderSet.forEach((cid) => plan.attemptedFolders.add(cid));
          subtreeFiles.forEach((file) => plan.attemptedFiles.add(file.fid));
          this.archiveAck(await this.rbDelete(removeFolderIds, parentCid), "移除本次任务多余目录");
          tree = await confirmAfterDelete(
            (after) => removeFolderIds.every((cid) => !after.folders.has(cid))
              && subtreeFiles.every((file) => !after.files.some((actual) => actual.fid === file.fid)),
            "多余目录删除结果尚未确认",
          );
        }
      }
      const groups = new Map();
      for (const file of plan.candidates) {
        if (!plan.removedFiles.has(file.fid) && tree.files.some((actual) => actual.fid === file.fid)) {
          if (!groups.has(file.cid)) groups.set(file.cid, []);
          groups.get(file.cid).push(file);
        }
      }
      for (const [cid, files] of groups) {
        const activeFiles = files.filter((file) => tree.files.some((actual) => actual.fid === file.fid));
        if (!activeFiles.length) continue;
        this.archiveAudit(plan, activeFiles);
        activeFiles.forEach((file) => plan.attemptedFiles.add(file.fid));
        this.archiveAck(await this.rbDelete(activeFiles.map((file) => file.fid), cid), "清理已确认垃圾");
        tree = await confirmAfterDelete(
          (after) => activeFiles.every((file) => !after.files.some((actual) => actual.fid === file.fid)),
          "垃圾删除结果尚未确认",
        );
      }
      const folders = [...plan.tree.folders].sort((a, b) => b[1].ids.length - a[1].ids.length);
      for (const [cid, folder] of folders) {
        if ((!removeRoot && cid === plan.scope.cid) || plan.removedFolders.has(cid) || !tree.folders.has(cid)) continue;
        const current = tree.folders.get(cid);
        if (!current || current.data.length || Number(current.count) !== 0) continue;
        this.archiveAudit(plan, [{ cid, n: this.archiveName(folder.path.at(-1)) }]);
        plan.attemptedFolders.add(cid);
        this.archiveAck(await this.rbDelete([cid], folder.ids.at(-2)), "移除已确认空目录");
        if (cid === plan.scope.cid) {
          let confirmed = false;
          for (let attempt = 0; attempt < 4; attempt++) {
            if (attempt) {
              const delay = this.archiveRetryDelay(attempt - 1);
              if (delay) await this.archiveWait(delay);
            }
            const parent = await this.archiveDirectory(folder.ids.at(-2));
            if (!parent.data.some((entry) => this.archiveId(entry.cid || entry.fid) === cid)) {
              confirmed = true;
              break;
            }
          }
          if (!confirmed) throw this.archiveFailure("空目录删除结果尚未确认");
          plan.removedFolders.add(cid);
          return result("cleaned", "已清理垃圾并移除源目录");
        }
        tree = await confirmAfterDelete((after) => !after.folders.has(cid), "空子目录删除结果尚未确认");
      }
      if (plan.retainedCount) return result("partial", "已清理 " + plan.removedFiles.size + " 个附带文件，保留 " + plan.retainedCount + " 个文件");
      return result("cleaned", "已清理本片目录中的垃圾");
    } catch (error) {
      const failed = result("failed", error?.message || "源目录清理失败");
      console.warn?.("[115.archive.cleanup]", failed);
      return failed;
    }
  }
  static async archiveDirectory(cid, expectedPath) {
    cid = this.archiveId(cid);
    if (!cid) throw this.archiveFailure("目录 ID 缺失");
    const result = await this.filesAll(cid);
    if (!result || (result.state !== true && result.state !== 1) || !Array.isArray(result.data) || !Array.isArray(result.path)) {
      throw this.archiveFailure("目录内容或路径无法验证", result);
    }
    const ids = result.path.map((part) => this.archiveId(part.cid ?? part.file_id ?? part.id));
    if (!ids.length || ids.some((id) => !id) || new Set(ids).size !== ids.length || ids.at(-1) !== cid) {
      throw this.archiveFailure("目录路径与 ID 不一致", result);
    }
    if (expectedPath && (ids.length !== expectedPath.length || ids.some((id, index) => id !== expectedPath[index]))) {
      throw this.archiveFailure("目录不在本次隔离范围内", result);
    }
    if (result.count == null || !/^\d+$/.test(String(result.count)) || Number(result.count) !== result.data.length) {
      throw this.archiveFailure("目录列表不完整", result);
    }
    return { ...result, ids };
  }
  static async archiveParentDirectory(cid, expectedPath) {
    cid = this.archiveId(cid);
    if (!cid) throw this.archiveFailure("目录 ID 缺失");
    const isLegacyFilesAll = !this.FILES_ALL_PAGINATED && typeof this.files === "function" && String(this.filesAll).includes("count > page_size");
    const result = isLegacyFilesAll ? await this.files(cid, { limit: 1 }) : await this.filesAll(cid, { limit: 1, pathOnly: true });
    if (!result || (result.state !== true && result.state !== 1) || !Array.isArray(result.path)) {
      throw this.archiveFailure("目录内容或路径无法验证", result);
    }
    const ids = result.path.map((part) => this.archiveId(part.cid ?? part.file_id ?? part.id));
    if (!ids.length || ids.some((id) => !id) || new Set(ids).size !== ids.length || ids.at(-1) !== cid) {
      throw this.archiveFailure("目录路径与 ID 不一致", result);
    }
    if (expectedPath && (ids.length !== expectedPath.length || ids.some((id, index) => id !== expectedPath[index]))) {
      throw this.archiveFailure("目录不在本次隔离范围内", result);
    }
    return { ...result, ids };
  }
  static async createArchiveScope(parentCid, code) {
    parentCid = this.archiveId(parentCid);
    const parent = await this.archiveParentDirectory(parentCid);
    const name = String(code || "影片").replace(/[\\/:*?"<>|]/g, "_").slice(0, 80) + ".离线-" + crypto.randomUUID();
    const created = this.archiveAck(await this.filesAdd(name, parentCid), "创建独立任务目录");
    const cid = this.archiveId(created.cid ?? created.data?.cid);
    if (!cid || cid === "0" || parent.ids.includes(cid)) throw this.archiveFailure("新目录返回了归档目录或祖先 ID");
    const ids = [...parent.ids, cid];
    const fresh = await this.archiveDirectory(cid, ids);
    const leaf = fresh.path.at(-1);
    if ((leaf.name || leaf.file_name || leaf.n) !== name) throw this.archiveFailure("新任务目录名称未得到确认");
    if (fresh.data.length || (fresh.count != null && Number(fresh.count) !== 0)) {
      throw this.archiveFailure("新任务目录并非空目录");
    }
    return {
      cid, ids, name, parentCid, protectedIds: new Set(parent.ids),
      parentNames: parent.path.map((part) => part.name || part.file_name || part.n).filter(Boolean),
    };
  }
  static async archiveTree(scope) {
    const pending = [{ cid: scope.cid, ids: scope.ids }];
    const folders = new Map();
    const files = new Map();
    while (pending.length) {
      const current = pending.shift();
      if (folders.has(current.cid) || scope.protectedIds.has(current.cid)) throw this.archiveFailure("目录循环或越界");
      if (folders.size >= 100 || files.size > 5000) throw this.archiveFailure("任务目录超出检查上限");
      const result = await this.archiveDirectory(current.cid, current.ids);
      folders.set(current.cid, result);
      for (const item of result.data) {
        const fid = this.archiveId(item.fid);
        if (fid && fid !== "0") {
          if (scope.protectedIds.has(fid) || fid === scope.cid || files.has(fid)) throw this.archiveFailure("文件 ID 冲突");
          const owner = this.archiveId(item.cid ?? item.parent_id ?? item.pid ?? current.cid);
          if (owner !== current.cid) throw this.archiveFailure("文件不属于已验证目录");
          files.set(fid, { ...item, fid, cid: current.cid });
        } else {
          const cid = this.archiveId(item.cid ?? item.file_id);
          if (!cid || cid === scope.cid || scope.protectedIds.has(cid)) throw this.archiveFailure("子目录指向受保护目录");
          pending.push({ cid, ids: [...current.ids, cid] });
        }
      }
    }
    return { files: [...files.values()], folders, root: folders.get(scope.cid) };
  }
  static archiveVideo(file) {
    return Number(file.iv) === 1 || Number(file.type) === 4
      || this.ARCHIVE_VIDEO_EXTENSION.test("." + file.ico) || this.ARCHIVE_VIDEO_EXTENSION.test(this.archiveText(this.archiveName(file)).trim());
  }
  static archiveWait(interval = 3000) { return new Promise((resolve) => setTimeout(resolve, interval)); }
  static archiveCompletedFile(tree, url) {
    // A registered single-file ed2k result can confirm completion even while
    // task metadata lags. Require its exact name/size and SHA1 in our fresh scope.
    const link = String(url || "").match(/^ed2k:\/\/\|file\|([^|]+)\|(\d+)\|[a-f\d]{32}\|/i);
    if (!link || tree.files.length !== 1 || tree.folders.size !== 1) return "";
    let name = link[1];
    try { name = decodeURIComponent(name); } catch (_) {}
    const file = tree.files[0];
    const sha = String(file.sha || file.sha1 || "").toLowerCase();
    if (file.n !== name || Number(file.s) !== Number(link[2]) || Number(file.s) <= 0 || !/^[a-f\d]{40}$/.test(sha)) return "";
    return JSON.stringify([file.fid, file.cid, file.n, Number(file.s), sha]);
  }
  static async verifyArchiveTask(infoHash, scope, { code }, { max = 41, interval = 3000, filter = () => true } = {}, magnet = {}) {
    let hash = typeof infoHash === "string" ? infoHash.trim().toLowerCase() : "";
    const checks = Math.min(120, Math.max(1, Math.floor(Number(max) || 41)));
    const waitMs = Math.min(30000, Math.max(1000, Number(interval) || 3000));
    let completed = false;
    let previousFile = "";
    let outsideTask = false;
    let mediaVisible = false;
    for (let index = 0; index < checks; index++) {
      if (index) await this.archiveWait(waitMs);
      const response = await this.lixianTaskLists();
      if (response?.state === false || !Array.isArray(response?.tasks)) throw this.archiveFailure("任务列表无法验证", response);
      const tasks = response.tasks.filter((item) => item && typeof item === "object");
      const matchesHash = (item) => hash && typeof item.info_hash === "string" && item.info_hash.trim().toLowerCase() === hash;
      const identifiesScope = (item) => this.archiveId(item.wp_path_id) === scope.cid || this.archiveId(item.file_id) === scope.cid;
      const pages = Math.min(20, Math.max(1, Math.floor(Number(response.page_count) || 1)));
      for (let page = 2; page <= pages && !tasks.some((item) => matchesHash(item) || (!hash && identifiesScope(item))); page++) {
        const next = await this.lixianTaskLists(page);
        if (next?.state === false || !Array.isArray(next?.tasks)) throw this.archiveFailure("任务列表分页无法验证", next);
        tasks.push(...next.tasks.filter((item) => item && typeof item === "object"));
      }
      let task = tasks.find(matchesHash);
      if (task && scope.protectedIds.has(this.archiveId(task.file_id))) throw this.archiveFailure("任务返回了演员归档目录或祖先目录");
      if (task && Number(task.status) === -1) return { pending: false, message: "115 任务失败" };
      if (task && Number(task.status) !== 2 && !/^ed2k:/i.test(magnet.url || "")) { previousFile = ""; continue; }
      const tree = await this.archiveTree(scope);
      const ownedIds = new Set([...tree.folders.keys(), ...tree.files.map((file) => file.fid)]);
      if (!task) {
        // A missing hash is not a reason to stop waiting. Bind a task only by
        // the unique directory we just created or an output verified inside it.
        const scopedTasks = tasks.filter((item) => {
          if (hash && typeof item.info_hash === "string" && item.info_hash.trim()) return false;
          return this.archiveId(item.wp_path_id) === scope.cid || ownedIds.has(this.archiveId(item.file_id));
        });
        if (scopedTasks.length > 1) throw this.archiveFailure("本次目录关联了多个离线任务");
        task = scopedTasks[0];
        if (!hash && typeof task?.info_hash === "string") hash = task.info_hash.trim().toLowerCase();
      }
      const taskId = this.archiveId(task?.file_id);
      if (scope.protectedIds.has(taskId)) throw this.archiveFailure("任务返回了演员归档目录或祖先目录");
      if (task && Number(task.status) === -1) return { pending: false, message: "115 任务失败" };
      completed ||= Number(task?.status) === 2;
      // Task completion and directory indexing are separate updates in 115.
      // Retry an unseen output; it never becomes a directory we may operate on.
      outsideTask = Boolean(taskId && !ownedIds.has(taskId));
      if (outsideTask) { previousFile = ""; continue; }
      const taskFile = tree.files.find((file) => file.fid === taskId);
      const allVideos = (taskFile ? [taskFile] : tree.files).filter((file) => this.archiveVideo(file));
      const videos = allVideos.filter((file) => this.archiveMatchesCode(file.n, code) && !this.archiveHasForeignCode(file.n, code) && filter(file));
      mediaVisible ||= allVideos.length > 0;
      if (Number(task?.status) === 2 && videos.length) return { videos, allVideos, tree, pending: false };
      const readyFile = videos.length ? this.archiveCompletedFile(tree, magnet.url) : "";
      if (readyFile && readyFile === previousFile) return { videos, allVideos, tree, pending: false };
      previousFile = readyFile;
    }
    const windowText = "检测等待窗口（约 " + Math.ceil((checks - 1) * waitMs / 1000) + " 秒）已结束";
    return {
      pending: !outsideTask && (!completed || !mediaVisible),
      message: windowText + (outsideTask ? "，任务文件尚未同步到本次独立目录"
        : completed ? "，仍未识别到与完整番号匹配的视频" : "，115 仍在下载或任务结果尚未同步"),
    };
  }
  static archiveOwned(scope, tree, keepIds, knownIds) {
    for (const id of [...tree.folders.keys(), ...tree.files.map((file) => file.fid)]) {
      if (scope.protectedIds.has(id) || (knownIds && !knownIds.has(id))) throw this.archiveFailure("隔离目录内容或归属发生变化");
    }
    const files = keepIds.map((id) => tree.files.find((file) => file.fid === id));
    if (files.some((file) => !file)) throw this.archiveFailure("待整理文件已移出隔离目录");
    return files;
  }
  static async finishArchive(scope, verified, options, magnet, onMatch) {
    const { code, rename, renameTxt, tags = [], clean, cover, uncensored } = options;
    const videos = verified.videos;
    const attachments = this.archiveAttachments(verified.tree.files, videos, code);
    const srts = attachments.filter((file) => this.archiveSubtitle(file));
    const knownIds = new Set([...verified.tree.folders.keys(), ...verified.tree.files.map((file) => file.fid)]);
    const videoIds = videos.map((file) => file.fid);
    const keepIds = [...new Set([...videoIds, ...attachments.map((file) => file.fid)])];
    const plan = this.archiveSourcePlan(scope, verified.tree, videos, [...videos, ...attachments], code, true, options.cleanupOptions);
    let tree = await this.archiveTree(scope);
    this.archiveCheckCleanupTree(plan, tree, plan.files, scope.cid);
    let files = this.archiveOwned(scope, tree, keepIds, knownIds);
    const moveIds = files.filter((file) => file.cid !== scope.cid).map((file) => file.fid);
    if (moveIds.length) {
      this.archiveAck(await this.filesMove(moveIds, scope.cid), "移动本次任务文件");
      for (let attempt = 0; attempt < 4; attempt++) {
        if (attempt) {
          const delay = this.archiveRetryDelay(attempt - 1);
          if (delay) await this.archiveWait(delay);
        }
        tree = await this.archiveTree(scope);
        files = this.archiveOwned(scope, tree, keepIds, knownIds);
        if (!files.some((file) => file.cid !== scope.cid)) break;
      }
      if (files.some((file) => file.cid !== scope.cid)) throw this.archiveFailure("文件移动后位置未确认");
    }
    this.archiveVerifyDirectoryFiles(tree.root, files, scope.cid);
    let syncedVideos = files.filter((file) => videoIds.includes(file.fid));
    try { onMatch?.({ cid: scope.cid, files: syncedVideos, realPath: "", hasCover: false, subtitleFiles: [] }); }
    catch (error) { console.warn("[Req115.archive.onMatch]", error?.message); }
    if (tags.length) await this.handleTags(syncedVideos, tags);
    let names = {};
    if (rename) {
      names = this.buildRenameObject(files, scope.cid, {
        rename, renameTxt, zh: magnet.zh || srts.length, crack: magnet.crack, leaked: magnet.leaked,
        uncensored: uncensored || magnet.uncensored,
      });
      const renamed = this.archiveRenamedFiles(files, videos, names[scope.cid]);
      renamed.forEach((file) => { names[file.fid] = file.n; });
      if (Object.keys(names).some((id) => scope.protectedIds.has(id) || (id !== scope.cid && !keepIds.includes(id)))) {
        throw this.archiveFailure("重命名清单超出本次任务范围");
      }
      this.archiveAck(await this.filesBatchRename(names), "重命名本次任务");
      syncedVideos = syncedVideos.map((file) => ({ ...file, n: names[file.fid] || file.n }));
    }
    const archivedFiles = files.map((file) => ({ ...file, n: names[file.fid] || file.n }));
    plan.rootName = names[scope.cid];
    await this.archiveVerifyFiles(archivedFiles, scope.cid, true);
    const cleanup = clean ? await this.archiveCleanSource(plan, { targetCid: scope.cid, archivedFiles, removeRoot: false })
      : { status: "skipped", reason: "清理已关闭", count: 0 };
    let hasCover = false;
    let coverError = "";
    if (cover) {
      try {
        await this.archiveDirectory(scope.cid, scope.ids);
        const uploaded = await this.handleCover(cover, scope.cid, code + ".cover.jpg");
        await this.setFolderCover(scope.cid, this.getUploadedFileId(uploaded));
        hasCover = true;
      } catch (error) { coverError = error?.message || "封面上传失败"; }
    }
    const realPath = [...scope.parentNames, names[scope.cid] || scope.name].join("/");
    return {
      status: "success", msg: code + " 离线任务成功；" + cleanup.reason + (coverError ? "；封面未上传：" + coverError : ""), coverError, cleanup,
      match: {
        cid: scope.cid, files: syncedVideos, realPath, hasCover, coverError,
        subtitleFiles: archivedFiles.filter((file) => this.archiveSubtitle(file)),
      },
    };
  }
  static pendingArchives = new Map();
  static async handleOfflineNow(options, magnets, { onMatch, onState } = {}) {
    const parentCid = this.archiveId(await this.handleDir(options.dir));
    if (!parentCid) return { status: "error", msg: "获取归档目录失败" };
    for (let index = 0; index < magnets.length; index++) {
      const magnet = magnets[index];
      const jobKey = JSON.stringify([parentCid, options.code, magnet.url]);
      let job = this.pendingArchives.get(jobKey);
      if (!job) {
        const scope = await this.createArchiveScope(parentCid, options.code);
        const result = await this.lixianAddTaskUrl(magnet.url, scope.cid);
        if (!result?.state) {
          const message = result?.error_msg || "115 未确认离线任务提交";
          if (Number(result?.errcode) === 10008) continue;
          if (Number(result?.errcode) === 911 || this.isRiskError?.(result) || this.isRiskResponse?.(result)) {
            this.pauseMutations(message);
            return { status: "warn", msg: message, currIdx: index };
          }
          return { status: "error", msg: message, currIdx: index };
        }
        job = { scope, infoHash: result.info_hash };
        this.pendingArchives.set(jobKey, job);
      }
      const { scope, infoHash } = job;
      onState?.({ state: "waiting", label: "离线任务" });
      const verified = await this.verifyArchiveTask(infoHash, scope, options, options.verifyOptions, magnet);
      if (!verified.videos?.length) {
        if (!verified.pending) this.pendingArchives.delete(jobKey);
        return {
          status: verified.pending ? "pend" : "error", currIdx: index,
          msg: options.code + " 已提交；" + verified.message + (verified.pending ? "；可在当前页面继续检测" : "")
            + "；任务目录保留：" + [...scope.parentNames, scope.name].join("/"),
        };
      }
      this.pendingArchives.delete(jobKey);
      onState?.({ state: "archiving", label: "离线任务" });
      return this.finishArchive(scope, verified, options, magnet, onMatch);
    }
    return { status: "error", msg: "所选资源未能建立新的离线任务；未整理已有文件" };
  }
};
// END SAFE115_ARCHIVE_V1
Req115 = create115SafeArchive(Req115);
