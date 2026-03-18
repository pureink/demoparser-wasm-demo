importScripts('./pkg/demoparser2.js');

const { parseEvents, parseHeader } = wasm_bindgen;

// 高光时刻检测的时间窗口（秒）
const MULTI_KILL_TIME_WINDOW = 20;

async function run_in_worker() {
    await wasm_bindgen('./pkg/demoparser2_bg.wasm');
    console.log("Worker: WASM 加载完成，开始解析 Demo");
}

run_in_worker();

onmessage = async function(e) {
    try {
        // 解析比赛头信息
        let header = null;
        try {
            header = parseHeader(e.data.fileBytes);
        } catch (err) {
            console.warn("无法解析 header:", err);
        }
        
        // 解析 player_death 事件
        const events = parseEvents(
            e.data.fileBytes,
            ["player_death"],
            ["X", "Y", "Z"], // 玩家位置属性
            null
        );
        
        // 检测高光时刻
        const highlights = detectHighlights(events);
        
        postMessage({
            header,
            events,
            highlights
        });
    } catch (error) {
        console.error("解析错误:", error);
        postMessage({
            header: null,
            events: [],
            highlights: [],
            error: error.message
        });
    }
};

function detectHighlights(events) {
    const highlights = [];
    
    if (!events || !events.player_death || events.player_death.length === 0) {
        return highlights;
    }
    
    const deathEvents = events.player_death;
    
    // 按攻击者分组击杀事件
    const killsByAttacker = {};
    
    for (const event of deathEvents) {
        const attackerSteamId = event.attacker_steamid;
        const attackerName = event.attacker_name;
        
        // 跳过自杀或无攻击者的情况
        if (!attackerSteamId || attackerSteamId === event.user_steamid) {
            continue;
        }
        
        if (!killsByAttacker[attackerSteamId]) {
            killsByAttacker[attackerSteamId] = {
                steamId: attackerSteamId,
                name: attackerName,
                kills: []
            };
        }
        
        killsByAttacker[attackerSteamId].kills.push({
            tick: event.tick,
            time: event.time || (event.tick / 64), // 假设 64 tick/s，如果没有时间信息
            victim: event.user_name,
            victimSteamId: event.user_steamid,
            weapon: event.weapon || '未知武器',
            headshot: event.headshot === true || event.headshot === 1
        });
    }
    
    // 对每个玩家检测连杀
    for (const steamId in killsByAttacker) {
        const playerData = killsByAttacker[steamId];
        const kills = playerData.kills;
        
        // 按时间排序
        kills.sort((a, b) => a.time - b.time);
        
        // 滑动窗口检测连杀
        let i = 0;
        while (i < kills.length) {
            const windowKills = [kills[i]];
            let j = i + 1;
            
            // 收集时间窗口内的所有击杀
            while (j < kills.length && (kills[j].time - kills[i].time) <= MULTI_KILL_TIME_WINDOW) {
                windowKills.push(kills[j]);
                j++;
            }
            
            // 检查是否达到三杀及以上
            if (windowKills.length >= 3) {
                // 找到最大连杀数（可能是4杀或5杀）
                let maxKills = windowKills;
                
                // 限制最多5杀（ACE）
                if (maxKills.length > 5) {
                    maxKills = windowKills.slice(0, 5);
                }
                
                const headshots = maxKills.filter(k => k.headshot).length;
                
                highlights.push({
                    playerName: playerData.name,
                    steamId: playerData.steamId,
                    killCount: maxKills.length,
                    startTime: maxKills[0].time,
                    endTime: maxKills[maxKills.length - 1].time,
                    startTick: maxKills[0].tick,
                    endTick: maxKills[maxKills.length - 1].tick,
                    headshots: headshots,
                    kills: maxKills.map(k => ({
                        time: k.time,
                        tick: k.tick,
                        victim: k.victim,
                        weapon: k.weapon,
                        headshot: k.headshot
                    }))
                });
                
                // 跳过已处理的击杀
                i = j;
            } else {
                i++;
            }
        }
    }
    
    // 按时间排序高光时刻
    highlights.sort((a, b) => a.startTime - b.startTime);
    
    return highlights;
}
