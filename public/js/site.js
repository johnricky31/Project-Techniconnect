/* ==========================================================
   TechniConnect - shared page chrome
   Save as: public/js/site.js  (loaded with defer on every page)
   1. Mobile menu: the hamburger opens the nav links as a drop-down panel.
   2. Background videos: play only when it is kind to the visitor.
   Pure presentation. No network calls besides the video files themselves.
   ========================================================== */
(function () {
  'use strict';

  // ---------- 1. Mobile menu ----------
  var nav = document.querySelector('.navbar');
  var toggle = nav && nav.querySelector('.nav-toggle');
  var panel = nav && nav.querySelector('.navbar-links');
  if (toggle && panel) {
    var setOpen = function (open) {
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    };
    toggle.addEventListener('click', function () {
      var open = !nav.classList.contains('is-open');
      setOpen(open);
      if (open) {
        var first = panel.querySelector('a, button');
        if (first) first.focus();
      }
    });
    // Escape closes the menu and gives focus back to the button
    nav.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) { setOpen(false); toggle.focus(); }
    });
    // Clicking a link or anywhere outside closes it
    panel.addEventListener('click', function (e) { if (e.target.closest('a')) setOpen(false); });
    document.addEventListener('click', function (e) { if (!nav.contains(e.target)) setOpen(false); });
    // Growing past the phone breakpoint resets the menu
    if (window.matchMedia) {
      var mq = window.matchMedia('(min-width: 600px)');
      var reset = function () { if (mq.matches) setOpen(false); };
      if (mq.addEventListener) mq.addEventListener('change', reset); else if (mq.addListener) mq.addListener(reset);
    }
  }

  // ---------- 2. Background videos ----------
  // Videos never use the autoplay attribute. We start them here only when the visitor
  // has not asked for reduced motion and is not on data saver. Otherwise the poster stays.
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var saveData = navigator.connection && navigator.connection.saveData;
  var videos = document.querySelectorAll('video[data-bg-video]');

  Array.prototype.forEach.call(videos, function (video) {
    var btn = document.querySelector('[data-video-toggle="' + video.id + '"]');
    if (reduce || saveData) { if (btn) btn.hidden = true; return; }

    var userPaused = false;
    function play() { var p = video.play(); if (p && p.catch) p.catch(function () {}); }
    function sync() {
      if (!btn) return;
      var paused = video.paused;
      btn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      var label = btn.querySelector('[data-label]');
      if (label) label.textContent = paused ? 'Play video' : 'Pause video';
    }
    video.addEventListener('play', sync);
    video.addEventListener('pause', sync);

    if (btn) {
      btn.hidden = false;
      btn.addEventListener('click', function () {
        if (video.paused) { userPaused = false; play(); } else { userPaused = true; video.pause(); }
      });
    }

    // Only play while on screen (saves battery and data)
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting && !userPaused) play();
          else if (!en.isIntersecting) video.pause();
        });
      }, { threshold: 0.15 }).observe(video);
    } else {
      play();
    }
  });
})();
