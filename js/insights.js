/**
 * ============================================================================
 * [js/insights.js] 파이썬 심층 인사이트 (insights.json) & 통합 검색
 * - 통합 검색 모달 (내 재생 기록 · 멜론 역대 · 한·미·일 차트 동시 검색)
 * - 6각형 능력치 레이더, 음악 나이, 업적, 힙스터 지수, 계절·날씨 음악,
 *   교대근무 출퇴근 리포트, 타임캡슐, 아티스트 입덕사, 최애곡 이상형 월드컵
 * - 한·미·일 동시 차트인 & 급상승 역주행 트렌드 박스
 * ============================================================================
 */

        function openGlobalSearchModal() {
            const modal = document.getElementById('global-search-modal');
            const input = document.getElementById('global-search-input');
            if (!modal) return;
            modal.classList.remove('hidden'); modal.classList.add('flex');
            setTimeout(() => input && input.focus(), 60);
            if (!melonExplorerState.data) {
                fetch(`./melon-yearly.json?t=${Date.now()}`).then(r => r.ok ? r.json() : null).then(d => {
                    if (d) { melonExplorerState.data = d; if (input && input.value.trim()) runGlobalSearch(input.value); }
                }).catch(() => {});
            }
            if (!artistChannelCache && typeof loadArtistChannelCache === 'function') {
                loadArtistChannelCache().then(() => {
                    if (input && input.value.trim()) runGlobalSearch(input.value);
                }).catch(() => {});
            }
        }
        function closeGlobalSearchModal() {
            const m = document.getElementById('global-search-modal');
            if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
        }
        function runGlobalSearch(rawQuery) {
            const resEl = document.getElementById('global-search-results');
            if (!resEl) return;
            const q = String(rawQuery || '').trim().toLowerCase();
            if (!q) { resEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">가수 이름이나 곡 제목을 입력하면 내 기록·멜론 역대·실시간 차트를 한 번에 찾아줍니다.</div>`; return; }

            const myMap = new Map();
            ((state.computed && state.computed.recentListens) || []).forEach(l => {
                if (l.track.toLowerCase().includes(q) || l.artist.toLowerCase().includes(q)) {
                    const k = `${l.artist}|||${l.track}`;
                    const prev = myMap.get(k) || { artist: l.artist, track: l.track, count: 0 };
                    prev.count += 1; myMap.set(k, prev);
                }
            });
            const myHits = Array.from(myMap.values()).sort((a, b) => b.count - a.count).slice(0, 12);

            const melonHits = [];
            const yearsObj = (melonExplorerState.data && melonExplorerState.data.years) || {};
            Object.keys(yearsObj).sort((a, b) => Number(b) - Number(a)).forEach(y => {
                (yearsObj[y] || []).forEach(it => {
                    if (String(it.track || '').toLowerCase().includes(q) || String(it.artist || '').toLowerCase().includes(q)) {
                        melonHits.push({ year: y, rank: it.rank, artist: it.artist, track: it.track });
                    }
                });
            });

            const chartHits = [];
            const cLbl = { kr: '🇰🇷', us: '🇺🇸', jp: '🇯🇵' };
            const countries = (archiveState.data && archiveState.data.countries) || {};
            ['kr', 'us', 'jp'].forEach(c => {
                ((countries[c] && countries[c].daily && countries[c].daily.rankings) || []).forEach(it => {
                    if (String(it.track || '').toLowerCase().includes(q) || String(it.artist || '').toLowerCase().includes(q)) {
                        chartHits.push({ country: cLbl[c], rank: it.rank, artist: it.artist, track: it.track, videoId: it.videoId });
                    }
                });
            });

            const artistShortcutMap = new Map();
            const pushArtistCandidate = (name) => {
                const clean = String(name || '').trim();
                if (!clean) return;
                const key = normalizeMatchText(clean) || clean.toLowerCase();
                if (!artistShortcutMap.has(key)) {
                    artistShortcutMap.set(key, clean);
                }
            };

            if (artistChannelCache) {
                const qNorm = normalizeMatchText(rawQuery);
                Object.entries(artistChannelCache).forEach(([name, bid]) => {
                    if (!bid) return;
                    const nLow = name.toLowerCase();
                    const nNorm = normalizeMatchText(name);
                    if (nLow.includes(q) || (qNorm && nNorm && nNorm.includes(qNorm))) {
                        pushArtistCandidate(name);
                    }
                });
            }
            myHits.forEach(it => { if (String(it.artist || '').toLowerCase().includes(q)) pushArtistCandidate(it.artist); });
            melonHits.forEach(it => { if (String(it.artist || '').toLowerCase().includes(q)) pushArtistCandidate(it.artist); });
            chartHits.forEach(it => { if (String(it.artist || '').toLowerCase().includes(q)) pushArtistCandidate(it.artist); });
            if (artistShortcutMap.size === 0) {
                pushArtistCandidate(String(rawQuery || '').trim());
            }

            const artistShortcuts = Array.from(artistShortcutMap.values())
                .map(name => ({ name, ...getYouTubeMusicArtistURL(name) }))
                .sort((a, b) => Number(b.isDirect) - Number(a.isDirect))
                .slice(0, 5);

            let out = '';
            if (artistShortcuts.length) {
                out += `<div class="space-y-2"><h4 class="text-xs font-extrabold text-rose-400">🎤 YouTube Music 아티스트 탭 바로가기</h4><div class="divide-y divide-lb-border/60 rounded-2xl bg-lb-bg/80 border border-lb-border px-3">${artistShortcuts.map(a => `<a href="${escapeHTML(a.url)}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 py-2.5 hover:opacity-85 transition"><div class="min-w-0"><p class="text-xs sm:text-sm font-extrabold text-white truncate">${escapeHTML(a.matchedArtist || a.name)}</p><p class="text-[11px] text-slate-400 truncate">${a.isDirect ? '공식 아티스트 채널로 바로 이동' : 'YouTube Music 검색 결과로 이동'}</p></div><span class="px-2.5 py-1 rounded-xl text-[11px] font-extrabold shrink-0 ${a.isDirect ? 'bg-sp-green text-sp-fg' : 'bg-lb-elevated text-slate-200 border border-lb-border'}">${a.isDirect ? '채널 직행 ↗' : 'YTM 검색 ↗'}</span></a>`).join('')}</div></div>`;
            }

            if (!myHits.length && !melonHits.length && !chartHits.length) {
                out += `<div class="py-6 text-center text-xs text-slate-500">'${escapeHTML(rawQuery)}'에 대한 내 기록·차트 검색 결과는 없습니다. 위 버튼으로 YouTube Music에서 바로 열 수 있습니다.</div>`;
                resEl.innerHTML = out;
                return;
            }
            if (myHits.length) {
                out += `<div class="space-y-2"><h4 class="text-xs font-extrabold text-sp-green">🎧 내 재생 기록 (${myHits.length}곡)</h4><div class="divide-y divide-lb-border/60 rounded-2xl bg-lb-bg/80 border border-lb-border px-3">${myHits.map(it => `<a href="${escapeHTML(getYouTubeMusicSearchURL(it.artist, it.track))}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 py-2.5 hover:opacity-85 transition"><div class="min-w-0"><p class="text-xs sm:text-sm font-bold text-white truncate">${escapeHTML(it.track)}</p><p class="text-[11px] text-slate-400 truncate">${escapeHTML(it.artist)}</p></div><span class="px-2 py-0.5 rounded-lg bg-sp-green/15 text-sp-green text-[11px] font-extrabold shrink-0">${it.count}회</span></a>`).join('')}</div></div>`;
            }
            if (melonHits.length) {
                const topA = melonHits[0].artist;
                out += `<div class="space-y-2"><div class="flex items-center justify-between gap-2"><h4 class="text-xs font-extrabold text-lb-orange">🍈 멜론 역대 연간 차트 (${melonHits.length}건)</h4><button type="button" data-ah-artist="${escapeHTML(topA)}" class="ah-open-btn px-2.5 py-1 rounded-lg bg-lb-elevated hover:bg-sp-green hover:text-sp-fg text-[11px] font-bold text-slate-200 transition">🏅 '${escapeHTML(topA)}' 업적 보기</button></div><div class="divide-y divide-lb-border/60 rounded-2xl bg-lb-bg/80 border border-lb-border px-3">${melonHits.slice(0, 20).map(it => `<a href="${escapeHTML(getYouTubeMusicSearchURL(it.artist, it.track))}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 py-2.5 hover:opacity-85 transition"><div class="flex items-center gap-2 min-w-0"><span class="px-1.5 py-0.5 rounded bg-lb-elevated text-[10px] font-black text-white shrink-0">${it.year}</span><span class="text-[11px] font-extrabold text-lb-orange w-7 shrink-0">#${it.rank}</span><div class="min-w-0"><p class="text-xs sm:text-sm font-bold text-white truncate">${escapeHTML(it.track)}</p><p class="text-[11px] text-slate-400 truncate">${escapeHTML(it.artist)}</p></div></div><span class="text-xs text-slate-400 shrink-0">▶</span></a>`).join('')}</div></div>`;
            }
            if (chartHits.length) {
                out += `<div class="space-y-2"><h4 class="text-xs font-extrabold text-sky-400">🔥 한·미·일 통합 차트 (${chartHits.length}건)</h4><div class="divide-y divide-lb-border/60 rounded-2xl bg-lb-bg/80 border border-lb-border px-3">${chartHits.slice(0, 15).map(it => `<a href="${escapeHTML(getYouTubeMusicWatchURL(it.videoId, it.artist, it.track))}" target="_blank" rel="noopener noreferrer" class="flex items-center justify-between gap-2 py-2.5 hover:opacity-85 transition"><div class="flex items-center gap-2 min-w-0"><span class="text-sm shrink-0">${it.country}</span><span class="text-[11px] font-extrabold text-sky-300 w-7 shrink-0">#${it.rank}</span><div class="min-w-0"><p class="text-xs sm:text-sm font-bold text-white truncate">${escapeHTML(it.track)}</p><p class="text-[11px] text-slate-400 truncate">${escapeHTML(it.artist)}</p></div></div><span class="text-xs text-slate-400 shrink-0">▶</span></a>`).join('')}</div></div>`;
            }
            resEl.innerHTML = out;
        }


        // =====================================================================
        // 🧠 파이썬 심층 인사이트 (insights.json) 렌더러
        // =====================================================================
        const insightsState = {
            data: null,
            activeTab: 'radar',
            trendTab: 'global',
            commuteView: 'overall', // 'overall' | '데이' | '오피스' | '스윙' | 'GY'
        };

        async function loadInsightsData() {
            try {
                const res = await fetch(`./insights.json?t=${Date.now()}`);
                if (!res.ok) throw new Error('NO_INSIGHTS');
                insightsState.data = await res.json();
            } catch {
                insightsState.data = null;
            }
            renderInsightsWidget();
            renderChartTrendsBox();
        }

        function getInsightsUserBucket() {
            const active = (getActiveUsername() || '').trim().toLowerCase();
            if (!active) return null;
            const users = (insightsState.data && insightsState.data.users) || {};
            const keys = Object.keys(users);
            const match = keys.find(k => k.toLowerCase() === active);
            if (!match) return null;
            return { username: match, data: users[match] };
        }

        function buildHexRadarSVG(scores) {
            if (!scores || scores.length < 6) return '';
            const cx = 130, cy = 120, rMax = 76;
            const ptsForScale = (scale) => scores.map((_, i) => {
                const ang = (-Math.PI / 2) + (i * Math.PI * 2 / 6);
                return `${(cx + Math.cos(ang) * rMax * scale).toFixed(1)},${(cy + Math.sin(ang) * rMax * scale).toFixed(1)}`;
            }).join(' ');

            const dataPts = scores.map((s, i) => {
                const ang = (-Math.PI / 2) + (i * Math.PI * 2 / 6);
                const ratio = Math.max(0.12, Math.min(1, (Number(s.value) || 0) / 100));
                return {
                    x: cx + Math.cos(ang) * rMax * ratio,
                    y: cy + Math.sin(ang) * rMax * ratio,
                    lx: cx + Math.cos(ang) * (rMax + 24),
                    ly: cy + Math.sin(ang) * (rMax + 20),
                    label: s.label,
                    value: s.value,
                };
            });

            const axes = scores.map((_, i) => {
                const ang = (-Math.PI / 2) + (i * Math.PI * 2 / 6);
                return `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(ang) * rMax).toFixed(1)}" y2="${(cy + Math.sin(ang) * rMax).toFixed(1)}" stroke="currentColor" stroke-opacity="0.14" stroke-width="1"/>`;
            }).join('');

            return `
                <svg viewBox="0 0 260 240" class="w-full max-w-[260px] mx-auto text-slate-300">
                    ${[0.33, 0.66, 1.0].map(sc => `<polygon points="${ptsForScale(sc)}" fill="none" stroke="currentColor" stroke-opacity="0.16" stroke-width="1"/>`).join('')}
                    ${axes}
                    <polygon points="${dataPts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}"
                        fill="rgb(var(--c-accent))" fill-opacity="0.28" stroke="rgb(var(--c-accent))" stroke-width="2.5" stroke-linejoin="round"/>
                    ${dataPts.map(p => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.8" fill="rgb(var(--c-accent-bright))"/>`).join('')}
                    ${dataPts.map(p => `<text x="${p.lx.toFixed(1)}" y="${p.ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="currentColor" font-size="11" font-weight="800">${escapeHTML(p.label)}</text>`).join('')}
                </svg>
            `;
        }

        function buildSparklineSVG(vals) {
            const arr = (vals && vals.length) ? vals : [0, 0, 0, 0, 0, 0];
            const maxV = Math.max(...arr, 1);
            const w = 92, h = 28, pad = 3;
            const pts = arr.map((v, i) => {
                const x = pad + (i * (w - pad * 2)) / Math.max(1, arr.length - 1);
                const y = (h - pad) - ((v / maxV) * (h - pad * 2));
                return `${x.toFixed(1)},${y.toFixed(1)}`;
            }).join(' ');
            return `<svg viewBox="0 0 ${w} ${h}" class="w-24 h-7 shrink-0"><polyline fill="none" stroke="rgb(var(--c-accent))" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" points="${pts}"/></svg>`;
        }

        function renderInsightsWidget() {
            const descEl = document.getElementById('insights-meta-desc');
            const badgeEl = document.getElementById('insights-badge');
            const bodyEl = document.getElementById('insights-content');
            if (!bodyEl) return;

            document.querySelectorAll('.insight-tab-btn').forEach(btn => {
                const active = btn.dataset.itab === insightsState.activeTab;
                btn.className = active
                    ? 'insight-tab-btn shrink-0 py-1.5 px-3 rounded-xl text-[11px] font-extrabold bg-sp-green text-sp-fg transition'
                    : 'insight-tab-btn shrink-0 py-1.5 px-3 rounded-xl text-[11px] font-bold text-slate-400 hover:text-white transition';
            });

            const found = getInsightsUserBucket();
            const activeUser = (getActiveUsername() || '').trim();
            if (!found || !found.data) {
                if (!activeUser) {
                    if (descEl) descEl.textContent = '계정 미연동 상태입니다. 설정(⚙️)에서 본인 아이디를 입력해 주세요.';
                    if (badgeEl) badgeEl.textContent = '미연동';
                    bodyEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-500 rounded-2xl bg-lb-bg border border-lb-border">상단 설정(⚙️)에서 본인의 ListenBrainz 아이디를 연동하면<br>나만의 음악 나이 · 6각형 능력치 · 업적 · 월드컵이 표시됩니다.</div>`;
                } else {
                    if (descEl) descEl.textContent = `@${activeUser} · 아직 생성된 인사이트가 없습니다.`;
                    if (badgeEl) badgeEl.textContent = '대기 중';
                    bodyEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-500 rounded-2xl bg-lb-bg border border-lb-border">@${escapeHTML(activeUser)} 계정의 인사이트가 아직 없습니다.<br>텔레그램 <strong class="text-white">/add ${escapeHTML(activeUser)}</strong> 등록 후 워크플로우가 1회 실행되면 자동으로 채워집니다.</div>`;
                }
                return;
            }

            const u = found.data;
            if (descEl) descEl.textContent = `@${found.username} · 누적 ${(u.totalAnalyzed || 0).toLocaleString()}곡 분석 (${insightsState.data.updatedAt || ''})`;
            if (badgeEl && u.radar && u.radar.badge) badgeEl.textContent = u.radar.badge;

            const tab = insightsState.activeTab;
            if (tab === 'radar') {
                const r = u.radar || { scores: [], badge: '', summary: '' };
                bodyEl.innerHTML = `
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
                        <div class="flex flex-col items-center">${buildHexRadarSVG(r.scores)}</div>
                        <div class="space-y-3">
                            <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5">
                                <p class="text-sm font-black text-white">${escapeHTML(r.badge || '🎧 음악 능력치')}</p>
                                <p class="text-xs text-slate-400 mt-0.5">${escapeHTML(r.summary || '')}</p>
                            </div>
                            <div class="grid grid-cols-2 gap-2">
                                ${(r.scores || []).map(s => `
                                    <div class="rounded-xl bg-lb-bg/80 border border-lb-border px-3 py-2 flex items-center justify-between text-xs">
                                        <span class="font-bold text-slate-300">${escapeHTML(s.label)}</span>
                                        <span class="font-black text-sp-green">${s.value}점</span>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>
                `;
                const sqlRadar = u.sqlAnalytics || null;
                if (sqlRadar && sqlRadar.friendCompatibility && sqlRadar.friendCompatibility.length) {
                    bodyEl.innerHTML += `
                        <div class="mt-4 rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-2.5">
                            <div class="flex items-center justify-between">
                                <p class="text-xs font-extrabold text-white">🤝 친구들과의 음악 궁합 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                <span class="text-[10px] text-slate-400">아티스트 취향 일치율</span>
                            </div>
                            <div class="space-y-2">
                                ${sqlRadar.friendCompatibility.map(fc => `
                                    <div class="rounded-xl bg-lb-card/80 border border-lb-border/70 p-2.5 space-y-1.5">
                                        <div class="flex items-center justify-between gap-2 text-xs">
                                            <span class="font-black text-white truncate">@${escapeHTML(fc.friend)}</span>
                                            <span class="font-black text-sp-green shrink-0">${fc.matchPct}% 일치</span>
                                        </div>
                                        <div class="w-full h-1.5 bg-lb-bg rounded-full overflow-hidden">
                                            <div class="h-full rounded-full bg-gradient-to-r from-sp-green to-sky-400" style="width:${Math.max(4, Math.min(100, fc.matchPct))}%"></div>
                                        </div>
                                        <div class="flex items-center justify-between gap-2 text-[10px] text-slate-400 flex-wrap">
                                            <span>겹치는 가수 ${fc.sharedArtists}명 · 곡 ${fc.sharedTracks}곡</span>
                                            ${fc.sharedTopTrack ? `<a href="${escapeHTML(getYouTubeMusicSearchURL(fc.sharedTopTrack.artist, fc.sharedTopTrack.track))}" target="_blank" rel="noopener noreferrer" class="text-lb-orange hover:underline truncate max-w-[180px]">🎵 공통 최애: ${escapeHTML(fc.sharedTopTrack.track)}</a>` : ''}
                                        </div>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    `;
                }
            } else if (tab === 'age') {
                const age = u.musicAge || {};
                if (!age.avgYear) {
                    bodyEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-500">연도 매칭 가능한 곡이 아직 부족합니다.</div>`;
                    return;
                }
                bodyEl.innerHTML = `
                    <div class="space-y-4">
                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                                <p class="text-xs font-bold text-slate-400">나의 평균 음악 시대</p>
                                <p class="text-3xl font-black text-white mt-0.5">${age.avgYear}년 <span class="text-xs font-bold text-lb-orange">(${escapeHTML(age.goldenDecade || '')} 최애)</span></p>
                                <p class="text-xs text-slate-300 mt-1">${escapeHTML(age.comment || '')}</p>
                            </div>
                            <div class="px-3.5 py-2 rounded-2xl bg-sp-green/15 border border-sp-green/30 text-center shrink-0">
                                <p class="text-[10px] font-bold text-sp-green">최애 황금기</p>
                                <p class="text-lg font-black text-white">${age.goldenYear}년</p>
                            </div>
                        </div>
                        <div class="space-y-2">
                            ${(age.decades || []).map(d => `
                                <div class="space-y-1">
                                    <div class="flex items-center justify-between text-xs">
                                        <span class="font-bold text-white">${escapeHTML(d.label)}</span>
                                        <span class="font-extrabold text-slate-300">${d.pct}% <span class="text-slate-500 font-semibold">(${d.count}곡)</span></span>
                                    </div>
                                    <div class="w-full h-2 bg-lb-bg rounded-full overflow-hidden">
                                        <div class="h-full rounded-full bg-gradient-to-r from-lb-purple to-lb-orange" style="width:${Math.max(4, d.pct)}%"></div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
                const sqlAge = u.sqlAnalytics || null;
                if (sqlAge) {
                    const countries = sqlAge.pokedexByCountry || [];
                    const topYears = sqlAge.melonPokedexTopYears || [];
                    const pSum = sqlAge.melonPokedexSummary || { uniqueTracks: 0 };

                    if (countries.length || topYears.length) {
                        bodyEl.innerHTML += `
                            <div class="mt-4 rounded-2xl bg-lb-bg/80 border border-lb-border p-4 space-y-3">
                                <div class="flex items-center justify-between gap-2 flex-wrap">
                                    <p class="text-xs font-extrabold text-white">🌏 한·미·일 연간 차트 도감 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                    ${pSum.uniqueTracks ? `<span class="text-[10px] font-bold text-slate-400">멜론 누적 ${pSum.uniqueTracks}곡 수집</span>` : ''}
                                </div>
                                ${countries.length ? `
                                    <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        ${countries.map(c => `
                                            <div class="rounded-xl bg-lb-card border border-lb-border/80 p-2.5 space-y-1.5">
                                                <div class="flex items-center justify-between text-xs">
                                                    <span class="font-black text-white">${c.flag} ${escapeHTML(c.label)}</span>
                                                    <span class="font-extrabold text-sp-green">${c.pct}%</span>
                                                </div>
                                                <div class="w-full h-1.5 bg-lb-bg rounded-full overflow-hidden">
                                                    <div class="h-full rounded-full bg-sp-green" style="width:${Math.max(4, Math.min(100, c.pct))}%"></div>
                                                </div>
                                                <p class="text-[10px] text-slate-400">${c.matched.toLocaleString()} / ${c.total.toLocaleString()}곡</p>
                                            </div>
                                        `).join('')}
                                    </div>
                                ` : ''}
                                ${topYears.length ? `
                                    <details class="group rounded-xl bg-lb-card/50 border border-lb-border/70 px-3 py-2">
                                        <summary class="cursor-pointer list-none flex items-center justify-between text-[11px] font-extrabold text-slate-300 hover:text-white transition">
                                            <span>🍈 멜론 연도별 도감 TOP 6 펼쳐보기</span>
                                            <span class="text-[10px] text-slate-400 group-open:rotate-180 transition-transform">▼</span>
                                        </summary>
                                        <div class="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2.5">
                                            ${topYears.map(y => `
                                                <div class="rounded-xl bg-lb-bg border border-lb-border/80 p-2 space-y-1">
                                                    <div class="flex items-center justify-between text-xs">
                                                        <span class="font-black text-white">${y.year}년</span>
                                                        <span class="font-extrabold text-lb-orange">${y.pct}%</span>
                                                    </div>
                                                    <div class="w-full h-1.5 bg-lb-card rounded-full overflow-hidden">
                                                        <div class="h-full rounded-full bg-lb-orange" style="width:${Math.max(5, Math.min(100, y.pct))}%"></div>
                                                    </div>
                                                    <p class="text-[10px] text-slate-400">${y.matched} / ${y.total}곡</p>
                                                </div>
                                            `).join('')}
                                        </div>
                                    </details>
                                ` : ''}
                            </div>
                        `;
                    }
                }
            } else if (tab === 'journeys') {
                const list = u.artistJourneys || [];
                if (!list.length) {
                    bodyEl.innerHTML = `<div class="py-8 text-center text-xs text-slate-500">아티스트 타임라인 데이터가 아직 없습니다.</div>`;
                    return;
                }
                const toneMap = {
                    emerald: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                    sky: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
                    amber: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
                    rose: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
                    slate: 'bg-white/10 text-slate-300 border-white/15',
                };
                bodyEl.innerHTML = `
                    <div class="divide-y divide-lb-border/60">
                        ${list.slice(0, 8).map(j => `
                            <div class="py-2.5 flex items-center justify-between gap-2.5">
                                <div class="min-w-0 flex-1">
                                    <div class="flex items-center gap-1.5 flex-wrap">
                                        <span class="text-sm font-extrabold text-white truncate">${escapeHTML(j.artist)}</span>
                                        <span class="px-2 py-0.5 rounded-full border text-[10px] font-extrabold shrink-0 ${toneMap[j.tone] || toneMap.slate}">${escapeHTML(j.status)}</span>
                                    </div>
                                    <p class="text-[11px] text-slate-400 mt-0.5 truncate">첫 만남 ${escapeHTML(j.firstSeen)} · 전성기 ${escapeHTML(j.peakMonth)} (${j.peakCount}회) · 총 ${j.total}회</p>
                                </div>
                                ${buildSparklineSVG(j.sparkline)}
                            </div>
                        `).join('')}
                    </div>
                `;
                const sqlJ = u.sqlAnalytics || null;
                if (sqlJ && ((sqlJ.trueFanArtists && sqlJ.trueFanArtists.length) || (sqlJ.oneHitWonders && sqlJ.oneHitWonders.length))) {
                    const tfList = sqlJ.trueFanArtists || [];
                    const ohList = sqlJ.oneHitWonders || [];
                    bodyEl.innerHTML += `
                        <div class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-2">
                                <div class="flex items-center justify-between">
                                    <p class="text-xs font-extrabold text-emerald-300">💎 찐팬 아티스트 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                    <span class="text-[10px] text-slate-400">5곡+ 골고루</span>
                                </div>
                                ${tfList.length ? `
                                    <div class="space-y-1.5">
                                        ${tfList.map(a => `
                                            <div class="rounded-xl bg-lb-card/80 border border-lb-border/70 px-2.5 py-2 flex items-center justify-between gap-2 text-xs">
                                                <span class="font-bold text-white truncate">${escapeHTML(a.artist)}</span>
                                                <span class="text-[10px] font-extrabold text-emerald-300 shrink-0">${a.uniqueTracks}곡 · ${a.totalPlays}회</span>
                                            </div>
                                        `).join('')}
                                    </div>
                                ` : `<p class="text-[11px] text-slate-500 py-2">조건(5곡 이상) 충족 아티스트가 아직 없어요</p>`}
                            </div>
                            <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-2">
                                <div class="flex items-center justify-between">
                                    <p class="text-xs font-extrabold text-amber-300">🎯 원히트원더 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                    <span class="text-[10px] text-slate-400">1곡 집중 80%+</span>
                                </div>
                                ${ohList.length ? `
                                    <div class="space-y-1.5">
                                        ${ohList.map(a => `
                                            <a href="${escapeHTML(getYouTubeMusicSearchURL(a.artist, a.topTrack))}" target="_blank" rel="noopener noreferrer"
                                               class="block rounded-xl bg-lb-card/80 hover:bg-lb-elevated border border-lb-border/70 px-2.5 py-2 transition">
                                                <div class="flex items-center justify-between gap-2 text-xs">
                                                    <span class="font-bold text-white truncate">${escapeHTML(a.artist)}</span>
                                                    <span class="text-[10px] font-extrabold text-amber-300 shrink-0">${a.concentrationPct}% (${a.topTrackPlays}회)</span>
                                                </div>
                                                <p class="text-[10px] text-slate-400 truncate mt-0.5">♪ ${escapeHTML(a.topTrack)}</p>
                                            </a>
                                        `).join('')}
                                    </div>
                                ` : `<p class="text-[11px] text-slate-500 py-2">한 곡 집중 아티스트가 아직 없어요</p>`}
                            </div>
                        </div>
                    `;
                }
            } else if (tab === 'routines') {
                const r = u.routines || { openers: {}, combos: [] };
                const slots = [
                    { key: 'morning', label: '🌅 아침 단골 오프닝' },
                    { key: 'afternoon', label: '☀️ 오후 단골 오프닝' },
                    { key: 'night', label: '🌙 밤 단골 오프닝' },
                ];
                bodyEl.innerHTML = `
                    <div class="space-y-4">
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            ${slots.map(s => {
                                const top = ((r.openers && r.openers[s.key]) || [])[0];
                                return `
                                    <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1">
                                        <p class="text-[11px] font-extrabold text-lb-lavender">${s.label}</p>
                                        ${top ? `
                                            <a href="${escapeHTML(getYouTubeMusicSearchURL(top.artist, top.track))}" target="_blank" rel="noopener noreferrer" class="block group">
                                                <p class="text-xs font-black text-white truncate group-hover:text-sp-green transition">${escapeHTML(top.track)}</p>
                                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(top.artist)} · ${top.count}회</p>
                                            </a>
                                        ` : '<p class="text-[11px] text-slate-500">기록 부족</p>'}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                        ${(r.combos && r.combos.length) ? `
                            <div class="space-y-1.5">
                                <p class="text-xs font-extrabold text-white">🔗 자주 이어 듣는 연쇄 콤보</p>
                                <div class="space-y-1.5">
                                    ${r.combos.slice(0, 4).map(c => `
                                        <div class="rounded-xl bg-lb-bg/80 border border-lb-border px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                            <span class="truncate text-slate-200 font-bold">${escapeHTML(c.fromTrack)} <span class="text-sp-green">→</span> ${escapeHTML(c.toTrack)}</span>
                                            <span class="text-[11px] font-extrabold text-lb-orange shrink-0">${c.count}회</span>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;
                const sqlH = u.sqlAnalytics || null;
                if (sqlH && sqlH.earlyBirdPicks && sqlH.earlyBirdPicks.length) {
                    const cFlag = { kr: '🇰🇷', us: '🇺🇸', jp: '🇯🇵' };
                    bodyEl.innerHTML += `
                        <div class="mt-4 rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-2.5">
                            <div class="flex items-center justify-between gap-2">
                                <p class="text-xs font-extrabold text-white">🔮 차트 선구안 판독기 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                <span class="text-[10px] text-slate-400">차트 진입 전 먼저 발굴</span>
                            </div>
                            <div class="space-y-1.5">
                                ${sqlH.earlyBirdPicks.map(p => `
                                    <a href="${escapeHTML(getYouTubeMusicSearchURL(p.artist, p.track))}" target="_blank" rel="noopener noreferrer"
                                       class="flex items-center justify-between gap-2 rounded-xl bg-lb-card/80 hover:bg-lb-elevated border border-lb-border/70 px-3 py-2 transition">
                                        <div class="min-w-0">
                                            <p class="text-xs font-bold text-white truncate">${cFlag[p.country] || '🎵'} ${escapeHTML(p.track)}</p>
                                            <p class="text-[10px] text-slate-400 truncate">${escapeHTML(p.artist)} · 내 첫감상 ${escapeHTML(p.firstListened)} → 차트 ${escapeHTML(p.firstCharted)}</p>
                                        </div>
                                        <span class="px-2 py-0.5 rounded-lg bg-purple-500/20 text-purple-300 border border-purple-400/30 text-[10px] font-black shrink-0">${p.daysAhead}일 선점</span>
                                    </a>
                                `).join('')}
                            </div>
                        </div>
                    `;
                }
                const lr = u.lifeRhythm || {};
                const ci = u.commuteInsights || null;
                const renderCommuteTrackRows = (tracks, accentCls) => {
                    if (!tracks || !tracks.length) return `<p class="text-[11px] text-slate-500 py-3 text-center">아직 누적된 기록이 없어요</p>`;
                    return tracks.map((t, i) => `
                        <a href="${escapeHTML(getYouTubeMusicSearchURL(t.artist, t.track))}" target="_blank" rel="noopener noreferrer"
                           class="flex items-center justify-between gap-2 py-1.5 hover:opacity-85 transition">
                            <div class="min-w-0">
                                <p class="text-xs font-bold text-white truncate"><span class="${accentCls} font-black mr-1">${i + 1}.</span>${escapeHTML(t.track)}</p>
                                <p class="text-[10px] text-slate-400 truncate pl-3.5">${escapeHTML(t.artist)}</p>
                            </div>
                            <span class="text-[10px] font-black ${accentCls} shrink-0">${t.count}회</span>
                        </a>
                    `).join('');
                };

                let commuteSectionHTML = '';
                if (ci) {
                    const curView = insightsState.commuteView || 'overall';
                    const byShift = ci.byShift || [];
                    const pills = [
                        { key: 'overall', label: '🚗 출근 vs 퇴근' },
                        ...byShift.map(s => ({ key: s.shift, label: `${s.icon} ${s.shift}` })),
                    ];

                    let detailHTML = '';
                    if (ci.total === 0) {
                        detailHTML = `<p class="text-xs text-slate-500 text-center py-4">근무 캘린더와 출퇴근 시간대 기록이 쌓이면 자동으로 분석됩니다.</p>`;
                    } else if (curView === 'overall') {
                        const ov = ci.overall || { in: {}, out: {}, onlyIn: [], onlyOut: [] };
                        detailHTML = `
                            <div class="space-y-3">
                                <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-2">
                                    <p class="text-xs font-black text-white">${escapeHTML(ci.summary || '')}</p>
                                    <div class="flex items-center justify-between text-[11px] font-extrabold">
                                        <span class="text-amber-300">⚡ 출근길 ${ci.totalIn}곡 (${ci.inPct}%)</span>
                                        <span class="text-sky-400">🏠 퇴근길 ${ci.totalOut}곡 (${ci.outPct}%)</span>
                                    </div>
                                    <div class="w-full h-2.5 rounded-full overflow-hidden bg-sky-500/30 flex">
                                        <div class="h-full bg-gradient-to-r from-amber-400 to-orange-500" style="width:${ci.inPct}%"></div>
                                        <div class="h-full bg-gradient-to-r from-sky-400 to-indigo-500" style="width:${ci.outPct}%"></div>
                                    </div>
                                </div>

                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                        <div class="flex items-center justify-between">
                                            <span class="text-xs font-black text-amber-300">⚡ 출근길 TOP 5</span>
                                            <span class="text-[10px] text-slate-400">${(ov.in && ov.in.days) || 0}일 누적</span>
                                        </div>
                                        ${ov.in && ov.in.topOpener ? `<p class="text-[10px] text-amber-200/90 bg-amber-500/10 rounded-lg px-2 py-1 truncate">🚩 단골 첫곡: ${escapeHTML(ov.in.topOpener.track)} (${ov.in.topOpener.count}회)</p>` : ''}
                                        <div class="divide-y divide-lb-border/50">${renderCommuteTrackRows(ov.in && ov.in.topTracks, 'text-amber-300')}</div>
                                    </div>
                                    <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                        <div class="flex items-center justify-between">
                                            <span class="text-xs font-black text-sky-400">🏠 퇴근길 TOP 5</span>
                                            <span class="text-[10px] text-slate-400">${(ov.out && ov.out.days) || 0}일 누적</span>
                                        </div>
                                        ${ov.out && ov.out.topOpener ? `<p class="text-[10px] text-sky-200/90 bg-sky-500/10 rounded-lg px-2 py-1 truncate">🚩 단골 첫곡: ${escapeHTML(ov.out.topOpener.track)} (${ov.out.topOpener.count}회)</p>` : ''}
                                        <div class="divide-y divide-lb-border/50">${renderCommuteTrackRows(ov.out && ov.out.topTracks, 'text-sky-400')}</div>
                                    </div>
                                </div>

                                ${((ov.onlyIn && ov.onlyIn.length) || (ov.onlyOut && ov.onlyOut.length)) ? `
                                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3 space-y-1.5">
                                            <p class="text-[11px] font-black text-amber-300">🔥 출근길 전용 각성곡</p>
                                            ${(ov.onlyIn || []).length ? (ov.onlyIn || []).map(x => `<p class="text-[11px] text-slate-200 truncate">• ${escapeHTML(x.track)} <span class="text-slate-400">(${x.inCount}회)</span></p>`).join('') : '<p class="text-[10px] text-slate-500">데이터 누적 중</p>'}
                                        </div>
                                        <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3 space-y-1.5">
                                            <p class="text-[11px] font-black text-sky-400">🌙 퇴근길 전용 힐링곡</p>
                                            ${(ov.onlyOut || []).length ? (ov.onlyOut || []).map(x => `<p class="text-[11px] text-slate-200 truncate">• ${escapeHTML(x.track)} <span class="text-slate-400">(${x.outCount}회)</span></p>`).join('') : '<p class="text-[10px] text-slate-500">데이터 누적 중</p>'}
                                        </div>
                                    </div>
                                ` : ''}
                            </div>
                        `;
                    } else {
                        const s = byShift.find(x => x.shift === curView) || byShift[0];
                        if (s) {
                            detailHTML = `
                                <div class="space-y-2.5">
                                    <div class="flex items-center justify-between text-[11px] px-1 flex-wrap gap-1">
                                        <span class="font-extrabold text-white">${s.icon} ${escapeHTML(s.shift)} 근무 출퇴근 기록 <span class="text-slate-400 font-semibold">(${s.days}일 · 총 ${s.total}곡)</span></span>
                                        <span class="text-slate-400">출근 ${escapeHTML(s.inWindow)} / 퇴근 ${escapeHTML(s.outWindow)}</span>
                                    </div>
                                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                            <div class="flex items-center justify-between">
                                                <span class="text-xs font-black text-amber-300">⚡ 출근 (${escapeHTML(s.inWindow)})</span>
                                                <span class="text-[10px] text-slate-400">${(s.in && s.in.total) || 0}곡</span>
                                            </div>
                                            <div class="divide-y divide-lb-border/50">${renderCommuteTrackRows(s.in && s.in.topTracks, 'text-amber-300')}</div>
                                        </div>
                                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                            <div class="flex items-center justify-between">
                                                <span class="text-xs font-black text-sky-400">🏠 퇴근 (${escapeHTML(s.outWindow)})</span>
                                                <span class="text-[10px] text-slate-400">${(s.out && s.out.total) || 0}곡</span>
                                            </div>
                                            <div class="divide-y divide-lb-border/50">${renderCommuteTrackRows(s.out && s.out.topTracks, 'text-sky-400')}</div>
                                        </div>
                                    </div>
                                </div>
                            `;
                        }
                    }

                    const tb = ci.todayBrief || null;
                    const wvo = ci.workVsOff || null;
                    const todayBriefHTML = tb ? `
                        <div class="rounded-xl bg-lb-card border border-lb-border/80 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div class="space-y-0.5 min-w-0">
                                <div class="flex items-center gap-1.5 flex-wrap">
                                    <span class="px-2 py-0.5 rounded-lg bg-sp-green/15 text-sp-green text-[11px] font-black">${tb.todayIcon || '🏭'} 오늘: ${escapeHTML(tb.today)}</span>
                                    <span class="text-[10px] font-bold text-slate-400">내일: ${escapeHTML(tb.tomorrow)}</span>
                                </div>
                                ${tb.inWindow ? `<p class="text-[10px] text-slate-400">출근 ${escapeHTML(tb.inWindow)} · 퇴근 ${escapeHTML(tb.outWindow)}</p>` : '<p class="text-[10px] text-slate-400">오늘은 쉬는 날! 편하게 음악 즐기세요</p>'}
                            </div>
                            <div class="flex items-center gap-1.5 flex-wrap shrink-0">
                                ${tb.recIn ? `<a href="${escapeHTML(getYouTubeMusicSearchURL(tb.recIn.artist, tb.recIn.track))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-[10px] font-extrabold text-amber-300 transition">⚡ 출근 1위: ${escapeHTML(tb.recIn.track).slice(0, 14)}</a>` : ''}
                                ${tb.recOut ? `<a href="${escapeHTML(getYouTubeMusicSearchURL(tb.recOut.artist, tb.recOut.track))}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-[10px] font-extrabold text-sky-300 transition">🏠 퇴근 1위: ${escapeHTML(tb.recOut.track).slice(0, 14)}</a>` : ''}
                            </div>
                        </div>
                    ` : '';

                    const workVsOffHTML = wvo ? `
                        <div class="grid grid-cols-2 gap-2">
                            <div class="rounded-xl bg-lb-card/80 border border-lb-border/70 p-2.5 space-y-0.5">
                                <div class="flex items-center justify-between text-[10px]">
                                    <span class="font-extrabold text-amber-300">🏭 근무일 (${wvo.workDays}일)</span>
                                    <span class="font-black text-white">일평균 ${wvo.workAvg}곡</span>
                                </div>
                                <p class="text-[10px] text-slate-400 truncate">최애: ${escapeHTML(wvo.workTopArtist)}</p>
                            </div>
                            <div class="rounded-xl bg-lb-card/80 border border-lb-border/70 p-2.5 space-y-0.5">
                                <div class="flex items-center justify-between text-[10px]">
                                    <span class="font-extrabold text-emerald-300">🛋️ 휴무일 (${wvo.offDays}일)</span>
                                    <span class="font-black text-white">일평균 ${wvo.offAvg}곡</span>
                                </div>
                                <p class="text-[10px] text-slate-400 truncate">최애: ${escapeHTML(wvo.offTopArtist)}</p>
                            </div>
                        </div>
                    ` : '';

                    commuteSectionHTML = `
                        <div class="mb-4 rounded-2xl bg-lb-bg/50 border border-lb-border p-3.5 space-y-3">
                            <div class="flex items-center justify-between gap-2 flex-wrap">
                                <p class="text-xs font-extrabold text-white">🏭 교대근무 출퇴근 뮤직 리포트</p>
                                <span class="text-[10px] font-bold text-sp-green">영구 누적 ${ci.total || 0}곡</span>
                            </div>
                            ${todayBriefHTML}
                            ${workVsOffHTML}
                            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                                ${pills.map(p => `
                                    <button type="button" data-cview="${escapeHTML(p.key)}"
                                        class="commute-view-btn shrink-0 px-2.5 py-1 rounded-xl text-[11px] font-extrabold transition ${curView === p.key ? 'bg-sp-green text-sp-fg shadow' : 'bg-lb-card border border-lb-border text-slate-300 hover:text-white'}">
                                        ${escapeHTML(p.label)}
                                    </button>
                                `).join('')}
                            </div>
                            ${detailHTML}
                        </div>
                    `;
                }

                const extraTop = `
                    <div class="grid grid-cols-3 gap-2 mb-3">
                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center">
                            <p class="text-[10px] font-bold text-slate-400">평균 첫 곡</p>
                            <p class="text-base font-black text-white mt-0.5">${escapeHTML(lr.avgFirstTime || '-')}</p>
                        </div>
                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center">
                            <p class="text-[10px] font-bold text-slate-400">평균 마지막 곡</p>
                            <p class="text-base font-black text-lb-lavender mt-0.5">${escapeHTML(lr.avgLastTime || '-')}</p>
                        </div>
                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center">
                            <p class="text-[10px] font-bold text-slate-400">일평균 재생</p>
                            <p class="text-base font-black text-sp-green mt-0.5">${lr.avgDailyPlays || 0}곡</p>
                        </div>
                    </div>
                    ${commuteSectionHTML}
                `;
                let sqlRoutineHTML = '';
                const sqlR = u.sqlAnalytics || null;
                if (sqlR) {
                    const rep = sqlR.longestRepeat || null;
                    const ses = sqlR.longestSession || null;
                    const wdList = sqlR.weekdayPattern || [];
                    const maxWd = Math.max(...wdList.map(x => Number(x.avgPlays) || 0), 1);
                    const mDays = sqlR.topMarathonDays || [];

                    const fmtDur = (mins) => {
                        const m = Number(mins) || 0;
                        if (m < 60) return `${m}분`;
                        const h = Math.floor(m / 60);
                        const r = m % 60;
                        return r ? `${h}시간 ${r}분` : `${h}시간`;
                    };

                    const streakPairHTML = (rep || ses) ? `
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            ${rep ? `
                                <a href="${escapeHTML(getYouTubeMusicSearchURL(rep.artist, rep.track))}" target="_blank" rel="noopener noreferrer"
                                   class="rounded-2xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border p-3.5 space-y-1 transition block">
                                    <div class="flex items-center justify-between">
                                        <span class="text-[11px] font-extrabold text-rose-400">🔁 최장 무한반복 <span class="text-[9px] text-sp-green ml-0.5">SQL</span></span>
                                        <span class="text-xs font-black text-white">연속 ${rep.count}회</span>
                                    </div>
                                    <p class="text-xs font-black text-white truncate">${escapeHTML(rep.track)}</p>
                                    <p class="text-[10px] text-slate-400 truncate">${escapeHTML(rep.artist)} · ${escapeHTML(rep.date)}</p>
                                </a>
                            ` : ''}
                            ${ses ? `
                                <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-1">
                                    <div class="flex items-center justify-between">
                                        <span class="text-[11px] font-extrabold text-sky-400">⚡ 최장 몰아듣기 <span class="text-[9px] text-sp-green ml-0.5">SQL</span></span>
                                        <span class="text-xs font-black text-white">연속 ${ses.tracks}곡</span>
                                    </div>
                                    <p class="text-xs font-black text-white">${fmtDur(ses.minutes)} 동안 논스톱 감상</p>
                                    <p class="text-[10px] text-slate-400">${escapeHTML(ses.date)} 기록</p>
                                </div>
                            ` : ''}
                        </div>
                    ` : '';

                    const wdHTML = wdList.length ? `
                        <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5 space-y-2.5">
                            <div class="flex items-center justify-between">
                                <p class="text-xs font-extrabold text-white">📅 요일별 일평균 청취량 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></p>
                                <span class="text-[10px] text-slate-400">누적 전체 기준</span>
                            </div>
                            <div class="grid grid-cols-7 gap-1.5 items-end h-20 pt-2">
                                ${wdList.map(w => {
                                    const hPct = Math.max(10, Math.round(((Number(w.avgPlays) || 0) / maxWd) * 100));
                                    const isWknd = w.weekday >= 5;
                                    return `
                                        <div class="flex flex-col items-center gap-1 h-full justify-end">
                                            <span class="text-[9px] font-bold text-slate-400">${w.avgPlays}</span>
                                            <div class="w-full max-w-[26px] rounded-t-md ${isWknd ? 'bg-lb-orange' : 'bg-sp-green'}" style="height:${hPct}%"></div>
                                            <span class="text-[10px] font-extrabold ${isWknd ? 'text-lb-orange' : 'text-slate-300'}">${escapeHTML(w.label)}</span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    ` : '';

                    const mDaysHTML = mDays.length ? `
                        <details class="group rounded-2xl bg-lb-bg/80 border border-lb-border p-3.5">
                            <summary class="cursor-pointer list-none flex items-center justify-between text-xs font-extrabold text-white">
                                <span>🔥 역대 하루 최다 재생 TOP 5 <span class="text-[10px] font-bold text-sp-green ml-1">SQL</span></span>
                                <span class="text-[10px] text-slate-400 group-open:rotate-180 transition-transform">▼</span>
                            </summary>
                            <div class="space-y-1.5 pt-2.5">
                                ${mDays.map((d, idx) => `
                                    <div class="rounded-xl bg-lb-card/80 border border-lb-border/70 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                        <div class="min-w-0 flex items-center gap-2">
                                            <span class="font-black text-lb-orange shrink-0">#${idx + 1}</span>
                                            <span class="font-bold text-white shrink-0">${escapeHTML(d.date)}</span>
                                            <span class="text-[11px] text-slate-400 truncate">최애: ${escapeHTML(d.topArtist || '-')}</span>
                                        </div>
                                        <span class="font-black text-sp-green shrink-0">${d.plays}곡</span>
                                    </div>
                                `).join('')}
                            </div>
                        </details>
                    ` : '';

                    if (streakPairHTML || wdHTML || mDaysHTML) {
                        sqlRoutineHTML = `<div class="mt-4 space-y-3">${streakPairHTML}${wdHTML}${mDaysHTML}</div>`;
                    }
                }

                bodyEl.innerHTML = extraTop + bodyEl.innerHTML + sqlRoutineHTML;
                bodyEl.querySelectorAll('.commute-view-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        insightsState.commuteView = btn.dataset.cview;
                        renderInsightsWidget();
                    });
                });
            } else if (tab === 'achievements') {
                const ach = u.achievements || { unlocked: 0, total: 0, items: [] };
                bodyEl.innerHTML = `
                    <div class="space-y-3">
                        <div class="flex items-center justify-between text-xs px-1">
                            <span class="font-bold text-slate-300">달성한 음악 업적</span>
                            <span class="font-black text-sp-green">${ach.unlocked} / ${ach.total} 달성</span>
                        </div>
                        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            ${(ach.items || []).map(it => `
                                <div class="rounded-2xl p-3.5 border transition space-y-1.5 ${it.unlocked ? 'bg-sp-green/10 border-sp-green/45' : 'bg-lb-bg/70 border-lb-border opacity-70'}">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xl">${it.icon}</span>
                                        <span class="text-[10px] font-black px-2 py-0.5 rounded-full ${it.unlocked ? 'bg-sp-green text-sp-fg' : 'bg-white/10 text-slate-400'}">${it.unlocked ? '달성!' : `${it.pct}%`}</span>
                                    </div>
                                    <p class="text-xs font-black text-white">${escapeHTML(it.title)}</p>
                                    <p class="text-[10px] text-slate-400 leading-snug">${escapeHTML(it.desc)}</p>
                                    <div class="w-full h-1.5 bg-black/30 rounded-full overflow-hidden">
                                        <div class="h-full rounded-full ${it.unlocked ? 'bg-sp-green' : 'bg-slate-500'}" style="width:${it.pct}%"></div>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            } else if (tab === 'hipster') {
                const h = u.hipster || { mainstreamPct: 0, hipsterPct: 0, verdict: '', hiddenGems: [] };
                bodyEl.innerHTML = `
                    <div class="space-y-4">
                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-4 space-y-2.5">
                            <p class="text-sm font-black text-white">${escapeHTML(h.verdict || '분석 중')}</p>
                            <div class="flex items-center justify-between text-[11px] font-extrabold">
                                <span class="text-lb-orange">🔥 대중픽 ${h.mainstreamPct}%</span>
                                <span class="text-sky-400">🕶️ 힙스터 ${h.hipsterPct}%</span>
                            </div>
                            <div class="w-full h-3 rounded-full overflow-hidden bg-sky-500/30 flex">
                                <div class="h-full bg-gradient-to-r from-amber-400 to-rose-500" style="width:${h.mainstreamPct}%"></div>
                                <div class="h-full bg-gradient-to-r from-sky-400 to-indigo-500" style="width:${h.hipsterPct}%"></div>
                            </div>
                        </div>
                        ${(h.hiddenGems && h.hiddenGems.length) ? `
                            <div class="space-y-1.5">
                                <p class="text-xs font-extrabold text-white">💎 차트에 없던 나만의 숨은 명곡</p>
                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    ${h.hiddenGems.map(g => `
                                        <a href="${escapeHTML(getYouTubeMusicSearchURL(g.artist, g.track))}" target="_blank" rel="noopener noreferrer"
                                           class="flex items-center justify-between gap-2 rounded-xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border px-3 py-2 transition">
                                            <div class="min-w-0">
                                                <p class="text-xs font-bold text-white truncate">${escapeHTML(g.track)}</p>
                                                <p class="text-[10px] text-slate-400 truncate">${escapeHTML(g.artist)}</p>
                                            </div>
                                            <span class="text-[11px] font-black text-sky-400 shrink-0">${g.count}회</span>
                                        </a>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;
            } else if (tab === 'seasons') {
                const seasons = u.seasons || [];
                const wMusic = u.weatherMusic || [];
                const todayW = insightsState.data && insightsState.data.todayWeather;
                bodyEl.innerHTML = `
                    <div class="space-y-4">
                        <div class="grid grid-cols-2 gap-2.5">
                            ${seasons.map(s => `
                                <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                    <div class="flex items-center justify-between">
                                        <span class="text-xs font-black text-white">${escapeHTML(s.label)}</span>
                                        <span class="text-[10px] font-bold text-slate-400">${s.total}곡</span>
                                    </div>
                                    ${s.topArtist ? `<p class="text-[11px] font-bold text-sp-green truncate">최애: ${escapeHTML(s.topArtist)}</p>` : '<p class="text-[11px] text-slate-500">기록 없음</p>'}
                                    ${(s.topTracks || []).slice(0, 2).map((t, i) => `
                                        <p class="text-[10px] text-slate-300 truncate">${i + 1}. ${escapeHTML(t.track)}</p>
                                    `).join('')}
                                </div>
                            `).join('')}
                        </div>
                        <div class="space-y-2">
                            <div class="flex items-center justify-between">
                                <p class="text-xs font-extrabold text-white">🌤️ 날씨별 단골 음악</p>
                                ${todayW ? `<span class="text-[10px] font-bold text-slate-400">오늘 동탄: ${todayW.emoji} ${escapeHTML(todayW.label)} ${todayW.temp}°C</span>` : ''}
                            </div>
                            ${wMusic.length ? `
                                <div class="grid grid-cols-2 gap-2">
                                    ${wMusic.map(w => `
                                        <div class="rounded-2xl bg-lb-bg/80 border border-lb-border p-3 space-y-1">
                                            <p class="text-xs font-black text-white">${w.emoji} ${escapeHTML(w.label)} <span class="text-[10px] text-slate-400 font-bold">(${w.total}곡)</span></p>
                                            ${(w.topTracks || []).slice(0, 2).map(t => `<p class="text-[10px] text-slate-300 truncate">• ${escapeHTML(t.track)}</p>`).join('')}
                                        </div>
                                    `).join('')}
                                </div>
                            ` : `<p class="text-[11px] text-slate-500 text-center py-2">오늘부터 매일 날씨가 자동 기록되어 데이터가 쌓이면 표시됩니다.</p>`}
                        </div>
                    </div>
                `;
            } else if (tab === 'capsule') {
                const caps = u.timeCapsule || [];
                const rh = u.rankHistory || [];
                bodyEl.innerHTML = `
                    <div class="space-y-4">
                        <div class="space-y-2">
                            <p class="text-xs font-extrabold text-white">📅 과거 오늘의 내가 들은 노래</p>
                            ${caps.length ? `
                                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    ${caps.map(c => `
                                        <div class="rounded-2xl bg-lb-bg border border-lb-border p-3.5 space-y-1.5">
                                            <div class="flex items-center justify-between">
                                                <span class="text-xs font-black text-lb-orange">${escapeHTML(c.label)}</span>
                                                <span class="text-[10px] text-slate-400">${escapeHTML(c.date)} · ${c.total}곡</span>
                                            </div>
                                            ${(c.tracks || []).map(t => `
                                                <a href="${escapeHTML(getYouTubeMusicSearchURL(t.artist, t.track))}" target="_blank" rel="noopener noreferrer" class="block text-[11px] text-slate-200 hover:text-sp-green truncate">♪ ${escapeHTML(t.track)} — <span class="text-slate-400">${escapeHTML(t.artist)}</span></a>
                                            `).join('')}
                                        </div>
                                    `).join('')}
                                </div>
                            ` : `<p class="text-xs text-slate-500 py-4 text-center rounded-2xl bg-lb-bg border border-lb-border">과거 오늘(1주/1개월/3개월/1년 전)에 일치하는 기록이 아직 없습니다.</p>`}
                        </div>
                        ${rh.length ? `
                            <div class="space-y-2">
                                <p class="text-xs font-extrabold text-white">📈 주간 내 차트 1위 변천사</p>
                                <div class="space-y-1.5">
                                    ${rh.slice().reverse().map(w => `
                                        <div class="rounded-xl bg-lb-bg/80 border border-lb-border px-3 py-2 flex items-center justify-between gap-2 text-xs">
                                            <span class="font-black text-lb-lavender shrink-0">${escapeHTML(w.week)}</span>
                                            <span class="truncate text-white font-bold">${escapeHTML((w.artists && w.artists[0]) || '-')} · <span class="text-slate-400 font-normal">${escapeHTML((w.tracks && w.tracks[0]) || '')}</span></span>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                `;
            } else if (tab === 'worldcup') {
                renderWorldcupView(bodyEl, u.worldcupPool || []);
            }
        }

        // 🎮 10번: 내 최애곡 이상형 월드컵 미니게임
        const wcState = { active: false, round: [], nextRound: [], idx: 0, roundSize: 16, winner: null };
        function startWorldcup(pool, size) {
            const shuffled = pool.slice(0, size).sort(() => Math.random() - 0.5);
            wcState.active = true;
            wcState.round = shuffled;
            wcState.nextRound = [];
            wcState.idx = 0;
            wcState.roundSize = shuffled.length;
            wcState.winner = null;
            renderInsightsWidget();
        }
        function pickWorldcupChoice(choiceIdx) {
            const picked = wcState.round[wcState.idx + choiceIdx];
            if (!picked) return;
            wcState.nextRound.push(picked);
            wcState.idx += 2;
            if (wcState.idx >= wcState.round.length) {
                if (wcState.nextRound.length === 1) {
                    wcState.winner = wcState.nextRound[0];
                    wcState.active = false;
                    const hof = safeStorage.get('lbkr_wc_hof_v1', []);
                    hof.unshift({ track: wcState.winner.track, artist: wcState.winner.artist, date: getLocalDateKey(new Date()) });
                    safeStorage.set('lbkr_wc_hof_v1', hof.slice(0, 10));
                } else {
                    wcState.round = wcState.nextRound;
                    wcState.nextRound = [];
                    wcState.idx = 0;
                    wcState.roundSize = wcState.round.length;
                }
            }
            renderInsightsWidget();
        }
        function renderWorldcupView(bodyEl, pool) {
            const hof = safeStorage.get('lbkr_wc_hof_v1', []);
            if (wcState.winner) {
                const w = wcState.winner;
                bodyEl.innerHTML = `
                    <div class="rounded-2xl bg-lb-bg border border-sp-green/50 p-5 text-center space-y-3">
                        <span class="px-3 py-1 rounded-full bg-sp-green text-sp-fg text-xs font-black">👑 오늘의 내 인생곡 1위</span>
                        <div class="w-24 h-24 mx-auto rounded-2xl overflow-hidden border border-white/15">
                            ${buildArtworkThumbHTML(w.artist, w.track, null, null, 'w-full h-full rounded-none border-0', w.artwork || null)}
                        </div>
                        <div>
                            <p class="text-base font-black text-white">${escapeHTML(w.track)}</p>
                            <p class="text-xs text-slate-400">${escapeHTML(w.artist)} · 누적 ${w.count}회</p>
                        </div>
                        <div class="flex items-center justify-center gap-2 pt-1">
                            <a href="${escapeHTML(getYouTubeMusicSearchURL(w.artist, w.track))}" target="_blank" rel="noopener noreferrer" class="px-4 py-2 rounded-xl bg-sp-green text-sp-fg text-xs font-extrabold">▶ 바로 듣기</a>
                            <button type="button" id="btn-wc-reset" class="px-4 py-2 rounded-xl bg-lb-elevated text-white text-xs font-bold">🔄 다시 하기</button>
                        </div>
                    </div>
                `;
                const rBtn = document.getElementById('btn-wc-reset');
                if (rBtn) rBtn.addEventListener('click', () => { wcState.winner = null; renderInsightsWidget(); });
                return;
            }
            if (wcState.active && wcState.idx + 1 < wcState.round.length) {
                const a = wcState.round[wcState.idx];
                const b = wcState.round[wcState.idx + 1];
                const roundLabel = wcState.roundSize === 2 ? '결승전' : `${wcState.roundSize}강`;
                const matchNum = Math.floor(wcState.idx / 2) + 1;
                const totalMatches = Math.floor(wcState.round.length / 2);
                bodyEl.innerHTML = `
                    <div class="space-y-3">
                        <div class="flex items-center justify-between text-xs px-1">
                            <span class="font-black text-sp-green">🎮 ${roundLabel} (${matchNum}/${totalMatches})</span>
                            <button type="button" id="btn-wc-cancel" class="text-[11px] text-slate-400 hover:text-white">그만하기</button>
                        </div>
                        <div class="grid grid-cols-2 gap-3">
                            ${[a, b].map((it, ci) => `
                                <button type="button" data-wc-pick="${ci}" class="wc-pick-btn group rounded-2xl bg-lb-bg hover:bg-lb-elevated border border-lb-border hover:border-sp-green p-3.5 text-center space-y-2 transition active:scale-95">
                                    <div class="w-20 h-20 mx-auto rounded-xl overflow-hidden">
                                        ${buildArtworkThumbHTML(it.artist, it.track, null, null, 'w-full h-full rounded-none border-0', it.artwork || null)}
                                    </div>
                                    <p class="text-xs font-black text-white line-clamp-2 group-hover:text-sp-green transition">${escapeHTML(it.track)}</p>
                                    <p class="text-[10px] text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                                </button>
                            `).join('')}
                        </div>
                    </div>
                `;
                bodyEl.querySelectorAll('.wc-pick-btn').forEach(btn => {
                    btn.addEventListener('click', () => pickWorldcupChoice(Number(btn.dataset.wcPick)));
                });
                const cBtn = document.getElementById('btn-wc-cancel');
                if (cBtn) cBtn.addEventListener('click', () => { wcState.active = false; renderInsightsWidget(); });
                return;
            }
            const maxPow = pool.length >= 32 ? 32 : (pool.length >= 16 ? 16 : (pool.length >= 8 ? 8 : (pool.length >= 4 ? 4 : 0)));
            bodyEl.innerHTML = `
                <div class="space-y-3">
                    <div class="rounded-2xl bg-lb-bg border border-lb-border p-4 text-center space-y-3">
                        <p class="text-sm font-black text-white">🎮 내 최애곡 이상형 월드컵</p>
                        <p class="text-xs text-slate-400">누적 최애곡 ${pool.length}곡 중에서 진짜 내 인생곡 1위를 뽑아보세요!</p>
                        ${maxPow >= 4 ? `
                            <div class="flex items-center justify-center gap-2 flex-wrap">
                                ${[8, 16, 32].filter(n => pool.length >= n).map(n => `
                                    <button type="button" data-wc-start="${n}" class="wc-start-btn px-4 py-2 rounded-xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-xs font-extrabold shadow active:scale-95 transition">${n}강 시작</button>
                                `).join('')}
                                ${pool.length < 8 ? `<button type="button" data-wc-start="4" class="wc-start-btn px-4 py-2 rounded-xl bg-sp-green text-sp-fg text-xs font-extrabold">4강 시작</button>` : ''}
                            </div>
                        ` : `<p class="text-xs text-slate-500">최소 4곡 이상의 누적 기록이 필요합니다.</p>`}
                    </div>
                    ${hof.length ? `
                        <div class="space-y-1.5">
                            <p class="text-xs font-extrabold text-white">🏆 역대 월드컵 우승 명예의 전당</p>
                            ${hof.slice(0, 4).map(h => `
                                <div class="rounded-xl bg-lb-bg/80 border border-lb-border px-3 py-2 flex items-center justify-between text-xs">
                                    <span class="font-bold text-white truncate">👑 ${escapeHTML(h.track)} — <span class="text-slate-400">${escapeHTML(h.artist)}</span></span>
                                    <span class="text-[10px] text-slate-500 shrink-0">${escapeHTML(h.date)}</span>
                                </div>
                            `).join('')}
                        </div>
                    ` : ''}
                </div>
            `;
            bodyEl.querySelectorAll('.wc-start-btn').forEach(btn => {
                btn.addEventListener('click', () => startWorldcup(pool, Number(btn.dataset.wcStart)));
            });
        }

        function renderChartTrendsBox() {
            const box = document.getElementById('chart-trends-box');
            const body = document.getElementById('chart-trends-body');
            const dateEl = document.getElementById('chart-trends-date');
            if (!box || !body) return;

            const trends = insightsState.data && insightsState.data.chartTrends;
            if (!trends) {
                box.classList.add('hidden');
                return;
            }
            box.classList.remove('hidden');

            document.querySelectorAll('.trend-tab-btn').forEach(btn => {
                const active = btn.dataset.trendTab === insightsState.trendTab;
                btn.className = active
                    ? 'trend-tab-btn px-3 py-1.5 rounded-xl text-xs font-extrabold bg-sp-green text-sp-fg transition'
                    : 'trend-tab-btn px-3 py-1.5 rounded-xl text-xs font-bold bg-lb-card border border-lb-border text-slate-300 hover:text-white transition';
            });

            if (insightsState.trendTab === 'global') {
                if (dateEl) dateEl.textContent = trends.latestDate ? `${trends.latestDate} 기준` : '';
                const hits = trends.globalHits || [];
                if (!hits.length) {
                    body.innerHTML = `<p class="text-xs text-slate-500 py-3 text-center">동시 차트인 곡이 아직 없습니다.</p>`;
                    return;
                }
                const flag = { kr: '🇰🇷', us: '🇺🇸', jp: '🇯🇵' };
                body.innerHTML = hits.slice(0, 8).map(it => {
                    const url = getYouTubeMusicWatchURL(it.videoId, it.artist, it.track);
                    const badges = Object.entries(it.ranks || {}).map(([c, rk]) => `<span class="px-1.5 py-0.5 rounded bg-lb-card border border-lb-border text-[10px] font-extrabold text-slate-200">${flag[c] || c} #${rk}</span>`).join(' ');
                    return `
                        <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                           class="group flex items-center justify-between gap-2 p-2 rounded-xl bg-lb-card/80 hover:bg-lb-elevated border border-lb-border/70 transition">
                            <div class="min-w-0">
                                <p class="text-xs font-bold text-white truncate group-hover:text-sp-green transition">${escapeHTML(it.track)}</p>
                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                            </div>
                            <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end">${badges}</div>
                        </a>
                    `;
                }).join('');
            } else {
                const c = archiveState.country || 'kr';
                const cName = { kr: '한국', us: '미국', jp: '일본' }[c] || c;
                if (dateEl) dateEl.textContent = trends.compareDate ? `${trends.compareDate} → ${trends.latestDate} (${cName})` : '비교 데이터 누적 중';
                const list = (trends.movers && trends.movers[c]) || [];
                if (!list.length) {
                    body.innerHTML = `<p class="text-xs text-slate-500 py-3 text-center">${cName} 차트에 3계단 이상 급상승한 곡이 아직 없습니다.</p>`;
                    return;
                }
                body.innerHTML = list.slice(0, 8).map(it => {
                    const url = getYouTubeMusicWatchURL(it.videoId, it.artist, it.track);
                    return `
                        <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                           class="group flex items-center justify-between gap-2 p-2 rounded-xl bg-lb-card/80 hover:bg-lb-elevated border border-lb-border/70 transition">
                            <div class="flex items-center gap-2 min-w-0">
                                <span class="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-black shrink-0">▲${it.delta}</span>
                                <div class="min-w-0">
                                    <p class="text-xs font-bold text-white truncate group-hover:text-sp-green transition">${escapeHTML(it.track)}</p>
                                    <p class="text-[11px] text-slate-400 truncate">${escapeHTML(it.artist)} · #${it.prevRank} → #${it.rank}</p>
                                </div>
                            </div>
                            <span class="text-xs text-slate-400 shrink-0">▶</span>
                        </a>
                    `;
                }).join('');
            }
        }
