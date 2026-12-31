// ============================================================
// 谱面资源来源（移植自 phigros-chart-downloader 的请求方式）
//   仓库：7aGiven/Phigros_Resource
//   分支：info / illustration / illustrationLowRes / illustrationBlur / music / chart
//   谱面路径：chart/<songId>.0/<EZ|HD|IN|AT|SP>.json
//
//   设计要点（照抄 PCD 里被验证过的地方）：
//   1. 多镜像：GitHub 直连 / jsDelivr / jsDelivr-Gcore / ghproxy.net / ghfast.top
//   2. 设置 token 后改走 GitHub Contents API —— raw.githubusercontent.com 会拒绝
//      携带 Authorization 的 CORS 预检，直连带 token 必失败
//   3. token 只发给官方 raw 源（改写后的 API 请求），镜像一律不带，避免泄露
//   4. 路径逐段 encodeURIComponent：仓库里有大量中日文文件名
// ============================================================
(function (global) {
    "use strict";

    const REPO = "7aGiven/Phigros_Resource";
    const RAW_PREFIX = `https://raw.githubusercontent.com/${REPO}/refs/heads/`;

    const PROXIES = [
        { id: "github", label: "GitHub 直连", hint: "最快，但部分地区 / 网站访问不了" },
        { id: "jsdelivr", label: "jsDelivr", hint: "全球 CDN 镜像" },
        { id: "jsdelivr-gcore", label: "jsDelivr (Gcore)", hint: "jsDelivr 备用 CDN" },
        { id: "ghproxy-net", label: "ghproxy.net", hint: "社区 GitHub 代理" },
        { id: "ghfast-top", label: "ghfast.top", hint: "社区 GitHub 代理（备选）" }
    ];

    const SETTINGS_KEY = "phigros_chart_source_settings";

    const default_settings = {
        proxy: "jsdelivr",
        githubToken: ""
    };

    let settings = { ...default_settings };

    const load_settings = () => {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);

            if (raw) settings = { ...default_settings, ...JSON.parse(raw) };
        } catch (e) {}

        return settings;
    };

    const save_settings = patch => {
        settings = { ...settings, ...patch };

        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
        } catch (e) {}

        return settings;
    };

    load_settings();

    const resource_url = (branch, path, proxy = settings.proxy) => {
        const raw = `${RAW_PREFIX}${branch}/${path}`;

        switch (proxy) {
            case "jsdelivr":
                return `https://cdn.jsdelivr.net/gh/${REPO}@${branch}/${path}`;
            case "jsdelivr-gcore":
                return `https://gcore.jsdelivr.net/gh/${REPO}@${branch}/${path}`;
            case "ghproxy-net":
                return `https://ghproxy.net/${raw}`;
            case "ghfast-top":
                return `https://ghfast.top/${raw}`;
            case "github":
            default:
                return raw;
        }
    };

    // 带 token 时：把 raw 链接改写成 Contents API（只针对官方 raw 源）
    const to_api_request = (url, proxy) => {
        const token = (settings.githubToken || "").trim();

        if (!token) return null;
        if (proxy !== "github") return null;          // 镜像不带 token
        if (!url.startsWith(RAW_PREFIX)) return null;

        const rest = url.slice(RAW_PREFIX.length);
        const slash = rest.indexOf("/");

        if (slash < 0) return null;

        const branch = rest.slice(0, slash);
        const path = rest.slice(slash + 1)
            .split("/")
            .map(seg => {
                try {
                    return encodeURIComponent(decodeURIComponent(seg));
                } catch (e) {
                    return encodeURIComponent(seg);
                }
            })
            .join("/");

        return {
            url: `https://api.github.com/repos/${REPO}/contents/${path}?ref=${encodeURIComponent(branch)}`,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github.raw+json",
                "X-GitHub-Api-Version": "2022-11-28"
            }
        };
    };

    // 统一出口：所有资源请求都走这里
    const resource_fetch = (url, init = {}, proxy = settings.proxy) => {
        const api = to_api_request(url, proxy);

        if (!api) return fetch(url, init);

        return fetch(api.url, {
            ...init,
            headers: { ...(init.headers || {}), ...api.headers }
        });
    };

    // ---- 歌曲列表 ----
    // info.tsv / difficulty.tsv 都是 TSV，列结构见下面注释
    const parse_tsv = text =>
        String(text)
            .replace(/^\uFEFF/, "")
            .split(/\r?\n/)
            .filter(line => line.trim())
            .map(line => line.split("\t").map(cell => cell.trim()));

    const fetch_songs = async (proxy = settings.proxy) => {
        const info_url = resource_url("info", "info.tsv", proxy);
        const diff_url = resource_url("info", "difficulty.tsv", proxy);

        const [info_res, diff_res] = await Promise.all([
            resource_fetch(info_url, {}, proxy),
            resource_fetch(diff_url, {}, proxy).catch(() => null)
        ]);

        if (!info_res.ok) {
            throw new Error(`获取歌曲列表失败（HTTP ${info_res.status}）`);
        }

        const info_text = await info_res.text();
        const diff_text = diff_res && diff_res.ok ? await diff_res.text() : "";

        // difficulty.tsv：id, EZ, HD, IN, AT
        const diff_map = new Map();

        for (const cols of parse_tsv(diff_text)) {
            if (!cols[0]) continue;

            diff_map.set(cols[0], {
                EZ: cols[1] || "",
                HD: cols[2] || "",
                IN: cols[3] || "",
                AT: cols[4] || ""
            });
        }

        // info.tsv：id, name, composer, illustrator, EZ谱师, HD, IN, AT
        const songs = [];

        for (const c of parse_tsv(info_text)) {
            if (!c[0] || !c[1]) continue;

            let name = c[1];

            // 少数同名曲需要人工区分（PCD 里也是硬编码的）
            if (c[0] === "AnotherMe.NeutralMoon") name = "Another Me (Neutral Moon)";
            else if (c[0] === "AnotherMe.DAAN") name = "Another Me (DAAN)";

            songs.push({
                id: c[0],
                name,
                composer: c[2] || "TBA",
                illustrator: c[3] || "",
                charters: {
                    EZ: c[4] || "",
                    HD: c[5] || "",
                    IN: c[6] || "",
                    AT: c[7] || ""
                },
                levels: diff_map.get(c[0]) || null
            });
        }

        return songs;
    };

    const fetch_version = async (proxy = settings.proxy) => {
        const res = await resource_fetch(resource_url("info", "version.txt", proxy), {}, proxy);

        if (!res.ok) throw new Error(`获取版本号失败（HTTP ${res.status}）`);

        return (await res.text()).trim();
    };

    // ---- 资源存在性探测 ----
    // 用 GET + Range 读 1 字节，比 HEAD 更不容易被 CDN 拒绝（jsDelivr 对 HEAD 支持不稳定）
    // 返回 { exists, size }
    const probe = async (url, proxy = settings.proxy) => {
        try {
            const res = await resource_fetch(url, {
                headers: { Range: "bytes=0-0" }
            }, proxy);

            if (!res.ok) return { exists: false, size: null };

            // 206 时 Content-Range 形如 "bytes 0-0/123456"
            const range = res.headers.get("content-range");
            const length = Number(res.headers.get("content-length"));

            let size = null;

            if (range) {
                const m = range.match(/\/(\d+)\s*$/);
                if (m) size = Number(m[1]);
            }

            if (size === null && res.status === 200 && length > 0) size = length;

            // 把可能已开始下载的响应体丢掉
            try { res.body && res.body.cancel(); } catch (e) {}

            return { exists: true, size };
        } catch (e) {
            return { exists: false, size: null };
        }
    };

    const DIFFS = ["EZ", "HD", "IN", "AT"];

    const chart_url = (songId, diff, proxy = settings.proxy) =>
        resource_url("chart", `${songId}.0/${diff}.json`, proxy);

    // 探测一首歌有哪些难度可用（谱面存在才算）
    // 只要难度表里登记过就直接相信，省掉请求；否则才真的去探
    const probe_difficulties = async (song, proxy = settings.proxy) => {
        const results = await Promise.all(DIFFS.map(async diff => {
            const level = song.levels ? song.levels[diff] : "";

            if (level) {
                // 登记过 → 直接认定存在，同时拿一下大小
                const { size } = await probe(chart_url(song.id, diff, proxy), proxy);

                return { diff, level, exists: true, size };
            }

            const { exists, size } = await probe(chart_url(song.id, diff, proxy), proxy);

            return { diff, level: "", exists, size };
        }));

        return results.filter(r => r.exists);
    };

    // 触发浏览器「另存为 / 下载」，把 Blob 落到磁盘的下载目录
    // 文件名会按 name 保存；浏览器不会逐个确认（除非用户开了「下载前询问」）
    const save_blob_to_disk = (blob, filename) => {
        if (!blob) return;

        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");

        a.href = url;
        a.download = filename;
        a.rel = "noopener";
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        a.remove();

        // 给浏览器一点时间开始读取，再回收 URL
        setTimeout(() => {
            try { URL.revokeObjectURL(url); } catch (e) {}
        }, 60000);
    };

    // 下载一首歌某难度的全部资源：写到磁盘下载目录，并同时放进缓存（便于「直接开始」）
    // on_progress(done, total, label)
    // 返回 { record, saved: string[] }，saved 为实际保存到磁盘的文件名
    const download_to_cache = async (song, diff, on_progress = () => {}) => {
        const proxy = settings.proxy;
        const targets = [
            { name: "chart", filename: `${song.id}.${diff}.json`, url: chart_url(song.id, diff, proxy), required: true },
            { name: "music", filename: `${song.id}.ogg`, url: resource_url("music", `${song.id}.ogg`, proxy), required: false },
            { name: "image", filename: `${song.id}.png`, url: resource_url("illustration", `${song.id}.png`, proxy), required: false }
        ];

        const files = {};
        const saved = [];
        let done = 0;

        for (const t of targets) {
            on_progress(done, targets.length, t.name === "chart" ? "谱面" : t.name === "music" ? "音乐" : "曲绘");

            try {
                const res = await resource_fetch(t.url, {}, proxy);

                if (!res.ok) throw new Error(`HTTP ${res.status}`);

                files[t.name] = await res.blob();
            } catch (e) {
                if (t.required) {
                    throw new Error(`谱面下载失败：${e && e.message ? e.message : e}`);
                }

                console.warn(`[谱面下载] ${song.name} 的 ${t.name} 缺失：`, e && e.message);
            }

            done++;
        }

        on_progress(done, targets.length, "打包 zip");

        const level_raw = (song.levels && song.levels[diff]) || "";

        // 把所有拿到手的原始文件打成一个 zip，一次落盘
        const safe = s => String(s || "").replace(/[\\/:*?"<>|]+/g, "_").trim();
        const base = `${safe(song.name || song.id)}.${safe(diff)}`;

        if (typeof JSZip === "undefined") {
            throw new Error("JSZip 没加载成功，无法打包（检查 lib/jszip.min.js）");
        }

        const zip = new JSZip();

        // Phira 谱面包规范：把资源统一命名，并生成 info.yml
        const chart_name = "chart.json";
        const music_name = files.music ? "music.ogg" : "";
        const image_name = files.image ? "illustration.png" : "";

        // 谱面文件（可能存在，也可能只是缺失）
        if (files.chart) {
            zip.file(chart_name, files.chart);
            saved.push(chart_name);
        }
        if (files.music) { zip.file(music_name, files.music); saved.push(music_name); }
        if (files.image) { zip.file(image_name, files.image); saved.push(image_name); }

        // YAML 字符串转义：必要时加引号
        const yml_str = v => {
            const s = String(v ?? "");
            if (s === "") return '""';
            // 含特殊字符或会被误解析时用双引号
            if (/^[\s]|[\s]$|[:#\-\[\]{}&*!|>'"%@`,?]/.test(s) || /^(true|false|null|~|yes|no|on|off)$/i.test(s) || /^[-+]?\d/.test(s)) {
                return JSON.stringify(s);
            }
            return s;
        };

        const level_val = level_raw ? Number(level_raw) : null;
        const charter = (song.charters && song.charters[diff]) || "";

        // 尝试从 chart.json 读取 offset / formatVersion（官方谱面自带）
        let chart_offset = 0;

        if (files.chart) {
            try {
                const meta = JSON.parse(await files.chart.text());

                if (typeof meta.offset === "number") chart_offset = meta.offset;
            } catch (e) {
                console.warn("[谱面下载] 读取 chart.json 元信息失败：", e && e.message);
            }
        }

        // level 采用官方样式："IN Lv.15.7"（无定数时仅难度名）
        const level_str = level_val === null ? diff : `${diff} Lv.${level_raw}`;

        const info_yml = [
            `name: ${yml_str(song.name || song.id)}`,
            `difficulty: ${level_val === null ? "null" : level_val}`,
            `level: ${yml_str(level_str)}`,
            `charter: ${yml_str(charter)}`,
            `composer: ${yml_str(song.composer || "")}`,
            `illustrator: ${yml_str(song.illustrator || "")}`,
            `chart: ${yml_str(chart_name)}`,
            `format: null`,
            `music: ${yml_str(music_name)}`,
            `illustration: ${yml_str(image_name)}`,
            `unlockVideo: null`,
            `previewStart: 15.0`,
            `previewEnd: 30.0`,
            `aspectRatio: 1.7777778`,
            `backgroundDim: 1.0`,
            `lineLength: 6.0`,
            `offset: ${chart_offset}`,
            `tip: null`,
            `tags: []`,
            `intro: ${yml_str("")}`,
            `holdPartialCover: false`,
            `created: null`,
            `updated: null`,
            `chartUpdated: null`,
            ``
        ].join("\n");

        zip.file("info.yml", info_yml);

        const zip_blob = await zip.generateAsync({
            type: "blob",
            compression: "STORE"  // 谱面/ogg/png 已压缩或需保真，不再二次压
        });

        save_blob_to_disk(zip_blob, `${base}.zip`);

        const record = await global.ChartCache.put({
            songId: song.id,
            difficulty: diff,
            level: level_raw ? `${diff} Lv.${level_raw}` : diff,
            title: song.name,
            artist: song.composer,
            charter: (song.charters && song.charters[diff]) || "",
            files
        });

        return { record, saved, zip_name: `${base}.zip` };
    };

    global.ChartSource = {
        PROXIES,
        DIFFS,
        REPO,
        load_settings,
        save_settings,
        get_settings: () => ({ ...settings }),
        resource_url,
        resource_fetch,
        fetch_songs,
        fetch_version,
        probe,
        probe_difficulties,
        chart_url,
        download_to_cache
    };
})(window);
