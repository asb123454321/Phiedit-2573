// ============================================================
// 谱面缓存（IndexedDB）
//   - 只存「下载到的原始文件」，不做任何格式转换，转换仍交给 main.js 里的导入逻辑
//   - 结构：一条记录 = 一首歌的一个难度
//       { key: "songId|difficulty", songId, difficulty, level, title, artist,
//         charter, bytes, savedAt, files: { chart: Blob, music: Blob, image: Blob } }
//   - 清理：清空全部 / 单曲删除，由用户手动触发（主界面「清理缓存」或列表页按钮）
//   - 本模块不依赖 main.js，可被独立加载
// ============================================================
(function (global) {
    "use strict";

    const DB_NAME = "phigros_chart_cache";
    const DB_VERSION = 1;
    const STORE = "charts";

    let db_promise = null;

    const open_db = () => {
        if (db_promise) return db_promise;

        db_promise = new Promise((resolve, reject) => {
            if (!global.indexedDB) {
                reject(new Error("当前环境不支持 IndexedDB，无法缓存谱面"));
                return;
            }

            const req = indexedDB.open(DB_NAME, DB_VERSION);

            req.onupgradeneeded = () => {
                const db = req.result;

                if (!db.objectStoreNames.contains(STORE)) {
                    const store = db.createObjectStore(STORE, { keyPath: "key" });
                    store.createIndex("songId", "songId", { unique: false });
                    store.createIndex("savedAt", "savedAt", { unique: false });
                }
            };

            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error("打开缓存数据库失败"));
        });

        return db_promise;
    };

    const with_store = async (mode, fn) => {
        const db = await open_db();

        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE, mode);
            const store = tx.objectStore(STORE);
            let result;

            try {
                result = fn(store);
            } catch (e) {
                reject(e);
                return;
            }

            tx.oncomplete = () => resolve(result && result.__req ? result.__req.result : result);
            tx.onerror = () => reject(tx.error || new Error("缓存数据库操作失败"));
            tx.onabort = () => reject(tx.error || new Error("缓存操作被中断"));
        });
    };

    const wrap = req => ({ __req: req });

    const make_key = (songId, difficulty) => `${songId}|${difficulty}`;

    // ---- 写入：一首歌一个难度 ----
    // entry.files 里只放实际拿到的 Blob（chart 必须有；music / image 可能没有）
    const put = async entry => {
        const record = {
            key: make_key(entry.songId, entry.difficulty),
            songId: entry.songId,
            difficulty: entry.difficulty,
            level: entry.level ?? "",
            title: entry.title ?? "",
            artist: entry.artist ?? "",
            charter: entry.charter ?? "",
            savedAt: Date.now(),
            bytes: 0,
            files: {}
        };

        for (const [name, blob] of Object.entries(entry.files ?? {})) {
            if (!blob) continue;
            record.files[name] = blob;
            record.bytes += blob.size || 0;
        }

        await with_store("readwrite", store => wrap(store.put(record)));

        return record;
    };

    const get = async (songId, difficulty) => {
        const key = make_key(songId, difficulty);

        return with_store("readonly", store => wrap(store.get(key)));
    };

    const has = async (songId, difficulty) => !!(await get(songId, difficulty));

    const list = async () => {
        const all = await with_store("readonly", store => wrap(store.getAll()));

        // 新的排前面
        return (all || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    };

    const remove = async (songId, difficulty) => {
        const key = make_key(songId, difficulty);

        await with_store("readwrite", store => wrap(store.delete(key)));
    };

    const clear = async () => {
        await with_store("readwrite", store => wrap(store.clear()));
    };

    // { count, bytes }
    const stats = async () => {
        const all = (await list()) || [];

        return {
            count: all.length,
            bytes: all.reduce((sum, r) => sum + (r.bytes || 0), 0)
        };
    };

    // ---- 从一条缓存记录还原成 main.js 的 imported_chart 结构 ----
    // label 给主界面状态栏用；blob_urls 需要调用方在换谱面时 revoke
    const to_imported = record => {
        if (!record || !record.files || !record.files.chart) return null;

        const music_url = record.files.music ? URL.createObjectURL(record.files.music) : "";
        const image_url = record.files.image ? URL.createObjectURL(record.files.image) : "";

        return {
            __from_cache: record,
            chart_text: null,
            chart_blob: record.files.chart,
            music_url,
            image_url,
            info: {
                name: record.title || record.songId,
                level: record.level || record.difficulty || ""
            },
            label: `${record.title || record.songId}${record.level ? " / " + record.level : ""}`
        };
    };

    // 导航器 API 可用时给个更准确的估算
    const quota = async () => {
        try {
            if (navigator.storage && navigator.storage.estimate) {
                const est = await navigator.storage.estimate();
                return { usage: est.usage || 0, quota: est.quota || 0 };
            }
        } catch (e) {}

        return null;
    };

    const format_bytes = bytes => {
        const n = Number(bytes) || 0;

        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
        if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";

        return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
    };

    global.ChartCache = {
        // 存的是「原始文件」，主界面判断类型时不要用它
        put,
        get,
        has,
        list,
        remove,
        clear,
        stats,
        to_imported,
        quota,
        format_bytes,
        make_key
    };
})(window);
