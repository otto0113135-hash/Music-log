/**
 * ============================================================================
 * [js/melon.js] 역대 차트 탭 (한국 멜론 · 미국 빌보드 · 일본 차트) & 가수 역대 업적
 * - 🇰🇷 한국(멜론 1964~) / 🇺🇸 미국(빌보드 1959~) / 🇯🇵 일본(오리콘·빌보드재팬 1990~) 전환
 * - 연대별 연간 1위 모음 / 특정 연도 상세 차트 탐색
 * - 각 연도 플레이리스트 JSON 연동 시 '🎵 플리' 및 '▶ 전체 재생' 버튼 자동 표시
 * - 전체 연도 통합 검색(연도·순위 표시) 및 안 들은 곡 필터
 * - 아티스트 클릭 시 해당 국가 역대 연간 차트 진입 업적 모달 표시
 * ============================================================================
 */

        const YEARLY_COUNTRY_META = {
            kr: {
                code: 'kr',
                flag: '🇰🇷',
                tabLabel: '🇰🇷 한국 멜론',
                title: '🍈 멜론 역대 연간 랭킹',
                desc: '연대·연도별 국내 종합 연간 차트를 탐색하고 모르페(YT Music)로 바로 재생합니다',
                shortName: '멜론',
                yearlyFile: './melon-yearly.json',
                playlistFile: './melon-playlists.json',
                emptyHint: '저장소에 melon-yearly.json이 아직 없거나 비어 있습니다.',
            },
            us: {
                code: 'us',
                flag: '🇺🇸',
                tabLabel: '🇺🇸 미국 빌보드',
                title: '🇺🇸 미국 빌보드 역대 연간 랭킹',
                desc: '연대·연도별 Billboard Year-End Hot 100 차트를 탐색하고 바로 재생합니다',
                shortName: '미국 빌보드',
                yearlyFile: './us-yearly.json',
                playlistFile: './us-playlists.json',
                emptyHint: '저장소에 us-yearly.json이 아직 없습니다. GitHub Actions에서 미국 빌보드 워크플로우를 실행해 주세요.',
            },
            jp: {
                code: 'jp',
                flag: '🇯🇵',
                tabLabel: '🇯🇵 일본 차트',
                title: '🇯🇵 일본 역대 연간 랭킹',
                desc: '연대·연도별 오리콘(1990~2007)·빌보드 재팬(2008~) 연간 차트를 탐색합니다',
                shortName: '일본 차트',
                yearlyFile: './jp-yearly.json',
                playlistFile: './jp-playlists.json',
                emptyHint: '저장소에 jp-yearly.json이 아직 없습니다. GitHub Actions에서 일본 차트 워크플로우를 실행해 주세요.',
            },
        };

        const melonExplorerState = {
            country: 'kr',
            dataByCountry: { kr: null, us: null, jp: null },
            playlistsByCountry: { kr: {}, us: {}, jp: {} },
            data: null,
            playlists: {},
            loading: false,
            selectedDecade: '2020s',
            selectedYear: 'DECADE', // 'DECADE' = 연대별 연간 1위 모음 | '2025' 등 = 해당 연도 상세
            search: '',
            unheardOnly: false,
        };

        function bindYearlyCountryTabs() {
            const tabs = document.querySelectorAll('.yearly-country-btn');
            tabs.forEach(btn => {
                if (btn.dataset.bound) return;
                btn.dataset.bound = '1';
                btn.addEventListener('click', () => {
                    const nextCountry = btn.dataset.ycountry;
                    if (!YEARLY_COUNTRY_META[nextCountry] || melonExplorerState.country === nextCountry) return;
                    melonExplorerState.country = nextCountry;
                    melonExplorerState.selectedYear = 'DECADE';
                    melonExplorerState.selectedDecade = '2020s';
                    melonExplorerState.data = melonExplorerState.dataByCountry[nextCountry] || null;
                    melonExplorerState.playlists = melonExplorerState.playlistsByCountry[nextCountry] || {};
                    loadMelonYearlyExplorer(false);
                });
            });
        }

        function syncYearlyCountryUI() {
            const meta = YEARLY_COUNTRY_META[melonExplorerState.country] || YEARLY_COUNTRY_META.kr;
            const titleEl = document.getElementById('melon-yearly-title');
            const descEl = document.getElementById('melon-yearly-desc');
            if (titleEl) titleEl.textContent = meta.title;
            if (descEl) descEl.textContent = meta.desc;

            document.querySelectorAll('.yearly-country-btn').forEach(btn => {
                const active = btn.dataset.ycountry === melonExplorerState.country;
                btn.className = active
                    ? 'yearly-country-btn py-2 px-3 rounded-xl text-xs font-extrabold bg-sp-green text-sp-fg shadow transition'
                    : 'yearly-country-btn py-2 px-3 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
            });
        }

        async function loadMelonYearlyExplorer(force = false) {
            bindYearlyCountryTabs();
            const country = melonExplorerState.country || 'kr';
            const meta = YEARLY_COUNTRY_META[country] || YEARLY_COUNTRY_META.kr;

            const cachedData = melonExplorerState.dataByCountry[country];
            if (!force && cachedData && cachedData.years) {
                melonExplorerState.data = cachedData;
                melonExplorerState.playlists = melonExplorerState.playlistsByCountry[country] || {};
                renderMelonYearlyExplorer();
                return;
            }
            if (melonExplorerState.loading) return;
            melonExplorerState.loading = true;
            renderMelonYearlyExplorer();

            try {
                const ts = Date.now();
                const [yearlyRes, plRes] = await Promise.all([
                    fetch(`${meta.yearlyFile}?t=${ts}`),
                    fetch(`${meta.playlistFile}?t=${ts}`).catch(() => null),
                ]);
                if (!yearlyRes.ok) throw new Error(`${meta.yearlyFile.replace('./', '')} 파일을 찾을 수 없습니다.`);
                const yearlyJson = await yearlyRes.json();
                melonExplorerState.dataByCountry[country] = yearlyJson;
                melonExplorerState.data = yearlyJson;

                let plMap = {};
                if (plRes && plRes.ok) {
                    try {
                        const plJson = await plRes.json();
                        plMap = (plJson && typeof plJson === 'object') ? plJson : {};
                    } catch {
                        plMap = {};
                    }
                }
                melonExplorerState.playlistsByCountry[country] = plMap;
                melonExplorerState.playlists = plMap;
            } catch (err) {
                console.error(`${meta.shortName} 역대 차트 로드 오류:`, err);
                melonExplorerState.dataByCountry[country] = null;
                melonExplorerState.data = null;
                melonExplorerState.playlistsByCountry[country] = {};
                melonExplorerState.playlists = {};
                if (force) showToast(err.message || `${meta.shortName} 역대 차트를 불러오지 못했습니다.`, 'error');
            } finally {
                melonExplorerState.loading = false;
                renderMelonYearlyExplorer();
            }
        }

        function renderMelonYearlyExplorer() {
            bindYearlyCountryTabs();
            syncYearlyCountryUI();

            const country = melonExplorerState.country || 'kr';
            const meta = YEARLY_COUNTRY_META[country] || YEARLY_COUNTRY_META.kr;
            const badgeEl = document.getElementById('melon-yearly-badge');
            const decTabsEl = document.getElementById('melon-decade-tabs');
            const yearChipsEl = document.getElementById('melon-year-chips');
            const statusEl = document.getElementById('melon-yearly-status');
            const listEl = document.getElementById('melon-yearly-list');
            if (!listEl) return;

            if (melonExplorerState.loading) {
                badgeEl.textContent = '불러오는 중...';
                listEl.innerHTML = buildSkeletonRows(8);
                return;
            }

            const yearsObj = (melonExplorerState.data && melonExplorerState.data.years) || {};
            const allYears = Object.keys(yearsObj)
                .filter(y => Array.isArray(yearsObj[y]) && yearsObj[y].length > 0)
                .sort((a, b) => Number(b) - Number(a));

            if (allYears.length === 0) {
                badgeEl.textContent = '데이터 없음';
                decTabsEl.innerHTML = '';
                yearChipsEl.innerHTML = '';
                statusEl.textContent = '';
                listEl.innerHTML = `<div class="py-12 text-center text-xs text-slate-500">${escapeHTML(meta.emptyHint)}</div>`;
                return;
            }

            badgeEl.textContent = `${allYears.length}개 연도 (${allYears[allYears.length - 1]}~${allYears[0]})`;

            const decadesMap = new Map();
            allYears.forEach(y => {
                const dec = `${Math.floor(Number(y) / 10) * 10}s`;
                if (!decadesMap.has(dec)) decadesMap.set(dec, []);
                decadesMap.get(dec).push(y);
            });

            const decades = Array.from(decadesMap.keys());
            if (!decades.includes(melonExplorerState.selectedDecade)) {
                melonExplorerState.selectedDecade = decades[0];
            }

            const yearsInDecade = decadesMap.get(melonExplorerState.selectedDecade) || [];
            if (melonExplorerState.selectedYear !== 'DECADE' && !yearsInDecade.includes(melonExplorerState.selectedYear)) {
                melonExplorerState.selectedYear = 'DECADE';
            }

            decTabsEl.innerHTML = decades.map(dec => {
                const active = melonExplorerState.selectedDecade === dec;
                const label = `${dec.replace('s', '')}년대`;
                return `<button type="button" data-mdec="${dec}" class="mdec-btn px-3.5 py-1.5 rounded-full text-xs font-extrabold transition shrink-0 ${active ? 'bg-sp-green text-sp-fg shadow' : 'bg-sp-tile text-white hover:bg-sp-hover'}">${label}</button>`;
            }).join('');

            const isDecadeMode = melonExplorerState.selectedYear === 'DECADE';
            yearChipsEl.innerHTML = `
                <button type="button" data-myear="DECADE" class="myear-btn px-2.5 py-1 rounded-xl text-xs font-bold transition shrink-0 ${isDecadeMode ? 'bg-sp-green text-sp-fg font-extrabold shadow' : 'bg-lb-bg border border-lb-border text-slate-300 hover:bg-lb-elevated'}">👑 연간 1위 모음</button>
                ${yearsInDecade.map(y => {
                    const active = melonExplorerState.selectedYear === y;
                    return `<button type="button" data-myear="${y}" class="myear-btn px-2.5 py-1 rounded-xl text-xs font-bold transition shrink-0 ${active ? 'bg-white text-lb-bg font-extrabold shadow' : 'bg-lb-bg border border-lb-border text-slate-300 hover:bg-lb-elevated'}">${y}년</button>`;
                }).join('')}
            `;

            decTabsEl.querySelectorAll('.mdec-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    melonExplorerState.selectedDecade = btn.dataset.mdec;
                    melonExplorerState.selectedYear = 'DECADE';
                    renderMelonYearlyExplorer();
                });
            });

            yearChipsEl.querySelectorAll('.myear-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    melonExplorerState.selectedYear = btn.dataset.myear;
                    renderMelonYearlyExplorer();
                });
            });

            const playedMap = getPlayedCountMap();
            const q = melonExplorerState.search.trim().toLowerCase();
            const decLabel = `${melonExplorerState.selectedDecade.replace('s', '')}년대`;

            // 검색어가 있으면 선택 연도와 무관하게 전체 연도(최신순)에서 곡명·아티스트 검색
            if (q) {
                const qNorm = normalizeMatchText(q);
                const globalMatches = [];
                allYears.forEach(y => {
                    (yearsObj[y] || []).forEach(it => {
                        const k = `${normalizeMatchText(it.artist)}|||${normalizeMatchText(it.track)}`;
                        const playCount = playedMap.get(k) || 0;
                        if (melonExplorerState.unheardOnly && playCount > 0) return;
                        const tLow = String(it.track || '').toLowerCase();
                        const aLow = String(it.artist || '').toLowerCase();
                        const matched = tLow.includes(q) || aLow.includes(q)
                            || (qNorm && (normalizeMatchText(it.track).includes(qNorm) || normalizeMatchText(it.artist).includes(qNorm)));
                        if (matched) {
                            globalMatches.push({ year: y, rank: it.rank, track: it.track, artist: it.artist, playCount });
                        }
                    });
                });

                statusEl.innerHTML = `
                    <div class="flex items-center justify-between gap-2 flex-wrap">
                        <span>🔍 ${meta.shortName} 전체 연도 검색 <strong class="text-white">'${escapeHTML(melonExplorerState.search.trim())}'</strong> · <strong class="text-lb-orange">${globalMatches.length}곡</strong> (연도·순위 표시)</span>
                        <button type="button" id="btn-clear-melon-search" class="px-2.5 py-1 rounded-lg bg-lb-elevated hover:bg-lb-border text-[11px] font-bold text-slate-200 transition">✕ 검색 지우고 원래 보기로</button>
                    </div>
                `;
                const clearMelonBtn = document.getElementById('btn-clear-melon-search');
                if (clearMelonBtn) {
                    clearMelonBtn.addEventListener('click', () => {
                        melonExplorerState.search = '';
                        const inp = document.getElementById('melon-yearly-search');
                        if (inp) inp.value = '';
                        renderMelonYearlyExplorer();
                    });
                }

                if (globalMatches.length === 0) {
                    listEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">전체 연도에서 일치하는 곡이나 아티스트가 없습니다.</div>`;
                    return;
                }

                listEl.innerHTML = globalMatches.slice(0, 200).map(it => {
                    const url = getYouTubeMusicSearchURL(it.artist, it.track);
                    return `
                        <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                           class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                            <div class="flex items-center gap-2.5 min-w-0">
                                <div class="flex flex-col items-center justify-center shrink-0 w-12 gap-0.5 leading-none">
                                    <span class="px-1.5 py-0.5 rounded-md bg-lb-orange/15 border border-lb-orange/30 text-[10px] font-black text-lb-orange">${it.year}</span>
                                    <span class="text-[11px] font-extrabold ${it.rank <= 3 ? 'text-lb-orange' : 'text-slate-300'}">#${it.rank}</span>
                                </div>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-1.5">
                                        <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                        ${it.playCount > 0 ? `<span class="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-extrabold text-emerald-300 shrink-0">🎧 ${it.playCount}회</span>` : ''}
                                    </div>
                                    <div class="flex items-center gap-1.5 min-w-0">
                                        <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                                        <button type="button" data-ah-artist="${escapeHTML(it.artist)}" class="ah-open-btn px-1.5 py-0.5 rounded-md bg-white/5 hover:bg-sp-green/20 border border-white/10 text-[10px] font-bold text-slate-300 hover:text-sp-green shrink-0 transition" title="이 가수의 역대 업적 보기">🏅 업적</button>
                                    </div>
                                </div>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                                <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶ 재생</span>
                            </div>
                        </a>
                    `;
                }).join('');
                return;
            }

            // 모드 1: 연대 선택 시 해당 연대의 각 연도별 연간 1위(최대 10곡) 표시
            if (isDecadeMode) {
                const decadeTop1List = yearsInDecade
                    .map(y => {
                        const first = (yearsObj[y] || [])[0];
                        return first ? { year: y, track: first.track, artist: first.artist, total: (yearsObj[y] || []).length } : null;
                    })
                    .filter(Boolean)
                    .filter(it => {
                        const k = `${normalizeMatchText(it.artist)}|||${normalizeMatchText(it.track)}`;
                        const playCount = playedMap.get(k) || 0;
                        if (melonExplorerState.unheardOnly && playCount > 0) return false;
                        if (!q) return true;
                        return String(it.year).includes(q)
                            || String(it.track || '').toLowerCase().includes(q)
                            || String(it.artist || '').toLowerCase().includes(q);
                    });

                statusEl.innerHTML = `👑 <strong class="text-white">${meta.shortName} ${decLabel} 연도별 연간 1위</strong> (${decadeTop1List.length}곡) · <span class="text-slate-500">연도를 누르면 상세 차트가 열립니다</span>`;

                if (decadeTop1List.length === 0) {
                    listEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">조건에 맞는 곡이 없습니다.</div>`;
                    return;
                }

                const playlistsMap = melonExplorerState.playlists || {};
                listEl.innerHTML = decadeTop1List.map(it => {
                    const url = getYouTubeMusicSearchURL(it.artist, it.track);
                    const rawPlUrl = playlistsMap[String(it.year)];
                    const plOpenUrl = (typeof rawPlUrl === 'string' && rawPlUrl.startsWith('http')) ? buildPlaylistOpenURL(rawPlUrl) : '';
                    const k = `${normalizeMatchText(it.artist)}|||${normalizeMatchText(it.track)}`;
                    const playCount = playedMap.get(k) || 0;
                    return `
                        <div class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                            <button type="button" data-open-year="${it.year}" class="open-year-row flex items-center gap-3 min-w-0 flex-1 text-left">
                                <span class="px-2 py-1 rounded-lg bg-lb-orange/15 border border-lb-orange/30 text-[11px] font-black text-lb-orange shrink-0">${it.year}</span>
                                <div class="min-w-0">
                                    <div class="flex items-center gap-1.5">
                                        <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                        ${playCount > 0 ? `<span class="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-extrabold text-emerald-300 shrink-0">🎧 ${playCount}회</span>` : ''}
                                    </div>
                                    <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)} · <span class="text-lb-lavender">상세 TOP ${it.total} 보기 →</span></p>
                                </div>
                            </button>
                            <div class="flex items-center gap-1.5 shrink-0">
                                ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                                ${plOpenUrl ? `<a href="${escapeHTML(plOpenUrl)}" target="_blank" rel="noopener noreferrer" title="${it.year}년 전체 플레이리스트 열기" class="px-2.5 py-1.5 rounded-xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-[11px] font-extrabold shrink-0 shadow transition">🎵 플리</a>` : ''}
                                <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                                   class="px-2.5 py-1.5 rounded-xl bg-sp-tile hover:bg-sp-green text-white hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶ 재생</a>
                            </div>
                        </div>
                    `;
                }).join('');

                listEl.querySelectorAll('.open-year-row').forEach(btn => {
                    btn.addEventListener('click', () => {
                        melonExplorerState.selectedYear = btn.dataset.openYear;
                        renderMelonYearlyExplorer();
                    });
                });
                return;
            }

            // 모드 2: 특정 연도 선택 시 해당 연도의 상세 차트 표시
            const curYear = melonExplorerState.selectedYear;
            const rawTracks = yearsObj[curYear] || [];

            const filtered = rawTracks.filter(it => {
                const k = `${normalizeMatchText(it.artist)}|||${normalizeMatchText(it.track)}`;
                const playCount = playedMap.get(k) || 0;
                if (melonExplorerState.unheardOnly && playCount > 0) return false;
                if (!q) return true;
                return String(it.track || '').toLowerCase().includes(q)
                    || String(it.artist || '').toLowerCase().includes(q);
            });

            const rawCurPlUrl = (melonExplorerState.playlists || {})[String(curYear)];
            const curPlOpenUrl = (typeof rawCurPlUrl === 'string' && rawCurPlUrl.startsWith('http')) ? buildPlaylistOpenURL(rawCurPlUrl) : '';
            statusEl.innerHTML = `
                <div class="flex items-center justify-between gap-2 flex-wrap">
                    <span><strong class="text-white">${curYear}년 ${meta.shortName} 연간 차트</strong> · 전체 ${rawTracks.length}곡 중 <strong class="text-lb-orange">${filtered.length}곡</strong> 표시</span>
                    ${curPlOpenUrl ? `<a href="${escapeHTML(curPlOpenUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-xs font-extrabold shadow active:scale-95 transition">▶ ${curYear}년 전체 재생</a>` : ''}
                </div>
            `;

            if (filtered.length === 0) {
                listEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">조건에 맞는 곡이 없습니다.</div>`;
                return;
            }

            listEl.innerHTML = filtered.map(it => {
                const url = getYouTubeMusicSearchURL(it.artist, it.track);
                const k = `${normalizeMatchText(it.artist)}|||${normalizeMatchText(it.track)}`;
                const playCount = playedMap.get(k) || 0;
                return `
                    <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                        <div class="flex items-center gap-3 min-w-0">
                            ${buildRankColumnHTML(it.rank, null)}
                            <div class="min-w-0">
                                <div class="flex items-center gap-1.5">
                                    <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                    ${playCount > 0 ? `<span class="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-extrabold text-emerald-300 shrink-0">🎧 ${playCount}회</span>` : ''}
                                </div>
                                <div class="flex items-center gap-1.5 min-w-0">
                                    <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                                    <button type="button" data-ah-artist="${escapeHTML(it.artist)}" class="ah-open-btn px-1.5 py-0.5 rounded-md bg-white/5 hover:bg-sp-green/20 border border-white/10 text-[10px] font-bold text-slate-300 hover:text-sp-green shrink-0 transition" title="이 가수의 역대 업적 보기">🏅 업적</button>
                                </div>
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                            <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶ 재생</span>
                        </div>
                    </a>
                `;
            }).join('');
        }


        // =====================================================================
        // 아티스트 역대 연간 차트 진입 업적 모달
        // =====================================================================

        async function openArtistHistoryModal(artistName) {
            const modal = document.getElementById('artist-history-modal');
            const nameEl = document.getElementById('ah-artist-name');
            const sumEl = document.getElementById('ah-summary-grid');
            const listEl = document.getElementById('ah-entries-list');
            if (!modal) return;
            const country = melonExplorerState.country || 'kr';
            const meta = YEARLY_COUNTRY_META[country] || YEARLY_COUNTRY_META.kr;
            nameEl.textContent = artistName; sumEl.innerHTML = ''; listEl.innerHTML = buildSkeletonRows(5);
            modal.classList.remove('hidden'); modal.classList.add('flex');
            if (!melonExplorerState.dataByCountry[country]) {
                try {
                    const r = await fetch(`${meta.yearlyFile}?t=${Date.now()}`);
                    if (r.ok) {
                        melonExplorerState.dataByCountry[country] = await r.json();
                        melonExplorerState.data = melonExplorerState.dataByCountry[country];
                    }
                } catch {}
            }
            const activeData = melonExplorerState.dataByCountry[country] || melonExplorerState.data;
            const yearsObj = (activeData && activeData.years) || {};
            const targetNorm = normalizeMatchText(artistName);
            const entries = [];
            Object.entries(yearsObj).forEach(([y, list]) => {
                (list || []).forEach(it => {
                    const aNorm = normalizeMatchText(it.artist);
                    if (aNorm === targetNorm || (targetNorm.length >= 2 && aNorm.includes(targetNorm))) {
                        entries.push({ year: Number(y), rank: Number(it.rank), artist: it.artist, track: it.track });
                    }
                });
            });
            entries.sort((a, b) => b.year - a.year || a.rank - b.rank);
            if (entries.length === 0) {
                listEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">${escapeHTML(meta.shortName)} 역대 연간 차트 진입 기록이 없습니다.</div>`;
                return;
            }
            const bestRank = Math.min(...entries.map(e => e.rank));
            const minY = Math.min(...entries.map(e => e.year));
            const maxY = Math.max(...entries.map(e => e.year));
            const playedMap = getPlayedCountMap();
            sumEl.innerHTML = `
                <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center"><p class="text-[10px] font-bold text-slate-400">총 진입</p><p class="text-lg font-black text-white mt-0.5">${entries.length}곡</p></div>
                <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center"><p class="text-[10px] font-bold text-slate-400">최고 순위</p><p class="text-lg font-black text-lb-orange mt-0.5">#${bestRank}</p></div>
                <div class="rounded-2xl bg-lb-bg border border-lb-border p-3 text-center"><p class="text-[10px] font-bold text-slate-400">차트 활동기</p><p class="text-sm font-black text-lb-lavender mt-1">${minY === maxY ? minY + '년' : minY + '~' + maxY}</p></div>`;
            listEl.innerHTML = entries.map(e => {
                const url = getYouTubeMusicSearchURL(e.artist, e.track);
                const playCount = playedMap.get(`${normalizeMatchText(e.artist)}|||${normalizeMatchText(e.track)}`) || 0;
                return `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer" class="group flex items-center justify-between gap-2.5 py-2.5 hover:bg-white/[0.04] px-2 -mx-2 rounded-2xl transition">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <span class="px-2 py-1 rounded-lg bg-lb-elevated text-[11px] font-black text-white shrink-0">${e.year}</span>
                        <span class="w-8 text-center text-xs font-extrabold ${e.rank <= 3 ? 'text-lb-orange' : 'text-slate-400'} shrink-0">#${e.rank}</span>
                        <div class="min-w-0">
                            <div class="flex items-center gap-1.5"><p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(e.track)}</p>${playCount > 0 ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[10px] font-extrabold text-emerald-300 shrink-0">🎧 ${playCount}회</span>` : ''}</div>
                            <p class="text-[11px] text-slate-400 truncate">${escapeHTML(e.artist)}</p>
                        </div>
                    </div>
                    <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶</span>
                </a>`;
            }).join('');
        }
        function closeArtistHistoryModal() {
            const m = document.getElementById('artist-history-modal');
            if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
        }
