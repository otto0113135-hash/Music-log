/**
 * ============================================================================
 * [js/discover.js] 발견 탭 (맞춤 추천 · 신곡 레이더 · 실시간 차트 · 아카이브 · 찜)
 * - 내 취향 기반 맞춤 추천곡 및 최애 아티스트 신곡 레이더
 * - 한·미·일 실시간 TOP 100 차트 로드 및 검색/안 들은 곡 필터
 * - 차트 아카이브(오늘 통합 순위, 신규 진입/이탈, 기간별, 연도·월별 트리)
 * - 찜 목록 렌더링 및 친구와 음악 취향 궁합 비교
 * ============================================================================
 */

        async function loadRecommendations(force = false) {
            const data = state.computed;
            if (!data) return;

            const cacheKey = `${data.username}_${data.topArtists.slice(0, 3).map(a => a.name).join(',')}`;
            if (!force && state.discoverData.recsLoadedFor === cacheKey && state.discoverData.recs.length > 0) {
                renderDiscoverRecs();
                return;
            }

            state.discoverData.recsLoading = true;
            renderDiscoverRecs();

            try {
                const playedSet = new Set(data.recentListens.map(l => `${normalizeMatchText(l.artist)}|||${normalizeMatchText(l.track)}`));

                const seedArtists = data.topArtists.slice(0, 4).map(a => a.name);
                state.discoverData.recSeeds = seedArtists;
                if (seedArtists.length === 0) {
                    state.discoverData.recs = [];
                    state.discoverData.recSource = '아직 들은 음악 기록이 없어 추천곡이 비어 있습니다.';
                    state.discoverData.recsLoadedFor = cacheKey;
                    return;
                }

                const genreSet = new Set();
                const collected = [];
                const seenKeys = new Set();

                const fetchByTerm = async (term, limit = 8, tag = '') => {
                    try {
                        const cleanTerm = String(term || '').replace(/\(.*?\)|\[.*?\]/g, '').trim() || term;
                        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(cleanTerm)}&media=music&entity=song&country=US&limit=${limit}`);
                        if (!res.ok) return [];
                        const json = await res.json();
                        return (json.results || []).map(r => ({
                            track: r.trackName,
                            artist: r.artistName,
                            album: r.collectionName || '',
                            genre: r.primaryGenreName || '',
                            artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '300x300bb') : null,
                            reason: tag
                        }));
                    } catch { return []; }
                };

                const artistResults = await Promise.all(
                    seedArtists.map(artist => fetchByTerm(artist, 8, `${artist} 팬 추천`))
                );

                artistResults.forEach(list => {
                    let addedForArtist = 0;
                    for (const item of list) {
                        if (item.genre) genreSet.add(item.genre);
                        const k = `${normalizeMatchText(item.artist)}|||${normalizeMatchText(item.track)}`;
                        if (seenKeys.has(k) || playedSet.has(k)) continue;
                        if (addedForArtist >= 3) break;
                        seenKeys.add(k);
                        collected.push(item);
                        addedForArtist++;
                    }
                });

                const topGenres = Array.from(genreSet).slice(0, 2);
                if (topGenres.length > 0) {
                    const genreResults = await Promise.all(
                        topGenres.map(g => fetchByTerm(g, 10, `${g} 장르 추천`))
                    );
                    genreResults.forEach(list => {
                        let added = 0;
                        for (const item of list) {
                            const k = `${normalizeMatchText(item.artist)}|||${normalizeMatchText(item.track)}`;
                            if (seenKeys.has(k) || playedSet.has(k)) continue;
                            if (added >= 4) break;
                            seenKeys.add(k);
                            collected.push(item);
                            added++;
                        }
                    });
                }

                for (let i = collected.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [collected[i], collected[j]] = [collected[j], collected[i]];
                }

                state.discoverData.recs = collected.slice(0, 16);
                state.discoverData.recSource = `최근 자주 들은 아티스트(${seedArtists.slice(0, 3).join(', ')})와 유사 장르를 분석했습니다.`;
                state.discoverData.recsLoadedFor = cacheKey;
            } catch (err) {
                console.error('추천 로드 오류:', err);
                showToast('추천 목록을 불러오지 못했습니다.', 'error');
            } finally {
                state.discoverData.recsLoading = false;
                renderDiscoverRecs();
            }
        }

        async function loadRadar(force = false) {
            const data = state.computed;
            if (!data) return;

            const effectiveSeeds = data.topArtists.slice(0, 6).map(a => a.name);
            const cacheKey = `${data.username}_${effectiveSeeds.join(',')}`;
            if (effectiveSeeds.length === 0) {
                state.discoverData.radarSeeds = [];
                state.discoverData.radar = [];
                state.discoverData.radarLoadedFor = cacheKey;
                renderRadar();
                return;
            }

            if (!force && state.discoverData.radarLoadedFor === cacheKey && state.discoverData.radar.length > 0) {
                renderRadar();
                return;
            }

            state.discoverData.radarLoading = true;
            state.discoverData.radarSeeds = effectiveSeeds;
            renderRadar();

            try {
                const fetchArtistSongs = async (artistName) => {
                    try {
                        const clean = String(artistName || '').replace(/\(.*?\)|\[.*?\]/g, '').trim() || artistName;
                        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(clean)}&media=music&entity=song&country=US&limit=15`);
                        if (!res.ok) return [];
                        const json = await res.json();
                        const normSeed = normalizeMatchText(clean);
                        return (json.results || [])
                            .filter(r => r.releaseDate && normalizeMatchText(r.artistName).includes(normSeed.slice(0, 3)))
                            .map(r => ({
                                track: r.trackName,
                                artist: r.artistName,
                                album: r.collectionName || '',
                                genre: r.primaryGenreName || '',
                                releaseDate: r.releaseDate,
                                releaseTs: new Date(r.releaseDate).getTime() || 0,
                                artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '300x300bb') : null,
                            }))
                            .sort((a, b) => b.releaseTs - a.releaseTs)
                            .slice(0, 3);
                    } catch { return []; }
                };

                const results = await Promise.all(effectiveSeeds.map(fetchArtistSongs));
                const seen = new Set();
                const merged = [];
                results.flat().forEach(item => {
                    const k = `${normalizeMatchText(item.artist)}|||${normalizeMatchText(item.track)}`;
                    if (!seen.has(k)) {
                        seen.add(k);
                        merged.push(item);
                    }
                });

                merged.sort((a, b) => b.releaseTs - a.releaseTs);
                state.discoverData.radar = merged.slice(0, 16);
                state.discoverData.radarLoadedFor = cacheKey;
            } catch (err) {
                console.error('신곡 레이더 오류:', err);
                showToast('신곡 레이더를 불러오지 못했습니다.', 'error');
            } finally {
                state.discoverData.radarLoading = false;
                renderRadar();
            }
        }

        async function fetchWithTimeout(url, ms = 3500) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), ms);
            try {
                return await fetch(url, { signal: controller.signal });
            } finally {
                clearTimeout(timer);
            }
        }

        function parseItunesRssEntries(entries) {
            return (entries || []).map((e, idx) => {
                const imgs = e['im:image'] || [];
                const bestImg = imgs.length > 0 ? imgs[imgs.length - 1].label : null;
                return {
                    rank: idx + 1,
                    track: e['im:name'] ? e['im:name'].label : '제목 없음',
                    artist: e['im:artist'] ? e['im:artist'].label : '알 수 없음',
                    album: (e['im:collection'] && e['im:collection']['im:name']) ? e['im:collection']['im:name'].label : '',
                    genre: (e.category && e.category.attributes) ? e.category.attributes.label : '',
                    artworkUrl: bestImg ? bestImg.replace('170x170bb', '250x250bb') : null,
                };
            });
        }

        async function loadTopChart(country, force = false) {
            if (!force && state.discoverData.chartsLoaded[country] && state.discoverData.charts[country].length > 0) {
                renderTopChart(country);
                return;
            }
            if (state.discoverData.chartsLoading[country]) return;

            state.discoverData.chartsLoading[country] = true;
            renderTopChart(country);

            try {
                let parsed = [];

                if (country !== 'kr') {
                    const res = await fetchWithTimeout(`https://itunes.apple.com/${country}/rss/topsongs/limit=100/json`, 6000);
                    if (res.ok) {
                        const json = await res.json();
                        parsed = parseItunesRssEntries(json.feed && json.feed.entry);
                    }
                }

                if (country === 'kr' && parsed.length === 0) {
                    try {
                        const localRes = await fetchWithTimeout(`./kr-chart.json?t=${Date.now()}`, 5000);
                        if (localRes.ok) {
                            const json = await localRes.json();
                            const results = (json.feed && json.feed.results) || [];
                            if (results.length > 0) {
                                parsed = results.map((item, idx) => ({
                                    rank: idx + 1,
                                    track: item.name || '제목 없음',
                                    artist: item.artistName || '알 수 없음',
                                    album: item.collectionName || '',
                                    genre: (item.genres && item.genres[0]) ? item.genres[0].name : '',
                                    artworkUrl: item.artworkUrl100 ? item.artworkUrl100.replace('100x100bb', '250x250bb') : null,
                                }));
                            }
                        }
                    } catch {}
                }

                if (country === 'kr' && parsed.length === 0) {
                    const appleMusicFeedUrl = `https://rss.applemarketingtools.com/api/v2/kr/music/most-played/100/songs.json`;
                    const proxyUrls = [
                        `https://api.allorigins.win/raw?url=${encodeURIComponent(appleMusicFeedUrl)}`,
                        `https://corsproxy.io/?${encodeURIComponent(appleMusicFeedUrl)}`
                    ];

                    for (const pUrl of proxyUrls) {
                        try {
                            const res = await fetchWithTimeout(pUrl, 3000);
                            if (!res.ok) continue;
                            const json = await res.json();
                            const results = (json.feed && json.feed.results) || [];
                            if (results.length > 0) {
                                parsed = results.map((item, idx) => ({
                                    rank: idx + 1,
                                    track: item.name || '제목 없음',
                                    artist: item.artistName || '알 수 없음',
                                    album: item.collectionName || '',
                                    genre: (item.genres && item.genres[0]) ? item.genres[0].name : '',
                                    artworkUrl: item.artworkUrl100 ? item.artworkUrl100.replace('100x100bb', '250x250bb') : null,
                                }));
                                break;
                            }
                        } catch {}
                    }

                    if (parsed.length === 0) {
                        const res = await fetchWithTimeout('https://itunes.apple.com/us/rss/topsongs/limit=100/genre=51/json', 6000);
                        if (res.ok) {
                            const json = await res.json();
                            parsed = parseItunesRssEntries(json.feed && json.feed.entry);
                        }
                    }
                }

                if (parsed.length === 0) {
                    const fallbackTerm = country === 'jp' ? 'J-Pop' : country === 'us' ? 'Pop' : 'K-Pop';
                    const res = await fetchWithTimeout(`https://itunes.apple.com/search?term=${encodeURIComponent(fallbackTerm)}&media=music&entity=song&country=US&limit=100`, 6000);
                    if (res.ok) {
                        const json = await res.json();
                        parsed = (json.results || []).map((r, idx) => ({
                            rank: idx + 1,
                            track: r.trackName || '제목 없음',
                            artist: r.artistName || '알 수 없음',
                            album: r.collectionName || '',
                            genre: r.primaryGenreName || '',
                            artworkUrl: r.artworkUrl100 ? r.artworkUrl100.replace('100x100bb', '250x250bb') : null,
                        }));
                    }
                }

                if (parsed.length === 0) throw new Error('차트 데이터를 가져올 수 없습니다.');

                state.discoverData.charts[country] = parsed;
                state.discoverData.chartsLoaded[country] = true;
            } catch (err) {
                console.error(`${country} 차트 로드 오류:`, err);
                const countryName = { kr: '한국', us: '미국', jp: '일본' }[country] || country;
                showToast(`${countryName} TOP 100 차트를 불러오지 못했습니다.`, 'error');
            } finally {
                state.discoverData.chartsLoading[country] = false;
                renderTopChart(country);
            }
        }

        function renderDiscoverRecs() {
            const listEl = document.getElementById('recs-list');
            const seedsEl = document.getElementById('recs-seed-chips');
            const descEl = document.getElementById('recs-desc');

            if (state.discoverData.recSource) {
                descEl.textContent = state.discoverData.recSource;
            }

            seedsEl.innerHTML = (state.discoverData.recSeeds || []).map(s => `
                <span class="px-2.5 py-1 rounded-full bg-lb-purple/15 border border-lb-purple/30 text-[11px] font-bold text-lb-lavender"># ${escapeHTML(s)}</span>
            `).join('');

            if (state.discoverData.recsLoading) {
                listEl.innerHTML = `<div class="col-span-full">${buildSkeletonRows(6)}</div>`;
                return;
            }

            const recs = state.discoverData.recs;
            if (!recs || recs.length === 0) {
                listEl.innerHTML = `<div class="col-span-full py-12 text-center text-xs text-slate-500">아직 들은 음악 기록이 없어 추천곡이 없습니다.</div>`;
                return;
            }

            listEl.innerHTML = recs.map(item => {
                const ytmUrl = getYouTubeMusicSearchURL(item.artist, item.track);
                return `
                    <a href="${escapeHTML(ytmUrl)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border hover:border-lb-purple/50 transition active:scale-[0.99]">
                        <div class="flex items-center gap-3 min-w-0">
                            ${buildArtworkThumbHTML(item.artist, item.track, null, null, 'w-12 h-12 rounded-xl', item.artworkUrl)}
                            <div class="min-w-0">
                                <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(item.track)}</p>
                                <p class="text-xs text-slate-400 truncate">${escapeHTML(item.artist)}</p>
                                <span class="inline-block mt-0.5 text-[10px] font-semibold text-lb-lavender">${escapeHTML(item.reason || item.genre)}</span>
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${buildBookmarkBtnHTML(item)}
                            <span class="w-8 h-8 rounded-xl bg-sp-green/15 group-hover:bg-sp-green text-sp-green group-hover:text-sp-fg flex items-center justify-center transition" title="모르페 / YT Music에서 열기">
                                <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                            </span>
                        </div>
                    </a>
                `;
            }).join('');
        }

        function renderRadar() {
            const listEl = document.getElementById('radar-list');
            const seedsEl = document.getElementById('radar-seed-chips');

            seedsEl.innerHTML = (state.discoverData.radarSeeds || []).map(s => `
                <span class="px-2.5 py-1 rounded-full bg-lb-orange/15 border border-lb-orange/30 text-[11px] font-bold text-lb-orange"># ${escapeHTML(s)}</span>
            `).join('');

            if (state.discoverData.radarLoading) {
                listEl.innerHTML = `<div class="col-span-full">${buildSkeletonRows(6)}</div>`;
                return;
            }

            const items = state.discoverData.radar;
            if (!items || items.length === 0) {
                listEl.innerHTML = `<div class="col-span-full py-12 text-center text-xs text-slate-500">아직 들은 아티스트 기록이 없어 신곡 레이더가 비어 있습니다.</div>`;
                return;
            }

            const sixtyDaysAgo = Date.now() - 60 * 86400 * 1000;
            listEl.innerHTML = items.map(item => {
                const ytmUrl = getYouTubeMusicSearchURL(item.artist, item.track);
                const d = item.releaseTs ? new Date(item.releaseTs) : null;
                const dateLabel = d ? `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}` : '';
                const isNew = item.releaseTs >= sixtyDaysAgo;
                return `
                    <a href="${escapeHTML(ytmUrl)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border hover:border-lb-orange/50 transition active:scale-[0.99]">
                        <div class="flex items-center gap-3 min-w-0">
                            ${buildArtworkThumbHTML(item.artist, item.track, null, null, 'w-12 h-12 rounded-xl', item.artworkUrl)}
                            <div class="min-w-0">
                                <div class="flex items-center gap-1.5">
                                    ${isNew ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-black shrink-0">NEW</span>` : ''}
                                    <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(item.track)}</p>
                                </div>
                                <p class="text-xs text-slate-400 truncate">${escapeHTML(item.artist)}</p>
                                <span class="inline-block mt-0.5 text-[10px] font-semibold text-slate-500">발매일 ${escapeHTML(dateLabel)}</span>
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${buildBookmarkBtnHTML(item)}
                            <span class="w-8 h-8 rounded-xl bg-sp-green/15 group-hover:bg-sp-green text-sp-green group-hover:text-sp-fg flex items-center justify-center transition">
                                <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                            </span>
                        </div>
                    </a>
                `;
            }).join('');
        }

        function renderBookmarks() {
            const listEl = document.getElementById('bookmarks-list');
            updateBookmarkPill();

            if (!bookmarks || bookmarks.length === 0) {
                listEl.innerHTML = `<div class="col-span-full py-12 text-center text-xs text-slate-500">찜한 곡이 없습니다. 추천이나 TOP 100 차트에서 ☆ 버튼을 눌러 저장해 보세요!</div>`;
                return;
            }

            listEl.innerHTML = bookmarks.map(item => {
                const ytmUrl = getYouTubeMusicSearchURL(item.artist, item.track);
                return `
                    <a href="${escapeHTML(ytmUrl)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center justify-between gap-2.5 p-3 rounded-2xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border hover:border-amber-400/50 transition">
                        <div class="flex items-center gap-3 min-w-0">
                            ${buildArtworkThumbHTML(item.artist, item.track, null, null, 'w-12 h-12 rounded-xl', item.artworkUrl)}
                            <div class="min-w-0">
                                <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(item.track)}</p>
                                <p class="text-xs text-slate-400 truncate">${escapeHTML(item.artist)}</p>
                                ${item.genre ? `<span class="inline-block mt-0.5 text-[10px] font-semibold text-slate-500">${escapeHTML(item.genre)}</span>` : ''}
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${buildBookmarkBtnHTML(item)}
                            <span class="w-8 h-8 rounded-xl bg-sp-green/15 group-hover:bg-sp-green text-sp-green group-hover:text-sp-fg flex items-center justify-center transition">
                                <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                            </span>
                        </div>
                    </a>
                `;
            }).join('');
        }

        function getPlayedCountMap() {
            const map = new Map();
            const listens = (state.computed && state.computed.recentListens) || [];
            listens.forEach(l => {
                const k = `${normalizeMatchText(l.artist)}|||${normalizeMatchText(l.track)}`;
                map.set(k, (map.get(k) || 0) + 1);
            });
            return map;
        }

        function buildRankColumnHTML(rank, delta) {
            const rankCls = rank <= 3
                ? 'text-lb-orange font-black'
                : rank <= 10 ? 'text-lb-lavender font-extrabold' : 'text-slate-400 font-bold';

            let indicatorHTML = '';
            if (delta === 'NEW') {
                indicatorHTML = `<span class="text-[8px] font-black text-sky-400 tracking-tighter leading-none" title="신규 진입">NEW</span>`;
            } else if (typeof delta === 'number' && delta > 0) {
                indicatorHTML = `<span class="text-[9px] leading-none text-[#1DB954]" title="${delta}계단 상승">▲</span>`;
            } else if (typeof delta === 'number' && delta < 0) {
                indicatorHTML = `<span class="text-[9px] leading-none text-rose-500" title="${Math.abs(delta)}계단 하락">▼</span>`;
            } else if (delta === 0) {
                indicatorHTML = `<span class="text-[9px] leading-none text-slate-500" title="순위 변동 없음">•</span>`;
            }

            return `
                <div class="w-8 flex flex-col items-center justify-center shrink-0 gap-1 leading-none">
                    <span class="text-sm ${rankCls}">${rank}</span>
                    ${indicatorHTML}
                </div>
            `;
        }

        function getDailyDeltaMaps(country) {
            const byVideoId = new Map();
            const byNormKey = new Map();
            const cData = archiveState.data && archiveState.data.countries && archiveState.data.countries[country];
            const rankings = cData && cData.daily && cData.daily.rankings;
            if (Array.isArray(rankings)) {
                rankings.forEach(r => {
                    if (r.videoId) byVideoId.set(r.videoId, r.delta);
                    const nk = `${normalizeMatchText(r.artist)}|||${normalizeMatchText(r.track)}`;
                    if (nk) byNormKey.set(nk, r.delta);
                });
            }
            return { byVideoId, byNormKey };
        }

        function renderTopChart(country) {
            const listEl = document.getElementById(`chart-list-${country}`);
            if (state.discoverData.chartsLoading[country]) {
                const countryName = { kr: '한국', us: '미국', jp: '일본' }[country] || country;
                listEl.innerHTML = buildSkeletonRows(8);
                return;
            }

            const playedMap = getPlayedCountMap();
            const { byNormKey } = getDailyDeltaMaps(country);
            const q = (state.discoverData.chartSearch[country] || '').trim().toLowerCase();
            const unheardOnly = Boolean(state.discoverData.chartUnheardOnly[country]);

            const items = (state.discoverData.charts[country] || []).filter(item => {
                const k = `${normalizeMatchText(item.artist)}|||${normalizeMatchText(item.track)}`;
                const playCount = playedMap.get(k) || 0;
                if (unheardOnly && playCount > 0) return false;
                if (!q) return true;
                return item.track.toLowerCase().includes(q)
                    || item.artist.toLowerCase().includes(q)
                    || item.genre.toLowerCase().includes(q);
            });

            if (items.length === 0) {
                listEl.innerHTML = `<div class="py-12 text-center text-xs text-slate-500">${(q || unheardOnly) ? '조건에 맞는 곡이 없습니다.' : '차트 데이터가 없습니다. 새로 불러오기를 눌러 주세요.'}</div>`;
                return;
            }

            listEl.innerHTML = items.map(item => {
                const ytmUrl = getYouTubeMusicSearchURL(item.artist, item.track);
                const k = `${normalizeMatchText(item.artist)}|||${normalizeMatchText(item.track)}`;
                const playCount = playedMap.get(k) || 0;
                const delta = byNormKey.has(k) ? byNormKey.get(k) : null;
                return `
                    <a href="${escapeHTML(ytmUrl)}" target="_blank" rel="noopener noreferrer"
                       class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                        <div class="flex items-center gap-3 min-w-0">
                            ${buildRankColumnHTML(item.rank, delta)}
                            ${buildArtworkThumbHTML(item.artist, item.track, null, null, 'w-11 h-11 rounded-xl', item.artworkUrl)}
                            <div class="min-w-0">
                                <div class="flex items-center gap-1.5">
                                    <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(item.track)}</p>
                                    ${playCount > 0 ? `<span class="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-extrabold text-emerald-300 shrink-0">🎧 ${playCount}회</span>` : ''}
                                </div>
                                <p class="text-xs text-slate-400 truncate">${escapeHTML(item.artist)}${item.genre ? ` · <span class="text-slate-500">${escapeHTML(item.genre)}</span>` : ''}</p>
                            </div>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0">
                            ${buildBookmarkBtnHTML(item)}
                            <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">
                                ▶ 재생
                            </span>
                        </div>
                    </a>
                `;
            }).join('');
        }

        const archiveState = {
            data: null,
            loading: false,
            country: 'kr',
            mode: 'today',       // 'today' | 'daily' | 'rolling' | 'tree' | 'trends'
            rollingPeriod: '7d', // '1d' | '7d' | '30d' | '90d' | '365d'
            expandedYear: '',
            selectedYear: '',
            selectedMonth: 'ALL',
        };

        const liveChartState = {
            country: 'kr',
        };

        function getYouTubeMusicWatchURL(videoId, artist, track) {
            if (!videoId) return getYouTubeMusicSearchURL(artist, track);
            const webUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
            const pkg = (settings.ytmPackage || '').trim();
            const isAndroid = /Android/i.test(navigator.userAgent);
            if (pkg && isAndroid) {
                return `intent://music.youtube.com/watch?v=${encodeURIComponent(videoId)}#Intent;scheme=https;package=${encodeURIComponent(pkg)};S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
            }
            return webUrl;
        }

        async function loadChartArchive(force = false) {
            if (!force && archiveState.data) {
                renderChartArchive();
                return;
            }
            if (archiveState.loading) return;
            archiveState.loading = true;
            renderChartArchive();

            try {
                const res = await fetch(`./chart-stats.json?t=${Date.now()}`);
                if (!res.ok) throw new Error('아직 생성된 차트 아카이브 데이터가 없습니다. 워크플로우를 1회 실행해 주세요.');
                archiveState.data = await res.json();
            } catch (err) {
                console.error('아카이브 로드 오류:', err);
                archiveState.data = null;
                showToast(err.message || '아카이브를 불러오지 못했습니다.', 'error');
            } finally {
                archiveState.loading = false;
                renderChartArchive();
            }
        }

        function renderArchiveTree(data) {
            const treeEl = document.getElementById('archive-tree-bar');
            const years = (data && data.availableYears) || [];
            const months = (data && data.availableMonths) || [];

            if (years.length === 0) {
                treeEl.innerHTML = `<div class="text-xs text-slate-500 text-center py-3">기록된 연도가 없습니다.</div>`;
                return;
            }

            if (!archiveState.selectedYear || !years.includes(archiveState.selectedYear)) {
                archiveState.selectedYear = years[0];
            }
            if (!archiveState.expandedYear || !years.includes(archiveState.expandedYear)) {
                archiveState.expandedYear = archiveState.selectedYear;
            }

            treeEl.innerHTML = years.map(y => {
                const isExpanded = archiveState.expandedYear === y;
                const isYearSelected = archiveState.selectedYear === y && archiveState.selectedMonth === 'ALL';
                const monthsForYear = months.filter(ym => ym.startsWith(`${y}-`));

                return `
                    <div class="rounded-2xl bg-lb-bg border border-lb-border overflow-hidden">
                        <div class="flex items-center justify-between px-3.5 py-2.5 gap-2">
                            <button type="button" data-tree-toggle="${y}" class="tree-toggle-btn flex items-center gap-2 text-xs font-extrabold text-white flex-1 text-left">
                                <span class="text-[10px] text-slate-400">${isExpanded ? '▼' : '▶'}</span>
                                <span>📂 ${y}년</span>
                                <span class="text-[10px] font-semibold text-slate-500">(${monthsForYear.length}개월)</span>
                            </button>
                            <button type="button" data-tree-year="${y}" class="tree-year-btn px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${isYearSelected ? 'bg-sp-green text-sp-fg font-extrabold' : 'bg-sp-tile text-slate-200 hover:text-white'}">
                                연간 전체
                            </button>
                        </div>
                        ${isExpanded ? `
                            <div class="px-3.5 pb-3 pt-1 border-t border-lb-border/60 flex items-center gap-1.5 flex-wrap">
                                ${monthsForYear.map(ym => {
                                    const mNum = parseInt(ym.split('-')[1], 10);
                                    const active = archiveState.selectedYear === y && archiveState.selectedMonth === ym;
                                    return `<button type="button" data-tree-month="${ym}" class="tree-month-btn px-3 py-1.5 rounded-xl text-xs font-bold transition ${active ? 'bg-white text-lb-bg shadow' : 'bg-lb-card border border-lb-border text-slate-300 hover:bg-lb-elevated'}">└ ${mNum}월</button>`;
                                }).join('')}
                            </div>
                        ` : ''}
                    </div>
                `;
            }).join('');

            treeEl.querySelectorAll('.tree-toggle-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const y = btn.dataset.treeToggle;
                    archiveState.expandedYear = archiveState.expandedYear === y ? '' : y;
                    renderArchiveTree(data);
                });
            });
            treeEl.querySelectorAll('.tree-year-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const y = btn.dataset.treeYear;
                    archiveState.selectedYear = y;
                    archiveState.expandedYear = y;
                    archiveState.selectedMonth = 'ALL';
                    renderChartArchive();
                });
            });
            treeEl.querySelectorAll('.tree-month-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const ym = btn.dataset.treeMonth;
                    archiveState.selectedYear = ym.split('-')[0];
                    archiveState.expandedYear = archiveState.selectedYear;
                    archiveState.selectedMonth = ym;
                    renderChartArchive();
                });
            });
        }

        function renderChartArchive() {
            const contentEl = document.getElementById('archive-content');
            const descEl = document.getElementById('archive-meta-desc');
            const badgeEl = document.getElementById('archive-days-badge');
            const rollingBar = document.getElementById('archive-rolling-bar');
            const treeBar = document.getElementById('archive-tree-bar');
            const trendsPanel = document.getElementById('archive-trends-panel');
            const trendsBox = document.getElementById('chart-trends-box');

            const isTrendsMode = archiveState.mode === 'trends';
            rollingBar.classList.toggle('hidden', archiveState.mode !== 'rolling');
            treeBar.classList.toggle('hidden', archiveState.mode !== 'tree');
            if (trendsPanel) trendsPanel.classList.toggle('hidden', !isTrendsMode);
            if (isTrendsMode && trendsBox) trendsBox.classList.remove('hidden');
            contentEl.classList.toggle('hidden', isTrendsMode);

            if (isTrendsMode) {
                const data = archiveState.data;
                if (data && data.countries) {
                    badgeEl.textContent = `누적 ${data.totalDays}일 · ${data.date}`;
                    descEl.textContent = `최근 갱신: ${data.updatedAt}${data.prevDate ? ` (비교 기준: ${data.prevDate})` : ''}`;
                }
                return;
            }

            if (archiveState.loading) {
                contentEl.innerHTML = buildSkeletonRows(6);
                return;
            }
            const data = archiveState.data;
            if (!data || !data.countries) {
                badgeEl.textContent = '데이터 없음';
                contentEl.innerHTML = `<div class="py-12 text-center text-xs text-slate-500">아직 누적된 차트 기록이 없습니다. 깃허브 액션이 1회 실행되면 자동으로 채워집니다.</div>`;
                return;
            }

            badgeEl.textContent = `누적 ${data.totalDays}일 · ${data.date}`;
            descEl.textContent = `최근 갱신: ${data.updatedAt}${data.prevDate ? ` (비교 기준: ${data.prevDate})` : ''}`;

            const cData = data.countries[archiveState.country];
            if (!cData) {
                contentEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">해당 국가 데이터가 없습니다.</div>`;
                return;
            }

            if (archiveState.mode === 'today') {
                const rankings = (cData.daily && cData.daily.rankings) || [];
                if (rankings.length === 0) {
                    contentEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">오늘 통합 순위 데이터가 아직 없습니다. 워크플로우 실행 후 자동으로 채워집니다.</div>`;
                    return;
                }
                contentEl.innerHTML = `
                    <div class="flex items-center justify-between text-[11px] text-slate-400 px-1 flex-wrap gap-1">
                        <span><strong class="text-white">${data.date}</strong> 통합 TOP ${rankings.length}</span>
                        <span class="flex items-center gap-2">
                            <span class="text-[#1DB954] font-bold">▲ 상승</span>
                            <span class="text-rose-500 font-bold">▼ 하락</span>
                            <span class="text-slate-500 font-bold">• 유지</span>
                            <span class="text-sky-400 font-bold">NEW</span>
                        </span>
                    </div>
                    <div class="divide-y divide-lb-border/60">
                        ${rankings.map(it => {
                            const url = getYouTubeMusicWatchURL(it.videoId, it.artist, it.track);
                            const deltaText = it.delta === 'NEW'
                                ? '<span class="text-sky-400 font-bold">신규 진입</span>'
                                : (typeof it.delta === 'number' && it.delta > 0)
                                    ? `<span class="text-[#1DB954] font-bold">+${it.delta}</span>`
                                    : (typeof it.delta === 'number' && it.delta < 0)
                                        ? `<span class="text-rose-400 font-bold">${it.delta}</span>`
                                        : '';
                            return `
                                <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                                   class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                                    <div class="flex items-center gap-3 min-w-0">
                                        ${buildRankColumnHTML(it.rank, it.delta)}
                                        <div class="min-w-0">
                                            <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                            <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)}${deltaText ? ` · ${deltaText}` : ''}</p>
                                        </div>
                                    </div>
                                    <div class="flex items-center gap-1.5 shrink-0">
                                        ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                                        <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶ 재생</span>
                                    </div>
                                </a>
                            `;
                        }).join('')}
                    </div>
                `;
                return;
            }

            if (archiveState.mode === 'daily') {
                if (!data.prevDate) {
                    contentEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-400 rounded-2xl bg-lb-bg border border-lb-border">🌱 오늘이 첫 기록일입니다! 내일 갱신부터 신규 진입(+)과 이탈(-) 곡이 표시됩니다.<br><span class="text-slate-500">위 드롭다운에서 '최근 기간별'이나 '연도·월별 트리'를 선택하면 오늘 누적된 랭킹을 바로 볼 수 있어요.</span></div>`;
                    return;
                }
                const entered = (cData.daily && cData.daily.entered) || [];
                const exited = (cData.daily && cData.daily.exited) || [];

                const renderDiffList = (items, isEnter) => {
                    if (items.length === 0) {
                        return `<p class="text-xs text-slate-500 py-6 text-center">${isEnter ? '신규 진입한 곡이 없습니다.' : '차트에서 빠진 곡이 없습니다.'}</p>`;
                    }
                    return items.map(it => {
                        const url = getYouTubeMusicWatchURL(it.videoId, it.artist, it.track);
                        const rankBadge = isEnter
                            ? `<span class="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-extrabold shrink-0">#${it.rank}</span>`
                            : `<span class="px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[11px] font-extrabold shrink-0">전일 #${it.prevRank}</span>`;
                        return `
                            <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                               class="group flex items-center justify-between gap-2.5 p-2.5 rounded-2xl bg-lb-bg/80 hover:bg-lb-elevated border border-lb-border transition">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    ${rankBadge}
                                    <div class="min-w-0">
                                        <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                        <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1.5 shrink-0">
                                    ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                                    <span class="w-8 h-8 rounded-xl bg-sp-green/15 group-hover:bg-sp-green text-sp-green group-hover:text-sp-fg flex items-center justify-center transition">
                                        <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                                    </span>
                                </div>
                            </a>
                        `;
                    }).join('');
                };

                contentEl.innerHTML = `
                    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div class="space-y-2.5">
                            <div class="flex items-center justify-between px-1">
                                <h4 class="text-xs font-extrabold text-emerald-300">➕ 신규 진입 (${entered.length}곡)</h4>
                            </div>
                            <div class="space-y-2">${renderDiffList(entered, true)}</div>
                        </div>
                        <div class="space-y-2.5">
                            <div class="flex items-center justify-between px-1">
                                <h4 class="text-xs font-extrabold text-rose-300">➖ 차트 아웃 (${exited.length}곡)</h4>
                            </div>
                            <div class="space-y-2">${renderDiffList(exited, false)}</div>
                        </div>
                    </div>
                `;
                return;
            }

            let pData = { daysCount: 0, tracks: [] };
            let headerLabel = '';

            if (archiveState.mode === 'tree') {
                renderArchiveTree(data);
                if (archiveState.selectedMonth === 'ALL') {
                    pData = (cData.byYear && cData.byYear[archiveState.selectedYear]) || { daysCount: 0, tracks: [] };
                    headerLabel = `<strong class="text-white">${archiveState.selectedYear}년 전체</strong> (${pData.daysCount}일 누적) TOP ${pData.tracks.length}`;
                } else {
                    const mNum = parseInt(archiveState.selectedMonth.split('-')[1], 10);
                    pData = (cData.byMonth && cData.byMonth[archiveState.selectedMonth]) || { daysCount: 0, tracks: [] };
                    headerLabel = `<strong class="text-white">${archiveState.selectedYear}년 ${mNum}월</strong> (${pData.daysCount}일 누적) TOP ${pData.tracks.length}`;
                }
            } else if (archiveState.rollingPeriod === '1d') {
                const p1d = cData.periods && cData.periods['1d'];
                if (p1d && Array.isArray(p1d.tracks) && p1d.tracks.length > 0) {
                    pData = p1d;
                    headerLabel = `최근 <strong class="text-white">1일</strong> (${data.date}) TOP ${pData.tracks.length}`;
                } else {
                    const dailyRankings = (cData.daily && cData.daily.rankings) || [];
                    pData = {
                        daysCount: dailyRankings.length > 0 ? 1 : 0,
                        tracks: dailyRankings.map(it => ({
                            rank: it.rank,
                            track: it.track,
                            artist: it.artist,
                            videoId: it.videoId,
                            peak: it.rank,
                            days: 1,
                            score: Math.max(1, 101 - (it.rank || 100)),
                            delta: it.delta,
                        })),
                    };
                    headerLabel = `최근 <strong class="text-white">1일</strong> (${data.date}) TOP ${pData.tracks.length}`;
                }
            } else {
                pData = (cData.periods && cData.periods[archiveState.rollingPeriod]) || { daysCount: 0, tracks: [] };
                headerLabel = `최근 <strong class="text-white">${pData.daysCount}일</strong> 누적 순위 점수 합산 TOP ${pData.tracks.length}`;
            }

            if (!pData.tracks || pData.tracks.length === 0) {
                contentEl.innerHTML = `<div class="py-10 text-center text-xs text-slate-500">해당 기간에 누적된 기록이 없습니다.</div>`;
                return;
            }

            contentEl.innerHTML = `
                <div class="text-[11px] text-slate-400 px-1">${headerLabel}</div>
                <div class="divide-y divide-lb-border/60">
                    ${pData.tracks.map(it => {
                        const url = getYouTubeMusicWatchURL(it.videoId, it.artist, it.track);
                        const { byVideoId } = getDailyDeltaMaps(archiveState.country);
                        const delta = it.videoId && byVideoId.has(it.videoId) ? byVideoId.get(it.videoId) : null;
                        return `
                            <a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer"
                               class="group flex items-center justify-between gap-2.5 py-2.5 px-2 -mx-2 rounded-2xl hover:bg-white/[0.04] transition">
                                <div class="flex items-center gap-3 min-w-0">
                                    ${buildRankColumnHTML(it.rank, delta)}
                                    <div class="min-w-0">
                                        <p class="text-sm font-bold text-white truncate group-hover:text-lb-orange transition">${escapeHTML(it.track)}</p>
                                        <p class="text-xs text-slate-400 truncate">${escapeHTML(it.artist)}</p>
                                        <p class="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1 flex-wrap">
                                            <span class="text-lb-lavender font-semibold">최고 #${it.peak}</span>
                                            <span>·</span>
                                            <span>${it.days}일 차트인</span>
                                            <span>·</span>
                                            <span class="text-slate-200 font-bold">${it.score.toLocaleString()}점</span>
                                        </p>
                                    </div>
                                </div>
                                <div class="flex items-center gap-1.5 shrink-0">
                                    ${buildBookmarkBtnHTML({ track: it.track, artist: it.artist, genre: '', artworkUrl: null })}
                                    <span class="px-2.5 py-1.5 rounded-xl bg-sp-tile group-hover:bg-sp-green text-white group-hover:text-sp-fg text-[11px] font-bold shrink-0 transition">▶ 재생</span>
                                </div>
                            </a>
                        `;
                    }).join('')}
                </div>
            `;
        }

        function switchDiscoverGroup(group) {
            ['recs_group', 'live_chart', 'archive', 'bookmarks'].forEach(g => {
                document.getElementById(`discover-group-${g}`).classList.toggle('hidden', g !== group);
            });
            document.querySelectorAll('.discover-group-btn').forEach(btn => {
                const active = btn.dataset.group === group;
                btn.className = active
                    ? 'discover-group-btn py-2 px-2 rounded-full text-[11px] sm:text-xs font-extrabold transition text-center bg-sp-green text-sp-fg shadow truncate'
                    : 'discover-group-btn py-2 px-2 rounded-full text-[11px] sm:text-xs font-bold transition text-center bg-sp-tile text-white hover:bg-sp-hover truncate';
            });
        }

        function switchDiscoverSub(sub) {
            state.discoverSub = sub;

            if (sub === 'recs' || sub === 'radar') {
                switchDiscoverGroup('recs_group');
                document.getElementById('discover-panel-recs').classList.toggle('hidden', sub !== 'recs');
                document.getElementById('discover-panel-radar').classList.toggle('hidden', sub !== 'radar');
                document.querySelectorAll('.recs-toggle-btn').forEach(btn => {
                    const active = btn.dataset.sub === sub;
                    btn.className = active
                        ? 'recs-toggle-btn py-2 rounded-xl text-xs font-extrabold bg-sp-green text-sp-fg transition'
                        : 'recs-toggle-btn py-2 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
                });
                if (sub === 'recs') loadRecommendations(false);
                else loadRadar(false);
            } else if (sub === 'kr' || sub === 'us' || sub === 'jp') {
                switchDiscoverGroup('live_chart');
                liveChartState.country = sub;
                document.getElementById('live-chart-country-select').value = sub;
                document.getElementById('live-chart-search').value = state.discoverData.chartSearch[sub] || '';
                document.getElementById('live-chart-unheard').checked = Boolean(state.discoverData.chartUnheardOnly[sub]);
                ['kr', 'us', 'jp'].forEach(c => {
                    document.getElementById(`discover-panel-${c}`).classList.toggle('hidden', c !== sub);
                });
                loadTopChart(sub, false);
            } else if (sub === 'archive') {
                switchDiscoverGroup('archive');
                loadChartArchive(false);
            } else if (sub === 'bookmarks') {
                switchDiscoverGroup('bookmarks');
                renderBookmarks();
            }
        }

        async function runFriendCompatibility(friendName) {
            const resultEl = document.getElementById('compat-result');
            const myListens = (state.computed && state.computed.recentListens) || [];
            if (myListens.length === 0) {
                showToast('먼저 내 계정의 재생 기록이 필요합니다.', 'error');
                return;
            }

            resultEl.classList.remove('hidden');
            resultEl.innerHTML = `<p class="text-xs text-slate-400 text-center py-4">🔍 @${escapeHTML(friendName)} 님의 취향을 분석하는 중...</p>`;

            try {
                const res = await fetch(`https://api.listenbrainz.org/1/user/${encodeURIComponent(friendName)}/listens?count=100`);
                if (res.status === 404) throw new Error(`'${friendName}' 계정을 찾을 수 없습니다.`);
                if (!res.ok) throw new Error(`서버 응답 오류 (${res.status})`);
                const json = await res.json();
                const friendRaw = (json.payload && json.payload.listens) || [];
                if (friendRaw.length === 0) throw new Error(`@${friendName} 님의 최근 재생 기록이 없습니다.`);

                const myArtists = new Map();
                const myTracks = new Map();
                myListens.forEach(l => {
                    const ak = normalizeMatchText(l.artist);
                    const tk = `${ak}|||${normalizeMatchText(l.track)}`;
                    if (ak) myArtists.set(ak, l.artist);
                    if (tk) myTracks.set(tk, `${l.track} — ${l.artist}`);
                });

                const friendArtists = new Map();
                const friendTracks = new Map();
                friendRaw.forEach(item => {
                    const m = item.track_metadata || {};
                    const artist = m.artist_name || '';
                    const track = m.track_name || '';
                    const ak = normalizeMatchText(artist);
                    const tk = `${ak}|||${normalizeMatchText(track)}`;
                    if (ak) friendArtists.set(ak, artist);
                    if (tk) friendTracks.set(tk, `${track} — ${artist}`);
                });

                const commonArtists = [];
                myArtists.forEach((label, k) => { if (friendArtists.has(k)) commonArtists.push(label); });

                const commonTracks = [];
                myTracks.forEach((label, k) => { if (friendTracks.has(k)) commonTracks.push(label); });

                const minArtists = Math.max(1, Math.min(myArtists.size, friendArtists.size));
                const minTracks = Math.max(1, Math.min(myTracks.size, friendTracks.size));
                const artistRatio = commonArtists.length / minArtists;
                const trackRatio = commonTracks.length / minTracks;
                const score = Math.min(100, Math.round((artistRatio * 0.65 + trackRatio * 0.35) * 100));

                const verdict = score >= 70 ? '🔥 소울메이트급 음악 취향!'
                    : score >= 40 ? '✨ 꽤 잘 통하는 플레이리스트 메이트!'
                    : score >= 15 ? '🎧 공통분모가 있는 흥미로운 조합'
                    : '🧭 서로 다른 매력의 음악 세계';

                resultEl.innerHTML = `
                    <div class="flex items-center justify-between gap-3 flex-wrap">
                        <div>
                            <p class="text-xs font-bold text-slate-400">@${escapeHTML(getActiveUsername())} × @${escapeHTML(friendName)}</p>
                            <p class="text-sm font-extrabold text-white mt-0.5">${verdict}</p>
                        </div>
                        <div class="px-3.5 py-2 rounded-2xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-lg font-black">
                            ${score}%
                        </div>
                    </div>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                        <div class="bg-lb-card rounded-xl p-3 border border-lb-border space-y-1.5">
                            <p class="text-[11px] font-bold text-lb-lavender">🎤 겹치는 아티스트 (${commonArtists.length}명)</p>
                            <p class="text-xs text-slate-300 leading-relaxed">${commonArtists.length > 0 ? escapeHTML(commonArtists.slice(0, 8).join(', ')) : '겹치는 아티스트가 없습니다.'}</p>
                        </div>
                        <div class="bg-lb-card rounded-xl p-3 border border-lb-border space-y-1.5">
                            <p class="text-[11px] font-bold text-lb-orange">🎵 겹치는 곡 (${commonTracks.length}곡)</p>
                            <p class="text-xs text-slate-300 leading-relaxed">${commonTracks.length > 0 ? escapeHTML(commonTracks.slice(0, 5).join(' / ')) : '겹치는 곡이 없습니다.'}</p>
                        </div>
                    </div>
                `;
            } catch (err) {
                resultEl.innerHTML = `<p class="text-xs text-rose-400 text-center py-3">${escapeHTML(err.message || '궁합 분석에 실패했습니다.')}</p>`;
            }
        }

