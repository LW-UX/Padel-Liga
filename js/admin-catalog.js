// Supplement the static catalogue only with profiles released by PadelAdmin.
window.PadelAdminCatalog = {
  async players(client) {
    if (!client || !Array.isArray(window.PADEL_PLAYERS)) return;
    const { data, error } = await client.rpc('get_padel_player_updates');
    if (error || !Array.isArray(data)) return;
    const players = new Map(window.PADEL_PLAYERS.map(player => [player.id, player]));
    for (const update of data) {
      if (players.has(update.id)) Object.assign(players.get(update.id), update);
      else window.PADEL_PLAYERS.push({ ...update, databaseOnly: true });
    }
  },
  async seasons(client) {
    if (!client || !Array.isArray(window.PADEL_SEASONS)) return;
    const { data, error } = await client.rpc('get_public_seasons');
    if (error || !Array.isArray(data)) return;
    for (const season of data) {
      const known = window.PADEL_SEASONS.some(s => s.id === season.id || s.databaseId === season.id);
      if (!known) window.PADEL_SEASONS.push({
        id: season.id, databaseId: season.id, label: season.label, shortLabel: season.label,
        startDate: season.starts_on, visualTheme: season.visual_theme, active: season.is_active,
        completedAt: season.completed_at
      });
    }
  }
};
