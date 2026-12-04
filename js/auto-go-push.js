(function() {
  function isIOSDevice() {
    const userAgent = navigator.userAgent || "";
    return /iPhone|iPad|iPod/i.test(userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  }

  function isStandalone() {
    return navigator.standalone === true ||
      !!window.matchMedia?.("(display-mode: standalone)").matches;
  }

  function isIOSBrowserWithoutPwa() {
    return isIOSDevice() && !isStandalone();
  }

  function showInfo(message) {
    if (typeof window.showToast === "function") window.showToast(message, "info");
  }

  window.syncAutoGoPushBanner = function() {
    const box = document.getElementById("ag-push-req-box");
    if (!box) return;

    const permission = typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission;
    const shouldShow = permission !== "granted" || isIOSBrowserWithoutPwa();
    let dismissed = false;
    try {
      dismissed = sessionStorage.getItem("ag-push-banner-dismissed") === "1";
    } catch (error) {
      console.warn("Auto-GO notification banner state unavailable:", error);
    }
    box.classList.toggle("hidden", !shouldShow || dismissed);
  };

  window.dismissAutoGoPushBanner = function() {
    try {
      sessionStorage.setItem("ag-push-banner-dismissed", "1");
    } catch (error) {
      console.warn("Auto-GO notification banner dismissal could not be saved:", error);
    }
    document.getElementById("ag-push-req-box")?.classList.add("hidden");
  };

  window.requestAutoGoPushPermission = async function() {
    if (isIOSBrowserWithoutPwa()) {
      window.openPwaGuideModal?.();
      showInfo("iPhoneで通知を受け取るには、共有ボタンから「ホーム画面に追加」をしてください。通知なしでもAuto-GOを利用できます。");
      return;
    }

    if (
      typeof Notification === "undefined" ||
      typeof Notification.requestPermission !== "function" ||
      !("serviceWorker" in navigator)
    ) {
      showInfo("このブラウザでは通知を設定できませんが、Auto-GOの閲覧・募集・参加はそのまま利用できます。");
      return;
    }

    if (Notification.permission === "denied") {
      showInfo("通知はブラウザまたは端末の設定から変更できます。通知をオフのままでもAuto-GOを利用できます。");
      return;
    }

    if (!window.currentUser) {
      showInfo("ログイン後に通知を設定できます。通知なしでもAuto-GOを利用できます。");
      return;
    }

    try {
      const permission = Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();
      if (permission === "granted" && typeof window.enablePush === "function") {
        await window.enablePush(true);
      } else if (permission !== "granted") {
        showInfo("通知はオフのままです。通知なしでもAuto-GOを利用できます。");
      }
    } catch (error) {
      console.error("Optional Auto-GO notification setup failed:", error);
      showInfo("通知を設定できませんでしたが、Auto-GOはこのまま利用できます。");
    } finally {
      window.syncAutoGoPushBanner();
    }
  };

  document.addEventListener("click", function(event) {
    if (event.target?.closest?.('[onclick*="openAutoGoModal"]')) {
      setTimeout(window.syncAutoGoPushBanner, 50);
    }
  });
  window.addEventListener("DOMContentLoaded", function() {
    setTimeout(window.syncAutoGoPushBanner, 500);
  });
})();
