/* 영양실 통합 관리 — 전체 사진 보기(/yeongyang/all)
 *
 * 하는 일: worker(/yeongyang/api/photo/all)가 구글 드라이브 「식단 사진」 공개 폴더에서 읽어 온
 * 사진 목록(최신순)을 2열 그리드로 보여 주고, 사진을 누르면 크게 보기(오버레이)로 연다.
 * 썸네일·큰 사진은 드라이브 공개 이미지 주소(lh3.googleusercontent.com/d/<id>=w400 / =w1600)를 쓴다.
 */
(function () {
  "use strict";

  var API = "/yeongyang/api/photo/all";
  var IMG = "https://lh3.googleusercontent.com/d/";
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  function $(id) { return document.getElementById(id); }

  var items = [];
  var viewing = -1;

  function dateLabel(code, fallback) {
    if (/^\d{6}$/.test(code || "")) {
      var y = 2000 + (+code.slice(0, 2));
      var m = +code.slice(2, 4);
      var d = +code.slice(4, 6);
      var wd = WEEK[new Date(y, m - 1, d).getDay()];
      return m + "월 " + d + "일 (" + wd + ")";
    }
    return fallback || code || "";
  }

  function setInfo(text) { $("allInfo").textContent = text; }

  /* ── 목록 불러오기 ── */
  function load() {
    $("retryBtn").hidden = true;
    $("allEmpty").hidden = true;
    $("allGrid").innerHTML = "";
    setInfo("사진을 불러오는 중이에요…");
    fetch(API, { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error((j && j.error) || "load");
        render(j.items || []);
      })
      .catch(function () {
        setInfo("사진 목록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.");
        $("retryBtn").hidden = false;
      });
  }

  /* ── 그리드 그리기 ── */
  function render(list) {
    items = list;
    var grid = $("allGrid");
    grid.innerHTML = "";
    if (!items.length) {
      setInfo("전체 0장");
      $("allEmpty").hidden = false;
      return;
    }
    setInfo("전체 " + items.length + "장 · 최신순");
    for (var i = 0; i < items.length; i++) {
      (function (idx) {
        var it = items[idx];
        var label = dateLabel(it.date, it.name);
        var b = document.createElement("button");
        b.type = "button";
        b.className = "photo-cell";
        b.setAttribute("aria-label", label + " 식단 사진 크게 보기");

        var img = document.createElement("img");
        img.className = "photo-thumb";
        img.alt = label + " 식단 사진";
        img.loading = idx < 6 ? "eager" : "lazy";
        img.decoding = "async";
        img.src = IMG + it.id + "=w400";
        img.addEventListener("error", function () { b.className = "photo-cell broken"; });

        var cap = document.createElement("span");
        cap.className = "photo-date";
        cap.textContent = label;

        b.appendChild(img);
        b.appendChild(cap);
        b.addEventListener("click", function () { openViewer(idx); });
        grid.appendChild(b);
      })(i);
    }
  }

  /* ── 크게 보기(오버레이) ── */
  function openViewer(i) {
    if (i < 0 || i >= items.length) return;
    viewing = i;
    var it = items[i];
    var label = dateLabel(it.date, it.name);
    $("viewerTitle").textContent = label;
    $("viewerCount").textContent = (i + 1) + " / " + items.length + "장";
    var img = $("viewerImg");
    img.alt = label + " 식단 사진";
    img.src = IMG + it.id + "=w1600";
    $("viewerPrev").disabled = i <= 0;
    $("viewerNext").disabled = i >= items.length - 1;
    $("viewer").hidden = false;
    document.body.classList.add("viewer-open");
  }

  function closeViewer() {
    viewing = -1;
    $("viewer").hidden = true;
    $("viewerImg").removeAttribute("src");
    document.body.classList.remove("viewer-open");
  }

  function step(d) {
    if (viewing < 0) return;
    var n = viewing + d;
    if (n >= 0 && n < items.length) openViewer(n);
  }

  $("viewerClose").addEventListener("click", closeViewer);
  $("viewerPrev").addEventListener("click", function () { step(-1); });
  $("viewerNext").addEventListener("click", function () { step(1); });
  $("viewerStage").addEventListener("click", function (e) {
    if (e.target === $("viewerStage")) closeViewer();
  });
  document.addEventListener("keydown", function (e) {
    if (viewing < 0) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
  });
  $("retryBtn").addEventListener("click", load);

  load();
})();
