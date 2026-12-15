// ==UserScript==
// @name            JavDB.Reviews
// @namespace       JavDB.Reviews.local
// @version         0.0.5
// @author          ziyuxingyuan
// @description     使用 JavDB 网页登录状态逐页读取短评，每 50 条分页显示，支持失败续读。
// @match           https://javdb.com/v/*
// @icon            https://javdb.com/favicon.ico
// @run-at          document-end
// @grant           none
// ==/UserScript==

(() => {
  "use strict";
  // 网站短评标签使用 lastest（站点原拼写）。两份独立安装的脚本保持一致。
  const readReviewPage = async (id, page, signal) => {
    const fail = (message) => { throw Object.assign(new Error(message), { fatal: true }); };
    if (!/^[a-zA-Z0-9]+$/.test(id)) fail("作品 ID 无效");
    const path = '/v/' + id + '/reviews/lastest';
    const url = new URL(path, location.origin);
    if (page > 1) url.searchParams.set("page", page);
    const response = await fetch(url.href, {
      credentials: "same-origin", mode: "same-origin", cache: "no-store",
      headers: { Accept: "text/html" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
    });
    if (!response.ok) fail("网页短评请求失败，HTTP " + response.status);
    const html = await response.text();
    if (/\/login(?:[/?#]|$)/.test(response.url) || /^\s*window\.openAuthModal/.test(html)) fail("请先登录 JavDB，再重新获取短评");
    const root = document.createElement("template");
    root.innerHTML = html;
    const doc = root.content;
    const items = [...doc.querySelectorAll("dl.review-items > dt.review-item")];
    if (!items.length) {
      if (doc.querySelector('[data-auth-open="signin"], form[action="/login"]')) fail("请先登录 JavDB，再重新获取短评");
      const message = doc.querySelector(".message-body")?.textContent.trim() || "";
      if (page !== 1 || (!doc.querySelector("dl.review-items:empty") && !/^(?:暫無|暂无|還沒有|还没有|尚無|尚无|沒有|没有)(?:任何)?(?:短評|短评|評論|评论|資料|数据)/.test(message))) {
        fail("网页未返回可识别的短评，请检查登录、验证或访问权限");
      }
    }
    const rows = items.map(item => {
      const title = item.querySelector(".review-title")?.cloneNode(true);
      const body = item.querySelector(".content");
      if (!body || !title) fail("网页短评结构已变化");
      title.querySelectorAll(".report, .likes, .score-stars, .time").forEach(el => el.remove());
      body.querySelectorAll("br").forEach(el => el.replaceWith("\n"));
      body.querySelectorAll("p").forEach(el => el.append("\n"));
      body.querySelectorAll('a[href]').forEach(a => {
        const href = a.getAttribute("href");
        if (/^(magnet:\?|ed2k:\/\/)/i.test(href)) a.textContent = href;
      });
      return {
        id: item.id.replace(/^review-item-/, "") || undefined,
        username: title.textContent.trim(), content: body.textContent.trim(),
        created_at: item.querySelector(".time")?.textContent.trim() || "",
        likes_count: Number(item.querySelector(".likes-count")?.textContent) || 0,
        score: item.querySelectorAll(".score-stars .icon-star:not(.gray)").length,
      };
    });
    const next = doc.querySelector('a[rel="next"][href], a.pagination-next[href]');
    if (next) {
      const target = new URL(next.getAttribute("href"), url);
      if (target.origin !== url.origin || target.pathname !== path || Number(target.searchParams.get("page")) !== page + 1 || !rows.length) fail("短评分页链接异常");
    }
    return { rows, hasNext: Boolean(next) };
  };

  const tabs = document.querySelector(".tabs.no-bottom");
  const panel = document.querySelector("#reviews");
  const mid = location.pathname.match(/^\/v\/([a-zA-Z0-9]+)/)?.[1];
  if (!tabs || !panel || !mid) return;

  const reviews = new Map();
  const pageSize = 50;
  let displayPage = 1;
  let page = 1;
  let loading = false;
  let done = false;

  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };

  function render(error = "") {
    const article = element("article", "message video-panel");
    const body = element("div", "message-body");
    article.append(body);
    const list = element("dl", "review-items");
    const start = (displayPage - 1) * pageSize;
    for (const row of [...reviews.values()].slice(start, start + pageSize)) {
      const item = element("dt", "review-item");
      const title = element("div", "review-title");
      const stars = element("span", "score-stars");
      for (let i = 0; i < 5; i++) stars.append(element("i", i < row.score ? "icon-star" : "icon-star gray"));
      title.append(element("span", "likes is-pulled-right", "贊 " + row.likes_count),
        row.username || "匿名用户", stars, element("span", "time", row.created_at));
      const content = element("div", "content");
      content.style.whiteSpace = "pre-line";
      content.append(element("p", "", row.content));
      item.append(title, content);
      list.append(item);
    }
    body.append(list);
    const controls = element("div", "pagination-controls buttons is-centered");
    const button = (label, click, disabled = false) => {
      const node = element("button", "button is-small pagination-button", label);
      node.type = "button";
      node.disabled = disabled;
      node.onclick = click;
      controls.append(node);
    };
    const total = Math.ceil(reviews.size / pageSize);
    const turn = delta => {
      displayPage += delta;
      render(error);
      panel.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    if (total > 1) {
      button("上一页", () => turn(-1), displayPage === 1);
      controls.append(`第 ${displayPage} / ${total} 页`);
      button("下一页", () => turn(1), displayPage === total);
    }
    controls.append(done ? (reviews.size ? `共 ${reviews.size} 条` : "暂无短评") : `已读取 ${reviews.size} 条`);
    if (error) {
      controls.append(error);
      button("重试", load);
    } else if (!done) controls.append(`，正在读取第 ${page} 页…`);
    body.append(controls);
    panel.replaceChildren(article);
  }

  async function load() {
    if (loading || done) return;
    loading = true;
    render();
    try {
      while (!done) {
        const { rows, hasNext } = await readReviewPage(mid, page);
        const before = reviews.size;
        for (const row of rows) reviews.set(row.id || JSON.stringify(row), row);
        if (rows.length && reviews.size === before) throw new Error("短评页重复，已停止读取");
        done = !hasNext;
        page++;
        render();
        if (!done) await new Promise(resolve => setTimeout(resolve, 1000));
      }
    } catch (error) {
      render("读取失败：" + error.message);
    } finally {
      loading = false;
    }
  }

  tabs.addEventListener("click", event => {
    const tab = event.target.closest("li");
    if (!["review", "reviewTab"].includes(tab?.dataset.movieTabTarget)) return;
    event.preventDefault();
    event.stopPropagation();
    tabs.querySelector(".is-active")?.classList.remove("is-active");
    tab.classList.add("is-active");
    for (const node of document.querySelectorAll("#magnets, #lists, #tabs-container > article")) node.style.display = "none";
    panel.style.display = "block";
    load();
  }, true);
})();
