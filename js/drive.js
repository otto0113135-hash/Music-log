/**
 * ============================================================================
 * [js/drive.js] 드라이브 전용 빅버튼 모드 (차량용 전체화면 UI)
 * - 상단 헤더 🚗 버튼 클릭 시 전체화면 빅버튼 오버레이 표시
 * - 랜덤 주크박스 + ytm-playlists.json 기반 주요 플레이리스트 원터치 재생
 * ============================================================================
 */
(function () {
    function initDriveMode() {
        const openBtn = document.getElementById('btn-open-drive-mode');
        const modal = document.getElementById('drive-mode-modal');
        const closeBtn = document.getElementById('btn-close-drive-mode');
        const grid = document.getElementById('drive-mode-grid');
        const jukeboxBtn = document.getElementById('btn-drive-jukebox');

        if (!openBtn || !modal || !closeBtn || !grid) return;

        async function renderDriveButtons() {
            grid.innerHTML = '<div class="col-span-full text-center text-sm text-slate-400 py-8">플레이리스트 불러오는 중...</div>';
            try {
                const res = await fetch(`./ytm-playlists.json?t=${Date.now()}`);
                if (!res.ok) throw new Error('ytm-playlists.json 없음');
                const data = await res.json();
                const items = Array.isArray(data) ? data : (data.playlists || data.items || []);

                if (!items.length) {
                    grid.innerHTML = '<div class="col-span-full text-center text-sm text-slate-400 py-8">연동된 플레이리스트가 없습니다.</div>';
                    return;
                }

                const colors = [
                    'from-blue-600/30 to-indigo-600/20 border-blue-400/40',
                    'from-rose-600/30 to-pink-600/20 border-rose-400/40',
                    'from-fuchsia-600/30 to-purple-600/20 border-fuchsia-400/40',
                    'from-amber-500/30 to-orange-600/20 border-amber-400/40',
                    'from-emerald-600/30 to-teal-600/20 border-emerald-400/40',
                    'from-cyan-600/30 to-sky-600/20 border-cyan-400/40'
                ];

                grid.innerHTML = items.slice(0, 6).map((pl, idx) => {
                    const title = pl.title || pl.name || '플레이리스트';
                    const url = pl.url || (pl.playlistId ? `https://music.youtube.com/playlist?list=${pl.playlistId}` : 'https://music.youtube.com');
                    const badge = pl.badge || pl.code || '🎵';
                    const cls = colors[idx % colors.length];
                    return `
                        <a href="${url}" target="_blank" rel="noopener noreferrer"
                           class="flex flex-col items-center justify-center gap-2 p-6 rounded-3xl bg-gradient-to-br ${cls} border text-center active:scale-95 transition min-h-[120px] shadow-lg">
                            <span class="text-2xl sm:text-3xl font-black text-white">${badge}</span>
                            <span class="text-base sm:text-lg font-extrabold text-white leading-tight line-clamp-2">${title}</span>
                        </a>
                    `;
                }).join('');
            } catch (e) {
                grid.innerHTML = '<div class="col-span-full text-center text-sm text-slate-400 py-8">플레이리스트를 불러오지 못했습니다.</div>';
            }
        }

        openBtn.addEventListener('click', () => {
            modal.classList.remove('hidden');
            modal.classList.add('flex');
            renderDriveButtons();
        });

        closeBtn.addEventListener('click', () => {
            modal.classList.add('hidden');
            modal.classList.remove('flex');
        });

        if (jukeboxBtn) {
            jukeboxBtn.addEventListener('click', () => {
                const origBtn = document.getElementById('btn-jukebox-play');
                if (origBtn) origBtn.click();
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDriveMode);
    } else {
        initDriveMode();
    }
})();
