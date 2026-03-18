"use client";

import { useState, useCallback, DragEvent, ChangeEvent } from "react";
import { Upload, Clock, Target, Crosshair, Trophy, User, Hash, Timer, Skull } from "lucide-react";

// 高光时刻类型定义
interface Kill {
  time: number;
  tick: number;
  victim: string;
  weapon: string;
  headshot: boolean;
}

interface Highlight {
  playerName: string;
  steamId: string;
  killCount: number;
  startTime: number;
  endTime: number;
  startTick: number;
  endTick: number;
  headshots: number;
  kills: Kill[];
}

interface MatchInfo {
  mapName: string;
  serverName: string;
  duration: number;
  tickRate: number;
}

// 高光时刻检测的时间窗口（秒）
const MULTI_KILL_TIME_WINDOW = 20;

export default function CS2HighlightPlatform() {
  const [isLoading, setIsLoading] = useState(false);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [matchInfo, setMatchInfo] = useState<MatchInfo | null>(null);
  const [filter, setFilter] = useState<"all" | "3" | "4" | "5">("all");
  const [isDragging, setIsDragging] = useState(false);
  const [hasResults, setHasResults] = useState(false);

  const formatTime = (seconds: number): string => {
    if (seconds === undefined || seconds === null) return "--:--";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const formatDuration = (seconds: number): string => {
    if (!seconds) return "未知";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins} 分 ${secs} 秒`;
  };

  const detectHighlights = (events: Record<string, Array<Record<string, unknown>>>): Highlight[] => {
    const detectedHighlights: Highlight[] = [];

    if (!events || !events.player_death || events.player_death.length === 0) {
      return detectedHighlights;
    }

    const deathEvents = events.player_death;

    // 按攻击者分组击杀事件
    const killsByAttacker: Record<string, { steamId: string; name: string; kills: Array<{ tick: number; time: number; victim: string; victimSteamId: string; weapon: string; headshot: boolean }> }> = {};

    for (const event of deathEvents) {
      const attackerSteamId = event.attacker_steamid as string;
      const attackerName = event.attacker_name as string;

      // 跳过自杀或无攻击者的情况
      if (!attackerSteamId || attackerSteamId === event.user_steamid) {
        continue;
      }

      if (!killsByAttacker[attackerSteamId]) {
        killsByAttacker[attackerSteamId] = {
          steamId: attackerSteamId,
          name: attackerName,
          kills: [],
        };
      }

      const tick = event.tick as number;
      killsByAttacker[attackerSteamId].kills.push({
        tick,
        time: (event.time as number) || tick / 64,
        victim: event.user_name as string,
        victimSteamId: event.user_steamid as string,
        weapon: (event.weapon as string) || "未知武器",
        headshot: event.headshot === true || event.headshot === 1,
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
        while (j < kills.length && kills[j].time - kills[i].time <= MULTI_KILL_TIME_WINDOW) {
          windowKills.push(kills[j]);
          j++;
        }

        // 检查是否达到三杀及以上
        if (windowKills.length >= 3) {
          // 限制最多5杀（ACE）
          const maxKills = windowKills.length > 5 ? windowKills.slice(0, 5) : windowKills;
          const headshots = maxKills.filter((k) => k.headshot).length;

          detectedHighlights.push({
            playerName: playerData.name,
            steamId: playerData.steamId,
            killCount: maxKills.length,
            startTime: maxKills[0].time,
            endTime: maxKills[maxKills.length - 1].time,
            startTick: maxKills[0].tick,
            endTick: maxKills[maxKills.length - 1].tick,
            headshots,
            kills: maxKills.map((k) => ({
              time: k.time,
              tick: k.tick,
              victim: k.victim,
              weapon: k.weapon,
              headshot: k.headshot,
            })),
          });

          // 跳过已处理的击杀
          i = j;
        } else {
          i++;
        }
      }
    }

    // 按时间排序高光时刻
    detectedHighlights.sort((a, b) => a.startTime - b.startTime);

    return detectedHighlights;
  };

  const processFile = useCallback(async (file: File) => {
    if (!file.name.endsWith(".dem")) {
      alert("请上传 .dem 格式的 CS2 Demo 文件");
      return;
    }

    setIsLoading(true);
    setHighlights([]);
    setMatchInfo(null);
    setHasResults(false);

    try {
      const arrayBuffer = await file.arrayBuffer();
      const bytes = new Uint8Array(arrayBuffer);

      // 加载 WASM 模块
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wasm = (window as any).wasm_bindgen;
      if (!wasm) {
        // 动态加载 wasm_bindgen 脚本
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = "/pkg/demoparser2.js";
          script.onload = () => resolve();
          script.onerror = reject;
          document.head.appendChild(script);
        });
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wasmBindgen = (window as any).wasm_bindgen;
      await wasmBindgen("/pkg/demoparser2_bg.wasm");

      const { parseHeader, parseEvents } = wasmBindgen;

      // 解析头信息
      let info: MatchInfo = {
        mapName: "未知",
        serverName: "未知",
        duration: 0,
        tickRate: 64,
      };

      try {
        const header = parseHeader(bytes);
        info = {
          mapName: header.map_name || "未知",
          serverName: header.server_name || "未知",
          duration: header.playback_time || 0,
          tickRate: header.playback_ticks && header.playback_time ? Math.round(header.playback_ticks / header.playback_time) : 64,
        };
      } catch {
        console.log("[v0] Header parse failed, using defaults");
      }

      setMatchInfo(info);

      // 解析击杀事件
      const events = parseEvents(bytes, ["player_death"], ["attacker_name", "attacker_steamid", "user_name", "user_steamid", "weapon", "headshot"], null);

      // 检测高光时刻
      const detectedHighlights = detectHighlights(events);
      setHighlights(detectedHighlights);
      setHasResults(true);
    } catch (error) {
      console.error("[v0] 解析错误:", error);
      alert("解析 Demo 文件时出错，请确保文件格式正确");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const handleDragOver = useCallback((e: DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const files = e.dataTransfer.files;
      if (files.length > 0) {
        processFile(files[0]);
      }
    },
    [processFile]
  );

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        processFile(files[0]);
      }
    },
    [processFile]
  );

  const filteredHighlights = filter === "all" ? highlights : highlights.filter((h) => h.killCount === parseInt(filter));

  const stats = {
    triple: highlights.filter((h) => h.killCount === 3).length,
    quadra: highlights.filter((h) => h.killCount === 4).length,
    ace: highlights.filter((h) => h.killCount === 5).length,
  };

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-white">
      <div className="max-w-6xl mx-auto px-4 py-8">
        {/* Header */}
        <header className="text-center mb-12">
          <h1 className="text-4xl font-bold bg-gradient-to-r from-orange-500 to-yellow-400 bg-clip-text text-transparent mb-2">CS2 高光时刻解析器</h1>
          <p className="text-gray-400 text-lg">上传 Demo 文件，自动检测三杀、四杀、五杀等精彩时刻</p>
        </header>

        {/* Upload Section */}
        <label
          htmlFor="file-upload"
          className={`block cursor-pointer mb-8 p-12 border-2 border-dashed rounded-xl transition-all ${
            isDragging ? "border-orange-500 bg-[#252525]" : "border-gray-700 bg-[#1a1a1a] hover:border-orange-500 hover:bg-[#252525]"
          }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="flex flex-col items-center justify-center gap-4">
            <Upload className="w-12 h-12 text-orange-500" />
            <span className="text-xl font-medium">点击或拖拽上传 CS2 Demo 文件</span>
            <span className="text-gray-400 text-sm">支持 .dem 格式文件</span>
          </div>
          <input type="file" id="file-upload" accept=".dem" className="hidden" onChange={handleFileChange} />
        </label>

        {/* Loading */}
        {isLoading && (
          <div className="flex flex-col items-center justify-center py-12">
            <div className="w-12 h-12 border-4 border-[#252525] border-t-orange-500 rounded-full animate-spin mb-4" />
            <p className="text-gray-400">正在解析 Demo 文件...</p>
          </div>
        )}

        {/* Results */}
        {hasResults && !isLoading && (
          <div className="space-y-8 animate-fade-in">
            {/* Match Info */}
            {matchInfo && (
              <div className="bg-[#1a1a1a] rounded-xl p-6 border border-gray-800">
                <h3 className="text-orange-500 font-semibold mb-4 flex items-center gap-2">
                  <Target className="w-5 h-5" />
                  比赛信息
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div>
                    <span className="text-gray-400 text-sm block mb-1">地图</span>
                    <span className="font-medium">{matchInfo.mapName}</span>
                  </div>
                  <div>
                    <span className="text-gray-400 text-sm block mb-1">服务器</span>
                    <span className="font-medium">{matchInfo.serverName}</span>
                  </div>
                  <div>
                    <span className="text-gray-400 text-sm block mb-1">比赛时长</span>
                    <span className="font-medium">{formatDuration(matchInfo.duration)}</span>
                  </div>
                  <div>
                    <span className="text-gray-400 text-sm block mb-1">Tick Rate</span>
                    <span className="font-medium">{matchInfo.tickRate}</span>
                  </div>
                </div>
              </div>
            )}

            {/* Stats Summary */}
            <div className="grid grid-cols-3 gap-4">
              <div className="bg-[#1a1a1a] rounded-xl p-6 border border-green-500/30 text-center hover:-translate-y-1 transition-transform">
                <div className="text-4xl font-bold text-green-400 mb-1">{stats.triple}</div>
                <div className="text-gray-400">三杀</div>
              </div>
              <div className="bg-[#1a1a1a] rounded-xl p-6 border border-orange-500/30 text-center hover:-translate-y-1 transition-transform">
                <div className="text-4xl font-bold text-orange-500 mb-1">{stats.quadra}</div>
                <div className="text-gray-400">四杀</div>
              </div>
              <div className="bg-[#1a1a1a] rounded-xl p-6 border border-yellow-400/30 text-center hover:-translate-y-1 transition-transform">
                <div className="text-4xl font-bold text-yellow-400 mb-1">{stats.ace}</div>
                <div className="text-gray-400">五杀 (ACE)</div>
              </div>
            </div>

            {/* Highlights */}
            <div>
              <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
                <Trophy className="w-5 h-5 text-yellow-400" />
                高光时刻
              </h2>

              {/* Filter Tabs */}
              <div className="flex gap-2 mb-6 flex-wrap">
                {(["all", "3", "4", "5"] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${filter === f ? "bg-orange-500 text-white" : "bg-[#1a1a1a] text-gray-300 border border-gray-700 hover:border-orange-500"}`}
                  >
                    {f === "all" ? "全部" : f === "3" ? "三杀" : f === "4" ? "四杀" : "五杀 (ACE)"}
                  </button>
                ))}
              </div>

              {/* Highlights List */}
              {filteredHighlights.length === 0 ? (
                <div className="bg-[#1a1a1a] rounded-xl p-8 text-center text-gray-400">没有符合条件的高光时刻</div>
              ) : (
                <div className="space-y-4">
                  {filteredHighlights.map((highlight, index) => {
                    const borderColor = highlight.killCount === 5 ? "border-l-yellow-400" : highlight.killCount === 4 ? "border-l-orange-500" : "border-l-green-400";
                    const badgeColor = highlight.killCount === 5 ? "bg-yellow-400/20 text-yellow-400" : highlight.killCount === 4 ? "bg-orange-500/20 text-orange-500" : "bg-green-400/20 text-green-400";
                    const typeName = highlight.killCount === 5 ? "五杀 (ACE)" : highlight.killCount === 4 ? "四杀" : "三杀";

                    return (
                      <div key={index} className={`bg-[#1a1a1a] rounded-xl p-6 border border-gray-800 border-l-4 ${borderColor} hover:border-orange-500 transition-colors`}>
                        {/* Header */}
                        <div className="flex justify-between items-start mb-4 flex-wrap gap-2">
                          <div>
                            <div className="flex items-center gap-2 mb-1">
                              <User className="w-4 h-4 text-gray-400" />
                              <span className="text-lg font-semibold">{highlight.playerName}</span>
                            </div>
                            <span className="text-gray-400 text-sm font-mono">{highlight.steamId}</span>
                          </div>
                          <span className={`px-3 py-1 rounded-md text-sm font-semibold ${badgeColor}`}>{typeName}</span>
                        </div>

                        {/* Details */}
                        <div className="grid grid-cols-2 md:grid-cols-6 gap-4 mb-4">
                          <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">开始时间</span>
                              <span className="font-medium">{formatTime(highlight.startTime)}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">结束时间</span>
                              <span className="font-medium">{formatTime(highlight.endTime)}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Timer className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">持续时间</span>
                              <span className="font-medium">{(highlight.endTime - highlight.startTime).toFixed(1)} 秒</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Hash className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">开始 Tick</span>
                              <span className="font-medium">{highlight.startTick}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Hash className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">结束 Tick</span>
                              <span className="font-medium">{highlight.endTick}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Crosshair className="w-4 h-4 text-gray-500" />
                            <div>
                              <span className="text-gray-400 text-xs block">爆头数</span>
                              <span className="font-medium">
                                {highlight.headshots} / {highlight.killCount}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Kills Timeline */}
                        <div className="bg-[#252525] rounded-lg p-4">
                          <h4 className="text-gray-400 text-sm mb-3 flex items-center gap-2">
                            <Skull className="w-4 h-4" />
                            击杀详情
                          </h4>
                          <div className="space-y-2">
                            {highlight.kills.map((kill, killIndex) => (
                              <div key={killIndex} className="flex items-center gap-3 text-sm py-2 border-b border-gray-700 last:border-0">
                                <span className="text-orange-500 font-mono min-w-[50px]">{formatTime(kill.time)}</span>
                                <span>
                                  击杀 <strong className="text-white">{kill.victim}</strong>
                                </span>
                                <span className="text-gray-400">[{kill.weapon}]</span>
                                {kill.headshot && <span className="text-red-400 font-semibold">爆头</span>}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* No Highlights */}
        {hasResults && !isLoading && highlights.length === 0 && (
          <div className="bg-[#1a1a1a] rounded-xl p-12 text-center text-gray-400">未检测到高光时刻（三杀及以上）</div>
        )}

        {/* Footer */}
        <footer className="text-center py-8 mt-8 text-gray-500 text-sm">基于 demoparser2-wasm 构建</footer>
      </div>
    </div>
  );
}
