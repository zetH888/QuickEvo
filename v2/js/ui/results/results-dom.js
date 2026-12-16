export function updateResultsCountInfoDom(resultsInfoEl, { matchedCount = 0, loadedFileCount = 0 } = {}) {
    if (!resultsInfoEl) return;
    const a = Number.isFinite(matchedCount) ? matchedCount : 0;
    const b = Number.isFinite(loadedFileCount) ? loadedFileCount : 0;
    resultsInfoEl.innerHTML = `Trasy: ${a} / ${b}`;
}
