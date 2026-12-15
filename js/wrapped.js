/**
 * ============================================================================
 * [js/wrapped.js] 공통 30초 크로스페이드 BGM 엔진 & Spotify 랩드(Wrapped) 엔진
 * - RecapBGMEngine:
 *   · Apple Music / iTunes 30초 미리듣기 검색 + 캐시 + 다음 2장 프리로딩
 *   · 듀얼 <audio> 0.4초 크로스페이드 전환 + 29초 부드러운 루프 + 폴백 재생
 *   · 상단 플레이어 알약 배지(#story-bgm-pill) 및 이퀄라이저 실시간 동기화
 * - WrappedEngine:
 *   · 1주(~1분) · 1달(~2분) · 분기(~3분) · 반기(~5분) · 1년(~6분) 5단계 분량 확장
 *   · 다크 네온 오로라 배경(5종 테마), 첫 곡 공개, 단계별 멘트 카운트업
 *   · 최애곡 카운트다운 줌인 + TOP 20 월별/주별 추이 바텀시트
 *   · 앨범 스와이프 덱, 홀로그램 팩 개봉 & 3D 플립 아티스트 카드
 *   · 월별/주차별 대표곡 타임머신 (자동 순회 + 직접 탭 즉시 전환)
 *   · 랩드 전용 다크 네온 포스터 PNG 내보내기 (900x1600)
 * ============================================================================
 */

/* ============================================================================
 * 1. 공통 애플뮤직 30초 크로스페이드 BGM 엔진 (YouTube 리캡 & Spotify 랩드 공용)
 * ============================================================================ */
const RecapBGMEngine = (() => {
    const inflight = new Map();
    const preloadedAudio = new Map();
    let activeSlot = 0; // 0 -> #story-bgm-audio, 1 -> #story-bgm-audio-b
    let currentUrl = '';
    let currentChapterKey = '';
    let currentTrackLabel = '';
    let reqSeq = 0;
    let fadeRaf = null;
    let loopBound = false;
    const TARGET_VOL = 0.48;

    function getAudioPair() {
        const a0 = document.getElementById('story-bgm-audio');
        const a1 = document.getElementById('story-bgm-audio-b');
        return [a0, a1].filter(Boolean);
    }

    function getActiveAudio() {
        const pair = getAudioPair();
        if (pair.length === 0) return null;
        return pair[activeSlot % pair.length];
    }

    function getInactiveAudio() {
        const pair = getAudioPair();
        if (pair.length < 2) return pair[0] || null;
        return pair[(activeSlot + 1) % 2];
    }

    function makeKey(artist, track) {
        return `${String(artist || '').toLowerCase().trim()}|||${String(track || '').toLowerCase().trim()}`;
    }

    function bindSmoothLoopOnce() {
        if (loopBound) return;
        loopBound = true;
        getAudioPair().forEach(el => {
            el.loop = false;
            el.addEventListener('timeupdate', () => {
                if (!el.duration || el.paused) return;
                const remain = el.duration - el.currentTime;
                if (remain <= 0.7 && remain > 0) {
                    el.volume = Math.max(0.02, TARGET_VOL * (remain / 0.7));
                }
            });
            el.addEventListener('ended', () => {
                const modal = document.getElementById('recap-story-modal');
                if (!modal || modal.classList.contains('hidden')) return;
                if (typeof recapArchiveState !== 'undefined' && recapArchiveState.bgmMuted) return;
                if (el !== getActiveAudio()) return;
                el.currentTime = 0;
                el.volume = 0.05;
                el.play().then(() => fadeAudioTo(el, TARGET_VOL, 380)).catch(() => {});
            });
        });
    }

    function fadeAudioTo(audioEl, targetVol, durationMs = 400, onDone = null) {
        if (!audioEl) {
            if (onDone) onDone();
            return;
        }
        const startVol = Number.isFinite(audioEl.volume) ? audioEl.volume : 0;
        const startTime = performance.now();
        const step = (now) => {
            const p = Math.min(1, (now - startTime) / Math.max(40, durationMs));
            audioEl.volume = Math.max(0, Math.min(1, startVol + (targetVol - startVol) * p));
            if (p < 1) {
                requestAnimationFrame(step);
            } else if (onDone) {
                onDone();
            }
        };
        requestAnimationFrame(step);
    }

    function updatePillUI(labelText, isPlaying) {
        const pill = document.getElementById('story-bgm-pill');
        const lbl = document.getElementById('story-bgm-label');
        const eq = document.getElementById('story-bgm-eq');
        const btn = document.getElementById('btn-story-bgm');
        const muted = typeof recapArchiveState !== 'undefined' ? Boolean(recapArchiveState.bgmMuted) : false;

        if (btn) btn.textContent = muted ? '🔇' : '🔊';
        if (lbl && labelText) lbl.textContent = labelText;
        if (pill) {
            if (labelText) pill.classList.remove('hidden');
            else pill.classList.add('hidden');
        }
        if (eq) {
            eq.style.opacity = (!muted && isPlaying) ? '1' : '0.28';
            eq.querySelectorAll('span').forEach(sp => {
                sp.style.animationPlayState = (!muted && isPlaying) ? 'running' : 'paused';
            });
        }
    }

    async function resolvePreviewUrl(artist, track, hintUrl = '') {
        if (hintUrl && /^https?:\/\//i.test(hintUrl)) {
            const k = makeKey(artist, track);
            if (typeof storyPreviewCache !== 'undefined') storyPreviewCache[k] = hintUrl;
            return hintUrl;
        }
        if (!artist && !track) return '';
        const k = makeKey(artist, track);
        if (typeof storyPreviewCache !== 'undefined' && storyPreviewCache[k] !== undefined) {
            return storyPreviewCache[k];
        }
        if (inflight.has(k)) return inflight.get(k);

        const promise = (async () => {
            let previewUrl = '';
            try {
                const cleanA = String(artist || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                const cleanT = String(track || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                const q = `${cleanA} ${cleanT}`.trim();
                if (q) {
                    for (const country of ['&country=KR', '&country=US']) {
                        const res = await fetch(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&media=music&entity=song&limit=3${country}`);
                        if (res.ok) {
                            const json = await res.json();
                            const hit = (json.results || []).find(r => r.previewUrl);
                            if (hit) {
                                previewUrl = hit.previewUrl;
                                break;
                            }
                        }
                    }
                }
            } catch {
                previewUrl = '';
            }
            if (typeof storyPreviewCache !== 'undefined') storyPreviewCache[k] = previewUrl;
            inflight.delete(k);
            return previewUrl;
        })();

        inflight.set(k, promise);
        return promise;
    }

    function preloadTracks(trackList) {
        if (!Array.isArray(trackList) || trackList.length === 0) return;
        const seen = new Set();
        trackList.forEach(item => {
            if (!item || (!item.track && !item.artist)) return;
            const k = makeKey(item.artist, item.track);
            if (seen.has(k)) return;
            seen.add(k);
            resolvePreviewUrl(item.artist, item.track, item.previewUrl || '').then(url => {
                if (!url || preloadedAudio.has(url)) return;
                if (preloadedAudio.size > 16) {
                    const firstKey = preloadedAudio.keys().next().value;
                    preloadedAudio.delete(firstKey);
                }
                try {
                    const a = new Audio();
                    a.preload = 'auto';
                    a.src = url;
                    preloadedAudio.set(url, a);
                } catch {}
            });
        });
    }

    async function playForTrack(trackObj, fallbackList = [], options = {}) {
        bindSmoothLoopOnce();
        const modal = document.getElementById('recap-story-modal');
        if (!modal || modal.classList.contains('hidden')) return;

        const chapterKey = options.chapterKey || '';
        const forceRestart = Boolean(options.forceRestart);

        // 같은 챕터이고 이미 재생 중인 URL이 있다면 끊지 않고 유지
        if (!forceRestart && chapterKey && chapterKey === currentChapterKey && currentUrl) {
            const active = getActiveAudio();
            if (active && !active.paused) {
                updatePillUI(currentTrackLabel, true);
                return;
            }
        }

        const mySeq = ++reqSeq;
        const candidates = [];
        if (trackObj && (trackObj.track || trackObj.artist)) candidates.push(trackObj);
        (fallbackList || []).forEach(fb => {
            if (fb && (fb.track || fb.artist)) candidates.push(fb);
        });

        let chosenUrl = '';
        let chosenItem = null;
        for (const cand of candidates) {
            const url = await resolvePreviewUrl(cand.artist, cand.track, cand.previewUrl || '');
            if (mySeq !== reqSeq) return; // 더 최신 요청이 들어옴
            if (url) {
                chosenUrl = url;
                chosenItem = cand;
                break;
            }
        }

        if (mySeq !== reqSeq) return;
        if (!modal || modal.classList.contains('hidden')) return;

        if (!chosenUrl || !chosenItem) {
            updatePillUI(trackObj && trackObj.track ? `${trackObj.track} (미리듣기 없음)` : '', false);
            return;
        }

        const labelText = `${chosenItem.track || ''}${chosenItem.artist ? ' — ' + chosenItem.artist : ''}`.trim();

        // 이미 같은 URL이 재생 중이라면 재시작하지 않고 챕터/라벨만 동기화
        if (!forceRestart && chosenUrl === currentUrl) {
            const curA = getActiveAudio();
            currentChapterKey = chapterKey;
            currentTrackLabel = labelText;
            if (curA && !curA.paused) {
                updatePillUI(labelText, true);
                return;
            }
        }

        currentChapterKey = chapterKey;
        currentTrackLabel = labelText;

        const muted = typeof recapArchiveState !== 'undefined' ? Boolean(recapArchiveState.bgmMuted) : false;
        const oldAudio = getActiveAudio();
        const nextAudio = getInactiveAudio();

        if (!nextAudio) return;

        if (muted) {
            if (oldAudio) oldAudio.pause();
            nextAudio.src = chosenUrl;
            nextAudio.currentTime = 0;
            currentUrl = chosenUrl;
            updatePillUI(labelText, false);
            return;
        }

        // 듀얼 오디오 0.4초 크로스페이드
        const sameElement = (oldAudio === nextAudio);
        if (!sameElement && oldAudio && !oldAudio.paused) {
            fadeAudioTo(oldAudio, 0, 400, () => {
                oldAudio.pause();
                oldAudio.currentTime = 0;
            });
            activeSlot = (activeSlot + 1) % 2;
        } else if (oldAudio) {
            oldAudio.pause();
        }

        const targetEl = getActiveAudio() || nextAudio;
        targetEl.src = chosenUrl;
        targetEl.currentTime = 0;
        targetEl.volume = 0.04;
        currentUrl = chosenUrl;

        targetEl.play().then(() => {
            if (mySeq !== reqSeq) {
                targetEl.pause();
                return;
            }
            fadeAudioTo(targetEl, TARGET_VOL, 420);
            updatePillUI(labelText, true);
        }).catch(() => {
            // 모바일/브라우저 자동재생 정책 차단 시 첫 터치로 언락
            if (typeof recapArchiveState !== 'undefined') recapArchiveState.bgmMuted = true;
            updatePillUI(labelText, false);
            const stage = document.getElementById('story-stage');
            if (stage) {
                const unlock = () => {
                    const m = document.getElementById('recap-story-modal');
                    if (!m || m.classList.contains('hidden')) return;
                    if (typeof recapArchiveState !== 'undefined' && recapArchiveState.bgmMuted && targetEl.src) {
                        targetEl.volume = 0.05;
                        targetEl.play().then(() => {
                            recapArchiveState.bgmMuted = false;
                            fadeAudioTo(targetEl, TARGET_VOL, 350);
                            updatePillUI(currentTrackLabel, true);
                        }).catch(() => {});
                    }
                };
                stage.addEventListener('click', unlock, { once: true });
            }
        });
    }

    function stopAll() {
        reqSeq++;
        if (fadeRaf) { cancelAnimationFrame(fadeRaf); fadeRaf = null; }
        getAudioPair().forEach(a => {
            try {
                a.pause();
                a.currentTime = 0;
            } catch {}
        });
        currentUrl = '';
        currentChapterKey = '';
        currentTrackLabel = '';
        updatePillUI('', false);
    }

    function toggleMute() {
        if (typeof recapArchiveState === 'undefined') return;
        recapArchiveState.bgmMuted = !recapArchiveState.bgmMuted;
        const active = getActiveAudio();
        if (recapArchiveState.bgmMuted) {
            getAudioPair().forEach(a => { try { a.pause(); } catch {} });
            updatePillUI(currentTrackLabel, false);
        } else {
            if (active && active.src) {
                active.volume = 0.05;
                active.play().then(() => {
                    fadeAudioTo(active, TARGET_VOL, 320);
                    updatePillUI(currentTrackLabel, true);
                }).catch(() => {});
            } else if (recapArchiveState.activeStory) {
                const slide = recapArchiveState.slides[recapArchiveState.slideIndex];
                if (slide && slide.bgmTrack) {
                    playForTrack(slide.bgmTrack, recapArchiveState.activeStory.topTracks || [], { chapterKey: slide.chapterKey || '', forceRestart: true });
                }
            }
        }
    }

    return {
        resolvePreviewUrl,
        preloadTracks,
        playForTrack,
        stopAll,
        toggleMute,
        updatePillUI,
    };
})();


/* ============================================================================
 * 2. Spotify 랩드(Wrapped) 스타일 전용 엔진
 * ============================================================================ */
const WrappedEngine = (() => {
    const PALETTES = [
        {
            name: '열화상 네온',
            accent: '#1ed760',
            accent2: '#f43f5e',
            accent3: '#38bdf8',
            auroras: [
                'radial-gradient(circle at 20% 25%, #1db954 0%, transparent 48%), radial-gradient(circle at 82% 20%, #f43f5e 0%, transparent 46%), radial-gradient(circle at 50% 85%, #6366f1 0%, transparent 52%)',
                'radial-gradient(circle at 78% 30%, #f97316 0%, transparent 48%), radial-gradient(circle at 22% 72%, #ec4899 0%, transparent 48%), radial-gradient(circle at 55% 15%, #14b8a6 0%, transparent 45%)',
                'radial-gradient(circle at 30% 20%, #38bdf8 0%, transparent 48%), radial-gradient(circle at 80% 75%, #a855f7 0%, transparent 50%), radial-gradient(circle at 18% 82%, #1db954 0%, transparent 44%)',
                'radial-gradient(circle at 65% 22%, #eab308 0%, transparent 45%), radial-gradient(circle at 20% 55%, #ef4444 0%, transparent 48%), radial-gradient(circle at 75% 85%, #3b82f6 0%, transparent 50%)',
            ],
        },
        {
            name: '사이버 펄스',
            accent: '#22d3ee',
            accent2: '#e879f9',
            accent3: '#4ade80',
            auroras: [
                'radial-gradient(circle at 25% 20%, #06b6d4 0%, transparent 50%), radial-gradient(circle at 78% 72%, #d946ef 0%, transparent 50%), radial-gradient(circle at 45% 90%, #4f46e5 0%, transparent 48%)',
                'radial-gradient(circle at 70% 25%, #ec4899 0%, transparent 48%), radial-gradient(circle at 20% 65%, #3b82f6 0%, transparent 50%), radial-gradient(circle at 80% 88%, #10b981 0%, transparent 44%)',
            ],
        },
        {
            name: '스포트라이트 골드',
            accent: '#facc15',
            accent2: '#fb7185',
            accent3: '#34d399',
            auroras: [
                'radial-gradient(circle at 50% 18%, #f59e0b 0%, transparent 50%), radial-gradient(circle at 18% 78%, #e11d48 0%, transparent 48%), radial-gradient(circle at 82% 72%, #7c3aed 0%, transparent 48%)',
                'radial-gradient(circle at 22% 28%, #fb923c 0%, transparent 48%), radial-gradient(circle at 78% 35%, #f43f5e 0%, transparent 46%), radial-gradient(circle at 50% 85%, #10b981 0%, transparent 50%)',
            ],
        },
        {
            name: '미드나잇 에메랄드',
            accent: '#1DB954',
            accent2: '#34d399',
            accent3: '#60a5fa',
            auroras: [
                'radial-gradient(circle at 25% 25%, #1DB954 0%, transparent 52%), radial-gradient(circle at 80% 75%, #0ea5e9 0%, transparent 50%), radial-gradient(circle at 50% 50%, #064e3b 0%, transparent 58%)',
                'radial-gradient(circle at 75% 22%, #10b981 0%, transparent 50%), radial-gradient(circle at 25% 78%, #6366f1 0%, transparent 50%), radial-gradient(circle at 60% 60%, #14b8a6 0%, transparent 45%)',
            ],
        },
        {
            name: '크림슨 웨이브',
            accent: '#fb7185',
            accent2: '#c084fc',
            accent3: '#fbbf24',
            auroras: [
                'radial-gradient(circle at 30% 25%, #f43f5e 0%, transparent 50%), radial-gradient(circle at 75% 70%, #9333ea 0%, transparent 50%), radial-gradient(circle at 20% 85%, #f97316 0%, transparent 46%)',
                'radial-gradient(circle at 72% 22%, #ec4899 0%, transparent 48%), radial-gradient(circle at 26% 72%, #8b5cf6 0%, transparent 50%), radial-gradient(circle at 60% 88%, #eab308 0%, transparent 44%)',
            ],
        },
    ];

    const localState = {
        paletteIndex: 0,
        albumDeckIndex: 0,
        packOpened: false,
        flippedCards: new Set(),
        tmIndex: 0,
        tmTimer: null,
        tmAutoPaused: false,
        sheetOpen: false,
        sheetExpandedIdx: -1,
    };

    const WEEKDAY_NAMES = ['월', '화', '수', '목', '금', '토', '일'];

    function clearTimers() {
        if (localState.tmTimer) {
            clearInterval(localState.tmTimer);
            localState.tmTimer = null;
        }
    }

    function closeBottomSheet(resumeAuto = true) {
        localState.sheetOpen = false;
        localState.sheetExpandedIdx = -1;
        const layer = document.getElementById('story-overlay-layer');
        if (layer) {
            layer.innerHTML = '';
            layer.classList.add('pointer-events-none');
        }
        if (resumeAuto && typeof recapArchiveState !== 'undefined' && !recapArchiveState.paused) {
            if (typeof restartStoryAutoTimer === 'function') restartStoryAutoTimer();
            const bar = document.querySelector('#story-progress-bars .story-bar-active');
            if (bar) bar.classList.remove('story-bar-paused');
        }
    }

    function resetSession(recap) {
        clearTimers();
        closeBottomSheet(false);
        const key = String((recap && recap.key) || 'wrapped');
        let h = 0;
        for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
        localState.paletteIndex = Math.abs(h) % PALETTES.length;
        localState.albumDeckIndex = 0;
        localState.packOpened = false;
        localState.flippedCards = new Set();
        localState.tmIndex = 0;
        localState.tmAutoPaused = false;
    }

    function cyclePalette() {
        localState.paletteIndex = (localState.paletteIndex + 1) % PALETTES.length;
        return PALETTES[localState.paletteIndex];
    }

    function getPalette() {
        return PALETTES[localState.paletteIndex % PALETTES.length] || PALETTES[0];
    }

    function detectPeriodType(recap) {
        if (recap && recap.periodType) return recap.periodType;
        const k = String((recap && recap.key) || '');
        if (/^\d{4}-W\d{2}$/.test(k)) return 'weekly';
        if (/^\d{4}-\d{2}$/.test(k)) return 'monthly';
        if (/^\d{4}-Q\d$/.test(k)) return 'quarterly';
        if (/^\d{4}-H\d$/.test(k)) return 'halfyearly';
        if (/^\d{4}$/.test(k)) return 'yearly';
        if (typeof recapArchiveState !== 'undefined' && recapArchiveState.type) return recapArchiveState.type;
        return 'yearly';
    }

    function getLoveType(repeatPct) {
        const r = Number(repeatPct) || 0;
        if (r >= 68) {
            return {
                badge: '지독한 순애보',
                title: '한 곡에 올인하는 찐사랑형',
                desc: `전체 재생의 ${r}%가 반복 감상! 꽂힌 명곡은 끝까지 함께하는 일편단심 리스너예요.`,
                emoji: '💘',
            };
        }
        if (r >= 45) {
            return {
                badge: '개방적인 연애',
                title: '최애와 신곡을 오가는 밀당형',
                desc: `반복 감상 비율 ${r}%! 익숙한 최애곡을 아끼면서도 새로운 설렘을 놓치지 않아요.`,
                emoji: '💞',
            };
        }
        if (r >= 25) {
            return {
                badge: '자유로운 썸',
                title: '매일 새로운 사운드를 찾는 탐험형',
                desc: `반복 감상 비율 ${r}%! 다양한 곡을 폭넓게 즐기는 열린 귀의 소유자예요.`,
                emoji: '🦋',
            };
        }
        return {
            badge: '무한한 항해자',
            title: '한 번도 같은 바다에 머물지 않는 타입',
            desc: `반복 감상 비율 ${r}%! 신곡과 새로운 아티스트를 누구보다 빠르게 발견해요.`,
            emoji: '🧭',
        };
    }

    function getArtistTrackFallback(artistObj, topTracks) {
        if (!artistObj) return (topTracks || [])[0] || null;
        if (artistObj.topTrack) {
            return { artist: artistObj.artist, track: artistObj.topTrack, previewUrl: artistObj.previewUrl || '' };
        }
        const matched = (topTracks || []).find(t => (t.artist || '').toLowerCase() === (artistObj.artist || '').toLowerCase());
        if (matched) return matched;
        return { artist: artistObj.artist, track: artistObj.artist, previewUrl: artistObj.previewUrl || '' };
    }

    function buildSlides(recap) {
        const ptype = detectPeriodType(recap);
        const tracks = (recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || []);
        const artists = recap.topArtists || [];
        const albums = recap.topAlbums || [];
        const tmItems = recap.monthlyTopTracks || [];
        const t1 = tracks[0] || null;
        const t2 = tracks[1] || t1;

        const slides = [];
        const push = (kind, durMs, bgmTrack, chapterKey, extra = {}) => {
            slides.push({ kind, durMs, bgmTrack: bgmTrack || t1, chapterKey: chapterKey || kind, ...extra });
        };

        // 1주 (~1분, 8장)
        if (ptype === 'weekly') {
            push('w_intro', 6500, t1, 'ch_open');
            if (recap.firstTrack) push('w_first_track', 8000, recap.firstTrack, 'ch_first');
            push('w_time_countup', 8000, t1, 'ch_stats');
            push('w_rhythm', 7500, t1, 'ch_stats');
            if (tracks.length > 0) push('w_track_reveal_1', 9500, tracks[0], 'ch_t1', { topLimit: Math.min(10, tracks.length) });
            if (artists.length > 0) push('w_artist_card', 9500, getArtistTrackFallback(artists[0], tracks), 'ch_a1', { artistIdx: 0 });
            push('w_love_type', 7500, t2, 'ch_love');
            push('w_summary', 10000, t1, 'ch_end');
            return slides;
        }

        // 1달 (~2분, 13장)
        if (ptype === 'monthly') {
            push('w_intro', 7000, t1, 'ch_open');
            if (recap.firstTrack) push('w_first_track', 9000, recap.firstTrack, 'ch_first');
            push('w_time_countup', 9500, t1, 'ch_stats');
            push('w_streak_peak', 8500, t1, 'ch_stats');
            push('w_rhythm', 8500, t1, 'ch_stats');
            push('w_love_type', 8500, t2, 'ch_love');
            if (tracks[2]) push('w_track_rank', 9500, tracks[2], 'ch_t3', { rankIdx: 2 });
            if (tracks[1]) push('w_track_rank', 9500, tracks[1], 'ch_t2', { rankIdx: 1 });
            if (tracks[0]) push('w_track_reveal_1', 11000, tracks[0], 'ch_t1', { topLimit: Math.min(15, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 10500, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb', { albumLimit: Math.min(3, albums.length) });
            if (artists.length > 0) push('w_artist_card', 10500, getArtistTrackFallback(artists[0], tracks), 'ch_a1', { artistIdx: 0 });
            if (tmItems.length >= 2) push('w_timemachine', Math.max(11000, tmItems.length * 2800), tmItems[0], 'ch_tm');
            push('w_summary', 10500, t1, 'ch_end');
            return slides;
        }

        // 분기 (~3분, 16장)
        if (ptype === 'quarterly') {
            push('w_intro', 8000, t1, 'ch_open');
            if (recap.firstTrack) push('w_first_track', 10000, recap.firstTrack, 'ch_first');
            push('w_time_countup', 11000, t1, 'ch_stats');
            push('w_plays_days', 10000, t1, 'ch_stats');
            push('w_streak_peak', 10500, t1, 'ch_stats');
            push('w_rhythm', 10000, t1, 'ch_stats');
            push('w_love_type', 10500, t2, 'ch_love');
            if (tracks[2]) push('w_track_rank', 11000, tracks[2], 'ch_t3', { rankIdx: 2 });
            if (tracks[1]) push('w_track_rank', 11000, tracks[1], 'ch_t2', { rankIdx: 1 });
            if (tracks[0]) push('w_track_reveal_1', 13000, tracks[0], 'ch_t1', { topLimit: Math.min(20, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 12000, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb', { albumLimit: Math.min(3, albums.length) });
            if (artists.length > 0) push('w_artist_top5', 10500, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
            if (artists.length > 0) push('w_artist_pack', 10000, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
            if (artists.length > 0) push('w_artist_card', 13000, getArtistTrackFallback(artists[0], tracks), 'ch_a1', { artistIdx: 0 });
            if (tmItems.length >= 2) push('w_timemachine', Math.max(14000, tmItems.length * 3600), tmItems[0], 'ch_tm');
            push('w_summary', 12000, t1, 'ch_end');
            return slides;
        }

        // 반기 (~5분, 22장)
        if (ptype === 'halfyearly') {
            push('w_intro', 9000, t1, 'ch_open');
            if (recap.firstTrack) push('w_first_track', 12000, recap.firstTrack, 'ch_first');
            push('w_time_countup', 12500, t1, 'ch_stats');
            push('w_plays_days', 11500, t1, 'ch_stats');
            push('w_streak_peak', 12000, t1, 'ch_stats');
            push('w_rhythm', 12000, t1, 'ch_stats');
            push('w_love_type', 12000, t2, 'ch_love');
            if (recap.milestones && recap.milestones.length > 0) push('w_milestones', 13000, t2, 'ch_love');
            for (const ri of [4, 3, 2, 1]) {
                if (tracks[ri]) push('w_track_rank', 13000, tracks[ri], `ch_t${ri + 1}`, { rankIdx: ri });
            }
            if (tracks[0]) push('w_track_reveal_1', 15000, tracks[0], 'ch_t1', { topLimit: Math.min(20, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 14000, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb', { albumLimit: Math.min(5, albums.length) });
            if (albums.length > 0) push('w_album_spotlight', 12000, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb');
            if (artists.length > 0) push('w_artist_top5', 12000, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
            if (artists.length > 0) push('w_artist_pack', 11000, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
            if (artists[1]) push('w_artist_card', 13000, getArtistTrackFallback(artists[1], tracks), 'ch_a2', { artistIdx: 1 });
            if (artists[0]) push('w_artist_card', 14000, getArtistTrackFallback(artists[0], tracks), 'ch_a1', { artistIdx: 0 });
            if (recap.busiestWeek) push('w_busiest_week', 12500, { artist: recap.busiestWeek.topArtist, track: recap.busiestWeek.topTrack, previewUrl: recap.busiestWeek.previewUrl }, 'ch_bw');
            if (tmItems.length >= 2) push('w_timemachine', Math.max(20000, tmItems.length * 3200), tmItems[0], 'ch_tm');
            push('w_summary', 14000, t1, 'ch_end');
            return slides;
        }

        // 1년 (~6분, 25장)
        push('w_intro', 10000, t1, 'ch_open');
        if (recap.firstTrack) push('w_first_track', 13000, recap.firstTrack, 'ch_first');
        push('w_time_countup', 14000, t1, 'ch_stats');
        push('w_plays_days', 12500, t1, 'ch_stats');
        push('w_streak_peak', 13000, t1, 'ch_stats');
        push('w_rhythm', 13000, t1, 'ch_stats');
        push('w_love_type', 13000, t2, 'ch_love');
        if (recap.milestones && recap.milestones.length > 0) push('w_milestones', 14000, t2, 'ch_love');
        for (const ri of [4, 3, 2, 1]) {
            if (tracks[ri]) push('w_track_rank', 14000, tracks[ri], `ch_t${ri + 1}`, { rankIdx: ri });
        }
        if (tracks[0]) push('w_track_reveal_1', 16000, tracks[0], 'ch_t1', { topLimit: Math.min(20, tracks.length) });
        if (albums.length > 0) push('w_album_deck', 15000, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb', { albumLimit: Math.min(5, albums.length) });
        if (albums.length > 0) push('w_album_spotlight', 13000, { artist: albums[0].artist, track: albums[0].topTrack, previewUrl: albums[0].previewUrl }, 'ch_alb');
        if (recap.topGenres && recap.topGenres.length > 0) push('w_genres_wave', 12500, t2, 'ch_gen');
        if (artists.length > 0) push('w_artist_top5', 13000, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
        if (artists.length > 0) push('w_artist_pack', 12000, getArtistTrackFallback(artists[0], tracks), 'ch_atop');
        for (const ai of [2, 1, 0]) {
            if (artists[ai]) push('w_artist_card', ai === 0 ? 15000 : 13000, getArtistTrackFallback(artists[ai], tracks), `ch_a${ai + 1}`, { artistIdx: ai });
        }
        if (recap.busiestWeek) push('w_busiest_week', 13000, { artist: recap.busiestWeek.topArtist, track: recap.busiestWeek.topTrack, previewUrl: recap.busiestWeek.previewUrl }, 'ch_bw');
        if (recap.prev && recap.prev.topArtists && recap.prev.topArtists.length > 0) {
            push('w_prev_compare', 13000, t1, 'ch_prev');
        }
        if (tmItems.length >= 2) push('w_timemachine', Math.max(32000, tmItems.length * 2900), tmItems[0], 'ch_tm');
        push('w_summary', 15000, t1, 'ch_end');
        return slides;
    }

    function artThumb(url, label, cls = 'w-14 h-14 rounded-xl') {
        const [c1, c2] = getGradientBySeed(label || 'wrapped');
        const ch = escapeHTML((label || '♪').charAt(0).toUpperCase());
        if (url) {
            return `<img src="${escapeHTML(url)}" alt="" class="${cls} object-cover border border-white/15 shrink-0" onerror="this.style.display='none'">`;
        }
        return `<div class="${cls} flex items-center justify-center font-black text-white text-base shrink-0 border border-white/15" style="background:linear-gradient(135deg,${c1},${c2})">${ch}</div>`;
    }

    function openTop20Sheet(recap, limit = 20) {
        const tracks = ((recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || [])).slice(0, limit);
        if (tracks.length === 0) return;

        localState.sheetOpen = true;
        if (typeof clearStoryAutoTimer === 'function') clearStoryAutoTimer();
        const bar = document.querySelector('#story-progress-bars .story-bar-active');
        if (bar) bar.classList.add('story-bar-paused');

        const layer = document.getElementById('story-overlay-layer');
        if (!layer) return;
        layer.classList.remove('pointer-events-none');

        const renderSheetBody = () => {
            layer.innerHTML = `
                <div class="w-full h-full bg-black/75 backdrop-blur-md flex flex-col justify-end" data-story-interactive="true" id="wrapped-sheet-backdrop">
                    <div class="wrapped-bottom-sheet bg-[#11131a] border-t border-white/15 rounded-t-[28px] max-h-[82%] flex flex-col overflow-hidden shadow-2xl" data-story-interactive="true">
                        <div class="px-5 pt-3.5 pb-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                            <div>
                                <p class="text-[10px] font-black tracking-widest text-emerald-400 uppercase">TOP ${tracks.length} TRACKS</p>
                                <h4 class="text-base font-black text-white">${escapeHTML(recap.label)} 최애곡 차트 &amp; 추이</h4>
                            </div>
                            <button type="button" id="btn-close-wrapped-sheet" data-story-interactive="true"
                                class="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-black flex items-center justify-center">✕</button>
                        </div>
                        <p class="px-5 py-2 text-[11px] text-slate-400 border-b border-white/5 shrink-0">곡을 탭하면 재생 추이 그래프가 펼쳐지고 30초 미리듣기가 재생됩니다</p>
                        <div class="flex-1 overflow-y-auto divide-y divide-white/5 px-3 py-1">
                            ${tracks.map((t, idx) => {
                                const isExp = localState.sheetExpandedIdx === idx;
                                const buckets = t.buckets || [];
                                const maxB = Math.max(1, ...buckets.map(b => b.plays || 0));
                                return `
                                    <div class="py-2.5 px-2">
                                        <button type="button" data-sheet-idx="${idx}" data-story-interactive="true"
                                            class="wrapped-sheet-row w-full flex items-center gap-3 text-left rounded-xl p-1.5 hover:bg-white/5 transition">
                                            <span class="w-6 text-center text-xs font-black ${idx < 3 ? 'text-emerald-400' : 'text-slate-400'}">${idx + 1}</span>
                                            ${artThumb(t.artwork, t.track, 'w-11 h-11 rounded-lg')}
                                            <div class="min-w-0 flex-1">
                                                <p class="text-xs font-extrabold text-white truncate">${escapeHTML(t.track)}</p>
                                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(t.artist)}</p>
                                            </div>
                                            <div class="text-right shrink-0">
                                                <p class="text-xs font-black text-emerald-300">${t.plays}회</p>
                                                <p class="text-[10px] text-slate-500">${t.minutes}분</p>
                                            </div>
                                        </button>
                                        ${isExp ? `
                                            <div class="mt-2 ml-9 mr-1 p-3 rounded-2xl bg-black/50 border border-white/10 space-y-2.5">
                                                <div class="flex items-center justify-between text-[10px] text-slate-300 font-bold">
                                                    <span>${t.maxDayPlays ? `🔥 하루 최다 ${t.maxDayPlays}회 (${t.maxDayDate || ''})` : `총 ${t.plays}회 재생`}</span>
                                                    <span>${t.longestStreakDays >= 2 ? `연속 ${t.longestStreakDays}일` : `${t.minutes}분`}</span>
                                                </div>
                                                ${buckets.length > 0 ? `
                                                    <div class="flex items-end gap-1 h-16 pt-2">
                                                        ${buckets.map(b => {
                                                            const hPct = Math.max(8, Math.round(((b.plays || 0) / maxB) * 100));
                                                            return `
                                                                <div class="flex-1 flex flex-col items-center justify-end gap-1 h-full">
                                                                    <div class="w-full rounded-t-md ${b.plays > 0 ? 'bg-gradient-to-t from-emerald-500 to-cyan-400' : 'bg-white/10'}" style="height:${b.plays > 0 ? hPct : 6}%"></div>
                                                                    <span class="text-[9px] text-slate-400 font-bold">${escapeHTML(b.label)}</span>
                                                                </div>
                                                            `;
                                                        }).join('')}
                                                    </div>
                                                ` : `<p class="text-[10px] text-slate-500">아카이브 갱신 후 추이 그래프가 표시됩니다.</p>`}
                                            </div>
                                        ` : ''}
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                </div>
            `;

            const closeBtn = document.getElementById('btn-close-wrapped-sheet');
            if (closeBtn) closeBtn.addEventListener('click', (e) => { e.stopPropagation(); closeBottomSheet(true); });
            const backdrop = document.getElementById('wrapped-sheet-backdrop');
            if (backdrop) {
                backdrop.addEventListener('click', (e) => {
                    if (e.target.id === 'wrapped-sheet-backdrop') closeBottomSheet(true);
                });
            }
            layer.querySelectorAll('.wrapped-sheet-row').forEach(rowBtn => {
                rowBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const idx = Number(rowBtn.dataset.sheetIdx);
                    localState.sheetExpandedIdx = (localState.sheetExpandedIdx === idx) ? -1 : idx;
                    const chosen = tracks[idx];
                    if (chosen) {
                        RecapBGMEngine.playForTrack(chosen, tracks, { chapterKey: `sheet_${idx}`, forceRestart: true });
                    }
                    renderSheetBody();
                });
            });
        };

        renderSheetBody();
    }

    function animateWrappedCountUp(rootEl, totalMins) {
        const numEl = rootEl.querySelector('#wrapped-min-count');
        const msgEl = rootEl.querySelector('#wrapped-min-stage');
        if (!numEl) return;
        const stages = [
            { p: 0.0, text: '좋아요 👍' },
            { p: 0.35, text: '대단해요 🔥' },
            { p: 0.68, text: '최고예요 ⚡' },
            { p: 0.92, text: '굉장하네요! 👑' },
        ];
        const duration = 1850;
        const start = performance.now();
        const step = (now) => {
            const p = Math.min(1, (now - start) / duration);
            const eased = 1 - Math.pow(1 - p, 3);
            numEl.textContent = Math.round(totalMins * eased).toLocaleString();
            if (msgEl) {
                let curText = stages[0].text;
                for (const st of stages) {
                    if (p >= st.p) curText = st.text;
                }
                msgEl.textContent = curText;
            }
            if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    }

    function renderSlide(recap, slide, slideIdx, totalSlides) {
        clearTimers();
        closeBottomSheet(false);

        const pal = getPalette();
        const auroraBg = pal.auroras[slideIdx % pal.auroras.length];
        const stage = document.getElementById('story-stage');
        if (!stage) return;

        stage.className = 'relative flex-1 w-full overflow-hidden select-none cursor-pointer bg-[#05060a]';
        stage.style.background = '#05060a';

        const tracks = (recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || []);
        const artists = recap.topArtists || [];
        const albums = recap.topAlbums || [];
        const tmItems = recap.monthlyTopTracks || [];
        const hourly = recap.hourly || Array(24).fill(0);
        const weekday = recap.weekday || Array(7).fill(0);

        let bodyHTML = '';

        if (slide.kind === 'w_intro') {
            const ptype = detectPeriodType(recap);
            const tagMap = { weekly: 'WEEKLY WRAPPED', monthly: 'MONTHLY WRAPPED', quarterly: 'QUARTERLY WRAPPED', halfyearly: 'HALF-YEAR WRAPPED', yearly: 'YEARLY WRAPPED' };
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-7 text-center gap-6 wrapped-zoom-in">
                    <span class="wrapped-neon-badge px-4 py-1 rounded-full text-[11px] font-black tracking-[0.2em]">${tagMap[ptype] || 'MUSIC WRAPPED'}</span>
                    <div class="space-y-2">
                        <h2 class="text-5xl font-black text-white tracking-tight leading-none">${escapeHTML(recap.label)}</h2>
                        <p class="text-xs font-bold text-slate-300">${escapeHTML(recap.subLabel || '')}</p>
                    </div>
                    <div class="flex items-center justify-center -space-x-3 pt-2">
                        ${tracks.slice(0, 4).map((t, i) => `
                            <div class="rounded-2xl overflow-hidden shadow-2xl ring-2 ring-black" style="transform: rotate(${(i - 1.5) * 6}deg)">
                                ${artThumb(t.artwork, t.track, 'w-16 h-16 rounded-2xl')}
                            </div>
                        `).join('')}
                    </div>
                    <div class="wrapped-glass rounded-2xl px-5 py-3.5 max-w-xs w-full space-y-1">
                        <p class="text-sm font-black text-white">당신의 사운드트랙이 준비됐어요</p>
                        <p class="text-[11px] text-slate-300">총 ${totalSlides}장의 카드로 돌아보는 음악 여정</p>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_first_track') {
            const ft = recap.firstTrack || tracks[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-emerald-400">THE VERY FIRST PLAY</p>
                        <h3 class="text-2xl font-black text-white">모든 이야기의 시작</h3>
                    </div>
                    <div class="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-extrabold text-white">
                        <span>📅 ${escapeHTML((ft && ft.dateLabel) || recap.label)}</span>
                        ${ft && ft.timeLabel ? `<span class="text-emerald-400">· ${escapeHTML(ft.timeLabel)}</span>` : ''}
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 w-full max-w-[280px] space-y-3.5">
                        <div class="w-full aspect-square rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(ft && ft.artwork, ft && ft.track, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-0.5">
                            <p class="text-lg font-black text-white leading-snug line-clamp-2">${escapeHTML((ft && ft.track) || '-')}</p>
                            <p class="text-xs font-bold text-slate-300 truncate">${escapeHTML((ft && ft.artist) || '')}</p>
                        </div>
                    </div>
                    <p class="text-xs text-slate-300 font-semibold">${escapeHTML(recap.label)}의 문을 연 첫 번째 트랙이에요</p>
                </div>
            `;
        } else if (slide.kind === 'w_time_countup') {
            const hours = (Number(recap.totalMinutes || 0) / 60).toFixed(1);
            const daysEq = (Number(recap.totalMinutes || 0) / 1440).toFixed(1);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <p id="wrapped-min-stage" class="text-lg font-black text-emerald-400 tracking-wide">좋아요 👍</p>
                    <div class="space-y-1">
                        <p class="text-xs font-bold text-slate-300">음악과 함께 흘려보낸 시간</p>
                        <p class="text-6xl sm:text-7xl font-black text-white tracking-tight leading-none">
                            <span id="wrapped-min-count">0</span><span class="text-2xl text-emerald-400 ml-1">분</span>
                        </p>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 w-full max-w-xs grid grid-cols-2 gap-3">
                        <div class="bg-white/5 rounded-2xl p-3">
                            <p class="text-[10px] font-bold text-slate-400">시간 환산</p>
                            <p class="text-xl font-black text-white mt-0.5">${hours}시간</p>
                        </div>
                        <div class="bg-white/5 rounded-2xl p-3">
                            <p class="text-[10px] font-bold text-slate-400">하루 종일 환산</p>
                            <p class="text-xl font-black text-cyan-300 mt-0.5">${daysEq}일</p>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_plays_days') {
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-cyan-400">LISTENING VOLUME</p>
                        <h3 class="text-2xl font-black text-white">숫자로 보는 청취 기록</h3>
                    </div>
                    <div class="w-full max-w-xs space-y-3">
                        <div class="wrapped-glass rounded-2xl p-4 flex items-center justify-between">
                            <span class="text-xs font-bold text-slate-300">🎵 총 재생 횟수</span>
                            <span class="text-2xl font-black text-white" data-countup="${recap.totalPlays || 0}" data-suffix="회">0회</span>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-4 flex items-center justify-between">
                            <span class="text-xs font-bold text-slate-300">💿 만난 고유 트랙</span>
                            <span class="text-2xl font-black text-emerald-400" data-countup="${recap.uniqueTracks || 0}" data-suffix="곡">0곡</span>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-4 flex items-center justify-between">
                            <span class="text-xs font-bold text-slate-300">🎤 만난 아티스트</span>
                            <span class="text-2xl font-black text-pink-400" data-countup="${recap.uniqueArtists || 0}" data-suffix="명">0명</span>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-4 flex items-center justify-between">
                            <span class="text-xs font-bold text-slate-300">📆 음악을 켠 날</span>
                            <span class="text-2xl font-black text-amber-300" data-countup="${recap.activeDays || 0}" data-suffix="일">0일</span>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_streak_peak') {
            const bd = recap.busiestDay;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-amber-400">UNSTOPPABLE STREAK</p>
                        <h3 class="text-2xl font-black text-white">음악이 끊기지 않던 날들</h3>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-5 w-full max-w-xs space-y-1.5 border border-amber-400/30">
                        <p class="text-xs font-bold text-amber-300">🔥 최장 연속 청취</p>
                        <p class="text-5xl font-black text-white" data-countup="${recap.longestStreak || 0}" data-suffix="일">0일</p>
                        <p class="text-[11px] text-slate-300">하루도 빠짐없이 음악과 함께했어요</p>
                    </div>
                    ${bd ? `
                        <div class="wrapped-glass rounded-3xl p-4 w-full max-w-xs space-y-2.5 text-left">
                            <div class="flex items-center justify-between">
                                <span class="text-[10px] font-black px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-400/30">가장 많이 들은 날</span>
                                <span class="text-xs font-black text-white">${escapeHTML(bd.label)}</span>
                            </div>
                            <div class="flex items-center gap-3">
                                ${artThumb(bd.artwork, bd.topTrack, 'w-12 h-12 rounded-xl')}
                                <div class="min-w-0 flex-1">
                                    <p class="text-base font-black text-white">${bd.plays}곡 · ${bd.minutes}분</p>
                                    <p class="text-[11px] text-slate-300 truncate">그날의 1위: ${escapeHTML(bd.topTrack)}</p>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_rhythm') {
            const maxH = Math.max(1, ...hourly);
            const peakH = hourly.indexOf(Math.max(...hourly));
            const maxW = Math.max(1, ...weekday);
            const peakW = weekday.indexOf(Math.max(...weekday));
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-sky-400">SOUND RHYTHM</p>
                        <h3 class="text-2xl font-black text-white">당신의 황금 청취 시간대</h3>
                        <p class="text-xs font-bold text-slate-300">${formatHourKR(peakH)} · ${WEEKDAY_NAMES[peakW] || '월'}요일에 가장 뜨거웠어요</p>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 space-y-2.5">
                        <p class="text-[10px] font-extrabold text-slate-400">24시간 청취 파형</p>
                        <div class="flex items-end gap-[3px] h-24">
                            ${hourly.map((v, h) => {
                                const pct = Math.max(8, Math.round((v / maxH) * 100));
                                const hi = h === peakH;
                                return `<div class="flex-1 rounded-t-sm ${hi ? 'bg-emerald-400 shadow-[0_0_10px_#34d399]' : 'bg-white/25'}" style="height:${v > 0 ? pct : 6}%"></div>`;
                            }).join('')}
                        </div>
                        <div class="flex justify-between text-[9px] text-slate-400 font-bold">
                            <span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>23시</span>
                        </div>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 space-y-2">
                        <p class="text-[10px] font-extrabold text-slate-400">요일별 리듬</p>
                        <div class="grid grid-cols-7 gap-1.5 items-end h-16">
                            ${weekday.map((v, wi) => {
                                const pct = Math.max(12, Math.round((v / maxW) * 100));
                                const hi = wi === peakW;
                                return `
                                    <div class="flex flex-col items-center justify-end gap-1 h-full">
                                        <div class="w-full rounded-t-md ${hi ? 'bg-gradient-to-t from-pink-500 to-amber-300' : 'bg-white/20'}" style="height:${v > 0 ? pct : 10}%"></div>
                                        <span class="text-[10px] font-black ${hi ? 'text-amber-300' : 'text-slate-400'}">${WEEKDAY_NAMES[wi]}</span>
                                    </div>
                                `;
                            }).join('')}
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_love_type') {
            const repeatPct = recap.repeatRatePct !== undefined
                ? recap.repeatRatePct
                : Math.max(0, Math.min(100, 100 - ((recap.personality && recap.personality.diversityPct) || 50)));
            const lt = getLoveType(repeatPct);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <p class="text-[11px] font-black tracking-[0.2em] text-pink-400">LISTENING CHEMISTRY</p>
                    <div class="text-6xl drop-shadow-2xl">${lt.emoji}</div>
                    <div class="wrapped-glass rounded-3xl p-6 w-full max-w-xs space-y-3 border border-pink-400/30">
                        <span class="inline-block px-3.5 py-1 rounded-full bg-pink-500/20 text-pink-300 text-xs font-black">${escapeHTML(lt.badge)}</span>
                        <h3 class="text-2xl font-black text-white leading-snug">${escapeHTML(lt.title)}</h3>
                        <div class="pt-1 space-y-1.5">
                            <div class="flex justify-between text-[11px] font-bold">
                                <span class="text-slate-400">반복 감상 비율</span>
                                <span class="text-emerald-400 font-black" data-countup="${repeatPct}" data-suffix="%">0%</span>
                            </div>
                            <div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                                <div class="h-full rounded-full bg-gradient-to-r from-pink-500 via-amber-400 to-emerald-400" style="width:${repeatPct}%"></div>
                            </div>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed pt-1">${escapeHTML(lt.desc)}</p>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_milestones') {
            const ms = recap.milestones || [];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-emerald-400">MILESTONE TIMELINE</p>
                        <h3 class="text-2xl font-black text-white">기록을 갈아치운 순간들</h3>
                    </div>
                    <div class="space-y-2.5">
                        ${ms.map((m, idx) => `
                            <div class="wrapped-glass rounded-2xl p-3.5 flex items-center gap-3">
                                <div class="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-black text-xs flex items-center justify-center shrink-0">${idx + 1}</div>
                                <div class="min-w-0 flex-1 text-left">
                                    <div class="flex items-center justify-between gap-2">
                                        <span class="text-sm font-black text-white">${escapeHTML(m.label)}</span>
                                        <span class="text-[10px] font-bold text-emerald-300 shrink-0">${escapeHTML(m.monthDay || m.date)}</span>
                                    </div>
                                    <p class="text-[11px] text-slate-300 truncate mt-0.5">🎵 ${escapeHTML(m.track)} — ${escapeHTML(m.artist)}</p>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_track_rank' || slide.kind === 'w_track_reveal_1') {
            const rankIdx = slide.kind === 'w_track_reveal_1' ? 0 : (slide.rankIdx || 0);
            const tr = tracks[rankIdx] || tracks[0];
            const isNo1 = rankIdx === 0;
            const gridArts = tracks.slice(0, 9);
            const insightLine = tr.maxDayPlays >= 3
                ? `하루 만에 무려 ${tr.maxDayPlays}번 재생 (${tr.maxDayDate || ''})`
                : (tr.longestStreakDays >= 2 ? `${tr.longestStreakDays}일 연속으로 꺼내 들은 노래` : `총 ${tr.minutes}분 동안 귀를 사로잡았어요`);
            bodyHTML = `
                <div class="pointer-events-none absolute inset-0 grid grid-cols-3 gap-1.5 p-2 opacity-20 scale-105">
                    ${gridArts.map(g => `<div class="rounded-xl overflow-hidden">${artThumb(g.artwork, g.track, 'w-full h-full rounded-xl')}</div>`).join('')}
                </div>
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <span class="px-4 py-1 rounded-full ${isNo1 ? 'bg-emerald-400 text-black' : 'bg-white/15 text-white border border-white/20'} text-xs font-black tracking-wider">
                        ${isNo1 ? '👑 최애 곡 1위' : `TOP TRACK #${rankIdx + 1}`}
                    </span>
                    <div class="wrapped-glass rounded-3xl p-4 w-full max-w-[285px] space-y-3 border ${isNo1 ? 'border-emerald-400/50 shadow-[0_0_40px_rgba(29,185,84,0.3)]' : 'border-white/15'}">
                        <div class="w-full aspect-square rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(tr.artwork, tr.track, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-0.5">
                            <p class="text-lg font-black text-white leading-snug line-clamp-2">${escapeHTML(tr.track)}</p>
                            <p class="text-xs font-bold text-slate-300 truncate">${escapeHTML(tr.artist)}</p>
                        </div>
                        <div class="flex items-center justify-center gap-2 text-xs font-black">
                            <span class="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300">${tr.plays}회 재생</span>
                            <span class="px-2.5 py-1 rounded-full bg-white/10 text-slate-200">${tr.minutes}분</span>
                        </div>
                        <p class="text-[11px] font-bold text-cyan-300 bg-cyan-500/10 border border-cyan-400/20 rounded-xl px-3 py-1.5">${escapeHTML(insightLine)}</p>
                    </div>
                    ${isNo1 && tracks.length > 1 ? `
                        <button type="button" id="btn-wrapped-open-top20" data-story-interactive="true"
                            class="px-5 py-2.5 rounded-full bg-white text-black hover:bg-emerald-300 text-xs font-black shadow-xl active:scale-95 transition flex items-center gap-1.5">
                            <span>📊</span><span>TOP ${slide.topLimit || Math.min(20, tracks.length)} 전체 &amp; 추이 보기</span>
                        </button>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_album_deck') {
            const deckAlbums = albums.slice(0, slide.albumLimit || 5);
            localState.albumDeckIndex = Math.min(localState.albumDeckIndex, Math.max(0, deckAlbums.length - 1));
            const curA = deckAlbums[localState.albumDeckIndex] || deckAlbums[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-purple-300">TOP ALBUMS DECK</p>
                        <h3 class="text-2xl font-black text-white">가장 오래 꺼내 들은 앨범</h3>
                    </div>
                    <div class="wrapped-deck-stage" id="wrapped-album-deck-stage" data-story-interactive="true">
                        ${deckAlbums.map((al, idx) => {
                            const offset = (idx - localState.albumDeckIndex + deckAlbums.length) % deckAlbums.length;
                            const z = deckAlbums.length - offset;
                            const tx = offset * 10;
                            const ty = offset * 8;
                            const sc = Math.max(0.84, 1 - offset * 0.06);
                            const op = offset > 2 ? 0 : (1 - offset * 0.24);
                            return `
                                <div class="wrapped-deck-item wrapped-glass rounded-3xl p-3.5 flex flex-col justify-between text-left"
                                    style="z-index:${z}; transform: translate(${tx}px, ${ty}px) scale(${sc}); opacity:${op};">
                                    <div class="w-full aspect-square rounded-2xl overflow-hidden relative">
                                        ${artThumb(al.artwork, al.album, 'w-full h-full rounded-2xl')}
                                        <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full bg-black/75 text-emerald-400 text-xs font-black">#${idx + 1}</span>
                                    </div>
                                    <div class="pt-2.5 space-y-0.5">
                                        <p class="text-sm font-black text-white truncate">${escapeHTML(al.album)}</p>
                                        <p class="text-[11px] text-slate-300 truncate">${escapeHTML(al.artist)} · ${al.plays}회</p>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                    <div class="flex items-center gap-2.5" data-story-interactive="true">
                        <button type="button" id="btn-deck-prev" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-black">‹ 이전 앨범</button>
                        <span class="text-xs font-black text-emerald-300">${localState.albumDeckIndex + 1} / ${deckAlbums.length}</span>
                        <button type="button" id="btn-deck-next" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-black">다음 앨범 ›</button>
                    </div>
                    <p class="text-[11px] text-slate-400">대표곡: ${escapeHTML((curA && curA.topTrack) || '')}</p>
                </div>
            `;
        } else if (slide.kind === 'w_album_spotlight') {
            const al = albums[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <span class="wrapped-neon-badge px-4 py-1 rounded-full text-xs font-black">💿 최애 앨범 1위</span>
                    <div class="wrapped-glass rounded-3xl p-5 w-full max-w-[290px] space-y-3.5">
                        <div class="w-full aspect-square rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(al.artwork, al.album, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-1">
                            <p class="text-xl font-black text-white leading-snug line-clamp-2">${escapeHTML(al.album)}</p>
                            <p class="text-xs font-bold text-slate-300 truncate">${escapeHTML(al.artist)}</p>
                        </div>
                        <div class="grid grid-cols-2 gap-2 pt-1 text-xs">
                            <div class="bg-white/5 rounded-xl py-2">
                                <p class="text-[10px] text-slate-400">재생 횟수</p>
                                <p class="font-black text-emerald-400">${al.plays}회</p>
                            </div>
                            <div class="bg-white/5 rounded-xl py-2">
                                <p class="text-[10px] text-slate-400">감상한 수록곡</p>
                                <p class="font-black text-cyan-300">${al.trackCount || 1}곡</p>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_genres_wave') {
            const gs = (recap.topGenres || []).slice(0, 5);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-cyan-400">GENRE SPECTRUM</p>
                        <h3 class="text-2xl font-black text-white">당신의 사운드 스펙트럼</h3>
                    </div>
                    <div class="space-y-2.5">
                        ${gs.map((g, i) => `
                            <div class="wrapped-glass rounded-2xl p-3.5 space-y-1.5">
                                <div class="flex items-center justify-between text-xs">
                                    <span class="font-black text-white">${i + 1}. ${escapeHTML(g.genre)}</span>
                                    <span class="font-black text-emerald-400">${g.pct}%</span>
                                </div>
                                <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                                    <div class="h-full rounded-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-purple-400" style="width:${Math.max(10, g.pct)}%"></div>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_artist_top5') {
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-emerald-400">TOP ARTISTS</p>
                        <h3 class="text-2xl font-black text-white">가장 자주 만난 아티스트</h3>
                    </div>
                    <div class="space-y-2.5">
                        ${artists.slice(0, 5).map((a, i) => `
                            <div class="wrapped-glass rounded-2xl p-3 flex items-center gap-3 ${i === 0 ? 'border border-emerald-400/50' : ''}">
                                <span class="w-7 h-7 rounded-full ${i === 0 ? 'bg-emerald-400 text-black' : 'bg-white/10 text-white'} text-xs font-black flex items-center justify-center shrink-0">${i + 1}</span>
                                ${artThumb(a.artwork, a.artist, 'w-11 h-11 rounded-full')}
                                <div class="min-w-0 flex-1 text-left">
                                    <p class="text-sm font-black text-white truncate">${escapeHTML(a.artist)}</p>
                                    <p class="text-[11px] text-slate-400 truncate">${a.minutes.toLocaleString()}분 · 점유율 ${a.sharePct}%</p>
                                </div>
                                <span class="text-xs font-black text-emerald-300 shrink-0">${a.plays}회</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_artist_pack') {
            const a1 = artists[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-amber-300">COLLECTIBLE ARTIST PACK</p>
                        <h3 class="text-2xl font-black text-white">최애 아티스트 카드 팩 도착!</h3>
                    </div>
                    <button type="button" id="btn-tear-holo-pack" data-story-interactive="true"
                        class="wrapped-pack-float relative w-56 h-72 rounded-3xl border-2 border-white/30 bg-gradient-to-br from-indigo-900 via-purple-900 to-emerald-900 shadow-[0_0_45px_rgba(168,85,247,0.45)] overflow-hidden flex flex-col items-center justify-center gap-3 p-5 active:scale-95 transition">
                        <div class="absolute inset-0 wrapped-holo-sheen"></div>
                        <div class="relative z-10 text-5xl">✨</div>
                        <p class="relative z-10 text-xs font-black tracking-[0.25em] text-amber-300">SPECIAL EDITION</p>
                        <p class="relative z-10 text-xl font-black text-white">${escapeHTML(recap.label)}<br>ARTIST PACK</p>
                        <span class="relative z-10 mt-2 px-4 py-1.5 rounded-full bg-white text-black text-xs font-black">탭해서 팩 개봉하기</span>
                    </button>
                    <p class="text-xs text-slate-400">카드를 뜯어 ${escapeHTML((a1 && a1.artist) || '최애')} 카드를 확인해 보세요</p>
                </div>
            `;
        } else if (slide.kind === 'w_artist_card') {
            const ai = slide.artistIdx || 0;
            const a = artists[ai] || artists[0];
            const cardKey = `${recap.key}_a_${ai}`;
            const isFlipped = localState.flippedCards.has(cardKey);
            const rankBadge = ai === 0 ? '👑 #1 최애 아티스트' : `⭐ TOP #${ai + 1} 아티스트`;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <span class="px-4 py-1 rounded-full ${ai === 0 ? 'bg-amber-400 text-black' : 'bg-white/15 text-white'} text-xs font-black">${rankBadge}</span>
                    <div class="wrapped-flip-scene w-[276px] h-[356px]" data-story-interactive="true">
                        <div id="wrapped-3d-card" data-card-key="${escapeHTML(cardKey)}" data-story-interactive="true"
                            class="wrapped-flip-card ${isFlipped ? 'is-flipped' : ''}">
                            <!-- 앞면: 홀로그램 트레이딩 카드 -->
                            <div class="wrapped-flip-face wrapped-glass border-2 ${ai === 0 ? 'border-amber-300/60' : 'border-white/25'} p-4 flex flex-col justify-between bg-gradient-to-b from-slate-900/95 via-zinc-900/95 to-black">
                                <div class="absolute inset-0 wrapped-holo-sheen"></div>
                                <div class="relative z-10 flex items-center justify-between text-[10px] font-black tracking-widest text-amber-300">
                                    <span>M-LOG HOLO CARD</span>
                                    <span>#${ai + 1}</span>
                                </div>
                                <div class="relative z-10 w-44 h-44 mx-auto rounded-full overflow-hidden border-4 border-white/25 shadow-2xl">
                                    ${artThumb(a.artwork, a.artist, 'w-full h-full rounded-full')}
                                </div>
                                <div class="relative z-10 space-y-1">
                                    <p class="text-xl font-black text-white truncate">${escapeHTML(a.artist)}</p>
                                    <p class="text-xs font-extrabold text-emerald-400">내 청취의 ${a.sharePct || 0}% · ${a.minutes.toLocaleString()}분</p>
                                    <p class="text-[10px] text-slate-400 pt-1">🔄 카드를 탭해 뒷면 스탯 확인</p>
                                </div>
                            </div>
                            <!-- 뒷면: 세부 스탯 -->
                            <div class="wrapped-flip-face wrapped-flip-back wrapped-glass border-2 border-emerald-400/50 p-5 flex flex-col justify-between bg-gradient-to-br from-[#0b131e] via-[#0f172a] to-[#052e16] text-left">
                                <div class="space-y-0.5">
                                    <p class="text-[10px] font-black tracking-widest text-emerald-400">ARTIST STATS</p>
                                    <p class="text-lg font-black text-white truncate">${escapeHTML(a.artist)}</p>
                                </div>
                                <div class="space-y-2.5 text-xs">
                                    <div class="flex justify-between items-center bg-white/5 rounded-xl px-3 py-2">
                                        <span class="text-slate-400 font-bold">첫 감상일</span>
                                        <span class="text-white font-black">${escapeHTML(a.firstListenDate || recap.subLabel || '-')}</span>
                                    </div>
                                    <div class="flex justify-between items-center bg-white/5 rounded-xl px-3 py-2">
                                        <span class="text-slate-400 font-bold">재생한 트랙 수</span>
                                        <span class="text-cyan-300 font-black">${a.uniqueTracks || '-'}곡</span>
                                    </div>
                                    <div class="flex justify-between items-center bg-white/5 rounded-xl px-3 py-2">
                                        <span class="text-slate-400 font-bold">함께한 청취 일수</span>
                                        <span class="text-amber-300 font-black">${a.activeDays || '-'}일</span>
                                    </div>
                                    <div class="flex justify-between items-center bg-white/5 rounded-xl px-3 py-2">
                                        <span class="text-slate-400 font-bold">총 재생 / 시간</span>
                                        <span class="text-emerald-300 font-black">${a.plays}회 · ${a.minutes}분</span>
                                    </div>
                                </div>
                                <div class="pt-2 border-t border-white/10">
                                    <p class="text-[10px] text-slate-400 font-bold">대표곡</p>
                                    <p class="text-xs font-black text-white truncate mt-0.5">🎵 ${escapeHTML(a.topTrack || '-')}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_busiest_week') {
            const bw = recap.busiestWeek;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-orange-400">PEAK WEEK REPORT</p>
                        <h3 class="text-2xl font-black text-white">가장 뜨거웠던 주간</h3>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-5 w-full max-w-xs space-y-4 border border-orange-400/35">
                        <div>
                            <p class="text-3xl font-black text-orange-300">${escapeHTML(bw.label)}</p>
                            <p class="text-xs font-bold text-slate-300 mt-0.5">${escapeHTML(bw.subLabel)}</p>
                        </div>
                        <div class="grid grid-cols-2 gap-2">
                            <div class="bg-white/5 rounded-2xl p-3">
                                <p class="text-[10px] text-slate-400">주간 재생</p>
                                <p class="text-xl font-black text-white">${bw.plays}곡</p>
                            </div>
                            <div class="bg-white/5 rounded-2xl p-3">
                                <p class="text-[10px] text-slate-400">청취 시간</p>
                                <p class="text-xl font-black text-emerald-400">${bw.minutes}분</p>
                            </div>
                        </div>
                        <div class="flex items-center gap-3 bg-white/5 rounded-2xl p-3 text-left">
                            ${artThumb(bw.artwork, bw.topTrack, 'w-12 h-12 rounded-xl')}
                            <div class="min-w-0 flex-1">
                                <p class="text-[10px] text-orange-300 font-black">그 주의 1위곡</p>
                                <p class="text-xs font-black text-white truncate">${escapeHTML(bw.topTrack)}</p>
                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(bw.topArtist)}</p>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_prev_compare') {
            const prev = recap.prev;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-indigo-300">TASTE EVOLUTION</p>
                        <h3 class="text-2xl font-black text-white">취향은 이렇게 변했어요</h3>
                    </div>
                    <div class="wrapped-glass rounded-2xl p-3.5 space-y-2 border border-emerald-400/30">
                        <span class="inline-block px-2.5 py-0.5 rounded-full bg-emerald-400 text-black text-[10px] font-black">${escapeHTML(recap.label)}</span>
                        ${artists.slice(0, 5).map((a, i) => `
                            <div class="flex items-center justify-between text-xs">
                                <span class="font-extrabold text-white truncate">${i + 1}. ${escapeHTML(a.artist)}</span>
                                <span class="text-emerald-300 font-bold shrink-0">${a.plays}회</span>
                            </div>
                        `).join('')}
                    </div>
                    <div class="wrapped-glass rounded-2xl p-3.5 space-y-2 opacity-80">
                        <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/15 text-slate-200 text-[10px] font-black">${escapeHTML(prev.label)}</span>
                        ${(prev.topArtists || []).slice(0, 5).map((a, i) => `
                            <div class="flex items-center justify-between text-xs">
                                <span class="font-bold text-slate-300 truncate">${i + 1}. ${escapeHTML(a.artist)}</span>
                                <span class="text-slate-400 shrink-0">${a.plays}회</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_timemachine') {
            localState.tmIndex = Math.min(localState.tmIndex, Math.max(0, tmItems.length - 1));
            const cur = tmItems[localState.tmIndex] || tmItems[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-between px-5 pt-20 pb-4 gap-3 wrapped-zoom-in">
                    <div class="text-center space-y-0.5">
                        <p class="text-[10px] font-black tracking-[0.2em] text-emerald-400">SOUNDTRACK TIME MACHINE</p>
                        <h3 class="text-xl font-black text-white">${escapeHTML(recap.label)} 대표곡 타임머신</h3>
                    </div>
                    <div id="wrapped-tm-card" class="wrapped-glass rounded-3xl p-4 w-full max-w-[285px] mx-auto text-center space-y-3 border border-emerald-400/35">
                        <div class="flex items-center justify-between">
                            <span id="wrapped-tm-badge" class="px-3 py-0.5 rounded-full bg-emerald-400 text-black text-xs font-black">${escapeHTML(cur.label)} 1위</span>
                            <span id="wrapped-tm-plays" class="text-xs font-bold text-slate-300">${cur.plays}회 · ${cur.minutes}분</span>
                        </div>
                        <div id="wrapped-tm-art" class="w-44 h-44 mx-auto rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(cur.artwork, cur.track, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-0.5">
                            <p id="wrapped-tm-track" class="text-base font-black text-white line-clamp-1">${escapeHTML(cur.track)}</p>
                            <p id="wrapped-tm-artist" class="text-xs font-bold text-slate-300 truncate">${escapeHTML(cur.artist)}</p>
                        </div>
                    </div>
                    <div class="space-y-1.5" data-story-interactive="true">
                        <p class="text-center text-[10px] text-slate-400">월을 탭하면 해당 달의 1위곡 30초 미리듣기가 바로 재생됩니다</p>
                        <div id="wrapped-tm-chips" class="flex flex-wrap items-center justify-center gap-1.5">
                            ${tmItems.map((it, idx) => `
                                <button type="button" data-tm-idx="${idx}" data-story-interactive="true"
                                    class="wrapped-tm-chip px-2.5 py-1 rounded-full text-[11px] font-black transition ${idx === localState.tmIndex ? 'bg-emerald-400 text-black scale-105 shadow-lg' : 'bg-white/10 text-slate-300 hover:bg-white/20'}">
                                    ${escapeHTML(it.label)}
                                </button>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_summary') {
            const lt = getLoveType(recap.repeatRatePct !== undefined ? recap.repeatRatePct : 50);
            const user = getActiveUsername() || 'user';
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3 wrapped-zoom-in">
                    <div class="wrapped-glass rounded-3xl p-4 space-y-3.5 border border-emerald-400/40 bg-gradient-to-b from-[#0f172a]/90 to-black/95">
                        <div class="flex items-center justify-between">
                            <span class="px-3 py-0.5 rounded-full bg-emerald-400 text-black text-[10px] font-black tracking-wider">WRAPPED · ${escapeHTML(recap.label)}</span>
                            <span class="text-[10px] font-bold text-slate-400">@${escapeHTML(user)}</span>
                        </div>
                        <div class="flex items-center gap-3 bg-white/5 rounded-2xl p-2.5">
                            ${artThumb(tracks[0] && tracks[0].artwork, tracks[0] && tracks[0].track, 'w-14 h-14 rounded-xl')}
                            <div class="min-w-0 flex-1 text-left">
                                <p class="text-[10px] font-black text-emerald-400">총 청취 시간</p>
                                <p class="text-2xl font-black text-white leading-tight">${(recap.totalMinutes || 0).toLocaleString()}분</p>
                                <p class="text-[10px] text-slate-300 truncate">${lt.emoji} ${escapeHTML(lt.badge)} · 스트릭 ${recap.longestStreak || 0}일</p>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-3 text-left">
                            <div class="space-y-1">
                                <p class="text-[10px] font-black text-emerald-400 tracking-wider">TOP TRACKS</p>
                                ${tracks.slice(0, 5).map((t, i) => `<p class="text-[11px] font-bold text-white truncate"><span class="text-slate-400">${i + 1}.</span> ${escapeHTML(t.track)}</p>`).join('')}
                            </div>
                            <div class="space-y-1">
                                <p class="text-[10px] font-black text-cyan-400 tracking-wider">TOP ARTISTS</p>
                                ${artists.slice(0, 5).map((a, i) => `<p class="text-[11px] font-bold text-white truncate"><span class="text-slate-400">${i + 1}.</span> ${escapeHTML(a.artist)}</p>`).join('')}
                            </div>
                        </div>
                        <div class="pt-2 border-t border-white/10 flex items-center justify-between text-[10px] font-bold text-slate-400">
                            <span>🎵 ${(recap.totalPlays || 0).toLocaleString()}회 재생</span>
                            <span>하단 ↓ 버튼으로 PNG 저장</span>
                        </div>
                    </div>
                </div>
            `;
        }

        stage.innerHTML = `
            <div class="wrapped-aurora-layer" style="background:${auroraBg};"></div>
            <div class="wrapped-noise-overlay"></div>
            ${bodyHTML}
        `;

        // 카운트업 애니메이션 실행
        if (slide.kind === 'w_time_countup') {
            animateWrappedCountUp(stage, recap.totalMinutes || 0);
        } else if (typeof animateStoryCountUps === 'function') {
            animateStoryCountUps(stage);
        }

        // 이벤트 바인딩
        const openTop20Btn = document.getElementById('btn-wrapped-open-top20');
        if (openTop20Btn) {
            openTop20Btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openTop20Sheet(recap, slide.topLimit || 20);
            });
        }

        const deckPrev = document.getElementById('btn-deck-prev');
        const deckNext = document.getElementById('btn-deck-next');
        const deckAlbums = albums.slice(0, slide.albumLimit || 5);
        const moveDeck = (delta) => {
            if (deckAlbums.length <= 1) return;
            localState.albumDeckIndex = (localState.albumDeckIndex + delta + deckAlbums.length) % deckAlbums.length;
            const picked = deckAlbums[localState.albumDeckIndex];
            if (picked) {
                RecapBGMEngine.playForTrack(
                    { artist: picked.artist, track: picked.topTrack, previewUrl: picked.previewUrl || '' },
                    tracks,
                    { chapterKey: `deck_${localState.albumDeckIndex}`, forceRestart: true }
                );
            }
            renderSlide(recap, slide, slideIdx, totalSlides);
        };
        if (deckPrev) deckPrev.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(-1); });
        if (deckNext) deckNext.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(1); });
        const deckStage = document.getElementById('wrapped-album-deck-stage');
        if (deckStage) deckStage.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(1); });

        const packBtn = document.getElementById('btn-tear-holo-pack');
        if (packBtn) {
            packBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                localState.packOpened = true;
                if (typeof fireStoryConfetti === 'function') fireStoryConfetti();
                if (typeof stepRecapStory === 'function') setTimeout(() => stepRecapStory(1), 420);
            });
        }

        const card3d = document.getElementById('wrapped-3d-card');
        if (card3d) {
            card3d.addEventListener('click', (e) => {
                e.stopPropagation();
                const ck = card3d.dataset.cardKey;
                if (localState.flippedCards.has(ck)) localState.flippedCards.delete(ck);
                else localState.flippedCards.add(ck);
                card3d.classList.toggle('is-flipped');
            });
        }

        // 타임머신: 자동 2.8초 순회 + 12곡 프리로딩 + 직접 탭 즉시 전환
        if (slide.kind === 'w_timemachine' && tmItems.length > 0) {
            RecapBGMEngine.preloadTracks(tmItems);
            const switchTmTo = (newIdx, manual = false) => {
                localState.tmIndex = newIdx;
                if (manual) {
                    localState.tmAutoPaused = true;
                    clearTimers();
                    if (typeof clearStoryAutoTimer === 'function') clearStoryAutoTimer();
                    const bar = document.querySelector('#story-progress-bars .story-bar-active');
                    if (bar) bar.classList.add('story-bar-paused');
                }
                const item = tmItems[newIdx];
                if (!item) return;
                const badgeEl = document.getElementById('wrapped-tm-badge');
                const playsEl = document.getElementById('wrapped-tm-plays');
                const artEl = document.getElementById('wrapped-tm-art');
                const trackEl = document.getElementById('wrapped-tm-track');
                const artistEl = document.getElementById('wrapped-tm-artist');
                if (badgeEl) badgeEl.textContent = `${item.label} 1위`;
                if (playsEl) playsEl.textContent = `${item.plays}회 · ${item.minutes}분`;
                if (artEl) artEl.innerHTML = artThumb(item.artwork, item.track, 'w-full h-full rounded-2xl');
                if (trackEl) trackEl.textContent = item.track;
                if (artistEl) artistEl.textContent = item.artist;
                stage.querySelectorAll('.wrapped-tm-chip').forEach(btn => {
                    const active = Number(btn.dataset.tmIdx) === newIdx;
                    btn.className = active
                        ? 'wrapped-tm-chip px-2.5 py-1 rounded-full text-[11px] font-black transition bg-emerald-400 text-black scale-105 shadow-lg'
                        : 'wrapped-tm-chip px-2.5 py-1 rounded-full text-[11px] font-black transition bg-white/10 text-slate-300 hover:bg-white/20';
                });
                RecapBGMEngine.playForTrack(item, tracks, { chapterKey: `tm_${newIdx}`, forceRestart: true });
            };

            stage.querySelectorAll('.wrapped-tm-chip').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    switchTmTo(Number(btn.dataset.tmIdx), true);
                });
            });

            if (tmItems.length > 1 && !localState.tmAutoPaused) {
                localState.tmTimer = setInterval(() => {
                    if (typeof recapArchiveState !== 'undefined' && recapArchiveState.paused) return;
                    const nextIdx = (localState.tmIndex + 1) % tmItems.length;
                    switchTmTo(nextIdx, false);
                }, 2800);
            }
        }
    }

    function exportWrappedPNG(recap) {
        if (!recap) return;
        const canvas = document.getElementById('story-export-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const W = canvas.width;
        const H = canvas.height;
        const pal = getPalette();
        const user = getActiveUsername() || 'user';
        const tracks = (recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || []);
        const artists = recap.topArtists || [];
        const lt = getLoveType(recap.repeatRatePct !== undefined ? recap.repeatRatePct : 50);

        // 다크 배경 + 네온 오로라 글로우
        ctx.fillStyle = '#05060a';
        ctx.fillRect(0, 0, W, H);

        const g1 = ctx.createRadialGradient(180, 220, 20, 180, 220, 460);
        g1.addColorStop(0, pal.accent + '66');
        g1.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, W, H);

        const g2 = ctx.createRadialGradient(W - 150, H - 300, 20, W - 150, H - 300, 480);
        g2.addColorStop(0, pal.accent2 + '55');
        g2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, W, H);

        const g3 = ctx.createRadialGradient(W / 2, H / 2, 10, W / 2, H / 2, 420);
        g3.addColorStop(0, pal.accent3 + '33');
        g3.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g3;
        ctx.fillRect(0, 0, W, H);

        drawRoundedRect(ctx, 64, 72, 290, 52, 26);
        ctx.fillStyle = pal.accent;
        ctx.fill();
        ctx.fillStyle = '#05060a';
        ctx.font = '900 23px "Noto Sans KR", Inter, sans-serif';
        ctx.fillText('✨ MUSIC WRAPPED', 94, 106);

        ctx.fillStyle = '#ffffff';
        ctx.font = '900 66px "Noto Sans KR", sans-serif';
        ctx.fillText(truncateCanvasText(ctx, recap.label, W - 128), 64, 218);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 25px "Noto Sans KR", sans-serif';
        ctx.fillText(`@${user}  ·  ${recap.subLabel || ''}`, 64, 268);

        // 메인 글래스 카드
        drawRoundedRect(ctx, 56, 315, W - 112, 1135, 42);
        ctx.fillStyle = 'rgba(15, 18, 28, 0.78)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 3;
        ctx.stroke();

        // 총 청취 시간 박스
        drawRoundedRect(ctx, 96, 360, W - 192, 175, 28);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fill();
        ctx.fillStyle = pal.accent;
        ctx.font = '800 22px "Noto Sans KR", sans-serif';
        ctx.fillText('TOTAL LISTENING TIME', 130, 408);
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 68px "Noto Sans KR", sans-serif';
        ctx.fillText(`${(recap.totalMinutes || 0).toLocaleString()}분`, 130, 486);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 22px "Noto Sans KR", sans-serif';
        ctx.fillText(`총 ${(recap.totalPlays || 0).toLocaleString()}회 재생 · 최장 ${recap.longestStreak || 0}일 연속`, 130, 520);

        // TOP 5 TRACKS
        ctx.fillStyle = pal.accent;
        ctx.font = '900 26px "Noto Sans KR", sans-serif';
        ctx.fillText('TOP 5 TRACKS', 96, 600);
        tracks.slice(0, 5).forEach((t, i) => {
            const y = 652 + i * 50;
            ctx.fillStyle = i === 0 ? pal.accent : '#94a3b8';
            ctx.font = '900 24px Inter, sans-serif';
            ctx.fillText(`${i + 1}`, 100, y);
            ctx.fillStyle = '#ffffff';
            ctx.font = '800 24px "Noto Sans KR", sans-serif';
            ctx.fillText(truncateCanvasText(ctx, `${t.track} — ${t.artist}`, W - 270), 136, y);
            ctx.fillStyle = '#94a3b8';
            ctx.textAlign = 'right';
            ctx.fillText(`${t.plays}회`, W - 100, y);
            ctx.textAlign = 'left';
        });

        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(96, 915); ctx.lineTo(W - 96, 915); ctx.stroke();

        // TOP 5 ARTISTS
        ctx.fillStyle = pal.accent3;
        ctx.font = '900 26px "Noto Sans KR", sans-serif';
        ctx.fillText('TOP 5 ARTISTS', 96, 972);
        artists.slice(0, 5).forEach((a, i) => {
            const y = 1024 + i * 50;
            ctx.fillStyle = i === 0 ? pal.accent3 : '#94a3b8';
            ctx.font = '900 24px Inter, sans-serif';
            ctx.fillText(`${i + 1}`, 100, y);
            ctx.fillStyle = '#ffffff';
            ctx.font = '800 24px "Noto Sans KR", sans-serif';
            ctx.fillText(truncateCanvasText(ctx, a.artist, W - 270), 136, y);
            ctx.fillStyle = '#94a3b8';
            ctx.textAlign = 'right';
            ctx.fillText(`${a.minutes}분`, W - 100, y);
            ctx.textAlign = 'left';
        });

        // 청취 유형 배지
        drawRoundedRect(ctx, 96, 1280, W - 192, 126, 26);
        ctx.fillStyle = 'rgba(255,255,255,0.07)';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 30px "Noto Sans KR", sans-serif';
        ctx.fillText(`${lt.emoji} ${lt.badge} · ${lt.title}`, 126, 1338);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '700 21px "Noto Sans KR", sans-serif';
        ctx.fillText(truncateCanvasText(ctx, lt.desc, W - 250), 126, 1380);

        ctx.fillStyle = '#64748b';
        ctx.font = '700 22px Inter, sans-serif';
        ctx.fillText(`Music-log Wrapped  ·  @${user}`, 64, 1525);

        downloadCanvasAsPNG('story-export-canvas', `wrapped_${recap.key || 'summary'}.png`);
    }

    return {
        PALETTES,
        buildSlides,
        renderSlide,
        resetSession,
        cyclePalette,
        clearTimers,
        closeBottomSheet,
        exportWrappedPNG,
        isSheetOpen: () => localState.sheetOpen,
    };
})();
