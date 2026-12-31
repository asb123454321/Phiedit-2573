<!-- Copyright © 2025 程序小袁_2573. All rights reserved. -->
<!-- Licensed under MIT (https://opensource.org/licenses/MIT) -->

<template>
    <!-- 由于要使用 top-level-await，所以要用 Suspense -->
    <Suspense>
        <RouterView />
    </Suspense>

    <!--
        触屏设备的「进入横屏模式」遮罩（方案 A）。

        浏览器规定全屏必须由用户手势触发，无法自动进入，
        因此这里用一个全屏遮罩，用户点一下即可获得手势并进入全屏 + 横屏。
    -->
    <div
        v-if="showLandscapePrompt"
        class="landscape-gate"
    >
        <div class="landscape-gate-content">
            <div class="landscape-gate-icon">
                ⛶
            </div>
            <h1>进入横屏模式</h1>
            <p>编辑器在横屏下体验更好</p>
            <button
                class="landscape-gate-button"
                @click="enterLandscapeMode"
            >
                点击进入
            </button>
            <p class="landscape-gate-tip">
                若没有自动横屏，请打开手机系统的「自动旋转」并把手机横过来
            </p>
        </div>
    </div>
    <ElDialog v-model="isShow">
        <template #header>
            检查更新
        </template>
        <template #default>
            <!-- State-based content rendering -->
            <div
                v-if="updateState === UpdateState.CHECKING"
                class="update-dialog-content"
            >
                正在检查更新...
            </div>
            <div
                v-else-if="updateState === UpdateState.AVAILABLE"
                class="update-dialog-content"
            >
                <p>发现新版本：{{ updateInfo?.version }}</p>
                <p>更新日期：{{ updateInfo?.releaseDate }}</p>
                <br>
                <div>
                    更新内容：
                    <!-- eslint-disable-next-line vue/no-v-html -->
                    <pre v-html="safeReleaseNotes" />
                </div>
                <MyButton
                    type="success"
                    @click="downloadUpdate"
                >
                    立即下载
                </MyButton>
            </div>
            <div
                v-else-if="updateState === UpdateState.NOT_AVAILABLE"
                class="update-dialog-content"
            >
                <p>当前已是最新版本：{{ updateInfo?.version }}</p>
            </div>
            <div
                v-else-if="updateState === UpdateState.DOWNLOADING"
                class="update-dialog-content"
            >
                下载进度: {{ MathUtils.formatData(downloadProgress!.transferred) }} / {{
                    MathUtils.formatData(downloadProgress!.total) }}
                <ElProgress :percentage="Math.round(downloadProgress?.percent || 0)" />
            </div>
            <div
                v-else-if="updateState === UpdateState.DOWNLOADED"
                class="update-dialog-content"
            >
                下载完成！点击下方按钮退出软件，并开始安装。
                <MyButton
                    type="success"
                    @click="quitAndInstall"
                >
                    退出并安装
                </MyButton>
            </div>
            <div
                v-else-if="updateState === UpdateState.ERROR"
                class="update-dialog-content"
            >
                更新失败：
                <span v-if="error?.message.includes('net::ERR_CONNECTION_RESET')">
                    连接已中断，请检查你与 Github 的网络连接
                </span>
                <span v-else-if="error?.message.includes('net::ERR_CONNECTION_TIMED_OUT')">
                    连接超时，请检查你与 Github 的网络连接
                </span>
                <span v-else-if="error?.message.includes('net::ERR_INTERNET_DISCONNECTED')">
                    未连接到互联网
                </span>
                <p class="error-message">
                    {{ error?.message }}
                </p>
                <MyButton
                    type="primary"
                    @click="checkForUpdates()"
                >
                    点击重试
                </MyButton>
            </div>
        </template>
    </ElDialog>
</template>
<script setup lang="ts">
import { ElDialog, ElLoading, ElMessage, ElProgress } from "element-plus";
import { RouterView } from "vue-router";
import { computed, onMounted, provide, ref } from "vue";
import { UpdateInfo, ProgressInfo } from "electron-updater";
import MyButton from "./myElements/MyButton.vue";
import DOMPurify from "dompurify";
import { Replace } from "./tools/typeTools";
import MathUtils from "./tools/mathUtils";
import router from "./router";
defineOptions({
    name: "MainRoot"
});

let loadingInstance: ReturnType<typeof ElLoading.service> | null = null;
const isShow = ref(false);

const safeReleaseNotes = computed(() => {
    if (!updateInfo.value?.releaseNotes) return "";

    return DOMPurify.sanitize(updateInfo.value.releaseNotes);
});

function loadStart() {
    loadingInstance = ElLoading.service({
        lock: true,
        text: "加载中...",
        background: "rgba(255, 255, 255, 0.3)"
    });
}

function loadEnd() {
    loadingInstance?.close();
    loadingInstance = null;
}

provide("loadStart", loadStart);
provide("loadEnd", loadEnd);
provide("showUpdateDialog", showUpdateDialog);

enum UpdateState {
    IDLE = "idle",
    CHECKING = "checking",
    AVAILABLE = "available",
    NOT_AVAILABLE = "not-available",
    DOWNLOADING = "downloading",
    DOWNLOADED = "downloaded",
    ERROR = "error"
}

const updateState = ref<UpdateState>(UpdateState.IDLE);
const updateInfo = ref<Replace<UpdateInfo, "releaseNotes", string> | null>(null);
const downloadProgress = ref<ProgressInfo | null>(null);
const error = ref<Error | null>(null);

function showUpdateDialog() {
    if (!isShow.value) {
        isShow.value = true;
    }
}

function checkForUpdates() {
    window.electronAPI.checkForUpdates();
}

function downloadUpdate() {
    window.electronAPI.downloadUpdate();
}

function quitAndInstall() {
    window.electronAPI.quitAndInstall();
}

window.electronAPI.onUpdateChecking(() => {
    updateState.value = UpdateState.CHECKING;
});

window.electronAPI.onUpdateAvailable((info) => {
    updateState.value = UpdateState.AVAILABLE;
    updateInfo.value = info;
    showUpdateDialog();
});

window.electronAPI.onUpdateNotAvailable((info) => {
    updateState.value = UpdateState.NOT_AVAILABLE;
    updateInfo.value = info;
});

window.electronAPI.onUpdateDownloadProgress((progress) => {
    updateState.value = UpdateState.DOWNLOADING;
    downloadProgress.value = progress;
    showUpdateDialog();
});

window.electronAPI.onUpdateDownloaded((info) => {
    updateState.value = UpdateState.DOWNLOADED;
    updateInfo.value = info;
    showUpdateDialog();
});

window.electronAPI.onUpdateError((err) => {
    updateState.value = UpdateState.ERROR;
    error.value = err;
    console.error(err);
});

router.afterEach(() => {
    ElMessage.closeAll();
});

/* --------------------------------------------------------------------------
 * 触屏设备的全屏 + 横屏（方案 A：点击遮罩进入）
 *
 * 浏览器的硬性限制：
 *  1. requestFullscreen() 必须由「用户手势」触发，无法自动调用；
 *  2. screen.orientation.lock() 需要先处于全屏状态；
 *  3. Firefox 安卓 / iOS Safari 不支持方向锁定。
 *
 * 因此这里用一个全屏遮罩，用户点击「点击进入」即获得手势，
 * 随即进入全屏并尝试锁定横屏。不支持的浏览器会退化为
 * 「全屏 + 提示用户把手机横过来」，不错误、不白屏。
 * -------------------------------------------------------------------------- */

/** 是否触屏设备 */
const isTouchDevice = "ontouchstart" in window || navigator.maxTouchPoints > 0;

/** 是否显示「进入横屏模式」遮罩 */
const showLandscapePrompt = ref(false);

/** 浏览器是否支持锁定屏幕方向 */
const supportsOrientationLock = (() => {
    const orientation = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
    };
    return typeof orientation?.lock === "function";
})();

/** 尝试锁定横屏，返回是否成功 */
async function lockLandscapeOrientation(): Promise<boolean> {
    if (!supportsOrientationLock) return false;

    try {
        const orientation = screen.orientation as ScreenOrientation & {
            lock: (o: string) => Promise<void>;
        };
        await orientation.lock("landscape");
        return true;
    }
    catch {
        return false;
    }
}

/** 尝试进入全屏，返回是否成功 */
async function enterAppFullscreen(): Promise<boolean> {
    if (document.fullscreenElement) return true;

    const targets: (HTMLElement | null)[] = [
        document.documentElement,
        document.body,
        document.getElementById("app")
    ];

    for (const target of targets) {
        if (!target) continue;
        try {
            await target.requestFullscreen();
            return true;
        }
        catch {
            // 继续尝试下一个目标
        }
    }
    return false;
}

/**
 * 用户点击「点击进入」：
 * 本次调用处于用户手势上下文，可以正常请求全屏与方向锁定。
 */
async function enterLandscapeMode() {
    showLandscapePrompt.value = false;

    const fullscreenOk = await enterAppFullscreen();
    const landscapeOk = await lockLandscapeOrientation();

    if (!fullscreenOk) {
        ElMessage.warning("全屏被浏览器拒绝，可继续使用，或手动全屏");
    }
    else if (!landscapeOk) {
        // 多数是浏览器不支持方向锁定（如 Firefox 安卓）
        ElMessage.info("已全屏，请开启系统「自动旋转」并把手机横过来");
    }

    // 记住用户已经点过，本次会话不再弹窗
    try {
        sessionStorage.setItem("phiedit-landscape-entered", "1");
    }
    catch {
        // 隐私模式可能禁用 sessionStorage，忽略
    }
}

onMounted(() => {
    if (!isTouchDevice) return;

    // 已经进入过（全屏中），不再打扰
    if (document.fullscreenElement) return;

    let enteredBefore = false;
    try {
        enteredBefore = sessionStorage.getItem("phiedit-landscape-entered") === "1";
    }
    catch {
        enteredBefore = false;
    }

    if (enteredBefore) return;

    // 竖屏且触屏才提示（已经是横屏就不用打扰）
    const isPortrait = window.matchMedia("(orientation: portrait)").matches;
    if (isPortrait) {
        showLandscapePrompt.value = true;
    }

    // 用户退出全屏后，下次回到竖屏时重新提示
    document.addEventListener("fullscreenchange", () => {
        if (!document.fullscreenElement) {
            try {
                sessionStorage.removeItem("phiedit-landscape-entered");
            }
            catch {
                // 忽略
            }
        }
    });
});
</script>
<style scoped>
.update-dialog-content {
    display: flex;
    flex-direction: column;
}

/* 「进入横屏模式」全屏遮罩 */
.landscape-gate {
    position: fixed;
    inset: 0;
    z-index: 99999;
    display: flex;
    align-items: center;
    justify-content: center;
    background: radial-gradient(circle at center, #23262e 0%, #12141a 100%);
    color: #fff;
    user-select: none;
    touch-action: manipulation;
}

.landscape-gate-content {
    text-align: center;
    padding: 24px;
    max-width: 520px;
}

.landscape-gate-icon {
    font-size: 72px;
    line-height: 1;
    margin-bottom: 16px;
    opacity: 0.9;
}

.landscape-gate-content h1 {
    margin: 0 0 8px;
    font-size: 30px;
    font-weight: 600;
    letter-spacing: 2px;
}

.landscape-gate-content p {
    margin: 0;
    font-size: 15px;
    color: #9aa0ac;
}

.landscape-gate-button {
    margin: 28px 0 20px;
    padding: 14px 56px;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: 4px;
    color: #fff;
    background: linear-gradient(135deg, #3a7afe, #2b5fd9);
    border: none;
    border-radius: 10px;
    cursor: pointer;
    box-shadow: 0 6px 24px rgba(58, 122, 254, 0.4);
    transition: transform 0.15s, box-shadow 0.15s;
}

.landscape-gate-button:active {
    transform: scale(0.96);
    box-shadow: 0 3px 12px rgba(58, 122, 254, 0.3);
}

.landscape-gate-tip {
    font-size: 13px !important;
    color: #6b7280 !important;
    line-height: 1.6;
}
</style>