// DOM id 集中声明：宿主启动前先校验关键节点，缺失时给出明确错误

export const DOM_IDS = Object.freeze({
  viewport: 'app',
  sidebarNav: 'sidebar-nav',
  playerBar: 'player-bar',
  homeView: 'home-view',
  playlistView: 'playlist-view',
  albumView: 'album-view',
  searchView: 'search-view',
  settingsView: 'settings-view',
  audioView: 'audio-view',
  tuneView: 'tune-view',
  biliView: 'bili-view',
  playerView: 'player-view',
  favoritesView: 'favorites-view',
  onboarding: 'ws-root',
});

export const $ = (id) => document.getElementById(id);

export function assertDom(ids = Object.values(DOM_IDS)) {
  const missing = ids.filter((id) => !$(id));
  if (missing.length) console.warn('[dom] 缺失节点:', missing.join(', '));
  return missing;
}
