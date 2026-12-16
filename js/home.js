/**
 * ============================================================================
 * [js/home.js] 홈 대시보드 · 통계 집계 · 타임라인 · 드라이브 랜덤 주크박스
 * - 기간별 실시간/서버연동 통합 통계 집계 (buildLiveAnalytics)
 * - 홈 화면 렌더링: 퀵 플레이리스트, Now Playing, 목표/스트릭/DNA, 마일스톤,
 *   요즘 꽂힌 곡/잊고 있던 최애곡, KPI 4종, 28일 잔디, 시간/요일 리듬 차트
 * - 초보자 모드 전용 최애 가수·노래 TOP 5
 * - 기록·랭킹 탭(아티스트/곡/장르/앨범 랭킹, 재생 타임라인 검색)
 * - 드라이브 랜덤 주크박스 (연도 범위 설정 및 랜덤 플레이리스트 실행)
 * ============================================================================
 */

        function buildLiveAnalytics(period) {
            const rawListens = state.liveData.listens || [];
            const official = state.liveData.officialStats[period] || null;
            const now = new Date();
            const nowSec = Math.floor(now.getTime() / 1000);
            const activeUser = getActiveUsername();

            let cutoffSec = 0;
            if (period === 'this_week') {
                const startOfWeek = new Date(now);
                const day = (now.getDay() + 6) % 7;
                startOfWeek.setDate(now.getDate() - day);
                startOfWeek.setHours(0, 0, 0, 0);
                cutoffSec = Math.floor(startOfWeek.getTime() / 1000);
            } else if (period === 'this_month') {
                cutoffSec = Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000);
            } else if (period === 'this_year') {
                cutoffSec = Math.floor(new Date(now.getFullYear(), 0, 1).getTime() / 1000);
            }

            const periodListens = rawListens.filter(item => (item.listened_at || 0) >= cutoffSec);

            const dateCounts = new Map();
            const sevenDaysAgo = nowSec - 7 * 86400;
            const fourteenDaysAgo = nowSec - 14 * 86400;
            const onRepeatMap = new Map();
            const allTrackStats = new Map();
            let last7Count = 0;
            let prev7Count = 0;

            rawListens.forEach(item => {
                const ts = item.listened_at || 0;
                if (ts) {
                    const key = getLocalDateKey(new Date(ts * 1000));
                    dateCounts.set(key, (dateCounts.get(key) || 0) + 1);
                    if (ts >= sevenDaysAgo) last7Count += 1;
                    else if (ts >= fourteenDaysAgo) prev7Count += 1;
                }

                const meta = item.track_metadata || {};
                const mapping = meta.mbid_mapping || {};
                const artist = meta.artist_name || '알 수 없는 아티스트';
                const track = meta.track_name || '제목 없음';
                const album = meta.release_name || '';
                const tKey = `${artist}|||${track}`;

                const prevAll = allTrackStats.get(tKey) || {
                    track, artist, album, count: 0, lastPlayed: 0,
                    caaReleaseMbid: mapping.caa_release_mbid || null,
                    caaId: mapping.caa_id || null
                };
                prevAll.count += 1;
                if (ts > prevAll.lastPlayed) prevAll.lastPlayed = ts;
                allTrackStats.set(tKey, prevAll);

                if (ts >= sevenDaysAgo) {
                    const prevR = onRepeatMap.get(tKey) || {
                        track, artist, album, count: 0,
                        caaReleaseMbid: mapping.caa_release_mbid || null,
                        caaId: mapping.caa_id || null
                    };
                    prevR.count += 1;
                    onRepeatMap.set(tKey, prevR);
                }
            });

            const onRepeat = Array.from(onRepeatMap.values())
                .sort((a, b) => b.count - a.count)
                .slice(0, 8);

            const rediscover = Array.from(allTrackStats.values())
                .filter(t => t.count >= 15 && t.lastPlayed < fourteenDaysAgo)
                .sort((a, b) => b.count - a.count)
                .slice(0, 8);

            let wowPct = null;
            if (prev7Count > 0) {
                wowPct = Math.round(((last7Count - prev7Count) / prev7Count) * 100);
            }

            const todayKey = getLocalDateKey(now);
            const todayCount = dateCounts.get(todayKey) || 0;

            let streakDays = 0;
            const cursor = new Date(now);
            if (!dateCounts.has(todayKey)) cursor.setDate(cursor.getDate() - 1);
            while (dateCounts.has(getLocalDateKey(cursor))) {
                streakDays += 1;
                cursor.setDate(cursor.getDate() - 1);
            }

            const heatmap = [];
            for (let i = 27; i >= 0; i--) {
                const d = new Date(now);
                d.setDate(now.getDate() - i);
                const key = getLocalDateKey(d);
                heatmap.push({
                    dateKey: key,
                    label: `${d.getMonth() + 1}/${d.getDate()}`,
                    weekday: DAY_NAMES[(d.getDay() + 6) % 7],
                    count: dateCounts.get(key) || 0
                });
            }

            const hourly = new Array(24).fill(0);
            const daily = new Array(7).fill(0);
            const artistMap = new Map();
            const artistEntries = [];
            const trackMap = new Map();
            const albumMap = new Map();
            const genreMap = new Map();
            let genreSampled = 0;
            let totalDurationMs = 0;

            periodListens.forEach(item => {
                const meta = item.track_metadata || {};
                const info = meta.additional_info || {};
                const mapping = meta.mbid_mapping || {};

                const artist = meta.artist_name || '알 수 없는 아티스트';
                const track = meta.track_name || '제목 없음';
                const album = meta.release_name || '';
                const caaReleaseMbid = mapping.caa_release_mbid || null;
                const caaId = mapping.caa_id || null;

                artistMap.set(artist, (artistMap.get(artist) || 0) + 1);
                artistEntries.push({
                    name: artist,
                    count: 1,
                    mbids: Array.isArray(mapping.artist_mbids) ? mapping.artist_mbids : []
                });

                const gKey = makeArtKey(artist, track);
                if (genreCache[gKey]) {
                    genreMap.set(genreCache[gKey], (genreMap.get(genreCache[gKey]) || 0) + 1);
                    genreSampled += 1;
                }

                const tKey = `${artist}|||${track}`;
                const prevT = trackMap.get(tKey) || { track, artist, album, count: 0, caaReleaseMbid, caaId };
                prevT.count += 1;
                if (!prevT.caaId && caaId) { prevT.caaId = caaId; prevT.caaReleaseMbid = caaReleaseMbid; }
                trackMap.set(tKey, prevT);

                const aKey = `${artist}|||${album || track}`;
                const prevA = albumMap.get(aKey) || { title: album || track, artist, track, count: 0, caaReleaseMbid, caaId };
                prevA.count += 1;
                if (!prevA.caaId && caaId) { prevA.caaId = caaId; prevA.caaReleaseMbid = caaReleaseMbid; }
                albumMap.set(aKey, prevA);

                totalDurationMs += (info.duration_ms || (info.duration ? info.duration * 1000 : 210000));

                if (item.listened_at) {
                    const d = new Date(item.listened_at * 1000);
                    hourly[d.getHours()] += 1;
                    daily[(d.getDay() + 6) % 7] += 1;
                }
            });

            const genreBreakdown = Array.from(genreMap.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, 6)
                .map(([name, count]) => ({
                    name,
                    count,
                    pct: genreSampled > 0 ? Math.round((count / genreSampled) * 100) : 0
                }));

            const modePref = settings.statsSourceMode === 'realtime' ? 'realtime' : 'server';
            const hasOfficialData = Boolean(official && official.hasOfficial);
            // 기본은 서버연동(공식 통계 + 이후 새 기록 합산), '실시간' 선택 시 해당 기간 로그 전체 집계
            const usingOfficialStats = (modePref === 'server') && hasOfficialData;

            // 전체 로드 기록의 아티스트명·단독 MBID를 count=0 힌트로 추출 (실시간/서버연동 공통 매핑 보조)
            const artistHintSeen = new Set();
            const artistHintEntries = [];
            rawListens.forEach(item => {
                const m = item.track_metadata || {};
                const map = m.mbid_mapping || {};
                const name = (m.artist_name || '').trim();
                if (!name) return;
                const mbids = Array.isArray(map.artist_mbids) ? map.artist_mbids : [];
                const hKey = `${name}|||${mbids.join(',')}`;
                if (artistHintSeen.has(hKey)) return;
                artistHintSeen.add(hKey);
                artistHintEntries.push({ name, count: 0, mbids });
            });

            // 공식 통계 사용 시에도 서버 갱신(lastUpdated) 이후 새로 들은 곡을 실시간 합산
            const mergedLiveArtists = typeof mergeArtistStats === 'function'
                ? mergeArtistStats(artistEntries, { hints: artistHintEntries })
                : Array.from(artistMap.entries())
                    .sort((a, b) => b[1] - a[1])
                    .map(([name, count]) => ({ name, count }));

            let topArtists;
            if (usingOfficialStats && official.artists && official.artists.length > 0) {
                const officialEntries = official.artists.map(a => ({
                    name: a.artist_name,
                    count: Number(a.listen_count) || 0,
                    mbids: Array.isArray(a.artist_mbids)
                        ? a.artist_mbids
                        : (a.artist_mbid ? [a.artist_mbid] : [])
                }));
                if (official.lastUpdated > 0) {
                    periodListens.forEach(item => {
                        if ((item.listened_at || 0) > official.lastUpdated) {
                            const m = item.track_metadata || {};
                            const map = m.mbid_mapping || {};
                            const name = m.artist_name || '';
                            if (!name) return;
                            officialEntries.push({
                                name,
                                count: 1,
                                mbids: Array.isArray(map.artist_mbids) ? map.artist_mbids : []
                            });
                        }
                    });
                }
                const mergedOfficial = typeof mergeArtistStats === 'function'
                    ? mergeArtistStats(officialEntries, { hints: artistHintEntries })
                    : officialEntries.sort((a, b) => b.count - a.count);
                topArtists = mergedOfficial.slice(0, 10);
            } else {
                topArtists = mergedLiveArtists.slice(0, 10);
            }

            let topTracks;
            if (usingOfficialStats && official.recordings && official.recordings.length > 0) {
                const mergedT = new Map();
                official.recordings.forEach(r => {
                    const k = `${(r.artist_name || '').toLowerCase()}|||${(r.track_name || '').toLowerCase()}`;
                    mergedT.set(k, {
                        track: r.track_name,
                        artist: r.artist_name,
                        album: r.release_name || '',
                        count: r.listen_count,
                        caaReleaseMbid: r.caa_release_mbid || r.release_mbid || null,
                        caaId: r.caa_id || null
                    });
                });
                if (official.lastUpdated > 0) {
                    periodListens.forEach(item => {
                        if ((item.listened_at || 0) > official.lastUpdated) {
                            const m = item.track_metadata || {};
                            const map = m.mbid_mapping || {};
                            const artist = m.artist_name || '';
                            const track = m.track_name || '';
                            if (!track) return;
                            const k = `${artist.toLowerCase()}|||${track.toLowerCase()}`;
                            const prev = mergedT.get(k) || {
                                track, artist, album: m.release_name || '', count: 0,
                                caaReleaseMbid: map.caa_release_mbid || null,
                                caaId: map.caa_id || null
                            };
                            prev.count += 1;
                            mergedT.set(k, prev);
                        }
                    });
                }
                topTracks = Array.from(mergedT.values()).sort((a, b) => b.count - a.count).slice(0, 10);
            } else {
                topTracks = Array.from(trackMap.values()).sort((a, b) => b.count - a.count).slice(0, 10);
            }

            const topAlbums = (usingOfficialStats && official.releases && official.releases.length > 0)
                ? official.releases.slice(0, 9).map(r => ({
                    title: r.release_name,
                    artist: r.artist_name,
                    track: r.release_name,
                    count: r.listen_count,
                    caaReleaseMbid: r.caa_release_mbid || r.release_mbid || null,
                    caaId: r.caa_id || null
                }))
                : Array.from(albumMap.values()).sort((a, b) => b.count - a.count).slice(0, 9);

            let dnaTitle = '🌱 첫 기록을 쌓는 중';
            let dnaSub = '5곡 이상 들으면 취향 DNA가 분석됩니다';
            if (periodListens.length >= 5) {
                const diversity = Math.round((trackMap.size / periodListens.length) * 100);
                if (diversity >= 80) {
                    dnaTitle = '🧭 폭넓은 음악 탐험가';
                    dnaSub = `새로운 곡 비중이 ${diversity}%로 다채롭게 감상해요`;
                } else if (diversity >= 50) {
                    dnaTitle = '🎧 균형 잡힌 사운드 콜렉터';
                    dnaSub = `신곡 탐색과 애창곡 반복의 조화 (다양성 ${diversity}%)`;
                } else {
                    dnaTitle = '🔁 한 곡 깊게 파는 장인';
                    dnaSub = `꽂힌 곡을 반복 재생하는 집중 감상파 (다양성 ${diversity}%)`;
                }
            }

            const recentListens = rawListens.map(item => {
                const meta = item.track_metadata || {};
                const mapping = meta.mbid_mapping || {};
                return {
                    track: meta.track_name || '제목 없음',
                    artist: meta.artist_name || '알 수 없는 아티스트',
                    album: meta.release_name || '',
                    listenedAt: item.listened_at || nowSec,
                    caaReleaseMbid: mapping.caa_release_mbid || null,
                    caaId: mapping.caa_id || null,
                };
            });

            let nowPlaying = {
                active: false,
                track: activeUser ? '현재 재생 중인 곡이 없습니다' : 'ListenBrainz 계정을 연동해 주세요',
                artist: activeUser ? '음악을 재생하면 자동으로 반영됩니다' : '설정(⚙️)에서 본인 아이디를 입력하면 시작됩니다',
                album: '',
                source: activeUser ? '대기 중' : '미연동',
                caaReleaseMbid: null,
                caaId: null,
            };

            if (state.liveData.nowPlaying && state.liveData.nowPlaying.track_metadata) {
                const m = state.liveData.nowPlaying.track_metadata;
                const info = m.additional_info || {};
                const map = m.mbid_mapping || {};
                nowPlaying = {
                    active: true,
                    track: m.track_name || '제목 없음',
                    artist: m.artist_name || '알 수 없는 아티스트',
                    album: m.release_name || '',
                    source: info.media_player || info.submission_client || 'ListenBrainz Live',
                    caaReleaseMbid: map.caa_release_mbid || null,
                    caaId: map.caa_id || null,
                };
            } else if (recentListens.length > 0) {
                const last = recentListens[0];
                nowPlaying = {
                    active: false,
                    track: last.track,
                    artist: last.artist,
                    album: last.album,
                    source: `최근 재생 · ${formatRelativeTimeKR(last.listenedAt)}`,
                    caaReleaseMbid: last.caaReleaseMbid,
                    caaId: last.caaId,
                };
            }

            const totalListens = period === 'all_time'
                ? Math.max(state.liveData.allTimeCount, periodListens.length)
                : periodListens.length;

            const estimatedMinutes = (period === 'all_time' && state.liveData.allTimeCount > periodListens.length)
                ? Math.round(state.liveData.allTimeCount * 3.5)
                : Math.round(totalDurationMs / 60000);

            const uniqueArtists = (usingOfficialStats && official.totalArtistCount > 0)
                ? official.totalArtistCount
                : mergedLiveArtists.length;

            return {
                usingOfficialStats,
                username: activeUser,
                nowPlaying,
                todayCount,
                streakDays,
                dnaTitle,
                dnaSub,
                totalListens,
                wowPct,
                allTimeCount: state.liveData.allTimeCount,
                loadedLogCount: rawListens.length,
                estimatedMinutes,
                uniqueArtists,
                hourly,
                daily,
                heatmap,
                topArtists,
                topTracks,
                genreBreakdown,
                genreSampled,
                onRepeat,
                rediscover,
                topAlbums,
                recentListens,
            };
        }

        function syncStatsModeButtons() {
            const cur = settings.statsSourceMode === 'realtime' ? 'realtime' : 'server';
            document.querySelectorAll('.stats-mode-btn').forEach(btn => {
                const isSelected = btn.dataset.statsMode === cur;
                btn.className = isSelected
                    ? 'stats-mode-btn px-2 py-1 rounded-lg text-[10px] font-extrabold bg-sp-green text-sp-fg transition'
                    : 'stats-mode-btn px-2 py-1 rounded-lg text-[10px] font-bold text-slate-400 hover:text-white transition';
            });
            const easyDesc = document.getElementById('easy-fav-desc');
            if (easyDesc) {
                const modeText = cur === 'server' ? '서버연동' : '실시간';
                easyDesc.textContent = `누르면 바로 노래를 들을 수 있어요 · 현재 ${modeText}`;
            }
        }

        function renderEasyFavorites(data) {
            const bodyEl = document.getElementById('easy-favorites-body');
            if (!bodyEl) return;

            document.querySelectorAll('.easy-period-btn').forEach(btn => {
                const active = btn.dataset.easyPeriod === state.period;
                btn.className = active
                    ? 'easy-period-btn px-2.5 py-1 rounded-lg text-[11px] font-extrabold bg-sp-green text-sp-fg transition'
                    : 'easy-period-btn px-2.5 py-1 rounded-lg text-[11px] font-bold text-slate-400 hover:text-white transition';
            });

            if (!data.username) {
                bodyEl.innerHTML = `
                    <div class="col-span-full rounded-2xl bg-lb-bg border border-lb-border p-5 text-center space-y-3">
                        <p class="text-xs text-slate-300 leading-relaxed">계정을 한 번만 연결해 두시면<br><strong class="text-white">제일 좋아하는 가수·노래</strong>와 <strong class="text-white">맞춤 추천곡</strong>이 자동으로 나와요.</p>
                        <button type="button" id="btn-easy-connect" class="px-5 py-2.5 rounded-2xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-xs font-extrabold shadow active:scale-95 transition">🔑 계정 연결하기</button>
                    </div>
                `;
                const cBtn = document.getElementById('btn-easy-connect');
                if (cBtn) cBtn.addEventListener('click', openSettingsModal);
                return;
            }

            const topA = (data.topArtists || []).slice(0, 5);
            const topT = (data.topTracks || []).slice(0, 5);

            const artistListHTML = topA.length === 0
                ? `<p class="text-xs text-slate-500 py-4 text-center">아직 들은 기록이 없어요.</p>`
                : topA.map((a, idx) => {
                    const url = getYouTubeMusicSearchURL(a.name, '');
                    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                    return `
                        <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                           class="group flex items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-lb-card hover:bg-lb-elevated border border-lb-border/70 transition active:scale-[0.99]">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <span class="w-7 h-7 rounded-xl bg-lb-bg flex items-center justify-center text-xs font-black text-lb-orange shrink-0">${medal}</span>
                                <span class="text-sm font-extrabold text-white truncate group-hover:text-sp-green transition">${escapeHTML(a.name)}</span>
                            </div>
                            <span class="text-xs font-bold text-slate-400 shrink-0">${a.count.toLocaleString()}회 ▶</span>
                        </a>
                    `;
                }).join('');

            const trackListHTML = topT.length === 0
                ? `<p class="text-xs text-slate-500 py-4 text-center">아직 들은 노래가 없어요.</p>`
                : topT.map((t, idx) => {
                    const url = getYouTubeMusicSearchURL(t.artist, t.track);
                    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
                    return `
                        <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                           class="group flex items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-lb-card hover:bg-lb-elevated border border-lb-border/70 transition active:scale-[0.99]">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <span class="w-7 h-7 rounded-xl bg-lb-bg flex items-center justify-center text-xs font-black text-sp-green shrink-0">${medal}</span>
                                <div class="min-w-0">
                                    <p class="text-sm font-extrabold text-white truncate group-hover:text-sp-green transition">${escapeHTML(t.track)}</p>
                                    <p class="text-[11px] text-slate-400 truncate">${escapeHTML(t.artist)}</p>
                                </div>
                            </div>
                            <span class="text-xs font-bold text-slate-400 shrink-0">${t.count.toLocaleString()}회 ▶</span>
                        </a>
                    `;
                }).join('');

            bodyEl.innerHTML = `
                <div class="bg-lb-bg/75 border border-lb-border rounded-2xl p-3.5 space-y-2">
                    <h4 class="text-xs font-extrabold text-lb-lavender px-1">🎤 제일 좋아하는 가수 TOP 5</h4>
                    <div class="space-y-1.5">${artistListHTML}</div>
                </div>
                <div class="bg-lb-bg/75 border border-lb-border rounded-2xl p-3.5 space-y-2">
                    <h4 class="text-xs font-extrabold text-lb-orange px-1">🎵 제일 많이 들은 노래 TOP 5</h4>
                    <div class="space-y-1.5">${trackListHTML}</div>
                </div>
            `;
        }

        function renderAll() {
            const data = buildLiveAnalytics(state.period);
            state.computed = data;
            if (typeof syncJukeboxAccountPrefs === 'function') {
                syncJukeboxAccountPrefs();
            }

            const sharedBanner = document.getElementById('shared-profile-banner');
            if (state.sharedUser) {
                sharedBanner.classList.remove('hidden');
                document.getElementById('shared-profile-name').textContent = `@${state.sharedUser}`;
            } else {
                sharedBanner.classList.add('hidden');
            }

            renderHeaderStatus(data);
            renderNowPlaying(data);
            renderGoalAndStreak(data);
            renderMilestone(data);
            renderSpotifyShelves(data);
            renderKPIs(data);
            renderHeatmap(data);
            renderChart(data);
            renderRankings(data);
            renderEasyFavorites(data);
            syncStatsModeButtons();
            renderGenreChart(data);
            renderTimeline(data);
            updateBookmarkPill();

            renderInsightsWidget();
            if (state.activeTab === 'studio') {
                renderRecapArchivePanel();
                renderRecapCanvas(data);
                renderCollageCanvas(data);
            }

            const toHydrate = [
                data.nowPlaying.track ? data.nowPlaying : null,
                ...data.onRepeat.slice(0, 6),
                ...data.rediscover.slice(0, 4),
                ...data.topTracks.slice(0, 6),
                ...data.topAlbums.slice(0, 9),
                ...data.recentListens.slice(0, 8),
            ].filter(Boolean);
            hydrateVisibleArtworks(toHydrate);
        }

        function renderHeaderStatus(data) {
            const pill = document.getElementById('header-status-pill');
            const sub = document.getElementById('header-subtitle');
            const dsText = document.getElementById('data-source-text');

            if (isEasyMode()) {
                sub.textContent = data.username ? `@${data.username} · 간편 모드` : '간편 모드 · 추천 & 멜론 랭킹';
                return;
            }
            if (!data.username) {
                pill.textContent = '미연동';
                pill.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-700 text-slate-300 shrink-0';
                sub.textContent = '설정(⚙️)에서 아이디를 입력하세요';
                dsText.textContent = '계정 연동 대기 중';
            } else {
                pill.textContent = settings.autoRefresh ? 'LIVE' : '실시간';
                pill.className = 'text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0';
                const syncTime = state.liveData.fetchedAt
                    ? state.liveData.fetchedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
                    : '대기 중';
                sub.textContent = `@${data.username} · 동기화 ${syncTime}`;
                dsText.textContent = data.usingOfficialStats
                    ? `서버연동 통계 + 새 기록 합산 (${PERIOD_LABELS[state.period]})`
                    : `실시간 로그 집계 ${data.loadedLogCount.toLocaleString()}곡 (${PERIOD_LABELS[state.period]})`;
            }
        }

        function updateSpotifyGreeting() {
            const el = document.getElementById('home-greeting');
            if (!el) return;
            const h = new Date().getHours();
            let msg = '안녕하세요';
            if (h >= 5 && h < 12) msg = '좋은 아침이에요';
            else if (h >= 12 && h < 17) msg = '좋은 오후예요';
            else if (h >= 17 && h < 22) msg = '좋은 저녁이에요';
            else msg = '늦은 밤, 음악과 함께';
            el.textContent = msg;
        }

        function buildPlaylistOpenURL(rawUrl) {
            if (!rawUrl) return 'https://music.youtube.com';
            const pkg = (settings.ytmPackage || '').trim();
            const isAndroid = /Android/i.test(navigator.userAgent);
            if (pkg && isAndroid && rawUrl.startsWith('https://')) {
                const noScheme = rawUrl.replace(/^https:\/\//, '');
                return `intent://${noScheme}#Intent;scheme=https;package=${encodeURIComponent(pkg)};S.browser_fallback_url=${encodeURIComponent(rawUrl)};end`;
            }
            return rawUrl;
        }

        async function loadQuickPlaylists() {
            const grid = document.getElementById('quick-playlists-grid');
            const badge = document.getElementById('quick-playlists-badge');
            if (!grid) return;

            try {
                const res = await fetch(`./ytm-playlists.json?t=${Date.now()}`);
                if (!res.ok) throw new Error('no playlists');
                const data = await res.json();
                state.quickPlaylistsRaw = data || {};
                const entries = Object.entries(data || {}).filter(([, url]) => typeof url === 'string' && url.startsWith('http'));
                updateJukeboxBadge();
                if (entries.length === 0) throw new Error('empty');

                const activeUser = (getActiveUsername() || '').trim();
                const userTagLower = activeUser ? `(${activeUser.toLowerCase()})` : '';
                const hasPersonal = Boolean(
                    userTagLower && entries.some(([k]) => k.toLowerCase().includes(userTagLower))
                );

                // 등록된 멤버: 공통 4개 + 본인 전용 2개 (총 6개, 3열)
                // 미등록 사용자: 공통 차트 4개만 표시 (남의 플리 노출 방지)
                const slotDefs = [
                    {
                        match: (k) => k.includes('한국 TOP'),
                        label: '한국 TOP 100',
                        emoji: '🇰🇷',
                        bg: 'from-blue-500 to-indigo-700',
                    },
                    {
                        match: (k) => k.includes('미국 TOP'),
                        label: '미국 TOP 100',
                        emoji: '🇺🇸',
                        bg: 'from-rose-500 to-red-700',
                    },
                    {
                        match: (k) => k.includes('일본 TOP'),
                        label: '일본 TOP 100',
                        emoji: '🇯🇵',
                        bg: 'from-pink-500 to-fuchsia-700',
                    },
                ];

                if (hasPersonal) {
                    slotDefs.push({
                        match: (k) => k.toLowerCase().includes(userTagLower) && (k.includes('내 맞춤 추천') || k.includes('최애 가수')),
                        label: '내 맞춤 추천 TOP 30',
                        emoji: '🎧',
                        bg: 'from-amber-500 to-orange-700',
                    });
                }

                slotDefs.push({
                    match: (k) => k.includes('한·미·일 믹스'),
                    label: '한·미·일 믹스 TOP 50',
                    emoji: '🌏',
                    bg: 'from-emerald-500 to-teal-700',
                });

                if (hasPersonal) {
                    slotDefs.push({
                        match: (k) => k.toLowerCase().includes(userTagLower) && k.includes('안 들어본 노래'),
                        label: '안 들어본 노래 TOP 50',
                        emoji: '✨',
                        bg: 'from-green-500 to-emerald-800',
                    });
                }

                const usedKeys = new Set();
                const cards = [];

                for (const slot of slotDefs) {
                    const found = entries.find(([k]) => !usedKeys.has(k) && slot.match(k));
                    if (found) {
                        usedKeys.add(found[0]);
                        cards.push({
                            title: slot.label,
                            emoji: slot.emoji,
                            bg: slot.bg,
                            url: buildPlaylistOpenURL(found[1]),
                        });
                    }
                }

                grid.className = cards.length <= 4
                    ? 'grid grid-cols-2 sm:grid-cols-4 gap-2'
                    : 'grid grid-cols-2 sm:grid-cols-3 gap-2';

                grid.innerHTML = cards.map(card => `
                    <a href="${escapeHTML(card.url)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center gap-2.5 rounded-lg bg-sp-tile hover:bg-sp-hover border border-lb-border/60 overflow-hidden pr-2.5 transition active:scale-[0.98] shadow-sm">
                        <div class="w-12 h-12 shrink-0 bg-gradient-to-br ${card.bg} flex items-center justify-center text-lg shadow-inner">
                            ${escapeHTML(card.emoji)}
                        </div>
                        <span class="text-[11px] sm:text-xs font-extrabold text-white leading-tight line-clamp-2 flex-1">${escapeHTML(card.title)}</span>
                        <span class="w-7 h-7 rounded-full bg-sp-green text-sp-fg hidden sm:flex items-center justify-center opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition shadow-lg shrink-0">
                            <svg class="w-3.5 h-3.5 translate-x-[1px]" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                        </span>
                    </a>
                `).join('');

                if (badge && cards.length > 0) {
                    badge.textContent = hasPersonal ? `${activeUser} 전용 연동됨` : '공통 차트 연동됨';
                    badge.classList.remove('hidden');
                }
            } catch {
                grid.innerHTML = '';
            }
        }

        function renderNowPlaying(data) {
            const np = data.nowPlaying;
            document.getElementById('np-track').textContent = np.track;
            document.getElementById('np-artist').textContent = np.album ? `${np.artist} · ${np.album}` : np.artist;
            document.getElementById('np-source-tag').textContent = np.source;
            document.getElementById('np-status-label').textContent = np.active ? '현재 재생 중' : '최근 감상';

            const eq = document.getElementById('eq-bars');
            const vinyl = document.getElementById('np-vinyl-fallback');
            if (np.active) {
                eq.classList.remove('opacity-25');
                vinyl.classList.add('spin-vinyl');
            } else {
                eq.classList.add('opacity-25');
                vinyl.classList.remove('spin-vinyl');
            }

            const img = document.getElementById('np-cover-img');
            const artKey = makeArtKey(np.artist, np.track);
            img.dataset.artKey = artKey;
            const cachedUrl = getCachedArtwork(np.artist, np.track, np.caaReleaseMbid, np.caaId);
            img.onload = () => applyDynamicAmbientFromImage(img);
            if (cachedUrl) {
                img.src = cachedUrl;
                img.classList.remove('hidden');
                vinyl.classList.add('hidden');
                if (img.complete) applyDynamicAmbientFromImage(img);
            } else {
                img.classList.add('hidden');
                vinyl.classList.remove('hidden');
            }
            img.onerror = () => {
                img.classList.add('hidden');
                vinyl.classList.remove('hidden');
            };

            document.getElementById('np-ytm-btn').href = data.username
                ? getYouTubeMusicSearchURL(np.artist, np.track)
                : 'https://music.youtube.com';
            document.getElementById('profile-handle-label').textContent = data.username ? `@${data.username}` : '계정 미연동';
            document.getElementById('lb-profile-link').href = data.username
                ? `https://listenbrainz.org/user/${encodeURIComponent(data.username)}/`
                : 'https://listenbrainz.org/';

            // 하단 플로팅 미니 플레이어 동기화
            const miniTrack = document.getElementById('mini-track');
            const miniArtist = document.getElementById('mini-artist');
            const miniImg = document.getElementById('mini-art-img');
            const miniFb = document.getElementById('mini-art-fallback');
            const miniEq = document.getElementById('mini-eq');
            const miniBtn = document.getElementById('mini-ytm-btn');
            const miniQueueLink = document.getElementById('mini-queue-link');
            if (miniTrack) {
                miniTrack.textContent = np.track;
                miniArtist.textContent = np.artist;
                const ytmTarget = data.username ? getYouTubeMusicSearchURL(np.artist, np.track) : 'https://music.youtube.com';
                if (miniBtn) miniBtn.href = ytmTarget;
                if (miniQueueLink) miniQueueLink.href = buildPlaylistOpenURL('https://music.youtube.com');
                if (miniEq) miniEq.classList.toggle('hidden', !np.active);
                miniImg.dataset.artKey = artKey;
                if (cachedUrl) {
                    miniImg.src = cachedUrl;
                    miniImg.classList.remove('hidden');
                    miniFb.classList.add('hidden');
                } else {
                    miniImg.classList.add('hidden');
                    miniFb.classList.remove('hidden');
                }
                miniImg.onerror = () => {
                    miniImg.classList.add('hidden');
                    miniFb.classList.remove('hidden');
                };
            }
        }

        function renderGoalAndStreak(data) {
            const goal = Math.max(1, Number(settings.dailyGoal) || 15);
            const pct = Math.min(100, Math.round((data.todayCount / goal) * 100));
            const circumference = 163.36;
            const offset = circumference - (circumference * pct) / 100;

            document.getElementById('goal-ring').style.strokeDashoffset = offset;
            document.getElementById('goal-pct-text').textContent = `${pct}%`;
            document.getElementById('goal-count-text').textContent = `${data.todayCount} / ${goal}곡`;
            document.getElementById('goal-msg-text').textContent = pct >= 100
                ? '🎉 오늘의 청취 목표를 달성했어요!'
                : `목표까지 ${Math.max(0, goal - data.todayCount)}곡 남았어요`;

            document.getElementById('streak-days').textContent = `${data.streakDays}일`;
            document.getElementById('streak-sub').textContent = data.streakDays > 0
                ? '꾸준한 음악 감상 기록이 이어지고 있어요'
                : '오늘 1곡 이상 들으면 스트릭이 시작돼요';

            document.getElementById('dna-title').textContent = data.dnaTitle;
            document.getElementById('dna-sub').textContent = data.dnaSub;
        }

        function renderMilestone(data) {
            const total = data.allTimeCount || 0;
            const nextTarget = MILESTONES.find(m => m > total) || (Math.ceil((total + 1) / 50000) * 50000);
            const prevTarget = MILESTONES.filter(m => m <= total).pop() || 0;
            const span = Math.max(1, nextTarget - prevTarget);
            const pct = Math.min(100, Math.max(0, Math.round(((total - prevTarget) / span) * 100)));
            const remain = Math.max(0, nextTarget - total);

            document.getElementById('milestone-target-badge').textContent = `목표 ${nextTarget.toLocaleString()}곡`;
            document.getElementById('milestone-remain-text').textContent = `${remain.toLocaleString()}곡 남음`;
            document.getElementById('milestone-bar').style.width = `${pct}%`;
            document.getElementById('milestone-current-text').textContent = `현재 누적 ${total.toLocaleString()}곡`;
            document.getElementById('milestone-pct-text').textContent = `${pct}%`;
        }

        function renderSpotifyShelves(data) {
            const renderShelf = (containerId, items, emptyMsg) => {
                const el = document.getElementById(containerId);
                if (!items || items.length === 0) {
                    el.innerHTML = `<div class="w-full py-6 text-center text-xs text-slate-500">${emptyMsg}</div>`;
                    return;
                }
                el.innerHTML = items.map(item => {
                    const ytmUrl = getYouTubeMusicSearchURL(item.artist, item.track);
                    return `
                        <a href="${escapeHTML(ytmUrl)}" target="_blank" rel="noopener noreferrer"
                           class="group w-28 shrink-0 space-y-1.5 focus:outline-none">
                            <div class="relative w-28 h-28 rounded-2xl overflow-hidden border border-white/10 shadow-md group-hover:scale-[1.03] transition">
                                ${buildArtworkThumbHTML(item.artist, item.track, item.caaReleaseMbid, item.caaId, 'w-full h-full rounded-none border-0')}
                                <span class="keep-white absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/75 text-[10px] font-extrabold text-white backdrop-blur-sm">${item.count}회</span>
                            </div>
                            <p class="text-xs font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(item.track)}</p>
                            <p class="text-[10px] text-slate-400 truncate">${escapeHTML(item.artist)}</p>
                        </a>
                    `;
                }).join('');
            };

            renderShelf('on-repeat-list', data.onRepeat, '최근 7일 재생 기록이 쌓이면 자동으로 채워집니다.');
            renderShelf('rediscover-list', data.rediscover, '15회 이상 들은 곡 중 최근 2주간 안 들은 곡이 이곳에 나타납니다.');
        }

        function renderKPIs(data) {
            document.getElementById('kpi-total-listens').textContent = `${data.totalListens.toLocaleString()}곡`;
            document.getElementById('kpi-total-sub').textContent = `전체 누적 ${data.allTimeCount.toLocaleString()}곡`;

            const wowBadge = document.getElementById('kpi-wow-badge');
            if (data.wowPct !== null) {
                wowBadge.classList.remove('hidden');
                const isUp = data.wowPct >= 0;
                wowBadge.textContent = `전주 대비 ${isUp ? '+' : ''}${data.wowPct}%`;
                wowBadge.className = isUp
                    ? 'text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-rose-500/15 text-rose-300 border border-rose-500/30';
            } else {
                wowBadge.classList.add('hidden');
            }

            document.getElementById('kpi-listen-time').textContent = formatMinutesKR(data.estimatedMinutes);
            document.getElementById('kpi-time-sub').textContent = data.totalListens > 0
                ? `${PERIOD_LABELS[state.period]} 기준 추정 시간`
                : '노래를 들으면 자동 누적됩니다';

            document.getElementById('kpi-unique-artists').textContent = `${data.uniqueArtists.toLocaleString()}명`;
            document.getElementById('kpi-artists-sub').textContent = data.topArtists.length > 0
                ? `최애: ${data.topArtists[0].name}`
                : '아직 집계된 아티스트 없음';

            const maxHourVal = Math.max(...data.hourly);
            if (maxHourVal > 0) {
                const peakHour = data.hourly.indexOf(maxHourVal);
                document.getElementById('kpi-peak-hour').textContent = formatHourKR(peakHour);
                document.getElementById('kpi-peak-sub').textContent = getPersonaByHour(peakHour);
            } else {
                document.getElementById('kpi-peak-hour').textContent = '-';
                document.getElementById('kpi-peak-sub').textContent = '기록 수집 대기 중';
            }
        }

        function renderHeatmap(data) {
            const grid = document.getElementById('heatmap-grid');
            const pill = document.getElementById('heatmap-selected-pill');
            grid.innerHTML = '';

            const maxVal = Math.max(...data.heatmap.map(d => d.count), 1);

            data.heatmap.forEach((cell, idx) => {
                let colorCls = 'bg-lb-elevated/80 border-lb-border text-slate-500';
                if (cell.count > 0) {
                    const ratio = cell.count / maxVal;
                    if (ratio >= 0.75) colorCls = 'bg-sp-green border-sp-greenBright text-sp-fg shadow-md shadow-sp-green/25';
                    else if (ratio >= 0.45) colorCls = 'bg-sp-green/60 border-sp-green/50 keep-white text-white';
                    else colorCls = 'bg-sp-green/25 border-sp-green/30 text-sp-greenBright';
                }

                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = `aspect-square rounded-xl border flex flex-col items-center justify-center transition active:scale-95 hover:brightness-125 ${colorCls}`;
                btn.innerHTML = `
                    <span class="text-[10px] font-bold opacity-85">${cell.label}</span>
                    <span class="text-[10px] font-black">${cell.count > 0 ? cell.count : '·'}</span>
                `;
                btn.addEventListener('click', () => {
                    pill.textContent = `${cell.label} (${cell.weekday}): ${cell.count}곡 재생`;
                });
                grid.appendChild(btn);

                if (idx === data.heatmap.length - 1) {
                    pill.textContent = `오늘 (${cell.label}): ${cell.count}곡 재생`;
                }
            });
        }

        function renderChart(data) {
            const chartEl = document.getElementById('activity-chart');
            const labelsEl = document.getElementById('activity-labels');
            chartEl.innerHTML = '';
            labelsEl.innerHTML = '';

            const isHourly = state.chartType === 'hourly';
            const values = isHourly ? data.hourly : data.daily;
            const maxVal = Math.max(...values, 1);
            const peakIdx = values.indexOf(Math.max(...values));

            const selectBar = (idx) => {
                const lbl = isHourly
                    ? `${String(idx).padStart(2, '0')}시 (${formatHourKR(idx)})`
                    : `${DAY_NAMES[idx]}요일 청취량`;
                document.getElementById('chart-selected-label').textContent = lbl;
                document.getElementById('chart-selected-value').textContent = `${values[idx].toLocaleString()}곡 재생`;

                Array.from(chartEl.children).forEach((wrap, i) => {
                    wrap.firstElementChild.className = i === idx
                        ? 'w-full rounded-t-lg transition-all duration-300 bg-gradient-to-t from-lb-purple to-lb-orange shadow-lg shadow-lb-orange/20'
                        : 'w-full rounded-t-lg transition-all duration-300 bg-lb-elevated hover:bg-lb-purple/60';
                });
            };

            values.forEach((val, idx) => {
                const heightPct = val === 0 ? 5 : Math.max(12, Math.round((val / maxVal) * 100));
                const wrap = document.createElement('button');
                wrap.type = 'button';
                wrap.className = 'flex-1 h-full flex items-end justify-center pt-2 focus:outline-none';
                const bar = document.createElement('div');
                bar.style.height = `${heightPct}%`;
                bar.className = 'w-full rounded-t-lg bg-lb-elevated';
                wrap.appendChild(bar);
                wrap.addEventListener('mouseenter', () => selectBar(idx));
                wrap.addEventListener('click', () => selectBar(idx));
                chartEl.appendChild(wrap);
            });

            if (isHourly) {
                [0, 4, 8, 12, 16, 20, 23].forEach(h => {
                    const s = document.createElement('span');
                    s.textContent = `${h}시`;
                    labelsEl.appendChild(s);
                });
            } else {
                DAY_NAMES.forEach(d => {
                    const s = document.createElement('span');
                    s.className = 'flex-1 text-center';
                    s.textContent = d;
                    labelsEl.appendChild(s);
                });
            }

            selectBar(peakIdx >= 0 ? peakIdx : 0);
        }

        function buildArtworkThumbHTML(artist, track, caaReleaseMbid, caaId, sizeCls = 'w-11 h-11 rounded-xl', directUrl = null) {
            const artKey = makeArtKey(artist, track);
            const cached = getCachedArtwork(artist, track, caaReleaseMbid, caaId, directUrl);
            const [c1, c2] = getGradientBySeed(artist + track);
            const initial = escapeHTML((track || artist || '♪').trim().charAt(0).toUpperCase());

            return `
                <div class="relative ${sizeCls} overflow-hidden shrink-0 border border-white/10" style="background: linear-gradient(135deg, ${c1}, ${c2});">
                    <div class="${cached ? 'hidden' : ''} w-full h-full flex items-center justify-center keep-white font-black text-white/95 text-sm select-none">${initial}</div>
                    <img data-art-key="${escapeHTML(artKey)}" src="${cached ? escapeHTML(cached) : ''}" alt="" loading="lazy"
                         class="${cached ? '' : 'hidden'} w-full h-full object-cover"
                         onerror="this.classList.add('hidden'); this.previousElementSibling.classList.remove('hidden');">
                </div>
            `;
        }

        function renderGenreChart(data) {
            const listEl = document.getElementById('genre-chart-list');
            const countEl = document.getElementById('genre-sample-count');
            countEl.textContent = data.genreSampled > 0 ? `${data.genreSampled}곡 분석됨` : '데이터 수집 중';

            if (!data.genreBreakdown || data.genreBreakdown.length === 0) {
                listEl.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">앨범 커버/장르 데이터가 수집되면 자동으로 장르 비율이 표시됩니다.</div>`;
                return;
            }

            const barColors = [
                'from-lb-purple to-lb-orange',
                'from-sky-500 to-indigo-500',
                'from-emerald-400 to-teal-500',
                'from-pink-500 to-purple-500',
                'from-amber-400 to-orange-500',
                'from-slate-400 to-slate-500',
            ];

            listEl.innerHTML = data.genreBreakdown.map((g, idx) => `
                <div class="space-y-1">
                    <div class="flex items-center justify-between text-xs">
                        <span class="font-bold text-white">${escapeHTML(g.name)}</span>
                        <span class="font-extrabold text-slate-300">${g.pct}% <span class="text-slate-500 font-semibold">(${g.count}곡)</span></span>
                    </div>
                    <div class="w-full h-2 bg-lb-bg rounded-full overflow-hidden">
                        <div class="h-full rounded-full bg-gradient-to-r ${barColors[idx % barColors.length]}" style="width: ${Math.max(6, g.pct)}%"></div>
                    </div>
                </div>
            `).join('');
        }

        function renderRankings(data) {
            const pLabel = PERIOD_LABELS[state.period];
            document.getElementById('ranking-artist-period').textContent = pLabel;
            document.getElementById('ranking-track-period').textContent = pLabel;
            document.getElementById('ranking-source-note-text').textContent = data.usingOfficialStats
                ? `[서버연동] 공식 서버 통계(${pLabel}) + 이후 새 기록 실시간 합산`
                : `[실시간] ${pLabel} 조건 로드 로그(${data.loadedLogCount.toLocaleString()}곡) 기준 실시간 집계`;

            const artistsEl = document.getElementById('top-artists-list');
            const tracksEl = document.getElementById('top-tracks-list');
            const albumsEl = document.getElementById('top-albums-grid');

            if (data.topArtists.length === 0) {
                artistsEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">아직 집계된 아티스트가 없습니다.</div>`;
            } else {
                const maxC = data.topArtists[0].count || 1;
                artistsEl.innerHTML = data.topArtists.map((item, idx) => {
                    const pct = Math.max(8, Math.round((item.count / maxC) * 100));
                    const badge = idx === 0 ? 'bg-lb-orange text-white' : idx === 1 ? 'bg-lb-purple text-white' : 'bg-lb-elevated text-slate-300';
                    return `
                        <button type="button" data-detail-artist="${escapeHTML(item.name)}" data-detail-count="${item.count}"
                            class="artist-rank-item w-full text-left space-y-1.5 p-2 -mx-2 rounded-2xl hover:bg-white/[0.03] transition">
                            <div class="flex items-center justify-between gap-3">
                                <div class="flex items-center gap-3 min-w-0">
                                    <span class="w-6 h-6 rounded-lg text-xs font-extrabold flex items-center justify-center shrink-0 ${badge}">${idx + 1}</span>
                                    <span class="text-sm font-bold text-white truncate">${escapeHTML(item.name)}</span>
                                </div>
                                <span class="text-xs font-extrabold text-lb-lavender shrink-0">${item.count.toLocaleString()}회</span>
                            </div>
                            <div class="w-full h-1.5 bg-lb-bg rounded-full overflow-hidden">
                                <div class="h-full rounded-full bg-gradient-to-r from-lb-purple to-lb-orange" style="width:${pct}%"></div>
                            </div>
                        </button>
                    `;
                }).join('');

                artistsEl.querySelectorAll('.artist-rank-item').forEach(btn => {
                    btn.addEventListener('click', () => {
                        openDetailModal({
                            type: '아티스트',
                            title: btn.dataset.detailArtist,
                            subtitle: `${PERIOD_LABELS[state.period]} ${btn.dataset.detailCount}회 재생`,
                            artist: btn.dataset.detailArtist,
                            track: '',
                            metaLines: [`• 조회 기간: ${PERIOD_LABELS[state.period]}`, `• 재생 횟수: ${btn.dataset.detailCount}회`]
                        });
                    });
                });
            }

            if (data.topTracks.length === 0) {
                tracksEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">아직 집계된 곡이 없습니다.</div>`;
            } else {
                const maxT = data.topTracks[0].count || 1;
                tracksEl.innerHTML = data.topTracks.map((item, idx) => {
                    const pct = Math.max(8, Math.round((item.count / maxT) * 100));
                    return `
                        <button type="button" data-idx="${idx}"
                            class="track-rank-item w-full text-left space-y-1.5 p-2 -mx-2 rounded-2xl hover:bg-white/[0.03] transition">
                            <div class="flex items-center justify-between gap-3">
                                <div class="flex items-center gap-3 min-w-0">
                                    ${buildArtworkThumbHTML(item.artist, item.track, item.caaReleaseMbid, item.caaId, 'w-10 h-10 rounded-xl')}
                                    <div class="min-w-0">
                                        <p class="text-sm font-bold text-white truncate">${idx + 1}. ${escapeHTML(item.track)}</p>
                                        <p class="text-[11px] text-slate-400 truncate">${escapeHTML(item.artist)}</p>
                                    </div>
                                </div>
                                <span class="text-xs font-extrabold text-lb-orange shrink-0">${item.count.toLocaleString()}회</span>
                            </div>
                            <div class="w-full h-1.5 bg-lb-bg rounded-full overflow-hidden">
                                <div class="h-full rounded-full bg-gradient-to-r from-lb-orange to-amber-400" style="width:${pct}%"></div>
                            </div>
                        </button>
                    `;
                }).join('');

                tracksEl.querySelectorAll('.track-rank-item').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const item = data.topTracks[Number(btn.dataset.idx)];
                        openDetailModal({
                            type: '트랙 랭킹',
                            title: item.track,
                            subtitle: item.artist,
                            artist: item.artist,
                            track: item.track,
                            caaReleaseMbid: item.caaReleaseMbid,
                            caaId: item.caaId,
                            metaLines: [
                                `• 재생 횟수: ${item.count.toLocaleString()}회 (${PERIOD_LABELS[state.period]})`,
                                item.album ? `• 앨범: ${item.album}` : '• 앨범 정보: 싱글 / 미등록'
                            ]
                        });
                    });
                });
            }

            if (data.topAlbums.length === 0) {
                albumsEl.innerHTML = `<div class="col-span-full py-8 text-center text-xs text-slate-500">기록이 쌓이면 앨범 커버 갤러리가 채워집니다.</div>`;
            } else {
                albumsEl.innerHTML = data.topAlbums.map((alb, idx) => `
                    <button type="button" data-idx="${idx}" class="album-gallery-item group text-left space-y-1.5 focus:outline-none">
                        <div class="w-full aspect-square rounded-2xl overflow-hidden border border-white/10 group-hover:scale-[1.03] transition shadow-lg">
                            ${buildArtworkThumbHTML(alb.artist, alb.track || alb.title, alb.caaReleaseMbid, alb.caaId, 'w-full h-full rounded-none border-0')}
                        </div>
                        <p class="text-xs font-bold text-white truncate">${escapeHTML(alb.title)}</p>
                        <p class="text-[10px] text-slate-400 truncate">${escapeHTML(alb.artist)} · ${alb.count}회</p>
                    </button>
                `).join('');

                albumsEl.querySelectorAll('.album-gallery-item').forEach(btn => {
                    btn.addEventListener('click', () => {
                        const alb = data.topAlbums[Number(btn.dataset.idx)];
                        openDetailModal({
                            type: '앨범 / 커버',
                            title: alb.title,
                            subtitle: alb.artist,
                            artist: alb.artist,
                            track: alb.track || alb.title,
                            caaReleaseMbid: alb.caaReleaseMbid,
                            caaId: alb.caaId,
                            metaLines: [`• 기간 내 재생: ${alb.count}회`]
                        });
                    });
                });
            }
        }

        function formatCompactDateTimeKR(unixSec) {
            const d = new Date(unixSec * 1000);
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const mm = String(d.getMinutes()).padStart(2, '0');
            return `${y}.${m}.${day} ${hh}:${mm}`;
        }

        function renderTimeline(data) {
            const listEl = document.getElementById('recent-listens-list');
            const query = state.searchQuery.trim().toLowerCase();
            const queryNorm = normalizeMatchText(query);
            const clearBtn = document.getElementById('btn-clear-search');
            clearBtn.classList.toggle('hidden', !query);

            const filtered = data.recentListens.filter(item => {
                if (!query) return true;
                const matchRaw = item.track.toLowerCase().includes(query)
                    || item.artist.toLowerCase().includes(query)
                    || (item.album && item.album.toLowerCase().includes(query));
                if (matchRaw) return true;
                if (!queryNorm) return false;
                return normalizeMatchText(item.track).includes(queryNorm)
                    || normalizeMatchText(item.artist).includes(queryNorm)
                    || (item.album && normalizeMatchText(item.album).includes(queryNorm));
            });

            document.getElementById('timeline-count-desc').textContent = query
                ? `'${state.searchQuery}' 검색 결과 ${filtered.length}곡`
                : `현재 로드된 ${filtered.length}곡의 재생 기록`;

            const loadMoreContainer = document.getElementById('load-more-container');
            loadMoreContainer.classList.toggle('hidden', !state.liveData.hasMore || !data.username);

            if (filtered.length === 0) {
                listEl.innerHTML = `
                    <div class="py-12 text-center space-y-2">
                        <p class="text-sm font-bold text-slate-300">${query ? '일치하는 기록이 없습니다.' : '아직 재생 기록이 비어 있습니다.'}</p>
                        <p class="text-xs text-slate-500">${query ? '검색어를 지우고 다시 확인해 보세요.' : '노래를 재생하면 이곳에 자동으로 표시됩니다.'}</p>
                    </div>
                `;
                return;
            }

            listEl.innerHTML = filtered.map((item, idx) => `
                <button type="button" data-idx="${idx}"
                    class="timeline-row w-full text-left py-3 px-2 -mx-2 flex items-center justify-between gap-3 hover:bg-white/[0.03] rounded-2xl transition">
                    <div class="flex items-center gap-3 min-w-0">
                        ${buildArtworkThumbHTML(item.artist, item.track, item.caaReleaseMbid, item.caaId, 'w-11 h-11 rounded-xl')}
                        <div class="min-w-0">
                            <p class="text-sm font-bold text-white truncate">${escapeHTML(item.track)}</p>
                            <p class="text-xs text-slate-400 truncate">${escapeHTML(item.artist)}${item.album ? ` · <span class="text-slate-500">${escapeHTML(item.album)}</span>` : ''}</p>
                        </div>
                    </div>
                    <div class="text-right shrink-0 leading-tight">
                        <p class="text-[11px] font-bold text-slate-300 tabular-nums">${formatCompactDateTimeKR(item.listenedAt)}</p>
                        <p class="text-[10px] font-semibold text-slate-500 mt-0.5">${formatRelativeTimeKR(item.listenedAt)}</p>
                    </div>
                </button>
            `).join('');

            listEl.querySelectorAll('.timeline-row').forEach(row => {
                row.addEventListener('click', () => {
                    const item = filtered[Number(row.dataset.idx)];
                    openDetailModal({
                        type: '재생 기록',
                        title: item.track,
                        subtitle: item.artist,
                        artist: item.artist,
                        track: item.track,
                        caaReleaseMbid: item.caaReleaseMbid,
                        caaId: item.caaId,
                        metaLines: [
                            `• 재생 시각: ${formatExactDateKR(item.listenedAt)}`,
                            item.album ? `• 앨범: ${item.album}` : '• 앨범 정보 없음'
                        ]
                    });
                });
            });
        }


        const jukeboxState = { melonPlaylists: {}, usPlaylists: {}, jpPlaylists: {}, loaded: false, activeAccountKey: null };
        function syncJukeboxAccountPrefs() {
            const curKey = typeof getJukeboxAccountKey === 'function' ? getJukeboxAccountKey() : '__guest__';
            if (jukeboxState.activeAccountKey === curKey) return;
            if (typeof applyJukeboxPrefsForActiveAccount === 'function') {
                applyJukeboxPrefsForActiveAccount();
            }
            jukeboxState.activeAccountKey = curKey;
            populateJukeboxYearSelects();
            updateJukeboxBadge();
        }
        async function initJukeboxData() {
            const ts = Date.now();
            const fetchJsonSafe = async (path) => {
                try {
                    const res = await fetch(`${path}?t=${ts}`);
                    if (!res.ok) return {};
                    const j = await res.json();
                    return (j && typeof j === 'object') ? j : {};
                } catch {
                    return {};
                }
            };
            const [krPl, usPl, jpPl] = await Promise.all([
                fetchJsonSafe('./melon-playlists.json'),
                fetchJsonSafe('./us-playlists.json'),
                fetchJsonSafe('./jp-playlists.json'),
            ]);
            jukeboxState.melonPlaylists = krPl;
            jukeboxState.usPlaylists = usPl;
            jukeboxState.jpPlaylists = jpPl;
            jukeboxState.loaded = true;
            if (typeof applyJukeboxPrefsForActiveAccount === 'function') {
                jukeboxState.activeAccountKey = applyJukeboxPrefsForActiveAccount();
            }
            populateJukeboxYearSelects();
            updateJukeboxBadge();
        }
        function buildYearOptionsHTML(startY, endY) {
            const opts = [];
            for (let y = endY; y >= startY; y--) opts.push(`<option value="${y}">${y}년</option>`);
            return opts.join('');
        }
        function persistJukeboxSettings() {
            if (typeof saveJukeboxPrefsForActiveAccount === 'function') {
                jukeboxState.activeAccountKey = saveJukeboxPrefsForActiveAccount();
            } else {
                safeStorage.set('lbkr_settings_v2', settings);
            }
            updateJukeboxBadge();
        }
        function populateJukeboxYearSelects() {
            if (typeof applyJukeboxPrefsForActiveAccount === 'function') {
                jukeboxState.activeAccountKey = applyJukeboxPrefsForActiveAccount();
            }
            const minEl = document.getElementById('jukebox-min-year');
            const maxEl = document.getElementById('jukebox-max-year');
            const usMinEl = document.getElementById('jukebox-us-min-year');
            const usMaxEl = document.getElementById('jukebox-us-max-year');
            const jpMinEl = document.getElementById('jukebox-jp-min-year');
            const jpMaxEl = document.getElementById('jukebox-jp-max-year');
            const incD = document.getElementById('jukebox-inc-daily');
            const incM = document.getElementById('jukebox-inc-melon');
            const incUs = document.getElementById('jukebox-inc-us');
            const incJp = document.getElementById('jukebox-inc-jp');

            if (minEl && maxEl) {
                const krOpts = buildYearOptionsHTML(1964, 2025);
                minEl.innerHTML = krOpts; maxEl.innerHTML = krOpts;
                minEl.value = String(settings.jukeboxMinYear || 2000);
                maxEl.value = String(settings.jukeboxMaxYear || 2025);
            }
            if (usMinEl && usMaxEl) {
                const usOpts = buildYearOptionsHTML(1959, 2025);
                usMinEl.innerHTML = usOpts; usMaxEl.innerHTML = usOpts;
                usMinEl.value = String(settings.jukeboxUsMinYear || 1990);
                usMaxEl.value = String(settings.jukeboxUsMaxYear || 2025);
            }
            if (jpMinEl && jpMaxEl) {
                const jpOpts = buildYearOptionsHTML(1990, 2025);
                jpMinEl.innerHTML = jpOpts; jpMaxEl.innerHTML = jpOpts;
                jpMinEl.value = String(settings.jukeboxJpMinYear || 1990);
                jpMaxEl.value = String(settings.jukeboxJpMaxYear || 2025);
            }

            if (incD) incD.checked = settings.jukeboxIncDaily !== false;
            if (incM) incM.checked = settings.jukeboxIncMelon !== false;
            if (incUs) incUs.checked = settings.jukeboxIncUs !== false;
            if (incJp) incJp.checked = settings.jukeboxIncJp !== false;

            const bindOnce = (el, handler) => {
                if (!el || el.dataset.jbBound) return;
                el.dataset.jbBound = '1';
                el.addEventListener('change', handler);
            };
            bindOnce(minEl, () => { settings.jukeboxMinYear = Number(minEl.value); persistJukeboxSettings(); });
            bindOnce(maxEl, () => { settings.jukeboxMaxYear = Number(maxEl.value); persistJukeboxSettings(); });
            bindOnce(incD, () => { settings.jukeboxIncDaily = incD.checked; persistJukeboxSettings(); });
            bindOnce(incM, () => { settings.jukeboxIncMelon = incM.checked; persistJukeboxSettings(); });
            bindOnce(usMinEl, () => { settings.jukeboxUsMinYear = Number(usMinEl.value); persistJukeboxSettings(); });
            bindOnce(usMaxEl, () => { settings.jukeboxUsMaxYear = Number(usMaxEl.value); persistJukeboxSettings(); });
            bindOnce(jpMinEl, () => { settings.jukeboxJpMinYear = Number(jpMinEl.value); persistJukeboxSettings(); });
            bindOnce(jpMaxEl, () => { settings.jukeboxJpMaxYear = Number(jpMaxEl.value); persistJukeboxSettings(); });
            bindOnce(incUs, () => { settings.jukeboxIncUs = incUs.checked; persistJukeboxSettings(); });
            bindOnce(incJp, () => { settings.jukeboxIncJp = incJp.checked; persistJukeboxSettings(); });
        }
        function getJukeboxPlaylistPool() {
            const pool = [];
            if (settings.jukeboxIncDaily !== false) {
                const activeUser = (getActiveUsername() || '').trim().toLowerCase();
                Object.entries(state.quickPlaylistsRaw || {}).forEach(([name, url]) => {
                    if (typeof url !== 'string' || !url.startsWith('http')) return;
                    if (/\([^)]+\)/.test(name) && (!activeUser || !name.toLowerCase().includes(`(${activeUser})`))) return;
                    pool.push({ title: name, url });
                });
            }
            if (settings.jukeboxIncMelon !== false) {
                const minY = Math.min(Number(settings.jukeboxMinYear) || 2000, Number(settings.jukeboxMaxYear) || 2025);
                const maxY = Math.max(Number(settings.jukeboxMinYear) || 2000, Number(settings.jukeboxMaxYear) || 2025);
                Object.entries(jukeboxState.melonPlaylists || {}).forEach(([yStr, url]) => {
                    const y = Number(yStr);
                    if (!y || y < minY || y > maxY || typeof url !== 'string' || !url.startsWith('http')) return;
                    pool.push({ title: `🍈 [멜론] ${y}년 연간 TOP 100`, url });
                });
            }
            if (settings.jukeboxIncUs !== false) {
                const minY = Math.min(Number(settings.jukeboxUsMinYear) || 1990, Number(settings.jukeboxUsMaxYear) || 2025);
                const maxY = Math.max(Number(settings.jukeboxUsMinYear) || 1990, Number(settings.jukeboxUsMaxYear) || 2025);
                Object.entries(jukeboxState.usPlaylists || {}).forEach(([yStr, url]) => {
                    const y = Number(yStr);
                    if (!y || y < minY || y > maxY || typeof url !== 'string' || !url.startsWith('http')) return;
                    pool.push({ title: `🇺🇸 [빌보드] ${y}년 연간 TOP 50`, url });
                });
            }
            if (settings.jukeboxIncJp !== false) {
                const minY = Math.min(Number(settings.jukeboxJpMinYear) || 1990, Number(settings.jukeboxJpMaxYear) || 2025);
                const maxY = Math.max(Number(settings.jukeboxJpMinYear) || 1990, Number(settings.jukeboxJpMaxYear) || 2025);
                Object.entries(jukeboxState.jpPlaylists || {}).forEach(([yStr, url]) => {
                    const y = Number(yStr);
                    if (!y || y < minY || y > maxY || typeof url !== 'string' || !url.startsWith('http')) return;
                    pool.push({ title: `🇯🇵 [일본] ${y}년 연간 TOP 50`, url });
                });
            }
            return pool;
        }
        function updateJukeboxBadge() {
            const badge = document.getElementById('jukebox-pool-badge');
            if (!badge) return;
            const pool = getJukeboxPlaylistPool();
            const flags = [];
            if (settings.jukeboxIncMelon !== false && Object.keys(jukeboxState.melonPlaylists || {}).length > 0) flags.push('🇰🇷');
            if (settings.jukeboxIncUs !== false && Object.keys(jukeboxState.usPlaylists || {}).length > 0) flags.push('🇺🇸');
            if (settings.jukeboxIncJp !== false && Object.keys(jukeboxState.jpPlaylists || {}).length > 0) flags.push('🇯🇵');
            badge.textContent = flags.length > 0 ? `후보 ${pool.length}개 (${flags.join('·')})` : `후보 ${pool.length}개`;
        }
        function playRandomJukeboxPlaylist() {
            const pool = getJukeboxPlaylistPool();
            if (pool.length === 0) { showToast('선택된 조건에 맞는 플레이리스트가 없습니다.', 'error'); return; }
            const pick = pool[Math.floor(Math.random() * pool.length)];
            const lastEl = document.getElementById('jukebox-last-picked');
            if (lastEl) lastEl.textContent = `최근 선택: ${pick.title}`;
            showToast(`🚗 '${pick.title}' 실행합니다!`, 'success');
            window.open(buildPlaylistOpenURL(pick.url), '_blank', 'noopener,noreferrer');
        }

