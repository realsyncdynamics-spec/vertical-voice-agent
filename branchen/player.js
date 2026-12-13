/* Einfacher Audio-Player der Branchenseiten (gleiches Verhalten wie die Demo-Player auf index.html). */
(function () {
  var a = new Audio(), cur = null;
  a.preload = "none";
  function reset() {
    if (!cur) return;
    cur.textContent = "▶";
    cur.setAttribute("aria-pressed", "false");
    cur.parentNode.querySelector(".bar i").style.width = "0";
  }
  document.querySelectorAll(".player button[data-src]").forEach(function (b) {
    b.addEventListener("click", function () {
      if (cur === b && !a.paused) { a.pause(); b.textContent = "▶"; b.setAttribute("aria-pressed", "false"); return; }
      if (cur !== b) { reset(); a.src = b.dataset.src; cur = b; }
      a.play();
      b.textContent = "❚❚";
      b.setAttribute("aria-pressed", "true");
    });
  });
  a.addEventListener("timeupdate", function () {
    if (cur && a.duration) cur.parentNode.querySelector(".bar i").style.width = (a.currentTime / a.duration * 100) + "%";
  });
  a.addEventListener("ended", function () { reset(); cur = null; });
})();
