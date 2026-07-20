const form = document.getElementById("downloadForm");
const urlInput = document.getElementById("url");
const submitBtn = document.getElementById("submitBtn");
const result = document.getElementById("result");
const resultText = document.getElementById("resultText");
const resultLink = document.getElementById("resultLink");

function setLoading(loading) {
    submitBtn.classList.toggle("loading", loading);
    submitBtn.disabled = loading;
    urlInput.disabled = loading;
}

function showResult(message, { success = false, file = null } = {}) {
    result.hidden = false;
    result.classList.toggle("is-success", success);
    result.classList.toggle("is-error", !success);
    resultText.textContent = message;

    if (file) {
        resultLink.hidden = false;
        resultLink.href = "/" + file.replace(/^\/+/, "");
    } else {
        resultLink.hidden = true;
    }
}

form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const url = urlInput.value.trim();
    if (!url) {
        showResult("URL을 입력해 주세요.", { success: false });
        return;
    }

    setLoading(true);
    showResult("다운로드를 시작하는 중...", { success: true });

    try {
        const res = await fetch("/download", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url })
        });

        const data = await res.json();

        if (res.ok) {
            showResult(data.message || "다운로드 완료", { success: true, file: data.file });
        } else {
            showResult(data.message || "다운로드 실패", { success: false });
        }
    } catch (err) {
        showResult("서버에 연결할 수 없습니다.", { success: false });
    } finally {
        setLoading(false);
    }
});
