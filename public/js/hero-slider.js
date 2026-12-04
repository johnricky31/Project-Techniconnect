(function () {
  var IMAGES = [
    '/img/hero/campus-1.jpg',
    '/img/hero/campus-3.jpg',
    '/img/hero/campus-4.jpg',
    '/img/hero/campus-2.jpg'
  ];
  var INTERVAL_MS = 6000;

  var box = document.getElementById('hero-slides');
  if (!box) return;

  var slides = [];
  var current = 0;

  function start() {
    if (!slides.length) return;
    slides[0].classList.add('active');
    if (slides.length < 2) return;
    setInterval(function () {
      slides[current].classList.remove('active');
      current = (current + 1) % slides.length;
      slides[current].classList.add('active');
    }, INTERVAL_MS);
  }

  var pending = IMAGES.length;
  var results = new Array(IMAGES.length);
  IMAGES.forEach(function (src, i) {
    var img = new Image();
    img.onload = function () { results[i] = src; done(); };
    img.onerror = function () { done(); };
    img.src = src;
  });

  function done() {
    if (--pending) return;
    results.filter(Boolean).forEach(function (src) {
      var d = document.createElement('div');
      d.className = 'hero-slide';
      d.style.backgroundImage = 'url("' + src + '")';
      box.appendChild(d);
      slides.push(d);
    });
    start();
  }
})();