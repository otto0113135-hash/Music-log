/**
 * ============================================================================
 * [js/wrapped.js] 공통 30초 크로스페이드 BGM 엔진 & Spotify 랩드(Wrapped) 2026 엔진
 * - RecapBGMEngine (YouTube 리캡 & Spotify 랩드 공용):
 *   · Apple Music / iTunes 30초 미리듣기 검색 + 캐시 + 다음 2장 프리로딩
 *   · 듀얼 <audio> 0.4초 크로스페이드 전환 + 29초 부드러운 루프 + 폴백 재생
 *   · 상단 플레이어 알약 배지(#story-bgm-pill) 및 이퀄라이저 실시간 동기화
 * - WrappedEngine (2026 스포티파이 랩드 쇼 · 퀴즈 · TMI · 레이스 게임형):
 *   · 열화상 네온 파동 배경(5종), 1주(~1분)~1년(~6분) 5단계 분량 확장
 *   · 단계별 라임 네온 카운트업(좋아요→대단해요→최고예요→굉장하네요)
 *   · 1·2라운드 인터랙티브 퀴즈 (1위곡/1위 아티스트 맞히기 + 점수 누적)
 *   · 3위→2위→1위 최애곡 줌인 + 탭-투-플레이 TOP 5 & TOP 20 월별 바 차트 시트
 *   · 장르별 ▶ 탭 재생 주크박스, 하트 자물쇠 음악 연애 상태
 *   · 폭주 경보(bingeDay), 연속 무한반복 탐지기(repeatStreak), 청취 TMI 연구소(tmiStats)
 *   · 팩트폭격 어워즈, 월별/주차별 1위 쟁탈 바 차트 레이스(monthlyRace)
 *   · 앨범 5위→1위 스와이프 덱, 홀로그램 팩 개봉 → 5위→1위 3D 플립 트레이딩 카드 덱
 *   · 아티스트 버블 콜라주 TOP 5, 워프 터널 타임머신, 2026 랩드 포스터 PNG 저장
 *   · 구 JSON 하위 호환 폴백 완전 지원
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
            if (mySeq !== reqSeq) return;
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
 * 2. Spotify 랩드(Wrapped) 2026 전용 엔진 — 열화상 네온 · 퀴즈 · TMI · 레이스 · 3D 카드 덱
 * ============================================================================ */
const WrappedEngine = (() => {
    const PALETTES = [
        {
            name: '열화상 네온',
            accent: '#bef264',
            accent2: '#f43f5e',
            accent3: '#38bdf8',
            auroras: [
                'radial-gradient(ellipse at 50% 8%, rgba(163,230,53,0.52) 0%, rgba(99,102,241,0.34) 26%, transparent 52%), radial-gradient(ellipse at 50% 92%, rgba(99,102,241,0.5) 0%, rgba(34,211,238,0.35) 24%, transparent 52%)',
                'radial-gradient(circle at 18% 22%, rgba(244,63,94,0.52) 0%, rgba(249,115,22,0.32) 25%, transparent 50%), radial-gradient(circle at 82% 78%, rgba(34,211,238,0.5) 0%, rgba(163,230,53,0.32) 28%, transparent 54%)',
                'radial-gradient(circle at 78% 20%, rgba(192,132,252,0.55) 0%, rgba(56,189,248,0.35) 26%, transparent 52%), radial-gradient(circle at 22% 84%, rgba(29,185,84,0.5) 0%, rgba(250,204,21,0.28) 24%, transparent 50%)',
                'radial-gradient(circle at 30% 18%, rgba(250,204,21,0.45) 0%, rgba(244,63,94,0.38) 28%, transparent 50%), radial-gradient(circle at 75% 82%, rgba(59,130,246,0.52) 0%, rgba(168,85,247,0.32) 28%, transparent 52%)',
            ],
        },
        {
            name: '사이버 펄스',
            accent: '#22d3ee',
            accent2: '#e879f9',
            accent3: '#4ade80',
            auroras: [
                'radial-gradient(circle at 25% 20%, rgba(6,182,212,0.55) 0%, transparent 50%), radial-gradient(circle at 78% 72%, rgba(217,70,239,0.52) 0%, transparent 50%), radial-gradient(circle at 45% 90%, rgba(79,70,229,0.45) 0%, transparent 48%)',
                'radial-gradient(circle at 70% 25%, rgba(236,72,153,0.52) 0%, transparent 48%), radial-gradient(circle at 20% 65%, rgba(59,130,246,0.52) 0%, transparent 50%), radial-gradient(circle at 80% 88%, rgba(16,185,129,0.48) 0%, transparent 44%)',
            ],
        },
        {
            name: '스포트라이트 골드',
            accent: '#facc15',
            accent2: '#fb7185',
            accent3: '#34d399',
            auroras: [
                'radial-gradient(circle at 50% 18%, rgba(245,158,11,0.52) 0%, transparent 50%), radial-gradient(circle at 18% 78%, rgba(225,29,72,0.5) 0%, transparent 48%), radial-gradient(circle at 82% 72%, rgba(124,58,237,0.5) 0%, transparent 48%)',
                'radial-gradient(circle at 22% 28%, rgba(251,146,60,0.5) 0%, transparent 48%), radial-gradient(circle at 78% 35%, rgba(244,63,94,0.48) 0%, transparent 46%), radial-gradient(circle at 50% 85%, rgba(16,185,129,0.48) 0%, transparent 50%)',
            ],
        },
        {
            name: '미드나잇 에메랄드',
            accent: '#1ed760',
            accent2: '#34d399',
            accent3: '#60a5fa',
            auroras: [
                'radial-gradient(circle at 25% 25%, rgba(29,185,84,0.55) 0%, transparent 52%), radial-gradient(circle at 80% 75%, rgba(14,165,233,0.5) 0%, transparent 50%), radial-gradient(circle at 50% 50%, rgba(6,78,59,0.55) 0%, transparent 58%)',
                'radial-gradient(circle at 75% 22%, rgba(16,185,129,0.52) 0%, transparent 50%), radial-gradient(circle at 25% 78%, rgba(99,102,241,0.5) 0%, transparent 50%)',
            ],
        },
        {
            name: '크림슨 웨이브',
            accent: '#fb7185',
            accent2: '#c084fc',
            accent3: '#fbbf24',
            auroras: [
                'radial-gradient(circle at 30% 25%, rgba(244,63,94,0.55) 0%, transparent 50%), radial-gradient(circle at 75% 70%, rgba(147,51,234,0.52) 0%, transparent 50%), radial-gradient(circle at 20% 85%, rgba(249,115,22,0.45) 0%, transparent 46%)',
                'radial-gradient(circle at 72% 22%, rgba(236,72,153,0.5) 0%, transparent 48%), radial-gradient(circle at 26% 72%, rgba(139,92,246,0.52) 0%, transparent 50%)',
            ],
        },
    ];

    const RACE_BAR_COLORS = [
        'from-lime-400 to-emerald-400',
        'from-cyan-400 to-sky-400',
        'from-pink-500 to-rose-400',
        'from-amber-400 to-orange-400',
        'from-violet-400 to-fuchsia-400',
        'from-indigo-400 to-blue-400',
        'from-teal-400 to-emerald-300',
        'from-orange-500 to-red-400',
        'from-yellow-400 to-lime-400',
        'from-purple-400 to-pink-400',
    ];
    const RACE_BAR_GRADIENTS = [
        'linear-gradient(90deg, #84cc16 0%, #34d399 100%)',
        'linear-gradient(90deg, #06b6d4 0%, #38bdf8 100%)',
        'linear-gradient(90deg, #ec4899 0%, #fb7185 100%)',
        'linear-gradient(90deg, #f59e0b 0%, #fb923c 100%)',
        'linear-gradient(90deg, #8b5cf6 0%, #e879f9 100%)',
        'linear-gradient(90deg, #6366f1 0%, #60a5fa 100%)',
        'linear-gradient(90deg, #14b8a6 0%, #2dd4bf 100%)',
        'linear-gradient(90deg, #f97316 0%, #ef4444 100%)',
        'linear-gradient(90deg, #eab308 0%, #a3e635 100%)',
        'linear-gradient(90deg, #a855f7 0%, #f472b6 100%)',
    ];
    const RACE_GLOW_HEX = [
        'rgba(163, 230, 53, 0.62)',
        'rgba(56, 189, 248, 0.62)',
        'rgba(244, 63, 94, 0.62)',
        'rgba(251, 191, 36, 0.62)',
        'rgba(192, 132, 252, 0.62)',
        'rgba(96, 165, 250, 0.58)',
        'rgba(45, 212, 191, 0.58)',
        'rgba(249, 115, 22, 0.58)',
        'rgba(234, 179, 8, 0.58)',
        'rgba(244, 114, 182, 0.58)',
    ];
    const RACE_ROW_HEIGHT = 40;
    const RACE_ROW_HEIGHT_COMPACT = 26;

    const localState = {
        paletteIndex: 0,
        albumDeckIndex: 0,
        artistDeckPos: 0, // 5위 -> 1위 순서 인덱스
        packOpened: false,
        flippedCards: new Set(),
        tmIndex: 0,
        tmTimer: null,
        tmAutoPaused: false,
        raceStepIndex: 0,
        raceProgress: 0,
        raceTimer: null,
        raceRaf: null,
        raceHoldTimer: null,
        racePaused: false,
        raceSpeed: 1,
        raceCommentarySeed: 0,
        sheetOpen: false,
        sheetExpandedIdx: -1,
        activeTop5TrackIdx: 0,
        activeGenreIdx: 0,
        // 퀴즈 게임 세션 상태
        trackQuizOptions: [],
        trackQuizAnswered: false,
        trackQuizPicked: -1,
        artistQuizOptions: [],
        artistQuizAnswered: false,
        artistQuizPicked: -1,
        quizScore: 0,
        quizTotal: 0,
        roastAwards: [],
    };

    function pickRand(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }

    function clearTimers() {
        if (localState.tmTimer) {
            clearInterval(localState.tmTimer);
            localState.tmTimer = null;
        }
        if (localState.raceTimer) {
            clearInterval(localState.raceTimer);
            localState.raceTimer = null;
        }
        if (localState.raceRaf) {
            cancelAnimationFrame(localState.raceRaf);
            localState.raceRaf = null;
        }
        if (localState.raceHoldTimer) {
            clearTimeout(localState.raceHoldTimer);
            localState.raceHoldTimer = null;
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

    // =========================================================================
    // 🛡️ 구 JSON 하위 호환 폴백 헬퍼 (폭주일 / 연속 무한반복 / TMI / 월별 레이스)
    // =========================================================================
    function resolveBingeDay(recap) {
        if (recap && recap.bingeDay) return recap.bingeDay;
        const bd = recap && recap.busiestDay;
        if (!bd) return null;
        const activeD = Math.max(1, Number((recap && recap.activeDays) || 1));
        const avgDaily = Number((Number((recap && recap.totalPlays) || bd.plays) / activeD).toFixed(1));
        return {
            date: bd.date || '',
            label: bd.label || '',
            plays: bd.plays || 0,
            minutes: bd.minutes || 0,
            hours: Number(((bd.minutes || 0) / 60).toFixed(1)),
            avgDailyPlays: avgDaily,
            ratioToAvg: Number(((bd.plays || 0) / Math.max(0.5, avgDaily)).toFixed(1)),
            peakHour: -1,
            peakHourPlays: 0,
            uniqueTracks: 0,
            topArtist: bd.topArtist || '',
            topTrack: bd.topTrack || '',
            topTrackPlays: 0,
            artwork: bd.artwork || '',
            previewUrl: bd.previewUrl || '',
            top3Tracks: bd.topTrack ? [{ artist: bd.topArtist || '', track: bd.topTrack, plays: 0 }] : [],
        };
    }

    function resolveRepeatStreak(recap) {
        if (recap && recap.repeatStreak && (recap.repeatStreak.consecutive || recap.repeatStreak.singleDayMax)) {
            return recap.repeatStreak;
        }
        const tracks = ((recap && recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : ((recap && recap.topTracks) || []));
        let bestSingle = null;
        tracks.forEach(t => {
            if ((t.maxDayPlays || 0) > 0 && (!bestSingle || t.maxDayPlays > bestSingle.plays)) {
                bestSingle = {
                    track: t.track,
                    artist: t.artist,
                    plays: t.maxDayPlays,
                    date: t.maxDayDate || '',
                    dateLabel: t.maxDayDate || recap.label || '',
                    artwork: t.artwork || '',
                    previewUrl: t.previewUrl || '',
                };
            }
        });
        if (!bestSingle && tracks[0]) {
            bestSingle = {
                track: tracks[0].track,
                artist: tracks[0].artist,
                plays: tracks[0].plays || 1,
                date: '',
                dateLabel: recap.label || '',
                artwork: tracks[0].artwork || '',
                previewUrl: tracks[0].previewUrl || '',
            };
        }
        const repeatRate = recap && recap.repeatRatePct !== undefined ? recap.repeatRatePct : 40;
        const uniq = Math.max(1, Number((recap && recap.uniqueTracks) || tracks.length || 1));
        return {
            consecutive: null,
            singleDayMax: bestSingle,
            repeatTracksCount: Math.max(1, Math.round(uniq * (repeatRate / 100))),
            oneHitTracksCount: Math.max(0, uniq - Math.round(uniq * (repeatRate / 100))),
        };
    }

    function resolveTmiStats(recap) {
        if (recap && recap.tmiStats) return recap.tmiStats;
        const totalPlays = Math.max(1, Number((recap && recap.totalPlays) || 1));
        const totalMins = Math.max(1, Number((recap && recap.totalMinutes) || 1));
        const activeDays = Math.max(1, Number((recap && recap.activeDays) || 1));
        const uniqueTracks = Math.max(1, Number((recap && recap.uniqueTracks) || 1));
        const hourly = (recap && Array.isArray(recap.hourly) && recap.hourly.length === 24) ? recap.hourly : Array(24).fill(0);
        const weekday = (recap && Array.isArray(recap.weekday) && recap.weekday.length === 7) ? recap.weekday : Array(7).fill(0);
        const hSum = Math.max(1, hourly.reduce((a, b) => a + (Number(b) || 0), 0));
        const wSum = Math.max(1, weekday.reduce((a, b) => a + (Number(b) || 0), 0));
        const nightPlays = (hourly[22] || 0) + (hourly[23] || 0) + hourly.slice(0, 5).reduce((a, b) => a + (Number(b) || 0), 0);
        const weekendPlays = (weekday[5] || 0) + (weekday[6] || 0);
        const avgSec = Math.max(90, Math.min(480, Math.round((totalMins * 60) / totalPlays)));
        const m = Math.floor(avgSec / 60);
        const s = avgSec % 60;
        const t1 = (recap && recap.topTracks && recap.topTracks[0]) || null;
        const top3A = (recap && recap.topArtists) ? recap.topArtists.slice(0, 3).reduce((acc, a) => acc + (a.sharePct || 0), 0) : 0;
        const repeatRate = recap && recap.repeatRatePct !== undefined ? recap.repeatRatePct : 50;
        return {
            avgPlaysPerActiveDay: Number((totalPlays / activeDays).toFixed(1)),
            avgTrackSec: avgSec,
            avgTrackLabel: `${m}분 ${String(s).padStart(2, '0')}초`,
            nightOwlPct: Math.round((nightPlays / hSum) * 100),
            weekendPct: Math.round((weekendPlays / wSum) * 100),
            oneHitTracksCount: Math.max(0, Math.round(uniqueTracks * (1 - repeatRate / 100))),
            oneHitPct: Math.max(0, Math.min(100, 100 - repeatRate)),
            topTrackSharePct: t1 ? Math.round(((t1.plays || 0) / totalPlays) * 100) : 0,
            top3ArtistsPct: Math.min(100, top3A),
            longestTrack: null,
            shortestTrack: null,
        };
    }

    function resolveMonthlyRace(recap) {
        if (recap && recap.monthlyRace && Array.isArray(recap.monthlyRace.steps) && recap.monthlyRace.steps.length >= 2) {
            return recap.monthlyRace;
        }
        const artists = (recap && recap.topArtists) || [];
        if (artists.length < 2) return null;
        const ptype = detectPeriodType(recap);
        const targetVisible = ptype === 'yearly' ? 10 : 5;
        const contenders = artists.slice(0, targetVisible).map((a, idx) => ({
            artist: a.artist,
            artwork: a.artwork || '',
            finalPlays: Math.max(1, Number(a.plays) || 1),
            finalRank: idx + 1,
            colorIdx: idx,
            topTrack: a.topTrack || '',
            previewUrl: a.previewUrl || '',
        }));
        const tm = (recap && recap.monthlyTopTracks) || [];
        const stepLabels = tm.length >= 2
            ? tm.map(x => x.label)
            : ['초반', '중반', '후반', '최종'];
        const nSteps = stepLabels.length;
        const steps = [];
        let prevLeader = null;
        let leadChanges = 0;

        let prevCum = null;
        for (let s = 0; s < nSteps; s++) {
            const prog = (s + 1) / nSteps;
            const cum = contenders.map((c, ci) => {
                const curve = Math.pow(prog, 0.75 + ((ci % 3) * 0.28));
                return s === nSteps - 1 ? c.finalPlays : Math.max(1, Math.round(c.finalPlays * curve));
            });
            const deltas = prevCum ? cum.map((v, ci) => Math.max(0, v - prevCum[ci])) : [...cum];
            prevCum = cum;
            const bestVal = Math.max(...cum);
            const bestIdx = cum.indexOf(bestVal);
            const leader = contenders[bestIdx].artist;
            if (prevLeader && leader !== prevLeader) leadChanges++;
            prevLeader = leader;
            const tmItem = tm[s] || null;
            steps.push({
                key: `fb_${s}`,
                label: stepLabels[s],
                leader,
                leaderIdx: bestIdx,
                leaderPlays: bestVal,
                topTrack: tmItem ? tmItem.track : '',
                topTrackArtist: tmItem ? tmItem.artist : '',
                cumulative: cum,
                stepPlays: deltas,
            });
        }
        return {
            unit: tm.length >= 2 ? 'month' : 'phase',
            visibleCount: Math.min(targetVisible, contenders.length),
            poolCount: contenders.length,
            contenders,
            steps,
            leadChanges,
            comebackArtist: steps[0].leader !== contenders[0].artist ? contenders[0].artist : '',
            dominantWinner: contenders[0].artist,
            dominanceSteps: steps.filter(st => st.leader === contenders[0].artist).length,
            isFallback: true,
        };
    }

    function buildWrappedRoastAwards(recap) {
        const awards = [];
        const t1 = (recap.topTracks || [])[0];
        const a1 = (recap.topArtists || [])[0];
        const binge = resolveBingeDay(recap);
        const rep = resolveRepeatStreak(recap);
        const tmi = resolveTmiStats(recap);
        const totalPlays = Math.max(1, recap.totalPlays || 1);

        if (rep.consecutive && rep.consecutive.count >= 3) {
            awards.push({
                badge: '🔂 무한루프 중독상',
                winner: `${rep.consecutive.track}`,
                sub: `${rep.consecutive.artist} · ${rep.consecutive.count}회 연속 재생`,
                comment: `${rep.consecutive.dateLabel} ${rep.consecutive.timeRange}에 다른 곡은 쳐다도 안 보고 한 곡만 ${rep.consecutive.count}연타!`,
            });
        } else if (t1) {
            const share = Math.round((t1.plays / totalPlays) * 100);
            awards.push({
                badge: pickRand(['🔁 한 곡 패기상', '💿 리플레이 파괴상', '🎧 고막 점령상']),
                winner: t1.track,
                sub: `${t1.artist} · ${t1.plays}회 (${share}%)`,
                comment: pickRand([
                    `이 노래 저작권 지분 0.01%는 본인 몫으로 인정해줘야 함`,
                    `전주 0.5초만 나와도 자동 흥얼거림 발동 (${t1.plays}회)`,
                    `이 기간 동안 이 곡에 무슨 사연이 있었던 거죠?`,
                ]),
            });
        }

        if (binge && binge.ratioToAvg >= 1.8) {
            awards.push({
                badge: '🚨 고막 과부하 폭주상',
                winner: `${binge.label} (${binge.plays}곡)`,
                sub: `평소 하루 평균의 ${binge.ratioToAvg}배 폭주`,
                comment: `하루에 ${binge.minutes}분(${binge.hours}시간) 재생! 이어폰 배터리가 비명을 질렀던 날`,
            });
        } else {
            const prevArtists = (recap.prev && recap.prev.topArtists) || [];
            const curArtists = recap.topArtists || [];
            const prevMap = new Map(prevArtists.map((a, i) => [a.artist.toLowerCase(), i + 1]));
            const newcomer = curArtists.find(a => !prevMap.has(a.artist.toLowerCase()));
            if (newcomer && recap.prev) {
                awards.push({
                    badge: pickRand(['🚀 차트 급발진상', '🔥 갑분 떡상상']),
                    winner: newcomer.artist,
                    sub: `${recap.prev.label}엔 없던 뉴페이스`,
                    comment: `지난 기간엔 없더니 갑자기 ${newcomer.plays}회 폭풍 입덕 완료!`,
                });
            } else if (a1) {
                awards.push({
                    badge: '👑 일편단심 찐팬상',
                    winner: a1.artist,
                    sub: `전체 청취의 ${a1.sharePct || 0}% 독식`,
                    comment: `플레이리스트 셔플 돌려도 열에 ${Math.max(1, Math.round((a1.sharePct || 10) / 10))}번은 이 목소리!`,
                });
            }
        }

        if (tmi.nightOwlPct >= 28) {
            awards.push({
                badge: '🦉 새벽 감성 올빼미상',
                winner: `심야 청취 ${tmi.nightOwlPct}%`,
                sub: '22시~05시 집중 재생',
                comment: '남들 다 잘 때 귀가 제일 맑아지는 진짜 밤샘 리스너',
            });
        } else if (tmi.oneHitPct >= 55) {
            awards.push({
                badge: '🌍 스쳐간 인연 수집상',
                winner: `1회 감상곡 ${tmi.oneHitPct}%`,
                sub: `${tmi.oneHitTracksCount}곡을 딱 한 번만 청취`,
                comment: '신곡 찍먹 속도만큼은 음원 사이트 MD급 탐험가!',
            });
        } else {
            awards.push({
                badge: '🎯 뚝심 있는 귀 장인상',
                winner: `TOP 3 아티스트 점유 ${tmi.top3ArtistsPct || 50}%`,
                sub: `하루 평균 ${tmi.avgPlaysPerActiveDay}곡 재생`,
                comment: '한 번 꽂힌 취향은 쉽게 흔들리지 않는 단단한 플레이리스트',
            });
        }

        return awards.slice(0, 3);
    }

    function resetSession(recap) {
        clearTimers();
        closeBottomSheet(false);
        const key = String((recap && recap.key) || 'wrapped');
        let h = 0;
        for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
        localState.paletteIndex = Math.abs(h) % PALETTES.length;
        localState.albumDeckIndex = 0;
        localState.artistDeckPos = 0;
        localState.packOpened = false;
        localState.flippedCards = new Set();
        localState.tmIndex = 0;
        localState.tmAutoPaused = false;
        localState.raceStepIndex = 0;
        localState.raceProgress = 0;
        localState.racePaused = false;
        localState.raceSpeed = 1;
        localState.activeTop5TrackIdx = 0;
        localState.activeGenreIdx = 0;

        localState.trackQuizAnswered = false;
        localState.trackQuizPicked = -1;
        localState.artistQuizAnswered = false;
        localState.artistQuizPicked = -1;
        localState.quizScore = 0;
        localState.quizTotal = 0;

        const tracks = (recap && recap.topTracks) || [];
        let tOpts = [];
        if (tracks.length >= 2) {
            tOpts = tracks.slice(0, Math.min(4, tracks.length)).map((t, i) => ({
                track: t.track,
                artist: t.artist,
                plays: t.plays,
                minutes: t.minutes,
                artwork: t.artwork,
                isAnswer: i === 0,
            }));
            for (let i = tOpts.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [tOpts[i], tOpts[j]] = [tOpts[j], tOpts[i]];
            }
        }
        localState.trackQuizOptions = tOpts;

        const artists = (recap && recap.topArtists) || [];
        let aOpts = [];
        if (artists.length >= 2) {
            aOpts = artists.slice(0, Math.min(4, artists.length)).map((a, i) => ({
                artist: a.artist,
                plays: a.plays,
                minutes: a.minutes,
                sharePct: a.sharePct,
                artwork: a.artwork,
                isAnswer: i === 0,
            }));
            for (let i = aOpts.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1));
                [aOpts[i], aOpts[j]] = [aOpts[j], aOpts[i]];
            }
        }
        localState.artistQuizOptions = aOpts;
        localState.roastAwards = recap ? buildWrappedRoastAwards(recap) : [];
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

    function isWaitingInteraction(slide) {
        if (!slide) return false;
        if (slide.kind === 'w_quiz_track' && !localState.trackQuizAnswered) return true;
        if (slide.kind === 'w_quiz_artist' && !localState.artistQuizAnswered) return true;
        return false;
    }

    function getLoveType(repeatPct) {
        const r = Number(repeatPct) || 0;
        if (r >= 68) {
            return {
                badge: '지독한 순애보',
                title: '한 곡에 올인하는 찐사랑형',
                desc: `전체 스트리밍의 ${r}%가 반복 감상! 한 번 꽂힌 사운드는 끝까지 함께하는 일편단심 리스너예요.`,
                emoji: '🔒',
            };
        }
        if (r >= 45) {
            return {
                badge: '개방적인 연애',
                title: '최애와 신곡을 오가는 밀당형',
                desc: `전체 스트리밍의 ${r}%가 반복 감상이지만 새로운 트랙과의 설렘도 절대 놓치지 않았어요.`,
                emoji: '💘',
            };
        }
        if (r >= 25) {
            return {
                badge: '자유로운 썸',
                title: '매일 새로운 사운드를 찾는 탐험형',
                desc: `반복 감상 비율 ${r}%! 다양한 장르와 트랙을 폭넓게 즐기는 열린 귀의 소유자예요.`,
                emoji: '🦋',
            };
        }
        return {
            badge: '무한한 항해자',
            title: '한 번도 같은 바다에 머물지 않는 타입',
            desc: `반복 감상 비율 ${r}%! 신곡과 새로운 아티스트를 누구보다 빠르게 발견했어요.`,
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

    function getGenrePreviewTrack(genreObj, idx, tracks) {
        if (genreObj && genreObj.sampleTrack) {
            return { artist: genreObj.sampleArtist || '', track: genreObj.sampleTrack, previewUrl: genreObj.previewUrl || '' };
        }
        return (tracks && tracks[idx % Math.max(1, tracks.length)]) || (tracks && tracks[0]) || null;
    }

    function getRaceInitialLeaderIdx(race) {
        if (!race || !Array.isArray(race.steps) || race.steps.length === 0) return 0;
        const firstActive = race.steps.find(st => Number(st.leaderPlays || 0) > 0) || race.steps[0];
        const idx = Number(firstActive.leaderIdx);
        if (Number.isInteger(idx) && idx >= 0 && idx < (race.contenders || []).length) return idx;
        return 0;
    }

    function getRaceVisibleCount(race, recap) {
        const poolLen = (race && Array.isArray(race.contenders)) ? race.contenders.length : 0;
        if (poolLen <= 0) return 0;
        const ptype = detectPeriodType(recap);
        const target = (race && Number(race.visibleCount) > 0)
            ? Number(race.visibleCount)
            : (ptype === 'yearly' ? 10 : 5);
        return Math.max(1, Math.min(target, poolLen));
    }

    function getRaceContenderTrack(race, contenderIdx, artists, tracks) {
        const contenders = (race && race.contenders) || [];
        const c = contenders[contenderIdx];
        if (!c) return getArtistTrackFallback((artists || [])[0], tracks);
        if (c.topTrack) {
            return { artist: c.artist, track: c.topTrack, previewUrl: c.previewUrl || '' };
        }
        const matchedArtist = (artists || []).find(a => (a.artist || '').toLowerCase() === (c.artist || '').toLowerCase())
            || { artist: c.artist, artwork: c.artwork, topTrack: c.topTrack || '', previewUrl: c.previewUrl || '' };
        return getArtistTrackFallback(matchedArtist, tracks);
    }

    function getRaceInitialBgmTrack(race, artists, tracks) {
        const startIdx = getRaceInitialLeaderIdx(race);
        return getRaceContenderTrack(race, startIdx, artists, tracks);
    }

    // =========================================================================
    // 🎮 2026 Spotify 랩드 슬라이드 빌더 (영상 -n0RavgoKW4 흐름 + 퀴즈·TMI·레이스)
    // =========================================================================
    function buildSlides(recap) {
        const ptype = detectPeriodType(recap);
        const tracks = (recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || []);
        const artists = recap.topArtists || [];
        const albums = recap.topAlbums || [];
        const tmItems = recap.monthlyTopTracks || [];
        const binge = resolveBingeDay(recap);
        const race = resolveMonthlyRace(recap);
        const t1 = tracks[0] || null;
        const t2 = tracks[1] || t1;
        const t3 = tracks[2] || t2;

        const slides = [];
        const push = (kind, durMs, bgmTrack, chapterKey, extra = {}) => {
            slides.push({ kind, durMs, bgmTrack: bgmTrack || t1, chapterKey: chapterKey || kind, ...extra });
        };

        // 1주 (~1분, 8~9장) — 미니 퀴즈 · TMI · 레이스 · 3D 카드
        if (ptype === 'weekly') {
            push('w_intro', 6500, t1, 'ch_open');
            push('w_time_countup', 7500, t1, 'ch_stats');
            if (tracks.length >= 2) push('w_quiz_track', 9000, t2, 'ch_q1');
            if (tracks.length > 0) push('w_top5_tracks', 9000, tracks[0], 'ch_t5', { topLimit: Math.min(10, tracks.length) });
            push('w_repeat_obsession', 8000, t1, 'ch_rep');
            push('w_tmi_lab', 8000, t2, 'ch_tmi');
            if (race) push('w_monthly_race', 18000, getRaceInitialBgmTrack(race, artists, tracks), 'ch_race');
            if (artists.length > 0) push('w_artist_card_deck', 9500, getArtistTrackFallback(artists[artists.length - 1], tracks), 'ch_adeck', { cardLimit: Math.min(3, artists.length) });
            push('w_summary', 9500, t1, 'ch_end');
            return slides;
        }

        // 1달 (~2분, 13장)
        if (ptype === 'monthly') {
            push('w_intro', 7000, t1, 'ch_open');
            push('w_time_countup', 9000, t1, 'ch_stats');
            if (recap.topGenres && recap.topGenres.length > 0) push('w_genre_jukebox', 9500, getGenrePreviewTrack(recap.topGenres[0], 0, tracks), 'ch_gen');
            push('w_love_type', 8500, t2, 'ch_love');
            if (binge) push('w_binge_alert', 9000, { artist: binge.topArtist, track: binge.topTrack, previewUrl: binge.previewUrl }, 'ch_binge');
            push('w_repeat_obsession', 9000, t1, 'ch_rep');
            push('w_tmi_lab', 9000, t2, 'ch_tmi');
            if (tracks.length >= 2) push('w_quiz_track', 9500, t2, 'ch_q1');
            if (tracks.length > 0) push('w_top5_tracks', 10500, tracks[0], 'ch_t5', { topLimit: Math.min(15, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 10000, { artist: albums[albums.length - 1].artist, track: albums[albums.length - 1].topTrack, previewUrl: albums[albums.length - 1].previewUrl }, 'ch_alb', { albumLimit: Math.min(3, albums.length) });
            push('w_roast_awards', 9500, t3, 'ch_aw');
            if (race) push('w_monthly_race', 22000, getRaceInitialBgmTrack(race, artists, tracks), 'ch_race');
            if (artists.length > 0) push('w_artist_card_deck', 11000, getArtistTrackFallback(artists[Math.min(2, artists.length - 1)], tracks), 'ch_adeck', { cardLimit: Math.min(3, artists.length) });
            push('w_summary', 10500, t1, 'ch_end');
            return slides;
        }

        // 분기 (~3분, 16장)
        if (ptype === 'quarterly') {
            push('w_intro', 8000, t1, 'ch_open');
            push('w_time_countup', 10500, t1, 'ch_stats');
            if (recap.topGenres && recap.topGenres.length > 0) push('w_genre_jukebox', 11000, getGenrePreviewTrack(recap.topGenres[0], 0, tracks), 'ch_gen');
            push('w_love_type', 10000, t2, 'ch_love');
            if (binge) push('w_binge_alert', 10500, { artist: binge.topArtist, track: binge.topTrack, previewUrl: binge.previewUrl }, 'ch_binge');
            push('w_repeat_obsession', 10500, t1, 'ch_rep');
            push('w_tmi_lab', 10500, t2, 'ch_tmi');
            if (tracks.length >= 2) push('w_quiz_track', 10500, t2, 'ch_q1');
            if (tracks[2]) push('w_track_rank', 10000, tracks[2], 'ch_t3', { rankIdx: 2 });
            if (tracks[1]) push('w_track_rank', 10000, tracks[1], 'ch_t2', { rankIdx: 1 });
            if (tracks[0]) push('w_track_reveal_1', 11500, tracks[0], 'ch_t1');
            if (tracks.length > 0) push('w_top5_tracks', 12000, tracks[0], 'ch_t5', { topLimit: Math.min(20, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 12000, { artist: albums[Math.min(2, albums.length - 1)].artist, track: albums[Math.min(2, albums.length - 1)].topTrack, previewUrl: albums[Math.min(2, albums.length - 1)].previewUrl }, 'ch_alb', { albumLimit: Math.min(3, albums.length) });
            push('w_roast_awards', 10500, t3, 'ch_aw');
            if (artists.length >= 2) push('w_quiz_artist', 10500, getArtistTrackFallback(artists[1], tracks), 'ch_q2');
            if (race) push('w_monthly_race', 27000, getRaceInitialBgmTrack(race, artists, tracks), 'ch_race');
            if (artists.length > 0) push('w_artist_pack', 9000, getArtistTrackFallback(artists[0], tracks), 'ch_apack');
            if (artists.length > 0) push('w_artist_card_deck', 14000, getArtistTrackFallback(artists[Math.min(4, artists.length - 1)], tracks), 'ch_adeck', { cardLimit: Math.min(5, artists.length) });
            push('w_summary', 11500, t1, 'ch_end');
            return slides;
        }

        // 반기 (~5분, 19~20장)
        if (ptype === 'halfyearly') {
            push('w_intro', 9500, t1, 'ch_open');
            push('w_time_countup', 12500, t1, 'ch_stats');
            if (recap.topGenres && recap.topGenres.length > 0) push('w_genre_jukebox', 13500, getGenrePreviewTrack(recap.topGenres[0], 0, tracks), 'ch_gen');
            push('w_love_type', 12000, t2, 'ch_love');
            if (binge) push('w_binge_alert', 12500, { artist: binge.topArtist, track: binge.topTrack, previewUrl: binge.previewUrl }, 'ch_binge');
            push('w_repeat_obsession', 13000, t1, 'ch_rep');
            push('w_tmi_lab', 12500, t2, 'ch_tmi');
            push('w_roast_awards', 12500, t3, 'ch_aw');
            if (tracks.length >= 2) push('w_quiz_track', 13000, t2, 'ch_q1');
            if (tracks[2]) push('w_track_rank', 12500, tracks[2], 'ch_t3', { rankIdx: 2 });
            if (tracks[1]) push('w_track_rank', 12500, tracks[1], 'ch_t2', { rankIdx: 1 });
            if (tracks[0]) push('w_track_reveal_1', 14000, tracks[0], 'ch_t1');
            if (tracks.length > 0) push('w_top5_tracks', 14500, tracks[0], 'ch_t5', { topLimit: Math.min(20, tracks.length) });
            if (albums.length > 0) push('w_album_deck', 15000, { artist: albums[Math.min(4, albums.length - 1)].artist, track: albums[Math.min(4, albums.length - 1)].topTrack, previewUrl: albums[Math.min(4, albums.length - 1)].previewUrl }, 'ch_alb', { albumLimit: Math.min(5, albums.length) });
            if (artists.length >= 2) push('w_quiz_artist', 13000, getArtistTrackFallback(artists[1], tracks), 'ch_q2');
            if (race) push('w_monthly_race', 30000, getRaceInitialBgmTrack(race, artists, tracks), 'ch_race');
            if (artists.length > 0) push('w_artist_pack', 10500, getArtistTrackFallback(artists[0], tracks), 'ch_apack');
            if (artists.length > 0) push('w_artist_card_deck', 18000, getArtistTrackFallback(artists[Math.min(4, artists.length - 1)], tracks), 'ch_adeck', { cardLimit: Math.min(5, artists.length) });
            if (artists.length > 0) push('w_artist_bubbles', 13500, getArtistTrackFallback(artists[0], tracks), 'ch_abub');
            if (tmItems.length >= 2) push('w_timemachine', Math.max(22000, tmItems.length * 3400), tmItems[0], 'ch_tm');
            push('w_summary', 14000, t1, 'ch_end');
            return slides;
        }

        // 1년 (~6분, 21장) — 2026 스포티파이 랩드 풀코스 (영상 흐름 + 퀴즈·TMI·레이스)
        push('w_intro', 10500, t1, 'ch_open');
        push('w_time_countup', 14000, t1, 'ch_stats');
        if (recap.topGenres && recap.topGenres.length > 0) push('w_genre_jukebox', 15500, getGenrePreviewTrack(recap.topGenres[0], 0, tracks), 'ch_gen');
        push('w_love_type', 13500, t2, 'ch_love');
        if (binge) push('w_binge_alert', 14000, { artist: binge.topArtist, track: binge.topTrack, previewUrl: binge.previewUrl }, 'ch_binge');
        push('w_repeat_obsession', 14500, t1, 'ch_rep');
        push('w_tmi_lab', 14000, t2, 'ch_tmi');
        push('w_roast_awards', 14000, t3, 'ch_aw');
        if (tracks.length >= 2) push('w_quiz_track', 14000, t2, 'ch_q1');
        if (tracks[2]) push('w_track_rank', 14000, tracks[2], 'ch_t3', { rankIdx: 2 });
        if (tracks[1]) push('w_track_rank', 14000, tracks[1], 'ch_t2', { rankIdx: 1 });
        if (tracks[0]) push('w_track_reveal_1', 15500, tracks[0], 'ch_t1');
        if (tracks.length > 0) push('w_top5_tracks', 16500, tracks[0], 'ch_t5', { topLimit: Math.min(20, tracks.length) });
        if (albums.length > 0) push('w_album_deck', 17500, { artist: albums[Math.min(4, albums.length - 1)].artist, track: albums[Math.min(4, albums.length - 1)].topTrack, previewUrl: albums[Math.min(4, albums.length - 1)].previewUrl }, 'ch_alb', { albumLimit: Math.min(5, albums.length) });
        if (artists.length >= 2) push('w_quiz_artist', 14000, getArtistTrackFallback(artists[1], tracks), 'ch_q2');
        if (race) push('w_monthly_race', 43000, getRaceInitialBgmTrack(race, artists, tracks), 'ch_race');
        if (artists.length > 0) push('w_artist_pack', 12000, getArtistTrackFallback(artists[0], tracks), 'ch_apack');
        if (artists.length > 0) push('w_artist_card_deck', 22000, getArtistTrackFallback(artists[Math.min(4, artists.length - 1)], tracks), 'ch_adeck', { cardLimit: Math.min(5, artists.length) });
        if (artists.length > 0) push('w_artist_bubbles', 15500, getArtistTrackFallback(artists[0], tracks), 'ch_abub');
        if (tmItems.length >= 2) push('w_timemachine', Math.max(34000, tmItems.length * 3000), tmItems[0], 'ch_tm');
        push('w_summary', 15500, t1, 'ch_end');
        return slides;
    }

    function artThumb(url, label, cls = 'w-14 h-14 rounded-xl') {
        const [c1, c2] = getGradientBySeed(label || 'wrapped');
        const ch = escapeHTML((label || '♪').charAt(0).toUpperCase());
        if (url) {
            return `<img src="${escapeHTML(url)}" alt="" class="${cls} object-cover border border-white/15 shrink-0" onerror="this.style.display='none'">`;
        }
        return `<div class="${cls} flex items-center justify-center font-black keep-white text-white text-base shrink-0 border border-white/15" style="background:linear-gradient(135deg,${c1},${c2})">${ch}</div>`;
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
                <div class="w-full h-full bg-black/80 backdrop-blur-md flex flex-col justify-end" data-story-interactive="true" id="wrapped-sheet-backdrop">
                    <div class="wrapped-bottom-sheet bg-[#121216] border-t border-white/15 rounded-t-[28px] max-h-[84%] flex flex-col overflow-hidden shadow-2xl" data-story-interactive="true">
                        <div class="px-5 pt-4 pb-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                            <div>
                                <p class="text-[10px] font-black tracking-widest text-rose-400 uppercase">TOP ${tracks.length} TRACKS</p>
                                <h4 class="text-base font-black keep-white text-white">${escapeHTML(recap.label)} 최애 곡 차트</h4>
                                <p class="text-[11px] text-slate-400 mt-0.5">곡을 탭하면 월별 추이 그래프가 펼쳐지고 30초 미리듣기가 재생됩니다</p>
                            </div>
                            <button type="button" id="btn-close-wrapped-sheet" data-story-interactive="true"
                                class="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 keep-white text-white text-xs font-black flex items-center justify-center shrink-0">✕</button>
                        </div>
                        <div class="flex-1 overflow-y-auto divide-y divide-white/5 px-3 py-1">
                            ${tracks.map((t, idx) => {
                                const isExp = localState.sheetExpandedIdx === idx;
                                const buckets = t.buckets || [];
                                const maxB = Math.max(1, ...buckets.map(b => b.plays || 0));
                                return `
                                    <div class="py-2.5 px-2">
                                        <button type="button" data-sheet-idx="${idx}" data-story-interactive="true"
                                            class="wrapped-sheet-row w-full flex items-center gap-3 text-left rounded-xl p-1.5 hover:bg-white/5 transition">
                                            <span class="w-6 text-center text-xs font-black ${idx < 3 ? 'text-rose-400' : 'text-slate-400'}">${idx + 1}</span>
                                            ${artThumb(t.artwork, t.track, 'w-11 h-11 rounded-lg')}
                                            <div class="min-w-0 flex-1">
                                                <p class="text-xs font-extrabold keep-white text-white truncate">${escapeHTML(t.track)}</p>
                                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(t.artist)}</p>
                                            </div>
                                            <div class="text-right shrink-0 flex items-center gap-2">
                                                <div>
                                                    <p class="text-xs font-black text-white">${t.plays}</p>
                                                    <p class="text-[10px] text-slate-500">${t.minutes}분</p>
                                                </div>
                                                <span class="text-xs text-slate-400">${isExp ? '∧' : '∨'}</span>
                                            </div>
                                        </button>
                                        ${isExp ? `
                                            <div class="mt-2 ml-8 mr-1 p-3 rounded-2xl bg-black/60 border border-white/10 space-y-2.5">
                                                <div class="flex items-center justify-between text-[10px] text-slate-300 font-bold">
                                                    <span>${t.maxDayPlays ? `🔥 하루 최다 ${t.maxDayPlays}회 (${t.maxDayDate || ''})` : `총 ${t.plays}회 재생`}</span>
                                                    <span>${t.longestStreakDays >= 2 ? `연속 ${t.longestStreakDays}일` : `${t.minutes}분`}</span>
                                                </div>
                                                ${buckets.length > 0 ? `
                                                    <div class="flex items-end gap-1.5 h-20 pt-3">
                                                        ${buckets.map(b => {
                                                            const hPct = Math.max(10, Math.round(((b.plays || 0) / maxB) * 100));
                                                            const isPeak = b.plays === maxB && b.plays > 0;
                                                            return `
                                                                <div class="flex-1 flex flex-col items-center justify-end gap-1 h-full">
                                                                    ${b.plays > 0 ? `<span class="text-[9px] font-black ${isPeak ? 'text-rose-300' : 'text-slate-400'}">${b.plays}</span>` : ''}
                                                                    <div class="w-full rounded-full ${b.plays > 0 ? (isPeak ? 'bg-gradient-to-t from-rose-500 to-pink-400 shadow-[0_0_10px_rgba(244,63,94,0.6)]' : 'bg-rose-400/55') : 'bg-white/10'}" style="height:${b.plays > 0 ? hPct : 8}%"></div>
                                                                    <span class="text-[9px] ${isPeak ? 'text-rose-300 font-black' : 'text-slate-400 font-bold'}">${escapeHTML(b.label)}</span>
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
            { p: 0.0, text: '좋아요' },
            { p: 0.32, text: '대단해요' },
            { p: 0.65, text: '최고예요' },
            { p: 0.90, text: '굉장하네요' },
        ];
        const duration = 1950;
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

    function hasKoreanBatchim(word) {
        const cleaned = String(word || '').replace(/[\s"'`~!?.,()\[\]{}<>:;·—-]+$/g, '').trim();
        if (!cleaned) return false;
        const ch = cleaned.charAt(cleaned.length - 1);
        const code = ch.charCodeAt(0);
        if (code >= 0xAC00 && code <= 0xD7A3) return (code - 0xAC00) % 28 !== 0;
        if (ch >= '0' && ch <= '9') return '013678'.includes(ch);
        const low = ch.toLowerCase();
        if ('lmnr'.includes(low)) return true;
        if ('aeiouywszfxvhj'.includes(low)) return false;
        if ('tpkbdgc'.includes(low) && cleaned.length >= 2) {
            const prev = cleaned.charAt(cleaned.length - 2).toLowerCase();
            return 'aeiou'.includes(prev);
        }
        return false;
    }

    function josa(word, pair) {
        const [withB, withoutB] = String(pair || '이/가').split('/');
        return `${word}${hasKoreanBatchim(word) ? withB : withoutB}`;
    }

    function computeRaceStepContext(race, stepIdx, visibleCount = 5) {
        const steps = (race && race.steps) || [];
        const contenders = (race && race.contenders) || [];
        const safeIdx = Math.max(0, Math.min(steps.length - 1, stepIdx));
        const vis = Math.max(1, Math.min(visibleCount || 5, contenders.length || 1));

        const getRanked = (si) => {
            const st = steps[si] || {};
            return contenders.map((c, idx) => ({
                idx,
                artist: c.artist,
                finalPlays: c.finalPlays || 0,
                val: Number((st.cumulative && st.cumulative[idx]) || 0),
                delta: Number((st.stepPlays && st.stepPlays[idx]) || 0),
            })).sort((a, b) => b.val - a.val || b.finalPlays - a.finalPlays || a.idx - b.idx);
        };

        const step0Ranked = getRanked(0);
        const step0VisibleIdx = new Set(
            step0Ranked.slice(0, vis).filter(r => r.val > 0).map(r => r.idx)
        );

        const curRanked = getRanked(safeIdx);
        const curLeader = curRanked[0] && curRanked[0].val > 0 ? curRanked[0].idx : null;
        const startedOutsideVisible = curLeader !== null && safeIdx > 0 && !step0VisibleIdx.has(curLeader);

        let leadStreak = 0;
        if (curLeader !== null) {
            for (let i = safeIdx; i >= 0; i--) {
                const r = getRanked(i);
                if (r[0] && r[0].val > 0 && r[0].idx === curLeader) leadStreak++;
                else break;
            }
        }

        let wasFormerLeader = false;
        if (curLeader !== null && safeIdx >= 2) {
            let sawOtherAfter = false;
            for (let i = safeIdx - 1; i >= 0; i--) {
                const r = getRanked(i);
                const li = r[0] && r[0].val > 0 ? r[0].idx : null;
                if (li === null) continue;
                if (li !== curLeader) {
                    sawOtherAfter = true;
                } else if (sawOtherAfter) {
                    wasFormerLeader = true;
                    break;
                }
            }
        }

        let prevLeaderIdx = null;
        let biggestJump = null;
        let newPodiumEntry = null;
        let newChartEntry = null;

        if (safeIdx > 0) {
            const prevRanked = getRanked(safeIdx - 1);
            if (prevRanked[0] && prevRanked[0].val > 0) prevLeaderIdx = prevRanked[0].idx;
            const prevPos = new Map();
            const prevValMap = new Map();
            prevRanked.forEach((r, rank) => {
                prevPos.set(r.idx, rank);
                prevValMap.set(r.idx, r.val);
            });

            curRanked.forEach((r, rank) => {
                if (r.val <= 0 || rank >= vis) return;
                const oldRank = prevPos.get(r.idx);
                const oldVal = prevValMap.get(r.idx) || 0;
                const wasInChart = oldRank !== undefined && oldRank < vis && oldVal > 0;

                // Top 3(포디움) 신규 진입 감지
                if (rank <= 2 && rank > 0 && (oldRank === undefined || oldRank >= 3 || oldVal <= 0)) {
                    if (!newPodiumEntry || rank < newPodiumEntry.toRank - 1 || (rank === newPodiumEntry.toRank - 1 && r.delta > newPodiumEntry.delta)) {
                        newPodiumEntry = {
                            idx: r.idx,
                            artist: r.artist,
                            fromRank: oldVal > 0 && oldRank !== undefined ? oldRank + 1 : 0,
                            toRank: rank + 1,
                            delta: r.delta,
                            val: r.val,
                        };
                    }
                }

                // B안: 순위권 밖(바닥)에서 Top visibleCount 신규 진입 감지
                if (!wasInChart) {
                    if (!newChartEntry || rank < newChartEntry.toRank - 1 || (rank === newChartEntry.toRank - 1 && r.delta > newChartEntry.delta)) {
                        newChartEntry = {
                            idx: r.idx,
                            artist: r.artist,
                            toRank: rank + 1,
                            delta: r.delta,
                            val: r.val,
                            fromZero: oldVal <= 0,
                        };
                    }
                }

                // 2계단+ 급상승 (10명 모드에서는 상위권 진입/도약을 우선)
                if (oldRank !== undefined && oldVal > 0) {
                    const jump = oldRank - rank;
                    const maxTrackRank = vis > 5 ? 6 : vis;
                    if (jump >= 2 && (rank < maxTrackRank || jump >= 4)) {
                        if (!biggestJump || jump > biggestJump.jump || (jump === biggestJump.jump && r.delta > biggestJump.delta)) {
                            biggestJump = { idx: r.idx, artist: r.artist, fromRank: oldRank + 1, toRank: rank + 1, jump, delta: r.delta };
                        }
                    }
                }
            });
        }

        const curStep = steps[safeIdx] || {};
        const totalStepDelta = (curStep.stepPlays || []).reduce((acc, v) => acc + (Number(v) || 0), 0);

        return {
            leadStreak,
            wasFormerLeader,
            prevLeaderIdx,
            biggestJump,
            totalStepDelta,
            startedOutsideVisible,
            newPodiumEntry,
            newChartEntry,
        };
    }

    function pickRaceTemplate(narrator, cat, templates, stepIdx) {
        if (!Array.isArray(templates) || templates.length === 0) return '';
        if (templates.length === 1) return templates[0];
        const seed = narrator ? (narrator.seed || 0) : (localState.raceCommentarySeed || 0);
        let catHash = 0;
        for (let i = 0; i < cat.length; i++) catHash = ((catHash << 5) - catHash + cat.charCodeAt(i)) | 0;
        let idx = Math.abs(seed * 131 + stepIdx * 37 + catHash) % templates.length;
        if (narrator && narrator.lastByCat && narrator.lastByCat[cat] === idx) {
            idx = (idx + 1) % templates.length;
        }
        if (narrator && narrator.lastByCat) narrator.lastByCat[cat] = idx;
        return templates[idx];
    }

    function pickOvertakeAlertBadge(narrator, stepIdx, isReclaim, isBigSurge, isDarkhorse = false) {
        if (isDarkhorse) {
            return pickRaceTemplate(narrator, 'badge_darkhorse', ['🚀 바닥→1위!', '💥 다크호스 1위!', '👑 기적의 역전!'], stepIdx);
        }
        if (isReclaim) {
            return pickRaceTemplate(narrator, 'badge_reclaim', ['👑 왕좌 탈환!', '🔥 재역전!', '⚡ 되치기 성공!'], stepIdx);
        }
        if (isBigSurge) {
            return pickRaceTemplate(narrator, 'badge_surge', ['🚀 폭주 역전!', '🔥 추월 완료!', '💥 급발진 역전!'], stepIdx);
        }
        return pickRaceTemplate(narrator, 'badge_overtake', ['🔥 선두 교체!', '⚡ 대역전!', '👑 새 1위 등장!'], stepIdx);
    }

    function buildRaceCommentaryWithPriority(race, stepIdx, rankedRows, prevStepLeaderIdx, isFinish, recapLabel, narrator = null, visibleCount = 5) {
        const st = race.steps[stepIdx] || race.steps[0];
        if (!st || !rankedRows || rankedRows.length === 0) {
            return { text: '레이스 데이터를 불러오는 중...', priority: 1 };
        }

        const totalSteps = race.steps.length;
        const first = rankedRows[0];
        const second = rankedRows[1] || null;
        const firstVal = Math.round(first.val);
        const secondVal = second ? Math.round(second.val) : 0;
        const gap = Math.max(0, firstVal - secondVal);
        const stepDeltas = st.stepPlays || [];
        const firstDelta = Number(stepDeltas[first.idx] || 0);
        const secondDelta = second ? Number(stepDeltas[second.idx] || 0) : 0;
        const lbl = st.label || '';
        const periodTag = recapLabel ? `${recapLabel} ` : '';
        const fName = first.artist;
        const sName = second ? second.artist : '';

        const ctx = computeRaceStepContext(race, stepIdx, visibleCount);
        const effPrevLeader = prevStepLeaderIdx !== null && prevStepLeaderIdx !== undefined
            ? prevStepLeaderIdx
            : ctx.prevLeaderIdx;

        let topMover = first;
        let topMoverDelta = firstDelta;
        rankedRows.slice(0, Math.max(5, visibleCount)).forEach(r => {
            const d = Number(stepDeltas[r.idx] || 0);
            if (d > topMoverDelta) {
                topMoverDelta = d;
                topMover = r;
            }
        });

        const pick = (cat, list) => pickRaceTemplate(narrator, cat, list, stepIdx);
        const ret = (text, priority) => ({ text, priority });

        // 1. 최종 결승 (최우선 priority 3)
        if (isFinish) {
            if ((race.darkhorseWinner || ctx.startedOutsideVisible) && totalSteps >= 3) {
                return ret(pick('finish_darkhorse', [
                    `🏁 바닥에서 정상까지! 초반 차트 밖이었던 ${fName}, 끝내 ${firstVal}회로 ${periodTag}기적의 우승!`,
                    `🏁 전설의 언더독 서사! 순위권 밖에서 출발한 ${josa(fName, '이/가')} ${firstVal}회로 왕좌를 집어삼켰다!`,
                    `🏁 화면 아래를 뚫고 나와 1위까지! ${fName}, ${firstVal}회로 ${periodTag}최고의 반전 우승!`,
                    `🏁 0곡에서 시작해 챔피언 등극! ${fName}의 미친 역주행이 ${firstVal}회로 완성됩니다!`,
                    `🏁 아무도 예상 못 한 다크호스 우승! ${josa(fName, '이/가')} 바닥부터 뚫고 올라와 ${firstVal}회 1위!`,
                ]), 3);
            }
            if (race.comebackArtist && race.comebackArtist === fName) {
                return ret(pick('finish_comeback', [
                    `🏁 대역전 드라마! ${fName}, 끝내 판을 뒤집고 ${firstVal}회로 ${periodTag}우승!`,
                    `🏁 각본 없는 역전극! ${josa(fName, '이/가')} ${firstVal}회로 ${periodTag}최종 왕좌 등극!`,
                    `🏁 뒤집기 한판승! ${fName}, 짜릿한 역전 끝에 ${firstVal}회 챔피언!`,
                    `🏁 마지막에 웃은 건 ${fName}! 대역전 레이스 끝 ${firstVal}회 우승!`,
                    `🏁 이래서 끝까지 봐야 합니다! ${fName} ${firstVal}회로 극적 1위 피니시!`,
                ]), 3);
            }
            if (second && gap <= Math.max(2, Math.round(firstVal * 0.08))) {
                return ret(pick('finish_photo', [
                    `🏁 포토피니시! ${fName}(${firstVal}회), ${josa(sName, '을/를')} 단 ${gap}회 차로 제치고 우승!`,
                    `🏁 코끝 차이 신승! ${fName}, ${sName}과 혈투 끝 ${gap}회 차 1위!`,
                    `🏁 사진 판독급 결승! ${josa(fName, '이/가')} ${gap}회 차로 ${periodTag}챔피언 등극!`,
                    `🏁 숨 막히는 결승선! ${fName}(${firstVal}회), ${sName}의 추격을 간발의 차로 뿌리쳤다!`,
                    `🏁 단 ${gap}회 차 초박빙 우승! ${fName}, 심장 쫄깃한 1위 확정!`,
                ]), 3);
            }
            if (Number(race.leadChanges || 0) === 0 && totalSteps >= 3) {
                return ret(pick('finish_wire', [
                    `🏁 퍼펙트 우승! ${fName}, 출발부터 결승까지 단 한 번도 1위를 안 내줬다 (${firstVal}회)!`,
                    `🏁 와이어 투 와이어! ${josa(fName, '이/가')} 처음부터 끝까지 완벽 지배 (${firstVal}회)!`,
                    `🏁 이견 없는 절대 1강! ${fName}, 무패 독주로 ${periodTag}왕좌 확정!`,
                    `🏁 시작도 끝도 ${fName}! ${firstVal}회 압도적 페이스메이커 우승!`,
                    `🏁 왕관에 주인이 따로 있었네요! ${fName} ${firstVal}회 완전 제패!`,
                ]), 3);
            }
            if (second && gap >= Math.max(10, Math.round(firstVal * 0.25))) {
                return ret(pick('finish_blowout', [
                    `🏁 압도적 피니시! ${fName}(${firstVal}회), 2위를 ${gap}회 차로 따돌리고 우승!`,
                    `🏁 독주 끝 세리머니! ${josa(fName, '이/가')} ${gap}회 차 여유로운 ${periodTag}1위!`,
                    `🏁 넘사벽 클래스를 증명! ${fName}, ${firstVal}회로 당당히 우승 트로피 접수!`,
                    `🏁 결승선에선 혼자 뛰었습니다! ${fName} ${firstVal}회 대승!`,
                ]), 3);
            }
            return ret(pick('finish_normal', [
                `🏁 최종 결승! ${fName}, ${firstVal}회로 ${periodTag}1위 등극!`,
                `🏁 체커기 통과! ${periodTag}최고의 플레이리스트 지배자는 ${fName}(${firstVal}회)!`,
                `🏁 레이스 종료! ${josa(fName, '이/가')} ${firstVal}회로 영광의 1위 차지!`,
                `🏁 박수 쏟아지는 결승선! ${fName} ${firstVal}회로 왕좌 안착!`,
                `🏁 대장정의 마침표! ${fName}(${firstVal}회), ${periodTag}최종 챔피언!`,
            ]), 3);
        }

        // 2. 출발선 (첫 구간, priority 3)
        if (stepIdx === 0) {
            if (firstVal <= 0) {
                return ret(pick('start_quiet', [
                    `${lbl}: 아직 고요한 출발선… 귀가 풀리는 순간 폭주가 시작됩니다!`,
                    `${lbl}: 조용한 예열 구간! 첫 1위 포문은 누가 열까요?`,
                    `${lbl}: 출발 신호 대기 중! 곧 플레이리스트 시동이 걸립니다!`,
                    `${lbl}: 아직 탐색전 단계… 슬슬 첫 곡이 울려 퍼질 시간!`,
                ]), 3);
            }
            if (second && secondVal > 0 && gap <= Math.max(2, Math.round(firstVal * 0.15))) {
                return ret(pick('start_close', [
                    `${lbl}: 시작부터 불꽃 튀네요! ${fName}(${firstVal}회) vs ${sName}(${secondVal}회) 팽팽한 출발!`,
                    `${lbl}: 1코너부터 어깨싸움! ${fName}·${sName} 단 ${gap}회 차 신경전!`,
                    `${lbl}: 초반부터 박빙 승부! ${fName}과 ${sName}, 누가 먼저 치고 나갈까요?`,
                    `${lbl}: 몸풀기 따윈 없다! ${fName}(${firstVal}회)·${sName}(${secondVal}회) 동시 급발진!`,
                    `${lbl}: 출발선부터 땀나는 접전! ${fName}과 ${sName}의 선두 쟁탈전 개막!`,
                ]), 3);
            }
            return ret(pick('start_lead', [
                `${lbl}: 출발 총성과 동시에 ${fName} ${firstVal}회! 시원하게 기선 제압!`,
                `${lbl}: 스타팅 블록 뚫고 튀어나온 ${fName}(${firstVal}회), 첫 선두 접수!`,
                `${lbl}: 초반 풀악셀! ${josa(fName, '이/가')} ${firstVal}회로 가장 먼저 치고 나갑니다!`,
                `${lbl}: 1라운드 주인공은 ${fName}! ${firstVal}회로 깔끔한 리드 출발!`,
                `${lbl}: 기분 좋은 스타트! ${fName} ${firstVal}회로 선두 자리 선점!`,
            ]), 3);
        }

        // 3. 선두 역전 / 바닥→1위 다크호스 역전 / 왕좌 탈환 (최우선 priority 3)
        if (effPrevLeader !== null && effPrevLeader !== first.idx && firstVal > 0) {
            const prevObj = (race.contenders || [])[effPrevLeader];
            const prevName = prevObj ? prevObj.artist : '기존 1위';

            if (ctx.startedOutsideVisible && !ctx.wasFormerLeader) {
                return ret(pick('overtake_darkhorse', [
                    `🚀 ${lbl} 바닥에서 1위까지! 초반 차트 밖이던 ${fName}, 끝내 ${josa(prevName, '을/를')} 꺾고 선두 등극!`,
                    `💥 ${lbl} 미친 역주행 완성! 순위권 밖에서 치고 올라온 ${fName}, 1위 왕좌까지 뺏어냅니다!`,
                    `👑 ${lbl} 다크호스의 반란! ${josa(fName, '이/가')} 바닥부터 뚫고 올라와 ${prevName} 제압!`,
                    `🔥 ${lbl} 이게 실화인가요? 뒤늦게 합류한 ${fName}, ${firstVal}회로 단숨에 1위 접수!`,
                    `⚡ ${lbl} 언더독 대반전! ${fName}, ${josa(prevName, '을/를')} 끌어내리며 정상 등극!`,
                ]), 3);
            }
            if (ctx.wasFormerLeader) {
                return ret(pick('overtake_reclaim', [
                    `👑 ${lbl} 왕의 귀환! ${fName}, 뺏겼던 1위 자리를 ${prevName}에게서 바로 되찾습니다!`,
                    `🔥 ${lbl} 재역전 성공! ${fName}, "내 자리 돌려줘!" 외치며 선두 탈환!`,
                    `⚡ ${lbl} 짜릿한 되치기! ${josa(fName, '이/가')} ${josa(prevName, '을/를')} 다시 제치고 1위 복귀!`,
                    `👑 ${lbl} 왕좌 회수 완료! ${fName}, 잠깐 비웠던 1위석에 다시 착석!`,
                    `🔥 ${lbl} 반격의 서막! ${fName}, ${firstDelta > 0 ? `+${firstDelta}회로 ` : ''}선두 재탈환!`,
                ]), 3);
            }
            if (firstDelta >= 3) {
                return ret(pick('overtake_surge', [
                    `🔥 ${lbl} 대역전! ${fName}, +${firstDelta}회 터보 부스터로 ${josa(prevName, '을/를')} 단숨에 추월!`,
                    `🚀 ${lbl} 추월 차선 풀악셀! ${fName} +${firstDelta}회 폭주로 1위 자리 싹쓸이!`,
                    `💥 ${lbl} 판이 뒤집혔습니다! ${fName}, +${firstDelta}회 몰아치며 ${prevName} 제압!`,
                    `🔥 ${lbl} 미친 가속력! ${fName}(+${firstDelta}회), ${josa(prevName, '을/를')} 뒤로 보내며 선두 등극!`,
                    `⚡ ${lbl} 고막 점령 완료! ${fName}, +${firstDelta}회 폭풍 재생으로 단번에 1위!`,
                    `🔥 ${lbl} 역전 홈런! ${fName} +${firstDelta}회 화력 폭발하며 왕좌 교체!`,
                ]), 3);
            }
            if (gap <= 2) {
                return ret(pick('overtake_narrow', [
                    `⚡ ${lbl} 코끝 역전! ${fName}, ${josa(prevName, '을/를')} ${gap === 0 ? '동률 끝' : `단 ${gap}회 차로`} 스치듯 추월!`,
                    `🔥 ${lbl} "잠깐만요~" ${fName}, ${prevName} 옆을 아슬아슬하게 빠져나가 1위!`,
                    `💥 ${lbl} 간발의 차 선두 교체! ${josa(fName, '이/가')} ${josa(prevName, '을/를')} 제치고 선두로!`,
                    `⚡ ${lbl} 살얼음판 역전극! ${fName}, 숨 막히는 접전 끝 1위 탈취!`,
                    `🔥 ${lbl} 1위 자리 주인 변경! ${fName}, ${prevName} 코앞에서 추월 성공!`,
                ]), 3);
            }
            return ret(pick('overtake_normal', [
                `🔥 ${lbl} 선두 교체! ${fName}, ${josa(prevName, '을/를')} 제치고 새로운 1위로 도약!`,
                `⚡ ${lbl} 역전극 발생! ${josa(fName, '이/가')} ${firstDelta > 0 ? `+${firstDelta}회 추가하며 ` : ''}선두 탈환!`,
                `💥 ${lbl} 흐름이 바뀌었습니다! ${fName}, ${prevName} 넘고 1위 안착!`,
                `🔥 ${lbl} 새 리더 탄생! ${fName}(${firstVal}회), 정상을 밟습니다!`,
                `⚡ ${lbl} 기세 등등! ${fName}, ${prevName} 끌어내리고 선두 자리 접수!`,
            ]), 3);
        }

        // 3.5. 최종 구간 결승선 직전 스퍼트 (마지막 날 진행 중, 종료 직전 끊김 방지, priority 2)
        if (totalSteps >= 3 && stepIdx === totalSteps - 1 && firstVal > 0) {
            if (second && secondVal > 0 && gap <= Math.max(2, Math.round(firstVal * 0.10))) {
                return ret(pick('final_sprint_close', [
                    `🏁 ${lbl} 결승선 눈앞! ${fName}(${firstVal}회) vs ${sName}(${secondVal}회) 최후의 사진 판독 승부!`,
                    `⚡ ${lbl} 마지막 직선 코스! 단 ${gap}회 차, 우승 트로피의 주인이 곧 결정됩니다!`,
                    `🔥 ${lbl} 숨 막히는 결승선 진입! ${fName}과 ${sName}, 끝까지 방심 불가!`,
                ]), 2);
            }
            return ret(pick('final_sprint_lead', [
                `🏁 ${lbl} 결승선 진입! ${fName}(${firstVal}회), 최종 우승 확정까지 단 한 걸음!`,
                `👑 ${lbl} 마지막 직선 질주! ${josa(fName, '이/가')} 우승 세리머니를 준비합니다!`,
                `🏁 ${lbl} 피니시 라인 눈앞! ${fName}(${firstVal}회)의 대장정이 곧 완성됩니다!`,
            ]), 2);
        }

        // 4. 파이널 랩 (결승 바로 직전 구간, priority 2)
        if (totalSteps >= 4 && stepIdx === totalSteps - 2 && firstVal > 0) {
            if (second && secondVal > 0 && gap <= Math.max(3, Math.round(firstVal * 0.14))) {
                return ret(pick('final_lap_close', [
                    `🔔 ${lbl} 파이널 랩! ${fName} vs ${sName} 단 ${gap}회 차, 마지막 코너 혈투!`,
                    `⚡ ${lbl} 결승선 코앞! ${fName}과 ${sName}, 마지막 한 곡이 우승을 가른다!`,
                    `🔔 ${lbl} 최종 코너 진입! ${gap}회 차 초박빙, 손에 땀을 쥐는 막판 승부!`,
                    `🔥 ${lbl} 이제 단 한 구간! ${sName}의 막판 뒤집기냐, ${fName}의 버티기냐!`,
                    `⚡ ${lbl} 결승 직전 대접전! ${fName}(${firstVal}회)·${sName}(${secondVal}회), 끝까지 모른다!`,
                ]), 2);
            }
            return ret(pick('final_lap_lead', [
                `🔔 ${lbl} 파이널 랩! ${fName}, ${second ? `${gap}회 차 리드로 ` : ''}우승 9부 능선 돌파!`,
                `👑 ${lbl} 결승선 바로 앞! ${fName}(${firstVal}회), 우승 트로피에 손이 닿았습니다!`,
                `🔔 ${lbl} 마지막 코너! ${fName}, 여유롭게 1위 굳히기 들어갑니다!`,
                `👑 ${lbl} 막판 스퍼트! ${josa(fName, '이/가')} 흔들림 없이 결승선으로 질주!`,
                `🔔 ${lbl} 이변은 없을까요? ${fName} ${firstVal}회로 우승 카운트다운!`,
            ]), 2);
        }

        // 5. 초접전 (1·2위 턱밑 추격, priority 2)
        if (second && firstVal > 0 && secondVal > 0 && gap <= Math.max(2, Math.round(firstVal * 0.10))) {
            if (secondDelta > firstDelta && secondDelta > 0) {
                return ret(pick('close_chasing', [
                    `⚡ ${lbl} 백미러 경고! ${sName} +${secondDelta}회 맹추격, 선두와 단 ${gap}회 차!`,
                    `🔥 ${lbl} 역전 초읽기! ${sName}(+${secondDelta}회), ${fName} 등 뒤까지 바짝 붙었다!`,
                    `⚡ ${lbl} 1위 자리 흔들립니다! ${sName} +${secondDelta}회 질주로 ${gap}회 차 압박!`,
                    `🚨 ${lbl} 추격전 점화! ${sName}의 맹공에 ${fName} 식은땀 흐르는 중!`,
                    `⚡ ${lbl} 숨소리까지 들린다! ${sName} +${secondDelta}회 추격, 단 ${gap}회 차!`,
                    `🔥 ${lbl} 드래프트 탔습니다! ${sName}, ${fName} 꼬리를 물고 추월 각 재는 중!`,
                ]), 2);
            }
            return ret(pick('close_deadlock', [
                `⚡ ${lbl} 초접전! ${fName} vs ${sName}, 단 ${gap}회 차 숨 막히는 1위 싸움!`,
                `🔥 ${lbl} 한 치도 양보 없다! ${fName}(${firstVal}회)·${sName}(${secondVal}회) 팽팽한 줄다리기!`,
                `⚡ ${lbl} 단 ${gap}회 차! 플레이 버튼 한 번에 순위가 바뀔 판!`,
                `💥 ${lbl} 진흙탕 명승부! ${fName}과 ${sName}, 나란히 1위 자리 사투 중!`,
                `⚡ ${lbl} 시소게임 지속! ${fName} 간신히 선두 유지, ${sName} 턱밑 대기!`,
                `🔥 ${lbl} 눈 뗄 수 없는 1·2위전! ${fName} vs ${sName}, 격차는 고작 ${gap}회!`,
            ]), 2);
        }

        // 6. Top 3 포디움 신규 진입 (priority 2)
        if (ctx.newPodiumEntry && ctx.newPodiumEntry.delta >= 2) {
            const pe = ctx.newPodiumEntry;
            return ret(pick('podium_entry', [
                `🥉 ${lbl} 포디움 입성! ${pe.artist}, ${pe.fromRank ? `${pe.fromRank}위에서 ` : ''}단숨에 TOP 3(${pe.toRank}위) 진입!`,
                `🔥 ${lbl} 시상대 뚫었다! ${josa(pe.artist, '이/가')} +${pe.delta}회로 ${pe.toRank}위 안착!`,
                `⚡ ${lbl} 상위권 판도 변화! ${pe.artist}, 메달권(${pe.toRank}위)으로 치고 올라옵니다!`,
                `🚀 ${lbl} 이제 1위도 보인다! ${pe.artist} +${pe.delta}회로 포디움(${pe.toRank}위) 진입!`,
                `✨ ${lbl} TOP 3 합류! ${pe.artist}(${pe.val}회), 선두권 사정거리에 들어왔습니다!`,
            ]), 2);
        }

        // 7. B안 차트 신규 진입 (바닥 뚫고 Top 10 / Top 5 첫 입성, priority 2)
        if (ctx.newChartEntry && ctx.newChartEntry.delta >= 2) {
            const ce = ctx.newChartEntry;
            return ret(pick('chart_entry', [
                `🆕 ${lbl} 차트 신규 진입! ${ce.artist}, 바닥을 뚫고 TOP ${visibleCount}(${ce.toRank}위) 입성!`,
                `🚪 ${lbl} 새 얼굴 등장! ${josa(ce.artist, '이/가')} +${ce.delta}회로 차트 문을 활짝 열었습니다!`,
                `✨ ${lbl} 차트인 성공! ${ce.artist}, ${ce.fromZero ? '첫 청취부터 ' : ''}기세 좋게 ${ce.toRank}위 합류!`,
                `🚀 ${lbl} 화면 아래서 불쑥! ${ce.artist}(+${ce.delta}회) TOP ${visibleCount} 레이스 합류!`,
                `🆕 ${lbl} 다크호스 참전! ${ce.artist}, ${ce.toRank}위로 순위표에 이름 새깁니다!`,
                `🔥 ${lbl} 갑분 차트인! ${josa(ce.artist, '이/가')} +${ce.delta}회로 TOP ${visibleCount} 진입 완료!`,
            ]), 2);
        }

        // 8. 중하위권 다크호스 2계단+ 수직 급상승 (priority 1)
        if (ctx.biggestJump && ctx.biggestJump.idx !== first.idx && ctx.biggestJump.delta >= 2) {
            const bj = ctx.biggestJump;
            return ret(pick('rank_jump', [
                `🚀 ${lbl} 다크호스 출현! ${bj.artist}, ${bj.fromRank}위→${bj.toRank}위 수직 급상승 (+${bj.delta}회)!`,
                `⚡ ${lbl} 로켓 달았나요? ${bj.artist} ${bj.jump}계단 점프하며 ${bj.toRank}위 안착!`,
                `🔥 ${lbl} 밑에서 무섭게 올라옵니다! ${bj.artist} ${bj.fromRank}위→${bj.toRank}위 폭풍 질주!`,
                `🚀 ${lbl} 반란의 시작! ${josa(bj.artist, '이/가')} +${bj.delta}회로 단숨에 ${bj.toRank}위 진입!`,
                `⚡ ${lbl} 순위표 흔드는 ${bj.artist}! ${bj.fromRank}위에서 ${bj.toRank}위로 단숨에 도약!`,
            ]), 1);
        }

        // 9. 추격자 구간 폭주 (priority 1)
        if (topMover.idx !== first.idx && topMoverDelta >= Math.max(4, firstDelta + 2)) {
            return ret(pick('darkhorse_surge', [
                `🚀 ${lbl} 구간 폭주! ${topMover.artist} +${topMoverDelta}회 급발진, 선두 ${fName} 정조준!`,
                `🔥 ${lbl} 갑자기 꽂혔나 봅니다! ${topMover.artist} +${topMoverDelta}회 몰아듣기 시전!`,
                `🚀 ${lbl} 이번 구간 MVP는 ${topMover.artist}(+${topMoverDelta}회)! 무서운 추격 개시!`,
                `⚡ ${lbl} 뒤에서 엔진 굉음! ${topMover.artist} +${topMoverDelta}회로 판 흔들기 돌입!`,
                `🔥 ${lbl} ${topMover.artist} 화력 폭발(+${topMoverDelta}회)! 선두 ${fName} 긴장해야겠는데요?`,
            ]), 1);
        }

        // 10. 압도적 격차 단독 질주 (priority 1)
        if (firstDelta > 0 && second && gap >= Math.max(8, Math.round(firstVal * 0.25))) {
            return ret(pick('solo_run', [
                `👑 ${lbl}: ${fName} +${firstDelta}회 추가! 2위와 ${gap}회 차 나 홀로 질주 중!`,
                `👑 ${lbl}: 뒤가 안 보입니다! ${fName}, ${gap}회 차로 추격자들 시야에서 소멸!`,
                `🔥 ${lbl}: 고막 독재자 ${fName}(+${firstDelta}회)! 2위와 무려 ${gap}회 격차!`,
                `👑 ${lbl}: ${fName} 독주 체제 굳히기! 오늘도 +${firstDelta}회 여유롭게 적립!`,
                `🚀 ${lbl}: 혼자 다른 리그 뛰는 ${fName}! ${firstVal}회로 압도적 1위 순항!`,
                `👑 ${lbl}: ${josa(sName, '이/가')} 망원경으로 봐야 할 거리! ${fName} ${gap}회 차 선두!`,
            ]), 1);
        }

        // 11. 3구간 이상 연속 장기 집권 (priority 1)
        if (ctx.leadStreak >= 3 && firstDelta > 0) {
            return ret(pick('streak_defense', [
                `👑 ${lbl}: ${fName} ${ctx.leadStreak}구간 연속 1위! 왕좌에 본드 발랐나요? (+${firstDelta}회)`,
                `🛡️ ${lbl}: 철벽 방어! ${fName}, ${ctx.leadStreak}연속 선두 장기 집권 이어갑니다!`,
                `👑 ${lbl}: ${fName} 전성시대! ${ctx.leadStreak}구간째 1위 굳건히 수성 (+${firstDelta}회)!`,
                `🔥 ${lbl}: 누가 이 독주를 막을까? ${fName} ${ctx.leadStreak}연속 1위 질주 (${firstVal}회)!`,
                `👑 ${lbl}: 변함없는 최애 파워! ${fName}, ${ctx.leadStreak}구간 연속 정상 독식!`,
                `🛡️ ${lbl}: 흔들리지 않는 편안함~ ${fName} +${firstDelta}회 보태며 ${ctx.leadStreak}연속 선두!`,
            ]), 1);
        }

        // 12. 일반 선두 수성 (priority 1)
        if (firstDelta > 0) {
            return ret(pick('steady_lead', [
                `${lbl}: ${fName} +${firstDelta}회 차곡차곡 적립하며 선두 수성 (${firstVal}회)!`,
                `${lbl}: 페이스가 안 떨어집니다! ${fName} +${firstDelta}회 추가, 1위 굳히기!`,
                `${lbl}: 오늘도 플레이리스트 단골은 ${fName}! +${firstDelta}회로 깔끔한 방어!`,
                `${lbl}: ${fName}, 추격 틈을 안 주네요! +${firstDelta}회 보태며 ${firstVal}회 도달!`,
                `${lbl}: 꾸준함이 무기! ${fName} +${firstDelta}회 추가하며 선두 자리 사수!`,
                `${lbl}: 역시 믿고 듣는 ${fName}! +${firstDelta}회로 안정적인 1위 레이스!`,
            ]), 1);
        }

        // 13. 소강 상태 / 숨 고르기 구간 (priority 1)
        if (ctx.totalStepDelta === 0) {
            return ret(pick('quiet_hold', [
                `${lbl}: 잠시 숨 고르기 구간! ${fName} ${firstVal}회로 평온하게 선두 유지`,
                `${lbl}: 태풍 전야 같은 고요함… 순위 변동 없이 ${fName} 1위 유지 중`,
                `${lbl}: 다들 잠깐 휴식 중? ${fName}(${firstVal}회) 여유롭게 왕좌 수성`,
                `${lbl}: 다음 스퍼트를 위한 충전 타임! ${fName} 1위 자리 그대로 유지`,
                `${lbl}: 순위표 잠시 멈춤! ${fName} ${firstVal}회로 선두 유지 중`,
            ]), 1);
        }

        return ret(pick('hold_lead', [
            `${lbl}: ${fName} 쉬어가는 사이에도 1위 사수 (${firstVal}회)!`,
            `${lbl}: 쌓아둔 점수 덕분에 든든! ${fName} ${firstVal}회로 선두 유지 중`,
            `${lbl}: ${fName}(${firstVal}회), 추가 득점 없이도 1위 자리 방어 성공!`,
            `${lbl}: 뒤에서 조금씩 쫓아오지만 아직은 ${fName} 천하 (${firstVal}회)!`,
            `${lbl}: ${fName}, 여유 있게 선두 유지 중 (${firstVal}회)`,
        ]), 1);
    }

    function buildRaceCommentary(race, stepIdx, rankedRows, prevStepLeaderIdx, isFinish, recapLabel, narrator = null, visibleCount = 5) {
        return buildRaceCommentaryWithPriority(race, stepIdx, rankedRows, prevStepLeaderIdx, isFinish, recapLabel, narrator, visibleCount).text;
    }

    function renderRaceBarsHTML(race, visibleCount = 5, rowHeight = RACE_ROW_HEIGHT, isCompact = false) {
        const contenders = race.contenders || [];
        const step0 = (race.steps && race.steps[0]) || { cumulative: [] };
        const initialOrder = contenders.map((c, idx) => ({
            ...c,
            idx,
            val: Number((step0.cumulative && step0.cumulative[idx]) || 0),
        })).sort((a, b) => b.val - a.val || b.finalPlays - a.finalPlays || a.idx - b.idx);

        const rankOfIdx = new Map();
        initialOrder.forEach((r, rank) => rankOfIdx.set(r.idx, rank));
        const maxVal = Math.max(0, initialOrder[0] ? initialOrder[0].val : 0);
        const safeMax = Math.max(1, maxVal);
        const allZero = maxVal <= 0;
        const offY = visibleCount * rowHeight + 10;

        const rowPadCls = isCompact ? 'px-1 py-[1px]' : 'px-1 py-0.5';
        const textCls = isCompact ? 'text-[10px] leading-none mb-[2px]' : 'text-[11px] leading-none mb-1';
        const barHCls = isCompact ? 'h-[10px]' : 'h-[16px]';
        const avatarSzCls = isCompact ? 'w-[10px] h-[10px]' : 'w-[14px] h-[14px]';
        const avatarTxtCls = isCompact ? 'text-[6px]' : 'text-[8px]';
        const rankWCls = isCompact ? 'w-4' : 'w-4';

        return contenders.map((c, idx) => {
            const rank = rankOfIdx.get(idx) ?? idx;
            const val = Number((step0.cumulative && step0.cumulative[idx]) || 0);
            const isVisible = rank < visibleCount && (val > 0 || allZero);
            const pct = val > 0 ? Math.max(isCompact ? 10 : 14, Math.min(100, (val / safeMax) * 100)) : 10;
            const cIdx = (c.colorIdx !== undefined ? c.colorIdx : idx) % RACE_BAR_GRADIENTS.length;
            const gradCss = RACE_BAR_GRADIENTS[cIdx];
            const glow = RACE_GLOW_HEX[cIdx];
            const isLead = rank === 0 && val > 0;
            const shadowCss = isLead ? ('0 0 ' + (isCompact ? '10px ' : '14px ') + glow) : 'none';
            const [gc1, gc2] = getGradientBySeed(c.artist || 'artist');
            const initialCh = escapeHTML((c.artist || '♪').charAt(0).toUpperCase());
            const imgTag = c.artwork
                ? `<img src="${escapeHTML(c.artwork)}" alt="" class="absolute inset-0 w-full h-full object-cover" onerror="this.remove()">`
                : '';
            const yPos = isVisible ? (rank * rowHeight) : offY;
            const opVal = isVisible ? (val > 0 ? 1 : 0.45) : 0;

            return `
                <div class="wrapped-race-lane ${rowPadCls} rounded-xl cursor-pointer hover:bg-white/[0.04]"
                    data-race-cid="${idx}" data-story-interactive="true"
                    style="height:${rowHeight}px; transform:translateY(${yPos}px); z-index:${isVisible ? (visibleCount - rank) : 0}; opacity:${opVal}; pointer-events:${isVisible ? 'auto' : 'none'};">
                    <div class="flex items-center justify-between gap-2.5 ${textCls}">
                        <div class="flex items-center gap-1 min-w-0 flex-1 overflow-hidden pr-1">
                            <span data-role="rank" class="${rankWCls} text-center font-black shrink-0 ${isLead ? 'text-amber-300' : 'text-slate-400'}">${isLead ? '👑' : (rank + 1)}</span>
                            <span class="min-w-0 font-extrabold keep-white text-white truncate">${escapeHTML(c.artist)}</span>
                            <span data-role="status" class="hidden px-1 py-[1px] rounded-full text-[8px] font-black shrink-0"></span>
                        </div>
                        <div class="flex items-center gap-1.5 shrink-0 pl-0.5">
                            <span data-role="delta" class="hidden text-[8px] font-black text-emerald-300"></span>
                            <span data-role="count" class="font-black tabular-nums ${isLead ? 'text-lime-300' : 'text-slate-200'}">${val}회</span>
                        </div>
                    </div>
                    <div class="relative w-full ${barHCls} rounded-full bg-white/[0.11] border border-white/[0.12] overflow-hidden">
                        <div data-role="bar" class="wrapped-race-trail relative h-full rounded-full"
                            style="width:${pct.toFixed(2)}%; background:${gradCss}; box-shadow:${shadowCss};">
                            <div class="wrapped-race-sheen"></div>
                            <div class="wrapped-race-avatar absolute right-[1px] top-1/2 -translate-y-1/2 ${avatarSzCls} rounded-full overflow-hidden ${isCompact ? 'ring-1' : 'ring-2'} ${isLead ? 'ring-white' : 'ring-black/70'} flex items-center justify-center shrink-0"
                                style="background:linear-gradient(135deg,${gc1},${gc2});">
                                <span class="${avatarTxtCls} font-black keep-white text-white">${initialCh}</span>
                                ${imgTag}
                            </div>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    }

    function renderRaceXAxisHTML(race) {
        const steps = (race && race.steps) || [];
        if (steps.length < 2) return '';
        const lastIdx = steps.length - 1;
        // 화면 폭에 맞춰 3~5개 대표 시간 눈금 자동 선택
        const tickSet = new Set([0, lastIdx]);
        if (steps.length <= 5) {
            for (let i = 0; i <= lastIdx; i++) tickSet.add(i);
        } else {
            tickSet.add(Math.round(lastIdx * 0.25));
            tickSet.add(Math.round(lastIdx * 0.5));
            tickSet.add(Math.round(lastIdx * 0.75));
        }
        const ticks = Array.from(tickSet).sort((a, b) => a - b);

        return `
            <div class="w-full min-w-0 pt-1 px-1 space-y-1 select-none" data-story-interactive="true">
                <div id="wrapped-race-xaxis" data-story-interactive="true"
                    class="relative w-full h-5 flex items-center cursor-pointer touch-none">
                    <div class="w-full h-[4px] rounded-full bg-white/15 overflow-hidden">
                        <div id="wrapped-race-fill" class="h-full rounded-full"
                            style="width:0%; background:linear-gradient(90deg,#38bdf8 0%,#bef264 100%);"></div>
                    </div>
                    ${steps.map((_, si) => {
                        const leftPct = (si / lastIdx) * 100;
                        return `<span class="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[2px] h-2 bg-white/30 rounded-full" style="left:${leftPct.toFixed(2)}%;"></span>`;
                    }).join('')}
                    <div id="wrapped-race-cursor" class="wrapped-xaxis-cursor pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-lime-300 ring-2 ring-white"
                        style="left:0%;"></div>
                </div>
                <div class="relative w-full h-3.5 text-[9px] font-bold text-slate-400">
                    ${ticks.map((ti) => {
                        const leftPct = (ti / lastIdx) * 100;
                        const st = steps[ti];
                        const txt = (st && (st.shortLabel || st.label)) || '';
                        const alignCls = ti === 0 ? 'translate-x-0 text-left' : (ti === lastIdx ? '-translate-x-full text-right' : '-translate-x-1/2 text-center');
                        return `<span class="absolute top-0 whitespace-nowrap ${alignCls}" style="left:${leftPct.toFixed(2)}%;">${escapeHTML(txt)}</span>`;
                    }).join('')}
                </div>
            </div>
        `;
    }

    function renderSlide(recap, slide, slideIdx, totalSlides) {
        clearTimers();
        closeBottomSheet(false);

        const pal = getPalette();
        const auroraBg = pal.auroras[slideIdx % pal.auroras.length];
        const stage = document.getElementById('story-stage');
        if (!stage) return;

        stage.className = 'relative flex-1 w-full min-w-0 min-h-0 overflow-hidden select-none cursor-pointer bg-[#05060a]';
        stage.style.background = '#05060a';
        stage.scrollLeft = 0;
        stage.scrollTop = 0;

        const tracks = (recap.topTracks20 && recap.topTracks20.length > 0) ? recap.topTracks20 : (recap.topTracks || []);
        const artists = recap.topArtists || [];
        const albums = recap.topAlbums || [];
        const tmItems = recap.monthlyTopTracks || [];
        const user = getActiveUsername() || '리스너';

        let bodyHTML = '';
        let extraBgHTML = '';

        if (slide.kind === 'w_intro') {
            const ptype = detectPeriodType(recap);
            const tagMap = { weekly: 'WEEKLY WRAPPED', monthly: 'MONTHLY WRAPPED', quarterly: 'QUARTERLY WRAPPED', halfyearly: 'HALF-YEAR WRAPPED', yearly: 'YEARLY WRAPPED' };
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-7 text-center gap-5 wrapped-zoom-in">
                    <span class="wrapped-neon-badge px-4 py-1 rounded-full text-[11px] font-black tracking-[0.22em]">✨ ${tagMap[ptype] || 'MUSIC WRAPPED'}</span>
                    <div class="space-y-2">
                        <p class="text-lg font-black" style="color:${pal.accent3};">${escapeHTML(user)} 님, 준비됐나요?</p>
                        <h2 class="text-5xl font-black keep-white text-white tracking-tight leading-none">${escapeHTML(recap.label)}</h2>
                        <p class="text-xs font-bold text-slate-300">${escapeHTML(recap.subLabel || '')}</p>
                    </div>
                    <div class="flex items-center justify-center -space-x-3 pt-1">
                        ${tracks.slice(0, 4).map((t, i) => `
                            <div class="rounded-2xl overflow-hidden shadow-2xl ring-2 ring-black" style="transform: rotate(${(i - 1.5) * 6}deg)">
                                ${artThumb(t.artwork, t.track, 'w-16 h-16 rounded-2xl')}
                            </div>
                        `).join('')}
                    </div>
                    <div class="wrapped-glass rounded-2xl px-5 py-3.5 max-w-xs w-full space-y-1 border border-lime-400/30">
                        <p class="text-sm font-black keep-white text-white">퀴즈 · 폭주 TMI · 레이스 · 3D 카드 팩</p>
                        <p class="text-[11px] text-slate-300">총 ${totalSlides}스테이지 · 스포티파이 랩드 에디션</p>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_time_countup') {
            const hours = (Number(recap.totalMinutes || 0) / 60).toFixed(1);
            const daysEq = (Number(recap.totalMinutes || 0) / 1440).toFixed(1);
            const tmi = resolveTmiStats(recap);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <p id="wrapped-min-stage" class="text-xl font-black tracking-wide" style="color:${pal.accent};">좋아요</p>
                    <div class="space-y-1.5">
                        <p class="text-6xl sm:text-7xl font-black tracking-tight leading-none" style="color:${pal.accent};text-shadow:0 0 36px ${pal.accent}55;">
                            <span id="wrapped-min-count">0</span>
                        </p>
                        <p class="text-sm font-extrabold keep-white text-white">총 청취 시간(분)</p>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 w-full max-w-xs grid grid-cols-3 gap-2">
                        <div class="bg-white/5 rounded-2xl p-2.5">
                            <p class="text-[10px] font-bold text-slate-400">시간 환산</p>
                            <p class="text-base font-black keep-white text-white mt-0.5">${hours}h</p>
                        </div>
                        <div class="bg-white/5 rounded-2xl p-2.5">
                            <p class="text-[10px] font-bold text-slate-400">꼬박 환산</p>
                            <p class="text-base font-black text-cyan-300 mt-0.5">${daysEq}일</p>
                        </div>
                        <div class="bg-white/5 rounded-2xl p-2.5">
                            <p class="text-[10px] font-bold text-slate-400">일평균</p>
                            <p class="text-base font-black text-amber-300 mt-0.5">${tmi.avgPlaysPerActiveDay}곡</p>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_genre_jukebox') {
            const gs = (recap.topGenres || []).slice(0, 5);
            const actIdx = Math.min(localState.activeGenreIdx || 0, Math.max(0, gs.length - 1));
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-lime-300">TOP GENRES JUKEBOX</p>
                        <h3 class="text-2xl font-black keep-white text-white">나의 최애 장르</h3>
                        <p class="text-[11px] text-slate-300">장르를 탭하면 대표 트랙 미리듣기가 바로 전환됩니다</p>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 divide-y divide-white/10" data-story-interactive="true">
                        ${gs.map((g, i) => {
                            const isAct = i === actIdx;
                            const sample = getGenrePreviewTrack(g, i, tracks);
                            return `
                                <button type="button" data-wgenre-idx="${i}" data-story-interactive="true"
                                    class="wrapped-genre-btn w-full py-3 px-2 flex items-center justify-between gap-3 text-left transition rounded-xl ${isAct ? 'bg-white/10' : 'hover:bg-white/5'}">
                                    <div class="flex items-center gap-3 min-w-0">
                                        <span class="w-5 text-sm font-black ${isAct ? 'text-lime-300' : 'text-slate-400'}">${i + 1}</span>
                                        <div class="min-w-0">
                                            <p class="text-lg font-black truncate ${isAct ? 'keep-white text-white' : 'text-slate-300'}">${escapeHTML(g.genre)}</p>
                                            <p class="text-[10px] ${isAct ? 'text-lime-300 font-bold' : 'text-slate-400'} truncate">
                                                ${isAct && sample ? `♪ ${escapeHTML(sample.track)} (${g.pct}%)` : `점유율 ${g.pct}% · 탭해서 미리듣기`}
                                            </p>
                                        </div>
                                    </div>
                                    <span class="w-8 h-8 rounded-full flex items-center justify-center text-xs font-black shrink-0 ${isAct ? 'bg-lime-300 text-black' : 'bg-white/10 text-rose-300'}">
                                        ${isAct ? 'ılı' : '▶'}
                                    </span>
                                </button>
                            `;
                        }).join('')}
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
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-cyan-300">나의 음악 연애 상태</p>
                        <h3 class="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-pink-300 to-lime-300">${escapeHTML(lt.badge)}</h3>
                    </div>
                    <div class="wrapped-heart-lock w-32 h-32 rounded-[32px] wrapped-holo-foil border-2 border-white/30 flex items-center justify-center text-6xl shadow-2xl">
                        ${lt.emoji}
                    </div>
                    <div class="wrapped-glass rounded-3xl p-5 w-full max-w-xs space-y-3 border border-pink-400/30">
                        <p class="text-base font-black keep-white text-white">${escapeHTML(lt.title)}</p>
                        <div class="space-y-1.5">
                            <div class="flex justify-between text-[11px] font-bold">
                                <span class="text-slate-400">반복 스트리밍 비율</span>
                                <span class="text-lime-300 font-black" data-countup="${repeatPct}" data-suffix="%">0%</span>
                            </div>
                            <div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                                <div class="h-full rounded-full bg-gradient-to-r from-pink-500 via-amber-400 to-lime-300" style="width:${repeatPct}%"></div>
                            </div>
                        </div>
                        <p class="text-xs text-slate-300 leading-relaxed">${escapeHTML(lt.desc)}</p>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_binge_alert') {
            const b = resolveBingeDay(recap);
            const gaugePct = Math.min(100, Math.max(25, Math.round((b.ratioToAvg / 5) * 100)));
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <div class="space-y-1">
                        <span class="px-3.5 py-1 rounded-full bg-rose-500 keep-white text-white text-[10px] font-black tracking-widest animate-pulse">🚨 BINGE LISTENING ALERT</span>
                        <h3 class="text-2xl font-black keep-white text-white">음악 폭주 경보 발령일!</h3>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-5 w-full max-w-xs space-y-3.5 border border-rose-400/45 shadow-[0_0_35px_rgba(244,63,94,0.22)]">
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-black text-rose-300">${escapeHTML(b.label)}</span>
                            <span class="px-2.5 py-0.5 rounded-full bg-rose-500/25 text-rose-200 text-[11px] font-black">평소의 ${b.ratioToAvg}배 ⚡</span>
                        </div>
                        <div>
                            <p class="text-5xl font-black keep-white text-white leading-none" data-countup="${b.plays}" data-suffix="곡">0곡</p>
                            <p class="text-xs font-bold text-slate-300 mt-1.5">총 ${b.minutes}분 (${b.hours}시간)${b.peakHour >= 0 ? ` · ${formatHourKR(b.peakHour)}에 ${b.peakHourPlays}곡 집중` : ''}</p>
                        </div>
                        <div class="space-y-1 text-left">
                            <div class="flex justify-between text-[10px] font-bold text-slate-400">
                                <span>일평균 ${b.avgDailyPlays}곡</span>
                                <span class="text-rose-300">폭주 지수 MAX</span>
                            </div>
                            <div class="w-full h-2.5 rounded-full bg-white/10 overflow-hidden">
                                <div class="h-full rounded-full bg-gradient-to-r from-amber-400 via-orange-500 to-rose-500" style="width:${gaugePct}%"></div>
                            </div>
                        </div>
                        <div class="flex items-center gap-3 bg-white/5 rounded-2xl p-2.5 text-left">
                            ${artThumb(b.artwork, b.topTrack, 'w-12 h-12 rounded-xl')}
                            <div class="min-w-0 flex-1">
                                <p class="text-[10px] font-black text-amber-300">폭주의 주범 트랙</p>
                                <p class="text-xs font-black keep-white text-white truncate">${escapeHTML(b.topTrack)}</p>
                                <p class="text-[11px] text-slate-400 truncate">${escapeHTML(b.topArtist)}${b.topTrackPlays ? ` · ${b.topTrackPlays}회` : ''}</p>
                            </div>
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_repeat_obsession') {
            const rep = resolveRepeatStreak(recap);
            const c = rep.consecutive;
            const s = rep.singleDayMax;
            const mainItem = c || s || tracks[0];
            const tier = c && c.count >= 8 ? '🔥 SSR급 무한루프 장인'
                : (c && c.count >= 4 ? '⚡ 한 곡 집중 파고들기' : '🔁 단골 애청곡 보유자');
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-fuchsia-400">ENDLESS LOOP DETECTOR</p>
                        <h3 class="text-2xl font-black keep-white text-white">${c ? '연속 무한반복 신기록!' : '최고의 집중 반복 트랙'}</h3>
                    </div>
                    ${mainItem ? `
                        <div class="wrapped-glass rounded-3xl p-5 w-full max-w-xs space-y-3.5 border border-fuchsia-400/40">
                            <span class="inline-block px-3 py-1 rounded-full bg-fuchsia-500/20 text-fuchsia-200 text-[11px] font-black">${tier}</span>
                            <div class="flex items-center gap-3 bg-white/5 rounded-2xl p-3 text-left">
                                ${artThumb(mainItem.artwork, mainItem.track, 'w-14 h-14 rounded-xl')}
                                <div class="min-w-0 flex-1">
                                    <p class="text-sm font-black keep-white text-white line-clamp-2">${escapeHTML(mainItem.track)}</p>
                                    <p class="text-[11px] text-slate-300 truncate">${escapeHTML(mainItem.artist)}</p>
                                </div>
                            </div>
                            ${c ? `
                                <div class="bg-gradient-to-r from-fuchsia-500/20 to-cyan-500/20 border border-fuchsia-400/30 rounded-2xl p-3.5">
                                    <p class="text-[11px] font-bold text-fuchsia-200">다른 곡 없이 연달아</p>
                                    <p class="text-4xl font-black keep-white text-white mt-0.5"><span data-countup="${c.count}">0</span><span class="text-lg text-fuchsia-300 ml-1">회 연속 재생</span></p>
                                    <p class="text-[11px] text-slate-300 mt-1">${escapeHTML(c.dateLabel)} · ${escapeHTML(c.timeRange)} (${c.totalMinutes}분)</p>
                                </div>
                            ` : `
                                <div class="bg-gradient-to-r from-fuchsia-500/20 to-cyan-500/20 border border-fuchsia-400/30 rounded-2xl p-3.5">
                                    <p class="text-[11px] font-bold text-fuchsia-200">하루 최다 반복 기록</p>
                                    <p class="text-4xl font-black keep-white text-white mt-0.5"><span data-countup="${s.plays}">0</span><span class="text-lg text-fuchsia-300 ml-1">회 집중 재생</span></p>
                                    <p class="text-[11px] text-slate-300 mt-1">${escapeHTML(s.dateLabel)}</p>
                                </div>
                            `}
                            <div class="grid grid-cols-2 gap-2 text-xs">
                                <div class="bg-white/5 rounded-xl py-2 px-2">
                                    <p class="text-[10px] text-slate-400">2회+ 재방문 곡</p>
                                    <p class="font-black text-emerald-300">${(rep.repeatTracksCount || 0).toLocaleString()}곡</p>
                                </div>
                                <div class="bg-white/5 rounded-xl py-2 px-2">
                                    <p class="text-[10px] text-slate-400">1회 찍먹 곡</p>
                                    <p class="font-black text-cyan-300">${(rep.oneHitTracksCount || 0).toLocaleString()}곡</p>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_tmi_lab') {
            const tmi = resolveTmiStats(recap);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 wrapped-zoom-in">
                    <div class="text-center space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-cyan-400">LISTENING TMI LAB</p>
                        <h3 class="text-2xl font-black keep-white text-white">🧪 쓸데없이 정밀한 청취 TMI</h3>
                    </div>
                    <div class="grid grid-cols-2 gap-2.5">
                        <div class="wrapped-glass rounded-2xl p-3.5 text-left space-y-1">
                            <p class="text-[10px] font-bold text-cyan-300">⏱️ 평균 곡 길이</p>
                            <p class="text-xl font-black keep-white text-white">${escapeHTML(tmi.avgTrackLabel)}</p>
                            <p class="text-[10px] text-slate-400">하루 평균 ${tmi.avgPlaysPerActiveDay}곡</p>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-3.5 text-left space-y-1">
                            <p class="text-[10px] font-bold text-amber-300">🦉 심야 올빼미력</p>
                            <p class="text-xl font-black keep-white text-white">${tmi.nightOwlPct}%</p>
                            <p class="text-[10px] text-slate-400">주말 비중 ${tmi.weekendPct}%</p>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-3.5 text-left space-y-1">
                            <p class="text-[10px] font-bold text-pink-300">🎯 1회 스쳐간 곡</p>
                            <p class="text-xl font-black keep-white text-white">${tmi.oneHitPct}%</p>
                            <p class="text-[10px] text-slate-400">고유 ${(recap.uniqueTracks || 0).toLocaleString()}곡 중</p>
                        </div>
                        <div class="wrapped-glass rounded-2xl p-3.5 text-left space-y-1">
                            <p class="text-[10px] font-bold text-emerald-300">👑 TOP3 집중도</p>
                            <p class="text-xl font-black keep-white text-white">${tmi.top3ArtistsPct}%</p>
                            <p class="text-[10px] text-slate-400">아티스트 편애 지수</p>
                        </div>
                    </div>
                    ${tmi.longestTrack || tmi.shortestTrack ? `
                        <div class="wrapped-glass rounded-2xl p-3.5 space-y-2 text-left border border-cyan-400/25">
                            ${tmi.longestTrack ? `
                                <div class="flex items-center justify-between gap-2 text-xs">
                                    <span class="text-slate-300 truncate"><strong class="text-emerald-300">최장곡</strong> ${escapeHTML(tmi.longestTrack.track)}</span>
                                    <span class="font-black keep-white text-white shrink-0">${escapeHTML(tmi.longestTrack.durationLabel)}</span>
                                </div>
                            ` : ''}
                            ${tmi.shortestTrack ? `
                                <div class="flex items-center justify-between gap-2 text-xs">
                                    <span class="text-slate-300 truncate"><strong class="text-pink-300">최단곡</strong> ${escapeHTML(tmi.shortestTrack.track)}</span>
                                    <span class="font-black keep-white text-white shrink-0">${escapeHTML(tmi.shortestTrack.durationLabel)}</span>
                                </div>
                            ` : ''}
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_roast_awards') {
            const awards = localState.roastAwards && localState.roastAwards.length > 0
                ? localState.roastAwards
                : buildWrappedRoastAwards(recap);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3 wrapped-zoom-in">
                    <div class="text-center space-y-0.5">
                        <p class="text-[10px] font-black tracking-[0.2em] text-amber-300">FACT CHECK AWARDS</p>
                        <h3 class="text-xl font-black keep-white text-white">🏆 ${escapeHTML(recap.label)} 팩트폭격 어워즈</h3>
                    </div>
                    <div class="space-y-2.5">
                        ${awards.map(aw => `
                            <div class="wrapped-glass rounded-2xl p-3.5 text-left space-y-1 border border-white/15">
                                <span class="inline-block px-2.5 py-0.5 rounded-full bg-amber-400 text-black text-[10px] font-black">${escapeHTML(aw.badge)}</span>
                                <p class="text-sm font-black keep-white text-white truncate">${escapeHTML(aw.winner)}</p>
                                <p class="text-[11px] font-bold text-slate-400 truncate">${escapeHTML(aw.sub)}</p>
                                <p class="text-[11px] font-semibold text-emerald-200 bg-emerald-500/10 border border-emerald-400/20 rounded-xl px-2.5 py-1.5 mt-1 leading-snug">${escapeHTML(aw.comment)}</p>
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_quiz_track') {
            const opts = localState.trackQuizOptions || [];
            const answered = localState.trackQuizAnswered;
            const picked = localState.trackQuizPicked;
            const isCorrect = answered && opts[picked] && opts[picked].isAnswer;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 text-center wrapped-zoom-in">
                    <div class="space-y-1">
                        <span class="px-3.5 py-1 rounded-full bg-lime-300 text-black text-[10px] font-black tracking-widest">🎯 ROUND 1 · TRACK QUIZ</span>
                        <h3 class="text-2xl font-black keep-white text-white">${escapeHTML(recap.label)} 1위곡을 맞혀라!</h3>
                        <p class="text-xs font-bold ${answered ? (isCorrect ? 'text-lime-300' : 'text-rose-300') : 'text-slate-300'}">
                            ${answered
                                ? (isCorrect ? '🎉 정답! 역시 손가락과 귀가 정확히 기억하네요 (+1점)' : '😜 땡! 마음속 1위랑 실제 데이터는 달랐네요!')
                                : '보기 중 가장 많이 재생한 진짜 1위를 골라보세요'}
                        </p>
                    </div>
                    <div class="space-y-2.5" data-story-interactive="true">
                        ${opts.map((opt, oi) => {
                            let cls = 'wrapped-glass border border-white/20 hover:border-lime-300/60 keep-white text-white';
                            let badge = `<span class="text-[11px] font-black text-slate-400">${String.fromCharCode(65 + oi)}</span>`;
                            if (answered) {
                                if (opt.isAnswer) {
                                    cls = 'bg-lime-300 text-black border-2 border-white scale-[1.02] shadow-[0_0_24px_rgba(190,242,100,0.5)]';
                                    badge = `<span class="text-xs font-black">👑 ${opt.plays}회</span>`;
                                } else if (oi === picked) {
                                    cls = 'bg-rose-500/25 border-2 border-rose-400 text-rose-100';
                                    badge = `<span class="text-xs font-black">✕ ${opt.plays}회</span>`;
                                } else {
                                    cls = 'bg-white/5 border border-white/10 text-slate-400 opacity-65';
                                    badge = `<span class="text-[11px] font-bold">${opt.plays}회</span>`;
                                }
                            }
                            return `
                                <button type="button" data-wq-track="${oi}" data-story-interactive="true"
                                    class="wrapped-quiz-track-opt w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left transition active:scale-[0.98] ${cls}">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        ${artThumb(opt.artwork, opt.track, 'w-10 h-10 rounded-xl')}
                                        <div class="min-w-0">
                                            <p class="text-xs font-black truncate">${escapeHTML(opt.track)}</p>
                                            <p class="text-[11px] opacity-75 truncate">${escapeHTML(opt.artist)}</p>
                                        </div>
                                    </div>
                                    <div class="shrink-0">${badge}</div>
                                </button>
                            `;
                        }).join('')}
                    </div>
                    ${answered ? `
                        <div class="pt-1">
                            <button type="button" id="btn-wq-track-next" data-story-interactive="true"
                                class="px-5 py-2.5 rounded-full bg-white text-black hover:bg-lime-300 text-xs font-black shadow-xl active:scale-95 transition">
                                순위 공개 보기 →
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_track_rank' || slide.kind === 'w_track_reveal_1') {
            const rankIdx = slide.kind === 'w_track_reveal_1' ? 0 : (slide.rankIdx || 0);
            const tr = tracks[rankIdx] || tracks[0];
            const isNo1 = rankIdx === 0;
            const gridArts = tracks.slice(0, 9);
            const insightLine = tr.maxDayPlays >= 3
                ? `이 곡을 하루 만에 ${tr.maxDayPlays}번이나 재생하셨네요. 정말 취향 저격이었나 봐요.`
                : (tr.longestStreakDays >= 2
                    ? `이 곡을 연속 ${tr.longestStreakDays}일이나 재생하셨네요. 일상에 완전히 스며들었군요.`
                    : `총 ${tr.plays}회 (${tr.minutes}분) 동안 귀를 사로잡았어요.`);
            bodyHTML = `
                <div class="pointer-events-none absolute inset-0 grid grid-cols-3 gap-1.5 p-2 opacity-20 scale-105">
                    ${gridArts.map(g => `<div class="rounded-xl overflow-hidden">${artThumb(g.artwork, g.track, 'w-full h-full rounded-xl')}</div>`).join('')}
                </div>
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <span class="px-4 py-1 rounded-full ${isNo1 ? 'bg-lime-300 text-black' : 'bg-white/15 keep-white text-white border border-white/20'} text-xs font-black tracking-wider">
                        ${isNo1 ? '👑 나의 최애 곡 1위' : `${rankIdx + 1}위`}
                    </span>
                    <div class="wrapped-glass rounded-3xl p-4 w-full max-w-[285px] space-y-3 border ${isNo1 ? 'border-lime-300/55 shadow-[0_0_40px_rgba(190,242,100,0.28)]' : 'border-white/15'}">
                        <div class="w-full aspect-square rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(tr.artwork, tr.track, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-0.5">
                            <p class="text-xl font-black keep-white text-white leading-snug line-clamp-2">${escapeHTML(tr.track)}</p>
                            <p class="text-xs font-bold text-slate-300 truncate">${escapeHTML(tr.artist)}</p>
                        </div>
                        <div class="flex items-center justify-center gap-2 text-xs font-black">
                            <span class="px-2.5 py-1 rounded-full bg-lime-400/20 text-lime-300">${tr.plays}회 재생</span>
                            <span class="px-2.5 py-1 rounded-full bg-white/10 text-slate-200">${tr.minutes}분</span>
                        </div>
                        <p class="text-[11px] font-semibold text-rose-200 bg-rose-500/15 border border-rose-400/25 rounded-xl px-3 py-1.5 leading-snug">${escapeHTML(insightLine)}</p>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_top5_tracks') {
            const top5 = tracks.slice(0, 5);
            const actIdx = Math.min(localState.activeTop5TrackIdx || 0, Math.max(0, top5.length - 1));
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3.5 wrapped-zoom-in">
                    <div class="text-center space-y-0.5">
                        <p class="text-[10px] font-black tracking-[0.2em] text-rose-300">YOUR TOP SONGS</p>
                        <h3 class="text-2xl font-black keep-white text-white">나의 최애 곡 TOP 5</h3>
                        <p class="text-[11px] text-slate-300">곡을 탭하면 30초 미리듣기가 바로 전환됩니다</p>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-3 space-y-2" data-story-interactive="true">
                        ${top5.map((t, i) => {
                            const isAct = i === actIdx;
                            return `
                                <button type="button" data-wtop5-idx="${i}" data-story-interactive="true"
                                    class="wrapped-top5-btn w-full rounded-2xl p-2 flex items-center gap-3 text-left transition ${isAct ? 'bg-white/15 border border-rose-400/50' : 'hover:bg-white/5 border border-transparent'}">
                                    <span class="w-5 text-center text-sm font-black ${i === 0 ? 'text-rose-400' : 'text-slate-400'}">${i + 1}</span>
                                    ${artThumb(t.artwork, t.track, 'w-12 h-12 rounded-xl')}
                                    <div class="min-w-0 flex-1">
                                        <p class="text-sm font-black keep-white text-white truncate">${escapeHTML(t.track)}</p>
                                        <p class="text-[11px] text-slate-400 truncate">${escapeHTML(t.artist)}</p>
                                    </div>
                                    <span class="text-xs font-black ${isAct ? 'text-lime-300' : 'text-slate-400'} shrink-0">${isAct ? 'ılı' : `${t.plays}회`}</span>
                                </button>
                            `;
                        }).join('')}
                    </div>
                    ${tracks.length > 1 ? `
                        <div class="flex justify-center">
                            <button type="button" id="btn-wrapped-open-top20" data-story-interactive="true"
                                class="px-5 py-2.5 rounded-full bg-white text-black hover:bg-lime-300 text-xs font-black shadow-xl active:scale-95 transition flex items-center gap-1.5">
                                <span>📊</span><span>TOP ${slide.topLimit || Math.min(20, tracks.length)} &amp; 월별 추이 시트 열기</span>
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_album_deck') {
            const deckAlbums = albums.slice(0, slide.albumLimit || 5);
            // 5위 -> 1위 순서로 넘기기
            const ordered = deckAlbums.map((al, origIdx) => ({ ...al, rank: origIdx + 1 })).reverse();
            localState.albumDeckIndex = Math.min(localState.albumDeckIndex, Math.max(0, ordered.length - 1));
            const curA = ordered[localState.albumDeckIndex] || ordered[0];
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-4 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-purple-300">TOP ALBUMS DECK · 5→1</p>
                        <h3 class="text-2xl font-black keep-white text-white">나의 ${curA.rank === 1 ? '최애 앨범 1위' : `${curA.rank}위 앨범`}</h3>
                    </div>
                    <div class="wrapped-deck-stage" id="wrapped-album-deck-stage" data-story-interactive="true">
                        ${ordered.map((al, idx) => {
                            const offset = (idx - localState.albumDeckIndex + ordered.length) % ordered.length;
                            const z = ordered.length - offset;
                            const tx = offset * 10;
                            const ty = offset * 8;
                            const sc = Math.max(0.84, 1 - offset * 0.06);
                            const op = offset > 2 ? 0 : (1 - offset * 0.24);
                            return `
                                <div class="wrapped-deck-item wrapped-glass rounded-3xl p-3.5 flex flex-col justify-between text-left border ${al.rank === 1 ? 'border-lime-300/60' : 'border-white/15'}"
                                    style="z-index:${z}; transform: translate(${tx}px, ${ty}px) scale(${sc}); opacity:${op};">
                                    <div class="w-full aspect-square rounded-2xl overflow-hidden relative">
                                        ${artThumb(al.artwork, al.album, 'w-full h-full rounded-2xl')}
                                        <span class="absolute top-2.5 left-2.5 px-2.5 py-0.5 rounded-full ${al.rank === 1 ? 'bg-lime-300 text-black' : 'bg-black/75 text-cyan-300'} text-xs font-black">#${al.rank}</span>
                                    </div>
                                    <div class="pt-2.5 space-y-0.5">
                                        <p class="text-sm font-black keep-white text-white truncate">${escapeHTML(al.album)}</p>
                                        <p class="text-[11px] text-slate-300 truncate">${escapeHTML(al.artist)} · ${al.plays}회 · ${al.minutes}분</p>
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                    <div class="flex items-center gap-2.5" data-story-interactive="true">
                        <button type="button" id="btn-deck-prev" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 keep-white text-white text-xs font-black">‹ 이전</button>
                        <span class="text-xs font-black text-lime-300">${curA.rank}위 (${localState.albumDeckIndex + 1}/${ordered.length})</span>
                        <button type="button" id="btn-deck-next" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 keep-white text-white text-xs font-black">다음 ›</button>
                    </div>
                    <p class="text-[11px] text-slate-300">대표곡: ${escapeHTML((curA && curA.topTrack) || '')} (${curA.trackCount || 1}곡 감상)</p>
                </div>
            `;
        } else if (slide.kind === 'w_quiz_artist') {
            const opts = localState.artistQuizOptions || [];
            const answered = localState.artistQuizAnswered;
            const picked = localState.artistQuizPicked;
            const isCorrect = answered && opts[picked] && opts[picked].isAnswer;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 text-center wrapped-zoom-in">
                    <div class="space-y-1">
                        <span class="px-3.5 py-1 rounded-full bg-cyan-400 text-black text-[10px] font-black tracking-widest">🎤 ROUND 2 · ARTIST QUIZ</span>
                        <h3 class="text-2xl font-black keep-white text-white">${escapeHTML(recap.label)} 1위 아티스트는?</h3>
                        <p class="text-xs font-bold ${answered ? (isCorrect ? 'text-lime-300' : 'text-rose-300') : 'text-slate-300'}">
                            ${answered
                                ? (isCorrect ? '👑 완벽한 정답! 찐팬 인증 완료 (+1점)' : '🫢 반전 결과! 실제로는 다른 가수가 1위였어요')
                                : '플레이리스트의 진짜 지배자를 맞혀보세요!'}
                        </p>
                    </div>
                    <div class="space-y-2.5" data-story-interactive="true">
                        ${opts.map((opt, oi) => {
                            let cls = 'wrapped-glass border border-white/20 hover:border-cyan-400/60 keep-white text-white';
                            let badge = `<span class="text-[11px] font-black text-slate-400">${String.fromCharCode(65 + oi)}</span>`;
                            if (answered) {
                                if (opt.isAnswer) {
                                    cls = 'bg-cyan-400 text-black border-2 border-white scale-[1.02] shadow-[0_0_24px_rgba(34,211,238,0.5)]';
                                    badge = `<span class="text-xs font-black">👑 ${opt.plays}회</span>`;
                                } else if (oi === picked) {
                                    cls = 'bg-rose-500/25 border-2 border-rose-400 text-rose-100';
                                    badge = `<span class="text-xs font-black">✕ ${opt.plays}회</span>`;
                                } else {
                                    cls = 'bg-white/5 border border-white/10 text-slate-400 opacity-65';
                                    badge = `<span class="text-[11px] font-bold">${opt.plays}회</span>`;
                                }
                            }
                            return `
                                <button type="button" data-wq-artist="${oi}" data-story-interactive="true"
                                    class="wrapped-quiz-artist-opt w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left transition active:scale-[0.98] ${cls}">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        ${artThumb(opt.artwork, opt.artist, 'w-10 h-10 rounded-full')}
                                        <div class="min-w-0">
                                            <p class="text-sm font-black truncate">${escapeHTML(opt.artist)}</p>
                                            ${answered ? `<p class="text-[11px] opacity-75">${opt.minutes}분 · 점유율 ${opt.sharePct || 0}%</p>` : ''}
                                        </div>
                                    </div>
                                    <div class="shrink-0">${badge}</div>
                                </button>
                            `;
                        }).join('')}
                    </div>
                    ${answered ? `
                        <div class="pt-1">
                            <button type="button" id="btn-wq-artist-next" data-story-interactive="true"
                                class="px-5 py-2.5 rounded-full bg-white text-black hover:bg-cyan-300 text-xs font-black shadow-xl active:scale-95 transition">
                                1위 쟁탈 레이스 보기 →
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;
        } else if (slide.kind === 'w_monthly_race') {
            const race = resolveMonthlyRace(recap);
            localState.raceStepIndex = 0;
            localState.raceProgress = 0;
            const curStep = race.steps[0];
            const visibleCount = getRaceVisibleCount(race, recap);
            const poolCount = (race.contenders || []).length;
            const isCompact = visibleCount > 5;
            const rowHeight = isCompact ? RACE_ROW_HEIGHT_COMPACT : RACE_ROW_HEIGHT;
            const trackBoxHeight = Math.max(rowHeight * 2, visibleCount * rowHeight);
            const isManyChips = race.steps.length > 6;
            const rosterTag = poolCount > visibleCount
                ? `TOP ${visibleCount} · 후보 ${poolCount}명`
                : `TOP ${visibleCount}`;
            const teaserHeadline = race.isFallback
                ? '⚠️ 추정 곡선 · 아카이브 워크플로우 실행 시 실제 날짜 반영'
                : (race.darkhorseWinner
                    ? `🚀 대반전 예고! 선두 교체 ${race.leadChanges}회 — 최후의 우승자는?`
                    : (race.comebackArtist
                        ? `🔥 대역전 레이스! 선두 교체 ${race.leadChanges}회 — 최후의 1위는 누구?`
                        : (race.leadChanges > 0
                            ? `🏁 치열한 접전! 총 ${race.leadChanges}회 선두 교체 레이스`
                            : '👑 끝까지 독주할까, 반전이 터질까?')));
            bodyHTML = `
                <div class="wrapped-race-root ${isCompact ? 'is-compact' : ''} relative z-10 w-full max-w-full min-w-0 h-full flex flex-col justify-between px-3.5 sm:px-5 ${isCompact ? 'pt-[88px] sm:pt-[94px] pb-1.5 gap-1' : 'pt-[96px] sm:pt-[104px] pb-2 gap-1.5'} wrapped-zoom-in" data-racers="${visibleCount}">
                    <div class="w-full min-w-0 text-center space-y-0.5 shrink-0">
                        <div class="flex items-center justify-center gap-1.5 min-w-0">
                            <h3 class="${isCompact ? 'text-sm sm:text-base' : 'text-base sm:text-lg'} font-black keep-white text-white leading-tight truncate">🏁 아티스트 1위 쟁탈 레이스</h3>
                            <span class="px-1.5 py-[1px] rounded-full bg-white/10 border border-white/15 text-[9px] font-black text-cyan-200 shrink-0">${rosterTag}</span>
                        </div>
                        <p id="wrapped-race-headline" class="${isCompact ? 'text-[10px]' : 'text-[11px]'} font-bold ${race.isFallback ? 'text-rose-300' : 'text-amber-300'} truncate transition-colors">${escapeHTML(teaserHeadline)}</p>
                    </div>
                    <div class="wrapped-glass w-full max-w-full min-w-0 overflow-hidden rounded-3xl ${isCompact ? 'p-2 sm:p-2.5 space-y-1' : 'p-2.5 sm:p-3 space-y-1.5'} border border-lime-300/35 shrink-0">
                        <div class="w-full min-w-0 flex items-center justify-between gap-2 border-b border-white/10 ${isCompact ? 'pb-1' : 'pb-1.5'}">
                            <div class="flex items-center gap-1.5 min-w-0 shrink-0">
                                <span id="wrapped-race-step-badge" class="px-2 py-0.5 rounded-full bg-lime-300 text-black text-[10px] sm:text-[11px] font-black shrink-0">${escapeHTML(curStep.label)}</span>
                                <span id="wrapped-race-alert" class="hidden px-2 py-0.5 rounded-full text-[10px] font-black shrink-0"></span>
                            </div>
                            <span id="wrapped-race-leader" class="min-w-0 text-[10px] sm:text-[11px] font-black text-amber-300 truncate text-right">👑 ${escapeHTML(curStep.leader)}</span>
                        </div>
                        <div id="wrapped-race-bars" class="relative w-full min-w-0 overflow-hidden" style="height:${trackBoxHeight}px;">
                            ${renderRaceBarsHTML(race, visibleCount, rowHeight, isCompact)}
                        </div>
                        ${renderRaceXAxisHTML(race)}
                        <div class="w-full min-w-0 ${isCompact ? 'h-[38px] min-h-[38px] px-2.5' : 'h-[44px] min-h-[44px] px-3'} rounded-2xl bg-black/55 border border-white/10 py-1 flex items-center gap-2 overflow-hidden">
                            <span id="wrapped-race-live-dot" class="w-2 h-2 rounded-full bg-rose-500 shrink-0 wrapped-live-dot"></span>
                            <p id="wrapped-race-commentary" class="min-w-0 ${isCompact ? 'text-[10.5px]' : 'text-[11px]'} font-extrabold keep-white text-white leading-[1.3] line-clamp-2 text-left flex-1">
                                🎙️ ${escapeHTML(curStep.label)} 출발선 정렬 중...
                            </p>
                        </div>
                        <p id="wrapped-race-track" class="w-full min-w-0 text-[10px] text-slate-400 truncate px-0.5">${curStep.topTrack ? `🎵 ${escapeHTML(curStep.label)} 1위곡: ${escapeHTML(curStep.topTrack)}${curStep.topTrackArtist ? ' — ' + escapeHTML(curStep.topTrackArtist) : ''}` : '아티스트 막대 탭 → 대표곡 30초 미리듣기'}</p>
                    </div>
                    <div class="w-full max-w-full min-w-0 space-y-1 shrink-0" data-story-interactive="true">
                        <div class="flex items-center justify-center gap-1.5 flex-nowrap">
                            <button type="button" id="btn-race-replay" data-story-interactive="true"
                                class="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 keep-white text-white text-[11px] font-black transition active:scale-95 shrink-0">↻ 처음부터</button>
                            <button type="button" id="btn-race-toggle" data-story-interactive="true"
                                class="min-w-[84px] text-center px-2.5 py-1 rounded-full bg-lime-400/20 border border-lime-300/40 text-lime-200 text-[11px] font-black transition active:scale-95 shrink-0">⏸ 일시정지</button>
                            <button type="button" id="btn-race-speed" data-story-interactive="true"
                                class="min-w-[44px] text-center px-2 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-cyan-200 text-[11px] font-black transition active:scale-95 shrink-0">${localState.raceSpeed}×</button>
                            <button type="button" id="btn-race-next" data-story-interactive="true"
                                class="min-w-[60px] text-center px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-slate-300 text-[11px] font-black transition active:scale-95 shrink-0">다음 →</button>
                        </div>
                        <div id="wrapped-race-chips" class="${isManyChips ? 'wrapped-race-chips-track relative w-full max-w-full min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar px-1 py-0.5' : 'relative w-full max-w-full min-w-0 flex flex-wrap items-center justify-center gap-1'}">
                            ${race.steps.map((st, si) => `
                                <button type="button" data-race-idx="${si}" data-story-interactive="true"
                                    class="wrapped-race-chip shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black transition ${si === 0 ? 'bg-lime-300 text-black' : 'bg-white/10 text-slate-300 hover:bg-white/20'}">
                                    ${escapeHTML(st.shortLabel || st.label)}
                                </button>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_artist_pack') {
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 pt-14 pb-4 text-center gap-5 wrapped-zoom-in">
                    <div class="space-y-1">
                        <p class="text-[11px] font-black tracking-[0.2em] text-cyan-300">아티스트 ${(recap.uniqueArtists || artists.length).toLocaleString()}명 중 TOP 5 봉인</p>
                        <h3 class="text-2xl font-black keep-white text-white">트레이딩 카드 팩 도착!</h3>
                    </div>
                    <button type="button" id="btn-tear-holo-pack" data-story-interactive="true"
                        class="wrapped-pack-float relative w-60 h-80 rounded-3xl border-2 border-white/45 wrapped-holo-foil shadow-[0_0_50px_rgba(168,85,247,0.48)] overflow-hidden flex flex-col justify-between p-5 text-left active:scale-95 transition">
                        <div class="absolute inset-0 bg-gradient-to-tr from-white/55 via-transparent to-cyan-200/45 pointer-events-none"></div>
                        <div class="relative z-10 flex items-start justify-between">
                            <div class="space-y-0.5">
                                <p class="text-2xl font-black text-zinc-900 leading-tight">나의<br>최애<br>아티스트</p>
                            </div>
                            <span class="wrapped-vertical-tag text-[10px] font-black tracking-widest text-zinc-800">${escapeHTML(recap.label)} WRAPPED</span>
                        </div>
                        <div class="relative z-10 space-y-2">
                            <div class="flex items-center justify-between text-[11px] font-black text-zinc-900 border-t border-zinc-900/25 pt-2">
                                <span>트레이딩 카드 팩</span>
                                <span>1~${Math.min(5, artists.length)}</span>
                            </div>
                            <div class="w-full py-2 rounded-full bg-zinc-950 text-lime-300 text-xs font-black text-center shadow-lg">✨ 탭해서 팩 찢기</div>
                        </div>
                    </button>
                </div>
            `;
        } else if (slide.kind === 'w_artist_card_deck') {
            // 2026 스포티파이 랩드 핵심: 5위 -> 4위 -> 3위 -> 2위 -> 1위 3D 플립 트레이딩 카드 덱!
            const deckArtists = artists.slice(0, slide.cardLimit || 5).map((a, idx) => ({ ...a, rank: idx + 1 })).reverse();
            localState.artistDeckPos = Math.min(localState.artistDeckPos, Math.max(0, deckArtists.length - 1));
            const cur = deckArtists[localState.artistDeckPos] || deckArtists[0];
            const cardKey = `${recap.key}_deck_${cur.rank}`;
            const isFlipped = localState.flippedCards.has(cardKey);
            const listenerPower = Math.min(999, Math.max(320, Math.round(360 + (cur.sharePct || 10) * 6.2 + Math.min(200, (cur.activeDays || 5) * 4))));
            const isNo1 = cur.rank === 1;
            const rankTitle = isNo1 ? '👑 나의 최애 아티스트 1위' : `${cur.rank}위 아티스트`;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col items-center justify-center px-5 pt-16 pb-4 text-center gap-3.5 wrapped-zoom-in">
                    <div class="space-y-0.5">
                        <span class="px-3.5 py-0.5 rounded-full ${isNo1 ? 'bg-lime-300 text-black' : 'bg-white/15 keep-white text-white'} text-xs font-black">${rankTitle}</span>
                        ${isNo1 ? `<p class="text-[11px] text-lime-200 font-bold pt-0.5">이 아티스트의 노래를 ${cur.minutes.toLocaleString()}분 동안 들었어요!</p>` : ''}
                    </div>
                    <div class="wrapped-flip-scene w-[282px] h-[358px]" data-story-interactive="true">
                        <div id="wrapped-3d-card" data-card-key="${escapeHTML(cardKey)}" data-story-interactive="true"
                            class="wrapped-flip-card ${isFlipped ? 'is-flipped' : ''}">
                            <!-- 앞면: 2026 홀로그램 트레이딩 카드 -->
                            <div class="wrapped-flip-face border-2 ${isNo1 ? 'border-lime-300/80 shadow-[0_0_38px_rgba(190,242,100,0.3)]' : 'border-white/30'} flex bg-[#0d0f16]">
                                <div class="flex-1 p-4 flex flex-col justify-between bg-gradient-to-b ${isNo1 ? 'from-indigo-950/90 via-zinc-900 to-black' : 'from-slate-900 via-zinc-900 to-black'}">
                                    <div class="w-40 h-40 mx-auto rounded-full overflow-hidden border-4 ${isNo1 ? 'border-lime-300/70' : 'border-white/25'} shadow-2xl mt-2">
                                        ${artThumb(cur.artwork, cur.artist, 'w-full h-full rounded-full')}
                                    </div>
                                    <div class="text-left space-y-2">
                                        <p class="text-2xl font-black keep-white text-white truncate">${escapeHTML(cur.artist)}</p>
                                        <div class="grid grid-cols-2 gap-2 pt-1.5 border-t border-white/15">
                                            <div>
                                                <p class="text-[9px] text-slate-400 font-bold">청취 지분</p>
                                                <p class="text-base font-black text-lime-300">${cur.sharePct || 0}%</p>
                                            </div>
                                            <div>
                                                <p class="text-[9px] text-slate-400 font-bold">누적 재생</p>
                                                <p class="text-base font-black keep-white text-white">${cur.plays}회</p>
                                            </div>
                                        </div>
                                        <p class="text-[10px] text-slate-400">🔄 카드를 탭해 뒷면 스탯 뒤집기</p>
                                    </div>
                                </div>
                                <div class="w-9 shrink-0 wrapped-holo-foil border-l border-white/25 flex flex-col items-center justify-between py-3 text-zinc-950">
                                    <span class="wrapped-vertical-tag text-[9px] font-black tracking-widest">${escapeHTML(recap.label)} WRAPPED</span>
                                    <span class="text-[10px] font-black">#${cur.rank}</span>
                                </div>
                            </div>
                            <!-- 뒷면: 스포티파이 2026 카드 뒷면 스탯 -->
                            <div class="wrapped-flip-face wrapped-flip-back border-2 border-cyan-300/60 flex bg-[#0a0f1c] text-left">
                                <div class="w-9 shrink-0 wrapped-holo-foil border-r border-white/25 flex flex-col items-center justify-between py-3 text-zinc-950">
                                    <span class="wrapped-vertical-tag text-[9px] font-black tracking-widest">LISTENER CARD</span>
                                    <span class="text-[10px] font-black">${listenerPower}</span>
                                </div>
                                <div class="flex-1 p-4 flex flex-col justify-between">
                                    <p class="text-xl font-black keep-white text-white truncate">${escapeHTML(cur.artist)}</p>
                                    <div class="grid grid-cols-2 gap-2 text-xs">
                                        <div class="bg-white/5 rounded-xl p-2">
                                            <p class="text-[9px] text-slate-400 font-bold">첫 스트리밍</p>
                                            <p class="text-xs font-black keep-white text-white mt-0.5">${escapeHTML(cur.firstListenDate || recap.subLabel || '-')}</p>
                                        </div>
                                        <div class="bg-white/5 rounded-xl p-2">
                                            <p class="text-[9px] text-slate-400 font-bold">재생한 트랙</p>
                                            <p class="text-xs font-black text-cyan-300 mt-0.5">${cur.uniqueTracks || '-'}곡</p>
                                        </div>
                                        <div class="bg-white/5 rounded-xl p-2">
                                            <p class="text-[9px] text-slate-400 font-bold">청취 일수</p>
                                            <p class="text-xs font-black text-amber-300 mt-0.5">${cur.activeDays || '-'}일</p>
                                        </div>
                                        <div class="bg-white/5 rounded-xl p-2">
                                            <p class="text-[9px] text-slate-400 font-bold">리스너 파워</p>
                                            <p class="text-xs font-black text-lime-300 mt-0.5">${listenerPower}/1000</p>
                                        </div>
                                    </div>
                                    <div class="bg-white/5 rounded-xl p-2.5 flex items-center gap-2.5 border border-white/10">
                                        ${artThumb(cur.artwork, cur.topTrack || cur.artist, 'w-10 h-10 rounded-lg')}
                                        <div class="min-w-0 flex-1">
                                            <p class="text-[9px] text-slate-400 font-bold">최애 곡</p>
                                            <p class="text-xs font-black keep-white text-white truncate">${escapeHTML(cur.topTrack || '-')}</p>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div class="flex items-center gap-2.5" data-story-interactive="true">
                        <button type="button" id="btn-adeck-prev" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 keep-white text-white text-xs font-black">‹ 이전 카드</button>
                        <span class="text-xs font-black text-lime-300">${cur.rank}위 (${localState.artistDeckPos + 1}/${deckArtists.length})</span>
                        <button type="button" id="btn-adeck-next" data-story-interactive="true" class="px-3.5 py-1.5 rounded-full ${isNo1 ? 'bg-lime-300 text-black' : 'bg-white/15 hover:bg-white/25 keep-white text-white'} text-xs font-black">${isNo1 ? '처음으로 ↻' : '다음 순위 ›'}</button>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_artist_bubbles') {
            const top5A = artists.slice(0, 5);
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-4 wrapped-zoom-in">
                    <div class="text-center space-y-0.5">
                        <p class="text-[10px] font-black tracking-[0.2em] text-purple-300">TOP ARTISTS COLLAGE</p>
                        <h3 class="text-2xl font-black keep-white text-white">나의 최애 아티스트 TOP 5</h3>
                    </div>
                    <div class="wrapped-glass rounded-3xl p-4 space-y-4 border border-purple-400/30">
                        <div class="flex items-center justify-center flex-wrap gap-2">
                            ${top5A.map((a, i) => {
                                const sz = i === 0 ? 'w-24 h-24 ring-4 ring-lime-300/70' : (i === 1 ? 'w-20 h-20 ring-2 ring-cyan-300/60' : 'w-14 h-14 ring-2 ring-white/25');
                                return `<div class="rounded-full overflow-hidden shadow-xl ${sz}">${artThumb(a.artwork, a.artist, 'w-full h-full rounded-full')}</div>`;
                            }).join('')}
                        </div>
                        <div class="space-y-1.5" data-story-interactive="true">
                            ${top5A.map((a, i) => `
                                <button type="button" data-wbub-idx="${i}" data-story-interactive="true"
                                    class="wrapped-bub-btn w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl hover:bg-white/10 transition text-left">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <span class="w-5 text-center text-xs font-black ${i === 0 ? 'text-lime-300' : 'text-slate-400'}">${i + 1}</span>
                                        <span class="text-sm font-black keep-white text-white truncate">${escapeHTML(a.artist)}</span>
                                    </div>
                                    <span class="text-xs font-bold text-slate-300 shrink-0">${a.plays}회 · ${a.minutes}분</span>
                                </button>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_timemachine') {
            localState.tmIndex = Math.min(localState.tmIndex, Math.max(0, tmItems.length - 1));
            const cur = tmItems[localState.tmIndex] || tmItems[0];
            extraBgHTML = `<div class="wrapped-warp-bg"></div>`;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-between px-5 pt-20 pb-4 gap-3 wrapped-zoom-in">
                    <div class="text-center space-y-0.5">
                        <p class="text-[10px] font-black tracking-[0.22em] text-lime-300">WARP TIME MACHINE</p>
                        <h3 class="text-xl font-black keep-white text-white">🌌 ${escapeHTML(recap.label)} 타임머신</h3>
                    </div>
                    <div id="wrapped-tm-card" class="wrapped-glass rounded-3xl p-4 w-full max-w-[285px] mx-auto text-center space-y-3 border border-lime-300/40">
                        <div class="flex items-center justify-between">
                            <span id="wrapped-tm-badge" class="px-3 py-0.5 rounded-full bg-lime-300 text-black text-xs font-black">${escapeHTML(cur.label)} 1위</span>
                            <span id="wrapped-tm-plays" class="text-xs font-bold text-slate-300">${cur.plays}회 · ${cur.minutes}분</span>
                        </div>
                        <div id="wrapped-tm-art" class="w-44 h-44 mx-auto rounded-2xl overflow-hidden shadow-2xl">
                            ${artThumb(cur.artwork, cur.track, 'w-full h-full rounded-2xl')}
                        </div>
                        <div class="space-y-0.5">
                            <p id="wrapped-tm-track" class="text-base font-black keep-white text-white line-clamp-1">${escapeHTML(cur.track)}</p>
                            <p id="wrapped-tm-artist" class="text-xs font-bold text-slate-300 truncate">${escapeHTML(cur.artist)}</p>
                        </div>
                    </div>
                    <div class="space-y-1.5" data-story-interactive="true">
                        <p class="text-center text-[10px] text-slate-300">월을 탭하면 워프 이동과 함께 30초 미리듣기가 재생됩니다</p>
                        <div id="wrapped-tm-chips" class="flex flex-wrap items-center justify-center gap-1.5">
                            ${tmItems.map((it, idx) => `
                                <button type="button" data-tm-idx="${idx}" data-story-interactive="true"
                                    class="wrapped-tm-chip px-2.5 py-1 rounded-full text-[11px] font-black transition ${idx === localState.tmIndex ? 'bg-lime-300 text-black scale-105 shadow-lg' : 'bg-white/10 text-slate-300 hover:bg-white/20'}">
                                    ${escapeHTML(it.label)}
                                </button>
                            `).join('')}
                        </div>
                    </div>
                </div>
            `;
        } else if (slide.kind === 'w_summary') {
            const lt = getLoveType(recap.repeatRatePct !== undefined ? recap.repeatRatePct : 50);
            const binge = resolveBingeDay(recap);
            const g1 = (recap.topGenres && recap.topGenres[0]) ? recap.topGenres[0].genre : lt.badge;
            const quizBadge = localState.quizTotal > 0
                ? `🎯 퀴즈 ${localState.quizScore}/${localState.quizTotal}`
                : `${lt.emoji} ${lt.badge}`;
            bodyHTML = `
                <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3 wrapped-zoom-in">
                    <div class="wrapped-glass rounded-3xl p-4 space-y-3 border border-lime-300/45 bg-gradient-to-b from-[#131520]/95 to-black/95">
                        <div class="flex items-center justify-between">
                            <span class="px-3 py-0.5 rounded-full bg-lime-300 text-black text-[10px] font-black tracking-wider">✨ WRAPPED · ${escapeHTML(recap.label)}</span>
                            <span class="text-[10px] font-black text-amber-300">${escapeHTML(quizBadge)}</span>
                        </div>
                        <div class="relative h-32 rounded-2xl overflow-hidden border border-white/15">
                            ${artThumb((artists[0] && artists[0].artwork) || (tracks[0] && tracks[0].artwork), (artists[0] && artists[0].artist) || 'wrapped', 'w-full h-full')}
                            <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent flex items-end p-3">
                                <div class="text-left">
                                    <p class="text-[10px] font-black text-lime-300">HEADLINER</p>
                                    <p class="text-lg font-black keep-white text-white leading-tight truncate">${escapeHTML((artists[0] && artists[0].artist) || '-')}</p>
                                </div>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-3 text-left">
                            <div class="space-y-1">
                                <p class="text-[10px] font-black text-rose-400 tracking-wider">최애 아티스트</p>
                                ${artists.slice(0, 5).map((a, i) => `<p class="text-[11px] font-bold keep-white text-white truncate"><span class="text-rose-400 font-black">${i + 1}</span> ${escapeHTML(a.artist)}</p>`).join('')}
                            </div>
                            <div class="space-y-1">
                                <p class="text-[10px] font-black text-rose-400 tracking-wider">최애 곡</p>
                                ${tracks.slice(0, 5).map((t, i) => `<p class="text-[11px] font-bold keep-white text-white truncate"><span class="text-rose-400 font-black">${i + 1}</span> ${escapeHTML(t.track)}</p>`).join('')}
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-3 pt-2 border-t border-white/15 text-left">
                            <div>
                                <p class="text-[10px] font-bold text-slate-400">총 청취 시간(분)</p>
                                <p class="text-2xl font-black text-lime-300 leading-tight">${(recap.totalMinutes || 0).toLocaleString()}</p>
                            </div>
                            <div>
                                <p class="text-[10px] font-bold text-slate-400">최애 장르 / 폭주</p>
                                <p class="text-sm font-black keep-white text-white truncate">${escapeHTML(g1)}</p>
                                ${binge ? `<p class="text-[10px] text-rose-300 font-bold">🚨 폭주일 ${binge.plays}곡</p>` : ''}
                            </div>
                        </div>
                        <div class="pt-1.5 border-t border-white/10 flex items-center justify-between text-[10px] font-bold text-slate-400">
                            <span>MUSIC-LOG / WRAPPED · @${escapeHTML(user)}</span>
                            <span>↓ PNG 저장</span>
                        </div>
                    </div>
                </div>
            `;
        }

        stage.innerHTML = `
            <div class="wrapped-thermal-layer" style="background:${auroraBg};"></div>
            ${extraBgHTML}
            <div class="wrapped-noise-overlay"></div>
            ${bodyHTML}
        `;

        // 카운트업 애니메이션 실행
        if (slide.kind === 'w_time_countup') {
            animateWrappedCountUp(stage, recap.totalMinutes || 0);
        } else if (typeof animateStoryCountUps === 'function') {
            animateStoryCountUps(stage);
        }

        // 장르 주크박스 탭 재생
        stage.querySelectorAll('.wrapped-genre-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const gi = Number(btn.dataset.wgenreIdx);
                localState.activeGenreIdx = gi;
                const gObj = (recap.topGenres || [])[gi];
                const sample = getGenrePreviewTrack(gObj, gi, tracks);
                if (sample) {
                    RecapBGMEngine.playForTrack(sample, tracks, { chapterKey: `wgen_${gi}`, forceRestart: true });
                }
                renderSlide(recap, slide, slideIdx, totalSlides);
            });
        });

        // 1라운드 곡 퀴즈
        stage.querySelectorAll('.wrapped-quiz-track-opt').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (localState.trackQuizAnswered) return;
                const chosen = Number(btn.dataset.wqTrack);
                localState.trackQuizAnswered = true;
                localState.trackQuizPicked = chosen;
                localState.quizTotal += 1;
                const opt = (localState.trackQuizOptions || [])[chosen];
                if (opt && opt.isAnswer) {
                    localState.quizScore += 1;
                    if (typeof fireStoryConfetti === 'function') fireStoryConfetti();
                }
                if (typeof renderStorySlide === 'function') renderStorySlide();
            });
        });
        const wqTrackNext = document.getElementById('btn-wq-track-next');
        if (wqTrackNext) wqTrackNext.addEventListener('click', (e) => { e.stopPropagation(); if (typeof stepRecapStory === 'function') stepRecapStory(1); });

        // 2라운드 아티스트 퀴즈
        stage.querySelectorAll('.wrapped-quiz-artist-opt').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (localState.artistQuizAnswered) return;
                const chosen = Number(btn.dataset.wqArtist);
                localState.artistQuizAnswered = true;
                localState.artistQuizPicked = chosen;
                localState.quizTotal += 1;
                const opt = (localState.artistQuizOptions || [])[chosen];
                if (opt && opt.isAnswer) {
                    localState.quizScore += 1;
                    if (typeof fireStoryConfetti === 'function') fireStoryConfetti();
                }
                if (typeof renderStorySlide === 'function') renderStorySlide();
            });
        });
        const wqArtistNext = document.getElementById('btn-wq-artist-next');
        if (wqArtistNext) wqArtistNext.addEventListener('click', (e) => { e.stopPropagation(); if (typeof stepRecapStory === 'function') stepRecapStory(1); });

        // TOP 5 트랙 탭 재생
        stage.querySelectorAll('.wrapped-top5-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const ti = Number(btn.dataset.wtop5Idx);
                localState.activeTop5TrackIdx = ti;
                const chosen = tracks[ti];
                if (chosen) {
                    RecapBGMEngine.playForTrack(chosen, tracks, { chapterKey: `wtop5_${ti}`, forceRestart: true });
                }
                renderSlide(recap, slide, slideIdx, totalSlides);
            });
        });

        // TOP 20 바텀시트
        const openTop20Btn = document.getElementById('btn-wrapped-open-top20');
        if (openTop20Btn) {
            openTop20Btn.addEventListener('click', (e) => {
                e.stopPropagation();
                openTop20Sheet(recap, slide.topLimit || 20);
            });
        }

        // 월별/주차별 60fps 바 차트 레이스 + B안 실시간 진입·탈락 + 10/5명 분기 + 중계·BGM 밸런스
        if (slide.kind === 'w_monthly_race') {
            const race = resolveMonthlyRace(recap);
            if (race && race.steps.length > 0) {
                const contenders = race.contenders || [];
                const visibleCount = getRaceVisibleCount(race, recap);
                const isCompact = visibleCount > 5;
                const rowHeight = isCompact ? RACE_ROW_HEIGHT_COMPACT : RACE_ROW_HEIGHT;
                const offTrackY = visibleCount * rowHeight + 10;
                const ptype = detectPeriodType(recap);
                const totalSteps = race.steps.length;
                const lastIdx = totalSteps - 1;
                const headlineEl = document.getElementById('wrapped-race-headline');
                const badgeEl = document.getElementById('wrapped-race-step-badge');
                const alertEl = document.getElementById('wrapped-race-alert');
                const leadEl = document.getElementById('wrapped-race-leader');
                const commEl = document.getElementById('wrapped-race-commentary');
                const trEl = document.getElementById('wrapped-race-track');
                const liveDotEl = document.getElementById('wrapped-race-live-dot');
                const xAxisEl = document.getElementById('wrapped-race-xaxis');
                const xFillEl = document.getElementById('wrapped-race-fill');
                const xCursorEl = document.getElementById('wrapped-race-cursor');
                const chipsBox = document.getElementById('wrapped-race-chips');
                const chipEls = Array.from(stage.querySelectorAll('.wrapped-race-chip'));
                const nextSlideBtn = document.getElementById('btn-race-next');

                // 스포일러 방지용 주행 중 티저 / 결승선 통과 시 우승자 공개 헤드라인
                const teaserHeadlineText = race.isFallback
                    ? '⚠️ 추정 곡선 · 아카이브 워크플로우 실행 시 실제 날짜 반영'
                    : (race.darkhorseWinner
                        ? `🚀 대반전 예고! 선두 교체 ${race.leadChanges}회 — 최후의 우승자는?`
                        : (race.comebackArtist
                            ? `🔥 대역전 레이스! 선두 교체 ${race.leadChanges}회 — 최후의 1위는 누구?`
                            : (race.leadChanges > 0
                                ? `🏁 치열한 접전! 총 ${race.leadChanges}회 선두 교체 레이스`
                                : '👑 끝까지 독주할까, 반전이 터질까?')));
                const revealHeadlineText = race.isFallback
                    ? '⚠️ 추정 곡선 · 아카이브 워크플로우 실행 시 실제 날짜 반영'
                    : (race.darkhorseWinner
                        ? `🚀 바닥→1위 대역전! ${race.dominantWinner} 최종 우승 (교체 ${race.leadChanges}회)`
                        : (race.comebackArtist
                            ? `🔥 대역전극! ${race.comebackArtist} 최종 1위 (선두 교체 ${race.leadChanges}회)`
                            : (race.leadChanges > 0
                                ? `🏆 ${race.dominantWinner} 최종 우승! (선두 교체 ${race.leadChanges}회)`
                                : `👑 ${race.dominantWinner}, 처음부터 끝까지 압도적 독주!`)));

                // 레이스 주행 중(배속·스크럽 포함) 및 결승 통과 후 자동 다음 슬라이드 넘어감 방지
                const holdStoryAutoAdvance = () => {
                    if (typeof clearStoryAutoTimer === 'function') clearStoryAutoTimer();
                    const bar = document.querySelector('#story-progress-bars .story-bar-active');
                    if (bar) bar.classList.add('story-bar-paused');
                };
                const setRaceFinishedUI = (finished) => {
                    if (nextSlideBtn) {
                        nextSlideBtn.className = finished
                            ? 'wrapped-close-pulse min-w-[60px] text-center px-2.5 py-1 rounded-full bg-lime-300 hover:bg-white text-black text-[11px] font-black shadow-lg transition active:scale-95 shrink-0'
                            : 'min-w-[60px] text-center px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-slate-300 text-[11px] font-black transition active:scale-95 shrink-0';
                    }
                    if (headlineEl) {
                        headlineEl.textContent = finished ? revealHeadlineText : teaserHeadlineText;
                        const hlSize = isCompact ? 'text-[10px]' : 'text-[11px]';
                        const hlColor = race.isFallback ? 'text-rose-300' : (finished ? 'text-lime-300' : 'text-amber-300');
                        headlineEl.className = `${hlSize} font-bold ${hlColor} truncate transition-colors`;
                    }
                    if (finished) holdStoryAutoAdvance();
                };
                if (nextSlideBtn) {
                    nextSlideBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (typeof stepRecapStory === 'function') stepRecapStory(1);
                    });
                }
                // recap.js가 renderSlide 직후 자동 타이머를 걸기 때문에 직후 틱에 한 번 해제
                holdStoryAutoAdvance();
                localState.raceHoldTimer = setTimeout(() => {
                    localState.raceHoldTimer = null;
                    if (document.getElementById('wrapped-race-bars')) holdStoryAutoAdvance();
                }, 60);

                // 아티스트별 고정 DOM 레인 캐싱 (translateY 부드러운 추월 + 바닥 진입·탈락)
                const laneMap = contenders.map((c, ci) => {
                    const el = stage.querySelector(`.wrapped-race-lane[data-race-cid="${ci}"]`);
                    const cIdx = (c.colorIdx !== undefined ? c.colorIdx : ci) % RACE_GLOW_HEX.length;
                    return {
                        idx: ci,
                        contender: c,
                        el,
                        rankEl: el ? el.querySelector('[data-role="rank"]') : null,
                        statusEl: el ? el.querySelector('[data-role="status"]') : null,
                        deltaEl: el ? el.querySelector('[data-role="delta"]') : null,
                        countEl: el ? el.querySelector('[data-role="count"]') : null,
                        barEl: el ? el.querySelector('[data-role="bar"]') : null,
                        avatarEl: el ? el.querySelector('.wrapped-race-avatar') : null,
                        glow: RACE_GLOW_HEX[cIdx],
                    };
                });

                // 주요 후보군 + 구간별 1위 경험자 대표곡 30초 미리듣기 사전 프리로딩
                const contenderTracks = contenders.map((_, ci) => getRaceContenderTrack(race, ci, artists, tracks));
                const preloadIdxs = new Set();
                const initialLeaderIdx = getRaceInitialLeaderIdx(race);
                preloadIdxs.add(initialLeaderIdx);
                for (let ci = 0; ci < Math.min(visibleCount, contenders.length); ci++) preloadIdxs.add(ci);
                race.steps.forEach(st => {
                    const li = Number(st.leaderIdx);
                    if (Number.isInteger(li) && li >= 0 && li < contenders.length) preloadIdxs.add(li);
                });
                RecapBGMEngine.preloadTracks(Array.from(preloadIdxs).map(ci => contenderTracks[ci]).filter(Boolean));

                // 1위 역전 BGM 쿨다운 (10명/2x 배속에서도 곡이 뚝뚝 끊기지 않도록 최소 유지 시간 확보)
                const AUTO_BGM_COOLDOWN_MS = isCompact ? 2800 : 2200;
                const COMMENTARY_MIN_DWELL_MS = isCompact ? 1200 : 900;
                const OVERTAKE_HOLD_MS = 1350;
                let activeBgmArtistIdx = initialLeaderIdx;
                let lastAutoBgmSwitchMs = performance.now();
                let pendingBgmArtistIdx = null;
                let manualBgmLocked = false;

                const switchRaceBgmTo = (artistIdx, nowMs = performance.now(), opts = {}) => {
                    const trackObj = contenderTracks[artistIdx];
                    if (!trackObj) return;
                    const isManual = Boolean(opts.manual);
                    const isForce = Boolean(opts.force);

                    if (isManual) {
                        manualBgmLocked = true;
                        pendingBgmArtistIdx = null;
                        activeBgmArtistIdx = artistIdx;
                        lastAutoBgmSwitchMs = nowMs;
                        RecapBGMEngine.playForTrack(trackObj, tracks, {
                            chapterKey: `race_artist_${artistIdx}`,
                            forceRestart: true,
                        });
                        return;
                    }

                    if (manualBgmLocked) return;
                    if (artistIdx === activeBgmArtistIdx) {
                        pendingBgmArtistIdx = null;
                        return;
                    }
                    if (!isForce && (nowMs - lastAutoBgmSwitchMs) < AUTO_BGM_COOLDOWN_MS) {
                        pendingBgmArtistIdx = artistIdx;
                        return;
                    }

                    pendingBgmArtistIdx = null;
                    activeBgmArtistIdx = artistIdx;
                    lastAutoBgmSwitchMs = nowMs;
                    RecapBGMEngine.playForTrack(trackObj, tracks, {
                        chapterKey: `race_lead_${artistIdx}`,
                        forceRestart: false,
                    });
                };

                // 아티스트 막대 탭 시 해당 아티스트 대표곡 30초 BGM 수동 재생
                laneMap.forEach((ln) => {
                    if (!ln.el) return;
                    ln.el.addEventListener('click', (e) => {
                        e.stopPropagation();
                        switchRaceBgmTo(ln.idx, performance.now(), { manual: true });
                    });
                });

                const getExactRankedRowsForStep = (stepIdx) => {
                    const st = race.steps[stepIdx] || race.steps[0];
                    return contenders.map((c, idx) => ({
                        ...c,
                        idx,
                        val: Number((st.cumulative && st.cumulative[idx]) || 0),
                        delta: Number((st.stepPlays && st.stepPlays[idx]) || 0),
                    })).sort((a, b) => b.val - a.val || b.finalPlays - a.finalPlays || a.idx - b.idx);
                };

                const prevRankByIdx = contenders.map((_, i) => i);
                const initPrevRanksFromStep0 = () => {
                    getExactRankedRowsForStep(0).forEach((r, rank) => {
                        prevRankByIdx[r.idx] = rank;
                    });
                };
                initPrevRanksFromStep0();

                const wasVisibleByIdx = contenders.map(() => false);
                const everVisibleByIdx = contenders.map(() => false);
                const entryUntilByIdx = contenders.map(() => 0);
                const entryStepByIdx = contenders.map(() => -1);
                const entryTypeByIdx = contenders.map(() => '');
                const risingUntilByIdx = contenders.map(() => 0);
                let hasInitializedVisibility = false;

                let lastLeaderIdx = null;
                const raceNarrator = {
                    seed: localState.raceCommentarySeed || 0,
                    lastByCat: Object.create(null),
                };
                let lastActiveStep = -1;
                let prevStepLeaderIdx = null;
                let overtakeUntil = 0;
                let overtakeText = '';
                let announcedOvertakeKey = '';
                let pendingStepCommentary = null;
                let lastRenderedFinish = false;
                let lastCommentaryMs = 0;
                let finishConfettiFired = false;

                // 기간별 목표 주행 시간 (1주 ~16초, 1달 ~20초, 분기 ~25초, 반기 ~28초, 1년 ~40초)
                const baseTotalRaceMs = (() => {
                    if (ptype === 'yearly') return Math.min(40000, Math.max(14000, lastIdx * 3600));
                    if (ptype === 'halfyearly') return Math.min(28000, Math.max(12000, lastIdx * 4800));
                    if (ptype === 'quarterly') return Math.min(25000, Math.max(12000, lastIdx * 2400));
                    if (ptype === 'monthly') return Math.min(20000, Math.max(11000, lastIdx * 2100));
                    return Math.min(16000, Math.max(10000, lastIdx * 2300));
                })();

                // 구간별 변동량·순위 교체·선두 역전에 따른 가중치 페이싱 (총 주행 시간 유지, 정체 구간은 매끄럽게 단축)
                const stepDurationsMs = (() => {
                    if (lastIdx <= 0) return [];
                    const rawDeltas = [];
                    for (let seg = 0; seg < lastIdx; seg++) {
                        const stNext = race.steps[seg + 1] || {};
                        const totalD = (stNext.stepPlays || []).reduce((acc, v) => acc + (Number(v) || 0), 0);
                        rawDeltas.push(totalD);
                    }
                    const nonZeroDeltas = rawDeltas.filter(d => d > 0);
                    const avgDelta = nonZeroDeltas.length > 0
                        ? nonZeroDeltas.reduce((a, b) => a + b, 0) / nonZeroDeltas.length
                        : 1;

                    const weights = [];
                    for (let seg = 0; seg < lastIdx; seg++) {
                        const prevRanked = getExactRankedRowsForStep(seg);
                        const nextRanked = getExactRankedRowsForStep(seg + 1);
                        const prevTopIds = prevRanked.slice(0, visibleCount).map(r => r.idx);
                        const nextTopIds = nextRanked.slice(0, visibleCount).map(r => r.idx);

                        let rankChanges = 0;
                        nextTopIds.forEach((id, rIdx) => {
                            const oldIdx = prevTopIds.indexOf(id);
                            if (oldIdx === -1 || oldIdx !== rIdx) rankChanges++;
                        });

                        const prevLead = prevRanked[0] && prevRanked[0].val > 0 ? prevRanked[0].idx : null;
                        const nextLead = nextRanked[0] && nextRanked[0].val > 0 ? nextRanked[0].idx : null;
                        const leadChanged = prevLead !== null && nextLead !== null && prevLead !== nextLead;
                        const stepDelta = rawDeltas[seg];

                        let w = 0.42;
                        if (stepDelta > 0) {
                            w += 0.48 * Math.min(1.8, stepDelta / Math.max(1, avgDelta));
                        }
                        w += 0.10 * Math.min(5, rankChanges);
                        if (leadChanged) w += 0.85;
                        if (seg === lastIdx - 1) w = Math.max(w, 1.0);
                        weights.push(w);
                    }
                    const sumW = weights.reduce((a, b) => a + b, 0) || 1;
                    return weights.map(w => Math.max(950, (w / sumW) * baseTotalRaceMs));
                })();

                const renderRaceFrame = (progress, nowMs = performance.now(), allowOvertakeFx = true) => {
                    const clamped = Math.max(0, Math.min(lastIdx, progress));
                    localState.raceProgress = clamped;

                    const s0 = Math.floor(clamped);
                    const s1 = Math.min(lastIdx, s0 + 1);
                    const rawT = clamped - s0;
                    // 부드러운 가감속 이징으로 60fps 숫자·막대 보간
                    const easedT = rawT * rawT * (3 - 2 * rawT);

                    const st0 = race.steps[s0] || race.steps[0];
                    const st1 = race.steps[s1] || st0;
                    // 단일 인덱스 동기화: day[i-1] -> day[i] 보간 구간 전체를 day[i]로 묶어 헤더·필·1위곡·증감·중계 완전 일치
                    const activeStep = clamped <= 0.0001 ? 0 : Math.min(lastIdx, Math.ceil(clamped - 0.0001));
                    const activeObj = race.steps[activeStep] || st0;
                    const isFinish = clamped >= lastIdx - 0.002;
                    const exactRowsForActive = getExactRankedRowsForStep(activeStep);
                    const exactVisibleSet = new Set(
                        exactRowsForActive.slice(0, visibleCount).filter(r => r.val > 0).map(r => r.idx)
                    );

                    const interpRows = contenders.map((c, idx) => {
                        const v0 = Number((st0.cumulative && st0.cumulative[idx]) || 0);
                        const v1 = Number((st1.cumulative && st1.cumulative[idx]) || v0);
                        const val = v0 + (v1 - v0) * easedT;
                        const delta = Number((activeObj.stepPlays && activeObj.stepPlays[idx]) || 0);
                        return { ...c, idx, val, delta };
                    });

                    // 고정 소수 양자화 + 엄격한 전순서(total order) 동점 정렬로 깜빡임 원천 차단
                    interpRows.sort((a, b) => {
                        const qa = Math.round(a.val * 1000);
                        const qb = Math.round(b.val * 1000);
                        if (qb !== qa) return qb - qa;
                        const pr = (prevRankByIdx[a.idx] ?? a.idx) - (prevRankByIdx[b.idx] ?? b.idx);
                        if (pr !== 0) return pr;
                        return b.finalPlays - a.finalPlays || a.idx - b.idx;
                    });

                    const topRow = interpRows[0];
                    const secondRow = interpRows[1] || null;
                    const rawMax = topRow ? topRow.val : 0;
                    const allZero = rawMax <= 0.01;
                    const maxVal = Math.max(1, rawMax);
                    const isCloseBattle = Boolean(
                        secondRow && topRow && topRow.val > 0 && secondRow.val > 0 &&
                        (topRow.val - secondRow.val) <= Math.max(2, Math.round(topRow.val * 0.10))
                    );

                    // 실시간 역전 감지 (동일 날짜·동일 리더 중복 발동 방지) & 네온 플래시 + 1위 30초 BGM 자동 전환
                    if (topRow && topRow.val > 0) {
                        if (allowOvertakeFx && lastLeaderIdx !== null && lastLeaderIdx !== topRow.idx) {
                            const otCtx = computeRaceStepContext(race, activeStep, visibleCount);
                            const otKey = `${activeStep}:${topRow.idx}`;
                            overtakeUntil = nowMs + OVERTAKE_HOLD_MS;
                            overtakeText = pickOvertakeAlertBadge(
                                raceNarrator,
                                activeStep,
                                otCtx.wasFormerLeader,
                                topRow.delta >= 3,
                                otCtx.startedOutsideVisible && !otCtx.wasFormerLeader
                            );
                            const winnerLane = laneMap[topRow.idx];
                            if (winnerLane && winnerLane.el) {
                                winnerLane.el.classList.remove('is-overtake');
                                void winnerLane.el.offsetWidth;
                                winnerLane.el.classList.add('is-overtake');
                            }
                            if (commEl && otKey !== announcedOvertakeKey && !isFinish) {
                                announcedOvertakeKey = otKey;
                                const otRows = (exactRowsForActive[0] && exactRowsForActive[0].idx === topRow.idx)
                                    ? exactRowsForActive
                                    : interpRows;
                                const otRes = buildRaceCommentaryWithPriority(race, activeStep, otRows, lastLeaderIdx, false, recap.label, raceNarrator, visibleCount);
                                commEl.textContent = `🎙️ ${otRes.text}`;
                                lastCommentaryMs = nowMs;
                                pendingStepCommentary = null;
                            }
                            switchRaceBgmTo(topRow.idx, nowMs, { force: false });
                        } else if (isFinish && topRow.idx !== activeBgmArtistIdx) {
                            switchRaceBgmTo(topRow.idx, nowMs, { force: true });
                        } else if (allowOvertakeFx && pendingBgmArtistIdx !== null && (nowMs - lastAutoBgmSwitchMs) >= AUTO_BGM_COOLDOWN_MS) {
                            switchRaceBgmTo(topRow.idx, nowMs, { force: false });
                        }
                        lastLeaderIdx = topRow.idx;
                    }

                    // 가시권 내 최다 스텝 증가량 계산
                    let maxStepDelta = 0;
                    interpRows.slice(0, visibleCount).forEach(r => { if (r.delta > maxStepDelta) maxStepDelta = r.delta; });

                    // 각 레인 DOM 실시간 갱신 (translateY 자리 교차 + B안 진입/탈락 슬라이드 + 교차 겹침 방지)
                    interpRows.forEach((r, rank) => {
                        const ln = laneMap[r.idx];
                        if (!ln || !ln.el) return;
                        const prevR = prevRankByIdx[r.idx];
                        if (hasInitializedVisibility && prevR !== undefined && rank < prevR && rank < visibleCount) {
                            risingUntilByIdx[r.idx] = nowMs + 520;
                        }
                        prevRankByIdx[r.idx] = rank;

                        const isVisibleNow = rank < visibleCount && (r.val > 0.01 || allZero);
                        const wasVis = wasVisibleByIdx[r.idx];
                        if (hasInitializedVisibility && allowOvertakeFx && !wasVis && isVisibleNow && r.val > 0.01 && exactVisibleSet.has(r.idx)) {
                            entryTypeByIdx[r.idx] = everVisibleByIdx[r.idx] ? 'reentry' : 'new';
                            entryStepByIdx[r.idx] = activeStep;
                            entryUntilByIdx[r.idx] = nowMs + 1800;
                            ln.el.classList.remove('is-entry');
                            void ln.el.offsetWidth;
                            ln.el.classList.add('is-entry');
                        }
                        if (isVisibleNow && r.val > 0.01) {
                            everVisibleByIdx[r.idx] = true;
                        }
                        wasVisibleByIdx[r.idx] = isVisibleNow;

                        const isLead = rank === 0 && r.val > 0;
                        const dispVal = Math.round(r.val);
                        const minBarPct = isCompact ? 10 : 14;
                        const pct = r.val > 0 ? Math.max(minBarPct, Math.min(100, (r.val / maxVal) * 100)) : minBarPct;

                        if (!isVisibleNow) {
                            ln.el.classList.remove('is-rising');
                            ln.el.style.transform = `translateY(${offTrackY}px)`;
                            ln.el.style.zIndex = '0';
                            ln.el.style.opacity = '0';
                            ln.el.style.pointerEvents = 'none';
                            return;
                        }

                        const isRising = nowMs < risingUntilByIdx[r.idx];
                        ln.el.classList.toggle('is-rising', isRising);
                        ln.el.style.transform = `translateY(${rank * rowHeight}px)`;
                        ln.el.style.zIndex = String(visibleCount - rank + (isRising ? 15 : 0));
                        ln.el.style.opacity = r.val > 0 ? '1' : '0.45';
                        ln.el.style.pointerEvents = 'auto';

                        if (ln.rankEl) {
                            ln.rankEl.textContent = isLead ? '👑' : String(rank + 1);
                            ln.rankEl.className = `w-4 text-center font-black shrink-0 ${isLead ? 'text-amber-300' : 'text-slate-400'}`;
                        }
                        if (ln.countEl) {
                            ln.countEl.textContent = `${dispVal}회`;
                            ln.countEl.className = `font-black tabular-nums ${isLead ? 'text-lime-300' : 'text-slate-200'}`;
                        }
                        if (ln.deltaEl) {
                            if (r.delta > 0) {
                                ln.deltaEl.textContent = `+${r.delta}`;
                                ln.deltaEl.className = `${isCompact ? 'text-[8px]' : 'text-[9px]'} font-black ${r.delta === maxStepDelta && maxStepDelta >= 3 ? 'text-amber-300' : 'text-emerald-300/90'}`;
                            } else {
                                ln.deltaEl.className = 'hidden';
                            }
                        }
                        if (ln.statusEl) {
                            const statusSz = isCompact ? 'px-1 py-[1px] text-[8px]' : 'px-1.5 py-[1px] text-[9px]';
                            const showEntryBadge = entryStepByIdx[r.idx] === activeStep && nowMs < entryUntilByIdx[r.idx] && !isFinish;
                            if (showEntryBadge && entryTypeByIdx[r.idx] === 'new') {
                                ln.statusEl.textContent = '🆕진입';
                                ln.statusEl.className = `${statusSz} rounded-full bg-cyan-400/25 border border-cyan-300/50 text-cyan-200 font-black shrink-0`;
                            } else if (showEntryBadge && entryTypeByIdx[r.idx] === 'reentry') {
                                ln.statusEl.textContent = '↩재진입';
                                ln.statusEl.className = `${statusSz} rounded-full bg-sky-400/20 border border-sky-300/45 text-sky-200 font-black shrink-0`;
                            } else if (rank === 1 && isCloseBattle && !isFinish) {
                                ln.statusEl.textContent = '⚡초접전';
                                ln.statusEl.className = `wrapped-close-pulse ${statusSz} rounded-full bg-rose-500/25 border border-rose-400/50 text-rose-200 font-black shrink-0`;
                            } else if (r.delta > 0 && r.delta === maxStepDelta && maxStepDelta >= 4 && !isFinish) {
                                ln.statusEl.textContent = '🔥폭주';
                                ln.statusEl.className = `${statusSz} rounded-full bg-amber-400/20 border border-amber-300/40 text-amber-200 font-black shrink-0`;
                            } else {
                                ln.statusEl.className = 'hidden';
                            }
                        }
                        if (ln.barEl) {
                            ln.barEl.style.width = `${pct.toFixed(2)}%`;
                            if (isCompact) {
                                ln.barEl.style.boxShadow = isLead ? `0 0 10px ${ln.glow}` : 'none';
                            } else {
                                ln.barEl.style.boxShadow = isLead
                                    ? `0 0 16px ${ln.glow}`
                                    : (r.delta === maxStepDelta && maxStepDelta >= 4 ? `0 0 10px ${ln.glow}` : 'none');
                            }
                        }
                        if (ln.avatarEl) {
                            const avSz = isCompact ? 'w-[10px] h-[10px] ring-1' : 'w-[14px] h-[14px] ring-2';
                            ln.avatarEl.className = `wrapped-race-avatar absolute right-[1px] top-1/2 -translate-y-1/2 ${avSz} rounded-full overflow-hidden ${isLead ? 'ring-white scale-105' : 'ring-black/70'} flex items-center justify-center shrink-0 transition-transform`;
                        }
                    });
                    hasInitializedVisibility = true;

                    // X축 타임라인 진행 바 & 커서 60fps 동기화
                    const xPct = lastIdx > 0 ? Math.max(0, Math.min(100, (clamped / lastIdx) * 100)) : 100;
                    if (xFillEl) xFillEl.style.width = `${xPct.toFixed(2)}%`;
                    if (xCursorEl) xCursorEl.style.left = `${xPct.toFixed(2)}%`;

                    // 상단 배지 / 역전·초접전 경고 / 중계 자막 갱신
                    if (badgeEl) badgeEl.textContent = activeObj.label;
                    if (leadEl && topRow) leadEl.textContent = `👑 ${topRow.artist} (${Math.round(topRow.val)}회)`;

                    if (alertEl) {
                        if (isFinish) {
                            alertEl.textContent = '🏁 최종 우승';
                            alertEl.className = 'px-2 py-0.5 rounded-full bg-amber-400 text-black text-[10px] font-black shrink-0';
                        } else if (nowMs < overtakeUntil && overtakeText) {
                            alertEl.textContent = overtakeText;
                            alertEl.className = 'wrapped-close-pulse px-2 py-0.5 rounded-full bg-rose-500 keep-white text-white text-[10px] font-black shrink-0';
                        } else if (isCloseBattle) {
                            alertEl.textContent = '⚡ 초접전';
                            alertEl.className = 'wrapped-close-pulse px-2 py-0.5 rounded-full bg-amber-400/25 border border-amber-300/50 text-amber-200 text-[10px] font-black shrink-0';
                        } else {
                            alertEl.className = 'hidden';
                        }
                    }

                    // 이전 스텝의 역전 중계 유지시간 종료 시 대기 중이던 현재 날짜 중계로 즉시 전환 (날짜 멈춤 방지)
                    if (pendingStepCommentary && pendingStepCommentary.stepIdx === activeStep && !isFinish && nowMs >= overtakeUntil && commEl) {
                        commEl.textContent = `🎙️ ${pendingStepCommentary.text}`;
                        lastCommentaryMs = nowMs;
                        pendingStepCommentary = null;
                    }

                    // 스텝 전환 시 칩 & 우선순위 기반 중계 자막 & 1위곡 텍스트 갱신
                    if (activeStep !== lastActiveStep || (isFinish && !lastRenderedFinish)) {
                        const prevForStep = lastActiveStep >= 0 ? prevStepLeaderIdx : null;
                        if (activeStep !== lastActiveStep) {
                            localState.raceStepIndex = activeStep;
                            lastActiveStep = activeStep;
                            lastRenderedFinish = false;
                            chipEls.forEach(ch => {
                                const act = Number(ch.dataset.raceIdx) === activeStep;
                                ch.className = act
                                    ? 'wrapped-race-chip shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black transition bg-lime-300 text-black'
                                    : 'wrapped-race-chip shrink-0 px-2 py-0.5 rounded-full text-[10px] font-black transition bg-white/10 text-slate-300 hover:bg-white/20';
                                if (act && chipsBox && race.steps.length > 6) {
                                    const maxScroll = Math.max(0, chipsBox.scrollWidth - chipsBox.clientWidth);
                                    const targetLeft = Math.max(0, Math.min(maxScroll, ch.offsetLeft - Math.round((chipsBox.clientWidth - ch.offsetWidth) / 2)));
                                    chipsBox.scrollLeft = targetLeft;
                                }
                            });
                            if (stage.scrollLeft !== 0) stage.scrollLeft = 0;
                            if (stage.scrollTop !== 0) stage.scrollTop = 0;
                            if (trEl) {
                                trEl.textContent = activeObj.topTrack
                                    ? `🎵 ${activeObj.label} 1위곡: ${activeObj.topTrack}${activeObj.topTrackArtist ? ' — ' + activeObj.topTrackArtist : ''}`
                                    : '아티스트 막대 탭 → 대표곡 30초 미리듣기';
                            }
                            if (commEl) {
                                // 라이브 재생 중 이 구간에서 역전이 예정되어 있지만 막대가 아직 교차 전이라면 스포일러·중복 발동 방지
                                const willCrossMidStep = Boolean(
                                    allowOvertakeFx && !isFinish &&
                                    exactRowsForActive[0] && topRow &&
                                    exactRowsForActive[0].idx !== topRow.idx
                                );
                                const rowsForComm = willCrossMidStep ? interpRows : exactRowsForActive;
                                const prevLeadForComm = willCrossMidStep ? (topRow ? topRow.idx : prevForStep) : prevForStep;
                                const cRes = buildRaceCommentaryWithPriority(race, activeStep, rowsForComm, prevLeadForComm, isFinish, recap.label, raceNarrator, visibleCount);
                                const isStepOvertake = Boolean(
                                    !willCrossMidStep && !isFinish &&
                                    prevLeadForComm !== null && exactRowsForActive[0] &&
                                    prevLeadForComm !== exactRowsForActive[0].idx
                                );
                                const stepOtKey = isStepOvertake ? `${activeStep}:${exactRowsForActive[0].idx}` : '';
                                const dwellElapsed = nowMs - lastCommentaryMs;
                                const canUpdateNow =
                                    !allowOvertakeFx ||
                                    isFinish ||
                                    (cRes.priority >= 3 && (!stepOtKey || stepOtKey !== announcedOvertakeKey)) ||
                                    (nowMs >= overtakeUntil && (
                                        (cRes.priority === 2 && dwellElapsed >= 650) ||
                                        dwellElapsed >= COMMENTARY_MIN_DWELL_MS
                                    ));
                                if (canUpdateNow) {
                                    if (stepOtKey) announcedOvertakeKey = stepOtKey;
                                    commEl.textContent = `🎙️ ${cRes.text}`;
                                    lastCommentaryMs = nowMs;
                                    pendingStepCommentary = null;
                                    if (isFinish) lastRenderedFinish = true;
                                } else {
                                    // 역전 문구가 잠깐 유지되는 동안 현재 날짜 중계를 예약해 두고 만료 즉시 교체
                                    pendingStepCommentary = { stepIdx: activeStep, text: cRes.text, priority: cRes.priority };
                                }
                            }
                            prevStepLeaderIdx = exactRowsForActive[0] ? exactRowsForActive[0].idx : prevStepLeaderIdx;
                        } else if (isFinish && !lastRenderedFinish && commEl) {
                            lastRenderedFinish = true;
                            pendingStepCommentary = null;
                            const finalRows = getExactRankedRowsForStep(lastIdx);
                            const finRes = buildRaceCommentaryWithPriority(race, lastIdx, finalRows, prevForStep, true, recap.label, raceNarrator, visibleCount);
                            commEl.textContent = `🎙️ ${finRes.text}`;
                            lastCommentaryMs = nowMs;
                        }
                    }

                    if (liveDotEl) {
                        liveDotEl.style.opacity = (isFinish || localState.racePaused) ? '0.35' : '1';
                    }
                };

                let lastFrameTs = 0;
                let holdStartUntil = 0;
                let wasStoryPaused = false;

                const stopRaceRaf = () => {
                    if (localState.raceRaf) {
                        cancelAnimationFrame(localState.raceRaf);
                        localState.raceRaf = null;
                    }
                };

                const startRaceLoop = (resetHold = false) => {
                    stopRaceRaf();
                    localState.racePaused = false;
                    setRaceFinishedUI(false);
                    holdStoryAutoAdvance();
                    const tglBtn = document.getElementById('btn-race-toggle');
                    if (tglBtn) tglBtn.textContent = '⏸ 일시정지';
                    lastFrameTs = 0;
                    holdStartUntil = resetHold ? performance.now() + 720 : 0;

                    const tick = (now) => {
                        if (localState.racePaused) {
                            localState.raceRaf = null;
                            return;
                        }
                        if (typeof recapArchiveState !== 'undefined' && recapArchiveState.paused) {
                            wasStoryPaused = true;
                            lastFrameTs = now;
                            localState.raceRaf = requestAnimationFrame(tick);
                            return;
                        }
                        if (wasStoryPaused) {
                            wasStoryPaused = false;
                            holdStoryAutoAdvance();
                        }
                        if (lastFrameTs === 0) lastFrameTs = now;
                        const dt = Math.min(80, Math.max(0, now - lastFrameTs));
                        lastFrameTs = now;

                        if (now >= holdStartUntil && lastIdx > 0) {
                            const speed = Number(localState.raceSpeed || 1);
                            let remMs = dt * speed;
                            let prog = localState.raceProgress;
                            while (remMs > 0 && prog < lastIdx) {
                                const segIdx = Math.min(lastIdx - 1, Math.floor(prog));
                                const segDur = stepDurationsMs[segIdx] || (baseTotalRaceMs / Math.max(1, lastIdx));
                                const fracLeft = (segIdx + 1) - prog;
                                const msToNextSeg = fracLeft * segDur;
                                if (remMs >= msToNextSeg) {
                                    prog = segIdx + 1;
                                    remMs -= msToNextSeg;
                                } else {
                                    prog += remMs / segDur;
                                    remMs = 0;
                                }
                            }
                            localState.raceProgress = Math.min(lastIdx, prog);
                        }

                        renderRaceFrame(localState.raceProgress, now, true);

                        if (localState.raceProgress >= lastIdx - 0.001) {
                            renderRaceFrame(lastIdx, now, false);
                            localState.raceRaf = null;
                            if (!finishConfettiFired) {
                                finishConfettiFired = true;
                                if (typeof fireStoryConfetti === 'function') fireStoryConfetti();
                            }
                            const btn = document.getElementById('btn-race-toggle');
                            if (btn) btn.textContent = '↻ 다시 뛰기';
                            setRaceFinishedUI(true);
                            return;
                        }
                        localState.raceRaf = requestAnimationFrame(tick);
                    };

                    localState.raceRaf = requestAnimationFrame(tick);
                };

                const tweenToStep = (targetStep) => {
                    stopRaceRaf();
                    localState.racePaused = true;
                    manualBgmLocked = false;
                    pendingBgmArtistIdx = null;
                    pendingStepCommentary = null;
                    overtakeUntil = 0;
                    const tglBtn = document.getElementById('btn-race-toggle');
                    if (tglBtn) tglBtn.textContent = '▶ 이어서 뛰기';
                    const startVal = localState.raceProgress;
                    const endVal = Math.max(0, Math.min(lastIdx, targetStep));
                    const targetObj = race.steps[endVal];
                    if (targetObj && Number(targetObj.leaderPlays || 0) > 0 && Number.isInteger(Number(targetObj.leaderIdx))) {
                        switchRaceBgmTo(Number(targetObj.leaderIdx), performance.now(), { force: true });
                    }
                    const startAt = performance.now();
                    const dur = 320;
                    const stepAnim = (now) => {
                        const p = Math.min(1, (now - startAt) / dur);
                        const eased = 1 - Math.pow(1 - p, 3);
                        renderRaceFrame(startVal + (endVal - startVal) * eased, now, false);
                        if (p < 1) {
                            localState.raceRaf = requestAnimationFrame(stepAnim);
                        } else {
                            localState.raceRaf = null;
                            setRaceFinishedUI(endVal === lastIdx);
                            holdStoryAutoAdvance();
                            if (commEl) {
                                const exactRows = getExactRankedRowsForStep(endVal);
                                const prevIdx = endVal > 0 && race.steps[endVal - 1] ? Number(race.steps[endVal - 1].leaderIdx) : null;
                                commEl.textContent = `🎙️ ${buildRaceCommentary(race, endVal, exactRows, prevIdx, endVal === lastIdx, recap.label, raceNarrator, visibleCount)}`;
                                lastCommentaryMs = performance.now();
                            }
                        }
                    };
                    localState.raceRaf = requestAnimationFrame(stepAnim);
                };

                // X축 타임라인 클릭/드래그 스크럽 지원
                if (xAxisEl && lastIdx > 0) {
                    let scrubbing = false;
                    const scrubFromClientX = (clientX, syncBgm = false) => {
                        const rect = xAxisEl.getBoundingClientRect();
                        if (!rect.width) return;
                        const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                        const prog = ratio * lastIdx;
                        stopRaceRaf();
                        localState.racePaused = true;
                        manualBgmLocked = false;
                        pendingStepCommentary = null;
                        overtakeUntil = 0;
                        const tglBtn = document.getElementById('btn-race-toggle');
                        if (tglBtn) tglBtn.textContent = '▶ 이어서 뛰기';
                        renderRaceFrame(prog, performance.now(), false);
                        setRaceFinishedUI(prog >= lastIdx - 0.01);
                        holdStoryAutoAdvance();
                        if (syncBgm) {
                            const snapStep = prog <= 0.0001 ? 0 : Math.min(lastIdx, Math.ceil(prog - 0.0001));
                            const stObj = race.steps[snapStep];
                            if (stObj && Number(stObj.leaderPlays || 0) > 0 && Number.isInteger(Number(stObj.leaderIdx))) {
                                switchRaceBgmTo(Number(stObj.leaderIdx), performance.now(), { force: true });
                            }
                        }
                    };
                    xAxisEl.addEventListener('pointerdown', (e) => {
                        e.stopPropagation();
                        scrubbing = true;
                        try { xAxisEl.setPointerCapture(e.pointerId); } catch {}
                        scrubFromClientX(e.clientX, false);
                    });
                    xAxisEl.addEventListener('pointermove', (e) => {
                        if (!scrubbing) return;
                        e.stopPropagation();
                        scrubFromClientX(e.clientX, false);
                    });
                    const endScrub = (e) => {
                        if (!scrubbing) return;
                        e.stopPropagation();
                        scrubbing = false;
                        scrubFromClientX(e.clientX, true);
                    };
                    xAxisEl.addEventListener('pointerup', endScrub);
                    xAxisEl.addEventListener('pointercancel', endScrub);
                    xAxisEl.addEventListener('click', (e) => e.stopPropagation());
                }

                chipEls.forEach(ch => {
                    ch.addEventListener('click', (e) => {
                        e.stopPropagation();
                        tweenToStep(Number(ch.dataset.raceIdx));
                    });
                });

                const resetRaceAndBgm = () => {
                    localState.raceCommentarySeed = (localState.raceCommentarySeed || 0) + 1;
                    raceNarrator.seed = localState.raceCommentarySeed;
                    raceNarrator.lastByCat = Object.create(null);
                    finishConfettiFired = false;
                    lastLeaderIdx = null;
                    lastActiveStep = -1;
                    prevStepLeaderIdx = null;
                    overtakeUntil = 0;
                    overtakeText = '';
                    announcedOvertakeKey = '';
                    pendingStepCommentary = null;
                    lastRenderedFinish = false;
                    lastCommentaryMs = 0;
                    hasInitializedVisibility = false;
                    initPrevRanksFromStep0();
                    wasVisibleByIdx.fill(false);
                    everVisibleByIdx.fill(false);
                    entryUntilByIdx.fill(0);
                    entryStepByIdx.fill(-1);
                    entryTypeByIdx.fill('');
                    risingUntilByIdx.fill(0);
                    manualBgmLocked = false;
                    pendingBgmArtistIdx = null;
                    const now = performance.now();
                    setRaceFinishedUI(false);
                    renderRaceFrame(0, now, false);
                    switchRaceBgmTo(initialLeaderIdx, now, { force: true });
                    startRaceLoop(true);
                };

                const replayBtn = document.getElementById('btn-race-replay');
                if (replayBtn) {
                    replayBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        resetRaceAndBgm();
                    });
                }

                const toggleBtn = document.getElementById('btn-race-toggle');
                if (toggleBtn) {
                    toggleBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        if (localState.racePaused || !localState.raceRaf) {
                            if (localState.raceProgress >= lastIdx - 0.01) {
                                resetRaceAndBgm();
                            } else {
                                startRaceLoop(false);
                            }
                        } else {
                            localState.racePaused = true;
                            stopRaceRaf();
                            toggleBtn.textContent = '▶ 이어서 뛰기';
                            if (liveDotEl) liveDotEl.style.opacity = '0.35';
                        }
                    });
                }

                const speedBtn = document.getElementById('btn-race-speed');
                if (speedBtn) {
                    // 1x -> 2x -> 0.6x 순환 (BGM 재생 속도는 정상 1x 유지)
                    const speeds = [1, 2, 0.6];
                    speedBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const curIdx = speeds.indexOf(Number(localState.raceSpeed));
                        localState.raceSpeed = speeds[(curIdx + 1) % speeds.length];
                        speedBtn.textContent = `${localState.raceSpeed}×`;
                    });
                }

                renderRaceFrame(0, performance.now(), false);
                startRaceLoop(true);
            }
        }

        // 앨범 스와이프 덱 (5위→1위)
        const deckPrev = document.getElementById('btn-deck-prev');
        const deckNext = document.getElementById('btn-deck-next');
        const orderedAlbums = albums.slice(0, slide.albumLimit || 5).map((al, i) => ({ ...al, rank: i + 1 })).reverse();
        const moveDeck = (delta) => {
            if (orderedAlbums.length <= 1) return;
            localState.albumDeckIndex = (localState.albumDeckIndex + delta + orderedAlbums.length) % orderedAlbums.length;
            const picked = orderedAlbums[localState.albumDeckIndex];
            if (picked) {
                RecapBGMEngine.playForTrack(
                    { artist: picked.artist, track: picked.topTrack, previewUrl: picked.previewUrl || '' },
                    tracks,
                    { chapterKey: `deck_${picked.rank}`, forceRestart: true }
                );
            }
            renderSlide(recap, slide, slideIdx, totalSlides);
        };
        if (deckPrev) deckPrev.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(-1); });
        if (deckNext) deckNext.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(1); });
        const deckStage = document.getElementById('wrapped-album-deck-stage');
        if (deckStage) deckStage.addEventListener('click', (e) => { e.stopPropagation(); moveDeck(1); });

        // 홀로그램 팩 개봉
        const packBtn = document.getElementById('btn-tear-holo-pack');
        if (packBtn) {
            packBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                localState.packOpened = true;
                localState.artistDeckPos = 0;
                if (typeof fireStoryConfetti === 'function') fireStoryConfetti();
                if (typeof stepRecapStory === 'function') setTimeout(() => stepRecapStory(1), 380);
            });
        }

        // 3D 플립 트레이딩 카드 덱 (5위→1위)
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
        const deckArtists = artists.slice(0, slide.cardLimit || 5).map((a, i) => ({ ...a, rank: i + 1 })).reverse();
        const moveArtistDeck = (delta) => {
            if (deckArtists.length <= 1) return;
            localState.artistDeckPos = (localState.artistDeckPos + delta + deckArtists.length) % deckArtists.length;
            const picked = deckArtists[localState.artistDeckPos];
            if (picked) {
                if (picked.rank === 1 && typeof fireStoryConfetti === 'function') fireStoryConfetti();
                RecapBGMEngine.playForTrack(
                    getArtistTrackFallback(picked, tracks),
                    tracks,
                    { chapterKey: `adeck_${picked.rank}`, forceRestart: true }
                );
            }
            renderSlide(recap, slide, slideIdx, totalSlides);
        };
        const aDeckPrev = document.getElementById('btn-adeck-prev');
        const aDeckNext = document.getElementById('btn-adeck-next');
        if (aDeckPrev) aDeckPrev.addEventListener('click', (e) => { e.stopPropagation(); moveArtistDeck(-1); });
        if (aDeckNext) aDeckNext.addEventListener('click', (e) => { e.stopPropagation(); moveArtistDeck(1); });

        // 아티스트 버블 콜라주 탭 재생
        stage.querySelectorAll('.wrapped-bub-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const ai = Number(btn.dataset.wbubIdx);
                const a = artists[ai];
                if (a) {
                    RecapBGMEngine.playForTrack(getArtistTrackFallback(a, tracks), tracks, { chapterKey: `wbub_${ai}`, forceRestart: true });
                }
            });
        });

        // 워프 타임머신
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
                        ? 'wrapped-tm-chip px-2.5 py-1 rounded-full text-[11px] font-black transition bg-lime-300 text-black scale-105 shadow-lg'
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
                }, 2900);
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
        const binge = resolveBingeDay(recap);
        const rep = resolveRepeatStreak(recap);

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

        drawRoundedRect(ctx, 64, 72, 310, 52, 26);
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

        drawRoundedRect(ctx, 56, 315, W - 112, 1135, 42);
        ctx.fillStyle = 'rgba(15, 18, 28, 0.82)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = 3;
        ctx.stroke();

        drawRoundedRect(ctx, 96, 360, W - 192, 175, 28);
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fill();
        ctx.fillStyle = pal.accent;
        ctx.font = '800 22px "Noto Sans KR", sans-serif';
        ctx.fillText('TOTAL LISTENING TIME', 130, 408);
        ctx.fillStyle = pal.accent;
        ctx.font = '900 68px "Noto Sans KR", sans-serif';
        ctx.fillText(`${(recap.totalMinutes || 0).toLocaleString()}분`, 130, 486);
        ctx.fillStyle = '#cbd5e1';
        ctx.font = '700 22px "Noto Sans KR", sans-serif';
        const subMeta = [
            `총 ${(recap.totalPlays || 0).toLocaleString()}회`,
            binge ? `폭주일 ${binge.plays}곡` : `최장 ${recap.longestStreak || 0}일 연속`,
            rep.consecutive ? `${rep.consecutive.count}회 연속반복` : '',
        ].filter(Boolean).join(' · ');
        ctx.fillText(truncateCanvasText(ctx, subMeta, W - 260), 130, 520);

        ctx.fillStyle = pal.accent2;
        ctx.font = '900 26px "Noto Sans KR", sans-serif';
        ctx.fillText('TOP 5 TRACKS', 96, 600);
        tracks.slice(0, 5).forEach((t, i) => {
            const y = 652 + i * 50;
            ctx.fillStyle = i === 0 ? pal.accent2 : '#94a3b8';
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
        isWaitingInteraction,
    };
})();
