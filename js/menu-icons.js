(() => {
  const paths = {
    info: 'M12 11v5m0-8h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
    book: 'M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14',
    tally: 'M5 5v14M10 5v14m5-14v14m5-14v14M2 16l20-8',
    court: 'M3 5h18v14H3zM12 5v14M7 5v14m10-14v14M7 12h10',
    clipboard: 'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM8 12h8m-8 5h5',
    ranking: 'M4 20v-6h5v6m0 0V5h6v15m0 0v-9h5v9M2 20h20',
    newspaper: 'M6 4h15v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8h3m0-4v14a2 2 0 0 1-2 2m6-12h7m-7 4h7m-7 4h4',
    flag: 'M4 22V3m0 1c3-2 5-2 8 0s5 2 8 0v11c-3 2-5 2-8 0s-5-2-8 0',
    user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7 8a7 7 0 0 0-14 0',
    camera: 'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
    shield: 'M12 2c3 2 6 3 9 4v5c0 5-3 8-9 11-6-3-9-6-9-11V6c3-1 6-2 9-4Zm-3 10 2 2 4-4',
    check: 'M9 11l2 2 4-4m6 3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
    edit: 'M4 20l5-1 11-11-4-4L5 15zM13 7l4 4',
    calendar: 'M3 6h18v15H3zM7 3v6m10-6v6M3 11h18',
    list: 'M8 5h13M8 12h13M8 19h13M3 5h.01M3 12h.01M3 19h.01',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
    mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
    palette: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-4c-1-1 0-3 2-3h3c3 0 3-4 0-8a9 9 0 0 0-7-3ZM7 11h.01M10 7h.01M15 7h.01M18 10h.01',
    dashboard: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    competitions: 'M7 3h10v6a5 5 0 0 1-10 0z M7 5H3v2q0 5 5 5M17 5h4v2q0 5-5 5M12 14v6m-5 1h10',
    players: 'M3 20v-1a6 6 0 0 1 12 0v1M13 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M17 4q6 3 0 7m1 3q4 1 3 6',
    templates: 'M8 3h12v14H8z M4 7v14h12',
    add: 'M12 4v16M4 12h16'
  };

  window.PadelMenuIcon = name => `<svg class="menu-item-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${paths[name] || paths.list}"/></svg>`;
})();
