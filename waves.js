// ASCII cross-section of the ocean filling the lower half of the home viewport.
// A sine-wave surface sits over a stippled water column with colored fish
// and rising bubbles, above a sloping seabed planted with kelp and coral.
// Home page only.
(function () {
    'use strict';

    var wrapper = document.getElementById('home-waves');
    var canvas = document.getElementById('wave-canvas');
    var homeContent = document.getElementById('home-content');

    if (!wrapper || !canvas || !canvas.getContext) return;

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var WATER_RAMP = ' .:-=';
    var FONT_PX = 14;
    var FRAME_MS = 55;     // ~18fps, plenty for a slow tide
    var PALETTE = 8;
    var COLOR_MS = 700;
    var SPRITES = ['->', '|->>', '||->>', '|((O>', '||))O>'];   // right-facing fish; mirrored when swimming left
    var FISH_COLORS = ['#ffb454', '#ff5f9e', '#4dd8ff', '#ffe066', '#b18cff'];
    var CORAL = ['\\|/', ' Y ', '_|_'];   // one small coral fan, planted on the seabed
    var MIRROR = { '>': '<', '<': '>', '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '/': '\\', '\\': '/' };
    var REDUCE_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var cols = 0;
    var rows = 13;         // dynamic: measured from the wrapper height in resize()
    var cellW = 1;
    var cellH = FONT_PX;
    var dpr = 1;
    var fontStack = "'Departure Mono', monospace";
    var colCrest = [244, 244, 252];
    var colDeep = [106, 106, 205];
    var colKelp = [92, 206, 144];
    var palette = [];
    var surfaceStyle = '';
    var foamStyle = '';
    var floorLineStyle = '';
    var sedimentStyle = '';
    var kelpStyle = '';
    var bubbleStyle = '';
    var coralStyle = 'rgba(255, 95, 158, 0.85)';
    var active = false;
    var rafId = 0;
    var lastFrame = 0;
    var lastColorRead = 0;
    var lastT = 0;
    var resizeTimer = 0;
    var fish = [];
    var bubbles = [];
    var kelp = [];
    var coral = [];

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

    function mix(a, b, f) {
        return [
            Math.round(a[0] + (b[0] - a[0]) * f),
            Math.round(a[1] + (b[1] - a[1]) * f),
            Math.round(a[2] + (b[2] - a[2]) * f)
        ];
    }

    function css(c, a) {
        return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a.toFixed(3) + ')';
    }

    // Theme colors are set as CSS custom properties, so re-read them when
    // they change instead of hardcoding anything.
    function readTheme() {
        var cs = window.getComputedStyle(document.documentElement);
        var crest = parseColor(cs.getPropertyValue('--text-color-primary'));
        var deep = parseColor(cs.getPropertyValue('--accent-color'));
        var plant = parseColor(cs.getPropertyValue('--selected-color'));
        if (crest) colCrest = crest;
        if (deep) colDeep = deep;
        if (plant) colKelp = mix(plant, [255, 255, 255], 0.2);
        var font = (cs.getPropertyValue('--font-mono') || '').trim();
        if (font) fontStack = font;
    }

    function buildPalette() {
        palette = [];
        for (var i = 0; i < PALETTE; i++) {
            var f = i / (PALETTE - 1);
            palette.push(css(mix(colDeep, colCrest, f), 0.2 + 0.75 * f));
        }
        surfaceStyle = css(colCrest, 0.95);
        foamStyle = css(colCrest, 0.5);
        floorLineStyle = css(mix(colDeep, colCrest, 0.3), 0.95);
        sedimentStyle = css(mix(colDeep, [0, 0, 0], 0.5), 0.82);
        kelpStyle = css(colKelp, 0.72);
        bubbleStyle = css(colCrest, 0.5);
    }

    // Waterline height (float rows) for a column at time t.
    function surfaceAt(i, t) {
        return 2.6
            + 1.15 * Math.sin(i * 0.14 + t * 1.15)
            + 0.55 * Math.sin(i * 0.27 - t * 1.8)
            + 0.3 * Math.sin(i * 0.06 + t * 0.55);
    }

    // Sloping seabed: a few summed sines keep it rolling instead of flat.
    function seabedAt(i) {
        var base = Math.max(rows - 4.5, 7);
        var floor = base
            + 1.35 * Math.sin(i * 0.045 + 0.6)
            + 0.7 * Math.sin(i * 0.11 + 2.4)
            + 0.35 * Math.sin(i * 0.23 + 4.1);
        return Math.max(5, Math.min(rows - 1, floor));
    }

    // Stable per-cell noise for sediment speckle.
    function hash(n) {
        var x = Math.sin(n) * 43758.5453;
        return x - Math.floor(x);
    }

    // Population scales with the strip width; kept when only the width changes.
    function ensureFish() {
        var want = Math.max(3, Math.min(6, Math.round(cols / 22)));
        if (fish.length === want) return;
        fish = [];
        for (var k = 0; k < want; k++) {
            fish.push({
                baseX: (k + Math.random() * 0.7) * (cols / want),
                speed: 2.5 + Math.random() * 4.5,   // cells per second
                dir: Math.random() < 0.5 ? -1 : 1,
                depth: 0.2 + Math.random() * 0.65,   // fraction down the water column
                phase: Math.random() * Math.PI * 2,
                color: FISH_COLORS[k % FISH_COLORS.length],
                sprite: SPRITES[k % SPRITES.length]
            });
        }
    }

    function ensureBubbles() {
        var want = Math.max(4, Math.min(12, Math.round(cols / 26)));
        if (bubbles.length === want) return;
        bubbles = [];
        for (var k = 0; k < want; k++) {
            bubbles.push({
                x: Math.random() * cols,
                speed: 2.5 + Math.random() * 4,
                phase: Math.random() * 60,
                wobble: 0.8 + Math.random() * 1.6,
                glyph: Math.random() < 0.2 ? 'O' : (Math.random() < 0.55 ? 'o' : '.')
            });
        }
    }

    function ensureKelp() {
        var want = Math.max(2, Math.min(7, Math.round(cols / 40)));
        kelp = [];
        for (var k = 0; k < want; k++) {
            kelp.push({
                x: Math.round((k + 0.25 + Math.random() * 0.5) * (cols / want)),
                height: Math.max(3, Math.min(rows - 6, Math.round(rows * (0.14 + Math.random() * 0.16)))),
                phase: Math.random() * Math.PI * 2,
                speed: 0.5 + Math.random() * 0.6
            });
        }
    }

    function ensureCoral() {
        var want = cols > 150 ? 3 : cols > 80 ? 2 : 1;
        coral = [];
        for (var k = 0; k < want; k++) {
            coral.push({ x: Math.round((k + 0.3 + Math.random() * 0.4) * (cols / want)) });
        }
    }

    // True horizontal flip: reverse the glyph order and mirror each symbol
    // (parens, chevrons, slashes, brackets) so it still reads correctly.
    function mirrorSprite(s) {
        var out = '';
        for (var i = s.length - 1; i >= 0; i--) {
            out += MIRROR[s.charAt(i)] || s.charAt(i);
        }
        return out;
    }

    // Horizontal position with wrap-around at both ends of the strip.
    function fishX(f, t) {
        var margin = f.sprite.length + 2;
        var span = cols + margin * 2;
        var x = f.baseX + f.dir * f.speed * t;
        return (((x + margin) % span) + span) % span - margin;
    }

    function resize() {
        var font = FONT_PX + 'px ' + fontStack;
        ctx.font = font;
        cellW = Math.max(1, Math.round(ctx.measureText('M').width));
        cellH = FONT_PX;
        dpr = Math.min(window.devicePixelRatio || 1, 2);

        var width = wrapper.clientWidth || window.innerWidth;
        cols = Math.max(8, Math.ceil(width / cellW));
        var height = wrapper.clientHeight || Math.round(window.innerHeight / 2);
        rows = Math.max(8, Math.round(height / cellH));

        ensureFish();
        ensureBubbles();
        ensureKelp();
        ensureCoral();

        canvas.width = Math.round(cols * cellW * dpr);
        canvas.height = Math.round(rows * cellH * dpr);
        canvas.style.width = cols * cellW + 'px';
        canvas.style.height = rows * cellH + 'px';

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = font;
        ctx.textBaseline = 'top';
        draw(lastT);
    }

    function drawWater(t, palMax) {
        var waterMax = WATER_RAMP.length - 1;

        for (var i = 0; i < cols; i++) {
            var surface = surfaceAt(i, t);
            var floorRow = Math.round(seabedAt(i));
            var span = Math.max(4, floorRow - surface);

            for (var j = 0; j < floorRow; j++) {
                var level = j - surface;
                if (level < -0.6) continue; // air above the waterline

                var depth = level < 0 ? 0 : level / span;
                var inten = Math.pow(1 - depth, 1.4);

                // Sparse stipple: dense flecks near the surface, open water below.
                var density = 0.78 * Math.pow(1 - depth, 1.35) + 0.03;
                if (hash(i * 12.9898 + j * 78.233) > density) continue;

                var ch = WATER_RAMP.charAt(Math.round(inten * waterMax));
                if (ch === ' ') continue;

                var pi = Math.round(inten * palMax);
                if (pi < 0) pi = 0; else if (pi > palMax) pi = palMax;

                ctx.fillStyle = palette[pi];
                ctx.fillText(ch, i * cellW, j * cellH);
            }

            // Bright surface skin traces the swell, with a little spray on crests.
            var sy = Math.round(surface);
            if (sy < 0 || sy >= rows) continue;
            ctx.fillStyle = surfaceStyle;
            ctx.fillText('~', i * cellW, sy * cellH);

            if (i > 0 && i < cols - 1 && sy > 0) {
                var left = surfaceAt(i - 1, t);
                var right = surfaceAt(i + 1, t);
                if (surface < left - 0.06 && surface < right - 0.06) {
                    ctx.fillStyle = foamStyle;
                    ctx.fillText('.', i * cellW, (sy - 1) * cellH);
                }
            }
        }
    }

    function drawSeabed() {
        for (var i = 0; i < cols; i++) {
            var floorRow = Math.round(seabedAt(i));
            if (floorRow < 0 || floorRow >= rows) continue;

            var next = Math.round(seabedAt(i + 1));
            var ch = next < floorRow ? '/' : next > floorRow ? '\\' : '_';
            // A backslash ends at the bottom-right of its cell, so it joins a
            // one-row drop only when drawn on the lower row.
            var lineRow = ch === '\\' ? floorRow + 1 : floorRow;

            ctx.fillStyle = sedimentStyle;
            for (var j = floorRow + 1; j < rows; j++) {
                var d = j - floorRow;
                var n = hash(i * 12.9898 + j * 78.233);
                if (d === 1) {
                    ctx.fillText(':', i * cellW, j * cellH);   // packed crust
                } else if (d % 3 === 0) {
                    if (n < 0.5) ctx.fillText('-', i * cellW, j * cellH);   // strata
                } else if (n < 0.45) {
                    ctx.fillText(':', i * cellW, j * cellH);
                } else if (n < 0.85) {
                    ctx.fillText('.', i * cellW, j * cellH);
                }
            }

            // Drawn last so the descending stroke sits on top of the sediment.
            if (lineRow < rows) {
                ctx.fillStyle = floorLineStyle;
                ctx.fillText(ch, i * cellW, lineRow * cellH);
            }
        }
    }

    function drawPlants(t) {
        ctx.fillStyle = kelpStyle;
        for (var k = 0; k < kelp.length; k++) {
            var p = kelp[k];
            var base = Math.round(seabedAt(p.x));   // root on the floor line

            for (var n = 0; n < p.height; n++) {
                var y = base - n;
                if (y < 0) break;

                var sway = Math.sin(t * p.speed + p.phase + n * 0.55);
                var x = Math.round(p.x + sway * (0.4 + 0.18 * n));
                if (x < 0 || x >= cols) continue;
                if (y <= surfaceAt(x, t) + 1) break; // stay underwater

                var ch = n === p.height - 1 ? '*' : (n % 3 === 1 ? ')' : n % 3 === 2 ? '(' : '|');
                ctx.fillText(ch, x * cellW, y * cellH);
            }
        }

        for (var c = 0; c < coral.length; c++) {
            var co = coral[c];
            var root = Math.round(seabedAt(co.x));   // root on the floor line

            ctx.fillStyle = coralStyle;
            for (var r = 0; r < CORAL.length; r++) {
                var line = CORAL[r];
                var y2 = root - (CORAL.length - 1 - r);
                if (y2 < 0) continue;

                for (var q = 0; q < line.length; q++) {
                    var ch2 = line.charAt(q);
                    if (ch2 === ' ') continue;
                    var x2 = co.x - 1 + q;
                    if (x2 < 0 || x2 >= cols) continue;
                    ctx.fillText(ch2, x2 * cellW, y2 * cellH);
                }
            }
        }
    }

    function drawBubbles(t) {
        ctx.fillStyle = bubbleStyle;
        for (var k = 0; k < bubbles.length; k++) {
            var b = bubbles[k];
            var top = surfaceAt(b.x, t) + 1.5;
            var bottom = seabedAt(b.x) - 1.5;
            var span = bottom - top;
            if (span < 2) continue;

            var y = bottom - ((t * b.speed + b.phase) % span);
            var x = Math.round(b.x + Math.sin(t * b.wobble + b.phase) * 1.2);
            if (x < 0 || x >= cols) continue;
            ctx.fillText(b.glyph, x * cellW, Math.round(y) * cellH);
        }
    }

    function rowFree(placed, row, x, len) {
        for (var i = 0; i < placed.length; i++) {
            var p = placed[i];
            if (p.row === row && x < p.x + p.len && p.x < x + len) return false;
        }
        return true;
    }

    function drawFish(t) {
        var placed = [];

        for (var k = 0; k < fish.length; k++) {
            var f = fish[k];
            var glyph = f.dir > 0 ? f.sprite : mirrorSprite(f.sprite);
            var fx = Math.round(fishX(f, t));

            // Vertical range across the sprite footprint. The floor row is
            // included so fish can swim over the seabed, not just above it.
            var minRow = 4;
            var maxRow = rows - 1;
            var visible = false;
            for (var c = 0; c < glyph.length; c++) {
                var ci = fx + c;
                if (ci < 0 || ci >= cols) continue;
                visible = true;
                minRow = Math.max(minRow, Math.round(surfaceAt(ci, t)) + 2);
                maxRow = Math.min(maxRow, Math.round(seabedAt(ci)));
            }
            if (!visible || maxRow < minRow) continue;

            var baseRow = minRow + f.depth * (maxRow - minRow);
            var desired = Math.round(baseRow + 0.8 * Math.sin(t * 0.7 + f.phase));
            desired = Math.max(minRow, Math.min(maxRow, desired));

            // Step aside to the nearest free row while sprites overlap, so
            // fish swim around each other rather than through each other.
            var row = null;
            var limit = maxRow - minRow;
            for (var d = 0; d <= limit && row === null; d++) {
                var candidates = d === 0 ? [desired] : [desired - d, desired + d];
                for (var q = 0; q < candidates.length; q++) {
                    var cand = candidates[q];
                    if (cand < minRow || cand > maxRow) continue;
                    if (rowFree(placed, cand, fx, glyph.length)) {
                        row = cand;
                        break;
                    }
                }
            }
            if (row === null) continue;

            placed.push({ row: row, x: fx, len: glyph.length });
            ctx.fillStyle = f.color;
            for (c = 0; c < glyph.length; c++) {
                var ci2 = fx + c;
                if (ci2 < 0 || ci2 >= cols) continue;
                if (row < surfaceAt(ci2, t) - 0.6) continue;       // don't break the surface
                if (row > Math.round(seabedAt(ci2))) continue;     // or dive into sediment
                ctx.fillText(glyph.charAt(c), ci2 * cellW, row * cellH);
            }
        }
    }

    function draw(t) {
        lastT = t;
        var palMax = PALETTE - 1;

        ctx.clearRect(0, 0, cols * cellW, rows * cellH);
        ctx.font = FONT_PX + 'px ' + fontStack;
        ctx.textBaseline = 'top';

        drawWater(t, palMax);
        drawSeabed();
        drawPlants(t);
        drawBubbles(t);
        drawFish(t);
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
