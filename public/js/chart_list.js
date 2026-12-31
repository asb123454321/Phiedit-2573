// ============================================================
// 「谱面列表」页面（全屏覆盖层）
//   流程：拉 song list → 选歌 → 选难度 → 下载进 IndexedDB → 标记为当前谱面 → 回主界面开始
//   页面本身不含任何渲染逻辑，只负责「选谱面 + 管缓存」
// ============================================================
(function (global) {
    "use strict";

    const $ = sel => document.querySelector(sel);

    let root = null;
    let built = false;

    let songs = [];            // ChartSource.fetch_songs() 结果
    let filtered = [];
    let selected = null;       // 当前选中的 song 对象
    let diffs = [];            // [{diff, level, exists, size}]
    let cached_keys = new Set();   // "songId|difficulty"
    let cached_records = [];
    let loading = false;
    let busy = false;

    // 排序：曲名 / 曲师 / 难度 / 发行顺序
    const SORTS = [
        { id: "name", label: "曲名" },
        { id: "composer", label: "曲师" },
        { id: "level", label: "难度" },
        { id: "default", label: "默认顺序" }
    ];

    let sort_id = "name";
    let sort_desc = false;

    const is_mobile = () => window.matchMedia("(max-width: 720px)").matches;

    const el = {};

    // ---------- 小工具 ----------
    const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));

    const diff_color = d => ({
        EZ: "#4ade80", HD: "#38bdf8", IN: "#f87171", AT: "#e2e8f0"
    }[d] || "#c084fc");

    const floor_level = lv => {
        const n = parseFloat(lv);
        return Number.isFinite(n) ? String(Math.floor(n)) : (lv || "");
    };

    const toast = (text, is_error = false) => {
        if (!el.toast) return;

        el.toast.textContent = text;
        el.toast.style.color = is_error ? "#ff8a8a" : "#d6e6ff";
        el.toast.style.borderColor = is_error ? "rgba(255,90,90,.5)" : "rgba(120,190,255,.35)";
        el.toast.classList.remove("hidden");

        clearTimeout(toast._t);
        toast._t = setTimeout(() => el.toast.classList.add("hidden"), 3000);
    };

    // ---------- 构建 DOM ----------
    const build = () => {
        if (built) return;

        root = document.createElement("div");
        root.id = "chart-list-screen";
        root.className = "hidden";

        root.innerHTML = `
            <div class="cl-head">
                <button class="cl-back" id="cl-back">‹ 返回</button>
                <div class="cl-title">
                    <span class="cl-title-main">谱面列表</span>
                    <span class="cl-title-sub" id="cl-version">—</span>
                </div>
                <div class="cl-head-actions">
                    <button class="cl-mini" id="cl-refresh" title="重新拉取歌曲列表">刷新</button>
                    <button class="cl-mini" id="cl-settings" title="镜像与 Token">设置</button>
                </div>
            </div>

            <div class="cl-body">
                <aside class="cl-side">
                    <div class="cl-search-row">
                        <input id="cl-search" class="cl-search" type="search" placeholder="搜索曲名 / 曲师 / 别名" autocomplete="off" spellcheck="false">
                    </div>
                    <div class="cl-sortbar" id="cl-sortbar"></div>
                    <div class="cl-count" id="cl-count"></div>
                    <div class="cl-songlist" id="cl-songlist"></div>
                </aside>

                <section class="cl-main">
                    <div class="cl-empty" id="cl-empty">
                        <div class="cl-empty-icon">♪</div>
                        <div>从左边选一首歌</div>
                        <div class="cl-empty-hint">选好难度后点「下载并开始」，文件会存进浏览器缓存，之后离线也能玩</div>
                    </div>

                    <div class="cl-detail hidden" id="cl-detail">
                        <button class="cl-detail-back" id="cl-detail-back">‹ 返回列表</button>
                        <div class="cl-song-head">
                            <div class="cl-song-name" id="cl-song-name"></div>
                            <div class="cl-song-meta" id="cl-song-meta"></div>
                        </div>

                        <div class="cl-label">难度</div>
                        <div class="cl-diffs" id="cl-diffs"></div>

                        <div class="cl-actions">
                            <button class="cl-primary" id="cl-download">下载并开始</button>
                            <button class="cl-ghost" id="cl-play-cached">用缓存开始</button>
                            <button class="cl-ghost cl-danger" id="cl-delete-one">删除该难度缓存</button>
                        </div>

                        <div class="cl-progress hidden" id="cl-progress">
                            <div class="cl-progress-bar"><div class="cl-progress-fill" id="cl-progress-fill"></div></div>
                            <div class="cl-progress-text" id="cl-progress-text"></div>
                        </div>

                        <div class="cl-label">该谱面可用资源</div>
                        <div class="cl-files" id="cl-files"></div>
                    </div>

                    <div class="cl-cache">
                        <div class="cl-cache-head">
                            <span>已缓存</span>
                            <span class="cl-cache-stat" id="cl-cache-stat">0 首 · 0 B</span>
                            <button class="cl-mini cl-danger" id="cl-clear-all">全部清除</button>
                        </div>
                        <div class="cl-cache-list" id="cl-cache-list"></div>
                    </div>
                </section>
            </div>

            <div class="cl-toast hidden" id="cl-toast"></div>

            <div class="cl-modal hidden" id="cl-modal">
                <div class="cl-modal-card">
                    <div class="cl-modal-title">资源来源设置</div>
                    <div class="cl-label">镜像</div>
                    <div class="cl-proxies" id="cl-proxies"></div>
                    <div class="cl-label">GitHub Token（可选）</div>
                    <input class="cl-input" id="cl-token" type="password" placeholder="ghp_... （只会在勾选 GitHub 直连时发给你自己的账号）" autocomplete="off">
                    <div class="cl-modal-hint">
                        留空也能用，只是容易撞 GitHub 匿名限流。填了之后请求会改走 GitHub Contents API
                        （raw 域名不允许带 Authorization 头）。Token 只存在本机浏览器里。
                    </div>
                    <div class="cl-modal-actions">
                        <button class="cl-ghost" id="cl-modal-cancel">取消</button>
                        <button class="cl-primary" id="cl-modal-save">保存</button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(root);

        el.root = root;
        el.search = $("#cl-search");
        el.sortbar = $("#cl-sortbar");
        el.count = $("#cl-count");
        el.songlist = $("#cl-songlist");
        el.version = $("#cl-version");
        el.empty = $("#cl-empty");
        el.detail = $("#cl-detail");
        el.song_name = $("#cl-song-name");
        el.song_meta = $("#cl-song-meta");
        el.diffs = $("#cl-diffs");
        el.files = $("#cl-files");
        el.btn_download = $("#cl-download");
        el.btn_play_cached = $("#cl-play-cached");
        el.btn_delete_one = $("#cl-delete-one");
        el.progress = $("#cl-progress");
        el.progress_fill = $("#cl-progress-fill");
        el.progress_text = $("#cl-progress-text");
        el.cache_stat = $("#cl-cache-stat");
        el.cache_list = $("#cl-cache-list");
        el.toast = $("#cl-toast");
        el.modal = $("#cl-modal");
        el.token = $("#cl-token");
        el.proxies = $("#cl-proxies");

        bind_events();
        bind_song_list_clicks();
        built = true;
    };

    const bind_events = () => {
        $("#cl-back").onclick = close;
        $("#cl-detail-back").onclick = show_list_view;
        $("#cl-refresh").onclick = () => load_songs(true);
        $("#cl-settings").onclick = open_settings;
        $("#cl-modal-cancel").onclick = () => el.modal.classList.add("hidden");
        $("#cl-modal-save").onclick = save_settings_from_modal;
        $("#cl-clear-all").onclick = clear_all;
        $("#cl-download").onclick = download_selected;
        $("#cl-play-cached").onclick = play_cached;
        $("#cl-delete-one").onclick = delete_selected;

        el.search.oninput = () => {
            render_song_list();
        };

        // 点遮罩关掉设置
        el.modal.onclick = e => {
            if (e.target === el.modal) el.modal.classList.add("hidden");
        };
    };

    // ---------- 歌曲列表 ----------
    const sort_value = s => {
        if (sort_id === "composer") return (s.composer || "").toLowerCase();
        if (sort_id === "level") {
            const lv = s.levels || {};
            const best = Math.max(0, ...ChartSource.DIFFS.map(d => parseFloat(lv[d]) || 0));
            return best;
        }

        return (s.name || "").toLowerCase();
    };

    const apply_filter = () => {
        const q = el.search.value.trim().toLowerCase();

        filtered = songs.filter(s => {
            if (!q) return true;

            const hay = `${s.name} ${s.composer} ${s.id}`.toLowerCase();
            return hay.includes(q);
        });

        if (sort_id === "default") {
            // 保持 info.tsv 的原始顺序
            if (sort_desc) filtered = filtered.slice().reverse();
            return;
        }

        const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

        filtered = filtered.slice().sort((a, b) => {
            const va = sort_value(a);
            const vb = sort_value(b);
            const r = typeof va === "number" && typeof vb === "number"
                ? va - vb
                : collator.compare(String(va), String(vb));

            // 同分时用曲名兜底，避免顺序乱跳
            return r !== 0 ? r : collator.compare(a.name, b.name);
        });

        if (sort_desc) filtered.reverse();
    };

    const render_sortbar = () => {
        if (!el.sortbar) return;

        el.sortbar.innerHTML = SORTS.map(s => {
            const active = s.id === sort_id;
            const arrow = s.id === "default" ? "" : `<span class="cl-sort-arrow">${sort_desc ? "↓" : "↑"}</span>`;

            return `<button class="cl-sortchip${active ? " active" : ""}" data-sort="${s.id}">${s.label}${active ? arrow : ""}</button>`;
        }).join("");

        el.sortbar.onclick = e => {
            const btn = e.target.closest("[data-sort]");
            if (!btn) return;

            const id = btn.dataset.sort;

            // 再点一次同一个 → 切换升降序
            if (id === sort_id) sort_desc = !sort_desc;
            else {
                sort_id = id;
                sort_desc = false;
            }

            render_sortbar();
            render_song_list();
        };
    };

    const render_song_list = () => {
        apply_filter();

        el.count.textContent = `${filtered.length} / ${songs.length} 首`;

        // 大列表用字符串拼一次，避免几百次 DOM 操作
        const html = filtered.map((s, i) => {
            const lv = s.levels || {};
            const badges = ChartSource.DIFFS
                .filter(d => lv[d])
                .map(d => `<i style="background:${diff_color(d)}">${d}${floor_level(lv[d])}</i>`)
                .join("");

            const is_cached = ChartSource.DIFFS.some(d => cached_keys.has(`${s.id}|${d}`));

            return `<div class="cl-song${selected && selected.id === s.id ? " active" : ""}" data-idx="${i}">
                <div class="cl-song-row1">
                    <span class="cl-song-title">${esc(s.name)}</span>
                    ${is_cached ? '<span class="cl-cached-dot" title="已缓存">●</span>' : ""}
                </div>
                <div class="cl-song-row2"><span>${esc(s.composer)}</span><span class="cl-badges">${badges}</span></div>
            </div>`;
        }).join("");

        el.songlist.innerHTML = html || '<div class="cl-side-empty">没有匹配的歌曲</div>';
    };

    const bind_song_list_clicks = () => {
        el.songlist.onclick = e => {
            const item = e.target.closest(".cl-song");
            if (!item) return;

            const song = filtered[Number(item.dataset.idx)];
            if (song) select_song(song);
        };
    };

    const load_songs = async (force = false) => {
        if (loading) return;
        if (songs.length > 0 && !force) return;

        loading = true;
        el.songlist.innerHTML = '<div class="cl-side-empty">正在获取歌曲列表…</div>';
        el.count.textContent = "";

        try {
            const [list, ver] = await Promise.all([
                ChartSource.fetch_songs(),
                ChartSource.fetch_version().catch(() => "")
            ]);

            songs = list;
            el.version.textContent = ver ? `数据版本 ${ver} · ${songs.length} 首` : `${songs.length} 首`;
            render_song_list();
        } catch (e) {
            console.error(e);
            el.songlist.innerHTML =
                `<div class="cl-side-empty cl-err">获取失败：${esc(e && e.message ? e.message : e)}<br>
                 <button class="cl-mini" id="cl-retry">重试</button> 或到「设置」换个镜像</div>`;

            const retry = document.querySelector("#cl-retry");
            if (retry) retry.onclick = () => load_songs(true);
        } finally {
            loading = false;
        }
    };

    // 手机端：列表 / 详情两屏切换
    const show_detail_view = () => {
        if (!is_mobile()) return;
        root.classList.add("mobile-detail");
    };

    const show_list_view = () => {
        root.classList.remove("mobile-detail");
    };

    // ---------- 选歌 / 难度 ----------
    const select_song = async song => {
        selected = song;
        diffs = [];
        render_song_list();
        render_detail();
        render_files();

        el.detail.classList.remove("hidden");
        el.empty.classList.add("hidden");
        el.diffs.innerHTML = '<div class="cl-diff-loading">正在探测可用难度…</div>';

        show_detail_view();

        try {
            diffs = await ChartSource.probe_difficulties(song);
        } catch (e) {
            diffs = [];
        }

        if (selected !== song) return;   // 期间又点了别的歌

        // 默认选最难的（AT > IN > HD > EZ），和主站行为一致
        const order = ["AT", "IN", "HD", "EZ"];
        const pick = order.map(d => diffs.find(x => x.diff === d)).find(Boolean) || diffs[0];

        if (pick) select_diff(pick.diff);
        else render_diffs();
    };

    // 当前选中难度；必须在 select_diff 之前声明（TDZ）
    let state_diff = null;

    const select_diff = diff => {
        state_diff = diff;
        render_diffs();
        render_files();
    };

    const current_diff_info = () => diffs.find(d => d.diff === state_diff) || null;
    const current_key = () => selected && state_diff ? `${selected.id}|${state_diff}` : null;

    const render_detail = () => {
        if (!selected) return;

        el.song_name.textContent = selected.name;
        el.song_meta.textContent = [
            selected.composer,
            selected.id
        ].filter(Boolean).join(" · ");
    };

    const render_diffs = () => {
        if (!selected) {
            el.diffs.innerHTML = "";
            return;
        }

        if (diffs.length === 0) {
            el.diffs.innerHTML = '<div class="cl-diff-loading">没有找到可用的谱面文件</div>';
            return;
        }

        el.diffs.innerHTML = diffs.map(d => {
            const key = `${selected.id}|${d.diff}`;
            const is_cached = cached_keys.has(key);
            const charter = (selected.charters && selected.charters[d.diff]) || "";
            const lv = d.level ? `Lv.${d.level}` : "?";
            const active = d.diff === state_diff;

            return `<button class="cl-diff${active ? " active" : ""}" data-diff="${d.diff}"
                        style="--dc:${diff_color(d.diff)}">
                <span class="cl-diff-name">${d.diff}</span>
                <span class="cl-diff-lv">${esc(lv)}</span>
                <span class="cl-diff-charter">${esc(charter || "—")}</span>
                ${is_cached ? '<span class="cl-diff-cached">已缓存</span>' : ""}
            </button>`;
        }).join("");

        el.diffs.onclick = e => {
            const btn = e.target.closest(".cl-diff");
            if (btn) select_diff(btn.dataset.diff);
        };
    };

    const render_files = () => {
        if (!selected || !state_diff) {
            el.files.innerHTML = "";
            return;
        }

        const d = current_diff_info();
        const proxy = ChartSource.get_settings().proxy;
        const is_cached = cached_keys.has(current_key());

        const rows = [
            { name: "谱面 chart.json", url: ChartSource.chart_url(selected.id, state_diff, proxy), size: d ? d.size : null },
            { name: "音乐 music.ogg", url: ChartSource.resource_url("music", `${selected.id}.ogg`, proxy), size: null },
            { name: "曲绘 illustration.png", url: ChartSource.resource_url("illustration", `${selected.id}.png`, proxy), size: null }
        ];

        el.files.innerHTML = rows.map(r => `
            <div class="cl-file">
                <span class="cl-file-name">${r.name}</span>
                <span class="cl-file-size">${r.size ? ChartCache.format_bytes(r.size) : "—"}</span>
            </div>
        `).join("") + `
            <div class="cl-file-hint">
                ${is_cached
                    ? "这个难度已在缓存里，点「用缓存开始」可以直接离线游玩。"
                    : "下载时会一并存入浏览器缓存（谱面 + 音乐 + 曲绘），之后离线也能玩。"}
            </div>
        `;

        el.btn_play_cached.disabled = !is_cached;
        el.btn_delete_one.disabled = !is_cached;
        el.btn_download.disabled = busy;
        el.btn_download.textContent = is_cached ? "重新下载" : "下载并开始";
    };

    // ---------- 下载 / 使用 ----------
    const set_progress = (ratio, text) => {
        el.progress.classList.remove("hidden");
        el.progress_fill.style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + "%";
        el.progress_text.textContent = text || "";
    };

    const hide_progress = () => el.progress.classList.add("hidden");

    const download_selected = async () => {
        if (!selected || !state_diff || busy) return;

        busy = true;
        el.btn_download.disabled = true;

        try {
            set_progress(0, "准备下载…");

            const { record, zip_name } = await ChartSource.download_to_cache(selected, state_diff, (done, total, label) => {
                set_progress(done / total, `${label}（${done}/${total}）`);
            });

            set_progress(1, `已下载 ${zip_name} · ${ChartCache.format_bytes(record.bytes)}`);
            toast(`已保存到下载目录：${zip_name}`);

            await refresh_cache_index();
            render_diffs();
            render_files();

            // 直接交给主界面并开始
            const imported = ChartCache.to_imported(record);

            if (imported) use_imported(imported);
        } catch (e) {
            console.error(e);
            set_progress(0, "失败");
            toast(e && e.message ? e.message : "下载失败", true);
        } finally {
            busy = false;
            el.btn_download.disabled = false;
            setTimeout(hide_progress, 1200);
        }
    };

    const play_cached = async () => {
        if (!selected || !state_diff) return;

        const record = await ChartCache.get(selected.id, state_diff);

        if (!record) {
            toast("缓存里没有这个难度", true);
            return;
        }

        const imported = ChartCache.to_imported(record);

        if (imported) use_imported(imported);
    };

    const delete_selected = async () => {
        if (!selected || !state_diff) return;

        await ChartCache.remove(selected.id, state_diff);
        await refresh_cache_index();
        render_diffs();
        rerender_song_list();
        render_files();
        toast(`已删除 ${selected.name} ${state_diff} 的缓存`);
    };

    const rerender_song_list = () => {
        if (songs.length === 0) return;
        render_song_list();
    };

    // 交给 main.js：设置 imported_chart 并触发重新加载 + 开始
    const use_imported = imported => {
        const api = global.phigros_import;

        if (!api) {
            toast("主程序接口未就绪，无法加载谱面", true);
            return;
        }

        api(imported);
        close();
    };

    // ---------- 缓存面板 ----------
    const refresh_cache_index = async () => {
        cached_records = await ChartCache.list();
        cached_keys = new Set(cached_records.map(r => r.key));

        const bytes = cached_records.reduce((s, r) => s + (r.bytes || 0), 0);

        el.cache_stat.textContent = `${cached_records.length} 首 · ${ChartCache.format_bytes(bytes)}`;

        const quota = await ChartCache.quota();

        if (quota && quota.quota) {
            el.cache_stat.textContent += `（浏览器占用 ${ChartCache.format_bytes(quota.usage)} / ${ChartCache.format_bytes(quota.quota)}）`;
        }

        el.cache_list.innerHTML = cached_records.length === 0
            ? '<div class="cl-cache-empty">还没有缓存任何谱面</div>'
            : cached_records.map(r => `
                <div class="cl-cache-item">
                    <div class="cl-cache-main">
                        <span class="cl-cache-name">${esc(r.title || r.songId)}</span>
                        <span class="cl-cache-tag" style="color:${diff_color(r.difficulty)}">${esc(r.difficulty)}</span>
                        <span class="cl-cache-lv">${esc(r.level || "")}</span>
                    </div>
                    <div class="cl-cache-sub">
                        ${ChartCache.format_bytes(r.bytes)} · ${new Date(r.savedAt).toLocaleDateString()}
                    </div>
                    <div class="cl-cache-btns">
                        <button class="cl-mini" data-use="${esc(r.key)}">使用</button>
                        <button class="cl-mini cl-danger" data-del="${esc(r.key)}">删除</button>
                    </div>
                </div>
            `).join("");

        // 缓存条目的「使用 / 删除」
        el.cache_list.onclick = async e => {
            const use_btn = e.target.closest("[data-use]");
            const del_btn = e.target.closest("[data-del]");

            if (use_btn) {
                const record = cached_records.find(r => r.key === use_btn.dataset.use);
                const imported = record && ChartCache.to_imported(record);

                if (imported) use_imported(imported);
                else toast("这条缓存已损坏，建议删除", true);
                return;
            }

            if (del_btn) {
                const key = del_btn.dataset.del;

                await ChartCache.remove(...key.split("|"));
                await refresh_cache_index();

                if (selected) {
                    rerender_song_list();
                    render_diffs();
                    render_files();
                }

                toast("已删除该缓存");
            }
        };
    };

    const clear_all = async () => {
        if (!confirm("清除所有已缓存的谱面？（不会影响 res/chart 内置谱面）")) return;

        await ChartCache.clear();
        await refresh_cache_index();
        render_song_list();
        render_diffs();
        render_files();
        toast("缓存已全部清除");
    };

    // ---------- 设置 ----------
    const open_settings = () => {
        const s = ChartSource.get_settings();

        el.token.value = s.githubToken || "";

        el.proxies.innerHTML = ChartSource.PROXIES.map(p => `
            <label class="cl-proxy${p.id === s.proxy ? " active" : ""}">
                <input type="radio" name="cl-proxy" value="${p.id}" ${p.id === s.proxy ? "checked" : ""}>
                <span class="cl-proxy-label">${esc(p.label)}</span>
                <span class="cl-proxy-hint">${esc(p.hint)}</span>
            </label>
        `).join("");

        el.modal.classList.remove("hidden");
    };

    const save_settings_from_modal = async () => {
        const picked = el.proxies.querySelector('input[name="cl-proxy"]:checked');

        ChartSource.save_settings({
            proxy: picked ? picked.value : "jsdelivr",
            githubToken: el.token.value.trim()
        });

        el.modal.classList.add("hidden");
        toast("设置已保存，正在重新加载列表");

        songs = [];
        await load_songs(true);
    };

    // ---------- 打开 / 关闭 ----------
    const open = async () => {
        build();

        root.classList.remove("hidden");
        global.__chart_list_open = true;

        await refresh_cache_index();
        render_sortbar();
        rerender_song_list();
        render_detail();
        render_diffs();
        render_files();

        // 每次打开都从列表页开始（手机端）
        show_list_view();

        if (songs.length === 0) load_songs();
    };

    const close = () => {
        if (!root) return;

        root.classList.add("hidden");
        global.__chart_list_open = false;

        show_list_view();

        // 回到主界面
        const start = document.querySelector("#start-screen");
        if (start) start.classList.remove("hidden");
    };

    global.ChartListPage = { open, close };

    // 供 main.js 主动打开（主界面按钮）
    global.open_chart_list = open;
})(window);
