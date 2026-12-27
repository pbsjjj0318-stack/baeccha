/* 영양실 통합 관리 — 첫 화면(식단 사진 올리기)
 *
 * 하는 일: 사진 고르기 → 최대 1600px·JPG 품질 0.8 로 줄여 미리보기 → 「↻ 돌리기」로 시계 방향 90°씩 돌리기
 * → 「올리기」를 누르면 같은 출처의 /yeongyang/api/photo/upload 로 보낸다. 실제 구글 드라이브 반영은
 * scheduled action(🍱-영양실-식단-사진-업로드)이 10분 안에 맡는다.
 */
(function () {
  "use strict";

  var API = "/yeongyang/api/photo";
  var MAX_BYTES = 1400000;                       // 서버 한도(1.5MB)보다 조금 작게
  var TRIES = [[1600, 0.8], [1600, 0.7], [1600, 0.6], [1280, 0.7], [1280, 0.6]];
  var WEEK = ["일", "월", "화", "수", "목", "금", "토"];

  function $(id) { return document.getElementById(id); }

  var state = { img: null, blob: null, dataUrl: "", date: "", busy: false, rotate: 0, rendering: false, width: 0, height: 0, uploadToken: 0, phase: "", lastPct: 0 };

  /* ── 날짜 (한국 시간 기준) ── */
  function kstToday() {
    var parts = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"
    }).formatToParts(new Date());
    var o = {};
    for (var i = 0; i < parts.length; i++) o[parts[i].type] = parts[i].value;
    return o.year + "-" + o.month + "-" + o.day;
  }
  function ymdToYymmdd(ymd) {
    return ymd.slice(2, 4) + ymd.slice(5, 7) + ymd.slice(8, 10);
  }
  function yymmddLabel(code) {
    if (!/^\d{6}$/.test(code)) return code;
    return (+code.slice(2, 4)) + "월 " + (+code.slice(4, 6)) + "일";
  }
  function dateParts(ymd) {
    var p = ymd.split("-");
    return { y: +p[0] || 0, m: +p[1] || 0, d: +p[2] || 0 };
  }
  function shortDate(ymd) {
    var q = dateParts(ymd);
    if (!q.y || !q.m || !q.d) return ymd;
    var wd = WEEK[new Date(q.y, q.m - 1, q.d).getDay()];
    return q.m + "월 " + q.d + "일 (" + wd + ")";
  }
  function refreshDate() {
    var input = $("dateInput");
    if (!input.value) input.value = kstToday();
    var ymd = input.value;
    state.date = ymdToYymmdd(ymd);
    $("todayText").textContent = shortDate(ymd);
    $("todaySub").textContent = dateParts(ymd).y + "년 · " +
      (ymd === kstToday() ? "오늘 사진이에요" : "고른 날짜 사진이에요");
    if (!$("previewArea").hidden) updatePreviewNote();
  }
  function updatePreviewNote() {
    var kb = state.blob ? Math.max(1, Math.round(state.blob.size / 1024)) : 0;
    var dim = state.width && state.height ? " · " + state.width + "×" + state.height : "";
    $("previewNote").textContent =
      shortDate($("dateInput").value) + " 사진으로 들어가요 (" + kb + "KB" + dim + ")";
  }

  /* ── 사진 읽기 — 휴대폰 사진의 EXIF 방향도 맞춘 상태로 그려지게 한다 ── */
  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        if (!img.naturalWidth || !img.naturalHeight) { reject(new Error("empty")); return; }
        resolve({ src: img, width: img.naturalWidth, height: img.naturalHeight });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("decode")); };
      img.src = url;
    });
  }
  function loadImage(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (bmp) {
        if (!bmp.width || !bmp.height) throw new Error("empty");
        return { src: bmp, width: bmp.width, height: bmp.height };
      }).catch(function () {
        return loadImageElement(file);
      });
    }
    return loadImageElement(file);
  }

  /* ── 사진 줄이기 + 돌리기 (시계 방향 90°×rotate, 최대 1600px, JPEG) ── */
  function renderImage(photo, rotate) {
    return new Promise(function (resolve, reject) {
      var idx = 0;
      var w0 = photo.width, h0 = photo.height;
      if (!w0 || !h0) { reject(new Error("empty")); return; }
      var odd = (rotate % 2) === 1;
      var sideW = odd ? h0 : w0, sideH = odd ? w0 : h0;   // 돌린 뒤 가로·세로
      function attempt() {
        try {
          var side = TRIES[idx][0], q = TRIES[idx][1];
          var scale = Math.min(1, side / Math.max(sideW, sideH));
          var cw = Math.max(1, Math.round(sideW * scale)), ch = Math.max(1, Math.round(sideH * scale));
          var c = document.createElement("canvas");
          c.width = cw; c.height = ch;
          var ctx = c.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, cw, ch);
          ctx.save();
          ctx.translate(cw / 2, ch / 2);
          ctx.rotate(rotate * Math.PI / 2);
          var dw = w0 * scale, dh = h0 * scale;
          ctx.drawImage(photo.src, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
          c.toBlob(function (blob) {
            if (!blob) { reject(new Error("encode")); return; }
            if (blob.size > MAX_BYTES && idx < TRIES.length - 1) { idx++; attempt(); return; }
            var fr = new FileReader();
            fr.onload = function () {
              resolve({ blob: blob, dataUrl: String(fr.result), width: cw, height: ch });
            };
            fr.onerror = function () { reject(new Error("read")); };
            fr.readAsDataURL(blob);
          }, "image/jpeg", q);
        } catch (e) { reject(e); }
      }
      attempt();
    });
  }

  /* ── 화면 상태 ── */
  function showResult(kind, big, small) {
    var el = $("result");
    if (!kind) { el.hidden = true; el.innerHTML = ""; return; }
    el.className = "result " + kind;
    el.innerHTML = "";
    var b = document.createElement("span"); b.className = "big"; b.textContent = big;
    el.appendChild(b);
    if (small) { var s = document.createElement("span"); s.className = "small"; s.textContent = small; el.appendChild(s); }
    el.hidden = false;
  }
  function showPreview() {
    $("previewImg").src = state.dataUrl;
    updatePreviewNote();
    $("pickArea").hidden = true;
    $("previewArea").hidden = false;
    $("uploadBtn").disabled = false;
    $("rotateBtn").disabled = false;
    $("repickBtn").disabled = false;
  }
  function resetPicker() {
    state.img = null; state.blob = null; state.dataUrl = "";
    state.rotate = 0; state.width = 0; state.height = 0;
    $("previewImg").removeAttribute("src");
    $("previewArea").hidden = true;
    $("pickArea").hidden = false;
    $("uploadBtn").disabled = false;
    $("rotateBtn").disabled = false;
    $("repickBtn").disabled = false;
  }

  /* ── 업로드 진행 상태바 ── */
  var fakeTimer = null;
  function stopFake() {
    if (fakeTimer) { clearInterval(fakeTimer); fakeTimer = null; }
  }
  function showProgress(pct, label, mode, msg) {
    pct = Math.max(0, Math.min(100, Math.round(pct)));
    state.lastPct = pct;
    var box = $("progressBox");
    box.hidden = false;
    box.classList.toggle("done", mode === "done");
    box.classList.toggle("error", mode === "error");
    $("progLabel").textContent = label;
    $("progPct").textContent = mode === "error" ? "✕" : pct + "%";
    $("progFill").style.width = pct + "%";
    $("progTrack").setAttribute("aria-valuenow", String(pct));
    $("progTrack").setAttribute("aria-valuetext", label + " " + pct + "%");
    if (msg) {
      $("progMsg").textContent = msg;
      $("progMsg").hidden = false;
    } else {
      $("progMsg").textContent = "";
      $("progMsg").hidden = true;
    }
  }
  function hideProgress() {
    stopFake();
    state.lastPct = 0;
    var box = $("progressBox");
    box.hidden = true;
    box.classList.remove("done", "error");
    $("progFill").style.width = "0%";
    $("progLabel").textContent = "사진 준비 중…";
    $("progPct").textContent = "0%";
    $("progMsg").textContent = "";
    $("progMsg").hidden = true;
    $("progTrack").setAttribute("aria-valuenow", "0");
    $("progTrack").removeAttribute("aria-valuetext");
  }

  /* ── 사진 고르기 ── */
  $("fileInput").addEventListener("change", function (e) {
    var f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!f) return;
    showResult(null);
    hideProgress();
    state.rotate = 0;
    $("progress").hidden = false;
    $("progress").textContent = "사진을 준비하는 중이에요…";
    loadImage(f).then(function (photo) {
      state.img = photo;
      return renderImage(photo, 0);
    }).then(function (r) {
      $("progress").hidden = true;
      state.blob = r.blob; state.dataUrl = r.dataUrl;
      state.width = r.width; state.height = r.height;
      showPreview();
    }).catch(function () {
      $("progress").hidden = true;
      state.img = null;
      showResult("error", "사진을 읽지 못했어요", "다른 사진을 골라 다시 해 주세요.");
    });
  });

  /* ── 돌리기 — 누를 때마다 시계 방향 90° (4번이면 제자리) ── */
  $("rotateBtn").addEventListener("click", function () {
    if (state.rendering || state.busy || !state.img) return;
    state.rendering = true;
    $("rotateBtn").disabled = true;
    showResult(null);
    hideProgress();
    var next = (state.rotate + 1) % 4;
    renderImage(state.img, next).then(function (r) {
      state.rotate = next;
      state.blob = r.blob; state.dataUrl = r.dataUrl;
      state.width = r.width; state.height = r.height;
      $("previewImg").src = state.dataUrl;
      updatePreviewNote();
    }).catch(function () {
      showResult("error", "사진을 돌리지 못했어요", "다시 한 번 눌러 주세요.");
    }).then(function () {
      state.rendering = false;
      $("rotateBtn").disabled = false;
    });
  });

  $("repickBtn").addEventListener("click", function () {
    if (state.busy) return;
    hideProgress();
    showResult(null);
    resetPicker();
  });

  /* ── 올리기 — 진행 상태바 + XMLHttpRequest 실제 전송률 ── */
  function friendlyError(status, j) {
    if (j && j.error) return j.error;
    if (status === 413) return "사진이 너무 커요. 다시 찍거나 다른 사진으로 해 주세요.";
    if (status === 0) return "인터넷 연결이 끊긴 것 같아요. 와이파이나 데이터를 확인하고 다시 눌러 주세요.";
    return "잠시 문제가 생겼어요. 조금 뒤에 다시 한 번 눌러 주세요.";
  }

  function failUpload(token, message) {
    if (token !== state.uploadToken) return;
    stopFake();
    state.busy = false;
    state.phase = "error";
    showProgress(state.lastPct, "올리지 못했어요", "error", message);
    $("uploadBtn").disabled = false;
    $("rotateBtn").disabled = false;
    $("repickBtn").disabled = false;
    showResult("error", "올리지 못했어요", message);
  }

  $("uploadBtn").addEventListener("click", function () {
    if (state.busy || state.rendering || !state.blob) return;
    state.busy = true;
    state.phase = "prep";
    var token = ++state.uploadToken;
    var uploadDate = state.date;
    var base64 = state.dataUrl.split(",")[1] || "";
    var payload = JSON.stringify({ date: uploadDate, data: base64 });

    $("uploadBtn").disabled = true;
    $("rotateBtn").disabled = true;
    $("repickBtn").disabled = true;
    showResult(null);
    $("progress").hidden = true;

    /* 1) 사진 준비(변환) — 약 10% */
    showProgress(10, "사진 준비 중…", "run");
    var box = $("progressBox");
    if (box.scrollIntoView) {
      try { box.scrollIntoView({ block: "center" }); } catch (e) { /* 무시 */ }
    }

    setTimeout(function () {
      if (token !== state.uploadToken || state.phase !== "prep") return;

      /* 2) 전송 — xhr.upload progress 로 실제 진행률을 15%→95% 구간에 매핑 */
      state.phase = "send";
      showProgress(15, "전송 중…", "run");

      var xhr = new XMLHttpRequest();
      xhr.open("POST", API + "/upload", true);
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.timeout = 60000;

      xhr.upload.addEventListener("progress", function (e) {
        if (token !== state.uploadToken || state.phase !== "send") return;
        if (e.lengthComputable && e.total > 0) {
          stopFake();
          var ratio = Math.max(0, Math.min(1, e.loaded / e.total));
          var pct = Math.max(15, Math.min(95, Math.round(15 + ratio * 80)));
          if (pct >= state.lastPct) showProgress(pct, "전송 중…", "run");
        } else if (!fakeTimer) {
          /* 길이를 모를 때 — 시간이 지나는 만큼 자연스럽게 올린다 (최대 80%) */
          fakeTimer = setInterval(function () {
            if (token !== state.uploadToken || state.phase !== "send") { stopFake(); return; }
            var cur = state.lastPct;
            var step = cur < 35 ? 5 : (cur < 60 ? 3 : (cur < 75 ? 2 : 1));
            showProgress(Math.min(80, cur + step), "전송 중…", "run");
          }, 400);
        }
      });
      xhr.upload.addEventListener("load", function () {
        if (token !== state.uploadToken || state.phase !== "send") return;
        stopFake();
        /* 3) 서버 응답 대기 — 98% */
        state.phase = "wait";
        showProgress(98, "접수 마무리 중…", "run");
      });
      xhr.addEventListener("load", function () {
        if (token !== state.uploadToken) return;
        stopFake();
        var j = {};
        try { j = JSON.parse(xhr.responseText) || {}; } catch (e) { j = {}; }
        if (xhr.status >= 200 && xhr.status < 300 && j.ok) {
          /* 4) 접수 성공 — 접수 완료! 100% (초록 막대) + 실제 동작(대기열 접수 → 최대 10분 뒤 드라이브)에 맞춘 안내 */
          state.phase = "done";
          state.busy = false;
          showProgress(100, "접수 완료!", "done");
          resetPicker();
          showResult("success", "✅ 잘 접수했어요!",
            "전체 사진 보기에서 바로 확인할 수 있어요. 구글 드라이브에는 최대 10분 안에 자동으로 들어가요.");
          loadRecent();
        } else {
          failUpload(token, friendlyError(xhr.status, j));
        }
      });
      xhr.addEventListener("error", function () { failUpload(token, friendlyError(0, null)); });
      xhr.addEventListener("timeout", function () {
        failUpload(token, "시간이 너무 오래 걸려요. 인터넷이 느린 것 같아요. 다시 한 번 눌러 주세요.");
      });
      xhr.addEventListener("abort", function () { stopFake(); });

      try { xhr.send(payload); }
      catch (e) { failUpload(token, friendlyError(0, null)); }
    }, 250);
  });

  /* ── 최근 올라간 사진 ── */
  function kstTime(ms) {
    try {
      return new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul", hour: "numeric", minute: "2-digit", hour12: true
      }).format(new Date(ms));
    } catch (e) { return ""; }
  }
  function loadRecent() {
    fetch(API + "/recent", { headers: { "Accept": "application/json" } })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var list = $("recentList");
        list.innerHTML = "";
        var items = (j && j.recent) || [];
        if (!items.length) {
          var li0 = document.createElement("li"); li0.className = "empty"; li0.textContent = "아직 없어요.";
          list.appendChild(li0); return;
        }
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var li = document.createElement("li");
          var w = document.createElement("span"); w.className = "when";
          w.textContent = "🍱 " + yymmddLabel(it.date) + " 사진";
          var t = document.createElement("span"); t.className = "time";
          t.textContent = kstTime(it.doneAt);
          li.appendChild(w); li.appendChild(t); list.appendChild(li);
        }
      })
      .catch(function () { /* 최근 목록 실패는 조용히 넘어간다 */ });
  }

  /* ── 시작 ── */
  refreshDate();
  $("dateInput").addEventListener("change", function () {
    refreshDate();
    if (state.blob) updatePreviewNote();
  });
  loadRecent();
})();
