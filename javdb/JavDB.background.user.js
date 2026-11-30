// ==UserScript==
// @name            JavDB.Background
// @namespace       JavDB.background@blc
// @version         0.3.0
// @author          blc
// @description     JavDB Telegram 四彩渐变动态背景
// @match           https://javdb.com/*
// @icon            https://javdb.com/favicon.ico
// @run-at          document-start
// @grant           GM_addStyle
// ==/UserScript==

(function () {
  "use strict";

  // 与仓库根目录的「Telegram四彩渐变_横屏动态.svg」保持同步；内嵌后无需额外网络请求。
  const svg = String.raw`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg"
     width="1920" height="1080"
     viewBox="0 0 1920 1080"
     preserveAspectRatio="xMidYMid slice">
  <title>Telegram four-color gradient - landscape animated</title>
  <desc>Palette: #FEDE2B, #2F9FD6, #936DEC, #FE8AB7</desc>

  <defs>
    <radialGradient id="aYellow">
      <stop offset="0%" stop-color="#FEDE2B"/>
      <stop offset="62%" stop-color="#FEDE2B" stop-opacity="0.80"/>
      <stop offset="100%" stop-color="#FEDE2B" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="aBlue">
      <stop offset="0%" stop-color="#2F9FD6"/>
      <stop offset="60%" stop-color="#2F9FD6" stop-opacity="0.88"/>
      <stop offset="100%" stop-color="#2F9FD6" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="aPurple">
      <stop offset="0%" stop-color="#936DEC"/>
      <stop offset="60%" stop-color="#936DEC" stop-opacity="0.86"/>
      <stop offset="100%" stop-color="#936DEC" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="aPink">
      <stop offset="0%" stop-color="#FE8AB7"/>
      <stop offset="60%" stop-color="#FE8AB7" stop-opacity="0.86"/>
      <stop offset="100%" stop-color="#FE8AB7" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <rect width="1920" height="1080" fill="#FEDE2B"/>

  <g>
    <ellipse cx="240" cy="140" rx="1320" ry="720" fill="url(#aYellow)">
      <animate attributeName="cx" values="-180;700;-380;240" dur="32s" repeatCount="indefinite"/>
      <animate attributeName="cy" values="-120;460;120;140" dur="38s" repeatCount="indefinite"/>
    </ellipse>
  </g>

  <g>
    <ellipse cx="1700" cy="240" rx="1280" ry="700" fill="url(#aBlue)">
      <animate attributeName="cx" values="2100;1120;2260;1700" dur="36s" repeatCount="indefinite"/>
      <animate attributeName="cy" values="-120;620;-180;240" dur="42s" repeatCount="indefinite"/>
    </ellipse>
  </g>

  <g>
    <ellipse cx="1540" cy="900" rx="1260" ry="680" fill="url(#aPurple)">
      <animate attributeName="cx" values="1980;920;2180;1540" dur="40s" repeatCount="indefinite"/>
      <animate attributeName="cy" values="1260;520;1320;900" dur="34s" repeatCount="indefinite"/>
    </ellipse>
  </g>

  <g>
    <ellipse cx="200" cy="860" rx="1260" ry="720" fill="url(#aPink)">
      <animate attributeName="cx" values="-300;760;-180;200" dur="34s" repeatCount="indefinite"/>
      <animate attributeName="cy" values="1240;480;1340;860" dur="44s" repeatCount="indefinite"/>
    </ellipse>
  </g>
</svg>`;

  const backgroundUrl = `data:image/svg+xml;base64,${btoa(svg)}`;

  GM_addStyle(`
    html,
    body {
      min-height: 100%;
      background-color: #fede2b !important;
    }

    body {
      background-image: url("${backgroundUrl}") !important;
      /* 放大画布，令四个色团的位移在整页上呈现得更明显。 */
      background-size: max(145vw, 170vh) auto !important;
      background-position: center center !important;
      background-repeat: no-repeat !important;
      background-attachment: fixed !important;
    }

    @media (prefers-reduced-motion: reduce) {
      body {
        background-image: none !important;
      }
    }
  `);
})();