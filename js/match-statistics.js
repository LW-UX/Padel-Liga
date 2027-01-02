/* Partiestatistik: no live subscription. Opened and prefetched matches are reused for ten minutes; neighbours in the browsing order are prefetched while the view stays open. */
(function () {
  'use strict';
  const eloForecast = typeof module !== 'undefined' ? require('./elo-forecast.js') : window.PadelEloForecast;
  const tableCore = typeof module !== 'undefined' ? require('./table-core.js') : window.PadelTable;
  const previewWindow = typeof module !== 'undefined' ? require('./preview-window.js') : window.PadelPreviewWindow;
  const matchHistory = typeof module !== 'undefined' ? require('./match-history.js') : window.PadelMatchHistory;
  const playerImages = typeof module !== 'undefined' ? require('./player-images.js') : window.PadelPlayerImages;
  const matchHints = typeof module !== 'undefined' ? require('./match-hints.js') : window.PadelMatchHints;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const number = value => value == null || !Number.isFinite(Number(value)) ? '—' : Number(value).toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const signed = value => value == null ? '—' : `${value > 0 ? '+' : ''}${number(value)}`;
  const dateFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
  const headerDateFormat = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
  const date = value => value ? dateFormat.format(new Date(value)) : 'Noch nicht terminiert';
  const headerDate = value => value ? headerDateFormat.format(new Date(value)) : '';
  const matchCourt = typeof module !== 'undefined' ? require('./match-court.js') : window.PadelMatchCourt;
  const headerMeta = data => [data?.seasonLabel, headerDate(data?.matchAt), matchCourt.fullLabel(data)].filter(Boolean).join(matchCourt.separator);
  const playedOrderLabel = data => Number.isInteger(Number(data?.leaguePlayedOrdinal)) && Number(data.leaguePlayedOrdinal) > 0
    ? `Gespielt als ${Number(data.leaguePlayedOrdinal)}. Partie`
    : '';
  const icon = '<span class="mc-score-details-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M4 6h9M4 11h6M4 16h5"></path><circle cx="15.5" cy="14.5" r="3.5"></circle><path d="m18 17 3 3"></path></svg></span>';
  const availability = (match, season, now) => previewWindow.availability(match, season, now);
  function entry(match, season) {
    const mode = availability(match, season);
    // Weiter entfernte Partien besitzen noch keine ausführliche Vorschau und bleiben unverlinkt.
    if (!mode || mode === 'basic') return null;
    return {
      mode,
      attributes: `data-match-statistics="${esc(match.id)}" aria-label="${esc(mode === 'analysis' ? 'Partieanalyse öffnen' : 'Partievorschau öffnen')}"`,
      icon: ''
    };
  }
  const relationshipTerms = {
    successPartner: ['Erfolgspartner', 'Erfolgspartnerin'],
    fearedPartner: ['Angstpartner', 'Angstpartnerin'],
    favoriteOpponent: ['Lieblingsgegner', 'Lieblingsgegnerin'],
    fearedOpponent: ['Angstgegner', 'Angstgegnerin']
  };
  function section(title, body, helpText = []) {
    const helpId = title === 'Elo-Entwicklung' ? 'match-statistics-elo-help' : 'match-statistics-form-help';
    const help = !helpText.length ? '' : `<span class="th-help-wrap match-statistics-heading-help">
      <span class="help-icon" tabindex="0" role="button" aria-label="${esc(title)} erklären" aria-describedby="${helpId}" aria-expanded="false" data-help-tooltip-anchor>?</span>
      <span class="help-tooltip" id="${helpId}" role="tooltip">${helpText.map(([heading, text]) => `<span class="help-block"><strong>${esc(heading)}</strong>${esc(text)}</span>`).join('')}</span>
    </span>`;
    return body ? `<section class="widget match-statistics-section"><h3><span class="heading-row heading-row--center match-statistics-heading">${esc(title)}${help}</span></h3>${body}</section>` : '';
  }
  function playerEmoji(player) {
    if (['👨', '👩'].includes(player?.profileEmoji)) return player.profileEmoji;
    if (typeof window === 'undefined') return '👤';
    return (window.PADEL_PLAYERS || []).find(item => item.id === player?.playerId)?.profileEmoji || '👤';
  }
  function relationshipPhrase(kind, subject, other) {
    const terms = relationshipTerms[kind];
    if (!terms) return '';
    const subjectIsFemale = playerEmoji(subject) === '👩';
    const otherIsFemale = playerEmoji(other) === '👩';
    const term = terms[otherIsFemale ? 1 : 0];
    if (kind === 'successPartner' || kind === 'fearedPartner') {
      const possessive = subjectIsFemale
        ? (otherIsFemale ? 'ihrer aktuellen' : 'ihrem aktuellen')
        : (otherIsFemale ? 'seiner aktuellen' : 'seinem aktuellen');
      return `spielt mit ${possessive} ${term}`;
    }
    const possessive = subjectIsFemale
      ? (otherIsFemale ? 'ihre aktuelle' : 'ihren aktuellen')
      : (otherIsFemale ? 'seine aktuelle' : 'seinen aktuellen');
    return `trifft auf ${possessive} ${term}`;
  }
  const viewerClass = (player, selectedPlayerId) => player?.playerId === selectedPlayerId ? ' viewer-player' : '';
  function playerBlock(p, selectedPlayerId) {
    if (p.guest) return `<span class="match-detail-player"><span class="match-detail-player-name">${esc(p.guest)}</span><small class="hint">Aushilfe · Gast</small></span>`;
    return `<button type="button" class="match-detail-player player-profile-link" data-player-profile-id="${esc(p.playerId)}">
      <span class="match-detail-player-photo" aria-hidden="true"><img class="match-detail-player-image" ${playerImages.attributes(p.playerId)} alt="" data-detail-player-image><span class="match-detail-player-emoji"${playerImages.fallbackAttribute(p.playerId)}>${esc(playerEmoji(p))}</span></span>
      <span class="match-detail-player-name${viewerClass(p, selectedPlayerId)}">${esc(p.displayName)}${p.helper?' (Aushilfe)':''}</span>${p.elo ? `<small class="hint match-detail-player-elo">${number(p.elo.before)} Elo</small>` : ''}</button>`;
  }
  function renderHead(data, selectedPlayerId) {
    const teamOneProbability = data.probability == null ? null : Math.round(data.probability * 100);
    const teamTwoProbability = teamOneProbability == null ? null : 100 - teamOneProbability;
    const probability = teamOneProbability == null ? '' : `${teamOneProbability} : ${teamTwoProbability}`;
    const previewProbability = teamOneProbability == null ? '' : `<span class="match-probability match-detail-probability match-statistics-probability" aria-label="Gewinnwahrscheinlichkeit ${teamOneProbability} zu ${teamTwoProbability} Prozent">
        <span class="match-probability-value">${teamOneProbability}</span>
        <span class="match-probability-separator" aria-hidden="true">:</span>
        <span class="match-probability-value">${teamTwoProbability}</span>
      </span>`;
    const analysisProbability = probability.replace(/(\d+)/g, '$1%');
    const analysis = data.availability === 'analysis';
    return `<article class="match-detail"><div class="match-detail-matchup"><div class="match-detail-team match-detail-team-1">${data.players.filter(p => p.team === 1).map(p => playerBlock(p, selectedPlayerId)).join('')}</div>
      <div class="match-detail-scoreboard"><span class="match-detail-score-label">${analysis ? 'Ergebnis' : 'Gewinnchance'}</span>
      ${analysis ? `<strong class="score score--match">${esc(data.sets || '—')}</strong>` : previewProbability || '<strong class="score score--match">—</strong>'}
      ${analysis ? `<span class="match-detail-score-note">${esc(data.result)}</span>${analysisProbability ? `<span class="match-detail-score-note">${analysisProbability}</span>` : ''}` : previewProbability ? '<span class="match-detail-score-note">Prozent</span>' : ''}
      </div>
      <div class="match-detail-team match-detail-team-2">${data.players.filter(p => p.team === 2).map(p => playerBlock(p, selectedPlayerId)).join('')}</div></div></article>`;
  }
  // Solange eine Partie offen ist und kein eigener Tipp vorliegt, ersetzt ein je Partie fester Scheinwert die echte Verteilung.
  function isForecastConcealed(forecast, { isOwnMatch = false, hasOwnPrediction = false } = {}) {
    return Boolean(forecast?.open && !isOwnMatch && !hasOwnPrediction);
  }
  function concealedForecastPercentage(matchId) {
    let hash = 2166136261;
    for (const char of String(matchId || '')) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return 20 + ((hash >>> 0) % 61);
  }
  const forecastOwnTipIcon = '<svg class="match-forecast-own-tip-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7 8a7 7 0 0 0-14 0"/></svg>';
  function renderForecastResult(forecast, { lockedAction = '', concealed = false } = {}) {
    const totalVotes = concealed ? 1 : Math.max(0, Number(forecast?.totalVotes) || 0);
    const teamOnePercentage = concealed
      ? concealedForecastPercentage(forecast?.matchId)
      : totalVotes
      ? Math.min(100, Math.max(0, Number(forecast?.team1Percentage) || 0))
      : 0;
    const teamTwoPercentage = totalVotes ? 100 - teamOnePercentage : 0;
    const hasBothTeamColors = teamOnePercentage > 0 && teamTwoPercentage > 0;
    const ownTipTeam = ['2:0', '2:1'].includes(forecast?.userPrediction)
      ? 1
      : ['1:2', '0:2'].includes(forecast?.userPrediction) ? 2 : null;
    const label = concealed
      ? 'Tipps: Verteilung erst nach eigenem Tipp sichtbar'
      : `Tipps: Team 1 ${teamOnePercentage} Prozent, Team 2 ${teamTwoPercentage} Prozent${ownTipTeam ? `; eigener Tipp: Team ${ownTipTeam}` : ''}`;
    return `<div class="match-forecast-result-wrap${lockedAction ? ' is-guest-locked' : ''}">
      <div class="match-forecast-result" aria-label="${label}">
        <div class="match-forecast-percentages">
          <span class="match-forecast-percentage match-forecast-percentage--team-one">${teamOnePercentage} %${ownTipTeam === 1 ? forecastOwnTipIcon : ''}</span>
          <span class="match-forecast-percentage match-forecast-percentage--team-two">${ownTipTeam === 2 ? forecastOwnTipIcon : ''}${teamTwoPercentage} %</span>
        </div>
        <div class="match-forecast-bar${totalVotes ? ' has-votes' : ''}${hasBothTeamColors ? ' has-both-team-colors' : ''}">
          <span class="match-forecast-team-one" style="width:${teamOnePercentage / 2}%"></span>
          <span class="match-forecast-team-two" style="width:${teamTwoPercentage / 2}%"></span>
        </div>
      </div>
      ${lockedAction ? `<button type="button" class="match-forecast-login" data-auth-open>${esc(lockedAction)}</button>` : ''}
    </div>`;
  }
  function renderMatchForecast(data, forecast, options = {}) {
    if (data.availability === 'basic') return '';
    if (forecast === null && !options.message) return '';
    if (!forecast || forecast.error) {
      return `<section class="match-forecast" data-match-forecast>
        <strong class="eyebrow match-forecast-question">Wer wird gewinnen?</strong>
        <div class="hint match-forecast-status" role="status">${esc(options.message || 'Die Tipps konnten nicht geladen werden.')}</div>
      </section>`;
    }
    const session = options.session || null;
    const authenticatedPlayerId = options.profile?.player_id || null;
    const isOwnMatch = Boolean(authenticatedPlayerId && data.players?.some(player => player.playerId === authenticatedPlayerId));
    const emailConfirmed = Boolean(session?.user?.email_confirmed_at);
    const selectionOpen = Boolean(options.selectionOpen);
    const submitting = Boolean(options.submitting);
    const selectedPrediction = forecast.userPrediction || null;
    const showSelection = Boolean(!isOwnMatch && emailConfirmed && forecast.open && (!selectedPrediction || selectionOpen));
    const control = showSelection
      ? `<div class="match-forecast-choices" aria-label="Exakten Tipp auswählen">
          <button type="button" class="live-point-team-button match-forecast-choice${selectedPrediction === '2:0' ? ' active' : ''}" data-match-forecast-prediction="2:0" aria-pressed="${selectedPrediction === '2:0'}"${submitting ? ' disabled' : ''}>
            <strong>Team 1</strong><span>2:0</span>
          </button>
          <button type="button" class="live-point-team-button match-forecast-choice${selectedPrediction === '2:1' ? ' active' : ''}" data-match-forecast-prediction="2:1" aria-pressed="${selectedPrediction === '2:1'}"${submitting ? ' disabled' : ''}>
            <strong>Team 1</strong><span>2:1</span>
          </button>
          <button type="button" class="live-point-team-button match-forecast-choice${selectedPrediction === '1:2' ? ' active' : ''}" data-match-forecast-prediction="1:2" aria-pressed="${selectedPrediction === '1:2'}"${submitting ? ' disabled' : ''}>
            <strong>Team 2</strong><span>1:2</span>
          </button>
          <button type="button" class="live-point-team-button match-forecast-choice${selectedPrediction === '0:2' ? ' active' : ''}" data-match-forecast-prediction="0:2" aria-pressed="${selectedPrediction === '0:2'}"${submitting ? ' disabled' : ''}>
            <strong>Team 2</strong><span>0:2</span>
          </button>
        </div>`
      : renderForecastResult(forecast, {
          lockedAction: !isOwnMatch && forecast.open && !emailConfirmed
            ? session ? 'E-Mail bestätigen, um zu tippen' : 'Einloggen, um zu tippen'
            : '',
          concealed: isForecastConcealed(forecast, { isOwnMatch, hasOwnPrediction: Boolean(selectedPrediction) })
        });
    const change = !isOwnMatch && emailConfirmed && forecast.open && selectedPrediction && !showSelection
      ? '<button type="button" class="text-link match-forecast-change" data-match-forecast-change>Tipp ändern</button>'
      : '';
    const ownMatchNotice = isOwnMatch && forecast.open
      ? '<span class="hint match-forecast-own-notice" role="status">Eigene Partie. Kein Tipp möglich.</span>'
      : '';
    return `<section class="match-forecast" data-match-forecast>
      <strong class="eyebrow match-forecast-question">Wer wird gewinnen?</strong>
      <div class="match-forecast-control">${control}</div>
      <div class="match-forecast-action">${change}${ownMatchNotice}</div>
      ${options.message ? `<div class="match-forecast-message" role="status">${esc(options.message)}</div>` : ''}
    </section>`;
  }
  function historyFacts(data, forecast) {
    const facts = [];
    const company = data.company;
    const companyText = !company ? '' : company.kind === 'internal' ? `Firmeninternes Duell · ${company.company}`
      : `Firmenduell · ${company.team1} gegen ${company.team2} · Bilanz ${company.wins1}:${company.wins2}`;
    if (companyText) facts.push(`<p class="match-statistics-context-fact">${esc(companyText)}</p>`);
    const latest = data.rematches?.[0];
    const rematchLabel = !latest ? '' : data.availability !== 'analysis' ? 'Rematch'
      : latest.outcome === (data.winner === 1 ? 'win' : 'loss') ? 'Erneuter Sieg' : latest.outcome === 'draw' ? 'Rematch' : 'Revanche';
    const rematches = data.rematches || [];
    const rematchLines = rematches.map((r, index) => {
      const result = resultForTeam(r.result, r.team);
      const label = index === 0 ? `${rematchLabel} #${rematches.length}` : 'Früheres Duell';
      return `<span><strong>${esc(label)}</strong> · ${esc(date(r.date))} · ${esc(r.season)} · ${esc(result)}</span>`;
    });
    if (rematchLines.length) facts.push(`<p class="match-statistics-context-fact match-statistics-rematches">${rematchLines.join('<br>')}</p>`);
    const resultImpact = (data.impacts || []).find(impact => ['upset', 'favoriteConfirmed'].includes(impact.kind));
    const resultTeam = Number(resultImpact?.team);
    const resultProbability = Number(resultImpact?.probability);
    const resultThresholdReached = resultImpact?.kind === 'upset' ? resultProbability <= 0.45 : resultProbability >= 0.55;
    if ([1, 2].includes(resultTeam) && Number.isFinite(resultProbability) && resultThresholdReached) {
      const resultText = resultImpact.kind === 'upset'
        ? `Team ${resultTeam} sorgt für eine statistische Überraschung bei zuvor ${Math.round(resultProbability * 100)} % Gewinnchance.`
        : `Team ${resultTeam} bestätigt Favoritenrolle bei zuvor ${Math.round(resultProbability * 100)} % Gewinnchance.`;
      facts.push(`<p class="match-statistics-context-fact">${resultText}</p>`);
    }
    const record = data.availability === 'analysis' ? data.seasonRecord : null;
    if (record && Number(record.margin) > 0) {
      const others = Number(record.ties) - 1;
      const shared = others > 0 ? `, gleichauf mit ${others === 1 ? 'einer weiteren Partie' : `${others} weiteren Partien`}` : '';
      facts.push(`<p class="match-statistics-context-fact">${esc(`Saisonrekord · Höchster Sieg der Saison ${record.season}${shared} (${record.margin} Spiele Differenz)`)}</p>`);
    }
    const loneTipper = data.availability === 'analysis' ? String(forecast?.loneWinnerTipper || '').trim() : '';
    if (loneTipper) facts.push(`<p class="match-statistics-context-fact">Nur ${esc(loneTipper)} hat auf das Siegerteam getippt.</p>`);
    return facts;
  }
  function relationshipPlayerLink(playerId, displayName, selectedPlayerId) {
    return `<button type="button" class="match-statistics-relationship-name player-profile-link${viewerClass({ playerId }, selectedPlayerId)}" data-player-profile-id="${esc(playerId)}">${esc(displayName)}</button>`;
  }
  function joinRelationshipClauses(clauses) {
    if (clauses.length < 2) return clauses[0] || '';
    return `${clauses.slice(0, -1).join(', ')} und ${clauses.at(-1)}`;
  }
  const mutualPartnerTerms = {
    successPartner: ['Erfolgspartner', 'Erfolgspartnerinnen'],
    fearedPartner: ['Angstpartner', 'Angstpartnerinnen']
  };
  const pluralOpponentTerms = {
    favoriteOpponent: ['Lieblingsgegner', 'Lieblingsgegnerinnen'],
    fearedOpponent: ['Angstgegner', 'Angstgegnerinnen']
  };
  function relationshipRecord(relationship) {
    return `<span class="match-statistics-relationship-record">(${number(relationship.wins)} von ${number(relationship.matches)})</span>`;
  }
  const resultForTeam = (result, team) => Number(team) === 2 ? String(result || '').replace(/(\d+)\s*:\s*(\d+)/g, '$2:$1') : String(result || '');
  // Höchster bisheriger Sieg, bei dem ein anderer Beteiligter in derselben Rolle wie heute dabei war.
  function scoreRecordFacts(data, selectedPlayerId) {
    const players = data.players || [];
    const groups = new Map();
    (data.scoreRecords || []).forEach(record => {
      const key = `${record.playerId}:${record.matchId}:${record.role}`;
      const group = groups.get(key) || { ...record, others: [] };
      if (!group.others.some(other => other.otherId === record.otherId)) group.others.push(record);
      groups.set(key, group);
    });
    const done = new Set();
    return [...groups.values()].flatMap(record => {
      const key = `${record.playerId}:${record.matchId}:${record.role}`;
      if (done.has(key)) return [];
      done.add(key);
      const player = players.find(candidate => candidate.playerId === record.playerId) || { playerId: record.playerId };
      const link = id => {
        const other = players.find(candidate => candidate.playerId === id);
        return relationshipPlayerLink(id, other?.displayName || record.others.find(entry => entry.otherId === id)?.otherName || id, selectedPlayerId);
      };
      const finalFour = record.stage === 'final-four';
      const detail = finalFour
        ? `data-live-open-match="${esc(record.matchId)}" data-live-season-id="${esc(record.seasonId || '')}"`
        : `data-match-statistics="${esc(record.matchId)}"`;
      const result = `<button type="button" class="text-link inline-link match-statistics-record-link" ${detail}>${esc(resultForTeam(record.result, record.team))}</button>`;
      const origin = `(${esc(record.season || '')}${finalFour ? ', Final Four' : ''})`;
      // Feierten beide Partner ihren höchsten Sieg gemeinsam, steht das in einem Satz.
      const partnerKey = record.role === 'partner' ? `${record.others[0].otherId}:${record.matchId}:partner` : '';
      const mutual = partnerKey && groups.get(partnerKey)?.others.some(other => other.otherId === record.playerId);
      if (mutual) {
        done.add(partnerKey);
        const bothSingle = Number(record.ties) === 1 && Number(groups.get(partnerKey).ties) === 1;
        const object = bothSingle ? 'ihren höchsten Pflichtspielsieg' : 'einen ihrer höchsten Pflichtspielsiege';
        return [`<p class="match-statistics-context-fact match-statistics-record">${link(record.playerId)} und ${link(record.others[0].otherId)} feierten zusammen ${object}: ${result} ${origin}.</p>`];
      }
      const female = playerEmoji(player) === '👩';
      const object = Number(record.ties) > 1
        ? `einen ${female ? 'ihrer' : 'seiner'} höchsten Pflichtspielsiege`
        : `${female ? 'ihren' : 'seinen'} höchsten Pflichtspielsieg`;
      const others = record.others.map(other => link(other.otherId)).join(' und ');
      const preposition = record.role === 'partner' ? 'Mit' : 'Gegen';
      return [`<p class="match-statistics-context-fact match-statistics-record">${preposition} ${others} feierte ${link(record.playerId)} ${object}: ${result} ${origin}.</p>`];
    });
  }
  function renderContext(data, selectedPlayerId, forecast = null) {
    const seen = new Set();
    const facts = historyFacts(data, forecast);
    const players = data.players || [];
    players.forEach(player => {
      const clauses = [];
      (player.relationships || []).forEach(relationship => {
        const relationshipPlayerId = relationship.playerId || relationship.name;
        const relationshipPlayer = players.find(candidate => candidate.playerId === relationshipPlayerId)
          || { playerId: relationshipPlayerId };
        const phrase = relationshipPhrase(relationship.kind, player, relationshipPlayer);
        if (!phrase) return;
        const pairKey = [player.playerId, relationshipPlayerId].sort().join(':');
        const key = `${relationship.kind}:${pairKey}`;
        if (seen.has(key)) return;
        seen.add(key);
        // Haben sich zwei Partner gegenseitig als Erfolgs- oder Angstpartner, steht das in einem gemeinsamen Satz.
        const isMutual = mutualPartnerTerms[relationship.kind] && (relationshipPlayer.relationships || [])
          .some(other => other.kind === relationship.kind && (other.playerId || other.name) === player.playerId);
        if (isMutual) {
          const bothFemale = playerEmoji(player) === '👩' && playerEmoji(relationshipPlayer) === '👩';
          const term = mutualPartnerTerms[relationship.kind][bothFemale ? 1 : 0];
          const subject = relationshipPlayerLink(player.playerId, player.displayName, selectedPlayerId);
          const other = relationshipPlayerLink(relationshipPlayerId, relationshipPlayer.displayName || relationship.name, selectedPlayerId);
          facts.push(`<p class="match-statistics-context-fact match-statistics-relationship">${subject} und ${other} sind gegenseitig ihre aktuellen ${term} ${relationshipRecord(relationship)}.</p>`);
          return;
        }
        const mention = `${relationshipPlayerLink(relationshipPlayerId, relationship.name, selectedPlayerId)} ${relationshipRecord(relationship)}`;
        // Sind beide Gegner Lieblings- oder Angstgegner, werden sie in einem Satzteil gemeinsam genannt.
        const sameKind = pluralOpponentTerms[relationship.kind] && clauses.find(clause => clause.kind === relationship.kind);
        if (sameKind) sameKind.others.push({ player: relationshipPlayer, mention });
        else clauses.push({ kind: relationship.kind, phrase, others: [{ player: relationshipPlayer, mention }] });
      });
      if (!clauses.length) return;
      const subject = relationshipPlayerLink(player.playerId, player.displayName, selectedPlayerId);
      const texts = clauses.map(clause => {
        if (clause.others.length === 1) return `${clause.phrase} ${clause.others[0].mention}`;
        const allFemale = clause.others.every(other => playerEmoji(other.player) === '👩');
        const term = pluralOpponentTerms[clause.kind][allFemale ? 1 : 0];
        const possessive = playerEmoji(player) === '👩' ? 'ihre' : 'seine';
        return `trifft auf ${possessive} aktuellen ${term} ${clause.others.map(other => other.mention).join(' und ')}`;
      });
      facts.push(`<p class="match-statistics-context-fact match-statistics-relationship">${subject} ${joinRelationshipClauses(texts)}.</p>`);
    });
    facts.push(...scoreRecordFacts(data, selectedPlayerId));
    return facts.length
      ? `<section class="widget match-statistics-context" aria-label="Einordnung der Partie">${facts.join('')}</section>`
      : '';
  }
  function getQualificationPlaces(data) {
    if (data?.qualificationPlaces != null && Number.isFinite(Number(data.qualificationPlaces))) {
      return Math.max(0, Number(data.qualificationPlaces));
    }
    if (typeof window === 'undefined') return 0;
    const season = (window.PADEL_SEASONS || []).find(option =>
      option.id === data?.seasonId || option.databaseId === data?.seasonId
    );
    return Math.max(0, Number(season?.qualificationPlaces) || 0);
  }
  function renderRankChange(statistics, analysis) {
    if (!analysis) return '';
    const rank = Number(statistics?.rank);
    const previousRank = Number(statistics?.previousRank);
    if (!Number.isFinite(rank) || !Number.isFinite(previousRank)) return '';
    const direction = rank < previousRank ? 'up' : rank > previousRank ? 'down' : 'same';
    const symbol = direction === 'up' ? '↑' : direction === 'down' ? '↓' : '–';
    const label = direction === 'up' ? 'Tabellenplatz verbessert'
      : direction === 'down' ? 'Tabellenplatz verschlechtert'
        : 'Tabellenplatz unverändert';
    return `<span class="match-statistics-rank-change ${direction}" aria-label="${label}">${symbol}</span>`;
  }
  function renderPlayerRanking(data, selectedPlayerId) {
    const activePlayers = new Map(data.players.map(player => [player.playerId, player]));
    const rankingPlayers = Array.isArray(data.ranking) && data.ranking.length ? data.ranking : data.players;
    const players = rankingPlayers.map(player => {
      const activePlayer = activePlayers.get(player.playerId);
      return activePlayer ? { ...player, ...activePlayer, statistics: player.statistics || activePlayer.statistics } : player;
    }).sort((a, b) => Number(a.statistics?.rank ?? Infinity) - Number(b.statistics?.rank ?? Infinity));
    const hasRanking = players.length > 0 && players.every(player => Number.isFinite(Number(player.statistics?.rank)));
    const qualificationPlaces = getQualificationPlaces(data);
    const analysis = data.availability === 'analysis';
    const rows = [];
    players.forEach(player => {
      const statistics = player.statistics || {};
      const rank = Number(statistics.rank);
      const activePlayer = activePlayers.get(player.playerId);
      const teamClass = !activePlayer ? '' : Number(activePlayer.team) === 2 ? ' match-statistics-team-2' : ' match-statistics-team-1';
      const rowClass = activePlayer ? 'match-statistics-ranking-player' : 'match-statistics-ranking-other';
      const qualificationClass = hasRanking && qualificationPlaces > 0 && rank <= qualificationPlaces
        ? ' match-statistics-ranking-qualified'
        : '';
      rows.push(`<tr class="${rowClass}${hasRanking ? ` r${Math.min(rank, 4)}` : ''}${qualificationClass}${teamClass}"${tableCore.renderPlayerProfileRowAttributes({ id: player.playerId, name: player.displayName })}>
        ${hasRanking ? `<td class="col-rank rank-position"><span class="match-statistics-rank-position">${number(rank)}</span></td>${analysis ? `<td class="col-rank-change">${renderRankChange(statistics, analysis)}</td>` : ''}` : ''}
        <td class="col-name"><button type="button" class="pname player-profile-link${viewerClass(player, selectedPlayerId)}" data-player-profile-id="${esc(player.playerId)}">${esc(player.displayName)}</button></td>
        <td class="col-games">${number(statistics.played)}</td>
        ${hasRanking ? `<td class="col-wins">${number(statistics.wins)}</td>` : ''}
        ${hasRanking ? `<td class="col-points rank-score">${number(statistics.points)}</td>` : ''}
        <td class="col-diff"><span class="${Number(statistics.gameDiff) > 0 ? 'pos' : Number(statistics.gameDiff) < 0 ? 'neg' : 'neu'}">${signed(statistics.gameDiff)}</span></td>
      </tr>`);
    });
    return `<div class="ranking-wrap match-statistics-ranking-wrap"><table class="rt match-statistics-ranking${analysis ? ' has-rank-change' : ''}">
      <thead><tr>${hasRanking ? `<th class="col-rank"><span aria-hidden="true">#</span><span class="sr-only">Platz</span></th>${analysis ? '<th class="col-rank-change"><span class="sr-only">Platzänderung</span></th>' : ''}` : ''}<th class="col-name">Spieler</th><th class="col-games"><span class="th-label-full">Partien</span><span class="th-label-short">Ptn</span></th>${hasRanking ? '<th class="col-wins"><span class="th-label-full">Siege</span><span class="th-label-short">S</span></th><th class="col-points"><span class="th-label-full">Punkte</span><span class="th-label-short">Pkt</span></th>' : ''}<th class="col-diff">Diff</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table></div>`;
  }
  function renderPlayersAndImpacts(data, impactGroups, selectedPlayerId) {
    const impactTitle = data.availability === 'analysis' ? 'Was sich verändert hat' : 'Was sich verändern kann';
    const impactBody = impactGroups.length
      ? `<div class="match-statistics-impact-groups">${impactGroups.map(({ player, facts }) => `<div class="match-statistics-impact-player">
        <h4><button type="button" class="match-statistics-impact-player-name player-profile-link${viewerClass(player, selectedPlayerId)}" data-player-profile-id="${esc(player.playerId)}">${esc(player.displayName)}</button></h4>
        <ul>${facts.map(text => `<li>${esc(text)}</li>`).join('')}</ul>
      </div>`).join('')}</div>`
      : '<p class="match-statistics-empty-impact">Keine bedeutenden Auswirkungen.</p>';
    return `<div class="match-statistics-ranking-layout">
      <section class="widget match-statistics-section match-statistics-ranking-panel"><h3>Rangliste</h3>${renderPlayerRanking(data, selectedPlayerId)}</section>
      <div class="match-statistics-side-panels">
        <section class="widget match-statistics-section match-statistics-impact-panel"><h3>${impactTitle}</h3>${impactBody}</section>
      </div>
    </div>`;
  }
  // Zerlegt eine Trainingspaarung in ihre abgeschlossenen Sätze, damit jeder Satz ein eigener Kreis wird.
  function trainingSets(match) {
    const regular = String(match.result || '').replace(/\([^)]*\)/g, '').split(/\s*[–-]\s*/)[0];
    const sets = [...regular.matchAll(/(\d+)\s*:\s*(\d+)/g)].map(m => [Number(m[1]), Number(m[2])])
      .filter(([a, b]) => (Math.max(a, b) === 6 && Math.min(a, b) <= 4) || (Math.max(a, b) === 7 && Math.min(a, b) >= 5));
    const oneWins = sets.filter(([a, b]) => a > b).length;
    const twoWins = sets.filter(([a, b]) => b > a).length;
    if (sets.length < 2 || oneWins === twoWins) return [match];
    const playerIsOne = (match.outcome === 'win') === (oneWins > twoWins);
    return sets.map(([a, b], index) => {
      const own = playerIsOne ? a : b;
      const other = playerIsOne ? b : a;
      return { ...match, matchId: `${match.matchId}-s${index + 1}`, label: `${match.label || 'Training'} · Satz ${index + 1}`, result: `${own}:${other}`,
        outcome: own > other ? 'win' : 'loss', decidedByMatchTiebreak: index === sets.length - 1 && Boolean(match.decidedByMatchTiebreak) };
    });
  }
  // Spieltipps als gemeinsamer Bereich am Ende der Vorschau, darin je Team eine Spalte; die Schlaghand stammt aus den Stammdaten, die Zähler aus der Vorschau.
  function renderHints(data, selectedPlayerId) {
    const handedness = matchHints.handednessFromPlayers(typeof window !== 'undefined' ? window.PADEL_PLAYERS : []);
    const groups = matchHints.teamHints(data, handedness);
    if (!groups.length) return '';
    return `<section class="widget match-statistics-section match-statistics-hints"><h3>Spieltipps</h3>
      <div class="match-statistics-hints-layout">${groups.map(({ team, players, hints }) => `<div class="match-statistics-hint-group match-statistics-hints-team-${team}">
        <h4>Gegen ${players.map(player => `<button type="button" class="match-statistics-hint-player player-profile-link${viewerClass(player, selectedPlayerId)}" data-player-profile-id="${esc(player.playerId)}">${esc(player.displayName)}</button>`).join(' &amp; ')}</h4>
        <ul class="match-statistics-hint-list">${hints.map(hint => `<li class="match-statistics-hint">
          <strong class="match-statistics-hint-advice">${esc(hint.advice)}</strong>
          <span class="match-statistics-hint-evidence">${esc(hint.evidence)}</span>${renderHintMeter(hint.meter)}
        </li>`).join('')}</ul>
      </div>`).join('')}</div></section>`;
  }
  // Kleine Verhältnisse als Kreisreihe wie die Ergebniskreise, große als schmaler Balken.
  function renderHintMeter(meter) {
    if (!meter || !(meter.total > 0)) return '';
    const label = `${meter.part} von ${meter.total}`;
    if (meter.total <= 16) {
      return `<span class="match-statistics-hint-meter" role="img" aria-label="${esc(label)}">${Array.from({ length: meter.total }, (_, index) =>
        `<span class="match-statistics-hint-pip${index < meter.part ? ' is-filled' : ''}"></span>`).join('')}</span>`;
    }
    const percent = Math.round(Math.min(1, meter.part / meter.total) * 100);
    return `<span class="match-statistics-hint-bar" role="img" aria-label="${esc(label)}"><span style="width:${percent}%"></span></span>`;
  }
  function renderForm(data, selectedPlayerId) {
    const renderPlayer = player => {
      const form = Array.isArray(player.form) ? player.form.slice(-5) : [];
      const groups = form.map(item => Array.isArray(item?.matches)
        ? item
        : { groupId: item?.matchId, kind: item?.kind || 'official', date: item?.date, competition: item?.competition, matches: [item] })
        .map(group => group.kind === 'training' ? { ...group, matches: (group.matches || []).filter(Boolean).flatMap(trainingSets) } : group);
      const chips = groups.length ? groups.map((group, index) => {
        const matches = (group.matches || []).filter(Boolean);
        const recency = Math.max(0, groups.length - index - 1);
        const groupClass = matches.length > 1 ? ' is-multi-match' : '';
        const groupLabel = group.kind === 'training' ? `Training mit ${matches.length} ${matches.length === 1 ? 'Satz' : 'Sätzen'}` : matches[0]?.label || 'Partie';
        return `<span class="match-statistics-form-group${groupClass}" aria-label="${esc(groupLabel)}">${matches.map(match => {
          const won = match.outcome === 'win';
          const matchTiebreak = Boolean(match.decidedByMatchTiebreak);
          const outcome = won ? 'Sieg' : 'Niederlage';
          const competition = match.competition || group.competition || (group.kind === 'training' ? 'Training' : '');
          const matchDate = match.date || group.date || '';
          const partnerNames = Array.isArray(match.partnerNames) ? match.partnerNames.join(' & ') : match.partnerNames || '';
          const opponentNames = Array.isArray(match.opponentNames) ? match.opponentNames.join(' & ') : match.opponentNames || '';
          const title = [match.label, `${outcome}${matchTiebreak ? ' im Match-Tie-Break' : ''}`, match.result]
            .filter(Boolean).join(' · ');
          return `<span class="form-chip form-recency-${recency} ${won ? 'form-win' : 'form-loss'}${group.kind === 'training' ? ' form-training' : ''}${matchTiebreak ? ' form-tiebreak' : ''}" tabindex="0" aria-label="${esc(title)}" data-form-player="${esc(player.displayName)}" data-form-match-id="${esc(match.matchId)}" data-form-date="${esc(matchDate ? date(matchDate) : '')}" data-form-competition="${esc(competition)}" data-form-partner="${esc(partnerNames)}" data-form-opponents="${esc(opponentNames)}" data-form-result="${esc(match.result || '')}">${won ? 'S' : 'N'}</span>`;
        }).join('')}</span>`;
      }).join('') : '<span class="neu">—</span>';
      const teamClass = Number(player.team) === 2 ? 'match-statistics-team-2' : 'match-statistics-team-1';
      return `<div class="match-statistics-form-player ${teamClass}">
        <span class="match-statistics-form-name${viewerClass(player, selectedPlayerId)}">${esc(player.displayName)}</span>
        <span class="match-statistics-form-chips">${chips}</span>
      </div>`;
    };
    const teams = [1, 2].map(team => {
      const players = (data.players || []).filter(player => Number(player.team) === team).map(renderPlayer).join('');
      return players ? `<div class="match-statistics-form-team match-statistics-team-${team}" data-form-team="${team}">${players}</div>` : '';
    }).join('');
    return teams ? section('Form der letzten Partien', `<div class="match-statistics-form-scroll"><div class="match-statistics-form-row">${teams}</div></div>`,
      [
        ['Kreise', 'S steht für Sieg, N für Niederlage. Links steht die älteste, rechts die jüngste Partie. Je nach Platz siehst du bis zu fünf Partien.'],
        ['Trainings', 'Trainings erscheinen mit Kontur. Mehrere überlappende Kreise gehören zu demselben Training, jeder Kreis steht für einen Satz, und das Training zählt gemeinsam als eine Partie.'],
        ['Match-Tiebreak', 'Orange markierte Kreise kennzeichnen Entscheidungen im Match-Tiebreak.']
      ]) : '';
  }
  function eloPathForecast(data) {
    if (data.probability == null) return null;
    return eloForecast?.getAutoTipForecast(
      Number(data.probability) * 100,
      data.players.filter(player => Number(player.team) === 1).map(player => player.elo?.before),
      data.players.filter(player => Number(player.team) === 2).map(player => player.elo?.before)
    );
  }
  function graphGeometry(players, analysis) {
    const values = players.flatMap(p => [
      p.elo?.before,
      ...(analysis ? [p.elo?.after] : []),
      p.elo?.winMin,
      p.elo?.winMax,
      p.elo?.lossMin,
      p.elo?.lossMax
    ]).filter(v => v != null && Number.isFinite(Number(v))).map(Number);
    const low = values.length ? Math.min(...values) : 0;
    const high = values.length ? Math.max(...values) : 0;
    const padding = Math.max(10, (high - low) * 0.12);
    const min = Math.floor((low - padding) / 10) * 10, max = Math.ceil((high + padding) / 10) * 10;
    const plotTop = 28, plotBottom = 515, nameY = 556;
    const y = value => plotBottom - ((Number(value) - min) / (max - min)) * (plotBottom - plotTop);
    return { min, max, y, plotTop, plotBottom, nameY, ticks: Array.from({ length: 5 }, (_, i) => min + (max - min) * i / 4) };
  }
  function smoothLinePath(x1, y1, x2, y2) {
    const width = x2 - x1;
    return `M${x1},${y1} C${x1 + width * .42},${y1} ${x1 + width * .72},${y2} ${x2},${y2}`;
  }
  function smoothBandPath(x1, startA, startB, x2, yA, yB) {
    const width = x2 - x1;
    const c1 = x1 + width * .42;
    const c2 = x1 + width * .72;
    return `M${x1},${startA} C${c1},${startA} ${c2},${yA} ${x2},${yA} L${x2},${yB} C${c2},${yB} ${c1},${startB} ${x1},${startB} Z`;
  }
  function projectionBand(x1, startY, x2, valueA, valueB, geometry, cls) {
    const startHeight = 2;
    const low = Math.min(Number(valueA), Number(valueB));
    const high = Math.max(Number(valueA), Number(valueB));
    return `<path d="${smoothBandPath(x1, startY - startHeight / 2, startY + startHeight / 2, x2, geometry.y(high), geometry.y(low))}" class="match-statistics-projection-band ${cls}"/>`;
  }
  function projectionRange(x1, startY, x2, valueA, valueB, geometry, cls) {
    return `<path d="${smoothBandPath(x1, startY, startY, x2, geometry.y(valueA), geometry.y(valueB))}" class="match-statistics-projection-range ${cls}"/>`;
  }
  function forecastProjection(data, player) {
    const teamOne = data.players.filter(item => Number(item.team) === 1);
    const teamTwo = data.players.filter(item => Number(item.team) === 2);
    const teamOneElos = teamOne.map(item => Number(item.elo?.before));
    const teamTwoElos = teamTwo.map(item => Number(item.elo?.before));
    const forecast = eloPathForecast(data);
    if (!forecast) return null;
    const ownTeam = Number(player.team);
    const opponentElos = ownTeam === 1 ? teamTwoElos : teamOneElos;
    const won = ownTeam === forecast.winner;
    const value = eloForecast.projectElo(player.elo?.before, opponentElos, won, forecast.pointFactor);
    return value == null ? null : { outcome: won ? 'win' : 'loss', value };
  }
  function peakStarIcon(rightX, textY, label, state) {
    const size = 14;
    const gap = 5;
    const textWidth = [...String(label)].length * 6.6;
    const x = rightX - textWidth - gap - size;
    return `<use href="#statistics-peak-star-icon" x="${x}" y="${textY - 11}" width="${size}" height="${size}" class="match-statistics-peak-star ${state}"/>`;
  }
  function analysisResultY(geometry, before, after) {
    const endpointY = geometry.y(after);
    const aboveY = endpointY - 30;
    const belowY = endpointY + 24;
    const fitsAbove = aboveY - 11 >= geometry.plotTop;
    const fitsBelow = belowY + 18 <= geometry.nameY - 18;
    if (Number(after) >= Number(before)) return fitsAbove ? aboveY : belowY;
    return fitsBelow ? belowY : aboveY;
  }
  function projectionValueLabel(x, y, valueA, valueB, className, peakBefore) {
    const high = Math.max(Number(valueA), Number(valueB));
    const low = Math.min(Number(valueA), Number(valueB));
    const highLabel = `↗ ${number(high)}`;
    const peakIcon = peakBefore != null && high > Number(peakBefore)
      ? peakStarIcon(x, y, highLabel, 'possible')
      : '';
    return `${peakIcon}<text x="${x}" y="${y}" text-anchor="end" class="match-statistics-value ${className}">${highLabel}</text><text x="${x}" y="${y + 15}" text-anchor="end" class="match-statistics-value ${className}">↘ ${number(low)}</text>`;
  }
  function renderGraph(data, selectedPlayerId) {
    if (!data.countsForElo) return '';
    const analysis = data.availability === 'analysis';
    const g = graphGeometry(data.players, analysis);
    const initialTeam = 1;
    const lanes = data.players.map((p, i) => {
      const team = Number(p.team) === 2 ? 2 : 1;
      const teamPlayers = data.players.filter(player => Number(player.team) === team);
      const teamPlayerIndex = Math.max(0, teamPlayers.findIndex(player => player.playerId === p.playerId));
      const e = p.elo || {}, x = 60 + i * 235;
      const lineStartX = x + 30, lineEndX = x + 195;
      const teamClass = team === 2 ? 'match-statistics-team-2' : 'match-statistics-team-1';
      const playerClass = `match-statistics-team-player-${teamPlayerIndex + 1}`;
      const available = e.before != null && (!analysis || e.after != null);
      const analysisRanges = !analysis || !available ? ''
        : [['lossMin', 'lossMax', 'loss'], ['winMin', 'winMax', 'win']].map(([a, b, cls]) => e[a] == null || e[b] == null ? ''
          : projectionRange(lineStartX, g.y(e.before), lineEndX, e[a], e[b], g, cls)).join('');
      const forecast = analysis || !available ? null : forecastProjection(data, p);
      const forecastLine = !forecast ? ''
        : `<path d="${smoothLinePath(lineStartX, g.y(e.before), lineEndX, g.y(forecast.value))}" class="match-statistics-forecast-line ${forecast.outcome}"/><circle cx="${lineEndX}" cy="${g.y(forecast.value)}" r="4" class="match-statistics-forecast-dot ${forecast.outcome}"/>`;
      const shape = !available ? '' : analysis
        ? `${analysisRanges}<path d="${smoothLinePath(lineStartX, g.y(e.before), lineEndX, g.y(e.after))}" class="match-statistics-line"/><circle cx="${lineEndX}" cy="${g.y(e.after)}" r="5" class="match-statistics-dot"/>`
        : [['lossMin', 'lossMax', 'loss'], ['winMin', 'winMax', 'win']].map(([a, b, cls]) => e[a] == null || e[b] == null ? ''
          : projectionBand(lineStartX, g.y(e.before), lineEndX, e[a], e[b], g, cls)).join('') + forecastLine;
      const startValue = available ? `<text x="${x + 22}" y="${g.y(e.before) + 24}" text-anchor="end" class="match-statistics-value match-statistics-start-value">${number(e.before)}</text>` : '';
      const resultY = analysis && available ? analysisResultY(g, e.before, e.after) : null;
      const resultLabel = analysis && available ? number(e.after) : '';
      const resultDelta = analysis && available
        ? Number.isFinite(Number(e.delta)) ? Number(e.delta) : Number(e.after) - Number(e.before)
        : null;
      const resultDeltaClass = resultDelta > 0 ? 'pos' : resultDelta < 0 ? 'neg' : 'neu';
      const peakReached = analysis && e.peakBefore != null && e.after != null && e.after > e.peakBefore;
      const resultValues = !available ? '' : analysis
        ? `${peakReached ? peakStarIcon(lineEndX, resultY, resultLabel, 'achieved') : ''}<text x="${lineEndX}" y="${resultY}" text-anchor="end" class="match-statistics-value match-statistics-result-value">${resultLabel}</text><text x="${lineEndX}" y="${resultY + 15}" text-anchor="end" class="match-statistics-value match-statistics-delta-value ${resultDeltaClass}">${signed(resultDelta)}</text>`
        : `${projectionValueLabel(
            lineEndX,
            Math.max(g.plotTop + 14, Math.min(g.y(e.winMin), g.y(e.winMax)) - 27),
            e.winMin,
            e.winMax,
            'match-statistics-win-value',
            e.peakBefore
          )}${projectionValueLabel(
            lineEndX,
            Math.min(g.nameY - 51, Math.max(g.y(e.lossMin), g.y(e.lossMax)) + 24),
            e.lossMin,
            e.lossMax,
            'match-statistics-loss-value',
            e.peakBefore
          )}`;
      const panelOffset = teamPlayerIndex * 470 - i * 235;
      return { team, playerId: p.playerId, markup: `<g class="match-statistics-player-graph ${teamClass} ${playerClass}${i === 0 ? ' is-player-selected' : ''}${team === initialTeam ? ' is-team-selected' : ''}" data-statistics-graph-player="${esc(p.playerId)}" data-statistics-graph-team="${team}" style="--statistics-mobile-offset:${-i * 235}px;--statistics-panel-offset:${panelOffset}px">
        <clipPath id="statistics-lane-${i}"><rect x="${x}" y="${g.plotTop}" width="225" height="${g.plotBottom - g.plotTop + 1}"/></clipPath>
        <g clip-path="url(#statistics-lane-${i})">${shape}${available ? `<circle cx="${lineStartX}" cy="${g.y(e.before)}" r="5" class="match-statistics-dot"/>` : ''}</g>
        ${startValue}${resultValues}
        <text x="${x + 115}" y="${g.nameY}" text-anchor="middle" class="match-statistics-player-label${viewerClass(p, selectedPlayerId)}">${esc(p.displayName)}</text>
      </g>` };
    });
    const initialPlayerId = data.players[0]?.playerId;
    const selectedTeamLast = [
      ...lanes.filter(lane => lane.team !== initialTeam),
      ...lanes.filter(lane => lane.team === initialTeam && lane.playerId !== initialPlayerId),
      ...lanes.filter(lane => lane.playerId === initialPlayerId)
    ]
      .map(lane => lane.markup).join('');
    const playerSelect = `<div class="site-nav" data-statistics-graph-picker="player" role="group" aria-label="Spieler für Elo-Entwicklung auswählen">
      ${data.players.map((player, index) => `<button type="button"${index === 0 ? ' class="active"' : ''} data-statistics-graph-select="${esc(player.playerId)}" aria-pressed="${index === 0 ? 'true' : 'false'}">${esc(player.displayName)}</button>`).join('')}
    </div>`;
    const teamSelect = `<div class="site-nav" data-statistics-graph-picker="team" role="group" aria-label="Team für Elo-Entwicklung auswählen">
      ${[1, 2].map(team => {
        const active = team === initialTeam;
        return `<button type="button"${active ? ' class="active"' : ''} data-statistics-graph-team-select="${team}" aria-pressed="${active ? 'true' : 'false'}">Team ${team}</button>`;
      }).join('')}
    </div>`;
    return section('Elo-Entwicklung', `${playerSelect}${teamSelect}<div class="match-statistics-graph" tabindex="0" role="region" aria-label="Elo-Diagramm der vier Spieler">
      <svg viewBox="0 0 1000 590" width="1000" height="590" aria-hidden="true" class="match-statistics-svg">
        <defs><symbol id="statistics-peak-star-icon" viewBox="0 0 24 24"><path d="M12 2.5 14.94 8.46 21.52 9.42 16.76 14.06 17.88 20.61 12 17.52 6.12 20.61 7.24 14.06 2.48 9.42 9.06 8.46 12 2.5Z"/></symbol></defs>
        ${g.ticks.map(t => `<path d="M60 ${g.y(t)} H995" class="match-statistics-grid"/>`).join('')}${selectedTeamLast}
      </svg><div class="match-statistics-axis" aria-hidden="true">${g.ticks.map(t => `<span style="top:${g.y(t)}px">${number(Math.round(t))}</span>`).join('')}</div></div>`,
      analysis
        ? [
          ['Flächen', 'Die Flächen zeigen, welche Elo-Werte bei dieser Partie möglich waren: grün bei einem Sieg und rot bei einer Niederlage.'],
          ['Linie', 'Die durchgezogene Linie zeigt die tatsächliche Elo-Entwicklung. Am Endwert steht die Veränderung durch diese Partie.']
        ]
        : [
          ['Fächer', 'Die Fächer zeigen die Bereiche der möglichen Elo-Werte nach der Partie: grün bei einem Sieg und rot bei einer Niederlage.'],
          ['Linie', 'Die gestrichelte Linie zeigt die Elo-Prognose des wahrscheinlichsten Ergebnisses.']
        ]);
  }
  // „Florian Z. wird sein Erfolgspartner.“ – Possessiv nach dem Spieler, Bezeichnung nach der genannten Person.
  function relationshipChangeText(impact, data, condition) {
    const terms = relationshipTerms[impact.relationship];
    if (!terms) return '';
    const players = data.players || [];
    const subject = players.find(player => player.playerId === impact.playerId) || { playerId: impact.playerId };
    const other = players.find(player => player.playerId === impact.otherId) || { playerId: impact.otherId };
    const otherIsFemale = playerEmoji(other) === '👩';
    const possessive = (playerEmoji(subject) === '👩' ? 'ihr' : 'sein') + (otherIsFemale ? 'e' : '');
    const relation = `${possessive} ${terms[otherIsFemale ? 1 : 0]}`;
    const name = other.displayName || impact.otherName || '';
    const when = condition ? ` ${condition}` : '';
    const gained = impact.kind === 'relationshipGained' || impact.kind === 'relationshipGainPossible';
    return gained ? `${name} wird${when} ${relation}.` : `${name} ist${when} nicht mehr ${relation}.`;
  }
  function impactText(impact, data) {
    const condition = impact.onWin ? 'bei einem Sieg' : 'bei einer Niederlage';
    if (impact.kind === 'relationshipLost') return relationshipChangeText(impact, data, '');
    if (impact.kind === 'relationshipGained') {
      // Positive Beziehung nach Niederlage bzw. negative nach Sieg wird als Widerspruch benannt.
      const player = (data.players || []).find(item => item.playerId === impact.playerId);
      const won = Number(player?.team) === Number(data.winner);
      const positive = impact.relationship === 'successPartner' || impact.relationship === 'favoriteOpponent';
      const contrary = player && data.winner != null && positive !== won;
      return relationshipChangeText(impact, data, contrary ? (won ? 'trotz Sieg' : 'trotz Niederlage') : '');
    }
    if (impact.kind === 'relationshipGainPossible' || impact.kind === 'relationshipLossPossible') {
      // Tritt dieselbe Änderung bei Sieg und Niederlage ein, hängt sie nicht von dieser Partie ab und entfällt in der Vorschau.
      const bothOutcomes = (data.impacts || []).some(other => other.kind === impact.kind && other.playerId === impact.playerId
        && other.otherId === impact.otherId && other.relationship === impact.relationship && Boolean(other.onWin) !== Boolean(impact.onWin));
      return bothOutcomes ? '' : relationshipChangeText(impact, data, condition);
    }
    // Ein Elo-Meilenstein ist immer auch ein neuer Höchstwert und ersetzt dessen Fakt.
    if (impact.kind === 'eloPeak' || impact.kind === 'eloPeakPossible') {
      const milestone = impact.kind === 'eloPeak' ? 'eloMilestone' : 'eloMilestonePossible';
      if ((data.impacts || []).some(other => other.kind === milestone && other.playerId === impact.playerId)) return '';
    }
    if ((impact.kind === 'leaderPossible' || impact.kind === 'qualificationPossible') && !impact.onWin) return '';
    if ((impact.kind === 'leaderLossPossible' || impact.kind === 'qualificationLossPossible') && impact.onWin) return '';
    const otherName = (data.players || []).find(player => player.playerId === impact.otherId)?.displayName || impact.otherName;
    const curseTrainings = Number(impact.trainings) > 0 ? `, ${impact.trainings} davon im Training` : '';
    const texts = {
      leaderPossible: `Kann ${condition} die Tabellenführung übernehmen.`,
      leaderLossPossible: `Kann ${condition} die Tabellenführung verlieren.`,
      qualificationPossible: `Kann ${condition} die Top ${impact.places} erreichen.`,
      qualificationLossPossible: `Kann ${condition} aus den Top ${impact.places} fallen.`,
      leaderGained: 'Übernimmt die Tabellenführung.', leaderLost: 'Verliert die Tabellenführung',
      qualificationGained: `Erreicht die Top ${impact.places}.`, qualificationLost: `Fällt aus den Top ${impact.places}.`,
      streakStarted: impact.outcome === 'win' ? `Beginnt eine Siegesserie: ${impact.length} in Folge.` : `Eine Niederlagenserie beginnt: ${impact.length} in Folge.`,
      streakExtended: impact.outcome === 'win' ? `Verlängert die Siegesserie auf ${impact.length}.` : `Niederlagenserie verlängert sich auf ${impact.length}.`,
      streakEnded: impact.outcome === 'win' ? `Siegesserie nach ${impact.length} Partien beendet.` : `Beendet die Niederlagenserie nach ${impact.length} Partien.`,
      streakPossible: impact.length >= 3
        ? impact.outcome === 'win' ? `Kann die Siegesserie von ${impact.length} Partien ausbauen.` : `Kann die Niederlagenserie von ${impact.length} Partien beenden.`
        : impact.outcome === 'win' ? 'Kann eine Siegesserie von drei Partien erreichen.' : 'Kann eine Niederlagenserie von drei Partien verhindern.',
      eloPeakPossible: 'Kann einen neuen Elo-Höchstwert erreichen.',
      eloPeak: 'Erreicht einen neuen Elo-Höchstwert.',
      scoreRecordWin: `Feiert den bisher höchsten Pflichtspielsieg: ${resultForTeam(impact.result, impact.team)}.`,
      scoreRecordLoss: `Kassiert die bisher höchste Pflichtspielniederlage: ${resultForTeam(impact.result, impact.team)}.`,
      scoreRecordWinEqualed: `Stellt den Rekord für den höchsten Pflichtspielsieg ein: ${resultForTeam(impact.result, impact.team)}.`,
      scoreRecordLossEqualed: `Kassiert erneut die bisher höchste Pflichtspielniederlage: ${resultForTeam(impact.result, impact.team)}.`,
      curseBroken: `Bricht den Fluch gegen ${otherName}: erster Sieg nach ${impact.losses} Niederlagen in Folge${curseTrainings}.`,
      curseBreakPossible: `Kann den Fluch gegen ${otherName} brechen: zuletzt ${impact.losses} Niederlagen in Folge${curseTrainings}.`,
      winJubileePossible: `Kann den ${impact.number}. Pflichtspielsieg feiern.`,
      winJubilee: `Feiert den ${impact.number}. Pflichtspielsieg.`,
      eloMilestonePossible: impact.certain ? `Überschreitet mit einem Sieg erstmals ${impact.threshold}\u00A0Elo-Punkte.` : `Kann mit einem deutlichen Sieg erstmals ${impact.threshold}\u00A0Elo-Punkte überschreiten.`,
      eloMilestone: `Überschreitet erstmals ${impact.threshold}\u00A0Elo-Punkte.`,
      firstWin: Number(impact.previous) > 0 ? 'Feiert den ersten Pflichtspielsieg.' : 'Gewinnt gleich das erste Pflichtspiel.'
    };
    return texts[impact.kind] || '';
  }
  function groupImpacts(data) {
    const factsByPlayer = new Map(data.players.map(player => [player.playerId, []]));
    (data.impacts || []).forEach(impact => {
      const text = impactText(impact, data);
      if (!text) return;
      const targets = impact.playerId
        ? [impact.playerId]
        : data.players.filter(player => Number(player.team) === Number(impact.team)).map(player => player.playerId);
      targets.forEach(playerId => {
        const facts = factsByPlayer.get(playerId);
        if (facts && !facts.includes(text)) facts.push(text);
      });
    });
    return data.players.map(player => ({ player, facts: factsByPlayer.get(player.playerId) || [] })).filter(group => group.facts.length);
  }
  // Nur die vier beteiligten eingeloggten Spieler erhalten bei offenen Partien den Weg zur Partiekarte im Konto.
  // Ein eingetragenes Ergebnis führt nur bei bestätigungsberechtigten Konten zu „Ergebnis bestätigen“;
  // das eintragende Team wartet und sieht keine Aktion. resultTask ist undefined, solange die Kontoaufgaben laden.
  function renderAccountAction(data, options = {}) {
    if (!options.accountAction || data.availability === 'analysis') return '';
    const playerId = options.profile?.player_id || null;
    if (!playerId || !options.session?.user || !data.players?.some(player => player.playerId === playerId)) return '';
    const taskType = options.resultTask?.task_type;
    if (taskType === 'waiting' || taskType === 'completed') return '';
    const matchTime = data.matchAt ? Date.parse(data.matchAt) : NaN;
    const scheduled = Number.isFinite(matchTime);
    const due = scheduled && matchTime <= (options.now ?? Date.now());
    const label = taskType === 'review' ? 'Ergebnis bestätigen'
      : !scheduled ? 'Partie terminieren'
      : due ? 'Ergebnis eintragen' : 'Termin ändern';
    const primary = taskType === 'review' || !scheduled || due;
    return `<div class="match-detail-account-action">
      <button type="button" class="${primary ? 'primary-button' : 'secondary-button'}" data-match-account-open>${label}</button>
    </div>`;
  }
  function render(data, selectedPlayerId = null, forecastOptions = {}) {
    const head = renderHead(data, selectedPlayerId) + renderAccountAction(data, forecastOptions);
    if (data.players.some(p=>p.guest)) {
      return head + renderMatchForecast(data, forecastOptions.forecast, forecastOptions)
        + '<p class="match-statistics-note">Gastspiel ohne persönliche Wertung. Die übrigen Spieler erhalten ihre regulären Punkte und Elo.</p>';
    }
    if (data.availability === 'basic') return `${head}<p class="match-statistics-note">Die ausführliche Vorschau folgt näher am Spieltag.</p>`;
    const forecast = Object.prototype.hasOwnProperty.call(forecastOptions, 'forecast')
      ? renderMatchForecast(data, forecastOptions.forecast, forecastOptions)
      : '';
    const statistics = renderContext(data, selectedPlayerId, forecastOptions.forecast) + renderForm(data, selectedPlayerId) + renderPlayersAndImpacts(data, groupImpacts(data), selectedPlayerId) + renderGraph(data, selectedPlayerId) + renderHints(data, selectedPlayerId)
      + (data.availability === 'preview' ? '<p class="match-statistics-note">Werte und Prognosen können sich durch weitere bestätigte Partien bis zum Spielbeginn verändern.</p>' : '');
    if (data.availability !== 'analysis' || data.stage !== 'league') return head + forecast + statistics;
    const canEdit = forecastOptions.profile?.app_role === 'admin' && forecastOptions.session?.user?.email_confirmed_at && data.historyVersion != null;
    const hasHistory = Boolean(data.matchHistory?.sections?.length);
    const editing = forecastOptions.historyDraft && canEdit;
    const editButton = canEdit ? `<button type="button" class="secondary-button match-history-edit" data-history-edit>${hasHistory ? 'Spielverlauf bearbeiten' : 'Spielverlauf nachtragen'}</button>` : '';
    if (!hasHistory) return head + forecast + (editing
      ? matchHistory.editor(data, forecastOptions.historyDraft, { busy: forecastOptions.historySaving, message: forecastOptions.historyMessage })
      : statistics + editButton);
    const historyActive = forecastOptions.detailTab === 'history';
    const historyBody = editing
      ? matchHistory.editor(data, forecastOptions.historyDraft, { busy: forecastOptions.historySaving, message: forecastOptions.historyMessage })
      : matchHistory.render(data) + editButton;
    return head + forecast + `<nav class="site-nav match-statistics-tabs" aria-label="Partiedetails">
      <button type="button" data-statistics-tab="statistics" class="${historyActive ? '' : 'active'}" aria-pressed="${!historyActive}" aria-controls="match-statistics-tab-content">Statistik</button>
      <button type="button" data-statistics-tab="history" class="${historyActive ? 'active' : ''}" aria-pressed="${historyActive}" aria-controls="match-history-tab-content">Spielverlauf</button>
      </nav><div id="match-statistics-tab-content" class="match-statistics-tab-content"${historyActive ? ' hidden' : ''}>${statistics}</div>
      <div id="match-history-tab-content" class="match-statistics-tab-content"${historyActive ? '' : ' hidden'}>${historyBody}</div>`;
  }
  function skeleton() {
    const card = '<div class="match-statistics-skeleton-card"><span class="loading-skeleton"></span><span class="loading-skeleton"></span><span class="loading-skeleton"></span></div>';
    return `<p class="sr-only" role="status">Partiestatistik wird geladen …</p><div aria-hidden="true" class="match-statistics-skeleton">
      <div class="match-statistics-players">${card.repeat(4)}</div><div class="loading-skeleton match-statistics-skeleton-meta"></div>
      <div class="loading-skeleton match-statistics-skeleton-history"></div><div class="match-statistics-players">${card.repeat(4)}</div>
      <div class="loading-skeleton match-statistics-skeleton-graph"></div><div class="loading-skeleton match-statistics-skeleton-history"></div></div>`;
  }
  const api = { availability, entry, icon, render, renderMatchForecast, renderForecastResult, isForecastConcealed, concealedForecastPercentage, skeleton, graphGeometry, analysisResultY, headerMeta, playedOrderLabel };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  let request = 0, active = null, returnState = null, profileOnTop = false, profileReplacesDetail = false, currentRoute = null, routeNumber = 0;
  let activeData = null, activeForecast = null, forecastSelectionOpen = false, forecastSubmitting = false, forecastMessage = '';
  let detailTab = 'statistics', historyDraft = null, historySaving = false, historyMessage = '';
  let forecastRefreshPromise = null;
  let sequence = [];
  let presentation = 'modal', presentationPreference = null, panelContextActive = false, embeddedPanelAvailable = false, sharedDetailFlow = false;
  let lastTrigger = null;
  const routeContexts = new Map();
  const routeSequences = new Map();
  // Jeder Wechsel zwischen Partie und Profil ist ein Verlaufsschritt; Schließen springt bis vor den Detailverlauf zurück.
  let flowBaseDepth = 0;
  const detailHistoryState = fields => ({
    ...window.history.state,
    playerProfile: null,
    profileRoute: null,
    mobileDialogPage: null,
    statisticsProfile: null,
    statisticsTop: 'match',
    ...fields,
    detailBase: flowBaseDepth,
    detailDepth: (window.history.state?.detailDepth || 0) + 1
  });
  // Geöffnete und vorgeladene Partien werden zehn Minuten wiederverwendet.
  const prefetched = new Map();
  const PREFETCH_MAX_AGE = 10 * 60 * 1000;
  const PREFETCH_DELAY = 300;
  const panelLayout = window.PadelLigaPanelLayout;
  const presentationStore = panelLayout.createPresentationPreference('padel-liga-match-statistics-presentation');
  const isDetailEmbed = document.documentElement.classList.contains('is-detail-embed');
  const dialog = () => document.getElementById('detail-view-dialog');
  const content = () => document.getElementById('detail-view-body');
  const panelHost = () => document.getElementById('match-statistics-panel-host');
  const modalHost = () => document.getElementById('detail-view-modal-host');
  function postEmbedMessage(message) {
    if (!isDetailEmbed || window.parent === window) return;
    const targetOrigin = window.location.protocol === 'file:' ? '*' : window.location.origin;
    window.parent.postMessage(message, targetOrigin);
  }
  function canUsePanel() {
    if (!panelContextActive) return false;
    if (isDetailEmbed) return embeddedPanelAvailable;
    const section = document.getElementById('partien');
    return Boolean(section?.classList.contains('active') && panelHost() && panelLayout.hasPanelSpace(panelLayout.layouts.matchList));
  }
  function shouldUsePanel() {
    return presentationPreference === 'panel' && canUsePanel();
  }
  function updatePanelMetrics() {
    if (isDetailEmbed || presentation !== 'panel') return;
    panelLayout.applySplitLeft(panelLayout.layouts.matchList, '--match-statistics-split-left');
  }
  function updatePresentationControls() {
    const toggle = document.getElementById('match-statistics-presentation-toggle');
    const backControl = document.querySelector('[data-detail-view-back]');
    const panelAvailable = panelContextActive && canUsePanel();
    if (toggle) {
      const target = presentation === 'panel' ? 'modal' : 'panel';
      const label = target === 'panel'
        ? 'Partiestatistik als Seitenpanel öffnen'
        : 'Partiestatistik als Vollbild öffnen';
      toggle.hidden = !active || !panelAvailable;
      toggle.dataset.targetPresentation = target;
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
    if (backControl) backControl.hidden = false;
  }
  function updateActiveMatchHighlights() {
    document.querySelectorAll('#partien [data-match-statistics]').forEach(control => {
      const selected = Boolean(active) && !profileOnTop && control.dataset.matchStatistics === active;
      control.setAttribute('aria-expanded', String(selected && presentation === 'panel'));
      control.setAttribute('aria-controls', 'detail-view-dialog');
      control.closest('.mc, .cup-match-card')?.classList.toggle('match-statistics-open-highlight', selected && presentation === 'panel');
    });
  }
  function announcePanel() {
    const status = document.getElementById('match-statistics-panel-status');
    if (!status) return;
    status.textContent = presentation === 'panel' && active
      ? 'Partievorschau oder Partierückschau als Seitenpanel geöffnet.'
      : '';
  }
  function setPresentation(nextPresentation, { preserveScroll = true, focusToggle = false } = {}) {
    const target = nextPresentation === 'panel' && canUsePanel() ? 'panel' : 'modal';
    const targetDialog = dialog();
    if (!targetDialog) return;
    const shell = targetDialog.querySelector('.detail-view-shell');
    const scrollTop = preserveScroll ? shell?.scrollTop || 0 : 0;
    const wasOpen = targetDialog.open;

    if (!isDetailEmbed && (target !== presentation || !wasOpen)) {
      if (wasOpen) targetDialog.close();
      const host = target === 'panel' ? panelHost() : modalHost();
      if (host && targetDialog.parentElement !== host) host.append(targetDialog);
    }

    presentation = target;
    if (active && target === 'panel') sharedDetailFlow = true;
    targetDialog.dataset.presentation = target;
    targetDialog.classList.toggle(
      'is-detail-panel-swap',
      target === 'panel' && document.body.classList.contains('detail-panel-switching')
    );
    if (target === 'panel') targetDialog.setAttribute('aria-modal', 'false');
    else targetDialog.removeAttribute('aria-modal');
    document.body.classList.toggle('match-statistics-panel-open', target === 'panel' && !isDetailEmbed);
    if (target === 'panel' && !isDetailEmbed) updatePanelMetrics();
    else if (!isDetailEmbed) document.body.style.removeProperty('--match-statistics-split-left');

    if (!wasOpen || (!isDetailEmbed && targetDialog.parentElement)) {
      if (!targetDialog.open) {
        if (target === 'panel' && !isDetailEmbed) targetDialog.show();
        else targetDialog.showModal();
      }
    }
    updatePresentationControls();
    updatePager();
    updateActiveMatchHighlights();
    announcePanel();
    postEmbedMessage({ type: 'padel:detail-presentation', presentation: target, matchId: active, view: 'match' });
    requestAnimationFrame(() => {
      if (shell) shell.scrollTop = scrollTop;
      if (focusToggle) document.getElementById('match-statistics-presentation-toggle')?.focus({ preventScroll: true });
      else if (target === 'panel' && lastTrigger?.isConnected) lastTrigger.focus({ preventScroll: true });
    });
  }
  function reconcilePresentation() {
    if (!active || dialog()?.dataset.mode !== 'statistics') return;
    if (profileOnTop && profileReplacesDetail) {
      window.PadelLigaReconcilePlayerProfile?.();
      return;
    }
    const target = shouldUsePanel() ? 'panel' : 'modal';
    if (target === presentation) {
      updatePanelMetrics();
      updatePresentationControls();
      updateActiveMatchHighlights();
      return;
    }
    setPresentation(target);
  }
  function togglePresentation() {
    if (!active || !panelContextActive || !canUsePanel()) return;
    const target = presentation === 'panel' ? 'modal' : 'panel';
    presentationPreference = target;
    presentationStore.set(target);
    setPresentation(target, { focusToggle: true });
  }
  function setEmbeddedPanelAvailability(available) {
    if (!isDetailEmbed) return;
    embeddedPanelAvailable = Boolean(available);
    reconcilePresentation();
  }
  function setSequence(nextSequence) {
    if (!Array.isArray(nextSequence)) return;
    sequence = [...new Set(nextSequence.filter(Boolean))];
    updatePager();
  }
  const getClient = () => {
    const config = window.PADEL_SUPABASE_CONFIG;
    return window.PadelKonto?.getClient?.()
      || window.PADEL_SUPABASE_CLIENT
      || (config && window.supabase?.createClient(config.url, config.publishableKey));
  };
  const getSession = () => window.PadelKonto?.getSession?.() || null;
  const formResizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(entries => {
    for (const { target: row, contentRect } of entries) {
      if (!contentRect.width) continue;
      const groups = Array.from(row.querySelectorAll('.match-statistics-form-group'));
      if (!groups.length) continue;
      // Measure every event again so older groups return when the column grows.
      groups.forEach(group => { group.hidden = false; });
      const widths = groups.map(group => group.getBoundingClientRect().width);
      const gap = parseFloat(window.getComputedStyle(row).columnGap);
      let remainingWidth = contentRect.width;
      for (let index = groups.length - 1; index >= 0; index--) {
        remainingWidth -= widths[index];
        groups[index].hidden = index < groups.length - 1 && remainingWidth < 0;
        remainingWidth -= gap;
      }
      row.classList.toggle('is-overflowing', widths[widths.length - 1] > contentRect.width);
    }
  }) : null;
  function renderActiveContent() {
    if (!activeData) return;
    const reason = content().querySelector('[data-history-reason]')?.value || '';
    formResizeObserver?.disconnect();
    content().innerHTML = render(activeData, window.PadelLigaGetSelectedViewerId?.(), {
      forecast: activeForecast,
      session: getSession(),
      profile: window.PadelKonto?.getProfile?.() || null,
      // Eingebettet auf der Tippseite gehört das Konto dem umgebenden Fenster.
      accountAction: !isDetailEmbed && typeof window.PadelKonto?.openMatch === 'function',
      resultTask: window.PadelKonto?.getResultTask?.(active),
      selectionOpen: forecastSelectionOpen,
      submitting: forecastSubmitting,
      message: forecastMessage,
      detailTab, historyDraft, historySaving, historyMessage
    });
    if (formResizeObserver) {
      content().querySelectorAll('.match-statistics-form-chips').forEach(row => formResizeObserver.observe(row));
    }
    const reasonInput = content().querySelector('[data-history-reason]');
    if (reasonInput) reasonInput.value = reason;
    content().setAttribute('aria-busy', 'false');
  }
  async function loadForecast(client, matchId) {
    const { data, error } = await client.rpc('get_public_match_forecast', { p_match_id: matchId });
    if (error) return { error: true };
    return data ?? null;
  }
  function takePrefetched(matchId) {
    const entry = prefetched.get(matchId);
    if (entry && Date.now() - entry.time >= PREFETCH_MAX_AGE) prefetched.delete(matchId);
    return entry && Date.now() - entry.time < PREFETCH_MAX_AGE ? entry : null;
  }
  async function loadDetail(client, matchId, cached) {
    const result = cached ? await cached.detail : null;
    if (result && !result.error && result.data) return result;
    return client.rpc('get_public_match_detail', { p_match_id: matchId });
  }
  async function loadInitialForecast(client, matchId, cached) {
    if (cached) {
      const forecast = await cached.forecast;
      if (!forecast?.error) return forecast;
    }
    return loadForecast(client, matchId);
  }
  function neighbours(matchId) {
    const index = sequence.indexOf(matchId);
    return index === -1 ? [] : [sequence[index + 1], sequence[index - 1]].filter(Boolean);
  }
  // Die aktuelle Partie lädt zuerst; Nachbarn folgen danach nacheinander und blockieren nichts.
  function schedulePrefetch(token) {
    setTimeout(async () => {
      for (const matchId of neighbours(active)) {
        if (token !== request) return;
        const existing = prefetched.get(matchId);
        if (existing && Date.now() - existing.time < PREFETCH_MAX_AGE) continue;
        const client = getClient();
        if (!client) return;
        const entry = {
          time: Date.now(),
          detail: Promise.resolve(client.rpc('get_public_match_detail', { p_match_id: matchId })).catch(() => ({ error: true })),
          forecast: loadForecast(client, matchId).catch(() => ({ error: true }))
        };
        prefetched.set(matchId, entry);
        await Promise.all([entry.detail, entry.forecast]);
      }
    }, PREFETCH_DELAY);
  }
  function updatePager() {
    const pager = document.getElementById('match-statistics-pager');
    if (!pager) return;
    const index = active ? sequence.indexOf(active) : -1;
    const focused = pager.contains(document.activeElement) ? document.activeElement : null;
    pager.hidden = presentation === 'panel' || index === -1 || sequence.length < 2;
    pager.querySelector('[data-statistics-step="-1"]').disabled = index <= 0;
    pager.querySelector('[data-statistics-step="1"]').disabled = index === -1 || index >= sequence.length - 1;
    // Am Listenende bleibt der Fokus im Dialog statt mit dem deaktivierten Pfeil zu verschwinden.
    if (focused?.disabled) (pager.querySelector('[data-statistics-step]:not(:disabled)') || document.querySelector('[data-detail-view-back]'))?.focus({ preventScroll: true });
  }
  function step(direction) {
    if (!active || profileOnTop) return;
    const target = sequence[sequence.indexOf(active) + direction];
    if (!target) return;
    void open(target, { keepSequence: true, step: direction });
  }
  async function refreshActiveForecast() {
    if (!active || !activeData) return;
    if (forecastRefreshPromise) return forecastRefreshPromise;
    const matchId = active;
    const client = getClient();
    if (!client) return;
    const requestPromise = loadForecast(client, matchId);
    forecastRefreshPromise = requestPromise;
    try {
      const forecast = await requestPromise;
      if (active !== matchId) return;
      if (forecast?.error && activeForecast && !activeForecast.error) {
        forecastMessage = 'Die Tipps konnten nicht aktualisiert werden.';
        renderActiveContent();
        return;
      }
      activeForecast = forecast;
      forecastSelectionOpen = false;
      forecastMessage = '';
      renderActiveContent();
    } finally {
      if (forecastRefreshPromise === requestPromise) forecastRefreshPromise = null;
    }
  }
  function setPlayedOrder(data = null) {
    const target = document.getElementById('match-statistics-played-order');
    if (!target) return;
    const label = playedOrderLabel(data);
    target.textContent = label;
    target.hidden = !label;
  }
  function getSeasonBaseUrl() {
    const season = window.PadelLigaGetSeasonData?.();
    if (!season?.id || !window.PadelSeasonRouting) {
      const url = new URL(window.location.href);
      url.searchParams.delete('partie');
      return url;
    }
    const url = window.PadelSeasonRouting.getSeasonUrl(season.id, 'league', {
      preserveSearch: true,
      preserveHash: true
    });
    url.searchParams.delete('partie');
    url.searchParams.delete('spielerprofil');
    return url;
  }
  function getRequestedMatchId() {
    const season = window.PadelLigaGetSeasonData?.();
    return window.PadelSeasonRouting?.getRequestedMatchId(season?.matches || [])
      || new URL(window.location.href).searchParams.get('partie');
  }
  function restore() {
    const closingReturnState = returnState;
    ++request; active = null; activeData = null; activeForecast = null; currentRoute = null;
    formResizeObserver?.disconnect();
    forecastSelectionOpen = false; forecastSubmitting = false; forecastMessage = '';
    sequence = []; updatePager();
    if (dialog()?.dataset.mode !== 'statistics') return;
    const profile = document.getElementById('player-profile-dialog');
    profileOnTop = false;
    profileReplacesDetail = false;
    if (profile?.open) window.PadelLigaClosePlayerProfile?.({ fromHistory: true });
    dialog().close();
    dialog().classList.remove('is-detail-panel-swap');
    delete dialog().dataset.mode;
    const detailModalHost = modalHost();
    if (!isDetailEmbed && detailModalHost && dialog().parentElement !== detailModalHost) detailModalHost.append(dialog());
    presentation = 'modal';
    presentationPreference = null;
    panelContextActive = false;
    embeddedPanelAvailable = false;
    sharedDetailFlow = false;
    lastTrigger = null;
    dialog().dataset.presentation = 'modal';
    dialog().removeAttribute('aria-modal');
    document.body.classList.remove('match-statistics-panel-open');
    document.body.style.removeProperty('--match-statistics-split-left');
    updatePresentationControls();
    updateActiveMatchHighlights();
    announcePanel();
    document.getElementById('final-four-view-switcher').hidden = false;
    const closeControl = document.querySelector('[data-detail-view-back]');
    closeControl?.setAttribute('aria-label', 'Final Four schließen');
    if (closeControl) closeControl.title = 'Final Four schließen';
    document.getElementById('detail-view-title').textContent = 'FINAL FOUR';
    setPlayedOrder();
    if (closingReturnState) {
      window.scrollTo({ top: closingReturnState.scroll, behavior: 'instant' });
      if (closingReturnState.profileOpen) {
        if (!document.getElementById('player-profile-dialog').open || window.PadelLigaCapturePlayerProfile?.().data !== closingReturnState.profileSnapshot?.data) window.PadelLigaRestorePlayerProfile?.(closingReturnState.profileSnapshot);
        const profileShell = document.querySelector('#player-profile-dialog .player-profile-shell');
        if (profileShell) profileShell.scrollTop = closingReturnState.profileScroll;
      }
      const trigger = closingReturnState.trigger?.isConnected ? closingReturnState.trigger : closingReturnState.triggerMatch
        ? document.querySelector(`#partien [data-match-statistics="${CSS.escape(closingReturnState.triggerMatch)}"], #player-profile-dialog [data-match-statistics="${CSS.escape(closingReturnState.triggerMatch)}"]`) : null;
      const focusTarget = trigger
        || document.querySelector('#match-scope-toggle .active, #match-sort-toggle .active, nav [data-section="partien"]');
      focusTarget?.focus({ preventScroll: true });
      returnState = null;
    }
  }
  function close() {
    if (!active) return;
    // Eingebettet teilt der Rahmen den Verlauf der Tippseite; ein Zurück könnte die Tippseite verlassen.
    const state = window.history.state;
    if (!isDetailEmbed && state?.matchStatistics) {
      window.history.go(-Math.max(1, (state.detailDepth || 1) - (state.detailBase || 0)));
    }
    else { window.history.replaceState(window.history.state, '', getSeasonBaseUrl()); restore(); }
  }
  // Die Partie schließt zuerst; so gehört der folgende Zurück-Schritt allein dem Konto.
  function openInAccount(matchId) {
    const openAccount = () => window.PadelKonto?.openMatch?.(matchId);
    if (!isDetailEmbed && window.history.state?.matchStatistics) {
      window.addEventListener('popstate', () => setTimeout(openAccount), { once: true });
      close();
      return;
    }
    close();
    openAccount();
  }
  function notice(message) {
    let target = document.getElementById('match-statistics-notice');
    if (!target) { target = document.createElement('p'); target.id = 'match-statistics-notice'; target.className = 'match-statistics-notice'; target.setAttribute('role', 'status'); document.body.append(target); }
    target.textContent = message;
    setTimeout(() => target.remove(), 6000);
  }
  function rejectUnavailable(message) {
    window.history.replaceState({ ...window.history.state, matchStatistics: null }, '', getSeasonBaseUrl());
    restore(); notice(message);
  }
  const previewPendingMessage = 'Die Partievorschau ist erst näher am Spieltag verfügbar.';
  async function open(matchId, { updateUrl = true, direct = false, trigger = null, returnContext = null, keepSequence = false, step: stepDirection = 0, sequence: suppliedSequence = null, panelAvailable = null } = {}) {
    if (!matchId) return;
    // Manuell geänderte Partie-Links öffnen keine Vorschau außerhalb ihres Fensters.
    const season = window.PadelLigaGetSeasonData?.();
    const seasonMatch = season?.matches?.find(match => match.id === matchId);
    if (seasonMatch && availability(seasonMatch, season) === 'basic') { rejectUnavailable(previewPendingMessage); return; }
    const openingFresh = !active;
    const standaloneProfileContext = openingFresh
      ? window.PadelLigaGetPlayerProfileDetailContext?.()
      : null;
    if (openingFresh) {
      presentationPreference = standaloneProfileContext?.presentationPreference
        || presentationStore.get()
        || (isDetailEmbed ? 'panel' : null);
      const contextTrigger = trigger || returnContext?.trigger;
      panelContextActive = isDetailEmbed
        ? (standaloneProfileContext?.panelAvailable ?? panelAvailable) !== null
        : Boolean(
            standaloneProfileContext?.origin === 'match-list'
            || (!direct && contextTrigger?.closest('#partien') && document.getElementById('partien')?.classList.contains('active'))
          );
      embeddedPanelAvailable = isDetailEmbed
        && Boolean(standaloneProfileContext?.panelAvailable ?? panelAvailable);
    } else if (isDetailEmbed && panelAvailable !== null) {
      panelContextActive = true;
      embeddedPanelAvailable = Boolean(panelAvailable);
    }
    if (openingFresh && updateUrl && !direct) {
      const state = window.history.state || {};
      // Ersetzt die Partie ein eigenständiges Profil, gehört sie zu dessen Verlauf; sonst beginnt der Verlauf hier.
      flowBaseDepth = standaloneProfileContext?.returnContext && state.playerProfile
        ? (state.detailBase || 0)
        : (state.detailDepth || 0);
    }
    if (standaloneProfileContext?.returnContext) {
      returnContext = returnContext || standaloneProfileContext.returnContext;
      sharedDetailFlow = true;
      window.PadelLigaRememberPlayerProfile?.();
      window.PadelLigaBeginDetailPanelSwitch?.();
      window.PadelLigaClosePlayerProfile?.({ fromHistory: true, restoreFocus: false });
      postEmbedMessage({ type: 'padel:detail-active-view', view: 'match', matchId });
    }
    lastTrigger = standaloneProfileContext?.returnContext?.trigger || trigger || lastTrigger;
    window.PadelLiveTicker?.close();
    const fromProfileAbove = profileOnTop
      && (profileReplacesDetail || trigger?.closest('#player-profile-dialog'));
    const retainedActiveData = fromProfileAbove && active === matchId ? activeData : null;
    const retainedActiveForecast = retainedActiveData ? activeForecast : null;
    if (fromProfileAbove) {
      const replacedDetail = profileReplacesDetail;
      profileOnTop = false;
      profileReplacesDetail = false;
      if (replacedDetail) {
        window.PadelLigaBeginDetailPanelSwitch?.();
        window.PadelLigaClosePlayerProfile?.({ fromHistory: true, restoreFocus: false });
      }
      else if (dialog().open) dialog().close();
      postEmbedMessage({ type: 'padel:detail-active-view', view: 'match', matchId });
    }
    if (!active) {
      const profile = document.getElementById('player-profile-dialog');
      returnState = returnContext || { trigger: trigger || document.activeElement, triggerMatch: (trigger || document.activeElement)?.dataset.matchStatistics, scroll: window.scrollY, profileOpen: profile?.open, profileScroll: profile?.querySelector('.player-profile-shell')?.scrollTop || 0, profileSnapshot: window.PadelLigaCapturePlayerProfile?.() };
      if (returnContext?.profileOpen && (!profile?.open || window.PadelLigaCapturePlayerProfile?.().data !== returnContext.profileSnapshot?.data)) window.PadelLigaRestorePlayerProfile?.(returnContext.profileSnapshot);
    }
    if (!keepSequence) {
      sequence = Array.isArray(suppliedSequence)
        ? [...new Set(suppliedSequence.filter(Boolean))]
        : (!active && returnContext?.sequence) || window.PadelLigaGetMatchStatisticsSequence?.(trigger, matchId) || [];
      if (returnState) returnState.sequence = sequence;
    }
    if (active !== matchId) { detailTab = 'statistics'; historyDraft = null; historyMessage = ''; }
    active = matchId;
    activeData = retainedActiveData;
    activeForecast = retainedActiveForecast;
    forecastSelectionOpen = false;
    forecastSubmitting = false;
    forecastMessage = '';
    const token = ++request;
    dialog().dataset.mode = 'statistics';
    const closeControl = document.querySelector('[data-detail-view-back]');
    closeControl?.setAttribute('aria-label', 'Partiestatistik schließen');
    if (closeControl) closeControl.title = 'Partiestatistik schließen';
    document.getElementById('detail-view-title').textContent = retainedActiveData?.label || 'PARTIE';
    document.getElementById('detail-view-context').textContent = retainedActiveData
      ? headerMeta(retainedActiveData)
      : '';
    setPlayedOrder(retainedActiveData);
    document.getElementById('final-four-view-switcher').hidden = true;
    updatePager();
    const cached = takePrefetched(matchId);
    if (retainedActiveData) renderActiveContent();
    else {
      formResizeObserver?.disconnect();
      content().innerHTML = skeleton();
      content().setAttribute('aria-busy', 'true');
    }
    setPresentation(shouldUsePanel() ? 'panel' : 'modal', { preserveScroll: false });
    if (stepDirection) window.PadelSwipeGesture?.animateIn(content(), stepDirection);
    else if (presentation === 'modal') document.querySelector('[data-detail-view-back]')?.focus({ preventScroll: true });
    dialog().querySelector('.detail-view-shell').scrollTop = 0;
    updateActiveMatchHighlights();
    postEmbedMessage({ type: 'padel:detail-active-match', matchId: active });
    if (updateUrl) {
      // Blättern ersetzt den Eintrag, der Wechsel aus einem Profil wird ein eigener Zurück-Schritt.
      const replacing = isDetailEmbed || Boolean(stepDirection)
        || (!fromProfileAbove && !standaloneProfileContext?.returnContext
          && (Boolean(getRequestedMatchId()) || Boolean(currentRoute)));
      const url = window.PadelSeasonRouting?.getMatchUrl(season?.id, seasonMatch || matchId, {
        preserveSearch: true,
        preserveHash: true
      }) || new URL(window.location.href);
      url.searchParams.delete('live'); url.searchParams.delete('liveView'); url.searchParams.delete('spielerprofil');
      if (!window.PadelSeasonRouting) url.searchParams.set('partie', matchId);
      currentRoute = replacing && currentRoute ? currentRoute : `statistics-${++routeNumber}`;
      routeContexts.set(currentRoute, returnState);
      routeSequences.set(currentRoute, sequence);
      window.PadelSeasonRouting?.ensureDocumentBase(url);
      if (replacing) window.history.replaceState({ ...window.history.state, matchStatistics: matchId, statisticsRoute: currentRoute, statisticsProfile: null, statisticsTop: 'match' }, '', url);
      else window.history.pushState(detailHistoryState({ matchStatistics: matchId, statisticsRoute: currentRoute }), '', url);
    }
    if (!updateUrl) {
      currentRoute = window.history.state?.statisticsRoute || null;
      flowBaseDepth = window.history.state?.detailBase || 0;
    }
    if (retainedActiveData) {
      schedulePrefetch(token);
      return;
    }
    try {
      const client = getClient();
      if (!client) throw new Error('Verbindung nicht verfügbar');
      const detailResult = await loadDetail(client, matchId, cached);
      if (token !== request) return;
      const { data, error } = detailResult;
      if (error) throw error;
      if (!data) { rejectUnavailable('Für diese Partie ist keine Partiestatistik verfügbar.'); return; }
      if (data.availability === 'basic') { rejectUnavailable(previewPendingMessage); return; }
      // Direct links get an in-page return destination only after successful validation.
      if (direct && !isDetailEmbed) {
        const route = new URL(window.location.href), base = getSeasonBaseUrl();
        window.history.replaceState({ matchStatistics: null }, '', base);
        currentRoute = `statistics-${++routeNumber}`;
        routeContexts.set(currentRoute, returnState);
        routeSequences.set(currentRoute, sequence);
        flowBaseDepth = 0;
        window.history.pushState(detailHistoryState({ matchStatistics: matchId, statisticsRoute: currentRoute }), '', route);
      }
      if (!cached) prefetched.set(matchId, { time: Date.now(), detail: Promise.resolve(detailResult), forecast: Promise.resolve(null) });
      document.getElementById('detail-view-title').textContent = data.label;
      setPlayedOrder(data);
      document.getElementById('detail-view-context').textContent = headerMeta(data);
      activeData = data;
      if (seasonMatch?.slots?.some(s=>s.helper)) {
        const players = data.players.map(p=>{
          const slot = seasonMatch.slots.find(s=>s.helper && seasonMatch['team'+s.team].playerIds[s.position-1]===p.playerId);
          return slot ? {...p, helper:true, guest:slot.guest} : p;
        });
        activeData = {...data, players, probability:players.some(p=>p.guest)?null:data.probability};
      }
      forecastMessage = 'Tipps werden geladen …';
      renderActiveContent();
      if (direct) { schedulePrefetch(token); return; }
      const forecast = await loadInitialForecast(client, matchId, cached);
      if (token !== request) return;
      activeForecast = forecast;
      forecastMessage = '';
      const stored = prefetched.get(matchId);
      if (stored && !forecast?.error) stored.forecast = Promise.resolve(forecast);
      renderActiveContent();
      schedulePrefetch(token);
    } catch (error) {
      if (token !== request) return;
      formResizeObserver?.disconnect();
      content().setAttribute('aria-busy', 'false');
      content().innerHTML = '<div class="hint" role="alert">Die Partiestatistik konnte nicht geladen werden.<br><button type="button" class="secondary-button" data-statistics-retry>Erneut laden</button></div>';
    }
  }
  function prepareProfileOpen(trigger, playerId, fromHistory = false, sharedDetail = false) {
    const fromStatistics = Boolean(trigger?.closest('#detail-view-dialog'));
    const withinReplacingProfile = Boolean(profileOnTop && trigger?.closest('#player-profile-dialog'));
    const fromSharedList = Boolean(sharedDetail || (sharedDetailFlow && trigger?.closest('#partien')));
    if (!active || (!fromHistory && !fromStatistics && !withinReplacingProfile && !fromSharedList)) return false;
    profileOnTop = true;
    profileReplacesDetail = sharedDetailFlow;
    if (profileReplacesDetail) window.PadelLigaBeginDetailPanelSwitch?.();
    if (profileReplacesDetail && dialog()?.open) dialog().close();
    if (profileReplacesDetail) {
      const status = document.getElementById('match-statistics-panel-status');
      if (status) status.textContent = '';
    }
    updateActiveMatchHighlights();
    postEmbedMessage({ type: 'padel:detail-active-view', view: 'profile', matchId: active, playerId });
    if (!fromHistory && isDetailEmbed) window.history.replaceState({ ...window.history.state, statisticsProfile: playerId, statisticsTop: 'profile' }, '', window.location.href);
    else if (!fromHistory) {
      const season = window.PadelLigaGetSeasonData?.();
      const url = window.PadelSeasonRouting?.getPlayerProfileUrl(season?.id, playerId, { preserveSearch: true, preserveHash: true })
        || new URL(window.location.href);
      window.PadelSeasonRouting?.ensureDocumentBase(url);
      window.history.pushState(detailHistoryState({
        matchStatistics: active,
        statisticsRoute: currentRoute,
        statisticsProfile: playerId,
        statisticsTop: 'profile'
      }), '', url);
    }
    return {
      active: true,
      replacesDetail: profileReplacesDetail,
      presentation,
      presentationPreference: presentationPreference || presentation,
      panelAvailable: canUsePanel()
    };
  }
  function syncProfilePresentation(nextPresentation, { persistPreference = false } = {}) {
    if (!profileOnTop || !profileReplacesDetail) return false;
    const target = nextPresentation === 'panel' && canUsePanel() ? 'panel' : 'modal';
    presentation = target;
    if (persistPreference) {
      presentationPreference = target;
      presentationStore.set(target);
    }
    if (!isDetailEmbed) {
      document.body.classList.toggle('match-statistics-panel-open', target === 'panel');
      if (target === 'panel') updatePanelMetrics();
      else document.body.style.removeProperty('--match-statistics-split-left');
    }
    updateActiveMatchHighlights();
    postEmbedMessage({ type: 'padel:detail-presentation', presentation: target, matchId: active, view: 'profile' });
    return target;
  }
  function closeProfile() {
    if (!profileOnTop) return false;
    if (profileReplacesDetail) {
      close();
      return true;
    }
    profileOnTop = false;
    if (!isDetailEmbed && window.history.state?.statisticsProfile) window.history.back();
    else window.history.replaceState({ ...window.history.state, statisticsProfile: null, statisticsTop: 'match' }, '', window.location.href);
    return false;
  }
  async function submitQuickPrediction(prediction) {
    if (!active || !activeData || !activeForecast?.open || forecastSubmitting || !['2:0', '2:1', '1:2', '0:2'].includes(prediction)) return;
    const authenticatedPlayerId = window.PadelKonto?.getProfile?.()?.player_id;
    if (authenticatedPlayerId && activeData.players?.some(player => player.playerId === authenticatedPlayerId)) return;
    const client = getClient();
    if (!client) return;
    forecastSubmitting = true;
    forecastMessage = '';
    renderActiveContent();
    const matchId = active;
    const { data, error } = await client.rpc('submit_match_quick_prediction', {
      p_match_id: matchId,
      p_prediction: prediction
    });
    if (active !== matchId) return;
    forecastSubmitting = false;
    if (error) {
      const errorMessage = String(error.message || '');
      forecastMessage = /bestätigen/i.test(errorMessage)
        ? 'Bitte bestätige zuerst deine E-Mail-Adresse.'
        : /Eigene Partien/i.test(errorMessage)
        ? 'Die eigene Partie kann nicht getippt werden.'
        : /beendet|geöffnet|geschlossen/i.test(errorMessage)
        ? 'Die Tippabgabe ist bereits beendet.'
        : 'Der Tipp konnte gerade nicht gespeichert werden.';
      renderActiveContent();
      return;
    }
    activeForecast = data;
    const storedEntry = prefetched.get(matchId);
    if (storedEntry) storedEntry.forecast = Promise.resolve(data);
    forecastSelectionOpen = false;
    forecastMessage = '';
    renderActiveContent();
    window.dispatchEvent(new CustomEvent('padel:match-forecast-changed', {
      detail: { forecast: data }
    }));
  }
  Object.assign(api, {
    open,
    close,
    restore,
    prepareProfileOpen,
    syncProfilePresentation,
    closeProfile,
    refreshForecast: refreshActiveForecast,
    reconcilePresentation,
    setEmbeddedPanelAvailability,
    setSequence
  });
  Object.defineProperty(api, 'active', { get: () => active });
  Object.defineProperty(api, 'presentation', { get: () => presentation });
  Object.defineProperty(api, 'profileContext', {
    get: () => ({
      active: profileOnTop && profileReplacesDetail,
      presentation,
      panelAvailable: canUsePanel()
    })
  });
  window.PadelMatchStatistics = api;
  async function saveHistory() {
    if (!activeData || !historyDraft || historySaving) return;
    const matchId = active, token = request;
    const draft = JSON.parse(JSON.stringify(historyDraft));
    const reason = content().querySelector('[data-history-reason]')?.value.trim() || '';
    try {
      matchHistory.validate(activeData.result, draft, activeData.players);
      if (reason.length < 3) throw new Error('Bitte einen Grund mit mindestens drei Zeichen angeben.');
      historySaving = true;
      historyMessage = '';
      renderActiveContent();
      const client = getClient();
      if (!client) throw new Error('Verbindung nicht verfügbar.');
      const { data, error } = await client.rpc('admin_save_match_history', {
        p_match_id: matchId, p_sections: draft, p_reason: reason, p_expected_version: activeData.historyVersion
      });
      if (error) throw error;
      prefetched.delete(matchId);
      if (active !== matchId || request !== token) return;
      activeData.matchHistory = data;
      activeData.historyVersion = data.version;
      historyDraft = null;
      historyMessage = '';
    } catch (error) {
      if (active !== matchId || request !== token) return;
      historyMessage = error.message || 'Der Spielverlauf konnte nicht gespeichert werden.';
    } finally {
      historySaving = false;
      if (active === matchId && request === token) renderActiveContent();
    }
  }
  document.addEventListener('change', event => {
    const server = event.target.closest('[data-history-server]');
    if (!server || !historyDraft || historySaving) return;
    historyDraft[Number(server.dataset.historySet)].servers[Number(server.dataset.historyServer)] = server.value || null;
  });
  document.addEventListener('click', event => {
    const tab = event.target.closest('[data-statistics-tab]');
    if (tab) {
      detailTab = tab.dataset.statisticsTab;
      // Keep the draft and all entered values mounted while switching views.
      content().querySelectorAll('[data-statistics-tab]').forEach(button => {
        const selected = button === tab;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-pressed', String(selected));
      });
      content().querySelector('#match-statistics-tab-content').hidden = detailTab !== 'statistics';
      content().querySelector('#match-history-tab-content').hidden = detailTab !== 'history';
      return;
    }
    if (event.target.closest('[data-history-edit]') && activeData) {
      detailTab = 'history';
      historyDraft = activeData.matchHistory ? JSON.parse(JSON.stringify(activeData.matchHistory.sections)) : matchHistory.empty(activeData.result);
      historyMessage = '';
      renderActiveContent();
      return;
    }
    if (event.target.closest('[data-history-save]')) { void saveHistory(); return; }
    if (event.target.closest('[data-history-cancel]') && !historySaving) {
      historyDraft = null; historyMessage = ''; renderActiveContent(); return;
    }
    const historyAction = event.target.closest('[data-history-add], [data-history-winner], [data-history-remove]');
    if (historyAction && historyDraft && !historySaving) {
      const index = Number(historyAction.dataset.historySet), part = historyDraft[index];
      const points = historyAction.dataset.historyPoints === 'true';
      const winners = points ? part.points : part.winners;
      const game = Number(historyAction.dataset.historyIndex);
      let focusSelector = `[data-history-add][data-history-set="${index}"][data-history-points="${points}"]:not(:disabled)`;
      if (historyAction.hasAttribute('data-history-add')) {
        winners.push(Number(historyAction.dataset.historyAdd));
        if (!points) part.servers.push(null);
      } else if (historyAction.hasAttribute('data-history-winner')) {
        winners[game] = Number(historyAction.dataset.historyWinner);
        focusSelector = `[data-history-winner="${winners[game]}"][data-history-set="${index}"][data-history-index="${game}"][data-history-points="${points}"]`;
      } else {
        winners.splice(game, 1);
        if (!points) part.servers.splice(game, 1);
        const next = Math.min(game, winners.length - 1);
        if (next >= 0) focusSelector = `[data-history-remove][data-history-set="${index}"][data-history-index="${next}"][data-history-points="${points}"]`;
      }
      historyMessage = '';
      renderActiveContent();
      content().querySelector(focusSelector)?.focus({ preventScroll: true });
      return;
    }
    if (event.target.closest('[data-match-statistics-presentation-toggle]')) {
      togglePresentation();
      return;
    }
    const forecastChoice = event.target.closest('[data-match-forecast-prediction]');
    if (forecastChoice) {
      void submitQuickPrediction(forecastChoice.dataset.matchForecastPrediction);
      return;
    }
    if (event.target.closest('[data-match-forecast-change]')) {
      forecastSelectionOpen = true;
      forecastMessage = '';
      renderActiveContent();
      return;
    }
    if (event.target.closest('[data-match-account-open]') && active) { openInAccount(active); return; }
    const retry = event.target.closest('[data-statistics-retry]');
    if (retry && active) { void open(active, { updateUrl: false, keepSequence: true }); return; }
    const stepButton = event.target.closest('[data-statistics-step]');
    if (stepButton) { step(Number(stepButton.dataset.statisticsStep)); return; }
    const graphPlayerButton = event.target.closest('[data-statistics-graph-select]');
    if (graphPlayerButton) {
      const picker = graphPlayerButton.closest('[data-statistics-graph-picker]');
      const graph = picker?.closest('.match-statistics-section')?.querySelector('.match-statistics-svg');
      const players = [...(graph?.querySelectorAll('[data-statistics-graph-player]') || [])];
      const selected = players.find(player => player.dataset.statisticsGraphPlayer === graphPlayerButton.dataset.statisticsGraphSelect);
      picker.querySelectorAll('[data-statistics-graph-select]').forEach(button => {
        const isActive = button === graphPlayerButton;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
      });
      players.forEach(player => player.classList.toggle('is-player-selected', player === selected));
      if (selected) selected.parentElement.append(selected);
      return;
    }
    const graphTeamButton = event.target.closest('[data-statistics-graph-team-select]');
    if (graphTeamButton) {
      const picker = graphTeamButton.closest('[data-statistics-graph-picker]');
      const graph = picker?.closest('.match-statistics-section')?.querySelector('.match-statistics-svg');
      const players = [...(graph?.querySelectorAll('[data-statistics-graph-player]') || [])];
      const selectedTeam = graphTeamButton.dataset.statisticsGraphTeamSelect;
      picker.querySelectorAll('[data-statistics-graph-team-select]').forEach(button => {
        const isActive = button === graphTeamButton;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
      });
      const selectedPlayers = players.filter(player => player.dataset.statisticsGraphTeam === selectedTeam);
      players.forEach(player => player.classList.toggle('is-team-selected', selectedPlayers.includes(player)));
      selectedPlayers.forEach(player => player.parentElement.append(player));
      return;
    }
    const button = event.target.closest('[data-match-statistics]');
    if (button && !event.target.closest('[data-player-profile-id]')) { event.preventDefault(); void open(button.dataset.matchStatistics, { trigger: button }); }
  });
  ['padel:official-result-changed', 'padel:profile-data-changed', 'padel:training-data-changed']
    .forEach(name => window.addEventListener(name, () => prefetched.clear()));
  window.addEventListener('padel:result-tasks-changed', () => {
    if (active && activeData && !isDetailEmbed) renderActiveContent();
  });
  window.addEventListener('padel:auth-state-changed', () => {
    // Prognosen enthalten den eigenen Tipp und dürfen kontoübergreifend nicht wiederverwendet werden.
    prefetched.clear();
    if (active && activeData) void refreshActiveForecast();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && active && presentation === 'panel' && !profileOnTop) {
      if ([...document.querySelectorAll('dialog:modal')].some(other => other !== dialog())) return;
      event.preventDefault();
      close();
      return;
    }
    if (!active || profileOnTop || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!dialog()?.open || dialog().dataset.mode !== 'statistics' || presentation !== 'modal') return;
    // Andere Dialoge oberhalb der Partiestatistik behalten ihre Pfeiltasten.
    if ([...document.querySelectorAll('dialog[open]')].some(other => other !== dialog() && other.id !== 'player-profile-dialog')) return;
    if (event.target.closest?.('input, select, textarea, [contenteditable]')) return;
    event.preventDefault();
    step(event.key === 'ArrowRight' ? 1 : -1);
  });
  window.PadelSwipeGesture?.attach(dialog()?.querySelector('.detail-view-shell'), {
    enabled: () => Boolean(active) && !profileOnTop && presentation === 'modal' && dialog()?.dataset.mode === 'statistics',
    onSwipe: step
  });
  let resizeFrame = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(reconcilePresentation);
  });
  window.addEventListener('popstate', async () => {
    const state = window.history.state || {};
    // Profilpfade tragen keine Partie in der Adresse; maßgeblich ist deshalb der Verlaufseintrag.
    const id = state.matchStatistics
      || (state.playerProfile || Object.prototype.hasOwnProperty.call(state, 'matchStatistics') ? null : getRequestedMatchId());
    const route = state.statisticsRoute;
    const profileId = state.statisticsProfile;
    if (!id || !active) {
      if (profileOnTop) {
        profileOnTop = false;
        profileReplacesDetail = false;
        window.PadelLigaClosePlayerProfile?.({ fromHistory: true });
      }
      if (!id) { if (active) restore(); return; }
      await open(id, { updateUrl: false, returnContext: routeContexts.get(route), sequence: routeSequences.get(route) || null });
    } else {
      // Innerhalb eines laufenden Detailverlaufs bleiben Darstellung und Rückweg erhalten.
      const leavesProfile = profileOnTop && !profileId;
      if (leavesProfile && !profileReplacesDetail) {
        profileOnTop = false;
        window.PadelLigaClosePlayerProfile?.({ fromHistory: true });
      }
      if (id !== active || route !== currentRoute || (leavesProfile && profileReplacesDetail)) {
        const storedSequence = routeSequences.get(route);
        await open(id, { updateUrl: false, keepSequence: !storedSequence, sequence: storedSequence || null });
      }
    }
    if (active !== id || currentRoute !== route || !profileId) return;
    const shownProfile = profileOnTop ? window.PadelLigaCapturePlayerProfile?.().activeId : null;
    if (shownProfile === profileId) return;
    const trigger = dialog().querySelector(`[data-player-profile-id="${CSS.escape(profileId)}"]`);
    void window.PadelLigaOpenPlayerProfile?.(profileId, trigger, { fromHistory: true });
  });
})();
