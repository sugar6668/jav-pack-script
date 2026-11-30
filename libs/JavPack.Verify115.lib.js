/**
 * @match https://captchaapi.115.com/*
 *
 * @grant unsafeWindow
 * @grant GM_openInTab
 * @grant window.close
 * @grant GM_getValue
 * @grant GM_setValue
 * @grant GM_info
 */

// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-vars
class Verify115 {
  static TAG = GM_info.script.name;

  static HOST = "captchaapi.115.com";

  static STATUS_KEY = "VERIFY";

  static META_KEY = "VERIFY_META";

  static PENDING_TTL = 3 * 60 * 1000;

  static STATUS_VAL = {
    PENDING: "PENDING",
    VERIFIED: "VERIFIED",
    FAILED: "FAILED",
  };

  static makeUrl(sid = "") {
    const params = new URLSearchParams({
      ac: "security_code",
      type: "web",
      cb: `Close911_${Date.now()}`,
      tag: this.TAG,
    });
    if (sid) params.set("sid", sid);
    return `https://${this.HOST}/?${params.toString()}`;
  }

  static get url() {
    return this.makeUrl();
  }

  static isPending() {
    if (GM_getValue(this.STATUS_KEY) !== this.STATUS_VAL.PENDING) return false;
    const meta = GM_getValue(this.META_KEY, null);
    if (!meta || !Number.isFinite(Number(meta.at))) return false;
    return Date.now() - Number(meta.at) < this.PENDING_TTL;
  }

  static start() {
    const sid = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    let tab;
    try {
      tab = GM_openInTab(this.makeUrl(sid), { active: true, setParent: true });
    } catch (err) {
      GM_setValue(this.META_KEY, { id: sid, at: Date.now(), done: true });
      GM_setValue(this.STATUS_KEY, this.STATUS_VAL.FAILED);
      throw err;
    }
    if (!tab) {
      GM_setValue(this.META_KEY, { id: sid, at: Date.now(), done: true });
      GM_setValue(this.STATUS_KEY, this.STATUS_VAL.FAILED);
      return null;
    }
    GM_setValue(this.META_KEY, { id: sid, at: Date.now() });
    GM_setValue(this.STATUS_KEY, this.STATUS_VAL.PENDING);
    tab.onclose = () => setTimeout(() => this.finally(sid), 200);
    return tab;
  }

  static verify() {
    const params = new URLSearchParams(location.search);
    const cb = params.get("cb");
    const tag = params.get("tag");
    const sid = params.get("sid") || "";
    if (!cb || tag !== this.TAG) return;

    let completed = false;
    const key = "setting_win";
    unsafeWindow[key] ??= {};
    unsafeWindow[key][cb] = () => {
      completed = true;
      GM_setValue(this.META_KEY, { id: sid, at: Date.now(), done: true });
      GM_setValue(this.STATUS_KEY, this.STATUS_VAL.VERIFIED);
      setTimeout(() => window.close(), 150);
    };
    window.addEventListener("pagehide", () => {
      if (!completed) this.finally(sid);
    }, { once: true });
  }

  static finally(sid = "") {
    if (GM_getValue(this.STATUS_KEY) !== this.STATUS_VAL.PENDING) return;
    if (sid) {
      const meta = GM_getValue(this.META_KEY, null);
      if (meta?.id && meta.id !== sid) return;
    }
    GM_setValue(this.META_KEY, { id: sid, at: Date.now(), done: true });
    GM_setValue(this.STATUS_KEY, this.STATUS_VAL.FAILED);
  }
}
