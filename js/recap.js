/**
 * ============================================================================
 * [js/recap.js] 스튜디오 탭 (리캡 아카이브 · 풀스크린 스토리 · 결산 카드 · 콜라주)
 * - 결산 리포트 카드(Canvas PNG) & 3×3 앨범 커버 콜라주 생성/다운로드
 * - 재생 기록 CSV / JSON 내보내기 및 요약 텍스트 복사
 * - 주간·월간·연간 영구 리캡 아카이브(recap-archive.json)
 * - 풀스크린 리캡 스토리 뷰어 (퀴즈, 엉뚱 어워즈, 30초 BGM, 콘페티,
 *   카드/영수증/페스티벌 3종 요약 스타일 PNG 저장, GitHub Actions 원격 갱신)
 * ============================================================================
 */

        function drawRoundedRect(ctx, x, y, w, h, r) {
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.arcTo(x + w, y, x + w, y + h, r);
            ctx.arcTo(x + w, y + h, x, y + h, r);
            ctx.arcTo(x, y + h, x, y, r);
            ctx.arcTo(x, y, x + w, y, r);
            ctx.closePath();
        }

        function truncateCanvasText(ctx, text, maxWidth) {
            const str = String(text || '');
            if (ctx.measureText(str).width <= maxWidth) return str;
            let trimmed = str;
            while (trimmed.length > 1 && ctx.measureText(trimmed + '…').width > maxWidth) {
                trimmed = trimmed.slice(0, -1);
            }
            return trimmed + '…';
        }

        function renderRecapCanvas(data) {
            const canvas = document.getElementById('recap-canvas');
            const ctx = canvas.getContext('2d');
            const W = canvas.width;
            const H = canvas.height;

            const recapCardPalettes = [
                { name: '에메랄드 나이트', c0: '#0b2b1a', c1: '#101414', c2: '#061a11', accent: '#1DB954', bright: '#34d399', rgb: '29, 185, 84' },
                { name: '선셋 바이브',     c0: '#3b0d24', c1: '#1b1024', c2: '#2e140d', accent: '#fb7185', bright: '#fdba74', rgb: '251, 113, 133' },
                { name: '코발트 웨이브',   c0: '#0c1f3d', c1: '#0f172a', c2: '#1e1b4b', accent: '#38bdf8', bright: '#a78bfa', rgb: '56, 189, 248' },
                { name: '레트로 앰버',     c0: '#2e1d09', c1: '#171412', c2: '#29150b', accent: '#fbbf24', bright: '#fde047', rgb: '251, 191, 36' },
                { name: '사이버 라일락',   c0: '#2b0f3f', c1: '#131020', c2: '#0b2239', accent: '#c084fc', bright: '#2dd4bf', rgb: '192, 132, 252' },
                { name: '모노 누아르',     c0: '#1f1f23', c1: '#09090b', c2: '#18181b', accent: '#f4f4f5', bright: '#ff4d62', rgb: '255, 77, 98' },
            ];
            const palIdx = ((settings.recapBgIndex || 0) % recapCardPalettes.length + recapCardPalettes.length) % recapCardPalettes.length;
            const pal = recapCardPalettes[palIdx];

            const bgGrad = ctx.createLinearGradient(0, 0, W, H);
            bgGrad.addColorStop(0, pal.c0);
            bgGrad.addColorStop(0.5, pal.c1);
            bgGrad.addColorStop(1, pal.c2);
            ctx.fillStyle = bgGrad;
            ctx.fillRect(0, 0, W, H);

            const glow1 = ctx.createRadialGradient(140, 140, 10, 140, 140, 320);
            glow1.addColorStop(0, `rgba(${pal.rgb}, 0.32)`);
            glow1.addColorStop(1, `rgba(${pal.rgb}, 0)`);
            ctx.fillStyle = glow1;
            ctx.fillRect(0, 0, W, H);

            const glow2 = ctx.createRadialGradient(W - 120, H - 160, 10, W - 120, H - 160, 340);
            glow2.addColorStop(0, `rgba(${pal.rgb}, 0.22)`);
            glow2.addColorStop(1, `rgba(${pal.rgb}, 0)`);
            ctx.fillStyle = glow2;
            ctx.fillRect(0, 0, W, H);
            ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
            for (let py = 36; py < H; py += 44) {
                for (let px = 36; px < W; px += 44) {
                    ctx.beginPath(); ctx.arc(px, py, 2, 0, Math.PI * 2); ctx.fill();
                }
            }
            drawRoundedRect(ctx, 64, 68, 250, 46, 23);
            ctx.fillStyle = `rgba(${pal.rgb}, 0.2)`;
            ctx.fill();
            ctx.strokeStyle = `rgba(${pal.rgb}, 0.6)`;
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = pal.bright;
            ctx.font = '800 21px "Noto Sans KR", Inter, sans-serif';
            ctx.fillText('LISTENBRAINZ RECAP', 88, 98);

            ctx.fillStyle = '#ffffff';
            ctx.font = '900 50px "Noto Sans KR", Inter, sans-serif';
            ctx.fillText(truncateCanvasText(ctx, `${data.username || '나'}의`, W - 128), 64, 190);
            ctx.fillStyle = pal.accent;
            ctx.fillText(`${PERIOD_LABELS[state.period]} 음악 결산`, 64, 255);

            const drawStatBox = (x, y, w, h, label, value, accent) => {
                drawRoundedRect(ctx, x, y, w, h, 28);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
                ctx.fill();
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
                ctx.lineWidth = 2;
                ctx.stroke();

                ctx.fillStyle = '#94a3b8';
                ctx.font = '700 22px "Noto Sans KR", sans-serif';
                ctx.fillText(label, x + 28, y + 48);

                ctx.fillStyle = accent;
                ctx.font = '900 44px "Noto Sans KR", sans-serif';
                ctx.fillText(truncateCanvasText(ctx, value, w - 56), x + 28, y + 112);
            };

            drawStatBox(64, 305, 372, 148, '총 재생 곡수', `${data.totalListens.toLocaleString()}곡`, '#ffffff');
            drawStatBox(464, 305, 372, 148, '추정 청취 시간', formatMinutesKR(data.estimatedMinutes), '#1ed760');

            drawRoundedRect(ctx, 64, 485, W - 128, 445, 32);
            ctx.fillStyle = 'rgba(10, 12, 19, 0.65)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.lineWidth = 2;
            ctx.stroke();

            ctx.fillStyle = '#1DB954';
            ctx.font = '800 24px "Noto Sans KR", sans-serif';
            ctx.fillText('🏆 TOP 3 아티스트', 100, 542);

            const topA = data.topArtists.slice(0, 3);
            if (topA.length === 0) {
                ctx.fillStyle = '#64748b';
                ctx.font = '600 24px "Noto Sans KR", sans-serif';
                ctx.fillText('아직 집계된 아티스트가 없습니다', 100, 595);
            } else {
                topA.forEach((a, i) => {
                    const y = 595 + i * 50;
                    ctx.fillStyle = i === 0 ? '#fb923c' : '#e2e8f0';
                    ctx.font = '800 27px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `${i + 1}. ${a.name}`, 520), 100, y);
                    ctx.fillStyle = '#94a3b8';
                    ctx.textAlign = 'right';
                    ctx.fillText(`${a.count}회`, W - 100, y);
                    ctx.textAlign = 'left';
                });
            }

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.beginPath();
            ctx.moveTo(100, 735);
            ctx.lineTo(W - 100, 735);
            ctx.stroke();

            ctx.fillStyle = '#1ed760';
            ctx.font = '800 24px "Noto Sans KR", sans-serif';
            ctx.fillText('🔥 최애 곡 TOP 3', 100, 785);

            const topT = data.topTracks.slice(0, 3);
            if (topT.length === 0) {
                ctx.fillStyle = '#64748b';
                ctx.font = '600 24px "Noto Sans KR", sans-serif';
                ctx.fillText('아직 집계된 곡이 없습니다', 100, 838);
            } else {
                topT.forEach((t, i) => {
                    const y = 838 + i * 38;
                    ctx.fillStyle = '#ffffff';
                    ctx.font = '700 23px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `${i + 1}. ${t.track} — ${t.artist}`, W - 210), 100, y);
                });
            }

            const maxH = Math.max(...data.hourly);
            const peakText = maxH > 0 ? `🌙 ${formatHourKR(data.hourly.indexOf(maxH))} · ${getPersonaByHour(data.hourly.indexOf(maxH))}` : data.dnaTitle;
            ctx.fillStyle = '#34d399';
            ctx.font = '800 25px "Noto Sans KR", sans-serif';
            ctx.fillText(truncateCanvasText(ctx, peakText, W - 128), 64, 995);

            ctx.fillStyle = '#64748b';
            ctx.font = '600 20px "Noto Sans KR", Inter, sans-serif';
            ctx.fillText(`ListenBrainz KR · ${new Date().toLocaleDateString('ko-KR')} 생성`, 64, 1060);
        }

        function loadCrossOriginImage(url) {
            return new Promise((resolve) => {
                if (!url) return resolve(null);
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => resolve(img);
                img.onerror = () => resolve(null);
                img.src = url;
            });
        }

        async function renderCollageCanvas(data) {
            const canvas = document.getElementById('collage-canvas');
            const ctx = canvas.getContext('2d');
            const SIZE = canvas.width;
            const CELL = SIZE / 3;
            const showLabels = document.getElementById('collage-show-labels').checked;

            ctx.fillStyle = '#090b10';
            ctx.fillRect(0, 0, SIZE, SIZE);

            const items = (data.topAlbums.length >= 3 ? data.topAlbums : data.topTracks).slice(0, 9);

            for (let i = 0; i < 9; i++) {
                const col = i % 3;
                const row = Math.floor(i / 3);
                const x = col * CELL;
                const y = row * CELL;
                const item = items[i];

                if (!item) {
                    ctx.fillStyle = '#12151f';
                    ctx.fillRect(x + 2, y + 2, CELL - 4, CELL - 4);
                    ctx.fillStyle = '#242b3d';
                    ctx.font = '800 44px Inter, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText('♪', x + CELL / 2, y + CELL / 2 + 16);
                    ctx.textAlign = 'left';
                    continue;
                }

                const title = item.title || item.track || '';
                const artist = item.artist || '';
                const [c1, c2] = getGradientBySeed(artist + title);

                const g = ctx.createLinearGradient(x, y, x + CELL, y + CELL);
                g.addColorStop(0, c1);
                g.addColorStop(1, c2);
                ctx.fillStyle = g;
                ctx.fillRect(x, y, CELL, CELL);

                const url = getCachedArtwork(artist, item.track || title, item.caaReleaseMbid, item.caaId);
                const img = await loadCrossOriginImage(url);
                if (img) {
                    ctx.drawImage(img, x, y, CELL, CELL);
                } else {
                    ctx.fillStyle = 'rgba(255,255,255,0.22)';
                    ctx.font = '900 110px "Noto Sans KR", Inter, sans-serif';
                    ctx.textAlign = 'center';
                    ctx.fillText((title || artist || '♪').charAt(0).toUpperCase(), x + CELL / 2, y + CELL / 2 + 32);
                    ctx.textAlign = 'left';
                }

                if (showLabels) {
                    const fade = ctx.createLinearGradient(x, y + CELL - 120, x, y + CELL);
                    fade.addColorStop(0, 'rgba(0,0,0,0)');
                    fade.addColorStop(1, 'rgba(0,0,0,0.88)');
                    ctx.fillStyle = fade;
                    ctx.fillRect(x, y + CELL - 120, CELL, 120);

                    ctx.fillStyle = '#ffffff';
                    ctx.font = '800 22px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, title, CELL - 28), x + 14, y + CELL - 42);

                    ctx.fillStyle = '#cbd5e1';
                    ctx.font = '600 17px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, artist, CELL - 28), x + 14, y + CELL - 16);
                }

                ctx.strokeStyle = 'rgba(9, 11, 16, 0.7)';
                ctx.lineWidth = 3;
                ctx.strokeRect(x, y, CELL, CELL);
            }
        }

        function downloadCanvasAsPNG(canvasId, filename) {
            const canvas = document.getElementById(canvasId);
            try {
                const dataUrl = canvas.toDataURL('image/png');
                const a = document.createElement('a');
                a.href = dataUrl;
                a.download = filename;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                showToast('PNG 이미지가 저장되었습니다!', 'success');
            } catch (err) {
                console.error('PNG 저장 오류:', err);
                showToast('이미지 보안 제한으로 저장에 실패했습니다. 다시 그리기 후 시도해 주세요.', 'error');
            }
        }

        function exportLogs(format) {
            const logs = state.computed ? state.computed.recentListens : [];
            if (logs.length === 0) {
                showToast('내보낼 재생 기록이 없습니다.', 'error');
                return;
            }

            const dateTag = getLocalDateKey(new Date());
            const userTag = getActiveUsername() || 'user';
            let content = '', mime = '', ext = '';

            if (format === 'csv') {
                const header = '재생시각,아티스트,곡명,앨범명\n';
                const rows = logs.map(l => {
                    const esc = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
                    return [esc(formatExactDateKR(l.listenedAt)), esc(l.artist), esc(l.track), esc(l.album)].join(',');
                }).join('\n');
                content = '\uFEFF' + header + rows;
                mime = 'text/csv;charset=utf-8;';
                ext = 'csv';
            } else {
                content = JSON.stringify(logs, null, 2);
                mime = 'application/json;charset=utf-8;';
                ext = 'json';
            }

            try {
                const blob = new Blob([content], { type: mime });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `listenbrainz_${userTag}_${dateTag}.${ext}`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
                showToast(`${logs.length}곡 기록을 ${ext.toUpperCase()} 파일로 저장했습니다!`, 'success');
            } catch {
                showToast('파일 내보내기에 실패했습니다.', 'error');
            }
        }

        function copyRecapText() {
            const d = state.computed;
            if (!d) return;
            const topA = d.topArtists[0] ? `${d.topArtists[0].name} (${d.topArtists[0].count}회)` : '없음';
            const topT = d.topTracks[0] ? `${d.topTracks[0].track} — ${d.topTracks[0].artist}` : '없음';

            const text = [
                `🎧 [${d.username || '내'}] ${PERIOD_LABELS[state.period]} 음악 결산`,
                `• 재생 곡수: ${d.totalListens.toLocaleString()}곡 (${formatMinutesKR(d.estimatedMinutes)})`,
                `• 최애 아티스트: ${topA}`,
                `• 최애 곡: ${topT}`,
                `• 연속 스트릭: ${d.streakDays}일`,
                d.username ? `• 프로필: https://listenbrainz.org/user/${d.username}/` : ''
            ].filter(Boolean).join('\n');

            copyTextToClipboard(text, '요약 텍스트를 클립보드에 복사했습니다!');
        }


        const recapArchiveState = {
            data: null, loading: false, type: 'weekly', selectedYear: '',
            activeStory: null, slideIndex: 0, slides: [],
            themeIndex: 0, paused: false, autoTimer: null, bgmMuted: false, summaryStyle: 'card', quizAnswered: false, quizPickedIdx: -1, sessionCopy: null,
        };
        const STORY_THEMES = [
            { name: '네온 팝', pattern: 'story-pattern-dots', exportColors: ['#56ccf2', '#f0f9ff', '#fef08a'], bgs: ['linear-gradient(155deg,#38bdf8 0%,#c4b5fd 52%,#fbcfe8 100%)','linear-gradient(160deg,#f472b6 0%,#fde68a 52%,#a7f3d0 100%)','linear-gradient(155deg,#fb7185 0%,#f9a8d4 48%,#c7d2fe 100%)','linear-gradient(160deg,#60a5fa 0%,#a5f3fc 52%,#f0abfc 100%)','linear-gradient(155deg,#fda4af 0%,#fef3c7 50%,#bfdbfe 100%)'] },
            { name: '선셋 바이브', pattern: 'story-pattern-diag', exportColors: ['#ff7e5f', '#feb47b', '#ffd1dc'], bgs: ['linear-gradient(160deg,#ff6b6b 0%,#ffa07a 52%,#ffe66d 100%)','linear-gradient(155deg,#f97316 0%,#fb7185 50%,#f5d0fe 100%)','linear-gradient(160deg,#fb923c 0%,#fde047 52%,#fca5a5 100%)','linear-gradient(155deg,#ec4899 0%,#f43f5e 48%,#fcd34d 100%)','linear-gradient(160deg,#fda4af 0%,#fdba74 52%,#fef08a 100%)'] },
            { name: '오로라 민트', pattern: 'story-pattern-grid', exportColors: ['#34d399', '#a7f3d0', '#7dd3fc'], bgs: ['linear-gradient(160deg,#10b981 0%,#6ee7b7 48%,#93c5fd 100%)','linear-gradient(155deg,#06b6d4 0%,#67e8f9 50%,#bbf7d0 100%)','linear-gradient(160deg,#2dd4bf 0%,#a5f3fc 52%,#ddd6fe 100%)','linear-gradient(155deg,#22c55e 0%,#bef264 52%,#99f6e4 100%)','linear-gradient(160deg,#34d399 0%,#bae6fd 52%,#fef08a 100%)'] },
            { name: '코발트 웨이브', pattern: 'story-pattern-rings', exportColors: ['#6366f1', '#93c5fd', '#c4b5fd'], bgs: ['linear-gradient(160deg,#4f46e5 0%,#818cf8 50%,#bae6fd 100%)','linear-gradient(155deg,#2563eb 0%,#60a5fa 50%,#e0e7ff 100%)','linear-gradient(160deg,#7c3aed 0%,#a78bfa 50%,#93c5fd 100%)','linear-gradient(155deg,#0284c7 0%,#38bdf8 50%,#ddd6fe 100%)','linear-gradient(160deg,#6366f1 0%,#a5b4fc 50%,#fbcfe8 100%)'] },
            { name: '레트로 크림', pattern: 'story-pattern-dots', exportColors: ['#fde68a', '#fed7aa', '#bbf7d0'], bgs: ['linear-gradient(160deg,#f59e0b 0%,#fde68a 52%,#fef3c7 100%)','linear-gradient(155deg,#fb923c 0%,#fed7aa 50%,#d9f99d 100%)','linear-gradient(160deg,#eab308 0%,#fef08a 52%,#fecdd3 100%)','linear-gradient(155deg,#f472b6 0%,#fde68a 52%,#e0f2fe 100%)','linear-gradient(160deg,#fbbf24 0%,#fed7aa 52%,#bae6fd 100%)'] },
            { name: '베리 드림', pattern: 'story-pattern-grid', exportColors: ['#c084fc', '#f472b6', '#e0e7ff'], bgs: ['linear-gradient(160deg,#9333ea 0%,#e879f9 50%,#fbcfe8 100%)','linear-gradient(155deg,#db2777 0%,#f472b6 50%,#ddd6fe 100%)','linear-gradient(160deg,#a855f7 0%,#c084fc 50%,#bae6fd 100%)','linear-gradient(155deg,#ec4899 0%,#fda4af 50%,#e9d5ff 100%)','linear-gradient(160deg,#c084fc 0%,#f9a8d4 50%,#fef08a 100%)'] },
        ];
        function pickThemeIndexForRecap(recap) {
            const key = String((recap && recap.key) || 'default');
            let h = 0;
            for (let i = 0; i < key.length; i++) h = key.charCodeAt(i) + ((h << 5) - h);
            return Math.abs(h) % STORY_THEMES.length;
        }

        const STORY_MATRIX_ANIMALS = [
            ['🦜', '🦆', '🐉'],
            ['🐶', '🦖', '🐬'],
            ['🐢', '🐼', '🐱'],
        ];

        function maybeAutoOpenRecapFromURL() {
            if (recapArchiveState.autoOpenedFromUrl || !recapArchiveState.data) return;
            const params = new URLSearchParams(window.location.search);
            const rtype = (params.get('recap') || '').trim().toLowerCase();
            if (!['weekly', 'monthly', 'yearly'].includes(rtype)) return;

            const rkey = (params.get('key') || '').trim();
            let found = getRecapUserBucket();
            if (!found) {
                const usersObj = (recapArchiveState.data && recapArchiveState.data.users) || {};
                const keys = Object.keys(usersObj);
                if (keys.length > 0) found = { username: keys[0], bucket: usersObj[keys[0]] };
            }
            if (!found || !found.bucket) return;

            const periodMap = found.bucket[rtype] || {};
            const allKeys = Object.keys(periodMap).sort().reverse();
            const targetKey = (rkey && periodMap[rkey]) ? rkey : allKeys[0];
            if (!targetKey || !periodMap[targetKey]) return;

            recapArchiveState.autoOpenedFromUrl = true;
            recapArchiveState.type = rtype;
            renderRecapArchivePanel();
            openRecapStory(periodMap[targetKey]);

            try {
                params.delete('recap');
                params.delete('key');
                const qs = params.toString();
                const cleanUrl = `${window.location.pathname}${qs ? '?' + qs : ''}${window.location.hash || ''}`;
                window.history.replaceState({}, '', cleanUrl);
            } catch {}
        }

        async function loadRecapArchive(force = false) {
            if (!force && recapArchiveState.data) {
                renderRecapArchivePanel();
                maybeAutoOpenRecapFromURL();
                return;
            }
            if (recapArchiveState.loading) return;
            recapArchiveState.loading = true;
            renderRecapArchivePanel();

            try {
                const res = await fetch(`./recap-archive.json?t=${Date.now()}`);
                if (!res.ok) throw new Error('NO_ARCHIVE');
                recapArchiveState.data = await res.json();
            } catch {
                recapArchiveState.data = null;
            } finally {
                recapArchiveState.loading = false;
                renderRecapArchivePanel();
                maybeAutoOpenRecapFromURL();
            }
        }

        (function initRecapDeepLink() {
            const run = () => {
                const params = new URLSearchParams(window.location.search);
                if (params.get('recap')) {
                    setTimeout(() => loadRecapArchive(false), 150);
                }
            };
            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', run);
            } else {
                run();
            }
        })();

        function getRecapUserBucket() {
            const active = (getActiveUsername() || '').trim().toLowerCase();
            if (!active) return null;
            const usersObj = (recapArchiveState.data && recapArchiveState.data.users) || {};
            const keys = Object.keys(usersObj);
            const matchedKey = keys.find(k => k.toLowerCase() === active);
            if (!matchedKey) return null;
            return { username: matchedKey, bucket: usersObj[matchedKey] };
        }

        function buildLiveFallbackStory() {
            const d = state.computed;
            if (!d || d.totalListens === 0) return null;
            const topTracks = (d.topTracks || []).slice(0, 5).map(t => ({
                track: t.track,
                artist: t.artist,
                plays: t.count,
                minutes: Math.max(1, Math.round(t.count * 3.5)),
                artwork: getCachedArtwork(t.artist, t.track, t.caaReleaseMbid, t.caaId) || '',
            }));
            const topArtists = (d.topArtists || []).slice(0, 5).map(a => ({
                artist: a.name,
                plays: a.count,
                minutes: Math.max(1, Math.round(a.count * 3.5)),
                sharePct: Math.round((a.count / Math.max(1, d.totalListens)) * 100),
                artwork: '',
            }));
            const topGenres = (d.genreBreakdown || []).slice(0, 5).map(g => ({
                genre: g.name,
                plays: g.count,
                pct: g.pct,
            }));
            return {
                key: state.period,
                label: `${PERIOD_LABELS[state.period]} 미리보기`,
                subLabel: '실시간 로드된 최근 기록 기준',
                totalMinutes: Math.max(1, d.estimatedMinutes || 0),
                totalPlays: d.totalListens,
                uniqueTracks: topTracks.length,
                uniqueArtists: d.uniqueArtists,
                activeDays: d.streakDays || 1,
                longestStreak: d.streakDays || 1,
                topTracks,
                topArtists,
                topGenres,
                topArtistCalendar: null,
                personality: {
                    row: 2, col: 2,
                    yLabel: '일관형', xLabel: '역동적',
                    title: d.dnaTitle || '역동적인 일관형',
                    desc: d.dnaSub || '좋아하는 곡을 집중 감상하는 스타일',
                    emoji: '🐱',
                    diversityPct: 50,
                },
                prev: null,
            };
        }

        function renderRecapArchivePanel() {
            const metaEl = document.getElementById('recap-archive-meta');
            const yearChipsEl = document.getElementById('recap-year-chips');
            const gridEl = document.getElementById('recap-period-grid');
            if (!gridEl) return;

            document.querySelectorAll('.recap-type-btn').forEach(btn => {
                const active = btn.dataset.rtype === recapArchiveState.type;
                btn.className = active
                    ? 'recap-type-btn py-2 rounded-xl text-xs font-extrabold bg-sp-green text-sp-fg transition'
                    : 'recap-type-btn py-2 rounded-xl text-xs font-bold text-slate-400 hover:text-white transition';
            });

            if (recapArchiveState.loading) {
                gridEl.innerHTML = `<div class="col-span-full py-8 text-center text-xs text-slate-400">🎬 리캡 아카이브를 불러오는 중입니다...</div>`;
                return;
            }

            const found = getRecapUserBucket();
            if (!found) {
                metaEl.textContent = '아직 생성된 리캡 아카이브가 없습니다. 워크플로우 1회 실행 후 자동 누적됩니다.';
                yearChipsEl.innerHTML = '';
                gridEl.innerHTML = `
                    <div class="col-span-full rounded-2xl bg-lb-bg border border-lb-border p-4 text-center space-y-3">
                        <p class="text-xs text-slate-400">GitHub Actions에서 <strong class="text-white">Update Music Recap Archive</strong>를 1회 실행하면<br>주차별(1~52주) · 월별(1~12월) · 연도별 리캡이 영구 저장됩니다.</p>
                        <button id="btn-preview-live-story" type="button"
                            class="px-4 py-2 rounded-xl bg-sp-green hover:bg-sp-greenBright text-sp-fg text-xs font-extrabold shadow transition active:scale-95">
                            ✨ 현재 기록으로 리캡 스토리 미리보기
                        </button>
                    </div>
                `;
                const pvBtn = document.getElementById('btn-preview-live-story');
                if (pvBtn) {
                    pvBtn.addEventListener('click', () => {
                        const fb = buildLiveFallbackStory();
                        if (!fb) {
                            showToast('먼저 재생 기록을 불러와 주세요.', 'error');
                            return;
                        }
                        openRecapStory(fb);
                    });
                }
                return;
            }

            metaEl.textContent = `@${found.username} · 누적 ${(found.bucket.totalListens || 0).toLocaleString()}곡 · 갱신 ${recapArchiveState.data.updatedAt || ''}`;

            const periodMap = found.bucket[recapArchiveState.type] || {};
            const allKeys = Object.keys(periodMap).sort().reverse();

            if (allKeys.length === 0) {
                yearChipsEl.innerHTML = '';
                gridEl.innerHTML = `<div class="col-span-full py-8 text-center text-xs text-slate-500">해당 구분에 기록된 리캡이 아직 없습니다.</div>`;
                return;
            }

            let filteredKeys = allKeys;
            if (recapArchiveState.type !== 'yearly') {
                const years = Array.from(new Set(allKeys.map(k => k.slice(0, 4)))).sort((a, b) => Number(b) - Number(a));
                if (!years.includes(recapArchiveState.selectedYear)) {
                    recapArchiveState.selectedYear = years[0];
                }
                yearChipsEl.innerHTML = years.map(y => {
                    const active = recapArchiveState.selectedYear === y;
                    return `<button type="button" data-ryear="${y}" class="recap-year-btn px-3 py-1 rounded-full text-xs font-extrabold transition shrink-0 ${active ? 'bg-white text-lb-bg shadow' : 'bg-lb-bg border border-lb-border text-slate-300 hover:bg-lb-elevated'}">${y}년</button>`;
                }).join('');
                yearChipsEl.querySelectorAll('.recap-year-btn').forEach(btn => {
                    btn.addEventListener('click', () => {
                        recapArchiveState.selectedYear = btn.dataset.ryear;
                        renderRecapArchivePanel();
                    });
                });
                filteredKeys = allKeys.filter(k => k.startsWith(recapArchiveState.selectedYear));
            } else {
                yearChipsEl.innerHTML = '';
            }

            gridEl.innerHTML = filteredKeys.map(k => {
                const item = periodMap[k];
                const topArtist = (item.topArtists && item.topArtists[0]) ? item.topArtists[0].artist : '-';
                const emoji = (item.personality && item.personality.emoji) || '🎧';
                const shortTitle = recapArchiveState.type === 'weekly'
                    ? item.label.replace(/^\d{4}년\s*/, '')
                    : recapArchiveState.type === 'monthly'
                        ? item.label.replace(/^\d{4}년\s*/, '')
                        : item.label;
                return `
                    <button type="button" data-rkey="${escapeHTML(k)}"
                        class="recap-period-card group text-left p-3.5 rounded-2xl bg-lb-bg/90 hover:bg-lb-elevated border border-lb-border hover:border-sp-green/60 transition active:scale-[0.98] space-y-1.5">
                        <div class="flex items-center justify-between gap-1">
                            <span class="text-sm font-black text-white group-hover:text-sp-green transition">${escapeHTML(shortTitle)}</span>
                            <span class="text-base">${emoji}</span>
                        </div>
                        <p class="text-[10px] text-slate-500 truncate">${escapeHTML(item.subLabel || '')}</p>
                        <div class="pt-1 border-t border-lb-border/60 flex items-center justify-between text-[11px]">
                            <span class="font-extrabold text-lb-orange">${(item.totalMinutes || 0).toLocaleString()}분</span>
                            <span class="text-slate-400 truncate max-w-[60%]">${escapeHTML(topArtist)}</span>
                        </div>
                    </button>
                `;
            }).join('');

            gridEl.querySelectorAll('.recap-period-card').forEach(btn => {
                btn.addEventListener('click', () => {
                    const item = periodMap[btn.dataset.rkey];
                    if (item) openRecapStory(item);
                });
            });
        }

        // =====================================================================
        // 🎲 리캡 랜덤 문구 조합기 · 퀴즈 · 어워즈 · BGM · 3종 요약 스타일 엔진
        // =====================================================================
        const storyPreviewCache = {};

        function pickRandom(arr) {
            return arr[Math.floor(Math.random() * arr.length)];
        }

        function buildRandomTimeAnalogy(mins) {
            const m = Math.max(1, Number(mins) || 1);
            const pool = [
                { icon: '🚄', text: `서울↔부산 KTX 약 ${(m / 160).toFixed(1)}번 탈 시간` },
                { icon: '🎬', text: `영화 약 ${(m / 120).toFixed(1)}편 정주행할 시간` },
                { icon: '✈️', text: `인천↔도쿄 비행기 ${(m / 145).toFixed(1)}번 날아갈 시간` },
                { icon: '🍜', text: `라면 약 ${Math.max(1, Math.round(m / 4)).toLocaleString()}봉지 끓일 시간` },
                { icon: '📺', text: `드라마 약 ${(m / 60).toFixed(1)}화 정주행할 시간` },
                { icon: '⚾', text: `야구 경기 약 ${(m / 180).toFixed(1)}게임 풀관람할 시간` },
                { icon: '☕', text: `아이스 아메리카노 ${Math.max(1, Math.round(m / 30))}잔 느긋하게 마실 시간` },
                { icon: '🏃', text: `마라톤 풀코스 약 ${(m / 240).toFixed(1)}번 뛸 시간` },
            ];
            return pickRandom(pool);
        }

        function buildRandomAwards(recap) {
            const awards = [];
            const t1 = (recap.topTracks || [])[0];
            const a1 = (recap.topArtists || [])[0];
            const g1 = (recap.topGenres || [])[0];
            const totalPlays = Math.max(1, recap.totalPlays || 1);

            // 1) 한 곡 패기 / 무한반복 상
            if (t1) {
                const share = Math.round((t1.plays / totalPlays) * 100);
                const title = pickRandom(['🔁 한 곡 패기상', '💿 리플레이 버튼 파괴상', '🎧 고막 점령상', '🔂 무한반복 장인상']);
                const comment = pickRandom([
                    `이 노래에 무슨 일 있었나요? ${t1.plays}번이나 돌렸네요`,
                    `전체 재생의 ${share}%를 혼자 씹어먹은 집착의 1위곡`,
                    `전주 1초만 나와도 자동 흥얼거림 예약 완료 (${t1.plays}회)`,
                    `이쯤 되면 이 노래 저작권 지분 0.01% 인정해줘야 함`,
                ]);
                awards.push({ badge: title, winner: `${t1.track}`, sub: t1.artist, comment });
            }

            // 2) 이전 기간 대비 떡상상 / 식어버린 사랑상 (비교 데이터 있을 때)
            const prevArtists = (recap.prev && recap.prev.topArtists) || [];
            const curArtists = recap.topArtists || [];
            if (prevArtists.length > 0 && curArtists.length > 0) {
                const prevMap = new Map(prevArtists.map((a, i) => [a.artist.toLowerCase(), i + 1]));
                const curMap = new Map(curArtists.map((a, i) => [a.artist.toLowerCase(), i + 1]));

                const newcomer = curArtists.find(a => !prevMap.has(a.artist.toLowerCase()));
                const dropped = prevArtists.find(a => !curMap.has(a.artist.toLowerCase()));

                if (newcomer) {
                    awards.push({
                        badge: pickRandom(['🔥 갑분 떡상상', '🚀 차트 급발진상', '⚡ 갑자기 꽂힌 가수상']),
                        winner: newcomer.artist,
                        sub: `${recap.prev.label}엔 없던 새 얼굴`,
                        comment: pickRandom([
                            `지난 기간엔 안 보이더니 갑자기 TOP ${curMap.get(newcomer.artist.toLowerCase())} 입성!`,
                            `한 번 듣더니 그대로 입덕해버린 ${newcomer.plays}회 재생`,
                            `이번 기간 알고리즘이 제대로 일한 주인공`,
                        ]),
                    });
                }
                if (dropped) {
                    awards.push({
                        badge: pickRandom(['🧊 식어버린 사랑상', '💨 어디 가셨나요상', '❄️ 잠깐 멀어진 최애상']),
                        winner: dropped.artist,
                        sub: `${recap.prev.label} ${prevMap.get(dropped.artist.toLowerCase())}위 → 순위권 밖`,
                        comment: pickRandom([
                            `지난번엔 그렇게 좋아하더니 이번엔 쿨하게 손절(?)`,
                            `잠깐 권태기 온 듯한 최애... 조만간 다시 찾을 예정`,
                            `사람 마음이란 참 갈대 같다는 걸 보여준 기록`,
                        ]),
                    });
                }
            } else if (a1) {
                awards.push({
                    badge: pickRandom(['👑 최애 몰빵상', '💖 일편단심 리스너상', '🎤 공식 팬클럽 1호상']),
                    winner: a1.artist,
                    sub: `전체 청취의 ${a1.sharePct || 0}% 차지`,
                    comment: pickRandom([
                        `플레이리스트 틀면 열에 ${Math.max(1, Math.round((a1.sharePct || 10) / 10))}번은 이 가수 목소리`,
                        `${a1.minutes}분 동안 귀 호강 제대로 시켜준 최애`,
                        `다른 가수들이 질투할 정도의 압도적 지분율`,
                    ]),
                });
            }

            // 3) 장르 / 다양성 어워즈
            const divPct = (recap.personality && recap.personality.diversityPct) || 50;
            if (g1 && g1.pct >= 45) {
                awards.push({
                    badge: pickRandom(['🎯 장르 외길상', '🍱 지독한 편식상', '🧭 취향 확고상']),
                    winner: `${g1.genre} (${g1.pct}%)`,
                    sub: `다양성 지수 ${divPct}%`,
                    comment: pickRandom([
                        `이 정도면 ${g1.genre} 홍보대사 위촉장 받아야 할 수준`,
                        `한 우물만 깊게 파는 뚝심 있는 리스닝 스타일`,
                    ]),
                });
            } else {
                awards.push({
                    badge: divPct >= 65 ? pickRandom(['🌍 잡식성 리스너상', '🧭 음악 콜럼버스상']) : pickRandom(['⚖️ 황금 밸런스상', '🎚️ 취향 조율사상']),
                    winner: `곡 다양성 ${divPct}%`,
                    sub: `${(recap.uniqueArtists || 0).toLocaleString()}명의 아티스트 탐색`,
                    comment: divPct >= 65
                        ? pickRandom(['신곡부터 명곡까지 가리지 않고 다 섭렵하는 귀', '플레이리스트가 지루할 틈이 없는 탐험가 타입'])
                        : pickRandom(['최애곡 반복과 신곡 탐험 사이의 완벽한 줄타기', '익숙함과 새로움을 기가 막히게 섞어 듣는 스타일']),
                });
            }

            return awards.slice(0, 3);
        }

        function generateStorySessionCopy(recap) {
            const t1 = (recap.topTracks || [])[0];
            const a1 = (recap.topArtists || [])[0];
            const streak = recap.longestStreak || 0;

            const introHead = pickRandom([
                `${recap.label}의 사운드트랙이 도착했어요`,
                `${recap.label} 봉인 해제! 뭐 들었나 볼까요?`,
                `귀가 기억하는 ${recap.label} 음악 결산`,
                `스킵 없이 달려온 ${recap.label} 플레이리스트`,
                `${recap.label}, 내 고막을 점령한 기록들`,
                `이번 ${recap.label} 팩트 체크 가볼까요?`,
            ]);
            const introEmoji = pickRandom(['🎧✨', '💿🔥', '🎵🚀', '📻⚡', '🎤🌈', '🪩🎶']);
            const timeHead = pickRandom([
                '이 기간 동안 음악과 함께한 시간',
                '이어폰·스피커가 열일한 총 시간',
                '고막이 호강한 누적 시간은...',
                '재생 버튼 눌러둔 총 시간 공개!',
            ]);
            const streakLine = streak >= 7
                ? pickRandom([
                    `🔥 무려 ${streak}일 연속 출석! 음악 없인 못 사는 타입`,
                    `🔥 ${streak}일간 하루도 안 빠지고 재생 완료!`,
                    `🔥 ${streak}일 연속 스트릭 달성 — 이 구역 성실 리스너`,
                ])
                : pickRandom([
                    `🔥 최장 ${streak}일 연속으로 음악과 함께했어요`,
                    `🔥 ${streak}일 연속 리듬 타기 성공!`,
                    `🔥 연속 ${streak}일 기록! 다음엔 더 길게 가볼까요?`,
                ]);
            const track1Head = pickRandom([
                `${recap.label} 고막 지분 1위곡`,
                '재생 버튼 닳도록 들은 그 노래',
                '이 기간의 공식 테마곡은 바로...',
                `${recap.label} 가장 많이 들은 노래`,
            ]);
            const track1Roast = t1 ? pickRandom([
                `"${t1.plays}번이나 들었으면 거의 외웠겠는데요?"`,
                `"전주만 나와도 자동 흥얼거림 유발곡"`,
                `"이 노래 틀 때마다 기분 좋아지는 거 맞죠?"`,
                `"이 기간의 BGM 담당, ${t1.minutes}분 열일 완료!"`,
                `"무한반복 눌러두고 멍때리기 딱 좋은 1위곡"`,
            ]) : '';
            const artist1Head = pickRandom([
                '이 기간의 절대적 최애 아티스트',
                '내 플레이리스트를 지배한 목소리',
                '가장 오래 함께한 아티스트는...',
                '이쯤 되면 찐팬 인증! 1위 아티스트',
            ]);
            const artist1Roast = a1 ? pickRandom([
                `내 청취의 ${a1.sharePct}%를 혼자 책임졌어요`,
                `${a1.minutes.toLocaleString()}분 동안 귀 호강 제대로 시켜준 최애`,
                `플레이리스트 틀면 자꾸 이 가수 노래가 나오네요`,
                `총 ${a1.plays}회 재생! 팬심 제대로 증명 완료`,
            ]) : '';
            const quizPrompt = pickRandom([
                `🎯 깜짝 퀴즈! ${recap.label} 1위곡은?`,
                '🤔 기억력 테스트! 가장 많이 들은 노래는?',
                '🎰 찍어보세요! 내 고막을 점령한 1위는?',
                '🕵️ 팩트 체크! 진짜 1위곡을 맞혀보세요',
            ]);
            const quizCorrect = pickRandom([
                '🎉 정답! 역시 귀가 정확히 기억하네요!',
                '🔥 소름... 한 번에 맞히셨어요!',
                '👑 찐 리스너 인정! 완벽한 정답입니다',
                '✨ 역시 최애곡은 못 속이죠! 정답!',
            ]);
            const quizWrong = pickRandom([
                '😜 의외죠? 사실 진짜 1위는 따로 있었어요!',
                '🫢 땡! 마음속 1위랑 실제 1위는 달랐네요',
                '🤣 아쉽지만 오답! 손가락이 더 많이 누른 곡은...',
                '🙃 반전 결과! 의외로 이 노래를 제일 많이 들었어요',
            ]);

            // 퀴즈 후보 4곡 셔플 준비
            let quizOptions = [];
            if (recap.topTracks && recap.topTracks.length >= 2) {
                quizOptions = recap.topTracks.slice(0, Math.min(4, recap.topTracks.length)).map((t, i) => ({
                    track: t.track,
                    artist: t.artist,
                    plays: t.plays,
                    artwork: t.artwork,
                    isAnswer: i === 0,
                }));
                for (let i = quizOptions.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [quizOptions[i], quizOptions[j]] = [quizOptions[j], quizOptions[i]];
                }
            }

            return {
                introHead,
                introEmoji,
                timeHead,
                timeAnalogy: buildRandomTimeAnalogy(recap.totalMinutes),
                streakLine,
                track1Head,
                track1Roast,
                artist1Head,
                artist1Roast,
                quizPrompt,
                quizCorrect,
                quizWrong,
                quizOptions,
                awards: buildRandomAwards(recap),
            };
        }

        async function loadAndPlayStoryBGM(recap) {
            const audio = document.getElementById('story-bgm-audio');
            const pill = document.getElementById('story-bgm-pill');
            const lbl = document.getElementById('story-bgm-label');
            const btn = document.getElementById('btn-story-bgm');
            if (!audio) return;

            audio.pause();
            audio.currentTime = 0;
            if (pill) pill.classList.add('hidden');

            const t1 = (recap.topTracks || [])[0];
            if (!t1) return;

            const key = `${(t1.artist || '').toLowerCase()}|||${(t1.track || '').toLowerCase()}`;
            let previewUrl = storyPreviewCache[key];

            if (previewUrl === undefined) {
                try {
                    const cleanA = String(t1.artist || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                    const cleanT = String(t1.track || '').replace(/\(.*?\)|\[.*?\]/g, '').trim();
                    const q = `${cleanA} ${cleanT}`.trim();
                    previewUrl = '';
                    for (const country of ['&country=KR', '']) {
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
                } catch {
                    previewUrl = '';
                }
                storyPreviewCache[key] = previewUrl;
            }

            // 모달이 이미 닫혔거나 다른 리캡으로 바뀌었으면 중단
            const modal = document.getElementById('recap-story-modal');
            if (!modal || modal.classList.contains('hidden') || recapArchiveState.activeStory !== recap) return;

            if (!previewUrl) {
                if (lbl) lbl.textContent = '미리듣기 없음';
                return;
            }

            audio.src = previewUrl;
            audio.volume = 0.45;
            if (lbl) lbl.textContent = `BGM: ${t1.track} — ${t1.artist}`;
            if (pill) pill.classList.remove('hidden');

            if (recapArchiveState.bgmMuted) {
                if (btn) btn.textContent = '🔇';
                return;
            }
            if (btn) btn.textContent = '🔊';
            audio.play().catch(() => {
                // 브라우저 자동재생 정책으로 막히면 음소거 아이콘 표시 후 첫 터치 시 자동 재생
                recapArchiveState.bgmMuted = true;
                if (btn) btn.textContent = '🔇';
                const stage = document.getElementById('story-stage');
                if (stage) {
                    const unlock = () => {
                        const m = document.getElementById('recap-story-modal');
                        if (!m || m.classList.contains('hidden')) return;
                        if (recapArchiveState.bgmMuted && audio.src) {
                            audio.play().then(() => {
                                recapArchiveState.bgmMuted = false;
                                if (btn) btn.textContent = '🔊';
                            }).catch(() => {});
                        }
                    };
                    stage.addEventListener('click', unlock, { once: true });
                }
            });
        }

        function toggleStoryBGM() {
            const audio = document.getElementById('story-bgm-audio');
            const btn = document.getElementById('btn-story-bgm');
            if (!audio) return;
            recapArchiveState.bgmMuted = !recapArchiveState.bgmMuted;
            if (recapArchiveState.bgmMuted) {
                audio.pause();
                if (btn) btn.textContent = '🔇';
            } else {
                if (btn) btn.textContent = '🔊';
                if (audio.src) audio.play().catch(() => {});
                else if (recapArchiveState.activeStory) loadAndPlayStoryBGM(recapArchiveState.activeStory);
            }
        }

        function fireStoryConfetti() {
            const canvas = document.getElementById('story-confetti-canvas');
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            canvas.width = rect.width || 400;
            canvas.height = rect.height || 700;
            const ctx = canvas.getContext('2d');
            const colors = ['#1DB954', '#fbbf24', '#fb7185', '#38bdf8', '#c084fc', '#e9ff70', '#ffffff'];
            const pieces = Array.from({ length: 72 }).map(() => ({
                x: canvas.width * (0.2 + Math.random() * 0.6),
                y: canvas.height * 0.32,
                vx: (Math.random() - 0.5) * 11,
                vy: -Math.random() * 10 - 3,
                size: 5 + Math.random() * 6,
                rot: Math.random() * Math.PI * 2,
                vrot: (Math.random() - 0.5) * 0.25,
                color: pickRandom(colors),
                life: 1,
            }));

            let frame = 0;
            const tick = () => {
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                let alive = false;
                pieces.forEach(p => {
                    p.x += p.vx;
                    p.y += p.vy;
                    p.vy += 0.32;
                    p.rot += p.vrot;
                    p.life -= 0.015;
                    if (p.life > 0 && p.y < canvas.height + 20) {
                        alive = true;
                        ctx.save();
                        ctx.globalAlpha = Math.max(0, p.life);
                        ctx.translate(p.x, p.y);
                        ctx.rotate(p.rot);
                        ctx.fillStyle = p.color;
                        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.65);
                        ctx.restore();
                    }
                });
                frame++;
                if (alive && frame < 95) requestAnimationFrame(tick);
                else ctx.clearRect(0, 0, canvas.width, canvas.height);
            };
            requestAnimationFrame(tick);
        }

        function animateStoryCountUps(rootEl) {
            if (!rootEl) return;
            rootEl.querySelectorAll('[data-countup]').forEach(el => {
                const target = Number(el.dataset.countup) || 0;
                const suffix = el.dataset.suffix || '';
                const duration = 680;
                const start = performance.now();
                const step = (now) => {
                    const p = Math.min(1, (now - start) / duration);
                    const eased = 1 - Math.pow(1 - p, 3);
                    el.textContent = `${Math.round(target * eased).toLocaleString()}${suffix}`;
                    if (p < 1) requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
            });
        }

        function buildBlurredArtLayer(url) {
            if (!url) return '';
            return `
                <div class="pointer-events-none absolute inset-0 overflow-hidden">
                    <img src="${escapeHTML(url)}" alt="" class="w-full h-full object-cover scale-125 blur-2xl opacity-35 mix-blend-overlay">
                </div>
            `;
        }

        function buildStorySlides(recap) {
            const theme = STORY_THEMES[recapArchiveState.themeIndex % STORY_THEMES.length] || STORY_THEMES[0];
            const kinds = ['intro', 'time'];
            if (recap.topTracks && recap.topTracks.length >= 2) kinds.push('quiz');
            if (recap.topTracks && recap.topTracks.length > 0) kinds.push('top_track_1', 'top_tracks_5');
            if (recap.topGenres && recap.topGenres.length > 0) kinds.push('genres');
            kinds.push('awards');
            kinds.push('personality');
            if (recap.topArtists && recap.topArtists.length > 0) kinds.push('top_artist_1');
            if (recap.topArtistCalendar && recap.topArtistCalendar.totalDays > 0) kinds.push('calendar');
            if (recap.topArtists && recap.topArtists.length > 0) kinds.push('top_artists_5');
            kinds.push('summary');
            return kinds.map((kind, i) => ({ kind, bg: theme.bgs[i % theme.bgs.length], pattern: theme.pattern }));
        }

        function storyArtHTML(url, label, cls = 'w-11 h-11 rounded-xl') {
            const [c1, c2] = getGradientBySeed(label || 'music');
            const ch = escapeHTML((label || '♪').charAt(0).toUpperCase());
            if (url) {
                return `<img src="${escapeHTML(url)}" alt="" class="${cls} object-cover border border-black/15 shrink-0" onerror="this.style.display='none'">`;
            }
            return `<div class="${cls} flex items-center justify-center font-black text-white text-sm shrink-0 border border-black/15" style="background:linear-gradient(135deg,${c1},${c2})">${ch}</div>`;
        }

        function renderCalendarMiniMonths(cal) {
            const entries = Object.entries(cal.months || {}).sort((a, b) => {
                const [ay, am] = a[0].split('-').map(Number);
                const [by, bm] = b[0].split('-').map(Number);
                return ay !== by ? ay - by : am - bm;
            }).slice(-6);

            return entries.map(([ym, daysArr]) => {
                const [y, m] = ym.split('-').map(Number);
                const daySet = new Set(daysArr);
                const daysInMonth = new Date(y, m, 0).getDate();
                const firstDow = new Date(y, m - 1, 1).getDay();
                let cells = '';
                for (let i = 0; i < firstDow; i++) cells += `<span></span>`;
                for (let d = 1; d <= daysInMonth; d++) {
                    cells += daySet.has(d)
                        ? `<span class="text-[10px] leading-none text-black font-black flex items-center justify-center">★</span>`
                        : `<span class="w-2.5 h-2.5 rounded-full border border-black/20 mx-auto"></span>`;
                }
                return `
                    <div class="space-y-1">
                        <p class="text-center text-xs font-black text-black">${m}월</p>
                        <div class="grid grid-cols-7 gap-0.5 items-center">${cells}</div>
                    </div>
                `;
            }).join('');
        }

        function renderSummaryStyleCard(recap, style) {
            const p = recap.personality || { title: '올라운더 리스너', desc: '', emoji: '🎧' };
            const tracks = (recap.topTracks || []).slice(0, 5);
            const artists = (recap.topArtists || []).slice(0, 5);
            const user = getActiveUsername() || 'user';

            if (style === 'receipt') {
                return `
                    <div class="receipt-paper rounded-xl p-4 space-y-2.5 text-left">
                        <div class="text-center border-b border-dashed border-zinc-400 pb-2">
                            <p class="text-sm font-black tracking-widest">LISTENBRAINZ MART</p>
                            <p class="text-[10px] text-zinc-500">ORDER #${escapeHTML(recap.key || 'RECAP')} · @${escapeHTML(user)}</p>
                            <p class="text-[10px] font-bold text-zinc-700">${escapeHTML(recap.label)} 영수증</p>
                        </div>
                        <div class="space-y-1 text-[11px]">
                            <div class="flex justify-between font-black border-b border-zinc-300 pb-0.5">
                                <span>QTY  ITEM</span><span>MIN</span>
                            </div>
                            ${tracks.map((t, i) => `
                                <div class="flex justify-between gap-2">
                                    <span class="truncate">${String(t.plays).padStart(2, '0')}x ${escapeHTML(t.track)}</span>
                                    <span class="shrink-0 font-bold">${t.minutes}m</span>
                                </div>
                            `).join('')}
                        </div>
                        <div class="border-t border-dashed border-zinc-400 pt-2 space-y-0.5 text-[11px]">
                            <div class="flex justify-between"><span>TOTAL TRACKS</span><span class="font-black">${(recap.totalPlays || 0).toLocaleString()}곡</span></div>
                            <div class="flex justify-between"><span>STREAK BONUS</span><span class="font-black">${recap.longestStreak || 0}일</span></div>
                            <div class="flex justify-between text-xs font-black pt-1 border-t border-zinc-300">
                                <span>TOTAL TIME</span><span>${(recap.totalMinutes || 0).toLocaleString()} MIN</span>
                            </div>
                        </div>
                        <div class="text-center pt-1 text-[10px] text-zinc-500">
                            <p>THANK YOU FOR LISTENING · ${p.emoji} ${escapeHTML(p.title)}</p>
                            <p class="tracking-[0.25em] font-black text-zinc-800 mt-0.5">||| || ||| | |||| |||</p>
                        </div>
                    </div>
                `;
            }

            if (style === 'festival') {
                const headliner = artists[0] ? artists[0].artist : 'HEADLINER';
                const sub1 = artists.slice(1, 3).map(a => a.artist).join('  •  ');
                const sub2 = artists.slice(3, 5).map(a => a.artist).join('  •  ');
                return `
                    <div class="festival-poster rounded-3xl p-5 text-center space-y-3.5">
                        <div class="space-y-0.5">
                            <p class="text-[10px] font-black tracking-[0.25em] text-amber-300/90">LIVE IN YOUR EARS</p>
                            <p class="text-xs font-extrabold text-amber-100">${escapeHTML(recap.label)} MUSIC FEST</p>
                        </div>
                        <div class="py-2 border-y border-amber-300/30 space-y-1.5">
                            <p class="text-[9px] font-black tracking-[0.2em] text-amber-300">★ HEADLINER ★</p>
                            <p class="text-2xl font-black text-white tracking-tight truncate">${escapeHTML(headliner)}</p>
                            ${sub1 ? `<p class="text-sm font-extrabold text-amber-200 truncate">${escapeHTML(sub1)}</p>` : ''}
                            ${sub2 ? `<p class="text-xs font-bold text-amber-100/80 truncate">${escapeHTML(sub2)}</p>` : ''}
                        </div>
                        <div class="space-y-1">
                            <p class="text-[10px] font-black tracking-widest text-amber-300/90">ENCORE SETLIST</p>
                            ${tracks.slice(0, 3).map((t, i) => `
                                <p class="text-[11px] font-bold text-white/90 truncate">${i + 1}. ${escapeHTML(t.track)}</p>
                            `).join('')}
                        </div>
                        <div class="pt-2 border-t border-amber-300/25 flex items-center justify-between text-[10px] font-extrabold text-amber-200/90">
                            <span>@${escapeHTML(user)}</span>
                            <span>${(recap.totalMinutes || 0).toLocaleString()} MIN LIVE</span>
                            <span>${p.emoji} ${escapeHTML(p.title)}</span>
                        </div>
                    </div>
                `;
            }

            // 기본 카드
            return `
                <div class="recap-pop-card rounded-3xl p-4 space-y-3.5">
                    <div class="text-center">
                        <span class="inline-block px-3.5 py-0.5 rounded-full bg-black text-white text-[11px] font-black">RECAP · ${escapeHTML(recap.label)}</span>
                    </div>
                    <div class="grid grid-cols-2 gap-3 text-left">
                        <div class="space-y-1.5">
                            <p class="text-[11px] font-black text-center px-2 py-0.5 rounded-full border border-black bg-white">즐겨 들은 노래</p>
                            ${tracks.map((t, i) => `<p class="text-[11px] font-bold text-black truncate"><span class="font-black">${i + 1}.</span> ${escapeHTML(t.track)}</p>`).join('')}
                        </div>
                        <div class="space-y-1.5">
                            <p class="text-[11px] font-black text-center px-2 py-0.5 rounded-full border border-black bg-white">즐겨 들은 아티스트</p>
                            ${artists.map((a, i) => `<p class="text-[11px] font-bold text-black truncate"><span class="font-black">${i + 1}.</span> ${escapeHTML(a.artist)}</p>`).join('')}
                        </div>
                    </div>
                    <div class="grid grid-cols-2 gap-2.5 pt-2 border-t border-black/15 items-center text-center">
                        <div class="space-y-0.5">
                            <p class="text-3xl">${p.emoji}</p>
                            <p class="text-xs font-black text-black">${escapeHTML(p.title)}</p>
                            <p class="text-[10px] font-bold text-black/60">스트릭 ${recap.longestStreak || 0}일</p>
                        </div>
                        <div class="recap-starburst rounded-2xl py-3 px-2">
                            <p class="text-2xl font-black">${(recap.totalMinutes || 0).toLocaleString()}분</p>
                            <p class="text-[10px] font-black">총 감상 시간</p>
                        </div>
                    </div>
                </div>
            `;
        }

        function renderStorySlide() {
            const recap = recapArchiveState.activeStory;
            const slides = recapArchiveState.slides;
            const idx = recapArchiveState.slideIndex;
            const copy = recapArchiveState.sessionCopy || generateStorySessionCopy(recap);
            if (!recap || !slides[idx]) return;

            const slide = slides[idx];
            const waitingQuiz = slide.kind === 'quiz' && !recapArchiveState.quizAnswered;

            const barsEl = document.getElementById('story-progress-bars');
            barsEl.innerHTML = slides.map((_, i) => {
                let bar = '<div class="h-full rounded-full w-0 bg-black"></div>';
                if (i < idx) bar = '<div class="h-full rounded-full w-full bg-black"></div>';
                else if (i === idx) bar = `<div class="h-full rounded-full bg-black story-bar-active ${(recapArchiveState.paused || waitingQuiz) ? 'story-bar-paused' : ''}"></div>`;
                return `<div class="h-1 flex-1 rounded-full overflow-hidden bg-black/25">${bar}</div>`;
            }).join('');

            const pauseBtn = document.getElementById('btn-story-pause');
            if (pauseBtn) pauseBtn.textContent = recapArchiveState.paused ? '▶' : '⏸';
            document.getElementById('story-period-badge').textContent = recap.label;

            const stage = document.getElementById('story-stage');
            stage.className = `relative flex-1 w-full overflow-hidden select-none cursor-pointer ${slide.pattern || ''}`;
            stage.style.background = slide.bg;

            if (waitingQuiz) clearStoryAutoTimer();
            else restartStoryAutoTimer();

            const t1Art = (recap.topTracks && recap.topTracks[0] && recap.topTracks[0].artwork) || '';
            const a1Art = (recap.topArtists && recap.topArtists[0] && recap.topArtists[0].artwork) || t1Art;

            let inner = '';
            if (slide.kind === 'intro') {
                inner = `
                    ${buildBlurredArtLayer(t1Art)}
                    <div class="relative z-10 h-full flex flex-col items-center justify-center px-7 text-center gap-6 story-pop-in">
                        <div class="space-y-2">
                            <span class="inline-block px-5 py-1.5 rounded-full bg-white border-2 border-black text-black text-base font-black shadow">RECAP</span>
                            <h2 class="text-4xl sm:text-5xl font-black text-white recap-outline-text tracking-tight">${escapeHTML(recap.label)}</h2>
                            <p class="text-xs font-extrabold text-black/75">${escapeHTML(recap.subLabel || '')}</p>
                        </div>
                        <div class="text-6xl drop-shadow-lg">${copy.introEmoji}</div>
                        <div class="recap-pop-card rounded-2xl px-6 py-4 w-full max-w-xs">
                            <p class="text-base font-black leading-snug">${escapeHTML(copy.introHead)}</p>
                        </div>
                        <p class="text-[11px] font-bold text-black/60">화면을 탭해서 다음 카드로 넘기세요 →</p>
                    </div>
                `;
            } else if (slide.kind === 'time') {
                inner = `
                    <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 text-center gap-4 story-pop-in">
                        <h3 class="text-xl font-black text-white recap-outline-text">${escapeHTML(copy.timeHead)}</h3>
                        <div class="recap-pop-card rounded-3xl p-6 w-full max-w-xs space-y-4">
                            <div class="recap-starburst rounded-2xl py-5 px-4">
                                <p class="text-5xl font-black tracking-tight" data-countup="${recap.totalMinutes || 0}">0</p>
                                <p class="text-lg font-black mt-0.5">분</p>
                            </div>
                            <div class="rounded-xl bg-black/5 px-3 py-2 text-xs font-extrabold text-black">
                                ${copy.timeAnalogy.icon} ${escapeHTML(copy.timeAnalogy.text)}
                            </div>
                            <div class="flex items-center justify-center gap-2 text-xs font-bold text-black/70">
                                <span>총 <strong data-countup="${recap.totalPlays || 0}" data-suffix="곡">0곡</strong></span>
                                <span>·</span>
                                <span>${recap.activeDays || 0}일 감상</span>
                            </div>
                            <div class="pt-2 border-t border-black/15">
                                <p class="text-xs font-black text-black leading-snug">${escapeHTML(copy.streakLine)}</p>
                            </div>
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'quiz') {
                const opts = copy.quizOptions || [];
                const answered = recapArchiveState.quizAnswered;
                const pickedIdx = recapArchiveState.quizPickedIdx;
                const isCorrect = answered && opts[pickedIdx] && opts[pickedIdx].isAnswer;
                const answerObj = opts.find(o => o.isAnswer);

                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 text-center story-pop-in">
                        <h3 class="text-xl font-black text-white recap-outline-text">${escapeHTML(copy.quizPrompt)}</h3>
                        <p class="text-xs font-extrabold text-black/70">${answered ? (isCorrect ? escapeHTML(copy.quizCorrect) : escapeHTML(copy.quizWrong)) : '보기 중 하나를 골라보세요!'}</p>
                        <div class="space-y-2.5" data-story-interactive="true">
                            ${opts.map((opt, oi) => {
                                let cls = 'bg-white/90 hover:bg-white border-2 border-black text-black';
                                let mark = '';
                                if (answered) {
                                    if (opt.isAnswer) { cls = 'bg-[#e9ff70] border-2 border-black text-black scale-[1.02] shadow-md'; mark = '👑 1위!'; }
                                    else if (oi === pickedIdx) { cls = 'bg-rose-200 border-2 border-rose-700 text-rose-950 opacity-85'; mark = '✕'; }
                                    else { cls = 'bg-white/55 border border-black/20 text-black/60'; }
                                }
                                return `
                                    <button type="button" data-quiz-idx="${oi}" data-story-interactive="true"
                                        class="story-quiz-opt w-full rounded-2xl px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left transition active:scale-[0.98] ${cls}">
                                        <div class="flex items-center gap-2.5 min-w-0">
                                            ${storyArtHTML(opt.artwork, opt.track, 'w-10 h-10 rounded-xl')}
                                            <div class="min-w-0">
                                                <p class="text-xs font-black truncate">${escapeHTML(opt.track)}</p>
                                                <p class="text-[11px] font-semibold opacity-70 truncate">${escapeHTML(opt.artist)}</p>
                                            </div>
                                        </div>
                                        <span class="text-xs font-black shrink-0">${mark}</span>
                                    </button>
                                `;
                            }).join('')}
                        </div>
                        ${answered && answerObj ? `
                            <div class="pt-1">
                                <button type="button" id="btn-quiz-continue" data-story-interactive="true"
                                    class="px-5 py-2.5 rounded-full bg-black text-white text-xs font-black shadow-lg active:scale-95 transition">
                                    1위 곡 상세 보기 →
                                </button>
                            </div>
                        ` : ''}
                    </div>
                `;
            } else if (slide.kind === 'top_track_1') {
                const t1 = recap.topTracks[0];
                inner = `
                    ${buildBlurredArtLayer(t1.artwork)}
                    <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 text-center gap-4 story-pop-in">
                        <h3 class="text-xl font-black text-white recap-outline-text">${escapeHTML(copy.track1Head)}</h3>
                        <div class="relative recap-pop-card rounded-3xl p-4 w-full max-w-xs space-y-3">
                            <span class="recap-starburst absolute -top-4 -right-3 px-3.5 py-2 rounded-2xl text-sm font-black rotate-6"><span data-countup="${t1.minutes}" data-suffix="분">0분</span><br><span class="text-[10px]">${t1.plays}회</span></span>
                            <div class="w-full aspect-square rounded-2xl overflow-hidden bg-black/10">
                                ${storyArtHTML(t1.artwork, t1.track, 'w-full h-full rounded-2xl')}
                            </div>
                            <div class="space-y-0.5 pt-1">
                                <p class="text-lg font-black text-black leading-snug line-clamp-2">${escapeHTML(t1.track)}</p>
                                <p class="text-xs font-bold text-black/65 truncate">${escapeHTML(t1.artist)}</p>
                            </div>
                            <p class="text-[11px] font-extrabold text-emerald-800 bg-emerald-100 rounded-xl px-3 py-1.5">${escapeHTML(copy.track1Roast)}</p>
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'top_tracks_5') {
                const t1 = recap.topTracks[0];
                const rest = recap.topTracks.slice(1, 5);
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 story-pop-in">
                        <h3 class="text-center text-xl font-black text-white recap-outline-text">즐겨 들은 노래 TOP 5</h3>
                        <div class="recap-pop-card rounded-2xl p-3 flex items-center gap-3">
                            <span class="w-8 h-8 rounded-full bg-black text-white font-black flex items-center justify-center shrink-0">1</span>
                            ${storyArtHTML(t1.artwork, t1.track, 'w-14 h-14 rounded-xl')}
                            <div class="min-w-0 flex-1 text-left">
                                <p class="text-sm font-black text-black truncate">${escapeHTML(t1.track)}</p>
                                <p class="text-xs font-bold text-black/65 truncate">${escapeHTML(t1.artist)}</p>
                                <p class="text-[11px] font-black text-emerald-700">${t1.minutes}분 · ${t1.plays}회</p>
                            </div>
                        </div>
                        <div class="space-y-2">
                            ${rest.map((t, i) => `
                                <div class="bg-white/85 border border-black/15 rounded-2xl px-3 py-2 flex items-center gap-2.5 text-left">
                                    <span class="w-6 h-6 rounded-full border-2 border-black text-black text-xs font-black flex items-center justify-center shrink-0">${i + 2}</span>
                                    ${storyArtHTML(t.artwork, t.track, 'w-10 h-10 rounded-lg')}
                                    <div class="min-w-0 flex-1">
                                        <p class="text-xs font-black text-black truncate">${escapeHTML(t.track)}</p>
                                        <p class="text-[11px] font-semibold text-black/60 truncate">${escapeHTML(t.artist)}</p>
                                    </div>
                                    <span class="text-[11px] font-black text-black/70 shrink-0">${t.plays}회</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'genres') {
                const g1 = recap.topGenres[0];
                const rest = recap.topGenres.slice(1, 5);
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 story-pop-in">
                        <h3 class="text-center text-xl font-black text-white recap-outline-text">즐겨 들은 장르</h3>
                        <div class="relative recap-pop-card rounded-3xl p-6 text-center space-y-2">
                            <span class="absolute -top-3 -left-2 w-9 h-9 rounded-full bg-white border-2 border-black text-black font-black flex items-center justify-center">1</span>
                            <span class="text-xs font-bold text-black/50 tracking-widest">CASSETTE SIDE A</span>
                            <p class="text-2xl font-black text-black">${escapeHTML(g1.genre)}</p>
                            <span class="recap-starburst inline-block px-4 py-1 rounded-xl text-sm font-black" data-countup="${g1.pct}" data-suffix="%">0%</span>
                        </div>
                        <div class="space-y-2">
                            ${rest.map((g, i) => `
                                <div class="bg-white/90 border-2 border-black/80 rounded-2xl px-4 py-2.5 flex items-center justify-between">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <span class="w-6 h-6 rounded-full border-2 border-black text-black text-xs font-black flex items-center justify-center shrink-0">${i + 2}</span>
                                        <span class="text-sm font-black text-black truncate">${escapeHTML(g.genre)}</span>
                                    </div>
                                    <span class="text-sm font-black text-black shrink-0">${g.pct}%</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'awards') {
                const awards = copy.awards || [];
                inner = `
                    ${buildBlurredArtLayer(t1Art)}
                    <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3 story-pop-in">
                        <h3 class="text-center text-xl font-black text-white recap-outline-text">🏆 ${escapeHTML(recap.label)} 엉뚱 어워즈</h3>
                        <div class="space-y-2.5">
                            ${awards.map(aw => `
                                <div class="recap-pop-card rounded-2xl p-3.5 text-left space-y-1">
                                    <span class="inline-block px-2.5 py-0.5 rounded-full bg-black text-white text-[10px] font-black">${escapeHTML(aw.badge)}</span>
                                    <p class="text-base font-black text-black truncate">${escapeHTML(aw.winner)}</p>
                                    <p class="text-[11px] font-bold text-black/60 truncate">${escapeHTML(aw.sub)}</p>
                                    <p class="text-xs font-extrabold text-indigo-900 bg-indigo-50 rounded-xl px-2.5 py-1.5 mt-1 leading-snug">${escapeHTML(aw.comment)}</p>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'personality') {
                const p = recap.personality || { row: 1, col: 1, title: '올라운더 리스너', desc: '', emoji: '🎧', diversityPct: 50 };
                let matrixCells = '';
                for (let r = 0; r < 3; r++) {
                    for (let c = 0; c < 3; c++) {
                        const isMe = (r === p.row && c === p.col);
                        matrixCells += `
                            <div class="aspect-square rounded-2xl flex items-center justify-center text-3xl transition ${isMe ? 'recap-starburst scale-110 z-10' : 'bg-white/55 border border-black/10 opacity-70'}">
                                ${STORY_MATRIX_ANIMALS[r][c]}
                            </div>
                        `;
                    }
                }
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-4 text-center story-pop-in">
                        <h3 class="text-xl font-black text-white recap-outline-text">음악 성향 차트</h3>
                        <div class="recap-pop-card rounded-2xl px-4 py-3.5 space-y-1">
                            <p class="text-[11px] font-bold text-black/60">나는</p>
                            <p class="text-xl font-black text-black">${escapeHTML(p.title)}</p>
                            <p class="text-xs font-bold text-black/70">${escapeHTML(p.desc)}</p>
                        </div>
                        <div class="space-y-1.5">
                            <div class="grid grid-cols-3 text-[11px] font-black text-black pl-7">
                                <span>느긋함</span><span>중간</span><span>역동적</span>
                            </div>
                            <div class="flex items-stretch gap-2">
                                <div class="flex flex-col justify-around text-[10px] font-black text-black w-5 shrink-0">
                                    <span>탐색</span><span>중간</span><span>일관</span>
                                </div>
                                <div class="grid grid-cols-3 gap-2.5 flex-1">${matrixCells}</div>
                            </div>
                        </div>
                        <p class="text-xs font-extrabold text-black/70">곡 다양성 지수 ${p.diversityPct || 50}%</p>
                    </div>
                `;
            } else if (slide.kind === 'top_artist_1') {
                const a1 = recap.topArtists[0];
                inner = `
                    ${buildBlurredArtLayer(a1Art)}
                    <div class="relative z-10 h-full flex flex-col items-center justify-center px-6 text-center gap-4 story-pop-in">
                        <h3 class="text-xl font-black text-white recap-outline-text">${escapeHTML(copy.artist1Head)}</h3>
                        <div class="recap-pop-card rounded-3xl p-6 w-full max-w-xs space-y-3.5">
                            <p class="text-2xl font-black text-black truncate">${escapeHTML(a1.artist)}</p>
                            <div class="w-36 h-36 mx-auto rounded-full overflow-hidden border-4 border-black/80 shadow-lg">
                                ${storyArtHTML(a1.artwork, a1.artist, 'w-full h-full rounded-full')}
                            </div>
                            <div class="recap-starburst inline-block px-5 py-1.5 rounded-2xl">
                                <p class="text-sm font-black">내 청취의 <span data-countup="${a1.sharePct}" data-suffix="%">0%</span></p>
                            </div>
                            <p class="text-xs font-extrabold text-black/80 leading-snug">${escapeHTML(copy.artist1Roast)}</p>
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'calendar') {
                const cal = recap.topArtistCalendar;
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-4 story-pop-in">
                        <div class="recap-starburst rounded-2xl py-3 px-4 text-center">
                            <p class="text-2xl font-black text-black" data-countup="${cal.totalDays}" data-suffix="일간">0일간</p>
                            <p class="text-xs font-extrabold text-black/80">${escapeHTML(cal.artist)}의 음악을 감상했어요</p>
                        </div>
                        <div class="bg-white/85 border-2 border-black/15 rounded-3xl p-4 grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                            ${renderCalendarMiniMonths(cal)}
                        </div>
                    </div>
                `;
            } else if (slide.kind === 'top_artists_5') {
                const a1 = recap.topArtists[0];
                const prev = recap.prev && recap.prev.topArtists && recap.prev.topArtists.length > 0 ? recap.prev : null;
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-6 pt-16 pb-4 gap-3.5 story-pop-in">
                        <h3 class="text-center text-xl font-black text-white recap-outline-text">${prev ? '어떻게 달라졌는지 알아볼까요?' : '가장 즐겨 들은 아티스트'}</h3>
                        <div class="recap-pop-card rounded-2xl p-3.5 space-y-2">
                            <div class="flex items-center justify-between">
                                <span class="px-2.5 py-0.5 rounded-full bg-black text-white text-[11px] font-black">${escapeHTML(recap.label)}</span>
                                <span class="text-[11px] font-bold text-black/60">1위 ${a1.minutes}분</span>
                            </div>
                            ${recap.topArtists.slice(0, 5).map((a, i) => `
                                <div class="flex items-center justify-between gap-2 text-xs">
                                    <div class="flex items-center gap-2 min-w-0">
                                        <span class="w-5 h-5 rounded bg-black text-white text-[10px] font-black flex items-center justify-center shrink-0">${i + 1}</span>
                                        ${storyArtHTML(a.artwork, a.artist, 'w-6 h-6 rounded-full')}
                                        <span class="font-black text-black truncate">${escapeHTML(a.artist)}</span>
                                    </div>
                                    <span class="font-bold text-black/60 shrink-0">${a.plays}회</span>
                                </div>
                            `).join('')}
                        </div>
                        ${prev ? `
                            <div class="bg-white/80 border border-black/20 rounded-2xl p-3.5 space-y-1.5">
                                <span class="inline-block px-2.5 py-0.5 rounded-full bg-black/15 text-black text-[10px] font-black">${escapeHTML(prev.label)}</span>
                                ${prev.topArtists.slice(0, 5).map((a, i) => `
                                    <div class="flex items-center justify-between gap-2 text-xs">
                                        <div class="flex items-center gap-2 min-w-0">
                                            <span class="w-5 h-5 rounded bg-black/75 text-white text-[10px] font-black flex items-center justify-center shrink-0">${i + 1}</span>
                                            <span class="font-bold text-black/80 truncate">${escapeHTML(a.artist)}</span>
                                        </div>
                                        <span class="font-semibold text-black/50 shrink-0">${a.plays}회</span>
                                    </div>
                                `).join('')}
                            </div>
                        ` : ''}
                    </div>
                `;
            } else if (slide.kind === 'summary') {
                const curStyle = recapArchiveState.summaryStyle || 'card';
                inner = `
                    <div class="relative z-10 h-full flex flex-col justify-center px-5 pt-16 pb-4 gap-3 story-pop-in">
                        <div class="flex items-center justify-center gap-1.5" data-story-interactive="true">
                            <button type="button" data-sum-style="card" data-story-interactive="true" class="story-sum-style-btn px-3 py-1 rounded-full text-[11px] font-black transition ${curStyle === 'card' ? 'bg-black text-white shadow' : 'bg-white/80 text-black border border-black/20'}">🃏 카드</button>
                            <button type="button" data-sum-style="receipt" data-story-interactive="true" class="story-sum-style-btn px-3 py-1 rounded-full text-[11px] font-black transition ${curStyle === 'receipt' ? 'bg-black text-white shadow' : 'bg-white/80 text-black border border-black/20'}">🧾 영수증</button>
                            <button type="button" data-sum-style="festival" data-story-interactive="true" class="story-sum-style-btn px-3 py-1 rounded-full text-[11px] font-black transition ${curStyle === 'festival' ? 'bg-black text-white shadow' : 'bg-white/80 text-black border border-black/20'}">🎪 페스티벌</button>
                        </div>
                        ${renderSummaryStyleCard(recap, curStyle)}
                    </div>
                `;
            }

            stage.innerHTML = inner;
            animateStoryCountUps(stage);

            // 퀴즈 버튼 이벤트 바인딩
            stage.querySelectorAll('.story-quiz-opt').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (recapArchiveState.quizAnswered) return;
                    const chosen = Number(btn.dataset.quizIdx);
                    recapArchiveState.quizAnswered = true;
                    recapArchiveState.quizPickedIdx = chosen;
                    const opt = (copy.quizOptions || [])[chosen];
                    if (opt && opt.isAnswer) fireStoryConfetti();
                    renderStorySlide();
                });
            });
            const contBtn = document.getElementById('btn-quiz-continue');
            if (contBtn) {
                contBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    stepRecapStory(1);
                });
            }

            // 요약 스타일 전환 버튼 바인딩
            stage.querySelectorAll('.story-sum-style-btn').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    recapArchiveState.summaryStyle = btn.dataset.sumStyle;
                    renderStorySlide();
                });
            });
        }

        function clearStoryAutoTimer() {
            if (recapArchiveState.autoTimer) { clearTimeout(recapArchiveState.autoTimer); recapArchiveState.autoTimer = null; }
        }
        function restartStoryAutoTimer() {
            clearStoryAutoTimer();
            if (recapArchiveState.paused) return;
            const modal = document.getElementById('recap-story-modal');
            if (!modal || modal.classList.contains('hidden')) return;
            recapArchiveState.autoTimer = setTimeout(() => stepRecapStory(1), 6000);
        }
        function toggleStoryPause(forceState) {
            recapArchiveState.paused = typeof forceState === 'boolean' ? forceState : !recapArchiveState.paused;
            const bar = document.querySelector('#story-progress-bars .story-bar-active');
            if (bar) bar.classList.toggle('story-bar-paused', recapArchiveState.paused);
            const pauseBtn = document.getElementById('btn-story-pause');
            if (pauseBtn) pauseBtn.textContent = recapArchiveState.paused ? '▶' : '⏸';
            if (recapArchiveState.paused) clearStoryAutoTimer(); else restartStoryAutoTimer();
        }
        function openRecapStory(recap) {
            recapArchiveState.activeStory = recap;
            recapArchiveState.themeIndex = pickThemeIndexForRecap(recap);
            recapArchiveState.paused = false;
            recapArchiveState.quizAnswered = false;
            recapArchiveState.quizPickedIdx = -1;
            recapArchiveState.summaryStyle = recapArchiveState.summaryStyle || 'card';
            recapArchiveState.sessionCopy = generateStorySessionCopy(recap);
            recapArchiveState.slides = buildStorySlides(recap);
            recapArchiveState.slideIndex = 0;
            const modal = document.getElementById('recap-story-modal');
            modal.classList.remove('hidden');
            modal.classList.add('flex');
            document.body.style.overflow = 'hidden';
            renderStorySlide();
            loadAndPlayStoryBGM(recap);
        }
        function closeRecapStory() {
            clearStoryAutoTimer();
            const audio = document.getElementById('story-bgm-audio');
            if (audio) { audio.pause(); audio.currentTime = 0; }
            const modal = document.getElementById('recap-story-modal');
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            document.body.style.overflow = '';
        }

        function stepRecapStory(delta) {
            const total = recapArchiveState.slides.length;
            if (total === 0) return;
            const next = recapArchiveState.slideIndex + delta;
            if (next < 0) return;
            if (next >= total) {
                closeRecapStory();
                return;
            }
            recapArchiveState.slideIndex = next;
            renderStorySlide();
        }

        function exportStorySummaryPNG() {
            const recap = recapArchiveState.activeStory;
            if (!recap) return;
            const canvas = document.getElementById('story-export-canvas');
            const ctx = canvas.getContext('2d');
            const W = canvas.width;
            const H = canvas.height;
            const style = recapArchiveState.summaryStyle || 'card';
            const user = getActiveUsername() || 'user';
            const p = recap.personality || { title: '올라운더 리스너', desc: '', emoji: '🎧' };

            if (style === 'receipt') {
                // 🧾 편의점 영수증 스타일 PNG
                ctx.fillStyle = '#e5e7eb';
                ctx.fillRect(0, 0, W, H);
                drawRoundedRect(ctx, 70, 70, W - 140, H - 140, 24);
                ctx.fillStyle = '#fdfbf7';
                ctx.fill();
                ctx.strokeStyle = '#27272a';
                ctx.lineWidth = 4;
                ctx.stroke();

                ctx.fillStyle = '#18181b';
                ctx.textAlign = 'center';
                ctx.font = '900 44px monospace, "Noto Sans KR", sans-serif';
                ctx.fillText('LISTENBRAINZ MART', W / 2, 165);
                ctx.font = '700 24px monospace, "Noto Sans KR", sans-serif';
                ctx.fillStyle = '#52525b';
                ctx.fillText(`ORDER #${recap.key || 'RECAP'}  ·  @${user}`, W / 2, 212);
                ctx.fillText(`${recap.label} 음악 영수증`, W / 2, 250);

                ctx.strokeStyle = '#a1a1aa';
                ctx.setLineDash([10, 8]);
                ctx.beginPath(); ctx.moveTo(115, 290); ctx.lineTo(W - 115, 290); ctx.stroke();
                ctx.setLineDash([]);

                ctx.textAlign = 'left';
                ctx.fillStyle = '#18181b';
                ctx.font = '900 24px monospace, "Noto Sans KR", sans-serif';
                ctx.fillText('QTY   ITEM', 115, 345);
                ctx.textAlign = 'right';
                ctx.fillText('TIME', W - 115, 345);

                (recap.topTracks || []).slice(0, 8).forEach((t, i) => {
                    const y = 410 + i * 74;
                    ctx.textAlign = 'left';
                    ctx.fillStyle = '#18181b';
                    ctx.font = '800 24px monospace, "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `${String(t.plays).padStart(2, '0')}x  ${t.track}`, W - 340), 115, y);
                    ctx.fillStyle = '#71717a';
                    ctx.font = '600 19px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `     ${t.artist}`, W - 340), 115, y + 28);
                    ctx.textAlign = 'right';
                    ctx.fillStyle = '#18181b';
                    ctx.font = '800 24px monospace';
                    ctx.fillText(`${t.minutes}m`, W - 115, y);
                });

                ctx.strokeStyle = '#a1a1aa';
                ctx.setLineDash([10, 8]);
                ctx.beginPath(); ctx.moveTo(115, 1050); ctx.lineTo(W - 115, 1050); ctx.stroke();
                ctx.setLineDash([]);

                ctx.textAlign = 'left';
                ctx.fillStyle = '#18181b';
                ctx.font = '800 28px monospace, "Noto Sans KR", sans-serif';
                ctx.fillText('TOTAL PLAYS', 115, 1115);
                ctx.textAlign = 'right';
                ctx.fillText(`${(recap.totalPlays || 0).toLocaleString()}곡`, W - 115, 1115);

                ctx.textAlign = 'left';
                ctx.fillText('LONGEST STREAK', 115, 1170);
                ctx.textAlign = 'right';
                ctx.fillText(`${recap.longestStreak || 0} DAYS`, W - 115, 1170);

                ctx.textAlign = 'left';
                ctx.font = '900 38px monospace, "Noto Sans KR", sans-serif';
                ctx.fillText('TOTAL TIME', 115, 1255);
                ctx.textAlign = 'right';
                ctx.fillText(`${(recap.totalMinutes || 0).toLocaleString()} MIN`, W - 115, 1255);

                ctx.textAlign = 'center';
                ctx.fillStyle = '#52525b';
                ctx.font = '700 24px "Noto Sans KR", sans-serif';
                ctx.fillText(`${p.emoji} ${p.title} · THANK YOU FOR LISTENING`, W / 2, 1365);
                ctx.fillStyle = '#18181b';
                ctx.font = '900 42px monospace';
                ctx.fillText('||| || ||| | |||| ||| ||', W / 2, 1445);
                ctx.textAlign = 'left';

                downloadCanvasAsPNG('story-export-canvas', `recap_receipt_${recap.key || 'summary'}.png`);
                return;
            }

            if (style === 'festival') {
                // 🎪 뮤직 페스티벌 포스터 PNG
                const bg = ctx.createLinearGradient(0, 0, W, H);
                bg.addColorStop(0, '#0f172a');
                bg.addColorStop(0.5, '#1e1b4b');
                bg.addColorStop(1, '#3b0764');
                ctx.fillStyle = bg;
                ctx.fillRect(0, 0, W, H);

                const glow = ctx.createRadialGradient(W / 2, 260, 20, W / 2, 260, 480);
                glow.addColorStop(0, 'rgba(251, 191, 36, 0.38)');
                glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
                ctx.fillStyle = glow;
                ctx.fillRect(0, 0, W, H);

                drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 36);
                ctx.strokeStyle = 'rgba(253, 224, 71, 0.65)';
                ctx.lineWidth = 4;
                ctx.stroke();

                ctx.textAlign = 'center';
                ctx.fillStyle = '#fcd34d';
                ctx.font = '900 26px Inter, sans-serif';
                ctx.fillText('LIVE IN YOUR EARS PRESENTS', W / 2, 135);

                ctx.fillStyle = '#ffffff';
                ctx.font = '900 58px "Noto Sans KR", sans-serif';
                ctx.fillText(`${recap.label} MUSIC FEST`, W / 2, 215);

                const artists = (recap.topArtists || []);
                ctx.fillStyle = '#fbbf24';
                ctx.font = '900 24px "Noto Sans KR", sans-serif';
                ctx.fillText('★  HEADLINER  ★', W / 2, 330);

                ctx.fillStyle = '#ffffff';
                ctx.font = '900 76px "Noto Sans KR", sans-serif';
                ctx.fillText(truncateCanvasText(ctx, artists[0] ? artists[0].artist : 'MY STAGE', W - 140), W / 2, 425);

                if (artists.length > 1) {
                    ctx.fillStyle = '#fde68a';
                    ctx.font = '800 40px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, artists.slice(1, 3).map(a => a.artist).join('  •  '), W - 150), W / 2, 515);
                }
                if (artists.length > 3) {
                    ctx.fillStyle = '#e0e7ff';
                    ctx.font = '700 30px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, artists.slice(3, 5).map(a => a.artist).join('  •  '), W - 160), W / 2, 580);
                }

                ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
                ctx.lineWidth = 2;
                ctx.beginPath(); ctx.moveTo(120, 650); ctx.lineTo(W - 120, 650); ctx.stroke();

                ctx.fillStyle = '#fcd34d';
                ctx.font = '900 28px "Noto Sans KR", sans-serif';
                ctx.fillText('🎵 ENCORE SETLIST TOP 5', W / 2, 725);

                (recap.topTracks || []).slice(0, 5).forEach((t, i) => {
                    const y = 805 + i * 74;
                    ctx.fillStyle = '#ffffff';
                    ctx.font = '800 30px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `${i + 1}. ${t.track}`, W - 160), W / 2, y);
                    ctx.fillStyle = '#cbd5e1';
                    ctx.font = '600 22px "Noto Sans KR", sans-serif';
                    ctx.fillText(truncateCanvasText(ctx, `${t.artist} · ${t.plays}회`, W - 160), W / 2, y + 32);
                });

                drawRoundedRect(ctx, 110, 1235, W - 220, 165, 28);
                ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
                ctx.fill();
                ctx.fillStyle = '#fde047';
                ctx.font = '900 44px "Noto Sans KR", sans-serif';
                ctx.fillText(`${(recap.totalMinutes || 0).toLocaleString()} MIN LIVE`, W / 2, 1315);
                ctx.fillStyle = '#e2e8f0';
                ctx.font = '700 24px "Noto Sans KR", sans-serif';
                ctx.fillText(`${p.emoji} ${p.title}  ·  최장 ${recap.longestStreak || 0}일 연속`, W / 2, 1365);

                ctx.fillStyle = '#94a3b8';
                ctx.font = '700 22px Inter, sans-serif';
                ctx.fillText(`ListenBrainz KR  ·  @${user}`, W / 2, 1485);
                ctx.textAlign = 'left';

                downloadCanvasAsPNG('story-export-canvas', `recap_festival_${recap.key || 'summary'}.png`);
                return;
            }

            // 기본 카드 PNG
            const theme = STORY_THEMES[recapArchiveState.themeIndex % STORY_THEMES.length] || STORY_THEMES[0];
            const [ec0, ec1, ec2] = theme.exportColors || ['#7dd3fc', '#f0f9ff', '#fef08a'];
            const bg = ctx.createLinearGradient(0, 0, W, H);
            bg.addColorStop(0, ec0);
            bg.addColorStop(0.5, ec1);
            bg.addColorStop(1, ec2);
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, W, H);

            drawRoundedRect(ctx, 64, 70, 320, 56, 28);
            ctx.fillStyle = '#111111';
            ctx.fill();
            ctx.fillStyle = '#ffffff';
            ctx.font = '900 24px "Noto Sans KR", Inter, sans-serif';
            ctx.fillText('▶ ListenBrainz RECAP', 96, 107);

            ctx.fillStyle = '#111111';
            ctx.font = '900 62px "Noto Sans KR", sans-serif';
            ctx.fillText(truncateCanvasText(ctx, recap.label, W - 128), 64, 210);
            ctx.fillStyle = '#475569';
            ctx.font = '700 26px "Noto Sans KR", sans-serif';
            ctx.fillText(`${recap.subLabel || ''} · 총 ${(recap.totalPlays || 0).toLocaleString()}곡`, 64, 258);

            drawRoundedRect(ctx, 56, 305, W - 112, 1140, 42);
            ctx.fillStyle = 'rgba(255,255,255,0.94)';
            ctx.fill();
            ctx.strokeStyle = '#111111';
            ctx.lineWidth = 4;
            ctx.stroke();

            drawRoundedRect(ctx, 96, 355, W - 192, 165, 28);
            ctx.fillStyle = '#e9ff70';
            ctx.fill();
            ctx.strokeStyle = '#111111';
            ctx.lineWidth = 3;
            ctx.stroke();

            ctx.fillStyle = '#111111';
            ctx.font = '900 66px "Noto Sans KR", sans-serif';
            ctx.fillText(`${(recap.totalMinutes || 0).toLocaleString()}분`, 132, 450);
            ctx.font = '800 24px "Noto Sans KR", sans-serif';
            ctx.fillText(`🔥 최장 ${recap.longestStreak || 0}일 연속 감상`, 132, 495);

            ctx.fillStyle = '#111111';
            ctx.font = '900 28px "Noto Sans KR", sans-serif';
            ctx.fillText('🎵 즐겨 들은 노래 TOP 5', 96, 588);
            (recap.topTracks || []).slice(0, 5).forEach((t, i) => {
                const y = 640 + i * 48;
                ctx.fillStyle = '#111111';
                ctx.font = '800 24px "Noto Sans KR", sans-serif';
                ctx.fillText(truncateCanvasText(ctx, `${i + 1}. ${t.track} — ${t.artist}`, W - 260), 104, y);
                ctx.fillStyle = '#64748b';
                ctx.textAlign = 'right';
                ctx.fillText(`${t.plays}회`, W - 104, y);
                ctx.textAlign = 'left';
            });

            ctx.strokeStyle = 'rgba(0,0,0,0.12)';
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(96, 895); ctx.lineTo(W - 96, 895); ctx.stroke();

            ctx.fillStyle = '#111111';
            ctx.font = '900 28px "Noto Sans KR", sans-serif';
            ctx.fillText('🏆 즐겨 들은 아티스트 TOP 5', 96, 955);
            (recap.topArtists || []).slice(0, 5).forEach((a, i) => {
                const y = 1008 + i * 48;
                ctx.fillStyle = '#111111';
                ctx.font = '800 24px "Noto Sans KR", sans-serif';
                ctx.fillText(truncateCanvasText(ctx, `${i + 1}. ${a.artist}`, W - 260), 104, y);
                ctx.fillStyle = '#64748b';
                ctx.textAlign = 'right';
                ctx.fillText(`${a.minutes}분`, W - 104, y);
                ctx.textAlign = 'left';
            });

            drawRoundedRect(ctx, 96, 1265, W - 192, 130, 24);
            ctx.fillStyle = '#f1f5f9';
            ctx.fill();
            ctx.fillStyle = '#111111';
            ctx.font = '900 30px "Noto Sans KR", sans-serif';
            ctx.fillText(`${p.emoji} 나의 음악 성향: ${p.title}`, 124, 1320);
            ctx.fillStyle = '#475569';
            ctx.font = '700 22px "Noto Sans KR", sans-serif';
            ctx.fillText(truncateCanvasText(ctx, p.desc || '', W - 250), 124, 1365);

            ctx.fillStyle = '#475569';
            ctx.font = '700 22px "Noto Sans KR", Inter, sans-serif';
            ctx.fillText(`ListenBrainz KR · @${user}`, 64, 1525);

            downloadCanvasAsPNG('story-export-canvas', `recap_${recap.key || 'summary'}.png`);
        }

        async function triggerRecapWorkflowFromApp() {
            const repo = (settings.ghRepo || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/+$/, '');
            const token = (settings.ghToken || '').trim();
            if (!repo || !token) {
                showToast('⚙️ 설정에서 GitHub 저장소와 토큰을 입력하면 앱에서 바로 실행할 수 있어요!', 'info');
                openSettingsModal();
                return;
            }

            const selEl = document.getElementById('recap-wf-select');
            const mode = selEl ? selEl.value : 'full';
            const presets = {
                full: {
                    file: 'update-chart.yml',
                    label: '전체 갱신 (차트+플리+최근100곡)',
                    inputs: { notify_mode: 'auto', notify_only: false, cache_recent_listens: true, recent_only: false },
                },
                recent_only: {
                    file: 'update-chart.yml',
                    label: '최근 100곡 videoId 수집',
                    inputs: { notify_mode: 'none', notify_only: false, cache_recent_listens: true, recent_only: true },
                },
                us_vid: {
                    file: 'build-us-playlists.yml',
                    label: '미국 빌보드 videoId 수집',
                    inputs: { skip_playlists: true },
                },
                jp_vid: {
                    file: 'build-jp-playlists.yml',
                    label: '일본 차트 videoId 수집',
                    inputs: { skip_playlists: true },
                },
                us_pl: {
                    file: 'build-us-playlists.yml',
                    label: '미국 빌보드 플리 생성',
                    inputs: { skip_playlists: false },
                },
                jp_pl: {
                    file: 'build-jp-playlists.yml',
                    label: '일본 차트 플리 생성',
                    inputs: { skip_playlists: false },
                },
                notify_only: {
                    file: 'update-chart.yml',
                    label: '텔레그램 알림 테스트',
                    inputs: { notify_mode: 'auto', notify_only: true },
                },
            };
            const job = presets[mode] || presets.full;

            const btn = document.getElementById('btn-trigger-recap-wf');
            const origText = btn.textContent;
            btn.disabled = true;
            btn.textContent = '⏳ 요청 중...';
            try {
                const res = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${job.file}/dispatches`, {
                    method: 'POST',
                    headers: {
                        'Accept': 'application/vnd.github+json',
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ ref: 'main', inputs: job.inputs }),
                });
                if (res.status === 204) {
                    showToast(`🚀 [${job.label}] 실행을 시작했습니다! 완료 후 새로고침하세요.`, 'success');
                } else {
                    const errTxt = await res.text();
                    throw new Error(`실행 실패 (${res.status}): 토큰 권한(Actions: Read & write)을 확인해 주세요.`);
                }
            } catch (err) {
                showToast(err.message || '워크플로우 실행 요청에 실패했습니다.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = origText;
            }
        }

