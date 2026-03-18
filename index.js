// CS2 高光时刻解析器
// 检测三杀、四杀、五杀等高光时刻

// 高光时刻检测的时间窗口（秒）
const MULTI_KILL_TIME_WINDOW = 20;

// 存储解析结果
let allHighlights = [];

async function run_wasm() {
    await wasm_bindgen('./pkg/demoparser2_bg.wasm');
    
    const myWorker = new Worker('./worker.js');
    const fileInput = document.getElementById("file_picker");
    const uploadLabel = document.querySelector(".upload-label");
    const loadingEl = document.getElementById("loading");
    const resultsEl = document.getElementById("results");
    const noHighlightsEl = document.getElementById("no-highlights");
    
    // 拖拽上传支持
    uploadLabel.addEventListener("dragover", (e) => {
        e.preventDefault();
        uploadLabel.style.borderColor = "var(--accent-orange)";
        uploadLabel.style.backgroundColor = "var(--bg-tertiary)";
    });
    
    uploadLabel.addEventListener("dragleave", (e) => {
        e.preventDefault();
        uploadLabel.style.borderColor = "";
        uploadLabel.style.backgroundColor = "";
    });
    
    uploadLabel.addEventListener("drop", (e) => {
        e.preventDefault();
        uploadLabel.style.borderColor = "";
        uploadLabel.style.backgroundColor = "";
        
        const files = e.dataTransfer.files;
        if (files.length > 0 && files[0].name.endsWith('.dem')) {
            processFile(files[0]);
        }
    });
    
    fileInput.addEventListener("change", function() {
        if (this.files.length > 0) {
            processFile(this.files[0]);
        }
    });
    
    function processFile(file) {
        // 显示加载状态
        loadingEl.classList.remove("hidden");
        resultsEl.classList.add("hidden");
        noHighlightsEl.classList.add("hidden");
        
        const reader = new FileReader();
        reader.onload = function(event) {
            const uint8Array = new Uint8Array(event.target.result);
            myWorker.postMessage({ fileBytes: uint8Array, fileName: file.name });
        };
        reader.readAsArrayBuffer(file);
    }
    
    myWorker.onmessage = function(e) {
        loadingEl.classList.add("hidden");
        
        const { header, events, highlights } = e.data;
        allHighlights = highlights;
        
        if (highlights.length > 0) {
            resultsEl.classList.remove("hidden");
            renderMatchInfo(header);
            renderStats(highlights);
            renderHighlights(highlights);
            setupFilters();
        } else {
            noHighlightsEl.classList.remove("hidden");
        }
    };
}

function renderMatchInfo(header) {
    const matchInfoEl = document.getElementById("match-info");
    
    if (!header) {
        matchInfoEl.innerHTML = `
            <h3>比赛信息</h3>
            <p style="color: var(--text-secondary);">无法获取比赛信息</p>
        `;
        return;
    }
    
    matchInfoEl.innerHTML = `
        <h3>比赛信息</h3>
        <div class="match-details">
            <div class="match-detail-item">
                <span class="label">地图</span>
                <span class="value">${header.map_name || '未知'}</span>
            </div>
            <div class="match-detail-item">
                <span class="label">服务器</span>
                <span class="value">${header.server_name || '未知'}</span>
            </div>
            <div class="match-detail-item">
                <span class="label">比赛时长</span>
                <span class="value">${formatDuration(header.playback_time) || '未知'}</span>
            </div>
            <div class="match-detail-item">
                <span class="label">Tick Rate</span>
                <span class="value">${header.playback_ticks ? Math.round(header.playback_ticks / header.playback_time) : '未知'}</span>
            </div>
        </div>
    `;
}

function renderStats(highlights) {
    const statsEl = document.getElementById("stats-summary");
    
    const tripleKills = highlights.filter(h => h.killCount === 3).length;
    const quadraKills = highlights.filter(h => h.killCount === 4).length;
    const aceKills = highlights.filter(h => h.killCount === 5).length;
    
    statsEl.innerHTML = `
        <div class="stat-card triple">
            <div class="stat-number">${tripleKills}</div>
            <div class="stat-label">三杀</div>
        </div>
        <div class="stat-card quadra">
            <div class="stat-number">${quadraKills}</div>
            <div class="stat-label">四杀</div>
        </div>
        <div class="stat-card ace">
            <div class="stat-number">${aceKills}</div>
            <div class="stat-label">五杀 (ACE)</div>
        </div>
    `;
}

function renderHighlights(highlights, filter = 'all') {
    const listEl = document.getElementById("highlights-list");
    
    let filteredHighlights = highlights;
    if (filter !== 'all') {
        filteredHighlights = highlights.filter(h => h.killCount === parseInt(filter));
    }
    
    if (filteredHighlights.length === 0) {
        listEl.innerHTML = `<p style="color: var(--text-secondary); text-align: center; padding: 2rem;">没有符合条件的高光时刻</p>`;
        return;
    }
    
    listEl.innerHTML = filteredHighlights.map((highlight, index) => {
        const typeClass = highlight.killCount === 5 ? 'ace' : 
                         highlight.killCount === 4 ? 'quadra-kill' : 'triple-kill';
        const badgeClass = highlight.killCount === 5 ? 'ace' : 
                          highlight.killCount === 4 ? 'quadra' : 'triple';
        const typeName = highlight.killCount === 5 ? '五杀 (ACE)' : 
                        highlight.killCount === 4 ? '四杀' : '三杀';
        
        return `
            <div class="highlight-card ${typeClass}" data-kill-count="${highlight.killCount}">
                <div class="highlight-header">
                    <div class="highlight-player">
                        <span class="player-name">${escapeHtml(highlight.playerName)}</span>
                        <span class="player-steamid">${highlight.steamId}</span>
                    </div>
                    <span class="highlight-badge ${badgeClass}">${typeName}</span>
                </div>
                <div class="highlight-details">
                    <div class="detail-item">
                        <span class="label">开始时间</span>
                        <span class="value">${formatTime(highlight.startTime)}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">结束时间</span>
                        <span class="value">${formatTime(highlight.endTime)}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">持续时间</span>
                        <span class="value">${(highlight.endTime - highlight.startTime).toFixed(1)} 秒</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">开始 Tick</span>
                        <span class="value">${highlight.startTick}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">结束 Tick</span>
                        <span class="value">${highlight.endTick}</span>
                    </div>
                    <div class="detail-item">
                        <span class="label">爆头数</span>
                        <span class="value">${highlight.headshots} / ${highlight.killCount}</span>
                    </div>
                </div>
                <div class="kills-timeline">
                    <h4>击杀详情</h4>
                    ${highlight.kills.map(kill => `
                        <div class="kill-item">
                            <span class="kill-time">${formatTime(kill.time)}</span>
                            <span>击杀 <strong>${escapeHtml(kill.victim)}</strong></span>
                            <span class="kill-weapon">[${kill.weapon}]</span>
                            ${kill.headshot ? '<span class="headshot">爆头</span>' : ''}
                        </div>
                    `).join('')}
                </div>
            </div>
        `;
    }).join('');
}

function setupFilters() {
    const filterBtns = document.querySelectorAll('.filter-btn');
    
    filterBtns.forEach(btn => {
        btn.addEventListener('click', function() {
            filterBtns.forEach(b => b.classList.remove('active'));
            this.classList.add('active');
            
            const filter = this.dataset.filter;
            renderHighlights(allHighlights, filter);
        });
    });
}

function formatTime(seconds) {
    if (seconds === undefined || seconds === null) return '--:--';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function formatDuration(seconds) {
    if (!seconds) return null;
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins} 分 ${secs} 秒`;
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

run_wasm();
