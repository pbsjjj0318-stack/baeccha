/* 영양실 통합 관리 — 전체 사진 보기(/yeongyang/all)
 *
 * 하는 일: worker(/yeongyang/api/photo/all)가 구글 드라이브 「식단 사진」 공개 폴더에서 읽어 온
 * 사진 목록(최신순)을 2열 그리드로 보여 주고, 사진을 누르면 크게 보기(오버레이)로 연다.
 * 썸네일·큰 사진은 드라이브 공개 이미지 주소(lh3.googleusercontent.com/d/<id>=w400 / =w1600)를 쓴다.
 *
 * 사진 삭제(2026-12-27): 크게 보기 아래 「🗑 이 사진 삭제」 → 앱 안 확인 모달에서 「삭제」를 누르면
 * POST /yeongyang/api/photo/delete {id, name, date} 로 삭제 대기열에 넣는다(실제 휴지통 이동은 정기 작업이 함).
 * 성공하면 목록에서 바로 빼고 다음 사진으로 넘어가며 안내 띠를 잠깐 보여 준다.
 *
 * 반영 중(2026-12-27): worker 가 업로드 대기열의 사진을 pending:true 로 함께 돌려 주면
 * 썸네일은 it.thumbUrl(pending-thumb)을 쓰고 사진 우상단에 호박색 「반영 중」 배지를 단다.
 * 크게 보기에서는 제목 아래 「드라이브 반영 중 · 최대 10분」을 보여 주고, 삭제 버튼은 끈다(반영이 끝난 뒤 지울 수 있어요).
 */
(function () {
  "use strict";

  var API = "/yeongyang/api/photo/all";
  var DELETE_API = "/yeongyang/api/photo/delete";
  var IMG = "https://lh3.googleusercontent.com/d/";
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  function $(id) { return document.getElementById(id); }

  var items = [];
  var viewing = -1;
  var confirming = false;   // 삭제 확인 모달이 열려 있는지
  var deleting = false;     // 삭제 요청이 날아가 있는지
  var pendingItem = null;   // 확인 모달이 가리키는 사진
  var toastTimer = null;
  var toastHideTimer = null;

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

  function canDelete(it) {
    return !!it && it.pending !== true && /^[A-Za-z0-9_-]{1,128}$/.test(it.id || "") &&
      /^\d{6}$/.test(it.date || "") && typeof it.name === "string" && it.name === it.date + ".jpg";
  }

  function setInfo(text) { $("allInfo").textContent = text; }

  function updateInfo() {
    if (!items.length) { setInfo("전체 0장"); return; }
    setInfo("전체 " + items.length + "장 · 최신순");
  }

  /* ── 작은 안내 띠(토스트) ── */
  function showToast(text) {
    var t = $("toast");
    if (toastTimer) clearTimeout(toastTimer);
    if (toastHideTimer) clearTimeout(toastHideTimer);
    t.textContent = text;
    t.hidden = false;
    void t.offsetWidth;   // 표시 상태로 한 번 그린 뒤
    t.classList.add("show");
    toastTimer = setTimeout(function () {
      t.classList.remove("show");
      toastHideTimer = setTimeout(function () { t.hidden = true; }, 260);
    }, 4200);
  }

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
      updateInfo();
      $("allEmpty").hidden = false;
      return;
    }
    updateInfo();
    for (var i = 0; i < items.length; i++) {
      (function (idx) {
        var it = items[idx];
        var isPending = it.pending === true;   // 아직 드라이브에 안 들어간 대기 중 사진
        var label = dateLabel(it.date, it.name);
        var b = document.createElement("button");
        b.type = "button";
        b.className = isPending ? "photo-cell pending" : "photo-cell";
        b.setAttribute("aria-label", label + " 식단 사진 크게 보기" + (isPending ? " (드라이브 반영 중)" : ""));

        var img = document.createElement("img");
        img.className = "photo-thumb";
        img.alt = label + " 식단 사진";
        img.loading = idx < 6 ? "eager" : "lazy";
        img.decoding = "async";
        img.src = isPending ? (it.thumbUrl || "") : IMG + it.id + "=w400";
        img.addEventListener("error", function () { b.className = "photo-cell broken"; });

        if (isPending) {
          var badge = document.createElement("span");
          badge.className = "photo-badge";
          badge.textContent = "반영 중";
          b.appendChild(badge);
        }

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
    var isPending = it.pending === true;
    var label = dateLabel(it.date, it.name);
    $("viewerTitle").textContent = label;
    $("viewerCount").textContent = (i + 1) + " / " + items.length + "장";
    $("viewerPending").hidden = !isPending;
    var img = $("viewerImg");
    img.alt = label + " 식단 사진";
    img.src = isPending ? (it.thumbUrl || "") : IMG + it.id + "=w1600";
    $("viewerPrev").disabled = i <= 0;
    $("viewerNext").disabled = i >= items.length - 1;
    /* 대기 중 사진은 아직 드라이브 파일이 없어(fileId 없음) 지울 수 없다 */
    $("viewerDelete").disabled = isPending || !canDelete(it);
    $("viewerDelNote").hidden = !isPending;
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
    if (viewing < 0 || confirming) return;
    var n = viewing + d;
    if (n >= 0 && n < items.length) openViewer(n);
  }

  /* ── 삭제 확인 모달 ── */
  function openDeleteConfirm() {
    if (viewing < 0 || deleting) return;
    var it = items[viewing];
    if (!canDelete(it)) return;
    pendingItem = it;
    $("delTitle").textContent = dateLabel(it.date, it.name) + " 사진을 지울까요?";
    $("delDesc").textContent = "지우면 드라이브 휴지통으로 옮겨져요.";
    $("delFile").textContent = it.name || "";
    $("delErr").textContent = "";
    $("delErr").hidden = true;
    $("delOk").disabled = false;
    $("delCancel").disabled = false;
    $("delOk").textContent = "삭제";
    confirming = true;
    $("delModal").hidden = false;
    try { $("delCancel").focus({ preventScroll: true }); } catch (e) {}
  }

  function closeDeleteConfirm() {
    confirming = false;
    pendingItem = null;
    $("delModal").hidden = true;
  }

  function confirmDelete() {
    if (!pendingItem || deleting) return;
    var it = pendingItem;
    var idx = items.indexOf(it);
    if (idx < 0) { closeDeleteConfirm(); return; }
    deleting = true;
    $("delOk").disabled = true;
    $("delCancel").disabled = true;
    $("delOk").textContent = "지우는 중…";
    $("delErr").hidden = true;
    fetch(DELETE_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({ id: it.id, name: it.name, date: it.date })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok || !j || !j.ok) {
          var err = new Error((j && j.error) || "삭제하지 못했어요. 잠시 뒤에 다시 해 주세요.");
          err.fromServer = true;
          throw err;
        }
        return j;
      });
    }).then(function () {
      afterDeleted(it, idx);
    }).catch(function (err) {
      deleting = false;
      $("delOk").disabled = false;
      $("delCancel").disabled = false;
      $("delOk").textContent = "삭제";
      $("delErr").textContent = (err && err.fromServer && err.message) ||
        "삭제하지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.";
      $("delErr").hidden = false;
    });
  }

  /* 삭제 성공: 목록에서 바로 빼고 다음(없으면 이전) 사진으로 넘어간다 */
  function afterDeleted(it, idx) {
    deleting = false;
    closeDeleteConfirm();
    var grid = $("allGrid");
    if (grid.children[idx]) grid.removeChild(grid.children[idx]);
    items.splice(idx, 1);
    updateInfo();
    if (!items.length) {
      closeViewer();
      $("allEmpty").hidden = false;
    } else {
      openViewer(Math.min(idx, items.length - 1));
    }
    showToast("삭제했어요. 잠시 뒤 드라이브 휴지통으로 옮겨져요.");
  }

  $("viewerClose").addEventListener("click", function () { if (!confirming) closeViewer(); });
  $("viewerPrev").addEventListener("click", function () { step(-1); });
  $("viewerNext").addEventListener("click", function () { step(1); });
  $("viewerStage").addEventListener("click", function (e) {
    if (e.target === $("viewerStage") && !confirming) closeViewer();
  });
  $("viewerDelete").addEventListener("click", openDeleteConfirm);
  $("delCancel").addEventListener("click", function () { if (!deleting) closeDeleteConfirm(); });
  $("delOk").addEventListener("click", confirmDelete);
  $("delModal").addEventListener("click", function (e) {
    if (e.target === $("delModal") && !deleting) closeDeleteConfirm();
  });
  document.addEventListener("keydown", function (e) {
    if (confirming) {
      if (e.key === "Escape" && !deleting) closeDeleteConfirm();
      return;
    }
    if (viewing < 0) return;
    if (e.key === "Escape") closeViewer();
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
  });
  $("retryBtn").addEventListener("click", load);

  load();
})();
