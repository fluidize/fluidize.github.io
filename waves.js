// ASCII swell pinned to the bottom of the home viewport.
// Draws a 6-row character grid whose waterline follows three summed sine
// waves: brightest at the crest, fading out with depth. Home page only.
(function () {
    'use strict';

    var wrapper = document.getElementById('home-waves');
    var canvas = document.getElementById('wave-canvas');
    var homeContent = document.getElementById('home-content');

    if (!wrapper || !canvas || !canvas.getContext) return;

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var RAMP = ' .:-=+*#%@';
    var FONT_PX = 14;
    var ROWS = 7;
    var FADE = 5;          // rows the swell takes to fade to nothing
    var FRAME_MS = 55;     // ~18fps, plenty for a slow tide
    var PALETTE = 8;
    var COLOR_MS = 700;
    var REDUCE_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var cols = 0;
    var cellW = 1;
    var cellH = FONT_PX;
    var dpr = 1;
    var fontStack = "'Departure Mono', monospace";
    var colCrest = [244, 244, 252];
    var colDeep = [106, 106, 205];
    var palette = [];
    var active = false;
    var rafId = 0;
    var lastFrame = 0;
    var lastColorRead = 0;
    var lastT = 0;
    var resizeTimer = 0;

    function parseColor(value) {
        var str = (value || '').trim().toLowerCase();
        if (str.charAt(0) === '#') {
            var hex = str.slice(1);
            if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
            if (hex.length !== 6) return null;
            var n = parseInt(hex, 16);
            if (isNaN(n)) return null;
            return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
        }
        var m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(str);
        return m ? [Math.round(+m[1]), Math.round(+m[2]), Math.round(+m[3])] : null;
    }

    // Theme colors are set as CSS custom properties, so re-read them when
    // they change instead of hardcoding anything.
    function readTheme() {
        var cs = window.getComputedStyle(document.documentElement);
        var crest = parseColor(cs.getPropertyValue('--text-color-primary'));
        var deep = parseColor(cs.getPropertyValue('--accent-color'));
        if (crest) colCrest = crest;
        if (deep) colDeep = deep;
        var font = (cs.getPropertyValue('--font-mono') || '').trim();
        if (font) fontStack = font;
    }

    function buildPalette() {
        palette = [];
        for (var i = 0; i < PALETTE; i++) {
            var f = i / (PALETTE - 1);
            var r = Math.round(colDeep[0] + (colCrest[0] - colDeep[0]) * f);
            var g = Math.round(colDeep[1] + (colCrest[1] - colDeep[1]) * f);
            var b = Math.round(colDeep[2] + (colCrest[2] - colDeep[2]) * f);
            var a = 0.2 + 0.75 * f;
            palette.push('rgba(' + r + ',' + g + ',' + b + ',' + a.toFixed(3) + ')');
        }
    }

    function resize() {
        var font = FONT_PX + 'px ' + fontStack;
        ctx.font = font;
        cellW = Math.max(1, Math.round(ctx.measureText('M').width));
        cellH = FONT_PX;
        dpr = Math.min(window.devicePixelRatio || 1, 2);

        var width = wrapper.clientWidth || window.innerWidth;
        cols = Math.max(8, Math.ceil(width / cellW));

        canvas.width = Math.round(cols * cellW * dpr);
        canvas.height = Math.round(ROWS * cellH * dpr);
        canvas.style.width = cols * cellW + 'px';
        canvas.style.height = ROWS * cellH + 'px';

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = font;
        ctx.textBaseline = 'top';
        draw(lastT);
    }

    function draw(t) {
        lastT = t;
        var rampMax = RAMP.length - 1;
        var palMax = PALETTE - 1;

        ctx.clearRect(0, 0, cols * cellW, ROWS * cellH);
        ctx.font = FONT_PX + 'px ' + fontStack;
        ctx.textBaseline = 'top';

        for (var i = 0; i < cols; i++) {
            var surface = 2.6
                + 1.15 * Math.sin(i * 0.14 + t * 1.15)
                + 0.55 * Math.sin(i * 0.27 - t * 1.8)
                + 0.3 * Math.sin(i * 0.06 + t * 0.55);

            for (var j = 0; j < ROWS; j++) {
                var level = j - surface;
                if (level < -0.6) continue; // air above the waterline

                var inten = level < 0 ? 1 : Math.max(0, 1 - level / FADE);
                inten *= 0.92 + 0.08 * Math.sin(i * 0.4 + j * 1.3 + t * 2.4);
                if (inten <= 0.03) continue;

                var ch = RAMP.charAt(Math.round(inten * rampMax));
                if (ch === ' ') continue;

                var pi = Math.round(inten * palMax);
                if (pi < 0) pi = 0; else if (pi > palMax) pi = palMax;

                ctx.fillStyle = palette[pi];
                ctx.fillText(ch, i * cellW, j * cellH);
            }
        }
    }

    function isHome() {
        var hash = window.location.hash || '';
        if (hash === '#pictures' || hash.indexOf('#page=pictures') === 0) return false;
        if (hash.indexOf('#project') === 0 || hash.indexOf('#projects=') === 0) return false;
        if (hash.indexOf('#page=') === 0 && hash !== '#page=home') return false;
        if (homeContent && homeContent.style.display === 'none') return false;
        return true;
    }

    function tick(now) {
        rafId = window.requestAnimationFrame(tick);
        if (now - lastFrame < FRAME_MS) return;
        lastFrame = now;
        if (now - lastColorRead > COLOR_MS) {
            lastColorRead = now;
            readTheme();
            buildPalette();
        }
        draw(now / 1000);
    }

    function setActive(on) {
        if (on === active) return;
        active = on;
        wrapper.classList.toggle('is-active', on);

        if (!on) {
            if (rafId) {
                window.cancelAnimationFrame(rafId);
                rafId = 0;
            }
            return;
        }

        readTheme();
        buildPalette();
        resize();

        if (REDUCE_MOTION) {
            draw(0);
        } else if (!rafId) {
            lastFrame = 0;
            rafId = window.requestAnimationFrame(tick);
        }
    }

    function update() {
        setActive(isHome());
    }

    window.addEventListener('hashchange', update);
    document.addEventListener('DOMContentLoaded', update);
    // Instant theme response; the 700ms poll stays only as a fallback.
    // resize() too: themes can change --bezel, which changes the frame width
    // (matrix is 8px vs the default 32px) and the canvas must re-measure.
    window.addEventListener('themechange', function () {
        readTheme();
        buildPalette();
        if (active) resize();
    });
    window.addEventListener('resize', function () {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(function () {
            if (active) resize();
        }, 120);
    });

    // The mono face is a local webfont; metrics change once it loads.
    if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(function () {
            if (active) resize();
        });
    }

    // Reduced motion gets one still frame, refreshed if the theme changes.
    if (REDUCE_MOTION) {
        window.setInterval(function () {
            if (!active) return;
            readTheme();
            buildPalette();
            draw(0);
        }, COLOR_MS * 2);
    }

    readTheme();
    buildPalette();
    resize();
    update();
})();
