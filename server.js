const express = require("express");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = 3000;
const DOWNLOAD_DIR = path.join(__dirname, "downloads");

// downloads 폴더 보장
if (!fs.existsSync(DOWNLOAD_DIR)) {
    fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
}

app.use(express.json());
app.use(express.static("public"));
app.use("/downloads", express.static("downloads"));

// 셸 메타문자 차단용 정규식
const UNSAFE_CHARS = /[;&|`$<>(){}\[\]\\'"]/;

function validateUrl(raw) {
    if (typeof raw !== "string" || raw.trim().length === 0) {
        return { ok: false, message: "URL을 입력해 주세요." };
    }
    const url = raw.trim();
    if (url.length > 2048) {
        return { ok: false, message: "URL이 너무 깁니다." };
    }
    if (UNSAFE_CHARS.test(url)) {
        return { ok: false, message: "허용되지 않는 문자가 포함되어 있습니다." };
    }
    if (!/^https?:\/\/.+/i.test(url)) {
        return { ok: false, message: "올바른 http(s) URL이 아닙니다." };
    }
    return { ok: true, url };
}

function buildArgs(url, fileName) {
    const out = `downloads/${fileName}.%(ext)s`;

    if (url.includes("youtube.com") || url.includes("youtu.be")) {
        return [
            "-f", "bestvideo+bestaudio/best",
            "--recode-video", "mp4",
            "--js-runtimes", "node",
            "-o", out,
            url
        ];
    }
    if (url.includes("chzzk") || url.includes("soop")) {
        return ["-N", "8", "-o", out, url];
    }
    return ["-o", out, url];
}

app.post("/download", (req, res) => {
    const result = validateUrl(req.body && req.body.url);
    if (!result.ok) {
        return res.status(400).json({ message: result.message });
    }

    const fileName = "video_" + Date.now();
    const args = buildArgs(result.url, fileName);

    // spawn + 인자 배열: 셸을 거치지 않아 명령어 주입을 차단
    const proc = spawn("yt-dlp", args);

    let stderr = "";
    proc.stderr.on("data", (chunk) => {
        stderr += chunk.toString();
    });

    proc.on("error", (err) => {
        console.error("yt-dlp 실행 실패:", err.message);
        if (!res.headersSent) {
            res.status(500).json({ message: "yt-dlp를 실행할 수 없습니다. 설치 여부를 확인해 주세요." });
        }
    });

    proc.on("close", (code) => {
        if (res.headersSent) return;
        if (code !== 0) {
            console.error(stderr);
            return res.status(500).json({ message: "다운로드 실패" });
        }
        res.json({
            message: "다운로드 완료",
            file: `downloads/${fileName}.mp4`
        });
    });
});

app.listen(PORT, () => {
    console.log(`Server running http://localhost:${PORT}`);
});
