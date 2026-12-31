// ============================================================
// RPE → 官方 v3 转换器
//
// 换算依据：Phira 的 Rust 解析器 prpr/src/parse/rpe.rs
//   const SPEED_RATIO = 10. / 45. / HEIGHT_RATIO;   // HEIGHT_RATIO = 0.83175
//   RPE_WIDTH = 1350, RPE_HEIGHT = 900
//
// 关键换算：
//   判定线 moveX : RPE 是 -675..675 像素 → 官方 0..1（/675 + 1）/2
//   判定线 moveY : RPE 是 -450..450 像素 → 官方 0..1
//   音符 positionX: RPE 像素 → 官方 = (x / 675) / 0.05625
//   速度 speed    : 官方 value = RPE speed × 0.44529
//   时间          : RPE 拍 → 官方 拍×32
//   音符类型      : RPE 1/2/3/4 (Tap/Hold/Flick/Drag) → 官方 1/3/4/2
// ============================================================

(function () {
    "use strict";

    // rpe.rs 的常数
    var RPE_WIDTH = 1350;
    var RPE_HEIGHT = 900;
    var HEIGHT_RATIO = 0.83175;
    var SPEED_RATIO = 10 / 45 / HEIGHT_RATIO;

    // 官方 v3 渲染常数（来自 main.js 的 C.units）
    var PGRW = 0.05625;
    var PGRH = 0.6;
    var PGRB = 60 / 32;

    // ---- 速度换算 ----
    //   rpe.rs :  height += (speed × SPEED_RATIO) × Δ秒
    //             SPEED_RATIO = 10 / 45 / HEIGHT_RATIO
    //             ⇒ 每秒位移 = speed × 10/45/HEIGHT_RATIO （屏幕高倍数）
    //
    //   pgr.rs :  pos += Δt(秒) × value / HEIGHT_RATIO
    //             ⇒ 每秒位移 = value / HEIGHT_RATIO
    //
    //   令两者相等：
    //     value / HEIGHT_RATIO = speed × 10 / 45 / HEIGHT_RATIO
    //     ⇒ value = speed × 10 / 45 = speed × 0.22222
    //
    //   注意：模拟器渲染里的 PGRH(0.6) 是内部缩放，两边都有，不参与换算。
    var SPEED_K = 10 / 45;   // ≈ 0.22222
    var SPEED_DEFAULT = 10;

    // 拍号 [整数, 分子, 分母] → 浮点拍
    function beats(t) {
        if (typeof t === "number") return t;
        if (!Array.isArray(t) || t.length < 3) return 0;
        var den = Number(t[2]) || 1;
        return Number(t[0]) + Number(t[1]) / den;
    }

    // ---------- 缓动表（rpe.rs 用 RPE_TWEEN_MAP，这里用等价实现）----------
    function ease(type, p) {
        p = Math.max(0, Math.min(1, p));
        var t = type;

        // rpe.rs: tween<=2 视为静态/线性
        if (t <= 2) return p;

        var PI = Math.PI;
        var c1 = 1.70158;
        var n1 = 7.5625, d1 = 2.75;

        switch (t) {
            case 3: return -p * (p - 2);                       // quadOut
            case 4: return p < 0.5 ? 2 * p * p : -1 + (4 - 2 * p) * p;  // quadInOut
            case 5: return p * p * p;                          // cubicIn
            case 6: return 1 - Math.pow(1 - p, 3);             // cubicOut
            case 7: return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
            case 8: return p * p * p * p;
            case 9: return 1 - Math.pow(1 - p, 4);
            case 10: return p < 0.5 ? 8 * Math.pow(p, 4) : 1 - Math.pow(-2 * p + 2, 4) / 2;
            case 11: return 1 - Math.cos(p * PI / 2);
            case 12: return Math.sin(p * PI / 2);
            case 13: return -(Math.cos(PI * p) - 1) / 2;
            case 14: return p === 0 ? 0 : Math.pow(2, 10 * p - 10);
            case 15: return p === 1 ? 1 : 1 - Math.pow(2, -10 * p);
            case 16: return p === 0 ? 0 : p === 1 ? 1 : p < 0.5
                ? Math.pow(2, 20 * p - 10) / 2
                : (2 - Math.pow(2, -20 * p + 10)) / 2;
            case 17: return 1 - Math.sqrt(1 - Math.pow(p, 2));
            case 18: return Math.sqrt(1 - Math.pow(p - 1, 2));
            case 19: return p < 0.5
                ? (1 - Math.sqrt(1 - Math.pow(2 * p, 2))) / 2
                : (Math.sqrt(1 - Math.pow(-2 * p + 2, 2)) + 1) / 2;
            case 20: return (c1 + 1) * p * p * p - c1 * p * p;
            case 21: return 1 + (c1 + 1) * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
            case 22: {
                var c2 = c1 * 1.525;
                return p < 0.5
                    ? (Math.pow(2 * p, 2) * ((c2 + 1) * 2 * p - c2)) / 2
                    : (Math.pow(2 * p - 2, 2) * ((c2 + 1) * (p * 2 - 2) + c2) + 2) / 2;
            }
            case 23: return p === 0 ? 0 : p === 1 ? 1
                : -Math.pow(2, 10 * p - 10) * Math.sin((p * 10 - 10.75) * (2 * PI) / 3);
            case 24: return p === 0 ? 0 : p === 1 ? 1
                : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * (2 * PI) / 3) + 1;
            case 25: return p < 0.5
                ? (Math.pow(2, 20 * p - 10) * Math.sin((20 * p - 11.125) * (2 * PI) / 4.5)) / 2
                : (-Math.pow(2, -20 * p + 10) * Math.sin((20 * p - 11.125) * (2 * PI) / 4.5)) / 2 + 1;
            case 26: {
                if (p < 1 / d1) return n1 * p * p;
                if (p < 2 / d1) return n1 * (p -= 1.5 / d1) * p + 0.75;
                if (p < 2.5 / d1) return n1 * (p -= 2.25 / d1) * p + 0.9375;
                return n1 * (p -= 2.625 / d1) * p + 0.984375;
            }
            case 27: return 1 - ease(26, 1 - p);
            case 28: return p < 0.5 ? (1 - ease(26, 1 - 2 * p)) / 2 : (1 + ease(26, 2 * p - 1)) / 2;
            default: return p;
        }
    }

    // 带区间裁剪的缓动
    function eased(type, p, left, right) {
        if (type <= 1) return p;
        var l = isFinite(left) ? Math.max(0, Math.min(1, left)) : 0;
        var r = isFinite(right) ? Math.max(0, Math.min(1, right)) : 1;
        if (l >= r) return p;
        var lo = ease(type, l), hi = ease(type, r);
        if (Math.abs(hi - lo) < 1e-9) return p;
        return (ease(type, l + (r - l) * p) - lo) / (hi - lo);
    }

    // ---------- 烘焙：带缓动的事件 → 小段线性 ----------
    var SEG = 10;

    function bake(events, mapValue) {
        var out = [];

        for (var i = 0; i < events.length; i++) {
            var e = events[i];
            var t0 = beats(e.startTime), t1 = beats(e.endTime);
            var v0 = mapValue(e.start), v1 = mapValue(e.end);
            var type = e.easingType == null ? 1 : e.easingType;

            if (type <= 1 || !(t1 > t0) || Math.abs(v1 - v0) < 1e-9) {
                out.push({ t0: t0, t1: t1, v0: v0, v1: v1 });
                continue;
            }

            var pt = t0, pv = v0;
            for (var k = 1; k <= SEG; k++) {
                var p = k / SEG;
                var tt = t0 + (t1 - t0) * p;
                var vv = v0 + (v1 - v0) * eased(type, p, e.easingLeft, e.easingRight);
                out.push({ t0: pt, t1: tt, v0: pv, v1: vv });
                pt = tt; pv = vv;
            }
        }

        return out;
    }

    // ---------- 主转换 ----------
    function parse(json) {
        var data = typeof json === "string" ? JSON.parse(json) : json;
        var meta = data.META || {};
        var warnings = [];

        var bpmList = (data.BPMList || [{ bpm: 120, startTime: [0, 0, 1] }])
            .map(function (b) { return { beat: beats(b.startTime), bpm: Number(b.bpm) || 120 }; })
            .sort(function (a, b) { return a.beat - b.beat; });

        if (!bpmList.length) bpmList.push({ beat: 0, bpm: 120 });

        var baseBpm = bpmList[0].bpm;

        // 拍 → 秒
        function beatToSec(beat) {
            var sec = 0, pb = 0, pr = baseBpm;
            for (var i = 0; i < bpmList.length; i++) {
                var b = bpmList[i];
                if (beat <= b.beat) break;
                sec += (b.beat - pb) * 60 / pr;
                pb = b.beat; pr = b.bpm;
            }
            return sec + (beat - pb) * 60 / pr;
        }

        var lines = [];
        var srcLines = Array.isArray(data.judgeLineList) ? data.judgeLineList : [];

        for (var li = 0; li < srcLines.length; li++) {
            var src = srcLines[li];
            if (!src || typeof src !== "object") continue;

            var bpmFactor = Number(src.bpmfactor) || 1;
            var lineBpm = baseBpm / bpmFactor;   // rpe.rs: bpm / bpm_factor

            // 拍 → 模拟器时间（拍×32）
            //
            // 【关键】rpe.rs 的做法：
            //   let r = BpmList::new(bpm_list.map(|it| (it.start_time.beats(), it.bpm / bpm_factor)))
            //   即「该线的 BPM 表 = 全局 BPM 表每项都除以 bpmfactor」，再用它把拍转成秒。
            //
            //   秒 = Σ(beat × 60 / (bpm / bpmFactor)) = bpmFactor × 全局秒
            //   模拟器拍 = 秒 × lineBpm × 32/60，其中 lineBpm = baseBpm / bpmFactor
            //   ⇒ 模拟器拍 = bpmFactor × 全局秒 × (baseBpm/bpmFactor) × 32/60
            //              = 全局秒 × baseBpm × 32 / 60
            //   ⇒ bpmFactor 完全抵消，直接用全局 BPM 换算即可
            function toT(rpeBeat) {
                return beatToSec(rpeBeat) * baseBpm * 32 / 60;
            }

            // 收集某通道的所有事件（跨 layer 合并）
            //   【重要】rpe.rs 里多 layer 是「各自积分再相加」，
            //   直接拼在一起会让 init_speed_events 重复累加 floorPosition，
            //   导致音符位置全错。这里按「时间区间 + 值」去重，
            //   并在多个 layer 同时有值时取最后一个（覆盖）。
            function collect(key) {
                var all = [];
                var layers = Array.isArray(src.eventLayers) ? src.eventLayers : [];
                for (var i = 0; i < layers.length; i++) {
                    var layer = layers[i];
                    if (!layer) continue;
                    var list = layer[key];
                    if (!Array.isArray(list)) continue;
                    for (var j = 0; j < list.length; j++) {
                        if (list[j] && typeof list[j] === "object") all.push(list[j]);
                    }
                }
                all.sort(function (a, b) { return beats(a.startTime) - beats(b.startTime); });

                // 去重：相同 startTime/endTime 的只保留一条
                var seen = {};
                var out = [];
                for (var k = 0; k < all.length; k++) {
                    var ev = all[k];
                    var key2 = beats(ev.startTime) + "|" + beats(ev.endTime) + "|" + ev.start + "|" + ev.end + "|" + (ev.easingType || 1);
                    if (seen[key2]) continue;
                    seen[key2] = 1;
                    out.push(ev);
                }
                return out;
            }

            // 烘焙并转成模拟器时间
            function bakeCh(key, mapValue) {
                var pts = bake(collect(key), mapValue);
                return pts.map(function (p) {
                    return { startTime: toT(p.t0), endTime: toT(p.t1), start: p.v0, end: p.v1 };
                });
            }

            // 补首尾覆盖
            //   【重要】speed 通道的尾部必须延续最后一段的速度（不能补 0），
            //   否则 speed 事件结束后 floorPosition 冻结，所有音符叠在判定线上。
            //   前置段仍补 0 —— 因为开播前不该有位移。
            function chain(evs, fallback, isSpeed) {
                if (!evs.length) {
                    return [{ startTime: 0, endTime: 1e9, start: fallback, end: fallback }];
                }
                var out = [];
                if (evs[0].startTime > 0) {
                    out.push({
                        startTime: 0, endTime: evs[0].startTime,
                        start: isSpeed ? 0 : evs[0].start,
                        end: evs[0].start
                    });
                }
                for (var i = 0; i < evs.length; i++) out.push(evs[i]);
                var last = out[out.length - 1];
                if (last.endTime < 1e9) {
                    out.push({
                        startTime: last.endTime, endTime: 1e9,
                        // speed 延续最后速度；其它通道保持最后值
                        start: last.end,
                        end: last.end
                    });
                }
                return out;
            }

            // ---- moveX / moveY ----
            // rpe.rs: translation = move_x_event × (2/1350)
            //   即 RPE 的 -675..675 → -1..1
            // 官方 v3: start/end 是 0..1（渲染时 lineX *= w）
            var mx = chain(bakeCh("moveXEvents", function (v) {
                return (Number(v) * (2 / RPE_WIDTH) + 1) / 2;
            }), 0.5);

            var my = chain(bakeCh("moveYEvents", function (v) {
                // rpe.rs: moveY × (2/900) → -1..1
                //   官方 v3 的 y 是 0..1，渲染时 1-y
                return (Number(v) * (2 / RPE_HEIGHT) + 1) / 2;
            }), 0.5);

            // 合并 X/Y
            var moveEvents = [];
            var n = Math.max(mx.length, my.length);
            for (var k = 0; k < n; k++) {
                var ex = mx[Math.min(k, mx.length - 1)];
                var ey = my[Math.min(k, my.length - 1)];
                moveEvents.push({
                    startTime: ex.startTime, endTime: ex.endTime,
                    start: ex.start, end: ex.end,
                    start2: ey.start, end2: ey.end
                });
            }

            // ---- rotate ----
            // rpe.rs: rotation × (-1)，官方 v3 的 get_state 也会 ×-1
            //   所以这里保持原值
            var rotEvents = chain(bakeCh("rotateEvents", function (v) {
                return Number(v) - 0;
            }), 0);

            // ---- alpha ----
            // rpe.rs: alpha × (1/255)
            var alphaEvents = chain(bakeCh("alphaEvents", function (v) {
                return Number(v) / 255;
            }), 1);

            // ---- speed ----
            // 官方 value = RPE speed × SPEED_K
            //   没写 speedEvents 时用 RPE 标准速 10（否则音符全贴在判定线上）
            var speedEvents = chain(bakeCh("speedEvents", function (v) {
                return Number(v) * SPEED_K;
            }), SPEED_DEFAULT * SPEED_K, true).map(function (e) {
                return { startTime: e.startTime, endTime: e.endTime, value: e.start };
            });

            // ---- 音符 ----
            var above = [], below = [];
            var srcNotes = Array.isArray(src.notes) ? src.notes : [];

            for (var ni = 0; ni < srcNotes.length; ni++) {
                var nt = srcNotes[ni];
                if (!nt || typeof nt !== "object") continue;

                // RPE: 1=Tap 2=Hold 3=Flick 4=Drag
                // 官方: 1=Tap 2=Drag  3=Hold 4=Flick
                var type = ({ 1: 1, 2: 3, 3: 4, 4: 2 })[Number(nt.type)] || 1;

                var t0 = toT(beats(nt.startTime));
                var t1 = toT(beats(nt.endTime));

                // rpe.rs: position_x / 675 → 归一化
                // 官方 v3: positionX × 0.05625 = 归一化
                // → 官方 positionX = (rpe_x / 675) / 0.05625
                var posX = (Number(nt.positionX) / (RPE_WIDTH / 2)) / PGRW;

                var note = {
                    type: type,
                    time: t0,
                    positionX: posX,
                    holdTime: Math.max(0, t1 - t0),
                    speed: Number(nt.speed) || 1
                };

                if (Number(nt.above) === 1) above.push(note);
                else below.push(note);
            }

            lines.push({
                bpm: lineBpm,
                speedEvents: speedEvents,
                judgeLineMoveEvents: moveEvents,
                judgeLineRotateEvents: rotEvents,
                judgeLineDisappearEvents: alphaEvents,
                notesAbove: above,
                notesBelow: below
            });
        }

        return {
            formatVersion: 3,
            offset: (Number(meta.offset) || 0) / 1000,
            judgeLineList: lines,
            __from_rpe: true,
            __import_info: {
                Name: meta.name, Artist: meta.composer, Charter: meta.charter,
                Level: meta.level, Music: meta.song, Image: meta.background
            },
            __import_warnings: warnings
        };
    }

    window.RpeChart = { parse: parse, constants: { SPEED_K: SPEED_K, RPE_WIDTH: RPE_WIDTH, RPE_HEIGHT: RPE_HEIGHT } };
    window.__rpe_chart_loaded = true;
    console.log("[RPE] 转换器已加载，SPEED_K =", SPEED_K.toFixed(5));
})();
