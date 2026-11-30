// eslint-disable-next-line no-unused-vars, unused-imports/no-unused-vars
class Grant {
  /**
   * @grant GM_openInTab
   */
  static openTab = (url, active = true) => GM_openInTab(url, { active, setParent: true });

  static ICON_ALIASES = {
    warning: "warn",
    info: "pend",
  };

  static resolveIcon(icon, fallback) {
    const candidates = [icon, fallback]
      .filter((name) => typeof name === "string" && name.trim())
      .map((name) => this.ICON_ALIASES[name.trim()] || name.trim());
    for (const key of new Set(candidates)) {
      try {
        const url = GM_getResourceURL(key);
        if (url) return url;
      } catch (_) {}
    }
    return GM_info?.script?.icon;
  }

  /**
   * @grant GM_getResourceURL
   * @grant GM_notification
   * @grant GM_info
   */
  static notify = (input) => {
    if (!input || (typeof input !== "string" && typeof input !== "object")) return;
    const source = typeof input === "string" ? { text: input } : input;
    const text = source.text ?? source.msg;
    if (!text) return;

    const payload = {
      tag: GM_info?.script?.namespace,
      title: GM_info?.script?.name,
      text: String(text),
      image: source.image || Grant.resolveIcon(source.icon, source.status),
      silent: true,
      timeout: 3000,
      highlight: false,
    };
    ["tag", "title", "silent", "timeout", "highlight", "onclick", "ondone", "url"].forEach((key) => {
      if (source[key] !== undefined) payload[key] = source[key];
    });

    GM_notification(payload);
  };
}
