(function (season) {
  const receive = typeof document !== 'undefined' && document.currentScript?.padelSearchReceive;
  if (typeof receive === 'function') {
    receive(season);
  } else {
    window.PADEL_SEASON = season;
    window.PadelSiteSearch?.rememberEditorial(season);
  }
})({
  id: "2026-winter",
  label: "Winter 2026",
  matchdayBreaks: [
    { title: "Winterpause", startDate: "2026-12-14", endDate: "2027-01-15" }
  ],
  homeAnnouncement: {
    label: "Saisonstart Winter 2026",
    expiresAt: "2026-11-02T00:00:00+01:00",
    title: "Die Liga startet!",
    body: [
      {
        type: "p",
        text: "Das Teilnehmerfeld steht, die Elo-Werte wurden berechnet und der Spielplan ist erstellt."
      },
      {
        type: "p",
        text: "Zwanzig Spieler gehen in die Wintersaison, darunter vier Neulinge: Christian H., Lisa S., Lukas T. und Yonatan G. Wie schlagen sie sich gegen die Spieler mit Sommer-Erfahrung?"
      },
      {
        type: "p",
        text: "Luca W. startet als amtierender Champion. Verteidigt er seinen Titel? Nach Elo liegt er zum Auftakt nur auf Platz fünf. Dass das aber nichts heißen muss, hat die letzte Saison gezeigt."
      },
      {
        type: "p",
        text: "Der Weg ins Final Four wird länger: Diesmal ziehen die Top 8 ins Halbfinale ein. Headsquare und Envidual stellen je acht Spieler, Hanako vier - das Firmenduell geht in die nächste Runde."
      },
      {
        type: "p",
        text: "Ab jetzt kann es losgehen!"
      }
    ],
    link: { label: "Zur Partienübersicht", target: "partien" }
  },
  articles: [
    {
      spieltag: 1,
      startDate: "2026-11-02",
      endDate: "2026-11-15",
      title: "Die PadelLiga geht in die zweite Saison",
      meta: "SPIELTAG 1  ·  2. NOVEMBER - 13. NOVEMBER 2026",
      body: [
        {
          type: "p",
          text: "Raunen und Beschwerden hallen durch den Büroflur. Grund ist der neue Spielplan. Viele sind mit ihren Ansetzungen nicht zufrieden. „Viel zu schwer“, „Na toll, da gewinn ich gar nichts.“ oder „Warum trifft es wieder mich?“ sind Worte, die man aus den Büros vernehmen kann. Weil sich aber so viele benachteiligt fühlen, scheint es ein fairer und ausgeglichener Spielplan zu sein."
        },
        {
          type: "p",
          text: "Zwanzig Spieler gehen in die Wintersaison, vier davon sind neu: Christian H., Lisa S., Lukas T. und Yonatan G. starten mit einem Elo von 550. Jeder bestreitet sechs Partien, die Top 8 ziehen ins Halbfinale ein. Die Rangliste steht noch bei null."
        },
        {
          type: "h",
          text: "Partie 1 - Wiedersehen nach dem Final Four"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-1",
          text: "Ludwig W. & Florian Z. vs. Luca W. & Christoph L.",
          result: "54 : 46 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Seit dem letzten Ballwechsel ist bei manchen einige Zeit vergangen. So haben unter anderem Flo und Ludwig sich mit einem Trainingsspiel auf die neue Saison vorbereitet. Andere haben nicht trainiert, sich aber darüber beschwert, dass man sich vorbereitet. Ob da das Urteil aus Trägheit gefällt wurde oder aus Angst, da es gegen den Angstgegner geht (1 von 4,5)?"
        },
        {
          type: "p",
          text: "Florian Z. kann mit jedem Sieg einen neuen Elo-Höchstwert erreichen. Sein bisheriger liegt bei 866, aktuell steht er bei 814."
        },
        {
          type: "h",
          text: "Partie 2 - Zwei Serien suchen ihr Ende"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-2",
          text: "Leonie R. & Christian H. vs. Jonas L. & Agnes K.",
          result: "40 : 60 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Jonas L. und Agnes K. gehen als Team in diese Partie, und beide bringen eine Niederlagenserie mit. Zusammen können sie diese nun beenden. Die Gewinnwahrscheinlichkeit von 60 Prozent spricht für sie."
        },
        {
          type: "p",
          text: "Leonie R. bekommt mit Christian H. einen Neuling an die Seite. Seinen Einstand in der Liga würde er sicherlich gern mit einem Sieg feiern."
        },
        {
          type: "h",
          text: "Partie 3 - Früher Vogel gegen Langschläfer"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-3",
          text: "Chris M. & Raphael H. vs. Marcel M. & Niklas K.",
          result: "54 : 46 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Auf der einen Seite steht Raphael H., der mit einer durchschnittlichen Anstoßzeit von 9:30 Uhr der früheste Vogel der Liga-Geschichte ist. Auf der anderen Seite steht Niklas K., dessen Partien im Schnitt um 14:36 Uhr beginnen. Wer sich bei der Terminfindung durchsetzt, entscheidet vielleicht schon vor dem ersten Ballwechsel einen Teil der Partie."
        },
        {
          type: "p",
          text: "An deren Seite stehen zwei der Mayr-Brüder. Wessen Partner findet am Ende die bessere Tageszeit?"
        },
        {
          type: "h",
          text: "Partie 4 - Das Neulingsduell"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-4",
          text: "Lisa S. & Lukas P. vs. Marco M. & Lukas T.",
          result: "48 : 52 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Mit Lisa S. und Lukas T. stehen sich zwei der vier Neulinge direkt gegenüber. Beide starten mit einem Elo von 550, und beide wollen zeigen, dass sie in dieser Liga mehr sind als die Neuen. Wer startet besser in die Saison?"
        },
        {
          type: "p",
          text: "An ihrer Seite stehen mit Lukas P. und Marco M. zwei erfahrene Spieler. Die Wahrscheinlichkeit von 48 zu 52 Prozent lässt die Partie weitgehend offen."
        },
        {
          type: "h",
          text: "Partie 5 - Der letzte Platz ist nicht gesetzt"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-5",
          text: "Andreas L. & Yonatan G. vs. Greta P. & Martin B.",
          result: "56 : 44 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Martin B. bringt eine lange Niederlagenserie mit. Der Auto-Tipp sieht ihn zusätzlich am Ende der Saison auf dem letzten Platz. Experten halten das für einen Trugschluss, und nicht wenige trauen ihm wegen des Spielplans sogar einen Platz in den Top 8 zu."
        },
        {
          type: "p",
          text: "Dafür müsste er allerdings Andreas L. und Yonatan G. schlagen. Das Team ist laut Gewinnwahrscheinlichkeit leicht favorisiert. Gelingt Martin B. und Greta P. der erste Schritt gegen die Prognose?"
        },
        {
          type: "h",
          text: "Spieltag 1 - auf einen Blick"
        },
        {
          type: "p",
          text: "Fünf Partien, zwanzig Spieler, noch kein Punkt. Die Rangliste füllt sich mit dem ersten Spieltag im Zeitfenster bis zum 13. November."
        },
        {
          type: "p",
          text: "Wer sich nicht nur auf dem Platz beweisen will, kann bei PadelTipp noch seine Prognosen platzieren. Besonders die sechs Bonustipps lohnen sich, denn jede richtige Antwort bringt vier Punkte. Sie schließen mit Beginn des zweiten Spieltags am 16. November um 00:00 Uhr."
        }
      ]
    },
    {
      spieltag: 2,
      startDate: "2026-11-16",
      endDate: "2026-11-29",
      title: "Einer legt vor, der Rest sucht noch Termine",
      meta: "SPIELTAG 2  ·  16. NOVEMBER - 27. NOVEMBER 2026",
      body: [
        {
          type: "p",
          text: "Der erste Spieltag ist offiziell vorbei, gespielt wurde aber erst eine Partie. Ludwig W. und Florian Z. gewannen das Eröffnungsspiel 6:4, 6:0 gegen Luca W. und Christoph L. Für Florian Z. brachte der Sieg den angekündigten neuen Elo-Höchstwert. Er steht jetzt bei 904 statt zuvor 866."
        },
        {
          type: "p",
          text: "Ludwig W. hat sich damit nicht begnügt. Schon am nächsten Tag gewann er auch seine Partie vom zweiten Spieltag, dazu mehr weiter unten. Nach zwei Siegen führt er die Rangliste an. Mit einem Elo von 1228 ist er außerdem der neue Elo-Erste der Liga, knapp vor Marco M. mit 1199."
        },
        {
          type: "p",
          text: "Der Rest der Liga hängt den Terminen dagegen schon jetzt hinterher. Vier Partien des ersten Spieltags sind noch offen. Einen Termin hat bisher nur Partie 2, nämlich den 19. November."
        },
        {
          type: "h",
          text: "Partie 6 - Ex-Partner auf beiden Seiten"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-6",
          text: "Marcel M. & Christoph L. vs. Greta P. & Luca W.",
          result: "48 : 52 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Vor wenigen Tagen standen Luca W. und Christoph L. noch auf derselben Seite des Netzes. Gemeinsam verloren sie Partie 1. Jetzt stehen sie sich gegenüber: Christoph L. spielt an der Seite von Marcel M., Luca W. mit Greta P."
        },
        {
          type: "p",
          text: "Für Marcel M. ist das keine angenehme Aufgabe. Luca W. ist sein Angstgegner, von drei Partien gegen ihn hat Marcel M. nur eine gewonnen. Die Gewinnwahrscheinlichkeit von 48 zu 52 Prozent sieht Luca W. und Greta P. leicht vorn."
        },
        {
          type: "p",
          text: "Luca W. selbst ist mit der Auslosung alles andere als zufrieden, er fühlt sich bei den Ansetzungen betrogen:"
        },
        {
          type: "quote",
          text: "Ich bin gespannt, ob sich die Korruption wieder verbessert. Hat alles ein Geschmäckle.",
          author: "Luca W"
        },
        {
          type: "p",
          text: "Beweise hat diese Redaktion bislang nicht erhalten. Ein Sieg gegen den Ex-Partner wäre wohl die beste Antwort an die Verschwörung."
        },
        {
          type: "h",
          text: "Partie 7 - Früher Vogel und Langschläfer, jetzt im selben Team"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-7",
          text: "Agnes K. & Lukas P. vs. Niklas K. & Raphael H.",
          result: "40 : 60 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "In Partie 3 treffen Raphael H. und Niklas K. noch aufeinander, hier spielen sie zusammen. Beide haben ihr letztes Spiel allerdings deutlich verloren. Raphael H. unterlag 0:6, 0:6, Niklas K. 2:6, 0:6. Gegen Agnes K. und Lukas P. sind sie mit 60 Prozent trotzdem favorisiert. Schaffen die beiden den Turnaround?"
        },
        {
          type: "h",
          text: "Partie 8 - Florian Z. will nachlegen"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-8",
          text: "Florian Z. & Lisa S. vs. Martin B. & Christian H.",
          result: "61 : 39 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Florian Z. ist mit einem Sieg in die Saison gestartet und steht auf Platz zwei. Jetzt will er nachlegen. Mit jedem Sieg würde er seinen gerade erst erreichten Elo-Höchstwert von 904 erneut verbessern. Mit 61 Prozent gehen er und Lisa S. als Favoriten in die Partie."
        },
        {
          type: "h",
          text: "Partie 9 - Bereits gespielt: Der sechste Matchball"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-9",
          text: "Jonas L. & Ludwig W. vs. Andreas L. & Chris M.",
          result: "6:2, 6:3",
          resultLabel: "Ergebnis"
        },
        {
          type: "p",
          text: "Das Ergebnis liest sich klar, das Spiel war es nicht. Jonas L. und Ludwig W. gewannen 6:2, 6:3 gegen Andreas L. und Chris M. Auffällig viele Punkte wurden dabei erst im Golden Point entschieden."
        },
        {
          type: "p",
          text: "Im zweiten Satz hatten Jonas L. und Ludwig W. beim Stand von 5:1 den ersten Matchball. Er saß nicht, die nächsten auch nicht. Andreas L. und Chris M. kamen noch auf 5:3 heran, bevor der sechste Matchball zum 6:3 endlich verwandelt war."
        },
        {
          type: "p",
          text: "Für beide Sieger hat sich die Mühe gelohnt. Ludwig W. erreichte mit 1228 einen neuen Elo-Höchstwert und übernahm die Tabellenführung. Auch Jonas L. steht mit 1028 so hoch wie nie zuvor."
        },
        {
          type: "h",
          text: "Partie 10 - Fünf Siege und leise Töne"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-10",
          text: "Thomas H. & Marco M. vs. Lukas T. & Leonie R.",
          result: "66 : 34 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Marco M. geht mit fünf Siegen in Folge in diese Partie. Den letzten holte er zusammen mit Jonas L. sogar mit 6:0, 6:0. Mit Thomas H. an seiner Seite liegt die Gewinnwahrscheinlichkeit bei 66 Prozent, so deutlich wie bei keiner anderen Partie dieses Spieltags."
        },
        {
          type: "p",
          text: "Auf der anderen Seite stehen Lukas T. und Leonie R. In der Sommersaison war Leonie R. noch für große Ansagen bekannt. Vor ihrem ersten Spiel kündigte sie an: „Ich werde das Turnier gewinnen.“ Später folgte nur noch: „Ich sage gar nichts mehr.“ Diesmal klingt sie vorsichtiger:"
        },
        {
          type: "quote",
          text: "Ich lass alles erstmal auf mich zukommen.",
          author: "Leonie R"
        },
        {
          type: "p",
          text: "Leonie R. scheint aus dem Sommer gelernt zu haben. Gegen die längste Siegesserie des Spieltags ist etwas Zurückhaltung vielleicht auch nicht die schlechteste Idee."
        },
        {
          type: "h",
          text: "Blick auf die Rangliste"
        },
        {
          type: "p",
          text: "Ludwig W. führt mit sechs Punkten aus zwei Spielen und einer Differenz von +15. Dahinter folgen Florian Z. mit +8 und Jonas L. mit +7. Beide haben drei Punkte und ein Spiel weniger."
        },
        {
          type: "p",
          text: "Viel sagt die Tabelle allerdings noch nicht. Vierzehn der zwanzig Spieler haben in dieser Saison noch keine Partie bestritten. Das Spielfenster des zweiten Spieltags läuft bis zum 27. November. Dazu kommen die vier offenen Partien des ersten Spieltags."
        },
        {
          type: "p",
          text: "Es bleibt abzuwarten, wer sich von Anfang an in der oberen Tabellenhälfte und unter den Top 8 positionieren kann."
        }
      ]
    },
    {
      spieltag: 3,
      startDate: "2026-11-30",
      endDate: "2026-12-13",
      title: "Prognosen sind auch nur Zahlen",
      meta: "SPIELTAG 3  ·  30. NOVEMBER - 11. DEZEMBER 2026",
      body: [
        {
          type: "p",
          text: "Die Überraschung der vergangenen zwei Wochen lieferte Partie 8. Die Rechnung sah Florian Z. und Lisa S. mit 61 Prozent vorn. Gewonnen haben Martin B. und Christian H. mit 6:2, 6:2."
        },
        {
          type: "p",
          text: "Für Martin B. war es der erste Ligasieg überhaupt. Im Sommer hatte er alle sechs Partien verloren und der Auto-Tipp sah ihn vor dieser Saison auf dem letzten Platz, jetzt hat er direkt seine erste Partie gewonnen. Auch Christian H. gewann gleich sein erstes Ligaspiel und ist damit Tabellenzweiter."
        },
        {
          type: "p",
          text: "Am selben Tag gewannen Greta P. und Luca W. Partie 6 gegen Marcel M. und Christoph L. Nach einem knapp verlorenen Tie-Break im ersten Satz holten sie den zweiten Satz mit 6:3 und den Match-Tie-Break mit 10:2. Luca W. hatte vor der Partie noch über Korruption bei den Ansetzungen geklagt. Seine Antwort an die Verschwörung gab er nun auf dem Platz, ausgerechnet gegen seinen Ex-Partner."
        },
        {
          type: "p",
          text: "Ohne Termin sind weiterhin die Partien 2, 3, 4, 7 und 10. Partie 5 wurde heute Morgen gespielt, das Ergebnis kam aber erst nach Redaktionsschluss. Mehr dazu bei Partie 14."
        },
        {
          type: "h",
          text: "Partie 11 - Die Serie von Lukas P."
        },
        {
          type: "match",
          matchId: "winter-2026-partie-11",
          text: "Florian Z. & Lukas P. vs. Leonie R. & Marcel M.",
          result: "59 : 41 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Lukas P. hat in diesem Winter noch nicht gespielt, kommt aber mit drei Siegen in Folge aus dem Sommer. Mit jedem weiteren Sieg erreicht er einen neuen Elo-Höchstwert, aktuell steht er bei 1155. Gemeinsam mit Florian Z. geht er mit 59 Prozent als Favorit in die Partie."
        },
        {
          type: "p",
          text: "Für Florian Z. ist es die Gelegenheit, die Niederlage aus Partie 8 abzuhaken. Leonie R. bestreitet ihr erstes Saisonspiel. Marcel M. hat nach dem Match-Tie-Break in Partie 6 immerhin schon einen Punkt auf dem Konto."
        },
        {
          type: "h",
          text: "Partie 12 - Zurückgeben, diesmal an sich selbst"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-12",
          text: "Marco M. & Lisa S. vs. Agnes K. & Greta P.",
          result: "53 : 47 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Agnes K. und Greta P. gehören zum Zurückgeben-Squad, das der Gesellschaft etwas zurückgibt. In dieser Partie könnten sich die beiden selbst etwas zurückgeben. Bei Agnes K. hat sich einiges angesammelt: Sie hat ihre letzten fünf Partien verloren, die letzte davon im September mit 0:6, 0:6. Auf der anderen Seite des Netzes stand damals Marco M."
        },
        {
          type: "p",
          text: "Marco M. hat in diesem Winter noch nicht gespielt. An seiner Seite sucht Lisa S. nach der Niederlage in Partie 8 ihren ersten Sieg. Greta P. gibt sich vor der Partie bescheiden:"
        },
        {
          type: "quote",
          text: "Wird eine Herausforderung, aber Agnes und ich haben uns verbessert. Paar Ballwechsel können wir uns sicher holen.",
          author: "Greta P"
        },
        {
          type: "p",
          text: "Die Gewinnwahrscheinlichkeit ist optimistischer als Greta. Mit 47 zu 53 Prozent liegt die Partie fast ausgeglichen, ein paar Ballwechsel dürften also das Mindeste sein."
        },
        {
          type: "h",
          text: "Partie 13 - Squad-Duell mit Ansage"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-13",
          text: "Jonas L. & Andreas L. vs. Luca W. & Niklas K.",
          result: "65 : 35 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Hier treffen zwei Squads aufeinander. Jonas L. und Andreas L. vertreten das Zurückgeben-Squad, Luca W. und Niklas K. das Hanako-Leben-Squad. Mit 65 Prozent ist das Zurückgeben-Duo klar favorisiert. Andreas L. kann sich zudem auf eine gute Bilanz stützen: Niklas K. ist sein Lieblingsgegner, zwei von drei Partien gegen ihn hat er gewonnen."
        },
        {
          type: "p",
          text: "Jonas L. hat sich für die Partie ein klares Ziel gesetzt:"
        },
        {
          type: "quote",
          text: "Mein Ziel ist es Luca zum Weinen zu bringen. Andi und ich müssen einfach unser Spiel durchziehen.",
          author: "Jonas L"
        },
        {
          type: "p",
          text: "Luca W. wird das als amtierender Champion kaum kampflos hinnehmen. In Partie 6 hat er gerade erst gezeigt, dass er auch nach einem verlorenen ersten Satz noch gewinnen kann. Fließen am 2. Dezember also Tränen, und wenn ja, auf welcher Seite des Netzes?"
        },
        {
          type: "h",
          text: "Partie 14 - Der Underdog als Favorit"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-14",
          text: "Raphael H. & Lukas T. vs. Ludwig W. & Martin B.",
          result: "32 : 68 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Martin B. hat vergangene Woche seinen ersten Ligasieg gefeiert. Heute um 8 Uhr stand er mit Greta P. schon wieder auf dem Platz, das Ergebnis von Partie 5 lag aber erst nach Redaktionsschluss vor. Ob dort bereits der zweite Sieg gelungen ist, bleibt deshalb bis zum nächsten Artikel offen. Spätestens am 3. Dezember hat er mit Ludwig W. die nächste Gelegenheit. Seine Einstufung nimmt er als Ansporn:"
        },
        {
          type: "quote",
          text: "Nachdem ich jetzt als Underdog eingestuft bin, räume ich das Feld von hinten auf.",
          author: "Martin B"
        },
        {
          type: "p",
          text: "Mit Platz drei hat das Aufräumen schon begonnen. In dieser Partie ist Martin B. allerdings gar kein Underdog: An der Seite von Tabellenführer Ludwig W. geht er mit 68 Prozent als klarer Favorit ins Spiel. Prognosen sind auch nur Zahlen, das weiß er seit Partie 8 besser als jeder andere."
        },
        {
          type: "p",
          text: "Raphael H. und Lukas T. hoffen, dass die Rechnung auch diesmal nicht aufgeht. Für Lukas T. ist es das erste Ligaspiel."
        },
        {
          type: "h",
          text: "Partie 15 - Firmenduell: Envidual gegen Headsquare"
        },
        {
          type: "match",
          matchId: "winter-2026-partie-15",
          text: "Chris M. & Thomas H. vs. Christoph L. & Christian H.",
          result: "48 : 52 %",
          resultLabel: "Gewinnwahrscheinlichkeit"
        },
        {
          type: "p",
          text: "Zum ersten Mal in der Geschichte der Liga treffen ein reines Envidual-Team und ein reines Headsquare-Team aufeinander. Es ist zugleich das erste Firmenduell dieses Winters, die Bilanz steht also bei 0:0. Für Envidual spielen Chris M. und Thomas H., für Headsquare Christoph L. und Christian H."
        },
        {
          type: "p",
          text: "Die Gewinnwahrscheinlichkeit von 52 zu 48 Prozent sieht Headsquare minimal vorn. Christian H. kommt als Tabellenzweiter in die Partie, Christoph L. dagegen mit drei Niederlagen in Folge. Ein Sieg im ersten Firmenduell wäre für ihn der passende Moment, diese Serie zu beenden."
        },
        {
          type: "h",
          text: "Blick auf die Rangliste"
        },
        {
          type: "p",
          text: "Vor Partie 5 führt Ludwig W. mit sechs Punkten aus zwei Spielen und einer Differenz von +15. Dahinter folgen Christian H. und Martin B. mit je +8 sowie Jonas L. mit +7. Alle drei haben drei Punkte und ein Spiel weniger als Ludwig W."
        },
        {
          type: "p",
          text: "Acht der zwanzig Spieler hatten bis heute Morgen noch keine Partie bestritten. Das Spielfenster des dritten Spieltags läuft bis zum 11. Dezember. Ab dem 14. Dezember geht die Liga in die Winterpause."
        }
      ]
    }
  ]
});
